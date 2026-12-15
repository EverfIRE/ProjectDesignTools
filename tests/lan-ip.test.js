import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import WebSocket from 'ws';
import {createApp} from '../server/app.js';
import {isLanIPv4,lanAddresses,withLanDomain} from '../server/lan-domain.js';
import * as listeners from '../server/lan-listeners.js';
import {validateSettings} from '../scripts/server-admin.mjs';

const local=lanAddresses('0.0.0.0').find(o=>isLanIPv4(o.address))?.address;
async function temp(t){
  const dir=await mkdtemp(path.join(tmpdir(),'luojian-lan-ip-'));
  t.after(()=>rm(dir,{recursive:true,force:true,maxRetries:4}));return dir;
}
test('IP access is opt-in and independent of custom DNS and HTTPS configuration',async t=>{
  const file=path.join(await temp(t),'lan.config.json');
  const options={port:3210,host:'0.0.0.0',tls:{},service:true};
  const addr='192.168.24.12';
  const settings={...options,enabled:false,domain:'sdc.project.docment',maxClients:100,projectClients:10,
    dataDir:'D:\\LuojianData',serviceHash:'7'.repeat(64),lanHash:''};
  await writeFile(file,JSON.stringify({enabled:false,httpAddress:addr}));
  const result=await withLanDomain(options,{},file);
  assert.equal(result.httpAddress,addr);
  assert.equal(result.publicUrl,undefined);
  assert.equal((await withLanDomain({...options,lan:false},{},file)).httpAddress,undefined);
  assert.equal(validateSettings({...settings,httpAddress:addr},3211).httpAddress,addr);
  assert.throws(()=>validateSettings({...settings,httpAddress:addr,host:'127.0.0.1'},3211));
  for(const httpAddress of ['0.0.0.0','127.0.0.1','8.8.8.8','lan.local','192.168.24.12:80',true]){
    await writeFile(file,JSON.stringify({enabled:true,httpAddress}));
    await assert.rejects(withLanDomain(options,{},file));
    assert.throws(()=>validateSettings({...settings,httpAddress},3211));
  }
});
test('plain access is bound to one actual IPv4, the same subnet and the exact URL authority',async()=>{
  assert.equal(typeof listeners.lanHttpPolicy,'function');
  const addr='192.168.24.12',net={en:[{address:addr,internal:false,family:'IPv4',cidr:addr+'/24'}]};
  const allowed=listeners.lanHttpPolicy(addr,net);
  const req=(ip,host=addr,headers={})=>({socket:{remoteAddress:ip,localAddress:addr,localPort:80},headers:{host,...headers}});
  assert.equal(allowed(req('192.168.24.11')),true);
  assert.equal(allowed(req('192.168.24.11',addr+':80')),true);
  for(const value of [req('192.168.99.1'),req('8.8.8.8'),req('192.168.24.11','wrong.host'),
    req('192.168.24.11',addr+':3212'),req('192.168.24.11',addr,{'x-forwarded-proto':'https'})])assert.equal(allowed(value),false);
  assert.throws(()=>listeners.lanHttpPolicy('192.168.24.14',net));
});
test('HTTP IP shares the HTTPS workspace and WS on the selected adapter, without returning the private DNS origin',
{skip:!local,timeout:25000},async t=>{
  const dir=await temp(t);
  const app=await createApp({host:'0.0.0.0',port:0,dataDir:dir,tls:{names:'sdc.project.docment'},
    publicUrl:'https://sdc.project.docment',httpAddress:local,httpPort:0,automationTickMs:0});
  t.after(()=>app.close());
  assert.ok(app.lanHttp?.url?.startsWith('http://'+local+':'));
  const url=app.lanHttp.url;
  function get(base,route,headers={},extra={}){
    const req=(base.startsWith('https:')?https:http).get(base+route,{headers,agent:false,...extra});
    return once(req,'response').then(async ([res])=>{
      let body='';for await(const chunk of res)body+=chunk;
      return {status:res.statusCode,body};
    });
  }
  const old='https://127.0.0.1:'+app.port;
  const ca=await readFile(app.caPath);
  const secure=JSON.parse((await get(old,'/api/v1/workspace',{},{ca})).body);
  assert.equal(secure.publicUrl,'https://sdc.project.docment');
  const current=JSON.parse((await get(url,'/api/v1/workspace')).body);
  assert.deepEqual(JSON.parse((await get(url,'/api/v1/mcp/endpoint')).body),{httpsPort:app.port});
  assert.equal((await get(url,'/api/v1/mcp/ca.crt')).status,404);
  assert.equal(current.workspaceId,secure.workspaceId);assert.ok(!current.publicUrl);
  assert.equal((await get(url,'/')).status,200);
  assert.equal((await get(url,'/',{host:'unrelated.invalid'})).status,403);
  assert.equal((await get(url,'/api/local-runtime',{'X-Luojian-Local-Monitor':'1'})).status,404);
  assert.equal((await get(url,'/api/v1/workspace',{origin:'http://another.site'})).status,403);
  const runtime=JSON.parse((await get(old,'/api/local-runtime',{'X-Luojian-Local-Monitor':'1'},{ca})).body);
  assert.equal(runtime.lanHttp.url,url);
  assert.equal(runtime.mcpCaFingerprint,app.caFingerprint);
  const ws=new WebSocket(url.replace('http:','ws:')+'/ws',{origin:url});
  await once(ws,'open');ws.close();await once(ws,'close');
  const denied=new WebSocket(url.replace('http:','ws:')+'/ws',{headers:{Host:'other.site'}});
  assert.match((await once(denied,'error'))[0].message,/403/);
});
test('a missing network adapter cannot take down HTTPS or advertise a broken IP address',async t=>{
  const dir=await temp(t);
  const app=await createApp({host:'127.0.0.1',port:0,dataDir:dir,tls:{},httpAddress:'192.168.24.12',automationTickMs:0});
  t.after(()=>app.close());
  assert.equal(app.lanHttp?.error,'HOST_RESTRICTED');
  assert.ok(!app.lanHttp.url&&app.server.listening);
});
test('the IP URL hides port 80 only on success and shows the real fallback if unavailable',{skip:!local},async()=>{
  for(const busy of [[],[80],[80,3212]]){
    const called=[];
    const {report}=await listeners.startLanHttp({host:'0.0.0.0',address:local,attach(){},
      bind:async(server,host,port)=>{
        assert.equal(host,local);called.push(port);
        if(busy.includes(port))throw Object.assign(Error(),{code:'EADDRINUSE'});
        server.address=()=>({port});
      }});
    assert.deepEqual(called,busy.length?[80,3212]:[80]);
    if(busy.length===2)assert.deepEqual(report,{error:'EADDRINUSE'});
    else assert.equal(report.url,'http://'+local+(busy.length?':3212':''));
  }
});
