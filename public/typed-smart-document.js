import {mergeSmartDocument} from './core/smart-document-merge.js';
import {mountSmartDocumentEditor} from './smart-document-editor.js';
import {applySmartDocumentOperations,normalizeSmartDocument} from './core/smart-document.js';
import {resolveTypedPage} from './core/typed-pages.js';
import {captureResourceSession,matchesResourceSession} from './resource-actions.js';
import {commitAutomation,observePersistenceOutcomes} from './automation-session.js';
import {createSmartRichImageUploader} from './smart-document-rich-image-upload.js';
import {createSmartAttachmentSource} from './smart-document-attachment-source.js';
import {createSmartWpsAttachmentAccess} from './smart-document-wps-attachment-access.js';
import {smartProjectActorContact,smartProjectViewerContactId} from './smart-document-contact-actor.js';
import {mergeSmartRichTextCell,readSmartRichTextCell} from './smart-document-editor-state.js';
import {resolveProjectSmartRelationSource} from './core/smart-document-relation-sources.js';
import {createProjectSmartPersonInfoReader} from './smart-document-person-info-reader.js';
import {createWpsRelationReader} from './smart-document-wps-relation-reader.js';
import {resolveSmartAutomationDocument} from './core/smart-document-automation-events.js';
import {projectShareOrigin,smartRelationSourceURL,projectPageLinks} from './project-navigation.js';

const copy=value=>structuredClone(value),same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);

/** One persistence boundary for dedicated pages, independent resources and embedded editors. */
export function mountSmartDocumentHost(container,{session,pageId,resourceId:requestedResourceId,commit,mountEditor=mountSmartDocumentEditor,
 persist=(ops,{contactReminders}={})=>commitAutomation({session,ops,commit,contactReminders,sharedSmartTable:true}),readSource,readConfirmed,persistDocument,contactReminderSourceId,getRelationSourceHistory,
 initialTableId,initialViewId,autosaveRichText=true,onClose=()=>{},onState=()=>{},onMessage=()=>{},confirmLeave=message=>window.confirm(message),getPageLinks}={}){
 const origin=captureResourceSession(session);
 const personInfoReader=createProjectSmartPersonInfoReader(session,origin);
 const initialPage=pageId?session.project?.pages.find(page=>page.id===pageId&&!page.archived):null;
 const source=pageId?resolveTypedPage(session.project,initialPage):null;
 if(pageId&&source?.kind!=='smartTable')throw new Error('此页面不是智能表格页面。');
 const resourceId=source?.resource.id||requestedResourceId;
 const defaultRead=()=>{
  const page=pageId?session.project?.pages.find(item=>item.id===pageId&&!item.archived):null;
  if(pageId&&(!page||page.kind!=='smartTable'||page.resourceId!==resourceId))throw new Error('智能表格页面或资料引用已改变。当前草稿仍可导出。');
  const resource=session.project?.resources?.find(item=>item.id===resourceId&&item.type==='smartTable');
  if(!resource)throw new Error('智能表格资料已不存在。当前草稿仍可导出。');
  return {document:resource.smartTable,title:page?.title||resource.name};
 };
 const read=()=>{
  if(!matchesResourceSession(session,origin))throw new Error('工程或工作空间已改变。当前智能表格草稿仍可导出。');
  return (readSource||defaultRead)();
 };
 const initial=read();let base=copy(initial.document),mounted,mountVersion=0,disposed=false,saving=false,pending=null,lastEditable=session.writable,lastTitle=initial.title;
 let cellSave=null, relationSources=new Map(), cloudRelations, checkEnterpriseTemplateIdentity;
 const reminderSourceId=persistDocument?contactReminderSourceId:resourceId&&`resource:${resourceId}`;
 const {homeModule,block,page}=initial.source??{};
 const shared=origin.shared&&(!homeModule||autosaveRichText);
 const presence=shared&&session.claimPresence?{session,resourceId,pageId:pageId||page?.id,blockId:block?.id,homeModuleId:homeModule?.id}:undefined;
 function discardForRemote(){
  if(!canClose()||disposed)return;
  if(!confirmLeave('采用最新版本会丢弃这份智能表格的所有未保存输入。需要保留时请先取消并导出草稿。继续吗？'))return;
  const current=read();
  base=copy(current.document);mounted.destroy();mount(current);onMessage('');
 }
 function showConflict(error){
  const message=error.message||'智能表格已有新的修改。你的草稿已保留。';
  mounted?.showConflict?.(message);
  onMessage(message,true);
 }
 const notificationSourceId=resourceId?`resource:${resourceId}`:homeModule&&block?`home:${homeModule.id}:${block.id}`:reminderSourceId;
 const messageSourceId=homeModule&&block&&!autosaveRichText?undefined:notificationSourceId;
 const delayWatch=new AbortController(), delayTimers=new Set();
 function stopDelayWatch(){
  delayWatch.abort();
  for(const timer of delayTimers)clearTimeout(timer);
  delayTimers.clear();
 }
 const buttonDelays=origin.shared&&notificationSourceId&&typeof session.request==='function'?{
  async start(target){
   const token=session.room?.token;
   const usable=()=>token&&!delayWatch.signal.aborted&&!disposed&&!session.blocked&&session.writable
    &&session.room?.token===token&&matchesResourceSession(session,origin);
   if(!usable())throw Error('工程会话或编辑权限已改变');
   const expectedRevision=session.authoritative?.revision;
   if(!Number.isSafeInteger(expectedRevision))throw Error('请等待工程同步完成，再执行按钮流程');
   if(!same(base,resolveSmartAutomationDocument(session.authoritative,notificationSourceId)))throw Error('请先同步或保存智能表格，再执行按钮流程');
   const requestId=Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)),byte=>byte.toString(16).padStart(2,'0')).join('');
   const endpoint=`/api/projects/${encodeURIComponent(origin.projectId)}/smart-button-delays`;
   const signal=delayWatch.signal;
   let promptCount=0;
   const success=base.tables.find(table=>table.id===target.tableId)?.fields.find(field=>field.id===target.fieldId)?.buttonSettings?.successMessage;
   function report(result){
    if(!usable())return;
    const prompts=result.prompts?.slice(promptCount)??[];
    promptCount+=prompts.length;
    if(prompts.length)mounted.showDelayedButtonPrompts?.(prompts);
    if(result.status==='waiting')onMessage(`流程等待第 ${result.stepNumber} 步延迟完成`);
    else if(result.status==='sending')onMessage(`正在执行第 ${result.stepNumber} 步发送 WPS 协作消息`);
    else if(result.status==='completed')onMessage(result.stopped?'未找到记录，流程已终止':success||'按钮流程已完成');
    else if(result.status==='failed')onMessage(result.error||'按钮流程已停止',true);
   }
   function schedule(result){
    report(result);
    if(!['waiting','sending'].includes(result.status)||!usable())return;
    const timeout=setTimeout(async()=>{
     delayTimers.delete(timeout);
     if(!usable())return;
     try { schedule(await session.request(`${endpoint}/${requestId}`,undefined,{method:'GET',token,signal})); }
     catch { if(usable())onMessage('暂时无法读取按钮流程状态',true); }
    },result.status==='sending'?600:Math.max(600,Math.min(5000,result.waitingUntil-Date.now()+100)));
    delayTimers.add(timeout);
   }
   const result=await session.request(endpoint,{...target,requestId,sourceId:notificationSourceId,expectedRevision},{method:'POST',token,signal});
   schedule(result);
   return result;
  },
 }:undefined;
 const reminderActor=smartProjectActorContact(session)?.id, reminderToken=session.room?.token;
 const contactRemindersAvailable=!!(reminderSourceId&&reminderActor&&reminderToken&&typeof session.request==='function');
 const isReminderSession=()=>contactRemindersAvailable&&!disposed&&matchesResourceSession(session,origin)&&session.writable
  &&session.room?.token===reminderToken&&smartProjectActorContact(session)?.id===reminderActor;
 const contactReminderReceipts=new Map();
 function keepContactReminderReceipt(receipt){
  if(receipt?.cancelUntil>Date.now()&&isReminderSession())contactReminderReceipts.set(receipt.batchId,receipt);
 }
 let stopSaveObserver=()=>{};
 const readRelationProject=()=>!disposed&&!session.blocked&&matchesResourceSession(session,origin)?session.project:null;
 const readViewerContactId=()=>!disposed&&matchesResourceSession(session,origin)?smartProjectViewerContactId(session):undefined;
 const resolveRelationSource=id=>resolveProjectSmartRelationSource(readRelationProject(),id);
 function relationSourceUrl(source,viewId){
  const project=readRelationProject();
  if(!project)return undefined;
  const saved=homeModule?project.home?.modules?.find(module=>module.id===homeModule.id)?.block
   :page&&project.pages?.find(item=>item.id===page.id&&!item.archived)?.blocks.find(item=>item.id===block?.id);
  const embeddedSource={resourceId,pageId:page?.id,homeModuleId:homeModule?.id,blockId:saved?.id,document:saved?.smartTable};
  return smartRelationSourceURL(session,container?.ownerDocument.defaultView.location.origin||window.location.origin,source,viewId,{
   resolveRelationSource,readWpsSourceInfo:id=>cloudRelations?.info(id),embeddedSource,
  });
 }
 const resolveWpsRelationSource=(id,source)=>source
  ? cloudRelations?.resolve(id,source) : cloudRelations?.listCached().find(item=>item.id===id)?.document;
 const listRelationSources=()=>{
  const project=readRelationProject();
  if(!project)return [];
  const {recent=[],starred=[]}=getRelationSourceHistory?.(project)??{};
  const ranks=new Map(recent.map((id,rank)=>[id,rank])),starredIds=new Set(starred);
  const local=(project.resources??[]).filter(item=>item.id!==resourceId&&item.type==='smartTable').map(item=>({
   id:item.id,title:item.name,document:item.smartTable,
   ...(ranks.has(item.id)?{recentRank:ranks.get(item.id)}:{}),
   ...(starredIds.has(item.id)?{starred:true}:{}),
  }));
  return [...local,...(cloudRelations?.listCached()??[])];
 };
 function refreshRelationSources(document){
  const sources=new Map();
  function collect(current){
   for(const table of current.tables) for(const field of table.fields){
    const id=field.recordLinkSettings?.sourceResourceId;
    if(!id)continue;
    const wps=field.recordLinkSettings.wpsSource, key=`${wps?'wps':'project'}:${id}`;
    if(sources.has(key))continue;
    const source=wps?resolveWpsRelationSource(id,wps):resolveRelationSource(id);
    sources.set(key,source);
    if(source)collect(source);
   }
  }
  collect(document);
  if(sources.size!==relationSources.size||[...sources].some(([id,source])=>!relationSources.has(id)||!same(relationSources.get(id),source))){
   mounted?.refreshRelationSources?.();
   relationSources=sources;
  }
 }
 const pendingHere=()=>!!pending&&matchesResourceSession(session,origin);
 const confirmed=()=>readConfirmed?readConfirmed():session.authoritative?.resources?.find(item=>item.id===resourceId)?.smartTable;
 const savedPersonInfoDocument=()=>{
  try{read();return confirmed();}catch{return undefined;}
 };
 const resolveSavedPersonInfoSource=id=>resolveProjectSmartRelationSource(session.authoritative,id);
 const waitingError=()=>Object.assign(new Error('智能表格仍在等待保存确认，请勿重复提交。'),pending?.hasContactReminders?{code:'SAVE_PENDING'}:{});
 const closedError=()=>new Error('智能表格编辑器已关闭。');
 const cellConflict=()=>new Error('此富文本单元格已被其他操作修改，当前草稿仍可导出。');
 const cellMissing=()=>new Error('此富文本单元格已不存在，当前草稿仍可导出。');
 const isQueued=requestId=>!!requestId&&!!session.pending?.some(item=>item.opId===requestId);
 const persistValue=(document,expected,options)=>persistDocument?persistDocument(document,copy(expected),options)
  :persist([{kind:'resource:update',resourceId,patch:{smartTable:document},expected:{smartTable:copy(expected)}}],options);
 function reconcilePending(){
  if(!pendingHere())return;
  const {requestId,value,hasContactReminders,workdayCalendarOnly,outcome}=pending;
  const queued=isQueued(requestId), rejected=outcome?.status==='rejected';
  if(hasContactReminders&&queued)return;
  if(!rejected&&(outcome?.status==='ack'||same(confirmed(),pending.submitted))){
   const contactReminder=isReminderSession()?outcome?.contactReminder:undefined;
   keepContactReminderReceipt(contactReminder);
   base=copy(value);pending=null;
   mounted?.acknowledge?.(base,contactReminder?{contactReminder}:undefined);onMessage('已收到保存确认。');
   return;
  }
  if(rejected||requestId&&!queued&&!['local-saving','saving','connecting','reconnecting'].includes(session.status)){
   pending=null;
   if(hasContactReminders&&rejected)mounted?.clearContactReminderWait?.();
   if(workdayCalendarOnly)mounted?.clearWorkdayCalendarWait?.();
   onMessage('上次提交未获得确认，当前草稿已保留。请重试或导出。',true);
  }
 }
 async function save(value,{contactReminders,workdayCalendarOnly}={}){
  if(disposed)throw closedError();
  if(cellSave)throw waitingError();
  const current=read();if(!session.writable)throw new Error('当前没有编辑权限，草稿可导出保存。');
  if(!mounted?.hasOpenRichText?.())reconcilePending();
  if(saving||pending)throw waitingError();
  const document=normalizeSmartDocument(value);
  const changed=!same(current.document,base);
  if(changed&&!shared)throw new Error('这份智能表格已被其他操作修改，请导出草稿后重新打开。');
  if(same(document,base))return;
  let submitted=document;
  if(changed){
   try{submitted=mergeSmartDocument(base,current.document,document);}
   catch(error){showConflict(error);throw error;}
  }
  let reminderOptions;
  if(contactRemindersAvailable&&contactReminders?.length){
   if(!isReminderSession())throw new Error('当前 WPS 账号或工程会话已改变，请重新打开智能表格。');
   reminderOptions={contactReminders:contactReminders.map(({tableId,recordId,fieldId,recipientIds})=>({
    sourceId:reminderSourceId,tableId,recordId,fieldId,recipientIds,
   }))};
  }
  saving=true;onState();
  try{
   const result=await persistValue(submitted,current.document,reminderOptions);
   if(result.status!=='saved'){
    pending={value:document,submitted,requestId:result.requestId,hasContactReminders:!!reminderOptions,workdayCalendarOnly};
    throw Object.assign(new Error('保存仍在等待确认，当前草稿已保留；收到确认前不会重复提交。'),
     reminderOptions||workdayCalendarOnly?{code:'SAVE_PENDING'}:{});
   }
   base=copy(document);onMessage('');
   if(result.contactReminder&&(!reminderOptions||!isReminderSession()))return {...result,contactReminder:undefined};
   keepContactReminderReceipt(result.contactReminder);
   return result;
  }finally{saving=false;onState();}
 }
 function finishCellSave(cell,error){
  if(cellSave!==cell)return;
  cellSave=null;
  if(error)cell.reject(error);
  else{
   const {address,before,after}=cell;
   base=mergeSmartRichTextCell(base,address,before,after);
   cell.resolve({before,after});
  }
  if(!disposed)onState();
 }
 function reconcileCellSave(current,readError){
  const cell=cellSave;
  if(!cell)return;
  const sourceError=readError||session.workspaceChangeError;
  if(sourceError){finishCellSave(cell,sourceError);return;}
  if(!cell.pending)return;
  const queued=isQueued(cell.requestId);
  const saved=queued?null:readSmartRichTextCell(confirmed(),cell.address);
  if(saved&&same(saved.value,cell.after.value)){finishCellSave(cell);return;}
  if(session.blocked||session.role==='reader'){
   finishCellSave(cell,new Error('项目会话或编辑权限已改变，富文本保存未获得确认，当前草稿仍可导出。'));
   return;
  }
  if(queued){cell.wasQueued=true;return;}
  if(!cell.wasQueued&&['local-saving','saving','connecting','reconnecting'].includes(session.status))return;
  const live=readSmartRichTextCell(current.document,cell.address);
  const error=!live?cellMissing():saved&&!same(saved.value,cell.before.value)?cellConflict()
   :new Error('富文本保存未获得确认，当前草稿仍可重试或导出。');
  finishCellSave(cell,error);
 }
 async function persistCellSave(cell,document,expected){
  try{
   const result=await persistValue(document,expected);
   if(cellSave!==cell)return;
   if(session.workspaceChangeError)throw session.workspaceChangeError;
   const current=read();
   if(result.status==='saved'){finishCellSave(cell);return;}
   cell.pending=true;
   cell.requestId=result.requestId;
   reconcileCellSave(current);
  }catch(error){finishCellSave(cell,error);}
 }
 async function saveRichTextCell(address,expectedValue,value){
  if(disposed)throw closedError();
  if(cellSave||saving||pending)throw waitingError();
  const current=read();
  if(!session.writable)throw new Error('当前没有编辑权限，草稿可导出保存。');
  const before=readSmartRichTextCell(current.document,address);
  if(!before)throw cellMissing();
  if(!same(before.value,expectedValue))throw cellConflict();
  const {tableId,recordId,fieldId}=address;
  const document=applySmartDocumentOperations(current.document,[{type:'record:update',tableId,recordId,values:{[fieldId]:value}}],{
   actor:session.nickname||'',actorContact:smartProjectActorContact(session),
  });
  const after=readSmartRichTextCell(document,address);
  if(same(before,after))return {before,after};
  const cell={address:{tableId,recordId,fieldId},before,after,pending:false};
  const completion=new Promise((resolve,reject)=>Object.assign(cell,{resolve,reject}));
  cellSave=cell;
  onState();
  void persistCellSave(cell,document,current.document);
  return completion;
 }
 function canClose(){
  if(disposed)return true;
  if(cellSave||saving||pendingHere()||mounted?.isBusy?.()){onMessage('正在保存或等待确认，请等待完成后离开。',true);return false;}
  return true;
 }
 function mount(current){
  cloudRelations?.destroy();
  checkEnterpriseTemplateIdentity=undefined;
  const version=++mountVersion;
  const assertMediaReadable=()=>{
   if(disposed||version!==mountVersion)throw new Error('这个智能表格编辑器已关闭。');
   read();
  };
  const assertMediaTarget=()=>{
   assertMediaReadable();
   if(!session.writable)throw new Error('当前没有管理项目附件的编辑权限。');
  };
  cloudRelations=createWpsRelationReader({session,origin,assertContext:assertMediaReadable,getSavedDocument:savedPersonInfoDocument,
   onChange:()=>{if(!disposed&&version===mountVersion)mounted?.refreshRelationSources?.();}});
  const uploadRichTextImage=createSmartRichImageUploader(session,origin,assertMediaTarget);
  const attachments=createSmartAttachmentSource(session,origin,assertMediaTarget,assertMediaReadable,{
   canDownload:()=>{
    const access=session.room?.access;
    if(!origin.shared||access?.mode!=='wps'||!pageId)return access?.canDownload!==false;
    const level=access.pagePermissions?.[pageId]??access.permission;
    return ['downloader','editor','manager'].includes(level);
   },
  });
  const wpsCloudFiles=createSmartWpsAttachmentAccess(session,origin,assertMediaReadable,container?.ownerDocument?.defaultView);
  const room = origin.shared ? session.room : undefined;
  const wps = room?.authProvider === 'wps' && room.wpsIdentity;
  const profile = wps ? `wps:${JSON.stringify([wps.appId, wps.companyId, wps.userId])}`
   : origin.shared ? origin.clientId && `shared:${JSON.stringify([origin.projectId, origin.clientId])}`
   : origin.localId && 'local';
  const signatureLibraryKey = profile && session.storageKey?.(`linkweave:smart-signatures:v1:${profile}`);
  const fieldTemplateAuthProvider = room?.authProvider;
  const fieldTemplateProfile = fieldTemplateAuthProvider === 'wps' ? smartProjectActorContact(session)?.id : profile;
  const fieldTemplateStorageKey = fieldTemplateProfile && session.storageKey?.(`linkweave:smart-field-templates:v1:${fieldTemplateProfile}`);
  const checkFieldTemplateAccess=()=>{
   assertMediaReadable();
   if(!session.writable)throw new Error('当前没有管理个人字段模板的编辑权限。');
   if(origin.shared&&(session.room?.authProvider!==fieldTemplateAuthProvider
    ||fieldTemplateAuthProvider==='wps'&&smartProjectActorContact(session)?.id!==fieldTemplateProfile))
    throw new Error('当前账号已改变，请重新打开智能表格。');
  };
  const refreshAfterDismiss=()=>queueMicrotask(()=>{if(version===mountVersion)refresh();});
  const wpsAccountKey = identity => identity && JSON.stringify([identity.appId, identity.companyId, identity.userId]);
  const localRepository = origin.localId && session.localRepository;
  const localInbox = typeof localRepository?.readSmartNotifications === 'function'
   && typeof localRepository.markSmartNotificationRead === 'function';
  const sharedInbox = room?.token && typeof session.request === 'function';
  const notificationOptions = localInbox || sharedInbox ? (() => {
   const token = room?.token;
   const authProvider = room?.authProvider;
   const account = wpsAccountKey(wps || undefined);
   const endpoint = `/api/projects/${encodeURIComponent(origin.projectId)}/smart-notifications`;
   function assertCurrent() {
    assertMediaReadable();
    if (localInbox) {
     if (session.localRepository !== localRepository) throw Error('本机工程存储已改变，请重新打开智能表格。');
     return;
    }
    const live = session.room;
    if (live?.token !== token || session.blocked || live.authProvider !== authProvider
        || wpsAccountKey(live.authProvider === 'wps' ? live.wpsIdentity : undefined) !== account) {
     throw Error('当前账号或工程会话已改变，请重新打开智能表格。');
    }
   }
   async function query(suffix, body, signal) {
    assertCurrent();
    signal?.throwIfAborted();
    const result = localInbox ? await (body === undefined ? localRepository.readSmartNotifications(origin.localId)
     : localRepository.markSmartNotificationRead(origin.localId, body.ids[0]))
     : await session.request(endpoint + suffix, body, { token, signal, method: body === undefined ? 'GET' : 'POST' });
    signal?.throwIfAborted();
    assertCurrent();
    return result;
   }
   return {
    notificationsProjectInbox: !wps,
    notificationsLocalInbox: localInbox,
    listNotifications: ({signal}={}) => query('', undefined, signal),
    markNotificationRead: (id, {signal}={}) => query('/read', {ids:[id]}, signal),
    subscribeNotifications: listener => session.subscribeSmartNotifications?.(() => {
     try { assertCurrent(); } catch { return; }
     listener();
    }),
    resolveNotificationRecord({sourceId,tableId,recordId}) {
     assertCurrent();
     const document = resolveSmartAutomationDocument(session.authoritative, sourceId);
     const table = document?.tables.find(item => item.id === tableId);
     if (!table?.records.some(item => item.id === recordId)) return undefined;
     return {document,tableId,recordId,isCurrentSource:sourceId===notificationSourceId};
    },
   };
  })() : {};
  const wpsOptions = wps && room.token && typeof session.request === 'function' ? (() => {
   const account=wpsAccountKey(wps), token=room.token;
   const endpoint=`/api/projects/${encodeURIComponent(origin.projectId)}`;
   function assertCurrent(requireEditor) {
    assertMediaReadable();
    const live=session.room;
    if(live?.authProvider!=='wps'||live.token!==token||wpsAccountKey(live.wpsIdentity)!==account)
     throw Error('当前 WPS 账号或工程会话已改变。');
    if(requireEditor&&!session.writable)throw Error('当前没有编辑此工程的权限。');
   }
   async function query(suffix, body, { signal, requireEditor = false } = {}) {
    assertCurrent(requireEditor);
    const result=await session.request(endpoint+suffix,body,{token,signal,method:body===undefined?'GET':'POST'});
    assertCurrent(requireEditor);
    return result;
   }
    let enterpriseFieldTemplates;
    const companyId = typeof wps.companyId === 'string' && wps.companyId.trim();
    if (companyId && companyId !== '0') {
     const identity = new AbortController();
     const path = '/smart-field-templates/enterprise';
     checkEnterpriseTemplateIdentity = () => {
      try { assertCurrent(false); }
      catch { identity.abort(); }
     };
     async function enterpriseQuery(suffix, body, signal) {
      const requestSignal = signal ? AbortSignal.any([identity.signal, signal]) : identity.signal;
      requestSignal.throwIfAborted();
      try {
       const result = await query(suffix, body, {signal:requestSignal,requireEditor:true});
       requestSignal.throwIfAborted();
       return result;
      } catch (error) {
       if (error.status === 401 || error.code === 'READ_ONLY' || error.code === 'WPS_ENTERPRISE_REQUIRED') identity.abort(error);
       throw error;
      }
     }
     enterpriseFieldTemplates = {
      identitySignal: identity.signal,
      check() { identity.signal.throwIfAborted(); assertCurrent(true); },
      list: ({signal}={}) => enterpriseQuery(path, undefined, signal),
      share: (field,{signal}={}) => enterpriseQuery(path, {field}, signal),
      unshare: (id,{signal}={}) => enterpriseQuery(`${path}/unshare`, {id}, signal),
     };
    }
   return {
     enterpriseFieldTemplates,
    listNotificationRecipients: ({signal}={})=>query('/smart-notifications/recipients',undefined,{signal,requireEditor:true}),
    readAutomationDraftContext() {
     assertCurrent(true);
     if(session.authoritative&&notificationSourceId)return {project:session.authoritative,sourceId:notificationSourceId};
    },
    ...(messageSourceId ? { wpsButtonMessages: {
     load: ({signal}={})=>query('/smart-button-messages',undefined,{signal,requireEditor:true}),
     send: (request,{signal}={})=>query('/smart-button-messages',{...request,sourceId:messageSourceId},{signal,requireEditor:true}),
    }, wpsButtonScripts: {
     load: ({signal}={})=>query('/smart-button-scripts',undefined,{signal,requireEditor:true}),
     run: (request,{signal}={})=>query('/smart-button-scripts',{...request,sourceId:messageSourceId,expectedRevision:session.authoritative.revision},{signal,requireEditor:true}),
    } } : {}),
    listProjectParticipants: ({signal}={})=>query('/smart-notifications/recipients?scope=participants',undefined,{signal,requireEditor:true}),
    ...(contactRemindersAvailable?{
     contactRemindersAvailable,
     async cancelContactReminder(batchId,{signal}={}){
      if(!isReminderSession())throw new Error('当前 WPS 账号或工程会话已改变，无法撤回提醒。');
      const receipt=contactReminderReceipts.get(batchId);
      contactReminderReceipts.delete(batchId);
      try{
       const result=await query('/smart-notifications/cancel-contact',{batchId},{signal,requireEditor:true});
       if(result?.canceled!==true)keepContactReminderReceipt(receipt);
       return result;
      }catch(error){
       if(!signal?.aborted&&error.code!=='CONTACT_REMINDER_UNAVAILABLE')keepContactReminderReceipt(receipt);
       throw error;
      }
     },
    }:{}),
    listEnterpriseDirectory({cursor,query:name,signal}={}) {
     const params=new URLSearchParams();
     if(cursor)params.set('cursor',cursor);
     if(name)params.set('q',name);
     return query('/wps-enterprise-contacts'+(params.size?'?'+params:''),undefined,{signal,requireEditor:true});
    },
    listPartnerDirectory({kind,parent,cursor,signal}) {
     const params=new URLSearchParams({kind});
     if(parent)params.set('parent',parent);
     if(cursor)params.set('cursor',cursor);
     return query('/wps-partner-contacts?'+params,undefined,{signal,requireEditor:true});
    },
    listDepartments: ({contactId,signal}={})=>query(`/smart-departments${contactId ? `?${new URLSearchParams({contactId})}` : ''}`,undefined,{signal,requireEditor:true}),
    wpsCloudFiles,
   };
  })() : {};
  const formPublication = origin.shared && resourceId && typeof session.request === 'function' ? async (target, settings, { signal } = {}) => {
   assertMediaReadable();
   const token = session.room?.token;
   if (!token || session.blocked) throw Error('工程会话已失效，请重新加入工程');
   const path = `/api/projects/${encodeURIComponent(origin.projectId)}/smart-form-publication`;
   const result = await session.request(path, { ...target, ...settings, resourceId }, { signal, token });
   assertMediaReadable();
   if (session.room?.token !== token || session.blocked) throw Error('工程会话已改变，请重新打开表单');
   if (!result.shareId) return result;
   const link = new URL('/smart-form.html', projectShareOrigin(session,container.ownerDocument.defaultView.location.origin));
   link.hash = `${origin.projectId}/${result.shareId}`;
   const shareUrl = link.href;
   if (result.fillTicket) link.hash += `/${result.fillTicket}`;
   return { ...result, shareUrl, ...(settings.action === 'ticket' ? { url: link.href } : {}) };
  } : undefined;
  // The session can rebase an in-flight save before its acknowledgement. Let
  // the state finish committing its own snapshot, then project the latest
  // revision onto any newer inputs and onto the undo/redo history.
  let editorBusy=false;
  function editorState(value){
   const finished=editorBusy&&!value.busy;
   editorBusy=value.busy;
   onState(value);
   if(shared&&finished)refreshAfterDismiss();
  }
  const {page,homeModule,block}=current.source??{};
  const authorSource=container?undefined:{session,resourceId,pageId:page?.id,homeModuleId:homeModule?.id,blockId:block?.id};
  mounted=mountEditor(container,{getPageLinks:getPageLinks || (() => projectPageLinks(session.project,{session})),authorSource,presence,retryRemote:refreshAfterDismiss,discardForRemote,document:base,title:current.title,initialTableId,initialViewId,editable:session.writable,actor:session.nickname||'',actorContact:smartProjectActorContact(session),readViewerContactId,onSave:save,autosave:true,beforeClose:canClose,onClose:()=>{disposed=true;stopDelayWatch();stopSaveObserver();contactReminderReceipts.clear();cloudRelations?.destroy();onClose();},onState:editorState,signatureLibraryKey,
   onAddressPickerDismiss:refreshAfterDismiss,onRichTextDismiss:refreshAfterDismiss,fieldTemplateStorageKey,checkFieldTemplateAccess,...notificationOptions,...wpsOptions,
   formPublication, buttonDelays, resolveRelationSource, resolveWpsRelationSource, listRelationSources, relationSourceUrl, wpsRelationSources:cloudRelations,
   getFlowSession: () => readRelationProject() ? session : undefined,
   smartImportTargetId: notificationSourceId, getSmartImportProject: () => {
    if(!session.writable||!readRelationProject())throw Error('工程会话或编辑权限已改变，请重新打开智能表格。');
    read();
    return session.project;
   },
   personInfoReader, getSavedPersonInfoDocument:savedPersonInfoDocument, resolveSavedPersonInfoSource,
   assertPrintButtonReadable:()=>{
    assertMediaReadable();
    if(origin.shared&&(!session.room?.token||session.blocked))throw Error('工程会话已失效，请重新加入工程。');
   },
   ...(autosaveRichText?{onSaveRichTextCell:saveRichTextCell}:{}),
   ...(uploadRichTextImage?{uploadRichTextImage}:{}),uploadAttachment:attachments.upload,listAttachmentAssets:attachments.listAssets,exportAttachments:attachments.exportFiles,
   workbookPreview:attachments.workbookPreview,documentPreview:attachments.documentPreview});
  cloudRelations?.refresh();
 }
 mount(initial);
 if(session.callbacks)stopSaveObserver=observePersistenceOutcomes(session,outcome=>{
  if(pending&&pending.requestId===outcome.opId&&matchesResourceSession(session,origin))
   pending.outcome={status:outcome.status,contactReminder:outcome.contactReminder};
 });
 function refresh(){
  if(disposed)return;
  mounted.refreshAttachmentAccess?.();
  let current,readError;try{current=read();}catch(error){readError=error;}
  checkEnterpriseTemplateIdentity?.();
  cloudRelations?.refresh();
  mounted.refreshPersonInfo?.();
  reconcileCellSave(current,readError);
  const editable=readError?false:session.writable;
  if(lastEditable!==editable){lastEditable=editable;mounted.setEditable?.(editable);}
  mounted.refreshViewer?.();
  if(readError||!isReminderSession())contactReminderReceipts.clear();
  else for(const [id,receipt] of contactReminderReceipts)if(receipt.cancelUntil<=Date.now())contactReminderReceipts.delete(id);
  // Reconciliation can replace an open editor before its local draft is recorded.
  const dialogOpen=mounted.hasOpenAddressPicker?.()||mounted.hasOpenRichText?.();
  if(!dialogOpen&&!cellSave&&!saving&&!mounted.isBusy?.())reconcilePending();
  if(readError){onMessage(readError.message,true);return;}
  mounted.setActor?.(session.nickname||'');
  mounted.setActorContact?.(smartProjectActorContact(session));
  if(lastTitle!==current.title){lastTitle=current.title;mounted.setTitle?.(current.title);}
  if(dialogOpen||cellSave||saving||mounted.isBusy?.()||pending)return;
  if(same(current.document,base)){mounted.showConflict?.('');refreshRelationSources(mounted.getDocument?.()??base);return;}
  if(shared&&mounted.receiveRemote){
   try{
    if(!mounted.receiveRemote(current.document))return;
    base=copy(current.document);
    mounted.showConflict?.('');onMessage('');
    refreshRelationSources(mounted.getDocument?.()??base);
   }catch(error){showConflict(error);}
   return;
  }
  if(mounted.isDirty()){onMessage('这份智能表格已有新的修改。你的草稿已保留；请先导出，再重新打开查看最新内容。',true);return;}
  const notificationFilter=mounted.openNotificationFilter?.();
  base=copy(current.document);mounted.destroy();mount(current);onMessage('');
  if(notificationFilter)mounted.openNotifications?.(notificationFilter);
  for(const contactReminder of contactReminderReceipts.values())mounted.acknowledge?.(base,{contactReminder});
 }
 return {pageId,resourceId,projectId:origin.projectId,container,sameSession:()=>matchesResourceSession(session,origin),refresh,
  isDirty:()=>!disposed&&!!mounted?.isDirty(),isBusy:()=>!disposed&&(!!cellSave||saving||pendingHere()||!!mounted?.isBusy?.()),
  async save(){if(cellSave)throw waitingError();return mounted.save();},
  canLeave(){if(disposed)return true;if(!canClose())return false;return !mounted.isDirty()||confirmLeave('智能表格有未保存的更改。离开会丢弃这些更改；如需保留，请取消后保存或导出。仍要离开吗？');},
  requestClose:()=>canClose()&&mounted.requestClose(),getDocument:()=>mounted.getDocument(),
  destroy(){if(disposed)return;disposed=true;stopDelayWatch();stopSaveObserver();contactReminderReceipts.clear();cloudRelations?.destroy();if(cellSave)finishCellSave(cellSave,closedError());mounted.destroy();},
 };
}
export function mountTypedSmartDocumentPage(container,options={}){return mountSmartDocumentHost(container,options);}
