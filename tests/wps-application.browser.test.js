import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {projectRecordPath} from '../server/project-paths.js';
import {createPage,createBlock} from '../public/core/wiki.js';
import {createDefaultHome,createHomeModule} from '../public/core/home.js';
import {applySmartDocumentOperations,createSmartDocument} from '../public/core/smart-document.js';
import {readProjectBackup} from '../public/project-transfer.js';
import {smartAutomationContactId} from '../public/smart-document-contact-actor.js';
import {launchChromium,connectCDP} from '../server/render-cdp.js';
import {createWpsDepartmentDirectory} from '../server/wps-department-directory.js';
import {kso1Signature} from '../server/wps-oauth-client.js';
import {hostWpsApplication} from './helpers/wps-application-fixture.js';
import {chooseButtonAction} from './helpers/smart-document-fixture.js';
const executable=process.env.WENSHU_TEST_BROWSER_PATH;
async function setup(t,options={}){
 const host=await hostWpsApplication(options);let browser,cdp;
 t.after(async()=>{try{cdp?.close();await browser?.dispose();}finally{await host.close();}});
 browser=await launchChromium({executable});cdp=await connectCDP(browser.webSocketUrl,{timeoutMs:20000});
 const page=await attachPage(cdp,host);
 const isolatedPage=async()=>{
  const {browserContextId}=await cdp.send('Target.createBrowserContext');
  return attachPage(cdp,host,browserContextId);
 };
 return {host,...page,isolatedPage};
}

async function attachPage(cdp,host,browserContextId){
 const {targetId}=await cdp.send('Target.createTarget',{url:'about:blank',...(browserContextId?{browserContextId}:{})});
 const {sessionId}=await cdp.send('Target.attachToTarget',{targetId,flatten:true});
 const send=(method,params={})=>cdp.send(method,params,sessionId);
 const evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression:`(async()=>(${expression}))()`,awaitPromise:true,returnByValue:true,userGesture:true});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result.value;};
 const until=async condition=>{for(let i=0;i<300;i++){if(await evaluate(condition))return;await new Promise(resolve=>setTimeout(resolve,50));}assert.fail(`UI not ready: ${condition}\n${await evaluate('document.body.textContent.slice(-4000)')}`);};
 await send('Page.enable');await send('Runtime.enable');await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
 const navigate=async suffix=>{
  await send('Page.navigate',{url:host.url+suffix});
  // A protected direct link opens a join form without loading a demo project.
  await until('window.WenShu && (WenShu.state().projectId || document.querySelector("dialog[open] [name=projectId]"))');
 };
 const openCreate=async()=>{await evaluate(`new Promise((resolve,reject)=>{const start=Date.now();async function run(){try{resolve(await WenShu.call('ui.dialog.open',{name:'create-project'}));}catch(e){if(e.code!=='EDITOR_BUSY'||Date.now()-start>15000)return reject(e);setTimeout(run,25);}}run();})`);await until('document.querySelector("[data-project-form] [name=storage]")');};
 const approveWpsPopup=async(selector)=>{
  const button = `document.querySelector(${JSON.stringify(selector)})`;
  await until(`${button} && !${button}.disabled`);
  await evaluate(`${button}.click()`);let popup;
  for(let i=0;i<200;i++){const {targetInfos}=await cdp.send('Target.getTargets');popup=targetInfos.find(item=>item.type==='page'&&item.openerId===targetId&&item.url.startsWith(host.authorityUrl+'/authorize'));if(popup)break;await new Promise(resolve=>setTimeout(resolve,30));}
  assert.ok(popup,'actual WPS login popup reaches the local test authority');
  const {sessionId:popupSession}=await cdp.send('Target.attachToTarget',{targetId:popup.targetId,flatten:true});
  for(let i=0;i<100;i++){const r=await cdp.send('Runtime.evaluate',{expression:'!!document.querySelector("[data-test-wps-approve]")',returnByValue:true},popupSession);if(r.result.value)break;await new Promise(resolve=>setTimeout(resolve,20));}
  await cdp.send('Runtime.evaluate',{expression:'document.querySelector("[data-test-wps-approve]").click()',userGesture:true},popupSession);
 };
 const signIn=async()=>{
  await approveWpsPopup('[data-wps-login]');
  await until(`fetch('/api/auth/wps/status').then(r=>r.json()).then(s=>s.authenticated)`);
 };
 const shot=async name=>{if(!process.env.WENSHU_WPS_SCREENSHOT_DIR)return;await mkdir(process.env.WENSHU_WPS_SCREENSHOT_DIR,{recursive:true});const result=await send('Page.captureScreenshot',{format:'png'});await writeFile(path.join(process.env.WENSHU_WPS_SCREENSHOT_DIR,name+'.png'),Buffer.from(result.data,'base64'));};
 const on=(method,listener)=>cdp.on(method,(parameters,target)=>{if(target===sessionId)listener(parameters);});
 return {send,on,evaluate,until,navigate,openCreate,signIn,approveWpsPopup,shot};
}

test('standalone WPS callback verifies the current session, offers retry and opens the workspace without an opener',{skip:!executable,timeout:60000},async t=>{
 const h=await setup(t);
 const result='document.querySelector("[data-wps-complete]")?.textContent';
 const visibleLink=(name,path)=>`Array.from(document.querySelectorAll("[data-wps-complete-${name}]")).some(a=>a.getClientRects().length && a.href===location.origin+"${path}")`;
 const retry=visibleLink('retry','/api/auth/wps/start'),workspace=visibleLink('workspace','/');
 const checked='performance.getEntriesByName(location.origin+"/api/auth/wps/status").length>0';
 await h.send('Page.navigate',{url:h.host.url+'/wps-auth-complete.html'});
 await h.until(`${checked} && ${retry}`);
 assert.doesNotMatch(await h.evaluate(result),/已登录 WPS/);
 assert.equal(await h.evaluate(workspace),false);

 await h.evaluate('document.querySelector("[data-wps-complete-retry]").click()');
 await h.until('!!document.querySelector("[data-test-wps-approve]")');
 assert.equal(await h.evaluate('window.opener===null'),true);
 await h.evaluate('document.querySelector("[data-test-wps-approve]").click()');
 await h.until(`${checked} && ${workspace} && ${result}?.includes("WPS测试owner")`);
 assert.match(await h.evaluate(result),/已登录 WPS/);
 assert.equal(await h.evaluate(retry),false);
 await h.evaluate('document.querySelector("[data-wps-complete-workspace]").click()');
 await h.until('window.WenShu?.state().projectId');

 // An unsuccessful new authorization must not report success from the existing session.
 await h.send('Page.navigate',{url:h.host.url+'/wps-auth-complete.html?error=WPS_STATE_INVALID'});
 await h.until(`${retry} && ${result}?.includes("失效")`);
 assert.doesNotMatch(await h.evaluate(result),/已登录 WPS|WPS测试owner/);
 await h.send('Page.navigate',{url:h.host.url+'/wps-auth-complete.html?error=WPS_AUTH_DENIED'});
 await h.until(`${retry} && ${result}?.includes("授权已取消")`);
 assert.doesNotMatch(await h.evaluate(result),/原窗口|已登录 WPS/);
});

test('actual create dialog starts owner-only and managers can open the shared directory picker',{skip:!executable,timeout:90000},async t=>{
 const directoryReads=[];
 const h=await setup(t,{
  wpsEnterpriseContacts:true,
  wpsDepartmentDirectory:{
   async listAccessDirectory({kind}){
    directoryReads.push(kind);
    return {items:kind==='groups'?[{id:'test',name:'设计组'}]:[]};
   },
  },
 });
 await h.navigate('/');
 await h.openCreate();
 await h.evaluate(`(()=>{const f=document.querySelector('[data-project-form]');f.elements.name.value='WPS授权验证项目';f.elements.storage.value='server';f.elements.storage.dispatchEvent(new Event('change',{bubbles:true}));f.elements.accessMode.value='wps';f.elements.accessMode.dispatchEvent(new Event('change',{bubbles:true}));})()`);
 assert.equal(await h.evaluate('document.querySelector("[name=password]").disabled'),true);
 assert.equal(await h.evaluate('document.querySelectorAll("[name=wpsMembers], [name=wpsGroups], [data-wps-access-picker], [data-access-wps] textarea").length'),0);
 await h.signIn();assert.equal(await h.evaluate('document.querySelector("[name=name]").value'),'WPS授权验证项目');
 await h.shot('wps-create-authorized');
 await h.evaluate('document.querySelector("[data-project-form]").requestSubmit()');
 await h.until('!document.querySelector("dialog[open] [data-project-form]")&&WenShu.state().status==="synced"');
 const state=await h.evaluate('WenShu.state()');assert.equal(state.writable,true);assert.equal(state.role,'editor');
 const readRecord=async()=>JSON.parse(await readFile(projectRecordPath(h.host.dataDir,state.projectId),'utf8'));
 const record=await readRecord();
 assert.equal(record.accessMode,'wps');
 assert.equal(record.password,null);
 assert.equal(record.readerPassword,null);
 assert.equal(record.wpsAccess.owner.userId,'owner');
 assert.deepEqual(record.wpsAccess.members,[]);
 assert.deepEqual(directoryReads,[], 'creating a project does not require directory access');
 const base=`/api/projects/${state.projectId}`;
 assert.equal((await h.host.request(base+'/join',{body:{role:'editor',password:'fake-password'}})).status,401);
 const person=await h.host.nodeLogin('reader'),groupMember=await h.host.nodeLogin('editor');
 h.host.setActor('owner');
 const join=cookie=>h.host.request(base+'/join',{cookie,body:{role:'editor'}});
 assert.equal((await join(person)).status,403);
 assert.equal((await join(groupMember)).status,403);

 await h.evaluate(`WenShu.call('ui.dialog.open',{name:'share'})`);
 await h.evaluate('document.querySelector("#share-access-settings").click()');
 const form='document.querySelector("dialog[open] [data-project-form]")';
 await h.until(`${form}?.querySelector('[data-wps-managed] [data-members]')`);
 assert.equal(await h.evaluate(`!!${form}.querySelector('[name=accessMode],[name=discoverable],[name=wpsMembers],[name=wpsGroups],[data-wps-access-picker],[type=submit]')`),false);
 assert.equal(await h.evaluate('!!document.querySelector("dialog[open] [data-project-ai-access]")'),true);
 await h.shot('wps-owner-access-settings');
 assert.deepEqual(directoryReads,[]);
 assert.equal((await readRecord()).project.revision,record.project.revision);
 await h.evaluate('document.querySelector("[data-members]").click()');
 await h.until('document.querySelector("[data-grant-form] [data-wps-directory=groups]")');
 await h.evaluate('document.querySelector("[data-grant-form] [data-wps-directory=groups]").click()');
 await h.until('document.querySelector("[data-grant-form] [data-wps-add-group]")');
 await h.evaluate('document.querySelector("[data-wps-add-group]").click()');
 assert.deepEqual(await h.evaluate('[...document.querySelectorAll("[data-wps-access-role] option")].map(x=>x.textContent)'),['不可见','可阅读','可下载','可编辑','可管理']);
 await h.evaluate('(()=>{window.confirm=()=>true;document.querySelector("[data-grant-form]").requestSubmit()})()');
 await h.until('!document.querySelector("dialog[open] [data-grant-form]")');
 assert.equal((await readRecord()).wpsAccess.groups[0].groupId,'test');
});

test('deferred WPS sign-in protects the new project with a password, then binds its owner and opens access settings in place',{skip:!executable,timeout:90000},async t=>{
 const h=await setup(t);
 await h.navigate('/');
 await h.openCreate();
 const form='document.querySelector("dialog[open] [data-project-form]")';
 const setField=(name,value)=>h.evaluate(`(()=>{
  const field=${form}.elements[${JSON.stringify(name)}];
  field.value=${JSON.stringify(value)};
  field.dispatchEvent(new Event("change",{bubbles:true}));
 })()`);
 const password='fixture-edit-password';
 await setField('name','稍后绑定测试');
 await setField('storage','server');
 await setField('accessMode','wps');
 await h.until(`${form}.elements.wpsLater?.getClientRects().length`);
 await h.evaluate(`${form}.elements.wpsLater.click()`);
 assert.equal(await h.evaluate(`${form}.querySelector('[data-access-wps]').hidden`),true);
 assert.equal(await h.evaluate(`${form}.elements.password.validity.valueMissing`),true);
 await setField('password',password);
 await h.evaluate(`${form}.requestSubmit()`);
 await h.until(`!${form} && WenShu.state().status==="synced"`);
 const id=await h.evaluate('WenShu.state().projectId');
 const base=`/api/projects/${id}`;
 const join=value=>h.host.request(base+'/join',{body:{role:'editor',password:value}});
 const prior=(await h.host.request(base+'/access')).data.access;
 assert.equal(prior.mode,'protected');
 assert.equal(prior.hasEditorPassword,true);
 assert.equal(prior.discoverable,false);
 assert.equal(await h.evaluate(`fetch('/api/auth/wps/status').then(r=>r.json()).then(s=>s.authenticated)`),false);
 assert.equal((await join('wrong-password')).status,401);
 const oldSession=await join(password);
 assert.equal(oldSession.status,200);

 await h.evaluate(`WenShu.call('ui.dialog.open',{name:'share'})`);
 await h.evaluate('document.querySelector("#share-access-settings").click()');
 await h.until(`${form}?.elements.accessMode?.value==="protected"`);
 await setField('accessMode','wps');
 assert.equal(await h.evaluate(`!!${form}.querySelector('[data-wps-access-picker]')`),false);
 await h.signIn();
 await h.until(`${form}.querySelector('[data-wps-status]').textContent.includes("WPS测试owner")`);
 await h.evaluate(`${form}.requestSubmit()`);
 await h.until(`${form}?.querySelector('[data-wps-managed] [data-members]')`);
 assert.equal(await h.evaluate('WenShu.state().projectId'),id);
 assert.equal(await h.evaluate(`!!${form}.elements.accessMode`),false);
 assert.equal(await h.evaluate(`${form}.querySelectorAll('[data-wps-access-role]').length`),0);
 const record=JSON.parse(await readFile(projectRecordPath(h.host.dataDir,id),'utf8'));
 assert.equal(record.project.name,'稍后绑定测试');
 assert.equal(record.accessMode,'wps');
 assert.equal(record.password,null);
 assert.equal(record.wpsAccess.owner.userId,'owner');
 assert.deepEqual(record.wpsAccess.members,[]);
 assert.equal((await join(password)).status,401);
 assert.equal((await h.host.request(base,{token:oldSession.data.token})).status,401);
});

test('a saved WPS collaboration message button sends the persisted record exactly once per in-flight click', {skip:!executable,timeout:90000}, async t=>{
 const sent=[];
 let release;
 const hold=new Promise(resolve=>{release=resolve;});
 t.after(release);
 const h=await setup(t,{
  wpsMessageProvider:{canSend:()=>true,async sendCard(options){
   await options.beforeSend();
   sent.push({recipient:options.receiver,title:options.title,body:options.body,links:options.links});
   await hold;
   return {messageId:'synthetic-card'};
  }},
 });
 const cookie=await h.host.nodeLogin('owner'),resourceId='wps_message_table',pageId='wps_message_page';
 const contactId=smartAutomationContactId({appId:'browser_fixture_app',companyId:'company',userId:'reader'});
 const smartTable=applySmartDocumentOperations(createSmartDocument(),[
  {type:'field:add',tableId:'table_1',field:{id:'receiver',title:'负责人',type:'contact'}},
  {type:'field:add',tableId:'table_1',field:{id:'message',title:'发送提醒',type:'button'}},
  {type:'record:add',tableId:'table_1',record:{id:'ready',values:{field_1:'合成工单',receiver:[{id:contactId,name:'读者'}]}}},
 ]);
 const created=await h.host.request('/api/projects',{cookie,body:{name:'协作消息按钮验证',accessMode:'wps',
  wpsMembers:[{companyId:'company',userId:'reader',role:'reader'}],
  pages:[createPage('合成消息表',{id:pageId,kind:'smartTable',resourceId})],
  resources:[{id:resourceId,type:'smartTable',name:'合成消息表',smartTable}],
 }});
 assert.equal(created.status,201,JSON.stringify(created.data));
 const {project,token}=created.data;
 const find=selector=>`document.querySelector(${JSON.stringify(selector)})`;
 const click=async selector=>{await h.until(`${find(selector)} && !${find(selector)}.disabled`);await h.evaluate(`${find(selector)}.click()`);};
 const set=async(selector,value,type='change')=>h.evaluate(`(()=>{const e=${find(selector)}; e.value=${JSON.stringify(value)};e.dispatchEvent(new Event(${JSON.stringify(type)},{bubbles:true}));})()`);
 await h.navigate(`/?project=${project.id}#/page/${pageId}`);
 await h.until(`${find('[name=password]')}?.disabled===true`);
 await h.signIn();
 await h.evaluate(`${find('[name=projectId]')}.form.requestSubmit()`);
 const editor='#typed-smart-document-editor';
 await h.until(`WenShu.state().status==='synced' && ${find(editor+' [data-smart-grid]')}`);
 await click('th[data-field-id=message] [data-action=field-edit]');
 await h.evaluate(`(${chooseButtonAction})('sendWpsMessage')`);
 await h.until(find('[data-wps-message-target]'));
 await set('[data-wps-message-target]','chat');
 await h.until(`!${find('[data-wps-message-group]')}.disabled && ${find('[data-wps-message-contact]')}.disabled`);
 await set('[data-wps-message-target]','user');
 await set('[data-wps-message-person-kind]','member');
 await h.until(`${find('[data-wps-message-member]')}.options.length>1`);
 assert.ok(await h.evaluate(`Array.from(${find('[data-wps-message-member]')}.options).some(option=>option.value===${JSON.stringify(contactId)})`));
 await set('[data-wps-message-person-kind]','field');
 await set('[data-wps-message-contact]','receiver');
 await set('[data-wps-message-title]','文枢测试','input');
 await set('[data-wps-message-content]','请处理 ','input');
 await h.evaluate(`${find('[data-wps-message-content]')}.setSelectionRange(4,4)`);
 await click('[data-wps-message-insert=content]');
 await click('[data-button-source-step="1"]');
 await click('[data-button-source-field=field_1]');
 await set('[data-wps-message-navigation]','links');
 await set('[data-wps-message-link-label]','打开项目','input');
 await set('[data-wps-message-link-url]','https://example.test/ticket','input');
 await click('[data-button-flow-enable]');
 await h.evaluate(`${find('[data-panel-form]')}.requestSubmit()`);
 const send='[data-record-row=ready] [data-action=run-smart-button]';
 await h.until(find(send));
 await click(send);
 await h.until(`${find('[data-smart-status]')}.textContent.includes('保存或取消')`);
 assert.equal(sent.length,0);
 await click(`${editor} [data-action=save]`);
 await h.until(`WenShu.state().status==='synced' && WenShu.state().revision>${project.revision}`);
 const durable=(await h.host.request(`/api/projects/${project.id}`,{token})).data.project.resources.find(resource=>resource.id===resourceId).smartTable;
 assert.deepEqual(durable.tables[0].fields.find(field=>field.id==='message').buttonSettings.action,{
  type:'sendWpsMessage',recipient:{type:'user',fieldId:'receiver'},title:'文枢测试',content:'请处理 {{field_1}}',
  links:[{label:'打开项目',url:'https://example.test/ticket'}],
 });
 await h.evaluate('window.reloadingWpsButton = true');
 await h.send('Page.reload');
 await h.until(`!window.reloadingWpsButton && ${find(send)}`);
 await h.evaluate(`Object.defineProperty(crypto,'randomUUID',{value:undefined,configurable:true})`);
 await h.evaluate(`(()=>{const b=${find(send)};b.click();b.click();})()`);
 await h.until(`${find(send)}.disabled`);
 release();
 await h.until(`${find('[data-smart-status]')}.textContent.includes('WPS 协作消息已提交')`);
 assert.deepEqual(sent,[{recipient:{type:'user',id:'reader'},title:'文枢测试',body:'请处理 合成工单',
  links:[{label:'打开项目',url:'https://example.test/ticket'}]}]);
});

test('a signed WPS card action updates an already open smart table and records its assigned editor', {skip:!executable,timeout:90000}, async t=>{
 const appId='browser_fixture_app', key='synthetic-browser-callback-key', sent=[];
 const h=await setup(t,{
  wpsCardCallback:{appId,key},
  wpsMessageProvider:{canSend:()=>true,async sendCard(card){card.beforeSend();sent.push(card);return {messageId:'synthetic-card'};}},
 });
 const resourceId='interactive_message_table', pageId='interactive_message_page';
 const recipientId=smartAutomationContactId({appId,companyId:'company',userId:'editor'});
 const cookie=await h.host.nodeLogin('owner');
 const smartTable=applySmartDocumentOperations(createSmartDocument(),[
  {type:'field:add',tableId:'table_1',field:{id:'message',title:'发送提醒',type:'button',buttonSettings:{
   label:'发送',color:'blue',successMessage:'',action:{type:'sendWpsMessage',recipient:{type:'user',memberId:recipientId},
    title:'工单 {{field_1}}',content:'请确认',interactions:[{label:'确认',afterLabel:'已确认',action:{type:'updateRecord',
     updates:[{fieldId:'field_1',value:'回传后的内容'}]}}]},
  }}},
  {type:'record:add',tableId:'table_1',record:{id:'ready',values:{field_1:'等待处理'}}},
 ]);
 const created=await h.host.request('/api/projects',{cookie,body:{name:'互动卡片回传验证',accessMode:'wps',
  wpsMembers:[{companyId:'company',userId:'editor',role:'editor'}],
  pages:[createPage('互动消息表',{id:pageId,kind:'smartTable',resourceId})],
  resources:[{id:resourceId,type:'smartTable',name:'互动消息表',smartTable}],
 }});
 assert.equal(created.status,201,JSON.stringify(created.data));
 const {project,token}=created.data;
 const recipientCookie=await h.host.nodeLogin('editor');
 assert.equal((await h.host.request(`/api/projects/${project.id}/join`,{cookie:recipientCookie,body:{}})).status,200);
 h.host.setActor('owner');
 await h.navigate(`/?project=${project.id}#/page/${pageId}`);
 const find=selector=>`document.querySelector(${JSON.stringify(selector)})`;
 await h.until(`${find('[name=password]')}?.disabled===true`);
 await h.signIn();
 await h.evaluate(`${find('[name=projectId]')}.form.requestSubmit()`);
 const sendButton=find('[data-record-row=ready] [data-action=run-smart-button]');
 await h.until(`WenShu.state().status==='synced' && ${sendButton}`);
 await h.evaluate(`${sendButton}.click()`);
 await h.until(`${find('[data-smart-status]')}.textContent.includes('WPS 协作消息已提交')`);
 assert.equal(sent.length,1);
 assert.deepEqual(sent[0].receiver,{type:'user',id:'editor'});
 assert.equal(sent[0].title,'工单 等待处理');
 const path='/api/wps/card-callback', contentType='application/json', ksoDate=new Date().toUTCString();
 const body=JSON.stringify({callback_name:'xz_card',app_id:appId,data:{company_id:'company',user_id:'editor',
  content:{action:sent[0].interactions[0].key}}});
 const authorization=kso1Signature({appId,appSecret:key,method:'POST',requestUri:path,contentType,ksoDate,body});
 const response=await fetch(h.host.url+path,{method:'POST',body,headers:{'Content-Type':contentType,
  'X-Kso-Date':ksoDate,'X-Kso-Authorization':authorization}});
 assert.equal(response.status,200);
 assert.equal((await response.json()).code,0);
 const updatedCell=find('[data-record-row=ready] [data-cell-field=field_1]');
 await h.until(`WenShu.state().revision===${project.revision+1} && ${updatedCell}?.value==='回传后的内容'`);
 const updated=await h.host.request(`/api/projects/${project.id}`,{token});
 assert.equal(updated.status,200,JSON.stringify(updated.data));
 const row=updated.data.project.resources.find(resource=>resource.id===resourceId).smartTable.tables[0].records.find(record=>record.id==='ready');
 assert.deepEqual(row.updatedBy,{id:recipientId,name:'WPS测试editor'});
});

async function seed(h){const cookie=await h.host.nodeLogin('owner'),created=await h.host.request('/api/projects',{cookie,body:{name:'账号权限验证',accessMode:'wps',wpsMembers:[{companyId:'company',userId:'reader',role:'reader'}],pages:[createPage('仅成员可见页面',{id:'private_page',blocks:[createBlock('markdown',{id:'private_block',content:'V118_PRIVATE_RECORD'})]})]}});assert.equal(created.status,201,JSON.stringify(created.data));return {cookie,...created.data};}

test('a saved current viewer filter follows two verified WPS accounts in the table and embedded reader', { skip:!executable, timeout:90000 }, async t => {
 const h=await setup(t),cookie=await h.host.nodeLogin(),resourceId='viewer_filter_table',pageId='viewer_filter_page';
 const contactId=userId=>smartAutomationContactId({appId:'browser_fixture_app',companyId:'company',userId});
 const sharedName='同名成员';
 const smartTable=applySmartDocumentOperations(createSmartDocument(),[
  {type:'field:add',tableId:'table_1',field:{id:'assignee',title:'负责人',type:'contact'}},
  {type:'record:add',tableId:'table_1',record:{id:'owner_task',values:{field_1:'任务甲',assignee:[{id:contactId('owner'),name:sharedName}]}}},
  {type:'record:add',tableId:'table_1',record:{id:'reader_task',values:{field_1:'任务乙',assignee:[{id:contactId('reader'),name:sharedName}]}}},
 ]);
 const article=createPage('任务预览',{id:'viewer_filter_article',blocks:[createBlock('smartTable',{id:'viewer_filter_block',resourceId})]});
 const created=await h.host.request('/api/projects',{cookie,body:{name:'当前人员筛选',accessMode:'wps',
  wpsMembers:[{companyId:'company',userId:'reader',role:'reader'}],
  pages:[createPage('任务表',{id:pageId,kind:'smartTable',resourceId}),article],
  resources:[{id:resourceId,type:'smartTable',name:'任务表',smartTable}],
 }});
 assert.equal(created.status,201,JSON.stringify(created.data));
 const {project,token}=created.data;
 const pathFor=id=>`/?project=${project.id}#/page/${id}`;
 const find=selector=>`document.querySelector(${JSON.stringify(selector)})`;
 const click=async (selector,page=h)=>{await page.until(find(selector));await page.evaluate(`${find(selector)}.click()`);};
 const enter=async (page,actor)=>{
  h.host.setActor(actor);
  await page.navigate(pathFor(pageId));
  await page.until(`${find('[name=password]')}?.disabled===true`);
  await page.signIn();
  await page.evaluate(`${find('[name=projectId]')}.form.requestSubmit()`);
  await page.until(`WenShu.state().status==='synced' && ${find('#typed-smart-document-editor [data-smart-grid]')}`);
 };
 const rows=scope=>`[...document.querySelectorAll(${JSON.stringify(scope+' [data-record-row]')})].map(row=>row.dataset.recordRow)`;
 const expectRows=async (page,scope,expected)=>page.until(`JSON.stringify(${rows(scope)})===${JSON.stringify(JSON.stringify(expected))}`);
 const editor='#typed-smart-document-editor';
 const embedded='[data-smart-block-id=viewer_filter_block]';
 await enter(h,'owner');
 await expectRows(h,editor,['owner_task','reader_task']);
 await click(`${editor} [data-action=filters]`);
 await click('[data-panel-form] [data-action=add-rule]');
 await h.evaluate(`(()=>{const f=${find('[data-panel-form]')};for(const [name,value] of [['fieldId','assignee'],['operator','in']]){const input=f.elements[name];input.value=value;input.dispatchEvent(new Event('change',{bubbles:true}));}})()`);
 await click('[data-panel-form] [data-person-filter-open]');
 await click('[data-panel-form] [data-person-filter-viewer]');
 await h.evaluate(`${find('[data-panel-form]')}.requestSubmit()`);
 await expectRows(h,editor,['owner_task']);
 await click(`${editor} [data-action=save]`);
 await h.until(`WenShu.state().revision===${project.revision+1} && WenShu.state().status==='synced'`);
 const readSaved=async()=> (await h.host.request(`/api/projects/${project.id}`,{token})).data.project.resources[0].smartTable;
 assert.deepEqual((await readSaved()).tables[0].views[0].options.filters,[{fieldId:'assignee',operator:'in',value:{currentViewer:true}}]);
 await h.send('Page.reload');
 await expectRows(h,editor,['owner_task']);
 await click(`${editor} [data-action=filters]`);
 assert.equal(await h.evaluate(`${find('[data-panel-form] [name=value]')}.value`),'我（当前登录人）');
 await click('[data-panel-form] [data-person-filter-open]');
 assert.equal(await h.evaluate(`${find('[data-panel-form] [data-person-filter-viewer]')}.getAttribute('aria-pressed')`),'true');
 await click('[data-panel-form] [data-action=panel-cancel]');
 await h.evaluate(`(()=>{const create=URL.createObjectURL;URL.createObjectURL=function(blob){if(blob.type.includes('text/csv'))blob.text().then(text=>window.exportedViewerCsv=text);return create.call(this,blob);};})()`);
 await click(`${editor} [data-action=export]`);
 await click('[data-panel-form] [data-action=export-csv]');
 await h.until('window.exportedViewerCsv');
 const csv=await h.evaluate('window.exportedViewerCsv');
 assert.match(csv,/任务甲/u);
 assert.doesNotMatch(csv,/任务乙/u);

 const reader=await h.isolatedPage();
 await enter(reader,'reader');
 assert.equal(await reader.evaluate('WenShu.state().role'),'reader');
 await expectRows(reader,editor,['reader_task']);
 await reader.evaluate(`location.hash='#/page/${article.id}'`);
 await expectRows(reader,embedded,['reader_task']);
 await h.evaluate(`location.hash='#/page/${article.id}'`);
 await expectRows(h,embedded,['owner_task']);
 assert.deepEqual((await readSaved()).tables[0].records.map(record=>record.id),['owner_task','reader_task']);
 const revoked=await h.host.updateGrants(project.id,[]);
 assert.equal(revoked.status,200,JSON.stringify(revoked.data));
 await reader.until('WenShu.state().status==="expired"');
 await expectRows(reader,embedded,[]);
});

test('a shared button compares each signed-in WPS editor with the assigned contact by stable ID', { skip:!executable, timeout:90000 }, async t => {
 const h=await setup(t), cookie=await h.host.nodeLogin(), resourceId='viewer_button_table', pageId='viewer_button_page';
 const identity=userId=>({id:smartAutomationContactId({appId:'browser_fixture_app',companyId:'company',userId}),name:'同名验收人'});
 const smartTable=applySmartDocumentOperations(createSmartDocument(),[
  {type:'field:add',tableId:'table_1',field:{id:'assignee',title:'验收人',type:'contact'}},
  {type:'field:add',tableId:'table_1',field:{id:'approve',title:'验收',type:'button',buttonSettings:{
   label:'验收',color:'teal',successMessage:'验收已更新',
   conditions:[{fieldId:'assignee',operator:'eq',value:{currentViewer:true}}],
   action:{type:'updateRecord',fieldId:'field_2',value:'已完成'},
  }}},
  ...['owner','reader'].map(userId=>({type:'record:add',tableId:'table_1',record:{
   id:userId+'_task', values:{field_1:userId==='owner'?'任务甲':'任务乙',field_2:'未开始',assignee:[identity(userId)]},
  }})),
 ]);
 const created=await h.host.request('/api/projects',{cookie,body:{
  name:'当前人员验收',accessMode:'wps',wpsMembers:[{companyId:'company',userId:'reader',role:'editor'}],
  pages:[createPage('验收表',{id:pageId,kind:'smartTable',resourceId})],
  resources:[{id:resourceId,type:'smartTable',name:'验收表',smartTable}],
 }});
 assert.equal(created.status,201,JSON.stringify(created.data));
 const {project,token}=created.data;
 const durable=async()=>{
  const response=await h.host.request(`/api/projects/${project.id}`,{token});
  assert.equal(response.status,200);
  return response.data.project.resources.find(resource=>resource.id===resourceId).smartTable.tables[0].records.map(record=>record.values.field_2);
 };
 const enter=async (page,userId)=>{
  h.host.setActor(userId);
  await page.navigate(`/?project=${project.id}#/page/${pageId}`);
  await page.until('document.querySelector("[name=password]")?.disabled===true');
  await page.signIn();
  await page.evaluate('document.querySelector("[name=projectId]").form.requestSubmit()');
  await page.until('WenShu.state().writable && WenShu.state().status==="synced" && document.querySelector("[data-smart-grid]")');
 };
 const approve=(page,userId)=>page.evaluate(`document.querySelector('[data-record-row=${userId}_task] [data-button-field-id=approve]').click()`);
 const status=text=>`document.querySelector('[data-smart-status]')?.textContent.includes(${JSON.stringify(text)})`;
 await enter(h,'owner');
 await approve(h,'reader');
 await h.until(status('未符合'));
 assert.deepEqual(await durable(),['未开始','未开始']);
 await approve(h,'owner');
 await h.until(status('验收已更新'));
 assert.deepEqual(await durable(),['已完成','未开始']);

 const member=await h.isolatedPage();
 await enter(member,'reader');
 await approve(member,'reader');
 await member.until(status('验收已更新'));
 assert.deepEqual(await durable(),['已完成','已完成']);
});

test('the verified WPS account and scoped contact directories show avatars without saving them', {skip:!executable,timeout:90000}, async t=>{
 const images='https://wps-home.wpscdn.cn/images/wenshu-profile-';
 const profileAvatars={owner:`${images}owner.png?size=96&v=42`,reader:`${images}reader.png`};
 const enterpriseId=smartAutomationContactId({appId:'browser_fixture_app',companyId:'company',userId:'enterprise_member'});
 const fallbackId=smartAutomationContactId({appId:'browser_fixture_app',companyId:'company',userId:'no_avatar'});
 const enterpriseAvatar=`${images}enterprise.png`;
 const remoteId=smartAutomationContactId({appId:'browser_fixture_app',companyId:'company',userId:'remote_member'});
 const h=await setup(t,{profileAvatars,wpsEnterpriseContacts:true,wpsDepartmentDirectory:{async listContacts({cursor}){
  if(cursor==='second')return {contacts:[{id:remoteId,name:'远端成员'}]};
  return {nextCursor:'second',contacts:[{id:enterpriseId,name:'企业成员',avatarUrl:enterpriseAvatar},
   {id:fallbackId,name:'备用成员',avatarUrl:`${images}fallback.png?private=discard`}]};
 }}});
 const received=[], replies=[];
 const stop=h.on('Fetch.requestPaused',({requestId,request})=>{
  received.push(request);
  replies.push(h.send('Fetch.fulfillRequest',{requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'image/png'}],
   body:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jv5sAAAAASUVORK5CYII='}));
 });
 t.after(stop);
 await h.send('Fetch.enable',{patterns:[{urlPattern:images+'*',resourceType:'Image'}]});
 const ownerCookie=await h.host.nodeLogin('owner'), readerCookie=await h.host.nodeLogin('reader');
 const resourceId='profile_table', pageId='profile_page';
 const smartTable=applySmartDocumentOperations(createSmartDocument(),[
  {type:'field:add',tableId:'table_1',field:{id:'owner',title:'负责人',type:'contact',multipleContacts:false}},
  {type:'record:add',tableId:'table_1',record:{id:'profile_row',values:{field_1:'合成记录'}}},
 ]);
 const created=await h.host.request('/api/projects',{cookie:ownerCookie,body:{name:'个人头像验证',accessMode:'wps',
  wpsMembers:[{companyId:'company',userId:'reader',role:'reader'},{companyId:'company',userId:'never_joined',role:'reader'}],
  pages:[createPage('个人头像',{id:pageId,kind:'smartTable',resourceId})],
  resources:[{id:resourceId,type:'smartTable',name:'个人头像',smartTable}],
 }});
 assert.equal(created.status,201,JSON.stringify(created.data));
 const id=created.data.project.id;
 assert.equal((await h.host.request(`/api/projects/${id}/join`,{cookie:readerCookie,body:{}})).status,200);
 h.host.setActor('owner');
 await h.navigate(`/?project=${id}#/page/${pageId}`);
 await h.until('document.querySelector("[name=password]")?.disabled===true');
 // Simulate a dropped completion message. The verified session should still join once.
 await h.evaluate("window.addEventListener('message',e=>{if(e.data?.type==='wenshu-wps-auth-complete')e.stopImmediatePropagation()},true)");
 await h.signIn();
 await h.until('WenShu.state().status==="synced" && document.querySelector("[data-record-row=profile_row]")');
 await h.until('document.querySelector("[data-action=profile] img")?.naturalWidth === 1 && document.querySelector(".member-dot img")?.naturalWidth === 1');
 assert.equal(await h.evaluate('document.querySelector("[data-action=profile] img").referrerPolicy'),'no-referrer');
 await h.evaluate('document.querySelector("[data-record-row=profile_row] [data-contact-open]").click()');
 const readerId=smartAutomationContactId({appId:'browser_fixture_app',companyId:'company',userId:'reader'});
 const neverJoinedId=smartAutomationContactId({appId:'browser_fixture_app',companyId:'company',userId:'never_joined'});
 const row=`document.querySelector('[data-contact-person="${readerId}"]')`;
 await h.until(`${row}?.querySelector('img[data-contact-avatar-loaded]')?.naturalWidth === 1`);
 assert.equal(await h.evaluate(`!document.querySelector('[data-contact-person="${neverJoinedId}"]')`),true);
 assert.equal(await h.evaluate(`${row}.querySelector('img').referrerPolicy`),'no-referrer');
 const search=name=>h.evaluate(`(()=>{const box=document.querySelector('[data-contact-search]');box.value=${JSON.stringify(name)};box.dispatchEvent(new Event('input',{bubbles:true}));})()`);
 await search('远端');
 await h.until(`document.querySelector('[data-contact-person="${remoteId}"]')?.textContent.includes('远端成员')`);
 await search('');
 await h.evaluate('document.querySelector("[data-contact-directory-open]").click()');
 await h.until(`document.querySelector('[data-contact-directory-dialog][open] [data-contact-person="${neverJoinedId}"]')`);
 await h.evaluate('document.querySelector("[data-contact-enterprise-open]").click()');
 const directoryRow=id=>`document.querySelector('[data-contact-directory-dialog][open] [data-contact-person="${id}"]')`;
 const enterpriseRow=directoryRow(enterpriseId), fallbackRow=directoryRow(fallbackId);
 await h.until(`${enterpriseRow}?.querySelector('img[data-contact-avatar-loaded]')?.naturalWidth === 1`);
 assert.equal(await h.evaluate(`${fallbackRow}?.querySelector('.sd-contact-avatar')?.dataset.contactInitial`),'备');
 assert.equal(await h.evaluate(`Boolean(${fallbackRow}?.querySelector('img'))`),false);
 assert.equal(await h.evaluate(`${enterpriseRow}.querySelector('img').referrerPolicy`),'no-referrer');
 await h.evaluate(`${enterpriseRow}.click()`);
 const selectedRow=`document.querySelector('[data-contact-directory-selected] [data-contact-directory-remove="${enterpriseId}"]')`;
 await h.until(`${selectedRow}?.querySelector('img[data-contact-avatar-loaded]')?.naturalWidth === 1`);
 await h.evaluate('document.querySelector("[data-contact-recent-open]").click()');
 assert.equal(await h.evaluate(`Boolean(${enterpriseRow})`),false,'the recent tab does not list the unconfirmed candidate');
 const selectedAvatar=`${selectedRow}?.querySelector('[data-contact-avatar-url], img[data-contact-avatar-loaded]')`;
 assert.equal(await h.evaluate(`Boolean(${selectedAvatar})`),true,'the selected person keeps the authorized avatar when switching sources');
 await h.until(`${selectedRow}?.querySelector('img[data-contact-avatar-loaded]')?.naturalWidth === 1`);
 assert.equal(await h.evaluate(`${selectedRow}.querySelector('img').referrerPolicy`),'no-referrer');
 await h.evaluate('document.querySelector("[data-contact-directory-confirm]").click()');
 await h.evaluate('document.querySelector(".sd-top-actions [data-action=save]").click()');
 await h.until('WenShu.state().revision===1 && WenShu.state().status==="synced"');
 await Promise.all(replies);
 assert.ok(received.some(request=>request.url===profileAvatars.owner));
 assert.ok(received.some(request=>request.url===profileAvatars.reader));
 assert.ok(received.some(request=>request.url===enterpriseAvatar));
 assert.ok(received.every(request=>!request.url.includes('fallback.png')));
 assert.ok(received.every(request=>!Object.keys(request.headers).some(name=>name.toLowerCase()==='referer')));
 const durable=await readFile(projectRecordPath(h.host.dataDir,id),'utf8');
 assert.deepEqual(JSON.parse(durable).project.resources[0].smartTable.tables[0].records[0].values.owner,[{id:enterpriseId,name:'企业成员'}]);
 assert.doesNotMatch(durable,/wenshu-profile-/);
 await h.evaluate('document.querySelector("[data-record-row=profile_row] [data-contact-open]").click()');
 await h.evaluate('document.querySelector("[data-contact-directory-open]").click()');
 assert.equal(await h.evaluate(`${selectedRow}?.querySelector('.sd-contact-name')?.textContent`),'企业成员');
 await h.evaluate('document.querySelector("[data-contact-directory-cancel]").click()');
});

test('WPS readers load authorized relation sources in saved home and article tables and clear a revoked preview', {skip:!executable,timeout:90000}, async t=>{
 const source={driveId:'wiki_drive',fileId:'wiki_table'};
 let label='WPS 云端合成记录', denied=false, reads=0;
 let sourceUrl='https://365.kdocs.cn/l/synthetic-wiki-association';
 const h=await setup(t,{wpsCloudDbsheet:{read({driveId,fileId}){
  assert.deepEqual({driveId,fileId},source);
  reads++;
  if(denied)throw Object.assign(Error('文件访问已撤回'),{code:'WPS_CLOUD_SOURCE_FORBIDDEN',status:403});
  const document=applySmartDocumentOperations(createSmartDocument(),[
   {type:'record:add',tableId:'table_1',record:{id:'cloud_row',values:{field_1:label}}},
  ]);
  return {title:'WPS 云表',url:sourceUrl,document};
 }},wpsCloudFiles:{list(){return {items:[]};}}});
 const cookie=await h.host.nodeLogin();
 const smartTable=applySmartDocumentOperations(createSmartDocument(),[
  {type:'field:add',tableId:'table_1',field:{id:'linked',title:'来源记录',type:'recordLink',recordLinkSettings:{wpsSource:source,tableId:'table_1',multiple:true}}},
  {type:'record:add',tableId:'table_1',record:{id:'wiki_row',values:{field_1:'文章合成记录',linked:['cloud_row']}}},
 ]);
 const page=createPage('云表文章',{id:'cloud_article',blocks:[createBlock('smartTable',{id:'article_grid',smartTable})]});
 const home=createDefaultHome();
 home.title='云表首页';
 home.modules.push(createHomeModule('content',{
  id:'home_cloud',block:{id:'home_grid',type:'smartTable',resourceId:'cloud_embed'},
 }));
 const created=await h.host.request('/api/projects',{cookie,body:{name:'嵌入云表验证',accessMode:'wps',
  wpsMembers:[{companyId:'company',userId:'reader',role:'reader'}],home,pages:[page],
  resources:[{id:'cloud_embed',type:'smartTable',name:'首页云关联表',smartTable}],
 }});
 assert.equal(created.status,201,JSON.stringify(created.data));
 h.host.setActor('reader');
 await h.send('Page.addScriptToEvaluateOnNewDocument',{source:`{
  const schedule=window.setTimeout.bind(window);
  window.setTimeout=(fn,delay,...args)=>schedule(fn,delay===60000?1200:delay,...args);
 }`});
 const find=selector=>`document.querySelector(${JSON.stringify(selector)})`;
 const click=async selector=>{await h.until(find(selector));await h.evaluate(`${find(selector)}.click()`);};
 const authorize='[data-reader-wps-relation-access]:not([hidden])';
 const cloud='[data-record-wps-source]';
 const preview='dialog.sd-panel-wide[open] [data-smart-document-view]';
 await h.navigate(`/?project=${created.data.project.id}#/home`);
 await h.until('document.querySelector("[name=password]")?.disabled===true');
 await h.signIn();
 await h.evaluate('document.querySelector("[name=projectId]").form.requestSubmit()');
 await h.until(`WenShu.state().status==='synced' && WenShu.state().role==='reader' && ${find('[data-smart-block-id=home_grid]')}`);
 await h.until(find(authorize));
 assert.equal(reads,0);
 assert.equal(await h.evaluate(`!!${find(cloud)}`),false);
 await h.approveWpsPopup(authorize);
 await h.until(`${find(cloud)}?.textContent.includes(${JSON.stringify(label)})`);
 await click(`${cloud}[data-action=record-detail]`);
 await h.until(`${find('[data-reader-detail] .sd-reader-detail-content')}?.textContent.includes(${JSON.stringify(label)})`);
 const detailTitle=find('[data-reader-detail] summary > span');
 assert.equal(await h.evaluate(`${detailTitle}?.textContent`),label);
 assert.equal(await h.evaluate(`Boolean(${find('[data-reader-detail] .sd-reader-record:modal')})`),true);
 assert.equal(await h.evaluate(`Boolean(${find('[data-reader-detail] #resource-library-button')})`),false);
 await h.shot('smart-association-reader-detail-modal');
 const detailSource=find('[data-reader-detail] [data-detail-source-open]');
 assert.equal(await h.evaluate(`${detailSource}?.href`),sourceUrl);
 label='WPS 云表新记录名称';
 sourceUrl=undefined;
 await h.until(`${find('[data-reader-detail] .sd-reader-detail-content')}?.textContent.includes(${JSON.stringify(label)})`);
 assert.equal(await h.evaluate(`${detailTitle}?.textContent`),label);
 assert.equal(await h.evaluate(`Boolean(${detailSource})`),false);
 sourceUrl='https://365.kdocs.cn/l/synthetic-replaced-association';
 await h.until(`${detailSource}?.href===${JSON.stringify(sourceUrl)}`);
 await click('[data-reader-detail-close]');
 await click('[data-action=record-link-preview]');
 const listSource=find('[data-linked-records-source]');
 assert.deepEqual(await h.evaluate(`[${listSource}?.href,${listSource}?.target]`),[sourceUrl,'_blank']);
 sourceUrl=undefined;
 await h.until(`${listSource}?.tagName==='BUTTON'`);
 await click('[data-linked-records-source]');
 await h.until(`${find(preview)}?.textContent.includes(${JSON.stringify(label)})`);
 assert.equal(await h.evaluate(`!!${find(`${preview} .sd-document-data, ${preview} [data-reader-export]`)}`),false);
 label='WPS 云表刷新记录';
 await h.until(`${find(preview)}?.textContent.includes(${JSON.stringify(label)})`);
 denied=true;
 await h.until(`!${find(preview)} && !${find(cloud)} && !!${find('[data-stale-record-link]')}`);
 assert.equal(await h.evaluate(`document.querySelector('#main-content').textContent.includes(${JSON.stringify(label)})`),false);
 denied=false;
 sourceUrl='https://365.kdocs.cn/l/synthetic-replaced-association';
 await h.evaluate(`location.hash='#/page/${page.id}'`);
 await h.until(`${find(`[data-smart-block-id=article_grid] ${cloud}`)}?.textContent.includes(${JSON.stringify(label)})`);
 const linkedDialog='[data-linked-records-dialog][open]';
 const linkedSearch=`${linkedDialog} [data-linked-records-search]`;
 const linkedRow=`${linkedDialog} [data-linked-records-row=cloud_row]`;
 await click('[data-smart-block-id=article_grid] [data-action=record-link-preview]');
 await h.until(`${find(linkedRow)}?.textContent.includes(${JSON.stringify(label)})`);
 await h.evaluate(`(() => {
  const input=${find(linkedSearch)};
  input.value='同窗口更新';input.dispatchEvent(new Event('input',{bubbles:true}));input.focus();
 })()`);
 label='WPS 云表同窗口更新';
 await h.until(`${find(linkedRow)}?.textContent.includes(${JSON.stringify(label)}) && !${find(linkedRow)}.hidden`);
 assert.equal(await h.evaluate(`${find(linkedSearch)}.value`), '同窗口更新');
 assert.equal(await h.evaluate(`document.activeElement===${find(linkedSearch)}`),true);
 await click('[data-linked-records-open=cloud_row]');
 await h.until(`${detailSource}?.href===${JSON.stringify(sourceUrl)} && !${find(linkedDialog)}`);
 await click('[data-reader-detail-close]');
 await h.until(`${find(linkedSearch)}?.value==='同窗口更新' && !${find(linkedRow)}.hidden`);
 assert.equal(await h.evaluate(`document.activeElement===${find('[data-linked-records-open=cloud_row]')}`),true);
 await click('[data-linked-records-open=cloud_row]');
 await h.until(`${detailSource}?.href===${JSON.stringify(sourceUrl)} && !${find(linkedDialog)}`);
 denied=true;
 await h.until(`!${detailSource} && !${find('[data-reader-detail] details')} && !${find(cloud)} && !!${find('[data-stale-record-link]')}`);
 assert.equal(await h.evaluate(`document.querySelector('#main-content').textContent.includes(${JSON.stringify(label)})`),false);
 const saved=await h.host.request(`/api/projects/${created.data.project.id}`,{token:created.data.token});
 assert.equal(saved.status,200);
 assert.equal(JSON.stringify(saved.data).includes(label),false);
});

test('the WPS cloud attachment popup searches and browses favorites, then saves a reference downloaders can download', {skip:!executable,timeout:90000}, async t=>{
 const calls=[];
 const source={driveId:'library_a',fileId:'file_a'};
 const reference={name:'测试云文档.pdf',url:'https://365.kdocs.cn/l/syntheticSourceDoc',wpsSource:source};
 const legacyReference={name:'已存在的链接',url:'https://365.kdocs.cn/l/legacyAttachment'};
 const signedUrl='https://storage.wps.cn/object?mock_signature=fixture';
 const downloadGrants=new Set();
 let denyDownload=false;
 let originalAvailable=false;
 const h=await setup(t,{wpsCloudFiles:{
  async list({accessToken,view,query}){
   assert.match(accessToken,/^[a-f0-9]{48}$/);
   calls.push(view);
   if(view==='recent')return {items:[]};
   if(view==='all')assert.equal(query,'测试云文档');
   else assert.equal(view,'frequent');
   return {items:[{kind:'file',driveId:'library_a',fileId:'file_a',name:'测试云文档.pdf',selectable:true}]};
  },
  async select({accessToken,entries}){
   assert.match(accessToken,/^[a-f0-9]{48}$/);
   assert.deepEqual(entries,[source]);
   calls.push('select');
   if(!originalAvailable)throw Object.assign(Error('当前原件缺少稳定链接或已撤权。'),{status:403,code:'WPS_CLOUD_FILE_UNAVAILABLE'});
   return {files:[reference]};
  },
  async download({accessToken,url,wpsSource}){
   assert.match(accessToken,/^[a-f0-9]{48}$/u);
   assert.deepEqual({url,wpsSource},{url:reference.url,wpsSource:source});
   downloadGrants.add(accessToken);
   if(denyDownload)throw Object.assign(Error('当前 WPS 账号没有下载权限。'),{status:403,code:'WPS_CLOUD_DOWNLOAD_DENIED'});
   return {url:signedUrl};
  }
 }});
 const cookie=await h.host.nodeLogin(),resourceId='cloud_resource',pageId='cloud_page';
 const smartTable={version:1,activeTableId:'table_a',tables:[{id:'table_a',title:'资料表',
  fields:[{id:'title',title:'内容',type:'text'},{id:'files',title:'材料',type:'attachment'}],
  records:[{id:'row_a',values:{title:'示例记录',files:[legacyReference]}}],
  views:[{id:'grid',title:'表格',type:'grid',options:{}}],
 }]};
 const article=createPage('嵌入云附件',{id:'cloud_attachment_article',blocks:[createBlock('smartTable',{id:'cloud_attachment_block',resourceId})]});
 const created=await h.host.request('/api/projects',{cookie,body:{name:'云文件工程',accessMode:'wps',
  wpsMembers:[{companyId:'company',userId:'reader',role:'downloader'}],
  pages:[createPage('云文件',{id:pageId,kind:'smartTable',resourceId}),article],
  resources:[{id:resourceId,type:'smartTable',name:'云文件',smartTable}],
 }});
 assert.equal(created.status,201,JSON.stringify(created.data));
 const {project,token}=created.data;
 const fileButton='[data-record-row=row_a] [data-attachment-open]';
 const find=selector=>`document.querySelector(${JSON.stringify(selector)})`;
 const click=async (selector,page=h)=>{await page.until(find(selector));await page.evaluate(`${find(selector)}.click()`);};
 const enter=async (page,actor)=>{
  h.host.setActor(actor);
  await page.navigate(`/?project=${project.id}#/page/${pageId}`);
  await page.until('document.querySelector("[name=password]")?.disabled===true');
  await page.signIn();
  await page.evaluate('document.querySelector("[name=projectId]").form.requestSubmit()');
  await page.until(`WenShu.state().status==='synced' && ${find(fileButton)}`);
 };
 const downloadButton='[data-attachment-download-wps]';
 const downloadLogin='[data-attachment-authorize-download-wps]';
 const downloadStatus='[data-attachment-status]';
 const downloadLink='.sd-attachment-wps-download';
 const captureDownloads=page=>page.evaluate(`(() => {
  window.capturedWpsDownloads=[];
  document.addEventListener('click',event=>{
   if(!event.target.matches(${JSON.stringify(downloadLink)}))return;
   event.preventDefault();
   const {href,target,rel,referrerPolicy,download}=event.target;
   capturedWpsDownloads.push({href,target,rel,referrerPolicy,download});
  },true);
 })()`);
 const verifyDownload=async (page,count)=>{
  await page.until(`capturedWpsDownloads.length===${count} || ${find(downloadLink)}`);
  if(await page.evaluate(`capturedWpsDownloads.length<${count}`))await click(downloadLink,page);
  assert.deepEqual(await page.evaluate('capturedWpsDownloads.at(-1)'),{
   href:signedUrl,target:'_blank',rel:'noopener noreferrer',referrerPolicy:'no-referrer',download:reference.name,
  });
 };
 await enter(h,'owner');
 assert.equal(await h.evaluate('WenShu.state().writable'),true);
 await click(fileButton);
 await click('[data-attachment-wps-cloud]');
 await h.until(`!${find('.sd-wps-cloud-auth')}.hidden`);
 assert.deepEqual(calls,[]);
 await h.approveWpsPopup('[data-wps-cloud-authorize]');
 await h.until(`${find('[data-wps-cloud-status]')}?.textContent==='暂无可显示的文件'`);
 await h.evaluate(`(() => {
  const search=${find('[data-wps-cloud-search]')};
  search.value='测试云文档';
  search.dispatchEvent(new Event('input',{bubbles:true}));
 })()`);
 await click('[data-wps-cloud-kind=file]');
 assert.equal(await h.evaluate(`!!${find('[data-attachment-wps-cloud-picker] #resource-library-button')}`),false);
 await click('[data-wps-cloud-view=frequent]');
 await h.until(`${find('[data-wps-cloud-kind=file]')}?.getAttribute('aria-pressed')==='true'`);
 await click('[data-wps-cloud-confirm]');
 await h.until(`${find('[data-wps-cloud-status]')}?.textContent.includes('当前原件缺少稳定链接或已撤权')`);
 assert.equal((await h.host.request(`/api/projects/${project.id}`,{token})).data.project.revision,project.revision);
 originalAvailable=true;
 await h.shot('wps-cloud-attachment-picker');
 await click('[data-wps-cloud-confirm]');
 await h.until(`!${find('[data-attachment-wps-cloud-picker]')}`);
 assert.deepEqual(calls,['recent','all','frequent','select','select']);
 assert.equal((await h.host.request(`/api/projects/${project.id}`,{token})).data.project.revision,project.revision);
 await click(downloadButton);
 await h.until(`${find(downloadStatus)}?.textContent.includes('需要先保存表格')`);
 assert.equal(downloadGrants.size,0);
 await click('.sd-top-actions [data-action=save]');
 await h.until(`WenShu.state().revision === ${project.revision+1} && ${find('[data-smart-status]')}?.textContent.includes('已保存')`);
 const readFiles=snapshot=>snapshot.resources.find(item=>item.id===resourceId).smartTable.tables[0].records[0].values.files;
 const saved=readFiles((await h.host.request(`/api/projects/${project.id}`,{token})).data.project);
 assert.deepEqual(saved,[legacyReference,reference]);
 const backupResponse=await fetch(`${h.host.url}/api/projects/${project.id}/export`,{headers:{Authorization:`Bearer ${token}`}});
 assert.equal(backupResponse.status,200);
 assert.deepEqual(readFiles((await readProjectBackup(await backupResponse.blob())).project),saved);
 await h.evaluate('window.beforeAttachmentReload=true');
 await h.send('Page.reload');
 await h.until(`!window.beforeAttachmentReload && window.WenShu?.state().status==='synced' && ${find(fileButton)}`);
 await captureDownloads(h);
 await click(fileButton);
 await h.until(`[...document.querySelectorAll('.sd-attachment-filename')].some(node=>node.textContent==='测试云文档.pdf')`);
 assert.equal(await h.evaluate(`!!${find('a[href="https://365.kdocs.cn/l/syntheticSourceDoc"]')}`),true);
 assert.equal(await h.evaluate(`document.querySelectorAll('${downloadButton}').length`),1);
 await click(downloadButton);
 await verifyDownload(h,1);
 const reader=await h.isolatedPage();
 await enter(reader,'reader');
 assert.equal(await reader.evaluate('WenShu.state().role'),'reader');
 await captureDownloads(reader);
 await click(fileButton,reader);
 assert.equal(await reader.evaluate(`!!${find('[data-attachment-wps-cloud]')}`),false);
 await click(downloadButton,reader);
 await reader.approveWpsPopup(downloadLogin);
 await reader.until(`${find(downloadStatus)}?.textContent.includes('已授权 WPS 云文件')`);
 assert.equal(downloadGrants.size,1);
 await click(downloadButton,reader);
 await verifyDownload(reader,1);
 assert.equal(downloadGrants.size,2);
 await reader.evaluate(`location.hash='#/page/${article.id}'`);
 const embeddedButton='[data-smart-block-id=cloud_attachment_block] [data-record-row=row_a] [data-attachment-open]';
 await click(embeddedButton,reader);
 await click(downloadButton,reader);
 await verifyDownload(reader,2);
 denyDownload=true;
 await click(downloadButton,reader);
 await reader.until(`${find(downloadStatus)}?.textContent.includes('没有下载权限')`);
 assert.equal(await reader.evaluate('capturedWpsDownloads.length'),2);
 assert.equal(await reader.evaluate(`!!${find(downloadLink)}`),false);
 const confirmed=(await h.host.request(`/api/projects/${project.id}`,{token})).data.project;
 assert.deepEqual(readFiles(confirmed),saved);
 assert.doesNotMatch(JSON.stringify(confirmed),/mock_signature/u);
});

test('WPS cloud relation selects a table, persists its IDs and reloads the source with the viewer grant', {skip:!executable,timeout:90000}, async t=>{
 const source={driveId:'cloud_drive',fileId:'cloud_sheet'};
 const calls=[], searches=[];
 const cloudTableId='3';
 const originalUrl='https://365.kdocs.cn/l/synthetic-cloud-source';
 let liveTitle='云端记录甲', denySource=false;
 let sourceUrl=originalUrl;
 const h=await setup(t,{
  wpsCloudWiki:true,
  wpsCloudRelationFiles:{list({view,query,cursor,relation}){
   assert.equal(relation,true);
   searches.push({view,query,cursor});
   if(view!=='all')return {items:[]};
   if(!cursor)return {items:[],nextCursor:'next-search-page'};
   return {items:[{kind:'file',...source,name:'云关联来源.dbt',selectable:true}]};
  }, listWiki({spaceId,nodeId}) {
   if(!spaceId) return {items:[{kind:'library',spaceId:'knowledge',name:'企业知识库'}]};
   if(!nodeId) return {items:[{kind:'folder',spaceId,nodeId:'folder',name:'资料目录'}]};
   return {items:[{kind:'file',spaceId,nodeId:'wiki_source',name:'知识库里的云关联来源.dbt',selectable:true}]};
  }, resolveWikiFile({spaceId,nodeId,accessToken,fileAccessToken}) {
   assert.deepEqual([spaceId,nodeId],['knowledge','wiki_source']);
   assert.notEqual(accessToken,fileAccessToken);
   return source;
  }},
  wpsCloudDbsheet:{read({accessToken,driveId,fileId}){
   assert.deepEqual({driveId,fileId},source);
   assert.match(accessToken,/^[a-f0-9]{48}$/u);
   if(denySource)throw Object.assign(Error('来源已撤权'),{status:403,code:'WPS_CLOUD_SOURCE_FORBIDDEN'});
   calls.push(accessToken);
   return {title:'云关联来源',url:sourceUrl,document:applySmartDocumentOperations(createSmartDocument({id:cloudTableId}),[
    {type:'record:add',tableId:cloudTableId,record:{id:'cloud_row',values:{field_1:liveTitle}}},
    {type:'record:add',tableId:cloudTableId,record:{id:'cloud_extra',values:{field_1:`${liveTitle}备选`}}},
   ],{now:'2026-04-10T00:00:00.000Z'})};
  }},
 });
 const cookie=await h.host.nodeLogin(),resourceId='cloud_links',pageId='cloud_links_page';
 const smartTable=applySmartDocumentOperations(createSmartDocument(),[
  {type:'record:add',tableId:'table_1',record:{id:'owner_row',values:{field_1:'本地单据'}}},
 ]);
 const created=await h.host.request('/api/projects',{cookie,body:{name:'云关联项目',accessMode:'wps',
  wpsMembers:[{companyId:'company',userId:'reader',role:'reader'}],
  pages:[createPage('云关联',{id:pageId,kind:'smartTable',resourceId})],
  resources:[{id:resourceId,type:'smartTable',name:'云关联',smartTable}],
 }});
 assert.equal(created.status,201,JSON.stringify(created.data));
 const {project,token}=created.data;
 const route=`/?project=${project.id}#/page/${pageId}`;
 const find=selector=>`document.querySelector(${JSON.stringify(selector)})`;
 const click=async (page,selector)=>{await page.until(find(selector));await page.evaluate(`${find(selector)}.click()`);};
 const enter=async (page,actor)=>{
  h.host.setActor(actor);
  await page.navigate(route);
  await page.until('document.querySelector("[name=password]")?.disabled===true');
  await page.signIn();
  await page.evaluate('document.querySelector("[name=projectId]").form.requestSubmit()');
  await page.until(`window.WenShu?.state().status==='synced' && ${find('[data-record-row=owner_row]')}`);
 };
 await enter(h,'owner');
 for(const selector of ['[data-action=field-add]','[data-field-type-toggle]','[data-choose-type=recordLink]',
  '[data-record-link-file-open]','[data-record-link-wps-cloud]'])await click(h,selector);
 await h.approveWpsPopup('[data-wps-cloud-authorize]');
 await h.until(`!${find('.sd-wps-cloud-browser')}?.hidden && ${find('[data-wps-cloud-view=recent]')}?.getAttribute('aria-pressed')==='true'`);
 await click(h,'[data-wps-cloud-view=sharedByMe]');
 await h.until(`${find('[data-wps-cloud-view=sharedByMe]')}?.getAttribute('aria-pressed')==='true' && ${find('[data-wps-cloud-status]')}?.textContent==='暂无可显示的文件'`);
 assert.ok(searches.some(entry=>entry.view==='sharedByMe'));
 for(const view of ['starred','frequent']) {
  await click(h,`[data-wps-cloud-view=${view}]`);
  await h.until(`${find(`[data-wps-cloud-view=${view}]`)}?.getAttribute('aria-pressed')==='true' && ${find('[data-wps-cloud-status]')}?.textContent==='暂无可显示的文件'`);
  assert.ok(searches.some(entry=>entry.view===view));
 }
 await click(h,'[data-wps-cloud-view=libraries]');
 await h.until(`${find('[data-wps-cloud-view=libraries]')}.getAttribute('aria-pressed')==='true'`);
 const search=find('[data-wps-cloud-search]');
 const setSearch=value=>h.evaluate(`(()=>{const input=${search};input.value=${JSON.stringify(value)};input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
 await setSearch('云关联');
 await h.until(`${find('[data-wps-cloud-location]')}?.textContent==='全部 WPS 云文件'`);
 await h.until(`!${find('[data-wps-cloud-more]')}.hidden`);
 await click(h,'[data-wps-cloud-back]');
 await h.until(`${search}.value==='' && ${find('[data-wps-cloud-view=libraries]')}.getAttribute('aria-pressed')==='true'`);
 await setSearch('云关联');
 await h.until(`!${find('[data-wps-cloud-more]')}.hidden`);
 await click(h,'[data-wps-cloud-more]');
 await h.until(`${find('[data-wps-cloud-kind=file]')}?.textContent.includes('云关联来源.dbt')`);
 assert.deepEqual(searches.filter(entry=>entry.view==='all'),[
  {view:'all',query:'云关联',cursor:undefined},
  {view:'all',query:'云关联',cursor:undefined},
  {view:'all',query:'云关联',cursor:'next-search-page'},
 ]);
 await h.until(`!${find('[data-wps-cloud-view=wiki]')}?.hidden`);
 await click(h,'[data-wps-cloud-view=wiki]');
 await h.until(`!${find('[data-wps-wiki-authorize]')}?.hidden`);
 await h.approveWpsPopup('[data-wps-wiki-authorize]');
 await click(h,'[data-wps-cloud-kind=library]');
 await click(h,'[data-wps-cloud-kind=folder]');
 await h.until(`${find('[data-wps-cloud-kind=file]')}?.textContent.includes('知识库里的云关联来源.dbt')`);
 await click(h,'[data-wps-cloud-kind=file]');
 await click(h,'[data-wps-cloud-confirm]');
 await h.until(`${find('[data-record-link-file-name]')}?.textContent==='云关联来源'`);
 const form=find('[data-panel-form]');
 await h.evaluate(`(()=>{const form=${form};form.elements.title.value='云端来源';const field=form.elements.recordLinkTableId;field.value=${JSON.stringify(cloudTableId)};field.dispatchEvent(new Event('change',{bubbles:true}));form.querySelector('[data-record-link-lookup-field=field_1]').click();form.requestSubmit();})()`);
 await h.until(`!${form}`);
 await click(h,'[data-record-row=owner_row] [data-action=record-link-pick]');
 await h.until(`${find('[data-record-link-row=cloud_row]')}?.textContent.includes('云端记录甲')`);
 await click(h,'[data-record-link-option=cloud_row]');
 await h.evaluate(`${form}.requestSubmit()`);
 await h.until(`!${form}`);
 await click(h,'.sd-top-actions [data-action=save]');
 await h.until(`WenShu.state().revision === ${project.revision+1} && ${find('[data-smart-status]')}?.textContent.includes('已保存')`);
 const stored=(await h.host.request(`/api/projects/${project.id}`,{token})).data.project;
 const table=stored.resources.find(item=>item.id===resourceId).smartTable.tables[0];
 const link=table.fields.find(field=>field.title==='云端来源');
 const lookup=table.fields.find(field=>field.type==='lookup');
 assert.deepEqual(link.recordLinkSettings.wpsSource,source);
 assert.equal(lookup.lookupSettings.linkFieldId,link.id);
 assert.deepEqual(table.records[0].values[link.id],['cloud_row']);
 assert.equal(table.records[0].values[lookup.id],null);
 assert.doesNotMatch(JSON.stringify(stored),/云端记录甲/u);
 assert.equal(JSON.stringify(stored).includes(originalUrl),false);
 const backupResponse=await fetch(`${h.host.url}/api/projects/${project.id}/export`,{headers:{Authorization:`Bearer ${token}`}});
 assert.equal(backupResponse.status,200);
 const backup=await readProjectBackup(await backupResponse.blob());
 assert.deepEqual(backup.project.resources.find(item=>item.id===resourceId).smartTable.tables[0],table);
 assert.doesNotMatch(JSON.stringify(backup.project),/云端记录甲/u);
 assert.equal(JSON.stringify(backup.project).includes(originalUrl),false);

 const refreshButton='[data-record-link-refresh]', refreshTime='[data-record-link-read-at]';
 await click(h,'[data-record-row=owner_row] [data-action=record-link-pick]');
 await h.until(`${find('[data-record-link-row=cloud_extra]')}?.textContent.includes('云端记录甲备选')`);
 assert.equal(await h.evaluate(`${find(refreshButton)}?.textContent.trim()`), '刷新');
 assert.equal(await h.evaluate(`!!${find('[data-record-link-row=cloud_row]')}`), false);
 assert.equal(await h.evaluate(`!!${find('[data-record-link-selected-only]')}`), false);
 assert.match(await h.evaluate(`${find('[data-record-link-source-file]')}?.textContent`), /云关联来源/);
 const sourceLink=find('[data-record-link-source-open]');
 const linkedUrl=new URL(await h.evaluate(`${sourceLink}?.href`));
 assert.equal(linkedUrl.origin+linkedUrl.pathname,originalUrl);
 assert.equal(linkedUrl.searchParams.get('R'),btoa(`/S/${cloudTableId}`));
 const readSyncTime=async selector=>{
  const timestamp=find(selector);
  assert.match(await h.evaluate(`${timestamp}.parentElement.textContent.trim()`),/^最近更新：\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/u);
  return h.evaluate(`${timestamp}.dateTime`);
 };
 const firstSync=await readSyncTime(refreshTime);
 await click(h,refreshButton);
 await h.until(`${find(refreshTime)}.dateTime > ${JSON.stringify(firstSync)} && !${find(refreshButton)}.disabled`);
 assert.match(await h.evaluate(`${find('[data-record-link-row=cloud_extra]')}.textContent`),/云端记录甲备选/u);
 await h.evaluate(`(() => {const search=${find('[data-record-link-search]')};search.value='云端记录';search.dispatchEvent(new Event('input',{bubbles:true}));})()`);
 await click(h,'[data-record-link-option=cloud_extra]');
 liveTitle='云端记录乙';
 sourceUrl=undefined;
 await click(h,refreshButton);
 await h.until(`${find('[data-record-link-row=cloud_extra]')}?.textContent.includes('云端记录乙备选') && !${find(refreshButton)}.disabled`);
 assert.equal(await h.evaluate(`${find('[data-record-link-search]')}.value`), '云端记录');
 assert.equal(await h.evaluate(`${find('[data-record-link-option=cloud_extra]')}.checked`), true);
 assert.equal(await h.evaluate(`Boolean(${sourceLink})`),false);
 sourceUrl=originalUrl;
 await click(h,'[data-panel-form] footer [data-action=panel-cancel]');
 await h.until(`${find('[data-record-wps-source]')}?.textContent.includes('云端记录乙')`);
 const lookupCell=`(() => {const column=${find(`th[data-field-id="${lookup.id}"]`)};return ${find('[data-record-row=owner_row]')}?.cells[column?.cellIndex]?.textContent.trim()})()`;
 await h.until(`${lookupCell}==='云端记录乙'`);
 await click(h,'[data-record-row=owner_row] [data-action=record-link-preview]');
 const previewRefresh='[data-linked-records-refresh]', previewSearch='[data-linked-records-search]';
 await h.until(`${find('[data-linked-records-row=cloud_row]')}?.textContent.includes('云端记录乙')`);
 assert.equal(await h.evaluate(`${find(previewRefresh)}?.textContent.trim()`), '刷新');
 const previewTime='[data-linked-records-dialog] time';
 const previousSync=await readSyncTime(previewTime);
 await h.evaluate(`(() => {const search=${find(previewSearch)};search.value='云端记录';search.dispatchEvent(new Event('input',{bubbles:true}));})()`);
 liveTitle='云端记录丙';
 await click(h,previewRefresh);
 await h.until(`${find('[data-linked-records-row=cloud_row]')}?.textContent.includes('云端记录丙')`);
 const latestSync=await readSyncTime(previewTime);
 assert.ok(latestSync > previousSync);
 assert.equal(await h.evaluate(`${find(previewSearch)}.value`), '云端记录');
 assert.equal(await h.evaluate(`${find('[data-linked-records-dialog]')}.open`), true);
 await click(h,'[data-linked-records-close]');
 await h.until(`${lookupCell}==='云端记录丙'`);
 // Page.reload can return before navigation commits. The old document
 // already shows this exact label, so require a new, synced document.
 const previousPage=await h.evaluate('performance.timeOrigin');
 await h.send('Page.reload');
 await h.until(`performance.timeOrigin!==${previousPage} && window.WenShu?.state().status==='synced' && ${find('[data-record-wps-source]')}?.textContent.includes('云端记录丙')`);
 await click(h,'[data-record-row=owner_row] [data-action=record-link-pick]');
 await h.until(find(refreshTime));
 assert.equal(await readSyncTime(refreshTime),latestSync,'Reading an unchanged source after reload preserves its last sync');
 await click(h,'[data-panel-form] footer [data-action=panel-cancel]');
 liveTitle='云端记录丁';
 await h.evaluate("window.dispatchEvent(new Event('focus'))");
 await h.until(`${find('[data-record-wps-source]')}?.textContent.includes('云端记录丁')`);
 await h.until(`${lookupCell}==='云端记录丁'`);
 await click(h,'[data-record-row=owner_row] [data-action=record-link-pick]');
 await h.until(find(refreshTime));
 assert.ok(await readSyncTime(refreshTime) > latestSync,'Reading a changed source advances its last sync');
 await click(h,'[data-panel-form] footer [data-action=panel-cancel]');
 const reader=await h.isolatedPage();
 await enter(reader,'reader');
 await reader.until(`${find('[data-stale-record-link]')} && !${find('[data-action=wps-relation-access]')}?.hidden`);
 await reader.approveWpsPopup('[data-action=wps-relation-access]');
 await reader.until(`${find('[data-record-wps-source]')}?.textContent.includes('云端记录丁')`);
 assert.equal(new Set(calls).size,2,'WPS source reads use the actual viewer grant');
 await click(reader,'[data-record-wps-source]');
 await reader.until(`${find('[data-reader-detail]')}?.textContent.includes('云端记录丁')`);
 const detailSource=find('[data-reader-detail] [data-detail-source-open]');
 assert.equal(await reader.evaluate(`${detailSource}?.href`),linkedUrl.href);
 assert.equal(await reader.evaluate(`${detailSource}?.target`),'_blank');
 assert.equal(await reader.evaluate(`!!${find('.sd-panel-host .sd-document-data, .sd-panel-host [data-reader-export]')}`),false);
 denySource=true;
 await reader.send('Page.reload');
 await reader.until(`window.WenShu?.state().status==='synced' && ${find('[data-stale-record-link]')}`);
 assert.equal(await reader.evaluate('document.body.textContent.includes("云端记录丁")'),false);
 assert.equal(await reader.evaluate(`Boolean(${detailSource})`),false);
 await click(h,'[data-record-row=owner_row] [data-action=record-link-pick]');
 await click(h,refreshButton);
 await h.until(`!${find('[data-record-link-row=cloud_extra]')} && ${find('[data-stale-record-link]')}`);
 assert.equal(await h.evaluate(`Boolean(${sourceLink})`),false);
 denySource=false;
 await h.send('Page.reload');
 await h.until(`${find('[data-record-wps-source]')}?.textContent.includes('云端记录丁')`);
 await click(h,'[data-record-row=owner_row] [data-action=record-link-pick]');
 await h.until(`${find('[data-record-link-row=cloud_extra]')}?.textContent.includes('云端记录丁备选')`);
 assert.equal(await h.evaluate(`fetch('/api/auth/wps/logout',{method:'POST'}).then(response=>response.status)`),200);
 await h.until(`window.WenShu?.state().status==='expired' && !${find('[data-record-link-row=cloud_extra]')}`);
});

test('WPS owner focus refresh updates a two-file formula task and delivers one notice to the reader inbox', { skip:!executable, timeout:90000 }, async t => {
 const sources=['primary','secondary'].map(fileId=>({driveId:'notice_drive',fileId})), tableId='table_1';
 const recipient=smartAutomationContactId({appId:'browser_fixture_app',companyId:'company',userId:'reader'});
 const labels={primary:'合成私有来源甲',secondary:'合成私有来源乙'};
 let deny=false, now=Date.parse('2026-12-02T10:00:00Z');
 const h=await setup(t,{automationNow:()=>now,automationTickMs:25,wpsCloudRelationFiles:{},wpsCloudDbsheet:{read({fileId}){
  if(deny && fileId==='secondary')throw Object.assign(Error('源文件拒绝访问'),{status:403,code:'WPS_CLOUD_SOURCE_FORBIDDEN'});
  return {title:'合成私有来源',document:applySmartDocumentOperations(createSmartDocument(),[
   {type:'record:add',tableId,record:{id:'remote',values:{field_1:labels[fileId]}}},
  ])};
 }}});
 const ownerCookie=await h.host.nodeLogin(), resourceId='notice_source', pageId='notice_page';
 const smartTable=applySmartDocumentOperations(createSmartDocument(),[
  ...sources.flatMap(wpsSource=>[
   {type:'field:add',tableId,field:{id:`${wpsSource.fileId}_link`,title:`物料 ${wpsSource.fileId}`,type:'recordLink',
    recordLinkSettings:{wpsSource,tableId,multiple:true}}},
   {type:'field:add',tableId,field:{id:`${wpsSource.fileId}_lookup`,title:`物料名称 ${wpsSource.fileId}`,type:'lookup',
    lookupSettings:{source:'relation',linkFieldId:`${wpsSource.fileId}_link`,targetFieldId:'field_1',aggregation:'Origin'}}},
  ]),
  {type:'field:add',tableId,field:{id:'name_text',title:'物料名称文本',type:'formula',formula:'CONCAT([@primary_lookup],[@secondary_lookup])'}},
  {type:'field:add',tableId,field:{id:'name_suffix',title:'物料名称摘要',type:'formula',formula:'RIGHT([@name_text],8)'}},
  {type:'field:add',tableId,field:{id:'contact',title:'经办人',type:'contact'}},
  {type:'field:add',tableId,field:{id:'notice',title:'物料来源提醒',type:'automation',
   automationSettings:{trigger:'updated',triggerFieldId:'name_suffix',contactFieldId:'contact',enabled:true}}},
  {type:'record:add',tableId,record:{id:'row',values:{field_1:'目标单据',primary_link:['remote'],secondary_link:['remote'],
   contact:[{id:recipient,name:'合成收件人'}]}}},
  {type:'record:add',tableId,record:{id:'no_recipient',values:{field_1:'无收件人单据',primary_link:['remote'],secondary_link:['remote']}}},
 ]);
 const created=await h.host.request('/api/projects',{cookie:ownerCookie,body:{name:'云关联提醒工程',accessMode:'wps',
  wpsMembers:[{companyId:'company',userId:'reader',role:'reader'}],
  pages:[createPage('关联提醒',{id:pageId,kind:'smartTable',resourceId})],
  resources:[{id:resourceId,type:'smartTable',name:'关联提醒',smartTable}],
 }});
 assert.equal(created.status,201,JSON.stringify(created.data));
 const {project}=created.data, route=`/?project=${project.id}#/page/${pageId}`;
 const join=async(page,actor)=>{
  h.host.setActor(actor);
  await page.navigate(route);
  await page.until('document.querySelector("[name=password]")?.disabled === true');
  await page.signIn();
  await page.evaluate('document.querySelector("[name=projectId]").form.requestSubmit()');
  await page.until('WenShu.state().status === "synced" && document.querySelector("[data-record-row=row]")');
 };
 await join(h,'owner');
 const taskStatus='document.querySelector("[data-record-row=row] [data-automation-status]")';
 const noRecipientStatus='document.querySelector("[data-record-row=no_recipient] [data-automation-status]")';
 assert.equal(await h.evaluate(`${taskStatus}?.dataset.automationStatus`),'inactive');
 assert.equal(await h.evaluate(`${noRecipientStatus}?.dataset.automationStatus`),'inactive');
 await h.approveWpsPopup('[data-action=wps-relation-access]');
 const linkedLabel=value=>`[...document.querySelectorAll('[data-record-wps-source]')].some(cell=>cell.textContent.includes(${JSON.stringify(value)}))`;
 await h.until(`${linkedLabel(labels.primary)} && ${linkedLabel(labels.secondary)}`);
 assert.equal(await h.evaluate(`${taskStatus}?.textContent`),'已启用');
 assert.equal(await h.evaluate(`${noRecipientStatus}?.textContent`),'已启用 · 无通知联系人');
 assert.equal(await h.evaluate(`${noRecipientStatus}.dataset.automationAvailability`),'inactive');
 assert.match(await h.evaluate(`${noRecipientStatus}.getAttribute('aria-description')`),/请填写「经办人」/u);
 assert.equal(await h.evaluate(`getComputedStyle(${noRecipientStatus}.querySelector('svg')).color`),
  await h.evaluate(`getComputedStyle(${taskStatus}.querySelector('svg')).color`));

 const reader=await h.isolatedPage();
 await join(reader,'reader');
 await reader.evaluate('document.querySelector("[data-smart-notifications-open]").click()');
 await reader.until('document.querySelector("[data-smart-notifications-status]")?.textContent === "暂无通知"');
 labels.secondary='合成私有来源丙';
 now+=30_000;
 await h.evaluate("window.dispatchEvent(new Event('focus'))");
 await h.until(linkedLabel(labels.secondary));
 assert.equal(await h.evaluate('WenShu.state().revision'),project.revision);

 const notice='document.querySelector("[data-smart-notification-id]")';
 await reader.until(`${notice}?.querySelector("[data-smart-notification-mark-read]")?.disabled === false`);
 assert.equal(await reader.evaluate('document.querySelector("[data-smart-notifications-count]").textContent'),'1');
 assert.equal(await reader.evaluate('document.activeElement.hasAttribute("data-smart-notifications-close")'),true);
 assert.match(await reader.evaluate(`${notice}.textContent`),/物料来源提醒.*内容有变更.*目标单据/s);
 assert.doesNotMatch(await reader.evaluate(`${notice}.textContent`),/合成私有来源/u);
 await reader.evaluate(`${notice}.querySelector("[data-smart-notification-mark-read]").click()`);
 await reader.until(`${notice}?.hasAttribute("data-unread") === false`);

 const firstNoticeId=await reader.evaluate(`${notice}.dataset.smartNotificationId`);
 const firstRecordButton=`document.querySelector('[data-smart-notification-open-record="${firstNoticeId}"]')`;
 await reader.evaluate(`${firstRecordButton}.focus()`);
 labels.secondary='合成私有来源丁';
 now+=30_000;
 await h.evaluate("window.dispatchEvent(new Event('focus'))");
 await reader.until('document.querySelectorAll("[data-smart-notification-id]").length === 2');
 assert.equal(await reader.evaluate(`document.activeElement === ${firstRecordButton}`),true);
 assert.equal(await reader.evaluate('document.querySelector("[data-smart-notifications-count]").textContent'),'1');

 // The server can notify the reader before the owner's two-file refresh
 // finishes. A focus event during that read deliberately shares its result.
 await h.until(linkedLabel(labels.secondary));
 deny=true;
 await h.evaluate("window.dispatchEvent(new Event('focus'))");
 await h.until(`${taskStatus}?.dataset.automationStatus === 'inactive'`);
 assert.match(await h.evaluate(`${taskStatus}.getAttribute('aria-description')`),/物料名称摘要/u);
 assert.equal(await h.evaluate(`${noRecipientStatus}.dataset.automationStatus`),'inactive');
});

test('a standalone association form can authorize the filler and recover from a denied WPS source', { skip:!executable, timeout:90000 }, async t => {
 const source={driveId:'form_drive',fileId:'form_file'};
 const allowed=applySmartDocumentOperations(createSmartDocument(),[
  {type:'record:add',tableId:'table_1',record:{id:'form_choice',values:{field_1:'已授权的合成候选'}}},
 ]);
 let deny=false;
 const h=await setup(t,{wpsCloudRelationFiles:{},wpsCloudDbsheet:{read({driveId,fileId}){
  assert.deepEqual({driveId,fileId},source);
  if(deny)throw Object.assign(Error('源文件拒绝访问'),{status:403,code:'WPS_CLOUD_SOURCE_FORBIDDEN'});
  return {title:'合成源文件',document:allowed};
 }}});
 const resourceId='form_resource',tableId='table_1',viewId='intake';
 const smartTable=applySmartDocumentOperations(createSmartDocument(),[
  {type:'field:add',tableId,field:{id:'link',title:'选择物料',type:'recordLink',recordLinkSettings:{wpsSource:source,tableId,multiple:false}}},
  {type:'view:add',tableId,view:{id:viewId,title:'合成表单',type:'form'}},
 ]);
 const created=await h.host.request('/api/projects',{body:{name:'合成工程',password:'synthetic-editor',
  resources:[{id:resourceId,name:'合成表',type:'smartTable',smartTable}],
 }});
 assert.equal(created.status,201,JSON.stringify(created.data));
 const {project,token}=created.data;
 const admin=(action,extra={})=>h.host.request(`/api/projects/${project.id}/smart-form-publication`,{
  token,body:{action,resourceId,tableId,viewId,...extra},
 });
 const review=await admin('status');
 const share=await admin('publish',{audience:'anyone',questionIds:['field_1','link'],expectedLinksConfigRevision:review.data.linksConfigRevision});
 assert.equal(share.status,200,JSON.stringify(share.data));
 await h.send('Page.navigate',{url:`${h.host.url}/smart-form.html#${project.id}/${share.data.shareId}`});
 const find=selector=>`document.querySelector(${JSON.stringify(selector)})`;
 const trigger='.sf-record-link-trigger', access='[data-form-link-wps-access]:not([hidden])';
 await h.until(`${find(trigger)} && !${find(trigger)}.disabled`);
 const text='[data-form-questions] input[type=text]';
 await h.evaluate(`${find(text)}.value='准备提交的回答'`);
 await h.evaluate(`${find(trigger)}.click()`);
 await h.until(`${find(access)}?.textContent==='登录 WPS'`);
 h.host.setActor('reader');
 await h.approveWpsPopup(access);
 await h.until(`${find(access)}?.textContent==='授权 WPS 关联来源'`);
 await h.approveWpsPopup(access);
 const row='[data-record-link-option=form_choice]';
 await h.until(find(row));
 assert.equal(await h.evaluate(`${find(text)}.value`),'准备提交的回答');
 await h.evaluate(`${find(row)}.click()`);
 await h.evaluate(`${find('[data-form-link-confirm]')}.click()`);
 deny=true;
 await h.evaluate(`${find('form')}.requestSubmit()`);
 await h.until(`${find('[data-form-status]')}?.textContent.includes('无权读取') && !${find('[data-form-submit]')}.disabled`);
 assert.equal(await h.evaluate(`${find(text)}.value`),'准备提交的回答');
 deny=false;
 await h.evaluate(`${find('form')}.requestSubmit()`);
 await h.until(`${find('[data-form-title]')}?.textContent==='提交成功'`);

 const restrictedFiller=await h.isolatedPage();
 deny=true;
 h.host.setActor('outsider');
 await restrictedFiller.send('Page.navigate',{url:`${h.host.url}/smart-form.html#${project.id}/${share.data.shareId}`});
 await restrictedFiller.until(`${find(trigger)} && !${find(trigger)}.disabled`);
 await restrictedFiller.evaluate(`${find(text)}.value='跳过关联的回答'`);
 await restrictedFiller.evaluate(`${find(trigger)}.click()`);
 await restrictedFiller.approveWpsPopup(access);
 await restrictedFiller.until(`${find(access)}?.textContent==='授权 WPS 关联来源'`);
 await restrictedFiller.approveWpsPopup(access);
 await restrictedFiller.until(`${find('.sf-record-link-status')}?.textContent.includes('无权读取')`);
 assert.equal(await restrictedFiller.evaluate(`Boolean(${find(row)})`),false);
 assert.equal(await restrictedFiller.evaluate(`${find('[data-form-link-confirm]')}.disabled`),true);
 await restrictedFiller.evaluate(`${find('.sf-record-link-dialog footer button')}.click()`);
 assert.equal(await restrictedFiller.evaluate(`${find(text)}.value`),'跳过关联的回答');
 await restrictedFiller.evaluate(`${find('form')}.requestSubmit()`);
 await restrictedFiller.until(`${find('[data-form-title]')}?.textContent==='提交成功'`);

 const saved=await h.host.request(`/api/projects/${project.id}`,{token});
 const records=saved.data.project.resources[0].smartTable.tables[0].records;
 assert.equal(records.length,2);
 assert.deepEqual(records[0].values.link,['form_choice']);
 assert.equal(records[1].values.field_1,'跳过关联的回答');
 assert.equal(records[1].values.link,null);
});

test('WPS enterprise field templates can be published, used by a project peer, and unshared by their author', { skip:!executable, timeout:90000 }, async t => {
 const h = await setup(t), cookie = await h.host.nodeLogin('owner');
 const resourceId = 'template_source', pageId = 'template_page';
 const smartTable = applySmartDocumentOperations(createSmartDocument(), [
  { type:'field:add', tableId:'table_1', field:{ id:'price', title:'预算', type:'currency', currencyFormat:{ code:'CNY', decimalPlaces:3 }, defaultValue:125 } },
 ]);
 const created = await h.host.request('/api/projects', { cookie, body:{
  name:'企业字段模板', accessMode:'wps', wpsMembers:[{ companyId:'company', userId:'editor', role:'editor' }],
  pages:[createPage('模板数据表', { id:pageId, kind:'smartTable', resourceId })],
  resources:[{ id:resourceId, type:'smartTable', name:'模板数据表', smartTable }],
 } });
 assert.equal(created.status, 201, JSON.stringify(created.data));
 const { project, token } = created.data;
 const route = `/?project=${project.id}#/page/${pageId}`;
 const templatesRoute = `/api/projects/${project.id}/smart-field-templates/enterprise`;
 const find = selector => `document.querySelector(${JSON.stringify(selector)})`;
 const click = async (page, selector) => {
  await page.until(`${find(selector)} && !${find(selector)}.disabled`);
  await page.evaluate(`${find(selector)}.click()`);
 };
 async function enter(page, actor) {
  h.host.setActor(actor);
  await page.navigate(route);
  await page.until('document.querySelector("[name=password]")?.disabled===true');
  await page.signIn();
  await page.evaluate('document.querySelector("[name=projectId]").form.requestSubmit()');
  await page.until(`WenShu.state().status==='synced' && WenShu.state().writable && ${find('[data-smart-grid]')}`);
 }
 async function openTemplates(page, category) {
  await click(page, '[data-action=field-add]');
  await click(page, '[data-field-center-toggle]');
  await click(page, `[data-field-center-category="${category}"]`);
 }
 await enter(h, 'owner');
 await click(h, '[data-action=field-edit][data-field-id=price]');
 await click(h, '[data-field-template-save]');
 await h.until(`!${find('[data-panel-form]')}`);
 await openTemplates(h, '我的模板');
 await click(h, '[data-field-template-menu]');
 await click(h, '[data-field-template-share]');
 await h.until(`${find('[data-field-template-unshare]')} && ${find('[data-field-template-card] strong')}?.textContent==='预算'`);
 const catalogue = await h.host.request(templatesRoute, { token });
 assert.equal(catalogue.status, 200);
 assert.deepEqual(catalogue.data.templates.map(({ field, owned }) => [field.title, field.currencyFormat.decimalPlaces, owned]), [['预算', 3, true]]);

 const peer = await h.isolatedPage();
 await enter(peer, 'editor');
 await openTemplates(peer, '企业共享模板');
 await peer.until(`${find('[data-field-template-card] strong')}?.textContent==='预算'`);
 assert.equal(await peer.evaluate(`Boolean(${find('[data-field-template-unshare]')})`), false);
 await click(peer, '[data-field-template-use]');
 const form = find('[data-panel-form]');
 assert.deepEqual(await peer.evaluate(`[${form}.elements.title.value, ${form}.elements.type.value, ${form}.elements.defaultValue.value, ${form}.elements.currencyDecimalPlaces.value]`), ['预算', 'currency', '125', '3']);
 await click(peer, '[data-action=panel-cancel]');

 await click(h, '[data-field-template-menu]');
 await click(h, '[data-field-template-unshare]');
 await h.until(`${find('[data-field-center-status]')}?.textContent==='暂无企业共享模板'`);
 assert.deepEqual((await h.host.request(templatesRoute, { token })).data.templates, []);
 await openTemplates(peer, '企业共享模板');
 await peer.until(`${find('[data-field-center-status]')}?.textContent==='暂无企业共享模板'`);
});

test('project links require WPS login, reader role is authoritative, and member revocation closes the live project',{skip:!executable,timeout:90000},async t=>{
 const h=await setup(t),cookie=await h.host.nodeLogin('owner'),tableId='table_1';
 const smartTable=applySmartDocumentOperations(createSmartDocument(),[
  {type:'record:add',tableId,record:{id:'row',values:{field_1:'V118_PRIVATE_RECORD'}}},
 ]);
 smartTable.tables[0].printTemplates=[{id:'receipt',title:'读者单据',orientation:'portrait',
  margins:{top:15,right:15,bottom:15,left:15},fields:[{fieldId:'field_1',label:'记录'}]}];
 smartTable.tables[0].fields.push({id:'print',title:'打印',type:'button',buttonSettings:{
  label:'打印此行',color:'blue',successMessage:'',action:{type:'printRecord',templateId:'receipt'},
 }});
 const created=await h.host.request('/api/projects',{cookie,body:{name:'账号权限验证',accessMode:'wps',
  wpsMembers:[{companyId:'company',userId:'reader',role:'reader'}],
  resources:[{id:'receipt_table',type:'smartTable',name:'读者单据',smartTable}],
  pages:[createPage('仅成员可见页面',{id:'private_page',blocks:[createBlock('smartTable',{
   id:'private_block',resourceId:'receipt_table',
  })]})],
 }});
 assert.equal(created.status,201,JSON.stringify(created.data));
 const owner={cookie,...created.data},id=owner.project.id;
 h.host.setActor('reader');
 await h.navigate(`/?project=${id}#/page/private_page`);await h.until('document.querySelector("[name=projectId]")');
 assert.doesNotMatch(await h.evaluate('document.body.textContent'),/V118_PRIVATE_RECORD/);
 await h.until('document.querySelector("[name=password]")?.disabled===true');await h.signIn();
 await h.evaluate('document.querySelector("[name=projectId]")?.form.requestSubmit()');
 await h.until(`WenShu.state().projectId===${JSON.stringify(id)}&&WenShu.state().status==='synced'&&!document.querySelector('dialog[open]')`);
 assert.equal(await h.evaluate('WenShu.state().role'),'reader');assert.equal(await h.evaluate('WenShu.state().writable'),false);assert.match(await h.evaluate('document.body.textContent'),/V118_PRIVATE_RECORD/);await h.shot('wps-reader-project');
 const forged=await h.evaluate(`fetch('/api/projects/${id}/join',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({role:'editor',nickname:'伪造身份'})}).then(r=>r.json())`);assert.equal(forged.role,'reader');assert.equal(forged.nickname,'WPS测试reader');
 await h.evaluate('document.querySelector("[data-action=run-smart-print]").click()');
 await h.until('document.querySelector("[data-reader-print-dialog][open] [data-print-execute]:enabled")');
 assert.match(await h.evaluate('document.querySelector("[data-reader-print-dialog] iframe").contentDocument.body.textContent'),/V118_PRIVATE_RECORD/);
 const changed=await h.host.updateGrants(id,[]);assert.equal(changed.status,200,JSON.stringify(changed.data));
 await h.until('WenShu.state().status==="expired"');
 assert.equal(await h.evaluate('!!document.querySelector("[data-reader-print-dialog][open]")'),false);
 const denied=await h.evaluate(`fetch('/api/projects/${id}/join',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}).then(r=>r.status)`);assert.equal(denied,403);
});
test('WPS project buttons use the actual editor as their contact source and preserve the saved table on failure', {skip:!executable,timeout:90000}, async t=>{
 const h=await setup(t), cookie=await h.host.nodeLogin('owner');
 const resourceId='button_actor_table', pageId='button_actor_page';
 const smartTable=applySmartDocumentOperations(createSmartDocument(),[
  {type:'field:add',tableId:'table_1',field:{id:'owner',title:'经办人',type:'contact',multipleContacts:false}},
  {type:'field:add',tableId:'table_1',field:{id:'reviewers',title:'审核人',type:'contact',multipleContacts:true}},
  {type:'field:add',tableId:'table_1',field:{id:'ticket',title:'核准号',type:'number',unique:true}},
  {type:'field:add',tableId:'table_1',field:{id:'approve',title:'核准',type:'button'}},
  {type:'record:add',tableId:'table_1',record:{id:'first',values:{field_1:'首条待核准',owner:[{id:'old'}],reviewers:[{id:'old'},{id:'peer'}]}}},
  {type:'record:add',tableId:'table_1',record:{id:'second',values:{field_1:'第二条待核准'}}},
 ]);
 const created=await h.host.request('/api/projects',{cookie,body:{
  name:'按钮触发人验证',accessMode:'wps',wpsMembers:[{companyId:'company',userId:'editor',role:'editor'},{companyId:'company',userId:'reader',role:'reader'}],
  pages:[createPage('核准记录',{id:pageId,kind:'smartTable',resourceId})],
  resources:[{id:resourceId,type:'smartTable',name:'核准记录',smartTable}],
 }});
 assert.equal(created.status,201,JSON.stringify(created.data));
 const id=created.data.project.id, link=`/?project=${id}#/page/${pageId}`;
 const find=selector=>`document.querySelector(${JSON.stringify(selector)})`;
 const click=(page,selector)=>page.evaluate(`${find(selector)}.click()`);
 const set=(selector,value)=>h.evaluate(`(()=>{const input=${find(selector)};input.value=${JSON.stringify(value)};input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
 const table=async()=>JSON.parse(await readFile(projectRecordPath(h.host.dataDir,id),'utf8')).project.resources[0].smartTable.tables[0];
 const button=record=>`[data-record-row=${record}] [data-smart-button]`;
 const target=row=>`[data-button-update]:nth-child(${row}) `;
 const actor=userId=>({id:smartAutomationContactId({appId:'browser_fixture_app',companyId:'company',userId}),name:`WPS测试${userId}`});
 const status=find('[data-smart-status]');
 const join=async(page,userId,role)=>{
  h.host.setActor(userId);
  await page.navigate(link);
  await page.until(`${find('[name=password]')}?.disabled===true`);
  await page.signIn();
  await page.evaluate(`${find('[name=projectId]')}.form.requestSubmit()`);
  await page.until(`WenShu.state().projectId===${JSON.stringify(id)}&&WenShu.state().status==='synced'&&${find('[data-record-row=first]')}`);
  assert.equal(await page.evaluate('WenShu.state().role'),role);
 };

 await join(h,'owner','editor');
 await click(h,'[data-action=field-edit][data-field-id=approve]');
 await h.evaluate(`(${chooseButtonAction})('updateRecord')`);
 for (const [index,fieldId] of ['owner','reviewers'].entries()) {
  const row=target(index+1);
  await h.until(`${find(row+'[name=buttonFieldId] option[value='+fieldId+']')}`);
  await set(row+'[name=buttonFieldId]',fieldId);
  await click(h,row+'[data-button-assignment-source]');
  await click(h,'[data-button-source-actor]');
  assert.equal(await h.evaluate(`${find(row+'[data-button-assignment-label]')}.textContent`),'触发人');
  await click(h,'[data-button-add-update]');
 }
 await set(target(3)+'[name=buttonFieldId]','ticket');
 await set(target(3)+'[name=buttonTargetValue]','42');
 await click(h,'[data-button-flow-enable]');
 await h.evaluate(`${find('[data-panel-form]')}.requestSubmit()`);
 await click(h,'.sd-top-actions [data-action=save]');
 await h.until(`WenShu.state().revision===1&& !${find(button('first'))}?.disabled`);
 const action=(await table()).fields.find(field=>field.id==='approve').buttonSettings.action;
 assert.deepEqual(action.updates,[{fieldId:'owner',triggerActor:true},{fieldId:'reviewers',triggerActor:true},{fieldId:'ticket',value:42}]);
 await click(h,'[data-action=field-edit][data-field-id=approve]');
 await click(h,'[data-button-flow-open]');
 assert.equal(await h.evaluate(`${find(target(2)+'[data-button-assignment-label]')}.textContent`),'触发人');
 await click(h,'[data-button-flow-cancel]');
 await click(h,'[data-panel-form] [data-action=panel-cancel]');
 await click(h,button('first'));
 await h.until(`WenShu.state().revision===2 && ${status}?.textContent.includes('已保存')`);
 assert.deepEqual((await table()).records[0].values.owner,[actor('owner')]);

 const peer=await h.isolatedPage();
 await join(peer,'editor','editor');
 await click(peer,button('first'));
 await peer.until(`WenShu.state().revision===3 && ${status}?.textContent.includes('已保存')`);
 const saved=await table();
 assert.deepEqual(saved.records[0].values.owner,[actor('editor')]);
 assert.deepEqual(saved.records[0].values.reviewers,[actor('editor')]);
 await click(peer,button('second'));
 await peer.until(`${status}?.textContent.includes('不能重复')`);
 assert.deepEqual(await table(),saved);
 assert.equal(await peer.evaluate('WenShu.state().revision'),3);

 const viewer=await h.isolatedPage();
 await join(viewer,'reader','reader');
 assert.equal(await viewer.evaluate(`${find(button('first'))}.disabled`),true);
 await click(viewer,button('first'));
 assert.deepEqual(await table(),saved);

 await h.until('WenShu.state().revision===3');
 await click(h,'[data-action=field-edit][data-field-id=approve]');
 await h.until(`${find('[data-button-flow-open]')}`);
 await click(h,'[data-button-flow-open]');
 await click(h,target(2)+'[data-button-assignment-source]');
 assert.equal(await h.evaluate(`Boolean(${find('[data-button-source-step="1"]')})`),true,'multi-contact target exposes the click-time contact list alongside the actor');
 await click(h,'[data-button-source-step="1"]');
 await click(h,'[data-button-source-field=reviewers]');
 const tokens=target(2)+'[data-button-assignment-label]';
 assert.deepEqual(await h.evaluate(`Array.from(document.querySelectorAll(${JSON.stringify(tokens)}),label=>label.textContent)`),['触发人','第1步 | 审核人']);
 await click(h,'[data-button-flow-enable]');
 await h.evaluate(`${find('[data-panel-form]')}.requestSubmit()`);
 await click(h,'.sd-top-actions [data-action=save]');
 await h.until('WenShu.state().revision===4');
 const composed=(await table()).fields.find(field=>field.id==='approve').buttonSettings.action;
 assert.deepEqual(composed.updates[1],{fieldId:'reviewers',contactSources:[{triggerActor:true},{sourceFieldId:'reviewers'}]});
 await click(h,button('first'));
 await h.until(`WenShu.state().revision===5 && ${status}?.textContent.includes('已保存')`);
 const combined=await table();
 assert.deepEqual(combined.records[0].values.reviewers,[actor('owner'),actor('editor')]);
 await click(h,button('first'));
 await h.until(`${status}?.textContent.includes('当前值已符合')`);
 assert.equal(await h.evaluate('WenShu.state().revision'),5);
 assert.deepEqual(await table(),combined);

 const demoted=await h.host.updateGrants(id,[{companyId:'company',userId:'editor',role:'reader'}]);
 assert.equal(demoted.status,200,JSON.stringify(demoted.data));
 await peer.until(`WenShu.state().status==='expired' && !WenShu.state().writable`);
 assert.equal(await peer.evaluate(`!${find(button('first'))} || ${find(button('first'))}.disabled`),true);
 assert.deepEqual(await table(),combined);
});

for(const via of ['workspace','link'])test('a denied WPS login retries with new department access via '+via,{skip:!executable,timeout:60000},async t=>{
 // One account is already in the department, the other appears on retry.
 let joined=via==='link',checks=0;
 const h=await setup(t,{wpsEnterpriseContacts:true,wpsDepartmentDirectory:{
  async listAccessDirectory({kind}){
   return {items:kind==='departments'?[{id:'old',name:'其他部门'},{id:'dev',name:'研发部'}]:[]};
  },
  async departmentMemberships({identity}){
   assert.equal(identity.userId,'outsider');checks++;
   return new Set(joined?['dev']:[]);
  },
 }});
 const owner=await seed(h),id=owner.project.id;
 const grant=async groupId=>{
  assert.equal((await h.host.browseDirectory(id,'departments')).status,200);
  const saved=await h.host.updateGrants(id,[],[{companyId:'company',kind:'department',groupId,role:'reader'}]);
  assert.equal(saved.status,200);
 };
 await grant('old');
 h.host.setActor('outsider');
 if(via==='workspace'){
  await h.navigate('/');
  await h.until('!WenShu.state().projectOperationBusy');
  await h.evaluate("WenShu.call('ui.dialog.open',{name:'workspace'})");
  await h.until('document.querySelector("[data-manager-join]")');
  await h.evaluate('document.querySelector("[data-manager-join]").click()');
  await h.evaluate(`(()=>{const field=document.querySelector('[data-project-form] [name=projectId]');field.value=${JSON.stringify(id)};field.dispatchEvent(new Event('change'));})()`);
 }else await h.navigate(`/?project=${id}#/page/private_page`);
 await h.until('document.querySelector("[name=password]")?.disabled && document.querySelector("[data-wps-status]")?.textContent.includes("尚未登录")');
 await h.signIn();
 await h.until('document.querySelector("[data-project-error],#join-error")?.textContent.includes("未获")');
 assert.doesNotMatch(await h.evaluate('document.body.textContent'),/V118_PRIVATE_RECORD/);
 assert.equal(await h.evaluate('document.querySelector("[data-wps-recheck]").hidden'),true);
 assert.equal(await h.evaluate('document.querySelector("[data-join-label]").textContent'),'检查权限并加入');
 assert.ok(checks>0);
 const before=checks;
 joined=true;
 await grant('dev');
 // A second OAuth login would now produce a different account.
 h.host.setActor('owner');
 await h.evaluate('document.querySelector("[data-join-label]").closest("button").click()');
 await h.until(`WenShu.state().projectId===${JSON.stringify(id)} && WenShu.state().status==='synced' && !document.querySelector('dialog[open]')`);
 assert.equal(await h.evaluate('WenShu.state().role'),'reader');
 assert.equal(await h.evaluate("fetch('/api/auth/wps/status').then(r=>r.json()).then(s=>s.identity.userId)"),'outsider');
 assert.equal(checks,before+1);
});

test('authenticated outsiders see an explicit refusal and cannot reveal project content through the graph entry',{skip:!executable,timeout:90000},async t=>{
 const h=await setup(t),owner=await seed(h),id=owner.project.id;h.host.setActor('outsider');
 await h.navigate(`/?project=${id}#/page/private_page`);await h.until('document.querySelector("[name=projectId]")');await h.signIn();
 await h.evaluate('document.querySelector("[name=projectId]")?.form.requestSubmit()');
 await h.until(`/未获|未授权|没有.*权限|无权/.test(document.querySelector('dialog[open]')?.textContent||'')`);
 assert.doesNotMatch(await h.evaluate('document.body.textContent'),/V118_PRIVATE_RECORD/);assert.notEqual(await h.evaluate('WenShu.state().projectId'),id);await h.shot('wps-member-denied');
 await h.navigate(`/graph.html?project=${id}`);await h.until('document.querySelector("[name=projectId]")');
 assert.doesNotMatch(await h.evaluate('document.body.textContent'),/V118_PRIVATE_RECORD/);assert.equal(await h.evaluate('document.querySelector("[name=password]").disabled'),true);
});

test('manual contact picks schedule one cancellable reminder batch across the real shared save path',{skip:!executable,timeout:90000},async t=>{
 let now=Date.now();
 const h=await setup(t,{automationNow:()=>now,automationTickMs:0});
 const ownerCookie=await h.host.nodeLogin('owner');
 const resourceId='contact_reminders', pageId='contact_reminders_page';
 const smartTable=applySmartDocumentOperations(createSmartDocument(),[
  {type:'field:add',tableId:'table_1',field:{id:'assignee',title:'负责人',type:'contact',noticeNewContact:true,multipleContacts:true}},
  {type:'record:add',tableId:'table_1',record:{id:'canceled',values:{field_1:'保持分配'}}},
  {type:'record:add',tableId:'table_1',record:{id:'delivered',values:{field_1:'发送提醒'}}},
 ]);
 const created=await h.host.request('/api/projects',{cookie:ownerCookie,body:{name:'联系提醒',accessMode:'wps',
  wpsMembers:[{companyId:'company',userId:'reader',role:'reader'},{companyId:'company',userId:'editor',role:'editor'}],
  pages:[createPage('联系提醒',{id:pageId,kind:'smartTable',resourceId})],
  resources:[{id:resourceId,type:'smartTable',name:'联系提醒',smartTable}],
 }});
 assert.equal(created.status,201,JSON.stringify(created.data));
 const {id,revision}=created.data.project;
 const base=`/api/projects/${id}`, route=`/?project=${id}#/page/${pageId}`;
 const find=selector=>`document.querySelector(${JSON.stringify(selector)})`;
 const click=async(page,selector)=>{await page.until(`${find(selector)} && !${find(selector)}.disabled`);await page.evaluate(`${find(selector)}.click()`);};
 const join=async(page,actor)=>{
  h.host.setActor(actor);
  await page.navigate(route);
  await page.until('document.querySelector("[name=password]")?.disabled===true');
  await page.signIn();
  await page.evaluate('document.querySelector("[name=projectId]").form.requestSubmit()');
  await page.until(`window.WenShu?.state().status==='synced' && ${find('[data-record-row=canceled]')}`);
 };
 await join(h,'owner');
 const recipients=['reader','editor'].map(userId=>smartAutomationContactId({appId:'browser_fixture_app',companyId:'company',userId}));
 const choose=async record=>{
  await click(h,`[data-record-row=${record}] [data-contact-open]`);
  assert.equal(await h.evaluate(`${find('[data-contact-reminder-toggle]')}?.checked`),true);
  await click(h,'[data-contact-directory-open]');
  for(const id of recipients) await click(h,`[data-contact-person="${id}"]`);
  await click(h,'[data-contact-directory-confirm]');
  await h.evaluate(`document.querySelector('[data-contact-search]').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))`);
  await h.until(find('[data-contact-reminder-undo]'));
 };
 const save=async expectedRevision=>{
  now=Date.now();
  await click(h,'.sd-top-actions [data-action=save]');
  await h.until(`WenShu.state().revision===${expectedRevision} && WenShu.state().status==='synced'`);
  await h.until(find('[data-contact-reminder-cancel]'));
 };
 await click(h,'[data-record-row=canceled] [data-contact-open]');
 await click(h,'[data-contact-directory-open]');
 await click(h,`[data-contact-person="${recipients[0]}"]`);
 await click(h,'[data-contact-directory-cancel]');
 await h.evaluate(`document.querySelector('[data-contact-search]').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))`);
 assert.equal(await h.evaluate(`!${find('[data-contact-reminder-undo]')} && !${find('[data-record-row=canceled] [data-cell-field=assignee]')}.value`),true);
 await choose('canceled');
 await save(revision+1);
 await click(h,'[data-contact-reminder-cancel]');
 await h.until(`!${find('[data-contact-reminder-cancel]')}`);
 const readerCookie=await h.host.nodeLogin('reader');
 const readerAccess=await h.host.request(`${base}/join`,{cookie:readerCookie,body:{}});
 const inbox=()=>h.host.request(`${base}/smart-notifications`,{token:readerAccess.data.token});
 now+=6000;
 await h.host.tickSmartNotifications();
 assert.deepEqual((await inbox()).data,{notices:[],unread:0});
 await choose('delivered');
 await save(revision+2);
 assert.deepEqual((await inbox()).data,{notices:[],unread:0});
 now+=6000;
 await h.host.tickSmartNotifications();
 const delivered=(await inbox()).data.notices;
 assert.deepEqual(delivered.map(notice=>[notice.recordId,notice.trigger]),[['delivered','contactAdded']]);
 const stored=(await h.host.request(base,{token:created.data.token})).data.project;
 const rows=stored.resources.find(item=>item.id===resourceId).smartTable.tables[0].records;
 assert.deepEqual(rows.map(row=>row.values.assignee.map(person=>person.id)),[recipients,recipients]);
 assert.doesNotMatch(JSON.stringify(stored),/pendingContacts|cancelUntil|batchId/u);
});

test('a WPS owner can notify a project reader by saving a checked smart-table record',{skip:!executable,timeout:90000},async t=>{
 const enterpriseContactId = userId => smartAutomationContactId({ appId:'browser_fixture_app', companyId:'company', userId });
 const enterpriseRequests = [];
 let unavailableOnFirstPage = true, expiredContinuation = true;
 const h=await setup(t,{wpsEnterpriseContacts:true,wpsDepartmentDirectory:{async listContacts({identity,cursor}){
  enterpriseRequests.push({identity,cursor});
  if (!cursor && unavailableOnFirstPage) { unavailableOnFirstPage = false; throw Error('模拟目录服务暂时不可用'); }
  if (cursor && expiredContinuation) { expiredContinuation = false; throw Object.assign(Error('模拟分页过期'), { code:'WPS_DIRECTORY_CURSOR_INVALID' }); }
  return cursor ? {contacts:[{id:enterpriseContactId('outsider'),name:'项目外同事'}]}
    : {contacts:[{id:enterpriseContactId('owner'),name:'企业协作人'}],nextCursor:'fixture-provider-cursor=='};
 }}}), ownerCookie=await h.host.nodeLogin('owner');
 const resourceId='review_resource', pageId='review_page';
 const smartTable={version:1,activeTableId:'tasks',tables:[{
  id:'tasks',title:'待审核任务',
  fields:[
   {id:'title',title:'事项',type:'text'},
   {id:'review',title:'提交审核',type:'checkbox'},
   {id:'reviewer',title:'审核人',type:'contact',multipleContacts:false},
   {id:'consultant',title:'咨询人',type:'contact',multipleContacts:false},
   {id:'notice',title:'审核提醒',type:'automation',automationSettings:{trigger:'checked',triggerFieldId:'review',contactFieldId:'reviewer'}},
  ],
  records:[{id:'task',values:{title:'核对测试合同',review:false}}],
  views:[{id:'grid',title:'审核清单',type:'grid'}],
 }]};
 const created=await h.host.request('/api/projects',{cookie:ownerCookie,body:{
  name:'智能表格提醒验证',accessMode:'wps',wpsMembers:[{companyId:'company',userId:'reader',role:'reader'}],
  pages:[createPage('待审核任务',{id:pageId,kind:'smartTable',resourceId})],
  resources:[{id:resourceId,type:'smartTable',name:'待审核任务',smartTable}],
 }});
 assert.equal(created.status,201,JSON.stringify(created.data));
 const id=created.data.project.id, link=`/?project=${id}#/page/${pageId}`;
 const durable=async()=>JSON.parse(await readFile(projectRecordPath(h.host.dataDir,id),'utf8'));
 const table=record=>record.project.resources.find(resource=>resource.id===resourceId).smartTable.tables[0];
 const ownerInbox=async()=>{
  const result=await h.host.request(`/api/projects/${id}/smart-notifications`,{token:created.data.token});
  assert.equal(result.status,200,JSON.stringify(result.data));
  return result.data;
 };
 const join=async(page,actor,role)=>{
  h.host.setActor(actor);
  await page.navigate(link);
  await page.until('document.querySelector("[name=projectId]") && document.querySelector("[name=password]")?.disabled');
  await page.signIn();
  await page.evaluate('document.querySelector("[name=projectId]").form.requestSubmit()');
  await page.until(`WenShu.state().projectId===${JSON.stringify(id)} && WenShu.state().status==='synced' && !document.querySelector('dialog[open]') && document.querySelector('.sd-editor [data-smart-grid]')`);
  assert.equal(await page.evaluate('WenShu.state().role'),role);
  assert.equal(await page.evaluate('WenShu.state().writable'),role==='editor');
 };
 const save=async()=>{
  const revision=await h.evaluate('WenShu.state().revision');
  await h.evaluate('document.querySelector(".sd-top-actions [data-action=save]").click()');
  await h.until(`WenShu.state().revision===${revision+1} && document.querySelector("[data-smart-status]")?.textContent.includes("已保存")`);
 };

 const priorReader=await h.host.nodeLogin('reader');
 assert.equal((await h.host.request(`/api/projects/${id}/join`,{cookie:priorReader,body:{}})).status,200);
 assert.equal((await h.host.request('/api/auth/wps/logout',{cookie:priorReader,body:{}})).status,200);
 await join(h,'owner','editor');
 const senderToast='已向 1 位项目成员发送络简通知';
 const senderToastPresent=`Array.from(document.querySelectorAll('#toast-region .toast')).some(node=>node.textContent.includes(${JSON.stringify(senderToast)}))`;
 const recipientId='wps:'+createHash('sha256').update(JSON.stringify(['browser_fixture_app','company','reader'])).digest('hex');
 const contactPicker='[data-record-row=task] td:has([data-cell-field=reviewer]) [data-contact-open]';
 const member=`[data-contact-person="${recipientId}"]`;
 await h.evaluate(`document.querySelector(${JSON.stringify(contactPicker)}).click()`);
 await h.until(`document.querySelector(${JSON.stringify('.sd-contact-picker '+member)})?.textContent.includes('WPS测试reader')`);
 await h.evaluate('document.querySelector("[data-contact-directory-open]").click()');
 await h.until(`document.querySelector(${JSON.stringify(member)})`);
 await h.evaluate(`document.querySelector(${JSON.stringify(member)}).click()`);
 assert.equal(await h.evaluate(`document.querySelector('[data-contact-directory-dialog][open]') && !document.querySelector('[data-cell-field=reviewer]').value`),true);
 await h.evaluate('document.querySelector("[data-contact-directory-confirm]").click()');
 const consultantPicker='[data-record-row=task] td:has([data-cell-field=consultant]) [data-contact-open]';
 await h.evaluate(`document.querySelector(${JSON.stringify(consultantPicker)}).click()`);
 await h.evaluate('document.querySelector("[data-contact-directory-open]").click()');
 await h.evaluate('document.querySelector("[data-contact-enterprise-open]").click()');
 const enterpriseMore = 'document.querySelector("[data-contact-enterprise-more]")';
 const enterpriseOwner = `document.querySelector('[data-contact-directory-dialog] [data-contact-person="${enterpriseContactId('owner')}"]')`;
 await h.until('document.querySelector("[data-contact-directory-dialog] [data-contact-status]").textContent.includes("无法读取企业成员")');
 assert.equal(await h.evaluate(`${enterpriseMore}.hidden`), false);
 await h.evaluate(`${enterpriseMore}.click()`);
 await h.until(enterpriseOwner);
 await h.evaluate(`${enterpriseOwner}.click()`);
 await h.evaluate('document.querySelector("[data-contact-enterprise-more]").click()');
 await h.until(`!${enterpriseMore}.hidden && ${enterpriseMore}.textContent==='重试'`);
 await h.evaluate(`${enterpriseMore}.click()`);
 await h.until(`${enterpriseOwner}?.getAttribute('aria-pressed')==='true'`);
 await h.evaluate(`${enterpriseMore}.click()`);
 const outsideContact=`[data-contact-person="${enterpriseContactId('outsider')}"]`;
 await h.until(`document.querySelector(${JSON.stringify(outsideContact)})`);
 await h.evaluate(`document.querySelector(${JSON.stringify(outsideContact)}).click()`);
 await h.evaluate('document.querySelector("[data-contact-directory-confirm]").click()');
 assert.deepEqual(enterpriseRequests.map(({identity,cursor})=>[identity.userId,cursor]),[
  ['owner',undefined],['owner',undefined],['owner','fixture-provider-cursor=='],['owner',undefined],['owner','fixture-provider-cursor=='],
 ]);
 await h.evaluate('document.querySelector("th[data-field-id=notice] [data-action=field-edit]").click()');
 await h.until('document.querySelector("[name=automationEnabled]")?.disabled === false');
 await h.evaluate(`(()=>{
  const optIn=document.querySelector('[name=automationEnabled]');
  optIn.click();
  optIn.form.requestSubmit();
 })()`);
 await h.until('!document.querySelector("[data-panel-form]")');
 await save();
 const prepared=await durable();
 assert.equal(table(prepared).fields.find(field=>field.id==='notice').automationSettings.enabled,true);
 assert.deepEqual(table(prepared).records[0].values.reviewer.map(contact=>contact.id),[recipientId]);
 assert.deepEqual(table(prepared).records[0].values.consultant,[{id:enterpriseContactId('outsider'),name:'项目外同事'}]);
 const outsideCookie=await h.host.nodeLogin('outsider');
 assert.equal((await h.host.request(`/api/projects/${id}/join`,{cookie:outsideCookie,body:{}})).status,403);
 assert.equal(prepared.smartNotifications?.notices.length??0,0);

 await h.evaluate('document.querySelector("[data-cell-record=task][data-cell-field=review]").click()');
 await h.until('document.querySelector("[data-automation-draft-reminder]")?.textContent.includes("保存后提醒")');
 assert.match(await h.evaluate('document.querySelector("[data-automation-draft-reminder]").textContent'),/WPS测试reader/u);
 assert.equal(table(await durable()).records[0].values.review,false);
 assert.equal((await durable()).smartNotifications?.notices.length??0,0);
 assert.equal(await h.evaluate(senderToastPresent),false);
 await save();
 await h.until(senderToastPresent);
 assert.ok(await h.evaluate('!document.querySelector("[data-automation-draft-reminder]")?.textContent'));
 const committed=await durable();
 assert.equal(table(committed).records[0].values.review,true);
 assert.equal(committed.smartNotifications.notices.length,1);
 const notification=committed.smartNotifications.notices[0];
 assert.equal(notification.recipientId,recipientId);
 assert.equal(notification.trigger,'checked');
 assert.equal(notification.readAtMs,undefined);
 assert.deepEqual(await ownerInbox(),{notices:[],unread:0});

 const reader=await h.isolatedPage();
 await join(reader,'reader','reader');
 assert.equal(await reader.evaluate(senderToastPresent),false);
 await reader.until('document.querySelector("[data-smart-notifications-count]")?.textContent === "1"');
 await reader.evaluate('document.querySelector("[data-smart-notifications-open]").click()');
 const notice=`[data-smart-notification-id="${notification.id}"]`;
 await reader.until(`document.querySelector(${JSON.stringify(notice)})?.querySelector("[data-smart-notification-mark-read]")?.disabled === false`);
 assert.match(await reader.evaluate(`document.querySelector(${JSON.stringify(notice)}).textContent`),/审核提醒.*状态已打勾.*核对测试合同/s);
 await reader.shot('wps-reader-smart-notification');
 await reader.evaluate('document.querySelector("[data-smart-notification-mark-read]").click()');
 await reader.until(`document.querySelector(${JSON.stringify(notice)})?.hasAttribute("data-unread") === false && document.querySelector("[data-smart-notifications-count]").hidden`);
 const read=await durable();
 assert.ok(Number.isSafeInteger(read.smartNotifications.notices[0].readAtMs));
 assert.equal(read.project.revision,committed.project.revision);
});

test('a WPS project browses a related organization and exports only the selected stable contact identity', {skip:!executable,timeout:90000}, async t => {
 const appId='browser_fixture_app', companyId='company', partnerId='9007199254740993';
 const departmentId='partner_private_dept', userId='partner_private_member', email='partner-private@example.invalid';
 const name='关联组织测试成员', resourceId='partner_table', pageId='partner_page';
 const root=`/v7/partners/${partnerId}/depts`, requested=[];
 const directory=createWpsDepartmentDirectory({appId,companyId,rootDepartmentId:'fixture_root',appSecret:'synthetic-secret',
  async fetchImpl(requestUrl) {
   const {pathname}=new URL(requestUrl);
   if(pathname==='/oauth2/token') return Response.json({access_token:'synthetic-partner-token',expires_in:3600,token_type:'bearer'});
   requested.push(pathname);
   const responses={
    '/v7/partners': {partners:[{id:partnerId,company_status:'active',company_name:'关联组织测试方'}]},
    [`${root}/0/members`]: {users:[]},
    [`${root}/0/children`]: {depts:[{dept_id:departmentId,dept_name:'协作测试部'}]},
    [`${root}/${departmentId}/members`]: {users:[{user_id:userId,user_name:name,email}]},
   };
   assert.ok(responses[pathname],`unexpected WPS request ${pathname}`);
   return Response.json({code:0,data:responses[pathname]});
  },
 });
 const h=await setup(t,{wpsPartnerContacts:true,wpsDepartmentDirectory:directory});
 const cookie=await h.host.nodeLogin('owner');
 const document=applySmartDocumentOperations(createSmartDocument(),[
  {type:'field:add',tableId:'table_1',field:{id:'owner',title:'负责人',type:'contact',multipleContacts:false}},
  {type:'record:add',tableId:'table_1',record:{id:'partner_row',values:{field_1:'协作测试记录'}}},
 ]);
 const created=await h.host.request('/api/projects',{cookie,body:{name:'关联组织选择测试',accessMode:'wps',
  pages:[createPage('协作成员',{id:pageId,kind:'smartTable',resourceId})],
  resources:[{id:resourceId,type:'smartTable',name:'协作成员',smartTable:document}],
 }});
 assert.equal(created.status,201,JSON.stringify(created.data));
 const {project,token}=created.data;
 const find=selector=>`document.querySelector(${JSON.stringify(selector)})`;
 const click=async selector=>{await h.until(find(selector));await h.evaluate(`${find(selector)}.click()`);};
 const cell='[data-record-row=partner_row]', opener=`${cell} [data-contact-open]`;
 const entry='[data-contact-partner-entry]', contact='[data-contact-person^="wps-partner:"]';

 await h.navigate(`/?project=${project.id}#/page/${pageId}`);
 await h.until('document.querySelector("[name=password]")?.disabled===true');
 await h.signIn();
 await h.evaluate('document.querySelector("[name=projectId]").form.requestSubmit()');
 await h.until(`WenShu.state().status==='synced' && WenShu.state().writable && ${find(opener)}`);
 await click(opener);
 await click('[data-contact-directory-open]');
 await click('[data-contact-partner-open]');
 await h.until(`${find(entry)}?.textContent==='关联组织测试方'`);
 const organizationHandle=await h.evaluate(`${find(entry)}.dataset.contactPartnerEntry`);
 assert.match(organizationHandle,/^p_[a-f0-9]{32}$/u);
 await click(entry);
 await h.until(`${find('[data-contact-people]')}?.textContent==='暂无成员'`);
 await click('[data-contact-partner-kind=departments]');
 await h.until(`${find(entry)}?.textContent==='协作测试部'`);
 const departmentHandle=await h.evaluate(`${find(entry)}.dataset.contactPartnerEntry`);
 assert.match(departmentHandle,/^p_[a-f0-9]{32}$/u);
 assert.notEqual(departmentHandle,organizationHandle);
 await click(entry);
 await h.until(`${find(contact)}?.textContent.trim()===${JSON.stringify(name)}`);
 const stableId=await h.evaluate(`${find(contact)}.dataset.contactPerson`);
 assert.equal(stableId,`wps-partner:${createHash('sha256').update(JSON.stringify([appId,companyId,partnerId,userId])).digest('hex')}`);
 await click(contact);
 await click('[data-contact-directory-confirm]');
 await click('.sd-top-actions [data-action=save]');
 await h.until(`WenShu.state().revision===${project.revision+1} && ${find('[data-smart-status]')}?.textContent.includes('已保存')`);
 assert.deepEqual(requested,['/v7/partners',`${root}/0/members`,`${root}/0/children`,`${root}/${departmentId}/members`]);

 const readContact=snapshot=>snapshot.resources.find(item=>item.id===resourceId).smartTable.tables[0].records[0].values.owner;
 const durable=await readFile(projectRecordPath(h.host.dataDir, project.id),'utf8');
 assert.deepEqual(readContact(JSON.parse(durable).project),[{id:stableId,name}]);
 const backupResponse=await fetch(`${h.host.url}/api/projects/${project.id}/export`,{headers:{Authorization:`Bearer ${token}`}});
 assert.equal(backupResponse.status,200);
 const backup=await readProjectBackup(await backupResponse.blob());
 assert.deepEqual(readContact(backup.project),[{id:stableId,name}]);
 for(const raw of [partnerId,departmentId,userId,email,organizationHandle,departmentHandle]){
  assert.equal(durable.includes(raw),false,`durable project contains ${raw}`);
  assert.equal(JSON.stringify(backup).includes(raw),false,`project backup contains ${raw}`);
 }
 await h.send('Page.reload');
 await h.until(`window.WenShu?.state().status==='synced' && ${find(opener)}`);
 await click(opener);
 await h.until(`${find(contact)}?.getAttribute('aria-pressed')==='true'`);
 assert.deepEqual(await h.evaluate(`[${find(contact)}.dataset.contactPerson, ${find(contact)}.textContent.trim()]`),[stableId,name]);
});

test('a WPS smart table projects checked personnel information after saving, changing a contact and reopening', {skip:!executable,timeout:90000}, async t => {
  const directory = {
    owner: { department: '合成研发部', manager: '合成主管甲', email: 'synthetic-owner@example.invalid', employeeId: '0007' },
    reader: { department: '合成设计部', manager: '合成主管乙', email: 'synthetic-reader@example.invalid', employeeId: '0008' },
  };
  const calls = [];
  const h = await setup(t, { wpsDepartmentDirectory: { async readPersonInfo({ identity, requests }) {
    calls.push({ viewer: identity.userId, requested: requests.map(({ contactIdentity, parts }) => [contactIdentity.userId, parts]) });
    return { people: requests.map(({ id, contactIdentity, parts }) => ({
      id, values: Object.fromEntries(parts.map(part => [part, directory[contactIdentity.userId]?.[part]])),
    })) };
  } } });
  const cookie = await h.host.nodeLogin('owner');
  const contact = userId => ({
    id: smartAutomationContactId({ appId: 'browser_fixture_app', companyId: 'company', userId }),
    name: `WPS测试${userId}`,
  });
  const pageId = 'people_page', resourceId = 'people_resource';
  const smartTable = { version: 1, activeTableId: 'people', tables: [{
    id: 'people', title: '人员表', fields: [
      { id: 'title', title: '项目', type: 'text' },
      { id: 'contact', title: '负责人', type: 'contact', multipleContacts: true },
      { id: 'creator', title: '创建人', type: 'createdBy' },
    ], records: [{ id: 'person', createdBy: contact('owner'), values: { title: '项目甲', contact: [contact('owner')] } }],
    views: [{ id: 'grid', title: '表格', type: 'grid' }],
  }] };
  const created = await h.host.request('/api/projects', { cookie, body: {
    name: '人员扩展验证', accessMode: 'wps', wpsMembers: [{ companyId: 'company', userId: 'reader', role: 'reader' }],
    pages: [createPage('人员表', { id: pageId, kind: 'smartTable', resourceId })],
    resources: [{ id: resourceId, type: 'smartTable', name: '人员表', smartTable }],
  } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const { id } = created.data.project;
  const filename = projectRecordPath(h.host.dataDir,id);
  const persistedTable = async () => JSON.parse(await readFile(filename, 'utf8')).project.resources.find(item => item.id === resourceId).smartTable.tables[0];
  const query = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const click = (page, selector) => page.evaluate(`${query(selector)}.click()`);
  const ready = `WenShu.state().projectId===${JSON.stringify(id)} && WenShu.state().status==='synced' && ${query('.sd-editor [data-smart-grid]')}`;
  async function join(page, actor) {
    h.host.setActor(actor);
    await page.navigate(`/?project=${id}#/page/${pageId}`);
    await page.until(`${query('[name=projectId]')} && ${query('[name=password]')}?.disabled`);
    await page.signIn();
    await page.evaluate(`${query('[name=projectId]')}.form.requestSubmit()`);
    await page.until(`${ready} && !${query('dialog[open]')}`);
  }
  async function save() {
    const revision = await h.evaluate('WenShu.state().revision');
    await click(h, '.sd-top-actions [data-action=save]');
    await h.until(`WenShu.state().revision===${revision+1} && ${query('[data-smart-status]')}?.textContent.includes('已保存')`);
  }
  async function enable(field, parts) {
    await click(h, `th[data-field-id=${field}] [data-action=field-edit]`);
    await h.until(query('[name=personInfoEnabled]'));
    await click(h, '[name=personInfoEnabled]');
    if (field === 'contact') {
      await h.until(`${query('[data-person-info-confirm-dialog]')}.open`);
      await click(h, '[data-person-info-confirm]');
      assert.equal(await h.evaluate(`${query('[name=multipleContacts]')}.checked`), false);
    }
    for (const part of parts) await click(h, `[name=personInfoPart][value=${part}]`);
    await h.evaluate(`${query('[data-panel-form]')}.requestSubmit()`);
    await h.until(`!${query('[data-panel-form]')}`);
  }
  const row = query('[data-record-row=person]');
  const text = message => `${row}?.textContent.includes(${JSON.stringify(message)})`;

  await join(h, 'owner');
  await enable('contact', ['department', 'employeeId']);
  await enable('creator', ['manager', 'email']);
  assert.equal(calls.length, 0, 'draft settings should not read directory data');
  await save();
  await h.until(['合成研发部', '0007', '合成主管甲', 'synthetic-owner@example.invalid'].map(text).join(' && '));
  assert.deepEqual(calls[0], { viewer: 'owner', requested: [['owner', ['department', 'manager', 'email', 'employeeId']]] });

  const candidate = `[data-contact-person="${contact('reader').id}"]`;
  await click(h, '[data-record-row=person] [data-contact-open]');
  await click(h, '[data-contact-directory-open]');
  await h.until(query(candidate));
  await click(h, candidate);
  await click(h, '[data-contact-directory-confirm]');
  await save();
  const updated = ['合成设计部', '0008', '合成主管甲', 'synthetic-owner@example.invalid'].map(text).join(' && ');
  await h.until(`${updated} && !${text('合成研发部')} && !${text('0007')}`);

  const table = await persistedTable();
  const expanded = table.fields.filter(field => field.type === 'personInfoResult');
  assert.deepEqual(expanded.map(field => field.personInfoOutputSettings), [
    { sourceFieldId: 'contact', part: 'department' }, { sourceFieldId: 'contact', part: 'employeeId' },
    { sourceFieldId: 'creator', part: 'manager' }, { sourceFieldId: 'creator', part: 'email' },
  ]);
  assert.deepEqual(table.records[0].values.contact.map(item => item.id), [contact('reader').id]);
  assert.deepEqual(expanded.map(field => table.records[0].values[field.id] ?? null), [null, null, null, null]);
  const resultCell = '[data-record-row=person] [data-generated-cell] button[data-action=generated-cell-info]';
  await click(h, resultCell);
  assert.match(await h.evaluate(`${query('[data-generated-cell-feedback]')}?.textContent`), /自动填充，不支持编辑/);
  assert.doesNotMatch(await readFile(filename, 'utf8'), /合成研发部|合成设计部|合成主管|synthetic-.*@example\.invalid/);
  const backupResponse = await fetch(`${h.host.url}/api/projects/${id}/export`, { headers: { Authorization: `Bearer ${created.data.token}` } });
  assert.equal(backupResponse.status, 200);
  const backup = await readProjectBackup(await backupResponse.blob());
  const restoredTable = backup.project.resources.find(item => item.id === resourceId).smartTable.tables[0];
  assert.deepEqual(restoredTable, table);
  const reader = await h.isolatedPage();
  await join(reader, 'reader');
  await reader.until(updated);
  assert.equal(await reader.evaluate('WenShu.state().writable'), false);
  assert.ok(calls.some(call => call.viewer === 'reader'));
});

test('WPS account logout ends the local project session and requires a new login on a private link', {skip:!executable,timeout:90000},async t=>{
 const h=await setup(t),owner=await seed(h),id=owner.project.id;
 const path='/?project='+id+'#/page/private_page';
 const bound=[];
 await h.send('Network.enable');
 h.on('Network.requestWillBeSent',({request})=>{
  const pathname=new URL(request.url).pathname;
  if(request.method==='POST' && [`/api/projects/${id}/join`,'/api/auth/wps/logout'].includes(pathname)){
   const header=Object.entries(request.headers).find(([key])=>key.toLowerCase()==='x-wps-expected-principal');
   bound.push(header?.[1]);
  }
 });
 await h.navigate(path);
 await h.until('document.querySelector("[data-wps-login]")');
 await h.signIn();
 await h.until('WenShu.state().projectId==='+JSON.stringify(id)+' && WenShu.state().status==="synced"');
 await h.evaluate('document.querySelector("[data-action=profile]").click()');
 await h.until('document.querySelector("[data-wps-logout]")');
 await h.evaluate('document.querySelector("[data-wps-logout]").click()');
 await new Promise(resolve=>setTimeout(resolve,300));
 await h.until('window.WenShu?.state().projectId && WenShu.state().projectId!=='+JSON.stringify(id));
 const expected=encodeURIComponent(JSON.stringify(['browser_fixture_app','company','owner']));
 assert.deepEqual(bound.filter(Boolean),[expected,expected]);
 assert.equal(await h.evaluate('fetch("/api/auth/wps/status").then(r=>r.json()).then(s=>s.authenticated)'),false);
 await h.navigate(path);
 await h.until('document.querySelector("[data-wps-status]")?.textContent.includes("尚未登录")');
 assert.doesNotMatch(await h.evaluate('document.body.textContent'),/V118_PRIVATE_RECORD/);
});

for(const [level,options] of [['manager',['不可见','可阅读','可下载','可编辑','可管理']],['editor',['不可见','可阅读','可下载']],['downloader',['不可见','可阅读']],['reader',['不可见']]]){
 test('page sharing offers only permitted levels to a WPS '+level,{skip:!executable,timeout:60000},async t=>{
  const h=await setup(t,{wpsEnterpriseContacts:true,wpsDepartmentDirectory:{
   async listAccessDirectory({kind}){return {items:kind==='groups'?[{id:'design',name:'设计组'}]:[]};},
  }});
  const cookie=await h.host.nodeLogin('owner');
  const created=await h.host.request('/api/projects',{cookie,body:{name:'页面授权',accessMode:'wps',
    wpsMembers:[{companyId:'company',userId:'editor',role:level}],pages:[createPage('验证分享',{id:'shared'})]}});
  const id=created.data.project.id;
  h.host.setActor('editor');
  await h.navigate('/?project='+id+'#/page/shared');
  await h.until('document.querySelector("[name=projectId]")');await h.signIn();
  await h.evaluate('document.querySelector("[name=projectId]")?.form.requestSubmit()');
  await h.until('WenShu.state().status==="synced"&&!document.querySelector("dialog[open]")');
  assert.equal(await h.evaluate('!!document.querySelector("#sidebar [data-tree-page=shared][draggable=true]")'),level==='manager');
  await h.evaluate('document.querySelector("#sidebar [data-page-menu=shared]").click()');
  assert.equal(await h.evaluate('!!document.querySelector("[data-page-command=archive]")'),level==='manager');
  assert.equal(await h.evaluate('!!document.querySelector("[data-page-command=versions]")'),level==='manager');
  assert.equal(await h.evaluate('!!document.querySelector("[data-page-command=export]")'),level!=='reader');
  await h.evaluate('document.querySelector("[data-page-command=permissions]").click()');
  await h.until('document.querySelector("[data-grant-form] [data-wps-directory=groups]")');
  await h.evaluate('document.querySelector("[data-wps-directory=groups]").click()');
  await h.until('document.querySelector("[data-grant-form] [data-wps-add-group]")');
  await h.evaluate('document.querySelector("[data-wps-add-group]").click()');
  assert.deepEqual(await h.evaluate('[...document.querySelectorAll("[data-wps-access-role] option")].map(x=>x.textContent)'),options);
 });
}

test('workspace shows public WPS projects before login and browser-only creation survives reload without a folder picker',{skip:!executable,timeout:60000},async t=>{
 const h=await setup(t),cookie=await h.host.nodeLogin();
 const create=async(name,discoverable,accessMode)=>h.host.request('/api/projects',{cookie,body:{name,discoverable,accessMode}});
 const shared=await create('公开资料',true,'wps');
 const open=await create('免密资料',true,'open');
 await create('隐藏资料',false,'open');
 await h.send('Page.addScriptToEvaluateOnNewDocument',{source:"Object.defineProperty(window,'showDirectoryPicker',{value:undefined,configurable:true})"});
 await h.navigate('/?openWorkspace=1');
 await h.until("document.querySelector('[data-location=server]')");
 await h.evaluate("document.querySelector('[data-location=server]').click()");
 const visible=await h.evaluate("Array.from(document.querySelectorAll('[data-server-row]:not([hidden])'),row=>row.dataset.serverRow)");
 assert.deepEqual(visible.sort(),[shared.data.project.id,open.data.project.id].sort());
 assert.equal(await h.evaluate("!!document.querySelector('[data-server-delete]')"),false);
 await h.evaluate("document.querySelector('[data-manager-create]').click()");
 await h.until("document.querySelector('[data-browser-local]')");
 await h.evaluate("(()=>{const f=document.querySelector('[data-project-form]');f.elements.name.value='浏览器工程';f.elements.nickname.value='本机';f.requestSubmit()})()");
 await h.until("location.search.includes('local=')");
 const local=await h.evaluate("WenShu.state().projectId");
 await h.navigate('/?openWorkspace=1');
 await h.until("document.querySelector('.workspace-projects')?.textContent.includes('浏览器工程')");
 await h.evaluate("document.querySelector('[data-local-open]').click()");
 await h.until("WenShu.state().projectId==="+JSON.stringify(local));
});

test('one WPS account on two devices edits independently and counts once alongside a namesake',{skip:!executable,timeout:90000},async t=>{
 const h=await setup(t,{profileNames:{owner:'同名成员',editor:'同名成员'}});
 const cookie=await h.host.nodeLogin(),pageId='device_test';
 const created=await h.host.request('/api/projects',{cookie,body:{
  name:'跨设备协作',accessMode:'wps',wpsMembers:[{companyId:'company',userId:'editor',role:'editor'}],
  pages:[createPage('设备测试',{id:pageId})],
 }});
 assert.equal(created.status,201);
 const route='/?project='+created.data.project.id+'#/page/'+pageId;
 const enter=async(page,actor)=>{
  h.host.setActor(actor);
  await page.navigate(route);
  await page.until('document.querySelector("[name=password]")?.disabled===true');
  await page.signIn();
  await page.until('WenShu.state().writable && WenShu.state().status==="synced"');
 };
 const count=n=>'document.querySelectorAll(".workspace-members .member-dot").length==='+n+' && document.querySelector(".workspace-members").textContent.includes("'+n+' 人在线")';
 const second=await h.isolatedPage(),other=await h.isolatedPage();
 await enter(h,'owner');
 await enter(second,'owner');
 await second.until(count(1));
 await enter(other,'editor');
 for(const page of [h,second,other])await page.until(count(2));
 const add=async (page,text)=>{
  await page.evaluate(`WenShu.call("block.add",{pageId:"device_test",type:"markdown",content:${JSON.stringify(text)}},{expectedRevision:WenShu.state().revision})`);
  for(const peer of [h,second,other])await peer.until(`WenShu.state().status==="synced" && document.body.innerText.includes(${JSON.stringify(text)})`);
 };
 await add(h,'来自第一台设备');
 await add(second,'来自第二台设备');
 await h.send('Page.navigate',{url:'about:blank'});
 await h.until('location.href==="about:blank"');
 await other.until(count(2));
 await second.until(count(2));
 await second.send('Page.navigate',{url:'about:blank'});
 await other.until(count(1));
});

test('signed avatar stays private in the workspace, member list and smart table while right-click supports refresh',{skip:!executable,timeout:90000},async t=>{
 const url='https://wps-home.wpscdn.cn/photos/fixture?signature=hidden-signature';
 const fetchImpl=globalThis.fetch;
 let requests=0;
 t.mock.method(globalThis,'fetch',(input,init)=>{
  if(input!==url)return fetchImpl(input,init);
  requests++;
  return readFile(new URL('../public/assets/knowledge-overview.png',import.meta.url)).then(bytes=>new Response(bytes,{headers:{'Content-Type':'image/png'}}));
 });
 const h=await setup(t,{profileAvatars:{owner:url}});
 const cookie=await h.host.nodeLogin(),pageId='signed_profile',resourceId='signed_table';
 const smartTable=applySmartDocumentOperations(createSmartDocument(),[
  {type:'field:add',tableId:'table_1',field:{id:'person',title:'成员',type:'contact',multipleContacts:false}},
  {type:'record:add',tableId:'table_1',record:{id:'one',values:{field_1:'任务'}}},
 ]);
 const created=await h.host.request('/api/projects',{cookie,body:{
  name:'头像和菜单',accessMode:'wps',pages:[createPage('表格',{id:pageId,kind:'smartTable',resourceId})],
  resources:[{id:resourceId,type:'smartTable',name:'资料',smartTable}],
 }});
 assert.equal(created.status,201);
 const route='/?project='+created.data.project.id+'#/page/'+pageId;
 await h.navigate(route);
 await h.until('document.querySelector("[name=password]")?.disabled===true');
 await h.signIn();
 await h.until('WenShu.state().status==="synced" && document.querySelector("[data-record-row=one]")');
 await h.until('document.querySelector("[data-action=profile] img")?.naturalWidth===1200 && document.querySelector(".member-dot img")?.naturalWidth===1200');
 assert.deepEqual(await h.evaluate('(()=>{const {width,height}=document.querySelector("[data-action=profile] img").getBoundingClientRect();return [width,height]})()'),[24,24]);
 assert.deepEqual(await h.evaluate('(()=>{const {width,height}=document.querySelector(".member-dot img").getBoundingClientRect();return [width,height]})()'),[24,24]);
 const source=await h.evaluate('document.querySelector("[data-action=profile] img").getAttribute("src")');
 assert.match(source,/^\/api\/auth\/wps\/avatar\/[a-zA-Z0-9_-]{32}$/);
 await h.evaluate('document.querySelector("[data-record-row=one] [data-contact-open]").click()');
 await h.until('document.querySelector("[data-contact-person] img")?.naturalWidth===1200');
 assert.equal(await h.evaluate('document.querySelector("[data-contact-person] img").getAttribute("src")'),source);
 await h.evaluate('document.querySelector("#sidebar [data-action=workspace]").click()');
 await h.until('document.querySelector("[data-workspace-account] img")?.naturalWidth===1200');
 assert.deepEqual(await h.evaluate('(()=>{const {width,height}=document.querySelector("[data-workspace-account] img").getBoundingClientRect();return [width,height]})()'),[24,24]);
 assert.equal(await h.evaluate('document.querySelector("[data-workspace-account] img").getAttribute("src")'),source);
 await h.evaluate('document.querySelector("#wiki-modal").close()');
 assert.equal(await h.evaluate('document.body.innerHTML.includes("hidden-signature")'),false);
 assert.equal(requests,1);
 const context=async selector=>{
  await h.evaluate(`document.querySelector(${JSON.stringify(selector)}).dispatchEvent(new MouseEvent('contextmenu',{button:2,bubbles:true,cancelable:true,clientX:250,clientY:240}))`);
  await h.until('document.querySelector(".sd-floating-menu [data-menu-choice=refresh-page]")');
  assert.equal(await h.evaluate('document.querySelectorAll("[data-menu-choice=refresh-page], [data-context-action=refresh-page]").length'),1);
 };
 await context('thead [data-action=field-menu]');
 await context('[data-record-row=one]');
 const done=new Promise(resolve=>{const stop=h.on('Page.loadEventFired',()=>{stop();resolve();});});
 await h.evaluate('document.querySelector("[data-menu-choice=refresh-page]").click()');
 await done;
 await h.until('window.WenShu?.state().status==="synced" && document.querySelector("[data-record-row=one]")');
 assert.equal(await h.evaluate('location.search+location.hash'),route.slice(1));
});
