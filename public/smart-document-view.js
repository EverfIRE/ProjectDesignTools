import { bindDetailTools, viewSymbol } from './smart-document-ui.js';
import { bindTaskFlow } from './smart-document-flow.js';
import { bindSmartPresence } from './smart-document-presence.js';
import { normalizeSmartDocument } from './core/smart-document.js';
import { projectSmartLinkedRecords, projectSmartTable, formatSmartValue, isSmartPersonMetadataField } from './core/smart-document-query.js';
import { renderSmartBody, esc, fieldOption, recordLinkPresentations, recordLinkMarkup, recordLinkPreviewButton, findRecordLinkLabel, parentRecordMarkup, displayValue, richTextCellMarkup, attachmentDetailMarkup, loadSmartActorAvatars, automationStatusMarkup, bindSmartAutomationStatusTooltips, formulaErrorMarkup, smartButtonMarkup } from './smart-document-render.js';
import { bindSmartRichTextControls } from './smart-document-rich-text-controls.js';
import { bindSmartAttachmentControls } from './smart-document-attachment-controls.js';
import { bindSmartSignatureControls } from './smart-document-signature-controls.js';
import { isSmartAttachmentList } from './core/smart-document-attachment.js';
import { observeSmartGridFreeze } from './smart-document-grid-freeze.js';
import { detailChildrenMarkup, detailFullscreenButton, detailSourceMarkup, linkedRecordDetailTitle, linkedRecordSourceViewId, setDetailFullscreen, handleDetailFullscreenKey } from './smart-document-record-detail.js';
import { isSmartLookupField } from './core/smart-document-lookup.js';
import { smartAutomationUnavailableFields } from './core/smart-document-automation-events.js';
import { bindSmartPersonFilters, smartPersonFilterInputAttrs } from './smart-document-person-filter.js';
import { readSmartViewConditionOperand, smartFormulaDateOperandAttrs, smartViewFilterOperandMarkup, smartViewFilterOperators, syncSmartViewFilterOperand } from './smart-document-condition-input.js';
import { bindSmartDateValueFilters } from './smart-document-date-values.js';
import { observeSmartGridLinkTags, openSmartLinkedRecords } from './smart-document-linked-records.js';
import { copySmartRelationSources, setSmartRelationSources } from './core/smart-document-relation-sources.js';
import { setSmartPersonInfo } from './core/smart-document-person-info-runtime.js';
import { createSmartPersonInfoLoader } from './smart-document-person-info-reader.js';
import { smartButtonEnabled } from './core/smart-document-button.js';

export function renderSmartDocument(input, { blockId = '', tableId, viewId, editable = false, initialRecordId, runtimeOnly = false, pageLinks } = {}) {
  try {
    const document = copySmartRelationSources(input, normalizeSmartDocument(input)), table = document.tables.find(t => t.id === (tableId || document.activeTableId)) || document.tables[0], view = table.views.find(v => v.id === viewId) || table.views[0];
    const data = runtimeOnly ? '' : `<script type="application/json" class="sd-document-data">${JSON.stringify(document)
      .replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')}</script>`;
    return `<section class="sd-reader" data-smart-document data-smart-document-view data-smart-block-id="${esc(blockId)}" data-block-id="${esc(blockId)}" data-table-id="${esc(table.id)}" data-view-id="${esc(view.id)}"${initialRecordId ? ` data-initial-record-id="${esc(initialRecordId)}"` : ''}>${data}<header class="sd-reader-toolbar"><strong>智能表格</strong><select data-reader-table aria-label="数据表">${document.tables.map(t => `<option value="${esc(t.id)}"${t.id === table.id ? ' selected' : ''}>${esc(t.title)}</option>`).join('')}</select><select data-reader-view aria-label="视图">${table.views.map(v => `<option value="${esc(v.id)}"${v.id === view.id ? ' selected' : ''}>${esc(v.title)}</option>`).join('')}</select>${editable ? '<button type="button" data-reader-edit>打开编辑</button>' : ''}<button type="button" data-reader-filter>筛选 / 排序</button><input type="search" data-reader-search aria-label="查找记录" placeholder="查找">${runtimeOnly ? '' : '<button type="button" data-reader-export>导出 JSON</button>'}</header><div data-reader-config hidden></div><div class="sd-reader-body">${renderSmartBody(document, { tableId: table.id, viewId: view.id, editable: false, preview: true, pageLinks }).html}</div><footer class="sd-reader-footer"><span data-reader-count></span><span data-reader-status role="status"></span></footer><div data-reader-detail></div></section>`;
  } catch (error) { return `<div class="sd-invalid" role="alert">智能表格无法显示：${esc(error.message)}</div>`; }
}

export function mountSmartDocumentViews(root, {
  onEdit, presenceContext, loadActorAvatars = true, resolveRelationSource, resolveWpsRelationSource, personInfoReader, readPersonInfo,
  readPersonInfoDocument, resolvePersonInfoRelationSource = resolveRelationSource,
  hasSavedWpsRelations, authorizeWpsRelations, readRuntimeDocument, readViewerContactId, wpsCloudFiles, workbookPreview, documentPreview,
  relationSourceUrl, documentSource, initialSelection, backFromInitialRecord,
  readPrintDocument, readPrintActorName, pageLinks, getPageLinks,
} = {}) {
  const cleanups = [], documentSources = [], refreshViews = [], refreshAttachmentAccess = [];
  let personInfoLoader, reader, released = false;
  const viewerContactId = () => released ? undefined : readViewerContactId?.();
  const currentPageLinks = () => typeof getPageLinks === 'function' ? (getPageLinks() ?? []) : (pageLinks ?? []);
  let lastViewerContactId = viewerContactId();
  const hasPersonInfo = Boolean(personInfoReader || readPersonInfo);
  const personValue = (id, part) => released ? undefined : readPersonInfo ? readPersonInfo(id, part) : personInfoLoader?.value(id, part);
  function attachRuntime(document) {
    if (hasPersonInfo) setSmartPersonInfo(document, personValue);
    return setSmartRelationSources(document, resolveRelationSource, resolveWpsRelationSource);
  }
  function repaintPersonInfo() {
    for (const refresh of refreshViews) refresh();
  }
  function refreshPersonInfo() {
    if (released || !hasPersonInfo || !documentSources.length) return;
    const nextReader = typeof personInfoReader === 'function' ? personInfoReader() : personInfoReader;
    if (!readPersonInfo && nextReader !== reader) {
      personInfoLoader?.destroy();
      reader = nextReader;
      personInfoLoader = createSmartPersonInfoLoader({ reader,
        getDocument: () => ({ tables: documentSources.flatMap(read => read()?.tables ?? []) }),
        resolveRelationSource: resolvePersonInfoRelationSource,
        onChange: repaintPersonInfo,
      });
      repaintPersonInfo();
    } else if (readPersonInfo || reader && !reader.isCurrent()) repaintPersonInfo();
    return personInfoLoader?.refresh();
  }
  const hosts = [...(root.matches?.('[data-smart-document-view]') ? [root] : []), ...root.querySelectorAll('[data-smart-document-view]')];
  for (const host of hosts) {
    if (host.dataset.sdMounted) continue;
    host.dataset.sdMounted = 'true';
    let document, runtimeDocument;
    try {
      runtimeDocument = readRuntimeDocument?.();
      const input = readRuntimeDocument ? runtimeDocument : JSON.parse(host.querySelector('.sd-document-data').textContent);
      if (!input) throw Error('关联来源不可用');
      document = attachRuntime(normalizeSmartDocument(input));
    }
    catch { delete host.dataset.sdMounted; continue; }
    documentSources.push(() => readPersonInfoDocument ? readPersonInfoDocument(host.dataset.smartBlockId) : document);
    let tableId = host.dataset.tableId, viewId = host.dataset.viewId, search = '', local = {}, month = '', ganttStart = '', disposed = false, opening = false;
    // Reading pages pass their current permission when mounting interactive blocks.
    // The static article renderer cannot know that session state.
    if (typeof onEdit === 'function' && !host.querySelector('[data-reader-edit]')) {
      const edit = host.ownerDocument.createElement('button'); edit.type = 'button'; edit.dataset.readerEdit = ''; edit.textContent = '打开编辑';
      host.querySelector('.sd-reader-toolbar').insertBefore(edit, host.querySelector('[data-reader-filter]'));
    } else if (typeof onEdit !== 'function') host.querySelector('[data-reader-edit]')?.remove();
    let authorizeButton;
    if (authorizeWpsRelations) {
      authorizeButton = host.ownerDocument.createElement('button');
      authorizeButton.type = 'button';
      authorizeButton.dataset.readerWpsRelationAccess = '';
      authorizeButton.textContent = '授权 WPS 关联来源';
      host.querySelector('.sd-reader-toolbar').append(authorizeButton);
    }
    const collapsed = new Set(), collapsedParents = new Map(), fieldGroupOverrides = new Map();
    const body = host.querySelector('.sd-reader-body'), config = host.querySelector('[data-reader-config]');
    const detailHost = host.querySelector('[data-reader-detail]');
    const detailDialog = host.ownerDocument.createElement('dialog');
    detailDialog.className = 'sd-reader-record';
    detailDialog.dataset.resourceLibraryDisabled = '';
    detailDialog.setAttribute('aria-label', '关联记录详情');
    const activeDetail = () => (detailDialog.open ? detailDialog : detailHost).firstElementChild;
    let detailOrigin, detailDocument, detailContext, linkedRecords, reopenLinkedRecords, sourcePreview, unmountSourcePreview, readPreviewDocument;
    let printPreview;
    function printingAvailable() {
      try { return Boolean(readPrintDocument?.(host.dataset.smartBlockId)); }
      catch { return false; }
    }
    async function printRecord(trigger, detail) {
      const { recordId, buttonFieldId } = trigger.dataset;
      if (!readPrintDocument || detail && (detailContext?.source || !detailContext?.inCurrentDocument)) return;
      const printTableId = detail ? detailContext.detailTable.id : tableId;
      const initialDetail = detailContext;
      let templateId;
      const readSaved = () => {
        if (disposed || !host.isConnected) throw Error('当前页面已改变');
        const saved = readPrintDocument(host.dataset.smartBlockId);
        const table = saved?.tables.find(item => item.id === printTableId);
        const settings = table?.fields.find(item => item.id === buttonFieldId && item.type === 'button')?.buttonSettings;
        if (!smartButtonEnabled(settings) || settings.action.type !== 'printRecord'
          || templateId && settings.action.templateId !== templateId
          || !table.records.some(record => record.id === recordId)) throw Error('打印按钮配置或记录已改变');
        templateId = settings.action.templateId;
        return saved;
      };
      readSaved();
      const { openSmartReaderPrintPreview } = await import('./smart-document-print-preview.js');
      if (disposed || !trigger.isConnected || (detail ? detailContext !== initialDetail : tableId !== printTableId)) return;
      const readDocument = () => setSmartRelationSources(normalizeSmartDocument(readSaved()),
        resolvePersonInfoRelationSource ?? resolveRelationSource, resolveWpsRelationSource);
      printPreview?.close();
      const close = openSmartReaderPrintPreview(host, trigger, readDocument, {
        tableId:printTableId, templateId, recordIds:[recordId], actorName:readPrintActorName?.(),
      }, () => { printPreview = undefined; });
      printPreview = { close, readSaved };
    }
    const parentBranches = () => {
      if (!collapsedParents.has(tableId)) collapsedParents.set(tableId, new Set());
      return collapsedParents.get(tableId);
    };
    const detachRichText = bindSmartRichTextControls(host, { onError(error) { host.querySelector('[data-reader-status]').textContent = error.message; } });
    cleanups.push(bindSmartAutomationStatusTooltips(host));
    const attachments = bindSmartAttachmentControls(host, { wpsCloudFiles, workbookPreview, documentPreview, onError(error) { host.querySelector('[data-reader-status]').textContent = error.message; } });
    const signatures = bindSmartSignatureControls(host, { onError(error) { host.querySelector('[data-reader-status]').textContent = error.message; } });
    const get = () => { const table = document.tables.find(t => t.id === tableId); return { table, view: table.views.find(v => v.id === viewId) }; };
    const fieldGroupViewKey = () => `${tableId}/${viewId}`;
    const personFilters = bindSmartPersonFilters(config, () => get().table);
    const dateValueFilters = bindSmartDateValueFilters(config, () => get().table);
    const target = presenceContext?.(host.dataset.smartBlockId);
    const presence = target?.session?.isShared && target.session.observeCollaboration
      ? bindSmartPresence(host, target, () => ({tableId,viewId}), true) : null;
    let stopFreezing, stopFittingLinks, stopFlow, flowViewport;
    function update(options = local) {
      attachments.dismiss();
      const overrides = fieldGroupOverrides.get(fieldGroupViewKey());
      if (overrides) {
        const fieldGroups = get().view.options.fieldGroups.map(group => ({ ...group, collapsed: overrides.get(group.id) ?? group.collapsed }));
        options = { ...options, fieldGroups };
      }
      const resolvedPageLinks = currentPageLinks();
      const result = renderSmartBody(document, { tableId, viewId, search, options, viewerContactId:viewerContactId(), editable: false, preview: true,
        printButtons:printingAvailable(), month, ganttStart, collapsed, collapsedParents: parentBranches(), pageLinks: resolvedPageLinks });
      stopFreezing?.();
      stopFittingLinks?.();
      stopFlow?.();
      body.innerHTML = result.html;
      host.dataset.viewKind=result.projection.view.type;
      const picker=host.querySelector('[data-reader-view]');
      picker.parentElement.querySelector('.sd-view-icon')?.remove();
      picker.insertAdjacentHTML('beforebegin',viewSymbol(result.projection.view.type));
      stopFlow = undefined;
      if (!disposed && result.projection.view.type === 'flow') {
        if (flowViewport?.tableId !== tableId || flowViewport?.viewId !== viewId || flowViewport?.search !== search)
          flowViewport = { tableId, viewId, search };
        stopFlow = bindTaskFlow(body, { projection: result.projection, session: target?.session, viewport: flowViewport });
      } else flowViewport = undefined;
      presence?.render(document);
      if (loadActorAvatars) loadSmartActorAvatars(body);
      const grid = body.querySelector('[data-smart-grid]');
      stopFreezing = observeSmartGridFreeze(grid);
      stopFittingLinks = observeSmartGridLinkTags(grid);
      host.querySelector('[data-reader-count]').textContent = `${result.projection.filteredCount} / ${result.projection.totalCount} 条记录`;
    }
    function row(kind, fieldId, value = '', operator = 'eq') {
      const { table } = get();
      const field = table.fields.find(item => item.id === fieldId);
      const operand = kind === 'filters' ? smartViewFilterOperandMarkup(field, operator, value, (typedValue, operandAttrs = '') =>
        `<input data-reader-value ${smartFormulaDateOperandAttrs(field, operator, typedValue)} ${smartPersonFilterInputAttrs(table, fieldId, typedValue)} ${operandAttrs} aria-label="条件值">`) : '';
      return `<div class="sd-reader-rule" data-reader-rule="${kind}"><select data-reader-field aria-label="字段">${table.fields.map(f => fieldOption(f,fieldId)).join('')}</select>${operand ? `<select data-reader-operator aria-label="条件">${Object.entries(smartViewFilterOperators(field)).map(([id,label])=>`<option value="${id}"${id === operator ? ' selected' : ''}>${esc(label)}</option>`).join('')}</select>${operand}` : '<select data-reader-direction aria-label="顺序"><option value="asc">升序</option><option value="desc">降序</option></select>'}<button type="button" data-reader-remove-rule aria-label="移除条件">×</button></div>`;
    }
    function openConfig() {
      const { view } = get(), options = { ...view.options, ...local };
      personFilters.dismiss();
      dateValueFilters.dismiss();
      config.hidden = !config.hidden;
      if (config.hidden) return;
      config.innerHTML = `<form data-reader-options><p class="sd-note">筛选与排序仅影响本次查看。</p><label>条件关系 <select data-reader-mode><option value="and">全部条件</option><option value="or"${options.filterMode === 'or' ? ' selected' : ''}>任一条件</option></select></label><div data-reader-filters>${(options.filters || []).map(rule => row('filters',rule.fieldId,rule.value,rule.operator)).join('')}</div><button type="button" data-reader-add-filter>＋ 筛选条件</button><div data-reader-sorts>${(options.sorts || []).map(rule=>row('sorts',rule.fieldId)).join('')}</div><button type="button" data-reader-add-sort>＋ 排序条件</button><button type="submit">应用</button><button type="button" data-reader-reset>清除本次设置</button></form>`;
      [...config.querySelectorAll('[data-reader-rule="sorts"]')].forEach((node,index)=>{
        const sort = options.sorts[index];
        node.querySelector('[data-reader-direction]').value = sort.direction;
        node.dataset.sortField = sort.fieldId;
        node.dataset.sortOptionOrder = String(sort.optionOrder === true);
      });
      personFilters.refresh();
    }
    function setReaderSelection(nextTable, nextView) {
      tableId = nextTable.id;
      viewId = nextView.id;
      host.querySelector('[data-reader-table]').value = tableId;
      host.querySelector('[data-reader-view]').innerHTML = nextTable.views.map(item => `<option value="${esc(item.id)}"${item.id === viewId ? ' selected' : ''}>${esc(item.title)}</option>`).join('');
    }
    function selectReaderTable(nextTable, nextView = nextTable.views[0]) {
      setReaderSelection(nextTable, nextView);
      local = {};
      config.hidden = true;
      personFilters.dismiss();
      dateValueFilters.dismiss();
      update();
      return host.querySelector('[data-reader-table]');
    }
    function showRecordDetail(recordId, detailTable, detailView, trigger, ownerDocument = document, readLiveDocument, back, source) {
      attachRuntime(ownerDocument);
      const resolvedPageLinks = currentPageLinks();
      const projection = projectSmartTable(ownerDocument, { tableId: detailTable.id, viewId: detailView.id, options: { filters: [], sorts: [], groups: [], hiddenFieldIds: [] }, pageLinks: resolvedPageLinks });
      const record = projection.records.find(item => item.id === recordId);
      if (!record) return false;
      detailDocument = ownerDocument;
      detailContext = { recordId, detailTable, detailView, readLiveDocument, back, source, inCurrentDocument: ownerDocument === document };
      const links = recordLinkPresentations(detailTable, ownerDocument.tables, detailTable.fields);
      const fieldsById = new Map(projection.table.fields.map(field => [field.id, field]));
      const unavailableAutomationFields = smartAutomationUnavailableFields(ownerDocument, projection.table);
      const printButtons = ownerDocument === document && !source && printingAvailable();
      const fields = projection.table.fields.map(field => {
        const value = record.values[field.id];
        const link = links.get(field.id);
        const linkOwner = { tableId: detailTable.id, recordId, fieldId: field.id };
        const display = formulaErrorMarkup(field, record) || (field.type === 'parentRecord' ? parentRecordMarkup(record, value, detailTable.id)
          : field.type === 'automation' ? automationStatusMarkup(field, record, undefined, fieldsById, false, unavailableAutomationFields.get(field.id))
          : link ? `<span class="sd-link-cell">${recordLinkMarkup(value, link.labels, link, linkOwner)}${recordLinkPreviewButton(field, value, linkOwner, link)}</span>`
          : field.type === 'attachment' || isSmartLookupField(field) && isSmartAttachmentList(value) ? attachmentDetailMarkup(field, value)
          : field.type === 'button' ? smartButtonMarkup(field, record, false, fieldsById, printButtons)
          : isSmartPersonMetadataField(field) || ['progress', 'rating', 'formula', 'url', 'email', 'cascade', 'barcode', 'address', 'signature', 'department', 'pageLink'].includes(field.type) ? displayValue(field, value, undefined, { pageLinks: resolvedPageLinks })
          : field.type === 'richText' ? richTextCellMarkup(field, value) : esc(formatSmartValue(field, value)));
        return `<p><b data-detail-field="${esc(field.id)}">${esc(field.title)}</b> ${display}</p>`;
      }).join('');
      const previous = activeDetail();
      if (trigger && !previous?.contains(trigger)) detailOrigin = trigger;
      const opened = !previous || trigger || previous.open;
      attachments.dismissWithin(detailHost);
      const closeLabel = back?.label || '关闭记录详情';
      const closeText = back?.label ? '返回' : '关闭';
      const from = source ? detailSourceMarkup(detailTable,
        relationSourceUrl?.({ ...source, table:detailTable }, source.viewId, host.dataset.smartBlockId)) : '';
      const title = esc(linkedRecordDetailTitle(projection.table, record));
      const modal = Boolean(source && !isInitialSourceDetail(source));
      if (modal && !detailHost.contains(detailDialog)) detailHost.replaceChildren(detailDialog);
      if (!modal) closeDetailDialog();
      const surface = modal ? detailDialog : detailHost;
      surface.innerHTML = `<details${opened ? ' open' : ''} class="sd-reader-detail" aria-label="记录详情">
        <summary><span class="sd-detail-title" title="${title}">${title}</span>${detailFullscreenButton()}<button type="button" data-reader-detail-close aria-label="${closeLabel}">${closeText}</button></summary>
        <div class="sd-reader-detail-content">${from}${record.issues?.length ? `<p class="sd-error" data-smart-issue>${esc(record.issues.map(i => i.message).join('；'))}</p>` : ''}${fields}${detailChildrenMarkup(projection, recordId)}</div>
      </details>`;
      bindDetailTools(surface.firstElementChild, detailTable.fields, record,
        previous?.dataset.detailRecord === record.id && previous.dataset.detailTable === detailTable.id ? previous.detailFilter : null);
      if (ownerDocument === document) {
        surface.firstElementChild.dataset.detailTable = detailTable.id;
        surface.firstElementChild.dataset.detailRecord = record.id;
        presence?.schedule();
      }
      const close = surface.querySelector('[data-reader-detail-close]');
      if (modal && !detailDialog.open) {
        detailDialog.showModal();
        close.focus({ preventScroll: true });
      }
      if (loadActorAvatars) loadSmartActorAvatars(surface);
      if (previous?.hasAttribute('data-detail-fullscreen')) setDetailFullscreen(activeDetail(), true);
      return close;
    }
    function refreshReaderData() {
      if (authorizeButton) authorizeButton.hidden = !hasSavedWpsRelations?.(host.dataset.smartBlockId);
      const oldGrid = body.querySelector('[data-smart-grid]');
      const scroll = oldGrid && { top: oldGrid.scrollTop, left: oldGrid.scrollLeft };
      const focus = detailHost.contains(host.ownerDocument.activeElement);
      const reopen = reopenLinkedRecords;
      const linkedState = reopen && linkedRecords?.readPreview();
      linkedRecords?.close({ restoreFocus: false });
      if (readRuntimeDocument) {
        const fresh = readRuntimeDocument();
        if (!fresh) {
          closeSourcePreview();
          dateValueFilters.dismiss();
          attachments.dismiss();
          stopFittingLinks?.();
          stopFlow?.();
          stopFlow = flowViewport = undefined;
          body.replaceChildren();
          clearRecordDetail();
          return;
        }
        if (fresh !== runtimeDocument) {
          runtimeDocument = fresh;
          document = attachRuntime(normalizeSmartDocument(fresh));
          const table = document.tables.find(table => table.id === tableId) ?? document.tables[0];
          const view = table.views.find(view => view.id === viewId) ?? table.views[0];
          const tableSelect = host.querySelector('[data-reader-table]');
          tableSelect.innerHTML = document.tables.map(table => `<option value="${esc(table.id)}">${esc(table.title)}</option>`).join('');
          if (tableId !== table.id || viewId !== view.id) local = {};
          config.hidden = true;
          personFilters.dismiss();
          dateValueFilters.dismiss();
          setReaderSelection(table, view);
        }
      }
      update();
      if (scroll) body.querySelector('[data-smart-grid]')?.scrollTo(scroll);
      if (detailContext) {
        const { recordId, detailTable, detailView, readLiveDocument, back, source:detailSource, inCurrentDocument } = detailContext;
        const source = readLiveDocument ? readLiveDocument() : inCurrentDocument ? document : detailDocument;
        const table = source?.tables.find(table => table.id === detailTable.id);
        const view = table?.views.find(view => view.id === detailView.id) ?? table?.views[0];
        const close = table && showRecordDetail(recordId, table, view, undefined, source, readLiveDocument, back, detailSource);
        if (!close) clearRecordDetail();
        if (focus && !activeDetail()?.hasAttribute('data-detail-fullscreen')) close?.focus?.({ preventScroll: true });
      }
      if (linkedState && !reopen(linkedState)) {
        host.querySelector('[data-reader-table]')?.focus({ preventScroll: true });
      }
      if (readPreviewDocument && !readPreviewDocument()) closeSourcePreview();
      else {
        unmountSourcePreview?.refreshRelationSources();
        unmountSourcePreview?.refreshPersonInfo();
        unmountSourcePreview?.refreshViewer();
      }
    }
    function closeDetailDialog() {
      if (detailDialog.open) detailDialog.close();
      detailDialog.replaceChildren();
    }
    function clearRecordDetail() {
      attachments.dismissWithin(detailHost);
      closeDetailDialog();
      detailHost.replaceChildren();
      presence?.schedule();
      detailOrigin = undefined;
      detailDocument = undefined;
      detailContext = undefined;
    }
    function closeRecordDetail() {
      const origin = detailOrigin?.isConnected ? detailOrigin : host.querySelector('[data-reader-view]');
      const back = detailContext?.back;
      clearRecordDetail();
      if (!back?.restore()) origin?.focus({ preventScroll: true });
    }
    function cancelRecordDetail(event) {
      event.preventDefault();
      const detail = activeDetail();
      if (detail?.hasAttribute('data-detail-fullscreen')) setDetailFullscreen(detail, false);
      else closeRecordDetail();
    }
    function isInitialSourceDetail(source) {
      return host.dataset.initialRecordId && source === documentSource;
    }
    function showLinkedRecords(trigger, previewState) {
      const { recordTableId, recordId, fieldId } = trigger.dataset;
      const fromDetail = detailHost.contains(trigger);
      const ownerDocument = fromDetail ? detailDocument ?? document : document;
      const projection = projectSmartLinkedRecords(ownerDocument, { tableId: recordTableId, recordId, fieldId });
      if (!projection) return;
      const { target, field } = projection;
      const sourceDocument = projection.targetDocument ?? ownerDocument;
      const settings = field.recordLinkSettings;
      const readWpsDocument = settings?.wpsSource
        ? () => resolveWpsRelationSource?.(settings.sourceResourceId, settings.wpsSource) : undefined;
      const scopedView = target.views.find(item => item.id === field.recordLinkSettings?.viewId);
      const detailSource = projection.resourceId
        ? { resourceId:projection.resourceId, wpsSource:settings?.wpsSource }
        : { ...(fromDetail ? detailContext?.source : documentSource), viewId:linkedRecordSourceViewId(field) };
      const readLiveDocument = readWpsDocument ?? (projection.resourceId
        ? () => resolveRelationSource?.(projection.resourceId)
        : fromDetail ? detailContext?.readLiveDocument : readRuntimeDocument);
      const parentDetail = fromDetail ? detailContext : undefined;
      const parentOrigin = fromDetail ? detailOrigin : undefined;
      const parentFullscreen = fromDetail && activeDetail()?.hasAttribute('data-detail-fullscreen');
      const originalTable = tableId, originalView = viewId;
      function reopenPreview(state) {
        if (tableId !== originalTable || viewId !== originalView) return false;
        const scope = fromDetail ? detailHost : body;
        const origin = scope.contains(trigger) ? trigger
          : [...scope.querySelectorAll('[data-action=record-link-preview]')].find(control =>
            control.dataset.recordTableId === recordTableId && control.dataset.recordId === recordId
            && control.dataset.fieldId === fieldId);
        return Boolean(origin && showLinkedRecords(origin, state));
      }
      function restoreList(state) {
        if (tableId !== originalTable || viewId !== originalView) return false;
        let parentClose;
        if (parentDetail) {
          const parentDocument = parentDetail.readLiveDocument ? parentDetail.readLiveDocument()
            : parentDetail.inCurrentDocument ? document : ownerDocument;
          const parentTable = parentDocument?.tables.find(table => table.id === parentDetail.detailTable.id);
          if (!parentTable) return false;
          const parentView = parentTable.views.find(view => view.id === parentDetail.detailView.id) ?? parentTable.views[0];
          parentClose = showRecordDetail(parentDetail.recordId, parentTable, parentView, parentOrigin,
            parentDocument, parentDetail.readLiveDocument, parentDetail.back, parentDetail.source);
          if (!parentClose) return false;
          if (parentFullscreen) setDetailFullscreen(activeDetail(), true);
        }
        if (reopenPreview(state)) return true;
        parentClose?.focus({ preventScroll: true });
        return Boolean(parentClose);
      }
      linkedRecords?.close({ restoreFocus: false });
      const sourceUrl = !settings?.reciprocalFieldId
        ? relationSourceUrl?.({ ...detailSource, table:target }, undefined, host.dataset.smartBlockId)
        : undefined;
      const canRestoreList = !settings?.reciprocalFieldId || ownerDocument === document && sourceDocument === document;
      linkedRecords = openSmartLinkedRecords(host, { ...projection, tables: sourceDocument.tables }, {
        trigger, previewState, sourceUrl, onClose: () => { linkedRecords = undefined; reopenLinkedRecords = undefined; },
        onSource: () => {
          if (sourceDocument !== document) return showSourcePreview(sourceDocument, target, scopedView, trigger, readWpsDocument, detailSource);
          const destination = selectReaderTable(target, scopedView);
          clearRecordDetail();
          return destination;
        },
        onRecord: (id, _tableId, state) => showRecordDetail(id, target, scopedView ?? target.views[0], trigger, sourceDocument,
          readLiveDocument, canRestoreList
            ? { label:'返回已关联的记录', restore: () => restoreList(state) } : undefined, detailSource),
      });
      if (linkedRecords && projection.resourceId) reopenLinkedRecords = reopenPreview;
      return linkedRecords;
    }
    function showLinkedRecordLabel(trigger, fromDetail, ownerDocument, readLiveDocument) {
      const origin = { ...trigger.dataset };
      const projection = projectSmartLinkedRecords(ownerDocument, {
        tableId: origin.linkOwnerTable, recordId: origin.linkOwnerRecord, fieldId: origin.linkOwnerField,
      });
      if (!projection || projection.resourceId || projection.target.id !== origin.recordTableId
        || !projection.records.some(record => record.id === origin.recordId)) {
        host.querySelector('[data-reader-status]').textContent = '关联记录已改变，请重新打开';
        return;
      }
      const { target, field } = projection;
      const view = target.views.find(item => item.id === field.recordLinkSettings?.viewId) ?? target.views[0];
      const source = { ...(fromDetail ? detailContext?.source : documentSource), viewId:linkedRecordSourceViewId(field) };
      showNestedDetail(trigger, { recordId:origin.recordId, table:target, view, ownerDocument, readLiveDocument,
        source, findOpener:() => findRecordLinkLabel(fromDetail ? detailHost : body, origin), backLabel:'返回记录详情' });
    }
    function showNestedDetail(trigger, { recordId, table, view, ownerDocument, readLiveDocument, source, findOpener, backLabel }) {
      const fromDetail = detailHost.contains(trigger);
      const parent = fromDetail ? detailContext : undefined;
      const parentOrigin = detailOrigin;
      const fullscreen = fromDetail && activeDetail()?.hasAttribute('data-detail-fullscreen');
      const back = {
        label: parent ? backLabel : '',
        restore() {
          let parentClose;
          if (parent) {
            const source = parent.readLiveDocument ? parent.readLiveDocument() : parent.inCurrentDocument ? document : ownerDocument;
            const table = source?.tables.find(item => item.id === parent.detailTable.id);
            const parentView = table?.views.find(item => item.id === parent.detailView.id) ?? table?.views[0];
            parentClose = table && showRecordDetail(parent.recordId, table, parentView, parentOrigin, source,
              parent.readLiveDocument, parent.back, parent.source);
            if (parentClose && fullscreen) setDetailFullscreen(activeDetail(), true);
          }
          const opener = findOpener();
          const focus = opener ?? parentClose;
          if (focus) { focus.focus({ preventScroll: true }); return true; }
          return false;
        },
      };
      showRecordDetail(recordId, table, view, trigger, ownerDocument, readLiveDocument, back, source)?.focus?.({ preventScroll: true });
    }
    function closeSourcePreview() {
      unmountSourcePreview?.();
      sourcePreview?.close();
    }
    function showSourcePreview(source, table, view, trigger, readLiveDocument, documentSource) {
      closeSourcePreview();
      const dialog = host.ownerDocument.createElement('dialog');
      dialog.className = 'sd-panel sd-panel-wide';
      dialog.setAttribute('aria-label', table.title);
      dialog.innerHTML = `<header><h3>${esc(table.title)}</h3><button type="button" aria-label="关闭来源数据表">×</button></header><div class="sd-panel-body">${renderSmartDocument(source, { tableId: table.id, viewId: view?.id, runtimeOnly: Boolean(readLiveDocument) })}</div>`;
      const close = dialog.querySelector('header button');
      close.addEventListener('click', () => dialog.close());
      host.append(dialog);
      const readRuntimeDocument = readLiveDocument && (() => {
        const fresh = readLiveDocument();
        const target = fresh?.tables.find(item => item.id === table.id);
        if (!target) return undefined;
        dialog.querySelector('h3').textContent = target.title;
        dialog.setAttribute('aria-label', target.title);
        return fresh;
      });
      const unmount = mountSmartDocumentViews(dialog, { loadActorAvatars, resolveRelationSource, resolveWpsRelationSource, relationSourceUrl, documentSource,
        readRuntimeDocument, readViewerContactId:viewerContactId, readPersonInfo: hasPersonInfo ? personValue : undefined, wpsCloudFiles, workbookPreview, documentPreview,
        pageLinks: currentPageLinks(), getPageLinks });
      dialog.addEventListener('close', () => {
        unmount(); dialog.remove();
        if (sourcePreview === dialog) { sourcePreview = undefined; unmountSourcePreview = undefined; readPreviewDocument = undefined; }
        if (trigger?.isConnected) trigger.focus();
      }, { once: true });
      sourcePreview = dialog;
      unmountSourcePreview = unmount;
      readPreviewDocument = readRuntimeDocument;
      dialog.showModal();
      return close;
    }
    async function click(event) {
      if (event.target.closest('[data-smart-document-view]') !== host) return;
      const detail = activeDetail();
      if ((detailDialog.open || detail?.hasAttribute('data-detail-fullscreen'))
        && event.target.closest('.sd-reader-detail > summary')) event.preventDefault();
      const target = event.target.closest('button'); if (!target) return;
      if (target.dataset.action === 'run-smart-print' && !target.disabled) {
        try { await printRecord(target, detailHost.contains(target)); }
        catch (error) { if (!disposed) host.querySelector('[data-reader-status]').textContent = error.message; }
        return;
      }
      if (target === authorizeButton && !target.disabled && !target.hidden) {
        const status = host.querySelector('[data-reader-status]');
        target.disabled = true;
        status.textContent = '';
        try { await authorizeWpsRelations({ windowImpl: host.ownerDocument.defaultView }); }
        catch (error) { if (!disposed) status.textContent = error.message; }
        finally { if (!disposed) target.disabled = false; }
        return;
      }
      if (target.dataset.action === 'detail-fullscreen') {
        event.preventDefault();
        setDetailFullscreen(detail, !detail.hasAttribute('data-detail-fullscreen'));
        return;
      }
      if (target.hasAttribute('data-reader-edit') && !opening) { opening = true; try { await onEdit?.(host.dataset.smartBlockId, document, {tableId,viewId}); } catch (error) { if(!disposed)host.querySelector('[data-reader-status]').textContent=error.message; } finally { opening=false; } }
      if(target.hasAttribute('data-reader-filter'))openConfig();
      if(target.hasAttribute('data-reader-add-filter')){config.querySelector('[data-reader-filters]').insertAdjacentHTML('beforeend',row('filters',get().table.fields[0].id));personFilters.refresh();}
      if(target.hasAttribute('data-reader-add-sort'))config.querySelector('[data-reader-sorts]').insertAdjacentHTML('beforeend',row('sorts',get().table.fields[0].id));
      if(target.hasAttribute('data-reader-remove-rule')){target.closest('[data-reader-rule]').remove();personFilters.dismiss();}
      if(target.hasAttribute('data-reader-reset')){local={};config.hidden=true;personFilters.dismiss();dateValueFilters.dismiss();update();}
      if(target.hasAttribute('data-reader-export')){const blob=new Blob([JSON.stringify(document,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),link=host.ownerDocument.createElement('a');link.href=url;link.download=`${get().table.title.replace(/[\\/:*?"<>|]/g,'_')}.json`;link.click();setTimeout(()=>URL.revokeObjectURL(url),2000);}
      if(target.dataset.groupToggle){const key=target.dataset.groupToggle;if(collapsed.has(key))collapsed.delete(key);else collapsed.add(key);update();}
      if (target.dataset.action === 'field-group-toggle') {
        const key = fieldGroupViewKey(), id = target.dataset.fieldGroupId;
        if (!fieldGroupOverrides.has(key)) fieldGroupOverrides.set(key, new Map());
        fieldGroupOverrides.get(key).set(id, target.getAttribute('aria-expanded') === 'true');
        const { scrollTop, scrollLeft } = target.closest('[data-smart-grid]');
        update();
        const grid = body.querySelector('[data-smart-grid]');
        grid.scrollTop = scrollTop;
        grid.scrollLeft = scrollLeft;
        [...grid.querySelectorAll('[data-action=field-group-toggle]')]
          .find(control => control.dataset.fieldGroupId === id)?.focus({ preventScroll: true });
        return;
      }
      if (target.dataset.childToggle) {
        const id = target.dataset.childToggle, branches = parentBranches();
        if (branches.has(id)) branches.delete(id); else branches.add(id);
        update();
        body.querySelector(`[data-child-toggle="${id}"]`)?.focus({ preventScroll: true });
      }
      if (target.dataset.action === 'record-link-preview') {
        try { showLinkedRecords(target); }
        catch (error) { host.querySelector('[data-reader-status]').textContent = error.message; }
        return;
      }
      if (target.dataset.action === 'detail-child-open' && detailHost.contains(target) && detailContext) {
        const { recordId:parentId, detailTable, detailView, readLiveDocument } = detailContext;
        const childId = target.dataset.recordId;
        const source = readLiveDocument ? readLiveDocument() : detailDocument;
        const table = source?.tables.find(item => item.id === detailTable.id);
        const view = table?.views.find(item => item.id === detailView.id) ?? table?.views[0];
        if (table?.records.some(record => record.id === childId && record.parentId === parentId)) {
          const findOpener = () => [...detailHost.querySelectorAll('[data-action=detail-child-open]')]
            .find(control => control.dataset.recordId === childId);
          showNestedDetail(target, { recordId:childId, table, view, ownerDocument:source, readLiveDocument,
            source:detailContext.source, findOpener, backLabel:'返回父记录' });
        }
        return;
      }
      if (target.dataset.action === 'record-detail') {
        const resourceId = target.dataset.recordResourceId;
        const wpsSource = target.hasAttribute('data-record-wps-source');
        const fromDetail = detailHost.contains(target);
        const readLiveDocument = resourceId
          ? wpsSource ? () => resolveWpsRelationSource?.(resourceId) : () => resolveRelationSource?.(resourceId)
          : fromDetail ? detailContext?.readLiveDocument : readRuntimeDocument;
        const ownerDocument = resourceId ? readLiveDocument()
          : (fromDetail ? detailDocument : document) ?? document;
        if (target.hasAttribute('data-link-owner-table')) {
          if (ownerDocument) showLinkedRecordLabel(target, fromDetail, ownerDocument, readLiveDocument);
          return;
        }
        const detailTable = ownerDocument?.tables.find(table => table.id === (target.dataset.recordTableId || tableId));
        if (!detailTable) return;
        const detailView = detailTable.views.find(view => view.id === (target.dataset.recordViewId || viewId)) ?? detailTable.views[0];
        const source = resourceId ? { resourceId, wpsSource }
          : fromDetail ? detailContext?.source : undefined;
        showRecordDetail(target.dataset.recordId, detailTable, detailView, target, ownerDocument, readLiveDocument, undefined, source);
      }
      if (target.hasAttribute('data-reader-detail-close')) return closeRecordDetail();
      if(target.dataset.action?.startsWith('month-')){const value=host.querySelector('[data-calendar-month]').value,date=new Date(`${value}-01T00:00:00Z`);if(target.dataset.action==='month-today')month='';else{date.setUTCMonth(date.getUTCMonth()+(target.dataset.action==='month-prev'?-1:1));month=date.toISOString().slice(0,7);}update();}
      if(target.dataset.action?.startsWith('gantt-')){const date=new Date(`${host.querySelector('[data-gantt-start]').value}T00:00:00Z`);if(target.dataset.action==='gantt-today')ganttStart=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());else{date.setUTCDate(date.getUTCDate()+(target.dataset.action==='gantt-prev'?-14:14));ganttStart=date.toISOString().slice(0,10);}update();}
    }
    function change(event) {
      const target=event.target;
      if (target.closest('[data-smart-document-view]') !== host) return;
      if (target.matches('[data-reader-field], [data-reader-operator], [data-smart-relative-date]')) {
        const rule = target.closest('[data-reader-rule="filters"]');
        if (rule) {
          const field = get().table.fields.find(item => item.id === rule.querySelector('[data-reader-field]').value);
          const operand = rule.querySelector('[data-reader-value]'), operator = rule.querySelector('[data-reader-operator]');
          syncSmartViewFilterOperand(operand, field, operator);
        }
      }
      if(target.matches('[data-reader-table]')){const nextTable=document.tables.find(table=>table.id===target.value);if(nextTable)selectReaderTable(nextTable);}
      if(target.matches('[data-reader-view]')){viewId=target.value;local={};config.hidden=true;personFilters.dismiss();dateValueFilters.dismiss();update();}
      if(target.matches('[data-calendar-month]')){month=target.value;update();}if(target.matches('[data-gantt-start]')){ganttStart=target.value;update();}
    }
    function input(event){if(event.target.closest('[data-smart-document-view]')===host&&event.target.matches('[data-reader-search]')){search=event.target.value;update();}}
    function submit(event) {
      const form = event.target;
      if (form.closest('[data-smart-document-view]') !== host || !form.matches('[data-reader-options]')) return;
      event.preventDefault();
      const status = host.querySelector('[data-reader-status]');
      try {
        const { table, view } = get();
        const filters = [...form.querySelectorAll('[data-reader-rule="filters"]')].map(row => {
          const fieldId = row.querySelector('[data-reader-field]').value, operator = row.querySelector('[data-reader-operator]').value;
          const field = table.fields.find(item => item.id === fieldId);
          return { fieldId, operator, value: readSmartViewConditionOperand(row.querySelector('[data-reader-value]'), field, operator) };
        });
        const sorts = [...form.querySelectorAll('[data-reader-rule="sorts"]')].map(row => {
          const fieldId = row.querySelector('[data-reader-field]').value;
          const optionOrder = row.dataset.sortField === fieldId ? row.dataset.sortOptionOrder === 'true'
            : table.fields.some(field => field.id === fieldId && field.type === 'select');
          return { fieldId, direction: row.querySelector('[data-reader-direction]').value, ...(optionOrder ? { optionOrder: true } : {}) };
        });
        const options = { ...local, filters, sorts, filterMode: form.querySelector('[data-reader-mode]').value };
        if (view.options.autoSort === false && sorts.length) {
          const sorted = projectSmartTable(document, { tableId, viewId, options: { ...options, filters: [], autoSort: true } });
          options.recordOrder = sorted.records.map(record => record.id);
        }
        update(options);
        local = options;
        config.hidden = true;
        personFilters.dismiss();
        dateValueFilters.dismiss();
        status.textContent = '';
      } catch (error) { status.textContent = error.message; }
    }
    function keydown(event) {
      if (event.target.closest('[data-smart-document-view]') !== host) return;
      const overlay = event.target.closest('dialog[open]');
      if (overlay && overlay !== detailDialog && host.contains(overlay)) return;
      const detail = activeDetail();
      handleDetailFullscreenKey(event, detail);
      if (event.defaultPrevented || event.isComposing || event.repeat || event.key !== 'Escape'
        || !detail?.open || !detailContext?.source) return;
      // The outer editor closes its initial source panel as a unit.
      if (isInitialSourceDetail(detailContext.source)) return;
      event.preventDefault();
      closeRecordDetail();
    }
    if (initialSelection?.blockId && initialSelection.blockId === host.dataset.smartBlockId) {
      const table = document.tables.find(item => item.id === initialSelection.initialTableId);
      if (table) setReaderSelection(table, table.views.find(item => item.id === initialSelection.initialViewId) ?? table.views[0]);
    }
    detailDialog.addEventListener('cancel', cancelRecordDetail);
    host.addEventListener('click',click);host.addEventListener('change',change);host.addEventListener('input',input);host.addEventListener('submit',submit);host.addEventListener('keydown',keydown);refreshReaderData();
    if (host.dataset.initialRecordId) {
      const { table, view } = get();
      const readLiveDocument = readRuntimeDocument ?? (documentSource?.resourceId && (() => resolveRelationSource?.(documentSource.resourceId)));
      showRecordDetail(host.dataset.initialRecordId, table, view, undefined, document, readLiveDocument, backFromInitialRecord, documentSource);
    }
    refreshViews.push(refreshReaderData);
    refreshAttachmentAccess.push(() => {
      attachments.refreshAccess();
      unmountSourcePreview?.refreshAttachmentAccess();
      try { printPreview?.readSaved(); }
      catch { printPreview?.close(); }
    });
    cleanups.push(dateValueFilters.destroy);
    cleanups.push(() => printPreview?.close());
    cleanups.push(()=>{disposed=true;closeSourcePreview();linkedRecords?.close({ restoreFocus: false });if(readRuntimeDocument)body.replaceChildren();else if(hasPersonInfo || resolveWpsRelationSource || readViewerContactId)update();stopFreezing?.();stopFittingLinks?.();stopFlow?.();detachRichText();clearRecordDetail();attachments.destroy();signatures.destroy();personFilters.destroy();detailDialog.removeEventListener('cancel',cancelRecordDetail);authorizeButton?.remove();host.removeEventListener('click',click);host.removeEventListener('change',change);host.removeEventListener('input',input);host.removeEventListener('submit',submit);host.removeEventListener('keydown',keydown);delete host.dataset.sdMounted;});
    if (presence) cleanups.push(presence.destroy);
  }
  const cleanup = () => {
    if (released) return;
    released = true;
    personInfoLoader?.destroy();
    cleanups.forEach(fn => fn());
  };
  cleanup.refreshPersonInfo = refreshPersonInfo;
  cleanup.refreshAttachmentAccess = () => { if (!released) refreshAttachmentAccess.forEach(refresh => refresh()); };
  cleanup.refreshRelationSources = () => { if (!released && (resolveWpsRelationSource || readRuntimeDocument)) repaintPersonInfo(); };
  cleanup.refreshViewer = () => {
    const currentViewerContactId = viewerContactId();
    if (released || lastViewerContactId === currentViewerContactId) return;
    lastViewerContactId = currentViewerContactId;
    repaintPersonInfo();
  };
  cleanup.ready = Promise.resolve();
  refreshPersonInfo();
  return cleanup;
}


