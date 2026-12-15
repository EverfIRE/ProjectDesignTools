import { makeId } from './core/graph.js';
import { SMART_DOCUMENT_LIMITS } from './core/smart-document.js';
import { SMART_AVERAGE_SOURCE_LIMIT, SMART_TRANSFORM_MODES, SMART_TRANSFORM_DEFAULT_MODES, SMART_TRANSFORM_TEXT_LIMIT, isSmartTransformSource, normalizeSmartTransformSettings } from './core/smart-document-transform.js';
import { icon } from './icons.js';
import { showFieldPickerPopup } from './smart-document-field-popup.js';
import { setFieldRangeSubmitBlocked } from './smart-document-field-validation.js';
import { esc, fieldOption, smartFieldIcon } from './smart-document-render.js';

const requiredMark = '<span class="sd-required" aria-hidden="true">*</span>';
const controls = {
  phoneFormat: { source: '选择电话字段', mode: '选择手机号格式', examples: ['188 1234 5678', '188-1234-5678'] },
  dateConvert: { source: '选择日期字段，转换成其他格式', mode: '选择显示格式', examples: ['星期一', '01 月', '2024-01', 'Q1', '2024-Q1', '2024 年', '18:24'] },
  wordCase: { source: '选择待转换的字段', mode: '转换方式', examples: ['KINGSOFT', 'kingsoft', 'Kingsoft'] },
  numberUnit: { source: '选择需转换的字段', mode: '选择转换单位' },
};
const popoverControls = {
  textReplace: { label: '选择查找字段', searchable: true, draftType: 'text', draftTitle: '查找文本' },
  countdown: { label: '选择日期字段，计算今天距离该字段有多少天', draftType: 'date', draftTitle: '倒数日期' },
  yearWeek: { label: '选择日期字段，计算该日期的年度周数', draftType: 'date', draftTitle: '年度周日期',
    modeLabel: '选择显示格式', examples: { week: '第24周', range: '24周 06.02-06.08', yearWeek: '2025年第24周' } },
  monthWeek: { label: '请选择日期字段', draftType: 'date', draftTitle: '月度周日期', modeLabel: '选择第一周的定义' },
  numberChinese: { label: '选择需转换的字段', draftType: 'number', draftTitle: '待转换数字',
    modeLabel: '选择转换方式', examples: { upper: '壹佰', lower: '一百', money: '壹佰圓整' } },
  fieldCount: { label: '选择待统计字段', draftType: 'contact', draftTitle: '待统计联系人' },
  averageScore: { sources: {
    sourceFieldIds: { label: '选择待计算的字段', draftType: 'number', draftTitle: '待计算数字', limit: SMART_AVERAGE_SOURCE_LIMIT },
  } },
  fieldComparison: { sources: {
    sourceFieldId: { label: '选择待对比的第一个字段', searchable: true, draftType: 'text', draftTitle: '待对比文本' },
    comparisonFieldId: { label: '选择待对比的第二个字段', searchable: true, draftType: 'text', draftTitle: '对比文本' },
  } },
  periodGrowth: { sources: {
    dateFieldId: { label: '选择日期字段', placeholder: '请选择日期字段', draftType: 'date', draftTitle: '环比日期' },
    valueFieldId: { label: '选择计算环比的数值', placeholder: '请选择数字或货币字段', draftType: 'number', draftTitle: '环比数值' },
  } },
  dateParse: { label: '选择日期字段', draftType: 'date', draftTitle: '待解析日期', modeLabel: '选择解析类型' },
  progressTracking: { sources: {
    expectedDateFieldId: { label: '选择预计完成日期', draftType: 'date', draftTitle: '预计完成日期' },
    actualDateFieldId: { label: '选择实际完成日期', draftType: 'date', draftTitle: '实际完成日期' },
  } },
};
const draftsByForm = new WeakMap();
const sourceControls = type => {
  const control = popoverControls[type];
  return control?.sources ?? { sourceFieldId: control };
};
const sourceName = (type, key) => key === 'sourceFieldId' ? `${type}Source` : `${type}${key[0].toUpperCase()}${key.slice(1)}`;
const stagedKey = (type, key) => `${type}:${key}`;
const canStageSources = (table, ownId, count) => !!table && table.fields.length + Number(!ownId) + count <= SMART_DOCUMENT_LIMITS.fields;
const availableSources = (table, type, ownId, key) => (table?.fields ?? []).filter(field => field.id !== ownId && isSmartTransformSource(type, field, key));
const fieldLabel = field => `<span class="sd-type-icon" aria-hidden="true">${esc(smartFieldIcon(field))}</span><span>${esc(field.title)}</span>`;
const sourceValues = (form, type, key) => {
  const value = form.elements[sourceName(type, key)]?.value ?? '';
  return sourceControls(type)[key]?.limit ? JSON.parse(value || '[]') : value;
};
const selectedIds = value => Array.isArray(value) ? value : value ? [value] : [];

function monthWeekDiagram(mode) {
  const days = [29, 30, 31, ...Array.from({ length: 31 }, (_, index) => index + 1), 1];
  const first = mode === 'naturalWeek' ? 5 : 1, last = mode === 'naturalWeek' ? 11 : 4;
  return `<span class="sd-month-week-diagram" data-month-week-diagram role="img" aria-label="首周示例，${first} 日至 ${last} 日">
    ${[...'一二三四五六日'].map(day => `<span>${day}</span>`).join('')}
    ${days.map((day, index) => {
      const outside = index < 3 || index === days.length - 1;
      const active = !outside && day >= first && day <= last;
      const edge = !active ? '' : day === first ? 'start' : day === last ? 'end' : '';
      return `<span${outside ? ' data-month-week-outside' : ''}${active ? ' data-month-week-highlight' : ''}${edge ? ` data-month-week-edge="${edge}"` : ''}><span>${day}</span></span>`;
    }).join('')}
  </span>`;
}

function popoverModeMarkup(type, control, saved) {
  if (type === 'averageScore') {
    return `<fieldset class="sd-radio-list sd-average-score-modes"><legend>选择计算方式${requiredMark}</legend>
      <label><input type="radio" name="averageScoreIgnoreZero" value="true"${saved?.ignoreZero !== false ? ' checked' : ''}>忽略0值</label>
      <label><input type="radio" name="averageScoreIgnoreZero" value="false"${saved?.ignoreZero === false ? ' checked' : ''}>不忽略0值</label>
    </fieldset>`;
  }
  if (!control.modeLabel) return '';
  const modes = SMART_TRANSFORM_MODES[type] ?? {};
  const mode = saved?.mode ?? SMART_TRANSFORM_DEFAULT_MODES[type] ?? '';
  const entries = Object.entries(modes);
  if (type === 'dateParse') {
    return `<fieldset class="sd-radio-list sd-transform-radios"><legend>${control.modeLabel}${requiredMark}</legend>
      ${entries.map(([key, label]) => `<label><input type="radio" name="${type}Mode" value="${key}"${mode === key ? ' checked' : ''} required>${esc(label)}</label>`).join('')}</fieldset>`;
  }
  if (type === 'monthWeek') {
    return `<fieldset class="sd-month-week-modes"><legend>${control.modeLabel}${requiredMark}</legend>
      ${entries.map(([key, label]) => `<label class="sd-month-week-mode">
        ${monthWeekDiagram(key)}
        <span class="sd-month-week-label"><input type="radio" name="${type}Mode" value="${key}"${mode === key ? ' checked' : ''} required><span data-transform-mode-label>${esc(label)}</span></span>
      </label>`).join('')}</fieldset>`;
  }
  return `<div class="sd-setting-label" data-transform-mode-picker>
    <span>${control.modeLabel}${requiredMark}</span><input type="hidden" name="${type}Mode" value="${esc(mode)}">
    <button type="button" data-transform-mode-trigger aria-haspopup="listbox" aria-expanded="false"><span data-transform-mode-current>${esc(modes[mode] ?? '请选择')}</span>${icon('down', 14)}</button>
    <div class="sd-transform-source-menu" role="listbox" aria-label="${control.modeLabel}" data-transform-mode-popup hidden>
      ${entries.map(([key, label]) => `<button type="button" role="option" tabindex="-1" data-transform-mode-option="${key}" aria-selected="${mode === key}">
        <span data-transform-mode-label>${esc(label)}</span><span data-transform-mode-example>${esc(control.examples[key])}</span>
      </button>`).join('')}
    </div>
  </div>`;
}

function popoverSettingsMarkup(field) {
  return Object.entries(popoverControls).map(([type, control]) => {
    const saved = field?.type === type ? field.transformSettings : undefined;
    const replaceInputs = type === 'textReplace' ? `
      <label class="sd-setting-label"><span>输入查找内容${requiredMark}</span><input name="textReplaceSearchText" required maxlength="${SMART_TRANSFORM_TEXT_LIMIT}" value="${esc(saved?.searchText ?? '')}"></label>
      <label class="sd-setting-label">替换为<input name="textReplaceReplacementText" maxlength="${SMART_TRANSFORM_TEXT_LIMIT}" value="${esc(saved?.replacementText ?? '')}"></label>` : '';
    return `<fieldset data-smart-transform-settings="${type}" data-field-id="${esc(field?.id)}" hidden disabled>
      <legend>配置</legend>
      ${Object.entries(sourceControls(type)).map(([key, control]) => `<div class="sd-setting-label" data-transform-source-picker="${key}">
        <span>${control.label}${requiredMark}</span>
        <input type="hidden" name="${sourceName(type, key)}" value="${esc(control.limit ? JSON.stringify(saved?.[key] ?? []) : saved?.[key] ?? '')}">
        <button type="button" data-transform-source-trigger aria-haspopup="dialog" aria-expanded="false"><span data-transform-source-current>${control.placeholder ?? '请选择'}</span>${icon('down', 14)}</button>
        <div class="sd-transform-source-menu" data-transform-source-popup role="dialog" aria-label="${control.label}" hidden>
          ${control.searchable ? '<input type="search" data-transform-source-search aria-label="搜索字段" placeholder="搜索" autocomplete="off">' : ''}
          <div role="listbox"${control.limit ? ' aria-multiselectable="true"' : ''} aria-label="可选来源字段" data-transform-source-options></div>
          <p class="sd-note" role="status" data-transform-source-empty hidden>无可选字段</p>
          <button type="button" data-transform-source-create>快速创建空白字段</button>
        </div>
      </div>`).join('')}${replaceInputs}${popoverModeMarkup(type, control, saved)}
    </fieldset>`;
  }).join('');
}

export function smartTransformSettingsMarkup(field, table) {
  const modeControls = Object.entries(controls).map(([type, control]) => {
    const saved = field?.type === type ? field.transformSettings : undefined;
    const mode = saved?.mode ?? SMART_TRANSFORM_DEFAULT_MODES[type];
    const entries = Object.entries(SMART_TRANSFORM_MODES[type]);
    const sources = (table?.fields ?? []).filter(item => item.id !== field?.id && isSmartTransformSource(type, item));
    const choices = type === 'phoneFormat'
      ? `<fieldset class="sd-radio-list"><legend>${control.mode}${requiredMark}</legend>${entries.map(([key], index) =>
        `<label><input type="radio" name="${type}Mode" value="${key}"${mode === key ? ' checked' : ''}>${control.examples[index]}</label>`).join('')}</fieldset>`
      : `<label class="sd-setting-label"><span>${control.mode}${requiredMark}</span><select name="${type}Mode" required>
        ${mode === null ? '<option value="">请选择</option>' : ''}${entries.map(([key, label], index) => `<option value="${key}"${mode === key ? ' selected' : ''}>${esc(label)}${control.examples ? `　${esc(control.examples[index])}` : ''}</option>`).join('')}
        </select></label>`;
    return `<fieldset data-smart-transform-settings="${type}" data-field-id="${esc(field?.id)}" hidden disabled>
      <legend>配置</legend>
      <label class="sd-setting-label"><span>${control.source}${requiredMark}</span><select name="${type}Source" required>
        <option value="">${sources.length ? '请选择' : '无可选字段'}</option>${sources.map(item => fieldOption(item, saved?.sourceFieldId)).join('')}
      </select></label>${choices}</fieldset>`;
  }).join('');
  return modeControls + popoverSettingsMarkup(field);
}

function bindTransformPopover(form, { picker, trigger, popup, search, prepare }) {
  const owner = form.ownerDocument, win = owner.defaultView;
  const listeners = new win.AbortController(), { signal } = listeners;
  const panelBody = picker.closest('.sd-panel-body');
  popup.id = makeId('transform_picker');
  trigger.setAttribute('aria-controls', popup.id);
  const position = () => showFieldPickerPopup(popup, trigger, 248);
  function close(restoreFocus = false) {
    if (popup.hidden) return;
    if (popup.hasAttribute('popover')) popup.hidePopover();
    popup.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    if (restoreFocus) trigger.focus({ preventScroll: true });
  }
  function open() {
    if (trigger.matches(':disabled')) return;
    if (!popup.hidden) { close(true); return; }
    const focus = prepare();
    position();
    trigger.setAttribute('aria-expanded', 'true');
    focus?.focus();
  }
  trigger.addEventListener('click', open, { signal });
  picker.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (popup.hidden) {
      if (event.target === trigger && event.key === 'ArrowDown') { event.preventDefault(); open(); }
      return;
    }
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); return; }
    if (event.key === 'Enter' && event.target === search) {
      event.preventDefault(); popup.querySelector('[role=option]')?.click(); return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) || event.target === search && ['Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const entries = [...popup.querySelectorAll('input,button:not(:disabled)')];
    if (!entries.length) return;
    const index = entries.indexOf(event.target);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? entries.length - 1
      : (index + (event.key === 'ArrowDown' ? 1 : -1) + entries.length) % entries.length;
    entries[next].focus();
  }, { signal });
  const closeOutside = event => { if (!picker.contains(event.target)) close(); };
  owner.addEventListener('pointerdown', closeOutside, { capture: true, signal });
  form.addEventListener('focusin', closeOutside, { signal });
  const reposition = () => {
    if (popup.hidden) return;
    const bounds = trigger.getBoundingClientRect(), visible = panelBody?.getBoundingClientRect();
    if (visible && (bounds.bottom <= visible.top || bounds.top >= visible.bottom)) close();
    else position();
  };
  panelBody?.addEventListener('scroll', reposition, { signal });
  win.addEventListener('resize', reposition, { signal });
  win.visualViewport?.addEventListener('resize', reposition, { signal });
  win.visualViewport?.addEventListener('scroll', reposition, { signal });
  const permission = new win.MutationObserver(() => { if (trigger.matches(':disabled')) close(); });
  permission.observe(trigger, { attributes: true, attributeFilter: ['disabled'] });
  return { signal, close, position, dispose() { close(); listeners.abort(); permission.disconnect(); } };
}

function bindTransformSourcePicker(form, root, picker, type, getCurrentTable, drafts, quickCreateField) {
  const win = form.ownerDocument.defaultView;
  const key = picker.dataset.transformSourcePicker;
  const control = sourceControls(type)[key], ownId = root.dataset.fieldId;
  const draftKey = stagedKey(type, key);
  const placeholder = control.placeholder ?? '请选择';
  const trigger = picker.querySelector('[data-transform-source-trigger]');
  const current = picker.querySelector('[data-transform-source-current]');
  const popup = picker.querySelector('[data-transform-source-popup]');
  const search = popup.querySelector('[data-transform-source-search]');
  const list = popup.querySelector('[data-transform-source-options]');
  const empty = popup.querySelector('[data-transform-source-empty]');
  const create = popup.querySelector('[data-transform-source-create]');
  const source = form.elements[sourceName(type, key)];
  const selection = () => selectedIds(sourceValues(form, type, key));
  const canSelectMore = () => !control.limit || selection().length < control.limit;
  const canChooseDraft = (table, draft) => {
    const chosen = Object.fromEntries(Object.keys(sourceControls(type)).map(role => [
      role, role !== key ? sourceValues(form, type, role) : control.limit ? [...selection(), draft?.id] : draft?.id,
    ]));
    return canStageSources(table, ownId, readSmartTransformDraftFields(form, type, chosen).length + Number(!draft));
  };

  function fields(table) {
    const available = availableSources(table, type, ownId, key);
    for (const role of Object.keys(sourceControls(type))) {
      const draft = drafts.get(stagedKey(type, role));
      if (draft && isSmartTransformSource(type, draft, key) && canChooseDraft(table, draft)) available.push(draft);
    }
    return available;
  }
  function paintSelection() {
    const available = fields(getCurrentTable()), ids = selection();
    const chosen = ids.map(id => available.find(field => field.id === id)).filter(Boolean);
    const titles = chosen.map(field => field.title).join('、');
    current.innerHTML = control.limit && chosen.length
      ? chosen.map(field => `<span data-transform-source-chip>${fieldLabel(field)}</span>`).join('')
      : chosen.length ? fieldLabel(chosen[0]) : placeholder;
    trigger.setAttribute('aria-label', `${control.label}，${titles || placeholder}`);
    trigger.title = titles;
    const complete = chosen.length && chosen.length === ids.length && (type !== 'textReplace' || form.elements.textReplaceSearchText.value.length > 0);
    const modeChosen = type !== 'dateParse' || !!form.elements.dateParseMode?.value;
    setFieldRangeSubmitBlocked(form, draftKey, !root.hidden && !(complete && modeChosen));
  }
  function paintOptions() {
    const table = getCurrentTable(), available = fields(table), query = search?.value.trim().toLocaleLowerCase() ?? '';
    const matching = available.filter(field => field.title.toLocaleLowerCase().includes(query));
    const selected = new Set(selection());
    const atLimit = !canSelectMore();
    list.innerHTML = matching.map(field => `<button type="button" role="option" tabindex="-1" data-transform-source-option="${esc(field.id)}" aria-selected="${selected.has(field.id)}" title="${esc(field.title)}"${atLimit && !selected.has(field.id) ? ' disabled' : ''}>${fieldLabel(field)}</button>`).join('');
    empty.hidden = matching.length > 0;
    empty.textContent = available.length ? '没有匹配字段' : '无可选字段';
    create.disabled = atLimit || !canChooseDraft(table, drafts.get(draftKey));
    create.title = atLimit ? `最多选择 ${control.limit} 个字段` : create.disabled ? '已达字段数量上限' : '';
    if (!popup.hidden) menu.position();
  }
  const menu = bindTransformPopover(form, { picker, trigger, popup, search, prepare() {
    if (search) search.value = '';
    paintSelection();
    paintOptions();
    return search ?? list.querySelector('[aria-selected=true]') ?? list.querySelector('button:not(:disabled)') ?? (create.disabled ? trigger : create);
  } });
  const { signal } = menu;
  function select(field, toggle = false) {
    if (control.limit) {
      const selected = new Set(selection());
      if (toggle && selected.has(field.id)) selected.delete(field.id);
      else selected.add(field.id);
      source.value = JSON.stringify([...selected]);
    } else source.value = field.id;
    source.dispatchEvent(new win.Event('input', { bubbles: true }));
    if (control.limit) {
      paintOptions();
      [...list.children].find(option => option.dataset.transformSourceOption === field.id)?.focus({ preventScroll: true });
    } else menu.close(true);
  }
  search?.addEventListener('input', event => { event.stopPropagation(); if (!popup.hidden) paintOptions(); }, { signal });
  list.addEventListener('click', event => {
    const option = event.target.closest('[data-transform-source-option]');
    if (!option || option.disabled || popup.hidden || trigger.matches(':disabled')) return;
    const field = fields(getCurrentTable()).find(item => item.id === option.dataset.transformSourceOption);
    if (field) select(field, true);
    else paintOptions();
  }, { signal });
  create.addEventListener('click', () => {
    if (popup.hidden || trigger.matches(':disabled') || !canSelectMore()) return;
    if (!canChooseDraft(getCurrentTable(), drafts.get(draftKey))) { paintOptions(); return; }
    if (type === 'averageScore' && quickCreateField) {
      quickCreateField({ type: control.draftType, title: control.label });
      return;
    }
    const draft = drafts.get(draftKey) ?? { id: makeId('field'), type: control.draftType, title: control.draftTitle };
    drafts.set(draftKey, draft);
    select(draft);
  }, { signal });
  root.addEventListener('input', paintSelection, { signal });
  const show = () => { if (root.hidden) menu.close(); paintSelection(); };
  show.dispose = () => {
    menu.dispose();
    setFieldRangeSubmitBlocked(form, draftKey, false);
  };
  return show;
}

function bindTransformModePicker(form, picker, type) {
  const win = form.ownerDocument.defaultView;
  const trigger = picker.querySelector('[data-transform-mode-trigger]');
  const current = picker.querySelector('[data-transform-mode-current]');
  const popup = picker.querySelector('[data-transform-mode-popup]');
  const input = form.elements[`${type}Mode`];
  const label = popoverControls[type].modeLabel;
  const options = [...popup.querySelectorAll('[role=option]')];
  function paint() {
    current.textContent = SMART_TRANSFORM_MODES[type]?.[input.value] ?? '请选择';
    trigger.setAttribute('aria-label', `${label}，${current.textContent}`);
    for (const option of options) option.setAttribute('aria-selected', String(option.dataset.transformModeOption === input.value));
  }
  const menu = bindTransformPopover(form, { picker, trigger, popup, prepare() {
    paint();
    return popup.querySelector('[aria-selected=true]') ?? options[0];
  } });
  popup.addEventListener('click', event => {
    const option = event.target.closest('[data-transform-mode-option]');
    if (!option || popup.hidden || trigger.matches(':disabled')) return;
    const mode = option.dataset.transformModeOption;
    const changed = mode !== input.value;
    input.value = mode;
    paint();
    menu.close(true);
    if (changed) input.dispatchEvent(new win.Event('input', { bubbles: true }));
  }, { signal: menu.signal });
  const show = () => { if (trigger.matches(':disabled')) menu.close(); else paint(); };
  show.dispose = menu.dispose;
  return show;
}

export function bindSmartTransformSettings(form, getCurrentTable = () => undefined, { quickCreateField } = {}) {
  const nodes = form.querySelectorAll('[data-smart-transform-settings]');
  const drafts = new Map();
  draftsByForm.set(form, drafts);
  const pickers = [];
  for (const node of nodes) {
    const type = node.dataset.smartTransformSettings;
    if (!Object.hasOwn(popoverControls, type)) continue;
    for (const sourcePicker of node.querySelectorAll('[data-transform-source-picker]')) {
      pickers.push(bindTransformSourcePicker(form, node, sourcePicker, type, getCurrentTable, drafts, quickCreateField));
    }
    const modePicker = node.querySelector('[data-transform-mode-picker]');
    if (modePicker) pickers.push(bindTransformModePicker(form, modePicker, type));
  }
  const show = type => {
    for (const node of nodes) node.hidden = node.disabled = node.dataset.smartTransformSettings !== type;
    for (const picker of pickers) picker();
  };
  show.dispose = () => { for (const picker of pickers) picker.dispose(); draftsByForm.delete(form); };
  return show;
}

export function readSmartTransformDraftFields(form, type, settings) {
  if (!Object.hasOwn(popoverControls, type)) return [];
  const drafts = draftsByForm.get(form);
  const keys = Object.keys(sourceControls(type));
  const picked = new Set(keys.flatMap(key => selectedIds(settings ? settings[key] : sourceValues(form, type, key))));
  return keys.map(key => drafts?.get(stagedKey(type, key))).filter(draft => draft && picked.has(draft.id));
}

export function readSmartTransformSettings(form, table, type) {
  const keys = Object.keys(sourceControls(type));
  const source = form.elements[sourceName(type, keys[0])];
  const root = source.closest('[data-smart-transform-settings]');
  const id = root.dataset.fieldId;
  const settings = Object.fromEntries(keys.map(key => [key, sourceValues(form, type, key)]));
  const drafts = readSmartTransformDraftFields(form, type, settings);
  if (drafts.length && !canStageSources(table, id, drafts.length)) throw Error('当前数据表的字段容量不足，无法同时保存来源字段');
  for (const key of keys) {
    const ids = selectedIds(settings[key]);
    const allowed = new Set([...availableSources(table, type, id, key), ...drafts.filter(field => isSmartTransformSource(type, field, key))].map(field => field.id));
    if (!ids.length || ids.some(id => !allowed.has(id))) {
      (root.querySelector(`[data-transform-source-picker="${key}"] [data-transform-source-trigger]`) ?? source).focus();
      throw Error('请选择当前数据表中的来源字段');
    }
  }
  if (type === 'textReplace') {
    settings.searchText = form.elements.textReplaceSearchText.value;
    settings.replacementText = form.elements.textReplaceReplacementText.value;
  } else if (type === 'averageScore') settings.ignoreZero = form.elements.averageScoreIgnoreZero.value !== 'false';
  else if (Object.hasOwn(SMART_TRANSFORM_MODES, type)) settings.mode = form.elements[`${type}Mode`].value;
  return normalizeSmartTransformSettings(type, settings);
}
