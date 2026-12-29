import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {projectRecordPath} from '../server/project-paths.js';
import { once } from 'node:events';
import http from 'node:http';
import WebSocket from 'ws';
import { createApp } from '../server/app.js';
import { createPage, createBlock } from '../public/core/wiki.js';
import { createNode } from '../public/core/graph.js';
import { createResource } from '../public/core/resources.js';

const password = 'automation-editor-password';
const readerPassword = 'automation-reader-password';
async function harness(t, options = {}, initialPages) {
  const root = await mkdtemp(path.join(tmpdir(), 'wenshu-api-'));
  const publicDir = path.join(root, 'public'), dataDir = path.join(root, 'data');
  await mkdir(publicDir); await writeFile(path.join(publicDir, 'index.html'), '<!doctype html><title>Test</title>');
  const app = await createApp({ dataDir, publicDir, ...options });
  t.after(async () => { await app.close(); await rm(root, { recursive: true, force: true }); });
  const url = `http://127.0.0.1:${app.port}`;
  const request = async (route, { body, token, method = body === undefined ? 'GET' : 'POST', headers = {} } = {}) => {
    const response = await fetch(`${url}${route}`, { method, headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, headers: response.headers, data: response.headers.get('content-type')?.includes('json') ? await response.json() : await response.text() };
  };
  const page = createPage('API 入门', { id: 'p_api', tags: ['指南'], blocks: [createBlock('markdown', { id: 'b_intro', content: '自动化编辑说明' })] });
  const created = await request('/api/projects', { body: { name: '接口测试', password, readerPassword, nickname: '真实编辑者', pages: initialPages ?? [page] } });
  assert.equal(created.status, 201);
  const session = created.data, projectId = session.project.id;
  const base = `/api/v1/projects/${projectId}`;
  const api = (route = '', options = {}) => request(`${base}${route}`, { token: session.token, ...options });
  const mutate = body => api('/operations', { body });
  const action = body => api('/actions', { body });
  const connect = async (who = session, projectEncoding) => {
    const ws = new WebSocket(`${url.replace('http:', 'ws:')}/ws`, { origin: url });
    const messages = [], waiters = [];
    ws.on('message', raw => { const msg = JSON.parse(raw); const i = waiters.findIndex(w => w.test(msg)); if (i < 0) messages.push(msg); else waiters.splice(i, 1)[0].resolve(msg); });
    ws.on('error', () => {});
    const next = (type, predicate = () => true) => { const matches = msg => msg.type === type && predicate(msg); const i = messages.findIndex(matches); if (i >= 0) return Promise.resolve(messages.splice(i, 1)[0]); return new Promise((resolve, reject) => { const timer = setTimeout(() => reject(new Error(`No ${type}`)), 3000); waiters.push({ test: matches, resolve: msg => { clearTimeout(timer); resolve(msg); } }); }); };
    await once(ws, 'open'); ws.send(JSON.stringify({ type:'hello',projectId,token:who.token,clientId:who.clientId,projectEncoding }));
    const snapshot = await next('snapshot');
    return { ws, next, messages, snapshot };
  };
  return { app, root, dataDir, url, request, api, mutate, action, session, projectId, base, connect };
}

const rename = name => [{ kind: 'project:rename', name }];

test('tag API searches and counts active pages and enforces project limits for native operations',async t=>{
  const {saveRulesFromWorkspace}=await import('./helpers/ai-rules-fixture.js');
  const {app,session,api,mutate}=await harness(t,{},[
    createPage('说明',{tags:['GPU','ＧＰＵ']}),createPage('说明二',{tags:['gpu','模型']}),createPage('空白'),
    createPage('已归档',{tags:['其他'],archived:true})]);
  const first=await api('/tags?limit=1');
  assert.deepEqual(first.data.items,[{name:'GPU',count:2}]);
  assert.equal(first.data.nextOffset,1);
  assert.equal(first.data.untagged,1);
  assert.deepEqual((await api('/tags?offset=1')).data.items,[{name:'模型',count:1}]);
  assert.equal((await api('/tags?query=ＧＰＵ')).data.total,1);
  assert.equal((await api('/tags?limit=101')).status,400);
  assert.equal((await api('/search?untagged=true')).data.results[0].page.title,'空白');
  await saveRulesFromWorkspace(app,session,{version:1,writeLimits:{maxTags:1}});
  for(const dryRun of [true,false]){
    const rejected=await mutate({requestId:'too_many',expectedRevision:1,dryRun,ops:[
      {kind:'page:add',page:createPage('不符合规则',{tags:['GPU','模型']})}]});
    assert.equal(rejected.data.code,'AI_RULE_VIOLATION');
  }
  assert.equal((await api()).data.project.revision,1);
});

test('compact WebSocket peers get a revision delta and legacy peers still get a complete snapshot', async t => {
 const h=await harness(t);
 const other=await h.request('/api/projects/'+h.projectId+'/join',{body:{password:readerPassword,role:'reader',nickname:'Reader'}});
 const legacy=await h.connect(other.data), compact=await h.connect(h.session,'compact');
 assert.equal(compact.snapshot.projectEncoding,'compact');
 assert.equal(legacy.snapshot.projectEncoding,undefined);
 const response=await h.action({requestId:'compact_delta',expectedRevision:0,action:'page.create',args:{id:'new_page',title:'新页面'}});
 assert.equal(response.status,200);
 const [update,old]=await Promise.all([compact.next('update'),legacy.next('update')]);
 assert.equal(update.project,undefined);
 assert.equal(update.changes.baseRevision,0);
 assert.equal(update.changes.revision,1);
 assert.deepEqual(update.changes.pages.items.map(page=>page.id),['new_page']);
 assert.equal(old.project.pages.at(-1).id,'new_page');
 assert.ok(Buffer.byteLength(JSON.stringify(update)) < Buffer.byteLength(JSON.stringify(old)));
});

test('delayed button commits before waiting and continues after its browser connection closes', { timeout:12000 }, async t => {
  const h = await harness(t);
  const resource = createResource('smartTable', { name:'延迟验收', id:'delay_table', smartTable:{
    version:1, activeTableId:'records', tables:[{
      id:'records', title:'验收记录', fields:[
        { id:'title', title:'文本', type:'text' },
        { id:'button', title:'执行', type:'button', buttonSettings:{ label:'执行', color:'blue', successMessage:'', action:{
          type:'sequence', steps:[
            { type:'updateRecord', fieldId:'title', value:'前置写入' },
            { type:'delay', seconds:2 },
            { type:'updateRecord', fieldId:'title', value:'后置写入' },
          ],
        } } },
      ], records:[{ id:'first', values:{ title:'初始记录' } }],
      views:[{ id:'grid', title:'表格', type:'grid' }],
    }],
  } });
  const saved = await h.mutate({ requestId:'delay_fixture', expectedRevision:0, ops:[{ kind:'resource:add', resource }] });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  const peer = await h.connect();
  t.after(() => peer.ws.terminate());
  const route = `/api/projects/${h.projectId}/smart-button-delays`;
  const requests = (suffix = '', options = {}) => h.request(route + suffix, { token:h.session.token, ...options });
  const body = { requestId:'delay_click', expectedRevision:1, sourceId:'resource:delay_table', tableId:'records', fieldId:'button', recordId:'first' };
  const reader = await h.request(`${h.base}/join`, { body:{ password:readerPassword, nickname:'合成读者', role:'reader' } });
  assert.equal(reader.status, 200);
  assert.equal((await requests('', { body, token:reader.data.token })).status, 403);
  const started = await requests('', { body });
  assert.equal(started.status, 202, JSON.stringify(started.data));
  assert.equal(started.data.status, 'waiting');
  const update = await peer.next('update');
  assert.equal(update.project.resources[0].smartTable.tables[0].records[0].values.title, '前置写入');
  peer.ws.close();
  await once(peer.ws, 'close');
  const duplicate = await requests('', { body });
  assert.equal(duplicate.data.status, 'waiting');
  assert.equal((await requests('', { body:{ ...body, recordId:'other' } })).status, 409);
  assert.equal((await requests('/delay_click', { token:undefined })).status, 401);
  const renamed = await h.mutate({ requestId:'during_delay', expectedRevision:2, ops:rename('等待期间修改') });
  assert.equal(renamed.status, 200, JSON.stringify(renamed.data));

  let result;
  for (let attempt = 0; attempt < 80; attempt++) {
    result = await requests('/delay_click');
    if (result.data.status !== 'waiting') break;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.equal(result.data.status, 'completed', JSON.stringify(result.data));
  const project = (await h.api('/export.json')).data.project;
  assert.equal(project.revision, 4);
  assert.equal(project.name, '等待期间修改');
  const [record] = project.resources[0].smartTable.tables[0].records;
  assert.equal(record.values.title, '后置写入');
  assert.equal(record.updatedBy, '真实编辑者');
});

test('former model endpoints are absent from the local and project APIs', async t => {
  const h = await harness(t);
  const token = h.session.token;
  const body = { outputType: 'text', jobs: [{ recordId: 'r_test', prompt: '测试内容' }] };
  for (const base of ['/api', `/api/projects/${h.projectId}`]) {
    const routes = [
      [`${base}/smart-ai`, { token, body }],
      [`${base}/smart-ai/model-accounts`, { token }],
      [`${base}/smart-ai/model-accounts`, { token, body: {} }],
    ];
    for (const [route, options] of routes) {
      const result = await h.request(route, options);
      assert.equal(result.status, 404, route);
      assert.equal(result.data.code, 'NOT_FOUND', route);
    }
  }
  const { data: openapi } = await h.request('/api/v1/openapi.json');
  assert.equal(Object.keys(openapi.paths).some(route => route.includes('/smart-ai')), false);
  assert.doesNotMatch(JSON.stringify(openapi), /"workflowSettings"|"coze"|"dify"/u);
  assert.equal((await readdir(h.dataDir)).includes('.smart-ai-model-accounts'), false);
});

test('v1 exposes public catalog, all native kinds, valid OpenAPI and authenticated read/export resources', async t => {
  const h = await harness(t);
  const catalog = await h.request('/api/v1/catalog');
  assert.equal(catalog.status, 200); assert.ok(catalog.data.actions.some(a => a.name === 'page.create'));
  assert.equal(catalog.data.operations.length, 35);
  assert.ok(catalog.data.operations.some(item=>item.kind==='model:annotate'));
  for (const kind of ['resource:add','resource:update','resource:board-edit','resource:remove','page:store','page:unstore','page:purge','trash:empty','history:apply']) assert.ok(catalog.data.operations.some(operation=>operation.kind===kind));
  const schema = await h.request('/api/v1/schema.json'); assert.equal(schema.status, 200); assert.equal(schema.data.$defs.Operation.oneOf.length, catalog.data.operations.length);
  const openapi = await h.request('/api/v1/openapi.json'); assert.equal(openapi.status, 200); assert.equal(openapi.data.openapi, '3.1.0'); assert.ok(openapi.data.paths['/api/v1/projects/{projectId}/actions']);
  assert.equal((await h.api('', { token: undefined })).status, 401);
  for (const route of ['', '/home', '/pages', '/pages/p_api', '/pages/p_api/blocks', '/pages/p_api/blocks/b_intro', '/documents', '/search?q=自动化', '/pages/p_api/backlinks', '/export.json']) {
    const r = await h.api(route); assert.equal(r.status, 200, route); assert.equal(r.data.projectId, h.projectId); assert.equal(r.data.revision, 0);
  }
  assert.match((await h.api('/pages/p_api/markdown')).data, /API 入门/);
  const id = h.session.project.documents[0].id;
  assert.equal((await h.api(`/documents/${id}/analyze`)).status, 200);
  assert.match((await h.api(`/documents/${id}/mermaid`)).data, /flowchart/);
  assert.equal((await h.api('/pages/missing')).status, 404);
  assert.equal((await h.api('/pages', { method: 'DELETE' })).status, 405);
});

test('HTTP mutation saves once, broadcasts to WS, uses session author and detects changed retry payload', async t => {
  const h = await harness(t), peer = await h.connect();
  const payload = { requestId: 'change_1', expectedRevision: 0, ops: [{ kind: 'block:update', pageId: 'p_api', id: 'b_intro', patch: { content: '新的正文' } }] };
  const result = await h.mutate(payload);
  assert.equal(result.status, 200, JSON.stringify(result.data)); assert.equal(result.data.applied, true); assert.equal(result.data.deduplicated, false); assert.equal(result.data.dryRun, false); assert.equal(result.data.revision, 1);
  assert.equal(result.data.project.pages[0].updatedBy, '真实编辑者');
  assert.deepEqual(result.data.project.pages[0].paragraphAuthors['block:b_intro:content'],['真实编辑者']);
  const update = await peer.next('update', m => m.opId === 'change_1'); assert.equal(update.project.revision, 1); assert.equal(update.clientId, h.session.clientId);
  assert.ok(update.recentOpIds.includes('change_1'));
  const retry = await h.mutate(payload); assert.equal(retry.status, 200); assert.equal(retry.data.deduplicated, true); assert.equal(retry.data.applied, false); assert.equal(retry.data.revision, 1);
  const changed = await h.mutate({ ...payload, ops: rename('不同请求') }); assert.equal(changed.status, 409); assert.equal(changed.data.code, 'IDEMPOTENCY_CONFLICT');
  const stored = JSON.parse(await readFile(projectRecordPath(h.dataDir,h.session.project.id), 'utf8')); assert.equal(stored.project.revision, 1); assert.equal(stored.project.pages[0].blocks[0].content, '新的正文');
});

test('page and block reads expose only the selected authors and never let an action override them', async t => {
  const h=await harness(t,{},[createPage('段落',{id:'article',blocks:[
    createBlock('markdown',{id:'a',content:'初稿'}),createBlock('callout',{id:'ab',content:'提示'}),
  ]})]);
  const second=await h.api('/join',{body:{nickname:'校对者',password}});
  const reader=await h.api('/join',{body:{nickname:'读者',role:'reader',password:readerPassword}});
  const save=await h.mutate({requestId:'write_paragraphs',expectedRevision:0,ops:[
    {kind:'page:update',pageId:'article',patch:{title:'已修订'}},
    {kind:'block:update',pageId:'article',id:'a',patch:{content:'一\n\n二'}},
    {kind:'block:update',pageId:'article',id:'ab',patch:{content:'提示内容'}},
  ]});
  assert.equal(save.status,200,JSON.stringify(save.data).slice(0,200));
  const args={pageId:'article',blockId:'a',patch:{content:'一\n\n二（修改）'}};
  const edit=await h.api('/actions',{token:second.data.token,body:{
    requestId:'change_one',expectedRevision:1,action:'block.update',args,
  }});
  assert.equal(edit.status,200,JSON.stringify(edit.data).slice(0,200));
  const forged=await h.mutate({requestId:'overwrite_author',expectedRevision:2,ops:[
    {kind:'page:update',pageId:'article',patch:{paragraphAuthors:{'block:a:content':['伪造者']}}},
  ]});
  assert.equal(forged.status,400);
  const read=async suffix=>(await h.api('/pages/article'+suffix,{token:reader.data.token})).data;
  const page=await read(''),all=await read('/blocks'),one=await read('/blocks/a');
  assert.equal(page.revision,2);
  assert.deepEqual(page.page.paragraphAuthors.title,['真实编辑者']);
  assert.deepEqual(one.paragraphAuthors,{'block:a:content':['真实编辑者','校对者']});
  assert.deepEqual(all.paragraphAuthors,{...one.paragraphAuthors,'block:ab:content':['真实编辑者']});
  assert.equal(one.block.content,args.patch.content);
  assert.equal(one.block.paragraphAuthors,undefined);
});

test('HTTP strict revisions and atomic validation share the WS queue and preserve legacy stale granular operations', async t => {
  const h = await harness(t), peer = await h.connect();
  const [a, b] = await Promise.all([h.mutate({ requestId: 'race_a', expectedRevision: 0, ops: rename('A') }), h.mutate({ requestId: 'race_b', expectedRevision: 0, ops: rename('B') })]);
  assert.deepEqual([a.status, b.status].sort(), [200, 409]);
  assert.equal((await h.mutate({ requestId: 'no_revision', ops: rename('X') })).status, 400);
  const invalid = await h.mutate({ requestId: 'invalid_atomic', expectedRevision: 1, ops: [...rename('不能保存'), { kind: 'invalid' }] }); assert.equal(invalid.status, 400);
  assert.equal((await h.api()).data.revision, 1);
  peer.ws.send(JSON.stringify({ type: 'op', opId: 'legacy_stale', baseRevision: 0, ops: rename('旧版客户端') }));
  assert.equal((await peer.next('update', m => m.opId === 'legacy_stale')).project.revision, 2);
  const stale = await h.mutate({ requestId: 'stale', expectedRevision: 1, ops: rename('HTTP') }); assert.equal(stale.status, 409); assert.equal(stale.data.code, 'STALE_REVISION');
});

test('actions keep generated IDs on replay; dry runs reserve no IDs and valid no-ops keep revision', async t => {
  const h = await harness(t), peer = await h.connect();
  const input = { requestId: 'action_1', expectedRevision: 0, action: 'page.create', args: { title: '自动生成' } };
  const dry = await h.action({ ...input, dryRun: true }); assert.equal(dry.status, 200, JSON.stringify(dry.data)); assert.equal(dry.data.applied, false); assert.equal(dry.data.revision, 0); assert.equal(dry.data.dryRun, true); assert.equal(dry.data.project.pages.length, 2);
  assert.equal((await h.api()).data.project.pages.length, 1); assert.equal(peer.messages.some(m => m.type === 'update'), false);
  const applied = await h.action(input); assert.equal(applied.status, 200); assert.equal(applied.data.revision, 1);
  await peer.next('update', m => m.opId === 'action_1');
  await h.mutate({ requestId: 'later', expectedRevision: 1, ops: [...rename('后续修改'), { kind: 'node:add', docId: h.session.project.documents[0].id, node: createNode('未分组节点', 0, 0, { id: 'n_single' }) }] });
  await peer.next('update', m => m.opId === 'later');
  const recordPath = projectRecordPath(h.dataDir,h.session.project.id);
  const beforeNoOp = await readFile(recordPath, 'utf8');
  const repeated = await h.action(input); assert.equal(repeated.status, 200); assert.equal(repeated.data.revision, 2); assert.deepEqual(repeated.data.result, applied.data.result); assert.equal(repeated.data.project.pages.length, 2);
  const noOp = await h.action({ requestId: 'no_op', expectedRevision: 2, action: 'nodes.ungroup', args: { documentId: h.session.project.documents[0].id, nodeIds: ['n_single'] } }); assert.equal(noOp.status, 200, JSON.stringify(noOp.data)); assert.equal(noOp.data.applied, false); assert.equal(noOp.data.revision, 2);
  const noOpPayload = { requestId: 'no_op', expectedRevision: 2, action: 'nodes.ungroup', args: { documentId: h.session.project.documents[0].id, nodeIds: ['n_single'] } };
  const noOpReplay = await h.action(noOpPayload); assert.equal(noOpReplay.status, 200); assert.equal(noOpReplay.data.deduplicated, true); assert.deepEqual(noOpReplay.data.result, noOp.data.result);
  const staleNoOp = await h.action({ ...noOpPayload, requestId: 'stale_no_op', expectedRevision: 1 }); assert.equal(staleNoOp.status, 409); assert.equal(staleNoOp.data.code, 'STALE_REVISION');
  const staleDryRun = await h.action({ ...noOpPayload, requestId: 'stale_dry_run', expectedRevision: 1, dryRun: true }); assert.equal(staleDryRun.status, 409); assert.equal(staleDryRun.data.code, 'STALE_REVISION');
  assert.equal(await readFile(recordPath, 'utf8'), beforeNoOp);
  assert.equal(JSON.parse(beforeNoOp).appliedOperations.some(item => item.opId === 'no_op'), false);
  const flushed = once(peer.ws, 'pong'); peer.ws.ping(); await flushed;
  assert.equal(peer.messages.some(m => m.type === 'update'), false);
  assert.equal((await h.mutate({ requestId: 'empty', expectedRevision: 2, ops: [] })).status, 400);
});

test('v1 aliases support auth and read media while readers and foreign sessions cannot mutate', async t => {
  const h = await harness(t);
  const joined = await h.request(`${h.base}/join`, { body: { password: readerPassword, nickname: '读者', role: 'reader' } }); assert.equal(joined.status, 200);
  assert.equal((await h.api('/home', { token: joined.data.token })).status, 200);
  assert.equal((await h.mutate({ requestId: 'denied', expectedRevision: 0, ops: rename('拒绝') })).status, 200);
  const denied = await h.api('/operations', { token: joined.data.token, body: { requestId: 'reader_denied', expectedRevision: 1, ops: rename('拒绝') } }); assert.equal(denied.status, 403);
  assert.equal((await h.api('/assets')).status, 200);
  const another = await h.request('/api/v1/projects', { body: { name: '另一个项目', password, nickname: '别的会话' } }); assert.equal(another.status, 201);
  assert.equal((await h.api('/pages', { token: another.data.token })).status, 403);
  assert.equal((await h.api('/actions', { body: { requestId: 'forged', expectedRevision: 1, action: 'page.update', args: { pageId: 'p_api', patch: { updatedBy: '伪造作者' } } } })).status, 400);
});

test('render routes authorize reads, preserve captured revision and expose JSON, layout and PNG contracts', async t => {
  const { normalizeRenderRequest } = await import('../server/page-renderer.js');
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  const captures = [];
  let begin, release, hold = false, closed = false;
  const started = new Promise(resolve => { begin = resolve; });
  const held = new Promise(resolve => { release = resolve; });
  const renderer = {
    async status() { return { available: true, ready: true }; },
    async capture(input) {
      const normalized = normalizeRenderRequest(input);
      captures.push(input);
      if (hold) { begin(); await held; }
      return { layout: { target: normalized.target, revision: normalized.project.revision }, warnings: [], png };
    },
    async close() { closed = true; release(); }
  };
  const h = await harness(t, { renderer });
  assert.equal((await h.request('/api/v1/render/status')).data.available, true);
  const reader = await h.request(`${h.base}/join`, { body: { password: readerPassword, nickname: '截图读者', role: 'reader' } });
  const body = { target: { kind: 'page', id: 'p_api' }, viewport: { width: 900, height: 600 }, expectedRevision: 0 };
  const screenshot = await h.api('/render/screenshot', { body, token: reader.data.token });
  assert.equal(screenshot.status, 200, JSON.stringify(screenshot.data));
  assert.equal(screenshot.data.projectId, h.projectId); assert.equal(screenshot.data.revision, 0);
  assert.deepEqual(screenshot.data.image, { mimeType: 'image/png', encoding: 'base64', data: png.toString('base64') });
  assert.equal(captures[0].sessionToken, reader.data.token); assert.ok(captures[0].signal instanceof AbortSignal);
  captures[0].project.name = '仅截图副本';
  assert.equal((await h.api()).data.project.name, '接口测试');
  const layout = await h.api('/render/layout', { body }); assert.equal(layout.status, 200); assert.equal(layout.data.image, undefined);
  const binary = await fetch(`${h.url}${h.base}/render/screenshot.png`, { method: 'POST', headers: { Authorization: `Bearer ${h.session.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal(binary.status, 200); assert.equal(binary.headers.get('content-type'), 'image/png'); assert.equal(binary.headers.get('x-wenshu-revision'), '0'); assert.equal(binary.headers.get('x-wenshu-project-id'), h.projectId); assert.deepEqual(Buffer.from(await binary.arrayBuffer()), png);
  assert.equal((await h.api('/render/layout', { body, token: undefined })).status, 401);
  for (const invalid of [{}, { target: { kind: 'home', id: 'p_api' } }, { ...body, format: 'jpeg' }, { ...body, fullPage: null }, { ...body, format: null }, { ...body, target: null }, { ...body, viewport: null }, { ...body, viewport: { width: null } }, { ...body, viewport: { width: 900, height: 600, deviceScaleFactor: 1.5 } }, { ...body, url: 'https://example.com' }]) {
    assert.equal((await h.api('/render/layout', { body: invalid })).status, 400, JSON.stringify(invalid));
  }
  assert.equal((await h.api('/render/layout', { body: { target: { kind: 'page', id: 'missing' } } })).status, 404);
  assert.equal((await h.api('/render/layout', { body: { ...body, expectedRevision: 1 } })).status, 409);
  hold = true;
  const pending = h.api('/render/screenshot', { body });
  await started;
  assert.equal((await h.mutate({ requestId: 'while_rendering', expectedRevision: 0, ops: rename('截图期间修改') })).status, 200);
  release();
  const captured = await pending;
  assert.equal(captured.data.revision, 0); assert.equal(captured.data.layout.revision, 0); assert.equal((await h.api()).data.revision, 1);
  await h.app.close(); assert.equal(closed, true);
});

test('renderer unavailable errors retain status and code; shutdown releases active captures before draining requests', async t => {
  const unavailable = await harness(t, { renderer: { async status() { return { available: false }; }, async capture() { throw Object.assign(new Error('浏览器未安装'), { status: 503, code: 'RENDER_BROWSER_UNAVAILABLE' }); }, async close() {} } });
  const error = await unavailable.api('/render/screenshot', { body: { target: { kind: 'home' } } });
  assert.equal(error.status, 503); assert.equal(error.data.code, 'RENDER_BROWSER_UNAVAILABLE'); assert.equal((await unavailable.api()).data.revision, 0);
  let begin, abort, closed = false;
  const started = new Promise(resolve => { begin = resolve; });
  const blocked = new Promise((resolve, reject) => { abort = () => reject(Object.assign(new Error('渲染已取消'), { status: 499, code: 'RENDER_CANCELLED' })); });
  const h = await harness(t, { renderer: { async capture() { begin(); return blocked; }, async close() { closed = true; abort(); } } });
  const pending = h.api('/render/layout', { body: { target: { kind: 'home' } } });
  await started;
  await h.app.close();
  const response = await pending;
  assert.equal(closed, true); assert.equal(response.status, 499);
});


test('shutdown rejects delayed render bodies before initializing a renderer', async t => {
  let captures = 0;
  const h = await harness(t, { renderer: {
    async capture() { captures++; return { layout: {}, warnings: [], png: Buffer.alloc(0) }; },
    async close() {}
  } });
  const body = JSON.stringify({ target: { kind: 'home' } });
  const received = once(h.app.server, 'request');
  let finish;
  const pending = new Promise((resolve, reject) => {
    const request = http.request(`${h.url}${h.base}/render/layout`, {
      method: 'POST', headers: { Authorization: `Bearer ${h.session.token}`, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }
    }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => resolve({ status: response.statusCode, data: JSON.parse(Buffer.concat(chunks).toString()) }));
    });
    request.on('error', reject);
    request.write(body.slice(0, 1));
    finish = () => request.end(body.slice(1));
  });
  await received;
  await new Promise(resolve => setImmediate(resolve));
  const closing = h.app.close();
  finish();
  const response = await pending;
  await closing;
  assert.equal(response.status, 503);
  assert.equal(response.data.code, 'SERVER_CLOSING');
  assert.equal(captures, 0);
});


test('v1 accepts documented binary media and encoded file names with signature checks; fonts have font MIME', async t => {
  const h = await harness(t);
  const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a+XsAAAAASUVORK5CYII=', 'base64');
  const upload = async (fileName, query = '', body = bytes) => {
    const response = await fetch(`${h.url}${h.base}/assets${query}`, { method: 'POST', headers: { Authorization: `Bearer ${h.session.token}`, 'Content-Type': 'application/octet-stream', 'X-File-Name': fileName }, body });
    return { status: response.status, data: await response.json() };
  };
  const uploaded = await upload(encodeURIComponent('图像.png'));
  assert.equal(uploaded.status, 201, JSON.stringify(uploaded.data)); assert.equal(uploaded.data.asset.name, '图像.png'); assert.equal(uploaded.data.asset.mime, 'image/png');
  const downloaded = await fetch(`${h.url}${h.base}/assets/${uploaded.data.asset.id}`, { headers: { Authorization: `Bearer ${h.session.token}` } });
  assert.equal(downloaded.status, 200); assert.equal(downloaded.headers.get('content-type'), 'image/png'); assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), bytes);
  assert.equal((await upload('ignored.exe', '?name=explicit.png')).data.asset.name, 'explicit.png');
  assert.equal((await upload('unknown.exe')).status, 415);
  assert.equal((await upload('wrong.jpg')).status, 415);
  assert.equal((await upload('%ZZ.png')).status, 400);
  const fontPath = path.join(h.root, 'public', 'assets', 'fonts'); await mkdir(fontPath, { recursive: true }); await writeFile(path.join(fontPath, 'test.ttf'), Buffer.from([0, 1, 0, 0]));
  const font = await fetch(`${h.url}/assets/fonts/test.ttf`); assert.equal(font.status, 200); assert.equal(font.headers.get('content-type'), 'font/ttf');
});


test('recycle-bin HTTP actions enforce editor/revision guards and preserve shared originals and media',async t=>{
  const h=await harness(t),resource=createResource('spreadsheet',{id:'shared_sheet',name:'共享原件'});
  const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a+XsAAAAASUVORK5CYII=','base64');
  const uploaded=await fetch(`${h.url}${h.base}/assets`,{method:'POST',headers:{Authorization:`Bearer ${h.session.token}`,'Content-Type':'application/octet-stream','X-File-Name':'shared.png'},body:bytes});
  assert.equal(uploaded.status,201);const {asset}=await uploaded.json();
  const documentId=h.session.project.documents[0].id;
  const sharedBlocks=prefix=>[
    createBlock('diagram',{id:prefix+'_diagram',docId:documentId}),
    createBlock('spreadsheet',{id:prefix+'_sheet',resourceId:resource.id,workbook:resource.workbook}),
    createBlock('image',{id:prefix+'_image',assetId:asset.id,url:asset.url})
  ];
  const setup=await h.mutate({requestId:'trash_setup',expectedRevision:0,ops:[
    {kind:'resource:add',resource},
    ...sharedBlocks('live').map(block=>({kind:'block:add',pageId:'p_api',block})),
    {kind:'block:add',pageId:'p_api',block:createBlock('pageLink',{id:'live_trash_link',pageId:'trash_parent'})},
    {kind:'page:add',page:createPage('归档父页',{id:'trash_parent',blocks:sharedBlocks('archived')})},
    {kind:'page:add',page:createPage('归档子页',{id:'trash_child',parentId:'trash_parent'})},
    {kind:'page:archive',pageId:'trash_parent',archived:true},
    {kind:'page:add',page:createPage('另一归档页',{id:'trash_other',archived:true})}
  ]});
  assert.equal(setup.status,200,JSON.stringify(setup.data));assert.equal(setup.data.revision,1);
  const before=(await h.api()).data.project;
  const reader=await h.request(`${h.base}/join`,{body:{password:readerPassword,nickname:'回收站读者',role:'reader'}});assert.equal(reader.status,200);
  const input={requestId:'purge_parent',expectedRevision:1,action:'page.purge',args:{pageId:'trash_parent'}};
  assert.equal((await h.api('/actions',{token:undefined,body:input})).status,401);
  assert.equal((await h.api('/actions',{token:reader.data.token,body:input})).status,403);
  assert.equal((await h.api('/operations',{token:reader.data.token,body:{requestId:'reader_empty',expectedRevision:1,ops:[{kind:'trash:empty',expectedRevision:1}]}})).status,403);
  assert.equal((await h.action({requestId:'no_revision',action:'trash.empty',args:{}})).status,400);
  const stale=await h.action({requestId:'stale_empty',expectedRevision:0,action:'trash.empty',args:{}});assert.equal(stale.status,409);assert.equal(stale.data.code,'STALE_REVISION');
  for(const operation of [{kind:'page:purge',pageId:'trash_parent'},{kind:'trash:empty'}]){
    const missing=await h.mutate({requestId:'missing_'+operation.kind.replace(':','_'),expectedRevision:1,ops:[operation]});assert.equal(missing.status,400);assert.equal(missing.data.code,'INVALID_REVISION');
  }
  const innerStale=await h.mutate({requestId:'inner_stale',expectedRevision:1,ops:[{kind:'page:purge',pageId:'trash_parent',expectedRevision:0}]});assert.equal(innerStale.status,409);assert.equal(innerStale.data.code,'CONFLICT');
  const live=await h.action({requestId:'purge_live',expectedRevision:1,action:'page.purge',args:{pageId:'p_api'}});assert.equal(live.status,409);
  const dry=await h.action({...input,dryRun:true});assert.equal(dry.status,200,JSON.stringify(dry.data));assert.equal(dry.data.applied,false);assert.deepEqual(dry.data.result.pageIds,['trash_parent','trash_child']);
  assert.deepEqual((await h.api()).data.project,before);
  const purged=await h.action(input);assert.equal(purged.status,200,JSON.stringify(purged.data));assert.equal(purged.data.revision,2);assert.equal(purged.data.result.pageCount,2);
  assert.deepEqual(purged.data.project.pages.map(page=>page.id),['p_api','trash_other']);
  const replay=await h.action(input);assert.equal(replay.status,200);assert.equal(replay.data.deduplicated,true);assert.equal(replay.data.applied,false);
  const emptied=await h.action({requestId:'empty_remaining',expectedRevision:2,action:'trash.empty',args:{}});assert.equal(emptied.status,200,JSON.stringify(emptied.data));assert.equal(emptied.data.revision,3);
  const after=(await h.api()).data.project;
  assert.deepEqual(after.pages,[before.pages[0]]);assert.deepEqual(after.resources,before.resources);assert.deepEqual(after.documents,before.documents);assert.deepEqual(after.home,before.home);
  assert.equal(after.pages[0].blocks.find(block=>block.id==='live_trash_link').pageId,'trash_parent');
  const media=await fetch(`${h.url}${h.base}/assets/${asset.id}`,{headers:{Authorization:`Bearer ${h.session.token}`}});assert.equal(media.status,200);assert.deepEqual(Buffer.from(await media.arrayBuffer()),bytes);
});

test('recycle-bin HTTP rejects an archived parent with a live descendant atomically',async t=>{
  const h=await harness(t,{},[
    createPage('归档父页',{id:'mixed_parent',archived:true}),
    createPage('使用中的子页',{id:'mixed_child',parentId:'mixed_parent'}),
    createPage('其他归档页',{id:'unrelated_trash',archived:true})
  ]);
  const before=(await h.api()).data.project;
  for(const [index,action,args] of [[1,'page.purge',{pageId:'mixed_parent'}],[2,'trash.empty',{}]]){
    const response=await h.action({requestId:'mixed_reject_'+index,expectedRevision:0,action,args});assert.equal(response.status,409,JSON.stringify(response.data));assert.match(response.data.error,/未归档的子页面/);
  }
  assert.deepEqual((await h.api()).data.project,before);
});

test('recycle-bin WebSocket operations require current editor permission and captured revision',async t=>{
  const h=await harness(t);
  assert.equal((await h.mutate({requestId:'ws_trash_setup',expectedRevision:0,ops:[{kind:'page:add',page:createPage('归档页',{id:'ws_trash',archived:true})}]})).status,200);
  const readerSession=await h.request(`${h.base}/join`,{body:{password:readerPassword,nickname:'实时读者',role:'reader'}}),reader=await h.connect(readerSession.data),editor=await h.connect();
  reader.ws.send(JSON.stringify({type:'op',opId:'reader_purge',baseRevision:1,ops:[{kind:'page:purge',pageId:'ws_trash',expectedRevision:1}]}));
  const denied=await reader.next('error',message=>message.opId==='reader_purge');assert.equal(denied.code,'READ_ONLY');
  assert.equal((await h.mutate({requestId:'changed_after_confirmation',expectedRevision:1,ops:rename('确认后修改')})).status,200);
  editor.ws.send(JSON.stringify({type:'op',opId:'stale_purge',baseRevision:1,ops:[{kind:'page:purge',pageId:'ws_trash',expectedRevision:1}]}));
  const stale=await editor.next('error',message=>message.opId==='stale_purge');assert.equal(stale.code,'CONFLICT');assert.equal(stale.project.revision,2);
  assert.equal((await h.action({requestId:'restore_before_purge',expectedRevision:2,action:'page.restore',args:{pageId:'ws_trash'}})).status,200);
  editor.ws.send(JSON.stringify({type:'op',opId:'restored_purge',baseRevision:3,ops:[{kind:'page:purge',pageId:'ws_trash',expectedRevision:3}]}));
  assert.equal((await editor.next('error',message=>message.opId==='restored_purge')).code,'CONFLICT');
  const after=(await h.api()).data.project;assert.equal(after.revision,3);assert.equal(after.pages.find(page=>page.id==='ws_trash').archived,false);
});

test('AI authoring dry-runs and publishes atomically, then queries smart-table rows with reader access',async t=>{
 const h=await harness(t);
 const steps=[
  {action:'smartTable.create',args:{id:'tasks',name:'实施任务',tableId:'work',fields:[{id:'name',title:'任务',type:'text'},{id:'hours',title:'工时',type:'number'}],records:[{id:'first',values:{name:'计划',hours:2}},{id:'second',values:{name:'验证',hours:4}}]}},
  {action:'plot.example.create',args:{id:'waves',example:'interference'}},
  {action:'webgl.example.create',args:{id:'galaxy',example:'galaxy'}},
  {action:'page.create',args:{id:'author_page',title:'实施进度',blocks:[{id:'task_block',type:'smartTable',resourceId:'tasks'},{type:'plot',resourceId:'waves'},{type:'webgl',resourceId:'galaxy'}]}},
 ];
 const payload={requestId:'ai_author_page',expectedRevision:0,action:'project.batch',args:{steps}};
 const dry=await h.action({...payload,dryRun:true});assert.equal(dry.status,200,JSON.stringify(dry.data));assert.equal(dry.data.applied,false);
 assert.equal(((await h.api()).data.project.resources??[]).length,0);
 const saved=await h.action(payload);assert.equal(saved.status,200,JSON.stringify(saved.data));assert.equal(saved.data.revision,1);
 assert.equal(saved.data.project.resources.find(resource=>resource.id==='tasks').smartTable.tables[0].records[0].createdBy,'真实编辑者');
 const joined=await h.request(h.base+'/join',{body:{password:readerPassword,nickname:'读者',role:'reader'}});assert.equal(joined.status,200);
 const query=body=>h.api('/smart-tables/query',{body,token:joined.data.token});
 const first=await query({pageId:'author_page',blockId:'task_block',limit:1,fieldIds:['name']});
 assert.equal(first.status,200,JSON.stringify(first.data));
 assert.deepEqual(first.data.records,[{id:'first',values:{name:'计划'}}]);assert.equal(first.data.nextOffset,1);
 const second=await query({resourceId:'tasks',offset:first.data.nextOffset,fieldIds:['hours']});
 assert.deepEqual(second.data.records,[{id:'second',values:{hours:4}}]);assert.equal(second.data.nextOffset,null);
 assert.equal((await query({resourceId:'tasks',limit:500})).status,400);
 assert.equal((await h.api('/actions',{token:joined.data.token,body:{...payload,expectedRevision:1}})).status,403);
 const replay=await h.action(payload);assert.equal(replay.status,200);assert.equal(replay.data.deduplicated,true);assert.deepEqual(replay.data.result,saved.data.result);
});

test('Markdown actions append or transfer content, and block moves across pages are atomic',async t=>{
 const {action,api,request,base}=await harness(t);
 const run=(id,rev,actionName,args,dryRun=false)=>action({requestId:id,expectedRevision:rev,action:actionName,args,dryRun});
 const setup=await run('setup_pages',0,'project.batch',{steps:[
   {action:'page.create',args:{title:'目标页',id:'p_dest',summary:'自定义摘要',blocks:[{id:'last',type:'markdown',content:'末尾'}]}},
   {action:'page.create',args:{title:'测试白板',id:'p_board',kind:'board'}},
   {action:'page.create',args:{title:'电子表格',id:'p_sheet',kind:'spreadsheet'}},
 ]});
 assert.equal(setup.status,200,JSON.stringify(setup.data.error));
 const movement={pageId:'p_api',targetPageId:'p_dest',blockId:'b_intro',beforeId:'last'};
 assert.equal((await run('move_preview',1,'block.move',movement,true)).data.applied,false);
 for(const changes of [{beforeId:'missing'},{targetPageId:'p_board',beforeId:null}]) {
   assert.ok((await run('reject_move',1,'block.move',{...movement,...changes})).status>=400);
   assert.equal((await api('/pages/p_api')).data.page.blocks.length,1);
 }
 const moved=await run('move',1,'block.move',movement);
 assert.equal(moved.status,200);
 assert.deepEqual((await api('/pages/p_dest')).data.page.blocks.map(b=>b.id),['b_intro','last']);
 assert.equal((await api('/pages/p_api')).data.page.blocks.length,0);
 const append=await run('append',2,'import.markdown',{source:'# 副标题\n\n新正文',targetPageId:'p_dest'});
 assert.equal(append.status,200,JSON.stringify(append.data.error));
 assert.deepEqual(append.data.result.pageIds,['p_dest']);
 const page=(await api('/pages/p_dest')).data.page;
 assert.equal(page.title,'目标页');assert.equal(page.summary,'自定义摘要');
 assert.ok(JSON.stringify(page.blocks).includes('新正文'));
 const board=await run('sticky',3,'import.markdown',{source:'一张便签',targetPageId:'p_board'});
 assert.equal(board.status,200,JSON.stringify(board.data.error));
 const [boardId]=board.data.result.resourceIds;
 assert.equal((await api('/resources/'+boardId)).data.resource.board.elements[0].text,'一张便签');
 const sheet=await run('table',4,'import.markdown',{source:'|费用|金额|\n|---|---|\n|差旅|420|',targetPageId:'p_sheet'});
 assert.equal(sheet.status,200,JSON.stringify(sheet.data.error));
 const doc=(await api('/documents')).data.documents[0];
 const files=[];
 for(const suffix of ['/markdown','/pages/p_dest/markdown','/resources/'+boardId+'/markdown','/documents/'+doc.id+'/markdown']){
   assert.equal((await request(base+suffix)).status,401);
   const result=await api(suffix);
   assert.equal(result.status,200);
   assert.equal(result.headers.get('x-wenshu-revision'),'5');
   assert.match(result.data,/<!-- linkweave:transfer/);
   files.push({name:files.length+'.md',text:result.data});
 }
 assert.ok((await run('invalid',5,'import.markdown',{source:'abc',files})).status>=400);
 const full=await run('roundtrip',5,'import.markdown',{source:files[0].text,includeHome:true},true);
 assert.equal(full.status,200,JSON.stringify(full.data.error));assert.equal(full.data.result.homeIncluded,true);
 const multi=await run('multi',5,'import.markdown',{files:files.slice(1)});
 assert.equal(multi.status,200,JSON.stringify(multi.data.error));
 assert.equal(multi.data.result.homeIncluded,false);
 assert.equal(multi.data.result.pageIds.length,1);
 assert.equal(multi.data.result.resourceIds.length,1);
 assert.equal(multi.data.result.documentIds.length,1);
 assert.equal((await api()).data.revision,6);
});

test('model:annotate validates a reviewed asset, records the editing identity and protects note versions',async t=>{
  const h=await harness(t);
  const source='v 0 0 0\nv 0 1 0\nv 1 0 0\nf 1 2 3\n';
  const response=await fetch(h.url+h.base+'/assets?name=part.obj',{method:'POST',
    headers:{Authorization:'Bearer '+h.session.token,'Content-Type':'model/obj'},body:source});
  assert.equal(response.status,201);
  const {asset}=await response.json();
  const result=await h.action({action:'block.add',requestId:'new_model',expectedRevision:0,
    args:{pageId:'p_api',type:'model',id:'part',assetId:asset.id,url:asset.url}});
  assert.equal(result.status,200);
  const edit={action:'add',note:{id:'note',text:'标记该处',hash:(await import('node:crypto')).createHash('sha256').update(source).digest('hex'),
    camera:{eye:[0,0,3],target:[0,0,0],aspect:1},strokes:[{tool:'brush',width:.05,points:[[.4,.4]]}]}};
  const op={kind:'model:annotate',pageId:'p_api',blockId:'part',assetId:asset.id,edit};
  const change={ops:[op],expectedRevision:1,requestId:'add_note'};
  const wrongFile={type:'image',name:'example.png',url:asset.url};
  const invalid={...op,edit:{action:'add',note:{...edit.note,attachments:[wrongFile]}}};
  assert.equal((await h.mutate({...change,ops:[invalid],dryRun:true})).status,400);
  const reader=await h.request('/api/projects/'+h.projectId+'/join',{body:{password:readerPassword,role:'reader'}});
  assert.equal((await h.api('/operations',{token:reader.data.token,body:change})).status,403);
  assert.equal((await h.mutate({...change,dryRun:true})).status,200);
  assert.equal((await h.mutate(change)).status,200);
  assert.equal((await h.mutate(change)).data.deduplicated,true);
  const page=(await h.api('/pages/p_api')).data.page;
  const saved=page.blocks.find(b=>b.id==='part').modelNotes;
  assert.equal(saved.length,1);
  assert.equal(saved[0].author,'真实编辑者');
  const stale={...op,edit:{action:'resolve',id:'note',done:true,version:2}};
  assert.equal((await h.mutate({ops:[stale],expectedRevision:2,requestId:'resolve_note'})).status,409);
});

test('archive preview reports promoted children in the saved order and supports paging',async t=>{
  const h=await harness(t,{},[createPage('父页面',{id:'parent'}),
    createPage('子页面 B',{id:'childB',parentId:'parent',order:1}),
    createPage('子页面 A',{id:'childA',parentId:'parent',order:0})]);
  const input={action:'page.store',args:{pageId:'parent'},expectedRevision:0,requestId:'parent_store'};
  const preview=await h.action({...input,dryRun:true});
  assert.deepEqual(preview.data.result.promotedPageIds,['childA','childB']);
  const saved=await h.action(input);
  assert.deepEqual(saved.data.result,preview.data.result);
  assert.ok(saved.data.project.pages.every(item=>item.parentId===null));
  await h.action({...input,args:{pageId:'childA'},expectedRevision:1,requestId:'child_store'});
  const first=(await h.api('/archives?limit=1')).data;
  const second=(await h.api('/archives?limit=1&offset='+first.nextOffset)).data;
  assert.equal(first.total,2);
  assert.equal(first.nextOffset,1);
  assert.equal(second.nextOffset,null);
  assert.notEqual(first.items[0].id,second.items[0].id);
});

test('archived pages expose only directory metadata and reappear after explicit restore',async t=>{
  const h=await harness(t);
  const save=await h.action({action:'page.store',args:{pageId:'p_api'},expectedRevision:0,requestId:'store_api'});
  assert.equal(save.status,200,JSON.stringify(save.data));
  assert.equal(save.data.project.pages[0].vault.data,undefined);
  assert.equal(save.data.result.archived,true);
  assert.deepEqual(save.data.result.promotedPageIds,[]);
  for(const route of ['/version-status','/archives']){
    assert.equal((await h.api(route,{token:null})).status,401);
    assert.equal((await h.api(route,{body:{}})).status,405);
  }
  const status=(await h.api('/version-status')).data.release;
  assert.equal(status.state,'unverified');
  assert.equal(status.serviceVersion,status.installedVersion);
  assert.deepEqual((await h.api('/layout')).data.release,status);
  const archive=(await h.api('/archives?query=api&limit=1')).data;
  assert.equal(archive.total,1);
  assert.equal(archive.items[0].id,'p_api');
  assert.equal(archive.nextOffset,null);
  assert.doesNotMatch(JSON.stringify(archive),/自动化编辑说明|checksum|deflate|vault/);
  assert.equal((await h.api('/archives?offset=1')).data.items.length,0);
  assert.equal((await h.api('/archives?query=absent')).data.total,0);
  for(const input of ['limit=0','limit=101','offset=-1','query=a&query=b','extra=1','offset=9999999999999999'])
    assert.equal((await h.api('/archives?'+input)).status,400,input);
  for(const path of ['/pages/p_api','/pages/p_api/blocks','/pages/p_api/markdown']){
    assert.equal((await h.api(path)).data.code,'PAGE_ARCHIVED');
  }
  for(const path of ['', '/layout','/pages?archived=all']){
    const result=await h.api(path);
    const page=(result.data.project??result.data).pages[0];
    assert.ok(page.vault.bytes>0);
    assert.equal(page.vault.data,undefined);
    assert.doesNotMatch(JSON.stringify(page),/自动化编辑说明/);
  }
  const disk=JSON.parse(await readFile(projectRecordPath(h.dataDir,h.session.project.id),'utf8'));
  assert.ok(disk.project.pages[0].vault.data);
  assert.doesNotMatch(JSON.stringify(disk.project),/自动化编辑说明/);
  const preview=await h.action({action:'page.unstore',args:{pageId:'p_api'},expectedRevision:1,requestId:'preview_api',dryRun:true});
  assert.equal(preview.status,200);
  assert.doesNotMatch(JSON.stringify(preview.data),/自动化编辑说明/);
  assert.equal(preview.data.result.archived,false);
  assert.equal((await h.api('/archives')).data.total,1);
  const restore=await h.action({action:'page.unstore',args:{pageId:'p_api'},expectedRevision:1,requestId:'restore_api'});
  assert.equal(restore.status,200,JSON.stringify(restore.data));
  assert.equal(restore.data.project.pages[0].blocks[0].content,'自动化编辑说明');
});

test('MCP actions and native writes persist repaired routes while ordinary graph writes keep manual layout', async t=>{
 const h=await harness(t);
 const headers={'X-Luojian-Client':'mcp'};
 const mcp=(route,body)=>h.api(route,{headers,body});
 const initial={
  direction:'LR',groups:[],
  nodes:[createNode('第一个节点',70,100,{id:'one'}),createNode('第二个节点',70,100,{id:'two'})],
  edges:[{id:'initial_route',source:'one',target:'two',label:'下一步',direction:'forward',style:'dashed',lineType:'polyline',bend:{x:9000,y:-12000}}],
 };
 const create=(id)=>({id,name:'流程图 '+id,graph:initial});
 const doc=(response,id)=>response.data.project.documents.find(d=>d.id===id).graph;
 const ordinary=await h.action({action:'document.create',args:create('manual'),requestId:'keep_manual',expectedRevision:0});
 assert.equal(ordinary.status,200,JSON.stringify(ordinary.data));
 assert.deepEqual(doc(ordinary,'manual'),initial);
 const input={action:'document.create',args:create('generated'),requestId:'layout_generated',expectedRevision:1};
 const preview=await mcp('/actions',{...input,dryRun:true});
 assert.equal(preview.status,200,JSON.stringify(preview.data));
 assert.deepEqual(preview.data.result.graphLayout,[{documentId:'generated',resetRoutes:1}]);
 const committed=await mcp('/actions',input);
 assert.equal(committed.status,200,JSON.stringify(committed.data));
 assert.deepEqual(doc(committed,'generated'),doc(preview,'generated'));
 assert.ok(doc(committed,'generated').nodes[0].x<doc(committed,'generated').nodes[1].x);
 assert.equal(doc(committed,'generated').edges[0].avoidObstacles,true);
 assert.equal(doc(committed,'generated').edges[0].bend,undefined);
 assert.deepEqual(doc(committed,'manual'),initial);
 const raw=await mcp('/operations',{requestId:'raw_edge',expectedRevision:2,ops:[
  {kind:'edge:add',docId:'generated',edge:{...initial.edges[0],id:'raw_route',bend:{x:6000,y:6000}}},
 ]});
 assert.equal(raw.status,200,JSON.stringify(raw.data));
 const saved=doc(raw,'generated').edges.find(e=>e.id==='raw_route');
 assert.deepEqual([saved.bend??null,saved.avoidObstacles,saved.label],[null,true,'下一步']);
 assert.deepEqual(doc(raw,'manual'),initial);
 const preserved=await mcp('/actions',{requestId:'preserve_graph',expectedRevision:3,action:'graph.replace',
  args:{documentId:'generated',graph:initial,preserveLayout:true}});
 assert.equal(preserved.status,200,JSON.stringify(preserved.data));
 assert.deepEqual(doc(preserved,'generated'),initial);
 const bulk=await mcp('/actions',{requestId:'generated_batch',expectedRevision:4,action:'project.batch',args:{steps:[
  {action:'document.create',args:{id:'fresh',name:'新增流程图',template:'blank'}},
  {action:'node.create',args:{documentId:'fresh',id:'first_node',label:'准备'}},
  {action:'node.create',args:{documentId:'fresh',id:'second_node',label:'检查'}},
  {action:'edge.create',args:{documentId:'fresh',source:'first_node',target:'second_node',lineType:'polyline',waypoints:[{x:-4000,y:8000}]}},
 ]}});
 assert.equal(bulk.status,200,JSON.stringify(bulk.data));
 const fresh=doc(bulk,'fresh');
 assert.ok(fresh.nodes[0].x<fresh.nodes[1].x);
 assert.deepEqual([fresh.edges[0].waypoints??null,fresh.edges[0].avoidObstacles],[null,true]);
 const markdown=await mcp('/actions',{requestId:'generated_markdown',expectedRevision:5,action:'import.markdown',
  args:{filename:'构建检查.md',source:'# 构建检查\n\n```mermaid\nflowchart LR\n A[准备] --> B[检查]\n```'}});
 assert.equal(markdown.status,200,JSON.stringify(markdown.data));
 const imported=markdown.data.project.documents.find(d=>d.name.includes('构建检查'));
 assert.equal(imported.graph.edges[0].avoidObstacles,true);
 assert.deepEqual(doc(markdown,'manual'),initial);
});

test('a project writing standard binds automation previews to session, revision, client mode and payload',async t=>{
  const {saveRulesFromWorkspace}=await import('./helpers/ai-rules-fixture.js');
  const {app,request,api,session,projectId,action,mutate}=await harness(t);
  const instructions='使用项目约定的写法，先列证据再写判断。';
  await saveRulesFromWorkspace(app,session,{version:1,instructions});
  const guide=(await api('/layout')).data.editingGuide;
  assert.equal(guide.aiRules.instructions,instructions);
  assert.equal(guide.previewRequired,true);
  assert.match(guide.priority,/优先/);
  assert.equal(guide.layout,undefined);
  assert.equal(guide.tags,undefined);
  const args={title:'任务结论',summary:'已复测',tags:['甲','乙','丙','丁'],blocks:[{type:'markdown',content:'## 证据\n记录\n## 判断\n通过'}]};
  const body={requestId:'same_body',expectedRevision:1,action:'page.create',args};
  assert.equal((await action(body)).data.code,'AI_PREVIEW_REQUIRED');
  const preview=(await action({...body,dryRun:true})).data;
  assert.equal(preview.editingGuide.review.total,1);
  assert.deepEqual(preview.editingGuide.review.items[0].headings,['证据','判断']);
  assert.equal(preview.editingGuide.review.items[0].summary,'已复测');
  const peer=await request('/api/projects/'+projectId+'/join',{body:{password,role:'editor',nickname:'另一位编辑'}});
  assert.equal((await api('/actions',{token:peer.data.token,body})).data.code,'AI_PREVIEW_REQUIRED');
  assert.equal((await api('/actions',{headers:{'X-Luojian-Client':'mcp'},body})).data.code,'AI_PREVIEW_REQUIRED');
  assert.equal((await action({...body,args:{...args,summary:'未复测'}})).data.code,'AI_PREVIEW_REQUIRED');
  assert.equal((await action(body)).data.revision,2);
  assert.equal((await action(body)).data.deduplicated,true);
  const op={requestId:'rename_review',expectedRevision:2,ops:rename('新版规范')};
  assert.equal((await mutate({...op,dryRun:true})).data.editingGuide.review.items[0].kind,'project');
  await saveRulesFromWorkspace(app,session,{version:1,instructions:'新规范'});
  assert.equal((await mutate(op)).data.code,'STALE_REVISION');
  assert.equal((await mutate({...op,expectedRevision:3})).data.code,'AI_PREVIEW_REQUIRED');
  const updated={...op,expectedRevision:3};
  assert.equal((await mutate({...updated,dryRun:true})).data.editingGuide.aiRules.instructions,'新规范');
  assert.equal((await mutate(updated)).data.revision,4);
});
