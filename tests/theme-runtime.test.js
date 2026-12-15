import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_THEME, THEME_PRESETS, THEME_STORAGE_KEY, serializeTheme } from '../public/core/theme.js';
import { applyTheme, createThemeRuntime, getBrowserStorage } from '../public/theme-runtime.js';
import { ThemeEditorModel } from '../public/core/theme-editor.js';

function storageFixture() {
  const data = new Map();
  return { data, getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key) };
}
function domFixture(storage) {
  const values = new Map(), handlers = new Map();
  const root = { dataset: {}, style: { setProperty: (key, value) => values.set(key, value) } };
  const meta = { setAttribute: (key, value) => { meta[key] = value; } };
  const document = { documentElement: root, querySelector: selector => selector === 'meta[name="theme-color"]' ? meta : null };
  const window = { localStorage: storage, addEventListener: (name, handler) => handlers.set(name, handler), removeEventListener: name => handlers.delete(name) };
  return { root, values, meta, document, window, handlers };
}

test('runtime applies theme tokens without touching page content, including dark native controls', () => {
  const env = domFixture(storageFixture());
  applyTheme(THEME_PRESETS[2].theme, env.document);
  assert.equal(env.root.dataset.wenshuTheme, '1');
  assert.equal(env.root.dataset.colorScheme, 'dark');
  assert.equal(env.root.style.colorScheme, 'dark');
  assert.equal(env.values.get('--w-primary'), THEME_PRESETS[2].theme.colors.primary);
  assert.equal(env.values.size, 25);
  assert.equal(env.meta.content, THEME_PRESETS[2].theme.colors.background);
});

test('saved themes synchronize across tabs, reset clears them, and unrelated storage is ignored', () => {
  const storage = storageFixture(), env = domFixture(storage);
  const runtime = createThemeRuntime({ ...env, storage });
  assert.equal(env.values.get('--w-primary'), DEFAULT_THEME.colors.primary);
  storage.setItem(THEME_STORAGE_KEY, serializeTheme(THEME_PRESETS[1].theme));
  env.handlers.get('storage')({ key: 'project-data', storageArea: storage });
  assert.equal(env.values.get('--w-primary'), DEFAULT_THEME.colors.primary);
  env.handlers.get('storage')({ key: THEME_STORAGE_KEY, storageArea: storage });
  assert.equal(env.values.get('--w-primary'), THEME_PRESETS[1].theme.colors.primary);
  storage.removeItem(THEME_STORAGE_KEY);
  env.handlers.get('storage')({ key: null, storageArea: storage });
  assert.equal(env.values.get('--w-primary'), DEFAULT_THEME.colors.primary);
  runtime.dispose();
  assert.equal(env.handlers.size, 0);
});

test('unavailable storage does not prevent runtime default appearance', () => {
  const env = domFixture(null);
  Object.defineProperty(env.window, 'localStorage', { get() { throw new Error('denied'); } });
  assert.equal(getBrowserStorage(env.window), null);
  const runtime = createThemeRuntime({ ...env });
  assert.equal(env.values.get('--w-surface'), DEFAULT_THEME.colors.surface);
  assert.ok(runtime.read().error);
  runtime.dispose();
});

test('editor distinguishes local preview, unvalidated JSON, and successful saved state', () => {
  const storage = storageFixture(), editor = new ThemeEditorModel(storage);
  editor.setColor('primary', '#334455');
  assert.equal(editor.dirty, true);
  assert.equal(storage.getItem(THEME_STORAGE_KEY), null);
  editor.editSource('{"broken":true}');
  assert.throws(() => editor.save(), /不支持的字段/);
  assert.throws(() => editor.setColor('primary', '#112233'), /JSON/);
  assert.equal(editor.theme.colors.primary, '#334455');
  assert.equal(storage.getItem(THEME_STORAGE_KEY), null);
  editor.discardSource();
  editor.editSource(serializeTheme(THEME_PRESETS[1].theme));
  editor.applySource();
  assert.equal(editor.theme.name, '浅蓝');
  assert.equal(editor.dirty, true);
  editor.save();
  assert.equal(editor.dirty, false);
  assert.equal(JSON.parse(storage.getItem(THEME_STORAGE_KEY)).name, '浅蓝');
});

test('editor preserves drafts across external updates and supports loading the latest saved theme', () => {
  const storage = storageFixture(), editor = new ThemeEditorModel(storage);
  editor.setColor('text', '#123456');
  storage.setItem(THEME_STORAGE_KEY, serializeTheme(THEME_PRESETS[2].theme));
  editor.receiveExternalChange();
  assert.equal(editor.externalChanged, true);
  assert.equal(editor.theme.colors.text, '#123456');
  editor.reloadSaved();
  assert.equal(editor.theme.colorScheme, 'dark');
  assert.equal(editor.dirty, false);
  assert.equal(editor.externalChanged, false);
  storage.removeItem(THEME_STORAGE_KEY);
  editor.receiveExternalChange();
  assert.equal(editor.theme.name, DEFAULT_THEME.name);
});

test('failed storage writes preserve the editor draft and cannot report saved or reset', () => {
  const storage = storageFixture(), editor = new ThemeEditorModel(storage);
  editor.useTheme(THEME_PRESETS[2].theme);
  storage.setItem = () => { throw new Error('quota'); };
  assert.throws(() => editor.save(), /保存失败/);
  assert.equal(editor.dirty, true);
  storage.removeItem = () => { throw new Error('denied'); };
  assert.throws(() => editor.resetDefault(), /恢复失败/);
  assert.equal(editor.theme.colorScheme, 'dark');
  assert.equal(editor.dirty, true);
});

test('export uses pending valid JSON and rejects invalid JSON instead of exporting stale preview', () => {
  const editor = new ThemeEditorModel(storageFixture());
  editor.editSource(serializeTheme(THEME_PRESETS[2].theme));
  assert.equal(JSON.parse(editor.exportJSON()).colorScheme, 'dark');
  assert.equal(editor.theme.colorScheme, 'light');
  editor.editSource('{');
  assert.throws(() => editor.exportJSON(), /JSON 格式错误/);
});
