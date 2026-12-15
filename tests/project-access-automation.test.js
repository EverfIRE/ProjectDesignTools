import test from 'node:test';
import assert from 'node:assert/strict';
import { withProjectAutomation, getProjectAutomationCatalog } from '../public/project-automation.js';
import { createLocalProject } from '../public/wiki-demo.js';
import { prepareLocalBackup } from '../public/project-transfer.js';

function fixture(t) {
  const nativeFetch = globalThis.fetch, nativeXHR = globalThis.XMLHttpRequest;
  t.after(() => { globalThis.fetch = nativeFetch; globalThis.XMLHttpRequest = nativeXHR; });
  const calls = [], source = createLocalProject(), result = { project: { ...source, id: 'server_target' }, token: 'session-token', clientId: 'client', role: 'editor', access: { mode: 'open', hasEditorPassword: false, hasReaderPassword: false } };
  source.id = 'local_source'; source.name = '原工程';
  let removed = false, uploaded;
  const session = {
    project: source, activeLocalProjectId: source.id, localRecordVersion: 1, writable: true, isShared: false, status: 'local', nickname: '已有昵称', pending: [],
    localRepository: { async read() { return { version: 1 }; }, async exportBundle() { return { project: source, assets: [] }; }, async remove(id) { assert.equal(id, source.id); removed = true; } },
    async create(fields) { calls.push(['create', fields]); }, async join(fields) { calls.push(['join', fields]); },
    enter(value) { calls.push(['enter', value]); this.project = value.project; this.isShared = true; this.activeLocalProjectId = null; }, async flushLocalWrites() {},
  };
  const manager = { busy: false, async perform(task) { return task(); }, async opened() { calls.push(['opened']); } };
  const bridge = withProjectAutomation({ state: () => ({}), list: () => [], call() { throw new Error('unexpected fallback'); } }, { session, manager });
  const job = { importId: 'import_ticket', token: 'import-token', summary: { name: '备份工程' } };
  globalThis.XMLHttpRequest = class {
    upload = {}; open() {} setRequestHeader() {}
    send(file) { uploaded = file; calls.push(['upload']); this.status = 201; this.responseText = JSON.stringify(job); this.onload(); }
  };
  globalThis.fetch = async (url, options = {}) => {
    if (String(url).endsWith('/commit')) { const fields = JSON.parse(options.body); calls.push(['commit', fields]); result.access.mode = fields.accessMode; return { ok: true, json: async () => result }; }
    if (String(url).endsWith('/export-ticket')) return { ok: true, json: async () => ({ url: '/api/projects/server_target/export?ticket=download' }) };
    if (String(url).includes('/export?ticket=')) return { ok: true, blob: async () => (await prepareLocalBackup({ project: { ...source, id: result.project.id }, assets: [] })).blob };
    throw new Error('Unexpected request ' + url);
  };
  return { bridge, calls, session, get removed() { return removed; }, get uploaded() { return uploaded; } };
}

test('browser catalog advertises all access modes and permits a passwordless join', () => {
  const byName = new Map(getProjectAutomationCatalog().map(action => [action.name, action.parameters]));
  for (const action of ['create', 'import', 'migrate']) assert.deepEqual(byName.get('ui.projects.' + action).properties.accessMode.enum, ['protected', 'public-read', 'open', 'wps']);
  assert.deepEqual(byName.get('ui.projects.join').required, ['projectId']);
});

test('browser create uses selected policy and keeps missing policy protected', async t => {
  const f = fixture(t), base = { storage: 'server', name: '新工程', nickname: '编辑者' };
  await f.bridge.call('ui.projects.create', { ...base, accessMode: 'open', password: 'discard-me', readerPassword: 'discard-me' });
  const open = f.calls.find(([name]) => name === 'create')[1];
  assert.equal(open.accessMode, 'open'); assert.equal(Object.hasOwn(open, 'password'), false); assert.equal(Object.hasOwn(open, 'readerPassword'), false);
  f.calls.length = 0;
  await assert.rejects(f.bridge.call('ui.projects.create', base), error => error.code === 'INVALID_ARGUMENT');
  assert.equal(f.calls.length, 0);
  await f.bridge.call('ui.projects.create', { ...base, accessMode: 'public-read', password: 'editor-secret', readerPassword: 'discard-me' });
  const read = f.calls.find(([name]) => name === 'create')[1];
  assert.equal(read.password, 'editor-secret'); assert.equal(read.accessMode, 'public-read'); assert.equal(Object.hasOwn(read, 'readerPassword'), false);
});

test('browser automation defaults to the workspace nickname without replacing WPS identity',async t=>{
  const f=fixture(t);
  f.session.preferredNickname='林青';
  await f.bridge.call('ui.projects.create',{name:'项目',storage:'server',accessMode:'open'});
  assert.equal(f.calls.find(([name])=>name==='create')[1].nickname,'林青');
  await f.bridge.call('ui.projects.join',{projectId:'P_SHARED'});
  assert.equal(f.calls.find(([name])=>name==='join')[1].nickname,'林青');
  f.calls.length=0;
  await f.bridge.call('ui.projects.create',{name:'WPS 项目',storage:'server',accessMode:'wps',wpsMembers:[]});
  assert.equal(Object.hasOwn(f.calls.find(([name])=>name==='create')[1],'nickname'),false);
});

test('browser join omits role for policy default and allows explicit passwordless reader', async t => {
  const f = fixture(t);
  await f.bridge.call('ui.projects.join', { projectId: 'shared_project' });
  assert.deepEqual(f.calls[0], ['join', { projectId: 'shared_project', nickname: '已有昵称' }]);
  await f.bridge.call('ui.projects.join', { projectId: 'shared_project', role: 'reader', nickname: '访客' });
  assert.deepEqual(f.calls[2], ['join', { projectId: 'shared_project', role: 'reader', nickname: '访客' }]);
});

test('browser ZIP import sends explicit open policy without password and keeps protected validation before upload', async t => {
  const f = fixture(t), file = new Blob(['ZIP fixture']);
  await assert.rejects(f.bridge.call('ui.projects.import', { storage: 'server', file, nickname: '导入者' }), error => error.code === 'INVALID_ARGUMENT');
  assert.equal(f.calls.length, 0);
  await f.bridge.call('ui.projects.import', { storage: 'server', file, nickname: '导入者', accessMode: 'open' });
  assert.deepEqual(f.calls.find(([name]) => name === 'commit')[1], { name: '备份工程', nickname: '导入者', accessMode: 'open' });
  assert.equal(f.session.isShared, true);
});

test('browser migration transfers open policy and removes local source only after ZIP verification', async t => {
  const f = fixture(t);
  await f.bridge.call('ui.projects.migrate', { target: 'server', confirmName: '原工程', nickname: '迁移者', accessMode: 'open' }, { expectedRevision: f.session.project.revision });
  assert.deepEqual(f.calls.find(([name]) => name === 'commit')[1], { name: '原工程', nickname: '迁移者', accessMode: 'open' });
  assert.ok(f.uploaded instanceof Blob); assert.equal(f.removed, true); assert.equal(f.session.isShared, true);
});
