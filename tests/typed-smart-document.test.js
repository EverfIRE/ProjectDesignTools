import test from 'node:test';
import assert from 'node:assert/strict';
import {createLocalProject} from '../public/wiki-demo.js';
import {createTypedPageOperations} from '../public/core/typed-pages.js';
import {applyOperations} from '../public/core/operations.js';
import {createSmartEditorSession} from '../public/smart-document-editor-state.js';
const api=await import('../public/typed-smart-document.js').catch(()=>({}));

test('a rejected calendar save releases its wait without writing unrelated drafts',async()=>{
 const calendar={statutoryHolidays:false,weekendDays:[6],workdays:[],restDays:[]};
 const h=fixture(true,undefined,{editorSession:true});
 h.editor.apply([{type:'table:update',tableId:h.source().tables[0].id,patch:{title:'仍待保存'}}]);
 assert.equal(await h.editor.saveWorkdayCalendar(calendar),false);
 await assert.rejects(h.editor.saveWorkdayCalendar(null),/等待保存确认/);
 h.session.callbacks.onOutcome?.({status:'rejected',opId:'unrelated'});
 h.host.refresh();
 await assert.rejects(h.editor.saveWorkdayCalendar(null),/等待保存确认/);
 h.session.pending=[];h.session.status='synced';
 h.session.callbacks.onOutcome?.({status:'rejected',opId:'save'});
 h.host.refresh();
 assert.equal(await h.editor.saveWorkdayCalendar(null),true);
 assert.equal(h.editor.getDocument().tables[0].title,'仍待保存');
 assert.equal(h.source().workdayCalendar,undefined);
 assert.equal(h.submitted.length,1);
 h.host.destroy();
});

test('calendar saves recognize a matching late ACK after a newer peer revision',async()=>{
 const calendar={statutoryHolidays:false,weekendDays:[6],workdays:[],restDays:[]};
 const h=fixture(true,undefined,{editorSession:true});
 h.editor.apply([{type:'table:update',tableId:h.source().tables[0].id,patch:{title:'仍待保存'}}]);
 assert.equal(await h.editor.saveWorkdayCalendar(calendar),false);
 h.session.callbacks.onOutcome?.({status:'ack',opId:'save'});
 h.session.project=applyOperations(h.session.project,h.submitted[0]);
 h.source().tables[0].title='同事的新改动';
 h.session.authoritative=structuredClone(h.session.project);
 h.session.pending=[];h.session.status='synced';h.host.refresh();
 assert.deepEqual(h.editor.getSavedDocument().workdayCalendar,calendar);
 assert.deepEqual(h.editor.getDocument().workdayCalendar,calendar);
 assert.equal(h.editor.getDocument().tables[0].title,'仍待保存');
 assert.equal(h.mounts,1);
 h.host.destroy();
});

test('an abandoned calendar wait releases only after the request leaves the queue and reconnect finishes',async()=>{
 const calendar={statutoryHolidays:false,weekendDays:[6],workdays:[],restDays:[]};
 const h=fixture(true,undefined,{editorSession:true});
 assert.equal(await h.editor.saveWorkdayCalendar(calendar),false);
 h.session.pending=[];h.session.status='reconnecting';h.host.refresh();
 await assert.rejects(h.editor.saveWorkdayCalendar(null),/等待保存确认/);
 h.session.status='synced';h.host.refresh();
 assert.equal(await h.editor.saveWorkdayCalendar(null),true);
 assert.equal(h.submitted.length,1);
 h.host.destroy();
});

function fixture(pending=false,wpsIdentity,{document, autosaveRichText, request, storageKey, getRelationSourceHistory, persistDocument, contactReminderSourceId, contactReminder, editorSession}={}){
 let project=createLocalProject();const plan=createTypedPageOperations('smartTable','独立表',{},project);project=applyOperations(project,plan.operations);
 if(document){
  const resource=project.resources.find(item=>item.id===plan.page.resourceId);
  project=applyOperations(project,[{kind:'resource:update',resourceId:resource.id,patch:{smartTable:document},expected:{smartTable:resource.smartTable}}]);
 }
 const session={project,authoritative:structuredClone(project),writable:true,isShared:false,activeLocalProjectId:project.id,workspace:{workspaceId:'folder'},pending:[],nickname:'实际作者',status:'local',callbacks:{}};
 if(wpsIdentity){session.isShared=true;session.room={projectId:project.id,clientId:'client',authProvider:'wps',wpsIdentity,token:'mock-session'};}
 if(request)session.request=request;
 if(storageKey)session.storageKey=storageKey;
 let options,editor,mounts=0,saveCalls=0,clearedReminderWait=0,submitted=[],saveOptions=[],acknowledgementOptions=[];
 const host=api.mountTypedSmartDocumentPage({}, {session,pageId:plan.page.id,autosaveRichText,getRelationSourceHistory,persistDocument,contactReminderSourceId,persist:async (ops,options)=>{submitted.push(ops);saveOptions.push(options);if(pending){session.pending=[{opId:'save'}];session.status='saving';return {status:'pending',requestId:'save'};}session.project=applyOperations(session.project,ops);session.authoritative=structuredClone(session.project);return {status:'saved',contactReminder};},mountEditor:(container,value)=>{
  options=value;mounts++;
  if(editorSession)return editor=createSmartEditorSession(value);
  let current=structuredClone(value.document),baseline=JSON.stringify(current);editor={isDirty:()=>JSON.stringify(current)!==baseline,isBusy:()=>false,hasOpenRichText:()=>!!editor.richTextOpen,getDocument:()=>structuredClone(current),setEditable:v=>{editor.editable=v;},setActor:v=>{editor.actor=v;},setActorContact:v=>{editor.actorContact=v;},setTitle(){},acknowledge:(doc,options)=>{acknowledgementOptions.push(options);baseline=JSON.stringify(doc);},clearContactReminderWait(){clearedReminderWait++;},destroy(){},edit:title=>{current.tables[0].title=title;},save:async()=>{saveCalls++;await value.onSave(current);baseline=JSON.stringify(current);return true;},requestClose:()=>value.beforeClose()};return editor;
 },onMessage(){},confirmLeave:()=>false});
 return {host,session,plan,submitted,saveOptions,acknowledgementOptions,source:()=>session.project.resources.find(item=>item.id===plan.page.resourceId).smartTable,get editor(){return editor;},get options(){return options;},get mounts(){return mounts;},get saveCalls(){return saveCalls;},get acknowledgements(){return acknowledgementOptions.length;},get clearedReminderWait(){return clearedReminderWait;}};
}
test('smart host saves the canonical independent document with CAS and the actual actor',async()=>{
 const h=fixture();assert.equal(h.options.actor,'实际作者');h.editor.edit('我的记录');await h.editor.save();h.host.refresh();assert.equal(h.mounts,1);assert.equal(h.submitted[0][0].patch.smartTable.tables[0].title,'我的记录');assert.ok(h.submitted[0][0].expected.smartTable);assert.equal(h.host.isDirty(),false);
});
test('smart host exposes recent and starred metadata only for eligible project source files',()=>{
 let history={};
 const h=fixture(false,undefined,{getRelationSourceHistory:()=>history});
 const candidate=createTypedPageOperations('smartTable','可关联的资料',{},h.session.project);
 h.session.project=applyOperations(h.session.project,candidate.operations);
 const id=candidate.page.resourceId;
 history={recent:[h.plan.page.resourceId,id],starred:[id,'different_project']};
 const list=h.options.listRelationSources();
 assert.equal(list.some(source=>source.id===h.plan.page.resourceId||source.id==='different_project'),false);
 assert.deepEqual(list.find(source=>source.id===id),{id,title:'可关联的资料',document:h.options.resolveRelationSource(id),recentRank:1,starred:true});
 history={};
 assert.equal(h.options.listRelationSources().find(source=>source.id===id).starred,undefined);
 h.session.blocked=true;
 assert.deepEqual(h.options.listRelationSources(),[]);
});
test('smart host updates the actual editing identity without remounting or discarding input',()=>{
 const h=fixture();h.editor.edit('仍在编辑');h.session.nickname='新昵称';h.host.refresh();assert.equal(h.editor.actor,'新昵称');assert.equal(h.mounts,1);assert.equal(h.editor.getDocument().tables[0].title,'仍在编辑');
});
test('smart host refreshes the WPS contact default identity separately from the nickname',()=>{
 const h=fixture(false,{appId:'app',companyId:'org',userId:'uid',name:'账号名'});
 assert.equal(h.options.actor,'实际作者');assert.equal(h.options.actorContact.name,'账号名');
 h.session.room.wpsIdentity.name='更新账号名';h.host.refresh();
 assert.deepEqual(h.editor.actorContact,{id:h.options.actorContact.id,name:'更新账号名'});assert.equal(h.mounts,1);
 h.session.room.authProvider='password';h.host.refresh();assert.equal(h.editor.actorContact,null);
});
test('personal template access follows the original account and edit role even if the session identity object changes',()=>{
 const identity={appId:'app',companyId:'org',userId:'first',name:'账号名'};
 const storageKey=key=>`workspace:${key}`;
 const h=fixture(false,{...identity},{storageKey});
 const peer=fixture(false,{...identity,userId:'second'},{storageKey});
 assert.match(h.options.fieldTemplateStorageKey,/^workspace:linkweave:smart-field-templates:v1:wps:/);
 assert.notEqual(h.options.fieldTemplateStorageKey,peer.options.fieldTemplateStorageKey);
 assert.doesNotThrow(h.options.checkFieldTemplateAccess);
 h.session.writable=false;
 assert.throws(h.options.checkFieldTemplateAccess,/编辑权限/);
 h.session.writable=true;
 h.session.room.wpsIdentity.userId='switched';
 assert.throws(h.options.checkFieldTemplateAccess,/账号/);
});
test('enterprise templates use the original WPS company editor session and cancel requests after an account change',async()=>{
 const requests=[];
 let unblock;
 const request=async (path,body,options)=>{
  requests.push({path,body,options});
  if(requests.length===4)return new Promise(resolve=>{unblock=resolve;});
  return {templates:[]};
 };
 const identity={appId:'app',companyId:'org',userId:'uid',name:'账号名'};
 for(const companyId of ['', '0']) {
  assert.equal(fixture(false,{...identity,companyId},{request}).options.enterpriseFieldTemplates,undefined);
 }
 assert.equal(fixture(false,undefined,{request}).options.enterpriseFieldTemplates,undefined);
 const h=fixture(false,identity,{request});
 const {enterpriseFieldTemplates:templates}=h.options;
 const field={title:'状态',type:'text'}, id=`fte_${'1'.repeat(32)}`;
 await templates.list();
 await templates.share(field);
 await templates.unshare(id);
 const base=`/api/projects/${h.session.project.id}/smart-field-templates/enterprise`;
 assert.deepEqual(requests.map(({path,body,options})=>[path,body,options.method,options.token]),[
  [base,undefined,'GET','mock-session'],[base,{field},'POST','mock-session'],[`${base}/unshare`,{id},'POST','mock-session'],
 ]);
 h.session.writable=false;
 await assert.rejects(templates.list(),/编辑.*权限/);
 h.session.writable=true;
 const pending=templates.list();
 h.session.room.wpsIdentity={...identity,userId:'other'};
 h.host.refresh();
 assert.equal(templates.identitySignal.aborted,true);
 assert.equal(requests[3].options.signal.aborted,true);
 unblock({templates:[]});
 await assert.rejects(pending,/账号|会话|aborted/i);
 await assert.rejects(templates.list(),/aborted/i);
 assert.equal(requests.length,4);
});
test('enterprise template requests clear stale access on explicit project refusals',async()=>{
 const identity={appId:'app',companyId:'org',userId:'uid',name:'账号名'};
 for(const [status,code,revoked] of [
  [401,'SESSION_EXPIRED',true], [403,'READ_ONLY',true], [403,'WPS_ENTERPRISE_REQUIRED',true], [403,'FIELD_TEMPLATE_NOT_AUTHOR',false],
 ]) {
  const failure=Object.assign(new Error('权限已改变'),{status,code});
  const h=fixture(false,identity,{request:async()=>{throw failure;}});
  const templates=h.options.enterpriseFieldTemplates;
  await assert.rejects(templates.unshare(`fte_${'1'.repeat(32)}`),failure);
  assert.equal(templates.identitySignal.aborted,revoked);
 }
});
test('smart host exposes the authenticated project inbox and limits assignment directory reads to editors',async()=>{
 const requests=[];
 const result={notices:[],unread:0};
 const request=async (path,body,options)=>{requests.push({path,body,options});return path.endsWith('/recipients')?{contacts:[]}:result;};
 assert.equal(fixture(false,undefined,{request}).options.listNotifications,undefined);
 const h=fixture(false,{appId:'app',companyId:'org',userId:'uid',name:'账号名'},{request});
 h.session.writable=false;
 assert.deepEqual(await h.options.listNotifications(),result);
 assert.deepEqual(await h.options.markNotificationRead('abc'),result);
 await assert.rejects(h.options.listNotificationRecipients(),/编辑/);
 assert.deepEqual(requests.map(({path,body,options})=>[path,body,options.method,options.token]),[
  [`/api/projects/${h.session.project.id}/smart-notifications`,undefined,'GET','mock-session'],
  [`/api/projects/${h.session.project.id}/smart-notifications/read`,{ids:['abc']},'POST','mock-session'],
 ]);
 h.session.writable=true;
 assert.deepEqual(await h.options.listNotificationRecipients(),{contacts:[]});
 h.session.room.wpsIdentity={appId:'app',companyId:'other',userId:'uid',name:'其他账号'};
 await assert.rejects(h.options.listNotifications(),/账号|会话/);
 assert.equal(requests.length,3);
});

test('smart host sends contact reminders only through a canonical durable WPS save',async()=>{
 const identity={appId:'app',companyId:'org',userId:'uid',name:'账号名'};
 const requests=[];
 const request=async (...args)=>{requests.push(args);return {canceled:true};};
 const h=fixture(false,identity,{request});
 const contactReminders=[{tableId:'grid',recordId:'row',fieldId:'owners',recipientIds:['wps:contact']}];
 assert.equal(h.options.contactRemindersAvailable,true);
 const draft=structuredClone(h.source());draft.tables[0].title='保存并提醒';
 await h.options.onSave(draft,{contactReminders});
 assert.deepEqual(h.saveOptions[0],{contactReminders:[{...contactReminders[0],sourceId:`resource:${h.plan.page.resourceId}`}]});
 const cancel=new AbortController();
 assert.deepEqual(await h.options.cancelContactReminder('batch',{signal:cancel.signal}),{canceled:true});
 assert.deepEqual(requests[0],[`/api/projects/${h.session.project.id}/smart-notifications/cancel-contact`,{batchId:'batch'},
  {token:'mock-session',signal:cancel.signal,method:'POST'}]);
 h.session.room.wpsIdentity.userId='another';
 await assert.rejects(h.options.cancelContactReminder('batch'),/账号|会话/);
 draft.tables[0].title='登录切换后';
 await assert.rejects(h.options.onSave(draft,{contactReminders}),/账号|会话/);
 assert.equal(h.submitted.length,1);
 assert.equal(fixture(false,undefined,{request}).options.cancelContactReminder,undefined);
 const draftHost=fixture(false,identity,{request,persistDocument:async()=>({status:'saved'})});
 assert.equal(draftHost.options.cancelContactReminder,undefined);
 const embeddedSaves=[], contactReminder={batchId:'confirmed-batch',count:1,cancelUntil:Date.now()+10000};
 const embedded=fixture(false,identity,{request,contactReminderSourceId:'page:guide:block',persistDocument:async(...args)=>{
  embeddedSaves.push(args);return {status:'saved',contactReminder};
 }});
 const embeddedDraft=structuredClone(embedded.source());embeddedDraft.tables[0].title='页面内保存';
 assert.deepEqual((await embedded.options.onSave(embeddedDraft,{contactReminders})).contactReminder,contactReminder);
 assert.deepEqual(embeddedSaves[0][2],{contactReminders:[{...contactReminders[0],sourceId:'page:guide:block'}]});
});
test('smart host keeps pending saves and newer input recoverable until authoritative ACK',async()=>{
 const h=fixture(true);h.editor.edit('已提交');await assert.rejects(h.editor.save(),/确认/);assert.equal(h.host.canLeave(),false);await assert.rejects(h.editor.save(),/确认/);assert.equal(h.submitted.length,1);
 h.editor.edit('稍后的草稿');h.session.project=applyOperations(h.session.project,h.submitted[0]);h.session.authoritative=structuredClone(h.session.project);h.session.pending=[];h.session.status='synced';h.host.refresh();assert.equal(h.host.isBusy(),false);assert.equal(h.host.isDirty(),true);assert.equal(h.editor.getDocument().tables[0].title,'稍后的草稿');
});

test('a pending contact reminder receives only the matching acknowledgement receipt',async()=>{
 const h=fixture(true,{appId:'app',companyId:'org',userId:'uid',name:'账号名'},{request:async()=>({})});
 h.editor.edit('保存中');
 await assert.rejects(h.options.onSave(h.editor.getDocument(),{
  contactReminders:[{tableId:'grid',recordId:'row',fieldId:'owners',recipientIds:['wps:contact']}],
 }),error=>error.code==='SAVE_PENDING');
 await assert.rejects(h.options.onSave(h.editor.getDocument()),error=>error.code==='SAVE_PENDING');
 h.session.project=applyOperations(h.session.project,h.submitted[0]);
 h.session.authoritative=structuredClone(h.session.project);
 h.host.refresh();
 assert.equal(h.host.isBusy(),true);
 const contactReminder={batchId:'late-batch',count:1,cancelUntil:Date.now()+10000};
 h.session.callbacks.onOutcome({status:'ack',opId:'save',contactReminder});
 h.session.callbacks.onOutcome({status:'ack',opId:'unrelated',contactReminder:{...contactReminder,batchId:'wrong-batch'}});
 h.session.pending=[];h.session.status='synced';h.host.refresh();
 assert.deepEqual(h.acknowledgementOptions,[{contactReminder}]);
 assert.equal(h.host.isBusy(),false);
 h.host.destroy();
});

test('a matching contact reminder rejection restores local undo even when a peer saved the same values',async()=>{
 const h=fixture(true,{appId:'app',companyId:'org',userId:'uid',name:'账号名'},{request:async()=>({})});
 h.editor.edit('提交等待中');
 await assert.rejects(h.options.onSave(h.editor.getDocument(),{
  contactReminders:[{tableId:'grid',recordId:'row',fieldId:'owners',recipientIds:['wps:contact']}],
 }),error=>error.code==='SAVE_PENDING');
 h.session.project=applyOperations(h.session.project,h.submitted[0]);
 h.session.authoritative=structuredClone(h.session.project);
 h.session.pending=[];h.session.status='synced';
 h.session.callbacks.onOutcome({status:'rejected',opId:'save'});
 h.host.refresh();
 assert.equal(h.acknowledgements,0);
 assert.equal(h.clearedReminderWait,1);
 assert.equal(h.host.isBusy(),false);
 h.host.destroy();
});

test('a contact reminder ACK still exposes cancellation after a newer peer revision remounts the editor',async()=>{
 const h=fixture(true,{appId:'app',companyId:'org',userId:'uid',name:'账号名'},{request:async()=>({})});
 h.editor.edit('我的已保存内容');
 await assert.rejects(h.options.onSave(h.editor.getDocument(),{
  contactReminders:[{tableId:'grid',recordId:'row',fieldId:'owners',recipientIds:['wps:contact']}],
 }),error=>error.code==='SAVE_PENDING');
 const contactReminder={batchId:'late-batch',count:1,cancelUntil:Date.now()+10000};
 h.session.callbacks.onOutcome({status:'ack',opId:'save',contactReminder});
 h.session.project=applyOperations(h.session.project,h.submitted[0]);
 h.source().tables[0].title='同事的新改动';
 h.session.authoritative=structuredClone(h.session.project);
 h.session.pending=[];h.session.status='synced';h.host.refresh();
 assert.equal(h.mounts,2);
 assert.equal(h.editor.getDocument().tables[0].title,'同事的新改动');
 assert.deepEqual(h.acknowledgementOptions.at(-1),{contactReminder});
 assert.equal(h.clearedReminderWait,0);
 h.host.destroy();
});

test('an acknowledged contact reminder survives later peer edits until canceled',async()=>{
 const contactReminder={batchId:'cancelable-batch',count:1,cancelUntil:Date.now()+10000};
 const h=fixture(false,{appId:'app',companyId:'org',userId:'uid',name:'账号名'},
  {request:async()=>({canceled:true}),contactReminder});
 const draft=structuredClone(h.source());draft.tables[0].title='我的已保存内容';
 const result=await h.options.onSave(draft,{
  contactReminders:[{tableId:'grid',recordId:'row',fieldId:'owners',recipientIds:['wps:contact']}],
 });
 assert.deepEqual(result.contactReminder,contactReminder);
 const peerEdit = title => {
  h.source().tables[0].title=title;h.session.authoritative=structuredClone(h.session.project);
  h.host.refresh();
 };
 peerEdit('第一次同事修改');
 assert.equal(h.mounts,2);
 assert.deepEqual(h.acknowledgementOptions,[{contactReminder}]);
 await h.options.cancelContactReminder(contactReminder.batchId);
 peerEdit('第二次同事修改');
 assert.equal(h.mounts,3);
 assert.deepEqual(h.acknowledgementOptions,[{contactReminder}]);
 h.host.destroy();
});
test('smart host preserves drafts on conflicts, permission revocation and workspace switches',async()=>{
 for(const mutate of [h=>{h.session.writable=false;},h=>{h.session.workspace={workspaceId:'other'};},h=>{h.session.project.resources[0].smartTable.tables[0].title='远端内容';}]){
  const h=fixture();h.editor.edit('不可丢弃');mutate(h);h.host.refresh();assert.equal(h.mounts,1);assert.equal(h.host.isDirty(),true);assert.equal(h.editor.getDocument().tables[0].title,'不可丢弃');await assert.rejects(h.editor.save());assert.equal(h.submitted.length,0);
 }
});

const richValue = text => ({ format: 'wenshu-rich-text', nodes: [{ tag: 'p', children: [text] }] });
const address = { tableId: 'grid', recordId: 'row', fieldId: 'notes' };
function richFixture(pending=false, autosaveRichText) {
 return fixture(pending,undefined,{autosaveRichText,document:{version:1,activeTableId:'grid',tables:[{
  id:'grid',title:'数据表',fields:[{id:'name',title:'标题',type:'text'},{id:'notes',title:'记事',type:'richText'}],
  records:[{id:'row',values:{name:'原始标题',notes:richValue('原稿')}}],views:[{id:'view',title:'表格',type:'grid'}],
 }]}});
}

test('durable rich text save stages only the identified live cell while preserving remote values and local drafts',async()=>{
 const h=richFixture();
 h.editor.richTextOpen=true;
 h.editor.edit('未保存的本地表名');
 h.source().tables[0].records[0].values.name='远端并发标题';
 h.session.authoritative=structuredClone(h.session.project);
 h.host.refresh();assert.equal(h.mounts,1);
 const {before,after}=await h.options.onSaveRichTextCell(address,richValue('原稿'),richValue('新稿'));
 assert.deepEqual(before.value,richValue('原稿'));
 assert.deepEqual(after.value,richValue('新稿'));
 assert.equal(after.updatedBy,'实际作者');
 assert.equal(h.submitted.length,1);
 const [{expected,patch}]=h.submitted[0];
 assert.equal(expected.smartTable.tables[0].records[0].values.name,'远端并发标题');
 assert.equal(patch.smartTable.tables[0].records[0].values.name,'远端并发标题');
 assert.equal(patch.smartTable.tables[0].title,'数据表');
 assert.equal(h.editor.getDocument().tables[0].title,'未保存的本地表名');
 assert.equal(h.saveCalls,0);assert.equal(h.mounts,1);
 await assert.rejects(h.options.onSaveRichTextCell(address,richValue('原稿'),richValue('过期写入')),/已被其他操作修改/);
 assert.equal(h.submitted.length,1);
});

test('pending rich text waits for a durable acknowledgement and blocks explicit table save and leave',async()=>{
 const h=richFixture(true);h.editor.richTextOpen=true;
 const write=h.options.onSaveRichTextCell(address,richValue('原稿'),richValue('待确认'));
 let finished=false;
 const observed=write.then(result=>{finished=true;return result;});
 await Promise.resolve();
 h.session.project=applyOperations(h.session.project,h.submitted[0]);
 h.host.refresh();
 assert.equal(h.host.isBusy(),true);assert.equal(finished,false);
 await assert.rejects(h.host.save(),/保存|确认/);assert.equal(h.saveCalls,0);
 assert.equal(h.host.canLeave(),false);assert.equal(await h.host.requestClose(),false);
 await assert.rejects(h.options.onSaveRichTextCell(address,richValue('原稿'),richValue('重复')),/保存|确认/);
 assert.equal(h.submitted.length,1);
 h.session.authoritative=structuredClone(h.session.project);
 h.host.refresh();await Promise.resolve();assert.equal(finished,false,'a still-queued write has no terminal outcome');
 h.session.pending=[];h.session.status='synced';h.host.refresh();
 assert.deepEqual((await observed).after.value,richValue('待确认'));
 assert.equal(h.host.isBusy(),false);assert.equal(h.mounts,1);
 h.host.destroy();
});

test('rich text advance allows the next explicit table save when the durable copy has no other changes',async()=>{
 const h=richFixture();
 const {after}=await h.options.onSaveRichTextCell(address,richValue('原稿'),richValue('持久稿'));
 const draft=structuredClone(h.source());
 draft.tables[0].title='随后保存的本地表名';
 await h.options.onSave(draft);
 assert.deepEqual(h.submitted[1][0].expected.smartTable.tables[0].records[0].values.notes,after.value);
 assert.equal(h.source().tables[0].title,'随后保存的本地表名');
});

test('rich text observes queue rejection before the shared connection status changes',async()=>{
 const h=richFixture(true);h.editor.richTextOpen=true;
 const write=h.options.onSaveRichTextCell(address,richValue('原稿'),richValue('失败的写入'));
 const rejected=assert.rejects(write,/未获得确认/);
 await Promise.resolve();
 h.session.pending=[];
 h.host.refresh();
 await rejected;
 assert.equal(h.session.status,'saving');assert.equal(h.host.isBusy(),false);
 assert.equal(h.submitted.length,1);
});

test('rich text honours a durable acknowledgement received alongside a read-only role update',async()=>{
 const h=richFixture(true);h.editor.richTextOpen=true;
 const write=h.options.onSaveRichTextCell(address,richValue('原稿'),richValue('最后的写入'));
 await Promise.resolve();
 h.session.project=applyOperations(h.session.project,h.submitted[0]);
 h.session.authoritative=structuredClone(h.session.project);h.session.pending=[];
 h.session.writable=false;h.session.role='reader';h.host.refresh();
 assert.deepEqual((await write).after.value,richValue('最后的写入'));
 assert.equal(h.editor.editable,false);assert.equal(h.host.isBusy(),false);assert.equal(h.mounts,1);
 await assert.rejects(h.options.onSaveRichTextCell(address,richValue('最后的写入'),richValue('越权写入')),/没有编辑权限/);
});

test('rich text leaves its draft usable when an outstanding queue is blocked by role revocation or workspace replacement',{timeout:1000},async()=>{
 for(const terminal of [{role:'reader'}, {workspaceChangeError:new Error('工作空间已改变')}]){
  const h=richFixture(true);h.editor.richTextOpen=true;
  const write=h.options.onSaveRichTextCell(address,richValue('原稿'),richValue('待确认草稿'));
  const rejected=assert.rejects(write,/权限|工作空间/);
  await Promise.resolve();
  Object.assign(h.session,terminal,{writable:false});h.host.refresh();
  await rejected;
  assert.equal(h.host.isBusy(),false);assert.equal(h.mounts,1);
  assert.equal(h.submitted.length,1);assert.equal(h.session.pending.length,1);
 }
});

test('rich dialogs delay full snapshot reconciliation and homepage drafts opt out of durable cell saves',async()=>{
 const h=richFixture(true,true);h.editor.edit('整表草稿');await assert.rejects(h.editor.save(),/确认/);
 h.editor.richTextOpen=true;
 h.session.project=applyOperations(h.session.project,h.submitted[0]);
 h.session.authoritative=structuredClone(h.session.project);h.session.pending=[];h.session.status='synced';
 h.host.refresh();assert.equal(h.acknowledgements,0);assert.equal(h.mounts,1);
 await assert.rejects(h.editor.save(),/确认/);assert.equal(h.acknowledgements,0);
 h.editor.richTextOpen=false;h.options.onRichTextDismiss();await Promise.resolve();
 assert.equal(h.acknowledgements,1);
 const home=richFixture(false,false);
 assert.equal(home.options.onSaveRichTextCell,undefined);
});
