import {rebaseShared} from './collaboration.js';
import {applyOperations, LIMITS} from './core/operations.js';
import {RESOURCE_PAYLOAD_FIELDS} from './core/resources.js';

const collections = ['pages','resources','documents'];
const equal = (left,right) => JSON.stringify(left) === JSON.stringify(right);
const skip = new Set(['history:apply','page:store','page:unstore','page:purge','trash:empty']);
const maxEntries = 30;

function compactBlock(block) {
  if(!block?.resourceId)return block;
  const { ...value }=block;
  for(const key of RESOURCE_PAYLOAD_FIELDS[block.type]||[])delete value[key];
  return value;
}
function editablePart(key,source) {
  if(!source)return null;
  const {paragraphAuthors,...item}=source;
  if(key==='pages'){
    const {updatedAt,updatedBy,...value}=item;
    return {...value,blocks:value.blocks.map(compactBlock)};
  }
  if(key==='resources'){
    const {updatedAt,updatedBy,...value}=item;
    return value;
  }
  return item;
}
const editableHome = ({paragraphAuthors,...home}) => ({...home,modules:home.modules.map(module=>module.block?{...module,block:compactBlock(module.block)}:module)});

function difference(before,after) {
  const previous={},next={};
  for(const key of collections){
    const a=new Map((before[key]||[]).map(item=>[item.id,editablePart(key,item)]));
    const b=new Map((after[key]||[]).map(item=>[item.id,editablePart(key,item)]));
    for(const id of new Set([...a.keys(),...b.keys()])){
      const left=a.get(id)??null,right=b.get(id)??null;
      if(equal(left,right))continue;
      (previous[key]??=[]).push({id,value:left});
      (next[key]??=[]).push({id,value:right});
    }
  }
  if(before.name!==after.name){previous.name=before.name;next.name=after.name;}
  const base=editableHome(before.home),home=editableHome(after.home);
  if(!equal(base,home)){previous.home=base;next.home=home;}
  return {before:previous,after:next};
}

export function createProjectEditHistory() {
  const past=[],future=[],pending=new Map();
  const instance=globalThis.crypto?.randomUUID?.()??Date.now().toString(36)+Math.random().toString(36).slice(2);
  let identity='',sequence=0,travel=null,bytes=0;
  function scope(key) {
    if(key===identity)return;
    identity=key;past.length=future.length=0;pending.clear();travel=null;bytes=0;
  }
  function track(ops,before,after,context,key) {
    scope(key);
    if(ops.some(op=>skip.has(op.kind))||context?.historyTravelId||context?.sharedBoard)return context;
    // Shared text has its own inverse. Restoring a full page here could
    // overwrite work in another block or lose a collaborator's new suffix.
    if(context?.sharedText&&ops.length===1&&typeof context.value==='string'&&typeof context.base==='string'){
      const op=ops[0],id=instance+':'+ ++sequence;
      const inverse={...op,patch:op.expected,expected:op.patch};
      pending.set(id,{inverse,size:new TextEncoder().encode(JSON.stringify(inverse)).byteLength});
      return {...context,editHistoryId:id};
    }
    const entry=difference(before,after);
    if(!Object.keys(entry.before).length)return context;
    const size=new TextEncoder().encode(JSON.stringify(entry)).byteLength;
    const id=`${instance}:${++sequence}`;
    // A transaction too large to reverse must not let an older operation appear newer.
    pending.set(id,{entry,size});
    return {...context,editHistoryId:id};
  }
  function outcome(value) {
    if(travel&&value.context?.historyTravelId===travel.id){finish(travel,value.status==='ack');return;}
    const id=value.context?.editHistoryId,record=pending.get(id);
    if(!record)return;
    pending.delete(id);
    if(value.status!=='ack')return;
    future.length=0;
    if(record.size>LIMITS.operationBytes*2){past.length=0;bytes=0;return;}
    past.push(record);bytes+=record.size;
    while(past.length>maxEntries||bytes>LIMITS.projectBytes*2)bytes-=past.shift().size;
  }
  function plan(project,redo,key) {
    scope(key);
    const record=(redo?future:past).at(-1);
    if(!record)return null;
    if(pending.size||travel)throw new Error('请等待当前修改保存后再撤销或重做');
    if(record.inverse){
      const context={kind:'wiki-field',sharedText:true};
      const {ops}=rebaseShared(project,{ops:[record.inverse],context});
      applyOperations(project,ops);
      travel={id:instance+':'+ ++sequence,record,redo,ops,sharedText:true};
      return travel;
    }
    const expected=record.entry[redo?'before':'after'],changes=record.entry[redo?'after':'before'];
    for(const name of collections){
      for(const {id,value} of expected[name]||[]){
        if(!equal(editablePart(name,(project[name]||[]).find(item=>item.id===id)),value))throw new Error('原内容已被其他修改更新，已保留最新版本');
      }
    }
    if(Object.hasOwn(expected,'home')&&!equal(expected.home,editableHome(project.home)))throw new Error('首页已更新，已保留最新版本');
    if(Object.hasOwn(expected,'name')&&project.name!==expected.name)throw new Error('工程名称已更新');
    const ops=[{kind:'history:apply',expectedRevision:project.revision,changes}];
    // A newly created page becomes archived when undone. Capture that state
    // so redo restores the original page ID and does not recreate its data.
    const after=applyOperations(project,ops);
    const applied=difference(project,after);
    const reversed=redo?applied:{before:applied.after,after:applied.before};
    travel={id:`${instance}:${++sequence}`,record,redo,reversed,ops};
    return travel;
  }
  function finish(plan,saved) {
    if(travel!==plan)return;
    travel=null;
    if(!saved)return;
    const {record,redo,reversed}=plan;
    (redo?future:past).pop();
    bytes+=redo?record.size:-record.size;
    if(record.inverse){
      const [op]=plan.ops;
      (redo?past:future).push({...record,inverse:{...op,patch:op.expected,expected:op.patch}});
      return;
    }
    if(Object.keys(reversed.before).length)(redo?past:future).push({...record,entry:reversed});
  }
  return {scope,track,outcome,plan,finish,canUndo:()=>past.length>0,canRedo:()=>future.length>0};
}

