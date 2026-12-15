import test from 'node:test';
import { fixtureLink } from './helpers/filesystem.js';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, open, readFile, writeFile, readdir, realpath, rm, cp, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {projectMediaPath, projectRecordPath} from '../server/project-paths.js';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { once } from 'node:events';
import WebSocket from 'ws';
import { createApp } from '../server/app.js';
import { collectMediaReferences, rewriteProjectMedia } from '../server/backup.js';
import { safeRoot } from '../server/backup-files.js';
import { createDefaultHome, createHomeModule } from '../public/core/home.js';
import { openPortableZip } from '../public/core/portable-archive.js';
import { readProjectBackup } from '../public/project-transfer.js';
import { normalizeSmartDocument } from '../public/core/smart-document.js';
import { projectSmartRecords } from '../public/core/smart-document-query.js';
import { ocrAttachmentSignature } from '../public/core/smart-document-ocr.js';

const run = promisify(execFile);
const editorPassword = 'backup-editor-password';
const readerPassword = 'backup-reader-password';
const restoredPassword = 'fresh-restored-password';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR1sAAAAASUVORK5CYII=', 'base64');

test('backup roots resolve ordinary Windows path aliases to their on-disk directory', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'linkweave-backup-root-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const canonical = await realpath(directory);
  const configured = process.platform === 'win32'
    ? directory.replace(/^[A-Za-z]:/, drive => drive === drive.toLowerCase() ? drive.toUpperCase() : drive.toLowerCase())
    : canonical;
  assert.equal(await safeRoot(configured), canonical);
});

test('only editors can clean unreferenced project media after permanent deletion',async t=>{
 const h=await harness(t),editor=await h.create('清理媒体'),id=editor.project.id,reader=await h.join(id);
 const unused=await h.upload(editor,png,'image/png','孤立.png'),reused=await h.upload(editor,png,'image/png','复用.png');
 const pagePrefix=`/api/projects/${id}`,cleanup=token=>h.api(pagePrefix+'/assets/cleanup',{token,body:{ids:[unused.id,reused.id]}});
 let project=await h.edit(editor,[
  {kind:'page:archive',pageId:'p_archived',archived:false},
  {kind:'block:add',pageId:'p_archived',block:{id:'unused_media',type:'image',url:unused.url}},
  {kind:'block:add',pageId:'p_archived',block:{id:'reused_media',type:'image',url:reused.url}},
  {kind:'block:update',pageId:'p_home',id:'b_text',patch:{content:`![仍有引用](${reused.url}#keep)`}},
  {kind:'page:archive',pageId:'p_archived',archived:true},
 ],'attach_before_archive');
 assert.equal((await cleanup(reader.token)).status,403);
 const protectedFiles=await cleanup(editor.token);
 assert.equal(protectedFiles.status,200);
 assert.deepEqual((await protectedFiles.json()).kept,[unused.id,reused.id]);
 project=await h.edit(editor,[{kind:'page:purge',pageId:'p_archived',expectedRevision:project.revision}],'purge_for_cleanup');
 assert.equal(project.pages.some(page=>page.id==='p_archived'),false);
 const result=await cleanup(editor.token);
 assert.equal(result.status,200);
 assert.deepEqual(await result.json(),{removed:[unused.id],kept:[reused.id]});
 assert.equal((await h.api(unused.url,{token:editor.token})).status,404);
 assert.equal((await h.api(reused.url,{token:editor.token})).status,200);
});
const gif = Buffer.from('47494638396101000100800000000000ffffff2c00000000010001000002024401003b', 'hex');
const mp4 = Buffer.from('000000186674797069736f6d0000020069736f6d69736f32', 'hex');
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const cli = fileURLToPath(new URL('../scripts/restore-backup.mjs', import.meta.url));

test('asset replacement keeps its URL and rejects stale range and write preconditions', async t => {
  const h = await harness(t);
  const editor = await h.create('附件换版');
  const original = Buffer.from('original'), replacement = Buffer.from('replaced');
  const asset = await h.upload(editor, original, 'text/plain', 'note.txt');
  const headers = {Authorization:`Bearer ${editor.token}`};
  const before = await fetch(h.url + asset.url, {headers});
  assert.equal(await before.text(), 'original');
  const ticket = await h.api(`/api/v1/projects/${editor.project.id}/export-ticket`,{method:'POST',token:editor.token});
  assert.equal(ticket.status,201);
  const backup = await ticket.json();
  const putHeaders = {...headers, 'Content-Type':'text/plain', 'X-Asset-Sha256':sha256(replacement),
    'X-Expected-Revision':String(editor.project.revision), 'Idempotency-Key':'replace_note'};
  const updated = await fetch(h.url + asset.url, {method:'PUT',headers:putHeaders,body:replacement});
  assert.equal(updated.status, 200, await updated.clone().text());
  const {revision, asset: saved} = await updated.json();
  assert.equal(revision, editor.project.revision + 1);
  assert.equal(saved.url, asset.url);
  const retry = await fetch(h.url + asset.url, {method:'PUT',headers:putHeaders,body:replacement});
  assert.equal(retry.status, 200);
  assert.equal((await retry.json()).revision, revision);
  const after = await fetch(h.url + asset.url, {headers});
  assert.equal(await after.text(), 'replaced');
  assert.notEqual(after.headers.get('etag'), before.headers.get('etag'));
  assert.equal((await fetch(h.url + asset.url, {
    headers:{...headers, Range:'bytes=0-2', 'If-Match':before.headers.get('etag')},
  })).status, 412);
  const oldArchive = await openPortableZip(await (await fetch(h.url + backup.url)).blob());
  assert.equal(await (await oldArchive.read(`media/${asset.id}.txt`)).text(),'original');
  const current = await h.api(`/api/v1/projects/${editor.project.id}/export`,{token:editor.token});
  const newArchive = await openPortableZip(await current.blob());
  assert.equal(await (await newArchive.read(`media/${asset.id}.txt`)).text(),'replaced');
  await h.restart();
  const reader = await h.join(editor.project.id);
  const reopened = await h.api(asset.url, {token:reader.token});
  assert.equal(await reopened.text(), 'replaced');
});

test('same-size attachment replacement retains the OCR snapshot and invalidates its current projection', async t => {
  const h = await harness(t), editor = await h.create('附件派生');
  const replacement = Buffer.from(gif);
  replacement[13] ^= 1;
  const asset = await h.upload(editor,gif,'image/gif','plate.gif');
  const image = {url:asset.url,name:asset.name,mime:asset.mime,size:asset.size};
  const snapshot = {kind:'licensePlate',sourceSignature:ocrAttachmentSignature([image]),status:'recognized',
    documents:[{fileName:image.name,facts:{plateNumber:'0123'}}]};
  const smartTable = normalizeSmartDocument({version:1,activeTableId:'table',tables:[{
    id:'table',title:'记录',fields:[{id:'files',title:'附件',type:'attachment'},
      {id:'ocr',title:'识别',type:'ocrRecognition',ocrRecognitionSettings:{kind:'licensePlate',sourceFieldId:'files',parts:['plateNumber'],autoUpdate:true}},
      {id:'plate',title:'车牌',type:'ocrResult',ocrOutputSettings:{recognitionFieldId:'ocr',kind:'licensePlate',part:'plateNumber'}}],
    records:[{id:'row',values:{files:[image],ocr:snapshot}}],views:[{id:'grid',type:'grid',title:'表格'}],
  }]});
  const projectPath = `/api/v1/projects/${editor.project.id}`;
  const saved = await h.edit(editor,[{kind:'resource:add',resource:{id:'plates',type:'smartTable',name:'识别表',smartTable}}],'create_plates');
  const view = project => {
    const document = project.resources.find(item=>item.id === 'plates').smartTable;
    return {stored:document.tables[0].records[0].values, projected:projectSmartRecords(document,document.tables[0])[0].values};
  };
  assert.equal(view(saved).projected.plate,'0123');
  const written = await fetch(h.url+asset.url,{method:'PUT',body:replacement,headers:{
    Authorization:`Bearer ${editor.token}`,'Content-Type':'image/gif','X-Asset-Sha256':sha256(replacement),
    'X-Expected-Revision':String(saved.revision),'Idempotency-Key':'replace_plate',
  }});
  assert.equal(written.status,200,await written.clone().text());
  const current = await (await h.api(projectPath,{token:editor.token})).json();
  const after = view(current.project);
  assert.equal(after.stored.files[0].sha256,sha256(replacement));
  assert.equal(after.stored.ocr.sourceSignature,snapshot.sourceSignature);
  assert.equal(after.projected.plate,null);
});

test('a browser restore rewrites an encoded owned Markdown attachment path and preserves its fragment', async t => {
  const h=await harness(t), editor=await h.create('备份媒体链接');
  const asset=await h.upload(editor,gif,'image/gif','backup.gif');
  // Encode a character in the attachment ID without changing the actual target.
  const url=asset.url.replace(/(\/a_)(.)/,(_, stem,digit)=>stem+'%'+digit.charCodeAt(0).toString(16));
  await h.edit(editor,[{kind:'block:update',pageId:'p_home',id:'b_text',patch:{content:`[附件](${url}#keep)`}}],'link_owned_asset');
  const archive=await h.api(`/api/v1/projects/${editor.project.id}/export`,{token:editor.token});
  assert.equal(archive.status,200);
  const restored=await readProjectBackup(await archive.blob());
  assert.equal(restored.project.pages.find(item=>item.id==='p_home').blocks.find(item=>item.id==='b_text').content,
    `[附件](local-asset:${asset.id}#keep)`);
});

test('an export leases its revision while another client saves a replacement',async t=>{
  const h=await harness(t),editor=await h.create('并行归档');
  const asset=await h.upload(editor,gif,'image/gif','pinned.gif');
  const base=`/api/v1/projects/${editor.project.id}`, token=editor.token;
  const handle=await open(path.join(projectMediaPath(h.dataDir, editor.project.id),asset.id+'.bin'),'r');
  const prototype=Object.getPrototypeOf(handle), original=prototype.createReadStream;
  await handle.close();
  const {promise:started,resolve:markStarted}=Promise.withResolvers();
  const {promise:resume,resolve:release}=Promise.withResolvers();
  let intercepted=false;
  t.mock.method(prototype,'createReadStream',function(options) {
    const stream=original.call(this,options);
    if (!intercepted && options?.start===0 && options.end===undefined) {
      intercepted=true;
      markStarted();
      const iterator=stream[Symbol.asyncIterator].bind(stream);
      stream[Symbol.asyncIterator]=async function* () { await resume; yield* iterator(); };
    }
    return stream;
  });
  const archive=h.api(base+'/export',{token});
  try {
    await Promise.race([started,archive.then(()=>{throw Error('Archive finished before reading pinned bytes');})]);
    const replacement=Buffer.from(gif);
    replacement[13]^=1;
    const written=await fetch(h.url+asset.url,{method:'PUT',body:replacement,signal:AbortSignal.timeout(5000),headers:{
      Authorization:`Bearer ${token}`,'Content-Type':'image/gif','X-Asset-Sha256':sha256(replacement),
      'X-Expected-Revision':'0','Idempotency-Key':'pinned_replacement',
    }});
    assert.equal(written.status,200,await written.clone().text());
    assert.equal((await written.json()).revision,1);
  } finally { release(); }
  const zip=await openPortableZip(await (await archive).blob());
  const oldBytes=Buffer.from(await (await zip.read(`media/${asset.id}.gif`)).arrayBuffer());
  assert.deepEqual(oldBytes,gif);
  assert.equal(JSON.parse(await (await zip.read('project.json')).text()).revision,0);
});

function documentFixture() {
  const node = (id, label, x) => ({ id, label, x, y: 0, width: 160, height: 64, shape: 'rounded', color: 'mint' });
  return { id: 'd_flow', name: '保留连接点', mode: 'graph', source: '', graph: { direction: 'LR',
    nodes: [node('n_start', '起点', 0), node('n_end', '终点', 300)], groups: [],
    edges: [{ id: 'e_flow', source: 'n_start', target: 'n_end', sourcePort: 'bottom', targetPort: 'left', label: '流程', direction: 'forward', style: 'solid' }],
  } };
}

async function harness(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'linkweave-backup-'));
  const dataDir = path.join(root, 'data'); const publicDir = path.join(root, 'public');
  await mkdir(path.join(publicDir, 'assets'), { recursive: true });
  await writeFile(path.join(publicDir, 'index.html'), '<!doctype html><title>Backup</title>');
  await writeFile(path.join(publicDir, 'assets', 'bundled.gif'), gif);
  let app = await createApp({ dataDir, publicDir });
  t.after(async () => { await app.close(); await rm(root, { recursive: true, force: true }); });
  const h = {
    root, dataDir, publicDir, get app() { return app; }, get url() { return `http://127.0.0.1:${app.port}`; },
    async stop() { await app.close(); },
    async restart() { await app.close(); app = await createApp({ dataDir, publicDir }); },
    async api(route, { body, token, method = body === undefined ? 'GET' : 'POST', headers = {} } = {}) {
      return fetch(`${h.url}${route}`, { method, headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    },
    async create(name = '整库备份', options = {}) {
      const response = await h.api('/api/projects', { body: { name, password: editorPassword, readerPassword, documents: [documentFixture()], pages: [
        { id: 'p_home', title: '知识库首页', summary: '完整内容', icon: '📘', cover: 'blue', parentId: null, order: 0, tags: ['保留标签'], archived: false, createdAt: '2026-11-03T00:00:00.000Z', updatedAt: '2026-11-03T00:00:00.000Z', blocks: [
          { id: 'b_text', type: 'markdown', content: '正文' }, { id: 'b_diagram', type: 'diagram', docId: 'd_flow' },
          { id: 'b_bundled', type: 'image', url: '/assets/bundled.gif', alt: '内置动图' },
        ] },
        { id: 'p_archived', title: '已归档页面', parentId: 'p_home', order: 10, archived: true, createdAt: '2026-11-03T00:00:00.000Z', updatedAt: '2026-11-03T00:00:00.000Z', blocks: [] },
      ], ...options } });
      const data = await response.json(); assert.equal(response.status, 201, JSON.stringify(data)); return data;
    },
    async join(id, password = readerPassword, role = 'reader') {
      const response = await h.api(`/api/projects/${id}/join`, { body: { password, role } });
      assert.equal(response.status, 200); return response.json();
    },
    async upload(session, bytes, mime, name) {
      const response = await fetch(`${h.url}/api/projects/${session.project.id}/assets?name=${encodeURIComponent(name)}`, { method: 'POST', headers: { Authorization: `Bearer ${session.token}`, 'Content-Type': mime }, body: bytes });
      assert.equal(response.status, 201); return (await response.json()).asset;
    },
    async edit(session, ops, opId = 'backup_change') {
      const socket = new WebSocket(`${h.url.replace('http:', 'ws:')}/ws`, { origin: h.url });
      const result = new Promise((resolve, reject) => {
        const timeout = setTimeout(() => { socket.terminate(); reject(new Error('WebSocket edit timeout')); }, 5000);
        socket.on('error', reject);
        socket.on('message', bytes => {
          const message = JSON.parse(bytes);
          if (message.type === 'snapshot') socket.send(JSON.stringify({ type: 'op', opId, baseRevision: message.project.revision, ops }));
          if (message.type === 'error') { clearTimeout(timeout); socket.close(); reject(new Error(message.message)); }
          if (message.type === 'update' && message.opId === opId) { clearTimeout(timeout); socket.close(); resolve(message.project); }
        });
      });
      await once(socket, 'open');
      socket.send(JSON.stringify({ type: 'hello', projectId: session.project.id, token: session.token, clientId: session.clientId }));
      return result;
    },
    async extract(response, label = 'backup') {
      assert.equal(response.status, 200, await (response.status === 200 ? Promise.resolve('') : response.text()));
      assert.equal(response.headers.get('content-type'), 'application/zip');
      const archive = path.join(root, `${label}.zip`); const directory = path.join(root, label);
      const bytes = Buffer.from(await response.arrayBuffer());
      await writeFile(archive, bytes);
      // Python's independent ZIP parser checks CRCs, sizes and central-directory offsets.
      const { stdout } = await run(process.platform==='win32'?'python':'python3', ['-X','utf8','-c', 'import sys,zipfile,json\nwith zipfile.ZipFile(sys.argv[1]) as z:\n assert z.testzip() is None\n assert len(z.namelist()) == len(set(z.namelist()))\n z.extractall(sys.argv[2])\n print(json.dumps(z.namelist()))', archive, directory]);
      return { bytes, directory, names: JSON.parse(stdout), manifest: JSON.parse(await readFile(path.join(directory, 'manifest.json'), 'utf8')), project: JSON.parse(await readFile(path.join(directory, 'project.json'), 'utf8')) };
    },
  };
  return h;
}

async function populate(h) {
  const session = await h.create();
  const assets = [];
  for (const [bytes, mime, name] of [[png, 'image/png', '图片.png'], [gif, 'image/gif', '动图.gif'], [mp4, 'video/mp4', '视频.mp4']]) assets.push(await h.upload(session, bytes, mime, name));
  const project = await h.edit(session, [
    { kind: 'block:update', pageId: 'p_home', id: 'b_text', patch: { content: `![行内图片](${assets[0].url})\n\n[远程媒体](https://example.invalid/video.mp4)` } },
    { kind: 'block:add', pageId: 'p_home', block: { id: 'b_gif', type: 'image', assetId: assets[1].id, url: assets[1].url, caption: '动画说明', span: 6 } },
    { kind: 'block:add', pageId: 'p_home', block: { id: 'b_video', type: 'video', assetId: assets[2].id, url: assets[2].url, caption: '视频说明' } },
  ]);
  return { session, assets, project };
}

async function restore(directory, dataDir, password = restoredPassword) {
  const child = spawn(process.execPath, [cli, '--source', directory, '--data-dir', dataDir, '--password-stdin'], { stdio: ['pipe', 'pipe', 'pipe'] });
  let stdout = ''; let stderr = '';
  child.stdout.on('data', data => { stdout += data; }); child.stderr.on('data', data => { stderr += data; });
  child.stdin.end(`${password}\n`);
  const [code] = await once(child, 'close');
  return { code, stdout, stderr };
}

test('home media discovery and rewriting include content modules and preserve literal examples and authors', () => {
  const home = createDefaultHome();
  home.modules.push(createHomeModule('content', { id: 'home_picture', block: { id: 'b_picture', type: 'image', url: '/assets/cover.gif', assetId: 'old_asset' } }),
    createHomeModule('content', { id: 'home_text', block: { id: 'b_text', type: 'markdown', content: '![cover][cover]\n\n[cover]: /assets/cover.gif?size=1#frame\n\n[remote](https://example.invalid/home.mp4)\n\n`![literal](/assets/missing.gif)`' } }),
    createHomeModule('content', { id: 'home_code', block: { id: 'b_code', type: 'code', content: '![literal](/assets/missing.gif)' } }));
  const original = { home, pages: [{ updatedBy: '历史作者', blocks: [] }] };
  const refs = collectMediaReferences(original);
  assert.deepEqual(new Set(refs.local.map(ref => ref.original)), new Set(['/assets/cover.gif', '/assets/cover.gif?size=1#frame']));
  assert.deepEqual(refs.external.map(ref => ref.url), ['https://example.invalid/home.mp4']);
  const newUrl = '/api/projects/PNEW/assets/a_11111111111111111111111111111111';
  const rewritten = rewriteProjectMedia(original, new Map([['/assets/cover.gif', newUrl], ['/assets/cover.gif?size=1#frame', `${newUrl}?size=1#frame`]]), new Map([['old_asset', 'a_11111111111111111111111111111111']]));
  assert.equal(rewritten.home.modules.at(-3).block.url, newUrl);
  assert.equal(rewritten.home.modules.at(-3).block.assetId, 'a_11111111111111111111111111111111');
  assert.match(rewritten.home.modules.at(-2).block.content, /PNEW\/assets\/a_11111111111111111111111111111111\?size=1#frame/);
  assert.match(rewritten.home.modules.at(-2).block.content, /`!\[literal\]\(\/assets\/missing\.gif\)`/);
  assert.equal(rewritten.home.modules.at(-1).block.content, '![literal](/assets/missing.gif)');
  assert.equal(rewritten.pages[0].updatedBy, '历史作者');
  assert.equal(original.home.modules.at(-3).block.url, '/assets/cover.gif');
});

test('complete ZIP restores home-only structured and Markdown media while retaining layout and historical authors', async t => {
  const h = await harness(t);
  await writeFile(path.join(h.publicDir, 'assets', 'home-only.gif'), gif);
  const session = await h.create('首页媒体备份', { pages: [{ id: 'p_history', title: '历史资料', updatedBy: '历史作者', createdAt: '2026-11-03T00:00:00.000Z', updatedAt: '2026-11-03T00:00:00.000Z', blocks: [] }] });
  const uploaded = await h.upload(session, png, 'image/png', '首页图片.png');
  const uploadedVideo = await h.upload(session, mp4, 'video/mp4', '首页视频.mp4');
  const home = structuredClone(session.project.home); home.title = '首页布局';
  home.modules.push(createHomeModule('content', { id: 'home_upload', span: 6, block: { id: 'b_upload', type: 'image', url: uploaded.url, assetId: uploaded.id } }),
    createHomeModule('content', { id: 'home_video', span: 6, block: { id: 'b_video', type: 'video', url: `${uploadedVideo.url}#t=2`, assetId: uploadedVideo.id } }),
    createHomeModule('content', { id: 'home_bundle', block: { id: 'b_bundle', type: 'image', url: '/assets/bundled.gif' } }),
    createHomeModule('content', { id: 'home_markdown', block: { id: 'b_markdown', type: 'markdown', content: '![首页][cover]\n\n[cover]: /assets/home-only.gif?cache=3#frame\n\n[远程](https://example.invalid/home.mp4)' } }));
  await h.edit(session, [{ kind: 'home:replace', home, expected: session.project.home }], 'home_media');
  const backup = await h.extract(await h.api(`/api/projects/${session.project.id}/export`, { token: session.token }));
  assert.equal(backup.project.home.title, '首页布局');
  assert.equal(backup.project.pages[0].updatedBy, '历史作者');
  assert.equal(backup.manifest.assets.length, 4);
  assert.ok(backup.manifest.assets.some(asset => asset.sourceUrl === '/assets/home-only.gif'));
  assert.ok(backup.manifest.externalReferences.some(ref => ref.url === 'https://example.invalid/home.mp4'));
  await h.stop();
  const restored = await restore(backup.directory, h.dataDir); assert.equal(restored.code, 0, restored.stderr);
  await h.restart();
  const editor = await h.join(JSON.parse(restored.stdout).projectId, restoredPassword, 'editor');
  assert.equal(editor.project.home.title, '首页布局'); assert.equal(editor.project.pages[0].updatedBy, '历史作者');
  assert.deepEqual(editor.project.home.modules.map(module => [module.id, module.type, module.span]), home.modules.map(module => [module.id, module.type, module.span]));
  const contents = editor.project.home.modules.filter(module => module.type === 'content').map(module => module.block);
  for (const block of contents.filter(block => ['image', 'video'].includes(block.type))) {
    assert.ok(block.url.startsWith(`/api/projects/${editor.project.id}/assets/`));
    assert.equal(block.assetId, block.url.split('/').at(-1).split('#')[0]);
    const response = await h.api(block.url, { token: editor.token }); assert.equal(response.status, 200);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), block.type === 'video' ? mp4 : block.id === 'b_upload' ? png : gif);
  }
  assert.match(contents.at(-1).content, new RegExp(`/api/projects/${editor.project.id}/assets/a_[a-f0-9]{32}\\?cache=3#frame`));
  assert.equal(JSON.stringify(editor.project.home).includes(session.project.id), false);
});

test('home-only missing or foreign media blocks export instead of silently producing an incomplete backup', async t => {
  const h = await harness(t), session = await h.create('首页校验', { pages: [] });
  const home = structuredClone(session.project.home);
  home.modules.push(createHomeModule('content', { id: 'home_missing', block: { id: 'b_missing', type: 'image', assetId: 'a_00000000000000000000000000000000' } }));
  await h.edit(session, [{ kind: 'home:replace', home, expected: session.project.home }], 'home_missing');
  const missing = await h.api(`/api/projects/${session.project.id}/export`, { token: session.token });
  assert.equal(missing.status, 409); assert.equal((await missing.json()).code, 'BACKUP_MEDIA_MISSING');
  const foreign = structuredClone(home); foreign.modules.at(-1).block.url = '/api/projects/POTHER/assets/a_00000000000000000000000000000000';
  await h.edit(session, [{ kind: 'home:replace', home: foreign, expected: home }], 'home_foreign');
  const blocked = await h.api(`/api/projects/${session.project.id}/export`, { token: session.token });
  assert.equal(blocked.status, 409); assert.equal((await blocked.json()).code, 'BACKUP_FOREIGN_MEDIA');
});

test('authorized complete ZIP survives restart and includes exact media, portable pages, graph pins and no credentials', async t => {
  const h = await harness(t); const { session, assets, project } = await populate(h);
  const other = await h.create('别的项目不可导出');
  await h.upload(other, png, 'image/png', '别的项目图片.png');
  const endpoint = `/api/projects/${session.project.id}/export`;
  assert.equal((await h.api(endpoint)).status, 401);
  assert.equal((await h.api(endpoint, { token: other.token })).status, 403);
  assert.equal((await h.api(`${endpoint}?token=${session.token}`)).status, 400);
  const cookieResponse = await h.api(`/api/projects/${session.project.id}/join`, { body: { password: readerPassword, role: 'reader' } });
  const cookie = cookieResponse.headers.get('set-cookie').split(';')[0];
  await cookieResponse.json();
  assert.equal((await h.api(endpoint, { headers: { Cookie: cookie } })).status, 401);
  await h.restart();
  assert.equal((await h.api(endpoint, { token: session.token })).status, 401);
  const reader = await h.join(session.project.id);
  const response = await h.api(endpoint, { token: reader.token });
  assert.match(response.headers.get('content-disposition') || '', /attachment;.*\.zip/);
  const backup = await h.extract(response);
  assert.deepEqual(backup.project, project);
  assert.equal(backup.manifest.format, 'linkweave-project-backup'); assert.equal(backup.manifest.version, 1);
  assert.equal(backup.manifest.projectId, session.project.id); assert.equal(backup.manifest.revision, 1);
  assert.deepEqual(backup.project.documents[0].graph.edges[0].sourcePort, 'bottom');
  for (const file of backup.manifest.files) {
    const bytes = await readFile(path.join(backup.directory, file.path));
    assert.equal(bytes.length, file.size); assert.equal(sha256(bytes), file.sha256);
  }
  for (const [index, expected] of [png, gif, mp4].entries()) {
    const file = backup.manifest.assets.find(asset => asset.id === assets[index].id);
    assert.ok(file); assert.deepEqual(await readFile(path.join(backup.directory, file.path)), expected);
  }
  const bundled = backup.manifest.assets.find(asset => asset.sourceUrl === '/assets/bundled.gif');
  assert.ok(bundled); assert.deepEqual(await readFile(path.join(backup.directory, bundled.path)), gif);
  assert.equal(backup.manifest.assets.length, 4);
  const markdown = await readFile(path.join(backup.directory, 'pages/p_home.md'), 'utf8');
  assert.match(markdown, /\.\.\/media\//); assert.match(markdown, /\.\.\/diagrams\/d_flow\.mmd/);
  assert.doesNotMatch(markdown, /\]\(<?\/api\/projects\//);
  assert.ok(backup.names.includes('pages/p_archived.md')); assert.ok(backup.names.includes('README.md'));
  assert.match(await readFile(path.join(backup.directory, 'diagrams/d_flow.mmd'), 'utf8'), /sourcePort/);
  assert.ok(backup.manifest.externalReferences.some(ref => ref.url === 'https://example.invalid/video.mp4'));
  const record = JSON.parse(await readFile(projectRecordPath(h.dataDir, session.project.id), 'utf8'));
  for (const secret of [editorPassword, readerPassword, session.token, reader.token, record.password.hash, record.password.salt, record.readerPassword.hash, other.project.id]) assert.equal(backup.bytes.includes(Buffer.from(secret)), false);
});

test('media remapping changes active local destinations while preserving external URLs, prose, code and graph source', () => {
  const oldUrl = '/assets/logo.png'; const newUrl = '/api/projects/PNEW/assets/a_11111111111111111111111111111111';
  const content = '![local](/assets/logo.png)\r\n\r\n![external](https://example.invalid/assets/logo.png)\r\n\r\n`/assets/logo.png` and prose /assets/logo.png\r\n\r\n```md\n![literal](/assets/logo.png)\n```\r\n\r\n> - [nested](/assets/logo.png "title")\r\n\r\n![reference][ref]\r\n\r\n[ref]: /assets/logo.png\r\n';
  const expected = '![local](' + newUrl + ')\r\n\r\n![external](https://example.invalid/assets/logo.png)\r\n\r\n`/assets/logo.png` and prose /assets/logo.png\r\n\r\n```md\n![literal](/assets/logo.png)\n```\r\n\r\n> - [nested](' + newUrl + ' "title")\r\n\r\n![reference][ref]\r\n\r\n[ref]: ' + newUrl + '\r\n';
  const original = { name: 'Example /assets/logo.png', documents: [{ source: 'flowchart LR\n A["/assets/logo.png"]' }], pages: [{ blocks: [
    { id: 'b_text', type: 'markdown', content, url: '', caption: oldUrl },
    { id: 'b_local', type: 'image', url: oldUrl },
    { id: 'b_external', type: 'image', url: 'https://example.invalid/assets/logo.png' },
    { id: 'b_code', type: 'code', content: '![literal](/assets/logo.png)' },
  ] }] };
  const changed = rewriteProjectMedia(original, new Map([[oldUrl, newUrl]]));
  assert.equal(changed.pages[0].blocks[0].content, expected);
  assert.equal(changed.pages[0].blocks[0].caption, oldUrl);
  assert.equal(changed.pages[0].blocks[1].url, newUrl);
  assert.equal(changed.pages[0].blocks[2].url, 'https://example.invalid/assets/logo.png');
  assert.deepEqual(changed.pages[0].blocks[3], original.pages[0].blocks[3]);
  assert.deepEqual(changed.documents, original.documents); assert.equal(changed.name, original.name);
});

test('backup media discovery ignores links inside image alt text while including visible images inside links', () => {
  const project = { pages: [{ blocks: [{ type: 'markdown', content: '![alt [literal](/assets/missing.png)](/assets/bundled.gif)\n\n`![literal](/assets/code.png)`\n\n<div>\n![literal](/assets/html.png)\n</div>\n\n[![visible](/assets/visible.png)](https://example.invalid)' }] }] };
  const refs = collectMediaReferences(project);
  assert.deepEqual(refs.local.map(ref => ref.pathname), ['/assets/bundled.gif', '/assets/visible.png']);
  assert.deepEqual(refs.external.map(ref => ref.url), ['https://example.invalid']);
});

test('portable Markdown keeps external media and literal examples unchanged when their paths match bundled files', async t => {
  const h = await harness(t); const session = await h.create();
  await h.edit(session, [
    { kind: 'block:update', pageId: 'p_home', id: 'b_text', patch: { content: '![local](/assets/bundled.gif?cache=3#frame)\n\n![remote](https://example.invalid/assets/bundled.gif)\n\n`/assets/bundled.gif`\n\n[page](#/page/p_home)\n\n```md\n![literal](/assets/bundled.gif)\n[page example](#/page/p_home)\n```' } },
    { kind: 'block:update', pageId: 'p_home', id: 'b_bundled', patch: { url: '/assets/bundled.gif#frame' } },
  ]);
  const backup = await h.extract(await h.api(`/api/projects/${session.project.id}/export`, { token: session.token }));
  const markdown = await readFile(path.join(backup.directory, 'pages/p_home.md'), 'utf8');
  assert.match(markdown, /!\[local\]\(\.\.\/media\/bundle_/);
  assert.match(markdown, /bundle_[a-f0-9]+\.gif\?cache=3#frame\)/);
  assert.ok(markdown.includes('[page](p_home.md)'));
  assert.ok(markdown.includes('![remote](https://example.invalid/assets/bundled.gif)'));
  assert.ok(markdown.includes('`/assets/bundled.gif`'));
  assert.ok(markdown.includes('```md\n![literal](/assets/bundled.gif)\n[page example](#/page/p_home)\n```'));
  await h.stop();
  const restored = await restore(backup.directory, h.dataDir); assert.equal(restored.code, 0, restored.stderr);
  await h.restart(); const editor = await h.join(JSON.parse(restored.stdout).projectId, restoredPassword, 'editor');
  assert.match(editor.project.pages[0].blocks[0].content, /\/assets\/a_[a-f0-9]{32}\?cache=3#frame\)/);
  assert.match(editor.project.pages[0].blocks.find(block => block.id === 'b_bundled').url, /\/assets\/a_[a-f0-9]{32}#frame$/);
});

test('exports reject absent or symlinked local media instead of silently issuing incomplete backups', async t => {
  const h = await harness(t); const { session, assets } = await populate(h);
  const endpoint = `/api/projects/${session.project.id}/export`;
  const assetFile = path.join(projectMediaPath(h.dataDir, session.project.id), `${assets[0].id}.bin`);
  await rename(assetFile, `${assetFile}.saved`);
  const missing = await h.api(endpoint, { token: session.token });
  assert.ok(missing.status >= 400); assert.equal(missing.headers.get('content-type'), 'application/json; charset=utf-8');
  await rename(`${assetFile}.saved`, assetFile);
  await h.edit(session, [{ kind: 'block:update', pageId: 'p_home', id: 'b_text', patch: { content: '![missing](/api/projects/' + session.project.id + '/assets/a_00000000000000000000000000000000)' } }], 'missing_ref');
  const reference = await h.api(endpoint, { token: session.token }); assert.equal(reference.status, 409); assert.equal((await reference.json()).code, 'BACKUP_MEDIA_MISSING');
  await h.edit(session, [{ kind: 'block:update', pageId: 'p_home', id: 'b_text', patch: { content: '正文' } }], 'clear_ref');
  await rename(assetFile, `${assetFile}.saved`);
  if(await fixtureLink(t,`${assetFile}.saved`,assetFile,{label:'uploaded media symbolic-link rejection'})){
    assert.equal((await h.api(endpoint, { token: session.token })).status, 403);
    await rm(assetFile);
  }
  await rename(`${assetFile}.saved`, assetFile);
  await rm(path.join(h.publicDir, 'assets', 'bundled.gif'));
  if(await fixtureLink(t,assetFile,path.join(h.publicDir,'assets','bundled.gif'),{label:'bundled media symbolic-link rejection'}))assert.equal((await h.api(endpoint, { token: session.token })).status, 403);
});

test('single-use download tickets bind the authorized project and retain their prepared revision', async t => {
  const h = await harness(t); const session = await h.create(); const other = await h.create('隔离');
  const route = `/api/projects/${session.project.id}/export-ticket`;
  assert.equal((await h.api(route, { method: 'POST' })).status, 401);
  assert.equal((await h.api(route, { method: 'POST', token: other.token })).status, 403);
  const reader = await h.join(session.project.id);
  const response = await h.api(route, { method: 'POST', token: reader.token });
  assert.equal(response.status, 201);
  const ticket = await response.json();
  assert.equal(ticket.revision, 0); assert.match(ticket.filename, /\.zip$/);
  assert.equal(ticket.url.includes(reader.token), false); assert.ok(Date.parse(ticket.expiresAt) > Date.now());
  await h.edit(session, [{ kind: 'page:update', pageId: 'p_home', patch: { title: '链接创建之后的修改' } }]);
  assert.equal((await h.api(ticket.url.replace(session.project.id, other.project.id))).status, 403);
  const backup = await h.extract(await h.api(ticket.url), 'ticket-backup');
  assert.equal(backup.project.revision, 0); assert.equal(backup.project.pages[0].title, '知识库首页');
  assert.equal((await h.api(ticket.url)).status, 401);
});

test('offline restore requires the directory lock, creates fresh credentials and preserves editable content across restarts', async t => {
  const h = await harness(t); const { session, assets, project } = await populate(h);
  const backup = await h.extract(await h.api(`/api/projects/${session.project.id}/export`, { token: session.token }));
  const original = await readFile(projectRecordPath(h.dataDir, session.project.id));
  const locked = await restore(backup.directory, h.dataDir); assert.notEqual(locked.code, 0); assert.match(locked.stderr, /目录锁|正在被|停止/);
  await h.stop();
  const restored = await restore(backup.directory, h.dataDir); assert.equal(restored.code, 0, restored.stderr);
  assert.equal(restored.stdout.includes(restoredPassword), false);
  const result = JSON.parse(restored.stdout); assert.notEqual(result.projectId, session.project.id);
  assert.deepEqual(await readFile(projectRecordPath(h.dataDir, session.project.id)), original);
  await h.restart();
  assert.equal((await h.api(`/api/projects/${result.projectId}/join`, { body: { password: editorPassword } })).status, 401);
  assert.equal((await h.api(`/api/projects/${result.projectId}/join`, { body: { password: readerPassword, role: 'reader' } })).status, 401);
  let editor = await h.join(result.projectId, restoredPassword, 'editor');
  assert.deepEqual(editor.project.documents, project.documents);
  assert.equal(editor.project.pages[1].parentId, 'p_home'); assert.equal(editor.project.pages[1].archived, true);
  const listing = await (await h.api(`/api/projects/${result.projectId}/assets`, { token: editor.token })).json();
  assert.equal(listing.assets.length, 4);
  assert.equal(listing.assets.some(asset => assets.some(old => old.id === asset.id)), false);
  for (const block of editor.project.pages[0].blocks.filter(block => ['image', 'video'].includes(block.type))) {
    assert.ok(block.url.startsWith(`/api/projects/${result.projectId}/assets/`));
    const response = await h.api(block.url, { token: editor.token }); assert.equal(response.status, 200);
    const wanted = block.type === 'video' ? mp4 : gif; assert.deepEqual(Buffer.from(await response.arrayBuffer()), wanted);
  }
  assert.match(editor.project.pages[0].blocks[0].content, new RegExp(`/api/projects/${result.projectId}/assets/`));
  assert.equal(JSON.stringify(editor.project.pages).includes(session.project.id), false);
  await h.edit(editor, [{ kind: 'page:update', pageId: 'p_home', patch: { title: '恢复后的第一次编辑' } }], 'restored_one');
  await h.restart(); editor = await h.join(result.projectId, restoredPassword, 'editor');
  assert.equal(editor.project.pages[0].title, '恢复后的第一次编辑');
  const twice = await h.edit(editor, [{ kind: 'page:update', pageId: 'p_home', patch: { title: '恢复后的第二次编辑' } }], 'restored_two');
  assert.equal(twice.pages[0].title, '恢复后的第二次编辑');
  await h.stop();
  const again = await restore(backup.directory, h.dataDir); assert.equal(again.code, 0, again.stderr); assert.notEqual(JSON.parse(again.stdout).projectId, result.projectId);
});

test('restore rejects traversals, tampering and unlisted files before publishing a project', async t => {
  const h = await harness(t); const { session } = await populate(h);
  const backup = await h.extract(await h.api(`/api/projects/${session.project.id}/export`, { token: session.token })); await h.stop();
  const baseline = (await readdir(h.dataDir)).filter(name => name.endsWith('.json')).sort();
  for (const kind of ['traversal', 'symlink', 'tamper', 'extra']) {
    const source = path.join(h.root, kind); await cp(backup.directory, source, { recursive: true });
    if (kind === 'traversal') { const manifest = structuredClone(backup.manifest); manifest.files[0].path = '../outside.json'; await writeFile(path.join(source, 'manifest.json'), JSON.stringify(manifest)); }
    if (kind === 'symlink') { const target = path.join(source, 'project.json'); await rm(target); if(!await fixtureLink(t,path.join(backup.directory,'project.json'),target,{label:'offline restore symbolic-link rejection'}))continue; }
    if (kind === 'tamper') { const target = path.join(source, backup.manifest.assets[0].path); const bytes = await readFile(target); bytes[bytes.length - 1] ^= 0xff; await writeFile(target, bytes); }
    if (kind === 'extra') await writeFile(path.join(source, 'unlisted.txt'), 'not audited');
    const result = await restore(source, h.dataDir); assert.notEqual(result.code, 0, `${kind}: ${result.stdout}`);
    assert.deepEqual((await readdir(h.dataDir)).filter(name => name.endsWith('.json')).sort(), baseline);
  }
});
