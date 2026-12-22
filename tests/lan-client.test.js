import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { X509Certificate } from 'node:crypto';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { createApp } from '../server/app.js';
import { loadServerTls } from '../server/local-tls.js';
import { checkPublicCA, checkServer } from '../scripts/lan-https.mjs';
import {get} from 'node:https';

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
  assert.equal(new X509Certificate(verified.leaf).verify(ca.publicKey),true);
  const other = await loadServerTls(await createFixture(t),'127.0.0.1',{});
  await assert.rejects(checkServer(url,new X509Certificate(await readFile(other.caPath))),/certificate/i);
});
