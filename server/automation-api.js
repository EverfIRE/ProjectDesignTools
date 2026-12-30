import {createReleaseStatus} from './release-status.js';
import {archiveDirectory,listArchives} from '../public/core/document-archive.js';
import {editingGuide} from '../public/core/editing-guide.js';
import { MODEL_NOTE_EDIT_SCHEMA } from '../public/core/model-notes.js';
import { APP_VERSION } from '../public/core/app-version.js';
import {smartAutomationContactId} from '../public/core/smart-document-contact-actor.js';
import {getProjectAutomationCatalog} from '../public/core/project-automation.js';
import {createRichContentAPI} from './rich-content-api.js';
/** Versioned automation transport. Project mutations are injected from the shared WS save queue. */
import { getActionCatalog, getEntitySchemas, querySmartTable, SMART_TABLE_QUERY_SCHEMA, queryBoard, BOARD_QUERY_SCHEMA } from './automation-actions.js';
import { buildOpenAPI } from './openapi.js';
import { parseMindmapRequest } from './mindmap-api.js';
import { LIMITS } from '../public/core/operations.js';
import { VISUAL_BOARD_SCHEMA, VISUAL_BOARD_LIMITS } from '../public/core/visual-board.js';
import { renderContentCondition, RESOURCE_KINDS } from '../public/core/resources.js';
import { SMART_PERSON_INFO_PARTS } from '../public/core/smart-document-person-info.js';
import { WPS_PERSON_INFO_BATCH_LIMIT } from './wps-department-directory.js';
import { getBreadcrumbs, searchPages, backlinks } from '../public/core/wiki.js';
import {listPageTags} from '../public/core/page-tags.js';
import { serializeMermaid, analyzeGraph } from '../public/core/graph.js';
import { pageToMarkdown, projectToMarkdown, resourceToMarkdown } from '../public/core/wiki-markdown.js';
import { PROJECT_ASSET_MIME_EXTENSIONS, PROJECT_ASSET_MAX_FILE_BYTES } from '../public/core/project-asset-types.js';

const ID = { type: 'string', pattern: '^[A-Za-z_][A-Za-z0-9_-]{0,63}$', maxLength: 64 };
const REQUEST_ID = { type: 'string', pattern: '^[A-Za-z0-9_-]{1,128}$', minLength: 1, maxLength: 128 };
const revision = { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER };
const object = (properties, required = Object.keys(properties)) => ({ type: 'object', properties, required, additionalProperties: false });
const array = (items, maxItems) => ({ type: 'array', items, ...(maxItems === undefined ? {} : { maxItems }) });
const ref = name => ({ $ref: `#/$defs/${name}` });
const anchor = { anyOf: [ID, { type: 'null' }, { const: '' }] };
const nullableId = { anyOf: [ID, { type: 'null' }] };
const str = maxLength => ({ type: 'string', maxLength });
const bool = { type: 'boolean' };
const componentHeight = { anyOf: [{ type: 'integer', minimum: 32, maximum: 2400 }, { type: 'null' }] };
const expectedLayout = array(object({ id: ID, span: { type: 'integer', minimum: 1, maximum: 12 }, height: componentHeight }, ['id', 'span']), 250);
const native = [];
function operation(kind, description, properties, required = Object.keys(properties)) {
  native.push({ kind, description, parameters: object({ kind: { const: kind }, ...properties }, ['kind', ...required]) });
}
operation('model:annotate','添加、修改、处理或移除单条三维模型批注。pageId 和 moduleId 需指定其中一个。编辑已有意见须提供批注的当前 version。',{
  pageId:ID,moduleId:ID,blockId:ID,assetId:{type:'string',pattern:'^a_[a-f0-9]{32}$'},edit:MODEL_NOTE_EDIT_SCHEMA
},['blockId','assetId','edit']);
native.at(-1).parameters.oneOf=[{required:['pageId']},{required:['moduleId']}];
operation('project:rename', '修改项目名称', { name: { ...str(120), minLength: 1 } });
operation('home:replace', '以完整首页和旧值并发保护更新首页', { home: ref('Home'), expected: ref('Home'), expectedRevision: revision }, ['home', 'expected']);
operation('resource:add', '添加独立资料或原子提升内联来源', { resource: ref('Resource'), source: ref('ResourceSource') }, ['resource']);
operation('resource:update', '以旧值保护更新共享资料', { resourceId: ID, patch: ref('ResourcePatch'), expected: ref('ResourceExpected') });
const boardIds = {...array(ID, VISUAL_BOARD_LIMITS.elements), uniqueItems:true};
operation('resource:board-edit', '单独提交白板增量，内部版本与工程版本须一致。upsert 写入完整元素，order 如提供须包含全部保留的元素。', {
  resourceId: ID, expectedRevision: revision, remove: boardIds, upsert: VISUAL_BOARD_SCHEMA.properties.elements, order: boardIds,
}, ['resourceId','expectedRevision','remove','upsert']);
operation('resource:remove', '移除未被引用的资料', { resourceId: ID, expected: ref('ResourceExpected'), expectedRevision: revision }, ['resourceId']);
operation('doc:add', '添加图表资料', { document: ref('Document') });
operation('doc:remove', '移除图表资料', { docId: ID, expectedRevision: revision }, ['docId']);
operation('doc:update', '修改图表名称、模式或源码', { docId: ID, patch: object({ name: str(120), mode: { enum: ['graph', 'text'] }, source: str(500000) }, []) });
operation('page:add', '添加页面', { page: ref('Page') });
operation('page:update', '更新页面属性', { pageId: ID, patch: ref('PagePatch'), expected: ref('PagePatch') }, ['pageId', 'patch']);
operation('page:move', '调整页面父级和顺序', { pageId: ID, parentId: nullableId, beforeId: anchor }, ['pageId', 'parentId']);
operation('page:store','高压缩归档当前页面并提升子页面',{pageId:ID});
operation('page:unstore','取消文档归档',{pageId:ID});
operation('page:archive', '移入回收站或从中恢复（含子页面）', { pageId: ID, archived: bool });
operation('page:purge', '永久删除已归档页面及其已归档子页面；保留共享原件与既有页面链接', { pageId: ID, expectedRevision: revision });
operation('trash:empty', '永久删除所有已归档页面；存在未归档子页面时拒绝执行', { expectedRevision: revision });
operation('block:add', '添加内容块', { pageId: ID, block: ref('Block'), afterId: anchor, expectedLayout }, ['pageId', 'block']);
operation('block:update', '更新内容块；共享内容写入时 expected 必须含 resourceId 和对应旧内容', { pageId: ID, id: ID, patch: ref('BlockPatch'), expected: ref('BlockPatch'), expectedLayout, expectedRevision: revision }, ['pageId', 'id', 'patch']);
operation('block:remove', '移除内容块', { pageId: ID, id: ID, expectedRevision: revision }, ['pageId', 'id']);
operation('block:move', '调整内容块顺序', { pageId: ID, id: ID, beforeId: anchor, expectedLayout }, ['pageId', 'id']);
operation('node:add', '添加节点', { docId: ID, node: ref('Node') });
operation('node:update', '更新节点', { docId: ID, id: ID, patch: ref('NodePatch') });
operation('node:remove', '移除节点及关联边', { docId: ID, id: ID });
const nodePosition = object({ id: ID, x: { type: 'number', minimum: -100000, maximum: 100000 }, y: { type: 'number', minimum: -100000, maximum: 100000 } });
operation('nodes:move', '批量移动节点', { docId: ID, positions: array(nodePosition, 2000), expected: array(nodePosition, 2000) }, ['docId','positions']);
operation('edge:add', '添加连线', { docId: ID, edge: ref('Edge') });
operation('edge:update', '更新连线和端点', { docId: ID, id: ID, patch: ref('EdgePatch') });
operation('edge:remove', '移除连线', { docId: ID, id: ID });
operation('group:add', '添加分组', { docId: ID, group: ref('Group') });
operation('group:update', '更新分组', { docId: ID, id: ID, patch: ref('GroupPatch'),
  expected: object({frame:{anyOf:[getEntitySchemas().Group.properties.frame,{type:'null'}]},nodeIds:array(ID,LIMITS.nodes)}) }, ['docId','id','patch']);
operation('group:remove', '移除分组', { docId: ID, id: ID });
operation('graph:replace', '原子替换完整图表', { docId: ID, graph: ref('Graph') });
operation('graph:direction', '修改图表阅读方向', { docId: ID, direction: { enum: ['LR', 'RL', 'TB', 'BT'] } });
operation('history:apply','按工程修订号撤销或重做已保存编辑',{expectedRevision:revision,changes:ref('HistoryChanges')});

export function getOperationCatalog() { return structuredClone(native); }

export function getAutomationSchema() {
  const entities = getEntitySchemas();
  const patch = schema => object(Object.fromEntries(Object.entries(schema.properties).filter(([key]) => key !== 'id')), []);
  const full = (schema, required) => ({ ...schema, required });
  entities.ResourceSource = {description: '以 resource 的内容校验仍未共享的活动源块，原子提升并关联；内容变化、删除、归档或已提升均拒绝。', oneOf: [object({pageId: ID, blockId: ID}), object({homeModuleId: ID, blockId: ID})]};
  entities.SmartTableQuery=SMART_TABLE_QUERY_SCHEMA;
  entities.BoardQuery=BOARD_QUERY_SCHEMA;
  entities.ResourceExpected = object({...entities.ResourcePatch.properties, id: ID, type: {enum: [...RESOURCE_KINDS]}, createdAt: {type:'string',format:'date-time'}, updatedAt: {type:'string',format:'date-time'}, updatedBy: str(48)}, []);
  entities.ResourceExpected.allOf = [renderContentCondition(true)];
  entities.BlockPatch = patch(entities.Block);
  delete entities.BlockPatch.properties.modelNotes;
  entities.BlockPatch.allOf = [renderContentCondition(true)];
  entities.Block = full(entities.Block, ['id', 'type']);
  entities.NodePatch = patch(entities.Node); entities.EdgePatch = patch(entities.Edge); entities.GroupPatch = patch(entities.Group);
  entities.Node = full(entities.Node, ['id', 'label', 'x', 'y', 'width', 'height', 'shape', 'color']);
  entities.Edge = full(entities.Edge, ['id', 'source', 'target', 'label', 'direction', 'style']);
  entities.Group = full(entities.Group, ['id', 'label', 'color', 'nodeIds']);
  entities.Document = object({ id: ID, markdownFile:object({name:str(256),sha256:str(64)}), name: { ...str(120), minLength: 1 }, mode: { enum: ['graph', 'text'] }, source: str(500000), graph: ref('Graph') }, ['id', 'name', 'mode', 'graph']);
  const vault=object({format:{const:'deflate-v1'},at:{type:'string',format:'date-time'},size:revision,bytes:revision,
    checksum:str(64),data:str(12*1024*1024)},['format','at','size','bytes']);
  vault.readOnly=true;
  vault.description='长期归档目录信息，size 为原始字节数，bytes 为压缩字节数。完整备份还包含校验值和压缩数据。';
  entities.Page = object({ id: ID, vault, markdownFile:object({name:str(256),sha256:str(64)}), ...entities.PagePatch.properties, kind: { enum: ['document', 'spreadsheet', 'smartTable', 'board', 'graph'] }, resourceId: ID, docId: ID, parentId: nullableId, order: { type: 'number', minimum: -1e9, maximum: 1e9 }, archived: bool, createdAt: { type: 'string', format: 'date-time' }, updatedAt: { type: 'string', format: 'date-time' }, updatedBy: str(48), blocks: array(ref('Block'), 250) }, ['id', 'title', 'parentId', 'order', 'archived', 'createdAt', 'updatedAt', 'blocks']);
  entities.ParagraphAuthors = {
    type:'object',
    description:'按字段和段落顺序记录最后修改人的昵称，例如 title、summary、block:<id>:content、module:<id>:content。空字符串或缺少记录表示未知。修改内容时由服务端按当前身份自动记录。',
    propertyNames:{type:'string',minLength:1,maxLength:300,pattern:'^[A-Za-z0-9_:-]+$',not:{enum:['__proto__','constructor','prototype']}},
    additionalProperties:array(str(LIMITS.nickname),500000),
  };
  // Read models and full-value preconditions may contain this map. Neither
  // native field patches nor AI actions may supply the identity to stamp.
  for(const owner of [entities.Page,entities.Home,entities.Document,...entities.Resource.oneOf]){
    owner.properties.paragraphAuthors={...ref('ParagraphAuthors'),readOnly:true};
  }
  entities.ResourceExpected.properties.paragraphAuthors=ref('ParagraphAuthors');
  const historyEntry=name=>object({id:ID,value:{anyOf:[ref(name),{type:'null'}]}});
  entities.HistoryPage={...entities.Page,required:entities.Page.required.filter(key=>key!=='updatedAt')};
  entities.HistoryChanges=object({name:str(120),home:ref('Home'),pages:array(historyEntry('HistoryPage'),LIMITS.pages),
    resources:array(historyEntry('Resource'),LIMITS.resources),documents:array(historyEntry('Document'),LIMITS.documents)},[]);
  entities.Operation = { oneOf: native.map(item => item.parameters) };
  const envelope = { requestId: REQUEST_ID, expectedRevision: revision, dryRun: { ...bool, default: false } };
  entities.OperationRequest = object({ ...envelope, ops: { ...array(ref('Operation'), LIMITS.operations), minItems: 1 } }, ['requestId', 'expectedRevision', 'ops']);
  entities.ActionRequest = { oneOf: getActionCatalog().map(item => object({ ...envelope, action: { const: item.name }, args: item.parameters }, ['requestId', 'expectedRevision', 'action', ...(item.parameters.required?.length ? ['args'] : [])])) };
  entities.MutationResponse = object({ projectId: ID, revision, requestId: REQUEST_ID, applied: bool, deduplicated: bool, dryRun: bool, result: { type: 'object' }, project: { type: 'object' }, editingGuide: {type:'object',description:'项目写入规范 aiRules 优先。previewRequired 为真时，须先用相同会话、修订和内容 dryRun，核对 review 后在 5 分钟内提交。'} },
    ['projectId','revision','requestId','applied','deduplicated','dryRun','result','project']);
  entities.Error = object({ error: { type: 'string' }, message: { type: 'string' }, code: { type: 'string' }, revision }, ['error', 'message', 'code']);
  entities.RenderRequest = object({ target: { oneOf: [object({ kind: { const: 'home' } }), object({ kind: { enum: ['page', 'document'] }, id: ID })] }, viewport: object({ width: { type: 'integer', minimum: 320, maximum: 1920, default: 1280 }, height: { type: 'integer', minimum: 240, maximum: 1440, default: 900 }, deviceScaleFactor: { type: 'integer', minimum: 1, maximum: 2, default: 1 } }, []), fullPage: { ...bool, default: true }, format: { const: 'png' }, expectedRevision: revision }, ['target']);
  const timestamp = { type: 'string', format: 'date-time' };
  const password = { type: 'string', minLength: 6, maxLength: 128, writeOnly: true };
  const accessMode = { enum: ['protected', 'public-read', 'open','wps'], default: 'protected' };
  const passwordUnlessOpen = [{ if: { properties: { accessMode: { enum: ['open','wps'] } }, required: ['accessMode'] }, else: { required: ['password'] } }];
  entities.WpsAccount=object({companyId:{...str(256),minLength:1},userId:{...str(256),minLength:1}});
  entities.WpsIdentity=object({appId:{...str(128),minLength:1},...entities.WpsAccount.properties,name:str(256),
    avatarUrl:{...str(2048),format:'uri-reference',description:'Verified HTTPS profile image or session-bound same-origin WPS avatar path.'}},
    ['appId','companyId','userId','name']);
  entities.WpsAuthStatus=object({available:bool,authenticated:bool,secureLogin:bool,identity:ref('WpsIdentity'),message:str(1024)},['available','authenticated']);
  const personId = { ...str(68), pattern: '^wps:[a-f0-9]{64}$' };
  const personParts = Object.keys(SMART_PERSON_INFO_PARTS);
  const personQuery = object({ contactId: personId, parts: { ...array({ enum: personParts }, personParts.length), minItems: 1, uniqueItems: true } });
  entities.WpsPersonInfoRequest = object({ requests: { ...array(personQuery, WPS_PERSON_INFO_BATCH_LIMIT), minItems: 1,
    description: 'Each contactId must be distinct. The published table must use the requested contact and parts. The JSON body is limited to 16 KiB.' } });
  const personValues = object({ department: str(1024), manager: str(128), email: str(254), employeeId: str(100) }, []);
  entities.WpsPersonInfoResponse = object({ people: { ...array(object({ id: personId, values: personValues }), WPS_PERSON_INFO_BATCH_LIMIT),
    description: 'Out-of-scope or unavailable people and values may be omitted. Returned strings are transient directory projections.' } });
  const credentials = { discoverable:bool, name: { ...str(120), minLength: 1 }, accessMode, password, readerPassword: { anyOf: [password, { type: 'null' }, { const: '' }], writeOnly: true, description: 'Optional separate reader password only in protected mode. WPS rejects password fields.' }, nickname: { ...str(48), minLength: 1, default: '访客' } };
  entities.ProjectAccess = object({ discoverable:bool, mode: { enum: accessMode.enum }, hasEditorPassword: bool, hasReaderPassword: bool,canManageAccess:{...bool,description:'允许管理项目成员权限'},canDeleteProject:{...bool,description:'普通服务器工程的创建者可删除，WPS 工程仅限服务器管理员'},isOwner:bool,canDownload:{...bool,description:'可下载整个项目'},permission:{enum:['deny','reader','downloader','editor','manager']},pagePermissions:{type:'object',additionalProperties:{enum:['deny','reader','downloader','editor','manager']}} },['mode','hasEditorPassword','hasReaderPassword']);
  entities.Project = { ...object({ id: ID, aiRules:{type:'object',description:'项目级 AI_RULES.json 组织规范，仅在工作空间中由项目管理者维护。'}, name: str(120), revision, createdAt: timestamp, updatedAt: timestamp, home: ref('Home'), pages: array(ref('Page'), LIMITS.pages), documents: array(ref('Document'), LIMITS.documents), resources: array(ref('Resource'), LIMITS.resources) }, ['id','name','revision','createdAt','updatedAt','home','pages','documents']), additionalProperties: true };
  entities.MutationResponse.properties.project = ref('Project');
  entities.Project.properties.aiRules.properties={writeLimits:{readOnly:true,...object({
    maxTags:{type:'integer',minimum:0,maximum:12,description:'0 沿用系统上限'},
    tagMode:{enum:['open','existing','list']},allowedTags:array(str(32),64),
    requiredHeadings:array(str(120),64),blockedTerms:array(str(80),64),requirePaths:bool,
  })}};
  entities.CreateProjectRequest = { ...object({ ...credentials, home: ref('Home'), pages: array(ref('Page'), LIMITS.pages), documents: { ...array(ref('Document'), LIMITS.documents), minItems: 1 }, resources: array(ref('Resource'), LIMITS.resources) }, ['name']), allOf: passwordUnlessOpen };
  entities.JoinProjectRequest = object({ password: { ...password, minLength: 1, description: 'Required for protected access and public-read editor access. Omit for passwordless roles.' }, nickname: credentials.nickname, role: { enum: ['editor', 'reader'], description: 'When omitted, public-read uses reader and other modes use editor. Explicit reader always remains read-only.' } }, []);
  entities.UpdateProjectAccessRequest = object({ discoverable:bool, expectedRevision: revision, accessMode: { enum: accessMode.enum }, password: { anyOf: [password, { const: '' }], writeOnly: true, description: 'Omit or leave empty to preserve an existing editor password. WPS requires a verified identity and has no password.' }, readerPassword: { ...credentials.readerPassword, description: 'Only protected mode has an optional reader password.' } }, ['expectedRevision', 'accessMode']);
  entities.SessionResponse = object({ project: ref('Project'), token: { type: 'string', pattern: '^[A-Za-z0-9_-]{43}$' }, clientId: str(128), nickname: str(48), role: { enum: ['editor', 'reader'] }, access: ref('ProjectAccess'),authProvider:{const:'wps'},wpsIdentity:ref('WpsIdentity') },['project','token','clientId','nickname','role','access']);
  entities.MediaAsset = object({ id: ID, name: str(255), mime: { enum: Object.keys(PROJECT_ASSET_MIME_EXTENSIONS) }, size: { type: 'integer', minimum: 1, maximum: PROJECT_ASSET_MAX_FILE_BYTES }, url: str(4096) });
  entities.ImportTicket = object({ importId: { type: 'string', pattern: '^i_[a-f0-9]{32}$', minLength: 34, maxLength: 34 }, token: { type: 'string', pattern: '^[A-Za-z0-9_-]{43}$' }, expiresAt: timestamp, summary: { type: 'object' } });
  entities.ImportStatus = object({ state: { enum: ['ready', 'committing', 'complete'] }, summary: { type: 'object' }, expiresAt: timestamp, result: ref('SessionResponse') }, ['state', 'summary', 'expiresAt']);
  entities.ImportCommitRequest = { oneOf: [{ ...object(credentials, ['name']), allOf: passwordUnlessOpen }, { ...object({}), description: 'Empty body is accepted only when this import ticket has already completed and its project session is still valid, to retrieve the original result.' }] };
  entities.RenderWarning = { ...object({ code: str(128), message: str(4096) }), additionalProperties: true };
  entities.Rect = object({ x: { type: 'number' }, y: { type: 'number' }, width: { type: 'number' }, height: { type: 'number' } });
  entities.RenderLayout = { type: 'object', required: ['projectId', 'revision', 'target', 'coordinateSystem', 'viewport', 'document', 'elements', 'screenshot', 'ready'], properties: {
    projectId: ID, revision, target: entities.RenderRequest.properties.target, coordinateSystem: { const: 'document-css-pixels' },
    viewport: entities.RenderRequest.properties.viewport, document: object({ width: { type: 'number' }, height: { type: 'number' } }), content: ref('Rect'),
    elements: array({ type: 'object', properties: { kind: str(32), id: ID, pageId: ID, blockId: ID, moduleId: ID, docId: ID, rect: ref('Rect'), text: { type: 'string' }, visible: bool, overflow: { type: 'object' } }, required: ['kind', 'id', 'rect'] }),
    assets: array({ type: 'object' }), fonts: { type: 'string' }, ready: bool, renderedAt: timestamp,
    screenshot: object({ format: { const: 'png' }, fullPage: bool, clipped: bool, clip: ref('Rect'), width: { type: 'integer' }, height: { type: 'integer' } }), warnings: array(ref('RenderWarning')),
  } };
  entities.RenderResponse = object({ projectId: ID, revision, layout: ref('RenderLayout'), warnings: array(ref('RenderWarning')) });
  entities.ScreenshotResponse = object({ ...entities.RenderResponse.properties, image: object({ mimeType: { const: 'image/png' }, encoding: { const: 'base64' }, data: { type: 'string', contentEncoding: 'base64', contentMediaType: 'image/png' } }) });
  return { $schema: 'https://json-schema.org/draft/2020-12/schema', $id: '/api/v1/schema.json', title: '络简 automation API', $defs: entities };
}

export function getOpenAPI(version = APP_VERSION) { return buildOpenAPI(getAutomationSchema(), version); }

function plain(response, value, contentType = 'text/plain; charset=utf-8', extra = {}) {
  const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value);
  response.writeHead(200, { 'Content-Type': contentType, 'Content-Length': bytes.length, 'Cache-Control': 'no-store', ...extra });
  response.end(bytes);
}

/** Returns true for a handled route; false delegates compatibility aliases to app.js. */
export function createAutomationAPI({ releaseStatus=createReleaseStatus(),getRoom, bearerSession, requireDownload, scopedProject, bodyJSON, json, mutate, RequestError, version, getRenderer, legacyProject }) {
  const fail = (status, code, message) => { throw new RequestError(status, code, message); };
  const method = (request, expected) => { if (request.method !== expected) fail(405, 'METHOD_NOT_ALLOWED', `请使用 ${expected} 请求`); };
  const found = (items, id, label) => items?.find(item => item.id === id) ?? fail(404, 'RESOURCE_NOT_FOUND', `找不到${label}`);
  const knownKeys = (body, keys) => { for (const key of Object.keys(body)) if (!keys.includes(key)) fail(400, 'INVALID_INPUT', `不支持的参数：${key}`); };
  function mutationInput(body, action) {
    knownKeys(body, ['requestId', 'expectedRevision', 'dryRun', ...(action ? ['action', 'args'] : ['ops'])]);
    if (typeof body.requestId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(body.requestId)) fail(400, 'INVALID_REQUEST_ID', 'requestId 必须是 1–128 位字母、数字、下划线或连字符');
    if (!Number.isSafeInteger(body.expectedRevision) || body.expectedRevision < 0) fail(400, 'INVALID_REVISION', 'expectedRevision 必须是当前项目修订号');
    if (body.dryRun !== undefined && typeof body.dryRun !== 'boolean') fail(400, 'INVALID_INPUT', 'dryRun 必须是布尔值');
    if (action && (typeof body.action !== 'string' || (body.args !== undefined && (!body.args || typeof body.args !== 'object' || Array.isArray(body.args))))) fail(400, 'INVALID_INPUT', '请提供 action 名称和 args 对象');
    if (!action && (!Array.isArray(body.ops) || !body.ops.length || body.ops.length > LIMITS.operations)) fail(400, 'INVALID_OPERATION', '操作批次为空或过大');
    return { requestId: body.requestId, expectedRevision: body.expectedRevision, dryRun: body.dryRun ?? false, ...(action ? { action: body.action, args: body.args ?? {} } : { ops: body.ops }) };
  }
  return async function route(request, response, url) {
    const pathname = url.pathname;
    if (!pathname.startsWith('/api/v1')) return false;
    if (['/api/v1', '/api/v1/', '/api/v1/catalog', '/api/v1/schema.json', '/api/v1/openapi.json', '/api/v1/render/status'].includes(pathname)) {
      method(request, 'GET');
      let value;
      if (pathname.endsWith('/schema.json')) value = getAutomationSchema();
      else if (pathname.endsWith('/openapi.json')) value = getOpenAPI(version);
      else if (pathname.endsWith('/render/status')) { const renderer = await getRenderer(); value = await (renderer.status ? renderer.status() : renderer.getStatus()); }
      else value = { apiVersion: 'v1', version, docsUrl: '/api-docs.html', browserBridge: { global: 'window.WenShu', methods: ['list', 'state', 'call'], scope: 'current tab' }, actions: getActionCatalog(), browserProjectActions:getProjectAutomationCatalog(), operations: getOperationCatalog(), limits: LIMITS, schema: '/api/v1/schema.json', openapi: '/api/v1/openapi.json', idempotency: { scope: 'session', retainedMutations: 2048, retryResponse: 'current snapshot and original action result', dryRunReservesId: false } };
      json(response, 200, value); return true;
    }
    const match = /^\/api\/v1\/projects\/([A-Za-z_][A-Za-z0-9_-]{0,63})(.*)$/.exec(pathname);
    if (!match) return false;
    const [, projectId, suffix] = match;
    if (/^\/(?:join|nickname|access|assets|export-ticket|export)(?:\/|$)/.test(suffix)) return false;
    const session = bearerSession(request, projectId), room = getRoom(projectId);
    if (suffix==='/spreadsheets/export'||suffix==='/export.json'||suffix.endsWith('/markdown')||suffix.includes('/screenshot')) requireDownload(session,/^\/pages\/([^/]+)\/markdown$/.exec(suffix)?.[1]);
    const view = scopedProject(session,room.record.project);
    const project = suffix==='/export.json'&&!session.mcpGrantId ? view : archiveDirectory(view);
    const compact = request.headers['x-wenshu-project-encoding'] === 'compact';
    const projected = () => compact ? project : legacyProject(project);
    const projectScope = ({pages = [],home, ...fields}) => {
      if (compact) return {pages,home,...fields};
      return legacyProject({pages,home,resources:project.resources, ...fields},{scope:true});
    };
    const envelope = value => ({ projectId, revision: project.revision, ...value });
    const guardedJSON = (...args) => { bearerSession(request, projectId); return json(...args); };
    const richContentAPI = createRichContentAPI({ bodyJSON, json: guardedJSON });
    if(await richContentAPI(request,response,url,project))return true;
    if (suffix === '/boards/query') {
      method(request,'POST');
      guardedJSON(response,200,envelope(queryBoard(project,await bodyJSON(request))));return true;
    }
    if (suffix === '/smart-tables/query') {
      method(request,'POST');
      const body=await bodyJSON(request);
      guardedJSON(response,200,envelope(querySmartTable(project,body,{viewerContactId:session.wpsIdentity?smartAutomationContactId(session.wpsIdentity):undefined})));return true;
    }
    if (suffix === '/mindmaps/parse') {
      method(request,'POST');
      guardedJSON(response,200,envelope(await parseMindmapRequest(request,url,RequestError)));return true;
    }
    if (suffix === '/operations' || suffix === '/actions') {
      method(request, 'POST');
      const input = mutationInput(await bodyJSON(request), suffix === '/actions');
      const result = await mutate(session, input, {compact,request,automation:true});
      json(response, 200, result); return true;
    }
    if (['/render/layout', '/render/screenshot', '/render/screenshot.png'].includes(suffix)) {
      method(request, 'POST');
      const body = await bodyJSON(request);
      knownKeys(body, ['target', 'viewport', 'fullPage', 'format', 'expectedRevision']);
      if (body.expectedRevision !== undefined && (!Number.isSafeInteger(body.expectedRevision) || body.expectedRevision < 0)) fail(400, 'INVALID_REVISION', 'expectedRevision 必须是当前项目修订号');
      if (body.expectedRevision !== undefined && body.expectedRevision !== project.revision) fail(409, 'STALE_REVISION', '项目版本已更新，请读取最新快照');
      if (!body.target || typeof body.target !== 'object' || Array.isArray(body.target) || !['home', 'page', 'document'].includes(body.target.kind)) fail(400, 'INVALID_TARGET', '请选择首页、页面或图表渲染目标');
      knownKeys(body.target, ['kind', 'id']);
      if (body.target.kind === 'page') found(project.pages, body.target.id, '页面');
      if (body.target.kind === 'document') found(project.documents, body.target.id, '图表');
      const abort = new AbortController();
      const onClose = () => { if (!response.writableEnded) abort.abort(); };
      response.once('close', onClose);
      try {
        const renderer = await getRenderer();
        bearerSession(request, projectId);
        const captured = await renderer.capture({ project: structuredClone(view), target: body.target, viewport: body.viewport, fullPage: body.fullPage, format: body.format, sessionToken: session.token, signal: abort.signal });
        if (response.destroyed) return true;
        bearerSession(request, projectId);
        if (suffix.endsWith('.png')) plain(response, captured.png, 'image/png', { 'X-WenShu-Project-Id': projectId, 'X-WenShu-Revision': String(project.revision) });
        else json(response, 200, envelope({ layout: captured.layout, warnings: captured.warnings ?? [], ...(suffix.endsWith('/screenshot') ? { image: { mimeType: 'image/png', encoding: 'base64', data: captured.png.toString('base64') } } : {}) }));
      } finally { response.off('close', onClose); }
      return true;
    }
    method(request, 'GET');
    const markdownTarget = /^\/(pages|resources|documents)\/([^/]+)\/markdown$/.exec(suffix);
    if (suffix === '/markdown' || markdownTarget) {
      const [,collection,id] = markdownTarget ?? [];
      const item = collection && found(project[collection] || [],id,'导出对象');
      if(collection==='pages'&&item.vault)fail(409,'PAGE_ARCHIVED','请先取消文档归档再阅读');
      const markdown = !item ? projectToMarkdown(project) :
        collection==='pages' ? pageToMarkdown(item,project) : resourceToMarkdown(item,project);
      plain(response,markdown,'text/markdown; charset=utf-8',{
        'X-WenShu-Project-Id':projectId,'X-WenShu-Revision':String(project.revision)
      });
      return true;
    }
    let result;
    if (!suffix || suffix === '/') result = { editingGuide:editingGuide(project), project:projected() };
    else if(suffix==='/version-status')result={release:await releaseStatus.read()};
    else if(suffix==='/archives'||suffix==='/tags'){
      const args={};
      for(const [key,value] of url.searchParams){
        if(!['query','offset','limit'].includes(key)||Object.hasOwn(args,key)||(key!=='query'&&!/^\d{1,16}$/.test(value)))
          fail(400,'INVALID_INPUT',suffix==='/tags'?'标签查询参数无效':'归档查询参数无效');
        args[key]=key==='query'?value:Number(value);
      }
      try{result=suffix==='/tags'?listPageTags(project,args):listArchives(project,args);}
      catch(error){fail(400,'INVALID_INPUT',error.message);}
    }
    else if (suffix === '/home') result = { home:projectScope({home:project.home}).home };
    else if (suffix === '/pages') {
      const archived = url.searchParams.get('archived') ?? 'false';
      if (!['true', 'false', 'all'].includes(archived)) fail(400, 'INVALID_INPUT', 'archived 应为 true、false 或 all');
      const parent = url.searchParams.get('parentId');
      const pages = project.pages.filter(page => (archived === 'all' || page.archived === (archived === 'true')) && (parent === null || page.parentId === (parent === 'null' ? null : parent)));
      result = {pages:projectScope({pages}).pages};
    } else if (suffix === '/documents') result = { documents: project.documents };
    else if (suffix === '/resources') result = { resources: project.resources || [] };
    else if (/^\/resources\/[^/]+$/.test(suffix)) result = { resource: found(project.resources || [], suffix.slice('/resources/'.length), '资料') };
    else if (suffix === '/search') {
      const query = url.searchParams.get('q') ?? '', tag = url.searchParams.get('tag') ?? '';
      if (query.length > 1000 || tag.length > 1000) fail(400, 'INVALID_INPUT', '搜索文本不能超过 1000 个字符');
      const untagged=url.searchParams.get('untagged')??'false';
      if(!['false','true'].includes(untagged))fail(400,'INVALID_INPUT','untagged 应为 true 或 false');
      const results = searchPages(project,query,{tag:untagged==='true'?'':tag,untagged:untagged==='true'});
      const pages = projectScope({pages:results.map(item=>item.page)}).pages;
      result = {query,tag,...(untagged==='true'&&{tag:'',untagged:true}),results:results.map((item,index)=>({...item,page:pages[index]}))};
    } else if (suffix === '/export.json') result = { format: 'linkweave-project', version: 2, project:projected() };
    else if (suffix === '/layout') result = { release:await releaseStatus.read(), editingGuide:editingGuide(project), home: projectScope({home:project.home}).home, pages: project.pages.map(page => ({ id: page.id, title: page.title, kind: page.kind, resourceId: page.resourceId, docId: page.docId, parentId: page.parentId, order: page.order, archived: page.archived, ...(page.vault&&{vault:page.vault}), blocks: page.blocks.map(({ id, type, span, height, docId, pageId, resourceId, level }) => ({ id, type, span, height, docId, pageId, resourceId, level })) })), documents: project.documents.map(document => ({ id: document.id, name: document.name, mode: document.mode, graph: document.graph })) };
    else {
      const pageMatch = /^\/pages\/([^/]+)(?:\/(blocks|backlinks)(?:\/([^/]+))?)?$/.exec(suffix);
      const docMatch = /^\/documents\/([^/]+)(?:\/(analyze|mermaid))?$/.exec(suffix);
      if (pageMatch) {
        const [, pageId, part, blockId] = pageMatch;
        const page = found(project.pages,pageId,'页面');
        if(page.vault)fail(409,'PAGE_ARCHIVED','请先取消文档归档再阅读');
        if (blockId && part !== 'blocks') fail(404, 'NOT_FOUND', '找不到此接口');
        if (part === 'blocks') {
          const blocks = blockId ? [found(page.blocks,blockId,'内容块')] : page.blocks;
          const [selected] = projectScope({pages:[{...page,blocks}]}).pages;
          result = blockId ? {pageId,block:selected.blocks[0]} : {pageId,blocks:selected.blocks};
          if(page.paragraphAuthors){
            const ids=new Set(blocks.map(block=>block.id));
            const authors=Object.entries(page.paragraphAuthors).filter(([key])=>{
              const [scope,id]=key.split(':',2);
              return scope==='block'&&ids.has(id);
            });
            if(authors.length)result.paragraphAuthors=Object.fromEntries(authors);
          }
        }
        else if (part === 'backlinks') result = { pageId, backlinks: backlinks(project, pageId) };
        else result = { page:projectScope({pages:[page]}).pages[0], breadcrumbs: getBreadcrumbs(project, pageId).map(({ id, title }) => ({ id, title })) };
      } else if (docMatch) {
        const [, documentId, part] = docMatch, document = found(project.documents, documentId, '图表');
        if (part === 'mermaid') { plain(response, document.mode === 'text' ? document.source : serializeMermaid(document.graph)); return true; }
        result = part === 'analyze' ? { documentId, analysis: analyzeGraph(document.graph) } : { document };
      } else fail(404, 'NOT_FOUND', '找不到此接口');
    }
    guardedJSON(response, 200, envelope(result)); return true;
  };
}
