import {MODEL_NOTES_SCHEMA} from './model-notes.js';
import {collectionOperations,routerPairOperations} from './graph-navigation.js';
import {createSmartTableResource,smartTableTarget,smartTableQuery} from './smart-table-automation.js';
import {WEBGL_GALAXY_EXAMPLE} from './webgl-galaxy-example.js';
import {PAGE_ICON_SCHEMA} from './page-icon.js';
import {editWorkbook} from './rich-operations.js';
import {WORKBOOK_SCHEMA} from './spreadsheet.js';
import {PLOT_SCHEMA,plotTemplate} from './plot.js';
import {SMART_DOCUMENT_SCHEMA,applySmartDocumentOperations} from './smart-document.js';
import {createResource, RESOURCE_SCHEMA, RESOURCE_PAYLOAD_FIELDS, RENDER_CONTENT_SCHEMA, renderContentCondition, resolveResourceBlock} from './resources.js';
import {EXTENSION_RESOURCE_SCHEMA} from './extension-resource.js';
import {BOARD_TAGS_SCHEMA,VISUAL_BOARD_LIMITS,VISUAL_BOARD_SCHEMA} from './visual-board.js';
import {BOARD_OPERATIONS_SCHEMA, checkBoardInput, planBoardAction} from './board-automation.js';
import {readBoard} from './board-query.js';
/** High-level automation actions compile to the very same immutable operations as the UI. */
import { applyOperations, comparePageOrder, createOperationDraft, LIMITS } from './operations.js';
import { trashDeletionPages } from './trash.js';
import { createPage, createBlock } from './wiki.js';
import { createTypedPageOperations, resolveTypedPage } from './typed-pages.js';
import { createHomeModule } from './home.js';
import { createNode, nodeEditPatch, makeId, emptyGraph, createTemplate, parseMermaid, preserveManualLayout, autoLayout, NODE_SHAPES } from './graph.js';
import { EDGE_LINE_TYPES, EDGE_BEND_LIMIT, EDGE_WAYPOINT_LIMIT, GROUP_FRAME_LIMIT, GRAPH_FONTS, NODE_MARKER_SIDES, NODE_MARKER_SHAPES, NOTE_STYLES } from './graph-appearance.js';
import { templateBlocks } from './template-blocks.js';
import { applyHomeEdit } from './home-edit.js';
import {planMarkdownResources} from './markdown-resource.js';
import { importMarkdown, importMarkdownGroup, prepareProjectImport } from './wiki-import.js';
import { parseMindmapText } from './mindmap.js';
import { prepareMindmapImport } from './mindmap-operations.js';
import { editsEdgeRoute, prepareGeneratedGraph } from './generated-graph-layout.js';

const ID={type:'string',pattern:'^[A-Za-z_][A-Za-z0-9_-]{0,63}$',maxLength:64};
const text=(maxLength=100000)=>({type:'string',maxLength});
const enumeration=(...values)=>({enum:values});
const number=(minimum,maximum)=>({type:'number',minimum,maximum});
const integer=(minimum,maximum)=>({type:'integer',minimum,maximum});
const array=(items,maxItems)=>({type:'array',items,maxItems});
const object=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false});
const contentObject=(properties,required)=>({...object(properties,required),allOf:[renderContentCondition(!required?.includes('type'))]});
const boolean={type:'boolean'};
const nullableID={anyOf:[ID,{type:'null'}]};
const anchor={anyOf:[ID,{type:'null'},{const:''}]};
const componentHeight={anyOf:[integer(32,2400),{type:'null'}]};
const color=enumeration('mint','blue','amber','rose','slate','violet');
const port=enumeration('auto','top','right','bottom','left');
const blockProperties={
  unconfigured:boolean,
  type:enumeration('markdown','heading','callout','image','video','pdf','model','diagram','pageLink','divider','code','spreadsheet','smartTable','plot','webgl','extension'),
  span:integer(1,12),height:componentHeight,content:RENDER_CONTENT_SCHEMA,caption:text(2000),url:text(4096),assetId:anchor,alt:text(2000),
  workbook:WORKBOOK_SCHEMA,smartTable:SMART_DOCUMENT_SCHEMA,plot:PLOT_SCHEMA,extension:EXTENSION_RESOURCE_SCHEMA,resourceId:anchor,docId:anchor,pageId:anchor,viewId:anchor,tone:enumeration('info','success','warning','neutral'),language:text(40),level:enumeration(2,3),
};
// Empty string is an unset reference; null is not accepted by the core block model.
for(const field of ['assetId','docId','pageId','resourceId','viewId']) blockProperties[field]={anyOf:[ID,{const:''}]};
const blockSchema=contentObject({id:ID,...blockProperties,modelNotes:MODEL_NOTES_SCHEMA},['type']);
const resourceProperties={board:VISUAL_BOARD_SCHEMA,name:{...text(120),minLength:1},workbook:WORKBOOK_SCHEMA,smartTable:SMART_DOCUMENT_SCHEMA,plot:PLOT_SCHEMA,content:RENDER_CONTENT_SCHEMA,language:text(40),extension:EXTENSION_RESOURCE_SCHEMA};
const pageProperties={title:{...text(160),minLength:1},summary:text(1000),icon:PAGE_ICON_SCHEMA,cover:enumeration('sage','blue','amber','rose','violet','slate'),tags:array(text(32),12)};
const graphPaintSchema={...text(7),pattern:'^#[0-9A-Fa-f]{6}$'};
const optionalGraphPaint={anyOf:[graphPaintSchema,{const:'none'}]};
// Keep the discoverable action contract aligned with core/graph-appearance.js.
const appearanceSchema={anyOf:[object({
  kind:enumeration('box','underline'),fill:optionalGraphPaint,stroke:optionalGraphPaint,text:graphPaintSchema,marker:optionalGraphPaint,
  fontSize:number(8,48),fontWeight:enumeration(400,600,700),fontFamily:enumeration(...Object.keys(GRAPH_FONTS)),
  fontStyle:enumeration('normal','italic'),textDecoration:enumeration('none','underline','line-through'),textAlign:enumeration('start','middle','end'),
  strokeWidth:number(0,8),strokeStyle:enumeration('solid','dashed','dotted'),radius:number(0,64),paddingX:number(0,64),paddingY:number(0,64),
  markerSide:enumeration(...NODE_MARKER_SIDES),markerShape:enumeration(...NODE_MARKER_SHAPES),
},['kind']),{type:'null'}]};
const nameRouterSchema={oneOf:[object({kind:{const:'anchor'},name:{...text(120),minLength:1,pattern:'\\S'},docId:ID,nodeId:ID},['kind','name']),object({kind:{const:'alias'},docId:ID,nodeId:ID},['kind','nodeId']),{type:'null'}]};
const noteSchema={anyOf:[object({style:enumeration(...NOTE_STYLES),anchor:object({kind:enumeration('node','group'),id:ID},['kind','id'])},['style']),{type:'null'}]};
const nodeProperties={nameRouter:nameRouterSchema,label:text(2048),x:number(-100000,100000),y:number(-100000,100000),width:number(16,4096),height:number(16,4096),shape:enumeration(...NODE_SHAPES),color,appearance:appearanceSchema,autoSize:boolean,note:noteSchema};
const bendCoordinate=number(-EDGE_BEND_LIMIT,EDGE_BEND_LIMIT);
const edgePoint=object({x:bendCoordinate,y:bendCoordinate},['x','y']);
const edgeProperties={source:ID,target:ID,sourcePort:port,targetPort:port,label:text(2048),direction:enumeration('forward','both','none'),style:enumeration('solid','dashed','thick'),routing:enumeration('mindmap-curve','mindmap-branch'),avoidObstacles:boolean,stroke:graphPaintSchema,
  lineType:enumeration(...EDGE_LINE_TYPES),bend:{anyOf:[edgePoint,{type:'null'}]},waypoints:array(edgePoint,EDGE_WAYPOINT_LIMIT),curveControls:{anyOf:[{...array(edgePoint,2),minItems:2},{...array(edgePoint,5),minItems:5},{type:'null'}]}};
const groupCoordinate=number(-GROUP_FRAME_LIMIT,GROUP_FRAME_LIMIT);
const groupProperties={collection:boolean,parentId:{anyOf:[ID,{type:'null'}]},label:text(2048),color,nodeIds:array(ID,2000),frame:object({x:groupCoordinate,y:groupCoordinate,width:number(48,GROUP_FRAME_LIMIT),height:number(40,GROUP_FRAME_LIMIT)},['x','y','width','height'])};
const graphSchema=object({direction:enumeration('LR','RL','TB','BT'),nodes:array(object({id:ID,...nodeProperties},['id','label','x','y','width','height','shape','color']),2000),edges:array(object({id:ID,...edgeProperties},['id','source','target','label','direction','style']),10000),groups:array(object({id:ID,...groupProperties},['id','label','color','nodeIds']),500)},['direction','nodes','edges','groups']);
const homeModuleProperties={title:text(160),span:integer(1,12),height:componentHeight,limit:integer(1,24),pageId:{anyOf:[ID,{const:''}]},pageIds:array(ID,24)};
const homeModuleSchema=object({id:ID,type:enumeration('featured','search','pages','recent','tags','graphs','content'),...homeModuleProperties,block:blockSchema},['id','type']);
const homeSchema=object({version:{const:1},title:text(160),modules:array(homeModuleSchema,40)},['version','title','modules']);
const definitions=[];
function define(name,title,properties,required=[],description='') {
  definitions.push({name,title,description:description||title,scope:'project',mutation:true,requiresRevision:true,parameters:object(properties,required)});
}
define('project.rename','修改项目名称',{name:{...text(120),minLength:1}},['name']);
define('resource.create','创建独立资料',{id:ID,type:enumeration(...Object.keys(RESOURCE_PAYLOAD_FIELDS)),...resourceProperties},['type','name']);
definitions.at(-1).parameters.allOf=[renderContentCondition()];
define('resource.update','修改共享资料',{resourceId:ID,patch:contentObject(resourceProperties)},['resourceId','patch']);
define('resource.remove','删除未被引用的资料',{resourceId:ID},['resourceId'],'页面（含归档）或首页仍有引用时拒绝删除。');
define('resource.duplicate','复制为独立资料',{resourceId:ID,id:ID,name:text(120)},['resourceId']);
define('page.create','创建页面',{id:ID,...pageProperties,markdownFile:object({name:text(256),sha256:text(64)},['name','sha256']),kind:enumeration('document','spreadsheet','smartTable','board'),resourceId:ID,parentId:nullableID,order:number(-1e9,1e9),template:enumeration('blank','guide','decision','howto'),blocks:array(blockSchema,250)},['title']);
define('board.edit','批量编辑白板元素及连线',{resourceId:ID,pageId:ID,operations:BOARD_OPERATIONS_SCHEMA},['operations'],
  '指定 resourceId 或未归档白板 pageId。用 element:add 新增带 ID 的元素，element:update 修改指定属性，element:remove 删除元素及相连的线，删除分组保留成员。坐标为绝对位置。各类对象均可用 tags 设置标签。');
definitions.at(-1).parameters.oneOf=[{required:['resourceId']},{required:['pageId']}];
define('page.update','修改页面属性',{pageId:ID,patch:object(pageProperties)},['pageId','patch']);
define('page.move','移动页面层级与顺序',{pageId:ID,parentId:nullableID,beforeId:anchor},['pageId','parentId']);
define('page.store','高压缩归档当前页面，子页面上移一级',{pageId:ID},['pageId']);
define('page.unstore','取消文档归档，恢复阅读与编辑',{pageId:ID},['pageId']);
define('page.archive','移入回收站（含子页面，非长期归档）',{pageId:ID},['pageId']);
define('page.restore','从回收站恢复页面及子页面',{pageId:ID},['pageId']);
define('page.purge','永久删除回收站页面及子页面',{pageId:ID},['pageId'],'仅删除已归档的页面及其已归档子页面，无法恢复；共享图表、资料和媒体原件保留，既有页面链接保留并显示缺失目标。');
define('trash.empty','清空回收站',{},[],'永久删除所有已归档页面，无法恢复；存在未归档子页面时拒绝执行。共享图表、资料和媒体原件及既有页面链接保留。');
define('page.duplicate','复制单页',{pageId:ID,id:ID,title:text(160),parentId:nullableID},['pageId'],'复制当前页面与内容块；图表和媒体仍引用同一项目中的原资源，不复制子页面。');
define('block.add','添加内容块',{...blockProperties,pageId:ID,id:ID,afterId:anchor,targetPageId:ID},['pageId','type']);
definitions.at(-1).parameters.allOf=[renderContentCondition()];
define('block.update','修改内容块',{pageId:ID,blockId:ID,patch:contentObject(blockProperties)},['pageId','blockId','patch']);
const sheetId=WORKBOOK_SCHEMA.properties.sheets.items.properties.id,range=object({startRow:integer(0,4999),endRow:integer(0,4999),startColumn:integer(0,99),endColumn:integer(0,99)},['startRow','endRow','startColumn','endColumn']);
const sheetStyle=WORKBOOK_SCHEMA.properties.sheets.items.properties.cells.additionalProperties.properties.style;
const sheetExtensions=WORKBOOK_SCHEMA.properties.extensions.properties;
const formatPatch=object(Object.fromEntries(Object.entries({...sheetStyle.properties,numberFormat:text(256)})
 .map(([key,schema])=>[key,{anyOf:[schema,{type:'null'}],description:'设为 null 清除该项格式。'}])));
const sheetEdit={anyOf:[
 object({kind:{const:'cells'},sheetId,cells:array(object({address:{...text(12),pattern:'^[A-Z]{1,3}[1-9][0-9]{0,3}$'},input:text(32767)},['address','input']),50000)},['kind','cells']),
 object({kind:{const:'clear'},sheetId,range,formats:boolean},['kind','range']),
 object({kind:{const:'format'},sheetId,range,patch:formatPatch},['kind','range','patch']),
 object({kind:enumeration('merge','unmerge'),sheetId,range},['kind','range']),
 object({kind:{const:'axis'},sheetId,axis:enumeration('row','column'),index:integer(0,5000),count:integer(1,5000),remove:boolean},['kind','axis','index','count']),
 object({kind:{const:'sheet.add'},sheetId,name:{...text(31),minLength:1}},['kind']),
 object({kind:{const:'sheet.rename'},sheetId,name:{...text(31),minLength:1}},['kind','sheetId','name']),
 object({kind:{const:'sheet.remove'},sheetId},['kind','sheetId']),
 object({kind:{const:'sheet.activate'},sheetId},['kind','sheetId']),
 object({kind:{const:'resize'},sheetId,axis:{const:'row'},index:integer(0,4999),size:integer(20,400)},['kind','axis','index','size']),
 object({kind:{const:'resize'},sheetId,axis:{const:'column'},index:integer(0,99),size:integer(36,600)},['kind','axis','index','size']),
 object({kind:{const:'view.upsert'},view:sheetExtensions.views.items},['kind','view']),
 object({kind:{const:'view.remove'},viewId:ID},['kind','viewId']),
 object({kind:{const:'floating.upsert'},floating:sheetExtensions.floating.items},['kind','floating']),
 object({kind:{const:'floating.remove'},floatingId:ID},['kind','floatingId']),
 object({kind:{const:'smartTable.upsert'},smartTable:sheetExtensions.smartTables.items},['kind','smartTable']),
 object({kind:{const:'smartTable.remove'},smartTableId:sheetExtensions.smartTables.items.properties.id},['kind','smartTableId'])
]};
define('spreadsheet.edit','编辑单元格、格式、行列、工作表、图表视图、悬浮组件与区域智能表格',{pageId:ID,blockId:ID,resourceId:ID,edit:sheetEdit},['edit'],'选择 resourceId 独立资料、pageId 电子表格页，或 pageId 与 blockId 内容块。upsert 按 ID 新建或替换完整定义，smartTable 仅指本工作簿内的数据区域。新增空白工作表可指定 sheetId。高级工作簿删除、重命名工作表和增删行列需通过高级编辑器。');
definitions.at(-1).parameters.anyOf=[object({resourceId:ID,edit:sheetEdit},['resourceId','edit']),object({pageId:ID,edit:sheetEdit},['pageId','edit']),object({pageId:ID,blockId:ID,edit:sheetEdit},['pageId','blockId','edit'])];
define('block.remove','删除内容块',{pageId:ID,blockId:ID},['pageId','blockId']);
define('block.move','调整内容块顺序或移至其他页面',{pageId:ID,blockId:ID,beforeId:anchor,targetPageId:ID},['pageId','blockId'],
  '可指定普通页面 targetPageId，保留内容块 ID 与共享资料引用。beforeId 是目标页的内容块 ID，默认追加到末尾。');
define('block.duplicate','复制内容块',{pageId:ID,blockId:ID,id:ID},['pageId','blockId']);
define('home.title','修改首页标题',{title:text(160)},['title']);
define('home.replace','替换首页布局',{home:homeSchema},['home'],'保存整份首页布局，继续校验四类基础模块及并发版本。');
define('home.module.add','添加首页模块',{id:ID,type:enumeration('featured','graphs','content'),...homeModuleProperties,block:blockSchema},['type']);
define('home.module.update','修改首页模块',{moduleId:ID,patch:object(homeModuleProperties)},['moduleId','patch']);
define('home.module.move','调整首页模块顺序',{moduleId:ID,toIndex:integer(0,39)},['moduleId','toIndex']);
define('home.module.remove','删除可选首页模块',{moduleId:ID},['moduleId']);
define('home.block.update','修改首页内容块',{moduleId:ID,patch:contentObject(Object.fromEntries(Object.entries(blockProperties).filter(([key])=>!['type','span','height'].includes(key))))},['moduleId','patch']);
define('document.create','创建图表文档',{id:ID,name:{...text(120),minLength:1},template:enumeration('blank','welcome','dag','complete'),source:text(500000),graph:graphSchema,preserveLayout:boolean},['name'],
  'AI 写入时自动整理新流程图，可用 preserveLayout:true 保留原排版。');
define('document.update','修改图表文档名称',{documentId:ID,name:{...text(120),minLength:1}},['documentId','name']);
define('document.remove','删除图表文档',{documentId:ID},['documentId'],'不能删除最后一个图表文档；既有页面引用保留，显示缺失目标。');
define('document.duplicate','复制图表文档',{documentId:ID,id:ID,name:text(120)},['documentId']);
define('graph.replace','替换图形数据',{documentId:ID,graph:graphSchema,preserveLayout:boolean},['documentId','graph'],
  'AI 写入默认整理节点布局，传 preserveLayout:true 保留提供的坐标。');
define('graph.source.apply','应用 Mermaid 源码',{documentId:ID,source:text(500000),preserveLayout:boolean},['documentId','source'],'能转换的流程图进入图形模式，默认保留匹配节点手工坐标与 pin；其他语法完整保留在源码模式。');
define('graph.layout','自动排列图表',{documentId:ID,mode:enumeration('layered','circle','grid')},['documentId','mode']);
define('graph.direction','修改图表方向',{documentId:ID,direction:enumeration('LR','RL','TB','BT')},['documentId','direction']);
define('graph.template','应用图表模板',{documentId:ID,template:enumeration('blank','welcome','dag','complete')},['documentId','template']);
define('node.create','添加节点',{documentId:ID,id:ID,...nodeProperties},['documentId']);
define('node.update','修改节点内容、形状与位置',{documentId:ID,nodeId:ID,patch:object(nodeProperties)},['documentId','nodeId','patch']);
define('node.remove','删除节点与关联连线',{documentId:ID,nodeId:ID},['documentId','nodeId']);
define('nodes.move','批量移动节点',{documentId:ID,positions:array(object({id:ID,x:nodeProperties.x,y:nodeProperties.y},['id','x','y']),2000)},['documentId','positions']);
define('nodes.duplicate','复制所选节点与内部连线',{documentId:ID,nodeIds:array(ID,2000),offset:object({x:nodeProperties.x,y:nodeProperties.y},['x','y'])},['documentId','nodeIds']);
define('nodes.connectAll','补齐所选节点之间的无向连线',{documentId:ID,nodeIds:array(ID,35)},['documentId','nodeIds'],'保留已有关系，每对节点只补一条无向关系；单次最多选择35个节点。');
define('nodes.group','将所选节点重新分组',{documentId:ID,id:ID,nodeIds:array(ID,2000),label:text(2048),color},['documentId','nodeIds']);
define('nodes.ungroup','取消包含所选节点的分组',{documentId:ID,nodeIds:array(ID,2000)},['documentId','nodeIds'],'与界面一致，取消所有包含所选节点的分组，节点和连线保持。');
define('edge.create','创建指定连接点的连线',{documentId:ID,id:ID,...edgeProperties},['documentId','source','target']);
define('edge.update','修改连线与两端 pin',{documentId:ID,edgeId:ID,patch:object(edgeProperties)},['documentId','edgeId','patch']);
define('edge.remove','删除连线',{documentId:ID,edgeId:ID},['documentId','edgeId']);
define('edge.reverse','交换连线起终点和 pin',{documentId:ID,edgeId:ID},['documentId','edgeId']);
define('group.create','创建节点分组',{documentId:ID,id:ID,...groupProperties},['documentId','nodeIds']);
define('group.update','修改节点分组',{documentId:ID,groupId:ID,patch:object(groupProperties)},['documentId','groupId','patch']);
define('group.remove','取消节点分组',{documentId:ID,groupId:ID},['documentId','groupId']);
const markdownSource=text(8*1024*1024);
const fileOptions={asResource:boolean,confirmSameName:boolean,targetPageId:ID,afterId:ID};
const singleMarkdown={...fileOptions,source:markdownSource,filename:text(256),replaceTitle:boolean,includeHome:boolean};
const multiMarkdown={...fileOptions,files:{...array(object({name:text(256),text:markdownSource},['name','text']),500),minItems:1},includeHome:boolean};
define('import.markdown','导入 Markdown 到当前项目',{...singleMarkdown,...multiMarkdown},[],
  '提供 source 或 files 二选一。asResource:true 将普通 .md 导入项目资料，按明确的图表标记生成图表，普通文档生成资料页。返回 pageIds、createdPageIds、documentIds、createdDocumentIds 和引用块 blockIds。指定 targetPageId 按文件顺序插入页面引用，可用 afterId 指定在哪个块后插入。同名不同内容需人工确认后传 confirmSameName:true 另建。普通导入时，单文件可用 targetPageId 追加到正文或白板，导入表格页会替换该页引用的表格。指定目标页时可用 replaceTitle 替换页面名，默认保留原名。批量导入会重连引用。仅 includeHome 为 true 时替换首页。');
definitions.at(-1).parameters.anyOf=[object(singleMarkdown,['source']),object(multiMarkdown,['files'])];
define('import.json','导入项目 JSON 到当前项目',{data:{anyOf:[{type:'object'},{type:'string',maxLength:8*1024*1024}]},includeHome:boolean},['data'],'追加页面和图表并重映射 ID；只有 includeHome:true 才替换首页。媒体文件本体请使用完整 ZIP 导入。');
const mindmapTarget={targetDocumentId:ID,position:object({x:nodeProperties.x,y:nodeProperties.y},['x','y']),pageTitle:text(160)};
define('import.mindmap','导入脑图文本或大纲',{source:text(8*1024*1024),format:enumeration('auto','xmind-json','xmind-xml','freemind','opml','markdown','text','html'),filename:text(256),...mindmapTarget},['source'],'将可识别脑图结构添加为新图表；指定 targetDocumentId 时合并单张脑图到现有画布。XMind ZIP 文件先调用 mindmaps/parse。');
define('import.graphs','导入已解析的图形文档',{documents:{...array(object({id:ID,name:{...text(120),minLength:1},mode:{const:'graph'},source:{const:''},graph:graphSchema},['name','mode','graph']),50),minItems:1},...mindmapTarget},['documents'],'用于接收 mindmaps/parse 返回的 documents。重映射所有 ID；指定目标画布时一次原子合并，保留原节点与固定连接点。');
const smartTableSchema=SMART_DOCUMENT_SCHEMA.properties.tables.items.properties;
const smartValues={type:'object',maxProperties:100,additionalProperties:true,description:'键为字段 ID，值按对应字段类型填写。'};
const smartField={...object(Object.fromEntries(['id','title','type','options','formula','defaultValue','required','unique','recordLinkSettings','lookupSettings'].map(key=>[key,smartTableSchema.fields.items.properties[key]])),['id','title','type']),additionalProperties:true,description:'其他字段设置见 /api/v1/schema.json 的 $defs.Block.properties.smartTable。'};
const smartRow=object({id:smartTableSchema.id,values:smartValues},['values']);
const smartTargets={resourceId:ID,pageId:ID,blockId:ID};
const smartTargetVariants=options=>[
  object({resourceId:ID,...options},['resourceId',...Object.keys(options).filter(key=>key==='operations')]),
  object({pageId:ID,...options},['pageId',...Object.keys(options).filter(key=>key==='operations')]),
  object({pageId:ID,blockId:ID,...options},['pageId','blockId',...Object.keys(options).filter(key=>key==='operations')]),
];
const smartOperationTypes=[
  'table:add','table:update','table:duplicate','table:remove','table:activate',
  'workdayCalendar:update','formulaDashboards:update',
  'field:add','field:update','field:remove','field:move','field:duplicate',
  'record:add','record:addMany','record:update','record:updateMany','record:remove','record:move','record:duplicate','record:addChoice',
  'record:style','record:pasteLinks',
  'view:add','view:update','view:duplicate','view:remove','view:move',
];
const smartLinks={anyOf:[array(smartTableSchema.id,100),{type:'null'}]};
const smartColor={anyOf:[smartTableSchema.records.items.properties.cellStyles.additionalProperties.properties.textColor,{type:'null'}]};
const smartStyles={...array({...object({fieldId:smartTableSchema.id,textColor:smartColor,fillColor:smartColor},['fieldId']),minProperties:2},100),minItems:1,
  description:'record:style 配合 recordIds 设置单元格文字和底色，颜色为 #RRGGBB，null 清除该项。'};
const smartOperations={...array(object({type:enumeration(...smartOperationTypes),tableId:smartTableSchema.id,
  table:object({id:smartTableSchema.id,title:smartTableSchema.title,description:smartTableSchema.description,fields:array(smartField,100),records:array(smartRow,5000),views:smartTableSchema.views,printTemplates:{type:'array'}}),patch:{type:'object'},field:{...smartField,required:[]},fieldId:smartTableSchema.id,
  record:smartRow,records:array({anyOf:[smartRow,object({recordId:smartTableSchema.id,values:smartValues},['recordId','values']),object({recordId:smartTableSchema.id,links:smartLinks},['recordId','links'])]},5000),recordIds:array(smartTableSchema.id,5000),recordId:smartTableSchema.id,values:smartValues,
  styles:smartStyles,links:smartLinks,calendar:{anyOf:[SMART_DOCUMENT_SCHEMA.properties.workdayCalendar,{type:'null'}]},formulaDashboards:SMART_DOCUMENT_SCHEMA.properties.formulaDashboards,
  view:{...smartTableSchema.views.items,required:[]},viewId:smartTableSchema.id,index:integer(0,5000),parentId:{anyOf:[smartTableSchema.id,{type:'null'}]},
  cascade:boolean,bidirectional:boolean,position:enumeration('before','after'),option:{},choiceChanges:{},
},['type']),1000),minItems:1};
define('smartTable.create','按字段和记录创建智能表格资料',{id:ID,name:resourceProperties.name,tableId:smartTableSchema.id,
  tableTitle:smartTableSchema.title,fields:{...array(smartField,100),minItems:1},views:smartTableSchema.views,records:array(smartRow,5000)},['name'],
  '提供字段 ID、标题和类型即可建表。记录 values 使用字段 ID。返回资料 ID 与表 ID，可在同一 project.batch 中嵌入页面。');
define('smartTable.edit','批量编辑智能表格的数据表、字段、记录、样式、关联、视图与工作日历',{...smartTargets,operations:smartOperations},['operations'],
  'table:activate 指定 tableId。record:pasteLinks 指定 tableId、fieldId 和 recordId 与 links，或逐行 records。workdayCalendar:update 设置 calendar，null 恢复默认。formulaDashboards:update 设置 formulaDashboards 中的名称与顺序。批次原子保存。');
definitions.at(-1).parameters.description='使用 resourceId、pageId 或 pageId 加 blockId 选择一个表格来源。';
definitions.at(-1).parameters.oneOf=[{required:['resourceId'],not:{anyOf:[{required:['pageId']},{required:['blockId']}]}},{required:['pageId'],not:{required:['resourceId']}}];
const boardKinds=VISUAL_BOARD_SCHEMA.properties.elements.items.oneOf.map(item=>item.properties.kind.const);
export const BOARD_QUERY_SCHEMA=object({
  resourceId:ID,pageId:ID,elementId:ID,elementIds:{...array(ID,200),minItems:1,uniqueItems:true},
  frameId:{...ID,description:'分组及其成员和内部连线，默认包含嵌套分组'},recursive:boolean,
  kinds:{...array(enumeration(...boardKinds),boardKinds.length),minItems:1,uniqueItems:true},
  tags:{...BOARD_TAGS_SCHEMA,minItems:1},tagMode:{enum:['all','any'],default:'all'},
  query:{...text(200),description:'搜索标题、文字、连线说明、媒体名称、链接和标签'},
  connectedTo:{...ID,description:'起点对象 ID，返回起点、所经连线和关联对象，按最短跳数排序'},
  direction:{enum:['any','out','in'],default:'any'},depth:{...integer(1,VISUAL_BOARD_LIMITS.elements),default:1},
  format:{enum:['full','summary','tags'],description:'full 完整对象，summary 略去笔画采样点，tags 分页统计匹配对象的标签'},
  offset:integer(0,VISUAL_BOARD_LIMITS.elements*VISUAL_BOARD_LIMITS.tags),limit:integer(1,100),
  expectedRevision:{...integer(0,Number.MAX_SAFE_INTEGER),description:'翻页时传首批 revision，防止混读版本'},
});
BOARD_QUERY_SCHEMA.oneOf=[{required:['resourceId']},{required:['pageId']}];
export function queryBoard(project,args) {
  assertSchema(args,BOARD_QUERY_SCHEMA);
  return readBoard(project,args);
}
const smartQueryOptions={tableId:smartTableSchema.id,viewId:smartTableSchema.id,query:text(1000),offset:integer(0,5000),limit:integer(1,200),fieldIds:array(smartTableSchema.id,100)};
export const SMART_TABLE_QUERY_SCHEMA=object({...smartTargets,...smartQueryOptions});
SMART_TABLE_QUERY_SCHEMA.anyOf=smartTargetVariants(smartQueryOptions);
export function querySmartTable(project,args,context){
  assertSchema(args,SMART_TABLE_QUERY_SCHEMA);
  return smartTableQuery(project,args,context);
}
const routePosition=object({x:nodeProperties.x,y:nodeProperties.y},['x','y']);
define('graph.router.create','创建可双向跳转的 NameRouter 节点对',{documentId:ID,targetDocumentId:ID,name:{...text(120),minLength:1,pattern:'\\S'},
  entryId:ID,exitId:ID,entryPosition:routePosition,exitPosition:routePosition},['documentId','name'],'同图可省略 targetDocumentId；跨图时需先创建两张图。返回双方节点 ID。');
define('graph.collection.create','将现有节点或 Collection 打包',{documentId:ID,id:ID,nodeIds:{...array(ID,2000),uniqueItems:true},collectionIds:{...array(ID,500),uniqueItems:true},parentId:ID,label:{...text(2048),minLength:1,pattern:'\\S'},color},['documentId'],
  'nodeIds 与 collectionIds 合计至少选两项。可用 parentId 指定新 Collection 的上级。保留节点和连线，双击展开。');
define('graph.collection.remove','解除 Collection 打包',{documentId:ID,collectionId:ID},['documentId','collectionId'],'保留 Collection 内的节点及所有连线。');
define('plot.example.create','创建内置函数绘图示例资料',{id:ID,example:enumeration('interference'),name:resourceProperties.name},['example']);
define('webgl.example.create','创建内置 WebGL 示例资料',{id:ID,example:enumeration('galaxy'),name:resourceProperties.name},['example']);
const batchNames=definitions.map(item=>item.name).filter(name=>!['page.store','page.unstore','page.purge','trash.empty','resource.remove'].includes(name)&&!name.startsWith('import.'));
define('project.batch','一次创建或编辑页面、资料和图表',{steps:{...array(object({
  action:enumeration(...batchNames),args:{type:'object'},
},['action','args']),64),minItems:1}},['steps'],
  '按顺序在同一草稿上执行，不支持嵌套。跨步骤引用时请在创建命令中显式传入 ID。整批经同一 expectedRevision 原子保存，支持 dryRun。失败时返回步骤编号。');
const byName=new Map(definitions.map(entry=>[entry.name,entry]));

export function getActionCatalog(){return structuredClone(definitions);}
export function getEntitySchemas(){return structuredClone({Resource:RESOURCE_SCHEMA,ResourcePatch:contentObject(resourceProperties),Block:blockSchema,Graph:graphSchema,Home:homeSchema,PagePatch:object(pageProperties),Node:object({id:ID,...nodeProperties}),Edge:object({id:ID,...edgeProperties}),Group:object({id:ID,...groupProperties})});}

function invalid(message,code='INVALID_ACTION') {
  const error=new Error(message);error.status=400;error.code=code;throw error;
}
function assertSchema(value,schema,path='args') {
  if(schema.anyOf){
    for(const candidate of schema.anyOf){try{assertSchema(value,candidate,path);return;}catch{}}
    invalid(`${path} 的类型或值不合法`);
  }
  if(Object.hasOwn(schema,'const')&&value!==schema.const)invalid(`${path} 必须为 ${JSON.stringify(schema.const)}`);
  if(schema.enum&&!schema.enum.includes(value))invalid(`${path} 的值不受支持`);
  if(schema.type==='null'&&value!==null)invalid(`${path} 必须为 null`);
  if(schema.type==='boolean'&&typeof value!=='boolean')invalid(`${path} 必须为布尔值`);
  if(schema.type==='string'){
    if(typeof value!=='string'||value.length>(schema.maxLength??Infinity)||value.length<(schema.minLength??0)||(schema.pattern&&!new RegExp(schema.pattern).test(value)))invalid(`${path} 的文本或标识符不合法`);
  }
  if(schema.type==='number'||schema.type==='integer'){
    if(typeof value!=='number'||!Number.isFinite(value)||(schema.type==='integer'&&!Number.isSafeInteger(value))||value<(schema.minimum??-Infinity)||value>(schema.maximum??Infinity))invalid(`${path} 的数值不合法`);
  }
  if(schema.type==='array'){
    if(!Array.isArray(value)||value.length<(schema.minItems??0)||value.length>(schema.maxItems??Infinity))invalid(`${path} 的列表不合法或超过数量限制`);
    if(schema.uniqueItems&&new Set(value).size!==value.length)invalid(`${path} 不能包含重复项`);
    if(schema.items)value.forEach((item,index)=>assertSchema(item,schema.items,`${path}[${index}]`));
  }
  if(schema.type==='object'){
    if(!value||Array.isArray(value)||typeof value!=='object'||![Object.prototype,null].includes(Object.getPrototypeOf(value)))invalid(`${path} 必须为对象`);
    for(const name of schema.required??[])if(!Object.hasOwn(value,name))invalid(`${path}.${name} 必须填写`);
    for(const [name,item] of Object.entries(value)){
      if(Object.hasOwn(schema.properties??{},name))assertSchema(item,schema.properties[name],`${path}.${name}`);
      else if(schema.additionalProperties&&typeof schema.additionalProperties==='object')assertSchema(item,schema.additionalProperties,`${path}.${name}`);
      else if(schema.additionalProperties===false)invalid(`${path}.${name} 不受支持`);
    }
  }
}
function find(items,id,label){const item=items.find(item=>item.id===id);if(!item)invalid(`${label}不存在：${id}`,'ENTITY_NOT_FOUND');return item;}
const expected=(current,patch)=>Object.fromEntries(Object.keys(patch).map(key=>[key,structuredClone(key==='resourceId'||key==='viewId'?current[key]||'':key==='height'?current[key]??null:key==='unconfigured'?current[key]===true:current[key])]));
const without=(value,fields)=>Object.fromEntries(Object.entries(value).filter(([key])=>!fields.includes(key)));

/** Pure planning: validates input and resulting snapshot but never saves or changes the input. */
export function compileAction(project,action,args={},context={}) {
  if (context.layoutGeneratedGraphs) context={...context,graphChanges:new Map()};
  const planned = planAction(project, action, args, context);
  if (action !== 'project.batch') {
    if (context.graphChanges?.size) {
      const draft=createOperationDraft(project,{...context,compact:true});
      draft.apply(planned.ops);
      finishGeneratedGraphs(project,draft,planned.ops,planned.result,context.graphChanges);
      draft.finish();
    } else applyOperations(project, planned.ops, {...context,compact:true});
  }
  return planned;
}

/** Native MCP writes use the same layout pass as named actions. */
export function planGeneratedGraphOperations(project,input,context={}) {
  const changes=new Map();
  for(const op of input){
    const id=op?.kind==='doc:add'?op.document?.id:op?.docId;
    if(!id)continue;
    let change=changes.get(id);
    if(!change)change={edges:new Set()};
    switch(op.kind){
      case 'doc:add':
        if(op.document.mode!=='graph'||op.document.markdownFile||op.document.source&&parseMermaid(op.document.source).hasLayout)continue;
        Object.assign(change,{full:true,allRoutes:true});break;
      case 'graph:replace':Object.assign(change,{full:true,allRoutes:true,layout:false});break;
      case 'node:add':change.newNodes=true;break;
      case 'node:update':case 'nodes:move':change.positions=true;break;
      case 'edge:add':change.edges.add(op.edge?.id);break;
      case 'edge:update':
        if(!op.patch||!editsEdgeRoute(op.patch))continue;
        change.edges.add(op.id);break;
      default:continue;
    }
    changes.set(id,change);
  }
  if(!changes.size)return {ops:input,result:{}};
  const draft=createOperationDraft(project,{...context,compact:true}),ops=input.map(op=>({...op})),result={};
  draft.apply(ops);
  finishGeneratedGraphs(project,draft,ops,result,changes);
  draft.finish();
  return {ops,result};
}

function graphLayoutOperations(id,previous,next) {
  if(previous.groups.some((group,i)=>group!==next.groups[i]))return [{kind:'graph:replace',docId:id,graph:next}];
  const ops=[],positions=[];
  for (const [i,node] of next.nodes.entries()){
    const prior=previous.nodes[i];
    if(prior===node)continue;
    if(prior.x!==node.x||prior.y!==node.y)positions.push({id:node.id,x:node.x,y:node.y});
    if(prior.width!==node.width||prior.height!==node.height){
      if(node.autoSize===true)return [{kind:'graph:replace',docId:id,graph:next}];
      ops.push({kind:'node:update',docId:id,id:node.id,patch:{width:node.width,height:node.height}});
    }
  }
  if(positions.length)ops.push({kind:'nodes:move',docId:id,positions});
  for(const [i,edge] of next.edges.entries()){
    const prior=previous.edges[i];if(prior===edge)continue;
    const patch={};
    for(const key of ['avoidObstacles','sourcePort','targetPort','bend','waypoints','curveControls'])
      if(prior[key]!==edge[key])patch[key]=edge[key]??(key==='waypoints'?[]:null);
    if(Object.keys(patch).length)ops.push({kind:'edge:update',docId:id,id:edge.id,patch});
  }
  return ops;
}

function finishGeneratedGraphs(project,draft,ops,result,changes) {
  const summaries=[];
  for (const [id,change] of changes??[]) {
    const current=draft.project.documents.find(doc=>doc.id===id);
    if(current?.mode!=='graph')continue;
    const old=project.documents.find(doc=>doc.id===id&&doc.mode==='graph');
    const {graph,resetRoutes}=prepareGeneratedGraph(current.graph,old?.graph,change);
    if(['nodes','edges','groups'].every(key=>graph[key].every((item,i)=>item===current.graph[key][i])))continue;
    const latest=ops.findLast(op=>op.document?.id===id||op.docId===id&&op.kind!=='doc:update');
    // When no later action changes the graph, carry the arranged graph in
    // the original operation instead of sending two full copies.
    if(latest?.kind==='doc:add'||latest?.kind==='graph:replace'){
      if(latest.kind==='doc:add')latest.document={...latest.document,graph};
      else latest.graph=graph;
      current.graph=graph;
    }else{
      const delta=graphLayoutOperations(id,current.graph,graph);
      const replacement={kind:'graph:replace',docId:id,graph};
      const additions=ops.length+delta.length<=LIMITS.operations&&JSON.stringify(delta).length<JSON.stringify(replacement).length?delta:[replacement];
      draft.apply(additions);ops.push(...additions);
    }
    summaries.push({documentId:id,resetRoutes});
  }
  if(summaries.length)result.graphLayout=summaries;
}

function planAction(project,action,args,context,batched=false) {
  context.validateAction?.(project,action,args);
  const definition=byName.get(action);
  if(!definition)invalid(`不支持的操作：${String(action).slice(0,80)}`,'ACTION_NOT_FOUND');
  assertSchema(args,definition.parameters);
  const a=structuredClone(args),ops=[],result={};
  const page=()=>find(project.pages,a.pageId,'页面');
  const block=()=>find(page().blocks,a.blockId,'内容块');
  const doc=()=>find(project.documents,a.documentId,'图表文档');
  function graphChange(id,patch,edgeId) {
    const changes=context.graphChanges;
    if(!changes)return;
    if(!changes.has(id))changes.set(id,{edges:new Set()});
    const change=changes.get(id);
    Object.assign(change,patch);
    if(edgeId)change.edges.add(edgeId);
  }
  const resource=()=>find(project.resources||[],a.resourceId,'资料');
  const graphical=()=>{const value=doc();if(value.mode!=='graph')invalid('当前文档为源码模式，请先转换为图形');return value;};
  const homeEdit=edit=>{
    let current = project.home;
    if (edit.kind === 'block') {
      current = {...current,modules:current.modules.map(module=>module.id === edit.id && module.block?.resourceId
        ? {...module,block:resolveResourceBlock(project,module.block)} : module)};
    }
    ops.push({kind:'home:replace',expected:current,home:applyHomeEdit(current,edit,project)});
  };
  const replaceGraph=(value,source='')=>{
    const current=doc();
    if(current.mode!=='graph'||current.source!==source)ops.push({kind:'doc:update',docId:current.id,patch:{mode:'graph',source}});
    ops.push({kind:'graph:replace',docId:current.id,graph:value});
  };
  switch(action){
    case 'project.batch':{
      const draft=createOperationDraft(project,{...context,compact:true});
      result.steps=[];
      for(const [index,step] of a.steps.entries()){
        try{
          const planned=planAction(draft.project,step.action,step.args,context,a.steps.length>1);
          draft.apply(planned.ops);
          ops.push(...planned.ops);
          result.steps.push({action:step.action,result:planned.result});
        }catch(error){error.message=`第 ${index+1} 步 (${step.action})：${error.message}`;throw error;}
      }
      finishGeneratedGraphs(project,draft,ops,result,context.graphChanges);
      draft.finish();
      break;
    }
    case 'smartTable.create':{
      const value=createSmartTableResource(a,context);
      ops.push({kind:'resource:add',resource:value});
      result.resourceId=value.id;result.tableId=value.smartTable.activeTableId;
      break;
    }
    case 'smartTable.edit':{
      const current=smartTableTarget(project,a), smartTable=applySmartDocumentOperations(current.smartTable,a.operations,context);
      const patch={smartTable};
      if(project.resources?.some(item=>item===current)){
        ops.push({kind:'resource:update',resourceId:current.id,patch,expected:{smartTable:current.smartTable}});result.resourceId=current.id;
      }else{
        ops.push({kind:'block:update',pageId:a.pageId,id:current.id,patch,expected:{smartTable:current.smartTable,resourceId:''}});result.blockId=current.id;
      }
      result.tableId=smartTable.activeTableId;
      break;
    }
    case 'plot.example.create':case 'webgl.example.create':{
      const plot=action==='plot.example.create', value=plot
        ?createResource('plot',{id:a.id,name:a.name??'双波源干涉',plot:plotTemplate(a.example)})
        :createResource('webgl',{id:a.id,name:a.name??'粒子星系',content:WEBGL_GALAXY_EXAMPLE,language:'javascript'});
      ops.push({kind:'resource:add',resource:value});result.resourceId=value.id;break;
    }
    case 'graph.router.create':{
      const source=graphical(),destination=a.targetDocumentId?find(project.documents,a.targetDocumentId,'目标图表'):source;
      const planned=routerPairOperations(source,destination,{...a,name:a.name.trim()});
      ops.push(...planned.ops);Object.assign(result,{documentId:source.id,targetDocumentId:destination.id,entryId:planned.entry.id,exitId:planned.exit.id});break;
    }
    case 'graph.collection.create':{
      const planned=collectionOperations(graphical(),a);
      ops.push(...planned.ops);result.collectionId=planned.group.id;break;
    }
    case 'graph.collection.remove':{
      const document=graphical(),group=find(document.graph.groups.filter(item=>item.collection),a.collectionId,'Collection');
      ops.push({kind:'group:remove',docId:document.id,id:group.id});result.collectionId=group.id;break;
    }
    case 'project.rename':ops.push({kind:'project:rename',name:a.name});break;
    case 'board.edit':return planBoardAction(project,a,batched);
    case 'resource.create':{
      if(a.type==='visualBoard'&&Object.keys(a).some(key=>!['id','name','type','board'].includes(key)))invalid('白板资料只能使用 board 作为内容');
      if(a.board!==undefined){if(a.type!=='visualBoard')invalid('仅白板资料支持 board 属性');checkBoardInput(a.board);}
      const value=createResource(a.type,a);ops.push({kind:'resource:add',resource:value});result.resourceId=value.id;break;}
    case 'resource.update':{
      const current=resource();
      if(a.patch.board!==undefined)checkBoardInput(a.patch.board,current.board);
      ops.push({kind:'resource:update',resourceId:current.id,patch:a.patch,expected:expected(current,a.patch)});result.resourceId=current.id;break;}
    case 'resource.remove':{const current=resource();ops.push({kind:'resource:remove',resourceId:current.id,expected:structuredClone(current)});result.resourceId=current.id;break;}
    case 'resource.duplicate':{const current=resource(),value=createResource(current.type,{...current,id:a.id??makeId('resource'),name:a.name??`${current.name.slice(0,115)} 副本`,createdAt:undefined,updatedAt:undefined,updatedBy:''});ops.push({kind:'resource:add',resource:value});result.resourceId=value.id;break;}
    case 'page.create':{
      if(a.markdownFile&&a.kind&&a.kind!=='document')invalid('仅普通页面可作为 Markdown 资料');
      if(['spreadsheet','smartTable','board'].includes(a.kind)){
        if(a.template&&a.template!=='blank')invalid('类型页面不支持普通页面模板');
        const planned=createTypedPageOperations(a.kind,a.title,without(a,['template']),project);
        ops.push(...planned.operations);result.pageId=planned.page.id;result.blockIds=[];
        if(planned.page.resourceId)result.resourceId=planned.page.resourceId;
      }else{
        const value=createPage(a.title,{...without(a,['template']),blocks:a.blocks??templateBlocks(a.template??'blank')});
        ops.push({kind:'page:add',page:value});result.pageId=value.id;result.blockIds=value.blocks.map(b=>b.id);
      }
      break;
    }
    case 'page.update':ops.push({kind:'page:update',pageId:page().id,patch:a.patch,expected:expected(page(),a.patch)});break;
    case 'page.move':ops.push({kind:'page:move',pageId:page().id,parentId:a.parentId,beforeId:a.beforeId??null});break;
    case 'page.store':case 'page.unstore':{
      const target=page(),store=action==='page.store';
      result.pageId=target.id;
      result.archived=store;
      result.parentId=!store&&project.pages.find(item=>item.id===target.parentId)?.archived?null:target.parentId;
      if(store)result.promotedPageIds=project.pages.filter(item=>item.parentId===target.id)
        .sort(comparePageOrder).map(item=>item.id);
      ops.push({kind:store?'page:store':'page:unstore',pageId:target.id});
      break;
    }
    case 'page.archive':case 'page.restore':ops.push({kind:'page:archive',pageId:page().id,archived:action==='page.archive'});break;
    case 'page.purge':case 'trash.empty':{
      const empty=action==='trash.empty',pageId=empty?undefined:page().id;
      const removed=trashDeletionPages(project,{pageId,empty,expectedRevision:project.revision});
      result.pageIds=removed.map(item=>item.id);result.pageCount=removed.length;
      ops.push({kind:empty?'trash:empty':'page:purge',...(empty?{}:{pageId}),expectedRevision:project.revision});break;
    }
    case 'page.duplicate':{
      if(page().vault)invalid('请先取消文档归档');
      const original=page(),value=createPage(a.title??`${original.title.slice(0,155)} 副本`,{
        ...original,markdownFile:undefined,id:a.id??makeId('page'),parentId:a.parentId===undefined?original.parentId:a.parentId,archived:false,
        createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),updatedBy:'',
        blocks:original.blocks.map(b=>({...b,id:makeId('block')}))
      });
      // createPage's explicit title argument wins over copied properties.
      value.title=a.title??`${original.title.slice(0,155)} 副本`;
      ops.push({kind:'page:add',page:value});result.pageId=value.id;result.blockIds=value.blocks.map(b=>b.id);break;
    }
    case 'block.add':{
      page();
      if(a.targetPageId!==undefined&&a.type!=='pageLink')invalid('只有页面链接组件可以设置 targetPageId');
      const value=createBlock(a.type,{...without(a,['pageId','afterId','targetPageId']),...(a.targetPageId?{pageId:a.targetPageId}:{})});
      ops.push({kind:'block:add',pageId:a.pageId,block:value,afterId:a.afterId??null});result.blockId=value.id;break;
    }
    case 'spreadsheet.edit':{
      const typedPage=!a.resourceId&&!a.blockId?page():null;
      const typed=typedPage?resolveTypedPage(project,typedPage):null;
      if(typedPage&&(typed?.kind!=='spreadsheet'||typedPage.archived))invalid('请提供活动电子表格页，或指定内容块');
      const current=a.resourceId?resource():typed?.resource??block();
      if(current.type!=='spreadsheet'||current.unconfigured)invalid('请选择已配置的电子表格');
      const resolved=resolveResourceBlock(project,current);
      const workbook=editWorkbook(resolved.workbook,a.edit,project);
      if(a.edit.kind.startsWith('sheet.'))result.activeSheet=workbook.activeSheet;
      if(a.edit.view)result.viewId=a.edit.view.id;
      if(a.edit.floating)result.floatingId=a.edit.floating.id;
      if(a.edit.smartTable)result.smartTableId=a.edit.smartTable.id;
      if(a.resourceId||typed){ops.push({kind:'resource:update',resourceId:current.id,patch:{workbook},expected:{workbook:current.workbook}});result.resourceId=current.id;}
      else {ops.push({kind:'block:update',pageId:a.pageId,id:current.id,patch:{workbook},expected:{workbook:resolved.workbook,resourceId:current.resourceId||''}});result.blockId=current.id;}
      break;
    }
    case 'block.update':{
      const current=resolveResourceBlock(project,block()),prior=expected(current,a.patch);
      if((RESOURCE_PAYLOAD_FIELDS[current.type]||[]).some(key=>Object.hasOwn(a.patch,key)))prior.resourceId=current.resourceId||'';
      ops.push({kind:'block:update',pageId:a.pageId,id:current.id,patch:a.patch,expected:prior});break;
    }
    case 'block.remove':ops.push({kind:'block:remove',pageId:a.pageId,id:block().id});break;
    case 'block.move':{
      const original=block(), targetId=a.targetPageId??a.pageId;
      if(targetId!==a.pageId){
        const target=find(project.pages,targetId,'目标页面');
        if(target.archived || (target.kind??'document')!=='document')invalid('目标必须是未归档的普通页面');
        if(target.blocks.some(item=>item.id===original.id))invalid('目标页面已包含同名内容块 ID');
        if(a.beforeId)find(target.blocks,a.beforeId,'目标位置');
        ops.push({kind:'block:add',pageId:targetId,block:structuredClone(original)},
          {kind:'block:remove',pageId:a.pageId,id:original.id});
        Object.assign(result,{pageId:targetId,blockId:original.id,sourcePageId:a.pageId});
      }
      if(targetId===a.pageId||a.beforeId)ops.push({kind:'block:move',pageId:targetId,id:original.id,beforeId:a.beforeId??null});
      break;
    }
    case 'block.duplicate':{
      const original=block(),value={...original,id:a.id??makeId('block')};
      ops.push({kind:'block:add',pageId:a.pageId,block:value,afterId:original.id});result.blockId=value.id;break;
    }
    case 'home.title':homeEdit({kind:'title',value:a.title});break;
    case 'home.replace':ops.push({kind:'home:replace',expected:project.home,home:a.home});break;
    case 'home.module.add':{
      const value=createHomeModule(a.type,a),home=structuredClone(project.home);home.modules.push(value);
      ops.push({kind:'home:replace',expected:project.home,home});result.moduleId=value.id;if(value.block)result.blockId=value.block.id;break;
    }
    case 'home.module.update':homeEdit({kind:'module',id:a.moduleId,patch:a.patch});break;
    case 'home.module.move':homeEdit({kind:'move',id:a.moduleId,toIndex:a.toIndex});break;
    case 'home.module.remove':homeEdit({kind:'remove',id:a.moduleId});break;
    case 'home.block.update':homeEdit({kind:'block',id:a.moduleId,patch:a.patch});break;
    case 'document.create':{
      if(a.graph!==undefined&&a.source!==undefined)invalid('graph 与 source 只能提供一个');
      const value={id:a.id??makeId('doc'),name:a.name,mode:'graph',source:'',graph:a.graph??createTemplate(a.template??'blank')};
      if(a.source!==undefined){const parsed=parseMermaid(a.source);value.source=a.source;value.mode=parsed.unsupported?'text':'graph';value.graph=parsed.graph??emptyGraph();result.warnings=parsed.warnings;
        if(parsed.graph&&!parsed.hasLayout&&a.preserveLayout!==true)graphChange(value.id,{full:true,allRoutes:true});
      }else if(a.graph&&a.preserveLayout!==true)graphChange(value.id,{full:true,allRoutes:true});
      ops.push({kind:'doc:add',document:value});result.documentId=value.id;break;
    }
    case 'document.update':ops.push({kind:'doc:update',docId:doc().id,patch:{name:a.name}});break;
    case 'document.remove':ops.push({kind:'doc:remove',docId:doc().id});break;
    case 'document.duplicate':{
      const original=doc(),value={...structuredClone(original),markdownFile:undefined,id:a.id??makeId('doc'),name:a.name??`${original.name.slice(0,115)} 副本`};
      ops.push({kind:'doc:add',document:value});result.documentId=value.id;break;
    }
    case 'graph.replace':
      replaceGraph(a.graph);context.graphChanges?.delete(a.documentId);
      if(a.preserveLayout!==true)graphChange(a.documentId,{full:true,allRoutes:true});
      break;
    case 'graph.source.apply':{
      const current=doc(),parsed=parseMermaid(a.source);result.warnings=parsed.warnings;
      context.graphChanges?.delete(current.id);
      if(parsed.unsupported)ops.push({kind:'doc:update',docId:current.id,patch:{mode:'text',source:a.source}});
      else {
        const preserve=a.preserveLayout!==false&&!parsed.hasLayout;
        replaceGraph(preserve?preserveManualLayout(parsed.graph,current.graph):parsed.graph,a.source);
        if(!parsed.hasLayout||a.preserveLayout===false)
          graphChange(current.id,{full:a.preserveLayout===false||preserve&&!current.graph.nodes.length,
            source:true,allRoutes:!preserve,newNodes:preserve});
      }
      result.mode=parsed.unsupported?'text':'graph';break;
    }
    case 'graph.layout':{
      const value=graphical(),next=autoLayout(value.graph,a.mode);
      ops.push({kind:'nodes:move',docId:value.id,positions:next.nodes.map(({id,x,y})=>({id,x,y}))});
      graphChange(value.id,{layout:true,positions:true,allRoutes:true});break;
    }
    case 'graph.direction':ops.push({kind:'graph:direction',docId:graphical().id,direction:a.direction});break;
    case 'graph.template':replaceGraph(createTemplate(a.template));context.graphChanges?.delete(a.documentId);break;
    case 'node.create':{
      const value=createNode(a.label??'新节点',a.x??0,a.y??0,{autoSize:a.width===undefined&&a.height===undefined,...without(a,['documentId'])});
      ops.push({kind:'node:add',docId:graphical().id,node:value});graphChange(a.documentId,{newNodes:true});result.nodeId=value.id;break;
    }
    case 'node.update':case 'node.remove':{
      const value=graphical(),node=find(value.graph.nodes,a.nodeId,'节点');
      ops.push({kind:action==='node.update'?'node:update':'node:remove',docId:value.id,id:a.nodeId,...(a.patch?{patch:nodeEditPatch(node,a.patch)}:{})});
      if(a.patch)graphChange(value.id,{positions:true});break;
    }
    case 'nodes.move':{
      const value=graphical();for(const position of a.positions)find(value.graph.nodes,position.id,'节点');
      ops.push({kind:'nodes:move',docId:value.id,positions:a.positions});graphChange(value.id,{positions:true});break;
    }
    case 'nodes.duplicate':case 'nodes.connectAll':case 'nodes.group':case 'nodes.ungroup':{
      const value=graphical(),ids=[...new Set(a.nodeIds)];
      if(ids.length!==a.nodeIds.length||!ids.length)invalid('nodeIds 必须包含不重复的节点');
      const selected=new Set(ids),nodes=ids.map(id=>find(value.graph.nodes,id,'节点'));
      if(action==='nodes.duplicate'){
        const mapping=new Map(nodes.map(node=>[node.id,makeId('n')])),offset=a.offset??{x:35,y:35};
        const copies=nodes.map(node=>{
          const route=node.nameRouter;
          const target=route&&(!route.docId||route.docId===value.id)?mapping.get(route.nodeId):undefined;
          const anchor=node.note?.anchor;
          return {...node,id:mapping.get(node.id),x:node.x+offset.x,y:node.y+offset.y,
            ...(target?{nameRouter:route.kind==='anchor'?{kind:'anchor',name:route.name,nodeId:target}:{kind:'alias',nodeId:target}}:{}),
            ...(anchor?.kind==='node'&&mapping.has(anchor.id)?{note:{...node.note,anchor:{kind:'node',id:mapping.get(anchor.id)}}}:{}),
          };
        });
        const edges=value.graph.edges.filter(edge=>selected.has(edge.source)&&selected.has(edge.target)).map(edge=>({...edge,id:makeId('edge'),source:mapping.get(edge.source),target:mapping.get(edge.target)}));
        ops.push(...copies.map(node=>({kind:'node:add',docId:value.id,node})),...edges.map(edge=>({kind:'edge:add',docId:value.id,edge})));
        result.nodeIds=copies.map(node=>node.id);result.edgeIds=edges.map(edge=>edge.id);
      }else if(action==='nodes.connectAll'){
        if(ids.length<2)invalid('请至少选择两个节点');
        const pairs=new Set(value.graph.edges.map(edge=>[edge.source,edge.target].sort().join(':'))),created=[];
        for(let i=0;i<ids.length;i++)for(let j=i+1;j<ids.length;j++)if(!nodes[i].note&&!nodes[j].note&&!pairs.has([ids[i],ids[j]].sort().join(':'))){
          const edge={id:makeId('edge'),source:ids[i],target:ids[j],label:'',direction:'none',style:'solid'};
          ops.push({kind:'edge:add',docId:value.id,edge});created.push(edge.id);
        }
        result.edgeIds=created;
      }else{
        for(const group of value.graph.groups){
          if(!group.nodeIds.some(id=>selected.has(id)))continue;
          const rest=group.nodeIds.filter(id=>!selected.has(id));
          const retained=rest.length||group.collection||group.parentId||value.graph.groups.some(child=>child.parentId===group.id);
          ops.push(action==='nodes.group'&&retained?{kind:'group:update',docId:value.id,id:group.id,patch:{nodeIds:rest}}:{kind:'group:remove',docId:value.id,id:group.id});
        }
        if(action==='nodes.group'){
          const group={id:a.id??makeId('group'),label:a.label??'分组',color:a.color??'slate',nodeIds:ids};
          ops.push({kind:'group:add',docId:value.id,group});result.groupId=group.id;
        }
      }
      break;
    }
    case 'edge.create':{
      const port=context.graphChanges?'auto':undefined;
      const value={id:makeId('edge'),label:'',direction:'forward',style:'solid',sourcePort:port??'right',targetPort:port??'left',...without(a,['documentId'])};
      ops.push({kind:'edge:add',docId:graphical().id,edge:value});graphChange(a.documentId,{},value.id);result.edgeId=value.id;break;
    }
    case 'edge.update':case 'edge.remove':case 'edge.reverse':{
      const value=graphical(),edge=find(value.graph.edges,a.edgeId,'连线');
      const patch=action==='edge.reverse'?{source:edge.target,target:edge.source,sourcePort:edge.targetPort??'auto',targetPort:edge.sourcePort??'auto',...(edge.waypoints?.length?{waypoints:edge.waypoints.slice().reverse()}:{}),...(edge.curveControls?{curveControls:edge.curveControls.slice().reverse()}:{})}:a.patch;
      ops.push({kind:action==='edge.remove'?'edge:remove':'edge:update',docId:value.id,id:edge.id,...(patch?{patch}:{})});
      if(patch&&editsEdgeRoute(patch))graphChange(value.id,{},edge.id);break;
    }
    case 'group.create':{
      const value={id:makeId('group'),label:'分组',color:'slate',...without(a,['documentId'])};
      ops.push({kind:'group:add',docId:graphical().id,group:value});result.groupId=value.id;break;
    }
    case 'group.update':case 'group.remove':{
      const value=graphical();find(value.graph.groups,a.groupId,'分组');
      ops.push({kind:action==='group.update'?'group:update':'group:remove',docId:value.id,id:a.groupId,...(a.patch?{patch:a.patch}:{})});break;
    }
    case 'import.mindmap':case 'import.graphs':{
      const parsed=action==='import.mindmap'?parseMindmapText(a.source,{format:a.format??'auto',filename:a.filename??'导入脑图.txt'}):{documents:a.documents,warnings:[]};
      const imported=prepareMindmapImport(project,parsed,{targetDocumentId:a.targetDocumentId,position:a.position,pageTitle:a.pageTitle});
      ops.push(...imported.ops);Object.assign(result,imported.result);break;
    }
    case 'import.markdown':{
      if(a.asResource){
        if(a.replaceTitle||a.includeHome)invalid('作为资料导入时请勿替换标题或首页');
        if(a.afterId&&!a.targetPageId)invalid('指定 afterId 时需要 targetPageId');
        const plan=planMarkdownResources(a.files??[{name:a.filename??'文档.md',text:a.source}],project,{targetPageId:a.targetPageId,afterId:a.afterId,layoutGeneratedGraphs:context.layoutGeneratedGraphs});
        if(!plan.references)invalid('络简快照请使用普通导入');
        if(plan.conflicts.length&&!a.confirmSameName)invalid('存在同名不同内容或已归档的资料，请确认是否另建。','EXISTING_TARGET');
        ops.push(...plan.ops);
        result.pageIds=plan.references.filter(p=>!p.graph).map(p=>p.id);
        result.documentIds=plan.documentIds;
        result.createdDocumentIds=plan.documents.map(doc=>doc.id);
        result.createdPageIds=plan.pages.map(p=>p.id);
        result.blockIds=plan.ops.filter(op=>op.kind==='block:add').map(op=>op.block.id);
        result.warnings=plan.warnings;
        break;
      }
      if(a.afterId||a.files&&a.targetPageId)invalid('批量插入页面引用或指定位置时需要 asResource:true');
      if(a.targetPageId&&a.includeHome)invalid('向已有页面导入时不能替换首页');
      const imported=a.files ? importMarkdownGroup(a.files,project,{layoutGeneratedGraphs:context.layoutGeneratedGraphs})
        : importMarkdown(a.source,a.filename??'导入页面.md',project,{targetPageId:a.targetPageId,replaceTitle:a.replaceTitle,layoutGeneratedGraphs:context.layoutGeneratedGraphs});
      if(a.includeHome&&!imported.homeOperation)invalid('没有唯一可导入的首页布局');
      ops.push(...imported.ops);
      if(a.includeHome)ops.push(imported.homeOperation);
      result.pageIds=a.targetPageId?[a.targetPageId]:(imported.pages??[imported.page]).filter(Boolean).map(page=>page.id);
      result.documentIds=(imported.documents??[]).map(d=>d.id);
      result.resourceIds=(imported.resources??[]).map(r=>r.id);
      if(a.targetPageId){
        const target=project.pages.find(item=>item.id===a.targetPageId);
        if(target.resourceId&&!result.resourceIds.includes(target.resourceId))result.resourceIds.push(target.resourceId);
        result.pageId=target.id;
      }
      result.warnings=imported.warnings;
      result.homeIncluded=!!a.includeHome;
      break;
    }
    case 'import.json':{
      const imported=prepareProjectImport(a.data,project);ops.push(...imported.ops);
      if(a.includeHome&&imported.homeOperation)ops.push(imported.homeOperation);
      result.pageIds=imported.pages.map(p=>p.id);result.documentIds=imported.documents.map(d=>d.id);result.resourceIds=imported.resources.map(r=>r.id);result.warnings=imported.warnings;result.homeIncluded=Boolean(a.includeHome&&imported.homeOperation);break;
    }
    default:invalid('此操作尚未实现','ACTION_NOT_FOUND');
  }
  return {ops,result};
}
