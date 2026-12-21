import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createApp} from '../server/app.js';
import {launchChromium,connectCDP} from '../server/render-cdp.js';
import {useTestNickname} from './helpers/test-nickname.js';
import {makeAttachmentPdf} from './helpers/pdf-fixture.js';

const executable=process.env.WENSHU_TEST_BROWSER_PATH;
const live=(name,fn)=>test(name,{skip:!executable, timeout:60000},fn);

async function shared(t,{legacy=false}={}) {
 const dataDir=await mkdtemp(path.join(tmpdir(),'luojian-shared-schema-'));
 const app=await createApp({dataDir,host:'127.0.0.1',port:0});
 let browser,cdp;
 t.after(async()=>{cdp?.close();await browser?.dispose();await app.close();await rm(dataDir,{recursive:true,force:true});});
 const base='http://127.0.0.1:'+app.port,time='2026-12-18T00:00:00.000Z';
 const smartTable={version:1,activeTableId:'tasks',tables:[{
  id:'tasks',title:'任务',fields:[{id:'name',title:'步骤',type:'text'}],
  records:[{id:'a',values:{name:'草图'}},{id:'b',values:{name:'上色'}}],
  views:Array.from({length:6},(_,index)=>({id:'grid_'+index,title:'表格 '+index,type:'grid',options:{}})),
 }]};
 const response=await fetch(base+'/api/v1/projects',{method:'POST',headers:{'Content-Type':'application/json'},
  body:JSON.stringify({name:'组件版本验证',password:'shared-password',nickname:'创建者',
   pages:[{id:'doc',title:'文档',createdAt:time,updatedAt:time,blocks:[]},
    {id:'flow',title:'任务',createdAt:time,updatedAt:time,blocks:[],kind:'smartTable',resourceId:'source'}],
   resources:[{id:'source',type:'smartTable',name:'任务',smartTable}]}),
 });
 const result=await response.json();
 assert.equal(response.status,201,result.message);
 const {project,token}=result;
 async function read(){
  const response=await fetch(base+'/api/projects/'+project.id,{headers:{Authorization:'Bearer '+token}});
  assert.equal(response.status,200);
  return (await response.json()).project;
 }
 browser=await launchChromium({executable});
 cdp=await connectCDP(browser.webSocketUrl,{timeoutMs:20000});
 const {targetId}=await cdp.send('Target.createTarget',{url:'about:blank'});
 const {sessionId}=await cdp.send('Target.attachToTarget',{targetId,flatten:true});
 const send=(method,params={})=>cdp.send(method,params,sessionId);
 const errors=[];
 cdp.on('Runtime.exceptionThrown',(value,id)=>{if(id===sessionId)errors.push(value.exceptionDetails.text);});
 async function evaluate(expression){
  const {result,exceptionDetails}=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
  if(exceptionDetails)throw Error(exceptionDetails.exception?.description || exceptionDetails.text);
  return result.value;
 }
 async function wait(condition){
  for(let attempt=0;attempt<240;attempt++){
   if(await evaluate(`Boolean(${condition})`))return;
   await new Promise(resolve=>setTimeout(resolve,25));
  }
  assert.fail(condition+' '+await evaluate('document.body.innerText.slice(-350)'));
 }
 const click=async selector=>{
  await wait(`q('${selector}')`);
  await evaluate(`q('${selector}').click()`);
 };
 await send('Runtime.enable');
 await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
 await useTestNickname(send);
 // Simulate the legacy handshake only, without changing the validators or
 // client code. All other requests and every accepted write use the real app.
 if(legacy)await send('Page.addScriptToEvaluateOnNewDocument',{source:`(()=>{
  const send=WebSocket.prototype.send,request=window.fetch;
  window.writes=[];
  WebSocket.prototype.send=function(packet){
   const msg=JSON.parse(packet);
   if(msg.type==='hello')delete msg.requestProjectCapabilities;
   if(msg.type==='op')window.writes.push(msg.opId);
   return send.call(this,JSON.stringify(msg));
  };
  window.fetch=function(url,...args){
   if(url==='/api/health'){
    window.legacyProbe=true;
    return Promise.resolve(Response.json({ok:true,version:'1.25.0'}));
   }
   return request.call(this,url,...args);
  };
 })()`});
 await send('Page.navigate',{url:base+'/?project='+project.id+'#/page/doc'});
 await wait("document.querySelector('#join-form')");
 await evaluate(`{
  window.q=selector=>document.querySelector(selector);
  const form=q('#join-form');
  form.elements.role.value='editor';form.elements.role.dispatchEvent(new Event('change',{bubbles:true}));
  form.elements.password.value='shared-password';form.requestSubmit();
 }`);
 await wait("WenShu.state().status==='synced'&&!WenShu.state().projectOperationBusy");
 if(legacy)await wait('window.legacyProbe');
 return {read,errors,send,evaluate,wait,click};
}

async function addFlow({evaluate,wait,click}){
 await evaluate("location.hash='#/page/flow'");
 await click('[data-action=view-add]');
 await wait("q('[data-panel-form]')");
 await evaluate(`{
  const form=q('[data-panel-form]');
  form.elements.type.value='flow';
  form.requestSubmit();
 }`);
}

live('shared PDF block and seventh flow view survive server validation, linking and moving',async t=>{
 const tab=await shared(t),{read,errors,wait,click,evaluate}=tab;
 const release=await evaluate("WenShu.call('version.status',{})");
 assert.equal(release.state,'unverified');
 assert.equal(release.clientVersion,release.serviceVersion);
 assert.equal(release.installedVersion,release.serviceVersion);
 assert.equal((await evaluate("WenShu.call('archive.list',{})")).total,0);
 await click('[data-action=edit-page]');
 await click('[data-component-type=pdf]');
 await wait("q('.media-placeholder [data-media-block]')&&WenShu.state().status==='synced'");
 if(!await evaluate("!!q('#wiki-modal[open] #choose-media-file')"))await click('.media-placeholder [data-media-block]');
 await wait("q('#wiki-modal[open] #choose-media-file')");
 await evaluate(`{
  const dt=new DataTransfer(),input=q('#media-file');
  dt.items.add(new File([${JSON.stringify(makeAttachmentPdf(0,true))}],'说明.pdf',{type:'application/pdf'}));
  input.files=dt.files;
  input.dispatchEvent(new Event('change',{bubbles:true}));
 }`);
 await wait("q('[data-attachment-pdf-bookmarks] li li')&&WenShu.state().status==='synced'");
 const doc=(await read()).pages.find(page=>page.id==='doc');
 assert.equal(doc.blocks[0].type,'pdf');
 assert.equal(doc.blocks[0].url.endsWith('/assets/'+doc.blocks[0].assetId),true);
 await addFlow(tab);
 await click('[data-task=a] [data-flow-out]');
 await click('[data-task=b] [data-flow-in]');
 await wait("q('[data-from=a][data-to=b]')&&WenShu.state().status==='synced'");
 await evaluate("q('[data-task=a] [data-flow-move]').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}))");
 const table=async()=> (await read()).resources.find(item=>item.id==='source').smartTable.tables[0];
 for(let i=0;i<100;i++){
  if((await table()).views[6]?.options.flowPositions?.length)break;
  await new Promise(resolve=>setTimeout(resolve,40));
 }
 const saved=await table(),flow=saved.views[6];
 assert.equal(flow.type,'flow');
 assert.ok(flow.options.flowPositions?.some(point=>point.recordId==='a'));
 assert.deepEqual(saved.records[1].values[flow.options.flowFieldId],['a']);
 assert.deepEqual(errors,[]);
});

live('older service refuses only incompatible PDF and flow edits before sending, with one actionable notice',async t=>{
 const tab=await shared(t,{legacy:true}),{click,wait,evaluate,read,errors}=tab;
 await click('[data-action=edit-page]');
 await click('[data-component-type=pdf]');
 await click('[data-component-type=pdf]');
 await wait("q('#toast-region')?.textContent.includes('1.25.0')");
 assert.equal(await evaluate("document.querySelectorAll('#toast-region .toast.error').length"),1);
 assert.deepEqual(await evaluate('window.writes'),[]);
 await evaluate("WenShu.call('page.create',{id:'ordinary',title:'正常页面'},{expectedRevision:WenShu.state().revision})");
 await wait("window.writes.length===1&&WenShu.state().status==='synced'");
 assert.ok((await read()).pages.some(page=>page.id==='ordinary'));
 await addFlow(tab);
 await wait("q('[data-smart-status]')?.textContent.includes('1.25.0 不支持「智能表格流程图」')");
 assert.equal(await evaluate("!!q('[data-task=a]')"),true);
 assert.match(await evaluate("q('[data-smart-status]').textContent"),/草稿已保留/);
 assert.equal(await evaluate('window.writes.length'),1);
 assert.equal((await read()).resources[0].smartTable.tables[0].views.length,6);
 assert.deepEqual(errors,[]);
});
