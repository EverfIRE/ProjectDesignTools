import { constants } from 'node:fs';
import {conflict} from './recycle.js';
import { link, copyFile, mkdir, lstat, realpath, open, readdir, rename, rm } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import { randomBytes, createHash } from 'node:crypto';
import { PROJECT_ASSET_MAX_FILE_BYTES, PROJECT_MEDIA_BYTES, PROJECT_MEDIA_LIMIT_LABEL, isProjectAssetMime, isProjectAssetSize, isInlineProjectAsset, isModelMime, projectAssetDownloadName,
  projectAssetFileLimit, projectAssetMime } from '../public/core/project-asset-types.js';
import { INVOICE_XML_MAX_BYTES } from '../public/core/smart-document-invoice-xml.js';
import { smartAttachmentUploadLimit } from '../public/core/smart-document-attachment.js';
import { verifyProjectAssetFile } from './backup-files.js';
import { SMART_FORM_SHARE_ID } from './smart-form-state.js';
import {isVisualAssetMime} from '../public/core/embedded-media.js';
import {projectMediaPath} from './project-paths.js';
export { projectAssetPrefixMatches as signatureMatches } from '../public/core/project-asset-validation.js';

const ID = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;
const ASSET_ID = /^a_[a-f0-9]{32}$/;
const formJournalPattern = /^\.form-[a-f0-9]{32}\.json$/u;
const stagingNamePattern = /^[a-f0-9]{32}$/u;
const receiptDigest = /^[a-f0-9]{64}$/u;
export const MEDIA_LIMITS = Object.freeze({ fileBytes: PROJECT_ASSET_MAX_FILE_BYTES, projectBytes: PROJECT_MEDIA_BYTES });
const VERSION_FILE = /^a_[a-f0-9]{32}\.[a-f0-9]{32}\.bin$/;
const MAX_REPLACEMENTS = 256;
export const MEDIA_RECEIPT_WINDOW = 86400000;

export function normalizeMediaState(value, revision) {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw storageError();
  const {versions, receipts} = value;
  if (!Array.isArray(versions) || versions.length > 60000 || !Array.isArray(receipts) || receipts.length > MAX_REPLACEMENTS) throw storageError();
  const ids = new Set();
  const clean = versions.map(asset => {
    const {id, name, mime, size, sha256, file} = asset;
    if (!ASSET_ID.test(id) || ids.has(id) || filename(name) !== name || !isProjectAssetMime(mime) ||
        !isProjectAssetSize(mime, size) || !receiptDigest.test(sha256) || !VERSION_FILE.test(file) || !file.startsWith(id + '.')) throw storageError();
    ids.add(id);
    return {id, name, mime, size, sha256, file};
  });
  const keys = new Set();
  for (const receipt of receipts) {
    if (!receiptDigest.test(receipt.key) || !receiptDigest.test(receipt.digest) || keys.has(receipt.key) ||
      !Number.isSafeInteger(receipt.revision) || receipt.revision < 1 || receipt.revision > revision ||
      !Number.isSafeInteger(receipt.expiresAt) || !ASSET_ID.test(receipt.assetId) ||
      !isProjectAssetSize(receipt.mime, receipt.size) || filename(receipt.name) !== receipt.name || !receiptDigest.test(receipt.sha256)) throw storageError();
    keys.add(receipt.key);
  }
  return {versions:clean, receipts};
}

class MediaError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

function invalidPath() { return new MediaError(403, 'INVALID_MEDIA_PATH', '不能通过符号链接或非普通文件访问媒体'); }
function notFound() { return new MediaError(404, 'ASSET_NOT_FOUND', '找不到此媒体文件'); }
function storageError() { return new MediaError(503, 'MEDIA_STORAGE_ERROR', '媒体存储不可用，请检查数据目录、磁盘空间和权限'); }
function quotaError() { return new MediaError(413, 'MEDIA_QUOTA_EXCEEDED', `项目媒体总量不能超过 ${PROJECT_MEDIA_LIMIT_LABEL}`); }

function checkUploadSize(mime, size, limit = projectAssetFileLimit(mime)) {
  if (mime === 'application/xml' && size > INVOICE_XML_MAX_BYTES) {
    throw new MediaError(413, 'MEDIA_TOO_LARGE', '原始数电发票 XML 不能超过 2 MiB');
  }
  if (size > limit.bytes) throw new MediaError(413, 'MEDIA_TOO_LARGE', `单个文件不能超过 ${limit.label}`);
}

function filename(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 255 || /[/\\\u0000-\u001f\u007f]/u.test(value) || ['.', '..'].includes(value.trim())) {
    throw new MediaError(400, 'INVALID_FILENAME', '媒体文件名不能包含路径或控制字符，长度应为 1–255 个字符');
  }
  return value.trim();
}

function byteRange(value, size) {
  if (value === undefined) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(value);
  if (!match || (!match[1] && !match[2])) return false;
  let start; let end;
  if (!match[1]) {
    const suffix = Number(match[2]);
    if (!Number.isSafeInteger(suffix) || suffix < 1) return false;
    start = Math.max(0, size - suffix); end = size - 1;
  } else {
    start = Number(match[1]); end = match[2] ? Number(match[2]) : size - 1;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= size || end < start) return false;
    end = Math.min(end, size - 1);
  }
  return { start, end };
}

async function regularFile(target) {
  try {
    const info = await lstat(target);
    if (info.isSymbolicLink() || !info.isFile()) throw invalidPath();
    const handle = await open(target, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
    const opened = await handle.stat();
    if (!opened.isFile() || opened.ino !== info.ino || opened.dev !== info.dev) { await handle.close(); throw invalidPath(); }
    return { handle, info: opened };
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') throw notFound();
    if (error.code === 'ELOOP') throw invalidPath();
    throw error;
  }
}

async function syncDirectory(directory) {
  let handle;
  try { handle = await open(directory, 'r'); await handle.sync(); }
  catch (error) {
    if (!['EINVAL', 'ENOTSUP', 'EISDIR', ...(process.platform === 'win32' ? ['EPERM', 'EBADF', 'EACCES'] : [])].includes(error.code)) throw error;
  } finally { await handle?.close(); }
}

async function writeManifest(target, value) {
  const handle = await open(target, 'wx', 0o600);
  try {
    await handle.writeFile(`${JSON.stringify(value)}\n`, 'utf8');
    await handle.sync();
  } finally { await handle.close(); }
}

/** Media bytes and small sidecar manifests are separate from project JSON and WS state. */
export async function createMediaStorage(dataDir, records, {isLegacyProject = () => true, recycle} = {}) {
  const dataRoot = await realpath(path.resolve(dataDir));
  const root = path.join(dataRoot, 'assets');
  const mediaPath = id => projectMediaPath(dataRoot,id,isLegacyProject(id));
  const stagingRoot = path.join(root, '.form-staging');
  const queues = new Map();
  const receiving = new Map();
  let activeUploads = 0;
  const reservedProjects = new Set();
  const receivingForms = new Set();
  const privateAssets = new Set();
  let readRecord = id => records.get(id);
  const activeReplacements = new Set();
  const snapshotLeases = new Map();
  const readers = new Map();
  const currentAsset = (projectId, id) => readRecord(projectId)?.mediaState?.versions.find(asset => asset.id === id);
  const assetKey = (projectId, assetId) => `${projectId}/${assetId}`;
  const formReceiptSaved = (projectId, { shareId, id, payload }) =>
    records.get(projectId)?.smartFormPublications?.find(item => item.shareId === shareId)
      ?.receipts.some(item => item.id === id && item.payload === payload) === true;

  async function safeDirectory(directory, create = false) {
    if (create) {
      try { await mkdir(directory, { mode: 0o700 }); }
      catch (error) { if (error.code !== 'EEXIST') throw error; }
    }
    const info = await lstat(directory);
    if (info.isSymbolicLink() || !info.isDirectory() || await realpath(directory) !== directory) throw invalidPath();
    return directory;
  }

  async function projectDirectory(projectId, create = false) {
    if (!ID.test(projectId)) throw invalidPath();
    const destination = mediaPath(projectId), parent = path.dirname(destination);
    if (!isLegacyProject(projectId)) await safeDirectory(path.dirname(parent));
    await safeDirectory(parent,create && !isLegacyProject(projectId));
    const directory = await safeDirectory(destination,create);
    if (create) await syncDirectory(parent);
    return directory;
  }

  await safeDirectory(root, true);
  await safeDirectory(stagingRoot, true);
  await syncDirectory(dataRoot);
  for (const name of await readdir(stagingRoot)) {
    if (!stagingNamePattern.test(name)) continue;
    await rm(await safeDirectory(path.join(stagingRoot, name)), { recursive:true });
  }
  const backupDirectory = path.join(dataRoot,'backups');
  async function retainedVersions(projectId) {
    const versions = new Set();
    for (const record of [records.get(projectId),readRecord(projectId)]) {
      for (const asset of record?.mediaState?.versions ?? []) versions.add(asset.file);
    }
    const retainedBackups = await readdir(backupDirectory).catch(error=>{
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    const namePattern = new RegExp(`^${projectId}-r[0-9]{12,16}\\.json$`);
    for (const name of retainedBackups.filter(filename=>namePattern.test(filename))) {
      let file;
      try {
        file = await regularFile(path.join(backupDirectory,name));
        if (file.info.size > 32 * 1024 * 1024) return null;
        const record = JSON.parse(await file.handle.readFile('utf8'));
        if (record.project?.id !== projectId) return null;
        for (const asset of normalizeMediaState(record.mediaState,record.project.revision)?.versions ?? []) versions.add(asset.file);
      } catch { return null; }
      finally { await file?.handle.close(); }
    }
    return versions;
  }
  // A crash can leave temporary uploads or a renamed byte file whose manifest was not published.
  // Only our generated names are eligible for cleanup; never follow a directory symlink.
  const projectIds = new Set([...records.keys(),...(await readdir(root)).filter(name=>ID.test(name) && isLegacyProject(name))]);
  for (const projectId of projectIds) {
    const directory = await projectDirectory(projectId).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
    if (!directory) continue;
    for (const name of await readdir(directory)) {
      if (formJournalPattern.test(name)) await recoverFormJournal(projectId, directory, name);
    }
    const entries = await readdir(directory);
    const names = new Set(entries);
    const hasVersions = entries.some(name=>VERSION_FILE.test(name));
    const retained = hasVersions ? await retainedVersions(projectId) : null;
    for (const name of entries) {
      if (/^\.(?:upload|manifest)-[a-f0-9]{32}\.tmp$/.test(name) || (/^a_[a-f0-9]{32}\.bin$/.test(name) && !names.has(`${name.slice(0, -4)}.json`)) ||
          retained && records.has(projectId) && VERSION_FILE.test(name) && !retained.has(name)) {
        await rm(path.join(directory, name), { force: true });
      }
    }
  }

  function publicAsset(projectId, asset) {
    return { id: asset.id, name: asset.name, mime: asset.mime, size: asset.size,
      ...(asset.sha256 ? {sha256:asset.sha256} : {}), url: `/api/projects/${projectId}/assets/${asset.id}` };
  }

  async function metadata(directory, assetId) {
    if (!ASSET_ID.test(assetId)) throw notFound();
    const { handle, info } = await regularFile(path.join(directory, `${assetId}.json`));
    let asset;
    try {
      if (info.size > 8192) throw storageError();
      asset = JSON.parse(await handle.readFile('utf8'));
    } catch (error) { throw error instanceof MediaError ? error : storageError(); }
    finally { await handle.close(); }
    if (!asset || asset.id !== assetId || !isProjectAssetMime(asset.mime) || !isProjectAssetSize(asset.mime, asset.size)) throw storageError();
    try { if (filename(asset.name) !== asset.name) throw storageError(); }
    catch { throw storageError(); }
    return asset;
  }

  async function assetFile(directory, asset) {
    const file = await regularFile(path.join(directory, asset.file ?? `${asset.id}.bin`));
    if (file.info.size !== asset.size) { await file.handle.close(); throw storageError(); }
    return file;
  }

  async function removeFormFiles(directory, ids) {
    for (const id of ids) {
      await rm(path.join(directory, `${id}.json`), { force:true });
      await rm(path.join(directory, `${id}.bin`), { force:true });
    }
    await syncDirectory(directory);
  }

  async function recoverFormJournal(projectId, directory, name) {
    const journalPath = path.join(directory, name);
    const { handle, info } = await regularFile(journalPath);
    let journal;
    try {
      if (info.size > 1024 * 1024) throw storageError();
      journal = JSON.parse(await handle.readFile('utf8'));
    } catch { throw storageError(); }
    finally { await handle.close(); }
    const { receipt, ids } = journal ?? {};
    if (!receipt || !SMART_FORM_SHARE_ID.test(receipt.shareId) || !receiptDigest.test(receipt.id) || !receiptDigest.test(receipt.payload)
      || !Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length || ids.some(id => !ASSET_ID.test(id))) throw storageError();
    if (formReceiptSaved(projectId, receipt)) {
      for (const id of ids) {
        const asset = await metadata(directory, id);
        const { handle:bytes } = await assetFile(directory, asset);
        await bytes.close();
      }
    } else await removeFormFiles(directory, ids);
    await rm(journalPath);
    await syncDirectory(directory);
  }

  async function list(projectId, {snapshot = false, ids} = {}) {
    let directory;
    try { directory = await projectDirectory(projectId); }
    catch (error) { if (error.code === 'ENOENT') return []; throw error; }
    const assets = [];
    const names = (await readdir(directory)).sort().filter(name => /^a_[a-f0-9]{32}\.json$/.test(name)
      && (!ids || ids.has(name.slice(0,-5)))
      && !privateAssets.has(assetKey(projectId,name.slice(0,-5))));
    // Keep descriptor pressure bounded even for very large directories.
    for (let offset=0; offset<names.length; offset+=8) {
      const rows = await Promise.all(names.slice(offset,offset+8).map(async name => {
        const id = name.slice(0,-5);
        const asset = currentAsset(projectId,id) ?? await metadata(directory,id);
        const file = await assetFile(directory,asset);
        await file.handle.close();
        return {...publicAsset(projectId, asset), ...(snapshot && asset.file ? {file:asset.file} : {})};
      }));
      assets.push(...rows);
    }
    return assets;
  }

  async function formUploadFiles(projectId, descriptors, chunks, finish, retry, use) {
    if (receivingForms.has(projectId) || receivingForms.size >= 8) {
      throw new MediaError(429, 'UPLOAD_BUSY', '服务器正在接收其他表单附件，请稍后重试');
    }
    receivingForms.add(projectId);
    let directory;
    try {
      const files = descriptors.map(({ questionId, captured, name:originalName, mime:declared, size }) => {
        const name = filename(originalName);
        const mime = projectAssetMime(name, declared);
        if (!isProjectAssetMime(mime)) throw new MediaError(415, 'UNSUPPORTED_MEDIA', '此文件格式不支持上传');
        checkUploadSize(mime, size, retry ? undefined : smartAttachmentUploadLimit(name, mime));
        return { questionId, captured:captured === true, asset:{ id:`a_${randomBytes(16).toString('hex')}`, name, mime, size } };
      });
      const total = files.reduce((sum, { asset }) => sum + asset.size, 0);
      const used = retry ? 0 : (await list(projectId)).reduce((sum, asset) => sum + asset.size, 0);
      if (total > PROJECT_MEDIA_BYTES - used) throw quotaError();
      const batch = randomBytes(16).toString('hex');
      directory = path.join(await safeDirectory(stagingRoot), batch);
      await mkdir(directory, { mode:0o700 });
      for (const file of files) {
        const { id, mime, size } = file.asset;
        const handle = await open(path.join(directory, `${id}.bin`), 'wx+', 0o600);
        try {
          const digest = createHash('sha256');
          for await (const chunk of chunks(size)) {
            digest.update(chunk);
            await handle.writeFile(chunk);
          }
          if (!await verifyProjectAssetFile(handle, size, mime)) {
            throw new MediaError(415, 'INVALID_MEDIA', '文件内容与声明的附件格式不匹配');
          }
          await handle.sync();
          file.digest = digest.digest('hex');
        } finally { await handle.close(); }
        await writeManifest(path.join(directory, `${id}.json`), file.asset);
      }
      await finish();
      return await use({ directory, batch, total, files:files.map(file => ({ ...file, asset:publicAsset(projectId, file.asset) })) });
    } catch (error) {
      throw error.status ? error : storageError();
    } finally {
      if (directory) await rm(directory, { recursive:true, force:true }).catch(() => {});
      receivingForms.delete(projectId);
    }
  }

  // The journal precedes every move into the media library. The project receipt
  // decides recovery if the process stops between those moves and acknowledgement.
  function commitFormUploads(projectId, stage, receipt, save, onRecoveryRequired) {
    return serialized(projectId, async () => {
      const directory = await projectDirectory(projectId, true);
      const used = (await list(projectId)).reduce((sum, asset) => sum + asset.size, 0);
      if (stage.total > PROJECT_MEDIA_BYTES - used) throw quotaError();
      const ids = stage.files.map(({ asset }) => asset.id);
      const entries = new Set(await readdir(directory));
      if (new Set(ids).size !== ids.length || ids.some(id => entries.has(`${id}.bin`) || entries.has(`${id}.json`))) throw storageError();
      const name = `.form-${stage.batch}.json`;
      const journal = path.join(directory, name);
      const temporary = path.join(stage.directory, name);
      await writeManifest(temporary, { receipt, ids });
      let journalPublished = false;
      let recoveryRequired = false;
      let outcomeUnknown = false;
      for (const id of ids) privateAssets.add(assetKey(projectId, id));
      try {
        await rename(temporary, journal);
        journalPublished = true;
        await syncDirectory(directory);
        for (const id of ids) {
          for (const extension of ['bin', 'json']) {
            const filename = `${id}.${extension}`;
            await rename(path.join(stage.directory, filename), path.join(directory, filename));
          }
        }
        await syncDirectory(directory);
        await save();
        for (const id of ids) privateAssets.delete(assetKey(projectId, id));
        await rm(journal);
        await syncDirectory(directory);
      } catch (error) {
        outcomeUnknown = error.code === 'STORAGE_OUTCOME_UNKNOWN';
        if (outcomeUnknown || formReceiptSaved(projectId, receipt)) {
          recoveryRequired = true;
        } else if (journalPublished) {
          try {
            await removeFormFiles(directory, ids);
            await rm(journal, { force:true });
            await syncDirectory(directory);
          } catch { recoveryRequired = true; }
        }
        if (recoveryRequired) onRecoveryRequired();
        throw error.status ? error : storageError();
      } finally {
        if (!outcomeUnknown && (!recoveryRequired || formReceiptSaved(projectId, receipt))) {
          for (const id of ids) privateAssets.delete(assetKey(projectId, id));
        }
      }
    });
  }

  async function saveUpload(projectId, name, mime, request, expected, uploadId, commit, reserve) {
    if (request.destroyed || request.aborted) throw new MediaError(400, 'UPLOAD_ABORTED', '媒体上传已中断');
    const directory = await projectDirectory(projectId, true);
    const suffix = randomBytes(16).toString('hex');
    const id = uploadId ?? `a_${suffix}`;
    const temporary = path.join(directory, `.upload-${suffix}.tmp`);
    const temporaryManifest = path.join(directory, `.manifest-${suffix}.tmp`);
    const target = path.join(directory, `${id}.bin`);
    const manifest = path.join(directory, `${id}.json`);
    let handle; let bytesPublished = false; let manifestPublished = false;
    try {
      handle = await open(temporary, 'wx+', 0o600);
      const digest = expected || uploadId ? createHash('sha256') : null;
      let size = 0;
      // Returning early must not destroy the HTTP socket before a useful 413 can be sent.
      for await (const chunk of request.iterator({ destroyOnReturn: false })) {
        size += chunk.length;
        checkUploadSize(mime, size);
        reserve(size);
        digest?.update(chunk);
        await handle.writeFile(chunk);
      }
      if (!request.complete) throw new MediaError(400, 'UPLOAD_ABORTED', '媒体上传已中断');
      const sha256 = digest?.digest('hex');
      if (expected && (size !== expected.size || sha256 !== expected.sha256)) throw new MediaError(400, 'BACKUP_MEDIA_CHANGED', '恢复媒体的大小或 SHA-256 校验失败，未写入项目');
      if (!await verifyProjectAssetFile(handle, size, mime)) throw new MediaError(415, 'INVALID_MEDIA', '文件内容与声明的附件格式不匹配');
      await handle.sync(); await handle.close(); handle = null;
      const asset = { id, name, mime, size, ...(uploadId ? { uploadSha256: sha256 } : {}),
        ...(uploadId && expected ? {contentAddressed:true} : {}) };
      await writeManifest(temporaryManifest, asset);
      // Only publication holds the project lock. A slow network sender cannot
      // hold up edits, other uploads, or an export of the last committed state.
      return await commit(() => serialized(projectId, async () => {
        await projectDirectory(projectId);
        if (uploadId) {
          const previous = await metadata(directory, id).catch(error => {
            if (error.code !== 'ASSET_NOT_FOUND') throw error;
            return null;
          });
          if (previous) {
            if (previous.name !== name || previous.mime !== mime || previous.size !== size ||
                previous.uploadSha256 !== sha256) throw new MediaError(409,'UPLOAD_KEY_CONFLICT','此上传标识已用于不同的附件');
            const { handle } = await assetFile(directory, previous);
            await handle.close();
            return publicAsset(projectId, previous);
          }
        }
        const used = (await list(projectId)).reduce((total, item) => total + item.size, 0);
        if (size > PROJECT_MEDIA_BYTES - used) throw quotaError();
        try {
          await rename(temporary, target); bytesPublished = true;
          await rename(temporaryManifest, manifest); manifestPublished = true;
          await syncDirectory(directory);
          return publicAsset(projectId, asset);
        } catch (error) {
          if (manifestPublished) await rm(manifest, { force:true }).catch(()=>{});
          if (bytesPublished) await rm(target, { force:true }).catch(()=>{});
          throw error;
        }
      }));
    } catch (error) {
      if (error.status && error.code) throw error;
      throw error instanceof MediaError ? error : (request.aborted ? new MediaError(400, 'UPLOAD_ABORTED', '媒体上传已中断') : storageError());
    } finally {
      await handle?.close();
      await rm(temporary, { force: true }).catch(() => {});
      await rm(temporaryManifest, { force: true }).catch(() => {});
    }
  }

  async function serialized(projectId, callback) {
    let queue = queues.get(projectId);
    if (!queue) { queue = { work: Promise.resolve(), pending: 0 }; queues.set(projectId, queue); }
    if (queue.pending >= 8) throw new MediaError(429, 'UPLOAD_BUSY', '此项目正在上传多个文件，请稍后重试');
    queue.pending++;
    const work = queue.work.then(callback);
    queue.work = work.catch(() => {});
    try { return await work; }
    finally { if (--queue.pending === 0) queues.delete(projectId); }
  }

  async function upload(projectId, originalName, request, expected = null, uploadId, commit = publish => publish()) {
    const name = filename(originalName);
    const mime = expected ? expected.mime : projectAssetMime(name, request.headers['content-type']);
    if (!isProjectAssetMime(mime) || (request.headers['content-encoding'] && request.headers['content-encoding'] !== 'identity')) throw new MediaError(415, 'UNSUPPORTED_MEDIA', '支持常用图片、视频、音频、FBX、OBJ、Maya、PDF、Office 文档、ZIP、TXT、CSV 和原始数电发票 XML');
    checkUploadSize(mime, Number(request.headers['content-length']));
    const state = receiving.get(projectId) || {count:0,bytes:0};
    if (activeUploads >= 64 || state.count >= 16) throw new MediaError(429,'UPLOAD_BUSY','并发上传已满，请稍后重试');
    receiving.set(projectId,state);
    activeUploads++; state.count++;
    let reserved = 0;
    const reserve = size => {
      if (!(size > reserved)) return;
      if (state.bytes + size - reserved > PROJECT_MEDIA_BYTES) throw quotaError();
      state.bytes += size - reserved;
      reserved = size;
    };
    try {
      reserve(Number(request.headers['content-length']));
      return await saveUpload(projectId,name,mime,request,expected,uploadId,commit,reserve);
    } finally {
      activeUploads--; state.bytes -= reserved;
      if (--state.count===0) receiving.delete(projectId);
    }
  }

  async function stageReplacement(projectId, id, request, sha256, setBodyLimit) {
    const directory = await projectDirectory(projectId);
    const original = await metadata(directory, id);
    const artifact = original.uploadSha256 && 'a_'+createHash('sha256')
      .update(JSON.stringify(['material',projectId,original.mime,original.uploadSha256])).digest('hex').slice(0,32) === id;
    if (original.contentAddressed || artifact) throw new MediaError(409, 'IMMUTABLE_ASSET', '编译产物使用内容地址，不能替换');
    const mime = projectAssetMime(original.name, request.headers['content-type']);
    if (mime !== original.mime) throw new MediaError(415, 'INVALID_MEDIA', '换版文件需使用原有格式');
    checkUploadSize(mime, Number(request.headers['content-length']));
    setBodyLimit(projectAssetFileLimit(mime).bytes);
    if (activeReplacements.has(projectId) || activeReplacements.size >= 2) {
      throw new MediaError(429, 'UPLOAD_BUSY', '正在接收其他附件版本，请稍后重试');
    }
    activeReplacements.add(projectId);
    const suffix = randomBytes(16).toString('hex');
    const temporary = path.join(directory, `.upload-${suffix}.tmp`);
    const file = `${id}.${suffix}.bin`;
    const target = path.join(directory, file);
    let handle, published = false;
    try {
      const sizeOnDisk = async name => { const {handle,info} = await regularFile(path.join(directory,name)); await handle.close(); return info.size; };
      const entries = (await readdir(directory)).filter(name=>VERSION_FILE.test(name));
      const needed = entries.length ? await retainedVersions(projectId) : null;
      let retained = 0;
      for (const name of entries) {
        if (needed && !needed.has(name) && !readers.has(assetKey(projectId,name)) &&
          ![...(snapshotLeases.get(projectId) ?? [])].some(lease=>lease.get(name.split('.')[0]) === name)) {
          try { await rm(path.join(directory,name),{force:true}); continue; }
          catch { /* A concurrently open file may still be held on Windows. */ }
        }
        retained += await sizeOnDisk(name);
      }
      const available = PROJECT_MEDIA_BYTES - retained;
      handle = await open(temporary, 'wx+', 0o600);
      const digest = createHash('sha256');
      let size = 0;
      for await (const chunk of request.iterator({destroyOnReturn:false})) {
        size += chunk.length;
        checkUploadSize(mime,size);
        if (size > available) throw quotaError();
        digest.update(chunk);
        await handle.writeFile(chunk);
      }
      if (!request.complete) throw new MediaError(400,'UPLOAD_ABORTED','媒体上传已中断');
      if (digest.digest('hex') !== sha256) throw new MediaError(400,'INVALID_CONTENT_DIGEST','附件的 SHA-256 不一致');
      if (!await verifyProjectAssetFile(handle,size,mime)) throw new MediaError(415,'INVALID_MEDIA','文件内容与声明的附件格式不匹配');
      await handle.sync();
      await handle.close();
      handle = null;
      await rename(temporary,target);
      published = true;
      await syncDirectory(directory);
      return {
        asset:{id, name:original.name, mime, size, sha256, file},
        release:async keep => {
          try { if (!keep) await rm(target,{force:true}); }
          finally { activeReplacements.delete(projectId); }
        },
      };
    } catch (error) {
      activeReplacements.delete(projectId);
      if (published) await rm(target,{force:true}).catch(() => {});
      throw error;
    } finally {
      await handle?.close();
      await rm(temporary,{force:true}).catch(() => {});
    }
  }

  // Uploaded files are immutable. Capture their manifests under the upload queue,
  // then safely open one file at a time while building a bounded-memory backup.
  function snapshot(projectId, captureProject) {
    return serialized(projectId, async () => {
      const project = captureProject();
      const assets = await list(projectId, {snapshot:true});
      const leases = snapshotLeases.get(projectId) ?? new Set();
      const lease = new Map(assets.map(asset=>[asset.id,asset.file ?? `${asset.id}.bin`]));
      leases.add(lease);
      snapshotLeases.set(projectId,leases);
      return {project,assets,release() {
        leases.delete(lease);
        if (!leases.size) snapshotLeases.delete(projectId);
      }};
    });
  }

  function hasSnapshot(projectId, id) {
    const leases = snapshotLeases.get(projectId);
    return id === undefined ? Boolean(leases?.size) : Boolean(leases && [...leases].some(lease=>lease.has(id)));
  }

  function projectMediaInUse(projectId) {
    return receiving.has(projectId) || activeReplacements.has(projectId) || hasSnapshot(projectId) ||
      [...readers.keys()].some(key=>key.startsWith(`${projectId}/`));
  }

  // Publish bytes first, then atomically transfer the manifest. Before the
  // rename the original is authoritative. Afterwards any orphan bytes can
  // safely be removed by startup cleanup. Never overwrite an existing file.
  async function moveAsset(source,target,id){
    const from=path.join(source,id+'.bin'),to=path.join(target,id+'.bin');
    const manifest=path.join(target,id+'.json');
    if(await lstat(manifest).catch(e=>{if(e.code!=='ENOENT')throw e;}))throw conflict('目标附件已存在，无法覆盖。');
    try{
      try{await link(from,to);}
      catch(error){
        if(!['EXDEV','EPERM','ENOTSUP','ENOSYS','EMLINK'].includes(error.code))throw error;
        await copyFile(from,to,constants.COPYFILE_EXCL);
        const file=await open(to,'r+');
        try{await file.sync();}finally{await file.close();}
      }
    }catch(error){
      if(error.code==='EEXIST')throw conflict('目标文件已存在，无法覆盖。');
      throw error;
    }
    try{
      await syncDirectory(target);
      await rename(path.join(source,id+'.json'),manifest);
    }catch(error){await rm(to,{force:true});throw error;}
    try{
      await syncDirectory(target);await syncDirectory(source);
      await rm(from,{force:true});
    }catch{console.warn('附件已转移，待重启后清理残留文件。');}
  }

  function restoreAssets(projectId,entries,save){
    return serialized(projectId,async()=>{
      const target=await projectDirectory(projectId,true);
      const used=(await list(projectId)).reduce((n,item)=>n+item.size,0);
      let total=used;
      const moves=[];
      const names=new Set(await readdir(target));
      for(const entry of entries){
        if(names.has(entry.assetId+'.json')||names.has(entry.assetId+'.bin'))throw conflict('目标附件已存在，无法覆盖。');
        if(entry.kind!=='asset'||entry.projectId!==projectId||currentAsset(projectId,entry.assetId))throw conflict('附件与目标项目不匹配。');
        const source=await recycle.check(entry);
        const asset=await metadata(source,entry.assetId);
        if(asset.file||asset.size!==entry.size||asset.name!==entry.name)throw conflict('归档附件信息已改变。');
        const file=await assetFile(source,asset);
        try{
          if(!await verifyProjectAssetFile(file.handle,asset.size,asset.mime))throw conflict('归档附件格式校验失败。');
        }finally{await file.handle.close();}
        total+=asset.size;
        if(total>PROJECT_MEDIA_BYTES)throw quotaError();
        moves.push({source,entry});
      }
      const moved=[];
      for(const {entry} of moves)privateAssets.add(assetKey(projectId,entry.assetId));
      try{
        for(const move of moves){
          await moveAsset(move.source,target,move.entry.assetId);
          moved.push(move);
        }
        await save?.();
      }catch(error){
        // When the save outcome is uncertain a restart must reconcile the
        // project. Keep the bytes available for a possibly committed page.
        if(error.code!=='STORAGE_OUTCOME_UNKNOWN'){
          for(const {source,entry} of moved.reverse())await moveAsset(target,source,entry.assetId);
        }
        throw error;
      }finally{
        for(const {entry} of moves)privateAssets.delete(assetKey(projectId,entry.assetId));
      }
      for(const {entry} of moves){
        recycle.entries.delete(entry.trashId);
        await recycle.discard(entry.trashId).catch(()=>{});
      }
    });
  }

  function removeUnreferenced(projectId, ids, getReferences) {
    return serialized(projectId, async ()=>{
      const references=getReferences(),removed=[],kept=[];
      let directory;
      try{directory=await projectDirectory(projectId);}catch(error){if(error.code==='ENOENT')return {removed,kept};throw error;}
      for(const id of ids){
        if(references.has(id)||currentAsset(projectId,id)||hasSnapshot(projectId,id)||
          readers.has(assetKey(projectId,id))||privateAssets.has(assetKey(projectId,id))){kept.push(id);continue;}
        let asset;
        try{asset=await metadata(directory,id);}catch(error){if(error.status===404)continue;throw error;}
        if(!isVisualAssetMime(asset.mime)){kept.push(id);continue;}
        if(asset.file||!recycle)throw storageError();
        const file=await assetFile(directory,asset);
        await file.handle.close();
        const staged=await recycle.stage(readRecord(projectId).project,{kind:'asset',assetId:id,name:asset.name,size:asset.size});
        try{
          await moveAsset(directory,staged.dir,id);
        }catch(error){await staged.abort().catch(()=>{});throw error;}
        staged.publish();
        removed.push(id);
      }
      return {removed,kept};
    });
  }

  async function openAsset(projectId, expected) {
    if (privateAssets.has(assetKey(projectId, expected.id))) throw notFound();
    const directory = await projectDirectory(projectId);
    const asset = expected.file ? expected : await metadata(directory, expected.id);
    if (asset.name !== expected.name || asset.mime !== expected.mime || asset.size !== expected.size) throw storageError();
    return assetFile(directory, asset);
  }

  async function importFile(projectId, asset, sourceHandle) {
    const stream = sourceHandle.createReadStream({ start: 0, autoClose: false });
    stream.headers = { 'content-type': asset.mime, 'content-length': String(asset.size) };
    stream.complete = false;
    stream.once('end', () => { stream.complete = true; });
    try { return await upload(projectId, asset.name, stream, asset); }
    finally { stream.destroy(); }
  }

  async function reserveProject(projectId) {
    if (!ID.test(projectId)) throw invalidPath();
    const destination = mediaPath(projectId), parent = path.dirname(destination);
    if (isLegacyProject(projectId)) await safeDirectory(root);
    else {
      await safeDirectory(path.dirname(parent));
      await mkdir(parent,{mode:0o700});
    }
    await mkdir(destination, { mode: 0o700 });
    reservedProjects.add(projectId);
    await syncDirectory(parent);
  }

  async function discardReservedProject(projectId) {
    if (!reservedProjects.has(projectId)) throw invalidPath();
    await projectDirectory(projectId);
    await rm(mediaPath(projectId), { recursive: true });
    reservedProjects.delete(projectId);
    await syncDirectory(root);
  }

  async function serve(projectId, assetId, request, response, authorize = () => {}, { download = false, preview = false, allowDownload = true } = {}) {
    if (privateAssets.has(assetKey(projectId, assetId))) throw notFound();
    let directory;
    try { directory = await projectDirectory(projectId); }
    catch (error) { if (error.code === 'ENOENT') throw notFound(); throw error; }
    const asset = currentAsset(projectId, assetId) ?? await metadata(directory, assetId);
    const inline = isInlineProjectAsset(asset.mime) || preview && (asset.mime === 'application/pdf' || isModelMime(asset.mime));
    if (!allowDownload && (download || !inline))
      throw new MediaError(403,'DOWNLOAD_FORBIDDEN','当前页面仅可阅读，不能下载附件。');
    const key = assetKey(projectId,asset.file ?? asset.id);
    readers.set(key,(readers.get(key) ?? 0)+1);
    let handle;
    try {
      ({handle} = await assetFile(directory,asset));
      authorize();
      const etag = `"${asset.sha256 ?? asset.uploadSha256 ?? asset.id}"`;
      response.setHeader('ETag', etag);
      const match = request.headers['if-match'];
      if (match && match !== '*' && !match.split(/\s*,\s*/).includes(etag)) throw new MediaError(412,'ASSET_CHANGED','附件版本已变化，请重新读取');
      if (request.headers['if-none-match']?.split(/\s*,\s*/).some(value=>value==='*'||value.replace(/^W\//,'')===etag)) {
        response.writeHead(304,{'Cache-Control':'private, no-store'}); response.end(); return;
      }
      const range = byteRange(request.headers['if-range'] && request.headers['if-range'] !== etag ? undefined : request.headers.range, asset.size);
      response.setHeader('Accept-Ranges', 'bytes');
      if (range === false) {
        response.setHeader('Content-Range', `bytes */${asset.size}`);
        throw new MediaError(416, 'INVALID_RANGE', '媒体字节范围无效；每次请求仅支持一个范围');
      }
      const start = range?.start ?? 0; const end = range?.end ?? asset.size - 1;
      const attachment = download || !inline;
      const name = attachment ? projectAssetDownloadName(asset.name, asset.mime) : asset.name;
      const asciiName = attachment ? asset.id + name.slice(name.lastIndexOf('.')).toLowerCase() : asset.id;
      const encodedName = encodeURIComponent(name.toWellFormed()).replace(/['()*]/g, value => `%${value.charCodeAt(0).toString(16).toUpperCase()}`);
      response.writeHead(range ? 206 : 200, {
        'Content-Type': asset.mime, 'Content-Length': end - start + 1, 'Cache-Control': 'private, no-store',
        'Content-Disposition': `${attachment ? 'attachment' : 'inline'}; filename="${asciiName}"; filename*=UTF-8''${encodedName}`,
        ...(range ? { 'Content-Range': `bytes ${start}-${end}/${asset.size}` } : {}),
      });
      if (request.method === 'HEAD') { response.end(); return; }
      await pipeline(handle.createReadStream({ start, end, highWaterMark: 256 * 1024, autoClose: false }), response);
    } finally {
      try { await handle?.close(); }
      finally {
        const count = readers.get(key) - 1;
        if (count) readers.set(key,count); else readers.delete(key);
      }
    }
  }

  return { list, upload, serve, snapshot, openAsset, importFile, reserveProject, discardReservedProject, formUploadFiles, commitFormUploads,
    restoreAssets, removeUnreferenced, stageReplacement, projectMediaInUse, publicAsset, useCurrentRecord:callback => { readRecord = callback; } };
}
