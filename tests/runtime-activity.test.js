import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,mkdir,writeFile,readFile} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {get} from 'node:https';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import WebSocket from 'ws';
import {createApp} from '../server/app.js';
import {createRuntimeActivity} from '../server/runtime-activity.js';
import {createPage,createBlock} from '../public/core/wiki.js';

const monitorKey='a'.repeat(64);
const monitor={'X-Luojian-Local-Monitor':'1','X-Luojian-Monitor-Key':monitorKey};
async function fixture(t,options={}){
  const dataDir=await mkdtemp(path.join(tmpdir(),'luojian-activity-'));
  const app=await createApp({dataDir,monitorKey,wpsEnv:{},...options});
  t.after(async()=>{await app.close();await rm(dataDir,{recursive:true,force:true});});
  const url='http://127.0.0.1:'+app.port;
  const api=(route,headers={},body)=>fetch(url+route,{method:body?'POST':'GET',redirect:'manual',
    headers:{'content-type':'application/json',...headers},body:JSON.stringify(body)});
  const runtime=async(headers=monitor)=>(await api('/api/local-runtime',headers)).json();
  return {api,runtime,url};
}

test('monitor restricts detailed activity and WPS metadata to the local manager',async t=>{
  const {runtime,api}=await fixture(t,{wpsEnv:{WENSHU_WPS_APP_ID:'test',WENSHU_WPS_APP_SECRET:'secret',
    WENSHU_WPS_REDIRECT_URI:'https://fixture.example/api/auth/wps/callback?hidden=secret'}});
  for(const headers of [{'X-Luojian-Local-Monitor':'1'},{...monitor,'X-Luojian-Monitor-Key':'b'.repeat(64)},
    {...monitor,Origin:'http://localhost'},{...monitor,'X-Forwarded-For':'192.168.1.1'}]){
    const result=await runtime(headers);
    assert.equal(result.activity,undefined);
    assert.equal(result.wps,undefined);
    assert.equal((await api('/api/local-admin/wps-projects',headers)).status,headers.Origin?403:404);
  }
  const result=await runtime();
  assert.equal(result.wps.appId,'test');
  assert.deepEqual(result.activity.events.map(item=>item.action),['服务启动']);
  assert.equal(result.wps.redirectUri,'https://fixture.example/api/auth/wps/callback');
  assert.doesNotMatch(JSON.stringify(result),/secret|hidden/);
  const disabled=await fixture(t,{monitorKey:''});
  assert.equal((await disabled.runtime()).activity,undefined);
});

test('one session can use WebSocket and MCP simultaneously, excluding dry runs, retries and failed writes',async t=>{
  const {api,runtime,url}=await fixture(t);
  const owner=await (await api('/api/projects',{'x-wenshu-resume':'1'},{name:'协同工程',nickname:'小张',password:'private-password',
    pages:[createPage('页面',{id:'article',blocks:[createBlock('markdown',{id:'body',content:'正文'})]})]})).json();
  const ws=new WebSocket(url.replace('http:','ws:')+'/ws',{origin:url});
  t.after(()=>ws.terminate());
  await once(ws,'open');
  ws.send(JSON.stringify({type:'hello',projectId:owner.project.id,token:owner.token,clientId:owner.clientId}));
  await once(ws,'message');
  const headers={Authorization:'Bearer '+owner.token,'X-Luojian-Client':'mcp'};
  const route='/api/v1/projects/'+owner.project.id+'/actions';
  const write={requestId:'rename_project',expectedRevision:0,action:'project.rename',args:{name:'新项目名'}};
  assert.equal((await api(route,headers,{...write,dryRun:true})).status,200);
  assert.equal((await api(route,headers,write)).status,200);
  assert.equal((await api(route,headers,write)).status,200);
  assert.equal((await api(route,headers,{...write,requestId:'private-id'})).status,409);
  ws.send(JSON.stringify({type:'op',opId:'edit',baseRevision:1,liveEdit:true,
    ops:[{kind:'block:update',pageId:'article',id:'body',patch:{content:'private-content'},expected:{content:'正文'}}]}));
  let activity;
  for(let i=0;i<50;i++){
    activity=(await runtime()).activity;
    if(activity.recent[0]?.revision===2)break;
    await new Promise(resolve=>setTimeout(resolve,10));
  }
  assert.deepEqual(activity.users.map(row=>[row.source,row.state]),[['web','online'],['mcp','recent']]);
  assert.deepEqual(activity.recent.map(row=>row.source),['web','mcp','web']);
  assert.equal(activity.writeCount,0);
  assert.equal(activity.recent[1].authProvider,'local');
  assert.ok(activity.events.some(row=>row.code==='STALE_REVISION'&&row.source==='mcp'));
  assert.ok(!JSON.stringify(activity).includes(owner.token));
  assert.doesNotMatch(JSON.stringify(activity),/private-/);
});

test('WPS account without a project is listed until logout',async t=>{
  const {api,runtime}=await fixture(t,{wpsOAuthClient:{appId:'fixture',redirectUri:'http://127.0.0.1/api/auth/wps/callback',
    authorizationUrl:state=>'https://fixture.example/?state='+state,async exchangeCode(){return {accessToken:'private-token',expiresIn:3600,tokenType:'bearer'};},
    async fetchUser(){return {id:'private-user-id',companyId:'company',name:'小李'};}}});
  const start=await api('/api/auth/wps/start');
  const state=new URL(start.headers.get('location')).searchParams.get('state');
  const login=await api('/api/auth/wps/callback?code=private-code&state='+state,{cookie:start.headers.getSetCookie()[0].split(';')[0]});
  const cookie=login.headers.getSetCookie().find(value=>value.startsWith('lw_wps_identity=')).split(';')[0];
  const {activity}=await runtime();
  assert.equal(activity.users[0].state,'signed-in');
  assert.equal(activity.users[0].nickname,'小李');
  assert.match(activity.users[0].account,/^[a-f0-9]{10}$/);
  assert.doesNotMatch(JSON.stringify(activity),/private-/);
  await api('/api/auth/wps/logout',{cookie},{});
  assert.equal((await runtime()).activity.userCount,0);
});

test('pending writes disappear on failure and success, reports stay bounded',async()=>{
  const activity=createRuntimeActivity(new Map(),new Map()),wps={forEachLogin(){}};
  const {promise,resolve}=Promise.withResolvers();
  activity.track(promise,'上传附件',{name:'工程'});
  assert.equal(activity.snapshot(wps).writeCount,1);
  resolve();
  await promise;
  activity.track(Promise.reject(new Error('private')),'上传附件',{});
  await Promise.resolve();
  assert.equal(activity.snapshot(wps).writeCount,0);
  assert.equal(activity.snapshot(wps).recent.length,1);
  for(let i=0;i<300;i++){activity.log('接口请求','api');activity.track(Promise.resolve(),'上传附件',{});}
  await Promise.resolve();
  assert.equal(activity.snapshot(wps).events.length,200);
  assert.equal(activity.snapshot(wps).recent.length,100);
});

test('service startup loads the protected monitor file and sends details over local TLS only with the correct key',{timeout:15000},async t=>{
  const root=await mkdtemp(path.join(tmpdir(),'luojian-service-monitor-'));
  const dir=path.join(root,'LuojianWorkspaceService'),dataDir=path.join(root,'data');
  await mkdir(dir);
  await writeFile(path.join(dir,'monitor.key'),monitorKey+'\r\n');
  const env={...process.env};
  for(const name of Object.keys(env))if(/^(WENSHU_|PROGRAMFILES$)/i.test(name))delete env[name];
  // Windows can restore ProgramFiles while spawning the child. Set the fixture
  // path inside that process before loading the real service entry point.
  const preload=process.platform==='win32'
    ? ['--import','data:text/javascript,'+encodeURIComponent('process.env.ProgramFiles='+JSON.stringify(root))]
    : [];
  const child=spawn(process.execPath,[...preload,fileURLToPath(new URL('../server/index.js',import.meta.url)),
    '--service','--host=127.0.0.1','--port=0','--data-dir',dataDir,'--no-lan','--no-material-plugin'],{env:{...env,ProgramFiles:root,WENSHU_PUBLIC_URL:'https://legacy.example.com'}});
  const exited=once(child,'exit');
  t.after(async()=>{
    if(child.exitCode===null){child.stdin.end();await exited;}
    await rm(root,{recursive:true,force:true});
  });
  let logs='';
  const port=await new Promise((resolve,reject)=>{
    child.stdout.setEncoding('utf8').on('data',chunk=>{
      logs+=chunk;
      const match=logs.match(/https:\/\/(?:localhost|127\.0\.0\.1):(\d+)/);
      if(match)resolve(Number(match[1]));
    });
    child.stderr.on('data',chunk=>{logs+=chunk;});
    child.once('exit',()=>reject(new Error('unexpected service exit: '+logs)));
  });
  const ca=await readFile(path.join(dataDir,'.tls','local-ca.crt'));
  const read=headers=>new Promise((resolve,reject)=>{
    get('https://127.0.0.1:'+port+'/api/local-runtime',{ca,headers,agent:false},response=>{
      let text='';
      response.on('data',chunk=>{text+=chunk;});
      response.on('end',()=>resolve(JSON.parse(text)));
    }).on('error',reject);
  });
  const runtime=await read(monitor);
  assert.equal(runtime.activity.userCount,0);
  assert.equal(runtime.publicUrl,null);
  assert.ok(!logs.includes('legacy.example.com'));
  assert.equal((await read({'X-Luojian-Local-Monitor':'1'})).activity,undefined);
  assert.ok(!logs.includes(monitorKey));
});

test('local and remote MCP retain distinct verified identities across visits, writes and errors without private fields',async()=>{
  const project={id:'P_SAMPLE',name:'同名账号'};
  const rooms=new Map([[project.id,{record:{project},clients:new Map()}]]);
  const sessions=new Map(),activity=createRuntimeActivity(rooms,sessions),wps={forEachLogin(){}};
  const session={nickname:'林晓（MCP）',mcpGrantId:'mg_'+'1'.repeat(32),clientId:'private-client',role:'editor',
    projectId:project.id,accessRevision:0,expiresAt:Date.now()+10000,token:'private-token',authProvider:'wps',
    wpsIdentity:{appId:'private-app',companyId:'private-company',userId:'private-person',name:'林晓'}};
  sessions.set(session.token,session);
  const request={url:'/api/v1/projects/P_SAMPLE/actions?token=private-token',headers:{cookie:'private-cookie'}};
  const visit=activity.visit(session,request);
  rooms.get(project.id).clients.set(session.clientId,{session,activity:visit,readyState:1});
  const pending=Promise.withResolvers();
  activity.track(pending.promise,'修改项目',project,request,session,'web',5);
  activity.error(request,{code:'STALE_REVISION',status:409});
  const remote={nickname:'林晓（AI）',clientId:'private-remote',role:'reader',subjectId:'wps:'+'b'.repeat(64),projectId:project.id};
  activity.visit(remote,{url:'/mcp',headers:{}},'mcp',true);
  const before=activity.snapshot(wps);
  assert.equal(before.userCount,2);
  assert.deepEqual(before.users.map(item=>[item.source,item.nickname,item.role,item.state]),[
    ['mcp','林晓','editor','online'],['mcp','林晓','reader','recent']]);
  const [local,oauth]=before.users;
  assert.match(local.account,/^[a-f0-9]{10}$/);
  assert.equal(oauth.account,'bbbbbbbbbb');
  assert.notEqual(local.account,oauth.account);
  pending.resolve();
  await pending.promise;
  const after=activity.snapshot(wps);
  assert.equal(after.writeCount,0);
  for(const row of [before.events[0],before.writes[0],after.recent[0]]){
    assert.equal(row.account,local.account);
    assert.equal(row.role,'editor');
    assert.equal(row.source,'mcp');
    assert.equal(row.authProvider,'wps');
  }
  assert.doesNotMatch(JSON.stringify([before,after]),/private-|mg_|wps:[a-f0-9]{64}/);
});

test('restart restores only the latest 100 timestamped MCP writes across projects',()=>{
  const room=(id,offset)=>({clients:new Map(),record:{project:{id,name:'工程 '+id},appliedOperations:[
    {revision:1,actor:{kind:'ai',at:500,name:'private-ai'}},
    {revision:2,actor:{kind:'mcp',name:'private-undated'}},
    ...Array.from({length:60},(_,index)=>({revision:index+3,opId:'private-request',actor:{
      kind:'mcp',at:1+offset+index*2,name:'林晓（AI）',clientId:'private-client',subjectId:'wps:'+'9'.repeat(64),
    }}))
  ]}});
  const activity=createRuntimeActivity(new Map([['A',room('A',0)],['B',room('B',1)]]),new Map());
  const result=activity.snapshot({forEachLogin(){}});
  assert.deepEqual(result.recent.map(row=>row.at),Array.from({length:100},(_,index)=>120-index));
  const row=result.recent[0];
  assert.equal(row.restored,true);
  assert.equal(row.projectId,'B');
  assert.equal(row.revision,62);
  assert.equal(row.nickname,'林晓');
  assert.equal(row.account,'9999999999');
  assert.equal(row.durationMs,undefined);
  assert.equal(result.userCount,0);
  assert.doesNotMatch(JSON.stringify(result),/private-|wps:[a-f0-9]{64}/);
});

test('the monitor groups WPS devices per project without merging namesakes or changing socket counts',()=>{
 const id='sample',room={clients:new Map(),record:{project:{id,name:'样例'}}},sessions=new Map();
 const activity=createRuntimeActivity(new Map([[id,room]]),sessions);
 const wps={forEachLogin(){},get(){return true;}};
 for(const [index,userId] of ['first','first','second'].entries()){
  const session={token:'t'+index,clientId:'c'+index,projectId:id,role:'editor',accessRevision:0,expiresAt:Date.now()+30000,
    wpsSessionId:'w'+index,authProvider:'wps',wpsIdentity:{appId:'test',companyId:'tenant',userId,name:'同名'}};
  sessions.set(session.token,session);
  room.clients.set(session.clientId,{session,activity:activity.visit(session,null,'web'),readyState:1});
 }
 const summary=activity.snapshot(wps);
 assert.equal(summary.userCount,2);
 assert.equal(summary.users.length,2);
 assert.ok(summary.users.every(row=>row.connected));
 assert.equal(room.clients.size,3);
 room.clients.delete('c0');
 assert.equal(activity.snapshot(wps).userCount,2);
});
