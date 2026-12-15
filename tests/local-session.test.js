import test from 'node:test';
import assert from 'node:assert/strict';
import { ProjectSession } from '../public/session.js';
import { validateProject } from '../public/core/operations.js';

const workspaceId = `ws_${'e'.repeat(64)}`;
const clone = value => structuredClone(value);
function fixture(name = '本地资料', id = 'local_first') {
  const now = new Date().toISOString();
  return validateProject({ id, name, revision: 0, createdAt: now, updatedAt: now, pages: [], documents: [{ id: 'doc', name: '图表', mode: 'graph', source: '', graph: { direction: 'LR', nodes: [], edges: [], groups: [] } }] });
}
function storage() {
  const items = new Map();
  return {
    get length() { return items.size; },
    key(index) { return [...items.keys()][index] ?? null; },
    getItem: key => items.get(key) ?? null,
    setItem: (key, value) => items.set(key, String(value)),
    removeItem: key => items.delete(key),
  };
}
function globals(t) {
  for (const [key, value] of Object.entries({ localStorage: storage(), sessionStorage: storage() })) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => old ? Object.defineProperty(globalThis, key, old) : delete globalThis[key]);
  }
}
function repository() {
  const records = new Map(); let number = 0, demoId = null, demoDeleted = false;
  const repo = {
    workspaceId, records, beforeSave: null, folderError: null,
    async create({ name, project = fixture(), kind = 'local' }) {
      const id = `local_${++number}`;
      const record = { id, name, kind, version: 1, project: { ...clone(project), name, id }, assetCount: 0, folderBound: false };
      records.set(id, record); return clone(record);
    },
    async read(id) { return clone(records.get(id) ?? null); },
    async list() { return [...records.values()].map(clone); },
    async save(id, project, { expectedVersion } = {}) {
      await repo.beforeSave?.();
      const previous = records.get(id);
      if (!previous) throw Object.assign(new Error('missing'), { code: 'LOCAL_NOT_FOUND' });
      if (expectedVersion !== previous.version) throw Object.assign(new Error('another tab changed this project'), { code: 'LOCAL_CONFLICT' });
      const record = { ...previous, project: clone(project), name: project.name, version: previous.version + 1 };
      records.set(id, record); return clone(record);
    },
    async remove(id, { expectedVersion } = {}) {
      const previous = records.get(id);
      if (expectedVersion !== undefined && previous?.version !== expectedVersion) throw Object.assign(new Error('changed'), { code: 'LOCAL_CONFLICT' });
      if (id === demoId) demoDeleted = true;
      records.delete(id); return { deleted: true, id };
    },
    async ensureDemo(seed, { reset = false } = {}) {
      if (demoDeleted && !reset) return null;
      if (records.has(demoId) && !reset) return clone(records.get(demoId));
      const result = await repo.create({ name: seed.name, project: seed, kind: 'demo' });
      demoId = result.id; demoDeleted = false; return result;
    },
    async exportBundle(id) { return { project: clone(records.get(id).project), assets: [] }; },
    async putAsset(id, value) { const record = records.get(id); record.version++; record.assetCount++; return { id: value.id || 'a_' + 'f'.repeat(32), name: value.name, url: 'local-asset:a_' + 'f'.repeat(32) }; },
    async flushFolder(id) { if (repo.folderError) throw repo.folderError; return { savedTo: 'folder', id, version: records.get(id).version }; },
  };
  return repo;
}
async function setup(t, callbacks = {}) {
  globals(t); const repo = repository(), session = new ProjectSession(callbacks);
  session.workspace = { workspaceId, projects: [] }; session.workspaceRequested = true;
  await session.initializeLocalProjects(fixture('示例'), { repository: repo });
  return { session, repo };
}

test('local repository initialization selects no project and never restores a saved shared room', async t => {
  const { session, repo } = await setup(t);
  assert.equal(session.project, null); assert.equal(session.room, null);
  sessionStorage.setItem(session.storageKey('linkweave:session'), JSON.stringify({ projectId: 'shared', token: 'secret', clientId: 'client' }));
  const created = await session.createLocalProject({ name: '有名称的工程', project: fixture() });
  assert.equal(session.activeLocalProjectId, created.id);
  assert.equal(session.project.id, created.id);
  assert.equal((await repo.read(created.id)).name, '有名称的工程');
  await session.openDemo(); const id = session.activeLocalProjectId;
  await session.deleteLocalProject(id, { expectedVersion: 1 });
  assert.equal(await session.openDemo(), null);
  assert.equal(session.project, null); assert.equal(session.activeLocalProjectId, null);
  assert.equal(session.room, null);
});

test('local operation ACK waits for actual asynchronous persistence and latest draft is not replaced by an earlier save', async t => {
  const outcomes = [], statuses = [];
  const { session, repo } = await setup(t, { onOutcome: value => outcomes.push(value), onStatus: value => statuses.push(value) });
  const created = await session.createLocalProject({ name: '原名', project: fixture() });
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  repo.beforeSave = () => gate;
  const first = session.commit([{ kind: 'project:rename', name: '第一次修改' }], { draft: 'first' });
  const second = session.commit([{ kind: 'doc:update', docId: 'doc', patch: { name: '后续图表修改' } }], { draft: 'second' });
  assert.ok(first instanceof Promise); assert.ok(second instanceof Promise);
  assert.equal(session.status, 'local-saving');
  assert.equal(session.authoritative.name, '原名');
  assert.equal(outcomes.length, 0);
  assert.equal((await repo.read(created.id)).name, '原名');
  release(); await first;
  assert.equal(session.project.documents[0].name, '后续图表修改');
  await second; await session.flushLocalWrites();
  assert.equal(session.status, 'local');
  assert.equal(outcomes.length, 2); assert.ok(outcomes.every(value => value.status === 'ack'));
  assert.deepEqual((await repo.read(created.id)).project, session.project);
  assert.equal(session.project.revision, 2);
  assert.ok(statuses.includes('local-saving'));
});

test('local save failure never ACKs, retains recovery draft, blocks migration flush and allows an explicit draft backup', async t => {
  const outcomes = [];
  const { session, repo } = await setup(t, { onOutcome: value => outcomes.push(value) });
  const created = await session.createLocalProject({ name: '原名', project: fixture() });
  repo.beforeSave = () => { throw Object.assign(new Error('quota failure'), { code: 'LOCAL_STORAGE_ERROR' }); };
  await assert.rejects(session.commit([{ kind: 'project:rename', name: '尚未保存的名字' }], { draft: 'keep me' }), /quota failure/);
  assert.equal(session.status, 'local-unsaved'); assert.equal(session.project.name, '尚未保存的名字');
  assert.equal(session.authoritative.name, '原名');
  assert.deepEqual(outcomes.map(value => value.status), ['rejected']);
  await assert.rejects(session.flushLocalWrites(), /quota failure/);
  assert.equal((await session.exportLocalProject(undefined, { includeDraft: true })).project.name, '尚未保存的名字');
  assert.equal((await repo.exportBundle(created.id)).project.name, '原名');
  const reopened = new ProjectSession(); reopened.workspace = session.workspace; reopened.workspaceRequested = true;
  await reopened.initializeLocalProjects(fixture(), { repository: repo });
  await reopened.openLocalProject(created.id);
  assert.equal(reopened.project.name, '尚未保存的名字'); assert.equal(reopened.status, 'local-unsaved');
  repo.beforeSave = null;
  await reopened.commit([{ kind: 'doc:update', docId: 'doc', patch: { name: '继续编辑并重试' } }]);
  assert.equal((await repo.read(created.id)).project.name, '尚未保存的名字');
  assert.equal(reopened.status, 'local');
});

test('a concurrent tab conflict preserves both the durable remote update and this tabs draft', async t => {
  const { session, repo } = await setup(t);
  const created = await session.createLocalProject({ name: '共同原名', project: fixture() });
  const external = repo.records.get(created.id); external.project.name = '另一标签已保存'; external.name = external.project.name; external.version++;
  await assert.rejects(session.commit([{ kind: 'project:rename', name: '本页草稿' }]), { code: 'LOCAL_CONFLICT' });
  assert.equal(session.project.name, '本页草稿');
  assert.equal((await repo.read(created.id)).project.name, '另一标签已保存');
  assert.equal(session.status, 'local-unsaved');
  await assert.rejects(session.deleteLocalProject(created.id, { expectedVersion: created.version }), { code: 'LOCAL_CONFLICT' });
  assert.ok(await repo.read(created.id));
});

test('a successful write in another tab leaves the conflicted draft recoverable after reopening', async t => {
  const { session: current, repo } = await setup(t);
  const created = await current.createLocalProject({ name: '原工程' });
  const stale = new ProjectSession();
  stale.workspace = current.workspace;
  await stale.initializeLocalProjects(fixture(), { repository: repo });
  await stale.openLocalProject(created.id);

  await current.commit([{ kind: 'project:rename', name: '标签页甲的保存' }]);
  await assert.rejects(stale.commit([{ kind: 'project:rename', name: '标签页乙的草稿' }]), { code: 'LOCAL_CONFLICT' });
  await current.commit([{ kind: 'project:rename', name: '标签页甲再次保存' }]);

  const reopened = new ProjectSession();
  reopened.workspace = current.workspace;
  await reopened.initializeLocalProjects(fixture(), { repository: repo });
  await reopened.openLocalProject(created.id);
  assert.equal(reopened.project.name, '标签页乙的草稿');
  assert.equal(reopened.status, 'local-unsaved');
  assert.equal((await repo.read(created.id)).name, '标签页甲再次保存');
});

test('reopening lists both writers’ recovery drafts and allows selecting either one', async t => {
  const { session: first, repo } = await setup(t);
  const created = await first.createLocalProject({ name: '原工程' });
  const second = new ProjectSession();
  second.workspace = first.workspace;
  await second.initializeLocalProjects(fixture(), { repository: repo });
  await second.openLocalProject(created.id);
  repo.beforeSave = () => { throw Object.assign(new Error('quota failure'), { code: 'LOCAL_STORAGE_ERROR' }); };
  await assert.rejects(first.commit([{ kind: 'project:rename', name: '第一份草稿' }]), /quota failure/);
  await assert.rejects(second.commit([{ kind: 'project:rename', name: '第二份草稿' }]), /quota failure/);

  const reopened = new ProjectSession();
  reopened.workspace = first.workspace;
  await reopened.initializeLocalProjects(fixture(), { repository: repo });
  await reopened.openLocalProject(created.id);
  assert.equal(reopened.project.name, '原工程');
  const drafts = new Map(reopened.listLocalRecoveries().map(draft => [draft.name, draft.id]));
  assert.deepEqual([...drafts.keys()].sort(), ['第一份草稿', '第二份草稿'].sort());
  reopened.selectLocalRecovery(drafts.get('第一份草稿'));
  assert.equal(reopened.project.name, '第一份草稿');
  reopened.selectLocalRecovery(drafts.get('第二份草稿'));
  assert.equal(reopened.project.name, '第二份草稿');

  repo.beforeSave = null;
  await reopened.commit([{ kind: 'doc:update', docId: 'doc', patch: { name: '继续编辑选中的草稿' } }]);
  assert.equal((await repo.read(created.id)).name, '第二份草稿');
  assert.deepEqual(reopened.listLocalRecoveries().map(draft => draft.name), ['第一份草稿']);
});

test('acknowledging an opened recovery leaves its writer’s newer generation available', async t => {
  const { session: author, repo } = await setup(t);
  const created = await author.createLocalProject({ name: '原工程' });
  repo.beforeSave = () => { throw Object.assign(new Error('quota failure'), { code: 'LOCAL_STORAGE_ERROR' }); };
  await assert.rejects(author.commit([{ kind: 'project:rename', name: '早期草稿' }]), /quota failure/);

  const reopened = new ProjectSession();
  reopened.workspace = author.workspace;
  await reopened.initializeLocalProjects(fixture(), { repository: repo });
  await reopened.openLocalProject(created.id);
  assert.equal(reopened.project.name, '早期草稿');
  await assert.rejects(author.commit([{ kind: 'project:rename', name: '更新的草稿' }]), /quota failure/);

  repo.beforeSave = null;
  await reopened.commit([{ kind: 'project:rename', name: '基于早期草稿保存' }]);
  assert.equal((await repo.read(created.id)).name, '基于早期草稿保存');
  assert.deepEqual(reopened.listLocalRecoveries().map(draft => draft.name), ['更新的草稿']);
});

test('local upload refreshes the version and folder failures remain separate from the browser save acknowledgement', async t => {
  const outcomes = [];
  const { session, repo } = await setup(t, { onOutcome: value => outcomes.push(value) });
  const created = await session.createLocalProject({ name: '媒体工程', project: fixture() });
  repo.records.get(created.id).folderBound = true;
  repo.folderError = Object.assign(new Error('folder permission denied'), { fallback: 'browser-local' });
  const asset = await session.putLocalAsset({ name: 'photo.png', blob: new Blob(['bytes'], { type: 'image/png' }) });
  assert.match(asset.url, /^local-asset:/);
  await session.commit([{ kind: 'project:rename', name: '上传后仍可保存' }], { draft: 'after-upload' });
  await session.flushLocalWrites();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(session.status, 'local');
  assert.equal(session.localFolderStatus, 'unsaved');
  assert.equal(outcomes[0].status, 'ack');
  assert.equal((await repo.read(created.id)).name, '上传后仍可保存');
});

test('reopening the same version reuses its current folder write without requesting permission', async t => {
  const { session, repo } = await setup(t);
  const created = await repo.create({ name: '目录同步' });
  Object.assign(repo.records.get(created.id), { folderBound:true, folderNeedsSync:true });
  let resolve, calls = 0;
  const pending = new Promise(done => { resolve = done; });
  repo.flushFolder = (id, options) => {
    calls++;
    assert.equal(id, created.id);
    assert.deepEqual(options, { allowPrompt:false });
    return pending;
  };
  await session.openLocalProject(created.id);
  assert.equal(session.localFolderStatus, 'saving');
  await session.openLocalProject(created.id);
  assert.equal(calls, 1);
  resolve({ version: created.version });
  await session.localWriteStates.get(created.id).folderTail;
  assert.equal(session.localFolderStatus, 'saved');
});

test('server deletion stops reconnection and preserves an unacknowledged draft for recovery', async t => {
  const deleted = [], outcomes = [];
  const { session } = await setup(t, { onDeleted: value => deleted.push(value), onOutcome: value => outcomes.push(value) });
  class Socket {
    static OPEN = 1; static CONNECTING = 0; static CLOSED = 3;
    constructor() { this.readyState = Socket.OPEN; }
    send() {}
    close() { this.readyState = Socket.CLOSED; this.onclose?.({ code: 1000 }); }
    receive(value) { this.onmessage?.({ data: JSON.stringify(value) }); }
  }
  for (const [key, value] of Object.entries({ WebSocket: Socket, location: new URL('http://localhost:3000') })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => previous ? Object.defineProperty(globalThis, key, previous) : delete globalThis[key]);
  }
  const project = fixture('服务器项目', 'shared');
  session.enter({ project, token: 't'.repeat(43), clientId: 'client', nickname: '编辑者', role: 'editor' });
  session.socket.receive({ type: 'snapshot', project, peers: [] });
  session.commit([{ kind: 'project:rename', name: '删除时未确认的草稿' }], { draft: 'recover' });
  session.socket.receive({ type: 'deleted', projectId: 'shared', message: '项目已删除' });
  assert.equal(session.status, 'deleted'); assert.equal(session.blocked, true);
  assert.equal(session.room, null); assert.equal(session.socket, null); assert.equal(session.timer, null);
  assert.equal(session.pending.length, 1); assert.equal(outcomes.length, 0);
  assert.equal(session.project.name, '删除时未确认的草稿');
  assert.equal(deleted.length, 1); assert.equal(deleted[0].pending.length, 1);
  const saved = JSON.parse(localStorage.getItem(session.storageKey('linkweave:deleted-recovery:shared')));
  assert.equal(saved.project.name, session.project.name); assert.equal(saved.pending.length, 1);
  assert.throws(() => session.commit([{ kind: 'project:rename', name: '不能继续保存' }]), /重新加入|导出/);
});
