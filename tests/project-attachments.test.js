import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp } from '../server/app.js';
import { referencedAssetIds } from '../server/page-renderer.js';
import { createPortableZip, openPortableZip } from '../public/core/portable-archive.js';
import { writeZipEntries } from '../public/core/spreadsheet-archive.js';
import { prepareLocalBackup, readProjectBackup } from '../public/project-transfer.js';
import { validateProject } from '../public/core/operations.js';
import { smartDocumentAttachmentItems, smartTableMediaReferences } from '../public/core/smart-document-media.js';
import { normalizeSmartAttachments } from '../public/core/smart-document-attachment.js';
import { exportSmartAttachments } from '../public/smart-document-attachment-export.js';
import { PROJECT_ASSET_ACCEPT, projectAssetDownloadName, projectAssetMime, verifyProjectAssetBlob, projectAssetDownloadUrl } from '../public/core/project-asset-types.js';
import { CFB, utils as sheets, write as writeWorkbook } from '../public/vendor/spreadsheet/xlsx.mjs';
import { makeLegacyPptFixture } from './helpers/legacy-ppt-fixture.js';
import { makeLegacyDocPreviewFixture } from './helpers/legacy-doc-fixture.js';
import { makeBmpFixture } from './helpers/bmp-fixture.js';
import { makeDxfBlockFixture, makeDxfFixture } from './helpers/dxf-fixture.js';
import { makeOfdFixture } from './helpers/ofd-fixture.js';
import { readDxf } from '../public/core/project-asset-dxf.js';
import { listProjectZipDirectory, readProjectKeynotePreview, readProjectPresentationParts } from '../public/core/project-asset-validation.js';
import { renderFixture } from './helpers/render-fixture.js';

const pdf = Buffer.from('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR1sAAAAASUVORK5CYII=', 'base64');
const types = {
  docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'word/document.xml'],
  xlsx: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'xl/workbook.xml'],
  pptx: ['application/vnd.openxmlformats-officedocument.presentationml.presentation', 'ppt/presentation.xml'],
};
const xml = '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">';
const xlsMime = 'application/vnd.ms-excel';

test('ZIP attachment directory reads metadata without requesting entry contents', async () => {
  const data = Buffer.from(writeZipEntries(new Map([
    ['资料/', Buffer.alloc(0)], ['资料/附件.bin', Buffer.alloc(350 * 1024, 23)],
  ])));
  const footer = data.length - 22;
  const start = data.readUInt32LE(footer + 16);
  const requests = [];
  const read = async (offset, size) => {
    requests.push([offset, size]);
    return data.subarray(offset, offset + size);
  };
  assert.deepEqual(await listProjectZipDirectory(data.length, read), [
    { name: '资料/', folder: true, size: 0 }, { name: '资料/附件.bin', folder: false, size: 350 * 1024 },
  ]);
  assert.deepEqual(requests, [[0, 22], [footer, 22], [start, footer - start]]);

  const comment = Buffer.from('归档备注');
  const commented = Buffer.concat([data, comment]);
  commented.writeUInt16LE(comment.length, footer + 20);
  assert.deepEqual((await listProjectZipDirectory(commented.length, async (offset, size) => commented.subarray(offset, offset + size)))
    .map(entry => entry.name), ['资料/', '资料/附件.bin']);

  const empty = writeZipEntries(new Map());
  assert.deepEqual(await listProjectZipDirectory(empty.length, async (offset, size) => empty.subarray(offset, offset + size)), []);
  data.writeUInt32LE(0, start);
  await assert.rejects(listProjectZipDirectory(data.length, read), /无法读取此 ZIP 的目录/);
});
const pptMime = 'application/vnd.ms-powerpoint';
const ppsxMime = 'application/vnd.openxmlformats-officedocument.presentationml.slideshow';
const potxMime = 'application/vnd.openxmlformats-officedocument.presentationml.template';
const dotxMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.template';
const xltxMime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.template';
const docMime = 'application/msword';
const keynoteMime = 'application/vnd.apple.keynote';
const dxfMime = 'application/dxf';

test('OFD attachments require a local document and its declared pages', async () => {
  const mime = 'application/ofd';
  for (const declared of ['', 'application/octet-stream', 'application/zip', mime]) {
    assert.equal(projectAssetMime('合成公文.OFD', declared), mime);
  }
  assert.equal(projectAssetMime('合成公文.ofd', 'application/pdf'), '');
  assert.equal(projectAssetDownloadName('合成公文.OFD', mime), '合成公文.OFD');
  assert.equal(await verifyProjectAssetBlob(new Blob([makeOfdFixture()]), mime), true);
  for (const invalid of [makeOfdFixture({ missingPage:true }), makeOfdFixture({ externalDocument:true }),
    writeZipEntries(new Map([['OFD.xml', new TextEncoder().encode('<OFD/>')]]))]) {
    assert.equal(await verifyProjectAssetBlob(new Blob([invalid]), mime), false);
  }
});

test('RTF attachment validation checks the complete group structure and reads visible multilingual content', async () => {
  const mime = 'application/rtf';
  const rtf = Buffer.from(String.raw`{\rtf1\ansi\ansicpg1252\deff0{\fonttbl{\f0\fcharset0 Latin;}{\f1\fcharset134 Chinese;}}`
    + String.raw`\qc{\b Résumé}\par\pard\f1 \'d6\'d0\'ce\'c4\f0 \u27979?{\uc0\u35797}\par`
    + String.raw`{\v hidden}{\object{\*\objdata hidden}}{\field{\*\fldinst HYPERLINK "https://preview.invalid/"}{\fldrslt {\i Visible}}}\page Second page}`, 'latin1');
  assert.equal(projectAssetMime('说明.RTF', 'text/rtf'), mime);
  assert.equal(projectAssetMime('说明.RTF', 'application/octet-stream'), mime);
  assert.equal(projectAssetMime('旧说明.rtf', 'text/plain'), 'text/plain');
  assert.deepEqual(normalizeSmartAttachments([{ name:'旧说明.rtf', mime:'text/plain', size:10,
    url:'/api/projects/Test/assets/a_' + 'f'.repeat(32) }]).map(file => file.mime), ['text/plain']);
  assert.equal(projectAssetDownloadName('说明.RTF', mime), '说明.RTF');
  assert.ok(PROJECT_ASSET_ACCEPT.split(',').includes('.rtf'));
  assert.equal(await verifyProjectAssetBlob(new Blob([rtf]), mime), true);
  for (const bad of [
    Buffer.from('plain text'), rtf.subarray(0, -1), Buffer.concat([rtf, Buffer.from('extra')]),
    Buffer.from(String.raw`{\rtf1 \'xz}`), Buffer.from(String.raw`{\rtf1{\pict\bin15 xx}}`),
  ]) assert.equal(await verifyProjectAssetBlob(new Blob([bad]), mime), false);
  const { readRtfAttachment } = await import('../public/core/project-asset-rtf.js');
  const preview = readRtfAttachment(rtf);
  assert.deepEqual(preview.pages.map(page => page.map(p => p.runs.map(run => run.text).join(''))),
    [['Résumé', '中文测试', 'Visible'], ['Second page']]);
  assert.equal(preview.pages[0][0].align, 'center');
  assert.notEqual(preview.pages[0][0].runs[0].style, 0);
  assert.equal(preview.omitted, true);
  const emoji = Buffer.from(String.raw`{\rtf1\ansi\uc2\u-10179??\u-8576?? {\deleted\v0 hidden}literal \{left\}\tab end}`, 'ascii');
  assert.equal(readRtfAttachment(emoji).pages[0][0].runs[0].text, '🚀 literal {left}\tend');
  const hiddenStyle = Buffer.from(String.raw`{\rtf1{\stylesheet{\*\cs1\additive\v Private;}}\cs1 Restricted text}`, 'ascii');
  assert.equal(await verifyProjectAssetBlob(new Blob([hiddenStyle]), mime), true);
  assert.throws(() => readRtfAttachment(hiddenStyle), /超出预览范围/u);
});

test('PPTX range preview verifies selected parts, including non-ASCII names, before rendering', async () => {
  const part = 'ppt/slides/report.xml';
  const image = 'ppt/media/图片.png';
  const irrelevant = 'ppt/media/movie.mp4';
  const data = Buffer.from(writeZipEntries(new Map([
    [part, Buffer.from('<slide/>')], [image, png], [irrelevant, Buffer.alloc(128 * 1024, 17)],
  ])));
  const requests = [];
  const read = async (offset, length) => {
    requests.push([offset, length]);
    return data.subarray(offset, offset + length);
  };
  const parts = await readProjectPresentationParts(data.length, read);
  assert.deepEqual([...parts.keys()].sort(), [image, part]);
  assert.deepEqual(Buffer.from(parts.get(image)), png);
  assert.ok(requests.reduce((total, [, length]) => total + length, 0) < 2048);
  assert.equal(requests.length, 4, 'adjacent presentation parts share one bounded read after the three directory reads');
  const bodyOffset = 30 + Buffer.byteLength(part);
  data[bodyOffset] ^= 1;
  await assert.rejects(readProjectPresentationParts(data.length, read), /部件校验失败/u);
  data[bodyOffset] ^= 1;
  data[30] ^= 1;
  await assert.rejects(readProjectPresentationParts(data.length, read), /部件无效/u);
  await assert.rejects(readProjectPresentationParts(200_000_001, () => assert.fail('must reject oversized files before reading')), /200 MB/u);
});

test('DXF previews block-only drawings with nested base points, rotated arrays and hidden layers', async () => {
  const source = makeDxfBlockFixture();
  assert.equal(await verifyProjectAssetBlob(new Blob([source]), dxfMime), true);
  const drawing = readDxf(source);
  assert.deepEqual(drawing.shapes.map(shape => shape.kind), Array.from({ length: 4 }, () => ['line', 'circle']).flat());
  assert.deepEqual(drawing.bounds.map(Math.round), [71, 202, 94, 216]);
  assert.equal(drawing.skipped, 0);
});

test('binary DXF validates R12 and R2018 drawings and preserves the same geometry and Chinese labels', async () => {
  const drawings = [];
  // These fixtures were independently written and read back with ezdxf.
  for (const name of ['r12-binary.dxf', 'r2018-binary.dxf']) {
    const source = await readFile(new URL(`./fixtures/dxf/${name}`, import.meta.url));
    assert.equal(await verifyProjectAssetBlob(new Blob([source]), dxfMime), true, name);
    const drawing = readDxf(source);
    assert.deepEqual(drawing.shapes.map(shape => shape.kind), ['line', 'circle', 'line', 'circle', 'text']);
    assert.equal(drawing.shapes.at(-1).label, '截面 <甲>');
    assert.equal(drawing.skipped, 0);
    drawings.push(drawing);
    for (const invalid of [
      source.subarray(0, 22), source.subarray(0, -1), source.subarray(0, Math.floor(source.length / 2)),
      Buffer.concat([source, Buffer.from([1])]),
    ]) {
      assert.equal(await verifyProjectAssetBlob(new Blob([invalid]), dxfMime), false, name);
    }
  }
  assert.deepEqual(drawings[0], drawings[1]);
});

test('DXF omits circular, missing and external block references and limits array expansion', () => {
  const insert = name => [[0, 'INSERT'], [2, name], [10, 0], [20, 0]];
  const extraBlocks = [
    [0, 'BLOCK'], [2, 'Cycle'], [10, 0], [20, 0], ...insert('Cycle'), [0, 'ENDBLK'],
    [0, 'BLOCK'], [2, 'External'], [70, 4], [1, 'example.dxf'], [10, 0], [20, 0],
    [0, 'LINE'], [10, 0], [20, 0], [11, 1000], [21, 1000], [0, 'ENDBLK'],
  ];
  const drawing = readDxf(makeDxfBlockFixture({ extraBlocks, extraEntities: ['Cycle', 'Missing', 'External'].flatMap(insert) }));
  assert.equal(drawing.skipped, 3);
  assert.deepEqual(drawing.bounds.map(Math.round), [71, 202, 94, 216]);
  assert.throws(() => readDxf(makeDxfBlockFixture({ arraySize: 32767 })), /超出预览范围/u);
  const overlapping = readDxf(makeDxfBlockFixture({ arraySize: 32767, columnSpacing: 0 }));
  assert.equal(overlapping.shapes.length, 4);
  assert.deepEqual(overlapping.bounds.map(Math.round), [71, 202, 94, 206]);
});

test('a DXF block on a turned-off layer can show its separately layered geometry', () => {
  const extraBlocks = [
    [0, 'BLOCK'], [2, 'Layered'], [10, 0], [20, 0],
    [0, 'LINE'], [8, 'On'], [10, 0], [20, 0], [11, 10], [21, 10],
    [0, 'CIRCLE'], [8, '0'], [10, 0], [20, 0], [40, 90], [0, 'ENDBLK'],
  ];
  const extraEntities = ['Off', 'Frozen'].flatMap(layer => [
    [0, 'INSERT'], [2, 'Layered'], [8, layer], [10, -10], [20, -10],
  ]);
  const { shapes, bounds, skipped } = readDxf(makeDxfBlockFixture({ extraBlocks, extraEntities }));
  assert.equal(shapes.filter(shape => shape.kind === 'line').length, 5);
  assert.equal(shapes.filter(shape => shape.kind === 'circle').length, 4);
  assert.deepEqual(bounds.map(Math.round), [-10, -10, 94, 216]);
  assert.equal(skipped, 0);
});

test('DXF attachments validate their drawing structure and preserve original protected bytes', async t => {
  const name = '平面图.DXF', source = makeDxfFixture();
  assert.equal(projectAssetMime(name, 'application/octet-stream'), dxfMime);
  assert.equal(projectAssetMime(name, 'image/vnd.dxf'), dxfMime);
  assert.equal(projectAssetMime(name, 'text/plain'), dxfMime);
  assert.equal(projectAssetMime(name, 'image/png'), '');
  assert.ok(PROJECT_ASSET_ACCEPT.split(',').includes('.dxf'));
  assert.equal(projectAssetDownloadName(name, dxfMime), name);
  assert.equal(await verifyProjectAssetBlob(new Blob([source]), dxfMime), true);
  for (const data of [
    source.subarray(0, -7), Buffer.from('0\nEOF\n'), Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" />'),
    Buffer.concat([source, Buffer.from('0\nEOF\n')]),
  ]) assert.equal(await verifyProjectAssetBlob(new Blob([data]), dxfMime), false);

  const f = await appFixture(t), session = await f.create('图纸附件');
  const upload = await f.upload(session, name, 'application/octet-stream', source);
  assert.equal(upload.status, 201, await upload.clone().text());
  const { asset } = await upload.json();
  assert.equal(asset.mime, dxfMime);
  const url = f.origin + asset.url;
  assert.equal((await fetch(url)).status, 401);
  const download = await fetch(url + '?preview=1', { headers: { Authorization: `Bearer ${session.token}` } });
  assert.equal(download.headers.get('content-type'), dxfMime);
  assert.match(download.headers.get('content-disposition'), /^attachment; filename="[^"]+\.dxf";/u);
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), source);
  const archive = await fetch(`${f.origin}/api/projects/${session.project.id}/export`, { headers: { Authorization: `Bearer ${session.token}` } });
  assert.equal(archive.status, 200);
  const local = await readProjectBackup(await archive.blob());
  const restored = local.assets.find(item => item.name === name);
  assert.equal(restored?.mime, dxfMime);
  assert.deepEqual(Buffer.from(await restored.blob.arrayBuffer()), source);
});

test('DWG attachments check the file header and preserve original protected bytes', async t => {
  const name = '平面图.DWG', mime = 'application/dwg';
  // R2018 storage header and a drawing page. Geometry is checked with independently created DWG fixtures.
  const source = Buffer.alloc(512);
  source.write('AC1032');
  source.writeUInt32LE(0x80, 0x28);
  Buffer.from('6840f8f7922ab5ef18dd0bf1f1bbe9eb', 'hex').copy(source, 0x80);
  assert.equal(projectAssetMime(name, 'application/octet-stream'), mime);
  assert.equal(projectAssetMime(name, 'image/vnd.dwg'), mime);
  assert.equal(projectAssetMime(name, 'image/png'), '');
  assert.ok(PROJECT_ASSET_ACCEPT.split(',').includes('.dwg'));
  assert.equal(projectAssetDownloadName(name, mime), name);
  assert.equal(await verifyProjectAssetBlob(new Blob([source]), mime), true);
  const badHeader = Buffer.from(source); badHeader[0x80] ^= 1;
  const badVersion = Buffer.from(source); badVersion.write('AC1999');
  const badPointer = Buffer.from(source); badPointer.writeUInt32LE(0x10000, 0x28);
  for (const data of [source.subarray(0, 140), badHeader, badVersion, badPointer, Buffer.from('<html>test</html>')]) {
    assert.equal(await verifyProjectAssetBlob(new Blob([data]), mime), false);
  }

  const f = await appFixture(t), session = await f.create('DWG 图纸附件');
  const upload = await f.upload(session, name, 'application/octet-stream', source);
  assert.equal(upload.status, 201, await upload.clone().text());
  const { asset } = await upload.json();
  assert.equal(asset.mime, mime);
  const url = f.origin + asset.url;
  assert.equal((await fetch(url)).status, 401);
  const headers = { Authorization: `Bearer ${session.token}` };
  const download = await fetch(url + '?preview=1', { headers });
  assert.equal(download.headers.get('content-type'), mime);
  assert.match(download.headers.get('content-disposition'), /^attachment; filename="[^"]+\.dwg";/u);
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), source);
  const archive = await fetch(`${f.origin}/api/projects/${session.project.id}/export`, { headers });
  assert.equal(archive.status, 200);
  const local = await readProjectBackup(await archive.blob());
  const restored = local.assets.find(item => item.name === name);
  assert.equal(restored?.mime, mime);
  assert.deepEqual(Buffer.from(await restored.blob.arrayBuffer()), source);
});

test('legacy presentation filenames use the PPT MIME and retain their extension on download', () => {
  assert.equal(projectAssetMime('演示.PPT', 'application/octet-stream'), pptMime);
  assert.equal(projectAssetMime('演示.PPT', 'application/mspowerpoint'), pptMime);
  assert.ok(PROJECT_ASSET_ACCEPT.split(',').includes('.ppt'));
  assert.equal(projectAssetDownloadName('演示.PPT', pptMime), '演示.PPT');
  assert.equal(projectAssetDownloadName('演示', pptMime), '演示.ppt');
});

test('legacy Office templates and slideshows infer their format and preserve the original extension', () => {
  for (const [extension, mime] of [
    ['XLT', xlsMime], ['ET', xlsMime], ['ETT', xlsMime], ['POT', pptMime], ['PPS', pptMime], ['DPS', pptMime], ['DPT', pptMime],
  ]) {
    const name = '资料.' + extension;
    assert.equal(projectAssetMime(name), mime);
    assert.equal(projectAssetMime(name, 'application/octet-stream'), mime);
    assert.equal(projectAssetMime(name, mime), mime);
    assert.equal(projectAssetMime(name, 'text/plain'), '');
    assert.equal(projectAssetMime(name, 'application/zip'), '');
    assert.ok(PROJECT_ASSET_ACCEPT.split(',').includes('.' + extension.toLowerCase()));
    assert.equal(projectAssetDownloadName(name, mime), name);
  }
});

function legacyWorkbook(bookType, rows = [['材料', 42]]) {
  const workbook = sheets.book_new(sheets.aoa_to_sheet(rows), 'Sheet1');
  sheets.book_append_sheet(workbook, sheets.aoa_to_sheet([[7]]), 'Sheet2');
  return Buffer.from(writeWorkbook(workbook, { bookType, type: 'buffer' }));
}

function compoundFile(streams) {
  const container = CFB.utils.cfb_new();
  for (const [name, data] of streams) CFB.utils.cfb_add(container, name, data);
  return CFB.write(container, { type: 'buffer' });
}

function legacyWordFixture(tableName = '1Table') {
  const word = Buffer.alloc(4096), table = Buffer.alloc(256);
  const pairs = 154, clx = 160, pieceTable = clx + 8;
  word.writeUInt16LE(0xa5ec, 0);
  word.writeUInt16LE(0xc1, 2);
  word.writeUInt16LE(0x1000 | (tableName === '1Table' ? 0x0200 : 0), 10);
  word.writeUInt16LE(0xbf, 12);
  word.writeUInt16LE(14, 32);
  word.writeUInt16LE(22, 62);
  word.writeUInt32LE(word.length, 64);
  word.writeUInt32LE(10, 76);
  word.writeUInt16LE(93, 152);
  for (const [entry, offset, length] of [[1, 0, 32], [31, 32, 84], [32, 116, 8], [33, clx, 36]]) {
    word.writeUInt32LE(offset, pairs + entry * 8);
    word.writeUInt32LE(length, pairs + entry * 8 + 4);
  }
  table.writeUInt16LE(18, 0);
  table.writeUInt16LE(0xffff, 116);
  // One optional Prc followed by the two-piece PlcPcd.
  table[clx] = 1;
  table[clx + 3] = 2;
  table.writeUInt32LE(28, clx + 4);
  table.writeUInt32LE(7, pieceTable + 4);
  table.writeUInt32LE(10, pieceTable + 8);
  table.writeUInt32LE(0x40000000 | 2048 * 2, pieceTable + 14);
  table.writeUInt16LE(1, pieceTable + 18);
  table.writeUInt32LE(2100, pieceTable + 22);
  word.write('Legacy ', 2048, 'ascii');
  word.write('正文\r', 2100, 'utf16le');
  return { word, table, tableName, pairs, clx, pieceTable };
}

test('legacy DOC validation accepts the selected table and rejects incompatible compound files', async () => {
  for (const declared of ['', 'application/octet-stream', docMime]) assert.equal(projectAssetMime('合同.DOC', declared), docMime);
  assert.ok(PROJECT_ASSET_ACCEPT.split(',').includes('.doc'));
  assert.equal(projectAssetMime('合同.doc', 'application/zip'), '');
  assert.equal(projectAssetDownloadName('合同.DOC', docMime), '合同.DOC');
  const verify = bytes => verifyProjectAssetBlob(new Blob([bytes]), docMime);
  for (const name of ['0Table', '1Table']) {
    const { word, table } = legacyWordFixture(name);
    const other = name === '0Table' ? '1Table' : '0Table';
    assert.equal(await verify(compoundFile([['WordDocument', word], [name, table], [other, Buffer.from('unused')]])), true);
  }
  const baseVersion = legacyWordFixture();
  baseVersion.word.writeUInt16LE(0x0101, 2);
  baseVersion.word.writeUInt16LE(0x88, 152);
  assert.equal(await verify(compoundFile([['WordDocument', baseVersion.word], [baseVersion.tableName, baseVersion.table]])), true,
    'Word 2002 may store its exact version in FibBase without the newer extension words');
  const { word, table, tableName, pairs, clx, pieceTable } = legacyWordFixture();
  const change = (bytes, patch) => { const copy = Buffer.from(bytes); patch(copy); return copy; };
  const packageWith = (main = word, index = table) => compoundFile([['WordDocument', main], [tableName, index]]);
  const valid = packageWith();
  for (const [name, input] of [
    ['generic text', Buffer.from('普通文本')], ['RTF', Buffer.from('{\\rtf1 text}')],
    ['XLS', legacyWorkbook('biff8')], ['PPT', makeLegacyPptFixture()], ['DOCX', (await office('docx')).bytes],
    ['truncated CFB', valid.subarray(0, -1)], ['missing selected table', compoundFile([['WordDocument', word], ['0Table', table]])],
    ['wrong FIB version', packageWith(change(word, bytes => bytes.writeUInt16LE(0x0065, 2)))],
    ['encrypted', packageWith(change(word, bytes => bytes.writeUInt16LE(0x1300, 10)))],
    ['glossary-only FIB', packageWith(change(word, bytes => bytes.writeUInt16LE(0x1203, 10)))],
    ['invalid CLX range', packageWith(change(word, bytes => bytes.writeUInt32LE(12345, pairs + 33 * 8)))],
    ['invalid CLX record', packageWith(word, change(table, bytes => { bytes[clx + 3] = 3; }))],
    ['duplicate CP', packageWith(word, change(table, bytes => bytes.writeUInt32LE(0, pieceTable + 4)))],
    ['piece outside WordDocument', packageWith(word, change(table, bytes => bytes.writeUInt32LE(4196, pieceTable + 22)))],
    ['incomplete main story', packageWith(change(word, bytes => bytes.write('正文x', 2100, 'utf16le')))],
    ['inconsistent terminal CP', packageWith(word, change(table, bytes => bytes.writeUInt32LE(11, pieceTable + 8)))],
    ['macro storage', compoundFile([['WordDocument', word], [tableName, table], ['Macros/VBA/dir', Buffer.from('fixture marker')]])],
    ['mixed Office families', compoundFile([['WordDocument', word], [tableName, table], ['Workbook', Buffer.from('fixture marker')]])],
  ]) assert.equal(await verify(input), false, name);
});

async function office(type, mainMime = `${types[type][0]}.main+xml`) {
  const [mime, part] = types[type];
  const { blob } = await createPortableZip([
    { path: '[Content_Types].xml', blob: new Blob([`${xml}<Override PartName="/${part}" ContentType="${mainMime}"/></Types>`]) },
    { path: '_rels/.rels', blob: new Blob(['<Relationships/>']) },
    { path: part, blob: new Blob(['<root/>']) },
  ]);
  return { mime, bytes: Buffer.from(await blob.arrayBuffer()) };
}

test('legacy DOC preview only includes visible characters from the main story and stored field results', async () => {
  const source = makeLegacyDocPreviewFixture();
  assert.equal(await verifyProjectAssetBlob(new Blob([source]), docMime), true);
  const reader = await import('../public/core/project-asset-doc.js');
  assert.equal(typeof reader.readLegacyWordMainText, 'function');
  const expected = 'Legacy’s 正文\n<img src=x onerror=alert(1)>\n显示文字\n最后一行';
  assert.equal(reader.readLegacyWordMainText(source), expected);
  for (const hiddenOpcode of [0x0800, 0x0802, 0x0811, 0x0818, 0x083c, 0x0855, 0x0856, 0x2a90]) {
    assert.equal(reader.readLegacyWordMainText(makeLegacyDocPreviewFixture({ hiddenOpcode })), expected);
  }
  for (const flag of ['privateResult', 'differField', 'unknownField']) {
    assert.equal(reader.readLegacyWordMainText(makeLegacyDocPreviewFixture({ [flag]: true })), expected.replace('显示文字', ''));
  }
  assert.throws(() => reader.readLegacyWordMainText(makeLegacyDocPreviewFixture({ hiddenOpcode: 0xffff })), Error);
  for (const constraint of ['hiddenStyle', 'corruptField', 'ambiguousEncoding', 'uncovered', 'indirectFormatting',
    'pieceFormatting', 'brokenCharacterProperties']) {
    assert.throws(() => reader.readLegacyWordMainText(makeLegacyDocPreviewFixture({ [constraint]: true })), Error, constraint);
  }
});

test('legacy DOT templates keep their original extension and reuse validated visible Word text', async () => {
  const source = makeLegacyDocPreviewFixture({ template:true });
  assert.equal(await verifyProjectAssetBlob(new Blob([source]), docMime), true);
  const { readLegacyWordMainText } = await import('../public/core/project-asset-doc.js');
  assert.equal(readLegacyWordMainText(source), readLegacyWordMainText(makeLegacyDocPreviewFixture()));
  assert.equal(readLegacyWordMainText(makeLegacyDocPreviewFixture({ template: true, shadingLength:10 })),
    readLegacyWordMainText(source));
  assert.throws(() => readLegacyWordMainText(makeLegacyDocPreviewFixture({ template: true, shadingLength:9 })), Error);
  for (const declared of ['', 'application/octet-stream', docMime]) {
    assert.equal(projectAssetMime('旧模板.DOT', declared), docMime);
  }
  assert.ok(PROJECT_ASSET_ACCEPT.split(',').includes('.dot'));
  assert.equal(projectAssetMime('旧模板.dot', 'application/zip'), '');
  assert.equal(projectAssetDownloadName('旧模板.DOT', docMime), '旧模板.DOT');

  const { word, table, tableName } = legacyWordFixture();
  word.writeUInt16LE(word.readUInt16LE(10) | 1, 10);
  const streams = [['WordDocument', word], [tableName, table]];
  const verify = () => verifyProjectAssetBlob(new Blob([compoundFile(streams)]), docMime);
  assert.equal(await verify(), true);
  assert.equal(await verifyProjectAssetBlob(new Blob([
    compoundFile([...streams, ['Macros/VBA/dir', Buffer.from('fixture marker')]]),
  ]), docMime), false);
  word.writeUInt16LE(1, 8); // Points to a separate AutoText FIB.
  assert.equal(await verify(), false);
});

const wordTableSamples = process.env.WENSHU_TEST_LEGACY_DOT_FIXTURE_DIR;
const installedWpsTemplates = process.env.WENSHU_TEST_WPS_OFFICE_TEMPLATE_DIR;
test('installed WPS Word documents retain only the checked visible body and table layout', { skip:!installedWpsTemplates }, async () => {
  const { isLegacyWordBytes, readLegacyWordPreview } = await import('../public/core/project-asset-doc.js');
  const sample = name => readFile(path.join(installedWpsTemplates, name));
  const blank = await sample('newfile.wps');
  assert.equal(isLegacyWordBytes(blank), true);
  assert.deepEqual(readLegacyWordPreview(blank), []);
  const note = await sample('wps/daily life/note.wpt');
  const blocks = readLegacyWordPreview(note);
  assert.deepEqual(blocks[0].rows[0], ['时　间： ', '地　点： ']);
  assert.equal(blocks.at(-1).text.trim(), '笔记');
  const cfb = CFB.read(note, { type:'buffer' });
  const stream = name => Buffer.from(CFB.find(cfb, '/' + name).content);
  const word = stream('WordDocument'), table = stream('1Table');
  const checked = data => readLegacyWordPreview(compoundFile([['WordDocument',word],['1Table',table],['Data',data]]));
  assert.deepEqual(checked(stream('Data')), blocks);
  for (const [at, value, reason] of [[0, 0xff, 'bad operand length'], [21, 3, 'different column counts'], [2, 0x3c, 'unknown property']]) {
    const damaged = stream('Data');
    damaged[at] = value;
    assert.throws(() => checked(damaged), /Invalid legacy Word document/, reason);
  }
  const hidden = stream('Data');
  hidden.writeUInt16LE(0x083c, 2);
  assert.throws(() => checked(hidden), /Invalid legacy Word document/, 'hidden text is refused in indirect table formatting');
  const protectedWord = await sample('secdoctemplate.doc');
  assert.throws(() => readLegacyWordPreview(protectedWord));
});

test('legacy Word table preview rejects ambiguous boundaries and unresolved formatting', {
  skip: !wordTableSamples,
}, async () => {
  const source = await readFile(path.join(wordTableSamples, 'sample-report.dot'));
  assert.equal(createHash('sha256').update(source).digest('hex'),
    'e94bc8c31d04358f89aa3ee3ecfa02c9187162987a8a1db52e549d0931500c4b');
  const { readLegacyWordPreview } = await import('../public/core/project-asset-doc.js');
  const blocks = readLegacyWordPreview(source);
  assert.deepEqual(blocks[1].rows[0], ['Item', 'Value', 'Comment']);
  assert.equal(blocks[1].rows.length, 4);
  const rowProperties = Buffer.from('1624011724014966010000008a5401000054010008d64600030000410c8218c324', 'hex');
  const row = source.indexOf(rowProperties);
  assert.ok(row >= 0);
  for (const [property, at, value] of [
    ['row end flag', 5, 0], ['nesting depth', 8, 2], ['indirect property', 6, 0x46],
    ['unbounded row definition', 22, 0xff], ['column count mismatch', 24, 2],
    ['merged cell', rowProperties.length, 1],
  ]) {
    const modified = Buffer.from(source);
    modified[row + at] = value;
    assert.throws(() => readLegacyWordPreview(modified), /Invalid legacy Word document/, property);
  }
});

for (const [format, mime, otherMime, macroType] of [
  ['PPSX', ppsxMime, potxMime, 'slideshow'],
  ['POTX', potxMime, ppsxMime, 'template'],
]) test(`${format} requires a unique macro-free presentation main part`, async () => {
  const mainPart = 'ppt/presentation.xml';
  const relationships = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const main = `<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"/>`;
  const override = `<Override PartName="/${mainPart}" ContentType="${mime}.main+xml"/>`;
  const rootRelationship = `<Relationship Id="rId1" Type="${relationships}/officeDocument" Target="${mainPart}"/>`;
  function slideshow({ contentTypes = override, root = rootRelationship, document = main, extra = [] } = {}) {
    const entries = [
      ['[Content_Types].xml', `${xml}${contentTypes}</Types>`],
      ['_rels/.rels', `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${root}</Relationships>`],
      [mainPart, document],
      ...extra.map(path => [path, 'fixture marker']),
    ];
    return new Blob([writeZipEntries(new Map(entries.map(([name, data]) => [name, Buffer.from(data)])))]);
  }
  for (const declared of ['', 'application/octet-stream', 'application/zip', mime]) {
    assert.equal(projectAssetMime('演示.' + format, declared), mime);
  }
  assert.ok(PROJECT_ASSET_ACCEPT.split(',').includes('.' + format.toLowerCase()));
  assert.equal(projectAssetDownloadName('演示.' + format, mime), '演示.' + format);
  assert.equal(projectAssetMime('演示.' + format, types.pptx[0]), '');
  assert.equal(projectAssetMime('演示.' + format, otherMime), '');
  const valid = slideshow();
  assert.equal(await verifyProjectAssetBlob(valid, mime), true);
  assert.equal(await verifyProjectAssetBlob(valid, types.pptx[0]), false);
  const wrong = override.replace(mime, types.pptx[0]);
  const macro = override.replace(mime + '.main+xml', 'application/vnd.ms-powerpoint.' + macroType + '.macroEnabled.main+xml');
  for (const [name, fixture] of [
    ['ordinary PPTX', { contentTypes: wrong }],
    ['other presentation variant', { contentTypes: override.replace(mime, otherMime) }],
    ['macro-enabled show', { contentTypes: macro }],
    ['decoded macro content type', { contentTypes: override + '<Default Extension="bin" ContentType="application/vnd.ms-office.&#118;baProject"/>' }],
    ['macro part', { extra: ['ppt/vbaProject.bin'] }],
    ['duplicate main override', { contentTypes: override + override }],
    ['conflicting main override', { contentTypes: override + wrong }],
    ['encoded alias for the main part', { contentTypes: `${override}<Override PartName="/ppt/%70resentation.xml" ContentType="application/xml"/>` }],
    ['additional presentation main part', { contentTypes: override + override.replace(mainPart, 'ppt/other.xml') }],
    ['wrong content type namespace', { contentTypes: override.replace('<Override ', '<Override xmlns="urn:invalid" ') }],
    ['case-ambiguous ZIP member', { extra: ['ppt/Presentation.xml'] }],
    ['encoded alias for the main ZIP member', { extra: ['ppt/%70resentation.xml'] }],
    ['duplicate root relationship', { root: rootRelationship + rootRelationship.replace('rId1', 'rId2') }],
    ['external root relationship', { root: rootRelationship.replace('/>', ' TargetMode="External"/>') }],
    ['different root target', { root: rootRelationship.replace(mainPart, 'ppt/wrong.xml') }],
    ['wrong presentation XML', { document: '<other/>' }],
  ]) {
    assert.equal(await verifyProjectAssetBlob(slideshow(fixture), mime), false, name);
  }
});

test('macro-enabled Office attachments require an exact package type and an unambiguous main part', async () => {
  const variants = [
    ['docm', 'ms-word.document', 'macroEnabled', 'wordprocessingml', 'word/document.xml', types.docx[0], dotxMime],
    ['dotm', 'ms-word.template', 'macroEnabledTemplate', 'wordprocessingml', 'word/document.xml', types.docx[0], dotxMime],
    ['xlsm', 'ms-excel.sheet', 'macroEnabled', 'spreadsheetml', 'xl/workbook.xml', types.xlsx[0], xltxMime],
    ['xltm', 'ms-excel.template', 'macroEnabled', 'spreadsheetml', 'xl/workbook.xml', types.xlsx[0], xltxMime],
    ['pptm', 'ms-powerpoint.presentation', 'macroEnabled', 'presentationml', 'ppt/presentation.xml', types.pptx[0], ppsxMime],
    ['ppsm', 'ms-powerpoint.slideshow', 'macroEnabled', 'presentationml', 'ppt/presentation.xml', types.pptx[0], ppsxMime],
    ['potm', 'ms-powerpoint.template', 'macroEnabled', 'presentationml', 'ppt/presentation.xml', types.pptx[0], potxMime],
  ];
  function packageBlob(mainType, family, mainPart, extra = [], duplicateType) {
    const root = mainPart.split('/').at(-1).split('.')[0];
    const entries = new Map([
      ['[Content_Types].xml', Buffer.from(`${xml}<Override PartName="/${mainPart}" ContentType="${mainType}"/>`
        + (duplicateType ? `<Override PartName="/other.xml" ContentType="${duplicateType}"/>` : '') + '</Types>')],
      ['_rels/.rels', Buffer.from('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        + `<Relationship Id="main" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="${mainPart}"/></Relationships>`)],
      [mainPart, Buffer.from(`<${root} xmlns="http://schemas.openxmlformats.org/${family}/2006/main"/>`)],
      ...extra.map(name => [name, Buffer.from('Inert preview test marker')]),
    ]);
    return new Blob([writeZipEntries(entries)]);
  }
  for (const [extension, type, partSuffix, family, mainPart, normalMime, alternateMime] of variants) {
    const mime = `application/vnd.${type}.macroenabled.12`;
    const mainType = `application/vnd.${type}.${partSuffix}.main+xml`;
    const filename = '合成文件.' + extension;
    assert.equal(projectAssetMime(filename), mime);
    assert.equal(projectAssetMime(filename, 'application/zip'), mime);
    assert.equal(projectAssetMime(filename, normalMime), '');
    assert.equal(projectAssetDownloadName(filename, mime), filename);
    const original = packageBlob(mainType, family, mainPart, [mainPart.split('/')[0] + '/vbaProject.bin']);
    assert.equal(await verifyProjectAssetBlob(original, mime), true);
    assert.equal(await verifyProjectAssetBlob(original, normalMime), false);
    assert.equal(await verifyProjectAssetBlob(original, alternateMime), false);
    const [, otherType, otherSuffix] = variants.find(item => item[0] !== extension && item[3] === family);
    const otherMain = `application/vnd.${otherType}.${otherSuffix}.main+xml`;
    assert.equal(await verifyProjectAssetBlob(packageBlob(otherMain, family, mainPart), mime), false);
    assert.equal(await verifyProjectAssetBlob(packageBlob(mainType, family, mainPart, [], otherMain), mime), false);
    assert.equal(await verifyProjectAssetBlob(packageBlob(mainType, family, mainPart, [mainPart.toUpperCase()]), mime), false);
  }
});

test('Word and workbook templates require an unambiguous macro-free main part', async () => {
  for (const [format, mime, part, family, rootName, ordinaryMime] of [
    ['dotx', dotxMime, 'word/document.xml', 'wordprocessingml', 'document', types.docx[0]],
    ['xltx', xltxMime, 'xl/workbook.xml', 'spreadsheetml', 'workbook', types.xlsx[0]],
  ]) {
    const filename = `样本.${format.toUpperCase()}`;
    const namespace = `http://schemas.openxmlformats.org/${family}/2006/main`;
    const override = `<Override PartName="/${part}" ContentType="${mime}.main+xml"/>`;
    const relationship = `<Relationship Id="main" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="${part}"/>`;
    function template({ types = override, target = relationship, main = `<${rootName} xmlns="${namespace}"/>`, extra } = {}) {
      const entries = new Map([
        ['[Content_Types].xml', Buffer.from(`${xml}${types}</Types>`)],
        ['_rels/.rels', Buffer.from(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${target}</Relationships>`)],
        [part, Buffer.from(main)],
      ]);
      if (extra) entries.set(extra, Buffer.from('marker'));
      return new Blob([writeZipEntries(entries)], { type: mime });
    }
    for (const declared of ['', 'application/octet-stream', 'application/zip', mime]) {
      assert.equal(projectAssetMime(filename, declared), mime);
    }
    assert.equal(projectAssetMime(filename, ordinaryMime), '');
    assert.ok(PROJECT_ASSET_ACCEPT.split(',').includes(`.${format}`));
    assert.equal(projectAssetDownloadName(filename, mime), filename);
    assert.equal(await verifyProjectAssetBlob(template(), mime), true);
    assert.equal(await verifyProjectAssetBlob(template(), ordinaryMime), false);
    for (const invalid of [
      { types: override.replace(mime, ordinaryMime) },
      { types: override + override },
      { types: override + '<Default Extension="bin" ContentType="application/vnd.ms-office.&#118;baProject"/>' },
      { extra: `${part.split('/')[0]}/%76baProject.bin` },
      { extra: part.toUpperCase() },
      { main: '<other/>' },
      { target: relationship.replace('/>', ' TargetMode="External"/>') },
    ]) assert.equal(await verifyProjectAssetBlob(template(invalid), mime), false, format);
  }
});

async function keynoteArchive({ wrapped = false, documentType = 1, slide = true } = {}) {
  const iwa = (id, type) => {
    const archive = Uint8Array.of(8, 8, id, 18, 4, 8, type, 24, 2, 8, 1);
    return new Blob([Uint8Array.of(0, archive.length + 2, 0, 0, archive.length, (archive.length - 1) << 2), archive]);
  };
  const properties = new Blob(['<?xml version="1.0"?><plist version="1.0"><dict><key>fileFormatVersion</key><string>14.4.1</string></dict></plist>']);
  const index = [{ path: 'Index/Document.iwa', blob: iwa(1, documentType) }];
  if (slide) index.push({ path: 'Index/Slide-42.iwa', blob: iwa(42, 5) });
  if (!wrapped) return (await createPortableZip([...index, { path: 'Metadata/Properties.plist', blob: properties }])).blob;
  const { blob } = await createPortableZip(index);
  return (await createPortableZip([
    { path: '演示.key/Index.zip', blob },
    { path: '演示.key/Metadata/Properties.plist', blob: properties },
  ])).blob;
}

test('local Keynote validation recognizes flat and nested presentations and rejects renamed ZIP files', async () => {
  for (const type of ['', 'application/octet-stream', 'application/zip', 'application/x-iwork-keynote-sffkey', keynoteMime]) {
    assert.equal(projectAssetMime('演示.KEY', type), keynoteMime);
  }
  assert.ok(PROJECT_ASSET_ACCEPT.split(',').includes('.key'));
  assert.equal(projectAssetDownloadName('演示.KEY', keynoteMime), '演示.KEY');
  for (const wrapped of [false, true]) {
    assert.equal(await verifyProjectAssetBlob(await keynoteArchive({ wrapped }), keynoteMime), true);
  }
  const { blob: plainZip } = await createPortableZip([{ path: 'manual.txt', blob: new Blob(['说明']) }]);
  const { blob: lookalike } = await createPortableZip([
    { path: 'Metadata/Properties.plist', blob: new Blob(['bplist00']) },
    { path: 'Index/Document.iwa', blob: new Blob(['text']) },
    { path: 'Index/Slide.iwa', blob: new Blob(['text']) },
  ]);
  for (const invalid of [plainZip, lookalike, await keynoteArchive({ documentType: 7 }), await keynoteArchive({ slide: false })]) {
    assert.equal(await verifyProjectAssetBlob(invalid, keynoteMime), false);
  }
});

test('Keynote preview reads only the saved image and its directory and checks size, CRC and JPEG dimensions', async () => {
  const base = await openPortableZip(await keynoteArchive({ wrapped: true }));
  const index = await base.read('演示.key/Index.zip');
  const properties = await base.read('演示.key/Metadata/Properties.plist');
  const cover = Buffer.from('ffd8ffc0000b080002000303011100ffd9', 'hex');
  const oversized = Buffer.from(cover);
  oversized.writeUInt16BE(8193, 7);
  const preview = async ({ full, web, badCRC = false, otherCover = false }) => {
    const parts = new Map([
      ['演示.key/Index.zip', Buffer.from(await index.arrayBuffer())],
      ['演示.key/Metadata/Properties.plist', Buffer.from(await properties.arrayBuffer())],
      ['演示.key/Data/movie.mp4', Buffer.alloc(2 * 1024 * 1024)],
    ]);
    if (otherCover) parts.set('另一个.key/preview.jpg', cover);
    if (full) parts.set('演示.key/preview.jpg', full);
    if (web) parts.set('演示.key/preview-web.jpg', web);
    const archive = Buffer.from(writeZipEntries(parts));
    if (badCRC) archive[archive.indexOf(cover)] ^= 0xff;
    let bytesRead = 0;
    const bytes = await readProjectKeynotePreview(archive.length, async (offset, size) => {
      bytesRead += size;
      return archive.subarray(offset, offset + size);
    });
    assert.ok(bytesRead < 2000, 'preview never reads movie or index payload');
    return bytes;
  };
  assert.deepEqual(await preview({ full: cover }), cover);
  assert.deepEqual(await preview({ full: oversized, web: cover }), cover);
  await assert.rejects(preview({ full: cover, badCRC: true }), /预览图无法读取/u);
  await assert.rejects(preview({ full: oversized }), /预览图无法读取/u);
  await assert.rejects(preview({ otherCover: true }), /没有保存的预览图/u);
});

async function appFixture(t) {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'wenshu-attachment-'));
  const app = await createApp({ dataDir });
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  const origin = `http://127.0.0.1:${app.port}`;
  const json = (url, body, token) => fetch(origin + url, { method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body),
  });
  const create = async name => {
    const response = await json('/api/projects', { name, nickname: '测试者', password: 'attachment-editor-123', readerPassword: 'attachment-reader-123' });
    const body = await response.json();
    assert.equal(response.status, 201, JSON.stringify(body));
    return body;
  };
  const upload = (session, name, mime, data, versioned = false, requestId) => fetch(`${origin}/api/${versioned ? 'v1/' : ''}projects/${session.project.id}/assets?name=${encodeURIComponent(name)}`, {
    method: 'POST', headers: { Authorization: `Bearer ${session.token}`, 'Content-Type': mime,
      ...(requestId === undefined ? {} : { 'Idempotency-Key': requestId }) }, body: data,
  });
  return { origin, json, create, upload };
}

test('attachment retries recover the original asset and reject a changed body for the same key', async t => {
  const f = await appFixture(t);
  const session = await f.create('附件回执恢复');
  const upload = (body, key = 'a1', name = '附件.txt') => f.upload(session, name, 'text/plain', body, true, key);
  const [first, replay] = await Promise.all([upload('first'), upload('first')]);
  assert.equal(first.status, 201);
  assert.equal(replay.status, 201);
  const { asset } = await first.json();
  assert.deepEqual(await replay.json(), { asset });
  const conflict = await upload('other');
  assert.equal(conflict.status, 409);
  assert.equal((await upload('first', 'a1', '改名.txt')).status, 409);
  assert.equal((await upload('first', 'invalid,key')).status, 400);
  const separate = await upload('first', 'a2');
  assert.equal(separate.status, 201);
  const { asset: second } = await separate.json();
  assert.notEqual(asset.id, second.id);
  const reader = await f.json(`/api/projects/${session.project.id}/join`, { role:'reader', password:'attachment-reader-123' });
  assert.equal(reader.status, 200);
  assert.equal((await f.upload(await reader.json(), '附件.txt', 'text/plain', 'first', true, 'a1')).status, 403);
  const list = await fetch(`${f.origin}/api/projects/${session.project.id}/assets`, { headers: { Authorization: `Bearer ${session.token}` } });
  assert.equal(list.status, 200);
  assert.deepEqual((await list.json()).assets.map(item => item.id).sort(), [asset.id, second.id].sort());
});

test('presentation fields keep 200 MB references without raising other attachment limits', () => {
  const url = '/assets/test-file';
  for (const [name, mime] of [['演示.ppt', pptMime], ['演示.PPTX', types.pptx[0]], ['演示.key', keynoteMime]]) {
    const file = { url, name, mime, size:200_000_000 };
    assert.deepEqual(normalizeSmartAttachments([file]), [file]);
    assert.throws(() => normalizeSmartAttachments([{ ...file, size:200_000_001 }]), /大小/u);
  }
  assert.throws(() => normalizeSmartAttachments([{ url, name:'说明.pdf', mime:'application/pdf', size:100 * 1024 * 1024 + 1 }]), /大小/u);
});

test('attachment fields preserve 6 GB MP4, MOV, MP3 and FLAC references', () => {
  const url = '/assets/test-file';
  for (const [name, mime] of [['视频.mp4', 'video/mp4'], ['视频.mov', 'video/quicktime'],
    ['音频.mp3', 'audio/mpeg'], ['音频.flac', 'audio/flac']]) {
    const file = { url, name, mime, size: 6_000_000_000 };
    assert.deepEqual(normalizeSmartAttachments([file]), [file]);
    assert.throws(() => normalizeSmartAttachments([{ ...file, size: 6_000_000_001 }]), /大小/u);
  }
  for (const [name, mime] of [['视频.webm', 'video/webm'], ['音频.wav', 'audio/wav']]) {
    const file = { url, name, mime, size: 104_857_600 };
    assert.deepEqual(normalizeSmartAttachments([file]), [file]);
    assert.throws(() => normalizeSmartAttachments([{ ...file, size: 104_857_601 }]), /大小/u);
  }
});

test('a 200 MB presentation uploads, downloads and survives shared and local project backups', {
  skip: !process.env.WENSHU_TEST_LARGE_ATTACHMENTS, timeout: 120000,
}, async t => {
  const [mime, part] = types.pptx;
  const entries = [
    { path:'[Content_Types].xml', blob:new Blob([`${xml}<Override PartName="/${part}" ContentType="${mime}.main+xml"/></Types>`]) },
    { path:'_rels/.rels', blob:new Blob(['<Relationships/>']) },
    { path:part, blob:new Blob(['<root/>']) },
    { path:'ppt/media/fixture-a.bin', blob:new Blob() },
    { path:'ppt/media/fixture-b.bin', blob:new Blob() },
  ];
  const empty = (await createPortableZip(entries)).blob.size;
  const block = new Blob([Buffer.alloc(1_000_000, 83)]);
  entries[3].blob = new Blob(Array(100).fill(block));
  entries[4].blob = new Blob([...Array(99).fill(block), block.slice(0, block.size - empty)]);
  const { blob } = await createPortableZip(entries);
  assert.equal(blob.size, 200_000_000);
  let previewBytes = 0;
  const previewParts = await readProjectPresentationParts(blob.size, async (offset, length) => {
    previewBytes += length;
    return new Uint8Array(await blob.slice(offset, offset + length).arrayBuffer());
  });
  assert.deepEqual([...previewParts.keys()].sort(), ['[Content_Types].xml', '_rels/.rels', part]);
  assert.ok(previewBytes < 10_000, 'selected parts leave the large embedded data unread');
  const hash = async stream => {
    const result = createHash('sha256');
    for await (const chunk of stream) result.update(chunk);
    return result.digest('hex');
  };
  const checksum = await hash(blob.stream());
  const f = await appFixture(t), session = await f.create('大演示附件');
  const rejected = await f.upload(session, '超限.pptx', mime, new Blob([blob, 'x']));
  assert.equal(rejected.status, 413);
  const uploaded = await f.upload(session, '验收.PPTX', 'application/zip', blob, true);
  assert.equal(uploaded.status, 201, await uploaded.clone().text());
  const { asset } = await uploaded.json();
  assert.equal(asset.size, blob.size);
  assert.equal(asset.mime, mime);
  const headers = { Authorization:`Bearer ${session.token}` };
  const direct = await fetch(f.origin + asset.url, { headers });
  assert.equal(direct.status, 200);
  assert.equal(await hash(direct.body), checksum);
  const zipped = await fetch(`${f.origin}/api/projects/${session.project.id}/export`, { headers });
  assert.equal(zipped.status, 200);
  const local = await readProjectBackup(await zipped.blob());
  assert.equal(local.assets.length, 1);
  assert.equal(await hash(local.assets[0].blob.stream()), checksum);
  const batch = await exportSmartAttachments([{ ...asset, recordTitle:'工单一' }], {
    naming:'record-only', read:async () => local.assets[0].blob, check() {},
  });
  const contents = await openPortableZip(batch, { entryLimit:() => 200_000_000 });
  assert.deepEqual([...contents.entries.keys()], ['attachments/工单一.PPTX']);
  assert.equal(await hash((await contents.read('attachments/工单一.PPTX')).stream()), checksum);
  const exported = await prepareLocalBackup(local);
  const preflightResponse = await fetch(`${f.origin}/api/project-imports`, {
    method:'POST', headers:{ 'Content-Type':'application/zip' }, body:exported.blob,
  });
  const preflight = await preflightResponse.json();
  assert.equal(preflightResponse.status, 201, JSON.stringify(preflight));
  const request = await f.json(`/api/project-imports/${preflight.importId}/commit`, { name:'演示恢复', password:'restored-large-attachment' }, preflight.token);
  const restored = await request.json();
  assert.equal(request.status, 201, JSON.stringify(restored));
  const read = { headers:{ Authorization:`Bearer ${restored.token}` } };
  const listing = await fetch(`${f.origin}/api/projects/${restored.project.id}/assets`, read).then(response => response.json());
  assert.equal(listing.assets.length, 1);
  const restoredFile = await fetch(f.origin + listing.assets[0].url, read);
  assert.equal(restoredFile.status, 200);
  assert.equal(await hash(restoredFile.body), checksum);
});

test('uncompressed Windows BMP validates the file, DIB and pixel array together', async () => {
  const mime = 'image/bmp';
  const source = makeBmpFixture();
  assert.equal(projectAssetMime('取证图.BMP', 'application/octet-stream'), mime);
  assert.equal(projectAssetMime('取证图.bmp', 'image/x-ms-bmp'), mime);
  assert.ok(PROJECT_ASSET_ACCEPT.split(',').includes('.bmp'));
  assert.equal(projectAssetDownloadName('取证图.BMP', mime), '取证图.BMP');
  assert.equal(await verifyProjectAssetBlob(new Blob([source]), mime), true);
  assert.equal(await verifyProjectAssetBlob(new Blob([makeBmpFixture({ bits:32, topDown:true })]), mime), true);
  const malformed = [
    [0, 'word', 0x4d5a], [2, 'dword', source.length + 1], [6, 'word', 1],
    [10, 'dword', 53], [10, 'dword', source.length + 1], [14, 'dword', 108],
    [18, 'dword', 0x7fffffff], [18, 'dword', 0], [22, 'dword', 0x80000000],
    [26, 'word', 2], [28, 'word', 8], [30, 'dword', 3], [34, 'dword', 6],
    [46, 'dword', 1],
  ];
  for (const [offset, kind, value] of malformed) {
    const invalid = Buffer.from(source);
    if (kind === 'word') invalid.writeUInt16LE(value, offset);
    else invalid.writeUInt32LE(value, offset);
    assert.equal(await verifyProjectAssetBlob(new Blob([invalid]), mime), false, `invalid header at ${offset}`);
  }
  const truncated = source.subarray(0, -1);
  const extra = Buffer.concat([source, Buffer.alloc(1)]);
  extra.writeUInt32LE(extra.length, 2);
  for (const invalid of [png, truncated, extra]) assert.equal(await verifyProjectAssetBlob(new Blob([invalid]), mime), false);
});

test('BMP attachments are scoped inline and keep both original variants through ZIP recovery', async t => {
  const f = await appFixture(t), session = await f.create('位图附件'), foreign = await f.create('其他工程');
  const samples = [
    { name:'验收图.BMP', declared:'application/octet-stream', bytes:makeBmpFixture() },
    { name:'蓝图.bmp', declared:'image/x-ms-bmp', bytes:makeBmpFixture({ bits:32, topDown:true }) },
  ];
  const headers = { Authorization:`Bearer ${session.token}` };
  for (const { name, declared, bytes } of samples) {
    const uploaded = await f.upload(session, name, declared, bytes, true);
    assert.equal(uploaded.status, 201, await uploaded.clone().text());
    const { asset } = await uploaded.json();
    assert.equal(asset.mime, 'image/bmp');
    assert.equal((await fetch(f.origin + asset.url)).status, 401);
    assert.equal((await fetch(f.origin + asset.url, { headers:{ Authorization:`Bearer ${foreign.token}` } })).status, 403);
    const inline = await fetch(f.origin + asset.url, { headers });
    assert.match(inline.headers.get('content-disposition'), /^inline;/u);
    assert.equal(inline.headers.get('content-type'), 'image/bmp');
    assert.equal(inline.headers.get('x-content-type-options'), 'nosniff');
    assert.deepEqual(Buffer.from(await inline.arrayBuffer()), bytes);
    const download = await fetch(f.origin + projectAssetDownloadUrl(asset.url), { headers });
    assert.match(download.headers.get('content-disposition'), /^attachment;/u);
    assert.equal(decodeURIComponent(download.headers.get('content-disposition').split("UTF-8''")[1]), name);
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), bytes);
  }
  assert.equal((await f.upload(session, '伪装位图.bmp', 'image/bmp', png)).status, 415);
  const backup = await fetch(`${f.origin}/api/projects/${session.project.id}/export`, { headers });
  assert.equal(backup.status, 200);
  const zip = await backup.blob(), local = await readProjectBackup(zip);
  assert.equal(local.assets.length, samples.length);
  for (const { name, bytes } of samples) {
    const saved = local.assets.find(item => item.name === name);
    assert.equal(saved.mime, 'image/bmp');
    assert.deepEqual(Buffer.from(await saved.blob.arrayBuffer()), bytes);
  }
  const imported = await fetch(`${f.origin}/api/project-imports`, { method:'POST', headers:{ 'Content-Type':'application/zip' }, body:zip });
  const preflight = await imported.json();
  assert.equal(imported.status, 201, JSON.stringify(preflight));
  const commit = await f.json(`/api/project-imports/${preflight.importId}/commit`, { name:'位图恢复', password:'new-attachment-editor' }, preflight.token);
  const restored = await commit.json();
  assert.equal(commit.status, 201, JSON.stringify(restored));
  const read = { headers:{ Authorization:`Bearer ${restored.token}` } };
  const { assets } = await fetch(`${f.origin}/api/projects/${restored.project.id}/assets`, read).then(response => response.json());
  for (const { name, bytes } of samples) {
    const copy = await fetch(f.origin + assets.find(asset => asset.name === name).url, read);
    assert.equal(copy.headers.get('content-type'), 'image/bmp');
    assert.deepEqual(Buffer.from(await copy.arrayBuffer()), bytes);
  }
});

test('legacy DOC, DOT and RTF remain forced downloads and retain their bytes after ZIP backup and restore', async t => {
  const f = await appFixture(t), session = await f.create('旧版 Word 附件'), foreign = await f.create('其他工程');
  const { word, table, tableName } = legacyWordFixture();
  const source = Buffer.from(compoundFile([['WordDocument', word], [tableName, table]]));
  const response = await f.upload(session, '采购合同.DOC', 'application/octet-stream', source, true);
  assert.equal(response.status, 201, await response.clone().text());
  const { asset } = await response.json();
  assert.equal(asset.mime, docMime);
  assert.equal((await f.upload(session, '伪装.doc', docMime, '非旧版 Word')).status, 415);
  const { blob: plainZip } = await createPortableZip([{ path:'manual.txt', blob:new Blob(['说明']) }]);
  assert.equal((await f.upload(session, '伪装.doc', 'application/zip', plainZip, true)).status, 415);
  assert.equal((await fetch(f.origin + asset.url)).status, 401);
  assert.equal((await fetch(f.origin + asset.url, { headers:{ Authorization:`Bearer ${foreign.token}` } })).status, 403);
  const headers = { Authorization:`Bearer ${session.token}` };
  const direct = await fetch(`${f.origin}${asset.url}?preview=1`, { headers });
  assert.equal(direct.headers.get('content-type'), docMime);
  assert.equal(direct.headers.get('x-content-type-options'), 'nosniff');
  assert.match(direct.headers.get('content-disposition'), /^attachment; filename="[^"/]+\.doc";/u);
  assert.equal(decodeURIComponent(direct.headers.get('content-disposition').split("UTF-8''")[1]), '采购合同.DOC');
  assert.deepEqual(Buffer.from(await direct.arrayBuffer()), source);
  const template = makeLegacyDocPreviewFixture({ template:true });
  const uploadedTemplate = await f.upload(session, '采购模板.DOT', 'application/octet-stream', template, true);
  assert.equal(uploadedTemplate.status, 201, await uploadedTemplate.clone().text());
  const dot = (await uploadedTemplate.json()).asset;
  assert.equal(dot.name, '采购模板.DOT');
  assert.equal(dot.mime, docMime);
  const dotResponse = await fetch(`${f.origin}${dot.url}?preview=1`, { headers });
  assert.equal(dotResponse.headers.get('content-type'), docMime);
  assert.match(dotResponse.headers.get('content-disposition'), /^attachment;/u);
  assert.equal(decodeURIComponent(dotResponse.headers.get('content-disposition').split("UTF-8''")[1]), '采购模板.DOT');
  assert.deepEqual(Buffer.from(await dotResponse.arrayBuffer()), template);
  const rtf = Buffer.from(String.raw`{\rtf1\ansi Encoded \u20013? \b report\b0}`, 'ascii');
  const wordVariants = [['采购记录.WPS',source], ['采购模板.WPT',template]];
  for (const [name, bytes] of wordVariants) {
    const response = await f.upload(session, name, 'application/kswps', bytes);
    assert.equal(response.status, 201, await response.clone().text());
    const { asset } = await response.json();
    assert.equal(asset.mime, docMime);
    const copy = await fetch(f.origin + asset.url, { headers });
    assert.equal(decodeURIComponent(copy.headers.get('content-disposition').split("UTF-8''")[1]), name);
    assert.deepEqual(Buffer.from(await copy.arrayBuffer()), bytes);
    assert.equal(projectAssetMime(name), docMime);
    assert.equal(projectAssetMime(name, 'application/zip'), '');
  }
  const rich = await f.upload(session, '补充说明.RTF', 'text/rtf', rtf);
  assert.equal(rich.status, 201, await rich.clone().text());
  const original = (await rich.json()).asset;
  const rtfResponse = await fetch(f.origin + original.url + '?preview=1', { headers });
  assert.equal(rtfResponse.headers.get('content-type'), 'application/rtf');
  assert.match(rtfResponse.headers.get('content-disposition'), /^attachment;/u);
  assert.deepEqual(Buffer.from(await rtfResponse.arrayBuffer()), rtf);
  assert.equal((await f.upload(session, '截断.rtf', 'application/rtf', rtf.subarray(0, -1))).status, 415);
  assert.equal((await fetch(f.origin + original.url, { headers:{ Authorization:'Bearer ' + foreign.token } })).status, 403);
  const backup = await fetch(`${f.origin}/api/projects/${session.project.id}/export`, { headers });
  assert.equal(backup.status, 200);
  const zip = await backup.blob(), local = await readProjectBackup(zip);
  assert.equal(local.assets.length, 3 + wordVariants.length);
  const localDoc = local.assets.find(entry => entry.name === '采购合同.DOC');
  const localDot = local.assets.find(entry => entry.name === '采购模板.DOT');
  const localRtf = local.assets.find(entry => entry.mime === 'application/rtf');
  assert.deepEqual(Buffer.from(await localDoc.blob.arrayBuffer()), source);
  assert.deepEqual(Buffer.from(await localDot.blob.arrayBuffer()), template);
  assert.deepEqual(Buffer.from(await localRtf.blob.arrayBuffer()), rtf);
  const imported = await fetch(`${f.origin}/api/project-imports`, { method:'POST', headers:{ 'Content-Type':'application/zip' }, body:zip });
  const preflight = await imported.json();
  assert.equal(imported.status, 201, JSON.stringify(preflight));
  const commit = await f.json(`/api/project-imports/${preflight.importId}/commit`, { name:'采购合同恢复', password:'new-attachment-editor' }, preflight.token);
  const restored = await commit.json();
  assert.equal(commit.status, 201, JSON.stringify(restored));
  const read = { headers:{ Authorization:`Bearer ${restored.token}` } };
  const list = await fetch(`${f.origin}/api/projects/${restored.project.id}/assets`, read).then(response => response.json());
  assert.equal(list.assets.length, 3 + wordVariants.length);
  for (const [name, bytes] of wordVariants) {
    const localAsset = local.assets.find(asset => asset.name === name);
    assert.deepEqual(Buffer.from(await localAsset.blob.arrayBuffer()), bytes);
    const restoredAsset = list.assets.find(asset => asset.name === name);
    const copy = await fetch(f.origin + restoredAsset.url, read);
    assert.deepEqual(Buffer.from(await copy.arrayBuffer()), bytes);
  }
  const copy = await fetch(f.origin + list.assets.find(entry => entry.name === '采购合同.DOC').url, read);
  assert.equal(copy.headers.get('content-type'), docMime);
  assert.deepEqual(Buffer.from(await copy.arrayBuffer()), source);
  const restoredDot = await fetch(f.origin + list.assets.find(entry => entry.name === '采购模板.DOT').url, read);
  assert.deepEqual(Buffer.from(await restoredDot.arrayBuffer()), template);
  const restoredRtf = await fetch(f.origin + list.assets.find(entry => entry.name === '补充说明.RTF').url, read);
  assert.deepEqual(Buffer.from(await restoredRtf.arrayBuffer()), rtf);
});

test('Keynote attachment upload is private, download-only and byte-identical after ZIP restore', async t => {
  const f = await appFixture(t), session = await f.create('演示附件');
  const file = await keynoteArchive(), source = Buffer.from(await file.arrayBuffer());
  const { blob: plainZip } = await createPortableZip([{ path: 'manual.txt', blob: new Blob(['说明']) }]);
  const rejected = await f.upload(session, '其他资料.key', 'application/zip', plainZip);
  assert.equal(rejected.status, 415);
  const uploaded = await f.upload(session, '演示稿.KEY', 'application/zip', file, true);
  assert.equal(uploaded.status, 201, await uploaded.clone().text());
  const { asset } = await uploaded.json();
  assert.equal(asset.mime, keynoteMime);
  assert.equal((await fetch(f.origin + asset.url)).status, 401);
  const headers = { Authorization: `Bearer ${session.token}` };
  const download = await fetch(`${f.origin}${asset.url}?preview=1`, { headers });
  assert.equal(download.status, 200);
  assert.equal(download.headers.get('content-type'), keynoteMime);
  assert.equal(download.headers.get('x-content-type-options'), 'nosniff');
  assert.match(download.headers.get('content-disposition'), /^attachment; filename="[^"/]+\.key";/u);
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), source);
  const backup = await fetch(`${f.origin}/api/projects/${session.project.id}/export`, { headers });
  assert.equal(backup.status, 200);
  const blob = await backup.blob(), local = await readProjectBackup(blob);
  assert.equal(local.assets.length, 1);
  assert.equal(local.assets[0].mime, keynoteMime);
  assert.deepEqual(Buffer.from(await local.assets[0].blob.arrayBuffer()), source);
  const response = await fetch(`${f.origin}/api/project-imports`, { method: 'POST', headers: { 'Content-Type': 'application/zip' }, body: blob });
  const preflight = await response.json();
  assert.equal(response.status, 201, JSON.stringify(preflight));
  const commit = await f.json(`/api/project-imports/${preflight.importId}/commit`, { name: '演示附件恢复', password: 'new-attachment-editor' }, preflight.token);
  const restored = await commit.json();
  assert.equal(commit.status, 201, JSON.stringify(restored));
  const restoredHeaders = { Authorization: `Bearer ${restored.token}` };
  const listing = await fetch(`${f.origin}/api/projects/${restored.project.id}/assets`, { headers: restoredHeaders }).then(result => result.json());
  assert.equal(listing.assets.length, 1);
  const restoredAsset = await fetch(f.origin + listing.assets[0].url, { headers: restoredHeaders });
  assert.equal(restoredAsset.headers.get('content-type'), keynoteMime);
  assert.deepEqual(Buffer.from(await restoredAsset.arrayBuffer()), source);
});

test('attachments use the existing scoped asset route and forced named downloads', async t => {
  const f = await appFixture(t), session = await f.create('附件验证'), foreign = await f.create('其他工程');
  const sample = await f.upload(session, '合同（最终）.pdf', 'application/pdf', pdf);
  const uploaded = await sample.json();
  assert.equal(sample.status, 201, JSON.stringify(uploaded));
  const { asset } = uploaded, url = f.origin + asset.url;
  assert.equal(asset.mime, 'application/pdf');
  assert.equal((await fetch(url)).status, 401);
  assert.equal((await fetch(url, { headers: { Authorization: `Bearer ${foreign.token}` } })).status, 403);
  const read = await f.json(`/api/projects/${session.project.id}/join`, { role: 'reader', password: 'attachment-reader-123', nickname: '测试读者' });
  assert.equal(read.status, 200);
  const reader = await read.json();
  const request = (target, options = {}) => fetch(f.origin + target, { ...options, headers: { Authorization: `Bearer ${reader.token}`, ...options.headers } });
  const download = await request(asset.url);
  assert.equal(download.status, 200);
  assert.equal(download.headers.get('x-content-type-options'), 'nosniff');
  assert.match(download.headers.get('content-disposition'), /^attachment; filename="[^"/]+\.pdf"; filename\*=UTF-8''/);
  assert.equal(decodeURIComponent(download.headers.get('content-disposition').split("UTF-8''")[1]), '合同（最终）.pdf');
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), pdf);
  assert.equal((await fetch(`${url}?preview=1`)).status, 401);
  assert.equal((await fetch(`${url}?preview=1`, { headers: { Authorization: `Bearer ${foreign.token}` } })).status, 403);
  const preview = await request(`${asset.url}?preview=1`, { headers: { Range: 'bytes=0-3' } });
  assert.equal(preview.status, 206);
  assert.equal(preview.headers.get('content-type'), 'application/pdf');
  assert.match(preview.headers.get('content-disposition'), /^inline;/);
  assert.equal(await preview.text(), '%PDF');
  assert.match((await request(`${asset.url}?preview=1&download=1`, { method: 'HEAD' })).headers.get('content-disposition'), /^attachment;/);
  const range = await request(`${asset.url}?download=1`, { headers: { Range: 'bytes=0-3' } });
  assert.equal(range.status, 206);
  assert.equal(await range.text(), '%PDF');
  const image = await f.upload(session, '预览.png', 'image/png', png).then(response => response.json());
  assert.match((await request(image.asset.url, { method: 'HEAD' })).headers.get('content-disposition'), /^inline;/);
  assert.match((await request(`${image.asset.url}?download=1`, { method: 'HEAD' })).headers.get('content-disposition'), /^attachment;/);
  const textFile = await f.upload(session, '记录.txt', 'text/plain', '附件正文').then(response => response.json());
  assert.match((await request(`${textFile.asset.url}?preview=1`, { method: 'HEAD' })).headers.get('content-disposition'), /^attachment;/);
  assert.equal((await f.upload(reader, '字.txt', 'text/plain', '读者不可上传')).status, 403);
});

test('Office attachment formats are verified and preserve their MIME and bytes through backup', async t => {
  const f = await appFixture(t), session = await f.create('格式验证');
  const documents = await Promise.all(Object.keys(types).map(type => office(type)));
  for (const [index, extension] of Object.keys(types).entries()) {
    const { mime, bytes } = documents[index];
    const response = await f.upload(session, `文件.${extension}`, mime, bytes);
    assert.equal(response.status, 201, await response.text());
  }
  const workbook = legacyWorkbook('biff8');
  const legacy = await f.upload(session, '材料清单.XLS', 'application/octet-stream', workbook);
  assert.equal(legacy.status, 201, await legacy.clone().text());
  const { asset: legacyAsset } = await legacy.json();
  assert.equal(legacyAsset.mime, xlsMime);
  const legacyDownload = await fetch(`${f.origin}${legacyAsset.url}?preview=1`, { headers: { Authorization: `Bearer ${session.token}` } });
  assert.equal(legacyDownload.headers.get('content-type'), xlsMime);
  assert.match(legacyDownload.headers.get('content-disposition'), /^attachment; filename="[^"/]+\.xls";/u);
  assert.deepEqual(Buffer.from(await legacyDownload.arrayBuffer()), workbook);
  const presentation = makeLegacyPptFixture();
  const uploadedPresentation = await f.upload(session, '采购计划.PPT', 'application/octet-stream', presentation, true);
  assert.equal(uploadedPresentation.status, 201, await uploadedPresentation.clone().text());
  const { asset: pptAsset } = await uploadedPresentation.json();
  assert.equal(pptAsset.mime, pptMime);
  const pptDownload = await fetch(`${f.origin}${pptAsset.url}?preview=1`, { headers: { Authorization: `Bearer ${session.token}` } });
  assert.equal(pptDownload.headers.get('content-type'), pptMime);
  assert.match(pptDownload.headers.get('content-disposition'), /^attachment; filename="[^"/]+\.ppt";/u);
  assert.deepEqual(Buffer.from(await pptDownload.arrayBuffer()), presentation);
  assert.equal(await verifyProjectAssetBlob(new Blob([presentation]), pptMime), true);
  const legacyVariants = [
    ['材料模板.XLT', xlsMime, workbook],
    ['WPS 材料.ET', xlsMime, workbook],
    ['WPS 材料模板.ETT', xlsMime, workbook],
    ['演示模板.POT', pptMime, presentation],
    ['采购放映.PPS', pptMime, presentation],
    ['WPS 演示.DPS', pptMime, makeLegacyPptFixture({ currentUserLayout:'multibyte' })],
    ['WPS 演示模板.DPT', pptMime, makeLegacyPptFixture({ currentUserLayout:'padded' })],
  ];
  for (const [name, mime, bytes] of legacyVariants) {
    const response = await f.upload(session, name, 'application/octet-stream', bytes);
    assert.equal(response.status, 201, await response.clone().text());
    const { asset } = await response.json();
    assert.equal(asset.mime, mime);
    const download = await fetch(f.origin + asset.url, { headers: { Authorization: `Bearer ${session.token}` } });
    const disposition = download.headers.get('content-disposition');
    assert.match(disposition, new RegExp(`^attachment; filename="[^"]+\\.${name.split('.').at(-1).toLowerCase()}";`));
    assert.equal(decodeURIComponent(disposition.split("UTF-8''")[1]), name);
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), bytes);
  }
  const text = await f.upload(session, '项目清单.csv', xlsMime, '类型,数量\n资料,3\n', true);
  assert.equal(text.status, 201, await text.text());
  const generic = (await createPortableZip([{ path: 'manual.txt', blob: new Blob(['说明']) }])).blob;
  const zipped = await f.upload(session, '其他资料.zip', 'application/zip', generic);
  assert.equal(zipped.status, 201, await zipped.text());
  const mislabelled = await office('docx', 'application/vnd.ms-word.document.macroEnabled.main+xml');
  for (const [name, mime, bytes] of [
    ['伪造.docx', types.docx[0], generic], ['伪造.xlsx', types.xlsx[0], documents[0].bytes],
    ['宏.docx', types.docx[0], mislabelled.bytes], ['伪造.pdf', 'application/pdf', '%PDF-1.7\n'],
    ['伪造.xls', xlsMime, documents[1].bytes], ['网页.xls', xlsMime, '<table><tr><td>材料</td></tr></table>'],
    ['工作簿.ppt', pptMime, workbook], ['新格式.ppt', pptMime, documents[2].bytes], ['演示.xls', xlsMime, presentation],
    ['演示.xlt', xlsMime, presentation], ['工作簿.pot', pptMime, workbook], ['假放映.pps', 'text/plain', '文字'],
    ['演示.et', xlsMime, presentation], ['新格式.ett', xlsMime, documents[1].bytes],
    ['工作簿.dps', pptMime, workbook], ['新格式.dpt', pptMime, documents[2].bytes],
    ['二进制.txt', 'text/plain', Buffer.from([0, 0xff, 0xc0])], ['页面.html', 'text/html', '<h1>无效</h1>'],
  ]) assert.equal((await f.upload(session, name, mime, bytes)).status, 415, name);
  const backup = await fetch(`${f.origin}/api/projects/${session.project.id}/export`, { headers: { Authorization: `Bearer ${session.token}` } });
  assert.equal(backup.status, 200);
  const blob = await backup.blob(), local = await readProjectBackup(blob);
  assert.deepEqual(new Set(local.assets.map(asset => asset.mime)), new Set([...Object.values(types).map(([mime]) => mime), xlsMime, pptMime, 'text/csv', 'application/zip']));
  const localWorkbook = local.assets.find(asset => asset.name === '材料清单.XLS');
  assert.deepEqual(Buffer.from(await localWorkbook.blob.arrayBuffer()), workbook);
  const localPresentation = local.assets.find(asset => asset.name === '采购计划.PPT');
  assert.deepEqual(Buffer.from(await localPresentation.blob.arrayBuffer()), presentation);
  const upload = await fetch(`${f.origin}/api/project-imports`, { method: 'POST', headers: { 'Content-Type': 'application/zip' }, body: blob });
  const preflight = await upload.json();
  assert.equal(upload.status, 201, JSON.stringify(preflight));
  const commit = await f.json(`/api/project-imports/${preflight.importId}/commit`, { name: '附件恢复', nickname: '测试者', password: 'new-attachment-editor' }, preflight.token);
  const restored = await commit.json();
  assert.equal(commit.status, 201, JSON.stringify(restored));
  const listing = await fetch(`${f.origin}/api/projects/${restored.project.id}/assets`, { headers: { Authorization: `Bearer ${restored.token}` } }).then(response => response.json());
  assert.equal(listing.assets.length, 7 + legacyVariants.length);
  const docx = listing.assets.find(asset => asset.name === '文件.docx');
  const bytes = await fetch(f.origin + docx.url, { headers: { Authorization: `Bearer ${restored.token}` } }).then(response => response.arrayBuffer());
  assert.deepEqual(Buffer.from(bytes), documents[0].bytes);
  const restoredWorkbook = listing.assets.find(asset => asset.name === '材料清单.XLS');
  const legacyBytes = await fetch(f.origin + restoredWorkbook.url, { headers: { Authorization: `Bearer ${restored.token}` } }).then(response => response.arrayBuffer());
  assert.deepEqual(Buffer.from(legacyBytes), workbook);
  const restoredPpt = listing.assets.find(asset => asset.name === '采购计划.PPT');
  const pptBytes = await fetch(f.origin + restoredPpt.url, { headers: { Authorization: `Bearer ${restored.token}` } }).then(response => response.arrayBuffer());
  assert.deepEqual(Buffer.from(pptBytes), presentation);
  for (const [name, mime, bytes] of legacyVariants) {
    const restoredAsset = listing.assets.find(asset => asset.name === name);
    assert.equal(restoredAsset?.mime, mime);
    const download = await fetch(f.origin + restoredAsset.url, { headers: { Authorization: `Bearer ${restored.token}` } });
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), bytes);
  }
});

test('local .xls accepts compound workbooks and raw legacy worksheets', async () => {
  const variants = ['biff2', 'biff3', 'biff4', 'biff5', 'biff8'];
  for (const bookType of variants) {
    assert.equal(await verifyProjectAssetBlob(new Blob([legacyWorkbook(bookType)]), xlsMime), true, bookType);
  }
  const rows = Array.from({ length: 400 }, (_, index) => [`材料 ${index}`, index]);
  assert.equal(await verifyProjectAssetBlob(new Blob([legacyWorkbook('biff8', rows)]), xlsMime), true);
});

test('local .xls verifies the sheet boundaries of a BIFF4 multi-sheet workbook', async () => {
  function record(id, data = Buffer.alloc(0)) {
    const header = Buffer.alloc(4);
    header.writeUInt16LE(id, 0);
    header.writeUInt16LE(data.length, 2);
    return Buffer.concat([header, data]);
  }
  const worksheets = [['One', 42], ['Two', 84]].map(([name, value]) => {
    const worksheet = legacyWorkbook('biff4', [[value]]);
    const nameBytes = Buffer.concat([Buffer.from([name.length]), Buffer.from(name)]);
    const length = Buffer.alloc(4);
    length.writeUInt32LE(worksheet.length);
    return { nameRecord: record(0x0085, nameBytes), header: record(0x008f, Buffer.concat([length, nameBytes])), worksheet };
  });
  const globalsBof = Buffer.from(worksheets[0].worksheet.subarray(0, 10));
  globalsBof.writeUInt16LE(0x0100, 6);
  const firstSheet = Buffer.alloc(4);
  const firstSheetOffset = globalsBof.length + 8 + worksheets.reduce((total, sheet) => total + sheet.nameRecord.length, 0);
  firstSheet.writeUInt32LE(firstSheetOffset);
  const workspace = Buffer.concat([
    globalsBof, record(0x008e, firstSheet), ...worksheets.map(sheet => sheet.nameRecord),
    ...worksheets.flatMap(sheet => [sheet.header, sheet.worksheet]), record(0x000a),
  ]);
  assert.equal(await verifyProjectAssetBlob(new Blob([workspace]), xlsMime), true);
  const incorrectOffset = Buffer.from(workspace);
  incorrectOffset.writeUInt32LE(firstSheetOffset + 1, globalsBof.length + 4);
  const incorrectLength = Buffer.from(workspace);
  incorrectLength.writeUInt32LE(worksheets[0].worksheet.length + 1, firstSheetOffset + 4);
  const macroSheet = Buffer.from(workspace);
  macroSheet.writeUInt16LE(0x0040, firstSheetOffset + worksheets[0].header.length + 6);
  for (const candidate of [incorrectOffset, incorrectLength, macroSheet]) {
    assert.equal(await verifyProjectAssetBlob(new Blob([candidate]), xlsMime), false);
  }
});

test('local .xls rejects lookalike compound files and workbooks with macro or encryption markers', async () => {
  const workbook = legacyWorkbook('biff8');
  const parsed = CFB.read(workbook, { type: 'buffer' });
  const { content: workbookStream } = CFB.find(parsed, '/Workbook');
  const macroStorage = compoundFile([['Workbook', workbookStream], ['_VBA_PROJECT_CUR/VBA/dir', Buffer.from('placeholder')]]);
  const raw = legacyWorkbook('biff4');
  const macroSheet = Buffer.from(raw);
  macroSheet.writeUInt16LE(0x0040, 6);
  const filePassRecord = Buffer.from([0x2f, 0, 4, 0, 0, 0, 0, 0]);
  const encrypted = Buffer.concat([raw.subarray(0, 10), filePassRecord, raw.subarray(10)]);
  for (const [name, candidate] of [
    ['Word compound file', compoundFile([['WordDocument', Buffer.from('other Office file')]])],
    ['nested workbook', compoundFile([['Embedded/Workbook', workbookStream]])],
    ['wrong Workbook stream', compoundFile([['Workbook', Buffer.from('<html>not a workbook</html>')]])],
    ['truncated compound workbook', workbook.subarray(0, -1)],
    ['truncated raw worksheet', raw.subarray(0, -1)],
    ['VBA storage', macroStorage], ['macro sheet', macroSheet], ['FilePass record', encrypted],
  ]) assert.equal(await verifyProjectAssetBlob(new Blob([candidate]), xlsMime), false, name);
});

test('legacy PPT accepts the multibyte and zero-padded Current User layouts used by WPS', async () => {
  for (const currentUserLayout of ['multibyte', 'padded']) {
    const data = makeLegacyPptFixture({ currentUserLayout });
    assert.equal(await verifyProjectAssetBlob(new Blob([data]), pptMime), true, currentUserLayout);
  }
});

test('legacy PPT validation rejects wrong families, malformed streams and protected presentations', async () => {
  const valid = makeLegacyPptFixture();
  const parsed = CFB.read(valid, { type: 'buffer' });
  const docStream = CFB.find(parsed, '/PowerPoint Document').content;
  const currentUser = CFB.find(parsed, '/Current User').content;
  const encryptedUser = Buffer.from(currentUser);
  encryptedUser.writeUInt32LE(0xf3d1c4df, 12);
  const paddedUser = Buffer.concat([currentUser, Buffer.alloc(4096 - currentUser.length)]);
  paddedUser[4095] = 1;
  const streams = [['PowerPoint Document', docStream], ['Current User', currentUser]];
  for (const [name, candidate] of [
    ['Word compound file', compoundFile([['WordDocument', Buffer.from('other Office file')]])],
    ['mixed Office families', compoundFile([...streams, ['WordDocument', Buffer.from('other Office file')]])],
    ['Windows executable signature', Buffer.from('MZ program')],
    ['fake document stream', compoundFile([['PowerPoint Document', Buffer.from('not a presentation')], streams[1]])],
    ['missing Current User stream', compoundFile([streams[0]])],
    ['truncated PPT container', valid.subarray(0, -1)],
    ['VBA storage', compoundFile([...streams, ['_VBA_PROJECT_CUR/VBA/dir', Buffer.from('placeholder')]])],
    ['encrypted presentation', compoundFile([streams[0], ['Current User', encryptedUser]])],
    ['nonzero storage padding', compoundFile([streams[0], ['Current User', paddedUser]])],
    ['incomplete UTF-16 code unit', compoundFile([streams[0], ['Current User', currentUser.subarray(0, -1)]])],
  ]) assert.equal(await verifyProjectAssetBlob(new Blob([candidate]), pptMime), false, name);
});

test('original electronic invoice XML stays download-only, scoped and byte-identical in a backup', async t => {
  const f = await appFixture(t), session = await f.create('发票附件');
  const source = '<?xml version="1.0" encoding="UTF-8"?><EInvoice><Header><EInvoiceTag>SWEI4100</EInvoiceTag></Header>'
    + '<EInvoiceData><BasicInformation/><BuyerInformation><BuyerName>示例公司</BuyerName></BuyerInformation></EInvoiceData>'
    + '<TaxSupervisionInfo><InvoiceNumber>01234567890123456789</InvoiceNumber></TaxSupervisionInfo></EInvoice>';
  const bytes = Buffer.from(source);
  const uploaded = await f.upload(session, '数电发票.xml', 'text/xml', bytes);
  assert.equal(uploaded.status, 201, await uploaded.clone().text());
  const { asset } = await uploaded.json();
  assert.equal(asset.mime, 'application/xml');
  const headers = { Authorization: `Bearer ${session.token}` };
  assert.equal((await fetch(f.origin + asset.url)).status, 401);
  const downloaded = await fetch(`${f.origin}${asset.url}?preview=1`, { headers });
  assert.match(downloaded.headers.get('content-disposition'), /^attachment; filename="[^"/]+\.xml";/u);
  assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), bytes);
  assert.equal(await verifyProjectAssetBlob(new Blob([bytes]), asset.mime), true);
  for (const value of ['<html><body>页面</body></html>', '<!DOCTYPE EInvoice SYSTEM "https://example.invalid/invoice.dtd">' + source]) {
    assert.equal((await f.upload(session, '错误.xml', 'application/xml', value)).status, 415);
    assert.equal(await verifyProjectAssetBlob(new Blob([value]), asset.mime), false);
  }
  assert.equal((await f.upload(session, '超限.xml', 'application/octet-stream', Buffer.alloc(2 * 1024 * 1024 + 1))).status, 413);
  const backup = await fetch(`${f.origin}/api/projects/${session.project.id}/export`, { headers });
  assert.equal(backup.status, 200);
  const backupZip = await backup.blob();
  const local = await readProjectBackup(backupZip);
  assert.equal(local.assets.length, 1);
  assert.equal(local.assets[0].mime, asset.mime);
  assert.deepEqual(new Uint8Array(await local.assets[0].blob.arrayBuffer()), new Uint8Array(bytes));
  const importResponse = await fetch(`${f.origin}/api/project-imports`, { method: 'POST', headers: { 'Content-Type': 'application/zip' }, body: backupZip });
  const prepared = await importResponse.json();
  assert.equal(importResponse.status, 201, JSON.stringify(prepared));
  const commit = await f.json(`/api/project-imports/${prepared.importId}/commit`, { name: '发票恢复', nickname: '测试者', password: 'new-attachment-editor' }, prepared.token);
  const restored = await commit.json();
  assert.equal(commit.status, 201, JSON.stringify(restored));
  const restoredHeaders = { Authorization: `Bearer ${restored.token}` };
  const { assets } = await fetch(`${f.origin}/api/projects/${restored.project.id}/assets`, { headers: restoredHeaders }).then(response => response.json());
  const restoredFile = await fetch(f.origin + assets[0].url, { headers: restoredHeaders });
  assert.deepEqual(Buffer.from(await restoredFile.arrayBuffer()), bytes);
});

test('complete ZIP copies typed attachment refs and rehydrates local bytes under new server IDs', async t => {
  const f = await appFixture(t);
  const id = `a_${'7'.repeat(32)}`, url = `local-asset:${id}?v=1#合同`;
  const project = renderFixture(), blob = new Blob([pdf], { type: 'application/pdf' });
  const attached = { url, name: '合同（定稿）.pdf', mime: blob.type, size: blob.size };
  const external = { url: 'https://example.invalid/handbook', name: '云端文件' };
  const unknown = `local-asset:a_${'8'.repeat(32)}`;
  project.resources = [{ id: 'r_items', type: 'smartTable', name: '附件资料', smartTable: { version: 1, activeTableId: 'files', tables: [{
    id: 'files', title: '附件', fields: [{ id: 'media', title: '图片和附件', type: 'attachment', defaultValue: [attached] }],
    records: [{ id: 'stored', values: { media: [attached, external] } }], views: [{ id: 'grid', title: '表格', type: 'grid' }],
  }] } }];
  const source = validateProject(project), table = value => value.resources[0].smartTable.tables[0];
  const withForeignRef = structuredClone(source);
  table(withForeignRef).records[0].values.media[0].url = `/api/projects/PFOREIGN/assets/${id}`;
  assert.throws(() => validateProject(withForeignRef), /其他项目|跨项目/);
  const missing = structuredClone(source);
  table(missing).records[0].values.media[0].url = unknown;
  const assets = [{ id, name: attached.name, mime: blob.type, size: blob.size, blob }];
  await assert.rejects(prepareLocalBackup({ project: missing, assets }), /缺少引用的媒体/);
  const backup = await prepareLocalBackup({ project: source, assets }, { fetchImpl: () => assert.fail('remote links must never be fetched') });
  const local = await readProjectBackup(backup.blob);
  assert.deepEqual(local.project, source);
  assert.equal(local.assets[0].name, attached.name);
  assert.deepEqual(local.manifest.externalReferences, [{ url: external.url, reason: 'external-http' }]);
  const upload = await fetch(`${f.origin}/api/project-imports`, { method: 'POST', headers: { 'Content-Type': 'application/zip' }, body: backup.blob });
  const prepared = await upload.json();
  assert.equal(upload.status, 201, JSON.stringify(prepared));
  const commit = await f.json(`/api/project-imports/${prepared.importId}/commit`, { name: '恢复合同', nickname: '测试者', password: 'new-attachment-editor' }, prepared.token);
  const restored = await commit.json();
  assert.equal(commit.status, 201, JSON.stringify(restored));
  const saved = table(restored.project).records[0].values.media;
  assert.equal(saved[0].name, attached.name);
  assert.ok(saved[0].url.startsWith(`/api/projects/${restored.project.id}/assets/a_`));
  assert.ok(saved[0].url.endsWith('?v=1#合同'));
  assert.equal(table(restored.project).fields[0].defaultValue[0].url, saved[0].url);
  assert.deepEqual(saved[1], external);
  const download = await fetch(f.origin + projectAssetDownloadUrl(saved[0].url), { headers: { Authorization: `Bearer ${restored.token}` } });
  assert.equal(download.status, 200);
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), pdf);
});

test('complete ZIP rehomes original images and typed watermark logos without interpreting literal caption text', async t => {
  const f = await appFixture(t), project = renderFixture();
  const blob = new Blob([png], { type: 'image/png' });
  const asset = (digit, name) => ({ id: `a_${digit.repeat(32)}`, name, mime: blob.type, size: blob.size, blob });
  const input = [asset('1', '原图.png'), asset('2', '模板标志.png'), asset('3', '快照标志.png')];
  const attachment = ({ id, name, mime, size }) => ({ url: `local-asset:${id}`, name, mime, size });
  const [original, configuredLogo, existingLogo] = input.map(attachment);
  const literal = `/api/projects/${project.id}/assets/a_${'4'.repeat(32)}`;
  const watermark = { title: literal, background: '#FFFFFF', opacity: 33 };
  const receipt = { ...watermark, rows: [
    { kind: 'attendanceTime', label: '上传时间', value: '2026-11-23T10:47:00' },
    { label: '固定值', value: literal },
  ], logo: existingLogo };
  const settings = { ...watermark, preset: 'general', fields: [{ type: 'time' }], logo: configuredLogo };
  project.resources = [{ id: 'r_items', type: 'smartTable', name: '带水印的附件', smartTable: { version: 1, activeTableId: 'files', tables: [{
    id: 'files', title: '资料', fields: [{ id: 'files', title: '图片和附件', type: 'attachment', attachmentSettings: { display: 'thumbnail', cameraOnly: false, watermark: settings } }],
    records: [{ id: 'stored', values: { files: [{ ...original, watermark: receipt }] } }], views: [{ id: 'grid', title: '表格', type: 'grid' }],
  }] } }];
  const table = value => value.resources[0].smartTable.tables[0];
  const source = validateProject(project);
  assert.deepEqual(new Set(smartTableMediaReferences(source)), new Set([original.url, configuredLogo.url, existingLogo.url]));
  assert.deepEqual([...smartDocumentAttachmentItems(source.resources[0].smartTable)].map(item => item.url), [original.url]);
  assert.equal(referencedAssetIds(source, f.origin).has(`a_${'4'.repeat(32)}`), false);
  const foreign = structuredClone(source);
  table(foreign).fields[0].attachmentSettings.watermark.logo.url = `/api/projects/PFOREIGN/assets/${input[1].id}`;
  assert.throws(() => validateProject(foreign), /其他项目|跨项目/);
  await assert.rejects(prepareLocalBackup({ project: source, assets: input.slice(0, 2) }), /缺少引用的媒体/);
  const backup = await prepareLocalBackup({ project: source, assets: input }, { fetchImpl: () => assert.fail('captions must never be fetched') });
  const local = await readProjectBackup(backup.blob);
  assert.deepEqual(local.project, source);
  const upload = await fetch(`${f.origin}/api/project-imports`, { method: 'POST', headers: { 'Content-Type': 'application/zip' }, body: backup.blob });
  const prepared = await upload.json();
  assert.equal(upload.status, 201, JSON.stringify(prepared));
  const commit = await f.json(`/api/project-imports/${prepared.importId}/commit`, { name: '恢复水印', nickname: '测试者', password: 'new-watermark-editor' }, prepared.token);
  const restored = await commit.json();
  assert.equal(commit.status, 201, JSON.stringify(restored));
  const reopened = table(restored.project), file = reopened.records[0].values.files[0];
  const template = reopened.fields[0].attachmentSettings.watermark;
  assert.deepEqual([template.title, file.watermark.title, file.watermark.rows], [literal, literal, receipt.rows]);
  for (const item of [file, template.logo, file.watermark.logo]) {
    assert.ok(item.url.startsWith(`/api/projects/${restored.project.id}/assets/a_`));
    const result = await fetch(f.origin + projectAssetDownloadUrl(item.url), { headers: { Authorization: `Bearer ${restored.token}` } });
    assert.equal(result.status, 200);
    assert.deepEqual(Buffer.from(await result.arrayBuffer()), png);
  }
});

test('complete ZIP preserves rich-text mentions and lists document targets as unfetched external links', async () => {
  const project = renderFixture();
  const target = 'https://example.invalid/handbook?chapter=2#notes';
  const note = { format: 'wenshu-rich-text', nodes: [{ tag: 'p', children: [
    { tag: 'mention', kind: 'person', target: 'p-1', label: '周文' },
    { tag: 'mention', kind: 'date', target: '2028-02-29', label: '2028-02-29' },
    { tag: 'mention', kind: 'document', target, label: '团队手册' },
    'https://example.invalid/literal',
  ] }] };
  project.resources = [{ id: 'r_notes', type: 'smartTable', name: '备注', smartTable: { version: 1, activeTableId: 'notes', tables: [{
    id: 'notes', title: '备注', fields: [{ id: 'note', title: '正文', type: 'richText', defaultValue: note }],
    records: [{ id: 'stored', values: { note } }], views: [{ id: 'grid', title: '表格', type: 'grid' }],
  }] } }];
  const backup = await prepareLocalBackup({ project }, { fetchImpl: () => assert.fail('remote links must never be fetched') });
  const restored = await readProjectBackup(backup.blob);
  const table = restored.project.resources[0].smartTable.tables[0];
  assert.deepEqual(table.records[0].values.note, note);
  assert.deepEqual(table.fields[0].defaultValue, note);
  assert.deepEqual(restored.manifest.externalReferences.filter(reference => reference.url.includes('example.invalid')),
    [{ url: target, reason: 'external-http' }]);
});

test('document attachment candidates come from attachment fields, not rich-text mention destinations', () => {
  const defaultFile = { url: 'https://example.invalid/default', name: '默认文件' };
  const recordFile = { url: 'https://example.invalid/record', name: '记录文件' };
  const mention = { tag: 'mention', kind: 'document', target: 'https://example.invalid/mentioned', label: '提及文件' };
  const document = { tables: [{
    fields: [{ id: 'files', type: 'attachment', defaultValue: [defaultFile] }, { id: 'note', type: 'richText' }],
    records: [{ values: { files: [recordFile], note: { format: 'wenshu-rich-text', nodes: [mention] } } }],
  }] };
  assert.deepEqual([...smartDocumentAttachmentItems(document)], [defaultFile, recordFile]);
});

test('common audio and QuickTime formats require their expected byte signatures', async () => {
  const wave = Buffer.alloc(46);
  wave.write('RIFF'); wave.writeUInt32LE(38, 4); wave.write('WAVEfmt ', 8);
  wave.writeUInt32LE(16, 16); wave.writeUInt16LE(1, 20); wave.writeUInt16LE(1, 22);
  wave.writeUInt32LE(8000, 24); wave.writeUInt32LE(16000, 28); wave.writeUInt16LE(2, 32); wave.writeUInt16LE(16, 34);
  wave.write('data', 36); wave.writeUInt32LE(2, 40);
  const mp3 = Buffer.alloc(417); mp3.set([0xff, 0xfb, 0x90, 0x64]);
  const flac = Buffer.alloc(43); flac.write('fLaC'); flac.set([0x80, 0, 0, 34], 4);
  const mov = Buffer.from('0000001466747970717420200000000071742020', 'hex');
  for (const [format, bytes] of [['audio/wav', wave], ['audio/mpeg', mp3], ['audio/flac', flac], ['video/quicktime', mov]]) {
    assert.equal(await verifyProjectAssetBlob(new Blob([bytes]), format), true, format);
    assert.equal(await verifyProjectAssetBlob(new Blob([png]), format), false, format);
  }
});
