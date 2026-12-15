import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readdir, rm, readFile, open, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {projectRecordPath} from '../server/project-paths.js';
import http from 'node:http';
import { once, EventEmitter } from 'node:events';
import { PassThrough, Readable } from 'node:stream';
import { createHash } from 'node:crypto';
import { deflateRawSync } from 'node:zlib';
import WebSocket from 'ws';
import { createApp } from '../server/app.js';
import { createStorage } from '../server/storage.js';
import { createProjectImports, IMPORT_LIMITS } from '../server/project-imports.js';
import { extractBackupZip } from '../server/zip-reader.js';
import { createZipWriter } from '../server/zip.js';
import { createDefaultHome, createHomeModule } from '../public/core/home.js';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR1sAAAAASUVORK5CYII=', 'base64');
const gif = Buffer.from('47494638396101000100800000000000ffffff2c00000000010001000002024401003b', 'hex');
const mp4 = Buffer.from('000000186674797069736f6d0000020069736f6d69736f32', 'hex');
const credentials = { name: '恢复后的资料', nickname: '导入编辑者', password: 'import-editor-secret', readerPassword: 'import-reader-secret' };
const originalPassword = 'original-project-secret';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

// Independent fixture encoder covers ordinary re-compression and ZIP64 headers.
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function entriesFromExport(bytes) {
  const end = bytes.length - 22;
  assert.equal(bytes.readUInt32LE(end), 0x06054b50);
  let offset = bytes.readUInt32LE(end + 16);
  const result = [];
  for (let index = 0; index < bytes.readUInt16LE(end + 10); index++) {
    assert.equal(bytes.readUInt32LE(offset), 0x02014b50);
    assert.equal(bytes.readUInt16LE(offset + 10), 0);
    const nameLength = bytes.readUInt16LE(offset + 28);
    const name = bytes.toString('utf8', offset + 46, offset + 46 + nameLength);
    const start = bytes.readUInt32LE(offset + 42);
    const data = start + 30 + bytes.readUInt16LE(start + 26) + bytes.readUInt16LE(start + 28);
    result.push({ name, bytes: Buffer.from(bytes.subarray(data, data + bytes.readUInt32LE(offset + 24))) });
    offset += 46 + nameLength + bytes.readUInt16LE(offset + 30) + bytes.readUInt16LE(offset + 32);
  }
  return result;
}

function zip64Extra(values) {
  const extra = Buffer.alloc(4 + 8 * values.length);
  extra.writeUInt16LE(1);
  extra.writeUInt16LE(extra.length - 4, 2);
  values.forEach((value, index) => extra.writeBigUInt64LE(BigInt(value), 4 + index * 8));
  return extra;
}

function zipFixture(entries, { deflate = false, descriptor = false, unsigned = false, zip64 = false } = {}) {
  const local = []; const central = []; let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name);
    const bytes = Buffer.from(entry.bytes ?? '');
    const compressed = Buffer.concat([deflate && !entry.name.endsWith('/') ? deflateRawSync(bytes) : bytes, entry.trailing ?? Buffer.alloc(0)]);
    const method = deflate && !entry.name.endsWith('/') ? 8 : 0;
    const flags = 0x800 | (descriptor ? 8 : 0);
    const crc = crc32(bytes);
    const header = Buffer.alloc(30); const directory = Buffer.alloc(46);
    const version = zip64 ? 45 : 20;
    header.writeUInt32LE(0x04034b50); header.writeUInt16LE(version, 4); header.writeUInt16LE(flags, 6); header.writeUInt16LE(method, 8);
    header.writeUInt16LE(name.length, 26);
    directory.writeUInt32LE(0x02014b50); directory.writeUInt16LE((3 << 8) | version, 4); directory.writeUInt16LE(version, 6);
    directory.writeUInt16LE(flags, 8); directory.writeUInt16LE(method, 10); directory.writeUInt32LE(crc, 16);
    directory.writeUInt32LE(compressed.length, 20); directory.writeUInt32LE(bytes.length, 24); directory.writeUInt16LE(name.length, 28);
    directory.writeUInt32LE(((entry.mode ?? (entry.name.endsWith('/') ? 0o40755 : 0o100644)) * 65536) >>> 0, 38);
    directory.writeUInt32LE(offset, 42);
    if (!descriptor) { header.writeUInt32LE(crc, 14); header.writeUInt32LE(compressed.length, 18); header.writeUInt32LE(bytes.length, 22); }
    let localExtra = Buffer.alloc(0), centralExtra = Buffer.alloc(0);
    if (zip64) {
      localExtra = zip64Extra(descriptor ? [0, 0] : [bytes.length, compressed.length]);
      centralExtra = zip64Extra([bytes.length, compressed.length, offset]);
      header.writeUInt32LE(0xffffffff, 18); header.writeUInt32LE(0xffffffff, 22);
      header.writeUInt16LE(localExtra.length, 28);
      directory.writeUInt32LE(0xffffffff, 20); directory.writeUInt32LE(0xffffffff, 24);
      directory.writeUInt16LE(centralExtra.length, 30); directory.writeUInt32LE(0xffffffff, 42);
    }
    const sizeBytes = zip64 ? 16 : 8;
    const trailer = descriptor ? Buffer.alloc((unsigned ? 4 : 8) + sizeBytes) : Buffer.alloc(0);
    if (descriptor) {
      const start = unsigned ? 0 : 4;
      if (!unsigned) trailer.writeUInt32LE(0x08074b50);
      trailer.writeUInt32LE(crc, start);
      if (zip64) {
        trailer.writeBigUInt64LE(BigInt(compressed.length), start + 4);
        trailer.writeBigUInt64LE(BigInt(bytes.length), start + 12);
      } else {
        trailer.writeUInt32LE(compressed.length, start + 4); trailer.writeUInt32LE(bytes.length, start + 8);
      }
    }
    entry.mutate?.({ header, directory, compressed, trailer, localExtra, centralExtra });
    local.push(header, name, localExtra, compressed, trailer); central.push(directory, name, centralExtra);
    offset += header.length + name.length + localExtra.length + compressed.length + trailer.length;
  }
  const index = Buffer.concat(central); const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(index.length, 12); end.writeUInt32LE(offset, 16);
  if (zip64) {
    const extendedEnd = Buffer.alloc(56), locator = Buffer.alloc(20);
    extendedEnd.writeUInt32LE(0x06064b50);
    extendedEnd.writeBigUInt64LE(44n, 4);
    extendedEnd.writeUInt16LE(45, 12); extendedEnd.writeUInt16LE(45, 14);
    extendedEnd.writeBigUInt64LE(BigInt(entries.length), 24); extendedEnd.writeBigUInt64LE(BigInt(entries.length), 32);
    extendedEnd.writeBigUInt64LE(BigInt(index.length), 40); extendedEnd.writeBigUInt64LE(BigInt(offset), 48);
    locator.writeUInt32LE(0x07064b50); locator.writeBigUInt64LE(BigInt(offset + index.length), 8); locator.writeUInt32LE(1, 16);
    end.writeUInt16LE(0xffff, 8); end.writeUInt16LE(0xffff, 10);
    end.writeUInt32LE(0xffffffff, 12); end.writeUInt32LE(0xffffffff, 16);
    return Buffer.concat([...local, index, extendedEnd, locator, end]);
  }
  return Buffer.concat([...local, index, end]);
}

async function harness(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'linkweave-online-import-'));
  const dataDir = path.join(root, 'data'); const publicDir = path.join(root, 'public');
  await mkdir(path.join(publicDir, 'assets'), { recursive: true });
  await writeFile(path.join(publicDir, 'assets', 'bundled.gif'), gif);
  let app = await createApp({ dataDir, publicDir });
  t.after(async () => { await app.close(); await rm(root, { recursive: true, force: true }); });
  const h = {
    root, dataDir, get url() { return `http://127.0.0.1:${app.port}`; },
    async stop() { await app.close(); },
    async restart() { await app.close(); app = await createApp({ dataDir, publicDir }); },
    async api(route, { body, raw, token, method = body === undefined && raw === undefined ? 'GET' : 'POST', headers = {} } = {}) {
      return fetch(`${h.url}${route}`, { method, headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(raw === undefined ? {} : { 'Content-Type': 'application/zip' }), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), ...(raw === undefined ? {} : { body: raw }) });
    },
    async json(route, options, status = 200) {
      const response = await h.api(route, options); const value = await response.json();
      assert.equal(response.status, status, JSON.stringify(value)); return value;
    },
    async source() {
      const home = createDefaultHome(); home.title = '原首页';
      home.modules.push(createHomeModule('content', { id: 'home_image', span: 6, block: { id: 'b_cover', type: 'image', url: '/assets/bundled.gif', caption: '首页动画' } }));
      return h.json('/api/projects', { body: { name: '原始项目', password: originalPassword, nickname: '原编辑者', home, pages: [
        { id: 'p_root', title: '首页资料', summary: '自定义摘要不丢失', tags: ['重要'], order: 0, archived: false, updatedBy: '历史作者', createdAt: '2026-11-03T00:00:00.000Z', updatedAt: '2026-11-03T00:00:00.000Z', blocks: [{ id: 'b_text', type: 'markdown', content: '原正文' }] },
        { id: 'p_old', parentId: 'p_root', title: '旧资料', order: 10, archived: true, updatedBy: '归档作者', createdAt: '2026-11-03T00:00:00.000Z', updatedAt: '2026-11-03T00:00:00.000Z', blocks: [] },
      ], documents: [{ id: 'd_flow', name: '指定连接点', mode: 'graph', source: '', graph: { direction: 'LR', groups: [],
        nodes: [{ id: 'n_a', label: '甲', x: 12.25, y: -30.5, width: 160, height: 64, shape: 'rounded', color: 'mint' }, { id: 'n_b', label: '乙', x: 350, y: 100, width: 160, height: 64, shape: 'rounded', color: 'mint' }],
        edges: [{ id: 'e_ab', source: 'n_a', target: 'n_b', sourcePort: 'bottom', targetPort: 'left', label: '连接', direction: 'forward', style: 'solid' }],
      } }] } }, 201);
    },
    async upload(session, bytes, mime, name) {
      const response = await h.api(`/api/projects/${session.project.id}/assets?name=${encodeURIComponent(name)}`, { raw: bytes, token: session.token, headers: { 'Content-Type': mime } });
      const value = await response.json(); assert.equal(response.status, 201, JSON.stringify(value)); return value.asset;
    },
    async edit(session, ops, opId = 'import_edit') {
      const socket = new WebSocket(`${h.url.replace('http:', 'ws:')}/ws`, { origin: h.url });
      const result = new Promise((resolve, reject) => {
        const timeout = setTimeout(() => { socket.terminate(); reject(new Error('WebSocket edit timeout')); }, 5000);
        socket.on('error', reject);
        socket.on('message', bytes => {
          const value = JSON.parse(bytes);
          if (value.type === 'snapshot') socket.send(JSON.stringify({ type: 'op', opId, baseRevision: value.project.revision, ops }));
          if (value.type === 'error') { clearTimeout(timeout); socket.close(); reject(new Error(value.message)); }
          if (value.type === 'update' && value.opId === opId) { clearTimeout(timeout); socket.close(); resolve(value.project); }
        });
      });
      await once(socket, 'open'); socket.send(JSON.stringify({ type: 'hello', projectId: session.project.id, token: session.token, clientId: session.clientId }));
      return result;
    },
    async export(session) {
      const response = await h.api(`/api/projects/${session.project.id}/export`, { token: session.token });
      assert.equal(response.status, 200); return Buffer.from(await response.arrayBuffer());
    },
    async prepare(raw) { return h.json('/api/project-imports', { raw }, 201); },
    async commit(prepared, body = credentials) { return h.json(`/api/project-imports/${prepared.importId}/commit`, { token: prepared.token, body }, 201); },
    async temporary() { return readdir(path.join(dataDir, '.project-imports')); },
    async projects() {
      const legacy=(await readdir(dataDir)).filter(name=>name.endsWith('.json'));
      const ids=await readdir(path.join(dataDir,'projects'));
      const managed=await Promise.all(ids.map(async id=>
        await stat(projectRecordPath(dataDir,id)).then(()=>id+'.json',()=>null)));
      return [...legacy,...managed.filter(Boolean)].sort();
    },
  };
  return h;
}

test('online export/import preserves media, home, archived authors and pins, then edits and reopens after restart', async t => {
  const h = await harness(t); const source = await h.source();
  const picture = await h.upload(source, png, 'image/png', '图片.png');
  const video = await h.upload(source, mp4, 'video/mp4', '视频.mp4');
  const project = await h.edit(source, [
    { kind: 'block:update', pageId: 'p_root', id: 'b_text', patch: { content: `![图片](${picture.url}?cache=1#picture)\n\n[外部](https://example.invalid/media.mp4)` } },
    { kind: 'block:add', pageId: 'p_root', block: { id: 'b_video', type: 'video', url: video.url, assetId: video.id } },
  ], 'source_edit');
  const prepared = await h.prepare(await h.export(source));
  assert.deepEqual(prepared.summary, { name: '原始项目', sourceProjectId: source.project.id, sourceRevision: 1, pages: 2, archivedPages: 1, documents: 1, assets: 3, mediaBytes: png.length + gif.length + mp4.length, homeModules: project.home.modules.length, externalReferences: 1 });
  assert.equal((await h.projects()).length, 1);
  const status = await h.json(`/api/project-imports/${prepared.importId}`, { token: prepared.token });
  assert.equal(status.state, 'ready'); assert.deepEqual(status.summary, prepared.summary);
  const [restored, duplicate] = await Promise.all([h.commit(prepared), h.commit(prepared)]);
  assert.deepEqual(duplicate, restored);
  assert.notEqual(restored.project.id, source.project.id);
  assert.equal(restored.project.name, credentials.name); assert.equal(restored.project.revision, 0);
  assert.equal(restored.nickname, credentials.nickname); assert.equal(restored.role, 'editor');
  assert.deepEqual(restored.project.documents, project.documents);
  assert.equal(restored.project.pages[0].summary, '自定义摘要不丢失');
  assert.equal(restored.project.pages[1].parentId, 'p_root'); assert.equal(restored.project.pages[1].archived, true); assert.equal(restored.project.pages[1].updatedBy, '归档作者');
  assert.equal(restored.project.home.title, '原首页');
  assert.deepEqual(restored.project.home.modules.map(({ id, type, span }) => ({ id, type, span })), project.home.modules.map(({ id, type, span }) => ({ id, type, span })));
  assert.match(restored.project.pages[0].blocks[0].content, /\/assets\/a_[a-f0-9]{32}\?cache=1#picture/);
  assert.equal(JSON.stringify(restored.project).includes(source.project.id), false);
  const assets = await h.json(`/api/projects/${restored.project.id}/assets`, { token: restored.token });
  assert.equal(assets.assets.length, 3);
  for (const asset of assets.assets) {
    const response = await h.api(asset.url, { token: restored.token }); assert.equal(response.status, 200);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), asset.mime === 'image/png' ? png : asset.mime === 'image/gif' ? gif : mp4);
  }
  const completed = await h.json(`/api/project-imports/${prepared.importId}`, { token: prepared.token });
  assert.equal(completed.state, 'complete'); assert.deepEqual(completed.result, restored);
  assert.deepEqual(await h.commit(prepared, {}), restored, 'retry after response loss does not require sending credentials again');
  assert.deepEqual(await h.temporary(), []);
  await h.json(`/api/project-imports/${prepared.importId}`, { method: 'DELETE', token: prepared.token });
  assert.deepEqual((await h.json(`/api/projects/${source.project.id}`, { token: source.token })).project, project);
  assert.equal((await h.projects()).length, 2);
  assert.equal((await h.api(`/api/projects/${restored.project.id}/join`, { body: { password: originalPassword } })).status, 401);
  const reader = await h.json(`/api/projects/${restored.project.id}/join`, { body: { password: credentials.readerPassword, role: 'reader' } });
  assert.equal(reader.role, 'reader');
  await assert.rejects(h.edit(reader, [{ kind: 'page:update', pageId: 'p_root', patch: { title: '不可写' } }], 'reader_write'), /阅读权限/);
  await h.edit(restored, [{ kind: 'page:update', pageId: 'p_root', patch: { title: '导入后编辑' } }]);
  await h.restart();
  const rejoined = await h.json(`/api/projects/${restored.project.id}/join`, { body: { password: credentials.password, nickname: '重启编辑者' } });
  assert.equal(rejoined.project.pages[0].title, '导入后编辑'); assert.equal(rejoined.project.pages[0].updatedBy, credentials.nickname);
  assert.equal(rejoined.project.revision, 1);
  const reexport = await h.prepare(await h.export(rejoined));
  assert.equal(reexport.summary.sourceProjectId, restored.project.id); assert.equal(reexport.summary.assets, 3);
  await h.json(`/api/project-imports/${reexport.importId}`, { method: 'DELETE', token: reexport.token });
});

test('recompressed DEFLATE backups with directory entries and unsigned descriptors support old home-less snapshots', async t => {
  const h = await harness(t); const source = await h.source(); const entries = entriesFromExport(await h.export(source));
  const projectEntry = entries.find(entry => entry.name === 'project.json');
  const project = JSON.parse(projectEntry.bytes); delete project.home; projectEntry.bytes = Buffer.from(JSON.stringify(project));
  const manifestEntry = entries.find(entry => entry.name === 'manifest.json'); const manifest = JSON.parse(manifestEntry.bytes);
  manifest.appVersion = '1.2.0'; const file = manifest.files.find(file => file.path === 'project.json'); file.size = projectEntry.bytes.length; file.sha256 = sha256(projectEntry.bytes);
  manifestEntry.bytes = Buffer.from(JSON.stringify(manifest));
  const prepared = await h.prepare(zipFixture([{ name: 'pages/' }, { name: 'diagrams/' }, { name: 'media/' }, ...entries], { deflate: true, descriptor: true, unsigned: true }));
  const restored = await h.commit(prepared);
  assert.equal(restored.project.pages[1].updatedBy, '归档作者');
  assert.ok(restored.project.home.modules.some(module => module.type === 'search'));
  assert.deepEqual(await h.temporary(), []);
});

test('preflight tokens isolate status/commit/cancel and invalid credentials leave an import recoverable', async t => {
  const h = await harness(t); const source = await h.source(); const prepared = await h.prepare(await h.export(source));
  for (const [method, suffix, body] of [['GET', '', undefined], ['DELETE', '', undefined], ['POST', '/commit', credentials]]) {
    const response = await h.api(`/api/project-imports/${prepared.importId}${suffix}`, { method, token: source.token, body });
    assert.equal(response.status, 401);
  }
  assert.equal((await h.api(`/api/project-imports/${prepared.importId}/commit`, { token: prepared.token, body: { ...credentials, password: 'short' } })).status, 400);
  assert.equal((await h.json(`/api/project-imports/${prepared.importId}`, { token: prepared.token })).state, 'ready');
  assert.equal((await h.projects()).length, 1);
  await h.json(`/api/project-imports/${prepared.importId}`, { method: 'DELETE', token: prepared.token });
  assert.equal((await h.api(`/api/project-imports/${prepared.importId}/commit`, { token: prepared.token, body: credentials })).status, 404);
  assert.deepEqual(await h.temporary(), []); assert.equal((await h.projects()).length, 1);
});

test('pending imports are bounded and releasing or stopping a session removes its temporary files', async t => {
  const h = await harness(t); const source = await h.source(); const archive = await h.export(source);
  const first = await h.prepare(archive); await h.prepare(archive);
  assert.equal((await h.api('/api/project-imports', { raw: archive })).status, 429);
  await h.json(`/api/project-imports/${first.importId}`, { method: 'DELETE', token: first.token });
  await h.prepare(archive);
  assert.equal((await h.temporary()).length, 2);
  await h.stop(); assert.deepEqual(await h.temporary(), []);
  await h.restart(); assert.equal((await h.projects()).length, 1);
});

test('a disconnected upload and an upload interrupted by shutdown leave no project or temporary directory', async t => {
  const h = await harness(t);
  async function partial(size) {
    const request = http.request(`${h.url}/api/project-imports`, { method: 'POST', headers: { 'Content-Type': 'application/zip', 'Content-Length':size } });
    t.after(() => request.destroy());
    request.on('error', () => {}); request.write(Buffer.from('PK\x03\x04'));
    for (let attempts = 0; attempts < 100 && !(await h.temporary()).length; attempts++) await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal((await h.temporary()).length, 1); return request;
  }
  const interrupted = await partial(6_000_010_000); interrupted.destroy();
  for (let attempts = 0; attempts < 100 && (await h.temporary()).length; attempts++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.deepEqual(await h.temporary(), []);
  await partial(1024 * 1024); await h.stop();
  assert.deepEqual(await h.temporary(), []); assert.deepEqual(await h.projects(), []);
});

test('preflight cancellation while removing the upload archive does not retain a ready ticket', async t => {
  const h = await harness(t), source = await h.source(), archive = await h.export(source);
  const dataDir = path.join(h.root, 'cancel-after-validation'); await mkdir(dataDir);
  const imports = await createProjectImports({ dataDir, maxPending: 1 }); t.after(() => imports.close());
  const requestFor = () => { const request = Readable.from([archive]); request.headers = { 'content-type': 'application/zip' }; request.complete = true; return request; };
  const response = new EventEmitter(); response.writableEnded = false;
  let disconnected = false;
  Object.defineProperty(response, 'destroyed', { get() {
    // The first destroyed check is immediately before await rm(archive). Queue
    // the genuine disconnect event in that await, after validation has finished.
    if (!disconnected) queueMicrotask(() => { disconnected = true; response.emit('close'); });
    return disconnected;
  } });
  await assert.rejects(imports.upload(requestFor(), response), { status: 400, code: 'IMPORT_ABORTED' });
  assert.deepEqual(await readdir(path.join(dataDir, '.project-imports')), []);
  const nextResponse = new EventEmitter(); nextResponse.writableEnded = false; nextResponse.destroyed = false;
  const next = await imports.upload(requestFor(), nextResponse);
  assert.equal(imports.status(next.importId, `Bearer ${next.token}`).state, 'ready', 'cancelled work released its only pending slot');
});

test('ZIP case-distinct page and diagram IDs round-trip where the target filesystem supports them', async t => {
  const h = await harness(t), source = await h.source();
  await h.edit(source, [
    { kind: 'page:add', page: { ...source.project.pages[0], id: 'p_Case', title: '大小写页面甲', blocks: [] } },
    { kind: 'page:add', page: { ...source.project.pages[0], id: 'p_case', title: '大小写页面乙', blocks: [] } },
    { kind: 'doc:add', document: { ...source.project.documents[0], id: 'd_Case', name: '大小写图表甲' } },
    { kind: 'doc:add', document: { ...source.project.documents[0], id: 'd_case', name: '大小写图表乙' } },
  ], 'add_case_distinct_ids');
  const probeDir = path.join(h.root, 'case-probe'); await mkdir(probeDir);
  await writeFile(path.join(probeDir, 'Case'), 'first', { flag: 'wx' });
  let caseSensitive = true;
  try { await writeFile(path.join(probeDir, 'case'), 'second', { flag: 'wx' }); }
  catch (error) { if (error.code !== 'EEXIST') throw error; caseSensitive = false; }
  const response = await h.api('/api/project-imports', { raw: await h.export(source) });
  const body = await response.json();
  if (!caseSensitive) {
    assert.equal(response.status, 400); assert.equal(body.code, 'INVALID_ZIP'); assert.match(body.message, /大小写/);
    assert.equal((await h.projects()).length, 1); assert.deepEqual(await h.temporary(), []);
    return;
  }
  assert.equal(response.status, 201, JSON.stringify(body));
  const restored = await h.commit(body);
  assert.deepEqual(restored.project.pages.filter(page => /^p_[Cc]ase$/.test(page.id)).map(({ id, title }) => ({ id, title })), [
    { id: 'p_Case', title: '大小写页面甲' }, { id: 'p_case', title: '大小写页面乙' },
  ]);
  assert.deepEqual(restored.project.documents.filter(doc => /^d_[Cc]ase$/.test(doc.id)).map(({ id, name }) => ({ id, name })), [
    { id: 'd_Case', name: '大小写图表甲' }, { id: 'd_case', name: '大小写图表乙' },
  ]);
});

test('ZIP exclusive-create collisions return a 400 without overwriting existing bytes', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'linkweave-import-name-collision-')); t.after(() => rm(root, { recursive: true, force: true }));
  const output = path.join(root, 'contents'); await mkdir(output);
  const target = path.join(output, 'README.md'); await writeFile(target, 'keep these original bytes');
  const archive = path.join(root, 'source.zip'); await writeFile(archive, zipFixture([{ name: 'README.md', bytes: 'replacement must not be written' }]));
  await assert.rejects(extractBackupZip(archive, output), error => error.status === 400 && error.code === 'INVALID_ZIP' && /大小写/.test(error.message));
  assert.equal(await readFile(target, 'utf8'), 'keep these original bytes');
});

test('ZIP exact duplicates and directory/file mode confusion are rejected before extraction', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'linkweave-import-path-types-')); t.after(() => rm(root, { recursive: true, force: true }));
  const cases = [
    [{ name: 'README.md', bytes: 'first' }, { name: 'README.md', bytes: 'second' }],
    [{ name: 'pages/' }, { name: 'pages/' }],
    [{ name: 'pages/', mode: 0o100644 }],
    [{ name: 'README.md', mode: 0o40755 }],
  ];
  for (let index = 0; index < cases.length; index++) {
    const output = path.join(root, `contents-${index}`); await mkdir(output);
    const archive = path.join(root, `source-${index}.zip`); await writeFile(archive, zipFixture(cases[index]));
    await assert.rejects(extractBackupZip(archive, output), { status: 400, code: 'INVALID_ZIP' });
    assert.deepEqual(await readdir(output), []);
  }
});

test('ZIP entry streams keep shared-handle listeners bounded across 260 entries', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'linkweave-import-streams-')); t.after(() => rm(root, { recursive: true, force: true }));
  const entries = Array.from({ length: 260 }, (_, index) => ({ name: `pages/p_${index}.md`, bytes: `# Page ${index}\n\n${'Content stays complete. '.repeat(12)}` }));
  const archive = path.join(root, 'source.zip'), output = path.join(root, 'contents');
  await mkdir(output); await writeFile(archive, zipFixture(entries, { deflate: true, descriptor: true }));
  const probe = await open(archive, 'r'), prototype = Object.getPrototypeOf(probe), originalRead = prototype.read;
  await probe.close();
  const handles = new Set(); let maximumCloseListeners = 0, reads = 0;
  t.mock.method(prototype, 'read', function (...args) {
    handles.add(this); reads++; maximumCloseListeners = Math.max(maximumCloseListeners, this.listenerCount('close'));
    return originalRead.apply(this, args);
  });
  const result = await extractBackupZip(archive, output);
  t.mock.restoreAll();
  t.diagnostic(`260 entries: shared archive close-listener peak ${maximumCloseListeners}`);
  assert.equal(result.files, entries.length); assert.ok(reads >= entries.length);
  assert.ok(maximumCloseListeners <= 2, `shared archive accumulated ${maximumCloseListeners} close listeners`);
  assert.ok([...handles].every(handle => handle.fd === -1), 'the owner closes the archive after all entries');
  for (const entry of entries) assert.equal(await readFile(path.join(output, entry.name), 'utf8'), entry.bytes);
});

test('ZIP64 restores a project and its exact attachments with fixed and streamed entry sizes', async t => {
  const h = await harness(t);
  const source = await h.source();
  await h.upload(source, mp4, 'video/mp4', '合成视频.mp4');
  const entries = entriesFromExport(await h.export(source));
  for (const options of [{}, { descriptor: true }, { deflate: true, descriptor: true, unsigned: true }]) {
    const prepared = await h.prepare(zipFixture(entries, { ...options, zip64: true }));
    const restored = await h.commit(prepared);
    assert.equal(restored.project.pages[0].summary, '自定义摘要不丢失');
    const files = await h.json(`/api/projects/${restored.project.id}/assets`, { token: restored.token });
    const video = files.assets.find(asset => asset.name === '合成视频.mp4');
    const downloaded = await h.api(video.url, { token: restored.token });
    assert.equal(downloaded.status, 200);
    assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), mp4);
  }
});

test('a streamed ZIP64 backup remains readable alongside compact ZIP32 output', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'linkweave-zip64-'));
  t.after(() => rm(root, { recursive:true, force:true }));
  for (const budget of [4096, 6_100_000_000]) {
    const archive = path.join(root, `backup-${budget}.zip`);
    const output = path.join(root, `read-${budget}`);
    await mkdir(output);
    const handle = await open(archive, 'wx');
    try {
      const writer = createZipWriter(handle, { maxBytes:budget });
      const text = '合成项目备份';
      const result = await writer.add('README.md', Readable.from([Buffer.from(text)]));
      assert.equal(result.sha256, sha256(Buffer.from(text)));
      await writer.add('project.json', '{}');
      await writer.finish();
    } finally { await handle.close(); }
    const bytes = await readFile(archive);
    const end = bytes.length - 22;
    assert.equal(bytes.readUInt32LE(end), 0x06054b50);
    assert.equal(bytes.readUInt16LE(4), budget === 4096 ? 20 : 45);
    if (budget > 0xffffffff) assert.equal(bytes.readUInt32LE(end - 20), 0x07064b50);
    assert.deepEqual(await extractBackupZip(archive, output), { files:2 });
    assert.equal(await readFile(path.join(output, 'README.md'), 'utf8'), '合成项目备份');
  }
});

test('ZIP64 rejects mismatched offsets and sizes before extracting any entry', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'linkweave-zip64-structure-'));
  t.after(() => rm(root, { recursive:true, force:true }));
  const output = path.join(root, 'contents'), archive = path.join(root, 'source.zip');
  await mkdir(output);
  for (const mutate of [
    ({ centralExtra }) => centralExtra.writeBigUInt64LE(1n << 63n, 20),
    ({ localExtra }) => localExtra.writeBigUInt64LE(10n, 4),
    ({ trailer }) => trailer.writeBigUInt64LE(1n << 32n, 8),
  ]) {
    await writeFile(archive, zipFixture([{ name:'README.md', bytes:'内容', mutate }], { zip64:true, descriptor:true }));
    await assert.rejects(extractBackupZip(archive, output), { status:400, code:'INVALID_ZIP' });
    assert.deepEqual(await readdir(output), []);
  }
});

test('ZIP extraction abort closes its archive and removes all preflight files', async t => {
  const h = await harness(t), source = await h.source();
  await h.edit(source, [{ kind: 'block:update', pageId: 'p_root', id: 'b_text', patch: { content: 'body '.repeat(15000) } }], 'large_abort_source');
  const archive = await h.export(source), dataDir = path.join(h.root, 'abort-extraction'); await mkdir(dataDir);
  const imports = await createProjectImports({ dataDir }); t.after(() => imports.close());
  const probe = await open(projectRecordPath(h.dataDir, source.project.id), 'r'), prototype = Object.getPrototypeOf(probe), originalRead = prototype.read;
  await probe.close();
  const request = Readable.from([archive]); request.headers = { 'content-type': 'application/zip' }; request.complete = true;
  const response = new EventEmitter(); response.writableEnded = false; response.destroyed = false;
  let interruptedHandle;
  t.mock.method(prototype, 'read', async function (buffer, ...args) {
    const result = await originalRead.call(this, buffer, ...args);
    // ZIP headers and the EOCD tail have other sizes. This is the first actual
    // 64 KiB entry-body read, after reception and directory validation.
    if (!interruptedHandle && buffer.length === 64 * 1024) {
      interruptedHandle = this; response.destroyed = true; response.emit('close');
    }
    return result;
  });
  await assert.rejects(imports.upload(request, response), { status: 400, code: 'IMPORT_ABORTED' });
  t.mock.restoreAll();
  assert.ok(interruptedHandle, 'interrupted an entry read rather than the HTTP upload');
  assert.equal(interruptedHandle.fd, -1);
  assert.deepEqual(await readdir(path.join(dataDir, '.project-imports')), []);
  assert.equal((await h.projects()).length, 1, 'only the original project exists');
});

test('ZIP directory setup failures create no entry streams and close the archive', { timeout: 5000 }, async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'linkweave-import-directory-failure-')); t.after(() => rm(root, { recursive: true, force: true }));
  const archive = path.join(root, 'source.zip'), output = path.join(root, 'contents');
  await mkdir(output); await writeFile(path.join(output, 'pages'), 'keep this blocking file');
  await writeFile(archive, zipFixture([{ name: 'pages/p_first.md', bytes: 'entry bytes' }]));
  const probe = await open(archive, 'r'), prototype = Object.getPrototypeOf(probe);
  const originalStream = prototype.createReadStream, originalRead = prototype.read, originalFrom = Readable.from;
  await probe.close();
  let createdStreams = 0; const handles = new Set();
  t.mock.method(prototype, 'createReadStream', function (...args) { createdStreams++; return originalStream.apply(this, args); });
  t.mock.method(Readable, 'from', function (...args) { createdStreams++; return originalFrom.apply(this, args); });
  t.mock.method(prototype, 'read', function (...args) { handles.add(this); return originalRead.apply(this, args); });
  await assert.rejects(extractBackupZip(archive, output), error => ['EEXIST', 'ENOTDIR'].includes(error.code));
  t.mock.restoreAll();
  assert.equal(createdStreams, 0, 'directory creation must precede stream allocation');
  assert.ok([...handles].every(handle => handle.fd === -1));
  assert.equal(await readFile(path.join(output, 'pages'), 'utf8'), 'keep this blocking file');
});

const corruptions = [
  ['path traversal', entries => { entries[0].name = '../escape.json'; }],
  ['duplicate names', entries => { entries.push({ ...entries[0] }); }],
  ['symbolic links', entries => { entries[0].mode = 0o120777; }],
  ['encrypted entries', entries => { entries[0].mutate = ({ header, directory }) => { header.writeUInt16LE(0x801, 6); directory.writeUInt16LE(0x801, 8); }; }],
  ['inconsistent local headers', entries => { entries[0].mutate = ({ header }) => { header.writeUInt16LE(8, 8); }; }],
  ['CRC corruption', entries => { entries[0].mutate = ({ compressed }) => { compressed[0] ^= 1; }; }],
  ['SHA corruption with valid ZIP CRC', entries => { const entry = entries.find(entry => entry.name === 'README.md'); entry.bytes[0] ^= 1; }],
  ['unlisted files', entries => { entries.push({ name: 'pages/p_undeclared.md', bytes: 'extra' }); }],
  ['ZIP64 sizes', entries => { entries[0].mutate = ({ directory }) => { directory.writeUInt32LE(0xffffffff, 24); }; }],
  ['single-media limit', entries => { const entry = entries.find(entry => entry.name.startsWith('media/')); entry.mutate = ({ header, directory }) => { header.writeUInt32LE(100 * 1024 * 1024 + 1, 22); directory.writeUInt32LE(100 * 1024 * 1024 + 1, 24); }; }],
];

for (const [label, corrupt] of corruptions) test(`preflight rejects ${label} before publication and cleans temporary files`, async t => {
  const h = await harness(t); const source = await h.source(); const entries = entriesFromExport(await h.export(source));
  const before = await h.projects(); corrupt(entries);
  const response = await h.api('/api/project-imports', { raw: zipFixture(entries) });
  assert.ok([400, 403, 413].includes(response.status), `${response.status}: ${await response.text()}`);
  assert.deepEqual(await h.projects(), before); assert.deepEqual(await h.temporary(), []);
});

test('inflated data exceeding its declared size is stopped before completing extraction', async t => {
  const h = await harness(t);
  const bytes = zipFixture([{ name: 'project.json', bytes: Buffer.alloc(2 * 1024 * 1024, 65), mutate({ header, directory }) { header.writeUInt32LE(32, 22); directory.writeUInt32LE(32, 24); } }], { deflate: true });
  const response = await h.api('/api/project-imports', { raw: bytes });
  assert.ok([400, 413].includes(response.status), `${response.status}: ${await response.text()}`);
  assert.deepEqual(await h.temporary(), []); assert.deepEqual(await h.projects(), []);
});

test('media signatures are verified during preflight even when ZIP CRC and manifest SHA are valid', async t => {
  const h = await harness(t); const source = await h.source(); const entries = entriesFromExport(await h.export(source));
  const asset = entries.find(entry => entry.name.startsWith('media/')); asset.bytes = Buffer.from('<html>not an image</html>');
  const manifestEntry = entries.find(entry => entry.name === 'manifest.json'); const manifest = JSON.parse(manifestEntry.bytes);
  const file = manifest.files.find(file => file.path === asset.name); file.size = asset.bytes.length; file.sha256 = sha256(asset.bytes);
  manifest.assets.find(item => item.path === asset.name).size = asset.bytes.length;
  manifestEntry.bytes = Buffer.from(JSON.stringify(manifest));
  const response = await h.api('/api/project-imports', { raw: zipFixture(entries) });
  assert.equal(response.status, 400, await response.text());
  assert.equal((await h.projects()).length, 1); assert.deepEqual(await h.temporary(), []);
});

test('concurrent new-record publications cannot replace an existing project while explicit revisions remain writable', async t => {
  const h = await harness(t); const source = await h.source();
  const original = JSON.parse(await readFile(projectRecordPath(h.dataDir, source.project.id), 'utf8'));
  const dataDir = path.join(h.root, 'publication-data'); const storage = await createStorage(dataDir);
  t.after(() => storage.close());
  const first = structuredClone(original); first.project.id = 'PRESERVED'; first.project.name = '并发写入甲';
  const other = structuredClone(first); other.project.name = '并发写入乙';
  const results = await Promise.allSettled([storage.save(first), storage.save(other)]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(results.find(result => result.status === 'rejected').reason.code, 'EEXIST');
  const filename = projectRecordPath(dataDir,'PRESERVED'); const before = await readFile(filename, 'utf8');
  await assert.rejects(storage.save(other), { code: 'EEXIST' });
  assert.equal(await readFile(filename, 'utf8'), before);
  const previous = JSON.parse(before); const next = structuredClone(previous); next.project.name = '已确认的修改'; next.project.revision = 1;
  await storage.save(next, previous);
  assert.equal(JSON.parse(await readFile(filename, 'utf8')).project.name, '已确认的修改');
});

test('a lost commit response is recoverable through GET and retry without a second project or session', async t => {
  const h = await harness(t); const source = await h.source(); const prepared = await h.prepare(await h.export(source));
  const body = JSON.stringify(credentials);
  const request = http.request(`${h.url}/api/project-imports/${prepared.importId}/commit`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${prepared.token}`, 'Content-Length': Buffer.byteLength(body) } });
  request.on('error', () => {}); request.on('response', response => { response.destroy(); }); request.end(body);
  let status;
  for (let attempt = 0; attempt < 100; attempt++) {
    status = await h.json(`/api/project-imports/${prepared.importId}`, { token: prepared.token });
    if (status.state !== 'ready') break;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.notEqual(status.state, 'ready'); request.destroy();
  for (let attempt = 0; attempt < 100 && status.state !== 'complete'; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 20));
    status = await h.json(`/api/project-imports/${prepared.importId}`, { token: prepared.token });
  }
  assert.equal(status.state, 'complete'); assert.equal((await h.projects()).length, 2);
  assert.deepEqual(await h.commit(prepared, {}), status.result);
  const response = await h.api(`/api/project-imports/${prepared.importId}`, { token: prepared.token });
  assert.ok(response.headers.get('set-cookie').includes(`=${status.result.token};`));
  assert.ok(Date.parse(status.expiresAt) >= Date.parse(prepared.expiresAt));
  await h.restart();
  const missing = await h.api(`/api/project-imports/${prepared.importId}`, { token: prepared.token });
  assert.equal(missing.status, 404); assert.match((await missing.json()).message, /会话已过期或服务已重启/);
  const joined = await h.json(`/api/projects/${status.result.project.id}/join`, { body: { password: credentials.password } });
  assert.equal(joined.project.id, status.result.project.id);
});

test('a post-publication fsync failure stays visible without blocking recoverable session issuance', async t => {
  const h = await harness(t); const source = await h.source(); const archive = await h.export(source);
  const prepared = await h.prepare(archive);
  // Windows file IDs can exceed Number's integer precision.
  const directory = await stat(h.dataDir, { bigint: true }), probe = await open(projectRecordPath(h.dataDir, source.project.id), 'r');
  const prototype = Object.getPrototypeOf(probe), originalSync = prototype.sync;
  await probe.close();
  let injectedFailures = 0;
  t.mock.method(prototype, 'sync', async function () {
    const info = await this.stat({ bigint: true });
    if (info.isDirectory() && info.dev === directory.dev && info.ino === directory.ino) {
      injectedFailures++;
      throw Object.assign(new Error('Injected project-directory fsync failure after rename'), { code: 'EIO' });
    }
    return originalSync.call(this);
  });
  const failed = await h.api(`/api/project-imports/${prepared.importId}/commit`, { token: prepared.token, body: credentials });
  assert.equal(failed.status, 503);
  t.mock.restoreAll();
  assert.equal(injectedFailures, 1, 'failure occurred at the publication directory sync');
  const filenames = await h.projects();
  assert.equal(filenames.length, 2, 'the renamed project remains available for recovery');
  const restoredId = filenames.find(name => name !== `${source.project.id}.json`).slice(0, -5);
  const saved = JSON.parse(await readFile(projectRecordPath(h.dataDir, restoredId), 'utf8'));
  assert.equal(saved.project.name, credentials.name);
  const status = await h.api(`/api/project-imports/${prepared.importId}`, { token: prepared.token });
  assert.equal(status.status, 503, 'a frozen publication must not appear ready for another commit');
  const failure = await failed.json(), recovery = await status.json();
  assert.equal(recovery.code, 'STORAGE_ERROR');
  assert.equal(recovery.message, failure.message);
  assert.ok(recovery.message.includes(restoredId), 'the error gives the actual published project ID');
  assert.match(recovery.message, /管理员.*磁盘.*重启/);
  assert.match(recovery.message, /新项目编号.*新密码.*加入/);
  assert.equal((await h.api(`/api/project-imports/${prepared.importId}/commit`, { token: prepared.token, body: credentials })).status, 503);
  assert.deepEqual(await h.projects(), filenames, 'retry cannot publish another project');
  const joined = await h.json(`/api/projects/${restoredId}/join`, { body: { password: credentials.password } });
  await assert.rejects(h.edit(joined, [{ kind: 'project:rename', name: '未确认写入' }], 'write_while_storage_failed'), /已暂停写入/);
  await h.restart();
  const recovered = await h.json(`/api/projects/${restoredId}/join`, { body: { password: credentials.password } });
  assert.equal((await h.edit(recovered, [{ kind: 'project:rename', name: '重启后恢复写入' }], 'write_after_restart')).name, '重启后恢复写入');

  // A record whose durable save succeeded can retry only session issuance. It has
  // no frozen storage failure and must retain the existing ready/retry contract.
  const retryDir = path.join(h.root, 'session-retry'); await mkdir(retryDir);
  const imports = await createProjectImports({ dataDir: retryDir }); t.after(() => imports.close());
  const request = Readable.from([archive]); request.headers = { 'content-type': 'application/zip' }; request.complete = true;
  const response = new EventEmitter(); response.destroyed = false; response.writableEnded = false;
  const ticket = await imports.upload(request, response), authorization = `Bearer ${ticket.token}`;
  let creations = 0;
  const record = { project: { id: 'already_saved' } };
  const createRecord = async () => { creations++; return record; };
  await assert.rejects(imports.commit(ticket.importId, authorization, createRecord, () => { throw Object.assign(new Error('Session capacity temporarily full'), { status: 503 }); }), /capacity/);
  assert.equal(imports.status(ticket.importId, authorization).state, 'ready');
  const result = { project: record.project, token: 'issued-on-retry' };
  assert.equal(await imports.commit(ticket.importId, authorization, createRecord, () => result), result);
  assert.equal(creations, 1);
});

test('expired preflights release their files and capacity without publishing a project', async t => {
  const h = await harness(t); const source = await h.source(); const archive = await h.export(source);
  const dataDir = path.join(h.root, 'expiry-data'); await mkdir(dataDir);
  const imports = await createProjectImports({ dataDir, ttlMs: 80, maxPending: 1 });
  t.after(() => imports.close());
  const request = Readable.from([archive]); request.headers = { 'content-type': 'application/zip' }; request.complete = true;
  const response = new EventEmitter(); response.destroyed = false; response.writableEnded = false;
  const prepared = await imports.upload(request, response);
  assert.equal(imports.status(prepared.importId, `Bearer ${prepared.token}`).state, 'ready');
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.throws(() => imports.status(prepared.importId, `Bearer ${prepared.token}`), { status: 410, code: 'IMPORT_EXPIRED' });
  await imports.prune();
  assert.deepEqual(await readdir(path.join(dataDir, '.project-imports')), []);
  assert.throws(() => imports.status(prepared.importId, `Bearer ${prepared.token}`), { status: 404 });
  assert.equal((await h.projects()).length, 1);
});

test('an active large ZIP outlives the ordinary ticket lifetime and gets a fresh ready ticket', async t => {
  const h = await harness(t), source = await h.source(), archive = await h.export(source);
  const dataDir = path.join(h.root, 'large-upload-lifetime');
  await mkdir(dataDir);
  const imports = await createProjectImports({ dataDir, ttlMs:120, maxPending:1 });
  t.after(() => imports.close());
  const request = new PassThrough();
  request.headers = { 'content-type':'application/zip', 'content-length':String(archive.length) };
  request.complete = false;
  const response = new EventEmitter();
  response.destroyed = false;
  response.writableEnded = false;
  const pending = imports.upload(request, response, () => 1000);
  pending.catch(() => {});
  request.write(archive.subarray(0, 32));
  await new Promise(resolve => setTimeout(resolve, 180));
  await imports.prune();
  request.complete = true;
  request.end(archive.subarray(32));
  const receipt = await pending;
  assert.equal(imports.status(receipt.importId, `Bearer ${receipt.token}`).state, 'ready');
  assert.ok(Date.parse(receipt.expiresAt) - Date.now() <= 120);
});

for (const [label, entries] of [
  ['aggregate media', Array.from({ length: 82 }, (_, index) => ({ name: `media/a_${index.toString(16).padStart(32, '0')}.gif`, bytes: gif, mutate({ header, directory }) { header.writeUInt32LE(100 * 1024 * 1024, 22); directory.writeUInt32LE(100 * 1024 * 1024, 24); } }))],
  ['aggregate text', Array.from({ length: 5 }, (_, index) => ({ name: `pages/p_${index}.md`, bytes: 'text', mutate({ header, directory }) { header.writeUInt32LE(16 * 1024 * 1024, 22); directory.writeUInt32LE(16 * 1024 * 1024, 24); } }))],
  ['manifest size', [{ name: 'manifest.json', bytes: '{}', mutate({ header, directory }) { header.writeUInt32LE(33 * 1024 * 1024, 22); directory.writeUInt32LE(33 * 1024 * 1024, 24); } }]],
  ['project size', [{ name: 'project.json', bytes: '{}', mutate({ header, directory }) { header.writeUInt32LE(9 * 1024 * 1024, 22); directory.writeUInt32LE(9 * 1024 * 1024, 24); } }]],
]) test(`ZIP ${label} quota is checked before decompression`, async t => {
  const h = await harness(t);
  const response = await h.api('/api/project-imports', { raw: zipFixture(entries, { deflate: true }) });
  assert.equal(response.status, 413, await response.text());
  assert.deepEqual(await h.temporary(), []); assert.deepEqual(await h.projects(), []);
});

test('ZIP entry counts are bounded before directory traversal', async t => {
  const h = await harness(t); const bytes = zipFixture([{ name: 'README.md', bytes: 'text' }]);
  bytes.writeUInt16LE(60004, bytes.length - 22 + 8); bytes.writeUInt16LE(60004, bytes.length - 22 + 10);
  const response = await h.api('/api/project-imports', { raw: bytes });
  assert.equal(response.status, 413); assert.deepEqual(await h.temporary(), []);
});

test('extra compressed bytes and inconsistent signed data descriptors are rejected', async t => {
  const h = await harness(t);
  for (const bytes of [
    zipFixture([{ name: 'README.md', bytes: 'text', trailing: Buffer.from('hidden-data') }], { deflate: true }),
    zipFixture([{ name: 'README.md', bytes: 'text', mutate({ trailer }) { trailer[4] ^= 1; } }], { deflate: true, descriptor: true }),
  ]) {
    const response = await h.api('/api/project-imports', { raw: bytes });
    assert.equal(response.status, 400, await response.text()); assert.deepEqual(await h.temporary(), []);
  }
});

test('declared archive uploads above the limit fail without receiving or staging their content', async t => {
  const h = await harness(t);
  const response = await new Promise((resolve, reject) => {
    const request = http.request(`${h.url}/api/project-imports`, { method: 'POST', headers: { 'Content-Type': 'application/zip', 'Content-Length': IMPORT_LIMITS.archiveBytes + 1 } }, response => {
      response.resume(); response.once('end', () => { request.destroy(); resolve(response); });
    });
    request.on('error', reject); request.end('ZIP!');
  });
  assert.equal(response.statusCode, 413); assert.deepEqual(await h.temporary(), []); assert.deepEqual(await h.projects(), []);
});
