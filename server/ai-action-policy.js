import { getActionCatalog } from './automation-actions.js';
import { smartTableTarget } from '../public/core/smart-table-automation.js';

export const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
export const objectSchema = (properties, required = []) => ({ type:'object', properties, required, additionalProperties:false });
export const contentTypes = ['markdown','heading','callout','divider','code'];
const referenceTypes = ['extension','spreadsheet','smartTable','plot','webgl','diagram','pageLink','image','video'];
const blockLayout = ['id','type','span','height'];
const contentKeys = [...blockLayout,'content','tone','language','level'];
const fieldTypes = ['text','longText','number','currency','percent','progress','rating','date','time','checkbox','select','multiSelect','url','email'];
const fieldProperties = ['id','title','type','options','required','unique'];
const fieldPatchKeys = fieldProperties.filter(key => !['id','type'].includes(key));
const viewTypes = ['grid','kanban','calendar','gantt','gallery'];
const viewOptions = ['hiddenFieldIds','fieldOrder','columnWidths','freezeThroughFieldId','rowHeight','titleFieldId','groupFieldId','dateFieldId','startFieldId','endFieldId','coverFieldId','showFieldNames'];
const nodeFields = ['label','x','y','width','height','shape','color'];
const edgeFields = ['source','target','sourcePort','targetPort','label','direction','style'];
const native = new Map(getActionCatalog().map(action => [action.name, action]));
export const aiActions = new Map();

function select(schema, keys) {
  return objectSchema(Object.fromEntries(keys.map(key => [key, schema.properties[key]])), (schema.required ?? []).filter(key => keys.includes(key)));
}
function permit(name, schema = native.get(name).parameters) {
  aiActions.set(name, { name, description:native.get(name).title, parameters:schema });
}

const page = select(native.get('page.create').parameters, ['id','title','summary','tags','kind','resourceId','parentId','blocks']);
const block = select(page.properties.blocks.items, [...contentKeys,'resourceId','docId','pageId','url','assetId','alt','caption']);
block.properties.type = { enum:[...contentTypes,...referenceTypes] };
page.properties.blocks = { type:'array', maxItems:30, items:block };
permit('page.create', page);
permit('page.update');
permit('page.move');
const nativeBlockAdd = native.get('block.add').parameters.properties;
permit('block.add', objectSchema({ ...block.properties, pageId:nativeBlockAdd.pageId, afterId:nativeBlockAdd.afterId, targetPageId:nativeBlockAdd.pageId }, ['pageId','type']));
permit('block.update', objectSchema({ ...select(native.get('block.update').parameters, ['pageId','blockId']).properties,
  patch:select(block, contentKeys.filter(key => !['id','type'].includes(key))) }, ['pageId','blockId','patch']));
permit('block.move');
permit('document.create', select(native.get('document.create').parameters, ['id','name','source']));
permit('document.update');
permit('graph.source.apply');
permit('node.create', select(native.get('node.create').parameters, ['documentId','id',...nodeFields]));
permit('edge.create', select(native.get('edge.create').parameters, ['documentId','id',...edgeFields]));
for (const [name, id, keys] of [['node.update','nodeId',nodeFields],['edge.update','edgeId',edgeFields]]) {
  const schema = select(native.get(name).parameters, ['documentId',id,'patch']);
  schema.properties.patch = select(schema.properties.patch, keys);
  permit(name, schema);
}
const resourceCreate = select(native.get('resource.create').parameters, ['id','type','name','workbook','plot','content','language','extension']);
resourceCreate.properties.type = { enum:['spreadsheet','plot','webgl','extension'] };
permit('resource.create', resourceCreate);
const resourceUpdate = select(native.get('resource.update').parameters, ['resourceId','patch']);
resourceUpdate.properties.patch = select(resourceUpdate.properties.patch, ['name','plot','content','language','extension']);
permit('resource.update', resourceUpdate);
permit('resource.duplicate');
const spreadsheet = structuredClone(native.get('spreadsheet.edit').parameters);
spreadsheet.properties.edit.anyOf = spreadsheet.properties.edit.anyOf.filter(item => !['sheet.remove','axis'].includes(item.properties.kind.const));
spreadsheet.properties.edit.anyOf.find(item => item.properties.kind.const === 'cells').properties.cells.maxItems = 200;
permit('spreadsheet.edit', spreadsheet);
const smartCreate = select(native.get('smartTable.create').parameters, ['id','name','tableId','tableTitle','fields','records']);
const fieldSchema = select(smartCreate.properties.fields.items, fieldProperties);
fieldSchema.properties.type = { enum:fieldTypes };
smartCreate.properties.fields = { ...smartCreate.properties.fields, items:fieldSchema };
smartCreate.properties.records = { ...smartCreate.properties.records, maxItems:25 };
permit('smartTable.create', smartCreate);
const smart = native.get('smartTable.edit').parameters;
const op = smart.properties.operations.items.properties;
const viewSchema = select(op.view, ['id','title','type','options']);
viewSchema.properties.type = { enum:viewTypes };
viewSchema.properties.options = select(viewSchema.properties.options, viewOptions);
const smartOperations = new Map([
  ['record:add', { record:op.record }], ['record:update', { recordId:op.recordId, values:op.values }],
  ['field:add', { field:fieldSchema }], ['field:update', { fieldId:op.fieldId, patch:select(fieldSchema, fieldPatchKeys) }],
  ['view:add', { view:viewSchema }], ['view:update', { viewId:op.viewId, patch:select(viewSchema, ['title','type','options']) }],
]);
const smartOperationSchemas = [...smartOperations].map(([type, properties]) =>
  objectSchema({ type:{ const:type }, tableId:op.tableId, ...properties }, ['type','tableId',...Object.keys(properties)]));
permit('smartTable.edit', objectSchema({ ...select(smart, ['pageId','blockId','resourceId']).properties,
  operations:{ type:'array', minItems:1, maxItems:25, items:{ oneOf:smartOperationSchemas } } }, ['operations']));

const stepNames = [...aiActions.keys()];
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
  if (find(project.resources, id).type !== type) fail(400, 'AI_INVALID_INPUT', '资料类型与页面或组件不一致');
}
function newBlock(project, block, location = []) {
  if (!isObject(block)) fail(400, 'AI_INVALID_INPUT', '组件必须为对象');
  if (contentTypes.includes(block.type)) { check(block, [...location,...contentKeys]); return; }
  if (block.type === 'image' || block.type === 'video') {
    check(block,[...location,...blockLayout,'url','assetId','alt','caption']);
    if (typeof block.assetId !== 'string' || !/^a_[a-f0-9]{32}$/.test(block.assetId) ||
        block.url !== `/api/projects/${project.id}/assets/${block.assetId}`) {
      fail(400,'AI_INVALID_INPUT','图片与视频使用当前项目的附件 ID 和下载地址');
    }
    return;
  }
  if (!referenceTypes.includes(block.type)) forbidden('请选择文字组件或已保存的资料');
  const reference = block.type === 'diagram' ? 'docId' : block.type === 'pageLink' ? 'pageId' : 'resourceId';
  check(block, [...location,...blockLayout,reference]);
  if (reference === 'docId') find(project.documents, block.docId);
  else if (reference === 'pageId') activePage(project, block.pageId);
  else matchingResource(project, block.resourceId, block.type);
}
function checkAutomation(document) {
  if (document.tables.some(table => table.fields.some(field => field.automationSettings?.enabled || field.noticeNewContact))) {
    forbidden('此资料启用了自动任务或联系人通知，请在项目内编辑');
  }
}
function checkField(field) {
  check(field, fieldProperties);
  if (!fieldTypes.includes(field.type)) forbidden('该字段类型须在项目内创建');
}
function checkSmartEdit(project, args) {
  if (!Array.isArray(args.operations) || !args.operations.length || args.operations.length > 25) fail(400, 'AI_INVALID_INPUT', '请提供 1–25 个表格操作');
  const table = smartTableTarget(project, args).smartTable;
  checkAutomation(table);
  const addedFields = new Map(), addedViews = new Map();
  for (const edit of args.operations) {
    const keys = smartOperations.get(edit?.type);
    if (!keys) forbidden('此表格操作须在项目内执行');
    check(edit, ['type','tableId',...Object.keys(keys)]);
    const target = find(table.tables, edit.tableId);
    const fieldKey = id => `${target.id}\0${id}`;
    const fieldFor = id => addedFields.get(fieldKey(id)) ?? find(target.fields, id);
    if (edit.type.startsWith('record:')) {
      if (edit.type === 'record:add') check(edit.record, ['id','values']);
      const values = edit.record?.values ?? edit.values;
      if (!isObject(values)) fail(400, 'AI_INVALID_INPUT', '请使用字段 ID 提供记录值');
      if (Object.keys(values).some(id => !fieldTypes.includes(fieldFor(id).type))) forbidden('该字段类型须在项目内编辑');
    } else if (edit.type === 'field:add') {
      checkField(edit.field);
      if (edit.field.id) addedFields.set(fieldKey(edit.field.id), edit.field);
    } else if (edit.type === 'field:update') {
      if (!fieldTypes.includes(fieldFor(edit.fieldId).type)) forbidden('该字段类型须在项目内编辑');
      check(edit.patch, fieldPatchKeys);
    } else {
      const view = edit.view ?? edit.patch;
      check(view, edit.type === 'view:add' ? ['id','title','type','options'] : ['title','type','options']);
      const previous = edit.type === 'view:update' ? addedViews.get(fieldKey(edit.viewId)) ?? find(target.views, edit.viewId) : null;
      if ((view.type !== undefined && !viewTypes.includes(view.type)) ||
          (previous && !viewTypes.includes(previous.type))) forbidden('表单视图须在项目内管理');
      if (view.options !== undefined) check(view.options, viewOptions);
      if (edit.type === 'view:add' && view.id) addedViews.set(fieldKey(view.id), { type:view.type ?? 'grid' });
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
  if (args.pageId !== undefined) activePage(project, args.pageId);
  switch (action) {
    case 'page.create':
      if (args.resourceId !== undefined || ['spreadsheet','smartTable'].includes(args.kind)) matchingResource(project, args.resourceId, args.kind);
      if (args.blocks !== undefined && (!Array.isArray(args.blocks) || args.blocks.length > 30)) fail(400, 'AI_INVALID_INPUT', '一次最多添加 30 个组件');
      for (const block of args.blocks ?? []) newBlock(project, block);
      // Parent and order anchors must stay in the live page tree.
      if (args.parentId) activePage(project, args.parentId);
      break;
    case 'page.move':
      if (args.parentId) activePage(project, args.parentId);
      if (args.beforeId) activePage(project, args.beforeId);
      break;
    case 'block.add': {
      const { pageId, afterId, targetPageId, ...body } = args;
      newBlock(project, { ...body, ...(targetPageId !== undefined ? { pageId:targetPageId } : {}) });
      break;
    }
    case 'block.update':
      if (!contentTypes.includes(find(activePage(project, args.pageId).blocks, args.blockId).type)) forbidden('只能修改文字组件');
      check(args.patch, contentKeys.filter(key => !['id','type'].includes(key)));
      break;
    case 'node.update': check(args.patch, nodeFields); break;
    case 'edge.update': check(args.patch, edgeFields); break;
    case 'resource.create':
    case 'resource.update': {
      const creating = action === 'resource.create';
      const type = creating ? args.type : find(project.resources, args.resourceId).type;
      if (creating && !resourceCreate.properties.type.enum.includes(type)) forbidden('请使用允许的资料类型');
      const payload = { spreadsheet:['workbook'], plot:['plot'], webgl:['content','language'], extension:['extension'] }[type] ?? [];
      check(creating ? args : args.patch, [...(creating ? ['id','type','name'] : ['name']), ...payload]);
      break;
    }
    case 'resource.duplicate': {
      const resource = find(project.resources, args.resourceId);
      if (resource.type === 'smartTable') checkAutomation(resource.smartTable);
      break;
    }
    case 'spreadsheet.edit':
      if (['sheet.remove','axis'].includes(args.edit?.kind)) forbidden('删除工作表或调整整行整列须在项目内执行');
      if (args.edit?.kind === 'cells' && args.edit.cells?.length > 200) fail(400, 'AI_INVALID_INPUT', '每次最多修改 200 个单元格');
      break;
    case 'smartTable.create':
      if (args.records !== undefined && (!Array.isArray(args.records) || args.records.length > 25)) fail(400, 'AI_INVALID_INPUT', '新建表最多附带 25 条记录');
      if (args.fields !== undefined && !Array.isArray(args.fields)) fail(400, 'AI_INVALID_INPUT', '请提供字段数组');
      for (const field of args.fields ?? []) checkField(field);
      break;
    case 'smartTable.edit': checkSmartEdit(project, args); break;
  }
}
