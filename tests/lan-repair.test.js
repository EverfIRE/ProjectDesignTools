import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {promisify} from 'node:util';
import path from 'node:path';
import {createApp} from '../server/app.js';
import {isLanIPv4,lanAddresses} from '../server/lan-domain.js';
import {connectionPlan,diagnoseLan,deploymentKit} from '../scripts/lan-access.mjs';
import {buildClientKit} from '../scripts/export-lan-client.mjs';
import {checkPublicCA,checkServer} from '../scripts/lan-client.mjs';
import {createAdmin} from '../scripts/server-admin.mjs';
import {loadServerTls} from '../server/local-tls.js';
import {openPortableZip} from '../public/core/portable-archive.js';

const run=promisify(execFile);
const domain='sdc.project.docment';
const interfaces={Ethernet:[{address:'192.168.4.10',family:'IPv4',internal:false}],Wifi:[{address:'10.2.0.7',family:'IPv4',internal:false}]};
const base={state:'running',settings:{port:3210,host:'0.0.0.0',domain,enabled:true},runtime:{publicUrl:'https://'+domain+':3210'}};
test('LAN setup lists only listening private adapters and rejects stale or local-only service settings',async()=>{
  const plan=connectionPlan(base,interfaces);
  assert.equal(plan.url,base.runtime.publicUrl);
  assert.deepEqual(plan.options.map(i=>i.url),['https://192.168.4.10:3210','https://10.2.0.7:3210']);
  for(const address of ['127.0.0.1','172.32.1.3','0.0.0.0','10.333.0.1','169.254.2.1','example.com'])assert.equal(isLanIPv4(address),false);
  for(const fields of [{host:'127.0.0.1'},{enabled:false},{domain:'different.internal'},{port:443}]){
    assert.throws(()=>connectionPlan({...base,settings:{...base.settings,...fields}},interfaces));
  }
  await assert.rejects(deploymentKit(base,'8.8.8.8',plan.url),/网卡|内网 IPv4/);
});
test('enrollment connects directly with the original TLS name, not an unverified IP',async t=>{
  const folder=await mkdtemp(path.join(tmpdir(),'luojian-lan-check-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  const app=await createApp({dataDir:folder,host:'127.0.0.1',tls:{names:domain},port:0,automationTickMs:0});
  t.after(()=>app.close());
  const {ca}=checkPublicCA(await readFile(app.caPath));
  const url='https://'+domain+':'+app.port;
  assert.ok((await checkServer(url,ca,'127.0.0.1')).version);
  await assert.rejects(checkServer(url.replace(domain,'other.docment'),ca,'127.0.0.1'),{code:'ERR_TLS_CERT_ALTNAME_INVALID'});
  const status={...base,settings:{...base.settings,dataDir:folder}};
  const missing=await diagnoseLan(status,{interfaces:()=>interfaces,resolve:async()=>{throw Error('no DNS');}});
  assert.equal(missing.matches,false);assert.deepEqual(missing.addresses,[]);
  assert.equal(missing.fingerprint,app.caFingerprint);
  const localOnly=await diagnoseLan(status,{interfaces:()=>interfaces,
    resolve:async()=>[{address:'192.168.4.10'}],resolveDns:async()=>[]});
  assert.equal(localOnly.matches,true);
  assert.deepEqual(localOnly.dnsAddresses,[]);
  assert.equal(localOnly.options[0].dnsMatches,false);
  const wrongNic=await diagnoseLan(status,{interfaces:()=>interfaces,
    resolve:async()=>[{address:'192.168.4.10'}],resolveDns:async()=>['10.2.0.7']});
  assert.deepEqual(wrongNic.options.map(o=>o.dnsMatches),[false,true]);
  const timedOut=await diagnoseLan(status,{interfaces:()=>interfaces,resolve:async()=>[],
    resolveDns:async()=>new Promise(()=>{}),timeoutMs:5});
  assert.equal(timedOut.dnsAddresses,null);
});
const local=lanAddresses('0.0.0.0').find(o=>isLanIPv4(o.address))?.address;
test('authenticated management exports the running LAN kit ahead of DNS and Windows can verify it without Node or system changes',
 {skip:!local,timeout:70000},async t=>{
  const dir=await mkdtemp(path.join(tmpdir(),'luojian kit test-'));
  t.after(()=>rm(dir,{recursive:true,force:true,maxRetries:3}));
  const app=await createApp({host:local,port:0,dataDir:dir,tls:{names:domain},automationTickMs:0});
  t.after(()=>app.close());
  const url='https://'+domain+':'+app.port;
  const status={state:'running',settings:{...base.settings,port:app.port,host:local,dataDir:dir},runtime:{publicUrl:url}};
  const key='e'.repeat(64);
  const admin=await createAdmin({port:0,key,status:async()=>status,diagnose:s=>diagnoseLan(s,{resolve:async()=>[]})});
  t.after(()=>admin.close());
  const origin='http://127.0.0.1:'+admin.address().port;
  const headers={Authorization:'Bearer '+key,'Content-Type':'application/json',Origin:origin};
  assert.equal((await fetch(origin+'/lan')).status,401);
  const info=await (await fetch(origin+'/lan',{headers})).json();
  assert.equal(info.matches,false);assert.equal(info.url,url);
  const noDomain={...status,settings:{...status.settings,enabled:false},runtime:{mcpCaFingerprint:app.caFingerprint,publicUrl:null}};
  const direct=await diagnoseLan(noDomain,{resolveDns:()=>assert.fail('MCP over IP must not require DNS')});
  assert.equal(direct.domain,null);
  const ipKit=await deploymentKit(noDomain,local,null);
  const archive=await openPortableZip(new Blob([ipKit.bytes]));
  for (const file of ['open-luojian.cmd','open-luojian.sh']) {
    const launcher=await (await archive.read('Luojian-LAN-Client/'+file)).text();
    assert.ok(launcher.includes('https://'+local+':'+app.port+'/'));
    assert.doesNotMatch(launcher,/sha256=|local-ca.pem|luojian-login=/);
  }
  const link=await archive.read('Luojian-LAN-Client/lan-mcp-url.txt');
  assert.equal((await link.text()).trim(),'https://'+local+':'+app.port+'/#sha256='+app.caFingerprint);
  assert.equal(archive.entries.has('Luojian-LAN-Client/local-ca.crt'),false);
  const kit=async(fields={})=>fetch(origin+'/lan-kit',{method:'POST',headers,body:JSON.stringify({address:local,url,fingerprint:info.fingerprint,...fields})});
  assert.equal((await kit({address:'127.0.0.1'})).status,400);
  assert.equal((await kit({url:'https://other.domain'})).status,400);
  assert.equal((await kit({fingerprint:'a'.repeat(64)})).status,400);
  const result=await kit();
  assert.equal(result.status,200);
  const bytes=Buffer.from(await result.arrayBuffer());
  assert.ok(bytes.includes(Buffer.from('setup-browser.cmd')));
  const domainArchive=await openPortableZip(new Blob([bytes]));
  for (const file of ['open-luojian.cmd','open-luojian.sh']) {
    const launcher=await (await domainArchive.read('Luojian-LAN-Client/'+file)).text();
    assert.ok(launcher.includes(url+'/'));
  }
  assert.ok(bytes.includes(Buffer.from('diagnose-lan.cmd')));
  assert.ok(bytes.includes(Buffer.from('scripts/diagnose-lan.ps1')));
  assert.ok(bytes.includes(Buffer.from('luojian-mcp/dist/server.cjs')));
  assert.ok(!bytes.includes(await readFile(path.join(dir,'.tls','local-ca.pem'))));
  assert.ok(!bytes.includes(Buffer.from('-----BEGIN PRIVATE KEY-----')));
  await assert.rejects(buildClientKit({url:url.replace(domain,'wrong.domain'),address:local,directory:dir}),{code:'ERR_TLS_CERT_ALTNAME_INVALID'});
  if(process.platform!=='win32')return;
  const zip=path.join(dir,'kit.zip'),dest=path.join(dir,'check');
  await writeFile(zip,bytes);
  const options={env:{...process.env,LJ_ZIP:zip,LJ_DEST:dest},windowsHide:true,encoding:'utf8',timeout:40000};
  await run('powershell.exe',['-NoProfile','-NonInteractive','-Command','Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::ExtractToDirectory($env:LJ_ZIP,$env:LJ_DEST)'],options);
  const folder=path.join(dest,'Luojian-LAN-Client');
  assert.equal((await readFile(path.join(folder,'lan-client-address.txt'),'utf8')).trim(),local);
  assert.equal((await readFile(path.join(folder,'lan-client-url.txt'),'utf8')).trim(),url);
  const paired='https://'+local+':'+app.port;
  assert.equal((await readFile(path.join(folder,'lan-mcp-url.txt'),'utf8')).trim(),paired+'/#sha256='+app.caFingerprint);
  const home=path.join(dir,'mcp-test-user');
  const install=()=>run(process.execPath,['scripts/lan-client.mjs','--mcp','--client','stdio'],{
    ...options,cwd:folder,env:{...options.env,USERPROFILE:home,HOME:home}
  });
  const profileDir=path.join(home,'.config','luojian-mcp');
  const profile=path.join(profileDir,'paired-'+local+'-'+app.port+'-'+app.caFingerprint.slice(0,12)+'.json');
  await install();
  assert.deepEqual(JSON.parse(await readFile(profile)),{url:paired,caFingerprint:app.caFingerprint});
  await assert.rejects(readFile(path.join(profileDir,'certs',app.caFingerprint+'.crt')),{code:'ENOENT'});
  const meta=JSON.parse(await readFile(path.join(folder,'lan-network.json'),'utf8'));
  assert.equal(meta.servicePort,app.port);
  assert.ok(Number.isInteger(meta.prefixLength));
  const check=async()=>run('powershell.exe',['-NoProfile','-NonInteractive','-File',path.join(folder,'scripts','connect-browser.ps1'),'-CheckOnly'],options);
  const {stdout}=await check();
  assert.ok(stdout.includes(app.caFingerprint));
  assert.match(stdout,/已通过指定 IP/);
  await writeFile(path.join(folder,'lan-client-url.txt'),url.replace(domain,'unrelated.invalid'));
  await assert.rejects(check());
  await writeFile(path.join(folder,'lan-client-url.txt'),url);
  const wrong=await loadServerTls(path.join(dir,'other-site'),'127.0.0.1',{names:domain});
  await writeFile(path.join(folder,'local-ca.crt'),await readFile(wrong.caPath));
  await install(); // MCP ignores the browser helper's CA file, even on reinstall.
  await assert.rejects(check());
});
