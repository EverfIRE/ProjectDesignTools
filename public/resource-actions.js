import {createBlock} from './core/wiki.js';
import {projectURL} from './project-navigation.js';
import {makeId} from './core/graph.js';
import {createResource, RESOURCE_KINDS, resourceBlocks, resourcePayload, resourceReferenceBlock} from './core/resources.js';
import {collectProjectResources} from './core/resource-index.js';
import {isEmbeddedMedia,projectOwnedMediaId} from './core/embedded-media.js';
import {removeMarkdownImages} from './core/media-markdown.js';
import {safeUrl} from './wiki-render.js';

export function isResourceShortcut(event){
 if(event.isComposing||event.repeat||event.shiftKey||event.defaultPrevented)return false;
 // Keep the previous explicit chord available even inside editors.
 if((event.ctrlKey||event.metaKey)&&event.altKey&&(event.code==='KeyM'||String(event.key).toLowerCase()==='m'))return true;
 if(event.ctrlKey||event.metaKey||event.altKey||String(event.key).toLowerCase()!=='b')return false;
 const owners='input,textarea,select,canvas,iframe,[role="textbox"],[role="combobox"],[role="grid"],[role="tree"],[role="listbox"],[data-keyboard-owner],.ws-editor-grid,.webgl-stage';
 const path=event.composedPath?.()||[event.target];
 for(const node of path){
  if(node?.isContentEditable||node?.wikiComposing||node?.closest?.(owners))return false;
  const editor=node?.closest?.('[contenteditable]');
  if(editor&&editor.getAttribute('contenteditable')!=='false')return false;
 }
 return true;
}

export function captureResourceSession(session){
 return {session,projectId:session.project?.id,workspaceId:session.workspace?.workspaceId,shared:session.isShared,localId:session.activeLocalProjectId,clientId:session.isShared?session.room?.clientId:undefined};
}
export function matchesResourceSession(session,origin){
 const current=captureResourceSession(session);
 return !!origin&&Object.keys(current).every(key=>current[key]===origin[key]);
}

function inlineResourceLocation(project,{pageId,homeModuleId,blockId}){
 const page=pageId?project.pages?.find(item=>item.id===pageId&&!item.archived):null;
 const homeModule=homeModuleId?project.home?.modules?.find(item=>item.id===homeModuleId&&item.type==='content'):null;
 const block=page?.blocks.find(item=>item.id===blockId)??(homeModule?.block?.id===blockId?homeModule.block:null);
 return {page,homeModule,block};
}

/** Resolve against the live project; the library's cached record is not a data authority. */
export function resolveResource(project,resource){
 if(!project||resource?.projectId!==project.id)throw new Error('当前工程已改变，请重新选择资料。');
 if(resource.kind==='markdown'){
  const page=project.pages?.find(p=>p.id===resource.pageId&&resource.id==='markdown:'+p.id&&p.markdownFile&&!p.archived);
  if(!page)throw new Error('Markdown 资料已归档、移除或无权查看。');
  return {page};
 }
 if(isEmbeddedMedia(resource.kind)){
  const record=collectProjectResources(project,{targetId:resource.id}).find(item=>item.kind===resource.kind);
  if(!record)throw new Error('所选媒体已不在工程页面中。');
  return {mediaId:record.id,mediaRecord:record,block:createBlock(record.kind,{...record.media,id:record.blockId})};
 }
 if(resource.kind==='graph'&&resource.docId){
  const document=project.documents?.find(item=>item.id===resource.docId);
  if(!document)throw new Error('所选图表已不存在，请重新选择。');
  const page=resourceSourcePage(project,resource,'graph',document.id);
  return {document,...(page?{page}:{})};
 }
 if(resource.kind!=='graph'&&!RESOURCE_KINDS.includes(resource.kind))throw new Error('所选资料类型已改变，请重新选择。');
 if(resource.resourceId){
  const canonical=project.resources?.find(item=>item.id===resource.resourceId);
  if(!canonical)throw new Error('所选资料已不存在，请重新选择。');
  if(canonical.type!==resource.kind)throw new Error('所选资料类型已改变，请重新选择。');
  const page=resourceSourcePage(project,resource,canonical.type,canonical.id);
  return {resource:canonical,...(page?{page}:{})};
 }
 const {page,homeModule,block}=inlineResourceLocation(project,resource);
 if(!block||block.unconfigured)throw new Error('所选资料已不存在，请重新选择。');
 const blockKind=['diagram','mermaid'].includes(block.type)?'graph':block.type;
 if(blockKind!==resource.kind)throw new Error('所选资料类型已改变，请重新选择。');
 const canonical=block.resourceId?project.resources?.find(item=>item.id===block.resourceId):null;
 if(block.resourceId&&(!canonical||canonical.type!==block.type))throw new Error('引用的资料已不存在或类型已改变。');
 return {page,homeModule,block,...(canonical?{resource:canonical}:{})};
}

function resourceSourcePage(project,record,kind,id){
 const pageKind=kind==='visualBoard'?'board':kind;
 const pages=(project.pages||[]).filter(page=>!page.archived&&page.kind===pageKind&&(kind==='graph'?page.docId===id:page.resourceId===id));
 return pages.find(page=>page.id===record.pageId)||pages[0];
}

export function resourceURL(session,resource){
 const source=resolveResource(session.project,resource);
 if(resource.kind==='markdown')return projectURL(session,{pageId:source.page.id});
 if(source.document)return projectURL(session,{graph:true,docId:source.document.id,pageId:source.page?.id});
 if(['spreadsheet','smartTable','board'].includes(source.page?.kind)&&source.resource)return projectURL(session,{pageId:source.page.id});
 const id=source.mediaId||(source.resource?`resource:${source.resource.id}`:
  source.page?`page:${source.page.id}:${source.block.id}`:`home:${source.homeModule.id}:${source.block.id}`);
 return projectURL(session,{resourceId:id});
}

function resolveDeletionSource(project,record){
 if(record.kind==='markdown')throw new Error('请打开文档，在页面选项中管理原件。');
 const source=resolveResource(project,record);
 if(source.mediaRecord&&source.mediaRecord.media.url!==record.media?.url)throw new Error('资料已改变，请重新选择要删除的资料。');
 return source;
}

export function resourceDeletionSnapshot(project,record){
 const source=resolveDeletionSource(project,record);
 if(!source.mediaRecord)return source.resource??source.document??source.block;
 const {media,locations}=source.mediaRecord;
 return {media,locations:locations.map(({pageId,homeModuleId,blockId})=>{
  const {block}=inlineResourceLocation(project,{pageId,homeModuleId,blockId});
  return {pageId,homeModuleId,blockId,block};
 })};
}

function deletionAtLocations(project,locations,removeMediaFromText){
 const expectedRevision=project.revision,operations=[],homeChanges=new Map();
 for(const location of locations){
  const {page,homeModule,block}=inlineResourceLocation(project,location);
  if(!block)throw new Error('资料位置已改变，请重新选择要删除的资料。');
  const content=removeMediaFromText&&!isEmbeddedMedia(block.type)?removeMediaFromText(block.content):null;
  if(content===block.content)throw new Error('资料位置已改变，请重新选择要删除的资料。');
  if(page)operations.push(content===null?{kind:'block:remove',pageId:page.id,id:block.id,expectedRevision}:
   {kind:'block:update',pageId:page.id,id:block.id,patch:{content},expected:{content:block.content},expectedRevision});
  else homeChanges.set(homeModule.id,content===null?null:{...homeModule,block:{...block,content}});
 }
 if(homeChanges.size)operations.push({kind:'home:replace',expected:project.home,expectedRevision,
  home:{...project.home,modules:project.home.modules.map(module=>homeChanges.has(module.id)?homeChanges.get(module.id):module).filter(Boolean)}});
 return operations;
}

export function resourceDeletionOperations(project,record){
 const source=resolveDeletionSource(project,record);
 const expectedRevision=project.revision;
 if(source.mediaRecord){
  // Use the same grouping as the inventory: owned assets by ID, other media by safe URL.
  const key=url=>projectOwnedMediaId(url,project.id)||url;
  const id=key(source.mediaRecord.media.url);
  return deletionAtLocations(project,source.mediaRecord.locations,content=>removeMarkdownImages(content,url=>key(safeUrl(url,{image:true}))===id));
 }
 if(source.resource&&record.resourceId){
  const {id,type}=source.resource;
  if(type==='smartTable'){
   const usesSource=({smartTable})=>smartTable?.tables?.some(table=>table.fields.some(({recordLinkSettings:link})=>
    link?.sourceResourceId===id&&!link.sourceDeleted&&!link.wpsSource));
   if((project.resources||[]).some(item=>item.id!==id&&usesSource(item))||
    [...resourceBlocks(project)].some(block=>!block.resourceId&&usesSource(block))){
    throw new Error('其他智能表格仍关联这项资料，请先移除关联字段的引用。');
   }
  }
  return [{kind:'resource:remove',resourceId:id,expectedRevision}];
 }
 if(source.document)return [{kind:'doc:remove',docId:source.document.id,expectedRevision}];
 return deletionAtLocations(project,[record]);
}

// Operation blocks need only their reference. Hydration at the model boundary
// avoids sending a large workbook twice during its first atomic promotion.
/** Prepare source promotion separately from the caller's placement/insertion batch. */
export function prepareResourceEmbedding(project,record,{mode='reference'}={}){
 if(!['reference','copy'].includes(mode))throw new Error('资料插入方式不受支持。');
 const source=resolveResource(project,record);
 if(record.kind==='markdown')return {block:createBlock('pageLink',{pageId:source.page.id}),operations:[]};
 if(source.resource?.type==='visualBoard')throw new Error('请新建白板页面并引用这份白板。');
 if(source.document){
  if(mode==='copy'){
   const document={...structuredClone(source.document),markdownFile:undefined,id:makeId('doc'),name:`${source.document.name.slice(0,115)} 副本`};
   return {block:createBlock('diagram',{docId:document.id}),operations:[{kind:'doc:add',document}]};
  }
  return {block:createBlock('diagram',{docId:source.document.id}),operations:[]};
 }
 const options={caption:source.block?.caption||'',span:12};
 if(source.mediaId)return {block:createBlock(source.block.type,{...source.block,id:undefined,span:12}),operations:[]};
 if(source.resource){
  if(mode==='copy'&&source.resource.type==='extension'){
   const resource=createResource('extension',{name:source.resource.name.slice(0,115)+' 副本',extension:source.resource.extension});
   return {block:resourceReferenceBlock(resource,options),operations:[{kind:'resource:add',resource}]};
  }
  const block=mode==='copy'?createBlock(source.resource.type,{...options,...resourcePayload(source.resource)}):resourceReferenceBlock(source.resource,options);
  return {block,operations:[]};
 }
 // Inline Mermaid remains a faithful independent source block. Its conversion
 // to an editable graph is a separate, explicit import operation.
 if(mode==='copy'||source.block.type==='diagram')return {
  block:createBlock(source.block.type,{...structuredClone(source.block),id:undefined,resourceId:undefined,span:12}),operations:[],
 };
 const name=String(record.title||source.block.caption||source.page?.title||source.homeModule?.title||'').trim().slice(0,120);
 const resource=createResource(source.block.type,{...source.block,id:undefined,...(name?{name}:{})});
 // The proposed canonical payload is also the expected source value. This
 // compares once inside the atomic reducer and transmits large workbooks once.
 const operations=[{kind:'resource:add',resource,source:{
  ...(source.page?{pageId:source.page.id}:{homeModuleId:source.homeModule.id}),blockId:source.block.id,
 }}];
 return {block:resourceReferenceBlock(resource,options),operations};
}

export function resourceInsertOperations(project,resource,{pageId,afterId=null,writable=false,mode='reference'}={}){
 if(!writable)throw new Error('需要编辑权限才能插入资料。');
 const page=project?.pages?.find(item=>item.id===pageId&&!item.archived);
 if(!page)throw new Error('目标页面已不存在，请重新选择。');
 if(afterId&&!page.blocks.some(item=>item.id===afterId))throw new Error('插入位置已改变，请重新选择。');
 if(resource.kind==='markdown'&&resource.pageId===pageId)throw new Error('无法将 Markdown 文档引用到自身。');
 const {block,operations}=prepareResourceEmbedding(project,resource,{mode});
 return [...operations,{kind:'block:add',pageId,block,...(afterId?{afterId}:{})}];
}
