import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkbook, normalizeWorkbook, cellAddress } from '../public/core/spreadsheet.js';
import { workbookToNative, nativeToWorkbook } from '../public/core/spreadsheet-adapter.js';
import { NATIVE_RESOURCE_NAMES, splitNativeResources, validateNativeEnvelope } from '../public/core/spreadsheet-native.js';
import {
  SMART_TABLE_SCHEMA, normalizeSmartTables, createSmartTable, updateSmartTable,
  removeSmartTable, inferSmartTableFields, readSmartTable, projectSmartTable,
  makeSmartTableCellEdit, smartTableRange, isSmartTableDate, assertSmartTableCellEditCurrent,
  makeSmartTableAppendPlan, assertSmartTableAppendCurrent,
} from '../public/core/smart-table.js';
import { renderSmartTableView } from '../public/smart-table-editor.js';
import { setSpreadsheetPreviewResults } from '../public/core/spreadsheet-formula.js';

const fields = [
  { id: 'name', title: '任务', column: 0, type: 'text', required: true },
  { id: 'status', title: '状态', column: 1, type: 'status', options: ['待办', '进行中', '完成'] },
  { id: 'start', title: '开始日期', column: 2, type: 'date' },
  { id: 'end', title: '结束日期', column: 3, type: 'date' },
  { id: 'amount', title: '金额', column: 4, type: 'number' },
  { id: 'done', title: '完成', column: 5, type: 'checkbox' },
];
function fixture() {
  const workbook = createWorkbook();
  const values = [
    fields.map(field => field.title),
    ['整理资料', '待办', '2026-11-02', '2026-11-04', 10, false],
    ['录入资料', '完成', '2026-11-04', '2026-11-07', 2, true],
    ['日期缺失', '未定义状态', null, '2026-11-07', null, false],
    ['倒序日期', '进行中', '2026-11-09', '2026-11-08', 3, false],
  ];
  for (let row = 0; row < values.length; row++) for (let column = 0; column < values[row].length; column++) workbook.sheets[0].cells[cellAddress(row, column)] = { value: values[row][column] };
  return createSmartTable(workbook, { id: 'tasks', title: '任务表', source: { sheetId: 'sheet1', range: 'A1:F8' }, fields });
}
function model() { return fixture().extensions.smartTables[0]; }
function nativeTableResource({ range = { startRow: 0, endRow: 7, startColumn: 0, endColumn: 5 }, columns = fields.map(field => ({ id: `native_${field.id}`, displayName: field.title })) } = {}) {
  return { sheet1: { tables: [{ id: 'native_tasks', name: '任务表', range, columns, options: { showHeader: true }, filters: {} }], tableFilteredOutRows: [] } };
}
function withNativeTable(workbook = fixture()) {
  const snapshot = workbookToNative(workbook);
  snapshot.resources = [{ name: 'SHEET_TABLE_PLUGIN', data: JSON.stringify(nativeTableResource()) }];
  return updateSmartTable(nativeToWorkbook(snapshot, 'sheet1', workbook), 'tasks', { nativeTableId: 'native_tasks' });
}

test('smart table schema normalizes bounded metadata while retaining stale references', () => {
  const input = model(); input.source.range = '$a$1:$F$8';
  input.source.sheetId = 'removed_sheet';
  const normalized = normalizeSmartTables([input], []);
  assert.equal(normalized[0].source.range, 'A1:F8');
  assert.equal(normalized[0].source.sheetId, 'removed_sheet');
  assert.equal(normalized[0].fields[1].required, false);
  assert.deepEqual(normalizeSmartTables(undefined), []);
  assert.equal(SMART_TABLE_SCHEMA.properties.fields.items.properties.nativeColumnId.type, 'string');
  assert.deepEqual(smartTableRange('CV5000'), { startRow: 4999, endRow: 4999, startColumn: 99, endColumn: 99 });
  for (const range of ['A0:B3', 'B3:A1', 'A1:CW10', 'A1:A5001', 'A1:B3:C5', 'Sheet1!A1', 'A1<script>']) assert.throws(() => smartTableRange(range));
});

test('metadata validation rejects unknown keys, unsafe identifiers, duplicates and invalid field options', () => {
  for (const mutate of [
    table => { table.injected = 'unknown'; },
    table => { table.id = 'constructor'; },
    table => { table.fields[0].id = '__proto__'; },
    table => { table.fields[0].column = 6; },
    table => { table.fields[1].column = 0; },
    table => { table.fields[1].id = table.fields[0].id; },
    table => { table.fields[0].type = 'script'; },
    table => { table.fields[0].required = 'yes'; },
    table => { table.fields[1].options = ['同名', '同名']; },
    table => { table.fields[1].options = []; },
    table => { table.fields[0].options = ['不适用']; },
    table => { table.fields[0].nativeColumnId = 'native_a'; table.fields[1].nativeColumnId = 'native_a'; },
  ]) { const table = model(); mutate(table); assert.throws(() => normalizeSmartTables([table])); }
  assert.throws(() => normalizeSmartTables([model(), model()]), /标识不能重复/);
  assert.throws(() => normalizeSmartTables(null));
  const poisoned = JSON.parse(JSON.stringify(model()).replace('"title":"任务表"', '"title":"任务表","__proto__":{}'));
  assert.throws(() => normalizeSmartTables([poisoned]), /不支持/);
});

test('CRUD changes metadata only and keeps cells, native resources, other views and floating layouts', () => {
  const first = withNativeTable();
  first.extensions.views = [{ id: 'linked_view', title: '看板', type: 'kanban', source: { sheetId: 'sheet1', range: 'A1:F8' }, options: { smartTableId: 'tasks', groupFieldId: 'status' } }];
  first.extensions.floating = [{ id: 'float_tasks', sheetId: 'sheet1', viewId: 'linked_view', x: 10, y: 20, width: 420, height: 300 }];
  const before = structuredClone(first);
  const next = updateSmartTable(first, 'tasks', { title: '新的显示名称' });
  assert.deepEqual(first, before);
  assert.deepEqual(next.sheets, first.sheets);
  assert.deepEqual(next.native, first.native);
  assert.deepEqual(next.extensions.views, first.extensions.views);
  assert.deepEqual(next.extensions.floating, first.extensions.floating);
  const removed = removeSmartTable(next, 'tasks');
  assert.deepEqual(removed.extensions.smartTables, []);
  assert.deepEqual(removed.sheets, first.sheets);
  assert.deepEqual(removed.native, first.native);
  assert.equal(removed.extensions.views.length, 1);
  assert.match(projectSmartTable(removed, 'tasks').error, /不存在/);
  assert.deepEqual(normalizeWorkbook(JSON.parse(JSON.stringify(next))), next);
});

test('field inference uses source headers and current supported formulas without overwriting headers', () => {
  const workbook = fixture();
  const inferred = inferSmartTableFields(workbook, { sheetId: 'sheet1', range: 'A1:F5' });
  assert.deepEqual(inferred.map(field => field.type), ['text', 'text', 'date', 'date', 'number', 'checkbox']);
  workbook.sheets[0].cells.A1.value = '   ';
  workbook.sheets[0].cells.A2 = { value: null, formula: '=E2+E3' };
  const next = createSmartTable(workbook, { source: { sheetId: 'sheet1', range: 'A1:A2' } });
  assert.equal(next.extensions.smartTables[1].fields[0].title, '字段1');
  assert.equal(next.extensions.smartTables[1].fields[0].type, 'number');
  assert.equal(next.sheets[0].cells.A1.value, '   ');
  assert.equal(next.sheets[0].cells.A2.formula, '=E2+E3');
});

test('records use existing row locations, preserve false/zero, skip blank records and report type issues', () => {
  const workbook = fixture(), result = readSmartTable(workbook, 'tasks');
  assert.equal(result.error, null);
  assert.equal(result.records.length, 7);
  assert.equal(result.count, 4);
  assert.deepEqual(result.blankRows, [5, 6, 7]);
  assert.equal(result.records[0].row, 1);
  assert.equal(result.records[0].typedValues.done, false);
  assert.equal(result.records[1].typedValues.amount, 2);
  assert.deepEqual(result.records[2].issues.map(issue => issue.fieldId), ['status']);
  const grid = projectSmartTable(workbook, 'tasks');
  assert.equal(grid.records.length, 4);
  assert.equal(projectSmartTable(workbook, 'tasks', { includeEmpty: true }).records.length, 7);
  assert.equal(projectSmartTable(workbook, 'tasks', { search: '录入' }).count, 1);
  assert.deepEqual(projectSmartTable(workbook, 'tasks', { sortFieldId: 'amount' }).records.map(record => record.typedValues.amount), [2, 3, 10, null]);
  assert.deepEqual(projectSmartTable(workbook, 'tasks', { sortFieldId: 'amount', sortDirection: 'desc' }).records.map(record => record.typedValues.amount), [10, 3, 2, null]);
});

test('unmapped occupied cells cannot be offered as empty record slots', () => {
  const workbook = updateSmartTable(fixture(), 'tasks', { fields: [fields[0]] });
  workbook.sheets[0].cells.F6 = { value: '隐藏列仍有数据' };
  const result = readSmartTable(workbook, 'tasks');
  assert.equal(result.records.find(record => record.row === 5).empty, false);
  assert.deepEqual(result.blankRows, [6, 7]);
});

test('typed edits are validated literals and do not change the supplied workbook', () => {
  const workbook = fixture(), before = structuredClone(workbook);
  const formulaText = makeSmartTableCellEdit(workbook, 'tasks', 1, 'name', '=SUM(1,2)');
  assert.equal(formulaText.range, 'A2');
  assert.deepEqual(formulaText.values, [['=SUM(1,2)']]);
  assert.equal(formulaText.cellValues[0][0].t, 4);
  assert.equal(formulaText.cellValues[0][0].f, null);
  assert.deepEqual(makeSmartTableCellEdit(workbook, 'tasks', 1, 'name', '00123').values, [['00123']]);
  assert.deepEqual(makeSmartTableCellEdit(workbook, 'tasks', 1, 'amount', '0').values, [[0]]);
  assert.deepEqual(makeSmartTableCellEdit(workbook, 'tasks', 1, 'amount', '1.25e2').values, [[125]]);
  assert.deepEqual(makeSmartTableCellEdit(workbook, 'tasks', 1, 'done', 'false').values, [[false]]);
  assert.deepEqual(makeSmartTableCellEdit(workbook, 'tasks', 1, 'done', 'true').values, [[true]]);
  assert.deepEqual(makeSmartTableCellEdit(workbook, 'tasks', 1, 'done', '').values, [[null]]);
  assert.deepEqual(makeSmartTableCellEdit(workbook, 'tasks', 1, 'start', '2028-02-29').values, [['2028-02-29']]);
  for (const input of ['Infinity', Infinity, '0xFF', '12元', true, {}]) assert.throws(() => makeSmartTableCellEdit(workbook, 'tasks', 1, 'amount', input));
  assert.throws(() => makeSmartTableCellEdit(workbook, 'tasks', 1, 'start', '2026-02-29'), /有效日期/);
  assert.throws(() => makeSmartTableCellEdit(workbook, 'tasks', 1, 'status', '不存在'), /状态选项/);
  assert.throws(() => makeSmartTableCellEdit(workbook, 'tasks', 1, 'name', ''), /必填/);
  assert.throws(() => makeSmartTableCellEdit(workbook, 'tasks', 0, 'name', '不能覆盖表头'), /记录行/);
  assert.throws(() => makeSmartTableCellEdit(workbook, 'tasks', 8, 'name', '越界'), /记录行/);
  assert.deepEqual(workbook, before);
});

test('serialized write guards reject changed rows, source, types and tampered addresses', () => {
  const workbook = fixture(), edit = makeSmartTableCellEdit(workbook, 'tasks', 1, 'name', '新名称');
  assert.deepEqual(assertSmartTableCellEditCurrent(structuredClone(workbook), edit), edit);
  for (const mutate of [
    next => { next.sheets[0].cells.A2.value = '并发名称'; },
    next => { next.sheets[0].cells.F2.value = true; },
    next => { next.sheets[0].cells.A2 = { value: null, formula: '=E2' }; },
    next => { next.extensions.smartTables[0].fields[0].type = 'number'; },
    next => { next.extensions.smartTables[0].source.range = 'B1:G8'; },
  ]) {
    const changed = structuredClone(workbook); mutate(changed);
    assert.throws(() => assertSmartTableCellEditCurrent(changed, edit), /已改变|无法写入/);
  }
  assert.throws(() => assertSmartTableCellEditCurrent(workbook, { ...edit, range: 'Z1' }), /已改变/);
  const altered = structuredClone(edit); altered.cellValues[0][0].v = '被篡改的原生值';
  assert.equal(assertSmartTableCellEditCurrent(workbook, altered).cellValues[0][0].v, '新名称', 'host uses rebuilt validated literals');
  const partial = updateSmartTable(workbook, 'tasks', { fields: [fields[0]] });
  const partialEdit = makeSmartTableCellEdit(partial, 'tasks', 1, 'name', '子集字段');
  partial.sheets[0].cells.F2.value = true;
  assert.throws(() => assertSmartTableCellEditCurrent(partial, partialEdit), /已改变/, 'unmapped columns still identify the record');
});

test('append planning guards occupied, formatted, merged, stale and out-of-sheet destinations', () => {
  const workbook = updateSmartTable(fixture(), 'tasks', { source: { sheetId: 'sheet1', range: 'A1:F5' } });
  const plan = makeSmartTableAppendPlan(workbook, 'tasks');
  assert.equal(plan.reuse, false); assert.equal(plan.row, 5); assert.equal(plan.source.range, 'A1:F6');
  assert.deepEqual(assertSmartTableAppendCurrent(workbook, plan), plan);
  for (const mutate of [
    next => { next.sheets[0].cells.A6 = { value: '不能覆盖' }; },
    next => { next.sheets[0].cells.C6 = { value: null, formula: '=SUM(A1)' }; },
    next => { next.sheets[0].cells.D6 = { value: null, style: { bold: true } }; },
    next => { next.sheets[0].merges.push({ startRow: 5, endRow: 5, startColumn: 1, endColumn: 2 }); },
  ]) { const changed = structuredClone(workbook); mutate(changed); assert.throws(() => assertSmartTableAppendCurrent(changed, plan), /内容|公式|格式|合并/); }
  const atBoundary = structuredClone(workbook); atBoundary.sheets[0].rowCount = 5;
  assert.throws(() => makeSmartTableAppendPlan(atBoundary, 'tasks'), /末行/);
  const changedSource = updateSmartTable(workbook, 'tasks', { source: { sheetId: 'sheet1', range: 'A1:F6' } });
  assert.throws(() => assertSmartTableAppendCurrent(changedSource, plan), /已改变/);
  const beside = structuredClone(workbook); beside.sheets[0].cells.G6 = { value: '旁边的数据' };
  assert.deepEqual(assertSmartTableAppendCurrent(beside, plan), plan, 'columns outside the source are untouched');
  const reusable = makeSmartTableAppendPlan(fixture(), 'tasks');
  assert.equal(reusable.reuse, true); assert.equal(reusable.row, 5);
});

test('append planning excludes other native tables and keeps its expected state isolated', () => {
  let workbook = updateSmartTable(fixture(), 'tasks', { source: { sheetId: 'sheet1', range: 'A1:F5' } });
  const snapshot = workbookToNative(workbook), payload = nativeTableResource({ range: { startRow: 5, endRow: 6, startColumn: 0, endColumn: 5 } });
  snapshot.resources = [{ name: 'SHEET_TABLE_PLUGIN', data: JSON.stringify(payload) }];
  workbook = nativeToWorkbook(snapshot, 'sheet1', workbook);
  assert.throws(() => makeSmartTableAppendPlan(workbook, 'tasks'), /其他原生表格/);
  const bound = withNativeTable();
  const plan = makeSmartTableAppendPlan(bound, 'tasks');
  const before = JSON.stringify(bound);
  plan.expected.nativeDestination[0] = { v: '只改计划' };
  assert.equal(JSON.stringify(bound), before);
});

test('formula fields retain formulas, evaluate supported legacy expressions and preserve native cached results', () => {
  const workbook = fixture();
  workbook.sheets[0].cells.E2 = { value: null, formula: '=E3+E5' };
  assert.equal(readSmartTable(workbook, 'tasks').records[0].typedValues.amount, 5);
  assert.throws(() => makeSmartTableCellEdit(workbook, 'tasks', 1, 'amount', 99), /包含公式/);
  const snapshot = workbookToNative(workbook);
  snapshot.sheets.sheet1.cellData[1][4] = { f: '=A_VERY_SPECIAL_FUNCTION()', v: 81 };
  const native = nativeToWorkbook(snapshot, 'sheet1', workbook);
  assert.equal(readSmartTable(native, 'tasks').records[0].typedValues.amount, 81);
  assert.equal(native.sheets[0].cells.E2.formula, '=A_VERY_SPECIAL_FUNCTION()');
  delete native.sheets[0].cells.E2.cachedValue;
  const bad = readSmartTable(native, 'tasks').records[0];
  assert.ok(bad.issues.some(issue => issue.code === 'formula'));
  assert.equal(bad.typedValues.amount, null);
});

test('date fields accept valid calendar dates, Excel date serials and the native 1904 date system', () => {
  assert.equal(isSmartTableDate('2028-02-29'), true);
  for (const date of ['2026-02-29', '2026-13-01', '2026-2-01', '0000-01-01', '2026-04-31']) assert.equal(isSmartTableDate(date), false);
  const workbook = fixture();
  for (const [serial, iso] of [[1, '1900-01-01'], [59, '1900-02-28'], [61, '1900-03-01'], [61.75, '1900-03-01']]) {
    workbook.sheets[0].cells.C2 = { value: serial };
    assert.equal(readSmartTable(workbook, 'tasks').records[0].typedValues.start, iso);
  }
  workbook.sheets[0].cells.C2.value = 60;
  assert.ok(readSmartTable(workbook, 'tasks').records[0].issues.some(issue => issue.fieldId === 'start'));
  const snapshot = workbookToNative(workbook); snapshot.dateSystem = 'date1904'; snapshot.sheets.sheet1.cellData[1][2] = { v: 0, t: 2 };
  const native = nativeToWorkbook(snapshot, 'sheet1', workbook);
  assert.equal(readSmartTable(native, 'tasks').records[0].typedValues.start, '1904-01-01');
});

test('temporary formula and spill results appear in smart views without being persisted or made writable', () => {
  const workbook = fixture();
  workbook.sheets[0].cells.E2 = { value: null, formula: '=SEQUENCE(5)' };
  const before = JSON.stringify(workbook);
  setSpreadsheetPreviewResults(workbook, { sheet1: {
    E2: { value: 1, calculationState: 'calculated' }, E6: { value: 5, calculationState: 'calculated' },
  } });
  const result = readSmartTable(workbook, 'tasks');
  assert.equal(result.records[0].values.amount, 1);
  assert.equal(result.records.find(record => record.row === 5).values.amount, 5);
  assert.equal(result.records.find(record => record.row === 5).computed.amount, true);
  assert.equal(result.blankRows.includes(5), false);
  assert.throws(() => makeSmartTableCellEdit(workbook, 'tasks', 5, 'amount', 99), /公式生成/);
  assert.equal(JSON.stringify(workbook), before);
});

test('kanban grouping retains unknown statuses and all configured empty lanes', () => {
  const projection = projectSmartTable(fixture(), 'tasks', { type: 'kanban', groupFieldId: 'status' });
  assert.equal(projection.error, null);
  assert.deepEqual(projection.groups.map(group => group.label), ['待办', '进行中', '完成', '未定义状态']);
  assert.equal(projection.groups.reduce((sum, group) => sum + group.count, 0), 4);
  const filtered = projectSmartTable(fixture(), 'tasks', { type: 'kanban', groupFieldId: 'status', search: '整理' });
  assert.deepEqual(filtered.groups.map(group => group.count), [1, 0, 0]);
  const booleans = projectSmartTable(fixture(), 'tasks', { type: 'kanban', groupFieldId: 'done' });
  assert.deepEqual(booleans.groups.map(group => [group.value, group.count]), [[false, 3], [true, 1]]);
});

test('calendar and Gantt projections keep invalid/undated records visible and use inclusive day spans', () => {
  const workbook = fixture();
  const calendar = projectSmartTable(workbook, 'tasks', { type: 'calendar', dateFieldId: 'start', month: '2026-11' });
  assert.equal(calendar.error, null);
  assert.equal(calendar.cells.length, 42);
  assert.equal(calendar.monthCount, 3);
  assert.equal(calendar.undated.length, 1);
  assert.equal(calendar.cells.find(cell => cell.date === '2026-11-02').records[0].values.name, '整理资料');
  assert.equal(new Date(`${calendar.cells[0].date}T00:00Z`).getUTCDay(), 1);
  const gantt = projectSmartTable(workbook, 'tasks', { type: 'gantt', startFieldId: 'start', endFieldId: 'end' });
  assert.equal(gantt.bars.length, 2);
  assert.equal(gantt.unscheduled.length, 2);
  assert.ok(gantt.unscheduled.some(item => /早于/.test(item.reason)));
  assert.equal(gantt.bars[0].span, 3);
  assert.equal(gantt.start, '2026-11-02');
  assert.equal(gantt.end, '2026-11-07');
  assert.equal(gantt.totalDays, 6);
  assert.equal(gantt.bars[0].percentWidth, 50);
  assert.match(projectSmartTable(workbook, 'tasks', { type: 'calendar', dateFieldId: 'name' }).error, /日期字段/);
  assert.match(projectSmartTable(workbook, 'tasks', { type: 'calendar', month: '2026-99' }).error, /月份/);
});

test('deleted sheets, removed native tables and merged source cells are unavailable without losing metadata', () => {
  const workbook = fixture(); workbook.extensions.smartTables[0].source.sheetId = 'removed';
  assert.match(readSmartTable(workbook, 'tasks').error, /不存在/);
  assert.equal(normalizeWorkbook(workbook).extensions.smartTables.length, 1);
  const merged = fixture(); merged.sheets[0].merges = [{ startRow: 1, endRow: 1, startColumn: 0, endColumn: 1 }];
  assert.match(readSmartTable(merged, 'tasks').error, /合并/);
  assert.throws(() => makeSmartTableCellEdit(merged, 'tasks', 1, 'name', '拒绝'), /合并/);
  const bound = withNativeTable(); bound.native.snapshot.resources[0].data = '{}';
  assert.match(readSmartTable(bound, 'tasks').error, /已被移除/);
  assert.equal(normalizeWorkbook(bound).extensions.smartTables[0].nativeTableId, 'native_tasks');
  const unbound = updateSmartTable(bound, 'tasks', { nativeTableId: null });
  assert.equal(readSmartTable(unbound, 'tasks').error, null);
  assert.ok(unbound.extensions.smartTables[0].fields.every(field => !field.nativeColumnId));
});

test('native bindings resolve stable column IDs after movement and reject removed columns', () => {
  const workbook = withNativeTable();
  assert.equal(workbook.extensions.smartTables[0].fields[1].nativeColumnId, 'native_status');
  const resource = JSON.parse(workbook.native.snapshot.resources[0].data), native = resource.sheet1.tables[0];
  native.range = { startRow: 0, endRow: 7, startColumn: 1, endColumn: 7 };
  native.columns.splice(0, 0, { id: 'added_column', displayName: '新增' });
  workbook.native.snapshot.resources[0].data = JSON.stringify(resource);
  const fieldsAfter = readSmartTable(workbook, 'tasks').fields;
  assert.equal(fieldsAfter.find(field => field.id === 'name').absoluteColumn, 2);
  assert.equal(fieldsAfter.find(field => field.id === 'status').absoluteColumn, 3);
  const nativeColumnRemoved = structuredClone(resource); nativeColumnRemoved.sheet1.tables[0].columns = native.columns.filter(column => column.id !== 'native_status');
  workbook.native.snapshot.resources[0].data = JSON.stringify(nativeColumnRemoved);
  assert.match(readSmartTable(workbook, 'tasks').error, /对应的列已不存在/);
});

test('only validated native table resources enter the engine and both upstream serialization layouts round-trip', () => {
  assert.ok(NATIVE_RESOURCE_NAMES.includes('SHEET_TABLE_PLUGIN'));
  const workbook = withNativeTable();
  assert.equal(splitNativeResources(workbook.native.snapshot).snapshot.resources.length, 1);
  const legacy = structuredClone(workbook.native), data = JSON.parse(legacy.snapshot.resources[0].data);
  legacy.snapshot.resources[0].data = JSON.stringify({ sheet1: data.sheet1.tables });
  assert.deepEqual(validateNativeEnvelope(legacy), legacy);
  for (const mutate of [
    data => { data.sheet1.tables = {}; },
    data => { data.sheet1.tables[0].columns = null; },
    data => { data.sheet1.tables[0].range.endRow = 5000; },
    data => { data.sheet1.tables[0].filters = { tableColumnFilterList: {} }; },
    data => { data.sheet1.tables.push(structuredClone(data.sheet1.tables[0])); },
    data => { data.sheet1.tables[0].columns[1].id = data.sheet1.tables[0].columns[0].id; },
  ]) {
    const next = structuredClone(workbook.native), payload = JSON.parse(next.snapshot.resources[0].data); mutate(payload);
    next.snapshot.resources[0].data = JSON.stringify(payload);
    assert.throws(() => validateNativeEnvelope(next), /SHEET_TABLE_PLUGIN/);
  }
});

test('all four pure HTML renderers escape user content and expose no editing controls or active markup', () => {
  const workbook = fixture();
  const payload = '<img src=x onerror="alert(1)"><script>alert(2)</script>';
  workbook.sheets[0].cells.A2.value = payload;
  workbook.extensions.smartTables[0].title = '\"><script>alert(3)</script>';
  workbook.extensions.smartTables[0].fields[0].title = payload;
  for (const type of ['grid', 'kanban', 'calendar', 'gantt']) {
    const html = renderSmartTableView(workbook, 'tasks', { type, month: '2026-11', groupFieldId: 'status', dateFieldId: 'start', startFieldId: 'start', endFieldId: 'end' });
    assert.doesNotMatch(html, /<script|<img|<input|<select|<button|draggable=/i);
    assert.match(html, /&lt;img/);
    assert.match(html, /&lt;script/);
  }
});

test('HTML grid rendering is bounded and reports its exact slice', () => {
  const workbook = createWorkbook(); workbook.sheets[0].rowCount = 350;
  workbook.sheets[0].cells.A1 = { value: '名称' };
  for (let row = 1; row <= 300; row++) workbook.sheets[0].cells[`A${row + 1}`] = { value: `row_${String(row).padStart(3, '0')}` };
  const table = createSmartTable(workbook, { id: 'many', source: { sheetId: 'sheet1', range: 'A1:A301' } });
  const html = renderSmartTableView(table, 'many');
  assert.match(html, /row_200/); assert.doesNotMatch(html, /row_201/);
  assert.match(html, /显示第 1–200 条，共 300 条/);
  const rest = renderSmartTableView(table, 'many', { offset: 200 });
  assert.match(rest, /row_201/); assert.match(rest, /row_300/);
  assert.doesNotMatch(rest, /row_200/);
});
