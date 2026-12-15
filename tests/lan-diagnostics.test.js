import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,readdir,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {once} from 'node:events';
import {createApp} from '../server/app.js';
import {lanAddresses,isLanIPv4} from '../server/lan-domain.js';
import {loadServerTls} from '../server/local-tls.js';
import {createServer} from 'node:http';
const run=promisify(execFile);
const ip=lanAddresses('0.0.0.0').find(o=>isLanIPv4(o.address))?.address;
const domain='luojian-check.invalid';
const windows={skip:process.platform!=='win32'||!ip,timeout:105000};
async function sandbox(t){
  const dir=await mkdtemp(path.join(tmpdir(),'luojian diagnostics '));
  t.after(()=>rm(dir,{recursive:true,force:true,maxRetries:4}));
  const app=await createApp({dataDir:dir,host:ip,port:0,tls:{names:domain},automationTickMs:0});
  t.after(()=>app.close());
  return {app,dir};
}
async function diagnose(dir,app,port,extra=[],host=domain,ca=app.caPath){
  const out=await mkdtemp(path.join(dir,'reports '));
  const result=await run('powershell.exe',['-NoProfile','-NonInteractive','-File','scripts/diagnose-lan.ps1',
    '-Url','https://'+host+':'+port,'-Address',ip,'-ServicePort',String(app.port),
    '-CaFile',ca,'-ReportDirectory',out,...extra],{windowsHide:true,timeout:50000,encoding:'utf8'});
  const files=await readdir(out);
  assert.equal(files.length,1,result.stdout);
  const text=await readFile(path.join(out,files[0]),'utf8');
  assert.ok(!text.includes(dir));
  assert.doesNotMatch(text,/BEGIN CERTIFICATE|PRIVATE KEY|service\.json|Bearer |https?:\/\/[^ ]+@/i);
  return {file:files[0],text};
}
test('a refused client connection still checks the retained HTTPS service, DNS, proxy and trust',windows,async t=>{
  const {app,dir}=await sandbox(t);
  const inactive=net.createServer();
  inactive.listen(0,ip);await once(inactive,'listening');
  const port=inactive.address().port;
  await new Promise(done=>inactive.close(done));
  const {file,text}=await diagnose(dir,app,port);
  assert.match(file,/client.*\.txt$/);
  for(const code of ['TCP_REFUSED','SERVICE_PORT_OK','DNS_','PROXY_','ROOT_'])assert.ok(text.includes(code),code+' missing in '+text);
  assert.ok(text.includes(ip));
  assert.ok(text.includes(app.caFingerprint));
});
test('healthy server report distinguishes an untrusted CA from a network failure and checks the selected interface',windows,async t=>{
  const {app,dir}=await sandbox(t);
  const {file,text}=await diagnose(dir,app,app.port,['-Server']);
  assert.match(file,/server.*\.txt$/);
  assert.match(text,/IP_OK/);
  assert.match(text,/ROOT_UNTRUSTED/);
  assert.match(text,/LISTEN_OK/);
  assert.match(text,/FW_/);
  assert.doesNotMatch(text,/TCP_REFUSED|TCP_TIMEOUT/);
});
test('wrong certificate name and foreign root are distinguished from a blocked port',windows,async t=>{
  const {app,dir}=await sandbox(t);
  const other=await loadServerTls(path.join(dir,'different'),'127.0.0.1',{names:domain});
  const wrongName=await diagnose(dir,app,app.port,[],'wrong-name.invalid');
  const wrongSite=await diagnose(dir,app,app.port,[],domain,other.caPath);
  assert.match(wrongName.text,/TLS_NAME/);
  assert.match(wrongSite.text,/TLS_CA/);
  for(const r of [wrongName,wrongSite])assert.doesNotMatch(r.text,/IP_OK|TCP_TIMEOUT|TCP_REFUSED/);
});
test('portable diagnosis reads the installed service settings without allowing a management directory mismatch',windows,async t=>{
  const {app,dir}=await sandbox(t);
  const service=await mkdtemp(path.join(dir,'service '));
  const settings={DataDir:dir,Root:dir,Host:ip,Port:app.port,Lan:false};
  await writeFile(path.join(service,'service.json'),JSON.stringify(settings));
  await writeFile(path.join(dir,'lan.config.json'),JSON.stringify({domain,enabled:true}));
  const admin=await import('../scripts/server-admin.mjs');
  assert.equal(typeof admin.readDiagnosticStatus,'function');
  const report=await admin.readDiagnosticStatus(service);
  assert.equal(report.settings.domain,domain);
  assert.equal(report.settings.port,app.port);
  assert.ok(!report.logs?.length);
});
test('a non-TLS service on the configured address is reported separately from connection refusal',windows,async t=>{
  const {app,dir}=await sandbox(t);
  const other=createServer();
  other.listen(0,ip);await once(other,'listening');
  t.after(()=>new Promise(done=>other.close(done)));
  const report=await diagnose(dir,app,other.address().port);
  assert.match(report.text,/TLS_HANDSHAKE/);
  assert.match(report.text,/SERVICE_PORT_OK/);
  assert.doesNotMatch(report.text,/TCP_REFUSED|IP_OK/);
});
