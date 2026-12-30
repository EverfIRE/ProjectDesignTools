import {mergeSmartDocument} from './core/smart-document-merge.js';
import {sameBoardValue} from './core/board-edit.js';
import {BOARD_TEXT_FIELDS, boardTags, removeElements} from './core/visual-board.js';
import {tagKey} from './core/page-tags.js';
import {mergeSpreadsheetWorkbook} from './spreadsheet-merge.js';

// The server serializes writes. Project the local edits onto the latest
// acknowledged value, then submit with that exact value as the new precondition.
// Never relax API preconditions for arbitrary operations or whole replacements.
const equal = (a,b) => a === b || JSON.stringify(a) === JSON.stringify(b);
const byId = items => new Map(items.map(item => [item.id,item]));
const low = c => c >= 0xdc00 && c <= 0xdfff;

// Collect non-contiguous edits in base coordinates. The common (single
// keystroke) case allocates no character matrix. Bound the work for pastes.
export function textEdits(a,b) {
  if (a === b) return [];
  let start=0, end=a.length, tail=b.length;
  while (start<end && start<tail && a[start]===b[start]) start++;
  if (start && (low(a.charCodeAt(start))||low(b.charCodeAt(start)))) start--;
  while (end>start && tail>start && a[end-1]===b[tail-1]) { end--;tail--; }
  if (low(a.charCodeAt(end)) || low(b.charCodeAt(tail))) { end++;tail++; }
  const one = () => [{from:start,to:end,insert:b.slice(start,tail)}];
  if (end===start || tail===start) return one();
  if ((end-start)*(tail-start)>1000000) return sparseEdits(a,b,start,end,tail);
  const left=Array.from(a.slice(start,end)), right=Array.from(b.slice(start,tail));
  const stride=right.length+1, table=new Uint32Array((left.length+1)*stride);
  for (let i=left.length-1;i>=0;i--) for(let j=right.length-1;j>=0;j--) {
    const k=i*stride+j;
    table[k]=left[i]===right[j]?table[k+stride+1]+1:Math.max(table[k+stride],table[k+1]);
  }
  const edits=[];
  let change=null, pos=start;
  for(let i=0,j=0;i<left.length||j<right.length;) {
    if (left[i]===right[j]) {change=null;pos+=left[i++].length;j++;continue;}
    if (!change) edits.push(change={from:pos,to:pos,insert:''});
    const k=i*stride+j;
    if (j===right.length || (i<left.length && table[k+stride]>=table[k+1])) {
      pos+=left[i++].length;change.to=pos;
    } else change.insert+=right[j++];
  }
  return edits;
}

// Large independent changes often have an unchanged middle. Find a shared
// anchor near the middle in linear space, keeping recursion balanced.
function sparseEdits(a,b,start,end,tail) {
  const l=a.slice(start,end), r=b.slice(start,tail);
  if (l.length>=64 && r.length>=64) {
    for(const fraction of [0.5,0.25,0.75]) {
      let x=Math.floor(l.length*fraction)-8;
      if(low(l.charCodeAt(x)))x--;
      const anchor=l.slice(x,x+16),y=r.indexOf(anchor);
      if(y<0 || y!==r.lastIndexOf(anchor))continue;
      const before=textEdits(l.slice(0,x),r.slice(0,y));
      const after=textEdits(l.slice(x),r.slice(y));
      return [...before.map(e=>({...e,from:e.from+start,to:e.to+start})),
        ...after.map(e=>({...e,from:e.from+start+x,to:e.to+start+x}))];
    }
  }
  return [{from:start,to:end,insert:r}];
}

export function mapOffset(before,after,offset,affinity='right') {
  let delta=0;
  for (const e of textEdits(before,after)) {
    if(offset<e.from || (offset===e.from && affinity==='left'))break;
    if(offset<e.to)return e.from+delta+(affinity==='left'?0:e.insert.length);
    delta+=e.insert.length-(e.to-e.from);
  }
  return Math.max(0,Math.min(after.length,offset+delta));
}

export function updateTextControl(el,value) {
  if (el.value===value || typeof value!=='string') return;
  const before=el.value,start=el.selectionStart,end=el.selectionEnd,direction=el.selectionDirection;
  const top=el.scrollTop,left=el.scrollLeft;
  el.value=value;
  if(start!==null && start!==undefined){
    const head=mapOffset(before,value,start);
    const tail=start===end?head:mapOffset(before,value,end,'left');
    el.setSelectionRange(head,Math.max(head,tail),direction);
  }
  el.scrollTop=top;el.scrollLeft=left;
}

// Deletions address original characters only. Both users' inserted text
// survives, even if one has deleted the span containing the other's caret.
// Server order resolves two insertions at the same boundary.
export function mergeText(base,remote,local) {
  if (base===local || remote===local) return remote;
  if (base===remote) return local;
  // Same-boundary insertions retain commit order. Avoid repeatedly diffing
  // the entire paragraph while a group of writers appends to its tail.
  if (remote.startsWith(base)&&local.startsWith(base))return remote+local.slice(base.length);
  const edits=[...textEdits(base,remote),...textEdits(base,local)].sort((a,b)=>a.from-b.from);
  let at=0, result='', previous;
  for (const e of edits) {
    if (e.from>at) result+=base.slice(at,e.from);
    if(!previous||previous.from!==e.from||previous.to!==e.to||previous.insert!==e.insert)result+=e.insert;
    at=Math.max(at,e.to);previous=e;
  }
  return result+base.slice(at);
}

// Each endpoint includes its pin. A path has several mutually dependent
// controls; mixing halves of competing gestures could produce a third shape.
const linkGroups = [['from','sourcePort'], ['to','targetPort'], ['lineType','bend','waypoints','curveControls'],
  ['direction'], ['style'], ['stroke']];
function checkLinkChanges(base,remote,local) {
  for (const keys of linkGroups) {
    const differs = (a,b) => keys.some(key => !equal(a[key],b[key]));
    if (differs(base,remote) && differs(base,local) && differs(remote,local))
      throw Error('连线属性与协作者的修改冲突。可撤销本次修改以查看最新连线，或导出当前白板。');
  }
}
function checkRemoval(prior,current,id) {
  const before=prior.get(id), after=current.get(id);
  if (after && !sameBoardValue(before,after))
    throw Error('要删除的白板元素已被协作者修改，请先核对内容。');
}

// A connector can itself be the endpoint of another connector. Walk from
// changed edges back to every endpoint they still need, even if the eraser
// only touched a stroke. The visited set also bounds cyclic edge chains.
function protectedIds(prior,current,removedIds) {
  const required=new Set();
  for(const [id,el] of current){
    if((el.kind==='edge'||removedIds.has(id))&&!sameBoardValue(prior.get(id),el))required.add(id);
  }
  const skipped=new Set();
  for(const id of required){
    if(removedIds.has(id))skipped.add(id);
    const edge=current.get(id);
    if(edge?.kind==='edge'){
      required.add(edge.from);
      required.add(edge.to);
    }
  }
  return skipped;
}

export function protectedBoardRemovals(previousElements,updatedElements,removedIds) {
  if(!removedIds.size)return new Set();
  return protectedIds(byId(previousElements),byId(updatedElements),removedIds);
}

// A completed deletion includes auto-removed connectors in its diff. If its
// root is protected, keep those too, unless a second, unprotected deletion
// still needs to remove them. Only reconstruct cascades on actual conflicts.
function protectedPendingIds(prior,current,requested) {
  const skipped=protectedIds(prior,current,requested);
  if(!skipped.size||skipped.size===requested.size)return skipped;
  const elements=[...current.values()],unaffected=new Set();
  for(const item of removeElements(elements,skipped))if(requested.has(item.id))unaffected.add(item.id);
  for(const item of removeElements(elements,unaffected))if(requested.has(item.id))skipped.add(item.id);
  return skipped;
}

function mergeItem(base,remote,local) {
  if (!base) {
    if (remote && !sameBoardValue(remote,local)) throw Error('新元素编号重复，已保留本地修改。');
    return local;
  }
  // A move, resize or text edit is not an insertion. A tombstone wins
  // even if it arrived while the local pointer was still down.
  if (!remote) return null;
  if (sameBoardValue(local,base)) return remote;
  if (sameBoardValue(remote,base)||sameBoardValue(remote,local))return local;
  if (remote.kind!==base.kind || local.kind!==base.kind)throw Error('元素类型已改变。');
  if (base.kind === 'edge') checkLinkChanges(base,remote,local);
  if (base.kind==='note'||base.kind==='edge'||base.kind==='frame') {
    for(const key of BOARD_TEXT_FIELDS)
      if (base[key]!==remote[key] && base[key]!==local[key] && remote[key]!==local[key])
        throw Error('文字格式与协作者的修改冲突。可撤销本次修改以查看最新格式，或导出当前白板。');
  }
  const result={...remote};
  for(const key of new Set([...Object.keys(local),...Object.keys(base)])){
    if(equal(local[key],base[key])) continue;
    if (key === 'tags' && !equal(remote.tags,base.tags)) {
      // Apply only local additions/removals, even when undoing the last tag.
      const prior = (base.tags ?? []).map(tagKey), mine = local.tags ?? [];
      const tags = new Map((remote.tags ?? []).map(tag=>[tagKey(tag),tag]));
      for (const key of prior) if (!mine.some(tag=>tagKey(tag)===key)) tags.delete(key);
      for (const tag of mine) {
        const key = tagKey(tag);
        if (!prior.includes(key) && !tags.has(key)) tags.set(key,tag);
      }
      if (tags.size) result.tags=boardTags([...tags.values()]);
      else delete result.tags;
      continue;
    }
    if(base.kind === 'edge' && key === 'label'){
      const label=mergeText(base.label ?? '',remote.label ?? '',local.label ?? '');
      if(label || Object.hasOwn(local,key))result.label=label;
      else delete result.label;
      continue;
    }
    if(!Object.hasOwn(local,key)) {delete result[key];continue;}
    if (['text','title','label'].includes(key) && [base[key],remote[key],local[key]].every(v=>typeof v==='string'))
      result[key]=mergeText(base[key],remote[key],local[key]);
    else if (['x','y'].includes(key) && [base[key],remote[key],local[key]].every(Number.isFinite))
      result[key]=remote[key]+local[key]-base[key];
    else result[key]=local[key];
  }
  return result;
}

export function mergeBoard(base,remote,local,{onSkippedRemoval}={}) {
  if (sameBoardValue(base,local)||sameBoardValue(remote,local))return remote;
  if (sameBoardValue(base,remote))return local;
  const prior=byId(base.elements), next=byId(remote.elements), mine=byId(local.elements);
  const requested=new Set();
  for(const id of prior.keys())if(!mine.has(id))requested.add(id);
  const protectedItems=onSkippedRemoval&&requested.size?protectedPendingIds(prior,next,requested):null;
  const removed=new Set();
  for(const id of requested){
    if(protectedItems?.has(id)){
      onSkippedRemoval(id);
      continue;
    }
    checkRemoval(prior,next,id);
    if(!next.has(id))removed.add(id);
    next.delete(id);
  }
  for(const [id,element] of mine){
    const merged=mergeItem(prior.get(id),next.get(id),element);
    if(merged)next.set(id,merged);
    else removed.add(id);
  }
  // Newly drawn connectors can lose an endpoint, and moving an item may
  // have placed it in a frame that was just deleted. Preserve the rest.
  if(removed.size){
    const retained=removeElements([...next.values()],removed);
    next.clear();
    for(const item of retained)next.set(item.id,item);
  }
  for (const el of next.values()) if (el.kind === 'edge' && (!next.has(el.from)||!next.has(el.to)))
    throw Error('连线所连接的元素已被移除，请核对后重试。');
  const originalOrder=[...prior.keys()].filter(id=>mine.has(id));
  const myOrder=[...mine.keys()].filter(id=>prior.has(id));
  if (!equal(originalOrder,myOrder)){
    const ordered=[...mine.keys()].filter(id=>next.has(id));
    const extras=[...next.keys()].filter(id=>!mine.has(id));
    return {version:1,elements:[...ordered,...extras].map(id=>next.get(id))};
  }
  return {version:1,elements:[...next.values()]};
}

export function captureBoardEdit(project,op) {
  const ids=new Set([...op.remove,...op.upsert.map(e=>e.id)]);
  return project.resources.find(r=>r.id===op.resourceId).board.elements.filter(e=>ids.has(e.id));
}

export function rebaseShared(project,item) {
  if (item.ops.length!==1) return item;
  const op=item.ops[0], context=item.context;
  // Only opt-in editor saves are transformed. A changed reference, a deleted
  // target or any extra expected fields still go through strict validation.
  if((context?.sharedWorkbook||context?.sharedSmartTable)&&['resource:update','block:update'].includes(op.kind)){
    const key=context.sharedWorkbook?'workbook':'smartTable';
    const base=op.expected?.[key],local=op.patch?.[key];
    const target=op.kind==='resource:update'?project.resources?.find(r=>r.id===op.resourceId)
      :project.pages.find(p=>p.id===op.pageId&&!p.archived)?.blocks.find(b=>b.id===op.id);
    const remote=target?.[key];
    if(!base||!local||!remote||Object.keys(op.patch).length!==1||equal(remote,base))return item;
    const merged=key==='workbook'?mergeSpreadsheetWorkbook(base,local,remote):mergeSmartDocument(base,remote,local);
    return {...item,ops:[{...op,expected:{...op.expected,[key]:remote},patch:{[key]:merged}}]};
  }
  if(context?.sharedText && ['block:update','page:update'].includes(op.kind)){
    const page=project.pages.find(p=>p.id===op.pageId&&!p.archived);
    const target=op.kind==='page:update'?page:page?.blocks.find(b=>b.id===op.id);
    const [key]=Object.keys(op.patch);
    if(!['content','title','summary','caption','description','alt'].includes(key)||!target)return item;
    const base=op.expected?.[key],remote=target[key],local=op.patch[key];
    if (base===remote||![base,remote,local].every(v=>typeof v==='string'))return item;
    const value=mergeText(base,remote,local);
    return {...item,context:{...context,base:remote,value},ops:[{...op,patch:{...op.patch,[key]:value},expected:{...op.expected,[key]:remote}}]};
  }
  if(context?.sharedGraph && op.expected){
    const doc=project.documents.find(d=>d.id===op.docId),graph=doc?.graph;
    if(!graph)return item;
    if(op.kind==='nodes:move'){
      const nodes=byId(graph.nodes),previous=byId(op.expected);
      if(!op.positions.every(p=>nodes.has(p.id)&&previous.has(p.id)))return item;
      const expected=op.positions.map(({id})=>({id,x:nodes.get(id).x,y:nodes.get(id).y}));
      if(equal(expected,op.expected))return item;
      const positions=op.positions.map(({id,x,y})=>({id,x:x+nodes.get(id).x-previous.get(id).x,y:y+nodes.get(id).y-previous.get(id).y}));
      return {...item,ops:[{...op,positions,expected}]};
    }
    if(['doc:update','node:update','edge:update','group:update'].includes(op.kind) &&
        Object.keys(op.expected).length===1 && Object.keys(op.patch).length===1){
      const key=op.kind==='doc:update'?'name':'label';
      const target=key==='name'?doc:(op.kind==='node:update'?graph.nodes:op.kind==='group:update'?graph.groups:graph.edges).find(n=>n.id===op.id);
      const base=op.expected[key],local=op.patch[key],remote=target?.[key];
      if(base===remote||![base,local,remote].every(v=>typeof v==='string'))return item;
      return {...item,ops:[{...op,expected:{[key]:remote},patch:{[key]:mergeText(base,remote,local)}}]};
    }
  }
  if (context?.sharedBoard && op.kind==='resource:board-edit' && item.boardBefore && project.revision!==op.expectedRevision){
    const resource=project.resources?.find(r=>r.id===op.resourceId);
    if(!resource?.board)return item;
    const previous=byId(item.boardBefore),current=byId(resource.board.elements);
    const upsert=op.upsert.map(el=>mergeItem(previous.get(el.id),current.get(el.id),el)).filter(Boolean);
    const remove=op.remove.filter(id=>current.has(id));
    for (const id of remove) checkRemoval(previous,current,id);
    const next={...op,expectedRevision:project.revision,upsert,remove};
    if(op.order){
      const ids=new Set(current.keys());
      for(const id of remove)ids.delete(id);
      for(const el of upsert)ids.add(el.id);
      next.order=[...op.order.filter(id=>ids.delete(id)),...ids];
    }
    return {...item,boardBefore:captureBoardEdit(project,next),ops:[next]};
  }
  return item;
}
