import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createApp} from '../server/app.js';
import {projectMediaPath,projectRecordPath} from '../server/project-paths.js';

const bin='/api/local-admin/recycle',password='recycle-test-password';
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR1sAAAAASUVORK5CYII=','base64');
const admin={'x-luojian-monitor-key':'b'.repeat(64),'x-luojian-local-monitor':'1'};
const month=30*86400000;
async function fixture(t){
  const dataDir=await fs.realpath(await fs.mkdtemp(path.join(tmpdir(),'server-recycle-')));
  let now=Date.now(),app;
  async function restart(){
    await app?.close();
    app=await createApp({dataDir,monitorKey:admin['x-luojian-monitor-key'],recycleNow:()=>now});
  }
  t.after(async()=>{await app?.close();await fs.rm(dataDir,{recursive:true,force:true});});
  await restart();
  const request=(route,body,headers={},method=body?'POST':'GET')=>fetch('http://127.0.0.1:'+app.port+route,{
    headers:{'Content-Type':'application/json',...headers},method,body:Buffer.isBuffer(body)?body:JSON.stringify(body)});
  async function ok(...args){
    const res=await request(...args),data=await res.json();
    assert.ok(res.ok,JSON.stringify(data));return data;
  }
  const {project,token}=await ok('/api/projects',{name:'回收测试',password,pages:[{id:'p_old',title:'已删除页面',createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),archived:true,blocks:[]}]});
  const id=project.id,base='/api/projects/'+id,auth={Authorization:'Bearer '+token};
  const asset=(await ok(base+'/assets?name=test.png',png,{...auth,'Content-Type':'image/png'})).asset;
  return {request,ok,dataDir,id,base,auth,asset,restart,advance:ms=>now+=ms,
    remove:()=>ok(base,{expectedRevision:0,confirmName:project.name,requestId:'remove'},auth,'DELETE'),
    clean:()=>ok(base+'/assets/cleanup',{ids:[asset.id]},auth),
    list:async()=>(await ok(bin,undefined,admin)).items,
    restore:trashId=>request(bin+'/restore',{trashId},admin),
    edit:(revision,...ops)=>ok('/api/v1/projects/'+id+'/operations',{expectedRevision:revision,requestId:'change_'+revision,ops},auth)};
}

test('private server bin restores a protected project and its bytes once, preserving later files on collision',async t=>{
  const h=await fixture(t);
  const {trashId}=await h.remove();
  for(const headers of [h.auth,{}, {...admin,'x-forwarded-for':'127.0.0.1'},{...admin,'x-luojian-monitor-key':'c'.repeat(64)}]){
    assert.equal((await h.request(bin,undefined,headers)).status,404);
    assert.equal((await h.request(bin+'/restore',{trashId},headers)).status,404);
  }
  assert.equal((await h.restore('../outside')).status,400);
  await h.restart();
  assert.equal((await h.ok('/api/workspace')).projects.length,0);
  const list=await h.list();
  assert.equal(list.length,1);assert.equal(list[0].kind,'project');
  assert.doesNotMatch(JSON.stringify(list),/password|assetId|hash|\.json|pages|token/);
  const target=projectRecordPath(h.dataDir,h.id);
  await fs.writeFile(target,'conflict');
  assert.equal((await h.restore(trashId)).status,409);
  assert.equal(await fs.readFile(target,'utf8'),'conflict');
  await fs.unlink(target);
  h.advance(month-1);
  assert.deepEqual((await Promise.all([h.restore(trashId),h.restore(trashId)])).map(r=>r.status).sort(),[200,409]);
  assert.deepEqual(await h.list(),[]);
  assert.equal((await h.request(h.base,undefined,h.auth)).status,401);
  await h.restart();
  assert.equal((await h.request(h.base+'/join',{password:'wrong-password'})).status,401);
  const session=await h.ok(h.base+'/join',{password});
  assert.equal(session.project.name,'回收测试');
  assert.deepEqual(Buffer.from(await (await h.request(h.asset.url,undefined,{Authorization:'Bearer '+session.token})).arrayBuffer()),png);
});

test('cleanup hides an asset immediately, admin restores exact bytes, and the 30-day boundary survives restart',async t=>{
  const h=await fixture(t);
  assert.deepEqual((await h.clean()).removed,[h.asset.id]);
  assert.equal((await h.request(h.asset.url,undefined,h.auth)).status,404);
  const [item]=await h.list();
  assert.equal(Date.parse(item.expiresAt)-Date.parse(item.deletedAt),month);
  assert.equal((await h.restore(item.trashId)).status,200);
  assert.deepEqual(Buffer.from(await (await h.request(h.asset.url,undefined,h.auth)).arrayBuffer()),png);
  await h.clean();
  const [other]=await h.list();
  await h.remove();
  h.advance(month-1);
  await h.restart();
  assert.equal((await h.list()).length,2);
  assert.equal((await h.restore(other.trashId)).status,409);
  h.advance(1);
  assert.equal((await h.restore(other.trashId)).status,409);
  assert.deepEqual(await h.list(),[]);
  await h.restart();
  for(const folder of ['trash','recycle','.recycle-purge'])assert.deepEqual(await fs.readdir(path.join(h.dataDir,folder)),[]);
});

test('restoring permanently purged pages brings back their media without rolling back later edits',async t=>{
  const h=await fixture(t);
  await h.edit(0,{kind:'page:archive',pageId:'p_old',archived:false},
    {kind:'block:add',pageId:'p_old',block:{id:'picture',type:'image',url:h.asset.url}},
    {kind:'page:archive',pageId:'p_old',archived:true});
  await h.edit(1,{kind:'page:purge',pageId:'p_old',expectedRevision:1});
  await h.clean();
  await h.edit(2,{kind:'project:rename',name:'新项目名称'});
  const items=await h.list();
  assert.equal(items.length,2);
  assert.doesNotMatch(JSON.stringify(await h.ok(h.base,undefined,h.auth)),/recycleIds|已删除页面|trashId/);
  await h.restart();
  const item=items.find(row=>row.kind==='content');
  const result=await h.restore(item.trashId);
  assert.equal(result.status,200,await result.text());
  assert.deepEqual(await h.list(),[]);
  await h.restart();
  const {project}=await h.ok(h.base+'/join',{password});
  assert.equal(project.name,'新项目名称');
  assert.equal(project.pages[0].archived,true);
  assert.equal(project.pages[0].blocks[0].url,h.asset.url);
  assert.deepEqual(await fs.readFile(path.join(projectMediaPath(h.dataDir,h.id),h.asset.id+'.bin')),png);
});

test('pre-upgrade archives get one grace period that does not restart with the server',async t=>{
  const h=await fixture(t);
  await h.remove();
  const file=path.join(h.dataDir,'trash',h.id,'tombstone.json');
  const legacy=JSON.parse(await fs.readFile(file,'utf8'));
  delete legacy.retainedFrom;
  legacy.deletedAt='2020-01-01T00:00:00.000Z';
  await fs.writeFile(file,JSON.stringify(legacy));
  await h.restart();
  const [item]=await h.list();
  assert.equal(item.deletedAt,legacy.deletedAt);
  h.advance(month-1);
  await h.restart();
  assert.equal((await h.list())[0].expiresAt,item.expiresAt);
  h.advance(1);
  await h.restart();
  assert.deepEqual(await h.list(),[]);
  assert.deepEqual(await fs.readdir(path.join(h.dataDir,'trash')),[]);
});

test('a failed page save returns linked media to the private bin and allows retry',async t=>{
  const h=await fixture(t);
  await h.edit(0,{kind:'page:archive',pageId:'p_old',archived:false},
    {kind:'block:add',pageId:'p_old',block:{id:'picture',type:'image',url:h.asset.url}},
    {kind:'page:archive',pageId:'p_old',archived:true});
  await h.edit(1,{kind:'trash:empty',expectedRevision:1});
  await h.clean();
  const entry=(await h.list()).find(row=>row.kind==='content');
  const file=projectRecordPath(h.dataDir,h.id);
  await fs.appendFile(file,' ');
  assert.ok((await h.restore(entry.trashId)).status>=400);
  assert.equal((await h.request(h.asset.url,undefined,h.auth)).status,404);
  assert.equal((await h.list()).length,2);
  await h.restart();
  assert.equal((await h.restore(entry.trashId)).status,200);
  assert.deepEqual(await h.list(),[]);
});

test('a shared password or matching nickname cannot claim creation, but the creator can rejoin after restart',async t=>{
  const h=await fixture(t);
  const fields={name:'普通服务器工程',nickname:'同名用户',password,discoverable:true};
  const response=await h.request('/api/projects',fields);
  const creator=await response.json(),id=creator.project.id,base='/api/projects/'+id;
  assert.equal(creator.access.canDeleteProject,true);
  const cookie=response.headers.getSetCookie().find(item=>item.startsWith('lw_creator=')).split(';')[0];
  assert.doesNotMatch(JSON.stringify(creator),/creatorHash|lw_creator/);
  await h.restart();
  const join={nickname:fields.nickname,password},body={requestId:'remove_project',confirmName:fields.name,expectedRevision:0};
  for(const headers of [{},{cookie:cookie.slice(0,-2)+'!!'}]){
    const joined=await h.ok(base+'/join',join,headers);
    assert.equal(joined.access.canDeleteProject,false);
    assert.equal((await h.request(base,body,{Authorization:'Bearer '+joined.token},'DELETE')).status,403);
  }
  const session=await h.ok(base+'/join',join,{cookie});
  assert.equal(session.access.canDeleteProject,true);
  assert.equal((await h.request(base,body,{Authorization:'Bearer '+session.token},'DELETE')).status,200);
});
