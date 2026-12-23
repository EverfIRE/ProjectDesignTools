import { getActionCatalog } from './automation-actions.js';
import { flowSources, flowSourceKey } from '../public/core/flow-sources.js';
import { smartTableTarget } from '../public/core/smart-table-automation.js';

export const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
export const objectSchema = (properties, required = []) => ({ type:'object', properties, required, additionalProperties:false });
export const contentTypes = ['markdown','heading','callout','divider','code'];
const referenceTypes = ['extension','spreadsheet','smartTable','plot','webgl','diagram','pageLink','image','video','pdf','model'];
const blockLayout = ['id','type','span','height'];
const contentKeys = [...blockLayout,'content','tone','language','level'];
const fieldTypes = ['text','longText','number','currency','percent','progress','rating','date','time','checkbox','select','multiSelect','url','email','formula'];
const fieldProperties = ['id','title','type','options','required','unique','formula'];
const fieldPatchKeys = fieldProperties.filter(key => !['id','type'].includes(key));
const viewTypes = ['grid','kanban','calendar','gantt','flow','gallery'];
const viewOptions = ['flowFieldId','flowDirection','flowPositions','flowEmbeds','hiddenFieldIds','fieldOrder','columnWidths','freezeThroughFieldId','rowHeight','titleFieldId','groupFieldId','dateFieldId','startFieldId','endFieldId','coverFieldId','showFieldNames',
  'fieldGroups','filters','filterMode','sorts','groups','autoSort','recordOrder','headerColors','timelineColor','shadeWeekends','calendarLayout','conditionalFormats','summaries'];
const native = new Map(getActionCatalog().map(action => [action.name, action]));
export const aiActions = new Map();

function select(schema, keys) {
  return objectSchema(Object.fromEntries(keys.map(key => [key, schema.properties[key]])), (schema.required ?? []).filter(key => keys.includes(key)));
}
function permit(name, schema = native.get(name).parameters) {
  aiActions.set(name, { name, description:native.get(name).title, parameters:schema });
}

const page = select(native.get('page.create').parameters,
  ['id','title','summary','icon','cover','tags','kind','resourceId','parentId','order','template','blocks']);
const block = select(page.properties.blocks.items, [...contentKeys,'resourceId','viewId','docId','pageId','url','assetId','alt','caption','unconfigured']);
block.properties.type = { enum:[...contentTypes,...referenceTypes] };
page.properties.blocks = { type:'array', maxItems:30, items:block };
permit('page.create', page);
const nativeBlockAdd = native.get('block.add').parameters.properties;
permit('block.add', objectSchema({ ...block.properties, pageId:nativeBlockAdd.pageId, afterId:nativeBlockAdd.afterId, targetPageId:nativeBlockAdd.pageId }, ['pageId','type']));
const patchKeys = Object.keys(block.properties).filter(key => !['id','type'].includes(key));
const homePatchKeys = patchKeys.filter(key => !['span','height'].includes(key));
for (const [name, keys] of [['block.update',patchKeys],['home.block.update',homePatchKeys]]) {
  const schema = native.get(name).parameters;
  const patch = select(schema.properties.patch,keys);
  patch.properties.unconfigured = { const:false };
  permit(name,{...schema,properties:{...schema.properties,patch}});
}
const homeAdd = native.get('home.module.add').parameters;
permit('home.module.add', { ...homeAdd, properties:{ ...homeAdd.properties, block } });

// These actions already have closed, content-only schemas in the native planner.
// Keep the list explicit. New native endpoints must be reviewed before delegation.
for (const name of [
  'page.store','page.unstore','page.update','page.move','page.duplicate','block.move','block.duplicate',
  'home.title','home.module.update','home.module.move','home.module.remove',
  'document.create','document.update','document.duplicate','graph.source.apply','graph.direction','graph.layout',
  'node.create','node.update','nodes.move','nodes.duplicate','nodes.connectAll','nodes.group','nodes.ungroup',
  'edge.create','edge.update','edge.reverse','group.create','group.update','group.remove',
  'graph.router.create','graph.collection.create','graph.collection.remove',
  'plot.example.create','webgl.example.create','resource.duplicate','import.mindmap','import.graphs',
]) permit(name);
const markdown = select(native.get('import.markdown').parameters, ['source','filename','targetPageId','replaceTitle','asResource','afterId','confirmSameName']);
permit('import.markdown', { ...markdown, required:['source'] });
aiActions.get('import.markdown').description = '单份普通 Markdown。asResource:true 配合 filename 导入或复用资料，指定 targetPageId 可插入页面引用，afterId 可指定在哪个块后插入。同名冲突须经用户确认才能用 confirmSameName:true 另建。不作为资料时可追加正文并用 replaceTitle 改名。工程快照请在工作空间导入。';
const resourceCreate = select(native.get('resource.create').parameters, ['id','type','name','workbook','plot','content','language','extension','board']);
resourceCreate.properties.type = { enum:['spreadsheet','plot','webgl','extension','visualBoard'] };
permit('resource.create', resourceCreate);
const resourceUpdate = select(native.get('resource.update').parameters, ['resourceId','patch']);
resourceUpdate.properties.patch = select(resourceUpdate.properties.patch, ['name','plot','content','language','extension']);
permit('resource.update', resourceUpdate);
const board = structuredClone(native.get('board.edit').parameters);
const boardOperations = ['element:add','element:update'];
const boardItems = board.properties.operations.items;
boardItems.anyOf = boardItems.anyOf.filter(item => boardOperations.includes(item.properties.type.const));
permit('board.edit', board);

const spreadsheet = structuredClone(native.get('spreadsheet.edit').parameters);
const sheetEdits = ['cells','clear','format','merge','unmerge','sheet.add','sheet.rename','sheet.activate','resize',
  'view.upsert','floating.upsert','smartTable.upsert'];
const sheetEdit = spreadsheet.properties.edit;
sheetEdit.anyOf = sheetEdit.anyOf.filter(item => {
  const kind = item.properties.kind;
  return (kind.enum ?? [kind.const]).every(value => sheetEdits.includes(value));
});
sheetEdit.anyOf.find(item => item.properties.kind.const === 'cells').properties.cells.maxItems = 200;
// Describe the exclusive target separately, avoiding duplicate copies of edit schemas.
const tableTargets = [{ required:['resourceId'], not:{ anyOf:[{required:['pageId']},{required:['blockId']}] } },
  { required:['pageId'], not:{required:['resourceId']} }];
delete spreadsheet.anyOf;
spreadsheet.oneOf = tableTargets;
permit('spreadsheet.edit', spreadsheet);
const smartCreate = select(native.get('smartTable.create').parameters, ['id','name','tableId','tableTitle','fields','records','views']);
const fieldSchema = select(smartCreate.properties.fields.items, fieldProperties);
fieldSchema.properties.type = { enum:[...fieldTypes,'recordLink'] };
fieldSchema.properties.recordLinkSettings = objectSchema({
  tableId:smartCreate.properties.tableId,multiple:{type:'boolean'},
},['tableId','multiple']);
fieldSchema.allOf=[{
  if:{properties:{type:{const:'recordLink'}},required:['type']},
  then:{required:['recordLinkSettings']},else:{not:{required:['recordLinkSettings']}},
}];
smartCreate.properties.fields = { ...smartCreate.properties.fields, items:fieldSchema };
smartCreate.properties.records = { ...smartCreate.properties.records, maxItems:25 };
const smart = native.get('smartTable.edit').parameters;
const op = smart.properties.operations.items.properties;
const viewSchema = select(op.view, ['id','title','type','options']);
viewSchema.properties.type = { enum:viewTypes };
viewSchema.properties.options = select(viewSchema.properties.options, viewOptions);
smartCreate.properties.views = { ...smartCreate.properties.views, items:{ ...viewSchema, required:['id','title','type'] } };
permit('smartTable.create', smartCreate);
const tablePatch = select(op.table, ['title','description']);
const newTable = objectSchema({ id:op.tableId, ...tablePatch.properties, fields:smartCreate.properties.fields }, ['id','title','fields']);
const rows = items => ({ type:'array', items, minItems:1, maxItems:25 });
const smartOperations = new Map([
  ['table:add', { table:newTable }], ['table:activate', {}], ['table:update', { patch:tablePatch }],
  ['record:add', { record:op.record }], ['record:update', { recordId:op.recordId, values:op.values }],
  ['record:addMany', { records:rows(op.record) }],
  ['record:updateMany', { records:rows(objectSchema({recordId:op.recordId,values:op.values}, ['recordId','values'])) }],
  ['record:move', { recordId:op.recordId, index:op.index }],
  ['record:style', { recordIds:rows(op.recordId), styles:op.styles }],
  ['field:add', { field:fieldSchema }], ['field:update', { fieldId:op.fieldId, patch:select(fieldSchema, fieldPatchKeys) }],
  ['field:move', { fieldId:op.fieldId, index:op.index }],
  ['view:add', { view:viewSchema }], ['view:update', { viewId:op.viewId, patch:select(viewSchema, ['title','type','options']) }],
  ['view:move', { viewId:op.viewId, index:op.index }], ['view:duplicate', { viewId:op.viewId }],
]);
const smartOperationSchemas = [...smartOperations].map(([type, fields]) => {
  const properties = type === 'table:add' ? fields : { tableId:op.tableId, ...fields };
  return objectSchema({ type:{ const:type }, ...properties }, ['type',...Object.keys(properties)]);
});
permit('smartTable.edit', { ...objectSchema({ ...select(smart, ['pageId','blockId','resourceId']).properties,
  operations:{ type:'array', minItems:1, maxItems:25, items:{ oneOf:smartOperationSchemas } } }, ['operations']), oneOf:tableTargets });
aiActions.get('smartTable.edit').description = '批量编辑普通数据表的字段、记录、样式和非表单视图';

const batchNames = native.get('project.batch').parameters.properties.steps.items.properties.action.enum;
const stepNames = [...aiActions.keys()].filter(name => batchNames.includes(name));
permit('project.batch', objectSchema({ steps:{ type:'array', minItems:1, maxItems:64,
  items:objectSchema({ action:{ enum:stepNames }, args:{ type:'object' } }, ['action','args']) } }, ['steps']));

function fail(status, code, message) { throw Object.assign(Error(message), { status, code }); }
function forbidden(message = 'AI 授权不包含此操作') { fail(403, 'AI_ACTION_FORBIDDEN', message); }
function check(data, allowed) {
  if (!isObject(data) || Object.keys(data).some(key => !allowed.includes(key))) fail(400, 'AI_INVALID_INPUT', '参数无效或包含未允许的字段');
}
function find(list, id) { return list.find(item => item.id === id) ?? fail(404, 'AI_TARGET_NOT_FOUND', '找不到指定内容'); }
function activePage(project, id) { return find(project.pages.filter(item => !item.archived), id); }
function matchingResource(project, id, type) {
  const resource = find(project.resources, id);
  if (resource.type !== type) fail(400, 'AI_INVALID_INPUT', '资料类型与页面或组件不一致');
  return resource;
}
function checkBlock(project, change, current, home = false) {
  const type = current ? current.type : change?.type;
  const layout = !current ? blockLayout : home ? [] : ['span','height'];
  if (contentTypes.includes(type)) {
    check(change, [...layout,'content','tone','language','level']);
    return;
  }
  if (type === 'image' || type === 'video' || type === 'pdf' || type === 'model') {
    check(change,[...layout,'url','assetId','alt','caption']);
    if (current && change.assetId === undefined && change.url === undefined) return;
    const assetId = change.assetId ?? current?.assetId;
    if (typeof assetId !== 'string' || !/^a_[a-f0-9]{32}$/.test(assetId) ||
        (change.url ?? current?.url) !== `/api/projects/${project.id}/assets/${assetId}`) {
      fail(400,'AI_INVALID_INPUT','图片、视频、PDF 与模型使用当前项目的附件 ID 和下载地址');
    }
    return;
  }
  if (!referenceTypes.includes(type)) forbidden('请选择文字组件或已保存的资料');
  const reference = type === 'diagram' ? 'docId' : type === 'pageLink' ? 'pageId' : 'resourceId';
  const table = ['spreadsheet','smartTable'].includes(type);
  if (!current && change.unconfigured === true && !['pageLink','extension'].includes(type)) {
    check(change,[...layout,'unconfigured']);
    return;
  }
  check(change, [...layout,reference,'unconfigured',...(table ? ['viewId'] : []),...(type === 'diagram' ? ['caption'] : [])]);
  if (change.unconfigured !== undefined && (change.unconfigured !== false || !change[reference])) {
    fail(400,'AI_INVALID_INPUT','请指定已保存的资料或图表');
  }
  if (current && change[reference] === undefined && change.viewId === undefined) return;
  if (reference === 'docId') find(project.documents, change.docId);
  else if (reference === 'pageId') activePage(project, change.pageId);
  else {
    const id = change.resourceId ?? current?.resourceId;
    const resource = current && change.resourceId === undefined && !id ? current : matchingResource(project,id,type);
    const viewId = change.viewId ?? (id === current?.resourceId && current?.viewId);
    if (viewId && type === 'spreadsheet') find(resource.workbook?.extensions?.views ?? [],viewId);
    if (viewId && type === 'smartTable') {
      const doc = resource.smartTable;
      const view = find(doc?.tables.find(t => t.id === doc.activeTableId)?.views ?? [],viewId);
      if (!viewTypes.includes(view.type)) forbidden('表单视图须在项目内管理');
    }
  }
}
function checkHomeLinks(project, fields) {
  if (!isObject(fields)) fail(400,'AI_INVALID_INPUT','请提供首页模块属性');
  if (fields.pageId) activePage(project,fields.pageId);
  if (fields.pageIds !== undefined) {
    if (!Array.isArray(fields.pageIds)) fail(400,'AI_INVALID_INPUT','请提供页面 ID 列表');
    for (const id of fields.pageIds) activePage(project,id);
  }
}
function checkAutomation(document) {
  if (document.tables.some(table => table.fields.some(field => field.automationSettings?.enabled || field.noticeNewContact))) {
    forbidden('此资料启用了自动任务或联系人通知，请在项目内编辑');
  }
}
function checkCopiedBlock(block) {
  // Copying a legacy inline table duplicates its behavior. A shared reference
  // only links the existing resource; it does not create another automation.
  if (block.type === 'smartTable' && !block.resourceId && block.smartTable) checkAutomation(block.smartTable);
}
// Only manual links within this table can be used as task dependencies.
function taskLink(field, tableId) {
  const settings=field?.recordLinkSettings;
  return field?.type==='recordLink' && (settings?.tableId??tableId)===tableId &&
    !settings?.sourceResourceId && !settings?.wpsSource && !settings?.sourceDeleted &&
    !settings?.reciprocalFieldId && settings?.mode!=='automatic';
}
function checkField(field, tableId) {
  if(field?.type==='recordLink'){
    check(field,[...fieldProperties,'recordLinkSettings']);
    check(field.recordLinkSettings,['tableId','multiple']);
    if(!taskLink(field,tableId)||field.recordLinkSettings.tableId!==tableId||typeof field.recordLinkSettings.multiple!=='boolean')
      forbidden('任务依赖只能手动关联当前表的记录');
    return;
  }
  check(field, fieldProperties);
  if (!fieldTypes.includes(field.type)) forbidden('该字段类型须在项目内创建');
}
function checkView(project, view, isNew, previous) {
  check(view, isNew ? ['id','title','type','options'] : ['title','type','options']);
  if ((view.type !== undefined && !viewTypes.includes(view.type)) || (previous && !viewTypes.includes(previous.type))) {
    forbidden('表单视图须在项目内管理');
  }
  if (view.options !== undefined) check(view.options, viewOptions);
  const embeds=view.options?.flowEmbeds;
  if(embeds!==undefined){
    if(!Array.isArray(embeds)||embeds.length>1000)fail(400,'AI_INVALID_INPUT','流程图组件列表无效');
    const sources=flowSources(project);
    for(const ref of embeds){
      if(!isObject(ref)||!sources.has(flowSourceKey(ref)))fail(404,'AI_TARGET_NOT_FOUND','流程图组件不存在或不可用');
    }
  }
}
function checkRows(rows) {
  if (!Array.isArray(rows) || !rows.length || rows.length > 25) fail(400,'AI_INVALID_INPUT','请提供 1–25 条记录');
}
function checkSmartEdit(project, args) {
  if (!Array.isArray(args.operations) || !args.operations.length || args.operations.length > 25) fail(400, 'AI_INVALID_INPUT', '请提供 1–25 个表格操作');
  const document = smartTableTarget(project, args).smartTable;
  checkAutomation(document);
  const tables = new Map(document.tables.map(t => [t.id, {
    fields:new Map(t.fields.map(field => [field.id,field])), views:new Map(t.views.map(view => [view.id,view])),
  }]));
  for (const edit of args.operations) {
    const keys = smartOperations.get(edit?.type);
    if (!keys) forbidden('此表格操作须在项目内执行');
    if (edit.type === 'table:add') {
      check(edit, ['type','table']);
      check(edit.table, Object.keys(newTable.properties));
      if (!edit.table.id || tables.has(edit.table.id) || !Array.isArray(edit.table.fields)) fail(400,'AI_INVALID_INPUT','请提供新的数据表 ID 和字段列表');
      edit.table.fields.forEach(field=>checkField(field,edit.table.id));
      tables.set(edit.table.id,{fields:new Map(edit.table.fields.map(field => [field.id,field])), views:new Map()});
      continue;
    }
    check(edit, ['type','tableId',...Object.keys(keys)]);
    const target = tables.get(edit.tableId);
    if (!target) fail(404,'AI_TARGET_NOT_FOUND','找不到指定数据表');
    const editableField = id => {
      if (!fieldTypes.includes(target.fields.get(id)?.type) && !taskLink(target.fields.get(id),edit.tableId)) forbidden('该字段类型须在项目内编辑');
    };
    const valuesFor = values => {
      if (!isObject(values)) fail(400, 'AI_INVALID_INPUT', '请使用字段 ID 提供记录值');
      Object.keys(values).forEach(editableField);
    };
    switch (edit.type) {
      case 'table:update': check(edit.patch,Object.keys(tablePatch.properties)); break;
      case 'record:add': check(edit.record,['id','values']); valuesFor(edit.record.values); break;
      case 'record:update': valuesFor(edit.values); break;
      case 'record:addMany': case 'record:updateMany':
        checkRows(edit.records);
        for (const row of edit.records) {
          check(row, [edit.type === 'record:addMany' ? 'id' : 'recordId','values']);
          valuesFor(row.values);
        }
        break;
      case 'record:style':
        checkRows(edit.recordIds);
        if (!Array.isArray(edit.styles)) fail(400,'AI_INVALID_INPUT','请提供单元格样式列表');
        for (const style of edit.styles) editableField(style?.fieldId);
        break;
      case 'field:add':
        checkField(edit.field,edit.tableId);
        if (edit.field.id) target.fields.set(edit.field.id,edit.field);
        break;
      case 'field:update': case 'field:move':
        editableField(edit.fieldId);
        if (edit.type === 'field:update') check(edit.patch,fieldPatchKeys);
        break;
      case 'view:add':
        checkView(project,edit.view,true);
        if (edit.view.id) target.views.set(edit.view.id,{type:edit.view.type ?? 'grid'});
        break;
      case 'view:update': case 'view:move': case 'view:duplicate': {
        const view = target.views.get(edit.viewId);
        if (!view) fail(404,'AI_TARGET_NOT_FOUND','找不到指定视图');
        checkView(project,edit.type === 'view:update' ? edit.patch : {},false,view);
        break;
      }
    }
  }
}
/** Called on the native planner's evolving draft, including every step in a batch. */
export function validateAiAction(project, action, args) {
  const definition = aiActions.get(action);
  if (!definition) forbidden();
  check(args, Object.keys(definition.parameters.properties));
  if (action === 'project.batch') {
    if (!Array.isArray(args.steps) || !args.steps.length || args.steps.length > 64) fail(400, 'AI_INVALID_INPUT', '请提供 1–64 个内容操作');
    for (const step of args.steps) {
      check(step, ['action','args']);
      if (!stepNames.includes(step.action)) forbidden('批次包含未允许的操作');
    }
    return;
  }
  if (action === 'page.unstore') {
    if(!find(project.pages,args.pageId).vault)fail(400,'AI_INVALID_INPUT','此页面不在文档归档中');
  } else if (args.pageId !== undefined && action !== 'home.module.add') activePage(project, args.pageId);
  switch (action) {
    case 'page.create':
      if (args.resourceId !== undefined) matchingResource(project, args.resourceId, args.kind === 'board' ? 'visualBoard' : args.kind);
      if (args.blocks !== undefined && (!Array.isArray(args.blocks) || args.blocks.length > 30)) fail(400, 'AI_INVALID_INPUT', '一次最多添加 30 个组件');
      for (const block of args.blocks ?? []) checkBlock(project,block);
      if (args.parentId) activePage(project, args.parentId);
      break;
    case 'page.duplicate':
      activePage(project,args.pageId).blocks.forEach(checkCopiedBlock);
      if (args.parentId) activePage(project,args.parentId);
      break;
    case 'page.move':
      if (args.parentId) activePage(project, args.parentId);
      if (args.beforeId) activePage(project, args.beforeId);
      break;
    case 'block.add': {
      const { pageId, afterId, targetPageId, ...body } = args;
      checkBlock(project, { ...body, ...(targetPageId !== undefined ? { pageId:targetPageId } : {}) });
      break;
    }
    case 'block.duplicate':
    case 'block.move':
      if (args.targetPageId !== undefined) activePage(project,args.targetPageId);
      if (action === 'block.duplicate' || (args.targetPageId && args.targetPageId !== args.pageId)) {
        checkCopiedBlock(find(activePage(project,args.pageId).blocks,args.blockId));
      }
      break;
    case 'block.update':
      checkBlock(project,args.patch,find(activePage(project,args.pageId).blocks,args.blockId));
      break;
    case 'home.module.add':
      checkHomeLinks(project,args);
      if (args.block !== undefined) {
        if (args.type !== 'content') fail(400,'AI_INVALID_INPUT','只有内容模块可以指定内容块');
        checkBlock(project,args.block);
      }
      break;
    case 'home.module.update': checkHomeLinks(project,args.patch); break;
    case 'home.block.update': {
      const current = find(project.home.modules,args.moduleId).block;
      if (!current) fail(400,'AI_INVALID_INPUT','指定模块没有内容块');
      checkBlock(project,args.patch,current,true);
      break;
    }
    case 'import.markdown': {
      if (typeof args.source !== 'string') fail(400,'AI_INVALID_INPUT','请提供普通 Markdown 文本');
      if (args.replaceTitle === true && !args.targetPageId) fail(400,'AI_INVALID_INPUT','替换页面名称需要指定目标页面');
      // Transfer annotations may contain whole resources or automation definitions.
      if (/<!--\s*linkweave:/i.test(args.source)) forbidden('含项目快照的 Markdown 请在工作空间导入');
      if (args.targetPageId !== undefined && (activePage(project,args.targetPageId).kind ?? 'document') !== 'document') {
        forbidden('只能追加到普通页面');
      }
      break;
    }
    case 'board.edit':
      if (!Array.isArray(args.operations)) fail(400,'AI_INVALID_INPUT','请提供白板操作列表');
      if (args.operations.some(operation => !boardOperations.includes(operation?.type))) forbidden('请在白板内删除对象');
      break;
    case 'resource.create':
    case 'resource.update': {
      const creating = action === 'resource.create';
      const type = creating ? args.type : find(project.resources, args.resourceId).type;
      if (creating && !resourceCreate.properties.type.enum.includes(type)) forbidden('请使用允许的资料类型');
      const payload = { visualBoard:creating ? ['board'] : [], spreadsheet:creating ? ['workbook'] : [], plot:['plot'], webgl:['content','language'], extension:['extension'] }[type] ?? [];
      check(creating ? args : args.patch, [...(creating ? ['id','type','name'] : ['name']), ...payload]);
      break;
    }
    case 'resource.duplicate': {
      const resource = find(project.resources, args.resourceId);
      if (resource.type === 'smartTable') checkAutomation(resource.smartTable);
      break;
    }
    case 'spreadsheet.edit':
      if (!sheetEdits.includes(args.edit?.kind)) forbidden('此表格操作须在项目内执行');
      if (args.edit?.kind === 'cells' && args.edit.cells?.length > 200) fail(400, 'AI_INVALID_INPUT', '每次最多修改 200 个单元格');
      break;
    case 'smartTable.create':
      if (args.records !== undefined && (!Array.isArray(args.records) || args.records.length > 25)) fail(400, 'AI_INVALID_INPUT', '新建表最多附带 25 条记录');
      if (args.fields !== undefined && !Array.isArray(args.fields)) fail(400, 'AI_INVALID_INPUT', '请提供字段数组');
      for (const field of args.fields ?? []) checkField(field,args.tableId??'table_1');
      if (args.views !== undefined && !Array.isArray(args.views)) fail(400,'AI_INVALID_INPUT','请提供视图数组');
      for (const view of args.views ?? []) checkView(project,view,true);
      break;
    case 'smartTable.edit': checkSmartEdit(project, args); break;
  }
}
