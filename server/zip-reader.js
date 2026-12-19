import { constants, createWriteStream } from 'node:fs';
import { open, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline, finished } from 'node:stream/promises';
import { createInflateRaw } from 'node:zlib';
import { BackupError, safeRoot, safeRelativePath, isBackupMediaPath } from './backup-files.js';
import { BACKUP_LIMITS } from './backup.js';
import { MEDIA_LIMITS } from './media.js';
import { PROJECT_BACKUP_ARCHIVE_BYTES, isProjectAssetSize, projectAssetMime } from '../public/core/project-asset-types.js';
import { ZIP32_LIMIT, ZIP64_VERSION, updateZipCrc32 } from './zip.js';

export const ZIP_LIMITS = Object.freeze({
  archiveBytes: PROJECT_BACKUP_ARCHIVE_BYTES,
  directoryBytes: 16 * 1024 * 1024,
  files: BACKUP_LIMITS.files,
  mediaBytes: MEDIA_LIMITS.projectBytes,
  mediaFileBytes: MEDIA_LIMITS.fileBytes,
  textBytes: BACKUP_LIMITS.textBytes,
  manifestBytes: BACKUP_LIMITS.manifestBytes,
  projectBytes: BACKUP_LIMITS.projectBytes,
});

const FILE_PATH = /^(?:manifest\.json|project\.json|AI_RULES\.json|README\.md|pages\/[A-Za-z_][A-Za-z0-9_-]{0,63}\.md|diagrams\/[A-Za-z_][A-Za-z0-9_-]{0,63}\.mmd)$/;
const DIRECTORIES = new Set(['pages/', 'diagrams/', 'media/']);
const invalid = message => new BackupError(400, 'INVALID_ZIP', message);
const tooLarge = message => new BackupError(413, 'IMPORT_TOO_LARGE', message);
const maxInteger = BigInt(Number.MAX_SAFE_INTEGER);

function readZip64Integer(bytes, offset) {
  const value = bytes.readBigUInt64LE(offset);
  if (value > maxInteger) throw invalid('ZIP64 大小或偏移超出支持范围');
  return Number(value);
}

function checkExtra(extra, filename) {
  const seen = new Set();
  let zip64;
  for (let offset = 0; offset < extra.length;) {
    if (offset + 4 > extra.length) throw invalid('ZIP 扩展字段不完整');
    const kind = extra.readUInt16LE(offset), size = extra.readUInt16LE(offset + 2);
    offset += 4;
    if (offset + size > extra.length || seen.has(kind)) throw invalid('ZIP 扩展字段损坏或重复');
    seen.add(kind);
    if (kind === 0x0001) zip64 = extra.subarray(offset, offset + size);
    if (kind === 0x756e || (kind === 0x000d && size > 12)) throw invalid('ZIP 不能包含链接或特殊文件');
    if (kind === 0x9901 || kind === 0x0017) throw invalid('不支持加密 ZIP');
    if (kind === 0x7075) {
      const value = extra.subarray(offset, offset + size);
      if (size < 5 || value[0] !== 1 || value.readUInt32LE(1) !== updateZipCrc32(filename) || !value.subarray(5).equals(filename)) throw invalid('ZIP Unicode 路径与文件名不一致');
    }
    offset += size;
  }
  return zip64;
}

function directoryEntryValues(values, zip64, version, disk) {
  if (disk && disk !== 0xffff) throw invalid('不支持分卷 ZIP');
  const wide = values.filter(value => value === ZIP32_LIMIT).length;
  const length = wide * 8 + (disk === 0xffff ? 4 : 0);
  if ((zip64?.length ?? 0) !== length || zip64 && (!length || version !== ZIP64_VERSION)) {
    throw invalid('ZIP64 中央目录扩展字段与条目不一致');
  }
  if (disk === 0xffff && zip64.readUInt32LE(wide * 8)) throw invalid('不支持分卷 ZIP');
  let offset = 0;
  return values.map(value => {
    if (value !== ZIP32_LIMIT) return value;
    const expanded = readZip64Integer(zip64, offset);
    offset += 8;
    return expanded;
  });
}

async function directoryEnd(read, tail, end, endOffset) {
  const count = tail.readUInt16LE(end + 10), directorySize = tail.readUInt32LE(end + 12), directoryOffset = tail.readUInt32LE(end + 16);
  if (tail.readUInt16LE(end + 4) || tail.readUInt16LE(end + 6) || tail.readUInt16LE(end + 8) !== count) throw invalid('不支持分卷 ZIP');
  if (count !== 0xffff && directorySize !== ZIP32_LIMIT && directoryOffset !== ZIP32_LIMIT
      && directoryOffset + directorySize === endOffset) return { count, directorySize, directoryOffset };

  const locator = await read(endOffset - 20, 20);
  if (locator.readUInt32LE(0) !== 0x07064b50 || locator.readUInt32LE(4) || locator.readUInt32LE(16) !== 1) throw invalid('ZIP 中央目录大小或 ZIP64 定位记录无效');
  const extendedOffset = readZip64Integer(locator, 8);
  if (extendedOffset !== endOffset - 20 - 56) throw invalid('ZIP64 中央目录结束记录位置无效');
  const extended = await read(extendedOffset, 56);
  if (extended.readUInt32LE(0) !== 0x06064b50 || extended.readBigUInt64LE(4) !== 44n
      || extended.readUInt16LE(14) !== ZIP64_VERSION || extended.readUInt32LE(16) || extended.readUInt32LE(20)) throw invalid('ZIP64 中央目录结束记录无效');
  const count64 = readZip64Integer(extended, 32), size64 = readZip64Integer(extended, 40), offset64 = readZip64Integer(extended, 48);
  if (readZip64Integer(extended, 24) !== count64 || offset64 + size64 !== extendedOffset
      || count !== 0xffff && count !== count64 || directorySize !== ZIP32_LIMIT && directorySize !== size64
      || directoryOffset !== ZIP32_LIMIT && directoryOffset !== offset64) throw invalid('ZIP64 中央目录大小或位置不一致');
  return { count:count64, directorySize:size64, directoryOffset:offset64 };
}

/** Parse both directories and local headers before writing any extracted file. */
async function readDirectory(handle, size, limits, signal, acceptPath) {
  async function read(offset, length) {
    signal?.throwIfAborted();
    if (!Number.isSafeInteger(offset) || offset < 0 || length < 0 || offset + length > size) throw invalid('ZIP 文件已截断或偏移越界');
    const bytes = Buffer.alloc(length);
    for (let done = 0; done < length;) {
      const result = await handle.read(bytes, done, length - done, offset + done);
      if (!result.bytesRead) throw invalid('ZIP 文件已截断');
      done += result.bytesRead;
    }
    return bytes;
  }
  if (size < 22) throw invalid('文件不是完整的 ZIP 备份');
  if (size > limits.archiveBytes) throw tooLarge('ZIP 备份超过大小限制');
  const tailStart = Math.max(0, size - 22 - 65535), tail = await read(tailStart, size - tailStart);
  let end = -1;
  for (let position = tail.length - 22; position >= 0; position--) {
    if (tail.readUInt32LE(position) === 0x06054b50 && position + 22 + tail.readUInt16LE(position + 20) === tail.length) { end = position; break; }
  }
  if (end < 0) throw invalid('ZIP 缺少有效的中央目录');
  const { count, directorySize, directoryOffset } = await directoryEnd(read, tail, end, tailStart + end);
  if (!count || count > limits.files + (acceptPath ? limits.files : DIRECTORIES.size) || directorySize > limits.directoryBytes) throw tooLarge('ZIP 文件数量或中央目录超过限制');
  const entries = []; const names = new Set();
  let offset = directoryOffset, files = 0, mediaBytes = 0, textBytes = 0;
  for (let index = 0; index < count; index++) {
    const header = await read(offset, 46);
    if (header.readUInt32LE(0) !== 0x02014b50) throw invalid('ZIP 中央目录条目无效');
    const flags = header.readUInt16LE(8), method = header.readUInt16LE(10), version = header.readUInt16LE(6);
    if (flags & ~0x080e || (method === 0 && (flags & 6)) || ![0, 8].includes(method) || (version > 20 && version !== ZIP64_VERSION)) throw invalid('仅支持未加密的 STORE 或 DEFLATE ZIP 备份');
    const nameLength = header.readUInt16LE(28), extraLength = header.readUInt16LE(30), commentLength = header.readUInt16LE(32);
    if (!nameLength || nameLength > 1024 || offset + 46 + nameLength + extraLength + commentLength > directoryOffset + directorySize) throw invalid('ZIP 文件名或目录边界无效');
    const metadata = await read(offset + 46, nameLength + extraLength);
    const filename = metadata.subarray(0, nameLength), name = filename.toString('utf8');
    const directory = name.endsWith('/');
    safeRelativePath(directory ? name.slice(0, -1) : name);
    const allowed = acceptPath ? acceptPath(name, directory) : directory ? DIRECTORIES.has(name) : FILE_PATH.test(name) || isBackupMediaPath(name);
    if (!Buffer.from(name, 'utf8').equals(filename) || !allowed) throw invalid('ZIP 包含未允许的路径');
    if (names.has(name)) throw invalid('ZIP 包含重复文件名');
    names.add(name);
    const zip64 = checkExtra(metadata.subarray(nameLength), filename);
    const rawStart = header.readUInt32LE(42);
    const [unpackedSize, compressedSize, start] = directoryEntryValues(
      [header.readUInt32LE(24), header.readUInt32LE(20), rawStart], zip64, version, header.readUInt16LE(34));
    const attributes = header.readUInt32LE(38), type = (attributes >>> 16) & 0xf000;
    if ((type && type !== (directory ? 0x4000 : 0x8000)) || (!directory && (attributes & 0x10)) || (attributes & 8)) throw invalid('ZIP 不能包含链接或特殊文件');
    if (directory && unpackedSize !== 0) throw invalid('ZIP 目录条目不能含有数据');
    if (!directory) {
      if (++files > limits.files) throw tooLarge('ZIP 文件数量超过限制');
      if (name.startsWith('media/')) {
        mediaBytes += unpackedSize;
        if (!isProjectAssetSize(projectAssetMime(name), unpackedSize) || unpackedSize > limits.mediaFileBytes || mediaBytes > limits.mediaBytes) throw tooLarge('单个媒体或媒体总量超过恢复上限');
      } else if (name === 'manifest.json') {
        if (unpackedSize > limits.manifestBytes) throw tooLarge('备份清单不能超过 32 MiB');
      } else {
        textBytes += unpackedSize;
        if (textBytes > limits.textBytes || (name === 'project.json' && unpackedSize > limits.projectBytes)) throw tooLarge('项目数据或备份文本超过限制');
      }
    }
    if (method === 0 && compressedSize !== unpackedSize) throw invalid('STORE 条目的压缩前后大小不一致');
    entries.push({ name, filename, directory, flags, method, version, compressedSize, unpackedSize, crc: header.readUInt32LE(16), time: header.readUInt32LE(12), start,
      wideOffset:rawStart === ZIP32_LIMIT });
    offset += 46 + nameLength + extraLength + commentLength;
  }
  if (offset !== directoryOffset + directorySize) throw invalid('ZIP 中央目录包含未声明的数据');
  entries.sort((a, b) => a.start - b.start);
  if (entries[0].start !== 0) throw invalid('ZIP 包含不支持的前缀或自解压程序');
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index], next = entries[index + 1]?.start ?? directoryOffset;
    if (entry.start + 30 > next) throw invalid('ZIP 本地条目重叠或偏移无效');
    const local = await read(entry.start, 30);
    const nameLength = local.readUInt16LE(26), extraLength = local.readUInt16LE(28);
    const version = local.readUInt16LE(4);
    const versionMatches = version === entry.version || (version <= 20 && entry.version === ZIP64_VERSION && entry.wideOffset);
    if (local.readUInt32LE(0) !== 0x04034b50 || !versionMatches
        || local.readUInt16LE(6) !== entry.flags || local.readUInt16LE(8) !== entry.method || local.readUInt32LE(10) !== entry.time || nameLength !== entry.filename.length) throw invalid('ZIP 本地头与中央目录不一致');
    entry.dataStart = entry.start + 30 + nameLength + extraLength;
    const dataEnd = entry.dataStart + entry.compressedSize;
    if (dataEnd > next) throw invalid('ZIP 文件内容重叠或超出边界');
    const metadata = await read(entry.start + 30, nameLength + extraLength);
    if (!metadata.subarray(0, nameLength).equals(entry.filename)) throw invalid('ZIP 本地路径与中央目录不一致');
    const zip64 = checkExtra(metadata.subarray(nameLength), entry.filename);
    let compressed = local.readUInt32LE(18), unpacked = local.readUInt32LE(22);
    if (zip64 || compressed === ZIP32_LIMIT || unpacked === ZIP32_LIMIT) {
      const sentinels = compressed === ZIP32_LIMIT && unpacked === ZIP32_LIMIT;
      const zeros = (entry.flags & 8) && compressed === 0 && unpacked === 0;
      if (!zip64 || zip64.length !== 16 || version !== ZIP64_VERSION || !(sentinels || zeros)) throw invalid('ZIP64 本地大小扩展字段无效');
      unpacked = readZip64Integer(zip64, 0);
      compressed = readZip64Integer(zip64, 8);
    } else if (entry.compressedSize >= ZIP32_LIMIT || entry.unpackedSize >= ZIP32_LIMIT) throw invalid('ZIP64 本地大小扩展字段缺失');
    const localFields = [local.readUInt32LE(14), compressed, unpacked];
    const expected = [entry.crc, entry.compressedSize, entry.unpackedSize];
    if (entry.flags & 8) {
      if (localFields.some((value, field) => value !== 0 && value !== expected[field])) throw invalid('ZIP 本地大小或校验值不一致');
      const length = next - dataEnd;
      const unsignedLength = zip64 ? 20 : 12;
      if (length !== unsignedLength && length !== unsignedLength + 4) throw invalid('ZIP 数据描述符长度无效');
      const descriptor = await read(dataEnd, length), start = length - unsignedLength;
      const readSize = position => zip64 ? readZip64Integer(descriptor, position) : descriptor.readUInt32LE(position);
      if ((start && descriptor.readUInt32LE(0) !== 0x08074b50) || descriptor.readUInt32LE(start) !== entry.crc
          || readSize(start + 4) !== entry.compressedSize || readSize(start + (zip64 ? 12 : 8)) !== entry.unpackedSize) throw invalid('ZIP 数据描述符与中央目录不一致');
    } else if (dataEnd !== next || localFields.some((value, field) => value !== expected[field])) throw invalid('ZIP 本地大小、校验值或数据边界不一致');
  }
  return entries;
}

// Entry streams borrow reads, never ownership of the shared archive descriptor.
// FileHandle.createReadStream would retain one handle close listener per entry.
async function* entryChunks(handle, entry, signal) {
  const end = entry.dataStart + entry.compressedSize;
  for (let position = entry.dataStart; position < end;) {
    signal?.throwIfAborted();
    const buffer = Buffer.allocUnsafe(Math.min(64 * 1024, end - position));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, position);
    if (!bytesRead) throw invalid('ZIP 文件内容已截断');
    signal?.throwIfAborted();
    position += bytesRead;
    yield buffer.subarray(0, bytesRead);
  }
}

/** Bounded-memory extraction of project backups. Only ordinary files are ever created. */
export async function extractBackupZip(archivePath, destination, { signal, limits = ZIP_LIMITS, acceptPath } = {}) {
  const root = await safeRoot(destination);
  const handle = await open(archivePath, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
  try {
    const info = await handle.stat();
    if (!info.isFile()) throw invalid('ZIP 备份不是普通文件');
    const entries = await readDirectory(handle, info.size, limits, signal, acceptPath);
    for (const entry of entries) {
      signal?.throwIfAborted();
      const target = path.join(root, entry.name);
      if (entry.directory) {
        await mkdir(target, { recursive: true, mode: 0o700 });
      } else if (entry.name.includes('/')) await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
      signal?.throwIfAborted();
      const streams = [];
      let bytes = 0, crc = 0;
      try {
        streams.push(Readable.from(entryChunks(handle, entry, signal), { objectMode: false, highWaterMark: 64 * 1024 }));
        const inflate = entry.method === 8 ? createInflateRaw({ chunkSize: 64 * 1024 }) : null;
        if (inflate) streams.push(inflate);
        streams.push(new Transform({ transform(chunk, encoding, callback) {
          bytes += chunk.length;
          if (bytes > entry.unpackedSize) { callback(tooLarge('解压内容超过 ZIP 声明的大小，已停止导入')); return; }
          crc = updateZipCrc32(chunk, crc); callback(null, chunk);
        } }));
        streams.push(entry.directory ? new Transform({ transform(chunk, encoding, callback) { callback(); } }) : createWriteStream(target, { flags: 'wx', mode: 0o600 }));
        await pipeline(...streams, { signal });
        if (bytes !== entry.unpackedSize || crc !== entry.crc || (inflate && inflate.bytesWritten !== entry.compressedSize)) throw invalid('ZIP 解压大小、CRC-32 或压缩数据长度校验失败');
      }
      catch (error) {
        if (error.status || signal?.aborted) throw error;
        // Preserve case-sensitive page/document IDs. On a case-insensitive
        // filesystem wx rejects aliases instead of replacing the first file.
        if (error.code === 'EEXIST') throw invalid('ZIP 文件名重复或在目标文件系统中发生大小写冲突，无法安全导入');
        if (error.code?.startsWith('Z_')) throw invalid('DEFLATE 压缩数据损坏或不完整');
        throw error;
      } finally {
        for (const stream of streams) stream.destroy();
        await Promise.allSettled(streams.map(stream => finished(stream, { cleanup: true })));
      }
    }
    const after = await handle.stat();
    if (after.size !== info.size || after.mtimeMs !== info.mtimeMs || after.ctimeMs !== info.ctimeMs) throw invalid('ZIP 文件在校验过程中发生变化');
    return { files: entries.filter(entry => !entry.directory).length };
  } finally { await handle.close(); }
}
