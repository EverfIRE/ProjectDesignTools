import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createApp} from '../server/app.js';
import {launchChromium,connectCDP} from '../server/render-cdp.js';
import {parseStandaloneResourceFile} from '../public/resource-import.js';

const executable=process.env.WENSHU_TEST_BROWSER_PATH;
test('actual ordinary page converts a previewed independent copy and keeps the original editable source',{skip:!executable,timeout:90000},async t=>{
 const dataDir=await mkdtemp(path.join(tmpdir(),'wenshu-convert-app-')),app=await createApp({dataDir});let browser,cdp;
 t.after(async()=>{try{cdp?.close();await browser?.dispose();}finally{await app.close();await rm(dataDir,{recursive:true,force:true});}});
 browser=await launchChromium({executable});cdp=await connectCDP(browser.webSocketUrl,{timeoutMs:20000});
 const {targetId}=await cdp.send('Target.createTarget',{url:'about:blank'}),{sessionId}=await cdp.send('Target.attachToTarget',{targetId,flatten:true});
 const send=(method,params={})=>cdp.send(method,params,sessionId);
 const evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result.value;};
 const wait=condition=>evaluate(`new Promise((resolve,reject)=>{const start=Date.now();function poll(){try{if(${condition})return resolve(true);}catch{}if(Date.now()-start>20000)return reject(Error(${JSON.stringify(condition)}));setTimeout(poll,30);}poll();})`);
 const call=(action,args={},options={})=>evaluate(`WenShu.call(${JSON.stringify(action)},${JSON.stringify(args)},${JSON.stringify(options)})`);
 const mutation=async(action,args)=>call(action,args,{expectedRevision:(await evaluate('WenShu.state()')).revision});
 await send('Page.enable');await send('Runtime.enable');await send('Emulation.setDeviceMetricsOverride',{width:1600,height:1000,deviceScaleFactor:1,mobile:false});
 await send('Page.navigate',{url:`http://127.0.0.1:${app.port}/`});await wait('window.WenShu?.state().projectId');
 const book=JSON.parse(await readFile(new URL('../examples/views-demo.wenshu-sheet.json',import.meta.url),'utf8')).workbook;
 await mutation('resource.create',{id:'ordinary_source',type:'spreadsheet',name:'转换来源',workbook:book});
 await mutation('page.create',{id:'ordinary_page',kind:'spreadsheet',title:'普通表格转换来源',resourceId:'ordinary_source'});
 const before=(await call('project.get')).resources.find(r=>r.id==='ordinary_source');
 await evaluate(`location.hash='/page/ordinary_page'`);await wait('document.querySelector(".ws-editor [data-ws-action=convert-smart]")?.disabled===false');
 await evaluate('document.querySelector("[data-ws-action=convert-smart]").click()');await wait('document.querySelector(".sd-convert-dialog[open]")');
 await evaluate(`(()=>{const f=document.querySelector('.sd-convert-dialog form');f.elements.sheetId.value='tasks';f.elements.sheetId.dispatchEvent(new Event('change',{bubbles:true}));f.elements.legacyTableId.value='demo_tasks';f.elements.legacyTableId.dispatchEvent(new Event('change',{bubbles:true}));})()`);
 await wait('document.querySelector("[data-convert-confirm]")?.disabled===false');
 assert.match(await evaluate('document.querySelector("[data-convert-summary]").textContent'),/5 个字段.*5 条记录/);
 await evaluate('document.querySelector(".sd-convert-dialog form").requestSubmit()');await wait('!document.querySelector(".sd-convert-dialog")');
 const converted=await call('project.get'),resource=converted.resources.find(r=>r.type==='smartTable'),page=converted.pages.find(p=>p.kind==='smartTable'&&p.resourceId===resource.id);
 assert.ok(page);assert.equal(resource.smartTable.tables[0].records.length,5);assert.equal(Object.hasOwn(resource,'workbook'),false);
 assert.deepEqual(converted.resources.find(r=>r.id==='ordinary_source'),before);
 await evaluate(`document.activeElement?.blur();location.hash='/page/${page.id}'`);await wait('document.querySelector(".sd-editor input[data-cell-record]")');
 await evaluate(`(()=>{const input=document.querySelector('.sd-editor input[data-cell-record]');input.focus();input.value='独立副本中的新任务';input.dispatchEvent(new Event('input',{bubbles:true}));input.blur();})()`);
 await wait('document.querySelector("[data-smart-status]")?.textContent.includes("已保存")');
 const changed=await call('project.get');assert.deepEqual(changed.resources.find(r=>r.id==='ordinary_source'),before);assert.ok(changed.resources.find(r=>r.id===resource.id).smartTable.tables[0].records.some(r=>Object.values(r.values).includes('独立副本中的新任务')));

 const survey={version:1,activeSheet:'survey',sheets:[{id:'survey',name:'测量数据',rowCount:10,columnCount:4,cells:{
  A1:{value:'点位'},B1:{value:'经度'},C1:{value:'纬度'},
  A2:{value:'一号点'},B2:{value:121.4737},C2:{value:null,formula:'=30+1.2304'},
  A3:{value:'暂无记录'},A4:{value:'待修正'},B4:{value:181},C4:{value:31},
 }}]};
 await mutation('resource.create',{id:'survey_source',type:'spreadsheet',name:'测量数据',workbook:survey});
 await mutation('page.create',{id:'survey_page',kind:'spreadsheet',title:'测量数据',resourceId:'survey_source'});
 const originalSurvey=(await call('project.get')).resources.find(item=>item.id==='survey_source');
 await evaluate(`document.activeElement?.blur();location.hash='/page/survey_page'`);
 await wait('document.querySelector(".ws-editor [data-ws-action=convert-smart]")?.disabled===false');
 await evaluate(`document.querySelector(".ws-editor [data-ws-action=convert-smart]").click();
  window.conversionForm=()=>document.querySelector(".sd-convert-dialog form");
  window.setConversion=(name,value,event='change')=>{
   const input=conversionForm().elements.namedItem(name);
   if(input.type==='checkbox')input.checked=value;else input.value=value;
   input.dispatchEvent(new Event(event,{bubbles:true}));
  };`);
 await wait('document.querySelector("[data-convert-confirm]")?.disabled===false');
 assert.equal(await evaluate(`Boolean(conversionForm().elements.createLocation)`),false);
 await evaluate(`setConversion('range','A1:C3','input');`);
 await wait('document.querySelector("[data-convert-confirm]")?.disabled===false');
 await evaluate(`conversionForm().requestSubmit();`);
 await wait('!document.querySelector(".sd-convert-dialog")');
 const result=await call('project.get');
 assert.deepEqual(result.resources.find(item=>item.id==='survey_source'),originalSurvey);
 const mapped=result.resources.find(item=>item.type==='smartTable'&&item.id!==resource.id);
 const [measured]=mapped.smartTable.tables;
 assert.deepEqual(measured.fields.map(({title,type})=>[title,type]),[['点位','text'],['经度','number'],['纬度','number']]);
 assert.deepEqual(measured.records.map(record=>measured.fields.slice(1).map(field=>record.values[field.id])),[[121.4737,31.2304],[null,null]]);

 const demo=parseStandaloneResourceFile('smart-tasks.json',await readFile(new URL('../examples/smart-tasks.wenshu-smart-table.json',import.meta.url),'utf8'));
 await mutation('resource.create',{id:'smart_demo',type:'smartTable',name:demo.name,smartTable:demo.smartTable});await mutation('page.create',{id:'smart_demo_page',kind:'smartTable',title:demo.name,resourceId:'smart_demo'});
 await evaluate(`document.activeElement?.blur();location.hash='/page/smart_demo_page'`);await wait('document.querySelector("[data-select-view=view_kanban]")');
 if(process.env.WENSHU_SMART_APP_SCREENSHOT_DIR)await wait('document.querySelectorAll("#toast-region .toast").length===0');
 for(const type of ['grid','kanban','calendar','gantt','gallery','form']){
  await evaluate(`document.querySelector('[data-select-view=view_${type}]').click()`);assert.ok(await evaluate(`!!document.querySelector('[data-smart-${type}]')`));
  if(process.env.WENSHU_SMART_APP_SCREENSHOT_DIR){await mkdir(process.env.WENSHU_SMART_APP_SCREENSHOT_DIR,{recursive:true});const shot=await send('Page.captureScreenshot',{format:'png'});await writeFile(path.join(process.env.WENSHU_SMART_APP_SCREENSHOT_DIR,`wenshu-v117-${type}.png`),Buffer.from(shot.data,'base64'));}
 }
});
