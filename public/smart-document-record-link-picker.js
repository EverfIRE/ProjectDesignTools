import { isAutomaticRecordLink, smartDateParts, SMART_DOCUMENT_LIMITS } from './core/smart-document.js';
import { resolveSmartRelationTarget } from './core/smart-document-relation-sources.js';
import { isSmartAttachmentList } from './core/smart-document-attachment.js';
import { formatSmartPerson, formatSmartValue, matchesSmartCondition, matchesSmartViewCondition, projectSmartRecordLinkFilter, projectSmartRecords, projectSmartTable, projectSmartUnscopedLinkCandidates, smartRecordComparator } from './core/smart-document-query.js';
import { parseSmartInput, smartReadOnlyTypes } from './smart-document-editor-state.js';
import { attachmentSummaryMarkup, choiceTags, clearRecordFormDefault, controlValue, esc, recordFormFields, recordLinkLabel, recordLinkLabels, recordLinkPresentations, recordLinkPreviewButton, smartFieldIcon } from './smart-document-render.js';
import { bindRecordLinkListSettings, recordLinkListSettingsMarkup } from './smart-document-record-link-list-settings.js';
import { detailFullscreenButton, setDetailFullscreen } from './smart-document-record-detail.js';
import { openSmartMenu } from './smart-document-toolbar.js';

export function recordLinkPicker(table, field, selectedIds = [], viewOptions = {}, sourceViewTitle = '', { matchingIds, scopedFields, tables = [table], existingLinks, formQuestion = false, cloudSource, sourceUrl } = {}) {
  const reciprocal = Boolean(field.recordLinkSettings?.reciprocalFieldId);
  const titleField = table.fields[0];
  const external = !!field.recordLinkSettings?.sourceResourceId;
  const labels = recordLinkLabels(table, external && '未命名记录');
  const staleIds = external && Array.isArray(selectedIds) ? [...new Set(selectedIds.filter(id => !labels.has(id)))] : [];
  const stale = new Set(staleIds);
  for (const id of stale) labels.set(id, '关联记录不可用');
  const selected = new Set(Array.isArray(selectedIds) ? selectedIds.filter(id => labels.has(id)) : []);
  const candidates = existingLinks ? table.records.filter(record => !existingLinks.has(record.id)) : table.records;
  const records = stale.size ? [...candidates, ...staleIds.map(id => ({ id, values: {} }))] : candidates;
  const multiple = field.recordLinkSettings?.multiple !== false;
  const rank = new Map((viewOptions.fieldOrder || []).map((id, index) => [id, index]));
  const byId = new Map(table.fields.map(item => [item.id, item]));
  const displayIds = field.recordLinkSettings?.displayFieldIds;
  const displayFields = displayIds === undefined
    ? scopedFields ?? [...table.fields].sort((left, right) => (rank.get(left.id) ?? rank.size) - (rank.get(right.id) ?? rank.size))
    : [...new Set(displayIds)].map(id => byId.get(id)).filter(Boolean);
  const columns = displayFields.filter(item => item.id !== titleField.id);
  const listFields = scopedFields && displayIds === undefined ? [titleField, ...columns] : table.fields;
  const fullTable = tables.find(item => item.id === table.id) ?? table;
  return recordSelectionMarkup(table, { sourceViewTitle, titleField, columns, listFields, records, labels, selected, stale, matchingIds, multiple, addOnly: Boolean(existingLinks), formQuestion, cloudSource, sourceUrl,
    exportDraft:reciprocal, presentations:recordLinkPresentations(fullTable, tables, columns) });
}

export function printRecordPicker(document, table, templateTitle) {
  const titleField = table.fields[0];
  const columns = table.fields.filter(field => field.id !== titleField.id && !['button', 'automation'].includes(field.type));
  const now = Date.now();
  const records = projectSmartRecords(document, table, now);
  return recordSelectionMarkup(table, { print:true, sourceViewTitle:templateTitle, titleField, columns,
    listFields:[titleField, ...columns], records,
    labels:recordLinkLabels({ ...table, records }, '未命名记录'),
    presentations:recordLinkPresentations(table, document, columns, now) });
}

function printableRecordValues(records, columns, presentations) {
  const namedColumns = columns.filter(column => column.type === 'contact' || presentations.has(column.id));
  if (!namedColumns.length) return records;
  return records.map(record => {
    const values = { ...record.values };
    for (const column of namedColumns) {
      const value = values[column.id], presentation = presentations.get(column.id);
      if (Array.isArray(value)) {
        values[column.id] = presentation ? value.map(id => recordLinkLabel(presentation, id)) : value.map(formatSmartPerson);
      }
    }
    return { ...record, values };
  });
}

function matchesRecordPickerCondition(value, rule, field) {
  const operand = field.type === 'date' && smartDateParts(rule.value);
  if (operand) {
    const dateKey = parts => parts && (operand.time ? parts.day + 'T' + (parts.time || '00:00:00') : parts.day);
    return matchesSmartCondition(dateKey(smartDateParts(value)), { ...rule, value:dateKey(operand) }, field);
  }
  return matchesSmartViewCondition(value, rule, field);
}

function recordSelectionMarkup(table, {
  print = false, sourceViewTitle, titleField, columns, listFields, records, labels, presentations,
  selected = new Set(), stale = new Set(), matchingIds, multiple = true, addOnly = false, formQuestion = false, cloudSource, sourceUrl, exportDraft = false,
}) {
  const heading = column => `<th scope="col" data-record-link-column="${esc(column.id)}"><span class="sd-field-icon" aria-hidden="true">${esc(smartFieldIcon(column))}</span>${esc(column.title)}</th>`;
  const rows = records.map(record => {
    const label = esc(labels.get(record.id));
    const outside = matchingIds && !matchingIds.has(record.id);
    const values = columns.map(column => {
      const value = record.values[column.id];
      const presentation = presentations.get(column.id);
      let formatted = esc(formatSmartValue(column, value));
      if (print && isSmartAttachmentList(value)) {
        const names = value.map(file => file.name).join('、');
        return `<td data-record-picker-search-value="${esc(names)}"><span class="sd-print-picker-attachments">${attachmentSummaryMarkup(value, 'thumbnail')}</span></td>`;
      }
      if (['select', 'multiSelect'].includes(column.type)) formatted = choiceTags(column, value);
      if (presentation && Array.isArray(value)) formatted = value.map(id => {
        const label = esc(recordLinkLabel(presentation, id));
        return `<span class="sd-tag sd-record-link-value" title="${label}">${label}</span>`;
      }).join(' ');
      return `<td>${formatted}</td>`;
    }).join('');
    const id = esc(record.id);
    const printRow = print ? ` data-print-record-row="${id}"` : '';
    const printInput = print ? ` name="printRecord" value="${id}"` : '';
    return `<tr data-record-link-row="${id}"${printRow}${outside || stale.has(record.id) ? ' data-record-link-outside-scope' : ''}><td><input type="checkbox" data-record-link-option="${id}"${printInput}${selected.has(record.id) ? ' checked' : ''} aria-label="选择 ${label}"></td><td>${label}${outside && !stale.has(record.id) ? ' <small class="sd-note">已关联 · 不符合当前条件</small>' : ''}</td>${values}</tr>`;
  }).join('');
  const grid = `<thead><tr><th scope="col"><input type="checkbox" data-record-link-all${print ? ' data-print-select-all' : ''} aria-label="选择当前显示的记录"${multiple ? '' : ' hidden'}></th>${heading(titleField)}${columns.map(heading).join('')}</tr></thead>
    <tbody>${rows}</tbody>`;
  const settings = recordLinkListSettingsMarkup(listFields);
  const searchLabel = print ? '搜索记录' : '搜索想要关联的记录';
  const sourceName = `<strong${cloudSource ? ' data-record-link-source-file' : ''}>${esc(cloudSource?.title ?? table.title)}</strong>${cloudSource ? ` / <span data-record-link-source-table>${esc(table.title)}</span>` : ''}${sourceViewTitle ? ` / <span data-record-link-source-view>${esc(sourceViewTitle)}</span>` : ''}`;
  const sourceHeading = sourceUrl
    ? `<a data-record-link-source-open href="${esc(sourceUrl)}" target="_blank" rel="noopener noreferrer">${sourceName}<span aria-hidden="true">↗</span></a>`
    : sourceName;
  const body = `<div class="sd-record-link-picker" data-record-link-picker data-record-link-multiple="${multiple}"${print ? ' data-print-record-picker' : ''}${addOnly ? ' data-record-link-add-only' : ''}>
    ${formQuestion ? '' : `<div class="sd-record-link-source${cloudSource ? ' sd-record-link-cloud-source' : ''}">
      <span>来自 <span data-record-link-source-heading>${sourceHeading}</span></span>
      ${cloudSource ? `<span>最近更新：<time data-record-link-read-at datetime="${esc(cloudSource.readAt)}">${esc(cloudSource.readLabel)}</time></span><button type="button" data-record-link-refresh>刷新</button>` : ''}
    </div>`}
    <div class="sd-record-link-controls">${settings.buttons}
      <input type="search" data-record-link-search${print ? ' data-print-record-search' : ''} aria-label="${searchLabel}" placeholder="${searchLabel}" autocomplete="off" autofocus>
      ${addOnly || formQuestion ? '' : `<label class="sd-check"><input type="checkbox" data-record-link-selected-only${print ? ' data-print-selected-only' : ''}>只看已选记录</label>`}
    </div>
    ${settings.panels}
    <input type="hidden" data-record-link-order name="recordLinkIds" value="${esc(JSON.stringify([...selected]))}">
    <div class="sd-record-link-records"${print ? ' data-print-record-list' : ''}>
      <table class="sd-record-link-table">${grid}</table>
      <p data-record-link-empty role="status" hidden></p>
    </div>
    ${print ? '<output data-print-selected-count aria-live="polite"></output>' : ''}
    <p class="sd-error" data-record-link-status role="status"></p>
  </div>`;
  return { title: print ? '选择打印记录' : '选择记录进行关联', body, submit: print ? '预览' : '确定',
    exportDraft, list: {
      grid, sourceHeading, fields:listFields, records:print ? printableRecordValues(records, columns, presentations) : records, selectedIds:[...selected],
    } };
}

export function filteredRecordLinkPicker(document, tableId, field, ids, owner, options = {}, selection = {}) {
  const { source, records, matchingIds, targetDocument = document } = projectSmartRecordLinkFilter(document, tableId, field, owner);
  const retained = new Set(ids);
  const candidates = records.filter(record => matchingIds.has(record.id) || retained.has(record.id));
  return recordLinkPicker({ ...source, records: candidates }, field, ids, options, '符合条件的记录', { ...selection, matchingIds, tables: targetDocument.tables });
}

export function projectRecordLinkSourceView({ document, table }, viewId, viewerContactId) {
  if (!viewId) return;
  if (!table.views.some(view => view.id === viewId)) throw Error('指定的来源视图已不存在，请重新设置关联');
  return projectSmartTable(document, { tableId: table.id, viewId, options: { groups: [] }, viewerContactId });
}

export function scopedRecordLinkPicker({ document, table }, field, ids, options, scoped, selection = {}) {
  if (!scoped) {
    const records = field.recordLinkSettings?.reciprocalFieldId
      ? projectSmartRecords(document, table)
      : projectSmartUnscopedLinkCandidates(document, table);
    return recordLinkPicker({ ...table, records }, field, ids, options, '', { ...selection, tables: document.tables });
  }
  const visible = new Set(scoped.records.map(record => record.id));
  const retained = new Set(ids.filter(id => !visible.has(id)));
  const outside = retained.size ? projectSmartRecords(document, table).filter(record => retained.has(record.id)) : [];
  return recordLinkPicker({ ...scoped.table, records: [...scoped.records, ...outside] }, field, ids, options, scoped.view.title,
    { ...selection, tables: document.tables, scopedFields: scoped.fields, matchingIds: visible });
}

export function assertRecordLinkFilterChoices(matchingIds, before, after) {
  const retained = new Set(before);
  if (after.some(id => !retained.has(id) && !matchingIds.has(id))) {
    throw Error('部分新选记录已不符合关联条件，请重新打开选择器');
  }
}

export function readSmartRecordLinkPicker(form) {
  return JSON.parse(form.querySelector('[data-record-link-order]')?.value || '[]');
}

function primaryLabelRecords(document, table) {
  const primary = table.fields[0];
  if (!smartReadOnlyTypes.has(primary.type) && !isAutomaticRecordLink(primary)) return table.records;
  return projectSmartRecords(document, table);
}

function draftLinkLabels(document, table) {
  return recordLinkLabels({ ...table, records: primaryLabelRecords(document, table) });
}

function draftLinkChips(field, ids, labels, tableId) {
  const chips = ids.map(id => {
    const label = esc(recordLinkLabel({ labels, resourceId: field.recordLinkSettings?.sourceResourceId }, id));
    return `<span class="sd-link-chip"><span class="sd-tag sd-option-0" title="${label}">${label}</span><button type="button" data-record-create-link-remove="${esc(id)}" aria-label="移除关联 ${label}" data-write>×</button></span>`;
  }).join('');
  const label = esc(`选择${field.title}的关联记录`);
  return `${chips}<button type="button" class="sd-link-picker-trigger" data-record-create-link-pick aria-label="${label}" title="${label}" data-write>${chips ? '＋' : '关联记录'}</button>${recordLinkPreviewButton(field, ids, { tableId }, { labels })}`;
}

function draftLinkIds(value) {
  return Array.isArray(value) ? value : (value ?? '').split(/[,，\n]/).map(id => id.trim()).filter(Boolean);
}

function openDraftLinkPicker(dialog, trigger, definition, confirm) {
  const picker = dialog.ownerDocument.createElement('dialog');
  picker.className = 'sd-panel sd-panel-wide sd-record-link-create-dialog';
  picker.dataset.recordCreateLinkDialog = '';
  picker.setAttribute('aria-label', definition.title);
  picker.innerHTML = `<header><h3>${esc(definition.title)}</h3><button type="button" data-record-create-link-cancel aria-label="取消选择">×</button></header>
    <form><div class="sd-panel-body">${definition.body}</div><p class="sd-panel-error sd-error" role="alert"></p>
    <footer><button type="button" data-record-create-link-cancel>取消</button><button type="submit" class="sd-primary" data-write>确定</button></footer></form>`;
  const form = picker.querySelector('form');
  bindSmartRecordLinkPicker(form, definition);
  const close = (focus = trigger) => {
    picker.close();
    picker.remove();
    if (focus.isConnected) focus.focus();
  };
  picker.querySelectorAll('[data-record-create-link-cancel]').forEach(cancel => cancel.addEventListener('click', () => close()));
  picker.addEventListener('keydown', event => {
    if (event.key === 'Tab' || event.key === 'Escape') event.stopPropagation();
    if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
    // Chromium can otherwise dismiss both open dialogs with one Escape.
    event.preventDefault();
    close();
  });
  picker.addEventListener('cancel', event => {
    event.preventDefault();
    close();
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    try {
      close(confirm(readSmartRecordLinkPicker(form)));
    } catch (cause) { form.querySelector('[role=alert]').textContent = cause.message; }
  });
  dialog.after(picker);
  picker.showModal();
}

export function bindSmartRecordLinkCreation(form, { table, sourceView, getDocument, actorContact, readViewerContactId, canEdit, create, refresh, dismissInputs, dismissPicker, draftFilterOwner, manageField }) {
  const trigger = form.querySelector('[data-record-link-add-record]');
  trigger?.addEventListener('click', () => {
    if (!canEdit()) return;
    let source = table();
    const pickerPanel = form.parentElement;
    const dialog = form.ownerDocument.createElement('dialog');
    dialog.className = 'sd-panel sd-panel-wide sd-record-link-create-dialog';
    dialog.dataset.recordLinkCreateDialog = '';
    dialog.dataset.recordCreateTable = source.id;
    dialog.setAttribute('aria-label', '添加记录');
    dialog.innerHTML = `<header><h3>添加记录 <small>来自 ${esc(source.title)}</small></h3>${detailFullscreenButton()}<button type="button" data-record-create-cancel aria-label="取消添加记录">×</button></header>
      <form><div class="sd-panel-body"><div class="sd-record-link-create-tab">详情</div><div data-record-create-fields>
      <div data-record-create-visible></div><details data-record-create-hidden hidden><summary></summary><div data-record-create-hidden-fields></div></details></div>
      ${manageField ? '<button type="button" data-record-create-add-field data-write>＋ 添加字段</button>' : ''}</div>
      <p class="sd-panel-error sd-error" role="alert"></p><footer><label class="sd-check"><input type="checkbox" name="continueAdding">提交后继续添加</label>
      <button type="button" data-record-create-cancel>取消</button><button type="submit" class="sd-primary" data-write>确定</button></footer></form>`;
    const inputForm = dialog.querySelector('form');
    const error = dialog.querySelector('[role=alert]');
    const fieldList = dialog.querySelector('[data-record-create-fields]');
    const visibleFields = fieldList.querySelector('[data-record-create-visible]');
    const hiddenGroup = fieldList.querySelector('[data-record-create-hidden]');
    const hiddenFields = hiddenGroup.querySelector('[data-record-create-hidden-fields]');
    let dismissFieldMenu;
    let pickerDismissed = false;
    function syncFields(reset = false) {
      const focusFieldId = dialog.ownerDocument.activeElement?.dataset.recordCreateFieldMenu;
      const previous = new Map(source.fields.map(field => [field.id, field]));
      const previousRows = new Map([...fieldList.querySelectorAll('[data-record-create-column]')].map(row => [row.dataset.recordCreateColumn, row]));
      const document = getDocument();
      source = table();
      const hidden = new Set(sourceView?.(source)?.options.hiddenFieldIds);
      const labelsByTable = new Map();
      const actor = actorContact?.();
      for (const field of source.fields) {
        const oldRow = previousRows.get(field.id);
        const oldField = previous.get(field.id);
        const destination = hidden.has(field.id) ? hiddenFields : visibleFields;
        let row = oldRow;
        if (reset || !oldRow || JSON.stringify(oldField) !== JSON.stringify(field)) {
          const oldInput = !reset && oldField?.type === field.type && oldRow?.querySelector(
            '[data-record-create-field]:not([data-form-use-record-date], [data-form-use-record-creator])');
          let formValues, invalidText;
          if (oldInput && JSON.stringify(oldField.recordLinkSettings) === JSON.stringify(field.recordLinkSettings)) {
            try { formValues = { [field.id]:parseSmartInput(field, controlValue(oldInput)) }; }
            catch { if (oldInput.matches('input[type=text], textarea')) invalidText = oldInput.value; }
          }
          const markup = recordFormFields([field], {
            fieldAttribute:'data-record-create-field', actorContact:actor, formValues,
            renderRecordLink(link, value, attrs) {
              const target = resolveSmartRelationTarget(document, link, source.id);
              const key = JSON.stringify([target?.resourceId, target?.table.id]);
              if (!labelsByTable.has(key)) labelsByTable.set(key, target ? draftLinkLabels(target.document, target.table) : new Map());
              const ids = draftLinkIds(value);
              return `<input type="hidden" ${attrs} value="${esc(ids.join(', '))}"><span class="sd-link-cell" data-record-create-link="${esc(link.id)}">${draftLinkChips(link, ids, labelsByTable.get(key), source.id)}</span>`;
            },
          });
          if (!markup) continue;
          row = dialog.ownerDocument.createElement('div');
          row.className = 'sd-record-create-column';
          row.dataset.recordCreateColumn = field.id;
          row.innerHTML = markup + (manageField
            ? `<button type="button" data-record-create-field-menu="${esc(field.id)}" aria-label="字段操作：${esc(field.title)}" aria-haspopup="menu" aria-expanded="false" data-write>⌄</button>` : '');
          const newInput = row.querySelector('[data-record-create-field]');
          if (invalidText !== undefined && newInput?.matches('input[type=text], textarea')) newInput.value = invalidText;
          oldRow?.remove();
        }
        destination.append(row);
        previousRows.delete(field.id);
      }
      for (const row of previousRows.values()) row.remove();
      hiddenGroup.hidden = !hiddenFields.childElementCount;
      if (hiddenGroup.hidden) hiddenGroup.open = false;
      const summary = hiddenGroup.querySelector('summary');
      summary.textContent = `隐藏字段（${hiddenFields.childElementCount}）`;
      if (focusFieldId) {
        const next = [...fieldList.querySelectorAll('[data-record-create-field-menu]')].find(button => button.dataset.recordCreateFieldMenu === focusFieldId);
        (next && hiddenFields.contains(next) && !hiddenGroup.open ? summary
          : next ?? dialog.querySelector('[data-record-create-add-field]'))?.focus({ preventScroll:true });
      }
    }
    function applyFieldAction(action, fieldId) {
      if (!canEdit()) return;
      try {
        manageField(action, fieldId, dialog, () => {
          syncFields();
          refresh();
        });
      } catch (cause) { error.textContent = cause.message; }
    }
    dialog.querySelector('[data-action=detail-fullscreen]').addEventListener('click', event => {
      event.stopPropagation();
      setDetailFullscreen(dialog, !dialog.hasAttribute('data-detail-fullscreen'));
    });
    dialog.querySelector('[data-record-create-add-field]')?.addEventListener('click', () => applyFieldAction('add'));
    fieldList.addEventListener('click', event => {
      const anchor = event.target.closest('[data-record-create-field-menu]');
      if (!anchor || !canEdit()) return;
      dismissFieldMenu?.();
      const fieldId = anchor.dataset.recordCreateFieldMenu;
      const hidden = hiddenFields.contains(anchor);
      dismissFieldMenu = openSmartMenu(dialog, anchor, '来源字段操作', [
        { value:'settings', label:'字段设置' },
        { value:'rename', label:'重命名' },
        { value:'duplicate', label:'复制字段并插入' },
        { value:'visibility', label:hidden ? '显示字段' : '隐藏字段' },
        { value:'remove', label:'删除字段' },
      ], action => applyFieldAction(action, fieldId));
    });
    const focusFirst = () => visibleFields.querySelector('input:not([type=hidden]), textarea, select, button:not([data-record-create-field-menu])')?.focus();
    dialog.addEventListener('close', () => {
      dismissFieldMenu?.();
      dismissInputs();
      dialog.remove();
      if (pickerDismissed) dismissPicker();
      else trigger.focus();
    }, { once: true });
    const confirmExit = () => {
      pickerDismissed = true;
      pickerPanel.setAttribute('data-record-link-picker-dismissed', '');
      const confirmation = dialog.ownerDocument.createElement('dialog');
      confirmation.className = 'sd-panel sd-record-create-exit';
      confirmation.setAttribute('role', 'alertdialog');
      confirmation.setAttribute('aria-label', '退出编辑');
      confirmation.innerHTML = `<header><h3>退出编辑</h3></header><form method="dialog">
        <div class="sd-panel-body">退出后，本次输入将丢失。确定退出吗？</div>
        <footer><button value="keep" autofocus>继续编辑</button><button value="exit" class="sd-primary">退出</button></footer></form>`;
      confirmation.addEventListener('keydown', event => event.stopPropagation());
      confirmation.querySelector('form').addEventListener('submit', event => event.stopPropagation());
      confirmation.addEventListener('close', () => {
        confirmation.remove();
        if (confirmation.returnValue === 'exit') dialog.close();
      }, { once:true });
      pickerPanel.after(confirmation);
      confirmation.showModal();
    };
    dialog.addEventListener('keydown', event => {
      if (event.key === 'Escape' || event.key === 'Tab') event.stopPropagation();
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
      event.preventDefault();
      if (!event.repeat) confirmExit();
    });
    dialog.addEventListener('cancel', event => {
      event.preventDefault();
      confirmExit();
    });
    dialog.querySelectorAll('[data-record-create-cancel]').forEach(button => button.addEventListener('click', () => dialog.close()));
    inputForm.addEventListener('input', event => {
      const input = event.target;
      if (input.matches('[data-record-create-field]')) clearRecordFormDefault(input);
      error.textContent = '';
    });
    inputForm.addEventListener('click', event => {
      const button = event.target.closest('[data-record-create-link-pick], [data-record-create-link-remove]');
      if (!button || !canEdit()) return;
      const control = button.closest('[data-record-create-link]');
      const id = control.dataset.recordCreateLink;
      const input = control.previousElementSibling;
      const field = source.fields.find(field => field.id === id);
      const checkField = () => {
        const document = getDocument();
        const latest = document.tables.find(table => table.id === source.id)?.fields.find(field => field.id === id);
        if (!canEdit() || !input.isConnected || latest?.type !== 'recordLink' || isAutomaticRecordLink(latest)
            || JSON.stringify(latest.recordLinkSettings) !== JSON.stringify(field.recordLinkSettings)) {
          throw Error('关联来源或编辑权限已改变，请重新打开表单');
        }
        return { document, target: resolveSmartRelationTarget(document, latest, source.id) };
      };
      const update = ids => {
        const { target } = checkField();
        const labels = target ? draftLinkLabels(target.document, target.table) : new Map();
        const selected = new Set(draftLinkIds(input.value));
        if (ids.some(id => !selected.has(id) && !labels.has(id))) throw Error('所选记录已改变，请重新打开选择器');
        input.value = ids.join(', ');
        control.innerHTML = draftLinkChips(field, ids, labels, source.id);
        error.textContent = '';
        return control.querySelector('[data-record-create-link-pick]');
      };
      try {
        const ids = draftLinkIds(input.value);
        if (button.hasAttribute('data-record-create-link-remove')) {
          update(ids.filter(id => id !== button.dataset.recordCreateLinkRemove)).focus();
          return;
        }
        const { document, target: destination } = checkField();
        if (!destination) throw Error('关联来源已改变，请重新打开表单');
        if (field.recordLinkSettings?.filter) {
          const ownerValues = () => draftFilterOwner(inputForm, source, field);
          const definition = filteredRecordLinkPicker(document, source.id, field, ids, ownerValues());
          dismissInputs();
          openDraftLinkPicker(dialog, button, definition, next => {
            const latest = checkField();
            const { matchingIds } = projectSmartRecordLinkFilter(latest.document, source.id, field, ownerValues());
            assertRecordLinkFilterChoices(matchingIds, ids, next);
            return update(next);
          });
          return;
        }
        const sourceViewId = field.recordLinkSettings?.viewId;
        const projectSourceView = scope => projectRecordLinkSourceView(scope, sourceViewId, readViewerContactId?.());
        const projection = projectSourceView(destination);
        const definition = scopedRecordLinkPicker(destination, field, ids, projection?.view.options, projection);
        dismissInputs();
        openDraftLinkPicker(dialog, button, definition, next => {
          if (destination.resourceId || sourceViewId) {
            const { target: latest } = checkField();
            if (!latest) throw Error('关联来源已改变，请重新打开表单');
            const records = projectSourceView(latest)?.records ?? latest.table.records;
            assertRecordLinkFilterChoices(new Set(records.map(item => item.id)), ids, next);
          }
          return update(next);
        });
      } catch (cause) { error.textContent = cause.message; }
    });
    inputForm.addEventListener('submit', event => {
      event.preventDefault();
      try {
        if (!canEdit()) throw Error('当前无法添加记录');
        const id = create(inputForm);
        refresh(id);
        if (inputForm.elements.continueAdding.checked) {
          dismissInputs();
          syncFields(true);
          error.textContent = '';
          focusFirst();
        } else dialog.close();
      } catch (cause) { error.textContent = cause.message; }
    });
    syncFields();
    pickerPanel.append(dialog);
    dialog.showModal();
    focusFirst();
  });
}

export function bindSmartRecordLinkPicker(form, definition, { selectionLimit = SMART_DOCUMENT_LIMITS.options } = {}) {
  const picker = form.querySelector('[data-record-link-picker]');
  if (!picker) return;
  const search = picker.querySelector('[data-record-link-search]');
  const selectedOnly = picker.querySelector('[data-record-link-selected-only]');
  const order = picker.querySelector('[data-record-link-order]');
  const empty = picker.querySelector('[data-record-link-empty]');
  const status = picker.querySelector('[data-record-link-status]');
  const grid = picker.querySelector('.sd-record-link-table');
  const printCount = picker.querySelector('[data-print-selected-count]');
  let fields = definition.list.fields;
  let records = definition.list.records;
  let fieldsById = new Map(fields.map(field => [field.id, field]));
  let all, options, ordered, visible = [], filteredIds, sortKey;
  let selected = new Set(readSmartRecordLinkPicker(form));
  const multiple = picker.dataset.recordLinkMultiple !== 'false';
  const addOnly = picker.hasAttribute('data-record-link-add-only');

  function refreshRows() {
    all = grid.querySelector('[data-record-link-all]');
    const byId = new Map(records.map(record => [record.id, record]));
    options = [...grid.querySelectorAll('[data-record-link-option]')].map(control => {
      const row = control.closest('[data-record-link-row]');
      const id = control.dataset.recordLinkOption;
      const text = [...row.cells].slice(1).map((cell, index) => {
        const value = cell.dataset.recordPickerSearchValue ?? (index === 0 ? cell.firstChild?.textContent : cell.textContent);
        return (value ?? '').toLocaleLowerCase('zh-CN');
      }).filter(Boolean);
      return { row, control, id, record: byId.get(id), text, outside: row.hasAttribute('data-record-link-outside-scope') };
    });
    ordered = options;
    sortKey = '[]';
  }

  function paint() {
    const query = search.value.trim().toLocaleLowerCase('zh-CN');
    visible = ordered.filter(option => {
      const checked = selected.has(option.id);
      option.control.checked = checked;
      if (option.outside) option.control.disabled = !checked;
      option.row.hidden = ((selectedOnly?.checked || option.outside) && !checked)
        || (filteredIds && !filteredIds.has(option.id)) || (!!query && !option.text.some(cell => cell.includes(query)));
      return !option.row.hidden;
    });
    const selectable = visible.filter(option => !option.outside);
    const selectedCount = selectable.filter(option => selected.has(option.id)).length;
    all.checked = selectedCount > 0 && selectedCount === selectable.length;
    all.indeterminate = selectedCount > 0 && !all.checked;
    all.setAttribute('aria-disabled', String(!selectable.length));
    empty.hidden = !!visible.length;
    empty.textContent = query || filteredIds ? '没有匹配的记录' : selectedOnly?.checked ? '没有已选记录'
      : addOnly ? '暂无记录可选择' : '暂无记录';
    if (addOnly) all.disabled = !selectable.length;
    if (printCount) {
      all.disabled = !selectable.length;
      order.value = JSON.stringify(ordered.filter(option => selected.has(option.id)).map(option => option.id));
      printCount.value = `已选 ${selected.size} 条`;
    }
  }

  function applySettings({ filters, filterMode, sorts }) {
    const matches = (option, rule) => matchesRecordPickerCondition(option.record.values[rule.fieldId], rule, fieldsById.get(rule.fieldId));
    filteredIds = filters.length ? new Set(options.filter(option => filterMode === 'or'
      ? filters.some(rule => matches(option, rule)) : filters.every(rule => matches(option, rule))).map(option => option.id)) : null;
    const nextSortKey = JSON.stringify(sorts);
    if (nextSortKey !== sortKey) {
      const compare = smartRecordComparator(fieldsById, sorts);
      ordered = sorts.length ? [...options].sort((left, right) => compare(left.record, right.record)) : options;
      grid.tBodies[0].append(...ordered.map(option => option.row));
      sortKey = nextSortKey;
    }
    paint();
  }

  picker.addEventListener('input', event => {
    const { target } = event;
    const id = target.dataset.recordLinkOption;
    if (target !== search && target !== selectedOnly && target !== all && !id) return;
    status.textContent = '';
    status.classList.add('sd-error');
    if (target === search || target === selectedOnly) { paint(); return; }
    const outside = id && target.closest('[data-record-link-outside-scope]');
    if (outside && !selected.has(id)) { paint(); return; }
    if (target === all && !multiple) return;
    const restoreFocus = !!id && picker.ownerDocument.activeElement === target;
    if (id && target.checked && !multiple) selected.clear();
    const ids = target === all ? visible.filter(option => !option.outside).map(option => option.id) : id ? [id] : [];
    for (const id of ids) {
      if (!target.checked) selected.delete(id);
      else if (printCount || selected.size < selectionLimit) selected.add(id);
      else if (!selected.has(id)) status.textContent = addOnly ? `还可添加 ${selectionLimit} 条关联记录` : `最多选择 ${selectionLimit} 条关联记录`;
    }
    order.value = JSON.stringify([...selected]);
    paint();
    if (restoreFocus && !selected.has(id)) {
      if (outside) search.focus();
      else if (selectedOnly?.checked) selectedOnly.focus();
    }
  });
  search.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing) event.preventDefault();
  });
  refreshRows();
  const settings = bindRecordLinkListSettings(picker, fields, applySettings, { getRecords: () => records });
  return {
    refresh(next, { allowFieldChanges = false } = {}) {
      const nextFields = next.list.fields;
      const changedFields = JSON.stringify(fields) !== JSON.stringify(nextFields);
      if (changedFields && !allowFieldChanges) return false;
      fields = nextFields;
      records = next.list.records;
      fieldsById = new Map(fields.map(field => [field.id, field]));
      selected = new Set(next.list.selectedIds);
      order.value = JSON.stringify([...selected]);
      grid.innerHTML = next.list.grid;
      const sourceHeading = picker.querySelector('[data-record-link-source-heading]');
      if (sourceHeading && sourceHeading.innerHTML !== next.list.sourceHeading) sourceHeading.innerHTML = next.list.sourceHeading;
      refreshRows();
      if (changedFields) settings.updateFields?.(fields);
      applySettings(settings.read());
      return true;
    },
  };
}
