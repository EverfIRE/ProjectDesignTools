import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { X509Certificate } from 'node:crypto';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { createApp } from '../server/app.js';
import { loadServerTls } from '../server/local-tls.js';
import { checkPublicCA, checkServer, configureMcp } from '../scripts/lan-client.mjs';
import { installMcp } from '../scripts/install-mcp.mjs';
import tls from 'node:tls';
import {get} from 'node:https';
import {pairing,downloadServerCA} from '../third-party/luojian-mcp/dist/server-ca.mjs';
import {buildGenericMcpKit} from '../scripts/export-lan-client.mjs';
import {openPortableZip} from '../public/core/portable-archive.js';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {knownCertificate} from '../third-party/luojian-mcp/dist/server-ca.mjs';

test('generic MCP package has no certificate, target or private key and enforces independent pins',async()=>{
  const kit=await buildGenericMcpKit();
  const {entries,read}=await openPortableZip(new Blob([kit]));
  const {version}=JSON.parse(await readFile('third-party/luojian-mcp/package.json','utf8'));
  const manifest=await read('Luojian-LAN-Client/third-party/luojian-mcp/.codex-plugin/plugin.json');
  assert.equal(JSON.parse(await manifest.text()).version,version);
  const notes=await read('Luojian-LAN-Client/连接说明.txt');
  assert.ok((await notes.text()).startsWith('络简 MCP '+version+' 通用接入包'));
  for(const item of ['local-ca.crt','lan-mcp-url.txt','lan-client-url.txt'])
    assert.ok(!entries.has('Luojian-LAN-Client/'+item),item);
  assert.ok(entries.has('Luojian-LAN-Client/third-party/luojian-mcp/dist/server-ca.mjs'));
  const pin='ab'.repeat(32);
  assert.deepEqual(pairing('https://192.168.3.5/#sha256='+pin),{origin:'https://192.168.3.5',fingerprint:pin});
  assert.throws(()=>pairing('https://127.0.0.1/#sha256='+pin,'cc'.repeat(32)),/SHA-256/);
  assert.throws(()=>downloadServerCA('https://127.0.0.1'),/SHA-256/);
  for(const invalid of ['http://127.0.0.1','https://user:pw@localhost','https://localhost/abc','https://localhost/?token=x','https://localhost/#invalid'])
    assert.throws(()=>pairing(invalid,pin));
});

test('MCP bootstrap serves a public CA only over HTTPS, without reading arbitrary files', async t=>{
  const app=await createApp({dataDir:await createFixture(t),tls:{},host:'127.0.0.1',port:0,automationTickMs:0});
  t.after(()=>app.close());
  const ca=await readFile(app.caPath);
  await writeFile(app.caPath,'replaced after startup');
  const {status,body,headers}=await new Promise((resolve,reject)=>{
    get('https://127.0.0.1:'+app.port+'/api/v1/mcp/ca.crt',{ca,agent:false},res=>{
      let content='';
      res.on('data',data=>content+=data);
      res.on('end',()=>resolve({status:res.statusCode,body:content,headers:res.headers}));
    }).on('error',reject);
  });
  assert.equal(status,200);
  assert.equal(body.trim(),new X509Certificate(ca).toString().trim());
  assert.match(headers['cache-control'],/no-store/);
  const plain=await createApp({dataDir:await createFixture(t),host:'127.0.0.1',port:0,automationTickMs:0});
  t.after(()=>plain.close());
  assert.equal((await fetch('http://127.0.0.1:'+plain.port+'/api/v1/mcp/ca.crt')).status,404);
});

test('installer accepts only the server URL, pins the server CA and never needs a local certificate file',async t=>{
  const root=await createFixture(t);
  const app=await createApp({dataDir:await createFixture(t),tls:{},host:'127.0.0.1',port:0,automationTickMs:0});
  t.after(()=>app.close());
  const origin='https://127.0.0.1:'+app.port;
  const client=path.join(root,'.config','luojian-mcp');
  const install=()=>promisify(execFile)(process.execPath,['scripts/lan-client.mjs','--url',origin,'--mcp','--client','stdio'],
    {env:{...process.env,USERPROFILE:root,HOME:root},windowsHide:true,timeout:15000});
  await install();await install();
  const file=knownCertificate(origin,client);
  assert.equal(new X509Certificate(await readFile(file)).fingerprint256,new X509Certificate(await readFile(app.caPath)).fingerprint256);
  const profile=path.join(client,'paired-127.0.0.1-'+app.port+'-'+app.caFingerprint.slice(0,12)+'.json');
  assert.deepEqual(JSON.parse(await readFile(profile)),{url:origin,caFingerprint:app.caFingerprint});
  const other=await loadServerTls(await createFixture(t),'127.0.0.1',{});
  await writeFile(file,await readFile(other.caPath));
  await assert.rejects(install(),/SHA-256/);
  assert.deepEqual(await readFile(file),await readFile(other.caPath));
});

async function createFixture(t) {
  const folder = await mkdtemp(path.join(tmpdir(),'luojian-client-test-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  return folder;
}

test('LAN enrollment rejects incorrect fingerprints, foreign signers and private keys', async t => {
  const dataDir = await createFixture(t);
  const app = await createApp({dataDir,tls:{},host:'127.0.0.1',port:0,automationTickMs:0});
  t.after(()=>app.close());
  const bytes = await readFile(app.caPath);
  assert.throws(()=>checkPublicCA(bytes,'00'.repeat(32)),/SHA-256/);
  assert.throws(()=>checkPublicCA(Buffer.concat([bytes,Buffer.from('-----BEGIN PRIVATE KEY-----')])),/公开/);
  const {ca,fingerprint}=checkPublicCA(bytes,app.caFingerprint);
  assert.equal(fingerprint,app.caFingerprint);
  const url = 'https://127.0.0.1:'+app.port;
  const verified = await checkServer(url,ca);
  assert.equal((await downloadServerCA(url,app.caFingerprint)).fingerprint256,ca.fingerprint256);
  await assert.rejects(downloadServerCA(url,'00'.repeat(32)),/SHA-256/);
  assert.equal(new X509Certificate(verified.leaf).verify(ca.publicKey),true);
  const other = await loadServerTls(await createFixture(t),'127.0.0.1',{});
  await assert.rejects(checkServer(url,new X509Certificate(await readFile(other.caPath))),/certificate/i);
});

test('LAN client saves only the public CA and endpoint, retaining prior MCP credentials', {
  skip: typeof tls.setDefaultCACertificates !== 'function'
}, async t => {
  const root = await createFixture(t);
  const server = await loadServerTls(await createFixture(t),'127.0.0.1',{names:'luojian.Project.home'});
  const ca = new X509Certificate(await readFile(server.caPath));
  const url='https://luojian.project.home:3210';
  const first=await configureMcp(url,ca,root);
  assert.equal(first.existing,false);
  const profile=JSON.parse(await readFile(first.config,'utf8'));
  assert.deepEqual(Object.keys(profile),['url','caFile']);
  assert.equal(profile.url,url);
  assert.equal(new X509Certificate(await readFile(profile.caFile)).fingerprint256,ca.fingerprint256);
  const before='{"url":"https://other.example","projectId":"p","password":"local-fixture"}';
  await writeFile(first.config,before);
  const second=await configureMcp(url,ca,root);
  assert.equal(second.existing,true);
  assert.notEqual(second.config,first.config);
  assert.equal(await readFile(first.config,'utf8'),before);
  assert.deepEqual(JSON.parse(await readFile(second.config,'utf8')),profile);
  await writeFile(profile.caFile,'substituted');
  await assert.rejects(configureMcp(url,ca,root),/未覆盖/);
});

test('combined setup installs offline files once, preserves other Codex registrations and supports stdio',async t=>{
  const root=await createFixture(t);
  const profile={config:path.join(root,'connection.json')};
  let record, additions=0;
  const run=args=>{
    if(args[1]==='get')return record ? {status:0,stdout:JSON.stringify(record)} : {status:1,stderr:"No MCP server named 'luojian' found."};
    assert.deepEqual(args.slice(0,4),['mcp','add','luojian','--env']);
    additions++;
    record={transport:{command:args.at(-2),args:[args.at(-1)],env:{LUOJIAN_CONFIG:args[4].slice('LUOJIAN_CONFIG='.length)}}};
    return {status:0};
  };
  const first=await installMcp(profile,{root,run});
  assert.equal(first.registered,true);
  assert.equal(record.transport.env.LUOJIAN_CONFIG,profile.config);
  assert.deepEqual(await installMcp(profile,{root,run}),first);
  assert.equal(additions,1);
  record.transport.args=['unrelated'];
  await assert.rejects(installMcp(profile,{root,run}),/保留原配置/);
  assert.equal(additions,1);
  const other=await installMcp(profile,{root,client:'stdio',run:()=>assert.fail()});
  assert.equal(other.registered,false);
  assert.equal(JSON.parse(await readFile(other.descriptor,'utf8')).mcpServers.luojian.args[0],first.entry);
  await writeFile(first.entry,'existing-content');
  await assert.rejects(installMcp(profile,{root,run}),/未覆盖/);
});
