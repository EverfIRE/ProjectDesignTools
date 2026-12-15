import test from 'node:test';
import assert from 'node:assert/strict';
import { renderSpreadsheetEditor } from '../public/spreadsheet-editor.js';
import { renderSpreadsheetReaderNavigation } from '../public/spreadsheet-data-view.js';
import { createWorkbook } from '../public/core/spreadsheet.js';
import { createSmartTable } from '../public/core/smart-table.js';
import { upsertSpreadsheetView } from '../public/core/spreadsheet-views.js';
import { convertWorkbookToSmartDocument } from '../public/core/smart-document.js';
import { importSpreadsheet } from '../public/spreadsheet-io.js';
import { utils, write } from '../public/vendor/spreadsheet/xlsx.mjs';

test('ordinary workbook offers an independent conversion instead of creating a smart table on its page', () => {
  const html = renderSpreadsheetEditor();
  assert.match(html, /data-ws-action="convert-smart"/);
  assert.doesNotMatch(html, /data-workspace-create="smart"|视图与智能表格/);
});

test('ordinary preview navigation excludes legacy intelligent views while preserving the source configuration', () => {
  let book = createWorkbook();
  book.sheets[0].cells = { A1: { value: '任务' }, A2: { value: '检查数据' } };
  book = createSmartTable(book, { id: 'old_tasks', title: '旧智能表', source: { sheetId: 'sheet1', range: 'A1:A2' } });
  book = upsertSpreadsheetView(book, { id: 'old_grid', title: '旧智能表', type: 'grid', source: { sheetId: 'sheet1', range: 'A1:A2' }, options: { smartTableId: 'old_tasks' } });
  book = upsertSpreadsheetView(book, { id: 'ordinary_range', title: '数据范围', type: 'table', source: { sheetId: 'sheet1', range: 'A1:A2' }, options: {} });
  const before = structuredClone(book), html = renderSpreadsheetReaderNavigation(book);
  assert.match(html, /ordinary_range/);
  assert.doesNotMatch(html, /old_grid/);
  assert.deepEqual(book, before);
});

async function importCoordinateWorkbook(coordinates) {
  const file = utils.book_new();
  const rows = [['点位', '坐标'], ...coordinates.map((value, index) => [`点位 ${index + 1}`, value])];
  utils.book_append_sheet(file, utils.aoa_to_sheet(rows), '测量数据');
  const bytes = new Uint8Array(write(file, { type: 'array', bookType: 'xlsx' }));
  const { workbook } = await importSpreadsheet(bytes, { name: '坐标.xlsx' });
  return workbook;
}

test('ordinary coordinate text stays intact in the independent workbook copy', async () => {
  const coordinates = ['31.2304, 121.4737', '-33.87，151.21', null];
  const workbook = await importCoordinateWorkbook(coordinates);
  const before = structuredClone(workbook);
  const { document } = convertWorkbookToSmartDocument(workbook);
  const [table] = document.tables;
  assert.deepEqual(table.fields.map(field => field.type), ['text', 'text']);
  assert.deepEqual(table.records.map(record => record.values[table.fields[1].id]), coordinates);
  assert.deepEqual(workbook, before);
});
