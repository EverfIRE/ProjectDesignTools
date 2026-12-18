import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { applySmartDocumentOperations, normalizeSmartDocument } from '../public/core/smart-document.js';
import { projectSmartTable } from '../public/core/smart-document-query.js';
import { openPortableZip } from '../public/core/portable-archive.js';
import { exportSmartAttachments } from '../public/smart-document-attachment-export.js';
import { createSmartAttachmentSource } from '../public/smart-document-attachment-source.js';
import { importSpreadsheet, parseAttachmentWorkbook } from '../public/spreadsheet-io.js';
import { legacyWorkbookStream } from '../public/core/project-asset-xls.js';
import * as XLSX from '../public/vendor/spreadsheet/xlsx.mjs';

const localImage = { url: `local-asset:a_${'2'.repeat(32)}`, name: '产品照片.png', mime: 'image/png', size: 120 };
const sharedPdf = { url: `/api/projects/p_demo/assets/a_${'1'.repeat(32)}`, name: '规格说明.pdf', mime: 'application/pdf', size: 23 };
const external = { url: 'https://example.test/docs/brief', name: '云端说明' };
const xlsxMime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const xlsMime = 'application/vnd.ms-excel';
const xlsxFixture = new URL('./fixtures/spreadsheet/independent.xlsx', import.meta.url);
const table = () => ({ version: 1, activeTableId: 't', tables: [{
  id: 't', title: '产品', fields: [{ id: 'title', title: '名称', type: 'text' }, {
    id: 'files', title: '附件', type: 'attachment', attachmentSettings: { display: 'list', cameraOnly: true },
  }], records: [{ id: 'a', values: { title: '甲', files: [localImage, sharedPdf] } }, { id: 'b', values: { title: '乙' } }],
  views: [{ id: 'v', title: '表格', type: 'grid', options: {} }],
}] });

function legacyWorkbookBytes() {
  const source = XLSX.utils.book_new();
  const main = XLSX.utils.aoa_to_sheet([['中文', '金额'], ['笔记本', 12.5]]);
  // BIFF8 writes the encoded formula tokens. Store 77 as the cached value of =1.
  main.B2 = { t: 'n', v: 77, z: '0.00', bf: [3, 0, 0x1e, 1, 0] };
  XLSX.utils.book_append_sheet(source, main, '采购旧表');
  XLSX.utils.book_append_sheet(source, XLSX.utils.aoa_to_sheet([['旧版 Excel']]), '说明');
  XLSX.utils.book_append_sheet(source, XLSX.utils.aoa_to_sheet([['不显示']]), '隐藏');
  XLSX.utils.book_set_sheet_visibility(source, '隐藏', XLSX.utils.consts.SHEET_HIDDEN);
  return new Uint8Array(XLSX.write(source, { type: 'array', bookType: 'biff8' }));
}

test('legacy workbook preview preserves BIFF8 cached results and visible worksheets', async () => {
  const result = await parseAttachmentWorkbook(legacyWorkbookBytes(), { format: 'xls' });
  assert.equal(result.sourceFile, undefined);
  assert.deepEqual(result.sheets.map(sheet => sheet.name), ['采购旧表', '说明']);
  assert.equal(result.sheets[0].cells.A2.value, '笔记本');
  assert.deepEqual(result.sheets[0].cells.B2, { value: null, formula: '=1', cachedValue: 77, numberFormat: '0.00' });
});

function wideLegacyWorkbook(extraCells = {}) {
  const sheet = { ...XLSX.utils.aoa_to_sheet([['余额', 0]]), ...extraCells };
  sheet['!ref'] = 'A1:IV30';
  sheet['!merges'] = [XLSX.utils.decode_range('J2:K2')];
  sheet.IV30 = { t: 'z' };
  const book = XLSX.utils.book_new(sheet, '模板');
  return new Uint8Array(XLSX.write(book, { type: 'array', bookType: 'biff8' }));
}

test('legacy attachment preview trims oversized blank columns while preserving data and merged cells', async () => {
  const bytes = wideLegacyWorkbook();
  const { sheets: [sheet] } = await parseAttachmentWorkbook(bytes, { format: 'xls' });
  assert.equal(sheet.columnCount, 11);
  assert.deepEqual(sheet.cells, { A1: { value: '余额' }, B1: { value: 0 } });
  assert.deepEqual(sheet.merges, [{ startRow: 1, startColumn: 9, endRow: 1, endColumn: 10 }]);
  await assert.rejects(importSpreadsheet(bytes, { name: '模板.xls' }), /100 列/);
});

test('legacy attachment preview rejects values and formulas past the column limit', async () => {
  for (const cell of [{ t: 'n', v: 0 }, { t: 'n', bf: [3, 0, 0x1e, 1, 0] }]) {
    await assert.rejects(parseAttachmentWorkbook(wideLegacyWorkbook({ CW1: cell }), { format: 'xls' }), /100 列/);
  }
});

test('legacy workbook preview rejects ZIP, HTML and non-workbook compound files', async () => {
  const compound = XLSX.CFB.utils.cfb_new();
  XLSX.CFB.utils.cfb_add(compound, 'WordDocument', new Uint8Array([1, 2, 3]));
  for (const bytes of [await readFile(xlsxFixture), new TextEncoder().encode('<table><tr><td>伪造</td></tr></table>'),
    new Uint8Array(XLSX.CFB.write(compound, { type: 'array' }))]) {
    await assert.rejects(parseAttachmentWorkbook(bytes, { format: 'xls' }), /XLS/);
  }
  await assert.rejects(parseAttachmentWorkbook(legacyWorkbookBytes()), /XLSX/);
});

test('XLS attachment preview accepts 12 MB while workbook import and other formats retain 10 MiB', async () => {
  // BIFF workbooks permit zero padding after the last record.
  const source = new Uint8Array(12_000_001);
  source.set(legacyWorkbookStream(legacyWorkbookBytes()));
  const workbook = await parseAttachmentWorkbook(source.subarray(0, -1), { format:'xls' });
  assert.equal(workbook.sheets[0].cells.B2.cachedValue, 77);
  await assert.rejects(parseAttachmentWorkbook(source, { format:'xls' }), /12 MB/u);
  await assert.rejects(parseAttachmentWorkbook(source, { format:'xlsx' }), /12 MB/u);
  await assert.rejects(parseAttachmentWorkbook(source, { format:'xltx' }), /10 MiB/u);
  await assert.rejects(parseAttachmentWorkbook(source, { format:'csv' }), /10 MiB/u);
  await assert.rejects(importSpreadsheet(source, { name:'旧表.xls' }), /10 MiB/u);
});

test('CSV attachment preview uses literal text cells, preserving quotes, newlines and leading zeros', async () => {
  const text = '<材料>,编号,备注,表达式\r\n纸张,001,"上行, 带引号 ""完好""\r\n下行",=SUM(A2:B2)\r\n,,\r\n';
  for (const bytes of [Buffer.from('\uFEFF' + text), Buffer.from('\uFEFF' + text, 'utf16le'), Buffer.from('\uFEFF' + text, 'utf16le').swap16()]) {
    const { sheets: [sheet] } = await parseAttachmentWorkbook(bytes, { format: 'csv' });
    assert.deepEqual(sheet.cells, {
      A1: { value: '<材料>' }, B1: { value: '编号' }, C1: { value: '备注' }, D1: { value: '表达式' },
      A2: { value: '纸张' }, B2: { value: '001' }, C2: { value: '上行, 带引号 "完好"\r\n下行' }, D2: { value: '=SUM(A2:B2)' },
    });
  }
  const { sheets: [sheet] } = await parseAttachmentWorkbook(Buffer.from('sep=;\n编号;名称\n001;纸张'), { format: 'csv' });
  assert.deepEqual(sheet.cells, {
    A1: { value: '编号' }, B1: { value: '名称' }, A2: { value: '001' }, B2: { value: '纸张' },
  });
});

test('CSV attachment preview rejects broken quotation, nontext content and dimensions beyond the grid limits', async () => {
  const read = value => parseAttachmentWorkbook(typeof value === 'string' ? Buffer.from(value) : value, { format: 'csv' });
  await assert.rejects(read('名称,"未闭合'), /引号/u);
  await assert.rejects(read('名称,"完整"x'), /引号/u);
  await assert.rejects(read(await readFile(xlsxFixture)), /文本|编码/u);
  await assert.rejects(read(','.repeat(100)), /100 列/u);
  await assert.rejects(read('值\n'.repeat(5001)), /5000 行/u);
});

test('PDF.js requests the scoped inline preview for WPS readers without download permission', async t => {
  const session = { room: { projectId: 'p_demo', token: 'reader-token', access: { mode: 'wps', canDownload: false } } };
  const { documentPreview } = createSmartAttachmentSource(session, { projectId: 'p_demo', shared: true },
    () => assert.fail('reading a PDF never requires an edit'), () => {});
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'location');
  Object.defineProperty(globalThis, 'location', { configurable: true, value: new URL('https://project.example/') });
  t.after(() => { if (previous) Object.defineProperty(globalThis, 'location', previous); else delete globalThis.location; });
  assert.equal(documentPreview.canDownload(), false);
  assert.deepEqual(await documentPreview.pdfInput({ ...sharedPdf, url: sharedPdf.url + '?download=1#page=2' }), {
    url: 'https://project.example' + sharedPdf.url + '?preview=1',
    httpHeaders: { Authorization: 'Bearer reader-token' },
  });
  for (const url of [localImage.url, 'https://other.example/spec.pdf', sharedPdf.url.replace('p_demo', 'foreign')]) {
    await assert.rejects(documentPreview.pdfInput({ ...sharedPdf, url }), /不可用/);
  }
  session.blocked = true;
  await assert.rejects(documentPreview.pdfInput(sharedPdf), /授权已改变/);
});

test('shared legacy workbook preview reads only the scoped asset with the expected response type', async () => {
  const bytes = legacyWorkbookBytes();
  const session = { room: { projectId: 'p_demo', clientId: 'reader', token: 'session-token' } };
  const requests = [];
  let mime = xlsMime, redirected = false;
  const file = { url: sharedPdf.url + '?download=1#清单', name: '采购清单.XLS', mime: xlsMime, size: bytes.length };
  const { workbookPreview } = createSmartAttachmentSource(session, { projectId: 'p_demo', shared: true, clientId: 'reader' },
    () => assert.fail('preview requires only read permission'), () => {}, {
      fetchWorkbook: async (url, options) => {
        requests.push([url, options.headers.Authorization, options.redirect, options.credentials]);
        const response = new Response(bytes, { headers: { 'Content-Type': mime } });
        Object.defineProperty(response, 'redirected', { value: redirected });
        return response;
      },
    });
  assert.equal(workbookPreview.accepts(file), true);
  assert.equal((await workbookPreview.read(file)).sheets[0].cells.B2.cachedValue, 77);
  assert.deepEqual(requests, [[sharedPdf.url, 'Bearer session-token', 'error', 'omit']]);
  for (const url of [localImage.url, 'https://example.test/采购清单.xls', sharedPdf.url.replace('p_demo', 'foreign')]) {
    const unsupported = { ...file, url };
    assert.equal(workbookPreview.accepts(unsupported), false);
    await assert.rejects(workbookPreview.read(unsupported), /地址|预览/);
  }
  assert.equal(requests.length, 1);
  mime = xlsxMime;
  await assert.rejects(workbookPreview.read(file), /XLS 附件/);
  mime = xlsMime;
  redirected = true;
  await assert.rejects(workbookPreview.read(file), /XLS 附件/);
});

test('workbook attachment preview reads only scoped project bytes and preserves stored formula results', async () => {
  const bytes = await readFile(xlsxFixture);
  const session = { room: { projectId: 'p_demo', clientId: 'reader', token: 'session-token' } };
  const request = [];
  const file = { url: sharedPdf.url + '?v=1#清单', name: '采购清单.xlsx', mime: xlsxMime, size: bytes.length };
  const { workbookPreview } = createSmartAttachmentSource(session, { projectId: 'p_demo', shared: true, clientId: 'reader' },
    () => assert.fail('preview requires only read permission'), () => {}, {
      fetchWorkbook: async (url, options) => {
        request.push([url, options.headers.Authorization, options.redirect, options.credentials]);
        return new Response(bytes, { headers: { 'Content-Type': xlsxMime } });
      },
    });
  assert.equal(workbookPreview.accepts(file), true);
  const result = await workbookPreview.read(file);
  assert.deepEqual(request, [[sharedPdf.url, 'Bearer session-token', 'error', 'omit']]);
  assert.equal(result.sourceFile, undefined);
  assert.equal(result.sheets[0].cells.A2.value, '纸张');
  assert.equal(result.sheets[0].cells.E5.cachedValue, 77);
  assert.equal(result.sheets[1].cells.B1.cachedValue, 0);
  for (const url of [localImage.url, 'https://example.test/采购清单.xlsx', sharedPdf.url.replace('p_demo', 'foreign'),
    sharedPdf.url.replace('p_demo', 'p%5fdemo')]) {
    const unsupported = { ...file, url };
    assert.equal(workbookPreview.accepts(unsupported), false);
    await assert.rejects(workbookPreview.read(unsupported), /地址|预览/);
  }
  assert.equal(request.length, 1);
  await assert.rejects(workbookPreview.read({ ...file, size: 12_000_001 }), /12 MB/);
  assert.equal(request.length, 1);
});

test('local workbook preview reads repository blobs and rejects a changed local attachment', async () => {
  const inputs = [
    { bytes: await readFile(xlsxFixture), name: '采购清单.xlsx', mime: xlsxMime, address: 'A2', value: '中文 WPS / Excel' },
    { bytes: legacyWorkbookBytes(), name: '采购清单.xls', mime: xlsMime, address: 'A1', value: '旧版 Excel' },
  ];
  for (const input of inputs) {
    const blob = new Blob([input.bytes], { type: input.mime });
    const file = { url: localImage.url, name: input.name, mime: input.mime };
    let resolveCalls = 0, replace = false;
    const session = { activeLocalProjectId: 'local-project', putLocalAsset() { assert.fail('preview never writes'); },
      requireLocalRepository: () => ({ readAssetBlob(project, url) {
        assert.equal(project, 'local-project');
        assert.equal(url, file.url);
        resolveCalls++;
        return { blob, sha256: (replace && resolveCalls > 1 ? '2' : '1').repeat(64) };
      } }),
    };
    const { workbookPreview } = createSmartAttachmentSource(session, { projectId: 'p_demo', localId: 'local-project' }, () => {}, () => {}, {
      fetchWorkbook() { assert.fail('local attachments read directly from IndexedDB'); },
    });
    assert.equal(workbookPreview.accepts(file), true);
    assert.equal((await workbookPreview.read(file)).sheets[1].cells[input.address].value, input.value);
    resolveCalls = 0;
    replace = true;
    await assert.rejects(workbookPreview.read(file), /附件.*改变/);
  }
});

test('workbook preview discards corrupted, oversized and cancelled attachment responses', async () => {
  const session = { room: { projectId: 'p_demo', token: 'session-token' } };
  const file = { url: sharedPdf.url, name: '清单.xlsx', mime: xlsxMime };
  const headers = { 'Content-Type': xlsxMime };
  let reply, cancelled = 0;
  const { workbookPreview } = createSmartAttachmentSource(session, { projectId: 'p_demo', shared: true }, () => {}, () => {}, {
    fetchWorkbook: async () => reply,
  });
  reply = new Response(new Uint8Array([80, 75, 3, 4]), { headers });
  await assert.rejects(workbookPreview.read(file), /ZIP/);
  reply = new Response(new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array(12_000_001)); },
    cancel() { cancelled++; },
  }), { headers });
  await assert.rejects(workbookPreview.read(file), /12 MB/);
  assert.equal(cancelled, 1);

  const controller = new AbortController();
  let waitForRead;
  const reading = new Promise(resolve => { waitForRead = resolve; });
  reply = new Response(new ReadableStream({
    start(stream) { stream.enqueue(new Uint8Array([80, 75, 3, 4])); },
    pull() { waitForRead(); },
    cancel() { cancelled++; },
  }), { headers });
  const pending = workbookPreview.read(file, { signal: controller.signal });
  await reading;
  controller.abort(new Error('关闭预览'));
  await assert.rejects(pending, /关闭预览/);
  assert.equal(cancelled, 2);
});

test('attachment values preserve order, file metadata and display settings across scoped edits and JSON reopen', () => {
  const snapshot = table();
  const oldImage = { ...localImage, size:50_000_001 };
  const oldPdf = { ...sharedPdf, size:100_000_001 };
  const oldWorkbook = { ...localImage, name:'旧工作簿.xlsx', mime:xlsxMime, size:12_000_001 };
  snapshot.tables[0].records[0].values.files = [oldImage, oldPdf];
  snapshot.tables[0].records[1].values.files = [oldWorkbook];
  const base = normalizeSmartDocument(snapshot);
  const next = applySmartDocumentOperations(base, [{ type: 'record:update', tableId: 't', recordId: 'a', values: { files: [external, localImage] } }]);
  const reopened = normalizeSmartDocument(JSON.parse(JSON.stringify(next)));
  assert.deepEqual(reopened.tables[0].records[0].values.files, [external, localImage]);
  assert.deepEqual(reopened.tables[0].fields[1].attachmentSettings, { display: 'list', cameraOnly: true });
  assert.deepEqual(projectSmartTable(reopened, { search: '云端说明' }).records.map(record => record.id), ['a']);
  assert.deepEqual(base.tables[0].records[0].values.files, [oldImage, oldPdf]);
  assert.deepEqual(reopened.tables[0].records[1].values.files, [oldWorkbook]);
});

test('malformed attachments fail before state changes, and an explicitly empty list clears the cell', () => {
  const doc = table();
  const invalid = [
    [{ ...external, url: 'javascript:alert(1)' }], [external, external],
    [{ ...external, name: '../notes' }], [{ ...sharedPdf, size: 0 }],
    [{ ...localImage, mime: 'text/html' }], [{ ...external, ref: 'extra' }],
  ];
  for (const files of invalid) {
    assert.throws(() => applySmartDocumentOperations(doc, [{ type: 'record:update', tableId: 't', recordId: 'a', values: { files } }]), /附件|地址|文件/);
  }
  assert.deepEqual(doc.tables[0].records[0].values.files, [localImage, sharedPdf]);
  const next = applySmartDocumentOperations(doc, [{ type: 'record:update', tableId: 't', recordId: 'a', values: { files: [] } }]);
  assert.equal(next.tables[0].records[0].values.files, null);
});

test('WPS attachment locators survive snapshot round trips and cannot store download or authorization data', () => {
  const legacyLink = { name: '旧链接', url: 'https://365.kdocs.cn/l/legacy' };
  const wps = { name: '云文档', url: 'https://365.kdocs.cn/l/testReference', wpsSource: { driveId: 'drive_1', fileId: 'file_1' } };
  const update = files => applySmartDocumentOperations(normalizeSmartDocument(table()), [
    { type: 'record:update', tableId: 't', recordId: 'a', values: { files } },
  ]);
  const snapshot = update([legacyLink, wps]);
  assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(snapshot))).tables[0].records[0].values.files, [legacyLink, wps]);
  for (const patch of [
    { url: wps.url + '?token=secret' }, { url: 'https://attacker.test/l/testReference' }, { url: sharedPdf.url },
    { wpsSource: { driveId: '0', fileId: 'file_1' } }, { wpsSource: { ...wps.wpsSource, token: 'secret' } },
    { downloadUrl: 'https://storage.wps.cn/object?token=secret' },
  ]) assert.throws(() => update([{ ...wps, ...patch }]), /WPS|附件/);
});

const watermarkLogo = { url: `local-asset:a_${'4'.repeat(32)}`, name: '标志.png', mime: 'image/png', size: 30 };
const watermarkConfig = { preset: 'inspection', title: '现场巡检', fields: [{ type: 'time' }, { type: 'field', fieldId: 'title' }, { type: 'uploader' }], background: '#123ABC', opacity: 58, fontSize: 'large', logo: watermarkLogo };
const watermarkReceipt = { title: '现场巡检', rows: [{ label: '时间', value: '2026/11/23 10:14:02' }, { label: '名称', value: '原始名称' }], background: '#123ABC', opacity: 58, fontSize: 'large', logo: watermarkLogo };

test('attachment watermark settings and frozen receipts round trip independently of row and field edits', () => {
  const doc = table();
  doc.tables[0].fields[1].attachmentSettings.watermark = structuredClone(watermarkConfig);
  doc.tables[0].records[0].values.files[0] = { ...localImage, watermark: structuredClone(watermarkReceipt) };
  const original = normalizeSmartDocument(doc);
  const edited = applySmartDocumentOperations(original, [
    { type: 'record:update', tableId: 't', recordId: 'a', values: { title: '修改后的名称' } },
    { type: 'field:update', tableId: 't', fieldId: 'title', patch: { title: '更新的字段名' } },
    { type: 'field:duplicate', tableId: 't', fieldId: 'files' },
    { type: 'table:duplicate', tableId: 't' },
  ]);
  const reloaded = normalizeSmartDocument(JSON.parse(JSON.stringify(edited)));
  for (const source of reloaded.tables) {
    assert.deepEqual(source.fields.find(field => field.id === 'files').attachmentSettings.watermark, watermarkConfig);
    const copy = source.fields.find(field => field.id !== 'files' && field.type === 'attachment');
    assert.deepEqual(copy.attachmentSettings.watermark, watermarkConfig);
    assert.equal(source.records[0].values[copy.id], null);
    assert.deepEqual(source.records[0].values.files[0].watermark, watermarkReceipt);
  }
  const cleared = applySmartDocumentOperations(original, [
    { type: 'field:update', tableId: 't', fieldId: 'files', patch: { attachmentSettings: { display: 'list', cameraOnly: true } } },
    { type: 'field:remove', tableId: 't', fieldId: 'title' },
  ]);
  assert.deepEqual(cleared.tables[0].records[0].values.files[0].watermark, watermarkReceipt);
});

test('watermark settings reject malformed choices or references and keep attachments portable', () => {
  const original = table();
  const set = watermark => normalizeSmartDocument({ ...original, tables: original.tables.map(source => ({
    ...source, fields: source.fields.map(field => field.id === 'files' ? { ...field, attachmentSettings: { ...field.attachmentSettings, watermark } } : field),
  })) });
  for (const fields of [[{ type: 'field', fieldId: 'files' }], [{ type: 'field', fieldId: 'missing' }], [{ type: 'time' }, { type: 'time' }]]) {
    assert.throws(() => set({ ...watermarkConfig, fields }), /水印.*(引用|重复)/);
  }
  for (const patch of [
    { background: 'url(https://example.invalid/seed)' }, { opacity: 101 }, { preset: 'unknown' }, { fontSize: 'huge' },
    { logo: { ...watermarkLogo, url: 'https://example.invalid/seed.png' } }, { logo: sharedPdf },
  ]) assert.throws(() => set({ ...watermarkConfig, ...patch }), /水印/);
  const configured = set(watermarkConfig);
  assert.throws(() => applySmartDocumentOperations(configured, [{ type: 'field:remove', tableId: 't', fieldId: 'title' }]), /水印.*引用/);
  const update = file => applySmartDocumentOperations(configured, [{ type: 'record:update', tableId: 't', recordId: 'a', values: { files: [file] } }]);
  for (const file of [
    { ...sharedPdf, watermark: watermarkReceipt }, { ...external, name: '云端.png', watermark: watermarkReceipt },
    { ...localImage, watermark: { ...watermarkReceipt, rows: [{ label: '名称', value: '长'.repeat(1025) }] } },
  ]) assert.throws(() => update(file), /水印/);
  assert.deepEqual(configured.tables[0].records[0].values.files, [localImage, sharedPdf]);
});

test('lookup preserves distinct typed attachments from the same source instead of deduplicating to a single file', () => {
  const doc = table(), source = doc.tables[0];
  source.fields.push({ id: 'related', title: '相关', type: 'recordLink' }, { id: 'lookedUp', title: '附件引用', type: 'lookup',
    lookupSettings: { source: 'relation', linkFieldId: 'related', targetFieldId: 'files', aggregation: 'Unique' } });
  source.records[1].values.related = ['a'];
  const view = projectSmartTable(doc);
  assert.deepEqual(view.records.find(record => record.id === 'b').values.lookedUp, [localImage, sharedPdf]);
});

test('current-view attachment exports can use the record title with or without the original name', async () => {
  const bytes = new Blob(['project image']);
  const session = { putLocalAsset() {}, requireLocalRepository: () => ({ exportBundle: async () => ({
    assets: [{ id: localImage.url.split(':')[1], blob: bytes }],
  }) }) };
  const source = createSmartAttachmentSource(session, { projectId: 'p_demo', localId: 'p_demo' }, () => {}, () => {});
  const attachments = [{ ...localImage, recordTitle: '000006' }];
  for (const [naming, expected] of [
    ['record-and-name', 'attachments/000006_产品照片.png'],
    ['record-only', 'attachments/000006.png'],
  ]) {
    const zip = await openPortableZip(await source.exportFiles(attachments, () => {}, undefined, { naming }));
    assert.deepEqual([...zip.entries.keys()], [expected]);
    assert.equal(await (await zip.read(expected)).text(), 'project image');
  }
});

test('named attachment exports preserve record occurrences and allocate case-insensitive filenames in order', async () => {
  const files = [
    { ...sharedPdf, recordId: 'r1', recordTitle: 'A' }, { ...sharedPdf, recordId: 'r2', recordTitle: 'B' },
    { ...sharedPdf, recordId: 'r3', recordTitle: 'a' }, { ...sharedPdf, recordId: 'r4', recordTitle: 'A' },
    { ...sharedPdf, recordId: 'r1', recordTitle: 'A' },
  ];
  let reads = 0;
  const progress = [];
  const zip = await openPortableZip(await exportSmartAttachments(files, {
    naming: 'record-only', read: async () => { reads++; return new Blob(['pdf']); },
    check() {}, onProgress: (...step) => progress.push(step),
  }));
  assert.deepEqual([...zip.entries.keys()], ['attachments/A.pdf', 'attachments/B.pdf', 'attachments/a (2).pdf', 'attachments/A (3).pdf']);
  assert.equal(reads, 1, 'the same asset needs only one authorized read');
  assert.deepEqual(progress, [[1, 4], [2, 4], [3, 4], [4, 4]]);
});

test('record-based archive names are safe to extract and retain the original extension', async () => {
  const titles = ['../A:B?\u0000', 'NUL', '...', '说明📎'.repeat(100), '说明📎'.repeat(100)];
  const files = titles.map(recordTitle => ({ ...sharedPdf, recordTitle }));
  files.push({ ...sharedPdf, name: '.pdf', recordTitle: '隐藏文件' });
  const zip = await openPortableZip(await exportSmartAttachments(files, {
    naming: 'record-only', read: async () => new Blob(['pdf']), check() {},
  }));
  const names = [...zip.entries.keys()].map(path => path.slice('attachments/'.length));
  assert.deepEqual(names.slice(0, 3), ['_A_B__.pdf', '_NUL.pdf', '规格说明.pdf']);
  assert.match(names[3], /\.pdf$/u);
  assert.match(names[4], / \(2\)\.pdf$/u);
  assert.equal(names[5], '隐藏文件.pdf');
  assert.ok(names.every(name => Buffer.byteLength(name, 'utf8') <= 255 && !name.includes('\ufffd')));
});

test('combined ZIPs can preserve original attachment names with deterministic collision suffixes', async () => {
  const files = [
    { ...sharedPdf, name: '凭证.PDF', recordId: 'r1', recordTitle: '甲' },
    { ...sharedPdf, name: '凭证.PDF', recordId: 'r2', recordTitle: '乙' },
    { ...sharedPdf, name: '凭证.PDF', recordId: 'r1', recordTitle: '甲' },
    { ...localImage, name: 'NUL.png', recordId: 'r1', recordTitle: '甲' },
  ];
  const reads = [];
  const zip = await openPortableZip(await exportSmartAttachments(files, {
    naming: 'original-name', workbook: new Blob(['xlsx']), check() {},
    read: async file => { reads.push(file.url); return new Blob([file.url]); },
  }));
  const names = ['表格.xlsx', 'attachments/凭证.PDF', 'attachments/凭证 (2).PDF', 'attachments/_NUL.png'];
  assert.deepEqual([...zip.entries.keys()], names);
  assert.deepEqual(reads, [sharedPdf.url, localImage.url]);
  assert.deepEqual(await Promise.all(names.map(async name => (await zip.read(name)).text())), [
    'xlsx', sharedPdf.url, sharedPdf.url, localImage.url,
  ]);
});

test('attachment export still records cloud links without loading them and preserves the legacy output by default', async () => {
  const files = [{ ...sharedPdf, recordTitle: 'A' }, { ...sharedPdf, recordTitle: 'B' }, external, external];
  const read = async file => { assert.equal(file.url, sharedPdf.url); return new Blob(['pdf']); };
  for (const [naming, expected] of [
    [undefined, ['attachments/0001-规格说明.pdf']],
    ['record-only', ['attachments/A.pdf', 'attachments/B.pdf']],
  ]) {
    const zip = await openPortableZip(await exportSmartAttachments(files, { naming, read, check() {}, onProgress() {} }));
    assert.deepEqual([...zip.entries.keys()], [...expected, '云文档链接.json']);
    assert.deepEqual(JSON.parse(await (await zip.read('云文档链接.json')).text()), [external]);
  }
});
