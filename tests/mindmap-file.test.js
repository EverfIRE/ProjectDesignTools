import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deflateRawSync, inflateRawSync, constants as zlibConstants } from 'node:zlib';
import { parseMindmapFile, MINDMAP_LIMITS, MindmapImportError } from '../public/core/mindmap-import.js';
import { validateDeflate } from '../public/core/mindmap-deflate.js';
import { applyOperations } from '../public/core/operations.js';
const fixture = name => readFileSync(new URL(`./fixtures/mindmap/${name}`, import.meta.url));
const crc32 = bytes => { let crc = 0xffffffff; for (const value of bytes) { crc ^= value; for (let n = 0; n < 8; n++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1)); } return (crc ^ 0xffffffff) >>> 0; };
function zip(entries) {
  const locals = [], records = []; let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name), content = Buffer.from(entry.content || ''), method = entry.method ?? 8;
    const compressed = entry.compressed || (method === 8 ? deflateRawSync(content) : content), crc = entry.crc ?? crc32(content), flags = entry.flags ?? 0x800;
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50); local.writeUInt16LE(20, 4); local.writeUInt16LE(flags, 6); local.writeUInt16LE(method, 8); local.writeUInt32LE(flags & 8 ? 0 : crc, 14); local.writeUInt32LE(flags & 8 ? 0 : compressed.length, 18); local.writeUInt32LE(flags & 8 ? 0 : entry.size ?? content.length, 22); local.writeUInt16LE(name.length, 26);
    const descriptor = flags & 8 ? Buffer.alloc(16) : Buffer.alloc(0);
    if (descriptor.length) { descriptor.writeUInt32LE(0x08074b50); descriptor.writeUInt32LE(crc, 4); descriptor.writeUInt32LE(compressed.length, 8); descriptor.writeUInt32LE(entry.size ?? content.length, 12); }
    const record = Buffer.alloc(46); record.writeUInt32LE(0x02014b50); record.writeUInt16LE(20, 4); record.writeUInt16LE(20, 6); record.writeUInt16LE(flags, 8); record.writeUInt16LE(method, 10); record.writeUInt32LE(crc, 16); record.writeUInt32LE(compressed.length, 20); record.writeUInt32LE(entry.size ?? content.length, 24); record.writeUInt16LE(name.length, 28); record.writeUInt32LE(entry.external ?? 0, 38); record.writeUInt32LE(offset, 42);
    locals.push(local, name, compressed, descriptor); records.push(record, name); offset += local.length + name.length + compressed.length + descriptor.length;
  }
  const central = Buffer.concat(records), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(central.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, central, end]);
}
async function rejected(bytes, code) {
  await assert.rejects(parseMindmapFile(bytes, { filename: 'test.xmind' }), error => error instanceof MindmapImportError && error.code === code);
}
function valid(result) {
  const project = { id: 'P123456', name: '测试', revision: 0, createdAt: '2026-11-03T00:00:00.000Z', updatedAt: '2026-11-03T00:00:00.000Z', documents: [{ id: 'original', name: '原图', mode: 'graph', source: '', graph: { direction: 'LR', nodes: [], edges: [], groups: [] } }] };
  const applied = applyOperations(project, result.documents.map(document => ({ kind: 'doc:add', document })));
  assert.equal(applied.documents.length, result.documents.length + 1);
}

test('modern and legacy XMind archives: stored/deflate, descriptor, and content.json preference', async () => {
  const modern = await parseMindmapFile(zip([{ name: 'content.json', content: fixture('modern.json') }, { name: 'content.xml', content: '<bad xml' }, { name: 'resources/picture.png', content: 'not imported' }]), { filename: '现代.xmind' });
  valid(modern); assert.equal(modern.format, 'xmind-json'); assert.equal(modern.stats.documents, 2); assert.ok(modern.warnings.some(w => w.code === 'ARCHIVE_RESOURCES_NOT_IMPORTED'));
  const legacy = await parseMindmapFile(zip([{ name: 'content.xml', content: fixture('legacy.xml'), method: 0 }]), { filename: '旧版.xmind' });
  valid(legacy); assert.equal(legacy.format, 'xmind-xml');
  const descriptor = await parseMindmapFile(zip([{ name: 'content.json', content: fixture('modern.json'), flags: 0x808 }]), { filename: 'descriptor.xmind' }); valid(descriptor);
});

test('file supports exact ArrayBuffer view, Blob, UTF-16 XML, and injected raw inflater', async () => {
  const bytes = zip([{ name: 'content.json', content: fixture('modern.json') }]), padded = Buffer.concat([Buffer.from('padding'), bytes, Buffer.from('padding')]);
  valid(await parseMindmapFile(new Uint8Array(padded.buffer, padded.byteOffset + 7, bytes.length), { filename: 'view.xmind' }));
  valid(await parseMindmapFile(new Blob([fixture('sample.opml')]), { filename: 'outline.opml' }));
  const xml = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(fixture('legacy.xml').toString(), 'utf16le')]); valid(await parseMindmapFile(xml, { filename: 'legacy.xml' }));
  let called = false;
  valid(await parseMindmapFile(bytes, { filename: 'injected.xmind', inflateRaw: async (data, options) => { called = true; assert.equal(options.expectedSize, fixture('modern.json').length); assert.ok(options.maxOutputBytes <= MINDMAP_LIMITS.expandedBytes); return inflateRawSync(data, { maxOutputLength: options.maxOutputBytes }); } }));
  assert.ok(called);
});

test('ZIP rejects traversal, absolute/windows paths, duplicates, ambiguous casing and symlinks', async () => {
  for (const name of ['../content.json', '/content.json', 'C:/content.json', 'a\\content.json', 'a/../content.json', 'a//content.json']) await rejected(zip([{ name, content: fixture('modern.json') }]), 'ZIP_UNSAFE_PATH');
  await rejected(zip([{ name: 'content.json', content: fixture('modern.json') }, { name: 'content.json', content: '{}' }]), 'ZIP_DUPLICATE_ENTRY');
  await rejected(zip([{ name: 'content.json', content: fixture('modern.json') }, { name: 'CONTENT.JSON', content: '{}' }]), 'ZIP_DUPLICATE_ENTRY');
  await rejected(zip([{ name: 'content.json', content: fixture('modern.json'), external: 0xa1ff0000 }]), 'ZIP_SYMLINK_UNSUPPORTED');
});

test('ZIP validates CRC for every entry including unused resources and detects corrupt streams', async () => {
  await rejected(zip([{ name: 'content.json', content: fixture('modern.json'), crc: 123 }]), 'ZIP_CRC_MISMATCH');
  await rejected(zip([{ name: 'content.json', content: fixture('modern.json') }, { name: 'resources/a', content: 'attachment', crc: 123 }]), 'ZIP_CRC_MISMATCH');
  await rejected(zip([{ name: 'content.json', content: '{}', compressed: Buffer.from([255, 255]) }]), 'ZIP_INVALID_DEFLATE');
  await rejected(zip([{ name: 'content.json', content: fixture('modern.json'), compressed: Buffer.concat([deflateRawSync(fixture('modern.json')), Buffer.from([0, 1, 2])]) }]), 'ZIP_INVALID_DEFLATE');
});

test('ZIP rejects encryption, unsupported methods, zip64, truncation and mismatched headers', async () => {
  await rejected(zip([{ name: 'content.json', content: '{}', flags: 0x801 }]), 'ZIP_ENCRYPTED');
  await rejected(zip([{ name: 'content.json', content: '{}', method: 99 }]), 'ZIP_COMPRESSION_UNSUPPORTED');
  const zip64 = zip([{ name: 'content.json', content: '{}' }]); zip64.writeUInt16LE(65535, zip64.length - 14); await rejected(zip64, 'ZIP64_UNSUPPORTED');
  await rejected(zip([{ name: 'content.json', content: '{}' }]).subarray(0, 32), 'INVALID_ZIP');
  const mismatch = zip([{ name: 'content.json', content: fixture('modern.json') }]); mismatch[30] = 120; await rejected(mismatch, 'ZIP_HEADER_MISMATCH');
});

test('ZIP enforces compressed, entry, expansion, ratio and actual output limits', async () => {
  await rejected(new Uint8Array(MINDMAP_LIMITS.archiveBytes + 1), 'INPUT_TOO_LARGE');
  const tooMany = zip(Array.from({ length: MINDMAP_LIMITS.entries + 1 }, (_, i) => ({ name: `a${i}`, content: '' }))); await rejected(tooMany, 'ZIP_LIMIT');
  await rejected(zip([{ name: 'content.json', content: '{}', size: MINDMAP_LIMITS.expandedBytes + 1 }]), 'ZIP_LIMIT');
  await rejected(zip([{ name: 'content.json', content: 'x'.repeat(1024 * 1024) }]), 'ZIP_BOMB');
  await rejected(zip([{ name: 'content.json', content: fixture('modern.json'), size: 10 }]), 'ZIP_SIZE_MISMATCH');
});

test('no fallback to legacy data after malformed modern content; root content required; invalid encoding', async () => {
  await rejected(zip([{ name: 'content.json', content: '{bad' }, { name: 'content.xml', content: fixture('legacy.xml') }]), 'INVALID_JSON');
  await rejected(zip([{ name: 'folder/content.json', content: fixture('modern.json') }]), 'MISSING_XMIND_CONTENT');
  await assert.rejects(parseMindmapFile(Buffer.from([0xff, 0x80]), { filename: 'bad.mm' }), error => error.code === 'INVALID_ENCODING');
});


test('DEFLATE preflight accepts stored, fixed and dynamic Huffman blocks and zlib strategies', () => {
  let seed = 123456789;
  const noise = Buffer.from(Array.from({ length: 75000 }, () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return seed & 255; }));
  const samples = [Buffer.alloc(0), Buffer.from('x'), fixture('modern.json'), Buffer.from('中文重复 abc123'.repeat(8000)), noise];
  for (const sample of samples) {
    for (const level of [0, 1, 6, 9]) {
      for (const strategy of [zlibConstants.Z_DEFAULT_STRATEGY, zlibConstants.Z_FIXED, zlibConstants.Z_HUFFMAN_ONLY, zlibConstants.Z_RLE]) {
        const compressed = deflateRawSync(sample, { level, strategy });
        assert.doesNotThrow(() => validateDeflate(compressed, sample.length), `size ${sample.length}, level ${level}, strategy ${strategy}`);
        assert.throws(() => validateDeflate(compressed.subarray(0, compressed.length - 1), sample.length), MindmapImportError);
      }
    }
  }
});

test('ZIP rejects wrong descriptors, shared local records, file/directory conflicts and trailing data', async () => {
  const descriptor = zip([{ name: 'content.json', content: fixture('modern.json'), flags: 0x808 }]);
  const descriptorCentral = descriptor.readUInt32LE(descriptor.length - 6);
  const descriptorAt = 30 + Buffer.byteLength('content.json') + descriptor.readUInt32LE(descriptorCentral + 20);
  descriptor.writeUInt32LE(123, descriptorAt + 4);
  await rejected(descriptor, 'ZIP_HEADER_MISMATCH');
  const shared = zip([{ name: 'content.json', content: fixture('modern.json') }, { name: 'other', content: '' }]);
  const centralAt = shared.readUInt32LE(shared.length - 6), second = centralAt + 46 + Buffer.byteLength('content.json');
  shared.writeUInt32LE(0, second + 42);
  await rejected(shared, 'INVALID_ZIP');
  await rejected(zip([{ name: 'content.json', content: fixture('modern.json') }, { name: 'content.json/inside', content: '' }]), 'ZIP_DUPLICATE_ENTRY');
  await rejected(Buffer.concat([zip([{ name: 'content.json', content: fixture('modern.json') }]), Buffer.from('trailing')]), 'INVALID_ZIP');
});
