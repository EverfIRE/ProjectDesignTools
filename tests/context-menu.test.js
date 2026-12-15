import test from 'node:test';
import assert from 'node:assert/strict';
import {mountContextMenu} from '../public/context-menu.js';

class SurfaceEvent extends Event {
  constructor(type, options = {}) {
    super(type, {bubbles: true, cancelable: true});
    for (const [key, value] of Object.entries(options)) Object.defineProperty(this, key, {value, configurable: true});
  }
  stopPropagation() { this.stopped = true; super.stopPropagation(); }
  stopImmediatePropagation() { this.immediate = true; this.stopPropagation(); super.stopImmediatePropagation(); }
}

class Surface {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName.toUpperCase(); this.ownerDocument = ownerDocument;
    this.parentNode = null; this.children = []; this.attributes = new Map();
    this.style = {}; this.dataset = {}; this.listeners = new Map(); this._text = '';
    this.disabled = false; this.tabIndex = -1;
    this.classList = {
      add: (...names) => { this.className = [...new Set([...this.className.split(/\s+/).filter(Boolean), ...names])].join(' '); },
      remove: (...names) => { this.className = this.className.split(/\s+/).filter(name => !names.includes(name)).join(' '); },
      contains: name => this.className.split(/\s+/).includes(name),
    };
  }
  get parentElement() { return this.parentNode?.tagName ? this.parentNode : null; }
  get className() { return this.attributes.get('class') || ''; }
  set className(value) { this.attributes.set('class', value); }
  get textContent() { return this._text + this.children.map(child => child.textContent).join(''); }
  set textContent(value) { this._text = String(value); this.replaceChildren(); }
  get isConnected() { return this.ownerDocument?.contains(this) || false; }
  get isContentEditable() { const node = this.closest('[contenteditable]'); return !!node && node.getAttribute('contenteditable') !== 'false'; }
  append(...children) { for (const child of children) { child.remove(); child.parentNode = this; this.children.push(child); } }
  appendChild(child) { this.append(child); return child; }
  replaceChildren(...children) { for (const child of this.children) child.parentNode = null; this.children = []; this.append(...children); }
  remove() { if (this.parentNode?.children) this.parentNode.children = this.parentNode.children.filter(node => node !== this); this.parentNode = null; }
  setAttribute(name, value) {
    this.attributes.set(name, String(value));
    if (name.startsWith('data-')) this.dataset[name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = String(value);
    if (name === 'tabindex') this.tabIndex = Number(value);
  }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  hasAttribute(name) { return this.attributes.has(name); }
  removeAttribute(name) { this.attributes.delete(name); }
  matches(selector) {
    return selector.split(',').some(part => {
      part = part.trim();
      const attrs = [...part.matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)];
      if (attrs.some(([, key, value]) => !this.hasAttribute(key) || (value !== undefined && this.getAttribute(key) !== value))) return false;
      const classes = [...part.matchAll(/\.([\w-]+)/g)];
      if (classes.some(([, value]) => !this.classList.contains(value))) return false;
      const tag = part.match(/^[a-z][\w-]*/i)?.[0];
      return !tag || tag.toUpperCase() === this.tagName;
    });
  }
  closest(selector) { for (let node = this; node?.tagName; node = node.parentElement) if (node.matches(selector)) return node; return null; }
  contains(target) { for (let node = target; node; node = node.parentNode) if (node === this) return true; return false; }
  querySelectorAll(selector) { return this.children.flatMap(child => [...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector)]); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  getBoundingClientRect() {
    const box = this.bounds || (this.getAttribute('role') === 'menu' ? {left: 0, top: 0, width: 250, height: 12 + this.children.length * 36} : {left: 40, top: 60, width: 100, height: 30});
    // A border-box cannot shrink below its padding plus borders, even with max-width.
    const isMenu = this.getAttribute('role') === 'menu';
    const edge = isMenu ? 2 * (Number.parseFloat(this.style.padding ?? '5') + Number.parseFloat(this.style.borderWidth ?? '1')) : 0;
    const width = Math.max(edge, Math.min(box.width, parseFloat(this.style.maxWidth) || box.width));
    const height = Math.max(edge, Math.min(box.height, parseFloat(this.style.maxHeight) || box.height));
    const left = parseFloat(this.style.left) || box.left, top = parseFloat(this.style.top) || box.top;
    return {...box, left, top, width, height, right: left + width, bottom: top + height};
  }
  focus() { this.ownerDocument.activeElement = this; }
  scrollIntoView() {}
  addEventListener(type, handler, options = {}) {
    const capture = typeof options === 'boolean' ? options : !!options.capture;
    const handlers = this.listeners.get(type) || [];
    handlers.push({handler, capture}); this.listeners.set(type, handlers);
  }
  removeEventListener(type, handler, options = {}) {
    const capture = typeof options === 'boolean' ? options : !!options.capture;
    this.listeners.set(type, (this.listeners.get(type) || []).filter(entry => entry.handler !== handler || entry.capture !== capture));
  }
  dispatchEvent(event) {
    if (!event.target) Object.defineProperty(event, 'target', {value: this});
    const path = []; for (let node = this; node; node = node.parentNode) path.push(node);
    for (const capture of [true, false]) {
      for (const node of capture ? [...path].reverse() : path) {
        Object.defineProperty(event, 'currentTarget', {value: node, configurable: true});
        for (const entry of [...(node.listeners.get(event.type) || [])]) {
          if (entry.capture !== capture) continue;
          entry.handler.call(node, event);
          if (event.immediate) break;
        }
        if (event.stopped) return !event.defaultPrevented;
      }
    }
    return !event.defaultPrevented;
  }
}

function harness(options = {}) {
  const doc = new Surface('#document'); doc.nodeType = 9; doc.ownerDocument = null;
  const view = new Surface('#window', doc); view.innerWidth = options.width ?? 800; view.innerHeight = options.height ?? 600;
  if (options.viewport) view.visualViewport = Object.assign(new Surface('#viewport', doc), options.viewport);
  doc.defaultView = view; doc.parentNode = view;
  doc.documentElement = new Surface('html', doc); doc.append(doc.documentElement);
  doc.body = new Surface('body', doc); doc.documentElement.append(doc.body); doc.activeElement = doc.body;
  doc.createElement = name => new Surface(name, doc);
  doc.getSelection = () => doc.selection || {isCollapsed: true, rangeCount: 0};
  const observers = [];
  view.MutationObserver = class {
    constructor(callback) { this.callback = callback; this.connected = false; observers.push(this); }
    observe() { this.connected = true; }
    disconnect() { this.connected = false; }
  };
  const root = doc.createElement('main'); doc.body.append(root);
  const target = doc.createElement('article'); target.tabIndex = 0; root.append(target);
  const emit = (node, type, values = {}) => { const event = new SurfaceEvent(type, values); node.dispatchEvent(event); return event; };
  const menu = () => doc.body.querySelector('[role="menu"]');
  const items = () => menu()?.querySelectorAll('[role="menuitem"]') || [];
  return {doc, view, root, target, emit, menu, items, mutate: () => observers.filter(item => item.connected).forEach(item => item.callback([]))};
}

function setup(options = {}) {
  const h = harness(options); const calls = []; const errors = [];
  let current = 'a', writable = true;
  const source = {pageId: 'a', detail: {blockId: 'one'}};
  const controller = mountContextMenu({
    root: h.root,
    resolveContext: () => ({label: '页面操作', source, isCurrent: captured => captured.pageId === current, items: [
      {id: 'open', label: '打开页面', run: captured => calls.push(['open', captured])},
      'divider',
      {id: 'edit', label: '编辑页面', enabled: () => writable, run: captured => calls.push(['edit', captured])},
      {id: 'archive', label: '归档页面', danger: true, enabled: false, run: () => calls.push(['archive'])},
    ]}),
    onError: error => errors.push(error),
  });
  return {...h, calls, errors, source, controller, setCurrent: value => {current = value;}, setWritable: value => {writable = value;}};
}

const openAt = h => h.emit(h.target, 'contextmenu', {clientX: 740, clientY: 570, button: 2});
const key = (h, value, values = {}) => h.emit(h.doc.activeElement, 'keydown', {key: value, ...values});

test('scoped menu renders literal labels, action semantics and captured source data', () => {
  const h = setup(); const opening = openAt(h);
  assert.equal(opening.defaultPrevented, true);
  assert.equal(h.menu().getAttribute('aria-label'), '页面操作');
  assert.equal(h.menu().getAttribute('aria-orientation'), 'vertical');
  assert.equal(h.items().length, 3);
  assert.equal(h.menu().querySelectorAll('[role="separator"]').length, 1);
  assert.equal(h.items()[2].getAttribute('aria-disabled'), 'true');
  h.source.detail.blockId = 'changed';
  h.emit(h.items()[0], 'click', {clientX: 600, clientY: 480, detail: 1});
  assert.equal(h.calls[0][1].detail.blockId, 'one');
  assert.equal(Object.isFrozen(h.calls[0][1]), true);
  assert.equal(Object.isFrozen(h.calls[0][1].detail), true);
  assert.equal(h.menu(), null);
  h.controller.destroy();
});

test('an unhandled scope or a nested owner keeps the browser or tool context menu', () => {
  const h = harness(); let resolved = 0;
  const controller = mountContextMenu({root: h.root, resolveContext: () => {resolved++; return null;}});
  assert.equal(openAt(h).defaultPrevented, false);
  h.target.addEventListener('contextmenu', event => event.preventDefault());
  openAt(h);
  assert.equal(resolved, 1);
  controller.destroy();
});

test('native editable, graph, spreadsheet, media and selected-text contexts are exempt', () => {
  const h = harness(); let resolved = 0;
  const controller = mountContextMenu({root: h.root, resolveContext: () => {resolved++; return null;}});
  for (const tag of ['input', 'textarea', 'select', 'video', 'audio', 'iframe', 'canvas', 'object', 'embed']) {
    const element = h.doc.createElement(tag); h.target.append(element);
    assert.equal(h.emit(element, 'contextmenu').defaultPrevented, false, tag);
  }
  for (const attributes of [{contenteditable: 'true'}, {class: 'graph-svg'}, {class: 'ws-editor'}, {'data-native-context-menu': ''}, {'data-context-menu': 'native'}, {role: 'textbox'}]) {
    const surface = h.doc.createElement('div'); for (const [name, value] of Object.entries(attributes)) surface.setAttribute(name, value);
    const child = h.doc.createElement('span'); surface.append(child); h.target.append(surface);
    h.emit(child, 'contextmenu');
    h.emit(child, 'keydown', {key: 'F10', shiftKey: true});
  }
  h.doc.selection = {isCollapsed: false, rangeCount: 1}; openAt(h);
  assert.equal(resolved, 0);
  controller.destroy();
});

test('permission and identity are revalidated at activation, and detached targets cannot act', () => {
  const h = setup(); openAt(h); h.setWritable(false);
  h.emit(h.items()[1], 'click'); assert.deepEqual(h.calls, []);
  openAt(h); h.setCurrent('b'); h.emit(h.items()[0], 'click'); assert.deepEqual(h.calls, []);
  h.setCurrent('a'); openAt(h); h.target.remove();
  h.emit(h.items()[0], 'click'); assert.deepEqual(h.calls, []);
  h.controller.destroy();
});

test('keyboard arrows, Home and End skip disabled actions; Enter calls once', () => {
  const h = setup(); h.target.focus();
  assert.equal(key(h, 'F10', {shiftKey: true}).defaultPrevented, true);
  assert.equal(h.doc.activeElement, h.items()[0]);
  key(h, 'ArrowUp'); assert.equal(h.doc.activeElement, h.items()[1]);
  key(h, 'ArrowDown'); assert.equal(h.doc.activeElement, h.items()[0]);
  key(h, 'End'); assert.equal(h.doc.activeElement, h.items()[1]);
  key(h, 'Home'); assert.equal(h.doc.activeElement, h.items()[0]);
  key(h, 'ArrowDown'); key(h, 'Enter');
  assert.equal(h.calls.length, 1); assert.equal(h.calls[0][0], 'edit'); assert.equal(h.menu(), null);
  h.controller.destroy();
});

test('keyboard access recovers from a menu whose actions were all disabled', () => {
  const h = harness(); let enabled = false, calls = 0;
  const controller = mountContextMenu({root: h.root, resolveContext: () => ({
    source: {pageId: 'a'}, isCurrent: () => true,
    items: ['one', 'two', 'three'].map(id => ({id, label: id, enabled: () => enabled, run: () => calls++})),
  })});
  openAt(h); assert.equal(h.doc.activeElement, h.menu());
  key(h, 'Enter'); assert.equal(calls, 0);
  enabled = true;
  key(h, 'ArrowUp'); assert.equal(h.doc.activeElement, h.items()[2]);
  key(h, ' ', {repeat: true}); assert.equal(calls, 0);
  key(h, ' '); assert.equal(calls, 1); assert.equal(h.menu(), null);
  controller.destroy();
});

test('ContextMenu opens at the focused target and Escape returns focus', () => {
  const h = setup(); h.target.bounds = {left: 20, top: 30, width: 100, height: 40}; h.target.focus();
  key(h, 'ContextMenu');
  assert.equal(parseFloat(h.menu().style.left), 20);
  assert.equal(parseFloat(h.menu().style.top), 70);
  assert.equal(key(h, 'Escape').defaultPrevented, true);
  assert.equal(h.menu(), null); assert.equal(h.doc.activeElement, h.target);
  h.controller.destroy();
});

test('menu input does not bubble into editor handlers, including a trailing double click', () => {
  const h = setup(); let editorClicks = 0, editorKeys = 0;
  h.doc.addEventListener('click', () => editorClicks++);
  h.doc.addEventListener('dblclick', () => editorClicks++);
  h.doc.addEventListener('keydown', () => editorKeys++);
  openAt(h); const item = h.items()[0]; const bounds = h.menu().getBoundingClientRect();
  key(h, 'ArrowDown'); assert.equal(editorKeys, 0);
  h.emit(item, 'pointerdown');
  h.emit(item, 'click', {clientX: bounds.left + 10, clientY: bounds.top + 10, detail: 1});
  h.emit(h.target, 'click', {clientX: bounds.left + 10, clientY: bounds.top + 10, detail: 2});
  h.emit(h.target, 'dblclick', {clientX: bounds.left + 10, clientY: bounds.top + 10, detail: 2});
  assert.equal(editorClicks, 0); assert.equal(h.calls.length, 1);
  h.controller.destroy();
});

test('outside pointer, wheel, scrolling, navigation and source mutations dismiss; own scrolling remains usable', () => {
  const h = setup();
  openAt(h); h.emit(h.menu(), 'scroll'); assert.ok(h.menu());
  h.emit(h.target, 'scroll'); assert.equal(h.menu(), null);
  openAt(h); h.emit(h.menu(), 'wheel'); assert.ok(h.menu());
  assert.equal(h.emit(h.target, 'wheel').defaultPrevented, false);assert.equal(h.menu(), null);
  openAt(h); h.emit(h.target, 'pointerdown'); assert.equal(h.menu(), null);
  for (const event of ['hashchange', 'popstate', 'pagehide', 'resize', 'blur']) {
    openAt(h); h.emit(h.view, event); assert.equal(h.menu(), null, event);
  }
  openAt(h); h.setCurrent('b'); h.mutate(); assert.equal(h.menu(), null);
  h.controller.destroy();
});

test('scroll and visual viewport events queued before opening do not dismiss a newly positioned menu', () => {
  const h = setup({viewport: {width: 800, height: 600, offsetTop: 0, offsetLeft: 0, scale: 1}});
  h.root.scrollTop = 123;
  h.root.scrollLeft = 8;
  openAt(h);
  h.emit(h.root, 'scroll');
  h.emit(h.view.visualViewport, 'resize');
  h.emit(h.view.visualViewport, 'scroll');
  assert.ok(h.menu());
  h.root.scrollLeft++;
  h.emit(h.root, 'scroll');
  assert.equal(h.menu(), null);
  openAt(h);
  h.view.visualViewport.height--;
  h.emit(h.view.visualViewport, 'resize');
  assert.equal(h.menu(), null);
  openAt(h);
  h.view.visualViewport.offsetTop++;
  h.emit(h.view.visualViewport, 'scroll');
  assert.equal(h.menu(), null);
  h.controller.destroy();
});

test('refresh reevaluates permissions and replaces focus with an available action', () => {
  const h = setup(); openAt(h); key(h, 'ArrowDown'); h.setWritable(false); h.controller.refresh();
  assert.equal(h.items()[1].disabled, true);
  assert.equal(h.doc.activeElement, h.items()[0]);
  h.controller.destroy();
});

test('menu fits a tiny visual viewport and bottom-right coordinates are clamped', () => {
  for (const options of [{width: 800, height: 600}, {width: 90, height: 60}, {width: 12, height: 14}, {width: 1, height: 1}]) {
    const h = setup(options); openAt(h); const bounds = h.menu().getBoundingClientRect();
    assert.ok(bounds.left >= 0 && bounds.top >= 0);
    assert.ok(bounds.right <= options.width && bounds.bottom <= options.height, JSON.stringify(bounds));
    h.controller.destroy();
  }
  const h = setup();
  h.view.visualViewport = new Surface('#viewport', h.doc);
  Object.assign(h.view.visualViewport, {width: 200, height: 100, offsetLeft: 40, offsetTop: 60});
  openAt(h); const bounds = h.menu().getBoundingClientRect();
  assert.ok(bounds.left >= 40 && bounds.top >= 60 && bounds.right <= 240 && bounds.bottom <= 160);
  h.controller.destroy();
});

test('source switches replace the previous menu and teardown removes all owned listeners', () => {
  const h = setup(); openAt(h); const previous = h.menu(); openAt(h);
  assert.notEqual(h.menu(), previous); assert.equal(previous.isConnected, false);
  h.controller.destroy(); h.controller.destroy();
  assert.equal(h.menu(), null); assert.equal(openAt(h).defaultPrevented, false);
  for (const node of [h.root, h.doc, h.view]) assert.equal([...node.listeners.values()].flat().length, 0);
});

test('errors reach onError, labels stay text, and async callbacks start inside the input gesture', async () => {
  const h = harness(); const errors = []; let started = false;
  const controller = mountContextMenu({root: h.root, onError: error => errors.push(error), resolveContext: () => ({
    label: '操作', source: {pageId: 'a'}, isCurrent: () => true,
    items: [{id: 'unsafe', label: '<img src=x onerror=alert(1)>', run: () => {started = true; return Promise.reject(new Error('write failed'));}}],
  })});
  openAt(h);
  assert.equal(h.items()[0].textContent, '<img src=x onerror=alert(1)>');
  assert.equal(h.items()[0].querySelector('img'), null);
  h.emit(h.items()[0], 'click'); assert.equal(started, true);
  await Promise.resolve(); assert.equal(errors[0].message, 'write failed');
  controller.destroy();
});
