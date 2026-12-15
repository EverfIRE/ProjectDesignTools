import {useTestNickname} from './helpers/test-nickname.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {launchChromium,connectCDP} from '../server/render-cdp.js';
import {hostWpsApplication} from './helpers/wps-application-fixture.js';

const executable=process.env.WENSHU_TEST_BROWSER_PATH;
async function setup(t){
 const host=await hostWpsApplication();let browser,cdp;
 t.after(async()=>{cdp?.close();await browser?.dispose();await host.close();});
 const cookie=await host.nodeLogin('owner'),created=await host.request('/api/projects',{cookie,body:{name:'图表重新认证',accessMode:'wps',wpsMembers:[],documents:[{id:'recovery_graph',name:'恢复图表',mode:'graph',source:'',graph:{direction:'LR',nodes:[],edges:[],groups:[]}}]}});
 assert.equal(created.status,201);const projectId=created.data.project.id;
 browser=await launchChromium({executable});cdp=await connectCDP(browser.webSocketUrl);
 const {targetId}=await cdp.send('Target.createTarget',{url:'about:blank'}),{sessionId}=await cdp.send('Target.attachToTarget',{targetId,flatten:true});
 const send=(method,params={})=>cdp.send(method,params,sessionId);
 const evaluate=async expression=>{const result=await send('Runtime.evaluate',{expression:`(async()=>(${expression}))()`,awaitPromise:true,returnByValue:true,userGesture:true});if(result.exceptionDetails)throw Error(JSON.stringify(result.exceptionDetails));return result.result.value;};
 const until=async expression=>{for(let i=0;i<250;i++){if(await evaluate(expression))return;await new Promise(resolve=>setTimeout(resolve,30));}assert.fail(`condition not reached: ${expression}\n${await evaluate('document.body.textContent.slice(-2500)')}`);};
 await send('Page.enable');await send('Runtime.enable');await useTestNickname(send);
 await send('Page.addScriptToEvaluateOnNewDocument',{source:`window.holdFixtureOps=false;const NativeSocket=window.WebSocket;window.WebSocket=class extends NativeSocket{send(data){let message;try{message=JSON.parse(data);}catch{}if(window.holdFixtureOps&&message?.type==='op'){window.heldFixtureOperation=message;return;}return super.send(data);}};`});
 async function signIn(){
  await until('document.querySelector("[data-wps-login]")&&!document.querySelector("[data-wps-login]").disabled');await evaluate('document.querySelector("[data-wps-login]").click()');let popup;
  for(let i=0;i<150;i++){popup=(await cdp.send('Target.getTargets')).targetInfos.find(target=>target.url.startsWith(host.authorityUrl+'/authorize'));if(popup)break;await new Promise(resolve=>setTimeout(resolve,25));}
  assert.ok(popup,'real local OAuth popup opens');const attached=await cdp.send('Target.attachToTarget',{targetId:popup.targetId,flatten:true});
  for(let i=0;i<100;i++){const result=await cdp.send('Runtime.evaluate',{expression:'!!document.querySelector("[data-test-wps-approve]")',returnByValue:true},attached.sessionId);if(result.result.value)break;await new Promise(resolve=>setTimeout(resolve,20));}
  await cdp.send('Runtime.evaluate',{expression:'document.querySelector("[data-test-wps-approve]").click()',userGesture:true},attached.sessionId);await until('fetch("/api/auth/wps/status").then(r=>r.json()).then(s=>s.authenticated)');
 }
 async function rejoin(){
  await evaluate(`document.querySelector('#workspace-sidebar [data-action=workspace]').click()`);await until('document.querySelector("[data-manager-join]")');await evaluate('document.querySelector("[data-manager-join]").click()');await until('document.querySelector("[data-project-form] [name=projectId]")');
  await evaluate(`(()=>{const input=document.querySelector('[name=projectId]');input.value=${JSON.stringify(projectId)};input.dispatchEvent(new Event('change',{bubbles:true}));})()`);await until('document.querySelector("[name=password]").disabled');await signIn();
 }
 await send('Page.navigate',{url:`${host.url}/graph.html?project=${projectId}&doc=recovery_graph`});await until('document.querySelector("[name=projectId]")');await until('document.querySelector("[name=password]").disabled');await signIn();await until(`WenShu.state().projectId===${JSON.stringify(projectId)}&&WenShu.state().status==='synced'&&!document.querySelector('dialog[open]')`);
 return {evaluate,until,rejoin,async expire(){assert.equal(await evaluate('fetch("/api/auth/wps/logout",{method:"POST"}).then(r=>r.status)'),200);await until('WenShu.state().status==="expired"');}};
}

test('a clean expired graph session can reauthenticate through the real WPS popup and rejoin its project', {skip:!executable,timeout:90000},async t=>{
 const h=await setup(t);assert.equal(await h.evaluate('WenShu.state().pending'),0);await h.expire();await h.rejoin();
 await h.until(`WenShu.state().status==='synced'||!!document.querySelector('[data-project-error]')?.textContent`);
 assert.equal(await h.evaluate('WenShu.state().status'),'synced',await h.evaluate('document.querySelector("[data-project-error]")?.textContent'));assert.equal(await h.evaluate('WenShu.state().writable'),true);
});
test('rejoining an expired graph session retains and blocks a real unsubmitted source draft', {skip:!executable,timeout:90000},async t=>{
 const h=await setup(t);await h.evaluate(`WenShu.call('ui.source.set',{text:'flowchart LR; A[保留源码草稿]'}, {expectedRevision:WenShu.state().revision})`);await h.expire();await h.rejoin();await h.until('!!document.querySelector("[data-project-error]")?.textContent');
 assert.match(await h.evaluate('document.querySelector("[data-project-error]").textContent'),/源码草稿/);assert.equal(await h.evaluate('(await WenShu.call("ui.source.get")).draft.text'),'flowchart LR; A[保留源码草稿]');assert.equal(await h.evaluate('WenShu.state().status'),'expired');
});
test('rejoining an expired graph session retains pending transport operations instead of replacing their snapshot', {skip:!executable,timeout:90000},async t=>{
 const h=await setup(t);await h.evaluate(`(()=>{window.holdFixtureOps=true;window.pendingEdit=WenShu.call('operations.apply',{ops:[{kind:'doc:update',docId:'recovery_graph',patch:{name:'尚未同步的图表'}}]},{expectedRevision:WenShu.state().revision}).catch(()=>{});})()`);await h.until('WenShu.state().pending===1');await h.expire();await h.rejoin();await h.until('!!document.querySelector("[data-project-error]")?.textContent');
 assert.match(await h.evaluate('document.querySelector("[data-project-error]").textContent'),/同步/);assert.equal(await h.evaluate('WenShu.state().pending'),1);assert.equal(await h.evaluate('(await WenShu.call("graph.get")).name'),'尚未同步的图表');assert.equal(await h.evaluate('WenShu.state().status'),'expired');
});
