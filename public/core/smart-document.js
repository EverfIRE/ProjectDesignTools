import { normalizeWorkbook, parseCellAddress, cellAddress } from './spreadsheet.js';
import { createFormulaEngine, getSpreadsheetPreviewResults } from './spreadsheet-formula.js';
import { readSmartTable } from './smart-table.js';
import {normalizePageLinks, parsePageLinks} from './smart-document-page-link.js';
import { invalidateSmartFormulaField, invalidateSmartFormulaTable, parseSmartFormula, rewriteSmartFormulaReferences, smartFormulaRowRangeFields, SMART_FORMULA_SOURCE_LENGTH, SMART_FORMULA_STORAGE_LENGTH } from './smart-document-formula.js';
import { isSmartDocumentDate, smartDateParts, smartDateTimeInShanghai, isSmartRelativeDateOperand,
  SMART_RELATIVE_DATE_LABELS, supportsSmartRelativeDateFilter, supportsSmartDateRangeFilter,
  SMART_DATE_VALUE_PREFIX_PATTERN, isSmartDateValuePrefix, supportsSmartDateValueFilter } from './smart-document-temporal.js';
import { normalizeSmartSignature, SMART_SIGNATURE_SCHEMA } from './smart-document-signature.js';
import { assertSmartAddressSettings, normalizeSmartAddress, normalizeSmartAddressSettings, sameSmartAddressValue, smartAddressPresetDefault, smartAddressText, validateSmartAddressWrites, SMART_ADDRESS_SCHEMA, SMART_ADDRESS_SETTINGS_SCHEMA } from './smart-document-address.js';
import { assertSmartParentChange, includeSmartChildRecords, smartParentTitleField, survivingSmartParentId } from './smart-document-parent-record.js';
import { normalizeSmartFormulaResultFormat, SMART_FORMULA_RESULT_FORMAT_SCHEMA } from './smart-document-formula-format.js';
import { SMART_WORKDAY_EXCEPTION_LIMIT } from './smart-document-workdays.js';
import { SMART_LOOKUP_AGGREGATIONS, SMART_LOOKUP_OPERATORS, SMART_RECORD_LINK_FILTER_OPERATORS, SMART_STATISTIC_OPERATORS,
  SMART_STATISTIC_RULE_LIMIT, canContainLookupText, isLookupBlankOperator, isNumericLookupOperator, isNumericLookupSource, supportsStatisticDateComparison,
  isSmartLookupField, isTextLookupOperator, normalizeLookupLiteral, recordLinkLiteralField, supportsLookupSpecifiedValues } from './smart-document-lookup.js';
import { planReciprocalLinkChanges, validateReciprocalLink } from './smart-document-bidirectional-link.js';
import { isSmartRichText, isSmartRichTextEmpty, normalizeSmartRichText, plainSmartRichText, SMART_RICH_TEXT_SCHEMA,
  normalizeSmartPrintTextLayout, smartPrintTextNodes, createSmartPrintTextLayoutSchema } from './smart-document-rich-text.js';
import { normalizeSmartHyperlink, normalizeSmartHyperlinkButtonText, smartHyperlinkAddress, SMART_HYPERLINK_SCHEMA, SMART_HYPERLINK_BUTTON_MAX } from './smart-document-hyperlink.js';
import { normalizeSmartAttachments, normalizeSmartAttachmentSettings, SMART_ATTACHMENT_LIST_SCHEMA, SMART_ATTACHMENT_SETTINGS_SCHEMA } from './smart-document-attachment.js';
import { assertSmartCascadeChange, normalizeSmartCascadeSettings, normalizeSmartCascadeValue, smartCascadeText, SMART_CASCADE_SETTINGS_SCHEMA, SMART_CASCADE_VALUE_SCHEMA } from './smart-document-cascade.js';
import { canUseSmartAirScriptField, canUseSmartButtonLinkField, canUseSmartWpsMessageField, createSmartButtonSettingsSchema, normalizeSmartButtonSettings, resolveSmartButtonSteps, smartAirScriptSteps, smartButtonFlowSteps, smartButtonFieldUpdates, smartButtonLinkFieldIds, smartButtonTargetTableId, smartWpsMessageFieldIds, validateSmartButtonAction } from './smart-document-button.js';
import { canStyleSmartButtonField, normalizeSmartButtonStyles, normalizeSmartCellStyle, SMART_CELL_STYLE_SCHEMA } from './smart-document-button.js';
import { normalizeSmartAutomationSettings, validateSmartAutomationTargets, createSmartAutomationSettingsSchema } from './smart-document-automation.js';
import { normalizeSmartIdCard } from './smart-document-id-card.js';
import { normalizeSmartNumericBounds, normalizeSmartNumericRange, parseSmartNumericRangeBound, SMART_NUMERIC_RANGE_SCHEMA,
  supportsSmartNumericViewRange } from './smart-document-numeric-range.js';
import { normalizeSmartProgressRange, parseSmartProgressValue, SMART_PROGRESS_DEFAULT_RANGE, SMART_PROGRESS_RANGE_SCHEMA } from './smart-document-progress.js';
import { isSmartDepartmentContactSource, normalizeSmartDepartments, normalizeSmartDepartmentSettings, SMART_DEPARTMENT_SETTINGS_SCHEMA, SMART_DEPARTMENT_VALUE_SCHEMA } from './smart-document-department.js';
import { isSmartPersonInfoSource, normalizeSmartPersonInfoSettings, normalizeSmartPersonInfoOutputSettings,
  SMART_PERSON_INFO_PARTS, SMART_PERSON_INFO_SETTINGS_SCHEMA, SMART_PERSON_INFO_OUTPUT_SETTINGS_SCHEMA } from './smart-document-person-info.js';
import { normalizeSmartTemporalRange, SMART_DATE_BOUNDARY_SCHEMA, SMART_DATE_RANGE_SCHEMA, SMART_TIME_RANGE_SCHEMA } from './smart-document-temporal-range.js';
import { smartFieldRangeIssue, validateSmartRangeWrites } from './smart-document-field-range.js';
import { assertChoiceReferenceWrite, createChoiceReferenceResolver, supportsChoiceReference, validateChoiceReferenceTargets } from './smart-document-choice-reference.js';
import { isSmartDuplicateMarkIndex, isSmartDuplicateMarkSource, SMART_DUPLICATE_MARK_MODES } from './smart-document-duplicate-mark.js';
import { isSmartAccumulationValue, isSmartAccumulationIndex, isSmartAccumulationGroup } from './smart-document-accumulation.js';
import { SMART_ID_CARD_EXTRACT_PARTS } from './smart-document-id-card-extract.js';
import { SMART_TRANSFORM_TITLES, SMART_TRANSFORM_MODES, SMART_TRANSFORM_TEXT_LIMIT, SMART_AVERAGE_SOURCE_LIMIT,
  isSmartTransformSource, normalizeSmartTransformSettings, smartTransformSourceEntries } from './smart-document-transform.js';
import { SMART_INVOICE_SETTINGS_SCHEMA, SMART_INVOICE_OUTPUT_SETTINGS_SCHEMA, SMART_INVOICE_SNAPSHOT_SCHEMA,
  normalizeSmartInvoiceSettings, normalizeSmartInvoiceOutputSettings, normalizeSmartInvoiceSnapshot } from './smart-document-invoice.js';
import { SMART_OCR_SETTINGS_SCHEMA, SMART_OCR_OUTPUT_SETTINGS_SCHEMA, SMART_OCR_SNAPSHOT_SCHEMA,
  normalizeSmartOcrSettings, normalizeSmartOcrOutputSettings, normalizeSmartOcrSnapshot, smartOcrOutputType } from './smart-document-ocr.js';
import { SMART_EXTRACTION_SETTINGS_SCHEMA, SMART_EXTRACTION_OUTPUT_SETTINGS_SCHEMA, SMART_EXTRACTION_SNAPSHOT_SCHEMA, SMART_EXTRACTION_CORRECTION_SCHEMA,
  isSmartExtractionSource, normalizeSmartExtractionSettings, normalizeSmartExtractionOutputSettings, normalizeSmartExtractionSnapshot,
  smartExtractionOutputType, smartExtractionSettingsSignature,
  supportsSmartExtractionCorrection, normalizeSmartExtractionCorrection } from './smart-document-extraction.js';
import { normalizeSmartWpsRelationSource, smartWpsRelationSourceId, SMART_WPS_RELATION_SOURCE_ID_PATTERN,
  SMART_WPS_RELATION_SOURCE_SCHEMA } from './smart-document-wps-source.js';
export { SMART_LOOKUP_AGGREGATIONS, isSmartDocumentDate, smartDateParts, smartDateTimeInShanghai };

/** Independent, JSON-only records. No cell addresses or workbook dependencies persist. */
export const SMART_DOCUMENT_LIMITS = Object.freeze({ tables: 24, fields: 100, records: 5000, views: 80, options: 100, choiceOptions: 1000, conditions: 100, operations: 1000, values: 100000, bytes: 8388608, text: 32767, title: 256, formula: SMART_FORMULA_SOURCE_LENGTH });
const maxDocumentNodes = 500000;
export const SMART_PRINT_TEMPLATE_LIMITS = Object.freeze({
  templates: 32, margin: 50.8, columns: 20, rows: 50,
  minColumnWidth: 12, maxColumnWidth: 1000, minRowHeight: 16, maxRowHeight: 1000,
  minFontSize: 8, maxFontSize: 72, cellText: SMART_DOCUMENT_LIMITS.text,
});
export const SMART_PRINT_CELL_FONT_FAMILIES = Object.freeze(['sans-serif', 'serif', 'monospace', 'Microsoft YaHei', 'SimSun', 'Arial']);
export const SMART_PRINT_GRID_FONT = Object.freeze({ family:'Microsoft YaHei', size:10, color:'#000000' });
const smartPrintOrientations = ['portrait', 'landscape'];
const smartPrintPaperDimensions = { A4:[210, 297], A3:[297, 420], A5:[148, 210], B4:[257, 364], B5:[182, 257] };
export const SMART_PRINT_PAPER_SIZES = Object.freeze(Object.keys(smartPrintPaperDimensions));

export function smartPrintPageDimensions(paperSize, orientation) {
  const [width, height] = Object.hasOwn(smartPrintPaperDimensions, paperSize)
    ? smartPrintPaperDimensions[paperSize] : smartPrintPaperDimensions.A4;
  return orientation === 'landscape' ? [height, width] : [width, height];
}

const smartPrintMarginKeys = ['top', 'right', 'bottom', 'left'];
const smartPrintDetailModes = ['fixed', 'dynamic'];
const smartPrintRecordPaginationModes = ['newPage', 'continuous'];
const smartPrintCellBooleans = ['bold', 'italic', 'underline', 'strike', 'wrap', 'border'];
const smartPrintCellAlignments = ['left', 'center', 'right'];
const smartPrintCellVerticalAlignments = ['top', 'middle', 'bottom'];
export const SMART_FIELD_TYPES = Object.freeze({ text: '文本', longText: '长文本', richText: '富文本', attachment: '图片和附件', number: '数字', currency: '货币', percent: '百分比', progress: '进度', rating: '等级', barcode: '条码', address: '地址', signature: '签名', button: '按钮', date: '日期', time: '时间', contact: '联系人', department: '部门', recordLink: '关联记录', pageLink: '关联页面', lookup: '查找引用', statistic: '统计', parentRecord: '父记录', checkbox: '复选框', select: '单选', multiSelect: '多选', cascade: '级联选项', url: '链接', idCard: '身份证', phone: '电话', email: '邮箱', createdAt: '创建时间', updatedAt: '修改时间', createdBy: '创建人', updatedBy: '修改人', numbering: '编号', formula: '公式', automation: '自动任务', tenure: '工龄', dateInterval: '时间间隔计算', duplicateMark: '标记重复值', accumulation: '数据累加', idCardExtract: '身份证号信息提取', invoiceRecognition: "电子发票识别", invoiceResult: "发票识别结果", ocrRecognition: '证照识别', ocrResult: '证照识别结果', documentExtraction: '文档提取', documentExtractionResult: '文档提取结果', personInfoResult: '人员信息', ...SMART_TRANSFORM_TITLES });
export const SMART_PHONE_LENGTH = 11;
export const SMART_RATING_MAXIMUM = 5;
export const SMART_DATE_FORMATS = Object.freeze(['YYYY/MM/DD', 'YYYY-MM-DD', 'YYYY年M月D日', 'YYYY年M月', 'MM/DD', 'YYYY/M/D']);
export const SMART_NUMBERING_DATE_PATTERNS = Object.freeze(['YYYY', 'YYYYMM', 'YYYYMMDD', 'YYYY-MM-DD']);
export const SMART_NUMBERING_MAX_DIGITS = 12;
export const SMART_NUMBERING_MAX_PARTS = 12;
export const SMART_LINK_MATCH_LIMIT = SMART_DOCUMENT_LIMITS.conditions;
export const SMART_LINK_MATCH_OPERATORS = Object.freeze({
  in: '指定值', eq: '等于', ne: '不等于', contains: '包含', notContains: '不包含', startsWith: '开头是', endsWith: '结尾是',
  gt: '大于', gte: '大于等于', lt: '小于', lte: '小于等于', empty: '为空', notEmpty: '不为空',
});
const orderedLinkOperators = new Set(['gt', 'gte', 'lt', 'lte']);
export const SMART_LOOKUP_MAX_RULES = SMART_DOCUMENT_LIMITS.fields;
export const SMART_TIME_FORMATS = Object.freeze(['HH:mm', 'HH:mm:ss', 'hh:mm:ss AM/PM', 'hh:mm AM/PM']);
export const SMART_METADATA_TIME_FORMATS = Object.freeze([...SMART_TIME_FORMATS, 'h:mm:ss AM/PM', 'h:mm AM/PM']);
export const SMART_CURRENCIES = Object.freeze({ CNY: '¥', JPY: '¥', USD: '$', EUR: '€', GBP: '£' });
export const SMART_CURRENCY_MAX_PRECISION = 3;
export const SMART_VIEW_TYPES = Object.freeze({ grid: '表格', kanban: '看板', calendar: '日历', gantt: '甘特', flow: '流程图', gallery: '画册', form: '表单' });
export const SMART_FILTER_OPERATORS = Object.freeze({ eq: '等于', ne: '不等于', contains: '包含', notContains: '不包含', startsWith: '开头是', endsWith: '结尾是', gt: '大于', gte: '大于等于', lt: '小于', lte: '小于等于', empty: '为空', notEmpty: '不为空', in: '属于任一', notIn: '不属于任一' });
const forbidden = new Set(['__proto__', 'prototype', 'constructor']);
const recognitionParents = new Set(['invoiceRecognition', 'ocrRecognition']);
const recognitionOutputs = new Set(['invoiceResult', 'ocrResult']);
const retiredFieldSettings = new Map(Object.entries({
  tenure: 'tenureSettings', idCardExtract: 'idCardExtractSettings',
  invoiceRecognition: 'invoiceRecognitionSettings', invoiceResult: 'invoiceOutputSettings',
  ocrRecognition: 'ocrRecognitionSettings', ocrResult: 'ocrOutputSettings',
  documentExtraction: 'documentExtractionSettings', documentExtractionResult: 'documentExtractionOutputSettings',
}));
const hasGeneratedRecordHistory = type => type === 'documentExtraction' || recognitionParents.has(type);
const recognitionConfig = field => field.invoiceRecognitionSettings ?? field.ocrRecognitionSettings;
const recognitionOutputConfig = field => field.invoiceOutputSettings ?? field.ocrOutputSettings;
const readonlyTypes = new Set(['button', 'formula', 'parentRecord', 'lookup', 'statistic', 'createdAt', 'updatedAt', 'createdBy', 'updatedBy', 'numbering', 'automation', 'tenure', 'dateInterval', 'duplicateMark', 'accumulation', 'idCardExtract', 'documentExtraction', 'documentExtractionResult', 'personInfoResult', ...recognitionParents, ...recognitionOutputs, ...Object.keys(SMART_TRANSFORM_TITLES)]);
const metadataTimeTypes = new Set(['createdAt', 'updatedAt']);
const metadataScopeTypes = new Set(['updatedBy', 'updatedAt']);
const personMetadataTypes = new Set(['createdBy', 'updatedBy']);
const numericTypes = new Set(['number', 'currency', 'percent']);
const textTypes = new Set(['text', 'longText', 'richText']);
const fieldSettings = ['title', 'description', 'type', 'required', 'options', 'optionColors', 'allowAddOptions', 'choiceReference', 'multipleContacts', 'noticeNewContact', 'contactDefault', 'departmentSettings', 'personInfoSettings', 'personInfoOutputSettings', 'defaultValue', 'unique', 'width', 'formula', 'formulaEditorMode', 'formulaResultFormat', 'maxLength', 'textLengthLimit', 'numberFormat', 'timeFormat', 'timeRange', 'currencyFormat', 'numericRange', 'progressRange', 'percentPrecision', 'ratingMaximum', 'barcodeScanOnly', 'addressSettings', 'dateFormat', 'dateRange', 'dateDefault', 'recordLinkSettings', 'lookupSettings', 'trackedFieldIds', 'numberingFormat', 'attachmentSettings', 'urlButtonText', 'cascadeSettings', 'buttonSettings', 'automationSettings', 'tenureSettings', 'dateIntervalSettings', 'duplicateMarkSettings', 'accumulationSettings', 'idCardExtractSettings', 'transformSettings', 'invoiceRecognitionSettings', 'invoiceOutputSettings', 'ocrRecognitionSettings', 'ocrOutputSettings', 'documentExtractionSettings', 'documentExtractionOutputSettings'];
const blank = value => value == null || value === '' || Array.isArray(value) && !value.length;
const uniqueFieldValue = (field, value) => field.type === 'url' ? smartHyperlinkAddress(value)
  : field.type === 'department' && Array.isArray(value) ? JSON.stringify(value.map(item => item.id).sort()) : JSON.stringify(value);
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value) && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
const clone = value => structuredClone(value);

export function isRetiredSmartField(field) {
  return retiredFieldSettings.has(field?.type);
}

function assertAvailableSmartField(field, previous) {
  if (['aiGenerated', 'workflow', 'location'].includes(field?.type)) fail('此字段类型已停用');
  if (!isRetiredSmartField(field)) return;
  const key = retiredFieldSettings.get(field.type);
  if (previous?.type === field.type && isRetiredSmartField(previous)
    && JSON.stringify(previous[key]) === JSON.stringify(field[key])) return;
  fail('此字段类型已停用，原有字段和结果可继续查看');
}

function assertNewSmartField(field) {
  if (own(field ?? {}, 'retainedChoiceCount') || own(field ?? {}, 'retainUnlistedChoices')) fail('不能为新建字段设置旧版选项');
  assertAvailableSmartField(field);
}

// Existing resources save complete documents. Archive imports enter through document creation.
export function validateRetiredSmartFieldEdits(before, after) {
  if (!before) return;
  for (const table of after.tables) {
    const fields = table.fields.filter(isRetiredSmartField);
    if (!fields.length) continue;
    const previousTable = before.tables.find(item => item.id === table.id);
    const sources = previousTable ? [previousTable] : before.tables;
    const compatible = sources.some(source => fields.every(field => {
      const previous = source.fields.find(item => item.id === field.id);
      if (field.type !== previous?.type || !isRetiredSmartField(previous)) return false;
      const key = retiredFieldSettings.get(field.type);
      const settings = field[key];
      let original = previous[key];
      if (recognitionParents.has(field.type)) {
        original = { ...original, parts: original.parts.filter(part => settings.parts.includes(part)) };
      } else if (field.type === 'documentExtraction') {
        const outputIds = new Set(settings.outputs.map(output => output.id));
        const outputs = original.outputs.filter(output => outputIds.has(output.id)).map(output => {
          if (source.id === table.id || output.choiceReference?.tableId !== source.id) return output;
          return { ...output, choiceReference: { ...output.choiceReference, tableId: table.id } };
        });
        original = { ...original, outputs };
      }
      return JSON.stringify(original) === JSON.stringify(settings);
    }));
    if (!compatible) fail('此字段类型已停用，原有字段和结果可继续查看');
  }
}
const fail = (message, path = 'smartTable') => { throw new Error(`${path}: ${message}`); };
function safeJSON(input) {
  let nodes = 0, textLength = 0; const visiting = new Set();
  function visit(value, depth) {
    if (++nodes > maxDocumentNodes || depth > 24) fail('数据结构超过大小或嵌套限制');
    if (typeof value === 'string') { textLength += value.length; if (textLength > SMART_DOCUMENT_LIMITS.bytes) fail('数据超过大小限制'); return; }
    if (value === null || typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value)) return;
    if (!Array.isArray(value) && !plain(value)) fail('仅支持纯 JSON 数据');
    if (visiting.has(value)) fail('数据不能循环引用'); visiting.add(value);
    if (Object.getOwnPropertySymbols(value).length) fail('纯 JSON 数据不能包含符号属性');
    const descriptors = Object.getOwnPropertyDescriptors(value);
    for (const key of Object.keys(descriptors)) {
      if (Array.isArray(value) && key === 'length') continue;
      const descriptor = descriptors[key];
      if (forbidden.has(key) || !own(descriptor, 'value') || !descriptor.enumerable) fail('包含不安全的字段或属性');
      if (Array.isArray(value) && (!/^(0|[1-9]\d*)$/.test(key) || Number(key) >= value.length)) fail('数组不能包含额外属性');
      visit(descriptor.value, depth + 1);
    }
    if (Array.isArray(value) && Object.keys(value).length !== value.length) fail('数组不能包含空位或额外属性');
    visiting.delete(value);
  }
  visit(input, 0);
}
function object(value, keys, path) {
  if (!plain(value)) fail('必须是普通对象', path);
  for (const key of Object.keys(value)) if (forbidden.has(key) || keys && !keys.includes(key)) fail(`不支持的字段 ${key}`, path);
  return value;
}
function string(value, max, path, required = false) {
  if (typeof value !== 'string' || value.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value) || required && !value.trim()) fail(`须为${required ? '非空' : ''}文本，最长 ${max} 个字符`, path);
  return value;
}
function identifier(value, path) { if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(value) || forbidden.has(value)) fail('标识须为安全的 1–64 位字母、数字、下划线或短横线', path); return value; }
function integer(value, min, max, path) { if (!Number.isInteger(value) || value < min || value > max) fail(`须为 ${min}–${max} 的整数`, path); return value; }
function list(value, max, path, min = 0) { if (!Array.isArray(value) || value.length < min || value.length > max) fail(`数量须为 ${min}–${max}`, path); return value; }
function unique(items, path, message = '标识或选项不能重复') { const set = new Set(); for (const item of items) { if (set.has(item)) fail(message, path); set.add(item); } return set; }
function timestamp(value, path) { string(value, 64, path, true); const date = new Date(value); if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 19) !== value.slice(0, 19)) fail('须为有效 UTC 时间', path); return value; }
export function formatSmartNumbering(format, ordinal, createdAt) {
  if (ordinal == null) return null;
  if (format?.mode !== 'custom') return String(ordinal).padStart(format?.digits ?? 6, '0');
  let creationDate;
  return format.parts.map(part => {
    if (part.type === 'text') return part.value;
    if (part.type === 'sequence') return String(ordinal).padStart(part.digits, '0');
    if (!createdAt) return '';
    const [year, month, day] = creationDate ??= smartDateTimeInShanghai(createdAt).split('T')[0].split('-');
    if (part.pattern === 'YYYY') return year;
    if (part.pattern === 'YYYYMM') return year + month;
    if (part.pattern === 'YYYYMMDD') return year + month + day;
    return `${year}-${month}-${day}`;
  }).join('');
}
function scalar(value, path, arrayLimit = SMART_DOCUMENT_LIMITS.options) {
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') return string(value, SMART_DOCUMENT_LIMITS.text, path);
  if (Array.isArray(value)) return list(value, arrayLimit, path).map((item, i) => string(item, SMART_DOCUMENT_LIMITS.title, `${path}[${i}]`));
  fail('值须为文本、有限数字、布尔值、空值或文本数组', path);
}
export function normalizeSmartPerson(contact, path = '联系人') {
  object(contact, ['id', 'name', 'avatarUrl'], path);
  const out = { id: string(contact.id, 256, `${path}.id`, true) };
  if (contact.name !== undefined) out.name = string(contact.name, 256, `${path}.name`);
  if (contact.avatarUrl !== undefined) {
    const value = string(contact.avatarUrl, 4096, `${path}.avatarUrl`, true);
    let url;
    try { url = new URL(value); } catch { fail('头像链接无效', path); }
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) fail('头像链接无效', path);
    out.avatarUrl = value;
  }
  return out;
}
function contactValue(value, path) {
  const seen = new Set();
  return list(value, SMART_DOCUMENT_LIMITS.options, path).map((contact, i) => {
    const location = `${path}[${i}]`;
    const person = normalizeSmartPerson(contact, location);
    if (seen.has(person.id)) fail('联系人标识不能重复', location);
    seen.add(person.id);
    return person;
  });
}
function recordActor(value, path) {
  return typeof value === 'string' ? string(value, 256, path, true) : normalizeSmartPerson(value, path);
}
function barcodeValue(value, path) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string') fail('条码内容须为文本', path);
  return string(value, SMART_DOCUMENT_LIMITS.text, path);
}
function phoneValue(value, path) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string') fail('电话号码须为文本', path);
  if (value.length !== SMART_PHONE_LENGTH || !/^1[3-9][0-9]+$/.test(value)) fail(`请输入 ${SMART_PHONE_LENGTH} 位中国大陆手机号码`, path);
  return value;
}
function normalizeTextLengthLimit(input, path) {
  const kind = object(input, null, path).kind;
  if (!['equal', 'minimum', 'between'].includes(kind)) fail('字数限制方式无效', `${path}.kind`);
  const keys = kind === 'equal' ? ['length'] : kind === 'minimum' ? ['min'] : ['min', 'max'];
  object(input, ['kind', ...keys], path);
  const limit = { kind };
  for (const key of keys) limit[key] = integer(input[key], 1, SMART_DOCUMENT_LIMITS.text, `${path}.${key}`);
  if (kind === 'between' && limit.min > limit.max) fail('字数下限不能大于上限', path);
  return limit;
}
function validateTextLength(field, text) {
  const rule = field.textLengthLimit;
  const maximum = field.maxLength;
  if (!rule && (maximum == null || text.length <= maximum)) return;
  const length = Array.from(text).length;
  if (maximum != null && length > maximum) throw new Error(`最多可输入 ${maximum} 个字符`);
  if (rule?.kind === 'equal' && length !== rule.length) throw new Error(`字数须等于 ${rule.length} 个字符`);
  if (rule?.kind === 'minimum' && length < rule.min) throw new Error(`最少输入 ${rule.min} 个字符`);
  if (rule?.kind === 'between' && (length < rule.min || length > rule.max)) {
    throw new Error(`请输入 ${rule.min} 至 ${rule.max} 个字符`);
  }
}
function fieldValue(field, value, path) {
  if (field.type === 'department') return normalizeSmartDepartments(value, field.departmentSettings);
  if (field.type === 'address') return normalizeSmartAddress(value);
  if (field.type === 'signature') return normalizeSmartSignature(value, path);
  if (field.type === 'barcode') return barcodeValue(value, path);
  if (field.type === 'phone') return phoneValue(value, path);
  if (field.type === 'idCard') return normalizeSmartIdCard(value, path);
  if (field.type === 'cascade') return normalizeSmartCascadeValue(field.cascadeSettings, value);
  if (field.type === 'url') return normalizeSmartHyperlink(value);
  if (field.type === 'contact' && value != null) return contactValue(value, path);
  if (field.type === 'richText' && value !== null) return normalizeSmartRichText(value, path);
  if (field.type === 'attachment') return normalizeSmartAttachments(value);
  if (field.type === 'pageLink') return normalizePageLinks(value);
  return scalar(value, path, field.type === 'multiSelect' ? SMART_DOCUMENT_LIMITS.choiceOptions : SMART_DOCUMENT_LIMITS.options);
}
export function isAutomaticRecordLink(field) {
  return field?.type === 'recordLink' && field.recordLinkSettings?.mode === 'automatic';
}

function isManualOneWayRecordLink(field) {
  return field.type === 'recordLink' && !isAutomaticRecordLink(field) && !field.recordLinkSettings?.reciprocalFieldId;
}

export function supportsSmartAutomaticLinkView(view) {
  return !!view && !view.options?.filters?.some(rule => isSmartContactViewerOperand(rule.value));
}

export function smartRelationViewFieldIds(view) {
  if (!supportsSmartAutomaticLinkView(view)) return [];
  const { filters = [], sorts = [], autoSort } = view?.options ?? {};
  return [...new Set([...filters, ...(autoSort === false ? [] : sorts)].map(rule => rule.fieldId))];
}

export function isTrackableSmartField(field) {
  return !readonlyTypes.has(field.type) && !isAutomaticRecordLink(field);
}

function orderedLinkFieldType(field) {
  if (['date', 'createdAt', 'updatedAt'].includes(field.type) || field.formulaResultFormat?.kind === 'date') return 'date';
  if (field.type === 'time') return 'time';
  if (isNumericLookupSource(field) || ['accumulation', 'dateInterval', 'fieldCount', 'averageScore', 'periodGrowth'].includes(field.type)) return 'number';
  if (['formula', 'lookup', 'statistic'].includes(field.type)) return 'derived';
}

export function smartOrderedLinkComparison(current, target) {
  const left = current && orderedLinkFieldType(current), right = target && orderedLinkFieldType(target);
  if (left && right && (left === right || left === 'derived' || right === 'derived')) {
    return left === 'derived' ? right : left;
  }
}

export function canMatchRecordLinkFields(current, target, operator = 'eq') {
  const excluded = ['recordLink', 'signature'];
  if (!current || !target || excluded.includes(current.type) || excluded.includes(target.type)) return false;
  if (operator !== 'eq' && operator !== 'ne') return orderedLinkOperators.has(operator) && !!smartOrderedLinkComparison(current, target);
  const computedTypes = ['formula', 'lookup', 'statistic'];
  const personTypes = ['contact', 'createdBy', 'updatedBy'];
  return current.type === target.type || computedTypes.includes(current.type) || computedTypes.includes(target.type)
    || personTypes.includes(current.type) && personTypes.includes(target.type);
}

export function isSmartTextNumberMatch(first, second) {
  return first?.type === 'text' && second?.type === 'number'
    || first?.type === 'number' && second?.type === 'text';
}

export function canAutoMatchRecordLinkFields(current, target, operator = 'eq') {
  if (operator === 'in') return supportsLookupSpecifiedValues(target);
  if (isLookupBlankOperator(operator)) return !!target && !['recordLink', 'signature'].includes(target.type);
  if (isTextLookupOperator(operator)) return canContainLookupText(current) && canContainLookupText(target);
  return operator === 'eq' && isSmartTextNumberMatch(current, target)
    || canMatchRecordLinkFields(current, target, operator);
}

export const smartAutomaticLinkNeedsField = operator => operator !== 'in' && !isLookupBlankOperator(operator);

/** Editing converts only unambiguous values, never discards invalid input. */
export function coerceSmartValue(field, input, previousChoices, retainedRecordLinks) {
  if (field.type === 'department') return input === '' ? null : normalizeSmartDepartments(input, field.departmentSettings);
  if (field.type === 'address') return normalizeSmartAddress(input);
  if (field.type === 'signature') return normalizeSmartSignature(input);
  if (field.type === 'barcode') return barcodeValue(input, 'value');
  if (field.type === 'phone') return phoneValue(input, 'value');
  if (field.type === 'idCard') return normalizeSmartIdCard(input);
  if (field.type === 'cascade') return normalizeSmartCascadeValue(field.cascadeSettings, input);
  if (field.type === 'url') return normalizeSmartHyperlink(input);
  if (field.type === 'attachment') return normalizeSmartAttachments(input);
  if (field.type === 'richText') {
    if (input == null) return null;
    const value = normalizeSmartRichText(input);
    if (isSmartRichTextEmpty(value)) return null;
    if (field.maxLength != null || field.textLengthLimit) validateTextLength(field, plainSmartRichText(value));
    return value;
  }
  if (textTypes.has(field.type) && isSmartRichText(input)) input = plainSmartRichText(normalizeSmartRichText(input));
  if (blank(input)) return null;
  if (field.recordLinkSettings?.sourceDeleted) throw new Error('关联来源数据表已删除，请重新设置');
  if (isAutomaticRecordLink(field)) throw new Error('自动匹配字段不能手动编辑');
  if (readonlyTypes.has(field.type)) throw new Error('计算或元信息字段不能直接编辑');
  if (field.type === 'rating') {
    const maximum = field.ratingMaximum ?? SMART_RATING_MAXIMUM;
    const value = typeof input === 'string' && /^\d+$/.test(input.trim()) ? Number(input) : input;
    if (!Number.isInteger(value) || value < 0 || value > maximum) throw new Error(`等级须为 0–${maximum} 的整数`);
    return value;
  }
  if (field.type === 'progress') {
    const value = parseSmartProgressValue(input);
    if (!Number.isFinite(value)) throw new Error('请输入有限数值');
    if (!field.progressRange && (value < 0 || value > 100)) throw new Error('进度须为 0–100');
    return value;
  }
  if (numericTypes.has(field.type)) {
    const value = typeof input === 'number' ? input : typeof input === 'string' ? parseSmartNumericRangeBound('number', input) : NaN;
    if (!Number.isFinite(value)) throw new Error('请输入有限数值');
    return value;
  }
  if (field.type === 'checkbox') {
    if (typeof input === 'boolean') return input;
    if ([1, '1', 'true', 'TRUE', '是'].includes(input)) return true;
    if ([0, '0', 'false', 'FALSE', '否'].includes(input)) return false;
    throw new Error('请选择勾选或未勾选');
  }
  if (field.type === 'multiSelect') {
    if (!Array.isArray(input)) throw new Error('请选择已定义且不重复的选项');
    if (input.length > SMART_DOCUMENT_LIMITS.choiceOptions) throw new Error(`最多可选择 ${SMART_DOCUMENT_LIMITS.choiceOptions} 个选项`);
    if (field.choiceReference) {
      unique(input, '引用选项');
      return input.map(label => string(label, SMART_DOCUMENT_LIMITS.title, '引用选项', true));
    }
    const options = new Set(field.options);
    const kept = field.retainUnlistedChoices ? new Set([].concat(previousChoices ?? [])) : null;
    if (new Set(input).size !== input.length || input.some(item => !options.has(item) && !isRetainedChoiceLabel(item, kept))) throw new Error('请选择已定义且不重复的选项');
    return input.slice();
  }
  if (field.type === 'select') {
    if (field.choiceReference) return string(input, SMART_DOCUMENT_LIMITS.title, '引用选项', true);
    const kept = field.retainUnlistedChoices && input === previousChoices ? new Set([previousChoices]) : null;
    if (!field.options.includes(input) && !isRetainedChoiceLabel(input, kept)) throw new Error('请选择已定义的选项');
    return input;
  }
  if (field.type === 'pageLink') {
    let links;
    try { links = normalizePageLinks(input); }
    catch (error) {
      if (typeof input === 'string') links = parsePageLinks(input);
      else throw error;
    }
    if (typeof input === 'string' && input.trim() && !links.length) throw Error('关联页面格式无效，请选择系统内页面');
    return links;
  }
  if (field.type === 'recordLink') {
    const links = list(input, SMART_DOCUMENT_LIMITS.options, '关联记录').map(id => identifier(id, '关联记录 ID'));
    unique(links, '关联记录', '关联记录 ID 不能重复');
    if (field.recordLinkSettings?.multiple === false && links.length > 1
      && !(isManualOneWayRecordLink(field) && Array.isArray(retainedRecordLinks)
        && links.every(id => retainedRecordLinks.includes(id)))) throw Error('此字段只能关联一条记录');
    return links;
  }
  if (field.type === 'contact') {
    const contacts = contactValue(input, '联系人');
    if (field.multipleContacts === false && contacts.length > 1) throw Error('此字段只能填写一位联系人');
    return contacts;
  }
  if (field.type === 'time') {
    if (typeof input !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(input)) throw Error('请输入时分秒（HH:mm:ss）');
    return input;
  }
  if (field.type === 'date') {
    const date = smartDateParts(input);
    if (!date) throw new Error('请输入有效日期（YYYY-MM-DD 或 YYYY-MM-DDTHH:mm:ss）');
    return date.time ? `${date.day}T${date.time}` : date.day;
  }
  if (!['string', 'number', 'boolean'].includes(typeof input)) throw new Error('请输入文本');
  const value = String(input); string(value, SMART_DOCUMENT_LIMITS.text, 'value');
  validateTextLength(field, value);
  if (field.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) throw new Error('请输入有效邮箱');
  return value;
}

function isRetainedChoiceLabel(label, kept) {
  return kept?.has(label) && typeof label === 'string' && label.trim().length > 0 && label.length <= SMART_DOCUMENT_LIMITS.title;
}
function normalizeAutomaticLinkRules(input, path) {
  const rules = normalizeComparisonRules(input, path, SMART_LINK_MATCH_OPERATORS, SMART_LINK_MATCH_LIMIT, 1);
  for (const [index, rule] of rules.entries()) {
    if (smartAutomaticLinkNeedsField(rule.operator) && !rule.currentFieldId) fail('请选择当前表的自动匹配字段', `${path}[${index}]`);
  }
  return rules;
}

function normalizeComparisonRules(input, path, operators, limit, minimum, { numericSpecified = false } = {}) {
  const rules = list(input, limit, path, minimum).map((rule, index) => {
    const location = `${path}[${index}]`;
    object(rule, ['targetFieldId', 'currentFieldId', 'operator', 'value'], location);
    const hasValue = own(rule, 'value'), hasField = own(rule, 'currentFieldId');
    const operator = rule.operator === undefined ? 'eq' : rule.operator;
    if (typeof operator !== 'string' || !own(operators, operator)) fail('条件运算符无效', location);
    const targetFieldId = identifier(rule.targetFieldId, location);
    const condition = { targetFieldId, ...(operator === 'eq' ? {} : { operator }) };
    if (isLookupBlankOperator(operator)) {
      if (hasValue || hasField) fail('空值条件不接受比较值', location);
      return condition;
    }
    if (hasValue === hasField) fail('查找条件须选择当前字段或指定值', location);
    if (operator === 'in') {
      if (!hasValue) fail('指定值条件须选择来源字段的值', location);
      const values = list(rule.value, SMART_DOCUMENT_LIMITS.records, location, 1)
        .map(value => numericSpecified && Number.isFinite(value) ? value : string(value, SMART_DOCUMENT_LIMITS.text, location));
      if (values.some(Number.isFinite) && !values.every(value => value === '' || Number.isFinite(value))) {
        fail('指定值不能混用文本与数字', location);
      }
      unique(values, location, '指定值不能重复');
      return { ...condition, value: values };
    }
    if (operator === 'between') {
      const range = rule.value;
      if (!Array.isArray(range) || range.length !== 2 || !range.every(Number.isFinite) || range[0] > range[1]) fail('须指定有效的数值范围', location);
      return { ...condition, value: [...range] };
    }
    if (hasField) return { ...condition, currentFieldId: identifier(rule.currentFieldId, location) };
    const value = scalar(rule.value, location);
    if (value === null || value === '' || Array.isArray(value)) fail('查找条件的指定值须为文本、数值或布尔值', location);
    return { ...condition, value };
  });
  unique(rules.map(rule => JSON.stringify(rule)), path, '匹配条件不能重复');
  return rules;
}

function normalizeLookupSettings(input, path, statistic) {
  const { source } = object(input, null, path);
  const sourceKey = source === 'relation' ? 'linkFieldId' : 'tableId';
  if (source !== 'relation' && source !== 'match') fail('查找引用的来源方式无效', path);
  const { targetFieldId, aggregation, rules, sourceDeleted } = object(input, ['source', sourceKey, 'targetFieldId', 'aggregation', 'rules', 'sourceDeleted'], path);
  if (typeof aggregation !== 'string' || !own(SMART_LOOKUP_AGGREGATIONS, aggregation)) fail('查找引用的汇总方式无效', path);
  const settings = { source, [sourceKey]: identifier(input[sourceKey], `${path}.${sourceKey}`),
    targetFieldId: identifier(targetFieldId, `${path}.targetFieldId`), aggregation };
  if (sourceDeleted !== undefined) {
    if (sourceDeleted !== true) fail('查找引用的来源删除状态无效', path);
    settings.sourceDeleted = true;
  }
  if (source === 'match' || rules !== undefined) {
    const operators = statistic ? SMART_STATISTIC_OPERATORS : SMART_LOOKUP_OPERATORS;
    const limit = statistic ? SMART_STATISTIC_RULE_LIMIT : SMART_LOOKUP_MAX_RULES;
    settings.rules = normalizeComparisonRules(statistic && rules === undefined ? [] : rules,
      `${path}.rules`, operators, limit, source === 'match' && !statistic ? 1 : 0, { numericSpecified: statistic });
  }
  return settings;
}

function validateComparisonRule(rule, targetField, currentField, path, { manualLink = false, external = false, textConditionsOnly = false, statistic = false } = {}) {
  const label = manualLink ? '关联条件' : '查找条件';
  if (!targetField && !external) fail(`${label}的来源字段不存在`, path);
  if (rule.operator === 'in') {
    if (!targetField) return;
    if (!supportsLookupSpecifiedValues(targetField, statistic)) fail('此字段类型不支持指定值条件', path);
    const expectedType = targetField.type === 'number' ? 'number' : 'string';
    if (!rule.value.every(value => value === '' || typeof value === expectedType)) fail('指定值与来源字段类型不符', path);
    return;
  }
  if (textConditionsOnly && rule.operator && targetField && !canContainLookupText(targetField)) fail('此查找条件仅支持文本字段', path);
  if (isLookupBlankOperator(rule.operator)) return;
  if (own(rule, 'value')) {
    try {
      if (targetField?.type === 'select' && !targetField.retainUnlistedChoices && !isTextLookupOperator(rule.operator) && !targetField.options.includes(rule.value)) {
        throw Error(`指定的选项已不存在，请先调整${label}`);
      }
      let literalField = manualLink ? recordLinkLiteralField(targetField, rule.operator) : targetField;
      if (external) {
        if (isTextLookupOperator(rule.operator)) literalField = { type: 'text' };
        else if (isNumericLookupOperator(rule.operator)) literalField = {
          type: statistic && rule.operator !== 'between' && typeof rule.value === 'string' ? 'date' : 'number',
        };
        else return;
      }
      const normalized = normalizeLookupLiteral(literalField, rule.value, rule.operator ?? 'eq',
        (field, value) => coerceSmartValue(field, value, value), statistic);
      if (Array.isArray(rule.value) ? normalized.some((value, i) => value !== rule.value[i]) : normalized !== rule.value) {
        throw Error('指定值类型不符');
      }
    } catch (error) { fail(`${label}：${error.message}`, path); }
    return;
  }
  if (!currentField) fail(`${label}的当前字段不存在`, path);
  const comparableTarget = external ? currentField : targetField;
  const compatible = isTextLookupOperator(rule.operator) ? canContainLookupText(comparableTarget) && canContainLookupText(currentField)
    : isNumericLookupOperator(rule.operator) ? isNumericLookupSource(comparableTarget) && isNumericLookupSource(currentField)
      || statistic && supportsStatisticDateComparison(comparableTarget, rule.operator) && supportsStatisticDateComparison(currentField, rule.operator)
    : canMatchRecordLinkFields(currentField, comparableTarget);
  if (!compatible) fail(`${label}的字段类型不兼容`, path);
}

function normalizeNumberingFormat(input, path) {
  object(input, input?.mode === 'simple' ? ['mode', 'digits'] : ['mode', 'parts'], path);
  if (input.mode === 'simple') {
    if (![6, 8].includes(input.digits)) fail('自增编号须选择 6 位或 8 位', path);
    return { mode: input.mode, digits: input.digits };
  }
  if (input.mode !== 'custom') fail('不支持的编号类型', path);
  let sequences = 0;
  const parts = list(input.parts, SMART_NUMBERING_MAX_PARTS, `${path}.parts`, 1).map((part, index) => {
    const partPath = `${path}.parts[${index}]`;
    if (part?.type === 'text') {
      object(part, ['type', 'value'], partPath);
      return { type: part.type, value: string(part.value, SMART_DOCUMENT_LIMITS.title, `${partPath}.value`) };
    }
    if (part?.type === 'createdDate') {
      object(part, ['type', 'pattern'], partPath);
      if (!SMART_NUMBERING_DATE_PATTERNS.includes(part.pattern)) fail('不支持的编号日期格式', partPath);
      return { type: part.type, pattern: part.pattern };
    }
    if (part?.type !== 'sequence') fail('不支持的编号拼接规则', partPath);
    object(part, ['type', 'digits'], partPath);
    sequences++;
    return { type: part.type, digits: integer(part.digits, 1, SMART_NUMBERING_MAX_DIGITS, `${partPath}.digits`) };
  });
  if (sequences !== 1) fail('编号拼接规则须包含一条自增数字', path);
  return { mode: input.mode, parts };
}
function normalizeField(input, path) {
  object(input, ['id', 'retainedChoiceCount', 'retainUnlistedChoices', ...fieldSettings], path);
  const out = { id: identifier(input.id, `${path}.id`), title: string(input.title, 256, `${path}.title`, true), type: input.type };
  if (input.description != null && input.description !== '') out.description = string(input.description, SMART_DOCUMENT_LIMITS.text, `${path}.description`);
  if (!own(SMART_FIELD_TYPES, out.type)) fail('不支持的字段类型', `${path}.type`);
  if (out.type === 'department') out.departmentSettings = normalizeSmartDepartmentSettings(input.departmentSettings);
  else if (input.departmentSettings !== undefined) fail('只有部门字段可以设置部门选项', `${path}.departmentSettings`);
  if (out.type === 'button') out.buttonSettings = normalizeSmartButtonSettings(input.buttonSettings ?? undefined);
  else if (input.buttonSettings != null) fail('只有按钮字段可设置执行操作', `${path}.buttonSettings`);
  if (out.type === 'automation') out.automationSettings = normalizeSmartAutomationSettings(input.automationSettings, `${path}.automationSettings`);
  else if (input.automationSettings != null) fail('只有自动任务字段可设置自动任务', `${path}.automationSettings`);
  if (out.type === 'signature' && !blank(input.defaultValue)) fail('签名字段不支持默认值', path);
  if (out.type === 'cascade') out.cascadeSettings = normalizeSmartCascadeSettings(input.cascadeSettings ?? undefined);
  else if (input.cascadeSettings != null) fail('只有级联选项字段可设置选项层级', `${path}.cascadeSettings`);
  if (input.urlButtonText != null) {
    if (out.type !== 'url') fail('仅超链接字段可设置按钮文案', `${path}.urlButtonText`);
    out.urlButtonText = normalizeSmartHyperlinkButtonText(input.urlButtonText);
  }
  if (input.attachmentSettings != null) {
    if (out.type !== 'attachment') fail('只有图片和附件字段可设置附件显示样式', path);
    out.attachmentSettings = normalizeSmartAttachmentSettings(input.attachmentSettings);
  }
  if (out.type === 'parentRecord' && (input.required || input.unique)) fail('父记录字段不支持必填或禁止重复设置', path);
  if (out.type === 'tenure') {
    if (input.required || input.unique || !blank(input.defaultValue)) fail('工龄字段不支持必填、禁止重复或默认值设置', path);
    const location = `${path}.tenureSettings`;
    const settings = input.tenureSettings;
    object(settings, ['dateFieldId'], location);
    out.tenureSettings = { dateFieldId: identifier(settings.dateFieldId, `${location}.dateFieldId`) };
  } else if (input.tenureSettings !== undefined) fail('只有工龄字段可以设置入职时间', `${path}.tenureSettings`);
  if (out.type === 'dateInterval') {
    const location = `${path}.dateIntervalSettings`;
    if (input.required || input.unique || !blank(input.defaultValue)) fail('时间间隔计算字段不支持必填、禁止重复或默认值设置', location);
    const { startFieldId, endFieldId } = object(input.dateIntervalSettings, ['startFieldId', 'endFieldId'], location);
    out.dateIntervalSettings = {
      startFieldId: identifier(startFieldId, `${location}.startFieldId`),
      endFieldId: identifier(endFieldId, `${location}.endFieldId`),
    };
  } else if (input.dateIntervalSettings !== undefined) fail('只有时间间隔计算字段可以配置起始和结束日期', `${path}.dateIntervalSettings`);
  if (out.type === 'duplicateMark') {
    if (input.required || input.unique || !blank(input.defaultValue)) fail('标记重复值字段不支持必填、禁止重复或默认值设置', path);
    const location = `${path}.duplicateMarkSettings`, settings = input.duplicateMarkSettings;
    object(settings, ['sourceFieldId', 'mode', 'indexFieldId'], location);
    if (typeof settings.mode !== 'string' || !own(SMART_DUPLICATE_MARK_MODES, settings.mode)) fail('标记方式无效', `${location}.mode`);
    out.duplicateMarkSettings = { sourceFieldId: identifier(settings.sourceFieldId, `${location}.sourceFieldId`), mode: settings.mode };
    if (settings.indexFieldId !== undefined) out.duplicateMarkSettings.indexFieldId = identifier(settings.indexFieldId, `${location}.indexFieldId`);
  } else if (input.duplicateMarkSettings !== undefined) fail('只有标记重复值字段可以设置判重字段', `${path}.duplicateMarkSettings`);
  if (out.type === 'accumulation') {
    if (input.required || input.unique || !blank(input.defaultValue)) fail('数据累加字段不支持必填、禁止重复或默认值设置', path);
    const location = `${path}.accumulationSettings`, settings = input.accumulationSettings;
    object(settings, ['valueFieldId', 'indexFieldId', 'groupFieldId', 'secondaryIndexFieldId'], location);
    const valueFieldId = identifier(settings.valueFieldId, `${location}.valueFieldId`);
    const indexFieldId = identifier(settings.indexFieldId, `${location}.indexFieldId`);
    out.accumulationSettings = { valueFieldId, indexFieldId };
    for (const key of ['groupFieldId', 'secondaryIndexFieldId']) {
      if (settings[key] !== undefined) out.accumulationSettings[key] = identifier(settings[key], `${location}.${key}`);
    }
    if (out.accumulationSettings.secondaryIndexFieldId === indexFieldId) fail('数据累加的两个依据不能重复', location);
  } else if (input.accumulationSettings !== undefined) fail('只有数据累加字段可以设置累加依据', `${path}.accumulationSettings`);
  if (out.type === 'idCardExtract') {
    if (input.required || input.unique || !blank(input.defaultValue)) fail('身份证号信息提取字段不支持必填、禁止重复或默认值设置', path);
    const location = `${path}.idCardExtractSettings`;
    const { sourceFieldId, part } = object(input.idCardExtractSettings, ['sourceFieldId', 'part'], location);
    if (typeof part !== 'string' || !own(SMART_ID_CARD_EXTRACT_PARTS, part)) fail('提取内容无效', `${location}.part`);
    out.idCardExtractSettings = { sourceFieldId: identifier(sourceFieldId, `${location}.sourceFieldId`), part };
  } else if (input.idCardExtractSettings !== undefined) fail('只有身份证号信息提取字段可以配置提取内容', `${path}.idCardExtractSettings`);
  if (own(SMART_TRANSFORM_TITLES, out.type)) {
    if (input.required || input.unique || !blank(input.defaultValue)) fail('转换字段不支持必填、禁止重复或默认值设置', path);
    const location = `${path}.transformSettings`;
    const keys = own(SMART_TRANSFORM_MODES, out.type) ? ['sourceFieldId', 'mode'] : null;
    const settings = object(input.transformSettings, keys, location);
    out.transformSettings = normalizeSmartTransformSettings(out.type, settings, location);
  } else if (input.transformSettings !== undefined) fail('只有转换字段可以配置转换方式', `${path}.transformSettings`);
  if (out.type === 'invoiceRecognition' || out.type === 'invoiceResult') {
    if (input.required || input.unique || !blank(input.defaultValue)) fail('发票识别字段不支持必填、禁止重复或默认值设置', path);
    try {
      if (out.type === 'invoiceRecognition') out.invoiceRecognitionSettings = normalizeSmartInvoiceSettings(input.invoiceRecognitionSettings);
      else out.invoiceOutputSettings = normalizeSmartInvoiceOutputSettings(input.invoiceOutputSettings);
    } catch (error) { fail(error.message, path); }
  }
  if (out.type !== 'invoiceRecognition' && input.invoiceRecognitionSettings !== undefined) fail('只有电子发票识别字段可以配置识别来源', path);
  if (out.type !== 'invoiceResult' && input.invoiceOutputSettings !== undefined) fail('只有发票识别结果字段可以配置派生来源', path);
  if (out.type === 'ocrRecognition' || out.type === 'ocrResult') {
    if (input.required || input.unique || !blank(input.defaultValue)) fail('证照识别字段不支持必填、禁止重复或默认值设置', path);
    try {
      if (out.type === 'ocrRecognition') out.ocrRecognitionSettings = normalizeSmartOcrSettings(input.ocrRecognitionSettings);
      else out.ocrOutputSettings = normalizeSmartOcrOutputSettings(input.ocrOutputSettings);
    } catch (error) { fail(error.message, path); }
  }
  if (out.type !== 'ocrRecognition' && input.ocrRecognitionSettings !== undefined) fail('证照识别来源只适用于证照识别字段', path);
  if (out.type !== 'ocrResult' && input.ocrOutputSettings !== undefined) fail('证照派生来源只适用于证照识别结果字段', path);
  if (out.type === 'documentExtraction' || out.type === 'documentExtractionResult') {
    if (input.required || input.unique || !blank(input.defaultValue)) fail('文档提取字段不支持必填、禁止重复或默认值设置', path);
    try {
      if (out.type === 'documentExtraction') out.documentExtractionSettings = normalizeSmartExtractionSettings(input.documentExtractionSettings);
      else out.documentExtractionOutputSettings = normalizeSmartExtractionOutputSettings(input.documentExtractionOutputSettings);
    } catch (error) { fail(error.message, path); }
  }
  if (out.type !== 'documentExtraction' && input.documentExtractionSettings !== undefined) fail('文档提取配置只适用于文档提取字段', path);
  if (out.type !== 'documentExtractionResult' && input.documentExtractionOutputSettings !== undefined) fail('文档提取来源只适用于结果字段', path);
  if (input.numberingFormat != null) {
    if (out.type !== 'numbering') fail('仅编号字段可设置编号格式', `${path}.numberingFormat`);
    out.numberingFormat = normalizeNumberingFormat(input.numberingFormat, `${path}.numberingFormat`);
  }
  for (const key of ['required', 'unique']) if (input[key] !== undefined) { if (typeof input[key] !== 'boolean') fail('须为布尔值', `${path}.${key}`); out[key] = input[key]; }
  if (input.width !== undefined) out.width = integer(input.width, 60, 1200, `${path}.width`);
  if (input.maxLength != null) {
    if (!textTypes.has(out.type)) fail('只有文本、长文本或富文本字段可以限制字数', `${path}.maxLength`);
    out.maxLength = integer(input.maxLength, 1, SMART_DOCUMENT_LIMITS.text, `${path}.maxLength`);
  }
  if (input.textLengthLimit != null) {
    const location = `${path}.textLengthLimit`;
    if (!textTypes.has(out.type)) fail('只有文本、长文本或富文本字段可以限制字数', location);
    if (out.maxLength != null) fail('只能设置一种字数限制', location);
    out.textLengthLimit = normalizeTextLengthLimit(input.textLengthLimit, location);
  }
  if (input.numberFormat != null) {
    const location = `${path}.numberFormat`;
    if (out.type !== 'number') fail('仅数字字段可设置数字格式', location);
    const { decimalPlaces, useGrouping } = object(input.numberFormat, ['decimalPlaces', 'useGrouping'], location);
    if (typeof useGrouping !== 'boolean') fail('须为布尔值', `${location}.useGrouping`);
    out.numberFormat = { decimalPlaces: integer(decimalPlaces, 0, 9, `${location}.decimalPlaces`), useGrouping };
  }
  if (input.timeFormat != null) {
    const formats = metadataTimeTypes.has(out.type) ? SMART_METADATA_TIME_FORMATS : out.type === 'time' ? SMART_TIME_FORMATS : [];
    if (!formats.includes(input.timeFormat)) fail('不支持的时间格式', `${path}.timeFormat`);
    out.timeFormat = input.timeFormat;
  }
  if (input.currencyFormat != null) {
    const location = `${path}.currencyFormat`;
    if (out.type !== 'currency') fail('只有货币字段可设置货币类型', location);
    const { code, decimalPlaces } = object(input.currencyFormat, ['code', 'decimalPlaces'], location);
    if (typeof code !== 'string' || !own(SMART_CURRENCIES, code)) fail('不支持的货币类型', `${location}.code`);
    out.currencyFormat = { code, decimalPlaces: integer(decimalPlaces, 0, SMART_CURRENCY_MAX_PRECISION, `${location}.decimalPlaces`) };
  }
  if (input.percentPrecision != null) {
    if (out.type !== 'percent') fail('只有百分比字段可设置百分数精度', `${path}.percentPrecision`);
    out.percentPrecision = integer(input.percentPrecision, 0, 4, `${path}.percentPrecision`);
  }
  if (input.numericRange != null) out.numericRange = normalizeSmartNumericRange(out.type, input.numericRange);
  if (input.progressRange != null) {
    if (out.type !== 'progress') fail('只有进度字段可以设置进度数值范围', `${path}.progressRange`);
    out.progressRange = normalizeSmartProgressRange(input.progressRange);
  }
  if (input.dateRange != null) {
    if (out.type !== 'date') fail('只有日期字段可以限制日期范围', `${path}.dateRange`);
    out.dateRange = normalizeSmartTemporalRange('date', input.dateRange);
  }
  if (input.timeRange != null) {
    if (out.type !== 'time') fail('只有时间字段可以限制时间范围', `${path}.timeRange`);
    out.timeRange = normalizeSmartTemporalRange('time', input.timeRange);
  }
  if (input.ratingMaximum != null) {
    if (out.type !== 'rating') fail('只有等级字段可设置等级数量', `${path}.ratingMaximum`);
    out.ratingMaximum = integer(input.ratingMaximum, 1, SMART_RATING_MAXIMUM, `${path}.ratingMaximum`);
  }
  if (input.barcodeScanOnly !== undefined) {
    const location = `${path}.barcodeScanOnly`;
    if (out.type !== 'barcode') fail('只有条码字段可设置扫码录入', location);
    if (typeof input.barcodeScanOnly !== 'boolean') fail('须为布尔值', location);
    out.barcodeScanOnly = input.barcodeScanOnly;
  }
  if (out.type === 'address') out.addressSettings = normalizeSmartAddressSettings(input.addressSettings ?? undefined);
  else if (input.addressSettings != null) fail('只有地址字段可设置地址层级和预设地区', path);
  if (input.dateFormat != null) {
    const location = `${path}.dateFormat`;
    if (out.type !== 'date' && !metadataTimeTypes.has(out.type)) fail('仅日期、创建时间和最后修改时间可设置日期格式', location);
    if (out.timeFormat) fail('日期格式与仅显示时间的格式只能选择一种', location);
    const { pattern, showWeekday, showTime, showSeconds, markRestDays } = object(input.dateFormat, ['pattern', 'showWeekday', 'showTime', 'showSeconds', 'markRestDays'], location);
    if (!SMART_DATE_FORMATS.includes(pattern)) fail('不支持的日期格式', `${location}.pattern`);
    out.dateFormat = { pattern };
    if (out.type === 'date') {
      if (typeof showWeekday !== 'boolean') fail('须为布尔值', `${location}.showWeekday`);
      out.dateFormat.showWeekday = showWeekday;
    } else if (showWeekday !== undefined && showWeekday !== false) fail('元信息时间不支持显示星期', `${location}.showWeekday`);
    if (showTime !== undefined) {
      if (typeof showTime !== 'boolean') fail('须为布尔值', `${location}.showTime`);
      out.dateFormat.showTime = showTime;
    }
    if (showSeconds !== undefined) {
      if (typeof showSeconds !== 'boolean') fail('须为布尔值', `${location}.showSeconds`);
      out.dateFormat.showSeconds = showSeconds;
    }
    if (markRestDays !== undefined) {
      if (out.type !== 'date') fail('只有日期字段的面板可标记休息日', location);
      if (typeof markRestDays !== 'boolean') fail('须为布尔值', `${location}.markRestDays`);
      out.dateFormat.markRestDays = markRestDays;
    }
  }
  if (input.trackedFieldIds != null) {
    const location = `${path}.trackedFieldIds`;
    if (!metadataScopeTypes.has(out.type)) fail('仅最后修改人和最后修改时间可设置修改范围', location);
    out.trackedFieldIds = list(input.trackedFieldIds, SMART_DOCUMENT_LIMITS.fields, location).map(id => identifier(id, location));
    unique(out.trackedFieldIds, location);
  }
  if (['select', 'multiSelect'].includes(out.type)) {
    const limit = input.retainedChoiceCount === undefined ? SMART_DOCUMENT_LIMITS.choiceOptions
      : integer(input.retainedChoiceCount, SMART_DOCUMENT_LIMITS.choiceOptions + 1, maxDocumentNodes, `${path}.retainedChoiceCount`);
    out.options = list(input.options ?? [], limit, `${path}.options`).map((item, i) => string(item, 256, `${path}.options[${i}]`, true));
    unique(out.options, `${path}.options`);
    if (out.options.length > SMART_DOCUMENT_LIMITS.choiceOptions) out.retainedChoiceCount = out.options.length;
    if (input.retainUnlistedChoices !== undefined) {
      if (input.retainUnlistedChoices !== true) fail('旧版选项标记无效', `${path}.retainUnlistedChoices`);
      out.retainUnlistedChoices = true;
    }
  }
  else if (input.options !== undefined) fail('只有选项字段可以设置选项', `${path}.options`);
  else if (input.retainedChoiceCount !== undefined || input.retainUnlistedChoices !== undefined) fail('仅选项字段可保留旧版选项', path);
  if (input.choiceReference != null) {
    const location = `${path}.choiceReference`;
    if (!supportsChoiceReference(out.type)) fail('引用选项只能设置在单选项或多选项字段', location);
    const { tableId, fieldId, mode = 'all', rules = [] } = object(input.choiceReference, ['tableId', 'fieldId', 'mode', 'rules'], location);
    if (!['all', 'any'].includes(mode)) fail('引用选项条件须匹配所有或任一条件', location);
    const filters = list(rules, SMART_DOCUMENT_LIMITS.conditions, `${location}.rules`).map((rule, index) => {
      const rulePath = `${location}.rules[${index}]`;
      const { sourceFieldId, currentFieldId } = object(rule, ['sourceFieldId', 'currentFieldId'], rulePath);
      return { sourceFieldId: identifier(sourceFieldId, rulePath), currentFieldId: identifier(currentFieldId, rulePath) };
    });
    unique(filters.map(rule => JSON.stringify(rule)), `${location}.rules`, '引用条件不能重复');
    out.choiceReference = { tableId: identifier(tableId, location), fieldId: identifier(fieldId, location), mode, rules: filters };
  }
  if (input.allowAddOptions !== undefined) {
    if (!out.options || typeof input.allowAddOptions !== 'boolean') fail('仅单选和多选字段可设置是否允许填写时添加选项', `${path}.allowAddOptions`);
    out.allowAddOptions = input.allowAddOptions;
  }
  if (input.optionColors !== undefined) {
    if (!out.options) fail('只有选项字段可以设置选项颜色', path);
    const colors = list(input.optionColors, out.retainedChoiceCount ?? SMART_DOCUMENT_LIMITS.choiceOptions, path + '.optionColors');
    const optionNames = new Set(out.options);
    out.optionColors = colors.map(item => {
      object(item, ['value','color'], path + '.optionColors');
      if (!optionNames.has(item.value) || typeof item.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(item.color)) fail('选项不存在或颜色无效', path + '.optionColors');
      return {value:item.value,color:item.color};
    });
    unique(out.optionColors.map(item=>item.value), path + '.optionColors');
  }
  if (input.multipleContacts !== undefined) {
    if (out.type !== 'contact' || typeof input.multipleContacts !== 'boolean') fail('仅联系人字段可设置是否多选', path);
    out.multipleContacts = input.multipleContacts;
  }
  if (input.noticeNewContact !== undefined) {
    if (out.type !== 'contact' || typeof input.noticeNewContact !== 'boolean') fail('仅联系人字段可用布尔值设置新增联系人通知', `${path}.noticeNewContact`);
    out.noticeNewContact = input.noticeNewContact;
  }
  if (input.personInfoSettings != null) {
    if (!isSmartPersonInfoSource(out)) fail('人员信息扩展须用于单选联系人或创建人字段', `${path}.personInfoSettings`);
    try { out.personInfoSettings = normalizeSmartPersonInfoSettings(input.personInfoSettings); }
    catch (error) { fail(error.message, `${path}.personInfoSettings`); }
  }
  if (out.type === 'personInfoResult') {
    if (input.required || input.unique || !blank(input.defaultValue)) fail('人员信息扩展列不支持必填、禁止重复或默认值设置', path);
    try { out.personInfoOutputSettings = normalizeSmartPersonInfoOutputSettings(input.personInfoOutputSettings); }
    catch (error) { fail(error.message, `${path}.personInfoOutputSettings`); }
  } else if (input.personInfoOutputSettings !== undefined) fail('人员信息来源只适用于扩展列', `${path}.personInfoOutputSettings`);
  if (input.recordLinkSettings != null) {
    const location = `${path}.recordLinkSettings`;
    if (out.type !== 'recordLink') fail('只有关联字段可设置来源', location);
    const { tableId, sourceResourceId, wpsSource, viewId, multiple, mode, rules, reciprocalFieldId, filter, displayFieldIds, sourceDeleted } = object(input.recordLinkSettings,
      ['tableId', 'sourceResourceId', 'wpsSource', 'viewId', 'multiple', 'mode', 'rules', 'reciprocalFieldId', 'filter', 'displayFieldIds', 'sourceDeleted'], location);
    if (typeof multiple !== 'boolean') fail('须为布尔值', `${location}.multiple`);
    out.recordLinkSettings = { tableId: identifier(tableId, `${location}.tableId`), multiple };
    if (sourceDeleted !== undefined) {
      if (sourceDeleted !== true || sourceResourceId !== undefined || wpsSource !== undefined) fail('关联字段的来源删除状态无效', location);
      out.recordLinkSettings.sourceDeleted = true;
    }
    if (wpsSource !== undefined) {
      if (reciprocalFieldId !== undefined) fail('WPS 云文件不支持双向关联', location);
      let source;
      try { source = normalizeSmartWpsRelationSource(wpsSource); }
      catch (error) { fail(error.message, `${location}.wpsSource`); }
      const id = smartWpsRelationSourceId(source);
      if (sourceResourceId !== undefined && sourceResourceId !== id) fail('来源标识与 WPS 云文件不匹配', `${location}.sourceResourceId`);
      out.recordLinkSettings.sourceResourceId = id;
      out.recordLinkSettings.wpsSource = source;
    } else if (sourceResourceId !== undefined) {
      if (reciprocalFieldId !== undefined) fail('跨文件关联不支持双向关联', location);
      out.recordLinkSettings.sourceResourceId = identifier(sourceResourceId, `${location}.sourceResourceId`);
    }
    if (viewId !== undefined) out.recordLinkSettings.viewId = identifier(viewId, `${location}.viewId`);
    if (displayFieldIds !== undefined) {
      const displayPath = `${location}.displayFieldIds`;
      if (mode === 'automatic') fail('只有手动关联可以指定选择记录时显示的字段', displayPath);
      const ids = list(displayFieldIds, SMART_DOCUMENT_LIMITS.fields, displayPath)
        .map((id, index) => identifier(id, `${displayPath}[${index}]`));
      out.recordLinkSettings.displayFieldIds = [...new Set(ids)];
    }
    if (filter !== undefined) {
      if (mode === 'automatic') fail('只有手动关联可以按条件指定记录范围', location);
      if (viewId !== undefined) fail('按条件指定记录范围与来源视图不能同时设置', location);
      object(filter, ['mode', 'rules'], `${location}.filter`);
      if (!['all', 'any'].includes(filter.mode)) fail('条件组合须为 all 或 any', `${location}.filter.mode`);
      out.recordLinkSettings.filter = { mode: filter.mode,
        rules: normalizeComparisonRules(filter.rules, `${location}.filter.rules`, SMART_RECORD_LINK_FILTER_OPERATORS, SMART_DOCUMENT_LIMITS.conditions, 1) };
    }
    if (reciprocalFieldId !== undefined) {
      if (mode === 'automatic') fail('双向关联只支持手动选择记录', location);
      out.recordLinkSettings.reciprocalFieldId = identifier(reciprocalFieldId, `${location}.reciprocalFieldId`);
    }
    if (mode === 'automatic') {
      if (!multiple) fail('自动匹配可产生多条关联记录', location);
      if (out.required || out.unique || !blank(input.defaultValue)) fail('自动匹配字段不支持必填、禁止重复或默认值设置', location);
      out.recordLinkSettings.mode = mode;
      out.recordLinkSettings.rules = normalizeAutomaticLinkRules(rules, `${location}.rules`);
    } else if ((mode !== undefined && mode !== 'manual') || rules !== undefined) {
      fail('关联方式或匹配条件无效', location);
    }
  }
  if (isSmartLookupField(out)) {
    if (out.required || out.unique || !blank(input.defaultValue)) fail('查找引用不支持必填、禁止重复或默认值设置', path);
    out.lookupSettings = normalizeLookupSettings(input.lookupSettings, `${path}.lookupSettings`, out.type === 'statistic');
  } else if (input.lookupSettings != null) fail('只有查找引用和统计字段可以设置来源', `${path}.lookupSettings`);
  if (out.type === 'formula') {
    const limit = typeof input.formula === 'string' && /#REF!/i.test(input.formula) ? SMART_FORMULA_STORAGE_LENGTH : SMART_DOCUMENT_LIMITS.formula;
    const formula = string(input.formula, limit, `${path}.formula`);
    out.formula = formula.trim() ? formula : '';
    if (out.formula) parseSmartFormula(out.formula);
  }
  else if (input.formula !== undefined) fail('只有公式字段可以设置公式', `${path}.formula`);
  if (input.formulaEditorMode != null) {
    if (out.type !== 'formula' || !['simple', 'advanced'].includes(input.formulaEditorMode)) {
      fail('公式编辑方式无效', `${path}.formulaEditorMode`);
    }
    out.formulaEditorMode = input.formulaEditorMode;
  }
  if (input.formulaResultFormat != null) {
    if (out.type !== 'formula') fail('只有公式字段可以设置公式结果格式', `${path}.formulaResultFormat`);
    out.formulaResultFormat = normalizeSmartFormulaResultFormat(input.formulaResultFormat, `${path}.formulaResultFormat`);
  }
  if (input.defaultValue !== undefined) { const value = fieldValue(out, input.defaultValue, `${path}.defaultValue`); if (readonlyTypes.has(out.type) && value !== null) fail('只读字段不支持默认值', path); out.defaultValue = readonlyTypes.has(out.type) ? null : coerceSmartValue(out, value); }
  if (out.type === 'address' && out.defaultValue != null) {
    try { assertSmartAddressSettings(out.defaultValue, out.addressSettings); }
    catch (error) { fail(`地址默认值：${error.message}`, path); }
  }
  if (out.choiceReference && out.defaultValue != null && [].concat(out.defaultValue).some(label => !out.options.includes(label))) {
    fail('保留的本地默认值须来自本地选项', `${path}.defaultValue`);
  }
  const defaultRangeIssue = smartFieldRangeIssue(out, out.defaultValue);
  if (defaultRangeIssue) fail(`默认值${defaultRangeIssue.message}`, `${path}.defaultValue`);
  if (input.dateDefault != null) {
    if (out.type !== 'date' || input.dateDefault !== 'recordCreated') fail('不支持的日期默认值选项', `${path}.dateDefault`);
    if (out.defaultValue != null) fail('指定日期和添加记录的日期不能同时作为默认值', `${path}.dateDefault`);
    out.dateDefault = input.dateDefault;
  }
  if (input.contactDefault != null) {
    if (out.type !== 'contact' || input.contactDefault !== 'recordCreator') fail('不支持的联系人默认值选项', `${path}.contactDefault`);
    if (out.defaultValue != null) fail('指定人和添加此记录的人不能同时作为默认值', `${path}.contactDefault`);
    out.contactDefault = input.contactDefault;
  }
  return out;
}
export const FLOW_POSITION_LIMIT = 2_000_000; // Holds even 5,000 nodes in a single chain.
const optionKeys = ['flowFieldId', 'flowDirection', 'flowEmbeds', 'flowPositions', 'hiddenFieldIds', 'fieldOrder', 'fieldGroups', 'columnWidths', 'headerColors', 'freezeThroughFieldId', 'filters', 'filterMode', 'sorts', 'autoSort', 'recordOrder', 'groups', 'rowHeight', 'titleFieldId', 'groupFieldId', 'dateFieldId', 'startFieldId', 'endFieldId', 'coverFieldId', 'showFieldNames', 'conditionalFormats', 'summaries', 'timelineColor', 'shadeWeekends', 'calendarLayout'];
const titleColorPattern = /^#[0-9a-fA-F]{6}$/;
const isOperandObject = value => value !== null && typeof value === 'object';
const hasTypedPersonOperand = value => Array.isArray(value) ? value.some(isOperandObject) : isOperandObject(value);
const contactViewerOperators = ['eq', 'ne', 'in', 'notIn'];
export const isSmartContactViewerOperand = value => value?.currentViewer === true;
export const supportsSmartContactViewerFilter = (field, operator) => field?.type === 'contact'
  && contactViewerOperators.includes(operator);

function normalizeConditionValue(value, fieldType, operator, path, arrayLimit) {
  if (!hasTypedPersonOperand(value)) return scalar(value, path, arrayLimit);
  if (!personMetadataTypes.has(fieldType)) fail('账号条件只能用于创建人或最后修改人', path);
  const personOperand = (item, itemPath) => {
    object(item, ['personId'], itemPath);
    return { personId: string(item.personId, SMART_DOCUMENT_LIMITS.title, `${itemPath}.personId`, true) };
  };
  if (['eq', 'ne'].includes(operator)) return personOperand(value, path);
  if (!['in', 'notIn'].includes(operator)) fail('账号条件须使用等于、不等于或指定值', path);
  return list(value, SMART_DOCUMENT_LIMITS.options, path).map((item, i) => {
    const itemPath = `${path}[${i}]`;
    return isOperandObject(item) ? personOperand(item, itemPath) : string(item, SMART_DOCUMENT_LIMITS.title, itemPath);
  });
}

function normalizeDateValueFilter(value, path) {
  if (value === undefined) fail('请先选择日期值', path);
  if (value?.all === true) {
    object(value, ['all'], path);
    return { all: true };
  }
  object(value, ['dates', 'includeEmpty'], path);
  if (typeof value.includeEmpty !== 'boolean') fail('是否包含空白须为布尔值', `${path}.includeEmpty`);
  const dates = list(value.dates, SMART_DOCUMENT_LIMITS.records, `${path}.dates`).slice();
  if (!dates.length && !value.includeEmpty) fail('请至少选择一个日期值或空白', path);
  if (!dates.every(isSmartDateValuePrefix)) fail('须填写有效的日期或日期时间', `${path}.dates`);
  unique(dates, `${path}.dates`, '日期值不能重复');
  return { dates: dates.sort(), includeEmpty: value.includeEmpty };
}

function normalizeFilterCondition(entry, fieldsById, path, kind) {
  const conditional = kind === 'conditionalFormats';
  object(entry, conditional ? ['id', 'fieldId', 'operator', 'value', 'color', 'target'] : ['fieldId', 'operator', 'value'], path);
  const rangeFilter = kind === 'filters' && entry.operator === 'between';
  const buttonRange = kind === 'buttonTrigger' && entry.operator === 'between';
  const dateValueFilter = kind === 'filters' && entry.operator === 'dateValues';
  if (!rangeFilter && !buttonRange && !dateValueFilter && !own(SMART_FILTER_OPERATORS, entry.operator)) fail('不支持的条件运算符', path);
  const fieldId = identifier(entry.fieldId, path);
  const field = fieldsById.get(fieldId);
  if (!field) fail('引用的字段不存在', path);
  const valueType = field.type === 'ocrResult' ? smartOcrOutputType(field)
    : field.type === 'documentExtractionResult' ? smartExtractionOutputType(field) : field.type;
  const result = { fieldId, operator: entry.operator };
  const choiceList = ['in', 'notIn'].includes(entry.operator) && ['select', 'multiSelect'].includes(valueType)
    || ['eq', 'ne'].includes(entry.operator) && valueType === 'multiSelect';
  if (dateValueFilter) {
    if (!supportsSmartDateValueFilter(field)) fail('指定日期值仅用于日期视图筛选', path);
    result.value = normalizeDateValueFilter(entry.value, `${path}.value`);
  } else if (rangeFilter || buttonRange) {
    if (buttonRange && field.type !== 'number') fail('按钮的「介于」条件仅支持数字字段', path);
    const valuePath = `${path}.value`;
    const bounds = object(entry.value, ['min', 'max'], valuePath);
    if (field.type === 'number') {
      const { min, max } = bounds;
      if ((min !== null && !Number.isFinite(min)) || (max !== null && !Number.isFinite(max))) {
        fail('介于范围的下限和上限须各填写有效数字或设为空值', valuePath);
      }
      result.value = { min, max };
    } else if (supportsSmartDateRangeFilter(field)) {
      const { min, max } = normalizeSmartTemporalRange('date', { kind: 'between', ...bounds });
      result.value = { min, max };
    } else if (supportsSmartNumericViewRange(field)) result.value = normalizeSmartNumericBounds(bounds);
    else fail('所选字段不支持使用「介于」筛选', path);
  } else if (isOperandObject(entry.value) && own(entry.value, 'currentViewer')) {
    if (!['filters', 'buttonTrigger', 'buttonCondition'].includes(kind)
      || !supportsSmartContactViewerFilter(field, entry.operator) || !isSmartContactViewerOperand(entry.value)) {
      fail('当前登录人仅用于联系人的视图筛选和按钮精确条件', `${path}.value`);
    }
    object(entry.value, ['currentViewer'], `${path}.value`);
    result.value = { currentViewer:true };
  } else if (isOperandObject(entry.value) && own(entry.value, 'relativeDate')) {
    if (kind !== 'filters' || !isSmartRelativeDateOperand(entry.value)
      || !supportsSmartRelativeDateFilter(field, entry.operator, entry.value.relativeDate)) {
      fail('相对日期仅用于支持该选项的日期视图筛选', `${path}.value`);
    }
    object(entry.value, ['relativeDate'], `${path}.value`);
    result.value = { relativeDate: entry.value.relativeDate };
  } else if (kind === 'buttonTrigger' && entry.operator === 'in' && ['text', 'longText', 'number'].includes(field.type) && Array.isArray(entry.value)) {
    const valuePath = `${path}.value`;
    const itemLimit = field.type === 'number' ? SMART_DOCUMENT_LIMITS.title : SMART_DOCUMENT_LIMITS.text;
    result.value = list(entry.value, SMART_DOCUMENT_LIMITS.records, valuePath)
      .map((item, index) => string(item, itemLimit, `${valuePath}[${index}]`));
  } else if (entry.value !== undefined) {
    result.value = normalizeConditionValue(entry.value, valueType, entry.operator, `${path}.value`,
      choiceList ? SMART_DOCUMENT_LIMITS.choiceOptions : SMART_DOCUMENT_LIMITS.options);
  } else if (!['empty', 'notEmpty'].includes(entry.operator)) fail('条件缺少比较值', path);
  if (conditional) {
    result.id = identifier(entry.id, `${path}.id`);
    if (!/^#[0-9a-fA-F]{6}$/.test(entry.color)) fail('颜色须为六位十六进制值', path);
    result.color = entry.color;
    result.target = entry.target ?? 'cell';
    if (!['cell', 'row'].includes(result.target)) fail('条件格式目标无效', path);
  }
  return result;
}

const exactChoiceFilterOperators = new Set(['eq', 'ne', 'in', 'notIn']);
function normalizeActionConditions(field, settings, fieldsById, path, description, { allowFieldSource = false, allowFindResult = false, kind } = {}) {
  if (!settings.conditions) return;
  settings.conditions = list(settings.conditions, SMART_DOCUMENT_LIMITS.conditions, path).map((entry, index) => {
    const rulePath = `${path}[${index}]`;
    if (allowFindResult && entry?.findStep !== undefined) return entry;
    const fieldSource = allowFieldSource && entry?.sourceFieldId !== undefined;
    const rule = fieldSource ? entry : normalizeFilterCondition(entry, fieldsById, rulePath, kind);
    if (rule.fieldId === field?.id) fail(`${description}条件不能引用自身`, rulePath);
    if (fieldSource) return rule;
    const source = fieldsById.get(rule.fieldId);
    if (source.options && !source.choiceReference && !source.retainUnlistedChoices && exactChoiceFilterOperators.has(rule.operator) && !blank(rule.value)) {
      const values = Array.isArray(rule.value) ? rule.value : [rule.value];
      if (values.some(value => !source.options.includes(value))) fail(`${description}条件引用的选项不存在，请先调整条件`, rulePath);
    }
    return rule;
  });
}

function normalizeFieldGroups(input, options, fields, ref, path) {
  const limit = SMART_DOCUMENT_LIMITS.fields - 1;
  const groups = list(input, limit, path).map((group, index) => {
    const groupPath = `${path}[${index}]`;
    object(group, ['id', 'title', 'fieldIds', 'collapsed', 'headerColor'], groupPath);
    const id = identifier(group.id, `${groupPath}.id`);
    const title = string(group.title, SMART_DOCUMENT_LIMITS.title, `${groupPath}.title`, true);
    const membersPath = `${groupPath}.fieldIds`;
    const fieldIds = list(group.fieldIds, limit, membersPath, 1).map(id => ref(id, membersPath));
    if (fieldIds.includes(fields[0]?.id)) fail('主字段不能加入编组', membersPath);
    if (group.collapsed !== undefined && typeof group.collapsed !== 'boolean') fail('收起状态须为布尔值', groupPath);
    const { headerColor } = group;
    if (headerColor !== undefined && (typeof headerColor !== 'string' || !titleColorPattern.test(headerColor))) {
      fail('编组标题颜色须为 #RRGGBB 格式', `${groupPath}.headerColor`);
    }
    return { id, title, fieldIds, ...(group.collapsed ? { collapsed: true } : {}), ...(headerColor ? { headerColor } : {}) };
  });
  if (!groups.length) return;
  unique(groups.map(group => group.id), path, '编组标识不能重复');
  unique(groups.flatMap(group => group.fieldIds), path, '编组中的字段不能重复');

  // Place each group as a continuous block at its first field's position.
  const order = [...new Set([...(options.fieldOrder ?? []), ...fields.map(field => field.id)])];
  const owners = new Map(groups.flatMap(group => group.fieldIds.map(id => [id, group])));
  const members = new Map(groups.map(group => [group.id, []]));
  for (const id of order) {
    const group = owners.get(id);
    if (group) members.get(group.id).push(id);
  }
  for (const group of groups) group.fieldIds = members.get(group.id);
  options.fieldGroups = groups;
  options.fieldOrder = order.flatMap(id => {
    const group = owners.get(id);
    return !group ? [id] : group.fieldIds[0] === id ? group.fieldIds : [];
  });
}

export function normalizeSmartViewOptions(input = {}, fields = [], path = 'view.options', recordIds) {
  object(input, optionKeys, path); const out = {}, byId = new Map(fields.map(field => [field.id, field]));
  const ref = (value, p) => { identifier(value, p); if (!byId.has(value)) fail('引用的字段不存在', p); return value; };
  for (const key of ['hiddenFieldIds', 'fieldOrder']) if (input[key] !== undefined) { out[key] = list(input[key], 100, `${path}.${key}`).map(value => ref(value, `${path}.${key}`)); unique(out[key], `${path}.${key}`); }
  if (input.fieldGroups !== undefined) normalizeFieldGroups(input.fieldGroups, out, fields, ref, `${path}.fieldGroups`);
  if (input.columnWidths !== undefined) { object(input.columnWidths, null, `${path}.columnWidths`); out.columnWidths = {}; for (const [id, size] of Object.entries(input.columnWidths)) out.columnWidths[ref(id, `${path}.columnWidths`)] = integer(size, 60, 1200, `${path}.columnWidths.${id}`); }
  if (input.freezeThroughFieldId !== undefined && input.freezeThroughFieldId !== '') out.freezeThroughFieldId = ref(input.freezeThroughFieldId, `${path}.freezeThroughFieldId`);
  if (input.headerColors !== undefined) {
    const colorPath = `${path}.headerColors`;
    object(input.headerColors, null, colorPath);
    out.headerColors = {};
    for (const [id, color] of Object.entries(input.headerColors)) {
      if (typeof color !== 'string' || !titleColorPattern.test(color)) fail('字段标题颜色须为 #RRGGBB 格式', colorPath);
      out.headerColors[ref(id, colorPath)] = color;
    }
  }
  for (const key of ['titleFieldId', 'groupFieldId', 'dateFieldId', 'startFieldId', 'endFieldId', 'coverFieldId']) if (input[key] !== undefined && input[key] !== '') {
    const id = ref(input[key], `${path}.${key}`); if (['dateFieldId', 'startFieldId', 'endFieldId'].includes(key) && byId.get(id).type !== 'date') fail('日期映射须使用日期字段', `${path}.${key}`); out[key] = id;
  }
  for (const key of ['sorts', 'groups']) if (input[key] !== undefined) {
    const allowed = key === 'sorts' ? ['fieldId', 'direction', 'optionOrder'] : ['fieldId', 'direction'];
    out[key] = list(input[key], 100, `${path}.${key}`).map((entry, i) => {
      const p = `${path}.${key}[${i}]`;
      object(entry, allowed, p);
      const direction = entry.direction ?? 'asc', fieldId = ref(entry.fieldId, p);
      if (!['asc', 'desc'].includes(direction)) fail('方向须为 asc 或 desc', p);
      if (entry.optionOrder !== undefined && typeof entry.optionOrder !== 'boolean') fail('选项顺序设置须为布尔值', p);
      return { fieldId, direction, ...(entry.optionOrder && byId.get(fieldId).type === 'select' && !byId.get(fieldId).choiceReference ? { optionOrder: true } : {}) };
    });
    unique(out[key].map(entry => entry.fieldId), `${path}.${key}`);
  }
  if (input.autoSort !== undefined) {
    if (typeof input.autoSort !== 'boolean') fail('自动排序设置须为布尔值', `${path}.autoSort`);
    out.autoSort = input.autoSort;
  }
  if (input.flowFieldId !== undefined) out.flowFieldId = input.flowFieldId === '' ? '' : ref(input.flowFieldId, path + '.flowFieldId');
  if (input.flowDirection !== undefined) {
    if (!['predecessors', 'successors'].includes(input.flowDirection)) fail('依赖方向无效', path);
    out.flowDirection = input.flowDirection;
  }
  if (input.flowPositions !== undefined) {
    const location = path + '.flowPositions';
    const points = list(input.flowPositions, SMART_DOCUMENT_LIMITS.records, location).map((item, index) => {
      const p = location + '[' + index + ']';
      object(item, ['recordId', 'x', 'y'], p);
      const recordId = identifier(item.recordId, p + '.recordId');
      if (recordIds && !recordIds.has(recordId)) fail('流程图位置引用的记录不存在', p);
      return { recordId, x: integer(item.x, -FLOW_POSITION_LIMIT, FLOW_POSITION_LIMIT, p + '.x'),
        y: integer(item.y, -FLOW_POSITION_LIMIT, FLOW_POSITION_LIMIT, p + '.y') };
    });
    unique(points.map(item => item.recordId), location, '任务位置不能重复');
    if (points.length) out.flowPositions = points;
  }
  if (input.flowEmbeds !== undefined) {
    const location = path + '.flowEmbeds';
    out.flowEmbeds = list(input.flowEmbeds, 1000, location).map((item, index) => {
      const p = location + '[' + index + ']';
      const source = item?.resourceId !== undefined ? ['resourceId'] : [item?.pageId !== undefined ? 'pageId' : 'homeModuleId', 'blockId'];
      const keys = ['recordId', ...source];
      object(item, keys, p);
      const entry = Object.fromEntries(keys.map(key => [key, identifier(item[key], p + '.' + key)]));
      if (recordIds && !recordIds.has(entry.recordId)) fail('嵌入组件引用的记录不存在', p);
      return entry;
    });
    unique(out.flowEmbeds.map(item => JSON.stringify(item)), location, '任务组件不能重复');
  }
  if (input.recordOrder !== undefined) {
    const orderPath = `${path}.recordOrder`;
    out.recordOrder = list(input.recordOrder, SMART_DOCUMENT_LIMITS.records, orderPath).map((value, index) => {
      const itemPath = `${orderPath}[${index}]`;
      const id = identifier(value, itemPath);
      if (recordIds && !recordIds.has(id)) fail('引用的记录不存在', itemPath);
      return id;
    });
    unique(out.recordOrder, orderPath, '记录标识不能重复');
  }
  for (const key of ['filters', 'conditionalFormats']) if (input[key] !== undefined) {
    const conditional = key === 'conditionalFormats';
    const rulesPath = `${path}.${key}`;
    out[key] = list(input[key], SMART_DOCUMENT_LIMITS.conditions, rulesPath).map((entry, index) =>
      normalizeFilterCondition(entry, byId, `${rulesPath}[${index}]`, key));
    if (conditional) unique(out[key].map(entry => entry.id), rulesPath);
  }
  if (input.filterMode !== undefined) { if (!['and', 'or'].includes(input.filterMode)) fail('筛选模式须为 and 或 or', path); out.filterMode = input.filterMode; }
  if (input.rowHeight !== undefined) { if (!['compact', 'standard', 'comfortable', 'extra'].includes(input.rowHeight)) fail('不支持的行高', path); out.rowHeight = input.rowHeight; }
  if (input.timelineColor !== undefined && input.timelineColor !== '') {
    if (typeof input.timelineColor !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(input.timelineColor)) fail('时间轴颜色须为 #RRGGBB 格式', `${path}.timelineColor`);
    out.timelineColor = input.timelineColor;
  }
  if (input.shadeWeekends !== undefined) {
    if (typeof input.shadeWeekends !== 'boolean') fail('周末着色设置须为布尔值', `${path}.shadeWeekends`);
    out.shadeWeekends = input.shadeWeekends;
  }
  if (input.calendarLayout !== undefined && input.calendarLayout !== '') {
    if (input.calendarLayout !== 'weekBars') fail('不支持的日历布局', `${path}.calendarLayout`);
    out.calendarLayout = input.calendarLayout;
  }
  if (input.showFieldNames !== undefined) { if (typeof input.showFieldNames !== 'boolean') fail('字段名设置须为布尔值', path); out.showFieldNames = input.showFieldNames; }
  if (input.summaries !== undefined) { object(input.summaries, null, `${path}.summaries`); out.summaries = {}; for (const [id, aggregate] of Object.entries(input.summaries)) { ref(id, path); if (!['none', 'count', 'filled', 'sum', 'average', 'min', 'max'].includes(aggregate)) fail('不支持的汇总方式', path); out.summaries[id] = aggregate; } }
  return out;
}
/** Return actionable errors without mutating a user's pending input. */
export function validateSmartRecord(table, values, {
  recordId, requireAll = false, recordIds, previousValues, recordLinksToRetain = previousValues, checkAddressSettings = true,
} = {}) {
  object(values, null, 'record.values'); const issues = [], fields = new Map(table.fields.map(field => [field.id, field]));
  for (const id of Object.keys(values)) if (!fields.has(id)) issues.push({ fieldId: id, code: 'field', message: '字段不存在' });
  for (const field of table.fields) {
    if (readonlyTypes.has(field.type) || !requireAll && !own(values, field.id)) continue;
    const input = values[field.id];
    if (blank(input)) { if (field.required && !field.recordLinkSettings?.sourceDeleted) issues.push({ fieldId: field.id, code: 'required', message: `${field.title}为必填项` }); continue; }
    let value;
    try { value = coerceSmartValue(field, input, previousValues?.[field.id], recordLinksToRetain?.[field.id]); } catch (error) { issues.push({ fieldId: field.id, code: field.type === 'date' ? 'date' : ['select', 'multiSelect'].includes(field.type) ? 'option' : 'type', message: `${field.title}：${error.message}` }); continue; }
    if (value === null) {
      if (field.required) issues.push({ fieldId: field.id, code: 'required', message: `${field.title}为必填项` });
      continue;
    }
    const rangeIssue = value !== previousValues?.[field.id] && smartFieldRangeIssue(field, value);
    if (rangeIssue) issues.push({ fieldId: field.id, code: rangeIssue.code, message: `${field.title}：${rangeIssue.message}` });
    if (field.type === 'address' && checkAddressSettings && !sameSmartAddressValue(value, previousValues?.[field.id])) {
      try { assertSmartAddressSettings(value, field.addressSettings); }
      catch (error) { issues.push({ fieldId: field.id, code: 'address', message: `${field.title}：${error.message}` }); }
    }
    // Cross-table links are checked against the complete document after each operation.
    if (field.type === 'recordLink' && localRecordLinkTableId(field, table.id) === table.id) {
      recordIds ??= new Set(table.records.map(record => record.id));
      if (value.some(id => id !== recordId && !recordIds.has(id))) {
        issues.push({ fieldId: field.id, code: 'recordLink', message: `${field.title}包含数据表中不存在的关联记录` });
        continue;
      }
    }
    if (field.unique && table.records.some(record => record.id !== recordId && !blank(record.values[field.id]) && uniqueFieldValue(field, record.values[field.id]) === uniqueFieldValue(field, value))) issues.push({ fieldId: field.id, code: 'unique', message: `${field.title}不能重复` });
  }
  return issues;
}
function normalizeTableNumbering(input = {}, table, recordIds, path) {
  const fieldIds = table.fields.filter(field => field.type === 'numbering').map(field => field.id);
  object(input, fieldIds, path);
  if (!fieldIds.length) return;
  return Object.fromEntries(fieldIds.map(fieldId => {
    if (!own(input, fieldId)) return [fieldId, {
      last: table.records.length,
      assignments: Object.fromEntries(table.records.map((record, index) => [record.id, index + 1])),
    }];
    const location = `${path}.${fieldId}`;
    const { last, assignments } = object(input[fieldId], ['last', 'assignments'], location);
    integer(last, 0, Number.MAX_SAFE_INTEGER, `${location}.last`);
    const entries = Object.entries(object(assignments, null, `${location}.assignments`));
    if (entries.length !== recordIds.size) fail('编号记录不完整或包含不存在的记录', location);
    const values = new Set();
    for (const [id, value] of entries) {
      if (!recordIds.has(id)) fail('编号引用的记录不存在', location);
      integer(value, 1, last, `${location}.assignments.${id}`);
      if (values.has(value)) fail('序号不能重复', location);
      values.add(value);
    }
    return [fieldId, { last, assignments: Object.fromEntries(entries) }];
  }));
}
function normalizeSmartPrintFields(input, path, fieldIds) {
  const fields = list(input, SMART_DOCUMENT_LIMITS.fields, path).map((entry, index) => {
    const entryPath = `${path}[${index}]`;
    object(entry, ['fieldId', 'label'], entryPath);
    const fieldId = identifier(entry.fieldId, `${entryPath}.fieldId`);
    if (fieldIds && !fieldIds.has(fieldId)) fail('打印模板字段不存在', `${entryPath}.fieldId`);
    return { fieldId, ...(own(entry, 'label') ? { label: string(entry.label, SMART_DOCUMENT_LIMITS.title, `${entryPath}.label`) } : {}) };
  });
  unique(fields.map(entry => entry.fieldId), path);
  return fields;
}

function normalizeSmartPrintCellStyle(input, path) {
  object(input, [...smartPrintCellBooleans, 'align', 'vertical', 'fontFamily', 'fontSize', 'color', 'background'], path);
  const style = {};
  for (const key of smartPrintCellBooleans) {
    if (!own(input, key)) continue;
    if (typeof input[key] !== 'boolean') fail('须为布尔值', `${path}.${key}`);
    style[key] = input[key];
  }
  for (const [key, values] of [
    ['align', smartPrintCellAlignments],
    ['vertical', smartPrintCellVerticalAlignments],
    ['fontFamily', SMART_PRINT_CELL_FONT_FAMILIES],
  ]) {
    if (!own(input, key)) continue;
    if (!values.includes(input[key])) fail('不支持的打印单元格格式', `${path}.${key}`);
    style[key] = input[key];
  }
  for (const key of ['color', 'background']) {
    if (!own(input, key)) continue;
    if (typeof input[key] !== 'string' || !titleColorPattern.test(input[key])) fail('颜色须为 #RRGGBB 格式', `${path}.${key}`);
    style[key] = input[key];
  }
  if (own(input, 'fontSize')) {
    const { minFontSize, maxFontSize } = SMART_PRINT_TEMPLATE_LIMITS;
    style.fontSize = integer(input.fontSize, minFontSize, maxFontSize, `${path}.fontSize`);
  }
  return style;
}

function normalizeSmartPrintDetailRows(input, rowCount, fieldIds, path) {
  const rows = list(input, rowCount, path).map((entry, index) => {
    const location = `${path}[${index}]`;
    object(entry, ['row', 'lastRow', 'linkFieldId'], location);
    const row = integer(entry.row, 0, rowCount - 1, `${location}.row`);
    const lastRow = integer(entry.lastRow, row, rowCount - 1, `${location}.lastRow`);
    const linkFieldId = identifier(entry.linkFieldId, `${location}.linkFieldId`);
    if (!fieldIds.has(linkFieldId)) fail('打印明细的关联字段不存在', `${location}.linkFieldId`);
    return { row, lastRow, linkFieldId };
  }).sort((left, right) => left.row - right.row);
  if (rows.some((entry, index) => index > 0 && entry.row <= rows[index - 1].lastRow)) fail('打印明细区域不能重叠', path);
  return rows;
}

function normalizeSmartPrintCellDetail(input, path) {
  object(input, ['fieldId', 'ordinal'], path);
  if (Object.keys(input).length !== 1 || own(input, 'ordinal') && input.ordinal !== true) {
    fail('须选择一个打印明细字段或明细数据序号', path);
  }
  return input.ordinal ? { ordinal: true } : { fieldId: identifier(input.fieldId, `${path}.fieldId`) };
}

function validateSmartPrintDetailMerges(cells, detailRows, bandByRow, path) {
  const anchorsByRow = new Map();
  for (const cell of cells) {
    if (cell.rowSpan > 1 || bandByRow.get(cell.row)?.row !== cell.row
        || !(cell.text || cell.fieldId || cell.pageNumber || cell.detail)) continue;
    if (!anchorsByRow.has(cell.row)) anchorsByRow.set(cell.row, []);
    anchorsByRow.get(cell.row).push(cell);
  }
  for (const [index, cell] of cells.entries()) {
    const band = bandByRow.get(cell.row);
    const vertical = cell.rowSpan > 1;
    if (!vertical && (!band || band.row === cell.row || !(cell.columnSpan > 1))) continue;
    const right = cell.column + (cell.columnSpan ?? 1);
    const overlaps = source => source.column < right && source.column + (source.columnSpan ?? 1) > cell.column;
    if (vertical) {
      const bottom = cell.row + cell.rowSpan;
      if (detailRows.some(band => band.row < bottom && band.lastRow >= cell.row && anchorsByRow.get(band.row)?.some(overlaps))) {
        fail('纵向合并不能覆盖明细区域的重复单元格', `${path}.cells[${index}].rowSpan`);
      }
      continue;
    }
    for (const source of anchorsByRow.get(band.row) ?? []) {
      if (!overlaps(source)) continue;
      const sourceRight = source.column + (source.columnSpan ?? 1);
      if (source.column !== cell.column || sourceRight !== right) {
        fail('明细预留行的横向合并须与明细原型行的内容对齐', `${path}.cells[${index}].columnSpan`);
      }
    }
  }
}

export function normalizeSmartPrintLayout(input, fieldIds, path = 'layout') {
  object(input, ['columnWidths', 'rowHeights', 'cells', 'detailMode', 'detailRows', 'autoRowHeight'], path);
  const hasAutoRowHeight = own(input, 'autoRowHeight');
  if (hasAutoRowHeight && typeof input.autoRowHeight !== 'boolean') fail('须为布尔值', `${path}.autoRowHeight`);
  const limits = SMART_PRINT_TEMPLATE_LIMITS;
  const columnWidths = list(input.columnWidths, limits.columns, `${path}.columnWidths`, 1).map((width, index) =>
    integer(width, limits.minColumnWidth, limits.maxColumnWidth, `${path}.columnWidths[${index}]`));
  const rowHeights = list(input.rowHeights, limits.rows, `${path}.rowHeights`, 1).map((height, index) =>
    integer(height, limits.minRowHeight, limits.maxRowHeight, `${path}.rowHeights[${index}]`));
  const columnCount = columnWidths.length, rowCount = rowHeights.length;
  const detailRows = own(input, 'detailRows') ? normalizeSmartPrintDetailRows(input.detailRows, rowCount, fieldIds, `${path}.detailRows`) : undefined;
  const bandByRow = new Map();
  for (const band of detailRows ?? []) {
    for (let row = band.row; row <= band.lastRow; row++) bandByRow.set(row, band);
  }
  if (own(input, 'detailMode') && !smartPrintDetailModes.includes(input.detailMode)) {
    fail('不支持的打印明细行数模式', `${path}.detailMode`);
  }
  const occupied = new Set();
  const cells = list(input.cells, rowCount * columnCount, `${path}.cells`).map((entry, index) => {
    const location = `${path}.cells[${index}]`;
    object(entry, ['row', 'column', 'text', 'fieldId', 'pageNumber', 'detail', 'rowSpan', 'columnSpan', 'style'], location);
    const row = integer(entry.row, 0, rowCount - 1, `${location}.row`);
    const column = integer(entry.column, 0, columnCount - 1, `${location}.column`);
    const cell = { row, column, text: string(entry.text, limits.cellText, `${location}.text`) };
    if (own(entry, 'rowSpan')) cell.rowSpan = integer(entry.rowSpan, 1, rowCount - row, `${location}.rowSpan`);
    if (own(entry, 'columnSpan')) cell.columnSpan = integer(entry.columnSpan, 1, columnCount - column, `${location}.columnSpan`);
    const lastRow = row + (cell.rowSpan ?? 1), lastColumn = column + (cell.columnSpan ?? 1);
    if (cell.rowSpan > 1 && own(entry, 'detail')) {
      fail('明细绑定单元格不能纵向合并', `${location}.rowSpan`);
    }
    for (let r = row; r < lastRow; r++) {
      for (let c = column; c < lastColumn; c++) {
        const position = r * columnCount + c;
        if (occupied.has(position)) fail('打印单元格或合并区域不能重叠', location);
        occupied.add(position);
      }
    }
    if (own(entry, 'fieldId')) {
      const fieldId = identifier(entry.fieldId, `${location}.fieldId`);
      if (!fieldIds.has(fieldId)) fail('打印模板字段不存在', `${location}.fieldId`);
      cell.fieldId = fieldId;
    }
    if (own(entry, 'pageNumber')) {
      if (typeof entry.pageNumber !== 'boolean' || entry.pageNumber && cell.fieldId) {
        fail('分页编号须为布尔值，并且不能和字段同时绑定', `${location}.pageNumber`);
      }
      cell.pageNumber = entry.pageNumber;
    }
    const band = bandByRow.get(row);
    if (own(entry, 'detail')) {
      if (band?.row !== row || cell.fieldId || cell.pageNumber) {
        fail('明细字段仅能绑定到明细原型行的空闲单元格', `${location}.detail`);
      }
      cell.detail = normalizeSmartPrintCellDetail(entry.detail, `${location}.detail`);
    }
    if (band && band.row !== row && !(cell.rowSpan > 1) && (cell.text || cell.fieldId || cell.pageNumber)) {
      fail('打印明细预留行的普通单元格不能包含文字、字段或编号', location);
    }
    if (own(entry, 'style')) cell.style = normalizeSmartPrintCellStyle(entry.style, `${location}.style`);
    return cell;
  });
  if (bandByRow.size) validateSmartPrintDetailMerges(cells, detailRows, bandByRow, path);
  return {
    columnWidths, rowHeights, cells,
    ...(hasAutoRowHeight ? { autoRowHeight: input.autoRowHeight } : {}),
    ...(own(input, 'detailMode') ? { detailMode: input.detailMode } : {}),
    ...(detailRows ? { detailRows } : {}),
  };
}

export function smartPrintTemplateHasContent(template) {
  if (!template) return false;
  if (template.textLayout) return Boolean(template.textLayout.nodes.length || template.heading);
  return Boolean(template.layout || template.fields.length);
}

function normalizeSmartPrintTemplates(input, fieldIds, path) {
  const templates = list(input, SMART_PRINT_TEMPLATE_LIMITS.templates, path).map((template, index) => {
    const templatePath = `${path}[${index}]`;
    object(template, ['id', 'title', 'heading', 'fields', 'orientation', 'margins', 'detail', 'layout', 'textLayout', 'recordPagination', 'horizontalCenter', 'paperSize'], templatePath);
    if (own(template, 'layout') && own(template, 'textLayout')) fail('打印模板不能同时保存表格和文字版式', templatePath);
    const id = identifier(template.id, `${templatePath}.id`);
    const title = string(template.title, SMART_DOCUMENT_LIMITS.title, `${templatePath}.title`, true);
    const fields = normalizeSmartPrintFields(template.fields, `${templatePath}.fields`, fieldIds);
    const { orientation } = template;
    if (!smartPrintOrientations.includes(orientation)) fail('打印方向须为纵向或横向', `${templatePath}.orientation`);
    object(template.margins, smartPrintMarginKeys, `${templatePath}.margins`);
    const margins = Object.fromEntries(smartPrintMarginKeys.map(key => {
      const value = template.margins[key];
      if (!Number.isFinite(value) || value < 0 || value > SMART_PRINT_TEMPLATE_LIMITS.margin) {
        fail(`页边距须为 0–${SMART_PRINT_TEMPLATE_LIMITS.margin} 毫米`, `${templatePath}.margins.${key}`);
      }
      return [key, value];
    }));
    const heading = own(template, 'heading') ? { heading: string(template.heading, SMART_DOCUMENT_LIMITS.title, `${templatePath}.heading`) } : {};
    const result = { id, title, ...heading, fields, orientation, margins };
    if (own(template, 'paperSize')) {
      if (!own(template, 'textLayout') || !SMART_PRINT_PAPER_SIZES.includes(template.paperSize)) {
        fail('不支持的文字模板纸型', `${templatePath}.paperSize`);
      }
      if (template.paperSize !== 'A4') result.paperSize = template.paperSize;
    }
    if (own(template, 'recordPagination')) {
      if (!smartPrintRecordPaginationModes.includes(template.recordPagination)) fail('不支持的记录分页模式', `${templatePath}.recordPagination`);
      result.recordPagination = template.recordPagination;
    }
    if (own(template, 'horizontalCenter')) {
      if (typeof template.horizontalCenter !== 'boolean') fail('须为布尔值', `${templatePath}.horizontalCenter`);
      result.horizontalCenter = template.horizontalCenter;
    }
    if (own(template, 'detail')) {
      const detailPath = `${templatePath}.detail`;
      const detail = object(template.detail, ['linkFieldId', 'title', 'fields'], detailPath);
      result.detail = {
        linkFieldId: identifier(detail.linkFieldId, `${detailPath}.linkFieldId`),
        ...(own(detail, 'title') ? { title: string(detail.title, SMART_DOCUMENT_LIMITS.title, `${detailPath}.title`) } : {}),
        fields: normalizeSmartPrintFields(detail.fields, `${detailPath}.fields`),
      };
    }
    if (own(template, 'layout')) result.layout = normalizeSmartPrintLayout(template.layout, fieldIds, `${templatePath}.layout`);
    if (own(template, 'textLayout')) result.textLayout = normalizeSmartPrintTextLayout(template.textLayout, fieldIds, `${templatePath}.textLayout`);
    return result;
  });
  unique(templates.map(template => template.id), path);
  return templates;
}

const legacyResultTypes = new Map([
  ['text', 'longText'], ['number', 'number'], ['currency', 'currency'], ['date', 'date'],
  ['select', 'select'], ['multiSelect', 'multiSelect'],
]);

// Old choice outputs can contain open-list results and conditions never stored as field options.
function collectLegacyResultChoices(tables, compact) {
  const byTable = new Map();
  const readList = value => Array.isArray(value) ? value : [];
  function readLabels(options, value) {
    for (const label of [].concat(value)) {
      if (typeof label === 'string' && label.trim() && label.length <= SMART_DOCUMENT_LIMITS.title) options.add(label);
    }
  }
  function readRules(options, rules, fieldKey) {
    if (!options) return;
    for (const rule of readList(rules)) {
      const choices = options.get(rule?.[fieldKey]);
      if (choices && exactChoiceFilterOperators.has(rule.operator)) readLabels(choices, rule.value);
    }
  }
  for (const table of tables) {
    const fields = readList(table?.fields).filter(field => field?.type === 'aiGenerated'
      && ['select', 'multiSelect'].includes(field.aiGeneratedSettings?.outputType));
    if (!fields.length) continue;
    const options = new Map();
    for (const { id, aiGeneratedSettings: settings } of fields) {
      const choices = new Set();
      readLabels(choices, settings.outputOptions ?? settings.preset?.categories ?? []);
      if (!compact) for (const record of readList(table.records)) readLabels(choices, record?.values?.[id]);
      options.set(id, choices);
    }
    byTable.set(table.id, options);
    if (compact) continue;
    for (const view of readList(table.views)) {
      readRules(options, view?.options?.filters, 'fieldId');
      readRules(options, view?.options?.conditionalFormats, 'fieldId');
    }
    for (const field of readList(table.fields)) {
      readRules(options, field?.buttonSettings?.conditions, 'fieldId');
      readRules(options, field?.automationSettings?.conditions, 'fieldId');
    }
  }
  if (compact || !byTable.size) return byTable;
  for (const table of tables) {
    const fields = readList(table?.fields);
    for (const field of fields) {
      if (field?.type === 'recordLink') {
        readRules(byTable.get(localRecordLinkTableId(field, table.id)), field.recordLinkSettings?.filter?.rules, 'targetFieldId');
      }
      if (isSmartLookupField(field ?? {})) {
        const settings = field.lookupSettings;
        const link = settings?.source === 'relation' && fields.find(item => item?.id === settings.linkFieldId);
        const target = link ? localRecordLinkTableId(link, table.id) : settings?.tableId;
        readRules(byTable.get(target), settings?.rules, 'targetFieldId');
      }
    }
  }
  return byTable;
}

function migrateLegacyResultField(field, path, choices, compact) {
  if (field?.type === 'location') {
    const { locationSettings, ...rest } = object(field, ['id', 'locationSettings', ...fieldSettings], path);
    return { ...rest, type: 'longText' };
  }
  if (field?.type === 'workflow') {
    const { workflowSettings, ...rest } = object(field, ['id', 'workflowSettings', ...fieldSettings], path);
    return { ...rest, type: 'longText' };
  }
  if (field?.type !== 'aiGenerated') return field;
  const { aiGeneratedSettings, ...rest } = object(field, ['id', 'aiGeneratedSettings', ...fieldSettings], path);
  const type = legacyResultTypes.get(aiGeneratedSettings?.outputType);
  if (!type) fail('历史列的结果类型无效', path);
  if (!choices) return { ...rest, type };
  const options = [...choices];
  return { ...rest, type, options,
    ...(options.length > SMART_DOCUMENT_LIMITS.choiceOptions ? { retainedChoiceCount: options.length } : {}),
    ...(compact ? { retainUnlistedChoices: true } : {}),
  };
}

function migrateLegacyLocationValue(value, path) {
  if (value === null || value === '') return null;
  const { latitude, longitude, address, accuracy } = object(value, ['latitude', 'longitude', 'address', 'accuracy'], path);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180
    || accuracy !== undefined && (!Number.isFinite(accuracy) || accuracy < 0)) fail('历史定位值无效', path);
  const label = address === undefined ? '' : string(address, 256, path).trim();
  return `${label ? label + ' · ' : ''}${latitude}, ${longitude}${accuracy === undefined ? '' : `（精度 ±${accuracy} 米）`}`;
}

function normalizeTable(input, path, legacyChoices, compact) {
  object(input, ['id', 'title', 'description', 'fields', 'records', 'views', 'numbering', 'printTemplates'], path);
  const table = { id: identifier(input.id, `${path}.id`), title: string(input.title, 256, `${path}.title`, true), description: string(input.description ?? '', 32767, `${path}.description`), fields: [], records: [], views: [] };
  const legacyWorkflowIds = new Set();
  const legacyLocationIds = new Set();
  table.fields = list(input.fields, 100, `${path}.fields`, 1).map((field, i) => {
    const fieldPath = `${path}.fields[${i}]`;
    if (field?.type === 'workflow') legacyWorkflowIds.add(field.id);
    if (field?.type === 'location') legacyLocationIds.add(field.id);
    return normalizeField(migrateLegacyResultField(field, fieldPath, legacyChoices?.get(field?.id), compact), fieldPath);
  });
  const fieldIds = unique(table.fields.map(field => field.id), `${path}.fields`);
  if (own(input, 'printTemplates')) {
    const templates = normalizeSmartPrintTemplates(input.printTemplates, fieldIds, `${path}.printTemplates`);
    if (templates.length) table.printTemplates = templates;
  }
  const trackableIds = new Set(table.fields.filter(isTrackableSmartField).map(field => field.id));
  const fieldsById = new Map(table.fields.map(field => [field.id, field]));
  const invoiceParts = new Map();
  const extractionOutputs = new Map();
  const correctableExtractionIds = new Set();
  const personInfoOutputs = new Map();
  for (const field of table.fields) {
    if (recognitionParents.has(field.type) && fieldsById.get(recognitionConfig(field).sourceFieldId)?.type !== 'attachment') {
      fail('识别须引用本表的图片和附件字段', `${path}.fields.${field.id}`);
    }
    if (recognitionOutputs.has(field.type)) {
      const { recognitionFieldId, kind, part } = recognitionOutputConfig(field);
      const parent = fieldsById.get(recognitionFieldId);
      const settings = parent && recognitionConfig(parent);
      const parts = invoiceParts.get(recognitionFieldId) ?? new Set();
      if (!settings || settings.kind !== kind || !settings.parts.includes(part) || parts.has(part)) {
        fail('识别结果与来源或勾选的输出项不一致', `${path}.fields.${field.id}`);
      }
      parts.add(part);
      invoiceParts.set(recognitionFieldId, parts);
    }
    if (field.type === 'documentExtractionResult') {
      const { extractionFieldId, outputId, outputType } = field.documentExtractionOutputSettings;
      const parent = fieldsById.get(extractionFieldId);
      const definition = parent?.documentExtractionSettings?.outputs.find(output => output.id === outputId);
      const used = extractionOutputs.get(extractionFieldId) ?? new Set();
      if (definition?.type !== outputType || used.has(outputId)) fail('文档提取结果与来源中的扩展设置不一致', `${path}.fields.${field.id}`);
      used.add(outputId);
      extractionOutputs.set(extractionFieldId, used);
      if (supportsSmartExtractionCorrection(field, parent)) correctableExtractionIds.add(field.id);
    }
    if (field.type === 'personInfoResult') {
      const { sourceFieldId, part } = field.personInfoOutputSettings;
      const source = fieldsById.get(sourceFieldId);
      const used = personInfoOutputs.get(sourceFieldId) ?? new Set();
      if (!source?.personInfoSettings?.parts.includes(part) || used.has(part)) {
        fail('人员信息扩展列与来源字段中勾选的选项不一致', `${path}.fields.${field.id}`);
      }
      used.add(part);
      personInfoOutputs.set(sourceFieldId, used);
    }
    if (field.trackedFieldIds?.some(id => !trackableIds.has(id))) fail('修改范围须引用可手动编辑的字段', `${path}.fields.${field.id}.trackedFieldIds`);
    const departmentSource = field.departmentSettings?.sourceContactFieldId;
    if (departmentSource && !isSmartDepartmentContactSource(fieldsById.get(departmentSource))) {
      fail('自动获取部门须引用本表允许选择单个联系人的字段', `${path}.fields.${field.id}.departmentSettings.sourceContactFieldId`);
    }
    if (field.attachmentSettings?.watermark?.fields.some(ref => ref.type === 'field' && (ref.fieldId === field.id || !fieldIds.has(ref.fieldId)))) {
      fail('图片水印须引用本表其他现有字段，请先修改引用', `${path}.fields.${field.id}.attachmentSettings.watermark.fields`);
    }
    if (field.type === 'button') normalizeActionConditions(field, field.buttonSettings, fieldsById,
      `${path}.fields.${field.id}.buttonSettings.conditions（按钮条件）`, '按钮', { kind: 'buttonTrigger' });
    if (field.type === 'automation') {
      validateSmartAutomationTargets(field, fieldsById);
      normalizeActionConditions(field, field.automationSettings, fieldsById, `${path}.fields.${field.id}.automationSettings.conditions`, '自动任务');
    }
  }
  for (const field of table.fields) if (recognitionParents.has(field.type) && recognitionConfig(field).parts.length !== (invoiceParts.get(field.id)?.size ?? 0)) {
    fail('识别缺少勾选的输出列', `${path}.fields.${field.id}`);
  }
  for (const field of table.fields) {
    const settings = field.documentExtractionSettings;
    if (settings && settings.outputs.length !== (extractionOutputs.get(field.id)?.size ?? 0)) {
      fail('文档提取缺少已选择的扩展字段', `${path}.fields.${field.id}`);
    }
    const info = field.personInfoSettings;
    if (info && info.parts.length !== (personInfoOutputs.get(field.id)?.size ?? 0)) {
      fail('人员信息扩展缺少已选择的扩展列', `${path}.fields.${field.id}`);
    }
  }
  table.records = list(input.records, 5000, `${path}.records`).map((record, i) => {
    const p = `${path}.records[${i}]`; object(record, ['id', 'values', 'cellStyles', 'parentId', 'createdAt', 'updatedAt', 'createdBy', 'updatedBy', 'fieldUpdates'], p); object(record.values, null, `${p}.values`);
    for (const id of Object.keys(record.values)) if (!fieldIds.has(id)) fail('值引用的字段不存在', `${p}.values.${id}`);
    const out = { id: identifier(record.id, `${p}.id`), values: {} };
    for (const field of table.fields) {
      let raw = own(record.values, field.id) ? record.values[field.id] : null;
      if (legacyLocationIds.has(field.id)) raw = migrateLegacyLocationValue(raw, `${p}.values.${field.id}`);
      if (raw !== null && legacyWorkflowIds.has(field.id)) {
        const valuePath = `${p}.values.${field.id}`;
        const { signature, value } = object(raw, ['signature', 'value'], valuePath);
        if (typeof signature !== 'string' || !/^[a-f0-9]{64}$/u.test(signature)) fail('历史工作流结果快照无效', valuePath);
        raw = value === null ? null : string(value, SMART_DOCUMENT_LIMITS.text, valuePath);
      }
      if (field.type === 'multiSelect' && legacyChoices?.has(field.id) && Array.isArray(raw)) raw = [...new Set(raw)];
      if (field.type === 'invoiceRecognition') {
        try { out.values[field.id] = raw === null ? null : normalizeSmartInvoiceSnapshot(raw); }
        catch (error) { fail(error.message, `${p}.values.${field.id}`); }
        continue;
      }
      if (field.type === 'ocrRecognition') {
        try {
          const snapshot = raw === null ? null : normalizeSmartOcrSnapshot(raw);
          if (snapshot && snapshot.kind !== field.ocrRecognitionSettings.kind) throw Error('证照识别结果类型与字段不一致');
          out.values[field.id] = snapshot;
        } catch (error) { fail(error.message, `${p}.values.${field.id}`); }
        continue;
      }
      if (field.type === 'documentExtraction') {
        try { out.values[field.id] = raw === null ? null : normalizeSmartExtractionSnapshot(raw, field.documentExtractionSettings); }
        catch (error) { fail(error.message, `${p}.values.${field.id}`); }
        continue;
      }
      if (correctableExtractionIds.has(field.id)) {
        out.values[field.id] = normalizeSmartExtractionCorrection(raw, `${p}.values.${field.id}`);
        continue;
      }
      if (readonlyTypes.has(field.type)) { if (raw !== null) fail('计算或元信息字段不能存放手填值', `${p}.values.${field.id}`); out.values[field.id] = null; continue; }
      const value = fieldValue(field, raw, `${p}.values.${field.id}`);
      // A one-way single-choice field can already contain several links from grid paste.
      const typed = coerceSmartValue(field, value, value, value);
      // Stored JSON must already be typed. A local timestamp may omit zero seconds.
      const minutePrecision = field.type === 'date' && typeof value === 'string' && typed === `${value}:00`;
      const emptyRichText = field.type === 'richText' && typed === null;
      if (!blank(value) && !minutePrecision && !emptyRichText && JSON.stringify(value) !== JSON.stringify(typed)) fail('值与字段类型不符', `${p}.values.${field.id}`);
      out.values[field.id] = typed;
    }
    if (record.cellStyles !== undefined) {
      const styles = object(record.cellStyles, [...fieldIds], `${p}.cellStyles`);
      if (Object.keys(styles).length) out.cellStyles = Object.fromEntries(Object.entries(styles).map(([id, style]) => {
        try { return [id, normalizeSmartCellStyle(style)]; }
        catch (error) { fail(error.message, `${p}.cellStyles.${id}`); }
      }));
    }
    if (record.parentId !== undefined && record.parentId !== null) out.parentId = identifier(record.parentId, `${p}.parentId`);
    for (const key of ['createdAt', 'updatedAt']) if (record[key] !== undefined) out[key] = timestamp(record[key], `${p}.${key}`);
    for (const key of ['createdBy', 'updatedBy']) if (record[key] !== undefined) out[key] = recordActor(record[key], `${p}.${key}`);
    if (record.fieldUpdates !== undefined) {
      const historyPath = `${p}.fieldUpdates`, seen = new Set();
      const history = list(record.fieldUpdates, SMART_DOCUMENT_LIMITS.fields, historyPath).map((update, index) => {
        const entryPath = `${historyPath}[${index}]`;
        object(update, ['fieldIds', 'updatedAt', 'updatedBy'], entryPath);
        const fieldIds = list(update.fieldIds, SMART_DOCUMENT_LIMITS.fields, `${entryPath}.fieldIds`, 1).map(id => {
          identifier(id, entryPath);
          if (!trackableIds.has(id) && !correctableExtractionIds.has(id) && !hasGeneratedRecordHistory(fieldsById.get(id)?.type)) {
            fail('修改历史须引用可手动编辑或生成结果的字段', entryPath);
          }
          if (seen.has(id)) fail('修改历史的字段不能重复', entryPath);
          seen.add(id);
          return id;
        });
        const entry = { fieldIds, updatedAt: timestamp(update.updatedAt, `${entryPath}.updatedAt`) };
        if (update.updatedBy !== undefined) entry.updatedBy = recordActor(update.updatedBy, `${entryPath}.updatedBy`);
        return entry;
      });
      if (history.length) out.fieldUpdates = history;
    }
    return out;
  });
  const recordIds = unique(table.records.map(record => record.id), `${path}.records`), parents = new Map(table.records.map(record => [record.id, record.parentId])), checked = new Set();
  const numbering = normalizeTableNumbering(input.numbering, table, recordIds, `${path}.numbering`);
  if (numbering) table.numbering = numbering;
  for (const record of table.records) {
    const chain = new Set(); let id = record.id;
    while (id && !checked.has(id)) { if (!recordIds.has(id)) fail('父记录不存在', path); if (chain.has(id)) fail('父记录不能循环引用', path); chain.add(id); id = parents.get(id); }
    for (const child of chain) checked.add(child);
  }
  for (const field of table.fields.filter(field => field.unique)) { const values = table.records.map(record => record.values[field.id]).filter(value => !blank(value)).map(value => uniqueFieldValue(field, value)); unique(values, `${path}.fields.${field.id}`, `“${field.title}”已有重复值，请先修改记录`); }
  table.views = list(input.views, 80, `${path}.views`, 1).map((view, i) => { const p = `${path}.views[${i}]`; object(view, ['id', 'title', 'type', 'options'], p); if (!own(SMART_VIEW_TYPES, view.type)) fail('不支持的视图类型', p); return { id: identifier(view.id, `${p}.id`), title: string(view.title, 256, `${p}.title`, true), type: view.type, options: normalizeSmartViewOptions(view.options ?? {}, table.fields, `${p}.options`, recordIds) }; });
  unique(table.views.map(view => view.id), `${path}.views`); return table;
}

export function recordLinkTableId(field, tableId) { return field.recordLinkSettings?.tableId ?? tableId; }

export function localRecordLinkTableId(field, tableId) {
  const settings = field.recordLinkSettings;
  return settings?.sourceResourceId === undefined && !settings?.sourceDeleted ? recordLinkTableId(field, tableId) : undefined;
}

export function smartPrintDetailTargetTable(table, linkFieldId, tables) {
  const field = table.fields.find(item => item.id === linkFieldId);
  if (field?.type !== 'recordLink') return undefined;
  const targetId = localRecordLinkTableId(field, table.id);
  return tables.find(item => item.id === targetId);
}

function smartPrintDetailReferences(tables) {
  return tables.flatMap(table => (table.printTemplates ?? []).flatMap(template => {
    const reference = linkFieldId => ({
      table, template, linkFieldId, target: smartPrintDetailTargetTable(table, linkFieldId, tables),
    });
    const references = template.detail ? [reference(template.detail.linkFieldId)] : [];
    const layout = template.layout;
    if (layout?.detailRows?.length) {
      const bindings = new Map(layout.detailRows.map(band => [band.row, []]));
      for (const cell of layout.cells) if (cell.detail) bindings.get(cell.row).push(cell);
      for (const [index, band] of layout.detailRows.entries()) {
        references.push({ ...reference(band.linkFieldId), index, band, cells: bindings.get(band.row) });
      }
    }
    for (const row of smartPrintTextNodes(template.textLayout?.nodes)) {
      if (!row.printRepeatLink) continue;
      const variables = [...smartPrintTextNodes(row.children)].filter(node =>
        node.tag === 'printVariable' && ['detailField', 'detailOrdinal'].includes(node.kind));
      references.push({ ...reference(row.printRepeatLink), row, variables });
    }
    return references;
  }));
}

function validateSmartPrintDetails(tables) {
  for (const { table, template, target, index, band, cells, row, variables } of smartPrintDetailReferences(tables)) {
    const templatePath = `tables.${table.id}.printTemplates.${template.id}`;
    const path = row ? `${templatePath}.textLayout` : band ? `${templatePath}.layout.detailRows[${index}]` : `${templatePath}.detail`;
    if (!target) fail('打印明细的关联字段须指向本文档的数据表', row ? `${path}.printRepeatLink` : `${path}.linkFieldId`);
    const targetIds = new Set(target.fields.map(field => field.id));
    const bindings = row ? variables : band ? cells.map(cell => cell.detail) : template.detail.fields;
    for (const { fieldId } of bindings) {
      if (fieldId && !targetIds.has(fieldId)) {
        fail('打印明细字段不存在于关联的数据表', row ? path : band ? `${templatePath}.layout.cells` : `${path}.fields`);
      }
    }
  }
}

function unbindSmartPrintVariable(node) {
  node.kind = 'removedField';
  node.label ??= '明细数据序号';
  delete node.fieldId;
}

function cleanSmartPrintDetails(tables, references) {
  for (const { table, template, linkFieldId, target, band, cells, row, variables } of references) {
    if (!tables.includes(table)) continue;
    const unchanged = smartPrintDetailTargetTable(table, linkFieldId, tables) === target;
    const remaining = unchanged ? new Set(target.fields.map(field => field.id)) : null;
    if (row) {
      let deleted = false;
      for (const node of variables) {
        if (remaining && (!node.fieldId || remaining.has(node.fieldId))) continue;
        unbindSmartPrintVariable(node);
        deleted = true;
      }
      if (!remaining || deleted && variables.every(node => node.kind === 'removedField')) delete row.printRepeatLink;
      continue;
    }
    if (!band) {
      if (remaining) template.detail.fields = template.detail.fields.filter(entry => remaining.has(entry.fieldId));
      else delete template.detail;
      continue;
    }
    let deleted = false;
    for (const cell of cells) {
      if (remaining && (!cell.detail.fieldId || remaining.has(cell.detail.fieldId))) continue;
      delete cell.detail;
      deleted = true;
    }
    if (!remaining || deleted && !cells.some(cell => cell.detail)) {
      const { layout } = template;
      layout.detailRows = layout.detailRows.filter(entry => entry !== band);
      if (!layout.detailRows.length) delete layout.detailRows;
    }
  }
}

export function smartRecordLinkTitleField(target) {
  const label = target?.fields[0];
  return label?.type === 'recordLink' ? undefined : label;
}

function validateButtonTargets(tables) {
  const scopes = new Map(tables.map(table => [table.id, new Map(table.fields.map(field => [field.id, field]))]));
  for (const table of tables) for (const field of table.fields) {
    const action = field.buttonSettings?.action;
    if (!action) continue;
    const scriptSteps = smartAirScriptSteps(action);
    if (scriptSteps.length) {
      const fields = scopes.get(table.id);
      if (scriptSteps.some(step => step.arguments?.some(binding => binding.fieldId !== undefined
          && !canUseSmartAirScriptField(fields.get(binding.fieldId))))) {
        fail('AirScript 参数须引用本表可用字段', `tables.${table.id}.fields.${field.id}.buttonSettings.action.arguments`);
      }
      continue;
    }
    if (action.type === 'openForm') {
      const targetId = smartButtonTargetTableId(action, table.id);
      const target = targetId === table.id ? table : tables.find(item => item.id === targetId);
      const path = `tables.${table.id}.fields.${field.id}.buttonSettings.action`;
      if (!target) fail('按钮引用的表单数据表不存在', `${path}.tableId`);
      if (!target.views.some(view => view.id === action.viewId && view.type === 'form')) fail('按钮引用的表单视图不存在', `${path}.viewId`);
      if (action.tableId === table.id) delete action.tableId;
      continue;
    }
    if (action.type === 'openLink') {
      if (smartButtonLinkFieldIds(action.url).some(id => !canUseSmartButtonLinkField(scopes.get(table.id).get(id)))) fail('按钮链接的引用字段不存在或不可用', `tables.${table.id}.fields.${field.id}.buttonSettings.action.url`);
      continue;
    }
    if (action.type === 'printRecord') {
      if (!table.printTemplates?.some(template => template.id === action.templateId)) {
        fail(`按钮“${field.title}”的打印模板不存在`, `tables.${table.id}.fields.${field.id}.buttonSettings.action.templateId`);
      }
      continue;
    }
    const steps = resolveSmartButtonSteps(field, table.id, coerceSmartValue, id => scopes.get(id));
    for (const { tableId, stepNumber, scope, branches, prompt, message } of steps) {
      if (message) {
        const fields = scopes.get(table.id), path = `tables.${table.id}.fields.${field.id}.buttonSettings.action（第 ${stepNumber} 步）`;
        if (message.recipient.fieldId && fields.get(message.recipient.fieldId)?.type !== 'contact') fail('WPS 协作消息须选择本表联系人字段', path);
        if (smartWpsMessageFieldIds(message).some(id => !canUseSmartWpsMessageField(fields.get(id)))) fail('WPS 协作消息引用的字段不存在或无法发送', path);
        for (const interaction of message.interactions ?? []) {
          const target = scopes.get(smartButtonTargetTableId(interaction.action, table.id)) ?? null;
          validateSmartButtonAction(field, fields, coerceSmartValue, target, interaction.action);
        }
      }
      if (branches) for (const [index, { path }] of branches.entries()) {
        normalizeActionConditions(field, path, scopes.get(table.id), `tables.${table.id}.fields.${field.id}.buttonSettings.action（第 ${stepNumber} 步）.branches[${index}].conditions`, '按钮分支', { allowFieldSource: true, allowFindResult: true, kind: 'buttonCondition' });
      }
      if (prompt) {
        normalizeActionConditions(field, prompt, scopes.get(table.id),
          `tables.${table.id}.fields.${field.id}.buttonSettings.action（第 ${stepNumber} 步）.提示条件`, '按钮提示', { kind: 'buttonCondition' });
      }
      if (scope?.type !== 'matching') continue;
      const path = `tables.${table.id}.fields.${field.id}.buttonSettings.action（第 ${stepNumber} 步）.scope.conditions`;
      normalizeActionConditions(tableId === table.id ? field : null, scope, scopes.get(tableId), path, '按钮目标记录', { allowFieldSource: true, kind: 'buttonCondition' });
    }
  }
}

function validateRecordLinkTargets(tables) {
  const targets = new Map(tables.map(table => [table.id, table])), recordsByTable = new Map();
  for (const [index, table] of tables.entries()) {
    const path = `smartTable.tables[${index}]`;
    for (const field of table.fields.filter(field => field.type === 'recordLink')) {
      if (field.recordLinkSettings?.sourceDeleted) {
        if (field.recordLinkSettings.tableId === table.id) fail('关联字段不能标记当前表为已删除', `${path}.fields.${field.id}`);
        continue;
      }
      const targetId = localRecordLinkTableId(field, table.id), target = targets.get(targetId);
      const external = targetId === undefined;
      const fieldPath = `${path}.fields.${field.id}`;
      if (!target && !external) fail('关联字段的来源数据表不存在', fieldPath);
      const viewId = field.recordLinkSettings?.viewId;
      if (target && viewId && !isAutomaticRecordLink(field) && !target.views.some(view => view.id === viewId)) fail('关联字段的来源视图不存在', fieldPath);
      if (isAutomaticRecordLink(field)) {
        for (const rule of field.recordLinkSettings.rules) {
          const currentField = table.fields.find(item => item.id === rule.currentFieldId);
          const targetField = external ? currentField : target.fields.find(item => item.id === rule.targetFieldId);
          const needsCurrent = smartAutomaticLinkNeedsField(rule.operator);
          if (external && !needsCurrent) continue;
          if (needsCurrent && !currentField || !targetField) fail(external ? '自动匹配条件的当前字段不存在' : '自动匹配条件引用的字段不存在', fieldPath);
          if (!canAutoMatchRecordLinkFields(currentField, targetField, rule.operator)) fail('自动匹配条件的运算符与字段类型不兼容', fieldPath);
        }
        continue;
      }
      for (const [index, rule] of (field.recordLinkSettings?.filter?.rules ?? []).entries()) {
        validateComparisonRule(rule, target?.fields.find(item => item.id === rule.targetFieldId),
          table.fields.find(item => item.id === rule.currentFieldId), `${fieldPath}.recordLinkSettings.filter.rules[${index}]`, { manualLink: true, external });
      }
      // The source may be missing in a standalone document or removed from its project.
      if (external) continue;
      const displayFieldIds = field.recordLinkSettings?.displayFieldIds;
      if (displayFieldIds?.length) {
        const targetFields = new Set(target.fields.map(item => item.id));
        field.recordLinkSettings.displayFieldIds = displayFieldIds.filter(id => targetFields.has(id));
      }
      if (!recordsByTable.has(targetId)) recordsByTable.set(targetId, new Map(target.records.map(record => [record.id, record])));
      const recordIds = recordsByTable.get(targetId);
      if (field.defaultValue?.some(id => !recordIds.has(id))) fail('默认值的关联记录不存在', fieldPath);
      for (const record of table.records) {
        if (record.values[field.id]?.some(id => !recordIds.has(id))) fail('关联记录不存在', `${path}.records.${record.id}.values.${field.id}`);
      }
      if (field.recordLinkSettings?.reciprocalFieldId) validateReciprocalLink(table, field, target, recordIds, fieldPath);
    }
  }
}
/** Formula, Lookup and automatic relation columns share a dependency order across all tables. */
export function smartDerivedFieldOrder(tables, tableId) {
  const nodes = new Map(), fields = new Map(), tablesById = new Map(tables.map(table => [table.id, table]));
  const key = (table, field) => `${table}/${field}`;
  for (const table of tables) for (const field of table.fields) fields.set(key(table.id, field.id), field);
  for (const table of tables) for (const field of table.fields) {
    if (field.type === 'formula') {
      if (!field.formula) continue;
      const formula = parseSmartFormula(field.formula);
      const rowRanges = new Map(formula.rowRanges.map(range => [range, smartFormulaRowRangeFields(table.fields, range)]));
      const refs = [...formula.references.map(id => key(table.id, id)),
        ...formula.columns.map(reference => key(reference.tableId ?? table.id, reference.fieldId)),
        ...[...rowRanges.values()].flatMap(range => range.map(item => key(table.id, item.id)))];
      if (refs.some(ref => !fields.has(ref))) fail('公式引用的字段不存在', `${table.id}.fields.${field.id}`);
      nodes.set(key(table.id, field.id), { table, field, formula, rowRanges, refs });
    } else if (field.type === 'parentRecord') {
      const primary = smartParentTitleField(table);
      const refs = primary ? [key(table.id, primary.id)] : [];
      nodes.set(key(table.id, field.id), { table, field, primary, refs });
    } else if (field.type === 'tenure') {
      const ref = key(table.id, field.tenureSettings.dateFieldId);
      if (fields.get(ref)?.type !== 'date') fail('工龄须引用本表的日期字段，请先修改工龄配置', `${table.id}.fields.${field.id}.tenureSettings`);
      nodes.set(key(table.id, field.id), { table, field, refs: [ref] });
    } else if (field.type === 'dateInterval') {
      const refs = Object.entries(field.dateIntervalSettings).map(([name, id]) => {
        const ref = key(table.id, id);
        if (fields.get(ref)?.type !== 'date') fail('时间间隔计算须引用本表的日期字段', `${table.id}.fields.${field.id}.dateIntervalSettings.${name}`);
        return ref;
      });
      nodes.set(key(table.id, field.id), { table, field, refs });
    } else if (field.type === 'duplicateMark') {
      const { sourceFieldId, indexFieldId } = field.duplicateMarkSettings;
      const path = `${table.id}.fields.${field.id}.duplicateMarkSettings`;
      const ref = key(table.id, sourceFieldId), refs = [ref];
      if (!isSmartDuplicateMarkSource(fields.get(ref))) fail('判重字段不存在或类型不支持', `${path}.sourceFieldId`);
      if (indexFieldId !== undefined) {
        const index = key(table.id, indexFieldId);
        if (!isSmartDuplicateMarkIndex(fields.get(index))) fail('索引字段须为编号、日期、创建时间或最后修改时间', `${path}.indexFieldId`);
        refs.push(index);
      }
      nodes.set(key(table.id, field.id), { table, field, refs });
    } else if (field.type === 'accumulation') {
      const { valueFieldId, indexFieldId, groupFieldId, secondaryIndexFieldId } = field.accumulationSettings;
      const path = `${table.id}.fields.${field.id}.accumulationSettings`;
      const dependencies = [valueFieldId, indexFieldId, groupFieldId, secondaryIndexFieldId].filter(id => id !== undefined);
      if (dependencies.includes(field.id)) fail('数据累加字段不能循环引用自身', path);
      const read = id => fields.get(key(table.id, id));
      if (!isSmartAccumulationValue(read(valueFieldId))) fail('数据累加的数值须引用本表的数字或货币字段', `${path}.valueFieldId`);
      for (const [setting, id] of [['indexFieldId', indexFieldId], ['secondaryIndexFieldId', secondaryIndexFieldId]]) {
        if (id !== undefined && !isSmartAccumulationIndex(read(id))) {
          fail('数据累加的依据须引用本表的日期、创建时间或自增数字编号', `${path}.${setting}`);
        }
      }
      if (groupFieldId !== undefined && !isSmartAccumulationGroup(read(groupFieldId))) {
        fail('数据累加的分类须引用本表的文本、长文本或单选字段', `${path}.groupFieldId`);
      }
      nodes.set(key(table.id, field.id), { table, field, refs: dependencies.map(id => key(table.id, id)) });
    } else if (field.type === 'idCardExtract') {
      const { sourceFieldId } = field.idCardExtractSettings;
      const path = `${table.id}.fields.${field.id}.idCardExtractSettings.sourceFieldId`;
      if (sourceFieldId === field.id) fail('身份证号信息提取不能循环引用自身', path);
      const ref = key(table.id, sourceFieldId);
      if (fields.get(ref)?.type !== 'idCard') fail('身份证号信息提取须引用本表的身份证字段', path);
      nodes.set(key(table.id, field.id), { table, field, refs: [ref] });
    } else if (field.transformSettings) {
      const path = `${table.id}.fields.${field.id}.transformSettings`;
      const refs = smartTransformSourceEntries(field.type, field.transformSettings).map(([role, id]) => {
        const ref = key(table.id, id);
        if (!isSmartTransformSource(field.type, fields.get(ref), role)) {
          fail('转换方式要求本表中有可用的来源字段', `${path}.${role}`);
        }
        return ref;
      });
      let target, linkTitle, link;
      if (field.type === 'textReplace') {
        const source = fields.get(refs[0]);
        if (source.type === 'recordLink') {
          target = tablesById.get(localRecordLinkTableId(source, table.id));
          linkTitle = smartRecordLinkTitleField(target);
          if (linkTitle) refs.push(key(target.id, linkTitle.id));
          if (source.recordLinkSettings?.sourceResourceId) link = source;
        }
      }
      nodes.set(key(table.id, field.id), { table, field, refs, target, linkTitle, ...(link ? { link } : {}) });
    } else if (recognitionParents.has(field.type)) {
      nodes.set(key(table.id, field.id), { table, field, refs: [key(table.id, recognitionConfig(field).sourceFieldId)] });
    } else if (recognitionOutputs.has(field.type)) {
      nodes.set(key(table.id, field.id), { table, field, refs: [key(table.id, recognitionOutputConfig(field).recognitionFieldId)] });
    } else if (field.type === 'documentExtraction') {
      const { sourceFieldId } = field.documentExtractionSettings;
      const ref = key(table.id, sourceFieldId);
      if (!isSmartExtractionSource(fields.get(ref))) fail('文档提取须引用本表的文本或附件来源', `${table.id}.fields.${field.id}.documentExtractionSettings`);
      nodes.set(key(table.id, field.id), { table, field, refs: [ref] });
    } else if (field.type === 'documentExtractionResult') {
      nodes.set(key(table.id, field.id), { table, field, refs: [key(table.id, field.documentExtractionOutputSettings.extractionFieldId)] });
    } else if (field.type === 'personInfoResult') {
      nodes.set(key(table.id, field.id), { table, field, refs: [key(table.id, field.personInfoOutputSettings.sourceFieldId)] });
    } else if (isAutomaticRecordLink(field)) {
      const settings = field.recordLinkSettings;
      if (settings.sourceDeleted) continue;
      const refs = settings.rules.flatMap(rule => [
        ...(rule.currentFieldId ? [key(table.id, rule.currentFieldId)] : []),
        ...(settings.sourceResourceId ? [] : [key(settings.tableId, rule.targetFieldId)]),
      ]);
      if (settings.viewId && !settings.sourceResourceId) {
        const view = tablesById.get(settings.tableId)?.views.find(view => view.id === settings.viewId);
        refs.push(...smartRelationViewFieldIds(view).map(id => key(settings.tableId, id)));
      }
      nodes.set(key(table.id, field.id), { table, field, refs });
    } else if (isSmartLookupField(field)) {
      const { source, linkFieldId, targetFieldId, rules = [], sourceDeleted } = field.lookupSettings;
      const path = `${table.id}.fields.${field.id}.lookupSettings`;
      if (sourceDeleted) {
        if (source === 'match' && field.lookupSettings.tableId === table.id) fail('查找引用不能标记当前表为已删除', path);
        continue;
      }
      const link = source === 'relation' ? fields.get(key(table.id, linkFieldId)) : undefined;
      if (source === 'relation' && link?.type !== 'recordLink') fail('查找引用的关联字段不存在或类型不符', path);
      if (link?.recordLinkSettings?.sourceDeleted) fail('查找引用的关联来源已删除，请重新设置', path);
      const targetId = link ? localRecordLinkTableId(link, table.id) : field.lookupSettings.tableId;
      if (targetId === undefined && link) {
        const refs = [key(table.id, linkFieldId)];
        for (const rule of rules) {
          const currentRef = rule.currentFieldId && key(table.id, rule.currentFieldId);
          validateComparisonRule(rule, undefined, fields.get(currentRef), path, { external: true, statistic: field.type === 'statistic' });
          if (currentRef) refs.push(currentRef);
        }
        nodes.set(key(table.id, field.id), { table, field, link, refs });
        continue;
      }
      const target = tablesById.get(targetId);
      if (!target) fail('查找引用的来源数据表不存在', path);
      const valueRef = key(targetId, targetFieldId);
      if (!fields.has(valueRef)) fail('查找引用的目标字段不存在', path);
      const refs = [valueRef];
      if (link) refs.push(key(table.id, linkFieldId));
      for (const rule of rules) {
        const targetRef = key(targetId, rule.targetFieldId);
        const currentRef = rule.currentFieldId && key(table.id, rule.currentFieldId);
        validateComparisonRule(rule, fields.get(targetRef), fields.get(currentRef), path,
          { textConditionsOnly: field.type === 'lookup', statistic: field.type === 'statistic' });
        refs.push(targetRef);
        if (currentRef) refs.push(currentRef);
      }
      nodes.set(key(table.id, field.id), { table, field, target, refs });
    }
  }
  const order = [], done = new Set(), visiting = new Set();
  function visit(id) {
    if (done.has(id) || !nodes.has(id)) return;
    if (visiting.has(id)) fail('计算字段不能循环引用', id);
    visiting.add(id);
    const node = nodes.get(id);
    for (const ref of node.refs) visit(ref);
    visiting.delete(id);
    done.add(id);
    order.push(node);
  }
  for (const [id, node] of nodes) if (tableId === undefined || node.table.id === tableId) visit(id);
  return order;
}

function normalizeSmartWorkdayCalendar(input, path) {
  object(input, ['statutoryHolidays', 'weekendDays', 'workdays', 'restDays'], path);
  if (typeof input.statutoryHolidays !== 'boolean') fail('法定节假日须为布尔值', path + '.statutoryHolidays');
  const weekendDays = list(input.weekendDays, 7, path + '.weekendDays')
    .map((day, index) => integer(day, 0, 6, `${path}.weekendDays[${index}]`));
  unique(weekendDays, path + '.weekendDays', '周末不能重复');
  function dates(key) {
    const entries = list(input[key], SMART_WORKDAY_EXCEPTION_LIMIT, `${path}.${key}`).slice();
    if (!entries.every(isSmartDocumentDate)) fail('须填写有效的 YYYY-MM-DD 日期', `${path}.${key}`);
    unique(entries, `${path}.${key}`, '日期不能重复');
    return entries.sort();
  }
  const workdays = dates('workdays'), restDays = dates('restDays');
  unique([...workdays, ...restDays], path, '同一天不能既是工作日又是休息日');
  return { statutoryHolidays: input.statutoryHolidays, weekendDays: weekendDays.sort((a, b) => a - b), workdays, restDays };
}

export const SMART_FORMULA_DASHBOARD_LIMIT = 50;

function normalizeFormulaDashboards(input, tables) {
  const path = 'smartTable.formulaDashboards';
  const positions = new Map(tables.map((table, index) => [table.id, index + 1]));
  const dashboards = list(input, SMART_FORMULA_DASHBOARD_LIMIT, path).map((item, index) => {
    const entryPath = `${path}[${index}]`;
    const { title, afterTableId } = object(item, ['title', 'afterTableId'], entryPath);
    const dashboard = { title: string(title, SMART_DOCUMENT_LIMITS.title, `${entryPath}.title`, true) };
    if (own(item, 'afterTableId')) {
      if (!positions.has(identifier(afterTableId, `${entryPath}.afterTableId`))) fail('锚定的数据表不存在', `${entryPath}.afterTableId`);
      dashboard.afterTableId = afterTableId;
    }
    return dashboard;
  });
  return dashboards.sort((left, right) => (positions.get(left.afterTableId) ?? 0) - (positions.get(right.afterTableId) ?? 0));
}

export function normalizeSmartDocument(input) {
  safeJSON(input); object(input, ['version', 'activeTableId', 'tables', 'workdayCalendar', 'formulaDashboards'], 'smartTable'); if (input.version !== 1) fail('不支持的版本');
  list(input.tables, 24, 'smartTable.tables', 1);
  // Check sparse matrices before expanding absent values into typed null cells.
  if (input.tables.reduce((count, table) => count + (Array.isArray(table.fields) ? table.fields.length : 0) * (Array.isArray(table.records) ? table.records.length : 0), 0) > SMART_DOCUMENT_LIMITS.values) fail('单元值超过 100000 个，请拆分资料');
  return normalizeSmartDocumentTables(input, false);
}

function normalizeSmartDocumentTables(input, compact) {
  const legacyChoices = collectLegacyResultChoices(input.tables, compact);
  const tables = input.tables.map((table, i) => normalizeTable(table, `smartTable.tables[${i}]`, legacyChoices.get(table?.id), compact));
  const ids = unique(tables.map(table => table.id), 'smartTable.tables');
  if (!ids.has(input.activeTableId)) fail('当前数据表不存在', 'smartTable.activeTableId');
  validateRecordLinkTargets(tables);
  validateSmartPrintDetails(tables);
  const choiceTables = tables.some(table => table.fields.some(field => field.documentExtractionSettings?.outputs.some(output => output.choiceReference)))
    ? tables.map(table => {
      const settings = new Map(table.fields.filter(field => field.documentExtractionSettings).map(field => [field.id, field.documentExtractionSettings]));
      return { ...table, fields: table.fields.map(field => {
        if (!field.documentExtractionOutputSettings) return field;
        const { extractionFieldId, outputId } = field.documentExtractionOutputSettings;
        const output = settings.get(extractionFieldId).outputs.find(item => item.id === outputId);
        return output.choiceReference ? { ...field, choiceReference: output.choiceReference } : field;
      }) };
    }) : tables;
  validateChoiceReferenceTargets(choiceTables);
  validateButtonTargets(tables);
  smartDerivedFieldOrder(tables);
  if (tables.reduce((count, table) => count + table.fields.length * table.records.length, 0) > SMART_DOCUMENT_LIMITS.values) fail('单元值超过 100000 个，请拆分资料');
  const out = { version: 1, activeTableId: input.activeTableId, tables };
  if (own(input, 'workdayCalendar')) out.workdayCalendar = normalizeSmartWorkdayCalendar(input.workdayCalendar, 'smartTable.workdayCalendar');
  if (own(input, 'formulaDashboards')) {
    const dashboards = normalizeFormulaDashboards(input.formulaDashboards, tables);
    if (dashboards.length) out.formulaDashboards = dashboards;
  }
  const overLimit = new TextEncoder().encode(JSON.stringify(out)).byteLength > SMART_DOCUMENT_LIMITS.bytes;
  if (legacyChoices.size && !compact) {
    // A large archive can keep its historical labels in the cells rather than duplicating them in options.
    if (overLimit) return normalizeSmartDocumentTables(input, true);
    try { safeJSON(out); } catch { return normalizeSmartDocumentTables(input, true); }
  }
  if (overLimit) fail('智能表格超过 8 MiB，请拆分资料');
  return out;
}
let fallbackSequence = 0;
function freshId(prefix, entries, tokenLength) {
  const used = new Set(entries.map(entry => entry.id)); let id;
  do { const token = globalThis.crypto?.randomUUID?.().replace(/-/g, '') ?? `${Date.now().toString(36)}${(++fallbackSequence).toString(36)}${Math.random().toString(36).slice(2, 10)}`; id = `${prefix}_${tokenLength ? token.slice(-tokenLength) : token}`; } while (used.has(id));
  return id;
}
function defaultTable(title = '数据表1', id = 'table_1') { return { id, title, description: '', fields: [{ id: 'field_1', title: '名称', type: 'text' }, { id: 'field_2', title: '状态', type: 'select', options: ['未开始', '进行中', '已完成'] }, { id: 'field_3', title: '日期', type: 'date' }], records: [], views: [{ id: 'view_1', title: '表格', type: 'grid', options: {} }] }; }
export function createSmartDocument(options = {}) { const table = defaultTable(options.title ?? '数据表1', options.id ?? 'table_1'); return normalizeSmartDocument({ version: 1, activeTableId: table.id, tables: [table] }); }

export function appendSmartDocumentTables(destination, source) {
  const incoming = clone(normalizeSmartDocument(source));
  const tables = destination.tables.slice();
  if (tables.length + incoming.tables.length > SMART_DOCUMENT_LIMITS.tables)
    fail(`导入后最多可保留 ${SMART_DOCUMENT_LIMITS.tables} 张数据表，请拆分智能表格`);
  const reserved = [...tables, ...incoming.tables];
  const ids = new Map(incoming.tables.map(table => {
    const id = freshId('t', reserved, 12);
    reserved.push({ id });
    return [table.id, id];
  }));
  const remap = settings => { if (ids.has(settings?.tableId)) settings.tableId = ids.get(settings.tableId); };
  for (const table of incoming.tables) {
    const originalId = table.id;
    table.id = ids.get(originalId);
    if (tables.some(existing => existing.title === table.title)) table.title = copiedFieldTitle(tables, table.title);
    for (const field of table.fields) {
      // Row and field IDs remain scoped to the new table. Cross-document and WPS sources keep their original targets.
      if (!field.recordLinkSettings?.sourceResourceId) remap(field.recordLinkSettings);
      remap(field.lookupSettings);
      remap(field.choiceReference);
      if (field.type === 'formula') field.formula = rewriteSmartFormulaReferences(field.formula, ({ tableId, fieldId }) => {
        if (tableId === originalId) return `[#${fieldId}]`;
        if (ids.has(tableId)) return `${ids.get(tableId)}![${fieldId}]`;
      });
      // The copy has its own reminder identity. Prevent it from silently duplicating the source's active tasks.
      if (field.automationSettings?.enabled) field.automationSettings.enabled = false;
      for (const action of storedButtonActions(field.buttonSettings?.action)) remap(action);
      const extraction = field.documentExtractionSettings;
      if (!extraction?.outputs.some(output => ids.has(output.choiceReference?.tableId))) continue;
      const previousSignature = smartExtractionSettingsSignature(extraction);
      for (const output of extraction.outputs) remap(output.choiceReference);
      const signature = smartExtractionSettingsSignature(extraction);
      for (const record of table.records) {
        const value = record.values[field.id];
        if (value?.settingsSignature === previousSignature) value.settingsSignature = signature;
      }
    }
    tables.push(table);
  }
  const formulaDashboards = [...(destination.formulaDashboards ?? []), ...(incoming.formulaDashboards ?? []).map(dashboard => ({
    ...dashboard, afterTableId: ids.get(dashboard.afterTableId) ?? destination.tables.at(-1).id,
  }))];
  const document = normalizeSmartDocument({ ...destination, tables, activeTableId: ids.get(incoming.activeTableId), formulaDashboards });
  return { document, usesDifferentCalendar: JSON.stringify(destination.workdayCalendar) !== JSON.stringify(incoming.workdayCalendar) };
}

function contextMetadata(context, creating) {
  const now = context.now ?? new Date().toISOString(); timestamp(now, 'context.now'); const result = { updatedAt: now };
  const actor = context.actor == null || context.actor === '' ? undefined : string(context.actor, 256, 'context.actor', true);
  if (context.actorContact != null) result.updatedBy = normalizeSmartPerson(context.actorContact, 'context.actorContact');
  else if (actor !== undefined) result.updatedBy = actor;
  if (creating) { result.createdAt = now; if (result.updatedBy) result.createdBy = result.updatedBy; }
  return result;
}
function pruneRecordFieldHistory(record, fieldIds) {
  if (!record.fieldUpdates) return;
  const history = record.fieldUpdates.flatMap(update => {
    const kept = update.fieldIds.filter(id => !fieldIds.has(id));
    return kept.length ? [{ ...update, fieldIds: kept }] : [];
  });
  if (history.length) record.fieldUpdates = history;
  else delete record.fieldUpdates;
}
function rememberRecordFieldUpdates(record, fieldIds, metadata) {
  if (!fieldIds.length) return;
  // Keep the last edit per field and the operation order when two edits share a timestamp.
  pruneRecordFieldHistory(record, new Set(fieldIds));
  const { updatedAt, updatedBy } = metadata;
  (record.fieldUpdates ??= []).push({ fieldIds, updatedAt, ...(updatedBy ? { updatedBy } : {}) });
}
function populatedFieldIds(values) {
  return Object.keys(values).filter(id => !blank(values[id]));
}
function stampRecord(record, context, creating = false, fieldIds = []) {
  const metadata = contextMetadata(context, creating);
  if (!metadata.updatedBy) delete record.updatedBy;
  if (creating && !metadata.createdBy) delete record.createdBy;
  Object.assign(record, metadata);
  if (creating) delete record.fieldUpdates;
  rememberRecordFieldUpdates(record, creating ? populatedFieldIds(record.values) : fieldIds, metadata);
}
function atIndex(entries, item, index) { entries.splice(index === undefined ? entries.length : integer(index, 0, entries.length, 'operation.index'), 0, item); }
function move(entries, id, index, path) { const position = entries.findIndex(entry => entry.id === id); if (position < 0) fail('对象不存在', path); const [item] = entries.splice(position, 1); atIndex(entries, item, index); return item; }
function get(entries, id, label) { const item = entries.find(entry => entry.id === id); if (!item) fail(`${label}不存在`); return item; }
function insertSmartField(table, field, { index, anchor, after = false, existingValue = null }) {
  const anchorIndex = anchor ? table.fields.indexOf(anchor) : -1;
  // The first canonical field supplies reciprocal record labels. Its visual position can vary by view.
  const beforePrimary = anchorIndex === 0 && !after;
  const offset = Number(after);
  atIndex(table.fields, field, anchor ? anchorIndex + Number(after || beforePrimary) : index);
  if (anchor) for (const view of table.views) {
    const { options } = view;
    const order = options.fieldOrder ?? [];
    const rank = order.indexOf(anchor.id);
    if (rank < 0 && !(beforePrimary && view.type === 'grid')) continue;
    const placement = rank < 0 ? order.length : rank + offset;
    if (beforePrimary && !options.titleFieldId) {
      const hidden = new Set(options.hiddenFieldIds ?? []);
      if (!order.slice(0, placement).some(id => !hidden.has(id))) {
        options.titleFieldId = order.find(id => !hidden.has(id))
          ?? table.fields.find(item => item !== field && !hidden.has(item.id))?.id
          ?? anchor.id;
      }
    }
    order.splice(placement, 0, field.id);
    options.fieldOrder = order;
    const group = options.fieldGroups?.find(group => group.fieldIds.includes(anchor.id));
    if (group) group.fieldIds.push(field.id);
  }
  for (const record of table.records) record.values[field.id] = clone(existingValue);
}
export function copiedFieldTitle(fields, title) {
  const titles = new Set(fields.map(field => field.title));
  for (let sequence = 2; ; sequence++) {
    const suffix = String(sequence);
    const candidate = title.slice(0, SMART_DOCUMENT_LIMITS.title - suffix.length) + suffix;
    if (!titles.has(candidate)) return candidate;
  }
}
function cleanFieldTracking(table, id) {
  const removed = new Set([id]);
  for (const field of table.fields) if (field.trackedFieldIds?.includes(id)) field.trackedFieldIds = field.trackedFieldIds.filter(value => value !== id);
  for (const record of table.records) pruneRecordFieldHistory(record, removed);
}
function removeFieldFromGroups(options, id) {
  if (!options.fieldGroups?.some(group => group.fieldIds.includes(id))) return;
  options.fieldGroups = options.fieldGroups.map(group => ({
    ...group, fieldIds: group.fieldIds.filter(fieldId => fieldId !== id),
  })).filter(group => group.fieldIds.length);
}
function cleanFieldReferences(table, id) {
  cleanFieldTracking(table, id);
  for (const template of table.printTemplates ?? []) {
    template.fields = template.fields.filter(entry => entry.fieldId !== id);
    for (const cell of template.layout?.cells ?? []) if (cell.fieldId === id) delete cell.fieldId;
    for (const node of smartPrintTextNodes(template.textLayout?.nodes)) {
      if (node.tag === 'printVariable' && node.kind === 'field' && node.fieldId === id) unbindSmartPrintVariable(node);
    }
  }
  if (table.numbering) delete table.numbering[id];
  for (const record of table.records) {
    delete record.values[id];
    if (!record.cellStyles) continue;
    delete record.cellStyles[id];
    if (!Object.keys(record.cellStyles).length) delete record.cellStyles;
  }
  for (const view of table.views) { const options = view.options;
    for (const key of ['hiddenFieldIds', 'fieldOrder']) if (options[key]) options[key] = options[key].filter(value => value !== id);
    if (options.flowFieldId === id) options.flowFieldId = '';
    removeFieldFromGroups(options, id);
    removeFieldFromGroups(options, table.fields[0].id);
    for (const key of ['filters', 'sorts', 'groups', 'conditionalFormats']) if (options[key]) options[key] = options[key].filter(value => value.fieldId !== id);
    for (const key of ['columnWidths', 'headerColors', 'summaries']) if (options[key]) delete options[key][id];
    for (const key of ['titleFieldId', 'groupFieldId', 'dateFieldId', 'startFieldId', 'endFieldId', 'coverFieldId', 'freezeThroughFieldId']) if (options[key] === id) delete options[key];
  }
}

function replaceSmartPrintTemplates(table, input) {
  const templates = normalizeSmartPrintTemplates(input, new Set(table.fields.map(field => field.id)), 'operation.patch.printTemplates');
  const remaining = new Set(templates.map(template => template.id));
  for (const field of table.fields) {
    const settings = field.buttonSettings;
    if (settings?.action?.type === 'printRecord' && !remaining.has(settings.action.templateId)) settings.action = null;
  }
  if (templates.length) table.printTemplates = templates;
  else delete table.printTemplates;
}

function clearSmartFormButtonTargets(tables, targetTableId, targetViewId) {
  for (const table of tables) for (const field of table.fields) {
    const settings = field.buttonSettings, action = settings?.action;
    if (action?.type !== 'openForm' || smartButtonTargetTableId(action, table.id) !== targetTableId
        || targetViewId !== undefined && action.viewId !== targetViewId) continue;
    settings.action = null;
    delete settings.enabled;
  }
}

function removeSmartField(tables, table, field, { explicit = false } = {}) {
  if (table.fields.length === 1) fail('不能删除最后一个字段');
  table.fields = table.fields.filter(item => item !== field);
  for (const owner of tables) for (const item of owner.fields) {
    if (item.type !== 'formula') continue;
    const formula = invalidateSmartFormulaField(item.formula, owner.id, table.id, field.id);
    if (formula === item.formula) continue;
    if (!explicit) fail('其他公式正在引用此字段，请先修改公式');
    item.formula = formula;
  }
  cleanFieldReferences(table, field.id);
}

function retiredOutputFields(table, field) {
  if (recognitionParents.has(field.type)) {
    return table.fields.filter(item => recognitionOutputConfig(item)?.recognitionFieldId === field.id);
  }
  if (field.type === 'documentExtraction') {
    return table.fields.filter(item => item.documentExtractionOutputSettings?.extractionFieldId === field.id);
  }
  return [];
}

function reconcilePersonInfoOutputs(tables, table, field) {
  const parts = field.personInfoSettings?.parts ?? [];
  const current = new Map(table.fields.filter(column => column.personInfoOutputSettings?.sourceFieldId === field.id)
    .map(column => [column.personInfoOutputSettings.part, column]));
  for (const [part, column] of current) if (!parts.includes(part)) removeSmartField(tables, table, column);
  if (table.fields.length + parts.filter(part => !current.has(part)).length > SMART_DOCUMENT_LIMITS.fields) {
    fail('字段数量已满，请减少人员信息扩展项');
  }
  let anchor = field;
  for (const part of parts) {
    const existing = current.get(part);
    if (existing) { anchor = existing; continue; }
    const label = SMART_PERSON_INFO_PARTS[part];
    const title = table.fields.some(column => column.title === label) ? copiedFieldTitle(table.fields, label) : label;
    const column = { id: freshId('field', table.fields), title, type: 'personInfoResult',
      personInfoOutputSettings: { sourceFieldId: field.id, part } };
    insertSmartField(table, column, { anchor, after: true });
    anchor = column;
  }
}
function reciprocalRecordLink(doc, field) {
  const settings = field.recordLinkSettings;
  if (!settings?.reciprocalFieldId || settings.sourceDeleted) return null;
  const table = get(doc.tables, settings.tableId, '双向关联来源表');
  return { table, field: get(table.fields, settings.reciprocalFieldId, '双向关联对应字段') };
}
function requireBidirectionalSource(table, field) {
  if (field.type !== 'recordLink' || !field.recordLinkSettings?.tableId || isAutomaticRecordLink(field)) {
    fail('双向关联需要选择数据表并手动关联记录');
  }
  if (field.recordLinkSettings.sourceResourceId) fail('跨文件关联不支持双向关联');
  if (field.recordLinkSettings.tableId === table.id) fail('双向关联必须选择不同的数据表');
}
function updateReciprocalRecords(pair, field, changes, context) {
  const updates = planReciprocalLinkChanges(pair.table, pair.field, field.id, changes, SMART_DOCUMENT_LIMITS.options);
  for (const [record, next] of updates) {
    record.values[pair.field.id] = next;
    stampRecord(record, context, false, [pair.field.id]);
  }
}
function createReciprocalRecordLink(doc, table, field, context, sourceSettings) {
  requireBidirectionalSource(table, field);
  const settings = field.recordLinkSettings, target = get(doc.tables, settings.tableId, '双向关联来源表');
  if (target.fields.length >= SMART_DOCUMENT_LIMITS.fields) fail('来源表已达到字段数量上限，无法创建双向关联');
  const reverse = {
    id: freshId('field', target.fields), title: table.title, type: 'recordLink',
    recordLinkSettings: { tableId: table.id, multiple: settings.multiple, reciprocalFieldId: field.id },
  };
  if (sourceSettings?.viewId) reverse.recordLinkSettings.viewId = sourceSettings.viewId;
  if (sourceSettings?.filter) reverse.recordLinkSettings.filter = clone(sourceSettings.filter);
  if (sourceSettings?.displayFieldIds !== undefined) reverse.recordLinkSettings.displayFieldIds = [...sourceSettings.displayFieldIds];
  settings.reciprocalFieldId = reverse.id;
  target.fields.push(reverse);
  for (const record of target.records) record.values[reverse.id] = null;
  const changes = table.records.filter(record => !blank(record.values[field.id])).map(record => ({ record }));
  if (changes.length) updateReciprocalRecords({ table: target, field: reverse }, field, changes, context);
  return reverse;
}
function updateReciprocalField(doc, table, field, pair, bidirectional, context) {
  const settings = field.recordLinkSettings;
  if (settings?.sourceDeleted) {
    if (pair || bidirectional === true) fail('关联来源数据表已删除，请重新设置');
    return;
  }
  if (settings?.reciprocalFieldId && settings.reciprocalFieldId !== pair?.field.id) fail('双向关联对应字段由系统分配');
  const keepPair = bidirectional === true || Boolean(pair && bidirectional !== false && field.type === 'recordLink');
  if (keepPair) requireBidirectionalSource(table, field);
  if (pair && keepPair && pair.table.id === settings.tableId) {
    if (!settings.multiple && pair.table.records.some(record => record.values[pair.field.id]?.length > 1)) {
      fail('对应的双向关联字段已有多条记录，请先解除关联再切换为单条');
    }
    settings.reciprocalFieldId = pair.field.id;
    pair.field.recordLinkSettings.multiple = settings.multiple;
    return;
  }
  if (pair) removeSmartField(doc.tables, pair.table, pair.field);
  if (settings) delete settings.reciprocalFieldId;
  if (keepPair) createReciprocalRecordLink(doc, table, field, context);
}
function syncNewRecordLinks(doc, table, record, context) {
  for (const field of table.fields) {
    if (!field.recordLinkSettings?.reciprocalFieldId || blank(record.values[field.id])) continue;
    updateReciprocalRecords(reciprocalRecordLink(doc, field), field, [{ record }], context);
  }
}
function issueRecordNumbering(table, recordId) {
  if (!table.numbering) return;
  for (const sequence of Object.values(table.numbering)) {
    if (sequence.last === Number.MAX_SAFE_INTEGER) fail('编号已超出可分配范围');
    sequence.assignments[recordId] = ++sequence.last;
  }
}
function choiceMigration(field, next, input) {
  if (input === undefined) return null;
  const path = 'operation.choiceChanges';
  if (field.choiceReference || next.choiceReference) fail('引用选项不能使用本地选项迁移记录', path);
  if (!Array.isArray(field.options) || field.type !== next.type) fail('只能迁移同类型的单选或多选字段', path);
  const limit = field.retainedChoiceCount ?? SMART_DOCUMENT_LIMITS.choiceOptions;
  const targets = new Set(list(next.options, limit, 'operation.patch.options'));
  const original = new Set(field.options), changes = new Map();
  for (const item of list(input, limit, path)) {
    const { from, to } = object(item, ['from', 'to'], path);
    if (!original.has(from) || changes.has(from)) fail('原选项不存在或重复', path);
    if (to !== null && !targets.has(to)) fail('改名后选项须存在于新列表', path);
    changes.set(from, to);
  }
  const kept = new Set();
  for (const from of original) {
    const to = changes.has(from) ? changes.get(from) : from;
    if (to === null) continue;
    if (!targets.has(to)) fail('须明确每个旧选项是保留、改名还是删除', path);
    if (kept.has(to)) fail('多个旧选项不能合并为同一个名称', path);
    kept.add(to);
  }
  return changes;
}
function migrateChoiceValue(value, changes) {
  if (!Array.isArray(value)) return changes.has(value) ? changes.get(value) : value;
  if (!value.some(item => changes.has(item))) return value;
  const kept = value.map(item => changes.has(item) ? changes.get(item) : item).filter(item => item !== null);
  return kept.length ? kept : null;
}
function migrateActionConditionChoices(rules, fieldId, changes, description) {
  for (const rule of rules) {
    if (rule.fieldId !== fieldId || rule.sourceFieldId !== undefined || !exactChoiceFilterOperators.has(rule.operator) || blank(rule.value)) continue;
    const values = Array.isArray(rule.value) ? rule.value : [rule.value];
    if (values.some(value => changes.get(value) === null)) fail(`${description}使用了待删除的选项，请先调整条件`);
    rule.value = migrateChoiceValue(rule.value, changes);
  }
}
function storedButtonActions(action) {
  return smartButtonFlowSteps(action).flatMap(step => step.type === 'sendWpsMessage'
    ? (step.interactions ?? []).map(interaction => interaction.action) : [step]);
}
function migrateChoiceReferences(doc, table, field, changes) {
  for (const owner of doc.tables) for (const button of owner.fields) for (const action of storedButtonActions(button.buttonSettings?.action)) {
    if (smartButtonTargetTableId(action, owner.id) !== table.id) continue;
    if (action.type === 'branch') for (const path of action.branches) {
      migrateActionConditionChoices(path.conditions, field.id, changes, `按钮“${button.title}”的分支条件`);
    }
    if (action.type === 'showGlobalPrompt' && action.conditions) {
      migrateActionConditionChoices(action.conditions, field.id, changes, `按钮“${button.title}”的提示条件`);
    }
    if (action.scope?.type === 'matching') {
      migrateActionConditionChoices(action.scope.conditions, field.id, changes, `按钮“${button.title}”的目标记录条件`);
    }
    for (const update of smartButtonFieldUpdates(action)) {
      if (update.fieldId !== field.id || !own(update, 'value') || update.value === null) continue;
      const selected = Array.isArray(update.value) ? update.value : [update.value];
      if (selected.some(value => changes.get(value) === null)) fail(`按钮“${button.title}”使用了待删除的选项，请先调整按钮设置`);
      update.value = migrateChoiceValue(update.value, changes);
    }
  }
  for (const actionField of table.fields) {
    const buttonRules = actionField.buttonSettings?.conditions;
    const automationRules = actionField.automationSettings?.conditions;
    if (buttonRules) migrateActionConditionChoices(buttonRules, field.id, changes, `按钮“${actionField.title}”的条件`);
    if (automationRules) migrateActionConditionChoices(automationRules, field.id, changes, `自动任务“${actionField.title}”`);
  }
  for (const { options } of table.views) for (const key of ['filters', 'conditionalFormats']) {
    if (!options[key]) continue;
    options[key] = options[key].flatMap(rule => {
      const membership = ['in', 'notIn'].includes(rule.operator);
      const equality = ['eq', 'ne'].includes(rule.operator) && (!Array.isArray(rule.value) || field.type === 'multiSelect');
      if (rule.fieldId !== field.id || !membership && !equality || rule.value == null) return [rule];
      const value = migrateChoiceValue(rule.value, changes);
      return value === null ? [] : [{ ...rule, value }];
    });
  }
  for (const local of doc.tables) for (const relation of local.fields) {
    const { lookupSettings, recordLinkSettings } = relation;
    if (lookupSettings?.sourceDeleted) continue;
    const rules = lookupSettings?.rules ?? recordLinkSettings?.filter?.rules;
    if (!rules?.length) continue;
    const link = lookupSettings?.source === 'relation' && local.fields.find(item => item.id === lookupSettings.linkFieldId);
    const source = link ? localRecordLinkTableId(link, local.id)
      : lookupSettings?.tableId ?? (recordLinkSettings && localRecordLinkTableId(relation, local.id));
    if (source !== table.id) continue;
    for (const rule of rules) {
      if (rule.targetFieldId !== field.id || isTextLookupOperator(rule.operator)) continue;
      const renamed = changes.get(rule.value);
      if (renamed != null) rule.value = renamed;
    }
  }
}

function addSmartRecord(doc, table, raw, context, { index, parentId, path = 'operation.record' } = {}) {
  object(raw, ['id', 'values', 'parentId'], path);
  const inputValues = raw.values ?? {};
  object(inputValues, table.fields.map(field => field.id), `${path}.values`);
  const values = {}, metadata = contextMetadata(context, true);
  let creationDateTime;
  for (const field of table.fields) {
    let inputValue = field.choiceReference ? null : field.defaultValue ?? null;
    if (own(inputValues, field.id)) inputValue = inputValues[field.id];
    else if (field.dateDefault === 'recordCreated') inputValue = creationDateTime ??= smartDateTimeInShanghai(metadata.createdAt);
    else if (field.contactDefault === 'recordCreator' && context.actorContact != null) inputValue = [context.actorContact];
    else if (field.type === 'address' && inputValue == null) inputValue = smartAddressPresetDefault(field.addressSettings);
    const readonly = readonlyTypes.has(field.type);
    if (readonly && own(inputValues, field.id) && !blank(inputValue)) fail('计算或元信息字段不能直接编辑');
    values[field.id] = readonly ? null : coerceSmartValue(field, inputValue);
  }
  const id = identifier(raw.id ?? freshId('record', table.records), `${path}.id`);
  const issues = validateSmartRecord(table, values, { recordId: id }).filter(issue => issue.code !== 'required');
  if (issues.length) fail(issues.map(issue => issue.message).join('；'));
  const record = { id, values, ...metadata };
  rememberRecordFieldUpdates(record, populatedFieldIds(values), metadata);
  issueRecordNumbering(table, id);
  const parent = parentId ?? raw.parentId;
  assertSmartParentChange(table.records, id, parent);
  if (parent != null) record.parentId = parent;
  atIndex(table.records, record, index);
  const linked = table.fields.filter(field => field.choiceReference && values[field.id] != null);
  if (linked.length) {
    const resolve = createChoiceReferenceResolver(doc.tables);
    for (const field of linked) assertChoiceReferenceWrite(resolve, field, values);
  }
  syncNewRecordLinks(doc, table, record, context);
}

function updateSmartRecord(doc, table, record, values, context, recordLinksToRetain = record.values) {
  object(values, table.fields.map(field => field.id), 'operation.values');
  const issues = validateSmartRecord(table, values, { recordId: record.id, previousValues: record.values, recordLinksToRetain });
  if (issues.length) fail(issues.map(issue => issue.message).join('；'));
  const changedFields = [], linkedChanges = [];
  for (const [id, value] of Object.entries(values)) {
    const field = get(table.fields, id, '字段');
    if (isRetiredSmartField(field)) {
      if (!blank(value) || !blank(record.values[id])) fail('此字段已停用，原有结果只读');
      continue;
    }
    const previous = record.values[id];
    const next = coerceSmartValue(field, value, previous, recordLinksToRetain[id]);
    if (JSON.stringify(previous) === JSON.stringify(next)) continue;
    record.values[id] = next;
    if (field.choiceReference) linkedChanges.push({ field, previous });
    const pair = reciprocalRecordLink(doc, field);
    if (pair) updateReciprocalRecords(pair, field, [{ record, previous }], context);
    changedFields.push(id);
  }
  if (linkedChanges.length) {
    const resolve = createChoiceReferenceResolver(doc.tables);
    for (const { field, previous } of linkedChanges) assertChoiceReferenceWrite(resolve, field, record.values, previous);
  }
  if (changedFields.length) stampRecord(record, context, false, changedFields);
}

function updateSmartRecordStyles(table, recordIds, styles) {
  const path = 'operation.recordIds';
  const ids = list(recordIds, SMART_DOCUMENT_LIMITS.records, path, 1)
    .map((id, index) => identifier(id, `${path}[${index}]`));
  unique(ids, path, '记录标识不能重复');
  const records = new Map(table.records.map(record => [record.id, record]));
  if (ids.some(id => !records.has(id))) fail('记录不存在', path);
  const assignments = normalizeSmartButtonStyles(styles);
  const fields = new Map(table.fields.map(field => [field.id, field]));
  if (assignments.some(({ fieldId }) => !canStyleSmartButtonField(fields.get(fieldId)))) fail('样式字段不存在或不可设置');
  for (const id of ids) {
    const record = records.get(id);
    const current = record.cellStyles ?? {};
    for (const { fieldId, ...patch } of assignments) {
      const next = { ...current[fieldId] };
      for (const [key, value] of Object.entries(patch)) {
        if (value === null) delete next[key];
        else next[key] = value;
      }
      if (Object.keys(next).length) current[fieldId] = next;
      else delete current[fieldId];
    }
    if (Object.keys(current).length) record.cellStyles = current;
    else delete record.cellStyles;
  }
}

/** Apply to a private draft; any error rejects the whole batch and leaves input untouched. */
export function applySmartDocumentOperations(input, operations, context = {}) {
  let doc = normalizeSmartDocument(input); safeJSON(operations); list(operations, 1000, 'operations');
  for (const op of operations) {
    if (op?.type === 'table:activate') {
      object(op, ['type', 'tableId'], 'operation');
      doc.activeTableId = get(doc.tables, op.tableId, '数据表').id;
      continue;
    }
    if (op?.type === 'formulaDashboards:update') {
      object(op, ['type', 'formulaDashboards'], 'operation');
      doc = normalizeSmartDocument({ ...doc, formulaDashboards: op.formulaDashboards });
      continue;
    }
    if (op?.type === 'workdayCalendar:update') {
      object(op, ['type', 'calendar'], 'operation');
      if (op.calendar === null) delete doc.workdayCalendar;
      else doc.workdayCalendar = normalizeSmartWorkdayCalendar(op.calendar, 'operation.workdayCalendar');
      doc = normalizeSmartDocument(doc);
      continue;
    }
    const keys = op?.type === 'record:addMany' ? ['type', 'tableId', 'records', 'index']
      : op?.type === 'record:updateMany' ? ['type', 'tableId', 'recordIds', 'values', 'records']
      : op?.type === 'record:pasteLinks' ? ['type', 'tableId', 'recordId', 'fieldId', 'links', 'records']
      : op?.type === 'record:style' ? ['type', 'tableId', 'recordIds', 'styles']
      : op?.type === 'record:correctExtraction' ? ['type', 'tableId', 'recordId', 'fieldId', 'value']
      : op?.type === 'record:applyWorkflow' ? ['type', 'tableId', 'fieldId', 'results']
      : ['record:applyInvoice', 'record:applyOcr', 'record:applyExtraction'].includes(op?.type) ? ['type', 'tableId', 'fieldId', 'sourceFieldId', 'results']
      : ['type', 'tableId', 'table', 'patch', 'field', 'fieldId', 'record', 'recordId', 'recordIds', 'values', 'option', 'choiceChanges', 'view', 'viewId', 'index', 'position', 'parentId', 'cascade', 'bidirectional'];
    object(op, keys, 'operation');
    const [kind, action, extra] = String(op.type).split(':'); if (extra || !['table', 'field', 'record', 'view'].includes(kind)) fail('不支持的操作');
    const printDetails = ['table:remove', 'field:update', 'field:remove'].includes(op.type) ? smartPrintDetailReferences(doc.tables) : [];
    if (op.choiceChanges !== undefined && op.type !== 'field:update') fail('只有更新字段时可迁移选项');
    if (op.position !== undefined && (op.type !== 'field:add' || op.index !== undefined || !['before', 'after'].includes(op.position))) {
      fail('新增字段的相对插入位置须为前方或后方，且不能同时指定序号');
    }
    if (op.bidirectional !== undefined && (typeof op.bidirectional !== 'boolean' || !['field:add', 'field:update'].includes(op.type))) {
      fail('双向关联开关只能在添加或更新字段时设置，须为布尔值');
    }
    if (kind === 'table' && action === 'add') {
      const raw = op.table ?? {};
      object(raw, ['id', 'title', 'description', 'fields', 'records', 'views', 'printTemplates'], 'operation.table');
      const table = { ...defaultTable(raw.title ?? '数据表', raw.id ?? freshId('table', doc.tables)), ...clone(raw) };
      for (const field of list(table.fields, SMART_DOCUMENT_LIMITS.fields, 'operation.table.fields', 1)) assertNewSmartField(field);
      atIndex(doc.tables, table, op.index);
      doc.activeTableId = table.id;
    }
    else {
      const table = get(doc.tables, op.tableId, '数据表');
      if (kind === 'table') {
        if (action === 'update') {
          object(op.patch, ['title', 'description', 'printTemplates'], 'operation.patch');
          const { printTemplates, ...metadata } = op.patch;
          Object.assign(table, clone(metadata));
          if (own(op.patch, 'printTemplates')) replaceSmartPrintTemplates(table, printTemplates);
        }
        else if (action === 'remove') {
          if (doc.tables.length === 1) fail('不能删除最后一个数据表');
          if (doc.formulaDashboards) {
            const previous = doc.tables[doc.tables.indexOf(table) - 1];
            for (const dashboard of doc.formulaDashboards) {
              if (dashboard.afterTableId !== table.id) continue;
              if (previous) dashboard.afterTableId = previous.id;
              else delete dashboard.afterTableId;
            }
          }
          for (const owner of doc.tables.filter(item => item !== table)) {
            const affected = new Set();
            for (const field of owner.fields) {
              if (field.type === 'formula') field.formula = invalidateSmartFormulaTable(field.formula, table.id);
              if (field.type !== 'recordLink' || localRecordLinkTableId(field, owner.id) !== table.id) continue;
              field.recordLinkSettings.sourceDeleted = true;
              affected.add(field.id);
              if (field.defaultValue !== undefined) field.defaultValue = null;
            }
            const affectedIds = [...affected];
            for (const record of affected.size ? owner.records : []) {
              const cleared = affectedIds.filter(id => !blank(record.values[id]));
              for (const id of cleared) record.values[id] = null;
              if (cleared.length) stampRecord(record, context, false, cleared);
            }
            for (const { lookupSettings } of owner.fields) {
              if (lookupSettings?.tableId === table.id || affected.has(lookupSettings?.linkFieldId)) lookupSettings.sourceDeleted = true;
            }
          }
          doc.tables = doc.tables.filter(item => item !== table);
          clearSmartFormButtonTargets(doc.tables, table.id);
          if (doc.activeTableId === table.id) doc.activeTableId = doc.tables[0].id;
        }
        else if (action === 'duplicate') {
          const next = clone(table);
          next.id = freshId('table', doc.tables);
          next.title = `${table.title.slice(0, 251)} 副本`;
          delete next.numbering;
          const ids = new Map(next.records.map((record, i) => [record.id, `record_copy_${i + 1}`]));
          const linkFields = next.fields.filter(field => field.type === 'recordLink' && localRecordLinkTableId(field, table.id) === table.id);
          for (const field of linkFields) {
            if (field.recordLinkSettings) field.recordLinkSettings.tableId = next.id;
            if (field.defaultValue) field.defaultValue = field.defaultValue.map(id => ids.get(id));
          }
          for (const field of next.fields) if (field.lookupSettings?.tableId === table.id && !field.lookupSettings.sourceDeleted) field.lookupSettings.tableId = next.id;
          for (const field of next.fields) if (field.choiceReference?.tableId === table.id) field.choiceReference.tableId = next.id;
          for (const field of next.fields) {
            const settings = field.documentExtractionSettings;
            if (!settings?.outputs.some(output => output.choiceReference?.tableId === table.id)) continue;
            const before = smartExtractionSettingsSignature(settings);
            for (const output of settings.outputs) if (output.choiceReference?.tableId === table.id) output.choiceReference.tableId = next.id;
            const after = smartExtractionSettingsSignature(settings);
            for (const record of next.records) if (record.values[field.id]?.settingsSignature === before) record.values[field.id].settingsSignature = after;
          }
          for (const field of next.fields) {
            for (const buttonAction of storedButtonActions(field.buttonSettings?.action)) {
              if (buttonAction.tableId === table.id) buttonAction.tableId = next.id;
            }
          }
          for (const record of next.records) {
            record.id = ids.get(record.id);
            if (record.parentId) record.parentId = ids.get(record.parentId);
            for (const { id } of linkFields) if (record.values[id]) record.values[id] = record.values[id].map(target => ids.get(target));
            stampRecord(record, context, true);
          }
          for (const { options } of next.views) {
            if (options.recordOrder) options.recordOrder = options.recordOrder.map(id => ids.get(id));
            for (const item of options.flowEmbeds ?? []) item.recordId = ids.get(item.recordId);
            for (const item of options.flowPositions ?? []) item.recordId = ids.get(item.recordId);
          }
          for (const field of next.fields) {
            const pair = reciprocalRecordLink(doc, field);
            if (pair) createReciprocalRecordLink(doc, next, field, context, pair.field.recordLinkSettings);
          }
          atIndex(doc.tables, next, op.index);
          doc.activeTableId = next.id;
        }
        else fail('不支持的数据表操作');
      } else if (kind === 'field') {
        if (action === 'add') {
          const raw = op.field ?? {};
          assertNewSmartField(raw);
          const dateFormat = raw.type === 'date' && !own(raw, 'dateFormat') ? { dateFormat: { pattern: 'YYYY/MM/DD', showWeekday: false } } : {};
          const field = normalizeField({ id: freshId('field', table.fields), title: '新字段', type: 'text', ...dateFormat, ...clone(raw) }, 'operation.field');
          if (field.type === 'personInfoResult') fail('请在来源字段中勾选需要创建的人员信息扩展列');
          const anchor = op.position === undefined ? null : get(table.fields, op.fieldId, '字段');
          insertSmartField(table, field, { index: op.index, anchor, after: op.position === 'after', existingValue: field.choiceReference ? null : field.defaultValue });
          updateReciprocalField(doc, table, field, null, op.bidirectional, context);
          if (field.personInfoSettings) reconcilePersonInfoOutputs(doc.tables, table, field);
        }
        else {
          const field = get(table.fields, op.fieldId, '字段');
          if (action === 'update') { object(op.patch, fieldSettings, 'operation.patch'); const next = { ...field, ...clone(op.patch) };
            if ((field.type === 'invoiceResult' || next.type === 'invoiceResult') && (next.type !== field.type || own(op.patch, 'invoiceOutputSettings'))) {
              fail('请在电子发票识别字段中调整输出列');
            }
            if ((field.type === 'ocrResult' || next.type === 'ocrResult') && (next.type !== field.type || own(op.patch, 'ocrOutputSettings'))) {
              fail('证照识别结果列的来源和类型由识别字段配置');
            }
            if ((field.type === 'documentExtractionResult' || next.type === 'documentExtractionResult')
              && (next.type !== field.type || own(op.patch, 'documentExtractionOutputSettings'))) fail('请在文档提取字段中编辑扩展列设置');
            if ((field.type === 'personInfoResult' || next.type === 'personInfoResult')
              && (next.type !== field.type || own(op.patch, 'personInfoOutputSettings'))) fail('请在来源字段中编辑人员信息扩展设置');
            if (op.patch.maxLength != null && !own(op.patch, 'textLengthLimit')) delete next.textLengthLimit;
            if (op.patch.textLengthLimit != null && !own(op.patch, 'maxLength')) delete next.maxLength;
            if (next.type === 'progress' && op.patch.progressRange === null) next.progressRange = SMART_PROGRESS_DEFAULT_RANGE;
            if (next.type !== field.type) { if (!['select', 'multiSelect'].includes(next.type)) { delete next.options; delete next.optionColors; delete next.retainedChoiceCount; delete next.retainUnlistedChoices; } if (next.type !== 'contact') delete next.multipleContacts; if (next.type !== 'formula') delete next.formula; if (!textTypes.has(next.type) && !own(op.patch, 'maxLength')) delete next.maxLength;
            if (!textTypes.has(next.type) && !own(op.patch, 'textLengthLimit')) delete next.textLengthLimit;
            if (!['select', 'multiSelect'].includes(next.type) && !own(op.patch, 'allowAddOptions')) delete next.allowAddOptions;
            if (!supportsChoiceReference(next.type) && !own(op.patch, 'choiceReference')) delete next.choiceReference;
            if (next.type !== 'number' && !own(op.patch, 'numberFormat')) delete next.numberFormat;
            if (!(metadataTimeTypes.has(next.type) && metadataTimeTypes.has(field.type)) && !own(op.patch, 'timeFormat')) delete next.timeFormat;
            if (next.type !== 'currency' && !own(op.patch, 'currencyFormat')) delete next.currencyFormat;
            if (!own(op.patch, 'numericRange')) delete next.numericRange;
            if (next.type !== 'progress' && !own(op.patch, 'progressRange')) delete next.progressRange;
            if (!own(op.patch, 'dateRange')) delete next.dateRange;
            if (!own(op.patch, 'timeRange')) delete next.timeRange;
            if (next.type !== 'percent' && !own(op.patch, 'percentPrecision')) delete next.percentPrecision;
            if (next.type !== 'rating' && !own(op.patch, 'ratingMaximum')) delete next.ratingMaximum;
            if (next.type !== 'barcode' && !own(op.patch, 'barcodeScanOnly')) delete next.barcodeScanOnly;
            if (next.type !== 'address' && !own(op.patch, 'addressSettings')) delete next.addressSettings;
            if (next.type !== 'attachment' && !own(op.patch, 'attachmentSettings')) delete next.attachmentSettings;
            if (next.type !== 'recordLink' && !own(op.patch, 'recordLinkSettings')) delete next.recordLinkSettings;
            if (!isSmartLookupField(next) && !own(op.patch, 'lookupSettings')) delete next.lookupSettings;
            if (next.type !== 'numbering' && !own(op.patch, 'numberingFormat')) delete next.numberingFormat;
            if (next.type !== 'formula' && !own(op.patch, 'formulaResultFormat')) delete next.formulaResultFormat;
            if (next.type !== 'formula' && !own(op.patch, 'formulaEditorMode')) delete next.formulaEditorMode;
            if (next.type !== 'tenure' && !own(op.patch, 'tenureSettings')) delete next.tenureSettings;
            if (next.type !== 'dateInterval' && !own(op.patch, 'dateIntervalSettings')) delete next.dateIntervalSettings;
            if (next.type !== 'duplicateMark' && !own(op.patch, 'duplicateMarkSettings')) delete next.duplicateMarkSettings;
            if (next.type !== 'accumulation' && !own(op.patch, 'accumulationSettings')) delete next.accumulationSettings;
            if (next.type !== 'idCardExtract' && !own(op.patch, 'idCardExtractSettings')) delete next.idCardExtractSettings;
            if (!own(SMART_TRANSFORM_TITLES, next.type) && !own(op.patch, 'transformSettings')) delete next.transformSettings;
            if (next.type !== 'invoiceRecognition' && !own(op.patch, 'invoiceRecognitionSettings')) delete next.invoiceRecognitionSettings;
            if (next.type !== 'ocrRecognition' && !own(op.patch, 'ocrRecognitionSettings')) delete next.ocrRecognitionSettings;
            if (next.type !== 'documentExtraction' && !own(op.patch, 'documentExtractionSettings')) delete next.documentExtractionSettings;
            if (next.type !== 'date' && !own(op.patch, 'dateDefault')) delete next.dateDefault;
            if (next.type !== 'contact' && !own(op.patch, 'contactDefault')) delete next.contactDefault;
            if (next.type !== 'contact' && !own(op.patch, 'noticeNewContact')) delete next.noticeNewContact;
            if (next.type !== 'contact' && next.type !== 'createdBy' && !own(op.patch, 'personInfoSettings')) delete next.personInfoSettings;
            if (next.type !== 'department' && !own(op.patch, 'departmentSettings')) delete next.departmentSettings;
            if (next.type !== 'url' && !own(op.patch, 'urlButtonText')) delete next.urlButtonText;
            if (next.type !== 'cascade' && !own(op.patch, 'cascadeSettings')) delete next.cascadeSettings;
            if (next.type !== 'button' && !own(op.patch, 'buttonSettings')) delete next.buttonSettings;
            if (next.type !== 'automation' && !own(op.patch, 'automationSettings')) delete next.automationSettings;
            if (field.type === 'cascade' && textTypes.has(next.type) && !own(op.patch, 'defaultValue') && next.defaultValue != null) {
              next.defaultValue = smartCascadeText(field.cascadeSettings, next.defaultValue, true);
            }
            if (field.type === 'address' && textTypes.has(next.type) && !own(op.patch, 'defaultValue') && next.defaultValue != null) {
              next.defaultValue = smartAddressText(next.defaultValue);
            }
            if (field.type === 'url' && !own(op.patch, 'defaultValue') && next.defaultValue != null) next.defaultValue = smartHyperlinkAddress(next.defaultValue);
            if (field.type === 'checkbox' && ['text', 'longText'].includes(next.type) && !own(op.patch, 'defaultValue') && typeof next.defaultValue === 'boolean') {
              next.defaultValue = String(Number(next.defaultValue));
            }
            if (!(metadataTimeTypes.has(next.type) && metadataTimeTypes.has(field.type)) && !own(op.patch, 'dateFormat')) delete next.dateFormat;
            if (!metadataScopeTypes.has(next.type) && !own(op.patch, 'trackedFieldIds')) delete next.trackedFieldIds;
            if (field.type === 'richText' && textTypes.has(next.type) && !own(op.patch, 'defaultValue') && isSmartRichText(next.defaultValue)) {
              next.defaultValue = plainSmartRichText(next.defaultValue);
            }
          }
            if (field.choiceReference && supportsChoiceReference(next.type) && !next.choiceReference) {
              next.options = [...new Set([...(next.options ?? []), ...table.records.flatMap(record => record.values[field.id] ?? [])])];
            }
            const changes = choiceMigration(field, next, op.choiceChanges);
            if (changes?.size) {
              if (field.defaultValue !== undefined && !own(op.patch, 'defaultValue')) next.defaultValue = migrateChoiceValue(field.defaultValue, changes);
              if (field.optionColors && !own(op.patch, 'optionColors')) {
                next.optionColors = field.optionColors.flatMap(({ value, color }) => {
                  const label = migrateChoiceValue(value, changes);
                  return label === null ? [] : [{ value: label, color }];
                });
              }
              migrateChoiceReferences(doc, table, field, changes);
            } else if (field.optionColors && own(op.patch,'options') && !own(op.patch,'optionColors')) next.optionColors = field.optionColors.filter(item => next.options?.includes(item.value));
            if (field.type === 'address' && next.type === 'address' && plain(op.patch.addressSettings)) {
              next.addressSettings = { ...field.addressSettings, ...next.addressSettings };
            }
            const normalized = normalizeField(next, 'operation.field');
            assertAvailableSmartField(normalized, field);
            const archivedOutputs = normalized.type !== field.type ? retiredOutputFields(table, field) : [];
            if (isRetiredSmartField(field) && normalized.type !== field.type) {
              const archivedFields = [field, ...archivedOutputs];
              if (table.records.some(record => archivedFields.some(column => !blank(record.values[column.id])))) {
                fail('原有字段含有历史结果，无法直接更改字段类型');
              }
            }
            if (personMetadataTypes.has(field.type) && !personMetadataTypes.has(normalized.type)) {
              for (const { options } of table.views) for (const key of ['filters', 'conditionalFormats']) {
                if (options[key]) options[key] = options[key].filter(rule => rule.fieldId !== field.id || !hasTypedPersonOperand(rule.value));
              }
            }
            const dropsDateRange = supportsSmartDateRangeFilter(field) && !supportsSmartDateRangeFilter(normalized);
            const changesPercentageUnit = (field.type === 'percent') !== (normalized.type === 'percent');
            const dropsNumericRange = supportsSmartNumericViewRange(field) && (!supportsSmartNumericViewRange(normalized) || changesPercentageUnit);
            const dropsDateFilters = field.type === 'date' && normalized.type !== 'date';
            const dropsRange = dropsDateRange || dropsNumericRange;
            const requiresOrderedBounds = field.type === 'number' && normalized.type !== 'number' && supportsSmartNumericViewRange(normalized);
            if (dropsRange || dropsDateFilters || requiresOrderedBounds) {
              for (const { options } of table.views) {
                if (!options.filters) continue;
                options.filters = options.filters.filter(rule => {
                  if (rule.fieldId !== field.id) return true;
                  if (rule.operator !== 'between') {
                    return !(dropsDateFilters && (rule.operator === 'dateValues' || isSmartRelativeDateOperand(rule.value)));
                  }
                  if (dropsRange) return false;
                  if (!requiresOrderedBounds) return true;
                  const { min, max } = rule.value;
                  return min !== null && max !== null && min <= max;
                });
              }
            }
            if (field.type === 'cascade' && normalized.type === 'cascade') assertSmartCascadeChange(normalized, table.records);
            if (field.type === 'rating' && normalized.type === 'rating'
              && table.records.some(record => record.values[field.id] > (normalized.ratingMaximum ?? SMART_RATING_MAXIMUM))) {
              fail('已有记录的评分超过新的等级数量，请先调整评分');
            }
            if (isAutomaticRecordLink(normalized) && (!blank(field.defaultValue) || table.records.some(record => !blank(record.values[field.id])))) {
              fail('请先清空已有的关联记录和默认值，再切换为自动匹配');
            }
            if (field.type === 'recordLink' && normalized.type === 'recordLink'
              && (field.recordLinkSettings?.sourceResourceId !== normalized.recordLinkSettings?.sourceResourceId
                || field.recordLinkSettings?.wpsSource?.driveId !== normalized.recordLinkSettings?.wpsSource?.driveId
                || field.recordLinkSettings?.wpsSource?.fileId !== normalized.recordLinkSettings?.wpsSource?.fileId
                || recordLinkTableId(field, table.id) !== recordLinkTableId(normalized, table.id))
              && (table.records.some(record => !blank(record.values[field.id]))
                || (!blank(field.defaultValue) && !blank(normalized.defaultValue)))) {
              fail('请先清空已有的关联记录和默认值，再修改来源数据表');
            }
            for (const record of table.records) {
              const old = field.type === 'numbering' && !readonlyTypes.has(normalized.type)
                ? formatSmartNumbering(field.numberingFormat, table.numbering[field.id].assignments[record.id], record.createdAt)
                : record.values[field.id];
              if (isRetiredSmartField(normalized)) continue;
              if (!blank(old) && readonlyTypes.has(normalized.type)) fail('不能将含有值的字段直接改为计算或元信息字段');
              const value = changes?.size ? migrateChoiceValue(old, changes)
                : field.type === 'cascade' && textTypes.has(normalized.type) && old != null ? smartCascadeText(field.cascadeSettings, old, true)
                : field.type === 'address' && textTypes.has(normalized.type) && old != null ? smartAddressText(old)
                : field.type === 'checkbox' && ['text', 'longText'].includes(normalized.type) && typeof old === 'boolean' ? String(Number(old))
                : textTypes.has(field.type) && normalized.type === 'pageLink' && old != null ? parsePageLinks(old)
                : field.type === 'pageLink' && textTypes.has(normalized.type) && old != null ? (old ?? []).join(',')
                : field.type === 'url' && normalized.type !== 'url' && old != null ? smartHyperlinkAddress(old) : old;
              if (changes?.size && normalized.required && !blank(old) && blank(value)) fail(`删除选项会清空必填字段“${field.title}”，请先调整记录`);
              const retainedLinks = isManualOneWayRecordLink(field) && field.recordLinkSettings?.multiple === false ? old : undefined;
              record.values[field.id] = readonlyTypes.has(normalized.type) ? null : coerceSmartValue(normalized, value, old, retainedLinks);
              if (normalized.progressRange && field.type !== 'progress' && record.values[field.id] !== value) {
                const rangeIssue = smartFieldRangeIssue(normalized, record.values[field.id]);
                if (rangeIssue) fail(`${normalized.title}：${rangeIssue.message}`);
              }
            }
            updateReciprocalField(doc, table, normalized, reciprocalRecordLink(doc, field), op.bidirectional, context);
            table.fields[table.fields.indexOf(field)] = normalized;
            for (const output of archivedOutputs) removeSmartField(doc.tables, table, output);
            if (field.personInfoSettings || normalized.personInfoSettings) reconcilePersonInfoOutputs(doc.tables, table, normalized);
            if (field.type === 'numbering' && normalized.type !== 'numbering') delete table.numbering[field.id];
            if (!isTrackableSmartField(normalized)
              && (isTrackableSmartField(field) || hasGeneratedRecordHistory(field.type) && normalized.type !== field.type)) {
              cleanFieldTracking(table, field.id);
            }
          } else if (action === 'duplicate') {
            assertAvailableSmartField(field);
            if (field.type === 'personInfoResult') fail('请复制来源字段以创建一组人员信息扩展列');
            const next = { ...clone(field), id: freshId('field', table.fields), title: copiedFieldTitle(table.fields, field.title) };
            insertSmartField(table, next, { anchor: field, after: true });
            if (next.personInfoSettings) reconcilePersonInfoOutputs(doc.tables, table, next);
            const pair = reciprocalRecordLink(doc, field);
            if (pair) {
              const reverseTitle = copiedFieldTitle(pair.table.fields, pair.field.title);
              const reverse = createReciprocalRecordLink(doc, table, next, context, pair.field.recordLinkSettings);
              reverse.title = reverseTitle;
            }
          } else if (action === 'remove') {
            for (const output of retiredOutputFields(table, field)) removeSmartField(doc.tables, table, output);
            if (recognitionOutputs.has(field.type)) {
              const { recognitionFieldId, part } = recognitionOutputConfig(field);
              const settings = recognitionConfig(get(table.fields, recognitionFieldId, '识别字段'));
              settings.parts = settings.parts.filter(item => item !== part);
            }
            if (field.type === 'documentExtractionResult') {
              const { extractionFieldId, outputId } = field.documentExtractionOutputSettings;
              const settings = get(table.fields, extractionFieldId, '文档提取字段').documentExtractionSettings;
              settings.outputs = settings.outputs.filter(item => item.id !== outputId);
              for (const record of table.records) record.values[extractionFieldId] = null;
            }
            if (field.personInfoSettings) {
              for (const output of table.fields.filter(column => column.personInfoOutputSettings?.sourceFieldId === field.id)) removeSmartField(doc.tables, table, output);
            }
            if (field.type === 'personInfoResult') {
              const { sourceFieldId, part } = field.personInfoOutputSettings;
              const settings = get(table.fields, sourceFieldId, '人员信息来源字段').personInfoSettings;
              settings.parts = settings.parts.filter(item => item !== part);
            }
            const pair = reciprocalRecordLink(doc, field);
            removeSmartField(doc.tables, table, field, { explicit: true });
            if (pair) removeSmartField(doc.tables, pair.table, pair.field);
          }
          else if (action === 'move') {
            move(table.fields, field.id, op.index, 'operation.fieldId');
            for (const view of table.views) removeFieldFromGroups(view.options, table.fields[0].id);
          } else fail('不支持的字段操作');
        }
      } else if (kind === 'view') {
        if (action === 'add') { atIndex(table.views, { id: freshId('view', table.views), title: SMART_VIEW_TYPES[op.view?.type] ?? '新视图', type: 'grid', options: {}, ...clone(op.view ?? {}) }, op.index); }
        else { const view = get(table.views, op.viewId, '视图');
          if (action === 'update') {
            object(op.patch, ['title', 'type', 'options'], 'operation.patch');
            const wasForm = view.type === 'form';
            Object.assign(view, clone(op.patch));
            if (wasForm && view.type !== 'form') clearSmartFormButtonTargets(doc.tables, table.id, view.id);
          }
          else if (action === 'remove') {
            if (table.views.length === 1) fail('不能删除最后一个视图');
            table.views = table.views.filter(item => item !== view);
            if (view.type === 'form') clearSmartFormButtonTargets(doc.tables, table.id, view.id);
            for (const item of doc.tables) for (const field of item.fields) {
              const settings = field.recordLinkSettings;
              // Keep an automatic link scoped to the deleted view so it yields no matches.
              if (settings?.tableId === table.id && !settings.sourceDeleted && !settings.sourceResourceId
                  && settings.viewId === view.id && !isAutomaticRecordLink(field)) delete settings.viewId;
            }
          }
          else if (action === 'duplicate') { const next = clone(view); next.id = freshId('view', table.views); next.title = `${view.title.slice(0, 251)} 副本`; atIndex(table.views, next, op.index); }
          else if (action === 'move') move(table.views, view.id, op.index, 'operation.viewId'); else fail('不支持的视图操作');
        }
      } else if (kind === 'record') {
        if (action === 'style') {
          updateSmartRecordStyles(table, op.recordIds, op.styles);
        } else if (action === 'add') {
          const raw = op.record ?? { values: op.values ?? {} };
          addSmartRecord(doc, table, raw, context, { index: op.index, parentId: op.parentId });
        } else if (action === 'addMany') {
          const rows = list(op.records, SMART_DOCUMENT_LIMITS.records, 'operation.records', 1);
          if (table.records.length + rows.length > SMART_DOCUMENT_LIMITS.records) fail(`最多可有 ${SMART_DOCUMENT_LIMITS.records} 条记录`, 'operation.records');
          const insertion = op.index === undefined ? table.records.length : integer(op.index, 0, table.records.length, 'operation.index');
          const batchContext = { ...context, now: context.now ?? new Date().toISOString() };
          for (const [index, row] of rows.entries()) {
            const path = `operation.records[${index}]`;
            object(row, ['id', 'values'], path);
            addSmartRecord(doc, table, row, batchContext, { path, index: insertion + index });
          }
        } else if (['applyInvoice', 'applyOcr', 'applyExtraction', 'correctExtraction', 'applyWorkflow'].includes(action)) {
          fail('此字段类型已停用，原有字段和结果可继续查看');
        } else if (action === 'remove') {
          const ids = list(op.recordIds ?? [op.recordId], 5000, 'operation.recordIds', 1); for (const id of ids) get(table.records, id, '记录'); const removed = new Set(ids);
          if (op.cascade !== undefined && typeof op.cascade !== 'boolean') fail('cascade 须为布尔值');
          if (op.cascade) includeSmartChildRecords(table.records, removed);
          const parents = new Map(table.records.map(record => [record.id, record.parentId]));
          table.records = table.records.filter(record => !removed.has(record.id));
          if (table.numbering) for (const sequence of Object.values(table.numbering)) for (const id of removed) delete sequence.assignments[id];
          for (const { options } of table.views) {
            if (options.recordOrder) options.recordOrder = options.recordOrder.filter(id => !removed.has(id));
            if (options.flowEmbeds) options.flowEmbeds = options.flowEmbeds.filter(item => !removed.has(item.recordId));
            if (options.flowPositions) options.flowPositions = options.flowPositions.filter(item => !removed.has(item.recordId));
          }
          for (const item of doc.tables) {
            const linkFields = item.fields.filter(field => field.type === 'recordLink' && localRecordLinkTableId(field, item.id) === table.id);
            if (item !== table && !linkFields.length) continue;
            for (const field of linkFields) if (field.defaultValue?.some(id => removed.has(id))) {
              const kept = field.defaultValue.filter(id => !removed.has(id));
              field.defaultValue = kept.length ? kept : null;
            }
            for (const record of item.records) {
              const parentRemoved = item === table && removed.has(record.parentId), changedFields = [];
              if (parentRemoved) {
                const ancestor = survivingSmartParentId(record.parentId, parents, removed);
                if (ancestor) record.parentId = ancestor;
                else delete record.parentId;
              }
              for (const { id } of linkFields) if (record.values[id]?.some(target => removed.has(target))) {
                const kept = record.values[id].filter(target => !removed.has(target));
                record.values[id] = kept.length ? kept : null;
                changedFields.push(id);
              }
              if (parentRemoved || changedFields.length) stampRecord(record, context, false, changedFields);
            }
          }
        } else if (action === 'updateMany') {
          const perRecord = Object.hasOwn(op, 'records');
          if (perRecord && (Object.hasOwn(op, 'recordIds') || Object.hasOwn(op, 'values'))) fail('批量更新只能使用统一值或逐行值');
          const path = perRecord ? 'operation.records' : 'operation.recordIds';
          const updates = perRecord ? list(op.records, SMART_DOCUMENT_LIMITS.records, path, 1).map((row, index) => {
            const location = `${path}[${index}]`;
            object(row, ['recordId', 'values'], location);
            return { recordId:identifier(row.recordId, `${location}.recordId`), values:row.values };
          }) : list(op.recordIds, SMART_DOCUMENT_LIMITS.records, path, 1).map((id, index) => ({
            recordId:identifier(id, `${path}[${index}]`), values:op.values,
          }));
          unique(updates.map(update => update.recordId), path, '记录标识不能重复');
          const recordsById = new Map(table.records.map(record => [record.id, record]));
          const valid = updates.map(({ recordId, values }) => {
            const record = recordsById.get(recordId);
            if (!record) fail('记录不存在', path);
            return { record, values };
          });
          for (const { record, values } of valid) updateSmartRecord(doc, table, record, values, context);
        } else if (action === 'pasteLinks') {
          const field = get(table.fields, op.fieldId, '字段');
          if (!isManualOneWayRecordLink(field) || field.recordLinkSettings?.sourceDeleted) fail('此字段不支持粘贴关联记录');
          const perRecord = Object.hasOwn(op, 'records');
          if (perRecord && (Object.hasOwn(op, 'recordId') || Object.hasOwn(op, 'links'))) fail('粘贴关联只能使用单个记录或逐行值');
          const path = 'operation.records';
          const pasted = perRecord ? list(op.records, SMART_DOCUMENT_LIMITS.records, path, 1).map((row, index) => {
            const location = `${path}[${index}]`;
            object(row, ['recordId', 'links'], location);
            return { recordId:identifier(row.recordId, `${location}.recordId`), links:row.links };
          }) : [op];
          unique(pasted.map(row => row.recordId), path, '记录标识不能重复');
          const recordsById = new Map(table.records.map(record => [record.id, record]));
          for (const { recordId, links } of pasted) {
            const record = recordsById.get(recordId);
            if (!record) fail('记录不存在');
            const values = { [field.id]:links };
            updateSmartRecord(doc, table, record, values, context, values);
          }
        } else {
          const record = get(table.records, op.recordId, '记录');
          if (action === 'update' || action === 'addChoice') {
            let values = op.values;
            if (action === 'addChoice') {
              const field = get(table.fields, op.fieldId, '字段');
              if (field.choiceReference || !field.allowAddOptions) fail('字段没有开启允许填写时添加选项');
              const option = string(op.option, SMART_DOCUMENT_LIMITS.title, 'operation.option', true);
              if (field.options.includes(option)) fail('选项已存在');
              if (field.options.length >= SMART_DOCUMENT_LIMITS.choiceOptions) fail(`最多可添加 ${SMART_DOCUMENT_LIMITS.choiceOptions} 个选项`);
              if (values !== undefined) object(values, field.type === 'multiSelect' ? [field.id] : [], 'operation.values');
              const selected = field.type === 'multiSelect' ? coerceSmartValue(field, (values ?? record.values)[field.id], record.values[field.id]) ?? [] : null;
              field.options.push(option);
              values = { [field.id]: selected ? [...selected, option] : option };
            }
            updateSmartRecord(doc, table, record, values, context);
          } else if (action === 'duplicate') {
            const next = clone(record);
            next.id = freshId('record', table.records);
            assertSmartParentChange(table.records, next.id, next.parentId);
            for (const field of table.fields) {
              if (field.unique) next.values[field.id] = null;
              if (field.type === 'address') assertSmartAddressSettings(next.values[field.id], field.addressSettings);
              const rangeIssue = smartFieldRangeIssue(field, next.values[field.id]);
              if (rangeIssue) fail(`${field.title}：${rangeIssue.message}`);
            }
            stampRecord(next, context, true);
            issueRecordNumbering(table, next.id);
            atIndex(table.records, next, op.index ?? table.records.indexOf(record) + 1);
            const linked = table.fields.filter(field => field.choiceReference && next.values[field.id] != null);
            if (linked.length) {
              const resolve = createChoiceReferenceResolver(doc.tables);
              for (const field of linked) assertChoiceReferenceWrite(resolve, field, next.values);
            }
            syncNewRecordLinks(doc, table, next, context);
          }
          else if (action === 'move') {
            const oldParent = record.parentId;
            if (op.parentId === null) delete record.parentId;
            else if (op.parentId !== undefined) {
              assertSmartParentChange(table.records, record.id, op.parentId);
              record.parentId = op.parentId;
            }
            if (op.index !== undefined) move(table.records, record.id, op.index, 'operation.recordId');
            if (oldParent !== record.parentId) stampRecord(record, context);
          }
          else fail('不支持的记录操作');
        }
      }
    }
    cleanSmartPrintDetails(doc.tables, printDetails);
    // Validate each step while retaining atomic publication of the entire batch.
    doc = normalizeSmartDocument(doc);
    if (op.type === 'table:add' || op.type === 'table:duplicate') {
      const added = get(doc.tables, doc.activeTableId, '数据表');
      validateSmartRangeWrites(undefined, { tables: [added] });
      validateSmartAddressWrites(undefined, { tables: [added] });
      const linked = added.fields.filter(field => field.choiceReference);
      if (linked.length) {
        const resolve = createChoiceReferenceResolver(doc.tables);
        for (const record of added.records) for (const field of linked) assertChoiceReferenceWrite(resolve, field, record.values);
      }
    }
  }
  return doc;
}

function conversionRange(range, sheet) {
  if (range === undefined || range === '') { const points = Object.keys(sheet.cells).map(parseCellAddress); if (!points.length) return { startRow: 0, endRow: 0, startColumn: 0, endColumn: Math.min(2, sheet.columnCount - 1) }; return { startRow: 0, endRow: Math.max(...points.map(point => point.row)), startColumn: 0, endColumn: Math.max(...points.map(point => point.column)) }; }
  if (typeof range !== 'string' || range.length > 32) fail('范围须为 A1 或 A1:F20'); const parts = range.split(':'), start = parseCellAddress(parts[0]), end = parseCellAddress(parts[1] ?? parts[0]);
  if (parts.length > 2 || !start || !end || start.row > end.row || start.column > end.column || end.row >= sheet.rowCount || end.column >= sheet.columnCount) fail('范围无效或超出工作表'); return { startRow: start.row, endRow: end.row, startColumn: start.column, endColumn: end.column };
}
function serialDate(value, date1904) { if (!Number.isFinite(value) || value < (date1904 ? 0 : 1) || value > 2957000 || !date1904 && Math.floor(value) === 60) throw new Error('无效的 Excel 日期'); const day = Math.floor(value); return new Date((date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 31)) + (date1904 ? day : day > 60 ? day - 1 : day) * 86400000).toISOString().slice(0, 10); }

export function convertWorkbookToSmartDocument(input, options = {}) {
  const previewResults = getSpreadsheetPreviewResults(input), workbook = normalizeWorkbook(input), warnings = [];
  let legacy, legacyData;
  if (options.legacyTableId) {
    legacy = workbook.extensions?.smartTables?.find(table => table.id === options.legacyTableId); if (!legacy) fail('原智能表格定义不存在');
    legacyData = readSmartTable(input, legacy.id); if (legacyData.error) fail(legacyData.error);
    if (options.sheetId && options.sheetId !== legacyData.source.sheetId) fail('所选工作表与已有智能区域不同，请重新选择来源');
  }
  const sheetId = options.sheetId ?? legacyData?.source.sheetId ?? workbook.activeSheet, sheet = workbook.sheets.find(sheet => sheet.id === sheetId); if (!sheet) fail('来源工作表不存在');
  const range = conversionRange(options.range ?? legacyData?.source.range, sheet);
  if (sheet.merges.some(merge => merge.startRow <= range.endRow && merge.endRow >= range.startRow && merge.startColumn <= range.endColumn && merge.endColumn >= range.startColumn)) fail('来源区域包含合并单元格，请先取消合并');
  const engine = createFormulaEngine(workbook, { previewResults });
  function read(row, column) {
    const address = cellAddress(row, column), cell = sheet.cells[address];
    if (!cell?.formula && !previewResults?.[sheet.id]?.[address]) return cell?.value ?? null;
    const result = engine.getCell(sheet.id, address);
    if (result.error || ['pending', 'unavailable', 'error'].includes(result.calculationState)) fail(`${sheet.name}!${address} 的公式未成功计算：${result.warning ?? result.error ?? '请先在工作簿中计算'}`);
    if (result.calculationState === 'saved') warnings.push(`${sheet.name}!${address} 使用工作簿最近保存的公式结果。`);
    return result.value ?? null;
  }
  const values = [];
  for (let row = range.startRow + 1; row <= range.endRow; row++) values.push(Array.from({ length: range.endColumn - range.startColumn + 1 }, (_, offset) => read(row, range.startColumn + offset)));
  const fields = [];
  for (let column = range.startColumn; column <= range.endColumn; column++) {
    const offset = column - range.startColumn, previous = legacyData?.fields.find(field => field.absoluteColumn === column), header = read(range.startRow, column), present = values.map(row => row[offset]).filter(value => !blank(value));
    const inferred = !present.length ? 'text' : present.every(value => typeof value === 'number') ? 'number' : present.every(value => typeof value === 'boolean') ? 'checkbox' : present.every(isSmartDocumentDate) ? 'date' : 'text';
    const field = { id: previous?.id ?? `field_${offset + 1}`, title: previous?.title ?? (blank(header) ? `字段${offset + 1}` : String(header).slice(0, 256)), type: previous?.type === 'status' ? 'select' : previous?.type ?? inferred };
    if (previous?.required !== undefined) field.required = previous.required; if (previous?.options) field.options = clone(previous.options); fields.push(field);
  }
  const records = values.map((row, i) => {
    const typed = Object.fromEntries(fields.map((field, column) => {
      let value = row[column]; if (field.type === 'date' && typeof value === 'number') value = serialDate(value, workbook.native?.snapshot?.dateSystem === 'date1904');
      try { return [field.id, coerceSmartValue(field, value)]; } catch (error) { fail(`${sheet.name}!${cellAddress(range.startRow + i + 1, range.startColumn + column)} 无法转换为“${field.title}”：${error.message}`); }
    }));
    const record = { id: `record_${i + 1}`, values: typed };
    stampRecord(record, options, true);
    return record;
  });
  const table = { id: 'table_1', title: options.title ?? legacy?.title ?? sheet.name, description: `转换来源：${sheet.name}，${cellAddress(range.startRow, range.startColumn)}:${cellAddress(range.endRow, range.endColumn)}。转换时间：${options.now ?? new Date().toISOString()}。`, fields, records, views: [{ id: 'view_1', title: '表格', type: 'grid', options: {} }] };
  return { document: normalizeSmartDocument({ version: 1, activeTableId: table.id, tables: [table] }), warnings: [...new Set(warnings)] };
}

const textLengthBoundSchema = { type: 'integer', minimum: 1, maximum: SMART_DOCUMENT_LIMITS.text };
const textLengthLimitSchema = {
  oneOf: [
    { type: 'null' },
    { type: 'object', additionalProperties: false, required: ['kind', 'length'], properties: { kind: { const: 'equal' }, length: textLengthBoundSchema } },
    { type: 'object', additionalProperties: false, required: ['kind', 'min'], properties: { kind: { const: 'minimum' }, min: textLengthBoundSchema } },
    { type: 'object', additionalProperties: false, required: ['kind', 'min', 'max'], properties: { kind: { const: 'between' }, min: textLengthBoundSchema, max: textLengthBoundSchema } },
  ],
};
const idSchema = { type: 'string', minLength: 1, maxLength: 64, pattern: '^[A-Za-z0-9_-]+$' };
const valueSchema = { anyOf: [{ type: ['string', 'number', 'boolean', 'null'], maxLength: 32767 }, { type: 'array', maxItems: SMART_DOCUMENT_LIMITS.choiceOptions, items: { type: 'string', maxLength: 256 }, description: '多选值或精确选项条件最多 1000 项，其他文本数组最多 100 项' }] };
const titleSchema = { type: 'string', minLength: 1, maxLength: 256 };
const personOperandSchema = { type: 'object', additionalProperties: false, required: ['personId'], properties: { personId: titleSchema } };
const conditionValueSchema = { anyOf: [valueSchema, personOperandSchema, { type: 'array', maxItems: SMART_DOCUMENT_LIMITS.options, items: { anyOf: [personOperandSchema, { type: 'string', maxLength: SMART_DOCUMENT_LIMITS.title }] } }] };
const conditionSchema = { type: 'object', additionalProperties: false, required: ['fieldId', 'operator'], properties: { fieldId: idSchema, operator: { enum: Object.keys(SMART_FILTER_OPERATORS) }, value: conditionValueSchema } };
const filterRulesSchema = { type: 'array', maxItems: SMART_DOCUMENT_LIMITS.conditions, items: conditionSchema };
const buttonTriggerMembershipSchema = { ...conditionSchema, required: [...conditionSchema.required, 'value'], properties: {
  ...conditionSchema.properties, operator: { const: 'in' }, value: {
    type: 'array', maxItems: SMART_DOCUMENT_LIMITS.records, items: { type: 'string', maxLength: SMART_DOCUMENT_LIMITS.text },
    description: `文本、长文本和数字字段的指定值。数字原值用字符串表示，数字项最长 ${SMART_DOCUMENT_LIMITS.title} 字符。空白用空字符串表示，字段类型由服务端根据数据表校验。`,
  },
} };
const currentViewerOperandSchema = { type:'object', additionalProperties:false, required:['currentViewer'], properties:{ currentViewer:{ const:true } } };
const viewerConditionSchema = { ...conditionSchema, required:[...conditionSchema.required, 'value'],
  properties:{ ...conditionSchema.properties, operator:{ enum:contactViewerOperators }, value:currentViewerOperandSchema },
};
const relativeDateConditionSchemas = [['eq'], ['gt', 'gte', 'lt', 'lte']].map(operators => ({
  ...conditionSchema, required: [...conditionSchema.required, 'value'],
  properties: { ...conditionSchema.properties, operator: { enum: operators }, value: {
    type: 'object', additionalProperties: false, required: ['relativeDate'], properties: {
      relativeDate: { enum: Object.keys(SMART_RELATIVE_DATE_LABELS)
        .filter(period => supportsSmartRelativeDateFilter({ type: 'date' }, operators[0], period)) },
    },
  } },
}));
const rangeConditionSchema = endpoint => ({
  ...conditionSchema, required: [...conditionSchema.required, 'value'],
  properties: { ...conditionSchema.properties, operator: { const: 'between' }, value: {
    type: 'object', additionalProperties: false, required: ['min', 'max'],
    properties: { min: endpoint, max: endpoint },
  } },
});
const optionalNumericRangeConditionSchema = rangeConditionSchema({ type: ['number', 'null'] });
const dateValueConditionSchema = {
  ...conditionSchema, required: [...conditionSchema.required, 'value'],
  properties: { ...conditionSchema.properties, operator: { const: 'dateValues' }, value: { anyOf: [
    { type: 'object', additionalProperties: false, required: ['all'], properties: { all: { const: true } } },
    {
      type: 'object', additionalProperties: false, required: ['dates', 'includeEmpty'], properties: {
        dates: { type: 'array', maxItems: SMART_DOCUMENT_LIMITS.records, uniqueItems: true,
          items: { type: 'string', pattern: SMART_DATE_VALUE_PREFIX_PATTERN.source } },
        includeEmpty: { type: 'boolean' },
      },
      anyOf: [{ properties: { dates: { minItems: 1 } } }, { properties: { includeEmpty: { const: true } } }],
    },
  ] } },
};
const viewFilterRulesSchema = { ...filterRulesSchema, items: { anyOf: [conditionSchema, viewerConditionSchema,
  ...relativeDateConditionSchemas, dateValueConditionSchema, rangeConditionSchema(SMART_DATE_BOUNDARY_SCHEMA), optionalNumericRangeConditionSchema] } };
const SMART_AUTOMATION_SETTINGS_SCHEMA = createSmartAutomationSettingsSchema(filterRulesSchema);
const buttonConditionSchema = { ...conditionSchema,
  properties: { ...conditionSchema.properties, value: { anyOf: [...conditionValueSchema.anyOf, currentViewerOperandSchema] } },
  if: { required: ['value'], properties: { value: currentViewerOperandSchema } },
  then: { properties: { operator: { enum: contactViewerOperators } } },
};
const SMART_BUTTON_SETTINGS_SCHEMA = createSmartButtonSettingsSchema(
  { ...filterRulesSchema, items: buttonConditionSchema },
  { ...filterRulesSchema, items: { anyOf: [buttonConditionSchema, buttonTriggerMembershipSchema, optionalNumericRangeConditionSchema] } });
const sortSchema = { type: 'object', additionalProperties: false, required: ['fieldId'], properties: { fieldId: idSchema, direction: { enum: ['asc', 'desc'] } } };
const titleColorSchema = { type: 'string', pattern: titleColorPattern.source };
const flowCoordinateSchema = { type:'integer', minimum:-FLOW_POSITION_LIMIT, maximum:FLOW_POSITION_LIMIT };
const optionsSchema = { type: 'object', additionalProperties: false, properties: {
  flowFieldId: { anyOf: [idSchema, { const: '' }] }, flowDirection: { enum: ['predecessors', 'successors'] },
  flowPositions: { type:'array', maxItems:SMART_DOCUMENT_LIMITS.records, uniqueItems:true, items:{
    type:'object', additionalProperties:false, required:['recordId', 'x', 'y'],
    properties:{ recordId:idSchema, x:flowCoordinateSchema, y:flowCoordinateSchema },
  } },
  flowEmbeds: { type: 'array', maxItems: 1000, uniqueItems: true, items: { oneOf:
    [['recordId', 'pageId', 'blockId'], ['recordId', 'homeModuleId', 'blockId'], ['recordId', 'resourceId']].map(required => ({
      type: 'object', additionalProperties: false, required, properties: Object.fromEntries(required.map(key => [key, idSchema])),
    })) } },
  hiddenFieldIds: { type: 'array', maxItems: 100, items: idSchema }, fieldOrder: { type: 'array', maxItems: 100, items: idSchema }, columnWidths: { type: 'object', additionalProperties: { type: 'integer', minimum: 60, maximum: 1200 } },
  fieldGroups: { type: 'array', maxItems: SMART_DOCUMENT_LIMITS.fields - 1, items: { type: 'object', additionalProperties: false, required: ['id', 'title', 'fieldIds'], properties: {
    id: idSchema, title: titleSchema, fieldIds: { type: 'array', minItems: 1, maxItems: SMART_DOCUMENT_LIMITS.fields - 1, uniqueItems: true, items: idSchema }, collapsed: { type: 'boolean' }, headerColor: titleColorSchema,
  } } },
  filters: viewFilterRulesSchema, filterMode: { enum: ['and', 'or'] }, sorts: { type: 'array', maxItems: 100, items: { ...sortSchema, properties: { ...sortSchema.properties, optionOrder: { type: 'boolean' } } } }, groups: { type: 'array', maxItems: 100, items: sortSchema }, rowHeight: { enum: ['compact', 'standard', 'comfortable', 'extra'] },
  autoSort: { type: 'boolean' }, recordOrder: { type: 'array', maxItems: SMART_DOCUMENT_LIMITS.records, uniqueItems: true, items: idSchema },
  ...Object.fromEntries(['titleFieldId', 'groupFieldId', 'dateFieldId', 'startFieldId', 'endFieldId', 'coverFieldId', 'freezeThroughFieldId'].map(key => [key, idSchema])), showFieldNames: { type: 'boolean' },
  headerColors: { type: 'object', additionalProperties: titleColorSchema },
  timelineColor: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' }, shadeWeekends: { type: 'boolean' },
  calendarLayout: { enum: ['weekBars'] },
  conditionalFormats: { type: 'array', maxItems: 100, items: { ...conditionSchema, required: ['id', 'fieldId', 'operator', 'color'], properties: { ...conditionSchema.properties, id: idSchema, color: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' }, target: { enum: ['cell', 'row'] } } } }, summaries: { type: 'object', additionalProperties: { enum: ['none', 'count', 'filled', 'sum', 'average', 'min', 'max'] } },
} };
const personSchema = { type: 'object', additionalProperties: false, required: ['id'], properties: {
  id: titleSchema, name: { type: 'string', maxLength: 256 }, avatarUrl: { type: 'string', maxLength: 4096 },
} };
const contactArraySchema = { type: 'array', maxItems: 100, items: personSchema };
const recordActorSchema = { anyOf: [titleSchema, personSchema] };
const cellValueSchema = { anyOf: [valueSchema, contactArraySchema, SMART_DEPARTMENT_VALUE_SCHEMA, SMART_RICH_TEXT_SCHEMA, SMART_ATTACHMENT_LIST_SCHEMA, SMART_HYPERLINK_SCHEMA, SMART_CASCADE_VALUE_SCHEMA, SMART_SIGNATURE_SCHEMA, SMART_ADDRESS_SCHEMA, SMART_INVOICE_SNAPSHOT_SCHEMA, SMART_OCR_SNAPSHOT_SCHEMA, SMART_EXTRACTION_SNAPSHOT_SCHEMA, SMART_EXTRACTION_CORRECTION_SCHEMA] };
const numberFormatSchema = { type: ['object', 'null'], additionalProperties: false, required: ['decimalPlaces', 'useGrouping'], properties: {
  decimalPlaces: { type: 'integer', minimum: 0, maximum: 9 }, useGrouping: { type: 'boolean' },
} };
const currencyFormatSchema = { type: ['object', 'null'], additionalProperties: false, required: ['code', 'decimalPlaces'], properties: {
  code: { enum: Object.keys(SMART_CURRENCIES) }, decimalPlaces: { type: 'integer', minimum: 0, maximum: SMART_CURRENCY_MAX_PRECISION },
} };
const dateFormatSchema = { type: ['object', 'null'], additionalProperties: false, required: ['pattern'], properties: {
  pattern: { enum: SMART_DATE_FORMATS }, showWeekday: { type: 'boolean' }, showTime: { type: 'boolean' }, showSeconds: { type: 'boolean' }, markRestDays: { type: 'boolean' },
} };
const trackedFieldIdsSchema = { type: 'array', maxItems: SMART_DOCUMENT_LIMITS.fields, uniqueItems: true, items: idSchema };
const choiceReferenceSchema = { type: ['object', 'null'], additionalProperties: false, required: ['tableId', 'fieldId'], properties: {
  tableId: idSchema, fieldId: idSchema, mode: { enum: ['all', 'any'] },
  rules: { type: 'array', maxItems: SMART_DOCUMENT_LIMITS.conditions, items: {
    type: 'object', additionalProperties: false, required: ['sourceFieldId', 'currentFieldId'],
    properties: { sourceFieldId: idSchema, currentFieldId: idSchema },
  } },
} };
const fieldUpdatesSchema = { type: 'array', maxItems: SMART_DOCUMENT_LIMITS.fields, items: {
  type: 'object', additionalProperties: false, required: ['fieldIds', 'updatedAt'],
  properties: {
    fieldIds: { ...trackedFieldIdsSchema, minItems: 1 },
    updatedAt: { type: 'string', maxLength: 64 }, updatedBy: recordActorSchema,
  },
} };
const recordLinkSettingsSchema = {
  type: ['object', 'null'], additionalProperties: false, required: ['tableId', 'multiple'],
  if: { type: 'object', required: ['filter'] },
  then: { properties: { mode: { const: 'manual' } }, not: { anyOf: [{ required: ['viewId'] }, { required: ['rules'] }] } },
  allOf: [{
    if: { type: 'object', required: ['wpsSource'] },
    then: { properties: { sourceResourceId: { pattern: SMART_WPS_RELATION_SOURCE_ID_PATTERN } } },
  }],
  not: { type: 'object', anyOf: [
    { required: ['mode', 'displayFieldIds'], properties: { mode: { const: 'automatic' } } },
    { required: ['sourceResourceId', 'reciprocalFieldId'] },
    { required: ['wpsSource', 'reciprocalFieldId'] },
    { required: ['sourceDeleted', 'sourceResourceId'] },
    { required: ['sourceDeleted', 'wpsSource'] },
  ] },
  properties: {
    tableId: idSchema, sourceResourceId: idSchema, viewId: idSchema, reciprocalFieldId: idSchema, multiple: { type: 'boolean' }, mode: { enum: ['manual', 'automatic'] },
    wpsSource: SMART_WPS_RELATION_SOURCE_SCHEMA, sourceDeleted: { const: true },
    displayFieldIds: { type: 'array', maxItems: SMART_DOCUMENT_LIMITS.fields, uniqueItems: true, items: idSchema },
    rules: { ...lookupRulesSchema(SMART_LINK_MATCH_OPERATORS, SMART_LINK_MATCH_LIMIT, { scalarLiteral:false }), minItems: 1 },
    filter: { type: 'object', additionalProperties: false, required: ['mode', 'rules'], properties: {
      mode: { enum: ['all', 'any'] },
      rules: { ...lookupRulesSchema(SMART_RECORD_LINK_FILTER_OPERATORS, SMART_DOCUMENT_LIMITS.conditions), minItems: 1 },
    } },
  },
};
function lookupRulesSchema(operators, limit, { numericSpecified = false, scalarLiteral = true } = {}) {
  const names = Object.keys(operators);
  const properties = { targetFieldId: idSchema, operator: { enum: names.filter(operator => operator !== 'between' && operator !== 'in' && !isLookupBlankOperator(operator)) } };
  const items = [
    { type: 'object', additionalProperties: false, required: ['targetFieldId', 'currentFieldId'], properties: { ...properties, currentFieldId: idSchema } },
    ...(scalarLiteral ? [{ type: 'object', additionalProperties: false, required: ['targetFieldId', 'value'], properties: { ...properties,
      value: { type: ['string', 'number', 'boolean'], minLength: 1, maxLength: SMART_DOCUMENT_LIMITS.text } },
      if: { required: ['operator'], properties: { operator: { enum: names.filter(isTextLookupOperator) } } },
      then: { properties: { value: { type: 'string' } } } }] : []),
  ];
  if (own(operators, 'between')) items.push({ type: 'object', additionalProperties: false, required: ['targetFieldId', 'operator', 'value'], properties: {
    targetFieldId: idSchema, operator: { const: 'between' }, value: { type: 'array', minItems: 2, maxItems: 2, items: { type: 'number' } },
  } });
  if (own(operators, 'in')) items.push({ type: 'object', additionalProperties: false, required: ['targetFieldId', 'operator', 'value'], properties: {
    targetFieldId: idSchema, operator: { const: 'in' },
    value: { type: 'array', minItems: 1, maxItems: SMART_DOCUMENT_LIMITS.records, uniqueItems: true,
      items: { type: numericSpecified ? ['string', 'number'] : 'string', maxLength: SMART_DOCUMENT_LIMITS.text } },
  } });
  const blankOperators = names.filter(isLookupBlankOperator);
  if (blankOperators.length) items.push({ type: 'object', additionalProperties: false, required: ['targetFieldId', 'operator'], properties: {
    targetFieldId: idSchema, operator: { enum: blankOperators },
  } });
  return { type: 'array', maxItems: limit, uniqueItems: true, items: { oneOf: items } };
}
const lookupCommonSchema = { targetFieldId: idSchema, aggregation: { enum: Object.keys(SMART_LOOKUP_AGGREGATIONS) }, sourceDeleted: { const: true } };
function lookupSettingsShape(statistic) {
  const rules = statistic ? lookupRulesSchema(SMART_STATISTIC_OPERATORS, SMART_STATISTIC_RULE_LIMIT, { numericSpecified: true })
    : lookupRulesSchema(SMART_LOOKUP_OPERATORS, SMART_LOOKUP_MAX_RULES);
  return { oneOf: [
    { type: 'object', additionalProperties: false, required: ['source', 'linkFieldId', 'targetFieldId', 'aggregation'], properties: {
      ...lookupCommonSchema, source: { const: 'relation' }, linkFieldId: idSchema, rules,
    } },
    { type: 'object', additionalProperties: false, required: ['source', 'tableId', 'targetFieldId', 'aggregation', ...(statistic ? [] : ['rules'])], properties: {
      ...lookupCommonSchema, source: { const: 'match' }, tableId: idSchema, rules: statistic ? rules : { ...rules, minItems: 1 },
    } },
  ] };
}
const lookupSettingsSchema = { anyOf: [lookupSettingsShape(false), lookupSettingsShape(true)] };
const numberingPartSchema = { oneOf: [
  { type: 'object', additionalProperties: false, required: ['type', 'value'], properties: {
    type: { const: 'text' }, value: { type: 'string', maxLength: SMART_DOCUMENT_LIMITS.title },
  } },
  { type: 'object', additionalProperties: false, required: ['type', 'pattern'], properties: {
    type: { const: 'createdDate' }, pattern: { enum: SMART_NUMBERING_DATE_PATTERNS },
  } },
  { type: 'object', additionalProperties: false, required: ['type', 'digits'], properties: {
    type: { const: 'sequence' }, digits: { type: 'integer', minimum: 1, maximum: SMART_NUMBERING_MAX_DIGITS },
  } },
] };
const numberingFormatSchema = { anyOf: [
  { type: 'null' },
  { type: 'object', additionalProperties: false, required: ['mode', 'digits'], properties: {
    mode: { const: 'simple' }, digits: { enum: [6, 8] },
  } },
  { type: 'object', additionalProperties: false, required: ['mode', 'parts'], properties: {
    mode: { const: 'custom' }, parts: { type: 'array', minItems: 1, maxItems: SMART_NUMBERING_MAX_PARTS, items: numberingPartSchema },
  } },
] };
const tableNumberingSchema = { type: 'object', maxProperties: SMART_DOCUMENT_LIMITS.fields, propertyNames: idSchema, additionalProperties: {
  type: 'object', additionalProperties: false, required: ['last', 'assignments'], properties: {
    last: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
    assignments: { type: 'object', maxProperties: SMART_DOCUMENT_LIMITS.records, propertyNames: idSchema,
      additionalProperties: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER } },
  },
} };
const dateIntervalSettingsSchema = {
  type: 'object', additionalProperties: false, required: ['startFieldId', 'endFieldId'],
  properties: { startFieldId: idSchema, endFieldId: idSchema },
};
const accumulationSettingsSchema = {
  type: 'object', additionalProperties: false, required: ['valueFieldId', 'indexFieldId'],
  properties: { valueFieldId: idSchema, indexFieldId: idSchema, groupFieldId: idSchema, secondaryIndexFieldId: idSchema },
};
const idCardExtractSettingsSchema = {
  type: 'object', additionalProperties: false, required: ['sourceFieldId', 'part'],
  properties: { sourceFieldId: idSchema, part: { enum: Object.keys(SMART_ID_CARD_EXTRACT_PARTS) } },
};
const modeTransformSettingsSchema = {
  type: 'object', additionalProperties: false, required: ['sourceFieldId'],
  properties: { sourceFieldId: idSchema, mode: { enum: [...new Set(Object.values(SMART_TRANSFORM_MODES).flatMap(modes => Object.keys(modes)))] } },
};
const textReplaceSettingsSchema = {
  type: 'object', additionalProperties: false, required: ['sourceFieldId', 'searchText'],
  properties: { sourceFieldId: idSchema, searchText: { type: 'string', minLength: 1, maxLength: SMART_TRANSFORM_TEXT_LIMIT },
    replacementText: { type: 'string', maxLength: SMART_TRANSFORM_TEXT_LIMIT, default: '' } },
};
const sourceOnlyTransformSettingsSchema = {
  type: 'object', additionalProperties: false, required: ['sourceFieldId'], properties: { sourceFieldId: idSchema },
};
const calculationSourceSchema = { ...idSchema, not: { enum: ['__proto__', 'prototype', 'constructor'] } };
const calculationTransformSchemas = {
  averageScore: { type: 'object', additionalProperties: false, required: ['sourceFieldIds'], properties: {
    sourceFieldIds: { type: 'array', minItems: 1, maxItems: SMART_AVERAGE_SOURCE_LIMIT, uniqueItems: true, items: calculationSourceSchema },
    ignoreZero: { type: 'boolean', default: true },
  } },
  fieldComparison: { type: 'object', additionalProperties: false, required: ['sourceFieldId', 'comparisonFieldId'],
    properties: { sourceFieldId: calculationSourceSchema, comparisonFieldId: calculationSourceSchema } },
  periodGrowth: { type: 'object', additionalProperties: false, required: ['dateFieldId', 'valueFieldId'],
    properties: { dateFieldId: calculationSourceSchema, valueFieldId: calculationSourceSchema } },
  progressTracking: { type: 'object', additionalProperties: false, required: ['expectedDateFieldId', 'actualDateFieldId'],
    properties: { expectedDateFieldId: calculationSourceSchema, actualDateFieldId: calculationSourceSchema } },
};
const transformSettingsSchema = { anyOf: [modeTransformSettingsSchema, textReplaceSettingsSchema, sourceOnlyTransformSettingsSchema, ...Object.values(calculationTransformSchemas)] };
const printTemplateTextSchema = { type: 'string', maxLength: SMART_DOCUMENT_LIMITS.title };
const printTemplateFieldsSchema = { type: 'array', maxItems: SMART_DOCUMENT_LIMITS.fields, items: {
  type: 'object', additionalProperties: false, required: ['fieldId'], properties: { fieldId: idSchema, label: printTemplateTextSchema },
} };
const printLayoutLimits = SMART_PRINT_TEMPLATE_LIMITS;
const printCellStyleSchema = { type: 'object', additionalProperties: false, properties: {
  ...Object.fromEntries(smartPrintCellBooleans.map(key => [key, { type: 'boolean' }])),
  align: { enum: smartPrintCellAlignments },
  vertical: { enum: smartPrintCellVerticalAlignments },
  fontFamily: { enum: SMART_PRINT_CELL_FONT_FAMILIES },
  fontSize: { type: 'integer', minimum: printLayoutLimits.minFontSize, maximum: printLayoutLimits.maxFontSize, description: 'CSS 像素。' },
  color: titleColorSchema,
  background: titleColorSchema,
} };
const printDetailCellSchema = { oneOf: [
  { type: 'object', additionalProperties: false, required: ['fieldId'], properties: { fieldId: idSchema } },
  { type: 'object', additionalProperties: false, required: ['ordinal'], properties: { ordinal: { const: true } } },
] };
const printLayoutSchema = { type: 'object', additionalProperties: false, required: ['columnWidths', 'rowHeights', 'cells'], properties: {
  columnWidths: { type: 'array', minItems: 1, maxItems: printLayoutLimits.columns, items: {
    type: 'integer', minimum: printLayoutLimits.minColumnWidth, maximum: printLayoutLimits.maxColumnWidth, description: 'CSS 像素。',
  } },
  rowHeights: { type: 'array', minItems: 1, maxItems: printLayoutLimits.rows, items: {
    type: 'integer', minimum: printLayoutLimits.minRowHeight, maximum: printLayoutLimits.maxRowHeight, description: 'CSS 像素。',
  } },
  autoRowHeight: { type: 'boolean', default: true },
  detailMode: { enum: smartPrintDetailModes, default: 'fixed' },
  detailRows: { type: 'array', maxItems: printLayoutLimits.rows,
    description: '各行区间含起止行，从 0 开始且不能重叠。起始行为明细原型行，其余为预留行。关联字段须指向本文档内的数据表。',
    items: { type: 'object', additionalProperties: false, required: ['row', 'lastRow', 'linkFieldId'], properties: {
      row: { type: 'integer', minimum: 0, maximum: printLayoutLimits.rows - 1 },
      lastRow: { type: 'integer', minimum: 0, maximum: printLayoutLimits.rows - 1 },
      linkFieldId: idSchema,
    } },
  },
  cells: { type: 'array', maxItems: printLayoutLimits.rows * printLayoutLimits.columns,
    description: '单元格和合并区域以 0 为起点，须位于模板范围内且不能重叠。主字段须属于此表，明细字段仅可放在原型行且须属于关联表。纵向合并不得覆盖将随明细重复的单元格。',
    items: { type: 'object', additionalProperties: false, required: ['row', 'column', 'text'],
      not: { anyOf: [
        { required: ['fieldId', 'detail'] },
        { required: ['detail', 'rowSpan'], properties: { rowSpan: { minimum: 2 } } },
        { required: ['fieldId', 'pageNumber'], properties: { pageNumber: { const: true } } },
        { required: ['detail', 'pageNumber'], properties: { pageNumber: { const: true } } },
      ] },
      properties: {
        row: { type: 'integer', minimum: 0, maximum: printLayoutLimits.rows - 1 },
        column: { type: 'integer', minimum: 0, maximum: printLayoutLimits.columns - 1 },
        text: { type: 'string', maxLength: printLayoutLimits.cellText },
        fieldId: idSchema,
        pageNumber: { type: 'boolean' },
        detail: printDetailCellSchema,
        rowSpan: { type: 'integer', minimum: 1, maximum: printLayoutLimits.rows },
        columnSpan: { type: 'integer', minimum: 1, maximum: printLayoutLimits.columns },
        style: printCellStyleSchema,
      },
    },
  },
} };
const printTemplatesSchema = { type: 'array', maxItems: SMART_PRINT_TEMPLATE_LIMITS.templates, items: {
  type: 'object', additionalProperties: false, required: ['id', 'title', 'fields', 'orientation', 'margins'],
  not: { required: ['layout', 'textLayout'] },
  dependentRequired: { paperSize: ['textLayout'] },
  properties: {
    id: idSchema, title: titleSchema, heading: printTemplateTextSchema,
    fields: printTemplateFieldsSchema,
    layout: printLayoutSchema,
    textLayout: createSmartPrintTextLayoutSchema(idSchema),
    detail: { type: 'object', additionalProperties: false, required: ['linkFieldId', 'fields'], properties: {
      linkFieldId: idSchema, title: printTemplateTextSchema, fields: printTemplateFieldsSchema,
    } },
    recordPagination: { enum: smartPrintRecordPaginationModes, default: 'newPage' },
    horizontalCenter: { type: 'boolean', default: false },
    orientation: { enum: smartPrintOrientations },
    paperSize: { enum: SMART_PRINT_PAPER_SIZES, default: 'A4', description: '文字模板纸型。B4 和 B5 按 WPS 文档导出的纸张尺寸。' },
    margins: { type: 'object', additionalProperties: false, required: smartPrintMarginKeys, properties: Object.fromEntries(smartPrintMarginKeys.map(key => [key, {
      type: 'number', minimum: 0, maximum: SMART_PRINT_TEMPLATE_LIMITS.margin, description: '毫米。',
    }])) },
  },
} };
const workdayExceptionDatesSchema = { type: 'array', maxItems: SMART_WORKDAY_EXCEPTION_LIMIT, uniqueItems: true,
  items: { type: 'string', format: 'date', pattern: '^(?!0000)\\d{4}-\\d{2}-\\d{2}$' } };
const workdayCalendarSchema = { type: 'object', additionalProperties: false,
  required: ['statutoryHolidays', 'weekendDays', 'workdays', 'restDays'],
  properties: {
    statutoryHolidays: { type: 'boolean' },
    weekendDays: { type: 'array', maxItems: 7, uniqueItems: true, items: { type: 'integer', minimum: 0, maximum: 6 } },
    workdays: workdayExceptionDatesSchema,
    restDays: workdayExceptionDatesSchema,
  } };
const formulaDashboardsSchema = { type: 'array', maxItems: SMART_FORMULA_DASHBOARD_LIMIT,
  description: '导入仪表盘的公式顺序。未指定数据表时排在首张数据表之前。',
  items: { type: 'object', additionalProperties: false, required: ['title'], properties: { title: titleSchema, afterTableId: idSchema } },
};
export const SMART_DOCUMENT_SCHEMA = { type: 'object', additionalProperties: false, required: ['version', 'activeTableId', 'tables'], properties: { version: { const: 1 }, activeTableId: idSchema, workdayCalendar: workdayCalendarSchema, formulaDashboards: formulaDashboardsSchema, tables: { type: 'array', minItems: 1, maxItems: 24, items: { type: 'object', additionalProperties: false, required: ['id', 'title', 'fields', 'records', 'views'], properties: {
  id: idSchema, title: titleSchema, description: { type: 'string', maxLength: 32767 }, fields: { type: 'array', minItems: 1, maxItems: 100, items: { type: 'object', additionalProperties: false, required: ['id', 'title', 'type'], if: { properties: { type: { const: 'automation' } } }, then: { required: ['automationSettings'] }, else: { not: { required: ['automationSettings'] } }, allOf: [
    { if: { required: ['noticeNewContact'] }, then: { properties: { type: { const: 'contact' } } } },
    { if: { required: ['personInfoSettings'], properties: { personInfoSettings: { type: 'object' } } }, then: { anyOf: [
      { properties: { type: { const: 'createdBy' } } },
      { required: ['multipleContacts'], properties: { type: { const: 'contact' }, multipleContacts: { const: false } } },
    ] } },
    { if: { properties: { type: { const: 'personInfoResult' } } }, then: { required: ['personInfoOutputSettings'] }, else: { not: { required: ['personInfoOutputSettings'] } } },
    { if: { properties: { type: { const: 'tenure' } } }, then: { required: ['tenureSettings'] }, else: { not: { required: ['tenureSettings'] } } },
    { if: { properties: { type: { const: 'dateInterval' } } }, then: { required: ['dateIntervalSettings'] }, else: { not: { required: ['dateIntervalSettings'] } } },
    { if: { properties: { type: { const: 'duplicateMark' } } }, then: { required: ['duplicateMarkSettings'] }, else: { not: { required: ['duplicateMarkSettings'] } } },
    { if: { properties: { type: { const: 'lookup' } } }, then: { properties: { lookupSettings: lookupSettingsShape(false) } } },
    { if: { properties: { type: { const: 'accumulation' } } }, then: { required: ['accumulationSettings'] }, else: { not: { required: ['accumulationSettings'] } } },
    { if: { properties: { type: { const: 'idCardExtract' } } }, then: { required: ['idCardExtractSettings'] }, else: { not: { required: ['idCardExtractSettings'] } } },
    { if: { properties: { type: { enum: Object.keys(SMART_TRANSFORM_TITLES) } } }, then: { required: ['transformSettings'] }, else: { not: { required: ['transformSettings'] } } },
    { if: { properties: { type: { enum: Object.keys(SMART_TRANSFORM_MODES) } } }, then: { properties: { transformSettings: modeTransformSettingsSchema } } },
    { if: { properties: { type: { const: 'textReplace' } } }, then: { properties: { transformSettings: textReplaceSettingsSchema } } },
    { if: { properties: { type: { enum: ['countdown', 'fieldCount'] } } }, then: { properties: { transformSettings: sourceOnlyTransformSettingsSchema } } },
    ...Object.entries(calculationTransformSchemas).map(([type, settings]) => ({
      if: { properties: { type: { const: type } } }, then: { properties: { transformSettings: settings } },
    })),
    { if: { properties: { type: { const: 'invoiceRecognition' } } }, then: { required: ['invoiceRecognitionSettings'] }, else: { not: { required: ['invoiceRecognitionSettings'] } } },
    { if: { properties: { type: { const: 'invoiceResult' } } }, then: { required: ['invoiceOutputSettings'] }, else: { not: { required: ['invoiceOutputSettings'] } } },
    { if: { properties: { type: { const: 'ocrRecognition' } } }, then: { required: ['ocrRecognitionSettings'] }, else: { not: { required: ['ocrRecognitionSettings'] } } },
    { if: { properties: { type: { const: 'ocrResult' } } }, then: { required: ['ocrOutputSettings'] }, else: { not: { required: ['ocrOutputSettings'] } } },
    { if: { properties: { type: { const: 'documentExtraction' } } }, then: { required: ['documentExtractionSettings'] }, else: { not: { required: ['documentExtractionSettings'] } } },
    { if: { properties: { type: { const: 'documentExtractionResult' } } }, then: { required: ['documentExtractionOutputSettings'] }, else: { not: { required: ['documentExtractionOutputSettings'] } } },
    { if: { required: ['retainUnlistedChoices'] }, then: { properties: { type: { enum: ['select', 'multiSelect'] } } } },
    { if: { required: ['retainedChoiceCount'] }, then: { properties: {
      type: { enum: ['select', 'multiSelect'] }, options: { maxItems: maxDocumentNodes }, optionColors: { maxItems: maxDocumentNodes },
    } }, else: { properties: { options: { maxItems: SMART_DOCUMENT_LIMITS.choiceOptions }, optionColors: { maxItems: SMART_DOCUMENT_LIMITS.choiceOptions } } } },
  ], properties: { id: idSchema, title: titleSchema, description: { type: ['string', 'null'], maxLength: SMART_DOCUMENT_LIMITS.text }, type: { enum: Object.keys(SMART_FIELD_TYPES) }, required: { type: 'boolean' }, unique: { type: 'boolean' }, maxLength: { type: ['integer','null'], minimum: 1, maximum: SMART_DOCUMENT_LIMITS.text, description: '文本或长文本的字数上限' }, textLengthLimit: textLengthLimitSchema, retainedChoiceCount: { type: 'integer', minimum: SMART_DOCUMENT_LIMITS.choiceOptions + 1, maximum: maxDocumentNodes, description: 'Grandfathered limit for a migrated choice column' }, retainUnlistedChoices: { const: true, description: 'Retain old labels recorded in cells without storing a second copy in the option list' }, options: { type: 'array', items: titleSchema }, optionColors:{type:'array',items:{type:'object',additionalProperties:false,required:['value','color'],properties:{value:titleSchema,color:{type:'string',pattern:'^#[0-9a-fA-F]{6}$'}}}}, allowAddOptions: { type: 'boolean' }, choiceReference: choiceReferenceSchema, multipleContacts:{type:'boolean'}, noticeNewContact: { type: 'boolean' }, contactDefault: { enum: ['recordCreator', null] }, departmentSettings: SMART_DEPARTMENT_SETTINGS_SCHEMA, personInfoSettings: SMART_PERSON_INFO_SETTINGS_SCHEMA, personInfoOutputSettings: SMART_PERSON_INFO_OUTPUT_SETTINGS_SCHEMA, recordLinkSettings: recordLinkSettingsSchema, lookupSettings: lookupSettingsSchema, attachmentSettings: { anyOf: [SMART_ATTACHMENT_SETTINGS_SCHEMA, { type: 'null' }] }, numberingFormat: numberingFormatSchema, cascadeSettings: SMART_CASCADE_SETTINGS_SCHEMA, buttonSettings: SMART_BUTTON_SETTINGS_SCHEMA, automationSettings: SMART_AUTOMATION_SETTINGS_SCHEMA, tenureSettings: { type: 'object', additionalProperties: false, required: ['dateFieldId'], properties: { dateFieldId: idSchema } }, dateIntervalSettings: dateIntervalSettingsSchema, duplicateMarkSettings: { type: 'object', additionalProperties: false, required: ['sourceFieldId', 'mode'], properties: { sourceFieldId: idSchema, mode: { enum: Object.keys(SMART_DUPLICATE_MARK_MODES) }, indexFieldId: idSchema } }, accumulationSettings: accumulationSettingsSchema, idCardExtractSettings: idCardExtractSettingsSchema, transformSettings: transformSettingsSchema, invoiceRecognitionSettings: SMART_INVOICE_SETTINGS_SCHEMA, invoiceOutputSettings: SMART_INVOICE_OUTPUT_SETTINGS_SCHEMA, ocrRecognitionSettings: SMART_OCR_SETTINGS_SCHEMA, ocrOutputSettings: SMART_OCR_OUTPUT_SETTINGS_SCHEMA, documentExtractionSettings: SMART_EXTRACTION_SETTINGS_SCHEMA, documentExtractionOutputSettings: SMART_EXTRACTION_OUTPUT_SETTINGS_SCHEMA, urlButtonText: { type: ['string', 'null'], minLength: 1, maxLength: SMART_HYPERLINK_BUTTON_MAX }, trackedFieldIds: { anyOf: [trackedFieldIdsSchema, { type: 'null' }] }, width: { type: 'integer', minimum: 60, maximum: 1200 }, defaultValue: cellValueSchema, formula: { type: 'string', maxLength: SMART_FORMULA_STORAGE_LENGTH, description: 'Expressions allow 2048 characters; broken-reference tokens count as three characters toward this limit.' }, formulaEditorMode: { enum: ['simple', 'advanced', null] }, formulaResultFormat: SMART_FORMULA_RESULT_FORMAT_SCHEMA, numberFormat: numberFormatSchema, timeFormat: { enum: [...SMART_METADATA_TIME_FORMATS, null] }, timeRange: SMART_TIME_RANGE_SCHEMA, currencyFormat: currencyFormatSchema, numericRange: SMART_NUMERIC_RANGE_SCHEMA, progressRange: SMART_PROGRESS_RANGE_SCHEMA, percentPrecision: { type: ['integer', 'null'], minimum: 0, maximum: 4 }, ratingMaximum: { type: ['integer', 'null'], minimum: 1, maximum: SMART_RATING_MAXIMUM }, barcodeScanOnly: { type: 'boolean' }, addressSettings: { anyOf: [SMART_ADDRESS_SETTINGS_SCHEMA, { type: 'null' }] }, dateFormat: dateFormatSchema, dateRange: SMART_DATE_RANGE_SCHEMA, dateDefault: { enum: ['recordCreated', null] } } } },
  numbering: tableNumberingSchema,
  printTemplates: printTemplatesSchema,
  records: { type: 'array', maxItems: 5000, items: { type: 'object', additionalProperties: false, required: ['id', 'values'], properties: { id: idSchema, values: { type: 'object', maxProperties: 100, additionalProperties: cellValueSchema }, cellStyles: { type: 'object', maxProperties: SMART_DOCUMENT_LIMITS.fields, propertyNames: idSchema, additionalProperties: SMART_CELL_STYLE_SCHEMA }, parentId: { anyOf: [idSchema, { type: 'null' }] }, createdAt: { type: 'string', maxLength: 64 }, updatedAt: { type: 'string', maxLength: 64 }, createdBy: recordActorSchema, updatedBy: recordActorSchema, fieldUpdates: fieldUpdatesSchema } } },
  views: { type: 'array', minItems: 1, maxItems: 80, items: { type: 'object', additionalProperties: false, required: ['id', 'title', 'type'], properties: { id: idSchema, title: titleSchema, type: { enum: Object.keys(SMART_VIEW_TYPES) }, options: optionsSchema } } },
} } } } };
