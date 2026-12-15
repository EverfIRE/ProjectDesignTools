import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWpsCollaborationMessages } from '../server/wps-collaboration-messages.js';
import { kso1Signature } from '../server/wps-oauth-client.js';

const appId = 'AK-test', appSecret = 'synthetic-key', companyId = 'tenant-1';
const actor = { appId, companyId, userId: 'actor-1' };
const receiver = { type: 'user', id: 'recipient-2' };
const payload = { title: '状态变更', body: '任务已完成', links: [{ label: '详情', url: 'https://wenshu.example.test/' }] };
const now = () => Date.parse('2026-11-24T01:00:00Z');
const json = (value, status = 200) => new Response(JSON.stringify(value), {
  status, headers: { 'content-type': 'application/json' },
});

function upstream({ company = companyId, application = appId, status = 'active', send = () => json({ code: 0, data: { message_id: 'msg_1' } }) } = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push([url, init]);
    if (url.endsWith('/oauth2/token')) {
      return json({ access_token: 'synthetic-token', token_type: 'Bearer', expires_in: 7200 });
    }
    if (url.endsWith('/v7/service_principals/current')) return json({ code:0, data:{ company_id:company, app_id:application, status } });
    assert.equal(url, 'https://openapi.wps.cn/v7/messages/create');
    return send();
  };
  return { calls, provider: createWpsCollaborationMessages({ appId, appSecret, companyId, fetchImpl, now, timeoutMs: 250 }) };
}

test('WPS card messages verify the app company, cache its token, and sign the exact sent JSON', async () => {
  const { calls, provider } = upstream();
  let checked = 0;
  assert.equal(provider.canSend(actor), true);
  assert.equal(provider.canSend({ ...actor, companyId: 'other' }), false);
  assert.deepEqual(await provider.sendCard({ actor, receiver, ...payload, beforeSend: () => { checked++; } }), { messageId: 'msg_1' });
  assert.equal(checked, 1);
  const [[tokenUrl, token], [appUrl], [messageUrl, message]] = calls;
  assert.match(tokenUrl, /oauth2\/token$/);
  assert.equal(new URLSearchParams(token.body).get('grant_type'), 'client_credentials');
  assert.equal(new URLSearchParams(token.body).get('client_secret'), appSecret);
  assert.match(appUrl, /\/v7\/service_principals\/current$/);
  assert.match(messageUrl, /\/v7\/messages\/create$/);
  assert.equal(message.redirect, 'error');
  assert.equal(message.headers.authorization, 'Bearer synthetic-token');
  assert.equal(message.headers['x-kso-authorization'], kso1Signature({
    appId, appSecret, method: 'POST', requestUri: '/v7/messages/create', ksoDate: new Date(now()).toUTCString(),
    contentType: 'application/json', body: message.body,
  }));
  const actual = JSON.parse(message.body);
  assert.deepEqual(actual.receiver, { type: 'user', receiver_id: receiver.id });
  assert.equal(actual.type, 'card');
  assert.deepEqual(actual.content.card.i18n_items, [{
    key: 'zh-CN', value: {
      header: { title: { tag: 'text', text: { content: payload.title, type: 'plain' } } },
      elements: [
        { text: { tag: 'text', text: { content: payload.body, type: 'plain' } } },
        { action: { tag: 'action', layout: 'flow', actions: [{ button: {
          tag: 'button', style: 'normal', text: { content: '详情', type: 'plain' }, link: { url: payload.links[0].url },
        } }] } },
      ],
    },
  }]);
  await provider.sendCard({ actor, receiver: { type: 'chat', id: 'test-chat' }, ...payload });
  assert.equal(calls.length, 4);
  assert.deepEqual(JSON.parse(calls.at(-1)[1].body).receiver, { type: 'chat', receiver_id: 'test-chat' });
});

test('WPS sends fail before dispatch when either enterprise or the recheck does not match', async () => {
  for (const options of [{ company:'other-company' }, { application:'other-app' }, { status:'disabled' }]) {
    const wrong = upstream(options);
    await assert.rejects(wrong.provider.sendCard({ actor, receiver, ...payload }), { code:'WPS_MESSAGE_UNAVAILABLE' });
    assert.equal(wrong.calls.length, 2);
  }
  const { calls, provider } = upstream();
  await assert.rejects(provider.sendCard({ actor: { ...actor, companyId: 'other' }, receiver, ...payload }), { code: 'WPS_MESSAGE_FORBIDDEN' });
  assert.equal(calls.length, 0);
  const forbidden = Error('record changed');
  await assert.rejects(provider.sendCard({ actor, receiver, ...payload, beforeSend: () => { throw forbidden; } }), error => error === forbidden);
  assert.equal(calls.length, 2);
  await assert.rejects(provider.sendCard({ actor, receiver, ...payload, body: '权'.repeat(3000) }), { code: 'WPS_MESSAGE_INVALID' });
  assert.equal(calls.length, 2);
});

test('WPS does not retry an ambiguous dispatch or disclose upstream data', async () => {
  const rejected = upstream({ send: () => json({ code: 403000001, msg: 'synthetic-secret' }, 403) });
  await assert.rejects(rejected.provider.sendCard({ actor, receiver, ...payload }), error => {
    assert.equal(error.code, 'WPS_MESSAGE_REJECTED');
    assert.doesNotMatch(error.message, /synthetic-secret/);
    return true;
  });
  assert.equal(rejected.calls.length, 3);
  const unknown = upstream({ send: () => { throw Error('provider disconnect synthetic-secret'); } });
  await assert.rejects(unknown.provider.sendCard({ actor, receiver, ...payload }), error => {
    assert.equal(error.code, 'WPS_MESSAGE_UNKNOWN');
    assert.doesNotMatch(error.message, /synthetic-secret/);
    return true;
  });
  assert.equal(unknown.calls.length, 3);
});

test('WPS callback cards use private callback keys and no link-only buttons', async () => {
  const { calls, provider } = upstream();
  const interactions = [{ label:'通过', key:'wm_cb_test1' }, { label:'退回', key:'wm_cb_test2' }];
  await provider.sendCard({ actor, receiver, title:payload.title, body:payload.body, interactions });
  const { config, i18n_items:[{ value }] } = JSON.parse(calls.at(-1)[1].body).content.card;
  assert.deepEqual(config, { shared_card:false, allowd_operate_list:['disable'] });
  assert.deepEqual(value.elements.at(-1).action.actions.map(({ button }) => [button.text.content, button.key, button.link]), [
    ['通过', 'wm_cb_test1', undefined], ['退回', 'wm_cb_test2', undefined],
  ]);
  await assert.rejects(provider.sendCard({ actor, receiver, ...payload, interactions }), { code:'WPS_MESSAGE_INVALID' });
  await assert.rejects(provider.sendCard({ actor, receiver:{ type:'chat', id:'test-chat' }, title:payload.title, body:payload.body, interactions }), {
    code:'WPS_MESSAGE_INVALID',
  });
  assert.equal(calls.length, 3);
});
