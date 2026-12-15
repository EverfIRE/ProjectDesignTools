import { THEME_FIELDS, THEME_PRESETS, THEME_STORAGE_KEY, THEME_MAX_BYTES, getThemeWarnings, parseTheme, serializeTheme, themeCSSVariables, contrastRatio } from './core/theme.js';
import { ThemeEditorModel } from './core/theme-editor.js';
import { applyTheme, getBrowserStorage } from './theme-runtime.js';
import { createDraftUndo, undoShortcut, nativeTextUndo } from './draft-undo.js';

// The controller has no page/project access. Its only persistent write is the local theme key.
export function createThemeEditorController({ window, storage, view, preview, download }) {
  const model = new ThemeEditorModel(storage);
  const invalidVisual = new Map();
  const history = createDraftUndo();
  const snapshot = () => ({ theme: model.theme, source: model.source });
  history.reset(snapshot());
  const listeners = [];
  let revision = 0;
  let importRequest = 0;
  const listen = (node, type, handler) => {
    node.addEventListener(type, handler);
    listeners.push(() => node.removeEventListener(type, handler));
  };
  const message = (text, kind = '') => {
    view.message.textContent = text;
    view.message.dataset.kind = kind;
  };
  const isDirty = () => model.dirty || invalidVisual.size > 0;
  const setInvalid = (key, node, error) => {
    if (error) invalidVisual.set(key, error);
    else invalidVisual.delete(key);
    node.setAttribute('aria-invalid', error ? 'true' : 'false');
    node.setCustomValidity?.(error || '');
  };
  function status() {
    view.root.dataset.themeDirty = String(isDirty());
    view.visualFields.disabled = model.sourceDirty;
    view.sourceLock.hidden = !model.sourceDirty;
    view.external.hidden = !model.externalChanged;
    view.save.disabled = invalidVisual.size > 0;
    view.export.disabled = invalidVisual.size > 0;
    view.applySource.disabled = !model.sourceDirty;
    view.discardSource.disabled = !model.sourceDirty;
    view.state.textContent = invalidVisual.size ? '颜色设置有未完成的输入，尚未保存。'
      : model.sourceDirty ? 'JSON 已修改，尚未校验与保存。'
      : model.dirty ? '正在预览修改，尚未保存到本机。'
      : model.readError ? '已使用默认主题；本机设置未能读取。'
      : '当前预览与本机设置一致。';
    const current = serializeTheme(model.theme);
    view.preset.value = THEME_PRESETS.find(preset => serializeTheme(preset.theme) === current)?.id || '';
  }
  function render({ controls = true, source = true } = {}) {
    if (controls) {
      view.name.value = model.theme.name;
      view.scheme.value = model.theme.colorScheme;
      for (const field of THEME_FIELDS) {
        const pair = view.colors.get(field.key);
        pair.picker.value = model.theme.colors[field.key] ?? model.theme.colors.text;
        pair.hex.value = model.theme.colors[field.key] ?? '';
        setInvalid(field.key, pair.hex, '');
      }
      setInvalid('name', view.name, '');
    }
    const heading = view.colors.get('headingText');
    if (heading && !Object.hasOwn(model.theme.colors, 'headingText')) heading.picker.value = model.theme.colors.text;
    if (source) view.source.value = model.source;
    preview(model.theme);
    view.showWarnings(getThemeWarnings(model.theme));
    status();
  }
  function attempt(work, success, options, resetHistory = false) {
    try {
      work();
      if (resetHistory) history.reset(snapshot());
      else history.record(snapshot());
      revision++;
      render(options);
      message(success, 'success');
      return true;
    } catch (error) {
      message(error.message || '操作未完成，请检查输入后重试。', 'error');
      status();
      return false;
    }
  }
  function requireValidVisual() {
    if (invalidVisual.size) throw new Error([...invalidVisual.values()][0]);
  }
  listen(view.preset, 'change', () => {
    const preset = THEME_PRESETS.find(item => item.id === view.preset.value);
    if (preset) attempt(() => model.useTheme(preset.theme), `已预览“${preset.theme.name}”，点击“保存到本机”应用。`);
  });
  listen(view.name, 'input', () => {
    revision++;
    try {
      model.setMetadata({ name: view.name.value });
      history.record(snapshot(), 'name');
      setInvalid('name', view.name, '');
      render({ controls: false });
      message('主题名称已更新，尚未保存。');
    } catch (error) {
      setInvalid('name', view.name, error.message);
      message(error.message, 'error');
      status();
    }
  });
  listen(view.scheme, 'change', () => {
    attempt(() => model.setMetadata({ colorScheme: view.scheme.value }), '已更新原生控件明暗，尚未保存。', { controls: false });
  });
  for (const field of THEME_FIELDS) {
    const pair = view.colors.get(field.key);
    const changeColor = (value, node) => {
      revision++;
      try {
        model.setColor(field.key, field.optional ? value.trim() : value);
        history.record(snapshot(), field.key);
        setInvalid(field.key, pair.hex, '');
        pair.picker.value = model.theme.colors[field.key] ?? model.theme.colors.text;
        if (node === pair.picker) pair.hex.value = model.theme.colors[field.key];
        render({ controls: false });
        message(`${field.label}已更新，尚未保存。`);
      } catch (error) {
        setInvalid(field.key, pair.hex, `${field.label}：请输入完整的六位十六进制颜色，如 #287961。`);
        message(invalidVisual.get(field.key), 'error');
        status();
      }
    };
    listen(pair.picker, 'input', () => changeColor(pair.picker.value, pair.picker));
    listen(pair.hex, 'input', () => changeColor(pair.hex.value, pair.hex));
  }
  listen(view.source, 'input', () => {
    revision++;
    model.editSource(view.source.value);
    history.record(snapshot(), 'source');
    status();
    message(model.sourceDirty ? 'JSON 修改尚未应用，预览保留最后有效的主题。' : 'JSON 与当前预览一致。');
  });
  listen(view.applySource, 'click', () => attempt(() => model.applySource(), 'JSON 校验通过，已更新预览；尚未保存。'));
  listen(view.discardSource, 'click', () => attempt(() => model.discardSource(), '已放弃 JSON 修改，保留当前预览。', { controls: false }));
  listen(view.save, 'click', () => attempt(() => {
    requireValidVisual();
    model.save();
  }, '主题已保存到本机，同一服务地址下已打开的络简页面会同步更新。'));
  const reload = () => {
    const restored = attempt(() => model.reloadSaved(), '已载入本机主题。', undefined, true);
    if (restored && model.readError) message(model.readError, 'error');
  };
  listen(view.revert, 'click', reload);
  listen(view.reload, 'click', reload);
  listen(view.reset, 'click', () => attempt(() => model.resetDefault(), '已恢复默认绿色主题，并清除本机主题设置。', undefined, true));
  listen(view.export, 'click', () => attempt(() => {
    requireValidVisual();
    download(model.exportJSON(), 'wenshu-theme.json');
  }, '已导出当前有效主题。导出不会保存本机设置。', { controls: false, source: false }));
  listen(view.import, 'click', () => view.file.click());
  listen(view.file, 'change', async () => {
    const file = view.file.files?.[0];
    view.file.value = '';
    if (!file) return;
    const request = ++importRequest;
    const startRevision = revision;
    if (file.size > THEME_MAX_BYTES) {
      message('主题 JSON 不得超过 64 KiB。', 'error');
      return;
    }
    try {
      const text = await file.text();
      if (request !== importRequest) return;
      if (revision !== startRevision) {
        message('导入期间本页内容已修改，因此保留当前内容。请重新选择文件导入。', 'error');
        return;
      }
      // Validate before touching either draft; a malformed file never erases local work.
      const theme = parseTheme(text);
      model.editSource(serializeTheme(theme));
      model.applySource();
      history.record(snapshot());
      revision++;
      render();
      message(`已导入“${theme.name}”并预览，尚未保存到本机。`, 'success');
    } catch (error) {
      message(error.message || '无法读取主题文件，请重新选择 JSON 文件。', 'error');
      status();
    }
  });
  listen(window, 'focusout', () => history.separate());
  listen(window, 'keydown', event => {
    const shortcut = undoShortcut(event);
    if (!shortcut || nativeTextUndo(event.target)) return;
    const next = history.step(shortcut === 'redo');
    if (!next) return;
    event.preventDefault();
    model.discardSource();
    model.useTheme(next.theme);
    model.editSource(next.source);
    revision++;
    render();
    message(shortcut === 'redo' ? '已重做主题修改。' : '已撤销主题修改。');
  });
  listen(window, 'storage', event => {
    if (event.key !== null && event.key !== THEME_STORAGE_KEY) return;
    if (event.storageArea && event.storageArea !== storage) return;
    revision++;
    if (isDirty()) {
      model.externalChanged = true;
      status();
      message('另一个标签页更新了本机主题，本页调色已保留。');
    } else {
      model.receiveExternalChange();
      if (!model.externalChanged) history.reset(snapshot());
      render();
      message(model.readError || '已同步本机主题。', model.readError ? 'error' : 'success');
    }
  });
  listen(window, 'beforeunload', event => {
    if (isDirty()) {
      event.preventDefault();
      event.returnValue = '';
    }
  });
  render();
  if (model.readError) message(model.readError, 'error');
  return { model, isDirty, dispose() { listeners.forEach(remove => remove()); importRequest++; } };
}

export function mountThemeEditor(document, window) {
  const byId = id => document.getElementById(`theme-${id}`);
  const view = {
    root: document.documentElement,
    preset: byId('preset'), name: byId('name'), scheme: byId('scheme'), source: byId('source'),
    visualFields: byId('visual-fields'), sourceLock: byId('source-lock'), state: byId('state'), message: byId('message'),
    external: byId('external'), save: byId('save'), revert: byId('revert'), reload: byId('reload'), reset: byId('reset'),
    applySource: byId('apply-source'), discardSource: byId('discard-source'), export: byId('export'),
    import: byId('import'), file: byId('import-file'), colors: new Map(),
    showWarnings(warnings) {
      const area = byId('warnings');
      area.replaceChildren();
      area.dataset.ok = String(warnings.length === 0);
      if (!warnings.length) area.textContent = '常用文字组合的对比度均达到 4.5:1。';
      else {
        const title = document.createElement('p');
        title.textContent = '以下组合可能较难辨认，可继续调色；提醒不会阻止保存。';
        const list = document.createElement('ul');
        for (const warning of warnings) {
          const item = document.createElement('li');
          item.textContent = warning;
          list.append(item);
        }
        area.append(title, list);
      }
    }
  };
  for (const preset of THEME_PRESETS) {
    const option = document.createElement('option');
    option.value = preset.id;
    option.textContent = preset.theme.name;
    view.preset.append(option);
  }
  let lastGroup = null;
  let groupNode = null;
  for (const field of THEME_FIELDS) {
    if (field.group !== lastGroup) {
      groupNode = document.createElement('fieldset');
      groupNode.className = 'color-group';
      const legend = document.createElement('legend');
      legend.textContent = field.group;
      groupNode.append(legend);
      byId('color-fields').append(groupNode);
      lastGroup = field.group;
    }
    const row = document.createElement('div');
    row.className = 'theme-color-row';
    const label = document.createElement('label');
    label.className = 'color-label';
    label.htmlFor = `theme-hex-${field.key}`;
    const name = document.createElement('strong');
    name.textContent = field.label;
    const key = document.createElement('code');
    key.textContent = field.key;
    const hint = document.createElement('small');
    hint.id = `theme-hint-${field.key}`;
    hint.textContent = field.description;
    label.append(name, key, hint);
    const picker = document.createElement('input');
    picker.type = 'color';
    picker.id = `theme-color-${field.key}`;
    picker.setAttribute('aria-label', `${field.label}调色`);
    picker.setAttribute('aria-describedby', hint.id);
    const hex = document.createElement('input');
    hex.type = 'text';
    hex.id = `theme-hex-${field.key}`;
    hex.className = 'hex-input';
    hex.maxLength = 7;
    if (field.optional) hex.placeholder = '跟随正文';
    hex.pattern = '#[0-9a-fA-F]{6}';
    hex.spellcheck = false;
    hex.autocomplete = 'off';
    hex.setAttribute('aria-label', `${field.label}十六进制值`);
    hex.setAttribute('aria-describedby', hint.id);
    row.append(label, picker, hex);
    groupNode.append(row);
    view.colors.set(field.key, { picker, hex });
  }
  return createThemeEditorController({
    window, storage: getBrowserStorage(window), view, preview(theme) {
      applyTheme(theme, document);
      // The preview always shows the exact draft. Preserve access to save,
      // reset and return even if a custom palette makes its controls unreadable.
      const c = theme.colors;
      const readable = [c.background,c.input,c.surface,c.elevated,c.hover].every(bg => contrastRatio(c.text,bg) >= 3)
        && contrastRatio(c.mutedText,c.surface) >= 3 && contrastRatio(c.primaryText,c.primary) >= 3
        && contrastRatio(c.primary,c.surface) >= 3 && contrastRatio(c.codeText,c.codeBackground) >= 3;
      const palette = readable ? theme : THEME_PRESETS.find(preset => preset.theme.colorScheme === theme.colorScheme).theme;
      for (const [name, value] of Object.entries(themeCSSVariables(palette))) {
        document.body.style.setProperty(name.replace('--w-', '--studio-'), value);
      }
    },
    download(text, fileName) {
      const url = window.URL.createObjectURL(new Blob([text], { type: 'application/json;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
    }
  });
}

if (typeof window !== 'undefined' && typeof document !== 'undefined' && document.documentElement.hasAttribute('data-theme-editor')) {
  mountThemeEditor(document, window);
  document.getElementById('theme-back').addEventListener('click', () => {
    if (window.frameElement?.closest('.theme-screen')) {
      window.frameElement.dispatchEvent(new Event('wenshu:themeback'));
    } else if (document.referrer && new URL(document.referrer).origin === location.origin && history.length > 1) {
      history.back();
    } else location.assign('/');
  });
}
