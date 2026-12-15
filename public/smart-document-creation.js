import {normalizeSmartDocument} from './core/smart-document.js';
import {createResource} from './core/resources.js';
import {createTypedPageOperations} from './core/typed-pages.js';
import {captureResourceSession,matchesResourceSession} from './resource-actions.js';
import {commitAutomation} from './automation-session.js';

const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const syncing=new Set(['local-saving','saving','connecting','reconnecting']);
function pendingError(){return Object.assign(new Error('上一次转换仍在等待保存确认，预览已保留；请检查保存结果，不要重复创建。'),{code:'SAVE_PENDING'});}

/** A conversion dialog owns one stable creation plan across timeout and retry. */
export function createSmartDocumentCreator({session,commit,persist=ops=>commitAutomation({session,ops,commit})}={}){
 const origin=captureResourceSession(session);let plan=null,busy=false;
 const confirmed=()=>{
  const resource=session.authoritative?.resources?.find(item=>item.id===plan.resource.id),page=session.authoritative?.pages?.find(item=>item.id===plan.page.id);
  return resource?.type==='smartTable'&&resource.name===plan.resource.name&&same(resource.smartTable,plan.resource.smartTable)&&page?.kind==='smartTable'&&page.resourceId===resource.id&&page.title===plan.page.title;
 };
 return async({document,title})=>{
  if(!matchesResourceSession(session,origin))throw new Error('工程或工作空间已改变，原转换预览已保留，请在原工程确认保存结果。');
  if(!session.writable)throw new Error('当前没有编辑权限，转换预览已保留。');
  const normalized=normalizeSmartDocument(document),name=String(title||'智能表格').slice(0,120),signature=JSON.stringify({document:normalized,title:name});
  if(busy)throw pendingError();
  if(plan&&confirmed())plan.status='saved';
  if(plan&&signature!==plan.signature){
   if(plan.status==='saved')throw Object.assign(new Error(`原转换已创建“${plan.resource.name}”。当前预览有新修改，请先关闭窗口，再开始另一份转换。`),{code:'ALREADY_CREATED'});
   if(plan.status==='pending')throw pendingError();
   plan=null;
  }
  if(plan?.status==='saved')return {status:'saved',resource:plan.resource,page:plan.page};
  if(plan?.status==='pending'){
   if(session.pending?.some(item=>item.opId===plan.requestId)||syncing.has(session.status)||session.project?.resources?.some(item=>item.id===plan.resource.id)||session.project?.pages?.some(item=>item.id===plan.page.id))throw pendingError();
   // A settled queue without either source has rejected the original atomic batch.
   // Retry exactly those IDs, so a delayed server result cannot create a duplicate.
   plan.status='rejected';
  }
  if(!plan){
   const resource=createResource('smartTable',{name,smartTable:normalized}),planned=createTypedPageOperations('smartTable',name,{resourceId:resource.id,icon:'▦'}, {...session.project,resources:[...(session.project.resources||[]),resource]});
   plan={resource,page:planned.page,operations:[{kind:'resource:add',resource},...planned.operations],signature,status:'ready',requestId:''};
  }
  busy=true;
  try{
   const result=await persist(plan.operations);
   if(result.status!=='saved'){plan.status='pending';plan.requestId=result.requestId;throw pendingError();}
   plan.status='saved';return {...result,resource:plan.resource,page:plan.page};
  }catch(error){if(error.code!=='SAVE_PENDING')plan.status='rejected';throw error;}
  finally{busy=false;}
 };
}
