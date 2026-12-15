import test from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp } from '../server/app.js';

async function fixture(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'luojian-resume-'));
  const dataDir = path.join(root, 'original');
  let app;
  t.after(async () => {
    await app?.close();
    await rm(root, { recursive: true, force: true });
  });
  async function restart({ copy = false } = {}) {
    await app?.close();
    const directory = copy ? path.join(root, 'copy') : dataDir;
    if (copy) await cp(dataDir, directory, { recursive: true });
    app = await createApp({ dataDir: directory });
  }
  await restart();
  async function api(route, { method = 'POST', token, body, browser = true } = {}) {
    const headers = {};
    if (token) headers.authorization = 'Bearer ' + token;
    if (browser) headers['X-WenShu-Resume'] = '1';
    if (body) headers['Content-Type'] = 'application/json';
    const response = await fetch(`http://127.0.0.1:${app.port}/api${route}`, {
      method, headers, body: JSON.stringify(body),
    });
    return { status: response.status, cookie: response.headers.get('set-cookie'), body: await response.json() };
  }
  async function create() {
    const result = await api('/projects', { body: {
      name: '重启验证', nickname: '编辑者', accessMode: 'protected', password: 'editor-secret', readerPassword: 'reader-secret',
    } });
    assert.equal(result.status, 201);
    assert.equal(typeof result.body.resumeTicket, 'string');
    return result.body;
  }
  const resume = (id, { token, clientId, resumeTicket }) =>
    api(`/projects/${id}/resume`, { token, body: { clientId, resumeTicket } });
  const read = (id, token) => api(`/projects/${id}`, { method: 'GET', token });
  return { api, create, resume, read, restart };
}

function denied(response) {
  assert.ok([400, 401, 403].includes(response.status), `unexpected resume status ${response.status}`);
  assert.equal(response.cookie, null);
  assert.equal(response.body.token, undefined);
  assert.equal(response.body.resumeTicket, undefined);
}

test('a browser can resume a protected project after restart with the original client and updated nickname', async t => {
  const f = await fixture(t);
  const editor = await f.create(), id = editor.project.id;
  const renamed = await f.api(`/projects/${id}/nickname`, {
    method: 'PUT', token: editor.token, body: { nickname: '林小溪' },
  });
  assert.equal(renamed.status, 200);
  assert.equal(typeof renamed.body.resumeTicket, 'string');
  const previous = { ...editor, ...renamed.body };
  await f.restart();
  assert.equal((await f.read(id, previous.token)).status, 401);
  const response = await f.resume(id, previous);
  assert.equal(response.status, 200);
  const restored = response.body;
  assert.equal(restored.clientId, previous.clientId);
  assert.equal(restored.nickname, '林小溪');
  assert.equal(restored.role, 'editor');
  assert.equal(restored.access.mode, 'protected');
  assert.equal(typeof restored.resumeTicket, 'string');
  assert.notEqual(restored.token, previous.token);
  assert.ok(response.cookie.startsWith(`lw_media_${id}=${restored.token};`));
  assert.match(response.cookie, /HttpOnly/);
  assert.equal((await f.read(id, restored.token)).status, 200);
  assert.equal((await f.read(id, previous.token)).status, 401);
  // Losing the first response must not create competing identities on retry.
  const retry = await f.resume(id, previous);
  assert.equal(retry.status, 200);
  assert.equal(retry.body.token, restored.token);
  await f.restart();
  const again = await f.resume(id, restored);
  assert.equal(again.status, 200);
  assert.equal(again.body.clientId, previous.clientId);
  assert.equal(again.body.nickname, '林小溪');
});

test('a resumed reader cannot write or combine a different token, client, ticket or project', async t => {
  const f = await fixture(t);
  const editor = await f.create(), other = await f.create(), id = editor.project.id;
  const body = { role: 'reader', password: 'reader-secret', nickname: '只读用户' };
  const ordinary = await f.api(`/projects/${id}/join`, { body, browser: false });
  assert.equal(ordinary.status, 200);
  assert.equal(ordinary.body.resumeTicket, undefined);
  const joined = await f.api(`/projects/${id}/join`, { body });
  assert.equal(joined.status, 200);
  const reader = joined.body;
  assert.equal(typeof reader.resumeTicket, 'string');
  await f.restart();
  denied(await f.resume(other.project.id, reader));
  const corrupt = value => (value[0] === 'a' ? 'b' : 'a') + value.slice(1);
  for (const patch of [
    { token: corrupt(reader.token) }, { clientId: editor.clientId },
    { resumeTicket: editor.resumeTicket }, { resumeTicket: corrupt(reader.resumeTicket) },
    { resumeTicket: undefined }, { token: undefined },
  ]) denied(await f.resume(id, { ...reader, ...patch }));
  const restored = await f.resume(id, reader);
  assert.equal(restored.status, 200);
  assert.equal(restored.body.role, 'reader');
  assert.equal(restored.body.clientId, reader.clientId);
  const write = await f.api(`/v1/projects/${id}/actions`, { token: restored.body.token, body: {
    requestId: 'reader-write', expectedRevision: 0, action: 'project.rename', args: { name: '不应修改' },
  } });
  assert.equal(write.status, 403);
  assert.equal(write.body.code, 'READ_ONLY');
});

test('copying the full data directory or updating access settings invalidates browser tickets', async t => {
  const f = await fixture(t);
  const editor = await f.create(), id = editor.project.id;
  await f.restart({ copy: true });
  assert.equal((await f.api(`/projects/${id}/access`, { method: 'GET' })).status, 200);
  denied(await f.resume(id, editor));
  await f.restart();
  const restored = await f.resume(id, editor);
  assert.equal(restored.status, 200);
  // Saving even the same password policy increments the access revision.
  const changed = await f.api(`/projects/${id}/access`, { method: 'PUT', token: restored.body.token,
    body: { expectedRevision: editor.project.revision, accessMode: 'protected' } });
  assert.equal(changed.status, 200);
  await f.restart();
  denied(await f.resume(id, editor));
  denied(await f.resume(id, restored.body));
});

test('browser recovery does not extend the original 24-hour session lifetime', async t => {
  const f = await fixture(t);
  const editor = await f.create(), id = editor.project.id;
  const now = Date.now();
  let hours = 23;
  t.mock.method(Date, 'now', () => now + hours * 3600000);
  await f.restart();
  const restored = await f.resume(id, editor);
  assert.equal(restored.status, 200);
  hours = 25;
  assert.equal((await f.read(id, restored.body.token)).status, 401);
  await f.restart();
  denied(await f.resume(id, editor));
  denied(await f.resume(id, restored.body));
});
