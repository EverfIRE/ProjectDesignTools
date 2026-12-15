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
  return {open,project,base};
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
  await wait("window.WenShu?.state().status==='synced'");
  assert.equal(await read("location.hash.includes('luojian-login')"),false);
  await read("document.querySelector('[data-action=profile]').click()");
  await wait("!!document.querySelector('#profile-form .computer-profile:not([hidden])')");
  assert.match(await read("document.querySelector('#profile-form input').value"),/^访客-[0-9A-F]{8}$/);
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

test('client launcher skips nickname entry, persists to later invitations and leaves manual profiles intact',{skip:!executable},async t=>{
  const {open,project,base}=await fixture(t);
  const invite='/?project='+project.id;
  const launch=async name=>{
    const response=await fetch(base+'/api/device-profile/offer',{method:'POST',headers:{'Content-Type':'application/json','X-Luojian-Device':'1'},
      body:JSON.stringify({name:Buffer.from(name).toString('base64')})});
    assert.equal(response.status,200);
    return '#luojian-device='+(await response.json()).ticket;
  };
  const entry=await open('/'+await launch('陈小雪'));
  await entry.wait(actor('陈小雪'));
  assert.equal(await entry.read("location.href.includes('luojian-device')"),false);
  const browser=await open(invite);
  await browser.wait(actor('陈小雪')+" && window.WenShu?.state().status==='synced'");
  await browser.read("document.querySelector('[data-action=profile]').click()");
  await browser.wait("!!document.querySelector('#profile-form')");
  await browser.read("{const f=document.querySelector('#profile-form');f.elements.nickname.value='小雪';f.requestSubmit()}");
  await browser.wait(actor('小雪'));
  const next=await open(invite+await launch('另一账号'));
  await next.wait(actor('小雪')+" && window.WenShu?.state().status==='synced'");
  assert.equal(await next.read("!!document.querySelector('#first-nickname')||location.href.includes('luojian-device')"),false);
});

test('starting the kit after opening an invitation updates the guest in place and on reload',{skip:!executable},async t=>{
  const {open,project,base}=await fixture(t);
  const {read,wait}=await open('/?project='+project.id);
  await wait("window.WenShu?.state().status==='synced'");
  const room="JSON.parse(sessionStorage[Object.keys(sessionStorage).find(k=>k.endsWith(':linkweave:session'))])";
  const guest=await read(room);
  assert.match(guest.nickname,/^访客-/);
  const {ticket}=await (await fetch(base+'/api/device-profile/offer',{method:'POST',headers:{'Content-Type':'application/json','X-Luojian-Device':'1'},
    body:JSON.stringify({name:Buffer.from('林默').toString('base64')})})).json();
  const entry=await open('/#luojian-device='+ticket);
  await entry.wait(actor('林默'));
  await wait(actor('林默'));
  assert.equal((await read(room)).clientId,guest.clientId);
  assert.notEqual((await read(room)).resumeTicket,guest.resumeTicket);
  await read("window.oldPage=true;location.reload()");
  await wait("!window.oldPage && window.WenShu?.state().status==='synced' && "+actor('林默'));
  assert.equal((await read(room)).clientId,guest.clientId);
});
