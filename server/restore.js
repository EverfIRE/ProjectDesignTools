import {AI_RULES_FILE, aiRulesFileText} from '../public/core/ai-rules.js';
import { readdir, lstat } from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { validateProject } from '../public/core/operations.js';
import { boardAssetError } from '../public/core/visual-board.js';
import { createStorage } from './storage.js';
import { createMediaStorage, MEDIA_LIMITS } from './media.js';
import { isProjectAssetMime, isProjectAssetSize, projectAssetMime } from '../public/core/project-asset-types.js';
import { createPasswordRecord } from './password.js';
import { BackupError, safeRoot, safeRelativePath, openRelativeFile, fileChunks, isBackupMediaPath, verifyProjectAssetFile } from './backup-files.js';
import { BACKUP_FORMAT, BACKUP_VERSION, BACKUP_LIMITS, MIME_EXTENSION, collectMediaReferences, rewriteProjectMedia, projectContentBlocks } from './backup.js';

const ID = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;
const FILE_PATH = /^(?:project\.json|AI_RULES\.json|README\.md|pages\/[A-Za-z_][A-Za-z0-9_-]{0,63}\.md|diagrams\/[A-Za-z_][A-Za-z0-9_-]{0,63}\.mmd)$/;
const fail = message => { throw new BackupError(400, 'INVALID_BACKUP', message); };

async function readJsonFile(root, name, maximum, signal) {
  const chunks = [];
  for await (const chunk of fileChunks(await openRelativeFile(root, name, maximum))) { signal?.throwIfAborted(); chunks.push(chunk); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { fail(`${name} 不是有效 JSON`); }
}

async function inventory(root, directory = '', files = [], signal) {
  for (const entry of await readdir(path.join(root, directory), { withFileTypes: true })) {
    signal?.throwIfAborted();
    const relative = directory ? `${directory}/${entry.name}` : entry.name;
    safeRelativePath(relative);
    const info = await lstat(path.join(root, relative));
    if (info.isSymbolicLink() || (!info.isDirectory() && !info.isFile())) fail('备份中不能包含符号链接或特殊文件');
    if (info.isDirectory()) {
      if (!['pages', 'diagrams', 'media'].includes(relative)) fail(`备份中有未声明的目录：${relative}`);
      await inventory(root, relative, files, signal);
    } else {
      files.push(relative);
      if (files.length > BACKUP_LIMITS.files) fail('备份文件数量超过限制');
    }
  }
  return files;
}

/** Verify the entire extracted tree before creating project or media files. */
export async function validateBackupDirectory(directory, { signal } = {}) {
  signal?.throwIfAborted();
  const root = await safeRoot(directory);
  const manifest = await readJsonFile(root, 'manifest.json', BACKUP_LIMITS.manifestBytes, signal);
  if (!manifest || manifest.format !== BACKUP_FORMAT || manifest.version !== BACKUP_VERSION || !ID.test(manifest.projectId || '') || !Number.isSafeInteger(manifest.revision) || manifest.revision < 0) fail('不支持的备份格式或项目版本');
  if (!Array.isArray(manifest.files) || !manifest.files.length || manifest.files.length >= BACKUP_LIMITS.files || !Array.isArray(manifest.assets) || manifest.assets.length > BACKUP_LIMITS.files) fail('备份清单不完整或超过限制');
  const byPath = new Map(); let mediaBytes = 0; let textBytes = 0;
  for (const file of manifest.files) {
    if (!file || typeof file.path !== 'string' || !(FILE_PATH.test(file.path) || isBackupMediaPath(file.path)) || byPath.has(file.path) || !Number.isSafeInteger(file.size) || file.size < 0 || !/^[a-f0-9]{64}$/.test(file.sha256 || '')) fail('备份文件清单包含无效路径、大小、校验值或重复文件');
    safeRelativePath(file.path);
    if (file.path.startsWith('media/')) {
      if (!isProjectAssetSize(projectAssetMime(file.path), file.size)) fail('媒体大小无效或超过该格式的文件上限');
      mediaBytes += file.size;
    } else textBytes += file.size;
    if (file.path === AI_RULES_FILE && file.size > 32768) fail('AI_RULES.json 超过 32 KiB');
    if (file.path === 'project.json' && file.size > BACKUP_LIMITS.projectBytes) fail('项目数据超过 8 MiB');
    byPath.set(file.path, file);
  }
  if (mediaBytes > MEDIA_LIMITS.projectBytes || textBytes > BACKUP_LIMITS.textBytes) fail('备份超过媒体总量或文本 64 MiB 限制');
  const actual = await inventory(root, '', [], signal);
  if (actual.length !== byPath.size + 1 || actual.some(name => name !== 'manifest.json' && !byPath.has(name))) fail('备份包含未列入清单的文件，或缺少清单中的文件');
  const assetByPath = new Map(manifest.assets.map(asset => [asset?.path, asset]));
  let project;
  for (const file of manifest.files) {
    signal?.throwIfAborted();
    const opened = await openRelativeFile(root, file.path, file.size);
    if (opened.info.size !== file.size) { await opened.handle.close(); fail(`文件大小校验失败：${file.path}`); }
    const digest = createHash('sha256'); const projectChunks = [];
    let mediaValid = true;
    if (file.path.startsWith('media/')) {
      try { mediaValid = await verifyProjectAssetFile(opened.handle, file.size, assetByPath.get(file.path)?.mime); }
      catch (error) { await opened.handle.close(); throw error; }
    }
    for await (const chunk of fileChunks(opened)) {
      signal?.throwIfAborted(); digest.update(chunk);
      if (file.path === 'project.json') projectChunks.push(chunk);
    }
    if (digest.digest('hex') !== file.sha256) fail(`SHA-256 校验失败：${file.path}`);
    if (!mediaValid) fail(`媒体内容与清单声明的格式不匹配：${file.path}`);
    if (file.path === 'project.json') {
      try { project = validateProject(JSON.parse(Buffer.concat(projectChunks).toString('utf8')),{compact:true}); }
      catch (error) { fail(`项目数据不合法：${error.message}`); }
    }
  }
  if (!project || project.id !== manifest.projectId || project.revision !== manifest.revision || !byPath.has('README.md')) fail('备份清单与项目数据不一致');
  const expectedText = new Set(['project.json', 'README.md', ...project.pages.map(page => `pages/${page.id}.md`), ...project.documents.map(doc => `diagrams/${doc.id}.mmd`)]);
  if (project.aiRules) {
    expectedText.add(AI_RULES_FILE);
    // The backup contains a readable copy. Never import separate instructions
    // in place of the validated project, even if the outer manifest was rebuilt.
    const digest = createHash('sha256').update(aiRulesFileText(project.aiRules)).digest('hex');
    if (byPath.get(AI_RULES_FILE)?.sha256 !== digest) fail('AI_RULES.json 与项目规则不一致');
  }
  const textPaths = [...byPath.keys()].filter(name => !name.startsWith('media/'));
  if (expectedText.size !== textPaths.length || textPaths.some(name => !expectedText.has(name))) fail('页面或图表文件清单与项目不一致');
  const assetIds = new Set(); const assetPaths = new Set(); const assetsByUrl = new Map();
  for (const asset of manifest.assets) {
    if (!asset || !['project', 'bundled'].includes(asset.kind) || !isProjectAssetMime(asset.mime) || !isProjectAssetSize(asset.mime, asset.size) || typeof asset.name !== 'string' || !asset.name.trim() || asset.name !== asset.name.trim() || asset.name.length > 255 || /[/\\\u0000-\u001f\u007f]/u.test(asset.name) || ['.', '..'].includes(asset.name)) fail('媒体清单包含无效名称、类型或大小');
    const expectedId = asset.kind === 'project' ? /^a_[a-f0-9]{32}$/ : /^bundle_[a-f0-9]{32}$/;
    if (!expectedId.test(asset.id) || assetIds.has(asset.id) || assetPaths.has(asset.path) || asset.path !== `media/${asset.id}.${MIME_EXTENSION[asset.mime]}` || byPath.get(asset.path)?.size !== asset.size) fail('媒体映射与文件清单不一致');
    if (asset.kind === 'project' && asset.sourceUrl !== `/api/projects/${project.id}/assets/${asset.id}`) fail('媒体来源指向其他项目或无效地址');
    if (asset.kind === 'bundled') {
      if (typeof asset.sourceUrl !== 'string' || !asset.sourceUrl.startsWith('/assets/')) fail('内置媒体路径不合法');
      safeRelativePath(asset.sourceUrl.slice(1));
    }
    if (assetsByUrl.has(asset.sourceUrl)) fail('媒体来源地址重复');
    assetIds.add(asset.id); assetPaths.add(asset.path); assetsByUrl.set(asset.sourceUrl, asset);
  }
  const mediaPaths = [...byPath.keys()].filter(name => name.startsWith('media/'));
  if (assetPaths.size !== mediaPaths.length || mediaPaths.some(name => !assetPaths.has(name))) fail('媒体文件缺少恢复映射');
  const references = collectMediaReferences(project);
  const boardError = boardAssetError(project, id => assetsByUrl.get(`/api/projects/${project.id}/assets/${id}`));
  if (boardError) fail(boardError);
  for (const ref of references.local) if (!assetsByUrl.has(ref.pathname)) fail(`备份缺少页面引用的媒体：${ref.pathname}`);
  for (const block of projectContentBlocks(project)) {
    if (['image', 'video', 'pdf', 'model'].includes(block.type) && block.assetId && !block.url && !assetIds.has(block.assetId)) fail('备份缺少内容块引用的媒体');
  }
  return { root, manifest, project, byPath, references };
}

/** Publish a validated backup through the caller's existing storage and media owners. */
export async function restoreValidatedBackup({ backup, storage, media, password, readerPassword = null, accessMode = 'protected',discoverable,creatorHash,wpsAccess,wpsParticipantNames, name = backup.project.name, projectExists = id => storage.records.has(id) }) {
  let projectId; let published = false;
  try {
    for (let attempts = 0; attempts < 20; attempts++) {
      const candidate = `P${randomBytes(6).toString('hex').toUpperCase()}`;
      if (projectExists(candidate) || storage.records.has(candidate)) continue;
      try { await media.reserveProject(candidate); projectId = candidate; break; }
      catch (error) { if (error.code !== 'EEXIST') throw error; }
    }
    if (!projectId) throw new Error('无法生成新的项目码，请重试');
    const urls = new Map(); const ids = new Map();
    for (const asset of backup.manifest.assets) {
      const file = await openRelativeFile(backup.root, asset.path, asset.size);
      let restored;
      try { restored = await media.importFile(projectId, { ...asset, sha256: backup.byPath.get(asset.path).sha256 }, file.handle); }
      finally { await file.handle.close(); }
      urls.set(asset.sourceUrl, restored.url); ids.set(asset.id, restored.id);
    }
    for (const ref of backup.references.local) {
      const target = `${urls.get(ref.pathname)}${ref.suffix}`;
      urls.set(ref.original, target); urls.set(ref.url, target);
    }
    const project = validateProject({ ...rewriteProjectMedia(backup.project, urls, ids), name, id: projectId, revision: 0, updatedAt: new Date().toISOString() },{compact:true});
    const record = { version: 1, project, accessMode, ...(creatorHash&&{creatorHash}), ...(discoverable!==undefined?{discoverable}:{}), accessRevision: 0, password, readerPassword,...(accessMode==='wps'?{wpsAccess}:{}), appliedOperations: [], dedupeFloorRevision: 0 };
    if (accessMode === 'wps' && wpsParticipantNames) record.wpsParticipantNames = wpsParticipantNames;
    try { await storage.save(record); published = true; }
    catch (error) {
      published = Boolean(error.committed);
      // A rename followed by a directory-sync failure must never be retried as a new project.
      if (published) { storage.records.set(projectId, record); error.restoredRecord = record; }
      throw error;
    }
    storage.records.set(projectId, record);
    return record;
  } finally {
    if (projectId && !published) await media.discardReservedProject(projectId);
  }
}

/** Offline only: the normal data-directory lock prevents use alongside a running server. */
export async function restoreProjectBackup({ sourceDir, dataDir, password }) {
  const backup = await validateBackupDirectory(sourceDir);
  const credential = await createPasswordRecord(password);
  const storage = await createStorage(dataDir);
  try {
    const media = await createMediaStorage(storage.directory, storage.records, {isLegacyProject:storage.isLegacyProject});
    const { project } = await restoreValidatedBackup({ backup, storage, media, password: credential });
    return { projectId: project.id, name: project.name, sourceProjectId: backup.project.id, sourceRevision: backup.project.revision, revision: 0, assets: backup.manifest.assets.length, editorPasswordReset: true };
  } finally { await storage.close(); }
}
