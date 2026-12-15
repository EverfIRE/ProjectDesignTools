import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import WebSocket from 'ws';
import { createApp } from '../server/app.js';

function message(socket, accept) {
  return new Promise((resolve, reject) => {
    const done = (error, value) => { socket.off('message', receive); socket.off('close', closed); error ? reject(error) : resolve(value); };
    const receive = data => { const value = JSON.parse(String(data)); if (value.type === 'error') done(new Error(value.code)); else if (accept(value)) done(null, value); };
    const closed = code => done(new Error(`WebSocket closed ${code}`));
    socket.on('message', receive); socket.once('close', closed);
  });
}

test('policy revocation only removes the old sockets and tickets while backup cleanup is pending', { timeout: 15000 }, async () => {
  const nativeRm = fs.rm, dataDir = await fs.mkdtemp(path.join(tmpdir(), 'wenshu-access-cleanup-'));
  let release, begin, blocked = false, app, socket;
  const cleanupStarted = new Promise(resolve => { begin = resolve; });
  const cleanupGate = new Promise(resolve => { release = resolve; });
  fs.rm = async (filename, options) => {
    if (!blocked && String(filename).includes('linkweave-export-')) { blocked = true; begin(); await cleanupGate; }
    return nativeRm(filename, options);
  };
  syncBuiltinESMExports();
  try {
    app = await createApp({ dataDir });
    const origin = `http://127.0.0.1:${app.port}`;
    const api = async (suffix, { method = 'GET', token, body } = {}) => {
      const response = await fetch(origin + '/api' + suffix, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
      return { status: response.status, body: await response.json() };
    };
    const owner = (await api('/projects', { method: 'POST', body: { name: '权限项目', nickname: '旧编辑者', accessMode: 'open' } })).body;
    const id = owner.project.id;
    const oldTicket = await api(`/projects/${id}/export-ticket`, { method: 'POST', token: owner.token });
    assert.equal(oldTicket.status, 201);
    const pending = api(`/projects/${id}/access`, { method: 'PUT', token: owner.token, body: { expectedRevision: 0, accessMode: 'public-read', password: 'new-secret' } });
    await cleanupStarted;
    const joined = await api(`/projects/${id}/join`, { method: 'POST', body: { nickname: '新访客' } });
    assert.equal(joined.status, 200); assert.equal(joined.body.role, 'reader');
    socket = new WebSocket(`ws://127.0.0.1:${app.port}/ws`);
    await once(socket, 'open');
    const snapshot = message(socket, value => value.type === 'snapshot');
    socket.send(JSON.stringify({ type: 'hello', projectId: id, token: joined.body.token, clientId: joined.body.clientId }));
    assert.equal((await snapshot).access.mode, 'public-read');
    const newTicketPending = api(`/projects/${id}/export-ticket`, { method: 'POST', token: joined.body.token });
    const presence = message(socket, value => value.type === 'peers' && value.peers.some(peer => peer.clientId === joined.body.clientId && peer.cursor?.x === 432));
    presence.catch(() => {});
    release(); assert.equal((await pending).status, 200);
    socket.send(JSON.stringify({ type: 'presence', cursor: { x: 432, y: 123 } }));
    await presence;
    const newTicket = await newTicketPending; assert.equal(newTicket.status, 201);
    assert.equal((await api(`/projects/${id}`, { token: joined.body.token })).status, 200);
    assert.equal((await api(`/projects/${id}`, { token: owner.token })).status, 401);
    const download = await fetch(origin + newTicket.body.url);
    assert.equal(download.status, 200); assert.ok((await download.arrayBuffer()).byteLength > 0);
    assert.notEqual((await fetch(origin + oldTicket.body.url)).status, 200);
  } finally {
    release(); socket?.terminate(); await app?.close();
    fs.rm = nativeRm; syncBuiltinESMExports(); await nativeRm(dataDir, { recursive: true, force: true });
  }
});

for (const method of ['bearer', 'ticket']) test(`a ${method} ZIP download rechecks access after opening its prepared file`, { timeout: 15000 }, async () => {
  const nativeOpen = fs.open, dataDir = await fs.mkdtemp(path.join(tmpdir(), 'wenshu-access-download-'));
  let app, begin, release;
  const opened = new Promise(resolve => { begin = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  fs.open = async (filename, ...args) => {
    if (args[0] === 'r' && String(filename).includes('linkweave-export-') && String(filename).endsWith('project.zip')) { begin(); await gate; }
    return nativeOpen(filename, ...args);
  };
  syncBuiltinESMExports();
  try {
    app = await createApp({ dataDir }); const origin = `http://127.0.0.1:${app.port}`;
    const create = await fetch(origin + '/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: '权限项目', nickname: '编辑者', accessMode: 'open' }) });
    const owner = await create.json(), id = owner.project.id;
    const headers = { authorization: 'Bearer ' + owner.token };
    let url = `/api/projects/${id}/export`;
    if (method === 'ticket') {
      const ticket = await fetch(origin + `/api/projects/${id}/export-ticket`, { method: 'POST', headers });
      assert.equal(ticket.status, 201); url = (await ticket.json()).url;
    }
    const download = fetch(origin + url, method === 'bearer' ? { headers } : {});
    await opened;
    const changed = await fetch(origin + `/api/projects/${id}/access`, { method: 'PUT', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ expectedRevision: 0, accessMode: 'protected', password: 'new-secret' }) });
    assert.equal(changed.status, 200); await changed.json();
    release(); const response = await download;
    assert.equal(response.status, 401); assert.equal((await response.json()).code, 'AUTH_REQUIRED');
  } finally {
    release(); await app?.close(); fs.open = nativeOpen; syncBuiltinESMExports(); await fs.rm(dataDir, { recursive: true, force: true });
  }
});
