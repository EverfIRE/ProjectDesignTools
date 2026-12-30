import {ARCHIVE_QUERY_SCHEMA,listArchives} from '../public/core/document-archive.js';
import {createReleaseStatus} from './release-status.js';
import {editingGuide} from '../public/core/editing-guide.js';
import { compileAction, querySmartTable, SMART_TABLE_QUERY_SCHEMA, queryBoard, BOARD_QUERY_SCHEMA } from './automation-actions.js';
import { aiActions, contentTypes, isObject, objectSchema as object, validateAiAction } from './ai-action-policy.js';
import { parseProjectLink } from '../public/core/project-link.js';
import { projectShareURL } from '../public/core/project-navigation.js';
import { searchPages } from '../public/core/wiki.js';
import {listPageTags,TAG_QUERY_SCHEMA} from '../public/core/page-tags.js';
import { serializeMermaid } from '../public/core/graph.js';
import { AI_EDIT, AI_PLAN_ID, AI_REQUEST_ID, AI_RESULT_BYTES, aiDigest, aiId, aiMutationResponse } from './ai-state.js';
import { createBoundedCache } from '../public/core/bounded-cache.js';
import { embeddedMedia } from '../public/core/embedded-media.js';
import { safeUrl } from '../public/core/wiki-url.js';

const ID = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;
const MAX_RESPONSE_BYTES = 256 * 1024;
const MAX_PLAN_BYTES = 2 * 1024 * 1024;
const PAGE_SIZE = 30;
const PLAN_MS = 5 * 60_000;
const string = maxLength => ({ type:'string', maxLength });
const identifier = { ...string(64), pattern:ID.source };
const revision = { type:'integer', minimum:0 };
const EXTENSION_ID = /^[a-z][a-z0-9_.-]{0,63}$/u;
const extensionId = { ...string(64), pattern:EXTENSION_ID.source };
const actionInput = { expectedRevision:revision, action:{ enum:[...aiActions.keys()] }, args:{ type:'object' } };
const readFormat = { enum:['summary','json'] };
const tableQuery = structuredClone(SMART_TABLE_QUERY_SCHEMA);
for (const schema of [tableQuery,...(tableQuery.anyOf ?? [])]) schema.properties.limit.maximum = 30;
const tools = [
  { name:'version_status',description:'只读检查服务、安装文件、管理工具版本和更新状态。升级与回退需管理员操作',inputSchema:object({}) },
  { name:'list_archives',description:'按标题搜索和分页读取文档归档目录。用 page.unstore 取消归档后读取正文',inputSchema:ARCHIVE_QUERY_SCHEMA },
  { name:'project_context', description:'起草前完整读取 editingGuide.aiRules。项目内容规范优先于模板、历史写法和通用建议。再核对页面层级与资料索引。', inputSchema:object({ offset:revision }) },
  { name:'resolve_link', description:'在已授权项目中查找项目链接指向的内容', inputSchema:object({ link:string(4096) }, ['link']) },
  { name:'list_tags',description:'按名称搜索并分页读取可见标签、使用页数和未标记页数，写入前优先复用',inputSchema:TAG_QUERY_SCHEMA },
  { name:'search_pages', description:'搜索活动页面，按标签或未标记筛选时可将 query 留空', inputSchema:object({ query:string(200), tag:string(32), untagged:{type:'boolean'}, offset:revision }, ['query']) },
  { name:'read_home', description:'分页读取项目首页模块与布局。format=json 分段读取完整首页或指定 moduleId 的模块', inputSchema:object({ moduleId:identifier, offset:revision, format:readFormat }) },
  { name:'read_page', description:'分页读取活动页面，提供 blockId 可分段读取文字。format=json 分段读取整页或单个内容块的结构和样式', inputSchema:object({ pageId:identifier, blockId:identifier, offset:revision, format:readFormat }, ['pageId']) },
  { name:'read_diagram', description:'分段读取 Mermaid 源码。format=json 获取包含节点、连线、样式与分组 ID 的完整文档', inputSchema:object({ documentId:identifier, offset:revision, format:{enum:['source','json']} }, ['documentId']) },
  { name:'read_resource', description:'按字符位置读取当前项目的独立资料 JSON，拼接 json 片段后解析', inputSchema:object({ resourceId:identifier, offset:revision }, ['resourceId']) },
  { name:'extension_types', description:'分页列出已启用的扩展资料。提供插件 ID、资料类型和数据版本可读取对应内容契约与初始值',
    inputSchema:object({offset:revision,pluginId:extensionId,resourceType:extensionId,dataVersion:{type:'integer',minimum:1,maximum:65535}}) },
  { name:'query_smart_table', description:'读取当前项目内智能表格的视图和记录', inputSchema:tableQuery },
  { name:'query_board', description:'用 pageId 或 resourceId 读取视觉白板。可按对象 ID、分组、标签、类型、文字和连线关系组合筛选。先用 kinds=["frame"] 或 format=tags 发现分组和标签，再按 nextOffset 与 expectedRevision 分页。', inputSchema:BOARD_QUERY_SCHEMA },
  { name:'action_catalog', description:'列出可用内容操作，可指定 action 获取完整参数定义', inputSchema:object({ action:{ enum:[...aiActions.keys()] },
    detail:{ enum:['compact','full'] } }) },
  { name:'preview_changes', description:'预演并冻结改动。逐条对照 editingGuide.aiRules 和 review 核对本批内容，有偏差先改稿再预演。', inputSchema:object(actionInput, ['expectedRevision','action','args']) },
  { name:'apply_changes', description:'核对项目规范后提交 planId。设置项目规范原文时必须使用预演计划。', inputSchema:object({ requestId:{ ...string(128), pattern:AI_REQUEST_ID.source },
    planId:{ ...string(35), pattern:AI_PLAN_ID.source }, ...actionInput }, ['requestId']) },
  { name:'operation_result', description:'按原请求 ID 核对已保存的写入结果', inputSchema:object({
    requestId:{ ...string(128), pattern:AI_REQUEST_ID.source },
  }, ['requestId']) },
];
const editTools = new Set(['action_catalog','preview_changes','apply_changes','operation_result']);
const pageInfo = ({ id, title, summary, kind, parentId, resourceId, docId, markdownFile }) => ({
  id, title, summary, kind, parentId, resourceId, docId, ...(markdownFile && {markdownFile:{name:markdownFile.name}}),
});
const diagramInfo = ({ id, name, mode }) => ({ id, name, mode });
const resourceInfo = ({ id, type, name }) => ({ id, type, name });
function blockInfo(block) {
  const { id,type,span,height,level,language,tone,docId,resourceId,viewId,pageId,assetId,caption,alt } = block;
  return { id,type,span,height,
    ...(contentTypes.includes(type) && { content:block.content.slice(0,4096), truncated:block.content.length > 4096, level,language,tone }),
    ...(docId && { documentId:docId }), ...(resourceId && { resourceId }), ...(viewId && { viewId }),
    ...(assetId && { assetId }), ...(pageId && { pageId }),
    ...(caption && { caption:caption.slice(0,256) }), ...(alt && { alt:alt.slice(0,256) }) };
}

export function createAiTools({ releaseStatus=createReleaseStatus(),origin, mutate, RequestError, pluginCatalog,
  prepareAction = (project, action, args, context) => compileAction(project, action, args, { ...context, validateAction:validateAiAction }) }) {
  const plans = createBoundedCache({ maxEntries:256, maxWeight:16 * 1024 * 1024 });
  const fail = (status, code, message) => { throw new RequestError(status, code, message); };
  const check = (data, allowed) => {
    if (!isObject(data) || Object.keys(data).some(key => !allowed.includes(key))) fail(400, 'AI_INVALID_INPUT', '参数无效或包含未允许的字段');
  };
  function identifierValue(value) {
    if (typeof value !== 'string' || !ID.test(value)) fail(400, 'AI_INVALID_INPUT', '请提供有效的内容 ID');
    return value;
  }
  function offset(value = 0) {
    if (!Number.isSafeInteger(value) || value < 0) fail(400, 'AI_INVALID_INPUT', '分页位置无效');
    return value;
  }
  function paginate(items, start, size = PAGE_SIZE) {
    return { items:items.slice(start, start + size), nextOffset:start + size < items.length ? start + size : null };
  }
  function textPart(text, start, key) {
    let end = start + 16_384;
    if (end < text.length && /[\uD800-\uDBFF]/.test(text[end-1])) end--;
    return { [key]:text.slice(start, end), nextOffset:end < text.length ? end : null };
  }
  function find(items, id) { return items.find(item => item.id === id) ?? fail(404, 'AI_TARGET_NOT_FOUND', '找不到指定内容'); }
  function activePage(project, id) { return find(project.pages.filter(page => !page.archived), identifierValue(id)); }
  function blockAt(project, source, owner, blockId) {
    if (source === 'page') return activePage(project,owner).blocks.find(item=>item.id===blockId);
    const module = project.home.modules.find(item=>item.id===owner);
    return module?.block?.id === blockId ? module.block : undefined;
  }
  function blockLocation(source, owner, block) {
    return {type:block.type,blockId:block.id,...(source === 'page' ? {pageId:owner} : {moduleId:owner}),
      ...(block.resourceId && {resourceId:block.resourceId}),...(block.docId && {documentId:block.docId})};
  }
  function targetInfo(project, { kind, id }) {
    if (kind === 'home') return { kind, title:project.home.title || project.name };
    if (kind === 'page') {
      const {kind:pageKind = 'document', ...page} = pageInfo(activePage(project,id));
      return {kind,pageKind,...page};
    }
    if (kind === 'document') return { kind, ...diagramInfo(find(project.documents, id)) };
    const [source, owner, blockId, mediaBlockId, mediaIndex] = id.split(':');
    if (source === 'resource') return { kind, ...resourceInfo(find(project.resources ?? [], owner)) };
    if (source === 'doc') return { kind:'document', ...diagramInfo(find(project.documents, owner)) };
    if (source === 'media') {
      const block = blockAt(project,owner,blockId,mediaBlockId);
      const media = embeddedMedia(block)[Number(mediaIndex)];
      const url = safeUrl(media?.url,{image:true});
      if (!url) fail(404,'AI_TARGET_NOT_FOUND','找不到指定的媒体');
      return {kind,id,...blockLocation(owner,blockId,block),type:media.type,url};
    }
    const block = blockAt(project,source,owner,blockId);
    if (!block) fail(404,'AI_TARGET_NOT_FOUND','找不到指定内容');
    return {kind,id,...blockLocation(source,owner,block)};
  }

  function focusedTarget(project, target, focus) {
    if (!focus) return undefined;
    const blockId = focus.smartBlock ?? focus.focusBlock;
    let location;
    let block;
    if (target.kind === 'page' && blockId) {
      block = blockAt(project,'page',target.id,blockId);
      if (block) location = blockLocation('page',target.id,block);
    } else if (target.kind === 'home' && blockId && focus.focusModule) {
      block = blockAt(project,'home',focus.focusModule,blockId);
      if (block) location = blockLocation('home',focus.focusModule,block);
    } else if (target.kind === 'resource' && target.blockId) {
      const source = target.pageId ? 'page' : 'home', owner = target.pageId ?? target.moduleId;
      block = blockAt(project,source,owner,target.blockId);
      if (block) location = blockLocation(source,owner,block);
    }
    if (!focus.smartTable) return location;
    const resourceId = location?.resourceId ??
      (target.kind === 'resource' && target.type === 'smartTable' && !target.blockId ? target.id : target.resourceId);
    const document = resourceId ? project.resources?.find(item=>item.id===resourceId && item.type==='smartTable')?.smartTable : block?.smartTable;
    const table = document?.tables.find(item=>item.id===focus.smartTable);
    if (!table) return location;
    const view = table.views.find(item=>item.id===focus.smartView);
    return {...(location ?? {type:'smartTable',resourceId,...(target.kind==='page' && {pageId:target.id})}),
      tableId:table.id,...(view && {viewId:view.id})};
  }

  function resultLink(project, args, result) {
    const moduleId = result.moduleId ?? args.moduleId;
    const pageId = result.pageId ?? result.pageIds?.[0] ?? (moduleId ? undefined : args.pageId);
    const documentId = result.documentId ?? args.documentId ?? (!pageId && result.documentIds?.[0]);
    const resourceId = result.resourceId ?? args.resourceId;
    const target = documentId ? { graph:true, docId:documentId } : pageId ? { pageId } : resourceId ? { resourceId:`resource:${resourceId}` } : {};
    const link = projectShareURL({ isShared:true, project }, target, origin);
    const blockId = result.blockId ?? args.blockId ?? (moduleId && project.home.modules.find(item=>item.id===moduleId)?.block?.id);
    if (moduleId) link.searchParams.set('focusModule',moduleId);
    if (!documentId && (pageId || moduleId) && blockId) link.searchParams.set('focusBlock', blockId);
    if (!documentId && result.tableId && !pageId) link.searchParams.set('smartTable',result.tableId);
    else if (!documentId && result.tableId && blockId) {
      link.searchParams.set('smartTable',result.tableId);
      link.searchParams.set('smartBlock',blockId);
    }
    return link.href;
  }

  function mutationResult(project, args, result) {
    if (!result.steps) {
      const response = { ...result, link:resultLink(project, args, result) };
      // Bulk graph edits and imports can produce more IDs than a durable receipt holds.
      for (const [key,values] of Object.entries(result)) {
        if (!Array.isArray(values)) continue;
        if (Buffer.byteLength(JSON.stringify(response)) <= AI_RESULT_BYTES) break;
        response[key] = values.slice(0,8);
        if (key === 'warnings') response[key] = [];
        if (response[key].length !== values.length) (response.omitted ??= {})[key] = values.length - response[key].length;
      }
      return response;
    }
    const index = result.steps.findIndex((step, offset) => step.result.pageId || args.steps[offset].args.pageId);
    const main = index < 0 ? 0 : index;
    const link = resultLink(project, args.steps[main].args, result.steps[main].result);
    const response = { link, stepCount:result.steps.length, steps:[] };
    for (const step of result.steps) {
      response.steps.push(step);
      if (Buffer.byteLength(JSON.stringify(response)) > AI_RESULT_BYTES - 60) { response.steps.pop(); break; }
    }
    if (response.steps.length !== response.stepCount) response.omittedSteps = response.stepCount - response.steps.length;
    return response;
  }

  async function changes(auth, name, input) {
    const preview = name === 'preview_changes';
    check(input, preview ? ['expectedRevision','action','args'] : ['requestId','planId','expectedRevision','action','args']);
    const { grant } = auth;
    const { action, planId, requestId = preview ? aiId('pv') : undefined } = input;
    if (typeof requestId !== 'string' || !AI_REQUEST_ID.test(requestId)) fail(400, 'AI_INVALID_INPUT', '请提供有效的 requestId');
    const fromPlan = planId !== undefined;
    if (fromPlan) {
      check(input, ['requestId','planId']);
      if (typeof planId !== 'string' || !AI_PLAN_ID.test(planId)) fail(400, 'AI_INVALID_INPUT', '预演计划 ID 无效');
    } else if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0 || typeof action !== 'string' || !isObject(input.args)) {
      fail(400, 'AI_INVALID_INPUT', '请提供 expectedRevision、action 和 args');
    }
    const plan = fromPlan ? plans.get(planId) : null;
    const ai = { grant, authorize:auth.assert, planId, digest:aiDigest(fromPlan ? { planId } : {
      expectedRevision:input.expectedRevision, action, args:input.args,
    }) };
    let frozen;
    const compile = async project => {
      if (fromPlan) return plan.prepared;
      const args = input.args;
      const {nickname,subjectId,wpsIdentity}=auth.session;
      const nativePlan = await prepareAction(project, action, args, { actor:nickname, guardAi:true, layoutGeneratedGraphs:true,
        ...(wpsIdentity&&subjectId&&{actorContact:{id:subjectId,name:wpsIdentity.name||nickname}}) });
      const prepared = { ...nativePlan, result:mutationResult(project, args, nativePlan.result ?? {}) };
      if (Buffer.byteLength(JSON.stringify(prepared.result ?? {})) > AI_RESULT_BYTES) fail(413, 'AI_RESULT_TOO_LARGE', '操作回执超出大小限制');
      if (preview) {
        const bytes = Buffer.byteLength(JSON.stringify(prepared));
        if (bytes > MAX_PLAN_BYTES) fail(413, 'AI_PLAN_TOO_LARGE', '请缩小修改范围再预演');
        frozen = { prepared:structuredClone(prepared), bytes };
      }
      return prepared;
    };
    ai.planAvailable = () => {
      if (fromPlan && (plan?.grantId !== grant.id || plan.expiresAt <= Date.now())) fail(409, 'AI_PLAN_EXPIRED', '预演计划已失效，请重新预演');
    };
    const result = await mutate(auth.session, { requestId, expectedRevision:fromPlan ? plan?.revision : input.expectedRevision,
      dryRun:preview, action:fromPlan ? 'apply_plan' : action }, { compile, delegated:ai });
    if (!preview) return result;
    const id = aiId('ap'), expiresAt = Math.min(grant.expiresAt, Date.now() + PLAN_MS);
    plans.set(id, { grantId:grant.id, revision:result.revision, expiresAt, prepared:frozen.prepared }, frozen.bytes);
    return { projectId:result.projectId, revision:result.revision, editingGuide:result.editingGuide, planId:id, expiresAt:new Date(expiresAt).toISOString(), result:result.result };
  }

  function list(auth) { return tools.filter(tool => auth.grant.scope.includes(AI_EDIT) || !editTools.has(tool.name)); }
  async function invoke(auth, name, input = {}) {
    const {project,aiReceipts,uncertainAiReceipts} = auth.assert();
    if (!tools.some(tool => tool.name === name)) fail(404, 'AI_TOOL_NOT_FOUND', '找不到此 AI 工具');
    if (editTools.has(name) && !auth.grant.scope.includes(AI_EDIT)) fail(403, 'AI_SCOPE_REQUIRED', '此操作需要项目内容编辑授权');
    if (name === 'preview_changes' || name === 'apply_changes') return changes(auth, name, input);
    if (name === 'operation_result') {
      check(input,['requestId']);
      if (typeof input.requestId !== 'string' || !AI_REQUEST_ID.test(input.requestId)) fail(400,'AI_INVALID_INPUT','请提供有效的 requestId');
      if (uncertainAiReceipts?.some(item=>item.grantId === auth.grant.id && item.requestId === input.requestId &&
          (item.expiresAt ?? Infinity) > Date.now())) {
        fail(503,'STORAGE_OUTCOME_UNKNOWN','此请求的磁盘保存状态待核对，请稍后查询原请求');
      }
      const receipt = aiReceipts?.find(item=>item.grantId === auth.grant.id && item.requestId === input.requestId);
      if (!receipt || receipt.expiresAt <= Date.now()) fail(404,'AI_RECEIPT_UNAVAILABLE','此请求没有可用的已保存回执');
      return aiMutationResponse(project,input,receipt,true);
    }
    let result;
    switch (name) {
      case 'version_status':
        check(input,[]);
        result={release:await releaseStatus.read()};
        break;
      case 'list_archives':
        check(input,Object.keys(ARCHIVE_QUERY_SCHEMA.properties));
        try{result=listArchives(project,input);}
        catch(error){fail(400,'AI_INVALID_INPUT',error.message);}
        break;
      case 'list_tags':
        check(input,Object.keys(TAG_QUERY_SCHEMA.properties));
        try{result=listPageTags(project,input);}
        catch(error){fail(400,'AI_INVALID_INPUT',error.message);}
        break;
      case 'project_context': {
        check(input, ['offset']);
        const start = offset(input.offset);
        result = { editingGuide:editingGuide(project), name:project.name, home:{title:project.home.title,moduleCount:project.home.modules.length},
          pages:paginate(project.pages.filter(page => !page.archived).map(pageInfo), start),
          ...(auth.session.wpsScope&&{permissions:{project:auth.session.wpsScope.base??'deny',
            pages:Object.fromEntries(project.pages.filter(p=>auth.session.wpsScope.pages[p.id]).map(p=>[p.id,auth.session.wpsScope.pages[p.id]]))}}),
          archives:listArchives(project,{offset:start}),release:await releaseStatus.read(),
          documents:paginate(project.documents.map(diagramInfo), start), resources:paginate((project.resources ?? []).map(resourceInfo), start) };
        break;
      }
      case 'resolve_link': {
        check(input, ['link']);
        const link = parseProjectLink(input.link, { origin, sharedOnly:true });
        if (!link) fail(400, 'AI_INVALID_LINK', '请使用本站的共享项目链接');
        if (link.projectId !== project.id) fail(403, 'AI_PROJECT_FORBIDDEN', '此授权属于另一个项目');
        const target = targetInfo(project,link.target);
        const selection = focusedTarget(project,target,link.focus);
        result = {target,...(link.focus && {focus:link.focus}),...(selection && {selection})};
        break;
      }
      case 'search_pages': {
        check(input, ['query','offset','tag','untagged']);
        const {query,tag='',untagged=false}=input;
        if(typeof tag!=='string'||tag.length>32||typeof untagged!=='boolean'||typeof query!=='string'||query.length>200||
          (!query.trim()&&!tag.trim()&&!untagged))fail(400,'AI_INVALID_INPUT','请提供有效的搜索词或标签筛选条件');
        result = paginate(searchPages(project,query,{tag:untagged?'':tag,untagged}).map(({ page, excerpt, score }) => ({ page:pageInfo(page), excerpt, score })), offset(input.offset));
        break;
      }
      case 'read_home': {
        check(input,['moduleId','format','offset']);
        const home = project.home;
        const module = input.moduleId === undefined ? null : find(home.modules,identifierValue(input.moduleId));
        const start = offset(input.offset);
        if (input.format === 'json') {
          result = textPart(JSON.stringify(module ?? home),start,'json');
          break;
        }
        if (input.format !== undefined && input.format !== 'summary') fail(400,'AI_INVALID_INPUT','首页格式无效');
        const items = (module ? [module] : home.modules).map(({block,...fields}) => ({
          ...fields, ...(block && {block:blockInfo(block)}),
        }));
        result = {home:{version:home.version,title:home.title},modules:paginate(items,start,8)};
        break;
      }
      case 'read_page': {
        check(input, ['pageId','blockId','offset','format']);
        const page = activePage(project, input.pageId);
        if (input.format === 'json') {
          const value = input.blockId === undefined ? page : find(page.blocks,identifierValue(input.blockId));
          result = textPart(JSON.stringify(value),offset(input.offset),'json');
          break;
        }
        if (input.format !== undefined && input.format !== 'summary') fail(400,'AI_INVALID_INPUT','页面格式无效');
        if (input.blockId !== undefined) {
          const block = find(page.blocks, identifierValue(input.blockId));
          if (!contentTypes.includes(block.type)) fail(400, 'AI_INVALID_INPUT', '正在读取的组件没有可分段读取的文字内容');
          result = { pageId:page.id, blockId:block.id, ...textPart(block.content, offset(input.offset), 'content') };
          break;
        }
        result = { page:{...pageInfo(page),tags:page.tags,cover:page.cover,order:page.order},
          blocks:paginate(page.blocks.map(blockInfo),offset(input.offset),12) };
        break;
      }
      case 'read_diagram': {
        check(input, ['documentId','offset','format']);
        const document = find(project.documents, identifierValue(input.documentId));
        if (input.format === 'json') {
          result = {document:diagramInfo(document),...textPart(JSON.stringify(document),offset(input.offset),'json')};
          break;
        }
        if (input.format !== undefined && input.format !== 'source') fail(400,'AI_INVALID_INPUT','图表格式无效');
        const source = document.mode === 'text' ? document.source : serializeMermaid(document.graph);
        result = { document:diagramInfo(document), ...textPart(source, offset(input.offset), 'source') };
        break;
      }
      case 'read_resource': {
        check(input, ['resourceId','offset']);
        const resource = find(project.resources, identifierValue(input.resourceId));
        result = { resource:resourceInfo(resource), ...textPart(JSON.stringify(resource), offset(input.offset), 'json') };
        break;
      }
      case 'extension_types': {
        check(input,['offset','pluginId','resourceType','dataVersion']);
        const {pluginId,resourceType,dataVersion} = input;
        if (pluginId !== undefined || resourceType !== undefined || dataVersion !== undefined) {
          if (input.offset !== undefined || [pluginId,resourceType].some(id=>typeof id !== 'string' || !EXTENSION_ID.test(id)) ||
              !Number.isInteger(dataVersion) || dataVersion < 1 || dataVersion > 65535) {
            fail(400,'AI_INVALID_INPUT','请同时提供有效的插件 ID、资料类型与数据版本');
          }
          const type = pluginCatalog?.resolveType({pluginId,resourceType,dataVersion});
          if (!type) fail(404,'PLUGIN_TYPE_NOT_FOUND','找不到已启用的扩展资料类型或版本');
          result = {type};
        } else {
          const entries = pluginCatalog?.listEnabled().flatMap(plugin=>plugin.resources.map(({entryUrl,...resource})=>({pluginId:plugin.id,...resource}))) ?? [];
          result = paginate(entries,offset(input.offset));
        }
        break;
      }
      case 'query_board':
        check(input,Object.keys(BOARD_QUERY_SCHEMA.properties));
        result = queryBoard(project,input);
        break;
      case 'query_smart_table':
        check(input, Object.keys(SMART_TABLE_QUERY_SCHEMA.properties));
        if (input.limit > 30) fail(400, 'AI_INVALID_INPUT', '每次最多读取 30 条记录');
        result = querySmartTable(project, { limit:30, ...input }, {viewerContactId:auth.session.subjectId});
        break;
      case 'action_catalog':
        check(input, ['action','detail']);
        if (input.detail !== undefined && !['compact','full'].includes(input.detail)) fail(400, 'AI_INVALID_INPUT', '可选详情规格为 compact 或 full');
        if (input.action !== undefined) {
          const selected = aiActions.get(input.action);
          if (!selected) fail(404, 'AI_ACTION_NOT_FOUND', '找不到此 AI 内容操作');
          result = { actions:[selected] };
        } else result = { actions:input.detail === 'full' ? [...aiActions.values()] : [...aiActions.values()].map(({ name, description }) => ({ name, description })) };
        break;
    }
    const response = { projectId:project.id, revision:project.revision, ...result };
    if (Buffer.byteLength(JSON.stringify(response)) > MAX_RESPONSE_BYTES) fail(413, 'AI_RESPONSE_TOO_LARGE', '结果过大，请减小读取范围');
    return response;
  }
  return { invoke, list };
}
