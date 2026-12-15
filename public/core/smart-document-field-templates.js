import { makeId } from './graph.js';
import { normalizeSmartDocument, SMART_DOCUMENT_LIMITS } from './smart-document.js';
import { rewriteSmartFormulaReferences } from './smart-document-formula.js';

const portableTypes = new Set([
  'text', 'longText', 'richText', 'attachment', 'number', 'currency', 'percent', 'progress', 'rating', 'barcode', 'address',
  'signature', 'date', 'time', 'contact', 'checkbox', 'select', 'multiSelect', 'cascade', 'url', 'idCard', 'phone',
  'email', 'numbering', 'createdAt', 'updatedAt', 'createdBy', 'updatedBy',
]);

export function canSavePersonalFieldTemplate(field, context) {
  if (field?.type === 'formula') return typeof field.formula === 'string' && Boolean(context?.tables?.some(table => table.id === context.tableId));
  if (!portableTypes.has(field?.type) || field.choiceReference || field.trackedFieldIds?.length || field.personInfoSettings) return false;
  if (['attachment', 'contact', 'richText', 'signature'].includes(field.type) && field.defaultValue != null) return false;
  const watermark = field.attachmentSettings?.watermark;
  return !watermark?.logo && !watermark?.fields?.some(field => field.type === 'field');
}

export function normalizeSmartFieldTemplate(field) {
  if (!canSavePersonalFieldTemplate(field)) throw Error('此字段含有当前数据表或工程的引用，无法存为个人模板');
  return normalizeTemplateSettings(field);
}

function normalizeTemplateSettings(field) {
  const { id: _sourceId, ...settings } = field;
  const sample = normalizeSmartDocument({ version: 1, activeTableId: 'template', tables: [{
    id: 'template', title: '个人字段模板', fields: [{ ...settings, id: 'template_field' }], records: [],
    views: [{ id: 'grid', type: 'grid', title: '表格' }],
  }] });
  const { id: _temporaryId, ...portable } = sample.tables[0].fields[0];
  return portable;
}

const referenceKey = (tableId, fieldId) => JSON.stringify([tableId, fieldId]);
const validTitle = value => typeof value === 'string' && value.trim() && value.length <= SMART_DOCUMENT_LIMITS.title;
const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/u.test(value);

function mapFormulaFields(formula, resolve) {
  return rewriteSmartFormulaReferences(formula, reference => {
    if (reference.type === 'rowRange') {
      const first = resolve(null, reference.startId).fieldId;
      const last = resolve(null, reference.endId).fieldId;
      return `[@[${first}]:[${last}]]`;
    }
    if (reference.type === 'ref') return `[@${resolve(null, reference.value).fieldId}]`;
    const { tableId, fieldId } = resolve(reference.tableId, reference.fieldId);
    return tableId === null ? `[#${fieldId}]` : `${tableId}![${fieldId}]`;
  });
}

function readFormulaTemplate(field, formulaBindings) {
  if (!Array.isArray(formulaBindings) || formulaBindings.length > 512) throw Error('公式模板的引用设置无效');
  const normalized = normalizeTemplateSettings({ ...field, formula: '0' });
  const entries = new Map();
  for (const entry of formulaBindings) {
    const { tableId, fieldId, tableTitle, fieldTitle } = entry;
    const key = referenceKey(tableId, fieldId);
    if (!validId(fieldId) || !validTitle(fieldTitle)
      || (tableId === null ? tableTitle !== null : !validId(tableId) || !validTitle(tableTitle))
      || entries.has(key)) throw Error('公式模板的引用设置无效');
    entries.set(key, { tableId, fieldId, tableTitle, fieldTitle });
  }
  const used = new Set();
  mapFormulaFields(field.formula, (tableId, fieldId) => {
    const key = referenceKey(tableId, fieldId);
    if (!entries.has(key)) throw Error('公式模板缺少引用设置');
    used.add(key);
    return { tableId, fieldId };
  });
  if (used.size !== entries.size) throw Error('公式模板包含多余的引用设置');
  return { field: { ...normalized, formula: field.formula }, formulaBindings: [...entries.values()] };
}

function saveFormulaTemplate(field, { tables, tableId }) {
  const bindings = new Map();
  const byId = new Map(tables.map(table => [table.id, table]));
  mapFormulaFields(field.formula, (sourceId, fieldId) => {
    const table = byId.get(sourceId ?? tableId);
    const source = table?.fields.find(item => item.id === fieldId);
    if (!source) throw Error('公式引用的来源已不存在，请先修复公式');
    bindings.set(referenceKey(sourceId, fieldId), {
      tableId: sourceId, fieldId, tableTitle: sourceId === null ? null : table.title, fieldTitle: source.title,
    });
    return { tableId: sourceId, fieldId };
  });
  return readFormulaTemplate(field, [...bindings.values()]);
}

function findTemplateSource(items, title, label) {
  const matches = items.filter(item => item.title === title);
  if (!matches.length) throw Error(`公式模板引用的${label}「${title}」不存在`);
  if (matches.length > 1) throw Error(`公式模板引用的${label}「${title}」重名`);
  return matches[0];
}

export function applyPersonalFieldTemplate({ field, formulaBindings }, { tables, tableId }) {
  if (field.type !== 'formula') return field;
  const bindings = new Map(formulaBindings.map(entry => [referenceKey(entry.tableId, entry.fieldId), entry]));
  const current = tables.find(table => table.id === tableId);
  if (!current) throw Error('请先选择使用公式模板的数据表');
  const formula = mapFormulaFields(field.formula, (sourceId, sourceFieldId) => {
    const { tableTitle, fieldTitle } = bindings.get(referenceKey(sourceId, sourceFieldId));
    const table = sourceId === null ? current : findTemplateSource(tables, tableTitle, '数据表');
    const target = findTemplateSource(table.fields, fieldTitle, '字段');
    return { tableId: sourceId === null ? null : table.id, fieldId: target.id };
  });
  return { ...field, formula };
}

export function createPersonalFieldTemplateStore(storage, key, check = () => {}) {
  if (typeof key !== 'string' || !key.trim()) throw Error('当前会话没有可用的个人模板身份');
  function list() {
    check();
    const raw = JSON.parse(storage().getItem(key) ?? '[]');
    if (!Array.isArray(raw)) throw Error('无法读取个人字段模板');
    const used = new Set(), templates = [];
    for (const entry of raw) {
      if (typeof entry?.id !== 'string' || !/^template_[A-Za-z0-9_-]+$/.test(entry.id) || used.has(entry.id)) continue;
      try {
        const settings = entry.field?.type === 'formula' ? readFormulaTemplate(entry.field, entry.formulaBindings)
          : { field: normalizeSmartFieldTemplate(entry.field) };
        templates.push({ id: entry.id, ...settings });
        used.add(entry.id);
      } catch { /* Ignore a malformed local entry without applying its settings. */ }
    }
    return templates;
  }
  function save(field, context) {
    const templates = list();
    const settings = field?.type === 'formula' && canSavePersonalFieldTemplate(field, context)
      ? saveFormulaTemplate(field, context) : { field: normalizeSmartFieldTemplate(field) };
    const existing = templates.find(entry => entry.field.type === settings.field.type && entry.field.title === settings.field.title);
    const entry = { id: existing?.id ?? makeId('template'), ...settings };
    storage().setItem(key, JSON.stringify([entry, ...templates.filter(item => item !== existing)]));
    return entry;
  }
  function remove(id) {
    const templates = list();
    if (!templates.some(entry => entry.id === id)) return false;
    storage().setItem(key, JSON.stringify(templates.filter(entry => entry.id !== id)));
    return true;
  }
  return { list, save, remove };
}
