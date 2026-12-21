import { createHash } from 'node:crypto';
import * as zlib from 'node:zlib';
import { BackupError, safeRelativePath } from './backup-files.js';

export const ZIP32_LIMIT = 0xffffffff;
export const ZIP64_VERSION = 45;
const crcTable = new Uint32Array(256);
for (let index = 0; index < 256; index++) {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  crcTable[index] = value >>> 0;
}

export function updateZipCrc32(bytes, previous = 0) {
  if (zlib.crc32) return zlib.crc32(bytes, previous);
  let crc = previous ^ 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function zip64Extra(values) {
  const extra = Buffer.alloc(4 + values.length * 8);
  extra.writeUInt16LE(1);
  extra.writeUInt16LE(values.length * 8, 2);
  values.forEach((value, index) => extra.writeBigUInt64LE(BigInt(value), 4 + index * 8));
  return extra;
}

/** Stream uncompressed entries with UTF-8 names and signed data descriptors. */
export function createZipWriter(handle, { maxBytes = ZIP32_LIMIT - 1, maxFiles = 60000 } = {}) {
  const entries = []; const names = new Set(); let offset = 0; let finished = false;
  const tooLarge = () => new BackupError(413, 'BACKUP_TOO_LARGE', '备份内容超过大小限制');
  const sizeChanged = () => new BackupError(409, 'BACKUP_MEDIA_CHANGED', '媒体大小发生变化，备份未生成');
  async function write(bytes) {
    if (bytes.length > maxBytes - offset) throw tooLarge();
    await handle.writeFile(bytes); offset += bytes.length;
  }
  return {
    async add(name, source, expectedSize, {executable=false}={}) {
      safeRelativePath(name);
      if (finished || names.has(name) || entries.length >= maxFiles) throw new BackupError(413, 'BACKUP_TOO_LARGE', '备份文件数量超过限制或文件名重复');
      const filename = Buffer.from(name, 'utf8');
      if (filename.length > 65535) throw new BackupError(413, 'BACKUP_TOO_LARGE', '备份文件名过长');
      const fixed = typeof source === 'string' || Buffer.isBuffer(source) ? Buffer.from(source) : null;
      const knownSize = expectedSize ?? fixed?.length;
      if (knownSize !== undefined && (!Number.isSafeInteger(knownSize) || knownSize < 0 || knownSize > maxBytes - offset)) throw tooLarge();
      // Choose the local size format before streaming, even when the size is unknown.
      const wideSizes = (knownSize ?? maxBytes - offset) >= ZIP32_LIMIT;
      const start = offset, header = Buffer.alloc(30);
      const localExtra = wideSizes ? zip64Extra([0, 0]) : null;
      names.add(name);
      header.writeUInt32LE(0x04034b50, 0); header.writeUInt16LE(wideSizes ? ZIP64_VERSION : 20, 4); header.writeUInt16LE(0x0808, 6);
      header.writeUInt16LE(33, 12); header.writeUInt16LE(filename.length, 26);
      if (localExtra) {
        header.writeUInt32LE(ZIP32_LIMIT, 18); header.writeUInt32LE(ZIP32_LIMIT, 22);
        header.writeUInt16LE(localExtra.length, 28);
      }
      await write(header); await write(filename);
      if (localExtra) await write(localExtra);
      let crc = 0, size = 0; const hash = createHash('sha256');
      const chunks = fixed ? [fixed] : source;
      for await (const value of chunks) {
        const chunk = Buffer.isBuffer(value) ? value : Buffer.from(value);
        size += chunk.length;
        if (knownSize !== undefined && size > knownSize) throw sizeChanged();
        if (chunk.length > maxBytes - offset) throw tooLarge();
        hash.update(chunk); crc = updateZipCrc32(chunk, crc);
        await write(chunk);
      }
      if (knownSize !== undefined && size !== knownSize) throw sizeChanged();
      const descriptor = Buffer.alloc(wideSizes ? 24 : 16);
      descriptor.writeUInt32LE(0x08074b50, 0); descriptor.writeUInt32LE(crc, 4);
      if (wideSizes) {
        descriptor.writeBigUInt64LE(BigInt(size), 8); descriptor.writeBigUInt64LE(BigInt(size), 16);
      } else {
        descriptor.writeUInt32LE(size, 8); descriptor.writeUInt32LE(size, 12);
      }
      await write(descriptor);
      entries.push({ filename, offset: start, crc, size, wideSizes, executable });
      return { path: name, size, sha256: hash.digest('hex') };
    },
    async finish() {
      if (finished) throw new Error('ZIP 已结束'); finished = true;
      const start = offset;
      let zip64 = entries.length >= 0xffff;
      for (const entry of entries) {
        const wideOffset = entry.offset >= ZIP32_LIMIT;
        const values = entry.wideSizes ? [entry.size, entry.size] : [];
        if (wideOffset) values.push(entry.offset);
        const extra = values.length ? zip64Extra(values) : null;
        if (extra) zip64 = true;
        const version = extra ? ZIP64_VERSION : 20;
        const central = Buffer.alloc(46);
        central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(version, 4); central.writeUInt16LE(version, 6); central.writeUInt16LE(0x0808, 8);
        const size = entry.wideSizes ? ZIP32_LIMIT : entry.size;
        if(entry.executable){
          central[5]=3; // Unix file mode for the opt-in macOS launcher.
          central.writeUInt16LE(0o100755,40);
        }
        central.writeUInt16LE(33, 14); central.writeUInt32LE(entry.crc, 16); central.writeUInt32LE(size, 20); central.writeUInt32LE(size, 24);
        central.writeUInt16LE(entry.filename.length, 28); central.writeUInt16LE(extra?.length ?? 0, 30);
        central.writeUInt32LE(wideOffset ? ZIP32_LIMIT : entry.offset, 42);
        await write(central); await write(entry.filename);
        if (extra) await write(extra);
      }
      const directorySize = offset - start;
      zip64 ||= offset + 22 >= ZIP32_LIMIT;
      if (zip64) {
        const extendedEnd = Buffer.alloc(56), locator = Buffer.alloc(20);
        extendedEnd.writeUInt32LE(0x06064b50); extendedEnd.writeBigUInt64LE(44n, 4);
        extendedEnd.writeUInt16LE(ZIP64_VERSION, 12); extendedEnd.writeUInt16LE(ZIP64_VERSION, 14);
        extendedEnd.writeBigUInt64LE(BigInt(entries.length), 24); extendedEnd.writeBigUInt64LE(BigInt(entries.length), 32);
        extendedEnd.writeBigUInt64LE(BigInt(directorySize), 40); extendedEnd.writeBigUInt64LE(BigInt(start), 48);
        locator.writeUInt32LE(0x07064b50); locator.writeBigUInt64LE(BigInt(offset), 8); locator.writeUInt32LE(1, 16);
        await write(extendedEnd); await write(locator);
      }
      const end = Buffer.alloc(22);
      const count = zip64 ? 0xffff : entries.length;
      end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(count, 8); end.writeUInt16LE(count, 10);
      end.writeUInt32LE(zip64 ? ZIP32_LIMIT : directorySize, 12); end.writeUInt32LE(zip64 ? ZIP32_LIMIT : start, 16); await write(end);
      await handle.sync(); return offset;
    },
  };
}
