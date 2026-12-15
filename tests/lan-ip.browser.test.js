import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createApp} from '../server/app.js';
import {launchChromium,connectCDP} from '../server/render-cdp.js';
import {isLanIPv4,lanAddresses} from '../server/lan-domain.js';

const executable=process.env.WENSHU_TEST_BROWSER_PATH;
const ip=lanAddresses('0.0.0.0').find(o=>isLanIPv4(o.address))?.address;
test('a clean browser enters a shared project on an IP, syncs and shares that IP without certificate setup',
 {skip:!executable||!ip,timeout:55000}, async t=>{
  const dataDir=await mkdtemp(path.join(tmpdir(),'luojian-ip-browser-'));
  const app=await createApp({desktopNickname:()=>'服务器用户',host:ip,port:0,dataDir,automationTickMs:0,tls:{names:'sdc.project.docment'},
    publicUrl:'https://sdc.project.docment',httpAddress:ip,httpPort:0});
  t.after(async()=>{await app.close();await rm(dataDir,{recursive:true,force:true});});
  const url=app.lanHttp.url;
  const created=await (await fetch(url+'/api/projects',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({name:'局域网协作测试',nickname:'创建者',accessMode:'open'})})).json();
  const id=created.project.id;
  const child=await launchChromium({executable,selfHost:ip});
  t.after(()=>child.dispose());
  const cdp=await connectCDP(child.webSocketUrl,{timeoutMs:29000});
  t.after(()=>cdp.close());
  const {targetId}=await cdp.send('Target.createTarget',{url:'about:blank'});
  const {sessionId}=await cdp.send('Target.attachToTarget',{targetId,flatten:true});
  const send=(method,params={})=>cdp.send(method,params,sessionId);
  const evaluate=async expression=>{
    const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
    if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);
    return r.result.value;
  };
  const wait=condition=>evaluate(`new Promise((resolve,reject)=>{const start=Date.now();function poll(){if(${condition})return resolve(true);if(Date.now()-start>12000)return reject(Error(document.body.innerText.slice(-210)));setTimeout(poll,45)}poll()})`);
  await send('Page.enable');await send('Runtime.enable');
  await send('Page.navigate',{url:url+'/?project='+id});
  await wait(`window.WenShu?.state().projectId==='${id}'&&WenShu.state().status==='synced'`);
  assert.equal(await evaluate('isSecureContext'),false);
  assert.equal(await evaluate("!!document.querySelector('#first-nickname')"),false);
  assert.match(await evaluate("document.querySelector('[data-action=profile]').innerText.trim()"),/^访客-[0-9A-F]{8}$/);
  const share=await evaluate(`(async()=>{
    const {initializeWorkspace}=await import('/workspace-context.js');
    const {projectShareURL}=await import('/project-navigation.js');
    return projectShareURL({isShared:true,workspace:await initializeWorkspace(),project:{id:'${id}'}}).href;
  })()`);
  assert.equal(share,url+'/?project='+id+'&view=read#/home');
});
