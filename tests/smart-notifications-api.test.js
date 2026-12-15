import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import fs, { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {projectRecordPath} from '../server/project-paths.js';
import WebSocket from 'ws';
import { createApp } from '../server/app.js';

const appId = 'notification_fixture';
const companyId = 'fixture_company';
const contactId = userId => 'wps:' + createHash('sha256').update(JSON.stringify([appId, companyId, userId])).digest('hex');
const startTime = Date.parse('2026-11-23T10:00:00+08:00');
const dueTime = Date.parse('2026-11-24T09:00:00+08:00');
const provider = {
  appId, redirectUri:'http://127.0.0.1/api/auth/wps/callback', authorizationUrl:state => `https://fixture.invalid/authorize?state=${state}`,
  async exchangeCode(code) { return { accessToken:code, expiresIn:3600, tokenType:'bearer' }; },
  async fetchUser(id) { return { id, companyId, name:id === 'owner-account' ? '负责人' : '同名成员' }; },
};

async function fixture(t, automationTickMs = 0, config = {}) {
  const dataDir = await mkdtemp(path.join(await realpath(tmpdir()), 'wenshu-notifications-'));
  let currentTime = startTime;
  const options = { dataDir, wpsOAuthClient:provider, automationNow:() => currentTime, automationTickMs, ...config };
  let app = await createApp(options);
  t.after(async () => { await app.close(); await rm(dataDir, { recursive:true, force:true }); });

  async function request(route, { body, token, cookie, method = body === undefined ? 'GET' : 'POST' } = {}) {
    const response = await fetch(`http://127.0.0.1:${app.port}${route}`, { method, redirect:'manual', headers:{
      ...(body === undefined ? {} : { 'Content-Type':'application/json' }),
      ...(token ? { Authorization:`Bearer ${token}` } : {}), ...(cookie ? { Cookie:cookie } : {}),
    }, ...(body === undefined ? {} : { body:JSON.stringify(body) }) });
    const data = await response.json().catch(() => ({}));
    return { status:response.status, data, headers:response.headers };
  }

  async function login(id) {
    const start = await request('/api/auth/wps/start?returnTo=/wps-auth-complete.html');
    assert.equal(start.status, 302);
    const state = new URL(start.headers.get('location')).searchParams.get('state');
    const binding = start.headers.getSetCookie()[0].split(';')[0];
    const callback = await request(`/api/auth/wps/callback?state=${state}&code=${id}`, { cookie:binding });
    assert.equal(callback.status, 303);
    return callback.headers.getSetCookie().find(value => value.startsWith('lw_wps_identity=')).split(';')[0];
  }

  async function create(...resources) {
    const cookie = await login('owner-account');
    const created = await request('/api/projects', { cookie, body:{ name:'通知测试', accessMode:'wps', resources, wpsMembers:[
      { companyId, userId:'reader-account', role:'reader' }, { companyId, userId:'another-account', role:'editor' },
    ] } });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const { project, token, clientId } = created.data, base = `/api/projects/${project.id}`;
    return { project, token, clientId, cookie, base, route:base+'/smart-notifications', filename:projectRecordPath(dataDir, project.id) };
  }

  async function joinSession(base, id) {
    const cookie = await login(id);
    const joined = await request(base+'/join', { body:{}, cookie });
    assert.equal(joined.status, 200, JSON.stringify(joined.data));
    return joined.data;
  }

  async function connect(projectId, session) {
    const socket = new WebSocket(`ws://127.0.0.1:${app.port}/ws`);
    t.after(() => socket.terminate());
    function next(type, opId) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          socket.off('message', receive);
          reject(Error(`No ${type} for ${opId ?? 'connection'}`));
        }, 3000);
        function receive(raw) {
          const message = JSON.parse(raw);
          if (message.type !== type || opId !== undefined && message.opId !== opId) return;
          clearTimeout(timer);
          socket.off('message', receive);
          resolve(message);
        }
        socket.on('message', receive);
      });
    }
    await once(socket, 'open');
    const snapshot = next('snapshot');
    socket.send(JSON.stringify({ type:'hello', projectId, token:session.token, clientId:session.clientId }));
    return { socket, next, snapshot:await snapshot };
  }

  return { request, login, create, join:async (...args) => (await joinSession(...args)).token, joinSession, connect,
    setTime(value) { currentTime = value; }, tick:() => app.tickSmartNotifications(),
    async restart(config = {}) { await app.close(); app = await createApp({ ...options, ...config }); } };
}

function sourceResource(settings = []) {
  return { id:'tasks', name:'任务资料', type:'smartTable', smartTable:{ version:1, activeTableId:'work', tables:[{
    id:'work', title:'工作表', fields:[{ id:'title', title:'事项', type:'text' }, { id:'done', title:'完成', type:'checkbox' },
      { id:'deadline', title:'截止日期', type:'date' }, { id:'owners', title:'联系人', type:'contact', multipleContacts:true }, ...settings],
    records:[{id:'row',values:{ title:'合成任务', done:false, deadline:'2026-11-24', owners:[{id:contactId('reader-account'),name:'显示名'}] }}],
    views:[{id:'grid',title:'表格',type:'grid'}],
  }] } };
}

const rule = (id, trigger, extra = {}) => ({ id, title:id === 'legacy' ? '旧任务' : '测试提醒', type:'automation', automationSettings:{
  trigger, triggerFieldId:trigger === 'dueDate' ? 'deadline' : 'done', contactFieldId:'owners', ...extra,
} });

function completeTask(f, project, requestId = 'complete_task') {
  const before = project.project.resources[0].smartTable;
  const after = structuredClone(before);
  after.tables[0].records[0].values.done = true;
  return f.request(`/api/v1/projects/${project.project.id}/operations`, { token:project.token, body:{
    requestId, expectedRevision:0, ops:[{ kind:'resource:update', resourceId:'tasks', patch:{ smartTable:after }, expected:{ smartTable:before } }],
  } });
}

function contactSource() {
  const source = sourceResource();
  source.smartTable.tables[0].fields.find(field => field.id === 'owners').noticeNewContact = true;
  return source;
}

const person = userId => ({id:contactId(userId),name:'合成成员'});
const contactIntent = (recordId, ...userIds) => ({sourceId:'resource:tasks',tableId:'work',recordId,fieldId:'owners',recipientIds:userIds.map(contactId)});

function saveContacts(peer, opId, project, smartTable, contactReminders, type = 'update') {
  const result = peer.next(type, opId);
  peer.socket.send(JSON.stringify({type:'op',opId,baseRevision:project.revision,contactReminders,
    ops:[{kind:'resource:update',resourceId:'tasks',patch:{smartTable},expected:{smartTable:project.resources[0].smartTable}}] }));
  return result;
}

test('ordinary shared projects run saved change and due rules without WPS login', async t => {
  const f = await fixture(t, 0, { wpsOAuthClient:undefined });
  const resource = sourceResource([rule('change', 'checked', { enabled:true }),
    rule('due', 'dueDate', { enabled:true, executeTime:9 * 3600 })]);
  delete resource.smartTable.tables[0].fields.find(field => field.id === 'due').automationSettings.contactFieldId;
  delete resource.smartTable.tables[0].records[0].values.owners;
  const created = await f.request('/api/projects', { body:{ name:'普通提醒项目', password:'editor-test-password',
    readerPassword:'reader-test-password', resources:[resource] } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const project = created.data;
  const base = `/api/projects/${project.project.id}`;
  const route = `${base}/smart-notifications`;
  assert.equal((await f.request(route)).status, 401);
  const reader = await f.request(`${base}/join`, { body:{ role:'reader', password:'reader-test-password', nickname:'阅读者' } });
  assert.equal(reader.status, 200, JSON.stringify(reader.data));
  const token = reader.data.token;
  assert.deepEqual(await f.request(route, { token }).then(({ status, data }) => [status, data]), [200, { notices:[], unread:0 }]);
  const peer = await f.connect(project.project.id, reader.data);
  const refreshed = peer.next('smart-notifications-changed');
  const saved = await completeTask(f, project);
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.deepEqual(await refreshed, { type:'smart-notifications-changed' });
  f.setTime(dueTime);
  await f.tick();
  await f.tick();
  const inbox = await f.request(route, { token });
  assert.deepEqual(inbox.data.notices.map(({ trigger }) => trigger), ['dueDate', 'checked']);
  assert.equal(inbox.data.unread, 2);
  assert.equal((await f.request(`${route}/recipients`, { token:project.token })).status, 403);
  const read = await f.request(`${route}/read`, { token, body:{ ids:[inbox.data.notices[0].id] } });
  assert.equal(read.data.unread, 1);
  await f.restart();
  const rejoined = await f.request(`${base}/join`, { body:{ role:'reader', password:'reader-test-password', nickname:'阅读者' } });
  assert.deepEqual((await f.request(route, { token:rejoined.data.token })).data, read.data);
});

test('one multi-field rule delivers once to each project member across its selected contact columns', async t => {
  const cards = [];
  const messageProvider = {
    canSend: identity => identity?.appId === appId && identity?.companyId === companyId,
    async sendCard(input) { input.beforeSend(); cards.push(input.receiver.id); return { messageId: 'fixture_message' }; },
  };
  const f = await fixture(t, 0, { wpsMessageProvider: messageProvider });
  const resource = sourceResource([{ id: 'reviewers', title: '评审人', type: 'contact', multipleContacts: true },
    rule('multi', 'updated', { enabled: true, triggerFieldIds: ['done', 'deadline'], contactFieldIds: ['owners', 'reviewers'] })]);
  resource.smartTable.tables[0].records[0].values.reviewers = [person('reader-account'), person('another-account')];
  const project = await f.create(resource);
  await f.restart({ wpsNotificationProjectIds: [project.project.id], wpsMessageProvider: messageProvider });
  const token = await f.join(project.base, 'owner-account');
  const reader = await f.join(project.base, 'reader-account');
  const reviewer = await f.join(project.base, 'another-account');
  const before = project.project.resources[0].smartTable;
  const after = structuredClone(before);
  Object.assign(after.tables[0].records[0].values, { done: true, deadline: '2026-11-25' });
  const saved = await f.request(`/api/v1/projects/${project.project.id}/operations`, { token, body: {
    requestId: 'multi_field_reminder', expectedRevision: 0,
    ops: [{ kind: 'resource:update', resourceId: 'tasks', patch: { smartTable: after }, expected: { smartTable: before } }],
  } });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  await f.tick();
  assert.deepEqual(cards.sort(), ['another-account', 'reader-account']);
  for (const recipient of [reader, reviewer]) {
    const inbox = await f.request(project.route, { token: recipient });
    assert.equal(inbox.data.notices.length, 1);
    assert.equal(inbox.data.notices[0].fieldId, 'multi');
  }
});

test('an observed external change dispatches an opted-in WPS card without another scheduler interval', async t => {
  const wpsSource = { driveId:'drive', fileId:'notification_source' };
  const cards = [];
  let title = '合成来源初值', reads = 0;
  const f = await fixture(t, 10_000, {
    wpsOAuthClient:{ ...provider, cloudRelationsAuthorizationUrl:provider.authorizationUrl },
    wpsCloudRelationFiles:{}, wpsCloudDbsheet:{ read({ driveId, fileId }) {
      assert.deepEqual({ driveId, fileId }, wpsSource);
      reads++;
      const document = sourceResource().smartTable;
      document.tables[0].records[0].values.title = title;
      return { title:'合成来源表', document };
    } },
  });
  const source = sourceResource([
    { id:'cloud', title:'来源关联', type:'recordLink', recordLinkSettings:{ wpsSource, tableId:'work', multiple:true } },
    rule('external', 'updated', { triggerFieldId:'cloud', enabled:true }),
  ]);
  source.smartTable.tables[0].records[0].values.cloud = ['row'];
  const created = await f.create(source);
  await f.restart({ wpsNotificationProjectIds:[created.project.id], wpsMessageProvider:{
    canSend:identity => identity?.appId === appId && identity?.companyId === companyId,
    async sendCard(input) {
      input.beforeSend();
      const stored = JSON.parse(await readFile(created.filename, 'utf8')).smartNotifications;
      cards.push({ to:input.receiver.id, title:input.title, body:input.body, stored:stored.notices.length });
      return { messageId:'external_change_card' };
    },
  } });
  const reader = await f.join(created.base, 'reader-account');
  const cookie = await f.login('owner-account');
  const owner = await f.request(created.base + '/join', { cookie, body:{} });
  assert.equal(owner.status, 200);
  const start = await f.request('/api/auth/wps/cloud-relations/start', { cookie });
  assert.equal(start.status, 302);
  const state = new URL(start.headers.get('location')).searchParams.get('state');
  const binding = start.headers.getSetCookie()[0].split(';')[0];
  const authorized = await f.request(`/api/auth/wps/callback?state=${state}&code=owner-account`, { cookie:`${cookie}; ${binding}` });
  assert.equal(authorized.headers.get('location'), '/wps-auth-complete.html?flow=cloud-relations');
  const refresh = () => f.request(created.base + '/wps-cloud-relations/read', {
    token:owner.data.token, cookie, body:{ entries:[wpsSource] },
  });
  assert.equal((await refresh()).status, 200);
  assert.ok(reads > 0);
  assert.equal((await f.request(created.route, { token:reader })).data.unread, 0);

  f.setTime(startTime + 1000);
  title = '合成来源新值';
  assert.equal((await refresh()).status, 200);
  assert.equal((await f.request(created.route, { token:reader })).data.unread, 1);
  for (let attempt = 0; attempt < 50 && !cards.length; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  assert.deepEqual(cards, [{ to:'reader-account', title:'络简自动任务提醒',
    body:'你收到一条智能表格提醒，请在络简项目的通知收件箱查看。', stored:1 }]);
  assert.equal((await refresh()).status, 200);
  await f.tick();
  assert.equal(cards.length, 1);
});

test('opted-in WPS projects deliver task and contact notices once while preserving the local inbox', async t => {
  const cards = [];
  const messageProvider = {
    canSend:identity => identity?.appId === appId && identity?.companyId === companyId,
    async sendCard(input) {
      input.beforeSend();
      cards.push([input.actor.userId, input.receiver.id, input.title]);
      if (input.receiver.id === 'another-account') throw Object.assign(Error('simulated uncertain result'), { code:'WPS_MESSAGE_UNKNOWN' });
      return { messageId:'mock_message' };
    },
  };
  const f = await fixture(t, 0, { wpsMessageProvider:messageProvider });
  const resource = contactSource();
  resource.smartTable.tables[0].fields.push(rule('reminder','checked',{ enabled:true }));
  const optedIn = await f.create(resource);
  const localOnly = await f.create(resource);
  await f.restart({ wpsNotificationProjectIds:[optedIn.project.id], wpsMessageProvider:messageProvider });
  const owner = await f.joinSession(optedIn.base, 'owner-account');
  const peer = await f.connect(optedIn.project.id, owner);
  const smartTable = structuredClone(optedIn.project.resources[0].smartTable);
  smartTable.tables[0].records[0].values.done = true;
  smartTable.tables[0].records[0].values.owners.push(person('another-account'));
  const save = await saveContacts(peer, 'save_wps_reminders', optedIn.project, smartTable, [contactIntent('row', 'another-account')]);
  assert.equal(save.contactReminder.count, 1);
  const unlistedOwner = await f.join(localOnly.base, 'owner-account');
  assert.equal((await completeTask(f, { ...localOnly, token:unlistedOwner })).status, 200);
  const beforeDispatch = JSON.parse(await readFile(optedIn.filename, 'utf8'));
  assert.equal(beforeDispatch.smartNotifications.wpsDeliveries.length, 2);
  assert.equal(cards.length, 0);
  await f.restart({ wpsNotificationProjectIds:[optedIn.project.id], wpsMessageProvider:messageProvider });
  const reader = await f.join(optedIn.base, 'reader-account');
  await f.tick();
  assert.deepEqual(cards, [['owner-account', 'reader-account', '络简自动任务提醒'], ['owner-account', 'another-account', '络简自动任务提醒']]);
  assert.equal((await f.request(optedIn.route, { token:reader })).data.unread, 1);
  f.setTime(startTime + 5000);
  await f.tick();
  assert.deepEqual(cards.at(-1), ['owner-account', 'another-account', '络简联系人提醒']);
  assert.equal(cards.length, 3);
  await f.restart({ wpsNotificationProjectIds:[optedIn.project.id], wpsMessageProvider:messageProvider });
  await f.tick();
  assert.equal(cards.length, 3);
  const another = await f.join(optedIn.base, 'another-account');
  assert.equal((await f.request(optedIn.route, { token:another })).data.unread, 2);
});

test('WPS delivery checks current project access again immediately before posting', async t => {
  const attempted = Promise.withResolvers();
  const release = Promise.withResolvers();
  const sent = [];
  const messageProvider = {
    canSend:() => true,
    async sendCard(input) {
      attempted.resolve();
      await release.promise;
      input.beforeSend();
      sent.push(input.receiver.id);
    },
  };
  const f = await fixture(t);
  const project = await f.create(sourceResource([rule('reminder','dueDate',{ enabled:true, executeTime:9 * 3600 })]));
  await f.restart({ wpsNotificationProjectIds:[project.project.id], wpsMessageProvider:messageProvider });
  const cookie = await f.login('owner-account');
  const joined = await f.request(project.base+'/join', { cookie, body:{} });
  assert.equal(joined.status, 200);
  f.setTime(dueTime);
  const ticking = f.tick();
  try {
    await Promise.race([attempted.promise, ticking.then(() => assert.fail('No WPS attempt entered provider'))]);
    const changed = await f.request(project.base+'/access', { cookie, token:joined.data.token, method:'PUT', body:{
      expectedRevision:project.project.revision, accessMode:'wps', wpsMembers:[],
    } });
    assert.equal(changed.status, 200);
  } finally {
    release.resolve();
    await ticking;
  }
  assert.deepEqual(sent, []);
});

test('saving a postponed date records the previous deadline in the inbox and sends WPS only at the new deadline', async t => {
  const sent = [];
  const wpsMessageProvider = {
    canSend:() => true,
    async sendCard(input) {
      input.beforeSend();
      sent.push(input.receiver.id);
    },
  };
  const f = await fixture(t);
  const project = await f.create(sourceResource([rule('reminder','dueDate',{ enabled:true, executeTime:9 * 3600 })]));
  await f.restart({ wpsNotificationProjectIds:[project.project.id], wpsMessageProvider });
  const token = await f.join(project.base, 'owner-account');
  const reader = await f.join(project.base, 'reader-account');
  const before = project.project.resources[0].smartTable;
  const after = structuredClone(before);
  after.tables[0].records[0].values.deadline = '2026-11-25';
  f.setTime(dueTime + 1000);
  const saved = await f.request(`/api/v1/projects/${project.project.id}/operations`, { token, body:{
    requestId:'postpone_due_date', expectedRevision:project.project.revision,
    ops:[{ kind:'resource:update', resourceId:'tasks', expected:{ smartTable:before }, patch:{ smartTable:after } }],
  } });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  await f.tick();
  const inbox = () => f.request(project.route, { token:reader });
  assert.equal((await inbox()).data.unread, 1);
  assert.deepEqual(sent, []);

  f.setTime(dueTime + 24 * 60 * 60 * 1000);
  await f.tick();
  assert.equal((await inbox()).data.unread, 2);
  assert.deepEqual(sent, ['reader-account']);
});

test('WPS notification recipients and inboxes enforce member roles and mark only the caller’s notices read', async t => {
  const f = await fixture(t);
  const project = await f.create(sourceResource());
  const unverified = await f.request(project.route+'/recipients', { token:project.token });
  assert.deepEqual(unverified.data.contacts, [
    { id:contactId('owner-account'), name:'负责人' }, { id:contactId('reader-account'), name:'WPS 账号尾号 ount' },
    { id:contactId('another-account'), name:'WPS 账号尾号 ount' },
  ]);
  assert.doesNotMatch(JSON.stringify(unverified.data), /reader-account|another-account/);
  const reader = await f.join(project.base, 'reader-account');
  const another = await f.join(project.base, 'another-account');
  const contacts = await f.request(project.route+'/recipients', { token:project.token });
  assert.equal(contacts.status, 200);
  assert.deepEqual(contacts.data.contacts, [
    { id:contactId('owner-account'), name:'负责人' }, { id:contactId('reader-account'), name:'同名成员' },
    { id:contactId('another-account'), name:'同名成员' },
  ]);
  assert.equal((await f.request(project.route+'/recipients', { token:reader })).status, 403);
  assert.equal((await f.request(project.route)).status, 401);
  assert.deepEqual((await f.request(project.route, { token:another })).data, { notices:[], unread:0 });
  const before = project.project.resources[0].smartTable;
  const after = structuredClone(before);
  after.tables[0].fields.push(rule('legacy','checked'), rule('reminder','checked',{ enabled:true }));
  const setup = await f.request(`/api/v1/projects/${project.project.id}/operations`, { token:project.token, body:{ requestId:'setup_rules', expectedRevision:0,
    ops:[{ kind:'resource:update', resourceId:'tasks', patch:{smartTable:after}, expected:{smartTable:before} }] } });
  assert.equal(setup.status, 200, JSON.stringify(setup.data));
  assert.deepEqual((await f.request(project.route, { token:reader })).data, { notices:[], unread:0 });
  const changed = structuredClone(setup.data.project.resources[0].smartTable);
  changed.tables[0].records[0].values.done = true;
  const mutation = { token:project.token, body:{ requestId:'complete_task', expectedRevision:1, ops:[{ kind:'resource:update', resourceId:'tasks',
    patch:{smartTable:changed}, expected:{smartTable:setup.data.project.resources[0].smartTable} }] } };
  for (let tries=0; tries<2; tries++) {
    const saved = await f.request(`/api/v1/projects/${project.project.id}/operations`, mutation);
    assert.equal(saved.status, 200, JSON.stringify(saved.data));
  }
  const inbox = await f.request(project.route, { token:reader });
  assert.equal(inbox.data.unread, 1);
  assert.equal(inbox.data.notices.length, 1);
  const [notice] = inbox.data.notices;
  assert.deepEqual({ ...notice, id:undefined }, { id:undefined, sourceId:'resource:tasks', tableId:'work', recordId:'row', fieldId:'reminder',
    tableTitle:'工作表', fieldTitle:'测试提醒', recordTitle:'合成任务', trigger:'checked', createdAt:new Date(startTime).toISOString() });
  assert.deepEqual((await f.request(project.route+'/read', { token:another, body:{ids:[notice.id]} })).data, { notices:[], unread:0 });
  assert.equal((await f.request(project.route, { token:reader })).data.unread, 1);
  const read = { token:reader, body:{ids:[notice.id]} };
  const marked = await f.request(project.route+'/read', read);
  assert.equal(marked.data.unread, 0);
  assert.equal(marked.data.notices[0].readAt, new Date(startTime).toISOString());
  assert.deepEqual((await f.request(project.route+'/read', read)).data, marked.data);
  const access = await f.request(project.base+'/access', { token:project.token, cookie:project.cookie, method:'PUT',
    body:{ expectedRevision:2, accessMode:'wps', wpsMembers:[] } });
  assert.equal(access.status, 200);
  assert.equal((await f.request(project.route+'/read', read)).status, 401);
  assert.equal((await f.request(project.route, { token:reader })).status, 401);
});

test('an enabled due task survives restart and fires once when no browser or member session is open', async t => {
  const f = await fixture(t);
  const project = await f.create(sourceResource([rule('legacy','dueDate',{executeTime:9*3600})]));
  const api = `/api/v1/projects/${project.project.id}/operations`;
  const before = project.project.resources[0].smartTable;
  const after = structuredClone(before);
  after.tables[0].fields.push(rule('reminder','dueDate',{enabled:true,executeTime:9*3600}));
  const enabled = await f.request(api, { token:project.token, body:{ requestId:'enable_due', expectedRevision:0,
    ops:[{kind:'resource:update',resourceId:'tasks',patch:{smartTable:after},expected:{smartTable:before}}] } });
  assert.equal(enabled.status, 200, JSON.stringify(enabled.data));
  f.setTime(dueTime + 1000);
  await f.restart();
  await f.tick();
  await f.tick();
  const reader = await f.join(project.base, 'reader-account');
  const inbox = await f.request(project.route, { token:reader });
  assert.equal(inbox.status, 200);
  assert.deepEqual(inbox.data.notices.map(({ fieldId, trigger, createdAt }) => [fieldId, trigger, createdAt]),
    [['reminder','dueDate',new Date(dueTime).toISOString()]]);
  assert.equal(inbox.data.unread, 1);
  const record = JSON.parse(await readFile(project.filename, 'utf8'));
  assert.equal(record.project.revision, 1);
  assert.equal(Object.hasOwn(record.project, 'smartNotifications'), false);
  assert.equal(record.smartNotifications.notices.length, 1);
  assert.equal((await f.request(project.route+'/read', { token:reader, body:{ids:[inbox.data.notices[0].id]} })).status, 200);
  await f.restart();
  await f.tick();
  const resumed = await f.join(project.base, 'reader-account');
  const recovered = await f.request(project.route, { token:resumed });
  assert.equal(recovered.data.notices.length, 1);
  assert.equal(recovered.data.unread, 0);
});

test('only the initiating socket receives the number of distinct recipients added by a successful save', async t => {
  const f = await fixture(t);
  const source = sourceResource([
    rule('checked','checked',{enabled:true}), rule('changed','updated',{enabled:true}),
    rule('due','dueDate',{enabled:true,executeTime:9*3600}),
  ]);
  source.smartTable.tables[0].records[0].values.owners.push({id:contactId('another-account'),name:'同名成员'});
  const project = await f.create(source);
  const readerSession = await f.joinSession(project.base, 'reader-account');
  const owner = await f.connect(project.project.id, project), reader = await f.connect(project.project.id, readerSession);
  assert.equal(Object.hasOwn(reader.snapshot, 'smartNotificationRecipientCount'), false);

  function sendChange(opId, baseRevision, before, after) {
    owner.socket.send(JSON.stringify({ type:'op', opId, baseRevision,
      ops:[{kind:'resource:update',resourceId:'tasks',patch:{smartTable:after},expected:{smartTable:before}}] }));
  }

  const before = owner.snapshot.project.resources[0].smartTable, after = structuredClone(before);
  after.tables[0].records[0].values.done = true;
  const updates = Promise.all([owner.next('update','complete_ws'), reader.next('update','complete_ws')]);
  sendChange('complete_ws', 0, before, after);
  const [senderUpdate, peerUpdate] = await updates;
  assert.equal(senderUpdate.smartNotificationRecipientCount, 2);
  assert.equal(Object.hasOwn(peerUpdate, 'smartNotificationRecipientCount'), false);
  const durable = JSON.parse(await readFile(project.filename, 'utf8'));
  assert.equal(durable.project.revision, 1);
  assert.equal(durable.smartNotifications.notices.length, 4);
  assert.equal((await f.request(project.route, {token:readerSession.token})).data.unread, 2);

  const retried = owner.next('update','complete_ws');
  sendChange('complete_ws', 0, before, after);
  assert.equal(Object.hasOwn(await retried, 'smartNotificationRecipientCount'), false);

  f.setTime(dueTime);
  const committed = senderUpdate.project.resources[0].smartTable, unassigned = structuredClone(committed);
  Object.assign(unassigned.tables[0].records[0].values, { done:false, owners:[{id:contactId('outside-project'),name:'外部成员'}] });
  const nonDelivery = owner.next('update','outside_recipient');
  sendChange('outside_recipient', 1, committed, unassigned);
  assert.equal(Object.hasOwn(await nonDelivery, 'smartNotificationRecipientCount'), false);
  assert.equal((await f.request(project.route, {token:readerSession.token})).data.unread, 3);
});

test('committing a local statistic change writes one inbox notice and deduplicates the save', async t => {
  const f = await fixture(t);
  const source = sourceResource([
    { id: 'total', title: '合计', type: 'statistic', lookupSettings: {
      source: 'match', tableId: 'stock', targetFieldId: 'price', aggregation: 'Sum', rules: [],
    } },
    rule('valuation','updated',{ enabled: true, triggerFieldId: 'total' }),
  ]);
  source.smartTable.tables.push({ id: 'stock', title: '库存', fields: [
    { id: 'title', title: '物料', type: 'text' }, { id: 'price', title: '价格', type: 'number' },
  ], records: [{ id: 'item', values: { title: '物料甲', price: 12 } }],
  views: [{ id: 'grid', title: '表格', type: 'grid' }] });
  const project = await f.create(source);
  const reader = await f.join(project.base, 'reader-account');
  const inbox = async () => (await f.request(project.route, { token:reader })).data;
  assert.equal((await inbox()).unread, 0);

  const before = project.project.resources[0].smartTable, after = structuredClone(before);
  after.tables[1].records[0].values.price = 18;
  const save = (requestId, expectedRevision, baseline, next) => f.request(`/api/v1/projects/${project.project.id}/operations`, {
    token:project.token, body:{
      requestId, expectedRevision, ops:[{ kind:'resource:update', resourceId:'tasks',
        patch:{ smartTable:next }, expected:{ smartTable:baseline } }],
    },
  });
  const result = await save('change_price', project.project.revision, before, after);
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.equal(result.data.applied, true);
  const first = await inbox();
  assert.equal(first.unread, 1);
  assert.deepEqual(first.notices.map(({ tableId, recordId, fieldId }) => ({ tableId, recordId, fieldId })),
    [{ tableId:'work', recordId:'row', fieldId:'valuation' }]);

  const retry = await save('change_price', project.project.revision, before, after);
  assert.equal(retry.status, 200);
  assert.equal(retry.data.deduplicated, true);
  assert.deepEqual(await inbox(), first);

  const committed = result.data.project.resources[0].smartTable;
  const payload = structuredClone(committed);
  payload.tables[1].records[0].values.title = '物料甲新版';
  const unchangedStatistic = await save('rename_item', result.data.revision, committed, payload);
  assert.equal(unchangedStatistic.status, 200, JSON.stringify(unchangedStatistic.data));
  assert.equal(unchangedStatistic.data.applied, true);
  assert.deepEqual(await inbox(), first);
});

for (const mode of ['wps', 'ordinary']) test(`a confirmed change in a separate project document appears once in the inbox (${mode})`, async t => {
  const f = mode === 'wps' ? await fixture(t) : await fixture(t, 0, { wpsOAuthClient:undefined });
  const tasks = sourceResource([
    {id:'linked', title:'关联物料', type:'recordLink', recordLinkSettings:{sourceResourceId:'inventory', tableId:'stock', multiple:true}},
    {id:'total', title:'合计', type:'statistic', lookupSettings:{source:'relation', linkFieldId:'linked', targetFieldId:'price', aggregation:'Sum'}},
    rule('valuation', 'updated', {enabled:true, triggerFieldId:'total'}),
  ]);
  tasks.smartTable.tables[0].records[0].values.linked = ['item'];
  const inventory = {id:'inventory', name:'库存资料', type:'smartTable', smartTable:{version:1, activeTableId:'stock', tables:[{
    id:'stock', title:'库存', fields:[{id:'name', title:'物料', type:'text'}, {id:'price', title:'价格', type:'number'}],
    records:[{id:'item', values:{name:'物料甲', price:12}}], views:[{id:'grid',title:'表格',type:'grid'}],
  }]} };
  let project, reader;
  if (mode === 'wps') {
    project = await f.create(tasks, inventory);
    reader = await f.join(project.base, 'reader-account');
  } else {
    const created = await f.request('/api/projects', { body:{ name:'跨资料提醒', password:'editor-test-password',
      readerPassword:'reader-test-password', resources:[tasks, inventory] } });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const base = `/api/projects/${created.data.project.id}`;
    project = { ...created.data, route:`${base}/smart-notifications` };
    const joined = await f.request(`${base}/join`, { body:{ role:'reader', password:'reader-test-password', nickname:'阅读者' } });
    assert.equal(joined.status, 200, JSON.stringify(joined.data));
    reader = joined.data.token;
  }
  const inbox = async () => (await f.request(project.route, {token:reader})).data;
  const before = project.project.resources.find(item => item.id === 'inventory').smartTable;
  const next = structuredClone(before);
  next.tables[0].records[0].values.price = 18;
  const save = () => f.request(`/api/v1/projects/${project.project.id}/operations`, {token:project.token, body:{
    requestId:'outside_price', expectedRevision:project.project.revision,
    ops:[{kind:'resource:update', resourceId:'inventory', patch:{smartTable:next}, expected:{smartTable:before}}],
  }});
  assert.equal((await inbox()).unread, 0);
  const committed = await save();
  assert.equal(committed.status, 200, JSON.stringify(committed.data));
  assert.equal(committed.data.applied, true);
  const first = await inbox();
  assert.equal(first.unread, 1);
  assert.deepEqual(first.notices.map(({sourceId, tableId, recordId, fieldId, createdAt}) => ({sourceId, tableId, recordId, fieldId, createdAt})), [
    {sourceId:'resource:tasks', tableId:'work', recordId:'row', fieldId:'valuation', createdAt:new Date(startTime).toISOString()},
  ]);
  const retry = await save();
  assert.equal(retry.status, 200);
  assert.equal(retry.data.deduplicated, true);
  assert.deepEqual(await inbox(), first);
});

test('a guarded contact save groups only selected new project recipients and lets its issuer cancel without reverting assignments', async t => {
  const f = await fixture(t), project = await f.create(contactSource());
  const reader = await f.joinSession(project.base, 'reader-account');
  const outsiderEditor = await f.join(project.base, 'another-account');
  const owner = await f.connect(project.project.id, project), peer = await f.connect(project.project.id, reader);
  const before = owner.snapshot.project, document = structuredClone(before.resources[0].smartTable);
  document.tables[0].records[0].values.owners.push(person('another-account'), person('outside-project'));
  document.tables[0].records.push({id:'new',values:{title:'新增记录',owners:[person('reader-account')]}});
  const verified = await saveContacts(owner, 'invalid_intent', before, document, [{...contactIntent('row','another-account'),recipientIds:['forged']}], 'error');
  assert.equal(verified.code,'INVALID_CONTACT_REMINDERS');
  const peerUpdate = peer.next('update','manual_contacts');
  const intents = [contactIntent('row','reader-account','another-account','outside-project'), contactIntent('new','reader-account')];
  const saved = await saveContacts(owner, 'manual_contacts', before, document, intents);
  assert.match(saved.contactReminder?.batchId ?? '', /^cr_[a-f0-9]{32}$/);
  assert.deepEqual(saved.contactReminder, {batchId:saved.contactReminder.batchId,count:2,cancelUntil:startTime+5000});
  assert.equal(Object.hasOwn(await peerUpdate,'contactReminder'),false);
  assert.equal(Object.hasOwn(saved.project,'smartNotifications'),false);
  const pending = JSON.parse(await readFile(project.filename,'utf8'));
  assert.equal(pending.project.revision,1);
  assert.equal(pending.smartNotifications.pendingContacts.length,1);
  assert.deepEqual((await f.request(project.route,{token:reader.token})).data,{notices:[],unread:0});
  const repeat = await saveContacts(owner,'manual_contacts',before,document,intents);
  assert.equal(Object.hasOwn(repeat,'contactReminder'),false);
  const cancel = {batchId:saved.contactReminder.batchId};
  assert.equal((await f.request(project.route+'/cancel-contact',{token:outsiderEditor,body:cancel})).status,404);
  assert.equal((await f.request(project.route+'/cancel-contact',{token:reader.token,body:cancel})).status,403);
  const canceled = await f.request(project.route+'/cancel-contact',{token:project.token,body:cancel});
  assert.deepEqual([canceled.status,canceled.data],[200,{canceled:true}]);
  f.setTime(startTime+5000);
  await f.tick();
  const durable = JSON.parse(await readFile(project.filename,'utf8'));
  assert.deepEqual(durable.project,pending.project);
  assert.equal(durable.smartNotifications.pendingContacts?.length ?? 0,0);
  assert.deepEqual((await f.request(project.route,{token:reader.token})).data,{notices:[],unread:0});
});

test('pending contact reminders restart, verify assignments and deliver once at the deadline', async t => {
  const f = await fixture(t), project = await f.create(contactSource());
  const owner = await f.connect(project.project.id, project), before = owner.snapshot.project;
  const document = structuredClone(before.resources[0].smartTable);
  document.tables[0].records.push({id:'new',values:{title:'新增记录',owners:[person('reader-account'),person('another-account')]}});
  const saved = await saveContacts(owner,'stage_contact',before,document,[contactIntent('new','reader-account','another-account')]);
  assert.equal(saved.contactReminder?.count,2);
  const updated = structuredClone(saved.project.resources[0].smartTable);
  updated.tables[0].records[1].values.owners.pop();
  const removed = await saveContacts(owner,'remove_contact',saved.project,updated);
  assert.equal(Object.hasOwn(removed,'contactReminder'),false);
  await f.restart();
  const reader = await f.join(project.base,'reader-account'), editor = await f.join(project.base,'another-account');
  f.setTime(startTime+4999);
  await f.tick();
  assert.deepEqual((await f.request(project.route,{token:reader})).data,{notices:[],unread:0});
  f.setTime(startTime+5000);
  await f.tick();
  await f.tick();
  const inbox = (await f.request(project.route,{token:reader})).data;
  assert.equal(inbox.unread,1);
  assert.deepEqual(inbox.notices.map(({trigger,recordTitle,createdAt})=>[trigger,recordTitle,createdAt]),
    [['contactAdded','新增记录',new Date(startTime+5000).toISOString()]]);
  assert.deepEqual((await f.request(project.route,{token:editor})).data,{notices:[],unread:0});
  const rejoined = await f.join(project.base,'owner-account');
  assert.equal((await f.request(project.route+'/cancel-contact',{token:rejoined,body:{batchId:saved.contactReminder.batchId}})).status,404);
});

test('contact reminder recovery is private to the originating client and stops at cancellation or expiration', async t => {
  const f = await fixture(t), project = await f.create(contactSource());
  const editorSession = await f.joinSession(project.base,'another-account');
  const secondOwnerSession = await f.joinSession(project.base,'owner-account');
  const owner = await f.connect(project.project.id,project), editor = await f.connect(project.project.id,editorSession);
  const before = owner.snapshot.project, document = structuredClone(before.resources[0].smartTable);
  document.tables[0].records[0].values.owners.push(person('another-account'));
  document.tables[0].records.push({id:'prunable',values:{title:'临时分配',owners:[person('reader-account')]}});
  const peerUpdate = editor.next('update','recover_contact');
  const saved = await saveContacts(owner,'recover_contact',before,document,[contactIntent('row','another-account'),contactIntent('prunable','reader-account')]);
  assert.equal(saved.contactReminder?.count,2);
  const peer = await peerUpdate;
  assert.equal(Object.hasOwn(peer,'contactReminderReceipts'),false);
  assert.equal(Object.hasOwn(peer,'contactReminder'),false);
  assert.equal(Object.hasOwn((await f.connect(project.project.id,editorSession)).snapshot,'contactReminderReceipts'),false);
  assert.equal(Object.hasOwn((await f.connect(project.project.id,secondOwnerSession)).snapshot,'contactReminderReceipts'),false);
  const prunedDocument = structuredClone(saved.project.resources[0].smartTable);
  prunedDocument.tables[0].records.pop();
  const pruned = await saveContacts(owner,'prune_contact',saved.project,prunedDocument);
  const resumed = await f.connect(project.project.id,project);
  assert.deepEqual(resumed.snapshot.contactReminderReceipts,[{opId:'recover_contact',...saved.contactReminder,count:1}]);
  assert.equal(Object.hasOwn(resumed.snapshot.project,'contactReminderReceipts'),false);
  assert.equal(Object.hasOwn(resumed.snapshot.project,'smartNotifications'),false);
  assert.ok(resumed.snapshot.recentOpIds.includes('recover_contact'));

  const cancel = await f.request(project.route+'/cancel-contact',{token:project.token,body:{batchId:saved.contactReminder.batchId}});
  assert.equal(cancel.status,200);
  const afterCancel = await f.connect(project.project.id,project);
  assert.equal(Object.hasOwn(afterCancel.snapshot,'contactReminderReceipts'),false);

  const nextDocument = structuredClone(pruned.project.resources[0].smartTable);
  nextDocument.tables[0].records.push({id:'new',values:{title:'等待到期',owners:[person('reader-account')]}});
  const next = await saveContacts(afterCancel,'expire_contact',pruned.project,nextDocument,[contactIntent('new','reader-account')]);
  assert.equal(next.contactReminder?.count,1);
  f.setTime(next.contactReminder.cancelUntil);
  const expired = await f.connect(project.project.id,project);
  assert.equal(Object.hasOwn(expired.snapshot,'contactReminderReceipts'),false);
  const durable = JSON.parse(await readFile(project.filename,'utf8'));
  assert.equal(durable.smartNotifications.pendingContacts[0].batchId,next.contactReminder.batchId);
});

test('explicit selections can notify in the save that enables or adds a contact field', async t => {
  const f = await fixture(t), project = await f.create(sourceResource());
  const owner = await f.connect(project.project.id,project), before = owner.snapshot.project;
  const document = structuredClone(before.resources[0].smartTable);
  const table = document.tables[0];
  table.fields.find(field=>field.id==='owners').noticeNewContact = true;
  table.fields.push({id:'reviewers',title:'审核人',type:'contact',noticeNewContact:true});
  table.records[0].values.owners.push(person('another-account'));
  table.records[0].values.reviewers = [person('reader-account')];
  const saved = await saveContacts(owner,'new_field_contact',before,document,[
    contactIntent('row','reader-account','another-account'),
    {...contactIntent('row','reader-account'),fieldId:'reviewers'},
  ]);
  assert.equal(saved.contactReminder?.count,2);
  const durable = JSON.parse(await readFile(project.filename,'utf8'));
  assert.deepEqual(durable.smartNotifications.pendingContacts[0].targets.map(({fieldId,recipientIds})=>[fieldId,recipientIds]),
    [['owners',[contactId('another-account')]],['reviewers',[contactId('reader-account')]]]);
});

test('revoking a pending contact recipient prunes it while preserving the rest of the batch', async t => {
  const f = await fixture(t), project = await f.create(contactSource());
  const owner = await f.connect(project.project.id, project), before = owner.snapshot.project;
  const reader = await f.join(project.base,'reader-account');
  const document = structuredClone(before.resources[0].smartTable);
  document.tables[0].records.push({id:'new',values:{title:'权限测试',owners:[person('reader-account'),person('another-account')]}});
  const saved = await saveContacts(owner,'acl_contact',before,document,[contactIntent('new','reader-account','another-account')]);
  assert.equal(saved.contactReminder?.count,2);
  const access = await f.request(project.base+'/access',{token:project.token,cookie:project.cookie,method:'PUT',
    body:{expectedRevision:1,accessMode:'wps',wpsMembers:[{companyId,userId:'another-account',role:'editor'}]}});
  assert.equal(access.status,200,JSON.stringify(access.data));
  const pending = JSON.parse(await readFile(project.filename,'utf8'));
  assert.deepEqual(pending.smartNotifications.pendingContacts[0].targets[0].recipientIds,[contactId('another-account')]);
  assert.equal((await f.request(project.route,{token:reader})).status,401);
  f.setTime(startTime+5000);
  await f.tick();
  const editor = await f.join(project.base,'another-account');
  assert.equal((await f.request(project.route,{token:editor})).data.unread,1);
  const delivered = JSON.parse(await readFile(project.filename,'utf8'));
  assert.deepEqual(delivered.smartNotifications.notices.map(item=>item.recipientId),[contactId('another-account')]);
});

test('a failed contact save cannot stage a reminder or acknowledge an undo window', async t => {
  const f = await fixture(t), project = await f.create(contactSource());
  const owner = await f.connect(project.project.id,project), before = owner.snapshot.project;
  const document = structuredClone(before.resources[0].smartTable);
  document.tables[0].records[0].values.owners.push(person('another-account'));
  const rename = fs.rename;
  fs.rename = async (from,to) => {
    if (String(to) === project.filename) throw Object.assign(Error('fixture contact disk failure'),{code:'EIO'});
    return rename(from,to);
  };
  syncBuiltinESMExports();
  try {
    const result = await saveContacts(owner,'failed_contact',before,document,[contactIntent('row','another-account')],'error');
    assert.equal(result.code,'STORAGE_ERROR');
    assert.equal(Object.hasOwn(result,'contactReminder'),false);
  } finally { fs.rename=rename; syncBuiltinESMExports(); }
  const durable = JSON.parse(await readFile(project.filename,'utf8'));
  assert.deepEqual(durable.project,before);
  assert.equal(durable.smartNotifications,undefined);
});

test('a pending contact reminder wakes the production timer ahead of the normal 30-second poll', {timeout:12000}, async t => {
  const f = await fixture(t,30000), project = await f.create(contactSource());
  const owner = await f.connect(project.project.id,project), before = owner.snapshot.project;
  const document = structuredClone(before.resources[0].smartTable);
  document.tables[0].records[0].values.owners.push(person('another-account'));
  const saved = await saveContacts(owner,'wake_contact',before,document,[contactIntent('row','another-account')]);
  assert.equal(saved.contactReminder?.count,1);
  f.setTime(startTime+5000);
  const deadline = Date.now()+9000;
  let durable;
  do {
    durable=JSON.parse(await readFile(project.filename,'utf8'));
    if (durable.smartNotifications?.notices.length) break;
    await new Promise(resolve=>setTimeout(resolve,50));
  } while (Date.now()<deadline);
  assert.deepEqual(durable.smartNotifications.notices.map(item=>item.trigger),['contactAdded']);
});

test('a failed source save cannot publish a notification or a partially changed project', async t => {
  const f = await fixture(t);
  const project = await f.create(sourceResource([rule('reminder','checked',{enabled:true})]));
  const reader = await f.join(project.base, 'reader-account');
  const rename = fs.rename;
  fs.rename = async (from, to) => {
    if (String(to) === project.filename) throw Object.assign(Error('fixture disk failure'), { code:'EIO' });
    return rename(from, to);
  };
  syncBuiltinESMExports();
  try { assert.equal((await completeTask(f, project)).status, 503); }
  finally { fs.rename = rename; syncBuiltinESMExports(); }
  const record = JSON.parse(await readFile(project.filename, 'utf8'));
  assert.equal(record.project.revision, 0);
  assert.equal(record.project.resources[0].smartTable.tables[0].records[0].values.done,false);
  assert.deepEqual((await f.request(project.route, { token:reader })).data,{notices:[],unread:0});
});

test('the periodic scheduler delivers enabled due tasks and leaves legacy-only projects untouched', async t => {
  const f = await fixture(t, 20);
  const active = await f.create(sourceResource([rule('reminder','dueDate',{enabled:true,executeTime:9*3600})]));
  const legacy = await f.create(sourceResource([rule('legacy','dueDate',{executeTime:9*3600})]));
  const untouched = await readFile(legacy.filename, 'utf8');
  await f.request('/api/auth/wps/logout', { cookie:active.cookie, body:{} });
  await f.request('/api/auth/wps/logout', { cookie:legacy.cookie, body:{} });
  f.setTime(dueTime + 1000);
  let written;
  for (let attempt=0; attempt<60; attempt++) {
    written = JSON.parse(await readFile(active.filename, 'utf8'));
    if (written.smartNotifications?.notices.length) break;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  assert.equal(written.smartNotifications?.notices.length, 1);
  assert.equal(written.project.revision, 0);
  assert.equal(await readFile(legacy.filename, 'utf8'), untouched);
});

test('the inbox delivers true empty conditions and skips unavailable conditions on save and at due time', async t => {
  const f = await fixture(t);
  const empty = fieldId => [{ fieldId, operator: 'empty' }];
  const resource = sourceResource([
    { id:'foreign', title:'外部资料', type:'recordLink', recordLinkSettings:{
      sourceResourceId:'remote', tableId:'catalog', multiple:true,
    } },
    { id:'outside', title:'外部数据', type:'lookup', lookupSettings:{
      source:'relation', linkFieldId:'foreign', targetFieldId:'name', aggregation:'Origin',
    } },
    { id:'note', title:'本表备注', type:'text' },
    rule('due_external', 'dueDate', { enabled:true, executeTime:9*3600, conditions:empty('outside') }),
    rule('due_local', 'dueDate', { enabled:true, executeTime:9*3600, conditions:empty('note') }),
    rule('updated_external', 'updated', { enabled:true, conditions:empty('outside') }),
    rule('updated_local', 'updated', { enabled:true, conditions:empty('note') }),
  ]);
  resource.smartTable.tables[0].records[0].values.foreign = ['item'];
  const project = await f.create(resource);
  const reader = await f.join(project.base, 'reader-account');
  const inbox = async () => (await f.request(project.route, { token:reader })).data;
  assert.equal((await completeTask(f, project)).status, 200);
  assert.deepEqual((await inbox()).notices.map(item => item.fieldId), ['updated_local']);
  f.setTime(dueTime);
  await f.tick();
  const notices = await inbox();
  assert.equal(notices.unread, 2);
  assert.deepEqual(notices.notices.map(item => item.fieldId), ['due_local', 'updated_local']);
  await f.tick();
  assert.deepEqual(await inbox(), notices);
});

test('a failed notification-only write preserves the inbox and can be retried without duplicates', async t => {
  const f = await fixture(t);
  const project = await f.create(sourceResource([rule('reminder','dueDate',{enabled:true,executeTime:9*3600})]));
  const reader = await f.join(project.base, 'reader-account');
  const originalRecord = await readFile(project.filename, 'utf8');
  let fail = true;
  const rename = fs.rename;
  fs.rename = async (from, to) => {
    if (fail && String(to) === project.filename) throw Object.assign(Error('fixture notification disk failure'), { code:'EIO' });
    return rename(from, to);
  };
  syncBuiltinESMExports();
  try {
    f.setTime(dueTime + 1000);
    await f.tick();
    assert.equal(await readFile(project.filename, 'utf8'), originalRecord);
    assert.deepEqual((await f.request(project.route, { token:reader })).data, { notices:[], unread:0 });
    fail = false;
    await f.tick();
    await f.tick();
    const inbox = await f.request(project.route, { token:reader });
    assert.equal(inbox.data.unread, 1);
    assert.equal(inbox.data.notices.length, 1);
    const read = { token:reader, body:{ids:[inbox.data.notices[0].id]} };
    fail = true;
    assert.equal((await f.request(project.route+'/read', read)).status, 503);
    assert.equal((await f.request(project.route, { token:reader })).data.unread, 1);
    fail = false;
    assert.equal((await f.request(project.route+'/read', read)).data.unread, 0);
  } finally { fs.rename = rename; syncBuiltinESMExports(); }
});
