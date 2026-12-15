import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkbook } from '../public/core/spreadsheet.js';
import { workbookToNative, nativeToWorkbook } from '../public/core/spreadsheet-adapter.js';
import { setSpreadsheetPreviewResults } from '../public/core/spreadsheet-formula.js';
import { calculateSpreadsheetPreview } from '../public/core/spreadsheet-formula-preview.js';
import { createPreviewFormulaRuntime } from '../scripts/univer-formula-runtime.js';
import { exportSpreadsheet, importSpreadsheet } from '../public/spreadsheet-io.js';
import { readZipEntries, zipText } from '../public/core/spreadsheet-archive.js';

test('exchange exports include real spill outputs and preserve styled spill cells without changing backups or original bytes', async () => {
  for (const styled of [false, true]) {
    const snapshot = workbookToNative(createWorkbook());
    snapshot.sheets.sheet1.cellData = { 0: { 0: { f: '=SEQUENCE(2,2)' } }, ...(styled ? { 1: { 1: { s: { bl: 1 } } } } : {}) };
    const workbook = nativeToWorkbook(snapshot, 'sheet1');
    workbook.sourceFile = { name: 'original.csv', encoding: 'base64', data: btoa('Original,bytes\n10,20') };
    const before = structuredClone(workbook);
    const results = await calculateSpreadsheetPreview(workbook, { createRuntime: createPreviewFormulaRuntime });
    setSpreadsheetPreviewResults(workbook, results);
    const csv = await exportSpreadsheet(workbook, { format: 'csv' });
    assert.equal(new TextDecoder().decode(csv.bytes), '1,2\r\n3,4');
    const xlsx = await exportSpreadsheet(workbook, { format: 'xlsx' });
    const reopened = (await importSpreadsheet(xlsx.bytes, { name: 'spill.xlsx' })).workbook.sheets[0];
    assert.equal(reopened.cells.A1.formula, '=SEQUENCE(2,2)');
    assert.equal(reopened.cells.A1.cachedValue, 1);
    for (const [address, expected] of [['B1', 2], ['A2', 3], ['B2', 4]]) assert.equal(reopened.cells[address]?.value, expected, address);
    if (styled) assert.equal(reopened.cells.B2.style.bold, true);
    const json = await exportSpreadsheet(workbook, { format: 'json' });
    assert.deepEqual(JSON.parse(new TextDecoder().decode(json.bytes)).workbook, before);
    const original = await exportSpreadsheet(workbook, { format: 'original' });
    assert.equal(new TextDecoder().decode(original.bytes), 'Original,bytes\n10,20');
    assert.deepEqual(workbook, before);
  }
});

test('an error in a spill child remains a visible CSV value and a typed XLSX error', async () => {
  const snapshot = workbookToNative(createWorkbook());
  snapshot.sheets.sheet1.cellData = { 0: { 0: { f: '=1/SEQUENCE(1,3,-1)' } } };
  const workbook = nativeToWorkbook(snapshot, 'sheet1');
  const results = await calculateSpreadsheetPreview(workbook, { createRuntime: createPreviewFormulaRuntime });
  setSpreadsheetPreviewResults(workbook, results);
  const csv = await exportSpreadsheet(workbook, { format: 'csv' });
  assert.equal(new TextDecoder().decode(csv.bytes), '-1,#DIV/0!,1');
  const xlsx = await exportSpreadsheet(workbook, { format: 'xlsx' });
  const xml = zipText(await readZipEntries(xlsx.bytes), 'xl/worksheets/sheet1.xml');
  assert.match(xml, /<c\b[^>]*\br="B1"[^>]*\bt="e"[^>]*><v>#DIV\/0!<\/v><\/c>/);
});
