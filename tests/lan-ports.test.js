import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import {once} from 'node:events';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import {withLanDomain} from '../server/lan-domain.js';
import {listenOn,redirectToLan,startLanAliases} from '../server/lan-listeners.js';
import {connectionPlan} from '../scripts/lan-access.mjs';
import {createApp} from '../server/app.js';

const domain='sdc.project.docment',url='https://'+domain,origin=url+':3210',host='127.0.0.1';
async function temporary(t){
  const dir=await mkdtemp(path.join(tmpdir(),'luojian-ports-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  return dir;
}

test('existing LAN configuration enables standard ports without replacing the configured port',async t=>{
  const file=path.join(await temporary(t),'lan.config.json');
  const args={port:3210,service:true,tls:{}};
  await writeFile(file,JSON.stringify({enabled:true,domain}));
  const config=await withLanDomain(args,{},file);
  assert.equal(config.port,3210);
  assert.equal(config.standardPorts,true);
  assert.equal(config.publicUrl,origin);
  assert.equal((await withLanDomain({...args,publicUrl:origin},{},file)).standardPorts,false);
  await writeFile(file,JSON.stringify({enabled:true,domain,standardPorts:false}));
  assert.equal((await withLanDomain(args,{},file)).standardPorts,false);
  assert.equal((await withLanDomain({...args,lan:false},{},file)).lan, false);
  await writeFile(file,JSON.stringify({domain,standardPorts:'true'}));
  await assert.rejects(withLanDomain(args,{},file),/配置/);
});

test('only a working HTTPS listener becomes the shared URL, even if HTTP fails',async()=>{
  const settings={enabled:true,domain,host:'0.0.0.0',port:3210};
  const network={LAN:[{address:'192.168.4.10',family:'IPv4'}]};
  for(const [port,conflict,expected,calls] of [[3210,443,origin,[443]],[3210,80,url,[443,80]],[443,0,url,[80]]]){
    const attempts=[];
    const {report,publicUrl}=await startLanAliases({server:{address:()=>({port})},host,origin,tlsOptions:{},attach:()=>{},
      bind:async(_,ip,p)=>{assert.equal(ip,host);attempts.push(p);if(p===conflict)throw Object.assign(Error(),{code:'EADDRINUSE'});}});
    assert.deepEqual(attempts,calls);
    assert.equal(publicUrl,expected);
    assert.equal(report.https,conflict!==443);
    assert.equal(report.redirect,conflict===0);
    const plan=connectionPlan({state:'running',settings:{...settings,port},runtime:{publicUrl,lanPorts:report}},network);
    assert.equal(plan.url,expected);
    assert.equal(plan.options[0].url,expected.replace(domain,'192.168.4.10'));
    assert.equal(!!plan.warning,!!conflict);
  }
});

test('HTTP redirect uses only the configured authority and never accepts a write',async t=>{
  const redirect=http.createServer(redirectToLan(url));
  await listenOn(redirect,host,0);
  t.after(()=>new Promise(done=>redirect.close(done)));
  for(const [method,name,resource,code] of [
    ['GET',domain,'/path?hello=1',307],['HEAD',domain+':80','/',307],
    ['POST',domain,'/upload',400],['GET',domain,'//wrong.test',400],
    ['GET','other.test','/',400],['GET',domain,'/\\wrong.test',400]
  ]){
    const req=http.request({host,port:redirect.address().port,method,headers:{host:name},path:resource,agent:false});
    req.end();
    const [res]=await once(req,'response');res.resume();
    assert.equal(res.statusCode,code);
    assert.equal(res.headers.location,code===307?url+resource:undefined);
  }
});

// Explicit opt-in keeps the default suite off the machine's standard ports.
test('real TLS and WebSockets share one workspace on the primary and standard ports',
  {skip:process.env.LUOJIAN_TEST_443!=='1',timeout:30000},async t=>{
    const dataDir=await temporary(t);
    const app=await createApp({host,port:0,dataDir,standardPorts:true,publicUrl:origin,tls:{names:domain},automationTickMs:0});
    t.after(()=>app.close());
    assert.equal(app.publicUrl,url);
    assert.equal(app.lanPorts.https,true);
    const options={ca:await readFile(app.caPath),agent:false,family:4,lookup:(_,opts,cb)=>cb(null,host,4)};
    const request=async (base,resource='/api/v1/workspace')=>{
      const req=https.get(base+resource,{...options,headers:{'X-Luojian-Local-Monitor':'1'}});
      const [res]=await once(req,'response');
      let data='';for await(const chunk of res)data+=chunk;
      assert.equal(res.statusCode,200);
      return JSON.parse(data);
    };
    const legacy=url+':'+app.port;
    const current=await request(url);
    assert.equal(current.publicUrl,url);
    assert.ok(current.workspaceId);
    assert.equal((await request(legacy)).workspaceId,current.workspaceId);
    const runtime=await request('https://127.0.0.1:'+app.port,'/api/local-runtime');
    assert.equal(runtime.publicUrl,url);
    assert.equal(runtime.lanPorts.https,true);
    for(const base of [url,legacy]){
      const ws=new WebSocket(base.replace('https:','wss:')+'/ws',{...options,origin:base});
      await once(ws,'open');ws.close();await once(ws,'close');
    }
  });

test('HTTP stops redirecting a duplicate local alias while DuckDNS verification is pending',async t=>{
  const name='workspace-test.duckdns.org',destination='https://'+name;
  let verified='',reserved=true;
  const verifiedOrigin=()=>verified,isReserved=host=>reserved&&host===name;
  const {servers}=await startLanAliases({server:{address:()=>({port:443})},host,origin:destination,
    verifiedOrigin,isReserved,bind:(server,address)=>listenOn(server,address,0)});
  const alias=servers[0];
  const both=http.createServer(redirectToLan(destination,verifiedOrigin,403,isReserved));
  const other=http.createServer(redirectToLan(url,verifiedOrigin,403,isReserved));
  t.after(()=>Promise.all([alias,both,other].map(server=>new Promise(done=>server.close(done)))));
  await listenOn(both,host,0);
  await listenOn(other,host,0);
  async function check(server,authority=name){
    const req=http.get({host,port:server.address().port,headers:{host:authority},agent:false});
    const [res]=await once(req,'response');
    res.resume();
    return [res.statusCode,res.headers.location];
  }
  assert.deepEqual(await check(alias),[400,undefined]);
  assert.deepEqual(await check(both),[403,undefined]);
  assert.deepEqual(await check(other,domain),[307,url+'/']);
  verified=destination;
  for(const redirect of [alias,both])assert.deepEqual(await check(redirect),[307,destination+'/']);
  verified='';
  assert.deepEqual(await check(alias),[400,undefined]);
  reserved=false;
  assert.deepEqual(await check(alias),[307,destination+'/']);
});

test('an existing port 80 follows the verified DuckDNS name without requiring a local CA alias',()=>{
  const destination='https://workspace-test.duckdns.org';
  let current='';
  const redirect=redirectToLan(null,()=>current,403);
  function check(host,method='GET'){
    let result;
    redirect({headers:{host},method,url:'/path?p=1'},{writeHead:(code,headers)=>{result=[code,headers.Location];},end(){}});
    return result;
  }
  const name=new URL(destination).hostname;
  assert.deepEqual(check(name),[403,undefined]);
  current=destination;
  assert.deepEqual(check(name),[307,destination+'/path?p=1']);
  assert.deepEqual(check(name.toUpperCase()+':80','HEAD'),[307,destination+'/path?p=1']);
  assert.deepEqual(check(name,'POST'),[400,undefined]);
  assert.deepEqual(check('other.'+name),[403,undefined]);
  current='';
  assert.deepEqual(check(name),[403,undefined]);
});
