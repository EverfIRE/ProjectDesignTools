import {readVersionStatus} from './automation-status.js';
import {archiveDirectory,listArchives,ARCHIVE_QUERY_SCHEMA} from './core/document-archive.js';
import {checkBrowserAiWrite} from './project-ai-write.js';
import {editingGuide} from './core/editing-guide.js';
import {smartProjectActorContact,smartProjectViewerContactId} from './smart-document-contact-actor.js';
import { compileAction, getActionCatalog, querySmartTable, SMART_TABLE_QUERY_SCHEMA, queryBoard, BOARD_QUERY_SCHEMA } from './automation-actions.js';
import { commitAutomation } from './automation-session.js';
import { applyOperations, LIMITS } from './core/operations.js';
import { serializeMermaid, analyzeGraph } from './core/graph.js';

const localActions={
  'board.query':'按对象、分组、标签或连接关系读取视觉白板',
  'version.status':'检查版本与更新状态','archive.list':'查询归档目录',
  'smartTable.query':'按视图分页查询智能表格','project.get':'读取当前项目快照','graph.get':'读取当前图表','graph.analyze':'分析当前图表','graph.search':'查找节点',
  'operations.apply':'提交原子操作批次','ui.document.open':'切换图表','ui.selection.set':'设置节点/连线选择',
  'ui.router.follow':'跳转到 NameRouter 的另一端','ui.collection.setExpanded':'展开或收起当前图表的 Collection',
  'ui.node.focus':'定位节点','ui.view.set':'切换画布或预览','ui.view.fit':'适应画布','ui.view.zoom':'缩放视图','ui.view.pan':'平移视图',
  'ui.tool.set':'选择画布工具','ui.inspector.set':'切换属性/源码面板','ui.history.undo':'撤销当前浏览器操作','ui.history.redo':'重做当前浏览器操作',
  'ui.source.get':'读取源码及本机草稿','ui.source.set':'修改本机源码草稿','ui.source.discard':'放弃源码草稿','ui.source.apply':'保存源码草稿',
  'export.mermaid':'获取 Mermaid 文本','export.json':'获取项目 JSON','export.svg':'获取当前图表 SVG',
  'ui.workspace.get':'读取当前服务的项目列表','ui.workspace.refresh':'刷新当前数据目录项目列表','ui.project.local':'打开本机工作空间','ui.project.demo':'打开独立示例工程',
};
const idSchema={type:'string',pattern:'^[A-Za-z_][A-Za-z0-9_-]{0,63}$',maxLength:64};
const objectSchema=(properties={},required=[])=>({type:'object',properties,required,additionalProperties:false});
const localSchemas={
  'archive.list':ARCHIVE_QUERY_SCHEMA,
  'smartTable.query':SMART_TABLE_QUERY_SCHEMA,
  'board.query':BOARD_QUERY_SCHEMA,
  'graph.search':objectSchema({query:{type:'string'}},['query']),
  'operations.apply':objectSchema({ops:{type:'array',minItems:1,maxItems:LIMITS.operations,items:{type:'object'},description:'Native operations; see /api/v1/schema.json#/$defs/Operation'}},['ops']),
  'ui.document.open':objectSchema({documentId:idSchema},['documentId']),
  'ui.selection.set':objectSchema({nodeIds:{type:'array',items:idSchema,uniqueItems:true,maxItems:2000},edgeId:{anyOf:[idSchema,{type:'null'}]}}),
  'ui.router.follow':objectSchema({nodeId:idSchema},['nodeId']),
  'ui.collection.setExpanded':objectSchema({collectionId:idSchema,expanded:{type:'boolean'}},['collectionId','expanded']),
  'ui.node.focus':objectSchema({nodeId:idSchema},['nodeId']),
  'ui.view.set':objectSchema({view:{enum:['canvas','preview']}},['view']),
  'ui.view.zoom':objectSchema({factor:{type:'number',minimum:.01,maximum:100}},['factor']),
  'ui.view.pan':objectSchema({x:{type:'number',minimum:-1e7,maximum:1e7},y:{type:'number',minimum:-1e7,maximum:1e7}},['x','y']),
  'ui.tool.set':objectSchema({tool:{enum:['select','hand','node','connect']}},['tool']),
  'ui.inspector.set':objectSchema({tab:{enum:['properties','code']}},['tab']),
  'ui.source.set':objectSchema({text:{type:'string',maxLength:500000}},['text']),
  'ui.source.discard':objectSchema({confirm:{const:true}},['confirm']),
  'ui.source.apply':objectSchema({asNew:{type:'boolean',default:false}}),
  'export.mermaid':objectSchema({metadata:{type:'boolean',default:true},fenced:{type:'boolean',default:false}}),
  'ui.project.local':objectSchema({confirm:{const:true}},['confirm']),
  'ui.project.demo':objectSchema({confirm:{const:true}},['confirm']),
};
const revisionActions=new Set(['operations.apply','ui.source.set','ui.source.apply','ui.history.undo','ui.history.redo']);
const failure=(code,message)=>{const error=new Error(message);error.code=code;throw error;};
const check=(value,code,message)=>{if(!value)failure(code,message);};
const finite=(value,min,max)=>typeof value==='number'&&Number.isFinite(value)&&value>=min&&value<=max;

/** Explicit same-page interface. No network listener, arbitrary selectors, eval or token export. */
export function createGraphAutomation(adapter){
  const {session,canvas}=adapter,catalog=getActionCatalog(),contentNames=new Set(catalog.map(item=>item.name));
  const ready=()=>check(session.project&&(!session.isShared||session.ready),'NOT_READY','项目尚未完成认证与同步');
  const document=()=>{ready();return adapter.getDocument();};
  const state=()=>({surface:'graph',projectId:session.room?.projectId??session.project?.id,revision:session.project?.revision,
    role:session.role,writable:session.writable,ready:session.ready,status:session.status,pending:session.pending.length,
    documentId:adapter.getDocument()?.id,...structuredClone(adapter.getUiState()),
    selection:[...canvas.selection],selectedEdge:canvas.selectedEdge,viewport:{...canvas.view},
    inlineEditing:canvas.editing?.id??null,gestureActive:Boolean(canvas.gesture),editorBusy:Boolean(adapter.isBusy?.()),
    sourceDrafts:Object.entries(adapter.getDrafts()).map(([documentId,draft])=>({documentId,pending:Boolean(draft.pending)}))});
  const mutation=(options,{allowDrafts=false}={})=>{
    ready();check(session.writable,'READ_ONLY','当前会话不允许编辑');
    check(!canvas.editing&&!canvas.gesture&&!adapter.isBusy?.(),'EDITOR_BUSY','正在输入、拖动或操作表单，请先完成当前操作');
    check(Number.isSafeInteger(options.expectedRevision),'REVISION_REQUIRED','写入需提供 options.expectedRevision');
    check(options.expectedRevision===session.project.revision,'STALE_REVISION','页面已更新，请重新读取当前状态');
    check(!session.pending.length&&!session.inflight,'SYNC_PENDING','仍有修改待同步');
    check(session.status!=='local-unsaved','UNSAVED','本机内容尚未保存，请先处理存储问题');
    check(allowDrafts||!Object.keys(adapter.getDrafts()).length,'DRAFTS_PRESENT','仍有未应用的源码草稿，请先保存或明确放弃');
  };
  const requireDocument=id=>{ready();check(session.project.documents.some(d=>d.id===id),'ENTITY_NOT_FOUND','图表不存在');};
  async function call(action,args={},options={}){
    check(args&&typeof args==='object'&&!Array.isArray(args)&&options&&typeof options==='object'&&!Array.isArray(options),'INVALID_ARGUMENT','参数必须为对象');
    check(options.dryRun===undefined||typeof options.dryRun==='boolean','INVALID_ARGUMENT','dryRun 必须为布尔值');
    if(Object.hasOwn(localActions,action)){
      const schema=localSchemas[action]??objectSchema();
      check(Object.keys(args).every(key=>Object.hasOwn(schema.properties,key)),'INVALID_ARGUMENT','包含不支持的参数');
      for(const [key,value] of Object.entries(args))if(schema.properties[key]?.type==='boolean')check(typeof value==='boolean','INVALID_ARGUMENT',`${key} 必须为布尔值`);
    }
    if(contentNames.has(action)||action==='operations.apply'){
      mutation(options);
      const built=action==='operations.apply'?{ops:args.ops,result:{}}:compileAction(session.project,action,args,{actor:session.nickname,actorContact:smartProjectActorContact(session)});
      check(Array.isArray(built.ops),'INVALID_ARGUMENT','ops 必须为数组');
      if(action==='operations.apply')check(built.ops.length>0&&built.ops.length<=LIMITS.operations,'INVALID_ARGUMENT','ops 的数量超出范围');
      const proposed=applyOperations(session.project,built.ops,{actor:session.nickname});
      await checkBrowserAiWrite(session,proposed,built.ops,{action,args,dryRun:options.dryRun});
      if(options.dryRun===true)return {dryRun:true,editingGuide:editingGuide(proposed,session.project),revision:session.project.revision,ops:built.ops,result:built.result,project:archiveDirectory(proposed,session.project)};
      if(!built.ops.length||JSON.stringify(proposed)===JSON.stringify(session.project))return {status:'unchanged',revision:session.project.revision,result:built.result};
      return {...await commitAutomation({session,ops:built.ops,commit:adapter.commit,enforceAiRules:true}),result:built.result};
    }
    if(!Object.hasOwn(localActions,action))failure('ACTION_NOT_FOUND','没有这个可调用操作');
    if(options.dryRun===true)failure('UNSUPPORTED_OPTION','dryRun 仅用于项目内容命令和 operations.apply；本机界面操作不支持试运行');
    ready();
    if(action.startsWith('ui.')&&!['ui.source.get','ui.workspace.get','ui.workspace.refresh'].includes(action))check(!canvas.editing&&!canvas.gesture&&!adapter.isBusy?.(),'EDITOR_BUSY','正在输入、拖动或操作表单，请先完成当前操作');
    switch(action){
      case 'ui.workspace.get':return adapter.getWorkspace();
      case 'ui.workspace.refresh':return adapter.refreshWorkspace();
      case 'ui.project.local':case 'ui.project.demo':
        check(args.confirm===true,'CONFIRM_REQUIRED','切换工作空间需显式 confirm:true');
        check(!Object.keys(adapter.getDrafts()).length,'DRAFTS_PRESENT','请先保存当前源码草稿');
        check(!session.pending.length&&!session.inflight&&session.status!=='local-unsaved','SYNC_PENDING','当前内容还有未保存修改');
        check(await adapter.switchLocalWorkspace(action.endsWith('demo')?'demo':'local')!==false,'SWITCH_BLOCKED','当前工作空间暂时不能切换');break;
      case 'board.query':return queryBoard(session.project,args);
      case 'smartTable.query':return querySmartTable(session.project,args,{viewerContactId:smartProjectViewerContactId(session)});
      case 'version.status':return readVersionStatus(session);
      case 'archive.list':return listArchives(session.project,args);
      case 'project.get':return structuredClone(archiveDirectory(session.project));
      case 'graph.get':return structuredClone(document());
      case 'graph.analyze':return analyzeGraph(document().graph);
      case 'graph.search':{check(typeof args.query==='string','INVALID_ARGUMENT','query 必须为文本');const query=args.query.toLowerCase();return structuredClone(document().graph.nodes.filter(n=>`${n.label} ${n.id}`.toLowerCase().includes(query)));}
      case 'ui.document.open':requireDocument(args.documentId);adapter.activateDocument(args.documentId);break;
      case 'ui.selection.set':{
        const ids=args.nodeIds??[],edge=args.edgeId??null;
        check(Array.isArray(ids)&&ids.length<=2000&&new Set(ids).size===ids.length&&ids.every(id=>document().graph.nodes.some(n=>n.id===id)),'INVALID_ARGUMENT','nodeIds 包含不存在或重复的节点');
        check(edge===null||document().graph.edges.some(e=>e.id===edge),'ENTITY_NOT_FOUND','连线不存在');canvas.select(ids,edge);break;
      }
      case 'ui.router.follow':check(adapter.followNameRouter?.(args.nodeId),'ENTITY_NOT_FOUND','找不到可跳转的节点或另一端');break;
      case 'ui.collection.setExpanded':check(typeof args.expanded==='boolean','INVALID_ARGUMENT','expanded 必须为布尔值');check(adapter.setCollectionExpanded?.(args.collectionId,args.expanded),'ENTITY_NOT_FOUND','找不到 Collection');break;
      case 'ui.node.focus':check(document().graph.nodes.some(n=>n.id===args.nodeId),'ENTITY_NOT_FOUND','节点不存在');if(adapter.focusNode)adapter.focusNode(args.nodeId);else canvas.focusNode(args.nodeId);break;
      case 'ui.view.set':check(['canvas','preview'].includes(args.view),'INVALID_ARGUMENT','view 必须为 canvas 或 preview');adapter.setView(args.view);break;
      case 'ui.view.fit':canvas.fit();break;
      case 'ui.view.zoom':check(finite(args.factor,.01,100),'INVALID_ARGUMENT','factor 必须为 0.01–100 的有限数值');canvas.zoom(args.factor);break;
      case 'ui.view.pan':check(finite(args.x,-1e7,1e7)&&finite(args.y,-1e7,1e7),'INVALID_ARGUMENT','平移坐标超出范围');canvas.view.x=args.x;canvas.view.y=args.y;canvas.transform();break;
      case 'ui.tool.set':check(['select','hand','node','connect'].includes(args.tool),'INVALID_ARGUMENT','工具不存在');adapter.setTool(args.tool);break;
      case 'ui.inspector.set':check(['properties','code'].includes(args.tab),'INVALID_ARGUMENT','面板不存在');adapter.setInspector(args.tab);break;
      case 'ui.history.undo':case 'ui.history.redo':{
        mutation(options);const outcome=await adapter[action.endsWith('undo')?'undo':'redo']();
        check(outcome&&['saved','pending','unchanged'].includes(outcome.status),'SAVE_REJECTED','撤销或重做未获得有效结果，请检查当前状态');
        return {...outcome,state:state()};
      }
      case 'ui.source.get':return {documentId:document().id,source:document().mode==='text'?document().source:serializeMermaid(document().graph,{metadata:true}),draft:structuredClone(adapter.getDrafts()[document().id]??null)};
      case 'ui.source.set':mutation(options,{allowDrafts:true});check(typeof args.text==='string'&&args.text.length<=500000,'INVALID_ARGUMENT','源码需为不超过 500000 字符的文本');check(!adapter.getDrafts()[document().id]?.pending,'SYNC_PENDING','源码正在等待保存确认');adapter.setSourceDraft(args.text);break;
      case 'ui.source.discard':check(args.confirm===true,'CONFIRM_REQUIRED','放弃源码草稿需显式 confirm:true');check(!adapter.getDrafts()[document().id]?.pending,'SYNC_PENDING','源码正在等待保存确认');adapter.discardSourceDraft();break;
      case 'ui.source.apply':mutation(options,{allowDrafts:true});check(args.asNew===undefined||typeof args.asNew==='boolean','INVALID_ARGUMENT','asNew 必须为布尔值');return adapter.sourceApply(args);
      case 'export.mermaid':return document().mode==='text'?document().source:serializeMermaid(document().graph,{metadata:args.metadata!==false,fenced:args.fenced===true});
      case 'export.json':return JSON.stringify({format:'linkweave-project',version:2,project:session.project},null,2);
      case 'export.svg':return adapter.exportSVG?await adapter.exportSVG():canvas.exportSVG();
    }
    return state();
  }
  return Object.freeze({version:'1.0',surface:'graph',state,list:()=>[...structuredClone(catalog),...Object.entries(localActions).map(([name,title])=>({name,title,scope:name.startsWith('ui.')?'browser':'current-project',requiresRevision:revisionActions.has(name),parameters:structuredClone(localSchemas[name]??objectSchema())}))],call});
}
