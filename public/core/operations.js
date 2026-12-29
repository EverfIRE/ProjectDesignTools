import {normalizeParagraphAuthors,stampAuthors,stampLiveText,includeMovedBlocks,priorInlineResource} from './document-authors.js';
import {packPage,unpackPage,archiveInfo,withArchivedBodies} from './document-archive.js';
import {normalizeAiRules} from './ai-rules.js';
import {normalizeModelNotes,applyModelNote,projectNoteFiles} from './model-notes.js';
import {NODE_SHAPES,nodeEditPatch,normalizeNameRouter} from './graph.js';
import {validatePageIcon} from './page-icon.js';
import {normalizeNodeAppearance, normalizeNodeNote, noteAnchorIsValid, clearNoteAnchors, graphPaint, MINDMAP_ROUTINGS, EDGE_LINE_TYPES, normalizeEdgeBend, normalizeEdgeWaypoints, normalizeGroupFrame, normalizeCurveControls} from './graph-appearance.js';
import {normalizeWorkbook} from './spreadsheet.js';
import {normalizePlot} from './plot.js';
import {normalizeSmartDocument, validateRetiredSmartFieldEdits} from './smart-document.js';
import {validateChoiceReferenceWrites} from './smart-document-choice-reference.js';
import {validateSmartRangeWrites} from './smart-document-field-range.js';
import {validateSmartAddressWrites} from './smart-document-address.js';
import {smartTableMediaReferences, splitSmartTableMediaReference} from './smart-document-media.js';
import {normalizeResource, RESOURCE_PAYLOAD_FIELDS, resourcePayload, resourceBlocks, compactResourceBlock, hydrateResourceBlocks, resolveResourceBlock, resourceTargetIds} from './resources.js';
import {MATERIAL_LANGUAGE, validateMaterialContent} from './material-resource.js';
import {normalizeExtensionResource} from './extension-resource.js';
import {normalizeVisualBoard, editedBoard, VISUAL_BOARD_LIMITS} from './visual-board.js';
/** Shared validation and immutable operations for browser and server. */
import { createDefaultHome } from './home.js';
import { normalizeLegacyGraphPage, resolveTypedPage } from './typed-pages.js';
import { trashDeletionPages } from './trash.js';
import {groupHierarchy} from './graph-group-hierarchy.js';

export const LIMITS = Object.freeze({
  resources: 500, documents: 50, nodes: 2000, edges: 10000, groups: 500, operations: 4096,
  source: 500000, label: 2048, name: 120, coordinate: 100000, projectBytes: 8 * 1024 * 1024,
  operationBytes: 2 * 1024 * 1024 - 2048,
  pages: 500, blocks: 250, pageTitle: 160, pageContent: 100000, pageOrder: 1000000000,
  homeModules: 40, homePages: 24, nickname: 48,
});

const ID = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;
const COLORS = new Set(['mint', 'blue', 'amber', 'rose', 'slate', 'violet']);
const SHAPES = new Set(NODE_SHAPES);
const DIRECTIONS = new Set(['LR', 'RL', 'TB', 'BT']);
const PORTS = new Set(['auto', 'top', 'right', 'bottom', 'left']);
const OPTIONAL_NODE_FIELDS = ['appearance','nameRouter','autoSize','note'];
const OPTIONAL_EDGE_FIELDS = ['sourcePort', 'targetPort', 'routing', 'avoidObstacles', 'stroke', 'lineType', 'bend', 'waypoints', 'curveControls'];
const BLOCK_TYPES = new Set(['markdown', 'heading', 'callout', 'image', 'video', 'pdf', 'model', 'diagram', 'pageLink', 'divider', 'code', 'spreadsheet', 'smartTable', 'plot', 'webgl','extension']);
const COVERS = new Set(['sage', 'blue', 'amber', 'rose', 'violet', 'slate']);
const SPANS = new Set(Array.from({length: 12}, (_, index) => index + 1));
const PAGE_KINDS = new Set(['document', 'spreadsheet', 'smartTable', 'board', 'graph']);
const componentHeight = value => {
  if (value === null) return null;
  requireValue(Number.isInteger(value), '组件高度必须为整数');
  return number(value, '组件高度', 32, 2400);
};
const TONES = new Set(['info', 'success', 'warning', 'neutral']);
const HOME_TYPES = new Set(['featured', 'search', 'pages', 'recent', 'tags', 'graphs', 'content']);
const HOME_REQUIRED = ['search', 'pages', 'recent', 'tags'];

function requireValue(condition, message) {
  if (!condition) throw new Error(message);
}

function record(value, label) {
  requireValue(value !== null && typeof value === 'object' && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null), `${label}必须是对象`);
  return value;
}

function string(value, label, max, nonempty = false) {
  requireValue(typeof value === 'string' && value.length <= max && (!nonempty || value.trim().length > 0),
    `${label}${nonempty ? '不能为空，且' : ''}长度不能超过 ${max} 个字符`);
  return value;
}

function identifier(value, label = '标识符') {
  requireValue(typeof value === 'string' && ID.test(value), `${label}不合法：请使用字母开头的 ASCII 标识符，最长 64 个字符`);
  return value;
}

function number(value, label, min, max) {
  requireValue(typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max, `${label}必须在 ${min} 到 ${max} 之间`);
  return value;
}

function choice(value, allowed, label) {
  requireValue(allowed.has(value), `${label}的值不受支持`);
  return value;
}

function list(value, label, max) {
  requireValue(Array.isArray(value) && value.length <= max, `${label}必须是数组，且最多 ${max} 项`);
  return value;
}

function unique(items, label) {
  const seen = new Set();
  for (const item of items) {
    requireValue(!seen.has(item), `${label}不能重复：${item}`);
    seen.add(item);
  }
  return seen;
}

const nodeFields = {
  appearance: normalizeNodeAppearance,
  nameRouter: normalizeNameRouter,
  note: normalizeNodeNote,
  autoSize: v => {requireValue(typeof v==='boolean','自适应尺寸标记必须是布尔值');return v;},
  label: v => string(v, '节点标签', LIMITS.label),
  x: v => number(v, '横坐标', -LIMITS.coordinate, LIMITS.coordinate),
  y: v => number(v, '纵坐标', -LIMITS.coordinate, LIMITS.coordinate),
  width: v => number(v, '节点宽度', 16, 4096),
  height: v => number(v, '节点高度', 16, 4096),
  shape: v => choice(v, SHAPES, '节点形状'),
  color: v => choice(v, COLORS, '节点颜色'),
};
const edgeFields = {
  routing: v => choice(v, MINDMAP_ROUTINGS, '脑图连线布局'), stroke: v => graphPaint(v),
  avoidObstacles: v => {requireValue(typeof v==='boolean','自动避让设置必须为布尔值');return v;},
  lineType: v => choice(v, EDGE_LINE_TYPES, '连线形状'), bend: normalizeEdgeBend, waypoints: normalizeEdgeWaypoints, curveControls: normalizeCurveControls,
  source: v => identifier(v, '连线起点'), target: v => identifier(v, '连线终点'),
  sourcePort: v => choice(v, PORTS, '连线起点连接点'), targetPort: v => choice(v, PORTS, '连线终点连接点'),
  label: v => string(v, '连线标签', LIMITS.label),
  direction: v => choice(v, new Set(['forward', 'both', 'none']), '连线箭头'),
  style: v => choice(v, new Set(['solid', 'dashed', 'thick']), '连线样式'),
};
const groupFields = {
  parentId: value => value === null ? null : identifier(value, '上级分组'),
  collection: v => {requireValue(typeof v==='boolean','Collection 标记必须为布尔值');return v;},
  frame: normalizeGroupFrame,
  label: v => string(v, '分组标签', LIMITS.label),
  color: v => choice(v, COLORS, '分组颜色'),
  nodeIds: value => {
    const ids = list(value, '分组节点', LIMITS.nodes).map(v => identifier(v, '分组节点'));
    unique(ids, '分组节点');
    return ids;
  },
};
const documentFields = {
  name: v => string(v, '画布名称', LIMITS.name, true),
  mode: v => choice(v, new Set(['graph', 'text']), '画布模式'),
  source: v => string(v, 'Mermaid 源码', LIMITS.source),
};

function entity(value, fields, label, optional = []) {
  record(value, label);
  const clean = { id: identifier(value.id, `${label} ID`) };
  for (const [key, check] of Object.entries(fields)) {
    if (!optional.includes(key) || Object.hasOwn(value, key)) clean[key] = check(value[key]);
  }
  return clean;
}

function patch(value, fields) {
  record(value, '修改内容');
  const clean = {};
  for (const key of Object.keys(value)) {
    requireValue(Object.hasOwn(fields, key), `不能修改字段：${key}`);
    clean[key] = fields[key](value[key]);
  }
  return clean;
}

function graph(value) {
  record(value, '图形');
  const clean = {
    direction: choice(value.direction, DIRECTIONS, '布局方向'),
    nodes: list(value.nodes, '节点', LIMITS.nodes).map(n => entity(n, nodeFields, '节点', OPTIONAL_NODE_FIELDS)),
    edges: list(value.edges, '连线', LIMITS.edges).map(e => entity(e, edgeFields, '连线', OPTIONAL_EDGE_FIELDS)),
    groups: list(value.groups, '分组', LIMITS.groups).map(g => entity(g, groupFields, '分组', ['frame','collection','parentId'])),
  };
  unique(clean.nodes.map(n => n.id), '节点 ID');
  const nodes = new Map(clean.nodes.map(node=>[node.id,node]));
  unique(clean.edges.map(e => e.id), '连线 ID');
  const groups=unique(clean.groups.map(g => g.id), '分组 ID');
  groupHierarchy(clean.groups);
  for (const edge of clean.edges) {
    requireValue(nodes.has(edge.source) && nodes.has(edge.target), `连线 ${edge.id} 引用了不存在的节点`);
    requireValue(!nodes.get(edge.source).note&&!nodes.get(edge.target).note,'备注节点不能连接');
  }
  for(const node of clean.nodes)if(node.note?.anchor)requireValue(noteAnchorIsValid(node.note.anchor,nodes,groups),'备注依附对象不存在或不可用');
  const groupedNodes = new Set();
  for (const group of clean.groups) {
    requireValue(group.nodeIds.every(id => nodes.has(id)), `分组 ${group.id} 引用了不存在的节点`);
    for (const id of group.nodeIds) {
      requireValue(!groupedNodes.has(id), `节点 ${id} 只能属于一个分组，以保持 Mermaid 导出一致`);
      groupedNodes.add(id);
    }
  }
  return clean;
}

function markdownFile(value){
  record(value,'Markdown 资料');
  const {name,sha256}=value;
  requireValue(typeof name==='string'&&name.length<=256&&/^[^\\/:*?"<>|\u0000-\u001f]+\.(md|markdown|mdown)$/i.test(name)&&
      typeof sha256==='string'&&/^[a-f0-9]{64}$/.test(sha256),'Markdown 资料需要有效文件名和来源摘要');
  return {name,sha256};
}

function document(value) {
  record(value, '画布');
  return {
    ...(value.markdownFile!==undefined?{markdownFile:markdownFile(value.markdownFile)}:{}),
    id: identifier(value.id, '画布 ID'), name: documentFields.name(value.name),
    graph: graph(value.graph), mode: documentFields.mode(value.mode),
    source: documentFields.source(value.source ?? ''),
  };
}

function timestamp(value, label) {
  string(value, label, 40, true);
  requireValue(Number.isFinite(Date.parse(value)), `${label}必须是有效日期`);
  return value;
}

function boolean(value, label) {
  requireValue(typeof value === 'boolean', `${label}必须为布尔值`);
  return value;
}

function pageTimestamp(value, label) {
  timestamp(value, label);
  const parts = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/.exec(value);
  requireValue(parts && Number(parts[2]) < 24 && Number(parts[3]) < 60 && Number(parts[4]) < 60 &&
    new Date(`${parts[1]}T00:00:00.000Z`).toISOString().startsWith(parts[1]), `${label}必须是有效 ISO 日期`);
  return value;
}

function mediaUrl(value) {
  string(value, '媒体地址', 4096);
  if (!value) return value;
  if (/^local-asset:a_[a-f0-9]{32}(?:[?#][^\u0000-\u0020<>]*)?$/.test(value)) return value;
  requireValue(!/[\u0000-\u0020\u007f\\]/.test(value), '媒体地址包含不安全字符');
  if (/^https?:\/\//i.test(value)) {
    let parsed;
    try { parsed = new URL(value); } catch { /* The shared validator reports a normal input error. */ }
    requireValue(parsed && ['http:', 'https:'].includes(parsed.protocol) && parsed.hostname, '媒体地址必须是有效 HTTP(S) 地址');
    return value;
  }
  if (value.startsWith('/assets/')) {
    let path;
    try { path = decodeURIComponent(value.split(/[?#]/, 1)[0]); } catch { /* Reject malformed escape sequences. */ }
    requireValue(path && path.length > 8 && !/[\u0000-\u0020\u007f\\]/.test(path) &&
      !path.split('/').some(part => part === '.' || part === '..'), '媒体地址不能越过资源目录');
    return value;
  }
  requireValue(/^\/api\/projects\/[A-Za-z_][A-Za-z0-9_-]{0,63}\/assets\/[A-Za-z_][A-Za-z0-9_-]{0,63}$/.test(value.split(/[?#]/, 1)[0]),
    '媒体地址只接受 HTTP(S) 或项目资源路径');
  return value;
}

const reference = value => value === '' ? value : identifier(value, '引用 ID');
const parentReference = value => value === null ? null : identifier(value, '上级页面 ID');
const pageFields = {
  title: value => string(value, '页面标题', LIMITS.pageTitle, true),
  summary: value => string(value, '页面摘要', 1000),
  icon: validatePageIcon,
  cover: value => choice(value, COVERS, '页面封面'),
  tags: value => list(value, '页面标签', 12).map(tag => string(tag, '页面标签', 32)),
};
const blockFields = {
  unconfigured: value => {requireValue(typeof value==='boolean','未配置标记必须是布尔值');return value;},
  type: value => choice(value, BLOCK_TYPES, '内容块类型'),
  span: value => choice(value, SPANS, '内容块宽度'),
  height: componentHeight,
  content: value => string(value, '内容块正文', LIMITS.pageContent),
  caption: value => string(value, '媒体说明', 2000),
  url: mediaUrl, assetId: reference,
  alt: value => string(value, '替代文字', 2000),
  docId: reference, pageId: reference, resourceId: reference, viewId: reference,
  tone: value => choice(value, TONES, '提示风格'),
  language: value => string(value, '代码语言', 40),
  level: value => choice(value, new Set([2, 3]), '标题级别'),
  workbook: normalizeWorkbook, smartTable: normalizeSmartDocument, plot: normalizePlot, extension:normalizeExtensionResource, board:normalizeVisualBoard,
};
const blockDefaults = { span: 12, content: '', caption: '', url: '', assetId: '', alt: '', docId: '', pageId: '', tone: 'info', language: '', level: 2 };
const blockValidationFields = (type, language) =>
  type === 'webgl' && language === MATERIAL_LANGUAGE ? {...blockFields,content:validateMaterialContent} : blockFields;

function block(value, resources, keepReferencePayload = false) {
  record(value, '内容块');
  requireValue(value.type !== 'extension' || value.resourceId, '扩展内容块必须引用独立资料');
  const source={...blockDefaults,...value};
  let canonical;
  if (value.unconfigured===true) {
    requireValue(['diagram','spreadsheet','smartTable','plot','webgl'].includes(value.type), '当前组件不支持未配置状态');
    requireValue(!value.docId&&!value.resourceId&&!value.content&&!value.workbook&&!value.smartTable&&!value.plot&&!value.viewId&&!value.url&&!value.assetId, '未配置的组件不能包含资料内容或引用');
  }
  if (value.resourceId && resources) {
    canonical = resources.get(identifier(value.resourceId, '资料 ID'));
    requireValue(canonical, `引用的资料 ${value.resourceId} 已不存在`);
    requireValue(canonical.type === value.type, '内容块与引用资料的类型不一致');
    for (const key of RESOURCE_PAYLOAD_FIELDS[canonical.type]) {
      if (!keepReferencePayload || !Object.hasOwn(value,key)) delete source[key];
    }
  } else if (value.unconfigured !== true) {
    if (value.type === 'spreadsheet') source.workbook = normalizeWorkbook(source.workbook);
    if (value.type === 'smartTable') source.smartTable = normalizeSmartDocument(source.smartTable);
    if (value.type === 'plot') source.plot = normalizePlot(source.plot);
  }
  const optional = ['workbook','smartTable','plot','extension','board','resourceId','height','viewId','unconfigured'];
  if (canonical) optional.push(...RESOURCE_PAYLOAD_FIELDS[canonical.type]);
  const clean = entity(source, blockValidationFields(source.type, source.language ?? canonical?.language), '内容块', optional);
  if(clean.type==='model'&&value.modelNotes!==undefined)clean.modelNotes=normalizeModelNotes(value.modelNotes);
  if ((clean.type === 'model' || clean.type === 'pdf') && clean.url) {
    const asset = /^(?:local-asset:|\/api\/projects\/[A-Za-z_][A-Za-z0-9_-]{0,63}\/assets\/)(a_[a-f0-9]{32})$/.exec(clean.url);
    requireValue(asset && (!clean.assetId || clean.assetId === asset[1]), clean.type === 'pdf' ? 'PDF 只能使用匹配的项目附件' : '三维模型只能使用匹配的项目附件');
    clean.assetId = asset[1];
  }
  if (clean.height === null) delete clean.height;
  if (clean.unconfigured===false) delete clean.unconfigured;
  return clean;
}

const homeModuleFields = {
  type: value => choice(value, HOME_TYPES, '首页模块类型'),
  span: value => choice(value, SPANS, '首页模块宽度'),
  height: componentHeight,
  title: value => string(value, '首页模块标题', LIMITS.pageTitle),
  limit: value => {
    requireValue(Number.isInteger(value), '首页显示数量必须为整数');
    return number(value, '首页显示数量', 1, LIMITS.homePages);
  },
  pageId: reference,
  pageIds: value => {
    const ids = list(value, '首页页面入口', LIMITS.homePages).map(id => identifier(id, '首页页面 ID'));
    unique(ids, '首页页面 ID');
    return ids;
  },
};

function home(value, resources, keepReferencePayload = false) {
  record(value, '首页配置');
  requireValue(value.version === 1, '不支持的首页配置版本');
  const clean = {
    version: 1, title: string(value.title, '首页标题', LIMITS.pageTitle),
    modules: list(value.modules, '首页模块', LIMITS.homeModules).map(value => {
      const module = entity(value, homeModuleFields, '首页模块', ['height']);
      if (module.height === null) delete module.height;
      if (module.type === 'content') module.block = block(value.block, resources, keepReferencePayload);
      return module;
    }),
  };
  unique(clean.modules.map(item => item.id), '首页模块 ID');
  for (const type of HOME_REQUIRED) requireValue(clean.modules.filter(item => item.type === type).length === 1, `首页必须保留一个 ${type} 基础模块`);
  return clean;
}

// Retain validation facts only, never the decompressed body. Validated archive
// envelopes are immutable, so typing elsewhere doesn't repeatedly inflate them.
const checkedArchives=new WeakMap();
const jsonSize=value=>new TextEncoder().encode(JSON.stringify(value)).length;
function page(value, resources) {
  record(value, '页面');
  const clean = entity({ summary: '', icon: '📄', cover: 'sage', tags: [], ...value }, pageFields, '页面');
  if (Object.hasOwn(value, 'kind')) clean.kind = choice(value.kind, PAGE_KINDS, '页面类型');
  if (Object.hasOwn(value, 'resourceId')) clean.resourceId = identifier(value.resourceId, '资料 ID');
  if (Object.hasOwn(value, 'docId')) clean.docId = identifier(value.docId, '画布 ID');
  if(value.markdownFile!==undefined){
    requireValue((!clean.kind||clean.kind==='document')&&!clean.docId&&!clean.resourceId,'Markdown 资料页需要普通页面');
    clean.markdownFile=markdownFile(value.markdownFile);
  }
  clean.parentId = parentReference(value.parentId === undefined ? null : value.parentId);
  clean.order = number(value.order === undefined ? 0 : value.order, '页面排序', -LIMITS.pageOrder, LIMITS.pageOrder);
  clean.archived = boolean(value.archived === undefined ? false : value.archived, '页面归档状态');
  if(value.vault!==undefined){
    record(value.vault,'文档归档');
    const {data,checksum}=value.vault;
    clean.vault=checkedArchives.has(value.vault)?value.vault:Object.freeze({...archiveInfo(value.vault),checksum,data});
    pageTimestamp(clean.vault.at,'归档时间');
    requireValue(clean.archived && !clean.summary && !clean.tags.length && !value.blocks?.length,'归档页不能包含可直接阅读的正文');
  }
  clean.createdAt = pageTimestamp(value.createdAt, '页面创建时间');
  clean.updatedAt = pageTimestamp(value.updatedAt, '页面更新时间');
  clean.updatedBy = string(value.updatedBy === undefined ? '' : value.updatedBy, '最后修改人', LIMITS.nickname);
  clean.blocks = list(value.blocks === undefined ? [] : value.blocks, '内容块', LIMITS.blocks).map(value => block(value, resources));
  unique(clean.blocks.map(item => item.id), '内容块 ID');
  return clean;
}

function pageHierarchy(pages) {
  unique(pages.map(item => item.id), '页面 ID');
  const byId = new Map(pages.map(item => [item.id, item]));
  const complete = new Set();
  for (const start of pages) {
    const chain = new Set();
    let current = start;
    while (current && !complete.has(current.id)) {
      requireValue(!chain.has(current.id), '页面层级不能包含循环');
      chain.add(current.id);
      requireValue(current.parentId === null || byId.has(current.parentId), `页面 ${current.id} 的上级页面不存在`);
      current = byId.get(current.parentId);
    }
    for (const id of chain) complete.add(id);
  }
}

/** Return an independent, whitelisted project. Unknown imported fields never reach state. */
export function validateProject(value, {compact = false} = {}) {
  record(value, '项目');
  const documents = list(value.documents, '画布', LIMITS.documents).map(document);
  requireValue(documents.length > 0, '项目至少需要一个画布');
  unique(documents.map(d => d.id), '画布 ID');
  const resources = value.resources === undefined ? undefined : list(value.resources, '资料', LIMITS.resources).map(normalizeResource);
  if (resources) unique(resources.map(item => item.id), '资料 ID');
  const resourceMap = new Map((resources || []).map(item => [item.id, item]));
  const pages = list(value.pages === undefined ? [] : value.pages, '页面', LIMITS.pages)
    .map(value => normalizeLegacyGraphPage({documents}, page(value, resourceMap)));
  pageHierarchy(pages);
  // Reserve space to restore every document, and bound decompression across
  // the entire import before allocating output for even the first entry.
  let expanded=0;
  const storedIds=new Set();
  for(const item of pages)if(item.vault){
    requireValue(Number.isSafeInteger(item.vault.size)&&item.vault.size>0&&
      (expanded+=item.vault.size)<=LIMITS.projectBytes,'归档文档解压后超过项目容量');
    storedIds.add(item.id);
  }
  requireValue(!pages.some(item=>storedIds.has(item.parentId)),'归档文档不能包含子页面');
  requireValue(Number.isSafeInteger(value.revision) && value.revision >= 0, '项目修订号必须是非负安全整数');
  const clean = {
    id: identifier(value.id, '项目 ID'), name: string(value.name, '项目名称', LIMITS.name, true),
    documents, pages, home: home(value.home === undefined ? createDefaultHome() : value.home, resourceMap), revision: value.revision,
    ...(resources === undefined ? {} : {resources}),
    ...(value.aiRules === undefined ? {} : {aiRules:normalizeAiRules(value.aiRules)}),
    createdAt: timestamp(value.createdAt, '创建时间'), updatedAt: timestamp(value.updatedAt, '更新时间'),
  };
  for (const item of pages) resolveTypedPage(clean, item);
  // Only the verified snapshot format carries saved attribution. Operation
  // builders use page()/home()/document() without accepting writable bylines.
  const restore = (owner, saved) => {
    if (saved?.paragraphAuthors !== undefined && !owner.vault) {
      const names=normalizeParagraphAuthors(saved.paragraphAuthors);
      if (Object.keys(names).length) owner.paragraphAuthors=names;
    }
  };
  pages.forEach((item,i)=>restore(item,value.pages[i]));
  documents.forEach((item,i)=>restore(item,value.documents[i]));
  resources?.forEach((item,i)=>restore(item,value.resources[i]));
  restore(clean.home,value.home);
  const storedBytes=jsonSize(clean);
  requireValue(storedBytes<=LIMITS.projectBytes,'项目总大小不能超过 8 MB');
  let checked=clean,restoreBytes=storedBytes;
  const pendingChecks=[];
  if(storedIds.size){
    const dependencies=JSON.stringify([clean.id,resources?.map(({id,type})=>[id,type])]);
    checked={...clean,pages:pages.map(item=>{
      if(!item.vault)return item;
      const cached=checkedArchives.get(item.vault);
      if(cached?.dependencies===dependencies&&cached.kind===item.kind){
        restoreBytes+=cached.extra;
        return item;
      }
      const unpacked=unpackPage(item);
      const restored=page(unpacked,resourceMap);
      restore(restored,unpacked);
      resolveTypedPage(clean,restored);
      const extra=Math.max(0,jsonSize(restored)-jsonSize(item));
      restoreBytes+=extra;
      pendingChecks.push([item.vault,{dependencies,kind:item.kind,extra}]);
      return restored;
    })};
    requireValue(restoreBytes<=LIMITS.projectBytes,'请为取消归档保留空间，项目展开后不能超过 8 MB');
  }
  for (const file of projectNoteFiles(checked)) {
    if (file.url.startsWith('/api/')) requireValue(file.url.startsWith('/api/projects/'+clean.id+'/assets/'),
      '模型批注引用了其他项目的附件，请使用完整工程 ZIP 迁移。');
  }
  for (const reference of smartTableMediaReferences(checked)) {
    const media = splitSmartTableMediaReference(reference);
    requireValue(!media?.projectId || media.projectId === clean.id, '智能表格引用了其他项目的媒体，请使用包含媒体的工程 ZIP 迁移');
  }
  for(const [vault,facts] of pendingChecks)checkedArchives.set(vault,facts);
  return compact ? clean : hydrateResourceBlocks(clean);
}

function add(items, item, label) {
  requireValue(!items.some(existing => existing.id === item.id), `${label} ID 已存在：${item.id}`);
  items.push(item);
}

function update(items, id, values) {
  const index = items.findIndex(item => item.id === id);
  // A delayed patch must never recreate an entity removed by a collaborator.
  if (index >= 0) items[index] = { ...items[index], ...values };
}

function moveAttachedNotes(nodes, deltas, explicit) {
  if (!deltas.size) return;
  const clamp = value => Math.max(-LIMITS.coordinate, Math.min(LIMITS.coordinate, value));
  for (const node of nodes) {
    const anchor = node.note?.anchor;
    if (anchor?.kind !== 'node' || explicit?.has(node.id)) continue;
    const delta = deltas.get(anchor.id);
    if (delta) {
      node.x = clamp(node.x + delta.x);
      node.y = clamp(node.y + delta.y);
    }
  }
}

function conflict(message) {
  const error = new Error(message);
  error.code = 'CONFLICT';
  throw error;
}

function checkExpected(current, expected, fields, archived = false) {
  if (expected === undefined) return;
  const values = patch(expected, fields);
  if (!current || archived) conflict('页面或内容块已删除或归档，请恢复后再保存草稿');
  for (const [key, value] of Object.entries(values)) {
    if (JSON.stringify(key === 'resourceId' || key === 'viewId' ? current[key] || '' : key === 'height' ? current[key] ?? null : key==='unconfigured' ? current[key]===true : current[key]) !== JSON.stringify(value)) conflict(`字段 ${key} 已被其他成员修改，请核对最新内容后再保存草稿`);
  }
}

function requireExpectedContent(expected, values) {
  requireValue(expected && typeof expected === 'object' && Object.keys(values).every(key => Object.hasOwn(expected, key)),
    '编辑共享资料需要提供对应字段的预期旧值，请重新打开后保存');
}

function resourceFields(resource, language = resource.language) {
  const fields = blockValidationFields(resource.type, language);
  return {name: value => string(value, '资料名称', LIMITS.name, true),
    ...Object.fromEntries(RESOURCE_PAYLOAD_FIELDS[resource.type].map(key => [key, fields[key]]))};
}

function resourceExpectedFields(resource, expected) {
  return {...resourceFields(resource, expected?.language), paragraphAuthors:normalizeParagraphAuthors, id: value => identifier(value, '资料 ID'),
    type: value => choice(value, new Set(Object.keys(RESOURCE_PAYLOAD_FIELDS)), '资料类型'),
    createdAt: value => pageTimestamp(value, '资料创建时间'), updatedAt: value => pageTimestamp(value, '资料更新时间'),
    updatedBy: value => string(value, '资料修改人', LIMITS.nickname)};
}

// A revision-guarded board delta keeps a large media collection out of the operation envelope.
function applyBoardEdit(project, resource, operation, originals) {
  if (operation.expectedRevision !== project.revision) conflict('工程版本已改变，请核对白板后重新保存。');
  requireValue(resource?.type === 'visualBoard', '白板资料不存在或类型不符');
  requireValue(Object.keys(operation).every(key => ['kind','resourceId','expectedRevision','remove','upsert','order'].includes(key)),
    '白板修改包含未知字段');
  const max = VISUAL_BOARD_LIMITS.elements;
  const elements = new Map(resource.board.elements.map(item => [item.id, item]));
  const removed = new Set(), written = new Set();
  for (const id of list(operation.remove, '白板删除列表', max)) {
    identifier(id, '删除元素 ID');
    requireValue(!removed.has(id), '删除元素 ID 不能重复');
    requireValue(elements.delete(id), '要删除的白板元素不存在');
    removed.add(id);
  }
  for (const item of list(operation.upsert, '白板写入列表', max)) {
    const id = identifier(record(item, '白板元素').id, '写入元素 ID');
    requireValue(!removed.has(id) && !written.has(id), '白板写入元素 ID 不能重复或同时删除');
    written.add(id);
    elements.set(id, item);
  }
  let ordered;
  if (Object.hasOwn(operation, 'order')) {
    const order = list(operation.order, '白板元素顺序', max);
    requireValue(order.length === elements.size, '白板元素顺序必须包含全部元素');
    unique(order, '白板排序元素 ID');
    ordered = Array.from(order, id => {
      const item = elements.get(identifier(id, '排序元素 ID'));
      requireValue(item, '白板元素顺序包含未知元素');
      return item;
    });
  }
  const result=ordered??[...elements.values()];
  resource.board=originals?editedBoard(result,originals):normalizeVisualBoard({version:1,elements:result});
}

function applyResourceOperation(project, operation) {
  if (operation.kind === 'resource:add') {
    const value = normalizeResource(operation.resource);
    let source;
    if (operation.source !== undefined) {
      const location = record(operation.source, '源资料位置');
      requireValue(Object.keys(location).every(key => ['pageId','homeModuleId','blockId'].includes(key)), '源资料位置包含不支持的字段');
      const blockId = identifier(location.blockId, '源内容块 ID');
      requireValue(Boolean(location.pageId) !== Boolean(location.homeModuleId), '请选择唯一的源页面或首页模块');
      if (location.pageId) {
        const pageId = identifier(location.pageId, '源页面 ID'), page = project.pages.find(item => item.id === pageId);
        if (!page || page.archived) conflict('源页面已删除或归档，请重新选择资料');
        source = page.blocks.find(item => item.id === blockId);
      } else {
        const moduleId = identifier(location.homeModuleId, '源首页模块 ID');
        const module = project.home.modules.find(item => item.id === moduleId && item.type === 'content');
        if (module?.block?.id === blockId) source = module.block;
      }
      if (!source || source.type !== value.type || source.resourceId) conflict('源资料已删除、转换或提升为共享资料，请重新选择');
      for (const key of RESOURCE_PAYLOAD_FIELDS[value.type])
        if (JSON.stringify(source[key]) !== JSON.stringify(value[key])) conflict('源资料已被修改，请核对最新内容后重新拖动');
    }
    add(project.resources ??= [], value, '资料');
    if (source) {
      source.resourceId = value.id;
      for (const key of RESOURCE_PAYLOAD_FIELDS[value.type]) delete source[key];
    }
    return;
  }
  const id = identifier(operation.resourceId, '资料 ID');
  const current = project.resources?.find(item => item.id === id);
  if (operation.kind === 'resource:board-edit') return applyBoardEdit(project, current, operation);
  if (operation.kind === 'resource:remove') {
    if (operation.expectedRevision !== undefined && operation.expectedRevision !== project.revision) conflict('工程已更新，请重新确认删除');
    if (!current) return;
    checkExpected(current, operation.expected, resourceExpectedFields(current, operation.expected));
    const refersToTarget = entity => [...resourceTargetIds(entity)].includes(id);
    requireValue(![...resourceBlocks({home:project.home})].some(refersToTarget) &&
      !withArchivedBodies(project).pages.some(refersToTarget) && !project.resources.some(resource => resource.id !== id && refersToTarget(resource)),
      '资料仍被页面、首页或电子表格悬浮视图引用，请先移除引用或转为独立副本');
    project.resources = project.resources.filter(item => item.id !== id);
    return;
  }
  requireValue(operation.kind === 'resource:update', '不支持的资料操作');
  requireValue(current, '资料已删除或不存在，请刷新后重试');
  const values = patch(operation.patch, resourceFields(current, operation.patch?.language));
  if (Object.keys(values).length) requireExpectedContent(operation.expected, values);
  checkExpected(current, operation.expected, resourceExpectedFields(current, operation.expected));
  updateResourceContents(current, values);
}

function updateResourceContents(resource, values) {
  if (Object.keys(values).every(key=>key === 'name')) {
    Object.assign(resource,values);
    return;
  }
  const next = normalizeResource({ ...resource, ...values });
  if (Object.hasOwn(values, 'smartTable')) validateSmartTableEdits(resource.smartTable, next.smartTable);
  if (next.extension) {
    requireValue(next.extension.pluginId === resource.extension.pluginId && next.extension.resourceType === resource.extension.resourceType,
      '扩展资料的插件与资料类型不能修改');
  }
  Object.assign(resource, next);
}

function validateSmartTableEdits(before, after) {
  validateRetiredSmartFieldEdits(before, after);
  validateChoiceReferenceWrites(before, after);
  validateSmartRangeWrites(before, after);
  validateSmartAddressWrites(before, after);
}

// Home editing saves a whole draft. Detect edits only on an existing reference;
// a newly inserted/retargeted reference carries a cache, not a source mutation.
function applyHomeResourceChanges(project, expected, replacement, strictRevision) {
  const expectedModules = new Map(expected.modules.map(module=>[module.id,module]));
  const changes = new Map();
  for (const {block} of expected.modules) {
    if (!block?.resourceId) continue;
    const canonical = resolveResourceBlock(project,block);
    for (const key of RESOURCE_PAYLOAD_FIELDS[block.type]) {
      if (Object.hasOwn(block,key) && JSON.stringify(block[key]) !== JSON.stringify(canonical[key]))
        conflict('首页引用资料已被其他成员修改，请核对最新内容后再保存');
    }
  }
  for (const module of replacement.modules) {
    const next = module.block;
    if (module.type !== 'content' || !next?.resourceId) continue;
    const prior = project.home.modules.find(item => item.id === module.id)?.block;
    if (!prior || prior.id !== next.id || prior.resourceId !== next.resourceId) continue;
    const canonical = project.resources?.find(item => item.id === next.resourceId);
    requireValue(canonical && canonical.type === next.type, '首页引用资料不存在或类型不一致');
    let values = changes.get(canonical.id);
    for (const key of RESOURCE_PAYLOAD_FIELDS[canonical.type]) {
      if (!Object.hasOwn(next,key) || JSON.stringify(next[key]) === JSON.stringify(canonical[key])) continue;
      if (!strictRevision && !Object.hasOwn(expectedModules.get(module.id).block,key))
        conflict('保存首页引用资料需要对应字段的预期旧值，请重新载入后编辑');
      if (!values) changes.set(canonical.id,values={});
      if (Object.hasOwn(values, key) && JSON.stringify(values[key]) !== JSON.stringify(next[key]))
        conflict('同一共享资料在首页草稿中存在不同修改，请保留一份修改后再保存');
      values[key] = next[key];
    }
  }
  for (const [id, values] of changes) {
    const canonical = project.resources.find(item => item.id === id);
    updateResourceContents(canonical, values);
  }
}

function editablePage(current) {
  requireValue(current, '页面已删除，请刷新后重试');
  requireValue(!current.archived, '页面已归档，请恢复后再编辑');
}

function checkExpectedLayout(current, operation) {
  if (!Object.hasOwn(operation, 'expectedLayout')) return;
  const expected = list(operation.expectedLayout, '原始内容排布', LIMITS.blocks).map(item => {
    record(item, '原始内容块');
    return { id: identifier(item.id, '原始内容块 ID'), span: choice(item.span, SPANS, '原始内容宽度'),
      ...(Object.hasOwn(item, 'height') ? {height: componentHeight(item.height) ?? null} : {}) };
  });
  requireValue(expected.length === current.blocks.length && expected.every((item, i) =>
    item.id === current.blocks[i].id && item.span === current.blocks[i].span &&
    (!Object.hasOwn(item, 'height') || item.height === (current.blocks[i].height ?? null))), '页面排布已变化，请重新拖动');
}

export const comparePageOrder = (a, b) => a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const anchorId = value => value === undefined || value === null || value === '' ? null : identifier(value, '排序锚点 ID');

function movePage(project, current, operation) {
  editablePage(current);
  const parentId = parentReference(operation.parentId), beforeId = anchorId(operation.beforeId);
  const byId = new Map(project.pages.map(item => [item.id, item]));
  requireValue(parentId === null || byId.has(parentId), '上级页面不存在');
  let ancestor = byId.get(parentId);
  while (ancestor) {
    requireValue(ancestor.id !== current.id, '不能将页面移动到自身或子页面中，页面层级会形成循环');
    requireValue(!ancestor.archived, '上级页面已归档，请恢复后再移动');
    ancestor = byId.get(ancestor.parentId);
  }
  if (beforeId === current.id && parentId === current.parentId) return false;
  const oldParentId = current.parentId;
  const siblings = project.pages.filter(item => item.parentId === parentId && item.id !== current.id).sort(comparePageOrder);
  const index = siblings.findIndex(item => item.id === beforeId);
  siblings.splice(index < 0 ? siblings.length : index, 0, current);
  current.parentId = parentId;
  siblings.forEach((item, order) => { item.order = order; });
  if (oldParentId !== parentId) project.pages.filter(item => item.parentId === oldParentId).sort(comparePageOrder).forEach((item, order) => { item.order = order; });
  return true;
}

function applyWikiOperation(project, operation, now) {
  if (operation.kind === 'page:purge' || operation.kind === 'trash:empty') {
    if (operation.kind === 'page:purge') identifier(operation.pageId, '页面 ID');
    const removed = new Set(trashDeletionPages(project, {pageId: operation.pageId, empty: operation.kind === 'trash:empty', expectedRevision: operation.expectedRevision}).map(page => page.id));
    for(const item of project.pages)if(item.vault && removed.has(item.parentId))item.parentId=null;
    project.pages = project.pages.filter(page => !removed.has(page.id));
    return;
  }
  if (operation.kind === 'page:add') {
    requireValue(operation.page?.vault===undefined,'请用文档归档操作收纳页面');
    const item = normalizeLegacyGraphPage(project, page(operation.page, new Map((project.resources || []).map(item => [item.id, item]))));
    resolveTypedPage(project, item);
    const parent = project.pages.find(existing => existing.id === item.parentId);
    requireValue(item.parentId === null || parent, '上级页面不存在，请先添加上级页面');
    requireValue(!parent?.archived, '上级页面已归档，请恢复后再添加子页面');
    add(project.pages, item, '页面');
    return;
  }
  const pageId = identifier(operation.pageId, '页面 ID');
  const current = project.pages.find(item => item.id === pageId);
  if (operation.kind === 'page:store') {
    requireValue(current&&!current.archived,'只能归档当前可用的页面');
    const children=project.pages.filter(item=>item.parentId===pageId).sort(comparePageOrder);
    if(children.length){
      const siblings=project.pages.filter(item=>item.parentId===current.parentId).sort(comparePageOrder);
      siblings.splice(siblings.indexOf(current)+1,0,...children);
      siblings.forEach((item,order)=>{item.order=order;item.parentId=current.parentId;});
    }
    packPage(current,now);
    return;
  }
  if (operation.kind === 'page:unstore') {
    requireValue(current?.vault,'此页面不在文档归档中');
    const restored=unpackPage(current);
    if(project.pages.find(item=>item.id===restored.parentId)?.archived)restored.parentId=null;
    project.pages[project.pages.indexOf(current)]=restored;
    return;
  }
  requireValue(!current?.vault,'请先在文档归档中取消归档');
  if (operation.kind === 'page:update') {
    const values = patch(operation.patch, pageFields);
    checkExpected(current, operation.expected, pageFields, current?.archived);
    if (!current) return;
    editablePage(current);
    if (Object.entries(values).some(([key, value]) => JSON.stringify(current[key]) !== JSON.stringify(value))) {
      Object.assign(current, values); current.updatedAt = now;
    }
    return;
  }
  if (operation.kind === 'page:move') {
    if (movePage(project, current, operation)) current.updatedAt = now;
    return;
  }
  if (operation.kind === 'page:archive') {
    const archived = boolean(operation.archived, '页面归档状态');
    if (!current) return;
    if (!archived) {
      const byId = new Map(project.pages.map(item => [item.id, item]));
      let ancestor = byId.get(current.parentId);
      while (ancestor) {
        requireValue(!ancestor.archived, '请先恢复已归档的上级页面');
        ancestor = byId.get(ancestor.parentId);
      }
    }
    const subtree = new Set([pageId]);
    const children = new Map();
    for (const item of project.pages) {
      if (!children.has(item.parentId)) children.set(item.parentId, []);
      children.get(item.parentId).push(item.id);
    }
    const queue = [pageId];
    for (let i = 0; i < queue.length; i++) for (const id of children.get(queue[i]) ?? []) { subtree.add(id); queue.push(id); }
    for (const item of project.pages) if (subtree.has(item.id) && !item.vault && item.archived !== archived) { item.archived = archived; item.updatedAt = now; }
    return;
  }
  requireValue(!current?.kind || current.kind === 'document', '专用页面不支持内容块操作，请编辑对应资料');
  if (['block:update','block:remove'].includes(operation.kind) && operation.expectedRevision !== undefined && operation.expectedRevision !== project.revision)
    conflict('工程已更新，请重新确认修改');
  if (operation.kind === 'block:update') {
    const id = identifier(operation.id, '内容块 ID');
    const item = current?.blocks.find(existing => existing.id === id);
    const live = resolveResourceBlock(project,item);
    const fields = change => blockValidationFields(change?.type ?? live?.type, change?.language ?? live?.language);
    const values = patch(operation.patch, fields(operation.patch));
    checkExpected(live, operation.expected, fields(operation.expected), current?.archived);
    editablePage(current);
    checkExpectedLayout(current, operation);
    if (!item) return;
    const changed = Object.entries(values).some(([key,value])=>JSON.stringify(live[key])!==JSON.stringify(value));
    if (item.resourceId && (!Object.hasOwn(values, 'resourceId') || values.resourceId === item.resourceId)) {
      const canonical = project.resources?.find(resource => resource.id === item.resourceId);
      requireValue(canonical, '引用资料已不存在');
      const content = Object.fromEntries(RESOURCE_PAYLOAD_FIELDS[canonical.type].filter(key => Object.hasOwn(values, key)).map(key => [key, values[key]]));
      if (Object.keys(content).length) {
        if (!operation.expected || !Object.hasOwn(operation.expected, 'resourceId'))
          conflict('保存共享资料需要引用来源的预期值，请重新打开后保存');
        requireExpectedContent(operation.expected, content);
        if (changed) updateResourceContents(canonical, content);
      }
    }
    if (!changed) return;
    if (!item.resourceId && !item.unconfigured && (values.type ?? item.type) === 'smartTable' && Object.hasOwn(values, 'smartTable')) {
      validateSmartTableEdits(item.smartTable, values.smartTable);
    }
    const next = {...(values.resourceId === '' ? live : item), ...values};
    const resources = new Map((project.resources || []).map(resource=>[resource.id,resource]));
    current.blocks[current.blocks.indexOf(item)] = block(next,resources);
    current.updatedAt = now;
    return;
  }
  editablePage(current);
  switch (operation.kind) {
    case 'block:add': {
      checkExpectedLayout(current, operation);
      const item = block(operation.block, new Map((project.resources || []).map(item => [item.id, item]))), afterId = anchorId(operation.afterId);
      requireValue(!current.blocks.some(existing => existing.id === item.id), `内容块 ID 已存在：${item.id}`);
      const index = current.blocks.findIndex(existing => existing.id === afterId);
      current.blocks.splice(index < 0 ? current.blocks.length : index + 1, 0, item);
      current.updatedAt = now;
      break;
    }
    case 'block:remove': {
      const id = identifier(operation.id, '内容块 ID'), index = current.blocks.findIndex(item => item.id === id);
      if (index >= 0) { current.blocks.splice(index, 1); current.updatedAt = now; }
      break;
    }
    case 'block:move': {
      checkExpectedLayout(current, operation);
      const id = identifier(operation.id, '内容块 ID'), beforeId = anchorId(operation.beforeId);
      const index = current.blocks.findIndex(item => item.id === id);
      if (index < 0 || id === beforeId) break;
      const [item] = current.blocks.splice(index, 1);
      const target = current.blocks.findIndex(existing => existing.id === beforeId);
      const destination = target < 0 ? current.blocks.length : target;
      current.blocks.splice(destination, 0, item);
      if (destination !== index) current.updatedAt = now;
      break;
    }
    default: throw new Error(`不支持的操作：${String(operation.kind).slice(0, 80)}`);
  }
}

/** Restore only entities captured by an editing transaction, with a strict write revision. */
function applyEditHistory(project, operation) {
  if (operation.expectedRevision !== project.revision) conflict('撤销期间工程已更新，请重新尝试');
  const changes = record(operation.changes, '撤销内容');
  requireValue(Object.keys(changes).every(key=>['name','home','pages','resources','documents'].includes(key)), '撤销内容包含未知字段');
  const entries = (key, max) => {
    const values = list(changes[key] ?? [], '撤销目标', max);
    for (const item of values) {
      record(item, '撤销目标');identifier(item.id);
      requireValue(item.value === null || (record(item.value,'撤销值') && item.value.id === item.id), '撤销目标与内容不一致');
    }
    unique(values.map(item=>item.id), '撤销目标 ID');
    return values;
  };
  const resources = entries('resources', LIMITS.resources), documents = entries('documents', LIMITS.documents);
  for (const {id,value} of resources) {
    if (!value) continue;
    const next = normalizeResource(value), old = project.resources?.find(item=>item.id===id);
    if (old) {
      requireValue(old.type === next.type, '撤销不能更换资料类型');
      updateResourceContents(old, {name:next.name,...resourcePayload(next)});
    } else add(project.resources ??= [], next, '资料');
  }
  for (const {id,value} of documents) {
    if (!value) continue;
    const next = document(value);
    if (project.documents.some(item=>item.id===id)) update(project.documents,id,next);
    else add(project.documents,next,'图表');
  }
  const resourceMap = new Map((project.resources||[]).map(item=>[item.id,item]));
  const pages = entries('pages', LIMITS.pages);
  for (const {id,value} of pages) {
    const old = project.pages.find(item=>item.id===id);
    if (!old) conflict('原页面已永久删除，无法撤销');
    if (old.vault || value?.vault) conflict('请通过文档归档管理此页，不能用历史版本更改归档');
    if (!value) {
      old.archived=true;
      continue;
    }
    const next = page({...value,createdAt:old.createdAt,updatedAt:old.updatedAt,updatedBy:old.updatedBy}, resourceMap);
    requireValue(old.kind===next.kind&&old.resourceId===next.resourceId, '撤销不能更换页面类型或来源');
    for (const block of next.blocks) {
      const prior=old.blocks.find(item=>item.id===block.id);
      if (block.type==='smartTable'&&!block.resourceId&&!block.unconfigured&&prior?.type==='smartTable'&&!prior.resourceId&&!prior.unconfigured) validateSmartTableEdits(prior.smartTable,block.smartTable);
    }
    update(project.pages,id,next);
  }
  if (Object.hasOwn(changes,'home')) {
    const next=home(changes.home,resourceMap);
    for (const module of next.modules) {
      const block=module.block,prior=project.home.modules.find(item=>item.id===module.id)?.block;
      if (block?.type==='smartTable'&&!block.resourceId&&!block.unconfigured&&prior?.type==='smartTable'&&!prior.resourceId&&!prior.unconfigured) validateSmartTableEdits(prior.smartTable,block.smartTable);
    }
    project.home=next;
  }
  const byPage=new Map(project.pages.map(item=>[item.id,item]));
  const parentsWithLiveChildren = new Set(project.pages.filter(item=>!item.archived).map(item=>item.parentId));
  for (const {id} of pages) {
    const updated=byPage.get(id);
    if (updated.archived && parentsWithLiveChildren.has(id)) conflict('页面含有其他未归档的子页面，无法撤销或重做');
    if (!updated.archived && byPage.get(updated.parentId)?.archived) conflict('请先恢复上级页面');
  }
  for (const {id,value} of resources) {
    if (value || project.pages.some(item=>item.resourceId===id) || [...resourceBlocks(project)].some(block=>block.resourceId===id)) continue;
    applyResourceOperation(project,{kind:'resource:remove',resourceId:id});
  }
  for (const {id,value} of documents) {
    if (value || project.documents.length===1 || [...resourceBlocks(project)].some(block=>block.type==='diagram'&&block.docId===id)) continue;
    project.documents=project.documents.filter(item=>item.id!==id);
  }
  if (Object.hasOwn(changes,'name')) project.name=string(changes.name,'项目名称',LIMITS.name,true);
}

/** Apply a batch to a fresh copy, then validate the entire result. Revision belongs to the server. */
export function applyOperations(project, operations, context) {
  const draft = createOperationDraft(project, context);
  draft.apply(operations);
  return draft.finish();
}

/** Stateful only for a single command plan. Never expose or commit an unfinished draft. */
export function createOperationDraft(project, { actor, compact = false } = {}) {
  const result = validateProject(project,{compact:true});
  if (actor !== undefined) string(actor, '修改人昵称', LIMITS.nickname);
  const now = new Date().toISOString();
  const pageContent = ({ updatedAt, updatedBy, paragraphAuthors, ...content }) => JSON.stringify(content);
  const originalPages = new Map(project.pages?.map(item=>[item.id,item]));
  const originalDocuments = new Map(project.documents.map(item=>[item.id,item]));
  const initialHome=result.home;
  const promotions = new Map();
  let blocksAdded = false, blocksRemoved = false, homeChanged = false;
  const previousPages = new Map(result.pages.map(item => [item.id, {
    stored:!!item.vault,content:pageContent(item),updatedAt:item.updatedAt,updatedBy:item.updatedBy,
  }]));
  // Updates replace payload fields. The shallow snapshot retains the original
  // payload for comparison without multiplying it by the number of references.
  const previousResources = new Map((result.resources || []).map(item => [item.id, {...item}]));
  const previousDocuments = new Map(result.documents.map(item => [item.id, pageContent(item)]));
  let count = 0, bytes = 2, exclusive = '';
  function apply(operations) {
    list(operations, '操作批次', LIMITS.operations);
    // Reserve room for the WebSocket envelope, so the browser can reject large imports before queuing them.
    const size = new TextEncoder().encode(JSON.stringify(operations)).byteLength;
    bytes += size - 2 + (count && operations.length ? 1 : 0);
    count += operations.length;
    requireValue(count <= LIMITS.operations && bytes <= LIMITS.operationBytes,
      '一次修改不能超过 2 MB，请缩小导入内容或分批修改');
    requireValue(!exclusive || !operations.length, exclusive);
    for (const operation of operations) {
      record(operation, '操作');
      if (operation.kind === 'project:ai-rules') {
        exclusive = '项目 AI 写入规则必须单独保存';
        requireValue(count === 1, exclusive);
        if (operation.expectedRevision !== result.revision) conflict('工程已更新，请重新载入后再保存 AI 写入规则');
        if (operation.rules === null) delete result.aiRules;
        else result.aiRules = normalizeAiRules(operation.rules);
        continue;
      }
      if (operation.kind==='page:store'||operation.kind==='page:unstore'){
        exclusive='文档归档与取消归档必须单独提交';
        requireValue(count===1,exclusive);
      }
      if (operation.kind === 'history:apply' || operation.kind === 'resource:board-edit') {
        exclusive = operation.kind === 'history:apply' ? '撤销必须单独提交' : '白板增量修改必须单独提交';
        requireValue(count === 1, exclusive);
      }
      if (operation.kind === 'history:apply') {
        applyEditHistory(result,operation);
        if (operation.changes.pages?.length > 1) blocksAdded=blocksRemoved=true;
        continue;
      }
      if (typeof operation.kind === 'string' && /^(?:page|block|trash):/.test(operation.kind)) {
        applyWikiOperation(result, operation, now);
        if (operation.kind==='block:add') blocksAdded=true;
        if (operation.kind==='block:remove') blocksRemoved=true;
        continue;
      }
      if (operation.kind === 'model:annotate') {
        applyModelNote(result,operation,actor,now);
        if (operation.moduleId) homeChanged=true;
        continue;
      }
      if (operation.kind === 'home:replace') {
        if (operation.expectedRevision !== undefined && operation.expectedRevision !== result.revision) conflict('工程已更新，请重新确认修改');
        requireValue(operation.expected !== undefined, '保存首页需要完整的预期配置，请重新载入后编辑');
        const resources = new Map((result.resources || []).map(resource=>[resource.id,resource]));
        const expected = home(operation.expected,resources,true), replacement = home(operation.home,resources,true);
        const compactHome = current => ({...current,modules:current.modules.map(module=>
          module.block ? {...module,block:compactResourceBlock(module.block)} : module)});
        if (JSON.stringify(home(result.home,resources)) !== JSON.stringify(compactHome(expected))) conflict('首页已被其他成员修改，请核对最新布局后再保存');
        applyHomeResourceChanges(result,expected,replacement,operation.expectedRevision !== undefined);
        result.home = compactHome(replacement);
        continue;
      }
      if (typeof operation.kind === 'string' && operation.kind.startsWith('resource:')) {
        applyResourceOperation(result, operation);
        if (operation.kind==='resource:add' && operation.source) {
          promotions.set(operation.resource.id,priorInlineResource(project,operation.source));
          if (operation.source.homeModuleId) homeChanged=true;
        }
        continue;
      }
      if (operation.kind === 'project:rename') {
        result.name = string(operation.name, '项目名称', LIMITS.name, true);
        continue;
      }
      if (operation.kind === 'doc:add') {
        add(result.documents, document(operation.document), '画布');
        continue;
      }
      const docId = identifier(operation.docId, '画布 ID');
      const doc = result.documents.find(item => item.id === docId);
      if (operation.kind === 'doc:remove') {
        if (operation.expectedRevision !== undefined && operation.expectedRevision !== result.revision) conflict('工程已更新，请重新确认删除');
        if (doc) {
          requireValue(!withArchivedBodies(result).pages.some(page => page.blocks.some(block => block.type === 'diagram' && block.docId === docId)) &&
            !result.home.modules.some(module => module.block?.type === 'diagram' && module.block.docId === docId), '画布仍被页面引用，请先移除引用');
          requireValue(result.documents.length > 1, '不能删除最后一个画布');
          result.documents = result.documents.filter(item => item.id !== docId);
        }
        continue;
      }
      if (operation.kind === 'doc:update') {
        if(operation.expected!==undefined)checkExpected(doc,operation.expected,documentFields);
        const values = patch(operation.patch, documentFields);
        if (doc) Object.assign(doc, values);
        continue;
      }
      requireValue(doc, '画布已删除，请刷新后重试');
      requireValue(doc.mode === 'graph', '此画布为源码模式，请先转换为可编辑图形');
      const current = doc.graph;
      switch (operation.kind) {
        case 'node:add': add(current.nodes, entity(operation.node, nodeFields, '节点', OPTIONAL_NODE_FIELDS), '节点'); break;
        case 'node:update': {
          const id=identifier(operation.id),values=patch(operation.patch,nodeFields),previous=current.nodes.find(node=>node.id===id);
          if(operation.expected!==undefined)checkExpected(previous,operation.expected,nodeFields);
          if(previous?.autoSize!==undefined||Object.hasOwn(values,'autoSize'))Object.assign(values,nodeEditPatch(previous,values));
          update(current.nodes,id,values);
          if (previous) {
            const x = (values.x ?? previous.x) - previous.x, y = (values.y ?? previous.y) - previous.y;
            if (x || y) moveAttachedNotes(current.nodes,new Map([[id,{x,y}]]));
          }
          break;
        }
        case 'node:remove': {
          const id = identifier(operation.id);
          current.nodes = clearNoteAnchors(current.nodes.filter(node => node.id !== id),'node',id);
          current.edges = current.edges.filter(edge => edge.source !== id && edge.target !== id);
          current.groups = current.groups.map(group => ({ ...group, nodeIds: group.nodeIds.filter(nodeId => nodeId !== id) }));
          break;
        }
        case 'nodes:move': {
          const positions = list(operation.positions, '移动节点', LIMITS.nodes);
          const nodes = new Map(current.nodes.map(node=>[node.id,node])), deltas = new Map();
          const ids = [];
          if(operation.expected!==undefined){
            const expected=list(operation.expected,'节点原位置',LIMITS.nodes);
            const keys=unique(expected.map(point=>identifier(record(point,'节点原位置').id)),'节点原位置 ID');
            requireValue(expected.length===positions.length&&positions.every(position=>keys.has(position?.id)),'节点原位置与移动范围不一致');
            for(const point of expected){
              const saved=nodes.get(point.id);
              if(saved?.x!==nodeFields.x(point.x)||saved?.y!==nodeFields.y(point.y))conflict('组内节点位置已更新，请重新拖动分组');
            }
          }
          for (const position of positions) {
            record(position, '节点位置');
            const id = identifier(position.id);
            ids.push(id);
            const x = nodeFields.x(position.x), y = nodeFields.y(position.y), saved = nodes.get(id);
            if (!saved) continue;
            if (x !== saved.x || y !== saved.y) deltas.set(id,{x:x-saved.x,y:y-saved.y});
            Object.assign(saved,{x,y});
          }
          moveAttachedNotes(current.nodes,deltas,unique(ids, '移动节点 ID'));
          break;
        }
        case 'edge:add': add(current.edges, entity(operation.edge, edgeFields, '连线', OPTIONAL_EDGE_FIELDS), '连线'); break;
        case 'edge:update': {
          const id=identifier(operation.id);
          if(operation.expected!==undefined)checkExpected(current.edges.find(edge=>edge.id===id),operation.expected,edgeFields);
          update(current.edges,id,patch(operation.patch,edgeFields));break;
        }
        case 'edge:remove': current.edges = current.edges.filter(edge => edge.id !== identifier(operation.id)); break;
        case 'group:add': add(current.groups, entity(operation.group, groupFields, '分组', ['frame','collection','parentId']), '分组'); break;
        case 'group:update': {
          const id=identifier(operation.id);
          if(operation.expected!==undefined){
            const expected=record(operation.expected,'分组原状态'),saved=current.groups.find(group=>group.id===id);
            if(Object.hasOwn(expected,'label'))checkExpected(saved,{label:expected.label},groupFields);
            if(Object.keys(expected).some(key=>key!=='label') || !Object.hasOwn(expected,'label')){
              const frame=expected.frame===null?null:normalizeGroupFrame(expected.frame);
              const members=groupFields.nodeIds(expected.nodeIds);
              if(!saved||JSON.stringify(saved.frame??null)!==JSON.stringify(frame)||JSON.stringify(saved.nodeIds)!==JSON.stringify(members)||
                Object.hasOwn(expected,'parentId')&&(saved.parentId??null)!==groupFields.parentId(expected.parentId)){
                conflict('分组范围或成员已更新，请重新拖动');
              }
            }
          }
          update(current.groups,id,patch(operation.patch,groupFields));break;
        }
        case 'group:remove': {
          const id = identifier(operation.id);
          const removed = current.groups.find(group => group.id === id);
          const parent = current.groups.find(group => group.id === removed?.parentId);
          if (parent) parent.nodeIds.push(...removed.nodeIds);
          current.groups = current.groups.filter(group => group.id !== id);
          current.nodes = clearNoteAnchors(current.nodes,'group',id);
          for (const group of current.groups) if (group.parentId === id) {
            if (parent) group.parentId = parent.id;
            else delete group.parentId;
          }
          break;
        }
        case 'graph:replace': doc.graph = graph(operation.graph); break;
        case 'graph:direction': current.direction = choice(operation.direction, DIRECTIONS, '布局方向'); break;
        default: throw new Error(`不支持的操作：${String(operation.kind).slice(0, 80)}`);
      }
    }
  }
  function finish() {
    const changedResources = new Set();
    const changedPayloads = new Set();
    for (const item of result.resources || []) {
      const prior = previousResources.get(item.id);
      if (!prior) {
        changedResources.add(item.id);
        changedPayloads.add(item.id);
        item.createdAt ??= now;
        if (!item.updatedAt || actor !== undefined) { item.updatedAt = now; item.updatedBy = actor ?? ''; }
      } else {
        if (RESOURCE_PAYLOAD_FIELDS[item.type].some(key=>prior[key] !== item[key] && JSON.stringify(prior[key]) !== JSON.stringify(item[key])))
          changedPayloads.add(item.id);
        if (prior.name !== item.name || changedPayloads.has(item.id)) {
          changedResources.add(item.id);
          item.updatedAt = now; item.updatedBy = actor ?? '';
        }
      }
    }
    if (homeChanged || result.home!==initialHome) stampAuthors(project.home??initialHome,result.home,'home',actor);
    for (const item of result.resources ?? []) {
      if (changedResources.has(item.id)) stampAuthors(previousResources.get(item.id)??promotions.get(item.id),item,'resource',actor);
    }
    const currentDocuments = new Map(result.documents.map(item => [item.id, pageContent(item)]));
    const changedDocuments = new Set([...previousDocuments.keys(), ...currentDocuments.keys()].filter(id => previousDocuments.get(id) !== currentDocuments.get(id)));
    for (const item of result.documents) {
      if (changedDocuments.has(item.id)) stampAuthors(originalDocuments.get(item.id),item,'document',actor);
    }
    const moved = blocksAdded && blocksRemoved ? includeMovedBlocks(originalPages,result.pages) : null;
    for (const item of result.pages) {
      const previous = previousPages.get(item.id);
      const contentChanged = !previous || pageContent(item)!==previous.content;
      if (!item.vault && !previous?.stored && contentChanged) {
        stampAuthors(moved?.get(item.id)??originalPages.get(item.id),item,'page',actor);
      }
      if (!previous) {
        // An attributed creation is a new edit. Pure import/normalization retains supplied history.
        if (actor !== undefined) { item.updatedAt = now; item.updatedBy = actor; }
      } else if (item.vault || previous.stored) {
        // Storage transitions are not edits to the document.
        item.updatedAt=previous.updatedAt;item.updatedBy=previous.updatedBy;
      } else if (contentChanged ||
        (['spreadsheet','smartTable','board'].includes(item.kind) && changedResources.has(item.resourceId)) ||
        item.blocks.some(block => changedPayloads.has(block.resourceId) || (block.type === 'diagram' && changedDocuments.has(block.docId)))) {
        item.updatedAt = now; item.updatedBy = actor ?? '';
      } else {
        // Empty patches, already-applied moves, and batches with no final change are not authorship.
        item.updatedAt = previous.updatedAt; item.updatedBy = previous.updatedBy;
      }
    }
    return validateProject(result,{compact});
  }
  return {project:result, apply, finish};
}

// A live group starts with a validated, compact project. Validate only the
// modified fields and any affected topology, then check the final size in
// the committer. No binding or automation changes take this path.
export function removeBoardItems(items,ids){
  const removed=new Set(ids);
  requireValue(removed.size===ids.length&&ids.length<=VISUAL_BOARD_LIMITS.elements,'白板删除列表无效');
  const elements=[];
  for(const item of items){
    if(removed.has(item.id))continue;
    if(item.kind==='edge'&&(removed.has(item.from)||removed.has(item.to)))conflict('白板连线的端点已改变');
    if(item.parentId&&removed.has(item.parentId))conflict('白板元素的分组已改变');
    elements.push(item);
  }
  requireValue(elements.length+ids.length===items.length,'要删除的白板元素不存在');
  return {version:1,elements};
}
export function applyLiveEdit(project,op,actor,now,positions){
  const changed={updatedAt:now,updatedBy:string(actor,'修改人昵称',LIMITS.nickname)};
  if(op.kind==='resource:board-edit'){
    const index=project.resources?.findIndex(item=>item.id===op.resourceId)??-1;
    if(index<0||project.resources[index].type!=='visualBoard')conflict('白板不可用');
    const resource=project.resources[index],copy={...resource};
    const items=resource.board.elements;
    if(!op.upsert.length&&op.remove.length&&Object.keys(op).every(key=>['kind','resourceId','expectedRevision','remove','upsert'].includes(key))){
      if(op.expectedRevision!==project.revision)conflict('工程版本已改变，请核对白板后重新保存。');
      copy.board=removeBoardItems(items,op.remove);
    }
    // A single note or stroke cannot invalidate another item's endpoints
    // or parent chain, provided it doesn't replace a frame. The full path
    // below still checks topology on structural edits.
    const single=op.upsert.length===1&&!op.remove.length&&!Object.hasOwn(op,'order')&&op.upsert[0];
    if(single&&['note','stroke'].includes(single.kind)&&single.parentId===undefined&&
        Object.keys(op).every(key=>['kind','resourceId','expectedRevision','remove','upsert'].includes(key))){
      if(op.expectedRevision!==project.revision)conflict('工程版本已改变，请核对白板后重新保存。');
      const at=positions?(positions.get(single.id)??-1):items.findIndex(el=>el.id===single.id);
      const next=normalizeVisualBoard({version:1,elements:[single]}).elements[0];
      if(at<0||items[at].kind!=='frame'){
        if(at>=0&&JSON.stringify(items[at])===JSON.stringify(next))return {...project};
        const elements=items.slice();
        elements[at<0?items.length:at]=next;
        requireValue(elements.length<=VISUAL_BOARD_LIMITS.elements,'画布元素过多');
        copy.board={version:1,elements};
      }
    }
    if(copy.board===resource.board){
      const originals=new Map(items.map(el=>[el.id,el]));
      applyBoardEdit(project,copy,op,originals);
      if(copy.board.elements.length===items.length&&copy.board.elements.every((el,i)=>
        el===items[i]||JSON.stringify(el)===JSON.stringify(items[i])))return {...project};
    }
    const resources=project.resources.slice();
    resources[index]={...copy,...changed};
    stampAuthors(resource,resources[index],'resource',actor);
    const pages=project.pages.map(page=>page.kind==='board'&&page.resourceId===copy.id||
      page.blocks.some(b=>b.resourceId===copy.id)?{...page,...changed}:page);
    return {...project,resources,pages};
  }
  const index=project.pages.findIndex(p=>p.id===op.pageId);
  const page=project.pages[index];
  if(!page||page.archived)conflict('页面已被删除或归档');
  const isBlock=op.kind==='block:update';
  const target=isBlock?page.blocks.find(b=>b.id===op.id):page;
  if(!target||isBlock&&(target.resourceId||!['markdown','heading','callout','code'].includes(target.type)))
    conflict('原文本已改变，无法继续编辑');
  const keys=Object.keys(record(op.patch,'修改'));
  requireValue(keys.length===1&&(isBlock?keys[0]==='content':op.kind==='page:update'&&['title','summary'].includes(keys[0])),'只允许编辑单个文字字段');
  const pages=project.pages.slice();
  const key=keys[0];
  const field=isBlock?blockFields[key]:pageFields[key];
  const value=field(op.patch[key]);
  if(!op.expected||Object.keys(op.expected).length!==1||target[key]!==op.expected[key])
    conflict('文字内容已被其他成员修改，请核对最新内容后再保存草稿');
  if(value===target[key])return {...project};
  if(isBlock){
    requireValue(!page.kind||page.kind==='document','专用页面不支持内容块操作，请编辑对应资料');
    const blocks=page.blocks.slice();
    blocks[blocks.indexOf(target)]={...target,content:value};
    pages[index]={...page,blocks,...changed};
  }else pages[index]={...page,[key]:value,...changed};
  stampLiveText(page,pages[index],target,key,actor);
  return {...project,pages};
}
