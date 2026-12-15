import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { createApp } from '../server/app.js';
import { launchChromium, connectCDP } from '../server/render-cdp.js';
import { computerName } from '../public/computer-name.js';

const executable=process.env.WENSHU_TEST_BROWSER_PATH;
async function fixture(t,desktopNickname){
  const dataDir=await mkdtemp(path.join(tmpdir(),'luojian-name-'));
  const app=await createApp({dataDir,desktopNickname});
  t.after(async()=>{await app.close();await rm(dataDir,{recursive:true,force:true});});
  const base='http://127.0.0.1:'+app.port;
  const {project}=await (await fetch(base+'/api/projects',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({name:'测试工程',nickname:'创建人',accessMode:'open'})})).json();
  const browser=await launchChromium({executable}), cdp=await connectCDP(browser.webSocketUrl);
  t.after(async()=>{cdp.close();await browser.dispose();});
  const open=async path=>{
    const {targetId}=await cdp.send('Target.createTarget',{url:'about:blank'});
    const {sessionId}=await cdp.send('Target.attachToTarget',{targetId,flatten:true});
    const send=(method,params={})=>cdp.send(method,params,sessionId);
    await send('Page.enable');
    const read=async expression=>{
      const r=await send('Runtime.evaluate',{expression,userGesture:true,awaitPromise:true,returnByValue:true});
      if(r.exceptionDetails)throw Error(r.exceptionDetails.exception.description);
      return r.result.value;
    };
    await send('Page.navigate',{url:base+path});
    const wait=async condition=>{
      for(let n=0;n<150;n++){
        if(await read(condition))return;
        await new Promise(resolve=>setTimeout(resolve,50));
      }
      assert.fail('timeout '+condition+' '+(await read('document.body?.innerText.slice(-180)')));
    };
    return {read,wait};
  };
  return {open,project};
}
const actor=name=>"document.querySelector('[data-action=profile]')?.innerText.trim()==='"+name+"'";
test('desktop login populates actual project authors and manual signatures take precedence',{skip:!executable},async t=>{
  const {open,project}=await fixture(t,()=>computerName('qzhang','张晴'));
  const {read,wait}=await open('/?project='+project.id);
  await wait(actor('张晴')+" && window.WenShu?.state().projectId==='"+project.id+"'");
  assert.equal(await read("!!document.querySelector('#first-nickname')"),false);
  await read("WenShu.call('page.create',{title:'签名测试',id:'author_test'},{expectedRevision:0})");
  await wait("WenShu.state().revision>=1");
  assert.equal(await read("(async()=> (await WenShu.call('project.get')).pages.find(p=>p.id==='author_test').updatedBy)()"),'张晴');
  await read("document.querySelector('[data-action=profile]').click()");
  await wait("!!document.querySelector('#profile-form')");
  await read("{const f=document.querySelector('#profile-form');f.elements.nickname.value='小晴';f.requestSubmit()}");
  await wait(actor('小晴'));
  const graph=await open('/graph.html?project='+project.id);
  await graph.wait(actor('小晴'));
  assert.equal(await read("(async()=> (await WenShu.call('project.get')).pages.find(p=>p.id==='author_test').updatedBy)()"),'张晴');
});
test('paired browser launcher uses the client name, clears its fragment and resumes the invitation',{skip:!executable},async t=>{
  const {open,project}=await fixture(t);
  const hint=nonce=>'#luojian-login='+nonce+'.'+Buffer.from('li').toString('base64')+'.'+Buffer.from('李夏').toString('base64');
  const {read,wait}=await open('/?project='+project.id+hint('0'.repeat(32)));
  await wait("!!document.querySelector('#first-nickname .computer-profile:not([hidden])')");
  assert.equal(await read("location.hash"),'');
  assert.equal(await read("document.querySelector('#first-nickname input').value"),'');
  const nonce=await read(`(()=>{
    const click=HTMLAnchorElement.prototype.click;
    try {HTMLAnchorElement.prototype.click=()=>{}; document.querySelector('.computer-profile').click();}
    finally {HTMLAnchorElement.prototype.click=click;}
    return localStorage.getItem(Object.keys(localStorage).find(k=>k.endsWith(':linkweave:launcher')));
  })()`);
  assert.match(nonce,/^[a-f0-9]{32}$/);
  const second=await open('/'+hint(nonce));
  await second.wait(actor('李夏'));
  await wait(actor('李夏')+" && window.WenShu?.state().projectId==='"+project.id+"'");
  assert.equal(await second.read("location.href.includes('luojian-login')"),false);
});
