import test from 'node:test';import assert from 'node:assert/strict';import {launchChromium,connectCDP} from '../server/render-cdp.js';import {hostWpsFrontend} from './helpers/wps-frontend-fixture.js';
const executable=process.env.WENSHU_TEST_BROWSER_PATH;
async function setup(t,options){const host=await hostWpsFrontend(options);let browser,cdp;t.after(async()=>{cdp?.close();await browser?.dispose();await host.close();});browser=await launchChromium({executable});cdp=await connectCDP(browser.webSocketUrl);const {targetId}=await cdp.send('Target.createTarget',{url:'about:blank'}),{sessionId}=await cdp.send('Target.attachToTarget',{targetId,flatten:true});const send=(method,params={})=>cdp.send(method,params,sessionId);const evaluate=async expression=>{const result=await send('Runtime.evaluate',{expression:`(async()=>(${expression}))()`,awaitPromise:true,returnByValue:true,userGesture:true});if(result.exceptionDetails)throw Error(JSON.stringify(result.exceptionDetails));return result.result.value;};const until=async expression=>{for(let i=0;i<120;i++){if(await evaluate(expression))return;await new Promise(resolve=>setTimeout(resolve,25));}assert.fail('condition not reached: '+expression);};await send('Page.enable');await send('Runtime.enable');await send('Page.navigate',{url:host.url});await until('window.ready');
 const popup=async()=>{for(let i=0;i<120;i++){const {targetInfos}=await cdp.send('Target.getTargets');const found=targetInfos.find(target=>target.url.startsWith(host.url+'api/auth/wps/start'));if(found){const attached=await cdp.send('Target.attachToTarget',{targetId:found.targetId,flatten:true});return {evaluate:async expression=>{const result=await cdp.send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true,userGesture:true},attached.sessionId);if(result.exceptionDetails)throw Error(JSON.stringify(result.exceptionDetails));return result.result.value;}};}await new Promise(resolve=>setTimeout(resolve,25));}assert.fail('WPS popup did not open');};return {evaluate,until,popup};}
const chooseWps=h=>h.evaluate(`(()=>{const select=document.querySelector('[name=accessMode]');select.value='wps';select.dispatchEvent(new Event('change',{bubbles:true}));})()`);

test('WPS creation has no member fields or local credentials and refuses an unconfigured login', {skip:!executable,timeout:60000},async t=>{
 const h=await setup(t,{available:false});
 await chooseWps(h);
 assert.equal(await h.evaluate('document.querySelector("[name=nickname]").disabled'),true);
 assert.equal(await h.evaluate('document.querySelector("[name=nickname]").closest("label").hidden'),true);
 assert.equal(await h.evaluate('document.querySelector("[name=password]").disabled'),true);
 assert.equal(await h.evaluate('document.querySelector("[name=readerPassword]").disabled'),true);
 assert.equal(await h.evaluate('document.querySelectorAll("[name=wpsMembers], [data-access-wps] textarea").length'),0);
 assert.match(await h.evaluate('document.querySelector("[data-access-description]").textContent'),/服务端管理/);
 await h.until('document.querySelector("[data-wps-status]").textContent.includes("配置")');
 await h.evaluate('document.querySelector("form").requestSubmit()');
 await h.until('document.querySelector("[data-project-error]").textContent.length>0');
 assert.equal(await h.evaluate('accepted.length'),0);
});

test('verified popup login preserves the project name and creates a WPS project with only its owner', {skip:!executable,timeout:60000},async t=>{
 const h=await setup(t);
 await chooseWps(h);
 await h.until('document.querySelector("[data-wps-status]")?.textContent.includes("尚未登录")');
 assert.equal(await h.evaluate('document.querySelectorAll("[name=wpsMembers], [data-access-wps] textarea").length'),0);
 await h.evaluate('document.querySelector("form").requestSubmit()');
 const popup=await h.popup();
 assert.equal(await h.evaluate('document.querySelector("[name=name]").value'),'未保存项目名');
 await h.evaluate(`window.postMessage({type:'wenshu-wps-auth-complete',ok:true},location.origin)`);
 assert.equal(await h.evaluate('accepted.length'),0);
 await popup.evaluate(`document.querySelector('#fixture-authorize').click()`);
 await h.until('accepted.length===1');
 assert.deepEqual(await h.evaluate('accepted[0]'),{name:'未保存项目名',accessMode:'wps',discoverable:false});
});

test('WPS joining hides self-selected identity fields and submits no requested role or password', {skip:!executable,timeout:60000},async t=>{const h=await setup(t);await h.evaluate(`showForm('join')`);await h.until('document.querySelector("[name=password]").disabled');assert.equal(await h.evaluate('document.querySelector("[name=nickname]").disabled'),true);assert.equal(await h.evaluate('document.querySelector("[name=role]").disabled'),true);await h.evaluate(`document.querySelector('[data-wps-login]').click()`);const popup=await h.popup();await popup.evaluate(`document.querySelector('#fixture-authorize').click()`);await h.until('accepted.length===1');assert.deepEqual(await h.evaluate('accepted[0]'),{projectId:'PTEST'});});

test('a login started for an obsolete form cannot submit a replacement form or erase its fields', {skip:!executable,timeout:60000},async t=>{const h=await setup(t);await chooseWps(h);await h.until('document.querySelector("[data-wps-status]")?.textContent.includes("尚未登录")');await h.evaluate(`document.querySelector('form').requestSubmit()`);await h.popup();await h.evaluate(`(()=>{showForm('create');document.querySelector('[name=name]').value='后来打开的表单';session.workspace.workspaceId='workspace_two';})()`);await h.evaluate('new Promise(resolve=>setTimeout(resolve,350))');assert.equal(await h.evaluate('accepted.length'),0);assert.equal(await h.evaluate('document.querySelector("[name=name]").value'),'后来打开的表单');});

test('a detached authorization popup can be checked manually without auto-submitting the original form', {skip:!executable,timeout:60000},async t=>{
 const h=await setup(t);
 await chooseWps(h);
 await h.until('document.querySelector("[data-wps-status]")?.textContent.includes("尚未登录")');
 await h.evaluate('document.querySelector("[data-wps-login]").click()');
 const popup=await h.popup();
 await popup.evaluate('window.opener=null;document.querySelector("#fixture-authorize").click()');
 await h.until('fetch("/api/auth/wps/status").then(r=>r.json()).then(s=>s.authenticated)');
 await popup.evaluate('window.close()');
 await h.until('!document.querySelector("[data-wps-recheck]").disabled');
 await h.evaluate('document.querySelector("[data-wps-recheck]").click()');
 await h.until('document.querySelector("[data-wps-status]").textContent.includes("测试 WPS 账号")');
 assert.equal(await h.evaluate('accepted.length'),0);
 assert.equal(await h.evaluate('document.querySelector("[name=name]").value'),'未保存项目名');
 await h.evaluate('document.querySelector("form").requestSubmit()');
 await h.until('accepted.length===1');
});
