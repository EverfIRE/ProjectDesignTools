import test from 'node:test';
import { fixtureLink } from './helpers/filesystem.js';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {projectMediaPath, projectRecordPath} from '../server/project-paths.js';
import http from 'node:http';
import { once } from 'node:events';
import WebSocket from 'ws';
import { createStorage } from '../server/storage.js';

function record(id = 'p_delete') {
  const now = new Date().toISOString();
  return { version: 1, project: { id, name: '可删除的项目', revision: 0, createdAt: now, updatedAt: now, pages: [],
    documents: [{ id: 'doc', name: '图表', mode: 'graph', source: '', graph: { direction: 'LR', nodes: [], edges: [], groups: [] } }] },
  password: { algorithm: 'scrypt', salt: 'a'.repeat(32), hash: 'b'.repeat(128) }, readerPassword: null, appliedOperations: [], dedupeFloorRevision: 0 };
}

async function disk(t, options) {
  const directory = await fs.mkdtemp(path.join(tmpdir(), 'wenshu-trash-'));
  let storage = await createStorage(directory, options);
  t.after(async () => { await storage.close(); await fs.rm(directory, { recursive: true, force: true }); });
  const value = record();
  await storage.save(value);
  await fs.mkdir(projectMediaPath(directory, value.project.id), { recursive: true });
  await fs.writeFile(path.join(projectMediaPath(directory, value.project.id), 'original.bin'), 'original-media');
  return { directory, value, get storage() { return storage; }, async restart() { await storage.close(); storage = await createStorage(directory); } };
}

test('project deletion archives the complete record and media and prevents stale saves after restart', async t => {
  const h = await disk(t);
  const receipt = await h.storage.trashProject(h.value);
  assert.match(receipt.trashId, /^d_[a-f0-9]{32}$/);
  assert.deepEqual(await h.storage.listProjects(), []);
  assert.equal(h.storage.records.has(h.value.project.id), false);
  const archive = path.join(h.directory, 'trash', h.value.project.id);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(archive, 'project.json'), 'utf8')), h.value);
  assert.equal(await fs.readFile(path.join(archive, 'assets', 'original.bin'), 'utf8'), 'original-media');
  await assert.rejects(fs.stat(projectRecordPath(h.directory, h.value.project.id)), { code: 'ENOENT' });
  await assert.rejects(h.storage.save(h.value, h.value), { code: 'PROJECT_DELETED' });
  await assert.rejects(h.storage.save(h.value), { code: 'PROJECT_DELETED' });
  await h.restart();
  assert.deepEqual(await h.storage.listProjects(), []);
  await assert.rejects(h.storage.save(h.value), { code: 'PROJECT_DELETED' });
});

test('a failure after media was moved rolls both active paths back and allows retry', async t => {
  let failed = false;
  const h = await disk(t, { lifecycleIO: { ...fs, rename: async (source, destination) => {
    if (!failed && source.endsWith(path.join('p_delete','project.json')) && destination.includes(path.sep+'trash'+path.sep)) {
      failed = true; throw Object.assign(new Error('injected disk failure'), { code: 'EIO' });
    }
    return fs.rename(source, destination);
  } } });
  await assert.rejects(h.storage.trashProject(h.value), /injected disk failure/);
  assert.equal(failed, true);
  assert.equal(h.storage.records.has(h.value.project.id), true);
  assert.equal((await h.storage.listProjects()).length, 1);
  assert.equal(await fs.readFile(path.join(projectMediaPath(h.directory, h.value.project.id), 'original.bin'), 'utf8'), 'original-media');
  assert.equal(JSON.parse(await fs.readFile(projectRecordPath(h.directory, h.value.project.id), 'utf8')).project.id, h.value.project.id);
  await h.storage.trashProject(h.value);
  assert.deepEqual(await h.storage.listProjects(), []);
});

test('startup rolls an interrupted prepared deletion back without silently losing a project', async t => {
  const h = await disk(t);
  const archive = path.join(h.directory, 'trash', h.value.project.id);
  await fs.mkdir(archive, { recursive: true });
  await fs.writeFile(path.join(archive, 'tombstone.json'), JSON.stringify({ version: 1, state: 'prepared', projectId: h.value.project.id,
    trashId: `d_${'c'.repeat(32)}`, name: h.value.project.name, revision: 0, deletedAt: new Date().toISOString(), hadAssets: true, layout:'directory' }));
  await fs.rename(projectMediaPath(h.directory, h.value.project.id), path.join(archive, 'assets'));
  await fs.rename(projectRecordPath(h.directory, h.value.project.id), path.join(archive, 'project.json'));
  await h.restart();
  assert.equal((await h.storage.listProjects())[0].id, h.value.project.id);
  assert.equal(await fs.readFile(path.join(projectMediaPath(h.directory, h.value.project.id), 'original.bin'), 'utf8'), 'original-media');
  await assert.rejects(fs.stat(archive), { code: 'ENOENT' });
});

test('deletion refuses a media symlink and cannot move or remove another project', async t => {
  const h = await disk(t);
  const foreign = path.join(h.directory, 'foreign');
  await fs.mkdir(foreign); await fs.writeFile(path.join(foreign, 'keep'), 'untouched');
  await fs.rm(projectMediaPath(h.directory, h.value.project.id), { recursive: true });
  if(!await fixtureLink(t,foreign,projectMediaPath(h.directory, h.value.project.id),{directory:true,label:'project media directory reparse-point rejection'}))return;
  await assert.rejects(h.storage.trashProject(h.value), /路径|链接|目录/);
  assert.equal(await fs.readFile(path.join(foreign, 'keep'), 'utf8'), 'untouched');
  assert.equal(h.storage.records.has(h.value.project.id), true);
});

async function server(t) {
  const { createApp } = await import('../server/app.js');
  const directory = await fs.mkdtemp(path.join(tmpdir(), 'wenshu-delete-api-'));
  const app = await createApp({ dataDir: directory });
  t.after(async () => { await app.close(); await fs.rm(directory, { recursive: true, force: true }); });
  const origin = `http://127.0.0.1:${app.port}`;
  const request = async (route, { body, method = body === undefined ? 'GET' : 'POST', token } = {}) => {
    const response = await fetch(origin + route, { method, headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, body: await response.json() };
  };
  const created = await request('/api/projects', { body: { name: '待删除项目', password: 'delete-editor-password', readerPassword: 'delete-reader-password', nickname: '编辑者' } });
  assert.equal(created.status, 201);
  const session = created.body, base = `/api/projects/${session.project.id}`;
  const input = { requestId: 'delete_once', expectedRevision: 0, confirmName: session.project.name };
  return { directory, origin, request, session, base, input, remove: (body = input, token = session.token) => request(base, { method: 'DELETE', body, token }) };
}

test('delete API requires editor, revision and exact confirmation; invalidates peers/tokens and supports its own replay', async t => {
  const h = await server(t);
  const joined = await h.request(h.base + '/join', { body: { password: 'delete-reader-password', nickname: '阅读者', role: 'reader' } });
  assert.equal((await h.remove(h.input, null)).status, 401);
  assert.equal((await h.remove(h.input, joined.body.token)).status, 403);
  assert.equal((await h.remove({ ...h.input, expectedRevision: 2 })).body.code, 'STALE_REVISION');
  assert.equal((await h.remove({ ...h.input, confirmName: ` ${h.input.confirmName}` })).body.code, 'NAME_CONFIRMATION_MISMATCH');
  assert.equal((await h.remove({ ...h.input, requestId: '../bad' })).status, 400);
  assert.equal((await h.remove({ ...h.input, expectedAssetIds: ['a_' + '1'.repeat(32)] })).body.code, 'STALE_MEDIA');
  assert.equal((await h.remove({ ...h.input, expectedAssetIds: ['../outside'] })).body.code, 'INVALID_ASSET_IDS');
  const ws = new WebSocket(h.origin.replace('http:', 'ws:') + '/ws', { origin: h.origin });
  const messages = [];
  ws.on('message', raw => messages.push(JSON.parse(raw)));
  await once(ws, 'open');
  const snapshot = once(ws, 'message');
  ws.send(JSON.stringify({ type: 'hello', projectId: h.session.project.id, token: joined.body.token, clientId: joined.body.clientId }));
  await snapshot;
  const closed = once(ws, 'close');
  const deleted = await h.remove();
  assert.equal(deleted.status, 200, JSON.stringify(deleted.body));
  assert.equal(deleted.body.deleted, true);
  assert.equal(deleted.body.projectId, h.session.project.id);
  assert.equal((await closed)[0], 4004);
  assert.ok(messages.some(message => message.type === 'deleted' && message.projectId === h.session.project.id));
  assert.equal((await h.request(h.base, { token: h.session.token })).status, 401);
  assert.equal((await h.request(h.base, { token: joined.body.token })).status, 401);
  assert.equal((await h.request(h.base + '/join', { body: { password: 'delete-editor-password', nickname: '已删除' } })).status, 404);
  assert.deepEqual((await h.request('/api/workspace')).body.projects, []);
  assert.deepEqual((await h.remove()).body, deleted.body);
  assert.equal((await h.remove({ ...h.input, confirmName: 'different' })).body.code, 'IDEMPOTENCY_CONFLICT');
  assert.equal((await h.remove({ ...h.input, expectedAssetIds: [] })).body.code, 'IDEMPOTENCY_CONFLICT');
  assert.equal((await h.remove({ ...h.input, requestId: 'unrelated' })).status, 401);
});

test('deletion waits for active uploads and a later queued mutation cannot recreate the project', async t => {
  const h = await server(t);
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
  let upload;
  const uploaded = new Promise((resolve, reject) => {
    upload = http.request(h.origin + h.base + '/assets?name=one.png', { method: 'POST', headers: {
      Authorization: `Bearer ${h.session.token}`, 'Content-Type': 'image/png', 'Content-Length': png.length,
    } }, response => { response.resume(); response.on('end', () => resolve(response.statusCode)); });
    upload.on('error', reject); upload.write(png.subarray(0, 8));
  });
  t.after(() => upload.destroy());
  const mediaPath = projectMediaPath(h.directory, h.session.project.id);
  for (let i = 0; i < 100; i++) {
    if ((await fs.readdir(mediaPath).catch(() => [])).some(name => name.startsWith('.upload-'))) break;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.ok((await fs.readdir(mediaPath)).some(name => name.startsWith('.upload-')));
  let deleted = false;
  const deletion = h.remove().then(result => { deleted = true; return result; });
  // The DELETE has reached the server but must wait for the uploading stream.
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(deleted, false);
  const lateWrite = h.request(`/api/v1/projects/${h.session.project.id}/operations`, { token: h.session.token,
    body: { requestId: 'after_delete', expectedRevision: 0, ops: [{ kind: 'project:rename', name: '不能复活' }] } });
  upload.end(png.subarray(8));
  assert.equal(await uploaded, 201);
  assert.equal((await deletion).status, 200);
  assert.equal((await lateWrite).status, 401);
  await assert.rejects(fs.stat(projectRecordPath(h.directory, h.session.project.id)), { code: 'ENOENT' });
  await assert.rejects(fs.stat(mediaPath), { code: 'ENOENT' });
  const mediaFiles = await fs.readdir(path.join(h.directory, 'trash', h.session.project.id, 'assets'));
  assert.equal(mediaFiles.filter(name => name.endsWith('.bin')).length, 1);
});
