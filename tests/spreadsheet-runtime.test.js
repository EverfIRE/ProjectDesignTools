import test from 'node:test';
import assert from 'node:assert/strict';
import { Univer, LocaleType, mergeLocales } from '@univerjs/core';
import { UniverSheetsPlugin } from '@univerjs/sheets';
import { UniverFormulaEnginePlugin } from '@univerjs/engine-formula';
import { UniverSheetsFormulaPlugin } from '@univerjs/sheets-formula';
import { UniverSheetsFilterPlugin } from '@univerjs/sheets-filter';
import { UniverSheetsSortPlugin } from '@univerjs/sheets-sort';
import { FUniver } from '@univerjs/core/facade';
import '@univerjs/sheets/facade';
import '@univerjs/engine-formula/facade';
import '@univerjs/sheets-filter/facade';
import '@univerjs/sheets-sort/facade';
import zh from '@univerjs/sheets/locale/zh-CN';
import formulaZh from '@univerjs/sheets-formula/locale/zh-CN';
import { createWorkbook } from '../public/core/spreadsheet.js';
import { workbookToNative, nativeToWorkbook } from '../public/core/spreadsheet-adapter.js';
import { createFormulaEngine } from '../public/core/spreadsheet-formula.js';
import { isSpreadsheetContentMutation } from '../public/spreadsheet-session.js';

function runtime(snapshot) {
  const univer = new Univer({ locale: LocaleType.ZH_CN, locales: { [LocaleType.ZH_CN]: mergeLocales(zh, formulaZh) } });
  for (const plugin of [UniverSheetsPlugin, UniverFormulaEnginePlugin, UniverSheetsFormulaPlugin, UniverSheetsFilterPlugin, UniverSheetsSortPlugin]) univer.registerPlugin(plugin);
  const api = FUniver.newAPI(univer), workbook = api.createWorkbook(snapshot);
  return { univer, api, workbook, capture: () => nativeToWorkbook(JSON.parse(JSON.stringify(workbook.save())), workbook.getActiveSheet().getSheetId()) };
}

test('the pinned real Univer Facade edits ranges, calculates, formats, sorts, filters and reopens multiple sheets', async t => {
  const first = runtime(workbookToNative(createWorkbook())); t.after(() => first.univer.dispose());
  const workbook = first.workbook, sheet = workbook.getActiveSheet();
  sheet.getRange('A1:B3').setValues([['名称', '数量'], ['乙', 2], ['甲', 1]]);
  sheet.getRange('A2:B3').sort({ column: 1, ascending: true });
  sheet.getRange('A1:B1').setFontWeight('bold').setBackgroundColor('#FFEEAA');
  assert.ok(sheet.getRange('A1:B3').createFilter());
  assert.deepEqual(sheet.getRange('A2:B3').getValues(), [['甲', 1], ['乙', 2]]);
  assert.equal(sheet.getRange('A1').getCellDatas()[0][0].v, '名称');
  const other = workbook.create('第二表', 60, 20);
  other.getRange('A1:B1').setValues([["=SUM('工作表1'!B2:B3)", '=LOG10(100)']]);
  await first.api.getFormula().onCalculationResultApplied(5000);
  assert.deepEqual(other.getRange('A1:B1').getValues(), [[3, 2]]);
  const saved = first.capture();
  assert.equal(saved.sheets.length, 2); assert.equal(saved.activeSheet, other.getSheetId());
  assert.equal(saved.sheets[0].cells.A1.style.bold, true); assert.equal(saved.sheets[0].cells.A1.style.fillColor, '#FFEEAA');
  assert.equal(saved.sheets[1].cells.B1.formula, '=LOG10(100)'); assert.equal(saved.sheets[1].cells.B1.cachedValue, 2);
  assert.ok(saved.native.snapshot.resources.some(resource => resource.name === 'SHEET_FILTER_PLUGIN' && resource.data.includes('sheet1')));
  const preview = createFormulaEngine(saved).getCell(other.getSheetId(), 'B1');
  assert.equal(preview.value, 2); assert.equal(preview.error, undefined); assert.equal(preview.warning, undefined); assert.equal(preview.calculationState, 'saved');
  const second = runtime(workbookToNative(JSON.parse(JSON.stringify(saved)))); t.after(() => second.univer.dispose());
  await second.api.getFormula().onCalculationResultApplied(5000);
  assert.equal(second.workbook.getSheets().length, 2);
  assert.ok(second.workbook.getSheetBySheetId(sheet.getSheetId()).getFilter());
  assert.deepEqual(second.workbook.getSheetBySheetId(other.getSheetId()).getRange('A1:B1').getValues(), [[3, 2]]);
  const restored = second.capture();
  assert.equal(restored.sheets[0].cells.A1.style.fillColor, '#FFEEAA');
  assert.equal(restored.sheets[1].cells.B1.cachedValue, 2);
});

test('the real CommandExecuted event carries calculation options and read-only permission blocks direct Facade writes', async t => {
  const current = runtime(workbookToNative(createWorkbook())); t.after(() => current.univer.dispose());
  const events = [], subscription = current.api.addEvent(current.api.Event.CommandExecuted, event => { if (event.id === 'sheet.mutation.set-range-values') events.push(event); });
  t.after(() => subscription.dispose());
  const sheet = current.workbook.getActiveSheet();
  sheet.getRange('A1:B1').setValues([[2, '=A1+1']]);
  await current.api.getFormula().onCalculationResultApplied(5000);
  assert.ok(events.some(event => isSpreadsheetContentMutation(event, current.workbook.getId())), 'the original input changes the draft');
  assert.ok(events.some(event => event.options?.applyFormulaCalculationResult && !isSpreadsheetContentMutation(event, current.workbook.getId())), 'formula application is not a user edit');
  current.workbook.setEditable(false);
  sheet.getRange('A1').setValues([[999]]);
  assert.deepEqual(sheet.getRange('A1:B1').getValues(), [[2, 3]]);
  current.workbook.setEditable(true);
  sheet.getRange('A1').setValues([[4]]); await current.api.getFormula().onCalculationResultApplied(5000);
  assert.deepEqual(sheet.getRange('A1:B1').getValues(), [[4, 5]]);
});
