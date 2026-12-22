import {mountTableDialogAuthors} from './table-dialog-authors.js';
import { bindSmartTools, bindDetailTools, viewSymbol } from './smart-document-ui.js';
import { bindTaskFlow } from './smart-document-flow.js';
import { initialFlowOptions } from './core/smart-document-flow.js';
import { bindSmartPresence } from './smart-document-presence.js';
import { applySmartDocumentOperations, copiedFieldTitle, createSmartDocument, SMART_DOCUMENT_LIMITS, SMART_VIEW_TYPES, validateSmartRecord, isAutomaticRecordLink, isRetiredSmartField, smartPrintTemplateHasContent } from './core/smart-document.js';
import { parseSmartFormula } from './core/smart-document-formula.js';
import { smartDateTimeInShanghai } from './core/smart-document-temporal.js';
import { resolveSmartRelationTarget, setSmartRelationSources } from './core/smart-document-relation-sources.js';
import { projectSmartTable, formatSmartValue, isSmartPersonMetadataField, projectSmartLinkedRecords, projectSmartRecordDraft, projectSmartRecordLinkFilter, projectSmartRecords } from './core/smart-document-query.js';
import { createChoiceReferenceResolver } from './core/smart-document-choice-reference.js';
import { smartAutomationUnavailableFields } from './core/smart-document-automation-events.js';
import { isSmartButtonNavigation, resolveSmartButtonLink, smartAirScriptSteps, smartButtonEnabled, smartButtonRequiresPhases, smartButtonLinkFieldIds } from './core/smart-document-button.js';
import { makeId } from './core/graph.js';
import { canClearSmartCell, createSmartEditorSession, parseSmartInput, smartFieldSourceDeleted, smartFieldSourceDeletedMessage, smartReadOnlyTypes } from './smart-document-editor-state.js';
import { createSmartPersonInfoLoader } from './smart-document-person-info-reader.js';
import { esc, fieldOption, button, inputMarkup, controlValue, choiceOptionsMarkup, recordLinkLabel, recordLinkPresentations, recordLinkMarkup, recordLinkPreviewButton, findRecordLinkLabel, parentRecordMarkup, recordLinkControl, renderSmartBody, pageLinkMarkup, ratingDisplay, richTextCellMarkup, hyperlinkCellMarkup, attachmentDetailMarkup, emailCellMarkup, emailLinkMarkup, signatureCellMarkup, addressCellMarkup, smartButtonMarkup, formulaErrorMarkup } from './smart-document-render.js';
import { bindSmartFieldSettings, readSmartFieldSettings, readSmartAccumulationDraftFields, readSmartDuplicateMarkDraftFields } from './smart-document-field-settings.js';
import { confirmedFormulaResultFormat } from './smart-document-formula-format-settings.js';
import { applyPersonalFieldTemplate, createPersonalFieldTemplateStore } from './core/smart-document-field-templates.js';
import { readDateIntervalDraftFields } from './smart-document-date-interval-settings.js';
import { readSmartTransformDraftFields } from './smart-document-transform-settings.js';
import { bindSmartContactReminders, bindSmartDocumentNotifications } from './smart-document-notifications.js';
import { bindDateReminder, dateReminderPanel } from './smart-document-date-reminders.js';
import { icon } from './icons.js';
import { writeClipboardFormats } from './clipboard.js';
import { serializeTsv } from './core/spreadsheet-edit.js';
import { displayValue, tablePersonHints, clearRecordFormDefault, refreshRecordFormContactDefaults, updateSmartPhoneProgress, smartActorMarkup, loadSmartActorAvatars, automationStatusMarkup, bindSmartAutomationStatusTooltips, generatedCellNotice } from './smart-document-render.js';
import { readRecordLinkLookupFields, reducesManualRecordLinkToSingle, SMART_BIDIRECTIONAL_PICKER_TYPE } from './smart-document-record-link-settings.js';
import { bindSmartChoiceCells } from './smart-document-choice-cells.js';
import { confirmSmartChoiceDeletion, readSmartChoiceChanges } from './smart-document-choice-settings.js';
import { bindSmartContactPicker, smartContactDirectory } from './smart-document-contact-picker.js';
import { bindSmartDepartmentControls } from './smart-document-department-controls.js';
import { readSmartContacts } from './smart-document-render.js';
import { bindSmartTimePicker } from './smart-document-time-picker.js';
import { bindSmartDatePicker } from './smart-document-date-picker.js';
import { bindSmartIdCardFeedback } from './smart-document-id-card-controls.js';
import { bindSmartRatingControls } from './smart-document-rating.js';
import { bindSmartProgressControls } from './smart-document-progress.js';
import { bindSmartBarcodeControls } from './smart-document-barcode-controls.js';
import { bindSmartAddressControls } from './smart-document-address-controls.js';
import { mountSmartDocumentViews, renderSmartDocument } from './smart-document-view.js';
import { bindSmartRichTextControls } from './smart-document-rich-text-controls.js';
import { bindSmartAttachmentControls } from './smart-document-attachment-controls.js';
import { prepareSmartAttachmentWatermark } from './core/smart-document-attachment-watermark.js';
import { bindSmartAttachmentBatch } from './smart-document-attachment-batch.js';
import { isSmartAttachmentList } from './core/smart-document-attachment.js';
import { smartDocumentAttachmentItems } from './core/smart-document-media.js';
import { isSmartRichTextDocumentMentionUrl } from './core/smart-document-rich-text.js';
import { isSmartLookupField } from './core/smart-document-lookup.js';
import { SMART_FORM_OUTPUT_LIMIT } from './core/smart-form-outputs.js';
import { bindSmartHyperlinkControls } from './smart-document-hyperlink-controls.js';
import { bindSmartCascadeCells } from './smart-document-cascade-controls.js';
import { smartCascadeText } from './core/smart-document-cascade.js';
import { bindSmartEmailControls } from './smart-document-email.js';
import { bindSmartSignatureControls } from './smart-document-signature-controls.js';
import { smartHyperlinkAddress } from './core/smart-document-hyperlink.js';
import { normalizePageLinks } from './core/smart-document-page-link.js';
import { openSmartPageLinkPicker } from './smart-document-page-picker.js';
import { assertRecordLinkFilterChoices, bindSmartRecordLinkCreation, bindSmartRecordLinkPicker, filteredRecordLinkPicker, projectRecordLinkSourceView, readSmartRecordLinkPicker, recordLinkPicker, scopedRecordLinkPicker } from './smart-document-record-link-picker.js';
import { observeSmartGridLinkTags, openSmartLinkedRecords } from './smart-document-linked-records.js';
import { heightChoices, openSmartMenu, smartToolbar, tableTabs } from './smart-document-toolbar.js';
import { mountResourceLibrary } from './resource-library.js';
import { resolveResource } from './resource-actions.js';
import { openFieldBatch } from './smart-document-batch.js';
import { openSmartPrintPreview, openSmartPrintRecordPicker } from './smart-document-print-preview.js';
import { observeSmartGridFreeze } from './smart-document-grid-freeze.js';
import { bindSmartParentDrag, smartRecordHierarchy } from './smart-document-hierarchy.js';
import { detailChildrenMarkup, detailFullscreenButton, detailSourceMarkup, linkedRecordDetailTitle, linkedRecordSourceViewId, setDetailFullscreen, handleDetailFullscreenKey } from './smart-document-record-detail.js';
import { bindSmartFieldOrder, configurationPanel, fieldPanel, objectPanel, openGridFieldPopover, ruleRow, readRules } from './smart-document-panels.js';
import { syncSmartFormulaDateOperand, syncSmartViewFilterOperand } from './smart-document-condition-input.js';
import { bindSmartDateValueFilters } from './smart-document-date-values.js';
import { bindSmartColumnOrder } from './smart-document-field-order.js';
import { changeGridFieldMembership, dragGridFieldLayout, fieldGroupingChoices, gridFieldGroupChoices, orderedSmartFields } from './smart-document-field-groups.js';
import { openSmartHeaderColors } from './smart-document-header-colors.js';
import { bindSmartPersonFilters } from './smart-document-person-filter.js';
import { bindPrintTemplateEditor, printTemplateEditor, printTemplateManager, readPrintTemplate } from './smart-document-print-settings.js';

const copy = value => JSON.parse(JSON.stringify(value));
const formatWpsRelationUpdate = value => Number.isFinite(Date.parse(value))
  ? smartDateTimeInShanghai(value).slice(0, 16).replace('T', ' ') : '未记录';
function smartRichTextMentionCandidates(document, actorContact) {
  const contacts = smartContactDirectory(document);
  if (actorContact && !contacts.has(actorContact.id)) contacts.set(actorContact.id, actorContact);
  const cloudDocuments = new Map();
  for (const file of smartDocumentAttachmentItems(document)) {
    if (!cloudDocuments.has(file.url) && isSmartRichTextDocumentMentionUrl(file.url)) cloudDocuments.set(file.url, file.name);
  }
  return [
    ...Array.from(contacts.values(), person => ({ kind: 'person', target: person.id, label: person.name?.trim() || person.id })),
    ...Array.from(cloudDocuments, ([target, label]) => ({ kind: 'document', target, label })),
  ];
}
function lookupOperationsForNewLink({ tableId, field: link }, source, fieldIds) {
  return fieldIds.map((targetFieldId, index) => {
    const target = source.fields.find(field => field.id === targetFieldId);
    if (!target) throw Error('所选查找引用的来源字段已不存在，请重新选择');
    const title = `引用${target.title} (${source.title})`.slice(0, SMART_DOCUMENT_LIMITS.title).replace(/[\uD800-\uDBFF]$/u, '');
    return {
      type: 'field:add', tableId, position: 'after', fieldId: index === 0 ? link.id : `${link.id}_${index}`,
      field: {
        id: `${link.id}_${index + 1}`, title, type: 'lookup',
        lookupSettings: { source: 'relation', linkFieldId: link.id, targetFieldId, aggregation: 'Origin' },
      },
    };
  });
}
function readRecordForm(form, fieldAttribute = 'data-form-field') {
  return Object.fromEntries(
    [...form.querySelectorAll(`[${fieldAttribute}]:not([data-form-use-record-date], [data-form-use-record-creator])`)]
      .map(control => [control.getAttribute(fieldAttribute), controlValue(control)]),
  );
}
function parseRecordForm(table, rawValues) {
  const fields = new Map(table.fields.map(field => [field.id, field]));
  return Object.fromEntries(Object.entries(rawValues).map(([id, raw]) => {
    const field = fields.get(id);
    if (!field) throw Error('字段已改变，请重新打开表单');
    return [id, parseSmartInput(field, raw)];
  }));
}
function validateRecordForm(table, rawValues, actorContact) {
  const values = parseRecordForm(table, rawValues);
  const issues = validateSmartRecord(table, values, { requireAll: true }).filter(issue => {
    if (issue.code !== 'required' || Object.hasOwn(values, issue.fieldId)) return true;
    const field = table.fields.find(item => item.id === issue.fieldId);
    return !field.choiceReference && field.dateDefault !== 'recordCreated' && !(actorContact && field.contactDefault === 'recordCreator');
  });
  if (issues.length) throw Error(issues.map(issue => issue.message).join('；'));
  return values;
}
function fieldSortChoices(field) {
  const simpleNumbering = field.type === 'numbering' && field.numberingFormat?.mode !== 'custom';
  const { type } = field;
  const labels = field.type === 'select' && !field.choiceReference ? ['按选项顺序排序', '按选项倒序排序']
    : simpleNumbering || ['number', 'percent', 'currency', 'progress', 'rating'].includes(type) ? ['按 1 → 9 排序', '按 9 → 1 排序']
    : ['date', 'time', 'createdAt', 'updatedAt'].includes(type) ? ['按顺序排序', '按倒序排序']
    : ['text', 'longText', 'email', 'url', 'barcode'].includes(type) ? ['按 A → Z 排序', '按 Z → A 排序']
    : ['升序排列', '降序排列'];
  return ['asc', 'desc'].map((value, index) => ({ value, label: labels[index] }));
}
const dateReminderActions = new Map([
  ['date-reminder-due', { label: '到期后提醒', trigger: 'dueDate' }],
  ['date-reminder-updated', { label: '内容变更后提醒', trigger: 'updated' }],
]);
const writeActions = new Set(['save','undo','redo','field-edit','field-add','field-remove','field-insert-left','field-insert-right','field-duplicate','field-description','table-add','table-rename','table-duplicate','table-remove','import-smart-table','view-add','view-rename','view-duplicate','view-remove','add-record','add-group-record','record-insert-above','record-insert-below','record-duplicate','record-sub','detail-child-add','record-remove','remove-selected','record-link-pick','record-link-remove','bulk-record-link','run-smart-button','detail-apply','close-save',...dateReminderActions.keys()]);

function bulkRecordLinkFields(fields) {
  return fields.filter(field => field.type === 'recordLink' && !smartFieldSourceDeleted(field) && !isAutomaticRecordLink(field)
    && !field.recordLinkSettings?.sourceResourceId && !field.recordLinkSettings?.reciprocalFieldId);
}

function isManualOneWayRecordLink(field) {
  const settings = field.recordLinkSettings;
  return !isAutomaticRecordLink(field) && !settings?.reciprocalFieldId;
}

function supportsHeaderReminder(field, trigger) {
  return field?.type === 'date' || (trigger === 'updated' && field?.type === 'recordLink'
    && Boolean(field.recordLinkSettings?.tableId) && !smartFieldSourceDeleted(field) && isManualOneWayRecordLink(field));
}

const bulkLinkActions = { add:'添加关联', remove:'移除关联', replace:'替换关联' };
const recordLinkClipboardType = 'application/x-wenshu-record-link';
function download(document, name, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type })), link = document.createElement('a');
  link.href = url; link.download = name.replace(/[\\/:*?"<>|]/g, '_'); document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function mountSmartDocumentEditor(container, options = {}) {
  const owner = container.ownerDocument, win = owner.defaultView;
  const autosave = options.autosave === true && typeof options.onSave === 'function';
  let autosaveTimer, autosaveInFlight;
  let presence, receiving = false, composing = false, deferred = false, deferredTimer;
  let title = options.title || '智能表格', editable = options.editable !== false, disposed = false, closePending = false;
  const notificationsAvailable = typeof options.listNotifications === 'function' && typeof options.markNotificationRead === 'function';
  const notificationsProjectInbox = notificationsAvailable && options.notificationsProjectInbox === true;
  const automationDraftAvailable = notificationsAvailable && typeof options.listNotificationRecipients === 'function';
  const remindersAvailable = typeof options.cancelContactReminder === 'function';
  const recipientLifetime = new win.AbortController();
  let notificationsUi, contactReminderUi;
  let tableId, viewId, search = '', navSearch = '', panel = null, detailId = '', month = '', ganttStart = '', renderTimer, activeResize = null, linkedRecords;
  let formPreviewTimer, pendingRecordSearch, recordLinkClipboard;
  let gridCellRange, gridCellDrag, gridTextInput;
  let detailOrigin, relatedDetail, refreshExternalPersonInfo, refreshExternalRelations, externalWpsSourceId, linkedExternalSource;
  const relatedControls = new WeakMap();
  const selected = new Set(), collapsed = new Set();
  const selectedGridFields = new Set();
  let gridFieldSelectionAnchor;
  const collapsedParents = new Map(), inlineChildTables = new Set();
  const parentBranches = id => {
    if (!collapsedParents.has(id)) collapsedParents.set(id, new Set());
    return collapsedParents.get(id);
  };
  const lastView = new Map();
  let navigationOpen = true, dismissMenu, renderedView, gridFieldPopover, headerColorPopover;
  const element = owner.createElement('section'); element.className = 'sd-editor'; element.setAttribute('aria-label', '智能表格编辑器');
  bindSmartTools(element,recipientLifetime.signal);
  const buttonPromptNotice = owner.createElement('div');
  buttonPromptNotice.className = 'sd-button-prompt-notice';
  buttonPromptNotice.dataset.buttonPromptNotice = '';
  buttonPromptNotice.setAttribute('role', 'status');
  let buttonPromptTimer, buttonPromptGeneration = 0;
  const automationDraftStatus = owner.createElement('span');
  automationDraftStatus.dataset.automationDraftReminder = '';
  automationDraftStatus.setAttribute('role', 'status');
  automationDraftStatus.setAttribute('aria-atomic', 'true');
  automationDraftStatus.hidden = true;
  let automationDraftTable, automationDraftTimer, automationDraftRequest, automationDraftDirectory, automationDraftExpires = 0;
  const cellFeedback = owner.createElement('div');
  cellFeedback.className = 'sd-generated-cell-feedback';
  cellFeedback.dataset.generatedCellFeedback = '';
  cellFeedback.setAttribute('role', 'status');
  cellFeedback.setAttribute('aria-atomic', 'true');
  let cellFeedbackTimer;
  container.append(element);
  const choiceCells = bindSmartChoiceCells(element, {
    loadOptions(select) {
      const { document, table } = recordContext(relatedScope(select));
      const field = table.fields.find(item => item.id === select.dataset.cellField);
      if (!field) return '';
      if (!field.choiceReference) return choiceOptionsMarkup(field, controlValue(select));
      for (const input of state.pending()) {
        if (input.tableId !== table.id && input.tableId !== field.choiceReference.tableId) continue;
        const source = document.tables.find(item => item.id === input.tableId);
        const record = source?.records.find(item => item.id === input.recordId);
        const column = source?.fields.find(item => item.id === input.fieldId);
        if (record && column) try { record.values[column.id] = parseSmartInput(column, input.raw); } catch { record.values[column.id] = null; }
      }
      const values = table.records.find(record => record.id === select.dataset.cellRecord)?.values;
      return choiceOptionsMarkup(createChoiceReferenceResolver(document.tables)(field, values), controlValue(select));
    },
    addOption(select, option, existing) {
      if (disposed || !editable || !element.contains(select)) throw Error('此单元格已不可编辑');
      const { cellRecord, cellField } = select.dataset;
      const scope = select.closest('.sd-detail-fields') ? '.sd-detail-fields' : '.sd-stage';
      const { table } = recordContext(relatedScope(select));
      state.addChoice(table.id, cellRecord, cellField, option, existing);
      render();
      element.querySelector(`${scope} [data-cell-record="${cellRecord}"][data-cell-field="${cellField}"]`)?.focus({ preventScroll: true });
    },
  });
  const personInfo = createSmartPersonInfoLoader({
    reader: options.personInfoReader,
    getDocument: options.getSavedPersonInfoDocument,
    resolveRelationSource: options.resolveSavedPersonInfoSource,
    onChange() {
      if (disposed) return;
      renderWithCellFocus();
      refreshExternalPersonInfo?.();
    },
  });
  const state = createSmartEditorSession({ ...options, document: options.document || createSmartDocument(), readPersonInfo: personInfo?.value,
    onState(value) { updateStatus(); options.onState?.(value); },
    onContactReminderScheduled(reminder) { contactReminderUi?.accept(reminder); },
  });
  const printClipboard = {};
  const readPrintActorName = () => state.getActorContact()?.name || state.getActor();
  const personFilters = bindSmartPersonFilters(element, () => panel?.kind === 'filters' ? current().table : null);
  const dateValueFilters = bindSmartDateValueFilters(element, () => panel?.kind === 'filters' ? current().table : null);
  const contactPicker = bindSmartContactPicker(element, () => smartContactDirectory(state.getDocument()), () => editable && !state.isBusy(), {
    currentContact() {
      const actor = state.getActorContact();
      return actor && actor.id === readViewerContactId() ? actor : undefined;
    },
    listDirectory: options.listNotificationRecipients,
    listProjectParticipants: options.listProjectParticipants,
    listEnterpriseDirectory: options.listEnterpriseDirectory,
    listPartnerDirectory: options.listPartnerDirectory,
    ...(remindersAvailable ? {
      reminderAddress(control) {
        const { cellRecord, cellField, formField } = control.dataset;
        const recordId = cellRecord ?? null, fieldId = cellField || formField;
        if (!recordId && (!formField || !control.closest('[data-record-form]'))) return undefined;
        const sourceTableId = relatedScope(control)?.tableId ?? tableId;
        if (state.canQueueContactReminder(sourceTableId, fieldId)) return { tableId:sourceTableId, recordId, fieldId };
      },
      queueReminder: state.queueContactReminder,
    } : {}),
    onDismiss(control) { finishCell(control); requestAutosave(); },
  });
  const departmentControls = bindSmartDepartmentControls(element, {
    canEdit: () => editable && !disposed && !state.isBusy(),
    listDepartments: options.listDepartments,
    getContactId(input, sourceId) {
      const sourceTableId = input.dataset.departmentTable || relatedScope(input)?.tableId || tableId;
      const { cellRecord } = input.dataset;
      const sourceTable = state.getDocument().tables.find(item => item.id === sourceTableId);
      const source = sourceTable?.fields.find(field => field.id === sourceId && field.type === 'contact');
      if (!source) return undefined;
      if (cellRecord) {
        const pending = state.input(sourceTableId, cellRecord, sourceId);
        const raw = pending ? pending.raw : sourceTable.records.find(record => record.id === cellRecord)?.values[sourceId];
        return readSmartContacts(raw)[0]?.id;
      }
      const attribute = input.hasAttribute('data-record-create-field') ? 'data-record-create-field' : 'data-form-field';
      const control = input.closest('form')?.querySelector(`[${attribute}="${win.CSS.escape(sourceId)}"]`);
      const raw = control ? controlValue(control) : source.contactDefault === 'recordCreator' ? [state.getActorContact()].filter(Boolean) : source.defaultValue;
      return readSmartContacts(raw)[0]?.id;
    },
  });
  const timePicker = bindSmartTimePicker(element, { canEdit: () => editable && !state.isBusy() });
  const datePicker = bindSmartDatePicker(element, {
    canEdit: () => editable && !disposed && !state.isBusy(),
    getWorkdayCalendar: state.getWorkdayCalendar,
  });
  const detachIdCardFeedback = bindSmartIdCardFeedback(element);
  const detachAutomationStatusTooltips = bindSmartAutomationStatusTooltips(element);
  const detachRating = bindSmartRatingControls(element, { canEdit: () => editable && !state.isBusy() });
  const detachProgress = bindSmartProgressControls(element, { canEdit: () => editable && !disposed && !state.isBusy() });
  const barcodeControls = bindSmartBarcodeControls(element, { canEdit: () => editable && !disposed && !state.isBusy() });
  const addressControls = bindSmartAddressControls(element, {
    canEdit: () => editable && !disposed && !state.isBusy(),
    onDismiss() {
      if (renderTimer === undefined) renderRecordSearch(true);
      options.onAddressPickerDismiss?.();
    },
  });
  const attachments = bindSmartAttachmentControls(element, {
    saving: () => editable && !disposed && state.isBusy(),
    canEdit: () => editable && !disposed && !state.isBusy(),
    upload: options.uploadAttachment,
    listAssets: options.listAttachmentAssets,
    wpsCloudFiles: options.wpsCloudFiles,
    workbookPreview: options.workbookPreview,
    documentPreview: options.documentPreview,
    prepareWatermark(input) {
      const sourceTableId = input.dataset.attachmentTable || relatedScope(input)?.tableId || tableId;
      const document = state.getDocument(), source = document.tables.find(table => table.id === sourceTableId);
      const recordId = input.dataset.cellRecord;
      const fieldId = input.dataset.cellField || input.dataset.formField || input.dataset.recordCreateField;
      const field = source?.fields.find(item => item.id === fieldId && item.type === 'attachment');
      if (!field) throw Error('附件字段已改变，请重新打开上传');
      if (!field.attachmentSettings?.watermark) return undefined;
      if (recordId && !source.records.some(record => record.id === recordId)) throw Error('原记录已不存在');
      const form = input.closest('form');
      const rawValues = recordId ? Object.fromEntries(state.pending().filter(item => item.tableId === source.id && item.recordId === recordId)
        .map(item => [item.fieldId, item.raw]))
        : form ? readRecordForm(form, input.dataset.recordCreateField ? 'data-record-create-field' : 'data-form-field') : undefined;
      return prepareSmartAttachmentWatermark(document, source, field, { recordId, rawValues, actor: state.getActor(), actorContact: state.getActorContact() });
    },
    onError: report,
  });
  const attachmentBatch = bindSmartAttachmentBatch(element, {
    upload: options.uploadAttachment,
    wpsCloudFiles: options.wpsCloudFiles,
    prepareWatermark(target) {
      const document = state.getDocument();
      const table = document.tables.find(item => item.id === target.tableId);
      const field = requireAttachmentBatchField(document, target);
      return prepareSmartAttachmentWatermark(document, table, field, { actor: state.getActor(), actorContact: state.getActorContact() });
    },
    checkTarget(target, assets) {
      const document = state.getDocument();
      const field = requireAttachmentBatchField(document, target);
      if (assets) {
        const operations = attachmentBatchOperations(document, target, assets);
        applySmartDocumentOperations(document, operations, { actor: state.getActor(), actorContact: state.getActorContact() });
      }
      return field;
    },
    append(target, assets) {
      state.apply(attachmentBatchOperations(state.getDocument(), target, assets));
      render();
    },
  });
  const isUploadingAttachments = () => attachments.isBusy() || attachmentBatch.isBusy();
  function assertAttachmentBatchScope(target) {
    if (disposed || !editable || state.isBusy() || attachments.isBusy() || tableId !== target.editorTableId || viewId !== target.editorViewId) {
      throw Error('视图或编辑权限已改变，无法批量上传附件');
    }
  }
  function requireAttachmentBatchField(document, target) {
    assertAttachmentBatchScope(target);
    const field = document.tables.find(table => table.id === target.tableId)?.fields.find(field => field.id === target.fieldId);
    if (field?.type !== 'attachment') throw Error('原附件字段已不存在，请重新选择');
    return field;
  }
  function attachmentBatchOperations(document, target, assets) {
    const field = requireAttachmentBatchField(document, target);
    if (field.attachmentSettings?.cameraOnly && assets.some(asset => asset.wpsSource || asset.mime?.startsWith('image/'))) {
      throw Error('此字段的图片须通过移动端拍摄上传');
    }
    return assets.map(asset => ({ type: 'record:add', tableId: target.tableId, record: { values: { [field.id]: [asset] } } }));
  }
  function openAttachmentBatch({ document, table, view }, anchorSelector, fieldId) {
    const scope = { editorTableId: table.id, editorViewId: view.id };
    const makeTarget = (targetTable, field) => ({
      ...scope, tableId: targetTable.id, fieldId: field.id, label: `${targetTable.title} - ${field.title}`,
    });
    const targets = document.tables.flatMap(targetTable => targetTable.fields
      .filter(field => field.type === 'attachment').map(field => makeTarget(targetTable, field)));
    const initial = fieldId
      ? targets.find(target => target.tableId === table.id && target.fieldId === fieldId)
      : targets.find(target => target.tableId === table.id);
    if (fieldId && !initial) throw Error('原附件字段已不存在，请重新选择');
    assertAttachmentBatchScope(scope);
    attachmentBatch.open(targets, initial, () => element.querySelector(anchorSelector)?.focus({ preventScroll: true }), () => {
      assertAttachmentBatchScope(scope);
      const live = current().table;
      if (live.id !== table.id) throw Error('原数据表已不存在，请重新选择');
      const field = { id: makeId('field'), type: 'attachment', title: '图片和附件' };
      state.apply([{ type: 'field:add', tableId: live.id, field }]);
      render();
      return makeTarget(live, field);
    });
  }
  const hyperlinkControls = bindSmartHyperlinkControls(element, { canEdit: () => editable && !disposed && !state.isBusy() });
  const cascadeCells = bindSmartCascadeCells(element, {
    canEdit: () => editable && !disposed && !state.isBusy(),
    settingsFor(fieldId, trigger) {
      const { document, table } = recordContext(relatedScope(trigger));
      const targetId = trigger.closest('[data-record-create-table]')?.dataset.recordCreateTable;
      const target = targetId ? document.tables.find(item => item.id === targetId) : table;
      return target?.fields.find(field => field.id === fieldId)?.cascadeSettings;
    },
  });
  const emailControls = bindSmartEmailControls(element, { canEdit: () => editable && !disposed && !state.isBusy(), renderLink: emailLinkMarkup });
  const signatureControls = bindSmartSignatureControls(element, {
    libraryKey: options.signatureLibraryKey, canEdit: () => editable && !disposed && !state.isBusy(), onError: report,
  });
  const hasOpenRichText = () => !!element.querySelector('[data-smart-rich-text-dialog][open]');
  const detachRichText = bindSmartRichTextControls(element, {
    canEdit: () => editable && !disposed && !state.isBusy(),
    uploadImage: options.uploadRichTextImage,
    uploadAttachment: options.uploadAttachment,
    getMentionCandidates: () => smartRichTextMentionCandidates(state.getDocument(), state.getActorContact()),
    onExportDraft: () => exportJson(),
    getAutosave(input) {
      const { cellRecord: recordId, cellField: fieldId } = input.dataset;
      if (!options.onSaveRichTextCell || !recordId || !fieldId) return;
      const address = { tableId:relatedScope(input)?.tableId ?? tableId, recordId, fieldId };
      const current = state.getRichTextAutosaveTarget(address);
      if (!current) return;
      let expected = current.value;
      return async value => {
        const { before, after } = await options.onSaveRichTextCell(address, expected, value);
        expected = after.value;
        const { baselineUpdated } = state.acknowledgeRichTextAutosave(address, before, after);
        const draft = state.getDraft('rich-text');
        if (baselineUpdated && draft?.tableId === address.tableId && draft.recordId === recordId && draft.fieldId === fieldId
          && JSON.stringify(draft.value) === JSON.stringify(after.value)) state.clearDraft('rich-text');
        return after.value;
      };
    },
    onDraft(input, value) {
      const { cellRecord: recordId, cellField, formField } = input.dataset;
      state.setDraft('rich-text', { tableId:relatedScope(input)?.tableId ?? tableId, recordId,
        fieldId: cellField ?? formField ?? input.dataset.recordCreateField, value });
    },
    onClose(input, { autosaved, trigger }) {
      if (disposed) return;
      if (input) state.clearDraft('rich-text');
      if (autosaved && input?.isConnected) {
        const scope = input.closest('.sd-detail-fields') ? '.sd-detail-fields' : '.sd-stage';
        const recordId = win.CSS.escape(input.dataset.cellRecord), fieldId = win.CSS.escape(input.dataset.cellField);
        queueMicrotask(() => {
          if (disposed || hasOpenRichText()) return;
          const restoreFocus = owner.activeElement === trigger;
          render();
          if (restoreFocus) element.querySelector(`${scope} [data-cell-record="${recordId}"][data-cell-field="${fieldId}"]`)
            ?.closest('[data-smart-rich-text-cell]')?.querySelector('[data-rich-text-open]')?.focus({ preventScroll: true });
        });
      }
      options.onRichTextDismiss?.();
    },
    onError: report,
  });
  const columnDrag = bindSmartColumnOrder(element, {
    canMove: () => editable && !disposed && !panel && !activeResize && !state.isBusy() && !isUploadingAttachments(),
    onMove: (fieldId, target, position) => void guard(() => {
      const { table, view, options } = current();
      if (!editable || view.type !== 'grid') return;
      const patch = dragGridFieldLayout(table, options, {fieldId}, target, position);
      if (!patch) return;
      state.setViewOptions(tableId, viewId, options.fieldGroups?.length ? patch : {fieldOrder:patch.fieldOrder});
      render();
    }, {flush:false}),
    onEnd: retryDeferred,
  });
  const parentDrag = bindSmartParentDrag(element, {
    canDrag: () => editable && !disposed && !state.isBusy() && !attachments.isBusy() && inlineChildTables.has(tableId),
    canReorder: () => editable && !disposed && !panel && !state.isBusy() && !attachments.isBusy(),
    reorder(recordId, targetId, placement) {
      const origin = `${tableId}/${viewId}`;
      void guard(() => {
        const { table, options } = current();
        if (!editable || `${tableId}/${viewId}` !== origin) return;
        const source = table.records.find(record => record.id === recordId);
        const target = table.records.find(record => record.id === targetId);
        if (!source || !target || source.parentId !== target.parentId) {
          throw Error('请在同一父记录层级内调整顺序');
        }
        const moveBeforeOrAfter = ids => {
          const remaining = ids.filter(id => id !== recordId);
          remaining.splice(remaining.indexOf(targetId) + Number(placement === 'after'), 0, recordId);
          return remaining;
        };
        const focus = owner.activeElement?.hasAttribute('data-record-order-drag');
        const ids = table.records.map(record => record.id);
        if (options.recordOrder?.length || options.sorts?.length && options.autoSort !== false) {
          const order = options.sorts?.length && options.autoSort !== false
            ? sortOnce(current(), options.sorts)
            : [...new Set([...options.recordOrder, ...ids])];
          state.setViewOptions(tableId, viewId, { autoSort:false, recordOrder:moveBeforeOrAfter(order) });
          if (options.sorts?.length && options.autoSort !== false) state.announce('已切换为手动排序');
        } else {
          const index = moveBeforeOrAfter(ids).indexOf(recordId);
          if (index !== ids.indexOf(recordId)) state.apply([{ type:'record:move', tableId, recordId, index }]);
        }
        render();
        if (focus) element.querySelector(`[data-record-row="${win.CSS.escape(recordId)}"] [data-record-order-drag]`)?.focus({ preventScroll:true });
      });
    },
    move(recordId, parentId) {
      const targetTableId = tableId, targetViewId = viewId;
      void guard(() => {
        if (!editable || tableId !== targetTableId || viewId !== targetViewId || !inlineChildTables.has(tableId)) return;
        state.apply([{ type: 'record:move', tableId, recordId, parentId }]);
        parentBranches(tableId).delete(parentId);
        render();
      });
    },
  });
  const initial = state.getDocument();
  const initialTable = initial.tables.find(table => table.id === options.initialTableId)
    ?? initial.tables.find(table => table.id === initial.activeTableId) ?? initial.tables[0];
  tableId = initialTable.id;
  viewId = initialTable.views.find(view => view.id === options.initialViewId)?.id ?? initialTable.views[0].id;
  const readViewerContactId = () => options.readViewerContactId?.();
  const projectView = (document, config) => projectSmartTable(document, { ...config, viewerContactId:readViewerContactId() });
  let renderedViewerContactId;
  function current() { const document = state.getDocument(), table = document.tables.find(t => t.id === tableId) || document.tables[0], view = table.views.find(v => v.id === viewId) || table.views[0]; tableId = table.id; viewId = view.id; return { document, table, view, options: state.viewOptions(tableId, viewId), editable, viewerContactId:readViewerContactId() }; }
  function relatedScope(control) {
    const scope = relatedControls.get(control?.closest('.sd-record-detail, [data-related-record-action]'));
    if (scope && scope !== relatedDetail) throw Error('关联记录已改变，请重新打开');
    return scope;
  }
  function readRelatedContext(scope) {
    if (scope !== relatedDetail) return undefined;
    const document = state.getDocument();
    const table = document.tables.find(item => item.id === scope.tableId);
    const view = table?.views.find(item => item.id === scope.viewId);
    if (view) return { document, table, view, options: state.viewOptions(table.id, view.id) };
  }
  function recordContext(scope) {
    if (!scope) return current();
    const context = readRelatedContext(scope);
    if (!context) throw Error('关联来源已改变，请重新打开记录');
    return context;
  }
  function showAutomationDraftReminder(message = '') {
    if (automationDraftStatus.textContent === message) return;
    automationDraftStatus.textContent = message;
    automationDraftStatus.title = message;
    automationDraftStatus.hidden = !message;
  }
  function resetAutomationDraftReminder() {
    win.clearTimeout(automationDraftTimer);
    automationDraftRequest?.abort();
    automationDraftRequest = automationDraftDirectory = undefined;
    automationDraftExpires = 0;
    showAutomationDraftReminder();
  }
  async function readAutomationDraftNames(read, signal) {
    const names = new Map();
    if (typeof read !== 'function') return names;
    try {
      const result = await read({ signal });
      for (const person of Array.isArray(result?.contacts) ? result.contacts : []) {
        if (typeof person?.id === 'string' && person.id) names.set(person.id, typeof person.name === 'string' ? person.name.trim() : '');
      }
    } catch { /* The authorized directory remains the authority if the secondary name lookup fails. */ }
    return names;
  }
  async function refreshAutomationDraftReminder() {
    if (disposed || !editable || !state.getActorContact()?.id) return;
    const ids = state.pendingAutomationRecipients(relatedDetail?.tableId ?? tableId);
    if (!ids.length) { showAutomationDraftReminder(); return; }
    if (win.performance.now() >= automationDraftExpires) {
      showAutomationDraftReminder();
      if (automationDraftRequest) return;
      const request = new win.AbortController();
      automationDraftRequest = request;
      const [directory, verifiedNames] = await Promise.all([
        readAutomationDraftNames(options.listNotificationRecipients, request.signal),
        readAutomationDraftNames(options.listProjectParticipants, request.signal),
      ]);
      if (request.signal.aborted || automationDraftRequest !== request || disposed || !editable) return;
      automationDraftRequest = undefined;
      for (const [id, name] of verifiedNames) if (name && directory.has(id)) directory.set(id, name);
      automationDraftDirectory = directory;
      automationDraftExpires = win.performance.now() + 30000;
      return refreshAutomationDraftReminder();
    }
    const names = ids.map(id => automationDraftDirectory.get(id)).filter(Boolean);
    showAutomationDraftReminder(names.length ? `保存后提醒${names.join('、')}` : '');
    win.clearTimeout(automationDraftTimer);
    automationDraftTimer = win.setTimeout(refreshAutomationDraftReminder, Math.max(1, automationDraftExpires - win.performance.now()));
  }
  function updateAutomationDraftReminder({ dirty, busy }) {
    if (!automationDraftAvailable) return;
    win.clearTimeout(automationDraftTimer);
    if (!editable || busy || !state.getActorContact()?.id) { resetAutomationDraftReminder(); return; }
    const draftTable = relatedDetail?.tableId ?? tableId;
    if (automationDraftTable !== draftTable || !dirty) showAutomationDraftReminder();
    automationDraftTable = draftTable;
    if (dirty) automationDraftTimer = win.setTimeout(refreshAutomationDraftReminder, 60);
  }
  function updateStatus() {
    if (disposed) return;
    const value = state.getState(), status = element.querySelector('[data-smart-status]');
    if (status) { status.textContent = [value.status, value.error].filter(Boolean).join('：'); status.classList.toggle('has-error', !!value.error); }
    element.setAttribute('aria-busy', String(value.busy));
    element.querySelectorAll('[data-write]').forEach(control => { control.disabled = !editable || value.busy; });
    const saveButton = element.querySelector('[data-action="save"]');
    if (saveButton && autosave) {
      saveButton.textContent = '重试保存';
      saveButton.hidden = !value.error || !value.dirty || !editable;
    }
    const undo = element.querySelector('[data-action="undo"]'), redo = element.querySelector('[data-action="redo"]');
    if (undo) undo.disabled = !editable || value.busy || !state.canUndo(); if (redo) redo.disabled = !editable || value.busy || !state.canRedo();
    contactReminderUi?.update(state.pendingContactReminders(), value.busy);
    updateAutomationDraftReminder(value);
  }
  function sortOnce(context, sorts) {
    return projectSmartTable(context.document, {
      tableId:context.table.id, viewId:context.view.id,
      options:{...context.options, filters:[], sorts, autoSort:true},
    }).records.map(record => record.id);
  }
  function renderNavigation() {
    const { document } = current();
    const viewMenu = (table, view) => editable || view.type === 'grid'
      ? button('view-menu', '⋯', `data-table-id="${esc(table.id)}" data-view-id="${esc(view.id)}" aria-label="视图操作"`) : '';
    return `<div class="sd-nav-search"><input type="search" data-nav-search value="${esc(navSearch)}" aria-label="搜索数据表和视图" placeholder="搜索数据表 / 视图"></div><div class="sd-nav-items">${document.tables.filter(table => !navSearch || `${table.title} ${table.views.map(v => v.title).join(' ')}`.toLocaleLowerCase().includes(navSearch.toLocaleLowerCase())).map(table => `<section class="sd-nav-table"><div class="sd-nav-table-heading"><div class="sd-nav-table-label"><strong>${esc(table.title)}</strong>${editable ? `${button('view-add','＋',`data-table-id="${esc(table.id)}" title="添加视图" aria-label="添加视图"`)}${button('table-menu','⋯',`data-table-id="${esc(table.id)}" aria-label="数据表操作"`)}` : ''}</div></div>${table.views.map(view => `<div class="sd-nav-view${table.id === tableId && view.id === viewId ? ' is-active' : ''}"><button type="button" data-select-table="${esc(table.id)}" data-select-view="${esc(view.id)}" aria-current="${table.id === tableId && view.id === viewId}">${viewSymbol(view.type)}<span class="sd-view-name">${esc(view.title)}</span></button>${viewMenu(table, view)}</div>`).join('')}</section>`).join('')}</div>${editable ? button('table-add','＋ 新建数据表','class="sd-new-table" data-write') : ''}`;
  }
  let stopFreezing, stopFittingLinks, stopFlow, flowViewport = {};
  function render({ detailFullscreen } = {}) {
    cascadeCells.close();
    if (disposed) return;
    clearCellFeedback();
    clearTimeout(renderTimer);
    renderTimer = pendingRecordSearch = undefined;
    headerColorPopover?.close();
    dismissMenu?.();
    choiceCells.dismiss();
    contactPicker.dismiss();
    departmentControls.dismiss();
    timePicker.dismiss();
    datePicker.dismiss();
    attachments.dismiss();
    barcodeControls.dismiss();
    addressControls.close();
    activeResize?.cancel();
    columnDrag.cancel();
    parentDrag.cancel();
    emailControls.dismiss();
    signatureControls.close();
    const oldScroll = element.querySelector('.sd-grid-scroll'), scroll = oldScroll ? [oldScroll.scrollLeft,oldScroll.scrollTop] : null;
    const toolbarScroll = element.querySelector('.sd-tools-main')?.scrollLeft || 0;
    const fieldTriggerFocused = gridFieldPopover && owner.activeElement?.matches('.sd-toolbar [data-action=fields]');
    if (!element.querySelector('.sd-main')) element.innerHTML = `<header class="sd-topbar"><div class="sd-document-title"></div><span class="sd-permission"></span><div class="sd-top-actions">${button('undo','↶','title="撤销 Ctrl+Z" aria-label="撤销"')}${button('redo','↷','title="重做 Ctrl+Shift+Z" aria-label="重做"')}${button('export','导出')}${button('save','保存','class="sd-primary" data-write')}${options.onClose ? button('close','关闭') : ''}</div></header><div class="sd-workspace"><aside class="sd-navigation" aria-label="数据表与视图"></aside><div class="sd-main"><header class="sd-view-heading"></header><div class="sd-toolbar"></div><div class="sd-searchbar" hidden><label>查找 <input type="search" data-record-search aria-label="查找记录" placeholder="搜索当前表中的内容"></label>${button('search-clear','清除')}</div><div class="sd-selectionbar" hidden></div><div class="sd-stage"></div><footer class="sd-footer"><div data-grid-tools hidden>
        <span data-grid-selection></span>
        ${button('grid-clear', '清空内容 <kbd>Del</kbd>', 'title="清空可编辑内容，保留必填和只读单元格，可撤销"')}
        ${button('grid-deselect', '×', 'aria-label="取消选区" title="取消选区 Esc"')}
        ${button('grid-edit-text', '展开编辑 <kbd>F2</kbd>', 'title="保留选中文字，在大输入框中修订"')}
      </div><span data-smart-count></span><span data-smart-status role="status" aria-live="polite"></span></footer></div></div><div class="sd-detail-host"></div><div class="sd-panel-host"></div>`;
    if (!buttonPromptNotice.parentElement) element.append(buttonPromptNotice);
    if (automationDraftAvailable && !automationDraftStatus.parentElement) element.querySelector('[data-smart-status]').before(automationDraftStatus);
    const context = current(), viewKey = JSON.stringify([tableId,viewId]);
    if (relatedDetail && viewKey !== renderedView) setOwnerDetail('');
    renderedViewerContactId = context.viewerContactId;
    if (viewKey !== renderedView) { selected.clear(); selectedGridFields.clear(); gridFieldSelectionAnchor = undefined; }
    lastView.set(tableId, viewId);
    let tabs = element.querySelector('.sd-table-tabs');
    if (!tabs) {
      tabs = owner.createElement('nav');
      tabs.className = 'sd-table-tabs';
      tabs.setAttribute('aria-label', '切换数据表');
      element.querySelector('.sd-workspace').after(tabs);
    }
    const tabScroll = tabs.querySelector('.sd-tab-list')?.scrollLeft || 0;
    tabs.innerHTML = tableTabs(context.document.tables, tableId, editable, navigationOpen);
    const tabList = tabs.querySelector('.sd-tab-list');
    tabList.scrollLeft = tabScroll;
    if (viewKey !== renderedView) {
      const activeTab = tabList.querySelector('[aria-current=true]');
      const target = activeTab?.getBoundingClientRect(), frame = tabList.getBoundingClientRect();
      if (target && target.right > frame.right) tabList.scrollLeft += target.right - frame.right;
      else if (target && target.left < frame.left) tabList.scrollLeft -= frame.left - target.left;
    }
    element.querySelector('.sd-navigation').hidden = !navigationOpen;
    element.querySelector('.sd-document-title').textContent = title;
    element.querySelector('.sd-permission').textContent = editable ? '' : '只读';
    const navigation = element.querySelector('.sd-navigation');
    navigation.innerHTML = renderNavigation();
    // The last view may lie outside the horizontal strip on small screens.
    if (viewKey !== renderedView && navigation.scrollWidth > navigation.clientWidth) {
      const active = navigation.querySelector('.sd-nav-view.is-active');
      if (active) {
        const bounds = navigation.getBoundingClientRect(), target = active.getBoundingClientRect();
        if (target.left < bounds.left || target.right > bounds.right)
          navigation.scrollLeft += target.left - bounds.left - (bounds.width - target.width) / 2;
      }
    }
    element.dataset.viewKind = context.view.type;
    element.toggleAttribute('data-smart-readonly', !editable);
    element.querySelector('.sd-view-heading').innerHTML = `${viewSymbol(context.view.type)}<h2>${esc(context.view.title)}</h2><span>${esc(context.table.title)}${context.table.description ? ` · ${esc(context.table.description)}` : ''}</span>`;
    const inlineChildRecords = inlineChildTables.has(tableId);
    const toolbar = element.querySelector('.sd-toolbar');
    const batchAttachmentAvailable = Boolean(options.uploadAttachment);
    toolbar.innerHTML = smartToolbar({ ...context, inlineChildRecords, batchAttachmentAvailable, projectImportAvailable: Boolean(options.getSmartImportProject) });
    if (gridFieldPopover && (context.view.type !== 'grid' || gridFieldPopover.scope !== viewKey)) gridFieldPopover.close();
    if (viewKey === renderedView) toolbar.querySelector('.sd-tools-main').scrollLeft = toolbarScroll;
    const result = renderSmartBody(context.document, { getPageLinks:options.getPageLinks, tableId, viewId, search, options: context.options, viewerContactId:context.viewerContactId, editable, printButtons:true, selected, selectedGridFields, collapsed, collapsedParents: parentBranches(tableId), inlineChildRecords, month, ganttStart, pending: state.input, formValues: state.getDraft(`form:${tableId}`), actorContact: state.getActorContact(), notificationsAvailable, notificationsProjectInbox });
    if (options.wpsRelationSources) {
      const actions = element.querySelector('.sd-top-actions');
      if (!actions.querySelector('[data-action=wps-relation-access]')) {
        actions.insertAdjacentHTML('afterbegin', button('wps-relation-access', '授权 WPS 关联来源'));
      }
      actions.querySelector('[data-action=wps-relation-access]').hidden = !options.wpsRelationSources.hasSavedSources();
    }
    const stage = element.querySelector('.sd-stage');
    stopFreezing?.();
    stopFittingLinks?.();
    gridTextInput = undefined;
    clearGridCellRange();
    gridCellDrag = undefined;
    stopFlow?.();
    stopFlow = undefined;
    stage.innerHTML = result.html;
    if (context.view.type === 'flow') {
      if (viewKey !== renderedView) flowViewport = {};
      stopFlow = bindTaskFlow(stage, {
        projection: result.projection, viewport: flowViewport, session: options.getFlowSession?.(),
        change: editable && ((operation, failed) => {
          try {
            if (disposed || viewKey !== JSON.stringify([tableId, viewId])) return;
            const latest = current();
            if (latest.view.id !== context.view.id || latest.table.id !== context.table.id ||
              latest.view.type !== 'flow' || JSON.stringify(latest.view.options) !== JSON.stringify(context.view.options))
              throw Error('流程图已改变，请重新选择');
            const update = operation(latest);
            if (Array.isArray(update)) state.apply(update);
            else state.setViewOptions(tableId, viewId, update);
            render();
          } catch (error) { failed(error); }
        }),
      });
    }
    if (editable && context.view.type === 'grid') stage.append(cellFeedback);
    loadSmartActorAvatars(stage);
    scheduleFormPreview(stage.querySelector('[data-record-form]'));
    const grid = stage.querySelector('[data-smart-grid]');
    stopFreezing = observeSmartGridFreeze(grid);
    stopFittingLinks = observeSmartGridLinkTags(grid);
    element.querySelector('[data-smart-count]').textContent = `共 ${result.projection.totalCount} 条记录${result.projection.filteredCount !== result.projection.totalCount ? ` · 显示 ${result.projection.filteredCount} 条` : ''}`;
    const selection = element.querySelector('.sd-selectionbar'); selection.hidden = !selected.size;
    const canBulkLink = editable && selected.size > 1 && context.view.type === 'grid'
      && bulkRecordLinkFields(result.projection.fields).length > 0 && allBulkLinkRowsRendered(selected);
    selection.innerHTML = `已选择 ${selected.size} 条${button('copy-selected','复制 TSV')}${canBulkLink ? button('bulk-record-link','批量设置关联','data-write') : ''}${editable ? button('remove-selected','删除所选','class="sd-danger" data-write') : ''}${button('clear-selected','取消选择')}`;
    if (search) { element.querySelector('.sd-searchbar').hidden = false; element.querySelector('[data-record-search]').value = search; }
    if (scroll && viewKey === renderedView) { const next = element.querySelector('.sd-grid-scroll'); if (next) [next.scrollLeft,next.scrollTop] = scroll; }
    renderedView = viewKey;
    if (detailId) renderDetail(detailFullscreen);
    else {
      element.querySelector('.sd-detail-host').replaceChildren();
      departmentControls.refresh();
    }
    if (gridFieldPopover) {
      const anchor = toolbar.querySelector('[data-action=fields]');
      gridFieldPopover.update(anchor, context);
      if (fieldTriggerFocused) anchor.focus({ preventScroll: true });
    }
    updateStatus();
    presence?.render(context.document);
    requestAutosave();
  }
  function toggleGridFieldPopover(anchor, context) {
    if (gridFieldPopover) { gridFieldPopover.close(true); return; }
    dismissMenu?.();
    const canChange = () => gridFieldPopover === opened && !disposed && !state.isBusy() && !isUploadingAttachments()
      && tableId === context.table.id && viewId === context.view.id && editable === context.editable;
    const opened = openGridFieldPopover(element, anchor, {
      canChange,
      onChange: patch => void guard(() => {
        if (!canChange()) return;
        state.setViewOptions(tableId, viewId, patch);
        render();
      }, { flush: false }),
      onFieldAction: (action, target) => void handleAction(action, target).catch(report),
      onClose: () => { headerColorPopover?.close(); gridFieldPopover = undefined; },
    });
    opened.scope = JSON.stringify([context.table.id, context.view.id]);
    gridFieldPopover = opened;
    opened.update(anchor, context);
    opened.focus();
  }
  function showChildRecordMenu(anchor) {
    const { table, view } = current();
    const enabled = inlineChildTables.has(table.id);
    const selection = latestViewSelection;
    dismissMenu = openSmartMenu(element, anchor, '子记录', [
      { value: 'toggle-child-records', label: '支持添加子记录', checked: enabled, toggle: true },
    ], () => void guard(() => {
      if (!editable || !anchor.isConnected || panel || latestViewSelection !== selection
        || table.id !== tableId || view.id !== viewId || inlineChildTables.has(table.id) !== enabled) return;
      if (enabled) inlineChildTables.delete(table.id);
      else inlineChildTables.add(table.id);
      const restoreMenu = owner.activeElement === anchor;
      render();
      const nextAnchor = element.querySelector('[data-action=child-records]');
      if (restoreMenu && nextAnchor) showChildRecordMenu(nextAnchor);
    }));
  }
  function showHeaderColors(anchor) {
    if (headerColorPopover?.anchor === anchor) { headerColorPopover.close(true); return; }
    if (!editable || panel || !anchor.isConnected || state.isBusy()) return;
    const { fieldId, fieldGroupId } = anchor.dataset;
    const context = current();
    if (context.view.type !== 'grid') return;
    const item = fieldGroupId ? context.options.fieldGroups?.find(group => group.id === fieldGroupId) : context.table.fields.find(field => field.id === fieldId);
    if (!item) return;
    headerColorPopover?.close();
    const manager = gridFieldPopover?.node.contains(anchor) ? gridFieldPopover.node : null;
    const popup = { anchor };
    headerColorPopover = popup;
    popup.close = openSmartHeaderColors(manager || element, anchor, {
      label: `设置${item.title}标题颜色`,
      value: fieldGroupId ? item.headerColor : context.options.headerColors?.[fieldId],
      onClose: () => { headerColorPopover = undefined; },
      onSelect: color => void guard(() => {
        if (!editable || !anchor.isConnected || tableId !== context.table.id || viewId !== context.view.id) return;
        const live = current();
        if (fieldGroupId) {
          const groups = live.options.fieldGroups ?? [];
          if (!groups.some(group => group.id === fieldGroupId)) return;
          const fieldGroups = groups.map(group => {
            if (group.id !== fieldGroupId) return group;
            const { headerColor, ...settings } = group;
            return color ? { ...settings, headerColor: color } : settings;
          });
          state.setViewOptions(tableId, viewId, { fieldGroups });
        } else {
          if (!live.table.fields.some(field => field.id === fieldId)) return;
          const headerColors = { ...live.options.headerColors };
          if (color) headerColors[fieldId] = color; else delete headerColors[fieldId];
          state.setViewOptions(tableId, viewId, { headerColors });
        }
        render();
        if (!manager) element.querySelector(`[data-action=field-menu][data-field-id="${win.CSS.escape(fieldId)}"]`)?.focus({ preventScroll: true });
      }, { flush: false }),
    });
  }
  function groupingFieldIds(context, target) {
    const { fieldId } = target.dataset;
    const ids = target.closest('th') && selectedGridFields.has(fieldId) ? [...selectedGridFields] : [fieldId];
    const primary = context.table.fields[0]?.id;
    return ids.filter(id => id !== primary && context.table.fields.some(field => field.id === id));
  }
  function clearGridFieldSelection() {
    for (const cell of element.querySelectorAll('[data-smart-grid] [data-field-selected]')) cell.removeAttribute('data-field-selected');
    selectedGridFields.clear();
    gridFieldSelectionAnchor = undefined;
  }
  function updateGridFieldSelection(event) {
    const header = event.target.closest('[data-smart-grid] th[data-field-id]');
    if (!editable || !header || !event.shiftKey && !event.ctrlKey && !event.metaKey) return false;
    if (event.target.closest('[data-action=field-menu], [data-resize-field]')) return false;
    const fieldId = header.dataset.fieldId;
    if (event.shiftKey && gridFieldSelectionAnchor) {
      const { table, options } = current();
      const visible = new Set([...element.querySelectorAll('[data-smart-grid] thead th[data-field-id]')].map(cell => cell.dataset.fieldId));
      const order = orderedSmartFields(table, options).map(field => field.id).filter(id => visible.has(id));
      const a = order.indexOf(gridFieldSelectionAnchor), b = order.indexOf(fieldId);
      selectedGridFields.clear();
      for (const id of order.slice(a >= 0 ? Math.min(a,b) : b, Math.max(a,b) + 1)) selectedGridFields.add(id);
    } else {
      if (selectedGridFields.has(fieldId)) selectedGridFields.delete(fieldId); else selectedGridFields.add(fieldId);
      gridFieldSelectionAnchor = fieldId;
    }
    for (const cell of element.querySelectorAll('[data-smart-grid] th[data-field-id]')) {
      cell.toggleAttribute('data-field-selected', selectedGridFields.has(cell.dataset.fieldId));
    }
    event.preventDefault();
    return true;
  }
  function gridFieldGroupAction(action, target, point) {
    const scope = current();
    if (scope.view.type !== 'grid' || state.isBusy() || !target.isConnected) return;
    const id = target.dataset.fieldGroupId;
    const configured = scope.options.fieldGroups ?? [];
    const group = configured.find(item => item.id === id);
    const scoped = () => {
      const live = current();
      if (live.table.id !== scope.table.id || live.view.id !== scope.view.id || live.editable !== scope.editable) throw Error('视图或编辑权限已改变');
      return live;
    };
    const commit = (patch, close = false) => {
      if (!patch) return;
      state.setViewOptions(scope.table.id, scope.view.id, patch);
      if (close) closePanel();
      selectedGridFields.clear();
      render();
    };
    if (action === 'field-group-visible' && group) {
      const hidden = new Set(scope.options.hiddenFieldIds);
      const show = group.fieldIds.every(field => hidden.has(field));
      for (const field of group.fieldIds) { if (show) hidden.delete(field); else hidden.add(field); }
      commit({ hiddenFieldIds: [...hidden] });
      if (!gridFieldPopover) element.querySelector('.sd-toolbar [data-action=fields]')?.focus({ preventScroll: true });
      return;
    }
    if (action === 'field-group-toggle' && group) {
      commit({ fieldGroups: configured.map(item => item === group ? { ...item, collapsed: !item.collapsed } : item) });
      const gridGroup = element.querySelector(`[data-grid-field-group="${win.CSS.escape(group.id)}"] [data-action=field-group-toggle]`);
      if (!gridFieldPopover) gridGroup?.focus({ preventScroll: true });
      return;
    }
    if (!editable || panel) return;
    if (action === 'field-group-menu' && group) {
      const open = target.getAttribute('aria-expanded') === 'true';
      dismissMenu?.();
      if (!open) dismissMenu = openSmartMenu(element, target, group.title, gridFieldGroupChoices(group, scope.options), choice => {
        void handleAction(choice, target).catch(report);
      }, { point });
      return;
    }
    if (action === 'field-group-dissolve' && group) {
      commit({ fieldGroups: configured.filter(item => item.id !== id) });
      return;
    }
    const joining = action === 'field-group-join', renaming = action === 'field-group-rename';
    const ids = renaming ? [] : groupingFieldIds(scope, target);
    if (renaming ? !group : !ids.length) return;
    const available = configured.filter(item => ids.some(field => !item.fieldIds.includes(field)));
    if (joining && !available.length) return;
    const title = joining ? '移入编组' : renaming ? '修改编组' : '创建编组';
    const body = joining ? `<label>选择编组<select name="groupId" required autofocus>${available.map(item => `<option value="${esc(item.id)}">${esc(item.title)}</option>`).join('')}</select></label>`
      : `<label>编组名称<input name="title" value="${esc(group?.title ?? '')}" required maxlength="100" autofocus></label>`;
    openPanel({ title, body, submit: '确定', exportDraft: false }, form => {
      const live = scoped();
      const groups = live.options.fieldGroups ?? [];
      if (joining) {
        const destination = groups.find(item => item.id === form.elements.groupId.value);
        if (!destination) throw Error('目标编组已不存在');
        const patch = changeGridFieldMembership(live.table, live.options, ids, destination, false);
        if (!patch) throw Error('可移动的字段已不存在');
        commit(patch, true);
        return;
      }
      const title = form.elements.title.value.trim();
      if (!title) throw Error('请输入编组名称');
      if (renaming) {
        if (!groups.some(item => item.id === id)) throw Error('编组已不存在');
        commit({ fieldGroups: groups.map(item => item.id === id ? { ...item, title } : item) }, true);
      } else {
        const idBytes = win.crypto.getRandomValues(new Uint8Array(16));
        const id = `field_group_${Array.from(idBytes, byte => byte.toString(16).padStart(2, '0')).join('')}`;
        const patch = changeGridFieldMembership(live.table, live.options, ids, { id, title }, true);
        if (!patch) throw Error('可编组的字段已不存在');
        commit(patch, true);
      }
    }, 'field-group');
  }
  function clearCellFeedback() {
    win.clearTimeout(cellFeedbackTimer);
    cellFeedback.replaceChildren();
  }
  function clearButtonPrompts() {
    buttonPromptGeneration++;
    win.clearTimeout(buttonPromptTimer);
    buttonPromptNotice.replaceChildren();
  }
  function showButtonPrompts(prompts, generation) {
    if (!prompts.length || generation !== buttonPromptGeneration || disposed || !editable || !buttonPromptNotice.isConnected) return;
    buttonPromptNotice.replaceChildren(...prompts.map(({ text }) => {
      const message = owner.createElement('p');
      message.dataset.buttonPromptMessage = '';
      message.textContent = text;
      return message;
    }));
    buttonPromptTimer = win.setTimeout(clearButtonPrompts, 6000);
  }
  function showCellFeedback(target, message = generatedCellNotice) {
    if (!editable || !cellFeedback.isConnected) return;
    target.focus({ preventScroll: true });
    clearCellFeedback();
    cellFeedback.innerHTML = `<span aria-hidden="true">⚠︎</span><span>${esc(message)}</span>`;
    cellFeedbackTimer = win.setTimeout(clearCellFeedback, 3000);
  }
  function scheduleFormPreview(form) {
    win.clearTimeout(formPreviewTimer);
    if (!form?.querySelector('[data-form-derived]')) return;
    formPreviewTimer = win.setTimeout(() => {
      if (!editable || disposed || !form.isConnected) return;
      const { document, table } = current();
      const status = form.querySelector('[data-form-derived-status]');
      const outputs = [...form.querySelectorAll('[data-form-derived]')];
      try {
        const values = parseRecordForm(table, readRecordForm(form));
        const preview = projectSmartRecordDraft(document, table.id, values, { actor: state.getActor(), actorContact: state.getActorContact() });
        const fields = outputs.map(output => preview.table.fields.find(field => field.id === output.dataset.formDerived));
        const links = recordLinkPresentations(preview.table, preview.document.tables, fields);
        const issues = preview.record.issues.filter(issue => outputs.some(output => output.dataset.formDerived === issue.fieldId));
        outputs.forEach((output, index) => {
          const field = fields[index], value = preview.record.values[field.id], link = links.get(field.id);
          const text = link ? (value ?? []).map(id => recordLinkLabel(link, id)).join('、') : formatSmartValue(field, value);
          output.textContent = text || '—';
          const previewAction = output.parentElement.querySelector('[data-form-derived-preview]');
          if (previewAction) previewAction.innerHTML = recordLinkPreviewButton(field, value, { tableId: table.id }, link);
        });
        status.textContent = issues.map(issue => issue.message).join('；');
      } catch (error) {
        for (const output of outputs) {
          output.textContent = '—';
          output.parentElement.querySelector('[data-form-derived-preview]')?.replaceChildren();
        }
        status.textContent = `暂无法计算：${error.message}`;
      }
      status.hidden = !status.textContent;
    }, 100);
  }
  function report(error) { state.report(error); if(panel)panel.node.querySelector('[data-panel-error]').textContent=error.message||String(error); }
  function changeHistory(action) {
    if (panel?.dirty && panel.kind === 'field') {
      report(Error('字段设置尚未提交，请先确定或取消设置'));
      return;
    }
    state[action]();
    if (panel?.kind === 'field' && panel.node.querySelector('[data-panel-form]').elements.type.value === 'formula') closePanel();
    render();
  }
  async function guard(callback, { flush = true } = {}) { try { if (isUploadingAttachments()) throw Error('附件正在上传，请等待上传完成'); if (flush) { choiceCells.commit(); await state.flush(); } if (disposed) return false; await callback(); return true; } catch (error) { report(error); return false; } }
  function finishCell(input) {
    if (!autosave || !editable || !input?.matches('[data-cell-record][data-cell-field]')) return;
    const { cellRecord, cellField } = input.dataset;
    state.finishInput(relatedScope(input)?.tableId ?? tableId, cellRecord, cellField);
    requestAutosave();
  }
  function requestAutosave() {
    if (!autosave || disposed || !editable || !state.hasCompletedChanges()) return;
    if (state.getState().error || autosaveTimer || autosaveInFlight) return;
    autosaveTimer = win.setTimeout(() => { void saveCompletedEdits(); }, 150);
  }
  async function saveCompletedEdits() {
    win.clearTimeout(autosaveTimer);
    autosaveTimer = undefined;
    if (autosaveInFlight) return autosaveInFlight;
    if (!autosave || disposed || !editable || !state.hasCompletedChanges()) return true;
    // A busy save would discard outstanding directory replies and staged choices.
    // Closing the picker calls finishCell and requests the save again.
    if (contactPicker.isOpen()) return false;
    if (panel?.dirty || hasOpenRichText() || addressControls.isOpen() || isUploadingAttachments() || state.isBusy()) {
      requestAutosave();
      return false;
    }
    const task = state.save({ completedOnly:true });
    autosaveInFlight = task;
    const saved = await task;
    autosaveInFlight = undefined;
    if (disposed) return saved;
    personInfo?.refresh();
    if (saved && !element.querySelector('.sd-flow[data-preview-open]') && !state.pending().length && !panel && !gridFieldPopover && !choiceCells.isOpen() && !contactPicker.isOpen()) {
      // Complex controls apply visibly before persistence. Keep their focus;
      // refresh computed cells immediately when an ordinary input completes.
      const active = owner.activeElement;
      if (!active?.closest('.sd-editor') || active?.matches('input[data-cell-record], textarea[data-cell-record], select[data-cell-record]')) renderWithCellFocus();
    }
    if (saved) requestAutosave();
    return saved;
  }
  function renderRecordSearch(afterAddressDismissal = false) {
    if (!pendingRecordSearch || addressControls.isOpen()) return;
    const input = pendingRecordSearch;
    pendingRecordSearch = undefined;
    void guard(() => {
      const previousFocus = owner.activeElement;
      const position = input.selectionStart;
      render();
      if (previousFocus === input || afterAddressDismissal && !previousFocus?.isConnected) {
        const next = element.querySelector('[data-record-search]');
        next.focus();
        try { next.setSelectionRange(position, position); } catch {}
      }
    });
  }
  function closePanel() {
    if (!panel) return;
    personFilters.dismiss();
    dateValueFilters.dismiss();
    addressControls.close();
    signatureControls.close();
    barcodeControls.dismiss();
    emailControls.dismiss();
    contactPicker.dismiss();
    timePicker.dismiss();
    datePicker.dismiss();
    const { trigger, onDismiss, node, parentPanel } = panel;
    panel = parentPanel ?? null;
    onDismiss?.();
    state.clearDraft(parentPanel ? 'source-field-settings' : 'panel');
    if (parentPanel) {
      node.close();
      node.remove();
    } else element.querySelector('.sd-panel-host').replaceChildren();
    if (trigger?.isConnected) trigger.focus({preventScroll:true});
   
  }
  function trackPanelDraft() {
    if (!panel) return;
    panel.dirty = true;
    panel.draftRevision = (panel.draftRevision ?? 0) + 1;
    if (!editable) return;
    const form = panel.kind === 'field' ? panel.node.querySelector('[data-panel-form]') : null;
    const fields = form?.elements;
    const type = fields?.type.value;
    let draftFields = [];
    if (type === 'accumulation') {
      draftFields = readSmartAccumulationDraftFields(form, {
        indexFieldId: fields.indexFieldId.value,
        secondaryIndexFieldId: fields.secondaryIndexFieldId.value,
      });
    } else if (type === 'duplicateMark') {
      draftFields = readSmartDuplicateMarkDraftFields(form, {
        sourceFieldId: fields.duplicateMarkSourceFieldId.value,
        indexFieldId: fields.duplicateMarkIndexFieldId.value,
      });
    } else if (type === 'dateInterval') {
      draftFields = readDateIntervalDraftFields(form, {
        startFieldId: fields.dateIntervalStartFieldId.value,
        endFieldId: fields.dateIntervalEndFieldId.value,
      });
    } else if (form) {
      draftFields = readSmartTransformDraftFields(form, type);
    }
    const controls = panel.kind === 'record-link' ? '[data-record-link-order]'
      : 'input:not([type=password],[data-person-filter-search],[data-duplicate-mark-search],[data-invoice-source-search],[data-ocr-source-search],[data-transform-source-search]),textarea,select';
    state.setDraft(panel.parentPanel ? 'source-field-settings' : 'panel', {
      kind: panel.kind,
      fieldOrder: [...panel.node.querySelectorAll('[data-managed-field]')].map(row => row.dataset.managedField),
      inputs: [...panel.node.querySelectorAll(controls)]
        .map(input => ({ name: input.name || input.dataset.fieldVisible || '', value: controlValue(input) })),
      ...(draftFields.length ? { draftFields } : {}),
    });
  }
  function openPanel(definition, submit, kind = '', extra = {}) {
    headerColorPopover?.close();
    gridFieldPopover?.close(gridFieldPopover.node.contains(owner.activeElement));
    const { parentDialog } = extra;
    if (!parentDialog) while (panel) closePanel();
    else if (panel?.parentPanel) closePanel();
    const host = element.querySelector('.sd-panel-host');
    const trigger = owner.activeElement;
    const body = `<header><h3>${esc(definition.title)}</h3>${button('panel-cancel','×','aria-label="取消设置"')}</header><form data-panel-form><div class="sd-panel-body">${definition.body}</div><p class="sd-panel-error sd-error" data-panel-error role="alert"></p><footer>${definition.footerStart ?? ''}${definition.submit && definition.exportDraft !== false ? button('export-json','导出草稿') : ''}${button('panel-cancel',definition.submit ? '取消' : '关闭')}${definition.submit ? `<button type="submit" class="sd-primary">${esc(definition.submit)}</button>` : ''}${definition.footerEnd ?? ''}</footer></form>`;
    let node;
    const parentPanel = parentDialog ? panel : null;
    if (parentPanel) {
      node = owner.createElement('dialog');
      node.className = 'sd-panel sd-record-create-field-settings';
      node.setAttribute('data-record-create-field-settings', '');
      node.setAttribute('aria-label', definition.title);
      node.innerHTML = body;
      parentDialog.after(node);
    } else {
      host.innerHTML = `<div class="sd-panel-shade"><section class="sd-panel${extra.wide ? ' sd-panel-wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(definition.title)}">${body}</section></div>`;
      node = host.querySelector('section');
    }
    panel = { node, kind, submit, dirty:false, trigger, parentPanel, ...extra };
    if (parentPanel) {
      node.addEventListener('cancel', event => {
        event.preventDefault();
        if (panel?.node === node) closePanel();
      });
      node.showModal();
    }
    if (extra.anchor) {
      const bounds = element.getBoundingClientRect(), anchor = extra.anchor.getBoundingClientRect();
      const shade = panel.node.parentElement;
      shade.classList.add('sd-field-shade');
      shade.style.setProperty('--sd-anchor-right', anchor.right - bounds.left + 'px');
      shade.style.setProperty('--sd-anchor-top', Math.max(8, Math.min(bounds.height - 330, anchor.bottom - bounds.top + 3)) + 'px');
    }
    (node.querySelector('[autofocus]') || node.querySelector('form input,form select,form textarea,form button'))?.focus();
    return panel.node.querySelector('form');
  }
  function confirmAction(title, body, action) { openPanel({ title, body: `<p>${esc(body)}</p>`, submit: '确定删除' }, action, 'confirm'); }
  function focusNewField(previous, draftFields = []) {
    if (previous.view.type !== 'grid') return;
    const previousIds = new Set([...previous.table.fields, ...draftFields].map(field => field.id));
    const added = current().table.fields.find(field => !previousIds.has(field.id));
    const header = added && element.querySelector(`th[data-field-id="${added.id}"]`);
    if (!header) return;
    const grid = header.closest('.sd-grid-scroll');
    const bounds = grid.getBoundingClientRect(), heading = header.getBoundingClientRect();
    if (heading.right > bounds.right) grid.scrollLeft += heading.right - bounds.right + 42;
    else if (heading.left < bounds.left) grid.scrollLeft += heading.left - bounds.left;
    header.querySelector('[data-action=field-edit]')?.focus({ preventScroll: true });
  }
  function openTableFieldSettings({ field, anchor, position, anchorFieldId, readContext = current, parentDialog, onSchemaChange, automationPreset }) {
    const c = readContext();
    function renderFieldChange() {
      render();
      onSchemaChange?.();
    }
    function focusAddedField(live, draftFields) {
      if (!parentDialog) focusNewField(live, draftFields);
    }
    function addBlankFormula(live, title, { description, width } = {}) {
      const id = makeId('field');
      const field = { id, title, type: 'formula', formula: '' };
      if (description !== undefined) field.description = description;
      if (width !== undefined) field.width = width;
      const document = state.apply([{
        type: 'field:add', tableId: live.table.id,
        field,
        ...(position ? { fieldId: anchorFieldId, position } : {}),
      }]);
      return document.tables.find(table => table.id === live.table.id).fields.find(item => item.id === id);
    }
    function openFieldSettings(field, templateField, automationPreset, formulaDraft) {
      if (isRetiredSmartField(field)) return;
      const fieldContext = { tables: state.getDocument().tables, tableId: c.table.id, notificationsAvailable, notificationsProjectInbox, listRelationSources: options.listRelationSources };
      const personalTemplatesAvailable = Boolean(options.fieldTemplateStorageKey);
      const enterpriseTemplates = options.enterpriseFieldTemplates;
      const newFormulaAvailable = !field && !templateField && !automationPreset;
      let singleConfirmation, approvedReduction;
      const fieldForm = openPanel(fieldPanel(field, { ...fieldContext, automationPreset, templateField, personalTemplatesAvailable, enterpriseTemplatesAvailable: Boolean(enterpriseTemplates) }), form => {
        if (singleConfirmation?.open) return;
        const approval = approvedReduction;
        approvedReduction = undefined;
        if (templateField) checkTemplateContext();
        if (newFormulaAvailable && !field && form.elements.type.value === 'formula' && !form.elements.formula.value) {
          form.querySelector('[data-formula-edit]').click();
          return;
        }
        const live = readContext();
        const existingField = field && live.table.id === c.table.id && live.table.fields.find(item => item.id === field.id);
        if (field && !existingField) throw Error('原字段已改变，请重新打开字段设置');
        const patch = readSmartFieldSettings(form, live.table, live.document.tables, { listRelationSources:options.listRelationSources, existingField });
        if (templateField?.description !== undefined) patch.description = templateField.description;
        if (templateField?.width !== undefined) patch.width = templateField.width;
        const operation = field
          ? { type: 'field:update', tableId: c.table.id, fieldId: field.id, patch }
          : { type: 'field:add', tableId: c.table.id, field: patch, ...(position ? { fieldId: anchorFieldId, position } : {}) };
        const bilateral = form.elements.type.value === SMART_BIDIRECTIONAL_PICKER_TYPE;
        if (bilateral || field?.recordLinkSettings?.reciprocalFieldId) operation.bidirectional = bilateral;
        const reduceToSingle = !bilateral && reducesManualRecordLinkToSingle(existingField, patch);
        const affected = reduceToSingle ? live.table.records.flatMap(record => {
          const links = record.values[field.id];
          return links?.length > 1 ? [{ recordId:record.id, links }] : [];
        }) : [];
        const needsReductionConfirmation = reduceToSingle
          && (existingField.recordLinkSettings || affected.length || existingField.defaultValue?.length > 1);
        if (approval && !needsReductionConfirmation) throw Error('关联字段已改变，请重新打开字段设置');
        if (needsReductionConfirmation) {
          const fingerprint = JSON.stringify([existingField, patch, affected]);
          if (approval !== fingerprint) {
            confirmRecordLinkReduction(form, fingerprint, Boolean(approval));
            return;
          }
        }
        if (field?.options && patch.type === field.type && !field.choiceReference && !patch.choiceReference) {
          const choiceChanges = readSmartChoiceChanges(form, field.options);
          const table = state.getDocument().tables.find(item => item.id === c.table.id);
          if (!table) throw Error('原数据表已不存在');
          confirmSmartChoiceDeletion(form, table, field.id, choiceChanges);
          if (choiceChanges.length) operation.choiceChanges = choiceChanges;
        }
        const draftFields = [
          ...readSmartAccumulationDraftFields(form, patch.accumulationSettings),
          ...readSmartDuplicateMarkDraftFields(form, patch.duplicateMarkSettings),
          ...readDateIntervalDraftFields(form, patch.dateIntervalSettings),
          ...readSmartTransformDraftFields(form, patch.type, patch.transformSettings),
        ];
        const additions = draftFields.map(field => ({ type: 'field:add', tableId: c.table.id, field }));
        const operations = [...additions];
        if (affected.length) {
          // Dropping the constraint in this draft also permits duplicates during truncation.
          if (existingField.unique && !patch.unique) {
            operations.push({ type:'field:update', tableId:c.table.id, fieldId:field.id, patch:{ unique:false } });
          }
          operations.push({ type:'record:updateMany', tableId:c.table.id,
            records:affected.map(({ recordId, links }) => ({ recordId, values:{ [field.id]:links.slice(0, 1) } })) });
        }
        operations.push(operation);
        const lookupIds = !field && patch.type === 'recordLink'
          ? readRecordLinkLookupFields(form, { tables: live.document.tables, listRelationSources: options.listRelationSources }) : [];
        if (lookupIds.length) {
          const source = resolveSmartRelationTarget(live.document, patch, live.table.id)?.table;
          if (!source) throw Error('关联来源数据表已不存在');
          if (live.table.fields.length + 1 + lookupIds.length > SMART_DOCUMENT_LIMITS.fields) {
            throw Error(`当前数据表的字段上限为 ${SMART_DOCUMENT_LIMITS.fields}，请减少要同时创建的查找引用字段`);
          }
          const bytes = win.crypto.getRandomValues(new Uint8Array(16));
          operation.field.id = `field_${Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')}`;
          operations.push(...lookupOperationsForNewLink(operation, source, lookupIds));
        }
        state.apply(operations);
        closePanel();
        renderFieldChange();
        if (!field) focusAddedField(live, draftFields);
      }, 'field', { anchor, parentDialog, fieldId:field?.id, tableId:c.table.id });
      function confirmRecordLinkReduction(form, fingerprint, changed) {
        singleConfirmation?.remove();
        const dialog = owner.createElement('dialog');
        singleConfirmation = dialog;
        dialog.className = 'sd-panel sd-link-file-dialog';
        dialog.setAttribute('data-record-link-single-confirmation', '');
        dialog.setAttribute('aria-label', '改为单选关联');
        dialog.innerHTML = `<header><h3>改为单选关联</h3></header>
          <div class="sd-panel-body">${changed ? '<p role="status">关联内容已变化，请重新确认。</p>' : ''}
            <p>修改后，每个单元格和默认值将仅保留第一条选中的记录，其余关联将被清除。</p></div>
          <footer><button type="button" data-record-link-single-cancel>取消</button>
            <button type="button" class="sd-primary" data-record-link-single-apply>确定</button></footer>`;
        const cancel = dialog.querySelector('[data-record-link-single-cancel]');
        dialog.addEventListener('keydown', event => event.stopPropagation());
        dialog.addEventListener('cancel', event => { event.preventDefault(); dialog.close(); });
        cancel.addEventListener('click', () => dialog.close());
        dialog.querySelector('[data-record-link-single-apply]').addEventListener('click', () => {
          if (!editable || !dialog.open) return;
          approvedReduction = fingerprint;
          dialog.close();
          form.requestSubmit();
        });
        form.append(dialog);
        dialog.showModal();
        cancel.focus();
      }
      const checkTemplateContext = () => {
        if (disposed || !editable || state.isBusy() || panel?.node !== fieldForm.closest('.sd-panel') || readContext().table.id !== c.table.id) {
          throw Error('当前编辑权限或数据表已改变，请重新打开字段设置');
        }
        options.checkFieldTemplateAccess?.();
      };
      const editableFormulaContext = () => {
        const live = readContext();
        if (disposed || !editable || state.isBusy() || isUploadingAttachments()
          || panel?.node !== fieldForm.closest('.sd-panel') || live.table.id !== c.table.id) {
          throw Error('当前无法编辑公式，请重新打开字段设置');
        }
        return live;
      };
      const templateStore = personalTemplatesAvailable
        ? createPersonalFieldTemplateStore(() => win.localStorage, options.fieldTemplateStorageKey, checkTemplateContext) : undefined;
      const personalTemplates = templateStore ? {
        store: templateStore,
        save() {
          checkTemplateContext();
          const live = readContext();
          const saved = live.table.fields.find(item => item.id === field?.id);
          if (!saved) throw Error('原字段已不存在，请重新打开字段设置');
          templateStore.save(saved, { tables: live.document.tables, tableId: live.table.id });
          closePanel();
          state.announce('已存为个人字段模板');
        },
      } : undefined;
      const disposeFieldSettings = bindSmartFieldSettings(fieldForm, {
        ...fieldContext,
        wpsRelationSources: options.wpsRelationSources,
        wpsButtonMessages: options.wpsButtonMessages,
        wpsButtonScripts: options.wpsButtonScripts,
        buttonDelays: options.buttonDelays,
        formPublication: options.formPublication,
        formulaDraft,
        prepareFormula: newFormulaAvailable ? () => {
          if (field) return;
          const live = editableFormulaContext();
          const name = fieldForm.elements.title;
          const title = name.value.trim() || '公式';
          field = addBlankFormula(live, title);
          fieldForm.querySelector('[data-formula]').dataset.formulaFieldId = field.id;
          const saveTemplate = fieldForm.querySelector('[data-field-template-save]');
          if (saveTemplate) saveTemplate.hidden = false;
          name.value = title;
          name.required = true;
          fieldForm.querySelector('[data-panel-error]').textContent = '';
          renderFieldChange();
        } : undefined,
        confirmFormula: field?.type === 'formula' || newFormulaAvailable ? ({ source, previous, mode, previousMode, family, resetIncompatible, templateDraft }) => {
          const live = editableFormulaContext();
          const saved = live.table.fields.find(item => item.id === field.id);
          if (saved?.type !== 'formula' || saved.formula !== previous || (saved.formulaEditorMode ?? '') !== previousMode) {
            throw Error('原公式已改变，请重新打开字段设置');
          }
          const keepPanelDraft = panel.dirty;
          const startingFormat = templateDraft?.formulaResultFormat ?? saved.formulaResultFormat ?? null;
          const formulaResultFormat = confirmedFormulaResultFormat(startingFormat, family,
            templateDraft ? source !== templateDraft.formula : resetIncompatible);
          const document = state.apply([{
            type: 'field:update', tableId: live.table.id, fieldId: saved.id,
            patch: { formula: source, formulaEditorMode: mode || null, formulaResultFormat },
          }]);
          renderFieldChange();
          if (templateDraft) {
            const updated = document.tables.find(table => table.id === live.table.id).fields.find(item => item.id === saved.id);
            queueMicrotask(() => {
              if (panel?.node === fieldForm.closest('.sd-panel')) openFieldSettings(updated);
            });
          }
          return keepPanelDraft;
        } : undefined,
        async saveWorkdayCalendar(calendar) {
          if (!editable || disposed || state.isBusy() || panel?.node !== fieldForm.closest('.sd-panel')) {
            throw Error('当前无法保存自定义假期，请重新打开字段设置');
          }
          const saved = await state.saveWorkdayCalendar(calendar);
          if (!disposed) renderFieldChange();
          if (!saved) throw Error(state.getState().error);
        },
        listAttachmentAssets: options.listAttachmentAssets,
        uploadWatermarkLogo: options.uploadAttachment,
        personalTemplates,
        enterpriseTemplates,
        checkTemplateContext,
        useFieldTemplate(template) {
          checkTemplateContext();
          const live = readContext();
          if (live.table.fields.length >= SMART_DOCUMENT_LIMITS.fields) throw Error('当前数据表已达到字段数量上限');
          const applied = applyPersonalFieldTemplate(template, { tables: live.document.tables, tableId: live.table.id });
          if (applied.type !== 'formula') {
            openFieldSettings(undefined, applied);
            return;
          }
          const title = live.table.fields.some(item => item.title === applied.title)
            ? copiedFieldTitle(live.table.fields, applied.title) : applied.title;
          const created = addBlankFormula(live, title, applied);
          renderFieldChange();
          focusAddedField(live);
          openFieldSettings(created, undefined, undefined, applied);
        },
        getTables: () => state.getDocument().tables,
        getDocument: state.getDocument,
        getCurrentTable: () => state.getDocument().tables.find(table => table.id === c.table.id),
        quickCreateField: ({ type, title }) => {
          try {
            const live = readContext();
            if (disposed || !editable || state.isBusy() || isUploadingAttachments()
              || panel?.node !== fieldForm.closest('.sd-panel') || live.table.id !== c.table.id) {
              throw Error('当前无法创建来源字段，请重新打开字段设置');
            }
            state.apply([{ type: 'field:add', tableId: live.table.id, field: { type, title } }]);
            closePanel();
            renderFieldChange();
            focusAddedField(live);
          } catch (error) { report(error); }
        },
        createLookupLink: ({ title, tableId: targetTableId, viewId, multiple, bidirectional, filter, displayFieldIds }) => {
          const live = readContext();
          if (!editable || disposed || attachments.isBusy() || panel?.node !== fieldForm.closest('.sd-panel') || live.table.id !== c.table.id) {
            throw Error('当前设置无法创建关联字段，请检查编辑权限并重新打开设置');
          }
          if (live.table.fields.length + Number(!field) >= SMART_DOCUMENT_LIMITS.fields) {
            throw Error('当前数据表的字段容量不足，无法同时保存关联和引用字段');
          }
          const created = state.apply([{
            type: 'field:add', tableId: live.table.id, bidirectional,
            field: { type: 'recordLink', title, recordLinkSettings: { tableId: targetTableId, multiple,
              ...(viewId ? { viewId } : {}), ...(filter ? { filter } : {}), ...(displayFieldIds === undefined ? {} : { displayFieldIds }),
            } },
          }]).tables.find(table => table.id === live.table.id).fields.at(-1);
          renderFieldChange();
          return created;
        },
      });
      const active = panel;
      active.onDismiss = disposeFieldSettings;
      if (templateField) trackPanelDraft();
      if (formulaDraft) fieldForm.querySelector('[data-formula-edit]').click();
    }
    openFieldSettings(field, undefined, automationPreset);
  }
  function switchView(nextTableId, nextViewId) {
    if (panel?.kind === 'fields' && (tableId !== nextTableId || viewId !== nextViewId)) {
      if (panel.dirty) throw Error('字段显示设置尚未应用，请先应用或取消');
      closePanel();
    }
    if (['attachment-export', 'bulk-record-link-field', 'bulk-record-link'].includes(panel?.kind)) closePanel();
    attachmentBatch.close();
    clearButtonPrompts();
    setOwnerDetail('');
    tableId = nextTableId; viewId = nextViewId;
    selected.clear(); collapsed.clear(); month = ''; ganttStart = ''; render();
  }
  let latestViewSelection = 0;
  function selectView(nextTableId, nextViewId, validate) {
    const selection = ++latestViewSelection;
    let switched = false;
    const transition = guard(() => {
      if (validate && (selection !== latestViewSelection || validate() === false)) return;
      switchView(nextTableId, nextViewId);
      switched = true;
    });
    return validate ? transition.then(ok => ok && switched && selection === latestViewSelection) : transition;
  }
  function snapshotDetail() {
    return { detailId, detailOrigin, relatedDetail, fullscreen:!!element.querySelector('.sd-record-detail[data-detail-fullscreen]') };
  }
  function setRelatedDetail(next) {
    relatedDetail = next;
    if (panel?.relatedPickerScope && panel.relatedPickerScope !== next) closePanel();
  }
  function setOwnerDetail(recordId, origin) {
    const fullscreen = relatedDetail ? false : undefined;
    if (relatedDetail || !recordId) detailOrigin = undefined;
    detailId = recordId;
    if (origin) detailOrigin = origin;
    setRelatedDetail(undefined);
    return fullscreen;
  }
  function restorePreviousDetail() {
    const { previous } = relatedDetail;
    ({ detailId, detailOrigin } = previous);
    setRelatedDetail(previous.relatedDetail);
    return previous.fullscreen;
  }
  function restoreRelatedDetail() {
    const { restorePreview } = relatedDetail;
    render({ detailFullscreen:restorePreviousDetail() });
    restorePreview();
  }
  function renderDetail(fullscreen) {
    datePicker.dismiss();
    barcodeControls.dismiss();
    addressControls.close();
    const context = relatedDetail ? readRelatedContext(relatedDetail) : current();
    const host = element.querySelector('.sd-detail-host');
    attachments.dismissWithin(host);
    const record = context?.table.records.find(record => record.id === detailId);
    if (!record) {
      if (relatedDetail) {
        const previousFullscreen = restorePreviousDetail();
        if (detailId) return renderDetail(previousFullscreen);
      }
      detailId = ''; detailOrigin = undefined; host.innerHTML = ''; departmentControls.refresh(); return;
    }
    const { table, view, document } = context;
    fullscreen ??= !!host.querySelector('[data-detail-fullscreen]');
    const projection = projectSmartTable(document, { tableId:table.id, viewId:view.id, options: { hiddenFieldIds: [], filters: [], sorts: [], groups: [] } });
    const computed = projection.records.find(item => item.id === record.id);
    const linkPresentations = recordLinkPresentations(table, document.tables, table.fields);
    const fieldsById = new Map(projection.table.fields.map(field => [field.id, field]));
    const unavailableAutomationFields = smartAutomationUnavailableFields(document, projection.table);
    const personHints = tablePersonHints(projection.table, { includeAuthors:true });
    const fields = projection.table.fields.map(field => {
      const pending = state.input(table.id, record.id, field.id);
      const value = pending ? pending.raw : computed.values[field.id];
      const title = `<span data-detail-field="${esc(field.id)}">${esc(field.title)}${field.required ? '<b class="sd-required">*</b>' : ''}</span>`;
      if (field.type === 'parentRecord') return `<div>${title}${parentRecordMarkup(computed, value, table.id)}</div>`;
      if (field.type === 'automation') return `<div>${title}${automationStatusMarkup(field, computed, undefined, fieldsById, notificationsAvailable, unavailableAutomationFields.get(field.id), notificationsProjectInbox)}</div>`;
      if (field.type === 'address') {
        const attrs = `data-cell-record="${esc(record.id)}" data-cell-field="${esc(field.id)}"`;
        return `<div class="sd-address-form-field">${title}${addressCellMarkup(field, value, attrs, editable)}</div>`;
      }
      if (field.type === 'button') return `<div class="sd-detail-button">${title}${smartButtonMarkup(field, computed, editable, fieldsById, true)}</div>`;
      if (field.type === 'signature') {
        const attrs = editable ? `data-cell-record="${esc(record.id)}" data-cell-field="${esc(field.id)}"` : '';
        return `<div>${title}${signatureCellMarkup(value, attrs, editable)}</div>`;
      }
      if (field.type === 'email') {
        const attrs = `data-cell-record="${esc(record.id)}" data-cell-field="${esc(field.id)}"`;
        return `<div>${title}${emailCellMarkup(field, value, attrs, editable)}</div>`;
      }
      if (smartFieldSourceDeleted(field)) return `<div>${title}<small class="sd-note">${smartFieldSourceDeletedMessage}</small></div>`;
      if (field.type === 'recordLink') {
        const link = linkPresentations.get(field.id);
        const linkOwner = { tableId: table.id, recordId: record.id, fieldId: field.id };
        const attrs = `data-cell-record="${esc(record.id)}" data-cell-field="${esc(field.id)}"`;
        const control = editable && !isAutomaticRecordLink(field)
          ? recordLinkControl(field, value, link, attrs, record.id, table.id)
          : `<span class="sd-link-cell">${recordLinkMarkup(value, link.labels, link, linkOwner)}${recordLinkPreviewButton(field, value, linkOwner, link)}</span>`;
        return `<label>${title}${control}</label>`;
      }
      if (field.type === 'pageLink') {
        const attrs = `data-cell-record="${esc(record.id)}" data-cell-field="${esc(field.id)}"`;
        return `<label>${title}${pageLinkMarkup(value, {pageLinks: options.getPageLinks?.() ?? [], editable, attrs, field, recordId: record.id})}</label>`;
      }
      if (field.type === 'richText') {
        const attrs = `data-cell-record="${esc(record.id)}" data-cell-field="${esc(field.id)}"`;
        return `<div class="sd-detail-rich-text">${title}${richTextCellMarkup(field, value, attrs, editable)}</div>`;
      }
      if (field.type === 'attachment' || isSmartLookupField(field) && isSmartAttachmentList(value)) {
        const attrs = `data-cell-record="${esc(record.id)}" data-cell-field="${esc(field.id)}"`;
        return `<div class="sd-detail-attachment">${title}${attachmentDetailMarkup(field, value, attrs, editable && field.type === 'attachment')}</div>`;
      }
      if (field.type === 'url' && !editable) return `<div class="sd-detail-hyperlink">${title}${hyperlinkCellMarkup(field, value)}</div>`;
      const formulaError = formulaErrorMarkup(field, computed);
      if (formulaError) return `<label>${title}<output>${formulaError}</output></label>`;
      const control = editable || smartReadOnlyTypes.has(field.type) ? inputMarkup(field, value, `data-cell-record="${esc(record.id)}" data-cell-field="${esc(field.id)}"`, { recordCell: true, personHints }) : '';
      if (field.type === 'contact') return `<div class="sd-contact-entry">${title}${control || displayValue(field, value, undefined, undefined, personHints)}</div>`;
      return `<label>${title}${control || `<output>${field.type === 'rating' ? ratingDisplay(field, value) : esc(formatSmartValue(field,value))}</output>`}</label>`;
    }).join('');
    const children = detailChildrenMarkup(projection, record.id, canAddDetailChild(table, record.id));
    const closeLabel = relatedDetail?.backLabel ?? '关闭记录详情';
    const source = relatedDetail?.source;
    const from = source ? detailSourceMarkup(table, options.relationSourceUrl?.({ table }, source.viewId)) : '';
    const title = esc(linkedRecordDetailTitle(projection.table, computed));
    const previous = host.firstElementChild;
    const sameRecord = previous?.dataset.detailRecord === record.id && previous.dataset.detailTable === table.id;
    host.innerHTML = `<aside class="sd-record-detail" aria-label="记录详情" data-detail-table="${esc(table.id)}" data-detail-view="${esc(view.id)}" data-detail-record="${esc(record.id)}">
      <header><h3 class="sd-detail-title" title="${title}">${title}</h3>${button('detail-prev','↑','aria-label="上一条记录"')}${button('detail-next','↓','aria-label="下一条记录"')}${detailFullscreenButton()}${button('detail-close',relatedDetail?.backLabel ? '‹' : '×',`aria-label="${closeLabel}"`)}</header>
      <div class="sd-detail-fields">${from}${computed.issues?.length?`<p class="sd-error" data-smart-issue>${esc(computed.issues.map(i=>i.message).join('；'))}</p>`:''}${fields}${children}<details class="sd-history"><summary>创建与修改信息</summary><dl><dt>记录 ID</dt><dd>${esc(record.id)}</dd><dt>创建时间</dt><dd>${formatDate(record.createdAt)}</dd><dt>最后修改</dt><dd>${formatDate(record.updatedAt)}</dd><dt>创建人 / 修改人</dt><dd>${smartActorMarkup(record.createdBy, personHints) || '未记录'} / ${smartActorMarkup(record.updatedBy, personHints) || '未记录'}</dd></dl></details></div>
      <footer>${editable ? button('detail-apply','应用输入','class="sd-primary" data-write') : ''}${button('record-menu','记录操作',`data-record-id="${esc(record.id)}"`)}</footer>
    </aside>`;
    bindDetailTools(host.firstElementChild, table.fields, computed, sameRecord ? previous.detailFilter : null, id=>state.input(table.id, record.id, id));
    if (sameRecord && previous.querySelector('.sd-history')?.open) host.querySelector('.sd-history').open=true;
    presence?.schedule();
    loadSmartActorAvatars(host);
    if (relatedDetail) relatedControls.set(host.firstElementChild, relatedDetail);
    if (fullscreen) setDetailFullscreen(host.firstElementChild, true);
    departmentControls.refresh();
  }
  function formatDate(value) { return value && Number.isFinite(Date.parse(value)) ? esc(new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',dateStyle:'short',timeStyle:'short'}).format(new Date(value))) : '未记录'; }
  function canAddDetailChild(table, recordId) {
    return editable && inlineChildTables.has(table.id) && smartRecordHierarchy(table.records, []).canAddChild(recordId);
  }
  function insertRecord(table, values, index, parentId) {
    const before = new Set(table.records.map(record => record.id));
    state.apply([{ type:'record:add', tableId:table.id, record:{ values, ...(parentId ? { parentId } : {}) },
      ...(index !== undefined ? { index } : {}) }]);
    if (parentId) parentBranches(table.id).delete(parentId);
    return state.getDocument().tables.find(item => item.id === table.id).records.find(record => !before.has(record.id));
  }
  async function addRecord(defaults = {}, index, parentId, scope) {
    return guard(() => {
      const { table } = recordContext(scope);
      const added = insertRecord(table, defaults, index, parentId);
      if (!scope) return render({ detailFullscreen:setOwnerDetail(added?.id || '') });
      detailId = added?.id || '';
      setRelatedDetail(detailId ? { ...scope, recordId:detailId } : undefined);
      render();
    });
  }
  function addGroupRecord(target) {
    const key = target.dataset.groupKey, origin = `${tableId}/${viewId}`;
    return guard(() => {
      const { document, table, options } = current();
      if (`${tableId}/${viewId}` !== origin) throw Error('当前视图已改变，请重新选择分组');
      const { groups } = projectView(document, { tableId, viewId, search, options });
      const findPath = (items, path = []) => {
        for (const group of items) {
          const next = [...path, group];
          if (group.key === key) return next;
          const found = findPath(group.children ?? [], next);
          if (found) return found;
        }
      };
      const path = findPath(groups);
      if (!path) throw Error('当前分组已改变，请重新选择分组');
      const fields = new Map(table.fields.map(field => [field.id, field]));
      const defaults = Object.fromEntries(path.flatMap(({ fieldId, value, records }) => {
        const field = fields.get(fieldId);
        if (!field || field.unique || smartReadOnlyTypes.has(field.type) || smartFieldSourceDeleted(field) || isAutomaticRecordLink(field)) return [];
        if (field.type === 'contact' && typeof value === 'string') {
          return [[fieldId, records[0]?.values[fieldId]?.filter(person => person.id === value) ?? []]];
        }
        return [[fieldId, field.type === 'multiSelect' && typeof value === 'string' ? [value] : value ?? null]];
      }));
      const ids = new Set(path.at(-1).records.map(record => record.id));
      const index = table.records.findLastIndex(record => ids.has(record.id)) + 1;
      const added = insertRecord(table, defaults, index);
      render({ detailFullscreen:setOwnerDetail(added?.id || '') });
    });
  }
  function showExternalRecord(resourceId, sourceTableId, sourceViewId, recordId, trigger, wps = false, restorePreview) {
    const resolve = wps ? options.resolveWpsRelationSource : options.resolveRelationSource;
    return showSourceRecord(resolve?.(resourceId), sourceTableId, sourceViewId, recordId, {
      trigger, restorePreview, documentSource: { resourceId, wpsSource:wps },
      ...(wps ? { wpsSourceId: resourceId, readRuntimeDocument: () => resolve(resourceId) } : {}),
    });
  }
  function showSourceRecord(document, sourceTableId, sourceViewId, recordId, { trigger, wpsSourceId, readRuntimeDocument, documentSource, restorePreview }) {
    const table = document?.tables.find(item => item.id === sourceTableId);
    if (!table || recordId && !table.records.some(item => item.id === recordId)) throw Error('关联来源或记录已不存在');
    setSmartRelationSources(document, options.resolveRelationSource, options.resolveWpsRelationSource);
    const view = table.views.find(item => item.id === sourceViewId) ?? table.views[0];
    const body = renderSmartDocument(document, { tableId: table.id, viewId: view.id, initialRecordId: recordId, runtimeOnly: !!readRuntimeDocument });
    let cleanup;
    const form = openPanel({ title: recordId ? '来源记录' : table.title, body }, null, 'external-record', { wide: true, trigger, onDismiss() {
      refreshExternalPersonInfo = undefined;
      refreshExternalRelations = undefined;
      externalWpsSourceId = undefined;
      cleanup?.();
      if (restorePreview) win.queueMicrotask(restorePreview);
    } });
    if (wpsSourceId) externalWpsSourceId = wpsSourceId;
    cleanup = mountSmartDocumentViews(form, { resolveRelationSource: options.resolveRelationSource, readViewerContactId, documentSource,
      relationSourceUrl: options.relationSourceUrl,
      backFromInitialRecord: restorePreview && { label:'返回已关联的记录', restore() { closePanel(); return true; } },
      resolveWpsRelationSource: options.resolveWpsRelationSource, readPersonInfo: personInfo?.value,
      readRuntimeDocument, wpsCloudFiles: options.wpsCloudFiles, workbookPreview: options.workbookPreview, documentPreview: options.documentPreview });
    panel.refreshViewer = cleanup.refreshViewer;
    panel.refreshAttachmentAccess = cleanup.refreshAttachmentAccess;
    refreshExternalPersonInfo = cleanup?.refreshPersonInfo;
    if (documentSource) refreshExternalRelations = cleanup.refreshRelationSources;
    return form.querySelector('[data-reader-detail-close], [data-reader-table]');
  }
  async function openNotificationRecord(notice, active) {
    const resolve = () => {
      const target = options.resolveNotificationRecord(notice);
      if (!target) throw Error('通知中的来源或记录已不存在');
      return target;
    };
    if (isUploadingAttachments()) throw Error('附件正在上传，请等待上传完成');
    if (panel?.dirty) throw Error('请先应用或取消当前设置，再打开通知记录');
    let target = resolve();
    if (target.isCurrentSource) {
      choiceCells.commit();
      await state.flush();
      if (disposed || !active()) return;
      target = resolve();
      if (panel?.dirty) throw Error('请先应用或取消当前设置，再打开通知记录');
      const table = state.getDocument().tables.find(item => item.id === target.tableId);
      if (table?.records.some(record => record.id === target.recordId)) {
        closePanel();
        if (table.id !== tableId) switchView(table.id, table.views[0].id);
        renderDetail(setOwnerDetail(target.recordId, { recordId:target.recordId, action:'record-menu', fallback:element.querySelector('[data-smart-notifications-open]') }));
        return element.querySelector('.sd-record-detail [data-action=detail-close]');
      }
    }
    const trigger = element.querySelector('[data-smart-notifications-open]');
    return showSourceRecord(target.document, target.tableId, undefined, target.recordId, { trigger });
  }
  function showNestedRecordDetail(table, view, recordId, restorePreview, { backLabel, refreshGrid = false, source } = {}) {
    setRelatedDetail({ tableId: table.id, viewId: view.id, recordId, previous: snapshotDetail(), restorePreview, backLabel, source });
    detailId = recordId;
    detailOrigin = undefined;
    if (refreshGrid) render();
    else renderDetail();
    return element.querySelector('.sd-record-detail [data-action=detail-close]');
  }
  function showDetailChild(scope, childId) {
    const parentId = detailId, sourceSelection = latestViewSelection;
    return guard(() => {
      if (detailId !== parentId || relatedDetail !== scope || latestViewSelection !== sourceSelection) return;
      const { table, view } = recordContext(scope);
      const parentIndex = table.records.findIndex(record => record.id === parentId);
      if (parentIndex < 0) return;
      const adding = childId === undefined;
      if (adding) {
        if (!canAddDetailChild(table, parentId)) return;
        childId = insertRecord(table, {}, parentIndex + 1, parentId).id;
      } else if (!table.records.some(record => record.id === childId && record.parentId === parentId)) {
        throw Error('子记录已改变，请重新打开');
      }
      const close = showNestedRecordDetail(table, view, childId, () => {
        const detail = element.querySelector('.sd-record-detail');
        if (!detail) return;
        const link = [...detail.querySelectorAll('[data-action=detail-child-open]')].find(control => control.dataset.recordId === childId);
        (link ?? detail.querySelector('[data-action=detail-close]'))?.focus();
      }, { backLabel: '返回父记录', refreshGrid: adding, source:scope?.source });
      if (adding) {
        const detail = element.querySelector('.sd-record-detail');
        const input = detail?.querySelector('input[data-cell-record]:enabled:not([type=hidden]), textarea[data-cell-record]:enabled');
        (input ?? close)?.focus();
      } else close?.focus({ preventScroll: true });
    });
  }
  let latestLinkLabel = 0;
  function showLinkedRecordLabel(trigger) {
    const origin = { ...trigger.dataset };
    const fromDetail = Boolean(trigger.closest('.sd-record-detail'));
    const ownerView = latestViewSelection, previousScope = relatedDetail, previousDetail = detailId;
    const request = ++latestLinkLabel;
    return guard(() => {
      if (latestLinkLabel !== request || latestViewSelection !== ownerView || relatedDetail !== previousScope || detailId !== previousDetail) return;
      const fresh = projectSmartLinkedRecords(state.getDocument(), {
        tableId: origin.linkOwnerTable, recordId: origin.linkOwnerRecord, fieldId: origin.linkOwnerField,
      });
      if (!fresh || fresh.resourceId || fresh.target.id !== origin.recordTableId || !fresh.records.some(record => record.id === origin.recordId)) {
        throw Error('关联记录已改变，请重新打开');
      }
      const view = fresh.target.views.find(item => item.id === fresh.field.recordLinkSettings?.viewId) ?? fresh.target.views[0];
      const container = fromDetail ? '.sd-detail-host' : '.sd-stage';
      closePanel();
      showNestedRecordDetail(fresh.target, view, origin.recordId, () => {
        const opener = findRecordLinkLabel(element.querySelector(container), origin);
        (opener ?? element.querySelector(fromDetail ? '.sd-record-detail [data-action=detail-close]' : '.sd-tab-list [aria-current=true]'))
          ?.focus({ preventScroll: true });
      }, { source:{ viewId:linkedRecordSourceViewId(fresh.field) } })?.focus({ preventScroll: true });
    });
  }
  function showLinkedRecords(trigger, previewState, origin = trigger.dataset) {
    const { recordTableId, fieldId, recordId } = origin;
    let { document } = current();
    const ownerTable = document.tables.find(item => item.id === recordTableId);
    const field = ownerTable?.fields.find(item => item.id === fieldId && item.type === 'recordLink');
    if (!field) throw Error('关联字段已不存在');
    const form = trigger.closest('[data-record-form]');
    const nested = trigger.closest('[data-record-link-create-dialog]');
    let ownerId = recordId, draftIds;
    if (form && isAutomaticRecordLink(field)) {
      const values = parseRecordForm(ownerTable, readRecordForm(form));
      const draft = projectSmartRecordDraft(document, ownerTable.id, values, { actor: state.getActor(), actorContact: state.getActorContact() });
      document = draft.document;
      ownerId = draft.record.id;
    } else if (form || nested) {
      const selector = `[${form ? 'data-form-field' : 'data-record-create-field'}="${win.CSS.escape(fieldId)}"]`;
      const input = (form ?? nested).querySelector(selector);
      if (!input) throw Error('当前表单已改变，请重新打开预览');
      draftIds = parseSmartInput(field, input.value) ?? [];
    }
    const projection = projectSmartLinkedRecords(document, { tableId: ownerTable.id, recordId: ownerId, fieldId, draftIds });
    if (!projection) throw Error('关联来源已改变，请重新打开预览');
    const scopedView = projection.target.views.find(view => view.id === field.recordLinkSettings?.viewId);
    const destination = async (destinationId, _targetTableId, savedPreview) => {
      if (disposed) return false;
      const restorePreview = savedPreview && !field.recordLinkSettings?.reciprocalFieldId ? () => {
        try { reopen(savedPreview); }
        catch (error) { report(error); }
      } : undefined;
      if (projection.resourceId) return showExternalRecord(projection.resourceId, projection.target.id, scopedView?.id, destinationId, trigger,
        !!field.recordLinkSettings?.wpsSource, restorePreview);
      const source = state.getDocument().tables.find(item => item.id === projection.target.id);
      if (!source) throw Error('来源数据表已不存在');
      if (destinationId && !source.records.some(record => record.id === destinationId)) throw Error('关联记录已不存在');
      const view = source.views.find(item => item.id === scopedView?.id) ?? source.views[0];
      if (destinationId && !form && !nested) {
        const fromDetail = !!trigger.closest('.sd-record-detail');
        const isCurrentPreview = linkedRecords;
        let opened = false;
        const ok = await guard(() => {
          if (linkedRecords !== isCurrentPreview) return;
          const fresh = projectSmartLinkedRecords(state.getDocument(), { tableId: recordTableId, recordId, fieldId });
          if (!fresh || fresh.resourceId || fresh.target.id !== source.id || !fresh.records.some(item => item.id === destinationId)) {
            throw Error('关联记录已改变，请重新打开');
          }
          const targetView = fresh.target.views.find(item => item.id === view.id) ?? fresh.target.views[0];
          showNestedRecordDetail(fresh.target, targetView, destinationId, () => {
            const identity = [recordTableId, recordId, fieldId].map(id => win.CSS.escape(id));
            const area = fromDetail ? '.sd-detail-host' : '.sd-stage';
            const opener = element.querySelector(`${area} [data-action=record-link-preview][data-record-table-id="${identity[0]}"][data-record-id="${identity[1]}"][data-field-id="${identity[2]}"]`);
            if (opener) {
              opener.focus({ preventScroll: true });
              try { showLinkedRecords(opener, savedPreview); }
              catch (error) { report(error); }
            } else element.querySelector('.sd-tab-list [aria-current=true]')?.focus({ preventScroll: true });
          }, { source:{ viewId:linkedRecordSourceViewId(fresh.field) } });
          opened = true;
        });
        if (!ok) throw Error(state.getState().error || '无法打开关联记录');
        return opened && element.querySelector('.sd-record-detail [data-action=detail-close]');
      }
      if (!await selectView(source.id, view.id)) throw Error(state.getState().error || '无法打开来源数据表');
      if (!destinationId) return element.querySelector('.sd-tab-list [aria-current=true]');
      detailOrigin = { recordId: destinationId, action: 'record-detail' };
      detailId = destinationId;
      renderDetail();
      return element.querySelector('.sd-record-detail [data-action=detail-close]');
    };
    linkedRecords?.close({ restoreFocus: false });
    const canNavigate = !nested && (!form || !state.getDraft(`form:${ownerTable.id}`));
    const canAdd = editable && !form && !nested && isManualOneWayRecordLink(field)
      && Boolean(trigger.closest('.sd-link-cell')?.querySelector('[data-action=record-link-pick]'));
    const initialTableId = tableId, initialViewId = viewId;
    const previewHost = trigger.closest('.sd-detail-host') ?? element.querySelector('.sd-stage');
    const findPreviewTrigger = () => [...(previewHost?.querySelectorAll('[data-action=record-link-preview]') ?? [])].find(button =>
      button.dataset.recordId === recordId && button.dataset.fieldId === fieldId && button.dataset.recordTableId === recordTableId);
    const findPickerTrigger = () => [...(previewHost?.querySelectorAll('[data-action=record-link-pick]') ?? [])].find(button =>
      button.dataset.recordId === recordId && button.dataset.fieldId === fieldId);
    const resolveTrigger = () => findPreviewTrigger() ?? (canAdd ? findPickerTrigger() : undefined);
    const reopen = savedPreview => {
      if (disposed || panel || linkedRecords || tableId !== initialTableId || viewId !== initialViewId) return;
      const currentTrigger = resolveTrigger();
      if (currentTrigger) showLinkedRecords(currentTrigger, savedPreview, origin);
    };
    async function addMore(savedPreview) {
      const previous = linkedRecords;
      const addTrigger = findPickerTrigger();
      if (!editable || !addTrigger?.isConnected) throw Error('关联记录或编辑权限已改变');
      let limitMessage;
      const opened = await handleAction('record-link-pick', addTrigger, {
        onLimit(message) { limitMessage = message; },
        beforeOpen() {
          if (linkedRecords !== previous || !editable || !addTrigger.isConnected) throw Error('关联记录或编辑权限已改变');
          previous.close({ restoreFocus: false });
        },
        onDismiss() {
          win.queueMicrotask(() => {
            try { reopen(savedPreview); }
            catch (error) { report(error); }
          });
        },
      });
      if (limitMessage) throw Error(limitMessage);
      if (!opened) throw Error(state.getState().error || '无法打开关联选择器');
      return false;
    }
    async function removeLink(destinationId) {
      const previous = linkedRecords;
      const ok = await guard(() => {
        if (!editable || linkedRecords !== previous || tableId !== initialTableId || viewId !== initialViewId) {
          throw Error('关联记录或编辑权限已改变');
        }
        const fresh = projectSmartLinkedRecords(state.getDocument(), { tableId:recordTableId, recordId, fieldId });
        if (!fresh || !isManualOneWayRecordLink(fresh.field) || fresh.target.id !== projection.target.id
          || fresh.resourceId !== projection.resourceId || !!fresh.field.recordLinkSettings?.wpsSource !== !!field.recordLinkSettings?.wpsSource
          || !fresh.records.some(item => item.id === destinationId)) {
          throw Error('关联记录已改变，请重新打开');
        }
        const record = fresh.owner.records.find(item => item.id === recordId);
        state.apply([{ type:'record:update', tableId:recordTableId, recordId, values:{
          [fieldId]:record.values[fieldId].filter(id => id !== destinationId),
        } }]);
        render();
      });
      if (!ok) throw Error(state.getState().error || '无法解除关联');
      return true;
    }
    const cloudId = field.recordLinkSettings?.wpsSource && projection.resourceId;
    const reader = cloudId && options.wpsRelationSources;
    const info = reader?.info?.(cloudId);
    const refreshLifetime = info && new win.AbortController();
    const cloudSource = info && { ...info, readLabel:formatWpsRelationUpdate(info.readAt) };
    async function refreshPreview(savedPreview) {
      const previous = linkedRecords;
      await reader.refreshSource(cloudId, { signal:refreshLifetime.signal });
      if (linkedRecords === previous) {
        previous.close({ restoreFocus:false });
        reopen(savedPreview);
      }
      return false;
    }
    linkedExternalSource = projection.resourceId ? {
      document:projection.targetDocument,
      readDocument: () => resolveSmartRelationTarget(document, field, recordTableId)?.document,
      reopen,
    } : undefined;
    const sourceUrl = canNavigate && !field.recordLinkSettings?.reciprocalFieldId
      ? options.relationSourceUrl?.({ table:projection.target, resourceId:projection.resourceId, wpsSource:field.recordLinkSettings?.wpsSource })
      : undefined;
    linkedRecords = openSmartLinkedRecords(element, { ...projection, tables: (projection.targetDocument ?? document).tables }, {
      trigger, resolveTrigger, previewState, sourceUrl, onClose: () => { refreshLifetime?.abort(); linkedRecords = undefined; linkedExternalSource = undefined; },
      ...(canNavigate ? { onSource: () => destination(), onRecord: destination } : {}),
      ...(canAdd ? { onAdd: addMore, onRemove: removeLink } : {}),
      ...(cloudSource ? { cloudSource, onRefresh:refreshPreview } : {}),
    });
  }
  function openRecordMenu(recordId, scope) {
    const { table } = recordContext(scope); if (!table.records.some(r=>r.id===recordId)) return;
    const print = table.printTemplates?.some(smartPrintTemplateHasContent)
      ? button('record-print', '打印记录', `data-record-id="${esc(recordId)}"`) : '';
    const form = openPanel({ title:'记录操作', body:`<div class="sd-menu-list"${scope ? ' data-related-record-action' : ''}>${button('record-detail','展开记录',`data-record-id="${esc(recordId)}"`)}${button('record-copy','复制记录 TSV',`data-record-id="${esc(recordId)}"`)}${print}${editable ? ['record-insert-above','record-insert-below','record-duplicate','record-sub','record-remove'].map((action,i)=>button(action,['上方插入','下方插入','复制并插入','添加子记录','删除记录'][i],`data-record-id="${esc(recordId)}"${i===4?' class="sd-danger"':''}`)).join('') : ''}</div>` }, null,'record-menu');
    if (scope) relatedControls.set(form.querySelector('[data-related-record-action]'), scope);
  }
  function openRecordContextMenu(recordId, row, point) {
    const { table, view } = current();
    if (!table.records.some(record => record.id === recordId)) return;
    const choices = [{ value:'record-detail', label:'展开记录' }, { value:'record-copy', label:'复制记录 TSV' }];
    if (table.printTemplates?.some(smartPrintTemplateHasContent)) choices.push({ value:'record-print', label:'打印记录' });
    if (editable) choices.push({ value:'record-insert-above', label:'上方插入' }, { value:'record-insert-below', label:'下方插入' },
      { value:'record-duplicate', label:'复制并插入' }, { value:'record-sub', label:'添加子记录' }, { value:'record-remove', label:'删除记录', danger:true });
    const anchor = row.querySelector('[data-action=record-menu], [data-action=record-detail]') ?? row;
    const actionTarget = owner.createElement('button');
    actionTarget.dataset.recordId = recordId;
    dismissMenu?.();
    dismissMenu = openSmartMenu(element, anchor, '记录操作', choices, action => {
      if (!row.isConnected || tableId !== table.id || viewId !== view.id) return;
      void handleAction(action, actionTarget).catch(report);
    }, { point });
  }
  function exportCell(record, field, linkPresentations) {
    const value = record.values[field.id];
    if (['signature', 'address'].includes(field.type) || isSmartPersonMetadataField(field)) return formatSmartValue(field, value);
    if (field.type === 'contact') return (value || []).map(person => person.name || person.id).join(',');
    if (field.type === 'recordLink') return (value || []).map(id => recordLinkLabel(linkPresentations.get(field.id), id)).join(',');
    if (['richText', 'attachment', 'invoiceRecognition', 'ocrRecognition', 'documentExtraction'].includes(field.type) || isSmartLookupField(field)) return formatSmartValue(field, value);
    if (field.type === 'url') return smartHyperlinkAddress(value);
    if (field.type === 'cascade') return smartCascadeText(field.cascadeSettings, value, true);
    return String(Array.isArray(value) ? value.join(',') : value ?? '');
  }
  async function copyRecords(ids, scope) {
    const { document, table, view, options } = recordContext(scope);
    const projection = projectView(document, { tableId:table.id, viewId:view.id, options:scope ? { ...options, filters:[] } : options });
    const rows = projection.records.filter(record => ids.includes(record.id));
    const labels = recordLinkPresentations(projection.table, document.tables, projection.fields);
    const text = rows.map(record=>projection.fields.map(field=>exportCell(record, field, labels).replace(/[\t\r\n]/g,' ')).join('\t')).join('\n');
    try { await win.navigator.clipboard.writeText(text); } catch { openPanel({title:'复制 TSV',body:`<textarea rows="10" readonly autofocus>${esc(text)}</textarea>`},null); element.querySelector('.sd-panel textarea').select(); }
  }
  function exportJson() { const pending=state.pending(),drafts=state.drafts(),hasDraft=pending.length||Object.keys(drafts).length,payload=hasDraft?{format:'wenshu-smart-draft',document:state.getDocument(),pending,drafts}:state.getDocument(); download(owner,`${title}${hasDraft?'.草稿':''}.json`,JSON.stringify(payload,null,2),'application/json;charset=utf-8'); }
  function exportCsv() {
    const c=current(), p=projectView(c.document,{tableId,viewId,search,options:c.options}), cell=value=>`"${String(Array.isArray(value)?value.join(','):value??'').replace(/^[=+@-]/,"'$&").replace(/"/g,'""')}"`;
    const labels = recordLinkPresentations(p.table, c.document.tables, p.fields);
    const text=[p.fields.map(f=>cell(f.title)).join(','),...p.records.map(r=>p.fields.map(f=>cell(exportCell(r,f,labels))).join(','))].join('\r\n'); download(owner,`${title}-${c.table.title}.csv`,'\uFEFF'+text,'text/csv;charset=utf-8');
  }
  function captureExportView(target) {
    const context = current(), originSearch = search;
    const table = context.document.tables.find(item => item.id === (target.dataset.tableId || context.table.id));
    const view = table?.views.find(item => item.id === (target.dataset.viewId || context.view.id));
    if (!view) throw Error('当前导出的表格视图已不存在');
    const viewOptions = state.viewOptions(table.id, view.id);
    const projection = projectSmartTable(context.document, { tableId:table.id, viewId:view.id, options:viewOptions,
      viewerContactId:context.viewerContactId, search:table.id === context.table.id && view.id === context.view.id ? originSearch : '' });
    return { context, table, view, viewOptions, projection, originSearch, name:`${title}-${table.title}-${view.title}` };
  }
  async function createViewWorkbook({ context, table, projection }, signal) {
    const labels = recordLinkPresentations(table, context.document.tables, projection.fields);
    const rows = [projection.fields.map(field => field.title), ...projection.records.map(record => projection.fields.map(field => {
      const value = record.values[field.id];
      if (typeof value === 'number' || typeof value === 'boolean') return value;
      return exportCell(record, field, labels) || null;
    }))];
    const { exportSpreadsheetRows } = await import('./spreadsheet-io.js');
    return exportSpreadsheetRows(rows, { signal });
  }
  async function exportXlsx(target) {
    if (target.disabled) return;
    target.disabled = true;
    try {
      const snapshot = captureExportView(target);
      const { bytes, mime } = await createViewWorkbook(snapshot);
      if (disposed || !target.isConnected) return;
      if (readViewerContactId() !== snapshot.context.viewerContactId) throw Error('当前查看者已改变，请重新导出');
      download(owner, `${snapshot.name}.xlsx`, bytes, mime);
    } catch (error) {
      if (!disposed) report(error);
    } finally { target.disabled = false; }
  }
  function attachmentExportActions(ids = '') {
    return options.exportAttachments ? button('export-view-zip', '压缩包（带附件）', ids)
      + button('export-attachments', '批量导出附件', ids) : '';
  }
  function openAttachmentExport(target, includeWorkbook = false) {
    if (!options.exportAttachments) return;
    const snapshot = captureExportView(target);
    const { context, table, view, viewOptions, projection, originSearch } = snapshot;
    const access = includeWorkbook ? options.workbookPreview?.captureAccess?.() : undefined;
    const expectedOptions = JSON.stringify(viewOptions);
    const expectedDocument = includeWorkbook ? JSON.stringify(context.document) : undefined;
    const [firstField] = projection.fields;
    const attachmentFields = projection.fields.filter(field => field.type === 'attachment' || isSmartLookupField(field));
    const links = firstField?.type === 'recordLink'
      ? recordLinkPresentations(table, context.document.tables, [firstField]) : null;
    const files = [];
    for (const record of projection.records) {
      const recordTitle = !firstField ? '' : links ? exportCell(record, firstField, links) : formatSmartValue(firstField, record.values[firstField.id]);
      for (const field of attachmentFields) {
        const attachments = record.values[field.id];
        if (isSmartAttachmentList(attachments)) for (const file of attachments) files.push({ ...file, recordId: record.id, recordTitle });
      }
    }
    const fieldName = esc(firstField?.title || '首字段');
    const controller = new AbortController();
    const namingOptions = includeWorkbook && !files.length ? '<p class="sd-note">当前视图没有附件，压缩包仅包含 Excel。</p>'
      : `<fieldset class="sd-radio-list sd-attachment-export-naming"><legend>选择附件命名方式</legend>
        <label><input type="radio" name="attachmentNaming" value="record-and-name" checked autofocus>${fieldName} + 附件名称</label>
        <label><input type="radio" name="attachmentNaming" value="record-only">${fieldName}</label>
        ${includeWorkbook ? '<label><input type="radio" name="attachmentNaming" value="original-name">附件名称</label>' : ''}
        </fieldset>`;
    openPanel({ title: includeWorkbook ? '压缩包（带附件）' : '导出为压缩文件', submit: '确定', exportDraft: false,
      body: `${namingOptions}<p data-attachment-export-status role="status" class="sd-note" hidden></p>`,
    }, async form => {
      const submit = form.querySelector('button[type=submit]');
      if (submit.disabled) return;
      const check = () => {
        if (disposed || !form.isConnected || tableId !== context.table.id || viewId !== context.view.id || search !== originSearch) {
          throw Error('当前导出的表格视图已关闭或切换');
        }
        if (readViewerContactId() !== context.viewerContactId) throw Error('当前查看者已改变，请重新导出');
        access?.();
      };
      const checkView = () => {
        check();
        if (!includeWorkbook) return;
        if (JSON.stringify(state.getDocument()) !== expectedDocument
          || JSON.stringify(state.viewOptions(table.id, view.id)) !== expectedOptions) {
          throw Error('导出的数据或视图设置已改变，请重新导出');
        }
      };
      const naming = form.elements.attachmentNaming?.value;
      const choices = form.querySelector('fieldset');
      const status = form.querySelector('[data-attachment-export-status]');
      submit.disabled = true;
      choices?.setAttribute('disabled', '');
      status.hidden = false;
      try {
        checkView();
        let workbook;
        if (includeWorkbook) {
          status.textContent = '正在生成 Excel…';
          const { bytes, mime } = await createViewWorkbook(snapshot, controller.signal);
          checkView();
          workbook = new Blob([bytes], { type:mime });
        }
        status.textContent = '正在准备附件…';
        const blob = await options.exportAttachments(files, check, (index, total) => {
          status.textContent = `正在准备附件 ${index} / ${total}`;
        }, { naming, signal:controller.signal, ...(workbook ? { workbook } : {}) });
        checkView();
        download(owner, includeWorkbook ? `${snapshot.name}.zip` : `${title}-${view.title}-附件.zip`, blob, 'application/zip');
        closePanel();
        state.announce(includeWorkbook ? '表格与附件 ZIP 已生成' : '附件 ZIP 已生成');
      } catch (error) {
        if (form.isConnected) status.textContent = error.message;
      } finally {
        if (form.isConnected) {
          submit.disabled = false;
          choices?.removeAttribute('disabled');
        }
      }
    }, 'attachment-export', { trigger: panel?.trigger || target, onDismiss: () => controller.abort() });
  }
  async function save({ includeContactReminders = true } = {}) {
    win.clearTimeout(autosaveTimer);
    autosaveTimer = undefined;
    if (autosaveInFlight && !await autosaveInFlight) return false;
    if (hasOpenRichText()) { report(Error('请先关闭富文本编辑窗口，再保存表格')); return false; }
    if (isUploadingAttachments()) { report(Error('附件正在上传，请等待上传完成再保存')); return false; }
    barcodeControls.dismiss(); datePicker.dismiss(); addressControls.close(); choiceCells.commit(); contactPicker.dismiss();
    const result = await state.save({ includeContactReminders });
    personInfo?.refresh();
    if (!disposed) { if (result) render(); else updateStatus(); }
    return result;
  }
  const hasPendingSettings = () => panel?.dirty || panel?.node.querySelector('[data-lookup-create-dirty], [data-choice-batch-dirty], [data-print-text-dirty]');
  async function requestClose() {
    if(disposed) return true;
    choiceCells.commit();
    if(state.isBusy()||isUploadingAttachments()||closePending) { report(Error('正在上传、保存或等待关闭处理，请稍后')); return false; }
    if(hasPendingSettings()) { report(Error('设置有未提交修改，请先确定或取消设置')); return false; }
    if(await options.beforeClose?.()===false) return false;
    if(autosave && state.hasCompletedChanges()) await saveCompletedEdits();
    if(state.isDirty()) {
      closePending=true;
      return new Promise(resolve=>{
        openPanel({title:'有未保存的修改',body:`<p>关闭会丢弃当前本地草稿${state.pending().length?'和未提交输入':''}。</p><div class="sd-button-row">${button('close-export','导出草稿 JSON')}${editable?button('close-save','保存并关闭','class="sd-primary"'):''}${button('close-discard','放弃并关闭','class="sd-danger"')}</div>`},null,'close',{resolve});
      });
    }
    destroy(); options.onClose?.(); return true;
  }
  function destroy() {
    if (disposed) return;
    win.clearTimeout(autosaveTimer);
    win.clearTimeout(deferredTimer);
    stopFlow?.();
    presence?.destroy();
    detachAutomationStatusTooltips();
    clearButtonPrompts();
    dateValueFilters.destroy();
    for (let active = panel; active; active = active.parentPanel) active.onDismiss?.();
    personInfo?.destroy(); notificationsUi?.destroy(); contactReminderUi?.destroy(); resetAutomationDraftReminder(); recipientLifetime.abort(); clearCellFeedback(); headerColorPopover?.close();gridFieldPopover?.close(); linkedRecords?.close({ restoreFocus: false });stopFreezing?.();stopFittingLinks?.();columnDrag.cancel();parentDrag.destroy();signatureControls.destroy(); emailControls.destroy(); dismissMenu?.();choiceCells.destroy();contactPicker.destroy();departmentControls.destroy();personFilters.destroy();timePicker.destroy();datePicker.destroy();detachIdCardFeedback();detachRating();detachProgress();barcodeControls.destroy();addressControls.destroy();detachRichText();hyperlinkControls.destroy();cascadeCells.destroy();attachmentBatch.close();attachments.destroy();activeResize?.cancel();disposed=true;clearTimeout(renderTimer);win.clearTimeout(formPreviewTimer);state.destroy();win.removeEventListener('beforeunload',beforeUnload);element.remove();
  }
  const beforeUnload=event=>{if(choiceCells.isDirty()||state.isDirty()||state.isBusy()||isUploadingAttachments()||hasPendingSettings()){event.preventDefault();event.returnValue='';}};
  win.addEventListener('beforeunload',beforeUnload);

  function renderWithCellFocus() {
    const active = owner.activeElement;
    if (!active?.matches('input[data-cell-record][data-cell-field], textarea[data-cell-record][data-cell-field], select[data-cell-record][data-cell-field]')) {
      render();
      return;
    }
    const scope = active.closest('.sd-detail-fields') ? '.sd-detail-fields' : '.sd-stage';
    const recordId = win.CSS.escape(active.dataset.cellRecord), fieldId = win.CSS.escape(active.dataset.cellField);
    const [start, end, direction] = [active.selectionStart, active.selectionEnd, active.selectionDirection];
    render();
    const next = element.querySelector(`${scope} ${active.tagName.toLowerCase()}[data-cell-record="${recordId}"][data-cell-field="${fieldId}"]`);
    if (next?.type !== active.type || next.disabled) return;
    next.focus({ preventScroll: true });
    if (Number.isInteger(start) && Number.isInteger(end)) next.setSelectionRange(start, end, direction);
  }

  let runningSmartButton = false;
  async function openFormPublication(target) {
    const request = options.formPublication;
    if (!request) throw Error('当前智能表格不支持独立表单分享');
    const controller = new win.AbortController();
    const signal = controller.signal;
    const form = openPanel({ title: '表单分享', body: '<div data-smart-form-share>正在读取分享设置…</div>' }, null,
      'form-publication', { onDismiss: () => controller.abort() });
    const opened = panel;
    const body = form.querySelector('[data-smart-form-share]');
    const footer = form.querySelector('footer');
    const alive = () => !disposed && !signal.aborted && panel === opened;
    const supportedTypes = new Set(['text', 'longText', 'number', 'email', 'date', 'time', 'checkbox', 'select', 'multiSelect', 'barcode', 'attachment', 'signature', 'rating']);
    const choiceTypes = new Set(['select', 'multiSelect']);
    const questionFields = () => {
      const table = state.getDocument().tables.find(item => item.id === target.tableId);
      const view = table?.views.find(item => item.id === target.viewId && item.type === 'form');
      if (!view) return [];
      const fields = new Map(table.fields.map(field => [field.id, field]));
      const hidden = new Set(view.options.hiddenFieldIds ?? []);
      const order = [...new Set([...(view.options.fieldOrder ?? []), ...fields.keys()])];
      return order.map(id => fields.get(id)).filter(field =>
        field && !hidden.has(field.id) && (supportedTypes.has(field.type) || linkById.has(field.id)) && !field.choiceReference
        && !field.barcodeScanOnly && (!choiceTypes.has(field.type) || field.options.length));
    };
    let currentSettings;
    let busy = false;
    let questionById = new Map(), outputById = new Map(), linkById = new Map();
    let initialOutputs = new Set(), displayedAudience;
    const outputsByAudience = new Map();
    const outputControls = () => [...body.querySelectorAll('[name=formShareOutput]')];
    const checkedOutputIds = () => outputControls().filter(control => control.checked).map(control => control.value);
    const checkedLinkIds = () => new FormData(form).getAll('formShareQuestion').filter(id => linkById.has(id));
    const linksNeedApproval = ids => {
      if (!ids.length) return false;
      const initial = (currentSettings.questionIds ?? []).filter(id => linkById.has(id));
      return currentSettings.linksRequireApproval || form.elements.formShareAudience.value !== (currentSettings.audience ?? 'project')
        || ids.length !== initial.length || ids.some(id => !initial.includes(id));
    };
    function syncLinks() {
      const approval = body.querySelector('[data-share-link-approval]');
      if (!approval) return;
      const ids = checkedLinkIds();
      approval.hidden = !linksNeedApproval(ids);
      approval.querySelector('[data-share-link-notice]').textContent = form.elements.formShareAudience.value === 'anyone'
        ? '获得链接的任何人都可查看勾选题目的候选列。' : '允许填写此表单的人可查看勾选题目的候选列。';
    }
    function syncOutputs() {
      const audienceNotice = body.querySelector('[data-share-output-audience]');
      if (!audienceNotice) return;
      const anyone = form.elements.formShareAudience.value === 'anyone';
      audienceNotice.textContent = anyone ? '获得链接的任何人都可输入匹配条件并查看勾选的结果。'
        : '允许填写此表单的人可输入匹配条件并查看勾选的结果。';
      const included = new Set(new FormData(form).getAll('formShareQuestion'));
      for (const control of outputControls()) {
        const { inputIds } = outputById.get(control.value);
        const missing = inputIds.filter(id => !included.has(id));
        const hint = control.closest('.sd-share-output').querySelector('[data-share-output-dependencies]');
        hint.hidden = !missing.length;
        hint.textContent = missing.length ? `请先公开题目「${missing.map(id => questionById.get(id)?.title ?? id).join('、')}」` : '';
        control.disabled = !!missing.length && !control.checked;
      }
    }
    const renderSettings = next => {
      currentSettings = next;
      const shared = next.active && next.shareUrl;
      const dateTime = value => value ? new Date(new Date(value).getTime() - new Date(value).getTimezoneOffset() * 60000).toISOString().slice(0, 19) : '';
      const audiences = [ ['project', '项目成员'], ...(next.allowCompany ? [['company', '同企业的 WPS 用户']] : []), ['anyone', '获得链接的任何人'] ];
      const management = next.canManage && editable;
      const published = next.questionIds && new Set(next.questionIds);
      const required = new Set(next.requiredIds ?? []);
      linkById = new Map((management ? next.linkOptions ?? [] : []).map(option => [option.id, option]));
      const availableQuestions = management ? questionFields() : [];
      const availableOutputs = management ? next.outputOptions ?? [] : [];
      questionById = new Map(availableQuestions.map(field => [field.id, field]));
      outputById = new Map(availableOutputs.map(option => [option.id, option]));
      const questionMarkup = availableQuestions.map(field => {
        const link = linkById.get(field.id);
        const linkSource = link ? [link.sourceFileTitle, link.sourceTableTitle, link.sourceViewTitle].filter(Boolean).join(' / ') : '';
        const included = published ? published.has(field.id) : !link && !choiceTypes.has(field.type);
        const title = esc(field.title);
        return `<div class="sd-share-question"><label class="sd-check"><input type="checkbox" name="formShareQuestion" value="${esc(field.id)}"${included ? ' checked' : ''}>${title}</label>
          <label class="sd-check"><input type="checkbox" name="formShareRequired" value="${esc(field.id)}" aria-label="${title}必填"${field.required || required.has(field.id) ? ' checked' : ''}${field.required || !included ? ' disabled' : ''}>必填</label>
          ${link ? `<small class="sd-note" data-share-link-source>${link.cloudSource
            ? '候选来自 WPS 云文件，按填写者的 WPS 账号权限读取'
            : `候选来自 ${esc(linkSource)}<br>可见列 ${esc(link.columnTitles.join('、'))}`}</small>` : ''}</div>`;
      }).join('');
      initialOutputs = new Set(next.outputsRequireApproval ? [] : next.outputFieldIds ?? []);
      displayedAudience = next.audience ?? 'project';
      outputsByAudience.clear();
      const outputMarkup = availableOutputs.map((option, index) => {
        const sourceId = `form-share-source-${index}`, dependencyId = `form-share-dependencies-${index}`;
        return `<div class="sd-share-output"><label class="sd-check"><input type="checkbox" name="formShareOutput" value="${esc(option.id)}" aria-describedby="${sourceId} ${dependencyId}"${initialOutputs.has(option.id) ? ' checked' : ''}><span>${esc(option.title)}</span></label>
          <small id="${sourceId}" class="sd-note">来源 ${esc(option.sourceTableTitle)} · ${esc(option.sourceFieldTitle)}</small>
          <small id="${dependencyId}" class="sd-note" data-share-output-dependencies hidden></small></div>`;
      }).join('');
      body.innerHTML = `<p data-share-state role="status">${next.active ? '已开启分享' : '尚未开启分享'}</p>
        ${shared ? `<label class="sd-setting-label">填写链接<input readonly name="formShareUrl" value="${esc(next.shareUrl)}"></label>${button('form-share-copy', '复制填写链接')}` : ''}
        ${next.active ? `<p class="sd-note">已收集 ${Number(next.responses) || 0} 份${next.paused ? ' · 已暂停收集' : ''}</p>` : ''}
        ${management ? `<label class="sd-setting-label">填写范围<select name="formShareAudience">${audiences.map(([value, label]) => `<option value="${value}"${(next.audience ?? 'project') === value ? ' selected' : ''}>${label}</option>`).join('')}</select></label>
        <label class="sd-setting-label">表单标题<input name="formShareTitle" maxlength="${SMART_DOCUMENT_LIMITS.title}" value="${esc(next.title)}" placeholder="使用视图名称"></label>
        <label class="sd-setting-label">填写说明<textarea name="formShareDescription" rows="2" maxlength="${SMART_DOCUMENT_LIMITS.text}">${esc(next.description)}</textarea></label>
        <fieldset class="sd-share-questions"><legend>公开题目</legend>${questionMarkup || '<p>此视图暂无可以发布的题目</p>'}</fieldset>
        ${linkById.size ? `<fieldset class="sd-share-questions" data-share-link-approval hidden><legend>关联题候选</legend>
          <p class="sd-note" data-share-link-notice></p>
          <label class="sd-check"><input type="checkbox" name="formShareApproveLinks">确认所选关联题的候选范围</label>
        </fieldset>` : ''}
        ${next.linksRequireApproval ? '<p class="sd-note">关联题来源已变化，请核对候选列后保存分享设置。</p>' : ''}
        ${outputMarkup || next.outputsRequireApproval ? `<fieldset class="sd-share-questions"><legend>公开关联结果</legend>
          ${outputMarkup ? `<p class="sd-note" data-share-output-audience></p>${outputMarkup}` : ''}
          ${next.outputsRequireApproval ? '<p class="sd-note">关联结果的来源或设置已变化，当前暂停显示。请重新勾选要公开的结果。</p>' : ''}</fieldset>` : ''}
        <label class="sd-check"><input type="checkbox" name="formSharePaused"${next.paused ? ' checked' : ''}>暂停收集</label>
        <label class="sd-setting-label">开始收集<input name="formShareStart" type="datetime-local" step="1" value="${esc(dateTime(next.startsAt))}"></label>
        <label class="sd-setting-label">结束收集<input name="formShareEnd" type="datetime-local" step="1" value="${esc(dateTime(next.endsAt))}"></label>
        <label class="sd-setting-label">收集份数上限<input name="formShareMax" type="number" min="1" step="1" value="${esc(next.maxResponses)}" placeholder="不限"></label>` : ''}`;
      footer.innerHTML = `${button('panel-cancel', '关闭')}${management && next.active ? '<button type="submit" class="sd-danger" name="disableFormShare" formnovalidate>关闭分享</button>' : ''}${management ? `<button type="submit" class="sd-primary">${next.active ? '保存分享设置' : '开启分享'}</button>` : ''}`;
      syncOutputs();
      syncLinks();
      opened.dirty = false;
    };
    try { const next = await request(target, { action: 'status' }, { signal }); if (alive()) renderSettings(next); }
    catch (error) { if (alive()) { body.textContent = ''; report(error); } }
    if (!alive()) return;
    opened.submit = async (controls, submitter) => {
      if (busy || !currentSettings?.canManage || !editable) return;
      const disable = submitter?.name === 'disableFormShare';
      const fields = controls.elements;
      const selection = new FormData(controls);
      const linkIds = checkedLinkIds();
      const approveLinks = !disable && linksNeedApproval(linkIds);
      const outputFieldIds = selection.getAll('formShareOutput');
      const newAudience = fields.formShareAudience?.value;
      const audienceChanged = newAudience !== (currentSettings.audience ?? 'project');
      const outputSelectionChanged = outputFieldIds.length !== initialOutputs.size || outputFieldIds.some(id => !initialOutputs.has(id));
      const newApproval = audienceChanged ? outputFieldIds.length > 0 : outputSelectionChanged;
      const date = input => input.value ? new Date(input.value).toISOString() : null;
      const settings = { action: disable ? 'disable' : 'publish', expectedShareId: currentSettings.shareId ?? null,
        ...(currentSettings.settingsRevision ? { expectedSettingsRevision: currentSettings.settingsRevision } : {}),
        ...(!disable ? { audience: newAudience, paused: fields.formSharePaused.checked,
          title: fields.formShareTitle.value.trim() || null, description: fields.formShareDescription.value.trim() || null,
          questionIds: selection.getAll('formShareQuestion'), requiredIds: selection.getAll('formShareRequired'),
          ...(approveLinks ? { expectedLinksConfigRevision:currentSettings.linksConfigRevision } : {}),
          ...(newApproval ? { outputFieldIds, ...(outputFieldIds.length ? { expectedOutputsConfigRevision: currentSettings.outputsConfigRevision } : {}) } : {}),
          startsAt: date(fields.formShareStart), endsAt: date(fields.formShareEnd), maxResponses: fields.formShareMax.valueAsNumber || null } : {}) };
      if (!disable) {
        if (!settings.questionIds.length) throw Error('请至少选择一道公开题目');
        if (approveLinks && !fields.formShareApproveLinks.checked) throw Error('请确认所选关联题的候选范围');
        if (outputFieldIds.length > SMART_FORM_OUTPUT_LIMIT) throw Error(`最多可公开 ${SMART_FORM_OUTPUT_LIMIT} 个关联结果`);
        const included = new Set(settings.questionIds);
        const missingLink = linkIds.map(id => linkById.get(id)).find(link => link.inputIds.some(id => !included.has(id)));
        if (missingLink) throw Error('请同时公开关联题筛选所用的题目');
        const incomplete = outputFieldIds.map(id => outputById.get(id)).find(option => option.inputIds.some(id => !included.has(id)));
        if (incomplete) throw Error(`请公开「${incomplete.title}」所需的题目，或取消勾选该关联结果`);
      }
      busy = true;
      controls.setAttribute('aria-busy', 'true');
      const buttons = [...footer.querySelectorAll('button[type=submit]')];
      for (const control of buttons) control.disabled = true;
      try {
        const next = await request(target, settings, { signal });
        if (alive()) { renderSettings(next); opened.node.querySelector('[data-panel-error]').textContent = ''; }
      } finally {
        busy = false;
        if (alive()) controls.removeAttribute('aria-busy');
        for (const control of buttons) if (control.isConnected) control.disabled = !editable;
      }
    };
    body.addEventListener('change', event => {
      const name = event.target.name;
      if (name === 'formShareQuestion') {
        const field = questionById.get(event.target.value);
        const required = event.target.closest('.sd-share-question').querySelector('[name=formShareRequired]');
        required.disabled = !event.target.checked || field?.required === true;
      }
      if (name === 'formShareAudience' && event.target.value !== displayedAudience) {
        outputsByAudience.set(displayedAudience, new Set(checkedOutputIds()));
        displayedAudience = event.target.value;
        const selected = outputsByAudience.get(displayedAudience);
        for (const control of outputControls()) control.checked = selected?.has(control.value) === true;
      }
      if (['formShareQuestion', 'formShareOutput', 'formShareAudience'].includes(name)) syncOutputs();
      if (['formShareQuestion', 'formShareAudience'].includes(name)) {
        const approval = form.elements.formShareApproveLinks;
        if (approval) approval.checked = false;
        syncLinks();
      }
    });
  }
  async function runSmartButton(target) {
    if (runningSmartButton || state.isBusy() || !target.isConnected) return;
    const scope = relatedScope(target);
    runningSmartButton = true;
    clearButtonPrompts();
    try {
      await guard(async () => {
        const { buttonFieldId, recordId } = target.dataset;
        const { table: sourceTable, view: sourceView, document: sourceDocument } = recordContext(scope);
        const settings = sourceTable.fields.find(field => field.id === buttonFieldId)?.buttonSettings;
        if (smartButtonRequiresPhases(settings)) {
          if (!options.buttonDelays) throw Error('此按钮流程需要在共享工程中运行');
          if (!editable || !smartButtonEnabled(settings) || !sourceTable.records.some(record => record.id === recordId)) {
            throw Error('按钮配置、记录或权限已改变');
          }
          if (state.isDirty() || choiceCells.isDirty()) throw Error('请先保存或取消表格草稿，再执行按钮流程');
          const result = await options.buttonDelays.start({ tableId:sourceTable.id, fieldId:buttonFieldId, recordId });
          if (!disposed && result?.status === 'waiting') state.announce('流程已开始，延迟后将继续执行');
          return;
        }
        if (isSmartButtonNavigation(settings?.action)) {
          const { action, successMessage } = settings;
          if (!smartButtonEnabled(settings) || !sourceTable.records.some(record => record.id === recordId)) throw Error('按钮配置或记录已改变');
          if (action.type === 'openForm') {
            const targetTableId = action.tableId ?? sourceTable.id, targetViewId = action.viewId;
            const validateTarget = () => {
              if (scope ? relatedDetail !== scope || detailId !== recordId : tableId !== sourceTable.id || viewId !== sourceView.id) return false;
              if (!editable) throw Error('编辑权限已改变，无法执行按钮');
              const { tables } = state.getDocument();
              const targetTable = tables.find(table => table.id === targetTableId);
              if (!targetTable?.views.some(view => view.id === targetViewId && view.type === 'form')) throw Error('按钮引用的表单视图已不可用');
              const liveSource = tables.find(table => table.id === sourceTable.id);
              const liveSettings = liveSource?.fields.find(field => field.id === buttonFieldId)?.buttonSettings;
              const liveAction = liveSettings?.action;
              if (!smartButtonEnabled(liveSettings) || liveAction?.type !== 'openForm'
                || (liveAction.tableId ?? sourceTable.id) !== targetTableId || liveAction.viewId !== targetViewId || !!liveAction.published !== !!action.published
                || !liveSource.records.some(record => record.id === recordId)) throw Error('按钮配置或记录已改变');
              return true;
            };
            if (action.published) {
              if (!options.formPublication) throw Error('当前智能表格不支持独立表单分享');
              if (!validateTarget()) return;
              const selection = latestViewSelection;
              const formTarget = { tableId: targetTableId, viewId: targetViewId };
              let result;
              try { result = await options.formPublication(formTarget, { action: 'ticket' }, { signal: recipientLifetime.signal }); }
              catch (error) { if (error.code !== 'FORM_NOT_FOUND') throw error; }
              if (disposed || selection !== latestViewSelection || !validateTarget()) return;
              if (!result?.active) { await openFormPublication(formTarget); return; }
              const link = owner.createElement('a');
              link.href = result.url;
              link.target = '_blank';
              link.rel = 'noopener noreferrer';
              link.click();
            } else if (!await selectView(targetTableId, targetViewId, validateTarget)) return;
          } else {
            const refs = smartButtonLinkFieldIds(action.url);
            const row = refs.length ? projectSmartRecords(sourceDocument, sourceTable, Date.now()).find(record => record.id === recordId) : undefined;
            const href = resolveSmartButtonLink(action, id => {
              const field = sourceTable.fields.find(field => field.id === id);
              if (!field || row?.issues.some(issue => issue.fieldId === id)) return '';
              const pending = state.input(sourceTable.id, recordId, id);
              const value = pending ? parseSmartInput(field, pending.raw) : row?.values[id];
              return field.type === 'url' ? smartHyperlinkAddress(value) : formatSmartValue(field, value);
            });
            const link = owner.createElement('a');
            link.href = href;
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            link.click();
          }
          if (successMessage) state.announce(successMessage);
          return;
        }
        const scriptSteps = smartAirScriptSteps(settings?.action);
        if (settings?.action?.type === 'sendWpsMessage' || scriptSteps.length) {
          const { action, successMessage } = settings;
          const script = scriptSteps.length > 0;
          const execute = script ? options.wpsButtonScripts?.run : options.wpsButtonMessages?.send;
          if (!execute) throw Error(script ? '当前工程未启用 AirScript' : '当前工程未连接 WPS 协作消息服务');
          if (state.isDirty() || choiceCells.isDirty()) throw Error(script ? '请先保存或取消表格草稿，再运行 AirScript' : '请先保存或取消表格草稿，再发送 WPS 协作消息');
          if (!smartButtonEnabled(settings) || !sourceTable.records.some(record => record.id === recordId)) throw Error('按钮配置或记录已改变');
          target.disabled = true;
          const actor = state.getActorContact()?.id;
          const canReport = () => !disposed && editable && actor === state.getActorContact()?.id;
          try {
            const bytes = win.crypto.getRandomValues(new Uint8Array(16));
            bytes[6] = (bytes[6] & 15) | 64;
            bytes[8] = (bytes[8] & 63) | 128;
            const token = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
            const requestId = `${token.slice(0, 8)}-${token.slice(8, 12)}-${token.slice(12, 16)}-${token.slice(16, 20)}-${token.slice(20)}`;
            const receipt = await execute({ tableId: sourceTable.id, fieldId: buttonFieldId, recordId,
              expectedAction: action, requestId }, { signal:recipientLifetime.signal });
            if (!canReport()) return;
            if (script && receipt?.executed === false && receipt.total === scriptSteps.length && Number.isInteger(receipt.completed)
                && receipt.completed >= 0 && receipt.completed < receipt.total) {
              const reason = {
                AIR_SCRIPT_CHANGED:'工程已更新', AIR_SCRIPT_STOPPED:'执行窗口已结束', AIR_SCRIPT_REJECTED:'WPS 拒绝执行',
                AIR_SCRIPT_FAILED:'WPS 脚本返回错误', AIR_SCRIPT_UNKNOWN:'执行结果未知，请在 WPS 查看运行记录',
                AIR_SCRIPT_RESULT_UNAVAILABLE:'前面步骤未返回可用的文本', AIR_SCRIPT_ARGUMENT_TOO_LARGE:'脚本参数超过大小限制',
              }[receipt.reason] ?? '执行中止';
              throw Error(`已完成 ${receipt.completed}/${receipt.total} 个脚本，第 ${receipt.completed + 2} 步停止。${reason}`);
            }
            if (script ? receipt?.executed !== true : receipt?.sent !== true) throw Error(script
              ? 'AirScript 执行状态未确认，请在 WPS 检查执行记录' : 'WPS 协作消息的投递状态未确认，请核对后再试');
            const status = script ? `AirScript 已执行${scriptSteps.length > 1 ? ` ${scriptSteps.length} 个步骤` : ''}`
              : `WPS 协作消息已提交${receipt.count > 1 ? `（${receipt.count} 位接收人）` : ''}`;
            state.announce(`${status}${successMessage ? ` · ${successMessage}` : ''}`);
          } catch (error) {
            if (canReport()) throw error;
          } finally {
            if (target.isConnected && editable) target.disabled = false;
          }
          return;
        }
        if (settings?.action?.type === 'printRecord') {
          if (!smartButtonEnabled(settings)) throw Error('按钮配置已改变');
          openSmartPrintPreview(openPanel, state.getDocument, {
            tableId: sourceTable.id, templateId: settings.action.templateId, recordIds: [recordId], actorName:readPrintActorName(),
          });
          return;
        }
        choiceCells.commit();
        const { document, table } = recordContext(scope);
        const field = table.fields.find(item => item.id === buttonFieldId);
        const record = table.records.find(item => item.id === recordId);
        if (!smartButtonEnabled(field?.buttonSettings) || !record) throw Error('按钮配置或记录已改变');
        const { action, successMessage } = field.buttonSettings;
        const label = formatSmartValue(table.fields[0], record.values[table.fields[0].id]).trim().slice(0, 80) || record.id;
        const context = `「${table.title} / ${label}」`;
        const clean = !state.isDirty();
        const prompts = [], promptGeneration = buttonPromptGeneration, selection = latestViewSelection;
        let lastFind, branchCount = 0, matchedBranches = 0, stoppedBranches = 0;
        const changed = state.runButton(table.id, record.id, field.id, {
          onFind: result => {
            lastFind = result;
            if (result.stopScope === 'branch') stoppedBranches++;
          },
          onBranch: result => { branchCount += result.total; matchedBranches += result.matched; },
          onPrompt: prompt => prompts.push(prompt),
        });
        const foundTable = lastFind && document.tables.find(item => item.id === lastFind.tableId);
        const flowStopped = lastFind?.stopped && lastFind.stopScope !== 'branch';
        const branchStopMessage = stoppedBranches ? `未找到记录，已终止 ${stoppedBranches} 条分支` : '';
        const findMessage = flowStopped ? '未找到记录，流程已终止' : branchStopMessage
          || (lastFind ? `在「${foundTable?.title ?? '目标表'}」找到 ${lastFind.count} 条记录` : '');
        const canAnnounceSuccess = !flowStopped && (!stoppedBranches || changed || prompts.length || lastFind?.count > 0);
        const success = successMessage && canAnnounceSuccess ? ` · ${successMessage}` : '';
        if (!changed) {
          if (prompts.length || action.type === 'showGlobalPrompt') {
            showButtonPrompts(prompts, promptGeneration);
            state.announce(findMessage ? findMessage + success : prompts.length ? `已显示全局提示${success}` : '未满足提示条件');
            return;
          }
          const scoped = action.scope || action.steps?.some(step => step.scope);
          const message = branchCount && !matchedBranches ? '没有满足条件的分支'
            : action.type === 'deleteRecord' ? '没有需要删除的记录' : scoped ? '没有需要修改的记录'
            : clean ? context + '的当前值已符合按钮设置' : context + '的草稿值已符合按钮设置，保存后生效';
          state.announce(findMessage ? findMessage + success : message);
          return;
        }
        const destination = action.tableId ? document.tables.find(item => item.id === action.tableId) : undefined;
        const flowEffect = flowStopped ? findMessage
          : branchCount ? (matchedBranches ? `已匹配 ${matchedBranches} 个分支` : '已执行主流程')
          : action.type === 'sequence' ? `已执行 ${action.steps.length} 个步骤`
          : action.type === 'addRecord' && destination ? `已向「${destination.title}」添加记录`
          : action.type === 'deleteRecord' ? (destination ? `已删除「${destination.title}」中的记录` : '已删除记录')
          : action.scope && destination ? `已修改「${destination.title}」中的记录` : '';
        const effect = [flowEffect, branchStopMessage].filter(Boolean).join(' · ');
        if (selected.size) {
          const remaining = new Set(current().table.records.map(record => record.id));
          for (const id of selected) if (!remaining.has(id)) selected.delete(id);
        }
        render();
        if (!clean) {
          showButtonPrompts(prompts, promptGeneration);
          state.announce(`${context}${effect ? `${effect}，当前为本地草稿` : '已应用到本地草稿'}，保存后生效`);
          return;
        }
        if (await save({ includeContactReminders: false }) && !disposed) {
          if (selection === latestViewSelection) showButtonPrompts(prompts, promptGeneration);
          state.announce(`${context}${effect ? effect + ' · ' : ''}${state.getState().status}${success}`);
        }
      }, { flush: false });
    } finally {
      runningSmartButton = false;
    }
  }

  function allBulkLinkRowsRendered(ids) {
    const visible = new Set([...element.querySelectorAll('.sd-stage [data-select-record]')].map(input => input.dataset.selectRecord));
    return [...ids].every(id => visible.has(id));
  }

  function readBulkRecordLinkScope(selection) {
    const c = current();
    const changed = '表格视图或所选记录已改变，请重新选择';
    if (!editable) throw Error('当前为只读，无法设置关联');
    if (c.table.id !== selection.tableId || c.view.id !== selection.viewId || c.view.type !== 'grid'
      || selection.ids.length !== selected.size || selection.ids.some(id => !selected.has(id))) throw Error(changed);
    const projection = projectView(c.document, { tableId, viewId, search, options:c.options });
    const projectedIds = new Set(projection.records.map(record => record.id));
    if (selection.ids.some(id => !projectedIds.has(id)) || !allBulkLinkRowsRendered(selection.ids)) throw Error(changed);
    const recordsById = new Map(c.table.records.map(record => [record.id, record]));
    return { ...c, fields:bulkRecordLinkFields(projection.fields), records:selection.ids.map(id => recordsById.get(id)) };
  }

  function recordLinkCandidates(scope, field, operation) {
    const { document, table } = scope;
    const source = resolveSmartRelationTarget(document, field, table.id);
    if (!source) throw Error(smartFieldSourceDeletedMessage);
    const { document:sourceDocument, table:target } = source;
    if (operation === 'remove') {
      const attached = new Set(scope.records.flatMap(record => record.values[field.id] ?? []));
      return { table:target, records:projectSmartRecords(sourceDocument, target).filter(record => attached.has(record.id)) };
    }
    const settings = field.recordLinkSettings;
    if (settings?.filter) {
      const { records, matchingIds } = projectSmartRecordLinkFilter(document, table.id, field, { recordIds:scope.records.map(record => record.id) });
      return { table:target, records:records.filter(record => matchingIds.has(record.id)), title:'符合条件的记录' };
    }
    const view = target.views.find(item => item.id === settings?.viewId);
    if (!view && settings?.viewId) throw Error('指定的来源视图已不存在，请重新设置关联');
    if (!view) return { table:target, records:projectSmartRecords(sourceDocument, target) };
    const projection = projectRecordLinkSourceView(source, view.id, scope.viewerContactId);
    return { table:projection.table, records:projection.records, fields:projection.fields, title:view.title, options:view.options };
  }

  function openBulkRecordLinkPicker(selection, scope, field, operation) {
    const source = recordLinkCandidates(scope, field, operation);
    const existing = scope.records.map(record => record.values[field.id] ?? []);
    const pickerOptions = source.options ?? (source.table.id === scope.table.id ? scope.options : {});
    const removing = operation === 'remove';
    const pickerField = removing ? { ...field, recordLinkSettings:{ ...field.recordLinkSettings, multiple:true } } : field;
    const definition = recordLinkPicker({ ...source.table, records:source.records }, pickerField, [], pickerOptions, source.title, {
      scopedFields:source.fields, tables:scope.document.tables,
    });
    const action = bulkLinkActions[operation];
    const form = openPanel({ ...definition, title:`${action} · ${field.title}`, submit:action, exportDraft:false,
      body:`<p class="sd-note">${action}范围为已选的 ${selection.ids.length} 条记录。</p>${definition.body}`,
    }, submitted => {
      const updated = readBulkRecordLinkScope(selection);
      const currentField = updated.fields.find(item => item.id === field.id);
      const links = readSmartRecordLinkPicker(submitted);
      if (!links.length) return;
      if (!currentField || JSON.stringify(currentField.recordLinkSettings) !== JSON.stringify(field.recordLinkSettings)
        || updated.records.some((record, i) => JSON.stringify(record.values[field.id] ?? []) !== JSON.stringify(existing[i]))) {
        throw Error('关联字段或原有值已改变，请重新打开批量设置');
      }
      if (!removing && field.recordLinkSettings?.multiple === false && links.length !== 1) throw Error('此字段只能关联一条记录');
      const eligible = new Set(recordLinkCandidates(updated, currentField, operation).records.map(record => record.id));
      assertRecordLinkFilterChoices(eligible, [], links);
      const chosen = new Set(links);
      const updates = updated.records.flatMap((record, i) => {
        const before = existing[i];
        const after = removing ? before.filter(id => !chosen.has(id))
          : operation === 'add' ? [...new Set([...before, ...links])] : links;
        if (after.length > SMART_DOCUMENT_LIMITS.options) throw Error(`有记录将超过 ${SMART_DOCUMENT_LIMITS.options} 条关联上限，请减少本次选择`);
        if (after.length === before.length && after.every((id, index) => id === before[index])) return [];
        return [{ recordId:record.id, values:{ [field.id]:after } }];
      });
      if (updates.length) state.apply([{ type:'record:updateMany', tableId:updated.table.id, records:updates }]);
      closePanel();
      render();
      element.querySelector('[data-action=bulk-record-link]')?.focus({ preventScroll:true });
      state.announce(updates.length ? `已${action} · 更新 ${updates.length} 条记录` : '所选记录的关联已符合设置');
    }, 'bulk-record-link', { wide:true });
    bindSmartRecordLinkPicker(form, definition, removing ? { selectionLimit:SMART_DOCUMENT_LIMITS.records } : undefined);
    const submit = form.querySelector('button[type=submit]');
    const updateSubmit = () => { submit.disabled = !readSmartRecordLinkPicker(form).length; };
    form.addEventListener('input', updateSubmit);
    updateSubmit();
  }

  function openBulkRecordLink(selection) {
    const scope = readBulkRecordLinkScope(selection);
    if (selection.ids.length < 2 || !scope.fields.length) return;
    const actionOptions = field => (field.recordLinkSettings?.multiple === false ? ['replace','remove'] : ['add','remove']);
    const form = openPanel({ title:'批量设置关联', submit:'选择记录', exportDraft:false,
      body:`<label class="sd-setting-label">关联字段<select name="bulkRecordLinkField">${scope.fields.map(field => `<option value="${esc(field.id)}">${esc(field.title)}</option>`).join('')}</select></label>
        <label class="sd-setting-label">操作<select name="bulkRecordLinkOperation"></select></label>`,
    }, submitted => {
      const current = readBulkRecordLinkScope(selection);
      const field = current.fields.find(item => item.id === submitted.elements.bulkRecordLinkField.value);
      const operation = submitted.elements.bulkRecordLinkOperation.value;
      if (!field || !actionOptions(field).includes(operation)) throw Error('关联字段已改变，请重新选择');
      openBulkRecordLinkPicker(selection, current, field, operation);
    }, 'bulk-record-link-field');
    const fieldControl = form.elements.bulkRecordLinkField;
    const refreshOperations = () => {
      const field = scope.fields.find(item => item.id === fieldControl.value);
      form.elements.bulkRecordLinkOperation.innerHTML = actionOptions(field).map(operation => `<option value="${operation}">${bulkLinkActions[operation]}</option>`).join('');
    };
    fieldControl.addEventListener('change', refreshOperations);
    refreshOperations();
  }

  function readGridRecordLink(target) {
    const cell = target.closest('td');
    if (!editable || !cell?.closest('.sd-stage [data-smart-grid]') || cell.closest('.sd-editor') !== element) return null;
    const address = cell.querySelector('.sd-link-cell [data-action=record-link-pick]');
    if (!address) return null;
    const scope = current();
    const field = scope.table.fields.find(item => item.id === address.dataset.fieldId);
    if (scope.view.type !== 'grid' || field?.type !== 'recordLink' || isAutomaticRecordLink(field)
      || smartFieldSourceDeleted(field)) return null;
    const record = scope.table.records.find(item => item.id === address.dataset.recordId);
    if (!record) return null;
    return { ...scope, cell, address, field, record };
  }

  function focusGridRecordLink(recordId, fieldId) {
    const record = `[data-record-id="${win.CSS.escape(recordId)}"]`;
    const field = `[data-field-id="${win.CSS.escape(fieldId)}"]`;
    const address = element.querySelector(`.sd-stage [data-action=record-link-pick]${record}${field}`);
    address?.focus({ preventScroll:true });
    return address;
  }

  const gridRowId = cell => cell.closest('[data-record-row]')?.dataset.recordRow;
  const gridFieldId = cell => cell?.dataset.gridFieldId;
  const fillableGridLink = field => field?.type === 'recordLink' && !smartFieldSourceDeleted(field) && isManualOneWayRecordLink(field);
  const gridTransferAddress = cell => cell.querySelector('[data-action=record-link-pick]') ?? cell;
  const gridCellControl = 'button, input, textarea, select, a, [contenteditable], label, .sd-choice-picker';
  const gridDragControl = 'input:is([type=text], [type=number], [type=email], [type=tel]), textarea, button.sd-cell-value, .sd-choice-control, [data-contact-open], [data-action=record-link-pick], [data-rich-text-open]';

  function gridTransferColumn(cell, fieldId) {
    const field = win.CSS.escape(fieldId);
    return [...cell.closest('[data-smart-grid]').querySelectorAll(`[data-grid-field-id="${field}"]`)];
  }

  function readGridCell(target) {
    const cell = target.closest('td[data-grid-field-id]');
    return cell?.closest('.sd-stage [data-smart-grid]') && cell.closest('.sd-editor') === element ? cell : null;
  }

  function readGridTransferCell(target) {
    const cell = readGridCell(target);
    if (!editable || !cell) return null;
    const scope = current();
    const field = scope.table.fields.find(item => item.id === gridFieldId(cell));
    const record = scope.table.records.find(item => item.id === gridRowId(cell));
    if (scope.view.type !== 'grid' || !field || !record) return null;
    return { ...scope, cell, field, record, address:gridTransferAddress(cell) };
  }

  function updateGridTools() {
    const tools = element.querySelector('[data-grid-tools]');
    const range = gridCellRange;
    tools.hidden = !range && !gridTextInput;
    element.querySelector('[data-smart-count]').hidden = !tools.hidden;
    if (tools.hidden) return;
    const summary = tools.querySelector('[data-grid-selection]');
    summary.hidden = !range;
    if (range) summary.textContent = `已选 ${range.cells.length} 格` + (range.preserved ? ` · 保留 ${range.preserved} 格` : '');
    tools.querySelector('[data-action=grid-edit-text]').hidden = !!range;
    tools.querySelector('[data-action=grid-deselect]').hidden = !range;
    tools.querySelector('[data-action=grid-clear]').hidden = !editable || !range || range.preserved === range.cells.length;
  }

  function clearGridCellRange() {
    for (const cell of gridCellRange?.cells ?? []) cell.removeAttribute('data-cell-range');
    gridCellRange = undefined;
    updateGridTools();
  }

  function paintGridCellRange(cells, anchor, endpoint) {
    if (cells.length < 2) return clearGridCellRange();
    for (const cell of gridCellRange?.cells ?? []) cell.removeAttribute('data-cell-range');
    const ids = [...new Set(cells.map(gridRowId))];
    const fieldIds = [...new Set(cells.map(gridFieldId))];
    const preserved = cells.filter(cell => cell.hasAttribute('data-grid-preserve')).length;
    gridCellRange = { cells, ids, fieldIds, anchor, endpoint, preserved };
    for (const cell of cells) cell.setAttribute('data-cell-range', '');
    updateGridTools();
  }

  function clearGridContents(range) {
    if (!range || !editable || panel) return;
    const selection = latestViewSelection;
    void guard(() => {
      const changed = '选区或编辑权限已改变，请重新选择';
      const scope = readGridTransferCell(range.anchor);
      if (!scope || panel || range !== gridCellRange || selection !== latestViewSelection) throw Error(changed);
      if (state.isBusy()) throw Error('正在保存，请稍后再清空');
      const { table, view } = scope;
      const projection = projectView(scope.document, { tableId:table.id, viewId:view.id, search, options:scope.options });
      const visible = new Set(projection.records.map(record => record.id));
      const fields = new Map(projection.fields.map(field => [field.id, field]));
      const records = new Map(table.records.map(record => [record.id, record]));
      const updates = new Map();
      let count = 0;
      for (const cell of range.cells) {
        const recordId = gridRowId(cell), fieldId = gridFieldId(cell);
        const field = fields.get(fieldId), record = records.get(recordId);
        if (!field || !record || !visible.has(recordId)) throw Error(changed);
        if (cell.hasAttribute('data-grid-preserve') || !canClearSmartCell(field)) continue;
        const value = record.values[fieldId];
        if (value == null || value === '' || Array.isArray(value) && !value.length) continue;
        if (!updates.has(recordId)) updates.set(recordId, { recordId, values:{} });
        const { values } = updates.get(recordId);
        if (Object.hasOwn(values, fieldId)) continue;
        values[fieldId] = null;
        count++;
      }
      if (!count) return state.announce('选区内没有可清空的内容');
      const anchorId = gridRowId(range.anchor), anchorField = gridFieldId(range.anchor);
      state.apply([{ type:'record:updateMany', tableId:table.id, records:[...updates.values()] }]);
      render();
      restoreGridCellRange(anchorId, anchorField, range);
      state.announce(`已清空 ${count} 格，可撤销`);
    });
  }

  function editGridText(input) {
    if (!input || !editable || panel) return;
    const { selectionStart, selectionEnd, selectionDirection, value } = input;
    void guard(() => {
      const scope = readGridTransferCell(input);
      const changed = '单元格或编辑权限已改变，请重新选择';
      if (!scope || panel || !input.isConnected || input.value !== value) throw Error(changed);
      const { table, view, record, field, cell } = scope;
      const form = openPanel({
        title:field.title, submit:'应用', exportDraft:false,
        body:`<textarea data-grid-revision autofocus aria-label="${esc(field.title)}" rows="6"></textarea>
          <div class="sd-revision-tools"><span data-grid-length></span>${button('grid-select-text','全选')}</div>`,
        footerStart:'<span class="sd-revision-shortcut">Ctrl / ⌘ + Enter 应用</span>',
      }, () => {
        const live = readGridTransferCell(input);
        if (!live || live.table.id !== table.id || live.view.id !== view.id || live.record.id !== record.id
          || live.field.id !== field.id || live.field.type !== field.type
          || live.record.values[field.id] !== record.values[field.id]) throw Error(changed);
        if (area.value === value) return closePanel();
        state.apply([{ type:'record:update', tableId:table.id, recordId:record.id, values:{ [field.id]:area.value } }]);
        closePanel();
        render();
        const target = element.querySelector(`.sd-stage [data-grid-text][data-cell-record="${win.CSS.escape(record.id)}"][data-cell-field="${win.CSS.escape(field.id)}"]`);
        target?.focus({ preventScroll:true });
        target?.setSelectionRange(area.selectionStart, area.selectionEnd, area.selectionDirection);
      }, 'grid-text', { anchor:cell, discardOnEscape:true });
      const area = form.querySelector('[data-grid-revision]');
      area.value = value;
      area.setSelectionRange(selectionStart, selectionEnd, selectionDirection);
      const count = () => {
        const selected = area.value.slice(area.selectionStart, area.selectionEnd);
        form.querySelector('[data-grid-length]').textContent = (selected ? `已选 ${[...selected].length} 字 · ` : '') + `共 ${[...area.value].length} 字`;
      };
      area.addEventListener('selectionchange', count);
      area.addEventListener('select', count);
      area.addEventListener('input', count);
      count();
    });
  }

  function selectGridCellRectangle(anchor, endpoint) {
    const grid = anchor.closest('[data-smart-grid]');
    if (endpoint?.closest('[data-smart-grid]') !== grid || !gridFieldId(endpoint)) return false;
    const gridRows = [...grid.querySelectorAll('tr[data-record-row]')];
    const rowStart = gridRows.indexOf(anchor.parentElement), rowEnd = gridRows.indexOf(endpoint.parentElement);
    if (rowStart < 0 || rowEnd < 0) return false;
    const left = Math.min(anchor.cellIndex, endpoint.cellIndex), right = Math.max(anchor.cellIndex, endpoint.cellIndex);
    const cells = gridRows.slice(Math.min(rowStart, rowEnd), Math.max(rowStart, rowEnd) + 1)
      .flatMap(row => [...row.cells].slice(left, right + 1).filter(gridFieldId));
    paintGridCellRange(cells, anchor, endpoint);
    return true;
  }

  function restoreGridCellRange(recordId, fieldId, range) {
    const record = win.CSS.escape(recordId), field = win.CSS.escape(fieldId);
    const cell = element.querySelector(`.sd-stage [data-smart-grid] [data-record-row="${record}"] [data-grid-field-id="${field}"]`);
    if (!cell) return;
    gridTransferAddress(cell).focus({ preventScroll:true });
    const selectedRows = new Set(range.ids), selectedFields = new Set(range.fieldIds);
    const grid = cell.closest('[data-smart-grid]');
    const cells = [...grid.querySelectorAll('[data-grid-field-id]')]
      .filter(item => selectedRows.has(gridRowId(item)) && selectedFields.has(gridFieldId(item)));
    const endpoint = cells.find(item => gridRowId(item) === gridRowId(range.endpoint)
      && gridFieldId(item) === gridFieldId(range.endpoint));
    paintGridCellRange(cells, cell, endpoint ?? cell);
  }

  function navigateGridCells(event) {
    const vertical = event.key === 'ArrowUp' || event.key === 'ArrowDown';
    const horizontal = event.key === 'ArrowLeft' || event.key === 'ArrowRight';
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey
      || !(vertical || horizontal)) return false;
    if (event.target.matches('.sd-stage [data-smart-grid]')) {
      const first = event.target.querySelector('td[data-grid-field-id]');
      if (!readGridCell(first ?? event.target)) return false;
      event.preventDefault();
      gridTransferAddress(first).focus();
      return true;
    }
    const cell = readGridCell(event.target);
    if (!cell || event.target !== gridTransferAddress(cell)) return false;
    if (!event.shiftKey && event.target !== cell
      && (!vertical || !fillableGridLink(readGridTransferCell(event.target)?.field))) return false;
    event.preventDefault();
    const current = event.shiftKey && gridCellRange?.anchor === cell ? gridCellRange.endpoint : cell;
    const step = event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 1;
    let next;
    if (vertical) {
      const column = gridTransferColumn(current, gridFieldId(current));
      next = column[column.indexOf(current) + step];
    } else {
      const columns = current.parentElement.cells;
      for (let index = current.cellIndex + step; columns[index]; index += step) {
        if (gridFieldId(columns[index])) {
          next = columns[index];
          break;
        }
      }
    }
    if (!event.shiftKey) {
      clearGridCellRange();
      if (next) gridTransferAddress(next).focus();
    } else if (next && selectGridCellRectangle(cell, next)) {
      next.scrollIntoView({ block:'nearest', inline:'nearest' });
    }
    return true;
  }

  function assertGridRecordLinkTransfer(scope, links) {
    const { document, table, field } = scope;
    const settings = field.recordLinkSettings;
    if (!links.length && !settings?.sourceResourceId) return;
    // Picker filters and views do not govern structured transfers of existing
    // one-way links. The source still has to be readable at the time of writing.
    const useSourceRecords = !settings?.reciprocalFieldId && (settings?.filter || settings?.viewId);
    const source = useSourceRecords ? resolveSmartRelationTarget(document, field, table.id) : null;
    if (useSourceRecords && !source) throw Error(settings.sourceResourceId ? '关联来源已不可用' : smartFieldSourceDeletedMessage);
    if (source && settings.viewId && !source.table.views.some(view => view.id === settings.viewId)) {
      throw Error('指定的来源视图已不存在，请重新设置关联');
    }
    const records = source?.table.records ?? recordLinkCandidates(scope, field).records;
    assertRecordLinkFilterChoices(new Set(records.map(record => record.id)), [], links);
  }

  function fillGridRecordLinks(destination, range) {
    const selection = latestViewSelection;
    void guard(() => {
      const live = readGridTransferCell(destination.address);
      if (!live || range !== gridCellRange || selection !== latestViewSelection
        || !destination.cell.contains(owner.activeElement) || live.viewerContactId !== destination.viewerContactId
        || live.table.id !== destination.table.id || live.view.id !== destination.view.id
        || JSON.stringify(live.field.recordLinkSettings) !== JSON.stringify(destination.field.recordLinkSettings)) {
        throw Error('关联填充范围已改变，请重新选择');
      }
      const { document, table, view, field } = live;
      const projection = projectView(document, { tableId:table.id, viewId:view.id, search, options:live.options });
      const visible = new Set(projection.records.map(record => record.id));
      const byId = new Map(table.records.map(record => [record.id, record]));
      const records = range.ids.map(id => visible.has(id) && byId.get(id));
      const visibleFields = new Map(projection.fields.map(item => [item.id, item]));
      const previousFields = new Map(destination.table.fields.map(item => [item.id, item]));
      const changed = '关联填充范围已改变，请重新选择';
      if (records.some(record => !record)) throw Error(changed);
      const updates = new Map();
      const operations = [];
      let filled = 0;
      for (const fieldId of range.fieldIds) {
        const targetField = visibleFields.get(fieldId);
        if (!targetField || JSON.stringify(targetField) !== JSON.stringify(previousFields.get(fieldId))) throw Error(changed);
        const link = fillableGridLink(targetField);
        if (!link && (targetField.type === 'recordLink' || smartReadOnlyTypes.has(targetField.type)
          || isRetiredSmartField(targetField) || targetField.type === 'barcode' && targetField.barcodeScanOnly)) continue;
        const empty = link ? [] : null;
        const value = records[0].values[fieldId] ?? empty;
        const targets = records.slice(1).filter(record => JSON.stringify(record.values[fieldId] ?? empty) !== JSON.stringify(value));
        if (!targets.length) continue;
        if (link) assertGridRecordLinkTransfer({ ...live, field:targetField, records:targets }, value);
        if (link && targetField.recordLinkSettings?.multiple === false && value.length > 1) {
          operations.push({ type:'record:pasteLinks', tableId:table.id, fieldId,
            records:targets.map(record => ({ recordId:record.id, links:value })) });
        } else {
          for (const record of targets) updates.set(record.id, { ...updates.get(record.id), [fieldId]:value });
        }
        filled += targets.length;
      }
      if (updates.size) operations.push({ type:'record:updateMany', tableId:table.id,
        records:[...updates].map(([recordId, values]) => ({ recordId, values })) });
      if (!operations.length) return;
      state.apply(operations);
      render();
      restoreGridCellRange(live.record.id, field.id, range);
      const onlyLinks = range.fieldIds.every(id => fillableGridLink(visibleFields.get(id)));
      state.announce(`已向下填充 ${filled} 个${onlyLinks ? '关联' : ''}单元格`);
    });
  }

  function recordLinkNameIndex(scope, field, record) {
    const candidates = recordLinkCandidates({ ...scope, records: [record] }, field);
    const title = candidates.table.fields[0];
    const byName = new Map();
    for (const item of candidates.records) {
      const name = formatSmartValue(title, item.values[title.id]).trim();
      if (!name) continue;
      const existing = byName.get(name);
      if (existing) existing.unique = false;
      else byName.set(name, { id:item.id, unique:true });
    }
    return byName;
  }

  function readGridScalarPasteCell(address) {
    const cell = address.closest('td');
    if (!editable || !cell?.closest('.sd-stage [data-smart-grid]') || cell.closest('.sd-editor') !== element) return null;
    const scope = current();
    const field = scope.table.fields.find(item => item.id === address.dataset.cellField);
    const record = scope.table.records.find(item => item.id === address.dataset.cellRecord);
    return scope.view.type === 'grid' && field && record ? { ...scope, cell, address, field, record } : null;
  }

  function pasteGridAssociationText(destination, text) {
    const clipboardRows = text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n').map(line => line.split('\t'));
    const width = clipboardRows.reduce((largest, row) => Math.max(largest, row.length), 1);
    const matrix = width > 1;
    const { table, view, field, cell, record, viewerContactId } = destination;
    const project = scope => projectView(scope.document, { tableId:table.id, viewId:view.id, search, options:scope.options });
    const original = matrix ? project(destination) : undefined;
    const oldStart = original?.fields.findIndex(item => item.id === field.id);
    const oldFields = matrix && oldStart >= 0 ? original.fields.slice(oldStart, oldStart + width) : [field];
    const hasOneWay = oldFields.some(item => item.type === 'recordLink' && isManualOneWayRecordLink(item));
    if (field.type !== 'recordLink' && !hasOneWay) return false;
    const mixed = (hasOneWay && oldFields.length < width) || oldFields.some(item => item.type !== 'recordLink');
    if (!mixed && clipboardRows.every(row => row.every(value => !value.trim()))) return true;
    const canAppend = hasOneWay && (matrix || clipboardRows.length > 1);
    const readLive = field.type === 'recordLink' ? readGridRecordLink : readGridScalarPasteCell;
    const selection = latestViewSelection;
    const range = !matrix && clipboardRows.length === 1 && gridCellRange?.fieldIds.length === 1 && gridCellRange.cells.includes(cell)
      ? gridCellRange : undefined;
    const rows = range ? range.ids.map(() => clipboardRows[0]) : clipboardRows;
    const gridRows = Array.from(cell.closest('[data-smart-grid]').querySelectorAll('[data-record-row]'));
    const ids = range?.ids ?? [...new Set(gridRows.slice(gridRows.indexOf(cell.closest('[data-record-row]'))).map(row => row.dataset.recordRow))];
    const previous = new Map(table.records.map(item => [item.id, item]));

    const applied = guard(() => {
      const live = readLive(destination.address);
      const changed = '当前关联粘贴范围已改变，请重新选择后粘贴';
      if (!live || selection !== latestViewSelection || !cell.isConnected || !cell.contains(owner.activeElement)
        || (range && range !== gridCellRange)
        || table.id !== live.table.id || view.id !== live.view.id || field.id !== live.field.id
        || record.id !== live.record.id || viewerContactId !== live.viewerContactId
        || JSON.stringify(live.field) !== JSON.stringify(field)) throw Error(changed);
      const projection = project(live);
      const visible = new Set(projection.records.map(item => item.id));
      const start = projection.fields.findIndex(item => item.id === field.id);
      if (start < 0 || !visible.has(record.id)) throw Error(changed);
      const fields = projection.fields.slice(start, start + width);
      if (matrix) {
        if (!hasOneWay) throw Error('此粘贴范围需要手动单向关联字段');
        if ([...cell.parentElement.cells].slice(cell.cellIndex, cell.cellIndex + width).some(item => item.hasAttribute('data-grid-group-placeholder'))) {
          throw Error('请先展开粘贴范围内的字段编组');
        }
        if (oldStart < 0 || projection.records.length !== original.records.length
          || projection.records.some((item, index) => item.id !== original.records[index].id)
          || JSON.stringify(fields) !== JSON.stringify(oldFields)) throw Error(changed);
      }
      const extraFields = width - fields.length;
      if (live.table.fields.length + extraFields > SMART_DOCUMENT_LIMITS.fields) {
        throw Error(`粘贴需要新增 ${extraFields} 个字段，超出数据表的 ${SMART_DOCUMENT_LIMITS.fields} 个字段上限`);
      }
      const operations = [];
      if (extraFields) {
        const namedFields = [...live.table.fields];
        for (let index = 0; index < extraFields; index++) {
          const title = namedFields.some(item => item.title === '字段') ? copiedFieldTitle(namedFields, '字段') : '字段';
          const added = { id:makeId('field'), type:'text', title };
          fields.push(added);
          namedFields.push(added);
          operations.push({ type:'field:add', tableId:table.id, field:added });
        }
      }
      const owners = new Map(live.table.records.map(item => [item.id, item]));
      const columns = fields.map(target => {
        if (target.type !== 'recordLink') return undefined;
        const oneWay = isManualOneWayRecordLink(target);
        if (matrix && !oneWay) return undefined;
        const settings = target.recordLinkSettings;
        const ignorePickerFilter = oneWay && settings?.filter;
        const ignorePickerView = oneWay && settings?.viewId && !settings.sourceResourceId && !settings.wpsSource;
        // WPS matches pasted names against the original table for same-document one-way links.
        const matchingField = ignorePickerFilter || ignorePickerView
          ? { ...target, recordLinkSettings:{ ...settings, filter:undefined, viewId:ignorePickerView ? undefined : settings.viewId } }
          : target;
        let sharedIndex;
        if (ignorePickerFilter && settings.wpsSource && !matrix && !resolveSmartRelationTarget(live.document, target, table.id)) {
          throw Error('关联来源已不可用');
        }
        const rowDependent = matchingField.recordLinkSettings?.filter?.rules.some(rule => rule.currentFieldId);
        return { multiple:settings?.multiple !== false, names(ownerRecord) {
          if (rowDependent) return recordLinkNameIndex(live, matchingField, ownerRecord);
          if (!sharedIndex && matrix && (settings?.sourceResourceId || settings?.wpsSource)
            && !resolveSmartRelationTarget(live.document, target, table.id)) throw Error('关联来源已不可用');
          return sharedIndex ??= recordLinkNameIndex(live, matchingField, ownerRecord);
        } };
      });
      let matched = 0, missed = 0, written = 0, skipped = 0, invalid = 0;
      let firstFormatError;
      const updates = [];
      const additions = [];
      for (const [index, row] of rows.entries()) {
        const recordId = ids[index];
        const ownerRecord = owners.get(recordId);
        if (recordId && (!ownerRecord || !visible.has(recordId))) throw Error(changed);
        const values = {};
        for (const [offset, raw] of row.entries()) {
          const target = fields[offset];
          const column = columns[offset];
          if (column && !raw.trim()) continue;
          if (!column && (target.type === 'recordLink' || smartReadOnlyTypes.has(target.type)
            || smartFieldSourceDeleted(target) || target.type === 'barcode' && target.barcodeScanOnly)) { skipped++; continue; }
          if (!recordId && !canAppend) { missed++; continue; }
          const fieldId = target.id;
          const before = JSON.stringify(ownerRecord?.values[fieldId] ?? null);
          if (recordId && JSON.stringify(previous.get(recordId)?.values[fieldId] ?? null) !== before) throw Error(changed);
          if (!column) {
            const input = target.type === 'date' ? raw.trim().replace(/^(\d{4})\/(\d{2})\/(\d{2})(?=$|[ T])/, '$1-$2-$3') : raw;
            let value;
            try { value = parseSmartInput(target, input); }
            catch (error) {
              invalid++;
              firstFormatError ??= error.message;
              continue;
            }
            if (!ownerRecord || JSON.stringify(value) !== before) values[fieldId] = value;
            written++;
            continue;
          }
          const { multiple, names } = column;
          const indexByName = names(ownerRecord);
          const matches = raw.split(',').map(name => indexByName.get(name.trim())).filter(Boolean);
          if (!matches.length) { missed++; continue; }
          const links = multiple ? [...new Set(matches.map(match => match.id))]
            : [(matches.find(match => match.unique) ?? matches[0]).id];
          matched++;
          if (JSON.stringify(links) !== before) values[fieldId] = links;
        }
        if (!recordId && canAppend) additions.push({ values });
        else if (Object.keys(values).length) updates.push({ recordId, values });
      }
      if (updates.length) operations.push({ type:'record:updateMany', tableId:table.id, records:updates });
      if (additions.length) operations.push({ type:'record:addMany', tableId:table.id, records:additions });
      if (operations.length) {
        state.apply(operations);
        render();
        if (range) restoreGridCellRange(record.id, field.id, range);
        else if (field.type === 'recordLink') focusGridRecordLink(record.id, field.id);
        else element.querySelector(`.sd-stage [data-cell-record="${win.CSS.escape(record.id)}"][data-cell-field="${win.CSS.escape(field.id)}"]`)?.focus({ preventScroll:true });
      }
      const failures = [missed && `${missed} 个关联单元格未匹配`, invalid && `${invalid} 个单元格格式无效`,
        skipped && `${skipped} 个单元格不可直接粘贴`].filter(Boolean);
      const failure = failures.length ? `部分内容粘贴失败，${failures.join('，')}` : '';
      if (!matched && !written && !additions.length) {
        const detail = firstFormatError || (missed ? '请核对名称和可关联范围' : '');
        throw Error([failure, detail].filter(Boolean).join('，'));
      }
      const result = matched || written ? `已粘贴 ${matched + written} 个${mixed ? '' : '关联'}单元格` : `已新增 ${additions.length} 条记录`;
      state.announce(`${result}${failure ? `。${failure}` : ''}`);
    });
    if (field.type !== 'recordLink') void applied.then(ok => { if (!ok) showGridPasteFailure(text); });
    return true;
  }

  function gridRecordLinkSourceKey(field, tableId) {
    const settings = field.recordLinkSettings;
    return JSON.stringify([settings?.tableId ?? tableId, settings?.sourceResourceId, Boolean(settings?.wpsSource)]);
  }

  function showGridPasteFailure(text) {
    if (disposed) return;
    openPanel({ title:'粘贴未提交', body:`<p class="sd-error">${esc(state.getState().error)}</p><textarea rows="8" readonly>${esc(text)}</textarea><p class="sd-note">原始粘贴内容已保留，可复制并修正。</p>` }, null);
  }

  function pasteGridRecordLink(event) {
    const key = event.clipboardData?.getData(recordLinkClipboardType);
    const text = event.clipboardData?.getData('text/plain');
    if (!key && !text) return false;
    const destination = readGridRecordLink(event.target);
    if (!destination) return false;
    event.preventDefault();
    if (!key) {
      pasteGridAssociationText(destination, text);
      return true;
    }
    const copied = recordLinkClipboard;
    const settings = JSON.stringify(destination.field.recordLinkSettings ?? {});
    if (copied?.key !== key || copied.tableId !== destination.table.id || copied.viewerContactId !== destination.viewerContactId) {
      report(Error('请从当前编辑器的同一关联字段复制'));
      return true;
    }
    const sameField = copied.fieldId === destination.field.id;
    if (sameField ? copied.settings !== settings : (
      copied.reciprocal || destination.field.recordLinkSettings?.reciprocalFieldId
      || copied.sourceKey !== gridRecordLinkSourceKey(destination.field, destination.table.id)
    )) {
      report(Error('部分内容粘贴失败，请核对关联字段的来源'));
      return true;
    }
    const scopeChanged = '当前关联单元格已改变，请重新选择后粘贴';
    const viewSelection = latestViewSelection;
    const column = gridTransferColumn(destination.cell, destination.field.id);
    const start = column.indexOf(destination.cell);
    const targetIds = column.slice(start, start + copied.rows.length).map(cell => cell.closest('[data-record-row]').dataset.recordRow);
    const previous = new Map(destination.table.records.map(record => [record.id, record.values[destination.field.id]]));
    void guard(() => {
      const live = readGridRecordLink(event.target);
      if (!live || recordLinkClipboard !== copied || viewSelection !== latestViewSelection || !destination.cell.isConnected
        || !destination.cell.contains(owner.activeElement) || destination.table.id !== live.table.id || destination.view.id !== live.view.id
        || destination.record.id !== live.record.id || destination.field.id !== live.field.id || copied.viewerContactId !== live.viewerContactId
        || JSON.stringify(live.field.recordLinkSettings ?? {}) !== settings) throw Error(scopeChanged);
      const projection = projectView(live.document, { tableId:live.table.id, viewId:live.view.id, search, options:live.options });
      const visible = new Set(projection.records.map(record => record.id));
      if (!visible.has(live.record.id) || !projection.fields.some(field => field.id === live.field.id)) throw Error(scopeChanged);
      const sourceField = live.table.fields.find(field => field.id === copied.fieldId);
      if (sourceField?.type !== 'recordLink' || JSON.stringify(sourceField.recordLinkSettings ?? {}) !== copied.settings) throw Error(scopeChanged);
      const recordsById = new Map(live.table.records.map(record => [record.id, record]));
      const transfers = [], records = [];
      let missed = 0;
      for (const [index, links] of copied.rows.entries()) {
        if (copied.rows.length > 1 && !links.length) continue;
        const recordId = targetIds[index];
        if (!recordId) { missed++; continue; }
        const record = recordsById.get(recordId);
        if (!record || !visible.has(recordId)
          || JSON.stringify(record.values[live.field.id] ?? []) !== JSON.stringify(previous.get(recordId) ?? [])) throw Error(scopeChanged);
        transfers.push({ recordId, links });
        records.push(record);
      }
      if (transfers.length) {
        assertGridRecordLinkTransfer({ ...live, records }, [...new Set(transfers.flatMap(({ links }) => links))]);
        const tableId = live.table.id, fieldId = live.field.id;
        const operation = live.field.recordLinkSettings?.multiple === false && !copied.reciprocal
          && transfers.some(({ links }) => links.length > 1)
          ? { type:'record:pasteLinks', tableId, fieldId, records:transfers }
          : { type:'record:updateMany', tableId, records:transfers.map(({ recordId, links }) => ({ recordId, values:{ [fieldId]:links } })) };
        state.apply([operation]);
        render();
        focusGridRecordLink(live.record.id, fieldId);
      }
      const failure = missed ? `部分内容粘贴失败，${missed} 个关联单元格超出当前表格` : '';
      if (!transfers.length && failure) throw Error(failure);
      state.announce(transfers.length ? `已粘贴关联${failure ? '。' + failure : ''}` : '所复制的范围没有可粘贴的关联');
    });
    return true;
  }

  async function pasteRecordLinkFromMenu(destination) {
    const selection = latestViewSelection;
    let text;
    try { text = await win.navigator.clipboard?.readText(); }
    catch { /* Browser policy may require the native paste shortcut. */ }
    if (disposed || owner.activeElement !== destination.address || latestViewSelection !== selection) return;
    const live = readGridRecordLink(destination.address);
    if (!live || destination.table.id !== live.table.id || destination.view.id !== live.view.id
      || destination.record.id !== live.record.id || destination.field.id !== live.field.id
      || destination.viewerContactId !== live.viewerContactId
      || JSON.stringify(destination.field.recordLinkSettings) !== JSON.stringify(live.field.recordLinkSettings)
      || JSON.stringify(destination.record.values[destination.field.id]) !== JSON.stringify(live.record.values[live.field.id])) return;
    // The text-only clipboard API cannot verify the native association payload.
    if (!text?.trim() || text === recordLinkClipboard?.text) {
      const shortcut = /Mac/i.test(win.navigator.platform) ? '⌘V' : 'Ctrl+V';
      state.announce(`请按 ${shortcut} 粘贴关联记录`);
      return;
    }
    pasteGridAssociationText(live, text);
  }

  function gridRecordLinkClipboard(source) {
    const settings = source.field.recordLinkSettings;
    if (settings?.sourceResourceId && !resolveSmartRelationTarget(source.document, source.field, source.table.id)) return;
    const key = makeId('link_clipboard');
    const range = !settings?.reciprocalFieldId && gridCellRange?.fieldIds.length === 1 && gridCellRange.cells.includes(source.cell)
      ? gridCellRange : undefined;
    const cells = range?.cells ?? [source.cell];
    const text = cells.map(cell => [...cell.querySelectorAll('.sd-link-chip [data-action=record-detail]')]
      .map(label => label.textContent.replace(/[\t\r\n]/g, ' ')).join('、')).join('\n');
    const records = range ? source.table.records : [source.record];
    const byId = new Map(records.map(record => [record.id, record]));
    const rows = (range?.ids ?? [source.record.id]).map(id => [...(byId.get(id)?.values[source.field.id] ?? [])]);
    return {
      formats:{ 'text/plain':text, [recordLinkClipboardType]:key },
      copied:{ key, text, tableId:source.table.id, fieldId:source.field.id, viewerContactId:source.viewerContactId,
        sourceKey:gridRecordLinkSourceKey(source.field, source.table.id), reciprocal:Boolean(settings?.reciprocalFieldId),
        settings:JSON.stringify(settings ?? {}), rows },
    };
  }

  function gridCellRangeText({ ids, fieldIds }) {
    const { document, table, view, options } = current();
    const projection = projectView(document, { tableId:table.id, viewId:view.id, search, options });
    const records = new Map(projection.records.map(record => [record.id, record]));
    const fields = new Map(projection.fields.map(field => [field.id, field]));
    const labels = recordLinkPresentations(projection.table, document, projection.fields);
    return serializeTsv(ids.map(id => fieldIds.map(fieldId => {
      const record = records.get(id), field = fields.get(fieldId);
      if (!record || !field || smartFieldSourceDeleted(field)) return '';
      if (field.type === 'recordLink') return (record.values[fieldId] ?? [])
        .map(value => recordLinkLabel(labels.get(fieldId), value)).join('、');
      if (field.type === 'url') return smartHyperlinkAddress(record.values[fieldId]);
      const pending = state.input(table.id, id, fieldId);
      return pending ? String(pending.raw ?? '') : formatSmartValue(field, record.values[fieldId]);
    })));
  }

  function canCopyPlainCellRange(cell, link) {
    return gridCellRange?.cells.includes(cell)
      && (!link || gridCellRange.fieldIds.length > 1 || link.field.recordLinkSettings?.reciprocalFieldId);
  }

  function openRecordLinkCellMenu(address, point) {
    dismissMenu?.();
    const range = gridCellRange?.cells.includes(readGridCell(address)) ? gridCellRange : null;
    dismissMenu = openSmartMenu(element, address, '关联单元格', [
      { value:'copy', label:'复制' }, { value:'paste', label:'粘贴' },
      ...(range && editable && range.preserved < range.cells.length ? [{ value:'clear', label:'清空内容' }] : []),
    ], action => {
      if (action === 'clear') return clearGridContents(range);
      const cell = readGridRecordLink(address);
      if (!cell || owner.activeElement !== address) return;
      if (action === 'paste') { void pasteRecordLinkFromMenu(cell).catch(report); return; }
      try {
        const payload = gridRecordLinkClipboard(cell);
        if (!payload) throw Error('关联来源已不可用');
        writeClipboardFormats(payload.formats, { document:owner });
        recordLinkClipboard = payload.copied;
        state.announce('已复制关联');
      } catch (error) { report(error); }
    }, { point });
  }

  function openSmartImportPicker() {
    if (hasPendingSettings()) throw Error('设置有未提交修改，请先确定或取消设置');
    const getProject = options.getSmartImportProject;
    const picker = owner.createElement('dialog');
    picker.className = 'resource-library-dialog';
    picker.setAttribute('aria-label', '导入已有智能表格');
    picker.setAttribute('data-smart-import-picker', '');
    picker.setAttribute('data-resource-library-disabled', '');
    const root = owner.createElement('div');
    root.className = 'resource-library-root';
    picker.append(root);
    let library;
    const signal = recipientLifetime.signal;
    const finish = () => {
      signal.removeEventListener('abort', finish);
      library?.destroy();
      picker.remove();
    };
    const close = () => picker.close();
    owner.body.append(picker);
    try {
      library = mountResourceLibrary(root, {
        getProject, title: '导入已有智能表格', openLabel: '导入副本', initialState: { category: 'smartTable' },
        filterRecord: record => record.kind === 'smartTable' && record.id !== options.smartImportTargetId,
        onClose: close,
        onOpen: async record => {
          choiceCells.commit();
          await state.flush();
          if (!editable || signal.aborted || !picker.open) throw Error('导入窗口或编辑权限已改变，请重新打开。');
          if (hasPendingSettings()) throw Error('设置有未提交修改，请先确定或取消设置');
          if (isUploadingAttachments()) throw Error('附件正在上传，请等待上传完成');
          const selected = resolveResource(getProject(), record);
          const source = selected.resource?.smartTable ?? selected.block?.smartTable;
          if (!source) throw Error('来源智能表格已不可用，请重新选择。');
          const result = state.importTables(source);
          close();
          const table = state.getDocument().tables.find(item => item.id === result.activeTableId);
          switchView(table.id, table.views[0].id);
          if (result.usesDifferentCalendar) state.announce('导入的数据表使用当前智能表格的工作日历');
        },
      });
      const notice = owner.createElement('p');
      notice.textContent = '导入的自动任务默认为暂停。';
      root.querySelector('.resource-library__header h2').after(notice);
      picker.addEventListener('close', () => {
        finish();
        if (!signal.aborted) element.querySelector('[data-action=import-smart-table]')?.focus({ preventScroll: true });
      }, { once: true });
      signal.addEventListener('abort', finish, { once: true });
      picker.showModal();
      library.focusSearch();
    } catch (error) {
      finish();
      throw error;
    }
  }

  async function handleAction(action,target, pickerOrigin, point) {
    const scope = relatedScope(target);
    if (action === 'grid-clear') return clearGridContents(gridCellRange);
    if (action === 'grid-deselect') return clearGridCellRange();
    if (action === 'grid-edit-text') return editGridText(gridTextInput);
    if (action === 'grid-select-text') {
      const area = panel?.node.querySelector('[data-grid-revision]');
      area?.focus();
      area?.select();
      return;
    }
    if (action === 'wps-relation-access' && options.wpsRelationSources) {
      target.disabled = true;
      try {
        await options.wpsRelationSources.authorize({ signal: recipientLifetime.signal, windowImpl: win });
        if (!disposed) state.announce('已完成 WPS 关联来源授权');
      } catch (error) { if (!disposed) report(error); }
      finally { if (target.isConnected) target.disabled = false; }
      return;
    }
    if(isUploadingAttachments()){report(Error('附件正在上传，请等待上传完成'));return;}
    if(writeActions.has(action)&&!editable){report(Error('当前为只读，未提交输入和设置已保留，可导出草稿'));return;}
    if (action === 'import-smart-table' && options.getSmartImportProject) return guard(openSmartImportPicker);
    if (action === 'field-header-color' || action === 'field-menu' && headerColorPopover?.anchor === target) return showHeaderColors(target);
    if (action.startsWith('field-group-')) return gridFieldGroupAction(action, target, point);
    if (action === 'run-smart-button') return runSmartButton(target);
    if (action === 'run-smart-print') return guard(() => {
      const { recordId, buttonFieldId } = target.dataset;
      const { id:printTableId } = recordContext(scope).table;
      const readDocument = () => {
        options.assertPrintButtonReadable?.();
        return state.isDirty() ? state.getSavedDocument() : state.getDocument();
      };
      const table = readDocument().tables.find(item => item.id === printTableId);
      const settings = table?.fields.find(field => field.id === buttonFieldId && field.type === 'button')?.buttonSettings;
      if (!target.isConnected || !smartButtonEnabled(settings) || settings.action.type !== 'printRecord'
        || !table.records.some(record => record.id === recordId)) throw Error('打印按钮配置或记录已改变');
      openSmartPrintPreview(openPanel, readDocument, {
        tableId:printTableId, templateId:settings.action.templateId, recordIds:[recordId], actorName:readPrintActorName(),
      });
    }, { flush:false });
    if (action === 'record-print') return guard(() => {
      const { table } = recordContext(scope);
      const { recordId } = target.dataset;
      const templates = (table.printTemplates ?? []).filter(smartPrintTemplateHasContent);
      openPanel({
        title: '选择打印模板',
        body: `<div class="sd-menu-list">${templates.map(template => button('print-template', template.title,
          `data-table-id="${esc(table.id)}" data-record-id="${esc(recordId)}" data-print-template-id="${esc(template.id)}"`)).join('')}</div>`,
      }, undefined, 'print-template-picker');
    }, { flush: false });
    if (action === 'print-template') return guard(() => {
      const { recordId, tableId: printTableId = tableId, printTemplateId: templateId } = target.dataset;
      const selection = { tableId: printTableId, templateId, actorName:readPrintActorName() };
      if (recordId) openSmartPrintPreview(openPanel, state.getDocument, { ...selection, recordIds: [recordId] });
      else openSmartPrintRecordPicker(openPanel, state.getDocument, selection);
    }, { flush: false });
    if (action === 'toggle-navigation') {
      navigationOpen = !navigationOpen;
      element.querySelector('.sd-navigation').hidden = !navigationOpen;
      target.setAttribute('aria-expanded', String(navigationOpen));
      target.title = (navigationOpen ? '收起' : '展开') + '侧栏';
      target.setAttribute('aria-label', (navigationOpen ? '收起' : '展开') + '数据表与视图');
      return;
    }
    if (action === 'switch-table') {
      const table = current().document.tables.find(item => item.id === target.dataset.tableId);
      if (!table || table.id === tableId) return;
      const remembered = table.views.find(view => view.id === lastView.get(table.id));
      return selectView(table.id, (remembered || table.views[0]).id);
    }
    if (action === 'child-records' && editable && !panel) {
      const alreadyOpen = target.getAttribute('aria-expanded') === 'true';
      dismissMenu?.(alreadyOpen);
      if (!alreadyOpen && target.isConnected) showChildRecordMenu(target);
      return;
    }
    if (action === 'plugins' && editable && options.uploadAttachment && !panel) {
      const alreadyOpen = target.getAttribute('aria-expanded') === 'true';
      dismissMenu?.(alreadyOpen);
      if (alreadyOpen || !target.isConnected) return;
      const { table, view } = current();
      dismissMenu = openSmartMenu(element, target, '插件', [
        { value: 'custom-print', label: '自定义打印' },
        { value: 'attachment-batch', label: '批量上传附件' },
      ], choice => {
        if (choice === 'custom-print') {
          void handleAction(choice, target).catch(report);
          return;
        }
        void guard(() => {
          if (!editable || !target.isConnected || table.id !== tableId || view.id !== viewId || panel) return;
          openAttachmentBatch(current(), '.sd-toolbar [data-action=plugins]');
        });
      });
      return;
    }
    if (action === 'batch' && editable) return guard(() =>
      openFieldBatch(current, search, openPanel, operations => {
        state.apply(operations);
        closePanel();
        render();
      }, () => editable && !state.isBusy()));
    if (action === 'fields') {
      const context = current();
      if (context.view.type === 'grid') {
        if (!panel) toggleGridFieldPopover(target, context);
        return;
      }
    }
    if (action === 'rowHeight' || action === 'field-menu') return guard(() => {
      if (!target.isConnected) return;
      const alreadyOpen = target.getAttribute('aria-expanded') === 'true';
      dismissMenu?.();
      if (alreadyOpen) return;
      const c = current(), fieldId = target.dataset.fieldId;
      const field = c.table.fields.find(item => item.id === fieldId);
      if (action === 'field-menu' && !field) return;
      const choices = action === 'rowHeight' ? heightChoices(c.options.rowHeight) : [
        ...(editable ? [
          ...(!isRetiredSmartField(field) ? [{value:'edit', label:'编辑字段'}] : []),
          ...(c.view.type === 'grid' && field.type === 'attachment' && options.uploadAttachment ? [{value:'attachment-batch', label:'批量上传附件'}] : []),
          {value:'description', label:'字段描述'},
          ...(c.view.type === 'grid' ? [{value:'header-color', label:'设置字段标题颜色'}] : []),
          ...(c.view.type === 'grid' ? fieldGroupingChoices(c.options, groupingFieldIds(c, target)) : []),
          {value:'insert-left', label:'向左插入字段'}, {value:'insert-right', label:'向右插入字段'},
          ...(isRetiredSmartField(field) || field.type === 'personInfoResult' ? [] : [{value:'duplicate', label:'复制字段配置并插入'}]),
        ] : []),
        {value:'group', label:'按此字段分组'},
        ...(editable && c.view.type === 'grid' ? [
          {value:'freeze', label:'冻结至此字段'},
          ...(c.options.freezeThroughFieldId ? [{value:'unfreeze', label:'取消冻结'}] : []),
        ] : []),
        {value:'hide', label:'隐藏字段'},
        ...(editable ? [...dateReminderActions]
          .filter(([, { trigger }]) => supportsHeaderReminder(field, trigger))
          .map(([value, { label }]) => ({ value, label })) : []),
        ...fieldSortChoices(field),
      ];
      dismissMenu = openSmartMenu(element, target, field?.title || '行高', choices, choice => {
        if (choice === 'header-color') { showHeaderColors(target); return; }
        if (choice.startsWith('field-group-')) { void handleAction(choice, target).catch(report); return; }
        void guard(async () => {
          if (c.table.id !== tableId || c.view.id !== viewId) return;
          if (['edit', 'description', 'insert-left', 'insert-right', 'duplicate'].includes(choice)) return handleAction(`field-${choice}`, target);
          if (dateReminderActions.has(choice)) return handleAction(choice, target);
          if (choice === 'attachment-batch') {
            if (!editable || field.type !== 'attachment') return;
            openAttachmentBatch(current(), `[data-action=field-menu][data-field-id="${win.CSS.escape(fieldId)}"]`, fieldId);
            return;
          }
          const options = current().options;
          let patch;
          if (action === 'rowHeight') patch = {rowHeight:choice};
          else if (choice === 'freeze' || choice === 'unfreeze') {
            if (!editable || !target.isConnected) return;
            patch = {freezeThroughFieldId: choice === 'freeze' ? fieldId : ''};
          }
          else if (choice === 'hide') patch = {hiddenFieldIds:[...new Set([...(options.hiddenFieldIds || []), fieldId])]};
          else {
            const key = choice === 'group' ? 'groups' : 'sorts';
            const optionOrder = key === 'sorts' && field.type === 'select' && !field.choiceReference;
            patch = {[key]:[{fieldId, direction:choice === 'desc' ? 'desc' : 'asc', ...(optionOrder ? { optionOrder: true } : {})}, ...(options[key] || []).filter(rule => rule.fieldId !== fieldId)]};
            if (key === 'sorts' && options.autoSort === false) patch.recordOrder = sortOnce(current(), patch.sorts);
          }
          state.setViewOptions(tableId, viewId, patch);
          render();
        });
      }, { point });
    }, { flush: false });
    if(['filters','sorts','groups','conditionalFormats','fields','settings'].includes(action)) return guard(()=>{
      const c=current(), definition=configurationPanel(action,c);
      const form = openPanel(definition,async form=>{
        const values=new FormData(form); let patch={};
        if(['filters','sorts','groups','conditionalFormats'].includes(action)){patch[action]=readRules(form,action,c.table);if(action==='filters')patch.filterMode=values.get('filterMode');}
        if (action === 'sorts') {
          const autoSort = values.has('autoSort');
          if (c.options.autoSort !== undefined || !autoSort) patch.autoSort = autoSort;
          if (!autoSort && patch.sorts.length) patch.recordOrder = sortOnce(current(), patch.sorts);
        }
        if (action === 'fields') {
          const latest = current();
          if (latest.table.id !== c.table.id || latest.view.id !== c.view.id || editable !== c.editable
            || latest.table.fields.length !== c.table.fields.length || latest.table.fields.some((field, index) => field.id !== c.table.fields[index].id)) {
            throw Error('字段或视图已改变，请重新打开字段管理');
          }
          patch.hiddenFieldIds = [...form.querySelectorAll('[data-field-visible]')].filter(input => !input.checked).map(input => input.dataset.fieldVisible);
          patch.fieldOrder = [...form.querySelectorAll('[data-managed-field]')].map(row => row.dataset.managedField);
        }
        if (action === 'settings') {
          for (const name of ['titleFieldId', 'groupFieldId', 'dateFieldId', 'startFieldId', 'endFieldId', 'coverFieldId', 'timelineColor', 'calendarLayout']) {
            if (values.has(name)) patch[name] = values.get(name) || '';
          }
          if (['kanban', 'gallery'].includes(c.view.type)) patch.showFieldNames = values.has('showFieldNames');
          if (c.view.type === 'gantt' && (values.has('shadeWeekends') || c.options.shadeWeekends !== undefined)) {
            patch.shadeWeekends = values.has('shadeWeekends');
          }
        }
        state.setViewOptions(tableId,viewId,patch);
        if(action==='settings'&&editable&&values.get('title')!==c.view.title)state.apply([{type:'view:update',tableId,viewId,patch:{title:values.get('title')}}]);
        closePanel();render();
      },action,{wide:['filters','sorts','groups','conditionalFormats'].includes(action)});
      if (action === 'filters') personFilters.refresh();
      if (action === 'fields') {
        const opened = panel;
        const order = bindSmartFieldOrder(form, {
          canMove: () => panel === opened && !disposed && tableId === c.table.id && viewId === c.view.id
            && editable === c.editable && !state.isBusy() && !attachments.isBusy(),
          onMove: trackPanelDraft,
        });
        opened.cancelDrag = order.cancel;
        opened.onDismiss = order.destroy;
      }
    });
    if(action==='find'){element.querySelector('.sd-searchbar').hidden=false;element.querySelector('[data-record-search]').focus();return;}
    if(action==='search-clear'){search='';render();return;}
    if(action==='save')return save();
    if(action==='close')return requestClose();
    if (action === 'undo' || action === 'redo') { changeHistory(action); return; }
    if(action==='panel-cancel'){if(panel?.kind==='close'){panel.resolve(false);closePending=false;}closePanel();return;}
    if(action==='add-rule'){element.querySelector('[data-rule-list]').insertAdjacentHTML('beforeend',ruleRow(panel.kind,current().table));if(panel.kind==='filters')personFilters.refresh();trackPanelDraft();return;}
    if(action==='remove-rule'){target.closest('[data-rule]').remove();personFilters.dismiss();trackPanelDraft();return;}
    if (action === 'collapse-all' || action === 'expand-all') {
      if (panel?.dirty) { report(Error('分组条件尚未应用，请先应用或取消后折叠记录')); return; }
      if (action === 'expand-all') collapsed.clear();
      else {
        const c = current(), { groups } = projectView(c.document, { tableId, viewId, search, options: c.options });
        const visit = (items, path = '') => items.forEach((group, index) => {
          const id = c.view.type === 'grid' ? group.key : `${path}/${index}:${group.key}`;
          collapsed.add(id);
          visit(group.children, id);
        });
        visit(groups);
      }
      closePanel(); render(); return;
    }
    if (action === 'field-duplicate' || action === 'field-description') return guard(() => {
      if (!editable || !target.isConnected) return;
      const c = current(), field = c.table.fields.find(item => item.id === target.dataset.fieldId);
      if (!field) throw Error('原字段已不存在，请重新选择');
      if (action === 'field-duplicate') {
        state.apply([{ type: 'field:duplicate', tableId: c.table.id, fieldId: field.id }]);
        render();
        focusNewField(c);
        return;
      }
      const description = `<label class="sd-setting-label">${esc(field.title)}<textarea name="description" aria-label="字段描述" rows="4" maxlength="${SMART_DOCUMENT_LIMITS.text}" autofocus>\n${esc(field.description)}</textarea></label>`;
      openPanel({ title: '字段描述', body: description, submit: '确定' }, form => {
        state.apply([{ type: 'field:update', tableId: c.table.id, fieldId: field.id, patch: { description: form.elements.description.value } }]);
        closePanel();
        render();
      }, 'field-description', { anchor: target });
    });
    if(['field-edit','field-add','field-insert-left','field-insert-right'].includes(action) || dateReminderActions.has(action))return guard(()=>{
      if(panel?.kind==='fields'&&panel.dirty){report(Error('字段显示设置尚未应用，请先应用或取消后编辑字段'));return;}
      if(!editable){report(Error('只读身份可在字段管理中调整本次显示'));return;}
      const c = current(), sourceField = c.table.fields.find(item => item.id === target.dataset.fieldId);
      const field = action === 'field-edit' ? sourceField : undefined;
      const reminder = dateReminderActions.get(action);
      if (reminder && (!target.isConnected || !supportsHeaderReminder(sourceField, reminder.trigger))) {
        throw Error('字段已改变，请重新打开提醒设置');
      }
      const position = action === 'field-insert-left' ? 'before' : action === 'field-insert-right' ? 'after' : undefined;
      if (position && !target.isConnected) return;
      const anchor = !reminder && target.closest('.sd-grid-field-edge,th[scope=col]') ? target : null;
      if (!reminder) {
        openTableFieldSettings({ field, anchor, position, anchorFieldId:target.dataset.fieldId });
        return;
      }
      const title = `${sourceField.title.slice(0, SMART_DOCUMENT_LIMITS.title - reminder.label.length - 3).replace(/[\uD800-\uDBFF]$/u, '')} · ${reminder.label}`;
      const form = openPanel(dateReminderPanel(reminder, sourceField, c.table, notificationsAvailable, makeId('reminder_time'), notificationsProjectInbox), () => {
        const live = current();
        checkReminderContext(live);
        const settings = reminderDraft.read();
        if (!settings || (!notificationsProjectInbox && !settings.contactFieldId)) throw Error('请检查提醒设置和接收人');
        if (notificationsAvailable) settings.enabled = true;
        state.apply([{ type: 'field:add', tableId: live.table.id, field: { type: 'automation', title, automationSettings: settings } }]);
        closePanel();
        render();
        focusNewField(live);
      }, 'date-reminder', { anchor: target });
      const reminderDraft = bindDateReminder(form, reminder.trigger, sourceField, c.table);
      function checkReminderContext(live) {
        if (disposed || !editable || state.isBusy() || isUploadingAttachments() || panel?.node !== form.closest('.sd-panel')
          || live.table.id !== c.table.id || live.view.id !== c.view.id) {
          throw Error('当前无法设置提醒，请重新打开字段菜单');
        }
      }
      reminderDraft.more.addEventListener('click', () => {
        try {
          checkReminderContext(current());
          const settings = reminderDraft.read();
          if (!settings) throw Error('请检查提醒设置');
          if (notificationsAvailable) settings.enabled = true;
          openTableFieldSettings({ automationPreset:{ label:reminder.label, title, settings } });
        } catch (error) { report(error); }
      });
    });
    if(action==='field-remove') {
      const c = current();
      const field = c.table.fields.find(item => item.id === target.dataset.fieldId);
      if (!field) return;
      const filled = c.table.records.filter(record => record.values[field.id] != null && record.values[field.id] !== '').length;
      const link = field.recordLinkSettings;
      const opposite = link?.reciprocalFieldId && c.document.tables.find(item => item.id === link.tableId);
      const reverse = opposite && opposite.fields.find(item => item.id === link.reciprocalFieldId);
      const pair = reverse ? `也会移除「${opposite.title}」中的反向字段「${reverse.title}」和相关关联。` : '';
      const parts = (field.invoiceRecognitionSettings ?? field.ocrRecognitionSettings)?.parts.length ?? field.documentExtractionSettings?.outputs.length;
      confirmAction('删除字段', `删除「${field.title}」将移除 ${filled} 条已填写值及引用此字段的视图配置。${pair}${parts ? `同时移除 ${parts} 个识别结果字段。` : ''}可撤销恢复。`, () => {
        state.apply([{ type:'field:remove', tableId, fieldId:field.id }]);
        closePanel();
        render();
      });
      return;
    }
    if(action==='summary'){const fieldId=target.dataset.fieldId,c=current();openPanel({title:'字段汇总',body:`<label>汇总方式<select name="aggregate">${Object.entries({count:'记录计数',filled:'非空计数',sum:'合计',average:'平均值',min:'最小值',max:'最大值'}).map(([id,label])=>`<option value="${id}"${c.options.summaries?.[fieldId]===id?' selected':''}>${label}</option>`).join('')}</select></label>`,submit:'应用'},form=>{state.setViewOptions(tableId,viewId,{summaries:{...c.options.summaries,[fieldId]:new FormData(form).get('aggregate')}});closePanel();render();});return;}
    if(action==='table-add'||action==='table-rename'||action==='view-add'||action==='view-rename')return guard(()=>{
      const kind=action.startsWith('table')?'table':'view', c=current(), targetTableId=target.dataset.tableId||tableId,table=c.document.tables.find(t=>t.id===targetTableId),object=action.endsWith('rename')?(kind==='table'?table:table.views.find(v=>v.id===(target.dataset.viewId||viewId))):null;
      openPanel(objectPanel(kind, object), form => {
        const data = new FormData(form), type = data.get('type');
        const title = data.get('title')?.trim() || SMART_VIEW_TYPES[type];
        const patch = { title, ...(kind === 'table' ? { description:data.get('description') || '' } : {}) };
        const existing = new Set((kind === 'table' ? c.document.tables : table.views).map(item => item.id));
        state.apply([{ type:`${kind}:${object?'update':'add'}`, ...(kind === 'view' ? { tableId:targetTableId } : {}),
          ...(object ? { [`${kind}Id`]:object.id, patch } : kind === 'table' ? { table:patch } : { view:{ ...patch, type, options:type === 'flow' ? initialFlowOptions(table) : {} } }) }]);
        if (!object) {
          const tables = state.getDocument().tables;
          const destination = kind === 'table' ? tables.find(item => !existing.has(item.id)) : tables.find(item => item.id === targetTableId);
          tableId = destination.id;
          viewId = (kind === 'table' ? destination.views[0] : destination.views.find(item => !existing.has(item.id))).id;
        }
        closePanel();
        render();
      }, 'object');
    });
    if(action==='table-menu'||action==='view-menu'){
      const table=current().document.tables.find(t=>t.id===(target.dataset.tableId||tableId)),kind=action==='table-menu'?'table':'view',object=kind==='table'?table:table.views.find(v=>v.id===(target.dataset.viewId||viewId));
      const ids = `data-table-id="${esc(table.id)}" data-view-id="${esc(object.id)}"`;
      const exportView = kind === 'view' && object.type === 'grid' ? button('view-export', '导出数据', ids) : '';
      const publishForm = kind === 'view' && object.type === 'form' && options.formPublication && editable ? button('form-share', '分享表单', ids) : '';
      const edits = editable ? button(`${kind}-rename`, '重命名 / 说明', ids) + button(`${kind}-duplicate`, '创建副本', ids) + button(`${kind}-remove`, '删除', `${ids} class="sd-danger"`) : '';
      const print = kind === 'table' ? button('custom-print', '自定义打印', `data-table-id="${esc(table.id)}"`) : '';
      openPanel({title:object.title,body:`<div class="sd-menu-list">${print}${exportView}${publishForm}${edits}</div>`},null);return;
    }
    if (action === 'form-share' && editable) return openFormPublication({ tableId: target.dataset.tableId, viewId: target.dataset.viewId });
    if (action === 'form-share-copy') {
      const input = target.closest('form')?.elements.formShareUrl;
      if (!input) return;
      try { await win.navigator.clipboard.writeText(input.value); state.announce('已复制填写链接'); }
      catch { input.select(); }
      return;
    }
    if (action === 'custom-print' || ['print-template-add', 'print-template-add-text', 'print-template-edit', 'print-template-remove'].includes(action)) return guard(() => {
      const context = current();
      const targetTableId = target.dataset.tableId || context.table.id;
      const templateId = target.dataset.printTemplateId;
      const trigger = panel?.trigger ?? target;
      const readTable = () => {
        const table = state.getDocument().tables.find(item => item.id === targetTableId);
        if (!table) throw Error('打印模板的数据表已不存在');
        return table;
      };
      const showManager = () => {
        const anchor = trigger?.isConnected ? trigger : targetTableId === tableId
          ? element.querySelector('.sd-toolbar [data-action=custom-print]')
          : element.querySelector(`[data-action=table-menu][data-table-id="${win.CSS.escape(targetTableId)}"]`);
        openPanel(printTemplateManager(readTable(), editable), null, 'print-templates', { wide:true, trigger:anchor });
      };
      if (action === 'custom-print') { showManager(); return; }
      if (!editable) throw Error('当前没有编辑打印模板的权限');
      const table = readTable();
      const template = (table.printTemplates ?? []).find(item => item.id === templateId);
      if (templateId && !template) throw Error('打印模板已不存在');
      const viewOptions = table.id === context.table.id ? context.options : table.views[0].options;
      const updateTemplates = nextTemplate => {
        if (!editable) throw Error('当前没有编辑打印模板的权限');
        const templates = readTable().printTemplates ?? [];
        if (template && JSON.stringify(templates.find(item => item.id === template.id)) !== JSON.stringify(template)) {
          throw Error('打印模板已改变，请重新打开后再修改');
        }
        const printTemplates = template
          ? templates.flatMap(item => item.id !== template.id ? [item] : nextTemplate ? [nextTemplate] : [])
          : [...templates, nextTemplate];
        state.apply([{ type:'table:update', tableId:targetTableId, patch:{ printTemplates } }]);
        render();
        showManager();
      };
      if (action === 'print-template-remove') {
        if (!template) throw Error('打印模板已不存在');
        openPanel({ title:'删除打印模板', submit:'确定删除', exportDraft:false,
          body:`<p>删除「${esc(template.title)}」将清除引用此模板的打印按钮配置。</p>` }, () => updateTemplates(), 'confirm', { trigger });
        return;
      }
      const form = openPanel(printTemplateEditor(table, template, viewOptions, action === 'print-template-add-text' ? 'text' : 'grid'), submitted => {
        updateTemplates(readPrintTemplate(submitted, template?.id ?? makeId('print'), order.readDetail(), order.readLayout(), order.readTextLayout()));
      }, 'print-template-settings', { wide:true, trigger });
      const order = bindPrintTemplateEditor(form, { canEdit:() => editable && !state.isBusy() && form.isConnected, onMove:trackPanelDraft,
        getDocument:state.getDocument, getSavedDocument:options.getSavedPersonInfoDocument ?? state.getSavedDocument,
        tableId:targetTableId, template, fields:table.fields, clipboard:printClipboard,
        readActorName:readPrintActorName, uploadImage:options.uploadRichTextImage });
      panel.onDismiss = order.destroy;
      panel.cancelDrag = order.cancel;
    });
    if (action === 'view-export') {
      const ids = `data-table-id="${esc(target.dataset.tableId)}" data-view-id="${esc(target.dataset.viewId)}"`;
      openPanel({ title:'导出数据', body:`<div class="sd-menu-list">${button('export-xlsx', 'Excel (XLSX) · 当前视图记录', ids)}${attachmentExportActions(ids)}</div>` }, null, '', { trigger: panel?.trigger });
      return;
    }
    if(['table-duplicate','view-duplicate','table-remove','view-remove'].includes(action))return guard(()=>{
      const kind=action.startsWith('table')?'table':'view',table=current().document.tables.find(t=>t.id===(target.dataset.tableId||tableId)),id=kind==='table'?table.id:target.dataset.viewId,operation={type:action.replace('-',':'),tableId:table.id,...(kind==='view'?{viewId:id}:{})};
      const apply=()=>{state.apply([operation]);closePanel();const c=current();tableId=c.table.id;viewId=c.view.id;render();};
      if (!action.endsWith('remove')) return apply();
      if (kind === 'view') return confirmAction('删除视图', '删除视图只移除该视图配置，记录仍保留。可撤销恢复。', apply);
      const referenced = current().document.tables.some(item => item.id !== table.id && item.fields.some(field => {
        if (field.type === 'formula') return Boolean(field.formula) && parseSmartFormula(field.formula).columns.some(column => column.tableId === table.id);
        if (smartFieldSourceDeleted(field)) return false;
        const link = field.recordLinkSettings;
        return link?.tableId === table.id && !link.sourceResourceId || field.lookupSettings?.tableId === table.id;
      }));
      const impact = referenced ? '其他数据表中引用此表的字段会保留并显示引用失效。' : '';
      return confirmAction('删除数据表', `删除“${table.title}”包含 ${table.records.length} 条记录和 ${table.views.length} 个视图。${impact}可撤销恢复。`, apply);
    });
    if(action==='add-record'){const defaults=target.dataset.defaultField?{[target.dataset.defaultField]:target.dataset.defaultValue||null}:{};return addRecord(defaults);}
    if(action==='add-group-record')return addGroupRecord(target);
    if(action==='form-cancel'){state.clearDraft(`form:${tableId}`);render();return;}
    if(action==='record-menu'){openRecordMenu(target.dataset.recordId, scope);return;}
    if (action === 'detail-child-add' || action === 'detail-child-open') {
      return showDetailChild(scope, action === 'detail-child-open' ? target.dataset.recordId : undefined);
    }
    if (action === 'record-link-remove') {
      const { linkOwner, linkRemove, fieldId } = target.dataset;
      const formControl = target.closest('[data-record-form]')?.querySelector(`[data-form-field="${fieldId}"]`);
      const inDetail = !!target.closest('.sd-record-detail');
      return guard(() => {
        const { table } = recordContext(scope);
        const field = table.fields.find(item => item.id === fieldId && item.type === 'recordLink');
        const record = table.records.find(item => item.id === linkOwner);
        if (!field || isAutomaticRecordLink(field) || smartFieldSourceDeleted(field) || (!record && !formControl?.isConnected)) throw Error('关联记录的输入位置已改变');
        const currentLinks = formControl ? parseSmartInput(field, formControl.value) : record.values[fieldId];
        const links = (currentLinks || []).filter(id => id !== linkRemove);
        if (formControl) {
          formControl.value = links.join(', ');
          formControl.dispatchEvent(new win.Event('input', { bubbles: true }));
        } else state.apply([{ type: 'record:update', tableId: table.id, recordId: record.id, values: { [fieldId]: links } }]);
        render();
        const area = inDetail ? '.sd-record-detail' : '.sd-stage';
        element.querySelector(`${area} [data-action=record-link-pick][data-record-id="${linkOwner}"][data-field-id="${fieldId}"]`)?.focus({ preventScroll: true });
      }, { flush: !formControl });
    }
    if (action === 'record-link-pick') {
      const { recordId, fieldId } = target.dataset;
      const pickerArea = target.closest('.sd-record-detail') ? '.sd-detail-host' : '.sd-stage';
      const originView = latestViewSelection;
      const formOrigin = target.closest('[data-record-form]');
      const inputSelector = `[data-form-field="${win.CSS.escape(fieldId)}"]`;
      const originControl = formOrigin?.querySelector(inputSelector);
      return guard(() => {
        const { table, options:viewOptions, document } = recordContext(scope);
        const record = table.records.find(item => item.id === recordId);
        const field = table.fields.find(item => item.id === fieldId && item.type === 'recordLink');
        if ((!record && !originControl?.isConnected) || !field) throw Error('关联记录的输入位置已改变');
        if (smartFieldSourceDeleted(field)) throw Error(smartFieldSourceDeletedMessage);
        if (isAutomaticRecordLink(field)) throw Error('自动匹配字段不能手动编辑');
        const selectedLinks = (formOrigin ? parseSmartInput(field, originControl.value) : record.values[fieldId]) || [];
        function readCurrentFormControl() {
          const input = element.querySelector(`.sd-stage [data-record-form] ${inputSelector}`);
          if (!editable || originView !== latestViewSelection || table.id !== tableId || !input
            || JSON.stringify(parseSmartInput(field, input.value) ?? []) !== JSON.stringify(selectedLinks)) {
            throw Error('表单或编辑权限已改变，请重新打开关联选择器');
          }
          return input;
        }
        const formQuestion = !!formOrigin && !field.recordLinkSettings?.reciprocalFieldId;
        const appendOnly = !formOrigin && isManualOneWayRecordLink(field);
        if (appendOnly && field.recordLinkSettings?.multiple === false && selectedLinks.length) {
          const message = '暂不支持关联多条记录';
          if (pickerOrigin) pickerOrigin.onLimit(message);
          else showCellFeedback(target, message);
          return;
        }
        const existingLinks = appendOnly ? new Set(selectedLinks) : undefined;
        const selectionLimit = SMART_DOCUMENT_LIMITS.options - (existingLinks?.size ?? 0);
        const external = !!field.recordLinkSettings?.sourceResourceId;
        const wpsSourceId = field.recordLinkSettings?.wpsSource && field.recordLinkSettings.sourceResourceId;
        const wpsReader = wpsSourceId && options.wpsRelationSources;
        const lifetime = wpsReader && new win.AbortController();
        let refreshingSource = false;
        const sourceInfo = () => wpsReader?.info?.(wpsSourceId);
        const filter = field.recordLinkSettings?.filter;
        const draftFilterOwner = (form, ownerTable, linkField, attribute = 'data-record-create-field') => {
          if (!linkField.recordLinkSettings.filter.rules.some(rule => rule.currentFieldId)) return {};
          return { draftValues: parseRecordForm(ownerTable, readRecordForm(form, attribute)),
            context: { actor: state.getActor(), actorContact: state.getActorContact() } };
        };
        const filterOwner = () => formOrigin
          ? draftFilterOwner(readCurrentFormControl().closest('[data-record-form]'), table, field, 'data-form-field')
          : { recordId };
        const scopedRows = doc => projectSmartRecordLinkFilter(doc, table.id, field, filterOwner()).matchingIds;
        const getSource = doc => {
          const source = resolveSmartRelationTarget(doc, field, table.id);
          if (!source) throw Error('关联来源已改变，请重新打开选择器');
          return source;
        };
        const sourceViewId = field.recordLinkSettings?.viewId;
        const projectSourceView = source => projectRecordLinkSourceView(source, sourceViewId, readViewerContactId());
        const pickerDefinition = (doc, source, projection, links) => {
          const sameTable = !external && source.table.id === table.id;
          const info = sourceInfo();
          const cloudSource = info && { ...info, readLabel:formatWpsRelationUpdate(info.readAt) };
          const sourceUrl = appendOnly ? options.relationSourceUrl?.(source) : undefined;
          const selection = { existingLinks, formQuestion, cloudSource, sourceUrl };
          if (filter) return filteredRecordLinkPicker(doc, table.id, field, links, filterOwner(), sameTable ? viewOptions : {}, selection);
          const pickerOptions = projection?.view.options ?? (sameTable ? viewOptions : {});
          return scopedRecordLinkPicker(source, field, links, pickerOptions, projection, selection);
        };
        const source = getSource(document);
        const definition = pickerDefinition(document, source, projectSourceView(source), existingLinks ? [] : selectedLinks);
        if (!external && !formQuestion) definition.footerStart = '<button type="button" data-record-link-add-record data-write>＋ 添加记录</button>';
        const readPickerDocument = () => {
          const latestDocument = scope ? recordContext(scope).document : state.getDocument();
          const ownerTable = latestDocument.tables.find(item => item.id === table.id);
          const latest = ownerTable?.fields.find(item => item.id === fieldId);
          const latestRecord = ownerTable?.records.find(item => item.id === recordId);
          if (!formOrigin && !latestRecord) throw Error('关联记录已不存在');
          if (latest?.type !== 'recordLink' || JSON.stringify(latest.recordLinkSettings) !== JSON.stringify(field.recordLinkSettings)) throw Error('关联来源已改变，请重新打开选择器');
          if (!formOrigin && (existingLinks || wpsSourceId) && JSON.stringify(latestRecord.values[fieldId] || []) !== JSON.stringify(selectedLinks)) {
            throw Error('已有的关联记录已改变，请重新打开选择器');
          }
          return latestDocument;
        };
        pickerOrigin?.beforeOpen();
        const form = openPanel(definition, submitted => {
          if (refreshingSource) throw Error('正在刷新关联来源，请稍候');
          const latestDocument = readPickerDocument();
          const chosen = readSmartRecordLinkPicker(submitted);
          const links = existingLinks ? [...selectedLinks, ...chosen] : chosen;
          if (filter) assertRecordLinkFilterChoices(scopedRows(latestDocument), selectedLinks, links);
          else if (external || sourceViewId) {
            const latestSource = getSource(latestDocument);
            const records = projectSourceView(latestSource)?.records ?? latestSource.table.records;
            assertRecordLinkFilterChoices(new Set(records.map(item => item.id)), selectedLinks, links);
          }
          if (formOrigin) {
            const input = readCurrentFormControl();
            input.value = links.join(', ');
            input.dispatchEvent(new win.Event('input', { bubbles: true }));
          } else if (!existingLinks || chosen.length) {
            state.apply([{ type: 'record:update', tableId: table.id, recordId, values: { [fieldId]: links } }]);
          }
          closePanel();
          render();
          if (appendOnly && !pickerOrigin) {
            const row = win.CSS.escape(recordId), column = win.CSS.escape(fieldId);
            element.querySelector(`${pickerArea} [data-action=record-link-pick][data-record-id="${row}"][data-field-id="${column}"]`)?.focus({ preventScroll: true });
          }
        }, 'record-link', { wide:true, relatedPickerScope:scope, trigger:target,
          discardOnEscape: !field.recordLinkSettings?.reciprocalFieldId, onDismiss() {
          lifetime?.abort();
          pickerOrigin?.onDismiss();
        } });
        let pickerSession = bindSmartRecordLinkPicker(form, definition, { selectionLimit });
        if (external) {
          const sourcePanel = {
            document:source.document,
            readDocument: () => resolveSmartRelationTarget(document, field, table.id)?.document,
            update:refreshPickerSource,
          };
          panel.relationSource = sourcePanel;
          if (wpsReader) form.addEventListener('click', async event => {
            if (!event.target.closest('[data-record-link-refresh]') || refreshingSource) return;
            const submit = form.querySelector('button[type=submit]');
            refreshingSource = true;
            submit.disabled = true;
            setRefreshButton();
            try {
              await wpsReader.refreshSource(wpsSourceId, { signal:lifetime.signal });
              if (panel?.relationSource !== sourcePanel) return;
              refreshPickerSource();
              state.announce('关联来源已刷新');
            } catch (error) {
              if (panel?.relationSource === sourcePanel) report(error);
            } finally {
              refreshingSource = false;
              if (panel?.relationSource === sourcePanel) {
                submit.disabled = !editable;
                setRefreshButton();
              }
            }
          });

          function setRefreshButton() {
            const refresh = form.querySelector('[data-record-link-refresh]');
            if (!refresh) return;
            refresh.disabled = refreshingSource || !editable;
            refresh.textContent = refreshingSource ? '刷新中…' : '刷新';
          }

          function refreshPickerSource() {
            const doc = readPickerDocument(), currentSource = getSource(doc);
            const info = sourceInfo(), time = form.querySelector('[data-record-link-read-at]');
            if (time && info) {
              time.dateTime = info.readAt;
              time.textContent = formatWpsRelationUpdate(info.readAt);
            }
            if (currentSource.document === sourcePanel.document) return;
            const projection = projectSourceView(currentSource);
            const before = readSmartRecordLinkPicker(form);
            const allowed = filter ? scopedRows(doc) : new Set((projection?.records ?? currentSource.table.records).map(item => item.id));
            const saved = new Set(selectedLinks);
            const chosen = before.filter(id => saved.has(id) || allowed.has(id));
            const next = pickerDefinition(doc, currentSource, projection, chosen);
            const rebuilt = !pickerSession.refresh(next);
            if (rebuilt) {
              const picker = form.querySelector('[data-record-link-picker]');
              const query = picker.querySelector('[data-record-link-search]').value;
              const selectedOnly = picker.querySelector('[data-record-link-selected-only]')?.checked;
              const wasFocused = picker.contains(owner.activeElement);
              picker.outerHTML = next.body;
              pickerSession = bindSmartRecordLinkPicker(form, next, { selectionLimit });
              const search = form.querySelector('[data-record-link-search]');
              search.value = query;
              if (selectedOnly) form.querySelector('[data-record-link-selected-only]').checked = true;
              search.dispatchEvent(new win.Event('input', { bubbles:true }));
              if (wasFocused) search.focus({ preventScroll:true });
              setRefreshButton();
            }
            sourcePanel.document = currentSource.document;
            const status = form.querySelector('[data-record-link-status]');
            status.textContent = chosen.length !== before.length ? '部分新选记录已不可用，已取消勾选' : rebuilt ? '来源字段已更新，请检查筛选和排序' : '';
            status.classList.toggle('sd-error', chosen.length !== before.length);
            if (chosen.length !== before.length) trackPanelDraft();
          }
        }
        const recordCreationView = sourceTable => sourceViewId
          ? sourceTable.views.find(view => view.id === sourceViewId)
          : sourceTable.views.find(view => view.type === 'grid') ?? sourceTable.views[0];
        bindSmartRecordLinkCreation(form, {
          table: () => getSource(state.getDocument()).table,
          sourceView:appendOnly ? recordCreationView : undefined,
          getDocument: state.getDocument,
          actorContact: state.getActorContact, readViewerContactId,
          draftFilterOwner,
          canEdit: () => editable && !state.isBusy() && form.isConnected && (!scope || scope === relatedDetail),
          dismissInputs: () => { contactPicker.dismiss(); timePicker.dismiss(); datePicker.dismiss(); addressControls.close(); },
          dismissPicker: () => { if (panel?.node === form.parentElement) closePanel(); },
          manageField: appendOnly ? (action, sourceFieldId, parentDialog, onSchemaChange) => {
            const readContext = () => {
              if (!editable || disposed || state.isBusy() || !parentDialog.open || !form.isConnected) {
                throw Error('当前无法修改来源字段，请重新打开记录');
              }
              const document = readPickerDocument();
              return { document, table:getSource(document).table };
            };
            const live = readContext();
            const sourceField = live.table.fields.find(item => item.id === sourceFieldId);
            if (action !== 'add' && !sourceField) throw Error('原字段已不存在，请重新选择');
            if (['add', 'settings', 'rename'].includes(action)) {
              openTableFieldSettings({ field:sourceField, parentDialog, onSchemaChange, readContext });
              return;
            }
            const update = operation => {
              state.apply([operation]);
              render();
              onSchemaChange();
            };
            if (action === 'visibility') {
              const view = recordCreationView(live.table);
              if (!view) throw Error('来源视图已不存在，请重新打开记录');
              const hidden = new Set(view.options.hiddenFieldIds);
              if (hidden.has(sourceFieldId)) hidden.delete(sourceFieldId);
              else hidden.add(sourceFieldId);
              update({ type:'view:update', tableId:live.table.id, viewId:view.id,
                patch:{ options:{ ...view.options, hiddenFieldIds:[...hidden] } } });
              return;
            }
            update({ type:`field:${action}`, tableId:live.table.id, fieldId:sourceFieldId });
          } : undefined,
          create(inputForm) {
            const source = getSource(scope ? readPickerDocument() : state.getDocument()).table;
            const links = readSmartRecordLinkPicker(form);
            if (field.recordLinkSettings?.multiple !== false && links.length >= selectionLimit) {
              throw Error(`关联数量已达 ${SMART_DOCUMENT_LIMITS.options} 条上限`);
            }
            const values = validateRecordForm(source, readRecordForm(inputForm, 'data-record-create-field'), state.getActorContact());
            const next = state.apply([{ type: 'record:add', tableId: source.id, record: { values } }]);
            return getSource(next).table.records.at(-1).id;
          },
          refresh(id) {
            const doc = state.getDocument();
            const source = getSource(doc);
            const projection = projectSourceView(source);
            const previouslySelected = readSmartRecordLinkPicker(form);
            const matches = id && (filter ? scopedRows(doc).has(id) : !projection || projection.records.some(record => record.id === id));
            const ids = !matches ? previouslySelected : field.recordLinkSettings?.multiple === false ? [id] : [...previouslySelected, id];
            const next = pickerDefinition(doc, source, projection, ids);
            if (!pickerSession.refresh(next, { allowFieldChanges:!id })) {
              form.querySelector('[data-record-link-picker]').outerHTML = next.body;
              pickerSession = bindSmartRecordLinkPicker(form, next, { selectionLimit });
            }
            if (!id) return;
            form.querySelector('[data-record-link-status]').textContent = matches ? '添加记录成功' : '记录已添加，未满足关联条件';
            form.querySelector('[data-record-link-status]').classList.remove('sd-error');
            if (!formOrigin && source.table.id === table.id) render();
            form.querySelector(`[data-record-link-row="${id}"]`)?.scrollIntoView({ block: 'nearest' });
            trackPanelDraft();
          },
        });
      }, { flush: !formOrigin });
    }
    if (action === 'record-link-preview') return guard(() => showLinkedRecords(target), { flush: false });
    if (action === 'record-detail') {
      const { recordId, recordTableId, recordViewId, recordResourceId } = target.dataset;
      if (recordResourceId) return guard(() => showExternalRecord(recordResourceId, recordTableId, recordViewId, recordId, target,
        target.hasAttribute('data-record-wps-source')), { flush: false });
      if (target.hasAttribute('data-link-owner-table')) return showLinkedRecordLabel(target);
      if (scope) return guard(() => {
        const { document, table } = recordContext(scope);
        if (!recordTableId || recordTableId === table.id) {
          if (!table.records.some(record => record.id === recordId)) throw Error('关联记录已不存在');
          closePanel(); detailId = recordId;
          setRelatedDetail({ ...scope, recordId });
          renderDetail();
          return;
        }
        const source = document.tables.find(item => item.id === recordTableId);
        if (!source?.records.some(record => record.id === recordId)) throw Error('关联记录已不存在');
        const sourceView = source.views.find(item => item.id === recordViewId) ?? source.views[0];
        const previous = snapshotDetail();
        closePanel();
        setRelatedDetail({ tableId:source.id, viewId:sourceView.id, recordId, previous, restorePreview() {
          element.querySelector('.sd-record-detail [data-action=detail-close]')?.focus({ preventScroll:true });
        } });
        detailId = recordId;
        renderDetail();
      });
      if (recordTableId && recordTableId !== tableId) {
        const source = current().document.tables.find(table => table.id === recordTableId);
        if (!source?.records.some(record => record.id === recordId)) throw Error('关联记录已不存在');
        const sourceView = source.views.find(view => view.id === recordViewId) ?? source.views[0];
        if (await selectView(source.id, sourceView.id)) { detailId = recordId; renderDetail(); }
        return;
      }
      return guard(() => {
        const origin = !detailId || relatedDetail ? { recordId, action:panel?.kind === 'record-menu' ? 'record-menu' : action } : undefined;
        closePanel();
        renderDetail(setOwnerDetail(recordId, origin));
      });
    }
    if (action === 'detail-fullscreen') {
      const detail = target.closest('.sd-record-detail');
      setDetailFullscreen(detail, !detail.hasAttribute('data-detail-fullscreen'));
      return;
    }
    if (action === 'detail-apply') return guard(render);
    if (action === 'detail-close') return guard(() => {
      if (scope) {
        recordContext(scope);
        restoreRelatedDetail();
        return;
      }
      const origin = detailOrigin ?? { recordId: detailId, action: 'record-menu' };
      detailId = '';
      detailOrigin = undefined;
      render();
      const stage = element.querySelector('.sd-stage');
      const record = `[data-record-id="${win.CSS.escape(origin.recordId)}"]`;
      (stage.querySelector(`[data-action=${origin.action}]${record}`) ?? origin.fallback ?? stage.querySelector(`[data-action=record-menu], [data-action=record-detail]`))?.focus({ preventScroll: true });
    });
    if (action === 'detail-prev' || action === 'detail-next') return guard(() => {
      const { document, options, table, view } = recordContext(scope);
      const ids = !scope && ['grid', 'gantt'].includes(view.type)
        ? [...new Set([...element.querySelectorAll('.sd-stage [data-record-row], .sd-stage [data-gantt-record-row]')].map(row => row.dataset.recordRow ?? row.dataset.ganttRecordRow))]
        : projectView(document, { tableId:table.id, viewId:view.id, search:scope ? '' : search, options }).records.map(record => record.id);
      const index = ids.indexOf(detailId);
      const next = index < 0 ? undefined : ids[index + (action === 'detail-prev' ? -1 : 1)];
      if (next) {
        detailId = next;
        if (scope) setRelatedDetail({ ...scope, recordId:next });
        renderDetail();
        element.querySelector(`.sd-record-detail [data-action=${action}]`)?.focus({ preventScroll: true });
      }
    });
    if(action==='record-copy'){closePanel();return copyRecords([target.dataset.recordId], scope);}
    if(action==='copy-selected')return copyRecords([...selected]);
    if(action==='bulk-record-link') {
      const selection = { tableId, viewId, ids:[...selected] };
      return guard(() => openBulkRecordLink(selection));
    }
    if(action==='clear-selected'){selected.clear();render();return;}
    if(['record-insert-above','record-insert-below','record-duplicate','record-sub','record-remove','remove-selected'].includes(action))return guard(async()=>{
      const recordId=target.dataset.recordId,c=recordContext(scope),index=c.table.records.findIndex(r=>r.id===recordId);closePanel();
      if (scope && index < 0) throw Error('关联记录已不存在');
      if(action==='record-insert-above'||action==='record-insert-below')return addRecord({},index+(action.endsWith('below')?1:0), undefined, scope);
      if(action==='record-sub')return addRecord({},index+1,recordId, scope);
      if(action==='record-duplicate'){state.apply([{type:'record:duplicate',tableId:c.table.id,recordId}]);const unique=c.table.fields.filter(f=>f.unique);if(unique.length)state.announce(`已复制记录 · 唯一字段“${unique.map(f=>f.title).join('、')}”已留空，请补充必填值`);render();return;}
      const ids=action==='remove-selected'?[...selected]:[recordId],children=c.table.records.filter(r=>ids.includes(r.parentId)&&!ids.includes(r.id)).length;
      confirmAction('删除记录',`将删除 ${ids.length} 条记录${children?`，其 ${children} 条子记录将保留并提升到最近的保留层级`:''}。可撤销恢复。`,()=>{
        if (scope) recordContext(scope);
        state.apply([{type:'record:remove',tableId:c.table.id,recordIds:ids}]);
        closePanel();
        if (scope) restoreRelatedDetail();
        else { selected.clear(); setOwnerDetail(''); render(); }
      });
    });
    if(action==='export'){openPanel({title:'导出智能表格',body:`<div class="sd-menu-list">${button('export-json','JSON · 完整文档 / 本地草稿')}${button('export-xlsx','Excel (XLSX) · 当前视图记录')}${button('export-csv','CSV · 当前视图记录')}${attachmentExportActions()}</div>${state.pending().length?'<p class="sd-note">JSON 包含未提交输入。XLSX、CSV 和 ZIP 仅包含已通过校验的记录值。</p>':''}`},null);return;}
    if(action==='export-json'||action==='close-export'){exportJson();return;}
    if(action==='export-xlsx')return exportXlsx(target);
    if(action==='export-csv'){exportCsv();return;}
    if(action==='export-view-zip'||action==='export-attachments')return openAttachmentExport(target, action==='export-view-zip');
    if(action==='close-discard'||action==='close-save') {const resolve=panel.resolve;if(action==='close-save'&&!await save())return;if(await options.beforeClose?.()===false)return;resolve(true);closePending=false;destroy();options.onClose?.();return;}
    if(action.startsWith('month-')){const value=month||new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit'}).format(new Date()),date=new Date(`${value}-01T00:00:00Z`);if(action==='month-today')month='';else{date.setUTCMonth(date.getUTCMonth()+(action==='month-prev'?-1:1));month=date.toISOString().slice(0,7);}render();return;}
    if(action.startsWith('gantt-')){const input=element.querySelector('[data-gantt-start]'),date=new Date(`${input.value}T00:00:00Z`);if(action==='gantt-today')ganttStart=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());else{date.setUTCDate(date.getUTCDate()+(action==='gantt-prev'?-14:14));ganttStart=date.toISOString().slice(0,10);}render();return;}
  }
  element.addEventListener('click',event=>{
    const pagePicker=event.target.closest('[data-page-link-picker]');
    if(pagePicker){
      event.preventDefault();event.stopPropagation();
      const table=current().table, record=table.records.find(item=>item.id===pagePicker.dataset.pageLinkRecord), field=table.fields.find(item=>item.id===pagePicker.dataset.pageLinkPicker);
      if(field?.type!=='pageLink') return;
      const form=pagePicker.closest('[data-record-form]'), input=form?.querySelector(`[data-form-field="${win.CSS.escape(field.id)}"]`);
      const selected=record ? normalizePageLinks(record.values[field.id]) : parseSmartInput(field, input?.value);
      openSmartPageLinkPicker({document:owner,pages:options.getPageLinks?.()??[],selected,onSubmit:ids=>{
        if(record){state.apply([{type:'record:update',tableId:table.id,recordId:record.id,values:{[field.id]:ids}}]);render();}
        else if(input){input.value=JSON.stringify(ids);input.dispatchEvent(new win.Event('input',{bubbles:true}));}
      }});
      return;
    }
    if (event.target.closest('[data-smart-document-view]')) return;
    if (updateGridFieldSelection(event)) return;
    if (selectedGridFields.size && !event.target.closest('[data-action=field-menu], .sd-floating-menu')) clearGridFieldSelection();
    const view=event.target.closest('[data-select-view]');if(view){void selectView(view.dataset.selectTable,view.dataset.selectView);return;}
    const group=event.target.closest('[data-group-toggle]');if(group){const key=group.dataset.groupToggle;if(collapsed.has(key))collapsed.delete(key);else collapsed.add(key);void guard(()=>render());return;}
    const parent = event.target.closest('[data-child-toggle]');
    if (parent) {
      const id = parent.dataset.childToggle;
      void guard(() => {
        const branches = parentBranches(tableId);
        if (branches.has(id)) branches.delete(id); else branches.add(id);
        render();
        element.querySelector(`[data-child-toggle="${id}"]`)?.focus({ preventScroll: true });
      });
      return;
    }
    const target = event.target.closest('[data-action]') ?? event.target.closest('[data-generated-cell]')?.querySelector('[data-action=generated-cell-info]');
    if (target?.dataset.action === 'generated-cell-info') { showCellFeedback(target); return; }
    if (target && !target.disabled) void Promise.resolve(handleAction(target.dataset.action, target)).catch(report);
    if (!target && !event.defaultPrevented && !event.target.isContentEditable
      && !event.target.closest('a,button,input,select,textarea,label') && !win.getSelection()?.toString()) {
      const link = readGridRecordLink(event.target);
      if (link && (!event.shiftKey || gridCellRange?.endpoint !== link.cell)) link.address.focus({ preventScroll:true });
    }
  });
  element.addEventListener('input',event=>{
    const input=event.target;
    if (input.matches('[data-smart-phone]')) updateSmartPhoneProgress(input);
    if(input.matches('.sd-formatted-cell > input, .sd-formatted-cell [data-smart-time] > input'))input.closest('.sd-formatted-cell').dataset.formatDraft='';
    if(input.matches('[data-cell-record]')){
      try {
        state.stage(relatedScope(input)?.tableId ?? tableId,input.dataset.cellRecord,input.dataset.cellField,controlValue(input));
        if (input.type === 'hidden' && !input.hasAttribute('data-contact-value') && !input.closest('.sd-rich-quick')?.querySelector('.sd-rich-inline')) finishCell(input);
      } catch(error){report(error);}
    }
    if (input.matches('[data-record-search]')) {
      search = input.value;
      pendingRecordSearch = input;
      clearTimeout(renderTimer);
      renderTimer = setTimeout(() => {
        renderTimer = undefined;
        renderRecordSearch();
      }, 180);
    }
    if(input.matches('[data-nav-search]')){navSearch=input.value;const nav=element.querySelector('.sd-nav-items');const html=owner.createElement('div');html.innerHTML=renderNavigation();nav.innerHTML=html.querySelector('.sd-nav-items').innerHTML;}
    if (input.matches('[data-form-field]')) {
      const form = input.closest('[data-record-form]');
      clearRecordFormDefault(input);
      try {
        state.setDraft(`form:${tableId}`, readRecordForm(form));
        scheduleFormPreview(form);
      } catch (error) { report(error); }
    }
    if(input.closest('[data-panel-form]')&&panel&&!['attachment-export','print-record-picker','bulk-record-link-field','bulk-record-link'].includes(panel.kind)&&!input.matches('[data-field-search],[data-contact-search],[data-person-filter-search],[data-duplicate-mark-search],[data-record-link-search],[data-record-link-selected-only],[data-print-grid-search],[data-reminder-search]'))trackPanelDraft();
  });
  function discardRejectedGridInput(input) {
    if (!input.matches('input[type="text"][data-cell-record][data-cell-field]') || !input.closest('[data-smart-grid]')) return false;
    const value = state.discardRejectedGridInput(tableId, input.dataset.cellRecord, input.dataset.cellField);
    if (value === undefined) return false;
    input.value = value;
    return true;
  }
  element.addEventListener('focusin', event => {
    if (event.target.closest('[data-grid-tools]')) return;
    if (editable && event.target.matches('[data-grid-text]') && readGridCell(event.target)) {
      gridTextInput = event.target;
      clearGridCellRange();
    } else if (gridTextInput) {
      gridTextInput = undefined;
      updateGridTools();
    }
  });
  element.addEventListener('focusout', event => {
    if (receiving) return;
    const input = event.target;
    if (gridTextInput && !event.relatedTarget?.closest?.('[data-grid-tools]')) {
      gridTextInput = undefined;
      updateGridTools();
    }
    if (!autosave || !input.matches('[data-cell-record][data-cell-field]') || discardRejectedGridInput(input)) return;
    finishCell(input);
  });
  element.addEventListener('keydown', event => {
    const input = event.target;
    if (!autosave || event.defaultPrevented || event.isComposing || event.key !== 'Enter'
      || !input.matches('input[data-cell-record][data-cell-field]') || input.closest('[data-smart-email], [data-smart-time], [data-smart-date]')) return;
    if (!discardRejectedGridInput(input)) finishCell(input);
  });
  element.addEventListener('change',event=>{
    const input=event.target;
    if (discardRejectedGridInput(input)) return;
    if (['filters', 'conditionalFormats'].includes(panel?.kind) && input.matches('[data-rule-field], [name="operator"], [data-smart-relative-date]')) {
      const row = input.closest('[data-rule]');
      if (row) {
        const field = current().table.fields.find(item => item.id === row.querySelector('[data-rule-field]').value);
        const operand = row.querySelector('[name="value"]'), operator = row.querySelector('[name="operator"]');
        if (panel.kind === 'filters') syncSmartViewFilterOperand(operand, field, operator);
        else syncSmartFormulaDateOperand(operand, field, operator.value);
      }
    }
    if(input.matches('.sd-formatted-cell > input, .sd-formatted-cell [data-smart-time] > input'))input.closest('.sd-formatted-cell').dataset.formatDraft='';
    if(input.matches('[data-select-record]')){if(input.checked)selected.add(input.dataset.selectRecord);else selected.delete(input.dataset.selectRecord);void guard(()=>render());}
    if(input.matches('[data-select-all]')){for(const control of input.closest('table').querySelectorAll('[data-select-record]')){if(input.checked)selected.add(control.dataset.selectRecord);else selected.delete(control.dataset.selectRecord);}void guard(()=>render());}
    if(input.matches('[data-calendar-month]')){month=input.value;render();}if(input.matches('[data-gantt-start]')){ganttStart=input.value;render();}
    if(input.matches('[data-cell-record]')){
      try {
        if (['select-one','select-multiple','checkbox','date','datetime-local','time'].includes(input.type)) state.stage(relatedScope(input)?.tableId ?? tableId,input.dataset.cellRecord,input.dataset.cellField,controlValue(input));
        finishCell(input);
      } catch(error){report(error);}
    } else if (input.matches('[data-progress-slider]')) finishCell(input.closest('[data-progress-control]')?.querySelector('[data-progress-text]'));
  });
  element.addEventListener('submit',event=>{
    event.preventDefault();const form=event.target;
    if(form.matches('[data-panel-form]')){if(!panel?.submit||panel.node.hasAttribute('data-field-center-open')||form.hasAttribute('data-lookup-create-open')||attachments.isBusy())return;const active=panel;Promise.resolve().then(()=>{if(panel===active)return active.submit(form,event.submitter);}).catch(error=>{if(panel!==active)return;report(error);});}
    if(form.matches('[data-record-form]'))void guard(async()=>{
      contactPicker.dismiss();
      if (form.querySelector('[data-department-auto-source]')) await departmentControls.syncForm(form);
      if (!form.isConnected || !editable) throw Error('表单或编辑权限已改变');
      const values = validateRecordForm(current().table, readRecordForm(form), state.getActorContact());
      const recordId = makeId('record');
      state.apply([{type:'record:add',tableId,record:{id:recordId,values}}]);
      if (remindersAvailable) state.attachFormContactReminders(tableId, recordId);
      state.clearDraft(`form:${tableId}`);render();
    },{flush:false}).then(ok=>{if(!ok&&form.isConnected)form.querySelector('[data-form-error]').textContent=state.getState().error;});
  });
  element.addEventListener('contextmenu', event => {
    if (panel || event.defaultPrevented || win.getSelection()?.toString()) return;
    const point = { x:event.clientX, y:event.clientY };
    const cell = readGridCell(event.target), link = readGridRecordLink(event.target);
    if (cell && canCopyPlainCellRange(cell, link)) {
      event.preventDefault();
      const range = gridCellRange;
      dismissMenu?.();
      dismissMenu = openSmartMenu(element, gridTransferAddress(range.anchor), '单元格选区', [
        { value:'copy', label:'复制选区' },
        ...(editable && range.preserved < range.cells.length ? [{ value:'clear', label:'清空内容' }] : []),
      ], action => {
        if (range !== gridCellRange) return;
        if (action === 'clear') return clearGridContents(range);
        try {
          writeClipboardFormats({ 'text/plain':gridCellRangeText(range) }, { document:owner });
          state.announce('已复制选区');
        } catch (error) { report(error); }
      }, { point });
      return;
    }
    if (event.target.closest('input,textarea,select,[contenteditable]:not([contenteditable=false])')) return;
    const menu = event.target.closest('thead th')?.querySelector('[data-action=field-menu], [data-action=field-group-menu]');
    if (menu) {
      event.preventDefault();
      void handleAction(menu.dataset.action, menu, undefined, point).catch(report);
      return;
    }
    if (!panel && link && !link.field.recordLinkSettings?.reciprocalFieldId) {
      event.preventDefault();
      openRecordLinkCellMenu(link.address, point);
      return;
    }
    const row = event.target.closest('[data-record-row], [data-card-record], [data-gantt-record-row]');
    if (row) {
      event.preventDefault();
      openRecordContextMenu(row.dataset.recordRow || row.dataset.cardRecord || row.dataset.ganttRecordRow, row, point);
    }
  });
  element.addEventListener('keydown',event=>{
    if(event.isComposing||event.target.closest('[data-smart-rich-text-dialog]')||attachmentBatch.containsCloudPicker(event.target))return;
    if (event.key === 'Escape' && event.defaultPrevented) return;
    if(event.key==='Escape'&&headerColorPopover){event.preventDefault();headerColorPopover.close(true);return;}
    if(event.key==='Escape'&&gridFieldPopover){event.preventDefault();gridFieldPopover.close(true);return;}
    if(event.key==='Escape'&&selectedGridFields.size){event.preventDefault();clearGridFieldSelection();return;}
    if(event.key==='Enter'&&discardRejectedGridInput(event.target)){event.preventDefault();return;}
    if(event.key==='Escape'&&activeResize){event.preventDefault();activeResize.cancel();return;}
    const detail = event.target.closest('.sd-record-detail');
    if (!panel) handleDetailFullscreenKey(event, detail);
    if (event.key === 'Escape' && !event.defaultPrevented && !panel) {
      if (!event.repeat && detail && relatedDetail?.source && !event.target.closest('dialog[open]')) {
        event.preventDefault();
        detail.querySelector('[data-action=detail-close]')?.click();
        return;
      }
      if (gridCellRange) { event.preventDefault(); clearGridCellRange(); return; }
    }
    if (!event.defaultPrevented && !panel && detail && event.key.toLowerCase() === 'i' && !event.repeat
      && !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey
      && !event.target.isContentEditable && !event.target.closest('input, textarea, select')
      && !detail.contains(event.target.closest('dialog[open]'))) {
      const add = detail.querySelector('[data-action=detail-child-add]:enabled');
      if (add) { event.preventDefault(); add.click(); }
    }
    if(event.key==='Tab'&&panel){const controls=[...panel.node.querySelectorAll('a[href],button,input,select,textarea,[tabindex]')].filter(input=>!input.disabled&&input.offsetParent!==null&&input.tabIndex!==-1),first=controls[0],last=controls.at(-1);if(event.shiftKey&&(owner.activeElement===first||!panel.node.contains(owner.activeElement))){event.preventDefault();last?.focus();}else if(!event.shiftKey&&(owner.activeElement===last||!panel.node.contains(owner.activeElement))){event.preventDefault();first?.focus();}}
    if (!event.defaultPrevented && panel?.kind === 'grid-text' && event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      if (!event.repeat) panel.node.querySelector('form').requestSubmit();
      return;
    }
    if (!panel && editable && !event.defaultPrevented && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
      if (gridCellRange && (event.key === 'Delete' || event.key === 'Backspace')
        && event.target === gridTransferAddress(gridCellRange.anchor)) {
        event.preventDefault();
        if (!event.repeat) clearGridContents(gridCellRange);
        return;
      }
      if (!gridCellRange && event.key === 'F2') {
        const input = readGridCell(event.target)?.querySelector('[data-grid-text]');
        if (input) {
          event.preventDefault();
          if (!event.repeat) editGridText(input);
          return;
        }
      }
    }
    if (!panel && navigateGridCells(event)) return;
    if (!panel && !event.defaultPrevented && gridCellRange && (event.ctrlKey || event.metaKey)
      && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'd') {
      const destination = readGridTransferCell(event.target);
      if (destination?.address === event.target && gridCellRange.cells.includes(destination.cell)
        && destination.table.fields.some(field => gridCellRange.fieldIds.includes(field.id) && fillableGridLink(field))) {
        event.preventDefault();
        if (!event.repeat) fillGridRecordLinks(destination, gridCellRange);
        return;
      }
    }
    if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='s'){event.preventDefault();void save();}
    if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='z'&&!event.target.isContentEditable&&!event.target.matches('input,textarea,select')){event.preventDefault();if(attachments.isBusy()||['print-template-settings','print-record-picker','print-preview'].includes(panel?.kind))return;try{changeHistory(event.shiftKey?'redo':'undo');}catch(error){report(error);}}
    if (event.key === 'Escape' && panel) {
      event.preventDefault();
      if (panel.dirty && !panel.discardOnEscape) {
        report(Error('设置尚未提交，请确定或取消设置'));
        return;
      }
      if (panel.kind === 'close') { panel.resolve(false); closePending = false; }
      closePanel();
    }
  });
  element.addEventListener('copy', event => {
    if (!event.clipboardData || event.defaultPrevented) return;
    const cell = readGridCell(event.target);
    if (!cell) return;
    const selection = win.getSelection();
    if (selection?.toString() && cell.contains(selection.anchorNode)) return;
    const source = readGridRecordLink(event.target);
    if (event.target === gridTransferAddress(cell) && canCopyPlainCellRange(cell, source)) {
      event.preventDefault();
      try {
        event.clipboardData.setData('text/plain', gridCellRangeText(gridCellRange));
        state.announce('已复制选区');
      } catch (error) { report(error); }
      return;
    }
    if (!source) return;
    const payload = gridRecordLinkClipboard(source);
    if (!payload) return;
    for (const [type, value] of Object.entries(payload.formats)) event.clipboardData.setData(type, value);
    event.preventDefault();
    recordLinkClipboard = payload.copied;
    state.announce('已复制关联');
  });
  element.addEventListener('paste',event=>{
    if (pasteGridRecordLink(event)) return;
    const input = event.target.closest('[data-cell-record]')
      ?? event.target.closest('[data-smart-hyperlink], [data-cascade-cell]')?.querySelector('[data-cell-record]');
    const text = event.clipboardData?.getData('text/plain');
    if (!input || !text || relatedScope(input)) return;
    const row = input.closest('[data-record-row]');
    if (!text.includes('\t') && !text.includes('\n')) return;
    if (input.tagName === 'TEXTAREA' && !text.includes('\t')) return;
    const associationAnchor = text.includes('\t') && readGridScalarPasteCell(input);
    if (associationAnchor && pasteGridAssociationText(associationAnchor, text)) {
      event.preventDefault();
      return;
    }
    const target = { tableId, viewId, recordId:input.dataset.cellRecord, fieldId:input.dataset.cellField };
    const visibleRows = row ? [...row.closest('.sd-grid').querySelectorAll('[data-record-row]')] : null;
    const shown = visibleRows ? [...new Set(visibleRows.slice(visibleRows.indexOf(row)).map(item => item.dataset.recordRow))] : null;
    event.preventDefault();
    void guard(() => {
      const c = current();
      const targetChanged = '当前粘贴位置已改变，请重新选择单元格';
      if (c.table.id !== target.tableId || c.view.id !== target.viewId) throw Error(targetChanged);
      const projection = projectView(c.document, { tableId:target.tableId, viewId:target.viewId, search, options:c.options });
      const projectedIds = projection.records.map(record => record.id);
      const ids = shown ?? projectedIds;
      const visibleIds = new Set(projectedIds);
      const rowIndex = ids.indexOf(target.recordId);
      const fieldIndex = projection.fields.findIndex(field => field.id === target.fieldId);
      if (rowIndex < 0 || fieldIndex < 0 || !visibleIds.has(target.recordId)) throw Error(targetChanged);
      const rows = text.replace(/\r/g, '').replace(/\n$/, '').split('\n');
      const operations = rows.map((line, index) => {
        const values = {};
        for (const [offset, raw] of line.split('\t').entries()) {
          const field = projection.fields[fieldIndex + offset];
          if (!field) throw Error('粘贴列数超出当前可见字段，请调整字段或粘贴范围');
          if (smartReadOnlyTypes.has(field.type)) throw Error('粘贴范围包含只读字段');
          if (field.type === 'barcode' && field.barcodeScanOnly) throw Error('此条码字段仅可通过移动端扫码录入');
          values[field.id] = parseSmartInput(field, raw);
        }
        const recordId = ids[rowIndex + index];
        if (recordId && !visibleIds.has(recordId)) throw Error(targetChanged);
        return recordId ? { type:'record:update', tableId:target.tableId, recordId, values }
          : { type:'record:add', tableId:target.tableId, record:{ values } };
      });
      state.apply(operations);
      render();
    }).then(ok => { if (!ok) showGridPasteFailure(text); });
  });
  let dragging='';
  element.addEventListener('dragstart',event=>{const card=event.target.closest('[data-card-record]');if(!editable||!card)return;dragging=card.dataset.cardRecord;event.dataTransfer.setData('text/plain',dragging);event.dataTransfer.effectAllowed='move';});
  element.addEventListener('dragover',event=>{if(dragging&&editable&&event.target.closest('[data-drop-field]')){event.preventDefault();event.dataTransfer.dropEffect='move';}});
  element.addEventListener('drop',event=>{const column=event.target.closest('[data-drop-field]');if(!column||!dragging||!editable)return;event.preventDefault();const recordId=dragging;dragging='';void guard(()=>{state.apply([{type:'record:update',tableId,recordId,values:{[column.dataset.dropField]:column.dataset.dropValue||null}}]);render();});});
  element.addEventListener('dragend',()=>{dragging='';});
  element.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0) return;
    gridCellDrag = undefined;
    if (event.target.closest('[data-grid-tools]')) { event.preventDefault(); return; }
    if (event.target.closest('.sd-floating-menu')) return;
    const origin = !panel && event.pointerType !== 'touch' ? readGridCell(event.target) : null;
    if (!origin) {
      clearGridCellRange();
      return;
    }
    const anchor = event.shiftKey ? gridCellRange?.anchor ?? readGridCell(owner.activeElement) : null;
    if (anchor && anchor !== origin && selectGridCellRectangle(anchor, origin)) {
      event.preventDefault();
      win.getSelection()?.removeAllRanges();
      gridTransferAddress(anchor).focus({ preventScroll:true });
      gridCellDrag = { anchor, last:origin, pointerId:event.pointerId };
      element.setPointerCapture(event.pointerId);
      return;
    }
    clearGridCellRange();
    const control = event.target.closest(gridCellControl);
    if (control && !control.matches(gridDragControl)) return;
    // Keep a second drag in a focused text editor native, even past the cell edge.
    if (control === owner.activeElement && control?.matches('[data-grid-text]')) return;
    gridCellDrag = { anchor:origin, last:origin, pointerId:event.pointerId };
    if (!control) {
      event.preventDefault();
      gridTransferAddress(origin).focus({ preventScroll:true });
    }
  });
  element.addEventListener('pointermove', event => {
    const drag = gridCellDrag;
    if (!drag || event.pointerId !== drag.pointerId || !(event.buttons & 1)) return;
    const hit = owner.elementFromPoint(event.clientX, event.clientY)?.closest('td');
    if (hit === drag.last || !selectGridCellRectangle(drag.anchor, hit)) return;
    drag.last = hit;
    win.getSelection()?.removeAllRanges();
    gridTransferAddress(drag.anchor).focus({ preventScroll:true });
    if (!element.hasPointerCapture(event.pointerId)) element.setPointerCapture(event.pointerId);
  });
  element.addEventListener('pointerup', () => { gridCellDrag = undefined; });
  element.addEventListener('pointercancel', () => {
    gridCellDrag = undefined;
    clearGridCellRange();
  });
  element.addEventListener('pointerdown',event=>{
    const handle=event.target.closest('[data-resize-field]');if(!handle||!editable||state.isBusy()||event.button!==0)return;
    event.preventDefault();activeResize?.cancel();
    const table=handle.closest('.sd-grid'),columns=[...table.querySelectorAll('col')],column=columns[Number(handle.dataset.gridColumn)];
    if(!column)return;
    const x=event.clientX,start=Number(handle.dataset.startWidth),fieldId=handle.dataset.resizeField,total=columns.reduce((sum,col)=>sum+Number.parseFloat(col.style.width),0),targetTableId=tableId,targetViewId=viewId;
    let width=start;
    const restore=()=>{column.style.width=`${start}px`;table.style.width=`${total}px`;};
    const cleanup=()=>{handle.removeEventListener('pointermove',move);handle.removeEventListener('pointerup',done);handle.removeEventListener('pointercancel',cancel);handle.removeEventListener('lostpointercapture',cancel);owner.removeEventListener('keydown',keyCancel,true);if(activeResize?.handle===handle)activeResize=null;try{if(handle.hasPointerCapture(event.pointerId))handle.releasePointerCapture(event.pointerId);}catch{}};
    const cancel=()=>{cleanup();restore();};
    const keyCancel=ev=>{if(ev.key==='Escape'&&!ev.isComposing){ev.preventDefault();ev.stopPropagation();cancel();}};
    const move=ev=>{width=Math.round(Math.max(60,Math.min(1200,start+ev.clientX-x)));column.style.width=`${width}px`;table.style.width=`${total+width-start}px`;};
    const done=()=>{cleanup();if(width===start){restore();return;}void guard(()=>{if(!editable||tableId!==targetTableId||viewId!==targetViewId)throw Error('视图或编辑权限已改变，列宽调整未提交');state.setViewOptions(tableId,viewId,{columnWidths:{...current().options.columnWidths,[fieldId]:width}});render();},{flush:false}).then(ok=>{if(!ok)restore();});};
    activeResize={handle,cancel};handle.addEventListener('pointermove',move);handle.addEventListener('pointerup',done);handle.addEventListener('pointercancel',cancel);handle.addEventListener('lostpointercapture',cancel);owner.addEventListener('keydown',keyCancel,true);handle.setPointerCapture(event.pointerId);
  });
  // A popup may own an input that is not in the document draft yet. Retry the
  // latest snapshot once the popup closes or the composition is committed.
  function retryDeferred() {
    if (!deferred || disposed || deferredTimer) return;
    deferredTimer = win.setTimeout(() => {
      deferredTimer = undefined;
      if (!disposed && deferred) options.retryRemote?.();
    }, 0);
  }
  function receiveRemote(next) {
    if (disposed || composing || panel || gridFieldPopover || activeResize || columnDrag.active() || gridCellDrag ||
        choiceCells.isOpen() || contactPicker.isOpen() || isUploadingAttachments() || addressControls.isOpen() ||
        element.querySelector('dialog[open],.sd-rich-inline,.sd-time-picker,.sd-date-picker,.sd-department-picker,.sd-cascade-picker,.sd-attachment-panel') ||
        owner.activeElement?.matches('[data-nav-search],[data-form-field]')) {
      deferred = true;
      return false;
    }
    deferred = false;
    if (!state.receiveRemote(next)) return false;
    const scroll = element.querySelector('.sd-detail-fields')?.scrollTop;
    receiving = true;
    try {
      renderWithCellFocus();
      const detail = element.querySelector('.sd-detail-fields');
      if (detail && scroll) detail.scrollTop = scroll;
    } finally { receiving = false; }
    return true;
  }
  function showConflict(message) {
    const bar = element.querySelector('.sd-peer-conflict');
    if (!message) { bar?.remove(); return; }
    if (bar) { bar.firstElementChild.textContent = message; return; }
    const notice = owner.createElement('div');
    notice.className = 'sd-peer-conflict';
    notice.setAttribute('role', 'alert');
    notice.innerHTML = '<span></span><button type="button">导出草稿</button><button type="button">采用最新版本</button>';
    notice.firstElementChild.textContent = message;
    notice.children[1].addEventListener('click', exportJson);
    notice.children[2].addEventListener('click', () => {
      if (panel || element.querySelector('dialog[open]')) return report(Error('请先关闭当前弹窗'));
      try { options.discardForRemote?.(); } catch (error) { report(error); }
    });
    element.querySelector('.sd-topbar').after(notice);
  }
  if (options.presence) {
    element.addEventListener('compositionstart', () => { composing = true; });
    element.addEventListener('compositionend', () => { composing = false; retryDeferred(); });
    for (const name of ['focusout', 'click', 'keydown', 'pointerup', 'close']) element.addEventListener(name, retryDeferred, true);
  }
  render();
  if (options.presence) {
    presence = bindSmartPresence(element, options.presence, () => ({
      tableId, viewId, editable,
      fieldPanel:panel?.kind === 'field' ? {fieldId:panel.fieldId, tableId:panel.tableId} : undefined,
    }));
    presence.render(initial);
  }
  if (remindersAvailable) contactReminderUi = bindSmartContactReminders(element, {
    canEdit: () => editable && !disposed,
    cancel: options.cancelContactReminder,
    undo: state.cancelQueuedContactReminder,
  });
  if (notificationsAvailable) {
    const tools = element.querySelector('.sd-top-actions');
    tools.querySelector('[data-action=export]').insertAdjacentHTML('beforebegin', `<button type="button" class="sd-notifications-trigger" data-smart-notifications-open aria-label="通知" aria-haspopup="dialog" aria-expanded="false" title="通知">${icon('bell', 17)}<span data-smart-notifications-count hidden></span></button>`);
    notificationsUi = bindSmartDocumentNotifications(element, { list: options.listNotifications, markRead: options.markNotificationRead,
      subscribe: options.subscribeNotifications, projectInbox: notificationsProjectInbox, localInbox: options.notificationsLocalInbox,
      resolveRecord: options.resolveNotificationRecord, openRecord: openNotificationRecord });
  }
  personInfo?.refresh();
  const api={element,receiveRemote,showConflict,ready:Promise.resolve(),getDocument:state.getDocument,flush:()=>{choiceCells.commit();return state.flush();},save,saveCompletedEdits,requestClose,destroy,isDirty:()=>choiceCells.isDirty()||state.isDirty(),isBusy:()=>state.isBusy()||isUploadingAttachments(),hasOpenAddressPicker:addressControls.isOpen,hasOpenRichText,
    openNotifications: filter => notificationsUi?.open(filter),
    openNotificationFilter: () => notificationsUi?.openFilter(),
    showDelayedButtonPrompts(prompts) { showButtonPrompts(prompts, buttonPromptGeneration); },
    refreshAttachmentAccess() {
      attachments.refreshAccess();
      attachmentBatch.refreshAccess();
      panel?.refreshAttachmentAccess?.();
    },
    refreshPersonInfo() { personInfo?.refresh(); },
    refreshRelationSources() {
      if (disposed) return;
      if (externalWpsSourceId && !options.resolveWpsRelationSource?.(externalWpsSourceId)) closePanel();
      const pickerSource = panel?.relationSource;
      if (pickerSource && pickerSource.readDocument() !== pickerSource.document) {
        try { pickerSource.update(); }
        catch (error) { closePanel(); report(error); }
      }
      refreshExternalRelations?.();
      const linkedSource = linkedExternalSource;
      const updatedSource = linkedSource?.readDocument();
      const changed = linkedSource && updatedSource !== linkedSource.document;
      const previousPreview = changed && linkedRecords?.readPreview();
      if (changed) linkedRecords?.close({ restoreFocus:false });
      renderWithCellFocus();
      if (updatedSource && previousPreview) {
        try { linkedSource.reopen(previousPreview); }
        catch (error) { report(error); }
      }
    },
    setEditable(value) {
      if (editable === !!value) return;
      for (const control of linkedRecords?.dialog.querySelectorAll('[data-linked-records-add], [data-linked-records-remove]') ?? []) {
        control.hidden = !value;
      }
      recordLinkClipboard = undefined;
      if (!value && ['bulk-record-link-field', 'bulk-record-link', 'date-reminder'].includes(panel?.kind)) closePanel();
      if (!value) { clearButtonPrompts(); notificationsUi?.close(); }
      const focusFieldTrigger = gridFieldPopover?.node.contains(owner.activeElement);
      gridFieldPopover?.close();
      selectedGridFields.clear();
      gridFieldSelectionAnchor = undefined;
      panel?.cancelDrag?.();
      choiceCells.commit();
      if (!value) { contactPicker.reset(); contactReminderUi?.reset(); hyperlinkControls.close(); attachmentBatch.close(); departmentControls.reset(); }
      editable = !!value;
      state.setEditable(editable);
      render();
      if (focusFieldTrigger) element.querySelector('.sd-toolbar [data-action=fields]')?.focus({ preventScroll: true });
      if (!panel || ['attachment-export','print-record-picker','print-preview'].includes(panel.kind)) return;
      const controls = [...panel.node.querySelectorAll('input,textarea,select,button')];
      if (panel.parentPanel) controls.push(...panel.parentPanel.node.querySelectorAll('input,textarea,select,button'));
      for (const control of controls) {
        const allowed = control.matches(
          '[data-action=panel-cancel],[data-action=export-json],[data-action=view-export],[data-action=export-xlsx],[data-action=export-view-zip],'
          + '[data-action=export-attachments],[data-action=print-template],[data-action=close-export],[data-action=close-discard],'
          + '[data-field-center-back],[data-lookup-create-cancel],[data-record-link-single-cancel]',
        );
        if (!editable && !allowed) {
          control.dataset.permissionDisabled = String(control.disabled);
          control.disabled = true;
        } else if (editable && control.dataset.permissionDisabled !== undefined) {
          control.disabled = control.dataset.permissionDisabled === 'true';
          delete control.dataset.permissionDisabled;
        }
      }
      if (!editable) {
        const nestedCancel = panel.node.querySelector(
          '[data-lookup-create-open] [data-lookup-create-cancel], '
          + '[data-record-link-single-confirmation][open] [data-record-link-single-cancel]',
        );
        if (nestedCancel) nestedCancel.focus();
        else if (panel.node.hasAttribute('data-field-center-open')) panel.node.querySelector('[data-field-center-back]')?.focus();
      }
    },
    setActor(value) {
      const previous = state.getActor();
      if (value === previous) return;
      state.setActor(value);
      if (state.getActor() !== previous) {
        recordLinkClipboard = undefined;
        clearButtonPrompts();
      }
      scheduleFormPreview(element.querySelector('[data-record-form]'));
    },
    refreshPageLinks() { render(); },
    refreshViewer() {
      if (renderedViewerContactId === readViewerContactId()) return;
      contactPicker.reset();
      recordLinkClipboard = undefined;
      attachmentBatch.close();
      if (['bulk-record-link-field', 'bulk-record-link'].includes(panel?.kind)) closePanel();
      clearButtonPrompts();
      selected.clear();
      render();
      panel?.refreshViewer?.();
    },
    setActorContact(value) {
      const previousId = state.getActorContact()?.id;
      if (!state.setActorContact(value)) return;
      const changedAccount = previousId !== value?.id;
      if (changedAccount) { recordLinkClipboard = undefined; attachmentBatch.close(); clearButtonPrompts(); contactPicker.reset(); contactReminderUi?.reset(); resetAutomationDraftReminder(); updateAutomationDraftReminder(state.getState()); }
      else contactPicker.dismiss();
      refreshRecordFormContactDefaults(element, state.getActorContact());
      scheduleFormPreview(element.querySelector('[data-record-form]'));
    },
    clearContactReminderWait: state.clearContactReminderWait,
    clearWorkdayCalendarWait: state.clearWorkdayCalendarWait,
    setTitle(value){title=String(value||'智能表格');element.querySelector('.sd-document-title').textContent=title;},acknowledge(value,{contactReminder}={}){state.acknowledge(value);contactReminderUi?.accept(contactReminder);render();},selectView:(id,settings={})=>selectView(settings.tableId||tableId,id)};
  options.onState?.(state.getState());return api;
}

export function openSmartDocumentEditor(options = {}) {
  const document=options.container?.ownerDocument||globalThis.document,previous=document.activeElement,dialog=document.createElement('dialog');dialog.className='sd-editor-dialog';document.body.append(dialog);
  let editor,removeAuthors;const close=()=>{removeAuthors?.();dialog.close?.();dialog.remove();previous?.focus?.();options.onClose?.();};
  editor=mountSmartDocumentEditor(dialog,{...options,onClose:close});dialog.addEventListener('cancel',event=>{event.preventDefault();void editor.requestClose();});
  if(options.authorSource)removeAuthors=mountTableDialogAuthors(dialog,options.authorSource,'smartTable');
  if(dialog.showModal)dialog.showModal();else dialog.setAttribute('open','');
  return {...editor,dialog,destroy(){removeAuthors?.();editor.destroy();dialog.close?.();dialog.remove();previous?.focus?.();}};
}


