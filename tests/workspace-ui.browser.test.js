import {useTestNickname} from './helpers/test-nickname.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp } from '../server/app.js';
import { launchChromium, connectCDP } from '../server/render-cdp.js';

const executable=process.env.WENSHU_TEST_BROWSER_PATH;
async function loadPage(cdp,sessionId,send,url){
 let stop,timer;
 const loaded=new Promise((resolve,reject)=>{
  stop=cdp.on('Page.loadEventFired',(_,id)=>{if(id===sessionId)resolve();});
  timer=setTimeout(()=>reject(new Error(`Workspace navigation did not load: ${url}`)),10000);
 });
 // A prior document may still expose WenShu while the new navigation commits.
 // Wait for the actual document load before checking that document's bridge.
 try{await Promise.all([send('Page.navigate',{url}),loaded]);}finally{stop();clearTimeout(timer);}
}
test('central workbook import, verified server copy and resource reading links use the real workspace entry points', {skip:!executable,timeout:60000}, async t=>{
 const root=await mkdtemp(path.join(tmpdir(),'wenshu-workspace-transfer-ui-'));
 const app=await createApp({dataDir:root}),origin=`http://127.0.0.1:${app.port}`;
 let child,cdp;
 t.after(async()=>{cdp?.close();await child?.dispose();await app.close();await rm(root,{recursive:true,force:true});});
 child=await launchChromium({executable,noSandbox:process.env.WENSHU_RENDER_NO_SANDBOX==='1'});
 cdp=await connectCDP(child.webSocketUrl,{timeoutMs:20000});
 const {targetId}=await cdp.send('Target.createTarget',{url:'about:blank'}),{sessionId}=await cdp.send('Target.attachToTarget',{targetId,flatten:true});
 const send=(method,params)=>cdp.send(method,params,sessionId);
 await send('Runtime.enable');await send('Page.enable');await useTestNickname(send);
 const evaluate=async expression=>{
  const result=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
  if(result.exceptionDetails)throw new Error(result.exceptionDetails.exception?.description||JSON.stringify(result.exceptionDetails));
  return result.result.value;
 };
 const wait=expression=>evaluate(`new Promise((resolve,reject)=>{const start=Date.now();function poll(){if(${expression})resolve(true);else if(Date.now()-start>12000)reject(new Error("Workspace UI timed out: "+JSON.stringify({location:location.href,state:window.WenShu?.state(),error:document.querySelector('[data-project-error],#spreadsheet-import-error')?.textContent})));else setTimeout(poll,25);}poll();})`);
 await loadPage(cdp,sessionId,send,origin+'/');
 await wait("window.WenShu?.state().projectId&&WenShu.state().ready&&!WenShu.state().projectOperationBusy&&WenShu.state().status==='synced'");
 const initialFolder=await evaluate("(async()=>{const folder=await (await navigator.storage.getDirectory()).getDirectoryHandle('workbook',{create:true});return (await WenShu.call('ui.projects.create',{storage:'local',folder,name:'工作簿原件',nickname:'测试'})).projectId;})()");
 await loadPage(cdp,sessionId,send,origin+'/?local='+initialFolder+'&action=import');
 await wait('window.WenShu?.state().projectId&&document.querySelector("#wiki-modal").open');
 const localId=await evaluate('window.WenShu.state().projectId');
 const selectWorkbook=()=>evaluate(`(()=>{const input=document.querySelector('#import-file'),transfer=new DataTransfer();transfer.items.add(new File(['Item,Price\\nAlpha,19\\n'],'预算.csv',{type:'text/csv'}));input.files=transfer.files;input.dispatchEvent(new Event('change'));})()`);
 await selectWorkbook();
 await wait('document.querySelector("#spreadsheet-import-target")');
 assert.equal(await evaluate('document.querySelector("#spreadsheet-import-target").value'),'new');
 await evaluate('document.querySelector("#spreadsheet-import-confirm").click()');
 await wait('document.querySelector("#typed-spreadsheet-editor iframe")');
 const dedicated=await evaluate('WenShu.call("project.get").then(p=>p.pages.find(page=>page.title==="预算"))');
 assert.equal(dedicated.kind,'spreadsheet');assert.deepEqual(dedicated.blocks,[]);
 await wait('WenShuSpreadsheets.list().some(editor=>!editor.busy&&!editor.dirty)');
 await evaluate('document.querySelector("[data-action=workspace]").click()');
 await wait('document.querySelector("[data-manager-copy]")');
 await evaluate('document.querySelector("[data-manager-copy]").click()');
 await evaluate(`(()=>{const f=document.querySelector('[data-project-form]');f.elements.name.value='服务器副本';f.elements.accessMode.value='open';f.elements.accessMode.dispatchEvent(new Event('change'));f.requestSubmit();})()`);
 await wait('window.WenShu.state().status==="synced"&&!document.querySelector("#wiki-modal").open');
 const shared=await evaluate('WenShu.call("project.get")');
 assert.notEqual(shared.id,localId);
 assert.deepEqual(shared.pages.find(page=>page.id===dedicated.id),dedicated);
 await wait('document.querySelector("#typed-spreadsheet-editor .ws-advanced[aria-busy=false]")||WenShu.state().route==="home"');
 await selectWorkbook();
 await wait('document.querySelector("#spreadsheet-import-target")');
 await evaluate('document.querySelector("#spreadsheet-import-target").value="resource";document.querySelector("#spreadsheet-import-confirm").click()');
 await wait('document.querySelector("[data-resource-page]")');
 const hash=await evaluate('location.hash');
 await evaluate('document.querySelector("[data-action=share]").click()');
 const link=new URL(await evaluate('document.querySelector("[aria-label=项目阅读链接]").value'));
 assert.equal(link.hash,hash);assert.equal(link.searchParams.get('project'),shared.id);assert.equal(link.searchParams.get('view'),'read');
 await loadPage(cdp,sessionId,send,link.href);
 await wait('document.querySelector("[data-resource-page]")');
 assert.equal(await evaluate('location.hash'),hash);
 await loadPage(cdp,sessionId,send,`${origin}/?local=${localId}#/page/${dedicated.id}`);
 await wait('document.querySelector("#typed-spreadsheet-editor iframe")');
 assert.equal(await evaluate('WenShu.state().projectId'),localId);
});

test('same origin isolates server directories and demos while retaining each explicitly bound local folder once', {skip:!executable,timeout:60000}, async t=>{
 const root=await mkdtemp(path.join(tmpdir(),'wenshu-workspace-ui-'));
 let app,child,cdp;
 t.after(async()=>{cdp?.close();await child?.dispose();await app?.close();await rm(root,{recursive:true,force:true});});
 app=await createApp({dataDir:path.join(root,'a')});const port=app.port,origin=`http://127.0.0.1:${port}`;
 const create=async name=>fetch(`${origin}/api/projects`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,password:'secret-password',nickname:'测试'})}).then(r=>r.json());
 const a=await create('A 目录的项目');
 child=await launchChromium({executable,noSandbox:process.env.WENSHU_RENDER_NO_SANDBOX==='1'});
 cdp=await connectCDP(child.webSocketUrl,{timeoutMs:20000});
 const {targetId}=await cdp.send('Target.createTarget',{url:'about:blank'}),{sessionId}=await cdp.send('Target.attachToTarget',{targetId,flatten:true});
 const send=(method,params)=>cdp.send(method,params,sessionId);
 await send('Runtime.enable');await send('Page.enable');await useTestNickname(send);
 const evaluate=async expression=>{const result=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(result.exceptionDetails)throw new Error(JSON.stringify(result.exceptionDetails));return result.result.value;};
 const wait=expression=>evaluate(`new Promise((resolve,reject)=>{const start=Date.now();function poll(){if(${expression})resolve(true);else if(Date.now()-start>10000)reject(new Error('Workspace UI timed out'));else setTimeout(poll,30);}poll();})`);
 // Initial publication of a project ID precedes ProjectManager's durable write.
 const navigate=async route=>{await loadPage(cdp,sessionId,send,origin+route);await wait('window.WenShu?.state().projectId&&!window.WenShu.state().projectOperationBusy');};
 const call=(action,args={},options={})=>evaluate(`window.WenShu.call(${JSON.stringify(action)},${JSON.stringify(args)},${JSON.stringify(options)})`);
 await navigate('/');
 const initialA=await evaluate('window.WenShu.state()');
 assert.equal(initialA.localKind,'demo');assert.match(initialA.projectId,/^demo_[a-f0-9]{32}$/);
 // Local folder bindings follow the browser origin. Server projects, sessions
 // and personal demos remain isolated by server data directory.
 await evaluate("(async()=>{const folder=await (await navigator.storage.getDirectory()).getDirectoryHandle('local-A',{create:true});await WenShu.call('ui.projects.create',{storage:'local',folder,name:'A 目录的本地工程',nickname:'测试'});})()");
 await wait(`window.WenShu.state().localKind==='local'&&window.WenShu.state().projectId!==${JSON.stringify(initialA.projectId)}&&!document.querySelector('#wiki-modal').open`);
 const localA=await evaluate('window.WenShu.state()');
 await call('page.create',{title:'只属于 A 的本地资料',id:'a_local_page'},{expectedRevision:(await evaluate('window.WenShu.state()')).revision});
 // Simulate the exact origin-global data left by versions <= 1.5. It must not become a current-directory project.
 await evaluate(`localStorage.setItem('linkweave:recent',JSON.stringify([{id:'OLD_FOREIGN',name:'旧目录残留项目'}]));localStorage.setItem('linkweave:local:v1',JSON.stringify({id:'local',name:'旧空项目',revision:0,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),pages:[],documents:[{id:'old',name:'空图',mode:'graph',source:'',graph:{direction:'LR',nodes:[],edges:[],groups:[]}}]}));`);
 await call('ui.dialog.open',{name:'workspace'});
 assert.match(await evaluate('document.querySelector("#modal-content").textContent'),/A 目录的项目/);
 assert.doesNotMatch(await evaluate('document.querySelector("#modal-content").textContent'),/旧目录残留项目/);
 // Join A with its real UI to create a scoped resumable session.
 await evaluate(`document.querySelector('[data-manager-join]').click()`);
 await evaluate(`(()=>{const f=document.querySelector('[data-project-form]');f.elements.projectId.value=${JSON.stringify(a.project.id)};f.elements.role.value='editor';f.elements.password.value='secret-password';f.requestSubmit();})()`);
 await wait(`window.WenShu?.state().projectId===${JSON.stringify(a.project.id)}&&window.WenShu.state().status==='synced'&&!document.querySelector('#wiki-modal').open`);
 await loadPage(cdp,sessionId,send,'about:blank');await app.close();
 app=await createApp({dataDir:path.join(root,'b'),port});await create('B 目录的项目');
 await navigate('/');
 const initialB=await evaluate('window.WenShu.state()');
 assert.equal(initialB.localKind,'demo');assert.match(initialB.projectId,/^demo_[a-f0-9]{32}$/);
 assert.notEqual(initialB.workspaceId,initialA.workspaceId);
 assert.notEqual(initialB.projectId,initialA.projectId);
 assert.notEqual(initialB.projectId,a.project.id);
 const demo=await call('project.get');assert.ok(demo.pages.length>=7);assert.ok(demo.documents.length>=3);
 assert.equal(demo.id,initialB.projectId);assert.ok(!demo.pages.some(p=>p.id==='a_local_page'));
 await call('ui.dialog.open',{name:'workspace'});
 const listing=await evaluate('document.querySelector("#modal-content").textContent');
 assert.match(listing,/B 目录的项目/);assert.match(listing,/示例工程/);assert.doesNotMatch(listing,/A 目录的项目|旧目录残留项目|旧空项目/);
 assert.equal(listing.split('A 目录的本地工程').length-1,1);
 await call('ui.dialog.close');
 await evaluate("(async()=>{const folder=await (await navigator.storage.getDirectory()).getDirectoryHandle('local-B',{create:true});await WenShu.call('ui.projects.create',{storage:'local',folder,name:'B 的本地工程',nickname:'测试'});})()");
 const ownB=await evaluate('window.WenShu.state()');
 assert.equal(ownB.localKind,'local');assert.match(ownB.projectId,/^local_[a-f0-9]{32}$/);
 assert.notEqual(ownB.projectId,initialB.projectId);assert.notEqual(ownB.projectId,localA.projectId);
 await call('page.create',{title:'自己的资料',id:'own_page'},{expectedRevision:(await evaluate('window.WenShu.state()')).revision});
 await call('ui.projects.demo',{});
 assert.equal((await evaluate('window.WenShu.state()')).projectId,initialB.projectId);
 assert.equal((await evaluate('window.WenShu.state()')).localKind,'demo');
 assert.ok(!(await call('project.get')).pages.some(p=>p.id==='own_page'));
 await call('ui.projects.open',{projectId:ownB.projectId});assert.ok((await call('project.get')).pages.some(p=>p.id==='own_page'));
 assert.equal((await evaluate('window.WenShu.state()')).projectId,ownB.projectId);
 // Bare entry deliberately opens the demo; explicit context opens the named project.
 await navigate('/graph.html');assert.equal((await evaluate('window.WenShu.state()')).projectId,initialB.projectId);
 assert.equal((await evaluate('window.WenShu.state()')).localKind,'demo');
 assert.ok(!(await call('project.get')).pages.some(p=>p.id==='own_page'));
 await navigate(`/graph.html?local=${encodeURIComponent(ownB.projectId)}`);
 assert.equal((await evaluate('window.WenShu.state()')).projectId,ownB.projectId);
 assert.equal((await evaluate('window.WenShu.state()')).localKind,'local');
 assert.ok((await call('project.get')).pages.some(p=>p.id==='own_page'));
 await evaluate('document.querySelector("[data-action=projects]").click()');
 await wait('document.querySelector("#modal").open&&document.querySelector("#modal [data-manager-create]")');
 const graphListing=await evaluate('document.querySelector("#modal").textContent');
 assert.match(graphListing,/示例工程/);assert.match(graphListing,/B 目录的项目/);
 assert.doesNotMatch(graphListing,/A 目录的项目|旧目录残留项目/);
 assert.equal(await evaluate(`!!document.querySelector('[data-local-open="${ownB.projectId}"]')&&!!document.querySelector('[data-manager-demo]')`),true);
 assert.equal(await evaluate(`document.querySelectorAll('[data-local-open="${localA.projectId}"]').length`),1);
 // Returning to A restores only explicitly selected A records. Bare startup
 // still uses A's demo, even though a scoped authenticated A room was saved.
 await loadPage(cdp,sessionId,send,'about:blank');await app.close();
 app=await createApp({dataDir:path.join(root,'a'),port});
 await navigate('/');
 assert.equal((await evaluate('window.WenShu.state()')).projectId,initialA.projectId);
 assert.equal((await evaluate('window.WenShu.state()')).localKind,'demo');
 await navigate(`/?local=${encodeURIComponent(localA.projectId)}`);
 assert.equal((await evaluate('window.WenShu.state()')).projectId,localA.projectId);
 assert.ok((await call('project.get')).pages.some(p=>p.id==='a_local_page'));
 assert.ok(!(await call('project.get')).pages.some(p=>p.id==='own_page'));
 await call('ui.dialog.open',{name:'workspace'});
 const returnedListing=await evaluate('document.querySelector("#modal-content").textContent');
 assert.match(returnedListing,/A 目录的项目/);assert.match(returnedListing,/A 目录的本地工程/);
 assert.doesNotMatch(returnedListing,/B 目录的项目|旧目录残留项目|旧空项目/);
});

test('a delayed workspace listing cannot replace a later form or reopen a dismissed dialog', {skip:!executable,timeout:60000}, async t=>{
 const dataDir=await mkdtemp(path.join(tmpdir(),'wenshu-workspace-dialog-'));
 let app,child,cdp;
 t.after(async()=>{cdp?.close();await child?.dispose();await app?.close();await rm(dataDir,{recursive:true,force:true});});
 app=await createApp({dataDir});child=await launchChromium({executable,noSandbox:process.env.WENSHU_RENDER_NO_SANDBOX==='1'});
 cdp=await connectCDP(child.webSocketUrl,{timeoutMs:20000});
 const {targetId}=await cdp.send('Target.createTarget',{url:'about:blank'}),{sessionId}=await cdp.send('Target.attachToTarget',{targetId,flatten:true});
 const send=(method,params)=>cdp.send(method,params,sessionId);
 await send('Runtime.enable');await send('Page.enable');await useTestNickname(send);
 const evaluate=async expression=>{const result=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(result.exceptionDetails)throw new Error(JSON.stringify(result.exceptionDetails));return result.result.value;};
 const wait=expression=>evaluate(`new Promise((resolve,reject)=>{const start=Date.now();function poll(){if(${expression})resolve(true);else if(Date.now()-start>10000)reject(new Error('Workspace dialog timed out'));else setTimeout(poll,20);}poll();})`);
 for(const surface of [
  {route:'/',dialog:'#wiki-modal',workspace:'[data-action="workspace"]',close:'[data-modal-close]',formAction:'[data-action="profile"]',form:'#profile-form',field:'nickname'},
  {route:'/graph.html',dialog:'#modal',workspace:'[data-action="projects"]',close:'[data-action="close-modal"]',formAction:'[data-action="profile"]',form:'#profile-form',field:'nickname'},
 ]){
  await loadPage(cdp,sessionId,send,`http://127.0.0.1:${app.port}${surface.route}`);await wait('window.WenShu?.state().projectId');
  await evaluate(`(()=>{const original=window.fetch;window.fetch=async(...args)=>{if(args[0]!=='/api/v1/workspace')return original(...args);await new Promise(resolve=>window.releaseWorkspace=resolve);const response=await original(...args),json=response.json.bind(response);response.json=async()=>{try{return await json();}finally{window.workspaceResponseRead=true;}};return response;};})()`);
  const open=async()=>{await evaluate(`window.workspaceResponseRead=false;window.releaseWorkspace=null;document.querySelector(${JSON.stringify(surface.workspace)}).click()`);await wait('typeof window.releaseWorkspace==="function"');};
  const close=()=>evaluate(`(()=>{if(document.querySelector(${JSON.stringify(surface.dialog)}).open)document.querySelector(${JSON.stringify(surface.dialog+' '+surface.close)}).click();})()`);
  const release=async()=>{await evaluate('window.releaseWorkspace()');await wait('window.workspaceResponseRead');await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');};
  await open();await close();
  await evaluate(`document.querySelector(${JSON.stringify(surface.formAction)}).click()`);
  assert.equal(await evaluate(`!!document.querySelector(${JSON.stringify(surface.form)})`),true,`${surface.route}: a dismissed read-only listing must not block a later form`);
  await evaluate(`document.querySelector(${JSON.stringify(surface.form)}).elements[${JSON.stringify(surface.field)}].value='尚未提交的输入'`);
  await release();
  assert.equal(await evaluate(`document.querySelector(${JSON.stringify(surface.form)})?.elements[${JSON.stringify(surface.field)}]?.value`),'尚未提交的输入',surface.route);
  await close();await open();await close();await release();
  assert.equal(await evaluate(`document.querySelector(${JSON.stringify(surface.dialog)}).open`),false,`${surface.route}: cancelled listing stays closed`);
 }
});
