import test from 'node:test';
import assert from 'node:assert/strict';
import { mountHomeEditor } from '../public/wiki-home.js';
import * as homeApi from '../public/wiki-home.js';
import { createDefaultHome, createHomeModule } from '../public/core/home.js';
import { createBlock } from '../public/core/wiki.js';

// Small DOM boundary only: draft operations, rendered HTML, event routing,
// asynchronous media handling and listener cleanup all run production code.
class Element {
  constructor(tagName = 'DIV', attrs = {}) {
    this.tagName = tagName; this.attrs = new Map(); this.dataset = {}; this.children = []; this.listeners = new Map(); this.parentElement = null;
    this.writes = 0; this.value = ''; this.disabled = false;
    for (const [name, value] of Object.entries(attrs)) this.setAttribute(name, value);
    this.classList = {
      contains: name => (this.attrs.get('class') || '').split(/\s+/).includes(name),
      add: name => this.setAttribute('class', `${this.attrs.get('class') || ''} ${name}`.trim()),
      remove: (...names) => this.setAttribute('class', (this.attrs.get('class') || '').split(/\s+/).filter(name => !names.includes(name)).join(' ')),
    };
  }
  setAttribute(name, value) {
    this.attrs.set(name, String(value));
    if (name.startsWith('data-')) this.dataset[name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = String(value);
  }
  hasAttribute(name) { return this.attrs.has(name); }
  append(...children) { for (const child of children) { child.parentElement = this; this.children.push(child); } }
  contains(target) { return this === target || this.children.some(child => child.contains(target)); }
  matches(selector) {
    return selector.split(',').some(part => {
      const s = part.trim();
      if (s.startsWith('.')) return this.classList.contains(s.slice(1));
      const attrs = [...s.matchAll(/\[([^=\]]+)(?:="([^"]*)")?\]/g)];
      if (attrs.length) return attrs.every(([, key, value]) => this.attrs.has(key) && (value === undefined || this.attrs.get(key) === value));
      return this.tagName.toLowerCase() === s.toLowerCase();
    });
  }
  closest(selector) { return this.matches(selector) ? this : this.parentElement?.closest(selector) || null; }
  querySelectorAll(selector) { return this.children.flatMap(child => [...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector)]); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  addEventListener(name, callback) { if (!this.listeners.has(name)) this.listeners.set(name, []); this.listeners.get(name).push(callback); }
  removeEventListener(name, callback) { this.listeners.set(name, (this.listeners.get(name) || []).filter(fn => fn !== callback)); }
  emit(name, target, extra = {}) {
    const event = { target, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.propagationStopped = true; }, ...extra };
    for (const callback of this.listeners.get(name) || []) callback(event);
    return event;
  }
  get innerHTML() { return this.html || ''; }
  set innerHTML(value) { this.html = value; this.writes++; for (const child of this.children) child.parentElement = null; this.children = []; }
  get isConnected() { return !!this.parentElement; }
  getBoundingClientRect() { return { top: 100, height: 200 }; }
}

function harness(options = {}) {
  const root = new Element(), status = new Element('DIV', { class: 'home-status' });
  const save = new Element('BUTTON', { 'data-home-command': 'save' });
  root.append(status, save);
  const project = { id: 'project_home', name: '项目', home: createDefaultHome(), pages: [], documents: [] };
  const controller = mountHomeEditor(root, { project, home: project.home, editing: true, canEdit: true, ...options });
  const module = id => { const el = new Element('SECTION', { 'data-home-module': id }); root.append(el); return el; };
  const input = (parent, attrs, value) => { const el = new Element('INPUT', attrs); el.value = value; parent.append(el); return el; };
  const command = (parent, name) => { const el = new Element('BUTTON', { 'data-home-command': name }); parent.append(el); return el; };
  return { root, status, save, controller, project, module, input, command };
}

function persistentUploads(initialHome) {
  assert.equal(typeof homeApi.createHomeUploadSession, 'function', 'uploads can belong to a draft instead of a mounted controller');
  let home = structuredClone(initialHome), error = '', active = true;
  const onChange = next => { home = structuredClone(next); };
  const uploads = homeApi.createHomeUploadSession({
    projectId: 'project_home', getHome: () => active ? home : null,
    onChange, onError: failure => { error = failure.message; },
  });
  return { uploads, onChange, getHome: () => structuredClone(home), getError: () => error, invalidate() { active = false; } };
}

function startImageUpload(h, id = 'home_media') {
  const input = h.input(h.module(id), { 'data-home-upload': id }, '');
  input.type = 'file'; input.files = [{ name: 'sample.gif', type: 'image/gif', size: 512 }];
  h.root.emit('change', input);
}

const mediaHome = () => {
  const home = createDefaultHome();
  home.modules.push(createHomeModule('content', { id: 'home_media', block: createBlock('image', { id: 'block_media', caption: '原说明' }) }));
  return home;
};

test('typing updates the retained draft without replacing the input or leaking the event', () => {
  let retained;
  const h = harness({ onChange: home => { retained = home; } });
  const title = h.input(h.root, { 'data-home-title': '' }, '首页的新标题');
  const event = h.root.emit('input', title);
  assert.equal(h.controller.getHome().title, '首页的新标题');
  assert.equal(retained.title, '首页的新标题');
  assert.equal(h.root.writes, 0);
  assert.ok(h.root.contains(title));
  assert.equal(event.propagationStopped, true);
  retained.title = '外部改变';
  assert.equal(h.controller.getHome().title, '首页的新标题', 'callback copies cannot mutate controller state');
  h.controller.destroy();
});

test('changing the homepage graph source refreshes its open action and blank hit targets without saving the home', () => {
  const home = createDefaultHome(), graph = createHomeModule('content', { id: 'home_graph', block: createBlock('diagram', { id: 'block_graph' }) });
  home.modules.push(graph);
  let retained, saves = 0;
  const h = harness({ home, withPalette: true, selectedModuleId: graph.id, onChange: value => { retained = value; }, onSave: () => { saves++; } });
  h.project.documents.push({ id: 'flow', name: '关系图', mode: 'text', source: 'flowchart LR; A-->B;' });
  const choose = value => {
    const select = new Element('SELECT', { 'data-home-block-field': 'docId' }); select.value = value; h.module(graph.id).append(select); h.root.emit('change', select);
  };
  choose('flow');
  assert.equal(retained.modules.find(item => item.id === graph.id).block.docId, 'flow');
  assert.match(h.root.innerHTML, /data-graph-link="flow"/);
  const preview = () => /data-home-module="home_graph"[\s\S]*?<div class="home-module-preview([^>]*)>/.exec(h.root.innerHTML)?.[1];
  assert.doesNotMatch(preview(), /\binert\b/);
  assert.match(h.root.innerHTML, /data-home-module="home_graph"[^>]*data-home-selected="true"/);
  choose('');
  assert.match(preview(), /\binert\b/);
  assert.doesNotMatch(h.root.innerHTML, /data-graph-link="flow"/);
  assert.equal(saves, 0); h.controller.destroy();
});

test('moving a module uses the same draft, rerenders the home root, and cleans up listeners', () => {
  const h = harness();
  const down = h.command(h.module('home_search'), 'down');
  h.root.emit('click', down);
  assert.deepEqual(h.controller.getHome().modules.map(item => item.type), ['featured', 'pages', 'search', 'recent', 'tags']);
  assert.equal(h.root.writes, 1);
  assert.ok(h.root.innerHTML.indexOf('data-home-module="home_pages"') < h.root.innerHTML.indexOf('data-home-module="home_search"'));
  const title = h.input(h.root, { 'data-home-title': '' }, '已卸载的输入');
  h.controller.destroy();
  h.root.emit('input', title);
  assert.equal(h.controller.getHome().title, '');
  assert.ok([...h.root.listeners.values()].every(callbacks => callbacks.length === 0));
});

test('native drag handles reorder before and after a target without activating page drag handling', () => {
  const h = harness(), source = h.module('home_tags'), destination = h.module('home_search');
  const handle = new Element('BUTTON', { 'data-home-drag': 'home_tags' }); source.append(handle);
  const dataTransfer = { setData() {} };
  assert.equal(h.root.emit('dragstart', handle, { dataTransfer }).propagationStopped, true);
  assert.equal(h.root.emit('dragover', destination, { dataTransfer, clientY: 120 }).defaultPrevented, true);
  const dropped = h.root.emit('drop', destination, { dataTransfer, clientY: 120 });
  assert.equal(dropped.propagationStopped, true);
  assert.deepEqual(h.controller.getHome().modules.map(item => item.type), ['featured', 'tags', 'search', 'pages', 'recent']);
  const nextSource = h.module('home_tags'), last = h.module('home_recent');
  const nextHandle = new Element('BUTTON', { 'data-home-drag': 'home_tags' }); nextSource.append(nextHandle);
  h.root.emit('dragstart', nextHandle, { dataTransfer });
  h.root.emit('drop', last, { dataTransfer, clientY: 290 });
  assert.deepEqual(h.controller.getHome().modules.map(item => item.type), ['featured', 'search', 'pages', 'recent', 'tags']);
  h.controller.destroy();
});

test('read mode preview callbacks receive the home block and plain content cannot select a page block', () => {
  const imageBlock = createBlock('image', { id: 'block_photo', url: '/assets/photo.gif', alt: '图示' });
  const home = createDefaultHome(); home.modules.push(createHomeModule('content', { block: imageBlock }));
  let opened;
  const h = harness({ home, editing: false, canEdit: false, onLightbox: block => { opened = block; } });
  const content = new Element('DIV', { class: 'home-content-block wiki-block', 'data-block': 'block_photo' }); h.root.append(content);
  const image = new Element('IMG', { 'data-home-lightbox': 'block_photo' }); content.append(image);
  assert.equal(h.root.emit('click', image).propagationStopped, true);
  assert.equal(opened.id, 'block_photo');
  assert.equal(opened.url, '/assets/photo.gif');
  const plain = new Element('P'); content.append(plain);
  assert.equal(h.root.emit('click', plain).propagationStopped, true);
  const link = new Element('A', { 'data-wiki-page': 'page_intro' }); content.append(link);
  assert.notEqual(h.root.emit('click', link).propagationStopped, true, 'page links still reach the application router');
  h.controller.destroy();
});

test('upload completion attaches the returned asset without losing text typed during upload', async () => {
  let completeUpload;
  const home = createDefaultHome(); home.modules.push(createHomeModule('content', { id: 'home_media', block: createBlock('image', { alt: '原替代文字' }) }));
  const h = harness({ home, onUpload: () => new Promise(resolve => { completeUpload = resolve; }) });
  const media = h.module('home_media');
  const input = h.input(media, { 'data-home-upload': 'home_media' }, ''); input.type = 'file'; input.files = [{ name: 'sample.gif', type: 'image/gif', size: 512 }];
  h.root.emit('change', input);
  const caption = h.input(media, { 'data-home-block-field': 'caption' }, '上传时写下的说明');
  h.root.emit('input', caption);
  completeUpload({ id: 'asset_photo', url: '/api/projects/project_home/assets/asset_photo', name: 'sample.gif' });
  await new Promise(resolve => setImmediate(resolve));
  const uploaded = h.controller.getHome().modules.at(-1).block;
  assert.equal(uploaded.assetId, 'asset_photo');
  assert.equal(uploaded.url, '/api/projects/project_home/assets/asset_photo');
  assert.equal(uploaded.alt, '原替代文字');
  assert.equal(uploaded.caption, '上传时写下的说明');
  assert.match(h.root.innerHTML, /data-home-lightbox=/);
  h.controller.destroy();
});

test('failed uploads keep the draft and display the service error', async () => {
  const home = createDefaultHome(); home.modules.push(createHomeModule('content', { id: 'home_media', block: createBlock('video', { caption: '保留说明' }) }));
  const h = harness({ home, onUpload: async () => { throw new Error('需先创建服务器项目'); } });
  const input = h.input(h.module('home_media'), { 'data-home-upload': 'home_media' }, ''); input.type = 'file'; input.files = [{ name: 'demo.mp4', type: 'video/mp4', size: 512 }];
  h.root.emit('change', input);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.controller.getHome().modules.at(-1).block.caption, '保留说明');
  assert.equal(h.controller.getHome().modules.at(-1).block.assetId, '');
  assert.match(h.status.innerHTML, /需先创建服务器项目/);
  h.controller.destroy();
});

test('conflicting and reader controllers cannot send or mutate a home configuration', () => {
  let saves = 0;
  const h = harness({ conflict: true, onSave: () => { saves++; } });
  h.root.emit('click', h.command(h.root, 'save'));
  assert.equal(saves, 0);
  h.controller.destroy();
  const reader = harness({ editing: false, canEdit: false, onSave: () => { saves++; } });
  reader.root.emit('input', reader.input(reader.root, { 'data-home-title': '' }, '不应写入'));
  reader.root.emit('click', reader.command(reader.root, 'save'));
  assert.equal(reader.controller.getHome().title, '');
  assert.equal(saves, 0);
  reader.controller.destroy();
});

test('an upload survives controller replacement and keeps saving disabled on the same draft', async () => {
  const state = persistentUploads(mediaHome());
  let finish;
  const first = harness({ home: state.getHome(), uploads: state.uploads, onChange: state.onChange, onUpload: () => new Promise(resolve => { finish = resolve; }) });
  startImageUpload(first);
  assert.equal(first.save.disabled, true);
  first.controller.destroy();

  const second = harness({ home: state.getHome(), uploads: state.uploads, onChange: state.onChange });
  assert.equal(second.save.disabled, true, 'remount must retain the outstanding upload lock');
  assert.equal(second.controller.hasPendingUploads(), true);
  const caption = second.input(second.module('home_media'), { 'data-home-block-field': 'caption' }, '重绘后更新的说明');
  second.root.emit('input', caption);

  finish({ id: 'asset_retained', url: '/api/projects/project_home/assets/asset_retained', name: 'sample.gif' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(state.getHome().modules.at(-1).block.assetId, 'asset_retained');
  assert.equal(state.getHome().modules.at(-1).block.caption, '重绘后更新的说明');
  assert.equal(second.controller.getHome().modules.at(-1).block.assetId, 'asset_retained');
  assert.equal(second.controller.hasPendingUploads(), false);
  assert.match(second.root.innerHTML, /\/api\/projects\/project_home\/assets\/asset_retained/);
  assert.doesNotMatch(second.root.innerHTML, /data-home-command="save"[^>]*disabled/);
  second.controller.destroy(); state.uploads.cancel();
});

test('an upload finishing on another application route still updates its retained home draft', async () => {
  const state = persistentUploads(mediaHome());
  let finish;
  const first = harness({ home: state.getHome(), uploads: state.uploads, onChange: state.onChange, onUpload: () => new Promise(resolve => { finish = resolve; }) });
  startImageUpload(first);
  first.controller.destroy();
  finish({ id: 'asset_background', url: '/api/projects/project_home/assets/asset_background' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(state.getHome().modules.at(-1).block.assetId, 'asset_background');
  assert.equal(state.uploads.hasPendingUploads(), false);
  const returned = harness({ home: state.getHome(), uploads: state.uploads, onChange: state.onChange });
  assert.equal(returned.controller.getHome().modules.at(-1).block.assetId, 'asset_background');
  returned.controller.destroy(); state.uploads.cancel();
});

test('cancelling or invalidating a draft prevents its old upload from attaching to another target', async () => {
  for (const invalidate of ['cancel', 'project-change']) {
    const state = persistentUploads(mediaHome());
    let finish;
    const first = harness({ home: state.getHome(), uploads: state.uploads, onChange: state.onChange, onUpload: () => new Promise(resolve => { finish = resolve; }) });
    startImageUpload(first); first.controller.destroy();
    if (invalidate === 'cancel') state.uploads.cancel(); else state.invalidate();
    const next = mediaHome(); next.title = '另一份草稿'; state.onChange(next);
    finish({ id: 'asset_stale', url: '/api/projects/project_home/assets/asset_stale' });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(state.getHome().title, '另一份草稿');
    assert.equal(state.getHome().modules.at(-1).block.assetId, '');
    assert.equal(state.getError(), '');
    assert.equal(state.uploads.hasPendingUploads(), false);
    state.uploads.cancel();
  }
});

test('late uploads cannot replace a recreated block or a newer explicit media address', async () => {
  for (const replacement of ['block', 'url']) {
    const state = persistentUploads(mediaHome());
    let finish;
    const first = harness({ home: state.getHome(), uploads: state.uploads, onChange: state.onChange, onUpload: () => new Promise(resolve => { finish = resolve; }) });
    startImageUpload(first); first.controller.destroy();
    const next = state.getHome();
    if (replacement === 'block') next.modules.at(-1).block = createBlock('image', { id: 'block_replacement', caption: '新内容' });
    else next.modules.at(-1).block.url = 'https://example.com/newer.gif';
    state.onChange(next);
    finish({ id: 'asset_stale', url: '/api/projects/project_home/assets/asset_stale' });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(state.getHome(), next);
    assert.match(state.getError(), /已上传.*媒体库/);
    assert.equal(state.uploads.hasPendingUploads(), false);
    state.uploads.cancel();
  }
});

test('upload failure after remount remains visible on the current controller and keeps its draft', async () => {
  const state = persistentUploads(mediaHome());
  let fail;
  const first = harness({ home: state.getHome(), uploads: state.uploads, onChange: state.onChange, onUpload: () => new Promise((resolve, reject) => { fail = reject; }) });
  startImageUpload(first); first.controller.destroy();
  const second = harness({ home: state.getHome(), uploads: state.uploads, onChange: state.onChange });
  fail(new Error('服务器存储空间不足'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(state.getHome().modules.at(-1).block.caption, '原说明');
  assert.equal(state.getError(), '服务器存储空间不足');
  assert.match(second.status.innerHTML, /服务器存储空间不足/);
  assert.equal(second.save.disabled, false);
  assert.equal(second.controller.hasPendingUploads(), false);
  second.controller.destroy(); state.uploads.cancel();
});
