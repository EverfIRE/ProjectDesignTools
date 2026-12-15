import test from 'node:test';
import assert from 'node:assert/strict';
import * as api from '../public/wiki-render.js';
import { renderArticle } from '../public/wiki-editor.js';
import { createSmartDocument, normalizeSmartDocument } from '../public/core/smart-document.js';
import { smartExtractionSettingsSignature, smartExtractionSourceSignature } from '../public/core/smart-document-extraction.js';
function fn(name) {
  assert.equal(typeof api[name], 'function', `${name} is implemented`);
  return api[name];
}
const pages = [
  { id: 'page_intro', title: '入门指南', archived: false },
  { id: 'page_notes', title: 'Release Notes', archived: false },
  { id: 'page_one', title: '重复标题', archived: false },
  { id: 'page_two', title: '重复标题', archived: false },
  { id: 'page_old', title: '归档说明', archived: true },
];
const block = (type, patch = {}) => ({ id: `block_${type}`, type, span: 12, content: '', caption: '', url: '', assetId: '', alt: '', docId: '', pageId: '', tone: 'info', language: '', level: 2, ...patch });
const page = blocks => ({ id: 'page_export', title: '测试知识库', summary: '页面摘要', tags: ['交付', '教程'], blocks });

test('smart table Markdown export prints plain rich-text content in the row', () => {
  const note = { format: 'wenshu-rich-text', nodes: [{ tag: 'h2', children: ['会议纪要'] }, { tag: 'strong', children: ['结论'] }] };
  const smartTable = { tables: [{ title: '示例表', fields: [{ id: 'rich', title: '备注', type: 'richText' }], records: [{ values: { rich: note } }] }] };
  const markdown = fn('pageToMarkdown')(page([block('smartTable', { smartTable })]));
  assert.match(markdown, /^\| 会议纪要 .*结论 \|$/m);
  assert.doesNotMatch(markdown, /\[object Object\]/);
});

test('smart table Markdown prints projected contract values and keeps the correction in the portable snapshot', () => {
  const kind = 'contractManagement', outputId = 'contract_number';
  const settings = { kind, sourceFieldId: 'field_1', model: 'default', autoUpdate: false,
    outputs: [{ id: 'contractNumber', systemId: 'contractNumber', title: '合同编号', type: 'text',
      instructions: '逐字返回合同编号，保留字母、连字符和前导零。' }] };
  const records = [['untouched', '原合同甲', null], ['corrected', '原合同乙', { manualValue: '000011' }], ['blank', '原合同丙', { manualValue: null }]];
  const historical = createSmartDocument();
  const [table] = historical.tables;
  table.fields.push(
    { id: 'contract', title: '合同管理', type: 'documentExtraction', documentExtractionSettings: settings },
    { id: outputId, title: '合同编号', type: 'documentExtractionResult', documentExtractionOutputSettings: {
      extractionFieldId: 'contract', outputId: 'contractNumber', outputType: 'text',
    } },
  );
  table.records = records.map(([id, text, correction]) => ({ id, values: {
    field_1: text, [outputId]: correction,
    contract: { kind, status: 'recognized', facts: { contractNumber: '000007' },
      settingsSignature: smartExtractionSettingsSignature(settings), sourceSignature: smartExtractionSourceSignature(text) },
  } }));
  const markdown = fn('pageToMarkdown')(page([block('smartTable', { smartTable: normalizeSmartDocument(historical) })]));
  assert.match(markdown, /^\| 原合同甲 \|  \|  \| 已提取 \| 000007 \|$/m);
  assert.match(markdown, /^\| 原合同乙 \|  \|  \| 已提取 \| 000011 \|$/m);
  assert.match(markdown, /^\| 原合同丙 \|  \|  \| 已提取 \|  \|$/m);
  assert.match(markdown, /"manualValue":"000011"/u);
  assert.doesNotMatch(markdown, /\[object Object\]/u);
});

test('GFM reading content retains structure and produces a heading TOC', () => {
  const { html, headings } = fn('renderMarkdown')('# 概览 **加粗**\n\n一段 *说明*、~~过时~~ 和 `inline()`。\n\n> 引用 **内容**\n\n1. 第一步\n2. 第二步\n\n- 普通项目\n  - 嵌套项目\n- [x] 已完成\n- [ ] 待处理\n\n| 名称 | 值 |\n| :--- | ---: |\n| A | 42 |', { prefix: 'block_a' });
  assert.match(html, /<h1 id="block_a-[^"]+">概览 <strong>加粗<\/strong><\/h1>/);
  for (const fragment of ['<p>', '<em>说明</em>', '<del>过时</del>', '<code>inline()</code>', '<blockquote>', '<ol>', '<ul>', '<table>', '<thead>', '<tbody>']) assert.ok(html.includes(fragment), fragment);
  assert.match(html, /<input\b[^>]*type="checkbox"[^>]*>/);
  assert.equal((html.match(/disabled/g) ?? []).length, 2);
  assert.equal((html.match(/checked/g) ?? []).length, 1);
  assert.equal(headings.length, 1);
  assert.equal(headings[0].text, '概览 加粗');
  assert.equal(headings[0].level, 1);
});

test('headings have stable unique IDs, plain labels, and safe per-block prefixes', () => {
  const source = '## A &amp; **B**\n\n## A &amp; **B**\n\n### [说明](https://example.com) `code`\n\n## [[page_intro|开始]]';
  const first = fn('renderMarkdown')(source, { pages, prefix: 'x\" onclick=\"bad' });
  assert.deepEqual(first, fn('renderMarkdown')(source, { pages, prefix: 'x\" onclick=\"bad' }));
  assert.deepEqual(first.headings.map(({ text, level }) => ({ text, level })), [
    { text: 'A & B', level: 2 }, { text: 'A & B', level: 2 }, { text: '说明 code', level: 3 }, { text: '开始', level: 2 },
  ]);
  assert.equal(new Set(first.headings.map(h => h.id)).size, 4);
  assert.doesNotMatch(first.html, /\sonclick=/);
  assert.ok(first.headings.every(h => /^[\p{L}\p{N}_-]+$/u.test(h.id)));
});

test('long valid page and block IDs keep separate headings and TOC destinations on cached renders', () => {
  const pageId = 'p'.repeat(64), shortBlockId = 'b'.repeat(14);
  const source = {
    ...page([
      block('markdown', { id: shortBlockId, content: '# H' }),
      block('markdown', { id: `${shortBlockId}-x`, content: '# H' }),
    ]),
    id: pageId, updatedAt: '2026-11-03T00:00:00.000Z',
  };
  const project = { pages: [source], documents: [] };
  const expectedIds = [`${pageId}-${shortBlockId}-h`, `${pageId}-${shortBlockId}--h`];
  for (let rendering = 0; rendering < 2; rendering++) {
    const result = renderArticle(source, project);
    assert.equal(new Set(result.headings.map(heading => heading.id)).size, 2, 'two content blocks must not share an anchor');
    assert.deepEqual(result.headings.map(heading => heading.id), expectedIds);
    assert.deepEqual([...result.html.matchAll(/<h1 id="([^"]+)">/g)].map(match => match[1]), expectedIds);
    assert.deepEqual([...result.html.matchAll(/data-scroll-heading="([^"]+)"/g)].map(match => match[1]), expectedIds);
  }
});

test('unknown named entities in heading text remain literal data', () => {
  const { headings } = fn('renderMarkdown')('## &constructor; &unknown;');
  assert.equal(headings[0].text, '&constructor; &unknown;');
});

test('raw HTML and code remain visible as text without executable tags', () => {
  const source = '<script>alert(1)</script>\n\n<img src=x onerror=alert(2)>\n\n<span onclick="alert(3)">raw</span>\n\n<!-- hidden comment -->\n\n`<svg onload=alert(4)>`\n\n```html\n</code><img src=x onerror=alert(5)>\n```';
  const { html } = fn('renderMarkdown')(source);
  assert.doesNotMatch(html, /<(?:script|img|span|svg)\b/i);
  assert.doesNotMatch(html, /<!-- hidden/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /&lt;img src=x onerror=alert\(2\)&gt;/);
  assert.match(html, /&lt;!-- hidden comment --&gt;/);
  assert.match(html, /<code class="language-html">&lt;\/code&gt;&lt;img/);
});

test('links, image titles and alt text are escaped while GFM autolinks remain useful', () => {
  const { html } = fn('renderMarkdown')('[安全](https://example.com/a?x=1&y=2 "a & b")\n\n![图 \"说明\"](/assets/demo.png "标题")\n\nhttps://example.com/auto');
  assert.match(html, /href="https:\/\/example\.com\/a\?x=1&amp;y=2"/);
  assert.match(html, /title="a &amp; b"/);
  assert.match(html, /<img[^>]*src="\/assets\/demo\.png"[^>]*alt="图 &quot;说明&quot;"/);
  assert.match(html, /href="https:\/\/example\.com\/auto"/);
});

test('safeUrl accepts supported URLs and rejects active schemes and encoded ambiguity', () => {
  const safeUrl = fn('safeUrl');
  for (const [input, expected] of [
    [' https://example.com/a?q=one#top ', 'https://example.com/a?q=one#top'],
    ['http://192.168.1.8/video.mp4', 'http://192.168.1.8/video.mp4'],
    ['mailto:team@example.com', 'mailto:team@example.com'],
    ['tel:+8610010', 'tel:+8610010'],
    ['#/page/page_intro', '#/page/page_intro'],
    ['./guide.md', './guide.md'],
    ['../guide.md#start', '../guide.md#start'],
    ['/assets/demo.png', '/assets/demo.png'],
  ]) assert.equal(safeUrl(input), expected, input);
  for (const input of [
    'javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'javascript&#58;alert(1)', 'jav&#x61;script:alert(1)',
    'javascript&colon;alert(1)', 'java\tscript:alert(1)', 'java\nscript:alert(1)', 'java\u0000script:alert(1)',
    'data:text/html,<script>alert(1)</script>', 'data:image/svg+xml,<svg onload=alert(1)>', 'vbscript:msgbox(1)',
    'file:///etc/passwd', 'blob:https://example.com/id', '//example.com/a', '/\\example.com/a',
    'https://example.com/\" onerror=\"alert(1)', 'https://', 'https://user:pass@example.com/a',
  ]) assert.equal(safeUrl(input), '', input);
});

test('media URLs are limited to direct HTTP(S) and safe bundled/project assets', () => {
  const safeUrl = fn('safeUrl');
  for (const input of ['https://example.com/a.png', '/assets/demo.gif', '/assets/wiki/demo-video.mp4', '/api/projects/team_1/assets/asset_demo']) assert.equal(safeUrl(input, { image: true }), input);
  for (const input of ['mailto:team@example.com', '#top', '../picture.png', '/admin', '/assets/../index.html', '/assets/%2e%2e/index.html', '/api/projects/team_1/assets/../secrets', 'data:image/png;base64,AAAA', '//example.com/a.png']) assert.equal(safeUrl(input, { image: true }), '', input);
});

test('safeUrl rejects nested entity and malformed HTTP scheme spellings before insertion', () => {
  const safeUrl = fn('safeUrl');
  for (const input of ['javascript&amp;amp;colon;alert(1)', 'javascript&amp;amp;#58;alert(1)', 'https:example.com', 'https:/example.com']) assert.equal(safeUrl(input), '', input);
  assert.equal(safeUrl('https://example.com/?a=1&amp;b=2'), 'https://example.com/?a=1&b=2');
});

test('unsafe Markdown links and images lose their active destinations without losing labels', () => {
  const { html } = fn('renderMarkdown')('[bad](javascript:alert%281%29)\n\n[entity](jav&#x61;script:alert%281%29)\n\n[reference][evil]\n\n![picture](data:image/svg+xml;base64,PHN2Zz4=)\n\n[evil]: javascript:alert%281%29');
  assert.doesNotMatch(html, /\b(?:href|src)=["'][^"']*(?:javascript|data:)/i);
  assert.doesNotMatch(html, /<img\b/);
  for (const label of ['bad', 'entity', 'reference', 'picture']) assert.ok(html.includes(label));
});

test('page links resolve IDs and normalized unique titles with safely escaped labels', () => {
  const { html } = fn('renderMarkdown')('[[page_intro|开始阅读]] · [[入门指南]] · [[  ｒｅｌｅａｓｅ　ｎｏｔｅｓ  ]] · [[page_intro|<img src=x onerror=alert(1)>]]', { pages });
  assert.equal((html.match(/data-wiki-page="page_intro"/g) ?? []).length, 3);
  assert.match(html, /href="#\/page\/page_intro"/);
  assert.match(html, /data-wiki-page="page_notes"/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(html, /<img\b/);
});

test('missing, archived and ambiguous page references remain visible non-links', () => {
  const { html } = fn('renderMarkdown')('[[unknown|丢失]] [[page_old]] [[归档说明]] [[重复标题]]', { pages });
  assert.doesNotMatch(html, /data-wiki-page=/);
  for (const status of ['missing', 'archived', 'ambiguous']) assert.ok(html.includes(`data-wiki-status="${status}"`));
  for (const label of ['丢失', 'page_old', '归档说明', '重复标题']) assert.ok(html.includes(label));
});

test('wiki links are not expanded inside code or escaped wiki syntax', () => {
  const { html } = fn('renderMarkdown')('`[[page_intro]]`\n\n```txt\n[[page_intro]]\n```\n\n\\[[page_intro]]', { pages });
  assert.doesNotMatch(html, /data-wiki-page=/);
  assert.equal((html.match(/\[\[page_intro\]\]/g) ?? []).length, 3);
});

test('backlink extraction follows active rendered wiki links in nested Markdown', () => {
  const source = '- parent\n    - [[page_intro]]\n\n**[[Release Notes|新闻]]**\n\n[[page_intro|再次]] [[missing]] [[page_old]] [[重复标题]]';
  assert.deepEqual(fn('extractWikiPageIds')(source, { pages }), ['page_intro', 'page_notes']);
});

test('backlink extraction ignores raw HTML, link labels, image alt, code, and escaped wiki text', () => {
  const source = '<div>\n[[page_intro]]\n</div>\n\n[outer [[page_intro]]](https://example.com)\n\n![alt [[page_intro]]](/assets/demo.png)\n\n`[[page_intro]]`\n\n> ```txt\n> [[page_intro]]\n> ```\n\n\\[[page_intro]]';
  assert.deepEqual(fn('extractWikiPageIds')(source, { pages }), []);
  assert.deepEqual(fn('extractWikiPageIds')('[[page_intro]]'), []);
});

test('Mermaid code fences expose only escaped source for local asynchronous rendering', () => {
  const { html, headings } = fn('renderMarkdown')('```mermaid\nflowchart LR\nA["</code><script>alert(1)</script>"] --> B\n```\n\n```js\nconst a = "<b>";\n```');
  assert.match(html, /<pre class="wiki-mermaid"><code>flowchart LR\nA\[&quot;&lt;\/code&gt;&lt;script&gt;alert\(1\)&lt;\/script&gt;&quot;\] --&gt; B\n<\/code><\/pre>/);
  assert.match(html, /<pre><code class="language-js">/);
  assert.doesNotMatch(html, /<script\b/);
  assert.deepEqual(headings, []);
});

test('render calls do not leak headings or page-resolution context to later renders', () => {
  const render = fn('renderMarkdown');
  render('# First\n\n[[page_intro]]', { pages });
  const second = render('## Second\n\n[[page_intro]]');
  assert.equal(second.headings.length, 1);
  assert.equal(second.headings[0].text, 'Second');
  assert.match(second.html, /data-wiki-status="missing"/);
  assert.deepEqual(render(''), { html: '', headings: [] });
});

test('page export retains text, semantic blocks and column layout in portable Markdown', () => {
  const markdown = fn('pageToMarkdown')(page([
    block('heading', { content: '开始', level: 3, span: 6 }),
    block('markdown', { content: '一段 **重要说明**。', span: 6 }),
    block('callout', { content: '记得保存\n下一行', tone: 'warning', span: 4 }),
    block('divider'),
    block('code', { content: 'const ok = true;', language: 'javascript' }),
  ]), { pages, documents: [] });
  assert.match(markdown, /^# 测试知识库\n/);
  assert.ok(markdown.includes('页面摘要'));
  assert.match(markdown, /<!-- linkweave:block [^\n]*"span":6[^\n]*-->/);
  assert.match(markdown, /### 开始/);
  assert.match(markdown, /一段 \*\*重要说明\*\*。/);
  assert.match(markdown, /> \[!WARNING\]\n> 记得保存\n> 下一行/);
  assert.match(markdown, /\n---\n/);
  assert.match(markdown, /```javascript\nconst ok = true;\n```/);
});

test('page export retains media references, captions and visible missing references', () => {
  const markdown = fn('pageToMarkdown')(page([
    block('image', { url: '/api/projects/team/assets/img_1', alt: '架构示意', caption: '图片说明' }),
    block('video', { url: 'https://example.com/demo.mp4', caption: '演示视频' }),
    block('pageLink', { pageId: 'page_intro', content: '阅读入门' }),
    block('pageLink', { id: 'block_missing', pageId: 'deleted_page' }),
    block('diagram', { docId: 'deleted_doc' }),
  ]), { pages, documents: [] });
  assert.match(markdown, /!\[架构示意\]\(<\/api\/projects\/team\/assets\/img_1>\)/);
  assert.ok(markdown.includes('图片说明'));
  assert.match(markdown, /\[演示视频\]\(<https:\/\/example\.com\/demo\.mp4>\)/);
  assert.match(markdown, /\[阅读入门\]\(#\/page\/page_intro\)/);
  assert.ok(markdown.includes('deleted_page'));
  assert.ok(markdown.includes('deleted_doc'));
});

test('diagram export preserves source-mode documents and serializes graph-mode edits', () => {
  const project = { pages, documents: [
    { id: 'doc_source', name: '时序', mode: 'text', source: 'sequenceDiagram\nA->>B: 消息', graph: { direction: 'LR', nodes: [], edges: [], groups: [] } },
    { id: 'doc_graph', name: '流程', mode: 'graph', source: 'stale old source', graph: { direction: 'TB', nodes: [{ id: 'A', label: '更新后的节点', x: 0, y: 0, width: 160, height: 64, shape: 'rect', color: 'mint' }], edges: [], groups: [] } },
  ] };
  const markdown = fn('pageToMarkdown')(page([
    block('diagram', { id: 'source', docId: 'doc_source' }),
    block('diagram', { id: 'graph', docId: 'doc_graph' }),
    block('diagram', { id: 'inline', content: 'flowchart LR\nX-->Y' }),
  ]), project);
  assert.match(markdown, /```mermaid\nsequenceDiagram\nA->>B: 消息\n```/);
  assert.match(markdown, /```mermaid\nflowchart TB\n/);
  assert.ok(markdown.includes('更新后的节点'));
  assert.ok(markdown.includes('%% linkweave:'));
  assert.ok(markdown.includes('flowchart LR\nX-->Y'));
  assert.ok(!markdown.includes('stale old source'));
});

test('export fences and comments cannot be broken by user content', () => {
  const markdown = fn('pageToMarkdown')(page([
    block('code', { id: 'code', language: 'js\n<script>', content: '```\n# still code\n````' }),
    block('callout', { id: 'callout', content: 'safe', caption: '--><script>alert(1)</script><!--' }),
    block('image', { id: 'image', url: 'javascript:alert(1)', alt: 'bad](/attack)' }),
  ]), { pages, documents: [] });
  assert.match(markdown, /`````[^\n]*\n```\n# still code\n````\n`````/);
  assert.doesNotMatch(markdown, /<!-- linkweave:block [^\n]*--><script>/);
  assert.doesNotMatch(markdown, /!\[[^\n]*\]\(<javascript:/);
});
