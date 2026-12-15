/** Lightweight project pages whose content has one canonical resource/document owner. */
import {createBlock, createPage} from './wiki.js';
import {createResource} from './resources.js';
const RESOURCE_TYPE = Object.freeze({spreadsheet: 'spreadsheet', smartTable: 'smartTable', board: 'visualBoard'});

const ID = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;
const check = (condition, message) => { if (!condition) throw new Error(message); };

export function resolveTypedPage(project, page) {
  const kind = page?.kind ?? 'document';
  check(['document', 'spreadsheet', 'smartTable', 'board', 'graph'].includes(kind), '页面类型不受支持');
  if (kind === 'document') {
    check(page?.resourceId === undefined && page?.docId === undefined, '普通页面不能指定专用页面资料');
    return null;
  }
  check(Array.isArray(page.blocks) && page.blocks.length === 0, '专用页面不能包含普通内容块');
  if (kind === 'spreadsheet' || kind === 'smartTable' || kind === 'board') {
    check(page.docId === undefined, kind === 'board' ? '白板页面不能指定图表资料' : '电子表格页面不能指定图表资料');
    check(typeof page.resourceId === 'string' && ID.test(page.resourceId), '电子表格页面的资料 ID 不合法');
    const resource = project?.resources?.find(item => item.id === page.resourceId);
    check(resource, `页面引用的资料 ${page.resourceId} 不存在`);
    check(resource.type === RESOURCE_TYPE[kind], kind === 'board' ? '白板页面与资料类型不一致' : '表格页面与资料类型不一致');
    return {kind, resource};
  }
  check(page.resourceId === undefined, '关系图页面不能指定电子表格资料');
  check(typeof page.docId === 'string' && ID.test(page.docId), '关系图页面的画布 ID 不合法');
  const document = project?.documents?.find(item => item.id === page.docId);
  check(document, `页面引用的画布 ${page.docId} 不存在`);
  return {kind, document};
}

/** Preserve old page IDs and metadata while moving the graph into the body. */
export function normalizeLegacyGraphPage(project, page) {
  if (page.kind !== 'graph') return page;
  resolveTypedPage(project, page);
  const {docId, ...metadata} = page;
  return {...metadata, kind: 'document', blocks: [createBlock('diagram', {id: 'embedded_graph', docId})]};
}

/** The returned batch creates the source before the page; applyOperations commits or rejects both. */
export function createTypedPageOperations(kind, title, options = {}, project) {
  check(['spreadsheet', 'smartTable', 'board'].includes(kind), '专用页面类型不受支持，关系图请从资料创建');
  check(typeof title === 'string' && title.trim() && title.length <= 160, '页面标题不能为空，且不能超过 160 个字符');
  check(options.blocks === undefined || (Array.isArray(options.blocks) && options.blocks.length === 0), '专用页面不能包含普通内容块');
  check(options.docId === undefined, '专用页面资料类型不一致');
  const operations = [], sources = {...project, resources: [...(project?.resources || [])]};
  let resourceId = options.resourceId;
  if (resourceId === undefined) {
    const resource = createResource(RESOURCE_TYPE[kind], {name: title.slice(0, 120), createdAt: options.createdAt, updatedAt: options.updatedAt, updatedBy: options.updatedBy, ...(options.smartTable ? {smartTable: options.smartTable} : {}), ...(options.workbook ? {workbook: options.workbook} : {}), ...(options.board ? {board: options.board} : {})});
    resourceId = resource.id; sources.resources.push(resource);
    operations.push({kind: 'resource:add', resource});
  }
  const page = createPage(title, {...options, kind, resourceId, blocks: []});
  resolveTypedPage(sources, page);
  operations.push({kind: 'page:add', page});
  return {page, operations};
}
