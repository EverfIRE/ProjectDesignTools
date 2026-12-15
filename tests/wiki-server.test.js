import test from 'node:test';
import { fixtureLink } from './helpers/filesystem.js';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, readdir, rm, rename, open } from 'node:fs/promises';
import { tmpdir, hostname } from 'node:os';
import path from 'node:path';
import {projectRecordPath, projectMediaPath} from '../server/project-paths.js';
import http from 'node:http';
import { once } from 'node:events';
import WebSocket from 'ws';
import { createApp } from '../server/app.js';
import { createDefaultHome, createHomeModule } from '../public/core/home.js';
import { ProjectSession } from '../public/session.js';

const password = 'wiki-editor-password';
const readerPassword = 'wiki-reader-password';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR1sAAAAASUVORK5CYII=', 'base64');

function pages() {
  return [{ id: 'p_start', title: '入门指南', summary: '团队说明', icon: '📘', cover: 'sage', parentId: null, order: 0, tags: ['团队'], archived: false,
    createdAt: '2026-11-03T00:00:00.000Z', updatedAt: '2026-11-03T00:00:00.000Z', blocks: [
      { id: 'b_intro', type: 'markdown', span: 12, content: '欢迎协作', caption: '', url: '', assetId: '', alt: '', docId: '', pageId: '', tone: 'info', language: '', level: 2 },
    ] }];
}

class Peer {
  constructor(socket) {
    this.socket = socket; this.messages = []; this.waiters = [];
    socket.on('error', () => {});
    socket.on('message', buffer => {
      const message = JSON.parse(buffer.toString());
      const index = this.waiters.findIndex(waiter => waiter.matches(message));
      if (index < 0) this.messages.push(message);
      else this.waiters.splice(index, 1)[0].resolve(message);
    });
  }
  send(value) { this.socket.send(JSON.stringify(value)); }
  next(type, predicate = () => true) {
    const matches = message => message.type === type && predicate(message);
    const index = this.messages.findIndex(matches);
    if (index >= 0) return Promise.resolve(this.messages.splice(index, 1)[0]);
    return new Promise((resolve, reject) => {
      const waiter = { matches, resolve: value => { clearTimeout(timer); resolve(value); } };
      const timer = setTimeout(() => { this.waiters = this.waiters.filter(item => item !== waiter); reject(new Error(`Timed out waiting for ${type}`)); }, 3000);
      this.waiters.push(waiter);
    });
  }
}

async function harness(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'linkweave-wiki-'));
  const dataDir = path.join(root, 'data');
  const publicDir = path.join(root, 'public');
  await mkdir(publicDir);
  await writeFile(path.join(publicDir, 'index.html'), '<!doctype html><title>Wiki</title>');
  let app = await createApp({ dataDir, publicDir });
  t.after(async () => { await app.close(); await rm(root, { recursive: true, force: true }); });
  return {
    root, dataDir, publicDir,
    get app() { return app; }, get url() { return `http://127.0.0.1:${app.port}`; },
    async restart() { await app.close(); app = await createApp({ dataDir, publicDir }); },
    async api(route, body, token, extraHeaders = {}) {
      const response = await fetch(`${this.url}${route}`, { method: body === undefined ? 'GET' : 'POST', headers: {
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...extraHeaders,
      }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return { status: response.status, headers: response.headers, data: await response.json() };
    },
    async create(options = {}) {
      const result = await this.api('/api/projects', { name: '知识库', password, readerPassword, nickname: '编辑者', pages: pages(), ...options });
      assert.equal(result.status, 201, JSON.stringify(result.data));
      return { ...result.data, cookie: result.headers.get('set-cookie') };
    },
    async join(session, options = {}) {
      const result = await this.api(`/api/projects/${session.project.id}/join`, { password, nickname: '协作者', ...options });
      assert.equal(result.status, 200, JSON.stringify(result.data));
      return { ...result.data, cookie: result.headers.get('set-cookie') };
    },
    async peer(session,capabilities={}) {
      const socket = new WebSocket(`${this.url.replace('http:', 'ws:')}/ws`, { origin: this.url });
      const peer = new Peer(socket);
      await once(socket, 'open');
      peer.send({ type: 'hello', projectId: session.project.id, token: session.token, clientId: session.clientId, role: 'editor', ...capabilities });
      peer.snapshot = await peer.next('snapshot');
      return peer;
    },
    async upload(session, bytes = png, mime = 'image/png', name = '团队图片.png', extraHeaders = {}) {
      const response = await fetch(`${this.url}/api/projects/${session.project.id}/assets?name=${encodeURIComponent(name)}`, {
        method: 'POST', headers: { Authorization: `Bearer ${session.token}`, 'Content-Type': mime, ...extraHeaders }, body: bytes,
      });
      return { status: response.status, data: await response.json() };
    },
  };
}

const cookieHeader = session => session.cookie.split(';')[0];

test('renaming an authenticated member changes presence and future edits without rejoining or editing history',async t=>{
  const h=await harness(t), editor=await h.create(), reader=await h.join(editor,{role:'reader',password:readerPassword});
  const a=await h.peer(editor), b=await h.peer(reader);
  const url=h.url+'/api/v1/projects/'+editor.project.id+'/nickname';
  const rename=(token,nickname)=>fetch(url,{method:'PUT',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({nickname})});
  assert.equal((await rename('bad','invalid')).status,401);
  assert.equal((await rename(editor.token,'    ')).status,400);
  assert.equal((await rename(editor.token,'x'.repeat(49))).status,400);
  assert.deepEqual(await (await rename(editor.token,' 更新署名 ')).json(),{clientId:editor.clientId,nickname:'更新署名'});
  assert.equal((await rename(reader.token,'旁观者')).status,200);
  await b.next('peers',m=>m.peers.some(p=>p.clientId===editor.clientId&&p.nickname==='更新署名'));
  await a.next('peers',m=>m.peers.some(p=>p.clientId===reader.clientId&&p.nickname==='旁观者'&&p.role==='reader'));
  const current=await h.api('/api/projects/'+editor.project.id,undefined,editor.token);
  assert.deepEqual(current.data.project,editor.project);
  a.send({type:'op',opId:'profile_write',baseRevision:0,ops:[{kind:'block:update',pageId:'p_start',id:'b_intro',patch:{content:'实际修改'}}]});
  const changed=await b.next('update',m=>m.opId==='profile_write');
  assert.equal(changed.project.pages[0].updatedBy,'更新署名');
  assert.equal(changed.project.revision,1);
});

test('a paused upload leaves later uploads and edits unblocked, simultaneous retries publish once',async t=>{
  const h=await harness(t), user=await h.create(), peer=await h.peer(user);
  const assetPath='/api/projects/'+user.project.id+'/assets';
  let slow;
  const done=new Promise((resolve,reject)=>{
    slow=http.request(h.url+assetPath+'?name=pause.png',{method:'POST',headers:{Authorization:'Bearer '+user.token,'Content-Type':'image/png','Content-Length':png.length}},
      response=>{response.resume();response.on('end',()=>resolve(response.statusCode));});
    slow.on('error',reject);slow.write(png.subarray(0,8));
  });
  try {
    const dir=projectMediaPath(h.dataDir,user.project.id);
    for(let i=0;i<150;i++){
      if((await readdir(dir).catch(()=>[])).some(file=>file.startsWith('.upload-')))break;
      await new Promise(resolve=>setTimeout(resolve,10));
    }
    assert.ok((await readdir(dir)).some(file=>file.startsWith('.upload-')));
    peer.send({type:'op',opId:'independent',baseRevision:0,ops:[{kind:'project:rename',name:'同步编辑'}]});
    await peer.next('update',message=>message.opId==='independent');
    const up=()=>h.upload(user,png,'image/png','fast.png',{'Idempotency-Key':'same-file'});
    const [one,two]=await Promise.all([up(),up()]);
    assert.equal(one.status,201);assert.equal(two.status,201);
    assert.equal(one.data.asset.id,two.data.asset.id);
    const list=await h.api(assetPath,undefined,user.token);
    assert.equal(list.data.assets.length,1);
    const headers={Authorization:'Bearer '+user.token};
    const head=await fetch(h.url+one.data.asset.url,{headers,method:'HEAD'});
    assert.equal((await fetch(h.url+one.data.asset.url,{headers:{...headers,'If-None-Match':head.headers.get('etag')}})).status,304);
    assert.equal((await fetch(h.url+one.data.asset.url,{headers:{'If-None-Match':head.headers.get('etag')}})).status,401);
  } finally {slow.end(png.subarray(8));assert.equal(await done,201);}
});

test('project creation accepts session-supplied home layout and keeps imported authors through restart', async t => {
  const h = await harness(t), home = createDefaultHome();
  home.title = '工程项目'; home.modules.push(createHomeModule('content', { id: 'home_intro', block: { id: 'b_intro', type: 'markdown', content: '首页自定义内容' } }));
  const history = pages(); history[0].updatedBy = '历史作者';
  // Use the real HTTP endpoint while leaving browser connection lifecycle to session tests.
  const session = new ProjectSession();
  session.request = async (route, body) => { const response = await h.api(route, body); assert.equal(response.status, 201); return response.data; };
  session.enter = result => { session.project = result.project; };
  const created = await session.create({ name: '带布局创建', password, nickname: '创建者', pages: history, home });
  assert.equal(created.project.home?.title, '工程项目');
  assert.equal(created.project.home.modules.at(-1).block.content, '首页自定义内容');
  assert.equal(created.project.pages[0].updatedBy, '历史作者');
  const invalid = structuredClone(home); invalid.modules = invalid.modules.filter(item => item.type !== 'search');
  assert.equal((await h.api('/api/projects', { name: '无效首页', password, home: invalid })).status, 400);
  await h.restart();
  const restored = await h.join(created);
  assert.deepEqual(restored.project.home, created.project.home);
  assert.equal(restored.project.pages[0].updatedBy, '历史作者');
});

test('collaborators protect home conflicts and record authenticated page authors while readers cannot write', async t => {
  const h = await harness(t), created = await h.create({ nickname: '甲' });
  const other = await h.join(created, { nickname: '乙' }), reader = await h.join(created, { role: 'reader', password: readerPassword });
  const a = await h.peer(created), b = await h.peer(other), r = await h.peer(reader);
  const home = structuredClone(created.project.home); assert.ok(home, 'new server projects need a home layout'); home.title = '甲的首页';
  a.send({ type: 'op', opId: 'home_a', baseRevision: 0, actor: '伪造作者', ops: [{ kind: 'home:replace', home, expected: created.project.home }] });
  const first = await a.next('update', message => message.opId === 'home_a');
  assert.equal(first.project.home.title, '甲的首页');
  b.send({ type: 'op', opId: 'stale_home', baseRevision: 0, ops: [{ kind: 'home:replace', home: { ...home, title: '乙的过期草稿' }, expected: created.project.home }] });
  const conflict = await b.next('error', message => message.opId === 'stale_home');
  assert.equal(conflict.code, 'CONFLICT'); assert.equal(conflict.project.revision, 1); assert.equal(conflict.project.home.title, '甲的首页');
  b.send({ type: 'op', opId: 'page_b', baseRevision: 0, actor: '管理员', nickname: '管理员', ops: [{ kind: 'block:update', pageId: 'p_start', id: 'b_intro', patch: { content: '乙的内容' }, actor: '管理员' }] });
  const edited = await b.next('update', message => message.opId === 'page_b');
  assert.equal(edited.project.pages[0].updatedBy, '乙');
  const fakePage = { ...pages()[0], id: 'p_new', updatedBy: '管理员' };
  a.send({ type: 'op', opId: 'page_a', baseRevision: 2, ops: [{ kind: 'page:add', page: fakePage }] });
  const added = await a.next('update', message => message.opId === 'page_a');
  assert.equal(added.project.pages.find(page => page.id === 'p_new').updatedBy, '甲');
  a.send({ type: 'op', opId: 'noop_a', baseRevision: 3, ops: [{ kind: 'block:update', pageId: 'p_start', id: 'b_intro', patch: { content: '乙的内容' } }] });
  const noop = await a.next('update', message => message.opId === 'noop_a');
  assert.equal(noop.project.pages[0].updatedBy, '乙'); assert.equal(noop.project.pages[0].updatedAt, edited.project.pages[0].updatedAt);
  r.send({ type: 'op', opId: 'reader_home', baseRevision: 4, ops: [{ kind: 'home:replace', home: { ...home, title: '读者越权' }, expected: home }] });
  assert.equal((await r.next('error', message => message.opId === 'reader_home')).code, 'READ_ONLY');
  await h.restart();
  const persisted = await h.join(created);
  assert.equal(persisted.project.home.title, '甲的首页');
  assert.deepEqual(persisted.project.pages.map(page => page.updatedBy), ['乙', '甲']);
});

test('wiki creation persists pages and salted reader credentials, and returns an editor session', async t => {
  const h = await harness(t);
  const created = await h.create();
  assert.equal(created.role, 'editor');
  assert.equal(created.project.pages[0].blocks[0].content, '欢迎协作');
  assert.match(created.cookie, new RegExp(`Path=/api/projects/${created.project.id}/assets(?:;|$)`));
  assert.match(created.cookie, /HttpOnly/);
  assert.match(created.cookie, /SameSite=Strict/);
  assert.match(created.cookie, /Max-Age=86400/);
  assert.doesNotMatch(created.cookie, /; Secure/);
  const disk = await readFile(projectRecordPath(h.dataDir, created.project.id), 'utf8');
  assert.equal(disk.includes(password), false);
  assert.equal(disk.includes(readerPassword), false);
  assert.equal(JSON.parse(disk).readerPassword.algorithm, 'scrypt');
  await h.restart();
  const reader = await h.join(created, { role: 'reader', password: readerPassword });
  assert.equal(reader.role, 'reader');
  assert.equal(reader.project.pages[0].title, '入门指南');
});

test('reader credentials cannot obtain editor sessions and clients cannot invent roles', async t => {
  const h = await harness(t);
  const editor = await h.create();
  for (const role of [undefined, 'editor']) {
    const result = await h.api(`/api/projects/${editor.project.id}/join`, { nickname: '访客', password: readerPassword, ...(role ? { role } : {}) });
    assert.equal(result.status, 401);
  }
  const invalid = await h.api(`/api/projects/${editor.project.id}/join`, { nickname: '访客', password, role: 'owner' });
  assert.equal(invalid.status, 400);
  const reader = await h.join(editor, { role: 'reader' });
  assert.equal(reader.role, 'reader', 'editor password may deliberately request a restricted session');
  const secure = await h.api(`/api/projects/${editor.project.id}/join`, { nickname: '安全连接', password }, undefined, { 'X-Forwarded-Proto': 'https' });
  assert.match(secure.headers.get('set-cookie'), /; Secure/);
});

test('old project records without reader credentials or pages still join and migrate without graph loss', async t => {
  const h = await harness(t);
  const editor = await h.create({ readerPassword: undefined, pages: undefined });
  await h.app.close();
  const recordPath = projectRecordPath(h.dataDir, editor.project.id);
  const record = JSON.parse(await readFile(recordPath, 'utf8'));
  delete record.readerPassword; delete record.project.pages;
  await writeFile(recordPath, JSON.stringify(record));
  await h.restart();
  const joined = await h.join(editor, { role: 'reader' });
  assert.equal(joined.role, 'reader');
  assert.deepEqual(joined.project.pages, []);
  assert.deepEqual(joined.project.documents, editor.project.documents);
});

test('reader websocket operations and uploads are rejected by server state while live updates continue', async t => {
  const h = await harness(t);
  const editor = await h.create();
  const reader = await h.join(editor, { role: 'reader', password: readerPassword });
  const a = await h.peer(editor); const b = await h.peer(reader);
  assert.equal(b.snapshot.role, 'reader');
  assert.equal(b.snapshot.peers.find(peer => peer.clientId === reader.clientId).role, 'reader');
  b.send({ type: 'op', opId: 'forged_reader_edit', baseRevision: 0, role: 'editor', ops: [{ kind: 'project:rename', name: '越权' }] });
  assert.equal((await b.next('error')).code, 'READ_ONLY');
  assert.equal((await h.upload(reader)).status, 403);
  a.send({ type: 'op', opId: 'editor_page_update', baseRevision: 0, ops: [{ kind: 'page:update', pageId: 'p_start', patch: { title: '编辑已同步' } }] });
  const updated = await b.next('update');
  assert.equal(updated.project.pages[0].title, '编辑已同步');
  assert.equal(updated.project.name, '知识库');
  assert.equal(b.socket.readyState, WebSocket.OPEN);
});

test('page and block presence validate targets without requiring a graph cursor', async t => {
  const h = await harness(t);
  const editor = await h.create();
  const a = await h.peer(editor);
  const reader = await h.join(editor, { role: 'reader' }); const b = await h.peer(reader);
  b.send({ type: 'presence', pageId: 'p_start', blockId: 'b_intro' });
  const notice = await a.next('peers', message => message.peers.some(peer => peer.clientId === reader.clientId && peer.blockId === 'b_intro'));
  assert.equal(notice.peers.find(peer => peer.clientId === reader.clientId).pageId, 'p_start');
  for (const presence of [{ pageId: 'missing', blockId: null }, { pageId: 'p_start', blockId: 'missing' }, { pageId: null, blockId: 'b_intro' }]) {
    b.send({ type: 'presence', ...presence });
    assert.equal((await b.next('error')).code, 'INVALID_PRESENCE');
  }
  a.send({ type: 'op', opId: 'remove_present_block', baseRevision: 0, ops: [{ kind: 'block:remove', pageId: 'p_start', id: 'b_intro' }] });
  await a.next('update');
  const cleared = await a.next('peers', message => message.peers.some(peer => peer.clientId === reader.clientId && peer.pageId === 'p_start' && peer.blockId === null));
  assert.equal(cleared.peers.find(peer => peer.clientId === reader.clientId).blockId, null);
});

test('real editors merge independent block fields and a stale conditional edit returns the authoritative draft base', async t => {
  const h = await harness(t); const first = await h.create(); const second = await h.join(first);
  const a = await h.peer(first); const b = await h.peer(second);
  a.send({ type: 'op', opId: 'text_field', baseRevision: 0, ops: [{ kind: 'block:update', pageId: 'p_start', id: 'b_intro', patch: { content: '第一位编辑者的正文' }, expected: { content: '欢迎协作' } }] });
  b.send({ type: 'op', opId: 'caption_field', baseRevision: 0, ops: [{ kind: 'block:update', pageId: 'p_start', id: 'b_intro', patch: { caption: '另一位编辑者的说明' }, expected: { caption: '' } }] });
  const merged = await a.next('update', message => message.project.revision === 2);
  assert.equal(merged.project.pages[0].blocks[0].content, '第一位编辑者的正文');
  assert.equal(merged.project.pages[0].blocks[0].caption, '另一位编辑者的说明');
  b.send({ type: 'op', opId: 'stale_text', baseRevision: 0, ops: [{ kind: 'block:update', pageId: 'p_start', id: 'b_intro', patch: { content: '尚未保存的草稿' }, expected: { content: '欢迎协作' } }] });
  const rejected = await b.next('error', message => message.opId === 'stale_text');
  assert.equal(rejected.code, 'CONFLICT'); assert.equal(rejected.project.revision, 2);
  assert.equal(rejected.project.pages[0].blocks[0].content, '第一位编辑者的正文');
  const disk = JSON.parse(await readFile(projectRecordPath(h.dataDir, first.project.id), 'utf8'));
  assert.deepEqual(disk.project, merged.project);
});

test('uploads return references and readers can list and stream the same bytes with scoped media cookies', async t => {
  const h = await harness(t);
  const editor = await h.create();
  const reader = await h.join(editor, { role: 'reader', password: readerPassword });
  const uploaded = await h.upload(editor);
  assert.equal(uploaded.status, 201);
  const { asset } = uploaded.data;
  assert.deepEqual(Object.keys(asset).sort(), ['id', 'mime', 'name', 'size', 'url']);
  assert.equal(asset.name, '团队图片.png'); assert.equal(asset.mime, 'image/png'); assert.equal(asset.size, png.length);
  assert.equal(asset.url, `/api/projects/${editor.project.id}/assets/${asset.id}`);
  const listing = await h.api(`/api/projects/${editor.project.id}/assets`, undefined, reader.token);
  assert.deepEqual(listing.data.assets, [asset]);
  const response = await fetch(`${h.url}${asset.url}`, { headers: { Cookie: cookieHeader(reader) } });
  assert.equal(response.status, 200); assert.equal(response.headers.get('content-type'), 'image/png');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), png);
  assert.equal((await fetch(`${h.url}${asset.url}`)).status, 401);
  assert.equal((await fetch(`${h.url}${asset.url}?token=${reader.token}`)).status, 400);
  assert.equal((await h.api(`/api/projects/${editor.project.id}/assets`, undefined, undefined, { Cookie: cookieHeader(reader) })).status, 401);
  const projectRecord = JSON.parse(await readFile(projectRecordPath(h.dataDir, editor.project.id), 'utf8'));
  assert.equal(projectRecord.project.revision, 0);
  assert.equal(JSON.stringify(projectRecord).includes(png.toString('base64')), false);
});

test('media serves HEAD and bounded single byte ranges including suffixes and invalid ranges', async t => {
  const h = await harness(t); const editor = await h.create();
  const { data: { asset }, status } = await h.upload(editor); assert.equal(status, 201);
  const headers = { Authorization: `Bearer ${editor.token}` };
  const head = await fetch(`${h.url}${asset.url}`, { method: 'HEAD', headers });
  assert.equal(head.status, 200); assert.equal(Number(head.headers.get('content-length')), png.length);
  assert.equal((await head.arrayBuffer()).byteLength, 0); assert.equal(head.headers.get('accept-ranges'), 'bytes');
  for (const [range, start, end] of [['bytes=0-7', 0, 7], ['bytes=8-', 8, png.length - 1], ['bytes=-5', png.length - 5, png.length - 1], ['bytes=0-99999', 0, png.length - 1]]) {
    const response = await fetch(`${h.url}${asset.url}`, { headers: { ...headers, Range: range } });
    assert.equal(response.status, 206);
    assert.equal(response.headers.get('content-range'), `bytes ${start}-${end}/${png.length}`);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), png.subarray(start, end + 1));
  }
  for (const range of ['bytes=99999-', 'bytes=7-2', 'bytes=-0', 'bytes=0-1,5-8', 'items=0-1']) {
    const response = await fetch(`${h.url}${asset.url}`, { headers: { ...headers, Range: range } });
    assert.equal(response.status, 416); assert.equal(response.headers.get('content-range'), `bytes */${png.length}`);
  }
});

test('media authorization isolates projects and existing URLs survive restart only after rejoining', async t => {
  const h = await harness(t); const editor = await h.create(); const other = await h.create();
  const uploaded = await h.upload(editor); assert.equal(uploaded.status, 201);
  const { asset } = uploaded.data;
  assert.equal((await fetch(`${h.url}${asset.url}`, { headers: { Authorization: `Bearer ${other.token}` } })).status, 403);
  assert.equal((await fetch(`${h.url}${asset.url}`, { headers: { Cookie: cookieHeader(other) } })).status, 401);
  assert.equal((await fetch(`${h.url}${asset.url}`, { headers: { Cookie: `${cookieHeader(editor).split('=')[0]}=${other.token}` } })).status, 403);
  await h.restart();
  assert.equal((await fetch(`${h.url}${asset.url}`, { headers: { Cookie: cookieHeader(editor) } })).status, 401);
  const reader = await h.join(editor, { role: 'reader', password: readerPassword });
  const restored = await fetch(`${h.url}${asset.url}`, { headers: { Cookie: cookieHeader(reader) } });
  assert.equal(restored.status, 200); assert.deepEqual(Buffer.from(await restored.arrayBuffer()), png);
  assert.deepEqual((await h.api(`/api/projects/${editor.project.id}/assets`, undefined, reader.token)).data.assets, [asset]);
});

test('media validates allowed signatures, declared MIME, file names and cross-origin uploads', async t => {
  const h = await harness(t); const editor = await h.create();
  const fixtures = [
    ['image/jpeg', 'photo.jpg', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 2, 0xff, 0xd9])],
    ['image/gif', 'loop.gif', Buffer.from('47494638396101000100800000000000ffffff2c00000000010001000002024401003b', 'hex')],
    ['image/webp', 'photo.webp', Buffer.from('5249464616000000574542505650384c0a0000002f0000000007d0fffe00', 'hex')],
    ['video/mp4', 'clip.mp4', Buffer.from('000000186674797069736f6d0000020069736f6d69736f32', 'hex')],
    ['video/webm', 'clip.webm', Buffer.from('1a45dfa38b4282847765626d42878102', 'hex')],
    ['video/ogg', 'clip.ogv', Buffer.concat([Buffer.from('OggS\x00'), Buffer.alloc(22)])],
  ];
  for (const [mime, name, bytes] of fixtures) {
    const result = await h.upload(editor, bytes, mime, name);
    assert.equal(result.status, 201, `${mime}: ${JSON.stringify(result.data)}`);
    assert.equal(result.data.asset.mime, mime);
  }
  for (const [bytes, mime, name] of [
    [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'image/svg+xml', 'bad.svg'],
    [Buffer.from('<script>alert(1)</script>'), 'text/html', 'bad.html'],
    [Buffer.from('<html>wrong signature</html>'), 'image/png', 'fake.png'],
    [png, 'video/mp4', 'wrong.mp4'], [png, 'image/png', '../outside.png'], [png, 'image/png', 'line\nbreak.png'], [Buffer.alloc(0), 'image/png', 'empty.png'],
  ]) assert.ok([400, 415].includes((await h.upload(editor, bytes, mime, name)).status), `${mime}: ${name}`);
  assert.equal((await h.upload(editor, png, 'image/png', 'origin.png', { Origin: 'https://evil.example' })).status, 403);
  const files = await readdir(projectMediaPath(h.dataDir, editor.project.id));
  assert.equal(files.some(file => file.endsWith('.tmp')), false);
  assert.equal((await h.api(`/api/projects/${editor.project.id}/assets`, undefined, editor.token)).data.assets.length, fixtures.length);
});

test('oversized media is rejected before transfer and interrupted writes leave no published assets or temporary files', async t => {
  const h = await harness(t); const editor = await h.create();
  const route = `${h.url}/api/projects/${editor.project.id}/assets?name=large.mp4`;
  for (const [name, mime, size] of [['large.mp4', 'video/mp4', 6_000_000_001],
    ['large.mov', 'video/quicktime', 6_000_000_001], ['large.mp3', 'audio/mpeg', 6_000_000_001],
    ['large.flac', 'audio/flac', 6_000_000_001], ['large.webm', 'video/webm', 104_857_601]]) {
    const status = await new Promise((resolve, reject) => {
      const request = http.request(`${h.url}/api/projects/${editor.project.id}/assets?name=${name}`, {
        method:'POST', agent:false, headers:{ Authorization:`Bearer ${editor.token}`, 'Content-Type':mime, 'Content-Length':size },
      }, response => {
        response.resume();
        response.once('end', () => { request.destroy(); resolve(response.statusCode); });
      });
      request.on('error', reject);
      request.setTimeout(5000, () => request.destroy(Error(`Size limit for ${mime} was not enforced before reading the upload`)));
      request.flushHeaders();
    });
    assert.equal(status, 413, mime);
  }
  const fileList = () => readdir(projectMediaPath(h.dataDir, editor.project.id)).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const request = http.request(route, { method: 'POST', headers: {
    Authorization:`Bearer ${editor.token}`, 'Content-Type':'video/mp4', 'Content-Length':6_000_000_000,
  } });
  t.after(() => request.destroy());
  request.on('error', () => {});
  request.write(Buffer.from('000000186674797069736f6d0000020069736f6d69736f32', 'hex'));
  for (let attempt = 0; attempt < 100 && !(await fileList()).length; attempt++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.ok((await fileList()).some(name => name.endsWith('.tmp')));
  request.destroy();
  for (let attempt = 0; attempt < 100 && (await fileList()).length; attempt++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.deepEqual(await fileList(), []);
  const listing = await h.api(`/api/projects/${editor.project.id}/assets`, undefined, editor.token);
  assert.deepEqual(listing.data.assets, []);
  await h.restart();
  const files = await readdir(projectMediaPath(h.dataDir, editor.project.id)).catch(error => error.code === 'ENOENT' ? [] : Promise.reject(error));
  assert.deepEqual(files, []);
});

test('media bytes and project asset directories cannot be replaced by symlinks', async t => {
  const h = await harness(t); const editor = await h.create();
  const result = await h.upload(editor); assert.equal(result.status, 201);
  const { asset } = result.data;
  const directory = projectMediaPath(h.dataDir, editor.project.id);
  const files = await readdir(directory);
  const bytesFile = files.find(name => name.startsWith(asset.id) && !name.endsWith('.json'));
  assert.ok(bytesFile);
  const secret = path.join(h.root, 'secret.png'); await writeFile(secret, png);
  await rm(path.join(directory, bytesFile));
  if(await fixtureLink(t,secret,path.join(directory,bytesFile),{label:'media byte file symbolic-link rejection'})){
    const leaked = await fetch(`${h.url}${asset.url}`, { headers: { Authorization: `Bearer ${editor.token}` } });
    assert.equal(leaked.status, 403);
  }
  await rename(directory, `${directory}-saved`);
  if(await fixtureLink(t,`${directory}-saved`,directory,{directory:true,label:'media directory reparse-point rejection'}))assert.equal((await h.upload(editor)).status, 403);
  const traversal = await fetch(`${h.url}/api/projects/${editor.project.id}/assets/%2e%2e%2fsecret.png`, { headers: { Authorization: `Bearer ${editor.token}` } });
  assert.ok(traversal.status >= 400);
});

test('the project media quota includes persisted bytes and serializes competing uploads', async t => {
  const h = await harness(t); const editor = await h.create();
  // Seed persisted media lengths without transferring gigabytes over HTTP.
  const quota = 8 * 1024 * 1024 * 1024;
  const sample = await readFile(new URL('../public/assets/collaboration-flow.mp4', import.meta.url));
  const uploaded = [];
  for (const name of ['first.mp4', 'second.mp4']) {
    const result = await h.upload(editor, sample, 'video/mp4', name);
    assert.equal(result.status, 201);
    uploaded.push(result.data.asset);
  }
  await h.app.close();
  const directory = projectMediaPath(h.dataDir, editor.project.id);
  for (const [index, asset] of uploaded.entries()) {
    const size = index === 0 ? 6_000_000_000 : quota - 6_000_000_000 - png.length;
    const handle = await open(path.join(directory, `${asset.id}.bin`), 'r+');
    try { await handle.truncate(size); } finally { await handle.close(); }
    const manifestPath = path.join(directory,`${asset.id}.json`);
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    manifest.size = size; await writeFile(manifestPath, JSON.stringify(manifest));
  }
  await h.restart();
  const joined = await h.join(editor);
  const chunkedStatus = await new Promise((resolve, reject) => {
    const request = http.request(`${h.url}/api/projects/${editor.project.id}/assets?name=overflow.png`, { method: 'POST', headers: { Authorization: `Bearer ${joined.token}`, 'Content-Type': 'image/png' } }, response => { response.resume(); resolve(response.statusCode); });
    request.on('error', reject); request.write(png); request.end(Buffer.from([0]));
  });
  assert.equal(chunkedStatus, 413, 'streaming uploads must enforce the project budget even without Content-Length');
  const competing = await Promise.all([h.upload(joined), h.upload(joined)]);
  assert.deepEqual(competing.map(result => result.status).sort(), [201, 413]);
  const listing = await h.api(`/api/projects/${editor.project.id}/assets`, undefined, joined.token);
  assert.equal(listing.data.assets.reduce((total, asset) => total + asset.size, 0), quota);
  assert.equal((await readdir(directory)).some(name => name.endsWith('.tmp')), false);
});

test('wiki responses allow direct external HTTP(S) image and video media under CSP', async t => {
  const h = await harness(t);
  const response = await fetch(h.url);
  const csp = response.headers.get('content-security-policy');
  assert.match(csp, /img-src[^;]*http:[^;]*https:/);
  assert.match(csp, /media-src[^;]*http:[^;]*https:/);
});

test('stale-lock recovery never removes the live lock won by another concurrent starter', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'linkweave-recovery-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  for (let round = 0; round < 20; round++) {
    await writeFile(path.join(directory, '.linkweave.lock'), JSON.stringify({ pid: 2147483647, host: hostname(), nonce: `stale_${round}` }));
    const attempts = await Promise.allSettled(Array.from({ length: 16 }, () => createApp({ dataDir: directory })));
    const applications = attempts.filter(result => result.status === 'fulfilled').map(result => result.value);
    try { assert.equal(applications.length, 1, `round ${round}: stale recovery must preserve the new live writer's lock`); }
    finally { await Promise.all(applications.map(app => app.close())); }
  }
});

test('mixed clients receive compatible peer transitions and the same revision with private receipts',async t=>{
  const h=await harness(t),initial=pages();
  initial[0].blocks[0].content='原文'.repeat(10000);
  const owner=await h.create({pages:initial}),other=await h.join(owner),reader=await h.join(owner,{role:'reader',password:readerPassword});
  const current=await h.peer(owner,{projectEncoding:'compact',peerChanges:true,peerPatches:true,projectPatches:true});
  const older=await h.peer(other,{projectEncoding:'compact',peerChanges:true});
  const legacy=await h.peer(reader);
  const baseline=await current.next('peers',m=>m.peers.length===3);
  const {applyPeerPatches,applyProjectChanges}=await import('../public/core/collaboration-updates.js');
  const presence={type:'presence',surface:'article',pageId:'p_start',blockId:'b_intro',cursor:{x:.3,y:.4},
    range:{field:'content',start:0,end:2},selection:['b_intro']};
  older.send(presence);
  const first=await current.next('peer-patches');
  const enriched=applyPeerPatches(baseline.peers,first.patches);
  assert.deepEqual(enriched.find(p=>p.clientId===other.clientId).range,presence.range);
  older.send({...presence,cursor:{x:.5,y:.4}});
  const move=await current.next('peer-patches');
  assert.deepEqual(move.patches,[[other.clientId,{cursor:{x:.5,y:.4}}]]);
  assert.equal((await older.next('peer-changes',m=>m.peers.some(p=>p.cursor?.x===.5))).peers[0].nickname,other.nickname);
  await legacy.next('peers',m=>m.peers.some(p=>p.cursor?.x===.5));
  older.send({type:'presence',surface:'workspace',pageId:null});
  const stopped=applyPeerPatches(enriched,(await current.next('peer-patches')).patches);
  assert.equal(stopped.find(p=>p.clientId===other.clientId).range,undefined);
  const content=initial[0].blocks[0].content+'新';
  current.send({type:'op',baseRevision:0,opId:'mixed_op',ops:[{kind:'block:update',pageId:'p_start',id:'b_intro',patch:{content}}]});
  const [small,whole,full]=await Promise.all([current,older,legacy].map(p=>p.next('update')));
  assert.deepEqual(small.recentOpIds,['mixed_op']);
  assert.deepEqual(whole.recentOpIds,[]);assert.deepEqual(full.recentOpIds,[]);
  assert.ok(JSON.stringify(small).length<1000);
  assert.equal(whole.changes.pages.items[0].blocks[0].content,content);
  assert.deepEqual(applyProjectChanges(current.snapshot.project,small.changes),full.project);
  older.socket.close();
  await current.next('peers',m=>m.peers.length===2&&!m.peers.some(p=>p.clientId===other.clientId));
});
