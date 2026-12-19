import {AI_RULES_FILE, aiRulesFileText} from '../public/core/ai-rules.js';
import {normalizeAiRulesReport} from './ai-rules.js';
import {normalizeMcpGrants} from './mcp-login.js';
import {createLiveJournal} from './live-journal.js';
import { ACCESS_MODES, projectAccess } from './project-access.js';
import {normalizeWpsAccess, normalizeWpsParticipantNames} from './wps-policy.js';
import { constants } from 'node:fs';
import { mkdir, open, readFile, readdir, rename, rm, copyFile, lstat, realpath } from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { hostname } from 'node:os';
import { validateProject, LIMITS } from '../public/core/operations.js';
import { compactProject } from '../public/core/resources.js';
import { normalizeMediaState } from './media.js';
import { normalizePluginRuleState } from './plugin-rules.js';
import {createDisposal,createRecycleStore,recycleId,conflict} from './recycle.js';
import { createProjectLifecycle } from './project-lifecycle.js';
import { normalizeSmartNotifications } from './smart-notifications.js';
import { normalizeWpsCardReceipts, WPS_CARD_RECEIPT_BYTES } from './wps-card-callback.js';
import { normalizeWpsMessageRuns } from './smart-button-messages.js';
import { normalizeSmartFormPublications, SMART_FORM_STATE_BYTES } from './smart-form-state.js';
import { normalizeAiState, AI_STATE_BYTES, AI_CLIENT_ID } from './ai-state.js';
import { isDemoProject, projectContainer, projectDirectory, projectRecordPath } from './project-paths.js';

const ID = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;
const OP_ID = /^[A-Za-z0-9_-]{1,128}$/;
export const DEDUPE_LIMIT = 2048;
const RECORD_BYTES = LIMITS.projectBytes + 12 * 1024 * 1024 + WPS_CARD_RECEIPT_BYTES + SMART_FORM_STATE_BYTES + AI_STATE_BYTES + 512 * 1024;

function fileFingerprint(info) {
  return `${info.dev}:${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`;
}

async function syncDirectory(directory) {
  let handle;
  try {
    handle = await open(directory, 'r');
    await handle.sync();
  } catch (error) {
    // Directory fsync is unsupported on some Windows filesystems. File fsync is always required.
    if (!['EINVAL', 'ENOTSUP', 'EISDIR', ...(process.platform === 'win32' ? ['EPERM', 'EBADF', 'EACCES'] : [])].includes(error.code)) throw error;
  } finally { await handle?.close(); }
}

async function acquireLock(directory) {
  const lockPath = path.join(directory, '.linkweave.lock');
  const recoveryPath = path.join(directory, '.linkweave.recovery.lock');
  const contents = JSON.stringify({ pid: process.pid, host: hostname(), nonce: randomBytes(16).toString('hex') });

  async function removeStaleLock(expectedContents) {
    let guard;
    try { guard = await open(recoveryPath, 'wx', 0o600); }
    catch (error) {
      if (error.code === 'EEXIST') throw new Error('数据目录正在恢复目录锁；请稍后重试。如恢复进程异常停止，请确认没有进程使用此目录后再检查 .linkweave.recovery.lock');
      throw error;
    }
    try {
      await guard.writeFile(contents);
      // Serialize stale deletion, then re-read under the guard. A previous contender may
      // already have replaced the dead owner's lock with a live writer's lock.
      let current;
      try { current = await readFile(lockPath, 'utf8'); }
      catch (error) { if (error.code === 'ENOENT') return; throw error; }
      if (current === expectedContents) await rm(lockPath);
    } finally {
      await guard.close();
      await rm(recoveryPath, { force: true });
    }
  }

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const lock = await open(lockPath, 'wx', 0o600);
      try { await lock.writeFile(contents); await lock.sync(); }
      finally { await lock.close(); }
      return async () => {
        try { if (await readFile(lockPath, 'utf8') === contents) await rm(lockPath); }
        catch (error) { if (error.code !== 'ENOENT') throw error; }
      };
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      let existing; let existingContents;
      try { existingContents = await readFile(lockPath, 'utf8'); existing = JSON.parse(existingContents); }
      catch (readError) {
        if (readError.code === 'ENOENT') continue;
        throw new Error('数据目录锁无法读取；请确认没有其他络简进程使用此目录后再检查 .linkweave.lock', { cause: readError });
      }
      if (existing.host !== hostname() || !Number.isSafeInteger(existing.pid) || existing.pid < 1) {
        throw new Error('数据目录正在被使用或目录锁无效；请检查 .linkweave.lock');
      }
      try { process.kill(existing.pid, 0); }
      catch (killError) {
        if (killError.code === 'ESRCH') { await removeStaleLock(existingContents); continue; }
      }
      throw new Error('数据目录正在被另一个络简进程使用（目录锁）');
    }
  }
  throw new Error('无法获取数据目录锁，请稍后重试');
}

function validateRecord(value, filename) {
  if (!value || ![1,2].includes(value.version)) throw new Error('不支持的数据文件版本');
  const project = validateProject(value.project,{compact:true});
  if (`${project.id}.json` !== filename) throw new Error('文件名与项目 ID 不一致');
  if(value.discoverable !== undefined && typeof value.discoverable !== 'boolean') throw Error('工程公开设置无效');
  const accessMode = value.accessMode ?? 'protected';
  if (!ACCESS_MODES.includes(accessMode)) throw new Error('项目访问模式无效');
  const accessRevision = value.accessRevision ?? 0;
  if (!Number.isSafeInteger(accessRevision) || accessRevision < 0 || accessRevision > project.revision) throw new Error('项目访问版本无效');
  const password = value.password ?? null;
  if (['open','wps'].includes(accessMode) ? password !== null : (password?.algorithm !== 'scrypt' || !/^[a-f0-9]{32}$/.test(password.salt) || !/^[a-f0-9]{128}$/.test(password.hash))) {
    throw new Error('密码摘要数据无效');
  }
  const readerPassword = value.readerPassword ?? null;
  if (readerPassword !== null && (readerPassword.algorithm !== 'scrypt' || !/^[a-f0-9]{32}$/.test(readerPassword.salt) || !/^[a-f0-9]{128}$/.test(readerPassword.hash))) {
    throw new Error('只读密码摘要数据无效');
  }
  if (accessMode !== 'protected' && readerPassword !== null) throw new Error('当前访问模式不能保存阅读密码');
  const wpsAccess=accessMode==='wps'?normalizeWpsAccess(value.wpsAccess):undefined;
  if(accessMode!=='wps'&&value.wpsAccess!==undefined)throw new Error('非 WPS 工程不能保存 WPS 权限数据');
  const appliedOperations = value.appliedOperations ?? [];
  if (!Array.isArray(appliedOperations) || appliedOperations.length > DEDUPE_LIMIT) throw new Error('操作去重记录无效');
  let previousRevision = 0;
  const keys = new Set();
  for (const operation of appliedOperations) {
    if (!operation || !ID.test(operation.clientId) || !OP_ID.test(operation.opId) ||
      !Number.isSafeInteger(operation.revision) || operation.revision <= previousRevision || operation.revision > project.revision) {
      throw new Error('操作去重记录损坏');
    }
    const key = `${operation.clientId}:${operation.opId}`;
    if (keys.has(key)) throw new Error('操作去重记录重复');
    const {actor} = operation;
    if (actor !== undefined && (!['ai','mcp'].includes(actor?.kind) ||
      actor.kind==='mcp'&&(!Number.isSafeInteger(actor.at)||actor.at<0||actor.at>8640000000000000) || typeof actor.clientId !== 'string' ||
      !AI_CLIENT_ID.test(actor.clientId) || typeof actor.name !== 'string' || actor.name.length > LIMITS.nickname ||
      (actor.subjectId !== undefined && (typeof actor.subjectId !== 'string' || !/^wps:[a-f0-9]{64}$/u.test(actor.subjectId))))) {
      throw new Error('操作作者记录无效');
    }
    keys.add(key);
    previousRevision = operation.revision;
  }
  const dedupeFloorRevision = value.dedupeFloorRevision ?? 0;
  if (!Number.isSafeInteger(dedupeFloorRevision) || dedupeFloorRevision < 0 || dedupeFloorRevision > project.revision ||
    (appliedOperations.length && dedupeFloorRevision >= appliedOperations[0].revision)) throw new Error('操作历史边界无效');
  // The latest scan is a cache. A corrupt report cannot block the project
  // itself or replace its validated rules. The scheduler will run it again.
  let aiRulesReport;
  if (project.aiRules && value.aiRulesReport !== undefined) {
    try { aiRulesReport = normalizeAiRulesReport(value.aiRulesReport); }
    catch { /* Ignore invalid cached results. */ }
  }
  const smartNotifications = value.smartNotifications === undefined ? undefined
    : normalizeSmartNotifications(value.smartNotifications, { projectInbox: accessMode !== 'wps' });
  if (value.wpsCardReceipts !== undefined && accessMode !== 'wps') throw Error('只有 WPS 工程可以保存互动卡片回执');
  const wpsCardReceipts = value.wpsCardReceipts === undefined ? undefined : normalizeWpsCardReceipts(value.wpsCardReceipts);
  if (value.wpsMessageRuns !== undefined && accessMode !== 'wps') throw Error('只有 WPS 工程可以保存消息流程回执');
  const wpsMessageRuns = value.wpsMessageRuns === undefined ? undefined : normalizeWpsMessageRuns(value.wpsMessageRuns);
  const wpsParticipantNames = value.wpsParticipantNames === undefined ? undefined : normalizeWpsParticipantNames(value.wpsParticipantNames, wpsAccess);
  const smartFormPublications = value.smartFormPublications === undefined ? undefined : normalizeSmartFormPublications(value.smartFormPublications, accessRevision);
  for (const publication of smartFormPublications ?? []) {
    const resource = value.project.resources?.find(item => item.id === publication.resourceId);
    const table = resource?.smartTable?.tables.find(item => item.id === publication.tableId);
    // The upgraded text field cannot enforce the original form's capture policy.
    if (table?.fields.some(field => field.type === 'location' && publication.questionIds.includes(field.id))) {
      publication.paused = true;
    }
  }
  return {
    ...(typeof value.creatorHash==='string'&&/^[a-f0-9]{64}$/.test(value.creatorHash)&&{creatorHash:value.creatorHash}),
    ...(Array.isArray(value.recycleIds)&&{recycleIds:value.recycleIds.filter(id=>typeof id==='string'&&recycleId.test(id))}),
    version: 1, project, accessMode, accessRevision,...(value.discoverable!==undefined?{discoverable:value.discoverable}:{}),...(wpsAccess?{wpsAccess}:{}),
    password: password === null ? null : { algorithm: 'scrypt', salt: password.salt, hash: password.hash },
    readerPassword: readerPassword === null ? null : { algorithm: 'scrypt', salt: readerPassword.salt, hash: readerPassword.hash },
    appliedOperations: appliedOperations.map(({clientId,opId,revision,actor}) => ({clientId,opId,revision,
      ...(actor && {actor:{kind:actor.kind,clientId:actor.clientId,name:actor.name,...(actor.kind==='mcp'&&{at:actor.at}),...(actor.subjectId && {subjectId:actor.subjectId})}})})),
    dedupeFloorRevision,
    ...(wpsAccess&&Array.isArray(value.wpsPageHistory)?{wpsPageHistory:value.wpsPageHistory.slice(0,100)}:{}),
    ...(aiRulesReport ? { aiRulesReport } : {}),
    ...(smartNotifications ? { smartNotifications } : {}),
    ...(wpsCardReceipts ? { wpsCardReceipts } : {}),
    ...(wpsMessageRuns?.length ? { wpsMessageRuns } : {}),
    ...(wpsParticipantNames ? { wpsParticipantNames } : {}),
    ...(smartFormPublications?.length ? { smartFormPublications } : {}),
    ...normalizeMcpGrants(value.mcpGrants,accessMode,wpsAccess?.appId),
    ...normalizeAiState(value, { revision:project.revision, accessRevision }),
    ...(value.mediaState !== undefined ? {mediaState:normalizeMediaState(value.mediaState, project.revision)} : {}),
    ...(value.pluginRules !== undefined ? {pluginRules:normalizePluginRuleState(value.pluginRules, accessRevision)} : {}),
  };
}

/** Owns one process lock and writes complete project records using fsync + atomic rename. */
export async function createStorage(dataDir, { lifecycleIO, publicDirectory, recycleNow=Date.now } = {}) {
  const requestedDirectory = path.resolve(dataDir);
  await mkdir(requestedDirectory, { recursive: true, mode: 0o700 });
  const directory = await realpath(requestedDirectory);
  if (publicDirectory) {
    const relative = path.relative(publicDirectory,directory);
    if (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..'+path.sep))
      throw new Error('服务器数据目录不能位于网页的静态目录中，请选择独立的数据目录。');
  }
  const workspaceId = `ws_${createHash('sha256').update('wenshu-workspace:v1\0').update(directory).digest('hex')}`;
  const releaseLock = await acquireLock(directory);
  const journal=createLiveJournal({directory,syncDirectory,recordLimit:RECORD_BYTES,validateRecord});
  const records = new Map();
  const legacyProjects = new Set();
  const uncertainWrites = new Set();
  const summaries = new Map();
  const durableFingerprints = new Map();
  const pendingCreations = new Set();
  const deletingIds = new Set();
  const activeWrites = new Map();
  let lifecycle,recycle,disposal;
  const isLegacyProject = id => legacyProjects.has(id);
  const recordPath = id => projectRecordPath(directory,id,isLegacyProject(id));
  async function verifyDirectory(filename) {
    const [info,location]=await Promise.all([lstat(filename),realpath(filename)]);
    if (!info.isDirectory() || info.isSymbolicLink() || location!==filename)
      throw new Error('工程目录必须是服务数据目录下的真实文件夹');
  }
  async function safeDirectory(filename) {
    await mkdir(filename,{mode:0o700}).catch(error=>{if(error.code!=='EEXIST')throw error;});
    await verifyDirectory(filename);
  }
  // project.json is authoritative. Stage the derived, human-readable file
  // beside the project, publish it only after the record commits, and
  // regenerate it on startup / restore. Never load policy from a sidecar.
  // Legacy root records also get their own subdirectory to avoid name clashes.
  async function stageRuleCopy(id, rules) {
    const folder = projectDirectory(directory,id);
    await verifyDirectory(projectContainer(directory,id));
    await safeDirectory(folder);
    const target = path.join(folder,AI_RULES_FILE);
    const stat = await lstat(target).catch(error=>{if(error.code!=='ENOENT')throw error;});
    if (stat && !stat.isFile()) throw new Error('AI_RULES.json 必须是普通文件，不能使用链接或目录。');
    const temporary = rules ? path.join(folder,'.rules-'+randomBytes(12).toString('hex')+'.tmp') : null;
    const discard = async () => { if (temporary) await rm(temporary,{force:true}).catch(()=>{}); };
    if (rules) {
      const handle = await open(temporary,'wx',0o600);
      try {
        try { await handle.writeFile(aiRulesFileText(rules),'utf8'); await handle.sync(); }
        finally { await handle.close(); }
      } catch (error) { await discard(); throw error; }
    }
    return { discard, async publish() {
      await verifyDirectory(folder);
      if (temporary) await rename(temporary,target);
      else if (stat) await rm(target,{force:true});
      await syncDirectory(folder);
    }};
  }
  async function refreshRuleCopy(project) {
    if (!project.aiRules) return;
    // The projection is recoverable. Never take an otherwise valid project
    // offline if the destination is unavailable during recovery.
    try {
      const copy = await stageRuleCopy(project.id,project.aiRules);
      try { await copy.publish(); } finally { await copy.discard(); }
    } catch { console.warn('无法更新工程 '+project.id+' 的 AI_RULES.json 副本，仍按项目内已保存的规则执行。'); }
  }
  try {
    await safeDirectory(path.join(directory,'projects'));
    await safeDirectory(path.join(directory,'examples'));
    disposal=await createDisposal(directory);
    lifecycle = await createProjectLifecycle(directory, { io: lifecycleIO, now:recycleNow, disposal });
    // A legacy record in the root may have lost its directory entry on a
    // crash. Discover its sidecar even if the matching JSON is absent.
    for(const name of await readdir(directory)){
      const id=/^\.([A-Za-z_][A-Za-z0-9_-]{0,63})\.json\.live$/.exec(name)?.[1];
      if(id&&!lifecycle.deletedIds.has(id))await journal.recover(id,projectRecordPath(directory,id,true));
    }
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (!entry.name.endsWith('.json')) continue;
      try {
        if (!entry.isFile()) throw new Error('项目文件不是普通文件');
        const id = entry.name.slice(0,-5);
        const parsed = await readRecord(id,undefined,true);
        legacyProjects.add(id);
        records.set(parsed.project.id, parsed);
        durableFingerprints.set(id,summaries.get(id).fingerprint);
      } catch (error) {
        throw new Error(`项目数据文件 ${entry.name} 损坏，启动已停止；原文件未被修改。请检查 backups 中的备份。${error.message}`, { cause: error });
      }
    }
    for (const section of ['projects','examples']) {
      const parent = path.join(directory,section);
      for (const entry of await readdir(parent,{withFileTypes:true})) {
        const id = entry.name;
        if (!ID.test(id) || isDemoProject(id) !== (section === 'examples') || !entry.isDirectory()) continue;
        if (await realpath(path.join(parent,id)) !== path.join(parent,id)) throw new Error('工程目录不能是链接');
        if(!lifecycle.deletedIds.has(id))await journal.recover(id,projectRecordPath(directory,id));
        const info = await lstat(projectRecordPath(directory,id),{bigint:true}).catch(error=>{
          if(error.code==='ENOENT')return null;
          throw error;
        });
        if (!info) continue;
        if (records.has(id)) throw new Error('两个服务端目录记录使用了相同工程编号，原文件已保留：'+id);
        try { records.set(id,await readRecord(id,info,false)); }
        catch (error) { throw new Error(`工程目录 ${id} 的 project.json 损坏，原文件已保留。${error.message}`,{cause:error}); }
        durableFingerprints.set(id,summaries.get(id).fingerprint);
      }
    }
    for (const {project} of records.values()) if (project.aiRules) await refreshRuleCopy(project);
    recycle=await createRecycleStore(directory,{records,deletedIds:lifecycle.deletedIds,now:recycleNow,sync:syncDirectory,limit:RECORD_BYTES,disposal});
  } catch (error) { await releaseLock(); throw error; }

  async function readRecord(id, pathInfo, legacy = isLegacyProject(id), archive) {
    const filename = archive ?? projectRecordPath(directory,id,legacy);
    if (!legacy && await realpath(path.dirname(filename)) !== path.dirname(filename))
      throw new Error('工程目录已改变或被替换为链接');
    // Reject links before opening; O_NOFOLLOW also closes the replacement race on
    // platforms that support it. Reading through the handle pins the same file.
    pathInfo ??= await lstat(filename, { bigint: true });
    if (!pathInfo.isFile()) throw new Error('项目文件不是普通文件');
    const handle = await open(filename, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
    try {
      const info = await handle.stat({ bigint: true });
      if (!info.isFile()) throw new Error('项目文件不是普通文件');
      if (info.dev !== pathInfo.dev || info.ino !== pathInfo.ino) throw new Error('项目文件在打开期间发生变化');
      if (info.size > RECORD_BYTES) throw new Error('项目数据文件过大');
      const fingerprint = fileFingerprint(info);
      const parsed = validateRecord(JSON.parse(await handle.readFile('utf8')), id+'.json');
      // Only pair validated bytes with a stable fingerprint from this same handle.
      // A concurrent rename or in-place write will be retried on the next refresh.
      if (fileFingerprint(await handle.stat({ bigint: true })) !== fingerprint) throw new Error('项目文件在读取期间发生变化');
      const { name: projectName, updatedAt } = parsed.project;
      if(!archive)summaries.set(id, { fingerprint, discoverable:parsed.discoverable, summary: { id, name: projectName, updatedAt } });
      return parsed;
    } finally { await handle.close(); }
  }

  async function listProjects() {
    const projects = [];
    // Only list records loaded by this server and still present in its own
    // directory. External additions become usable after a validated restart.
    for (const id of records.keys()) {
      if (isDemoProject(id) || records.get(id)?.discoverable===false) continue;
      try {
        if (uncertainWrites.has(id)) {
          const record = records.get(id);
          const {name,updatedAt} = record.project;
          projects.push({id,name,updatedAt,access:projectAccess(record)});
          continue;
        }
        const info = await lstat(recordPath(id), { bigint: true });
        if (!info.isFile()) throw new Error('项目文件不是普通文件');
        const cached = summaries.get(id);
        const project = cached?.fingerprint === fileFingerprint(info)
          ? cached.summary : (await readRecord(id, info)).project;
        if (summaries.get(id)?.discoverable===false || records.get(id)?.discoverable===false) continue;
        projects.push({ id: project.id, name: project.name, updatedAt: project.updatedAt, access: projectAccess(records.get(id)) });
      } catch (error) {
        summaries.delete(id);
        // A file moved, linked or damaged while the server runs is no longer an
        // available directory entry. Startup validation remains strict above.
        if (!['ENOENT', 'ELOOP', 'ENOTDIR'].includes(error.code) && error.code) throw error;
      }
    }
    return projects.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
  }

  async function readForOpen(id,current, {hasEditors = false} = {}) {
    if (isLegacyProject(id) || uncertainWrites.has(id)) return current;
    const info = await lstat(recordPath(id),{bigint:true});
    if (!info.isFile()) throw new Error('项目记录不是普通文件');
    const fingerprint = fileFingerprint(info);
    if (fingerprint === durableFingerprints.get(id)) return current;
    await journal.checkpoint(id,recordPath(id));
    const disk = await readRecord(id,info);
    const previous = validateRecord(current,id+'.json');
    const identical = JSON.stringify(disk) === JSON.stringify(previous);
    if (!identical) {
      const accessFields = ['discoverable','accessMode','accessRevision','password','readerPassword','wpsAccess','aiDelegations','mcpGrants'];
      if (hasEditors || disk.project.revision <= previous.project.revision ||
          accessFields.some(key=>JSON.stringify(disk[key])!==JSON.stringify(previous[key]))) {
        throw Object.assign(new Error('磁盘项目已变化。请完成正在进行的协作，或在核对访问设置后重启服务。'),{code:'PROJECT_CHANGED_ON_DISK'});
      }
      if (disk.project.aiRules) await refreshRuleCopy(disk.project);
      else if (current.project.aiRules) await (await stageRuleCopy(id,null)).publish();
      records.set(id,disk);
    }
    durableFingerprints.set(id,fingerprint);
    return identical ? current : disk;
  }

  async function save(record, previous = null, { backup = true, beforeCommit, live = false } = {}) {
    if (!ID.test(record.project.id)) throw new Error('项目 ID 不合法');
    if (lifecycle.deletedIds.has(record.project.id) || deletingIds.has(record.project.id)) {
      throw Object.assign(new Error('此项目已删除或正在删除，不能重新写入'), { code: 'PROJECT_DELETED' });
    }
    const creating = !previous;
    if(live&&creating)throw new Error('必须先创建项目再进行协作编辑');
    const createsBackup = previous && (backup || record.project !== previous.project);
    if (creating && (records.has(record.project.id) || pendingCreations.has(record.project.id))) {
      const error = new Error('项目编号已存在，不能覆盖已有项目'); error.code = 'EEXIST'; throw error;
    }
    // Reserve synchronously, before the first await. The single directory lock plus this
    // process-local reservation makes concurrent new-project publication non-overwriting.
    if (creating) pendingCreations.add(record.project.id);
    activeWrites.set(record.project.id, (activeWrites.get(record.project.id) || 0) + 1);
    const id = record.project.id, target = recordPath(id), targetDirectory = path.dirname(target);
    const temporary = path.join(targetDirectory, `.${id}-${randomBytes(8).toString('hex')}.tmp`);
    const backupDirectory = path.join(directory, 'backups');
    let backupTemporary,backupPath,journalled=false,ruleCopy;
    let renamed = false;
    const managedUpdate = !creating && (live || !isLegacyProject(id)) && durableFingerprints.has(id);
    async function checkDiskVersion() {
      if (!managedUpdate) return;
      const info = await lstat(target,{bigint:true});
      if (!info.isFile() || fileFingerprint(info)!==durableFingerprints.get(id))
        throw Object.assign(new Error('磁盘项目已有外部修改，原文件已保留。'),{code:'PROJECT_CHANGED_ON_DISK'});
    }
    try {
      if(live){
        // Validate existing paths together. In particular, do not recreate a
        // missing project directory after it has been moved outside the app.
        const dirs=isLegacyProject(id)?[]:[projectContainer(directory,id),targetDirectory];
        await Promise.all([...dirs.map(verifyDirectory),checkDiskVersion(),
          verifyDirectory(backupDirectory).catch(error=>{
            if(error.code!=='ENOENT')throw error;
            return safeDirectory(backupDirectory);
          })]);
      }else if (!isLegacyProject(id)) {
        await safeDirectory(projectContainer(directory,id));
        await safeDirectory(projectDirectory(directory,id));
        if (creating && await lstat(target).catch(error=>{if(error.code==='ENOENT')return null;throw error;}))
          throw Object.assign(new Error('项目目录已有工程记录，不能覆盖'),{code:'EEXIST'});
      }
      if(!live)await journal.checkpoint(id,target);
      if (!live && previous?.project.aiRules !== record.project.aiRules &&
          JSON.stringify(previous?.project.aiRules) !== JSON.stringify(record.project.aiRules)) {
        ruleCopy = await stageRuleCopy(id,record.project.aiRules);
      }
      const version = record.mcpGrants?.length || record.mediaState || record.pluginRules || record.aiDelegations?.length || record.aiReceipts?.length ||
        record.project.resources?.some(resource=>resource.type === 'extension') ? 2 : 1;
      // Grouped edits already serialized and checked the exact compact project.
      const serialized = live?.projectJSON
        ? JSON.stringify({...record,version,project:undefined}).slice(0,-1)+',"project":'+live.projectJSON+'}\n'
        : JSON.stringify({...record,version,project:compactProject(record.project)})+'\n';
      if (Buffer.byteLength(serialized) > RECORD_BYTES) throw Object.assign(new Error('项目记录超出容量限制'),{code:'PROJECT_STORAGE_LIMIT',status:413});
      async function writeRecord(){
        const handle = await open(temporary, 'wx', 0o600);
        try { await handle.writeFile(serialized, 'utf8'); if(!live)await handle.sync(); }
        finally { await handle.close(); }
      }
      async function writeBackup(){
        if(!createsBackup)return;
        if(!live){await checkDiskVersion();await safeDirectory(backupDirectory);}
        backupPath = path.join(backupDirectory, `${record.project.id}-r${String(previous.project.revision).padStart(12, '0')}.json`);
        backupTemporary = `${backupPath}.${randomBytes(6).toString('hex')}.tmp`;
        await copyFile(target, backupTemporary, constants.COPYFILE_EXCL | (live?constants.COPYFILE_FICLONE:0));
        if(!live){
          const backupHandle = await open(backupTemporary, 'r+');
          try { await backupHandle.sync(); } finally { await backupHandle.close(); }
        }
        await rename(backupTemporary, backupPath);
        backupTemporary = null;
        if(!live)await syncDirectory(backupDirectory);
      }
      if(live){
        const results=await Promise.allSettled([writeRecord(),writeBackup()]);
        for(const result of results)if(result.status==='rejected')throw result.reason;
      }else{
        await writeRecord();await writeBackup();
      }
      if(live){
        await journal.append(id,target,serialized,async()=>{await checkDiskVersion();beforeCommit?.();},backupPath,live.onSync);
        journalled=true;
        await checkDiskVersion();
      }else{
        await checkDiskVersion();
        beforeCommit?.();
      }
      await rename(temporary, target);
      renamed = true;
      uncertainWrites.add(record.project.id);
      summaries.delete(record.project.id);
      if (ruleCopy) await ruleCopy.publish();
      if(!live){
        await syncDirectory(directory);
        if (targetDirectory !== directory) {
          await syncDirectory(targetDirectory);
          if (creating) await syncDirectory(projectContainer(directory,id));
        }
      }
      const fingerprint=fileFingerprint(await lstat(target,{bigint:true}));
      records.set(record.project.id,record);
      durableFingerprints.set(id,fingerprint);
      uncertainWrites.delete(record.project.id);
      if (createsBackup) {
        // Retention cleanup must not turn a durable successful write into a failed operation.
        try {
          const backups = (await readdir(backupDirectory)).filter(name => name.startsWith(`${record.project.id}-r`) && name.endsWith('.json')).sort();
          for (const name of backups.slice(0, -5)) await rm(path.join(backupDirectory, name));
        } catch { /* A later save retries retention cleanup; the backupPath itself is already durable. */ }
      }
      if(live)journal.published(id);
    } catch (error) {
      error.committed ||= renamed||journalled;
      if(live&&error.committed)journal.uncertain(id);
      throw error;
    } finally {
      if (creating) pendingCreations.delete(record.project.id);
      const remaining = activeWrites.get(record.project.id) - 1;
      if (remaining) activeWrites.set(record.project.id, remaining); else activeWrites.delete(record.project.id);
      if (ruleCopy) await ruleCopy.discard();
      if(!renamed)await rm(temporary, { force: true }).catch(() => {});
      if (backupTemporary) await rm(backupTemporary, { force: true }).catch(() => {});
    }
  }
  async function trashProject(record) {
    const id = record?.project?.id;
    if (!ID.test(id || '')) throw new Error('项目 ID 不合法');
    if (lifecycle.deletedIds.has(id) || deletingIds.has(id)) throw Object.assign(new Error('项目已删除或正在删除'), { code: 'PROJECT_DELETED' });
    if (activeWrites.has(id)) throw Object.assign(new Error('项目正在保存，请完成后再删除'), { code: 'PROJECT_BUSY' });
    if (records.get(id) !== record) throw Object.assign(new Error('项目版本已改变，请刷新后重试'), { code: 'PROJECT_CHANGED' });
    deletingIds.add(id);
    try {
      await journal.checkpoint(id,recordPath(id));
      const diskRecord = await readRecord(id);
      if (JSON.stringify(diskRecord) !== JSON.stringify(validateRecord(record, `${id}.json`))) {
        throw Object.assign(new Error('磁盘项目已被其他程序修改，请检查并重启服务后再删除'), { code: 'PROJECT_CHANGED_ON_DISK' });
      }
      // Only project.json and assets are archived. Remove the derived copy
      // before deleting and reconstruct it if trashing was rolled back.
      let result;
      if (record.project.aiRules) await (await stageRuleCopy(id,null)).publish();
      try { result = await lifecycle.trash(record.project,{legacy:isLegacyProject(id)}); }
      catch (error) {
        if (!error.rollbackFailed) await refreshRuleCopy(record.project);
        throw error;
      }
      records.delete(id); summaries.delete(id); durableFingerprints.delete(id);
      return result;
    } finally { deletingIds.delete(id); }
  }
  async function restoreProject(entry){
    const id=entry.projectId;
    if(records.has(id)||deletingIds.has(id)||activeWrites.has(id))throw conflict('项目已存在或正在写入。');
    deletingIds.add(id);
    try{
      await lifecycle.restore(entry,async archive=>{
        const record=await readRecord(id,undefined,false,archive);
        if(record.project.revision!==entry.revision||record.project.name!==entry.name)throw conflict('归档项目与回收记录不一致。');
        // Keep the policy but never revive previously issued credentials.
        record.project.revision++;
        record.accessRevision++;
        delete record.mcpGrants;
        delete record.aiDelegations;
        delete record.aiReceipts;
        const clean=validateRecord(record,id+'.json');
        const bytes=JSON.stringify({...clean,version:2,project:compactProject(clean.project)})+'\n';
        if(Buffer.byteLength(bytes)>RECORD_BYTES)throw conflict('项目记录超出容量限制。');
        return bytes;
      });
      if(entry.layout!=='directory')legacyProjects.add(id);
      const record=await readRecord(id);
      await refreshRuleCopy(record.project);
      records.set(id,record);
      durableFingerprints.set(id,summaries.get(id).fingerprint);
      return record;
    }finally{deletingIds.delete(id);}
  }

  async function sweepRecycle(){
    try{await lifecycle.sweep();await recycle.sweep();}
    finally{await disposal.retry();}
  }

  return { recycle, projectTrash:lifecycle.entries, restoreProject, sweepRecycle,
    directory, workspaceId, records, recordPath, isLegacyProject, listProjects, readForOpen, save, trashProject,
    isDeleted:id=>lifecycle.deletedIds.has(id),async close(){try{await journal.close();}finally{await releaseLock();}} };
}
