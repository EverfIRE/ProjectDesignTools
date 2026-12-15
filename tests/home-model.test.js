import test from 'node:test';
import assert from 'node:assert/strict';
import { applyOperations, validateProject } from '../public/core/operations.js';

const homeBuilders = await import('../public/core/home.js').catch(error => {
  if (error.code === 'ERR_MODULE_NOT_FOUND') return {};
  throw error;
});
const date = '2026-11-03T00:00:00.000Z';
const moduleFixture = (type, extra = {}) => ({ id: `home_${type}`, type, span: 12, title: '', limit: 6, pageId: '', pageIds: [], ...extra });
const homeFixture = () => ({ version: 1, title: '团队工作台', modules: ['search', 'pages', 'recent', 'tags'].map(type => moduleFixture(type)) });
const projectFixture = home => ({ id: 'PROJECT', name: '团队', revision: 2, createdAt: date, updatedAt: date,
  documents: [{ id: 'doc', name: '流程', mode: 'graph', source: '', graph: { direction: 'LR', nodes: [], edges: [], groups: [] } }], pages: [], ...(home === undefined ? {} : { home }) });

test('legacy projects receive a stable independent default home without changing their existing contents', () => {
  const old = projectFixture();
  const first = validateProject(old), second = validateProject(old);
  assert.equal(first.home?.version, 1);
  assert.equal(first.home.title, '');
  assert.deepEqual(first.home, second.home);
  for (const type of ['search', 'pages', 'recent', 'tags']) assert.equal(first.home.modules.filter(item => item.type === type).length, 1);
  assert.ok(first.home.modules.some(item => item.type === 'featured'));
  first.home.modules[0].pageIds.push('local_only');
  assert.deepEqual(second.home.modules[0].pageIds, []);
  assert.equal(old.home, undefined);
  assert.deepEqual(first.documents, old.documents);
  assert.equal(first.revision, old.revision);
});

test('home builders produce valid independent content blocks and module options', () => {
  assert.equal(typeof homeBuilders.createDefaultHome, 'function');
  assert.equal(typeof homeBuilders.createHomeModule, 'function');
  const home = homeBuilders.createDefaultHome();
  const original = { id: 'b_image', type: 'image', url: '/assets/picture.gif' };
  const pages = ['p_first'];
  const content = homeBuilders.createHomeModule('content', { id: 'home_picture', title: '示意图', span: 6, pageIds: pages, block: original });
  home.modules.push(content, homeBuilders.createHomeModule('graphs'));
  const saved = validateProject(projectFixture(home));
  assert.equal(saved.home.modules.at(-2).block.url, '/assets/picture.gif');
  assert.equal(saved.home.modules.at(-2).block.span, 12);
  original.url = '/assets/changed.gif'; pages.push('p_later');
  assert.equal(content.block.url, '/assets/picture.gif');
  assert.deepEqual(content.pageIds, ['p_first']);
  assert.notEqual(homeBuilders.createHomeModule('content').id, homeBuilders.createHomeModule('content').id);
});

test('home validation protects the four foundation modules and bounds layout and content input', () => {
  const cases = [
    null,
    { ...homeFixture(), version: 2 },
    { ...homeFixture(), title: 'x'.repeat(161) },
    { ...homeFixture(), modules: homeFixture().modules.slice(1) },
    { ...homeFixture(), modules: [...homeFixture().modules, moduleFixture('search', { id: 'duplicate_search' })] },
    { ...homeFixture(), modules: [...homeFixture().modules, moduleFixture('graphs', { id: 'home_search' })] },
    { ...homeFixture(), modules: [...homeFixture().modules, ...Array.from({ length: 37 }, (_, i) => moduleFixture('graphs', { id: `extra_${i}` }))] },
  ];
  for (const home of cases) assert.throws(() => validateProject(projectFixture(home)));
  for (const extra of [{ span: 13 }, { limit: 0 }, { limit: 25 }, { limit: 1.5 }, { pageId: '../bad' },
    { pageIds: ['p_one', 'p_one'] }, { pageIds: Array.from({ length: 25 }, (_, i) => `p_${i}`) }, { type: 'html' }, { title: 'x'.repeat(161) }]) {
    const home = homeFixture(); home.modules.push(moduleFixture('graphs', extra));
    assert.throws(() => validateProject(projectFixture(home)), JSON.stringify(extra));
  }
  for (const block of [{ id: 'unsafe', type: 'image', url: 'javascript:alert(1)' }, { id: 'unsafe', type: 'html' },
    { id: 'unsafe', type: 'markdown', content: 'x'.repeat(100001) }, { id: 'unsafe', type: 'image', url: '/assets/%2e%2e/secret.png' }]) {
    const home = homeFixture(); home.modules.push(moduleFixture('content', { block }));
    assert.throws(() => validateProject(projectFixture(home)));
  }
  const home = homeFixture();
  home.modules.push(moduleFixture('content', { block: { id: 'safe', type: 'markdown', content: '<script>literal text</script>', onerror: 'bad' }, execute: 'bad' }));
  home.author = 'untrusted';
  const clean = validateProject(projectFixture(home)).home;
  assert.equal(clean.author, undefined);
  assert.equal(clean.modules.at(-1).execute, undefined);
  assert.equal(clean.modules.at(-1).block.onerror, undefined);
  assert.equal(clean.modules.at(-1).block.content, '<script>literal text</script>');
});

test('home replacement compares the full previous layout and rejects stale or missing expectations atomically', () => {
  const original = validateProject(projectFixture(homeFixture()));
  assert.ok(original.home, 'project validation must retain the editable home');
  const nextHome = structuredClone(original.home); nextHome.title = '新版首页'; nextHome.modules.reverse();
  const first = applyOperations(original, [{ kind: 'home:replace', home: nextHome, expected: original.home }], { actor: '甲' });
  assert.equal(first.home.title, '新版首页');
  assert.deepEqual(first.home.modules.map(item => item.type), ['tags', 'recent', 'pages', 'search']);
  assert.equal(original.home.title, '团队工作台');
  assert.throws(() => applyOperations(first, [{ kind: 'project:rename', name: '不可部分保存' }, { kind: 'home:replace', home: original.home, expected: original.home }]), error => error.code === 'CONFLICT');
  assert.equal(first.name, '团队');
  assert.throws(() => applyOperations(first, [{ kind: 'home:replace', home: original.home }]), /首页|预期/);
  assert.throws(() => applyOperations(first, [{ kind: 'home:replace', home: original.home, expected: { title: first.home.title } }]));
  const pageOnly = { ...first, revision: 3, updatedAt: '2026-11-03T01:00:00.000Z' };
  assert.equal(applyOperations(pageOnly, [{ kind: 'home:replace', home: original.home, expected: first.home }]).home.title, '团队工作台');
});
