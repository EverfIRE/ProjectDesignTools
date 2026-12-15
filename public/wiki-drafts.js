/** Recoverable per-field text drafts. Pending text is never discarded before acknowledgement. */
import {makeId} from './core/graph.js';
import {mergeText} from './collaboration.js';

const copy=value=>structuredClone(value);
export const draftKey=(pageId,blockId,field)=>`${pageId}:${blockId||'$page'}:${field}`;
export function captureField(drafts,project,target){const old=drafts[draftKey(target.pageId,target.blockId,target.field)];return {target:copy(target),base:copy(old?old.base:fieldValue(project,target))};}
export function recordFieldInput(drafts,field,value,project){
 const state=updateDraft(drafts,field.target,value,field.base),key=draftKey(field.target.pageId,field.target.blockId,field.target.field),d=state[key];
 if(d&&!d.pending&&JSON.stringify(fieldValue(project,d))!==JSON.stringify(d.base))d.conflict=true;
 return state;
}
export function fieldValue(project,draft){
 const page=project?.pages?.find(p=>p.id===draft.pageId);
 if(!page||page.archived)return undefined;
 const target=draft.blockId?page.blocks.find(b=>b.id===draft.blockId):page;
 return target?.[draft.field];
}
export function updateDraft(drafts,target,value,base){
 const state=copy(drafts),key=draftKey(target.pageId,target.blockId,target.field);
 const previous=state[key];
 state[key]={...target,blockId:target.blockId||null,version:makeId('field'),base:previous?previous.base:copy(base),value:copy(value),pending:previous?.pending||null,conflict:previous?.conflict||false};
 if(!state[key].pending&&!state[key].conflict&&JSON.stringify(state[key].base)===JSON.stringify(value))delete state[key];
 return state;
}
export function draftOperation(draft,project){
 if(fieldValue(project,draft)===undefined)throw new Error('原页面或内容块已删除，请将草稿另存为新的内容块。');
 const common={pageId:draft.pageId,patch:{[draft.field]:copy(draft.value)},expected:{[draft.field]:copy(draft.base)}};
 return draft.blockId?{kind:'block:update',pageId:draft.pageId,id:draft.blockId,patch:common.patch,expected:common.expected}:{kind:'page:update',...common};
}
export function fieldDraftSubmission(key,draft){
 return {key,version:draft.version,value:copy(draft.value),base:copy(draft.base)};
}
export function settleDrafts(drafts,outcome){
 const context=outcome.context;
 if(context?.kind==='wiki-fields')return context.entries.reduce((state,entry)=>settleDrafts(state,{...outcome,context:{...entry,kind:'wiki-field'}}),drafts);
 if(!['wiki-field','wiki-recovery-copy'].includes(context?.kind))return drafts;
 const state=copy(drafts),d=state[context.key];
 if(!d)return state;
 if(context.version&&context.kind==='wiki-field'&&d.pending?.version!==context.version)return state;
 if(context.version&&context.kind==='wiki-recovery-copy'&&d.version!==context.version)return state;
 if(outcome.status==='ack'){
   if(JSON.stringify(d.value)===JSON.stringify(context.value)&&(!context.version||d.version===context.version))delete state[context.key];
   else if(context.kind==='wiki-field'){d.base=copy(context.value);d.pending=null;d.conflict=false;}
 }else if(outcome.status==='rejected'){d.pending=null;d.conflict=true;}
 return state;
}
export function reconcileDrafts(drafts,project,pending=[],{shared=false}={}){
 let state=copy(drafts);
 const active=new Map(pending.flatMap(p=>p.context?.kind==='wiki-field'?[[p.context.key,p.context.version]]
  :p.context?.kind==='wiki-fields'?p.context.entries.map(e=>[e.key,e.version]):[]));
 for(const key of Object.keys(state)){
  const d=state[key];if(!d)continue;
  const current=fieldValue(project,d);
  if(shared&&!d.conflict&&['content','title','summary','caption','description','alt'].includes(d.field)){
   const previous=d.pending?d.pending.value:d.base;
   if(current!==previous&&[previous,current,d.value].every(v=>typeof v==='string')&&(!d.pending||active.get(key)===d.pending.version)){
    d.value=mergeText(previous,current,d.value);
    if(d.pending)d.pending.value=current;
    else d.base=current;
    if(!d.pending&&d.value===current){delete state[key];continue;}
   }
  }
  if(d.pending&&(!active.has(key)||active.get(key)!==d.pending.version)){
   if(JSON.stringify(current)===JSON.stringify(d.pending.value))state=settleDrafts(state,{status:'ack',context:{kind:'wiki-field',key,...d.pending}});
   else {d.pending=null;d.conflict=JSON.stringify(current)!==JSON.stringify(d.base);}
  }else if(!d.pending&&JSON.stringify(current)!==JSON.stringify(d.base))d.conflict=true;
 }
 return state;
}
