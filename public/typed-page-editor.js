import {mountSpreadsheetEditor} from './spreadsheet-editor.js';
import {normalizeWorkbook} from './core/spreadsheet.js';
import {resolveTypedPage} from './core/typed-pages.js';
import {captureResourceSession,matchesResourceSession} from './resource-actions.js';
import {commitAutomation} from './automation-session.js';

const copy=value=>structuredClone(value);
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
/** Keep the dedicated editor mounted while typing, saving, or recovering a conflict. */
export function mountTypedSpreadsheetPage(container,{session,pageId,commit,mountEditor=mountSpreadsheetEditor,persist=(ops,sharedWorkbook)=>commitAutomation({session,ops,commit,sharedWorkbook}),onConvertToSmartTable,onClose=()=>{},onState=()=>{},onMessage=()=>{},confirmLeave=message=>window.confirm(message)}={}){
 const origin=captureResourceSession(session),initialPage=session.project?.pages.find(page=>page.id===pageId&&!page.archived);
 const source=resolveTypedPage(session.project,initialPage);
 if(source?.kind!=='spreadsheet')throw new Error('此页面不是电子表格页面。');
 const resourceId=source.resource.id;
 let base=copy(source.resource.workbook),mounted,disposed=false,saving=false,pending=null;
 const busyNotice='正在保存或导入，请等待完成后离开。';
 let blockedClose=false;
 const message=(text,error=false)=>{blockedClose=text===busyNotice;onMessage(text,error);};
 const live=()=>{
  if(!matchesResourceSession(session,origin))throw new Error('工程或工作空间已改变。当前表格草稿仍可导出。');
  const page=session.project?.pages.find(page=>page.id===pageId&&!page.archived);
  if(!page||page.kind!=='spreadsheet'||page.resourceId!==resourceId)throw new Error('表格页面或资料引用已改变。当前草稿仍可导出。');
  const resolved=resolveTypedPage(session.project,page);
  return {page,resource:resolved.resource};
 };
 const confirmed=()=>session.authoritative?.resources?.find(item=>item.id===resourceId)?.workbook;
 const pendingHere=()=>matchesResourceSession(session,origin)&&(!!pending||!!mounted?.hasPendingSave?.());
 function reconcilePending(){
  if(!pending||!pendingHere())return;
  if(same(confirmed(),pending.value)){
   base=copy(pending.value);mounted?.acknowledge?.(base);pending=null;message('已收到保存确认。');
  }else if(pending.requestId&&!session.pending?.some(item=>item.opId===pending.requestId)&&!['local-saving','saving','connecting','reconnecting'].includes(session.status)){
   pending=null;message('上次提交未获得确认，当前草稿已保留。请重试或导出。',true);
  }
 }
 async function save(value,{base:expected=base,replace=false}={}){
  if(disposed)throw new Error('表格页面已关闭。');
  const current=live();if(!session.writable)throw new Error('当前没有编辑权限，草稿可导出保存。');
  reconcilePending();if(saving||pendingHere())throw new Error('表格仍在等待保存确认，请勿重复提交。');
  if(!same(current.resource.workbook,expected))throw new Error('这份表格已被其他操作修改，请导出草稿后重新打开页面。');
  const workbook=normalizeWorkbook(value);
  if(same(workbook,expected)){base=copy(expected);message('');return {workbook:base};}
  saving=true;onState();
  try{
   const result=await persist([{kind:'resource:update',resourceId,patch:{workbook},expected:{workbook:copy(expected)}}],!replace);
   if(result.status!=='saved'){
    // The shared editor observes the exact operation, including any rebase
    // after timeout. Local repositories only expose their saved snapshot.
    if(!session.isShared||!result.requestId||!mounted?.hasPendingSave)pending={value:copy(workbook),requestId:result.requestId};
    throw Object.assign(new Error('保存仍在等待确认，当前草稿已保留；收到确认前不会重复提交。'),{requestId:result.requestId});
   }
   base=copy(result.workbook??workbook);message('');return {workbook:base};
  }finally{saving=false;onState();}
 }
 function canClose(){
  if(disposed)return true;
  if(saving||pendingHere()||mounted?.isBusy?.()){message(busyNotice,true);return false;}
  return true;
 }
 function mount(page){
  mounted=mountEditor(container,{session,resourceId,pageId,title:page.title,workbook:base,editable:session.writable,listResources:()=>matchesResourceSession(session,origin)?session.project?.resources||[]:[],resolveResource:id=>matchesResourceSession(session,origin)?session.project?.resources?.find(r=>r.id===id):null,onConvertToSmartTable,onSave:save,beforeClose:canClose,onClose:()=>{disposed=true;onClose();},
   onState(state){
    if(blockedClose&&!saving&&!pendingHere()&&!state?.busy)message('');
    onState(state);
   }});
 }
 mount(initialPage);
 function refresh(){
  if(disposed)return;
  // A page can be archived or retargeted while its source update is in flight.
  // Settle that captured update before an unavailable page disables editing.
  if(!saving&&!mounted.isBusy?.())reconcilePending();
  let current;
  try{current=live();}catch(error){mounted.setEditable?.(false);message(error.message,true);return;}
  mounted.setEditable?.(session.writable);mounted.setTitle?.(current.page.title);
  if(saving||mounted.isBusy?.())return;
  if(pendingHere())return;
  if(session.isShared&&mounted.refreshRemote){mounted.refreshRemote();return;}
  if(same(current.resource.workbook,base))return;
  if(mounted.isDirty()){
   message('这份表格已有新的修改。你的草稿已保留；请先导出，再重新打开页面查看最新内容。',true);return;
  }
  base=copy(current.resource.workbook);mounted.destroy();mount(current.page);message('');
 }
 return {
  pageId,resourceId,projectId:origin.projectId,container,
  sameSession:()=>matchesResourceSession(session,origin),
  refresh,
  isDirty:()=>!disposed&&!!mounted?.isDirty(),
  isBusy:()=>!disposed&&(saving||pendingHere()||!!mounted?.isBusy?.()),
  save:()=>mounted.save(),
  canLeave(){
   if(disposed)return true;
   if(!canClose())return false;
   return !mounted.isDirty()||confirmLeave('表格有未保存的更改。离开会丢弃这些更改；如需保留，请取消后保存或导出。仍要离开吗？');
  },
  destroy(){if(disposed)return;disposed=true;mounted.destroy();},
 };
}
