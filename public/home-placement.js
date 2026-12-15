import {createHomeModule} from './core/home.js';
import {buildPlacementOperations,buildBlockMoveOperations} from './core/block-placement.js';
import {applyOperations} from './core/operations.js';
import {normalizeResource,resourcePayload,RESOURCE_PAYLOAD_FIELDS} from './core/resources.js';
import {prepareResourceEmbedding} from './resource-actions.js';
import {prepareHomeSave,changeHomeDraft} from './wiki-home-drafts.js';

export const HOME_PAGE_ID='project_home';
const clone=value=>structuredClone(value);
export function homePlacementPage(home){
 return {id:HOME_PAGE_ID,archived:false,blocks:(home?.modules||[]).map(module=>({id:module.id,type:module.block?.type||'markdown',span:module.span,...(module.height===undefined?{}:{height:module.height})}))};
}
function widths(home,operations){
 for(const operation of operations)if(operation.kind==='block:update'){
  const module=home.modules.find(item=>item.id===operation.id);
  if(module)module.span=operation.patch.span;
 }
 return home;
}
export function placeHomeBlock(home,block,placement){
 if(home.modules.length>=40)throw new Error('首页最多保留 40 个模块。');
 const module=createHomeModule('content',{title:'',span:placement?.span,block}),page=homePlacementPage(home);
 const operations=buildPlacementOperations(page,{...block,id:module.id},placement),next=widths(clone(home),operations);
 next.modules.splice(placement.index,0,module);
 return {home:next,module};
}
export function moveHomeModule(home,moduleId,placement){
 const operations=buildBlockMoveOperations(homePlacementPage(home),moduleId,placement);
 if(!operations.length)return home;
 const next=widths(clone(home),operations),index=next.modules.findIndex(item=>item.id===moduleId),[module]=next.modules.splice(index,1);
 next.modules.splice(placement.index,0,module);return next;
}
function requireDraft(project,draft){
 if(!draft||project?.id!==draft.projectId)throw new Error('首页或工程已改变，请重新打开首页。');
 if(draft.pending)throw new Error('首页正在保存，请等待完成。');
 if(draft.conflict)throw new Error('首页草稿存在冲突，请先处理。');
}
/** Do not promote an inline source until the user explicitly saves the home. */
function prepareHomeResource(project,draft,prepare){
 requireDraft(project,draft);
 const previous=draft.resourceOperations||[],effective=previous.length?applyOperations(project,previous):project;
 const embedding=prepare(effective),operations=[...previous,...embedding.operations];
 const available=embedding.operations.length?applyOperations(effective,embedding.operations):effective;
 let value=clone(draft.value),block=clone(embedding.block),snapshots=clone(draft.resourceSnapshots||{});
 for(const operation of embedding.operations){
  if(operation.kind!=='resource:add'||!operation.source?.homeModuleId)continue;
  const source=value.modules.find(module=>module.id===operation.source.homeModuleId)?.block;
  if(!source||source.id!==operation.source.blockId||source.type!==operation.resource.type)throw new Error('首页来源已改变，请重新选择资料。');
  source.resourceId=operation.resource.id;
 }
 if(block.resourceId){
  const resource=available.resources?.find(item=>item.id===block.resourceId);
  if(!resource)throw new Error('引用资料已不存在。');
  if(!Object.prototype.hasOwnProperty.call(snapshots,resource.id))snapshots[resource.id]={type:resource.type,payload:resourcePayload(resource)};
  const local=value.modules.find(module=>module.block?.resourceId===block.resourceId)?.block;
  Object.assign(block,resourcePayload(local?{...resource,...local}:resource));
 }
 return {value,block,operations,snapshots};
}
export function placeHomeResource(project,draft,record,placement){
 const {value,block,operations,snapshots}=prepareHomeResource(project,draft,effective=>prepareResourceEmbedding(effective,record));
 const placed=placeHomeBlock(value,block,placement);
 return {draft:{...changeHomeDraft(draft,placed.home),resourceOperations:operations,resourceSnapshots:snapshots},module:placed.module};
}
export function bindHomeResource(project,draft,moduleId,prepare){
 const {value,block,operations,snapshots}=prepareHomeResource(project,draft,prepare);
 const module=value.modules.find(item=>item.id===moduleId);
 if(!module?.block||module.block.type!==block.type)throw new Error('首页组件类型已改变。');
 const target=module.block;
 delete target.unconfigured;
 delete target.viewId;
 if(block.docId){target.docId=block.docId;target.content='';}
 else{
  target.resourceId=block.resourceId;
  for(const key of RESOURCE_PAYLOAD_FIELDS[block.type])target[key]=block[key];
 }
 return {...changeHomeDraft(draft,value),resourceOperations:operations,resourceSnapshots:snapshots};
}
export function findHomeResource(project,draft,resourceId){
 if(!resourceId)return null;
 return project.resources?.find(resource=>resource.id===resourceId)
  ||draft?.resourceOperations?.find(op=>op.kind==='resource:add'&&op.resource.id===resourceId)?.resource
  ||null;
}
export function editHomeResource(project,draft,resourceId,patch){
 requireDraft(project,draft);
 const resource=findHomeResource(project,draft,resourceId);
 const modules=draft.value.modules.filter(module=>module.block?.resourceId===resourceId);
 if(!resource||!modules.length)throw new Error('首页组件引用的资料已不存在。');
 const current=draft.resourceSnapshots?.[resourceId];
 const snapshot=current||{type:resource.type,payload:resourcePayload(resource)};
 const next=normalizeResource({...resource,...resourcePayload({...resource,...modules[0].block}),...patch});
 const name=snapshot.name??resource.name;
 const value={...draft.value,modules:draft.value.modules.map(module=>module.block?.resourceId===resourceId
  ?{...module,block:{...module.block,...resourcePayload(next)}}:module)};
 return {...changeHomeDraft(draft,value),resourceSnapshots:{...draft.resourceSnapshots,[resourceId]:{
  type:snapshot.type,payload:snapshot.payload,...(next.name===name?{}:{name,nextName:next.name})
 }}};
}
/** Whole-home CAS precedes promotions; the final replacement expects their projection. */
export function prepareHomeCommit(project,draft){
 requireDraft(project,draft);prepareHomeSave(draft);
 const value=clone(draft.value),updates=[];
 const preludes=clone(draft.resourceOperations||[]).filter(operation=>operation.kind==='doc:add'
  ?value.modules.some(module=>module.block?.docId===operation.document.id)
  :operation.kind!=='resource:add'||value.modules.some(module=>module.block?.resourceId===operation.resource.id));
 // New reference modules are intentionally non-authoritative at the reducer
 // boundary. Capture their initial source and submit actual edits explicitly.
 for(const [resourceId,snapshot] of Object.entries(draft.resourceSnapshots||{})){
  const refs=value.modules.filter(module=>module.block?.resourceId===resourceId),edits=new Map();
  for(const module of refs){const payload=resourcePayload({...module.block,type:snapshot.type}),key=JSON.stringify(payload);if(key!==JSON.stringify(snapshot.payload))edits.set(key,payload);}
  if(edits.size>1)throw new Error('同一资料的多个首页组件有不同修改，请先统一内容后再保存。');
  const name=refs.length?snapshot.nextName:undefined;
  if(!edits.size&&!name)continue;
  const payload=edits.values().next().value;
  const patch={...payload,...(name?{name}:{})},expected={...clone(snapshot.payload),...(name?{name:snapshot.name}:{})};
  updates.push({kind:'resource:update',resourceId,patch,expected});
  if(payload)for(const module of refs)Object.assign(module.block,clone(payload));
 }
 const baseCheck={kind:'home:replace',home:clone(draft.base),expected:clone(draft.base)};
 const before=preludes.length||updates.length?[baseCheck,...preludes,...updates]:[];
 const intermediate=before.length?applyOperations(project,before):project;
 const replacement={kind:'home:replace',home:value,expected:clone(before.length?intermediate.home:draft.base)};
 const operations=[...before,replacement],final=applyOperations(project,operations);
 const normalized=changeHomeDraft(draft,final.home),prepared=prepareHomeSave(normalized);
 return {...prepared,operations};
}
