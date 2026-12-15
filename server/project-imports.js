import { mkdir, readdir, rm, open, realpath } from 'node:fs/promises';
import path from 'node:path';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { BackupError, safeRoot } from './backup-files.js';
import { validateBackupDirectory } from './restore.js';
import { extractBackupZip, ZIP_LIMITS } from './zip-reader.js';
import { PROJECT_BACKUP_ARCHIVE_LIMIT_LABEL } from '../public/core/project-asset-types.js';

export const IMPORT_LIMITS = Object.freeze({ pending: 2, completed: 16, ttlMs: 15 * 60 * 1000, archiveBytes: ZIP_LIMITS.archiveBytes });
const aborted = () => new BackupError(400, 'IMPORT_ABORTED', 'ZIP 上传或检查已中断，请重新选择备份');
const unavailable = () => new BackupError(503, 'IMPORT_STORAGE_ERROR', '导入临时存储不可用，请检查磁盘空间和目录权限');

function summaryOf(backup) {
  const { project, manifest, references } = backup;
  return {
    name: project.name, sourceProjectId: project.id, sourceRevision: project.revision,
    pages: project.pages.length, archivedPages: project.pages.filter(page => page.archived).length,
    documents: project.documents.length, assets: manifest.assets.length,
    mediaBytes: manifest.assets.reduce((total, asset) => total + asset.size, 0),
    homeModules: project.home.modules.length, externalReferences: references.external.length,
  };
}

async function receive(request, filename, signal) {
  let handle;
  try {
    signal.throwIfAborted();
    handle = await open(filename, 'wx', 0o600);
    let size = 0;
    // Do not destroy an intact request on a size error: the caller can return a useful 413.
    for await (const chunk of request.iterator({ destroyOnReturn: false })) {
      signal.throwIfAborted(); size += chunk.length;
      if (size > IMPORT_LIMITS.archiveBytes) throw new BackupError(413, 'IMPORT_TOO_LARGE', `ZIP 备份不能超过 ${PROJECT_BACKUP_ARCHIVE_LIMIT_LABEL}`);
      await handle.writeFile(chunk);
    }
    if (!request.complete || request.aborted) throw aborted();
  } finally { await handle?.close(); }
}

/** Ephemeral preflight capability tokens; never owns the application's data-directory lock. */
export async function createProjectImports({ dataDir, ttlMs = IMPORT_LIMITS.ttlMs, maxPending = IMPORT_LIMITS.pending, maxCompleted = IMPORT_LIMITS.completed } = {}) {
  if (!Number.isSafeInteger(ttlMs) || ttlMs < 1 || !Number.isSafeInteger(maxPending) || maxPending < 1 || !Number.isSafeInteger(maxCompleted) || maxCompleted < 1) throw new Error('导入会话限制无效');
  const root = path.join(await realpath(path.resolve(dataDir)), '.project-imports');
  await mkdir(root, { recursive: true, mode: 0o700 }); await safeRoot(root);
  // The application already holds its single data-directory lock. Stale private work from
  // a crash is removable here, before accepting requests; no published project lives here.
  for (const name of await readdir(root)) if (/^import-[a-f0-9]{32}$/.test(name)) await rm(path.join(root, name), { recursive: true, force: true });
  const sessions = new Map();
  let closing = false, closePromise;

  async function cleanup(value) {
    if (!value.directory) return;
    await rm(value.directory, { recursive: true, force: true });
    value.directory = null; value.backup = null;
  }

  function authorize(id, authorization) {
    const value = sessions.get(id);
    if (!value || ['failed', 'cancelling'].includes(value.state)) throw new BackupError(404, 'IMPORT_NOT_FOUND', '导入会话已过期或服务已重启；已保存的项目可使用新项目编号和新密码加入');
    const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(authorization || '')?.[1];
    if (!token || !timingSafeEqual(Buffer.from(token), Buffer.from(value.token))) throw new BackupError(401, 'IMPORT_AUTH_REQUIRED', '导入令牌无效，请使用创建此预检的窗口');
    if (value.expiresAt <= Date.now() && value.state !== 'committing') throw new BackupError(410, 'IMPORT_EXPIRED', '导入预检已过期，请重新选择备份');
    return value;
  }

  async function prune() {
    for (const [id, value] of sessions) {
      if (value.state === 'complete' && value.directory) await cleanup(value);
      if (value.expiresAt > Date.now() || value.state === 'committing') continue;
      if (value.state === 'uploading') { value.controller.abort(); await value.work?.catch(() => {}); }
      else value.state = 'cancelling';
      await cleanup(value);
      sessions.delete(id);
    }
  }

  async function upload(request, response, allowLargeBody = () => 0) {
    if (closing) throw new BackupError(503, 'SERVER_CLOSING', '服务正在停止，请稍后重试');
    if (!/^(?:application\/zip|application\/x-zip-compressed|application\/octet-stream)(?:\s*;|$)/i.test(request.headers['content-type'] || '') || (request.headers['content-encoding'] && request.headers['content-encoding'] !== 'identity')) throw new BackupError(415, 'IMPORT_CONTENT_TYPE', '请选择完整项目 ZIP 备份，以原始 ZIP 内容上传');
    if (Number(request.headers['content-length']) > IMPORT_LIMITS.archiveBytes) throw new BackupError(413, 'IMPORT_TOO_LARGE', `ZIP 备份不能超过 ${PROJECT_BACKUP_ARCHIVE_LIMIT_LABEL}`);
    const transferMs = allowLargeBody(IMPORT_LIMITS.archiveBytes);
    await prune();
    if (closing) throw new BackupError(503, 'SERVER_CLOSING', '服务正在停止，请稍后重试');
    if ([...sessions.values()].filter(value => value.state !== 'complete').length >= maxPending || sessions.size >= maxPending + maxCompleted) throw new BackupError(429, 'IMPORT_BUSY', '服务器已有待完成的导入，请先完成或取消其他导入，或稍后重试');
    const suffix = randomBytes(16).toString('hex'), id = `i_${suffix}`;
    const value = { id, token: randomBytes(32).toString('base64url'), expiresAt: Date.now() + transferMs + ttlMs, directory: path.join(root, `import-${suffix}`), state: 'uploading', controller: new AbortController() };
    sessions.set(id, value);
    const disconnect = () => { if (!response.writableEnded) value.controller.abort(); };
    const stopRequest = () => { if (!request.complete) request.destroy(); };
    response.once('close', disconnect); value.controller.signal.addEventListener('abort', stopRequest, { once: true });
    value.work = (async () => {
      try {
        value.controller.signal.throwIfAborted();
        await safeRoot(root); await mkdir(value.directory, { mode: 0o700 });
        const archive = path.join(value.directory, 'archive.zip'), extracted = path.join(value.directory, 'contents');
        await receive(request, archive, value.controller.signal);
        await mkdir(extracted, { mode: 0o700 });
        await extractBackupZip(archive, extracted, { signal: value.controller.signal });
        const backup = await validateBackupDirectory(extracted, { signal: value.controller.signal });
        value.controller.signal.throwIfAborted();
        if (response.destroyed) throw aborted();
        await rm(archive);
        value.controller.signal.throwIfAborted();
        if (response.destroyed) throw aborted();
        value.backup = backup; value.summary = summaryOf(backup); value.state = 'ready'; value.expiresAt = Date.now() + ttlMs;
        return { importId: id, token: value.token, expiresAt: new Date(value.expiresAt).toISOString(), summary: value.summary };
      } catch (error) {
        value.state = 'failed'; value.expiresAt = 0;
        try { await cleanup(value); sessions.delete(id); }
        catch { throw unavailable(); }
        if (value.controller.signal.aborted || request.aborted || response.destroyed) throw aborted();
        if (!error.status && ['ENOENT', 'ENOTDIR'].includes(error.code)) throw new BackupError(400, 'INVALID_BACKUP', 'ZIP 缺少完整的项目备份文件');
        if (!error.status) throw unavailable();
        throw error;
      } finally {
        response.off('close', disconnect); value.controller.signal.removeEventListener('abort', stopRequest);
      }
    })();
    try { return await value.work; }
    finally { value.work = null; }
  }

  function status(id, authorization) {
    const value = authorize(id, authorization);
    if (value.failure) throw value.failure;
    return { state: value.result ? 'complete' : value.state === 'committing' ? 'committing' : 'ready', summary: value.summary, expiresAt: new Date(value.expiresAt).toISOString(), ...(value.result ? { result: value.result } : {}) };
  }

  async function commit(id, authorization, createRecord, createResult) {
    const value = authorize(id, authorization);
    if (value.result) return value.result;
    if (value.state === 'committing') return value.work;
    if (!['ready', 'published'].includes(value.state) || closing) throw new BackupError(409, 'IMPORT_NOT_READY', '导入当前无法提交，请稍后重试');
    value.state = 'committing';
    value.work = (async () => {
      try {
        if (value.failure) throw value.failure;
        if (!value.record) {
          try { value.record = await createRecord(value.backup); }
          catch (error) {
            if (error.restoredRecord) { value.record = error.restoredRecord; value.failure = error; }
            throw error;
          }
        }
        value.result = await createResult(value.record);
        value.state = 'complete'; value.expiresAt = Date.now() + ttlMs;
        // Cleanup cannot turn a published success into a failed commit. Pruning and close
        // retry cleanup if a transient filesystem error leaves the private directory.
        await cleanup(value).catch(() => {});
        return value.result;
      } catch (error) {
        value.state = value.record ? 'published' : 'ready';
        throw error;
      } finally { value.work = null; }
    })();
    return value.work;
  }

  async function discard(id, authorization) {
    const value = authorize(id, authorization);
    if (value.state === 'committing') throw new BackupError(409, 'IMPORT_COMMITTING', '项目正在提交，请等待完成后查看导入结果');
    if (value.record || value.result) { await cleanup(value); return; }
    value.state = 'cancelling'; value.expiresAt = 0;
    await cleanup(value); sessions.delete(id);
  }

  function close() {
    if (closePromise) return closePromise;
    closing = true;
    for (const value of sessions.values()) if (value.state === 'uploading') value.controller.abort();
    closePromise = (async () => {
      const results = await Promise.allSettled([...sessions.values()].map(async value => {
        await value.work?.catch(() => {}); await cleanup(value);
      }));
      sessions.clear();
      const failure = results.find(result => result.status === 'rejected');
      if (failure) throw failure.reason;
    })();
    return closePromise;
  }

  return { upload, status, commit, discard, prune, close };
}
