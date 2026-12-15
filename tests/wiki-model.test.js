import test from 'node:test';
import assert from 'node:assert/strict';
import { applyOperations, validateProject } from '../public/core/operations.js';

const wiki = await import('../public/core/wiki.js').catch(error => {
  if (error.code === 'ERR_MODULE_NOT_FOUND') return {};
  throw error;
});
const call = (name, ...args) => {
  assert.equal(typeof wiki[name], 'function', `${name} must implement the wiki contract`);
  return wiki[name](...args);
};
const DATE = '2026-11-03T00:00:00.000Z';
function block(id = 'b_one', patch = {}) {
  return { id, type: 'markdown', span: 12, content: '', caption: '', url: '', assetId: '', alt: '',
    docId: '', pageId: '', tone: 'info', language: '', level: 2, ...patch };
}
function page(id = 'p_one', patch = {}) {
  return { id, title: id, summary: '', icon: '📄', cover: 'sage', parentId: null, order: 0, tags: [],
    archived: false, createdAt: DATE, updatedAt: DATE, blocks: [], ...patch };
}
function project(pages) {
  return { id: 'PROJECT', name: '知识库', revision: 3, createdAt: DATE, updatedAt: DATE,
    documents: [{ id: 'd_one', name: '原图表', mode: 'text', source: 'sequenceDiagram\n  A->>B: 原文 & <保留>\n',
      graph: { direction: 'LR', nodes: [], edges: [], groups: [] } }], ...(pages === undefined ? {} : { pages }) };
}
const byId = (value, id) => value.pages.find(item => item.id === id);
const ids = values => values.map(value => value.id);

test('page authors preserve valid history, normalize unknown history to empty, and reject oversized metadata', () => {
  assert.equal(validateProject(project([page('old')])).pages[0].updatedBy, '');
  assert.equal(call('createPage', '历史页', { updatedBy: '原作者' }).updatedBy, '原作者');
  assert.equal(validateProject(project([page('old', { updatedBy: '原作者' })])).pages[0].updatedBy, '原作者');
  for (const updatedBy of ['x'.repeat(49), null, { nickname: 'fake' }]) assert.throws(() => validateProject(project([page('old', { updatedBy })])));
});

test('page additions and edits take the explicit actor and reject direct author patches', () => {
  const created = applyOperations(project(), [{ kind: 'page:add', page: page('p_one', { updatedBy: '伪造作者', blocks: [block('b_one', { content: '原文' })] }) }], { actor: '甲' });
  assert.equal(created.pages[0].updatedBy, '甲');
  const edited = applyOperations(created, [{ kind: 'block:update', pageId: 'p_one', id: 'b_one', patch: { content: '改后' }, actor: '伪造作者' }], { actor: '乙' });
  assert.equal(edited.pages[0].updatedBy, '乙');
  const metadata = applyOperations(edited, [{ kind: 'page:update', pageId: 'p_one', patch: { title: '新标题' } }], { actor: '丙' });
  assert.equal(metadata.pages[0].updatedBy, '丙');
  assert.throws(() => applyOperations(metadata, [{ kind: 'page:update', pageId: 'p_one', patch: { updatedBy: '伪造作者' } }], { actor: '丁' }), /不能修改字段/);
  assert.throws(() => applyOperations(metadata, [], { actor: 'x'.repeat(49) }));
});

test('semantic no-ops preserve the last author and date while organization changes attribute affected pages', () => {
  const original = project([page('a', { order: 0, updatedBy: '原作者', blocks: [block('first'), block('last')] }),
    page('b', { order: 1, updatedBy: '原作者' }), page('child', { parentId: 'a', updatedBy: '原作者' })]);
  const noops = applyOperations(original, [
    { kind: 'page:update', pageId: 'a', patch: { title: 'a' } },
    { kind: 'block:update', pageId: 'a', id: 'first', patch: { content: '' } },
    { kind: 'block:remove', pageId: 'a', id: 'missing' },
    { kind: 'block:move', pageId: 'a', id: 'last' },
    { kind: 'page:move', pageId: 'a', parentId: null, beforeId: 'b' },
    { kind: 'page:archive', pageId: 'a', archived: false },
  ], { actor: '无变化者' });
  assert.equal(noops.pages[0].updatedBy, '原作者'); assert.equal(noops.pages[0].updatedAt, DATE);
  const moved = applyOperations(original, [{ kind: 'page:move', pageId: 'b', parentId: null, beforeId: 'a' }], { actor: '排序者' });
  assert.deepEqual(moved.pages.map(item => item.updatedBy), ['排序者', '排序者', '原作者']);
  const archived = applyOperations(moved, [{ kind: 'page:archive', pageId: 'a', archived: true }], { actor: '归档者' });
  assert.deepEqual(archived.pages.map(item => item.updatedBy), ['归档者', '排序者', '归档者']);
  const reversed = applyOperations(original, [
    { kind: 'page:update', pageId: 'a', patch: { title: '暂存标题' } },
    { kind: 'page:update', pageId: 'a', patch: { title: 'a' } },
  ], { actor: '无变化者' });
  assert.equal(reversed.pages[0].updatedBy, '原作者'); assert.equal(reversed.pages[0].updatedAt, DATE);
});

test('editing an embedded diagram attributes only pages displaying the changed document', () => {
  const original = project([page('linked', { updatedBy: '原作者', blocks: [block('chart', { type: 'diagram', docId: 'd_one' })] }),
    page('other', { updatedBy: '原作者', blocks: [block('chart', { type: 'diagram', docId: 'd_missing' })] })]);
  const changed = applyOperations(original, [{ kind: 'doc:update', docId: 'd_one', patch: { source: 'sequenceDiagram\n A->>B: 更新' } }], { actor: '图表作者' });
  assert.equal(changed.pages[0].updatedBy, '图表作者'); assert.notEqual(changed.pages[0].updatedAt, DATE);
  assert.equal(changed.pages[1].updatedBy, '原作者'); assert.equal(changed.pages[1].updatedAt, DATE);
  const same = applyOperations(original, [{ kind: 'doc:update', docId: 'd_one', patch: { source: original.documents[0].source } }], { actor: '无变化者' });
  assert.equal(same.pages[0].updatedBy, '原作者'); assert.equal(same.pages[0].updatedAt, DATE);
});

test('v1 migration adds an empty page list without changing graphs, source, revision or input', () => {
  const original = project();
  const normalized = validateProject(original);
  assert.deepEqual(normalized.pages, []);
  assert.deepEqual(normalized.documents, original.documents);
  assert.equal(normalized.documents[0].source, 'sequenceDiagram\n  A->>B: 原文 & <保留>\n');
  assert.equal(normalized.revision, 3);
  assert.equal(Object.hasOwn(original, 'pages'), false);
  normalized.documents[0].source = '仅修改副本';
  assert.equal(original.documents[0].source, 'sequenceDiagram\n  A->>B: 原文 & <保留>\n');
});

test('page and block builders supply valid independent defaults for every supported block type', () => {
  const types = ['markdown', 'heading', 'callout', 'image', 'video', 'diagram', 'pageLink', 'divider', 'code'];
  const blocks = types.map(type => call('createBlock', type));
  const first = call('createPage', '团队手册', { id: 'handbook', blocks, tags: ['入门'] });
  const second = call('createPage');
  assert.equal(second.title, '新页面');
  assert.equal(first.parentId, null);
  assert.equal(first.archived, false);
  assert.equal(first.createdAt, first.updatedAt);
  assert.equal(new Set(blocks.map(item => item.id)).size, types.length);
  assert.deepEqual(blocks.map(item => item.span), Array(9).fill(12));
  assert.deepEqual(blocks.map(item => item.content), Array(9).fill(''));
  assert.equal(blocks[0].tone, 'info');
  assert.equal(blocks[0].level, 2);
  assert.deepEqual(validateProject(project([first, second])).pages.map(item => item.title), ['团队手册', '新页面']);
  blocks[0].content = '不能改变页面副本';
  first.tags.push('仅此页');
  assert.equal(first.blocks[0].content, '');
  assert.deepEqual(second.tags, []);
  assert.equal(call('createBlock', 'image', { id: 'picture', url: '/assets/demo.gif', hidden: true }).hidden, undefined);
});

test('normalization whitelists pages and blocks while retaining missing document and page references', () => {
  const original = project([page('handbook', { secret: 'remove me', blocks: [
    block('picture', { type: 'image', url: '/api/projects/PROJECT/assets/a_missing', assetId: 'a_missing', onerror: 'bad' }),
    block('chart', { type: 'diagram', docId: 'd_missing' }),
    block('reference', { type: 'pageLink', pageId: 'p_missing' }),
  ] })]);
  const result = validateProject(original);
  assert.equal(result.pages[0].secret, undefined);
  assert.equal(result.pages[0].blocks[0].onerror, undefined);
  assert.equal(result.pages[0].blocks[0].url, '/api/projects/PROJECT/assets/a_missing');
  assert.equal(result.pages[0].blocks[1].docId, 'd_missing');
  assert.equal(result.pages[0].blocks[2].pageId, 'p_missing');
  result.pages[0].blocks[0].caption = '副本';
  assert.equal(original.pages[0].blocks[0].caption, '');
  assert.equal(validateProject(project([page('minimal', { blocks: [{ id: 'plain', type: 'markdown' }] })])).pages[0].blocks[0].content, '');
});

test('page and block constraints reject unsafe data and retain the existing project-size budget', () => {
  const invalidPages = [
    { id: '../escape' }, { title: '' }, { title: 'x'.repeat(161) }, { summary: 'x'.repeat(1001) },
    { icon: 'x'.repeat(17) }, { cover: 'red' }, { order: Infinity }, { order: 1e20 }, { archived: 'false' },
    { tags: Array(13).fill('x') }, { tags: ['x'.repeat(33)] }, { createdAt: 'yesterday' },
    { updatedAt: '2026-02-30T00:00:00.000Z' },
  ];
  for (const invalid of invalidPages) assert.throws(() => validateProject(project([page('p_one', invalid)])), JSON.stringify(invalid));
  const invalidBlocks = [
    { id: '__/bad' }, { type: 'html' }, { span: 13 }, { content: 'x'.repeat(100001) },
    { caption: 'x'.repeat(2001) }, { alt: 'x'.repeat(2001) }, { tone: 'danger' }, { level: 1 },
    { language: 'x'.repeat(41) }, { docId: '../doc' }, { pageId: 'has space' }, { assetId: 'a/b' },
    { url: 'javascript:alert(1)' }, { url: 'data:image/png;base64,abc' }, { url: '//external.test/file' },
    { url: '/api/projects/PROJECT/assets/a/../../secret' }, { url: '/assets/../secret' },
    { url: '/assets/%2e%2e/secret' }, { url: 'https://example.test/\nfile' },
  ];
  for (const invalid of invalidBlocks) assert.throws(() => validateProject(project([page('p_one', { blocks: [block('b_one', invalid)] })])), JSON.stringify(invalid));
  for (const url of ['https://example.test/图片.gif?x=1&y=2', 'http://192.168.1.1/movie.mp4', '/assets/demo.gif', '']) {
    assert.equal(validateProject(project([page('p_one', { blocks: [block('media', { url })] })])).pages[0].blocks[0].url, url);
  }
  assert.throws(() => validateProject(project(Array.from({ length: 501 }, (_, i) => page(`p_${i}`)))), /500/);
  assert.throws(() => validateProject(project([page('p_one', { blocks: Array.from({ length: 251 }, (_, i) => block(`b_${i}`)) })])), /250/);
  assert.throws(() => validateProject(project([page('p_one', { blocks: Array.from({ length: 90 }, (_, i) => block(`b_${i}`, { content: 'x'.repeat(100000) })) })])), /8 MB/);
});

test('import rejects duplicate IDs, missing parents and hierarchy cycles without deleting content', () => {
  for (const pages of [
    [page('p_one'), page('p_one')],
    [page('p_one', { blocks: [block(), block()] })],
    [page('p_one', { parentId: 'missing' })],
    [page('p_one', { parentId: 'p_one' })],
    [page('p_one', { parentId: 'p_two' }), page('p_two', { parentId: 'p_three' }), page('p_three', { parentId: 'p_one' })],
  ]) assert.throws(() => validateProject(project(pages)));
});

test('page additions and independent metadata patches retain graph documents and isolate input', () => {
  const original = project();
  const first = applyOperations(original, [{ kind: 'page:add', page: page('handbook', { title: '原手册' }) }]);
  const second = applyOperations(first, [{ kind: 'page:update', pageId: 'handbook', patch: { title: '新手册' }, expected: { title: '原手册' } }]);
  const merged = applyOperations(second, [{ kind: 'page:update', pageId: 'handbook', patch: { tags: ['团队'] }, expected: { tags: [] } }]);
  assert.equal(merged.pages[0].title, '新手册');
  assert.deepEqual(merged.pages[0].tags, ['团队']);
  assert.deepEqual(merged.documents, original.documents);
  assert.equal(merged.revision, 3);
  assert.equal(first.pages[0].title, '原手册');
  assert.equal(Object.hasOwn(original, 'pages'), false);
  assert.throws(() => applyOperations(first, [{ kind: 'page:add', page: page('handbook') }]), /已存在|重复/);
});

test('metadata and block patches reject IDs, whole arrays, internal fields and prototype payloads', () => {
  const original = project([page('p_one', { blocks: [block()] })]);
  for (const patch of [{ id: 'different' }, { blocks: [] }, { parentId: null }, { archived: true }, { createdAt: DATE }, JSON.parse('{"__proto__":{"polluted":true}}')]) {
    assert.throws(() => applyOperations(original, [{ kind: 'page:update', pageId: 'p_one', patch }]));
  }
  for (const patch of [{ id: 'different' }, { execute: 'bad' }, JSON.parse('{"__proto__":{"polluted":true}}')]) {
    assert.throws(() => applyOperations(original, [{ kind: 'block:update', pageId: 'p_one', id: 'b_one', patch }]));
  }
  assert.equal({}.polluted, undefined);
});

test('page additions require an existing parent before dependent operations run', () => {
  assert.throws(() => applyOperations(project(), [
    { kind: 'page:add', page: page('child', { parentId: 'parent' }) },
    { kind: 'page:add', page: page('parent') },
  ]), /上级页面|父页面/);
  const created = applyOperations(project(), [
    { kind: 'page:add', page: page('parent') },
    { kind: 'page:add', page: page('child', { parentId: 'parent' }) },
  ]);
  assert.equal(created.pages[1].parentId, 'parent');
  assert.deepEqual(ids(validateProject(project([page('child', { parentId: 'parent' }), page('parent')])).pages), ['child', 'parent']);
});

test('conditional block edits merge unrelated fields and reject a stale same-field edit atomically', () => {
  const original = project([page('p_one', { blocks: [block('b_one', { content: '初稿' }), block('b_two')] })]);
  const first = applyOperations(original, [{ kind: 'block:update', pageId: 'p_one', id: 'b_one', patch: { span: 6 }, expected: { span: 12 } }]);
  const merged = applyOperations(first, [{ kind: 'block:update', pageId: 'p_one', id: 'b_one', patch: { content: '定稿' }, expected: { content: '初稿' } }]);
  assert.equal(merged.pages[0].blocks[0].span, 6);
  assert.equal(merged.pages[0].blocks[0].content, '定稿');
  const saved = structuredClone(merged);
  assert.throws(() => applyOperations(merged, [
    { kind: 'block:update', pageId: 'p_one', id: 'b_two', patch: { content: '不能部分写入' } },
    { kind: 'block:update', pageId: 'p_one', id: 'b_one', patch: { content: '过期草稿' }, expected: { content: '初稿' } },
  ]), error => error.code === 'CONFLICT');
  assert.deepEqual(merged, saved);
  assert.throws(() => applyOperations(merged, [{ kind: 'page:update', pageId: 'p_one', patch: { title: '过期标题' }, expected: { title: '不存在的旧标题' } }]), error => error.code === 'CONFLICT');
});

test('deleted blocks stay deleted and conditional edits retain a conflict signal for draft recovery', () => {
  const original = project([page('p_one', { blocks: [block('b_one', { content: '原文' }), block('b_two')] })]);
  const removed = applyOperations(original, [{ kind: 'block:remove', pageId: 'p_one', id: 'b_one' }]);
  const stale = applyOperations(removed, [
    { kind: 'block:update', pageId: 'p_one', id: 'b_one', patch: { content: '不能复活' } },
    { kind: 'block:move', pageId: 'p_one', id: 'b_one', beforeId: 'b_two' },
    { kind: 'block:remove', pageId: 'p_one', id: 'b_one' },
  ]);
  assert.deepEqual(ids(stale.pages[0].blocks), ['b_two']);
  assert.throws(() => applyOperations(removed, [{ kind: 'block:update', pageId: 'p_one', id: 'b_one', patch: { content: '草稿' }, expected: { content: '原文' } }]), error => error.code === 'CONFLICT');
  assert.throws(() => applyOperations(removed, [{ kind: 'block:update', pageId: 'missing', id: 'b_one', patch: { content: '草稿' }, expected: { content: '原文' } }]), error => error.code === 'CONFLICT');
});

test('block insertion and movement preserve surrounding blocks and append after missing anchors', () => {
  const original = project([page('p_one', { blocks: [block('a'), block('b'), block('c')] })]);
  const inserted = applyOperations(original, [
    { kind: 'block:add', pageId: 'p_one', block: block('middle'), afterId: 'a' },
    { kind: 'block:add', pageId: 'p_one', block: block('last'), afterId: 'deleted_anchor' },
  ]);
  assert.deepEqual(ids(inserted.pages[0].blocks), ['a', 'middle', 'b', 'c', 'last']);
  const moved = applyOperations(inserted, [{ kind: 'block:move', pageId: 'p_one', id: 'c', beforeId: 'middle' }]);
  assert.deepEqual(ids(moved.pages[0].blocks), ['a', 'c', 'middle', 'b', 'last']);
  assert.deepEqual(ids(applyOperations(moved, [{ kind: 'block:move', pageId: 'p_one', id: 'c', beforeId: 'c' }]).pages[0].blocks), ['a', 'c', 'middle', 'b', 'last']);
  assert.deepEqual(ids(applyOperations(moved, [{ kind: 'block:move', pageId: 'p_one', id: 'a', beforeId: 'missing' }]).pages[0].blocks), ['c', 'middle', 'b', 'last', 'a']);
  assert.throws(() => applyOperations(inserted, [{ kind: 'block:add', pageId: 'p_one', block: block('a') }]), /已存在|重复/);
  assert.deepEqual(ids(original.pages[0].blocks), ['a', 'b', 'c']);
});

test('page moves deterministically reorder both sibling lists and reject moves into descendants', () => {
  const original = project([page('a', { order: 10 }), page('b', { order: 10 }), page('c', { order: 20 }),
    page('child', { parentId: 'a', order: 50 }), page('grandchild', { parentId: 'child' })]);
  const moved = applyOperations(original, [{ kind: 'page:move', pageId: 'b', parentId: 'a', beforeId: 'child' }]);
  assert.deepEqual(call('listChildren', moved, 'a').map(item => [item.id, item.order]), [['b', 0], ['child', 1]]);
  assert.deepEqual(call('listChildren', moved).map(item => [item.id, item.order]), [['a', 0], ['c', 1]]);
  const reordered = applyOperations(moved, [{ kind: 'page:move', pageId: 'c', parentId: null, beforeId: 'a' }]);
  assert.deepEqual(ids(call('listChildren', reordered)), ['c', 'a']);
  const appended = applyOperations(reordered, [{ kind: 'page:move', pageId: 'c', parentId: null, beforeId: 'missing' }]);
  assert.deepEqual(ids(call('listChildren', appended)), ['a', 'c']);
  assert.throws(() => applyOperations(original, [{ kind: 'page:move', pageId: 'a', parentId: 'grandchild' }]), /循环|子页面|层级/);
  assert.throws(() => applyOperations(original, [{ kind: 'page:move', pageId: 'a', parentId: 'missing' }]));
  assert.equal(original.pages[0].parentId, null);
});

test('archive and restore affect a complete subtree while retaining contents and unrelated pages', () => {
  const original = project([page('parent', { blocks: [block('intro', { content: '必须保留' })] }),
    page('child', { parentId: 'parent' }), page('leaf', { parentId: 'child' }), page('other')]);
  const archived = applyOperations(original, [{ kind: 'page:archive', pageId: 'parent', archived: true }]);
  assert.deepEqual(archived.pages.map(item => item.archived), [true, true, true, false]);
  assert.equal(archived.pages[0].blocks[0].content, '必须保留');
  assert.deepEqual(ids(call('listChildren', archived)), ['other']);
  assert.deepEqual(ids(call('listChildren', archived, null, { archived: true })), ['parent']);
  const restored = applyOperations(archived, [{ kind: 'page:archive', pageId: 'parent', archived: false }]);
  assert.deepEqual(restored.pages.map(item => item.archived), [false, false, false, false]);
  assert.equal(byId(restored, 'leaf').parentId, 'child');
  assert.deepEqual(restored.pages[0].blocks, original.pages[0].blocks);
});

test('archived pages reject hidden edits and provide conditional-edit conflicts for recoverable drafts', () => {
  const original = project([page('archived', { archived: true, blocks: [block('b_one', { content: '原文' })] }), page('active')]);
  for (const operation of [
    { kind: 'block:update', pageId: 'archived', id: 'b_one', patch: { content: '草稿' }, expected: { content: '原文' } },
    { kind: 'page:update', pageId: 'archived', patch: { title: '草稿' }, expected: { title: 'archived' } },
  ]) assert.throws(() => applyOperations(original, [operation]), error => error.code === 'CONFLICT');
  for (const operation of [
    { kind: 'block:add', pageId: 'archived', block: block('new') },
    { kind: 'block:update', pageId: 'archived', id: 'b_one', patch: { content: '隐藏写入' } },
    { kind: 'block:remove', pageId: 'archived', id: 'b_one' },
    { kind: 'block:move', pageId: 'archived', id: 'b_one' },
    { kind: 'page:move', pageId: 'active', parentId: 'archived' },
  ]) assert.throws(() => applyOperations(original, [operation]));
});

test('a child cannot be restored invisibly beneath an archived ancestor', () => {
  const original = project([page('parent', { archived: true }), page('child', { parentId: 'parent', archived: true })]);
  assert.throws(() => applyOperations(original, [{ kind: 'page:archive', pageId: 'child', archived: false }]), /上级页面|父页面/);
  assert.deepEqual(applyOperations(original, [{ kind: 'page:archive', pageId: 'parent', archived: false }]).pages.map(item => item.archived), [false, false]);
});

test('the existing atomic batch-size limit also bounds large wiki imports', () => {
  const largePage = page('large', { blocks: Array.from({ length: 22 }, (_, i) => block(`b_${i}`, { content: 'x'.repeat(100000) })) });
  assert.throws(() => applyOperations(project(), [{ kind: 'page:add', page: largePage }]), /2 MB/);
});

test('hierarchy helpers return root-to-current breadcrumbs and stable ordered siblings', () => {
  const original = project([page('z', { order: 1 }), page('b', { order: 1 }), page('a', { order: 0 }),
    page('child', { parentId: 'a' }), page('leaf', { parentId: 'child' }), page('archived', { archived: true })]);
  assert.deepEqual(ids(call('listChildren', original)), ['a', 'b', 'z']);
  assert.deepEqual(ids(call('getBreadcrumbs', original, 'leaf')), ['a', 'child', 'leaf']);
  assert.deepEqual(call('getBreadcrumbs', original, 'missing'), []);
  assert.deepEqual(ids(original.pages), ['z', 'b', 'a', 'child', 'leaf', 'archived']);
});

test('search finds CJK body, captions, titles and tags and ranks title matches above body matches', () => {
  const original = project([
    page('title', { title: '部署手册', tags: ['运维'], summary: '局域网知识库' }),
    page('body', { title: '操作说明', tags: ['产品'], blocks: [block('text', { content: '先连上网络，再阅读部署手册。' })] }),
    page('media', { title: '演示', tags: ['运维'], blocks: [block('image', { type: 'image', caption: '部署示意图', alt: '服务器机架' })] }),
    page('archived', { title: '部署旧版', archived: true }),
  ]);
  const hits = call('searchPages', original, '部署');
  assert.equal(hits[0].page.id, 'title');
  assert.deepEqual(new Set(hits.map(item => item.page.id)), new Set(['title', 'body', 'media']));
  assert.ok(hits.every(item => item.score > 0 && item.excerpt.includes('部署')));
  assert.deepEqual(call('searchPages', original, '服务器').map(item => item.page.id), ['media']);
  assert.deepEqual(call('searchPages', original, '局域网 运维', { tag: '运维' }).map(item => item.page.id), ['title']);
  assert.deepEqual(call('searchPages', original, '', { tag: '产品' }).map(item => item.page.id), ['body']);
  assert.equal(call('searchPages', original, '不存在').length, 0);
  assert.equal(call('extractPageText', original.pages[2]).includes('服务器机架'), true);
});

test('search normalizes case and width and shows a bounded excerpt around a late match', () => {
  const original = project([page('api', { title: 'ＡＰＩ Guide', tags: ['Backend'], blocks: [block('long', { content: '开始。'.repeat(200) + '目标命中' + '结束。'.repeat(200) })] })]);
  assert.equal(call('searchPages', original, 'api', { tag: 'backend' })[0].page.id, 'api');
  const result = call('searchPages', original, '目标命中')[0];
  assert.ok(result.excerpt.includes('目标命中'));
  assert.ok(result.excerpt.length <= 200);
});

test('search excerpts retain a matched term after Unicode normalization expands preceding text', () => {
  const original = project([page('unicode', { blocks: [block('text', { content: '㍿'.repeat(80) + '目标命中' + '尾部。'.repeat(200) })] })]);
  assert.ok(call('searchPages', original, '目标命中')[0].excerpt.includes('目标命中'));
});

test('backlinks resolve active page IDs and unique normalized titles while ignoring code and escaped links', () => {
  const original = project([
    page('target', { title: '部署手册' }),
    page('linked', { blocks: [block('markdown', { content: '参见 [[target|上线流程]]，也可读 [[部署手册]]。' })] }),
    page('card', { blocks: [block('reference', { type: 'pageLink', pageId: 'target' })] }),
    page('code_only', { blocks: [block('examples', { content: '`[[target]]`\n\n```md\n[[target]]\n```\n\n\\[[target]]' }), block('code', { type: 'code', content: '[[target]]' })] }),
    page('archived_source', { archived: true, blocks: [block('old', { content: '[[target]]' })] }),
    page('broken', { blocks: [block('no', { content: '[[missing]]' })] }),
  ]);
  assert.deepEqual(new Set(ids(call('backlinks', original, 'target'))), new Set(['linked', 'card']));
  assert.deepEqual(call('backlinks', original, 'missing'), []);
  const duplicate = project([...original.pages, page('duplicate', { title: '部署手册' }), page('ambiguous', { blocks: [block('link', { content: '[[部署手册]]' })] })]);
  assert.equal(ids(call('backlinks', duplicate, 'target')).includes('ambiguous'), false);
});

test('backlinks do not retarget an archived ID to another page with that title', () => {
  const original = project([page('target', { title: 'old' }), page('old', { archived: true }),
    page('source', { blocks: [block('link', { content: '[[old]]' })] }),
    page('normalized', { title: 'API Guide' }), page('normalized_source', { blocks: [block('link', { content: '[[ａｐｉ guide]]' })] })]);
  assert.deepEqual(call('backlinks', original, 'target'), []);
  assert.deepEqual(call('backlinks', original, 'old'), []);
  assert.deepEqual(ids(call('backlinks', original, 'normalized')), ['normalized_source']);
});

test('backlinks match rendered links in nested lists and ignore literal HTML, link labels and image alt text', () => {
  const original = project([page('target'),
    page('nested', { blocks: [block('text', { content: '- parent\n    - [[target]]' })] }),
    page('html', { blocks: [block('text', { content: '<div>\n[[target]]\n</div>' })] }),
    page('label', { blocks: [block('text', { content: '[outer [[target]]](https://example.com)' })] }),
    page('alt', { blocks: [block('text', { content: '![[[target]]](/assets/demo.gif)' })] }),
    page('quoted_code', { blocks: [block('text', { content: '> ```md\n> [[target]]\n> ```' })] }),
  ]);
  assert.deepEqual(ids(call('backlinks', original, 'target')), ['nested']);
});
