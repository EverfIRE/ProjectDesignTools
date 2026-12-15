import { esc, smartFieldIcon } from './smart-document-render.js';

function displayChip(field, primary) {
  return `<span class="sd-link-display-chip"${primary ? ' data-link-display-primary' : ''}>
    <span class="sd-field-icon" aria-hidden="true">${esc(smartFieldIcon(field))}</span>
    <span class="sd-link-display-title" title="${esc(field.title)}">${esc(field.title)}</span>
    ${primary ? '' : `<button type="button" data-link-display-remove="${esc(field.id)}" aria-label="移除${esc(field.title)}">×</button>`}
  </span>`;
}

export function recordLinkDisplaySettingsMarkup(displayFieldIds, table) {
  const specified = Array.isArray(displayFieldIds);
  return `<div class="sd-link-display-settings" data-record-link-display>
    <label class="sd-setting-label">选择记录时显示的字段
      <select data-link-display-mode${table ? '' : ' disabled'}>
        <option value="all">所有字段</option>
        <option value="specified"${specified ? ' selected' : ''}>指定字段</option>
      </select>
    </label>
    <input type="hidden" name="recordLinkDisplayFields" data-link-display-ids value="${esc(JSON.stringify(displayFieldIds ?? []))}">
    <div class="sd-link-display-choice" data-link-display-choice${specified ? '' : ' hidden'}>
      <div class="sd-link-display-select">
        <div class="sd-link-display-chips" data-link-display-chips></div>
        <button type="button" data-link-display-toggle aria-label="选择显示字段" aria-expanded="false">
          <span data-link-display-placeholder>选择字段</span><span aria-hidden="true">⌄</span>
        </button>
      </div>
      <div class="sd-link-display-list" data-link-display-list role="group" aria-label="可显示的字段" hidden>
        <input type="search" data-link-display-search aria-label="搜索显示字段" placeholder="搜索字段" autocomplete="off">
        <label class="sd-record-link-lookup-row"><input type="checkbox" data-link-display-select-all>全选</label>
        <div class="sd-link-display-fields" data-link-display-fields></div>
        <p class="sd-note" data-link-display-empty role="status" hidden>没有匹配的字段</p>
      </div>
    </div>
  </div>`;
}

export function bindRecordLinkDisplaySettings(root, target, changed) {
  const panel = root.querySelector('[data-record-link-display]');
  const mode = panel.querySelector('[data-link-display-mode]');
  const choice = panel.querySelector('[data-link-display-choice]');
  const chips = panel.querySelector('[data-link-display-chips]');
  const toggle = panel.querySelector('[data-link-display-toggle]');
  const list = panel.querySelector('[data-link-display-list]');
  const search = panel.querySelector('[data-link-display-search]');
  const all = panel.querySelector('[data-link-display-select-all]');
  const fields = panel.querySelector('[data-link-display-fields]');
  const empty = panel.querySelector('[data-link-display-empty]');
  const placeholder = panel.querySelector('[data-link-display-placeholder]');
  const value = panel.querySelector('[data-link-display-ids]');
  const { AbortController, MutationObserver } = panel.ownerDocument.defaultView;
  const controller = new AbortController();
  const outside = root.closest('.sd-panel-shade') ?? root.closest('form') ?? root;
  let ids = readRecordLinkDisplaySettings(root);

  function setExpanded(expanded) {
    list.hidden = !expanded;
    toggle.setAttribute('aria-expanded', String(expanded));
    if (expanded) {
      list.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      search.focus({ preventScroll: true });
    }
    else if (search.value) {
      search.value = '';
      filterFields();
    }
  }
  function visibleOptionalFields() {
    return [...fields.querySelectorAll('[data-link-display-field]:not([disabled])')].filter(input => !input.parentElement.hidden);
  }
  function syncSelectAll() {
    const visible = visibleOptionalFields();
    const checked = visible.filter(input => input.checked).length;
    all.disabled = mode.disabled || visible.length === 0;
    all.checked = !!visible.length && checked === visible.length;
    all.indeterminate = checked > 0 && checked < visible.length;
  }
  function filterFields() {
    const query = search.value.trim().toLocaleLowerCase();
    let matches = 0;
    for (const row of fields.children) {
      row.hidden = !row.dataset.linkDisplayTitle.toLocaleLowerCase().includes(query);
      if (!row.hidden) matches++;
    }
    empty.hidden = matches > 0;
    syncSelectAll();
  }
  function syncChips() {
    const sourceFields = target()?.fields ?? [];
    const primary = sourceFields[0];
    const byId = new Map(sourceFields.map(field => [field.id, field]));
    const optional = (ids ?? []).filter(id => id !== primary?.id).map(id => byId.get(id)).filter(Boolean);
    chips.innerHTML = ids === undefined ? '' : (primary ? displayChip(primary, true) : '') + optional.map(field => displayChip(field, false)).join('');
    placeholder.hidden = !!chips.children.length;
    value.value = JSON.stringify(ids ?? []);
    const selected = new Set(ids);
    for (const input of fields.querySelectorAll('[data-link-display-field]')) input.checked = input.value === primary?.id || selected.has(input.value);
    syncSelectAll();
  }
  function fillChoices() {
    const table = target();
    mode.disabled = !table;
    fields.innerHTML = (table?.fields ?? []).map((field, index) => `<label class="sd-record-link-lookup-row" data-link-display-title="${esc(field.title)}">
      <input type="checkbox" data-link-display-field="${esc(field.id)}" value="${esc(field.id)}"${index === 0 ? ' checked disabled' : ''}>
      <span class="sd-field-icon" aria-hidden="true">${esc(smartFieldIcon(field))}</span>
      <span class="sd-link-display-title" title="${esc(field.title)}">${esc(field.title)}</span>
    </label>`).join('');
    syncChips();
    filterFields();
  }
  function syncMode() {
    choice.hidden = mode.value !== 'specified';
    if (choice.hidden || panel.hidden) setExpanded(false);
    const table = target();
    if (!choice.hidden && ids === undefined && table) {
      ids = table.fields.map(field => field.id);
      syncChips();
    }
  }
  function setSelection(next) {
    ids = next;
    syncChips();
    changed();
  }

  mode.addEventListener('input', syncMode);
  mode.addEventListener('change', syncMode);
  toggle.addEventListener('click', () => {
    if (mode.disabled || panel.hidden || choice.hidden) return;
    filterFields();
    setExpanded(list.hidden);
  });
  search.addEventListener('input', event => { event.stopPropagation(); filterFields(); });
  search.addEventListener('change', event => event.stopPropagation());
  list.addEventListener('input', event => {
    const input = event.target;
    if (mode.disabled || input.disabled || list.hidden || ids === undefined) return;
    if (input === all) {
      const visible = new Set(visibleOptionalFields().map(field => field.value));
      setSelection(all.checked ? [...new Set([...ids, ...visible])] : ids.filter(id => !visible.has(id)));
    } else if (input.matches('[data-link-display-field]')) {
      setSelection(input.checked ? [...new Set([...ids, input.value])] : ids.filter(id => id !== input.value));
    }
  });
  chips.addEventListener('click', event => {
    const remove = event.target.closest('[data-link-display-remove]');
    if (!remove || remove.disabled || mode.disabled) return;
    toggle.focus({ preventScroll: true });
    setSelection(ids.filter(id => id !== remove.dataset.linkDisplayRemove));
  });
  choice.addEventListener('focusout', event => {
    if (event.relatedTarget && !choice.contains(event.relatedTarget)) setExpanded(false);
  });
  outside.addEventListener('pointerdown', event => {
    if (!list.hidden && !choice.contains(event.target)) setExpanded(false);
  }, { capture: true, signal: controller.signal });
  choice.addEventListener('keydown', event => {
    if (event.isComposing || list.hidden) return;
    if (event.key === 'Enter' && event.target === search) event.preventDefault();
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    setExpanded(false);
    toggle.focus();
  });
  const permission = new MutationObserver(() => { if (mode.disabled) setExpanded(false); });
  permission.observe(mode, { attributes: true, attributeFilter: ['disabled'] });

  fillChoices();
  return {
    refresh(visible) {
      panel.hidden = !visible;
      syncMode();
    },
    reset(saved) {
      setExpanded(false);
      ids = saved;
      mode.value = saved === undefined ? 'all' : 'specified';
      fillChoices();
      syncMode();
    },
    dispose() {
      controller.abort();
      permission.disconnect();
    },
  };
}

export function readRecordLinkDisplaySettings(root) {
  const panel = root.querySelector('[data-record-link-display]');
  if (panel.querySelector('[data-link-display-mode]').value !== 'specified') return undefined;
  return JSON.parse(panel.querySelector('[data-link-display-ids]').value);
}
