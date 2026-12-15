import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp } from '../server/index.js';
import { ProjectSession } from '../public/session.js';
import { createBlock, createPage } from '../public/core/wiki.js';
import { draftKey, updateDraft, draftOperation, settleDrafts } from '../public/wiki-drafts.js';
import { pageEditAction } from '../public/wiki-access.js';

const nativeFetch = globalThis.fetch;
const NativeWebSocket = globalThis.WebSocket;
const PASSWORD = 'wiki-client-editor-password';
const READER_PASSWORD = 'wiki-client-reader-password';
const DATE = '2026-11-03T00:00:00.000Z';
const options = { timeout: 12000, concurrency: false };

function storage() {
  const values = new Map();
  return {
    getItem: key => values.get(String(key)) ?? null,
    setItem: (key, value) => values.set(String(key), String(value)),
    removeItem: key => values.delete(String(key)),
  };
}

function documents() {
  return [{ id: 'diagram', name: '原图表', mode: 'text', source: 'sequenceDiagram\nA->>B: 保留原图表\n',
    graph: { direction: 'LR', nodes: [], edges: [], groups: [] } }];
}

function pages() {
  return [createPage('团队手册', { id: 'handbook', createdAt: DATE, blocks: [
    createBlock('markdown', { id: 'intro', content: '初始简介' }),
    createBlock('markdown', { id: 'details', content: '初始步骤' }),
  ] })];
}

const content = (session, id) => session.project.pages.find(page => page.id === 'handbook').blocks.find(block => block.id === id).content;
const edit = (id, value, expected) => ({ kind: 'block:update', pageId: 'handbook', id,
  patch: { content: value }, ...(expected === undefined ? {} : { expected: { content: expected } }) });
const drained = client => client.session.pending.length === 0 && client.session.inflight === null && client.session.status === 'synced';

function observe(t) {
  const events = new EventEmitter(), waiters = new Set(), outcomes = [], notices = [], changes = [];
  const session = new ProjectSession({
    onStatus() { events.emit('state'); },
    onPeers() { events.emit('state'); },
    onChange(project, detail) { changes.push({ origin: detail.origin, revision: project?.revision }); events.emit('state'); },
    onOutcome(outcome) { outcomes.push(structuredClone(outcome)); events.emit('state'); },
    onNotice(message, type) { notices.push({ message, type }); events.emit('state'); },
  });
  return {
    session, outcomes, notices, changes,
    until(predicate, description) {
      return new Promise((resolve, reject) => {
        let timer;
        const cleanup = () => { clearTimeout(timer); events.off('state', inspect); t.signal.removeEventListener('abort', aborted); waiters.delete(cleanup); };
        const inspect = () => { try { if (predicate()) { cleanup(); resolve(); } } catch (error) { cleanup(); reject(error); } };
        const aborted = () => { cleanup(); reject(t.signal.reason ?? new Error('Test aborted')); };
        timer = setTimeout(() => {
          cleanup();
          reject(new Error(`${description}; status=${session.status}, pending=${session.pending.length}, inflight=${session.inflight}, revision=${session.authoritative?.revision}, notices=${JSON.stringify(notices)}`));
        }, 6000);
        waiters.add(cleanup);
        events.on('state', inspect);
        t.signal.addEventListener('abort', aborted, { once: true });
        if (t.signal.aborted) aborted(); else inspect();
      });
    },
    dispose() { session.disconnect(); for (const cleanup of [...waiters]) cleanup(); events.removeAllListeners(); },
  };
}

async function harness(t) {
  assert.equal(typeof NativeWebSocket, 'function', 'Node 22+ native WebSocket is required');
  const dataDir = await mkdtemp(path.join(tmpdir(), 'linkweave-wiki-client-'));
  const clients = [], local = storage(), tab = storage();
  let app, restoreGlobals = () => {};
  t.after(async () => {
    try { for (const client of clients) client.dispose(); await app?.close(); }
    finally { restoreGlobals(); await rm(dataDir, { recursive: true, force: true }); }
  });
  app = await createApp({ dataDir });
  const origin = `http://127.0.0.1:${app.port}`;
  const globals = {
    window: globalThis, location: new URL(origin), localStorage: local, sessionStorage: tab,
    // Adapt browser URL resolution and its Origin header only. All HTTP and
    // WebSocket traffic uses native clients and a real listening TCP server.
    fetch(resource, init = {}) {
      const resolved = typeof resource === 'string' || resource instanceof URL ? new URL(resource, origin) : resource;
      const headers = new Headers(init.headers); headers.set('Origin', origin);
      return nativeFetch(resolved, { ...init, headers });
    },
  };
  const saved = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  restoreGlobals = () => {
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
    }
  };
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  return {
    local, tab,
    client() { const client = observe(t); clients.push(client); return client; },
    async serverProject(session) {
      const response = await nativeFetch(`${origin}/api/projects/${session.room.projectId}`, { headers: { Authorization: `Bearer ${session.room.token}`, Origin: origin } });
      assert.equal(response.status, 200);
      return (await response.json()).project;
    },
  };
}

async function editors(h) {
  const a = h.client(), b = h.client();
  const created = await a.session.create({ name: '真实客户端知识库', password: PASSWORD, readerPassword: READER_PASSWORD,
    nickname: '编辑甲', documents: documents(), pages: pages() });
  await a.until(() => drained(a), 'creator receives its authenticated wiki snapshot');
  await b.session.join({ projectId: created.project.id, password: PASSWORD, nickname: '编辑乙', role: 'editor' });
  await Promise.all([a, b].map(client => client.until(() => drained(client) && client.session.peers.length === 2, 'both editors enter the real room')));
  return { a, b, projectId: created.project.id };
}

test('a reader can authenticate as editor, edit an existing page repeatedly, and continue after session restoration', options, async t => {
  const h = await harness(t), owner = h.client(), client = h.client();
  const created = await owner.session.create({ name: '反复编辑验证', password: PASSWORD, readerPassword: READER_PASSWORD,
    nickname: '维护者', documents: documents(), pages: pages() });
  await owner.until(() => drained(owner), 'owner enters the project');
  await client.session.join({ projectId: created.project.id, password: READER_PASSWORD, nickname: '阅读中的编辑者', role: 'reader' });
  await client.until(() => drained(client), 'reader receives the existing page');
  assert.equal(pageEditAction(client.session), 'authenticate');
  await assert.rejects(client.session.join({ projectId: created.project.id, password: READER_PASSWORD, nickname: '阅读中的编辑者', role: 'editor' }));
  assert.equal(client.session.role, 'reader', 'a wrong editing password must leave the reader session intact');
  await client.session.join({ projectId: created.project.id, password: PASSWORD, nickname: '编辑者', role: 'editor' });
  await client.until(() => drained(client), 'upgraded editor receives the existing page');
  assert.equal(pageEditAction(client.session), 'edit');
  client.session.commit([edit('intro', '第一次编辑', '初始简介')]);
  await client.until(() => drained(client) && content(client.session, 'intro') === '第一次编辑', 'first edit is acknowledged');
  client.session.commit([edit('intro', '第二次编辑', '第一次编辑')]);
  await client.until(() => drained(client) && content(client.session, 'intro') === '第二次编辑', 'second edit is acknowledged');
  client.session.disconnect();
  const restored = h.client();
  assert.equal(restored.session.restore(), true);
  assert.equal(pageEditAction(restored.session), 'wait');
  await restored.until(() => drained(restored), 'editor session resumes after a page reload');
  assert.equal(pageEditAction(restored.session), 'edit');
  assert.equal(content(restored.session, 'intro'), '第二次编辑');
  restored.session.commit([edit('intro', '刷新后的第三次编辑', '第二次编辑')]);
  await restored.until(() => drained(restored) && restored.session.authoritative.revision === 3, 'third edit is stored');
  const saved = await h.serverProject(restored.session);
  assert.equal(saved.pages[0].blocks[0].content, '刷新后的第三次编辑');
  assert.deepEqual(saved.documents, documents());
});

test('real wiki create and reader join persist roles, forbid optimistic reader edits, and deliver editor updates', options, async t => {
  const h = await harness(t);
  const { a, b, projectId } = await editors(h);
  const reader = h.client();
  const joined = await reader.session.join({ projectId, password: READER_PASSWORD, nickname: '阅读者', role: 'reader' });
  await Promise.all([a, b, reader].map(client => client.until(() => drained(client) && client.session.peers.length === 3, 'reader receives its authenticated wiki snapshot')));
  assert.equal(joined.role, 'reader');
  assert.equal(a.session.role, 'editor');
  assert.equal(b.session.role, 'editor');
  assert.equal(a.session.writable, true);
  assert.equal(reader.session.role, 'reader');
  assert.equal(reader.session.writable, false);
  assert.ok(reader.session.socket instanceof NativeWebSocket);
  assert.equal(reader.session.project.pages[0].title, '团队手册');
  assert.deepEqual(reader.session.project.documents, documents());
  const savedRoom = JSON.parse(h.tab.getItem('linkweave:session'));
  assert.equal(savedRoom.role, 'reader');
  assert.equal(savedRoom.clientId, reader.session.room.clientId);

  const before = structuredClone(reader.session.project);
  assert.throws(() => reader.session.commit([edit('intro', '读者不能写入')]), /只读/);
  assert.deepEqual(reader.session.project, before);
  assert.equal(reader.session.pending.length, 0);
  assert.equal(reader.outcomes.length, 0);
  a.session.commit([edit('intro', '编辑后读者立即可见', '初始简介')]);
  await Promise.all([a, b, reader].map(client => client.until(() => drained(client) && client.session.authoritative.revision === 1, 'all real clients receive the block update')));
  assert.equal(content(reader.session, 'intro'), '编辑后读者立即可见');
  assert.equal(reader.session.writable, false);
  assert.equal(reader.session.peers.find(peer => peer.clientId === reader.session.room.clientId).role, 'reader');

  reader.session.disconnect();
  h.tab.setItem('linkweave:session', JSON.stringify(savedRoom));
  const restored = h.client();
  assert.equal(restored.session.restore(), true);
  assert.equal(restored.session.role, 'reader');
  assert.equal(restored.session.writable, false, 'restoration must never temporarily expose editor access');
  await restored.until(() => drained(restored) && restored.session.authoritative.revision === 1, 'restored reader receives saved wiki content');
  assert.equal(content(restored.session, 'intro'), '编辑后读者立即可见');
  assert.throws(() => restored.session.commit([edit('intro', '恢复会话也不能写入')]), /只读/);
});

test('two real wiki editors converge on independent block edits with persisted queues drained', options, async t => {
  const h = await harness(t);
  const { a, b } = await editors(h);
  a.session.commit([edit('intro', '甲完善简介', '初始简介')]);
  b.session.commit([edit('details', '乙完善步骤', '初始步骤')]);
  assert.equal(a.session.pending.length, 1);
  assert.equal(b.session.pending.length, 1);
  await Promise.all([a, b].map(client => client.until(() => drained(client) && client.session.authoritative.revision === 2, 'both independent block edits converge')));
  for (const client of [a, b]) {
    assert.equal(content(client.session, 'intro'), '甲完善简介');
    assert.equal(content(client.session, 'details'), '乙完善步骤');
    assert.deepEqual(JSON.parse(h.local.getItem(client.session.pendingKey)), []);
    assert.deepEqual(client.outcomes.map(outcome => outcome.status), ['ack']);
    assert.deepEqual(client.notices.filter(notice => notice.type === 'error'), []);
  }
  const saved = await h.serverProject(a.session);
  assert.deepEqual(saved.pages, a.session.project.pages);
  assert.deepEqual(saved.documents, documents());
  assert.equal(saved.revision, 2);
});

test('a real same-block conflict preserves the losing draft context and leaves the client able to save again', options, async t => {
  const h = await harness(t);
  const { a, b } = await editors(h);
  const target = { pageId: 'handbook', blockId: 'intro', field: 'content' };
  const key = draftKey(target.pageId, target.blockId, target.field);
  const cases = [
    { client: a, value: '甲尚未合并的正文' },
    { client: b, value: '乙尚未合并的正文' },
  ];
  for (const entry of cases) {
    entry.context = { kind: 'wiki-field', key, base: '初始简介', value: entry.value };
    entry.drafts = updateDraft({}, target, entry.value, '初始简介');
    entry.drafts[key].pending = { value: entry.value, base: '初始简介' };
    entry.client.session.commit([draftOperation(entry.drafts[key], entry.client.session.project)], entry.context);
    assert.deepEqual(JSON.parse(h.local.getItem(entry.client.session.pendingKey))[0].context, entry.context);
  }
  await Promise.all(cases.map(({ client }) => client.until(
    () => drained(client) && client.session.authoritative.revision === 1 && client.outcomes.length > 0,
    'one competing edit is acknowledged and the other is rejected without a stuck queue',
  )));
  const winner = cases.find(entry => entry.client.outcomes.some(outcome => outcome.status === 'ack'));
  const loser = cases.find(entry => entry.client.outcomes.some(outcome => outcome.status === 'rejected'));
  assert.ok(winner && loser && winner !== loser);
  assert.equal(winner.client.outcomes.length, 1);
  assert.equal(loser.client.outcomes.length, 1);
  const rejected = loser.client.outcomes[0];
  assert.deepEqual(rejected.context, loser.context);
  const recovered = settleDrafts(loser.drafts, rejected);
  assert.equal(recovered[key].value, loser.value);
  assert.equal(recovered[key].base, '初始简介');
  assert.equal(recovered[key].conflict, true);
  assert.equal(recovered[key].pending, null);
  assert.deepEqual(settleDrafts(winner.drafts, winner.client.outcomes[0]), {});
  for (const { client } of cases) {
    assert.equal(content(client.session, 'intro'), winner.value);
    assert.deepEqual(JSON.parse(h.local.getItem(client.session.pendingKey)), []);
  }
  assert.equal((await h.serverProject(a.session)).pages[0].blocks[0].content, winner.value);

  loser.client.session.commit([edit('intro', '核对后合并正文', winner.value)]);
  await Promise.all(cases.map(({ client }) => client.until(() => drained(client) && client.session.authoritative.revision === 2, 'the rejected client can subsequently save a reviewed edit')));
  assert.equal(content(a.session, 'intro'), '核对后合并正文');
  assert.equal(content(b.session, 'intro'), '核对后合并正文');
});

test('a real wiki reconnect merges its queued block edit with a peer update made while disconnected', options, async t => {
  const h = await harness(t);
  const { a, b } = await editors(h);
  const oldSocket = a.session.socket;
  const snapshots = a.changes.filter(change => change.origin === 'snapshot').length;
  const disconnected = a.until(() => a.session.status === 'reconnecting', 'closed native socket enters reconnecting');
  oldSocket.close();
  await Promise.all([disconnected, b.until(() => b.session.peers.length === 1, 'online peer observes the disconnect')]);
  const context = { kind: 'wiki-field', key: 'handbook:intro:content', base: '初始简介', value: '离线期间的草稿' };
  a.session.commit([edit('intro', context.value, context.base)], context);
  assert.equal(a.session.pending.length, 1);
  assert.deepEqual(JSON.parse(h.local.getItem(a.session.pendingKey))[0].context, context);
  b.session.commit([edit('details', '在线协作者补充步骤', '初始步骤')]);
  await Promise.all([a, b].map(client => client.until(() => drained(client) && client.session.authoritative.revision === 2, 'reconnected editor and online peer converge with both edits saved')));
  assert.notEqual(a.session.socket, oldSocket);
  assert.equal(a.session.socket.readyState, NativeWebSocket.OPEN);
  assert.equal(a.changes.filter(change => change.origin === 'snapshot').length, snapshots + 1);
  assert.deepEqual(a.outcomes.find(outcome => outcome.context?.kind === 'wiki-field').context, context);
  for (const client of [a, b]) {
    assert.equal(content(client.session, 'intro'), '离线期间的草稿');
    assert.equal(content(client.session, 'details'), '在线协作者补充步骤');
    assert.deepEqual(JSON.parse(h.local.getItem(client.session.pendingKey)), []);
    assert.deepEqual(client.notices.filter(notice => notice.type === 'error'), []);
  }
  assert.deepEqual((await h.serverProject(a.session)).pages, a.session.project.pages);
});

test('a real local wiki commit acknowledges its exact draft context after persisting the page', options, async t => {
  const h = await harness(t), client = h.client();
  client.session.loadLocal({ id: 'LOCAL', name: '本地知识库', revision: 0, createdAt: DATE, updatedAt: DATE, documents: documents(), pages: pages() });
  const context = { kind: 'wiki-field', key: 'handbook:intro:content', base: '初始简介', value: '本地已保存正文' };
  client.session.commit([edit('intro', context.value, context.base)], context);
  assert.equal(client.outcomes.length, 1);
  assert.equal(client.outcomes[0].status, 'ack');
  assert.deepEqual(client.outcomes[0].context, context);
  assert.equal(client.outcomes[0].project.pages[0].blocks[0].content, '本地已保存正文');
  assert.equal(JSON.parse(h.local.getItem('linkweave:local:v1')).pages[0].blocks[0].content, '本地已保存正文');
  assert.equal(client.session.isShared, false);
  assert.equal(client.session.pending.length, 0);
});

test('failed local persistence rejects the exact wiki draft context without clearing recoverable text', options, async t => {
  const h = await harness(t), client = h.client();
  const original = { id: 'LOCAL', name: '本地知识库', revision: 0, createdAt: DATE, updatedAt: DATE, documents: documents(), pages: pages() };
  h.local.setItem('linkweave:local:v1', JSON.stringify(original));
  client.session.loadLocal(original);
  const target = { pageId: 'handbook', blockId: 'intro', field: 'content' };
  const key = draftKey(target.pageId, target.blockId, target.field);
  const context = { kind: 'wiki-field', key, base: '初始简介', value: '存储已满时仍须保留的草稿' };
  const drafts = updateDraft({}, target, context.value, context.base);
  drafts[key].pending = { value: context.value, base: context.base };
  const store = h.local.setItem;
  h.local.setItem = (key, value) => {
    if (key === 'linkweave:local:v1') throw new DOMException('Storage quota exceeded', 'QuotaExceededError');
    return store(key, value);
  };

  client.session.commit([draftOperation(drafts[key], client.session.project)], context);
  assert.deepEqual(client.outcomes.map(outcome => outcome.status), ['rejected']);
  assert.deepEqual(client.outcomes[0].context, context);
  const recovered = settleDrafts(drafts, client.outcomes[0]);
  assert.equal(recovered[key].value, '存储已满时仍须保留的草稿');
  assert.equal(recovered[key].base, '初始简介');
  assert.equal(recovered[key].pending, null);
  assert.equal(recovered[key].conflict, true);
  assert.equal(JSON.parse(h.local.getItem('linkweave:local:v1')).pages[0].blocks[0].content, '初始简介');
  assert.ok(client.notices.some(notice => notice.type === 'error' && /存储|空间/.test(notice.message)));
});
