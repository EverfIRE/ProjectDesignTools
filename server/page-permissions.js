import {isDeepStrictEqual as equal} from 'node:util';
import {createDefaultHome} from '../public/core/home.js';
import {unpackPage} from '../public/core/document-archive.js';
import {projectMediaIds} from '../public/core/embedded-media.js';
import {levels} from './wps-policy.js';

export const permissionFor=(scope,id)=>scope?.pages?.[id]??scope?.base??'deny';
export const atLeast=(level,minimum)=>levels.indexOf(level)>=levels.indexOf(minimum);
const refs=(page,key)=>{
  const blocks=page.vault?unpackPage(page).blocks:page.blocks;
  return new Set([page[key],...blocks.map(block=>block[key])].filter(Boolean));
};
const collections=[['resources','resourceId'],['documents','docId']];
const blankDocument={id:'d_page_preview',name:'空白画布',mode:'graph',source:'',graph:{direction:'LR',nodes:[],edges:[],groups:[]}};

// A page grant exposes only its referenced originals. No other project content
// (including the custom home, hidden ancestors or unreferenced files) is sent.
export function visibleProject(project,scope,minimum='reader'){
  if(!scope)return project;
  const pages=project.pages.filter(p=>atLeast(permissionFor(scope,p.id),minimum));
  if(pages.length===project.pages.length&&atLeast(scope.base,minimum))return project;
  const ids=new Set(pages.map(p=>p.id));
  const result={...project,home:createDefaultHome(),pages:pages.map(p=>p.parentId&&!ids.has(p.parentId)?{...p,parentId:null}:p)};
  delete result.aiRules;
  for(const [collection,key] of collections){
    const used=new Set(pages.flatMap(p=>[...refs(p,key)]));
    result[collection]=(project[collection]??[]).filter(item=>used.has(item.id));
  }
  if(!result.documents.length)result.documents=[blankDocument];
  return result;
}
export function assetAllowed(project,scope,id,minimum='reader'){
  const view=visibleProject(project,scope,minimum);
  return view===project||projectMediaIds(view).has(id);
}
function changed(before,after){
  const values=new Map((before??[]).map(item=>[item.id,item])),ids=new Set();
  for(const item of after??[]){
    if(!equal(item,values.get(item.id)))ids.add(item.id);
    values.delete(item.id);
  }
  return new Set([...ids,...values.keys()]);
}
const structure=['parentId','order','archived','createdAt','kind','docId','resourceId'];
export function checkPageChanges(scope,before,after,RequestError,ops=[]){
  if(!scope||scope.base==='manager'&&!Object.keys(scope.pages).length)return;
  const deny=()=>{throw new RequestError(403,'PAGE_PERMISSION_REQUIRED','可编辑仅允许修改当前页面内容。调整层级、删除或修改其他页面需相应的管理权限。');};
  const moves=ops.filter(op=>['page:move','page:store'].includes(op.kind));
  if(moves.some(op=>permissionFor(scope,op.pageId)!=='manager'))deny();
  const view=visibleProject(before,scope);
  if((scope.base!=='manager'||view!==before)&&(before.name!==after.name||!equal(before.home,after.home)))deny();
  const edits=new Set();
  const mark=page=>{
    const level=permissionFor(scope,page.id);
    if(level==='manager')return;
    if(level!=='editor'||page.archived)deny();
    edits.add(page.id);
  };
  for(const id of changed(before.pages,after.pages)){
    const old=before.pages.find(p=>p.id===id),next=after.pages.find(p=>p.id===id);
    // A permitted move renumbers its siblings, even when those pages are read-only.
    if(old&&next&&moves.length&&moves.length===ops.length&&
      !moves.some(op=>op.pageId===id)&&equal({...old,order:next.order,updatedAt:next.updatedAt,updatedBy:next.updatedBy},next))continue;
    if(!old||!next||structure.some(key=>old[key]!==next[key])){
      if(permissionFor(scope,id)!=='manager'||(!old&&scope.base!=='manager'))deny();
      if(next?.parentId&&next.parentId!==old?.parentId&&permissionFor(scope,next.parentId)!=='manager')deny();
    }else mark(old);
  }
  for(const [collection,key] of collections){
    const touched=changed(before[collection],after[collection]);
    for(const id of touched){
      const original=before[collection]?.some(item=>item.id===id);
      if(original&&!after[collection]?.some(item=>item.id===id)&&scope.base!=='manager')deny();
      const linked=[...before.pages,...after.pages].filter(page=>refs(page,key).has(id));
      if(!linked.length&&scope.base!=='manager'){
        // Legacy standalone tables/graphs are content surfaces in their own right.
        if(!original||scope.base!=='editor'||view!==before)deny();
        edits.add(collection+':'+id);
      }
      for(const page of linked)mark(page);
    }
    if(view!==before){
      const allowed=new Set(view[collection].map(item=>item.id));
      const hidden=new Set((before[collection]??[]).filter(item=>!allowed.has(item.id)).map(item=>item.id));
      for(const page of visibleProject(after,scope).pages)for(const id of refs(page,key))if(hidden.has(id))deny();
    }
  }
  if(edits.size>1)deny();
  if(view!==before){
    const allowed=projectMediaIds(view),prior=projectMediaIds(before);
    for(const id of projectMediaIds(visibleProject(after,scope)))if(prior.has(id)&&!allowed.has(id))deny();
  }
}

// Keep pre-edit versions inside the private server record, never in a project
// snapshot. Group bursts of typing by the same actor, bounded across all pages.
export function savePageVersions(previous,next,actor,{separate=false}={}){
  if(!previous.wpsAccess)return;
  const before=previous.project,after=next.project;
  const old=previous.wpsPageHistory??[];
  const pages=new Map(after.pages.map(page=>[page.id,page]));
  const history=old.filter(item=>pages.has(item.page.id));
  // Removed pages must not grant access to a future page reusing the same ID.
  if(previous.wpsAccess.pages?.some(rule=>!pages.has(rule.pageId))){
    next.wpsAccess={...previous.wpsAccess,pages:previous.wpsAccess.pages.filter(rule=>pages.has(rule.pageId))};
    if(!next.wpsAccess.pages.length)delete next.wpsAccess.pages;
  }
  const changedIds=changed(before.pages,after.pages);
  const originals=collections.map(([collection])=>changed(before[collection],after[collection]));
  for(const page of before.pages){
    if(!pages.has(page.id)||page.vault||pages.get(page.id).vault)continue;
    const entry={revision:before.revision,at:after.updatedAt,actor,page};
    let modified=changedIds.has(page.id);
    for(const [index,[collection,key]] of collections.entries()){
      const ids=refs(page,key);
      const items=(before[collection]??[]).filter(item=>ids.has(item.id)&&originals[index].has(item.id));
      if(items.length){entry[collection]=items;modified=true;}
    }
    if(!modified)continue;
    const recent=history.find(item=>item.page.id===page.id);
    if(!separate&&recent&&actor&&recent.actor===actor&&Date.parse(entry.at)-Date.parse(recent.at)<30000&&
      !entry.documents&&!entry.resources&&!recent.documents&&!recent.resources)continue;
    history.unshift(entry);
  }
  let bytes=0;
  next.wpsPageHistory=history.slice(0,100).filter(item=>(bytes+=Buffer.byteLength(JSON.stringify(item)))<=8*1024*1024);
}
export function restoreChanges(item,page){
  const value={...item.page};
  for(const key of structure)if(Object.hasOwn(page,key))value[key]=page[key];else delete value[key];
  const changes={pages:[{id:page.id,value}]};
  for(const [collection] of collections)if(item[collection])changes[collection]=item[collection].map(value=>({id:value.id,value}));
  return changes;
}
