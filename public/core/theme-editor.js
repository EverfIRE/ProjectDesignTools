import { DEFAULT_THEME, readThemePreference, saveThemePreference, resetThemePreference, validateTheme, parseTheme, serializeTheme } from './theme.js';

// Explicit draft state makes invalid JSON and external-tab changes non-destructive.
export class ThemeEditorModel {
  constructor(storage) {
    this.storage = storage;
    this.reloadSaved();
  }
  get dirty() { return this.sourceDirty || serializeTheme(this.theme) !== this.savedJSON; }
  assertVisualReady() {
    if (this.sourceDirty) throw new Error('JSON 尚未应用。请先“校验并预览”，或“放弃 JSON 修改”，再使用可视调色。');
  }
  useTheme(theme) {
    this.assertVisualReady();
    this.theme = validateTheme(theme);
    this.source = serializeTheme(this.theme);
    this.sourceDirty = false;
  }
  setColor(key, value) {
    const colors = { ...this.theme.colors };
    if (key === 'headingText' && value === '') delete colors.headingText;
    else colors[key] = value;
    this.useTheme({ ...this.theme, colors });
  }
  setMetadata(values) { this.useTheme({ ...this.theme, ...values }); }
  editSource(text) {
    this.source = text;
    this.sourceDirty = text !== serializeTheme(this.theme);
  }
  applySource() {
    const theme = parseTheme(this.source);
    this.theme = theme;
    this.source = serializeTheme(theme);
    this.sourceDirty = false;
  }
  discardSource() {
    this.source = serializeTheme(this.theme);
    this.sourceDirty = false;
  }
  save() {
    if (this.sourceDirty) this.applySource();
    this.theme = saveThemePreference(this.storage, this.theme);
    this.source = serializeTheme(this.theme);
    this.savedJSON = this.source;
    this.externalChanged = false;
    this.readError = null;
  }
  reloadSaved() {
    const result = readThemePreference(this.storage);
    this.theme = validateTheme(result.theme);
    this.savedJSON = serializeTheme(this.theme);
    this.source = this.savedJSON;
    this.sourceDirty = false;
    this.externalChanged = false;
    this.readError = result.error;
  }
  receiveExternalChange() {
    if (this.dirty) this.externalChanged = true;
    else this.reloadSaved();
  }
  resetDefault() {
    resetThemePreference(this.storage);
    this.theme = validateTheme(DEFAULT_THEME);
    this.savedJSON = serializeTheme(this.theme);
    this.source = this.savedJSON;
    this.sourceDirty = false;
    this.externalChanged = false;
    this.readError = null;
  }
  exportJSON() { return serializeTheme(parseTheme(this.source)); }
}
