import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkbook } from '../public/core/spreadsheet.js';
import { setSpreadsheetPreviewResults } from '../public/core/spreadsheet-formula.js';
import { workbookToNative, nativeToWorkbook } from '../public/core/spreadsheet-adapter.js';
import { updateSmartTable } from '../public/core/smart-table.js';
const api = await import('../public/core/smart-document.js');
const { convertWorkbookToSmartDocument: convert, applySmartDocumentOperations: apply } = api;
const workbook = () => {
  const doc = createWorkbook(); doc.sheets[0].cells = { A1: { value: '任务' }, B1: { value: '数量' }, A2: { value: '甲' }, B2: { value: 3 }, A3: { value: '乙' }, B3: { value: null, formula: '=B2*2' } }; return doc;
};
test('conversion resolves formula values and creates a fully independent editable copy', () => {
  assert.equal(typeof convert, 'function');
  const source = workbook(), before = structuredClone(source);
  const { document, warnings } = convert(source, { range: 'A1:B3', title: '独立任务', actor: '小张', now: '2026-11-06T03:00:00.000Z' });
  const table = document.tables[0], field = table.fields[1];
  assert.equal(table.records[1].values[field.id], 6);
  assert.equal(table.title, '独立任务'); assert.deepEqual(warnings, []);
  assert.equal(table.records[0].createdBy, '小张');
  const changed = apply(document, [{ type: 'record:update', tableId: table.id, recordId: table.records[0].id, values: { [field.id]: 20 } }]);
  assert.equal(changed.tables[0].records[0].values[field.id], 20);
  assert.deepEqual(source, before);
  assert.equal(JSON.stringify(document).includes('sheetId'), false);
});

test('conversion preserves legacy field definitions and rejects uncomputed formulas and merged sources', () => {
  const source = workbook(); source.sheets[0].cells.B2 = { value: '待办' }; source.sheets[0].cells.B3 = { value: '完成' };
  source.extensions = { version: 1, views: [], floating: [], smartTables: [{ id: 'old', title: '旧任务', source: { sheetId: 'sheet1', range: 'A1:B3' }, fields: [{ id: 'task', title: '任务名称', type: 'text', column: 0, required: true }, { id: 'state', title: '任务状态', type: 'status', options: ['待办', '完成'], column: 1 }] }] };
  const converted = convert(source, { legacyTableId: 'old' }).document.tables[0];
  assert.equal(converted.fields[0].id, 'task'); assert.equal(converted.fields[0].required, true);
  assert.equal(converted.fields[1].type, 'select'); assert.equal(converted.records[1].values.state, '完成');
  source.sheets[0].cells.B3 = { value: null, formula: '=UNKNOWN(1)' };
  assert.throws(() => convert(source, { range: 'A1:B3' }), /B3|公式/);
  source.sheets[0].cells.B3 = { value: 2 }; source.sheets[0].merges = [{ startRow: 0, endRow: 0, startColumn: 0, endColumn: 1 }];
  assert.throws(() => convert(source, { range: 'A1:B3' }), /合并/);
});

test('conversion reads transient calculated results but rejects explicit pending or error states', () => {
  const source = workbook(); source.sheets[0].cells.B3.formula = '=UNKNOWN(1)';
  setSpreadsheetPreviewResults(source, { sheet1: { B3: { value: 42, calculationState: 'calculated' } } });
  assert.equal(convert(source, { range: 'A1:B3' }).document.tables[0].records[1].values.field_2, 42);
  for (const result of [{ value: null, calculationState: 'pending' }, { value: null, error: '#REF!', calculationState: 'error' }]) {
    setSpreadsheetPreviewResults(source, { sheet1: { B3: result } }); assert.throws(() => convert(source, { range: 'A1:B3' }), /公式/);
  }
  assert.equal(source.sheets[0].cells.B3.formula, '=UNKNOWN(1)');
});

test('legacy conversion follows native stable column ids after columns move', () => {
  let source = workbook(); source.sheets[0].cells.B3 = { value: 6 };
  source.extensions = { version: 1, views: [], floating: [], smartTables: [{ id: 'old', title: '旧任务', source: { sheetId: 'sheet1', range: 'A1:B3' }, fields: [{ id: 'task', title: '任务名称', type: 'text', column: 0 }, { id: 'count', title: '数量', type: 'number', column: 1 }] }] };
  let snapshot = workbookToNative(source);
  snapshot.resources = [{ name: 'SHEET_TABLE_PLUGIN', data: JSON.stringify({ sheet1: { tables: [{ id: 'native_old', name: '旧表', range: { startRow: 0, endRow: 2, startColumn: 0, endColumn: 1 }, columns: [{ id: 'n_task', displayName: '任务名称' }, { id: 'n_count', displayName: '数量' }], options: { showHeader: true }, filters: {} }], tableFilteredOutRows: [] } }) }];
  source = updateSmartTable(nativeToWorkbook(snapshot, 'sheet1', source), 'old', { nativeTableId: 'native_old' });
  snapshot = workbookToNative(source);
  for (const row of Object.values(snapshot.sheets.sheet1.cellData)) [row[0], row[1]] = [row[1], row[0]];
  const tables = JSON.parse(snapshot.resources[0].data); tables.sheet1.tables[0].columns.reverse(); snapshot.resources[0].data = JSON.stringify(tables);
  source = nativeToWorkbook(snapshot, 'sheet1', source);
  const converted = convert(source, { legacyTableId: 'old' }).document.tables[0];
  assert.equal(converted.records[0].values.task, '甲');
  assert.equal(converted.records[0].values.count, 3);
  assert.equal(converted.fields[0].id, 'count');
});
