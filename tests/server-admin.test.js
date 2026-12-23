import test from 'node:test';
import assert from 'node:assert/strict';
import {bundledAdminAssets} from '../scripts/admin-assets.mjs';
import {createAdmin,validateSettings} from '../scripts/server-admin.mjs';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {createApp} from '../server/app.js';

const key='b'.repeat(64);
const settings={host:'0.0.0.0',port:3210,dataDir:'D:\\Server\\Data',maxClients:1024,projectClients:256,lanHash:'',serviceHash:'c'.repeat(64)};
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

test('retired domain endpoints cannot be invoked from a signed-in management session',async t=>{
  const admin=await createAdmin({port:0,key,status:async()=>({settings,state:'running',runtime:{}})});
  t.after(()=>admin.close());
  const origin='http://127.0.0.1:'+admin.address().port;
  const headers={Authorization:'Bearer '+key,'Content-Type':'application/json',Origin:origin};
  for(const route of ['/duckdns','/domain-direct','/domain-diagnostics']){
    const response=await fetch(origin+route,{method:'POST',headers,body:'{}'});
    assert.equal(response.status,404);
  }
  const status=await (await fetch(origin+'/status',{headers})).json();
  assert.equal(status.maintenance.duckdns,undefined);
  assert.equal(status.managementHttps,undefined);
  assert.throws(()=>validateSettings({...settings,enabled:true,domain:'legacy.example'},3211),/内网 IP/);
});

test('switching the server address also changes WPS readback and rejects stale callback saves',async t=>{
  const address='192.168.1.10',domain='team.example';
  let stored={...settings,accessMode:'ip',accessIp:address,domain};
  const server=await createAdmin({port:0,key,
    status:async()=>({state:'running',settings:stored,adapters:[{address,label:'LAN'}],runtime:{access:{
      mode:stored.accessMode,address,ready:true,origin:'https://'+(stored.accessMode==='domain'?domain:address)}}}),
    readWps:async()=>({configured:true,redirectUri:'https://legacy.example/api/auth/wps/callback'}),
    apply:async(action,next)=>{assert.equal(action,'configure');stored=next;}});
  t.after(()=>server.close());
  const origin='http://127.0.0.1:'+server.address().port;
  const post=(path,body)=>fetch(origin+path,{method:'POST',headers:{Authorization:'Bearer '+key,Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)});
  for(const mode of ['domain','ip']){
    const saved=await post('/control',{action:'configure',settings:{...stored,accessMode:mode}});
    assert.equal(saved.status,200,await saved.text());
    assert.equal(stored.accessMode,mode);
    const wps=await (await post('/wps/read',{})).json();
    assert.equal(wps.redirectUri,'https://'+(mode==='domain'?domain:address)+'/api/auth/wps/callback');
    const stale=await post('/wps',{action:'save',redirectUri:'https://legacy.example/api/auth/wps/callback'});
    assert.equal(stale.status,400);
    assert.match((await stale.json()).error,/入口已改变/);
  }
});

test('local subnet management targets only the active workspace HTTPS endpoint and one private /24',async t=>{
  const actions=[],address='10.128.33.180',url='https://'+address;
  const admin=await createAdmin({port:0,key,status:async()=>({state:'running',settings}),
    diagnose:async()=>({options:[{address,url}]}),subnetChange:async data=>actions.push(data)});
  t.after(()=>admin.close());
  const origin='http://127.0.0.1:'+admin.address().port;
  const post=patch=>fetch(origin+'/lan-subnet',{method:'POST',headers:{Origin:origin,Authorization:'Bearer '+key,'Content-Type':'application/json'},
    body:JSON.stringify({address,url,action:'allow',subnet:'10.128.32.0/24',...patch})});
  for(const patch of [{address:'10.128.33.1'},{url:url+':3213'},{subnet:'8.8.8.0/24'},{subnet:'10.128.32.1/24'},{subnet:'10.0.0.0/8'},{port:80}])
    assert.ok((await post(patch)).status>=400);
  for(const action of ['check','allow','revoke'])assert.equal((await post({action})).status,200);
  assert.deepEqual(actions,['check','allow','revoke'].map(action=>({address,port:443,action,subnet:'10.128.32.0/24'})));
});
