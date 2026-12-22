import { validateProject, LIMITS } from './core/operations.js';
import { compactProject } from './core/resources.js';
import { digestBlob } from './core/portable-archive.js';
import { storageKey } from './workspace-context.js';
import { PROJECT_MEDIA_BYTES, PROJECT_MEDIA_LIMIT_LABEL, isProjectAssetMime, isProjectAssetSize, projectAssetMime, verifyProjectAssetBlob } from './core/project-asset-types.js';
import { SMART_AUTOMATION_PROJECT_INBOX } from './core/smart-document-automation.js';
import { collectSmartAutomationChanges, collectSmartAutomationDue, hasSmartAutomationDue } from './core/smart-document-automation-events.js';
import { markSmartNotificationsRead, mergeNotices, SMART_NOTIFICATION_ID, smartNotificationInbox } from './core/smart-notification-inbox.js';
import {isVisualAssetMime,projectMediaIds,projectMediaURLs,projectOwnedMediaId} from './core/embedded-media.js';
import {boardAssetIds} from './core/visual-board.js';
import {AI_RULES_FILE, aiRulesFileText} from './core/ai-rules.js';
import {collectFolderImages, pendingFolderImages} from './local-project-images.js';
import {createBoundedCache} from './core/bounded-cache.js';
import {LOCAL_PROJECT_ID as ID, MAX_LOCAL_ASSETS as ASSET_COUNT, readLocalManifest, sameDirectory, scanLocalProjects} from './local-project-folders.js';

const ASSET_ID = /^a_[a-f0-9]{32}$/;
const DISCOVERY_ROOTS = 'local-discovery-roots';
const STORES = ['projects', 'assets', 'settings', 'folders'];
const WORKSPACE_ID = /^ws_[a-f0-9]{64}$/;
const DATABASE_PREFIX = 'linkweave:local-projects:v1:';
const browserBackupKey = id => 'folder-backup:' + id;
const localInboxRecipients = new Set([SMART_AUTOMATION_PROJECT_INBOX]);
// A directory handle has no portable identity for a Web Lock key, and two
// linked workspaces can hold distinct handles for the same physical folder.
function withFolderFiles(mode, work) {
  const locks = globalThis.navigator?.locks;
  return locks ? locks.request('wenshu:local-folder-files', {mode}, work) : work();
}

let importQueue = Promise.resolve();
function withProjectImport(work) {
  const locks = globalThis.navigator?.locks;
  if (locks) return locks.request('wenshu:local-project-import', work);
  const result = importQueue.then(work);
  importQueue = result.catch(() => {});
  return result;
}

const newestFirst = (a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id);

// A record can link a folder's current ID to an older imported ID. Group all
// related entries before choosing which one to display or reopen.
async function groupProjects(entries) {
  const parents = entries.map((_, index) => index);
  function root(index) {
    while (index !== parents[index]) {
      parents[index] = parents[parents[index]];
      index = parents[index];
    }
    return index;
  }
  const byId = new Map(), folders = [];
  for (const [index, entry] of entries.entries()) {
    for (const id of entry.ids) {
      if (byId.has(id)) parents[root(index)] = root(byId.get(id));
      else byId.set(id, index);
    }
    if (!entry.binding?.handle) continue;
    for (const other of folders) {
      if (root(index) !== root(other) && await sameDirectory(entry.binding.handle, entries[other].binding.handle)) {
        parents[root(index)] = root(other);
        break;
      }
    }
    folders.push(index);
  }
  const groups = new Map();
  for (const [index, entry] of entries.entries()) {
    const key = root(index);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(entry);
  }
  return [...groups.values()];
}

function representative(group, preferredId) {
  return group.find(entry => entry.record.id === preferredId) ?? group.reduce((best, entry) =>
    (Number(!!entry.recoveryGeneration) - Number(!!best.recoveryGeneration) ||
      newestFirst(entry.record, best.record)) < 0 ? entry : best);
}

function localNotificationState(previous, project, now) {
  const state = previous.smartNotifications;
  const after = state?.watermark ?? now;
  const watermark = Math.max(after, now);
  const due = after < watermark && hasSmartAutomationDue(previous.project)
    ? collectSmartAutomationDue(previous.project, { after, through:watermark, recipientIds:localInboxRecipients }) : [];
  const committed = project !== previous.project;
  const changed = committed ? collectSmartAutomationChanges(previous.project, project, { now, recipientIds:localInboxRecipients }) : [];
  if (!state && !due.length && !changed.length && !hasSmartAutomationDue(project)) return undefined;
  if (!committed && state && !due.length) return state;
  return { watermark, notices:mergeNotices(state?.notices ?? [], [...due, ...changed], project.revision) };
}

const clone = value => structuredClone(value);
const failure = (code, message, details = {}) => Object.assign(new Error(message), { code, ...details });
const conflict = () => failure('LOCAL_CONFLICT', '此本地工程已在另一页面修改，当前草稿已保留；请刷新或另存副本后重试。');
const missing = () => failure('LOCAL_NOT_FOUND', '找不到此本地工程，它可能已经被删除。');
const folderFailure = (message, cause, code = 'LOCAL_FOLDER_UNAVAILABLE') => failure(code,
  `${message}；工程仍保存在此浏览器中，尚未确认写入所选文件夹。`, { fallback: 'browser-local', cause });
const folderConflict = (message = '所选文件夹已有外部修改，请从文件夹打开工程或另选保存位置') =>
  folderFailure(message, undefined, 'LOCAL_FOLDER_CONFLICT');

function randomId(prefix) {
  const bytes = new Uint8Array(16);
  if (!globalThis.crypto?.getRandomValues) throw failure('LOCAL_STORAGE_UNAVAILABLE', '浏览器无法生成独立工程编号，请使用支持 IndexedDB 的浏览器。');
  globalThis.crypto.getRandomValues(bytes);
  return prefix + [...bytes].map(value => value.toString(16).padStart(2, '0')).join('');
}
function projectName(value) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > LIMITS.name) throw failure('LOCAL_INVALID_NAME', `工程名称应为 1–${LIMITS.name} 个字符。`);
  return value.trim();
}
function checkId(id) { if (typeof id !== 'string' || !ID.test(id)) throw failure('LOCAL_INVALID_ID', '本地工程编号无效。'); return id; }
function emptyProject(name, id) {
  const now = new Date().toISOString();
  return { id, name, revision: 0, createdAt: now, updatedAt: now, pages: [], documents: [{ id: 'first_diagram', name: '第一张图表',
    mode: 'graph', source: '', graph: { direction: 'LR', nodes: [], edges: [], groups: [] } }] };
}
function assetName(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 255 || /[/\\\u0000-\u001f\u007f]/u.test(value) || ['.', '..'].includes(value.trim())) {
    throw failure('LOCAL_INVALID_ASSET', '媒体名称不能为空或包含路径，最长 255 个字符。');
  }
  return value.trim();
}
function assetReference(value) {
  const id = typeof value === 'string' && value.startsWith('local-asset:') ? value.slice(12).split(/[?#]/,1)[0] : value;
  if (typeof id !== 'string' || !ASSET_ID.test(id)) throw failure('LOCAL_INVALID_ASSET', '本地媒体编号无效。');
  return id;
}
function missingReferences(project, assets) {
  const available = new Set(assets.map(asset => asset.id));
  const missing = new Set();
  for (const id of boardAssetIds(project)) if (!available.has(id)) missing.add(id);
  for (const url of projectMediaURLs(project)) {
    const id = projectOwnedMediaId(url);
    if (id && !available.has(id)) missing.add(id);
  }
  return missing;
}
function verifyReferences(project, assets, allowed = new Set()) {
  for (const id of missingReferences(project, assets)) {
    if (!allowed.has(id)) throw failure('LOCAL_ASSET_MISSING', '工程引用的本地媒体缺失，未保存此修改。');
  }
}
const readableAsset = asset => asset.blob instanceof Blob && asset.blob.size === asset.size && /^[a-f0-9]{64}$/.test(asset.sha256 || '');
function publicAsset(asset) { return { id: asset.id, name: asset.name, mime: asset.mime, size: asset.size, sha256: asset.sha256, url: `local-asset:${asset.id}` }; }
function metadata(row, folderBound = false) {
  return { id: row.id, name: row.name, kind: row.kind, version: row.version, createdAt: row.createdAt,
    updatedAt: row.updatedAt, assetCount: row.assetCount, folderBound, ...(row.directoryOnly && {directoryOnly:true}),
    ...(row.browserBackup && {browserBackup:row.browserBackup}) };
}
function publicRecord(row, folder = false) {
  if (!row) return null;
  const project = validateProject(row.project);
  if (project.id !== row.id || project.name !== row.name || !Number.isSafeInteger(row.version) || row.version < 1) {
    throw failure('LOCAL_DATA_INVALID', '本地工程记录不一致，请保留浏览器数据并恢复备份。');
  }
  return { ...metadata(row, Boolean(folder)), project,
    folderSavedVersion: folder?.changedOnDisk ? null : folder?.savedVersion ?? null, folderSavedAt: folder?.savedAt ?? null,
    folderNeedsSync: Boolean(folder && !folder.changedOnDisk && row.version > (folder.savedVersion ?? folder.importedVersion ??
      (folder.sourceProjectId === row.id ? 0 : row.version))) };
}
function requestResult(request) {
  return new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
}
function storageFailure(error) {
  if (typeof error?.code === 'string' && error.code.startsWith('LOCAL_')) return error;
  return failure('LOCAL_STORAGE_ERROR', error?.name === 'QuotaExceededError'
    ? '浏览器存储空间不足，工程尚未保存；请导出备份或腾出空间后重试。'
    : '本地工程未能保存到浏览器存储，当前内容已保留；请导出备份后重试。', { cause: error });
}
async function prepareAssets(values = [], {signal} = {}) {
  if (!Array.isArray(values) || values.length > ASSET_COUNT) throw failure('LOCAL_INVALID_ASSET', '媒体列表无效或数量过多。');
  const result = [], ids = new Set();
  let total = 0;
  for (const value of values) {
    signal?.throwIfAborted();
    if (!value || !(value.blob instanceof Blob)) throw failure('LOCAL_INVALID_ASSET', '媒体文件内容缺失。');
    const id = value.id === undefined ? randomId('a_') : assetReference(value.id);
    if (ids.has(id)) throw failure('LOCAL_INVALID_ASSET', '同一工程不能包含重复媒体编号。');
    ids.add(id);
    const mime = isProjectAssetMime(value.mime) ? value.mime : projectAssetMime(value.name, value.mime || value.blob.type);
    if (!isProjectAssetMime(mime) || !isProjectAssetSize(mime, value.blob.size) ||
      (value.size !== undefined && value.size !== value.blob.size)) throw failure('LOCAL_INVALID_ASSET', '媒体格式或文件大小无效。');
    if (!await verifyProjectAssetBlob(value.blob, mime)) throw failure('LOCAL_INVALID_ASSET', '文件内容与声明的附件格式不匹配。');
    total += value.blob.size;
    if (total > PROJECT_MEDIA_BYTES) throw failure('LOCAL_INVALID_ASSET', `工程媒体总量超过 ${PROJECT_MEDIA_LIMIT_LABEL}。`);
    const digest = await digestBlob(value.blob, {signal});
    if (value.sha256 !== undefined && value.sha256 !== digest.sha256) throw failure('LOCAL_ASSET_CORRUPT', '媒体校验失败，文件内容与清单不一致。');
    result.push({ id, name: assetName(value.name), mime, size: value.blob.size, sha256: digest.sha256,
      blob: value.blob.type === mime ? value.blob : value.blob.slice(0, value.blob.size, mime) });
  }
  return result;
}

async function openProjectStore({ workspaceId, indexedDB, legacyStorage, automationNow }) {
  const db = await new Promise((resolve, reject) => {
    let request;
    try { request = indexedDB.open(DATABASE_PREFIX + workspaceId, 1); }
    catch (error) { reject(storageFailure(error)); return; }
    let blocked = false;
    request.onupgradeneeded = () => {
      const database = request.result;
      database.createObjectStore('projects', { keyPath: 'id' });
      database.createObjectStore('assets', { keyPath: ['projectId', 'id'] }).createIndex('projectId', 'projectId');
      database.createObjectStore('settings', { keyPath: 'key' });
      database.createObjectStore('folders', { keyPath: 'id' });
    };
    request.onsuccess = () => { if (blocked) request.result.close(); else resolve(request.result); };
    request.onerror = () => reject(storageFailure(request.error));
    request.onblocked = () => { blocked = true; reject(failure('LOCAL_STORAGE_BLOCKED', '另一络简页面正在使用旧版存储，请关闭该页面后重试。')); };
  });
  let closed = false;
  const urls = new Map();
  const folderQueues = new Map();
  const diskHeads = new Map();
  const folderImageState = createBoundedCache({maxEntries:8,maxWeight:8});
  function copyImages(project, assets, retry = false, importedImageSources) {
    // An unreachable URL should not delay every keystroke in a directory.
    const {recentFailures, importedSources} = folderImageState.get(project.id) ??
      folderImageState.set(project.id, {
        recentFailures:createBoundedCache({maxEntries:256,maxWeight:256}),
        importedSources:createBoundedCache({maxEntries:256,maxWeight:256}),
      });
    for (const [id,path] of importedImageSources ?? []) importedSources.set(id,path);
    const recover = async id => {
      // Older installations could leave originals in the project's own
      // browser backup. Read only explicitly referenced, absent images.
      const old = await transaction(['assets'],'readonly',stores=>requestResult(stores.assets.get([project.id,id])));
      if (old?.mime?.startsWith('image/') && readableAsset(old)) return (await prepareAssets([old]))[0];
    };
    return collectFolderImages(project, assets, {recentFailures,retry:retry||!!importedImageSources?.length,importedSources,recover});
  }
  db.onversionchange = () => { closed = true; db.close(); revokeAssetURLs(); };

  async function transaction(names, mode, work) {
    if (closed) throw failure('LOCAL_STORAGE_CLOSED', '本地工程存储连接已关闭，请重新加载页面。');
    let tx;
    try {
      try { tx = db.transaction(names, mode, mode === 'readwrite' ? { durability: 'strict' } : undefined); }
      catch (error) { if (error.name !== 'TypeError') throw error; tx = db.transaction(names, mode); }
      const done = new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error || new DOMException('Local storage transaction aborted', 'AbortError'));
        tx.onerror = () => {}; // onabort is the authoritative failure signal.
      });
      done.catch(() => {});
      const stores = Object.fromEntries(names.map(name => [name, tx.objectStore(name)]));
      let value;
      try { value = await work(stores, tx); }
      catch (error) { try { tx.abort(); } catch {} await done.catch(() => {}); throw error; }
      await done;
      return value;
    } catch (error) { throw storageFailure(error); }
  }
  const allAssets = (store, id) => requestResult(store.index('projectId').getAll(id));
  async function clearAssets(store, id) {
    const keys = await requestResult(store.index('projectId').getAllKeys(id));
    for (const key of keys) store.delete(key);
  }
  async function read(id) {
    checkId(id);
    return transaction(['projects', 'folders'], 'readonly', async stores => {
      const [row, folder] = await Promise.all([requestResult(stores.projects.get(id)), requestResult(stores.folders.get(id))]);
      return publicRecord(row, folder);
    });
  }
  async function readSmartNotifications(id) {
    return updateSmartNotifications(id);
  }
  async function markSmartNotificationRead(id, noticeId) {
    if (typeof noticeId !== 'string' || !SMART_NOTIFICATION_ID.test(noticeId)) throw failure('LOCAL_INVALID_ID', '通知编号无效。');
    return updateSmartNotifications(id, noticeId);
  }
  async function updateSmartNotifications(id, noticeId) {
    checkId(id);
    return transaction(['projects'], 'readwrite', async stores => {
      const row = await requestResult(stores.projects.get(id));
      if (!row) throw missing();
      const now = automationNow();
      const project = validateProject(row.project);
      const active = localNotificationState({...row, project}, project, now);
      const next = noticeId ? markSmartNotificationsRead(active, SMART_AUTOMATION_PROJECT_INBOX, new Set([noticeId]), now) : active;
      if (next !== row.smartNotifications) stores.projects.put({ ...row, smartNotifications:next });
      return smartNotificationInbox(next, SMART_AUTOMATION_PROJECT_INBOX);
    });
  }
  async function projectEntries({ foldersOnly = false } = {}) {
    return transaction(['projects', 'folders'], 'readonly', async stores => {
      const bindings = await requestResult(stores.folders.getAll());
      const byId = new Map(bindings.map(binding => [binding.id, binding]));
      const rows = foldersOnly
        ? await Promise.all(bindings.map(({id}) => requestResult(stores.projects.get(id))))
        : await requestResult(stores.projects.getAll());
      return rows.filter(row => row && (!foldersOnly || row.kind === 'local')).map(row => {
        const binding = byId.get(row.id);
        return { record:{...metadata(row, !!binding),...(binding && {bindingId:binding.bindingId,storageWorkspaceId:workspaceId})}, binding, recoveryGeneration:row.recoveryGeneration,
          ids:new Set([row.id, row.sourceProjectId, binding?.sourceProjectId, binding?.diskProjectId, binding?.observedProjectId].filter(Boolean)) };
      });
    });
  }
  function hasProject(id) {
    return transaction(['projects'], 'readonly', stores => requestResult(stores.projects.getKey(id)));
  }
  function hasFolder(id) {
    return transaction(['projects', 'folders'], 'readonly', async stores => {
      const folderId = await requestResult(stores.folders.getKey(id));
      return folderId !== undefined && (await requestResult(stores.projects.get(id)))?.kind === 'local';
    });
  }
  async function verifyPersisted(record, assets) {
    const saved = assets ? await verifyBundleSnapshot(record.id) : { project: (await read(record.id))?.project };
    if (JSON.stringify(saved.project) !== JSON.stringify(record.project)) throw failure('LOCAL_VERIFY_FAILED', '保存后的工程校验不一致，源工程仍应保留。');
    if (assets && (saved.assets.length !== assets.length || assets.some(asset => !saved.assets.some(item => item.id === asset.id && item.sha256 === asset.sha256)))) {
      throw failure('LOCAL_VERIFY_FAILED', '保存后的媒体校验不一致，源工程仍应保留。');
    }
    return record;
  }
  function newRow({ name, project, assets, kind = 'local', allowMissingReferences = false }) {
    if (!['local', 'demo'].includes(kind)) throw failure('LOCAL_INVALID_KIND', '本地工程类型无效。');
    const id = randomId('local_'), now = new Date().toISOString();
    const source = project || emptyProject(name, id);
    const normalized = validateProject({ ...clone(source), id, name: projectName(name ?? source.name), updatedAt: now });
    if (!allowMissingReferences) verifyReferences(normalized, assets);
    const smartNotifications = hasSmartAutomationDue(normalized) ? { watermark:automationNow(), notices:[] } : undefined;
    return { id, name: normalized.name, kind, version: 1, project: normalized, createdAt: now, updatedAt: now,
      ...(smartNotifications ? { smartNotifications } : {}),
      assetCount: assets.length, mediaBytes: assets.reduce((sum, asset) => sum + asset.size, 0) };
  }
  async function insert(stores, row, assets) {
    await requestResult(stores.projects.add({...row, project:compactProject(row.project)}));
    for (const asset of assets) stores.assets.put({ ...asset, projectId: row.id });
    return publicRecord(row);
  }
  async function create(options = {}) {
    return createRecord(options);
  }
  async function createRecord({ name, project, assets: values = [], kind = 'local', folder },
    { allowMissingReferences = false, sourceSnapshot, sourceProjectId, readOnlyFolderHash, recoveryGeneration } = {}) {
    if (folder && !sourceSnapshot) {
      await permission(folder, 'readwrite');
      if (await rootManifest(folder, true)) throw folderFailure('所选文件夹已有工程，请使用“导入工程文件夹”或选择空文件夹', undefined, 'LOCAL_FOLDER_OCCUPIED');
    }
    const assets = await prepareAssets(values), row = newRow({ name, project, assets, kind, allowMissingReferences });
    if (sourceProjectId) row.sourceProjectId = sourceProjectId;
    if (readOnlyFolderHash) row.readOnlyFolderHash = readOnlyFolderHash;
    if (recoveryGeneration) row.recoveryGeneration = recoveryGeneration;
    if (sourceSnapshot && (await rootManifest(folder)).hash !== sourceSnapshot.hash) {
      throw failure('LOCAL_FOLDER_CONFLICT', '读取期间文件夹已被修改，请重新导入工程文件夹。');
    }
    const record = await transaction(['projects', 'assets', 'settings', 'folders'], 'readwrite', async stores => {
      const result = await insert(stores, row, assets);
      if (folder) stores.folders.add({ id:row.id, handle:folder, bindingId:randomId('b_'),
        sourceProjectId:sourceSnapshot?.manifest.projectId ?? row.id, savedVersion:null, manifestHash:sourceSnapshot?.hash ?? null,
        ...(sourceSnapshot ? { importedVersion:row.version } : {}) });
      if (kind === 'demo') {
        const setting = await requestResult(stores.settings.get('demo'));
        if (setting?.id && await requestResult(stores.projects.get(setting.id))) throw failure('LOCAL_DEMO_EXISTS', '示例工程已存在，请打开它或显式重置示例。');
        stores.settings.put({ key: 'demo', id: row.id, deleted: false });
      }
      return result;
    });
    await verifyPersisted(record,assets);
    if(!folder)return record;
    if(sourceSnapshot)return read(row.id);
    try{await flushFolder(row.id);}
    catch(error){return {...await read(row.id),folderSyncError:error.message};}
    return read(row.id);
  }
  async function save(id, project, { expectedVersion, assets: values, importedMissingAssetIds = [] } = {}) {
    checkId(id);
    const normalized = validateProject(project);
    if (normalized.id !== id) throw failure('LOCAL_INVALID_ID', '工程内容与本地记录编号不一致。');
    const supplied = values === undefined ? undefined : await prepareAssets(values);
    const record = await transaction(['projects', 'assets', 'folders'], 'readwrite', async stores => {
      const previous = await requestResult(stores.projects.get(id));
      if (!previous) throw missing();
      if (previous.directoryOnly) throw conflict();
      if (expectedVersion !== undefined && previous.version !== expectedVersion) throw conflict();
      const keys = await requestResult(stores.assets.index('projectId').getAllKeys(id));
      const existingAssets = keys.map(([, id]) => ({id})), assets = supplied ?? existingAssets;
      const priorProject = validateProject(previous.project);
      const allowed = missingReferences(priorProject, existingAssets);
      for (const assetId of importedMissingAssetIds) allowed.add(assetReference(assetId));
      verifyReferences(normalized, assets, allowed);
      const next = { ...previous, name: normalized.name, project: normalized, version: previous.version + 1, updatedAt: normalized.updatedAt,
        ...(supplied && {assetCount: assets.length, mediaBytes: assets.reduce((sum, asset) => sum + asset.size, 0)}) };
      const smartNotifications = localNotificationState({...previous, project:priorProject}, normalized, automationNow());
      if (smartNotifications) next.smartNotifications = smartNotifications;
      if (supplied) { await clearAssets(stores.assets, id); for (const asset of assets) stores.assets.put({ ...asset, projectId: id }); }
      stores.projects.put({...next, project:compactProject(next.project)});
      return publicRecord(next, await requestResult(stores.folders.get(id)));
    });
    if (supplied) revokeAssetURLs(id);
    return verifyPersisted(record, supplied);
  }
  async function remove(id, { expectedVersion, recordOnly=false, bindingId, confirmName, storageWorkspaceId, linkedBindings=[] } = {}) {
    checkId(id);
    if (storageWorkspaceId && storageWorkspaceId !== workspaceId) throw conflict();
    if (linkedBindings.length && !recordOnly) throw conflict();
    const targets = [{id,version:expectedVersion,bindingId}, ...linkedBindings];
    const result = await transaction(STORES, 'readwrite', async stores => {
      // A folded workspace row can represent multiple old imports. Check the
      // complete selection inside one transaction before removing any copy.
      const rows = [];
      for (const target of targets) {
        const row = await requestResult(stores.projects.get(checkId(target.id)));
        if (!row) { if (recordOnly || expectedVersion !== undefined) throw missing(); return { deleted:true,id }; }
        if (target.version !== undefined && row.version !== target.version) throw conflict();
        if (recordOnly) {
          const binding = await requestResult(stores.folders.get(row.id));
          if (!binding || binding.bindingId !== target.bindingId || target.version === undefined || row.name !== confirmName) throw conflict();
          if (targets.length > 1 && (row.kind !== 'local' || row.recoveryGeneration || row.directoryOnly)) throw conflict();
        }
        rows.push(row);
      }
      const demo = await requestResult(stores.settings.get('demo'));
      for (const row of rows) {
        if (row.kind === 'demo' || demo?.id === row.id) stores.settings.put({ key: 'demo', id: null, deleted: true, deletedAt: new Date().toISOString() });
        await clearAssets(stores.assets, row.id);
        stores.settings.delete(browserBackupKey(row.id));
        stores.folders.delete(row.id); stores.projects.delete(row.id);
      }
      return { deleted: true, id };
    });
    for (const target of targets) { diskHeads.delete(target.id); revokeAssetURLs(target.id); }
    return result;
  }
  async function removeMedia(id, ids, {expectedVersion} = {}) {
    checkId(id);
    if(!Array.isArray(ids)||ids.some(asset=>!ASSET_ID.test(asset)))throw failure('INVALID_MEDIA_IDS','媒体标识无效。');
    return transaction(['projects','assets','folders'],'readwrite',async stores=>{
      const row=await requestResult(stores.projects.get(id));
      if(!row)throw missing();
      if(row.directoryOnly||row.version!==expectedVersion)throw conflict();
      const references=projectMediaIds(validateProject(row.project)),removed=[],kept=[];
      let mediaBytes=row.mediaBytes;
      for(const assetId of new Set(ids)){
        const asset=await requestResult(stores.assets.get([id,assetId]));
        if(!asset)continue;
        if(references.has(assetId)||!isVisualAssetMime(asset.mime)){kept.push(assetId);continue;}
        stores.assets.delete([id,assetId]);removed.push(assetId);mediaBytes-=asset.size;
      }
      if(removed.length){
        row.assetCount-=removed.length;row.mediaBytes=mediaBytes;row.version++;
        stores.projects.put(row);
      }
      return {removed,kept,record:publicRecord(row,await requestResult(stores.folders.get(id)))};
    });
  }
  async function ensureDemo(seed, { reset = false } = {}) {
    if (!reset) {
      const existing = await transaction(['projects', 'settings', 'folders'], 'readonly', async stores => {
        const setting = await requestResult(stores.settings.get('demo'));
        if (setting?.deleted) return null;
        const row = setting?.id ? await requestResult(stores.projects.get(setting.id)) : null;
        return row ? publicRecord(row, await requestResult(stores.folders.get(row.id))) : undefined;
      });
      if (existing !== undefined) return existing;
    }
    const bundle = seed?.project ? seed : { project: seed, assets: [] };
    const assets = await prepareAssets(bundle.assets || []);
    const row = newRow({ name: bundle.project?.name || '示例工程', project: bundle.project, assets, kind: 'demo' });
    let created = false, replacedId;
    const record = await transaction(STORES, 'readwrite', async stores => {
      const setting = await requestResult(stores.settings.get('demo'));
      if (!reset && setting?.deleted) return null;
      const previous = setting?.id ? await requestResult(stores.projects.get(setting.id)) : null;
      if (previous && !reset) return publicRecord(previous, await requestResult(stores.folders.get(previous.id)));
      if (previous) { replacedId = previous.id; await clearAssets(stores.assets, previous.id); stores.projects.delete(previous.id); stores.folders.delete(previous.id); }
      const result = await insert(stores, row, assets);
      stores.settings.put({ key: 'demo', id: row.id, deleted: false });
      created = true; return result;
    });
    if (replacedId) revokeAssetURLs(replacedId);
    return created ? verifyPersisted(record, assets) : record;
  }
  async function importBundle(bundle, { name, kind = 'local' } = {}) {
    if (!bundle?.project || !Array.isArray(bundle.assets)) throw failure('LOCAL_INVALID_BUNDLE', '本地工程副本缺少项目或媒体列表。');
    return create({ name: name ?? bundle.project.name, project: bundle.project, assets: bundle.assets, kind });
  }
  async function readAssetSnapshot(id, browserBackup = false) {
    checkId(id);
    return transaction(['projects', 'assets', 'settings'], 'readonly', async stores => {
      let [row, assets] = await Promise.all([requestResult(stores.projects.get(id)), allAssets(stores.assets, id)]);
      if (browserBackup && row?.directoryOnly) row = (await requestResult(stores.settings.get(browserBackupKey(id))))?.row;
      if (!row) throw missing();
      if (row.directoryOnly) throw conflict();
      return { row, assets };
    });
  }
  async function listAssetMetadata(id) {
    const {assets}=await readAssetSnapshot(id);
    return assets.filter(readableAsset).map(publicAsset);
  }
  async function listPreviewAssets(id) {
    checkId(id);
    const assets = await transaction(['projects', 'assets'], 'readonly', async stores => {
      const row = await requestResult(stores.projects.get(id));
      if (!row) throw missing();
      // Whiteboards fetch only visible tiles and originals. Avoid opening every
      // Blob at project startup, except where the same asset has another use.
      const lazy = new Set(boardAssetIds(row.project));
      if (!lazy.size) return allAssets(stores.assets, id);
      const resources = row.project.resources.filter(resource => resource.type !== 'visualBoard');
      for (const other of projectMediaIds({...row.project, resources})) lazy.delete(other);
      const keys = await requestResult(stores.assets.index('projectId').getAllKeys(id));
      return Promise.all(keys.filter(([, assetId]) => !lazy.has(assetId)).map(key => requestResult(stores.assets.get(key))));
    });
    return assets.filter(readableAsset).map(({ id, blob }) => ({ id, blob }));
  }
  async function exportBundle(id) {
    return verifyBundleSnapshot(id, { requireReferences: true });
  }
  async function verifyBundleSnapshot(id, { requireReferences = false, verifiedHashes = new Set(), browserBackup = false } = {}) {
    const { row, assets: stored } = await readAssetSnapshot(id, browserBackup), record = publicRecord(row);
    if (row.assetCount !== stored.length || row.mediaBytes !== stored.reduce((sum, asset) => sum + asset.size, 0)) {
      throw failure('LOCAL_ASSET_MISSING', '本地媒体列表不完整，源工程仍应保留。');
    }
    if (requireReferences && missingReferences(record.project, stored).size) {
      throw failure('LOCAL_ASSET_MISSING', '工程缺少部分媒体原件，无法导出完整备份。请在原工程中恢复媒体，或替换缺失的附件。');
    }
    const assets = [];
    for (const asset of stored) {
      if (!readableAsset(asset) || !verifiedHashes.has(asset.sha256) && (await digestBlob(asset.blob)).sha256 !== asset.sha256) {
        throw failure('LOCAL_ASSET_CORRUPT', '本地媒体校验失败，源工程仍应保留。');
      }
      assets.push({ ...publicAsset(asset), blob: asset.blob });
    }
    return { format: 'wenshu-local-project', version: 1, recordVersion: record.version, project: record.project, assets };
  }
  async function putAsset(id, value, { idempotent = false } = {}) {
    checkId(id);
    if (idempotent) assetReference(value?.id);
    const [asset] = await prepareAssets([value]);
    const saved = await transaction(['projects', 'assets'], 'readwrite', async stores => {
      const row = await requestResult(stores.projects.get(id)); if (!row) throw missing();
      if (row.directoryOnly) throw conflict();
      const previous = await requestResult(stores.assets.get([id, asset.id]));
      if (idempotent && previous) {
        if (previous.sha256 !== asset.sha256 || previous.size !== asset.size || previous.mime !== asset.mime || previous.name !== asset.name) {
          throw failure('LOCAL_ASSET_UPLOAD_CONFLICT', '此上传请求已用于其他附件，请重新选择文件。');
        }
        return false;
      }
      const mediaBytes = row.mediaBytes - (previous?.size || 0) + asset.size;
      const assetCount = row.assetCount + (previous ? 0 : 1);
      if (mediaBytes > PROJECT_MEDIA_BYTES || assetCount > ASSET_COUNT) throw failure('LOCAL_INVALID_ASSET', '工程媒体数量或总大小超过上限。');
      stores.assets.put({ ...asset, projectId: id });
      stores.projects.put({ ...row, version: row.version + 1, assetCount, mediaBytes, updatedAt: new Date().toISOString() });
      return true;
    });
    if (saved) revokeAssetURLs(id);
    return publicAsset(asset);
  }
  // New assets only. One project version and one transaction for the whole
  // batch, including its thumbnail sheet. Never replace an existing original.
  async function putAssets(id, values, {expectedVersion, signal, beforeWrite} = {}) {
    checkId(id);
    if (!values?.length || values.some(value => value?.id !== undefined))
      throw failure('LOCAL_INVALID_ASSET', '批量添加只接受新媒体。');
    const assets = await prepareAssets(values, {signal});
    signal?.throwIfAborted();
    beforeWrite?.();
    return transaction(['projects', 'assets', 'folders'], 'readwrite', async stores => {
      const [row, folder] = await Promise.all([
        requestResult(stores.projects.get(id)), requestResult(stores.folders.getKey(id)),
      ]);
      if (!row) throw missing();
      if (row.directoryOnly || row.version !== expectedVersion) throw conflict();
      const mediaBytes = row.mediaBytes + assets.reduce((sum, value) => sum + value.size, 0);
      const assetCount = row.assetCount + assets.length;
      if (mediaBytes > PROJECT_MEDIA_BYTES || assetCount > ASSET_COUNT)
        throw failure('LOCAL_INVALID_ASSET', '工程媒体数量或总大小超过上限。');
      signal?.throwIfAborted();
      beforeWrite?.();
      for (const asset of assets) stores.assets.add({...asset, projectId:id});
      const version = row.version + 1;
      stores.projects.put({...row, version, assetCount, mediaBytes, updatedAt:new Date().toISOString()});
      return {version, folderBound:folder !== undefined, assets:assets.map(publicAsset)};
    });
  }
  async function readAssetBlob(projectId, reference) {
    checkId(projectId); const id = assetReference(reference);
    const asset = await transaction(['projects', 'assets'], 'readonly', async stores => {
      const [row, value] = await Promise.all([requestResult(stores.projects.getKey(projectId)), requestResult(stores.assets.get([projectId, id]))]);
      if (!row) throw missing();
      if (!value?.blob) throw failure('LOCAL_ASSET_MISSING', '此工程中找不到该媒体文件。');
      return value;
    });
    return { id, blob: asset.blob, sha256: asset.sha256 };
  }
  async function resolveAssetURL(projectId, reference) {
    const { id, blob, sha256 } = await readAssetBlob(projectId, reference);
    const key = `${projectId}:${id}`, cached = urls.get(key);
    if (cached?.sha256 === sha256) return cached.url;
    if (cached) URL.revokeObjectURL(cached.url);
    const url = URL.createObjectURL(blob); urls.set(key, { url, sha256, projectId }); return url;
  }
  function revokeAssetURLs(projectId) {
    for (const [key, value] of urls) if (projectId === undefined || value.projectId === projectId) { URL.revokeObjectURL(value.url); urls.delete(key); }
  }
  function legacyKeys(includeUnscoped = false) {
    return ['linkweave:local:v1', 'linkweave:demo:v1'].flatMap(key => [storageKey(key, { workspaceId }), ...(includeUnscoped ? [key] : [])]);
  }
  async function listLegacyProjects({ includeUnscoped = false } = {}) {
    const result = [];
    for (const key of legacyKeys(includeUnscoped)) {
      try {
        const raw = legacyStorage?.getItem(key); if (!raw) continue;
        const project = validateProject(JSON.parse(raw));
        result.push({ key, id: project.id, name: project.name, updatedAt: project.updatedAt, kind: key.endsWith(':demo:v1') ? 'demo' : 'local',
          scope: key.startsWith('linkweave:workspace:') ? 'current-workspace' : 'legacy-unscoped' });
      } catch { /* Keep unreadable legacy data untouched for explicit backup/recovery. */ }
    }
    return result;
  }
  async function recoverLegacyProject(key, { name, folder, requireFolder = false } = {}) {
    if (!legacyKeys(true).includes(key)) throw failure('LOCAL_INVALID_SCOPE', '不能从其他服务器工作空间恢复本地记录。');
    let project;
    try { project = validateProject(JSON.parse(legacyStorage.getItem(key))); }
    catch (cause) { throw failure('LOCAL_LEGACY_UNREADABLE', '旧版记录无法读取，原始浏览器数据已保留。', { cause }); }
    const options = {name:name ?? project.name, project, folder};
    return requireFolder || folder ? createDirectory(options) : create(options);
  }

  function folderHandle(handle) {
    if (!handle || handle.kind !== 'directory' || typeof handle.getFileHandle !== 'function' || typeof handle.getDirectoryHandle !== 'function') {
      throw folderFailure('当前浏览器不支持直接保存文件夹，或尚未选择文件夹');
    }
    return handle;
  }
  async function permission(handle, mode, allowPrompt = true) {
    folderHandle(handle);
    try {
      if (typeof handle.queryPermission !== 'function') return; // OPFS/test handles grant access through the handle itself.
      const current = await handle.queryPermission({ mode });
      if (current === 'granted') return;
      if (allowPrompt && current === 'prompt' && typeof handle.requestPermission === 'function' && await handle.requestPermission({ mode }) === 'granted') return;
      throw new Error('permission denied');
    } catch (cause) { throw folderFailure('没有所选文件夹的访问权限，请重新选择并授权', cause, 'LOCAL_FOLDER_PERMISSION'); }
  }
  async function directoryPermission(handle,mode,allowPrompt) {
    try { await permission(handle,mode,allowPrompt); }
    catch(cause) {
      throw failure(cause.code,'无法访问工程文件夹，请重新选择目录并授权。',{cause});
    }
  }
  function discoveryRoots() {
    return transaction(['settings'],'readonly',async ({settings}) =>
      (await requestResult(settings.get(DISCOVERY_ROOTS)))?.roots ?? []);
  }
  // Serialize the read/compare/write across tabs. isSameEntry cannot be
  // awaited inside a live IndexedDB transaction.
  function updateDiscoveryRoots(change) {
    return withProjectImport(async () => {
      const roots = await change(await discoveryRoots());
      await transaction(['settings'],'readwrite',({settings}) => {
        if (roots.length) settings.put({key:DISCOVERY_ROOTS,roots});
        else settings.delete(DISCOVERY_ROOTS);
      });
      return roots;
    });
  }
  async function addDiscoveryRoot(handle) {
    await directoryPermission(handle,'read',false);
    return updateDiscoveryRoots(async roots => {
      for (const root of roots) {
        if (await sameDirectory(handle,root.handle)) {
          root.handle = handle;
          return roots;
        }
      }
      return [...roots,{id:randomId('root_'),handle}];
    });
  }
  const removeDiscoveryRoot = id => updateDiscoveryRoots(roots => roots.filter(root => root.id !== id));
  function diskError(error) {
    if (!error?.fallback) return error;
    const message=error.code==='LOCAL_FOLDER_CONFLICT'
      ? '工程文件夹已变化。请保留当前草稿，再从文件夹重新读取。'
      : '目录工程的写入尚未确认，请重新打开目录检查。';
    return failure(error.code,message,{cause:error});
  }
  async function readManifest(handle, name, optional = false, allowEmpty = false) {
    try {
      const file = await (await handle.getFileHandle(name)).getFile();
      if (allowEmpty && !file.size) return null;
      const manifest = await readLocalManifest(file);
      return { manifest, file, hash: (await digestBlob(file)).sha256 };
    } catch (cause) {
      if (optional && cause.name === 'NotFoundError') return null;
      throw folderFailure('所选文件夹缺少有效的络简工程清单', cause, 'LOCAL_FOLDER_INVALID');
    }
  }
  const rootManifest = (handle, optional, allowEmpty) => readManifest(handle, 'manifest.json', optional, allowEmpty);
  async function bindFolder(id, handle) {
    checkId(id); folderHandle(handle);
    if (!(await read(id))) throw missing();
    await permission(handle, 'readwrite');
    const snapshot = await rootManifest(handle, true), manifest = snapshot?.manifest;
    if (manifest) {
      throw folderFailure('所选文件夹已有工程，请打开原工程文件夹或选择空文件夹', undefined, 'LOCAL_FOLDER_OCCUPIED');
    }
    try {
      await transaction(['projects', 'folders'], 'readwrite', async stores => {
        const row = await requestResult(stores.projects.get(id));
        if (!row) throw missing();
        if (row.directoryOnly) throw conflict();
        stores.folders.put({ id, handle, bindingId: randomId('b_'), sourceProjectId: manifest?.projectId ?? id,
          savedVersion: null, manifestHash: snapshot?.hash ?? null });
      });
    } catch (cause) { throw folderFailure('浏览器未能记住所选文件夹', cause); }
    return { bound: true, id };
  }
  async function writeVerified(handle, name, blob, expectedHash) {
    const file = await handle.getFileHandle(name, { create: true });
    const writer = await file.createWritable();
    try { await writer.write(blob); await writer.close(); }
    catch (error) { await writer.abort().catch(() => {}); throw error; }
    if ((await digestBlob(await file.getFile())).sha256 !== expectedHash) throw new Error('folder file verification failed');
  }
  async function storeFolderBlob(objects, asset) {
    const name = `${asset.sha256}.bin`;
    try {
      const existing = await (await objects.getFileHandle(name)).getFile();
      if (existing.size === asset.size && (await digestBlob(existing)).sha256 === asset.sha256) return;
    } catch (error) { if (error.name !== 'NotFoundError') throw error; }
    await writeVerified(objects, name, asset.blob, asset.sha256);
  }
  async function updateFolderBinding(binding, version, patch) {
    await transaction(['projects', 'folders'], 'readwrite', async stores => {
      const row = await requestResult(stores.projects.get(binding.id));
      if (!row) throw missing();
      if (row.version !== version) throw conflict();
      const current = await requestResult(stores.folders.get(binding.id));
      if (current?.bindingId !== binding.bindingId) throw folderConflict();
      stores.folders.put({ ...current, ...patch });
    });
  }
  async function publishFolderManifest(binding, previous, manifestBlob, manifestHash, beforeWrite) {
    const file = await binding.handle.getFileHandle('manifest.json', { create: !previous });
    const writer = await file.createWritable({ mode: 'exclusive' });
    try {
      const current = await file.getFile();
      if (previous ? (await digestBlob(current)).sha256 !== previous.hash : current.size !== 0) throw folderConflict();
      // Remember the exact publication in case the folder write succeeds before the browser ACK.
      await beforeWrite?.();
      await writer.write(manifestBlob);
      await writer.close();
    } catch (error) { await writer.abort().catch(() => {}); throw error; }
    if ((await digestBlob(await file.getFile())).sha256 !== manifestHash) throw folderConflict();
  }
  async function writeFolderGeneration(handle, previous, bundle, {publish, acknowledge = async () => {}}) {
    const old = previous?.manifest, id = bundle.project.id, generation = randomId('g_');
    const reusable = old?.version === 2 ? new Set(old.assets.map(asset => asset.sha256)) : new Set();
    // Every flush writes immutable generation files. Only manifest.json is
    // replaced after all bytes have been read back and verified. A failed
    // flush leaves the previous manifest and complete generation usable.
    const manifests = await handle.getDirectoryHandle('manifest', { create: true });
    const projectDirectory = await manifests.getDirectoryHandle(generation, { create: true });
    const assetsRoot = await handle.getDirectoryHandle('assets', { create: true });
    const objects = await assetsRoot.getDirectoryHandle('objects', { create: true });
    const projectBlob = new Blob([JSON.stringify(compactProject(bundle.project)) + '\n'], { type: 'application/json' });
    const projectSha256 = (await digestBlob(projectBlob)).sha256;
    await writeVerified(projectDirectory, 'project.json', projectBlob, projectSha256);
    // Like project.json, stage the readable copy in this immutable generation
    // before publication. The project remains the only source of active rules.
    if (bundle.project.aiRules) {
      const file = new Blob([aiRulesFileText(bundle.project.aiRules)], {type:'application/json'});
      await writeVerified(projectDirectory, AI_RULES_FILE, file, (await digestBlob(file)).sha256);
    }
    for (const asset of bundle.assets) if (asset.blob) await storeFolderBlob(objects, asset);
    const manifest = { format: 'wenshu-local-folder', version: 2, projectId: id, name: bundle.project.name, generation,
      recordVersion: bundle.recordVersion, savedAt: new Date().toISOString(), projectSha256,
      assets: bundle.assets.map(({ id: assetId, name, mime, size, sha256 }) => ({ id: assetId, name, mime, size, sha256 })),
      ...(old ? {previous:{generation:old.generation, hashes:[...reusable], manifestHash:previous.hash}} : {}) };
    const manifestBlob = new Blob([JSON.stringify(manifest, null, 2) + '\n'], { type: 'application/json' });
    const manifestHash = (await digestBlob(manifestBlob)).sha256;
    if (previous && !old.previous?.manifestHash) {
      // Existing v1/v2 directories did not keep the generation's full manifest.
      const oldDirectory = await manifests.getDirectoryHandle(old.generation);
      await writeVerified(oldDirectory,'generation.json',previous.file,previous.hash);
    }
    await writeVerified(projectDirectory,'generation.json',manifestBlob,manifestHash);
    if (previous) await writeVerified(handle,'manifest.previous.json',previous.file,previous.hash);
    await publish(previous, manifestBlob, manifestHash);
    await acknowledge(manifest, manifestHash);
    const stillCurrent = old?.version === 2 && old.projectId === id && old.previous &&
      globalThis.navigator?.locks && (await rootManifest(handle).catch(()=>null))?.hash === manifestHash;
    if (stillCurrent) {
      const retired = await manifests.getDirectoryHandle(old.previous.generation).catch(() => null);
      await retired?.removeEntry('project.json').catch(() => {});
      await retired?.removeEntry(AI_RULES_FILE).catch(() => {});
      await retired?.removeEntry('generation.json').catch(() => {});
      await manifests.removeEntry(old.previous.generation).catch(() => {});
      const keep = new Set([...reusable, ...manifest.assets.map(asset => asset.sha256)]);
      for (const hash of new Set(old.previous.hashes)) {
        if (!keep.has(hash)) await objects.removeEntry(`${hash}.bin`).catch(() => {});
      }
    }
    return {manifest, hash:manifestHash};
  }
  async function flushFolderOnce(id, allowPrompt) {
    const binding = await transaction(['folders'], 'readonly', stores => requestResult(stores.folders.get(id)));
    if (!binding) throw folderFailure('此工程尚未绑定文件夹');
    if (binding.directoryOnly) throw conflict();
    await permission(binding.handle, 'readwrite', allowPrompt);
    const previous = await rootManifest(binding.handle, true, binding.manifestHash === null);
    if (previous && ![id, binding.sourceProjectId].includes(previous.manifest.projectId)) throw folderFailure('所选文件夹已被另一工程使用', undefined, 'LOCAL_FOLDER_OCCUPIED');
    const recovered = previous && previous.hash === binding.pendingManifestHash;
    const unchanged = binding.manifestHash !== undefined ? (previous?.hash ?? null) === binding.manifestHash
      : previous ? previous.manifest.recordVersion === binding.savedVersion && previous.manifest.savedAt === binding.savedAt
        : binding.savedVersion == null;
    if (!recovered && !unchanged) {
      if (binding.manifestHash === undefined && binding.savedVersion == null) {
        throw folderConflict('无法确认旧绑定的文件夹版本，请为当前浏览器工程另选保存位置，或从原文件夹打开工程');
      }
      throw folderConflict();
    }
    const old = previous?.manifest;
    const reusable = old?.version === 2 ? new Set(old.assets.map(asset => asset.sha256)) : new Set();
    const bundle = await verifyBundleSnapshot(id, {verifiedHashes:reusable});
    try {
      if ((recovered || binding.savedVersion === bundle.recordVersion) &&
          previous?.manifest.projectId === id && previous.manifest.recordVersion === bundle.recordVersion) {
        const { savedAt } = previous.manifest;
        await updateFolderBinding(binding, bundle.recordVersion, { savedVersion: bundle.recordVersion, savedAt,
          manifestHash: previous.hash, pendingManifestHash: null, changedOnDisk: false });
        return { savedTo: 'folder', id, version: bundle.recordVersion, savedAt };
      }
      // A legacy import can have a different bookmark ID from its source.
      const copied = await copyImages(bundle.project,bundle.assets);
      const payload = {...bundle,project:{...copied.project,id:old?.projectId ?? id},assets:copied.assets};
      const {manifest} = await writeFolderGeneration(binding.handle, previous, payload, {
        publish: (base, blob, hash) => publishFolderManifest(binding, base, blob, hash,
          () => updateFolderBinding(binding, bundle.recordVersion, {pendingManifestHash:hash})),
        acknowledge: (saved, hash) => updateFolderBinding(binding, bundle.recordVersion, {
          savedVersion:bundle.recordVersion, savedAt:saved.savedAt, manifestHash:hash,
          pendingManifestHash:null, changedOnDisk:false,
        }),
      });
      return { savedTo: 'folder', id, version: bundle.recordVersion, savedAt: manifest.savedAt,
        pendingImages:pendingFolderImages(payload.project,payload.assets) };
    } catch (cause) {
      if (cause.code === 'LOCAL_FOLDER_CONFLICT') throw cause;
      throw folderFailure('写入文件夹未完成或工程在保存期间发生变化', cause, 'LOCAL_FOLDER_WRITE_FAILED');
    }
  }
  function flushFolder(id, { allowPrompt = true } = {}) {
    checkId(id);
    const run = () => flushFolderOnce(id, allowPrompt);
    const work = (folderQueues.get(id) || Promise.resolve()).catch(() => {}).then(() => withFolderFiles('exclusive',run));
    folderQueues.set(id, work);
    work.finally(() => { if (folderQueues.get(id) === work) folderQueues.delete(id); }).catch(() => {});
    return work;
  }
  async function readFolderProject(handle, manifest) {
    const projectDirectory = await (await handle.getDirectoryHandle('manifest')).getDirectoryHandle(manifest.generation);
    const projectFile = await (await projectDirectory.getFileHandle('project.json')).getFile();
    if (projectFile.size > LIMITS.projectBytes + 1 || (await digestBlob(projectFile)).sha256 !== manifest.projectSha256) throw new Error('project checksum mismatch');
    const project = validateProject(JSON.parse(await projectFile.text()));
    if (project.id !== manifest.projectId) throw new Error('project identity mismatch');
    return project;
  }
  function folderAssetIndex(manifest) {
    const assets = new Map(); let total = 0;
    for (const item of manifest.assets) {
      if (!ASSET_ID.test(item?.id || '') || assets.has(item.id) || !isProjectAssetMime(item.mime) ||
        !isProjectAssetSize(item.mime, item.size) || !/^[a-f0-9]{64}$/.test(item.sha256 || '')) throw new Error('invalid asset manifest');
      assetName(item.name); total += item.size;
      if (total > PROJECT_MEDIA_BYTES) throw new Error('media quota exceeded');
      assets.set(item.id, item);
    }
    return assets;
  }
  async function readFolderAsset(handle, manifest, item, verify = false) {
    const dir = await (await handle.getDirectoryHandle('assets')).getDirectoryHandle(manifest.version === 2 ? 'objects' : manifest.generation);
    const filename = (manifest.version === 2 ? item.sha256 : item.id) + '.bin';
    const file = await (await dir.getFileHandle(filename)).getFile();
    if (file.size !== item.size || verify && (await digestBlob(file)).sha256 !== item.sha256) throw new Error('asset checksum mismatch');
    return file.slice(0, file.size, item.mime);
  }
  async function readFolderBundle(handle, manifest) {
    try {
      const project = await readFolderProject(handle, manifest);
      const assets = [];
      for (const item of folderAssetIndex(manifest).values())
        assets.push({...item, blob:await readFolderAsset(handle, manifest, item, true)});
      return { project, assets };
    } catch (cause) { throw failure('LOCAL_FOLDER_INVALID', '文件夹工程读取或校验失败，原文件未改变。', { cause }); }
  }
  const folderBinding = id => {
    checkId(id);
    return transaction(['folders'], 'readonly', stores => requestResult(stores.folders.get(id)));
  };
  const diskBinding = async id => {
    const value = await folderBinding(id);
    return value?.directoryOnly ? value : null;
  };
  const diskRecord = (project, manifest, hash) => ({
    id:project.id, kind:'local', name:project.name, version:manifest.recordVersion,
    createdAt:project.createdAt, updatedAt:project.updatedAt, assetCount:manifest.assets.length,
    project:clone(project), directoryOnly:true, folderBound:true, folderSavedVersion:manifest.recordVersion,
    folderSavedAt:manifest.savedAt, folderNeedsSync:false, folderHash:hash,
    pendingImages:pendingFolderImages(project,manifest.assets),
  });
  async function diskSnapshot(binding, { cache = true, reuseProject = true, allowPrompt = false } = {}) {
    await directoryPermission(binding.handle,allowPrompt ? 'readwrite' : 'read',allowPrompt);
    try {
      const head = await rootManifest(binding.handle);
      const {manifest} = head;
      if (manifest.projectId !== (binding.diskProjectId ?? binding.id) || !Number.isSafeInteger(manifest.recordVersion) || manifest.recordVersion < 1)
        throw new Error('文件夹工程编号或版本无法确认');
      const remembered = diskHeads.get(binding.id);
      const snapshot = reuseProject && remembered?.hash === head.hash ? {...remembered,file:head.file} : {
        ...head, project:{...await readFolderProject(binding.handle, manifest), id:binding.id}, assets:folderAssetIndex(manifest),
      };
      if (!reuseProject && (await rootManifest(binding.handle)).hash !== head.hash) throw conflict();
      if (cache) diskHeads.set(binding.id, snapshot);
      return snapshot;
    } catch (cause) {
      if (cause.code === 'LOCAL_CONFLICT') throw cause;
      throw failure('LOCAL_FOLDER_INVALID', '磁盘工程文件读取或校验失败，原文件已保留。', {cause});
    }
  }
  async function rememberDisk(binding, record, { create = false, notifications } = {}) {
    await transaction(['projects','folders'], 'readwrite', async stores => {
      const [row, current] = await Promise.all([requestResult(stores.projects.get(binding.id)), requestResult(stores.folders.get(binding.id))]);
      if (create ? row || current : !row || current?.bindingId !== binding.bindingId) throw conflict();
      stores.projects.put({...metadata(record), directoryOnly:true, sourceProjectId:row?.sourceProjectId,
        ...(row?.browserBackup && {browserBackup:row.browserBackup}),
        ...((notifications ?? row?.smartNotifications) && {smartNotifications:notifications ?? row.smartNotifications})});
      if (create) stores.folders.add(binding);
    });
    return record;
  }
  async function readDisk(binding, {allowPrompt=false, beforeApply} = {}) {
    const head = await diskSnapshot(binding,{reuseProject:false,allowPrompt,cache:false});
    const {project,manifest,hash} = head;
    const record = diskRecord(project,manifest,hash);
    // The directory is authoritative; the index only supplies the list label.
    await rememberDisk(binding, record).catch(() => {});
    beforeApply?.();
    diskHeads.set(binding.id,head);
    return record;
  }
  // Historical imports minted a browser ID. Keep it for links and draft keys,
  // while validating and publishing the folder's own ID on disk.
  async function openBoundProject(id, {handle, allowPrompt = false, choice, selected} = {}) {
    const {row, binding} = await transaction(['projects','folders'],'readonly', async stores => ({
      row:await requestResult(stores.projects.get(id)), binding:await requestResult(stores.folders.get(id)),
    }));
    if (!row) throw missing();
    if (row.directoryOnly) {
      if (!binding?.directoryOnly || choice) throw conflict();
      return readDisk(binding,{allowPrompt});
    }
    const folder = handle ?? binding?.handle;
    if (!folder) return publicRecord(row);
    try {
      await directoryPermission(folder,allowPrompt ? 'readwrite' : 'read',allowPrompt);
      const head = selected?.head ?? await rootManifest(folder);
      const {manifest,hash} = head;
      if (![id, binding?.sourceProjectId, row.sourceProjectId].includes(manifest.projectId))
        throw failure('LOCAL_FOLDER_IDENTITY','原文件夹中的工程编号已改变，请核对所选目录。');
      if (!Number.isSafeInteger(manifest.recordVersion) || manifest.recordVersion < 1) throw new Error('invalid record version');
      const project = {...(selected?.bundle.project ?? await readFolderProject(folder,manifest)),id};
      const assets = selected?.bundle.assets ?? folderAssetIndex(manifest);
      const same = !handle || binding && await sameDirectory(folder,binding.handle);
      const published = same && hash === binding?.pendingManifestHash && manifest.recordVersion === row.version;
      const base = binding?.savedVersion ?? binding?.importedVersion;
      const unchanged = same && (binding?.manifestHash === hash || (binding?.manifestHash === undefined &&
        binding?.savedVersion === manifest.recordVersion && binding?.savedAt === manifest.savedAt));
      // A previously interrupted browser write may resume only against its
      // exact, unchanged base. Never publish it over an external generation.
      if (!choice && unchanged && row.version > base && !published)
        return {...publicRecord(row,{...binding,changedOnDisk:false}),pendingFolderWrite:true};
      const clean = published || (same && base === row.version) || (!binding && row.readOnlyFolderHash === hash && row.version === 1);
      if (choice) {
        if (choice.id !== id || choice.hash !== hash || choice.version !== row.version || choice.bindingId !== binding?.bindingId)
          throw conflict();
      } else if (!clean || project.revision < row.project.revision) {
        throw failure('LOCAL_FOLDER_DIVERGED','浏览器副本可能有未同步的修改，两份内容均已保留。',{
          choice:{id,version:row.version,hash,bindingId:binding?.bindingId,handle:folder},
          browserRevision:row.project.revision, diskRevision:project.revision,
        });
      }
      if ((await rootManifest(folder)).hash !== hash) throw conflict();
      const next = {id,handle:folder,bindingId:randomId('b_'),directoryOnly:true,diskProjectId:manifest.projectId,
        sourceProjectId:binding?.sourceProjectId ?? row.sourceProjectId ?? manifest.projectId};
      const record = diskRecord(project,manifest,hash);
      const browserBackup = {revision:row.project.revision,name:row.name};
      await transaction(['projects','settings','folders'],'readwrite',async stores => {
        const latest = await requestResult(stores.projects.get(id));
        const current = await requestResult(stores.folders.get(id));
        if (!latest || latest.directoryOnly || latest.version !== row.version ||
            current?.bindingId !== binding?.bindingId || current?.manifestHash !== binding?.manifestHash) throw conflict();
        // Leave original blobs untouched. Directory writes never touch the
        // assets store, so the snapshot remains exportable without copying it.
        stores.settings.add({key:browserBackupKey(id),row:latest});
        stores.projects.put({...metadata(record),browserBackup,sourceProjectId:latest.sourceProjectId,
          smartNotifications:latest.smartNotifications});
        stores.folders.put(next);
      });
      revokeAssetURLs(id);
      diskHeads.set(id,{...head,project,assets});
      return {...record,browserBackup};
    } catch (cause) {
      const error = cause.code?.startsWith?.('LOCAL_') && !cause.fallback ? cause :
        failure('LOCAL_FOLDER_INVALID','无法校验工程文件夹，请检查目录和清单。浏览器副本已保留。',{cause});
      throw Object.assign(error,{localId:id,browserRevision:row.project.revision});
    }
  }
  async function readCurrent(id, options = {}) {
    const binding = await folderBinding(id);
    if (binding?.directoryOnly) {
      if (options.choice) throw conflict();
      try { return await readDisk(binding,options); }
      catch (error) {
        const row = await transaction(['projects'],'readonly',stores=>requestResult(stores.projects.get(id)));
        if (row?.browserBackup) error.browserRevision = row.browserBackup.revision;
        throw error;
      }
    }
    if (!binding && !options.choice) return read(id);
    return withFolderFiles('exclusive',()=>openBoundProject(id,{...options,handle:options.choice?.handle}));
  }
  async function folderChanged(id, hash) {
    const binding = await diskBinding(id);
    if (!binding) return false;
    await directoryPermission(binding.handle,'read',false);
    try { return (await rootManifest(binding.handle)).hash !== hash; }
    catch (cause) { throw failure('LOCAL_FOLDER_INVALID','无法检查工程文件夹，请检查目录和清单。',{cause}); }
  }
  async function createDirectory({ folder, name, project, assets:values = [], sourceProjectId } = {}) {
    if (!folder) throw failure('LOCAL_FOLDER_REQUIRED', '请选择可写的本地文件夹。');
    await directoryPermission(folder,'readwrite');
    const assets = await prepareAssets(values);
    const row = newRow({name,project,assets});
    return withFolderFiles('exclusive', async () => {
      if (await rootManifest(folder, true)) throw failure('LOCAL_FOLDER_OCCUPIED', '此文件夹已有工程，请选择空文件夹或打开已有工程。');
      if (typeof folder.keys === 'function') {
        for await (const _ of folder.keys()) throw failure('LOCAL_FOLDER_OCCUPIED', '请选择一个空文件夹。');
      }
      const binding = {id:row.id, handle:folder, bindingId:randomId('b_'), directoryOnly:true, sourceProjectId};
      const copied = await copyImages(row.project,assets);
      const {manifest,hash} = await writeFolderGeneration(folder, null, {project:copied.project, assets:copied.assets, recordVersion:1},
        {publish:(base, blob, digest) => publishFolderManifest(binding, base, blob, digest)});
      diskHeads.set(row.id, {hash, manifest, project:copied.project, assets:folderAssetIndex(manifest)});
      const record = await rememberDisk(binding, diskRecord(copied.project,manifest,hash), {create:true, notifications:row.smartNotifications});
      if (copied.mapping.size) record.imageCopies = {mapping:copied.mapping, additions:copied.additions.map(publicAsset)};
      return record;
    }).catch(error=>{throw diskError(error);});
  }
  async function changeDisk(binding, expectedVersion, update, expectedFolderHash) {
    return withFolderFiles('exclusive', async () => {
      await directoryPermission(binding.handle,'readwrite',false);
      const remembered = diskHeads.get(binding.id);
      const head = await diskSnapshot(binding, {cache:false});
      if ((expectedVersion !== undefined && head.manifest.recordVersion !== expectedVersion) ||
          (binding.diskProjectId && !remembered && !expectedFolderHash) ||
          (expectedFolderHash ? expectedFolderHash!==head.hash :
            remembered && remembered.hash!==head.hash && (expectedVersion===undefined || remembered.manifest.recordVersion===expectedVersion)))
        throw conflict();
      const current = await diskBinding(binding.id);
      if (current?.bindingId !== binding.bindingId) throw conflict();
      const next = await update({project:head.project, assets:new Map(head.assets)});
      if (!next.project) return {record:diskRecord(head.project,head.manifest,head.hash), result:next.result};
      if (head.manifest.recordVersion >= Number.MAX_SAFE_INTEGER) throw failure('LOCAL_CONFLICT', '项目保存版本已达上限。');
      const assets = [...next.assets.values()];
      if (assets.length > ASSET_COUNT || assets.reduce((sum, item) => sum + item.size,0) > PROJECT_MEDIA_BYTES)
        throw failure('LOCAL_INVALID_ASSET', '工程媒体数量或总大小超过上限。');
      if (head.manifest.version !== 2) {
        for (const [index, asset] of assets.entries())
          if (!asset.blob) assets[index] = {...asset, blob:await readFolderAsset(binding.handle, head.manifest, asset, true)};
      }
      const {manifest,hash} = await writeFolderGeneration(binding.handle, head,
        {project:{...next.project,id:head.manifest.projectId}, assets, recordVersion:head.manifest.recordVersion + 1},
        {publish:(base,blob,digest) => publishFolderManifest(binding,base,blob,digest,next.beforeWrite)});
      diskHeads.set(binding.id, {hash, manifest, project:next.project, assets:folderAssetIndex(manifest)});
      const row = await transaction(['projects'], 'readonly', stores => requestResult(stores.projects.get(binding.id))).catch(() => null);
      const notifications = localNotificationState({...row,project:head.project},next.project,automationNow());
      const record = diskRecord(next.project,manifest,hash);
      await rememberDisk(binding,record,{notifications}).catch(() => {});
      return {record, result:next.result};
    }).catch(error=>{throw diskError(error);});
  }
  async function diskNotices(binding, noticeId) {
    if (noticeId !== undefined && (typeof noticeId !== 'string' || !SMART_NOTIFICATION_ID.test(noticeId)))
      throw failure('LOCAL_INVALID_ID','通知编号无效。');
    const {project} = await diskSnapshot(binding);
    return transaction(['projects'], 'readwrite', async stores => {
      const row = await requestResult(stores.projects.get(binding.id));
      if (!row) throw missing();
      const now = automationNow();
      const prior = localNotificationState({...row, project}, project, now);
      const next = noticeId ? markSmartNotificationsRead(prior, SMART_AUTOMATION_PROJECT_INBOX, new Set([noticeId]), now) : prior;
      if (next !== row.smartNotifications) stores.projects.put({...row, smartNotifications:next});
      return smartNotificationInbox(next, SMART_AUTOMATION_PROJECT_INBOX);
    });
  }
  const diskMethods = {
    read:readDisk,
    async save(binding, project, {expectedVersion, expectedFolderHash, assets:values, importedMissingAssetIds = [], importedImageSources, retryImages = false} = {}) {
      const normalized = validateProject(project);
      if (normalized.id !== binding.id) throw failure('LOCAL_INVALID_ID','工程内容与目录编号不一致。');
      const supplied = values === undefined ? null : await prepareAssets(values);
      const {record} = await changeDisk(binding,expectedVersion, async current => {
        const previous = [...current.assets.values()];
        const allowed = missingReferences(current.project,previous);
        for (const id of importedMissingAssetIds) allowed.add(assetReference(id));
        verifyReferences(normalized,supplied ?? previous,allowed);
        const copied = await copyImages(normalized,supplied ?? previous,retryImages,importedImageSources);
        if (retryImages && !copied.mapping.size && !copied.additions.length) return {};
        return {project:copied.project, assets:new Map(copied.assets.map(asset => [asset.id,asset]))};
      },expectedFolderHash);
      return record;
    },
    async putAsset(binding, value, {idempotent = false, expectedVersion, expectedFolderHash} = {}) {
      if (idempotent) assetReference(value?.id);
      const [asset] = await prepareAssets([value]);
      await changeDisk(binding,expectedVersion, current => {
        const prior = current.assets.get(asset.id);
        if (idempotent && prior) {
          if (prior.sha256 !== asset.sha256 || prior.size !== asset.size || prior.mime !== asset.mime || prior.name !== asset.name)
            throw failure('LOCAL_ASSET_UPLOAD_CONFLICT','此上传请求已用于其他附件，请重新选择文件。');
          return {};
        }
        current.assets.set(asset.id,asset);
        return current;
      },expectedFolderHash);
      revokeAssetURLs(binding.id);
      return publicAsset(asset);
    },
    async putAssets(binding, values, {expectedVersion, expectedFolderHash, signal, beforeWrite} = {}) {
      if (!values?.length || values.some(value => value?.id !== undefined))
        throw failure('LOCAL_INVALID_ASSET','批量添加只接受新媒体。');
      const assets = await prepareAssets(values,{signal});
      const check = () => { signal?.throwIfAborted(); beforeWrite?.(); };
      const {record} = await changeDisk(binding,expectedVersion,current => {
        check();
        for (const asset of assets) current.assets.set(asset.id,asset);
        return {...current,beforeWrite:check};
      },expectedFolderHash);
      return {...metadata(record,true),folderHash:record.folderHash,assets:assets.map(publicAsset)};
    },
    async listAssetMetadata(binding) {
      const head = diskHeads.get(binding.id) ?? await diskSnapshot(binding);
      return [...head.assets.values()].map(publicAsset);
    },
    async listPreviewAssets() { return []; },
    async readAssetBlob(binding, reference) {
      const head = diskHeads.get(binding.id) ?? await diskSnapshot(binding);
      const id = assetReference(reference), item = head.assets.get(id);
      if (!item) throw failure('LOCAL_ASSET_MISSING','此工程中找不到该媒体文件。');
      try { return {id,sha256:item.sha256,blob:await readFolderAsset(binding.handle,head.manifest,item)}; }
      catch (cause) { throw failure('LOCAL_ASSET_MISSING','无法读取目录中的媒体文件。',{cause}); }
    },
    async resolveAssetURL(binding, reference) {
      const {id,blob,sha256} = await diskMethods.readAssetBlob(binding,reference);
      const key = binding.id+':'+id, cached = urls.get(key);
      if (cached?.sha256 === sha256) return cached.url;
      if (cached) URL.revokeObjectURL(cached.url);
      const url = URL.createObjectURL(blob);
      urls.set(key,{url,sha256,projectId:binding.id});
      return url;
    },
    async exportBundle(binding) {
      return withFolderFiles('shared', async () => {
        const head = await diskSnapshot(binding,{cache:false});
        verifyReferences(head.project,[...head.assets.values()]);
        const assets = [];
        for (const item of head.assets.values())
          assets.push({...publicAsset(item),blob:await readFolderAsset(binding.handle,head.manifest,item,true)});
        return {format:'wenshu-local-project',version:1,recordVersion:head.manifest.recordVersion,folderHash:head.hash,project:clone(head.project),assets};
      });
    },
    async removeMedia(binding, ids, {expectedVersion, expectedFolderHash} = {}) {
      if (!Array.isArray(ids) || ids.some(id => !ASSET_ID.test(id))) throw failure('INVALID_MEDIA_IDS','媒体标识无效。');
      const {record,result} = await changeDisk(binding,expectedVersion,current => {
        const references = projectMediaIds(current.project), removed = [], kept = [];
        for (const id of new Set(ids)) {
          const asset = current.assets.get(id);
          if (!asset) continue;
          if (references.has(id) || !isVisualAssetMime(asset.mime)) kept.push(id);
          else { current.assets.delete(id); removed.push(id); }
        }
        return {...(removed.length ? current : {}),result:{removed,kept}};
      },expectedFolderHash);
      return {...result,record};
    },
    async remove(binding, {expectedVersion,...options} = {}) {
      if (expectedVersion !== undefined && (await diskSnapshot(binding,{cache:false})).manifest.recordVersion !== expectedVersion) throw conflict();
      diskHeads.delete(binding.id);
      return remove(binding.id);
    },
    async bindFolder(binding, handle) {
      if (!await sameDirectory(handle,binding.handle))
        throw failure('LOCAL_FOLDER_OCCUPIED','此工程保存在原目录内。请打开原目录，或使用完整 ZIP 另存。');
      await directoryPermission(handle,'readwrite');
      return transaction(['folders'],'readwrite', async stores => {
        const current = await requestResult(stores.folders.get(binding.id));
        if (current?.bindingId !== binding.bindingId) throw conflict();
        stores.folders.put({...current,handle});
        return {bound:true,id:binding.id};
      });
    },
    async flushFolder(binding, {allowPrompt = true} = {}) {
      await directoryPermission(binding.handle,'readwrite',allowPrompt);
      const {manifest} = await diskSnapshot(binding);
      return {savedTo:'folder',id:binding.id,version:manifest.recordVersion,savedAt:manifest.savedAt};
    },
    readSmartNotifications:diskNotices,
    markSmartNotificationRead:diskNotices,
  };
  async function refreshFolderHandle(binding, handle, snapshot) {
    if (binding?.directoryOnly) {
      if (snapshot.manifest.projectId !== (binding.diskProjectId ?? binding.id))
        throw failure('LOCAL_FOLDER_IDENTITY','所选文件夹的工程编号与原工程不一致，未切换工程。');
      if (!await sameDirectory(handle,binding.handle)) {
        // Keep a working binding when the selected folder is another copy.
        try {
          const old = await diskSnapshot(binding,{cache:false});
          if (old.hash !== snapshot.hash) throw failure('LOCAL_FOLDER_DIFFERENT','同一编号的另一个文件夹仍可访问，且内容不同。请核对原目录后再打开。');
          return readDisk(binding);
        }
        catch (error) {
          if (!['LOCAL_FOLDER_PERMISSION','LOCAL_FOLDER_INVALID'].includes(error.code)) throw error;
        }
      }
      const current = await transaction(['folders'], 'readwrite', async stores => {
        const saved = await requestResult(stores.folders.get(binding.id));
        if (saved?.bindingId !== binding.bindingId) throw conflict();
        const next = {...saved,handle};
        stores.folders.put(next);
        return next;
      });
      return readDisk(current);
    }
    if (await sameDirectory(handle, binding?.handle)) {
      const { manifest, hash } = snapshot;
      const legacyMatch = binding.manifestHash === undefined && manifest.projectId === (binding.sourceProjectId ?? binding.id) &&
        manifest.recordVersion === binding.savedVersion && manifest.savedAt === binding.savedAt;
      if ((await rootManifest(handle)).hash !== hash) throw folderConflict();
      return transaction(['projects', 'folders'], 'readwrite', async stores => {
        const [row, current] = await Promise.all([requestResult(stores.projects.get(binding.id)), requestResult(stores.folders.get(binding.id))]);
        if (!row || current?.bindingId !== binding.bindingId) return null;
        const folderChanged = hash !== current.manifestHash && hash !== current.pendingManifestHash && !legacyMatch;
        const next = {...current, handle, observedProjectId:manifest.projectId, changedOnDisk:folderChanged};
        stores.folders.put(next);
        return {...publicRecord(row, next), folderChanged};
      });
    }
    return null;
  }
  async function attachImportedFolder(id, handle, snapshot) {
    // Only attach a disk snapshot that this browser record previously imported.
    if ((await rootManifest(handle)).hash !== snapshot.hash) throw folderConflict();
    return transaction(['projects', 'folders'], 'readwrite', async stores => {
      const [row, current] = await Promise.all([requestResult(stores.projects.get(id)), requestResult(stores.folders.get(id))]);
      if (!row || current || row.readOnlyFolderHash !== snapshot.hash) return null;
      const binding = {id, handle, bindingId:randomId('b_'), sourceProjectId:snapshot.manifest.projectId,
        importedVersion:row.version, savedVersion:null, manifestHash:snapshot.hash};
      stores.folders.add(binding);
      return publicRecord(row, binding);
    });
  }
  async function openFolder(handle, { name, bind = true, diskOnly = false, findExisting } = {}) {
    await (diskOnly ? directoryPermission : permission)(handle, bind ? 'readwrite' : 'read');
    return withProjectImport(() => withFolderFiles(diskOnly ? 'exclusive' : 'shared', async () => {
      let snapshot, bundle;
      try {
        snapshot = await rootManifest(handle);
        bundle = diskOnly
          ? {project:await readFolderProject(handle,snapshot.manifest), assets:folderAssetIndex(snapshot.manifest)}
          : await readFolderBundle(handle,snapshot.manifest);
      } catch (error) {
        if (diskOnly) throw failure('LOCAL_FOLDER_INVALID','无法校验磁盘工程当前版本，原文件已保留。',{cause:error});
        let previous;
        const expected = snapshot?.manifest.previous;
        try {
          if (expected?.manifestHash) {
            const manifests = await handle.getDirectoryHandle('manifest');
            const generation = await manifests.getDirectoryHandle(expected.generation);
            previous = await readManifest(generation,'generation.json',true);
          } else previous = await readManifest(handle,'manifest.previous.json',true);
        } catch { throw error; }
        if (!previous || (snapshot && (!expected || previous.manifest.generation !== expected.generation ||
            (expected.manifestHash ? previous.hash !== expected.manifestHash : previous.manifest.projectId !== snapshot.manifest.projectId)))) throw error;
        try { bundle = await readFolderBundle(handle,previous.manifest); } catch { throw error; }
        const recoveryGeneration = previous.manifest.generation;
        const sourceProjectId = previous.manifest.projectId;
        const recover = async () => (await findExisting(previous, recoveryGeneration)) ??
          createRecord({...bundle,name:name ?? bundle.project.name}, {allowMissingReferences:true, sourceProjectId, recoveryGeneration});
        const record = await recover();
        return {...record,folderRecoveredFrom:{generation:recoveryGeneration,savedAt:previous.manifest.savedAt ?? null}};
      }
      const importRecord = async () => {
        if (diskOnly) {
          if (!bind) throw failure('LOCAL_FOLDER_REQUIRED','请在支持读写目录的浏览器中选择工程文件夹。');
          const {manifest,hash} = snapshot;
          if ((await rootManifest(handle)).hash !== hash ||
              !Number.isSafeInteger(manifest.recordVersion) || manifest.recordVersion < 1) throw folderConflict();
          const binding = {id:bundle.project.id,handle,bindingId:randomId('b_'),directoryOnly:true};
          const record = await rememberDisk(binding,diskRecord(bundle.project,manifest,hash),{create:true});
          diskHeads.set(binding.id,{...snapshot,project:bundle.project,assets:bundle.assets});
          return record;
        }
        return createRecord({...bundle,name:name ?? bundle.project.name,folder:bind ? handle : undefined},
          {allowMissingReferences:true,sourceSnapshot:bind ? snapshot : undefined,sourceProjectId:snapshot.manifest.projectId,
            readOnlyFolderHash:bind ? undefined : snapshot.hash});
      };
      return (await findExisting(snapshot,undefined,bundle)) ?? importRecord();
    }));
  }
  function close() { if (!closed) { closed = true; db.close(); } revokeAssetURLs(); }

  const api = { workspaceId, create, createDirectory, read, save, readSmartNotifications, markSmartNotificationRead, remove, removeMedia, ensureDemo, importBundle, exportBundle, listPreviewAssets, listAssetMetadata, putAsset, putAssets,
    discoveryRoots, addDiscoveryRoot, removeDiscoveryRoot,
    folderChanged, exportBrowserBackup:id=>verifyBundleSnapshot(id,{browserBackup:true, requireReferences:true}),
    readAssetBlob, resolveAssetURL, revokeAssetURLs, listLegacyProjects, recoverLegacyProject, bindFolder, flushFolder, openFolder, close };
  for (const [name, method] of Object.entries(diskMethods)) {
    const legacy = api[name];
    api[name] = async (id, ...args) => {
      // Confirmed unlinking needs only IndexedDB, even for a missing directory.
      if (name === 'remove' && args[0]?.recordOnly) return remove(id,args[0]);
      const binding = await diskBinding(id);
      return binding ? method(binding,...args) : legacy(id,...args);
    };
  }
  return { api, createRecord, hasProject, hasFolder, projectEntries, refreshFolderHandle, attachImportedFolder, readCurrent, openBoundProject };
}

export async function createLocalProjectRepository({ workspaceId, indexedDB = globalThis.indexedDB, legacyStorage = globalThis.localStorage, automationNow = Date.now } = {}) {
  if (!WORKSPACE_ID.test(workspaceId || '')) throw failure('LOCAL_INVALID_SCOPE', '请先连接并初始化当前服务器工作空间。');
  if (!indexedDB?.open) throw failure('LOCAL_STORAGE_UNAVAILABLE', '当前浏览器无法使用 IndexedDB，本地工程尚未保存；请使用其他浏览器或导出备份。');
  const open = scope => openProjectStore({ workspaceId:scope, indexedDB, legacyStorage, automationNow });
  const current = await open(workspaceId);
  const previousStores = new Map();
  const owners = new Map();
  let closed = false;

  // Continue using each folder project's single browser record. The exact same
  // records and write checks are shared by tabs on either server workspace.
  async function linkedStores() {
    if (closed || typeof indexedDB.databases !== 'function') return [];
    const databases = await indexedDB.databases().catch(() => []);
    if (closed) return [];
    const stores = await Promise.all(databases.map(({ name, version }) => {
      if (version !== 1 || !name?.startsWith(DATABASE_PREFIX)) return null;
      const scope = name.slice(DATABASE_PREFIX.length);
      if (scope === workspaceId || !WORKSPACE_ID.test(scope)) return null;
      if (!previousStores.has(scope)) previousStores.set(scope, open(scope).catch(() => null));
      return previousStores.get(scope);
    }));
    return stores.filter(Boolean);
  }
  async function storeFor(id) {
    checkId(id);
    if (closed) return current;
    if (owners.has(id)) return owners.get(id);
    if (await current.hasProject(id)) {
      owners.set(id, current);
      return current;
    }
    for (const store of await linkedStores()) {
      if (await store.hasFolder(id)) {
        owners.set(id, store);
        return store;
      }
    }
    return current;
  }
  async function registeredEntries() {
    const stores = [current, ...await linkedStores()];
    const lists = await Promise.all(stores.map(async store =>
      (await store.projectEntries({foldersOnly:store !== current})).map(entry => ({...entry, store}))));
    const entries = new Map();
    for (const entry of lists.flat()) {
      const {id} = entry.record;
      if (entries.has(id)) continue;
      entries.set(id, entry);
      owners.set(id, entry.store);
    }
    return [...entries.values()];
  }
  async function projectGroups() {
    return groupProjects(await registeredEntries());
  }
  async function discoverLocalProjects(roots, options) {
    return scanLocalProjects(roots,{...options,known:await registeredEntries()});
  }
  async function list({ preferredId } = {}) {
    return (await projectGroups()).map(group => {
      const selected = representative(group, preferredId), {record} = selected;
      // Only old folder imports folded into this row are eligible. Never
      // extend a deletion to a different scope, name, recovery or disk project.
      const legacy = entry => entry.store === selected.store && !entry.recoveryGeneration &&
        entry.record.kind === 'local' && entry.record.folderBound && !entry.record.directoryOnly && entry.record.name === record.name;
      if (!legacy(selected)) return record;
      const linkedBindings = group.filter(entry => entry !== selected && legacy(entry))
        .map(({record:{id,version,bindingId}}) => ({id,version,bindingId}));
      return linkedBindings.length ? {...record,linkedBindings} : record;
    }).sort(newestFirst);
  }
  async function read(id, options) {
    const store = await storeFor(id);
    const record = await store.readCurrent(id, options);
    return record && store !== current ? { ...record, storageWorkspaceId:store.api.workspaceId } : record;
  }
  async function findProject({id, handle, recoveryGeneration, preferredId}) {
    const matches = [], sameFolder = [];
    for (const group of await projectGroups()) {
      const eligible = group.filter(entry => recoveryGeneration
        ? entry.recoveryGeneration === recoveryGeneration : !entry.recoveryGeneration);
      if (!eligible.length) continue;
      let directoryMatch = false;
      if (handle && typeof handle.isSameEntry === 'function') {
        for (const entry of group) {
          if (await sameDirectory(handle, entry.binding?.handle)) {
            directoryMatch = true;
            if (!recoveryGeneration && !entry.recoveryGeneration) sameFolder.push(entry);
          }
        }
      }
      if (directoryMatch || group.some(entry => entry.ids.has(id))) matches.push(...eligible);
    }
    const candidates = sameFolder.length ? sameFolder : matches;
    return candidates.length ? representative(candidates, preferredId) : null;
  }
  async function openBundle(bundle, { name, preferredId, folder, requireFolder = false } = {}) {
    if (!bundle?.project || !Array.isArray(bundle.assets)) throw failure('LOCAL_INVALID_BUNDLE', '本地工程副本缺少项目或媒体列表。');
    const id = checkId(bundle.project.id);
    return withProjectImport(async () => {
      const entry = await findProject({id, preferredId});
      const existing = entry && await read(entry.record.id);
      if (existing) return {...existing, reopened:true};
      if (folder || requireFolder) return current.api.createDirectory({...bundle,name:name ?? bundle.project.name,folder,sourceProjectId:id});
      return current.createRecord({...bundle, name:name ?? bundle.project.name}, {sourceProjectId:id});
    });
  }
  async function openFolder(handle, options = {}) {
    // Only old-format recovery tools explicitly request a browser import.
    options = {diskOnly:true,...options};
    return current.api.openFolder(handle, { ...options, findExisting: async (snapshot, recoveryGeneration, bundle) => {
      const { preferredId } = options;
      if (options.discoveredId && snapshot.manifest.projectId !== options.discoveredId)
        throw failure('LOCAL_FOLDER_IDENTITY','该目录中的工程已更换，请重新扫描后再打开。');
      const entry = await findProject({id:snapshot.manifest.projectId, handle, recoveryGeneration, preferredId});
      if (options.discoveredId && entry && !await sameDirectory(handle,entry.binding?.handle))
        throw failure('LOCAL_FOLDER_DIFFERENT','此工程已在其他位置登记，请重新打开工作空间。');
      if (options.expectedId && (!entry || entry.record.id !== options.expectedId))
        throw failure('LOCAL_FOLDER_IDENTITY','请选择原工程文件夹，所选工程编号与链接不一致。');
      if (!entry) return null;
      if (options.diskOnly && !entry.binding?.directoryOnly) {
        if (options.bind === false) throw failure('LOCAL_FOLDER_REQUIRED','请在支持读写目录的浏览器中选择工程文件夹。');
        const selected = await entry.store.openBoundProject(entry.record.id,{handle,selected:{head:snapshot,bundle}});
        return {...selected,reopened:true};
      }
      if (options.diskOnly && options.bind === false) {
        const selected = await entry.store.api.read(entry.record.id);
        if (selected?.folderHash !== snapshot.hash)
          throw failure('LOCAL_FOLDER_REQUIRED','所选版本与原目录不同，请在支持读写目录的浏览器中重新选择。');
        return {...selected,reopened:true};
      }
      let record;
      if (!recoveryGeneration && options.bind !== false) {
        record = entry.binding
          ? await entry.store.refreshFolderHandle(entry.binding, handle, snapshot)
          : await entry.store.attachImportedFolder(entry.record.id, handle, snapshot);
      }
      const existing = record ?? await entry.store.api.read(entry.record.id);
      return existing && {...existing, reopened:true};
    } });
  }
  function revokeAssetURLs(id) {
    current.api.revokeAssetURLs(id);
    for (const store of previousStores.values()) void store.then(value => value?.api.revokeAssetURLs(id));
  }
  function close() {
    closed = true;
    current.api.close();
    for (const store of previousStores.values()) void store.then(value => value?.api.close());
    owners.clear();
    previousStores.clear();
  }
  const projectMethods = ['save', 'readSmartNotifications', 'markSmartNotificationRead', 'remove', 'removeMedia', 'exportBundle', 'exportBrowserBackup', 'folderChanged',
    'listPreviewAssets', 'listAssetMetadata', 'putAsset', 'putAssets', 'readAssetBlob', 'resolveAssetURL', 'bindFolder', 'flushFolder'];
  return { ...current.api, list, read, openBundle, openFolder, discoverLocalProjects, revokeAssetURLs, close,
    ...Object.fromEntries(projectMethods.map(method => [method, async (id, ...args) => (await storeFor(id)).api[method](id, ...args)])) };
}
