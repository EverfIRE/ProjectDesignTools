import test from 'node:test';
import assert from 'node:assert/strict';
import { createPage, createBlock } from '../public/core/wiki.js';
import { createDefaultHome, createHomeModule } from '../public/core/home.js';
import { emptyGraph, createNode } from '../public/core/graph.js';
import { applyOperations, validateProject } from '../public/core/operations.js';
import { createTypedPageOperations } from '../public/core/typed-pages.js';
import { pageToMarkdown, renderMarkdown, extractWikiPageIds } from '../public/wiki-render.js';
import * as api from '../public/wiki-import.js';
function fn(name) { assert.equal(typeof api[name], 'function', `${name} is implemented`); return api[name]; }
const DATE = '2026-11-03T00:00:00.000Z';
const doc = (id = 'original_doc', patch = {}) => ({ id, name: '原图表', mode: 'graph', source: '', graph: emptyGraph(), ...patch });
const page = (id, patch = {}) => createPage(patch.title ?? id, { id, createdAt: DATE, updatedAt: DATE, ...patch });
const block = (type, patch = {}) => createBlock(type, patch);
const project = (pages = [], documents = [doc()], id = 'CURRENT') => ({ id, name: '工作空间', revision: 4, createdAt: DATE, updatedAt: DATE, pages, documents });

test('plain Markdown takes its first real H1 as title and separates top-level Mermaid diagrams', () => {
  const source = '# 团队 **指南**\n\n介绍与 [文档](https://example.com)。\n\n```mermaid\nflowchart LR\nA[开始] --> B[结束]\n```\n\n## 后续\n\n- [x] 完成\n';
  const current = project(), before = structuredClone(current);
  const result = fn('importMarkdown')(source, 'notes.md', current);
  assert.equal(result.page.title, '团队 指南');
  assert.deepEqual(result.page.blocks.map(item => item.type), ['markdown', 'diagram', 'markdown']);
  assert.ok(result.page.blocks[0].content.includes('介绍与 [文档]'));
  assert.ok(result.page.blocks[2].content.includes('- [x] 完成'));
  assert.equal(result.documents.length, 1);
  assert.equal(result.documents[0].mode, 'graph');
  assert.equal(result.documents[0].graph.nodes.length, 2);
  assert.equal(result.page.blocks[1].docId, result.documents[0].id);
  assert.deepEqual(current, before);
  assert.equal(validateProject(project([result.page], [...current.documents, ...result.documents])).pages.length, 1);
});

test('importing Markdown into an existing page appends content and preserves its title, hierarchy and body', () => {
  const original = page('target', {title: '保留标题', summary: '保留摘要', parentId: 'parent', blocks: [
    block('markdown', {id: 'original', content: '原有正文'}),
  ]});
  const current = project([page('parent'), original]);
  const result = api.importMarkdown('# 外部笔记\n\n保留文件里的标题。\n\n```mermaid\nflowchart LR\nA-->B\n```', 'notes.md', current, {targetPageId: original.id});
  const saved = applyOperations(current, result.ops);
  const destination = saved.pages.find(item => item.id === original.id);
  assert.equal(saved.pages.length, 2);
  assert.deepEqual([destination.title, destination.summary, destination.parentId], ['保留标题', '保留摘要', 'parent']);
  assert.deepEqual(destination.blocks[0], original.blocks[0]);
  assert.match(destination.blocks[1].content, /^# 外部笔记/m);
  assert.equal(destination.blocks[2].docId, saved.documents[1].id);
  assert.equal(current.pages[1].blocks.length, 1);
});

test('appending a Markdown export remaps self references to the existing page without copying page metadata', () => {
  const input = page('external', {title: '外部标题', summary: '外部摘要', blocks: [
    block('markdown', {content: '[[external|本页]]，以及[本页](#/page/external)。'}),
    block('pageLink', {pageId: 'external', content: '本页'}),
  ]});
  const destination = page('target', {title: '当前标题'});
  const current = project([destination]);
  const result = api.importMarkdown(pageToMarkdown(input, project([input])), 'external.md', current, {targetPageId: destination.id});
  const saved = applyOperations(current, result.ops);
  assert.equal(saved.pages.length, 1);
  assert.equal(saved.pages[0].title, '当前标题');
  assert.equal(saved.pages[0].blocks[0].content, '[[target|本页]]，以及[本页](#/page/target)。');
  assert.equal(saved.pages[0].blocks[1].pageId, 'target');
});

test('a CSV selected in an ordinary page becomes an editable spreadsheet in the same page', async () => {
  const current = project([page('target')]);
  const result = await fn('preparePageFileImport')(new File(['编号,物品\n007,扳手'], '清单.csv'), current, 'target');
  const saved = applyOperations(current, result.ops);
  assert.equal(saved.pages.length, 1);
  const [sheet] = saved.pages[0].blocks;
  assert.equal(sheet.type, 'spreadsheet');
  assert.equal(sheet.workbook.sheets[0].cells.A2.value, '007');
  assert.equal(sheet.workbook.sheets[0].cells.B2.value, '扳手');
  assert.equal(sheet.resourceId, saved.resources[0].id);
});

test('importing a CSV into a smart table page updates its source and checks for intervening edits', async () => {
  const seed = project();
  const typed = createTypedPageOperations('smartTable', '智能表格页', {id: 'target'}, seed);
  const current = applyOperations(seed, typed.operations);
  const result = await fn('preparePageFileImport')(new File(['编号,物品\n007,扳手'], '清单.csv'), current, 'target');
  const saved = applyOperations(current, result.ops);
  assert.equal(saved.pages.length, 1);
  assert.equal(saved.pages[0].resourceId, typed.page.resourceId);
  const originalTitle = current.resources[0].smartTable.tables[0].title;
  const [table] = saved.resources[0].smartTable.tables;
  assert.deepEqual(table.fields.map(field => field.title), ['编号', '物品']);
  assert.equal(table.records[0].values[table.fields[0].id], '007');
  assert.equal(table.records[0].values[table.fields[1].id], '扳手');
  const concurrent = structuredClone(current);
  concurrent.resources[0].smartTable.tables[0].title = '其他编辑者新增标题';
  assert.throws(() => applyOperations(concurrent, result.ops), /其他成员修改/);
  assert.equal(current.resources[0].smartTable.tables[0].title, originalTitle);
});

test('outer non-Mermaid fences, nested fences and unclosed fences remain literal Markdown', () => {
  const source = '````markdown\n# Literal title\n```mermaid\nflowchart LR\nA-->B\n```\n````\n\n> ```mermaid\n> flowchart LR\n> A-->B\n> ```\n\n```mermaid\nflowchart LR\nX-->Y';
  const result = fn('importMarkdown')(source, 'literal.md', project());
  assert.equal(result.page.title, 'literal');
  assert.equal(result.documents.length, 0);
  assert.equal(result.page.blocks.length, 1);
  assert.equal(result.page.blocks[0].content, source);
});

test('unsupported Mermaid stays complete in a source-mode document with an empty editable graph', () => {
  const result = fn('importMarkdown')('# 顺序\n\n```mermaid\nsequenceDiagram\nA->>B: <原始> & 消息\n```', 'sequence.md', project());
  assert.equal(result.documents[0].mode, 'text');
  assert.equal(result.documents[0].source, 'sequenceDiagram\nA->>B: <原始> & 消息');
  assert.deepEqual(result.documents[0].graph, emptyGraph());
  assert.ok(result.warnings.some(value => /源码/.test(value)));
});

test('own Markdown exports restore page metadata, every block type, and column layouts', () => {
  const sourcePage = page('export_page', { title: '知识 **页面**', summary: '摘要 & <说明>', icon: '🌿', cover: 'blue', tags: ['团队'], blocks: [
    block('heading', { id: 'old_heading', content: '开始 *正文*', level: 3, span: 6 }),
    block('markdown', { id: 'old_text', content: '普通 **正文**。\n\n[[export_page|自己]]', span: 6, caption: '段落说明' }),
    block('callout', { id: 'old_callout', content: '第一行\n第二行 **加粗**', tone: 'warning', span: 4 }),
    block('image', { id: 'old_image', url: '/assets/wiki/demo.png', alt: '图 *一*', caption: '图片 & 说明', span: 4 }),
    block('video', { id: 'old_video', url: 'https://example.com/demo.mp4', caption: '视频标题', span: 4 }),
    block('diagram', { id: 'old_diagram', docId: 'old_doc', caption: '流程说明' }),
    block('pageLink', { id: 'old_link', pageId: 'export_page', content: '返回本文' }),
    block('divider', { id: 'old_divider' }),
    block('code', { id: 'old_code', content: 'const text = "```";\n# remains code', language: 'javascript' }),
  ] });
  const sourceProject = project([sourcePage], [doc('old_doc', { graph: { ...emptyGraph(), nodes: [createNode('保留节点', 42, 25, { id: 'N' })] } })], 'SOURCE');
  const result = fn('importMarkdown')(pageToMarkdown(sourcePage, sourceProject), 'export.md', project());
  assert.notEqual(result.page.id, sourcePage.id);
  assert.equal(result.page.title, sourcePage.title);
  for (const key of ['summary', 'icon', 'cover', 'tags']) assert.deepEqual(result.page[key], sourcePage[key]);
  assert.deepEqual(result.page.blocks.map(item => [item.type, item.span]), sourcePage.blocks.map(item => [item.type, item.span]));
  assert.equal(result.page.blocks[0].content, '开始 *正文*');
  assert.equal(result.page.blocks[0].level, 3);
  assert.ok(result.page.blocks[1].content.includes('普通 **正文**。'));
  assert.ok(!result.page.blocks[1].content.includes('段落说明'));
  assert.equal(result.page.blocks[1].caption, '段落说明');
  assert.equal(result.page.blocks[2].content, '第一行\n第二行 **加粗**');
  assert.equal(result.page.blocks[2].tone, 'warning');
  assert.equal(result.page.blocks[3].alt, '图 *一*');
  assert.equal(result.page.blocks[3].caption, '图片 & 说明');
  assert.equal(result.page.blocks[4].url, 'https://example.com/demo.mp4');
  assert.equal(result.page.blocks[6].pageId, result.page.id);
  assert.equal(result.page.blocks[6].content, '返回本文');
  assert.equal(result.page.blocks[8].content, 'const text = "```";\n# remains code');
  assert.equal(result.page.blocks[8].language, 'javascript');
  assert.ok(result.page.blocks.every(item => !sourcePage.blocks.some(old => old.id === item.id)));
  assert.equal(result.documents[0].graph.nodes[0].x, 42);
  assert.equal(result.page.blocks[5].docId, result.documents[0].id);
  assert.deepEqual(extractWikiPageIds(result.page.blocks[1].content, { pages: [result.page] }), [result.page.id]);
  assert.ok(result.page.blocks.every(item => !item.content.includes('<!-- linkweave:')));
});

test('Markdown round trips preserve historical editor metadata until an actor imports the page', () => {
  const sourcePage = page('historical', { updatedBy: '林 & 陈', blocks: [block('markdown', { content: '已有资料。' })] });
  const current = project();
  const result = fn('importMarkdown')(pageToMarkdown(sourcePage, project([sourcePage])), 'historical.md', current);
  assert.equal(result.page.updatedBy, '林 & 陈');
  assert.equal(result.page.updatedAt, DATE);
  assert.equal(result.warnings.some(value => /未知字段/.test(value)), false);
  const imported = applyOperations(current, [{ kind: 'page:add', page: result.page }], { actor: '当前导入者' });
  assert.equal(imported.pages.find(item => item.id === result.page.id).updatedBy, '当前导入者');
  assert.equal(result.page.updatedBy, '林 & 陈');
});

test('repeated exported references to one diagram share one regenerated document', () => {
  const sourcePage = page('p', { blocks: [block('diagram', { id: 'one', docId: 'd' }), block('diagram', { id: 'two', docId: 'd' })] });
  const result = fn('importMarkdown')(pageToMarkdown(sourcePage, project([sourcePage], [doc('d')])), 'p.md', project());
  assert.equal(result.documents.length, 1);
  assert.equal(result.page.blocks[0].docId, result.page.blocks[1].docId);
});

test('unknown and malicious metadata cannot create unsafe blocks or alter prototypes', () => {
  const source = '# Safe\n\n<!-- linkweave:page {"id":"old","title":"Safe","__proto__":{"polluted":true}} -->\n\n<!-- linkweave:block {"id":"bad","type":"image","url":"javascript:alert(1)","span":6} -->\n\n![label](javascript:alert%281%29)\n\n<!-- linkweave:block {"type":"custom-html"} -->\n\n<script>alert(2)</script>\n\n<!-- linkweave:block {not JSON} -->\n\nKeep this paragraph.';
  const result = fn('importMarkdown')(source, 'safe.md', project());
  assert.equal({}.polluted, undefined);
  assert.ok(result.warnings.length >= 3);
  assert.ok(result.page.blocks.every(item => item.type === 'markdown'));
  const combined = result.page.blocks.map(item => item.content).join('\n');
  assert.ok(combined.includes('Keep this paragraph.'));
  assert.ok(combined.includes('custom-html') || result.warnings.some(value => /custom-html|未知|不支持/.test(value)));
  const html = renderMarkdown(combined).html;
  assert.doesNotMatch(html, /<script\b|(?:href|src)="javascript:/i);
});

test('metadata examples inside code are not consumed as import instructions', () => {
  const source = '# Examples\n\n```md\n<!-- linkweave:block {"id":"b","type":"divider"} -->\n```\n\n<!-- ordinary comment -->';
  const result = fn('importMarkdown')(source, 'examples.md', project());
  assert.equal(result.page.blocks.length, 1);
  assert.equal(result.page.blocks[0].type, 'markdown');
  assert.ok(result.page.blocks[0].content.includes('<!-- linkweave:block'));
  assert.ok(result.page.blocks[0].content.includes('<!-- ordinary comment -->'));
});

test('export block boundaries survive an unclosed raw HTML fragment without exposing metadata', () => {
  const original = page('raw_page', { blocks: [block('markdown', { id: 'raw', content: '<script>literal text' }), block('heading', { id: 'next', content: '仍是标题', level: 3 })] });
  const result = fn('importMarkdown')(pageToMarkdown(original, project([original])), 'raw.md', project());
  assert.deepEqual(result.page.blocks.map(item => item.type), ['markdown', 'heading']);
  assert.equal(result.page.blocks[0].content, '<script>literal text');
  assert.equal(result.page.blocks[1].content, '仍是标题');
  assert.ok(result.page.blocks.every(item => !item.content.includes('linkweave:block')));
});

test('unknown block metadata fields are ignored rather than becoming hidden authored content', () => {
  const source = '# P\n\n<!-- linkweave:block {"id":"b","type":"image","url":"/assets/demo.png","content":"hidden instructions"} -->\n\n![x](/assets/demo.png)\n';
  const result = fn('importMarkdown')(source, 'p.md', project());
  assert.equal(result.page.blocks[0].content, '');
  assert.ok(result.warnings.some(value => /未知字段/.test(value)));
});

test('single-page imports detach an absent parent with a warning and preserve foreign media paths', () => {
  const sourcePage = page('child', { parentId: 'parent', blocks: [block('image', { url: '/api/projects/OTHER/assets/image_1', assetId: 'image_1' })] });
  const result = fn('importMarkdown')(pageToMarkdown(sourcePage, project([sourcePage])), 'child.md', project());
  assert.equal(result.page.parentId, null);
  assert.equal(result.page.blocks[0].url, '/api/projects/OTHER/assets/image_1');
  assert.equal(result.page.blocks[0].assetId, 'image_1');
  assert.ok(result.warnings.some(value => /上级|父页面/.test(value)));
  assert.ok(result.warnings.some(value => /OTHER/.test(value)));
  assert.ok(result.warnings.some(value => /媒体.*(?:不包含|未包含)|不包含.*媒体/.test(value)));
});

test('JSON project import validates first, appends with fresh IDs and orders parents before children', () => {
  const source = project([
    page('child', { parentId: 'parent', blocks: [block('diagram', { id: 'b', docId: 'original_doc' })] }),
    page('parent', { blocks: [block('pageLink', { id: 'b', pageId: 'child' })] }),
  ], [doc('original_doc', { extra: 'discard' })], 'SOURCE');
  source.secret = 'discard'; source.pages[0].unknown = 'discard';
  const current = project([page('existing')]), sourceBefore = structuredClone(source), currentBefore = structuredClone(current);
  const result = fn('prepareProjectImport')({ format: 'linkweave', version: 1, project: source }, current);
  assert.equal(result.pages.length, 2); assert.equal(result.documents.length, 1);
  assert.ok(result.pages.every(item => !source.pages.some(old => old.id === item.id)));
  assert.notEqual(result.documents[0].id, 'original_doc');
  const parent = result.pages.find(item => item.title === 'parent'), child = result.pages.find(item => item.title === 'child');
  assert.equal(child.parentId, parent.id);
  assert.equal(parent.blocks[0].pageId, child.id);
  assert.equal(child.blocks[0].docId, result.documents[0].id);
  const additions = result.ops.filter(item => item.kind === 'page:add');
  assert.equal(additions[0].page.id, parent.id); assert.equal(additions[1].page.id, child.id);
  const next = applyOperations(current, result.ops);
  assert.equal(next.pages.length, 3); assert.equal(next.documents.length, 2);
  assert.equal(Object.hasOwn(result.pages[0], 'unknown'), false);
  assert.equal(Object.hasOwn(result.documents[0], 'extra'), false);
  assert.deepEqual(source, sourceBefore); assert.deepEqual(current, currentBefore);
});

test('page, document and block namespaces remap independently when old IDs coincide', () => {
  const source = project([page('same', { blocks: [block('diagram', { id: 'same', docId: 'same' }), block('pageLink', { id: 'link', pageId: 'same' })] })], [doc('same')]);
  const result = fn('prepareProjectImport')(source, project());
  const imported = result.pages[0];
  assert.notEqual(imported.id, result.documents[0].id);
  assert.notEqual(imported.blocks[0].id, imported.id);
  assert.equal(imported.blocks[0].docId, result.documents[0].id);
  assert.equal(imported.blocks[1].pageId, imported.id);
});

test('JSON import remaps active wiki and internal Markdown destinations while preserving literal contexts', () => {
  const sourceText = '```txt\n[[old]] [literal](#/page/old)\n```\n\n<div>[[old]]</div>\n\n\\[[old]]\n\n- parent\n    - [[old|Nested]]\n\n> [[old]]\n\n[internal](#/page/old) [external](https://example.com/#/page/old)\n\n[route link][route]\n\n[route]: #/page/old\n\n![alt [[old]]](/assets/demo.png)\n\n[outer [[old]]](https://example.com)';
  const source = project([page('old', { title: 'Target' }), page('from', { blocks: [block('markdown', { content: sourceText })] })]);
  const result = fn('prepareProjectImport')(source, project());
  const target = result.pages.find(item => item.title === 'Target');
  const content = result.pages.find(item => item.title === 'from').blocks[0].content;
  assert.ok(content.includes('```txt\n[[old]] [literal](#/page/old)\n```'));
  assert.ok(content.includes('<div>[[old]]</div>'));
  assert.ok(content.includes('\\[[old]]'));
  assert.ok(content.includes(`[[${target.id}|Nested]]`));
  assert.ok(content.includes(`> [[${target.id}]]`));
  assert.ok(content.includes(`[internal](#/page/${target.id})`));
  assert.ok(content.includes(`[route]: #/page/${target.id}`));
  assert.ok(content.includes('https://example.com/#/page/old'));
  assert.ok(content.includes('![alt [[old]]](/assets/demo.png)'));
  assert.ok(content.includes('[outer [[old]]](https://example.com)'));
  assert.deepEqual(extractWikiPageIds(content, { pages: result.pages }), [target.id]);
});

test('source-unique title references stay linked even when the destination already has that title', () => {
  const source = project([page('old', { title: 'Release Notes' }), page('from', { blocks: [block('markdown', { content: '[[ ｒｅｌｅａｓｅ　ｎｏｔｅｓ ]]' })] })]);
  const result = fn('prepareProjectImport')(source, project([page('existing', { title: 'Release Notes' })]));
  const target = result.pages.find(item => item.title === 'Release Notes');
  const content = result.pages.find(item => item.title === 'from').blocks[0].content;
  assert.ok(content.includes(target.id));
  assert.deepEqual(extractWikiPageIds(content, { pages: [...project([page('existing', { title: 'Release Notes' })]).pages, ...result.pages] }), [target.id]);
});

test('tab-indented nested wiki links remap while source tabs and literal code stay byte-identical', () => {
  const content = '- [ ] [[old]]\n\t- [[old]]\n\t- `[[old]]`\n';
  const source = project([page('old'), page('from', { blocks: [block('markdown', { content })] })]);
  const result = fn('prepareProjectImport')(source, project());
  const target = result.pages.find(item => item.title === 'old');
  assert.equal(result.pages.find(item => item.title === 'from').blocks[0].content, `- [ ] [[${target.id}]]\n\t- [[${target.id}]]\n\t- \`[[old]]\`\n`);
  assert.deepEqual(result.warnings, []);
});

test('plain Markdown self-title links target the imported page despite an existing duplicate title', () => {
  const current = project([page('existing', { title: 'Guide' })]);
  const result = fn('importMarkdown')('# Guide\n\n[[Guide]]', 'guide.md', current);
  assert.deepEqual(extractWikiPageIds(result.page.blocks[0].content, { pages: [...current.pages, result.page] }), [result.page.id]);
});

test('missing imported references never bind to unrelated destination entities with colliding IDs', () => {
  const source = project([page('from', { blocks: [block('pageLink', { pageId: 'unrelated' }), block('diagram', { docId: 'missing_doc' }), block('markdown', { content: '[[unrelated]] [old](#/page/unrelated)' })] })]);
  const current = project([page('unrelated')], [doc('missing_doc')]);
  const result = fn('prepareProjectImport')(source, current);
  const imported = result.pages[0];
  assert.notEqual(imported.blocks[0].pageId, 'unrelated');
  assert.notEqual(imported.blocks[1].docId, 'missing_doc');
  assert.ok(![...current.pages, ...result.pages].some(item => item.id === imported.blocks[0].pageId));
  assert.ok(![...current.documents, ...result.documents].some(item => item.id === imported.blocks[1].docId));
  assert.deepEqual(extractWikiPageIds(imported.blocks[2].content, { pages: [...current.pages, ...result.pages] }), []);
  assert.ok(result.warnings.some(value => /引用|目标/.test(value)));
});

test('archived subtrees import parent-first and restore archive state after additions', () => {
  const source = project([page('child', { parentId: 'parent', archived: true }), page('parent', { archived: true })]);
  const current = project();
  const result = fn('prepareProjectImport')(source, current);
  assert.ok(result.ops.filter(item => item.kind === 'page:add').every(item => !item.page.archived));
  assert.equal(result.ops.filter(item => item.kind === 'page:archive').length, 1);
  const next = applyOperations(current, result.ops);
  assert.ok(next.pages.every(item => item.archived));
  assert.ok(result.pages.every(item => item.archived));
});

test('inconsistent archived descendants stay hidden and produce an explicit warning', () => {
  const source = project([page('child', { parentId: 'parent', archived: false }), page('parent', { archived: true })]);
  const result = fn('prepareProjectImport')(source, project());
  assert.ok(result.pages.every(item => item.archived));
  assert.ok(result.warnings.some(value => /归档/.test(value)));
});

test('JSON import preserves exact source-mode diagram bytes and media references', () => {
  const sourceText = 'sequenceDiagram\r\n  A->>B: 原文 & <保留>\r\n';
  const source = project([page('p', { blocks: [block('video', { url: '/api/projects/SOURCE/assets/clip', assetId: 'clip' }), block('markdown', { content: '![图](/api/projects/SOURCE/assets/picture)' })] })], [doc('d', { mode: 'text', source: sourceText })], 'SOURCE');
  const result = fn('prepareProjectImport')(source, project());
  assert.equal(result.documents[0].source, sourceText);
  assert.equal(result.pages[0].blocks[0].url, '/api/projects/SOURCE/assets/clip');
  assert.ok(result.pages[0].blocks[1].content.includes('/api/projects/SOURCE/assets/picture'));
  assert.ok(result.warnings.some(value => /SOURCE/.test(value)));
  assert.ok(result.warnings.some(value => /媒体/.test(value)));
});

test('invalid project input is rejected before anything in the destination can change', () => {
  const prepare = fn('prepareProjectImport');
  const current = project([page('existing')]), before = structuredClone(current);
  const cases = [
    project([page('duplicate'), page('duplicate')]),
    project([page('child', { parentId: 'absent' })]),
    project([page('a', { parentId: 'b' }), page('b', { parentId: 'a' })]),
    project([page('unsafe', { blocks: [block('image', { url: 'javascript:alert(1)' })] })]),
    project([page('p', { blocks: [block('markdown', { id: 'dup' }), block('markdown', { id: 'dup' })] })]),
  ];
  for (const source of cases) assert.throws(() => prepare(source, current));
  assert.deepEqual(current, before);
});

test('the prepared append respects destination limits rather than returning uncommittable operations', () => {
  const prepare = fn('prepareProjectImport');
  const current = project([], Array.from({ length: 50 }, (_, index) => doc(`d_${index}`)));
  assert.throws(() => prepare(project(), current), /50|画布/);
});

test('explicit imported homes are optional and remap page, diagram and Markdown references', () => {
  const source = project([page('landing', { title: '导入页面', blocks: [block('markdown', { id: 'source_block', content: '正文' })] })], [doc('source_doc')], 'SOURCE');
  source.home = createDefaultHome(); source.home.title = '导入首页';
  source.home.modules.find(item => item.type === 'featured').pageId = 'landing';
  source.home.modules.find(item => item.type === 'pages').pageIds = ['landing'];
  source.home.modules.push(
    createHomeModule('content', { id: 'intro', block: block('markdown', { id: 'home_text', content: '[[landing|资料]] [阅读](#/page/landing) `[[landing]]`' }) }),
    createHomeModule('content', { id: 'notice', block: block('callout', { id: 'home_note', content: '[[导入页面]]' }) }),
    createHomeModule('content', { id: 'diagram', block: block('diagram', { id: 'home_diagram', docId: 'source_doc' }) }),
    createHomeModule('content', { id: 'link', block: block('pageLink', { id: 'home_link', pageId: 'landing' }) }),
  );
  const current = project([page('landing')], [doc('source_doc')]);
  current.home = createDefaultHome(); current.home.title = '保留的首页';
  current.home.modules.push(createHomeModule('content', { id: 'existing', block: block('markdown', { id: 'home_text', content: '原有内容' }) }));
  const sourceBefore = structuredClone(source), currentBefore = structuredClone(current);
  const result = fn('prepareProjectImport')({ format: 'linkweave', version: 1, project: source }, current);
  assert.equal(result.hasHome, true);
  assert.equal(result.ops.some(item => item.kind === 'home:replace'), false);
  assert.deepEqual(applyOperations(current, result.ops).home, current.home);
  assert.equal(result.homeOperation.kind, 'home:replace');
  assert.deepEqual(result.homeOperation.expected, current.home);
  const home = result.homeOperation.home, importedPage = result.pages[0], importedDoc = result.documents[0];
  assert.equal(home.title, '导入首页');
  assert.equal(home.modules.find(item => item.type === 'featured').pageId, importedPage.id);
  assert.deepEqual(home.modules.find(item => item.type === 'pages').pageIds, [importedPage.id]);
  const blocks = home.modules.filter(item => item.type === 'content').map(item => item.block);
  assert.equal(blocks.find(item => item.type === 'markdown').content, `[[${importedPage.id}|资料]] [阅读](#/page/${importedPage.id}) \`[[landing]]\``);
  assert.equal(blocks.find(item => item.type === 'callout').content, `[[${importedPage.id}|导入页面]]`);
  assert.equal(blocks.find(item => item.type === 'diagram').docId, importedDoc.id);
  assert.equal(blocks.find(item => item.type === 'pageLink').pageId, importedPage.id);
  const sourceIds = new Set(source.home.modules.filter(item => item.block).map(item => item.block.id));
  const blockIds = [...current.pages, ...result.pages].flatMap(item => item.blocks.map(block => block.id)).concat(current.home.modules.filter(item => item.block).map(item => item.block.id), blocks.map(item => item.id));
  assert.equal(new Set(blockIds).size, blockIds.length);
  assert.ok(blocks.every(item => !sourceIds.has(item.id)));
  assert.deepEqual(applyOperations(current, [...result.ops, result.homeOperation]).home, home);
  assert.deepEqual(source, sourceBefore); assert.deepEqual(current, currentBefore);
  current.home.title = '在预览后修改的首页';
  assert.throws(() => applyOperations(current, [...result.ops, result.homeOperation]), /首页.*修改/);
});

test('legacy JSON without an explicit home only appends content and offers no replacement', () => {
  const source = project([page('old')]);
  const current = project(); current.home = createDefaultHome(); current.home.title = '当前首页';
  for (const input of [source, JSON.stringify({ format: 'linkweave', version: 1, project: source })]) {
    const result = fn('prepareProjectImport')(input, current);
    assert.equal(result.hasHome, false);
    assert.equal(result.homeOperation, undefined);
    assert.equal(result.ops.some(item => item.kind === 'home:replace'), false);
    assert.deepEqual(applyOperations(current, result.ops).home, current.home);
  }
});

test('missing home references never bind to unrelated destination pages or diagrams', () => {
  const source = project([], [doc('source_doc')]); source.home = createDefaultHome();
  source.home.modules.find(item => item.type === 'featured').pageId = 'unrelated';
  source.home.modules.find(item => item.type === 'pages').pageIds = ['unrelated'];
  source.home.modules.push(
    createHomeModule('content', { id: 'diagram', block: block('diagram', { docId: 'missing_doc' }) }),
    createHomeModule('content', { id: 'link', block: block('pageLink', { pageId: 'unrelated' }) }),
    createHomeModule('content', { id: 'text', block: block('markdown', { content: '[[unrelated]] [资料](#/page/unrelated)' }) }),
  );
  const current = project([page('unrelated')], [doc('missing_doc')]);
  const result = fn('prepareProjectImport')(source, current);
  assert.equal(result.hasHome, true);
  const modules = result.homeOperation.home.modules, missingId = modules.find(item => item.type === 'featured').pageId;
  assert.notEqual(missingId, 'unrelated');
  assert.deepEqual(modules.find(item => item.type === 'pages').pageIds, [missingId]);
  assert.equal(modules.find(item => item.block?.type === 'pageLink').block.pageId, missingId);
  assert.notEqual(modules.find(item => item.block?.type === 'diagram').block.docId, 'missing_doc');
  assert.deepEqual(extractWikiPageIds(modules.find(item => item.block?.type === 'markdown').block.content, { pages: current.pages }), []);
  assert.ok(result.warnings.some(value => /未解析|目标/.test(value)));
});

test('imported home media retains source addresses and warns without copying protected assets', () => {
  const source = project([], [doc('source_doc')], 'SOURCE'); source.home = createDefaultHome();
  source.home.modules.push(
    createHomeModule('content', { id: 'image', block: block('image', { url: '/api/projects/SOURCE/assets/picture', assetId: 'picture' }) }),
    createHomeModule('content', { id: 'video', block: block('video', { url: '/api/projects/SOURCE/assets/clip', assetId: 'clip' }) }),
    createHomeModule('content', { id: 'text', block: block('markdown', { content: '![图](/api/projects/SOURCE/assets/inline)' }) }),
  );
  const result = fn('prepareProjectImport')(source, project());
  assert.equal(result.hasHome, true);
  const blocks = result.homeOperation.home.modules.filter(item => item.block).map(item => item.block);
  assert.equal(blocks.find(item => item.type === 'image').url, '/api/projects/SOURCE/assets/picture');
  assert.equal(blocks.find(item => item.type === 'image').assetId, 'picture');
  assert.equal(blocks.find(item => item.type === 'video').url, '/api/projects/SOURCE/assets/clip');
  assert.equal(blocks.find(item => item.type === 'markdown').content, '![图](/api/projects/SOURCE/assets/inline)');
  assert.ok(result.warnings.some(value => /SOURCE/.test(value)));
  assert.ok(result.warnings.some(value => /媒体.*不包含|文件不会自动复制/.test(value)));
  assert.ok(result.ops.every(item => item.kind === 'doc:add'));
});

test('invalid explicit home layouts are rejected before any destination data changes', () => {
  const current = project([page('existing')]), before = structuredClone(current);
  const withoutSearch = createDefaultHome(); withoutSearch.modules = withoutSearch.modules.filter(item => item.type !== 'search');
  const duplicate = createDefaultHome(); duplicate.modules[1].id = duplicate.modules[0].id;
  const wrongSpan = createDefaultHome(); wrongSpan.modules[0].span = 13;
  const unsafeMedia = createDefaultHome(); unsafeMedia.modules.push(createHomeModule('content', { block: block('image', { url: 'javascript:alert(1)' }) }));
  for (const home of [null, withoutSearch, duplicate, wrongSpan, unsafeMedia]) {
    assert.throws(() => fn('prepareProjectImport')({ ...project(), home }, current));
  }
  assert.deepEqual(current, before);
});

test('external Markdown adapts sections and GFM alerts while keeping literal examples and shared references intact',()=>{
 const literal='~~~text\n## 示例\n\n> [!WARNING]\n> 不转换\n~~~';
 const text='# 标题\n\n简介\n\n## 分节\n\n> [!TIP]\n> 提示\n\n---\n\n'+literal;
 const {page}=api.importMarkdown(text,'适配.md',project());
 assert.deepEqual(page.blocks.map(x=>x.type),['markdown','markdown','callout','divider','markdown']);
 assert.equal(page.blocks[2].tone,'success');
 assert.equal(page.blocks[4].content,literal);
 const shared='简介 [注释][ref]\n\n## 分节\n\n[ref]: https://example.com';
 assert.equal(api.importMarkdown(shared,'引用.md',project()).page.blocks[0].content,shared);
});

test('Markdown file groups accept BOM-labelled UTF-16 and reject damaged text before importing',async()=>{
 const {readMarkdownFiles}=await import('../public/markdown-files.js');
 const file=new File([Buffer.from('\uFEFF# 文档','utf16le')],'文档.md');
 assert.deepEqual(await readMarkdownFiles([file]),[{name:file.name,text:'# 文档'}]);
 await assert.rejects(readMarkdownFiles([file,new File([Uint8Array.of(255)],'bad.md')]),/编码/);
});
