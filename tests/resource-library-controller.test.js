import test from 'node:test';
import assert from 'node:assert/strict';
import { mountResourceLibrary } from '../public/resource-library.js';

// DOM boundary only; indexing, filtering, rendering and asynchronous actions run production code.
class Element {
  constructor(tagName = 'DIV', attributes = {}) {
    this.tagName = tagName; this.attributes = new Map(); this.dataset = {}; this.children = []; this.listeners = new Map();
    this.value = ''; this.disabled = false; this.hidden = false; this.writes = 0; this.ownerDocument = { activeElement: null };
    for (const [name, value] of Object.entries(attributes)) this.setAttribute(name, value);
    this.classList = { toggle: (name, active) => {
      const names = new Set((this.attributes.get('class') || '').split(/\s+/).filter(Boolean));
      if (active) names.add(name); else names.delete(name);
      this.setAttribute('class', [...names].join(' '));
    } };
  }
  setAttribute(name, value) { this.attributes.set(name, String(value)); if (name.startsWith('data-')) this.dataset[name.slice(5).replace(/-([a-z])/g, (_, char) => char.toUpperCase())] = String(value); }
  getAttribute(name) { return this.attributes.get(name); }
  append(...children) { for (const child of children) { child.parentElement = this; child.ownerDocument = this.ownerDocument; this.children.push(child); } }
  contains(target) { return this === target || this.children.some(child => child.contains(target)); }
  matches(selector) {
    return selector.split(',').some(part => {
      const attributes = [...part.matchAll(/\[([^=\]]+)(?:="([^"]*)")?\]/g)];
      return attributes.length ? attributes.every(([, key, value]) => this.attributes.has(key) && (value === undefined || this.attributes.get(key) === value)) : this.tagName.toLowerCase() === part.trim().toLowerCase();
    });
  }
  closest(selector) { return this.matches(selector) ? this : this.parentElement?.closest(selector) || null; }
  querySelectorAll(selector) { return this.children.flatMap(child => [...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector)]); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  addEventListener(name, callback) { if (!this.listeners.has(name)) this.listeners.set(name, []); this.listeners.get(name).push(callback); }
  removeEventListener(name, callback) { this.listeners.set(name, (this.listeners.get(name) || []).filter(listener => listener !== callback)); }
  emit(name, target, extra = {}) {
    const event = { target, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.propagationStopped = true; }, ...extra };
    for (const callback of this.listeners.get(name) || []) callback(event);
    return event;
  }
  set innerHTML(value) { this.html = value; this.writes++; for (const child of this.children) child.parentElement = null; this.children = []; }
  get innerHTML() { return this.html || ''; }
  focus() { this.ownerDocument.activeElement = this; }
  select() { this.selected = true; }
}

const projectFixture = () => ({ id: 'project', name: '样例项目', documents: [], pages: [
  { id: 'page', title: '模拟研究', archived: false, updatedAt: '2026-11-05T00:00:00Z', blocks: [
    { id: 'code', type: 'webgl', caption: '轨道模拟', content: 'const orbitRadius = 2;' },
    { id: 'plot', type: 'plot', plot: { title: '振幅曲线', expressions: [{ expression: 'sin(x)' }] } },
  ] },
] });
const nextTurn = () => new Promise(resolve => setImmediate(resolve));

function harness(options = {}) {
  let project = projectFixture();
  const root = new Element();
  const controller = mountResourceLibrary(root, { getProject: () => project, ...options });
  const nodes = {};
  for (const [name, tag, key] of [['shell', 'SECTION', 'library'], ['results', 'DIV', 'results'], ['status', 'SPAN', 'status'], ['count', 'SPAN', 'count'], ['pagination', 'NAV', 'pagination'], ['search', 'INPUT', 'search'], ['sort', 'SELECT', 'sort']]) {
    const element = new Element(tag, { [`data-resource-${key}`]: '' }); root.append(element); nodes[name] = element;
  }
  function button(attribute, value) { const button = new Element('BUTTON', { [`data-resource-${attribute}`]: value }); root.append(button); return button; }
  controller.update();
  return { root, controller, ...nodes, button, project: () => project, setProject(next) { project = next; }, click(attribute, value) { return root.emit('click', button(attribute, value)); } };
}

test('library state survives project updates and reopening without any project mutations', async () => {
  const h = harness(), original = structuredClone(h.project());
  h.click('view', 'list'); h.click('category', 'webgl');
  h.search.value = 'orbitRadius'; h.root.emit('input', h.search);
  await new Promise(resolve => setTimeout(resolve, 120));
  assert.equal((h.results.innerHTML.match(/data-resource-item=/g) || []).length, 1);
  assert.equal(h.controller.getState().query, 'orbitRadius');
  assert.deepEqual(h.project(), original);
  h.project().pages[0].blocks.push({ id: 'second', type: 'webgl', caption: '第二个轨道', content: 'const orbitRadius = 7;' });
  h.controller.update();
  assert.equal((h.results.innerHTML.match(/data-resource-item=/g) || []).length, 2);
  assert.equal(h.controller.getState().view, 'list');
  const state = h.controller.getState(); h.controller.destroy();
  const next = harness({ initialState: state });
  assert.deepEqual(next.controller.getState(), { query: 'orbitRadius', category: 'webgl', sort: 'recent', view: 'list', page: 1 });
  next.controller.focusSearch(); assert.equal(next.search.selected, true); next.controller.destroy();
});

test('opening uses the latest source synchronously within the gesture and suppresses duplicate pending actions', async () => {
  let finish, opened, count = 0, closed = 0;
  const h = harness({ openInNewTab: true, onOpen(resource, options) { count++; opened = { resource, options }; return new Promise(resolve => { finish = resolve; }); }, onClose() { closed++; } });
  h.project().pages[0].blocks[0].caption = '已更新的标题';
  h.click('open', 'page:page:code');
  assert.equal(count, 1, 'new-tab callbacks run before yielding user activation');
  assert.equal(opened.resource.title, '已更新的标题');
  assert.deepEqual([opened.resource.projectId, opened.resource.pageId, opened.resource.blockId, opened.resource.docId], ['project', 'page', 'code', '']);
  assert.deepEqual(opened.options, { newTab: true });
  h.click('open', 'page:page:plot'); assert.equal(count, 1);
  assert.match(h.status.textContent, /正在打开/);
  finish(); await nextTurn();
  assert.equal(closed, 0, 'the caller retains ownership of dialog closing');
  assert.equal(h.status.textContent, ''); h.controller.destroy();
});

test('failed async actions preserve filters, show the real reason, and remain retryable', async () => {
  let attempts = 0;
  const h = harness({ onOpen: async () => { attempts++; if (attempts === 1) throw new Error('弹出窗口被阻止，请允许此站点打开窗口。'); } });
  h.click('category', 'webgl'); h.click('open', 'page:page:code'); await nextTurn();
  assert.match(h.status.textContent, /打开失败.*弹出窗口被阻止/);
  assert.equal(h.status.getAttribute('role'), 'alert');
  assert.equal(h.controller.getState().category, 'webgl');
  assert.match(h.results.innerHTML, /轨道模拟/);
  h.click('open', 'page:page:code'); await nextTurn();
  assert.equal(attempts, 2); assert.equal(h.status.textContent, ''); h.controller.destroy();
});

test('insert permissions are checked at action time and failed inserts do not close the library', async () => {
  let allowed = true, inserted = 0, closed = 0;
  const h = harness({ getCanInsert: () => allowed, onInsert: async () => { inserted++; throw new Error('内容版本已更新，请重新载入页面后重试。'); }, onClose: () => { closed++; } });
  assert.match(h.results.innerHTML, /data-resource-insert=/);
  allowed = false; h.click('insert', 'page:page:code'); await nextTurn();
  assert.equal(inserted, 0); assert.match(h.status.textContent, /编辑权限/);
  allowed = true; h.controller.update(); h.click('insert', 'page:page:code'); await nextTurn();
  assert.equal(inserted, 1); assert.equal(closed, 0); assert.match(h.status.textContent, /版本已更新/);
  h.controller.destroy();
});

test('stale resources and changed workspaces cannot invoke open callbacks', async () => {
  let opened = 0;
  const h = harness({ onOpen: () => { opened++; } });
  h.project().pages[0].archived = true;
  h.click('open', 'page:page:code'); await nextTurn();
  assert.equal(opened, 0); assert.match(h.status.textContent, /回收站/); assert.doesNotMatch(h.results.innerHTML, /data-resource-item=/);
  h.project().pages[0].archived = false; h.controller.update(); h.setProject({ ...h.project(), id: 'other_project' });
  h.click('open', 'page:page:code'); await nextTurn();
  assert.equal(opened, 0); assert.match(h.status.textContent, /工作空间已切换/); h.controller.destroy();
});

test('destroy detaches listeners and ignores delayed completions without cancelling an already requested action', async () => {
  let finish, calls = 0;
  const h = harness({ onOpen: () => { calls++; return new Promise(resolve => { finish = resolve; }); } });
  h.click('open', 'page:page:code'); h.controller.destroy();
  const writes = h.results.writes;
  finish(); await nextTurn();
  assert.equal(h.results.writes, writes);
  h.click('open', 'page:page:code'); assert.equal(calls, 1);
  assert.equal([...h.root.listeners.values()].flat().length, 0);
});

test('Escape clears the local query before the parent dialog handles closing', () => {
  const h = harness({ initialState: { query: '轨道', category: 'webgl' } });
  const first = h.root.emit('keydown', h.search, { key: 'Escape' });
  assert.equal(first.defaultPrevented, true); assert.equal(first.propagationStopped, true);
  assert.equal(h.controller.getState().query, ''); assert.equal(h.controller.getState().category, 'webgl');
  const second = h.root.emit('keydown', h.search, { key: 'Escape' }); assert.notEqual(second.defaultPrevented, true);
  h.controller.destroy();
});

test('a lost project snapshot removes stale resources and reports the unavailable project', () => {
  const h = harness();
  h.setProject(null); h.controller.update();
  assert.match(h.status.textContent, /尚未就绪|数据不可用/);
  assert.doesNotMatch(h.results.innerHTML, /data-resource-item=|暂无资料/);
  h.controller.destroy();
});

test('Escape used by an input method does not clear the search', () => {
  const h = harness({ initialState: { query: '轨道' } });
  const event = h.root.emit('keydown', h.search, { key: 'Escape', isComposing: true });
  assert.equal(h.controller.getState().query, '轨道');
  assert.notEqual(event.defaultPrevented, true);
  h.controller.destroy();
});

test('create and import run within the click gesture, honor current permissions and forward new-tab intent', async()=>{
 let writable=true,finish;const calls=[];
 const h=harness({getCanManage:()=>writable,openInNewTab:true,onCreate:(kind,options)=>{calls.push(['create',kind,options]);return new Promise(resolve=>{finish=resolve;});},onImport:options=>{calls.push(['import',options]);return true;}});
 h.click('create','spreadsheet');assert.deepEqual(calls,[['create','spreadsheet',{newTab:true}]]);
 h.click('action','import');assert.equal(calls.length,1,'pending management actions cannot be duplicated');
 finish(true);await nextTurn();h.click('action','import');assert.deepEqual(calls[1],['import',{newTab:true}]);await nextTurn();
 writable=false;h.click('create','plot');await nextTurn();assert.equal(calls.length,2);assert.match(h.status.textContent,/权限|编辑/);h.controller.destroy();
});

test('drag uses the latest indexed resource and defers result replacement until the source gesture finishes',()=>{
 let started;const h=harness({getCanDrag:()=>true,onDragStart:(resource,event)=>{started={resource,event};return true;}});
 const card=new Element('LI',{'data-resource-item':'page:page:code'});h.results.append(card);h.project().pages[0].blocks[0].caption='拖拽时的名称';
 const before=h.results.writes,event=h.root.emit('dragstart',card,{dataTransfer:{}});
 assert.equal(started.resource.title,'拖拽时的名称');assert.equal(started.event,event);assert.notEqual(event.defaultPrevented,true);
 h.project().pages[0].blocks.push({id:'later',type:'webgl',content:'later()'});h.controller.update();assert.equal(h.results.writes,before,'the native drag source must stay connected');
 h.controller.finishDrag();assert.equal(h.results.writes,before+1);assert.equal((h.results.innerHTML.match(/data-resource-item=/g)||[]).length,3);h.controller.destroy();
});

test('stale, busy or read-only library cards cannot start a resource drag',async()=>{
 let writable=true,started=0;const h=harness({getCanDrag:()=>writable,onDragStart:()=>{started++;return true;}}),card=new Element('LI',{'data-resource-item':'page:page:code'});h.root.append(card);
 writable=false;assert.equal(h.root.emit('dragstart',card,{dataTransfer:{}}).defaultPrevented,true);
 writable=true;h.project().pages[0].blocks=[];assert.equal(h.root.emit('dragstart',card,{dataTransfer:{}}).defaultPrevented,true);assert.equal(started,0);h.controller.destroy();
});

test('visual boards can open but cannot be inserted or dragged as unsupported blocks', async () => {
  const actions = [];
  const h = harness({onOpen: record => actions.push(record.id), onInsert: () => actions.push('insert'), onDragStart: () => actions.push('drag')});
  h.project().resources = [{id:'board', type:'visualBoard', name:'白板', board:{version:1,elements:[]}}];
  h.controller.update();
  const card = new Element('LI', {'data-resource-item':'resource:board'});
  h.root.append(card);
  assert.equal(h.root.emit('dragstart', card, {dataTransfer:{}}).defaultPrevented, true);
  h.click('insert', 'resource:board');
  await nextTurn();
  h.click('open', 'resource:board');
  await nextTurn();
  assert.deepEqual(actions, ['resource:board']);
  h.controller.destroy();
});
