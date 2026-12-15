import {useTestNickname} from './helpers/test-nickname.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createApp} from '../server/app.js';
import {launchChromium,connectCDP} from '../server/render-cdp.js';
import {pngPixels} from './helpers/png-pixels.js';
const executable=process.env.WENSHU_TEST_BROWSER_PATH;

test('navigation review: visible labels, narrow-screen dismissal and guarded top return',{skip:!executable,timeout:60000},async t=>{
 const dataDir=await mkdtemp(path.join(tmpdir(),'wenshu-navigation-')),app=await createApp({dataDir});
 const child=await launchChromium({executable}),cdp=await connectCDP(child.webSocketUrl,{timeoutMs:20000});
 t.after(async()=>{try{cdp.close();await child.dispose();}finally{try{await app.close();}finally{await rm(dataDir,{recursive:true,force:true});}}});
 const {targetId}=await cdp.send('Target.createTarget',{url:'about:blank'}),{sessionId}=await cdp.send('Target.attachToTarget',{targetId,flatten:true});
 const send=(method,params={})=>cdp.send(method,params,sessionId);
 const evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result.value;};
 const wait=condition=>evaluate(`new Promise((resolve,reject)=>{const start=Date.now();function poll(){try{if(${condition})return resolve(true);}catch{}if(Date.now()-start>15000)return reject(new Error('Timed out '+location.pathname+' '+JSON.stringify(window.WenShu?.state?.()).slice(0,390)));setTimeout(poll,30);}poll();})`);
 await send('Page.enable');await useTestNickname(send);await send('Runtime.enable');await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
 await send('Page.navigate',{url:`http://127.0.0.1:${app.port}/`});await wait('window.WenShu?.state().projectId');
 await evaluate('document.fonts.ready');await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
 const styles=await evaluate(`['.brand-title','[data-action=search-page]','[data-tree-section=pages]'].map(selector=>{const e=document.querySelector(selector),s=getComputedStyle(e),r=e.getBoundingClientRect();return {text:e.textContent,font:s.font,color:s.color,visibility:s.visibility,opacity:s.opacity,width:r.width,height:r.height}})`);
 for(const style of styles){assert.equal(style.visibility,'visible');assert.equal(style.opacity,'1');assert.ok(style.width>=(style.text==='络简'?26:40)&&style.height>10,JSON.stringify(style));assert.notEqual(style.color,'rgba(0, 0, 0, 0)');}
 const labelBounds=await evaluate(`['.brand-title','[data-action=search-page]','[data-tree-section=pages]'].map(selector=>{const e=document.querySelector(selector),node=[...e.childNodes].find(n=>n.nodeType===3&&n.textContent.trim()),range=document.createRange();range.selectNode(node);const r=range.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height};})`);
 const shot=await send('Page.captureScreenshot',{format:'png'}),pixels=pngPixels(Buffer.from(shot.data,'base64'));
 for(const r of labelBounds){let ink=0;for(let y=Math.ceil(r.y);y<Math.floor(r.y+r.height);y++)for(let x=Math.ceil(r.x);x<Math.floor(r.x+r.width);x++){const [red,green,blue]=pixels.at(x,y);if(Math.max(red,green,blue)<200)ink++;}assert.ok(ink>15,'sidebar labels are actually painted, not merely present in the DOM');}
 if(process.env.WENSHU_NAV_REVIEW_SCREENSHOT)await writeFile(process.env.WENSHU_NAV_REVIEW_SCREENSHOT,Buffer.from(shot.data,'base64'));
 await send('Emulation.setDeviceMetricsOverride',{width:420,height:900,deviceScaleFactor:1,mobile:false});
 await evaluate('document.querySelector("[data-action=toggle-sidebar]").click()');
 await evaluate('new Promise(resolve=>setTimeout(resolve,250))');
 assert.equal(await evaluate(`(()=>{const e=document.querySelector('[data-action=search-page]'),r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.x+20,r.y+10));})()`),true,'drawer controls are above the dismissal scrim');
 await evaluate('document.querySelector("#sidebar [data-open-page=guide]").click()');await wait('WenShu.state().pageId==="guide"');
 assert.equal(await evaluate('document.body.classList.contains("sidebar-open")'),false,'selecting a page closes the wiki drawer');
 const openGraph=async()=>{await evaluate('document.querySelector("#resource-library-button").click()');await wait('document.querySelector("#resource-library-dialog").open');await evaluate('document.querySelector("[data-resource-category=graph]").click();document.querySelector(\'[data-resource-open="doc:dependencies"]\').click()');await wait('window.WenShu?.state().surface==="graph"');};
 await openGraph();
 await evaluate('document.querySelector("[data-action=toggle-sidebar]").click()');await evaluate('document.querySelector("#workspace-sidebar [data-open-page=guide]").click()');
 await wait('window.WenShu?.state().surface==="wiki" && WenShu.state().pageId==="guide"');
 assert.equal(await evaluate('document.body.classList.contains("sidebar-open")'),false,'selecting a page closes graph navigation');
 await openGraph();
 await evaluate('document.querySelector("[data-action=toggle-sidebar]").click()');await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
 assert.equal(await evaluate('document.body.classList.contains("sidebar-open")'),false,'Escape closes graph navigation');
 await evaluate('document.querySelector("[data-action=toggle-sidebar]").click()');await evaluate('document.querySelector(".graph-sidebar-scrim").click()');
 assert.equal(await evaluate('document.body.classList.contains("sidebar-open")'),false,'backdrop closes graph navigation');
 // The demo now uses server storage. Exercise unsaved navigation on a local folder.
 await evaluate("(async()=>{const folder=await (await navigator.storage.getDirectory()).getDirectoryHandle('local-nav',{create:true});await WenShu.call('ui.projects.create',{storage:'local',folder,name:'本地导航',nickname:'测试'});})()");
 await wait('WenShu.state().localKind==="local"&&WenShu.state().writable');
 await evaluate(`window.originalWrite=FileSystemFileHandle.prototype.createWritable;FileSystemFileHandle.prototype.createWritable=async()=>{throw new DOMException('Test storage unavailable','QuotaExceededError')};document.querySelector('[data-action=add-node]').click()`);
 await wait('WenShu.state().status==="local-unsaved"');
 await evaluate('document.querySelector("#wiki-return").click()');
 await wait('document.querySelector(".toast.error")');
 assert.equal(await evaluate('location.pathname'),'/graph.html','top return preserves failed local edits instead of leaving');
 await evaluate(`FileSystemFileHandle.prototype.createWritable=originalWrite;document.querySelector('[data-action=add-node]').click()`);await wait('WenShu.state().status==="local"');
 await evaluate('document.querySelector("#wiki-return").click()');await wait('window.WenShu?.state().surface==="wiki"');
});
