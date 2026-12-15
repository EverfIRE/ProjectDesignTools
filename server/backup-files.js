import { constants } from 'node:fs';
import { lstat, realpath, open } from 'node:fs/promises';
import path from 'node:path';
import { verifyProjectAsset } from '../public/core/project-asset-validation.js';
import { PROJECT_ASSET_MIME_EXTENSIONS } from '../public/core/project-asset-types.js';

export class BackupError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

const unsafe = () => new BackupError(403, 'INVALID_BACKUP_PATH', '备份文件路径无效，不能访问符号链接、特殊文件或目录外的文件');
const mediaExtensions = new Set(Object.values(PROJECT_ASSET_MIME_EXTENSIONS));
export function isBackupMediaPath(value) {
  const extension = /^media\/(?:a_|bundle_)[a-f0-9]{32}\.([a-z0-9]+)$/.exec(value)?.[1];
  return mediaExtensions.has(extension);
}

export function safeRelativePath(value) {
  if (typeof value !== 'string' || !value || value.length > 1024 || /[\\\u0000-\u001f\u007f:]/u.test(value) || value.startsWith('/') || value.split('/').some(part => !part || part === '.' || part === '..')) throw unsafe();
  return value;
}

export async function safeRoot(directory) {
  const root = path.resolve(directory);
  const info = await lstat(root, { bigint: true });
  if (!info.isDirectory() || info.isSymbolicLink()) throw unsafe();
  const canonical = await realpath(root);
  if (canonical === root) return root;
  if (process.platform !== 'win32') throw unsafe();

  // Windows expands short names and normalizes case. Verify the same directory
  // identity and ancestor chain before adopting the canonical spelling.
  const canonicalInfo = await lstat(canonical, { bigint: true });
  if (!canonicalInfo.isDirectory() || canonicalInfo.isSymbolicLink() ||
      canonicalInfo.dev !== info.dev || canonicalInfo.ino !== info.ino) throw unsafe();
  let requested = root, resolved = canonical;
  while (requested !== path.dirname(requested)) {
    requested = path.dirname(requested);
    resolved = path.dirname(resolved);
    const parent = await lstat(requested);
    if (!parent.isDirectory() || parent.isSymbolicLink() || await realpath(requested) !== resolved) throw unsafe();
  }
  if (resolved !== path.dirname(resolved)) throw unsafe();
  return canonical;
}

export async function openRelativeFile(root, relative, maxBytes) {
  const parts = safeRelativePath(relative).split('/');
  let current = root;
  for (const part of parts.slice(0, -1)) {
    current = path.join(current, part);
    const info = await lstat(current);
    if (!info.isDirectory() || info.isSymbolicLink() || await realpath(current) !== current) throw unsafe();
  }
  const target = path.join(current, parts.at(-1));
  const before = await lstat(target);
  if (!before.isFile() || before.isSymbolicLink() || before.size > maxBytes) throw unsafe();
  let handle;
  try {
    handle = await open(target, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
    const info = await handle.stat();
    if (!info.isFile() || info.size > maxBytes || info.dev !== before.dev || info.ino !== before.ino || await realpath(target) !== target) throw unsafe();
    return { handle, info };
  } catch (error) { await handle?.close(); throw error; }
}

export function verifyProjectAssetFile(handle, size, mime) {
  return verifyProjectAsset(size, mime, async (position, length) => {
    const buffer = Buffer.allocUnsafe(length);
    let offset = 0;
    while (offset < length) {
      const { bytesRead } = await handle.read(buffer, offset, length - offset, position + offset);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    return buffer.subarray(0, offset);
  });
}

/** Detect external file changes instead of silently combining different byte versions. */
export async function* fileChunks(file) {
  try {
    for await (const chunk of file.handle.createReadStream({ start: 0, autoClose: false })) yield chunk;
    const after = await file.handle.stat();
    if (after.size !== file.info.size || after.mtimeMs !== file.info.mtimeMs || after.ctimeMs !== file.info.ctimeMs) throw new BackupError(409, 'BACKUP_MEDIA_CHANGED', '媒体文件在读取过程中发生变化，请重试');
  } finally { await file.handle.close(); }
}
