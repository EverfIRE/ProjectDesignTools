import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import https from 'node:https';
import { createAdmin,manageLocalAccounts } from '../scripts/server-admin.mjs';
import { localAccountAction } from '../scripts/maintenance-accounts.mjs';
import { openRemoteAdmin, permittedPeer } from '../scripts/remote-admin.mjs';
import { loadServerTls } from '../server/local-tls.js';
import { launchChromium, connectCDP } from '../server/render-cdp.js';

async function fixture(t){
  const store=await mkdtemp(join(tmpdir(),'luojian-maintenance-'));
  const {options,publicCertificate}=await loadServerTls(store,'127.0.0.1',{});
  let at=Date.now();
  const service={state:'running'},actions=[],runtime={clients:0,queued:0,uploads:0};
  const {server,bootstrap}=await openRemoteAdmin({tls:options,store,host:'127.0.0.1',port:0,now:()=>at,
    updater:{info:async()=>({previous:null}), install:async (bytes,{force})=>{actions.push(force?'force:'+bytes.length:bytes.length);return '1.26.1';}},
    status:async()=>({state:service.state,runtime:service.state==='stopped'?null:{version:'1.26.0',startedAt:at-10000,at,...runtime,activity:{users:[],writes:[],recent:[],events:[],userCount:0,writeCount:0}},logs:['Started','secret=should-never-leak']}),
    control:async action=>{actions.push(action);if(action==='Start')service.state='running';}});
  t.after(async()=>{server.closeAllConnections();server.close();await rm(store,{recursive:true,force:true});});
  const url='https://127.0.0.1:'+server.address().port;
  const request=(path,data,token,origin=url)=>new Promise((ok,bad)=>{
    const upload=Buffer.isBuffer(data);
    const headers={Origin:origin,'Content-Type':upload?'application/octet-stream':'application/json'};
    if(token)headers.Authorization='Bearer '+token;
    const req=https.request(url+path,{ca:publicCertificate,agent:false,method:data?'POST':'GET',headers},res=>{
      let text='';res.on('data',chunk=>text+=chunk);
      res.on('end',()=>ok({code:res.statusCode,...JSON.parse(text)}));
    });
    req.on('error',bad);req.end(upload?data:data?JSON.stringify(data):undefined);
  });
  return {url,request,store,bootstrap,actions,runtime,service,publicCertificate,advance:ms=>{at+=ms;}};
}
test('remote console restricts access to the directly attached private IPv4 subnet',()=>{
  const interfaces={en0:[{address:'192.168.8.5',netmask:'255.255.255.0'}]};
  assert.equal(permittedPeer('192.168.8.5','192.168.8.23',interfaces),true);
  for(const peer of ['192.168.7.3','127.0.0.1','10.0.0.5','203.0.113.10'])assert.equal(permittedPeer('192.168.8.5',peer,interfaces),false);
  assert.equal(permittedPeer('127.0.0.1','192.168.8.23',interfaces),false);
});
test('local and HTTPS consoles share six-character accounts, delegation and immediate revocations', async t=>{
  const {request,bootstrap,store}=await fixture(t);
  const key='c'.repeat(64),calls=[];
  const server=await createAdmin({key,port:0,status:async()=>({state:'missing'}),localAccounts:(operation,input)=>
    manageLocalAccounts(operation,input,async frame=>{
      assert.equal(frame.action,'maintenance-accounts');
      calls.push(frame.operation);
      return localAccountAction(store,frame.operation,frame.input);
    })});
  t.after(()=>server.close());
  const base='http://127.0.0.1:'+server.address().port;
  const local=async(path,data,headers={})=>{
    const response=await fetch(base+path,{method:data?'POST':'GET',body:JSON.stringify(data),
      headers:{Origin:base,'Content-Type':'application/json',Authorization:'Bearer '+key,...headers}});
    return {status:response.status,...await response.json()};
  };
  const owner=(await request('/setup',{key:bootstrap})).token;
  const user={name:'主管甲',password:'aB3!甲乙',manageAccounts:true,createOnly:true};
  assert.equal((await local('/status')).localAccountManagement,true);
  assert.equal((await local('/account',user,{Authorization:''})).status,401);
  assert.equal((await local('/account',user,{Origin:''})).status,403);
  for(const password of ['12345',' 12345 ','甲乙丙丁😀']){
    assert.equal((await local('/account',{...user,password})).status,400);
    assert.equal((await request('/account',{...user,password},owner)).code,400);
  }
  assert.deepEqual(calls,[]);
  assert.equal((await local('/account',user)).status,200);
  assert.deepEqual((await local('/accounts/read',{})).managers,[user.name]);
  assert.equal((await request('/account',user,owner)).code,409);
  const delegate=(await request('/login',user)).token;
  assert.ok(delegate);
  const worker={name:'普通管理员',password:'123456'};
  assert.equal((await request('/account',worker,delegate)).code,200);
  const login=(await request('/login',worker)).token;
  assert.ok(login);
  assert.equal((await request('/accounts/read',{},login)).code,404);
  assert.equal((await request('/account',user,login)).code,403);
  assert.equal((await local('/account',{...worker,password:'abcdef',resetOnly:true})).status,200);
  assert.equal((await request('/status',null,login)).code,401);
  assert.equal((await request('/login',worker)).code,401);
  assert.equal((await request('/login',{...worker,password:'abcdef'})).code,200);
  assert.equal((await local('/remove',{name:user.name})).status,200);
  assert.equal((await request('/status',null,delegate)).code,401);
  const directory=await local('/accounts/read',{});
  assert.deepEqual(directory.accounts,[worker.name]);
  assert.doesNotMatch(JSON.stringify(directory),/password|salt|hash/);
  for(const file of ['maintenance.log','administrators.json']){
    const text=await readFile(join(store,file),'utf8');
    assert.ok(!text.includes(user.password));
  }
  await assert.rejects(manageLocalAccounts('read',{},async()=>({error:'admin'})),/管理员授权/);
});

test('HTTPS administrator provisioning, authorization, audit, expiry, throttling and revocation',async t=>{
  const {request,bootstrap:key,store,actions,advance}=await fixture(t);
  const user={name:'维护组',password:'test-only-password-4321'};
  assert.equal((await request('/status')).code,401);
  assert.equal((await request('/setup',{key},null,'https://other.invalid')).code,403);
  const owner=await request('/setup',{key});assert.equal(owner.owner,true);
  assert.equal((await request('/setup',{key})).code,403);
  assert.equal((await request('/account',user,owner.token)).code,200);
  const login=async()=>(await request('/login',user)).token;
  const token=await login();assert.ok(token);
  const status=await request('/status',null,token);
  assert.equal(status.version,'1.26.0');assert.deepEqual(status.logs,['Started','[凭据已隐藏]']);assert.equal(status.accounts,undefined);
  assert.equal((await request('/remove',user,token)).code,403);
  assert.equal((await request('/control',{action:'configure'},token)).code,400);
  assert.equal((await request('/control',{action:'Restart'},token)).code,200);
  assert.equal((await request('/update',Buffer.from('bytes'),token)).code,200);
  assert.deepEqual(actions,['Restart',5]);
  await request('/remove',{name:user.name},owner.token);
  assert.equal((await request('/status',null,token)).code,401);
  await request('/account',user,owner.token);
  const second=await login();
  advance(901000);
  assert.equal((await request('/status',null,second)).code,401);
  for(let i=0;i<6;i++)assert.equal((await request('/login',{...user,password:'wrong'})).code,401);
  assert.equal((await request('/login',user)).code,429);
  for(const name of ['administrators.json','maintenance.log']){
    const text=await readFile(join(store,name),'utf8');
    for(const value of [token,user.password,key,owner.token])assert.equal(text.includes(value),false);
  }
});

const executable=process.env.WENSHU_TEST_BROWSER_PATH;
test('remote console signs in without persisting the token and waits for idle before uploading once',{skip:!executable,timeout:30000},async t=>{
  const {url,bootstrap,actions,runtime,service,advance,store}=await fixture(t);
  const browser=await launchChromium({executable}),cdp=await connectCDP(browser.webSocketUrl);
  t.after(async()=>{cdp.close();await browser.dispose();});
  const {targetId}=await cdp.send('Target.createTarget',{url:'about:blank'});
  const {sessionId}=await cdp.send('Target.attachToTarget',{targetId,flatten:true});
  const send=(method,params={})=>cdp.send(method,params,sessionId);
  const read=async expression=>{
    const result=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
    if(result.exceptionDetails)throw Error(result.exceptionDetails.exception.description);
    return result.result.value;
  };
  const wait=async expression=>{
    for(let i=0;i<120;i++){if(await read(expression))return;await new Promise(r=>setTimeout(r,40));}
    assert.fail(expression+': '+await read('document.body.innerText'));
  };
  // Isolated browser only, with a newly created test CA.
  await send('Security.enable');await send('Security.setIgnoreCertificateErrors',{ignore:true});
  await send('Page.navigate',{url:url+'/#'+bootstrap});
  await wait('document.querySelector("#local")?.hidden===false && location.hash===""');
  const submit=id=>read("(()=>{const form=document.getElementById('"+id+"');form.elements.username.value='管理员';form.elements.password.value='temporary-test-password';form.requestSubmit()})()");
  await read("document.querySelector('[data-tab=administrators]').click();document.querySelector('#local details').open=true");
  await submit('add');
  await wait("document.querySelector('#accounts').textContent.includes('管理员')");
  await read("document.querySelector('#logout').click()");
  await wait("!document.querySelector('#login').hidden");
  await submit('login-form');
  await wait("!document.querySelector('#shell').hidden && document.querySelector('#local').hidden");
  assert.equal(await read('localStorage.length+sessionStorage.length'),0);
  assert.equal(await read("document.querySelector('#version').textContent"),'v1.26.0');
  await read("document.querySelector('[data-tab=maintenance]').click();window.confirm=()=>true");
  const choose=name=>read(['{const transfer=new DataTransfer();',
    'transfer.items.add(new File(["test"],'+JSON.stringify(name)+'));',
    'const picker=byId("update").elements.file;picker.files=transfer.files;',
    'picker.dispatchEvent(new Event("change",{bubbles:true}));}'].join(''));
  const submitUpdate="byId('update').querySelector('[type=submit]')";
  Object.assign(runtime,{clients:1,queued:2,uploads:3});
  await read("refresh()");
  await choose('test.zip');
  assert.equal(await read(submitUpdate+'.disabled'),true);
  await choose('test.lju');
  assert.equal(await read(submitUpdate+'.disabled'),false,'valid package can be confirmed while occupied');
  await read(submitUpdate+'.click()');
  await wait("!byId('cancel-update').hidden && byId('update-state').textContent.includes('在线连接 1')");
  assert.match(await read("byId('update-state').textContent"),/上传 3.*写入 2/);
  await read("byId('cancel-update').click()");
  Object.assign(runtime,{clients:0,queued:0,uploads:0});
  await read('refresh()');
  assert.deepEqual(actions,[]);
  runtime.queued=1;
  await read(submitUpdate+'.click()');
  await wait("byId('update-state').textContent.includes('写入 1') && !byId('cancel-update').hidden");
  assert.deepEqual(actions,[]);
  runtime.queued=0;
  await wait("byId('update').elements.file.files.length===0 && !busy");
  assert.deepEqual(actions,[4]);
  assert.equal(await read(submitUpdate+'.disabled'),true);
  runtime.clients=3;
  await read('refresh()');
  await choose('online.lju');
  const force="byId('update').elements.force";
  assert.equal(await read(force+'.checked'),false);
  await read(force+".click();window.confirm=message=>{window.promptText=message;return false}");
  assert.equal(await read(submitUpdate+'.textContent'),'校验并强制更新');
  await read(submitUpdate+'.click()');
  assert.match(await read('window.promptText'),/在线连接 3.*尚未同步/);
  assert.deepEqual(actions,[4]);
  runtime.uploads=1;
  await read('window.confirm=()=>true;'+submitUpdate+'.click()');
  await wait("!loading&&maintenance.pending?.force&&byId('update-state').textContent.includes('上传 1')");
  assert.equal(await read(force+'.disabled'),true);
  assert.deepEqual(actions,[4]);
  await read("byId('cancel-update').click()");
  assert.equal(await read(force+'.checked'),false);
  runtime.uploads=0;
  await read(force+'.click();'+submitUpdate+'.click()');
  await wait("!busy&&byId('update').elements.file.files.length===0");
  assert.deepEqual(actions,[4,'force:4']);
  assert.equal(await read(force+'.checked'),false);
  assert.match(await readFile(join(store,'maintenance.log'),'utf8'),/"action":"force-update","result":"ok"/);
  runtime.clients=0;
  service.state='stopped';
  await read('refresh()');
  assert.equal(await read(submitUpdate+'.textContent'),'启动服务');
  await read(submitUpdate+'.click()');
  await wait("byId('confirm').open");
  await read("byId('continue').click()");
  await wait("!busy && snapshot.state==='running'");
  assert.deepEqual(actions,[4,'force:4','Start']);
  runtime.uploads=null;
  await read('refresh()');
  await choose('test.lju');
  await read(submitUpdate+'.click()');
  await wait("!loading && !byId('cancel-update').hidden && byId('update-state').textContent.includes('未取得完整')");
  assert.deepEqual(actions,[4,'force:4','Start']);
  if(process.env.LUOJIAN_ADMIN_SCREENSHOTS)await writeFile(join(process.env.LUOJIAN_ADMIN_SCREENSHOTS,'remote.png'),Buffer.from((await send('Page.captureScreenshot')).data,'base64'));
  runtime.uploads=0;
  advance(901000);
  await read('refresh(false,true)');
  await wait("!byId('login').hidden && !maintenance.pending");
  assert.deepEqual(actions,[4,'force:4','Start']);
});

test('maintenance locks before buffering, rechecks login on completion and releases on expiry',async t=>{
  const {url,request,bootstrap:key,actions,publicCertificate,advance}=await fixture(t);
  const {token}=await request('/setup',{key});
  const req=https.request(url+'/update',{method:'POST',agent:false,ca:publicCertificate,
    headers:{Origin:url,'Content-Type':'application/octet-stream','Content-Length':2,Authorization:'Bearer '+token}});
  const done=new Promise((ok,bad)=>{
    req.on('response',res=>{res.resume();ok(res.statusCode);});
    req.on('error',bad);
  });
  req.write('a');
  let busy;
  for(let i=0;i<30&&!busy;i++)busy=(await request('/status',null,token)).busy;
  assert.equal(busy,'update');
  assert.equal((await request('/update',Buffer.from('other'),token)).code,409);
  advance(901000);
  req.end('b');
  assert.equal(await done,401);
  assert.deepEqual(actions,[]);
});
test('maintenance never initializes a missing certificate store',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'luojian-readonly-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  await assert.rejects(loadServerTls(dir,'0.0.0.0',{existingOnly:true}),/证书/);
  await assert.rejects(readFile(join(dir,'.tls','local-ca.pem')),{code:'ENOENT'});
  const original=await loadServerTls(dir,'0.0.0.0',{});
  const reuse=await loadServerTls(dir,'0.0.0.0',{existingOnly:true});
  assert.equal(original.caFingerprint,reuse.caFingerprint);
});

test('only an explicitly delegated account may maintain other ordinary administrators',async t=>{
  const {request,bootstrap:key}=await fixture(t);
  const {token:owner}=await request('/setup',{key});
  const manager={name:'委托管理员',password:'temporary-delegated-test',manageAccounts:true};
  const ordinary={name:'维护人员',password:'temporary-operator-test'};
  assert.equal((await request('/account',manager,owner)).code,200);
  const {token}=await request('/login',manager);
  assert.deepEqual((await request('/status',null,token)).managers,[manager.name]);
  assert.equal((await request('/account',ordinary,token)).code,200);
  const {token:operator}=await request('/login',ordinary);
  assert.equal((await request('/account',ordinary,operator)).code,403);
  assert.equal((await request('/remove',manager,token)).code,403);
  assert.equal((await request('/account',{...ordinary,manageAccounts:true},token)).code,403);
  assert.equal((await request('/remove',ordinary,token)).code,200);
  assert.equal((await request('/status',null,operator)).code,401);
  assert.equal((await request('/remove',manager,owner)).code,200);
  assert.equal((await request('/status',null,token)).code,401);
});

test('HTTPS console rejects anonymous, cross-origin and expired access to shared routes',async t=>{
  const {request,bootstrap:key,advance}=await fixture(t);
  const {token}=await request('/setup',{key});
  for(const path of ['/status','/lan','/mcp-grants','/wps-projects','/wps-projects/TEST']){
    assert.equal((await request(path)).code,401);
    assert.equal((await request(path,null,token,'https://other.invalid')).code,403);
  }
  for(const path of ['/wps/read','/wps/check-directory','/wps','/wps-projects/TEST','/mcp-grants/revoke','/lan-kit','/control','/rollback']){
    assert.equal((await request(path,{})).code,401);
    assert.equal((await request(path,{},token,'https://other.invalid')).code,403);
  }
  assert.equal((await request('/identity',null,token)).code,404);
  assert.equal((await request('/api/local-runtime',null,token)).code,404);
  advance(901000);
  assert.equal((await request('/wps/read',{},token)).code,401);
  assert.equal((await request('/wps-projects',null,token)).code,401);
});
