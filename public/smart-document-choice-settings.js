import { SMART_DOCUMENT_LIMITS } from './core/smart-document.js';
import { icon } from './icons.js';
import { esc } from './smart-document-render.js';
import { choiceReferenceSettingsMarkup } from './smart-document-choice-reference-settings.js';

export const smartFieldPalette = Object.freeze([
  '#e2e6ed', '#e1ebfa', '#e3f2fd', '#d9efea', '#e4f5e2', '#f4e8b3', '#fdf0de', '#fbe3db', '#f7e3ef', '#ede7fd',
  '#ccd0d6', '#ccd9ed', '#c4e3f7', '#bde5e0', '#c0ead1', '#f4d96a', '#f7deb0', '#f4cbbe', '#f0c7df', '#ded1ff',
  '#777c85', '#83b3fd', '#78bff0', '#82bfb7', '#78cd6d', '#f2c300', '#f7b125', '#ec724b', '#dc72af', '#a586f3',
  '#3e4758', '#5881c4', '#49a5e6', '#2e9482', '#43bb67', '#dfb300', '#e99100', '#e05324', '#d54496', '#9469ff',
]);
const choiceLimit = form => Number(form.elements.choiceOptions.dataset.retainedCount) || SMART_DOCUMENT_LIMITS.choiceOptions;
const hasLabel = row => row.value.trim() !== '';

export function choiceSettingsMarkup(field, { tables = [], tableId } = {}) {
  const colors = new Map(field?.optionColors?.map(({ value, color }) => [value, color]));
  const rows = field
    ? (field.options ?? []).map((value, index) => ({ id: String(index), originalValue: value, value, color: colors.get(value) ?? '' }))
    : [{ id: '0', value: '', color: '' }, { id: '1', value: '', color: '' }];
  const allowAddOptions = field ? field.allowAddOptions : true;
  return `<section class="sd-setting-label sd-choice-settings" data-choices hidden>
    <div class="sd-choice-settings-heading"><span>选项</span><label class="sd-check" hidden><input type="checkbox" name="choiceReferenceEnabled"${field?.choiceReference ? ' checked' : ''}>引用选项</label></div>
    <input type="hidden" name="choiceOptions"${field?.retainedChoiceCount ? ` data-retained-count="${field.retainedChoiceCount}"` : ''} value="${esc(JSON.stringify(rows))}"${field?.optionColors ? ' data-had-colors' : ''}>
    ${choiceReferenceSettingsMarkup(field, tables, tableId)}
    <div data-choice-local-settings>
    <div class="sd-choice-settings-box">
      <div data-choice-list></div>
      <div class="sd-choice-palette" data-choice-palette hidden role="group" aria-label="选项颜色">
        ${smartFieldPalette.map(color => `<button type="button" data-choice-color="${color}" style="--sd-palette-color:${color}" aria-pressed="false" aria-label="颜色 ${color}" title="${color}"></button>`).join('')}
        <button type="button" data-choice-color="" aria-pressed="false">默认颜色</button>
      </div>
      <div class="sd-choice-settings-actions" data-choice-actions>
        <button type="button" data-choice-add>＋ 添加选项</button><button type="button" data-choice-batch-open>批量编辑</button>
      </div>
      <section class="sd-choice-batch" data-choice-batch aria-label="批量编辑" hidden>
        <div class="sd-choice-batch-heading"><h4>批量编辑</h4><button type="button" data-choice-batch-close aria-label="关闭批量编辑">${icon('close', 15)}</button></div>
        <p class="sd-note">粘贴或输入选项，一行文字生成一个选项</p>
        <div class="sd-choice-batch-input"><textarea data-choice-batch-text aria-label="批量选项"></textarea>
          <p class="sd-choice-batch-count" data-choice-batch-count></p></div>
        <p class="sd-error" data-choice-batch-error role="alert"></p>
        <div class="sd-choice-batch-footer"><button type="button" data-choice-batch-cancel>取消</button><button type="button" class="sd-primary" data-choice-batch-apply>确定</button></div>
      </section>
    </div>
    <label class="sd-check"><input type="checkbox" name="allowAddOptions"${allowAddOptions === true ? ' checked' : ''}${allowAddOptions === undefined ? '' : ' data-explicit-allow-add'}>允许填写时添加选项</label>
    <div class="sd-choice-delete-impact" data-choice-delete-impact hidden>
      <p data-choice-delete-count aria-live="polite"></p>
      <label class="sd-check"><input type="checkbox" name="confirmChoiceDeletion">确认清除这些记录中的选项</label>
    </div>
    </div>
  </section>`;
}

function readRows(form) {
  return JSON.parse(form.elements.choiceOptions.value).filter(hasLabel);
}

export function smartChoiceEntries(form) {
  return readRows(form).map(({ id, value, color }) => ({ id, value, color }));
}

export function readSmartChoiceChanges(form, oldOptions) {
  const byOriginal = new Map(readRows(form).map(row => [row.originalValue, row.value]));
  return oldOptions.flatMap(from => {
    const to = byOriginal.get(from) ?? null;
    return from === to ? [] : [{ from, to }];
  });
}

export function confirmSmartChoiceDeletion(form, table, fieldId, changes) {
  const deleted = new Set(changes.filter(change => change.to === null).map(change => change.from));
  const affected = table.records.filter(({ values }) => {
    const value = values[fieldId];
    return Array.isArray(value) ? value.some(item => deleted.has(item)) : deleted.has(value);
  });
  const impact = form.querySelector('[data-choice-delete-impact]');
  const confirmation = form.elements.confirmChoiceDeletion;
  const signature = JSON.stringify([[...deleted].sort(), affected.map(record => record.id)]);
  if (impact.dataset.choiceImpact !== signature) {
    impact.dataset.choiceImpact = signature;
    confirmation.checked = false;
  }
  impact.hidden = !affected.length;
  if (!affected.length) return;
  impact.querySelector('[data-choice-delete-count]').textContent = `将从 ${affected.length} 条记录中清除已删除的选项。相关默认值和精确视图条件也会更新。`;
  if (!confirmation.checked) {
    confirmation.focus();
    throw Error('请确认清除已填写的选项');
  }
}

function validateRows(rows, limit) {
  if (rows.length > limit) throw Error(`最多可添加 ${limit} 个选项`);
  if (rows.some(row => row.value.length > SMART_DOCUMENT_LIMITS.title)) throw Error(`每个选项最多 ${SMART_DOCUMENT_LIMITS.title} 个字符`);
  if (new Set(rows.map(row => row.value)).size !== rows.length) throw Error('选项名称不能重复');
}

export function readSmartChoiceSettings(form) {
  if (!form.querySelector('[data-choice-batch]').hidden) throw Error('请先完成或取消批量编辑');
  const rows = readRows(form);
  validateRows(rows, choiceLimit(form));
  const options = rows.map(row => row.value);
  const optionColors = rows.filter(row => row.color).map(({ value, color }) => ({ value, color }));
  const allowAdd = form.elements.allowAddOptions;
  return {
    options,
    ...(optionColors.length || form.elements.choiceOptions.hasAttribute('data-had-colors') ? { optionColors } : {}),
    ...(allowAdd.checked || allowAdd.hasAttribute('data-explicit-allow-add') ? { allowAddOptions: allowAdd.checked } : {}),
  };
}

export function bindSmartChoiceSettings(form, onOptionsChanged) {
  const root = form.querySelector('[data-choices]');
  const draft = form.elements.choiceOptions;
  const limit = choiceLimit(form);
  const list = root.querySelector('[data-choice-list]');
  const actions = root.querySelector('[data-choice-actions]');
  const addButton = root.querySelector('[data-choice-add]');
  const batchButton = root.querySelector('[data-choice-batch-open]');
  const palettePanel = root.querySelector('[data-choice-palette]');
  const batch = root.querySelector('[data-choice-batch]');
  const batchText = batch.querySelector('[data-choice-batch-text]');
  const batchCount = batch.querySelector('[data-choice-batch-count]');
  const batchError = batch.querySelector('[data-choice-batch-error]');
  const panel = form.closest('.sd-panel');
  const panelError = form.querySelector('[data-panel-error]');
  const { type, choiceReferenceEnabled } = form.elements;
  form.insertBefore(batch, form.querySelector(':scope > footer'));
  batchButton.setAttribute('aria-expanded', 'false');
  let rows = JSON.parse(draft.value);
  let nextId = rows.length;
  let swatchIndex = -1;
  let dragIndex = -1;
  let batchType;
  let startingText = '';

  function closePalette() {
    list.querySelector('[data-choice-swatch][aria-expanded=true]')?.setAttribute('aria-expanded', 'false');
    palettePanel.hidden = true;
    swatchIndex = -1;
  }

  function updateBatchAvailability() {
    const multiline = rows.some(row => /[\r\n]/.test(row.value));
    const labels = rows.filter(hasLabel).map(row => row.value);
    const duplicate = new Set(labels).size !== labels.length;
    batchButton.disabled = multiline || duplicate;
    batchButton.title = multiline ? '选项中含换行，请逐项编辑' : duplicate ? '请先处理同名选项' : '';
  }

  function renderRows() {
    closePalette();
    list.innerHTML = rows.map(({ color }, index) => `<div class="sd-choice-setting-row" data-choice-row="${index}">
      <button type="button" data-choice-move draggable="true" aria-label="移动选项 ${index + 1}（使用上下方向键）" title="拖动调整顺序">⠿</button>
      <button type="button" data-choice-swatch class="sd-option-${index % 8}"${color ? ` style="--sd-option-bg:${esc(color)}"` : ''} aria-label="选项 ${index + 1} 的颜色" aria-expanded="false">⌄</button>
      <textarea rows="1" data-choice-label aria-label="选项 ${index + 1}" maxlength="${SMART_DOCUMENT_LIMITS.title}" placeholder="输入选项"></textarea>
      <button type="button" data-choice-remove aria-label="删除选项 ${index + 1}">⊖</button>
    </div>`).join('');
    [...list.querySelectorAll('[data-choice-label]')].forEach((control, index) => { control.value = rows[index].value; });
    addButton.disabled = rows.length >= limit && rows.every(hasLabel);
    updateBatchAvailability();
  }

  function saveDraft(notify = true) {
    draft.value = JSON.stringify(rows);
    onOptionsChanged();
    form.querySelector('[data-choice-delete-impact]').hidden = true;
    form.elements.confirmChoiceDeletion.checked = false;
    if (notify) draft.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function focusRow(index, selector = '[data-choice-label]') {
    list.querySelector(`[data-choice-row="${index}"] ${selector}`)?.focus();
  }

  function addRow() {
    const empty = rows.findIndex(row => !hasLabel(row));
    if (empty !== -1) return focusRow(empty);
    if (rows.length >= limit) return;
    rows.push({ id: String(nextId++), value: '', color: '' });
    renderRows();
    focusRow(rows.length - 1);
  }

  function moveRow(from, to) {
    if (from === to || to < 0 || to >= rows.length) return;
    const [row] = rows.splice(from, 1);
    rows.splice(to, 0, row);
    renderRows();
    saveDraft();
    focusRow(to, '[data-choice-move]');
  }

  function setBatch(open, restoreFocus = true) {
    if (batch.hidden !== open) return;
    closePalette();
    batchType = open ? type.value : undefined;
    batch.hidden = !open;
    panel?.toggleAttribute('data-choice-batch-active', open);
    batchButton.setAttribute('aria-expanded', String(open));
    actions.inert = list.inert = open;
    batchError.textContent = '';
    startingText = open ? rows.filter(hasLabel).map(row => row.value).join('\n') : '';
    batchText.value = startingText;
    updateBatchCount();
    if (open) batchText.focus();
    else {
      if (panelError?.textContent === '请先完成或取消批量编辑') panelError.textContent = '';
      if (restoreFocus) batchButton.focus();
    }
  }

  function updateBatchCount() {
    const count = batchText.value.split('\n').filter(value => value.trim()).length;
    batchCount.textContent = `每个${batchType === 'multiSelect' ? '多选项' : '单选项'}字段最多创建 ${limit} 个选项，已有 ${count} 个选项`;
    batch.toggleAttribute('data-choice-batch-dirty', !batch.hidden && batchText.value !== startingText);
  }
  function closeStaleBatch() {
    if (!batch.hidden && (type.value !== batchType || choiceReferenceEnabled.checked)) setBatch(false, false);
  }
  for (const control of [type, choiceReferenceEnabled]) {
    control.addEventListener('input', closeStaleBatch);
    control.addEventListener('change', closeStaleBatch);
  }
  batchText.addEventListener('input', event => {
    event.stopPropagation();
    batchError.textContent = '';
    updateBatchCount();
  });
  batch.addEventListener('click', event => {
    if (batch.hidden) return;
    const button = event.target.closest('button');
    if (!button || button.disabled) return;
    if (button.matches('[data-choice-batch-cancel], [data-choice-batch-close]')) { setBatch(false); return; }
    if (!button.matches('[data-choice-batch-apply]')) return;
    const byValue = new Map(rows.map(row => [row.value, row]));
    const next = batchText.value.split('\n').filter(value => value.trim()).map(value => byValue.get(value) ?? { value, color: '' });
    try { validateRows(next, limit); }
    catch (error) { batchError.textContent = error.message; batchText.focus(); return; }
    rows = next.map(row => row.id === undefined ? { id: String(nextId++), ...row } : row);
    renderRows();
    setBatch(false);
    saveDraft();
  });
  form.addEventListener('keydown', event => {
    if (batch.hidden || panel?.hasAttribute('data-field-center-open') || event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    setBatch(false);
  });

  root.addEventListener('click', event => {
    if (!batch.hidden) return;
    const { target } = event;
    const row = target.closest('[data-choice-row]');
    const index = Number(row?.dataset.choiceRow);
    if (target.closest('[data-choice-add]')) addRow();
    if (target.closest('[data-choice-remove]')) {
      rows.splice(index, 1);
      renderRows();
      saveDraft();
      if (rows.length) focusRow(Math.min(index, rows.length - 1)); else addButton.focus();
    }
    if (target.closest('[data-choice-swatch]')) {
      const wasOpen = swatchIndex === index;
      closePalette();
      if (wasOpen) return;
      swatchIndex = index;
      row.querySelector('[data-choice-swatch]').setAttribute('aria-expanded', 'true');
      palettePanel.hidden = false;
      for (const option of palettePanel.querySelectorAll('[data-choice-color]')) {
        option.setAttribute('aria-pressed', String(option.dataset.choiceColor === rows[index].color.toLowerCase()));
      }
    }
    const color = target.closest('[data-choice-color]');
    if (color && swatchIndex !== -1) {
      const chosen = swatchIndex;
      const value = color.dataset.choiceColor;
      rows[chosen].color = value;
      list.querySelector(`[data-choice-row="${chosen}"] [data-choice-swatch]`).style.setProperty('--sd-option-bg', value);
      closePalette();
      saveDraft();
      focusRow(chosen, '[data-choice-swatch]');
    }
    if (target.closest('[data-choice-batch-open]') && !batchButton.disabled && !choiceReferenceEnabled.checked) setBatch(true);
  });

  list.addEventListener('input', event => {
    if (!batch.hidden || !event.target.matches('[data-choice-label]')) return;
    const index = Number(event.target.closest('[data-choice-row]').dataset.choiceRow);
    rows[index].value = event.target.value;
    addButton.disabled = rows.length >= limit && rows.every(hasLabel);
    updateBatchAvailability();
    saveDraft(false);
  });

  root.addEventListener('keydown', event => {
    if (!batch.hidden || event.isComposing) return;
    const index = Number(event.target.closest('[data-choice-row]')?.dataset.choiceRow);
    if (event.target.matches('[data-choice-label]') && event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      if (index + 1 < rows.length) focusRow(index + 1); else addRow();
    }
    if (event.target.matches('[data-choice-move]') && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
      event.preventDefault();
      moveRow(index, index + (event.key === 'ArrowUp' ? -1 : 1));
    }
    if (event.key === 'Escape' && swatchIndex !== -1) {
      event.preventDefault();
      event.stopPropagation();
      focusRow(swatchIndex, '[data-choice-swatch]');
      closePalette();
    }
  });

  list.addEventListener('dragstart', event => {
    if (!batch.hidden || !event.target.matches('[data-choice-move]')) return;
    dragIndex = Number(event.target.closest('[data-choice-row]').dataset.choiceRow);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', String(dragIndex));
  });
  list.addEventListener('dragover', event => {
    if (dragIndex !== -1 && event.target.closest('[data-choice-row]')) event.preventDefault();
  });
  list.addEventListener('drop', event => {
    const row = event.target.closest('[data-choice-row]');
    if (!batch.hidden || dragIndex === -1 || !row) return;
    event.preventDefault();
    const from = dragIndex;
    dragIndex = -1;
    moveRow(from, Number(row.dataset.choiceRow));
  });
  list.addEventListener('dragend', () => { dragIndex = -1; });
  renderRows();
}
