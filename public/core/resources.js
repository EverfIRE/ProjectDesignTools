import {makeId} from './graph.js';
import {createBlock} from './wiki.js';
import {createWorkbook, normalizeWorkbook, WORKBOOK_SCHEMA} from './spreadsheet.js';
import {defaultPlot, normalizePlot, PLOT_SCHEMA} from './plot.js';
import {createSmartDocument, normalizeSmartDocument, SMART_DOCUMENT_SCHEMA} from './smart-document.js';
import {MATERIAL_LANGUAGE, MATERIAL_CONTENT_MAX_BYTES, validateMaterialContent} from './material-resource.js';
import {normalizeExtensionResource, EXTENSION_RESOURCE_SCHEMA} from './extension-resource.js';
import {createVisualBoard, normalizeVisualBoard, VISUAL_BOARD_SCHEMA} from './visual-board.js';
import {RESOURCE_KINDS,RESOURCE_PAYLOAD_FIELDS,RESOURCE_TYPES,withResourcePayload} from './resource-references.js';
export {RESOURCE_KINDS,RESOURCE_PAYLOAD_FIELDS,withResourcePayload} from './resource-references.js';

const RENDER_CONTENT_MAX_LENGTH = 100000;
export const RENDER_CONTENT_SCHEMA = {type:'string', maxLength:MATERIAL_CONTENT_MAX_BYTES,
  description:'材质内容按 UTF-8 计，最多 448 KiB。其他内容最多 100000 个字符。'};
export function renderContentCondition(partial = false) {
  return {
    if: {properties: {type:{const:'webgl'}, language:{const:MATERIAL_LANGUAGE}}, required:partial ? [] : ['type','language']},
    else: {properties: {content:{maxLength:RENDER_CONTENT_MAX_LENGTH}}},
  };
}
const names = new Map(RESOURCE_TYPES.filter(type=>type.kind !== 'extension').map(({kind,label})=>[kind,`新建${label}`]));
const ID = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;
const check = (condition, message) => { if (!condition) throw new Error(message); };
const string = (value, max, label, required = false) => {
  check(typeof value === 'string' && value.length <= max && (!required || value.trim()), `${label}${required ? '不能为空，且' : ''}不能超过 ${max} 个字符`);
  return value;
};

/** Canonical content only. Layout, captions and block IDs belong to each embedding. */
export function normalizeResource(value) {
  check(value && typeof value === 'object' && !Array.isArray(value) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value)), '资料必须是普通对象');
  check(typeof value.id === 'string' && ID.test(value.id), '资料 ID 不合法');
  check(RESOURCE_KINDS.includes(value.type), '资料类型不受支持');
  const result = {id: value.id, type: value.type, name: string(value.name, 120, '资料名称', true)};
  if (value.type === 'spreadsheet') {
    check(value.workbook !== undefined, '电子表格资料缺少工作簿');
    result.workbook = normalizeWorkbook(value.workbook);
  } else if (value.type === 'smartTable') {
    check(value.smartTable !== undefined, '智能表格资料缺少独立文档');
    result.smartTable = normalizeSmartDocument(value.smartTable);
  } else if (value.type === 'plot') {
    check(value.plot !== undefined, '函数绘图资料缺少内容');
    result.plot = normalizePlot(value.plot);
  } else if (value.type === 'visualBoard') {
    check(value.board !== undefined, '视觉白板资料缺少画布');
    result.board = normalizeVisualBoard(value.board);
  }
  else if (value.type === 'extension') {
    result.extension = normalizeExtensionResource(value.extension);
  } else {
    result.language = string(value.language ?? 'javascript', 40, '代码语言');
    result.content = result.language === MATERIAL_LANGUAGE ? validateMaterialContent(value.content ?? '') :
      string(value.content ?? '', RENDER_CONTENT_MAX_LENGTH, '渲染预览内容');
  }
  for (const key of ['createdAt', 'updatedAt']) if (value[key] !== undefined) {
    const timestamp = string(value[key], 40, '资料时间', true);
    const parts = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/.exec(timestamp);
    check(parts && Number.isFinite(Date.parse(timestamp)) && Number(parts[2]) < 24 && Number(parts[3]) < 60 && Number(parts[4]) < 60 &&
      new Date(`${parts[1]}T00:00:00.000Z`).toISOString().startsWith(parts[1]), '资料时间必须是有效 ISO 日期');
    result[key] = timestamp;
  }
  if (value.updatedBy !== undefined) result.updatedBy = string(value.updatedBy, 48, '资料修改人');
  return result;
}

export function createResource(type, options = {}) {
  check(RESOURCE_KINDS.includes(type), '资料类型不受支持');
  const createdAt = options.createdAt ?? new Date().toISOString();
  return normalizeResource({
    id: options.id ?? makeId('resource'), type, name: options.name ?? names.get(type),
    createdAt, updatedAt: options.updatedAt ?? createdAt, updatedBy: options.updatedBy ?? '',
    ...(type === 'spreadsheet' ? {workbook: options.workbook ?? createWorkbook()} :
      type === 'smartTable' ? {smartTable: options.smartTable ?? createSmartDocument({title: options.name,actor: options.updatedBy,now: createdAt})} :
      type === 'plot' ? {plot: options.plot ?? defaultPlot()} :
      type === 'visualBoard' ? {board: options.board ?? createVisualBoard()} :
      type === 'extension' ? {extension:options.extension} : {content: options.content ?? '', language: options.language ?? 'javascript'}),
  });
}

export function resourcePayload(resource) {
  return Object.fromEntries((RESOURCE_PAYLOAD_FIELDS[resource.type] || []).map(key => [key, structuredClone(resource[key])]));
}

/** A transient read view. Its payload remains owned by the canonical resource. */
export function resolveResourceBlock(project, block) {
  if (!block?.resourceId) return block;
  const resource = project.resources?.find(item => item.id === block.resourceId);
  check(resource && resource.type === block.type, '引用资料不存在或类型不一致');
  return withResourcePayload(block,resource);
}

/** Existing renderers consume this hydrated projection; it is never the canonical authority. */
export function resourceToBlock(resource, options = {}) {
  const normalized = normalizeResource(resource);
  return createBlock(normalized.type, {...options, ...resourcePayload(normalized), resourceId: normalized.id});
}

/** Small operation payload; validateProject hydrates it from the canonical resource. */
export function resourceReferenceBlock(resource, options = {}) {
  const block = createBlock(resource.type, {...options, resourceId:resource.id});
  for (const key of RESOURCE_PAYLOAD_FIELDS[resource.type]) delete block[key];
  return block;
}

/** Persistence keeps source content in resources. A reference keeps its own layout. */
export function compactResourceBlock(block) {
  const fields = block.resourceId && RESOURCE_PAYLOAD_FIELDS[block.type];
  if (!fields || !fields.some(field=>Object.hasOwn(block,field))) return block;
  const result = {...block};
  for (const field of fields) delete result[field];
  return result;
}

export function compactProject(project) {
  return {
    ...project,
    ...(project.pages ? {pages:project.pages.map(page =>
      page.blocks ? {...page,blocks:page.blocks.map(compactResourceBlock)} : page)} : {}),
    ...(project.home?.modules ? {home:{...project.home, modules:project.home.modules.map(module =>
      module.type === 'content' && module.block ? {...module, block:compactResourceBlock(module.block)} : module)}} : {}),
  };
}

export function* resourceBlocks(project) {
  for (const page of project.pages || []) for (const block of page.blocks || []) yield block;
  for (const module of project.home?.modules || []) if (module.type === 'content' && module.block) yield module.block;
}

/** Floating views with an explicit resource retain that source during transfer. */
export function* externalWorkbookViews(workbook) {
  for (const view of workbook?.extensions?.floating ?? []) if (view.resourceId) yield view;
}

/** References to resources belonging to a typed page, its blocks, or a workbook. */
export function* resourceTargetIds(entity) {
  if (entity.resourceId) yield entity.resourceId;
  for (const view of externalWorkbookViews(entity.workbook)) yield view.resourceId;
  for (const block of entity.blocks ?? []) yield* resourceTargetIds(block);
}

// Cap the cost of the compatibility projection independently of saved bytes.
export function assertResourceProjectionBudget(project, resources = new Map((project.resources ?? []).map(item=>[item.id,item]))) {
  const sizes = new Map();
  const encoder = new TextEncoder();
  let remaining = 64 * 1024 * 1024;
  for (const block of resourceBlocks(project)) {
    if (!block?.resourceId) continue;
    const source = resources.get(block.resourceId);
    if (!source) continue;
    if (!sizes.has(source.id)) {
      const fields = RESOURCE_PAYLOAD_FIELDS[source.type];
      const payload = Object.fromEntries(fields.map(key=>[key,source[key]]));
      sizes.set(source.id,encoder.encode(JSON.stringify(payload)).byteLength);
    }
    remaining -= sizes.get(source.id);
    check(remaining >= 0,'资料引用的显示数据超过 64 MiB，请减少同一工程中的大资料引用');
  }
}

/** Refresh all references, including archived pages, without changing instance metadata. */
export function hydrateResourceBlocks(project) {
  const resources = new Map((project.resources || []).map(resource => [resource.id, resource]));
  assertResourceProjectionBudget(project,resources);
  for (const block of resourceBlocks(project)) {
    if (!block.resourceId) continue;
    const resource = resources.get(block.resourceId);
    check(resource, `引用的资料 ${block.resourceId} 已不存在`);
    check(block.type === resource.type, '内容块与引用资料的类型不一致');
    Object.assign(block, resourcePayload(resource));
  }
  return project;
}

const identifier = {type: 'string', pattern: ID.source, maxLength: 64};
const common = {id: identifier, name: {type: 'string', minLength: 1, maxLength: 120},
  createdAt: {type: 'string', format: 'date-time', maxLength: 40}, updatedAt: {type: 'string', format: 'date-time', maxLength: 40}, updatedBy: {type: 'string', maxLength: 48}};
export const RESOURCE_SCHEMA = {oneOf: RESOURCE_KINDS.map(type => ({
  type: 'object', additionalProperties: false,
  properties: {...common, type: {const: type}, ...(type === 'spreadsheet' ? {workbook: WORKBOOK_SCHEMA} :
    type === 'smartTable' ? {smartTable: SMART_DOCUMENT_SCHEMA} : type === 'plot' ? {plot: PLOT_SCHEMA} :
    type === 'visualBoard' ? {board: VISUAL_BOARD_SCHEMA} :
    type === 'extension' ? {extension:EXTENSION_RESOURCE_SCHEMA} : {content: RENDER_CONTENT_SCHEMA, language: {type: 'string', maxLength: 40}})},
  required: ['id', 'type', 'name', ...(type === 'webgl' ? ['content'] : RESOURCE_PAYLOAD_FIELDS[type])],
  ...(type === 'webgl' ? {allOf:[renderContentCondition()]} : {}),
}))};
