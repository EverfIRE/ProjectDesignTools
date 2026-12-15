import test from 'node:test';
import { fixtureLink } from './helpers/filesystem.js';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm, symlink, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {projectRecordPath} from '../server/project-paths.js';
import { fileURLToPath } from 'node:url';
import * as application from '../server/app.js';

const password = 'workspace-test-secret';
async function environment(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'wenshu-workspaces-'));
  const apps = new Set();
  t.after(async () => {
    for (const app of apps) await app.close();
    await rm(root, { recursive: true, force: true });
  });
  async function start(dataDir) {
    const app = await application.createApp({ dataDir });
    apps.add(app);
    return { app, dataDir, url: `http://127.0.0.1:${app.port}`, async close() { apps.delete(app); await app.close(); } };
  }
  async function api(server, endpoint, body) {
    const response = await fetch(server.url + endpoint, body === undefined ? undefined : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    return { status: response.status, value: await response.json() };
  }
  async function create(server, name) {
    const result = await api(server, '/api/projects', { name, password, nickname: '测试者' });
    assert.equal(result.status, 201);
    return result.value;
  }
  return { root, start, api, create };
}

test('public discovery is independent of project permissions and survives service restart',async t=>{
  const {root,api,start}=await environment(t);
  const a=await start(root),make=(name,discoverable,accessMode)=>api(a,'/api/projects',{name,nickname:'创建者',password,accessMode,discoverable});
  const visible=await make('公开资料',true,'protected'),hidden=await make('内部资料',false,'open');
  assert.equal(visible.status,201);assert.equal(hidden.status,201);
  assert.equal((await make('无效设置','false','open')).status,400);
  const url=p=>'/api/projects/'+p.value.project.id;
  for(const endpoint of ['/api/workspace','/api/v1/workspace']){
    const data=(await api(a,endpoint)).value;
    assert.deepEqual(data.projects.map(p=>p.name),['公开资料']);
    assert.equal(data.projects[0].access.discoverable,true);
    assert.equal(JSON.stringify(data).includes(hidden.value.project.id),false);
  }
  const join={nickname:'访问者',role:'editor'};
  assert.equal((await api(a,url(visible)+'/join',{...join,password:'no-access'})).status,401);
  assert.equal((await api(a,url(visible)+'/join',{...join,password})).status,200);
  assert.equal((await api(a,url(hidden)+'/join',join)).value.access.discoverable,false);
  const put=await fetch(a.url+url(visible)+'/access',{method:'PUT',headers:{'Content-Type':'application/json',Authorization:'Bearer '+visible.value.token},
    body:JSON.stringify({expectedRevision:visible.value.project.revision,accessMode:'protected',discoverable:false})});
  assert.equal(put.status,200);
  await a.close();const b=await start(root);
  assert.deepEqual((await api(b,'/api/workspace')).value.projects,[]);
  assert.equal((await api(b,url(visible)+'/join',{...join,password})).status,200);
  assert.equal((await api(b,'/api/local-runtime')).status,404);
  for(const [headers,status] of [[{'X-Luojian-Local-Monitor':'1','X-Forwarded-For':'127.0.0.1'},404],[{'X-Luojian-Local-Monitor':'1'},200]]){
    const res=await fetch(b.url+'/api/local-runtime',{headers});
    assert.equal(res.status,status);
    if(status===200){const body=await res.json();assert.equal(body.projects,2);assert.equal(body.listed,0);assert.ok(body.rss>0);}
  }
});

test('workspace directories identify two real data directories without exposing project bodies or credentials', async t => {
  const h = await environment(t);
  const a = await h.start(path.join(h.root, 'first'));
  const b = await h.start(path.join(h.root, 'second'));
  const first = await h.create(a, '当前目录甲');
  const second = await h.create(b, '当前目录乙');
  const resultA = await h.api(a, '/api/v1/workspace');
  const resultB = await h.api(b, '/api/workspace');
  assert.equal(resultA.status, 200);
  assert.equal(resultB.status, 200);
  assert.match(resultA.value.workspaceId, /^ws_[a-f0-9]{64}$/);
  assert.notEqual(resultA.value.workspaceId, resultB.value.workspaceId);
  assert.deepEqual(resultA.value.projects, [{ id: first.project.id, name: first.project.name, updatedAt: first.project.updatedAt, access: { mode: 'protected', hasEditorPassword: true, hasReaderPassword: false } }]);
  assert.deepEqual(resultB.value.projects, [{ id: second.project.id, name: second.project.name, updatedAt: second.project.updatedAt, access: { mode: 'protected', hasEditorPassword: true, hasReaderPassword: false } }]);
  assert.deepEqual(Object.keys(resultA.value).sort(), ['demoOnServer','projects', 'workspaceId']);
  for (const secret of [h.root, password, first.token, 'documents', 'pages', 'readerPassword']) {
    assert.equal(JSON.stringify(resultA.value).includes(secret), false);
  }
  assert.equal((await h.api(a, `/api/projects/${first.project.id}`)).status, 401);
  assert.equal((await h.api(a, `/api/projects/${first.project.id}/assets`)).status, 401);
});

test('workspace identity survives restart and canonical directory aliases but changes for a copied directory', async t => {
  const h = await environment(t);
  const originalDir = path.join(h.root, 'original');
  let original = await h.start(originalDir);
  const created = await h.create(original, '重启保留');
  const before = await h.api(original, '/api/v1/workspace');
  assert.equal(before.status, 200);
  await original.close();
  const alias = path.join(h.root, 'alias');
  await symlink(originalDir, alias, process.platform === 'win32' ? 'junction' : 'dir');
  original = await h.start(alias);
  const after = await h.api(original, '/api/v1/workspace');
  assert.deepEqual(after.value, before.value);
  const copiedDir = path.join(h.root, 'copied');
  await mkdir(copiedDir);
  await copyFile(projectRecordPath(originalDir,created.project.id), path.join(copiedDir, `${created.project.id}.json`));
  const copied = await h.start(copiedDir);
  const copy = await h.api(copied, '/api/v1/workspace');
  assert.deepEqual(copy.value.projects, before.value.projects);
  assert.notEqual(copy.value.workspaceId, before.value.workspaceId);
});

test('editable examples stay isolated in the server examples directory and survive restart',async t=>{
  const h=await environment(t),dataDir=path.join(h.root,'examples-host');
  let server=await h.start(dataDir);
  const open=async key=>{
    const result=await h.api(server,'/api/workspace/demo',{key,nickname:'示例验收'});
    assert.equal(result.status,200,JSON.stringify(result.value));
    return result.value;
  };
  const first=await open('1'.repeat(64)),second=await open('2'.repeat(64));
  assert.notEqual(first.project.id,second.project.id);
  assert.equal(first.project.pages.length,second.project.pages.length);
  assert.equal(JSON.parse(await readFile(projectRecordPath(dataDir,first.project.id),'utf8')).project.id,first.project.id);
  assert.deepEqual((await h.api(server,'/api/workspace')).value.projects,[]);
  await server.close();server=await h.start(dataDir);
  assert.equal((await open('1'.repeat(64))).project.id,first.project.id);
});

test('opening a managed server project reads a higher disk revision while keeping the existing access settings',async t=>{
  const h=await environment(t),server=await h.start(path.join(h.root,'disk-authority'));
  const created=await h.create(server,'旧磁盘版本');
  const filename=projectRecordPath(server.dataDir,created.project.id);
  const record=JSON.parse(await readFile(filename,'utf8'));
  record.project.name='磁盘上的新版';
  record.project.revision++;
  await writeFile(filename,JSON.stringify(record));
  const wrong=await h.api(server,`/api/projects/${created.project.id}/join`,{nickname:'尝试读取',password:'wrong-key'});
  assert.equal(wrong.status,401);
  const opened=await h.api(server,`/api/projects/${created.project.id}/join`,{nickname:'正常读取',password});
  assert.equal(opened.status,200);
  assert.equal(opened.value.project.name,'磁盘上的新版');
  assert.equal(opened.value.project.revision,1);
});

test('directory refresh omits missing, symlinked and invalid records without following them outside the directory', async t => {
  const h = await environment(t);
  const server = await h.start(path.join(h.root, 'current'));
  const missing = await h.create(server, '已移走');
  const linked = await h.create(server, '被替换');
  const broken = await h.create(server, '无效记录');
  const keep = await h.create(server, '仍在目录');
  const target = id => projectRecordPath(server.dataDir,id);
  const outside = path.join(h.root, 'outside.json');
  await writeFile(outside, await readFile(target(linked.project.id)));
  await rm(target(missing.project.id));
  await rm(target(linked.project.id));
  await fixtureLink(t,outside,target(linked.project.id),{label:'workspace record symbolic-link rejection'});
  await writeFile(target(broken.project.id), '{broken');
  const result = await h.api(server, '/api/v1/workspace');
  assert.equal(result.status, 200);
  assert.deepEqual(result.value.projects.map(item => item.id), [keep.project.id]);
  assert.match(await readFile(outside, 'utf8'), /被替换/);
  // Existing corruption protection must still stop a later startup, without rewriting files.
  await server.close();
  await assert.rejects(h.start(server.dataDir), /损坏|不是普通文件/);
  assert.equal(await readFile(target(broken.project.id), 'utf8'), '{broken');
});

test('default data directory is rooted in the program, independent of launcher cwd', () => {
  assert.equal(application.DEFAULT_DATA_DIR, fileURLToPath(new URL('../data/', import.meta.url)));
});
