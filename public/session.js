import { applyOperations, validateProject } from './core/operations.js';
import { serverCapabilities, incompatibleWrite, schemaErrorMessage } from './core/project-capabilities.js';
import { compressTextEdit, compressBoardMove, applyProjectChanges, applyPeerPatches, onlineMembers } from './core/collaboration-updates.js';
import {captureBoardEdit,rebaseShared} from './collaboration.js';
import { migrateLocalProjectName } from './wiki-copy.js';
import { initializeWorkspace as fetchWorkspace, storageKey as scopedStorageKey } from './workspace-context.js';
import { createLocalProjectRepository } from './local-projects.js';
import { hasLocalRecoveries, readLocalRecoveries, saveLocalRecovery, localRecoveryExists, removeLocalRecovery } from './local-project-recovery.js';
import { normalizeProjectAccess } from './project-access.js';
import { readProjectAccess, passwordRequired } from './project-access-ui.js';
import { normalizeWpsIdentity, wpsPrincipal } from './wps-login.js';
import { smartProjectActorContact } from './smart-document-contact-actor.js';
import { hasSmartAutomationDue } from './core/smart-document-automation-events.js';

const clone = value => structuredClone(value);
const collaborative = ({context}) => context?.sharedText||context?.sharedGraph||context?.sharedBoard||context?.sharedWorkbook||context?.sharedSmartTable;
const read = (storage, key, fallback) => { try { return JSON.parse(storage.getItem(key)) ?? fallback; } catch { return fallback; } };
const write = (storage, key, value) => { try { storage.setItem(key, JSON.stringify(value)); return true; } catch { return false; } };
const uid = () => `op_${globalThis.crypto?.randomUUID?.().replaceAll('-', '') || Date.now().toString(36) + Math.random().toString(36).slice(2)}`;
const savedRoom = (key, fallback) => {
  try { const room=JSON.parse(globalThis.sessionStorage.getItem(key));return room?.token&&room?.projectId&&room?.clientId?room:null; }
  catch { return fallback; }
};
const emptyLocalProject = () => {
  const now=new Date().toISOString();
  return {id:'local',name:'我的工作空间',revision:0,createdAt:now,updatedAt:now,pages:[],documents:[{id:'welcome',name:'第一张图表',mode:'graph',source:'',graph:{direction:'LR',nodes:[],edges:[],groups:[]}}]};
};

function readContactReminderReceipt(receipt) {
  if (typeof receipt?.batchId !== 'string' || !receipt.batchId || !Number.isSafeInteger(receipt.count) || receipt.count < 1
      || !Number.isSafeInteger(receipt.cancelUntil) || receipt.cancelUntil < 1) return undefined;
  return {batchId:receipt.batchId,count:receipt.count,cancelUntil:receipt.cancelUntil};
}

export function replacementGuards(project, ops) {
  const ids = new Set(ops.filter(op=>op.kind==='graph:replace'||(op.kind==='doc:update'&&('source' in op.patch || 'mode' in op.patch))).map(op=>op.docId));
  return Object.fromEntries([...ids].map(id=>[id,JSON.stringify(project.documents.find(d=>d.id===id)??null)]));
}
function checkGuards(project,item) {
  const required = replacementGuards(project,item.ops);
  for (const [id,value] of Object.entries(required)) {
    if(!item.guards || item.guards[id]!==value) throw new Error('这张图已有新修改，整图替换未执行；你的源码草稿已保留，可另存为新图表。');
  }
}

export function reconcilePending(authoritative, pending, acknowledged = [], { actor } = {}) {
  const done = new Set(acknowledged);
  let project = clone(authoritative);
  const remaining = [], errors = [];
  for (const item of pending) {
    if (done.has(item.opId)) continue;
    try {
      checkGuards(project,item);
      const next=rebaseShared(project,item);
      project=applyOperations(project,next.ops,{actor});
      remaining.push(next);
    }
    catch (error) { errors.push({opId:item.opId,message:error.message,context:item.context}); }
  }
  return {project,pending:remaining,errors};
}

export class ProjectSession {
  constructor(callbacks = {}) {
    this.callbacks = callbacks;
    this.smartNotificationListeners = new Set();
    this.collaborationObservers = new Set();
    this.presenceLayers = [];
    this.workspace = null;
    this.workspaceRequested = false;
    this.workspaceChangeError = null;
    this.demoFallback = null;
    this.localKind = 'local';
    this.localStates = new Map();
    this.localRepository = null;
    this.activeLocalProjectId = null;
    this.localRecordVersion = null;
    this.localWriteStates = new Map();
    this.localRecoveryWriter = uid();
    this.localRecoveryGeneration = 0;
    this.localFolderStatus = 'unbound';
    this.project = null;
    this.localProject = null;
    this.localStatus = 'local';
    this.authoritative = null;
    this.pending = [];
    this.persistedPendingIds = new Set();
    this.room = null;
    this.socket = null;
    this.status = 'local';
    this.peers = [];
    this.inflight = null;
    this.accessUpdating = false;
    this.retry = 0;
    this.generation = 0;
    this.timer = null;
    this.presence = null;
    this.blocked = false;
    this.ready = true;
  }
  assertWorkspaceCurrent() {
    if (this.workspaceChangeError) throw this.workspaceChangeError;
  }
  async initializeWorkspace() {
    this.assertWorkspaceCurrent();
    this.workspaceRequested = true;
    const next = await fetchWorkspace();
    const changed = this.workspace && this.workspace.workspaceId !== next.workspaceId;
    if (changed) {
      // Keep the old scope, snapshot and queue: pagehide may still persist UI drafts.
      // A new page may adopt the new directory after the user reloads.
      const error = new Error('服务器工作空间目录已改变，当前内容和草稿已保留；请导出未保存内容并重新加载页面。');
      error.code = 'WORKSPACE_CHANGED';
      this.workspaceChangeError = error;
      this.disconnect(); this.blocked = true; this.ready = false;
      this.setStatus('workspace-changed');
      this.notify(error.message, 'error');
      throw error;
    }
    if(this.room?.access?.discoverable===false && this.ready && !this.blocked && this.project?.id===this.room.projectId && !next.projects.some(item=>item.id===this.room.projectId)) {
      const {id,name,updatedAt}=this.project;
      next.projects.unshift({id,name,updatedAt,access:this.room.access});
    }
    this.workspace = next;
    this.callbacks.onWorkspace?.(next);
    return next;
  }
  async refreshWorkspace() { return this.initializeWorkspace(); }
  storageKey(key) {
    if (this.workspace) return scopedStorageKey(key, this.workspace);
    if (this.workspaceRequested) throw new Error('请先连接并初始化当前工作空间');
    // Compatibility for standalone integrations. The UI always initializes first.
    return key;
  }
  get localStorageKey() { return this.storageKey(this.localKind === 'demo' ? 'linkweave:demo:v1' : 'linkweave:local:v1'); }
  get isShared() { return !!this.room; }
  get peers() { return this.members; }
  set peers(devices) {
    this.devicePeers = devices;
    this.members = onlineMembers(devices, this.room?.clientId);
  }
  get isDirectoryProject() { return !this.room && !!this.localWriteStates.get(this.activeLocalProjectId)?.directoryOnly; }
  get role() { return this.room?.role || 'editor'; }
  get nickname() {
    if(this.room)return this.room.nickname || '';
    return this.preferredNickname || '本机用户';
  }
  get ordinaryNickname() {
    return this.preferredNickname || (this.room?.authProvider === 'wps' ? '' : this.room?.nickname) || '本机用户';
  }
  get preferredNickname() {
    if (this.temporaryNickname) return this.temporaryNickname;
    let wikiNickname='';
    let graphNickname='';
    try {
      wikiNickname=read(globalThis.localStorage,this.storageKey('linkweave:wiki-nickname'),'');
      graphNickname=globalThis.localStorage?.getItem(this.storageKey('linkweave:nickname')) || '';
    } catch { /* A blocked store still permits local edits. */ }
    const value=[wikiNickname,graphNickname].find(value=>typeof value==='string'&&value.trim());
    return value ? value.trim().slice(0,48) : '';
  }
  get computerNickname() {
    try { return globalThis.localStorage?.getItem(this.storageKey('linkweave:computer-nickname')) || ''; }
    catch { return ''; }
  }
  get guestNickname() {
    try { return globalThis.localStorage?.getItem(this.storageKey('linkweave:guest-nickname')) || ''; }
    catch { return ''; }
  }
  async updateRoomNickname(nickname) {
    this.assertWorkspaceCurrent();
    const room = this.room;
    if (room?.authProvider === 'wps') throw Error('当前昵称由 WPS 账号提供。');
    if (room && room.nickname !== nickname) {
      const result = await this.request(`/api/projects/${encodeURIComponent(room.projectId)}/nickname`,
        {nickname},{method:'PUT',token:room.token});
      this.assertWorkspaceCurrent();
      if (this.room !== room || result.clientId !== room.clientId || result.nickname !== nickname) {
        throw Error('项目或会话已切换，请重新核对当前昵称。');
      }
      room.nickname = nickname;
      if (result.resumeTicket) room.resumeTicket=result.resumeTicket;
      write(globalThis.sessionStorage,this.storageKey('linkweave:session'),room);
      this.peers = this.devicePeers.map(peer=>peer.clientId===room.clientId ? {...peer,nickname} : peer);
      this.emitPeers();
    }
  }
  async setNickname(value, {computer=false,guest=false}={}) {
    const nickname = typeof value === 'string' ? value.trim() : '';
    if (!nickname || nickname.length > 48 || /[\x00-\x1f\x7f]/.test(nickname)) throw Error('请输入 1–48 个字符的昵称。');
    await this.updateRoomNickname(nickname);
    let saved=false;
    try {
      saved=write(globalThis.localStorage,this.storageKey('linkweave:wiki-nickname'),nickname);
      globalThis.localStorage.setItem(this.storageKey('linkweave:nickname'),nickname);
      if (guest) globalThis.localStorage.setItem(this.storageKey('linkweave:guest-nickname'),nickname);
      else globalThis.localStorage.removeItem(this.storageKey('linkweave:guest-nickname'));
      if (computer) globalThis.localStorage.setItem(this.storageKey('linkweave:computer-nickname'),nickname);
      else {
        globalThis.localStorage.removeItem(this.storageKey('linkweave:computer-nickname'));
        if (!guest) globalThis.localStorage.removeItem(this.storageKey('linkweave:launcher'));
      }
    } catch { /* Keep a tab-local identity even when persistence is blocked. */ }
    this.temporaryNickname=saved ? '' : nickname;
    if (!saved) this.notify('浏览器无法保存昵称，本次访问仍可使用。','error');
    return nickname;
  }
  get writable() { return !!this.project && (!this.workspaceRequested || !!this.workspace) && this.role!=='reader' && !this.accessUpdating && !this.blocked && (!this.room || this.ready); }
  setStatus(status) { this.status = status; this.callbacks.onStatus?.(status, this.pending.length); }
  notify(message, type = 'info') { this.callbacks.onNotice?.(message,type); }
  observeCollaboration(observer) {
    this.collaborationObservers.add(observer);
    return ()=>this.collaborationObservers.delete(observer);
  }
  emitPeers(change) {
    this.callbacks.onPeers?.(this.peers,change);
    for(const observer of this.collaborationObservers)observer.onPeers?.(this.peers);
  }
  emit(origin='local',boardOnly=false) {
    const meta=boardOnly?{origin,boardOnly:true}:{origin};
    this.callbacks.onChange?.(this.project,meta);
    for(const observer of this.collaborationObservers)observer.onChange?.(this.project,meta);
  }
  subscribeSmartNotifications(listener) {
    this.smartNotificationListeners.add(listener);
    return () => this.smartNotificationListeners.delete(listener);
  }
  refreshSmartNotificationListeners() {
    for (const listener of this.smartNotificationListeners) listener();
  }
  updateLocalNotificationTimer() {
    const repository = this.localRepository, id = this.activeLocalProjectId;
    if (!id || this.room || !repository?.readSmartNotifications || !hasSmartAutomationDue(this.authoritative)) {
      clearInterval(this.localNotificationTimer);
      this.localNotificationTimer = undefined;
      return;
    }
    if (this.localNotificationTimer) return;
    let pending = false, previous;
    const check = async () => {
      if (pending) return;
      pending = true;
      try {
        const inbox = await repository.readSmartNotifications(id);
        if (this.localNotificationTimer !== timer) return;
        const current = JSON.stringify(inbox.notices.map(notice => [notice.id, notice.readAt]));
        if (previous !== current) {
          previous = current;
          this.refreshSmartNotificationListeners();
        }
      } catch { /* The inbox itself reports storage errors when opened or refreshed. */ }
      finally { pending = false; }
    };
    const timer = setInterval(check, 30_000);
    timer.unref?.();
    this.localNotificationTimer = timer;
    void check();
  }
  async initializeLocalProjects(demo, { repository } = {}) {
    this.assertWorkspaceCurrent();
    if (!this.workspace) throw new Error('请先初始化当前服务器工作空间');
    if (demo) this.demoFallback = clone(demo);
    if (!this.localRepository) {
      const next = repository ?? await createLocalProjectRepository({ workspaceId: this.workspace.workspaceId });
      if (next.workspaceId !== this.workspace.workspaceId) throw new Error('本地工程存储不属于当前服务器工作空间');
      this.localRepository = next;
    }
    return this.listLocalProjects();
  }
  requireLocalRepository() {
    this.assertWorkspaceCurrent();
    if (!this.localRepository) throw new Error('本地工程存储尚未初始化');
    return this.localRepository;
  }
  async listLocalProjects() {
    return this.requireLocalRepository().list({preferredId:this.activeLocalProjectId});
  }
  localRecoveryKey(id, workspaceId = this.localWriteStates.get(id)?.storageWorkspaceId) {
    const key = `linkweave:local-draft:v1:${id}`;
    return workspaceId ? scopedStorageKey(key, { workspaceId }) : this.storageKey(key);
  }
  localRecoveryPrefix({ id, storageWorkspaceId }) {
    return scopedStorageKey(`linkweave:local-draft:v2:${id}:`, { workspaceId: storageWorkspaceId });
  }
  readLocalRecoveries(state) {
    return readLocalRecoveries(state.id, this.localRecoveryPrefix(state), this.localRecoveryKey(state.id, state.storageWorkspaceId));
  }
  hasLocalRecoveries() {
    const state = !this.room && this.localWriteStates.get(this.activeLocalProjectId);
    return !!state && hasLocalRecoveries(this.localRecoveryPrefix(state), this.localRecoveryKey(state.id, state.storageWorkspaceId));
  }
  listLocalRecoveries() {
    const state = !this.room && this.localWriteStates.get(this.activeLocalProjectId);
    if (!state) return [];
    return this.readLocalRecoveries(state).map(({ key, data }) => ({
      id: key, name: data.project.name, revision: data.project.revision, updatedAt: data.updatedAt,
      selected: key === state.recovery?.key || key === state.selectedRecovery?.key,
    }));
  }
  restoreLocalRecovery(state, recovery) {
    const draft = applyOperations(recovery.data.project, []);
    const persistedProject = applyOperations(recovery.data.baseProject, []);
    Object.assign(state, { draft, persistedProject, version: recovery.data.baseVersion, recovery: null,
      folderHash:state.directoryOnly ? recovery.data.baseFolderHash ?? 'unknown' : undefined,
      selectedRecovery: { ...recovery, sequence: state.sequence },
      error: Object.assign(new Error('已恢复此工程尚未保存的草稿，请重新应用修改或导出备份。'), { code: 'LOCAL_UNSAVED' }) });
  }
  selectLocalRecovery(recoveryId) {
    this.assertWorkspaceCurrent();
    const state = !this.room && this.localWriteStates.get(this.activeLocalProjectId);
    if (!state) throw new Error('请先打开本地工程。');
    if (state.pendingCount || state.historyWrite) throw new Error('请等待工程保存后再打开草稿。');
    const recovery = this.readLocalRecoveries(state).find(candidate => candidate.key === recoveryId);
    if (!recovery) throw new Error('找不到此工程草稿，请重新打开草稿列表。');
    const current = state.recovery || state.selectedRecovery;
    if (current?.sequence === state.sequence && recovery.key === current.key && recovery.raw === current.raw) return this.project;
    if (state.error && (current?.sequence !== state.sequence || !localRecoveryExists(current))) {
      throw new Error('当前草稿只保留在此页面，请导出备份后再打开其他草稿。');
    }
    this.restoreLocalRecovery(state, recovery);
    this.localRecordVersion = state.version;
    this.project = clone(state.draft); this.authoritative = clone(state.persistedProject);
    this.localProject = this.project; this.localStatus = 'local-unsaved';
    this.setStatus(this.localStatus); this.emit('local-recovery');
    this.notify(state.error.message, 'error');
    return this.project;
  }
  async exportLocalRecovery(recoveryId) {
    const repository = this.requireLocalRepository();
    const state = !this.room && this.localWriteStates.get(this.activeLocalProjectId);
    const recovery = state && this.readLocalRecoveries(state).find(candidate => candidate.key === recoveryId);
    if (!recovery) throw new Error('找不到此工程草稿，请重新打开草稿列表。');
    const project = applyOperations(recovery.data.project, []);
    const bundle = await repository.exportBundle(state.id);
    return { ...bundle, project, includesDraft: true };
  }
  async flushLocalWrites() {
    this.assertWorkspaceCurrent();
    if (!this.localRepository || this.room || !this.activeLocalProjectId) return;
    const state = this.localWriteStates.get(this.activeLocalProjectId);
    if (!state) return;
    let waited;
    do { waited = state.tail; await waited.catch(() => {}); } while (state.tail !== waited);
    if (state.error) throw state.error;
  }
  async prepareLocalSwitch() {
    await this.flushLocalWrites();
    if (this.room && this.pending.length) throw new Error('原服务器工程仍有待同步修改，请等待保存或导出恢复内容后再切换。');
  }
  async createLocalProject(options) {
    const repository = this.requireLocalRepository();
    await this.prepareLocalSwitch();
    const record = await (options.browserOnly ? repository.create : repository.createDirectory ?? repository.create)(options);
    await this.openLocalProject(record.id, { resumeFolder: false });
    return record;
  }
  async openLocalProject(id, { origin = 'snapshot', resumeFolder = true, allowPrompt = false, choice, beforeApply } = {}) {
    const repository = this.requireLocalRepository();
    await this.prepareLocalSwitch();
    let record = await repository.read(id,{allowPrompt,choice,beforeApply});
    if (!record) throw Object.assign(new Error('找不到此本地工程，它可能已经被删除。'), { code: 'LOCAL_NOT_FOUND' });
    if (record.pendingFolderWrite && resumeFolder &&
        !this.readLocalRecoveries({id,storageWorkspaceId:record.storageWorkspaceId || this.workspace.workspaceId}).length) {
      // Resume a previously interrupted write only after the repository has
      // matched its base. flushFolder checks the manifest again before publish.
      try { await repository.flushFolder(id,{allowPrompt}); }
      catch (error) {
        if (error.code !== 'LOCAL_FOLDER_CONFLICT') throw Object.assign(error,{browserRevision:record.project.revision});
      }
      record = await repository.read(id,{allowPrompt});
      if (!record || record.pendingFolderWrite) throw new Error('文件夹保存未完成，请检查文件夹后重试。');
    }
    beforeApply?.();
    let state = this.localWriteStates.get(id);
    const continuingFolderWrite = !record.directoryOnly && state?.folderStatus === 'saving' && state.version === record.version && !state.pendingCount;
    if (!state?.error && !continuingFolderWrite) {
      state = { id, storageWorkspaceId: record.storageWorkspaceId || this.workspace.workspaceId, version: record.version, persistedProject: clone(record.project), draft: clone(record.project), tail: Promise.resolve(),
        sequence: 0, pendingCount: 0, error: null,
        directoryOnly:record.directoryOnly === true, pendingImages:record.pendingImages ?? 0,
        folderHash:record.folderHash,
        folderStatus: record.folderBound ? (record.folderSavedVersion === record.version ? 'saved' : 'unsaved') : 'unbound', folderSequence: 0 };
      const recoveries = this.readLocalRecoveries(state);
      // A recovery may be based on an older disk generation, including one
      // with the same record version. Make it available without applying it.
      if (!record.directoryOnly && recoveries.length === 1) {
        try { this.restoreLocalRecovery(state, recoveries[0]); }
        catch { /* An invalid recovery record is kept intact and never replaces the project. */ }
      }
      this.localWriteStates.set(id, state);
    }
    this.disconnect();
    this.room = null; this.pending = []; this.persistedPendingIds.clear(); this.blocked = false; this.ready = true;
    this.activeLocalProjectId = id; this.localRecordVersion = state.version; this.localKind = record.kind;
    this.project = clone(state.draft); this.authoritative = clone(state.persistedProject);
    this.localProject = this.project; this.localStatus = state.error ? 'local-unsaved' : 'local';
    this.peers = []; this.emitPeers();
    this.localFolderStatus = state.folderStatus;
    write(globalThis.sessionStorage, this.storageKey('linkweave:local-project-id'), id);
    this.setStatus(this.localStatus); this.emit(origin);
    this.updateLocalNotificationTimer();
    if (state.error) this.notify(state.error.message, 'error');
    else if (record.directoryOnly && this.hasLocalRecoveries()) this.notify('已打开文件夹版本，未保存的修改可在“查看工程草稿”中找回。','warning');
    else if (resumeFolder && record.folderNeedsSync && !continuingFolderWrite) this.syncLocalFolder(state, record, { allowPrompt: false });
    return this.project;
  }
  async localFolderChanged() {
    const state = !this.room && this.localWriteStates.get(this.activeLocalProjectId);
    if (!state?.directoryOnly || !this.localRepository?.folderChanged) return false;
    const hash = state.folderHash;
    return await this.localRepository.folderChanged(state.id,hash) && !this.room && this.activeLocalProjectId === state.id &&
      this.localWriteStates.get(state.id) === state && state.folderHash === hash;
  }
  clearLocalProject(origin = 'snapshot') {
    this.disconnect(); this.room = null; this.project = null; this.authoritative = null; this.localProject = null;
    this.activeLocalProjectId = null; this.localRecordVersion = null; this.pending = []; this.persistedPendingIds.clear();
    this.blocked = false; this.ready = true; this.peers = []; this.emitPeers(); this.localFolderStatus = 'unbound';
    try { globalThis.sessionStorage?.removeItem(this.storageKey('linkweave:local-project-id')); } catch {}
    this.setStatus('empty'); this.emit(origin);
  }
  async openDemo({ reset = false } = {}) {
    const repository = this.requireLocalRepository();
    await this.prepareLocalSwitch();
    if (this.workspace.demoOnServer) {
      const storageKey = this.storageKey('linkweave:server-demo:v1');
      let key = read(globalThis.localStorage,storageKey,'');
      if (reset || !/^[a-f0-9]{64}$/.test(key || '')) {
        key = Array.from(crypto.getRandomValues(new Uint8Array(32)),byte=>byte.toString(16).padStart(2,'0')).join('');
        if (!write(globalThis.localStorage,storageKey,key)) throw new Error('当前浏览器无法记住所用示例工程，请允许保存站点设置。');
      }
      try {
        const result = await this.request('/api/workspace/demo',{key,nickname:this.ordinaryNickname});
        this.demoRemoved=false;
        this.enter(result);
        return this.project;
      } catch(error) {
        if(error.code!=='DEMO_DELETED')throw error;
        this.demoRemoved=true;
        this.clearLocalProject();
        return null;
      }
    }
    const record = await repository.ensureDemo(this.demoFallback || emptyLocalProject(), { reset });
    if (!record) { this.clearLocalProject(); return null; }
    return this.openLocalProject(record.id);
  }
  async deleteLocalProject(id, options = {}) {
    const repository = this.requireLocalRepository();
    const ids = [id,...(options.linkedBindings ?? []).map(entry=>entry.id)];
    if (ids.includes(this.activeLocalProjectId)) await this.flushLocalWrites();
    for (const target of ids) {
      const pending = this.localWriteStates.get(target);
      if (pending) { await pending.tail.catch(() => {}); if (pending.error) throw pending.error; }
    }
    const state = this.localWriteStates.get(id);
    const draftKey = options.recordOnly ? null : this.localRecoveryKey(id, state?.storageWorkspaceId ?? (await repository.read(id))?.storageWorkspaceId);
    const result = await repository.remove(id, options);
    for (const target of ids) this.localWriteStates.delete(target);
    try { if (draftKey) globalThis.localStorage?.removeItem(draftKey); } catch {}
    if (ids.includes(this.activeLocalProjectId)) this.clearLocalProject();
    return result;
  }
  async exportLocalProject(id = this.activeLocalProjectId, { includeDraft = false } = {}) {
    const repository = this.requireLocalRepository();
    if (!id) throw new Error('请先打开本地工程');
    if (id === this.activeLocalProjectId && !includeDraft) await this.flushLocalWrites();
    const bundle = await repository.exportBundle(id);
    if (includeDraft && id === this.activeLocalProjectId && this.project) return { ...bundle, project: clone(this.project), includesDraft: true };
    return bundle;
  }
  setLocalFolderStatus(state, status, error) {
    state.folderStatus = status; state.folderError = error || null;
    if (this.activeLocalProjectId !== state.id || this.localWriteStates.get(state.id) !== state || this.room || this.workspaceChangeError) return;
    this.localFolderStatus = status;
    this.callbacks.onLocalFolderStatus?.(status, { id: state.id, message: error?.message });
    this.setStatus(this.status);
  }
  syncLocalFolder(state, record, options) {
    if (!record.folderBound) { this.setLocalFolderStatus(state, 'unbound'); return; }
    if (record.directoryOnly) { state.pendingImages=record.pendingImages ?? 0; this.setLocalFolderStatus(state, 'saved'); return; }
    const sequence = ++state.folderSequence;
    this.setLocalFolderStatus(state, 'saving');
    const work = this.localRepository.flushFolder(state.id, options).then(result => {
      if (sequence === state.folderSequence) {
        state.pendingImages=result.pendingImages ?? 0;
        this.setLocalFolderStatus(state, result.version === state.version ? 'saved' : 'unsaved');
      }
      return result;
    }).catch(error => {
      if (sequence === state.folderSequence) {
        this.setLocalFolderStatus(state, 'unsaved', error);
        if (this.activeLocalProjectId === state.id && this.localWriteStates.get(state.id) === state) this.notify(`工程已保存到此浏览器，文件夹同步未完成：${error.message}`, 'error');
      }
      throw error;
    });
    work.catch(() => {}); state.folderTail = work;
  }
  get pendingFolderImages() {
    return this.room ? 0 : this.localWriteStates.get(this.activeLocalProjectId)?.pendingImages ?? 0;
  }
  async retryFolderImages() {
    const id = this.activeLocalProjectId, state = this.localWriteStates.get(id);
    this.assertWorkspaceCurrent();
    if (this.room || !this.writable || !state?.directoryOnly) throw new Error('请重新打开可写的本地工程文件夹。');
    if (state.error || state.pendingCount) throw new Error('请先完成当前保存。');
    if (!state.pendingImages) return;
    const record = await this.commitLocal(clone(this.project), [], {retryImages:true});
    if (this.room || this.activeLocalProjectId !== id || this.localWriteStates.get(id) !== state) return;
    if (record?.pendingImages) this.notify(`仍有 ${record.pendingImages} 张图片未写入文件夹。请检查来源、跨域读取和下载权限，或上传原图替换链接。`, 'warning');
    else if (record) this.notify('图片已写入工程文件夹。');
  }
  async putLocalAsset(value, { beforeWrite, idempotent } = {}) {
    const repository = this.requireLocalRepository();
    const id = this.activeLocalProjectId;
    if (this.room || !id || !this.writable) throw new Error('请先打开可编辑的本地工程');
    await this.flushLocalWrites();
    if (this.room || this.activeLocalProjectId !== id || this.requireLocalRepository() !== repository) throw new Error('本地工程已改变，请重新选择图片');
    if (!this.writable) throw new Error('当前没有上传图片的编辑权限');
    beforeWrite?.();
    const state = this.localWriteStates.get(id);
    const asset = await repository.putAsset(id, value, { idempotent, expectedVersion:state.version, expectedFolderHash:state.folderHash });
    const record = await repository.read(id);
    if (!record) throw Object.assign(new Error('媒体上传期间工程已删除'), { code: 'LOCAL_NOT_FOUND' });
    // A media-only update can advance the record version without changing the
    // document. Never adopt another tab's changed content as our own base.
    if (JSON.stringify(record.project) === JSON.stringify(state.persistedProject)) {
      state.version = record.version;
      state.folderHash = record.folderHash;
      if (this.activeLocalProjectId === id && !this.room && this.localRepository === repository
        && this.localWriteStates.get(id) === state) this.localRecordVersion = record.version;
    }
    if (this.localRepository === repository) this.syncLocalFolder(state, record);
    return asset;
  }
  async putLocalAssets(values, {beforeWrite, signal, deferFolderSync = false} = {}) {
    const repository = this.requireLocalRepository(), id = this.activeLocalProjectId;
    const state = this.localWriteStates.get(id);
    const check = () => {
      signal?.throwIfAborted();
      this.assertWorkspaceCurrent();
      if (this.room || !id || !state || !this.writable || this.activeLocalProjectId !== id ||
          this.localRepository !== repository || this.localWriteStates.get(id) !== state)
        throw new Error('本地工程或编辑权限已改变，请重新选择媒体。');
      if (state.error) throw state.error;
      beforeWrite?.();
    };
    check();
    // Serialise media batches with edits so concurrent saves see the new version.
    const work = state.tail.catch(() => {}).then(async () => {
      check();
      const result = await repository.putAssets(id, values, {expectedVersion:state.version,expectedFolderHash:state.folderHash,signal,beforeWrite:check});
      state.version = result.version;
      state.folderHash = result.folderHash;
      if (this.activeLocalProjectId === id && this.localWriteStates.get(id) === state && this.localRepository === repository && !this.room)
        this.localRecordVersion = result.version;
      if (result.folderBound) {
        if (deferFolderSync && !result.directoryOnly) this.setLocalFolderStatus(state, 'unsaved');
        else this.syncLocalFolder(state, result);
      }
      check();
      return result.assets;
    });
    work.catch(() => {});
    state.tail = work;
    return work;
  }
  async removeLocalMedia(ids) {
    const repository=this.requireLocalRepository(),id=this.activeLocalProjectId;
    await this.flushLocalWrites();
    if(this.room||!id||this.activeLocalProjectId!==id||this.localRepository!==repository||!this.writable)throw new Error('工程或编辑权限已改变。');
    const state=this.localWriteStates.get(id);
    if(state.pendingCount||state.error)throw new Error('请等待页面保存后再清理媒体。');
    const work=state.tail.then(async ()=>{
      const {record,removed,kept}=await repository.removeMedia(id,ids,{expectedVersion:state.version,expectedFolderHash:state.folderHash});
      state.version=record.version;
      state.folderHash=record.folderHash;
      if(this.activeLocalProjectId===id&&this.localRepository===repository)this.localRecordVersion=record.version;
      if(removed.length&&this.localRepository===repository)this.syncLocalFolder(state,record);
      return {removed,kept};
    });
    work.catch(()=>{});state.tail=work;
    return work;
  }
  commitLocal(next, ops, context) {
    const id = this.activeLocalProjectId, state = this.localWriteStates.get(id);
    if (!id || !state) throw new Error('请先打开本地工程');
    const historyWrite = ops[0]?.kind === 'history:apply' || context?.retryImages === true;
    if (state.historyWrite || historyWrite && (state.pendingCount || state.error)) throw new Error('请等待当前修改保存后继续编辑。');
    if (this.project.revision === Number.MAX_SAFE_INTEGER) throw new Error('工程版本已达上限，请导出后创建副本');
    state.historyWrite = historyWrite;
    next.revision = this.project.revision + 1; next.updatedAt = new Date().toISOString();
    const sequence = ++state.sequence, snapshot = clone(next), item = { opId: uid(), ops: clone(ops), context: clone(context) };
    state.pendingCount++;
    if (!historyWrite) {
      state.draft = next;
      this.project = next; this.localProject = next;
    }
    this.localStatus = 'local-saving'; this.setStatus('local-saving');
    if (!historyWrite) this.emit('local');
    const work = state.tail.catch(() => {}).then(async () => {
      let saved, error;
      try {
        const assetOptions = item.context?.importedMissingAssetIds?.length
          ? { importedMissingAssetIds: item.context.importedMissingAssetIds, importedImageSources:item.context.importedImageSources } : {};
        if (item.context?.retryImages) assetOptions.retryImages = true;
        try { saved = await this.localRepository.save(id,snapshot,{expectedVersion:state.version,expectedFolderHash:state.folderHash,...assetOptions}); }
        catch (firstError) {
          if (firstError.code !== 'LOCAL_CONFLICT') throw firstError;
          const fresh = await this.localRepository.read(id);
          if (!fresh || JSON.stringify(fresh.project) !== JSON.stringify(state.persistedProject)) throw firstError;
          // Another tab may have uploaded media only. Preserve it and use its
          // current version; content conflicts remain explicit and unsaved.
          saved = await this.localRepository.save(id,snapshot,{expectedVersion:fresh.version,expectedFolderHash:fresh.folderHash,...assetOptions});
        }
      } catch (cause) { error = cause; }
      state.pendingCount--;
      state.historyWrite = false;
      const active = this.activeLocalProjectId === id && !this.room && !this.workspaceChangeError;
      if (error && historyWrite) {
        if (active) { this.localStatus = 'local'; this.setStatus('local'); }
        this.callbacks.onOutcome?.({ ...item, status: 'rejected', project: clone(state.draft), message: error.message, code: error.code });
        if (item.context?.retryImages) throw error;
        return;
      }
      if (error) {
        state.error = error;
        const generation = ++this.localRecoveryGeneration;
        const recovery = saveLocalRecovery(`${this.localRecoveryPrefix(state)}${this.localRecoveryWriter}:${generation}`, {
          project: state.draft, baseProject: state.persistedProject, baseVersion: state.version, baseFolderHash:state.folderHash, updatedAt: new Date().toISOString(),
        });
        if (recovery) {
          removeLocalRecovery(state.recovery);
          state.recovery = { ...recovery, sequence: state.sequence };
        }
        if (active) {
          this.localStatus = 'local-unsaved'; this.setStatus('local-unsaved');
          this.notify(`${error.message}${recovery ? ' 当前草稿已另存为恢复记录。' : ' 当前草稿仅保留在此页面，请立即导出备份。'}`, 'error');
        }
        this.callbacks.onOutcome?.({ ...item, status: 'rejected', project: clone(state.draft), message: error.message, code: error.code });
        throw error;
      }
      state.version = saved.version; state.persistedProject = clone(saved.project); state.error = null;
      state.folderHash = saved.folderHash;
      if (sequence === state.sequence) state.draft = clone(saved.project);
      if (state.recovery?.sequence <= sequence) {
        removeLocalRecovery(state.recovery);
        state.recovery = null;
      }
      removeLocalRecovery(state.selectedRecovery);
      state.selectedRecovery = null;
      if (active) {
        this.authoritative = clone(saved.project); this.localRecordVersion = saved.version;
        if (sequence === state.sequence) this.project = clone(saved.project);
        this.localProject = this.project; this.localStatus = state.pendingCount ? 'local-saving' : 'local';
        this.setStatus(this.localStatus);
      }
      if (saved.directoryOnly) this.setLocalFolderStatus(state,'saved');
      this.callbacks.onOutcome?.({ ...item, status: 'ack', project: clone(saved.project), ...(saved.directoryOnly && {savedTo:'folder'}) });
      if (active) {
        this.emit('ack');
        this.updateLocalNotificationTimer();
        this.refreshSmartNotificationListeners();
      }
      this.syncLocalFolder(state, saved);
      return saved;
    });
    // Existing UI event handlers may intentionally ignore the returned Promise;
    // outcomes/status still carry failures without an unhandled rejection.
    work.catch(() => {}); state.tail = work;
    return work;
  }
  async resumeLocal() {
    if (this.workspaceChangeError) { this.notify(this.workspaceChangeError.message, 'error'); return false; }
    if (!this.activeLocalProjectId) return false;
    try { await this.flushLocalWrites(); await this.openLocalProject(this.activeLocalProjectId); return true; }
    catch (error) { this.notify(error.message, 'error'); this.emit('resume'); return false; }
  }
  loadLocal(fallback = emptyLocalProject(), origin = 'init') {
    if (this.localRepository) return this.createLocalProject({ name: fallback.name, project: fallback });
    return this.loadBrowserProject('local', fallback, origin);
  }
  loadDemo(fallback = this.demoFallback || emptyLocalProject(), origin = 'init') {
    this.assertWorkspaceCurrent();
    this.demoFallback = clone(fallback);
    if (this.localRepository) return this.openDemo();
    return this.loadBrowserProject('demo', fallback, origin);
  }
  loadPreferred(fallback, origin = 'init') {
    this.assertWorkspaceCurrent();
    if (this.localRepository) {
      if (fallback) this.demoFallback = clone(fallback);
      return this.activeLocalProjectId ? this.openLocalProject(this.activeLocalProjectId, { origin }) : this.openDemo();
    }
    if (!this.workspace) return this.loadLocal(fallback, origin);
    if (fallback) this.demoFallback = clone(fallback);
    const kind = read(globalThis.sessionStorage, this.storageKey('linkweave:local-kind'), null);
    return kind === 'local' ? this.loadLocal(emptyLocalProject(), origin) : this.loadDemo(fallback, origin);
  }
  loadInitial(fallback, origin = 'init') { return this.loadPreferred(fallback, origin); }
  loadBrowserProject(kind, fallback, origin) {
    this.assertWorkspaceCurrent();
    // Resolve the scope before touching any browser data or current state.
    const key = this.storageKey(kind === 'demo' ? 'linkweave:demo:v1' : 'linkweave:local:v1');
    this.disconnect();
    this.room = null; this.pending = []; this.blocked = false; this.ready = true;
    this.persistedPendingIds.clear(); this.localKind = kind;
    const memory = this.localStates.get(kind);
    const stored = read(globalThis.localStorage, key, null);
    let persisted = !!stored;
    if (memory?.status === 'local-unsaved') {
      this.project = clone(memory.project); persisted = false;
    } else {
      try { this.project = applyOperations(stored || fallback, []); }
      catch { this.project = applyOperations(fallback, []); persisted = false; }
      if (kind === 'demo') {
        if (!stored || !persisted) this.project.name = '示例工程';
        if (this.project.id !== 'demo') { this.project.id = 'demo'; persisted = false; }
      } else {
        if (this.workspace && this.project.id !== 'local') { this.project.id = 'local'; persisted = false; }
        const migrated = migrateLocalProjectName(this.project);
        if (migrated !== this.project) { this.project = migrated; persisted = false; }
      }
      if (!persisted) persisted = write(globalThis.localStorage, key, this.project);
    }
    this.authoritative = clone(this.project);
    this.peers = []; this.emitPeers();
    this.setStatus(persisted ? 'local' : 'local-unsaved');
    this.localProject = this.project; this.localStatus = this.status;
    this.localStates.set(kind, { project: this.project, status: this.status });
    if (this.workspace) write(globalThis.sessionStorage, this.storageKey('linkweave:local-kind'), kind);
    if (!persisted) this.notify('本机项目尚未保存，浏览器存储不可用或空间不足，请导出项目备份。', 'error');
    this.emit(origin);
    return this.project;
  }
  /** Only an explicit recovery action may inspect data with unknown directory provenance. */
  legacyLocalProject() {
    const legacy = read(globalThis.localStorage, 'linkweave:local:v1', null);
    if (!legacy) return null;
    try { return applyOperations(legacy, []); } catch { return null; }
  }
  recoverLegacyLocal() {
    this.assertWorkspaceCurrent();
    if (!this.workspace) throw new Error('请先初始化当前工作空间');
    const key = this.storageKey('linkweave:local:v1');
    let existing;
    try { existing = globalThis.localStorage.getItem(key); }
    catch { throw new Error('浏览器存储不可用，请先导出旧本机项目备份'); }
    if (existing !== null || this.localStates.has('local')) throw new Error('当前目录已有本机项目，请导出旧项目后使用导入副本，避免覆盖');
    const legacy = this.legacyLocalProject();
    if (!legacy) throw new Error('未找到可恢复的旧本机项目');
    legacy.id = 'local';
    if (!write(globalThis.localStorage, key, legacy)) throw new Error('旧本机项目未能保存，请导出备份后重试');
    return this.loadLocal(legacy);
  }
  currentSavedRoom(fallback = null) {
    const room = savedRoom(this.storageKey('linkweave:session'), fallback);
    if (room?.authProvider === 'wps') {
      try { room.wpsIdentity = normalizeWpsIdentity(room.wpsIdentity); }
      catch { return null; }
    }
    return room && (!this.workspace || room.access?.discoverable===false || this.workspace.projects.some(project => project.id === room.projectId)) ? room : null;
  }
  async request(path,body,{method='POST',token,signal,expectedWps,timeout=15000}={}) {
    this.assertWorkspaceCurrent();
    const timeoutSignal=AbortSignal.timeout(timeout);
    const res = await fetch(path,{method,headers:{'Content-Type':'application/json','X-WenShu-Project-Encoding':'compact','X-WenShu-Resume':'1',...(expectedWps?{'X-WPS-Expected-Principal':encodeURIComponent(wpsPrincipal(expectedWps))}:{}),...(token?{Authorization:`Bearer ${token}`}:{})},body:body===undefined?undefined:JSON.stringify(body),signal:signal?AbortSignal.any([signal,timeoutSignal]):timeoutSignal});
    const result = await res.json().catch(()=>({error:'服务返回了无效响应'}));
    if (!res.ok) throw Object.assign(new Error(typeof result.error==='string'?result.error:result.message || '请求失败，请检查服务是否启动'), { code: result.code, status: res.status, revision: result.revision });
    if (result.project && res.headers?.get('x-wenshu-project-encoding') === 'compact') result.project = validateProject(result.project);
    return result;
  }
  async create({name,password,nickname,documents,pages,home,resources,readerPassword,accessMode,discoverable},{expectedWps}={}) {
    if (this.localRepository) await this.flushLocalWrites();
    if(accessMode!=='wps') nickname ??= this.preferredNickname || undefined;
    const result = await this.request('/api/projects',{name,password,nickname,documents,pages,home,resources,readerPassword,accessMode,...(discoverable!==undefined?{discoverable}:{})},{expectedWps});
    if (this.workspace) {
      try { await this.refreshWorkspace(); }
      catch (error) {
        if (error.code === 'WORKSPACE_CHANGED') throw error;
        this.notify('项目已连接，目录刷新失败，可稍后重试刷新。', 'error');
      }
    }
    this.enter(result);
    return result;
  }
  async join({projectId,password,nickname,role},{assertCurrent=()=>{},expectedWps}={}) {
    const source = { projectId:this.project?.id, localId:this.activeLocalProjectId, room:this.room,
      token:this.room?.token, clientId:this.room?.clientId, workspaceId:this.workspace?.workspaceId };
    const checkCurrent = () => {
      assertCurrent();
      if (this.project?.id !== source.projectId || this.activeLocalProjectId !== source.localId || this.room !== source.room ||
          this.room?.token !== source.token || this.room?.clientId !== source.clientId || this.workspace?.workspaceId !== source.workspaceId)
        throw Object.assign(new Error('当前工程或会话已改变，加入结果不会替换当前工程；请重新打开加入表单。'),{code:'STALE_PROJECT'});
      this.assertWorkspaceCurrent();
    };
    checkCurrent();
    if (this.localRepository) await this.flushLocalWrites();
    checkCurrent();
    const result = await this.request(`/api/projects/${encodeURIComponent(projectId.trim().toUpperCase())}/join`,{password,nickname,role},{expectedWps});
    checkCurrent();
    if (this.workspace) {
      try { await this.refreshWorkspace(); }
      catch (error) {
        checkCurrent();
        if (error.code === 'WORKSPACE_CHANGED') throw error;
        this.notify('项目已连接，目录刷新失败，可稍后重试刷新。', 'error');
      }
    }
    checkCurrent();
    this.enter(result);
    return result;
  }
  async getAccess(projectId=this.room?.projectId) {
    this.assertWorkspaceCurrent();
    return readProjectAccess(projectId,{token:this.room?.projectId===String(projectId||'').trim().toUpperCase()?this.room.token:undefined});
  }
  async updateAccess(fields,{expectedWps}={}) {
    this.assertWorkspaceCurrent();
    if (!this.room || this.role !== 'editor' || !this.ready || this.blocked) throw new Error('请以编辑身份连接工程后修改访问设置。');
    if (this.room.access?.mode==='wps') throw new Error('此工程已绑定 WPS，请联系服务器管理员在服务端管理页面设置访问权限。');
    if (this.pending.length || this.inflight) throw new Error('工程仍有待同步修改，请等待保存完成后修改访问设置。');
    if (this.accessUpdating) throw new Error('访问设置正在保存，请等待完成。');
    const room = this.room, workspaceId = this.workspace?.workspaceId;
    this.accessUpdating = true;
    this.emit('access-updating');
    try {
      const result = await this.request(`/api/projects/${encodeURIComponent(room.projectId)}/access`,
        {...fields,expectedRevision:this.authoritative.revision},{method:'PUT',token:room.token,expectedWps:expectedWps||room.wpsIdentity});
      this.assertWorkspaceCurrent();
      if (this.room !== room || this.workspace?.workspaceId !== workspaceId)
        throw Object.assign(new Error('当前工程或会话已改变，访问设置的结果不会替换当前工程；请重新打开原工程核对。'),{code:'STALE_PROJECT'});
      this.accessUpdating = false;
      this.enter(result);
      return result;
    } finally {
      if (this.accessUpdating) { this.accessUpdating = false; this.emit('access-updated'); }
    }
  }
  enter(result) {
    this.assertWorkspaceCurrent();
    this.disconnect();
    this.activeLocalProjectId = null; this.localRecordVersion = null; this.localFolderStatus = 'unbound';
    if (/^demo_[a-f0-9]{32}$/.test(result.project.id)) this.localKind='demo';
    this.presence=null;
    this.room = {projectId:result.project.id,token:result.token,clientId:result.clientId,nickname:result.nickname,role:result.role||'editor',access:normalizeProjectAccess(result.access),...(result.authProvider==='wps'?{authProvider:'wps',wpsIdentity:normalizeWpsIdentity(result.wpsIdentity)}: {})};
    if (result.resumeTicket) this.room.resumeTicket=result.resumeTicket;
    this.authoritative = clone(result.project); this.project = clone(result.project);
    this.pending = []; this.blocked = false; this.retry = 0;this.ready=true;
    this.persistedPendingIds.clear();
    write(globalThis.sessionStorage,this.storageKey('linkweave:session'),this.room);
    this.remember(result.project);
    this.emit('enter'); this.openSocket();
  }
  remember(project) {
    if (/^demo_[a-f0-9]{32}$/.test(project.id)) return;
    if (this.workspace) {
      const projects = this.workspace.projects.filter(item => item.id !== project.id);
      projects.push({ id: project.id, name: project.name, updatedAt: project.updatedAt, access:normalizeProjectAccess(this.room?.projectId===project.id?this.room.access:this.workspace.projects.find(item=>item.id===project.id)?.access) });
      this.workspace = { ...this.workspace, projects: projects.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id)) };
      this.callbacks.onWorkspace?.(this.workspace);
      return;
    }
    const recent = read(globalThis.localStorage, this.storageKey('linkweave:recent'), []).filter(item => item.id !== project.id);
    write(globalThis.localStorage, this.storageKey('linkweave:recent'), [{ id: project.id, name: project.name }, ...recent].slice(0, 12));
  }
  restore() {
    if (this.workspaceChangeError) return false;
    const room = this.currentSavedRoom();
    if (!room) return false;
    this.activeLocalProjectId = null; this.localRecordVersion = null; this.localFolderStatus = 'unbound';
    this.room = {...room,access:normalizeProjectAccess(room.access)};
    this.ready=false;
    this.pending = read(localStorage,this.pendingKey,[]);
    this.persistedPendingIds = new Set(this.pending.map(item=>item.opId));
    this.openSocket(); return true;
  }
  /** Resume a document restored from the browser's back-forward cache. */
  resume() {
    if (this.localRepository && !this.room) return this.resumeLocal();
    if (this.workspaceChangeError) { this.notify(this.workspaceChangeError.message, 'error'); return false; }
    const latest=this.currentSavedRoom(this.room);
    const switched=['projectId','token','clientId'].some(key=>latest?.[key]!==this.room?.[key]);
    if(switched) {
      // Do not replace a newer durable A queue or copy A operations into B.
      // Only retry local queue changes that were never saved before leaving A.
      if(this.room&&this.reloadPending()&&!this.savePending()) {
        this.disconnect();this.ready=false;
        this.notify('原项目仍有未保存的操作，已保留恢复内容；请先导出备份再切换工作空间。','error');return false;
      }
      this.disconnect();this.room=latest;this.pending=[];this.persistedPendingIds.clear();
      this.blocked=false;this.retry=0;this.presence=null;this.peers=[];this.emitPeers();
      if(latest) {
        this.pending=read(localStorage,this.pendingKey,[]);
        this.persistedPendingIds=new Set(this.pending.map(item=>item.opId));
        this.ready=false;this.openSocket();return true;
      }
      if(this.localProject&&this.localStatus==='local-unsaved') {
        this.project=this.localProject;this.authoritative=clone(this.project);this.ready=true;
        this.setStatus('local-unsaved');this.emit('snapshot');return true;
      }
      if (this.workspace) this.loadPreferred(this.demoFallback || this.localStates.get('demo')?.project || emptyLocalProject(), 'snapshot');
      else this.loadLocal(this.localProject || emptyLocalProject(), 'snapshot');
      return true;
    }
    if(!this.room) {
      if(!this.project)return false;
      if(this.status==='local-unsaved') {
        this.notify('本机还有未保存的修改，已保留当前内容；请先导出项目备份。','error');
        this.emit('resume');return false;
      }
      if (this.workspace) this.loadPreferred(this.demoFallback || this.localStates.get('demo')?.project || emptyLocalProject(), 'snapshot');
      else this.loadLocal(this.project, 'snapshot');
      return true;
    }
    if(this.blocked)return false;
    if(this.socket && [WebSocket.CONNECTING,WebSocket.OPEN].includes(this.socket.readyState))return false;
    this.reloadPending();
    this.disconnect();this.ready=false;
    this.openSocket();return true;
  }
  reloadPending() {
    const stored=read(localStorage,this.pendingKey,null);
    if(Array.isArray(stored)) {
      // The other workspace can have acknowledged or queued operations with the
      // same client ID while this document was cached. Adopt that latest queue,
      // retaining only this document's changes that failed to reach storage.
      const merged=new Map(stored.map(item=>[item.opId,item]));
      const currentIds=new Set(this.pending.map(item=>item.opId));
      for(const id of this.persistedPendingIds)if(!currentIds.has(id))merged.delete(id);
      for(const item of this.pending)if(!this.persistedPendingIds.has(item.opId))merged.set(item.opId,item);
      this.pending=[...merged.values()];
      this.persistedPendingIds=new Set(stored.map(item=>item.opId));
      return this.pending.length!==stored.length||this.pending.some((item,index)=>item.opId!==stored[index].opId);
    }
    return this.pending.length>0;
  }
  get pendingKey() { return this.storageKey(`linkweave:pending:${this.room?.projectId}:${this.room?.clientId}`); }
  savePending() {
    if(!this.room)return;
    const persisted=write(localStorage,this.pendingKey,this.pending);
    if(persisted)this.persistedPendingIds=new Set(this.pending.map(item=>item.opId));
    else this.notify('浏览器存储已满，请导出项目备份后再继续。','error');
    const recoveries=read(globalThis.localStorage,this.storageKey('linkweave:recoveries'),{});
    if(this.pending.length && this.project?.id===this.room.projectId)recoveries[this.room.projectId]={project:this.project,clientId:this.room.clientId,pendingCount:this.pending.length,updatedAt:new Date().toISOString()};
    else if(!this.pending.length&&recoveries[this.room.projectId]?.clientId===this.room.clientId)delete recoveries[this.room.projectId];
    if(!write(globalThis.localStorage,this.storageKey('linkweave:recoveries'),recoveries)&&this.pending.length)this.notify('恢复备份未能写入浏览器存储，请立即导出项目。','error');
    return persisted;
  }
  // A pre-upgrade queue cannot be replayed by a new client. Keep its original
  // key for deduplication, with an index for exporting these edits separately.
  keepPriorEdits() {
    const {projectId,clientId}=this.room;
    const key=this.storageKey('linkweave:prior-edits:'+projectId);
    const index=read(localStorage,key,{});
    const backup=read(localStorage,this.storageKey('linkweave:recoveries'),{})[projectId];
    const updatedAt=backup?.clientId===clientId?backup.updatedAt:new Date().toISOString();
    index[clientId]={updatedAt};
    if (backup?.clientId===clientId) index[clientId].project=backup.project;
    // If quota is tight the operations themselves are already stored.
    if (!write(localStorage,key,index)) {
      delete index[clientId].project;
      if (!write(localStorage,key,index)) {
        this.notify('本机存储空间不足，未能登记原登录的待同步修改。请先导出恢复副本。','error');
        return;
      }
    }
    this.notify('原登录有未确认的修改，已保留在本机。可在工作空间导出核对。','warning');
  }
  priorEdits() {
    const id=this.room?.projectId;
    if (!id) return [];
    const index=read(globalThis.localStorage,this.storageKey('linkweave:prior-edits:'+id),{});
    return Object.entries(index).flatMap(([clientId,entry])=>{
      const pending=entry.pending ?? read(globalThis.localStorage,this.storageKey(`linkweave:pending:${id}:${clientId}`),[]);
      if (!Array.isArray(pending)||!pending.length) return [];
      return [{projectId:id,clientId:entry.clientId ?? clientId,updatedAt:entry.updatedAt,pending,
        ...(entry.project?.id===id?{project:entry.project}:{})}];
    });
  }
  expireSession(message,{offerLogin=false}={}) {
    if (this.project?.id===this.room?.projectId) this.savePending();
    // Before the first snapshot these entries came from the previous client's
    // durable queue. Keep it and its recovery copy separate from a new login.
    if (!this.project && this.pending.length) {
      this.keepPriorEdits();
      this.pending=[];
      this.persistedPendingIds.clear();
    }
    this.blocked=true;this.inflight=null;
    this.setStatus('expired');
    if (message) this.notify(message,'error');
    if (offerLogin && !this.project) this.callbacks.onRejoin?.(this.room);
  }
  scheduleReconnect() {
    this.setStatus('reconnecting');
    this.timer=setTimeout(()=>{this.retry++;this.openSocket();},Math.min(15000,(800+Math.random()*600)*2**this.retry));
  }
  async recoverSession() {
    const room=this.room;
    this.disconnect();
    const generation=this.generation;
    const current=()=>this.room===room&&generation===this.generation&&!this.blocked;
    this.setStatus('reconnecting');
    const {projectId,token,clientId,resumeTicket}=room;
    try {
      if (resumeTicket) {
        try {
          const result=await this.request(`/api/projects/${encodeURIComponent(projectId)}/resume`,
            {clientId,resumeTicket},{token});
          if (!current()) return;
          if (result.clientId!==clientId || result.role!==room.role || !result.token || !result.resumeTicket)
            throw new Error('无法确认原会话的身份，请重新加入。');
          // Keep the original client, pending queue and operation IDs. Only
          // the snapshot can tell which in-flight edits reached the server.
          Object.assign(room,{token:result.token,resumeTicket:result.resumeTicket,nickname:result.nickname,
            access:normalizeProjectAccess(result.access)});
          write(globalThis.sessionStorage,this.storageKey('linkweave:session'),room);
          this.openSocket({afterRecovery:true});
          return;
        } catch (error) {
          if (!current()) return;
          if (error.status!==401 && error.status!==404) throw error;
        }
      }
      // Pre-upgrade tabs have no proof. Check public policy without the stale
      // bearer. Only a server-authorized join may issue a new client identity.
      if (this.workspace) await this.refreshWorkspace();
      if (!current()) return;
      const access=await readProjectAccess(projectId,{signal:AbortSignal.timeout(15000)});
      if (!current()) return;
      const role=room.role==='editor'?'editor':'reader';
      if (passwordRequired(access,role) || access.mode==='wps') {
        this.expireSession(access.mode==='wps'?'请重新验证 WPS 身份。':'请重新验证项目密码。',{offerLogin:true});
        return;
      }
      const result=await this.request(`/api/projects/${encodeURIComponent(projectId)}/join`,
        {nickname:room.nickname||this.preferredNickname||'访客',role});
      if (!current()) return;
      if (result.project?.id!==projectId || result.role!==role) throw new Error('工程或身份已改变，请重新加入。');
      if (this.pending.length) {
        if (this.project && !this.savePending()) throw new Error('原登录仍有修改未保存，请先导出备份。');
        this.keepPriorEdits();
      }
      this.enter(result);
    } catch (error) {
      if (!current()) return;
      if (error.name==='TimeoutError'||error instanceof TypeError||error.status===429||error.status>=500) {
        this.scheduleReconnect();
        return;
      }
      this.expireSession(error.message,{offerLogin:error.status!==404});
    }
  }
  // Old services don't advertise the project schema. Only those connections
  // need a separate health request. Never trust a later reply from an old room.
  async checkLegacyServer(generation) {
    let version;
    try {
      const response=await fetch('/api/health',{cache:'no-store',signal:AbortSignal.timeout(4000)});
      if (response.ok) version=(await response.json()).version;
    } catch { /* Unconfirmed features remain unavailable. */ }
    if (generation!==this.generation || !this.room) return;
    this.serverSchema=serverCapabilities({version});
    this.flush();
  }
  openSocket({afterRecovery=false}={}) {
    if (!this.room || this.blocked) return;
    const generation = ++this.generation;
    if (this.workspaceRequested && !this.serverSchema) this.serverSchema={checking:true,features:[]};
    const ws = new WebSocket(`${location.protocol==='https:'?'wss:':'ws:'}//${location.host}/ws`);
    this.socket = ws; this.inflight = null;
    this.setStatus(this.retry ? 'reconnecting' : 'connecting');
    let authenticated=false;
    ws.onopen = () => {
      if (generation!==this.generation) return;
      const {projectId,token,clientId}=this.room;
      ws.send(JSON.stringify({type:'hello',projectId,token,clientId,requestResumeTicket:true,requestProjectCapabilities:true,
        projectEncoding:'compact',peerChanges:true,peerPatches:true,projectPatches:true,liveBatch:true,liveDelta:true,liveRemoval:true}));
    };
    ws.onmessage = event => {
      if (generation!==this.generation) return;
      let message;
      try {
        message = JSON.parse(event.data);
        if (message.type === 'snapshot' && (message.authProvider === 'wps' || this.room.authProvider === 'wps' || message.access?.mode === 'wps')) {
          let identity;
          try { if (message.authProvider === 'wps') identity = normalizeWpsIdentity(message.wpsIdentity); }
          catch { /* Reject an incomplete identity before replaying queued edits. */ }
          if (!identity || !this.room.wpsIdentity || wpsPrincipal(identity) !== wpsPrincipal(this.room.wpsIdentity)) {
            this.expireSession('WPS 登录身份已改变，请核对账号后重新加入。', {offerLogin:true});
            ws.close(4000, 'WPS identity changed');
            return;
          }
          this.room.wpsIdentity = identity;
        }
        if (message.projectEncoding === 'compact' || (message.type==='error' && message.project)) message.project = validateProject(message.project);
        if(message.changes){
          const next=applyProjectChanges(this.authoritative,message.changes);
          message.project=message.changes.live?next:validateProject(next);
        }
        if(message.type==='peer-patches')this.peers=applyPeerPatches(this.devicePeers,message.patches);
      } catch (error) {
        if(message?.type==='snapshot'){
          // Retrying the very same unrenderable baseline cannot recover it.
          this.blocked=true;this.ready=false;this.setStatus('snapshot-error');
          this.notify('无法载入服务器工程：'+error.message,'error');
          ws.close(4000,'Snapshot unavailable');
          return;
        }
        // Discard the incomplete baseline. Pending edits are replayed on a fresh snapshot.
        ws.close(4000,'Resync required');
        return;
      }
      if (message.type==='snapshot' || message.type==='update') {
        this.ready=true;
        if(message.type==='snapshot'){
          authenticated=true;
          if (message.projectCapabilities) this.serverSchema=serverCapabilities(message.projectCapabilities);
          else if (this.workspaceRequested) {
            this.serverSchema={checking:true,features:[]};
            void this.checkLegacyServer(generation);
          }
          if (message.resumeTicket) this.room.resumeTicket=message.resumeTicket;
          this.liveBatch=message.liveBatch===true;
          this.liveDelta=this.liveBatch&&message.liveDelta===true;
        }
        if(message.type==='snapshot' && typeof message.nickname==='string') this.room.nickname=message.nickname;
        if(message.role)this.room.role=message.role;
        if(message.access)this.room.access=normalizeProjectAccess(message.access);
        if(message.role||message.access)write(globalThis.sessionStorage,this.storageKey('linkweave:session'),this.room);
        const isRemote = message.type==='update' && message.clientId!==this.room.clientId;
        const done = [...(message.recentOpIds || [])];
        if (message.opId && message.clientId===this.room.clientId) done.push(message.opId);
        const hadPending=this.pending.length>0;
        const completed=this.pending.filter(item=>done.includes(item.opId));
        this.authoritative = message.project;
        // With no optimistic edits, the UI is a second independent baseline.
        // Apply the validated delta there too instead of deep-cloning all
        // documents, sheets and historical pen points on every keystroke.
        let next;
        if (!hadPending && message.changes?.live && this.project?.revision===message.changes.baseRevision) {
          try {
            next={project:applyProjectChanges(this.project,clone(message.changes)),pending:[],errors:[]};
          } catch { /* A stale UI projection can be rebuilt from the authority below. */ }
        }
        next??=reconcilePending(this.authoritative,this.pending,done,{actor:this.nickname});
        this.project = next.project; this.pending = next.pending;
        if (message.type==='snapshot' || done.includes(this.inflight)) this.inflight=null;
        this.retry = 0;
        this.remember(this.project);
        if(!isRemote||hadPending||this.persistedPendingIds?.size)this.savePending();
        if (message.peers) {this.peers=message.peers; this.emitPeers();}
        const reminderReceipt = message.type==='update' && !isRemote ? readContactReminderReceipt(message.contactReminder) : undefined;
        const recoveredReceipts = message.type==='snapshot' && message.clientId===this.room.clientId && Array.isArray(message.contactReminderReceipts)
          ? message.contactReminderReceipts : [];
        for (const item of completed) {
          let contactReminder;
          if (this.contactRemindersFor(item)?.length) {
            contactReminder = item.opId===message.opId ? reminderReceipt : readContactReminderReceipt(recoveredReceipts.find(receipt=>receipt?.opId===item.opId));
          }
          const skippedBoardRemovals=item.context?.sharedBoard&&item.opId===message.opId&&!isRemote&&message.skippedBoardRemovals;
          this.callbacks.onOutcome?.({...item,status:'ack',project:this.project,...(contactReminder?{contactReminder}:{}),
            ...(Array.isArray(skippedBoardRemovals)?{skippedBoardRemovals}:{})});
        }
        const noticeCount = message.smartNotificationRecipientCount;
        if (message.type==='update' && !isRemote && this.room.authProvider==='wps' && Number.isSafeInteger(noticeCount) && noticeCount>0
            && completed.some(item=>item.opId===message.opId)) {
          this.notify(`已向 ${noticeCount} 位项目成员发送络简通知`);
        }
        for (const error of next.errors) {this.notify(`未应用一项待同步修改：${error.message}`,'error');this.callbacks.onOutcome?.({...error,status:'rejected',project:this.project});}
        const live=message.changes?.live;
        const boardOnly=live?.boards.length&&live.pages.every(entry=>entry[3].length===0)&&
          !next.errors.length&&!this.pending.length&&completed.every(item=>item.context?.sharedBoard);
        this.emit(message.type==='snapshot'?'snapshot':isRemote?'remote':'ack',boardOnly);
        this.setStatus(this.pending.length?'saving':'synced'); this.flush();
        if (message.type==='snapshot') {
          this.lastPresencePacket=null;
          this.schedulePresence();
          this.refreshSmartNotificationListeners();
        }
      } else if (message.type==='smart-notifications-changed') {
        this.refreshSmartNotificationListeners();
      } else if (message.type==='peer-patches') {
        const cursorOnly=message.patches.every(([,fields,removed])=>!removed&&Object.keys(fields).every(key=>key==='cursor'));
        const grouped=this.devicePeers.length!==this.peers.length;
        const stableMembers=!grouped&&message.patches.every(([,fields,removed])=>
          !['avatarUrl','nickname','role','color','memberId'].some(key=>key in fields||removed?.includes(key)));
        this.emitPeers({cursorOnly:cursorOnly&&!grouped,stableMembers});
      } else if (message.type==='peer-changes' && Array.isArray(message.peers)) {
        const latest=new Map(message.peers.map(peer=>[peer.clientId,peer]));
        this.peers=this.devicePeers.map(peer=>latest.get(peer.clientId)??peer);
        this.emitPeers();
      } else if (message.type==='peers') {
        this.peers = message.peers || []; this.emitPeers();
      } else if (message.type==='deleted') {
        this.handleProjectDeleted(message);
      } else if (message.type==='error') {
        if (!authenticated && !afterRecovery && ['AUTH_REQUIRED','SESSION_EXPIRED'].includes(message.code)) {
          void this.recoverSession();
          return;
        }
        // Server load is transient. Keep the head in the durable queue,
        // allowing subsequent incoming operations to rebase it as usual.
        const front=this.pending[0];
        if(message.code==='RATE_LIMITED'&&message.opId&&message.opId===this.inflight&&front?.opId===message.opId&&
            collaborative(front)){
          this.inflight=null;
          this.flushTimer=setTimeout(()=>{this.flushTimer=null;this.flush();},650+Math.random()*400);
          return;
        }
        // A peer committed between send and persist. Retry only a server-
        // rejected conditional edit whose original operation was transformed.
        // Keep the same opId across retries, including after reconnect.
        if(message.opId && message.opId===this.inflight && message.code==='CONFLICT' && message.project){
          const authoritative=message.project.revision>=this.authoritative.revision?message.project:this.authoritative;
          const next=reconcilePending(authoritative,this.pending,[],{actor:this.nickname});
          const first=next.pending[0];
          if(!next.errors.length && first?.opId===message.opId && first.ops!==this.sentOperations &&
             collaborative(first)){
            this.authoritative=authoritative;this.project=next.project;this.pending=next.pending;this.inflight=null;
            this.savePending();this.emit('remote');this.flush();return;
          }
        }
        // HISTORY_EXPIRED concerns one write's deduplication window, not
        // the login. Reject that write without disconnecting other editors.
        const authenticationFailure=/^(?:AUTH_|UNAUTHORIZED|SESSION_|TOKEN_|WPS_(?:LOGIN_REQUIRED|SESSION_|TOKEN_|IDENTITY_INVALID))/i.test(message.code || '') ||
          (!message.code && /认证|会话|令牌/.test(message.message || ''));
        if(authenticationFailure) {
          this.expireSession(message.message,{offerLogin:message.code!=='AUTH_REPLACED'});ws.close();return;
        }
        const schemaError=front && front.opId===message.opId && schemaErrorMessage(message,front.ops);
        if (schemaError) message.message=schemaError;
        this.notify(message.message || '操作未能保存','error');
        if (message.opId) {
          const rejected=this.pending.find(item=>item.opId===message.opId);
          this.pending=this.pending.filter(item=>item.opId!==message.opId);
          this.inflight=null;
          if(message.project&&message.project.revision>=(this.authoritative?.revision??0)) this.authoritative=message.project;
          if(this.authoritative) {
            const next=reconcilePending(this.authoritative,this.pending,[],{actor:this.nickname});
            this.project=next.project; this.pending=next.pending;
            if(rejected)this.callbacks.onOutcome?.({...rejected,status:'rejected',project:this.project,message:message.message,reason:message.code});
            for(const error of next.errors){this.notify(error.message,'error');this.callbacks.onOutcome?.({...error,status:'rejected',project:this.project});}
            this.emit('rejected');
          }
          this.savePending(); this.setStatus(this.pending.length?'saving':'synced'); this.flush();
        }
      }
    };
    ws.onerror=()=>{};
    ws.onclose=event=>{
      if(generation!==this.generation || !this.room) return;
      this.peers=[];this.emitPeers();
      if(this.blocked)return;
      this.inflight=null;
      if(event.code===4004) {this.handleProjectDeleted({projectId:this.room.projectId,message:'项目已被删除，当前内容已保留供导出。'});return;}
      if(event.code===4001 || event.code===4003) {this.expireSession('项目会话已失效，请按当前访问设置重新加入。',{offerLogin:event.code===4001});return;}
      this.scheduleReconnect();
    };
  }
  contactRemindersFor(item) {
    if (item.contactReminderActor && item.contactReminderActor===smartProjectActorContact(this)?.id) return item.context?.contactReminders;
  }
  writeVersionError(ops,context) {
    return this.room && incompatibleWrite(this.serverSchema,ops,context?.enforceAiRules===true && !!this.project?.aiRules);
  }
  // A service can be rolled back while this browser has an offline queue.
  // Keep incompatible edits and any dependents in the existing export UI.
  preserveIncompatibleEdits(message) {
    const compatible=this.pending.filter(item=>!this.writeVersionError(item.ops,item.context));
    const next=reconcilePending(this.authoritative,compatible,[],{actor:this.nickname});
    const kept=new Set(next.pending.map(item=>item.opId));
    const pending=this.pending.filter(item=>!kept.has(item.opId));
    const {projectId,clientId}=this.room;
    const key=this.storageKey('linkweave:prior-edits:'+projectId);
    const index=read(globalThis.localStorage,key,{});
    const entry={clientId,updatedAt:new Date().toISOString(),pending,project:this.project};
    index[pending[0].opId]=entry;
    if (!write(globalThis.localStorage,key,index)) {
      delete entry.project;
      if (!write(globalThis.localStorage,key,index)) {
        this.notify(message+'本机存储空间不足，待同步队列已暂停，请立即导出项目。','error');
        return;
      }
    }
    this.project=next.project;
    this.pending=next.pending;
    this.savePending();
    for (const item of pending) this.callbacks.onOutcome?.({...item,status:'rejected',project:this.project,message});
    this.notify(message+'已在工作空间保留待导出的修改。','error');
    this.emit('rejected');
    this.setStatus(this.pending.length?'saving':'synced');
    this.flush();
  }
  flush() {
    if(this.flushTimer)return;
    if (!this.room || this.role==='reader' || this.socket?.readyState!==WebSocket.OPEN || this.inflight || !this.pending.length || this.status==='connecting' || this.status==='reconnecting') return;
    const next=this.pending[0];
    const versionError=this.writeVersionError(next.ops,next.context);
    if(versionError) {
      if(!this.serverSchema.checking)this.preserveIncompatibleEdits(versionError);
      return;
    }
    try { checkGuards(this.authoritative,next); }
    catch(error) {
      this.pending.shift();
      const rebased=reconcilePending(this.authoritative,this.pending,[],{actor:this.nickname});
      this.project=rebased.project;this.pending=rebased.pending;
      this.callbacks.onOutcome?.({...next,status:'rejected',project:this.project});
      for(const rejected of rebased.errors)this.callbacks.onOutcome?.({...rejected,status:'rejected',project:this.project});
      this.notify(error.message,'error');this.savePending();this.emit('rejected');this.flush();return;
    }
    this.inflight=next.opId;
    this.sentOperations=next.ops;
    const contactReminders=this.contactRemindersFor(next);
    const enforceAiRules=next.context?.enforceAiRules===true;
    const textEdit=!enforceAiRules&&this.liveBatch&&next.context?.sharedText&&next.ops.length===1&&!contactReminders?.length&&compressTextEdit(this.authoritative,next.ops[0]);
    const boardMove=!enforceAiRules&&this.liveDelta&&next.context?.sharedBoard&&next.ops.length===1&&!contactReminders?.length&&compressBoardMove(this.authoritative,next.ops[0]);
    this.socket.send(JSON.stringify({type:'op',opId:next.opId,...(textEdit?{textEdit}:boardMove?{boardMove}:{ops:next.ops}),baseRevision:this.authoritative.revision,
      ...(enforceAiRules ? {enforceAiRules:true} : next.context?.sharedText||next.context?.sharedBoard?{liveEdit:true}:{}),
      ...(contactReminders?.length?{contactReminders}:{}),
    }));
  }
  commit(ops,context=null) {
    this.assertWorkspaceCurrent();
    if(this.accessUpdating)throw new Error('访问设置正在保存，请等待会话更新后再编辑。');
    if(this.role==='reader')throw new Error('当前为只读访问，请以编辑身份重新加入项目后修改。');
    if(this.room&&!this.ready)throw new Error('正在恢复项目连接，请等待图表载入后再编辑。');
    if(this.blocked) throw new Error('请重新加入项目后编辑，或先导出当前项目。');
    if(this.pending.length>=200) throw new Error('有 200 项修改尚未同步，请等待连接恢复或导出项目备份。');
    if (!this.room && this.localWriteStates.get(this.activeLocalProjectId)?.historyWrite) throw new Error('请等待当前修改保存完成。');
    const versionError=this.writeVersionError(ops,context);
    if(versionError) throw new Error(versionError);
    let next;
    try { next=applyOperations(this.project,ops,{actor:this.nickname}); }
    catch(error) {
      const message=schemaErrorMessage(error,ops);
      if(message)throw new Error(message,{cause:error});
      throw error;
    }
    if(this.callbacks.onCommit)context=this.callbacks.onCommit(ops,this.project,next,context);
    if (!this.room && this.localRepository) return this.commitLocal(next, ops, context);
    if(this.room) {
      const contactReminderActor=context?.contactReminders?.length ? smartProjectActorContact(this)?.id : undefined;
      this.pending.push({opId:uid(),ops:clone(ops),guards:replacementGuards(this.project,ops),context:clone(context),
        ...(context?.sharedBoard && ops[0].kind==='resource:board-edit'?{boardBefore:captureBoardEdit(this.project,ops[0])}:{}),
        ...(contactReminderActor?{contactReminderActor}:{}),
      });
      this.project=next; this.savePending();
      if(this.status==='synced') this.setStatus('saving');
      this.flush(); this.emit('local',context?.sharedBoard&&ops.length===1&&ops[0].kind==='resource:board-edit');
    } else {
      this.project=next; this.project.updatedAt=new Date().toISOString();
      this.authoritative=clone(this.project);
      const persisted=write(globalThis.localStorage,this.localStorageKey,this.project);
      this.setStatus(persisted?'local':'local-unsaved');
      this.localProject=this.project;this.localStatus=this.status;
      this.localStates.set(this.localKind,{project:this.project,status:this.status});
      if(!persisted) this.notify('浏览器存储空间不足，请导出项目备份。','error');
      if(context)this.callbacks.onOutcome?.({ops:clone(ops),context:clone(context),status:persisted?'ack':'rejected',project:this.project});
      this.emit('local');
    }
  }
  handleProjectDeleted(message) {
    if (!this.room || message.projectId !== this.room.projectId) return;
    const projectId = this.room.projectId;
    this.savePending();
    // Preserve the full snapshot too, including a peer deletion received while
    // there were no queued operations. It is recovery data, never a new project.
    write(globalThis.localStorage, this.storageKey(`linkweave:deleted-recovery:${projectId}`), {
      project: this.project, pending: this.pending, deletedAt: new Date().toISOString(),
    });
    this.disconnect();
    try { globalThis.sessionStorage?.removeItem(this.storageKey('linkweave:session')); } catch {}
    this.room = null; this.activeLocalProjectId = null; this.localRecordVersion = null;
    this.ready = false; this.blocked = true; this.peers = []; this.emitPeers();
    if (this.workspace) {
      this.workspace = { ...this.workspace, projects: this.workspace.projects.filter(project => project.id !== projectId) };
      this.callbacks.onWorkspace?.(this.workspace);
    }
    this.setStatus('deleted'); this.notify(message.message || '项目已删除，当前未保存内容已保留。', 'error');
    this.callbacks.onDeleted?.({ projectId, project: this.project, pending: this.pending });
    this.emit('deleted');
  }
  // Nested editors and the library temporarily own presence. Background
  // selection events update the underlying view without stealing that scope.
  claimPresence() {
    const layer={room:this.room,data:null};
    this.presenceLayers.push(layer);
    return {
      send:data=>{
        if(layer.room!==this.room||!this.presenceLayers.includes(layer))return;
        layer.data=data;
        if(this.presenceLayers.at(-1)===layer)this.schedulePresence();
      },
      release:()=>{
        const index=this.presenceLayers.indexOf(layer);
        if(index<0)return;
        this.presenceLayers.splice(index,1);
        if(index===this.presenceLayers.length&&layer.room===this.room)this.schedulePresence();
      }
    };
  }
  sendPresence(data) {
    this.presence=data;
    this.schedulePresence();
  }
  schedulePresence() {
    if(this.presenceTimer)return;
    const publish=()=>{
      this.presenceTimer=null;
      const top=this.presenceLayers.findLast(layer=>layer.room===this.room&&layer.data);
      const data=top?.data??this.presence;
      if(data && this.room && this.socket?.readyState===WebSocket.OPEN && !['connecting','reconnecting','expired'].includes(this.status)){
        const packet=JSON.stringify({type:'presence',...data});
        if(packet===this.lastPresencePacket)return;
        if(this.socket.bufferedAmount>128*1024){
          this.presenceTimer=setTimeout(publish,48);
          return;
        }
        this.lastPresence=Date.now();
        this.socket.send(packet);
        this.lastPresencePacket=packet;
      }
    };
    // Coalesce pointer samples within a display frame. Board gestures carry
    // actual geometry, and waiting two frames here causes a visible lag.
    const delay=(this.presence?.motion?16:22)-(Date.now()-(this.lastPresence||0));
    if(delay>0)this.presenceTimer=setTimeout(publish,delay);else publish();
  }
  disconnect() {
    if(this.peers.length){this.peers=[];this.emitPeers();}
    clearTimeout(this.flushTimer);this.flushTimer=null;
    clearTimeout(this.presenceTimer);this.presenceTimer=null;this.lastPresence=0;this.lastPresencePacket=null;
    this.sentOperations=null;
    this.serverSchema=null;
    this.generation++; clearTimeout(this.timer); this.timer=null;
    clearInterval(this.localNotificationTimer); this.localNotificationTimer=undefined;
    if(this.socket) {this.socket.onclose=null; this.socket.close(); this.socket=null;}
    this.inflight=null;
  }
  leave() {
    this.assertWorkspaceCurrent();
    this.disconnect();
    try {globalThis.sessionStorage.removeItem(this.storageKey('linkweave:session'));} catch {}
    this.room=null; this.blocked=false;
  }
}
