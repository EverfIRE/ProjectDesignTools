import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {createReleaseStatus} from '../server/release-status.js';
import {createAdmin} from '../scripts/server-admin.mjs';
import {APP_VERSION} from '../public/core/app-version.js';

test('release report uses only recent verified controllers and allow-listed fields',async()=>{
  let time=100,disk='2.1.0';
  const status=createReleaseStatus({version:disk,installed:async()=>disk,now:()=>time});
  const observe=(options={})=>status.observe(JSON.stringify({kind:'local',version:'2.1.0',...options}));
  status.observe('not-json');
  observe({kind:'admin'});
  observe({version:'2.1.0-secret'});
  assert.equal((await status.read()).state,'unverified');
  observe({version:'2.0.1',logs:'secret',operation:'secret',previous:'secret',interrupted:false});
  time++;
  observe({kind:'remote',interrupted:false,previous:'2.0.1'});
  const reported=await status.read();
  assert.equal(reported.state,'controller_mismatch');
  assert.equal(reported.controllers.length,2);
  assert.equal(reported.previousVersion,'2.0.1');
  assert.doesNotMatch(JSON.stringify(reported),/secret/);
  for(const [operation,state] of [['update','updating'],['rollback','rolling_back'],['reload','reloading']]){
    time++;
    observe({operation});
    assert.equal((await status.read()).state,state);
  }
  time++;
  observe({interrupted:true});
  assert.equal((await status.read()).state,'interrupted');
  time+=30001;
  assert.equal((await status.read()).state,'unverified');
  assert.deepEqual((await status.read()).controllers,[]);
  disk='2.2.0';
  assert.equal((await status.read()).state,'service_mismatch');
  disk=null;
  assert.equal((await status.read()).state,'unknown');
});

test('the host actually replaces cached modules without replacing the Windows launcher process', {timeout:15000},async t=>{
  const root=await mkdtemp(join(tmpdir(),'luojian-host-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const entry=join(root,'entry.mjs'),source=join(root,'value.mjs');
  const host=new URL('../scripts/controller-host.mjs',import.meta.url).href;
  await writeFile(source,"export const version='1.0.0';");
  await writeFile(entry,[
    'import http from "node:http";',
    'import {runController} from '+JSON.stringify(host)+';',
    'import {version} from "./value.mjs";',
    'await runController(import.meta.url,async ({restart,reloaded})=>{',
    '  const server=http.createServer((req,res)=>{',
    '    if(req.url==="/restart")res.on("finish",restart);',
    '    res.end(JSON.stringify({version,pid:process.pid,reloaded}));',
    '  });',
    '  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));',
    '  console.log(server.address().port);',
    '  return server;',
    '});',
  ].join('\n'));
  const child=spawn(process.execPath,[entry],{stdio:['ignore','pipe','inherit']});
  t.after(async()=>{
    if(child.exitCode!==null||child.signalCode)return;
    const exit=once(child,'exit');
    child.kill();
    await exit;
  });
  const ports=createInterface({input:child.stdout})[Symbol.asyncIterator]();
  async function next(){
    const {value}=await ports.next();
    assert.match(value,/^\d+$/);
    return 'http://127.0.0.1:'+value;
  }
  const first=await next();
  await writeFile(source,"export const version='1.0.1';");
  assert.deepEqual(await (await fetch(first+'/restart')).json(),{pid:child.pid,version:'1.0.0',reloaded:false});
  assert.deepEqual(await (await fetch(await next())).json(),{pid:child.pid,version:'1.0.1',reloaded:true});
});

async function consoleFixture(t){
  let version='0.0.2',interrupted=false,verified=false,count=0;
  const key='f'.repeat(64);
  const status=async()=>({runtime:{version},settings:{dataDir:tmpdir()},state:'running'});
  const updater={
    info:async()=>({interrupted}),
    install:async()=>{if(!verified)throw Error('invalid upload');return version;},
    rollback:async()=>version,
  };
  const server=await createAdmin({port:0,key,status,updater,restart:()=>{count++;},installed:async()=>'0.0.2',
    verifyController:async(_root,_dataDir,expected)=>{
      assert.equal(expected,version);
      if(!verified)throw Error('invalid files');
    }});
  t.after(()=>server.close());
  const origin='http://127.0.0.1:'+server.address().port;
  const call=async(path,data,headers={})=>{
    const result=await fetch(origin+path,{method:data?'POST':'GET',
      headers:{Authorization:'Bearer '+key,Origin:origin,'Content-Type':path==='/update'?'application/octet-stream':'application/json',...headers},
      body:data?JSON.stringify(data):undefined});
    return {status:result.status,body:await result.json()};
  };
  return {call,allow:()=>{verified=true;},interrupt:value=>{interrupted=value;},running:value=>{version=value;},count:()=>count};
}

test('controller-only switch requires admin authentication, origin, a matching live version and verified files',async t=>{
  const {call,allow,running,interrupt,count}=await consoleFixture(t);
  const route='/controller/reload',input={expectedVersion:'0.0.2'};
  const {body:{maintenance}}=await call('/status');
  assert.equal(maintenance.controllerVersion,APP_VERSION);
  assert.equal(maintenance.installedVersion,input.expectedVersion);
  assert.equal(maintenance.controllerReload,true);
  assert.equal((await call(route)).status,404);
  assert.equal((await call(route,input,{Authorization:''})).status,401);
  assert.equal((await call(route,input,{Origin:''})).status,403);
  assert.equal((await call(route,{...input,path:'/'})).status,400);
  assert.equal((await call(route,{expectedVersion:'0.0.1'})).status,409);
  running('0.0.1');
  assert.equal((await call(route,input)).status,409);
  running('0.0.2');
  interrupt(true);
  assert.equal((await call(route,input)).status,409);
  interrupt(false);
  assert.equal((await call(route,input)).status,400);
  assert.equal(count(),0);
  allow();
  assert.deepEqual((await call(route,input)).body,{controllerRestart:true,result:input.expectedVersion});
  assert.equal((await call(route,input)).status,409);
  assert.equal(count(),1);
});

for(const route of ['/update','/rollback'])test('only successful '+route+' with a version change restarts the controller',async t=>{
  const {call,allow,count,running}=await consoleFixture(t);
  if(route==='/update')assert.equal((await call(route,{})).status,400);
  allow();
  running(APP_VERSION);
  assert.deepEqual((await call(route,{})).body,{result:APP_VERSION});
  assert.equal(count(),0);
  running('0.0.2');
  assert.deepEqual((await call(route,{})).body,{result:'0.0.2',controllerRestart:true});
  assert.equal(count(),1);
});
