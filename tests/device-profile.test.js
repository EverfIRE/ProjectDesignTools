import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createApp} from '../server/app.js';
import {createDeviceProfiles} from '../server/device-profile.js';
import {deviceLaunchers} from '../scripts/device-launcher.mjs';
import {takeLoginFragment} from '../public/computer-name.js';

const run = promisify(execFile);
const encoded = value=>Buffer.from(value).toString('base64');
async function server(t,options={}) {
  const dataDir=await mkdtemp(path.join(tmpdir(),'luojian-device-'));
  const app=await createApp({dataDir,port:0,host:'127.0.0.1',...options});
  t.after(async()=>{await app.close();await rm(dataDir,{recursive:true,force:true});});
  return {app,dataDir,origin:(options.tls?'https':'http')+'://127.0.0.1:'+app.port};
}

test('launcher handoff only accepts a native offer and a same-origin single-use claim',async t=>{
  const {origin}=await server(t);
  const request=(action,body,headers={})=>fetch(origin+'/api/device-profile/'+action,{method:'POST',
    headers:{'Content-Type':'application/json','X-Luojian-Device':action==='claim'?'claim':'1',...headers},body:JSON.stringify(body)});
  const offer=(name,headers)=>request('offer',{name:encoded(name)},headers);
  for (const invalid of ['SYSTEM','NETWORK SERVICE','DWM-23','\n','user\u202e']) assert.equal((await offer(invalid)).status,400);
  for (const headers of [{Origin:origin},{'Sec-Fetch-Site':'same-origin'},{Via:'proxy'},{'X-Forwarded-For':'192.168.0.1'}])
    assert.equal((await offer('张晓',headers)).status,403);
  const offered=await offer(' 张晓 ');
  assert.equal(offered.headers.get('cache-control'),'no-store');
  assert.equal(offered.headers.get('set-cookie'),null);
  const data=await offered.json();
  assert.deepEqual(Object.keys(data),['ticket']);
  assert.match(data.ticket,/^[a-f0-9]{48}$/);
  assert.equal((await request('claim',data)).status,403);
  assert.equal((await request('claim',data,{Origin:'https://unrelated.example'})).status,403);
  const results=await Promise.all([1,2].map(()=>request('claim',data,{Origin:origin})));
  assert.deepEqual(results.map(r=>r.status).sort(),[200,404]);
  const success=results.find(r=>r.ok);
  assert.equal(success.headers.get('cache-control'),'no-store');
  assert.equal(success.headers.get('set-cookie'),null);
  assert.deepEqual(await success.json(),{nickname:'张晓'});
  assert.doesNotMatch(await (await fetch(origin+'/api/workspace')).text(),/张晓/);
});

test('a ticket cannot travel to another address, virtual host, protocol or beyond one minute',async()=>{
  let time=10;
  const route=createDeviceProfiles({json:(_,status,body)=>({status,body}),rate:()=>{},now:()=>time,bodyJSON:r=>r.body});
  const request={method:'POST',socket:{remoteAddress:'10.10.1.2',encrypted:true},headers:{host:'abc.example','x-luojian-device':'1'},body:{name:encoded('彭安')}};
  const {body}=await route(request,{},'offer');
  const claim=({remoteAddress=request.socket.remoteAddress,host=request.headers.host,encrypted=true}={})=>
    route({method:'POST',socket:{remoteAddress,encrypted},headers:{host,origin:(encrypted?'https://':'http://')+host,'x-luojian-device':'claim'},body,resume(){}},{},'claim');
  assert.equal((await claim({remoteAddress:'10.10.1.3'})).status,404);
  assert.equal((await claim({host:'alt.example'})).status,404);
  assert.equal((await claim({encrypted:false})).status,404);
  time+=60000;
  assert.equal((await claim()).status,404);
});

test('deployment kit launchers use a fixed HTTPS origin and never put a name in the launch URL',async t=>{
  for(const url of ['https://a/','http://abc','https://xyz#user','https://evil%NAME%','https://host";echo CMD'])
    assert.throws(()=>deviceLaunchers(url));
  const {windows}=deviceLaunchers('https://test.example');
  assert.match(windows,/USERNAME/);
  assert.match(windows,/FullName/);
  assert.match(windows,/-MaximumRedirection 0/);
  assert.doesNotMatch(windows,/SkipCertificateCheck|CertificateValidationCallback|luojian-login/);
  if(process.platform==='win32')return;
  const {app,dataDir,origin}=await server(t,{tls:{}});
  const {unix}=deviceLaunchers(origin);
  // Simulate account records and intercept only desktop opening. Real curl,
  // local TLS, the generated script and the browser's claim all run normally.
  const script=path.join(dataDir,'launch.sh');
  const stubs=[
    'id() { case "$1" in -u) echo 121 ;; -un) echo device.user ;; -F) echo "$TEST_NAME" ;; esac; }',
    'getent() { echo "device.user:x:121:1:$TEST_NAME:/tmp:/bin/sh"; }',
    'uname() { echo "$TEST_OS"; }'
  ];
  await writeFile(script,unix.replace('PATH=/usr/bin:/bin',['PATH=/usr/bin:/bin',...stubs].join('\n'))
    .replace('exec "$opener" "$url"','printf "%s" "$url"'));
  for(const [os,full,expected] of [['Darwin','李冬','李冬'],['Linux','Wang 王涛','Wang 王涛'],['Linux','Alice Wu','device.user']]){
    const {stdout}=await run('/bin/sh',[script],{env:{CURL_CA_BUNDLE:app.caPath,TEST_NAME:full,TEST_OS:os,HOME:dataDir},timeout:10000});
    const location=new URL(stdout);
    assert.equal(location.origin,origin);
    assert.match(location.hash,/^#luojian-device=[a-f0-9]{48}$/);
    let clean;
    const {ticket}=takeLoginFragment({location,history:{replaceState:(_s,_t,url)=>{clean=url;}}});
    assert.equal(clean,'/');
    const result=await run('/usr/bin/curl',['-q','-fsS','--cacert',app.caPath,'--noproxy','*','-H','Origin: '+origin,
      '-H','X-Luojian-Device: claim','-H','Content-Type: application/json','--data',JSON.stringify({ticket}),origin+'/api/device-profile/claim']);
    assert.deepEqual(JSON.parse(result.stdout),{nickname:expected});
  }
});
