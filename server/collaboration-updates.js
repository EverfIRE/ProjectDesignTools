import {textSplice} from '../public/core/collaboration-updates.js';
import {isDeepStrictEqual} from 'node:util';

// Only compare authenticated, normalized peer states. Deleted location fields
// must be explicit when someone leaves a cell, stops typing or finishes a drag.
export function peerPatch(previous,peer){
  const fields={},removed=[];
  for(const key of Object.keys(peer)){
    if(!isDeepStrictEqual(previous[key],peer[key]))fields[key]=peer[key];
  }
  for(const key of Object.keys(previous))if(!Object.hasOwn(peer,key))removed.push(key);
  if(removed.length)return [peer.clientId,fields,removed];
  if(Object.keys(fields).length)return [peer.clientId,fields];
}

const maxDelta=1024*1024;
const object=value=>value!==null&&typeof value==='object';
// Conflict guards compare normalized JSON, including insertion order of keys.
const sameJSON=(a,b)=>a===b||object(a)&&object(b)&&JSON.stringify(a)===JSON.stringify(b);

// A tree of field changes, relative to exactly one committed revision.
// Compare structured values rather than offsets into serialized JSON, since
// client hydration and validation can change the order of object properties.
function difference(before,after,budget,depth){
  if(before===after)return;
  if(--budget.visits<0||depth>32){budget.visits=-1;return;}
  if(typeof before==='string'&&typeof after==='string'&&after.length>128){
    let start=0,end=0;
    const length=Math.min(before.length,after.length);
    while(start<length&&before[start]===after[start])start++;
    while(end<length-start&&before[before.length-end-1]===after[after.length-end-1])end++;
    return ['splice',start,before.length-start-end,after.slice(start,after.length-end)];
  }
  if(!object(before)||!object(after)||Array.isArray(before)!==Array.isArray(after))return ['set',after];
  if(Array.isArray(before)&&before.length!==after.length){
    let start=0,end=0;
    const length=Math.min(before.length,after.length);
    while(start<length&&sameJSON(before[start],after[start]))start++;
    while(end<length-start&&sameJSON(before[before.length-end-1],after[after.length-end-1]))end++;
    return ['splice',start,before.length-start-end,after.slice(start,after.length-end)];
  }
  const entries=[],array=Array.isArray(after);
  const nextKeys=Object.keys(after);
  let reordered=false;
  if(!array){
    let index=0;
    for(const key of Object.keys(before)){
      if(!Object.hasOwn(after,key))entries.push([key,['remove']]);
      else if(nextKeys[index++]!==key)reordered=true;
      if(entries.length>128){budget.visits=-1;return;}
    }
  }
  for(const key of nextKeys){
    // Skip unchanged subtrees (especially thousands of points per stroke)
    // without building a patch node for every number in a large board.
    if(array&&before.length>=16&&sameJSON(before[key],after[key]))continue;
    const change=Object.hasOwn(before,key)?difference(before[key],after[key],budget,depth+1):['set',after[key]];
    if(change)entries.push([key,change]);
    if(budget.visits<0||entries.length>128){budget.visits=-1;return;}
  }
  if(reordered)return ['fields',entries,nextKeys];
  if(entries.length)return ['fields',entries];
}

function smallerPatch(before,after,size){
  if(!before||size<1024)return;
  const budget={visits:100000};
  const patch=difference(before,after,budget,0);
  if(budget.visits>=0&&patch&&JSON.stringify(patch).length+64<size)return patch;
}

function encode(changes){
  const text=JSON.stringify(changes);
  return Buffer.byteLength(text)<=maxDelta?text:undefined;
}

// A batch may contain edits by several people. Use the committed field map,
// never the page's last editor, and avoid resending every unchanged paragraph.
function authorPatch(before,after){
  if(before===after)return;
  if(after===undefined)return ['remove'];
  const budget={visits:100000};
  const patch=difference(before,after,budget,0);
  return budget.visits<0?['set',after]:patch;
}

// Encode at most once per negotiated format, independent of room size.
export function projectUpdates(before,after,{whole,patches}){
  // Rule changes are rare. Send an authoritative snapshot, also on removal.
  if(JSON.stringify(before.aiRules)!==JSON.stringify(after.aiRules))return {};
  const header={baseRevision:before.revision,revision:after.revision,updatedAt:after.updatedAt,name:after.name};
  const changes={...header},incremental={...header};
  for(const key of ['pages','documents','resources']){
    const old=new Map((before[key]??[]).map(item=>[item.id,item]));
    const order=after[key]?.map(item=>item.id)??null;
    const initial=before[key]?.map(item=>item.id)??null;
    const layout=JSON.stringify(order)===JSON.stringify(initial)?{}:{order};
    const items=[],replacements=[],edits=[];
    for(const item of after[key]??[]){
      const previous=old.get(item.id);
      if(previous===item)continue;
      const text=JSON.stringify(item);
      if(text===JSON.stringify(previous))continue;
      items.push(item);
      if(!patches)continue;
      const patch=smallerPatch(previous,item,text.length);
      if(patch)edits.push([item.id,patch]);
      else replacements.push(item);
    }
    if('order' in layout||items.length){
      changes[key]={...layout,items};
      incremental[key]={...layout,items:replacements,...(edits.length?{patches:edits}:{})};
    }
  }
  const home=JSON.stringify(after.home);
  if(home!==JSON.stringify(before.home)){
    changes.home=after.home;
    const patch=patches&&smallerPatch(before.home,after.home,home.length);
    if(patch)incremental.homePatch=patch;
    else incremental.home=after.home;
  }
  return {whole:whole?encode(changes):undefined,patches:patches?encode(incremental):undefined};
}

// A live group can only change text, edit stamps and board elements. Diff
// the immutable staged objects by identity and read values from the validated
// result. Older clients and reorders still use the general patch codec.
export function liveChanges(before,after,canRemove){
  const pages=[],boards=[];
  for(const [i,page] of after.pages.entries()){
    const old=before.pages[i];
    if(old===page)continue;
    const saved=after.pages[i],fields=[];
    for(const key of ['title','summary']){
      if(page[key]!==old[key])fields.push([key,...textSplice(old[key],saved[key])]);
    }
    if(page.blocks!==old.blocks)for(let j=0;j<page.blocks.length;j++){
      if(old.blocks[j]!==page.blocks[j])fields.push([j,...textSplice(old.blocks[j].content,saved.blocks[j].content)]);
    }
    const entry=[i,saved.id,saved.updatedBy,fields];
    const authors=authorPatch(old.paragraphAuthors,saved.paragraphAuthors);
    if(authors)entry.push(authors);
    pages.push(entry);
  }
  for(const [i,resource] of (after.resources??[]).entries()){
    const old=before.resources[i];
    if(old===resource)continue;
    const saved=after.resources[i],edits=[];
    let prev=old.board.elements;
    const next=resource.board.elements;
    let removed;
    if(next.length<prev.length){
      if(!canRemove?.())return;
      const ids=new Set(next.map(item=>item.id));
      removed=[];
      prev=prev.filter(item=>{
        if(ids.has(item.id))return true;
        removed.push(item.id);return false;
      });
    }
    for(let j=0;j<next.length;j++){
      if(next[j]===prev[j])continue;
      const value=saved.board.elements[j];
      if(prev[j]){
        const orig=prev[j];
        if(orig.id!==value.id)return;
        if(orig.kind==='note'&&Object.keys(orig).length===Object.keys(value).length&&
          Object.keys(orig).every(k=>k==='x'||k==='y'||orig[k]===value[k])){
          edits.push([j,value.x,value.y]);
          continue;
        }
      }
      edits.push([j,value]);
    }
    const entry=[i,saved.id,saved.updatedBy,edits];
    const authors=authorPatch(old.paragraphAuthors,saved.paragraphAuthors);
    // Preserve the existing removal slot for clients predating author labels.
    if(removed||authors)entry.push(removed??[]);
    if(authors)entry.push(authors);
    boards.push(entry);
  }
  return encode({baseRevision:before.revision,revision:after.revision,updatedAt:after.updatedAt,live:{pages,boards}});
}
