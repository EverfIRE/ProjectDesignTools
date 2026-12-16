import {fixtureGrants} from './helpers/wps-access-fixture.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createApp } from '../server/app.js';
import { kso1Signature } from '../server/wps-oauth-client.js';
import { smartAutomationContactId } from '../public/smart-document-contact-actor.js';

const callbackPath = '/api/wps/card-callback';
const appId = 'card-tests';
const callbackKey = 'synthetic-card-callback-credential';
const companyId = 'test-company';
const editorId = 'test-editor';
const recipient = { type:'user', memberId:smartAutomationContactId({ appId, companyId, userId:editorId }) };
const fakeOAuth = {
  appId, redirectUri:'http://127.0.0.1/api/auth/wps/callback',
  authorizationUrl:state => `https://synthetic.invalid/authorize?state=${state}`,
  async exchangeCode(code) { return { accessToken:code, expiresIn:3600, tokenType:'bearer' }; },
  async fetchUser(id) { return { id, companyId, name:'合成账号' }; },
};

async function fixture(t) {
  const grants=fixtureGrants();
  const dataDir = await mkdtemp(path.join(await realpath(tmpdir()), 'wenshu-card-receipt-'));
  const sent = [];
  const provider = { canSend:actor => actor.appId === appId && actor.companyId === companyId, async sendCard(card) {
    card.beforeSend();
    sent.push(card);
    return { messageId:'synthetic-message' };
  } };
  const start = () => createApp({ ...grants.options, dataDir, wpsOAuthClient:fakeOAuth, wpsMessageProvider:provider,
    wpsCardCallback:{ appId, key:callbackKey }, automationTickMs:0 });
  let app = await start();
  t.after(async () => { await app.close(); await rm(dataDir, { recursive:true, force:true }); });

  async function request(route, { body, headers = {}, token, method = body === undefined ? 'GET' : 'POST' } = {}) {
    if(route==='/api/projects')body=grants.seed(body);
    const response = await fetch(`http://127.0.0.1:${app.port}${route}`, {
      method, redirect:'manual', headers:{ ...(body === undefined ? {} : { 'Content-Type':'application/json' }),
        ...(token ? { Authorization:`Bearer ${token}` } : {}), ...headers },
      ...(body === undefined ? {} : { body:typeof body === 'string' ? body : JSON.stringify(body) }),
    });
    return { status:response.status, data:await response.json().catch(() => null), headers:response.headers };
  }

  async function login(userId) {
    const initiated = await request('/api/auth/wps/start?returnTo=/wps-auth-complete.html');
    const state = new URL(initiated.headers.get('location')).searchParams.get('state');
    const complete = await request(`/api/auth/wps/callback?state=${state}&code=${userId}`, {
      headers:{ Cookie:initiated.headers.getSetCookie()[0].split(';')[0] },
    });
    assert.equal(complete.status, 303);
    return complete.headers.getSetCookie().find(value => value.startsWith('lw_wps_identity=')).split(';')[0];
  }

  function callback(payload, { body = JSON.stringify(payload), signingBody = body, date = new Date().toUTCString() } = {}) {
    const contentType = 'application/json; charset=utf-8';
    const authorization = kso1Signature({ appId, appSecret:callbackKey, method:'POST', requestUri:callbackPath,
      contentType, ksoDate:date, body:signingBody });
    return request(callbackPath, { body, headers:{ 'Content-Type':contentType, 'X-Kso-Date':date, 'X-Kso-Authorization':authorization } });
  }

  async function create({ branch = false } = {}) {
    const message = { type:'sendWpsMessage', recipient, title:'互动合成卡', content:'处理记录', interactions:[
      { label:'通过', afterLabel:'已通过', action:{ type:'updateRecord', updates:[{ fieldId:'title', value:'已处理' }] } },
      { label:'增加记录', afterLabel:'已增加', action:{ type:'addRecord', tableId:'work', updates:[{ fieldId:'title', value:'新增事项' }] } },
    ] };
    const action = branch ? { type:'branch', branches:[
      { title:'待处理', conditions:[{ fieldId:'title', operator:'eq', value:'待处理' }], steps:[message] },
    ] } : message;
    const cookie = await login('owner');
    const created = await request('/api/projects', { headers:{ Cookie:cookie }, body:{
      name:'回传测试', accessMode:'wps', wpsMembers:[{ companyId, userId:editorId, role:'editor' }],
      resources:[{ id:'tasks', name:'任务', type:'smartTable', smartTable:{ version:1, activeTableId:'work', tables:[{
        id:'work', title:'工作', fields:[{ id:'title', title:'标题', type:'text' },
          { id:'send', title:'卡片', type:'button', buttonSettings:{ label:'发送', color:'blue', successMessage:'', action } }],
        records:[{ id:'row', values:{ title:'待处理' } }], views:[{ id:'grid', type:'grid', title:'表格' }],
      }] } }],
    } });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const { project, token } = created.data;
    const base = `/api/projects/${project.id}`;
    const input = { sourceId:'resource:tasks', tableId:'work', fieldId:'send', recordId:'row',
      expectedAction:project.resources[0].smartTable.tables[0].fields[1].buttonSettings.action, requestId:randomUUID() };
    const flowRoute = base + '/smart-button-delays';
    return { base, token, input, send:() => request(base + '/smart-button-messages', { token, body:input }),
      async runFlow() {
        const { expectedAction, ...target } = input;
        const started = await request(flowRoute, { token, body:{ ...target, expectedRevision:project.revision } });
        assert.equal(started.status, 202, JSON.stringify(started.data));
        let result = started;
        for (let attempt = 0; result.data.status === 'sending' && attempt < 60; attempt++) {
          await new Promise(resolve => setTimeout(resolve, 25));
          result = await request(flowRoute + '/' + input.requestId, { token });
        }
        return result;
      },
      async join() { return (await request(base + '/join', { headers:{ Cookie:await login('owner') }, body:{} })).data.token; },
      async changeButton() {
        const before = project.resources[0].smartTable;
        const after = structuredClone(before);
        after.tables[0].fields[1].buttonSettings.action.interactions[0].action.updates[0].value = '另一操作';
        return request(`/api/v1/projects/${project.id}/operations`, { token, body:{
          requestId:'change_card', expectedRevision:project.revision,
          ops:[{ kind:'resource:update', resourceId:'tasks', patch:{ smartTable:after }, expected:{ smartTable:before } }],
        } });
      },
      async makeReader() {
        return grants.update(app,project.id,[{ companyId, userId:editorId, role:'reader' }]);
      },
      async snapshot(newToken = token) { return (await request(base, { token:newToken })).data.project; } };
  }
  return { request, callback, create, sent, async restart() { await app.close(); app = await start(); } };
}

const click = (action, userId = editorId, company = companyId) => ({
  callback_name:'xz_card', app_id:appId, data:{ company_id:company, user_id:userId, app_ctx_id:'opaque-message-context', content:{ action } },
});

test('card challenge requires a signature over the precise fresh request body', async t => {
  const service = await fixture(t);
  const challenge = { challenge:'测试挑战' };
  assert.equal((await service.request(callbackPath, { body:challenge })).status, 401);
  const valid = await service.callback(challenge, { body:JSON.stringify(challenge, null, 2) });
  assert.equal(valid.status, 200, JSON.stringify(valid.data));
  assert.deepEqual(valid.data, challenge);
  const now = new Date().toUTCString();
  for (const date of [now.replace(/GMT$/, 'UTC'), now.replace(/GMT$/, '+0000')]) {
    assert.equal((await service.callback(challenge, { date })).status, 200);
  }
  assert.equal((await service.callback(challenge, { signingBody:'{"challenge":"篡改"}' })).status, 401);
  assert.equal((await service.callback(challenge, { date:new Date(Date.now() - 10 * 60 * 1000).toUTCString() })).status, 401);
});

test('only the assigned WPS editor can use card actions and duplicate clicks persist across restart', async t => {
  const service = await fixture(t);
  const project = await service.create();
  const delivered = await project.send();
  assert.equal(delivered.status, 200, JSON.stringify(delivered.data));
  const [update, add] = service.sent[0].interactions;
  assert.equal((await service.callback(click(update.key, 'owner'))).status, 403);
  assert.equal((await service.callback(click(update.key, editorId, 'wrong-company'))).status, 403);
  const first = await service.callback(click(update.key));
  assert.equal(first.status, 200, JSON.stringify(first.data));
  assert.equal(first.data.code, 0);
  const controls = first.data.data.content.card.i18n_items[0].value.elements[1].action.actions.map(entry => entry.button);
  assert.deepEqual(controls.map(control => [control.text.content, control.style, control.key]), [
    ['已通过', 'disable', undefined], ['增加记录', 'normal', add.key],
  ]);
  const duplicates = await Promise.all([service.callback(click(add.key)), service.callback(click(add.key))]);
  for (const result of duplicates) {
    assert.equal(result.status, 200, JSON.stringify(result.data));
    assert.equal(result.data.code, 0);
  }
  await service.restart();
  const replay = await service.callback(click(add.key));
  assert.equal(replay.status, 200, JSON.stringify(replay.data));
  assert.equal(replay.data.code, 0);
  const snapshot = await project.snapshot(await project.join());
  assert.equal(snapshot.revision, 2);
  assert.deepEqual(snapshot.resources[0].smartTable.tables[0].records.map(row => row.values.title), ['已处理', '新增事项']);
  assert.equal(snapshot.resources[0].smartTable.tables[0].records[1].createdBy.id, recipient.memberId);
  assert.ok(!Object.hasOwn(snapshot, 'wpsCardReceipts'));
});

test('a card sent from a branch can apply its own action after a server restart', async t => {
  const service = await fixture(t);
  const project = await service.create({ branch:true });
  const finished = await project.runFlow();
  assert.equal(finished.data.status, 'completed', JSON.stringify(finished.data));
  const [update] = service.sent[0].interactions;
  await service.restart();
  const result = await service.callback(click(update.key));
  assert.equal(result.status, 200, JSON.stringify(result.data));
  const snapshot = await project.snapshot(await project.join());
  assert.equal(snapshot.resources[0].smartTable.tables[0].records[0].values.title, '已处理');
});

test('an older card cannot apply revised button instructions or write after project access changes', async t => {
  const service = await fixture(t);
  const stale = await service.create();
  assert.equal((await stale.send()).status, 200);
  const changed = await stale.changeButton();
  assert.equal(changed.status, 200, JSON.stringify(changed.data));
  const blocked = await service.callback(click(service.sent[0].interactions[0].key));
  assert.equal(blocked.status, 400);
  assert.equal(blocked.data.code, 400000003);
  assert.equal((await stale.snapshot()).revision, 1);

  const revoked = await service.create();
  assert.equal((await revoked.send()).status, 200);
  const reduced = await revoked.makeReader();
  assert.equal(reduced.status, 200, JSON.stringify(reduced.data));
  const rejected = await service.callback(click(service.sent[1].interactions[1].key));
  assert.equal(rejected.status, 403);
  assert.equal(rejected.data.code, 403000001);
  const current = await revoked.snapshot(await revoked.join());
  assert.equal(current.revision, 1);
  assert.equal(current.resources[0].smartTable.tables[0].records.length, 1);
});
