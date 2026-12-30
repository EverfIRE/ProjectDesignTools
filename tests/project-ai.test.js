import {fixtureGrants} from './helpers/wps-access-fixture.js';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { createServer as httpsServer, request } from 'node:https';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {projectRecordPath} from '../server/project-paths.js';
import test from 'node:test';
import { createApp } from '../server/app.js';
import { createAiTools } from '../server/ai-tools.js';
import { editingGuide } from '../public/core/editing-guide.js';
import { loadServerTls } from '../server/local-tls.js';
import { connectCDP, launchChromium } from '../server/render-cdp.js';

const origin = 'https://assistant-tests.example.org';
const client = { id:'local-test-client', name:'测试 AI', redirectUris:['https://assistant-client.example.org/callback'] };
const verifier = 'a'.repeat(60);
const challenge = createHash('sha256').update(verifier).digest('base64url');

async function start(dataDir, options = {}) {
  const grants=fixtureGrants();
  const app = await createApp({ ...grants.options, dataDir, tls:{ names:'assistant-tests.example.org' }, publicUrl:origin, aiClients:[client], automationTickMs:0, ...options });
  const ca = await readFile(app.caPath);
  function call(path, { method, body, form, bytes, headers = {}, bearer } = {}) {
    if(path==='/api/projects')body=grants.seed(body);
    const payload = bytes ?? (form ? new URLSearchParams(form).toString() : body ? JSON.stringify(body) : undefined);
    return new Promise((resolve, reject) => {
      const req = request(origin + path, {
        ca, port:app.port, method:method ?? (payload ? 'POST' : 'GET'),
        lookup:(_host, options, done) => done(null, options.all ? [{ address:'127.0.0.1', family:4 }] : '127.0.0.1', 4),
        headers:{ Host:new URL(origin).host,
          ...(bearer ? { Authorization:`Bearer ${bearer}` } : {}),
          ...(payload ? { 'Content-Type':form ? 'application/x-www-form-urlencoded' : 'application/json', 'Content-Length':Buffer.byteLength(payload) } : {}), ...headers },
      }, async res => {
        try {
          const chunks = [];
          for await (const chunk of res) chunks.push(chunk);
          const raw = Buffer.concat(chunks).toString('utf8');
          resolve({ status:res.statusCode, headers:res.headers, body:res.headers['content-type']?.includes('json') ? JSON.parse(raw) : raw });
        } catch (error) { reject(error); }
      });
      req.once('error', reject);
      req.end(payload);
    });
  }
  return { app, call };
}

function grantParams(link, scope, resource = `${origin}/api/ai/v1`) {
  return new URLSearchParams({ response_type:'code', client_id:client.id, redirect_uri:client.redirectUris[0], resource,
    scope, state:'test-state', code_challenge:challenge, code_challenge_method:'S256', project_link:link });
}

async function requestGrant(call, link, scope, { password, identityCookie, resource } = {}) {
  const query = grantParams(link, scope, resource);
  const auth = await call('/oauth/authorize?' + query);
  assert.equal(auth.status, 303);
  const tx = new URL(auth.headers.location, origin).searchParams.get('request');
  const cookie = auth.headers['set-cookie'][0].split(';')[0];
  const approved = await call(`/api/ai/consent/${tx}`, { headers:{ Cookie:[cookie, identityCookie].filter(Boolean).join('; '), Origin:origin },
    body:{ decision:'approve', projectLink:link, nickname:'Editor', password } });
  if (approved.status !== 200) return approved;
  const redirect = new URL(approved.body.redirect);
  assert.equal(redirect.searchParams.get('state'), 'test-state');
  const form = { grant_type:'authorization_code', client_id:client.id, redirect_uri:client.redirectUris[0],
    resource:query.get('resource'), code:redirect.searchParams.get('code'), code_verifier:verifier };
  assert.equal((await call('/oauth/token', { form:{ ...form, code_verifier:'b'.repeat(60) } })).status, 400);
  const token = await call('/oauth/token', { form });
  assert.equal(token.status, 200);
  assert.equal((await call('/oauth/token', { form })).status, 400);
  return token;
}

test('HTTPS project OAuth, protocol isolation, frozen preview, durable receipt and project revocation', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'linkweave-ai-'));
  let app, call;
  try {
    ({ app, call } = await start(directory));
    const publicInfo = await call('/.well-known/linkweave-ai');
    assert.equal(publicInfo.status, 200);
    assert.equal(publicInfo.body.mcp, origin + '/mcp');
    assert.equal((await call('/.well-known/oauth-protected-resource/mcp')).body.resource, origin + '/mcp');
    const project = (await call('/api/projects', { body:{ name:'AI project', nickname:'Editor', password:'editor-secret', readerPassword:'reader-secret' } })).body;
    const projectId = project.project.id;
    const link = `${origin}/?project=${projectId}#/home`;
    assert.match((await call(`/?project=${projectId}`, { method:'HEAD' })).headers.link, /rel="service-meta"/);
    const mcp = (bearer, method, params, id = 1) => call('/mcp', { bearer, headers:{ Accept:'application/json, text/event-stream' },
      body:{ jsonrpc:'2.0', id, method, params } });
    const unauthorized = await mcp(project.token, 'initialize');
    assert.equal(unauthorized.status, 401);
    assert.match(unauthorized.headers['www-authenticate'], /scope="project:read"/);
    const unregistered = grantParams(link, 'project:read');
    unregistered.set('redirect_uri', 'https://assistant-client.example.org/wrong-path');
    assert.equal((await call('/oauth/authorize?' + unregistered)).status, 400);
    assert.equal((await requestGrant(call, link, 'project:read project:edit', { password:'reader-secret' })).status, 401);
    const { access_token:token } = (await requestGrant(call, link, 'project:read project:edit', { password:'editor-secret' })).body;
    assert.equal((await mcp(token, 'initialize')).status, 401);
    assert.equal((await call(`/api/projects/${projectId}`, { bearer:token })).status, 401);
    const { access_token:mcpToken } = (await requestGrant(call, link, 'project:read', { password:'reader-secret', resource:origin + '/mcp' })).body;
    const initialized=(await mcp(mcpToken,'initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'test',version:'1'}})).body.result;
    assert.equal(initialized.protocolVersion,'2025-06-18');
    assert.match(initialized.instructions,/editingGuide.aiRules.*优先/);
    const tools = await mcp(mcpToken, 'tools/list', {});
    assert.ok(tools.body.result.tools.some(tool => tool.name === 'project_context'));
    assert.ok(tools.body.result.tools.find(tool => tool.name === 'query_board').inputSchema.properties.connectedTo);
    assert.ok(tools.body.result.tools.every(tool => tool.name !== 'apply_changes'));
    const insufficient = await mcp(mcpToken, 'tools/call', { name:'apply_changes', arguments:{} });
    assert.equal(insufficient.status, 403);
    assert.match(insufficient.headers['www-authenticate'], /error="insufficient_scope"/);
    assert.equal((await call('/mcp', { bearer:mcpToken })).status, 405);
    assert.equal((await call('/mcp', { bearer:mcpToken, headers:{ Accept:'application/json, text/event-stream', 'MCP-Protocol-Version':'2025-06-18' },
      body:{ jsonrpc:'2.0', method:'notifications/initialized' } })).status, 202);
    const api = (method, arguments_) => call('/api/ai/v1', { bearer:token, body:{ method, arguments:arguments_ } });
    assert.ok((await call('/api/ai/v1', { bearer:token })).body.tools.some(tool => tool.name === 'apply_changes'));
    const catalog = await api('action_catalog', {});
    assert.equal(catalog.status, 200);
    for (const name of ['spreadsheet.edit','resource.create','resource.update','smartTable.edit','graph.source.apply']) {
      assert.ok(catalog.body.actions.some(action => action.name === name), name);
    }
    assert.equal((await api('resolve_link', { link:`${origin}/?project=AnotherProject` })).status, 403);
    const forbidden = await api('preview_changes', { expectedRevision:0, action:'project.rename', args:{ name:'forbidden' } });
    assert.equal(forbidden.status, 403);
    const preview = await api('preview_changes', { expectedRevision:0, action:'page.create', args:{ title:'AI notes' } });
    assert.equal(preview.status, 200, JSON.stringify(preview.body));
    const context = (await api('project_context',{})).body.editingGuide;
    assert.match(context.types,/智能表格/);
    assert.match(context.links,/docId/);
    assert.equal(preview.body.editingGuide.current.activePages,context.current.activePages+1);
    const planId = preview.body.planId;
    const applied = await api('apply_changes', { requestId:'notes', planId });
    assert.equal(applied.status, 200, JSON.stringify(applied.body));
    assert.deepEqual(applied.body.result, preview.body.result);
    assert.equal(applied.body.revision, 1);
    assert.equal(applied.body.currentRevision, 1);
    assert.equal(new URL(applied.body.link).hash, '#/page/' + applied.body.result.pageId);
    const receipt = await api('operation_result',{requestId:'notes'});
    assert.equal(receipt.status,200);
    assert.equal(receipt.body.revision,applied.body.revision);
    assert.equal(receipt.body.link,applied.body.link);
    const saved = await readFile(projectRecordPath(directory,projectId), 'utf8');
    assert.ok(!saved.includes(token) && !saved.includes(mcpToken));
    await app.close();
    ({ app, call } = await start(directory));
    const retry = await api('apply_changes', { requestId:'notes', planId });
    assert.equal(retry.status, 200, JSON.stringify(retry.body));
    assert.equal(retry.body.deduplicated, true);
    assert.equal(retry.body.revision, 1);
    assert.deepEqual(retry.body.result, applied.body.result);
    const conflict = await api('apply_changes', { requestId:'notes', expectedRevision:1, action:'page.create', args:{ title:'different' } });
    assert.equal(conflict.body.code, 'IDEMPOTENCY_CONFLICT');
    const joined = await call(`/api/projects/${projectId}/join`, { body:{ password:'editor-secret', role:'editor' } });
    const upload = await call(`/api/projects/${projectId}/assets?name=notes.txt`, {
      bearer:joined.body.token, bytes:Buffer.from('before'), headers:{ 'Content-Type':'text/plain' },
    });
    assert.equal(upload.status, 201);
    const url = `/api/ai/v1/assets/${upload.body.asset.id}?projectId=${projectId}`;
    const change = Buffer.from('after');
    const sha = createHash('sha256').update(change).digest('hex');
    const replace = (bearer = token, path = url) => call(path, { method:'PUT', bearer, bytes:change,
      headers:{ 'Content-Type':'text/plain', 'X-Expected-Revision':'1', 'Idempotency-Key':'attachment-edit', 'X-Asset-Sha256':sha } });
    const { access_token:readerToken } = (await requestGrant(call, link, 'project:read', { password:'reader-secret' })).body;
    assert.equal((await call(url, { bearer:readerToken })).body, 'before');
    assert.equal((await replace(readerToken)).status, 403);
    assert.equal((await replace(token, url.replace(projectId, 'OtherProject'))).status, 403);
    const replacement = await replace();
    assert.equal(replacement.status, 200, JSON.stringify(replacement.body));
    assert.equal(replacement.body.asset.id, upload.body.asset.id);
    assert.equal(replacement.body.revision, 2);
    const read = await call(url, { bearer:readerToken });
    assert.equal(read.body, 'after');
    assert.equal(read.headers.etag, `"${sha}"`);
    assert.equal((await replace()).body.revision, 2);
    const oldReceipt = await api('apply_changes', { requestId:'notes', planId });
    assert.equal(oldReceipt.body.revision, 1);
    assert.equal(oldReceipt.body.currentRevision, 2);
    assert.equal(oldReceipt.body.link, applied.body.link);
    const grants = await call(`/api/projects/${projectId}/ai-delegations`, { bearer:joined.body.token });
    assert.equal(grants.status, 200);
    const editGrant = grants.body.delegations.find(item => item.scope.includes('project:edit'));
    assert.ok(editGrant?.id);
    const revoked = await call(`/api/projects/${projectId}/ai-delegations/${editGrant.id}`, { method:'DELETE', bearer:joined.body.token });
    assert.equal(revoked.status, 200);
    assert.equal((await api('project_context', {})).status, 401);
  } finally {
    await app?.close();
    await rm(directory, { recursive:true, force:true });
  }
});

test('AI reports an uncertain rename until restart reconciles the durable receipt', async () => {
  const directory=await realpath(await mkdtemp(join(tmpdir(),'wenshu-ai-uncertain-')));
  let app, call;
  try {
    ({app,call}=await start(directory));
    const created=await call('/api/projects',{body:{name:'提交恢复',password:'editor-secret',nickname:'真实编辑者'}});
    assert.equal(created.status,201);
    const projectId=created.body.project.id;
    const link=`${origin}/?project=${projectId}`;
    const {access_token:bearer}=(await requestGrant(call,link,'project:edit',{password:'editor-secret'})).body;
    const invoke=(method,args)=>call('/api/ai/v1',{bearer,body:{method,arguments:args}});
    const change={requestId:'uncertain_page',expectedRevision:0,action:'page.create',args:{id:'notes',title:'保存待核对'}};
    const original=fs.open;
    fs.open=async function (name,flags,...args) {
      if (name === directory && flags === 'r') throw Object.assign(new Error('Injected directory sync failure'),{code:'EIO'});
      return original.call(this,name,flags,...args);
    };
    syncBuiltinESMExports();
    try {
      const written=await invoke('apply_changes',change);
      assert.equal(written.body.code,'STORAGE_OUTCOME_UNKNOWN',JSON.stringify(written.body));
      assert.equal((await invoke('operation_result',{requestId:change.requestId})).body.code,'STORAGE_OUTCOME_UNKNOWN');
      assert.equal((await invoke('apply_changes',change)).body.code,'STORAGE_OUTCOME_UNKNOWN');
      assert.equal((await invoke('project_context',{})).body.revision,0);
    } finally { fs.open=original; syncBuiltinESMExports(); }
    await app.close();
    ({app,call}=await start(directory));
    const settled=await invoke('operation_result',{requestId:change.requestId});
    assert.equal(settled.status,200,JSON.stringify(settled.body));
    assert.equal(settled.body.revision,1);
    assert.equal((await invoke('apply_changes',change)).body.deduplicated,true);
    const project=JSON.parse(await readFile(projectRecordPath(directory,projectId),'utf8'));
    assert.equal(project.project.pages.filter(page=>page.id==='notes').length,1);
    assert.equal(project.appliedOperations.at(-1).actor.clientId,client.id);
  } finally {
    await app?.close();
    await rm(directory,{recursive:true,force:true});
  }
});

test('AI operation_result distinguishes an uncertain save from earlier confirmed receipts', async () => {
  class RequestError extends Error {
    constructor(status,code,message) { super(message); Object.assign(this,{status,code}); }
  }
  const tools = createAiTools({origin,RequestError});
  const expiresAt = Date.now()+60_000, grantId = 'test-grant';
  const record = {project:{id:'audit',revision:5},
    aiReceipts:[{grantId,requestId:'earlier',revision:5,applied:true,result:{},expiresAt}],
    uncertainAiReceipts:[{grantId,requestId:'later',expiresAt}]};
  const auth = {assert:()=>record,grant:{id:grantId,scope:'project:read project:edit'}};
  await assert.rejects(tools.invoke(auth,'operation_result',{requestId:'later'}),{status:503,code:'STORAGE_OUTCOME_UNKNOWN'});
  await assert.rejects(tools.invoke(auth,'operation_result',{requestId:'other'}),{status:404,code:'AI_RECEIPT_UNAVAILABLE'});
  assert.equal((await tools.invoke(auth,'operation_result',{requestId:'earlier'})).revision,5);
});

test('an independent MCP editor creates and modifies a page with a canonical workbook without a browser', async () => {
  const directory=await mkdtemp(join(tmpdir(),'linkweave-ai-mcp-'));
  let app;
  try {
    const launched=await start(directory);
    app=launched.app;
    const {call}=launched;
    const password='mcp-editor-secret';
    const {body:created}=await call('/api/projects',{body:{name:'MCP 共享工程',nickname:'Owner',password}});
    const {project,token:owner}=created;
    const link=`${origin}/?project=${project.id}#/home`;
    const {body:{access_token:token}}=await requestGrant(call,link,'project:read project:edit',{password,resource:origin+'/mcp'});
    const invoke=async (name,arguments_)=>{
      const response=await call('/mcp',{bearer:token,headers:{Accept:'application/json, text/event-stream','MCP-Protocol-Version':'2025-11-25'},
        body:{jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:arguments_}}});
      assert.equal(response.status,200);
      assert.equal(response.body.result.isError,undefined,JSON.stringify(response.body.result));
      return response.body.result.structuredContent;
    };
    assert.equal((await invoke('resolve_link',{link})).target.kind,'home');
    const {release}=await invoke('version_status',{});
    assert.equal(release.readOnly,true);
    assert.equal(release.serviceVersion,release.installedVersion);
    assert.equal((await invoke('list_archives',{limit:5})).total,0);
    const result=await invoke('apply_changes',{expectedRevision:0,requestId:'mcp_write',action:'project.batch',args:{steps:[
      {action:'resource.create',args:{id:'mcp_sheet',type:'spreadsheet',name:'评估数据'}},
      {action:'page.create',args:{id:'mcp_page',title:'评估结果',blocks:[{id:'workbook_block',type:'spreadsheet',resourceId:'mcp_sheet'}]}},
      {action:'page.update',args:{pageId:'mcp_page',patch:{summary:'通过远程 MCP 保存'}}},
    ]}});
    assert.equal(result.revision,1);
    assert.equal(new URL(result.link).hash,'#/page/mcp_page');
    const resolved = await invoke('resolve_link',{link:result.link});
    assert.equal(resolved.target.kind,'page');
    assert.equal(resolved.target.pageKind,'document');
    const focused = new URL(result.link);
    focused.searchParams.set('focusBlock','workbook_block');
    const selected = await invoke('resolve_link',{link:focused.href});
    assert.equal(selected.target.id,'mcp_page');
    assert.deepEqual(selected.selection,{type:'spreadsheet',pageId:'mcp_page',blockId:'workbook_block',resourceId:'mcp_sheet'});
    const page=await call(`/api/v1/projects/${project.id}/pages/mcp_page`,{bearer:owner});
    assert.equal(page.body.page.blocks[0].resourceId,'mcp_sheet');
    assert.equal(page.body.page.summary,'通过远程 MCP 保存');
    const preview=await invoke('preview_changes',{expectedRevision:1,action:'document.create',
      args:{id:'mcp_flow',name:'依赖流程',source:'flowchart TD; start[开始] --> build[构建]; build --> check[检查];'}});
    assert.deepEqual(preview.result.graphLayout,[{documentId:'mcp_flow',resetRoutes:0}]);
    const staged=await call(`/api/v1/projects/${project.id}/documents`,{bearer:owner});
    assert.equal(staged.body.documents.some(d=>d.id==='mcp_flow'),false);
    const applied=await invoke('apply_changes',{requestId:'mcp_flow_plan',planId:preview.planId});
    assert.equal(applied.revision,2);
    const saved=await call(`/api/v1/projects/${project.id}/documents`,{bearer:owner});
    const flow=saved.body.documents.find(d=>d.id==='mcp_flow').graph;
    assert.ok(flow.nodes[0].y<flow.nodes[1].y&&flow.nodes[1].y<flow.nodes[2].y);
    assert.ok(flow.edges.every(e=>e.avoidObstacles===true));

  } finally {
    await app?.close();
    await rm(directory,{recursive:true,force:true});
  }
});

test('WPS AI consent obeys the verified membership role and current identity session', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'linkweave-ai-wps-'));
  let app;
  try {
    const wpsOAuthClient = { appId:'fixture_app', redirectUri:origin + '/api/auth/wps/callback',
      authorizationUrl:state => 'https://wps-provider.example.org/authorize?state=' + state,
      async exchangeCode(code) { return { accessToken:code, expiresIn:3600, tokenType:'bearer' }; },
      async fetchUser(user) { return { id:user, companyId:'company', name:`WPS ${user}` }; } };
    let call;
    ({ app, call } = await start(directory, { wpsOAuthClient, wpsEnterpriseContacts:true, wpsDepartmentDirectory:{
      async listAccessDirectory({kind}){return {items:kind==='users'?[{id:'guest',name:'单页成员'}]:[]};}
    }}));
    const login = async user => {
      const started = await call('/api/auth/wps/start');
      const state = new URL(started.headers.location).searchParams.get('state');
      const binding = started.headers['set-cookie'][0].split(';')[0];
      const result = await call('/api/auth/wps/callback?' + new URLSearchParams({ state, code:user }), { headers:{ Cookie:binding } });
      return result.headers['set-cookie'].find(value => value.startsWith('lw_wps_identity=')).split(';')[0];
    };
    const owner = await login('owner');
    const reader = await login('reader');
    const created = await call('/api/projects', { headers:{ Cookie:owner }, body:{ name:'WPS AI', accessMode:'wps',
      pages:['shared','private'].map(id=>({id,title:id,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),blocks:[]})),
      wpsMembers:[{ companyId:'company', userId:'reader', role:'reader' },{companyId:'company',userId:'editor',role:'editor'}] } });
    const projectId = created.body.project.id;
    const link = `${origin}/?project=${projectId}#/home`;
    assert.equal((await requestGrant(call, link, 'project:edit', { identityCookie:reader })).status, 403);
    const { access_token:readerToken } = (await requestGrant(call, link, 'project:read', { identityCookie:reader })).body;
    const { access_token:ownerToken } = (await requestGrant(call, link, 'project:edit', { identityCookie:owner })).body;
    assert.equal((await call('/api/ai/v1', { bearer:readerToken })).status, 200);
    const invoke=(bearer,method,args={})=>call('/api/ai/v1',{bearer,body:{method,arguments:args}});
    const {access_token:editor}= (await requestGrant(call,link,'project:edit',{identityCookie:await login('editor')})).body;
    const write={action:'page.update',args:{pageId:'shared',patch:{title:'正文校订'}},expectedRevision:0};
    const preview=await invoke(editor,'preview_changes',write);
    assert.equal(preview.status,200,JSON.stringify(preview.body));
    assert.equal((await invoke(editor,'apply_changes',{requestId:'edit_authorized',planId:preview.body.planId})).status,200);
    const store={expectedRevision:1,action:'page.store',args:{pageId:'shared'}};
    assert.equal((await invoke(editor,'preview_changes',store)).status,403);
    assert.equal((await invoke(readerToken,'preview_changes',store)).status,403);
    assert.equal((await invoke(ownerToken,'apply_changes',{...store,requestId:'store_one'})).status,200);
    const ctx=(await invoke(ownerToken,'project_context')).body;
    assert.equal(ctx.archives.items[0].id,'shared');
    assert.ok(!ctx.archives.items[0].data);
    const status=await invoke(readerToken,'version_status');
    assert.equal(status.status,200);
    assert.equal(status.body.release.readOnly,true);
    assert.equal(status.body.release.state,'unverified');
    assert.deepEqual(ctx.release,status.body.release);
    assert.equal((await invoke(ownerToken,'version_status',{install:true})).status,400);
    for(const method of ['update','rollback','controller/reload']){
      assert.ok((await invoke(ownerToken,method)).status>=400);
    }
    const stored=await invoke(ownerToken,'list_archives',{query:'校订',limit:1});
    assert.deepEqual(stored.body.items,ctx.archives.items);
    assert.doesNotMatch(JSON.stringify(stored.body),/checksum|deflate|vault/);
    assert.equal((await invoke(ownerToken,'list_archives',{limit:101})).status,400);
    assert.equal((await invoke(ownerToken,'apply_changes',{action:'page.unstore',args:store.args,requestId:'unstore_one',expectedRevision:2})).status,200);
    assert.equal((await call('/api/auth/wps/logout', { headers:{ Cookie:reader }, body:{} })).status, 200);
    assert.equal((await call('/api/ai/v1', { bearer:readerToken })).status, 401);
    assert.equal((await call('/api/ai/v1', { bearer:ownerToken })).status, 200);
    const base='/api/projects/'+projectId;
    const share=async members=>{
      const joined=await call(base+'/join',{headers:{Cookie:owner},body:{}});
      const bearer=joined.body.token,route=base+'/wps-permissions/pages/shared';
      const current=await call(route,{bearer});
      if(members.length)assert.equal((await call(route+'/directory?kind=users',{bearer})).status,200);
      const updated=await call(route,{bearer,method:'PUT',body:{expectedAccessRevision:current.body.accessRevision,wpsMembers:members,wpsGroups:[]}});
      assert.equal(updated.status,200,JSON.stringify(updated.body));
    };
    await share([{companyId:'company',userId:'guest',role:'editor'}]);
    const {access_token:guest}=(await requestGrant(call,link,'project:edit',{identityCookie:await login('guest')})).body;
    const view=await invoke(guest,'project_context');
    assert.equal(view.status,200,JSON.stringify(view.body));
    assert.deepEqual(view.body.pages.items.map(page=>page.id),['shared']);
    const update={...write,expectedRevision:view.body.revision,args:{pageId:'shared',patch:{summary:'单页编辑'}}};
    assert.notEqual((await invoke(guest,'preview_changes',{...update,args:{...update.args,pageId:'private'}})).status,200);
    assert.equal((await invoke(guest,'apply_changes',{...update,requestId:'guest_edit'})).status,200);
    await share([]);
    assert.equal((await invoke(guest,'project_context')).status,401);
    await app.close();
    ({ app, call } = await start(directory, { wpsOAuthClient }));
    assert.equal((await call('/api/ai/v1', { bearer:ownerToken })).status, 401);
  } finally {
    await app?.close();
    await rm(directory, { recursive:true, force:true });
  }
});

test('delegated editing validates and reads back native spreadsheet, smart table, and render resources', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'linkweave-ai-content-'));
  let app;
  try {
    let call;
    ({ app, call } = await start(directory));
    const { project } = (await call('/api/projects', { body:{ name:'AI resources', accessMode:'open' } })).body;
    const { access_token:bearer } = (await requestGrant(call, `${origin}/?project=${project.id}`, 'project:edit')).body;
    const api = (method, arguments_) => call('/api/ai/v1', { bearer, body:{ method, arguments:arguments_ } });
    let revision = 0;
    const apply = async (action, args) => {
      const response = await api('apply_changes', { requestId:`test_${revision}`, expectedRevision:revision, action, args });
      assert.equal(response.status, 200, JSON.stringify(response.body));
      assert.equal(response.body.revision, ++revision);
      assert.match(new URL(response.body.link).hash, /^#\/resource\//);
      if (action === 'smartTable.create') {
        const resolved = await api('resolve_link',{link:response.body.link});
        assert.equal(resolved.body.target.type,'smartTable');
        assert.equal(resolved.body.selection.tableId,response.body.result.tableId);
      }
      return response.body.result;
    };
    const { resourceId:sheet } = await apply('resource.create', { type:'spreadsheet', name:'Spreadsheet' });
    await apply('spreadsheet.edit', { resourceId:sheet, edit:{ kind:'cells', cells:[{ address:'A1', input:'answer' }] } });
    const spreadsheet = await api('read_resource', { resourceId:sheet });
    assert.ok(spreadsheet.body.json.includes('answer'));
    const { resourceId:table, tableId } = await apply('smartTable.create', { name:'Smart table', fields:[{ id:'field_note', title:'Note', type:'text' }] });
    await apply('smartTable.edit', { resourceId:table, operations:[{ type:'record:add', tableId, record:{ values:{ field_note:'answer' } } }] });
    const smartTable = await api('query_smart_table', { resourceId:table, tableId });
    assert.equal(smartTable.body.records[0].values.field_note, 'answer');
    const { resourceId:webgl } = await apply('resource.create', { type:'webgl', name:'Render', language:'javascript', content:'// browser source' });
    await apply('resource.update', { resourceId:webgl, patch:{ content:'// updated browser source' } });
    assert.equal(JSON.parse((await api('read_resource', { resourceId:webgl })).body.json).content, '// updated browser source');
    await apply('resource.create', { type:'plot', name:'Plot' });
    const media = await api('apply_changes',{expectedRevision:revision,requestId:'media_page',action:'page.create',
      args:{id:'media_page',title:'Image',blocks:[{id:'image_block',type:'markdown',content:'![Sample](/assets/sample.png)'}]}});
    assert.equal(media.status,200,JSON.stringify(media.body));
    const url = `${origin}/?project=${project.id}#/resource/media%3Apage%3Amedia_page%3Aimage_block%3A0`;
    const image = await api('resolve_link',{link:url});
    assert.equal(image.status,200,JSON.stringify(image.body));
    assert.deepEqual(image.body.target,{kind:'resource',id:'media:page:media_page:image_block:0',
      type:'image',pageId:'media_page',blockId:'image_block',url:'/assets/sample.png'});
  } finally {
    await app?.close();
    await rm(directory, { recursive:true, force:true });
  }
});

test('AI extension writes require an enabled plugin at preview and commit', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'linkweave-ai-extension-'));
  let app;
  try {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const catalogUrl = 'https://extensions.example.org/catalog.json';
    const id = 'fixture-extension', version = '1.0.0', entry = 'counter.html';
    const pack = Buffer.from(JSON.stringify({ format:'luojian-plugin-package', version:1, id, pluginVersion:version,
      entries:{ [entry]:Buffer.from('<!doctype html><title>Counter fixture</title>').toString('base64url') } }));
    const content = {schema:{type:'object', properties:{count:{type:'integer',minimum:0,maximum:100}},
      required:['count'], additionalProperties:false}, defaultData:{count:0}};
    const manifest = Buffer.from(JSON.stringify({ format:'luojian-plugin-catalog', version:1, plugins:[{ id, version, name:'Counter',
      package:{ url:'/counter.json', bytes:pack.length, sha256:createHash('sha256').update(pack).digest('hex') },
      resources:[{ resourceType:'counter', name:'Counter', dataVersions:[1], entry, contentByVersion:{1:content} }] }] }));
    const catalog = JSON.stringify({ keyId:'fixture', manifest:manifest.toString('base64url'), signature:sign(null, manifest, privateKey).toString('base64url') });
    const adminSecret = 'project-ai-test-admin123';
    const pluginCatalog = { url:catalogUrl, adminSecret, trustedPublicKeys:{ fixture:publicKey },
      fetchImpl:async input => new Response(String(input) === catalogUrl ? catalog : pack) };
    let call;
    ({ app, call } = await start(directory, { pluginCatalog }));
    const extension = { pluginId:id, resourceType:'counter', dataVersion:1, data:{ count:1 }, assetIds:[] };
    const { project } = (await call('/api/projects', { body:{ name:'AI extension', accessMode:'open' } })).body;
    const { access_token:bearer } = (await requestGrant(call, `${origin}/?project=${project.id}`, 'project:edit')).body;
    const api = (method, arguments_) => call('/api/ai/v1', { bearer, body:{ method, arguments:arguments_ } });
    const admin = (action, body) => call(`/api/admin/plugins/${action}`, { bearer:adminSecret, body });
    const command = { expectedRevision:0, action:'resource.create', args:{ type:'extension', name:'Counter', extension } };
    assert.equal((await api('preview_changes', command)).body.code, 'PLUGIN_UNAVAILABLE');
    assert.equal((await call('/api/admin/plugins/install', { bearer, body:{ id, version } })).status, 403);
    assert.equal((await admin('install', { id, version })).status, 200);
    assert.equal((await admin('enable', { id })).status, 200);
    const summary = await api('extension_types', {});
    assert.equal(summary.status,200,JSON.stringify(summary.body));
    assert.deepEqual(summary.body.items,[{pluginId:id,resourceType:'counter',name:'Counter',dataVersions:[1],contractVersions:[1]}]);
    const description = await api('extension_types',{pluginId:id,resourceType:'counter',dataVersion:1});
    assert.equal(description.status,200,JSON.stringify(description.body));
    assert.deepEqual(description.body.type.content,content);
    const browserDescription = await call(`/api/plugins/${id}/types/counter/1`);
    assert.deepEqual(browserDescription.body.content,content);
    const wrongData = { ...command, args:{...command.args,extension:{...extension,data:{count:101}}} };
    assert.equal((await api('preview_changes',wrongData)).body.code,'PLUGIN_CONTENT_INVALID');
    const preview = await api('preview_changes', command);
    assert.equal(preview.status, 200, JSON.stringify(preview.body));
    assert.equal((await admin('disable', { id })).status, 200);
    assert.deepEqual((await api('extension_types',{})).body.items,[]);
    const apply = () => api('apply_changes', { requestId:'extension-create', planId:preview.body.planId });
    assert.equal((await apply()).body.code, 'PLUGIN_UNAVAILABLE');
    assert.equal((await api('project_context')).body.revision, 0);
    assert.equal((await admin('enable', { id })).status, 200);
    const saved = await apply();
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(saved.body.result.resourceId, preview.body.result.resourceId);
    assert.deepEqual(JSON.parse((await api('read_resource', { resourceId:saved.body.result.resourceId })).body.json).extension, extension);
  } finally {
    await app?.close();
    await rm(directory, { recursive:true, force:true });
  }
});

const extensionBrowser = process.env.WENSHU_TEST_BROWSER_PATH;
test('AI creates a signed review checklist, browser edits one item and AI reads it back', {skip:!extensionBrowser,timeout:60000}, async t => {
  const directory = await mkdtemp(join(tmpdir(),'linkweave-checklist-roundtrip-'));
  let app, browser, cdp;
  t.after(async () => { cdp?.close(); await browser?.dispose(); await app?.close(); await rm(directory,{recursive:true,force:true}); });
  const id = 'sample-counter', resourceType = 'review-checklist', version = '1.1.0', entry = 'review-checklist.html';
  const catalogUrl = 'https://extensions.example.org/catalog.json', secret = 'review-checklist-test-admin';
  const {publicKey,privateKey} = generateKeyPairSync('ed25519');
  const html = await readFile(new URL('../examples/plugin-counter/review-checklist.html',import.meta.url));
  const contracts = JSON.parse(await readFile(new URL('../examples/plugin-counter/content.json',import.meta.url),'utf8'));
  const contract = contracts[resourceType];
  const packages = new Map();
  const plugins = ['1.0.0',version].map(pluginVersion=>{
    const bytes = Buffer.from(JSON.stringify({format:'luojian-plugin-package',version:1,id,pluginVersion,entries:{[entry]:html.toString('base64url')}}));
    const url = `/${pluginVersion}.json`;
    packages.set(new URL(url,catalogUrl).href,bytes);
    return {id,version:pluginVersion,name:'评审清单',package:{url,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')},
      resources:[{resourceType,name:'评审清单',dataVersions:[1],entry,...(pluginVersion === version && {contentByVersion:{1:contract}})}]};
  });
  const manifest = Buffer.from(JSON.stringify({format:'luojian-plugin-catalog',version:1,plugins}));
  const catalog = JSON.stringify({keyId:'fixture',manifest:manifest.toString('base64url'),signature:sign(null,manifest,privateKey).toString('base64url')});
  let call;
  ({app,call} = await start(directory,{pluginCatalog:{url:catalogUrl,adminSecret:secret,trustedPublicKeys:{fixture:publicKey},
    fetchImpl:async input=>new Response(String(input) === catalogUrl ? catalog : packages.get(String(input)))}}));
  async function admin(action, options) {
    const response = await call('/api/admin/plugins/'+action,{bearer:secret,body:{id,...options}});
    assert.equal(response.status,200,JSON.stringify(response.body));
  }
  const {project} = (await call('/api/projects',{body:{name:'评审工程',accessMode:'open'}})).body;
  const {access_token:bearer} = (await requestGrant(call,`${origin}/?project=${project.id}`,'project:edit')).body;
  const api = (method, arguments_) => call('/api/ai/v1',{bearer,body:{method,arguments:arguments_}});
  const create = (requestId, expectedRevision, items) => api('apply_changes',{requestId,expectedRevision,action:'resource.create',
    args:{id:requestId,type:'extension',name:requestId,extension:{pluginId:id,resourceType,dataVersion:1,data:{items},assetIds:[]}}});
  async function read(resourceId) {
    let offset = 0, json = '', revision;
    do {
      const response = await api('read_resource',{resourceId,offset});
      assert.equal(response.status,200,JSON.stringify(response.body));
      json += response.body.json;
      offset = response.body.nextOffset;
      revision = response.body.revision;
    } while (offset !== null);
    return {data:JSON.parse(json).extension.data,revision};
  }
  await admin('install',{version:'1.0.0'});
  await admin('enable');
  const legacyItems = Array.from({length:251},(_,index)=>({text:`旧条目 ${index+1}`,done:false}));
  const legacy = await create('legacy',0,legacyItems);
  assert.equal(legacy.status,200,JSON.stringify(legacy.body));
  await admin('install',{version});
  const descriptor = await api('extension_types',{pluginId:id,resourceType,dataVersion:1});
  assert.deepEqual(descriptor.body.type.content,contract);
  const items = [{text:'交付说明',done:false},{text:'兼容旧工程',done:false}];
  const saved = await create('checklist',1,items);
  assert.equal(saved.status,200,JSON.stringify(saved.body));
  assert.equal(saved.body.revision,2);

  browser = await launchChromium({executable:extensionBrowser,tlsPin:app.tlsPin});
  cdp = await connectCDP(browser.webSocketUrl,{timeoutMs:15000});
  const {targetId} = await cdp.send('Target.createTarget',{url:'about:blank'});
  const {sessionId} = await cdp.send('Target.attachToTarget',{targetId,flatten:true});
  const send = (method, params) => cdp.send(method,params,sessionId);
  const evaluate = async (expression, target = sessionId) => {
    const result = await cdp.send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true},target);
    assert.equal(result.exceptionDetails,undefined,JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  const wait = condition => evaluate(`new Promise((resolve,reject)=>{
    const start=Date.now();
    function poll(){if(${condition})resolve(true);else if(Date.now()-start>10000)reject(Error(document.body.innerText));else setTimeout(poll,25);}
    poll();
  })`);
  async function open(link) {
    await evaluate('document.querySelector("[data-extension-close]")?.click()');
    await wait('!document.querySelector(".extension-resource-dialog")');
    const target = new URL(link);
    target.searchParams.delete('view');
    await send('Page.navigate',{url:`https://127.0.0.1:${app.port}${target.pathname}${target.search}${target.hash}`});
    await wait(`location.hash===${JSON.stringify(target.hash)}&&window.WenShu?.state().status==="synced"&&document.querySelector("[data-open-resource-editor]")`);
    await evaluate('document.querySelector("[data-open-resource-editor]").click()');
  }
  await open(saved.body.link);
  await wait('document.querySelector("[data-extension-entry-status]")?.textContent===""');
  const {targetInfos} = await cdp.send('Target.getTargets');
  const renderer = targetInfos.find(info=>info.type==='iframe'&&info.url.endsWith('/entries/'+entry));
  assert.ok(renderer,JSON.stringify(targetInfos));
  const {sessionId:frame} = await cdp.send('Target.attachToTarget',{targetId:renderer.targetId,flatten:true});
  await evaluate('document.querySelector("input[type=checkbox]").click()',frame);
  await wait('JSON.parse(document.querySelector("[data-extension-json]").value).items[0].done');
  await evaluate('document.querySelector("[data-extension-save]").click()');
  await wait('document.querySelector("[data-extension-result]")?.textContent==="已保存。"');
  const expected = {items:[{...items[0],done:true},items[1]]};
  assert.deepEqual(await read('checklist'),{data:expected,revision:3});

  await admin('disable');
  await open(saved.body.link);
  await wait('document.querySelector("[data-extension-entry-status]")?.textContent.includes("没有可用")');
  const offline = await evaluate(`(()=>{let output; const make=URL.createObjectURL, click=HTMLAnchorElement.prototype.click;
    URL.createObjectURL=blob=>{output=blob.text();return make(blob);};
    HTMLAnchorElement.prototype.click=()=>{};
    try { document.querySelector("[data-extension-export]").click(); return output; }
    finally { URL.createObjectURL=make; HTMLAnchorElement.prototype.click=click; }
  })()`);
  assert.deepEqual(JSON.parse(offline).data,expected);
  assert.deepEqual(await read('checklist'),{data:expected,revision:3});
  await admin('enable');
  await open(saved.body.link);
  await wait('document.querySelector("[data-extension-entry-status]")?.textContent===""');
  await open(legacy.body.link);
  await wait('document.querySelector("[data-extension-entry-status]")?.textContent.includes("现有内容与插件契约不符")');
  assert.equal(await evaluate('document.querySelector("[data-extension-frame-host] iframe")===null'),true);
  assert.deepEqual(JSON.parse(await evaluate('document.querySelector("[data-extension-json]").value')),{items:legacyItems});
  assert.deepEqual((await read('legacy')).data,{items:legacyItems});
});

test('AI batches apply native page, resource, graph, and table changes under one revision', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'linkweave-ai-batch-'));
  let app;
  try {
    let call;
    ({ app, call } = await start(directory));
    const { project } = (await call('/api/projects', { body:{ name:'AI batch', accessMode:'open' } })).body;
    const { access_token:bearer } = (await requestGrant(call, `${origin}/?project=${project.id}`, 'project:edit')).body;
    const api = (method, arguments_) => call('/api/ai/v1', { bearer, body:{ method, arguments:arguments_ } });
    const run = (steps, options = {}) => api('apply_changes', { requestId:'batch', expectedRevision:0, action:'project.batch', args:{ steps }, ...options });
    const step = (action, args) => ({ action, args });
    const first = step('page.create', { id:'article', title:'Article', blocks:[{ id:'intro', type:'markdown', content:'Intro' }] });
    assert.equal((await run([first, step('project.batch', { steps:[first] })])).body.code, 'AI_ACTION_FORBIDDEN');
    assert.equal((await run([first, step('project.rename', { name:'Denied' })])).body.code, 'AI_ACTION_FORBIDDEN');
    const rejected = await run([first, step('smartTable.create', { id:'table_resource', name:'Table', fields:[{ id:'note', title:'Field', type:'text' }] }),
      step('smartTable.edit', { resourceId:'table_resource', operations:[{ type:'field:add', tableId:'table_1', field:{ id:'unsafe', title:'Unsafe', type:'automation' } }] })]);
    assert.equal(rejected.body.code, 'AI_ACTION_FORBIDDEN');
    assert.equal((await api('project_context')).body.revision, 0);
    assert.equal((await api('project_context')).body.pages.items.length, 0);
    const compact = await api('action_catalog');
    assert.equal(compact.body.actions.find(item => item.name === 'project.batch').parameters, undefined);
    const catalog = await api('action_catalog', { action:'project.batch' });
    assert.equal(catalog.body.actions[0].parameters.properties.steps.maxItems, 64);
    assert.equal((await api('action_catalog', { detail:'full' })).status, 200);

    const steps = [
      first,
      step('resource.create', { id:'sheet_resource', type:'spreadsheet', name:'Spreadsheet' }),
      step('resource.duplicate', { resourceId:'sheet_resource', id:'sheet_copy', name:'Spreadsheet copy' }),
      step('page.create', { id:'sheet_page', title:'Sheet', kind:'spreadsheet', resourceId:'sheet_resource' }),
      step('page.move', { pageId:'sheet_page', parentId:'article' }),
      step('document.create', { id:'drawing', name:'Diagram' }),
      step('document.update', { documentId:'drawing', name:'Updated diagram' }),
      step('node.create', { documentId:'drawing', id:'part_a', label:'Part A' }),
      step('node.create', { documentId:'drawing', id:'part_b', label:'Part B' }),
      step('edge.create', { documentId:'drawing', id:'connector', source:'part_a', target:'part_b' }),
      step('node.update', { documentId:'drawing', nodeId:'part_a', patch:{ label:'Part A updated' } }),
      step('edge.update', { documentId:'drawing', edgeId:'connector', patch:{ label:'updated connection' } }),
      step('block.add', { pageId:'article', id:'embedded_sheet', type:'spreadsheet', resourceId:'sheet_resource' }),
      step('block.add', { pageId:'article', id:'embedded_graph', type:'diagram', docId:'drawing' }),
      step('block.add', { pageId:'article', id:'related_page', type:'pageLink', targetPageId:'sheet_page' }),
      step('block.move', { pageId:'article', blockId:'embedded_graph', beforeId:'intro' }),
      step('smartTable.create', { id:'table_resource', name:'Table', fields:[{ id:'note', title:'Note', type:'text' }] }),
      step('smartTable.edit', { resourceId:'table_resource', operations:[{ type:'field:add', tableId:'table_1', field:{ id:'quantity', title:'Quantity', type:'number' } },
        { type:'view:add', tableId:'table_1', view:{ id:'report', title:'Report', type:'grid' } }] }),
      step('smartTable.edit', { resourceId:'table_resource', operations:[{ type:'field:update', tableId:'table_1', fieldId:'quantity', patch:{ title:'Updated quantity' } },
        { type:'view:update', tableId:'table_1', viewId:'report', patch:{ title:'Updated report' } }] }),
      step('page.create', { id:'table_page', title:'Table', kind:'smartTable', resourceId:'table_resource' }),
    ];
    const preview = await api('preview_changes', { expectedRevision:0, action:'project.batch', args:{ steps } });
    assert.equal(preview.status, 200, JSON.stringify(preview.body));
    const applied = await api('apply_changes', { requestId:'batch', planId:preview.body.planId });
    assert.equal(applied.status, 200, JSON.stringify(applied.body));
    assert.equal(applied.body.revision, 1);
    assert.equal(applied.body.result.stepCount, steps.length);
    assert.equal(new URL(applied.body.link).hash, '#/page/article');
    const article = (await api('read_page', { pageId:'article' })).body;
    assert.equal(article.blocks.items[0].documentId, 'drawing');
    assert.equal(article.blocks.items.find(item => item.type === 'spreadsheet').resourceId, 'sheet_resource');
    assert.equal(article.blocks.items.find(item => item.type === 'pageLink').pageId, 'sheet_page');
    assert.equal((await api('read_page', { pageId:'sheet_page' })).body.page.parentId, 'article');
    assert.equal((await api('read_page', { pageId:'table_page' })).body.page.resourceId, 'table_resource');
    assert.equal((await api('read_resource', { resourceId:'sheet_copy' })).body.resource.name, 'Spreadsheet copy');
    const diagram = (await api('read_diagram', { documentId:'drawing' })).body;
    assert.equal(diagram.document.name, 'Updated diagram');
    assert.match(diagram.source, /Part A updated/);
    assert.match(diagram.source, /updated connection/);
    const table = (await api('query_smart_table', { resourceId:'table_resource', viewId:'report' })).body;
    assert.equal(table.view.title, 'Updated report');
    assert.equal(table.fields.find(field => field.id === 'quantity').title, 'Updated quantity');
    const maxBatch = Array.from({ length:64 }, (_, index) => step('page.create', { title:`Batch page ${index + 1}` }));
    const tooMany = await run([...maxBatch, first], { requestId:'too-many', expectedRevision:1 });
    assert.equal(tooMany.body.code, 'AI_INVALID_INPUT');
    const bulk = await run(maxBatch, { requestId:'bulk', expectedRevision:1 });
    assert.equal(bulk.status, 200, JSON.stringify(bulk.body));
    assert.equal(bulk.body.revision, 2);
    assert.equal(bulk.body.result.stepCount, 64);
    assert.equal(bulk.body.result.steps.length + bulk.body.result.omittedSteps, 64);
  } finally {
    await app?.close();
    await rm(directory, { recursive:true, force:true });
  }
});

test('MCP editing can discover, preview and read back home, graph and page layout without overriding a newer revision', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'linkweave-ai-layout-'));
  const {app,call} = await start(directory);
  t.after(async () => { await app.close(); await rm(directory,{recursive:true,force:true}); });
  const {project} = (await call('/api/projects',{body:{name:'界面布局',accessMode:'open'}})).body;
  const link = origin + '/?project=' + project.id;
  const grant = async scope => (await requestGrant(call,link,scope,{resource:origin+'/mcp'})).body.access_token;
  const editor = await grant('project:edit'), reader = await grant('project:read');
  async function invoke(name,args = {},token = editor,errorCode) {
    const response = await call('/mcp',{bearer:token,headers:{Accept:'application/json, text/event-stream','MCP-Protocol-Version':'2025-11-25'},
      body:{jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}}});
    assert.equal(response.status,200,JSON.stringify(response.body));
    const {result} = response.body;
    if (errorCode) {
      assert.equal(result.isError,true);
      assert.equal(JSON.parse(result.content[0].text).code,errorCode);
    } else {
      assert.equal(result.isError,undefined,JSON.stringify(result.content));
      return result.structuredContent;
    }
  }
  const catalog = (await invoke('action_catalog',{detail:'full'})).actions;
  const batch = catalog.find(item => item.name==='project.batch').parameters.properties.steps.items.properties.action.enum;
  const schema = name=>catalog.find(item=>item.name===name).parameters;
  assert.deepEqual(schema('import.markdown').required,['source']);
  assert.equal(schema('import.markdown').properties.replaceTitle.type,'boolean');
  assert.ok(schema('block.add').properties.type.enum.includes('model'));
  const kinds = schema('spreadsheet.edit').properties.edit.anyOf;
  assert.equal(kinds.find(item=>item.properties.kind.const==='cells').properties.cells.maxItems,200);
  assert.ok(!kinds.some(item=>item.properties.kind.const==='sheet.remove'));
  for (const name of ['home.title','graph.direction','block.duplicate','group.create','edge.reverse','board.edit']) assert.ok(batch.includes(name),name);
  assert.ok(!batch.some(name=>name.startsWith('import.')));
  for (const name of ['project.rename','trash.empty','document.remove','page.purge','import.json','resource.remove','home.replace']) {
    assert.ok(!catalog.some(item=>item.name===name),name);
  }
  const step = (action,args) => ({action,args});
  const body = '新的正文'.repeat(5200) + '🌏';
  const plan = await invoke('preview_changes',{expectedRevision:0,action:'project.batch',args:{steps:[
    step('home.title',{title:'首页更新'}),
    step('home.module.add',{id:'my_module',type:'content',block:{type:'markdown',id:'my_block',content:'旧内容'}}),
    step('home.module.update',{moduleId:'my_module',patch:{span:6}}),
    step('home.module.move',{moduleId:'my_module',toIndex:0}),
    step('home.block.update',{moduleId:'my_module',patch:{content:body}}),
    step('page.create',{id:'overview',title:'方案',icon:'🌏',tags:['资料'],blocks:[{type:'heading',id:'title',content:'标题'}]}),
    step('page.duplicate',{pageId:'overview',id:'draft'}),
    step('block.duplicate',{pageId:'overview',blockId:'title',id:'second'}),
    step('block.update',{pageId:'overview',blockId:'second',patch:{span:6,level:3}}),
    step('block.add',{pageId:'overview',id:'move_me',type:'pageLink',targetPageId:'draft'}),
    step('block.update',{pageId:'overview',blockId:'move_me',patch:{pageId:'overview'}}),
    step('block.move',{pageId:'overview',blockId:'move_me',targetPageId:'draft'}),
    step('document.create',{name:'流程',id:'flow'}),
    step('node.create',{documentId:'flow',id:'a',label:'步骤 1',appearance:{kind:'box',fill:'#abcdef'}}),
    step('node.create',{documentId:'flow',id:'b',label:'步骤 2'}),
    step('edge.create',{documentId:'flow',id:'edge',source:'a',target:'b'}),
    step('graph.direction',{documentId:'flow',direction:'TB'}),
    step('group.create',{documentId:'flow',id:'g',nodeIds:['a','b']}),
    step('edge.update',{documentId:'flow',edgeId:'edge',patch:{label:'通过',stroke:'#001122',lineType:'polyline',waypoints:[{x:22,y:30},{x:22,y:-30}]}}),
    step('edge.reverse',{documentId:'flow',edgeId:'edge'}),
  ]}});
  assert.equal((await invoke('read_home',{},reader)).revision,0);
  const submitted = await invoke('apply_changes',{planId:plan.planId,requestId:'layout'});
  assert.equal(submitted.revision,1);
  const home = await invoke('read_home',{},reader);
  assert.equal(home.home.title,'首页更新');
  assert.equal(home.modules.items[0].id,'my_module');
  assert.equal(home.modules.items[0].span,6);
  assert.equal(home.modules.items[0].block.truncated,true);
  let offset = 0, raw = '';
  do {
    const chunk = await invoke('read_home',{moduleId:'my_module',format:'json',offset},reader);
    assert.equal(chunk.revision,1);
    raw += chunk.json;
    offset = chunk.nextOffset;
  } while (offset !== null);
  assert.equal(JSON.parse(raw).block.content,body);
  const page = JSON.parse((await invoke('read_page',{pageId:'overview',format:'json'},reader)).json);
  assert.equal(page.icon,'🌏');
  assert.equal(page.blocks[1].level,3);
  assert.ok(!page.blocks.some(block=>block.id==='move_me'));
  const moved = await invoke('read_page',{pageId:'draft',blockId:'move_me',format:'json'},reader);
  assert.equal(JSON.parse(moved.json).pageId,'overview');
  const flow = JSON.parse((await invoke('read_diagram',{documentId:'flow',format:'json'},reader)).json);
  assert.equal(flow.graph.nodes[0].appearance.fill,'#abcdef');
  assert.equal(flow.graph.direction,'TB');
  assert.equal(flow.graph.groups[0].id,'g');
  assert.equal(flow.graph.edges[0].source,'b');
  assert.equal(flow.graph.edges[0].stroke,'#001122');
  assert.deepEqual(flow.graph.edges[0].waypoints[0],{x:22,y:-30});
  const edit = {expectedRevision:1,action:'home.block.update',args:{moduleId:'my_module',patch:{content:'替换内容'}}};
  const stale = await invoke('preview_changes',edit);
  const saved = await invoke('apply_changes',{...edit,requestId:'home_update'});
  assert.equal((await invoke('resolve_link',{link:saved.link},reader)).selection.blockId,'my_block');
  await invoke('apply_changes',{planId:stale.planId,requestId:'late'},editor,'STALE_REVISION');
  assert.equal((await invoke('project_context',{},reader)).revision,2);
});

test('delegated table and Markdown edits validate nested fields before committing a batch', async t => {
  const directory = await mkdtemp(join(tmpdir(),'linkweave-ai-tables-'));
  const {app,call} = await start(directory);
  t.after(async () => { await app.close(); await rm(directory,{recursive:true,force:true}); });
  const {project,token} = (await call('/api/projects',{body:{name:'表格',accessMode:'open'}})).body;
  const {access_token:bearer} = (await requestGrant(call,origin+'/?project='+project.id,'project:edit')).body;
  const api = async (method,args,status=200) => {
    const response = await call('/api/ai/v1',{bearer,body:{method,arguments:args}});
    assert.equal(response.status,status,JSON.stringify(response.body));
    return response.body;
  };
  const step = (action,args) => ({action,args});
  const create = step('smartTable.create',{name:'事项',id:'task',tableId:'items',fields:[{type:'text',id:'name',title:'名称'}],
    views:[{type:'grid',id:'grid',title:'事项'}]});
  const tableEdit = operations => step('smartTable.edit',{resourceId:'task',operations});
  const sheetView = {id:'view',type:'table',title:'统计',source:{sheetId:'sheet1',range:'A1:C3'}};
  const flowOptions={flowFieldId:'dependencies',flowDirection:'predecessors',
    flowPositions:[{recordId:'two',x:600,y:100}],flowEmbeds:[{recordId:'one',resourceId:'preview_asset'}]};
  const steps = [
    create,
    step('resource.create',{id:'preview_asset',type:'webgl',name:'预览',language:'javascript',content:'// preview'}),
    tableEdit([
      {type:'table:update',tableId:'items',patch:{title:'待办事项'}},
      {type:'record:addMany',tableId:'items',records:[{id:'one',values:{name:'初稿'}},{id:'two',values:{name:'终稿'}}]},
      {type:'record:updateMany',tableId:'items',records:[{recordId:'one',values:{name:'草稿'}}]},
      {type:'record:style',tableId:'items',recordIds:['one'],styles:[{fieldId:'name',fillColor:'#112233'}]},
      {type:'view:duplicate',tableId:'items',viewId:'grid'},
      {type:'field:add',tableId:'items',field:{type:'recordLink',id:'dependencies',title:'前置任务',
        recordLinkSettings:{tableId:'items',multiple:true}}},
      {type:'record:update',tableId:'items',recordId:'two',values:{dependencies:['one']}},
      {type:'view:add',tableId:'items',view:{id:'pipeline',title:'流水线',type:'flow'}},
      {type:'view:update',tableId:'items',viewId:'pipeline',patch:{options:flowOptions}},
      {type:'table:add',table:{id:'other',title:'其他',fields:[{type:'text',id:'note',title:'备注'}]}},
      {type:'record:add',tableId:'other',record:{values:{note:'新表记录'}}},
      {type:'table:activate',tableId:'items'},
    ]),
    step('resource.create',{id:'sheet',type:'spreadsheet',name:'预算'}),
    step('spreadsheet.edit',{resourceId:'sheet',edit:{kind:'view.upsert',view:sheetView}}),
    step('page.create',{id:'article',title:'进度',blocks:[{type:'spreadsheet',id:'embedded',resourceId:'sheet',viewId:'view'}]}),
    step('home.module.add',{type:'content',id:'budget',block:{id:'budget_sheet',type:'spreadsheet',unconfigured:true}}),
    step('home.block.update',{moduleId:'budget',patch:{resourceId:'sheet',viewId:'view',unconfigured:false}}),
    step('home.module.add',{type:'content',id:'home_tasks',block:{id:'home_task_block',type:'smartTable',resourceId:'task',viewId:'grid'}}),
  ];
  const preview = await api('preview_changes',{expectedRevision:0,action:'project.batch',args:{steps}});
  const saved = await api('apply_changes',{planId:preview.planId,requestId:'tables'});
  assert.equal(saved.revision,1);
  const smart = JSON.parse((await api('read_resource',{resourceId:'task'})).json).smartTable;
  assert.equal(smart.activeTableId,'items');
  assert.equal(smart.tables[0].title,'待办事项');
  assert.equal(smart.tables[0].records[0].values.name,'草稿');
  assert.equal(smart.tables[0].records[0].cellStyles.name.fillColor,'#112233');
  assert.equal(smart.tables[0].views.length,3);
  const flow=smart.tables[0].views.find(view=>view.id==='pipeline');
  for(const [key,value] of Object.entries(flowOptions))assert.deepEqual(flow.options[key],value);
  assert.deepEqual(smart.tables[0].records[1].values.dependencies,['one']);
  await api('preview_changes',{expectedRevision:1,...tableEdit([{type:'field:add',tableId:'items',
    field:{type:'recordLink',id:'invalid',title:'跨表',recordLinkSettings:{tableId:'other',multiple:true}}}])},403);
  await api('preview_changes',{expectedRevision:1,...tableEdit([{type:'view:update',tableId:'items',viewId:'pipeline',
    patch:{options:{flowEmbeds:[{recordId:'two',resourceId:'missing'}]}}}])},404);
  assert.equal(smart.tables[1].records[0].values.note,'新表记录');
  assert.equal((await api('read_page',{pageId:'article'})).blocks.items[0].viewId,'view');
  const budget = JSON.parse((await api('read_home',{moduleId:'budget',format:'json'})).json).block;
  assert.equal(budget.resourceId,'sheet');
  assert.equal(budget.viewId,'view');
  assert.equal(budget.unconfigured,undefined);
  assert.equal((await api('read_home',{moduleId:'home_tasks'})).modules.items[0].block.viewId,'grid');
  for (const bad of [
    tableEdit([{type:'view:add',tableId:'items',view:{type:'form'}}]),
    tableEdit([{type:'table:add',table:{id:'bad',title:'新表',fields:[{type:'automation',id:'auto',title:'自动化'}]}}]),
    step('home.module.add',{type:'content',block:{type:'smartTable',smartTable:smart}}),
    step('block.update',{pageId:'article',blockId:'embedded',patch:{workbook:{}}}),
    step('spreadsheet.edit',{resourceId:'sheet',edit:{kind:'view.remove',viewId:'view'}}),
    step('spreadsheet.edit',{resourceId:'sheet',edit:{kind:'cells',cells:Array.from({length:201},(_,i)=>({address:'A'+(i+1),input:'x'}))}}),
  ]) {
    const response = await call('/api/ai/v1',{bearer,body:{method:'apply_changes',arguments:{expectedRevision:1,requestId:'blocked',
      action:'project.batch',args:{steps:[step('home.title',{title:'不应写入'}),bad]}}}});
    assert.ok([400,403].includes(response.status),JSON.stringify(response.body));
    assert.notEqual((await api('read_home',{})).home.title,'不应写入');
  }
  for (const marker of ['transfer','block','source','page']) {
    const source = '# 外部资料\n\n<!-- Linkweave:'+marker+' {} -->';
    await api('preview_changes',{expectedRevision:1,action:'import.markdown',args:{source}},403);
  }
  await api('preview_changes',{expectedRevision:1,action:'import.markdown',args:{files:[{source:'# 不可批量导入'}]}},400);
  const result = await api('apply_changes',{requestId:'md',expectedRevision:1,action:'import.markdown',args:{source:'# 资料清单\n\n## 文件\n\n- 附录'}});
  const imported = await api('read_page',{pageId:result.result.pageIds[0]});
  assert.equal(imported.page.title,'资料清单');
  assert.equal(new URL(result.link).hash,'#/page/'+imported.page.id);
  const append = await api('apply_changes',{requestId:'append',expectedRevision:2,action:'import.markdown',args:{source:'新段落',targetPageId:'article'}});
  assert.equal(new URL(append.link).hash,'#/page/article');
  const article = await api('read_page',{pageId:'article'});
  assert.equal(article.page.title,'进度');
  assert.equal(article.blocks.items.at(-1).content,'新段落');
  const rename = {source:'# 交付节点\n\n里程碑',replaceTitle:true};
  await api('preview_changes',{expectedRevision:3,action:'import.markdown',args:rename},400);
  await api('apply_changes',{requestId:'rename_md',expectedRevision:3,action:'import.markdown',args:{...rename,targetPageId:'article'}});
  const edited = await api('read_page',{pageId:'article'});
  assert.equal(edited.page.title,'交付节点');
  assert.equal(edited.blocks.items.at(-1).content,'里程碑');
  await api('preview_changes',{expectedRevision:4,action:'block.add',args:{pageId:'article',type:'model',
    assetId:'a_'+'f'.repeat(32),url:'https://example.org/asset.obj',alt:'asset.obj'}},400);
  const upload=await call('/api/projects/'+project.id+'/assets?name=triangle.obj',{
    bearer:token,headers:{'Content-Type':'model/obj'},bytes:Buffer.from('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n')});
  assert.equal(upload.status,201,JSON.stringify(upload.body));
  const {id:assetId,url}=upload.body.asset;
  const model={pageId:'article',type:'model',assetId,url,alt:'triangle.obj',id:'triangle'};
  const modelPreview=await api('preview_changes',{expectedRevision:4,action:'block.add',args:model});
  await api('apply_changes',{requestId:'model_obj',planId:modelPreview.planId});
  const savedModel=await api('read_page',{pageId:'article',blockId:'triangle',format:'json'});
  assert.equal(JSON.parse(savedModel.json).assetId,assetId);

});

test('HTTPS discovery accepts forwarding from the configured immediate proxy only', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'linkweave-ai-proxy-'));
  let proxy, backend;
  try {
    const identity = await loadServerTls(directory, '127.0.0.1', {});
    const ca = await readFile(identity.caPath);
    proxy = httpsServer(identity.options, (incoming, outgoing) => {
      const upstream = httpRequest({ host:'127.0.0.1', port:backend.port, path:incoming.url,
        headers:{ ...incoming.headers, 'x-forwarded-proto':'https' } }, response => {
        outgoing.writeHead(response.statusCode, response.headers);
        response.pipe(outgoing);
      });
      upstream.once('error', () => outgoing.writeHead(502).end());
      upstream.end();
    });
    await new Promise((resolve, reject) => proxy.listen(0, '127.0.0.1', resolve).once('error', reject));
    const url = `https://127.0.0.1:${proxy.address().port}`;
    const config = { dataDir:join(directory, 'backend'), publicUrl:url, aiClients:[client] };
    backend = await createApp({ ...config, aiTrustedProxies:'127.0.0.2' });
    const discover = headers => new Promise((resolve, reject) => {
      const req = request(url + '/.well-known/linkweave-ai', { ca, servername:'localhost', headers }, response => { response.resume(); resolve(response.statusCode); });
      req.once('error', reject).end();
    });
    assert.equal(await discover(), 404);
    await backend.close();
    backend = await createApp({ ...config, aiTrustedProxies:'127.0.0.1' });
    assert.equal(await discover(), 200);
    assert.equal(await discover({ Host:'workspace.example.com' }), 404);
    assert.equal(await discover({ Origin:'https://unrelated.example.org' }), 403);
    assert.equal((await fetch(`http://127.0.0.1:${backend.port}/.well-known/linkweave-ai`, { headers:{ Host:new URL(url).host } })).status, 404);
  } finally {
    proxy?.closeAllConnections();
    if (proxy?.listening) await new Promise(resolve => proxy.close(resolve));
    await backend?.close();
    await rm(directory, { recursive:true, force:true });
  }
});

test('AI board plans freeze element edits, read back the canonical board, and reject replacements or removals',async t=>{
  const directory = await mkdtemp(join(tmpdir(),'linkweave-ai-board-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const {app,call} = await start(directory);
  t.after(()=>app.close());
  const owner = (await call('/api/projects',{body:{name:'协作白板',accessMode:'open',nickname:'维护者'}})).body;
  const {project} = owner;
  const {access_token:bearer} = (await requestGrant(call,origin+'/?project='+project.id,'project:edit')).body;
  const api = (method,args) => call('/api/ai/v1',{bearer,body:{method,arguments:args}});
  const catalog = (await api('action_catalog',{action:'board.edit'})).body.actions[0];
  assert.deepEqual(catalog.parameters.properties.operations.items.anyOf.map(schema=>schema.properties.type.const),['element:add','element:update']);
  const card = {kind:'note',id:'left',text:'白板原文',x:0,y:0,w:160,h:100};
  const elements = [card,{...card,id:'right',x:400},{kind:'edge',id:'link',from:'left',to:'right'}];
  const preview = await api('preview_changes',{expectedRevision:0,action:'project.batch',args:{steps:[
    {action:'page.create',args:{kind:'board',title:'草稿',id:'draft'}},
    {action:'board.edit',args:{pageId:'draft',operations:elements.map(element=>({type:'element:add',element}))}},
  ]}});
  assert.equal(preview.status,200,JSON.stringify(preview.body));
  const resourceId = preview.body.result.steps[0].result.resourceId;
  assert.equal((await api('project_context',{})).body.revision,0);
  const applied = await api('apply_changes',{planId:preview.body.planId,requestId:'board_add'});
  assert.equal(applied.status,200,JSON.stringify(applied.body));
  assert.equal((await api('read_page',{pageId:'draft'})).body.page.resourceId,resourceId);
  const patch = {label:'流程说明',lineType:'polyline',waypoints:[{x:20,y:10}],style:'thick',stroke:'#123456',tags:['步骤']};
  const edit = {expectedRevision:1,action:'board.edit',args:{resourceId,operations:[{type:'element:update',elementId:'link',patch}]}};
  const denied = await api('preview_changes',{...edit,args:{resourceId,operations:[{type:'element:remove',elementId:'right'}]}});
  assert.equal(denied.body.code,'AI_ACTION_FORBIDDEN');
  assert.equal((await api('preview_changes',{expectedRevision:1,action:'resource.update',args:{resourceId,patch:{board:{version:1,elements:[]}}}})).status,400);
  const plan = await api('preview_changes',edit);
  assert.equal(plan.status,200,JSON.stringify(plan.body));
  const request = {requestId:'board_format',planId:plan.body.planId};
  const updated = await api('apply_changes',request);
  assert.equal(updated.status,200,JSON.stringify(updated.body));
  assert.equal((await api('operation_result',{requestId:request.requestId})).body.revision,2);
  assert.equal((await api('preview_changes',edit)).status,409);
  const read = JSON.parse((await api('read_resource',{resourceId})).body.json);
  assert.equal(read.updatedBy,'Editor（AI）');
  assert.deepEqual(read.board.elements,[elements[0],elements[1],{...elements[2],...patch}]);
  const query = await api('query_board',{pageId:'draft',connectedTo:'left',direction:'out',tags:['步骤']});
  assert.equal(query.status,200,JSON.stringify(query.body));
  assert.deepEqual(query.body.elements,[read.board.elements[2]]);
  assert.deepEqual(query.body.distances,{link:1});
  const {access_token:reader} = (await requestGrant(call,origin+'/?project='+project.id,'project:read')).body;
  const view = args=>call('/api/ai/v1',{bearer:reader,body:{method:'query_board',arguments:args}});
  assert.deepEqual((await view({resourceId,format:'tags'})).body.tags,[{tag:'步骤',count:1}]);
  assert.equal((await view({resourceId,expectedRevision:1})).status,409);
  assert.equal((await view({resourceId,depth:0})).status,400);
  assert.equal((await view({pageId:'draft',elementId:'left'})).body.revision,2);
  const remote = (await requestGrant(call,origin+'/?project='+project.id,'project:read',{resource:origin+'/mcp'})).body.access_token;
  const rpc = await call('/mcp',{bearer:remote,headers:{Accept:'application/json, text/event-stream','MCP-Protocol-Version':'2025-11-25'},
    body:{jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'query_board',arguments:{resourceId,connectedTo:'right',direction:'in'}}}});
  assert.deepEqual(rpc.body.result.structuredContent.distances,{right:0,left:1,link:1});
  assert.deepEqual((await api('list_tags',{query:'步骤'})).body.items,[]);

  const {saveRulesFromWorkspace}=await import('./helpers/ai-rules-fixture.js');
  const revision=await saveRulesFromWorkspace(app,owner,{version:1,instructions:'先核对白板标记再修改。'});
  assert.equal((await view({resourceId,elementId:'link',expectedRevision:revision})).body.elements[0].label,'流程说明');
  const markDone={expectedRevision:revision,action:'board.edit',args:{resourceId,operations:[
    {type:'element:update',elementId:'link',patch:{tags:['完成']}},
  ]}};
  assert.equal((await api('apply_changes',{...markDone,requestId:'board_unreviewed'})).body.code,'AI_PREVIEW_REQUIRED');
  const reviewed=await api('preview_changes',markDone);
  assert.equal(reviewed.status,200,JSON.stringify(reviewed.body));
  assert.equal(reviewed.body.editingGuide.previewRequired,true);
  assert.equal((await api('apply_changes',{planId:reviewed.body.planId,requestId:'board_reviewed'})).status,200);
  assert.equal((await view({resourceId,tags:['完成']})).body.elements[0].id,'link');
});

test('editing advice checks hierarchy, section order and references without echoing authored instructions',()=>{
  const title='未受信任的用户内容';
  const pages=Array.from({length:6},(_,i)=>({id:'p'+i,title:i<2?title:'Page '+i,parentId:null,blocks:[]}));
  pages.push({id:'old',archived:true});
  pages[0].blocks=[
    {id:'section',type:'heading',level:3,span:12},
    {id:'link',type:'pageLink',pageId:'old',span:6},
    {id:'chart',type:'diagram',docId:'missing',span:6},
    {id:'mismatch',type:'smartTable',resourceId:'book',span:6},
    {id:'correct',type:'spreadsheet',resourceId:'book',span:12}
  ];
  const guide=editingGuide({id:'project',pages,resources:[{id:'book',type:'spreadsheet'}]});
  assert.deepEqual(guide.current,{activePages:6,rootPages:6,commonSpans:[6,12]});
  assert.deepEqual(guide.checks.map(c=>c.id),['project','section','link','chart','mismatch','p1']);
  assert.ok(!JSON.stringify(guide).includes(title));
  pages[1].parentId='p0';
  assert.deepEqual(editingGuide({pages}).checks.slice(0,2).map(c=>c.id),['section','link']);
});

test('OAuth AI and remote MCP expose the same rules, reject violating previews and writes, and invalidate plans after policy changes',async t=>{
  const {projectRules,saveRulesFromWorkspace}=await import('./helpers/ai-rules-fixture.js');
  const directory=await mkdtemp(join(tmpdir(),'luojian-ai-rules-oauth-'));
  const {app,call}=await start(directory);
  t.after(async()=>{await app.close();await rm(directory,{recursive:true,force:true});});
  const owner=(await call('/api/projects',{body:{name:'规范验证',accessMode:'open',nickname:'维护者',pages:[]}})).body;
  const id=owner.project.id,link=origin+'/?project='+id;
  assert.equal(await saveRulesFromWorkspace(app,owner),1);
  const grant=async resource=>(await requestGrant(call,link,'project:read project:edit',{resource:origin+resource})).body.access_token;
  const oauth=await grant('/api/ai/v1'),remote=await grant('/mcp');
  const api=async(method,args={})=>{
    const response=await call('/api/ai/v1',{bearer:oauth,body:{method,arguments:args}});
    assert.ok([200,400,403,409].includes(response.status),JSON.stringify(response.body));
    return response.body;
  };
  const mcp=async(name,args={})=>{
    const response=await call('/mcp',{bearer:remote,headers:{Accept:'application/json, text/event-stream','MCP-Protocol-Version':'2025-11-25'},
      body:{jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}}});
    assert.equal(response.status,200);
    const {result}=response.body;
    return result.isError?JSON.parse(result.content[0].text):result.structuredContent;
  };
  const page=(id,title,parentId)=>({action:'page.create',args:{id,title,...(parentId?{parentId}:{})}});
  const misplaced={expectedRevision:1,action:'project.batch',args:{steps:[page('folder','设计'),page('doc','没有前缀','folder')]}};
  const approved={...misplaced,args:{steps:[page('folder','设计'),page('doc','文档-草图','folder')]}};
  for(const invoke of [api,mcp]){
    const {editingGuide}=await invoke('project_context');
    assert.equal(editingGuide.rulesFile,'AI_RULES.json');
    assert.deepEqual(editingGuide.aiRules,projectRules);
    assert.equal(editingGuide.previewRequired,true);
    assert.equal((await invoke('apply_changes',{...approved,requestId:'without_preview'})).code,'AI_PREVIEW_REQUIRED');
    assert.equal((await invoke('preview_changes',misplaced)).code,'AI_RULE_VIOLATION');
    assert.equal((await invoke('apply_changes',{...misplaced,requestId:'rejected_batch'})).code,'AI_RULE_VIOLATION');
    const tamper={action:'operations.apply',args:{ops:[{kind:'project:ai-rules',rules:null,expectedRevision:1}]},expectedRevision:1,requestId:'remove_rules'};
    assert.equal((await invoke('apply_changes',tamper)).code,'AI_ACTION_FORBIDDEN');
    const context=await invoke('project_context');
    assert.equal(context.revision,1);
    assert.equal(context.pages.items.length,0);
  }
  const plan=await mcp('preview_changes',approved);
  assert.ok(plan.planId,JSON.stringify(plan));
  assert.deepEqual(plan.editingGuide.aiRules,projectRules);
  assert.deepEqual(plan.editingGuide.review.items.map(row=>row.path),['设计','设计 / 文档-草图']);
  assert.equal((await api('apply_changes',{requestId:'borrow_plan',planId:plan.planId})).code,'AI_PLAN_EXPIRED');
  const updated={...projectRules,placements:[{kind:'document',path:'设计',prefix:'新版-'}]};
  assert.equal(await saveRulesFromWorkspace(app,owner,updated),2);
  assert.equal((await mcp('apply_changes',{requestId:'stale_rules',planId:plan.planId})).code,'STALE_REVISION');
  assert.equal((await api('apply_changes',{...approved,requestId:'new_rules',expectedRevision:2})).code,'AI_RULE_VIOLATION');
  const valid=await api('preview_changes',{...approved,expectedRevision:2,args:{steps:[page('folder','设计'),page('doc','新版-草图','folder')]}});
  assert.deepEqual(valid.editingGuide.aiRules,updated);
  const saved=await api('apply_changes',{requestId:'approved',planId:valid.planId});
  assert.equal(saved.revision,3);
  const draft=(id,title)=>({action:'page.create',args:{id,title,parentId:'folder',tags:['角色','美术'],
    blocks:[{type:'markdown',id:'text_'+id,content:'骨骼绑定需要校验手指旋转范围、关节蒙皮和肩膀变形，最后提交验收截图。'}]}});
  const twins={expectedRevision:3,action:'project.batch',args:{steps:[
    draft('art1','新版-角色绑定验收'),draft('art2','新版-角色绑定交付验收')]}};
  for(const invoke of [mcp,api]){
    const result=await invoke('preview_changes',twins);
    const entry=result.editingGuide.duplicateCheck.matches[0];
    assert.equal(entry.matchId,'art1');
    assert.equal(entry.level,'high');
  }
  assert.equal(await saveRulesFromWorkspace(app,owner,{...updated,duplicateCheck:'block'}),4);
  for(const invoke of [mcp,api]){
    assert.equal((await invoke('preview_changes',{...twins,expectedRevision:4})).code,'AI_RULE_VIOLATION');
    assert.equal((await invoke('apply_changes',{...twins,expectedRevision:4,requestId:'stop_duplicates'})).code,'AI_RULE_VIOLATION');
    assert.equal((await invoke('project_context')).revision,4);
  }
  assert.equal((await mcp('project_context')).pages.items.length,2);
  const writeLimits={maxTags:2,tagMode:'list',allowedTags:['角色','美术'],requiredHeadings:['结论'],blockedTerms:['占位'],requirePaths:true};
  assert.equal(await saveRulesFromWorkspace(app,owner,{...updated,writeLimits}),5);
  for(const invoke of [mcp,api]){
    const context=await invoke('project_context');
    assert.deepEqual(context.editingGuide.aiRules.writeLimits,writeLimits);
    assert.deepEqual(context.editingGuide.current.suggestedTags,writeLimits.allowedTags);
    assert.equal((await invoke('list_tags',{})).untagged,2);
    assert.equal((await invoke('search_pages',{query:'',untagged:true})).items.length,2);
    const doc=draft('art3','新版-模型交付');
    for(const [tags,content,pattern] of [[['临时'],'## 结论',/指定清单/],[['角色'],'结论',/章节/],[['美术'],'## 结论\n占位',/禁用词/]]){
      doc.args.tags=tags;
      doc.args.blocks[0].content=content;
      const batch={expectedRevision:5,...doc};
      for(const result of [await invoke('preview_changes',batch),await invoke('apply_changes',{...batch,requestId:'enforce_limits'})]){
        assert.equal(result.code,'AI_RULE_VIOLATION');
        assert.match(result.message,pattern);
      }
    }
    assert.equal((await invoke('project_context')).revision,5);
  }
});

test('delegated Markdown imports reuse one file page with position, read scope and transfer restrictions intact',async t=>{
 const directory=await mkdtemp(join(tmpdir(),'luojian-ai-md-'));
 const {app,call}=await start(directory);
 t.after(async()=>{await app.close();await rm(directory,{recursive:true,force:true});});
 const {project}=(await call('/api/projects',{body:{name:'资料权限核对',accessMode:'open'}})).body;
 const url=origin+'/?project='+project.id;
 const editor=(await requestGrant(call,url,'project:edit')).body.access_token;
 const reader=(await requestGrant(call,url,'project:read')).body.access_token;
 const api=async(method,args,status=200,bearer=editor)=>{
  const response=await call('/api/ai/v1',{bearer,body:{method,arguments:args}});
  assert.equal(response.status,status,JSON.stringify(response.body).slice(0,450));
  return response.body;
 };
 const schema=(await api('action_catalog',{action:'import.markdown'})).actions[0].parameters;
 assert.equal(schema.properties.asResource.type,'boolean');
 assert.equal(schema.properties.afterId.type,'string');
 assert.equal(schema.properties.confirmSameName.type,'boolean');
 await api('apply_changes',{expectedRevision:0,requestId:'make_entry',action:'page.create',args:{id:'entry',title:'入口',
   blocks:[{id:'start',type:'markdown',content:'开头'},{id:'end',type:'markdown',content:'结尾'}]}});
 const args={asResource:true,filename:'预览.md',source:'# 灯光核对\n\n检查亮度。',targetPageId:'entry',afterId:'start'};
 const request={action:'import.markdown',expectedRevision:1,args};
 await api('preview_changes',request,403,reader);
 await api('preview_changes',{...request,args:{...args,source:'<!-- linkweave:transfer {} -->'}},403);
 await api('preview_changes',{...request,args:{...args,includeHome:true}},400);
 const plan=await api('preview_changes',request);
 const pageId=plan.result.pageIds[0];
 assert.deepEqual(plan.result.createdPageIds,[pageId]);
 assert.equal((await api('read_page',{pageId:'entry'})).blocks.items.length,2);
 const receipt=await api('apply_changes',{requestId:'save_md',planId:plan.planId});
 assert.deepEqual(receipt.result.pageIds,[pageId]);
 const host=await api('read_page',{pageId:'entry'});
 assert.deepEqual(host.blocks.items.map(b=>b.id),['start',...plan.result.blockIds,'end']);
 assert.equal(host.blocks.items[1].pageId,pageId);
 const file=await api('read_page',{pageId},200,reader);
 assert.equal(file.page.markdownFile.name,'预览.md');
 assert.equal(file.page.title,'灯光核对');
 assert.equal((await api('search_pages',{query:'预览.md'})).items[0].page.id,pageId);
 const again=await api('preview_changes',{...request,expectedRevision:2});
 assert.deepEqual(again.result.createdPageIds,[]);
 assert.deepEqual(again.result.pageIds,[pageId]);
 await api('preview_changes',{...request,expectedRevision:2,args:{...args,source:'同名但内容不同'}},400);
 assert.equal((await api('project_context',{})).pages.items.length,2);
});
