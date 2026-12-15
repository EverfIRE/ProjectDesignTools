import {createSmartDocument, normalizeSmartDocument, applySmartDocumentOperations} from './smart-document.js';
import {projectSmartTable} from './smart-document-query.js';
import {resolveProjectSmartRelationSource, setSmartRelationSources} from './smart-document-relation-sources.js';
import {createResource} from './resources.js';
import {resolveTypedPage} from './typed-pages.js';
import {makeId} from './graph.js';

const entityError=(message,code='INVALID_ARGUMENT')=>{throw Object.assign(new Error(message),{code,status:code==='ENTITY_NOT_FOUND'?404:400});};

export function smartTableTarget(project,{resourceId,pageId,blockId}){
  if(resourceId!==undefined){
    if(pageId!==undefined||blockId!==undefined)entityError('资料 ID 与页面位置不能混用');
    const resource=project.resources?.find(item=>item.id===resourceId&&item.type==='smartTable');
    if(!resource)entityError('找不到智能表格资料','ENTITY_NOT_FOUND');
    return resource;
  }
  if(!pageId)entityError('请提供智能表格资料 ID 或页面位置');
  const page=project.pages.find(item=>item.id===pageId&&!item.archived);
  if(!page)entityError('找不到活动页面','ENTITY_NOT_FOUND');
  if(blockId===undefined){
    const typed=resolveTypedPage(project,page);
    if(typed?.kind!=='smartTable')entityError('请选择智能表格页面或指定内容块');
    return typed.resource;
  }
  const block=page.blocks.find(item=>item.id===blockId&&item.type==='smartTable'&&!item.unconfigured);
  if(!block)entityError('找不到智能表格内容块','ENTITY_NOT_FOUND');
  return block.resourceId?smartTableTarget(project,{resourceId:block.resourceId}):block;
}

export function createSmartTableResource(args,context){
  const {id,name,tableId='table_1',tableTitle=name,fields,views,records=[]}=args;
  const document=createSmartDocument({id:tableId,title:tableTitle});
  const [table]=document.tables;
  if(fields)table.fields=fields;
  if(views)table.views=views;
  let smartTable=normalizeSmartDocument(document);
  if(records.length)smartTable=applySmartDocumentOperations(smartTable,[{type:'record:addMany',tableId,records:records.map(row=>({id:row.id??makeId('record'),values:row.values}))}],context);
  return createResource('smartTable',{id,name,smartTable});
}

export function smartTableQuery(project,args,{viewerContactId}={}){
  const {tableId,viewId,query='',offset=0,limit=50,fieldIds}=args;
  const target=smartTableTarget(project,args),document=structuredClone(target.smartTable);
  const owner=document.tables.find(item=>item.id===(tableId||document.activeTableId));
  if(!owner)entityError('找不到数据表','ENTITY_NOT_FOUND');
  if(viewId&&!owner.views.some(view=>view.id===viewId))entityError('找不到指定视图','ENTITY_NOT_FOUND');
  if(fieldIds&&new Set(fieldIds).size!==fieldIds.length)entityError('fieldIds 不能重复');
  const requested=fieldIds?.map(id=>{
    const field=owner.fields.find(item=>item.id===id);
    if(!field)entityError('找不到字段：'+id,'ENTITY_NOT_FOUND');
    return field;
  });
  setSmartRelationSources(document,id=>resolveProjectSmartRelationSource(project,id));
  const result=projectSmartTable(document,{tableId:owner.id,viewId,search:query,viewerContactId});
  const fields=(requested??result.fields).map(({id,title,type})=>({id,title,type}));
  const page=result.records.slice(offset,offset+limit).map(({id,values,issues})=>{
    return {id,values:Object.fromEntries(fields.filter(field=>Object.hasOwn(values,field.id)).map(field=>[field.id,values[field.id]])),
      ...(issues?.length?{issues}:{}),
    };
  });
  return {table:{id:owner.id,title:owner.title},view:{id:result.view.id,title:result.view.title,type:result.view.type},
    fields,records:page,totalCount:result.totalCount,filteredCount:result.filteredCount,
    nextOffset:offset+page.length<result.filteredCount?offset+page.length:null};
}

