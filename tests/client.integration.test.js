import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp } from '../server/index.js';
import { ProjectSession } from '../public/session.js';

const PASSWORD = 'client-integration-password';
const nativeFetch = globalThis.fetch;
const NativeWebSocket = globalThis.WebSocket;

function storage() {
  const values = new Map();
  return {
    get length() { return values.size; },
    key(index) { return [...values.keys()][index] ?? null; },
    getItem(key) { return values.get(String(key)) ?? null; },
    setItem(key, value) { values.set(String(key), String(value)); },
    removeItem(key) { values.delete(String(key)); },
    clear() { values.clear(); },
  };
}

function documents() {
  return [{
    id: 'diagram', name: '团队画布', mode: 'graph', source: '',
    graph: {
      direction: 'LR', edges: [], groups: [],
      nodes: [
        { id: 'node_a', label: '甲', x: 0, y: 0, width: 180, height: 72, shape: 'rounded', color: 'mint' },
        { id: 'node_b', label: '乙', x: 300, y: 0, width: 180, height: 72, shape: 'rect', color: 'blue' },
      ],
    },
  }];
}

function nodePatch(id, label) {
  return { kind: 'node:update', docId: 'diagram', id, patch: { label } };
}

function observeSession(t) {
  const events = new EventEmitter();
  const waiters = new Set();
  const changes = [], outcomes = [], notices = [];
  const session = new ProjectSession({
    onStatus() { events.emit('state'); },
    onPeers() { events.emit('state'); },
    onChange(project, detail) { changes.push({ origin: detail.origin, revision: project?.revision }); events.emit('state'); },
    onOutcome(outcome) { outcomes.push(structuredClone(outcome)); events.emit('state'); },
    onNotice(message, type) { notices.push({ message, type }); events.emit('state'); },
  });
  return {
    session, changes, outcomes, notices,
    until(predicate, description, timeout = 4000) {
      return new Promise((resolve, reject) => {
        let timer;
        const cleanup = () => {
          clearTimeout(timer);
          events.off('state', inspect);
          t.signal.removeEventListener('abort', aborted);
          waiters.delete(cleanup);
        };
        const aborted = () => { cleanup(); reject(t.signal.reason ?? new Error('Test aborted')); };
        const inspect = () => {
          try { if (predicate()) { cleanup(); resolve(); } }
          catch (error) { cleanup(); reject(error); }
        };
        timer = setTimeout(() => {
          cleanup();
          reject(new Error(`Timed out: ${description}; status=${session.status}, pending=${session.pending.length}, revision=${session.authoritative?.revision}, notices=${JSON.stringify(notices)}`));
        }, timeout);
        waiters.add(cleanup);
        events.on('state', inspect);
        t.signal.addEventListener('abort', aborted, { once: true });
        if (t.signal.aborted) aborted();
        else inspect();
      });
    },
    dispose() {
      session.disconnect();
      for (const cleanup of [...waiters]) cleanup();
      events.removeAllListeners();
    },
  };
}

async function harness(t) {
  assert.equal(typeof NativeWebSocket, 'function', 'These integration tests require Node 22+ native WebSocket');
  const dataDir = await mkdtemp(path.join(tmpdir(), 'linkweave-client-'));
  const clients = [];
  let app;
  let restoreGlobals = () => {};
  t.after(async () => {
    try {
      for (const client of clients) client.dispose();
      await app?.close();
    } finally {
      restoreGlobals();
      await rm(dataDir, { recursive: true, force: true });
    }
  });
  app = await createApp({ dataDir });
  const origin = `http://127.0.0.1:${app.port}`;
  const local = storage();
  const globals = {
    window: globalThis,
    location: new URL(origin),
    localStorage: local,
    sessionStorage: storage(),
    // Only URL resolution and the browser's same-origin Origin header are adapted.
    // Every request and every WebSocket still crosses a real listening TCP server.
    fetch(resource, init = {}) {
      const resolved = typeof resource === 'string' || resource instanceof URL ? new URL(resource, origin) : resource;
      const headers = new Headers(init.headers);
      headers.set('Origin', origin);
      return nativeFetch(resolved, { ...init, headers });
    },
  };
  const saved = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  restoreGlobals = () => {
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  };
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  return {
    origin, local,
    client() { const client = observeSession(t); clients.push(client); return client; },
    async serverProject(token, projectId) {
      const response = await nativeFetch(`${origin}/api/projects/${projectId}`, { headers: { Authorization: `Bearer ${token}`, Origin: origin } });
      assert.equal(response.status, 200);
      return (await response.json()).project;
    },
  };
}

async function createPair(h, { rejectWrongPassword = false } = {}) {
  const a = h.client();
  const b = h.client();
  const created = await a.session.create({ name: '客户端集成项目', password: PASSWORD, nickname: '小林', documents: documents() });
  await a.until(() => a.session.status === 'synced', 'creator receives its authenticated snapshot');
  if (rejectWrongPassword) {
    await assert.rejects(b.session.join({ projectId: created.project.id, password: 'incorrect-password', nickname: '小周' }), /密码/);
    assert.equal(b.session.room, null);
    assert.equal(b.session.socket, null);
  }
  await b.session.join({ projectId: ` ${created.project.id.toLowerCase()} `, password: PASSWORD, nickname: '小周' });
  await Promise.all([
    a.until(() => a.session.status === 'synced' && a.session.peers.length === 2, 'creator sees both connected peers'),
    b.until(() => b.session.status === 'synced' && b.session.peers.length === 2, 'joiner receives its authenticated snapshot'),
  ]);
  return { a, b, projectId: created.project.id };
}

test('real ProjectSession create/join, presence and concurrent independent edits converge with drained queues', { timeout: 5000, concurrency: false }, async t => {
  const h = await harness(t);
  const { a, b, projectId } = await createPair(h, { rejectWrongPassword: true });
  assert.ok(a.session.socket instanceof NativeWebSocket);
  assert.ok(b.session.socket instanceof NativeWebSocket);
  assert.deepEqual(new Set(a.session.peers.map(peer => peer.clientId)), new Set([a.session.room.clientId, b.session.room.clientId]));
  assert.deepEqual(new Set(b.session.peers.map(peer => peer.nickname)), new Set(['小林', '小周']));
  a.session.sendPresence({ docId: 'diagram', cursor: { x: 43, y: 77 }, selection: ['node_a'] });
  await b.until(() => b.session.peers.some(peer => peer.clientId === a.session.room.clientId && peer.cursor?.x === 43), 'peer receives the real cursor');
  assert.deepEqual(b.session.peers.find(peer => peer.clientId === a.session.room.clientId).selection, ['node_a']);

  a.session.commit([nodePatch('node_a', '甲的并发修改')]);
  b.session.commit([nodePatch('node_b', '乙的并发修改')]);
  await Promise.all([a, b].map(client => client.until(
    () => client.session.authoritative.revision >= 2 && client.session.pending.length === 0 && client.session.status === 'synced',
    'both concurrent changes are acknowledged and merged',
  )));
  for (const client of [a, b]) {
    assert.equal(client.session.authoritative.revision, 2);
    assert.deepEqual(client.session.project.documents[0].graph.nodes.map(node => node.label), ['甲的并发修改', '乙的并发修改']);
    assert.equal(client.session.inflight, null);
    assert.deepEqual(JSON.parse(h.local.getItem(client.session.pendingKey)), []);
    assert.deepEqual(client.notices.filter(notice => notice.type === 'error'), []);
  }
  const authoritative = await h.serverProject(a.session.room.token, projectId);
  assert.deepEqual(authoritative.documents[0].graph.nodes.map(node => node.label), ['甲的并发修改', '乙的并发修改']);
  assert.equal(authoritative.revision, 2);
});

test('a real source replacement acknowledgement retains its recovery context and queued predecessor/successor edits', { timeout: 5000, concurrency: false }, async t => {
  const h = await harness(t);
  const { a, b } = await createPair(h);
  a.session.commit([{ kind: 'nodes:move', docId: 'diagram', positions: [{ id: 'node_a', x: 125, y: 75 }] }]);
  const graph = structuredClone(a.session.project.documents[0].graph);
  graph.nodes[0].label = '源码修改';
  const source = 'flowchart LR\n  node_a["源码修改"]\n  node_b["乙"]';
  const context = { kind: 'source-draft', docId: 'diagram', draft: { text: source, base: 'draft-v1', pending: true } };
  a.session.commit([
    { kind: 'doc:update', docId: 'diagram', patch: { mode: 'graph' } },
    { kind: 'graph:replace', docId: 'diagram', graph },
    { kind: 'doc:update', docId: 'diagram', patch: { source } },
  ], context);
  a.session.commit([nodePatch('node_b', '保留后续编辑')]);
  assert.equal(a.session.pending.length, 3, 'all three operations must first enter the real client queue');
  assert.deepEqual(JSON.parse(h.local.getItem(a.session.pendingKey))[1].context, context);
  await Promise.all([
    a.until(() => a.session.pending.length === 0 && a.session.status === 'synced' && a.outcomes.length === 3, 'all queued operations receive their own acknowledgement'),
    b.until(() => b.session.authoritative.revision >= 3, 'the second client receives the final replacement and follow-up edit'),
  ]);
  assert.deepEqual(a.outcomes.map(outcome => outcome.status), ['ack', 'ack', 'ack']);
  assert.equal(new Set(a.outcomes.map(outcome => outcome.opId)).size, 3);
  assert.deepEqual(a.outcomes.find(outcome => outcome.context?.kind === 'source-draft').context, context);
  for (const client of [a, b]) {
    const current = client.session.project.documents[0];
    assert.equal(client.session.authoritative.revision, 3);
    assert.equal(current.graph.nodes[0].x, 125);
    assert.equal(current.graph.nodes[0].y, 75);
    assert.deepEqual(current.graph.nodes.map(node => node.label), ['源码修改', '保留后续编辑']);
    assert.equal(current.source, source);
    assert.deepEqual(client.notices.filter(notice => notice.type === 'error'), []);
  }
  assert.equal(a.session.inflight, null);
  assert.deepEqual(JSON.parse(h.local.getItem(a.session.pendingKey)), []);
});

test('a disconnected real ProjectSession automatically reconnects and receives edits made while it was offline', { timeout: 5000, concurrency: false }, async t => {
  const h = await harness(t);
  const { a, b } = await createPair(h);
  const previousSocket = a.session.socket;
  const previousSnapshots = a.changes.filter(change => change.origin === 'snapshot').length;
  const reconnecting = a.until(() => a.session.status === 'reconnecting', 'closed socket enters the real reconnect path');
  previousSocket.close();
  await Promise.all([reconnecting, b.until(() => b.session.peers.length === 1, 'the disconnected peer leaves room presence')]);
  assert.equal(a.session.socket, previousSocket);
  assert.equal(previousSocket.readyState, NativeWebSocket.CLOSED);
  b.session.commit([nodePatch('node_b', '断线期间的修改')]);
  await b.until(() => b.session.pending.length === 0 && b.session.authoritative.revision === 1, 'the online client saves its edit');
  await Promise.all([
    a.until(() => a.session.socket !== previousSocket && a.session.status === 'synced' && a.session.authoritative.revision === 1, 'automatic reconnect receives a new authenticated snapshot'),
    b.until(() => b.session.peers.length === 2, 'the reconnected client returns to genuine presence'),
  ]);
  assert.equal(a.session.project.documents[0].graph.nodes[1].label, '断线期间的修改');
  assert.equal(a.changes.filter(change => change.origin === 'snapshot').length, previousSnapshots + 1);
  assert.equal(a.session.socket.readyState, NativeWebSocket.OPEN);
  assert.equal(a.session.pending.length, 0);
  assert.equal(a.session.inflight, null);
  assert.deepEqual(a.notices.filter(notice => notice.type === 'error'), []);
});
