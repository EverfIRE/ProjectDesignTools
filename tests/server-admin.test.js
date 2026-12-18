import test from 'node:test';
import assert from 'node:assert/strict';
import {bundledAdminAssets} from '../scripts/admin-assets.mjs';
import {createAdmin,createManagementHttpsCheck,validateSettings} from '../scripts/server-admin.mjs';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {createApp} from '../server/app.js';

const key='b'.repeat(64);
const settings={host:'0.0.0.0',port:3210,dataDir:'D:\\Server\\Data',enabled:true,domain:'luojian.Project.home',maxClients:1024,projectClients:256,lanHash:'',serviceHash:'c'.repeat(64)};
test('management requires a local authenticated request, checks revisions and serves only its UI',async t=>{
  let actual,finish;
  const server=await createAdmin({port:0,key,status:async()=>({state:'running',settings}),
    apply:async(action,s)=>{actual={action,s};await new Promise(resolve=>{finish=resolve;});}});
  t.after(()=>{finish?.();server.close();});
  const origin='http://127.0.0.1:'+server.address().port;
  const headers={Authorization:'Bearer '+key,Origin:origin,'Content-Type':'application/json'};
  const post=(body,extra={})=>fetch(origin+'/control',{method:'POST',headers:{...headers,...extra},body:JSON.stringify(body)});
  const index=await fetch(origin+'/');
  assert.equal(index.status,200);
  assert.doesNotMatch(await index.text(),/wps-access-picker\.(?:css|js)/);
  const bundled=await bundledAdminAssets();
  assert.match(bundled['scripts/admin/management.js'],/const wpsPicker=/);
  assert.doesNotMatch(bundled['scripts/admin/management.js'],/import\s*\(|@include|export const wpsPicker/);
  assert.match(bundled['scripts/admin/admin.css'],/\.wps-picker \{/);
  for(const file of ['management.js','admin.css']){
    const response=await fetch(origin+'/'+file);
    assert.equal(response.status,200);
    assert.equal(await response.text(),bundled['scripts/admin/'+file]);
  }
  assert.equal((await fetch(origin+'/status')).status,401);
  assert.equal((await fetch(origin+'/status',{headers:{...headers,Origin:'https://example.org'}})).status,403);
  assert.equal((await fetch(origin+'/service.json',{headers})).status,404);
  assert.equal((await post({action:'Start'},{Origin:''})).status,403);
  assert.equal((await post({action:'Uninstall'})).status,400);
  const update={action:'configure',settings};
  assert.equal((await post({...update,settings:{...settings,serviceHash:'9'.repeat(64)}})).status,400);
  assert.equal((await post({...update,settings:{...settings,dataDir:settings.dataDir+'\\child'}})).status,400);
  assert.equal(actual,undefined);
  const first=post(update);
  for(let n=0;!finish&&n<100;n++)await new Promise(r=>setTimeout(r,5));
  assert.deepEqual(actual,{action:'configure',s:settings});
  assert.equal((await post({action:'Restart'})).status,409);
  finish();assert.equal((await first).status,200);
});
test('admin validates path, domain and service limits before requesting elevation',()=>{
  for(const bad of [{host:'*'},{port:3211},{port:0},{projectClients:1025},{maxClients:10001},{domain:'host:3210'},
    {dataDir:'..\\test'},{dataDir:'\\\\host\\folder'},{dataDir:'D:\\'},{dataDir:'D:\\a\\..\\b'},{dataDir:'D:\\folder:file'}]){
    assert.throws(()=>validateSettings({...settings,...bad},3211));
  }
  assert.equal(validateSettings({...settings,dataDir:'E:/资料/络简/'},3211).dataDir,'E:\\资料\\络简');
});
test('Windows storage migration copies projects and CA to an isolated directory without overwriting the original',
  {skip:process.platform!=='win32'},async t=>{
    const run=(code,env={})=>execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',"$ErrorActionPreference='Stop';"+code],
      {encoding:'utf8',windowsHide:true,env:{...process.env,...env},timeout:25000}).trim();
    if(run("if(Get-Service -Name LuojianWorkspace -ErrorAction SilentlyContinue){'installed'}")!=='installed')return t.skip('service SID unavailable');
    const tmp=await mkdtemp(path.join(tmpdir(),'luojian-migrate-'));
    const source=path.join(tmp,'source'),dest=path.join(tmp,'存储 test');
    t.after(()=>rm(tmp,{force:true,recursive:true}));
    const a=await createApp({dataDir:source});
    let id;
    try{
      const result=await fetch('http://127.0.0.1:'+a.port+'/api/projects',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({name:'存储验证',nickname:'测试',accessMode:'open',discoverable:true})});
      assert.equal(result.status,201);id=(await result.json()).project.id;
    }finally{await a.close();}
    const tls=await createApp({dataDir:source,tls:{}});
    const ca=await readFile(tls.caPath);
    await tls.close();
    const actual=run(String.raw`. .\scripts\service-storage.ps1
      $path=Copy-LuojianServiceData $env:LJ_SOURCE $env:LJ_TARGET (Get-Location).Path
      if ($path -isnot [string] -or $path -ne $env:LJ_TARGET -or (Test-Path -LiteralPath "$env:LJ_SOURCE\.linkweave.lock")) {throw 'Migration failed'}
      foreach($bad in @($env:LJ_TARGET,$env:LJ_SOURCE,"$env:LJ_SOURCE\projects",(Get-Location).Path)){
        $blocked=$false
        try {$null=Test-LuojianStoragePath $env:LJ_SOURCE $bad (Get-Location).Path} catch {$blocked=$true}
        if(!$blocked){throw 'Unsafe destination'}
      }
      'OK'`,{LJ_SOURCE:source,LJ_TARGET:dest});
    assert.equal(actual,'OK');
    for(const dataDir of [source,dest]){
      const check=await createApp({dataDir});
      try{
        const ws=await (await fetch('http://127.0.0.1:'+check.port+'/api/workspace')).json();
        assert.deepEqual(ws.projects.map(p=>p.id),[id]);
        assert.deepEqual(await readFile(path.join(dataDir,'.tls','local-ca.crt')),ca);
      }finally{await check.close();}
    }
  });

test('local console supports signed upload and rollback under the same authenticated operation lock',async t=>{
  const calls=[];
  const server=await createAdmin({port:0,key,status:async()=>({state:'running',settings}),
    updater:{info:async()=>({previous:'1.26.0'}),install:async (bytes,{force})=>{calls.push((force?'force:':'')+bytes.toString());return '1.26.1';},
      rollback:async()=>{calls.push('rollback');return '1.26.0';}}});
  t.after(()=>server.close());
  const origin='http://127.0.0.1:'+server.address().port;
  const post=(route,auth='Bearer '+key,source=origin,mode)=>fetch(origin+'/'+route,{method:'POST',
    headers:{Authorization:auth,Origin:source,...(mode&&{'X-Luojian-Update-Mode':mode}),'Content-Type':route==='update'?'application/octet-stream':'application/json'},
    body:route==='update'?Buffer.from('test-upload'):'{}'});
  for(const name of ['update','rollback']){
    assert.equal((await post(name,'')).status,401);
    assert.equal((await post(name,'Bearer '+key,'https://other.invalid')).status,403);
  }
  assert.deepEqual(calls,[]);
  assert.equal((await (await post('update')).json()).result,'1.26.1');
  assert.equal((await (await post('rollback')).json()).result,'1.26.0');
  assert.equal((await post('update','',origin,'force')).status,401);
  assert.equal((await post('update',undefined,origin,'other')).status,400);
  assert.equal((await post('rollback',undefined,origin,'force')).status,400);
  assert.equal((await post('update',undefined,origin,'force')).status,200);
  assert.deepEqual(calls,['test-upload','rollback','force:test-upload']);
});

test('local CA configuration preserves an existing DuckDNS name but cannot add or reactivate it',()=>{
  const legacy={...settings,port:443,domain:'workspace-test.duckdns.org'};
  assert.throws(()=>validateSettings(legacy,3211,settings),/DuckDNS/);
  assert.throws(()=>validateSettings(legacy,3211,{...legacy,enabled:false}),/DuckDNS/);
  assert.throws(()=>validateSettings({...legacy,domain:'another.DuckDNS.org.'},3211,legacy),/DuckDNS/);
  assert.equal(validateSettings({...legacy,maxClients:2048},3211,legacy).maxClients,2048);
  const disabled=validateSettings({...legacy,enabled:false},3211,legacy);
  assert.equal(disabled.enabled,false);
  assert.equal(disabled.domain,legacy.domain);
});

test('authenticated diagnostic download uses only the current DuckDNS target, independent of the DNS self-check',async t=>{
  const target={domain:'workspace-test.duckdns.org',address:'192.168.4.25'};
  const duckdns={...target,url:'',configured:true,message:'private server status'};
  const server=await createAdmin({port:0,key,status:async()=>({state:'running',settings,runtime:{duckdns}})});
  t.after(()=>server.close());
  const origin='http://127.0.0.1:'+server.address().port;
  const headers={Authorization:'Bearer '+key,Origin:origin,'Content-Type':'application/json'};
  const post=(body,extra)=>fetch(origin+'/domain-diagnostics',{method:'POST',headers:{...headers,...extra},body:JSON.stringify(body)});
  assert.equal((await (await fetch(origin+'/status',{headers})).json()).maintenance.domainDiagnostics,true);
  assert.equal((await post(target,{Authorization:''})).status,401);
  assert.equal((await post(target,{Origin:''})).status,403);
  assert.equal((await post({...target,address:'192.168.4.26'})).status,409);
  assert.equal((await post({...target,path:'ignored'})).status,409);
  const result=await post(target);
  assert.equal(result.status,200);
  assert.equal(result.headers.get('content-type'),'application/zip');
  const bytes=Buffer.from(await result.arrayBuffer());
  assert.ok(bytes.includes(Buffer.from('diagnose-domain.cmd')));
  assert.ok(!bytes.includes(Buffer.from(duckdns.message)));
  duckdns.configured=false;
  assert.equal((await post(target)).status,409);
});

test('maintenance TLS check is local, bounded, and invalidated on rotation, restart and DNS failure',async()=>{
  const domain='workspace-test.duckdns.org',address='192.168.4.25';
  const fingerprint=Array(32).fill('AA').join(':');
  let now=10000,refused=false;
  const duckdns={domain,address,fingerprint,configured:true,expires:1e6,url:'https://'+domain};
  const current={adapters:[{address}],runtime:{startedAt:55,duckdns}};
  const probes=[];
  const check=createManagementHttpsCheck({now:()=>now,verify:async(target,port,ca,timeout)=>{
    probes.push({target,port,ca,timeout});
    if(refused)throw Object.assign(Error('private-path'),{code:'ECONNREFUSED'});
  }});
  assert.equal(await check({runtime:null},3213),undefined);
  for(const override of [{domain:'invalid',url:'https://invalid'}, {address:'10.0.0.12'},{url:''},{fingerprint:''},{expires:5}]){
    assert.equal((await check({...current,runtime:{duckdns:{...duckdns,...override}}},3213)).verified,false);
  }
  assert.deepEqual(probes,[]);
  const [first,second]=await Promise.all([check(current,3213),check(current,3213)]);
  assert.deepEqual(first,second);
  assert.equal(first.url,'https://'+domain+':3213/');
  assert.deepEqual(probes,[{target:{address,domain,fingerprint},port:3213,ca:undefined,timeout:2000}]);
  refused=true;
  duckdns.fingerprint=Array(32).fill('BB').join(':');
  const failure=await check(current,3213);
  assert.equal(failure.verified,false);
  assert.equal(failure.url,undefined);
  assert.doesNotMatch(failure.message,/private-path/);
  refused=false;
  now+=8100;
  assert.equal((await check(current,3213)).verified,true);
  current.runtime.startedAt++;
  assert.equal((await check(current,3213)).verified,true);
  duckdns.url='';
  assert.equal((await check(current,3213)).verified,false);
  duckdns.url='https://'+domain;
  assert.equal((await check(current,3213)).verified,true);
  assert.equal(probes.length,5);
});
