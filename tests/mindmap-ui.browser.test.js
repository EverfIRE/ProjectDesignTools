import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../server/app.js';
import { createZipWriter } from '../server/zip.js';
import { launchChromium, connectCDP } from '../server/render-cdp.js';

const executable=process.env.WENSHU_TEST_BROWSER_PATH;
async function fixture(t,route='/graph.html'){
 const root=await mkdtemp(path.join(tmpdir(),'wenshu-mindmap-ui-'));let app,child,cdp;
 t.after(async()=>{cdp?.close();await child?.dispose();await app?.close();await rm(root,{recursive:true,force:true});});
 app=await createApp({dataDir:path.join(root,'data')});
 child=await launchChromium({executable,noSandbox:process.env.WENSHU_RENDER_NO_SANDBOX==='1'});cdp=await connectCDP(child.webSocketUrl,{timeoutMs:20000});
 const {targetId}=await cdp.send('Target.createTarget',{url:'about:blank'}),{sessionId}=await cdp.send('Target.attachToTarget',{targetId,flatten:true});
 const send=(method,params)=>cdp.send(method,params,sessionId),errors=[];
 cdp.on('Runtime.exceptionThrown',(value,id)=>{if(id===sessionId)errors.push(value.exceptionDetails);});
 await send('Runtime.enable');await send('Page.enable');await send('DOM.enable');
 await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
 const evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw new Error(JSON.stringify(r.exceptionDetails));return r.result.value;};
 const wait=expression=>evaluate(`new Promise((resolve,reject)=>{const start=Date.now();function poll(){if(${expression})resolve(true);else if(Date.now()-start>10000)reject(new Error('Mindmap UI timed out'));else setTimeout(poll,30);}poll();})`);
 const navigate=async next=>{await send('Page.navigate',{url:`http://127.0.0.1:${app.port}${next}`});await wait('window.WenShu?.state().projectId');};
 const call=(action,args={},options={})=>evaluate(`window.WenShu.call(${JSON.stringify(action)},${JSON.stringify(args)},${JSON.stringify(options)})`);
 const paste=(data,target='#canvas-stage')=>evaluate(`(()=>{const data=new DataTransfer();for(const [type,value]of Object.entries(${JSON.stringify(data)}))data.setData(type,value);const event=new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:data});document.querySelector(${JSON.stringify(target)}).dispatchEvent(event);return event.defaultPrevented;})()`);
 const file=async(filename,source)=>{const output=path.join(root,filename);const chunks=[],zip=createZipWriter({writeFile:async bytes=>chunks.push(bytes),sync:async()=>{}},{maxBytes:1024*1024});await zip.add('content.json',JSON.stringify(source));await zip.finish();await writeFile(output,Buffer.concat(chunks));return output;};
 const chooseFile=async filePath=>{const {root:document}=await send('DOM.getDocument',{depth:0});const {nodeId}=await send('DOM.querySelector',{nodeId:document.nodeId,selector:'#import-file'});await send('DOM.setFileInputFiles',{nodeId,files:[filePath]});};
 await navigate(route);return{app,root,send,evaluate,wait,navigate,call,paste,file,chooseFile,errors};
}

test('real canvas clipboard pastes hierarchy, preserves existing pins, supports copy/undo and ignores text fields',{skip:!executable,timeout:60000},async t=>{
 const b=await fixture(t),before=await b.call('graph.get'),n=before.graph.nodes.length;
 const outline='新项目\n\t需求\n\t研发\n\t\t验证';
 assert.equal(await b.paste({'text/plain':outline}),true);
 const after=await b.call('graph.get'),state=await b.evaluate('window.WenShu.state()');
 assert.equal(after.graph.nodes.length,n+4);assert.equal(after.graph.edges.length,before.graph.edges.length+3);assert.equal(state.selection.length,4);
 assert.deepEqual(after.graph.nodes.slice(0,n),before.graph.nodes);assert.deepEqual(after.graph.edges.slice(0,before.graph.edges.length),before.graph.edges);
 assert.equal(await b.paste({'text/plain':'不能进入图表\n\t这是文本输入'},'#code-editor'),false);
 assert.equal((await b.call('graph.get')).graph.nodes.length,n+4);
 const copied=await b.evaluate(`(()=>{const data=new DataTransfer(),event=new ClipboardEvent('copy',{bubbles:true,cancelable:true,clipboardData:data});document.querySelector('#canvas-stage').dispatchEvent(event);return {prevented:event.defaultPrevented,types:[...data.types],text:data.getData('text/plain'),payload:data.getData('application/x-wenshu-graph+json')};})()`);
 assert.equal(copied.prevented,true);assert.match(copied.text,/flowchart/);assert.ok(copied.types.includes('application/x-wenshu-graph+json'));
 assert.equal(await b.paste({'application/x-wenshu-graph+json':copied.payload,'text/plain':copied.text}),true);
 assert.equal((await b.call('graph.get')).graph.nodes.length,n+8);
 // The server demo acknowledges pasted nodes asynchronously. Undo requires a saved revision.
 await b.wait('WenShu.state().pending===0&&WenShu.state().status==="synced"');
 let revision=(await b.evaluate('window.WenShu.state()')).revision;await b.call('ui.history.undo',{}, {expectedRevision:revision});
 assert.equal((await b.call('graph.get')).graph.nodes.length,n+4);
 await b.wait('WenShu.state().pending===0&&WenShu.state().status==="synced"');
 revision=(await b.evaluate('window.WenShu.state()')).revision;await b.call('ui.history.undo',{}, {expectedRevision:revision});
 assert.deepEqual((await b.call('graph.get')).graph,before.graph);
 assert.deepEqual(b.errors,[]);
});

test('actual file picker imports XMind sheets as new graph documents and wiki-readable diagram pages',{skip:!executable,timeout:60000},async t=>{
 const b=await fixture(t),source=[{id:'sheet1',title:'方案',rootTopic:{id:'root1',title:'方案根',children:{attached:[{id:'leaf1',title:'执行'}]}}},{id:'sheet2',title:'计划',rootTopic:{id:'root2',title:'计划根'}}];
 const input=await b.file('脑图样本.xmind',source),before=await b.call('project.get');
 // Python's standard ZIP writer created this authored fixture with real DEFLATE.
 // This exercises the browser inflater, while the second import below uses stored entries.
 await b.chooseFile(fileURLToPath(new URL('./fixtures/mindmap/browser-deflate.xmind',import.meta.url)));await b.wait('document.querySelector("#confirm-mindmap-import")');
 await b.evaluate('document.querySelector("#confirm-mindmap-import").click()');
 await b.wait('!document.querySelector("#modal").open&&document.querySelector("#toast-region").textContent.includes("已添加 2 张脑图")');
 let project=await b.call('project.get');assert.equal(project.documents.length,before.documents.length+2);assert.deepEqual(project.documents[0],before.documents[0]);
 assert.equal((await b.call('graph.get')).graph.nodes[0].label,'方案根');
 await b.navigate('/');const initial=await b.call('project.get');
 await b.chooseFile(input);await b.wait('document.querySelector("#confirm-mindmap-import")');await b.evaluate('document.querySelector("#confirm-mindmap-import").click()');
 await b.wait('window.WenShu.state().route==="page"&&document.querySelector("#toast-region").textContent.includes("已导入 2 张脑图")');
 project=await b.call('project.get');assert.equal(project.pages.length,initial.pages.length+1);assert.equal(project.documents.length,initial.documents.length+2);
 const state=await b.evaluate('window.WenShu.state()'),page=project.pages.find(p=>p.id===state.pageId);assert.equal(page.title,'脑图样本');assert.equal(page.blocks.filter(block=>block.type==='diagram').length,2);
 assert.equal(await b.evaluate('document.querySelectorAll(".wiki-block .embedded-graph > svg").length'),2);
 assert.match(await b.evaluate('document.querySelector("#main-content").textContent'),/方案根/);
 assert.deepEqual(b.errors,[]);
});
