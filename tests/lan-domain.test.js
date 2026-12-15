import assert from 'node:assert/strict';
import { readFile, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { get } from 'node:https';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createApp } from '../server/app.js';
import { withLanDomain, checkLanDomain } from '../server/lan-domain.js';
import { loadServerTls } from '../server/local-tls.js';

const base = { host:'0.0.0.0', port:3210, tls:{names:'old.example.test'} };
async function directory(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'luojian-lan-test-'));
  t.after(() => rm(dir, {recursive:true, force:true}));
  return dir;
}

test('LAN defaults, administrator file, environment precedence and opt-out', async t => {
  const file = path.join(await directory(t), 'lan.config.json');
  assert.equal(await withLanDomain(base, {}, file), base);
  const defaults = await withLanDomain({...base, lan:true}, {}, file);
  assert.equal(defaults.domain, 'luojian.Project.home');
  assert.equal(defaults.publicUrl, 'https://luojian.project.home:3210');
  assert.equal(defaults.tls.names, 'old.example.test,luojian.Project.home');
  await writeFile(file, '\uFEFF{"domain":"design.lab.home","enabled":true}');
  assert.equal((await withLanDomain({...base,port:0}, {}, file)).publicUrl, undefined);
  assert.equal((await withLanDomain({...base,port:443}, {}, file)).publicUrl, 'https://design.lab.home');
  assert.equal((await withLanDomain(base, {WENSHU_LAN_DOMAIN:'wiki.test'}, file)).publicUrl, 'https://wiki.test:3210');
  assert.equal((await withLanDomain({...base,lan:false}, {}, file)).publicUrl, undefined);
  await writeFile(file, '{"enabled":false}');
  assert.equal(await withLanDomain(base, {}, file), base);
});

test('rejects ambiguous domains and conflicting protocols before opening project storage', async t => {
  const file = path.join(await directory(t), 'lan.config.json');
  for (const domain of ['a/b.test','admin@site.test','http://wrong.test','abc.home:445','192.168.1.12','*.test','-b.local','test..org','a.test#wrong']) {
    await assert.rejects(withLanDomain(base, {WENSHU_LAN_DOMAIN:domain}, file), /域名/);
  }
  await assert.rejects(withLanDomain({...base,lan:true,tls:undefined}, {}, file), /HTTPS/);
  await assert.rejects(withLanDomain({...base,lan:true,publicUrl:'https://example.test'}, {}, file), /冲突/);
  await writeFile(file, '{"url":"foo"}');
  await assert.rejects(withLanDomain(base, {}, file), /配置错误/);
});

test('LAN diagnostics identify missing or conflicting addresses without claiming network-wide success', async () => {
  const interfaces = () => ({ Ethernet:[{family:'IPv4',address:'192.168.10.5',internal:false}] });
  const config = {...base, domain:'design.lab.home'};
  for (const [addresses, expected] of [[[],false], [['192.168.10.5'],true], [['192.168.10.6'],false],
    [['192.168.10.5','192.168.10.6'],false]]) {
    const result = await checkLanDomain(config, {interfaces,resolve:async()=>addresses.map(address=>({address}))});
    assert.equal(result.matches,expected);
    assert.match(result.messages.join(' '), /192\.168\.10\.5/);
  }
  const unavailable = await checkLanDomain(config,{interfaces,resolve:async()=>{throw Error('unknown');}});
  assert.equal(unavailable.matches,false);
  const stalled = await checkLanDomain(config,{interfaces,resolve:()=>new Promise(()=>{}),timeoutMs:10});
  assert.equal(stalled.matches,false);
});

test('enabling a LAN domain reuses the CA and keeps old IP and localhost addresses valid', async t => {
  const dataDir = await directory(t);
  const initial = await loadServerTls(dataDir,'127.0.0.1',{});
  const ca = await readFile(initial.caPath);
  const options = await withLanDomain({...base,lan:true}, {}, path.join(dataDir,'missing'));
  const app = await createApp({...options,standardPorts:false,host:'127.0.0.1',port:0,dataDir,automationTickMs:0});
  t.after(()=>app.close());
  assert.equal(app.caFingerprint,initial.caFingerprint);
  function workspace(hostname) {
    return new Promise((resolve,reject) => {
      const req = get({hostname,port:app.port,ca,path:'/api/v1/workspace',
        lookup:(_,opts,done)=>done(null,opts.all?[{address:'127.0.0.1',family:4}]:'127.0.0.1',4)}, res=>{
        let data=''; res.on('data',chunk=>data+=chunk); res.on('end',()=>resolve(JSON.parse(data)));
      });
      req.on('error',reject);
    });
  }
  const current = await workspace('luojian.Project.home');
  assert.equal(current.publicUrl, options.publicUrl);
  for (const address of ['localhost','127.0.0.1','old.example.test']) {
    assert.equal((await workspace(address)).workspaceId,current.workspaceId);
  }
  await assert.rejects(workspace('unrelated.home'), {code:'ERR_TLS_CERT_ALTNAME_INVALID'});
});
