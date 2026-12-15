import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { mountThemeEditor } from '../public/theme-editor.js';
import { DEFAULT_THEME, THEME_FIELDS, THEME_PRESETS, THEME_SCHEMA, THEME_STORAGE_KEY, serializeTheme, parseTheme } from '../public/core/theme.js';

// A deliberately small DOM fixture runs the production mount and its event handlers.
// It checks state/text/side effects; it does not stand in for browser rendering QA.
class EventTargetFixture {
  listeners = new Map();
  addEventListener(type, handler) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(handler);
  }
  removeEventListener(type, handler) { this.listeners.get(type)?.delete(handler); }
  async emit(type, values = {}) {
    const event = { type, target: this, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...values };
    await Promise.all([...this.listeners.get(type) || []].map(handler => handler(event)));
    return event;
  }
}
class ElementFixture extends EventTargetFixture {
  constructor(tag, document) {
    super();
    this.tagName = tag.toUpperCase();
    this.ownerDocument = document;
    this.children = [];
    this.attributes = new Map();
    this.dataset = {};
    this.values = new Map();
    this.style = { setProperty: (key, value) => this.values.set(key, value), getPropertyValue: key => this.values.get(key) || '' };
    this.value = '';
    this.disabled = false;
    this.hidden = false;
    this._text = '';
  }
  set textContent(value) { this._text = value == null ? '' : String(value); this.children = []; }
  get textContent() { return this._text + this.children.map(child => child.textContent).join(''); }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  hasAttribute(name) { return this.attributes.has(name); }
  getAttribute(name) { return this.attributes.get(name); }
  setCustomValidity(value) { this.validationMessage = value; }
  append(...nodes) { for (const node of nodes) { node.parentNode = this; this.children.push(node); } }
  replaceChildren(...nodes) { this._text = ''; this.children = []; this.append(...nodes); }
  remove() { this.parentNode.children = this.parentNode.children.filter(child => child !== this); }
  async click() {
    if (this.disabled) return;
    if (this.tagName === 'A') this.ownerDocument.downloads.push({ href: this.href, name: this.download });
    return this.emit('click');
  }
}
const descendants = node => [node, ...node.children.flatMap(descendants)];
async function fixture(initialTheme) {
  const html = await readFile(new URL('../public/theme.html', import.meta.url), 'utf8');
  const document = { downloads: [], createElement(tag) { return new ElementFixture(tag, document); } };
  document.documentElement = document.createElement('html');
  document.body = document.createElement('body');
  document.documentElement.append(document.body);
  const meta = document.createElement('meta');
  document.querySelector = selector => selector === 'meta[name="theme-color"]' ? meta : null;
  document.getElementById = id => descendants(document.documentElement).find(node => node.id === id) || null;
  for (const match of html.matchAll(/<([a-z][a-z0-9-]*)\b[^>]*\bid="([^"]+)"[^>]*>/g)) {
    const node = document.createElement(match[1]);
    node.id = match[2];
    document.body.append(node);
  }
  const saved = new Map(initialTheme ? [[THEME_STORAGE_KEY, serializeTheme(initialTheme)]] : []);
  const storage = {
    writes: 0, failWrite: false, failRead: false,
    getItem(key) { if (this.failRead) throw new Error('fixture read denied'); return saved.get(key) ?? null; },
    setItem(key, value) { if (this.failWrite) throw new Error('quota'); this.writes++; saved.set(key, value); },
    removeItem(key) { if (this.failWrite) throw new Error('denied'); this.writes++; saved.delete(key); },
  };
  const window = new EventTargetFixture();
  window.localStorage = storage;
  window.blobs = [];
  window.revoked = [];
  window.URL = {
    createObjectURL(blob) { window.blobs.push(blob); return `blob:fixture-${window.blobs.length}`; },
    revokeObjectURL(url) { window.revoked.push(url); },
  };
  window.setTimeout = fn => { fn(); return 1; };
  const controller = mountThemeEditor(document, window);
  const get = id => document.getElementById(`theme-${id}`);
  const input = async (id, value, type = 'input') => { get(id).value = value; return get(id).emit(type); };
  return { document, window, storage, saved, controller, get, input };
}

test('mounted contrast warnings render readable strings and clear after recovery', async () => {
  const f = await fixture();
  assert.equal(f.get('warnings').dataset.ok, 'true');
  await f.input('hex-text', '#ffffff');
  const items = descendants(f.get('warnings')).filter(node => node.tagName === 'LI');
  assert.ok(items.length >= 1);
  assert.ok(items.every(item => item.textContent.length > 10));
  assert.match(items[0].textContent, /正文与内容底色对比度 1\.00:1/);
  assert.match(f.get('warnings').textContent, /text 或 surface/);
  assert.equal(f.storage.writes, 0);
  await f.get('revert').click();
  assert.equal(f.get('warnings').dataset.ok, 'true');
  assert.equal(f.controller.isDirty(), false);
});

test('invalid JSON keeps its source and last good preview when preview or save is requested', async () => {
  const f = await fixture();
  const before = f.document.documentElement.style.getPropertyValue('--w-primary');
  await f.input('source', '{ "schemaVersion": 1,');
  assert.equal(f.get('visual-fields').disabled, true);
  await f.get('apply-source').click();
  await f.get('save').click();
  assert.equal(f.get('source').value, '{ "schemaVersion": 1,');
  assert.equal(f.document.documentElement.style.getPropertyValue('--w-primary'), before);
  assert.equal(f.get('message').dataset.kind, 'error');
  assert.match(f.get('message').textContent, /JSON 格式错误/);
  assert.equal(f.storage.writes, 0);
  assert.equal(f.controller.isDirty(), true);
  await f.get('discard-source').click();
  assert.equal(f.get('visual-fields').disabled, false);
  assert.deepEqual(parseTheme(f.get('source').value), DEFAULT_THEME);
});

test('incomplete color input blocks saving, then a valid edit previews and persists only on save', async () => {
  const f = await fixture();
  await f.input('hex-primary', '#12');
  assert.equal(f.get('hex-primary').getAttribute('aria-invalid'), 'true');
  assert.equal(f.get('save').disabled, true);
  assert.equal(f.get('export').disabled, true);
  assert.equal(f.get('hex-primary').value, '#12');
  assert.equal(f.document.documentElement.style.getPropertyValue('--w-primary'), DEFAULT_THEME.colors.primary);
  await f.input('hex-primary', '#123456');
  assert.equal(f.get('save').disabled, false);
  assert.equal(f.document.documentElement.style.getPropertyValue('--w-primary'), '#123456');
  assert.equal(f.storage.writes, 0);
  await f.get('save').click();
  assert.equal(parseTheme(f.saved.get(THEME_STORAGE_KEY)).colors.primary, '#123456');
  assert.equal(f.storage.writes, 1);
  assert.equal(f.controller.isDirty(), false);
});

test('storage failure stays dirty and offers a real JSON export without reporting a save', async () => {
  const f = await fixture();
  await f.input('preset', 'slate-dark', 'change');
  f.storage.failWrite = true;
  await f.get('save').click();
  assert.match(f.get('message').textContent, /主题保存失败/);
  assert.equal(f.get('message').dataset.kind, 'error');
  assert.equal(f.controller.isDirty(), true);
  assert.equal(f.saved.has(THEME_STORAGE_KEY), false);
  await f.get('export').click();
  assert.deepEqual(parseTheme(await f.window.blobs[0].text()), THEME_PRESETS[2].theme);
  assert.deepEqual(f.document.downloads, [{ href: 'blob:fixture-1', name: 'wenshu-theme.json' }]);
  assert.equal(f.controller.isDirty(), true);
  assert.equal(f.storage.writes, 0);
});

test('malformed imports preserve existing JSON and slow imports never overwrite newer edits', async () => {
  const f = await fixture();
  await f.input('source', '{ "unfinished":');
  f.get('import-file').files = [{ size: 2, text: async () => '{}' }];
  await f.get('import-file').emit('change');
  assert.equal(f.get('source').value, '{ "unfinished":');
  assert.equal(f.get('message').dataset.kind, 'error');
  await f.get('discard-source').click();
  let resolveImport;
  f.get('import-file').files = [{ size: 1000, text: () => new Promise(resolve => { resolveImport = resolve; }) }];
  const pendingImport = f.get('import-file').emit('change');
  await f.input('name', '正在调试');
  resolveImport(serializeTheme(THEME_PRESETS[2].theme));
  await pendingImport;
  assert.equal(f.controller.model.theme.name, '正在调试');
  assert.match(f.get('message').textContent, /导入期间本页内容已修改/);
  assert.equal(f.storage.writes, 0);
});

test('valid import previews a complete theme and rejects oversized files before reading', async () => {
  const f = await fixture();
  f.get('import-file').files = [{ size: 1000, text: async () => serializeTheme(THEME_PRESETS[1].theme) }];
  await f.get('import-file').emit('change');
  assert.equal(f.controller.model.theme.name, '浅蓝');
  assert.equal(f.storage.writes, 0);
  assert.equal(f.get('visual-fields').disabled, false);
  assert.equal(f.controller.isDirty(), true);
  let read = false;
  f.get('import-file').files = [{ size: 65537, text: async () => { read = true; return '{}'; } }];
  await f.get('import-file').emit('change');
  assert.equal(read, false);
  assert.equal(f.controller.model.theme.name, '浅蓝');
  assert.match(f.get('message').textContent, /64 KiB/);
});

test('external tab changes refresh a clean editor and preserve a dirty draft until explicit reload', async () => {
  const f = await fixture();
  f.saved.set(THEME_STORAGE_KEY, serializeTheme(THEME_PRESETS[1].theme));
  await f.window.emit('storage', { key: THEME_STORAGE_KEY, storageArea: f.storage });
  assert.equal(f.get('name').value, '浅蓝');
  assert.equal(f.controller.isDirty(), false);
  await f.input('hex-primary', '#001122');
  f.saved.set(THEME_STORAGE_KEY, serializeTheme(THEME_PRESETS[2].theme));
  await f.window.emit('storage', { key: THEME_STORAGE_KEY, storageArea: f.storage });
  assert.equal(f.get('hex-primary').value, '#001122');
  assert.equal(f.get('external').hidden, false);
  assert.equal(f.controller.isDirty(), true);
  await f.get('reload').click();
  assert.equal(f.get('name').value, '深色');
  assert.equal(f.get('external').hidden, true);
  assert.equal(f.controller.isDirty(), false);
});

test('reloading unreadable storage reports fallback truthfully and reset failure preserves work', async () => {
  const f = await fixture();
  f.storage.failRead = true;
  await f.get('revert').click();
  assert.match(f.get('message').textContent, /无法载入本机主题/);
  assert.equal(f.get('message').dataset.kind, 'error');
  await f.input('name', '保留此主题');
  f.storage.failWrite = true;
  await f.get('reset').click();
  assert.equal(f.get('name').value, '保留此主题');
  assert.equal(f.controller.isDirty(), true);
  assert.match(f.get('message').textContent, /恢复失败/);
});

test('unload protection follows unsaved edits and disposal removes mounted event listeners', async () => {
  const f = await fixture();
  assert.equal((await f.window.emit('beforeunload')).defaultPrevented, false);
  await f.input('name', '新的名称');
  assert.equal((await f.window.emit('beforeunload')).defaultPrevented, true);
  await f.get('save').click();
  assert.equal((await f.window.emit('beforeunload')).defaultPrevented, false);
  f.controller.dispose();
  await f.input('name', '已卸载');
  assert.equal(f.controller.model.theme.name, '新的名称');
  assert.ok([...f.window.listeners.values()].every(handlers => handlers.size === 0));
});

test('shipped preset documents, schema and field descriptions match the runtime format', async () => {
  for (const [index, name] of ['default', 'light-blue', 'dark'].entries()) {
    const text = await readFile(new URL(`../public/themes/${name}.json`, import.meta.url), 'utf8');
    assert.deepEqual(parseTheme(text), THEME_PRESETS[index].theme);
  }
  const schema = JSON.parse(await readFile(new URL('../public/themes/theme-v1.schema.json', import.meta.url), 'utf8'));
  assert.deepEqual(schema, THEME_SCHEMA);
  assert.equal(new RegExp(schema.properties.name.pattern).test('络简绿'), true);
  assert.equal(new RegExp(schema.properties.name.pattern).test('   '), false);
  const docs = await readFile(new URL('../docs/THEMES.md', import.meta.url), 'utf8');
  assert.equal(await readFile(new URL('../public/themes/THEMES.md', import.meta.url), 'utf8'), docs);
  for (const field of THEME_FIELDS) assert.ok(docs.includes(`\`${field.key}\``));
});

test('the editable title color can be saved and cleared to follow new body colors', async () => {
  const f = await fixture();
  const appearance = () => f.document.documentElement.style.getPropertyValue('--w-heading-text');
  assert.equal(f.get('hex-headingText').value, '');
  await f.input('hex-text', '#573288');
  assert.equal(appearance(), '#573288');
  await f.input('hex-headingText', '#a33145');
  await f.get('save').click();
  assert.equal(appearance(), '#a33145');
  assert.equal(parseTheme(f.saved.get(THEME_STORAGE_KEY)).colors.headingText, '#a33145');
  await f.input('hex-headingText', '');
  await f.get('save').click();
  assert.equal(appearance(), '#573288');
  assert.equal(parseTheme(f.saved.get(THEME_STORAGE_KEY)).colors.headingText, undefined);
});
