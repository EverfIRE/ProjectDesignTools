import {useTestNickname} from './helpers/test-nickname.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createApp} from '../server/app.js';
import {launchChromium,connectCDP} from '../server/render-cdp.js';
import {createZipWriter} from '../server/zip.js';
import {openPortableZip} from '../public/core/portable-archive.js';
import {createTypedPageOperations} from '../public/core/typed-pages.js';
import {createLocalProject} from '../public/wiki-demo.js';
import {projectRecordPath} from '../server/project-paths.js';

const executable=process.env.WENSHU_TEST_BROWSER_PATH;
async function browser(t){
 const dataDir=await mkdtemp(path.join(tmpdir(),'wenshu-import-ui-')),app=await createApp({dataDir}),child=await launchChromium({executable,noSandbox:process.env.WENSHU_RENDER_NO_SANDBOX==='1'}),cdp=await connectCDP(child.webSocketUrl,{timeoutMs:20000});
 t.after(async()=>{cdp.close();await child.dispose();await app.close();await rm(dataDir,{recursive:true,force:true});});
 const {targetId}=await cdp.send('Target.createTarget',{url:'about:blank'}),{sessionId}=await cdp.send('Target.attachToTarget',{targetId,flatten:true}),send=(method,params={})=>cdp.send(method,params,sessionId),errors=[];
 cdp.on('Runtime.exceptionThrown',(event,id)=>{if(id===sessionId)errors.push(event.exceptionDetails);});await send('Runtime.enable');await send('Page.enable');
 const evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw new Error(JSON.stringify(r.exceptionDetails));return r.result.value;};
 const wait=condition=>evaluate(`new Promise((resolve,reject)=>{const start=Date.now();function poll(){try{if(${condition})return resolve(true);}catch{}if(Date.now()-start>15000)return reject(new Error('Timed out: '+${JSON.stringify(condition)}+' '+document.querySelector('#wiki-modal')?.textContent));setTimeout(poll,30);}poll();})`);
 const waitForPageLoad=match=>new Promise((resolve,reject)=>{
  let matched=false;
  const offFrame=cdp.on('Page.frameNavigated',({frame},id)=>{
   if(id===sessionId&&!frame.parentId)matched=match(new URL(frame.url));
  });
  const offLoad=cdp.on('Page.loadEventFired',(_,id)=>{
   if(id!==sessionId||!matched)return;
   cleanup();resolve();
  });
  const cleanup=()=>{clearTimeout(timeout);offFrame();offLoad();};
  const timeout=setTimeout(()=>{cleanup();reject(new Error('Expected page navigation did not finish'));},15000);
 });
 await useTestNickname(send,'导入测试');
 await send('Page.navigate',{url:`http://127.0.0.1:${app.port}/`});
 await wait('window.WenShu?.state().projectId');
 return {app,dataDir,evaluate,wait,errors,send,waitForPageLoad};
}

async function chooseLocalDestination(b,name){
 await b.evaluate(`(async()=>{
   const form=document.querySelector('[data-project-form]'),select=form.elements.storage;
   select.value='local';select.dispatchEvent(new Event('change'));
   const folder=await (await navigator.storage.getDirectory()).getDirectoryHandle(${JSON.stringify(name)},{create:true});
   Object.defineProperty(globalThis,'showDirectoryPicker',{configurable:true,value:async()=>folder});
   document.querySelector('[data-choose-folder]').click();
 })()`);
 await b.wait(`document.querySelector('[data-folder-state]')?.textContent.includes(${JSON.stringify(name)})`);
}

test('workspace opens its server example and requires a folder before creating a durable local project',{skip:!executable,timeout:60000},async t=>{
 const b=await browser(t);
 await b.wait('WenShu.state().status==="synced"');
 const demo=await b.evaluate('WenShu.call("project.get")');
 assert.match(demo.id,/^demo_[a-f0-9]{32}$/);
 assert.equal(JSON.parse(await readFile(projectRecordPath(b.dataDir,demo.id),'utf8')).project.id,demo.id);
 assert.equal(JSON.parse(await readFile(path.join(b.dataDir,'examples','template.json'),'utf8')).name,'示例工程');
 assert.deepEqual((await b.evaluate('WenShu.call("ui.projects.list")')).server,[]);
 await b.evaluate('document.querySelector("[data-action=workspace]").click()');
 await b.wait('document.querySelector("[data-manager-create]")');
 await b.evaluate(`document.querySelector('[data-manager-create]').click();
 const form=document.querySelector('[data-project-form]');form.elements.name.value='目录工程验收';form.requestSubmit();`);
 await b.wait('document.querySelector("[data-project-error]")?.textContent.includes("可写的本地文件夹")');
 assert.equal((await b.evaluate('WenShu.call("ui.projects.list")')).local.length,0);
 await b.evaluate(`(async()=>{
   window.testDirectory=await (await navigator.storage.getDirectory()).getDirectoryHandle('new-project',{create:true});
   Object.defineProperty(globalThis,'showDirectoryPicker',{configurable:true,value:async()=>testDirectory});
   document.querySelector('[data-choose-folder]').click();
 })()`);
 await b.wait('document.querySelector("[data-folder-state]")?.textContent.includes("new-project")');
 await b.evaluate('document.querySelector("[data-project-form]").requestSubmit()');
 await b.wait('WenShu.state().status==="local" && !document.querySelector("#wiki-modal").open');
 const local=await b.evaluate('WenShu.call("project.get")');
 const manifest=await b.evaluate(`(async()=>JSON.parse(await (await (await testDirectory.getFileHandle('manifest.json')).getFile()).text()))()`);
 assert.equal(manifest.projectId,local.id);
 assert.equal(manifest.name,'目录工程验收');
 await b.evaluate(`(async()=>{
   const {createLocalProjectRepository}=await import('/local-projects.js');
   const index=await createLocalProjectRepository({workspaceId:WenShu.state().workspaceId});
   const old=await index.read(WenShu.state().projectId);
   await index.save(old.id,{...old.project,name:'另一个窗口保存的新标题'},{expectedVersion:old.version});index.close();
   document.querySelector('[data-action=workspace]').click();
 })()`);
 await b.wait('document.querySelector("[data-manager-folder]")?.textContent==="从文件夹重新读取"');
 await b.evaluate('document.querySelector("[data-manager-folder]").click()');
 await b.wait('!document.querySelector("#wiki-modal").open && document.title.includes("另一个窗口保存的新标题")');
 assert.equal(await b.evaluate('WenShu.state().projectId'),local.id);
 assert.deepEqual(b.errors,[]);
});

test('workspace discovers local folders on demand and after reload without importing or reading their contents',{skip:!executable,timeout:60000},async t=>{
 const b=await browser(t);
 const click=selector=>b.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
 const workspace=async()=>{
   await click('[data-action=workspace]');
   await b.wait('document.querySelector("[data-add-search-root]")');
 };
 await b.wait('WenShu.state().status==="synced"');
 // Publish test folders without registering them in the app's IndexedDB.
 const fixture=`(async()=>{
   const {createLocalProject}=await import('/wiki-demo.js');
   const dir=(parent,name)=>parent.getDirectoryHandle(name,{create:true});
   const write=async(folder,name,text)=>{
     const writer=await (await folder.getFileHandle(name,{create:true})).createWritable();
     await writer.write(text);await writer.close();
   };
   window.searchRoot=await dir(await navigator.storage.getDirectory(),'设计工程');
   const group=await dir(searchRoot,'文档');
   window.publish=async(folderName,id,name,revision)=>{
     const folder=await dir(group,folderName),generation='g_'+String(revision).padStart(32,'0');
     const text=JSON.stringify({...createLocalProject(),id,name,revision});
     const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
     const projectSha256=Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('');
     await write(await dir(await dir(folder,'manifest'),generation),'project.json',text);
     await write(folder,'manifest.json',JSON.stringify({format:'wenshu-local-folder',version:2,projectId:id,name,
       generation,projectSha256,assets:[],recordVersion:revision,savedAt:new Date().toISOString()}));
   };
   window.picked=[];window.readFiles=[];
   Object.defineProperty(globalThis,'showDirectoryPicker',{configurable:true,value:async options=>{picked.push(options.mode);return searchRoot;}});
   const original=FileSystemFileHandle.prototype.getFile;
   FileSystemFileHandle.prototype.getFile=function(){readFiles.push(this.name);return original.call(this);};
 })()`;
 await b.evaluate(fixture);
 await b.evaluate(`(async()=>{
   await publish('原稿','local_A','插画参考',2);
   await publish('副本','local_A','插画参考',1);
 })()`);
 await workspace();
 await click('[data-add-search-root]');
 await b.wait('document.querySelectorAll("[data-found-project=local_A] option:not(:disabled)").length===2');
 assert.equal(await b.evaluate('document.querySelector("[data-found-project=local_A] button").disabled'),true);
 await click('[data-location=server]');
 assert.equal(await b.evaluate('document.querySelector("[data-local-discovery]").hidden'),true);
 await click('[data-location=local]');
 assert.equal(await b.evaluate('document.querySelector("[data-local-discovery]").hidden'),false);
 assert.deepEqual(await b.evaluate('[picked,[...new Set(readFiles)],document.querySelectorAll("[data-found-project]").length]'),[['read'],['manifest.json'],1]);
 assert.deepEqual((await b.evaluate('WenShu.call("ui.projects.list")')).local,[]);
 await click('[data-add-search-root]');
 await b.wait('picked.length===2 && readFiles.length>=4 && document.querySelector("[data-open-found]")');
 assert.equal(await b.evaluate('document.querySelectorAll("[data-remove-root]").length'),1);
 await b.evaluate(`publish('资料','local_B','外部新增',1)`);
 await Promise.all([b.waitForPageLoad(url=>url.pathname==='/'),b.send('Page.reload')]);
 await b.wait('window.WenShu?.state().status==="synced" && document.querySelector("[data-action=workspace]")');
 await b.evaluate(fixture);
 await workspace();
 await b.wait('document.querySelectorAll("[data-found-project]").length===2');
 assert.deepEqual(await b.evaluate('[picked,[...new Set(readFiles)]]'),[[],['manifest.json']]);
 await b.evaluate(`publish('资料','local_C','目录已替换',3)`);
 await click('[data-found-project=local_B] button');
 await b.wait('document.querySelector("[data-local-search-error]")?.textContent.includes("已更换")');
 assert.deepEqual((await b.evaluate('WenShu.call("ui.projects.list")')).local,[]);
 await click('[data-rescan-local]');
 await b.wait('document.querySelector("[data-found-project=local_C]")');
 await b.evaluate(`publish('原稿','local_A','来自磁盘的新版本',4)`);
 await b.evaluate(`{const select=document.querySelector('[data-found-project=local_A] select');
   select.selectedIndex=[...select.options].findIndex(o=>o.textContent.includes('原稿'));
   select.dispatchEvent(new Event('change'));}`);
 await click('[data-found-project=local_A] button');
 await b.wait('WenShu.state().projectId==="local_A" && !document.querySelector("#wiki-modal").open');
 const current=await b.evaluate('WenShu.call("project.get")');
 assert.deepEqual([current.name,current.revision],['来自磁盘的新版本',4]);
 await workspace();
 await b.wait('document.querySelector("[data-found-project=local_C]")');
 assert.deepEqual(await b.evaluate('[document.querySelectorAll("[data-found-project]").length,document.querySelector("[data-local-open]").dataset.localOpen,picked]'),[1,'local_A',[]]);
 await click('[data-remove-root]');
 await b.wait('!document.querySelector("[data-remove-root]")&&!document.querySelector("[data-found-project]")');
 await click('[data-modal-close]');
 await workspace();
 await b.wait('document.querySelector("[data-local-search-status]")?.textContent.includes("上级目录")');
 assert.equal(await b.evaluate('document.querySelectorAll("[data-local-open]").length'),1);
 assert.equal(await b.evaluate(`(async()=>{const dir=await (await searchRoot.getDirectoryHandle('文档')).getDirectoryHandle('资料');return (await dir.getFileHandle('manifest.json')).name;})()`),'manifest.json');
 assert.deepEqual(b.errors,[]);
});

test('graph workspace isolates search roots, reauthorizes on click and filters results even with an unavailable root',{skip:!executable,timeout:60000},async t=>{
 const b=await browser(t);
 await b.wait('WenShu.state().status==="synced"');
 const setup=await b.evaluate(`(async()=>{
   const {createLocalProjectRepository}=await import('/local-projects.js');
   const repo=await createLocalProjectRepository({workspaceId:WenShu.state().workspaceId});
   const disk=await navigator.storage.getDirectory();
   const folders=await Promise.all(['一组','二组','已移走'].map(name=>disk.getDirectoryHandle(name,{create:true})));
   for(let i=0;i<7;i++){
     const folder=await folders[i%2].getDirectoryHandle('目录'+i,{create:true});
     const row=await repo.createDirectory({folder,name:'本地资料'+i});
     await repo.remove(row.id,{expectedVersion:row.version});
   }
   await Promise.all(folders.map(root=>repo.addDiscoveryRoot(root)));
   await disk.removeEntry('已移走');
   const other=await createLocalProjectRepository({workspaceId:'ws_'+'1'.repeat(64)});
   const counts=[(await repo.discoveryRoots()).length,(await other.discoveryRoots()).length];
   repo.close(); other.close(); return counts;
 })()`);
 assert.deepEqual(setup,[3,0]);
 await Promise.all([b.waitForPageLoad(url=>url.pathname==='/graph.html'),b.send('Page.navigate',{url:'http://127.0.0.1:'+b.app.port+'/graph.html'})]);
 await b.wait('document.querySelector("[data-action=workspace]") && window.WenShu');
 await b.evaluate(`{
   window.readGranted=false;window.prompts=[];
   const proto=FileSystemHandle.prototype, original=proto.queryPermission;
   proto.queryPermission=function(options){
     if(this.name==='一组' && !readGranted)return Promise.resolve('prompt');
     return original.call(this,options);
   };
   proto.requestPermission=async function({mode}){
     prompts.push([this.name,mode]);
     if(mode==='read'){window.readGranted=true;return 'granted';}
     return 'denied';
   };
   document.querySelector('[data-action=workspace]').click();
 }`);
 await b.wait('document.querySelector("[data-allow-root]") && document.querySelectorAll("[data-found-project]").length===3');
 assert.deepEqual(await b.evaluate('prompts'),[]);
 assert.match(await b.evaluate('document.querySelector("[data-search-roots]").textContent'),/找不到目录/);
 await b.evaluate('document.querySelector("[data-allow-root]").click()');
 await b.wait('document.querySelectorAll("[data-found-project]").length===7');
 await b.evaluate(`{const input=document.querySelector('[data-local-search-query]');input.value='目录6';input.dispatchEvent(new Event('input'));}`);
 assert.deepEqual(await b.evaluate(`[...document.querySelectorAll('[data-found-project] strong')].map(el=>el.textContent)`),['本地资料6']);
 await b.evaluate('document.querySelector("[data-open-found]").click()');
 await b.wait('document.querySelector("[data-local-search-error]")?.textContent.includes("读写权限")');
 assert.deepEqual(await b.evaluate('prompts'),[['一组','read'],['目录6','readwrite']]);
 assert.equal(await b.evaluate('document.querySelector("[data-open-found]").disabled'),false);
 assert.deepEqual(b.errors,[]);
});

test('an old local URL reauthorizes its folder, shows the disk image, exports the browser backup and follows later updates',{skip:!executable,timeout:60000},async t=>{
 const b=await browser(t);
 const id=await b.evaluate(`(async()=>{
   const {createLocalProjectRepository}=await import('/local-projects.js');
   const {createPage}=await import('/core/wiki.js');
   const {createLocalProject}=await import('/wiki-demo.js');
   const repo=await createLocalProjectRepository({workspaceId:WenShu.state().workspaceId});
   const folder=await (await navigator.storage.getDirectory()).getDirectoryHandle('old-link',{create:true});
   const assetId='a_'+'9'.repeat(32);
   const page=createPage('角色页',{id:'character',blocks:[{type:'image',url:'local-asset:'+assetId,alt:'角色图'}]});
   const gif=Uint8Array.from(atob('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'),ch=>ch.charCodeAt(0));
   const asset=()=>({id:assetId,name:'角色图.gif',blob:new Blob([gif],{type:'image/gif'})});
   const old=await repo.create({folder,project:{...createLocalProject(),revision:266,pages:[page]},assets:[asset()]});
   const original=await repo.exportBundle(old.id);
   await repo.remove(old.id);
   const imported=await repo.openFolder(folder,{diskOnly:false});
   const other=await createLocalProjectRepository({workspaceId:'ws_'+'b'.repeat(64),indexedDB:{open:indexedDB.open.bind(indexedDB)}});
   const disk=await other.openFolder(folder,{diskOnly:true});
   gif[13]=192;
   await other.save(disk.id,{...original.project,revision:272,name:'磁盘角色'},{assets:[asset()],expectedVersion:disk.version});
   await other.remove(disk.id);other.close();repo.close();
   return imported.id;
 })()`);
 const {identifier}=await b.send('Page.addScriptToEvaluateOnNewDocument',{source:`
   let authorized=false;
   const createUrl=URL.createObjectURL.bind(URL);
   window.testBlobs=new Map();
   URL.createObjectURL=blob=>{const url=createUrl(blob);testBlobs.set(url,blob);return url;};
   FileSystemHandle.prototype.queryPermission=async()=>authorized?'granted':'prompt';
   FileSystemHandle.prototype.requestPermission=async()=>{authorized=true;return 'granted';};
 `});
 await Promise.all([b.waitForPageLoad(url=>url.searchParams.get('local')===id),
   b.send('Page.navigate',{url:'http://127.0.0.1:'+b.app.port+'/?local='+id+'#/page/character'})]);
 await b.send('Page.removeScriptToEvaluateOnNewDocument',{identifier});
 await b.wait('document.querySelector("[data-folder-retry]")');
 assert.equal(await b.evaluate('document.querySelector("[data-folder-retry]").textContent'),'授权并打开');
 assert.equal(await b.evaluate('!!WenShu.state().projectId'),false);
 await b.evaluate('document.querySelector("[data-folder-retry]").click()');
 await b.wait('WenShu.state().revision===272 && document.querySelector(".media-figure img")?.naturalWidth===1');
 assert.deepEqual(await b.evaluate('([WenShu.state().projectId,location.hash])'),[id,'#/page/character']);
 const pixel='testBlobs.get(document.querySelector(".media-figure img").src).arrayBuffer().then(buf=>new Uint8Array(buf)[13])';
 assert.equal(await b.evaluate(pixel),192);
 await b.evaluate('document.querySelector("[data-action=workspace]").click()');
 await b.wait('document.querySelector("[data-browser-backup]")');
 assert.equal(await b.evaluate('document.querySelectorAll("[data-local-open]").length'),1);
 await b.evaluate('document.querySelector("[data-browser-backup]").click()');
 await b.wait('document.querySelector("#wiki-modal a[download]")');
 assert.deepEqual(await b.evaluate(`(async()=>{
   const {readProjectBackup}=await import('/project-transfer.js');
   const backup=await readProjectBackup(testBlobs.get(document.querySelector('#wiki-modal a[download]').href));
   return [backup.project.revision,new Uint8Array(await backup.assets[0].blob.arrayBuffer())[13]];
 })()`),[266,0]);
 await b.evaluate(`(async()=>{
   document.querySelector('#wiki-modal').close();
   const {createLocalProjectRepository}=await import('/local-projects.js');
   const repo=await createLocalProjectRepository({workspaceId:WenShu.state().workspaceId});
   const current=await repo.exportBundle(WenShu.state().projectId);
   const asset=current.assets[0],bytes=new Uint8Array(await asset.blob.arrayBuffer());bytes[13]=128;
   await repo.save(current.project.id,{...current.project,revision:273,name:'再次更新'},{expectedVersion:current.recordVersion,expectedFolderHash:current.folderHash,
     assets:[{id:asset.id,name:asset.name,blob:new Blob([bytes],{type:'image/gif'})}]});
   repo.close();window.dispatchEvent(new Event('focus'));
 })()`);
 await b.wait('WenShu.state().revision===273 && document.querySelector(".media-figure img")?.naturalWidth===1');
 assert.equal(await b.evaluate(pixel),128);
 assert.equal(await b.evaluate('location.hash'),'#/page/character');
 assert.deepEqual(b.errors,[]);
});

test('an old project URL using a read-only picker cannot create a browser-only copy',{skip:!executable,timeout:60000},async t=>{
 const b=await browser(t),folder=await mkdtemp(path.join(tmpdir(),'wenshu-folder-import-'));
 t.after(()=>rm(folder,{recursive:true,force:true}));
 const projectId='local_'+'a'.repeat(32),generation='g_'+'b'.repeat(32),name='旧目录恢复验收';
 const project=JSON.stringify({...createLocalProject(),id:projectId,name});
 await mkdir(path.join(folder,'manifest',generation),{recursive:true});
 await writeFile(path.join(folder,'manifest',generation,'project.json'),project);
 await writeFile(path.join(folder,'manifest.json'),JSON.stringify({format:'wenshu-local-folder',version:1,projectId,name,generation,
  recordVersion:1,savedAt:new Date().toISOString(),projectSha256:createHash('sha256').update(project).digest('hex'),assets:[]}));
 await b.evaluate('document.querySelector("[data-action=workspace]").click()');
 await b.wait('document.querySelector("[data-manager-open-folder]")?.textContent==="导入工程文件夹"');
 await Promise.all([
  b.waitForPageLoad(url=>url.pathname==='/'&&url.searchParams.get('local')===projectId),
  b.send('Page.navigate',{url:`http://127.0.0.1:${b.app.port}/graph.html?local=${projectId}`}),
 ]);
 await b.wait('document.querySelector("[data-missing-local-project]")');
 await b.evaluate(`Object.defineProperty(globalThis,'showDirectoryPicker',{value:undefined,configurable:true});document.querySelector('[data-action="import-project-folder"]').click();`);
 await b.wait('document.querySelector("[data-project-form] input[webkitdirectory]")');
 await b.send('DOM.enable');
 const {root}=await b.send('DOM.getDocument',{depth:0});
 const {nodeId}=await b.send('DOM.querySelector',{nodeId:root.nodeId,selector:'[data-project-form] input[webkitdirectory]'});
 await b.send('DOM.setFileInputFiles',{nodeId,files:[folder]});
 await b.wait('document.querySelector("[data-project-form] input[webkitdirectory]").files.length===2');
 await b.evaluate('document.querySelector("[data-project-form]").requestSubmit()');
 await b.wait('document.querySelector("[data-project-error]")?.textContent.includes("支持读写目录")');
 assert.equal((await b.evaluate('WenShu.call("ui.projects.list")')).local.length,0);
 assert.deepEqual(b.errors,[]);
});

test('page import appends to an existing article and safely fills the source of a smart table page',{skip:!executable,timeout:60000},async t=>{
 const b=await browser(t);
 await b.evaluate(`(async()=>{
   const folder=await (await navigator.storage.getDirectory()).getDirectoryHandle('page-import-project',{create:true});
   const backup=await WenShu.call('ui.projects.export');
   await WenShu.call('ui.projects.import',{storage:'local',file:backup.blob,folder});
 })()`);
 const original=await b.evaluate('WenShu.call("project.get")');
 const page=original.pages.find(item=>!item.archived&&!item.kind);
 const id=JSON.stringify(page.id);
 await b.evaluate(`WenShu.call('ui.navigate',{route:'page',pageId:${id}})`);
 await b.wait('document.querySelector(".article-main [data-action=edit-page]")');
 assert.equal(await b.evaluate('document.querySelector("[data-page-import]")===null'),true);
 await b.evaluate('document.querySelector(".article-main [data-action=edit-page]").click()');
 await b.wait('document.querySelector("[data-page-import]")');
 await b.evaluate(`window.setPageImport=(name,text)=>{
   const input=document.querySelector('[data-page-import-form] input[type=file]'),data=new DataTransfer();
   data.items.add(new File([text],name));input.files=data.files;input.dispatchEvent(new Event('change',{bubbles:true}));
 };`);
 const markdown='## 文件内的标题\n\n导入验收附加段落\n\n![旧图](local-asset:a_0123456789abcdef0123456789abcdef)';
 await b.evaluate(`document.querySelector('[data-page-import]').click();setPageImport('notes.md',${JSON.stringify(markdown)});`);
 await b.wait('document.querySelector("[data-page-import-warnings]")?.textContent.includes("缺少文件中引用的 1 项媒体")');
 await b.evaluate('document.querySelector("[data-page-import-form] [data-modal-close]").click()');
 assert.deepEqual((await b.evaluate(`WenShu.call('page.get',{pageId:${id}})`)).blocks,page.blocks);
 await b.evaluate(`document.querySelector('[data-page-import]').click();setPageImport('broken.json','{');`);
 await b.wait('document.querySelector("[data-page-import-error]")?.textContent.length');
 assert.equal(await b.evaluate('document.querySelector("[data-page-import-form] button[type=submit]").disabled'),true);
 await b.evaluate(`setPageImport('notes.md',${JSON.stringify(markdown)});`);
 await b.wait('document.querySelector("[data-page-import-form] button[type=submit]")?.disabled===false');
 await b.evaluate('document.querySelector("[data-page-import-form]").requestSubmit()');
 await b.wait('!document.querySelector("#wiki-modal").open && document.querySelector(".article-main")?.textContent.includes("导入验收附加段落")');
 const saved=await b.evaluate(`WenShu.call('page.get',{pageId:${id}})`);
 assert.equal(saved.title,page.title);
 assert.deepEqual(saved.blocks.slice(0,-1),page.blocks);
 assert.equal(saved.blocks.at(-1).content,markdown);
 assert.equal(await b.evaluate('!!document.querySelector("[data-page-import]")'),true);

 await b.evaluate(`document.querySelector('[data-page-import]').click();setPageImport('计划.md','# 新页面名\\n\\n增加说明');`);
 await b.wait('document.querySelector("[data-page-import-title]")?.textContent.includes("新页面名")');
 assert.equal(await b.evaluate('document.querySelector("[name=replaceTitle]").checked'),false);
 await b.evaluate('document.querySelector("[name=replaceTitle]").click()');
 await b.wait('document.querySelector("[data-page-import-form] button[type=submit]")?.disabled===false');
 await b.evaluate('document.querySelector("[data-page-import-form]").requestSubmit()');
 await b.wait('!document.querySelector("#wiki-modal").open && document.querySelector(".article-main")?.textContent.includes("增加说明")');
 const renamed=await b.evaluate(`WenShu.call('page.get',{pageId:${id}})`);
 assert.equal(renamed.title,'新页面名');
 assert.equal(renamed.summary,page.summary);
 assert.equal(renamed.blocks.at(-1).content,'增加说明');

 const typed=createTypedPageOperations('smartTable','填充智能表格',{id:'table_import_target'},original);
 const snapshot=await b.evaluate('WenShu.call("project.get")');
 await b.evaluate(`WenShu.call('operations.apply',{ops:${JSON.stringify(typed.operations)}},{expectedRevision:${snapshot.revision}})`);
 await b.evaluate(`WenShu.call('ui.navigate',{route:'page',pageId:'table_import_target'})`);
 await b.wait('document.querySelector("#typed-smart-document-editor .sd-editor")');
 await b.evaluate('document.querySelector("#topbar [data-page-menu]").click()');
 await b.wait('document.querySelector("[data-page-command=import]")');
 await b.evaluate(`document.querySelector('[data-page-command=import]').click();setPageImport('清单.csv','编号,物品\\n007,扳手');`);
 await b.wait('document.querySelector("[data-page-import-form] button[type=submit]")?.disabled===false');
 await b.evaluate('document.querySelector("[data-page-import-form]").requestSubmit()');
 await b.wait('!document.querySelector("#wiki-modal").open && document.querySelector("#typed-smart-document-editor .sd-editor")?.textContent.includes("物品")');
 const result=await b.evaluate('WenShu.call("project.get")');
 const filled=result.pages.find(item=>item.id==='table_import_target');
 assert.equal(filled.resourceId,typed.page.resourceId);
 const sheet=result.resources.find(item=>item.id===filled.resourceId).smartTable.tables[0];
 assert.deepEqual(sheet.fields.map(field=>field.title),['编号','物品']);
 assert.equal(sheet.records[0].values[sheet.fields[0].id],'007');
 assert.deepEqual(b.errors,[]);
});

test('ZIP import UI supports a server destination and reaches an open persisted project',{skip:!executable,timeout:60000},async t=>{
 const b=await browser(t);
 const original=await b.evaluate('WenShu.call("project.get")');
 await b.evaluate(`(async()=>{const backup=await WenShu.call('ui.projects.export');window.importFixture=new File([backup.blob],'导入验收.zip',{type:'application/zip'});document.querySelector('[data-action="import-project"]').click();})()`);
 await b.wait('document.querySelector("[data-project-form]")');
 await b.evaluate(`(()=>{const form=document.querySelector('[data-project-form]');form.elements.storage.value='server';const transfer=new DataTransfer();transfer.items.add(window.importFixture);form.elements.file.files=transfer.files;form.requestSubmit();})()`);
 try{await b.wait('document.querySelector("#project-import-form")');}catch(error){throw new Error(error.message+'\nBrowser errors: '+JSON.stringify(b.errors));}
 await b.evaluate(`document.querySelector('#project-import-form').elements.password.value='temporary-secret';document.querySelector('[data-modal-close]').click()`);
 await b.wait('!document.querySelector("#wiki-modal").open');
 await b.evaluate('document.querySelector("[data-action=import-project]").click()');
 await b.wait('document.querySelector("#project-import-form")');
 assert.equal(await b.evaluate('document.querySelector("#project-import-form").elements.password.value'),'');
 await b.evaluate(`(()=>{const form=document.querySelector('#project-import-form');for(const [key,value] of Object.entries({name:'服务器导入验收',nickname:'测试者',password:'secret123',confirmPassword:'secret123'}))form.elements[key].value=value;form.requestSubmit();})()`);
 await b.wait('document.querySelector("[data-import-open]")');
 await b.evaluate('document.querySelector("[data-import-open]").click()');
 await b.wait('WenShu.state().status==="synced"');
 const imported=await b.evaluate('WenShu.call("project.get")');
 assert.equal(imported.name,'服务器导入验收');assert.notEqual(imported.id,original.id);assert.equal(imported.pages.length,original.pages.length);assert.equal(imported.documents.length,original.documents.length);
 assert.equal(JSON.parse(await readFile(projectRecordPath(b.dataDir,original.id),'utf8')).project.id,original.id);
 assert.deepEqual(b.errors,[]);
});

test('a selected ZIP keeps its destination choice, cancel preserves the source and invalid local imports can retry',{skip:!executable,timeout:60000},async t=>{
 const b=await browser(t),originalId=await b.evaluate('WenShu.state().projectId');
 await b.evaluate(`(async()=>{const backup=await WenShu.call('ui.projects.export');window.importFixture=new File([backup.blob],'预选工程.zip',{type:'application/zip'});window.chooseImport=file=>{const data=new DataTransfer();data.items.add(file);const input=document.querySelector('#import-file');input.files=data.files;input.dispatchEvent(new Event('change',{bubbles:true}));};chooseImport(window.importFixture);})()`);
 await b.wait('document.querySelector("[data-project-form]")');
 assert.equal(await b.evaluate('document.querySelector("[data-project-form]").elements.file.required'),false);
 assert.match(await b.evaluate('document.querySelector("[data-project-form]").textContent'),/预选工程\.zip/);
 assert.deepEqual(await b.evaluate('[...document.querySelector("[data-project-form]").elements.storage.options].map(item=>item.value)'),['local','server']);
 await b.evaluate('document.querySelector("[data-manager-close]").click()');
 assert.equal(await b.evaluate('WenShu.state().projectId'),originalId);
 assert.equal((await b.evaluate('WenShu.call("ui.projects.list")')).local.length,0);
 await b.evaluate(`chooseImport(new File(['invalid zip'],'损坏备份.zip',{type:'application/zip'}))`);
 await b.wait('document.querySelector("[data-project-form]")');
 await b.evaluate('document.querySelector("[data-project-form]").elements.storage.value="local";document.querySelector("[data-project-form]").requestSubmit()');
 await b.wait('document.querySelector("[data-project-error]").textContent.includes("ZIP") && !document.querySelector("[data-project-form] [type=submit]").disabled');
 assert.equal(await b.evaluate('WenShu.state().projectId'),originalId);
 await chooseLocalDestination(b,'restored-zip');
 await b.evaluate(`(()=>{const form=document.querySelector('[data-project-form]'),data=new DataTransfer();data.items.add(window.importFixture);form.elements.file.files=data.files;form.requestSubmit();})()`);
 await b.wait(`WenShu.state().projectId!==${JSON.stringify(originalId)} && WenShu.state().status==='local' && !document.querySelector('#wiki-modal').open`);
 const restoredId=await b.evaluate('WenShu.state().projectId');
 await b.evaluate('chooseImport(importFixture)');
 await b.wait('document.querySelector("[data-project-form]")');
 await b.evaluate('document.querySelector("[data-project-form]").requestSubmit()');
 await b.wait('!document.querySelector("#wiki-modal").open');
 assert.equal(await b.evaluate('WenShu.state().projectId'),restoredId);
 assert.equal((await b.evaluate('WenShu.call("ui.projects.list")')).local.length,1);
 assert.equal(await b.evaluate('document.querySelector("#wiki-modal").open'),false);assert.deepEqual(b.errors,[]);
});

test('the local project import dialog can recover a streamed ZIP64 backup',{skip:!executable,timeout:60000},async t=>{
 const b=await browser(t),original=await b.evaluate('WenShu.call("project.get")');
 const seed=await b.evaluate(`(async()=>{
   const {prepareLocalBackup,readProjectBackup}=await import('/project-transfer.js');
   const exported=await WenShu.call('ui.projects.export');
   const bundle=await readProjectBackup(exported.blob);
   const {blob}=await prepareLocalBackup({...bundle,project:{...bundle.project,id:'zip64_source'}});
   const bytes=new Uint8Array(await blob.arrayBuffer());
   let encoded='';
   for(let at=0;at<bytes.length;at+=32768) encoded+=String.fromCharCode(...bytes.subarray(at,at+32768));
   return btoa(encoded);
 })()`);
 const archive=await openPortableZip(new Blob([Buffer.from(seed,'base64')])),chunks=[];
 const writer=createZipWriter({writeFile:async data=>chunks.push(data),sync:async()=>{}},{maxBytes:6_100_000_000});
 for(const name of archive.entries.keys())await writer.add(name,[Buffer.from(await (await archive.read(name)).arrayBuffer())]);
 await writer.finish();
 await b.evaluate(`(()=>{
   const bytes=Uint8Array.from(atob(${JSON.stringify(Buffer.concat(chunks).toString('base64'))}),char=>char.charCodeAt(0));
   const transfer=new DataTransfer(),input=document.querySelector('#import-file');
   transfer.items.add(new File([bytes],'合成 ZIP64 备份.zip',{type:'application/zip'}));
   input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));
 })()`);
 await b.wait('document.querySelector("[data-project-form]")');
 await chooseLocalDestination(b,'zip64-destination');
 await b.evaluate('document.querySelector("[data-project-form]").requestSubmit()');
 await b.wait(`WenShu.state().projectId!==${JSON.stringify(original.id)} && WenShu.state().status==='local' && !document.querySelector('#wiki-modal').open`);
 const recovered=await b.evaluate('WenShu.call("project.get")');
 assert.deepEqual(recovered.pages.map(p=>p.title),original.pages.map(p=>p.title));
 assert.deepEqual(recovered.documents.map(d=>d.id),original.documents.map(d=>d.id));
 assert.equal((await b.evaluate('WenShu.call("ui.projects.list")')).local.length,1);
 assert.deepEqual(b.errors,[]);
});
