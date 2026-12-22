/** A home layout stays a draft until its matching server/local acknowledgement. */
import {makeId} from './core/graph.js';

const clone=value=>structuredClone(value);
// A confirmed snapshot can add author names after a save was queued. They
// belong to the server, not the editable layout used for conflict detection.
const layout=home=>home?.paragraphAuthors ? {...home,paragraphAuthors:undefined} : home;
const same=(a,b)=>JSON.stringify(layout(a))===JSON.stringify(layout(b));

export function findStagedHomeDocument(draft,docId){
 if(!docId||!draft?.value.modules.some(module=>module.block?.docId===docId))return null;
 return draft.resourceOperations?.find(operation=>operation.kind==='doc:add'&&operation.document.id===docId)?.document||null;
}

export function beginHomeDraft(projectId,home,saved=null,pending=[]){
 if(saved?.projectId===projectId&&saved.base&&saved.value){
  return reconcileHomeDraft(clone(saved),home,pending)||beginHomeDraft(projectId,home);
 }
 return {projectId,base:clone(home),value:clone(home),pending:null,conflict:false};
}
function hasHomeResourceNameEdits(draft){
 return Object.entries(draft.resourceSnapshots||{}).some(([id,snapshot])=>snapshot.nextName&&draft.value.modules.some(module=>module.block?.resourceId===id));
}
export function homeDraftDirty(draft){return !!draft&&(!same(draft.base,draft.value)||hasHomeResourceNameEdits(draft));}
/** Reconcile against a confirmed snapshot, never against an optimistic queue result. */
export function reconcileHomeDraft(draft,home,pending=[]){
 if(!draft)return null;
 const queued=pending.find(item=>item.context?.kind==='home-layout'&&item.context.projectId===draft.projectId
  &&(draft.pendingId?item.context.submissionId===draft.pendingId:same(item.context.value,draft.pending||draft.value)));
 if(queued)return {...draft,pending:clone(queued.context.value),pendingId:queued.context.submissionId};
 if(draft.pending&&same(home,draft.pending)){
  return settleHomeSave(draft,{status:'ack',context:{kind:'home-layout',projectId:draft.projectId,submissionId:draft.pendingId,value:draft.pending},project:{home}});
 }
 if((homeDraftDirty(draft)||draft.conflict)&&same(home,draft.value)&&!hasHomeResourceNameEdits(draft))return null;
 const {pendingId,...rest}=draft;
 if(!homeDraftDirty(draft))return {...rest,base:clone(home),value:clone(home),pending:null,conflict:false};
 return {...rest,pending:null,conflict:!same(home,draft.base)};
}
export function changeHomeDraft(draft,value){return {...draft,value:clone(value)};}
export function prepareHomeSave(draft){
 if(!draft)throw new Error('请先进入首页编辑。');
 if(draft.pending)throw new Error('首页正在保存，请稍候。');
 if(draft.conflict)throw new Error('首页存在修改冲突，请先处理。');
 const context={kind:'home-layout',projectId:draft.projectId,submissionId:makeId('home'),value:clone(draft.value)};
 return {draft:{...draft,pending:clone(draft.value),pendingId:context.submissionId},context,operation:{kind:'home:replace',home:clone(draft.value),expected:clone(draft.base)}};
}
export function settleHomeSave(draft,outcome){
 const context=outcome?.context;
 if(!draft||context?.kind!=='home-layout'||context.projectId!==draft.projectId)return draft;
 if(context.submissionId&&draft.pendingId!==context.submissionId)return draft;
 if(draft.pending&&!same(draft.pending,context.value))return draft;
 if(outcome.status==='ack'){
  if(same(draft.value,context.value))return null;
  return {...draft,base:clone(context.value),pending:null,pendingId:undefined,conflict:!!outcome.project?.home&&!same(outcome.project.home,context.value)};
 }
 if(outcome.status==='rejected')return {...draft,pending:null,pendingId:undefined,conflict:!!outcome.project?.home&&!same(outcome.project.home,draft.base)};
 return draft;
}
