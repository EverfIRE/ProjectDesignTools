import {readVersionStatus} from './automation-status.js';
import {archiveDirectory,listArchives,ARCHIVE_QUERY_SCHEMA} from './core/document-archive.js';
import {checkBrowserAiWrite} from './project-ai-write.js';
import {editingGuide} from './core/editing-guide.js';
import {smartProjectActorContact,smartProjectViewerContactId} from './smart-document-contact-actor.js';
import {compileAction,getActionCatalog,querySmartTable,SMART_TABLE_QUERY_SCHEMA,queryBoard,BOARD_QUERY_SCHEMA} from './automation-actions.js';
import {commitAutomation} from './automation-session.js';
import {applyOperations,LIMITS} from './core/operations.js';
import {searchPages} from './core/wiki.js';
import {listPageTags,TAG_QUERY_SCHEMA} from './core/page-tags.js';

const object=(properties={},required=[])=>({type:'object',properties,required,additionalProperties:false});
const id={type:'string',minLength:1,maxLength:64};
const keys={type:'array',items:{type:'string',minLength:1},uniqueItems:true};
const confirmation={const:true};
const contentSchemas=Object.fromEntries(getActionCatalog().map(action=>[action.name,action.parameters]));
const homeEdit={anyOf:[
 object({kind:{const:'title'},value:contentSchemas['home.title'].properties.title},['kind','value']),
 object({kind:{const:'add'},type:{const:'content'},blockType:contentSchemas['block.add'].properties.type},['kind','type']),
 object({kind:{const:'add'},type:{enum:['featured','graphs']}},['kind','type']),
 object({kind:{const:'remove'},id:contentSchemas['home.module.remove'].properties.moduleId},['kind','id']),
 object({kind:{const:'move'},id:contentSchemas['home.module.move'].properties.moduleId,toIndex:contentSchemas['home.module.move'].properties.toIndex},['kind','id','toIndex']),
 object({kind:{const:'module'},id:contentSchemas['home.module.update'].properties.moduleId,patch:contentSchemas['home.module.update'].properties.patch},['kind','id','patch']),
 object({kind:{const:'block'},id:contentSchemas['home.block.update'].properties.moduleId,patch:contentSchemas['home.block.update'].properties.patch},['kind','id','patch']),
]};
const localActions={
 'project.get':['读取当前项目快照',object()],
 'version.status':['检查版本与更新状态',object()],
 'archive.list':['查询归档目录',ARCHIVE_QUERY_SCHEMA],
 'tag.list':['查询可见页面的标签和使用次数',TAG_QUERY_SCHEMA],
 'smartTable.query':['按视图分页查询智能表格',SMART_TABLE_QUERY_SCHEMA],
 'board.query':['按对象、分组、标签或连接关系读取视觉白板',BOARD_QUERY_SCHEMA],
 'page.get':['读取页面',object({pageId:id})],
 'page.search':['搜索页面',object({query:{type:'string'},tag:{type:'string'},untagged:{type:'boolean'}},['query'])],
 'operations.apply':['提交原子操作批次',object({ops:{type:'array',minItems:1,maxItems:LIMITS.operations,items:{type:'object'},description:'Native operations; see /api/v1/schema.json#/$defs/Operation'}},['ops'])],
 'ui.navigate':['打开页面或资料列表',object({route:{enum:['home','page','search','bookmarks','recent','archives','trash','plots','webgl']},pageId:id},['route'])],
 'ui.mode.set':['切换阅读或编辑模式',object({mode:{enum:['read','edit']}},['mode'])],
 'ui.search.set':['设置搜索条件',object({query:{type:'string'},tag:{type:'string'},untagged:{type:'boolean'}},['query'])],
 'ui.bookmarks.get':['读取本机收藏',object()],
 'ui.bookmarks.set':['收藏或取消收藏页面',object({pageId:id,bookmarked:{type:'boolean'}},['pageId','bookmarked'])],
 'ui.recent.get':['读取最近阅读',object()],
 'ui.recent.clear':['清空本机阅读记录',object({confirm:confirmation},['confirm'])],
 'ui.tree.set':['展开或折叠页面目录',object({pageId:id,collapsed:{type:'boolean'}},['pageId','collapsed'])],
 'ui.sidebar.set':['显示或收起移动端导航',object({open:{type:'boolean'}},['open'])],
 'ui.block.select':['选择当前页面内容块',object({blockId:{anyOf:[id,{type:'null'}]}},['blockId'])],
 'ui.block.selectMany':['选择或清空当前页面的多个组件',object({blockIds:{...keys,items:id,maxItems:250}},['blockIds'])],
 'ui.editor.panel.get':['读取窄屏编辑面板展开状态',object()],
 'ui.editor.panel.set':['展开或收起窄屏编辑面板',object({expanded:{type:'boolean'}},['expanded'])],
 'ui.drafts.get':['读取页面编辑草稿',object({pageId:id})],
 'ui.drafts.set':['设置页面或内容块字段草稿',object({pageId:id,blockId:id,field:{type:'string',minLength:1},value:{description:'Field value; validated against the page/block operation schema'}},['pageId','field','value'])],
 'ui.drafts.apply':['保存选定字段草稿',object({keys})],
 'ui.drafts.discard':['放弃选定字段草稿',object({keys,confirm:confirmation},['confirm'])],
 'ui.home.edit':['进入首页编辑',object()],
 'ui.home.get':['读取首页及首页草稿',object()],
 'ui.home.update':['修改首页本机草稿',object({edit:homeEdit},['edit'])],
 'ui.home.save':['保存首页草稿',object()],
 'ui.home.cancel':['放弃首页草稿',object({confirm:confirmation},['confirm'])],
 'ui.preview.open':['展开当前页面图表预览',object({blockId:id},['blockId'])],
 'ui.preview.close':['关闭图表预览',object()],
 'ui.dialog.open':['打开现有操作表单',object({name:{enum:['workspace','join-project','create-project','share','profile','help','search','download-project','import-project','draft-recovery','page-settings','page-menu','new-page','new-spreadsheet-page','new-smart-table-page','new-board-page','add-block']}},['name'])],
 'ui.dialog.close':['关闭当前操作表单',object()],
 'ui.history.undo':['撤销上一次编辑',object()],
 'ui.history.redo':['重做上一次撤销',object()],
 'ui.project.local':['切换到本机项目',object({confirm:confirmation},['confirm'])],
 'ui.project.demo':['打开独立示例工程',object({confirm:confirmation},['confirm'])],
 'ui.workspace.get':['读取当前服务的工作空间与项目列表',object()],
 'ui.workspace.refresh':['刷新当前数据目录的项目列表',object()],
};
const readActions=new Set(['ui.bookmarks.get','ui.recent.get','ui.drafts.get','ui.home.get','ui.workspace.get','ui.workspace.refresh','ui.editor.panel.get']);
const closingActions=new Set(['ui.dialog.close','ui.preview.close']);
const revisionActions=new Set(['operations.apply','ui.drafts.set','ui.drafts.apply','ui.home.update','ui.home.save','ui.history.undo','ui.history.redo']);
export function wikiAutomationError(code,message){const error=new Error(message);error.code=code;return error;}
const check=(value,code,message)=>{if(!value)throw wikiAutomationError(code,message);};
function validate(value,schema,path='args'){
 if(schema.anyOf){check(schema.anyOf.some(part=>{try{validate(value,part,path);return true;}catch{return false;}}),'INVALID_ARGUMENT',`${path} 格式不正确`);return;}
 if(Object.hasOwn(schema,'const'))check(value===schema.const,'INVALID_ARGUMENT',`${path} 必须为 ${JSON.stringify(schema.const)}`);
 if(schema.enum)check(schema.enum.includes(value),'INVALID_ARGUMENT',`${path} 值不在允许范围内`);
 if(schema.type){const type=schema.type;check(type==='null'?value===null:type==='array'?Array.isArray(value):type==='integer'?Number.isSafeInteger(value):type==='object'?value!==null&&typeof value==='object'&&!Array.isArray(value):typeof value===type,'INVALID_ARGUMENT',`${path} 必须为 ${type}`);}
 if(typeof value==='string'){if(schema.minLength!==undefined)check(value.length>=schema.minLength,'INVALID_ARGUMENT',`${path} 不能为空`);if(schema.maxLength!==undefined)check(value.length<=schema.maxLength,'INVALID_ARGUMENT',`${path} 超出长度限制`);if(schema.pattern)check(new RegExp(schema.pattern).test(value),'INVALID_ARGUMENT',`${path} 格式不正确`);}
 if(typeof value==='number'){check(Number.isFinite(value),'INVALID_ARGUMENT',`${path} 必须为有限数值`);if(schema.minimum!==undefined)check(value>=schema.minimum,'INVALID_ARGUMENT',`${path} 低于允许范围`);if(schema.maximum!==undefined)check(value<=schema.maximum,'INVALID_ARGUMENT',`${path} 超出允许范围`);}
 if(Array.isArray(value)){
  if(schema.minItems!==undefined)check(value.length>=schema.minItems,'INVALID_ARGUMENT',`${path} 项目太少`);
  if(schema.maxItems!==undefined)check(value.length<=schema.maxItems,'INVALID_ARGUMENT',`${path} 项目太多`);
  if(schema.uniqueItems)check(new Set(value.map(item=>JSON.stringify(item))).size===value.length,'INVALID_ARGUMENT',`${path} 不允许重复值`);
  if(schema.items)value.forEach((item,index)=>validate(item,schema.items,`${path}[${index}]`));
 }
 if(value&&typeof value==='object'&&!Array.isArray(value)&&schema.type==='object'){
  for(const key of schema.required??[])check(Object.hasOwn(value,key),'INVALID_ARGUMENT',`${path}.${key} 必填`);
  for(const [key,item]of Object.entries(value)){if(schema.properties?.[key])validate(item,schema.properties[key],`${path}.${key}`);else check(schema.additionalProperties!==false,'INVALID_ARGUMENT',`${path}.${key} 不支持`);}
 }
}

/** Trusted same-page API; browser state remains local and credentials never leave ProjectSession. */
export function createWikiAutomation(adapter){
 const {session}=adapter,catalog=getActionCatalog(),contentNames=new Set(catalog.map(item=>item.name));
 const ready=()=>check(session.project&&(!session.isShared||session.ready),'NOT_READY','项目尚未完成认证与同步');
 const state=()=>({surface:'wiki',projectId:session.room?.projectId??session.project?.id,revision:session.project?.revision,role:session.role,writable:session.writable,ready:session.ready,status:session.status,pending:session.pending.length,...structuredClone(adapter.getUiState())});
 const mutation=(options,{allowDrafts=false,allowHome=false}={})=>{
  ready();check(session.writable,'READ_ONLY','当前会话不允许编辑');
  check(!adapter.isBusy?.(),'EDITOR_BUSY','正在输入、拖动或上传，请先完成当前操作');
  check(Number.isSafeInteger(options.expectedRevision),'REVISION_REQUIRED','写入需提供 options.expectedRevision');
  check(options.expectedRevision===session.project.revision,'STALE_REVISION','页面已更新，请重新读取当前状态');
  check(!session.pending.length&&!session.inflight,'SYNC_PENDING','仍有修改待同步');
  check(session.status!=='local-unsaved','UNSAVED','本机内容尚未保存，请先处理存储问题');
  check(allowDrafts||!Object.keys(adapter.getDrafts()).length,'DRAFTS_PRESENT','仍有未应用的页面草稿，请先保存或明确放弃');
  check(allowHome||!adapter.hasHomeDraft?.(),'DRAFTS_PRESENT','仍有未保存的首页草稿，请先保存或明确放弃');
 };
 const uiChange=(action,args)=>{
  if(readActions.has(action)||closingActions.has(action))return;
  check(!adapter.isBusy?.(action),'EDITOR_BUSY','正在输入、拖动、上传或使用操作表单，请先完成当前操作');
  check(!session.pending.length&&!session.inflight,'SYNC_PENDING','仍有修改待同步');
  check(session.status!=='local-unsaved','UNSAVED','本机内容尚未保存，请先处理存储问题');
  const resolving=action==='ui.dialog.open'&&args.name==='draft-recovery';
  check(action.startsWith('ui.drafts.')||resolving||!Object.keys(adapter.getDrafts()).length,'DRAFTS_PRESENT','仍有未应用的页面草稿，请先保存或明确放弃');
  check(action.startsWith('ui.home.')||action.startsWith('ui.history.')||resolving||!adapter.hasHomeDraft?.(),'DRAFTS_PRESENT','仍有未保存的首页草稿，请先保存或明确放弃');
 };
 const page=id=>{ready();const result=session.project.pages.find(item=>item.id===(id??adapter.getUiState().pageId)&&!item.archived);check(result,'ENTITY_NOT_FOUND','页面不存在');return result;};
 async function call(action,args={},options={}){
  check(args&&typeof args==='object'&&!Array.isArray(args)&&options&&typeof options==='object'&&!Array.isArray(options),'INVALID_ARGUMENT','参数必须为对象');
  check(options.dryRun===undefined||typeof options.dryRun==='boolean','INVALID_ARGUMENT','dryRun 必须为布尔值');
  if(contentNames.has(action)||action==='operations.apply'){
   if(action==='operations.apply')validate(args,localActions[action][1]);
   mutation(options);
   const built=action==='operations.apply'?{ops:args.ops,result:{}}:compileAction(session.project,action,args,{actor:session.nickname,actorContact:smartProjectActorContact(session)});
   const proposed=applyOperations(session.project,built.ops,{actor:session.nickname});
   await checkBrowserAiWrite(session,proposed,built.ops,{action,args,dryRun:options.dryRun});
   if(options.dryRun===true)return {dryRun:true,editingGuide:editingGuide(proposed,session.project),revision:session.project.revision,ops:built.ops,result:built.result,project:archiveDirectory(proposed,session.project)};
   if(!built.ops.length||JSON.stringify(proposed)===JSON.stringify(session.project))return {status:'unchanged',revision:session.project.revision,result:built.result};
   return {...await commitAutomation({session,ops:built.ops,commit:adapter.commit,enforceAiRules:true}),result:built.result};
  }
  check(Object.hasOwn(localActions,action),'ACTION_NOT_FOUND','没有这个可调用操作');
  validate(args,localActions[action][1]);
  check(options.dryRun!==true,'UNSUPPORTED_OPTION','dryRun 仅用于项目内容命令和 operations.apply');
  ready();
  if(action==='board.query')return queryBoard(session.project,args);
  if(action==='smartTable.query')return querySmartTable(session.project,args,{viewerContactId:smartProjectViewerContactId(session)});
  if(action==='version.status')return readVersionStatus(session);
  if(action==='archive.list')return listArchives(session.project,args);
  if(action==='project.get')return structuredClone(archiveDirectory(session.project));
  if(action==='tag.list')return listPageTags(session.project,args);
  if(action==='page.get')return structuredClone(page(args.pageId));
  if(action==='page.search')return structuredClone(searchPages(session.project,args.query,{tag:args.untagged?'':args.tag,untagged:args.untagged}));
  if(revisionActions.has(action))mutation(options,{allowDrafts:action.startsWith('ui.drafts.'),allowHome:action.startsWith('ui.home.')||action.startsWith('ui.history.')});
  else uiChange(action,args);
  const handler=adapter.handlers[action];
  check(typeof handler==='function','ACTION_UNAVAILABLE','当前界面暂不可调用这个操作');
  const result=await handler(args,options);
  return result===undefined?state():structuredClone(result);
 }
 return Object.freeze({version:'1.0',surface:'wiki',state,list:()=>[...structuredClone(catalog),...Object.entries(localActions).map(([name,[title,parameters]])=>({name,title,scope:name.startsWith('ui.')?'browser':'current-project',requiresRevision:revisionActions.has(name),parameters:structuredClone(parameters),...(name==='ui.dialog.open'?{result:'Opens the existing form only; no project/authentication change is submitted.'}:{})}))],call});
}
