import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {projectRecordPath} from '../server/project-paths.js';
import { once } from 'node:events';
import http from 'node:http';
import WebSocket from 'ws';
import { createApp } from '../server/app.js';

async function fixture(t, options = {}) {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'wenshu-access-'));
  let app = await createApp({ dataDir, ...options });
  const api = async (suffix, { method = 'GET', token, body } = {}) => {
    const response = await fetch(`http://127.0.0.1:${app.port}/api${suffix}`, {
      method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return { status: response.status, body: await response.json() };
  };
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  return { api, dataDir, get app() { return app; }, async restart() { await app.close(); app = await createApp({ dataDir, ...options }); },
    async create(accessMode, extra = {}) { const result = await api('/projects', { method: 'POST', body: { name: '权限项目', nickname: '编辑者', accessMode, ...extra } }); assert.equal(result.status, 201, JSON.stringify(result.body)); return result.body; },
    async join(id, extra = {}) { return api(`/projects/${id}/join`, { method: 'POST', body: { nickname: '访客', ...extra } }); },
    async policy(session, accessMode, extra = {}) { return api(`/projects/${session.project.id}/access`, { method: 'PUT', token: session.token, body: { expectedRevision: session.project.revision, accessMode, ...extra } }); },
  };
}

test('explicit open and public-read policies issue real sessions with the least requested role', async t => {
  const f = await fixture(t);
  const open = await f.create('open');
  assert.equal(open.access.mode, 'open');
  const openJoin = await f.join(open.project.id);
  assert.equal(openJoin.status, 200); assert.equal(openJoin.body.role, 'editor');
  const read = await f.create('public-read', { password: 'editor-secret' });
  const visitor = await f.join(read.project.id);
  assert.equal(visitor.status, 200); assert.equal(visitor.body.role, 'reader');
  assert.equal((await f.join(read.project.id, { role: 'editor' })).status, 400);
  assert.equal((await f.join(read.project.id, { role: 'editor', password: 'wrong-password' })).status, 401);
  assert.equal((await f.join(read.project.id, { role: 'editor', password: 'editor-secret' })).status, 200);
  const denied = await f.api(`/v1/projects/${read.project.id}/actions`, { method: 'POST', token: visitor.body.token, body: { requestId: 'reader-write', expectedRevision: 0, action: 'project.rename', args: { name: '不应修改' } } });
  assert.equal(denied.status, 403); assert.equal(denied.body.code, 'READ_ONLY');
  const publicInfo = await f.api(`/v1/projects/${read.project.id}/access`);
  assert.deepEqual(publicInfo.body.access, { mode: 'public-read', hasEditorPassword: true, hasReaderPassword: false });
  const workspace = await f.api('/workspace');
  assert.ok(workspace.body.projects.some(p => p.id === read.project.id && p.access.mode === 'public-read'));
  assert.doesNotMatch(JSON.stringify([workspace.body, publicInfo.body, open]), /"(?:hash|salt|readerPassword|password)"/);
});

test('missing legacy metadata stays protected while explicit open survives restart', async t => {
  const f = await fixture(t);
  const legacy = await f.create(undefined, { password: 'legacy-secret', readerPassword: 'reader-secret' });
  const open = await f.create('open');
  const filename = projectRecordPath(f.dataDir, legacy.project.id);
  const saved = JSON.parse(await readFile(filename, 'utf8')); delete saved.accessMode; delete saved.accessRevision;
  await writeFile(filename, JSON.stringify(saved));
  await f.restart();
  assert.equal((await f.join(legacy.project.id)).status, 400);
  assert.equal((await f.join(legacy.project.id, { role: 'reader', password: 'reader-secret' })).status, 200);
  assert.equal((await f.join(legacy.project.id, { password: 'legacy-secret' })).status, 200);
  assert.equal((await f.join(open.project.id)).status, 200);
  assert.equal((await f.api(`/projects/${legacy.project.id}/access`)).body.access.mode, 'protected');
});

test('tightening open access revokes HTTP, websocket and export ticket access and returns a fresh editor session', async t => {
  const f = await fixture(t); const owner = await f.create('open');
  const outsider = (await f.join(owner.project.id)).body;
  const socket = new WebSocket(`ws://127.0.0.1:${f.app.port}/ws`); t.after(() => socket.terminate());
  await once(socket, 'open');
  socket.send(JSON.stringify({ type: 'hello', projectId: owner.project.id, token: outsider.token, clientId: outsider.clientId }));
  await once(socket, 'message');
  const closed = once(socket, 'close');
  const ticket = await f.api(`/projects/${owner.project.id}/export-ticket`, { method: 'POST', token: outsider.token });
  assert.equal(ticket.status, 201);
  const changed = await f.policy(owner, 'protected', { password: 'new-editor-secret', readerPassword: 'new-reader-secret' });
  assert.equal(changed.status, 200, JSON.stringify(changed.body));
  assert.equal(changed.body.project.revision, 1); assert.notEqual(changed.body.token, owner.token);
  assert.equal((await closed)[0], 4001);
  for (const token of [owner.token, outsider.token]) assert.equal((await f.api(`/projects/${owner.project.id}`, { token })).status, 401);
  assert.equal((await f.api(`/projects/${owner.project.id}`, { token: changed.body.token })).status, 200);
  const expiredTicket = await fetch(`http://127.0.0.1:${f.app.port}${ticket.body.url}`);
  assert.notEqual(expiredTicket.status, 200);
  assert.equal((await f.join(owner.project.id)).status, 400);
  assert.equal((await f.join(owner.project.id, { password: 'new-editor-secret' })).status, 200);
  assert.equal((await f.join(owner.project.id, { role: 'reader', password: 'new-reader-secret' })).status, 200);
});

test('policy updates preserve existing passwords, reject stale revisions and never expose hashes', async t => {
  const f = await fixture(t); const owner = await f.create('protected', { password: 'original-secret', readerPassword: 'reader-secret' });
  const changed = await f.policy(owner, 'public-read'); assert.equal(changed.status, 200);
  assert.equal((await f.join(owner.project.id, { role: 'editor', password: 'original-secret' })).status, 200);
  const back = await f.policy(changed.body, 'protected'); assert.equal(back.status, 200);
  assert.equal((await f.join(owner.project.id, { role: 'reader', password: 'reader-secret' })).status, 401);
  assert.doesNotMatch(JSON.stringify(back.body), /"(?:hash|salt|password|readerPassword)"/);
  const stale = await f.api(`/projects/${owner.project.id}/access`, { method: 'PUT', token: back.body.token, body: { expectedRevision: 0, accessMode: 'open' } });
  assert.equal(stale.status, 409);
});

test('revoked requests cannot return a render captured before the policy changed', async t => {
  let release; let entered;
  const captureEntered = new Promise(resolve => { entered = resolve; });
  const renderer = { async capture() { entered(); await new Promise(resolve => { release = resolve; }); return { layout: { secret: true } }; }, async close() {} };
  const f = await fixture(t, { renderer }); const owner = await f.create('open');
  const pending = f.api(`/v1/projects/${owner.project.id}/render/layout`, { method: 'POST', token: owner.token, body: { target: { kind: 'home' } } });
  await captureEntered;
  assert.equal((await f.policy(owner, 'protected', { password: 'new-secret' })).status, 200);
  release(); const result = await pending; assert.equal(result.status, 401); assert.doesNotMatch(JSON.stringify(result.body), /secret/);
});

test('a delayed authenticated action is rejected after access is tightened', async t => {
  const f = await fixture(t); const owner = await f.create('open');
  const body = JSON.stringify({ requestId: 'delayed-write', expectedRevision: 0, action: 'project.rename', args: { name: '旧编辑者写入' } });
  let finish;
  const pending = new Promise((resolve, reject) => {
    const request = http.request({ hostname: '127.0.0.1', port: f.app.port, path: `/api/v1/projects/${owner.project.id}/actions`, method: 'POST', headers: { authorization: `Bearer ${owner.token}`, 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } }, response => { let result = ''; response.on('data', c => { result += c; }); response.on('end', () => resolve({ status: response.statusCode, body: JSON.parse(result) })); });
    request.on('error', reject); request.write(body.slice(0, 1)); finish = () => request.end(body.slice(1));
  });
  const changed = await f.policy(owner, 'protected', { password: 'new-secret' }); assert.equal(changed.status, 200);
  finish(); assert.equal((await pending).status, 401);
  const current = await f.api(`/projects/${owner.project.id}`, { token: changed.body.token }); assert.equal(current.body.project.name, '权限项目');
});
