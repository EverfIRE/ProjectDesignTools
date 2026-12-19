import test from 'node:test';
import { fixtureLink } from './helpers/filesystem.js';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, readdir, rename, rm } from 'node:fs/promises';
import { tmpdir, hostname } from 'node:os';
import path from 'node:path';
import {projectRecordPath} from '../server/project-paths.js';
import http from 'node:http';
import https from 'node:https';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';

const implementation = await import('../server/index.js').catch(error => {
  if (error.code === 'ERR_MODULE_NOT_FOUND') return {};
  throw error;
});
const { createApp } = implementation;
const behavior = (name, fn) => test(name, { skip: typeof createApp !== 'function' }, fn);
const password = 'example-password-不会落盘';

function documents() {
  return [{ id: 'd_1', name: '设计', mode: 'graph', source: '', graph: {
    direction: 'LR', groups: [], edges: [], nodes: [
      { id: 'n_a', label: '原始甲', x: 0, y: 0, width: 180, height: 72, shape: 'rounded', color: 'mint' },
      { id: 'n_b', label: '原始乙', x: 300, y: 0, width: 180, height: 72, shape: 'rect', color: 'blue' },
    ],
  } }];
}

class Peer {
  constructor(socket) {
    this.socket = socket;
    this.messages = [];
    this.waiters = [];
    socket.on('message', buffer => {
      const message = JSON.parse(buffer.toString());
      const index = this.waiters.findIndex(waiter => waiter.matches(message));
      if (index < 0) this.messages.push(message);
      else this.waiters.splice(index, 1)[0].resolve(message);
    });
    socket.on('error', () => {});
  }
  send(message) { this.socket.send(JSON.stringify(message)); }
  next(type, predicate = () => true, timeout = 3000) {
    const matches = message => message.type === type && predicate(message);
    const index = this.messages.findIndex(matches);
    if (index >= 0) return Promise.resolve(this.messages.splice(index, 1)[0]);
    return new Promise((resolve, reject) => {
      const waiter = { matches, resolve: value => { clearTimeout(timer); resolve(value); } };
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter(item => item !== waiter);
        reject(new Error(`Timed out waiting for ${type}`));
      }, timeout);
      this.waiters.push(waiter);
    });
  }
  async close() {
    if (this.socket.readyState === WebSocket.CLOSED) return;
    const closed = once(this.socket, 'close');
    this.socket.close();
    await closed;
  }
}

async function harness(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'linkweave-'));
  const dataDir = path.join(root, 'data');
  const publicDir = path.join(root, 'public');
  await mkdir(publicDir);
  await writeFile(path.join(publicDir, 'index.html'), '<!doctype html><title>LinkWeave</title>');
  let app = await createApp({ dataDir, publicDir });
  t.after(async () => { await app.close(); await rm(root, { recursive: true, force: true }); });
  return {
    root, dataDir, publicDir,
    get app() { return app; },
    get url() { return `http://127.0.0.1:${app.port}`; },
    async restart() { await app.close(); app = await createApp({ dataDir, publicDir }); },
    async api(route, body, token, headers = {}) {
      const response = await fetch(`${this.url}${route}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return { status: response.status, data: await response.json() };
    },
    async create(name = '团队项目') {
      const result = await this.api('/api/projects', { name, password, nickname: '小林', documents: documents() });
      assert.equal(result.status, 201);
      return result.data;
    },
    async join(session, nickname = '小周') {
      const result = await this.api(`/api/projects/${session.project.id}/join`, { password, nickname });
      assert.equal(result.status, 200);
      return result.data;
    },
    async rawPeer() {
      const socket = new WebSocket(`${this.url.replace('http:', 'ws:')}/ws`, { origin: this.url });
      const peer = new Peer(socket);
      await once(socket, 'open');
      return peer;
    },
    async peer(session) {
      const peer = await this.rawPeer();
      peer.send({ type: 'hello', projectId: session.project.id, token: session.token, clientId: session.clientId });
      peer.snapshot = await peer.next('snapshot');
      return peer;
    },
  };
}

function change(id, label) { return { kind: 'node:update', docId: 'd_1', id, patch: { label } }; }
function operation(peer, opId, ops, baseRevision = 0) { peer.send({ type: 'op', opId, ops, baseRevision }); }

test('the HTTP and WebSocket application factory is exported', () => {
  assert.equal(typeof createApp, 'function', 'a testable real application factory must exist');
});

behavior('password protected rooms require project-scoped bearer tokens and store only salted hashes', async t => {
  const h = await harness(t);
  assert.equal((await h.api('/api/health')).data.ok, true);
  assert.equal((await h.api('/api/projects', { name: '短密码', password: '123', nickname: '甲' })).status, 400);
  const first = await h.create();
  const second = await h.create('另一个项目');
  assert.equal((await h.api(`/api/projects/${first.project.id}`)).status, 401);
  assert.equal((await h.api(`/api/projects/${first.project.id}`, undefined, second.token)).status, 403);
  assert.equal((await h.api(`/api/projects/${first.project.id}/join`, { password: 'wrong-password', nickname: '坏密码' })).status, 401);
  const joined = await h.join(first);
  assert.notEqual(joined.token, first.token);
  assert.notEqual(joined.clientId, first.clientId);
  assert.equal(joined.nickname, '小周');
  assert.equal((await h.api(`/api/projects/${first.project.id}`, undefined, joined.token)).data.project.name, '团队项目');
  const disk1 = await readFile(projectRecordPath(h.dataDir, first.project.id), 'utf8');
  const disk2 = await readFile(projectRecordPath(h.dataDir, second.project.id), 'utf8');
  assert.equal(disk1.includes(password), false);
  assert.equal(disk1.includes(first.token), false);
  assert.notEqual(JSON.parse(disk1).password.salt, JSON.parse(disk2).password.salt);
});

behavior('two real WebSocket clients merge simultaneous edits and another room receives none', async t => {
  const h = await harness(t);
  const first = await h.create();
  const second = await h.join(first);
  const other = await h.create('隔离空间');
  const [a, b, outsider] = await Promise.all([h.peer(first), h.peer(second), h.peer(other)]);
  operation(a, 'edit_a', [change('n_a', '甲的新内容')]);
  operation(b, 'edit_b', [change('n_b', '乙的新内容')]);
  const [aFinal, bFinal] = await Promise.all([
    a.next('update', m => m.project.revision === 2), b.next('update', m => m.project.revision === 2),
  ]);
  for (const update of [aFinal, bFinal]) assert.deepEqual(update.project.documents[0].graph.nodes.map(n => n.label), ['甲的新内容', '乙的新内容']);
  assert.equal(JSON.parse(await readFile(projectRecordPath(h.dataDir, first.project.id), 'utf8')).project.revision, 2);
  await assert.rejects(outsider.next('update', () => true, 100), /Timed out/);
  assert.equal((await h.api(`/api/projects/${other.project.id}`, undefined, other.token)).data.project.revision, 0);
});

behavior('stale full graph and source replacement return the current project without overwriting peers', async t => {
  const h = await harness(t);
  const session = await h.create();
  const peer = await h.peer(session);
  operation(peer, 'fresh_edit', [change('n_a', '不能覆盖')]);
  await peer.next('update');
  operation(peer, 'stale_graph', [{ kind: 'graph:replace', docId: 'd_1', graph: documents()[0].graph }]);
  const graphError = await peer.next('error', m => m.opId === 'stale_graph');
  assert.equal(graphError.code, 'STALE_REVISION');
  assert.equal(graphError.project.documents[0].graph.nodes[0].label, '不能覆盖');
  operation(peer, 'stale_source', [{ kind: 'doc:update', docId: 'd_1', patch: { source: 'flowchart LR\nA-->B' } }]);
  assert.equal((await peer.next('error', m => m.opId === 'stale_source')).code, 'STALE_REVISION');
  assert.equal((await h.api(`/api/projects/${session.project.id}`, undefined, session.token)).data.project.revision, 1);
});

behavior('a rejected batch changes neither memory nor durable state', async t => {
  const h = await harness(t);
  const session = await h.create();
  const peer = await h.peer(session);
  operation(peer, 'invalid_batch', [change('n_a', '不可保存'), {
    kind: 'edge:add', docId: 'd_1', edge: { id: 'e_bad', source: 'n_a', target: 'deleted', label: '', direction: 'forward', style: 'solid' },
  }]);
  assert.equal((await peer.next('error')).code, 'INVALID_OPERATION');
  const disk = JSON.parse(await readFile(projectRecordPath(h.dataDir, session.project.id), 'utf8'));
  assert.equal(disk.project.revision, 0);
  assert.equal(disk.project.documents[0].graph.nodes[0].label, '原始甲');
  assert.equal((await h.api(`/api/projects/${session.project.id}`, undefined, session.token)).data.project.revision, 0);
});

behavior('reconnect snapshots include committed operation IDs and duplicate replay is acknowledged only once', async t => {
  const h = await harness(t);
  const session = await h.create();
  const first = await h.peer(session);
  const add = { kind: 'node:add', docId: 'd_1', node: { ...documents()[0].graph.nodes[0], id: 'n_new', label: '只添加一次' } };
  operation(first, 'reconnect_op', [add]);
  await first.next('update');
  await first.close();
  const again = await h.peer(session);
  assert.ok(again.snapshot.recentOpIds.includes('reconnect_op'));
  operation(again, 'reconnect_op', [add]);
  const replay = await again.next('update', m => m.opId === 'reconnect_op');
  assert.equal(replay.project.revision, 1);
  assert.equal(replay.project.documents[0].graph.nodes.filter(n => n.id === 'n_new').length, 1);
  const disk = JSON.parse(await readFile(projectRecordPath(h.dataDir, session.project.id), 'utf8'));
  assert.ok(disk.appliedOperations.some(op => op.opId === 'reconnect_op'));
});

behavior('presence consists of actual connections, carries cursors, and reconnect replaces a duplicate client', async t => {
  const h = await harness(t);
  const first = await h.create();
  const second = await h.join(first);
  const a = await h.peer(first);
  const b = await h.peer(second);
  assert.equal(b.snapshot.peers.length, 2);
  b.send({ type: 'presence', docId: 'd_1', cursor: { x: 42, y: 68 }, selection: ['n_b'] });
  const presence = await a.next('peers', m => m.peers.some(p => p.clientId === second.clientId && p.cursor?.x === 42));
  assert.deepEqual(presence.peers.find(p => p.clientId === second.clientId).selection, ['n_b']);
  const oldClosed = once(b.socket, 'close');
  const reconnected = await h.peer(second);
  await oldClosed;
  assert.equal(reconnected.snapshot.peers.filter(p => p.clientId === second.clientId).length, 1);
  await reconnected.close();
  const departed = await a.next('peers', m => m.peers.length === 1);
  assert.equal(departed.peers[0].clientId, first.clientId);
});

behavior('acknowledged state and backups survive restart while ephemeral tokens expire', async t => {
  const h = await harness(t);
  const session = await h.create();
  const peer = await h.peer(session);
  operation(peer, 'durable_edit', [change('n_b', '重启后依然在')]);
  await peer.next('update');
  await h.restart();
  assert.equal((await h.api(`/api/projects/${session.project.id}`, undefined, session.token)).status, 401);
  const joined = await h.join(session);
  assert.equal(joined.project.revision, 1);
  assert.equal(joined.project.documents[0].graph.nodes[1].label, '重启后依然在');
  const backups = await readdir(path.join(h.dataDir, 'backups'));
  const saved = backups.find(name => name.startsWith(session.project.id));
  assert.ok(saved);
  const previous = JSON.parse(await readFile(path.join(h.dataDir, 'backups', saved), 'utf8'));
  assert.equal(previous.project.revision, 0);
});

behavior('cross-origin requests, URL tokens and unauthenticated WebSocket room access are blocked', async t => {
  const h = await harness(t);
  const session = await h.create();
  assert.equal((await h.api('/api/projects', { name: 'CSRF', password, nickname: '陌生人' }, undefined, { Origin: 'https://evil.example' })).status, 403);
  const blocked = (url, origin) => new Promise((resolve, reject) => {
    const socket = new WebSocket(url, { origin });
    socket.on('unexpected-response', (request, response) => { resolve(response.statusCode); response.resume(); request.destroy(); });
    socket.on('open', () => { socket.close(); reject(new Error('unexpected upgrade')); });
    socket.on('error', () => {});
  });
  const ws = h.url.replace('http:', 'ws:');
  assert.equal(await blocked(`${ws}/ws`, 'https://evil.example'), 403);
  assert.equal(await blocked(`${ws}/ws?token=secret`, h.url), 400);
  const peer = await h.rawPeer();
  const closed = once(peer.socket, 'close');
  peer.send({ type: 'hello', projectId: session.project.id, token: 'wrong-token', clientId: session.clientId });
  const error = await peer.next('error');
  assert.match(error.code, /AUTH|TOKEN|SESSION/);
  assert.equal((await closed)[0], 4001);
  const other = await h.create('第二个房间');
  const wrongRoom = await h.rawPeer();
  wrongRoom.send({ type: 'hello', projectId: other.project.id, token: session.token, clientId: session.clientId });
  assert.equal((await wrongRoom.next('error')).code, 'AUTH_FORBIDDEN');
});

behavior('the first WebSocket message must authenticate the exact server-issued client ID', async t => {
  const h = await harness(t);
  const session = await h.create();
  const peer = await h.rawPeer();
  const received = once(peer.socket, 'message');
  peer.send({ type: 'hello', projectId: session.project.id, token: session.token });
  const first = JSON.parse((await received)[0].toString());
  assert.equal(first.type, 'error', 'an omitted client ID must not authorize a connection');
});

behavior('static files cannot escape publicDir through encoding or symlinks', async t => {
  const h = await harness(t);
  await writeFile(path.join(h.root, 'secret.txt'), 'private-data-must-not-leak');
  const linked=await fixtureLink(t,path.join(h.root,'secret.txt'),path.join(h.publicDir,'leak.txt'),{label:'static file symbolic-link rejection'});
  assert.equal((await fetch(h.url)).status, 200);
  for (const route of ['/%2e%2e%2fsecret.txt', ...(linked?['/leak.txt']:[]), '/%00', '/.hidden']) {
    const response = await fetch(`${h.url}${route}`);
    assert.ok(response.status >= 400);
    assert.equal((await response.text()).includes('private-data-must-not-leak'), false);
  }
});

behavior('malformed and oversized JSON bodies, excessive auth attempts and oversized WebSocket frames are rejected', async t => {
  const h = await harness(t);
  const session = await h.create();
  const malformed = await fetch(`${h.url}/api/projects`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{broken' });
  assert.equal(malformed.status, 400);
  const oversized = await fetch(`${h.url}/api/projects`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: ' '.repeat(8 * 1024 * 1024 + 1) });
  assert.equal(oversized.status, 413);
  const attempts = await Promise.all(Array.from({ length: 36 }, () => h.api(`/api/projects/${session.project.id}/join`, { password: 'wrong-password', nickname: '访客' })));
  assert.ok(attempts.some(attempt => attempt.status === 429));
  const peer = await h.peer(session);
  const closed = once(peer.socket, 'close');
  peer.socket.send(' '.repeat(2 * 1024 * 1024 + 1));
  assert.equal((await closed)[0], 1009);
});

behavior('chunked oversized requests receive a clear 413 response instead of a dropped connection', async t => {
  const h = await harness(t);
  const status = await new Promise((resolve, reject) => {
    const request = http.request(`${h.url}/api/projects`, { method: 'POST', headers: { 'Content-Type': 'application/json' } }, response => {
      response.resume(); resolve(response.statusCode);
    });
    request.on('error', reject);
    for (let index = 0; index < 129; index++) request.write(' '.repeat(65536));
    request.end();
  });
  assert.equal(status, 413);
});

behavior('failed disk persistence rejects the operation without publishing uncommitted state', async t => {
  const h = await harness(t);
  const session = await h.create();
  const peer = await h.peer(session);
  const primary = projectRecordPath(h.dataDir, session.project.id);
  await rename(primary, `${primary}.saved`);
  await mkdir(primary);
  operation(peer, 'failed_disk', [change('n_a', '不能假装保存')]);
  const error = await peer.next('error');
  assert.equal(error.code, 'STORAGE_ERROR');
  const state = (await h.api(`/api/projects/${session.project.id}`, undefined, session.token)).data.project;
  assert.equal(state.revision, 0);
  assert.equal(state.documents[0].graph.nodes[0].label, '原始甲');
  await rm(primary, { recursive: true });
  await rename(`${primary}.saved`, primary);
});

behavior('startup refuses corrupt existing data and a second writer cannot share the directory', async t => {
  const h = await harness(t);
  const session = await h.create();
  await assert.rejects(createApp({ dataDir: h.dataDir, publicDir: h.publicDir }), /使用|锁|lock/i);
  await h.app.close();
  const primary = projectRecordPath(h.dataDir, session.project.id);
  await writeFile(primary, '{invalid-json-that-must-be-preserved');
  await assert.rejects(createApp({ dataDir: h.dataDir, publicDir: h.publicDir }), /损坏|读取|invalid|parse/i);
  assert.equal(await readFile(primary, 'utf8'), '{invalid-json-that-must-be-preserved');
});

behavior('simultaneous recovery from a dead-process lock admits only one writer', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'linkweave-lock-'));
  const applications = [];
  t.after(async () => {
    await Promise.all(applications.map(app => app.close()));
    await rm(root, { recursive: true, force: true });
  });
  await writeFile(path.join(root, '.linkweave.lock'), JSON.stringify({ pid: 2147483647, host: hostname(), nonce: 'stale' }));
  const attempts = await Promise.allSettled(Array.from({ length: 12 }, () => createApp({ dataDir: root })));
  for (const result of attempts) if (result.status === 'fulfilled') applications.push(result.value);
  assert.equal(applications.length, 1, 'stale lock recovery must not let two servers write the same files');
});

behavior('CLI defaults to trusted HTTPS and WSS and accepts preview arguments', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'linkweave-cli-'));
  const selectedDirectory = path.join(root,'工作空间 data=部署');
  const envDirectory = path.join(root,'unused-data');
  const child = spawn(process.execPath, ['server/index.js', '--port', '0', '--host', '127.0.0.1', '--strictPort',`--data-dir=${selectedDirectory}`], {
    cwd: new URL('..', import.meta.url), env: { ...process.env, PORT: '65432', DATA_DIR:envDirectory,
      WENSHU_HTTP: '', WENSHU_TLS_CERT: '', WENSHU_TLS_KEY: '' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(async () => {
    if (child.exitCode === null) { child.kill('SIGTERM'); await once(child, 'exit'); }
    await rm(root, { recursive: true, force: true });
  });
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('CLI did not start')), 5000);
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', data => {
      stdout += data;
      const found = stdout.match(/https:\/\/127\.0\.0\.1:(\d+)/);
      if (found) { clearTimeout(timer); resolve(found[0]); }
    });
    child.stderr.on('data', data => { stderr += data; });
    child.once('exit', () => { clearTimeout(timer); reject(new Error(`CLI exited: ${stderr}`)); });
  });
  assert.notEqual(new URL(url).port, '65432');
  const ca = await readFile(path.join(selectedDirectory,'.tls','local-ca.crt'));
  await assert.rejects(readdir(envDirectory), {code:'ENOENT'});
  const health = await new Promise((resolve, reject) => {
    https.get(`${url}/api/health`, { ca }, async response => {
      try {
        assert.equal(response.statusCode, 200);
        assert.equal(response.socket.authorized, true);
        resolve(JSON.parse(await response.toArray().then(chunks => Buffer.concat(chunks))));
      } catch (error) { reject(error); }
    }).once('error', reject);
  });
  assert.equal(health.ok, true);
  const ws = new WebSocket(url.replace('https:', 'wss:') + '/ws', { ca, origin: url });
  t.after(() => ws.terminate());
  await once(ws, 'open');
  ws.close();
});

behavior('the server rejects a data directory under the public web root before writing any private files', async t => {
  const root=await mkdtemp(path.join(tmpdir(),'wenshu-public-data-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const publicDir=path.join(root,'web');
  const dataDir=path.join(publicDir,'private-data');
  await mkdir(publicDir);
  await assert.rejects(createApp({dataDir,publicDir}), /数据目录不能位于网页的静态目录中/);
  assert.deepEqual(await readdir(dataDir),[]);
});

behavior('the directory prompt exits without starting a deployment when there is no interactive terminal', async t => {
  const root=await mkdtemp(path.join(tmpdir(),'wenshu-cli-prompt-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const dataDir=path.join(root,'not-created');
  const child=spawn(process.execPath,['server/index.js','--choose-data-dir','--data-dir',dataDir],{
    cwd:new URL('..',import.meta.url),stdio:['ignore','ignore','pipe'],
  });
  t.after(()=>{if(child.exitCode===null&&child.signalCode===null)child.kill('SIGTERM');});
  let stderr='';
  child.stderr.setEncoding('utf8').on('data',chunk=>{stderr+=chunk;});
  const [code]=await once(child,'close');
  assert.equal(code,1);
  assert.match(stderr,/需要交互式终端/);
  await assert.rejects(readdir(dataDir),{code:'ENOENT'});
});

behavior('project validation modules bypass old caches and the authenticated socket reports the running capabilities',async t=>{
  const h=await harness(t),session=await h.create();
  const {version}=(await h.api('/api/health')).data;
  await mkdir(path.join(h.publicDir,'core'));
  for (const name of ['app-version','project-capabilities','operations','smart-document']) {
    const relative='/core/'+name+'.js',url=h.url+relative;
    await writeFile(path.join(h.publicDir,relative),'// '+name);
    const initial=await fetch(url,{method:'HEAD'});
    assert.equal(initial.status,200);
    assert.equal(initial.headers.get('cache-control'),'no-store');
    const tag=initial.headers.get('etag');
    assert.ok(tag.includes(version));
    const again=await fetch(url,{headers:{'If-None-Match':tag}});
    assert.equal(again.status,200);
    assert.equal(await again.text(),'// '+name);
  }
  const other=await fetch(h.url+'/',{method:'HEAD'});
  assert.equal((await fetch(h.url+'/',{headers:{'If-None-Match':other.headers.get('etag')}})).status,304);
  const peer=await h.rawPeer();
  try{
    peer.send({type:'hello',projectId:session.project.id,token:session.token,clientId:session.clientId,requestProjectCapabilities:true});
    const {projectCapabilities}=await peer.next('snapshot');
    assert.equal(projectCapabilities.version,version);
    for(const name of ['pdf','flow','flowPositions','aiRules'])assert.ok(projectCapabilities.features.includes(name));
  }finally{await peer.close();}
});
