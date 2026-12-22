import test from 'node:test';
import {useTestNickname} from './helpers/test-nickname.js';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createApp} from '../server/app.js';
import {launchChromium,connectCDP} from '../server/render-cdp.js';
const executable=process.env.WENSHU_TEST_BROWSER_PATH;

async function openSharedSmartEditor(t, smartTable, appOptions = {}) {
 const dataDir=await mkdtemp(path.join(tmpdir(),'wenshu-shared-smart-'));
 const app=await createApp({dataDir,...appOptions});
 let browser,cdp;
 t.after(async()=>{try{cdp?.close();await browser?.dispose();}finally{await app.close();await rm(dataDir,{recursive:true,force:true});}});
 const base=`http://127.0.0.1:${app.port}`;
 const time='2026-11-23T00:00:00.000Z';
 const created=await fetch(`${base}/api/projects`,{
  method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
   name:'智能表格验证',password:'shared-smart-editor',nickname:'编辑者',
   pages:[{id:'field_page',title:smartTable.tables[0].title,kind:'smartTable',resourceId:'field_resource',createdAt:time,updatedAt:time,blocks:[]}],
   resources:[{id:'field_resource',name:smartTable.tables[0].title,type:'smartTable',smartTable}],
  }),
 });
 const shared=await created.json();
 assert.equal(created.status,201,JSON.stringify(shared));
 async function durableDocument(){
  const response=await fetch(`${base}/api/projects/${shared.project.id}`,{headers:{Authorization:`Bearer ${shared.token}`}});
  assert.equal(response.status,200);
  return (await response.json()).project.resources.find(resource=>resource.id==='field_resource').smartTable;
 }

 browser=await launchChromium({executable});
 cdp=await connectCDP(browser.webSocketUrl,{timeoutMs:20000});
 const {targetId}=await cdp.send('Target.createTarget',{url:'about:blank'});
 const {sessionId}=await cdp.send('Target.attachToTarget',{targetId,flatten:true});
 const send=(method,params={})=>cdp.send(method,params,sessionId);
 async function evaluate(expression){
  const {result,exceptionDetails}=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
  if(exceptionDetails)throw Error(exceptionDetails.exception?.description||exceptionDetails.text);
  return result.value;
 }
 async function wait(condition){
  for(let attempt=0;attempt<240;attempt++){
   if(await evaluate(`Boolean(${condition})`))return;
   await new Promise(resolve=>setTimeout(resolve,25));
  }
  assert.fail(`智能表格未出现预期状态 ${condition}`);
 }
 async function click(selector){
  const point=await evaluate(`(()=>{
   const bounds=document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect();
   return bounds?.width&&bounds?.height?{x:bounds.left+bounds.width/2,y:bounds.top+bounds.height/2}:null;
  })()`);
  assert.ok(point,`找不到可点击控件 ${selector}`);
  await send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...point});
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...point});
 }
 async function reload(){
  await send('Page.enable');
  let stop,timer;
  const loaded=new Promise((resolve,reject)=>{
   stop=cdp.on('Page.loadEventFired',(_,id)=>{if(id===sessionId)resolve();});
   timer=setTimeout(()=>reject(Error('智能表格页面重新加载超时')),10000);
  });
  try{await Promise.all([send('Page.reload'),loaded]);}finally{stop();clearTimeout(timer);}
 }

 await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
 await useTestNickname(send,'验证编辑者');
 await send('Page.navigate',{url:`${base}/?project=${shared.project.id}#/page/field_page`});
 await wait('document.querySelector("#join-form")');
 await evaluate(`window.q=selector=>document.querySelector(selector)`);
 await evaluate(`(()=>{
  const form=q('#join-form'); form.elements.role.value='editor';
  form.elements.role.dispatchEvent(new Event('change',{bubbles:true}));
  form.elements.password.value='shared-smart-editor'; form.requestSubmit();
 })()`);
 await wait('window.WenShu?.state().writable && q(".sd-editor [data-smart-grid]") && !q("#wiki-modal").open');
 return {evaluate,wait,click,send,reload,durableDocument,base,shared};
}

test('smart table editor imports another project smart table as a saved independent copy', {
 skip:!executable, timeout:60000,
}, async t => {
 const target={version:1,activeTableId:'table_1',tables:[{
  id:'table_1',title:'现有记录',fields:[{id:'name',title:'名称',type:'text'}],
  records:[{id:'target_row',values:{name:'目标原有记录'}}],views:[{id:'grid',type:'grid',title:'表格',options:{}}],
 }]};
 const incoming=structuredClone(target);
 incoming.tables[0].title='导入记录';
 incoming.tables[0].records[0]={id:'source_row',values:{name:'来源记录'}};
 const {wait,click,evaluate,durableDocument,send}=await openSharedSmartEditor(t,target);
 const created=await evaluate(`WenShu.call('resource.create',${JSON.stringify({
  id:'import_source',name:'已创建智能表格',type:'smartTable',smartTable:incoming,
 })},{expectedRevision:WenShu.state().revision})`);
 assert.ok(created);
 await click('.sd-more-tools summary');
 await click('.sd-toolbar [data-action=import-smart-table]');
 await wait('q("[data-smart-import-picker] [data-resource-open=\\"resource:import_source\\"]")');
 assert.equal(await evaluate('q("[data-smart-import-picker] [data-resource-open=\\"resource:field_resource\\"]") !== null'),false);
 await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
 await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
 await wait('!q("[data-smart-import-picker]")');
 assert.equal((await durableDocument()).tables.length,1);
 await click('.sd-more-tools summary');
 await click('.sd-toolbar [data-action=import-smart-table]');
 await click('[data-smart-import-picker] [data-resource-open="resource:import_source"]');
 await wait('!q("[data-smart-import-picker]") && q(".sd-table-tabs [aria-current=true]")?.textContent.includes("导入记录")');
 let saved;
 for(let attempt=0;attempt<80;attempt++){
  saved=await durableDocument();
  if(saved.tables.length===2)break;
  await new Promise(resolve=>setTimeout(resolve,25));
 }
 assert.deepEqual(saved.tables.map(table=>table.records[0].values.name),['目标原有记录','来源记录']);
 assert.notEqual(saved.tables[1].id,saved.tables[0].id);
 const source=await evaluate(`WenShu.call('project.get').then(project=>project.resources.find(resource=>resource.id==='import_source').smartTable)`);
 assert.equal(source.tables.length,1);
 assert.equal(source.tables[0].id,'table_1');
 assert.equal(source.tables[0].records[0].values.name,'来源记录');
});

test('grouped add prefills the group, cell edits save automatically, and new views take their type name', {
 skip:!executable, timeout:60000,
}, async t => {
 const {wait,click,evaluate,durableDocument}=await openSharedSmartEditor(t,{
  version:1,activeTableId:'t',tables:[{id:'t',title:'分组编辑',fields:[
   {id:'title',title:'事项',type:'text'}, {id:'status',title:'状态',type:'select',options:['待处理','已处理']},
  ],records:[{id:'first',values:{title:'旧值',status:'待处理'}}],
  views:[{id:'grid',title:'表格',type:'grid',options:{groups:[{fieldId:'status',direction:'asc'}]}}]}],
 });
 await wait('q("[data-action=add-group-record]")');
 await click('[data-action=add-group-record]');
 await wait('q(".sd-record-detail [data-cell-field=title]")');
 const addedId=await evaluate('q(".sd-record-detail [data-cell-field=title]").dataset.cellRecord');
 await wait('q("[data-smart-status]").textContent === "已保存" && WenShu.state().revision >= 1');
 await click('.sd-record-detail [data-cell-field=title]');
 await evaluate('q(".sd-record-detail [data-cell-field=title]").value="无需手动保存";q(".sd-record-detail [data-cell-field=title]").dispatchEvent(new Event("input",{bubbles:true}));q(".sd-record-detail [data-cell-field=title]").blur()');
 await wait('q("[data-smart-status]").textContent === "已保存" && WenShu.state().revision >= 2');
 assert.deepEqual((await durableDocument()).tables[0].records.find(record=>record.id===addedId).values,
  {title:'无需手动保存',status:'待处理'});
 await click('[data-action=detail-close]');
 await click('[data-action=view-add]');
 await wait('q("[data-panel-form] [name=type]")');
 await evaluate('q("[data-panel-form] [name=type]").value="gallery";q("[data-panel-form]").requestSubmit()');
 await wait('q(".sd-view-heading h2").textContent === "画册" && q("[data-smart-status]").textContent === "已保存"');
 assert.equal((await durableDocument()).tables[0].views.at(-1).title,'画册');
});

test('right click opens at the pointer and leaves the next click available to the grid row reorder handle', {
 skip:!executable, timeout:60000,
}, async t => {
 const {evaluate,wait,send,durableDocument}=await openSharedSmartEditor(t,{
  version:1,activeTableId:'t',tables:[{id:'t',title:'顺序',fields:[{id:'title',title:'名称',type:'text'}],
   records:['first','second','third'].map(id=>({id,values:{title:id}})),views:[{id:'grid',title:'表格',type:'grid'}]}],
 });
 const left=await evaluate('q("[data-record-row=second] .sd-row-number").getBoundingClientRect().left');
 const top=await evaluate('q("[data-record-row=second] .sd-row-number").getBoundingClientRect().top');
 const point={x:left+8,y:top+8};
 for(const type of ['mousePressed','mouseReleased'])await send('Input.dispatchMouseEvent',{type,button:'right',clickCount:1,...point});
 await wait('q(".sd-floating-menu[aria-label=记录操作]")');
 const menu=await evaluate('q(".sd-floating-menu").getBoundingClientRect().toJSON()');
 assert.ok(Math.abs(menu.left-point.x)<3&&Math.abs(menu.top-point.y)<3,JSON.stringify({menu,point}));
 const first=await evaluate('q("[data-record-row=first] [data-record-order-drag]").getBoundingClientRect().toJSON()');
 const third=await evaluate('q("[data-record-row=third]").getBoundingClientRect().toJSON()');
 const x=first.left+first.width/2,y=first.top+first.height/2,dest=third.bottom-3;
 await send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',buttons:1,clickCount:1,x,y});
 assert.equal(await evaluate('Boolean(q(".sd-floating-menu[aria-label=记录操作]"))'),false);
 for(const yy of [y+10,third.top+4,dest])await send('Input.dispatchMouseEvent',{type:'mouseMoved',button:'left',buttons:1,x,y:yy});
 await send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,x,y:dest});
 await wait('[...document.querySelectorAll("[data-record-row]")].map(row=>row.dataset.recordRow).join() === "second,third,first" && q("[data-smart-status]").textContent === "已保存"');
 assert.deepEqual((await durableDocument()).tables[0].records.map(record=>record.id),['second','third','first']);
});

test('a password-protected project configures and displays automatic reminders without WPS', {
 skip:!executable, timeout:60000,
},async t=>{
 const {evaluate,wait,click,durableDocument,base,shared}=await openSharedSmartEditor(t,{
  version:1,activeTableId:'t',tables:[{id:'t',title:'合成提醒表',fields:[
   {id:'title',title:'事项',type:'text'}, {id:'deadline',title:'日期',type:'date'},
  ],records:[{id:'first',values:{title:'合成记录',deadline:'2026-11-24'}}],views:[{id:'grid',title:'表格',type:'grid'}]}],
 }, {wpsOAuthClient:undefined,automationTickMs:0});
 await click('[data-action=field-menu][data-field-id=deadline]');
 await wait('q("[data-menu-choice=date-reminder-updated]")');
 await click('[data-menu-choice=date-reminder-updated]');
 await wait('q("[data-date-reminder-quick]")?.textContent.includes("项目收件箱")');
 assert.equal(await evaluate('q("[data-automation-fields=recipients]")'),null);
 await click('[data-panel-form] [type=submit]');
 await wait('q("[data-record-row=first] [data-automation-status=active]")');
 await wait('WenShu.state().revision === 1');
 const before=await durableDocument();
 assert.deepEqual(before.tables[0].fields.find(field=>field.type==='automation').automationSettings,
  {trigger:'updated',triggerFieldId:'deadline',enabled:true});
 await click('[data-smart-notifications-open]');
 await wait('q("[data-smart-notifications-status]")?.textContent === "暂无通知"');
 assert.equal(await evaluate('q("[data-smart-notifications-pane]").getAttribute("aria-label")'),'项目收件箱');
 const after=structuredClone(before);
 after.tables[0].records[0].values.deadline='2026-11-25';
 const saved=await fetch(`${base}/api/v1/projects/${shared.project.id}/operations`,{
  method:'POST',headers:{Authorization:`Bearer ${shared.token}`,'Content-Type':'application/json'},
  body:JSON.stringify({requestId:'ordinary_reminder_change',expectedRevision:1,
   ops:[{kind:'resource:update',resourceId:'field_resource',patch:{smartTable:after},expected:{smartTable:before}}]}),
 });
 assert.equal(saved.status,200,await saved.text());
 await wait('q("[data-smart-notification-id]")?.textContent.includes("合成记录")');
 assert.equal(await evaluate('q("[data-smart-notifications-count]").textContent'),'1');
 await click('[data-smart-notification-mark-read]');
 await wait('q("[data-smart-notification-id]") && !q("[data-smart-notification-id]").hasAttribute("data-unread")');
});

test('shared delayed button shows both server writes and the completed run in Chrome', {
 skip:!executable, timeout:60000,
},async t=>{
 const {wait,click,durableDocument}=await openSharedSmartEditor(t,{
  version:1,activeTableId:'t',tables:[{id:'t',title:'合成延迟验收',fields:[
   {id:'title',title:'文本',type:'text'},
   {id:'button',title:'处理',type:'button',buttonSettings:{label:'处理',color:'blue',successMessage:'合成流程完成',action:{
    type:'sequence',steps:[
     {type:'updateRecord',fieldId:'title',value:'等待期间可见'},
     {type:'delay',seconds:2},
     {type:'updateRecord',fieldId:'title',value:'等待后完成'},
    ],
   }}},
  ],records:[{id:'first',values:{title:'初始记录'}}],views:[{id:'grid',title:'表格',type:'grid'}]}],
 });
 const row='[data-record-row=first]';
 const title=`${row} [data-cell-field=title]`;
 await click(`${row} [data-button-field-id=button]`);
 await wait(`q('${title}')?.value === '等待期间可见'`);
 assert.equal((await durableDocument()).tables[0].records[0].values.title,'等待期间可见');
 await wait(`q('${title}')?.value === '等待后完成'`);
 await wait("q('.typed-page-notice').textContent.includes('合成流程完成')");
 assert.equal((await durableDocument()).tables[0].records[0].values.title,'等待后完成');
});

test('shared workday calendar confirms and reloads independently of the formula draft', {
 skip:!executable, timeout:60000,
}, async t=>{
 const exceptions = { workdays: ['2026-11-21'], restDays: ['2026-11-23'] };
 const calendar = { statutoryHolidays: false, weekendDays: [0, 5, 6], ...exceptions };
 const formula = '=NETWORKDAYS.PLUS([@date],[@date])';
 const { evaluate, wait, click, reload, durableDocument } = await openSharedSmartEditor(t, {
  version: 1, activeTableId: 'schedule',
  workdayCalendar: { statutoryHolidays: true, weekendDays: [0, 6], ...exceptions },
  tables: [{
   id: 'schedule', title: '工作日验证',
   fields: [{ id: 'title', title: '任务', type: 'text' }, { id: 'date', title: '日期', type: 'date',
    dateFormat: { pattern: 'YYYY/MM/DD', showTime: false, showWeekday: false, markRestDays: true } },
    { id: 'result', title: '工作日', type: 'formula', formula }],
   records: [{ id: 'friday', values: { title: '合成记录', date: '2026-11-20' } }],
   views: [{ id: 'grid', title: '表格', type: 'grid' }],
  }],
 });
 const value = '[data-record-row=friday] td:last-child .sd-cell-value';
 const dialog = 'dialog[data-workday-calendar][open]';
 const markedDays = async () => {
  const picker = '[data-date-picker]';
  const read = days => evaluate(`(${JSON.stringify(days)}).map(day =>
    document.querySelector('[data-date-picker] [data-date-day="' + day + '"]').getAttribute('data-rest-day'))`);
  await click('[data-record-row=friday] [data-date-picker-open]');
  await wait(`document.querySelector(${JSON.stringify(picker)})`);
  const november = await read(['2026-11-20', '2026-11-21', '2026-11-22', '2026-11-23']);
  await click(`${picker} [data-date-shift="-1"]`);
  const october = await read(['2026-10-01', '2026-10-10']);
  await click(`${picker} [data-date-picker-cancel]`);
  return [...november, ...october];
 };
 const openCalendar = async () => {
  await click('th[data-field-id=result] [data-action=field-edit]');
  await wait('document.querySelector("[data-formula-edit]")?.getClientRects().length');
  await click('[data-formula-edit]');
  await evaluate(`(() => {
   const search = document.querySelector('[data-formula-search]');
   search.value = 'networkdays.plus';
   search.dispatchEvent(new Event('input', { bubbles:true }));
  })()`);
  await click('[data-workday-calendar-open]');
  await wait(`document.querySelector(${JSON.stringify(dialog)})`);
 };
 assert.equal(await evaluate(`document.querySelector(${JSON.stringify(value)}).textContent.trim()`), '1');
 assert.deepEqual(await markedDays(), [null, null, 'weekend', 'custom', 'holiday', null]);
 await openCalendar();
 await click(`${dialog} [data-workday-cancel]`);
 await evaluate(`(() => {
  const textarea = document.querySelector('[data-formula-expression]');
  textarea.value += ' + 20';
  textarea.dispatchEvent(new Event('input', { bubbles:true }));
 })()`);
 await click('[data-workday-calendar-open]');
 await click(`${dialog} [data-workday-statutory]`);
 await click(`${dialog} [data-workday-weekdays] input[value="5"]`);
 await click(`${dialog} [data-workday-confirm]`);
 await wait(`!document.querySelector(${JSON.stringify(dialog)})`);
 const stored = await durableDocument();
 assert.deepEqual(stored.workdayCalendar, calendar);
 assert.equal(stored.tables[0].fields[2].formula, formula);
 assert.ok((await evaluate(`document.querySelector('[data-formula-expression]').value`)).endsWith(' + 20'));

 await click('[data-formula-cancel]');
 await click('[data-panel-form] footer [data-action="panel-cancel"]');
 assert.deepEqual(await markedDays(), ['weekend', null, 'weekend', 'custom', null, 'weekend']);
 await reload();
 await wait(`document.querySelector(${JSON.stringify(value)})?.textContent.trim() === "0"`);
 assert.deepEqual(await markedDays(), ['weekend', null, 'weekend', 'custom', null, 'weekend']);
 await openCalendar();
 assert.deepEqual(await evaluate(`[
  document.querySelector('[data-workday-statutory]').checked,
  document.querySelector('[data-workday-weekdays] input[value="5"]').checked,
  document.querySelector('[data-formula-expression]').value.endsWith(' + 20'),
 ]`), [false, true, false]);
});

test('shared specified date minutes persist through project save and reload', {
 skip:!executable, timeout:60000,
}, async t=>{
 const date = '2026-11-24';
 const { evaluate, wait, click, reload, durableDocument } = await openSharedSmartEditor(t, {
  version: 1, activeTableId: 'schedule', tables: [{
   id: 'schedule', title: '时分筛选',
   fields: [
    { id: 'title', title: '任务', type: 'text' },
    { id: 'date', title: '日期', type: 'date', dateFormat: { pattern: 'YYYY/MM/DD', showWeekday: false, showTime: true } },
   ],
   records: [['first', '09:01:01'], ['last', '09:01:59'], ['outside', '09:02:00']]
    .map(([id, time]) => ({ id, values: { title: id, date: `${date}T${time}` } })),
   views: [{ id: 'grid', title: '表格', type: 'grid' }],
  }],
 });
 const dialog = 'dialog[data-date-values-dialog][open]';
 const rows = `Array.from(document.querySelectorAll('.sd-editor [data-record-row]'), row => row.dataset.recordRow)`;
 const openFilters = async () => {
  await click('.sd-editor [data-action=filters]');
  await wait('document.querySelector("[data-panel-form]")');
 };
 await openFilters();
 await click('[data-panel-form] [data-action=add-rule]');
 await evaluate(`(() => {
  for (const [name, value] of [['fieldId', 'date'], ['operator', 'dateValues']]) {
   const input = q('[data-panel-form] [name="' + name + '"]');
   input.value = value;
   input.dispatchEvent(new Event('change', { bubbles:true }));
  }
 })()`);
 await click('[data-panel-form] [data-date-values-open]');
 await wait(`q(${JSON.stringify(dialog)})`);
 for (const key of ['2026', '2026-11', date, date + 'T09']) {
  await click(`${dialog} [data-date-values-expand="${key}"]`);
 }
 const minute = `${dialog} [data-date-values-check="${date}T09:01"]`;
 await click(minute);
 await click(`${dialog} [data-date-values-confirm]`);
 await click('[data-panel-form] footer button[type=submit]');
 await wait(`!q('[data-panel-form]') && ${rows}.length === 2`);
 assert.deepEqual(await evaluate(rows), ['first', 'last']);
 await wait('q(".sd-editor [data-smart-status]")?.textContent.includes("已保存")');
 const saved = [{ fieldId: 'date', operator: 'dateValues', value: { dates: [date + 'T09:01'], includeEmpty: false } }];
 assert.deepEqual((await durableDocument()).tables[0].views[0].options.filters, saved);
 await reload();
 await wait(`${rows}.length === 2`);
 assert.deepEqual(await evaluate(rows), ['first', 'last']);
 await openFilters();
 assert.match(await evaluate(`document.querySelector('[data-panel-form] [data-date-values-open]').textContent`), /9时1分/u);
});

test('old location cells reopen and save as ordinary text without map controls', {
 skip:!executable, timeout:60000,
}, async t=>{
 const table = { id:'sites', title:'历史地点', fields:[
   {id:'title', title:'任务', type:'text'},
   {id:'where', title:'旧地点', type:'location'},
 ], records:[{id:'sample', values:{title:'合成记录', where:{latitude:31.2345678, longitude:121.5432109, address:'合成地点'}}}],
 views:[{id:'grid', title:'表格', type:'grid'}] };
 const {evaluate,wait,click,send,reload,durableDocument,base,shared}=await openSharedSmartEditor(t,
   {version:1,activeTableId:table.id,tables:[table]});
 const field='textarea[data-cell-record=sample][data-cell-field=where]';
 await wait(`q('${field}')?.value === '合成地点 · 31.2345678, 121.5432109'`);
 assert.equal(await evaluate('Boolean(q("[data-location-control]"))'),false);
 await click(field);
 await evaluate('document.activeElement.select()');
 await send('Input.insertText',{text:'合成地点已核对'});
 await evaluate('document.activeElement.blur()');
 await wait('q("[data-smart-status]")?.textContent.includes("已保存")');
 const [saved]=(await durableDocument()).tables;
 assert.deepEqual(saved.fields[1], {id:'where',title:'旧地点',type:'longText'});
 assert.equal(saved.records[0].values.where,'合成地点已核对');
 await reload();
 await wait(`document.querySelector('${field}')?.value === '合成地点已核对'`);
 for (const path of ['/api/local/smart-location/search', `/api/projects/${shared.project.id}/smart-location/reverse`,
   '/smart-document-location-controls.js', '/vendor/leaflet/leaflet.js']) {
  assert.equal((await fetch(base + path)).status,404,path);
 }
});

test('grid field manager auto-saves colors and visibility and stages active typing until completion', {
 skip:!executable, timeout:60000,
}, async t=>{
 const records=Array.from({length:10},(_,index)=>({id:`row_${index}`,values:{title:`样例 ${index+1}`,status:'待处理'}}));
 const {evaluate,wait,click,send,durableDocument}=await openSharedSmartEditor(t,{version:1,activeTableId:'t',tables:[{
  id:'t',title:'待处理表',fields:[{id:'title',title:'标题',type:'text'},{id:'status',title:'状态',type:'text'}],records,
  views:[{id:'grid',title:'表格',type:'grid',options:{fieldGroups:[{id:'tracking',title:'追踪',fieldIds:['status']}]}},
   {id:'other',title:'另一视图',type:'grid',options:{}}],
 }]});
 const durableTable=async()=> (await durableDocument()).tables[0];
 const manager='.smart-field-popover';
 const visibility='[data-managed-field=status] [data-field-visible]';
 const groupToggle='[data-managed-field-group=tracking] [data-action=field-group-toggle]';
 const palette='.sd-header-color-popover';
 const edited='[data-record-row=row_7] [data-cell-field=title]';
 async function chooseTitleColor(button, colorIndex){
  await click(button);
  await wait(`q(${JSON.stringify(palette)})`);
  assert.equal(await evaluate('!!q(".sd-panel-shade")'),false);
  const buttonSelector=`${palette} [data-header-color^="#"]`;
  const color=await evaluate(`[...document.querySelectorAll(${JSON.stringify(buttonSelector)})][${colorIndex}]?.dataset.headerColor`);
  assert.match(color,/^#[0-9a-f]{6}$/i);
  await click(`${palette} [data-header-color="${color}"]`);
  await wait(`!q(${JSON.stringify(palette)}) && q(${JSON.stringify(manager)})`);
  return color;
 }
 await click('.sd-toolbar [data-action=fields]');
 await wait(`q(${JSON.stringify(manager)})`);
 const fieldColor=await chooseTitleColor('[data-action=field-header-color][data-field-id=status]',0);
 await wait('q("th[data-field-id=status][data-header-colored]")');
 const groupColor=await chooseTitleColor('[data-action=field-header-color][data-field-group-id=tracking]',1);
 await wait('q("[data-smart-status]")?.textContent.includes("已保存")');
 const local=await durableTable();
 assert.equal(local.views[0].options.headerColors.status,fieldColor);
 assert.equal(local.views[0].options.fieldGroups[0].headerColor,groupColor);
 await click(visibility);
 await wait('!q("th[data-field-id=status]")');
 assert.equal(await evaluate(`q(${JSON.stringify(visibility)}).getAttribute('aria-pressed')`),'false');
 assert.equal(await evaluate(`!!q(${JSON.stringify(manager)}) && !q(${JSON.stringify(manager+' [type=submit]')})`),true);
 await click(groupToggle);
 assert.equal(await evaluate(`q(${JSON.stringify(groupToggle)}).getAttribute('aria-expanded')`),'false');
 await wait('q("[data-smart-status]")?.textContent.includes("已保存")');
 assert.deepEqual((await durableTable()).views[0].options.hiddenFieldIds,['status']);
 assert.equal((await durableTable()).views[0].options.fieldGroups[0].collapsed,true);

 await click(edited);
 assert.equal(await evaluate(`!q(${JSON.stringify(manager)}) && document.activeElement===q(${JSON.stringify(edited)})`),true,
  'an outside click dismisses the manager and reaches the intended grid input');
 await evaluate('document.activeElement.select()');
 await send('Input.insertText',{text:'浮层关闭后可继续录入'});
 assert.equal((await durableTable()).records[7].values.title,'样例 8');
 await evaluate('document.activeElement.blur()');
 await wait('q("[data-smart-status]")?.textContent.includes("已保存")');
 const saved=await durableTable();
 assert.deepEqual(saved.views[0].options.hiddenFieldIds,['status']);
 assert.deepEqual(saved.views[0].options.headerColors,{status:fieldColor});
 assert.deepEqual(saved.views[0].options.fieldGroups,[{id:'tracking',title:'追踪',fieldIds:['status'],collapsed:true,headerColor:groupColor}]);
 assert.deepEqual(saved.views[1].options.hiddenFieldIds??[],[],'visibility is scoped to the current view');
 assert.equal(saved.views[1].options.headerColors,undefined);
 assert.equal(saved.views[1].options.fieldGroups,undefined);
 assert.equal(saved.records[7].values.title,'浮层关闭后可继续录入');
 await evaluate('location.hash="/home"');
 await wait('!q(".sd-editor")');
 await evaluate('location.hash="/page/field_page"');
 await wait(`q(${JSON.stringify(edited)})?.value==='浮层关闭后可继续录入'`);
 assert.equal(await evaluate('!!q("th[data-field-id=status]")'),false);
});

test('a shared button flow stays inactive until field confirmation and creates one durable record in the selected table', {
 skip:!executable, timeout:60000,
}, async t=>{
 const action={type:'addRecord',tableId:'archive',updates:[{fieldId:'task',sourceFieldId:'title'}]};
 const {evaluate,wait,click,durableDocument}=await openSharedSmartEditor(t,{version:1,activeTableId:'t',tables:[{
  id:'t',title:'待归档',fields:[{id:'title',title:'标题',type:'text'},{id:'send',title:'归档',type:'button',buttonSettings:{
   label:'归档',color:'teal',successMessage:'归档成功',action,enabled:false,
  }}],records:[{id:'source',values:{title:'测试事项'}}],views:[{id:'grid',title:'数据',type:'grid'}],
 },{
  id:'archive',title:'归档表',fields:[{id:'task',title:'事项',type:'text',required:true},
   {id:'status',title:'状态',type:'text',defaultValue:'已归档'}],records:[],views:[{id:'grid',title:'归档',type:'grid'}],
 }]});
 const run='[data-record-row=source] [data-smart-button]';
 const actionSettings=async()=> (await durableDocument()).tables[0].fields.find(field=>field.id==='send').buttonSettings;
 assert.equal(await evaluate(`q(${JSON.stringify(run)}).disabled`),true);
 await click('th [data-action=field-edit][data-field-id=send]');
 await wait('q("[data-button-flow-open]")');
 await click('[data-button-flow-open]');
 await wait('q("dialog[data-button-flow-dialog][open]")');
 await click('[data-button-flow-enable]');
 await wait('!q("dialog[data-button-flow-dialog][open]")');
 assert.equal(await evaluate(`q(${JSON.stringify(run)}).disabled`),true);
 assert.equal((await actionSettings()).enabled,false);

 await evaluate('q("[data-panel-form]").requestSubmit()');
 await wait(`!q(".sd-panel-shade") && !q(${JSON.stringify(run)}).disabled`);
 assert.equal((await actionSettings()).enabled,false,'outer edit is a local draft until shared save');
 await wait('q("[data-smart-status]")?.textContent.includes("已保存")');
 assert.equal((await actionSettings()).enabled,undefined);
 assert.deepEqual((await actionSettings()).action,action);

 await click(run);
 await wait('q("[data-smart-status]")?.textContent.includes("归档成功")');
 const [source,destination]=(await durableDocument()).tables;
 assert.equal(source.records.length,1);
 assert.equal(source.records[0].values.title,'测试事项');
 assert.equal(destination.records.length,1);
 assert.deepEqual(destination.records[0].values,{task:'测试事项',status:'已归档'});
 assert.equal(destination.records[0].createdBy,'验证编辑者');
});

test('a conditional shared button saves ordered outputs together and leaves both tables untouched on rejection', {
 skip:!executable, timeout:60000,
}, async t=>{
 const action={type:'sequence',steps:[
  {type:'updateRecord',fieldId:'amount',value:9},
  {type:'updateRecord',styles:[{fieldId:'amount',fillColor:'#bbddee'},{fieldId:'title',textColor:'#960020'}]},
  {type:'addRecord',tableId:'archive',updates:[
   {fieldId:'task',sourceFieldId:'title'},{fieldId:'amount',sourceFieldId:'amount',sourceStep:3},
   {fieldId:'original',sourceFieldId:'amount'},
  ]},
  {type:'updateRecord',fieldId:'amount',value:8},
 ]};
 const conditions=[{fieldId:'amount',operator:'gte',value:3},{fieldId:'title',operator:'startsWith',value:'允许'}];
 const {evaluate,wait,click,durableDocument}=await openSharedSmartEditor(t,{version:1,activeTableId:'t',tables:[{
  id:'t',title:'待归档',fields:[{id:'title',title:'标题',type:'text'},{id:'amount',title:'数量',type:'number'},
   {id:'send',title:'归档',type:'button',buttonSettings:{label:'归档',color:'teal',successMessage:'流程完成',action,conditions}}],
  records:[{id:'denied',values:{title:'未授权',amount:5}},{id:'invalid',values:{title:'允许但超限',amount:12}},{id:'success',values:{title:'允许归档',amount:5}}],
  views:[{id:'grid',title:'数据',type:'grid'}],
 },{
  id:'archive',title:'归档表',fields:[{id:'task',title:'事项',type:'text',required:true},
   {id:'amount',title:'归档数量',type:'number'},
   {id:'original',title:'原始数量',type:'number',numericRange:{kind:'between',min:0,max:10}}],
  records:[],views:[{id:'grid',title:'归档',type:'grid'}],
 }]});
 const clickRecord=id=>click(`[data-record-row=${id}] [data-smart-button]`);
 const status='q("[data-smart-status]")?.textContent';
 const initial=await durableDocument();
 const revision=await evaluate('WenShu.state().revision');
 await clickRecord('denied');
 await wait(`${status}.includes("当前记录未符合点击按钮的条件")`);
 await clickRecord('invalid');
 await wait(`${status}.includes("0") && ${status}.includes("10")`);
 assert.equal(await evaluate('q("[data-cell-record=invalid][data-cell-field=amount]").value'),'12');
 assert.deepEqual(await durableDocument(),initial);
 assert.equal(await evaluate('WenShu.state().revision'),revision);

 await clickRecord('success');
 await wait(`${status}.includes("已执行 4 个步骤") && ${status}.includes("流程完成")`);
 const [source,destination]=(await durableDocument()).tables;
 assert.deepEqual(source.records.map(record=>record.values.amount),[5,12,8]);
 assert.deepEqual(source.records.map(record=>record.cellStyles),[undefined,undefined,{
  amount:{fillColor:'#bbddee'},title:{textColor:'#960020'},
 }]);
 assert.equal(source.records[2].updatedBy,'验证编辑者');
 assert.equal(destination.records.length,1);
 assert.deepEqual(destination.records[0].values,{task:'允许归档',amount:9,original:5});
 assert.equal(destination.records[0].createdAt,source.records[2].updatedAt);
 assert.equal(destination.records[0].createdBy,'验证编辑者');
});

test('shared button modification scopes target the prior inserted row, matching rows and the whole table', {
 skip:!executable,timeout:60000,
}, async t=>{
 const action={type:'sequence',steps:[
  {type:'addRecord',tableId:'archive',updates:[{fieldId:'title',sourceFieldId:'title'},{fieldId:'amount',value:1}]},
  {type:'updateRecord',tableId:'archive',scope:{type:'step',sourceStep:2},updates:[{fieldId:'amount',value:4}]},
  {type:'updateRecord',tableId:'archive',scope:{type:'matching',conditions:[{fieldId:'amount',operator:'gte',value:4}]},
   updates:[{fieldId:'state',value:'已复核'}]},
  {type:'updateRecord',tableId:'archive',scope:{type:'all'},updates:[{fieldId:'note',value:'本次归档'}]},
 ]};
 const {wait,click,durableDocument}=await openSharedSmartEditor(t,{version:1,activeTableId:'t',tables:[{
  id:'t',title:'任务',fields:[{id:'title',title:'标题',type:'text'},
   {id:'button',title:'确认',type:'button',buttonSettings:{label:'确认',color:'teal',successMessage:'处理完成',action}}],
  records:[{id:'input',values:{title:'新任务'}}],views:[{id:'grid',title:'任务',type:'grid'}],
 },{
  id:'archive',title:'归档',fields:[{id:'title',title:'标题',type:'text'},{id:'amount',title:'数量',type:'number'},
   {id:'state',title:'状态',type:'text',defaultValue:'待复核'},{id:'note',title:'备注',type:'text'}],
  records:[{id:'small',values:{title:'旧任务一',amount:1,state:'待复核'}},{id:'large',values:{title:'旧任务二',amount:7,state:'待复核'}}],
  views:[{id:'grid',title:'归档',type:'grid',options:{filters:[{fieldId:'amount',operator:'gte',value:7}]}}],
 }]});
 await click('[data-record-row=input] [data-smart-button]');
 await wait('q("[data-smart-status]")?.textContent.includes("已执行 4 个步骤") && q("[data-smart-status]")?.textContent.includes("处理完成")');
 const [source,destination]=(await durableDocument()).tables;
 assert.deepEqual(source.fields.find(field=>field.id==='button').buttonSettings.action,action);
 assert.deepEqual(destination.records.map(record=>record.values),[
  {title:'旧任务一',amount:1,state:'待复核',note:'本次归档'},
  {title:'旧任务二',amount:7,state:'已复核',note:'本次归档'},
  {title:'新任务',amount:4,state:'已复核',note:'本次归档'},
 ]);
 assert.deepEqual(new Set(destination.records.map(record=>record.updatedBy)),new Set(['验证编辑者']));
});

test('shared Find uses a prior field to select records and preserves earlier updates on an empty stop', {
 skip:!executable,timeout:60000,
}, async t=>{
 const find={type:'findRecords',tableId:'archive',scope:{type:'matching',conditions:[{fieldId:'state',operator:'eq',value:'待复核'}]},
  fieldIds:['title'],onEmpty:'continue'};
 const byTask={...find,scope:{type:'matching',conditions:[...find.scope.conditions,
  {fieldId:'task',operator:'eq',sourceFieldId:'title',sourceStep:2},
 ]}};
 const action={type:'sequence',steps:[
  {type:'findRecords',tableId:'t',scope:{type:'trigger'},fieldIds:['title'],onEmpty:'continue'},
  byTask,
  {type:'updateRecord',tableId:'archive',scope:{type:'step',sourceStep:3},updates:[{fieldId:'state',value:'已复核'}]},
  {...byTask,onEmpty:'stop'},
  {type:'addRecord',tableId:'archive',updates:[{fieldId:'title',value:'不应创建'}]},
 ]};
 const {evaluate,wait,click,durableDocument}=await openSharedSmartEditor(t,{version:1,activeTableId:'t',tables:[{
  id:'t',title:'任务',fields:[{id:'title',title:'标题',type:'text'},
   {id:'inspect',title:'查找',type:'button',buttonSettings:{label:'查找',color:'teal',successMessage:'查找完成',action:find}},
   {id:'approve',title:'复核',type:'button',buttonSettings:{label:'复核',color:'teal',successMessage:'全部执行完成',action}}],
  records:[{id:'input',values:{title:'任务甲'}}],views:[{id:'grid',title:'任务',type:'grid'}],
 },{
  id:'archive',title:'归档',fields:[{id:'title',title:'标题',type:'text'},{id:'state',title:'状态',type:'text'},
   {id:'task',title:'所属任务',type:'text'}],
  records:[{id:'first',values:{title:'待处理一',state:'待复核',task:'任务甲'}},{id:'second',values:{title:'待处理二',state:'待复核',task:'任务甲'}},
   {id:'other',values:{title:'其他任务项',state:'待复核',task:'任务乙'}},{id:'done',values:{title:'已结案项',state:'已结案',task:'任务甲'}}],
  views:[{id:'grid',title:'归档',type:'grid',options:{filters:[{fieldId:'title',operator:'eq',value:'待处理一'}]}}],
 }]});
 const status='q("[data-smart-status]")?.textContent';
 const initial=await durableDocument();
 const revision=await evaluate('WenShu.state().revision');
 await click('[data-record-row=input] [data-smart-button][data-button-field-id=inspect]');
 await wait(`${status}.includes("找到 3 条记录")`);
 assert.equal(await evaluate(`${status}.includes("查找完成")`),true);
 assert.equal(await evaluate('WenShu.state().revision'),revision);
 assert.deepEqual(await durableDocument(),initial);

 await click('[data-record-row=input] [data-smart-button][data-button-field-id=approve]');
 await wait(`${status}.includes("未找到记录，流程已终止") && ${status}.includes("已保存")`);
 assert.equal(await evaluate(`${status}.includes("全部执行完成")`),false);
 const [source,destination]=(await durableDocument()).tables;
 assert.deepEqual(source.fields.find(field=>field.id==='approve').buttonSettings.action,action);
 assert.deepEqual(destination.records.map(record=>record.values.state),['已复核','已复核','待复核','已结案']);
 assert.deepEqual(destination.records.slice(0,2).map(record=>record.updatedBy),['验证编辑者','验证编辑者']);
});

test('a procurement button appends matching parts and updates just those new rows in the shared project', {
 skip:!executable,timeout:60000,
}, async t=>{
 const grid=[{id:'grid',title:'数据',type:'grid'}];
 const action={type:'sequence',steps:[
  {type:'findRecords',tableId:'orders',scope:{type:'trigger'},fieldIds:['order','supplier'],onEmpty:'stop'},
  {type:'findRecords',tableId:'needs',scope:{type:'matching',conditions:[
   {fieldId:'order',operator:'eq',sourceFieldId:'order',sourceStep:2},
  ]},fieldIds:['part','quantity'],onEmpty:'stop'},
  {type:'addRecord',tableId:'details',updates:[
   {fieldId:'order',sourceFieldId:'order',sourceStep:2},
   {fieldId:'part',sourceFieldId:'part',sourceStep:3},
   {fieldId:'quantity',sourceFieldId:'quantity',sourceStep:3},
  ]},
  {type:'findRecords',tableId:'details',scope:{type:'step',sourceStep:4},fieldIds:['part'],onEmpty:'stop'},
  {type:'updateRecord',tableId:'details',scope:{type:'step',sourceStep:5},updates:[
   {fieldId:'order',sourceFieldId:'order',sourceStep:2},
   {fieldId:'supplier',sourceFieldId:'supplier',sourceStep:2},
  ]},
 ]};
 const parts=[
  {id:'bolt',values:{order:'PO-001',part:'螺栓',quantity:6}},
  {id:'cable',values:{order:'PO-002',part:'电缆',quantity:4}},
  {id:'panel',values:{order:'PO-001',part:'面板',quantity:8}},
 ];
 const {wait,click,durableDocument}=await openSharedSmartEditor(t,{version:1,activeTableId:'orders',tables:[{
  id:'orders',title:'采购订单汇总',fields:[
   {id:'order',title:'采购单号',type:'text'},{id:'supplier',title:'供应商',type:'text'},
   {id:'generate',title:'生成明细',type:'button',buttonSettings:{label:'生成明细',color:'teal',successMessage:'明细已生成',action}},
  ],records:[{id:'purchase',values:{order:'PO-001',supplier:'供应商甲'}}],views:grid,
 },{
  id:'needs',title:'物料需求',fields:[
   {id:'order',title:'采购单号',type:'text'},{id:'part',title:'物料',type:'text'},{id:'quantity',title:'数量',type:'number'},
  ],records:parts,views:grid,
 },{
  id:'details',title:'采购订单明细',fields:[
   {id:'part',title:'物料',type:'text',required:true},{id:'quantity',title:'数量',type:'number'},
   {id:'order',title:'采购单号',type:'text'},{id:'supplier',title:'供应商',type:'text'},
   {id:'state',title:'状态',type:'text',defaultValue:'待确认'},
  ],records:[{id:'old',values:{part:'旧螺栓',quantity:2,order:'PO-001',state:'旧记录'},createdBy:'原编辑者'}],views:grid,
 }]});
 const initial=await durableDocument();
 await click('[data-record-row=purchase] [data-smart-button][data-button-field-id=generate]');
 await wait('q("[data-smart-status]")?.textContent.includes("已执行 5 个步骤") && q("[data-smart-status]")?.textContent.includes("明细已生成")');
 const saved=await durableDocument();
 assert.deepEqual(saved.tables.slice(0,2),initial.tables.slice(0,2));
 const [existing,...created]=saved.tables[2].records;
 assert.deepEqual(existing,initial.tables[2].records[0]);
 assert.deepEqual(created.map(record=>record.values),[
  {part:'螺栓',quantity:6,order:'PO-001',supplier:'供应商甲',state:'待确认'},
  {part:'面板',quantity:8,order:'PO-001',supplier:'供应商甲',state:'待确认'},
 ]);
 assert.equal(new Set(created.map(record=>record.id)).size,2);
 for(const record of created){
  assert.equal(record.createdBy,'验证编辑者');
  assert.equal(record.updatedBy,'验证编辑者');
 }
});

test('shared utility fields recalculate from real grid edits and reopen with only their source settings stored', {
 skip:!executable,timeout:60000,
}, async t=>{
 const sources={title:'验证记录',day:'2026-11-08',amount:100,tags:['计划']};
 const updated={title:'验证记录',day:'2026-11-09',amount:10,tags:['计划','复核']};
 const derivedFields=[
  {id:'annual',title:'年度第几周',type:'yearWeek',transformSettings:{sourceFieldId:'day',mode:'range'}},
  {id:'monthly',title:'月度第几周',type:'monthWeek',transformSettings:{sourceFieldId:'day',mode:'naturalWeek'}},
  {id:'chinese',title:'数字转汉字',type:'numberChinese',transformSettings:{sourceFieldId:'amount',mode:'money'}},
  {id:'counted',title:'字段计数',type:'fieldCount',transformSettings:{sourceFieldId:'tags'}},
 ];
 const filters=[{fieldId:'counted',operator:'gte',value:1}];
 const {evaluate,wait,click,send,durableDocument}=await openSharedSmartEditor(t,{version:1,activeTableId:'t',tables:[{
  id:'t',title:'工具字段验证',fields:[
   {id:'title',title:'名称',type:'text'}, {id:'day',title:'日期',type:'date'},
   {id:'amount',title:'原数',type:'number'}, {id:'tags',title:'标签',type:'multiSelect',options:['计划','复核']},
   ...derivedFields,
  ],records:[{id:'entry',values:sources},{id:'empty',values:{title:'无标签'}}],
  views:[{id:'grid',title:'表格',type:'grid',options:{filters}}],
 }]});
 const derivedIds=derivedFields.map(field=>field.id);
 const row='[data-record-row=entry]';
 const shown=`(() => {
  const row=q(${JSON.stringify(row)});
  return ${JSON.stringify(derivedIds)}.map(id=>{
   const column=q('th[data-field-id="'+id+'"]');
   return row?.cells[column?.cellIndex]?.querySelector('.sd-cell-value')?.textContent.trim() ?? null;
  });
 })()`;
 const originalResults=['45周 11.02-11.08','11月第1周','壹佰圓整','1'];
 const updatedResults=['46周 11.09-11.15','11月第2周','壹拾圓整','2'];
 const expectedGrid=values=>`JSON.stringify(${shown})===${JSON.stringify(JSON.stringify(values))}`;
 const checkStorage=async values=>{
  const [table]=(await durableDocument()).tables;
  assert.deepEqual(table.fields.slice(-derivedFields.length).map(({id,title,type,transformSettings})=>({
   id,title,type,transformSettings,
  })),derivedFields);
  assert.deepEqual(table.records[0].values,{...values,...Object.fromEntries(derivedIds.map(id=>[id,null]))});
  assert.deepEqual(table.records.map(record=>record.id),['entry','empty']);
  assert.deepEqual(table.views[0].options.filters,filters);
 };
 await wait(expectedGrid(originalResults));
 assert.equal(await evaluate('q("[data-record-row=empty]")===null'),true);
 assert.equal(await evaluate(`${JSON.stringify(derivedIds)}.every(id=>!q('[data-cell-field="'+id+'"]'))`),true);
 await checkStorage(sources);

 await click(`${row} [data-smart-date] [data-date-picker-open]`);
 await wait(`q('[data-date-day="2026-11-09"]')`);
 await click('[data-date-day="2026-11-09"]');
 await click('[data-date-picker-apply]');
 await click(`${row} [data-cell-field=amount]`);
 await evaluate('document.activeElement.select()');
 await send('Input.insertText',{text:'10'});
 await click(`${row} [data-cell-field=tags]`);
 await wait(`q('.sd-choice-picker input[value="复核"]')`);
 await click('.sd-choice-picker input[value="复核"]');
 await click('[data-choice-apply]');
 await wait(`q("[data-smart-status]")?.textContent.includes("已保存") && ${expectedGrid(updatedResults)}`);
 await checkStorage(updated);
 await evaluate('location.hash="/home"');
 await wait('!q(".sd-editor")');
 await evaluate('location.hash="/page/field_page"');
 await wait(expectedGrid(updatedResults));
 assert.equal(await evaluate('q("[data-record-row=empty]")===null'),true);
});

test('shared calculation fields recalculate across rows and persist only their settings', {
 skip:!executable,timeout:60000,
}, async t=>{
 const calculations=[
  {id:'avg',title:'平均分',type:'averageScore',transformSettings:{sourceFieldIds:['a','b'],ignoreZero:true}},
  {id:'cmp',title:'字段对比',type:'fieldComparison',transformSettings:{sourceFieldId:'a',comparisonFieldId:'b'}},
  {id:'growth',title:'环比',type:'periodGrowth',transformSettings:{dateFieldId:'day',valueFieldId:'a'}},
 ];
 const {evaluate,wait,click,send,durableDocument}=await openSharedSmartEditor(t,{version:1,activeTableId:'t',tables:[{
  id:'t',title:'计算字段验证',fields:[
   {id:'label',title:'记录',type:'text'},{id:'a',title:'甲',type:'number'},
   {id:'b',title:'乙',type:'number'},{id:'day',title:'日期',type:'date'},...calculations,
  ],records:[
   {id:'march',values:{label:'上月',a:8,b:4,day:'2026-03-28'}},
   {id:'april',values:{label:'本月',a:24,b:24,day:'2026-04-01'}},
  ],views:[{id:'grid',title:'表格',type:'grid',options:{sorts:[{fieldId:'day',direction:'desc'}]}}],
 }]});
 const shown=(record,field)=>`q('[data-record-row=${record}]')?.cells[q('th[data-field-id=${field}]')?.cellIndex]?.querySelector('.sd-cell-value')`;
 const result=(record,field,value)=>`${shown(record,field)}?.textContent.trim().endsWith(${JSON.stringify(value)})`;
 await wait(`${result('march','avg','6.00')} && ${result('march','cmp','不同')} && ${result('april','growth','2.00')}`);
 assert.equal(await evaluate(`${shown('march','cmp')}?.querySelector('.is-different [aria-hidden=true]')?.textContent`),'×');
 assert.equal(await evaluate(`${shown('april','cmp')}?.querySelector('.is-equal [aria-hidden=true]')?.textContent`),'✓');
 await click('[data-record-row=march] [data-cell-field=a]');
 await evaluate('document.activeElement.select()');
 await send('Input.insertText',{text:'4'});
 await evaluate('document.activeElement.blur()');
 const updated=`${result('march','avg','4.00')} && ${result('march','cmp','相同')} && ${result('april','growth','5.00')}`;
 await wait(`q('[data-smart-status]')?.textContent.includes('已保存') && ${updated}`);
 const [table]=(await durableDocument()).tables;
 assert.deepEqual(table.fields.slice(-3).map(({id,title,type,transformSettings})=>({id,title,type,transformSettings})),calculations);
 assert.equal(table.records.find(record=>record.id==='march').values.a,4);
 assert.ok(table.records.every(record=>calculations.every(field=>record.values[field.id]===null)));
 await evaluate('location.hash="/home"');
 await wait('!q(".sd-editor")');
 await evaluate('location.hash="/page/field_page"');
 await wait(updated);
});

test('a shared editor retains legacy generated cell values across an ordinary edit', {
 skip:!executable,timeout:60000,
}, async t=>{
 const document={version:1,activeTableId:'t',tables:[{
  id:'t',title:'旧表回读',fields:[
   {id:'title',title:'来源',type:'text'},
   {id:'answer',title:'处理结果',type:'aiGenerated',aiGeneratedSettings:{
    outputType:'text',preset:{kind:'translation',sourceFieldId:'title',targetLanguage:'英语'},autoUpdate:true,
   }},
   {id:'tags',title:'归类',type:'aiGenerated',aiGeneratedSettings:{
    outputType:'multiSelect',prompt:[{type:'field',fieldId:'title'}],
   }},
   {id:'workflow',title:'旧流程结果',type:'workflow',workflowSettings:{
    provider:'dify',baseUrl:'https://api.dify.ai/v1',resultVariable:'answer',autoUpdate:true,
   }},
  ],records:[{id:'row',values:{title:'原文',answer:'历史内容',tags:['待核对','已登记'],
   workflow:{signature:'a'.repeat(64),value:'旧流程文本'},
  }}],
  views:[{id:'grid',title:'表格',type:'grid',options:{filters:[{fieldId:'answer',operator:'notEmpty'}]}}],
 }]};
 const {evaluate,wait,click,send,durableDocument}=await openSharedSmartEditor(t,document);
 const row='[data-record-row=row]';
 const shown=`q('${row}')?.innerText.includes('待核对') && q('${row}')?.innerText.includes('已登记')
  && q('${row} textarea[data-cell-field=workflow]')?.value === '旧流程文本'`;
 await wait(shown);
 assert.equal(await evaluate('!!q("[data-action=run-smart-ai],[data-action=show-smart-ai-reasoning]")'),false);
 await click(`${row} [data-cell-field=title]`);
 await evaluate('document.activeElement.select()');
 await send('Input.insertText',{text:'更新来源'});
 await evaluate('document.activeElement.blur()');
 await wait('q("[data-smart-status]")?.textContent.includes("已保存")');
 const [saved]=(await durableDocument()).tables;
 assert.deepEqual(saved.fields.map(({id,type})=>[id,type]),[['title','text'],['answer','longText'],['tags','multiSelect'],['workflow','longText']]);
 assert.deepEqual(saved.records[0].values,{title:'更新来源',answer:'历史内容',tags:['待核对','已登记'],workflow:'旧流程文本'});
 assert.deepEqual(saved.views[0].options.filters,document.tables[0].views[0].options.filters);
 assert.ok(saved.fields.every(field=>!Object.hasOwn(field,'aiGeneratedSettings')));
 assert.ok(saved.fields.every(field=>!Object.hasOwn(field,'workflowSettings')));
 await evaluate('location.hash="/home"');
 await wait('!q(".sd-editor")');
 await evaluate('location.hash="/page/field_page"');
 await wait(shown);
});

test('independent smartTable application saves shared references, enforces readers and exports revoked drafts',{skip:!executable,timeout:60000},async t=>{
 const dataDir=await mkdtemp(path.join(tmpdir(),'wenshu-smart-app-')),app=await createApp({dataDir}),browser=await launchChromium({executable}),cdp=await connectCDP(browser.webSocketUrl,{timeoutMs:20000});
 t.after(async()=>{try{cdp.close();await browser.dispose();}finally{await app.close();await rm(dataDir,{recursive:true,force:true});}});
 const {targetId}=await cdp.send('Target.createTarget',{url:'about:blank'}),{sessionId}=await cdp.send('Target.attachToTarget',{targetId,flatten:true}),send=(method,params={})=>cdp.send(method,params,sessionId);
 const evaluate=async expression=>{const result=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(result.exceptionDetails)throw Error(JSON.stringify(result.exceptionDetails));return result.result.value;};
 const wait=condition=>evaluate(`new Promise((resolve,reject)=>{const start=Date.now();function poll(){try{if(${condition})return resolve(true);}catch{}if(Date.now()-start>15000)return reject(Error('Smart app timed out: '+${JSON.stringify(condition)}));setTimeout(poll,25);}poll();})`);
 const call=(action,args={},options={})=>evaluate(`window.WenShu.call(${JSON.stringify(action)},${JSON.stringify(args)},${JSON.stringify(options)})`);
 const mutation=async(action,args)=>call(action,args,{expectedRevision:(await evaluate('WenShu.state()')).revision});
 await send('Page.enable');await send('Runtime.enable');await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
 await useTestNickname(send,'验证编辑者');
 await send('Page.navigate',{url:`http://127.0.0.1:${app.port}/`});await wait('window.WenShu?.state().projectId');
 // The project ID becomes visible while the initial workspace write is still
 // owned by ProjectManager. Retry only the preflight busy rejection; it cannot
 // have opened a dialog or applied a mutation.
 await wait('document.querySelector(".page-create-types summary")');
 await evaluate(`document.querySelector('.page-create-types summary').click();document.querySelector('[data-action=new-smart-table-page]').click()`);
 await wait('document.querySelector("#new-page-form")');
 await evaluate(`(()=>{const form=document.querySelector('#new-page-form');form.elements.title.value='自定义智能表格页面';form.requestSubmit();})()`);
 await wait('document.querySelector("#typed-smart-document-editor .sd-editor")');
 assert.equal(await evaluate('!!document.querySelector(".ws-editor,.ws-editor-grid,.univer-container")'),false);
 const pageId=await evaluate('WenShu.state().pageId');
 await evaluate(`document.querySelector('.sd-editor [data-action="add-record"]').click()`);await wait('document.querySelector(".sd-record-detail [data-cell-field=field_1]")');
 await wait('document.querySelector("[data-smart-status]")?.textContent.includes("已保存")');
 await evaluate(`(()=>{const input=document.querySelector('.sd-record-detail [data-cell-field=field_1]');input.focus();input.value='稳定记录内容';input.dispatchEvent(new Event('input',{bubbles:true}));input.blur();})()`);
 await wait('document.querySelector("[data-smart-status]")?.textContent.includes("已保存")');
 const saved=await call('project.get'),page=saved.pages.find(item=>item.id===pageId),resource=saved.resources.find(item=>item.id===page.resourceId);
 assert.equal(page.kind,'smartTable');assert.equal(resource.type,'smartTable');assert.equal(Object.hasOwn(resource,'workbook'),false);assert.equal(resource.smartTable.tables[0].records[0].values.field_1,'稳定记录内容');assert.deepEqual(page.blocks,[]);
 if(process.env.WENSHU_SMART_INTEGRATION_SCREENSHOT){const shot=await send('Page.captureScreenshot',{format:'png'});await writeFile(process.env.WENSHU_SMART_INTEGRATION_SCREENSHOT,Buffer.from(shot.data,'base64'));}
 await evaluate(`document.activeElement?.blur();location.hash='/home'`);await wait('!document.querySelector(".sd-editor")');
 await evaluate(`location.hash='/page/${pageId}'`);await wait('document.querySelector(".sd-editor [data-cell-field=field_1]")?.value==="稳定记录内容"');
 await mutation('page.create',{id:'smart_reference',title:'普通引用页',blocks:[{id:'smart_block',type:'smartTable',resourceId:resource.id,span:6}]});
 await mutation('home.module.add',{id:'smart_home',type:'content',block:{id:'smart_home_block',type:'smartTable',resourceId:resource.id}});
 await evaluate(`document.activeElement?.blur();location.hash='/page/smart_reference'`);await wait('document.querySelector("[data-smart-document-view]")');
 assert.match(await evaluate('document.querySelector("[data-smart-document-view]").textContent'),/稳定记录内容/);
 await evaluate('document.querySelector("[data-reader-edit]").click()');await wait('document.querySelector(".sd-editor-dialog[open] .sd-editor")');
 assert.equal(await evaluate('document.querySelectorAll(".sd-editor-dialog .author-toggle").length'),1);
 assert.equal(await evaluate('!!document.querySelector(".sd-editor-dialog .author-panel")'),false);
 await evaluate('document.querySelector(".sd-editor-dialog .author-toggle").click()');
 assert.match(await evaluate('document.querySelector(".sd-editor-dialog .author-list").textContent'),/稳定记录内容/);
 await evaluate('document.querySelector(".sd-editor-dialog button.author-row").click()');
 assert.equal(await evaluate('document.querySelector(".sd-editor-dialog td.author-located input").value'),'稳定记录内容');
 await evaluate(`(()=>{const search=document.querySelector('.sd-editor-dialog .author-search');search.focus();search.value='共享引用已更新';search.dispatchEvent(new Event('input'));})()`);
 assert.equal(await evaluate('document.querySelectorAll(".sd-editor-dialog .author-row").length'),0);
 await evaluate(`(()=>{const input=document.querySelector('.sd-editor-dialog [data-cell-field=field_1]');input.focus();input.value='共享引用已更新';input.dispatchEvent(new Event('input',{bubbles:true}));input.blur();})()`);
 await wait('document.querySelector(".sd-editor-dialog [data-smart-status]")?.textContent.includes("已保存")');
 await wait('document.querySelector(".sd-editor-dialog .author-row")?.textContent.includes("共享引用已更新")');
 await evaluate('document.querySelector(".sd-editor-dialog .author-heading button").click()');
 assert.equal(await evaluate('document.querySelector(".sd-editor-dialog .author-panel")'),null);
 await evaluate('document.querySelector(".sd-editor-dialog .sd-row-number [data-action=record-menu]").click()');
 await wait('document.querySelector(".sd-editor-dialog [data-action=record-detail]")');
 await evaluate('document.querySelector(".sd-editor-dialog [data-action=record-detail]").click()');
 await wait('document.querySelector(".sd-editor-dialog [data-action=detail-fullscreen]")');
 await evaluate('document.querySelector(".sd-editor-dialog [data-action=detail-fullscreen]").click()');
 await wait('document.querySelector(".sd-editor-dialog [data-detail-fullscreen] .author-toggle")');
 assert.equal(await evaluate('document.querySelectorAll(".sd-editor-dialog .author-toggle").length'),1);
 await send('Emulation.setDeviceMetricsOverride',{width:390,height:810,deviceScaleFactor:1,mobile:false});
 assert.equal(await evaluate(`[...document.querySelectorAll('.sd-editor-dialog [data-detail-fullscreen] > header button')].every(el=>{
   const r=el.getBoundingClientRect();return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest('button')===el;
 })`),true);
 await evaluate('document.querySelector(".sd-editor-dialog .author-toggle").click()');
 assert.equal(await evaluate('document.querySelector(".sd-editor-dialog .author-row:last-child .author-name").textContent'),'验证编辑者');
 assert.equal(await evaluate('document.querySelectorAll(".sd-editor-dialog button.author-row").length'),0);
 await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
 await evaluate('document.querySelector(".sd-editor-dialog .author-toggle").click()');
 await evaluate('document.querySelector(".sd-editor-dialog [data-action=detail-close]").click()');
 await wait('document.querySelector(".sd-editor-dialog .sd-top-actions .author-toggle")');
 await evaluate('document.querySelector(".sd-editor-dialog [data-action=close]").click()');await wait('!document.querySelector(".sd-editor-dialog")');
 await evaluate(`location.hash='/home'`);await wait('document.querySelector("[data-home-module=smart_home] [data-smart-document-view]")');
 assert.match(await evaluate('document.querySelector("[data-home-module=smart_home]").textContent'),/共享引用已更新/);
 await evaluate('document.querySelector("#resource-library-button").click()');await wait('document.querySelector("[data-resource-category=smartTable]")');
 await evaluate('document.querySelector("[data-resource-category=smartTable]").click()');assert.match(await evaluate('document.querySelector("#resource-library-dialog").textContent'),/自定义智能表格页面/);
 await evaluate('document.querySelector("[data-resource-action=close]").click()');
 const final=await call('project.get');assert.equal(final.resources.filter(item=>item.type==='smartTable').length,1);assert.equal(final.resources.find(item=>item.id===resource.id).smartTable.tables[0].records[0].values.field_1,'共享引用已更新');
 const savedTable=final.resources.find(item=>item.id===resource.id).smartTable.tables[0];
 savedTable.records.push({id:'another_record',values:{field_1:'另一条保存记录'}});
 savedTable.printTemplates=[{id:'reader_template',title:'查看单',orientation:'portrait',
  margins:{top:15,right:15,bottom:15,left:15},fields:[{fieldId:'field_1',label:'保存内容'}]}];
 savedTable.fields.push(
  {id:'print_button',title:'打印',type:'button',buttonSettings:{label:'打印此行',color:'blue',successMessage:'',
   action:{type:'printRecord',templateId:'reader_template'}}},
  {id:'write_button',title:'写入',type:'button',buttonSettings:{label:'修改此行',color:'blue',successMessage:'',
   action:{type:'updateRecord',fieldId:'field_1',value:'不应写入'}}},
 );
 const response=await fetch(`http://127.0.0.1:${app.port}/api/projects`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'只读智能表格验证',password:'editor-secret',readerPassword:'reader-secret',nickname:'编辑者',documents:final.documents,pages:final.pages,resources:final.resources,home:final.home})}),server=await response.json();assert.equal(response.status,201,JSON.stringify(server));
 await send('Page.navigate',{url:`http://127.0.0.1:${app.port}/?project=${server.project.id}#/page/${pageId}`});await wait('document.querySelector("#join-form")');
 await evaluate(`(()=>{const form=document.querySelector('#join-form');form.elements.role.value='reader';form.elements.role.dispatchEvent(new Event('change',{bubbles:true}));form.elements.password.value='reader-secret';form.requestSubmit();})()`);
 await wait(`window.WenShu?.state().projectId===${JSON.stringify(server.project.id)}&&document.querySelector('#typed-smart-document-editor .sd-editor')&&!document.querySelector('#wiki-modal').open`);
 assert.equal(await evaluate('document.querySelector(".sd-editor [data-action=save]").disabled'),true);assert.equal(await evaluate('!!document.querySelector(".sd-editor input[data-cell-record]")'),false);assert.match(await evaluate('document.querySelector(".sd-editor").textContent'),/共享引用已更新|只读/);
 assert.equal(await evaluate('!!document.querySelector(".sd-editor [data-action=import-smart-table]")'),false);
 await evaluate(`location.hash='/page/smart_reference'`);await wait('document.querySelector("[data-smart-document-view]")');assert.equal(await evaluate('!!document.querySelector("[data-reader-edit]")'),false);
 const printSelector='[data-smart-document-view] [data-action=run-smart-print]';
 const previewSelector='[data-reader-print-dialog][open]';
 assert.equal(await evaluate(`!!document.querySelector(${JSON.stringify(printSelector)})`),true,
  'the shared article exposes its saved printing action to the project reader');
 await evaluate(`document.querySelector(${JSON.stringify(printSelector)}).click()`);
 await wait('document.querySelector("[data-reader-print-dialog][open] [data-print-execute]:enabled")');
 const printed=await evaluate('document.querySelector("[data-reader-print-dialog] iframe").contentDocument.body.textContent');
 assert.match(printed,/保存内容.*共享引用已更新/su);
 assert.doesNotMatch(printed,/另一条保存记录/u);
 assert.equal(await evaluate(`[...document.querySelectorAll("[data-smart-document-view] button[data-smart-button]")]
  .some(button=>button.textContent.trim()==="修改此行"&&button.disabled)`),true);
 await evaluate(`(() => {
  const create=URL.createObjectURL;
  URL.createObjectURL=blob=>{
   if(blob.type.includes('spreadsheetml')){
    window.readerPrintExport=blob;
    URL.createObjectURL=create;
   }
   return create.call(URL,blob);
  };
  document.querySelector('[data-reader-print-dialog] [data-print-export-excel]').click();
 })()`);
 await wait('window.readerPrintExport');
 assert.deepEqual(await evaluate(`(async()=>{
  const xlsx=await import('/vendor/spreadsheet/xlsx.mjs');
  const {Sheets,SheetNames}=xlsx.read(await readerPrintExport.arrayBuffer());
  return [Sheets[SheetNames[0]].A2.v,Sheets[SheetNames[0]].B2.v];
 })()`),['保存内容','共享引用已更新']);
 await evaluate('document.querySelector("[data-reader-print-close]").click()');
 assert.equal(await evaluate(`document.activeElement.matches(${JSON.stringify(printSelector)})`),true);
 await evaluate('document.querySelector("[data-smart-document-view] [data-action=record-detail]").click()');
 await wait('document.querySelector("[data-reader-detail] [data-action=run-smart-print]")');
 await evaluate('document.querySelector("[data-reader-detail] [data-action=run-smart-print]").click()');
 await wait(`document.querySelector(${JSON.stringify(previewSelector)})`);
 await evaluate(`location.hash='/home'`);
 await wait(`!document.querySelector(${JSON.stringify(previewSelector)})`);
 const homePrint='[data-home-module=smart_home] [data-action=run-smart-print]';
 await wait(`document.querySelector(${JSON.stringify(homePrint)})`);
 await evaluate(`document.querySelector(${JSON.stringify(homePrint)}).click()`);
 await wait('document.querySelector("[data-reader-print-dialog][open] [data-print-execute]:enabled")');
 await evaluate('document.querySelector("[data-reader-print-close]").click()');
 await call('ui.dialog.open',{name:'join-project'});
 await evaluate(`(()=>{const form=document.querySelector('#join-form');form.elements.role.value='editor';form.elements.role.dispatchEvent(new Event('change',{bubbles:true}));form.elements.password.value='editor-secret';form.requestSubmit();})()`);await wait('WenShu.state().writable&&!document.querySelector("#wiki-modal").open');
 await evaluate(`location.hash='/page/${pageId}'`);await wait('document.querySelector(".sd-editor input[data-cell-field=field_1]")');
 await evaluate(`(()=>{const input=document.querySelector('.sd-editor input[data-cell-field=field_1]');input.value='撤权后保留的未提交输入';input.dispatchEvent(new Event('input',{bubbles:true}));input.blur();})()`);
 const changed=await fetch(`http://127.0.0.1:${app.port}/api/projects/${server.project.id}/access`,{method:'PUT',headers:{'Content-Type':'application/json',Authorization:`Bearer ${server.token}`},body:JSON.stringify({expectedRevision:0,accessMode:'public-read',password:'rotated-secret'})});assert.equal(changed.status,200);await changed.json();
 await wait('!WenShu.state().writable');assert.match(await evaluate('document.querySelector(".sd-editor").textContent'),/撤权后保留的未提交输入/);assert.equal(await evaluate('document.querySelector(".sd-editor [data-action=save]").disabled'),true);
 await evaluate(`(()=>{const original=URL.createObjectURL;URL.createObjectURL=blob=>{window.smartDraftExport=blob;return original(blob);};document.querySelector('.sd-editor [data-action=export]').click();document.querySelector('.sd-editor [data-action=export-json]').click();})()`);
 const draft=await evaluate('smartDraftExport.text().then(JSON.parse)');assert.equal(draft.format,'wenshu-smart-draft');assert.ok(draft.pending.some(input=>input.raw==='撤权后保留的未提交输入'));
});
