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
import { loadServerTls } from '../server/local-tls.js';
import { connectCDP, launchChromium } from '../server/render-cdp.js';

const origin = 'https://assistant-tests.example.org';
const client = { id:'local-test-client', name:'测试 AI', redirectUris:['https://assistant-client.example.org/callback'] };
const verifier = 'a'.repeat(60);
const challenge = createHash('sha256').update(verifier).digest('base64url');

async function start(dataDir, options = {}) {
  const app = await createApp({ dataDir, tls:{ names:'assistant-tests.example.org' }, publicUrl:origin, aiClients:[client], automationTickMs:0, ...options });
  const ca = await readFile(app.caPath);
  function call(path, { method, body, form, bytes, headers = {}, bearer } = {}) {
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
    assert.equal((await mcp(mcpToken, 'initialize', { protocolVersion:'2025-06-18', capabilities:{}, clientInfo:{ name:'test', version:'1' } })).body.result.protocolVersion, '2025-06-18');
    const tools = await mcp(mcpToken, 'tools/list', {});
    assert.ok(tools.body.result.tools.some(tool => tool.name === 'project_context'));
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
    ({ app, call } = await start(directory, { wpsOAuthClient }));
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
      wpsMembers:[{ companyId:'company', userId:'reader', role:'reader' }] } });
    const projectId = created.body.project.id;
    const link = `${origin}/?project=${projectId}#/home`;
    assert.equal((await requestGrant(call, link, 'project:edit', { identityCookie:reader })).status, 403);
    const { access_token:readerToken } = (await requestGrant(call, link, 'project:read', { identityCookie:reader })).body;
    const { access_token:ownerToken } = (await requestGrant(call, link, 'project:edit', { identityCookie:owner })).body;
    assert.equal((await call('/api/ai/v1', { bearer:readerToken })).status, 200);
    assert.equal((await call('/api/auth/wps/logout', { headers:{ Cookie:reader }, body:{} })).status, 200);
    assert.equal((await call('/api/ai/v1', { bearer:readerToken })).status, 401);
    assert.equal((await call('/api/ai/v1', { bearer:ownerToken })).status, 200);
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
