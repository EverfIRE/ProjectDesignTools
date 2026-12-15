import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createWorkbook, normalizeWorkbook } from '../public/core/spreadsheet.js';
import { workbookToNative, nativeToWorkbook } from '../public/core/spreadsheet-adapter.js';
import { importSpreadsheet, exportSpreadsheet } from '../public/spreadsheet-io.js';
import { readZipEntries, writeZipEntries } from '../public/core/spreadsheet-archive.js';
import { parseStandaloneResourceFile } from '../public/resource-import.js';

const encode = value => new TextEncoder().encode(JSON.stringify(value));
const fixture = new Uint8Array(await readFile(new URL('./fixtures/spreadsheet/independent.xlsx', import.meta.url)));
function advanced() {
  const snapshot = workbookToNative(createWorkbook());
  snapshot.sheets.sheet1.cellData = { 0: { 0: { v: '完整数据', s: { ff: '宋体', fs: 18, bd: { b: { s: 1, cl: { rgb: '#112233' } } } } } } };
  snapshot.sheets.sheet1.freeze = { startRow: 1, startColumn: -1, xSplit: 0, ySplit: 1 };
  snapshot.resources = [{ name: 'UNKNOWN_PLUGIN', data: '{"opaque":"保留原文"}' }];
  return nativeToWorkbook(snapshot, 'sheet1');
}

test('complete workbook JSON exports and imports native styles, plugin data and embedded original bytes', async () => {
  const model = advanced();
  model.sourceFile = { name: '原文件.csv', encoding: 'base64', data: btoa('A,B\n1,2') };
  const original = normalizeWorkbook(model), output = await exportSpreadsheet(original, { format: 'json' });
  assert.equal(output.extension, 'wenshu-sheet.json');
  assert.match(output.mime, /application\/json/);
  const envelope = JSON.parse(new TextDecoder().decode(output.bytes));
  assert.equal(envelope.format, 'wenshu-workbook');
  assert.equal(envelope.version, 1);
  const restored = await importSpreadsheet(output.bytes, { name: '备份.wenshu-sheet.json' });
  assert.deepEqual(restored.workbook, original);
  assert.deepEqual(restored.warnings, []);
});

test('workbook JSON rejects project data, unsupported versions and native/projection mismatches', async () => {
  for (const envelope of [
    { format: 'linkweave-project', project: {} },
    { format: 'wenshu-workbook', version: 2, workbook: createWorkbook() },
    { format: 'wenshu-workbook', version: 1 },
  ]) await assert.rejects(importSpreadsheet(encode(envelope), { name: 'invalid.json' }), /工作簿|版本|格式/);
  const workbook = advanced(); workbook.sheets[0].cells.A1.value = '被篡改';
  await assert.rejects(importSpreadsheet(encode({ format: 'wenshu-workbook', version: 1, workbook }), { name: 'invalid.json' }), /不一致/);
});

test('the resource import entry accepts the same complete workbook backup without changing native data', async () => {
  const workbook = advanced(), output = await exportSpreadsheet(workbook, { format: 'json' });
  const resource = parseStandaloneResourceFile('项目计划.wenshu-sheet.json', new TextDecoder().decode(output.bytes));
  assert.equal(resource?.type, 'spreadsheet');
  assert.equal(resource.name, '项目计划');
  assert.deepEqual(resource.workbook, workbook);
  assert.throws(() => parseStandaloneResourceFile('damaged.json', JSON.stringify({ format: 'wenshu-workbook', version: 1 })), /工作簿/);
});

test('external spreadsheet import retains the original file independently from edited cell data', async () => {
  const result = await importSpreadsheet(fixture, { name: '采购原始.xlsx' });
  assert.equal(result.workbook.sourceFile.name, '采购原始.xlsx');
  result.workbook.sheets[0].cells.A2.value = '后来编辑';
  const download = await exportSpreadsheet(result.workbook, { format: 'original' });
  assert.deepEqual(download.bytes, fixture);
  assert.equal(download.filename, '采购原始.xlsx');
  assert.match(download.warnings.join('\n'), /不包含|未包含/);
  await assert.rejects(exportSpreadsheet(createWorkbook(), { format: 'original' }), /原文件/);
});

test('a valid import exceeding the embedded-original budget retains its readable workbook with an explicit notice', async () => {
  const entries = await readZipEntries(fixture);
  entries.set('docProps/unused.bin', new Uint8Array(1_200_000));
  const result = await importSpreadsheet(writeZipEntries(entries), { name: 'large-original.xlsx' });
  assert.equal(result.workbook.sheets[0].cells.A2.value, '纸张');
  assert.equal(result.workbook.sourceFile, undefined);
  assert.match(result.warnings.join('\n'), /原文件.*1\.5 MiB|1\.5 MiB.*原文件/);
});

test('exchange formats explicitly disclose the advanced-data boundary and retain cell content', async () => {
  const model = advanced(), before = structuredClone(model);
  for (const format of ['xlsx', 'csv']) {
    const output = await exportSpreadsheet(model, { format });
    assert.match(output.warnings.join('\n'), /高级|原生/);
    assert.match(output.warnings.join('\n'), /完整工作簿/);
    assert.ok(output.bytes.length > 0);
  }
  assert.deepEqual(model, before);
});
