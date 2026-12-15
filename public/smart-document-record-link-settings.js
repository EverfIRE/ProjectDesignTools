import { SMART_LINK_MATCH_LIMIT, SMART_LINK_MATCH_OPERATORS, canAutoMatchRecordLinkFields, isAutomaticRecordLink,
  smartAutomaticLinkNeedsField, supportsSmartAutomaticLinkView } from './core/smart-document.js';
import { esc, fieldIcons, smartFieldIcon } from './smart-document-render.js';
import { RECORD_LINK_FILTER_SCOPE, bindRecordLinkFilter, readRecordLinkFilter, recordLinkFilterMarkup } from './smart-document-lookup-settings.js';
import { bindRecordLinkDisplaySettings, readRecordLinkDisplaySettings, recordLinkDisplaySettingsMarkup } from './smart-document-record-link-display-settings.js';
import { setFieldRangeSubmitBlocked } from './smart-document-field-validation.js';
import { showFieldPickerPopup } from './smart-document-field-popup.js';
import { openSmartWpsCloudPicker } from './smart-document-wps-cloud-picker.js';
import { smartFieldSourceDeletedMessage } from './smart-document-editor-state.js';
import { openSmartButtonSpecifiedValues, readSmartButtonSpecifiedValues, smartButtonSpecifiedValuesMarkup } from './smart-document-button-text-values.js';

export const SMART_BIDIRECTIONAL_PICKER_TYPE = 'recordLinkBoth';
export const isRecordLinkPickerType = type => type === 'recordLink' || type === SMART_BIDIRECTIONAL_PICKER_TYPE;
export function reducesManualRecordLinkToSingle(previous, next) {
  return previous?.type === 'recordLink' && next.type === 'recordLink'
    && !previous.recordLinkSettings?.reciprocalFieldId && !isAutomaticRecordLink(previous) && !isAutomaticRecordLink(next)
    && previous.recordLinkSettings?.multiple !== false && next.recordLinkSettings?.multiple === false;
}
const sourcesByForm = new WeakMap();
const relationSources = list => (list?.() ?? []).filter(source => source?.id && Array.isArray(source.document?.tables));
const relationSource = (list, id, wpsSource) => id ? relationSources(list)
  .find(source => source.id === id && sameRelationOrigin(source.wpsSource, wpsSource)) : undefined;
const lookupSourceKey = (resourceId, tableId, wpsSource) => JSON.stringify([resourceId, tableId, wpsSource?.driveId, wpsSource?.fileId]);
const isRecent = source => Number.isInteger(source.recentRank) && source.recentRank >= 0;
const fileCategories = {
  recent: { label: '最近', empty: '最近没有打开过可关联的智能表格' },
  starred: { label: '星标', empty: '没有星标的智能表格' },
  project: { label: '项目资料', empty: '当前项目没有其他可关联的智能表格' },
};
const includesView = (table, id) => table?.views?.some(view => view.id === id);
const sameWpsFile = (first, second) => !!first && !!second && first.driveId === second.driveId && first.fileId === second.fileId;
const sameRelationOrigin = (first, second) => !first && !second || sameWpsFile(first, second);
const savedWpsLink = root => root.dataset.savedWpsLink ? JSON.parse(root.dataset.savedWpsLink) : undefined;
const sourceLockedMessage = '请先清空已有的关联记录和默认值，再修改来源数据表';

function activeWpsSource(form, root) {
  const draft = sourcesByForm.get(form);
  return draft ? draft.wpsSource : savedWpsLink(root)?.wpsSource;
}

function optionsMarkup(items, selectedId) {
  return items.map(item => `<option value="${esc(item.id)}"${item.id === selectedId ? ' selected' : ''}>${esc(item.title)}</option>`).join('');
}

function manualScopeValue(settings) {
  return settings?.filter ? RECORD_LINK_FILTER_SCOPE : settings?.viewId ?? '';
}

function manualScopeTitle(value, table) {
  if (!value) return '全部记录';
  if (value === RECORD_LINK_FILTER_SCOPE) return '指定记录 - 符合条件的记录';
  const view = table?.views?.find(item => item.id === value);
  return view ? `指定视图 - ${view.title}` : '原视图不可用';
}

function manualScopeMarkup(settings, table, visible) {
  const value = manualScopeValue(settings);
  return `<div class="sd-setting-label sd-link-scope" data-link-scope${visible ? '' : ' hidden'}>
    <span>可关联的记录范围</span>
    <input type="hidden" name="recordLinkScope" value="${esc(value)}">
    <button type="button" data-link-scope-trigger aria-haspopup="menu" aria-expanded="false"${visible ? '' : ' disabled'}>
      <span class="sd-link-scope-accessible-label">可关联的记录范围</span><span data-link-scope-label>${esc(manualScopeTitle(value, table))}</span><span aria-hidden="true">⌄</span>
    </button>
    <div class="sd-link-scope-menu" data-link-scope-menu role="menu" aria-label="可关联的记录范围" hidden></div>
  </div>`;
}

function bindManualScope(form, root, target, refreshSubmit) {
  const scope = root.querySelector('[data-link-scope]');
  const trigger = scope.querySelector('[data-link-scope-trigger]');
  const title = trigger.querySelector('[data-link-scope-label]');
  const menu = scope.querySelector('[data-link-scope-menu]');
  const input = form.elements.recordLinkScope;
  const owner = form.ownerDocument, win = owner.defaultView;
  const listeners = new win.AbortController(), { signal } = listeners;
  const panelBody = scope.closest('.sd-panel-body');
  let level = 'root';
  const position = () => showFieldPickerPopup(menu, trigger, 252);
  const items = () => [...menu.querySelectorAll('button:not(:disabled)')];

  function close(restoreFocus = false) {
    if (menu.hidden) return;
    if (menu.hasAttribute('popover')) menu.hidePopover();
    menu.hidden = true;
    menu.replaceChildren();
    trigger.setAttribute('aria-expanded', 'false');
    if (restoreFocus && !trigger.disabled) trigger.focus({ preventScroll: true });
  }
  function refreshTitle() {
    title.textContent = manualScopeTitle(input.value, target());
  }
  function show(next, focusSelector) {
    level = next;
    const choice = (key, text, value) => `<button type="button" role="menuitemradio" tabindex="-1" ${key} aria-checked="${input.value === value}">${esc(text)}</button>`;
    const back = '<button type="button" role="menuitem" tabindex="-1" data-link-scope-back>‹ 返回</button>';
    if (level === 'root') {
      menu.innerHTML = `${choice('data-link-scope-choice="all"', '全部记录', '')}<button type="button" role="menuitem" tabindex="-1" data-link-scope-next="specified">指定记录 <span aria-hidden="true">›</span></button>`;
    } else if (level === 'specified') {
      const views = activeWpsSource(form, root) ? ''
        : '<button type="button" role="menuitem" tabindex="-1" data-link-scope-next="views">指定视图 <span aria-hidden="true">›</span></button>';
      menu.innerHTML = back + choice('data-link-scope-choice="conditions"', '符合条件的记录', RECORD_LINK_FILTER_SCOPE) + views;
    } else {
      const views = target()?.views ?? [];
      menu.innerHTML = back + (views.length ? views.map(view => choice(`data-link-scope-view="${esc(view.id)}"`, view.title, view.id)).join('')
        : '<span class="sd-note">没有可选视图</span>');
    }
    position();
    (menu.querySelector(focusSelector ?? '[aria-checked=true]') ?? items().find(item => !item.hasAttribute('data-link-scope-back')) ?? items()[0])?.focus();
  }
  function back() {
    if (level === 'views') show('specified', '[data-link-scope-next=views]');
    else if (level === 'specified') show('root', '[data-link-scope-next=specified]');
    else close(true);
  }
  function open() {
    if (trigger.disabled || scope.hidden) return;
    refreshTitle();
    refreshSubmit();
    if (!menu.hidden) { close(true); return; }
    if (!target()) return;
    trigger.setAttribute('aria-expanded', 'true');
    show('root');
  }
  trigger.addEventListener('click', open, { signal });
  trigger.addEventListener('focus', () => { refreshTitle(); refreshSubmit(); }, { signal });
  scope.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (menu.hidden) {
      if (event.target === trigger && event.key === 'ArrowDown') { event.preventDefault(); open(); }
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation(); close(true); return;
    }
    if (event.key === 'ArrowLeft') { event.preventDefault(); back(); return; }
    if (event.key === 'ArrowRight' && event.target.dataset.linkScopeNext) {
      event.preventDefault(); show(event.target.dataset.linkScopeNext); return;
    }
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    const entries = items(), current = entries.indexOf(event.target);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? entries.length - 1
      : (current + (event.key === 'ArrowDown' ? 1 : -1) + entries.length) % entries.length;
    event.preventDefault();
    entries[next]?.focus();
  }, { signal });
  menu.addEventListener('click', event => {
    const item = event.target.closest('button');
    if (!item || item.disabled || trigger.disabled || menu.hidden) return;
    if (!target()) { refreshTitle(); refreshSubmit(); close(true); return; }
    const { linkScopeBack, linkScopeNext, linkScopeView, linkScopeChoice } = item.dataset;
    if (linkScopeBack !== undefined) { back(); return; }
    if (linkScopeNext) { show(linkScopeNext); return; }
    if (linkScopeView && !includesView(target(), linkScopeView)) {
      refreshTitle(); refreshSubmit(); show('views'); return;
    }
    const value = linkScopeView ?? (linkScopeChoice === 'conditions' ? RECORD_LINK_FILTER_SCOPE : '');
    if (input.value !== value) {
      input.value = value;
      refreshTitle();
      input.dispatchEvent(new win.Event('input', { bubbles: true }));
    }
    close(true);
  }, { signal });
  const closeOutside = event => { if (!scope.contains(event.target)) close(); };
  owner.addEventListener('pointerdown', closeOutside, { capture: true, signal });
  owner.addEventListener('focusin', closeOutside, { signal });
  const reposition = () => {
    if (menu.hidden) return;
    const bounds = trigger.getBoundingClientRect(), visible = panelBody?.getBoundingClientRect();
    if (visible && (bounds.bottom <= visible.top || bounds.top >= visible.bottom)) close();
    else position();
  };
  panelBody?.addEventListener('scroll', reposition, { signal });
  win.addEventListener('resize', reposition, { signal });
  win.visualViewport?.addEventListener('resize', reposition, { signal });
  win.visualViewport?.addEventListener('scroll', reposition, { signal });
  const permission = new win.MutationObserver(() => { if (trigger.disabled) close(); });
  permission.observe(trigger, { attributes: true, attributeFilter: ['disabled'] });
  return {
    trigger,
    refresh(visible) {
      scope.hidden = !visible;
      if (trigger.dataset.permissionDisabled === undefined) trigger.disabled = !visible;
      else trigger.dataset.permissionDisabled = String(!visible);
      if (!visible) close();
      refreshTitle();
    },
    reset(settings) { close(); input.value = manualScopeValue(settings); refreshTitle(); },
    dispose() { close(); permission.disconnect(); listeners.abort(); },
  };
}

function automaticScopeOptionsMarkup(table, selected) {
  const missing = selected && !includesView(table, selected)
    ? `<option value="${esc(selected)}" selected disabled>原视图不可用</option>` : '';
  const views = (table?.views ?? []).map(view => supportsSmartAutomaticLinkView(view) ? optionsMarkup([view], selected)
    : `<option value="${esc(view.id)}"${view.id === selected ? ' selected' : ''} disabled>${esc(view.title)}（含当前登录人条件）</option>`).join('');
  return missing + optionsMarkup([{ id: '', title: '全部记录' }], selected) + views;
}

function matchOptionsMarkup(fields, selectedId, placeholder, counterpart, operator, source = false) {
  const candidates = (fields ?? []).filter(field => source ? canAutoMatchRecordLinkFields(counterpart ?? field, field, operator)
    : canAutoMatchRecordLinkFields(field, counterpart ?? field, operator));
  return optionsMarkup([{ id: '', title: placeholder }, ...candidates.map(field => ({ ...field, title: `${fieldIcons[field.type] ?? ''} ${field.title}`.trim() }))], selectedId ?? '');
}

function matchOperatorOptions(target, current, selected = 'eq') {
  const left = current ?? target, right = target ?? current;
  const candidates = Object.entries(SMART_LINK_MATCH_OPERATORS)
    .filter(([id]) => !left || canAutoMatchRecordLinkFields(left, right, id))
    .map(([id, title]) => ({ id, title }));
  return optionsMarkup(candidates, selected);
}

function ruleMarkup(rule, targetTable, currentTable) {
  const current = currentTable?.fields?.find(field => field.id === rule.currentFieldId);
  const targetFields = targetTable?.fields;
  const target = rule.targetFieldId == null
    ? targetFields?.find(field => canAutoMatchRecordLinkFields(current ?? field, field, rule.operator))
    : targetFields?.find(field => field.id === rule.targetFieldId);
  const right = rule.operator === 'in' ? `<div data-match-chosen-values>${smartButtonSpecifiedValuesMarkup(target ?? {type:'text'}, rule.value ?? [])}</div>`
    : smartAutomaticLinkNeedsField(rule.operator)
      ? `<select data-match-current aria-label="当前数据表条件字段">${matchOptionsMarkup(currentTable?.fields, rule.currentFieldId, '当前表的字段', target, rule.operator)}</select>`
      : '<span></span>';
  return `<div class="sd-link-match-rule" data-link-match-rule>
    <select data-match-target aria-label="来源数据表条件字段">${matchOptionsMarkup(targetFields, target?.id ?? rule.targetFieldId, '选择来源字段', current, rule.operator, true)}</select>
    <select data-match-operator aria-label="匹配运算符">${matchOperatorOptions(target, current, rule.operator)}</select>
    ${right}
    <button type="button" data-match-remove aria-label="移除条件">×</button>
  </div>`;
}

export function recordLinkSettingsMarkup(field, tables = [], sourceTableId, listRelationSources) {
  const saved = field?.recordLinkSettings;
  const sourceDeleted = saved?.sourceDeleted === true;
  const bilateral = !!saved?.reciprocalFieldId;
  const automatic = isAutomaticRecordLink(field);
  const targetId = saved?.tableId ?? (field?.type === 'recordLink' ? sourceTableId : undefined);
  const resourceId = saved?.sourceResourceId;
  const resource = relationSource(listRelationSources, resourceId, saved?.wpsSource);
  const sourceTables = resourceId ? resource?.document.tables ?? [] : tables;
  const table = sourceDeleted ? undefined : sourceTables.find(item => item.id === targetId);
  const current = tables.find(item => item.id === sourceTableId);
  const showManual = !automatic && !!table;
  const unavailableWps = saved?.wpsSource && !resource;
  const hasSavedValues = !!saved && !sourceDeleted && current?.fields?.some(item => item.id === field?.id)
    && (field.defaultValue?.length > 0 || current.records?.some(row => row.values?.[field.id]?.length > 0));
  const unavailable = sourceDeleted ? '<option value="" selected disabled>原数据表已删除</option>' : table ? '' : unavailableWps
    ? `<option value="${esc(targetId)}" selected disabled>原数据表不可用</option>` : '<option value="" selected>请选择数据表</option>';
  return `<div class="sd-field-validation" data-record-link-settings data-current-table-id="${esc(sourceTableId)}" data-initial-link-target="${esc(saved?.tableId)}" data-initial-link-resource="${esc(resourceId)}" data-initial-reciprocal="${bilateral}"${hasSavedValues ? ' data-record-link-source-locked' : ''}${saved?.wpsSource ? ` data-saved-wps-link="${esc(JSON.stringify(saved))}"` : ''}${field?.type === 'recordLink' ? '' : ' hidden'}>
    <div class="sd-record-link-settings-main">
    <div class="sd-setting-label" data-record-link-source>
      <div class="sd-link-file-heading"><span>来自</span><button type="button" data-record-link-file-open aria-haspopup="dialog"${bilateral ? ' hidden' : ''}>${resourceId ? '更换文件' : '从其他文件关联'}</button></div>
      <div class="sd-link-file-current" data-record-link-file-current${resourceId ? '' : ' hidden'}>
        <span data-record-link-file-name>${esc(resource?.title ?? (unavailableWps ? 'WPS 云文件不可用' : '来源文件不可用'))}</span>
        <button type="button" data-record-link-file-clear>使用当前文件</button>
      </div>
      <input type="hidden" name="recordLinkSourceResourceId" value="${esc(resourceId ?? '')}">
      <select name="recordLinkTableId" aria-label="关联来源数据表">${unavailable}${optionsMarkup(sourceTables, table?.id)}</select>
      ${sourceDeleted ? `<small class="sd-error" data-source-deleted-alert>${smartFieldSourceDeletedMessage}，请选择新的关联来源。</small>` : ''}
      ${hasSavedValues ? `<small class="sd-note">${sourceLockedMessage}。</small>` : ''}
    </div>
    <dialog class="sd-panel sd-link-file-dialog" data-record-link-file-dialog aria-label="选择文件">
      <header><h3>选择文件</h3></header>
      <div class="sd-panel-body">
        <div class="sd-link-file-categories" role="group" aria-label="文件分类" data-record-link-file-categories>
          ${Object.entries(fileCategories).map(([key, { label }]) => `<button type="button" data-record-link-file-category="${key}" aria-pressed="false">${label}</button>`).join('')}
          <button type="button" data-record-link-wps-cloud aria-haspopup="dialog" hidden>WPS 云文件</button>
        </div>
        <input type="search" data-record-link-file-search aria-label="搜索文件" placeholder="搜索文件" autocomplete="off">
        <div class="sd-link-file-list" role="group" aria-label="项目智能表格" data-record-link-file-list></div>
        <p class="sd-note" role="status" data-record-link-file-empty hidden></p>
      </div>
      <footer><span class="sd-note" role="status" data-record-link-file-selection hidden></span><button type="button" data-record-link-file-cancel>取消</button><button type="button" class="sd-primary" data-record-link-file-confirm disabled>确定</button></footer>
    </dialog>
    <fieldset class="sd-field-validation" data-link-mode${bilateral || !table ? ' hidden' : ''}><legend>关联方式</legend><div>
      <label><input type="radio" name="recordLinkMode" value="manual"${automatic ? '' : ' checked'}>手动选择</label>
      <label><input type="radio" name="recordLinkMode" value="automatic"${automatic ? ' checked' : ''}>自动匹配</label>
    </div></fieldset>
    ${manualScopeMarkup(saved, table, showManual)}
    ${recordLinkFilterMarkup(saved?.filter, table?.fields, current?.fields)}
    ${recordLinkDisplaySettingsMarkup(saved?.displayFieldIds, table)}
    <fieldset class="sd-field-validation" data-link-manual${automatic || !table ? ' hidden' : ''}><legend>可关联的数量</legend>
      <label><input type="checkbox" name="recordLinkMultiple"${saved?.multiple === false ? '' : ' checked'}>允许关联多条记录</label>
    </fieldset>
    <fieldset class="sd-field-validation" data-link-automatic${automatic ? '' : ' hidden'}><legend>设置匹配条件</legend>
      ${automatic && saved?.viewId ? `<label class="sd-setting-label">自动匹配来源视图
        <select name="recordLinkAutomaticViewId">${automaticScopeOptionsMarkup(table, saved.viewId)}</select>
      </label>` : ''}
      <div class="sd-link-match-rules" data-link-match-rules>${(saved?.rules ?? [{}]).map(rule => ruleMarkup(rule, table, current)).join('')}</div>
      <button type="button" data-match-add>＋ 添加条件</button>
    </fieldset>
    </div>
    ${field ? '' : `<aside class="sd-record-link-lookups" data-record-link-lookups aria-label="是否同时创建查找引用字段" hidden>
      <h4>是否同时创建查找引用字段</h4>
      <p class="sd-note" data-record-link-lookup-description></p>
      <input type="search" aria-label="搜索来源字段" placeholder="搜索字段" data-record-link-lookup-search>
      <label class="sd-record-link-lookup-row"><input type="checkbox" data-record-link-lookup-select-all>全选</label>
      <div class="sd-record-link-lookup-list" data-record-link-lookup-list></div>
      <p class="sd-note" data-record-link-lookup-empty hidden>没有匹配的字段</p>
    </aside>`}
  </div>`;
}

function bindExternalFilePicker(root, list, onSelect, wpsRelationSources) {
  const dialog = root.querySelector('[data-record-link-file-dialog]');
  const button = root.querySelector('[data-record-link-file-open]');
  const categories = dialog.querySelector('[data-record-link-file-categories]');
  const search = dialog.querySelector('[data-record-link-file-search]');
  const options = dialog.querySelector('[data-record-link-file-list]');
  const empty = dialog.querySelector('[data-record-link-file-empty]');
  const selection = dialog.querySelector('[data-record-link-file-selection]');
  const confirm = dialog.querySelector('[data-record-link-file-confirm]');
  const cloudButton = dialog.querySelector('[data-record-link-wps-cloud]');
  const activeFile = root.querySelector('[data-record-link-file-current]');
  const activeName = root.querySelector('[data-record-link-file-name]');
  const clear = root.querySelector('[data-record-link-file-clear]');
  const savedWps = savedWpsLink(root), locked = root.hasAttribute('data-record-link-source-locked');
  const allowedFile = (id, wpsSource) => !locked || id === root.dataset.initialLinkResource && sameRelationOrigin(wpsSource, savedWps?.wpsSource);
  const projectSources = () => relationSources(list).filter(source => !source.wpsSource);
  let selected, cloudPicker, category = 'project';
  cloudButton.hidden = !wpsRelationSources || locked && !savedWps;
  clear.hidden = locked;

  function refresh(restoreId) {
    const sources = projectSources();
    const chosen = sources.find(source => source.id === selected);
    if (!chosen) selected = undefined;
    const candidates = category === 'recent' ? sources.filter(isRecent).sort((a, b) => a.recentRank - b.recentRank)
      : category === 'starred' ? sources.filter(source => source.starred === true) : sources;
    const query = search.value.trim().toLocaleLowerCase();
    const matches = candidates.filter(source => source.title.toLocaleLowerCase().includes(query));
    for (const entry of categories.querySelectorAll('[data-record-link-file-category]')) entry.setAttribute('aria-pressed', String(entry.dataset.recordLinkFileCategory === category));
    options.innerHTML = matches.map(source => `<button type="button" data-record-link-file-option="${esc(source.id)}" aria-pressed="${source.id === selected}"${allowedFile(source.id) ? '' : ' disabled'}>${esc(source.title)}</button>`).join('');
    confirm.disabled = !selected;
    selection.hidden = !chosen;
    selection.textContent = chosen ? `已选：${chosen.title}` : '';
    empty.hidden = matches.length > 0;
    empty.textContent = candidates.length ? '没有匹配的文件' : fileCategories[category].empty;
    if (restoreId) [...options.children].find(option => option.dataset.recordLinkFileOption === restoreId)?.focus();
  }
  button.addEventListener('click', () => {
    if (dialog.open || button.disabled || button.hidden) return;
    selected = undefined;
    category = projectSources().some(isRecent) ? 'recent' : 'project';
    search.value = '';
    refresh();
    dialog.showModal();
    search.focus();
  });
  const close = () => { cloudPicker?.close(); if (dialog.open) dialog.close(); };
  const canPick = () => root.isConnected && dialog.open && !button.disabled && !button.hidden;
  cloudButton.addEventListener('click', () => {
    if (!canPick() || cloudButton.hidden || cloudPicker) return;
    const provider = locked ? {
      ...wpsRelationSources,
      async list(request) {
        const result = await wpsRelationSources.list(request);
        return { ...result, items: result.items.map(item =>
          item.kind === 'file' && !sameWpsFile(savedWps.wpsSource, item) ? { ...item, selectable: false } : item) };
      },
    } : wpsRelationSources;
    cloudPicker = openSmartWpsCloudPicker(dialog, {
      provider, launcher: cloudButton, limit: 1, purpose: 'relation', canUse: canPick,
      onSelect({ source }) {
        const current = source?.wpsSource && relationSource(list, source.id, source.wpsSource);
        if (!current) throw Error('所选的 WPS 多维表格不可用');
        if (!allowedFile(current.id, current.wpsSource)) throw Error(sourceLockedMessage);
        close();
        onSelect(current.id, current.wpsSource);
      },
      onClose() { cloudPicker = undefined; },
    });
  });
  dialog.addEventListener('keydown', event => {
    event.stopPropagation();
    if (event.key !== 'Enter' || event.target !== search || event.isComposing) return;
    event.preventDefault();
    options.querySelector('button')?.focus();
  });
  dialog.addEventListener('cancel', event => { if (event.target === dialog) { event.preventDefault(); close(); } });
  search.addEventListener('input', event => { event.stopPropagation(); refresh(); });
  categories.addEventListener('click', event => {
    const next = event.target.closest('[data-record-link-file-category]')?.dataset.recordLinkFileCategory;
    if (!next || !Object.hasOwn(fileCategories, next) || next === category || button.disabled) return;
    category = next;
    refresh();
  });
  options.addEventListener('click', event => {
    const option = event.target.closest('[data-record-link-file-option]');
    if (!option || option.disabled || button.disabled) return;
    selected = option.dataset.recordLinkFileOption;
    refresh(selected);
  });
  confirm.addEventListener('click', () => {
    if (button.disabled || !allowedFile(selected) || !projectSources().some(source => source.id === selected)) { refresh(); return; }
    close();
    onSelect(selected);
  });
  dialog.querySelector('[data-record-link-file-cancel]').addEventListener('click', close);
  clear.addEventListener('click', () => { if (!locked) onSelect(''); });
  return {
    close,
    isOpen: () => dialog.open,
    update(resourceId, wpsSource, enabled) {
      if (!enabled) close();
      button.hidden = !enabled || locked && !resourceId;
      button.textContent = resourceId ? '更换文件' : '从其他文件关联';
      activeFile.hidden = !resourceId;
      activeName.textContent = resourceId ? relationSource(list, resourceId, wpsSource)?.title
        ?? (wpsSource ? 'WPS 云文件不可用' : '来源文件不可用') : '';
    },
  };
}

function readRules(root) {
  return [...root.querySelectorAll('[data-link-match-rule]')].map(row => {
    const operator = row.querySelector('[data-match-operator]').value;
    const rule = { targetFieldId: row.querySelector('[data-match-target]').value, ...(operator === 'eq' ? {} : { operator }) };
    if (operator === 'in') {
      const input = row.querySelector('[data-button-specified-values]');
      return { ...rule, value: input ? readSmartButtonSpecifiedValues(input) ?? [] : [] };
    }
    return smartAutomaticLinkNeedsField(operator) ? { ...rule, currentFieldId: row.querySelector('[data-match-current]')?.value ?? '' } : rule;
  });
}

function bindLookupFieldChoices(root, typeControl, target, sourceKey) {
  const pane = root.querySelector('[data-record-link-lookups]');
  if (!pane) return;
  const description = pane.querySelector('[data-record-link-lookup-description]');
  const search = pane.querySelector('[data-record-link-lookup-search]');
  const all = pane.querySelector('[data-record-link-lookup-select-all]');
  const list = pane.querySelector('[data-record-link-lookup-list]');
  const empty = pane.querySelector('[data-record-link-lookup-empty]');
  let previousType;
  const visibleChoices = () => [...list.querySelectorAll('label:not([hidden]) [data-record-link-lookup-field]')];

  function syncSelectAll() {
    const choices = visibleChoices();
    const selected = choices.filter(choice => choice.checked).length;
    all.disabled = !choices.length;
    all.checked = !!choices.length && selected === choices.length;
    all.indeterminate = selected > 0 && selected < choices.length;
    empty.hidden = !!choices.length;
  }
  function filter() {
    const query = search.value.trim().toLocaleLowerCase();
    for (const row of list.children) row.hidden = !row.querySelector('[data-record-link-lookup-name]').textContent.toLocaleLowerCase().includes(query);
    syncSelectAll();
  }
  search.addEventListener('input', event => { event.stopPropagation(); filter(); });
  search.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing) event.preventDefault();
  });
  function selectAll() {
    if (all.disabled) return;
    for (const choice of visibleChoices()) choice.checked = all.checked;
    syncSelectAll();
  }
  all.addEventListener('input', selectAll);
  all.addEventListener('change', selectAll);
  list.addEventListener('input', syncSelectAll);
  list.addEventListener('change', syncSelectAll);

  return () => {
    const type = typeControl?.value;
    const table = isRecordLinkPickerType(type) ? target() : undefined;
    const source = table ? sourceKey(table.id) : '';
    pane.hidden = !table;
    if (previousType === type && pane.dataset.recordLinkLookupSource === source) return;
    previousType = type;
    pane.dataset.recordLinkLookupSource = source;
    description.textContent = table ? `选择“${table.title}”中要在当前表显示的字段。` : '';
    search.value = '';
    list.innerHTML = (table?.fields ?? []).map(field => `<label class="sd-record-link-lookup-row">
      <input type="checkbox" data-record-link-lookup-field="${esc(field.id)}" value="${esc(field.id)}">
      <span class="sd-field-icon" aria-hidden="true">${esc(smartFieldIcon(field))}</span>
      <span data-record-link-lookup-name>${esc(field.title)}</span>
    </label>`).join('');
    filter();
  };
}

export function bindRecordLinkSettings(form, tables = [], modeChanged, listRelationSources, { wpsRelationSources } = {}) {
  const root = form.querySelector('[data-record-link-settings]');
  if (!root) return;
  const resourceInput = form.elements.recordLinkSourceResourceId;
  const tableSelect = root.querySelector('[name="recordLinkTableId"]');
  const scopeInput = form.elements.recordLinkScope;
  const automaticView = root.querySelector('[name="recordLinkAutomaticViewId"]');
  const rulesRoot = root.querySelector('[data-link-match-rules]');
  const add = root.querySelector('[data-match-add]');
  const automaticRoot = root.querySelector('[data-link-automatic]');
  const manualRoot = root.querySelector('[data-link-manual]');
  const modeRoot = root.querySelector('[data-link-mode]');
  const impact = form.querySelector('[data-link-change-impact]');
  const sourceDeletedAlert = root.querySelector('[data-source-deleted-alert]');
  const current = tables.find(table => table.id === root.dataset.currentTableId);
  const typeControl = form.elements.type;
  const savedWps = savedWpsLink(root), sourceLocked = root.hasAttribute('data-record-link-source-locked');
  const draft = { tables, listRelationSources, wpsSource: savedWps?.wpsSource };
  sourcesByForm.set(form, draft);
  let resourceId = resourceInput.value, tableId = tableSelect.value;
  const source = () => relationSource(listRelationSources, resourceId, draft.wpsSource);
  const sourceTables = () => resourceId ? source()?.document.tables ?? [] : tables;
  const target = () => sourceTables().find(table => table.id === tableId);
  let restoreSaved = !!savedWps && !target();
  const refreshLookupFields = bindLookupFieldChoices(root, typeControl, target, id => lookupSourceKey(resourceId, id, draft.wpsSource));
  const bilateral = () => typeControl ? typeControl.value === SMART_BIDIRECTIONAL_PICKER_TYPE : root.dataset.initialReciprocal === 'true';
  const isActive = () => !typeControl || isRecordLinkPickerType(typeControl.value);
  const automatic = () => !bilateral() && form.elements.recordLinkMode.value === 'automatic';
  let wasAutomatic = automatic();
  const notifyDraft = () => {
    refreshSubmit();
    root.dispatchEvent(new form.ownerDocument.defaultView.Event('input', { bubbles: true }));
  };
  const scope = bindManualScope(form, root, target, refreshSubmit);
  const filter = bindRecordLinkFilter(root, target, () => current, scope.trigger, notifyDraft);
  const display = bindRecordLinkDisplaySettings(root, target, notifyDraft);
  const filePicker = bindExternalFilePicker(root, listRelationSources, (nextId, wpsSource) => {
    if (!isActive() || bilateral() || tableSelect.disabled) return;
    if (sourceLocked && (nextId !== root.dataset.initialLinkResource || !sameRelationOrigin(wpsSource, savedWps?.wpsSource))) return;
    if (resourceId === nextId && sameRelationOrigin(wpsSource, draft.wpsSource)) {
      if (restoreSaved && isSavedWpsTarget(savedWps, nextId, tableId, wpsSource) && target()) {
        restoreSaved = false;
        tableSelect.innerHTML = optionsMarkup(sourceTables(), tableId);
        lockTableOptions();
        scope.reset(savedWps);
        if (automaticView) automaticView.innerHTML = automaticScopeOptionsMarkup(target(), savedWps.viewId ?? '');
        filter.reset(savedWps.filter);
        display.reset(savedWps.displayFieldIds);
        rulesRoot.innerHTML = (savedWps.rules ?? [{}]).map(rule => ruleMarkup(rule, target(), current)).join('');
        refreshCount();
      }
      refreshMode();
      tableSelect.focus();
      return;
    }
    resourceInput.value = nextId;
    resourceId = nextId;
    draft.wpsSource = wpsSource;
    tableSelect.innerHTML = optionsMarkup([{ id: '', title: '请选择数据表' }, ...sourceTables()], '');
    resetTarget();
    tableSelect.focus();
    notifyDraft();
  }, wpsRelationSources);
  const owner = form.ownerDocument.defaultView;
  const permission = new owner.MutationObserver(() => { if (tableSelect.disabled) filePicker.close(); });
  permission.observe(tableSelect, { attributes: true, attributeFilter: ['disabled'] });

  function hasValidSettings() {
    if (filePicker.isOpen() || bilateral() && !!resourceId) return false;
    const table = target();
    if (!table) return isSavedWpsTarget(savedWps, resourceId, tableId, draft.wpsSource) && !source();
    if (automatic()) return (!automaticView?.value || supportsSmartAutomaticLinkView(table.views?.find(view => view.id === automaticView.value)))
      && readRules(root).every(rule => (rule.operator !== 'in' || rule.value.length > 0)
        && canAutoMatchRecordLinkFields(current?.fields.find(field => field.id === rule.currentFieldId),
          table.fields.find(field => field.id === rule.targetFieldId), rule.operator));
    const manualScope = scopeInput.value;
    if (manualScope !== RECORD_LINK_FILTER_SCOPE) return !manualScope || includesView(table, manualScope);
    try {
      readRecordLinkFilter(root, table);
      return true;
    } catch {
      return false;
    }
  }
  function refreshSubmit() {
    setFieldRangeSubmitBlocked(form, 'recordLink', isActive() && !hasValidSettings());
  }
  function refreshCount() {
    const count = rulesRoot.children.length;
    add.disabled = count >= SMART_LINK_MATCH_LIMIT;
    for (const remove of rulesRoot.querySelectorAll('[data-match-remove]')) remove.hidden = count === 1;
    refreshSubmit();
  }
  function refreshMode() {
    const readOnly = automatic();
    if (readOnly && !wasAutomatic) {
      scope.reset();
      resetManualChoices();
    }
    wasAutomatic = readOnly;
    const hasTarget = isActive() && !!target();
    const showManual = hasTarget && !readOnly;
    if (automaticView) automaticView.innerHTML = automaticScopeOptionsMarkup(target(), automaticView.value);
    refreshManualScope(showManual);
    modeRoot.hidden = !hasTarget || bilateral();
    manualRoot.hidden = !showManual;
    automaticRoot.hidden = !hasTarget || !readOnly;
    if (impact) impact.hidden = !!sourceDeletedAlert || bilateral() && tableId === root.dataset.initialLinkTarget;
    if (sourceDeletedAlert) sourceDeletedAlert.hidden = hasTarget;
    filePicker.update(resourceId, draft.wpsSource, isActive() && !bilateral());
    refreshLookupFields?.();
    refreshSubmit();
    modeChanged?.();
  }
  function refreshManualScope(showManual) {
    const showConditions = showManual && scopeInput.value === RECORD_LINK_FILTER_SCOPE;
    scope.refresh(showManual);
    filter.refresh(showConditions);
    display.refresh(showConditions || showManual && bilateral());
  }
  function resetManualChoices() {
    filter.reset();
    display.reset();
  }
  function lockTableOptions() {
    if (!sourceLocked) return;
    for (const option of tableSelect.options) {
      if (option.value !== root.dataset.initialLinkTarget) option.disabled = true;
    }
  }
  function updateSource(userSelected = true) {
    if (sourceLocked && tableSelect.value !== root.dataset.initialLinkTarget) {
      tableSelect.value = tableId;
      return;
    }
    if (userSelected && !resourceId && typeControl && bilateral() && tableSelect.value === current?.id) {
      typeControl.value = 'recordLink';
      form.elements.recordLinkMode.value = 'manual';
      typeControl.dispatchEvent(new form.ownerDocument.defaultView.Event('input', { bubbles: true }));
    }
    if (tableSelect.value === tableId) return;
    resetTarget();
  }
  function resetTarget() {
    tableId = tableSelect.value;
    scope.reset();
    if (automaticView) automaticView.value = '';
    resetManualChoices();
    const preserved = readRules(root).map(({ currentFieldId, operator }) => ({
      currentFieldId, operator, ...(currentFieldId ? { targetFieldId: '' } : {}),
    }));
    rulesRoot.innerHTML = preserved.map(rule => ruleMarkup(rule, target(), current)).join('');
    refreshCount();
    refreshMode();
  }
  function updateType() {
    if (bilateral() && resourceId && !sourceLocked) {
      resourceInput.value = resourceId = '';
      draft.wpsSource = undefined;
      const alternate = tables.find(table => table.id !== current?.id);
      tableSelect.innerHTML = optionsMarkup([{ id:'', title:'请选择其他数据表' }, ...tables], alternate?.id ?? '');
      resetTarget();
    }
    const missingSavedPair = !tableId && root.dataset.initialReciprocal === 'true' && !!root.dataset.initialLinkTarget;
    if (bilateral() && !sourceLocked && !missingSavedPair && (!tableId || tableId === current?.id)) {
      const alternate = tables.find(table => table.id !== current?.id);
      if (!alternate && !tableSelect.querySelector('option[value=""]')) tableSelect.insertAdjacentHTML('afterbegin', '<option value="">请选择其他数据表</option>');
      tableSelect.value = alternate?.id ?? '';
      updateSource(false);
    }
    refreshMode();
  }
  function updateRule(event) {
    const row = event.target.closest('[data-link-match-rule]');
    if (row && event.target.hasAttribute('data-button-specified-values')) { refreshSubmit(); return; }
    if (!row || event.target.tagName !== 'SELECT') return;
    const targetSelect = row.querySelector('[data-match-target]');
    const currentSelect = row.querySelector('[data-match-current]');
    const operator = row.querySelector('[data-match-operator]');
    const targetFields = target()?.fields;
    const sourceField = () => targetFields?.find(field => field.id === targetSelect.value);
    const ownerField = () => current?.fields.find(field => field.id === currentSelect?.value);
    if (!currentSelect || !smartAutomaticLinkNeedsField(operator.value)) {
      const rule = { targetFieldId: targetSelect.value, operator: operator.value, currentFieldId: currentSelect?.value };
      const selector = event.target === targetSelect ? '[data-match-target]' : '[data-match-operator]';
      const index = [...rulesRoot.children].indexOf(row);
      const focused = form.ownerDocument.activeElement === event.target;
      row.outerHTML = ruleMarkup(rule, target(), current);
      refreshCount();
      if (focused) rulesRoot.children[index].querySelector(selector)?.focus();
      return;
    }
    if (event.target !== targetSelect) {
      targetSelect.innerHTML = matchOptionsMarkup(targetFields, targetSelect.value, '选择来源字段', ownerField(), operator.value, true);
    }
    if (event.target !== currentSelect) {
      currentSelect.innerHTML = matchOptionsMarkup(current?.fields, currentSelect.value, '当前表的字段', sourceField(), operator.value);
    }
    if (event.target !== operator) operator.innerHTML = matchOperatorOptions(sourceField(), ownerField(), operator.value);
    refreshSubmit();
  }
  tableSelect.addEventListener('input', updateSource);
  tableSelect.addEventListener('change', updateSource);
  typeControl?.addEventListener('input', updateType);
  typeControl?.addEventListener('change', updateType);
  for (const mode of root.querySelectorAll('[name="recordLinkMode"]')) {
    mode.addEventListener('input', refreshMode);
    mode.addEventListener('change', refreshMode);
  }
  function updateScope() {
    if (automatic() || scope.trigger.disabled) return;
    if (!bilateral()) resetManualChoices();
    refreshManualScope(isActive() && !!target());
    refreshSubmit();
  }
  scopeInput.addEventListener('input', updateScope);
  automaticView?.addEventListener('input', refreshSubmit);
  automaticView?.addEventListener('focus', () => {
    automaticView.innerHTML = automaticScopeOptionsMarkup(target(), automaticView.value);
    refreshSubmit();
  });
  const filterPanel = root.querySelector('[data-record-link-filter]');
  filterPanel.addEventListener('input', refreshSubmit);
  filterPanel.addEventListener('change', refreshSubmit);
  rulesRoot.addEventListener('input', updateRule);
  rulesRoot.addEventListener('change', updateRule);
  add.addEventListener('click', () => {
    if (!automatic() || rulesRoot.children.length >= SMART_LINK_MATCH_LIMIT) return;
    rulesRoot.insertAdjacentHTML('beforeend', ruleMarkup({}, target(), current));
    refreshCount();
    rulesRoot.lastElementChild.querySelector('[data-match-target]').focus();
    notifyDraft();
  });
  rulesRoot.addEventListener('click', event => {
    const values = event.target.closest('[data-button-text-values-open]');
    if (values && isActive() && automatic() && !tableSelect.disabled) {
      const table = target(), row = values.closest('[data-link-match-rule]');
      const selected = table?.fields.find(field => field.id === row.querySelector('[data-match-target]').value);
      if (canAutoMatchRecordLinkFields(undefined, selected, 'in')) {
        openSmartButtonSpecifiedValues(values, selected, table.records ?? [], () => values.isConnected && isActive()
          && !tableSelect.disabled && automatic() && target() === table);
      }
      return;
    }
    const remove = event.target.closest('[data-match-remove]');
    if (!remove || !automatic() || rulesRoot.children.length <= 1) return;
    remove.closest('[data-link-match-rule]').remove();
    refreshCount();
    add.focus();
    notifyDraft();
  });
  lockTableOptions();
  updateType();
  refreshCount();
  return () => {
    permission.disconnect();
    filePicker.close();
    scope.dispose();
    display.dispose();
    sourcesByForm.delete(form);
  };
}

function isSavedWpsTarget(saved, resourceId, tableId, wpsSource) {
  return !!saved && saved.sourceResourceId === resourceId && saved.tableId === tableId && sameWpsFile(saved.wpsSource, wpsSource);
}

export function readRecordLinkSettings(form, tables = [], listRelationSources = sourcesByForm.get(form)?.listRelationSources) {
  const root = form.querySelector('[data-record-link-settings]');
  const tableId = form.elements.recordLinkTableId.value;
  const resourceId = form.elements.recordLinkSourceResourceId.value;
  const type = form.elements.type;
  const bilateral = type ? type.value === SMART_BIDIRECTIONAL_PICKER_TYPE : root?.dataset.initialReciprocal === 'true';
  if (root.querySelector('[data-record-link-file-dialog]').open) throw Error('请先完成或取消文件选择');
  if (bilateral && (resourceId || !tableId || tableId === root.dataset.currentTableId)) throw Error('双向关联需要选择当前文件内的其他数据表');
  const savedWps = savedWpsLink(root), wpsSource = activeWpsSource(form, root);
  if (root.hasAttribute('data-record-link-source-locked') && (resourceId !== root.dataset.initialLinkResource
    || tableId !== root.dataset.initialLinkTarget || !sameRelationOrigin(wpsSource, savedWps?.wpsSource))) {
    throw Error(sourceLockedMessage);
  }
  const resource = relationSource(listRelationSources, resourceId, wpsSource);
  if (!resource && isSavedWpsTarget(savedWps, resourceId, tableId, wpsSource)) return savedWps;
  if (resourceId && !resource) throw Error('来源文件不可用，请选择其他文件');
  if (!tableId) throw Error('请选择数据表');
  const table = (resource?.document.tables ?? tables).find(item => item.id === tableId);
  if ((resourceId || tables.length) && !table) throw Error('关联来源数据表已改变，请重新选择');
  const source = { tableId, ...(resourceId ? { sourceResourceId: resourceId } : {}),
    ...(resource?.wpsSource ? { wpsSource: resource.wpsSource } : {}) };
  if (!bilateral && form.elements.recordLinkMode.value === 'automatic') {
    const rules = readRules(root);
    if (rules.some(rule => !rule.targetFieldId || smartAutomaticLinkNeedsField(rule.operator) && !rule.currentFieldId)) throw Error('请选择每条自动匹配条件的字段');
    if (rules.some(rule => rule.operator === 'in' && !rule.value.length)) throw Error('请至少选择一个指定值');
    if (table && rules.some(rule => !table.fields.some(field => field.id === rule.targetFieldId))) throw Error('来源匹配字段已改变，请重新选择');
    const current = tables.find(item => item.id === root.dataset.currentTableId);
    if (current && table && rules.some(rule => !canAutoMatchRecordLinkFields(
      current.fields.find(field => field.id === rule.currentFieldId),
      table.fields.find(field => field.id === rule.targetFieldId), rule.operator,
    ))) throw Error('自动匹配条件的字段类型不兼容，请重新选择');
    const viewId = form.elements.recordLinkAutomaticViewId?.value;
    if (viewId && table) {
      const view = table.views?.find(view => view.id === viewId);
      if (!view) throw Error('关联来源视图已改变，请重新选择');
      if (!supportsSmartAutomaticLinkView(view)) throw Error('自动匹配来源视图含当前登录人条件，请重新选择');
    }
    return { ...source, mode: 'automatic', multiple: true, rules, ...(viewId ? { viewId } : {}) };
  }
  const viewId = form.elements.recordLinkScope.value;
  const multiple = root.querySelector('[name="recordLinkMultiple"]').checked;
  const displayFieldIds = readRecordLinkDisplaySettings(root);
  const settings = { ...source, multiple, ...(displayFieldIds === undefined ? {} : { displayFieldIds }) };
  if (viewId === RECORD_LINK_FILTER_SCOPE) {
    return { ...settings, filter: readRecordLinkFilter(root, table) };
  }
  if (viewId && table && !includesView(table, viewId)) throw Error('关联来源视图已改变，请重新选择');
  return { ...settings, ...(viewId ? { viewId } : {}) };
}

export function readRecordLinkLookupFields(form, { tables = sourcesByForm.get(form)?.tables ?? [], listRelationSources = sourcesByForm.get(form)?.listRelationSources } = {}) {
  if (!isRecordLinkPickerType(form.elements.type?.value)) return [];
  const pane = form.querySelector('[data-record-link-lookups]');
  if (!pane || pane.hidden) return [];
  const resourceId = form.elements.recordLinkSourceResourceId.value;
  const tableId = form.elements.recordLinkTableId.value;
  const wpsSource = activeWpsSource(form, form.querySelector('[data-record-link-settings]'));
  if (pane.dataset.recordLinkLookupSource !== lookupSourceKey(resourceId, tableId, wpsSource)) return [];
  const ids = [...pane.querySelectorAll('[data-record-link-lookup-field]:checked')].map(control => control.value);
  if (!ids.length) return ids;
  const sourceTables = resourceId ? relationSource(listRelationSources, resourceId, wpsSource)?.document.tables ?? [] : tables;
  const table = sourceTables.find(item => item.id === tableId);
  if (!table || ids.some(id => !table.fields.some(field => field.id === id))) throw Error('要创建查找引用的来源字段已改变，请重新选择');
  return ids;
}
