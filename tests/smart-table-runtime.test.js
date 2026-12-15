import test from 'node:test';
import assert from 'node:assert/strict';
import { Univer, LocaleType, mergeLocales } from '@univerjs/core';
import { UniverSheetsPlugin } from '@univerjs/sheets';
import { UniverFormulaEnginePlugin } from '@univerjs/engine-formula';
import { UniverSheetsFormulaPlugin } from '@univerjs/sheets-formula';
import { UniverSheetsTablePlugin } from '@univerjs/sheets-table';
import { FUniver } from '@univerjs/core/facade';
import '@univerjs/sheets/facade';
import '@univerjs/engine-formula/facade';
import '@univerjs/sheets-table/facade';
import sheetsZh from '@univerjs/sheets/locale/zh-CN';
import formulaZh from '@univerjs/sheets-formula/locale/zh-CN';
import tableZh from '@univerjs/sheets-table/locale/zh-CN';
import { createWorkbook, normalizeWorkbook } from '../public/core/spreadsheet.js';
import { workbookToNative, nativeToWorkbook } from '../public/core/spreadsheet-adapter.js';
import { splitNativeResources, restoreNativeResources } from '../public/core/spreadsheet-native.js';
import { createSmartTable, updateSmartTable, readSmartTable, projectSmartTable, makeSmartTableCellEdit, assertSmartTableCellEditCurrent, makeSmartTableAppendPlan, assertSmartTableAppendCurrent } from '../public/core/smart-table.js';

const fields = [
  { id: 'task', title: '任务', column: 0, type: 'text', required: true },
  { id: 'status', title: '状态', column: 1, type: 'status', options: ['待办', '完成'] },
  { id: 'amount', title: '数量', column: 2, type: 'number' },
  { id: 'done', title: '完成', column: 3, type: 'checkbox' },
];
function runtime(snapshot) {
  const { snapshot: loadable, opaqueResources } = splitNativeResources(snapshot);
  const univer = new Univer({ locale: LocaleType.ZH_CN, locales: { [LocaleType.ZH_CN]: mergeLocales(sheetsZh, formulaZh, tableZh) } });
  for (const plugin of [UniverSheetsPlugin, UniverFormulaEnginePlugin, UniverSheetsFormulaPlugin, UniverSheetsTablePlugin]) univer.registerPlugin(plugin);
  const api = FUniver.newAPI(univer), workbook = api.createWorkbook(loadable);
  return {
    univer, api, workbook,
    async calculated() { api.getFormula().executeCalculation(); await api.getFormula().onCalculationResultApplied(5000); },
    capture(previous) { return nativeToWorkbook(restoreNativeResources(JSON.parse(JSON.stringify(workbook.save())), opaqueResources), workbook.getActiveSheet().getSheetId(), previous); },
  };
}
async function seed(current) {
  const sheet = current.workbook.getActiveSheet();
  sheet.getRange('A1:D4').setValues([
    ['任务', '状态', '数量', '完成'], ['甲', '待办', 3, false], ['乙', '完成', 7, true], ['丙', '待办', 1, false],
  ]);
  const tableId = await sheet.addTable('TasksData', sheet.getRange('A1:D6').getRange(), 'native_tasks', { tableStyleId: 'table-default-4' });
  assert.ok(tableId);
  await current.calculated();
  return createSmartTable(current.capture(), { id: 'tasks', title: '任务表', source: { sheetId: sheet.getSheetId(), range: 'A1:D6' }, nativeTableId: 'native_tasks', fields });
}

test('real OSS table Facade creates, filters, resizes, saves and reopens tables with smart schema and opaque resources', async t => {
  const initial = workbookToNative(createWorkbook());
  initial.resources = [{ name: 'UNREGISTERED_PLUGIN', data: '{"keep":"保留原文"}' }];
  const first = runtime(initial); t.after(() => first.univer.dispose());
  let saved = await seed(first);
  const sheet = first.workbook.getActiveSheet(), info = first.workbook.getTableInfo('native_tasks');
  assert.equal(info.name, 'TasksData');
  assert.equal(info.columns.length, 4);
  assert.equal(saved.extensions.smartTables[0].fields[1].nativeColumnId, info.columns[1].id);
  assert.equal(readSmartTable(saved, 'tasks').count, 3);
  assert.ok(await sheet.setTableFilter('native_tasks', 1, { filterType: first.api.Enum.TableColumnFilterTypeEnum.manual, values: ['待办'] }));
  assert.ok(await sheet.setTableRange('native_tasks', sheet.getRange('A1:D10').getRange()));
  assert.ok(await sheet.setTableName('native_tasks', 'RenamedTasks'));
  await first.calculated();
  saved = first.capture(saved);
  assert.equal(readSmartTable(saved, 'tasks').source.range, 'A1:D10');
  assert.equal(readSmartTable(saved, 'tasks').blankRows.length, 6);
  assert.deepEqual(saved.native.snapshot.resources.find(resource => resource.name === 'UNREGISTERED_PLUGIN'), initial.resources[0]);
  const nativeResource = JSON.parse(saved.native.snapshot.resources.find(resource => resource.name === 'SHEET_TABLE_PLUGIN').data);
  assert.equal(nativeResource.sheet1.tables[0].name, 'RenamedTasks');
  assert.deepEqual(nativeResource.sheet1.tables[0].filters.tableColumnFilterList[1].values, ['待办']);
  assert.deepEqual(normalizeWorkbook(JSON.parse(JSON.stringify(saved))), saved);
  const second = runtime(workbookToNative(saved)); t.after(() => second.univer.dispose());
  await second.calculated();
  assert.equal(second.workbook.getTableList().length, 1);
  assert.equal(second.workbook.getTableInfo('native_tasks').name, 'RenamedTasks');
  const reopened = second.capture(saved);
  assert.deepEqual(reopened.extensions, saved.extensions);
  assert.deepEqual(projectSmartTable(reopened, 'tasks', { type: 'kanban', groupFieldId: 'status' }).groups.map(group => [group.label, group.count]), [['待办', 2], ['完成', 1]]);
  assert.deepEqual(reopened.native.snapshot.resources.find(resource => resource.name === 'UNREGISTERED_PLUGIN'), initial.resources[0]);
});

test('real native literal field writes preserve formula-looking strings, leading zeros, false and existing cell formats', async t => {
  const current = runtime(workbookToNative(createWorkbook())); t.after(() => current.univer.dispose());
  let workbook = await seed(current);
  const sheet = current.workbook.getActiveSheet();
  sheet.getRange('A2').setFontWeight('bold').setBackgroundColor('#DDEEFF');
  await current.calculated(); workbook = current.capture(workbook);
  for (const [field, input, expected] of [['task', '=SUM(1,2)', '=SUM(1,2)'], ['task', '00123', '00123'], ['task', '#N/A', '#N/A'], ['done', false, false], ['amount', '0', 0]]) {
    const edit = makeSmartTableCellEdit(workbook, 'tasks', 1, field, input);
    const checked = assertSmartTableCellEditCurrent(current.capture(workbook), edit);
    sheet.getRange(checked.range).setValues(checked.cellValues);
    await current.calculated(); workbook = current.capture(workbook);
    const raw = sheet.getRange(edit.range).getCellDatas()[0][0];
    assert.equal(raw.t === 3 ? Boolean(raw.v) : raw.v, expected, 'Univer stores boolean cells as t=3 with a numeric v');
    assert.ok(!raw.f, 'a text field cannot create a formula');
    assert.equal(readSmartTable(workbook, 'tasks').records[0].values[field], expected);
  }
  assert.equal(workbook.sheets[0].cells.A2.style.bold, true);
  assert.equal(workbook.sheets[0].cells.A2.style.fillColor, '#DDEEFF');
  sheet.getRange('F2').setValues([['=IFERROR(A2,"error")']]);
  await current.calculated();
  assert.equal(sheet.getRange('F2').getValues()[0][0], '#N/A', 'FORCE_STRING remains literal when another formula references the cell');
  assert.equal(current.workbook.getTableList().length, 1);
});

test('real native column insertion follows stable field IDs and deletion stops unsafe typed writes', async t => {
  const current = runtime(workbookToNative(createWorkbook())); t.after(() => current.univer.dispose());
  let workbook = await seed(current);
  const sheet = current.workbook.getActiveSheet(), beforeId = workbook.extensions.smartTables[0].fields[1].nativeColumnId;
  sheet.insertColumnBefore(1);
  await current.calculated(); workbook = current.capture(workbook);
  const data = readSmartTable(workbook, 'tasks');
  assert.equal(data.error, null);
  assert.equal(data.fields.find(field => field.id === 'status').absoluteColumn, 2);
  assert.equal(data.fields.find(field => field.id === 'status').nativeColumnId, beforeId);
  assert.equal(data.records[0].values.status, '待办');
  const edit = makeSmartTableCellEdit(workbook, 'tasks', 1, 'status', '完成');
  assert.equal(edit.range, 'C2');
  sheet.getRange(edit.range).setValues(edit.cellValues);
  await current.calculated(); workbook = current.capture(workbook);
  assert.equal(sheet.getRange('C2').getValues()[0][0], '完成');
  assert.equal(sheet.getRange('B2').getValues()[0][0], null, 'the inserted column is not overwritten');
  const refreshed = updateSmartTable(workbook, 'tasks', { title: '更新后的任务表' });
  assert.equal(refreshed.extensions.smartTables[0].source.range, 'A1:E6');
  assert.equal(refreshed.extensions.smartTables[0].fields[1].column, 2);
  sheet.deleteColumn(2);
  await current.calculated(); workbook = current.capture(refreshed);
  assert.match(readSmartTable(workbook, 'tasks').error, /对应的列已不存在/);
  assert.throws(() => makeSmartTableCellEdit(workbook, 'tasks', 1, 'status', '待办'), /对应的列已不存在/);
});

test('real native append extends only a verified empty next row and preserves adjacent data', async t => {
  const current = runtime(workbookToNative(createWorkbook())); t.after(() => current.univer.dispose());
  let workbook = await seed(current); const sheet = current.workbook.getActiveSheet();
  sheet.getRange('A5:D6').setValues([['丁', '待办', 1, false], ['戊', '完成', 2, true]]);
  sheet.getRange('F7').setValues([['旁边的数据']]);
  await current.calculated(); workbook = current.capture(workbook);
  const plan = makeSmartTableAppendPlan(workbook, 'tasks');
  const checked = assertSmartTableAppendCurrent(current.capture(workbook), plan);
  assert.equal(checked.row, 6); assert.equal(checked.source.range, 'A1:D7');
  assert.ok(await sheet.setTableRange(checked.nativeTableId, checked.nativeRange));
  await current.calculated(); workbook = current.capture(workbook);
  assert.equal(readSmartTable(workbook, 'tasks').source.range, 'A1:D7');
  assert.deepEqual(readSmartTable(workbook, 'tasks').blankRows, [6]);
  assert.equal(sheet.getRange('F7').getValues()[0][0], '旁边的数据');
  const edit = assertSmartTableCellEditCurrent(current.capture(workbook), makeSmartTableCellEdit(workbook, 'tasks', 6, 'task', '新增记录'));
  sheet.getRange(edit.range).setValues(edit.cellValues);
  await current.calculated(); workbook = current.capture(workbook);
  assert.equal(readSmartTable(workbook, 'tasks').count, 6);
  const nextPlan = makeSmartTableAppendPlan(workbook, 'tasks');
  sheet.getRange('B8').setValues([['并发写入的内容']]);
  await current.calculated();
  assert.throws(() => assertSmartTableAppendCurrent(current.capture(workbook), nextPlan), /内容|公式|格式/);
  assert.equal(current.workbook.getTableInfo('native_tasks').range.endRow, 6, 'a rejected append does not grow the table');
  assert.equal(sheet.getRange('B8').getValues()[0][0], '并发写入的内容');
});

test('a stale descriptor cannot overwrite native concurrent edits or retarget after a table range change', async t => {
  const current = runtime(workbookToNative(createWorkbook())); t.after(() => current.univer.dispose());
  let workbook = await seed(current); const sheet = current.workbook.getActiveSheet();
  const pending = makeSmartTableCellEdit(workbook, 'tasks', 1, 'task', '较旧草稿');
  sheet.getRange('A2').setValues([['新的原生内容']]); await current.calculated();
  workbook = current.capture(workbook);
  assert.throws(() => assertSmartTableCellEditCurrent(workbook, pending), /已改变/);
  assert.equal(sheet.getRange('A2').getValues()[0][0], '新的原生内容');
  const pendingRange = makeSmartTableCellEdit(workbook, 'tasks', 1, 'status', '完成');
  assert.ok(await sheet.setTableRange('native_tasks', sheet.getRange('A1:D7').getRange()));
  await current.calculated(); workbook = current.capture(workbook);
  assert.throws(() => assertSmartTableCellEditCurrent(workbook, pendingRange), /已改变/);
  assert.equal(sheet.getRange('B2').getValues()[0][0], '待办');
});
