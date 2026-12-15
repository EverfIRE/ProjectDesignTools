import { MINDMAP_LIMITS, MindmapImportError, fail } from './mindmap-limits.js';
import { validateDeflate } from './mindmap-deflate.js';
const invalid = message => fail('INVALID_ZIP', message || 'XMind ZIP 文件结构无效或已截断。');
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => { let c = n; for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); return c >>> 0; });
function crc32(bytes) { let crc = 0xffffffff; for (const value of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ value) & 255]; return (crc ^ 0xffffffff) >>> 0; }
function pathName(raw) {
  let name;
  try { name = new TextDecoder('utf-8', { fatal: true }).decode(raw); } catch { fail('ZIP_UNSAFE_PATH', 'ZIP 路径不是有效的 UTF-8。'); }
  if (!name || name.length > 1024 || /[\\:\x00-\x1f\x7f]/.test(name) || name.startsWith('/')) fail('ZIP_UNSAFE_PATH', 'ZIP 包含不安全的文件路径。');
  const parts = name.replace(/\/$/, '').split('/');
  if (parts.some(part => !part || part === '.' || part === '..')) fail('ZIP_UNSAFE_PATH', 'ZIP 包含不安全的文件路径。');
  return name;
}
function checkExtra(bytes, offset, length) {
  const end = offset + length, view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  while (offset < end) {
    if (offset + 4 > end) invalid('ZIP 扩展字段已截断。');
    const kind = view.getUint16(offset, true), size = view.getUint16(offset + 2, true);
    if (kind === 1) fail('ZIP64_UNSUPPORTED', '暂不支持 ZIP64 XMind 文件。');
    if (kind === 0x9901) fail('ZIP_ENCRYPTED', '不支持加密的 XMind 文件。');
    if (offset + 4 + size > end) invalid('ZIP 扩展字段长度无效。');
    offset += 4 + size;
  }
}
function flagsAndMethod(flags, method) {
  if (flags & 0x2041) fail('ZIP_ENCRYPTED', '不支持加密的 XMind 文件。');
  if (method !== 0 && method !== 8) fail('ZIP_COMPRESSION_UNSUPPORTED', 'ZIP 仅支持 stored 与 DEFLATE 压缩。');
  if (flags & ~0x080e || method === 0 && flags & 6) fail('ZIP_FLAGS_UNSUPPORTED', 'ZIP 使用了不支持的标志。');
}
async function nativeInflate(bytes, options) {
  if (typeof process !== 'undefined' && process.versions?.node) {
    const { inflateRaw } = await import('node:zlib');
    return new Promise((resolve, reject) => inflateRaw(bytes, { maxOutputLength: options.maxOutputBytes }, (error, data) => error ? reject(error) : resolve(data)));
  }
  if (typeof DecompressionStream === 'undefined') fail('INFLATE_UNAVAILABLE', '当前浏览器不支持 DEFLATE 解压，请使用较新的浏览器。');
  let stream;
  try { stream = new DecompressionStream('deflate-raw'); } catch { fail('INFLATE_UNAVAILABLE', '当前浏览器不支持原始 DEFLATE 解压。'); }
  const source = new ReadableStream({ start(controller) { controller.enqueue(bytes); controller.close(); } });
  const reader = source.pipeThrough(stream).getReader();
  const chunks = []; let size = 0;
  try {
    while (true) {
      const next = await reader.read(); if (next.done) break;
      size += next.value.byteLength;
      if (size > options.maxOutputBytes) { await reader.cancel(); fail('ZIP_SIZE_MISMATCH', 'ZIP 实际解压数据超过声明大小。'); }
      chunks.push(next.value);
    }
  } finally { reader.releaseLock(); }
  const output = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { output.set(chunk, offset); offset += chunk.length; }
  return output;
}

/** Validate every entry in memory; return only the preferred root content file. */
export async function readXmindArchive(bytes, options = {}) {
  if (bytes.length > MINDMAP_LIMITS.archiveBytes) fail('INPUT_TOO_LARGE', 'XMind 文件超过 16 MiB 上限。');
  if (bytes.length < 22) invalid();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = at => view.getUint16(at, true), u32 = at => view.getUint32(at, true);
  let end = -1;
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 65557); at--) {
    if (u32(at) === 0x06054b50 && at + 22 + u16(at + 20) === bytes.length) { end = at; break; }
  }
  if (end < 0) invalid();
  const count = u16(end + 10), centralSize = u32(end + 12), centralOffset = u32(end + 16);
  if (count === 65535 || u16(end + 8) === 65535 || centralSize === 0xffffffff || centralOffset === 0xffffffff) fail('ZIP64_UNSUPPORTED', '暂不支持 ZIP64 XMind 文件。');
  if (u16(end + 4) || u16(end + 6) || u16(end + 8) !== count) fail('ZIP_MULTIDISK_UNSUPPORTED', '不支持多卷 ZIP 文件。');
  if (count > MINDMAP_LIMITS.entries) fail('ZIP_LIMIT', 'ZIP 条目数量超过 1024 上限。');
  if (centralOffset + centralSize !== end) invalid('ZIP 中央目录位置或长度无效。');
  const entries = [], names = new Map(); let at = centralOffset, totalSize = 0, compressedSize = 0;
  for (let i = 0; i < count; i++) {
    if (at + 46 > end || u32(at) !== 0x02014b50) invalid();
    const flags = u16(at + 8), method = u16(at + 10), crc = u32(at + 16), compressed = u32(at + 20), size = u32(at + 24);
    const nameLength = u16(at + 28), extraLength = u16(at + 30), commentLength = u16(at + 32), disk = u16(at + 34), external = u32(at + 38), local = u32(at + 42);
    if ([compressed, size, local].includes(0xffffffff) || disk === 65535) fail('ZIP64_UNSUPPORTED', '暂不支持 ZIP64 XMind 文件。');
    if (disk) fail('ZIP_MULTIDISK_UNSUPPORTED', '不支持多卷 ZIP 文件。');
    if (at + 46 + nameLength + extraLength + commentLength > end) invalid();
    flagsAndMethod(flags, method);
    if (((external >>> 16) & 0xf000) === 0xa000) fail('ZIP_SYMLINK_UNSUPPORTED', '不支持 ZIP 中的符号链接。');
    checkExtra(bytes, at + 46 + nameLength, extraLength);
    const rawName = bytes.subarray(at + 46, at + 46 + nameLength), name = pathName(rawName), key = name.replace(/\/$/, '').normalize('NFC').toLowerCase();
    if (names.has(key)) fail('ZIP_DUPLICATE_ENTRY', 'ZIP 包含重名或名称大小写冲突的条目。');
    names.set(key, name.endsWith('/'));
    totalSize += size; compressedSize += compressed;
    if (totalSize > MINDMAP_LIMITS.expandedBytes) fail('ZIP_LIMIT', 'ZIP 声明的解压数据超过 64 MiB 上限。');
    if (size > Math.max(compressed, 1) * MINDMAP_LIMITS.ratio) fail('ZIP_BOMB', 'ZIP 解压比例超过 200:1 上限。');
    if (name.endsWith('/') && (size || compressed && method === 0)) invalid('ZIP 文件夹条目包含数据。');
    if (method === 0 && compressed !== size) fail('ZIP_SIZE_MISMATCH', 'stored ZIP 条目的压缩与解压大小不一致。');
    entries.push({ name, rawName, flags, method, crc, compressed, size, local });
    at += 46 + nameLength + extraLength + commentLength;
  }
  if (at !== end) invalid('ZIP 中央目录条目数量或长度不一致。');
  if (totalSize > Math.max(compressedSize, 1) * MINDMAP_LIMITS.ratio) fail('ZIP_BOMB', 'ZIP 总解压比例超过上限。');
  for (const key of names.keys()) {
    const parts = key.split('/'); let prefix = '';
    for (let i = 0; i < parts.length - 1; i++) { prefix += (i ? '/' : '') + parts[i]; if (names.get(prefix) === false) fail('ZIP_DUPLICATE_ENTRY', 'ZIP 文件与目录路径冲突。'); }
  }
  const chosen = entries.find(entry => entry.name === 'content.json') || entries.find(entry => entry.name === 'content.xml');
  if (!chosen) fail('MISSING_XMIND_CONTENT', 'XMind ZIP 根目录缺少 content.json 或 content.xml。');
  if (chosen.size > MINDMAP_LIMITS.inputBytes) fail('INPUT_TOO_LARGE', 'XMind 内容文件超过 8 MiB 上限。');
  // Local records must be a complete non-overlapping sequence. Hidden local
  // records, preambles and arbitrary gaps are rejected rather than interpreted.
  const ordered = [...entries].sort((a, b) => a.local - b.local); let next = 0;
  for (const entry of ordered) {
    const pos = entry.local;
    if (pos !== next || pos + 30 > centralOffset || u32(pos) !== 0x04034b50) invalid('ZIP 本地条目重叠、缺失或位置无效。');
    const nameLength = u16(pos + 26), extraLength = u16(pos + 28), dataOffset = pos + 30 + nameLength + extraLength;
    if (dataOffset + entry.compressed > centralOffset) invalid();
    checkExtra(bytes, pos + 30 + nameLength, extraLength);
    const localName = bytes.subarray(pos + 30, pos + 30 + nameLength);
    if (nameLength !== entry.rawName.length || localName.some((value, i) => value !== entry.rawName[i]) || u16(pos + 6) !== entry.flags || u16(pos + 8) !== entry.method) fail('ZIP_HEADER_MISMATCH', 'ZIP 本地记录与中央目录不一致。');
    const localValues = [u32(pos + 14), u32(pos + 18), u32(pos + 22)], values = [entry.crc, entry.compressed, entry.size];
    if (localValues.some((value, i) => value !== values[i] && !(entry.flags & 8 && value === 0))) fail('ZIP_HEADER_MISMATCH', 'ZIP 本地大小或 CRC 与中央目录不一致。');
    entry.dataOffset = dataOffset; next = dataOffset + entry.compressed;
    if (entry.flags & 8) {
      if (next + 12 > centralOffset) invalid();
      const signature = u32(next) === 0x08074b50;
      const descriptor = next + (signature ? 4 : 0);
      if (descriptor + 12 > centralOffset || u32(descriptor) !== entry.crc || u32(descriptor + 4) !== entry.compressed || u32(descriptor + 8) !== entry.size) fail('ZIP_HEADER_MISMATCH', 'ZIP 数据描述符与中央目录不一致。');
      next = descriptor + 12;
    }
  }
  if (next !== centralOffset) invalid('ZIP 本地记录与中央目录之间包含未声明数据。');
  const inflate = options.inflateRaw || nativeInflate;
  if (typeof inflate !== 'function') fail('INVALID_INPUT', 'inflateRaw 必须是函数。');
  let content;
  for (const entry of entries) {
    const compressed = bytes.subarray(entry.dataOffset, entry.dataOffset + entry.compressed); let output;
    if (entry.method === 0) output = compressed;
    else {
      validateDeflate(compressed, entry.size);
      const maxOutputBytes = Math.max(1, entry.size);
      try {
        const result = await inflate(compressed, { expectedSize: entry.size, maxOutputBytes, maxOutputLength: maxOutputBytes });
        output = result instanceof Uint8Array ? result : result?.bytes;
        if (result?.consumed !== undefined && result.consumed !== compressed.length) fail('ZIP_INVALID_DEFLATE', 'DEFLATE 数据未被完整读取。');
      } catch (error) {
        if (error instanceof MindmapImportError) throw error;
        fail('ZIP_INVALID_DEFLATE', 'ZIP 中的 DEFLATE 数据无法解压。');
      }
      if (!(output instanceof Uint8Array)) fail('INVALID_INFLATER_RESULT', 'inflateRaw 必须返回 Uint8Array。');
    }
    if (output.length !== entry.size) fail('ZIP_SIZE_MISMATCH', 'ZIP 实际解压大小与目录声明不一致。');
    if (crc32(output) !== entry.crc) fail('ZIP_CRC_MISMATCH', 'ZIP 文件 CRC 校验失败。');
    if (entry === chosen) content = output;
  }
  const resources = entries.filter(entry => !entry.name.endsWith('/') && !['content.json', 'content.xml', 'metadata.json', 'manifest.json', 'META-INF/manifest.xml', 'styles.xml', 'meta.xml'].includes(entry.name)).length;
  const metadata = entries.filter(entry => ['metadata.json', 'manifest.json', 'META-INF/manifest.xml', 'styles.xml', 'meta.xml'].includes(entry.name)).length;
  const warnings = [];
  if (resources) warnings.push({ code: 'ARCHIVE_RESOURCES_NOT_IMPORTED', message: 'ZIP 中的图片、附件、缩略图及其他资源未导入。', count: resources });
  if (metadata) warnings.push({ code: 'ARCHIVE_METADATA_NOT_IMPORTED', message: 'ZIP 中的样式、元数据与清单未导入。', count: metadata });
  return { content, format: chosen.name === 'content.json' ? 'xmind-json' : 'xmind-xml', warnings };
}
