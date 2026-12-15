import { isAutomaticRecordLink } from './core/smart-document.js';
import { formatSmartValue } from './core/smart-document-query.js';
import { icon } from './icons.js';
import { choiceTags, esc, hyperlinkCellMarkup, recordLinkLabel, recordLinkLabels, recordLinkPresentations, smartFieldIcon } from './smart-document-render.js';

export function observeSmartGridLinkTags(grid) {
  const groups = [...grid?.querySelectorAll('.sd-link-grid-labels') ?? []];
  if (!groups.length) return () => {};
  const { ownerDocument } = grid;
  function fit(group) {
    const { left, right, width } = group.getBoundingClientRect();
    for (const tag of group.children) {
      const bounds = tag.getBoundingClientRect();
      const clipped = width <= 0 || bounds.left < left - .5 || bounds.right > right + .5;
      if (clipped && tag === ownerDocument.activeElement) group.nextElementSibling?.focus({ preventScroll:true });
      tag.toggleAttribute('data-link-tag-clipped', clipped);
    }
  }
  groups.forEach(fit);
  const Resize = ownerDocument.defaultView.ResizeObserver;
  const observer = Resize && new Resize(entries => entries.forEach(({ target }) => fit(target)));
  groups.forEach(group => observer?.observe(group));
  let stopped = false;
  if (ownerDocument.fonts?.status === 'loading') {
    ownerDocument.fonts.ready.then(() => { if (!stopped) groups.forEach(fit); });
  }
  return () => { stopped = true; observer?.disconnect(); };
}

function columnsFor(target, field, titleField) {
  const ids = field.recordLinkSettings?.displayFieldIds;
  const byId = new Map(target.fields.map(column => [column.id, column]));
  const fields = Array.isArray(ids) && !isAutomaticRecordLink(field)
    ? [...new Set(ids)].map(id => byId.get(id)).filter(Boolean) : target.fields;
  return [titleField, ...fields.filter(column => column.id !== titleField.id)];
}

function linkedRecordValue(column, value, presentation) {
  if (column.type === 'select' || column.type === 'multiSelect') return choiceTags(column, value);
  if (column.type === 'url') return hyperlinkCellMarkup(column, value);
  if (presentation?.labels && Array.isArray(value)) return value.map(id => {
    const label = esc(recordLinkLabel(presentation, id));
    return `<span class="sd-tag sd-record-link-value" title="${label}">${label}</span>`;
  }).join(' ');
  return esc(formatSmartValue(column, value));
}

export function openSmartLinkedRecords(host, { owner, target, field, records, tables, resourceId }, {
  trigger = host.ownerDocument.activeElement, resolveTrigger, sourceUrl, onSource, onRecord, onAdd, onRemove, onRefresh,
  cloudSource, onClose, previewState,
} = {}) {
  if (!host.isConnected || !target?.fields?.length) return null;
  const titleField = target.fields[0];
  const columns = columnsFor(target, field, titleField);
  const extraColumns = columns.slice(1);
  const presentation = recordLinkPresentations(target, tables ?? [target, owner].filter(Boolean), extraColumns);
  const labels = recordLinkLabels({ ...target, records }, resourceId && '未命名记录');
  const sourceTitle = esc(cloudSource ? `${cloudSource.title} / ${target.title}` : target.title);
  const sourceLabel = `${icon('grid', 14)}<span>${sourceTitle}</span>${icon('chevron', 13)}`;
  const source = sourceUrl
    ? `<a data-linked-records-source href="${esc(sourceUrl)}" target="_blank" rel="noopener noreferrer" aria-label="打开数据表 ${sourceTitle}">${sourceLabel}</a>`
    : onSource ? `<button type="button" data-linked-records-source aria-label="打开数据表 ${sourceTitle}">${sourceLabel}</button>` : `<strong>${sourceTitle}</strong>`;
  const headers = columns.map(column => `<th scope="col" data-linked-records-column="${esc(column.id)}"><span class="sd-field-icon" aria-hidden="true">${esc(smartFieldIcon(column))}</span>${esc(column.title)}</th>`).join('');
  const rowActions = !field.recordLinkSettings?.reciprocalFieldId;
  const rows = records.map(record => {
    const label = esc(labels.get(record.id));
    const id = esc(record.id);
    const open = onRecord ? `<button type="button" data-linked-records-open="${id}" aria-label="打开记录 ${label}"${rowActions ? ' title="展开记录"' : ''}>${rowActions ? icon('fit', 15) : label}</button>` : '';
    const remove = onRemove ? `<button type="button" data-linked-records-remove="${id}" aria-label="解除关联 ${label}" title="解除关联">${icon('minus', 15)}</button>` : '';
    const actions = rowActions && (open || remove) ? `<span class="sd-linked-record-row-actions">${open}${remove}</span>` : '';
    const values = extraColumns.map(column => `<td>${linkedRecordValue(column, record.values[column.id], presentation.get(column.id))}</td>`).join('');
    return `<tr data-linked-records-row="${id}"><th scope="row"><span data-linked-records-number></span>${actions}</th><td>${rowActions ? label : open || label}</td>${values}</tr>`;
  }).join('');

  const dialog = host.ownerDocument.createElement('dialog');
  dialog.className = 'sd-panel sd-linked-records-dialog';
  dialog.setAttribute('data-linked-records-dialog', '');
  dialog.setAttribute('aria-label', '已关联的记录');
  dialog.innerHTML = `<header><h3>已关联的记录</h3><button type="button" data-linked-records-close aria-label="关闭已关联的记录">×</button></header>
    <div class="sd-panel-body sd-linked-records-body">
      <div class="sd-record-link-source${cloudSource ? ' sd-record-link-cloud-source' : ''}"><span>来自 ${source}</span>
        ${cloudSource ? `<span>最近更新：<time datetime="${esc(cloudSource.readAt)}">${esc(cloudSource.readLabel)}</time></span>` : ''}
        ${onRefresh ? '<button type="button" data-linked-records-refresh>刷新</button>' : ''}
      </div>
      <div class="sd-record-link-controls"><input type="search" data-linked-records-search aria-label="搜索已关联的记录" placeholder="搜索已关联的记录" autocomplete="off" autofocus></div>
      <div class="sd-record-link-records" tabindex="0" aria-label="已关联的记录表格">
        <table class="sd-record-link-table"><thead><tr><th scope="col" aria-label="序号"></th>${headers}</tr></thead><tbody>${rows}</tbody></table>
        <p class="sd-note" data-linked-records-empty role="status" hidden></p>
      </div>
      <p class="sd-error" data-linked-records-error role="alert" hidden></p>
    </div>
    ${onAdd ? '<footer><button type="button" data-linked-records-add>＋ 关联更多记录</button></footer>' : ''}`;

  const search = dialog.querySelector('[data-linked-records-search]');
  const scroller = dialog.querySelector('.sd-record-link-records');
  const error = dialog.querySelector('[data-linked-records-error]');
  const empty = dialog.querySelector('[data-linked-records-empty]');
  const entries = Array.from(dialog.querySelectorAll('[data-linked-records-row]'), row => ({
    row, number:row.querySelector('[data-linked-records-number]'),
    text: Array.from(row.cells).slice(1).map(cell => cell.textContent.toLocaleLowerCase('zh-CN')),
  }));
  const navigation = [...dialog.querySelectorAll('button[data-linked-records-source], [data-linked-records-open], [data-linked-records-remove], [data-linked-records-add], [data-linked-records-refresh]')];
  let pending = false;
  let closed = false;

  function finish(restoreFocus) {
    if (closed) return;
    closed = true;
    dialog.remove();
    if (restoreFocus) {
      const opener = trigger?.isConnected ? trigger : resolveTrigger?.();
      opener?.focus({ preventScroll: true });
    }
    onClose?.();
  }
  function close({ restoreFocus = true } = {}) {
    if (closed) return;
    if (dialog.open) dialog.close();
    finish(restoreFocus);
  }
  function updateSearch() {
    const query = search.value.trim().toLocaleLowerCase('zh-CN');
    let matched = 0;
    for (const { row, number, text } of entries) {
      row.hidden = !!query && !text.some(cell => cell.includes(query));
      if (!row.hidden) number.textContent = String(++matched);
    }
    empty.hidden = matched > 0;
    empty.textContent = query ? '没有匹配的记录' : '暂无关联记录';
  }

  function readPreview() {
    const focus = dialog.ownerDocument.activeElement;
    return { query:search.value, scrollTop:scroller.scrollTop, scrollLeft:scroller.scrollLeft,
      recordId:focus?.dataset.linkedRecordsOpen, focusAdd:focus?.hasAttribute('data-linked-records-add'),
      focusRefresh:focus?.hasAttribute('data-linked-records-refresh') };
  }

  async function navigate(action, button) {
    if (pending || closed || !dialog.isConnected || !action) return;
    pending = true;
    for (const control of navigation) control.disabled = true;
    dialog.setAttribute('aria-busy', 'true');
    error.hidden = true;
    error.textContent = '';
    try {
      const destination = await action();
      if (closed) return;
      if (!dialog.isConnected || destination !== false) {
        close({ restoreFocus: false });
        if (destination?.isConnected) destination.focus?.({ preventScroll: true });
      }
    } catch (cause) {
      if (closed) return;
      if (!dialog.isConnected) { finish(false); return; }
      error.textContent = cause?.message || String(cause);
      error.hidden = false;
    } finally {
      pending = false;
      if (!closed) {
        dialog.removeAttribute('aria-busy');
        for (const control of navigation) control.disabled = false;
        if (button.isConnected) button.focus({ preventScroll: true });
      }
    }
  }

  search.addEventListener('input', updateSearch);
  dialog.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button || button.disabled || button.hidden) return;
    if (button.hasAttribute('data-linked-records-close')) close();
    else if (button.hasAttribute('data-linked-records-source')) void navigate(() => onSource(target.id), button);
    else if (button.hasAttribute('data-linked-records-refresh')) {
      const state = { ...readPreview(), focusRefresh:true };
      void navigate(() => onRefresh(state), button);
    }
    else if (button.hasAttribute('data-linked-records-add')) {
      const state = { ...readPreview(), focusAdd:true };
      void navigate(() => onAdd(state), button);
    }
    else if (button.hasAttribute('data-linked-records-open')) {
      const recordId = button.dataset.linkedRecordsOpen;
      const state = { ...readPreview(), recordId };
      void navigate(() => onRecord(recordId, target.id, state), button);
    } else if (button.hasAttribute('data-linked-records-remove')) {
      const row = button.closest('tr');
      void navigate(async () => {
        if (!await onRemove(button.dataset.linkedRecordsRemove) || closed) return false;
        const index = entries.findIndex(entry => entry.row === row);
        entries.splice(index, 1);
        navigation.splice(navigation.indexOf(button), 1);
        const open = row.querySelector('[data-linked-records-open]');
        if (open) navigation.splice(navigation.indexOf(open), 1);
        row.remove();
        updateSearch();
        search.focus({ preventScroll: true });
        return false;
      }, button);
    }
  });
  dialog.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.ctrlKey || event.metaKey) {
      const shortcut = event.key.toLowerCase();
      if (shortcut === 's' || shortcut === 'z') event.stopPropagation();
      if (shortcut === 's') event.preventDefault();
    }
    if (event.key === 'Tab' || event.key === 'Escape') event.stopPropagation();
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    close();
  });
  dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
  dialog.addEventListener('close', () => finish(true), { once: true });
  if (previewState) search.value = previewState.query;
  updateSearch();
  host.append(dialog);
  dialog.showModal();
  if (previewState) {
    const entry = entries.find(({ row }) => !row.hidden && row.dataset.linkedRecordsRow === previewState.recordId);
    const focus = (previewState.focusRefresh ? dialog.querySelector('[data-linked-records-refresh]')
      : previewState.focusAdd ? dialog.querySelector('[data-linked-records-add]') : entry?.row.querySelector('[data-linked-records-open]')) ?? search;
    scroller.scrollTo({ top: previewState.scrollTop, left: previewState.scrollLeft });
    focus.focus({ preventScroll: true });
  }
  return { dialog, close, readPreview };
}
