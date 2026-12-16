import {fixtureGrants} from './helpers/wps-access-fixture.js';
import test from 'node:test';
import {createHash,randomBytes} from 'node:crypto';
import assert from 'node:assert/strict';
import fs, { mkdtemp, readdir, readFile, realpath, rm } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { once } from 'node:events';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {projectRecordPath, projectMediaPath} from '../server/project-paths.js';
import WebSocket from 'ws';
import { createApp } from '../server/app.js';
import { openPortableZip } from '../public/core/portable-archive.js';
import { createResource } from '../public/core/resources.js';
import { applySmartDocumentOperations } from '../public/core/smart-document.js';

const target = { resourceId:'tasks', tableId:'1-tasks', viewId:'2-intake' };
const adminPath = projectId => `/api/projects/${projectId}/smart-form-publication`;
const formPath = (projectId, shareId) => `/api/smart-forms/${projectId}/${shareId}`;
const provider = {
  appId:'forms_test', redirectUri:'http://127.0.0.1/api/auth/wps/callback',
  authorizationUrl:state => `https://example.invalid/authorize?state=${state}`,
  async exchangeCode(code) { return { accessToken:code, expiresIn:3600 }; },
  async fetchUser(id) { return { id, companyId:id === 'other-company' ? 'elsewhere' : 'company', name:`验证账号 ${id}` }; },
};

async function fixture(t, { aiTrustedProxies, wps = false, relations = false, attachments = false, signature = false, rating = false } = {}) {
  const grants=fixtureGrants();
  const dataDir = await mkdtemp(path.join(await realpath(tmpdir()), 'wenshu-smart-form-'));
  let now = Date.parse('2026-11-24T05:00:00.000Z');
  const opts = { ...grants.options, aiTrustedProxies, dataDir, wpsOAuthClient:wps ? provider : null, automationNow:() => now, automationTickMs:0 };
  let app = await createApp(opts);
  t.after(async () => { await app.close(); await rm(dataDir, { recursive:true, force:true }); });
  async function request(route, { body, token, cookie, contentType, headers, method = body === undefined ? 'GET' : 'POST' } = {}) {
    if(route==='/api/projects')body=grants.seed(body);
    const response = await fetch(`http://127.0.0.1:${app.port}${route}`, { method, redirect:'manual', headers:{
      ...(body === undefined ? {} : { 'Content-Type':contentType ?? 'application/json' }),
      ...headers, ...(token ? { Authorization:`Bearer ${token}` } : {}), ...(cookie ? { Cookie:cookie } : {}),
    }, ...(body === undefined ? {} : { body:contentType ? body : JSON.stringify(body) }) });
    return { status:response.status, data:await response.json().catch(() => null), headers:response.headers };
  }
  async function login(userId) {
    const opened = await request('/api/auth/wps/start');
    assert.equal(opened.status, 302);
    const state = new URL(opened.headers.get('location')).searchParams.get('state');
    const authorized = await request(`/api/auth/wps/callback?state=${state}&code=${userId}`, {
      cookie:opened.headers.getSetCookie()[0].split(';')[0],
    });
    return authorized.headers.getSetCookie().find(value => value.startsWith('lw_wps_identity=')).split(';')[0];
  }
  const resource = createResource('smartTable', { id:target.resourceId, name:'工单数据' });
  resource.smartTable.activeTableId = target.tableId;
  resource.smartTable.tables[0].id = target.tableId;
  resource.smartTable = applySmartDocumentOperations(resource.smartTable, [
    { type:'field:update', tableId:target.tableId, fieldId:'field_1', patch:{ title:'标题', required:true } },
    { type:'field:add', tableId:target.tableId, field:{ id:'secret', title:'内部备注', type:'text' } },
    { type:'field:add', tableId:target.tableId, field:{ id:'1-number', title:'数量', type:'number' } },
    { type:'view:add', tableId:target.tableId, view:{ id:target.viewId, title:'公开收集', type:'form', options:{ hiddenFieldIds:['secret'] } } },
    { type:'record:add', tableId:target.tableId, record:{ id:'existing', values:{ field_1:'原有记录', secret:'敏感样本' } } },
  ]);
  if (attachments) resource.smartTable = applySmartDocumentOperations(resource.smartTable, [
    { type:'field:add', tableId:target.tableId, field:{ id:'photos', title:'现场照片', type:'attachment' } },
    { type:'field:add', tableId:target.tableId, field:{ id:'camera', title:'现场拍照', type:'attachment',
      attachmentSettings:{ display:'thumbnail', cameraOnly:true } } },
  ]);
  if (signature) resource.smartTable = applySmartDocumentOperations(resource.smartTable, [
    { type:'field:add', tableId:target.tableId, field:{ id:'signoff', title:'签名确认', type:'signature' } },
  ]);
  if (rating) resource.smartTable = applySmartDocumentOperations(resource.smartTable, [
    { type:'field:add', tableId:target.tableId, field:{ id:'score', title:'服务评分', type:'rating', ratingMaximum:3 } },
  ]);
  if (relations) resource.smartTable = applySmartDocumentOperations(resource.smartTable, [
    { type:'table:add', table:{ id:'stock', title:'内部库存', fields:[
      { id:'label', title:'名称', type:'text' }, { id:'sku', title:'编码', type:'barcode' },
      { id:'ready', title:'在库', type:'checkbox' }, { id:'qty', title:'存量', type:'number' },
      { id:'calculated', title:'库存公式', type:'formula', formula:'[@qty]*2' },
      { id:'private_value', title:'未授权内容', type:'text' },
    ], records:[
      { id:'private_record_one', values:{ label:'轴承', sku:'SKU-001', ready:false, qty:21, private_value:'不公开' } },
      { id:'private_record_two', values:{ label:'隐藏结果', sku:'SKU-001', ready:false, qty:100, private_value:'另一条' } },
    ], views:[{ id:'available', title:'内部范围', type:'grid', options:{ filters:[{ fieldId:'qty', operator:'lt', value:100 }] } }] } },
    { type:'field:add', tableId:target.tableId, field:{ id:'code', title:'物料编码', type:'barcode' } },
    { type:'field:add', tableId:target.tableId, field:{ id:'check', title:'在库', type:'checkbox' } },
    { type:'field:add', tableId:target.tableId, field:{ id:'item', title:'匹配物料', type:'recordLink', recordLinkSettings:{
      tableId:'stock', viewId:'available', multiple:true, mode:'automatic', rules:[
        { currentFieldId:'code', targetFieldId:'sku' }, { currentFieldId:'check', targetFieldId:'ready' },
      ],
    } } },
    { type:'field:add', tableId:target.tableId, field:{ id:'name_out', title:'物料名称', type:'lookup', lookupSettings:{
      source:'relation', linkFieldId:'item', targetFieldId:'label', aggregation:'ToString',
    } } },
    { type:'field:add', tableId:target.tableId, field:{ id:'qty_out', title:'库存数量', type:'statistic', lookupSettings:{
      source:'relation', linkFieldId:'item', targetFieldId:'calculated', aggregation:'Sum',
    } } },
    { type:'field:add', tableId:target.tableId, field:{ id:'scan_only', title:'仅扫码', type:'barcode', barcodeScanOnly:true } },
    { type:'field:add', tableId:target.tableId, field:{ id:'picked', title:'手选物料', type:'recordLink', recordLinkSettings:{
      tableId:'stock', multiple:false, viewId:'available', displayFieldIds:['label', 'qty'],
    } } },
  ]);
  const ownerCookie = wps ? await login('owner') : undefined;
  const access = wps ? { accessMode:'wps', wpsMembers:[
    { companyId:'company', userId:'reader', role:'reader' }, { companyId:'company', userId:'editor', role:'editor' },
  ] } : { password:'editor-password', readerPassword:'reader-password' };
  const created = await request('/api/projects', { body:{ name:'测试工程', resources:[resource], ...access }, cookie:ownerCookie });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const { project, token } = created.data;
  const base = `/api/projects/${project.id}`;
  const admin = (action, options = {}, session = token) => request(adminPath(project.id), { token:session, body:{ ...target, action, ...options } });
  const join = (cookie, role = 'reader') => request(`${base}/join`, { cookie, body:wps ? {} : { password:`${role}-password`, role } });
  async function watch(session) {
    const socket = new WebSocket(`ws://127.0.0.1:${app.port}/ws`);
    t.after(() => socket.terminate());
    function next(type) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          socket.off('message', onMessage);
          reject(Error(`Expected ${type} message`));
        }, 3000);
        function onMessage(raw) {
          const message = JSON.parse(raw);
          if (message.type !== type) return;
          clearTimeout(timer);
          socket.off('message', onMessage);
          resolve(message);
        }
        socket.on('message', onMessage);
      });
    }
    await once(socket, 'open');
    const snapshot = next('snapshot');
    socket.send(JSON.stringify({ type:'hello', projectId:project.id, token:session.token, clientId:session.clientId }));
    await snapshot;
    return next;
  }
  async function exportProject() {
    const response = await fetch(`http://127.0.0.1:${app.port}${base}/export`, { headers:{ Authorization:`Bearer ${token}` } });
    assert.equal(response.status, 200);
    const archive = await openPortableZip(await response.blob());
    return (await archive.read('project.json')).text();
  }
  const monitor = async () => (await request('/api/local-runtime', { headers:{
    'X-Luojian-Local-Monitor':'1', 'X-Luojian-Monitor-Key':grants.options.monitorKey,
  } })).data.activity;
  return { monitor, updateGrants:(id,members)=>grants.update(app,id,members),request, login, project, token, base, admin, join, ownerCookie, watch, exportProject,dataDir,
    get origin() { return `http://127.0.0.1:${app.port}`; },
    filename:projectRecordPath(dataDir, project.id), assetDir:projectMediaPath(dataDir, project.id),
    setNow(value) { now = Date.parse(value); },
    async restart() { await app.close(); app = await createApp(opts); },
  };
}

function submission(schemaRevision, requestId, values = { field_1:'填报结果' }) {
  return { schemaRevision, requestId, values };
}

test('sharing a manual association requires current approval and bounds candidate access to the form', async t => {
  const f = await fixture(t, { relations:true });
  const status = await f.admin('status');
  assert.deepEqual(status.data.linkOptions, [{ id:'picked', sourceTableTitle:'内部库存', sourceViewTitle:'内部范围',
    columnTitles:['名称', '存量'], inputIds:[] }]);
  const settings = { audience:'anyone', questionIds:['field_1', 'picked'], requiredIds:['picked'] };
  const noApproval = await f.admin('publish', settings);
  assert.equal(noApproval.status, 409);
  const stale = await f.admin('publish', { ...settings, expectedLinksConfigRevision:'0'.repeat(64) });
  assert.equal(stale.status, 409);
  const published = await f.admin('publish', { ...settings, expectedLinksConfigRevision:status.data.linksConfigRevision });
  assert.equal(published.status, 200, JSON.stringify(published.data));
  const route = formPath(f.project.id, published.data.shareId);
  const loaded = await f.request(route);
  assert.equal(loaded.status, 200);
  assert.doesNotMatch(JSON.stringify(loaded.data), /不公开|private_record|内部范围/u);
  const values = { schemaRevision:loaded.data.schemaRevision, questionId:'picked', values:{} };
  assert.equal((await f.request(`${route}/preview`, { body:{ ...values, questionId:'item' } })).status, 422);
  assert.equal((await f.request(`${route}/preview`, { body:{ ...values, values:{ secret:'probe' } } })).status, 422);
  await f.restart();
  const candidates = await f.request(`${route}/preview`, { body:values });
  assert.equal(candidates.status, 200, JSON.stringify(candidates.data));
  assert.deepEqual(candidates.data.candidates, {
    fields:[{ id:'label', title:'名称', type:'text' }, { id:'qty', title:'存量', type:'number' }],
    records:[{ id:'private_record_one', values:{ label:'轴承', qty:21 } }],
  });
  const submit = (requestId, pick) => f.request(`${route}/submissions`, {
    body:submission(values.schemaRevision, requestId, { field_1:'表单选择', picked:[pick] }),
  });
  assert.equal((await submit('reject', 'private_record_two')).status, 422);
  assert.equal((await submit('valid', 'private_record_one')).status, 200);
  assert.equal((await submit('valid', 'private_record_one')).status, 200);
  const saved = JSON.parse(await readFile(f.filename, 'utf8'));
  assert.equal(saved.smartFormPublications[0].receipts.length, 1);
  const rows = saved.project.resources[0].smartTable.tables[0].records;
  assert.deepEqual(rows.at(-1).values.picked, ['private_record_one']);
});

test('project forms stop returning manual candidates when the displayed source columns change', async t => {
  const f = await fixture(t, { relations:true });
  const manager = (await f.admin('status')).data;
  const settings = { audience:'project', questionIds:['field_1', 'picked'], expectedLinksConfigRevision:manager.linksConfigRevision };
  const published = await f.admin('publish', settings);
  assert.equal(published.status, 200);
  const route = formPath(f.project.id, published.data.shareId);
  const reader = await f.join();
  const ticket = await f.admin('ticket', {}, reader.data.token);
  const auth = { token:ticket.data.fillTicket, cookie:ticket.headers.getSetCookie()[0].split(';')[0] };
  const preview = async schema => {
    const body = { schemaRevision:schema.data.schemaRevision, questionId:'picked', values:{} };
    assert.equal((await f.request(`${route}/preview`, { body })).status, 401);
    return f.request(`${route}/preview`, { ...auth, body });
  };
  const original = await f.request(route, auth);
  assert.equal(original.status, 200);
  assert.doesNotMatch(JSON.stringify(await preview(original)), /未授权内容|不公开/u);
  assert.equal((await f.admin('publish', { ...settings, audience:'anyone', expectedLinksConfigRevision:undefined })).status, 409);

  const previous = f.project.resources[0].smartTable;
  const field = previous.tables.find(item => item.id === target.tableId).fields.find(item => item.id === 'picked');
  const smartTable = applySmartDocumentOperations(previous, [{ type:'field:update', tableId:target.tableId,
    fieldId:'picked', patch:{ recordLinkSettings:{ ...field.recordLinkSettings, displayFieldIds:['label','private_value'] } },
  }]);
  const mutation = await f.request(`/api/v1/projects/${f.project.id}/operations`, { token:f.token, body:{
    requestId:'retargeted_manual_link', expectedRevision:f.project.revision, ops:[{ kind:'resource:update', resourceId:target.resourceId,
      patch:{ smartTable }, expected:{ smartTable:previous } }],
  } });
  assert.equal(mutation.status, 200, JSON.stringify(mutation.data));
  const unavailable = await preview(original);
  assert.equal(unavailable.status, 409);
  assert.equal(unavailable.data.code, 'FORM_LINKS_REQUIRE_APPROVAL');
  assert.doesNotMatch(JSON.stringify(unavailable.data), /未授权内容|不公开/u);
  const review = await f.admin('status');
  assert.equal(review.data.linksRequireApproval, true);
  assert.equal((await f.admin('publish', settings)).status, 409);
  const revised = await f.admin('publish', { ...settings, expectedLinksConfigRevision:review.data.linksConfigRevision });
  assert.equal(revised.status, 200);
  assert.equal(revised.data.shareId, published.data.shareId);
  const current = await f.request(route, auth);
  assert.notEqual(current.data.schemaRevision, original.data.schemaRevision);
  assert.equal((await preview(current)).data.candidates.records[0].values.private_value, '不公开');
  const disabled = await f.admin('disable');
  assert.equal(disabled.status, 200);
  assert.deepEqual(disabled.data.linkOptions, review.data.linkOptions);
  assert.equal((await f.request(`${route}/preview`, { ...auth,
    body:{ schemaRevision:current.data.schemaRevision, questionId:'picked', values:{} } })).status, 404);
});

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jhioAAAAASUVORK5CYII=', 'base64');
const photo = { questionId:'photos', name:'现场.png', mime:'image/png', bytes:png };
const binaryFormType = 'application/vnd.wenshu.smart-form-submission';

test('upgrading a published location question pauses submissions until reviewed', async t => {
  const h = await fixture(t);
  const published = await h.admin('publish', { audience:'anyone', questionIds:['field_1'] });
  assert.equal(published.status, 200);
  const route = formPath(h.project.id, published.data.shareId);
  assert.equal((await h.request(route)).status, 200);

  const record = JSON.parse(await readFile(h.filename, 'utf8'));
  const table = record.project.resources.find(resource => resource.id === target.resourceId).smartTable.tables[0];
  table.fields[0].type = 'location';
  table.records[0].values.field_1 = { latitude:31.2, longitude:121.4, address:'合成地点' };
  await fs.writeFile(h.filename, JSON.stringify(record));
  await h.restart();

  const paused = await h.request(route);
  assert.equal(paused.status, 409);
  assert.equal(paused.data.code, 'FORM_PAUSED');
  const session = await h.join(undefined, 'editor');
  assert.equal(session.status, 200);
  const status = await h.admin('status', {}, session.data.token);
  assert.equal(status.data.paused, true);
  assert.equal(status.data.shareId, published.data.shareId);
  const reopened = await h.admin('publish', { audience:'anyone', paused:false, questionIds:['field_1'] }, session.data.token);
  assert.equal(reopened.status, 200);
  assert.equal((await h.request(route)).data.questions[0].type, 'longText');
});

function binaryForm(input, files) {
  const metadata = Buffer.from(JSON.stringify({ ...input, files:files.map(({ bytes, ...file }) => ({ ...file, size:file.size ?? bytes.length })) }));
  const length = Buffer.alloc(4);
  length.writeUInt32BE(metadata.length);
  return Buffer.concat([length, metadata, ...files.map(file => file.bytes)]);
}

test('published ratings enforce the field limit and accept zero as a required answer', async t => {
  const f = await fixture(t, { rating:true });
  const published = await f.admin('publish', { audience:'anyone', questionIds:['field_1', 'score'], requiredIds:['score'] });
  assert.equal(published.status, 200, JSON.stringify(published.data));
  const route = formPath(f.project.id, published.data.shareId);
  const { data:form } = await f.request(route);
  assert.deepEqual(form.questions[1], { id:'score', title:'服务评分', type:'rating', required:true, ratingMaximum:3 });
  const reply = score => f.request(`${route}/submissions`, { body:submission(form.schemaRevision, 'formreq_rating_0123456789', {
    field_1:'合成评分记录', score,
  }) });
  for (const invalid of [undefined, -1, 4, 2.5, '3', true]) {
    const rejected = await reply(invalid);
    assert.equal(rejected.status, 422, JSON.stringify(rejected.data));
    assert.equal(rejected.data.code, 'FORM_INVALID_ANSWER');
  }
  assert.equal((await reply(0)).status, 200);
  assert.equal((await reply(0)).status, 200);
  const saved = JSON.parse(await readFile(f.filename, 'utf8'));
  const records = saved.project.resources.find(entry => entry.id === target.resourceId).smartTable.tables[0].records;
  assert.equal(records.length, 2);
  assert.equal(records[1].values.score, 0);
});

test('published forms validate required signature strokes and save them once across retries', async t => {
  const f = await fixture(t, { signature:true });
  const published = await f.admin('publish', { audience:'anyone', questionIds:['field_1', 'signoff'], requiredIds:['signoff'] });
  assert.equal(published.status, 200, JSON.stringify(published.data));
  const route = formPath(f.project.id, published.data.shareId);
  const { data:form } = await f.request(route);
  assert.deepEqual(form.questions[1], { id:'signoff', title:'签名确认', type:'signature', required:true });
  const reply = signoff => f.request(`${route}/submissions`, { body:submission(form.schemaRevision, 'formreq_signoff_0123456789', {
    field_1:'签名记录', signoff,
  }) });
  for (const [invalid, status, code] of [
    [undefined, 422, 'FORM_INVALID_ANSWER'],
    ['签过了', 422, 'FORM_INVALID_ANSWER'],
    [{ format:'wenshu-signature', strokes:[[[1001, 45]]] }, 400, 'INVALID_FORM_SUBMISSION'],
    [{ format:'wenshu-signature', strokes:[Array.from({ length:513 }, () => [0, 0])] }, 400, 'INVALID_FORM_SUBMISSION'],
  ]) {
    const rejected = await reply(invalid);
    assert.equal(rejected.status, status, JSON.stringify(rejected.data));
    assert.equal(rejected.data.code, code);
  }
  const signoff = { format:'wenshu-signature', strokes:[[[0, 10], [250, 350]], [[310, 110]]] };
  assert.equal((await reply(signoff)).status, 200);
  await f.restart();
  assert.equal((await reply(signoff)).status, 200);
  const saved = JSON.parse(await readFile(f.filename, 'utf8'));
  const records = saved.project.resources.find(entry => entry.id === target.resourceId).smartTable.tables[0].records;
  assert.equal(records.length, 2);
  assert.deepEqual(records[0], f.project.resources[0].smartTable.tables[0].records[0]);
  assert.deepEqual(records[1].values.signoff, signoff);
  assert.deepEqual((await f.request(route)).data.questions[1], form.questions[1]);
});

test('published attachment submissions store a private project asset once and reject incomplete answers', async t => {
  const f = await fixture(t, { attachments:true });
  const published = await f.admin('publish', { audience:'anyone', questionIds:['field_1', 'photos', 'camera'], requiredIds:['photos'] });
  assert.equal(published.status, 200, JSON.stringify(published.data));
  const route = formPath(f.project.id, published.data.shareId);
  const { data:form } = await f.request(route);
  assert.deepEqual(form.questions.slice(1).map(({ id, type, required, cameraOnly }) => [id, type, required, cameraOnly]),
    [['photos', 'attachment', true, false], ['camera', 'attachment', false, true]]);
  const input = submission(form.schemaRevision, 'attachments');
  const submit = (files, data = input) => f.request(`${route}/submissions`, { contentType:binaryFormType, body:binaryForm(data, files) });
  assert.equal((await f.request(`${route}/submissions`, { body:input })).data.code, 'FORM_INVALID_ANSWER');
  assert.equal((await submit([photo, { ...photo, questionId:'camera' }])).data.code, 'FORM_INVALID_ANSWER');
  assert.equal((await submit([photo, { ...photo, bytes:Buffer.from('not an image') }])).data.code, 'INVALID_MEDIA');
  assert.equal((await submit([photo, { ...photo, size:png.length + 1 }])).data.code, 'INVALID_FORM_UPLOAD');
  assert.equal((await submit([{ ...photo, size:png.length - 1 }])).data.code, 'INVALID_FORM_UPLOAD');
  for (const [name, mime, limit, label] of [
    ['大表.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 12_000_000, '12 MB'],
    ['大表.xls', 'application/vnd.ms-excel', 12_000_000, '12 MB'],
    ['大图.png', 'image/png', 50_000_000, '50 MB'],
    ['大图.jpeg', 'image/jpeg', 50_000_000, '50 MB'],
    ['大文档.pdf', 'application/pdf', 100_000_000, '100 MB'],
    ['视频.mp4', 'video/mp4', 6_000_000_000, '6 GB'],
    ['视频.mov', 'video/quicktime', 6_000_000_000, '6 GB'],
    ['音频.mp3', 'audio/mpeg', 6_000_000_000, '6 GB'],
    ['音频.flac', 'audio/flac', 6_000_000_000, '6 GB'],
  ]) {
    const rejected = await submit([{ ...photo, name, mime, size:limit + 1 }]);
    assert.equal(rejected.status, 413, name);
    assert.equal(rejected.data.code, 'MEDIA_TOO_LARGE', name);
    assert.ok(rejected.data.message.includes(label), name);
  }
  assert.equal((await submit([{ ...photo, questionId:'secret' }])).data.code, 'FORM_INVALID_ANSWER');
  assert.equal((await submit([photo], { ...input, values:{} })).data.code, 'FORM_INVALID_ANSWER');
  assert.deepEqual((await f.request(`${f.base}/assets`, { token:f.token })).data.assets, []);
  assert.equal((await submit([photo])).status, 200);
  assert.equal((await submit([photo])).status, 200);
  assert.equal((await submit([{ ...photo, name:'变化.png' }])).data.code, 'IDEMPOTENCY_CONFLICT');
  const saved = JSON.parse(await readFile(f.filename, 'utf8'));
  const rows = saved.project.resources[0].smartTable.tables[0].records;
  assert.equal(rows.length, 2);
  const [asset] = rows[1].values.photos;
  assert.equal(asset.name, photo.name);
  assert.equal(asset.size, png.length);
  const listed = (await f.request(`${f.base}/assets`, { token:f.token })).data.assets;
  assert.deepEqual(listed.map(item => item.url), [asset.url]);
  assert.equal((await f.request(asset.url)).status, 401);
  const archive = JSON.parse(await f.exportProject());
  assert.match(JSON.stringify(archive), /现场\.png/u);
  await f.restart();
  assert.equal((await submit([photo])).status, 200);
  const reader = await f.join();
  assert.equal((await f.request(asset.url, { token:reader.data.token, method:'HEAD' })).status, 200);
});

test('disconnecting a 6 GB form attachment releases staging and leaves the request available to retry', async t => {
  const f = await fixture(t, { attachments:true });
  const published = await f.admin('publish', { audience:'anyone', questionIds:['field_1', 'photos'] });
  assert.equal(published.status, 200);
  const route = formPath(f.project.id, published.data.shareId);
  const { data:form } = await f.request(route);
  const input = submission(form.schemaRevision, 'interrupted_large_upload');
  const videoPrefix = Buffer.from('000000186674797069736f6d0000020069736f6d69736f32', 'hex');
  const size = 6_000_000_000;
  const partial = binaryForm(input, [{ ...photo, name:'视频.mp4', mime:'video/mp4', size, bytes:videoPrefix }]);
  const request = http.request(f.origin + route + '/submissions', { method:'POST', headers:{
    'Content-Type':binaryFormType, 'Content-Length':partial.length - videoPrefix.length + size,
  } });
  t.after(() => request.destroy());
  request.on('error', () => {});
  request.write(partial);
  const stageRoot = path.join(f.dataDir, 'assets', '.form-staging');
  for (let attempt = 0; attempt < 100 && !(await readdir(stageRoot)).length; attempt++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal((await readdir(stageRoot)).length, 1);
  request.destroy();
  for (let attempt = 0; attempt < 100 && (await readdir(stageRoot)).length; attempt++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.deepEqual(await readdir(stageRoot), []);
  assert.deepEqual((await f.request(f.base + '/assets', { token:f.token })).data.assets, []);
  const saved = JSON.parse(await readFile(f.filename, 'utf8'));
  assert.equal(saved.project.revision, f.project.revision);
  assert.equal(saved.smartFormPublications[0].receipts.length, 0);
  assert.equal((await f.request(route + '/submissions', { contentType:binaryFormType, body:binaryForm(input, [photo]) })).status, 200);
});

test('restarting reconciles form media when the durable project write and journal cleanup fail independently', async t => {
  const f = await fixture(t, { attachments:true });
  const published = await f.admin('publish', { audience:'anyone', questionIds:['field_1', 'photos'] });
  assert.equal(published.status, 200);
  const route = formPath(f.project.id, published.data.shareId);
  const { data:form } = await f.request(route);
  const send = () => f.request(`${route}/submissions`, {
    contentType:binaryFormType, body:binaryForm(submission(form.schemaRevision, 'recovery'), [photo]),
  });
  const injected = () => Object.assign(Error('Injected disk fault'), { code:'EIO' });
  const originalRename = fs.rename;
  const originalRemove = fs.rm;
  const isJournal = target => /^\.form-[a-f0-9]{32}\.json$/u.test(path.basename(target));
  fs.rename = async (source, target) => {
    if (target === f.filename) throw injected();
    return originalRename(source, target);
  };
  fs.rm = async (target, options) => {
    if (path.dirname(target) === f.assetDir && isJournal(target)) throw injected();
    return originalRemove(target, options);
  };
  syncBuiltinESMExports();
  try {
    assert.equal((await send()).status, 503);
    assert.deepEqual((await f.request(`${f.base}/assets`, { token:f.token })).data.assets, []);
    assert.equal((await readdir(f.assetDir)).filter(isJournal).length, 1);
  } finally {
    fs.rename = originalRename; fs.rm = originalRemove; syncBuiltinESMExports();
  }
  await f.restart();
  assert.deepEqual(await readdir(f.assetDir), []);
  const before = JSON.parse(await readFile(f.filename, 'utf8'));
  assert.equal(before.smartFormPublications[0].receipts.length, 0);
  assert.equal(before.project.resources[0].smartTable.tables[0].records.length, 1);

  fs.rm = async (target, options) => {
    if (path.dirname(target) === f.assetDir && isJournal(target)) throw injected();
    return originalRemove(target, options);
  };
  syncBuiltinESMExports();
  try {
    assert.equal((await send()).status, 503);
    assert.equal((await readdir(f.assetDir)).filter(isJournal).length, 1);
    assert.equal((await send()).status, 200, 'the original receipt is available after the acknowledged write fails');
  } finally {
    fs.rm = originalRemove; syncBuiltinESMExports();
  }
  await f.restart();
  assert.equal((await send()).status, 200);
  assert.equal((await readdir(f.assetDir)).filter(isJournal).length, 0);
  const after = JSON.parse(await readFile(f.filename, 'utf8'));
  assert.equal(after.smartFormPublications[0].receipts.length, 1);
  const rows = after.project.resources[0].smartTable.tables[0].records;
  assert.equal(rows.length, 2);
  const reader = await f.join();
  assert.equal((await f.request(rows[1].values.photos[0].url, { token:reader.data.token, method:'HEAD' })).status, 200);
});

test('published previews return only explicitly approved matched values without writing or consuming a response', async t => {
  const f = await fixture(t, { relations:true });
  const review = await f.admin('status');
  assert.match(review.data.outputsConfigRevision, /^[a-f0-9]{64}$/u);
  assert.deepEqual(review.data.outputOptions.find(output => output.id === 'qty_out'), {
    id:'qty_out', title:'库存数量', type:'statistic', inputIds:['code', 'check'], sourceTableTitle:'内部库存', sourceFieldTitle:'库存公式',
  });
  const settings = { audience:'anyone', maxResponses:1, questionIds:['field_1', 'code', 'check'], requiredIds:['code'],
    outputFieldIds:['item', 'name_out', 'qty_out'], expectedOutputsConfigRevision:review.data.outputsConfigRevision };
  const published = await f.admin('publish', settings);
  assert.equal(published.status, 200, JSON.stringify(published.data));
  assert.deepEqual(published.data.outputFieldIds, settings.outputFieldIds);
  const route = formPath(f.project.id, published.data.shareId);
  const previewRoute = `${route}/preview`;
  const form = await f.request(route);
  assert.equal(form.status, 200);
  assert.equal(form.data.questions.find(item => item.id === 'code')?.type, 'barcode');
  assert.deepEqual(form.data.outputs, [
    { id:'item', title:'匹配物料', type:'recordLink', inputIds:['code', 'check'] },
    { id:'name_out', title:'物料名称', type:'lookup', inputIds:['code', 'check'] },
    { id:'qty_out', title:'库存数量', type:'statistic', inputIds:['code', 'check'] },
  ]);
  assert.doesNotMatch(JSON.stringify(form.data), /stock|private_record|private_value|内部范围|轴承/u);
  const preview = values => f.request(previewRoute, { body:{ schemaRevision:form.data.schemaRevision, values } });
  const before = await readFile(f.filename, 'utf8');
  assert.deepEqual((await preview({ code:'SKU-001', check:false })).data, { outputs:{ item:['轴承'], name_out:'轴承', qty_out:42 } });
  assert.deepEqual((await preview({ code:'SKU-001' })).data, { outputs:{ item:null, name_out:null, qty_out:null } });
  assert.deepEqual((await preview({ code:'', check:false })).data, { outputs:{ item:null, name_out:null, qty_out:null } });
  assert.deepEqual((await preview({ code:'SKU-002', check:false })).data, { outputs:{ item:null, name_out:null, qty_out:null } });
  assert.equal((await preview({ code:'SKU-001', check:false, field_1:'非匹配字段' })).status, 422);
  assert.equal((await preview({ code:'SKU-001', check:false, item:'私有记录' })).status, 422);
  assert.equal((await f.request(previewRoute, { body:{ schemaRevision:'a'.repeat(64), values:{} } })).status, 409);
  assert.equal((await f.request(previewRoute)).status, 405);
  assert.equal(await readFile(f.filename, 'utf8'), before);
  assert.equal((await f.admin('status')).data.responses, 0);
  const previous = f.project.resources[0].smartTable;
  const smartTable = applySmartDocumentOperations(previous, [{ type:'record:update', tableId:'stock',
    recordId:'private_record_one', values:{ qty:29 } }]);
  const mutation = await f.request(`/api/v1/projects/${f.project.id}/operations`, { token:f.token, body:{
    requestId:'updated_stock_for_preview', expectedRevision:f.project.revision, ops:[{ kind:'resource:update', resourceId:target.resourceId,
      patch:{ smartTable }, expected:{ smartTable:previous } }],
  } });
  assert.equal(mutation.status, 200, JSON.stringify(mutation.data));
  assert.equal((await f.request(route)).data.schemaRevision, form.data.schemaRevision);
  assert.equal((await f.admin('status')).data.outputsConfigRevision, review.data.outputsConfigRevision);
  assert.deepEqual((await preview({ code:'SKU-001', check:false })).data, { outputs:{ item:['轴承'], name_out:'轴承', qty_out:58 } });
  assert.equal((await f.request(`${route}/submissions`, { body:submission(form.data.schemaRevision, 'approved_values', {
    field_1:'出库', code:'SKU-001', check:false,
  }) })).status, 200);
  assert.equal((await preview({ code:'SKU-001', check:false })).data.code, 'FORM_LIMIT_REACHED');
  const saved = JSON.parse(await readFile(f.filename, 'utf8'));
  const row = saved.project.resources[0].smartTable.tables[0].records.at(-1);
  assert.deepEqual([row.values.field_1, row.values.code, row.values.check], ['出库', 'SKU-001', false]);
  assert.equal(row.values.item, null);
  assert.equal(row.values.qty_out, null);
});

test('published automatic association matches text input to an approved numeric source', async t => {
  const f = await fixture(t, { relations:true });
  const previous = f.project.resources[0].smartTable;
  const smartTable = applySmartDocumentOperations(previous, [{ type:'field:add', tableId:target.tableId, field:{
    id:'amount_match', title:'按数量查找', type:'recordLink', recordLinkSettings:{
      tableId:'stock', mode:'automatic', multiple:true, rules:[{ currentFieldId:'field_1', targetFieldId:'qty' }],
    },
  } }]);
  const update = await f.request(`/api/v1/projects/${f.project.id}/operations`, { token:f.token, body:{
    requestId:'add_numeric_match', expectedRevision:f.project.revision, ops:[{ kind:'resource:update', resourceId:target.resourceId,
      patch:{ smartTable }, expected:{ smartTable:previous } }],
  } });
  assert.equal(update.status, 200, JSON.stringify(update.data));

  const review = await f.admin('status');
  assert.equal(review.data.outputOptions.some(option => option.id === 'amount_match'), true);
  const published = await f.admin('publish', { audience:'anyone', questionIds:['field_1'],
    outputFieldIds:['amount_match'], expectedOutputsConfigRevision:review.data.outputsConfigRevision });
  assert.equal(published.status, 200, JSON.stringify(published.data));
  const route = formPath(f.project.id, published.data.shareId);
  const form = await f.request(route);
  assert.equal(form.status, 200);
  for (const [input, match] of [['021.0', ['轴承']], ['21x', null], ['', null]]) {
    const result = await f.request(`${route}/preview`, { body:{ schemaRevision:form.data.schemaRevision, values:{ field_1:input } } });
    assert.equal(result.status, 200, JSON.stringify(result.data));
    assert.deepEqual(result.data, { outputs:{ amount_match:match } });
  }
});

test('published result bindings require a new approval after the live lookup source changes', async t => {
  const f = await fixture(t, { relations:true });
  const review = await f.admin('status');
  const settings = { audience:'project', questionIds:['field_1', 'code', 'check'], outputFieldIds:['name_out'],
    expectedOutputsConfigRevision:review.data.outputsConfigRevision };
  assert.equal((await f.admin('publish', { ...settings, questionIds:['field_1', 'code'] })).status, 422);
  assert.equal((await f.admin('publish', { ...settings, questionIds:['field_1', 'code', 'check', 'scan_only'] })).status, 422);
  const published = await f.admin('publish', settings);
  assert.equal(published.status, 200, JSON.stringify(published.data));
  const route = formPath(f.project.id, published.data.shareId);
  const body = values => ({ schemaRevision:values.schemaRevision, values:{ code:'SKU-001', check:false } });
  assert.equal((await f.request(`${route}/preview`, { body:body({ schemaRevision:'a'.repeat(64) }) })).status, 401);
  const ticket = await f.admin('ticket');
  const auth = { token:ticket.data.fillTicket, cookie:ticket.headers.getSetCookie()[0].split(';')[0] };
  const form = await f.request(route, auth);
  assert.deepEqual((await f.request(`${route}/preview`, { ...auth, body:body(form.data) })).data, { outputs:{ name_out:'轴承' } });
  const previous = f.project.resources[0].smartTable;
  const smartTable = applySmartDocumentOperations(previous, [{ type:'field:update', tableId:target.tableId,
    fieldId:'name_out', patch:{ lookupSettings:{ source:'relation', linkFieldId:'item', targetFieldId:'private_value', aggregation:'ToString' } },
  }]);
  const mutation = await f.request(`/api/v1/projects/${f.project.id}/operations`, { token:f.token, body:{
    requestId:'retargeted_output', expectedRevision:f.project.revision, ops:[{ kind:'resource:update', resourceId:target.resourceId,
      patch:{ smartTable }, expected:{ smartTable:previous } }],
  } });
  assert.equal(mutation.status, 200, JSON.stringify(mutation.data));
  const revised = await f.request(route, auth);
  assert.equal(revised.status, 200);
  assert.equal(revised.data.outputs, undefined);
  assert.notEqual(revised.data.schemaRevision, form.data.schemaRevision);
  assert.equal((await f.request(`${route}/preview`, { ...auth, body:body(form.data) })).status, 409);
  const scheduleUpdate = await f.admin('publish', { maxResponses:2 });
  assert.equal(scheduleUpdate.status, 200);
  assert.equal(scheduleUpdate.data.outputsRequireApproval, true);
  assert.equal((await f.request(route, auth)).data.outputs, undefined);
  const staleReview = await f.admin('publish', settings);
  assert.equal(staleReview.status, 409);
  assert.equal(staleReview.data.code, 'FORM_OUTPUTS_CONFIG_CHANGED');
  const refreshed = await f.admin('status');
  assert.equal(refreshed.data.outputsRequireApproval, true);
  assert.notEqual(refreshed.data.outputsConfigRevision, review.data.outputsConfigRevision);
  const republished = await f.admin('publish', { ...settings, expectedOutputsConfigRevision:refreshed.data.outputsConfigRevision });
  assert.equal(republished.status, 200);
  assert.equal(republished.data.shareId, published.data.shareId);
  assert.equal(republished.data.outputsRequireApproval, undefined);
  assert.notEqual(republished.data.settingsRevision, published.data.settingsRevision);
  const reapproved = await f.request(route, auth);
  assert.deepEqual((await f.request(`${route}/preview`, { ...auth, body:body(reapproved.data) })).data, { outputs:{ name_out:'不公开' } });
});

test('publication permits a project reader with a scoped fill ticket and only a manager controls it', async t => {
  const f = await fixture(t);
  const reader = await f.join();
  assert.equal(reader.status, 200);
  const status = await f.admin('status', {}, reader.data.token);
  assert.equal(status.status, 200);
  assert.deepEqual(status.data, { active:false, canManage:false, allowCompany:false });
  assert.equal((await f.admin('publish', {}, reader.data.token)).status, 403);
  const published = await f.admin('publish');
  assert.equal(published.status, 200, JSON.stringify(published.data));
  assert.equal(published.data.active, true);
  assert.equal(published.data.audience, 'project');
  const route = formPath(f.project.id, published.data.shareId);
  assert.equal((await f.request(route)).status, 401);
  assert.equal((await f.request(route, { token:reader.data.token })).status, 401);
  const ticket = await f.admin('ticket', {}, reader.data.token);
  assert.equal(ticket.status, 200);
  assert.match(ticket.data.fillTicket, /^sft_/);
  const cookie = ticket.headers.getSetCookie()[0].split(';')[0];
  assert.match(ticket.headers.getSetCookie()[0], /; HttpOnly; SameSite=Strict/u);
  assert.equal((await f.request(route, { token:ticket.data.fillTicket })).status, 401);
  const secondTicket = await f.admin('ticket', {}, reader.data.token);
  const newerCookie = secondTicket.headers.getSetCookie()[0].split(';')[0];
  assert.equal(newerCookie, cookie);
  assert.notEqual(secondTicket.data.fillTicket, ticket.data.fillTicket);
  assert.equal((await f.request(route, { token:secondTicket.data.fillTicket, cookie })).status, 200);
  assert.equal((await f.request(f.base, { token:ticket.data.fillTicket })).status, 401);
  const form = await f.request(route, { token:ticket.data.fillTicket, cookie });
  assert.equal(form.status, 200, JSON.stringify(form.data));
  assert.equal(form.data.title, '公开收集');
  assert.doesNotMatch(JSON.stringify(form.data), /内部备注|敏感样本|原有记录|readerPassword|smartTable/u);
  const payload = submission(form.data.schemaRevision, 'reader_first', { field_1:'填报结果', '1-number':2 });
  assert.equal((await f.request(`${route}/submissions`, { token:ticket.data.fillTicket, cookie, body:submission(form.data.schemaRevision, 'wrong', { secret:'注入' }) })).status, 422);
  const nextMessage = await f.watch(reader.data);
  const broadcast = nextMessage('update');
  assert.deepEqual((await f.request(`${route}/submissions`, { token:ticket.data.fillTicket, cookie, body:payload })).data, { submitted:true });
  const project = await f.request(f.base, { token:f.token });
  assert.equal(project.data.project.revision, f.project.revision + 1);
  assert.equal(project.data.project.resources[0].smartTable.tables[0].records.at(-1).values.field_1, '填报结果');
  assert.equal(project.data.project.resources[0].smartTable.tables[0].records.at(-1).values['1-number'], 2);
  assert.doesNotMatch(JSON.stringify(project.data.project), /smartFormPublications|sft_|reader_first/u);
  assert.deepEqual((await broadcast).project, project.data.project);
  assert.doesNotMatch(await f.exportProject(), /smartFormPublications|sft_|reader_first|sf_[a-f0-9]{48}/u);
  assert.equal((await f.admin('disable')).status, 200);
  assert.equal((await f.request(route, { token:ticket.data.fillTicket, cookie })).status, 404);
});

test('project sessions in one browser retain independent tickets to the same form', async t => {
  const f = await fixture(t);
  const published = await f.admin('publish');
  assert.equal(published.status, 200);
  const route = formPath(f.project.id, published.data.shareId);
  const browserCookies = new Map();
  const tickets = [];
  for (const session of [await f.join(), await f.join()]) {
    assert.equal(session.status, 200);
    const ticket = await f.admin('ticket', {}, session.data.token);
    assert.equal(ticket.status, 200);
    const cookie = ticket.headers.getSetCookie()[0].split(';')[0];
    browserCookies.set(cookie.split('=')[0], cookie);
    tickets.push(ticket.data.fillTicket);
  }
  const cookie = [...browserCookies.values()].join('; ');
  for (const token of tickets) {
    const form = await f.request(route, { token, cookie });
    assert.equal(form.status, 200, JSON.stringify(form.data));
  }
});

test('public submissions serialize a response limit and persist idempotency through restart', async t => {
  const f = await fixture(t);
  const published = await f.admin('publish', { audience:'anyone', maxResponses:1 });
  assert.equal(published.status, 200, JSON.stringify(published.data));
  const route = formPath(f.project.id, published.data.shareId);
  const form = await f.request(route);
  assert.equal(form.data.outputs, undefined);
  assert.deepEqual((await f.request(`${route}/preview`, { body:{ schemaRevision:form.data.schemaRevision, values:{} } })).data, { outputs:{} });
  const payload = submission(form.data.schemaRevision, 'same_request');
  const submit = body => f.request(`${route}/submissions`, { body });
  const results = await Promise.all([submit(payload), submit(payload), submit({ ...payload, requestId:'different' })]);
  assert.deepEqual(results.map(item => item.status), [200, 200, 409]);
  assert.equal(results[2].data.code, 'FORM_LIMIT_REACHED');
  await f.restart();
  assert.deepEqual((await submit(payload)).data, { submitted:true });
  assert.equal((await submit({ ...payload, values:{ field_1:'另一个答案' } })).data.code, 'IDEMPOTENCY_CONFLICT');
  const saved = JSON.parse(await readFile(f.filename, 'utf8'));
  assert.equal(saved.smartFormPublications[0].outputFieldIds, undefined);
  assert.equal(saved.smartFormPublications[0].outputBindingsRevision, undefined);
  assert.equal(saved.project.resources[0].smartTable.tables[0].records.length, 2);
  assert.doesNotMatch(JSON.stringify(saved.project), /smartFormPublications|same_request/u);
});

test('verified WPS audience and project access revision are rechecked', async t => {
  const f = await fixture(t, { wps:true });
  const reader = await f.login('reader'), editor = await f.login('editor');
  const outsider = await f.login('outsider'), otherCompany = await f.login('other-company');
  const editorSession = await f.join(editor, 'editor');
  assert.equal((await f.admin('publish', {}, editorSession.data.token)).status, 403);
  const projectPublication = await f.admin('publish');
  assert.equal(projectPublication.status, 200, JSON.stringify(projectPublication.data));
  const privateRoute = formPath(f.project.id, projectPublication.data.shareId);
  assert.equal((await f.request(privateRoute, { cookie:reader })).status, 200);
  assert.equal((await f.request(privateRoute, { cookie:outsider })).status, 403);
  const companyPublication = await f.admin('publish', { audience:'company' });
  assert.equal(companyPublication.status, 200);
  const companyRoute = formPath(f.project.id, companyPublication.data.shareId);
  assert.notEqual(companyRoute, privateRoute);
  assert.equal((await f.request(privateRoute, { cookie:reader })).status, 404);
  assert.equal((await f.request(companyRoute, { cookie:outsider })).status, 200);
  assert.equal((await f.request(companyRoute, { cookie:otherCompany })).status, 403);
  const changed = await f.updateGrants(f.project.id,[]);
  assert.equal(changed.status, 200, JSON.stringify(changed.data));
  assert.equal((await f.request(companyRoute, { cookie:outsider })).status, 404);
});

test('schedule, pause and concurrent publication settings stay scoped to the same published link', async t => {
  const f = await fixture(t);
  const initial = await f.admin('publish', { audience:'anyone', startsAt:'2026-11-24T06:00:00.000Z', endsAt:'2026-11-24T07:00:00.000Z' });
  assert.equal(initial.status, 200, JSON.stringify(initial.data));
  const route = formPath(f.project.id, initial.data.shareId);
  assert.equal((await f.request(route)).data.code, 'FORM_NOT_OPEN');
  f.setNow('2026-11-24T06:00:00.000Z');
  const opened = await f.request(route);
  assert.equal(opened.status, 200);
  const values = submission(opened.data.schemaRevision, 'earlier');
  const post = body => f.request(`${route}/submissions`, { body });
  assert.equal((await post(values)).status, 200);
  const revision = { expectedShareId:initial.data.shareId, expectedSettingsRevision:initial.data.settingsRevision };
  const paused = await f.admin('publish', { paused:true, ...revision });
  assert.equal(paused.status, 200);
  assert.equal(paused.data.shareId, initial.data.shareId);
  assert.equal(paused.data.responses, 1);
  assert.equal((await f.admin('disable', revision)).data.code, 'FORM_PUBLICATION_CHANGED');
  assert.equal((await f.request(route)).data.code, 'FORM_PAUSED');
  assert.deepEqual((await post(values)).data, { submitted:true });
  assert.equal((await f.admin('publish', { paused:false, title:'发布后改名' })).data.shareId, initial.data.shareId);
  assert.equal((await post({ ...values, requestId:'after_edit' })).data.code, 'FORM_SCHEMA_CHANGED');
  f.setNow('2026-11-24T07:00:00.000Z');
  assert.equal((await f.request(route)).data.code, 'FORM_CLOSED');
  assert.equal((await f.admin('publish', { startsAt:null, endsAt:null })).status, 200);
  assert.equal((await f.request(route)).status, 200);
});

test('a WPS signout while a submission is preparing to save leaves no attachment, record or receipt', async t => {
  const f = await fixture(t, { wps:true, attachments:true });
  const publication = await f.admin('publish');
  assert.equal(publication.status, 200);
  const reader = await f.login('reader');
  const route = formPath(f.project.id, publication.data.shareId);
  const form = await f.request(route, { cookie:reader });
  const original = fs.open;
  const { promise:entered, resolve:markEntered } = Promise.withResolvers();
  const { promise:gate, resolve:release } = Promise.withResolvers();
  let awaited = false;
  fs.open = async (...args) => {
    if (args[1] === 'wx' && typeof args[0] === 'string' && path.basename(args[0]).startsWith(`.${f.project.id}-`) && !awaited) {
      awaited = true;
      markEntered();
      await gate;
    }
    return original(...args);
  };
  syncBuiltinESMExports();
  try {
    const pending = f.request(`${route}/submissions`, { cookie:reader, contentType:binaryFormType,
      body:binaryForm(submission(form.data.schemaRevision, 'signout'), [photo]) });
    await Promise.race([entered, pending.then(result => { throw Error(JSON.stringify(result)); })]);
    assert.deepEqual((await f.request(`${f.base}/assets`, { token:f.token })).data.assets, []);
    const assetId = (await readdir(f.assetDir)).find(name => /^a_[a-f0-9]{32}\.json$/u.test(name)).slice(0, -5);
    assert.equal((await f.request(`${f.base}/assets/${assetId}`, { token:f.token, method:'HEAD' })).status, 404);
    assert.equal((await f.request('/api/auth/wps/logout', { cookie:reader, body:{} })).status, 200);
    release();
    assert.equal((await pending).data.code, 'WPS_LOGIN_REQUIRED');
  } finally {
    release(); fs.open = original; syncBuiltinESMExports();
  }
  const saved = JSON.parse(await readFile(f.filename, 'utf8'));
  assert.equal(saved.project.revision, f.project.revision);
  assert.equal(saved.smartFormPublications[0].receipts.length, 0);
  assert.deepEqual(await readdir(f.assetDir), []);
});

test('recreating a deleted form-view ID does not reactivate its old link', async t => {
  const f = await fixture(t);
  const published = await f.admin('publish', { audience:'anyone' });
  assert.equal(published.status, 200);
  const route = formPath(f.project.id, published.data.shareId);
  let previous = f.project.resources[0].smartTable;
  async function change(requestId, operation, expectedRevision) {
    const smartTable = applySmartDocumentOperations(previous, [operation]);
    const result = await f.request(`/api/v1/projects/${f.project.id}/operations`, { token:f.token, body:{
      requestId, expectedRevision, ops:[{ kind:'resource:update', resourceId:target.resourceId,
        patch:{ smartTable }, expected:{ smartTable:previous } }],
    } });
    assert.equal(result.status, 200, JSON.stringify(result.data));
    previous = result.data.project.resources[0].smartTable;
  }
  await change('remove_form', { type:'view:remove', tableId:target.tableId, viewId:target.viewId }, f.project.revision);
  assert.equal((await f.request(route)).status, 404);
  await change('add_form', { type:'view:add', tableId:target.tableId, view:{ id:target.viewId, title:'新表单', type:'form', options:{} } }, f.project.revision+1);
  assert.equal((await f.request(route)).status, 404);
  assert.equal((await f.admin('status')).data.active, false);
  assert.notEqual((await f.admin('publish')).data.shareId, published.data.shareId);
});

test('MCP form tickets respect read-only grants and preserve the verified editor in activity and history', async t => {
  const f = await fixture(t, { wps:true, aiTrustedProxies:'127.0.0.1' });
  const published = await f.admin('publish');
  assert.equal(published.status, 200);
  const projectId = f.project.id;
  const route = formPath(projectId, published.data.shareId);
  const headers = { 'X-Forwarded-Proto':'https' };
  const cookie = await f.login('owner');
  async function ticketFor(role) {
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const start = await f.request('/api/mcp-login/start', { headers, body:{ projectId, role, challenge } });
    assert.equal(start.status, 200, start.data.code);
    const { requestId } = start.data;
    const decide = (decision, identityKey) => f.request(f.base+'/assets/mcp-login', {
      headers:{ ...headers, Origin:f.origin.replace('http:', 'https:') }, cookie, body:{ requestId, decision, identityKey },
    });
    const check = await decide('check');
    assert.equal(check.data.signedIn, true, check.data.code);
    assert.equal((await decide('approve', check.data.identityKey)).data.approved, true);
    const result = await f.request('/api/mcp-login/poll', { headers, body:{ requestId, verifier } });
    assert.equal(result.data.state, 'approved', result.data.code);
    assert.equal(result.data.role, role);
    const { token } = result.data;
    assert.equal((await f.admin('status', {}, token)).data.canManage, false);
    assert.equal((await f.admin('disable', {}, token)).status, 403);
    const ticket = await f.admin('ticket', {}, token);
    assert.equal(ticket.status, 200);
    assert.equal(ticket.data.canManage, false);
    return { token:ticket.data.fillTicket, cookie:ticket.headers.getSetCookie()[0].split(';')[0] };
  }
  const read = await ticketFor('reader');
  const form = await f.request(route, read);
  assert.equal(form.status, 200);
  const body = submission(form.data.schemaRevision, 'mcp_form_edit');
  const endpoint = route+'/submissions';
  const rejected = await f.request(endpoint, { ...read, body });
  assert.equal(rejected.status, 403);
  assert.equal(rejected.data.code, 'READ_ONLY');
  assert.equal((await f.admin('status')).data.responses, 0);
  const edit = await ticketFor('editor');
  // A ticket carries the identity even if the follow-up request has no MCP header.
  assert.deepEqual((await f.request(endpoint, { ...edit, body })).data, { submitted:true });
  assert.equal((await f.admin('status')).data.responses, 1);
  const record = JSON.parse(await readFile(f.filename, 'utf8'));
  const {actor,revision} = record.appliedOperations.at(-1);
  assert.equal(actor.kind, 'mcp');
  assert.equal(actor.name, '验证账号 owner');
  assert.equal(actor.clientId, record.mcpGrants.find(item => item.role === 'editor').id);
  assert.ok(actor.subjectId);
  const activity = await f.monitor();
  const item = activity.recent.find(row => row.action === '提交表单');
  assert.equal(item.source, 'mcp');
  assert.equal(item.nickname, actor.name);
  assert.equal(item.role, 'editor');
  assert.equal(item.revision, revision);
  assert.equal(item.account, actor.subjectId.slice(4,14));
  assert.ok(activity.users.some(user => user.source === 'mcp' && user.account === item.account && user.lastWrite === item.at));
  assert.ok(!JSON.stringify(activity).includes(edit.token));
  await f.restart();
  const restored = (await f.monitor()).recent.find(row => row.revision === revision && row.restored);
  assert.equal(restored.source, 'mcp');
  assert.equal(restored.account, item.account);
  assert.equal(restored.nickname, item.nickname);
});
