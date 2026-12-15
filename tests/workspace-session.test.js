import test from 'node:test';
import assert from 'node:assert/strict';
import { ProjectSession } from '../public/session.js';
import { createDemoProject } from '../public/wiki-demo.js';

const scopeA = `ws_${'a'.repeat(64)}`;
const scopeB = `ws_${'b'.repeat(64)}`;
const descriptor = (workspaceId, projects = []) => ({ workspaceId, projects });
const entry = id => ({ id, name: `项目 ${id}`, updatedAt: '2026-01-02T03:04:05.000Z' });
const room = projectId => ({ projectId, token: 'secret', clientId: 'client_one', nickname: '本机用户' });
const storage = () => {
  const values = new Map();
  return { values, getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)), removeItem: key => values.delete(key) };
};
function browser(t, current = descriptor(scopeA)) {
  const local = storage(), session = storage(), sockets = [];
  class Socket {
    static CONNECTING = 0; static OPEN = 1;
    readyState = 0;
    constructor() { sockets.push(this); }
    close() { this.readyState = 3; }
    send() {}
  }
  let response = current;
  const values = { localStorage: local, sessionStorage: session, WebSocket: Socket, location: { protocol: 'http:', host: 'same-origin.test' }, fetch: async () => ({ ok: true, json: async () => response }) };
  const old = new Map(Object.keys(values).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(values)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  t.after(() => { for (const [key, value] of old) { if (value) Object.defineProperty(globalThis, key, value); else delete globalThis[key]; } });
  return { local, session, sockets, setWorkspace: value => { response = value; } };
}

const rename = name => [{ kind: 'project:rename', name }];

test('same origin uses only current workspace metadata and never restores legacy recent/local/session caches', async t => {
  const h = browser(t, descriptor(scopeA, [entry('CURRENT')]));
  h.local.setItem('linkweave:local:v1', JSON.stringify({ ...createDemoProject(), name: '旧本机私有项目' }));
  h.local.setItem('linkweave:recent', JSON.stringify([{ id: 'OLD', name: '旧目录项目' }]));
  h.session.setItem('linkweave:session', JSON.stringify(room('OLD')));
  const oldLocal = h.local.getItem('linkweave:local:v1');
  const s = new ProjectSession();
  await s.initializeWorkspace();
  s.loadInitial(createDemoProject());
  assert.equal(s.project.id, 'demo');
  assert.equal(s.localKind, 'demo');
  assert.equal(s.project.name, '示例工程');
  assert.deepEqual(s.workspace.projects, [{ ...entry('CURRENT'), access: { mode: 'protected', hasEditorPassword: true, hasReaderPassword: false } }]);
  assert.equal(s.restore(), false);
  assert.equal(h.sockets.length, 0);
  assert.equal(h.local.getItem('linkweave:local:v1'), oldLocal);
  assert.equal(JSON.parse(h.local.getItem('linkweave:recent'))[0].id, 'OLD');
  assert.equal(JSON.parse(h.session.getItem('linkweave:session')).projectId, 'OLD');
});

test('same-origin switches between data directories scope every browser key and restore only authenticated current-directory rooms', async t => {
  const h = browser(t, descriptor(scopeA, [entry('ROOM_A')]));
  const a = new ProjectSession(); await a.initializeWorkspace(); a.loadInitial(createDemoProject());
  h.session.setItem(a.storageKey('linkweave:session'), JSON.stringify(room('ROOM_A')));
  const keys = ['linkweave:local:v1', 'linkweave:recent', 'linkweave:session', 'linkweave:recoveries', 'linkweave:home-drafts', 'linkweave:code-drafts', 'linkweave:wiki-bookmarks', 'linkweave:wiki-read', 'linkweave:wiki-collapsed', 'linkweave:project-import'];
  for (const key of keys) h.local.setItem(a.storageKey(key), 'belongs to A');
  h.setWorkspace(descriptor(scopeB, [entry('ROOM_B')]));
  const b = new ProjectSession(); await b.initializeWorkspace(); b.loadInitial(createDemoProject());
  for (const key of keys) { assert.notEqual(a.storageKey(key), b.storageKey(key)); if (key !== 'linkweave:local:v1') assert.equal(h.local.getItem(b.storageKey(key)), null); }
  assert.equal(b.restore(), false);
  h.session.setItem(b.storageKey('linkweave:session'), JSON.stringify(room('ROOM_A')));
  assert.equal(b.restore(), false, 'even a stale room manually copied into a scope must exist in its directory');
  h.setWorkspace(descriptor(scopeA, [entry('ROOM_A')]));
  const returned = new ProjectSession(); await returned.initializeWorkspace();
  assert.equal(returned.restore(), true); assert.equal(returned.room.projectId, 'ROOM_A'); assert.equal(returned.ready, false);
  returned.disconnect();
});

test('demo and own local projects persist independently and initial load remembers their active kind', async t => {
  const h = browser(t);
  const s = new ProjectSession(); await s.initializeWorkspace(); s.loadLocal({ ...createDemoProject(), name: '我的手册' });
  assert.equal(s.project.id, 'local');
  s.commit(rename('我的工作数据'));
  const own = h.local.getItem(s.localStorageKey);
  s.loadDemo(createDemoProject()); s.commit(rename('改过的示例'));
  assert.equal(s.project.id, 'demo');
  assert.equal(h.local.getItem(s.storageKey('linkweave:local:v1')), own);
  const reopened = new ProjectSession(); await reopened.initializeWorkspace(); reopened.loadInitial(createDemoProject());
  assert.equal(reopened.project.name, '改过的示例'); assert.equal(reopened.localKind, 'demo');
  reopened.loadLocal(createDemoProject());
  assert.equal(reopened.project.name, '我的工作数据');
  const ownAgain = new ProjectSession(); await ownAgain.initializeWorkspace(); ownAgain.loadInitial(createDemoProject());
  assert.equal(ownAgain.localKind, 'local'); assert.equal(ownAgain.project.name, '我的工作数据');
});

test('failed demo persistence never reports saved and does not overwrite own local storage', async t => {
  const h = browser(t), statuses = [], outcomes = [];
  const s = new ProjectSession({ onStatus: status => statuses.push(status), onOutcome: outcome => outcomes.push(outcome) });
  await s.initializeWorkspace(); s.loadLocal({ ...createDemoProject(), name: '保留的本机项目' });
  const own = h.local.getItem(s.localStorageKey); statuses.length = 0;
  h.local.setItem = () => { throw new Error('QuotaExceededError'); };
  s.loadDemo(createDemoProject());
  assert.equal(s.status, 'local-unsaved'); assert.equal(statuses.includes('local'), false);
  s.commit(rename('未保存的示例'), { kind: 'home-draft' });
  assert.equal(outcomes.at(-1).status, 'rejected');
  assert.equal(h.local.getItem(s.storageKey('linkweave:local:v1')), own);
  assert.equal(s.project.name, '未保存的示例');
});

test('legacy recovery is explicit, validated, preserves its source and refuses overwriting an existing own local project', async t => {
  const h = browser(t);
  const legacy = { ...createDemoProject(), name: '旧本机恢复内容' };
  h.local.setItem('linkweave:local:v1', JSON.stringify(legacy));
  const s = new ProjectSession(); await s.initializeWorkspace(); s.loadInitial(createDemoProject());
  assert.equal(s.legacyLocalProject().name, legacy.name);
  s.recoverLegacyLocal();
  assert.equal(s.project.name, legacy.name); assert.equal(s.project.id, 'local');
  assert.equal(h.local.getItem('linkweave:local:v1'), JSON.stringify(legacy));
  assert.throws(() => s.recoverLegacyLocal(), /已有|覆盖/);
});

test('failed workspace initialization rejects rather than using unscoped data', async t => {
  browser(t);
  globalThis.fetch = async () => ({ ok: false, status: 500, json: async () => ({ error: '目录不可用' }) });
  const s = new ProjectSession();
  assert.equal(s.writable, false, 'initial canvas must not accept editing before a project exists');
  await assert.rejects(s.initializeWorkspace(), /目录不可用|工作空间/);
  assert.equal(s.workspace, null);
  assert.equal(s.writable, false);
});

test('directory refresh updates metadata without promoting a connecting session to ready', async t => {
  const h = browser(t, descriptor(scopeA, [entry('FIRST')]));
  const s = new ProjectSession(); await s.initializeWorkspace();
  s.room = room('FIRST'); s.ready = false;
  h.setWorkspace(descriptor(scopeA, [entry('FIRST'), entry('SECOND')]));
  await s.refreshWorkspace();
  assert.deepEqual(s.workspace.projects.map(item => item.id), ['FIRST', 'SECOND']); assert.equal(s.ready, false);
});

test('live directory change preserves the old scope, project and pending queue and requires a reload', async t => {
  const h = browser(t, descriptor(scopeA, [entry('ROOM_A')]));
  const s = new ProjectSession(); await s.initializeWorkspace(); s.loadInitial(createDemoProject());
  const shared = { ...createDemoProject(), id: 'ROOM_A', name: '原目录项目' };
  s.enter({ ...room('ROOM_A'), project: shared });
  s.commit(rename('原目录未确认的编辑'));
  const oldWorkspace = s.workspace, oldProject = s.project, oldPending = s.pending;
  const oldKey = s.storageKey('linkweave:page-drafts');
  const oldQueue = h.local.getItem(s.pendingKey);
  h.setWorkspace(descriptor(scopeB, [entry('ROOM_B')]));
  await assert.rejects(s.refreshWorkspace(), error => error.code === 'WORKSPACE_CHANGED' && /重新加载/.test(error.message));
  assert.equal(s.workspace, oldWorkspace);
  assert.equal(s.project, oldProject); assert.equal(s.pending, oldPending);
  assert.equal(s.storageKey('linkweave:page-drafts'), oldKey);
  assert.equal(h.local.getItem(s.pendingKey), oldQueue);
  assert.equal(s.socket, null); assert.equal(s.blocked, true); assert.equal(s.ready, false);
  assert.equal(s.writable, false);
  assert.throws(() => s.enter({ ...room('ROOM_B'), project: { ...shared, id: 'ROOM_B' } }), error => error.code === 'WORKSPACE_CHANGED');
  assert.equal(s.project, oldProject);
  s.disconnect();
});

test('explicit legacy recovery failures preserve an active shared connection and snapshot', async t => {
  const h = browser(t, descriptor(scopeA, [entry('CURRENT')]));
  const s = new ProjectSession(); await s.initializeWorkspace(); s.loadInitial(createDemoProject());
  s.enter({ ...room('CURRENT'), project: { ...createDemoProject(), id: 'CURRENT' } });
  const socket = s.socket, currentRoom = s.room, currentProject = s.project;
  h.local.setItem('linkweave:local:v1', '{invalid');
  assert.throws(() => s.recoverLegacyLocal(), /未找到/);
  assert.equal(s.socket, socket); assert.equal(s.room, currentRoom); assert.equal(s.project, currentProject);
  h.local.setItem('linkweave:local:v1', JSON.stringify({ ...createDemoProject(), name: '旧本机资料' }));
  h.local.setItem(s.storageKey('linkweave:local:v1'), 'existing even if corrupt');
  assert.throws(() => s.recoverLegacyLocal(), /已有|覆盖/);
  assert.equal(s.socket, socket); assert.equal(s.room, currentRoom); assert.equal(s.project, currentProject);
  h.local.removeItem(s.storageKey('linkweave:local:v1'));
  h.local.setItem = () => { throw new Error('QuotaExceededError'); };
  assert.throws(() => s.recoverLegacyLocal(), /未能保存/);
  assert.equal(s.socket, socket); assert.equal(s.room, currentRoom); assert.equal(s.project, currentProject);
  assert.equal(s.ready, true); s.disconnect();
});

test('resume uses the supplied demo seed even when the original page opened own local first', async t => {
  const h = browser(t);
  const initial = new ProjectSession(); await initial.initializeWorkspace();
  initial.loadLocal({ ...createDemoProject(), name: '自己的内容' });
  const s = new ProjectSession(); await s.initializeWorkspace(); s.loadInitial(createDemoProject());
  assert.equal(s.localKind, 'local');
  s.commit([{ kind: 'page:add', page: { ...createDemoProject().pages[0], id: 'own-only', title: '自己的页面', body: '不可进入示例' } }]);
  h.session.setItem(s.storageKey('linkweave:local-kind'), JSON.stringify('demo'));
  s.resume();
  assert.equal(s.localKind, 'demo'); assert.equal(s.project.id, 'demo');
  assert.equal(s.project.pages.some(page => page.id === 'own-only'), false);
});

test('initialized create and join refresh authoritative directory entries while refresh failure keeps valid readiness', async t => {
  const h = browser(t), s = new ProjectSession(); await s.initializeWorkspace(); s.loadInitial(createDemoProject());
  const requestPaths = [];
  const createdProject = { ...createDemoProject(), id: 'CREATED', name: '服务器新项目' };
  let failRefresh = false;
  globalThis.fetch = async (url, options) => {
    requestPaths.push(url);
    if (options?.method === 'POST') return { ok: true, json: async () => ({ ...room('CREATED'), project: createdProject }) };
    return failRefresh ? { ok: false, json: async () => ({ error: '暂时不能列目录' }) }
      : { ok: true, json: async () => descriptor(scopeA, [entry('CREATED'), entry('OTHER')]) };
  };
  await s.create({ name: createdProject.name, password: 'password', nickname: '测试' });
  assert.deepEqual(s.workspace.projects.map(project => project.id), ['CREATED', 'OTHER']);
  assert.equal(s.ready, true);
  failRefresh = true;
  await s.join({ projectId: 'CREATED', password: 'password', nickname: '测试' });
  assert.equal(s.ready, true); assert.equal(s.writable, true); assert.equal(s.isShared, true);
  assert.equal(requestPaths.filter(url => url === '/api/v1/workspace').length, 2);
  assert.equal(h.local.getItem('linkweave:recent'), null); s.disconnect();
});
