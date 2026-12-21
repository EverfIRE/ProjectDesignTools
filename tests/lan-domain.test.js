import assert from 'node:assert/strict';
import {mkdir,mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import https from 'node:https';
import test from 'node:test';
import {projectShareOrigin} from "../public/core/project-navigation.js";
import {withLanSettings,accessSettings,resolveAccess,managedEntry} from '../server/lan-domain.js';
import {createApp} from '../server/app.js';

test('legacy LAN flags and DNS settings have no effect on advertised URLs or certificate names',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'ip-mode-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const file=join(dir,'lan.config.json');
  const old=JSON.stringify({enabled:true,domain:'legacy.duckdns.org',standardPorts:true});
  await writeFile(file,old);
  const result=await withLanSettings({host:'0.0.0.0',port:3210,tls:{},lan:true},file);
  assert.equal(result.publicUrl,undefined);
  assert.equal(result.domain,undefined);
  assert.equal(result.standardPorts,true);
  assert.deepEqual(result.tls,{});
  assert.equal(result.httpAddress,undefined);
  assert.equal((await withLanSettings({...result,host:'127.0.0.1'},file)).standardPorts,false);
  assert.equal(await readFile(file,'utf8'),old);
});

test('a monitor-enabled service no longer accepts DNS management and retains its local CA',async t=>{
  const dataDir=await mkdtemp(join(tmpdir(),'ip-monitor-'));
  const monitorKey='3'.repeat(64);
  const options={host:'127.0.0.1',port:0,tls:{},dataDir,monitorKey,automationTickMs:0};
  let app=await createApp(options);
  t.after(async()=>{await app.close();await rm(dataDir,{recursive:true,force:true});});
  const ca=await readFile(app.caPath);
  const call=(path,method='GET')=>new Promise((resolve,reject)=>{
    const req=https.request({host:'127.0.0.1',port:app.port,ca,path,method,agent:false,
      headers:{'x-luojian-monitor-key':monitorKey,'x-luojian-local-monitor':'1','Content-Type':'application/json'}},res=>{
      let body='';res.on('data',chunk=>body+=chunk);res.on('end',()=>resolve({status:res.statusCode,body}));
    });
    req.on('error',reject);req.end(method==='POST'?'{"action":"status"}':undefined);
  });
  assert.equal((await call('/api/local-admin/duckdns','POST')).status,404);
  const response=await call('/api/local-runtime');
  assert.equal(response.status,200);
  const info=JSON.parse(response.body);
  assert.equal(info.duckdns,undefined);
  assert.equal(info.lanDomainTarget,undefined);
  assert.equal(info.publicUrl,null);
  await app.close();
  app=await createApp(options);
  assert.deepEqual(await readFile(app.caPath),ca);
  assert.equal((await call('/api/health')).status,200);
});

test('an explicit IP or DNS origin controls the selected adapter and sharing in both directions',()=>{
  const address='10.128.33.180',domain='team.example',host='0.0.0.0';
  const interfaces={LAN:[{address:'192.168.1.11',family:'IPv4'},{address,family:'IPv4'}]};
  for(const mode of ['ip','domain']){
    const settings={accessMode:mode,accessIp:address,domain};
    const selected=resolveAccess(settings,host,interfaces);
    const hostname=mode==='ip'?address:domain;
    assert.equal(selected.hostname,hostname);
    assert.equal(selected.address,address);
    assert.equal(resolveAccess(settings,host,{}),null);
    const url='https://'+hostname+':9443';
    const alias='https://'+(mode==='ip'?domain:address);
    const workspace={entryMode:mode,publicUrl:url};
    assert.equal(projectShareOrigin({isShared:true,workspace},alias),url);
    assert.equal(projectShareOrigin({isShared:false,workspace},alias),alias);
  }
  assert.equal(accessSettings({enabled:true,domain}).accessMode,'ip');
  assert.throws(()=>accessSettings({accessMode:'auto'}));
  assert.throws(()=>accessSettings({accessMode:'ip',accessIp:'8.8.8.8'}));
  for(const value of ['localhost','wrong.example:443','server.invalid/path','example.org@evil.invalid','127.0.0.1','127.1','user.localhost','']){
    assert.throws(()=>accessSettings({accessMode:'domain',domain:value}),value);
  }
});

test('service entry choice survives restart and takes precedence over a legacy LAN file',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'managed-entry-'));
  const base=join(dir,'LuojianWorkspaceService');
  const previous=process.env.ProgramFiles;
  t.after(async()=>{
    if(previous===undefined)delete process.env.ProgramFiles;else process.env.ProgramFiles=previous;
    await rm(dir,{recursive:true,force:true});
  });
  process.env.ProgramFiles=dir;
  await mkdir(base);
  const lan=join(dir,'lan.config.json');
  await writeFile(lan,JSON.stringify({domain:'stale.example',enabled:true,standardPorts:false}));
  for(const mode of ['ip','domain','ip']){
    const entry={accessMode:mode,domain:'team.example',accessIp:''};
    await writeFile(join(base,'service.json'),JSON.stringify({WorkspaceEntry:entry}));
    assert.deepEqual(await managedEntry(),entry);
    const settings=await withLanSettings({service:true,host:'0.0.0.0',port:3210,tls:{}},lan);
    assert.equal(settings.standardPorts,false);
    assert.equal(settings.accessMode,mode);
    if(settings.access)assert.equal(settings.access.hostname,mode==='domain'?entry.domain:settings.access.address);
  }
});
