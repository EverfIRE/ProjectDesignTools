import {LIMITS,removeBoardItems} from './operations.js';
import {editedBoard,normalizeVisualBoard,VISUAL_BOARD_LIMITS} from './visual-board.js';
import {compactProject} from './resources.js';
import {normalizeParagraphAuthors} from './document-authors.js';

// Keep every device in the patch baseline. Display one representative per
// verified account, preferring this tab, then activity in the current view.
export function onlineMembers(devices, clientId) {
  if (!devices.some(peer => peer.memberId)) return devices;
  const self = devices.find(peer => peer.clientId === clientId);
  const score = peer => {
    if (peer === self) return 10;
    const here = self && peer.surface === self.surface && peer.pageId === self.pageId &&
      peer.docId === self.docId && peer.sourceKey === self.sourceKey && peer.resourceId === self.resourceId;
    return (here ? 4 : 0) + (peer.editing || peer.motion ? 2 : 0) + (peer.cursor ? 1 : 0);
  };
  const members = new Map();
  for (const peer of devices) {
    const key = peer.memberId || peer.clientId;
    const previous = members.get(key);
    if (!previous || score(peer) >= score(previous)) members.set(key, peer);
  }
  return [...members.values()];
}

export function applyPeerPatches(peers,patches){
  const latest=new Map(patches.map(([id,fields,removed])=>[id,{fields,removed}]));
  const result=peers.map(peer=>{
    const patch=latest.get(peer.clientId);
    if(!patch)return peer;
    latest.delete(peer.clientId);
    const next={...peer,...patch.fields};
    for(const key of patch.removed??[])delete next[key];
    return next;
  });
  if(latest.size)throw Error('缺少协作者列表');
  return result;
}

// Copy only branches that changed. Never mutate an authoritative snapshot,
// including when a subsequent validation or a local rebase fails.
function applyPatch(value,[kind,a,b,c],depth=0){
  if(depth>32)throw Error('更新层级过深');
  if(kind==='set')return a;
  if(kind==='splice'&&(typeof value==='string'?typeof c==='string':Array.isArray(value)&&Array.isArray(c))&&
     Number.isSafeInteger(a)&&Number.isSafeInteger(b)&&a>=0&&b>=0&&a+b<=value.length){
    return value.slice(0,a).concat(c,value.slice(a+b));
  }
  if(kind!=='fields'||!value||typeof value!=='object')throw Error('更新对象不匹配');
  const array=Array.isArray(value);
  const result=array?value.slice():{...value};
  for(const [key,patch] of a){
    const exists=Object.hasOwn(value,key);
    if(typeof key!=='string'||(!exists&&patch[0]!=='set')||
      (array&&(!exists||key==='length'||patch[0]==='remove')))throw Error('更新字段不匹配');
    if(patch[0]==='remove')delete result[key];
    else Object.defineProperty(result,key,{enumerable:true,configurable:true,writable:true,
      value:applyPatch(exists?value[key]:undefined,patch,depth+1)});
  }
  if(b!==undefined){
    if(array||b.length!==Object.keys(result).length||new Set(b).size!==b.length||
       b.some(key=>!Object.hasOwn(result,key)))throw Error('更新顺序不匹配');
    return Object.fromEntries(b.map(key=>[key,result[key]]));
  }
  return result;
}

export function applyProjectChanges(authoritative,changes){
  const {baseRevision,revision,updatedAt,name,home,homePatch}=changes;
  if(!authoritative||authoritative.revision!==baseRevision)throw Error('项目版本不连续');
  if(changes.live)return applyLiveChanges(authoritative,changes);
  const project=compactProject(authoritative);
  for(const key of ['pages','documents','resources']){
    const collection=changes[key];
    if(!collection)continue;
    const {order=project[key]?.map(item=>item.id)??[],items,patches=[]}=collection;
    if(order===null){delete project[key];continue;}
    const byId=new Map((project[key]??[]).map(item=>[item.id,item]));
    for(const item of items)byId.set(item.id,item);
    for(const [id,patch] of patches){
      const item=applyPatch(byId.get(id),patch);
      if(item?.id!==id)throw Error('更新目标不匹配');
      byId.set(id,item);
    }
    project[key]=order.map(id=>byId.get(id));
  }
  return {...project,revision,updatedAt,name,home:homePatch?applyPatch(project.home,homePatch):home??project.home};
}

// Encode ordinary text against a known revision, not a serialized project.
// String offsets are UTF-16 on both ends, like DOM selection offsets.
export function textSplice(before,after){
  if(after.startsWith(before))return [before.length,0,after.slice(before.length)];
  let i=0,j=0;
  const n=Math.min(before.length,after.length);
  while(i<n&&before.charCodeAt(i)===after.charCodeAt(i))i++;
  while(j<n-i&&before.charCodeAt(before.length-j-1)===after.charCodeAt(after.length-j-1))j++;
  return [i,before.length-i-j,after.slice(i,after.length-j)];
}

function spliceText(value,[start,count,insert]){
  if(typeof value!=='string'||typeof insert!=='string'||!Number.isSafeInteger(start)||!Number.isSafeInteger(count)||
    start<0||count<0||start+count>value.length)throw Error('文字位置与当前版本不符');
  return value.slice(0,start)+insert+value.slice(start+count);
}

function textField(project,pageId,blockId,field){
  const page=project.pages.find(p=>p.id===pageId&&!p.archived);
  const item=blockId===null?page:page?.blocks.find(b=>b.id===blockId);
  if(!item||blockId!==null&&item.resourceId||!(blockId===null?['title','summary'].includes(field):
    field==='content'&&['markdown','heading','callout','code'].includes(item.type)))return;
  return item[field];
}

export function compressTextEdit(project,op){
  if(!op||!['block:update','page:update'].includes(op.kind)||!op.expected||!op.patch||
    Object.keys(op.expected).length!==1||Object.keys(op.patch).length!==1||
    Object.keys(op).some(key=>!['kind','pageId','id','patch','expected'].includes(key)))return;
  const blockId=op.kind==='block:update'?op.id:null;
  const field=Object.keys(op.patch)[0],before=op.expected[field],after=op.patch[field];
  if(typeof before!=='string'||typeof after!=='string'||textField(project,op.pageId,blockId,field)!==before)return;
  return [op.pageId,blockId,field,...textSplice(before,after)];
}

export function expandTextEdit(project,edit){
  if(!Array.isArray(edit)||edit.length!==6)throw Error('文字修改参数不完整');
  const [pageId,blockId,field,...slice]=edit;
  const before=textField(project,pageId,blockId,field);
  const after=spliceText(before,slice);
  return {kind:blockId===null?'page:update':'block:update',pageId,...(blockId===null?{}:{id:blockId}),
    expected:{[field]:before},patch:{[field]:after}};
}

// Move the ID index to the new immutable array on append. A second
// branch from an earlier snapshot builds a fresh index independently.
const appendIndexes=new WeakMap();
function appendStrokes(original,elements){
  if(elements.length>VISUAL_BOARD_LIMITS.elements)throw Error('白板元素过多');
  const additions=normalizeVisualBoard({version:1,elements:elements.slice(original.length)}).elements;
  const ids=appendIndexes.get(original)??new Set(original.map(el=>el.id));
  appendIndexes.delete(original);
  for(const [offset,stroke] of additions.entries()){
    if(ids.has(stroke.id))throw Error('笔画 ID 重复');
    elements[original.length+offset]=stroke;
    ids.add(stroke.id);
  }
  appendIndexes.set(elements,ids);
  return {version:1,elements};
}

// Snapshots were validated on arrival. These updates cannot change bindings,
// structure or IDs. Validate the affected fields here so a small patch doesn't
// force hydration of unrelated tables and every historical stroke.
function applyLiveChanges(project,{live,revision,updatedAt}){
  const mismatch=()=>{throw Error('协作增量与本地内容不匹配');};
  if(!Number.isSafeInteger(revision)||revision<=project.revision||revision-project.revision>64||
    typeof updatedAt!=='string'||!Number.isFinite(Date.parse(updatedAt))||new Date(updatedAt).toISOString()!==updatedAt||
    !Array.isArray(live.pages)||!Array.isArray(live.boards))mismatch();
  const next={...project,revision,updatedAt};
  const copy=(collection,i,id,updatedBy,authors)=>{
    if(!Number.isSafeInteger(i)||!collection?.[i]||collection[i].id!==id||typeof updatedBy!=='string'||updatedBy.length>LIMITS.nickname)mismatch();
    const item={...collection[i],updatedAt,updatedBy};
    if(authors!==undefined){
      if(!Array.isArray(authors))mismatch();
      if(authors[0]==='remove'){
        if(authors.length!==1||!item.paragraphAuthors)mismatch();
        delete item.paragraphAuthors;
      }else item.paragraphAuthors=normalizeParagraphAuthors(applyPatch(item.paragraphAuthors,authors));
    }
    return collection[i]=item;
  };
  if(live.pages.length)next.pages=project.pages.slice();
  for(const [i,id,actor,fields,authors] of live.pages){
    const page=copy(next.pages,i,id,actor,authors);
    page.blocks=page.blocks.slice();
    for(const [key,...edit] of fields){
      if(key==='title'||key==='summary'){
        const string=spliceText(page[key],edit);
        if(key==='title'?(!string.trim()||string.length>LIMITS.pageTitle):string.length>1000)mismatch();
        page[key]=string;
      }
      else{
        const old=page.blocks[key];
        if(!Number.isSafeInteger(key)||!old||old.resourceId||!['markdown','heading','callout','code'].includes(old.type))mismatch();
        const content=spliceText(old.content,edit);
        if(content.length>LIMITS.pageContent)mismatch();
        page.blocks[key]={...old,content};
      }
    }
  }
  if(live.boards.length)next.resources=project.resources.slice();
  for(const [i,id,actor,edits,removed,authors] of live.boards){
    const resource=copy(next.resources,i,id,actor,authors);
    if(resource.type!=='visualBoard')mismatch();
    if(removed!==undefined&&!Array.isArray(removed))mismatch();
    const original=resource.board.elements;
    if(removed?.length&&!edits.length){
      resource.board=removeBoardItems(original,removed);
      continue;
    }
    const discard=removed?.length&&new Set(removed);
    const elements=discard?original.filter(el=>!discard.has(el.id)):original.slice();
    if(discard&&(discard.size!==removed.length||elements.length+discard.size!==original.length))mismatch();
    let structural=false,appendOnly=true;
    for(const [at,value,y] of edits){
      if(!Number.isSafeInteger(at)||at<0||at>elements.length)mismatch();
      const old=elements[at];
      if(y!==undefined){
        if(old?.kind!=='note'||!Number.isFinite(value)||!Number.isFinite(y)||
          Math.abs(value)>VISUAL_BOARD_LIMITS.coordinate||Math.abs(y)>VISUAL_BOARD_LIMITS.coordinate)mismatch();
        elements[at]={...old,x:value,y};
      }else{
        if(!value||typeof value.id!=='string'||old&&old.id!==value.id)mismatch();
        if(old||value.kind!=='stroke'||value.parentId!==undefined)appendOnly=false;
        structural=true;elements[at]=value;
      }
    }
    if(discard)resource.board=editedBoard(elements,new Map(original.map(el=>[el.id,el])));
    else if(!structural)resource.board={version:1,elements};
    else if(appendOnly)resource.board=appendStrokes(original,elements);
    else resource.board=editedBoard(elements,new Map(original.map(el=>[el.id,el])));
  }
  return next;
}

// Dragging one sticky note never needs to retransmit its text. The server
// retrieves it from the sender's exact revision and merges competing moves.
export function compressBoardMove(project,op){
  if(op?.kind!=='resource:board-edit'||op.expectedRevision!==project.revision||
    op.upsert?.length!==1||op.remove?.length!==0||Object.hasOwn(op,'order')||
    Object.keys(op).some(key=>!['kind','resourceId','expectedRevision','upsert','remove'].includes(key)))return;
  const note=op.upsert[0];
  if(note?.kind!=='note')return;
  const original=project.resources?.find(r=>r.id===op.resourceId)?.board?.elements.find(el=>el.id===note.id);
  if(!original||original.kind!=='note'||Object.keys(original).length!==Object.keys(note).length||
    !Number.isFinite(note.x)||!Number.isFinite(note.y)||
    Object.keys(original).some(key=>key!=='x'&&key!=='y'&&note[key]!==original[key]))return;
  return [op.resourceId,note.id,note.x,note.y];
}

export function expandBoardMove(project,move){
  if(!Array.isArray(move)||move.length!==4)throw Error('白板移动参数不完整');
  const [resourceId,id,x,y]=move;
  const note=project.resources?.find(r=>r.id===resourceId)?.board?.elements.find(el=>el.id===id);
  if(note?.kind!=='note'||!Number.isFinite(x)||!Number.isFinite(y))throw Error('白板移动对象或坐标无效');
  return {kind:'resource:board-edit',resourceId,expectedRevision:project.revision,remove:[],upsert:[{...note,x,y}]};
}
