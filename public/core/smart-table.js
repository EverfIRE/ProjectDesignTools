/**
 * Workbook-backed smart tables. Definitions contain schema and source references,
 * never a second copy of cell data. Keep this module independent of spreadsheet.js:
 * normalizeWorkbook calls normalizeSmartTables while validating its extensions.
 */
import { SMART_TABLE_LIMITS, SMART_TABLE_FIELD_TYPES, SMART_TABLE_VIEW_TYPES } from './smart-table-schema.js';
export { SMART_TABLE_LIMITS, SMART_TABLE_FIELD_TYPES, SMART_TABLE_VIEW_TYPES, SMART_TABLE_SCHEMA } from './smart-table-schema.js';
import { createFormulaEngine, getSpreadsheetPreviewResults } from './spreadsheet-formula.js';

const forbidden = new Set(['__proto__', 'prototype', 'constructor']);
const owns = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
const clone = value => structuredClone(value);
const fail = (message, path = 'smartTable') => { throw new Error(`${path}: ${message}`); };
function record(value, keys, path) {
  if (!plain(value)) fail('必须是普通对象', path);
  for (const key of Object.keys(value)) if (forbidden.has(key) || !keys.includes(key)) fail(`不支持的字段 ${key}`, path);
}
function identifier(value, path) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(value) || forbidden.has(value)) fail('标识须为 1–64 位字母、数字、下划线或短横线', path);
  return value;
}
function title(value, path) {
  if (typeof value !== 'string' || !value.trim() || value.length > SMART_TABLE_LIMITS.title) fail(`名称须为 1–${SMART_TABLE_LIMITS.title} 个字符`, path);
  return value;
}
function address(row, column) {
  let name = '', n = column + 1;
  while (n > 0) { n--; name = String.fromCharCode(65 + n % 26) + name; n = Math.floor(n / 26); }
  return `${name}${row + 1}`;
}
function point(value) {
  const match = /^\$?([A-Z]{1,3})\$?([1-9]\d{0,6})$/i.exec(value);
  if (!match) return null;
  let column = 0;
  for (const char of match[1].toUpperCase()) column = column * 26 + char.charCodeAt(0) - 64;
  return { row: Number(match[2]) - 1, column: column - 1 };
}
/** A bounded, zero-based inclusive range; sheet names belong in source.sheetId. */
export function smartTableRange(value, path = 'smartTable.source.range') {
  if (typeof value !== 'string' || value.length > 32) fail('范围须为 A1 或 A1:F20 地址', path);
  const parts = value.trim().split(':'), first = point(parts[0]), last = point(parts[1] ?? parts[0]);
  if (parts.length > 2 || !first || !last || first.row > last.row || first.column > last.column
    || last.row >= SMART_TABLE_LIMITS.rows || last.column >= SMART_TABLE_LIMITS.columns) fail('范围须在 5000 行、100 列内，且起点不晚于终点', path);
  return { startRow: first.row, endRow: last.row, startColumn: first.column, endColumn: last.column };
}
const rangeAddress = range => {
  const start = address(range.startRow, range.startColumn), end = address(range.endRow, range.endColumn);
  return start === end ? start : `${start}:${end}`;
};
function normalizeTable(input, path) {
  record(input, ['id', 'title', 'source', 'fields', 'nativeTableId'], path);
  record(input.source, ['sheetId', 'range'], `${path}.source`);
  const range = smartTableRange(input.source.range, `${path}.source.range`), width = range.endColumn - range.startColumn + 1;
  const table = { id: identifier(input.id, `${path}.id`), title: title(input.title, `${path}.title`),
    source: { sheetId: identifier(input.source.sheetId, `${path}.source.sheetId`), range: rangeAddress(range) }, fields: [] };
  if (input.nativeTableId !== undefined) table.nativeTableId = identifier(input.nativeTableId, `${path}.nativeTableId`);
  if (!Array.isArray(input.fields) || !input.fields.length || input.fields.length > SMART_TABLE_LIMITS.fields) fail('字段数量须为 1–100', `${path}.fields`);
  const ids = new Set(), columns = new Set(), nativeColumns = new Set();
  table.fields = Array.from(input.fields, (field, index) => {
    const key = `${path}.fields[${index}]`;
    record(field, ['id', 'title', 'column', 'type', 'required', 'options', 'nativeColumnId'], key);
    const out = { id: identifier(field.id, `${key}.id`), title: title(field.title, `${key}.title`), column: field.column, type: field.type, required: field.required ?? false };
    if (ids.has(out.id)) fail('字段标识不能重复', `${key}.id`);
    ids.add(out.id);
    if (!Number.isInteger(out.column) || out.column < 0 || out.column >= width || columns.has(out.column)) fail('字段列须在来源范围内且不能重复', `${key}.column`);
    columns.add(out.column);
    if (field.nativeColumnId !== undefined) {
      out.nativeColumnId = identifier(field.nativeColumnId, `${key}.nativeColumnId`);
      if (nativeColumns.has(out.nativeColumnId)) fail('不能重复绑定原生字段', `${key}.nativeColumnId`);
      nativeColumns.add(out.nativeColumnId);
    }
    if (!SMART_TABLE_FIELD_TYPES.includes(out.type)) fail('不支持的字段类型', `${key}.type`);
    if (field.required !== undefined && typeof field.required !== 'boolean') fail('必填设置须为布尔值', `${key}.required`);
    if (out.type === 'status') {
      if (!Array.isArray(field.options) || !field.options.length || field.options.length > SMART_TABLE_LIMITS.options) fail('状态字段须有 1–100 个选项', `${key}.options`);
      out.options = Array.from(field.options, (item, i) => title(item, `${key}.options[${i}]`));
      if (new Set(out.options).size !== out.options.length) fail('状态选项不能重复', `${key}.options`);
    } else if (field.options !== undefined) fail('只有状态字段可以设置选项', `${key}.options`);
    return out;
  }).sort((a, b) => a.column - b.column);
  return table;
}

/**
 * Stale references remain serializable. Structural sheet edits must not discard a
 * user's views/schema; readSmartTable reports unavailable sources without writing.
 */
export function normalizeSmartTables(raw, _sheets = [], path = 'workbook.extensions.smartTables') {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > SMART_TABLE_LIMITS.tables) fail(`智能表格最多 ${SMART_TABLE_LIMITS.tables} 个`, path);
  const ids = new Set(), nativeIds = new Set();
  return Array.from(raw, (input, index) => {
    const table = normalizeTable(input, `${path}[${index}]`);
    if (ids.has(table.id)) fail('智能表格标识不能重复', `${path}[${index}].id`);
    ids.add(table.id);
    if (table.nativeTableId) {
      if (nativeIds.has(table.nativeTableId)) fail('同一个原生表格只能绑定一个字段定义', `${path}[${index}].nativeTableId`);
      nativeIds.add(table.nativeTableId);
    }
    return table;
  });
}

const cellValue = cell => cell?.formula ? (owns(cell, 'cachedValue') ? cell.cachedValue : null) : (cell?.value ?? null);
const blank = value => value === null || value === undefined || value === '';
const overlaps = (a, b) => a.startRow <= b.endRow && a.endRow >= b.startRow && a.startColumn <= b.endColumn && a.endColumn >= b.startColumn;
function availableSource(workbook, source) {
  const sheet = workbook?.sheets?.find(item => item.id === source.sheetId);
  if (!sheet) throw new Error('来源工作表已不存在。请重新选择工作表。');
  const range = smartTableRange(source.range);
  if (range.endRow >= sheet.rowCount || range.endColumn >= sheet.columnCount) throw new Error('来源区域超出当前工作表。请调整区域。');
  if ((sheet.merges ?? []).some(merge => overlaps(merge, range))) throw new Error('来源区域含有合并单元格。请先在工作表中取消合并。');
  return { sheet, range };
}

export function isSmartTableDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.slice(0, 4) === '0000') return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
function serialDate(value, date1904 = false) {
  if (!Number.isFinite(value) || value < (date1904 ? 0 : 1) || value >= (date1904 ? 2957004 : 2958466)) return null;
  const days = Math.floor(value);
  if (!date1904 && days === 60) return null; // Excel's fictional 1900-02-29 has no calendar date.
  const result = new Date(date1904 ? Date.UTC(1904, 0, 1) + days * 86400000 : Date.UTC(1899, 11, 31) + (days > 60 ? days - 1 : days) * 86400000).toISOString().slice(0, 10);
  return isSmartTableDate(result) ? result : null;
}
function typedValue(field, value, date1904 = false) {
  if (blank(value)) return null;
  switch (field.type) {
    case 'text': {
      if (!['string', 'number', 'boolean'].includes(typeof value)) throw new Error('请输入文本');
      const text = String(value);
      if (text.length > SMART_TABLE_LIMITS.text) throw new Error('文本超过 32767 个字符');
      return text;
    }
    case 'number': {
      if (typeof value === 'number' && Number.isFinite(value)) return value;
      if (typeof value === 'string' && /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(value.trim()) && Number.isFinite(Number(value))) return Number(value);
      throw new Error('请输入有限数值');
    }
    case 'checkbox': {
      if (typeof value === 'boolean') return value;
      if (value === 1 || value === '1' || value === 'true' || value === 'TRUE' || value === '是') return true;
      if (value === 0 || value === '0' || value === 'false' || value === 'FALSE' || value === '否') return false;
      throw new Error('请输入勾选或未勾选');
    }
    case 'date': {
      const date = typeof value === 'number' ? serialDate(value, date1904) : value;
      if (isSmartTableDate(date)) return date;
      throw new Error('请输入有效日期（YYYY-MM-DD）');
    }
    case 'status':
      if (typeof value === 'string' && field.options.includes(value)) return value;
      throw new Error('请选择已定义的状态选项');
    default: throw new Error('不支持的字段类型');
  }
}
function inferType(values) {
  const present = values.filter(value => !blank(value));
  if (!present.length) return 'text';
  if (present.every(value => typeof value === 'boolean')) return 'checkbox';
  if (present.every(value => typeof value === 'number' && Number.isFinite(value))) return 'number';
  if (present.every(isSmartTableDate)) return 'date';
  return 'text';
}
export function inferSmartTableFields(workbook, source) {
  const { sheet, range } = availableSource(workbook, source), fields = [], engine = createFormulaEngine(workbook), preview = getSpreadsheetPreviewResults(workbook)?.[sheet.id];
  const valueAt = (row, column) => { const a = address(row, column), cell = sheet.cells?.[a]; const result = cell?.formula || preview?.[a] ? engine.getCell(sheet.id, a) : { value: cellValue(cell) }; return result.error && owns(result, 'cached') ? result.cached : result.value ?? null; };
  for (let column = range.startColumn; column <= range.endColumn; column++) {
    const values = [];
    for (let row = range.startRow + 1; row <= range.endRow; row++) values.push(valueAt(row, column));
    const header = valueAt(range.startRow, column);
    fields.push({ id: `field_${column - range.startColumn + 1}`, title: blank(header) || !String(header).trim() ? `字段${column - range.startColumn + 1}` : String(header).slice(0, SMART_TABLE_LIMITS.title), column: column - range.startColumn, type: inferType(values), required: false });
  }
  return fields;
}
function withTables(workbook, tables) {
  const next = clone(workbook), previous = next.extensions ?? {};
  next.extensions = { version: 1, views: [], floating: [], ...previous, smartTables: normalizeSmartTables(tables, next.sheets) };
  return next;
}
function nextId(tables) {
  let n = 1;
  while (tables.some(table => table.id === `table_${n}`)) n++;
  return `table_${n}`;
}
export function createSmartTable(workbook, input = {}) {
  record(input, ['id', 'title', 'source', 'fields', 'nativeTableId'], 'smartTable');
  const tables = normalizeSmartTables(workbook.extensions?.smartTables, workbook.sheets);
  if (!input.source) fail('请选择来源工作表与区域');
  const { sheet } = availableSource(workbook, input.source);
  const candidate = {
    id: input.id ?? nextId(tables), title: input.title ?? `${sheet.name}表格`, source: input.source,
    fields: input.fields ?? inferSmartTableFields(workbook, input.source),
  };
  if (input.nativeTableId !== undefined) candidate.nativeTableId = input.nativeTableId;
  if (candidate.nativeTableId) bindNativeFields(workbook, candidate);
  return withTables(workbook, [...tables, candidate]);
}
export function updateSmartTable(workbook, tableId, patch) {
  record(patch, ['title', 'source', 'fields', 'nativeTableId'], 'smartTable.patch');
  const tables = normalizeSmartTables(workbook.extensions?.smartTables, workbook.sheets), index = tables.findIndex(table => table.id === tableId);
  if (index < 0) throw new Error('智能表格不存在。');
  const previous = tables[index], candidate = { ...previous, ...clone(patch) };
  if (patch.source) {
    candidate.source = { ...previous.source, ...patch.source };
    availableSource(workbook, candidate.source);
    if (previous.nativeTableId && candidate.nativeTableId && JSON.stringify(previous.source) !== JSON.stringify(candidate.source)
      && JSON.stringify(nativeSource(workbook, previous).source) !== JSON.stringify(candidate.source)) throw new Error('已绑定原生表格，请先在工作表中调整表格区域，或解除绑定。');
  }
  if (candidate.nativeTableId === null) delete candidate.nativeTableId;
  if (candidate.nativeTableId) {
    if (candidate.nativeTableId !== previous.nativeTableId) candidate.fields = candidate.fields.map(({ nativeColumnId, ...field }) => field);
    bindNativeFields(workbook, candidate);
  } else candidate.fields = candidate.fields.map(({ nativeColumnId, ...field }) => field);
  tables[index] = candidate;
  return withTables(workbook, tables);
}
/** Remove only the schema; cell data, native tables and referencing views survive. */
export function removeSmartTable(workbook, tableId) {
  const tables = normalizeSmartTables(workbook.extensions?.smartTables, workbook.sheets);
  if (!tables.some(table => table.id === tableId)) throw new Error('智能表格不存在。');
  return withTables(workbook, tables.filter(table => table.id !== tableId));
}

// Univer 1.3.1 TableManager.toJSON: { [sheetId]: {tables, tableFilteredOutRows} }.
// Its deserializer also accepts the earlier { [sheetId]: tables[] } layout.
// A binding never falls back to an old cell range after the native table is gone.
function nativeSource(workbook, table) {
  if (!table.nativeTableId) return { source: table.source };
  const resource = workbook.native?.snapshot?.resources?.find(item => item.name === 'SHEET_TABLE_PLUGIN');
  if (!resource?.data) throw new Error('绑定的原生表格不存在。请重新绑定表格，或解除绑定后选择区域。');
  let data;
  try { data = JSON.parse(resource.data); } catch { throw new Error('原生表格资源格式无效。'); }
  if (!plain(data)) throw new Error('原生表格资源格式无效。');
  for (const [sheetId, model] of Object.entries(data)) {
    const entries = Array.isArray(model) ? model : model?.tables;
    if (!Array.isArray(entries)) continue;
    const native = entries.find(item => item?.id === table.nativeTableId);
    if (!native) continue;
    const range = native.range;
    if (!range || !['startRow', 'endRow', 'startColumn', 'endColumn'].every(key => Number.isInteger(range[key]))) throw new Error('原生表格区域无效。');
    if (native.options?.showHeader === false) throw new Error('原生表格已隐藏表头。请显示表头后使用智能表格。');
    return { source: { sheetId, range: rangeAddress(range) }, native };
  }
  throw new Error('绑定的原生表格已被移除。请重新绑定表格，或解除绑定后选择区域。');
}
function bindNativeFields(workbook, table) {
  const { source, native } = nativeSource(workbook, table);
  if (!Array.isArray(native.columns)) throw new Error('原生表格字段无效。');
  table.fields = table.fields.map(field => {
    const index = field.nativeColumnId ? native.columns.findIndex(column => column.id === field.nativeColumnId) : field.column;
    const column = native.columns[index];
    if (!column) throw new Error(`字段“${field.title}”对应的原生列已不存在，请重新设置字段。`);
    return { ...field, column: index, nativeColumnId: column.id };
  });
  table.source = source;
}

/** Read canonical cells/formula results without changing their storage type. */
export function readSmartTable(workbook, tableId) {
  let table, resolvedSource;
  try {
    table = normalizeSmartTables(workbook.extensions?.smartTables, workbook.sheets).find(item => item.id === tableId);
    if (!table) throw new Error('智能表格不存在。');
    const resolved = nativeSource(workbook, table), source = resolvedSource = resolved.source, { sheet, range } = availableSource(workbook, source);
    const fields = table.fields.map(field => {
      const column = field.nativeColumnId && resolved.native ? resolved.native.columns?.findIndex(item => item.id === field.nativeColumnId) : field.column;
      if (!Number.isInteger(column) || column < 0 || column > range.endColumn - range.startColumn) throw new Error(`字段“${field.title}”对应的列已不存在，请重新设置字段。`);
      if (resolved.native && !field.nativeColumnId && resolved.native.columns?.length !== smartTableRange(table.source.range).endColumn - smartTableRange(table.source.range).startColumn + 1) throw new Error('原生表格的列数已改变，请重新绑定字段。');
      return { ...field, column, absoluteColumn: range.startColumn + column, headerAddress: address(range.startRow, range.startColumn + column) };
    }).sort((a, b) => a.column - b.column);
    const formulasEngine = createFormulaEngine(workbook), date1904 = workbook.native?.snapshot?.dateSystem === 'date1904', preview = getSpreadsheetPreviewResults(workbook)?.[sheet.id];
    const records = [], blankRows = [];
    const emptyValues = Object.freeze(Object.fromEntries(fields.map(field => [field.id, null])));
    const emptyDisplay = Object.freeze(Object.fromEntries(fields.map(field => [field.id, '']))), emptyFormulas = Object.freeze({});
    for (let row = range.startRow + 1; row <= range.endRow; row++) {
      let occupied = false, explicitEmptyText = false;
      for (let column = range.startColumn; column <= range.endColumn; column++) {
        const a = address(row, column), cell = sheet.cells?.[a], calculated = preview?.[a];
        if (cell?.formula || !blank(cell?.value) || calculated?.error || !blank(calculated?.value)) { occupied = true; break; }
        if (cell?.value === '') explicitEmptyText = true;
      }
      // Empty 5000 × 100 ranges do not need half a million per-field objects.
      // Read-only empty maps can be shared without changing any cell storage.
      if (!occupied && !explicitEmptyText) {
        records.push({ id: `${table.id}_row_${row + 1}`, row, values: emptyValues, typedValues: emptyValues, displayValues: emptyDisplay, formulas: emptyFormulas, computed: emptyFormulas, issues: [], empty: true });
        blankRows.push(row); continue;
      }
      const values = {}, typedValues = {}, displayValues = {}, formulas = {}, computed = {}, issues = [];
      let empty = !occupied;
      for (const field of fields) {
        const cellAddress = address(row, field.absoluteColumn), cell = sheet.cells?.[cellAddress];
        const result = cell?.formula || preview?.[cellAddress] ? formulasEngine.getCell(sheet.id, cellAddress) : { value: cellValue(cell) };
        const value = result.error && owns(result, 'cached') ? result.cached : result.value ?? null;
        values[field.id] = value;
        if (!blank(value) || cell?.formula) empty = false;
        if (cell?.formula) formulas[field.id] = cell.formula;
        else if (preview?.[cellAddress] && blank(cell?.value) && (!blank(value) || result.error)) computed[field.id] = true;
        try {
          typedValues[field.id] = typedValue(field, value, date1904);
          displayValues[field.id] = typedValues[field.id] === null ? '' : field.type === 'checkbox' ? (typedValues[field.id] ? '已勾选' : '未勾选') : String(typedValues[field.id]);
        } catch (error) {
          typedValues[field.id] = null;
          displayValues[field.id] = blank(value) ? '' : String(value);
          issues.push({ fieldId: field.id, code: 'type', message: error.message });
        }
        if (result.error) {
          issues.push({ fieldId: field.id, code: 'formula', message: result.warning || result.error });
          if (!owns(result, 'cached')) displayValues[field.id] = result.error;
        } else if (result.calculationState === 'pending' || result.calculationState === 'unavailable') {
          issues.push({ fieldId: field.id, code: 'formula', message: result.warning || '公式等待计算' });
          displayValues[field.id] = result.calculationState === 'pending' ? '待计算' : '未计算';
        }
      }
      if (!empty) {
        for (const field of fields) if (field.required && blank(values[field.id])) issues.push({ fieldId: field.id, code: 'required', message: '此字段为必填项' });
      } else blankRows.push(row);
      records.push({ id: `${table.id}_row_${row + 1}`, row, values, typedValues, displayValues, formulas, computed, issues, empty });
    }
    return { table, source, sheetName: sheet.name, range, fields, records, blankRows, count: records.length - blankRows.length, error: null };
  } catch (error) {
    return { table: table ?? null, source: resolvedSource ?? table?.source ?? null, fields: table?.fields ?? [], records: [], blankRows: [], count: 0, error: error.message };
  }
}

function rowState(workbook, data, row) {
  const sheet = workbook.sheets.find(item => item.id === data.source.sheetId), cells = [];
  for (let column = data.range.startColumn; column <= data.range.endColumn; column++) {
    const cell = sheet.cells?.[address(row, column)];
    cells.push({ value: cell?.value ?? null, formula: cell?.formula ?? null, cachedValue: cell?.formula && owns(cell, 'cachedValue') ? cell.cachedValue : null });
  }
  return cells;
}
function fieldState(field) {
  return { id: field.id, column: field.column, absoluteColumn: field.absoluteColumn, type: field.type, required: field.required, options: field.options ?? null, nativeColumnId: field.nativeColumnId ?? null };
}
function bindingState(data) { return { source: data.source, nativeTableId: data.table.nativeTableId ?? null, fields: data.fields.map(fieldState) }; }
function nativeTableEntries(workbook, sheetId) {
  const resource = workbook.native?.snapshot?.resources?.find(item => item.name === 'SHEET_TABLE_PLUGIN');
  if (!resource?.data) return [];
  const data = JSON.parse(resource.data), model = data[sheetId];
  return Array.isArray(model) ? model : model?.tables ?? [];
}

/** Plan a new row without changing cells, sheet dimensions or native metadata. */
export function makeSmartTableAppendPlan(workbook, tableId) {
  const data = readSmartTable(workbook, tableId);
  if (data.error) throw new Error(data.error);
  const sheet = workbook.sheets.find(item => item.id === data.source.sheetId), reusableRow = data.blankRows[0];
  const row = reusableRow ?? data.range.endRow + 1, reuse = reusableRow !== undefined;
  if (row >= SMART_TABLE_LIMITS.rows) throw new Error('表格已到 5000 行上限，不能继续添加记录。');
  if (row >= sheet.rowCount) throw new Error('已到当前工作表末行。请先在原生工作表插入空行，再添加记录。');
  const destination = { startRow: row, endRow: row, startColumn: data.range.startColumn, endColumn: data.range.endColumn };
  const nativeSheet = workbook.native?.snapshot?.sheets?.[sheet.id];
  const otherTables = nativeTableEntries(workbook, sheet.id).filter(table => table.id !== data.table.nativeTableId && overlaps(table.range, destination));
  if (!reuse) {
    if (otherTables.length) throw new Error('下一行与其他原生表格重叠，不能自动扩展。请先调整表格区域。');
    if ((sheet.merges ?? []).some(merge => overlaps(merge, destination))) throw new Error('下一行包含合并单元格，不能自动扩展。请先调整表格区域。');
    if (nativeSheet?.rowData?.[row]?.s != null) throw new Error('下一行有独立行格式，不能自动扩展。请先在工作表中调整表格区域。');
    for (let column = destination.startColumn; column <= destination.endColumn; column++) {
      const cell = sheet.cells?.[address(row, column)], nativeCell = nativeSheet?.cellData?.[row]?.[column];
      if (cell?.formula || !blank(cell?.value) || cell?.numberFormat || Object.keys(cell?.style ?? {}).length
        || nativeCell?.f || nativeCell?.si || nativeCell?.p || nativeCell?.s != null) throw new Error('下一行含有内容、公式或独立格式，不能自动扩展。请先在工作表中调整表格区域。');
    }
  }
  const range = { ...data.range, endRow: reuse ? data.range.endRow : row };
  return {
    tableId, sheetId: sheet.id, row, reuse, nativeTableId: data.table.nativeTableId ?? null,
    source: { sheetId: sheet.id, range: rangeAddress(range) }, nativeRange: range,
    expected: { ...bindingState(data), rowCount: sheet.rowCount, columnCount: sheet.columnCount,
      destination: rowState(workbook, data, row), nativeDestination: Array.from({ length: destination.endColumn - destination.startColumn + 1 }, (_, offset) => clone(nativeSheet?.cellData?.[row]?.[destination.startColumn + offset] ?? null)),
      rowStyle: clone(nativeSheet?.rowData?.[row]?.s ?? null),
      merges: (sheet.merges ?? []).filter(merge => overlaps(merge, destination)).map(clone), otherTables: otherTables.map(table => ({ id: table.id, range: table.range })),
    },
  };
}

/** Call within the serialized Facade transaction, against its fresh snapshot. */
export function assertSmartTableAppendCurrent(workbook, plan) {
  let current;
  try { current = makeSmartTableAppendPlan(workbook, plan.tableId); }
  catch (error) { throw new Error(`无法添加记录：${error.message}`); }
  if (current.row !== plan.row || current.reuse !== plan.reuse || JSON.stringify(current.expected) !== JSON.stringify(plan.expected)) throw new Error('表格来源或新增行的位置已改变，请刷新视图后重新添加。');
  return current;
}

/**
 * values is a public scalar matrix. cellValues is the literal native matrix for
 * FRange.setValues, avoiding formula/number interpretation of a text field.
 */
export function makeSmartTableCellEdit(workbook, tableId, row, fieldId, input) {
  const data = readSmartTable(workbook, tableId);
  if (data.error) throw new Error(data.error);
  if (!Number.isInteger(row) || row <= data.range.startRow || row > data.range.endRow) throw new Error('记录行超出智能表格的数据区域。');
  const field = data.fields.find(item => item.id === fieldId);
  if (!field) throw new Error('字段不存在。');
  const entry = data.records.find(item => item.row === row);
  if (entry.formulas[fieldId]) throw new Error('此单元格包含公式，请在工作表中修改公式。');
  if (entry.computed[fieldId]) throw new Error('此单元格为公式生成的结果，请在工作表中修改公式。');
  const value = typedValue(field, input, workbook.native?.snapshot?.dateSystem === 'date1904');
  if (field.required && value === null) throw new Error(`${field.title}为必填项。`);
  const nativeCell = { v: value, t: value === null ? undefined : typeof value === 'number' ? 2 : typeof value === 'boolean' ? 3 : 4, f: null, p: null, si: null };
  if (nativeCell.t === undefined) delete nativeCell.t;
  return { sheetId: data.source.sheetId, range: address(row, field.absoluteColumn), values: [[value]], cellValues: [[nativeCell]], tableId, row, fieldId,
    expected: { source: data.source, nativeTableId: data.table.nativeTableId ?? null, field: fieldState(field), row: rowState(workbook, data, row) } };
}

/** Rebuild and validate the descriptor immediately before a host writes it. */
export function assertSmartTableCellEditCurrent(workbook, edit) {
  let current;
  try { current = makeSmartTableCellEdit(workbook, edit.tableId, edit.row, edit.fieldId, edit.values?.[0]?.[0]); }
  catch (error) { throw new Error(`记录无法写入：${error.message}`); }
  if (current.sheetId !== edit.sheetId || current.range !== edit.range || JSON.stringify(current.expected) !== JSON.stringify(edit.expected)) throw new Error('这条记录、字段或表格来源已改变；输入已保留，请核对后重新编辑。');
  return current;
}

const isoDay = day => new Date(day * 86400000).toISOString().slice(0, 10);
const dayNumber = date => Date.parse(`${date}T00:00:00.000Z`) / 86400000;
function today() {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const get = type => parts.find(part => part.type === type).value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}
function selectedField(data, id, fallback, allowedTypes, label) {
  const field = id === undefined || id === '' ? fallback : data.fields.find(item => item.id === id);
  if (!field) throw new Error(`请设置${label}。`);
  if (allowedTypes && !allowedTypes.includes(field.type)) throw new Error(`${label}须使用${allowedTypes.includes('date') ? '日期' : '支持的'}字段。`);
  return field;
}
function sortRecords(records, field, direction) {
  return records.slice().sort((a, b) => {
    const x = a.typedValues[field.id], y = b.typedValues[field.id];
    if (x === y) return a.row - b.row;
    if (x === null) return 1;
    if (y === null) return -1;
    const result = typeof x === 'number' && typeof y === 'number' ? x - y : typeof x === 'boolean' && typeof y === 'boolean' ? Number(x) - Number(y) : String(x).localeCompare(String(y), 'zh-CN', { numeric: true });
    return direction === 'desc' ? -result : result;
  });
}

/** Project views from the same current records. Invalid/missing dates stay visible. */
export function projectSmartTable(workbook, tableId, options = {}) {
  const data = readSmartTable(workbook, tableId), type = options.type ?? 'grid';
  const out = { ...data, type, totalRecords: data.count };
  if (data.error) return out;
  try {
    if (!SMART_TABLE_VIEW_TYPES.includes(type)) throw new Error('不支持的智能表格视图。');
    const query = typeof options.search === 'string' ? options.search.trim().toLocaleLowerCase('zh-CN') : '';
    let records = data.records.filter(entry => (options.includeEmpty === true && type === 'grid' || !entry.empty)
      && (!query || data.fields.some(field => entry.displayValues[field.id].toLocaleLowerCase('zh-CN').includes(query))));
    if (options.sortFieldId) records = sortRecords(records, selectedField(data, options.sortFieldId, null, null, '排序字段'), options.sortDirection);
    out.records = records;
    out.count = records.filter(entry => !entry.empty).length;
    const titleField = selectedField(data, options.titleFieldId, data.fields.find(field => field.type === 'text') ?? data.fields[0], null, '标题字段');
    out.titleFieldId = titleField.id;
    if (type === 'grid') return out;
    if (type === 'kanban') {
      const groupField = selectedField(data, options.groupFieldId, data.fields.find(field => field.type === 'status') ?? data.fields.find(field => field.type === 'checkbox') ?? data.fields[0], null, '分组字段');
      const groups = new Map(), keyFor = value => JSON.stringify([typeof value, value]);
      const addGroup = (value, label) => { const key = keyFor(value); if (!groups.has(key)) groups.set(key, { key, value, label, records: [], count: 0 }); return groups.get(key); };
      if (groupField.type === 'status') for (const value of groupField.options) addGroup(value, value);
      if (groupField.type === 'checkbox') { addGroup(false, '未勾选'); addGroup(true, '已勾选'); }
      for (const entry of records) {
        const raw = entry.values[groupField.id], typed = entry.typedValues[groupField.id], value = typed ?? (blank(raw) ? null : raw);
        const group = addGroup(value, value === null ? '未分组' : entry.displayValues[groupField.id]);
        group.records.push(entry); group.count++;
      }
      if (!groups.size) addGroup(null, '未分组');
      return { ...out, groupFieldId: groupField.id, groups: [...groups.values()] };
    }
    if (type === 'calendar') {
      const dateField = selectedField(data, options.dateFieldId, data.fields.find(field => field.type === 'date'), ['date'], '日期字段');
      const todayDate = today(), month = options.month ?? todayDate.slice(0, 7);
      if (typeof month !== 'string' || !isSmartTableDate(`${month}-01`)) throw new Error('月份须为 YYYY-MM 格式。');
      const firstDay = dayNumber(`${month}-01`), weekday = (new Date(firstDay * 86400000).getUTCDay() + 6) % 7, startDay = firstDay - weekday;
      const byDate = new Map(), undated = [];
      for (const entry of records) {
        const date = entry.typedValues[dateField.id];
        if (!date) { undated.push(entry); continue; }
        if (!byDate.has(date)) byDate.set(date, []);
        byDate.get(date).push(entry);
      }
      const cells = Array.from({ length: 42 }, (_, index) => {
        const date = isoDay(startDay + index);
        return { date, day: Number(date.slice(-2)), inMonth: date.startsWith(`${month}-`), today: date === todayDate, records: byDate.get(date) ?? [] };
      });
      const monthCount = records.filter(entry => entry.typedValues[dateField.id]?.startsWith(`${month}-`)).length;
      return { ...out, dateFieldId: dateField.id, month, cells, undated, monthCount, outsideMonthCount: records.length - monthCount - undated.length };
    }
    const dates = data.fields.filter(field => field.type === 'date');
    const startField = selectedField(data, options.startFieldId, dates[0], ['date'], '开始日期字段');
    const endField = selectedField(data, options.endFieldId, dates[1] ?? dates[0], ['date'], '结束日期字段');
    const bars = [], unscheduled = [];
    for (const entry of records) {
      const start = entry.typedValues[startField.id], end = entry.typedValues[endField.id];
      if (!start || !end) { unscheduled.push({ record: entry, reason: '缺少有效的开始或结束日期' }); continue; }
      if (end < start) { unscheduled.push({ record: entry, reason: '结束日期早于开始日期' }); continue; }
      bars.push({ record: entry, start, end, startDay: dayNumber(start), endDay: dayNumber(end) });
    }
    const minDay = bars.length ? Math.min(...bars.map(bar => bar.startDay)) : dayNumber(today()), maxDay = bars.length ? Math.max(...bars.map(bar => bar.endDay)) : minDay;
    const totalDays = maxDay - minDay + 1;
    for (const bar of bars) { bar.offset = bar.startDay - minDay; bar.span = bar.endDay - bar.startDay + 1; bar.percentLeft = 100 * bar.offset / totalDays; bar.percentWidth = 100 * bar.span / totalDays; }
    const tickCount = Math.min(6, totalDays), ticks = [];
    for (let i = 0; i < tickCount; i++) {
      const offset = tickCount < 2 ? 0 : Math.round(i * (totalDays - 1) / (tickCount - 1));
      ticks.push({ date: isoDay(minDay + offset), percent: 100 * offset / totalDays });
    }
    return { ...out, startFieldId: startField.id, endFieldId: endField.id, bars, unscheduled, start: isoDay(minDay), end: isoDay(maxDay), totalDays, ticks };
  } catch (error) { return { ...out, error: error.message }; }
}
