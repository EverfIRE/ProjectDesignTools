import { checkSmartInputs, mergeSmartDocument } from './smart-document-merge.js';
import { appendSmartDocumentTables, normalizeSmartDocument, normalizeSmartViewOptions, applySmartDocumentOperations, coerceSmartValue, isAutomaticRecordLink, isRetiredSmartField, isSmartContactViewerOperand, validateSmartRecord } from './smart-document.js';
import { formatSmartValue, matchesSmartCondition, matchesSmartContactViewer, projectSmartRecords } from './smart-document-query.js';
import { isSmartRichText, isSmartRichTextEmpty } from './smart-document-rich-text.js';
import { parseSmartCascadeText } from './smart-document-cascade.js';
import { smartOptionalNumericValueBetween } from './smart-document-numeric-range.js';
import { smartButtonAssignmentParts, smartButtonEnabled, smartButtonFieldUpdates, smartButtonFlowSteps, smartButtonRequiresPhases, smartButtonOperations, smartButtonOperationSteps } from './smart-document-button.js';
import { readSmartAttachmentInput } from './smart-document-attachment.js';
import { setSmartRelationSources, smartRelationSourceResolver, smartWpsRelationSourceResolver } from './smart-document-relation-sources.js';
import { setSmartPersonInfo } from './smart-document-person-info-runtime.js';
import { hasSmartAutomationDraftRules, smartAutomationDraftRecipientIds } from './smart-document-automation-events.js';
import { readSmartContacts, wpsContactId } from './smart-document-contact-actor.js';

const clone = value => JSON.parse(JSON.stringify(value));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
import { SMART_TRANSFORM_TITLES } from './smart-document-transform.js';

export const smartReadOnlyTypes = new Set(['button', 'automation', 'createdAt', 'updatedAt', 'createdBy', 'updatedBy', 'formula', 'lookup', 'statistic', 'numbering', 'parentRecord', 'tenure', 'dateInterval', 'duplicateMark', 'accumulation', 'idCardExtract', 'invoiceRecognition', 'invoiceResult', 'ocrRecognition', 'ocrResult', 'documentExtraction', 'documentExtractionResult', 'personInfoResult', ...Object.keys(SMART_TRANSFORM_TITLES)]);
export const smartFieldSourceDeleted = field => field?.recordLinkSettings?.sourceDeleted === true || field?.lookupSettings?.sourceDeleted === true;
export const smartFieldSourceDeletedMessage = '来源数据表已删除';
const isProjectedField = field => smartReadOnlyTypes.has(field?.type) || isAutomaticRecordLink(field);
export function canClearSmartCell(field) {
  return !field.required && !isProjectedField(field) && !isRetiredSmartField(field)
    && !smartFieldSourceDeleted(field) && !field.barcodeScanOnly && !field.departmentSettings?.sourceContactFieldId;
}
const maxContactReminderCells = 256;
const maxContactReminderRecipients = 512;
const activeButtonConditions = settings => settings?.conditions?.filter(({ operator, value }) =>
  operator !== 'between' || value.min !== null || value.max !== null);

function buttonConditionPredicate(conditions, fields, viewerContactId, mode) {
  const match = mode === 'or' ? 'some' : 'every';
  return record => conditions[match](condition => {
    const { fieldId, operator, value: operand } = condition;
    const value = record.values[fieldId];
    const failed = record.issues.some(issue => issue.fieldId === fieldId && (issue.code === 'formula' || issue.code === 'lookup'));
    if (failed) return false;
    if (isSmartContactViewerOperand(operand)) return matchesSmartContactViewer(value, operator, viewerContactId);
    if (operator === 'between') return smartOptionalNumericValueBetween(value, operand);
    return matchesSmartCondition(value, condition, fields.get(fieldId));
  });
}

export function smartButtonBranchMayMatch(table, recordId) {
  const fields = new Map(table.fields.map(field => [field.id, field]));
  const record = table.records.find(item => item.id === recordId);
  if (!record) return () => true;
  const trigger = { values:record.values, issues:[] };
  return conditions => conditions.some(({ fieldId, findStep, sourceFieldId, value }) =>
    findStep !== undefined || sourceFieldId !== undefined || !fields.has(fieldId)
    || isProjectedField(fields.get(fieldId)) || isSmartContactViewerOperand(value))
    || buttonConditionPredicate(conditions, fields)(trigger);
}

export function readSmartRichTextInput(raw) {
  if (raw == null || raw === '') return null;
  if (typeof raw !== 'string' || !raw.startsWith('{')) return raw;
  try {
    const parsed = JSON.parse(raw);
    return isSmartRichText(parsed) ? parsed : raw;
  } catch { return raw; }
}

function locateRichTextCell(document, { tableId, recordId, fieldId }) {
  const table = document?.tables.find(item => item.id === tableId);
  if (!table?.fields.some(field => field.id === fieldId && field.type === 'richText')) return null;
  const record = table.records.find(item => item.id === recordId);
  return record ? { table, record } : null;
}

function richTextCell(record, fieldId) {
  const { updatedAt, updatedBy } = record;
  const update = record.fieldUpdates?.find(entry => entry.fieldIds.includes(fieldId));
  const value = record.values[fieldId];
  return {
    value: value == null || value === '' || isSmartRichText(value) && isSmartRichTextEmpty(value) ? null : value,
    ...(updatedAt === undefined ? {} : { updatedAt }),
    ...(updatedBy === undefined ? {} : { updatedBy }),
    ...(update ? { fieldUpdate: { updatedAt: update.updatedAt, ...(update.updatedBy === undefined ? {} : { updatedBy: update.updatedBy }) } } : {}),
  };
}

export function readSmartRichTextCell(document, address) {
  const target = locateRichTextCell(document, address);
  return target ? richTextCell(target.record, address.fieldId) : null;
}

export function mergeSmartRichTextCell(document, address, before, after) {
  const target = locateRichTextCell(document, address);
  if (!target || !before || !after) return document;
  const { table, record } = target;
  const { fieldId } = address;
  const current = richTextCell(record, fieldId);
  if (!same(current.value, before.value)) return document;
  const keepRecordMetadata = current.updatedAt !== before.updatedAt || !same(current.updatedBy, before.updatedBy);
  const { updatedAt, updatedBy } = keepRecordMetadata ? current : after;
  if (same(current.value, after.value) && same(current.fieldUpdate, after.fieldUpdate)
    && current.updatedAt === updatedAt && same(current.updatedBy, updatedBy)) return document;

  const { id, values, createdBy, updatedAt: oldAt, updatedBy: oldBy, fieldUpdates = [], ...other } = record;
  const history = fieldUpdates.flatMap(entry => {
    if (!entry.fieldIds.includes(fieldId)) return [entry];
    const fieldIds = entry.fieldIds.filter(id => id !== fieldId);
    return fieldIds.length ? [{ ...entry, fieldIds }] : [];
  });
  if (after.fieldUpdate) history.push({ fieldIds: [fieldId], ...clone(after.fieldUpdate) });
  const nextRecord = {
    id, values: { ...values, [fieldId]: clone(after.value) }, ...other,
    ...(updatedAt === undefined ? {} : { updatedAt }),
    ...(createdBy === undefined ? {} : { createdBy }),
    ...(updatedBy === undefined ? {} : { updatedBy: clone(updatedBy) }),
    ...(history.length ? { fieldUpdates: history } : {}),
  };
  const nextTable = { ...table, records: table.records.map(item => item === record ? nextRecord : item) };
  return { ...document, tables: document.tables.map(item => item === table ? nextTable : item) };
}

export function parseSmartInput(field, raw) {
  if (smartFieldSourceDeleted(field)) throw Error(smartFieldSourceDeletedMessage);
  if (isAutomaticRecordLink(field)) throw Error('自动匹配字段不能手动编辑');
  if (smartReadOnlyTypes.has(field.type)) throw Error('此字段由记录信息或公式生成');
  if (raw === null || raw === '') return null;
  if (field.type === 'address') return coerceSmartValue(field, raw);
  if (field.type === 'barcode') {
    const scanned = typeof raw?.barcodeScan === 'string';
    if (field.barcodeScanOnly && !scanned) throw Error('此条码字段仅可通过移动端扫码录入');
    return coerceSmartValue(field, scanned ? raw.barcodeScan : raw);
  }
  if (field.type === 'cascade') return typeof raw === 'string' ? parseSmartCascadeText(field.cascadeSettings, raw) : coerceSmartValue(field, raw);
  if (field.type === 'url') return coerceSmartValue(field, raw);
  if (field.type === 'signature') return coerceSmartValue(field, raw);
  if (field.type === 'richText') return coerceSmartValue(field, readSmartRichTextInput(raw));
  if (field.type === 'attachment') return coerceSmartValue(field, readSmartAttachmentInput(raw));
  if (field.type === 'department') {
    const departments = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return coerceSmartValue(field, departments);
  }
  if (field.type === 'phone' || field.type === 'idCard') return coerceSmartValue(field, raw);
  if (field.type === 'recordLink') {
    const ids = typeof raw === 'string' ? raw.split(/[,，\n]/).map(id => id.trim()).filter(Boolean) : raw;
    return coerceSmartValue(field, ids);
  }
  if (field.type === 'pageLink') {
    let value = raw;
    if (typeof raw === 'string') {
      const text = raw.trim();
      if (!text) return null;
      try { value = JSON.parse(text); } catch { value = text; }
    }
    return coerceSmartValue(field, value);
  }
  if (field.type === 'contact') {
    try { return coerceSmartValue(field, typeof raw === 'string' ? JSON.parse(raw) : raw); }
    catch (error) { throw Error(`联系人需要含 id 的 JSON 对象数组：${error.message}`); }
  }
  if (field.type === 'time') return coerceSmartValue(field, typeof raw === 'string' && /^\d\d:\d\d$/.test(raw) ? raw + ':00' : raw);
  if (field.type === 'checkbox') return coerceSmartValue(field, raw);
  if (['number', 'currency', 'percent', 'progress'].includes(field.type)) {
    if (typeof raw === 'string' && !raw.trim()) return null;
    try { return coerceSmartValue(field, raw); }
    catch (error) { throw Error(`${field.title || '此字段'}需要不含千位分隔符的有效数字：${error.message}`); }
  }
  if (field.type === 'date') {
    const value = String(raw).trim().replace(/^(\d{4}-\d{2}-\d{2}) (?=\d{2}:\d{2})/, '$1T');
    try { return coerceSmartValue(field, value); }
    catch (error) { throw Error(`${field.title || '此字段'}：${error.message}`); }
  }
  if (field.type === 'select' || field.type === 'multiSelect') {
    if (field.choiceReference) {
      const value = field.type === 'multiSelect' && typeof raw === 'string' ? raw.split(/[,，]/).map(label => label.trim()).filter(Boolean) : raw;
      return coerceSmartValue(field, value);
    }
    const values = Array.isArray(raw) ? raw : field.type === 'multiSelect' ? String(raw).split(/[,，]/).map(s => s.trim()).filter(Boolean) : [String(raw)];
    if (!field.retainUnlistedChoices && values.some(value => !field.options?.includes(value))) throw Error(`${field.title || '此字段'}包含未定义的选项`);
    return field.type === 'multiSelect' ? [...new Set(values)] : values[0];
  }
  return String(raw);
}

/** Owns unsaved inputs independently of the DOM; rendering never commits an edit. */
export function createSmartEditorSession(options = {}) {
  const resolveRelationSource = options.resolveRelationSource ?? smartRelationSourceResolver(options.document);
  const resolveWpsRelationSource = options.resolveWpsRelationSource ?? smartWpsRelationSourceResolver(options.document);
  const withSources = value => setSmartPersonInfo(setSmartRelationSources(value, resolveRelationSource, resolveWpsRelationSource), options.readPersonInfo);
  let document = withSources(normalizeSmartDocument(options.document)), baseline = clone(document), editable = options.editable !== false, actor = options.actor;
  let actorContact = options.actorContact ?? null;
  let busy = false, error = '', status = '', disposed = false;
  let waitingSave = false, lastAutomationSubmission, pendingWorkdaySave, mergeSavedWorkdayCalendar = false;
  const inputs = new Map(), completedInputs = new Set(), drafts = new Map(), localViews = new Map(), past = [], future = [];
  const contactReminders = new Map(), submittedContactReminders = new Set();
  const remindersAvailable = typeof options.cancelContactReminder === 'function';
  const key = (tableId, recordId, fieldId) => JSON.stringify([tableId, recordId, fieldId]);
  const isDirty = () => inputs.size > 0 || drafts.size > 0 || !same(document, baseline);
  const hasCompletedChanges = () => completedInputs.size > 0 || !same(document, baseline);
  const getState = () => ({ dirty: isDirty(), busy, editable, pending: inputs.size + drafts.size, error, status: status || (inputs.size || drafts.size ? '有未提交输入' : isDirty() ? '本地草稿 · 未保存' : '无未保存修改') });
  const emit = () => { if (!disposed) options.onState?.(getState()); };
  const canQueueContactReminder = (tableId, fieldId) => remindersAvailable && editable && !busy && !disposed
    && document.tables.find(table => table.id === tableId)?.fields
      .some(field => field.id === fieldId && field.type === 'contact' && field.noticeNewContact === true);

  function pendingContactReminders() {
    const pending = [];
    for (const [id, entry] of contactReminders) {
      const { tableId, recordId, fieldId } = entry;
      const table = document.tables.find(table => table.id === tableId);
      const field = table?.fields.find(field => field.id === fieldId);
      const saved = baseline.tables.find(table => table.id === tableId)?.records.find(record => record.id === recordId);
      const record = table?.records.find(record => record.id === recordId);
      const input = inputs.get(id);
      const raw = recordId === null ? drafts.get(`form:${tableId}`)?.[fieldId] : record && (input ? input.raw : record.values[fieldId]);
      const selected = new Set(readSmartContacts(raw).map(person => person.id));
      const previous = new Set(readSmartContacts(saved?.values[fieldId]).map(person => person.id));
      const recipientIds = entry.recipientIds.filter(id => selected.has(id) && !previous.has(id));
      if (!recipientIds.length || field?.type !== 'contact' || field.noticeNewContact !== true) contactReminders.delete(id);
      else {
        entry.recipientIds = recipientIds;
        pending.push({ id, title: field.title, ...entry, awaiting: submittedContactReminders.has(id) });
      }
    }
    return pending;
  }
  function queueContactReminder({ tableId, recordId, fieldId }, recipientIds) {
    if (!canQueueContactReminder(tableId, fieldId)) return;
    const id = key(tableId, recordId, fieldId), pending = pendingContactReminders();
    const existing = contactReminders.get(id);
    const capacity = maxContactReminderRecipients - pending.reduce((total, entry) => total + entry.recipientIds.length, 0);
    const combined = new Set(existing?.recipientIds);
    const additions = [...new Set(recipientIds)].filter(id => wpsContactId.test(id) && !combined.has(id));
    const tooManyCells = !existing && pending.length >= maxContactReminderCells;
    if (tooManyCells || additions.length > capacity) {
      error = ''; status = '本次保存的联系人提醒已达上限，所选联系人仍保留';
    }
    if (tooManyCells) { emit(); return; }
    for (const addition of additions.slice(0, capacity)) combined.add(addition);
    if (combined.size) contactReminders.set(id, { tableId, recordId, fieldId, recipientIds: [...combined] });
    emit();
  }
  function attachFormContactReminders(tableId, recordId) {
    for (const entry of pendingContactReminders()) {
      if (entry.tableId !== tableId || entry.recordId !== null) continue;
      contactReminders.delete(entry.id);
      const { fieldId, recipientIds } = entry;
      contactReminders.set(key(tableId, recordId, fieldId), { tableId, recordId, fieldId, recipientIds });
    }
    emit();
  }
  function clearContactReminderWait() {
    if (!submittedContactReminders.size && !waitingSave) return;
    submittedContactReminders.clear();
    waitingSave = false;
    if (status === '正在等待保存确认') { error = ''; status = '保存未获确认 · 草稿已保留'; }
    emit();
  }
  function clearContactReminders() {
    contactReminders.clear();
    submittedContactReminders.clear();
  }
  function commit(next) {
    if (same(document, next)) return;
    const previous = document;
    past.push(clone(document)); if (past.length > 60) past.shift(); future.length = 0;
    document = withSources(next); status = ''; error = '';
    options.onDocumentChange?.(previous, next);
    emit();
  }
  function requireEditable() { if (!editable) throw Error('当前为只读，修改已保留为本地草稿，可导出后继续处理'); }
  function apply(operations) {
    requireEditable();
    if (busy) throw Error('正在保存，请等待保存结束');
    commit(applySmartDocumentOperations(document, operations, { actor, actorContact }));
    return clone(document);
  }
  function importTables(source) {
    requireEditable();
    if (busy) throw Error('正在保存，请等待保存结束');
    const result = appendSmartDocumentTables(document, source);
    commit(result.document);
    return { activeTableId: result.document.activeTableId, usesDifferentCalendar: result.usesDifferentCalendar };
  }
  function stage(tableId, recordId, fieldId, raw) {
    requireEditable();
    const inputKey = key(tableId, recordId, fieldId);
    inputs.set(inputKey, { tableId, recordId, fieldId, raw });
    completedInputs.delete(inputKey);
    error = ''; status = ''; emit();
  }
  function finishInput(tableId, recordId, fieldId) {
    const inputKey = key(tableId, recordId, fieldId);
    if (inputs.has(inputKey)) completedInputs.add(inputKey);
  }
  function clearInputs(completedOnly = false) {
    if (completedOnly) for (const inputKey of completedInputs) inputs.delete(inputKey);
    else inputs.clear();
    completedInputs.clear();
  }
  function discardRejectedGridInput(tableId, recordId, fieldId) {
    const inputKey = key(tableId, recordId, fieldId), input = inputs.get(inputKey);
    if (!editable || busy || !input) return;
    const table = document.tables.find(item => item.id === tableId);
    const field = table?.fields.find(item => item.id === fieldId);
    if (field?.type !== 'number' && !(field?.type === 'text' && field.unique)) return;
    const record = table.records.find(item => item.id === recordId);
    if (!record) return;
    let message;
    if (field.type === 'number') {
      try { parseSmartInput(field, input.raw); }
      catch { message = `“${field.title}”仅接受数字，本次输入已忽略`; }
    } else {
      const value = parseSmartInput(field, input.raw);
      message = validateSmartRecord(table, { [fieldId]: value }, { recordId, previousValues: record.values })
        .find(item => item.fieldId === fieldId && item.code === 'unique')?.message;
    }
    if (!message) return;
    inputs.delete(inputKey);
    completedInputs.delete(inputKey);
    error = message;
    status = field.type === 'number' ? '无效数字输入已忽略' : '重复输入已清除';
    emit();
    return record.values[fieldId] ?? '';
  }
  function collectPendingOperations(replacedInput, completedOnly = false) {
    const pendingOperations = new Map();
    for (const [id, input] of inputs) {
      if (id === replacedInput || completedOnly && !completedInputs.has(id)) continue;
      const table = document.tables.find(table => table.id === input.tableId), field = table?.fields.find(field => field.id === input.fieldId);
      if (!field || !table.records.some(record => record.id === input.recordId)) throw Error('输入对应的记录或字段已改变，请导出草稿后处理');
      const recordKey = JSON.stringify([input.tableId, input.recordId]);
      if (!pendingOperations.has(recordKey)) pendingOperations.set(recordKey, { type: 'record:update', tableId: input.tableId, recordId: input.recordId, values: {} });
      pendingOperations.get(recordKey).values[input.fieldId] = parseSmartInput(field, input.raw);
    }
    return pendingOperations;
  }
  function pendingAutomationRecipients(tableId, now = Date.now()) {
    if (!editable || busy || disposed || waitingSave || drafts.size) return [];
    if (!inputs.size && document === lastAutomationSubmission) return [];
    try {
      const context = options.readAutomationDraftContext?.();
      if (!context && !hasSmartAutomationDraftRules(baseline, tableId)) return [];
      const draft = inputs.size ? withSources(applySmartDocumentOperations(document, [...collectPendingOperations().values()], {
        actor, actorContact, now: new Date(now).toISOString(),
      })) : document;
      if (document === lastAutomationSubmission && same(document, draft)) return [];
      return smartAutomationDraftRecipientIds(baseline, draft, tableId, now, context);
    } catch { return []; }
  }
  function commitPending(operations = [], { replacedInput, now, pendingOperations, completedOnly = false, mergeUpdate = true } = {}) {
    if (drafts.size) throw Error('有未提交的表单或设置，请先提交、应用或取消输入');
    if (!(completedOnly ? completedInputs.size : inputs.size) && !operations.length) return clone(document);
    requireEditable();
    if (busy) throw Error('正在保存，请等待保存结束');
    const pending = pendingOperations ?? collectPendingOperations(replacedInput, completedOnly);
    try {
      let additional = operations;
      const [operation] = operations;
      if (mergeUpdate && operations.length === 1 && operation.type === 'record:update') {
        const recordKey = JSON.stringify([operation.tableId, operation.recordId]);
        const previous = pending.get(recordKey);
        if (previous) {
          pending.set(recordKey, { ...operation, values: { ...previous.values, ...operation.values } });
          additional = [];
        }
      }
      const next = applySmartDocumentOperations(document, [...pending.values(), ...additional], { actor, actorContact, now });
      clearInputs(completedOnly); commit(next); emit(); return clone(document);
    } catch (cause) { error = cause.message; status = '输入尚未提交'; emit(); throw cause; }
  }
  async function flush() { return commitPending(); }
  function* stagedButtonPhases(start, table, recordId, buttonFieldId, actionContext) {
    let next = start;
    const { now, viewerContactId } = actionContext;
    let writeTime = now;
    const projections = new Map();
    const triggerFields = new Map(table.fields.map(field => [field.id, field]));
    let projectedTrigger;
    function triggerRecord() {
      const source = start.tables.find(item => item.id === table.id);
      projectedTrigger ??= projectSmartRecords(withSources(start), source, now).find(record => record.id === recordId);
      return projectedTrigger;
    }
    function projectedRecords(target) {
      if (!projections.has(target.id)) {
        projections.set(target.id, new Map(projectSmartRecords(withSources(next), target, now).map(record => [record.id, record])));
      }
      return projections.get(target.id);
    }
    function outputRecord(target, record) {
      return {
        recordId: record.id,
        values: record.values,
        readValue(fieldId) {
          const field = target.fields.find(item => item.id === fieldId);
          return isProjectedField(field) ? projectedRecords(target).get(record.id).values[fieldId] : record.values[fieldId];
        },
      };
    }
    const steps = smartButtonOperationSteps(table, recordId, buttonFieldId, coerceSmartValue, {
      ...actionContext,
      captureTriggerRecord:triggerRecord,
      readConditionValue(field) {
        if (!isProjectedField(field)) return actionContext.readSourceValue(field);
        return triggerRecord().values[field.id];
      },
      matchesBranch: conditions => buttonConditionPredicate(conditions, triggerFields, viewerContactId)(triggerRecord()),
      selectRecordIds(tableId, conditions) {
        const target = next.tables.find(table => table.id === tableId);
        if (!conditions) return target.records.map(record => record.id);
        const fields = new Map(target.fields.map(field => [field.id, field]));
        return [...projectedRecords(target).values()].filter(buttonConditionPredicate(conditions, fields, viewerContactId)).map(record => record.id);
      },
      readFoundRecords(tableId, recordIds, fieldIds, scopeType, priorValues) {
        const target = next.tables.find(table => table.id === tableId);
        const snapshots = scopeType === 'trigger' ? [triggerRecord().values] : priorValues;
        const records = snapshots ? undefined : projectedRecords(target);
        return recordIds.map((recordId, index) => {
          const record = records ? records.get(recordId) : target.records.find(item => item.id === recordId);
          if (!record) throw Error('按钮查找的记录已不存在');
          const sourceValues = snapshots?.[index] ?? record.values;
          const values = Object.fromEntries(fieldIds.map(fieldId => [fieldId, sourceValues[fieldId]]));
          return { recordId, values };
        });
      },
    });
    for (let step = steps.next(); !step.done;) {
      const operation = step.value;
      if (operation.type === 'button:delay' || operation.type === 'button:wpsMessage') {
        const { type, ...phase } = operation;
        next = yield { document:next, ...phase };
        writeTime = new Date(Date.now()).toISOString();
        projections.clear();
        step = steps.next();
        continue;
      }
      next = applySmartDocumentOperations(next, [operation], { actor, actorContact, now:writeTime });
      projections.clear();
      if (operation.type === 'record:updateMany' || operation.type === 'record:remove'
        || operation.type === 'record:style' && operation.recordIds.length > 1) {
        step = steps.next();
        continue;
      }
      const target = next.tables.find(table => table.id === operation.tableId);
      const { records } = target;
      if (operation.type === 'record:addMany') {
        const count = operation.records.length;
        const start = operation.index ?? records.length - count;
        const added = records.slice(start, start + count);
        step = steps.next({ records: added.map(record => outputRecord(target, record)) });
        continue;
      }
      const recordId = operation.recordId ?? operation.recordIds?.[0];
      const output = operation.type === 'record:add' ? records.at(operation.index ?? -1) : records.find(record => record.id === recordId);
      step = steps.next(outputRecord(target, output));
    }
    return next;
  }
  function viewerContactForButton() {
    const identityId = options.readViewerContactId ? options.readViewerContactId() : actorContact?.id;
    return wpsContactId.test(identityId ?? '') ? identityId : undefined;
  }
  function assertButtonConditions(document, table, recordId, rules, mode, now, viewerContactId) {
    if (!rules?.length) return;
    const fields = new Map(table.fields.map(field => [field.id, field]));
    const projected = projectSmartRecords(withSources(document), table, now).find(item => item.id === recordId);
    if (!projected || !buttonConditionPredicate(rules, fields, viewerContactId, mode)(projected)) {
      throw Error('当前记录未符合点击按钮的条件，请检查');
    }
  }
  function* prepareDelayedButton(tableId, recordId, buttonFieldId, { onFind, onBranch, onPrompt } = {}) {
    requireEditable();
    if (disposed || busy || isDirty()) throw Error('请先保存表格，再由后台执行按钮流程');
    const start = document;
    const table = start.tables.find(item => item.id === tableId);
    const record = table?.records.find(item => item.id === recordId);
    const settings = table?.fields.find(field => field.id === buttonFieldId && field.type === 'button')?.buttonSettings;
    if (!record || !smartButtonEnabled(settings) || !smartButtonRequiresPhases(settings)) throw Error('按钮配置或记录已改变');
    const now = new Date(Date.now()).toISOString(), viewerContactId = viewerContactForButton();
    assertButtonConditions(start, table, recordId, activeButtonConditions(settings), settings.conditionMode, now, viewerContactId);
    const stages = stagedButtonPhases(start, table, recordId, buttonFieldId, {
      tables:start.tables, readSourceValue:field => record.values[field.id], now, actorContact, viewerContactId, onFind, onBranch, onPrompt,
      formatTextSource:formatSmartValue, yieldDelays:true, yieldMessages:true, branchMayMatch:smartButtonBranchMayMatch(table, recordId),
    });
    let stage = stages.next();
    while (!stage.done) {
      const latest = yield stage.value;
      requireEditable();
      const liveTable = latest?.tables.find(item => item.id === tableId);
      const live = liveTable?.fields.find(field => field.id === buttonFieldId && field.type === 'button')?.buttonSettings;
      if (disposed || !same(live, settings)) throw Error('等待期间按钮配置已改变，流程已停止');
      stage = stages.next(latest);
    }
    return stage.value;
  }
  function runButton(tableId, recordId, buttonFieldId, { onFind, onBranch, onPrompt } = {}) {
    requireEditable();
    if (busy) throw Error('正在保存，请等待保存结束');
    const now = new Date(Date.now()).toISOString();
    const table = document.tables.find(item => item.id === tableId);
    const record = table?.records.find(item => item.id === recordId);
    const fields = new Map(table?.fields.map(field => [field.id, field]));
    const settings = fields.get(buttonFieldId)?.buttonSettings;
    const viewerContactId = viewerContactForButton();
    if (smartButtonRequiresPhases(settings)) throw Error('此按钮须由后台分步执行');
    const activeConditions = activeButtonConditions(settings);
    const needsStagedRun = smartButtonFlowSteps(settings?.action).some(step => step.scope || step.styles || step.type === 'branch'
      || (step.type === 'showGlobalPrompt' && step.conditions?.length)
      || smartButtonFieldUpdates(step).flatMap(smartButtonAssignmentParts)
        .some(part => part.sourceStep !== undefined || isProjectedField(fields.get(part.sourceFieldId))));
    let pendingOperations;
    let pendingDocument = document;
    if (record && smartButtonEnabled(settings) && (activeConditions?.length || needsStagedRun)) {
      if (needsStagedRun && drafts.size) throw Error('有未提交的表单或设置，请先提交、应用或取消输入');
      pendingOperations = collectPendingOperations();
      if (pendingOperations.size) pendingDocument = applySmartDocumentOperations(document, [...pendingOperations.values()], { actor, actorContact, now });
    }
    if (pendingOperations && activeConditions?.length) {
      const sourceTable = pendingDocument.tables.find(item => item.id === tableId);
      assertButtonConditions(pendingDocument, sourceTable, recordId, activeConditions, settings.conditionMode, now, viewerContactId);
    }
    const readSourceValue = field => {
      const pending = inputs.get(key(tableId, recordId, field.id));
      return pending ? parseSmartInput(field, pending.raw) : record.values[field.id];
    };
    const prompts = [];
    function complete(changed) {
      for (const prompt of prompts) onPrompt?.(prompt);
      return changed;
    }
    const actionContext = { tables: document.tables, readSourceValue, now, onFind, onBranch, actorContact, viewerContactId, formatTextSource:formatSmartValue,
      onPrompt: prompt => prompts.push(prompt) };
    if (needsStagedRun) {
      const { value:next } = stagedButtonPhases(pendingDocument, table, recordId, buttonFieldId, actionContext).next();
      if (same(pendingDocument, next)) return complete(false);
      clearInputs(); commit(next); emit();
      return complete(true);
    }
    const operations = smartButtonOperations(table, recordId, buttonFieldId, coerceSmartValue, actionContext);
    const hasChanges = operations.some(operation => operation.type === 'record:add' || operation.type === 'record:addMany'
      || Object.entries(operation.values).some(([id, value]) => !same(readSourceValue(fields.get(id)), value)));
    if (!hasChanges) return complete(false);
    commitPending(operations, { now, pendingOperations, mergeUpdate: settings.action.type !== 'sequence' });
    return complete(true);
  }
  function addChoice(tableId, recordId, fieldId, option, selected) {
    const operation = { type: 'record:addChoice', tableId, recordId, fieldId, option };
    if (selected !== undefined) operation.values = { [fieldId]: selected };
    return commitPending([operation], { replacedInput: key(tableId, recordId, fieldId) });
  }
  async function save({ includeContactReminders = true, completedOnly = false } = {}) {
    if (busy || disposed) return false;
    const sender = actorContact?.id;
    let reminders = [];
    try {
      requireEditable();
      if (!includeContactReminders && pendingContactReminders().some(entry => entry.recordId !== null)) {
        error = '';
        status = '更改已保留为草稿，请手动保存以确认联系人提醒';
        return false;
      }
      const candidates = includeContactReminders ? pendingContactReminders().filter(entry => entry.recordId !== null && !entry.awaiting
        && (!completedOnly || !inputs.has(entry.id) || completedInputs.has(entry.id))) : [];
      commitPending([], { completedOnly });
      if (mergeSavedWorkdayCalendar) applySavedWorkdayCalendar();
      if (completedOnly && same(document, baseline) && !candidates.length) return true;
      if (!options.onSave) throw Error('未连接保存入口，请导出 JSON 保存本地副本');
      const submitted = clone(document);
      reminders = candidates.map(({ tableId, recordId, fieldId, recipientIds }) => ({ tableId, recordId, fieldId, recipientIds }));
      lastAutomationSubmission = document;
      busy = true; status = '正在保存'; error = ''; emit();
      const result = await options.onSave(clone(submitted), ...(reminders.length ? [{ contactReminders: reminders }] : []));
      if (result === false) throw Error('保存未获确认，本地草稿已保留');
      baseline = submitted;
      waitingSave = false;
      lastAutomationSubmission = undefined;
      submittedContactReminders.clear();
      if (result?.contactReminder && editable && sender === actorContact?.id && !disposed) options.onContactReminderScheduled?.(result.contactReminder);
      status = isDirty() ? '本地草稿 · 未保存' : result?.message || options.savedStatus || '已保存'; return true;
    } catch (cause) {
      const awaiting = cause?.code === 'SAVE_PENDING';
      if (awaiting) waitingSave = true;
      if (awaiting && editable && sender === actorContact?.id && !disposed) {
        for (const { tableId, recordId, fieldId } of reminders) submittedContactReminders.add(key(tableId, recordId, fieldId));
      }
      error = cause?.message || '保存失败'; status = awaiting ? '正在等待保存确认' : '保存失败 · 草稿已保留'; return false;
    }
    finally { busy = false; emit(); }
  }
  function applySavedWorkdayCalendar() {
    try {
      commit(applySmartDocumentOperations(document, [
        { type: 'workdayCalendar:update', calendar: baseline.workdayCalendar ?? null },
      ]));
      mergeSavedWorkdayCalendar = false;
    } catch (cause) {
      throw Error(`自定义假期已保存，当前草稿无法合并。请缩小智能表格后重试。 ${cause.message}`, { cause });
    }
  }
  function clearWorkdayCalendarWait() {
    if (!pendingWorkdaySave) return;
    pendingWorkdaySave = undefined;
    status = '自定义假期未保存 · 可重新确认';
    error = '';
    emit();
  }
  async function saveWorkdayCalendar(calendar) {
    requireEditable();
    if (busy || disposed) throw Error('当前无法保存自定义假期');
    const previousWorking = document;
    const operation = { type: 'workdayCalendar:update', calendar };
    const submitted = applySmartDocumentOperations(baseline, [operation]);
    if (same(baseline, submitted) && pendingWorkdaySave) throw Error('自定义假期仍在等待保存确认');
    const working = applySmartDocumentOperations(previousWorking, [operation]);
    if (same(baseline, submitted)) {
      commit(working);
      mergeSavedWorkdayCalendar = false;
      return true;
    }
    try {
      if (!options.onSave) throw Error('未连接保存入口，请导出 JSON 保存本地草稿');
      busy = true; status = '正在保存自定义假期'; error = ''; emit();
      // Only the calendar is submitted. Field settings and record edits remain in the working copy.
      const result = await options.onSave(clone(submitted), { workdayCalendarOnly: true });
      if (result === false) throw Error('保存未获确认');
      baseline = submitted;
      pendingWorkdaySave = undefined;
      if (document === previousWorking) {
        commit(working);
        mergeSavedWorkdayCalendar = false;
      } else {
        mergeSavedWorkdayCalendar = true;
        applySavedWorkdayCalendar();
      }
      const destination = result?.message || options.savedStatus || '自定义假期已保存';
      status = isDirty() ? `${destination} · 其他修改待保存` : destination;
      return true;
    } catch (cause) {
      if (cause?.code === 'SAVE_PENDING') pendingWorkdaySave = { calendar: submitted.workdayCalendar };
      error = cause?.message || '保存自定义假期失败';
      status = mergeSavedWorkdayCalendar ? '自定义假期已保存 · 其他草稿尚未合并' : '自定义假期未获保存确认';
      return false;
    } finally { busy = false; emit(); }
  }
  function getRichTextAutosaveTarget(address) {
    if (!editable || busy || disposed || inputs.has(key(address.tableId, address.recordId, address.fieldId))) return null;
    const current = readSmartRichTextCell(document, address), saved = readSmartRichTextCell(baseline, address);
    return current && saved && same(current.value, saved.value) ? clone(saved) : null;
  }
  function acknowledgeRichTextAutosave(address, before, after) {
    const merge = snapshot => mergeSmartRichTextCell(snapshot, address, before, after);
    const saved = merge(baseline);
    if (saved === baseline) return { baselineUpdated: false, workingUpdated: false };
    baseline = saved;
    const previous = document;
    const working = merge(previous);
    const workingUpdated = working !== previous;
    document = withSources(working);
    for (const history of [past, future]) for (let i = 0; i < history.length; i++) history[i] = merge(history[i]);
    if (!isDirty() && editable && !busy) status = options.savedStatus || '已保存';
    if (workingUpdated) options.onDocumentChange?.(previous, working);
    emit();
    return { baselineUpdated: true, workingUpdated };
  }
  function receiveRemote(remote) {
    if (busy || disposed || waitingSave || pendingWorkdaySave) return false;
    const next = normalizeSmartDocument(remote);
    checkSmartInputs(baseline, next, inputs.values());
    const merged = mergeSmartDocument(baseline, next, document);
    // Rebase snapshots as well as the working copy. Never undo a collaborator's
    // edit, even if the user retained a redo chain across a remote save.
    for (const history of [past, future]) {
      for (let i = history.length - 1; i >= 0; i--) {
        try { history[i] = mergeSmartDocument(baseline, next, history[i]); }
        catch { history.splice(0, i + 1); break; }
      }
    }
    const previous = document;
    baseline = clone(next);
    document = withSources(merged);
    if (!isDirty()) { status = ''; error = ''; }
    options.onDocumentChange?.(previous, document);
    emit();
    return true;
  }
  return {
    receiveRemote, getDocument: () => withSources(clone(document)), getSavedDocument: () => clone(baseline), getState, isDirty, isBusy: () => busy, pending: () => clone([...inputs.values()]),
    getWorkdayCalendar: () => document.workdayCalendar && clone(document.workdayCalendar),
    input: (tableId, recordId, fieldId) => inputs.get(key(tableId, recordId, fieldId)), stage, finishInput, hasCompletedChanges, discardRejectedGridInput, flush, apply, importTables, addChoice, runButton, prepareDelayedButton, save, saveWorkdayCalendar,
    canQueueContactReminder, queueContactReminder, pendingContactReminders, attachFormContactReminders, clearContactReminderWait, clearWorkdayCalendarWait,
    pendingAutomationRecipients,
    cancelQueuedContactReminder(id) {
      if (busy || !editable || submittedContactReminders.has(id) || !contactReminders.delete(id)) return false;
      emit();
      return true;
    },
    getRichTextAutosaveTarget, acknowledgeRichTextAutosave,
    discardInputs() { clearInputs(); error = ''; status = ''; emit(); },
    undo() { requireEditable(); if (busy) return false; if (inputs.size || drafts.size) { clearInputs(); drafts.clear(); error = ''; status = ''; emit(); return true; } if (!past.length) return false; future.push(document); document = withSources(past.pop()); error = ''; status = ''; emit(); return true; },
    redo() { requireEditable(); if (busy || inputs.size || !future.length) return false; past.push(document); document = withSources(future.pop()); error = ''; status = ''; emit(); return true; },
    canUndo: () => !!inputs.size || !!drafts.size || !!past.length, canRedo: () => !inputs.size && !drafts.size && !!future.length,
    setDraft(id, value) { requireEditable(); drafts.set(id, clone(value)); error = ''; status = ''; emit(); },
    clearDraft(id) { if (drafts.delete(id)) { error = ''; status = ''; emit(); } },
    getDraft: id => drafts.has(id) ? clone(drafts.get(id)) : null,
    drafts: () => clone(Object.fromEntries(drafts)),
    setEditable(value) {
      if (value && !editable) localViews.clear();
      editable = !!value;
      if (!editable) clearContactReminders();
      if (!editable && isDirty()) status = '权限已变为只读 · 本地草稿已保留';
      emit();
    },
    setActor(value) { actor = typeof value === 'string' && value.trim() ? value : undefined; },
    getActorContact: () => actorContact,
    getActor: () => actor,
    setActorContact(value) {
      if (same(actorContact, value ?? null)) return false;
      if (actorContact?.id !== value?.id) clearContactReminders();
      actorContact = value ?? null;
      return true;
    },
    acknowledge(value) {
      const next = normalizeSmartDocument(value);
      const savedWorkday = pendingWorkdaySave && same(next.workdayCalendar, pendingWorkdaySave.calendar);
      const hadDraft = isDirty();
      baseline = clone(next);
      pendingWorkdaySave = undefined;
      waitingSave = false; lastAutomationSubmission = undefined; submittedContactReminders.clear();
      if (!hadDraft) {
        document = withSources(clone(next));
        mergeSavedWorkdayCalendar = false;
      } else if (savedWorkday) {
        mergeSavedWorkdayCalendar = true;
        try { applySavedWorkdayCalendar(); }
        catch (cause) {
          error = cause.message;
          status = '自定义假期已保存 · 其他草稿尚未合并';
          emit();
          return;
        }
      }
      status = isDirty() ? '本地草稿 · 未保存' : '已保存'; emit();
    },
    setViewOptions(tableId, viewId, patch) {
      if (editable) apply([{ type: 'view:update', tableId, viewId, patch: { options: { ...document.tables.find(t => t.id === tableId).views.find(v => v.id === viewId).options, ...patch } } }]);
      else {
        if (patch.filters !== undefined) {
          const table = document.tables.find(item => item.id === tableId);
          const { filters } = normalizeSmartViewOptions({ filters: patch.filters }, table?.fields);
          patch = { ...patch, filters };
        }
        const id = JSON.stringify([tableId, viewId]);
        localViews.set(id, { ...localViews.get(id), ...clone(patch) });
        emit();
      }
    },
    viewOptions(tableId, viewId) {
      const table = document.tables.find(t => t.id === tableId);
      const overrides = localViews.get(JSON.stringify([tableId, viewId]));
      const options = { ...table?.views.find(v => v.id === viewId)?.options, ...overrides };
      if (table && overrides?.recordOrder) {
        const ids = new Set(table.records.map(record => record.id));
        options.recordOrder = overrides.recordOrder.filter(id => ids.has(id));
      }
      return options;
    },
    report(cause) { error = cause?.message || String(cause); status = '操作未提交'; emit(); },
    announce(message) { error = ''; status = String(message); emit(); },
    destroy() { disposed = true; clearContactReminders(); },
  };
}
