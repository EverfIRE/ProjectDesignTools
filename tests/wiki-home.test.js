import test from 'node:test';
import assert from 'node:assert/strict';

const api = await import('../public/wiki-home.js').catch(() => ({}));
const fn = name => {
  assert.equal(typeof api[name], 'function', `${name} is implemented`);
  return api[name];
};
const module = (type, patch = {}) => ({ id: `home_${type}`, type, span: 12, title: '', limit: 6, pageId: '', pageIds: [], ...patch });
const block = (type, patch = {}) => ({ id: `block_${type}`, type, span: 12, content: '', caption: '', url: '', assetId: '', alt: '', docId: '', pageId: '', tone: 'info', language: '', level: 2, ...patch });
const home = modules => ({ version: 1, title: '', modules: modules || ['featured', 'search', 'pages', 'recent', 'tags'].map(type => module(type)) });
const page = (id, title, patch = {}) => ({ id, title, summary: '', icon: '📄', cover: 'sage', tags: [], parentId: null, order: 0, archived: false, createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-03T23:30:00Z', updatedBy: '林岚', blocks: [], ...patch });
const project = (patch = {}) => ({ id: 'project_test', name: '行舟项目 <实验>', pages: [
  page('page_intro', '入门资料', { summary: '操作步骤', tags: ['设计'], order: 0 }),
  page('page_notes', '项目记录', { summary: '第 3 次讨论', tags: ['记录'], order: 1, updatedAt: '2026-11-02T06:00:00Z', updatedBy: '' }),
  page('page_child', '附属页面', { parentId: 'page_intro', order: 2, updatedAt: '2026-11-01T06:00:00Z' }),
  page('page_old', '已归档资料', { archived: true, tags: ['隐藏标签'] }),
], documents: [{ id: 'doc_flow', name: '实施流程', mode: 'text', source: 'flowchart LR\nA-->B' }], home: home(), ...patch });
const section = (html, id) => html.split(`data-home-module="${id}"`)[1]?.split('</section>')[0] || '';

test('home renders the project title and functional base modules for legacy projects', () => {
  const html = fn('renderHomePage')(project({ home: undefined }));
  assert.match(html, /<h1[^>]*>行舟项目 &lt;实验&gt;<\/h1>/);
  assert.match(html, /<form[^>]*id="home-search"/);
  for (const type of ['search', 'pages', 'recent', 'tags']) assert.equal((html.match(new RegExp(`data-home-type="${type}"`, 'g')) || []).length, 1);
  assert.match(html, /data-open-page="page_intro"/);
  assert.match(html, /data-filter-tag="设计"/);
  assert.doesNotMatch(html, /已归档资料|隐藏标签|YOUR PROJECT|让项目知识|欢迎来到|让每一次协作/);
  assert.doesNotMatch(html, /data-home-command="edit"/);
});

test('selected featured and page modules honor ordering, limits, and archived pages', () => {
  const configuration = home([
    module('featured', { pageIds: ['page_notes', 'page_old', 'page_intro'], limit: 2 }),
    module('search'), module('pages', { pageIds: ['page_child', 'page_notes'], limit: 1 }), module('recent'), module('tags'),
  ]);
  const html = fn('renderHomePage')(project(), { home: configuration });
  const featured = section(html, 'home_featured'), pages = section(html, 'home_pages');
  assert.ok(featured.indexOf('page_notes') < featured.indexOf('page_intro'));
  assert.equal((featured.match(/data-open-page=/g) || []).length, 2);
  assert.equal((pages.match(/data-open-page=/g) || []).length, 1);
  assert.match(pages, /data-open-page="page_child"/);
  assert.doesNotMatch(featured, /page_old/);
});

test('recent pages show real authors, an honest missing author label, and Shanghai dates', () => {
  const html = section(fn('renderHomePage')(project()), 'home_recent');
  assert.match(html, /2026\/11\/04/);
  assert.match(html, /林岚/);
  assert.match(html, /未记录/);
  assert.ok(html.indexOf('page_intro') < html.indexOf('page_notes'));
});

test('custom content uses safe existing block rendering and separate home preview actions', () => {
  const configuration = home([...home().modules,
    module('content', { id: 'home_text', block: block('markdown', { content: '**首页正文**\n\n<script>alert(1)</script>' }) }),
    module('content', { id: 'home_image', block: block('image', { url: '/assets/demo.gif', alt: '流程动画', caption: '更新示意' }) }),
    module('content', { id: 'home_video', block: block('video', { url: 'https://example.com/demo.mp4', caption: '现场演示' }) }),
    module('content', { id: 'home_diagram', block: block('diagram', { docId: 'doc_flow' }) }),
    module('content', { id: 'home_link', block: block('pageLink', { pageId: 'page_intro' }) }),
    module('graphs'),
  ]);
  const html = fn('renderHomePage')(project(), { home: configuration });
  assert.match(html, /<strong>首页正文<\/strong>/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /data-home-lightbox="block_image"/);
  assert.match(html, /class="home-content-block wiki-block" data-block="block_image"/);
  assert.doesNotMatch(html, /\sdata-lightbox=/);
  assert.match(html, /<video[^>]*controls/);
  assert.match(html, /data-home-expand-diagram="block_diagram"/);
  assert.match(html, /data-wiki-page="page_intro"/);
  assert.match(html, /data-graph-link="doc_flow"/);
  assert.match(html, /flowchart LR/);
});

test('editor protects base modules while exposing explicit save and content configuration', () => {
  const configuration = home([...home().modules, module('content', { block: block('image') })]);
  const html = fn('renderHomePage')(project(), { home: configuration, editing: true, canEdit: true });
  assert.match(html, /data-home-command="save"/);
  assert.match(html, /data-home-command="cancel"/);
  assert.match(html, /data-home-title/);
  for (const type of ['search', 'pages', 'recent', 'tags']) {
    const rendered = section(html, `home_${type}`);
    assert.match(rendered, /基础模块/);
    assert.doesNotMatch(rendered, /data-home-command="remove"/);
  }
  const content = section(html, 'home_content');
  assert.match(content, /data-home-command="remove"/);
  assert.match(content, /type="file"/);
  assert.match(content, /data-home-block-field="url"/);
  assert.match(content, /data-home-block-field="alt"/);
  assert.match(content, /data-home-block-field="caption"/);
  assert.match(html, /data-home-field="span"/);
});

test('conflict retains the draft, disables overwrite, and offers the explicit remote-version action', () => {
  const configuration = home(); configuration.title = '我的未保存首页';
  const html = fn('renderHomePage')(project(), { home: configuration, editing: true, canEdit: true, conflict: true });
  assert.match(html, /value="我的未保存首页"/);
  assert.match(html, /data-home-command="save"[^>]*disabled/);
  assert.match(html, /data-home-command="reload"/);
  assert.match(html, /草稿/);
});

test('draft operations move modules without mutating their previous configuration', () => {
  const original = home(), change = fn('applyHomeEdit');
  const moved = change(original, { kind: 'move', id: 'home_tags', toIndex: 1 });
  assert.deepEqual(moved.modules.map(m => m.type), ['featured', 'tags', 'search', 'pages', 'recent']);
  assert.deepEqual(original.modules.map(m => m.type), ['featured', 'search', 'pages', 'recent', 'tags']);
  const resized = change(moved, { kind: 'module', id: 'home_tags', patch: { span: 4, limit: 8, title: '主题' } });
  assert.equal(resized.modules[1].span, 4);
  assert.equal(resized.modules[1].limit, 8);
  assert.equal(resized.modules[1].title, '主题');
  assert.equal(moved.modules[1].span, 12);
});

test('draft edits cannot remove or duplicate the required modules and cannot exceed forty', () => {
  const original = home(), change = fn('applyHomeEdit');
  for (const type of ['search', 'pages', 'recent', 'tags']) assert.throws(() => change(original, { kind: 'remove', id: `home_${type}` }), /基础模块/);
  assert.throws(() => change(original, { kind: 'add', type: 'search' }), /基础模块/);
  const withoutFeatured = change(original, { kind: 'remove', id: 'home_featured' });
  assert.equal(withoutFeatured.modules.length, 4);
  const full = Array.from({ length: 36 }, (_, index) => module('content', { id: `home_custom_${index}`, block: block('markdown', { id: `block_custom_${index}` }) })).concat(withoutFeatured.modules);
  assert.throws(() => change(home(full), { kind: 'add', type: 'content', blockType: 'image' }), /40/);
  assert.throws(() => change(original, { kind: 'module', id: 'home_pages', patch: { span: 13 } }), /宽度/);
});

test('content creation and media edits preserve block metadata and clear stale asset references', () => {
  const change = fn('applyHomeEdit');
  const added = change(home(), { kind: 'add', type: 'content', blockType: 'image' });
  const custom = added.modules.at(-1);
  assert.equal(custom.block.type, 'image');
  assert.equal(custom.block.span, 12);
  assert.ok(custom.id && custom.block.id);
  const uploaded = change(added, { kind: 'block', id: custom.id, patch: { url: '/api/projects/project_test/assets/asset_img', assetId: 'asset_img', alt: '流程示意', caption: '第一版' } });
  const edited = change(uploaded, { kind: 'block', id: custom.id, patch: { url: 'https://example.com/next.gif' } });
  assert.equal(edited.modules.at(-1).block.assetId, '');
  assert.equal(edited.modules.at(-1).block.alt, '流程示意');
  assert.equal(edited.modules.at(-1).block.caption, '第一版');
  assert.equal(uploaded.modules.at(-1).block.assetId, 'asset_img');
});


test('homepage component rail keeps palette mounted during module selection and supports every grid column',()=>{
 const p=project(),normal=fn('renderHomePage')(p,{editing:true,canEdit:true,withPalette:true}),selected=fn('renderHomePage')(p,{editing:true,canEdit:true,withPalette:true,selectedModuleId:'home_pages'});
 assert.match(normal,/aria-label="首页组件面板"/);assert.match(normal,/data-component-type="spreadsheet"/);assert.match(normal,/data-component-page="project_home"/);
 assert.match(selected,/data-home-overview hidden/);assert.match(selected,/data-home-owner="home_pages"/);assert.match(selected,/data-home-command="overview"/);assert.match(selected,/data-component-type="diagram"/);
 let changed=fn('applyHomeEdit')(p.home,{kind:'module',id:'home_pages',patch:{span:5,height:360}});assert.equal(changed.modules.find(m=>m.id==='home_pages').span,5);assert.equal(changed.modules.find(m=>m.id==='home_pages').height,360);
 changed=fn('applyHomeEdit')(changed,{kind:'module',id:'home_pages',patch:{height:''}});assert.equal(changed.modules.find(m=>m.id==='home_pages').height,undefined);
 assert.throws(()=>fn('applyHomeEdit')(p.home,{kind:'module',id:'home_pages',patch:{height:10}}),/高度/);
});
