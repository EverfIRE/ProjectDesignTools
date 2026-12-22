import { SMART_CURRENCIES, SMART_DOCUMENT_LIMITS, SMART_RATING_MAXIMUM, smartDateParts, smartDateTimeInShanghai, formatSmartNumbering, normalizeSmartDocument, normalizeSmartViewOptions, validateSmartRecord, smartDerivedFieldOrder, applySmartDocumentOperations, canAutoMatchRecordLinkFields, isSmartTextNumberMatch, isAutomaticRecordLink, smartRecordLinkTitleField, isSmartContactViewerOperand, smartOrderedLinkComparison, smartRelationViewFieldIds, supportsSmartAutomaticLinkView } from './smart-document.js';
import { copySmartRelationSources, resolveSmartRelationTarget } from './smart-document-relation-sources.js';
import { copySmartPersonInfo, projectedSmartPersonInfo } from './smart-document-person-info-runtime.js';
import { sha256Bytes } from './portable-archive.js';
import { createSmartFormulaArrayBudget, createSmartFormulaClock, createSmartFormulaColumn, evaluateSmartFormula, smartFormulaSheetMetadata } from './smart-document-formula.js';
import { createSmartWorkdayCounter } from './smart-document-workdays.js';
import { createSmartFormulaConditionalEvaluator } from './smart-document-formula-conditional.js';
import { formatSmartFormulaResult, formatSmartNumber, smartFormulaLocalDate, supportsSmartFormulaDateOperand } from './smart-document-formula-format.js';
import { aggregateSmartDateExtremum, aggregateSmartLookup, formatSmartLookupValues, isSmartLookupField, isTextLookupOperator, supportsStatisticDateComparison } from './smart-document-lookup.js';
import { isSmartRichText, plainSmartRichText } from './smart-document-rich-text.js';
import { isSmartHyperlink, smartHyperlinkAddress, smartHyperlinkLabel } from './smart-document-hyperlink.js';
import { smartCascadeText } from './smart-document-cascade.js';
import { isSmartAttachment, isSmartAttachmentList } from './smart-document-attachment.js';
import { isSmartSignature } from './smart-document-signature.js';
import { smartAddressText } from './smart-document-address.js';
import { smartDepartmentLabel } from './smart-document-department.js';
import { formatSmartTenure } from './smart-document-tenure.js';
import { createSmartDateValueMatcher, createSmartRelativeDateMatcher, isSmartDocumentDate, isSmartRelativeDateOperand, smartDateIntervalDays, supportsSmartDateRangeFilter } from './smart-document-temporal.js';
import { smartTemporalRangeError } from './smart-document-temporal-range.js';
import { smartNumericValueBetween, smartOptionalNumericValueBetween, supportsSmartNumericViewRange } from './smart-document-numeric-range.js';
import { calculateSmartAccumulation } from './smart-document-accumulation.js';
import { createSmartIdCardExtractor, smartIdCardExtractValueType } from './smart-document-id-card-extract.js';
import { evaluateSmartProgressTracking, evaluateSmartTransform } from './smart-document-transform.js';
import { calculateSmartAverageScore, projectSmartGrowthRates } from './smart-document-numeric-tools.js';
import { smartFieldValuesEqual } from './smart-document-field-compare.js';
import { formatSmartInvoiceSnapshot, invoiceAttachmentSignature, smartInvoiceOutputType, smartInvoiceOutputValue } from './smart-document-invoice.js';
import { formatSmartOcrSnapshot, smartOcrOutputType, smartOcrOutputValue } from './smart-document-ocr.js';
import { formatSmartExtractionSnapshot, smartExtractionOutputType, smartExtractionOutputValue, smartExtractionSourceSignature, smartExtractionSettingsSignature } from './smart-document-extraction.js';
import { SmartFormulaCalculationError, smartFormulaErrorLabel } from './smart-document-formula-error.js';
import { smartDuplicateMarkIndexValue } from './smart-document-duplicate-mark.js';

const blank = value => value === null || value === undefined || value === '' || Array.isArray(value) && !value.length;
export const smartUnavailableRelationLabel = '关联记录不可用';
export function formatSmartPageLinks(value, resolvePageLabel) {
  if (!Array.isArray(value) || !value.length) return '';
  const resolve = typeof resolvePageLabel === 'function' ? resolvePageLabel : id => undefined;
  return value.map(id => resolve(id) || id).join('、');
}
const groupKeyEncoder = new TextEncoder();
const plainValue = (value, field) => field?.type === 'cascade' ? smartCascadeText(field.cascadeSettings, value, true) || null
  : field?.type === 'address' ? smartAddressText(value) || null
  : field?.type === 'department' ? formatSmartValue(field, value) || null
  : field?.type === 'invoiceRecognition' ? formatSmartInvoiceSnapshot(value) || null
  : field?.type === 'ocrRecognition' ? formatSmartOcrSnapshot(value) || null
  : field?.type === 'documentExtraction' ? formatSmartExtractionSnapshot(value) || null
  : isSmartHyperlink(value) ? smartHyperlinkAddress(value) : isSmartRichText(value) ? plainSmartRichText(value)
  : isSmartSignature(value) ? '已签名' : value;
const projectedValueType = field => field.type === 'ocrResult' ? smartOcrOutputType(field)
  : field.type === 'documentExtractionResult' ? smartExtractionOutputType(field)
  : field.type === 'invoiceResult' ? smartInvoiceOutputType(field) : field.type;
const metadataTypes = new Set(['createdAt', 'updatedAt', 'createdBy', 'updatedBy']);
const conditionalDateTypes = new Set(['date', 'createdAt', 'updatedAt']);
const conditionalNumberTypes = new Set(['number', 'currency', 'percent', 'progress', 'rating', 'accumulation', 'dateInterval', 'fieldCount', 'averageScore', 'periodGrowth']);
const fixedDecimalTypes = new Set(['accumulation', 'averageScore', 'periodGrowth']);
const fixedDecimalFormat = { decimalPlaces: 2, useGrouping: false };
const dateIntervalNumberFormat = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 10, useGrouping: false });
const personMetadataTypes = new Set(['createdBy', 'updatedBy']);
const exactPersonOperators = new Set(['eq', 'ne', 'in', 'notIn']);
const weekdayNames = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
const lookupSourceFormatTypes = new Set(['number', 'currency', 'percent', 'date', 'time', 'createdAt', 'updatedAt']);
// A projected field can use its source display format without adding settings to the stored field.
const lookupDisplaySources = new WeakMap();
// Keep calculation errors available to dependent fields without changing public issue records.
const derivedErrors = new WeakMap();
class SmartRelationCycleError extends Error {
  constructor() { super('跨文件关联存在循环引用'); }
}
class SmartAutomaticLinkLimitError extends Error {
  constructor() { super('自动关联的匹配范围过大，请用等于条件缩小范围'); }
}

export const isSmartPersonMetadataField = field => personMetadataTypes.has(field?.type);
export const formatSmartPerson = value => typeof value === 'string' ? value : value?.name || value?.id || '';
export function smartRecordMetadataValue(record, type, scope) {
  const update = scope ? record.fieldUpdates?.findLast(entry => entry.fieldIds.some(id => scope.has(id))) : record;
  return update?.[type] ?? null;
}
const sortValue = (value, field, resolvePageLabel) => field.type === 'contact' || isSmartPersonMetadataField(field) || field.type === 'pageLink' ? formatSmartValue(field, value, resolvePageLabel) : plainValue(value, field);
const formulaValue = (value, field) => isSmartPersonMetadataField(field) ? formatSmartPerson(value) || null : plainValue(value, field);

function formatTime(value, pattern) {
  if (!/^\d{2}:\d{2}:\d{2}$/.test(value)) return value;
  const clock = pattern.includes(':ss') ? value : value.slice(0, 5);
  if (pattern.startsWith('HH')) return clock;
  const hour = Number(value.slice(0, 2));
  const hourText = String(hour % 12 || 12).padStart(pattern.startsWith('hh') ? 2 : 1, '0');
  return `${hourText}${clock.slice(2)} ${hour >= 12 ? 'PM' : 'AM'}`;
}

export function hasSmartDisplayFormat(field) {
  return Boolean(field.numberFormat || field.dateFormat || field.timeFormat || field.currencyFormat
    || field.percentPrecision != null || field.formulaResultFormat || field.type === 'progress' || field.type === 'rating' || field.type === 'accumulation'
    || field.type === 'idCardExtract' && field.idCardExtractSettings?.part === 'age');
}

function formatDate({ day: value, time }, { pattern, showWeekday, showTime, showSeconds } = {}) {
  const [year, month, day] = value.split('-');
  let date = value;
  if (pattern === 'YYYY/MM/DD') date = `${year}/${month}/${day}`;
  else if (pattern === 'YYYY/M/D') date = `${year}/${Number(month)}/${Number(day)}`;
  else if (pattern === 'YYYY年M月D日') date = `${year}年${Number(month)}月${Number(day)}日`;
  else if (pattern === 'YYYY年M月') date = `${year}年${Number(month)}月`;
  else if (pattern === 'MM/DD') date = `${month}/${day}`;
  if (showWeekday) date += ` ${weekdayNames[new Date(`${value}T00:00:00Z`).getUTCDay()]}`;
  if (showTime) date += ` ${(time || '00:00:00').slice(0, showSeconds ? 8 : 5)}`;
  return date;
}

export const SMART_KANBAN_GROUP_TYPES = Object.freeze(['select', 'contact']);
export function smartKanbanGroupField(fields, fieldId) {
  const field = fields.find(item => item.id === fieldId);
  if (field) return SMART_KANBAN_GROUP_TYPES.includes(field.type) ? field : undefined;
  return fields.find(item => item.type === 'select') ?? fields.find(item => item.type === 'contact');
}
export function formatSmartValue(field, value, resolvePageLabel) {
  if (blank(value)) return '';
  if (field.type === 'department' && Array.isArray(value)) return value.map(item => smartDepartmentLabel(item, field.departmentSettings?.fullPath)).join('、');
  const valueType = projectedValueType(field);
  if (field.type === 'invoiceRecognition') return formatSmartInvoiceSnapshot(value);
  if (field.type === 'ocrRecognition') return formatSmartOcrSnapshot(value);
  if (field.type === 'documentExtraction') return formatSmartExtractionSnapshot(value);
  if (field.type === 'idCardExtract' && field.idCardExtractSettings?.part === 'age' && typeof value === 'number') return `${value}岁`;
  if (isSmartPersonMetadataField(field)) return formatSmartPerson(value);
  if (field.type === 'address') return smartAddressText(value);
  if (field.type === 'signature') return isSmartSignature(value) ? '已签名' : '';
  if (field.type === 'richText') return plainSmartRichText(value);
  if (field.type === 'url') return smartHyperlinkLabel(value);
  if (field.type === 'pageLink') return formatSmartPageLinks(value, resolvePageLabel);
  if (field.type === 'cascade') return smartCascadeText(field.cascadeSettings, value);
  if (field.type === 'attachment' && isSmartAttachmentList(value)) return value.map(file => file.name).join('、');
  if (field.type === 'contact' && Array.isArray(value)) return value.map(formatSmartPerson).join('、');
  if (isSmartLookupField(field)) {
    const source = lookupDisplaySources.get(field);
    if (Array.isArray(value)) return source ? value.map(item => formatSmartValue(source, item)).join(',') : formatSmartLookupValues(value);
    if (source) return formatSmartValue(source, value);
  }
  if (Array.isArray(value)) return value.join('、');
  if (field.type === 'formula' && typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (field.type === 'formula' && field.formulaResultFormat) {
    return formatSmartFormulaResult(field.formulaResultFormat, value, smartDateParts, smartDateTimeInShanghai) ?? String(value);
  }
  if (field.type === 'checkbox') return value ? '已勾选' : '未勾选';
  if (field.type === 'number' && field.numberFormat && typeof value === 'number') return formatSmartNumber(value, field.numberFormat);
  if (fixedDecimalTypes.has(field.type) && typeof value === 'number') return formatSmartNumber(value, fixedDecimalFormat);
  if (field.type === 'dateInterval' && typeof value === 'number') return `${dateIntervalNumberFormat.format(value)} 天`;
  if (valueType === 'date') {
    const date = smartDateParts(value);
    if (date) return formatDate(date, field.dateFormat);
  }
  if (field.type === 'time' && field.timeFormat && typeof value === 'string') return formatTime(value, field.timeFormat);
  if (field.type === 'percent' && typeof value === 'number') return field.percentPrecision != null
    ? formatSmartNumber(value, { decimalPlaces: field.percentPrecision, useGrouping: false }, 'percent')
    : `${Number((value * 100).toFixed(10))}%`;
  if (field.type === 'progress' && typeof value === 'number') return `${value}%`;
  if (field.type === 'rating' && Number.isInteger(value)) {
    const maximum = field.ratingMaximum ?? SMART_RATING_MAXIMUM;
    if (value >= 0 && value <= maximum) return '★'.repeat(value) + '☆'.repeat(maximum - value);
  }
  if (valueType === 'currency' && typeof value === 'number') {
    const { code, decimalPlaces = 2 } = field.currencyFormat ?? {};
    if (!code) return formatSmartNumber(value, { decimalPlaces, useGrouping: true });
    return `${value < 0 ? '-' : ''}${SMART_CURRENCIES[code]}${formatSmartNumber(Math.abs(value), { decimalPlaces, useGrouping: true })}`;
  }
  if (['createdAt', 'updatedAt'].includes(field.type) && typeof value === 'string') {
    const date = new Date(value);
    if (Number.isFinite(date.getTime())) {
      if (field.dateFormat || field.timeFormat) {
        const parts = smartDateParts(smartDateTimeInShanghai(date));
        if (parts) return field.timeFormat ? formatTime(parts.time, field.timeFormat) : formatDate(parts, field.dateFormat);
      }
      return new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(date);
    }
  }
  return String(value);
}
function compare(a, b) {
  if (blank(a) && blank(b)) return 0;
  if (blank(a)) return 1; if (blank(b)) return -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'boolean' && typeof b === 'boolean') return Number(a) - Number(b);
  if (isSmartAttachmentList(a)) a = a.map(file => file.name).join('、');
  if (isSmartAttachmentList(b)) b = b.map(file => file.name).join('、');
  return String(a).localeCompare(String(b), 'zh-CN', { numeric: true });
}
function directional(a, b, direction) { const order = compare(a, b); return blank(a) || blank(b) || direction !== 'desc' ? order : -order; }

export function smartRecordComparator(fieldsById, sorts, resolvePageLabel) {
  const optionRanks = new Map(sorts.filter(rule => rule.optionOrder)
    .map(rule => [rule.fieldId, new Map(fieldsById.get(rule.fieldId).options.map((value, index) => [value, index]))]));
  const read = (record, fieldId) => {
    const value = record.values[fieldId];
    return optionRanks.has(fieldId) ? optionRanks.get(fieldId).get(value) ?? null : sortValue(value, fieldsById.get(fieldId), resolvePageLabel);
  };
  return (left, right) => {
    for (const { fieldId, direction } of sorts) {
      const comparison = directional(read(left, fieldId), read(right, fieldId), direction);
      if (comparison) return comparison;
    }
    return 0;
  };
}

const text = value => (Array.isArray(value) ? value.join('、') : String(value ?? '')).toLocaleLowerCase('zh-CN');
function equals(a, b) { if (blank(a) || blank(b)) return blank(a) && blank(b); if (Array.isArray(a)) return Array.isArray(b) ? JSON.stringify(a) === JSON.stringify(b) : a.includes(b); if (typeof a === 'number' && typeof b === 'string' && b.trim() !== '' && Number.isFinite(Number(b))) return a === Number(b); if (typeof a === 'boolean' && ['true', 'false'].includes(b)) return a === (b === 'true'); return a === b; }
function matchesExactPerson(value, { operator, value: expected }) {
  const operands = ['in', 'notIn'].includes(operator) && Array.isArray(expected) ? expected : [expected];
  const matched = operands.some(item => typeof item?.personId === 'string' ? value?.id === item.personId : !value?.id && equals(value, item));
  return operator === 'ne' || operator === 'notIn' ? !matched : matched;
}
/** Shared by conditional formatting and filters; never interprets a value as code. */
export function matchesSmartCondition(value, condition, field) {
  if (isSmartPersonMetadataField(field) && exactPersonOperators.has(condition.operator)) return matchesExactPerson(value, condition);
  value = isSmartPersonMetadataField(field) ? formatSmartPerson(value) : plainValue(value, field);
  if (Array.isArray(value) && value.some(item => item && typeof item === 'object')) {
    value = value.map(item => isSmartAttachment(item) ? item.name : item && typeof item === 'object' ? item.id : item);
  }
  const expected = condition.value;
  switch (condition.operator) {
    case 'eq': return equals(value, expected);
    case 'ne': return !equals(value, expected);
    case 'empty': return blank(value);
    case 'notEmpty': return !blank(value);
    case 'contains': return Array.isArray(value) ? value.some(item => text(item).includes(text(expected))) : text(value).includes(text(expected));
    case 'notContains': return !matchesSmartCondition(value, { ...condition, operator: 'contains' });
    case 'startsWith': return text(value).startsWith(text(expected));
    case 'endsWith': return text(value).endsWith(text(expected));
    case 'in': return (Array.isArray(expected) ? expected : [expected]).some(item => equals(value, item));
    case 'notIn': return !matchesSmartCondition(value, { ...condition, operator: 'in' });
    case 'gt': case 'gte': case 'lt': case 'lte': {
      if (blank(value) || blank(expected)) return false;
      const other = typeof value === 'number' && typeof expected === 'string' && expected.trim() !== '' && Number.isFinite(Number(expected)) ? Number(expected) : expected, result = compare(value, other);
      return condition.operator === 'gt' ? result > 0 : condition.operator === 'gte' ? result >= 0 : condition.operator === 'lt' ? result < 0 : result <= 0;
    }
    default: throw new Error('不支持的条件运算符');
  }
}

export function matchesSmartViewCondition(value, condition, field) {
  if (supportsSmartDateRangeFilter(field, condition.operator)) {
    const actual = field.type === 'date' ? value : smartFormulaLocalDate(value);
    return !blank(actual) && !smartTemporalRangeError('date', { kind: 'between', ...condition.value }, actual);
  }
  if (supportsSmartNumericViewRange(field, condition.operator)) {
    return field.type === 'number' ? smartOptionalNumericValueBetween(value, condition.value) : smartNumericValueBetween(value, condition.value);
  }
  const expected = supportsSmartFormulaDateOperand(field, condition.operator) && smartDateParts(condition.value);
  if (!expected) return matchesSmartCondition(value, condition, field);
  const actual = smartDateParts(smartFormulaLocalDate(value));
  const key = parts => expected.time ? `${parts.day}T${parts.time || '00:00:00'}` : parts.day;
  return matchesSmartCondition(actual && key(actual), { ...condition, value: key(expected) }, field);
}
function associationValue(value, field) {
  // A single structured author and a single-contact cell share an identity.
  // A legacy author string never claims a verified account ID.
  if (isSmartPersonMetadataField(field) && typeof value === 'object') return associationValue([value]);
  if (!Array.isArray(value)) return [typeof value, value];
  return ['array', value.map(item => JSON.stringify([typeof item, isSmartAttachment(item) ? item.url : item && typeof item === 'object' ? item.id : item])).sort()];
}

function associationKey(record, fieldIds, fields, read = (record, id) => record.values[id], numericText) {
  const values = fieldIds.map((id, index) => {
    const value = plainValue(read(record, id), fields.get(id));
    if (!numericText?.[index] || typeof value !== 'string') return value;
    const trimmed = value.trim();
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(trimmed)) return null;
    const number = Number(trimmed);
    return Number.isFinite(number) ? number : null;
  });
  if (values.some(blank)) return null;
  return JSON.stringify(values.map((value, index) => associationValue(value, fields.get(fieldIds[index]))));
}

function indexMatches({ records, fields }, fieldIds, read, numericText) {
  const matches = new Map();
  for (const record of records) {
    const key = associationKey(record, fieldIds, fields, read, numericText);
    if (key === null) continue;
    if (!matches.has(key)) matches.set(key, []);
    matches.get(key).push(record);
  }
  return matches;
}

function applyDuplicateMarks(context, table, field) {
  const { sourceFieldId, mode, indexFieldId } = field.duplicateMarkSettings;
  const indexField = context.fields.get(indexFieldId);
  const created = record => record.createdAt ? Date.parse(record.createdAt) : null;
  const rank = (record, previous) => {
    const byIndex = indexField && compare(smartDuplicateMarkIndexValue(record, indexField, table.numbering),
      smartDuplicateMarkIndexValue(previous, indexField, table.numbering));
    return byIndex || compare(created(record), created(previous));
  };
  for (const group of indexMatches(context, [sourceFieldId]).values()) {
    if (group.length < 2) continue;
    let retained;
    if (mode !== 'all') {
      retained = group[0];
      for (const record of group.slice(1)) {
        const order = rank(record, retained);
        if (mode === 'exceptFirst' ? order < 0 : order >= 0) retained = record;
      }
    }
    for (const record of group) if (record !== retained) record.values[field.id] = '重复';
  }
}

function automaticLinkOperand(value, field, kind) {
  if (blank(value)) return null;
  if (kind === 'date') {
    const parts = smartDateParts(smartFormulaLocalDate(value));
    return parts ? `${parts.day}T${parts.time || '00:00:00'}` : null;
  }
  if (kind === 'time') return typeof value === 'string' && /^\d{2}:\d{2}:\d{2}$/.test(value) ? value : null;
  if (kind) return Number.isFinite(value) ? value : null;
  return JSON.stringify(associationValue(value, field));
}

function matchesAutomaticLinkOrder(left, right, operator) {
  if (left === null || right === null) return false;
  switch (operator) {
    case 'ne': return left !== right;
    case 'lt': return left < right;
    case 'lte': return left <= right;
    case 'gt': return left > right;
    case 'gte': return left >= right;
  }
}

function applyAutomaticMatches(source, target, field, readTarget = (record, id) => record.values[id]) {
  const { rules } = field.recordLinkSettings;
  const currentIds = rules.map(rule => rule.currentFieldId).filter(Boolean), targetIds = rules.map(rule => rule.targetFieldId);
  if (!target || rules.some(rule => !canAutoMatchRecordLinkFields(source.fields.get(rule.currentFieldId), target.fields.get(rule.targetFieldId), rule.operator))) return;
  for (const record of target.records) for (const id of targetIds) {
    const cycle = relationCycle(record, id);
    if (cycle) throw cycle;
  }
  const equal = rules.filter(rule => !rule.operator || rule.operator === 'eq');
  const exactCurrent = equal.map(rule => rule.currentFieldId), exactTarget = equal.map(rule => rule.targetFieldId);
  const numericText = equal.map(rule => isSmartTextNumberMatch(source.fields.get(rule.currentFieldId), target.fields.get(rule.targetFieldId)));
  const fixed = rules.filter(rule => !rule.currentFieldId).map(rule => ({ ...rule,
    selected: rule.operator === 'in' ? new Set(rule.value) : undefined,
  }));
  const records = fixed.length ? target.records.filter(record => fixed.every(rule => {
    const value = plainValue(readTarget(record, rule.targetFieldId), target.fields.get(rule.targetFieldId));
    return matchesLookupComparison(blank(value) ? null : value, rule.selected, rule.operator);
  })) : target.records;
  const comparisons = rules.filter(rule => rule.currentFieldId && rule.operator && rule.operator !== 'eq').map(rule => {
    const current = source.fields.get(rule.currentFieldId), matched = target.fields.get(rule.targetFieldId);
    const ordered = smartOrderedLinkComparison(current, matched);
    const kind = rule.operator === 'ne' && ordered !== 'date' && ordered !== 'time' ? undefined : ordered;
    const textMatch = isTextLookupOperator(rule.operator);
    const operand = (value, definition) => {
      const resolved = plainValue(value, definition);
      return textMatch ? typeof resolved === 'string' && resolved ? text(resolved) : null
        : automaticLinkOperand(resolved, definition, kind);
    };
    return { operator:rule.operator, textMatch, current:row => operand(row.values[current.id], current),
      target:row => operand(readTarget(row, matched.id), matched) };
  });
  const matches = indexMatches({ ...target, records }, exactTarget, readTarget, numericText);
  for (const [key, matched] of matches) matches.set(key, comparisons.length
    ? matched.map(record => ({ id:record.id, operands:comparisons.map(rule => rule.target(record)) }))
    : matched.map(record => record.id));
  let work = 0;
  for (const record of source.records) {
    const cycle = currentIds.map(id => relationCycle(record, id)).find(Boolean);
    if (cycle) {
      reportDerivedError(record, field.id, 'relationCycle', cycle);
      continue;
    }
    let candidates = matches.get(associationKey(record, exactCurrent, source.fields, undefined, numericText));
    if (candidates && comparisons.length) {
      const operands = comparisons.map(rule => rule.current(record));
      candidates = operands.includes(null) ? [] : candidates.filter(candidate => comparisons.every(({ operator, textMatch }, index) => {
        const left = candidate.operands[index], right = operands[index];
        work += textMatch ? 1 + (left?.length ?? 0) + right.length : 1;
        if (work > SMART_DOCUMENT_LIMITS.bytes * 8) throw new SmartAutomaticLinkLimitError();
        return textMatch ? matchesLookupComparison(left, right, operator) : matchesAutomaticLinkOrder(left, right, operator);
      })).map(candidate => candidate.id);
    }
    record.values[field.id] = candidates?.length ? candidates : null;
  }
}

function scopedAutomaticTarget(context, table, viewId, now) {
  if (!context || !viewId) return context;
  const view = table.views.find(view => view.id === viewId);
  if (!supportsSmartAutomaticLinkView(view)) return null;
  const ids = smartRelationViewFieldIds(view);
  const matches = smartViewRecordFilter(view.options, context.fields, { now });
  const records = context.records.filter(record => {
    for (const id of ids) {
      const cycle = relationCycle(record, id);
      if (cycle) throw cycle;
    }
    return matches(record);
  });
  orderSmartViewRecords(records, context.fields, view.options);
  return { ...context, records };
}

function readDerivedValue(record, id) {
  const issue = record.issues.find(item => item.fieldId === id && ['formula', 'lookup', 'accumulation', 'relationCycle', 'relationMatch'].includes(item.code));
  if (issue) throw derivedErrors.get(issue) ?? new Error(issue.message);
  return record.values[id];
}

function relationCycle(record, id) {
  const issue = record?.issues.find(item => item.fieldId === id && derivedErrors.get(item) instanceof SmartRelationCycleError);
  return issue && derivedErrors.get(issue);
}

function reportDerivedError(record, fieldId, code, error) {
  const issue = { fieldId, code, message: error.message };
  derivedErrors.set(issue, error);
  record.issues.push(issue);
  record.values[fieldId] = null;
}

export function smartFormulaIssueLabel(issue) {
  return issue?.code === 'formula' ? smartFormulaErrorLabel(derivedErrors.get(issue)) : '';
}

function matchesLookupComparison(left, right, operator) {
  switch (operator) {
    case 'empty': return left === null;
    case 'notEmpty': return left !== null;
    case 'in': return right.has(left ?? '');
    case 'contains': return typeof left === 'string' && typeof right === 'string' && left.includes(right);
    case 'notContains': return typeof left === 'string' && typeof right === 'string' && !left.includes(right);
    case 'startsWith': return typeof left === 'string' && typeof right === 'string' && left.startsWith(right);
    case 'endsWith': return typeof left === 'string' && typeof right === 'string' && left.endsWith(right);
    case 'ne': return left !== null && right !== null && left !== right;
    case 'gt': return typeof left === 'number' && typeof right === 'number' && left > right;
    case 'gte': return typeof left === 'number' && typeof right === 'number' && left >= right;
    case 'lt': return typeof left === 'number' && typeof right === 'number' && left < right;
    case 'lte': return typeof left === 'number' && typeof right === 'number' && left <= right;
    case 'between': return typeof left === 'number' && left >= right[0] && left <= right[1];
    default: return left === right;
  }
}

function statisticDateComparisonValue(value, type, endOfDay = false) {
  if (blank(value)) return null;
  if (type === 'createdAt' || type === 'updatedAt') {
    const instant = Date.parse(value);
    return Number.isFinite(instant) ? instant : null;
  }
  const date = smartDateParts(value);
  if (!date) return null;
  return Date.parse(`${date.day}T${date.time || (endOfDay ? '23:59:59.999' : '00:00:00')}+08:00`);
}

function applyLookup(current, target, field, lookupProjection) {
  const { source, linkFieldId, targetFieldId, aggregation, rules = [] } = field.lookupSettings;
  const targetField = target.fields.get(targetFieldId);
  const conditionIds = [...new Set(rules.map(rule => rule.targetFieldId))];
  const conditionCycles = new Map();
  if (conditionIds.length) for (const record of target.records) {
    const cycle = conditionIds.map(id => relationCycle(record, id)).find(Boolean);
    if (cycle) conditionCycles.set(record.id, cycle);
  }
  const projectText = lookupProjection && ['Origin', 'Unique', 'ToString'].includes(aggregation);
  const dateExtremum = field.type === 'statistic' && targetField.type === 'date' && ['Min', 'Max'].includes(aggregation);
  if (dateExtremum) lookupDisplaySources.set(field, targetField);
  else if (field.type === 'lookup' && (aggregation === 'Origin' || aggregation === 'Unique')) {
    const displaySource = lookupDisplaySources.get(targetField) ?? targetField;
    if (lookupSourceFormatTypes.has(displaySource.type) || displaySource.formulaResultFormat) {
      lookupDisplaySources.set(field, displaySource);
    }
  }
  const fixed = rules.filter(rule => !rule.currentFieldId);
  const dynamic = rules.filter(rule => rule.currentFieldId && rule.operator && rule.operator !== 'eq');
  const exact = rules.filter(rule => rule.currentFieldId && (!rule.operator || rule.operator === 'eq'));
  const currentIds = exact.map(rule => rule.currentFieldId), targetIds = exact.map(rule => rule.targetFieldId);
  const comparisonValue = (record, fieldId, scope) => plainValue(record.values[fieldId], scope.fields.get(fieldId));
  const conditionText = value => typeof value === 'string' && value ? text(value) : null;
  const isDateComparison = (fieldDefinition, operator) => field.type === 'statistic' && supportsStatisticDateComparison(fieldDefinition, operator);
  const prepare = (value, operator, fieldDefinition) => blank(value) ? null : isTextLookupOperator(operator) ? conditionText(value)
    : isDateComparison(fieldDefinition, operator) ? statisticDateComparisonValue(value, fieldDefinition.type)
      : operator === 'ne' ? JSON.stringify(associationValue(value, fieldDefinition)) : value;
  function prepareOperand(value, rule, currentField) {
    const targetField = target.fields.get(rule.targetFieldId);
    if (!isDateComparison(targetField, rule.operator)) {
      return isDateComparison(currentField, rule.operator) ? null : prepare(value, rule.operator, currentField);
    }
    if (currentField && !supportsStatisticDateComparison(currentField, rule.operator)) return null;
    // A date-only boundary applies to the whole Shanghai calendar day.
    return statisticDateComparisonValue(value, currentField?.type ?? 'date', ['gt', 'lte'].includes(rule.operator));
  }
  const literals = fixed.map(rule => ({ ...rule, comparison: rule.operator === 'in'
    ? new Set(rule.value) : prepareOperand(rule.value, rule) }));
  const candidates = literals.length ? target.records.filter(record => literals.every(rule => {
    const value = comparisonValue(record, rule.targetFieldId, target);
    return matchesLookupComparison(prepare(value, rule.operator, target.fields.get(rule.targetFieldId)), rule.comparison, rule.operator);
  })) : target.records;
  const candidateIds = fixed.length ? new Set(candidates.map(record => record.id)) : null;
  const directMatches = source === 'match' && exact.length ? indexMatches({ ...target, records: candidates }, targetIds) : null;
  const relationKeys = source === 'relation' && exact.length
    ? new Map(candidates.map(record => [record.id, associationKey(record, targetIds, target.fields)])) : null;
  const cachedComparisons = new Map();
  const searchValues = dynamic.map(({ targetFieldId, operator }) => {
    const key = `${targetFieldId}:${operator}`;
    if (!cachedComparisons.has(key)) cachedComparisons.set(key, new Map(candidates.map(record => [
      record.id, prepare(comparisonValue(record, targetFieldId, target), operator, target.fields.get(targetFieldId)),
    ])));
    return cachedComparisons.get(key);
  });
  const byMatch = new Map(), byRelation = new WeakMap(), noLinks = [];
  let scanWork = 0;

  function matchesDynamic(record, operands) {
    return dynamic.every((rule, index) => {
      const value = searchValues[index].get(record.id), operand = operands[index];
      if (value == null) return false;
      scanWork += 1 + (value.length ?? 0) + (operand.length ?? 0);
      if (scanWork > SMART_DOCUMENT_LIMITS.bytes * 8) throw Error('查找范围过大，请添加等于条件缩小查找范围');
      return matchesLookupComparison(value, operand, rule.operator);
    });
  }

  function getResult(cache, key, getTargets) {
    if (!cache.has(key)) {
      try {
        const targets = getTargets();
        const values = targets.map(record => {
          const value = readDerivedValue(record, targetFieldId);
          return ['cascade', 'address'].includes(targetField.type) ? plainValue(value, targetField) : value;
        });
        const result = { value: dateExtremum ? aggregateSmartDateExtremum(values, aggregation)
          : aggregateSmartLookup(values, aggregation, SMART_DOCUMENT_LIMITS) };
        if (projectText) {
          const projected = values.map((value, i) => lookupProjection.values.get(targets[i])?.get(targetFieldId)
            ?? lookupProjection.transform(value));
          if (projected.some((value, i) => value !== values[i])) {
            result.projectedValue = aggregateSmartLookup(projected, aggregation, SMART_DOCUMENT_LIMITS);
          }
        }
        cache.set(key, result);
      } catch (error) {
        cache.set(key, { error });
      }
    }
    const result = cache.get(key);
    if (Object.hasOwn(result, 'error')) throw result.error;
    return result;
  }

  for (const record of current.records) {
    try {
      const exactKey = exact.length ? associationKey(record, currentIds, current.fields, readDerivedValue) : undefined;
      const operands = dynamic.map(rule => {
        const currentField = current.fields.get(rule.currentFieldId);
        return prepareOperand(plainValue(readDerivedValue(record, rule.currentFieldId), currentField), rule, currentField);
      });
      const key = exactKey === null || operands.includes(null) || directMatches && !directMatches.has(exactKey)
        ? null : JSON.stringify([exactKey, operands]);
      let result;
      if (source === 'match') {
        if (conditionCycles.size) throw conditionCycles.values().next().value;
        result = getResult(byMatch, key, () => key === null ? [] : (directMatches?.get(exactKey) ?? candidates)
          .filter(candidate => matchesDynamic(candidate, operands)));
      } else {
        const ids = readDerivedValue(record, linkFieldId) ?? noLinks;
        const cycle = ids.map(id => conditionCycles.get(id)).find(Boolean);
        if (cycle) throw cycle;
        if (!byRelation.has(ids)) byRelation.set(ids, new Map());
        result = getResult(byRelation.get(ids), key, () => {
          if (key === null) return [];
          return ids.filter(id => (!candidateIds || candidateIds.has(id)) && (!relationKeys || relationKeys.get(id) === exactKey))
            .map(id => target.byId.get(id)).filter(targetRecord => targetRecord && matchesDynamic(targetRecord, operands));
        });
      }
      record.values[field.id] = result.value;
      if (result.projectedValue !== undefined) {
        if (!lookupProjection.values.has(record)) lookupProjection.values.set(record, new Map());
        lookupProjection.values.get(record).set(field.id, result.projectedValue);
      }
    } catch (error) {
      reportDerivedError(record, field.id, 'lookup', error);
    }
  }
}

function formatRecordFieldText(field, record) {
  const value = record.values[field.id];
  return field.type === 'parentRecord' && value && value === record.parentId ? '未命名记录' : formatSmartValue(field, value);
}

export function createSmartRecordLinkTitleReader(field, targetRecords, linkTitle, maxLength = Infinity, propagateCycle = false) {
  const labels = new Map();
  return record => {
    const ids = record.values[field.id];
    if (!Array.isArray(ids)) return '';
    let text = '';
    for (const id of ids) {
      if (!labels.has(id)) {
        const linked = targetRecords?.get(id);
        const cycle = propagateCycle && relationCycle(linked, linkTitle?.id);
        if (cycle) throw cycle;
        labels.set(id, linked ? (linkTitle && formatRecordFieldText(linkTitle, linked).trim()) || '未命名记录'
          : field.recordLinkSettings?.sourceResourceId ? smartUnavailableRelationLabel : '未命名记录');
      }
      if (text) text += '、';
      text += labels.get(id).slice(0, maxLength + 1 - text.length);
      if (text.length > maxLength) break;
    }
    return text;
  };
}

function calculateRecords(document, table, { validateOnlyId, now = Date.now(), lookupSourceTransform, relationProjection, requestedFields } = {}) {
  return calculateTableRecords(document, table, { validateOnlyId, now, lookupSourceTransform, requestedFields,
    relationState: relationProjection ?? createRelationProjection() });
}

function createRelationProjection(input, normalized) {
  const originals = new Map(input?.tables.map(table => [table.id, table]));
  const aliases = new WeakMap(normalized?.tables.map(table => [table, originals.get(table.id)]));
  return { aliases, active: new WeakMap(), documents: new WeakMap() };
}

function projectRelationSource(document, relationField, ownerId, relationState, selectFields, { now, lookupSourceTransform } = {}) {
  const target = resolveSmartRelationTarget(document, relationField, ownerId);
  if (!target) return null;
  const sourceTables = target.document.tables;
  const requestedFields = new Set(selectFields(target.table));
  const key = JSON.stringify([target.table.id, [...requestedFields].sort()]);
  if (!relationState.documents.has(sourceTables)) relationState.documents.set(sourceTables, new Map());
  const contexts = relationState.documents.get(sourceTables);
  if (!contexts.has(key)) {
    const records = calculateRecords(target.document, target.table, { now, lookupSourceTransform, relationProjection: relationState, requestedFields });
    contexts.set(key, { table: target.table, records, byId: new Map(records.map(record => [record.id, record])),
      fields: new Map(target.table.fields.map(field => [field.id, field])) });
  }
  return contexts.get(key);
}

function relationProjectionOrder(tables, table, requestedFields) {
  const order = smartDerivedFieldOrder(tables, table.id);
  if (!requestedFields) return order;
  const requested = new Set([...requestedFields].map(id => `${table.id}/${id}`));
  for (let i = order.length - 1; i >= 0; i--) {
    const { table, field, refs } = order[i];
    if (requested.has(`${table.id}/${field.id}`)) for (const ref of refs) requested.add(ref);
  }
  return order.filter(({ table, field }) => requested.has(`${table.id}/${field.id}`));
}

function calculateTableRecords(document, table, { validateOnlyId, now, lookupSourceTransform, relationState, requestedFields }) {
  const { tables, workdayCalendar } = document;
  const contexts = new Map(), columns = new Map(), tablesById = new Map(tables.map(item => [item.id, item]));
  const { titles: tableTitles, tablesById: tableMetadata } = smartFormulaSheetMetadata(document);
  const formulaSources = new Map();
  const lookupProjection = lookupSourceTransform && { transform: lookupSourceTransform, values: new WeakMap() };
  const readToday = createSmartFormulaClock(now);
  let today, extractIdCard;
  const readShanghaiDay = () => today ??= Number.isFinite(new Date(now).getTime()) ? smartDateTimeInShanghai(now).slice(0, 10) : '';
  const evaluateConditional = createSmartFormulaConditionalEvaluator();
  const chargeArrayWork = createSmartFormulaArrayBudget();
  let workdayCounter;
  const countCalendarWorkdays = workdayCalendar && ((from, to) =>
    (workdayCounter ??= createSmartWorkdayCounter(workdayCalendar))(from, to));
  function readFormulaText(tableId, fieldId) {
    const key = `${tableId}/${fieldId}`;
    if (!formulaSources.has(key)) {
      const field = tablesById.get(tableId)?.fields.find(item => item.id === fieldId);
      formulaSources.set(key, field?.type === 'formula' && field.formula ? field.formula : undefined);
    }
    return formulaSources.get(key);
  }
  function externalContext(item, link, selectFields) {
    const scope = relationState.aliases.get(item.table) ?? item.table;
    if (!relationState.active.has(scope)) relationState.active.set(scope, new Set());
    const activeFields = relationState.active.get(scope);
    if (activeFields.has(item.field.id)) throw new SmartRelationCycleError();
    activeFields.add(item.field.id);
    try { return projectRelationSource(document, link, item.table.id, relationState, selectFields, { now, lookupSourceTransform }); }
    finally { activeFields.delete(item.field.id); }
  }
  function prepare(source) {
    if (contexts.has(source.id)) return contexts.get(source.id);
    const metadata = source.fields.filter(field => metadataTypes.has(field.type)).map(field => ({
      field, scope: field.trackedFieldIds === undefined ? null : new Set(field.trackedFieldIds),
    }));
    const numbering = source.fields.filter(field => field.type === 'numbering');
    const recordIds = source.fields.some(field => field.type === 'recordLink') ? new Set(source.records.map(record => record.id)) : undefined;
    const records = source.records.map(record => {
      const values = { ...record.values };
      const shouldValidate = source.id === table.id && (validateOnlyId === undefined || record.id === validateOnlyId);
      const issues = shouldValidate ? validateSmartRecord(source, values, {
        recordId: record.id, requireAll: true, recordIds, recordLinksToRetain: record.values, checkAddressSettings: false,
      }) : [];
      for (const { field, scope } of metadata) values[field.id] = smartRecordMetadataValue(record, field.type, scope);
      for (const field of numbering) {
        const ordinal = source.numbering[field.id].assignments[record.id];
        values[field.id] = formatSmartNumbering(field.numberingFormat, ordinal, record.createdAt);
      }
      return { ...record, values, issues };
    });
    const context = { records, byId: new Map(records.map(record => [record.id, record])), fields: new Map(source.fields.map(field => [field.id, field])) };
    contexts.set(source.id, context);
    return context;
  }
  function readColumn(tableId, fieldId) {
    const key = `${tableId}/${fieldId}`;
    if (!columns.has(key)) {
      try {
        const source = tablesById.get(tableId);
        const { fields, records } = prepare(source);
        const field = fields.get(fieldId);
        const valueType = field.type === 'idCardExtract' ? smartIdCardExtractValueType(field) : projectedValueType(field);
        const format = field.numberingFormat;
        let ordinals;
        if (field.type === 'numbering' && (format?.mode !== 'custom' || format.parts.length === 1 && format.parts[0].type === 'sequence')) {
          const { assignments } = source.numbering[fieldId];
          ordinals = records.map(record => assignments[record.id]);
        }
        columns.set(key, createSmartFormulaColumn(records.map(record => formulaValue(readDerivedValue(record, fieldId), field)), {
          rowAxis: records, date: conditionalDateTypes.has(valueType), numeric: conditionalNumberTypes.has(valueType), ordinals,
        }));
      } catch (error) { columns.set(key, error); }
    }
    const result = columns.get(key);
    if (result instanceof Error) throw result;
    return result;
  }
  const { records } = prepare(table);
  for (const item of relationProjectionOrder(tables, table, requestedFields)) {
    const { field, formula, rowRanges, target, primary, linkTitle, link } = item;
    const current = prepare(item.table), { records: source, byId, fields } = current;
    if (field.type === 'parentRecord') {
      for (const record of source) {
        const parent = byId.get(record.parentId);
        const title = parent && primary ? formatSmartValue(primary, parent.values[primary.id]).trim() : '';
        record.values[field.id] = parent ? title || parent.id : null;
      }
      continue;
    }
    if (field.type === 'tenure') {
      const tenureToday = readShanghaiDay();
      for (const record of source) record.values[field.id] = formatSmartTenure(record.values[field.tenureSettings.dateFieldId], tenureToday);
      continue;
    }
    if (field.type === 'dateInterval') {
      const { startFieldId, endFieldId } = field.dateIntervalSettings;
      for (const record of source) record.values[field.id] = smartDateIntervalDays(record.values[startFieldId], record.values[endFieldId]);
      continue;
    }
    if (field.type === 'duplicateMark') {
      applyDuplicateMarks(current, item.table, field);
      continue;
    }
    if (field.type === 'accumulation') {
      const totals = calculateSmartAccumulation(source, fields, item.table.numbering, field.accumulationSettings);
      for (const record of source) {
        const total = totals.get(record.id);
        if (total === undefined) reportDerivedError(record, field.id, 'accumulation', new SmartFormulaCalculationError('累加结果超出有限数值范围'));
        else record.values[field.id] = total;
      }
      continue;
    }
    if (field.type === 'idCardExtract') {
      extractIdCard ??= createSmartIdCardExtractor(now);
      const { sourceFieldId, part } = field.idCardExtractSettings;
      for (const record of source) record.values[field.id] = extractIdCard(record.values[sourceFieldId], part);
      continue;
    }
    if (field.transformSettings) {
      const { type, transformSettings } = field, { sourceFieldId } = transformSettings;
      if (type === 'averageScore') {
        const { sourceFieldIds, ignoreZero } = transformSettings;
        for (const record of source) record.values[field.id] = calculateSmartAverageScore(sourceFieldIds.map(id => record.values[id]), ignoreZero);
      } else if (type === 'periodGrowth') {
        const growth = projectSmartGrowthRates(source, transformSettings);
        for (const record of source) record.values[field.id] = growth.get(record.id);
      } else if (type === 'progressTracking') {
        const { expectedDateFieldId, actualDateFieldId } = transformSettings;
        for (const record of source) record.values[field.id] = evaluateSmartProgressTracking(record.values[expectedDateFieldId], record.values[actualDateFieldId]);
      } else if (type === 'fieldComparison') {
        const { comparisonFieldId } = transformSettings;
        const left = fields.get(sourceFieldId), right = fields.get(comparisonFieldId);
        for (const record of source) {
          const equal = smartFieldValuesEqual(left, record.values[sourceFieldId], right, record.values[comparisonFieldId], item.table.id);
          record.values[field.id] = equal ? '相同' : '不同';
        }
      } else if (type === 'textReplace') {
        const sourceField = fields.get(sourceFieldId);
        let external;
        try {
          if (link) external = externalContext(item, link, target => [smartRecordLinkTitleField(target)?.id].filter(Boolean));
        } catch (error) {
          if (!(error instanceof SmartRelationCycleError)) throw error;
          for (const record of source) reportDerivedError(record, field.id, 'relationCycle', error);
          continue;
        }
        const read = sourceField.type === 'recordLink'
          ? createSmartRecordLinkTitleReader(sourceField, external?.byId ?? (linkTitle ? prepare(target).byId : undefined),
            external ? smartRecordLinkTitleField(external.table) : linkTitle, Infinity, true)
          : record => formatRecordFieldText(sourceField, record);
        for (const record of source) {
          try {
            const cycle = relationCycle(record, sourceFieldId);
            if (cycle) throw cycle;
            record.values[field.id] = evaluateSmartTransform(type, transformSettings, read(record));
          } catch (error) {
            if (!(error instanceof SmartRelationCycleError)) throw error;
            reportDerivedError(record, field.id, 'relationCycle', error);
          }
        }
      } else {
        const day = type === 'countdown' ? readShanghaiDay() : undefined;
        for (const record of source) record.values[field.id] = evaluateSmartTransform(type, transformSettings, record.values[sourceFieldId], day);
      }
      continue;
    }
    if (field.type === 'invoiceRecognition' || field.type === 'ocrRecognition') {
      const { autoUpdate, sourceFieldId } = field.invoiceRecognitionSettings ?? field.ocrRecognitionSettings;
      if (autoUpdate) for (const record of source) {
        const snapshot = record.values[field.id];
        if (snapshot && snapshot.sourceSignature !== invoiceAttachmentSignature(record.values[sourceFieldId])) record.values[field.id] = null;
      }
      continue;
    }
    if (field.type === 'invoiceResult' || field.type === 'ocrResult') {
      const { recognitionFieldId, part } = field.invoiceOutputSettings ?? field.ocrOutputSettings;
      const readOutput = field.type === 'ocrResult' ? smartOcrOutputValue : smartInvoiceOutputValue;
      for (const record of source) record.values[field.id] = readOutput(record.values[recognitionFieldId], part);
      continue;
    }
    if (field.type === 'documentExtraction') {
      const settings = field.documentExtractionSettings, signature = smartExtractionSettingsSignature(settings);
      for (const record of source) {
        const result = record.values[field.id];
        if (result && (result.settingsSignature !== signature || settings.autoUpdate
          && result.sourceSignature !== smartExtractionSourceSignature(record.values[settings.sourceFieldId]))) record.values[field.id] = null;
      }
      continue;
    }
    if (field.type === 'documentExtractionResult') {
      const { extractionFieldId, outputId } = field.documentExtractionOutputSettings;
      for (const record of source) {
        const correction = record.values[field.id];
        record.values[field.id] = correction ? correction.manualValue : smartExtractionOutputValue(record.values[extractionFieldId], outputId);
      }
      continue;
    }
    if (field.type === 'personInfoResult') {
      const sourceField = fields.get(field.personInfoOutputSettings.sourceFieldId);
      for (const record of source) record.values[field.id] = projectedSmartPersonInfo(tables, field, sourceField, record);
      continue;
    }
    if (field.type === 'recordLink') {
      const { sourceResourceId, tableId, viewId, rules } = field.recordLinkSettings;
      try {
        const targetContext = sourceResourceId ? externalContext(item, field, table => [
          ...rules.map(rule => rule.targetFieldId),
          ...smartRelationViewFieldIds(table.views.find(view => view.id === viewId)),
        ]) : prepare(tablesById.get(tableId));
        const targetTable = sourceResourceId ? targetContext?.table : tablesById.get(tableId);
        applyAutomaticMatches(current, scopedAutomaticTarget(targetContext, targetTable, viewId, now), field);
      } catch (error) {
        if (error instanceof SmartRelationCycleError) {
          for (const record of source) reportDerivedError(record, field.id, 'relationCycle', error);
        } else if (error instanceof SmartAutomaticLinkLimitError) {
          for (const record of source) reportDerivedError(record, field.id, 'relationMatch', error);
        } else throw error;
      }
      continue;
    }
    if (isSmartLookupField(field)) {
      if (!link) applyLookup(current, prepare(target), field, lookupProjection);
      else {
        const { targetFieldId, rules = [] } = field.lookupSettings;
        try {
          const external = externalContext(item, link, () => [targetFieldId, ...rules.map(rule => rule.targetFieldId)]);
          if (external?.fields.has(targetFieldId) && rules.every(rule => external.fields.has(rule.targetFieldId))) {
            applyLookup(current, external, field, lookupProjection);
          }
        } catch (error) {
          if (!(error instanceof SmartRelationCycleError)) throw error;
          for (const record of source) reportDerivedError(record, field.id, 'lookup', error);
        }
      }
      continue;
    }
    const readFormulaSource = (tableId, fieldId) => readFormulaText(tableId ?? item.table.id, fieldId);
    const readFormulaTable = tableId => tableMetadata.get(tableId ?? item.table.id);
    const isDateOrTimeReference = id => {
      const type = fields.get(id)?.type;
      return type === 'time' || conditionalDateTypes.has(type);
    };
    for (const record of source) {
      try {
        record.values[field.id] = evaluateSmartFormula(formula, id => formulaValue(readDerivedValue(record, id), fields.get(id)),
          (tableId, fieldId) => readColumn(tableId ?? item.table.id, fieldId), evaluateConditional, chargeArrayWork, readToday,
          range => createSmartFormulaColumn(rowRanges.get(range).map(item => formulaValue(readDerivedValue(record, item.id), item)), { rowAxis: record }),
          isDateOrTimeReference, readFormulaSource, readFormulaTable, countCalendarWorkdays, tableTitles);
      } catch (error) {
        reportDerivedError(record, field.id, 'formula', error);
      }
    }
  }
  if (!lookupProjection) return records;
  // Calculations use original values. Apply the optional text projection only to the returned records.
  return records.map(record => {
    const projected = lookupProjection.values.get(record);
    return projected ? { ...record, values: { ...record.values, ...Object.fromEntries(projected) } } : record;
  });
}

export function projectSmartRecordDraft(document, tableId, values, context) {
  const now = context?.now ?? new Date(Date.now()).toISOString();
  const draft = copySmartRelationSources(document,
    applySmartDocumentOperations(document, [{ type: 'record:add', tableId, record: { values } }], { ...context, now }));
  copySmartPersonInfo(document, draft);
  const table = draft.tables.find(item => item.id === tableId);
  const draftId = table.records.at(-1).id;
  return { document: draft, table, record: calculateRecords(draft, table, { validateOnlyId: draftId, now }).at(-1) };
}

export function projectSmartRecords(document, table, now, { lookupSourceTransform, validateRows = true } = {}) {
  return calculateRecords(document, table, { now, lookupSourceTransform, validateOnlyId: validateRows ? undefined : null });
}

/** Match a transient form answer against the approved subset of each saved source table. */
export function projectSmartFormRelations(document, owner, groups, values, now) {
  const requested = new Map(), projected = new Map(), results = new Map();
  for (const outputs of groups.values()) {
    const { target } = outputs[0];
    if (!requested.has(target)) requested.set(target, new Set());
    for (const { sourceIds } of outputs) for (const id of sourceIds) requested.get(target).add(id);
  }
  const ownerFields = new Map(owner.fields.map(field => [field.id, field]));
  const limit = new Error('表单关联预览匹配范围过大');
  let remaining = SMART_DOCUMENT_LIMITS.bytes * 2;
  const budgetedRead = (record, id) => {
    const value = record.values[id];
    const size = item => typeof item === 'string' ? item.length + 1 : 1;
    remaining -= Array.isArray(value) ? value.reduce((sum, item) => sum + size(item), 1) : size(value);
    if (remaining < 0) throw limit;
    return value;
  };
  try {
    for (const [id, outputs] of groups) {
      const { target, relation } = outputs[0];
      if (!projected.has(target)) {
        const records = calculateRecords(document, target, { now, requestedFields:requested.get(target), validateOnlyId:null });
        projected.set(target, { records, fields:new Map(target.fields.map(field => [field.id, field])),
          byId:new Map(records.map(record => [record.id, record])), views:new Map() });
      }
      const source = projected.get(target), viewId = relation.recordLinkSettings.viewId;
      if (!source.views.has(viewId)) source.views.set(viewId, scopedAutomaticTarget(source, target, viewId, now));
      const record = { values:{ ...values }, issues:[] };
      const current = { records:[record], fields:ownerFields };
      applyAutomaticMatches(current, source.views.get(viewId), relation, budgetedRead);
      const matches = record.values[relation.id];
      if (!matches?.length) continue;
      for (const { field } of outputs) if (isSmartLookupField(field)) applyLookup(current, source, field);
      results.set(id, { values:record.values, matches:matches.map(recordId => source.byId.get(recordId)) });
    }
  } catch (error) { if (error === limit) return null; throw error; }
  return results;
}

function soleSourceGridOptions(table) {
  const grids = table.views.filter(view => view.type === 'grid');
  return grids.length === 1 ? grids[0].options : undefined;
}

export function projectSmartUnscopedLinkCandidates(document, table, now) {
  const records = projectSmartRecords(document, table, now);
  const options = table.views.find(view => view.type === 'grid')?.options;
  if (!options) return records;
  const fields = new Map(table.fields.map(field => [field.id, field]));
  orderSmartViewRecords(records, fields, {
    ...options, autoSort: options.filters?.length ? false : options.autoSort,
  });
  return records;
}

export function projectSmartLinkedRecords(document, { tableId, recordId, fieldId, draftIds }) {
  const owner = document.tables.find(table => table.id === tableId);
  const field = owner?.fields.find(field => field.id === fieldId && field.type === 'recordLink');
  if (!field) return undefined;
  const scope = resolveSmartRelationTarget(document, field, tableId);
  const automatic = isAutomaticRecordLink(field);
  const useDraft = !automatic && Array.isArray(draftIds);
  const record = owner.records.find(record => record.id === recordId);
  if (!scope || (!record && !useDraft)) return undefined;
  const { document: targetDocument, table: target, resourceId } = scope;
  const result = { owner, target, field, records: [], ...(resourceId ? { resourceId, targetDocument } : {}) };

  const now = Date.now();
  const projectedOwner = automatic ? projectSmartRecords(document, owner, now) : undefined;
  const sourceRecord = projectedOwner ? projectedOwner.find(record => record.id === recordId) : record;
  const ids = useDraft ? draftIds : sourceRecord.values[fieldId];
  if (!ids?.length) return result;

  const projectedTarget = (targetDocument === document && target === owner && projectedOwner) || projectSmartRecords(targetDocument, target, now);
  if (!automatic && !useDraft && !resourceId && !field.recordLinkSettings?.reciprocalFieldId) {
    const linked = new Set(ids);
    const records = projectedTarget.filter(record => linked.has(record.id));
    orderSmartRecordIds(records, soleSourceGridOptions(target)?.recordOrder);
    return { ...result, records };
  }
  const byId = new Map(projectedTarget.map(record => [record.id, record]));
  const records = ids.map(id => byId.get(id)).filter(Boolean);
  return { ...result, records };
}

function matchesRecordLinkRule(left, right, operator, leftField, rightField) {
  if (operator === 'empty') return blank(left);
  if (operator === 'notEmpty') return !blank(left);
  if (operator === 'in') return right.has(blank(left) ? '' : left);
  if (blank(left) || blank(right)) return false;
  if (operator === 'eq' || operator === 'ne') {
    const equal = rightField
      ? JSON.stringify(associationValue(left, leftField)) === JSON.stringify(associationValue(right, rightField))
      : [].concat(left).some(item => equals(item, right));
    return operator === 'eq' ? equal : !equal;
  }
  if (isTextLookupOperator(operator)) {
    if (typeof right !== 'string') return false;
    const items = [].concat(left).filter(item => typeof item === 'string');
    const expected = text(right);
    const matches = item => matchesLookupComparison(text(item), expected, operator);
    return operator === 'notContains' ? items.length > 0 && items.every(matches) : items.some(matches);
  }
  return matchesLookupComparison(left, right, operator);
}

export function projectSmartRecordLinkFilter(document, tableId, field, { recordId, recordIds, draftValues, context, sourceScope } = {}) {
  const scope = sourceScope ?? resolveSmartRelationTarget(document, field, tableId);
  const current = document.tables.find(table => table.id === tableId);
  if (!scope || !current) throw Error('关联来源已改变，请重新打开选择器');
  const { table: source, document: targetDocument, resourceId } = scope;
  const now = context?.now ?? new Date(Date.now()).toISOString();
  const records = projectSmartRecords(targetDocument, source, now);
  const { mode, rules } = field.recordLinkSettings.filter;
  let owners = [undefined];
  if (rules.some(rule => rule.currentFieldId)) {
    if (draftValues !== undefined) owners = [projectSmartRecordDraft(document, tableId, draftValues, { ...context, now }).record];
    else {
      const currentRecords = targetDocument === document && source === current ? records : projectSmartRecords(document, current, now);
      if (recordIds === undefined) owners = [currentRecords.find(record => record.id === recordId)];
      else {
        const byId = new Map(currentRecords.map(record => [record.id, record]));
        owners = recordIds.map(id => byId.get(id));
      }
    }
  }
  const fields = rules.map(rule => ({
    rule,
    leftField: source.fields.find(field => field.id === rule.targetFieldId),
    rightField: rule.currentFieldId ? current.fields.find(field => field.id === rule.currentFieldId) : undefined,
    specifiedValues: rule.operator === 'in' ? new Set(rule.value) : undefined,
  }));
  const matchedOperands = new Set();
  let matches = records;
  for (const owner of owners) {
    const operands = fields.map(({ rule, rightField }) => rightField ? plainValue(owner?.values?.[rightField.id], rightField) : rule.value);
    const key = JSON.stringify(operands);
    if (matchedOperands.has(key)) continue;
    matchedOperands.add(key);
    const conditions = fields.map(({ rule, leftField, rightField, specifiedValues }, index) => {
      if (!leftField || rule.currentFieldId && !rightField) return () => false;
      const operand = specifiedValues ?? operands[index];
      return record => matchesRecordLinkRule(plainValue(record.values[leftField.id], leftField), operand, rule.operator ?? 'eq', leftField, rightField);
    });
    matches = matches.filter(record => mode === 'any' ? conditions.some(test => test(record)) : conditions.every(test => test(record)));
    if (!matches.length) break;
  }
  return { source, records, matchingIds: new Set(matches.map(record => record.id)), ...(resourceId ? { resourceId, targetDocument } : {}) };
}

const gridGroupMembershipLimit = 20000;
const gridGroupTextUnit = 64;

function gridGroupTextCost(value) {
  if (typeof value === 'string') return value.length / gridGroupTextUnit;
  return value && typeof value === 'object' ? JSON.stringify(value).length / gridGroupTextUnit : 0;
}

function exceedsGridGroupExpansion(records, multiSelectRules, rules, visibleFields) {
  // Charge repeated memberships, group paths and cell content before creating the group tree.
  let additionalMemberships = 0, additionalDisplayCost = 0;
  const splitFieldIds = [...multiSelectRules];
  const choiceControls = visibleFields.reduce((count, field) => count +
    (field.options?.length <= SMART_DOCUMENT_LIMITS.options ? field.options.length + gridGroupTextCost(field.options) : 0), 0);
  for (const record of records) {
    if (!splitFieldIds.some(id => record.values[id]?.length > 1)) continue;
    let placements = 1, prefixTextCost = 0;
    for (const rule of rules) {
      const value = record.values[rule.fieldId], split = multiSelectRules.has(rule.fieldId);
      if (split) placements *= value?.length || 1;
      const labelCost = split ? (value ?? []).reduce((max, option) => Math.max(max, gridGroupTextCost(option)), 0) : gridGroupTextCost(value);
      prefixTextCost += (rule.fieldId.length + 8) / gridGroupTextUnit + labelCost;
      const extra = placements - 1;
      additionalMemberships += extra;
      additionalDisplayCost += extra * (1 + prefixTextCost);
      if (additionalMemberships > gridGroupMembershipLimit || additionalDisplayCost > SMART_DOCUMENT_LIMITS.values) return true;
    }
    const displayedValues = visibleFields.reduce((count, field) => {
      const value = record.values[field.id];
      return count + (Array.isArray(value) ? value.length : 0) + gridGroupTextCost(value);
    }, visibleFields.length + choiceControls + 1);
    additionalDisplayCost += (placements - 1) * displayedValues;
    if (additionalDisplayCost > SMART_DOCUMENT_LIMITS.values) return true;
  }
  return false;
}

function makeGroups(records, rules, fields, splitChoiceGroups, relationLabels, resolvePageLabel, level = 0, path = '') {
  if (level >= rules.length) return [];
  const rule = rules[level], field = fields.get(rule.fieldId), buckets = new Map();
  const split = splitChoiceGroups && field.type === 'multiSelect';
  for (const record of records) {
    const value = record.values[field.id];
    const memberships = split ? value?.length ? value : [null] : [value];
    for (const member of memberships) {
      let key = plainValue(member, field.type === 'ocrRecognition' ? field : undefined);
      if (field.type === 'contact' && Array.isArray(member)) key = member.map(person => person.id);
      if (isSmartPersonMetadataField(field) && member?.id) key = ['person', member.id];
      const local = JSON.stringify(key ?? null);
      if (!buckets.has(local)) buckets.set(local, { value: member, records: [] });
      buckets.get(local).records.push(record);
    }
  }
  return [...buckets.entries()].sort((a, b) => directional(sortValue(a[1].value, field, resolvePageLabel), sortValue(b[1].value, field, resolvePageLabel), rule.direction)).map(([local, bucket]) => {
    const key = `${path}/${field.id}:${field.recordLinkSettings?.sourceResourceId ? sha256Bytes(groupKeyEncoder.encode(local)) : local}`;
    const label = blank(bucket.value) ? '未分组' : relationLabels?.(field, bucket.records[0]) ?? formatSmartValue(field, bucket.value, resolvePageLabel);
    return { key, label, fieldId: field.id, value: bucket.value, records: bucket.records, children: makeGroups(bucket.records, rules, fields, splitChoiceGroups, relationLabels, resolvePageLabel, level + 1, key), count: bucket.records.length };
  });
}
function contactKanbanGroups(records, field, direction) {
  const buckets = new Map();
  const unassigned = { value: null, label: '未分组', records: [] };
  for (const record of records) {
    const people = record.values[field.id];
    if (!people?.length) unassigned.records.push(record);
    for (const person of people ?? []) {
      let bucket = buckets.get(person.id);
      if (!bucket) {
        bucket = { value: person.id, label: person.id, records: [] };
        buckets.set(person.id, bucket);
      }
      if (bucket.label === person.id && person.name) bucket.label = person.name;
      bucket.records.push(record);
    }
  }
  const groups = [...buckets.values()].sort((left, right) => directional(left.label, right.label, direction)
    || (left.value < right.value ? -1 : 1));
  return [...groups, unassigned].map(group => ({ ...group, key: JSON.stringify([field.id, group.value]),
    fieldId: field.id, children: [], count: group.records.length }));
}
function summarize(fields, records) {
  return Object.fromEntries(fields.map(field => {
    const filled = records.map(record => record.values[field.id]).filter(value => !blank(value)), numbers = filled.filter(value => typeof value === 'number' && Number.isFinite(value)), sum = numbers.reduce((result, value) => result + value, 0);
    return [field.id, { count: records.length, filled: filled.length, sum: Number.isFinite(sum) ? sum : null, average: numbers.length && Number.isFinite(sum) ? sum / numbers.length : null, min: numbers.length ? Math.min(...numbers) : null, max: numbers.length ? Math.max(...numbers) : null }];
  }));
}
export function matchesSmartContactViewer(value, operator, viewerContactId) {
  if (!viewerContactId) return false;
  const listed = Array.isArray(value) && value.some(person => person?.id === viewerContactId);
  return operator === 'ne' || operator === 'notIn' ? !listed : listed;
}

function smartViewRecordFilter(configuration, fieldsById, { now, viewerContactId }) {
  const filters = configuration.filters ?? [];
  const dateMatchers = new Map();
  for (const condition of filters) {
    if (condition.operator === 'dateValues') dateMatchers.set(condition, createSmartDateValueMatcher(condition.value));
    else if (isSmartRelativeDateOperand(condition.value)) {
      dateMatchers.set(condition, createSmartRelativeDateMatcher(condition.value.relativeDate, condition.operator, now));
    } else if (fieldsById.get(condition.fieldId)?.type === 'date'
      && ['eq', 'gt', 'gte', 'lt', 'lte'].includes(condition.operator) && isSmartDocumentDate(condition.value)) {
      dateMatchers.set(condition, value => matchesSmartCondition(smartDateParts(value)?.day, condition));
    }
  }
  const matches = (record, condition) => {
    const value = record.values[condition.fieldId];
    const dateMatch = dateMatchers.get(condition);
    if (dateMatch) return dateMatch(value);
    return isSmartContactViewerOperand(condition.value) ? matchesSmartContactViewer(value, condition.operator, viewerContactId)
      : matchesSmartViewCondition(value, condition, fieldsById.get(condition.fieldId));
  };
  return record => !filters.length || (configuration.filterMode === 'or'
    ? filters.some(condition => matches(record, condition)) : filters.every(condition => matches(record, condition)));
}

function orderSmartRecordIds(records, ids) {
  if (!ids?.length) return;
  const rank = new Map(ids.map((id, index) => [id, index]));
  records.sort((left, right) => (rank.get(left.id) ?? rank.size) - (rank.get(right.id) ?? rank.size));
}

function orderSmartViewRecords(records, fieldsById, configuration, resolvePageLabel) {
  orderSmartRecordIds(records, configuration.recordOrder);
  const sorts = configuration.autoSort === false ? [] : configuration.sorts ?? [];
  if (sorts.length) records.sort(smartRecordComparator(fieldsById, sorts, resolvePageLabel));
}

export function projectSmartTable(input, { tableId, viewId, search = '', options = {}, now = Date.now(), viewerContactId, pageLinks, resolvePageLabel } = {}) {
  const document = copySmartRelationSources(input, normalizeSmartDocument(input));
  copySmartPersonInfo(input, document);
  const table = document.tables.find(table => table.id === (tableId ?? document.activeTableId));
  if (!table) throw new Error('数据表不存在');
  const storedView = viewId === undefined ? table.views[0] : table.views.find(view => view.id === viewId); if (!storedView) throw new Error('视图不存在');
  const viewOptions = { ...storedView.options, ...options };
  const orderedIds = viewOptions.recordOrder || viewOptions.flowPositions || viewOptions.flowEmbeds ? new Set(table.records.map(record => record.id)) : undefined;
  const configuration = normalizeSmartViewOptions(viewOptions, table.fields, 'view.options', orderedIds), view = { ...storedView, options: configuration };
  const order = configuration.fieldOrder ?? [], hidden = new Set(configuration.hiddenFieldIds ?? []);
  const orderedFields = [...table.fields].sort((a, b) => { const ai = order.indexOf(a.id), bi = order.indexOf(b.id); return (ai < 0 ? Infinity : ai) - (bi < 0 ? Infinity : bi); });
  const fields = orderedFields.filter(field => !hidden.has(field.id));
  const freezeBoundary = view.type === 'grid' ? orderedFields.findIndex(field => field.id === configuration.freezeThroughFieldId) : -1;
  const frozenFieldIds = orderedFields.slice(0, freezeBoundary + 1).filter(field => !hidden.has(field.id)).map(field => field.id);
  const query = typeof search === 'string' ? search.trim().slice(0, 32767).toLocaleLowerCase('zh-CN') : '';
  const pageLabel = typeof resolvePageLabel === 'function' ? resolvePageLabel
    : Array.isArray(pageLinks) ? id => pageLinks.find(page => page?.id === id)?.title
    : pageLinks && typeof pageLinks === 'object' ? id => pageLinks[id] : undefined;
  const byId = new Map(table.fields.map(field => [field.id, field]));
  const matches = smartViewRecordFilter(configuration, byId, { now, viewerContactId });
  const relationState = createRelationProjection(input, document);
  const relationReaders = new Map();
  function relationLabels(field, record) {
    if (field.type !== 'recordLink') return undefined;
    if (!record.values[field.id]?.length) return '';
    if (!relationReaders.has(field.id)) {
      const target = projectRelationSource(document, field, table.id, relationState,
        source => [smartRecordLinkTitleField(source)?.id].filter(Boolean), { now });
      relationReaders.set(field.id, createSmartRecordLinkTitleReader(field, target?.byId, smartRecordLinkTitleField(target?.table)));
    }
    return relationReaders.get(field.id)(record);
  }
  const records = calculateRecords(document, table, { now, relationProjection: relationState }).filter(record => {
    if (query && !table.fields.some(field => {
      const value = record.values[field.id];
      return text(relationLabels(field, record) ?? formatSmartValue(field, value, pageLabel)).includes(query)
        || (field.type === 'cascade' && text(plainValue(value, field)).includes(query))
        || (field.type === 'url' && !blank(value) && (text(smartHyperlinkAddress(value)).includes(query) || text(field.urlButtonText).includes(query)))
        || ((field.type === 'date' || hasSmartDisplayFormat(field) || lookupDisplaySources.has(field)) && text(value).includes(query));
    })) return false;
    return matches(record);
  });
  orderSmartViewRecords(records, byId, configuration, pageLabel);
  const groupRules = configuration.groups?.length ? configuration.groups : view.type === 'kanban' && configuration.groupFieldId ? [{ fieldId: configuration.groupFieldId, direction: 'asc' }] : [];
  const kanbanField = view.type === 'kanban' ? smartKanbanGroupField(table.fields, configuration.groupFieldId) : undefined;
  const gridMultiSelectRules = new Set(view.type === 'grid' ? groupRules.filter(rule => byId.get(rule.fieldId).type === 'multiSelect').map(rule => rule.fieldId) : []);
  const groupingLimited = gridMultiSelectRules.size > 0 && exceedsGridGroupExpansion(records, gridMultiSelectRules, groupRules, fields);
  const groups = groupingLimited ? [] : kanbanField?.type === 'contact'
    ? contactKanbanGroups(records, kanbanField, groupRules.find(rule => rule.fieldId === kanbanField.id)?.direction)
    : makeGroups(records, groupRules, byId, gridMultiSelectRules.size > 0, relationLabels, pageLabel);
  const summary = summarize(table.fields, records);
  return { table, view, fields, records, groups, groupingLimited, frozenFieldIds, pageLinks, resolvePageLabel: pageLabel, totalCount: table.records.length, filteredCount: records.length, summary };
}
