import {fixtureGrants} from './helpers/wps-access-fixture.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createApp } from '../server/app.js';
import { smartAutomationContactId } from '../public/smart-document-contact-actor.js';

const appId = 'message-test';
const companyId = 'message-company';
const identity = userId => ({ appId, companyId, userId });
const contact = userId => ({ id: smartAutomationContactId(identity(userId)), name: '合成成员' });
const foreignMember = { companyId:'other-company', userId:'foreign-user-1234', role:'editor' };
const oauth = {
  appId, redirectUri:'http://127.0.0.1/api/auth/wps/callback',
  authorizationUrl: state => `https://synthetic.invalid/authorize?state=${state}`,
  async exchangeCode(code) { return { accessToken: code, expiresIn: 3600, tokenType: 'bearer' }; },
  async fetchUser(id) { return { id, companyId:id === foreignMember.userId ? foreignMember.companyId : companyId, name: '合成测试账号' }; },
};
const action = {
  type: 'sendWpsMessage', recipient: { type: 'user', fieldId: 'contacts' },
  title: '{{title}} 已更新', content: '合计 {{derived}}\n点击查看',
  links: [{ label: '文档', url: 'https://example.invalid/details' }],
};

function source(buttonAction, recipients) {
  return { id:'tasks', name:'任务', type:'smartTable', smartTable: { version:1, activeTableId:'work', tables:[{
    id:'work', title:'工作表', fields: [
      { id:'title', title:'事项', type:'text' }, { id:'score', title:'分数', type:'number' },
      { id:'derived', title:'合计', type:'formula', formula:'=[@score]+10' },
      { id:'contacts', title:'联系人', type:'contact', multipleContacts:true },
      { id:'send', title:'发送', type:'button', buttonSettings:{ label:'发送', color:'blue', successMessage:'', action:buttonAction } },
    ], records:[{ id:'row', values:{ title:'标题', score:5, contacts:recipients } }], views:[{ id:'grid', title:'表格', type:'grid' }],
  }] } };
}

async function fixture(t, { send, groups = [], providerEnabled = true } = {}) {
  const grants=fixtureGrants();
  const dataDir = await mkdtemp(path.join(await realpath(tmpdir()), 'wenshu-wps-card-'));
  const calls = [];
  let allowed = true;
  const provider = { canSend: actor => allowed && actor.companyId === companyId && actor.appId === appId, sendCard: async options => {
    if (send) return send(options, calls);
    options.beforeSend();
    calls.push(options);
    return { messageId: `fake_${calls.length}` };
  } };
  const startApp = (wpsMessageGroups, config = {}) => createApp({ ...grants.options, dataDir, wpsOAuthClient:oauth, wpsMessageProvider:providerEnabled ? provider : null,
    wpsMessageGroups, automationTickMs:0, ...config });
  let app = await startApp(groups);
  t.after(async () => { await app.close(); await rm(dataDir, { recursive:true, force:true }); });
  async function request(route, { body, token, cookie, method = body === undefined ? 'GET' : 'POST' } = {}) {
    if(route==='/api/projects')body=grants.seed(body);
    const response = await fetch(`http://127.0.0.1:${app.port}${route}`, {
      method, redirect:'manual', headers:{ ...(body === undefined ? {} : { 'Content-Type':'application/json' }),
        ...(token ? { Authorization:`Bearer ${token}` } : {}), ...(cookie ? { Cookie:cookie } : {}) },
      ...(body === undefined ? {} : { body:JSON.stringify(body) }),
    });
    return { status:response.status, data:await response.json().catch(() => null), headers:response.headers };
  }
  async function login(id) {
    const start = await request('/api/auth/wps/start?returnTo=/wps-auth-complete.html');
    const state = new URL(start.headers.get('location')).searchParams.get('state');
    const callback = await request(`/api/auth/wps/callback?state=${state}&code=${id}`, { cookie:start.headers.getSetCookie()[0].split(';')[0] });
    assert.equal(callback.status, 303);
    return callback.headers.getSetCookie().find(value => value.startsWith('lw_wps_identity=')).split(';')[0];
  }
  async function create(buttonAction = action, recipients = [contact('reader')]) {
    const cookie = await login('owner');
    const response = await request('/api/projects', { cookie, body:{ name:'合成测试', accessMode:'wps', resources:[source(buttonAction, recipients)],
      wpsMembers:[{ companyId, userId:'reader', role:'reader' }, { companyId, userId:'editor', role:'editor' }, foreignMember] } });
    assert.equal(response.status, 201, JSON.stringify(response.data));
    const { project, token } = response.data;
    const base = `/api/projects/${project.id}`, route = base + '/smart-button-messages';
    const input = { sourceId:'resource:tasks', tableId:'work', fieldId:'send', recordId:'row',
      expectedAction:project.resources[0].smartTable.tables[0].fields.at(-1).buttonSettings.action, requestId:randomUUID() };
    return { project, route, base, token, input, cookie };
  }
  async function join(base, id) {
    const response = await request(base+'/join', { cookie:await login(id), body:{} });
    assert.equal(response.status, 200, JSON.stringify(response.data));
    return response.data.token;
  }
  async function changeTitle({ project, token }) {
    const before = project.resources[0].smartTable, after = structuredClone(before);
    after.tables[0].records[0].values.title = '其他编辑刚刚更新';
    const response = await request(`/api/v1/projects/${project.id}/operations`, {
      token, body:{ requestId:'edit_title', expectedRevision:0,
        ops:[{ kind:'resource:update', resourceId:'tasks', patch:{ smartTable:after }, expected:{ smartTable:before } }] },
    });
    assert.equal(response.status, 200, JSON.stringify(response.data));
  }
  return { request, create, join, changeTitle, calls, disable() { allowed = false; },
    async restart(wpsMessageGroups, config) { await app.close(); app = await startApp(wpsMessageGroups, config); } };
}

test('a saved AirScript button sends only registered parameters and saved fields, and protects the credential and result', async t => {
  const service = await fixture(t);
  const action = { type:'runAirScript', scriptId:'sync_orders', arguments:[{ name:'amount', fieldId:'score' }, { name:'label', fieldId:'title' }] };
  const context = await service.create(action);
  const other = await service.create(action);
  const calls = [];
  await service.restart([], {
    wpsAirScripts:[{ projectId:context.project.id, companyId, id:'sync_orders', label:'同步订单', fileId:'fixture_file', scriptId:'V2-test',
      token:'mock-secret', argv:{ dryRun:true }, fieldArgs:['amount','label','unbound'], sheetName:'订单' }],
    async wpsAirScriptFetch(url, options) {
      calls.push({ url, options });
      if (calls.length > 1) return new Response('protected provider error', { status:503 });
      return Response.json({ status:'finished', data:{ logs:[{ args:['protected log'] }], result:'protected result' }, error:'' });
    },
  });
  const token = await service.join(context.base, 'editor');
  const reader = await service.join(context.base, 'reader');
  const foreign = await service.join(context.base, foreignMember.userId);
  const otherToken = await service.join(other.base, 'owner');
  const route = context.base+'/smart-button-scripts';
  const input = { ...context.input, expectedRevision:context.project.revision };
  assert.deepEqual((await service.request(route, { token })).data, { scripts:[{ id:'sync_orders', label:'同步订单', fieldArgs:['amount','label','unbound'] }] });
  assert.equal((await service.request(route, { token:reader, body:input })).status, 403);
  assert.equal((await service.request(route, { token:foreign, body:input })).status, 403);
  assert.equal((await service.request(other.base+'/smart-button-scripts', { token:otherToken, body:input })).status, 403);
  assert.equal((await service.request(route, { token, body:{ ...input, expectedRevision:1 } })).status, 409);
  assert.equal((await service.request(route, { token, body:{ ...input, recordId:'missing' } })).status, 409);
  const forged = { ...action, arguments:[{ name:'dryRun', fieldId:'title' }] };
  assert.equal((await service.request(route, { token, body:{ ...input, expectedAction:forged } })).status, 409);
  assert.equal((await service.request(route, { token, body:{ ...input, values:{ score:99 } } })).status, 400);
  assert.equal(calls.length, 0);
  const replay = await Promise.all([service.request(route, { token, body:input }), service.request(route, { token, body:input })]);
  assert.deepEqual(replay.map(item => item.data), [{ executed:true }, { executed:true }]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://www.kdocs.cn/api/v3/ide/file/fixture_file/script/V2-test/sync_task');
  assert.equal(calls[0].options.headers['AirScript-Token'], 'mock-secret');
  assert.deepEqual(JSON.parse(calls[0].options.body), { Context:{ argv:{ dryRun:true, amount:5, label:'标题' }, sheet_name:'订单' } });
  assert.doesNotMatch(JSON.stringify(context.project), /mock-secret|fixture_file|V2-test/u);
  const renewed = await service.join(context.base, 'editor');
  assert.deepEqual((await service.request(route, { token:renewed, body:input })).data, { executed:true });
  assert.equal(calls.length, 1);
  const uncertain = { ...input, requestId:randomUUID() };
  for (let index = 0; index < 2; index++) {
    const failed = await service.request(route, { token:renewed, body:uncertain });
    assert.equal(failed.data.code, 'AIR_SCRIPT_UNKNOWN');
    assert.doesNotMatch(JSON.stringify(failed.data), /protected provider error/u);
  }
  assert.equal(calls.length, 2);
});

test('an AirScript flow stops after a failed step and concurrent retries share its partial response', async t => {
  const service = await fixture(t);
  const steps = ['first','second','third'].map(scriptId => ({ type:'runAirScript', scriptId }));
  const action = { type:'sequence', steps };
  const context = await service.create(action);
  const calls = [];
  const registry = steps.map(({ scriptId }) => ({ projectId:context.project.id, companyId, id:scriptId, label:scriptId,
    fileId:'fixture_file', scriptId, token:'mock-secret' }));
  const fetchScript = async url => {
    const id = new URL(url).pathname.split('/').at(-2);
    calls.push(id);
    return Response.json({ status:'finished', data:{ result:'protected result' }, error:id === 'second' ? 'protected error' : '' });
  };
  await service.restart([], { wpsAirScripts:registry.slice(0, 2), wpsAirScriptFetch:fetchScript });
  let token = await service.join(context.base, 'editor');
  const route = context.base+'/smart-button-scripts';
  const input = { ...context.input, expectedRevision:context.project.revision };
  assert.equal((await service.request(route, { token, body:input })).status, 403);
  assert.deepEqual(calls, []);
  await service.restart([], { wpsAirScripts:registry, wpsAirScriptFetch:fetchScript });
  token = await service.join(context.base, 'editor');
  const partial = { executed:false, completed:1, total:3, reason:'AIR_SCRIPT_FAILED' };
  const results = await Promise.all([service.request(route, { token, body:input }), service.request(route, { token, body:input })]);
  assert.deepEqual(results.map(result => [result.status,result.data]), [[200,partial],[200,partial]]);
  assert.deepEqual(calls, ['first','second']);
});

test('an AirScript flow checks the saved revision and editor access before starting each step', async t => {
  const service = await fixture(t);
  const steps = ['first','second'].map(scriptId => ({ type:'runAirScript', scriptId }));
  const context = await service.create({ type:'sequence', steps });
  const calls = [];
  let token;
  await service.restart([], { wpsAirScripts:steps.map(({ scriptId }) => ({ projectId:context.project.id, companyId, id:scriptId,
    label:scriptId, fileId:'fixture_file', scriptId, token:'mock-secret' })),
  async wpsAirScriptFetch(url) {
    calls.push(new URL(url).pathname.split('/').at(-2));
    await service.changeTitle({ ...context, token });
    return Response.json({ status:'finished', data:{ result:null }, error:'' });
  } });
  token = await service.join(context.base, 'editor');
  const result = await service.request(context.base+'/smart-button-scripts', { token, body:{ ...context.input, expectedRevision:context.project.revision } });
  assert.deepEqual(result.data, { executed:false, completed:1, total:2, reason:'AIR_SCRIPT_CHANGED' });
  assert.deepEqual(calls, ['first']);
});

test('AirScript forwards a permitted earlier result as text after validating both registry entries', async t => {
  const service = await fixture(t);
  const steps = [
    { type:'runAirScript', scriptId:'produce' },
    { type:'runAirScript', scriptId:'consume', arguments:[{ name:'payload', sourceStep:2 }] },
  ];
  const context = await service.create({ type:'sequence', steps });
  const calls = [];
  const registry = steps.map(({ scriptId }) => ({ projectId:context.project.id, companyId, id:scriptId,
    label:scriptId, fileId:'fixture_file', scriptId, token:'mock-secret' }));
  const wpsAirScriptFetch = async (url, request) => {
    const id = new URL(url).pathname.split('/').at(-2);
    calls.push([id,JSON.parse(request.body).Context.argv]);
    return Response.json({ status:'finished', data:{ result:id === 'produce' ? upstream : '[Undefined]', logs:['private log'] }, error:'' });
  };
  let upstream = '{"message":"synthetic result"}';
  const route = context.base+'/smart-button-scripts';
  const input = { ...context.input, expectedRevision:context.project.revision };
  for (const wpsAirScripts of [
    [registry[0], { ...registry[1], resultArgs:['payload'] }],
    [{ ...registry[0], shareResult:true }, registry[1]],
  ]) {
    await service.restart([], { wpsAirScripts, wpsAirScriptFetch });
    const token = await service.join(context.base, 'editor');
    assert.equal((await service.request(route, { token, body:input })).data.code, 'AIR_SCRIPT_ARGUMENT_UNAVAILABLE');
    assert.deepEqual(calls, []);
  }
  await service.restart([], { wpsAirScripts:[{ ...registry[0], shareResult:true }, { ...registry[1], resultArgs:['payload'] }], wpsAirScriptFetch });
  const token = await service.join(context.base, 'editor');
  assert.deepEqual((await service.request(route, { token })).data.scripts, [
    { id:'produce', label:'produce', shareResult:true }, { id:'consume', label:'consume', resultArgs:['payload'] },
  ]);
  const success = await service.request(route, { token, body:input });
  assert.deepEqual(success.data, { executed:true, completed:2, total:2 });
  assert.deepEqual(calls.splice(0), [['produce',{}], ['consume',{ payload:upstream }]]);
  const replay = await service.request(route, { token, body:input });
  assert.deepEqual(replay.data, success.data);
  assert.deepEqual(calls, []);

  upstream = '[Undefined]';
  const missing = await service.request(route, { token, body:{ ...input, requestId:randomUUID() } });
  assert.deepEqual(missing.data, { executed:false, completed:1, total:2, reason:'AIR_SCRIPT_RESULT_UNAVAILABLE' });
  assert.deepEqual(calls.splice(0), [['produce',{}]]);

  upstream = '文'.repeat(3000);
  const oversized = await service.request(route, { token, body:{ ...input, requestId:randomUUID() } });
  assert.deepEqual(oversized.data, { executed:false, completed:1, total:2, reason:'AIR_SCRIPT_ARGUMENT_TOO_LARGE' });
  assert.deepEqual(calls.splice(0), [['produce',{}]]);
});

test('saved WPS button sends the expected card with latest saved template values and remembers a replay', async t => {
  const service = await fixture(t);
  const context = await service.create();
  const { token, route, input, base } = context;
  const status = (await service.request(route, { token })).data;
  assert.deepEqual({ ...status, members:status.members.map(({ id }) => id) }, {
    available:true, groups:[], members:['owner', 'reader', 'editor'].map(userId => contact(userId).id),
  });
  assert.doesNotMatch(JSON.stringify(status), /foreign-user-1234|WPS 账号尾号 1234/);
  const outside = await service.join(base, foreignMember.userId);
  assert.deepEqual((await service.request(route, { token:outside })).data, { available:false, groups:[], members:[] });
  assert.equal((await service.request(route, { token:await service.join(base, 'reader') })).status, 403);
  assert.equal((await service.request(route, { body:input })).status, 401);
  assert.equal((await service.request(route, { token, body:{ ...input, recipientId:'arbitrary-1' } })).status, 400);
  assert.equal((await service.request(route, { token, body:{ ...input, requestId:randomUUID(), expectedAction:{ ...action, title:'forged' } } })).status, 409);
  assert.equal(service.calls.length, 0);
  await service.changeTitle(context);
  const [first, duplicate] = await Promise.all([service.request(route, { token, body:input }), service.request(route, { token, body:input })]);
  assert.equal(first.status, 200, JSON.stringify(first.data));
  assert.deepEqual(first.data, { sent:true, messageId:'fake_1' });
  assert.deepEqual(first.data, duplicate.data);
  assert.equal(service.calls.length, 1);
  const [sent] = service.calls;
  assert.deepEqual(sent.receiver, { type:'user', id:'reader' });
  assert.equal(sent.title, '其他编辑刚刚更新 已更新');
  assert.match(sent.body, /^合计 15(?:[.]0+)?\n点击查看$/);
  assert.deepEqual(sent.links, action.links);
  assert.doesNotMatch(JSON.stringify(first.data), /reader|message-company/);
});

test('WPS button rejects all proposed recipients when even one is unauthorized and accepts authorized multiple recipients', async t => {
  const service = await fixture(t);
  const bad = await service.create(action, [contact('reader'), contact('foreign')]);
  assert.equal((await service.request(bad.route, { token:bad.token, body:bad.input })).status, 403);
  assert.equal(service.calls.length, 0);
  const valid = await service.create(action, [contact('reader'), contact('editor')]);
  assert.deepEqual((await service.request(valid.route, { token:valid.token, body:valid.input })).data, { sent:true, count:2 });
  assert.deepEqual(service.calls.map(call => call.receiver.id), ['reader', 'editor']);
  const chat = await service.create({ ...action, recipient:{ type:'chat', groupId:'unknown-group' } });
  assert.equal((await service.request(chat.route, { token:chat.token, body:chat.input })).status, 403);
  assert.equal(service.calls.length, 2);
  const wrongCompany = await service.create({ ...action, recipient:{ type:'user', memberId:smartAutomationContactId({ ...foreignMember, appId }) } });
  assert.equal((await service.request(wrongCompany.route, { token:wrongCompany.token, body:wrongCompany.input })).status, 403);
  assert.equal(service.calls.length, 2);
  service.disable();
  assert.deepEqual((await service.request(valid.route, { token:valid.token })).data, { available:false, groups:[], members:[] });
});

test('WPS button refuses to send if the saved document changes during the initial provider authorization', async t => {
  let start, resume;
  const started = new Promise(resolve => { start = resolve; });
  const release = new Promise(resolve => { resume = resolve; });
  const service = await fixture(t, { send:async (options, calls) => {
    start();
    await release;
    options.beforeSend();
    calls.push(options);
    return { messageId:'unexpected' };
  } });
  const context = await service.create();
  const request = service.request(context.route, { token:context.token, body:context.input });
  try { await started; await service.changeTitle(context); } finally { resume(); }
  const result = await request;
  assert.equal(result.status, 409, JSON.stringify(result.data));
  assert.equal(service.calls.length, 0);
});

test('WPS chat aliases resolve only inside explicitly configured projects', async t => {
  const service = await fixture(t);
  const groupAction = { ...action, recipient:{ type:'chat', groupId:'support' } };
  const first = await service.create(groupAction), second = await service.create(groupAction);
  await service.restart([{ id:'support', label:'支持群', chatId:'raw-chat-id', projectIds:[first.project.id] }]);
  const firstToken = await service.join(first.base, 'owner'), secondToken = await service.join(second.base, 'owner');
  const listed = await service.request(first.route, { token:firstToken });
  assert.deepEqual(listed.data.groups, [{ id:'support', label:'支持群' }]);
  assert.doesNotMatch(JSON.stringify(listed.data), /raw-chat-id/);
  assert.deepEqual((await service.request(second.route, { token:secondToken })).data.groups, []);
  assert.equal((await service.request(second.route, { token:secondToken, body:second.input })).status, 403);
  assert.equal((await service.request(first.route, { token:firstToken, body:first.input })).status, 200);
  assert.deepEqual(service.calls.map(call => call.receiver), [{ type:'chat', id:'raw-chat-id' }]);
});

test('WPS button reports partial acceptance without retrying recipients or disclosing provider errors', async t => {
  const service = await fixture(t, { send:async (options, calls) => {
    options.beforeSend();
    calls.push(options);
    if (calls.length > 1) throw Object.assign(Error('private upstream id'), { code:'WPS_MESSAGE_UNKNOWN' });
    return { messageId:'first' };
  } });
  const { route, token, input } = await service.create(action, [contact('reader'), contact('editor')]);
  const first = await service.request(route, { token, body:input });
  assert.equal(first.status, 502);
  assert.equal(first.data.code, 'WPS_MESSAGE_PARTIAL');
  assert.match(first.data.message, /已接受 1 条/);
  assert.doesNotMatch(JSON.stringify(first.data), /private upstream id/);
  assert.deepEqual((await service.request(route, { token, body:input })).data, first.data);
  assert.equal(service.calls.length, 2);
});

test('a saved button flow sends only the matching branch message between record writes', async t => {
  const service = await fixture(t);
  const inactiveMessage = { ...action, title:'未匹配的分支' };
  const flow = { type:'sequence', steps:[
    { type:'updateRecord', fieldId:'score', value:7 },
    { type:'branch', branches:[
      { title:'匹配', conditions:[{ fieldId:'title', operator:'eq', value:'标题' }], steps:[action] },
      { title:'不匹配', conditions:[{ fieldId:'title', operator:'eq', value:'其他标题' }], steps:[inactiveMessage] },
    ] },
    { type:'updateRecord', fieldId:'score', value:9 },
  ] };
  const { base, project, token, input } = await service.create(flow);
  const route = base + '/smart-button-delays';
  const { expectedAction, ...target } = input;
  const body = { ...target, expectedRevision:project.revision };
  const reader = await service.join(base, 'reader');
  assert.equal((await service.request(route, { token:reader, body })).status, 403);
  const starts = await Promise.all(Array.from({ length:2 }, () => service.request(route, { token, body })));
  for (const { status, data } of starts) assert.equal(status, 202, JSON.stringify(data));
  let result;
  for (let attempt = 0; attempt < 60; attempt++) {
    result = await service.request(`${route}/${body.requestId}`, { token });
    if (result.data.status === 'completed' || result.data.status === 'failed') break;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  assert.equal(result.data.status, 'completed', JSON.stringify(result.data));
  assert.deepEqual(service.calls.map(({ title, body }) => [title, body]), [['标题 已更新', '合计 17\n点击查看']]);
  const saved = await service.request(`/api/v1/projects/${project.id}/export.json`, { token });
  assert.equal(saved.data.project.resources[0].smartTable.tables[0].records[0].values.score, 9);
  assert.equal((await service.request(route, { token, body })).data.status, 'completed');
  assert.equal(service.calls.length, 1);
});

test('a message flow with no record changes cannot send the same request again after restart', async t => {
  const service = await fixture(t);
  const flow = { type:'sequence', steps:[action, { type:'showGlobalPrompt', text:'完成' }] };
  const { base, project, token, input } = await service.create(flow);
  const route = base + '/smart-button-delays';
  const { expectedAction, ...target } = input;
  const body = { ...target, expectedRevision:project.revision };
  assert.equal((await service.request(route, { token, body })).status, 202);
  let status;
  for (let attempt = 0; attempt < 60; attempt++) {
    ({ data:{ status } } = await service.request(`${route}/${body.requestId}`, { token }));
    if (status === 'completed' || status === 'failed') break;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  assert.equal(status, 'completed');
  assert.equal(service.calls.length, 1);
  await service.restart([]);
  const resumedToken = await service.join(base, 'owner');
  const repeat = await service.request(route, { token:resumedToken, body });
  assert.equal(repeat.status, 409, JSON.stringify(repeat.data));
  assert.equal(repeat.data.code, 'WPS_MESSAGE_RUN_UNKNOWN');
  assert.equal(service.calls.length, 1);
});

test('an uncertain message in a flow preserves preceding changes and stops following steps', async t => {
  const service = await fixture(t, { send:async (options, calls) => {
    options.beforeSend();
    calls.push(options);
    throw Object.assign(Error('private upstream id'), { code:'WPS_MESSAGE_UNKNOWN' });
  } });
  const flow = { type:'sequence', steps:[
    { type:'updateRecord', fieldId:'score', value:7 }, action,
    { type:'updateRecord', fieldId:'score', value:9 },
  ] };
  const { base, project, token, input } = await service.create(flow);
  const route = base + '/smart-button-delays';
  const { expectedAction, ...target } = input;
  const body = { ...target, expectedRevision:project.revision };
  let result = await service.request(route, { token, body });
  assert.equal(result.status, 202);
  for (let attempt = 0; result.data.status === 'sending' && attempt < 60; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 25));
    result = await service.request(`${route}/${input.requestId}`, { token });
  }
  assert.equal(result.data.status, 'failed');
  assert.match(result.data.error, /发送结果未知/);
  assert.doesNotMatch(result.data.error, /private upstream id/);
  const exported = await service.request(`/api/v1/projects/${project.id}/export.json`, { token });
  assert.equal(exported.data.project.resources[0].smartTable.tables[0].records[0].values.score, 7);
  assert.equal((await service.request(route, { token, body })).data.status, 'failed');
  assert.equal(service.calls.length, 1);
});

test('a missing card callback preserves ordinary messaging and blocks interactive delivery', async t => {
  const service = await fixture(t);
  const interactive = await service.create({ type:'sendWpsMessage', recipient:{ type:'user', memberId:contact('editor').id },
    title:'待确认', content:'请确认记录', interactions:[{ label:'确认', afterLabel:'已确认',
      action:{ type:'updateRecord', updates:[{ fieldId:'title', value:'已处理' }] } }] });
  const { route, token, input, base } = interactive;
  assert.equal((await service.request(route, { token })).data.available, true);
  assert.equal((await service.request(route, { token })).data.interactive, undefined);
  const reader = await service.join(base, 'reader');
  assert.equal((await service.request(route, { token:reader, body:input })).status, 403);
  const unavailable = await service.request(route, { token, body:input });
  assert.equal(unavailable.status, 503);
  assert.equal(unavailable.data.code, 'WPS_CARD_CALLBACK_UNAVAILABLE');
  assert.equal(service.calls.length, 0);
  const ordinary = await service.create();
  assert.equal((await service.request(ordinary.route, { token:ordinary.token, body:ordinary.input })).status, 200);
  assert.equal(service.calls.length, 1);
});
