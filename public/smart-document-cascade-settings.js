import { defaultSmartCascadeSettings, normalizeSmartCascadeSettings, SMART_CASCADE_MAX_LEVELS, SMART_CASCADE_MAX_OPTIONS } from './core/smart-document-cascade.js';
import { esc } from './smart-document-render.js';

const levelNames = ['一', '二', '三', '四'];
const pendingBatchMessage = '请先应用或取消正在编辑的级联选项';

export function cascadeSettingsMarkup(field) {
  const settings = field?.cascadeSettings ?? {
    ...defaultSmartCascadeSettings(), levelTitles: ['一级选项', '二级选项', '三级选项'], showFullPath: true,
  };
  return `<fieldset class="sd-cascade-settings" data-cascade-settings hidden>
    <legend>选项</legend>
    <input type="hidden" name="cascadeSettings" value="${esc(JSON.stringify(settings))}">
    <button type="button" data-cascade-config-open aria-haspopup="dialog" aria-expanded="false">编辑选项</button>
    <button type="button" data-cascade-config-preview aria-haspopup="dialog" aria-expanded="false"></button>
    <label class="sd-check"><input type="checkbox" data-cascade-full-path${settings.showFullPath ? ' checked' : ''}>显示完整的选择路径</label>
  </fieldset>`;
}

export function readSmartCascadeSettings(form) {
  if (form.querySelector('[data-cascade-config-open][aria-expanded="true"]')) throw Error('请先确认或取消级联选项编辑');
  return normalizeSmartCascadeSettings(JSON.parse(form.elements.cascadeSettings.value));
}

export function bindSmartCascadeSettings(form) {
  const root = form.querySelector('[data-cascade-settings]'), input = form.elements.cascadeSettings;
  const edit = root.querySelector('[data-cascade-config-open]');
  const preview = root.querySelector('[data-cascade-config-preview]');
  const fullPath = root.querySelector('[data-cascade-full-path]');
  const win = form.ownerDocument.defaultView;
  const initial = JSON.parse(input.value);
  const issuedIds = new Set();
  let dismiss, nextId = 0;
  function remember(options) {
    for (const option of options) { issuedIds.add(option.id); remember(option.children); }
  }
  remember(initial.options);

  function newOption(label = '') {
    let id;
    do { id = `cascade_${++nextId}`; } while (issuedIds.has(id));
    issuedIds.add(id);
    return { id, label, children: [] };
  }

  function renderPreview({ options }) {
    const labels = options.slice(0, 5).map(option => option.label);
    if (options.length > 5) labels.push(`另有 ${options.length - 5} 项`);
    preview.toggleAttribute('data-cascade-config-empty', !options.length);
    if (labels.length) {
      preview.innerHTML = labels.map(label => `<span class="sd-cascade-tag" title="${esc(label)}">${esc(label)}</span>`).join('');
      preview.setAttribute('aria-label', `${labels.join('、')}，点击编辑选项`);
    } else {
      preview.textContent = '暂无选项，点击即可添加选项';
      preview.removeAttribute('aria-label');
    }
  }

  function update(settings) {
    const serialized = JSON.stringify(settings);
    if (serialized === input.value) return;
    input.value = serialized;
    renderPreview(settings);
    input.dispatchEvent(new win.Event('input', { bubbles: true }));
  }

  function open(event) {
    const trigger = event.currentTarget;
    if (dismiss || trigger.disabled || root.hidden) return;
    for (const button of [edit, preview]) button.setAttribute('aria-expanded', 'true');
    dismiss = openCascadeEditor(form, JSON.parse(input.value), newOption, settings => {
      if (!edit.disabled && !root.hidden) update(settings);
    }, () => {
      dismiss = undefined;
      for (const button of [edit, preview]) button.setAttribute('aria-expanded', 'false');
      const focus = trigger.disabled || root.hidden ? form.querySelector('[data-action=panel-cancel]') : trigger;
      focus?.focus({ preventScroll: true });
    });
  }

  edit.addEventListener('click', open);
  preview.addEventListener('click', open);
  fullPath.addEventListener('input', () => update({ ...JSON.parse(input.value), showFullPath: fullPath.checked }));
  const permission = new win.MutationObserver(() => {
    if (edit.disabled || root.hidden) dismiss?.();
  });
  permission.observe(edit, { attributes: true, attributeFilter: ['disabled'] });
  permission.observe(root, { attributes: true, attributeFilter: ['hidden'] });
  renderPreview(initial);
  return () => { permission.disconnect(); dismiss?.(); };
}

function openCascadeEditor(form, settings, newOption, onConfirm, onClose) {
  const dialog = form.ownerDocument.createElement('dialog');
  dialog.className = 'sd-panel sd-cascade-config-dialog';
  dialog.dataset.cascadeConfigDialog = '';
  dialog.setAttribute('aria-label', '级联选项-编辑选项');
  dialog.innerHTML = `<header><h3>级联选项-编辑选项</h3><button type="button" data-cascade-config-close aria-label="关闭">×</button></header>
    <div class="sd-panel-body">
      <label class="sd-inline-label">选项级数<select data-cascade-level-count autofocus>
        ${levelNames.map((_, index) => `<option value="${index + 1}"${settings.levelTitles.length === index + 1 ? ' selected' : ''}>${index + 1} 级</option>`).join('')}
      </select></label>
      <div class="sd-cascade-config-levels" data-cascade-config-levels></div>
    </div>
    <p class="sd-panel-error sd-error" data-cascade-config-error role="alert"></p>
    <footer><button type="button" data-cascade-config-cancel>取消</button><button type="button" class="sd-primary" data-cascade-config-confirm>确定</button></footer>`;
  const levels = dialog.querySelector('[data-cascade-config-levels]');
  const status = dialog.querySelector('[data-cascade-config-error]');
  const selected = [];
  let batch, levelCount = settings.levelTitles.length;

  function columnOptions(level) {
    if (level === 0) return settings.options;
    const parent = columnOptions(level - 1)?.find(option => option.id === selected[level - 1]);
    return parent?.children;
  }

  function render() {
    const title = level => `${levelNames[level]}级选项标题`;
    levels.innerHTML = settings.levelTitles.slice(0, levelCount).map((name, level) => {
      const options = columnOptions(level);
      const rows = options?.map(option => `<li>
        <input aria-label="${title(level)}下的选项" maxlength="256" placeholder="选项名称" data-cascade-option-label="${esc(option.id)}" value="${esc(option.label)}">
        ${level + 1 < levelCount ? `<button type="button" data-cascade-choose="${esc(option.id)}" aria-pressed="${selected[level] === option.id}" aria-label="编辑${esc(option.label || '此项')}的下级选项">›</button>` : ''}
        <button type="button" data-cascade-delete="${esc(option.id)}" aria-label="删除${esc(option.label || '此项')}">×</button>
      </li>`).join('') ?? '';
      const content = batch?.level === level
        ? `<textarea data-cascade-batch-input rows="5" aria-label="批量编辑选项" placeholder="每行一个选项">${esc(batch.text)}</textarea>
          <div class="sd-cascade-config-actions"><button type="button" data-cascade-batch-cancel>取消</button><button type="button" data-cascade-batch-apply>应用</button></div>`
        : `${rows ? `<ul>${rows}</ul>` : '<p class="sd-note">暂无选项</p>'}
          ${options ? '<div class="sd-cascade-config-actions"><button type="button" data-cascade-add>添加选项</button><button type="button" data-cascade-batch-open>批量编辑</button></div>' : ''}`;
      return `<section data-cascade-level="${level}">
        <label class="sd-setting-label">${title(level)}<input maxlength="256" data-cascade-level-title value="${esc(name)}"></label>
        ${content}
      </section>`;
    }).join('');
  }

  function draft() {
    const visibleOptions = (options, depth) => options.map(option => ({
      ...option, children: depth + 1 < levelCount ? visibleOptions(option.children, depth + 1) : [],
    }));
    return normalizeSmartCascadeSettings({
      ...settings, levelTitles: settings.levelTitles.slice(0, levelCount), options: visibleOptions(settings.options, 0),
    });
  }

  function dismiss() {
    dialog.close();
    dialog.remove();
    onClose();
  }

  dialog.addEventListener('keydown', event => event.stopPropagation());
  dialog.addEventListener('cancel', event => { event.preventDefault(); dismiss(); });
  dialog.addEventListener('input', event => {
    const target = event.target;
    const level = Number(target.closest('[data-cascade-level]')?.dataset.cascadeLevel);
    if (target.matches('[data-cascade-level-count]')) {
      const count = Number(target.value);
      if (!Number.isInteger(count) || count < 1 || count > SMART_CASCADE_MAX_LEVELS) return;
      if (batch && batch.text !== batch.initial) {
        target.value = String(levelCount);
        status.textContent = pendingBatchMessage;
        return;
      }
      levelCount = count;
      while (settings.levelTitles.length < count) settings.levelTitles.push(`${levelNames[settings.levelTitles.length]}级选项`);
      batch = undefined;
      render();
    } else if (target.matches('[data-cascade-batch-input]')) {
      batch.text = target.value;
      return;
    } else if (target.matches('[data-cascade-level-title]')) {
      settings.levelTitles[level] = target.value;
    } else if (target.matches('[data-cascade-option-label]')) {
      const option = columnOptions(level).find(item => item.id === target.dataset.cascadeOptionLabel);
      option.label = target.value;
      const row = target.closest('li');
      row.querySelector('[data-cascade-choose]')?.setAttribute('aria-label', `编辑${option.label || '此项'}的下级选项`);
      row.querySelector('[data-cascade-delete]').setAttribute('aria-label', `删除${option.label || '此项'}`);
    } else return;
    status.textContent = '';
  });

  dialog.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.matches('[data-cascade-config-close], [data-cascade-config-cancel]')) { dismiss(); return; }
    if (button.matches('[data-cascade-config-confirm]')) {
      try {
        if (batch && batch.text !== batch.initial) throw Error(pendingBatchMessage);
        onConfirm(draft());
        dismiss();
      } catch (error) { status.textContent = error.message; }
      return;
    }
    const level = Number(button.closest('[data-cascade-level]')?.dataset.cascadeLevel);
    const options = columnOptions(level);
    if (!options) return;
    if (batch && batch.text !== batch.initial && !button.matches('[data-cascade-batch-apply], [data-cascade-batch-cancel]')) {
      status.textContent = pendingBatchMessage;
      return;
    }
    status.textContent = '';
    let focusSelector;
    if (button.matches('[data-cascade-batch-open]')) {
      const text = options.map(option => option.label).join('\n');
      batch = { level, initial: text, text };
      focusSelector = '[data-cascade-batch-input]';
    } else if (button.matches('[data-cascade-batch-cancel]')) {
      batch = undefined;
      focusSelector = '[data-cascade-batch-open]';
    } else if (button.matches('[data-cascade-batch-apply]')) {
      const labels = batch.text.split(/\r?\n/).map(label => label.trim()).filter(Boolean);
      if (labels.length > SMART_CASCADE_MAX_OPTIONS || new Set(labels).size !== labels.length || labels.some(label => label.length > 256)) {
        status.textContent = `每级最多可填写 ${SMART_CASCADE_MAX_OPTIONS} 个不重复的选项，每项最长 256 个字符`;
        return;
      }
      const existing = new Map(options.map(option => [option.label, option]));
      options.splice(0, options.length, ...labels.map(label => existing.get(label) ?? newOption(label)));
      batch = undefined;
      focusSelector = '[data-cascade-batch-open]';
    } else if (button.matches('[data-cascade-add]')) {
      const option = newOption();
      options.push(option);
      selected.splice(level, selected.length, option.id);
      focusSelector = `[data-cascade-option-label="${option.id}"]`;
      batch = undefined;
    } else if (button.matches('[data-cascade-delete]')) {
      options.splice(options.findIndex(option => option.id === button.dataset.cascadeDelete), 1);
      focusSelector = '[data-cascade-add]';
      batch = undefined;
    } else if (button.matches('[data-cascade-choose]')) {
      selected.splice(level, selected.length, button.dataset.cascadeChoose);
      focusSelector = `[data-cascade-choose="${button.dataset.cascadeChoose}"]`;
      batch = undefined;
    } else return;
    if (!options.some(option => option.id === selected[level])) selected.splice(level, selected.length);
    render();
    levels.querySelector(`[data-cascade-level="${level}"] ${focusSelector}`)?.focus();
  });
  render();
  (form.closest('.sd-panel') || form.parentElement).append(dialog);
  dialog.showModal();
  return dismiss;
}
