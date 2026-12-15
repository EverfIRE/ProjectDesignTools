import test from 'node:test';
import assert from 'node:assert/strict';
import { syncBuiltinESMExports } from 'node:module';
import fsPromises, { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import {projectRecordPath} from '../server/project-paths.js';
import { hostWpsApplication } from './helpers/wps-application-fixture.js';
import { applySmartDocumentOperations, createSmartDocument } from '../public/core/smart-document.js';
import { createResource } from '../public/core/resources.js';
import { smartWpsRelationSourceId } from '../public/core/smart-document-wps-source.js';
import { smartAutomationContactId } from '../public/smart-document-contact-actor.js';
import { createWpsCloudFiles } from '../server/wps-cloud-files.js';
import { createWpsCloudDbsheet } from '../server/wps-cloud-dbsheet.js';

test('delayed buttons read their WPS projection again after waiting and stop when the source is denied', { timeout:15000 }, async t => {
  const tableId = 'table_1';
  const wpsSource = { driveId:'drive', fileId:'button_source' };
  const reads = [];
  let amount = 1, denied = false, interceptRead;
  const h = await hostWpsApplication({ wpsCloudRelationFiles:{}, wpsCloudDbsheet:{ async read({ driveId, fileId, accessToken }) {
    assert.deepEqual({ driveId, fileId }, wpsSource);
    reads.push(accessToken);
    if (denied) throw Object.assign(Error('没有源文件权限'), { status:403 });
    const document = applySmartDocumentOperations(createSmartDocument(), [
      { type:'field:add', tableId, field:{ id:'amount', title:'数量', type:'number' } },
      { type:'record:add', tableId, record:{ id:'external', values:{ field_1:'私有源记录', amount } } },
    ]);
    if (interceptRead) await interceptRead();
    return { document };
  } } });
  t.after(() => h.close());
  const cookie = await h.nodeLogin();
  const smartTable = applySmartDocumentOperations(createSmartDocument(), [
    { type:'field:add', tableId, field:{ id:'link', title:'关联', type:'recordLink', recordLinkSettings:{ wpsSource, tableId, multiple:true } } },
    { type:'field:add', tableId, field:{ id:'cloud', title:'库存合计', type:'lookup',
      lookupSettings:{ source:'relation', linkFieldId:'link', targetFieldId:'amount', aggregation:'Sum' } } },
    { type:'field:add', tableId, field:{ id:'threshold', title:'合计两倍', type:'formula', formula:'IFERROR([@cloud]*2,0)' } },
    { type:'field:add', tableId, field:{ id:'unrelated', title:'不参与按钮', type:'recordLink', recordLinkSettings:{
      wpsSource:{ driveId:'unrelated', fileId:'unread' }, tableId, multiple:true } } },
    { type:'field:add', tableId, field:{ id:'button', title:'执行', type:'button', buttonSettings:{ label:'执行', color:'blue', successMessage:'',
      conditions:[{ fieldId:'threshold', operator:'gte', value:2 }], action:{ type:'sequence', steps:[
        { type:'updateRecord', fieldId:'field_1', value:'等待中' }, { type:'delay', seconds:1 },
        { type:'updateRecord', tableId, scope:{ type:'matching', conditions:[{ fieldId:'threshold', operator:'gte', value:4 }] },
          updates:[{ fieldId:'field_1', value:'通过' }] },
      ] } } } },
    { type:'record:add', tableId, record:{ id:'row', values:{ field_1:'初始', link:['external'] } } },
  ]);
  const created = await h.request('/api/projects', { cookie, body:{ name:'外部数据延迟按钮', accessMode:'wps',
    resources:[createResource('smartTable', { id:'inventory', smartTable })] } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const { project, token } = created.data;
  const base = `/api/projects/${project.id}`, route = base + '/smart-button-delays';
  const start = (requestId, expectedRevision) => h.request(route, { token, body:{
    requestId, expectedRevision, sourceId:'resource:inventory', tableId, fieldId:'button', recordId:'row',
  } });
  const snapshot = async () => (await h.request(base, { token })).data.project;
  const title = saved => saved.resources[0].smartTable.tables[0].records.find(row => row.id === 'row').values.field_1;
  async function complete(requestId) {
    for (let count = 0; count < 100; count++) {
      const run = await h.request(`${route}/${requestId}`, { token });
      assert.equal(run.status, 200);
      if (run.data.status !== 'waiting') return run.data;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.fail('the delayed run did not settle');
  }
  const rejected = await start('without_wps_grant', project.revision);
  assert.equal(rejected.data.code, 'BUTTON_WPS_SOURCE_AUTHORIZE');
  assert.equal(reads.length, 0);
  await h.nodeAuthorizeCloud(cookie, { relation:true });
  const started = await start('fresh_source', project.revision);
  assert.equal(started.status, 202, JSON.stringify(started.data));
  assert.equal(title(await snapshot()), '等待中');
  amount = 2;
  assert.equal((await complete('fresh_source')).status, 'completed');
  const finished = await snapshot();
  assert.equal(title(finished), '通过');
  assert.doesNotMatch(JSON.stringify(finished), /私有源记录/u);
  assert.equal(reads.length, 2);
  assert.equal(new Set(reads).size, 1);

  assert.equal((await start('revoked_source', finished.revision)).status, 202);
  denied = true;
  const stopped = await complete('revoked_source');
  assert.equal(stopped.status, 'failed');
  assert.match(stopped.error, /无权读取/u);
  assert.equal(title(await snapshot()), '等待中');

  denied = false;
  amount = 1;
  assert.equal((await start('concurrent_edit', (await snapshot()).revision)).status, 202);
  let releaseRead;
  const inFlight = new Promise(entered => {
    interceptRead = () => new Promise(resolve => { releaseRead = resolve; entered(); });
  });
  await inFlight;
  try {
    const edited = await h.request(`/api/v1/projects/${project.id}/operations`, { token, body:{
      requestId:'edit_during_read', expectedRevision:(await snapshot()).revision,
      ops:[{ kind:'project:rename', name:'来源读取期间保存' }],
    } });
    assert.equal(edited.status, 200, JSON.stringify(edited.data));
    amount = 2;
  } finally { interceptRead = undefined; releaseRead(); }
  assert.equal((await complete('concurrent_edit')).status, 'completed');
  const savedTogether = await snapshot();
  assert.equal(savedTogether.name, '来源读取期间保存');
  assert.equal(title(savedTogether), '通过', 'discard a source snapshot read against the superseded project');
});

test('delayed buttons distinguish Find by clicked record from Find by current conditions', { timeout:15000 }, async t => {
  const tableId = 'table_1', wpsSource = { driveId:'drive', fileId:'lookup_source' };
  let address = 'https://example.org/at-click';
  const h = await hostWpsApplication({ wpsCloudRelationFiles:{}, wpsCloudDbsheet:{ async read({ driveId, fileId }) {
    assert.deepEqual({ driveId, fileId }, wpsSource);
    const document = applySmartDocumentOperations(createSmartDocument(), [
      { type:'field:add', tableId, field:{ id:'website', title:'地址', type:'url' } },
      { type:'record:add', tableId, record:{ id:'external', values:{ website:address } } },
    ]);
    return { document };
  } } });
  t.after(() => h.close());
  const cookie = await h.nodeLogin();
  await h.nodeAuthorizeCloud(cookie, { relation:true });
  const find = scope => ({ type:'findRecords', tableId, scope, fieldIds:['field_1','cloud'], onEmpty:'stop' });
  const result = (fieldId, sourceStep) => ({ fieldId, hyperlink:{
    label:{ sourceFieldId:'field_1', sourceStep }, address:{ sourceFieldId:'cloud', sourceStep },
  } });
  const smartTable = applySmartDocumentOperations(createSmartDocument(), [
    { type:'field:add', tableId, field:{ id:'clicked', title:'按触发记录', type:'url' } },
    { type:'field:add', tableId, field:{ id:'matching', title:'按条件查找', type:'url' } },
    { type:'field:add', tableId, field:{ id:'summary', title:'组合文本', type:'longText' } },
    { type:'field:add', tableId, field:{ id:'link', title:'关联', type:'recordLink', recordLinkSettings:{ wpsSource, tableId, multiple:true } } },
    { type:'field:add', tableId, field:{ id:'cloud', title:'查找链接', type:'lookup',
      lookupSettings:{ source:'relation', linkFieldId:'link', targetFieldId:'website', aggregation:'Origin' } } },
    { type:'field:add', tableId, field:{ id:'button', title:'执行', type:'button', buttonSettings:{ label:'执行',
      color:'blue', successMessage:'', action:{ type:'sequence', steps:[
        { type:'updateRecord', fieldId:'field_1', value:'等待前写入' },
        { type:'delay', seconds:1 },
        find({ type:'trigger' }),
        find({ type:'matching', conditions:[{ fieldId:'field_1', operator:'eq', value:'等待前写入' }] }),
        { type:'updateRecord', updates:[
          result('clicked', 4), result('matching', 5),
          { fieldId:'summary', textParts:[
            { value:'触发：' }, { sourceFieldId:'cloud', sourceStep:4 },
            { value:'\n当前：' }, { sourceFieldId:'cloud', sourceStep:5 },
          ] },
        ] },
      ] } } } },
    { type:'record:add', tableId, record:{ id:'row', values:{ field_1:'点击时', link:['external'] } } },
    { type:'record:add', tableId, record:{ id:'other', values:{ field_1:'其他行', link:['external'] } } },
  ]);
  const created = await h.request('/api/projects', { cookie, body:{ name:'延迟查找的两种范围', accessMode:'wps',
    resources:[createResource('smartTable', { id:'inventory', smartTable })] } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const { project, token } = created.data;
  const base = `/api/projects/${project.id}`, route = base + '/smart-button-delays';
  const started = await h.request(route, { token, body:{
    requestId:'lookup_scopes', expectedRevision:project.revision, sourceId:'resource:inventory', tableId, fieldId:'button', recordId:'row',
  } });
  assert.equal(started.status, 202, JSON.stringify(started.data));
  assert.equal(started.data.status, 'waiting');
  address = 'https://example.org/after-click';
  let execution;
  for (let count = 0; count < 100; count++) {
    const run = await h.request(`${route}/lookup_scopes`, { token });
    assert.equal(run.status, 200);
    execution = run.data;
    if (execution.status !== 'waiting') break;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  assert.equal(execution.status, 'completed', JSON.stringify(execution));
  assert.equal(execution.stopped, undefined);
  const saved = (await h.request(base, { token })).data.project.resources[0].smartTable.tables[0];
  const row = saved.records.find(record => record.id === 'row');
  assert.deepEqual(row.values.clicked, { label:'点击时', address:'https://example.org/at-click' });
  assert.deepEqual(row.values.matching, { label:'等待前写入', address:'https://example.org/after-click' });
  assert.equal(row.values.summary, '触发：https://example.org/at-click\n当前：https://example.org/after-click');
  assert.equal(saved.records.find(record => record.id === 'other').values.field_1, '其他行');
});

test('delayed button branches request WPS data only for paths that can match the clicked record', { timeout:15000 }, async t => {
  const tableId = 'table_1', wpsSource = { driveId:'drive', fileId:'branch_source' };
  const source = applySmartDocumentOperations(createSmartDocument(), [
    { type:'field:add', tableId, field:{ id:'website', title:'地址', type:'url' } },
    { type:'record:add', tableId, record:{ id:'external', values:{ website:'https://example.org/catalogue' } } },
  ]);
  let reads = 0, denied = true;
  const h = await hostWpsApplication({ wpsCloudRelationFiles:{}, wpsCloudDbsheet:{ async read({ driveId, fileId }) {
    assert.deepEqual({ driveId, fileId }, wpsSource);
    reads++;
    if (denied) throw Object.assign(Error('没有源文件权限'), { status:403 });
    return { document:source };
  } } });
  t.after(() => h.close());
  const cookie = await h.nodeLogin();
  const branch = (value, steps) => ({ title:value, conditions:[{ fieldId:'path', operator:'eq', value }], steps });
  const smartTable = applySmartDocumentOperations(createSmartDocument(), [
    { type:'field:add', tableId, field:{ id:'path', title:'路线', type:'text' } },
    { type:'field:add', tableId, field:{ id:'destination', title:'链接', type:'url' } },
    { type:'field:add', tableId, field:{ id:'link', title:'关联', type:'recordLink', recordLinkSettings:{ wpsSource, tableId, multiple:true } } },
    { type:'field:add', tableId, field:{ id:'cloud', title:'查找链接', type:'lookup',
      lookupSettings:{ source:'relation', linkFieldId:'link', targetFieldId:'website', aggregation:'Origin' } } },
    { type:'field:add', tableId, field:{ id:'button', title:'执行', type:'button', buttonSettings:{ label:'执行', color:'blue',
      successMessage:'', action:{ type:'sequence', steps:[
        { type:'updateRecord', fieldId:'path', value:'外部' }, { type:'delay', seconds:1 },
        { type:'branch', branches:[
          branch('外部', [{ type:'updateRecord', updates:[{ fieldId:'destination', hyperlink:{
            label:{ value:'目录' }, address:{ sourceFieldId:'cloud' },
          } }] }]),
          branch('本机', [{ type:'updateRecord', fieldId:'field_1', value:'本机已完成' }]),
        ] },
      ] } } } },
    { type:'record:add', tableId, record:{ id:'row', values:{ field_1:'初始', path:'本机', link:['external'] } } },
  ]);
  const created = await h.request('/api/projects', { cookie, body:{ name:'分支数据权限', accessMode:'wps',
    resources:[createResource('smartTable', { id:'inventory', smartTable })] } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const { project, token } = created.data;
  const base = `/api/projects/${project.id}`, route = base + '/smart-button-delays';
  const start = (requestId, expectedRevision) => h.request(route, { token, body:{
    requestId, expectedRevision, sourceId:'resource:inventory', tableId, fieldId:'button', recordId:'row',
  } });
  const snapshot = async () => (await h.request(base, { token })).data.project;
  const values = saved => saved.resources[0].smartTable.tables[0].records.find(row => row.id === 'row').values;
  async function finish(requestId) {
    for (let count = 0; count < 100; count++) {
      const run = await h.request(`${route}/${requestId}`, { token });
      assert.equal(run.status, 200);
      if (run.data.status !== 'waiting') return run.data;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.fail('the delayed run did not settle');
  }
  const local = await start('local_branch', project.revision);
  assert.equal(local.status, 202, JSON.stringify(local.data));
  assert.equal(values(await snapshot()).path, '外部', 'the write before waiting must not change which branch matches');
  assert.equal((await finish('local_branch')).status, 'completed');
  const saved = await snapshot();
  assert.equal(values(saved).field_1, '本机已完成');
  assert.equal(values(saved).destination ?? null, null);
  assert.equal(reads, 0);

  assert.equal((await start('needs_grant', saved.revision)).data.code, 'BUTTON_WPS_SOURCE_AUTHORIZE');
  await h.nodeAuthorizeCloud(cookie, { relation:true });
  assert.equal((await start('denied_branch', saved.revision)).data.code, 'BUTTON_WPS_SOURCE_FORBIDDEN');
  assert.equal(reads, 1);
  denied = false;
  assert.equal((await start('authorized_branch', saved.revision)).status, 202);
  assert.equal((await finish('authorized_branch')).status, 'completed');
  assert.deepEqual(values(await snapshot()).destination, { address:'https://example.org/catalogue', label:'目录' });
});

test('a published WPS association question reads and validates records using only the filler’s grant', { timeout:30000 }, async t => {
  const wpsSource = { driveId:'source_drive', fileId:'source_file' };
  const source = applySmartDocumentOperations(createSmartDocument(), [
    { type:'field:add', tableId:'table_1', field:{ id:'amount', title:'数量', type:'number' } },
    { type:'field:add', tableId:'table_1', field:{ id:'private_value', title:'私有列', type:'text' } },
    { type:'record:add', tableId:'table_1', record:{ id:'choice', values:{ field_1:'可选来源', amount:2, private_value:'不得回传' } } },
    { type:'record:add', tableId:'table_1', record:{ id:'filtered', values:{ field_1:'不可选来源', amount:9 } } },
    { type:'view:add', tableId:'table_1', view:{ id:'visible', title:'授权来源视图', type:'grid', options:{
      titleFieldId:'amount', hiddenFieldIds:['private_value'], filters:[{ fieldId:'amount', operator:'lt', value:9 }],
    } } },
  ]);
  const tokens = [];
  let onlyToken, release, entered;
  const h = await hostWpsApplication({ wpsCloudRelationFiles:{}, wpsCloudDbsheet:{ async read({ driveId, fileId, accessToken }) {
    assert.deepEqual({ driveId, fileId }, wpsSource);
    tokens.push(accessToken);
    if (onlyToken && onlyToken !== accessToken) throw Object.assign(Error('源文件拒绝访问'), { status:403, code:'WPS_CLOUD_SOURCE_FORBIDDEN' });
    if (entered) { entered(); await new Promise(resolve => { release = resolve; }); }
    return { title:'不应出现在填报数据中的源文件名', document:source };
  } } });
  t.after(() => h.close());
  const owner = await h.nodeLogin();
  await h.nodeAuthorizeCloud(owner, { relation:true });
  const tableId = 'table_1', viewId = 'intake', resourceId = 'intake_file';
  const document = applySmartDocumentOperations(createSmartDocument(), [
    { type:'field:add', tableId, field:{ id:'link', title:'选择物料', type:'recordLink', recordLinkSettings:{
      wpsSource, tableId:'table_1', viewId:'visible', displayFieldIds:['field_1', 'amount'], multiple:false,
    } } },
    { type:'view:add', tableId, view:{ id:viewId, title:'合成表单', type:'form' } },
  ]);
  const created = await h.request('/api/projects', { body:{ name:'合成分享工程', password:'synthetic-editor',
    resources:[createResource('smartTable', { id:resourceId, smartTable:document })] } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const { project, token } = created.data;
  const admin = (action, extras = {}) => h.request(`/api/projects/${project.id}/smart-form-publication`, {
    token, body:{ action, resourceId, tableId, viewId, ...extras },
  });
  const status = (await admin('status')).data;
  assert.deepEqual(status.linkOptions?.map(({ id, cloudSource }) => [id, cloudSource]), [['link', true]]);
  const settings = { audience:'anyone', questionIds:['field_1','link'] };
  assert.equal((await admin('publish', settings)).data.code, 'FORM_LINKS_REQUIRE_APPROVAL');
  const published = await admin('publish', { ...settings, expectedLinksConfigRevision:status.linksConfigRevision });
  assert.equal(published.status, 200, JSON.stringify(published.data));
  const path = `/api/smart-forms/${project.id}/${published.data.shareId}`;
  const schema = await h.request(path);
  assert.equal(schema.status, 200, JSON.stringify(schema.data));
  const schemaRevision = schema.data.schemaRevision;
  assert.doesNotMatch(JSON.stringify(schema.data), /source_drive|source_file|可选来源|授权来源视图/u);
  const candidates = (cookie, body = {}) => h.request(path + '/preview', {
    cookie, body:{ schemaRevision, questionId:'link', values:{}, ...body },
  });
  const submit = (cookie, requestId, link) => h.request(path + '/submissions', {
    cookie, body:{ schemaRevision, requestId, values:{ field_1:'新的回答', ...(link ? { link } : {}) } },
  });
  assert.equal((await candidates()).data.code, 'FORM_WPS_SOURCE_LOGIN');
  assert.equal((await submit(undefined, 'unauthorized', ['choice'])).data.code, 'FORM_WPS_SOURCE_LOGIN');
  assert.equal(tokens.length, 0);
  assert.equal((await candidates(owner, { questionId:'field_1' })).status, 422);
  assert.equal((await candidates(owner, { schemaRevision:'0'.repeat(64) })).status, 409);
  assert.equal(tokens.length, 0);
  const own = await candidates(owner);
  assert.equal(own.status, 200, JSON.stringify(own.data));
  assert.deepEqual(own.data.candidates.records, [{ id:'choice', values:{ field_1:'可选来源', amount:2 } }]);
  assert.deepEqual(own.data.candidates.fields.map(field => field.id), ['field_1','amount']);
  const reader = await h.nodeLogin('reader');
  assert.equal((await candidates(reader)).data.code, 'FORM_WPS_SOURCE_AUTHORIZE');
  await h.nodeAuthorizeCloud(reader, { relation:true });
  onlyToken = tokens[0];
  assert.equal((await candidates(reader)).data.code, 'FORM_WPS_SOURCE_FORBIDDEN');
  assert.notEqual(tokens.at(-1), onlyToken);
  assert.equal((await submit(reader, 'forbidden', ['choice'])).data.code, 'FORM_WPS_SOURCE_FORBIDDEN');
  const deniedReads = tokens.length;
  assert.equal((await submit(undefined, 'optional')).status, 200);
  assert.equal((await submit(reader, 'reader_skipped_optional')).status, 200);
  assert.equal(tokens.length, deniedReads, 'Skipping the optional association requires no source read');
  onlyToken = undefined;
  assert.equal((await submit(reader, 'out_of_scope', ['filtered'])).status, 422);
  assert.equal((await submit(reader, 'authorized', ['choice'])).status, 200);
  const reading = new Promise(resolve => { entered = resolve; });
  const revoked = candidates(reader);
  await reading;
  try {
    const logout = await h.request('/api/auth/wps/logout', { cookie:reader, body:{} });
    assert.equal(logout.status, 200);
  } finally { entered = undefined; release?.(); }
  assert.equal((await revoked).data.code, 'FORM_WPS_SOURCE_LOGIN');
  const reads = tokens.length;
  assert.equal((await submit(reader, 'authorized', ['choice'])).status, 200);
  assert.equal(tokens.length, reads, 'A confirmed retry must not re-read the source');
  const saved = await h.request(`/api/projects/${project.id}`, { token });
  const rows = saved.data.project.resources[0].smartTable.tables[0].records;
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map(row => row.values.link), [null, null, ['choice']]);
  assert.doesNotMatch(JSON.stringify(saved.data), /不得回传|可选来源/u);
});

test('WPS relation readers can retrieve only saved sources with their own separate grant', async t => {
  const wpsSource = { driveId: 'drive_a', fileId: 'remote_a' };
  const remote = applySmartDocumentOperations(createSmartDocument(), [
    { type: 'record:add', tableId: 'table_1', record: { id: 'remote_record', values: { field_1: '云端合成记录' } } },
  ]);
  const seen = new Set();
  const origins = [];
  let denySource = false;
  const sourceUrl = 'https://365.kdocs.cn/l/synthetic-source';
  const h = await hostWpsApplication({ wpsCloudFiles: {
    list({ accessToken, relation, view }) {
      assert.equal(relation, true);
      origins.push(view);
      assert.match(accessToken, /^[a-f0-9]{48}$/u);
      return { items: [{ kind: 'file', name: '云表.dbt', ...wpsSource, selectable: true }] };
    },
  }, wpsCloudDbsheet: {
    read({ accessToken, driveId, fileId }) {
      assert.match(accessToken, /^[a-f0-9]{48}$/u);
      assert.deepEqual({ driveId, fileId }, wpsSource);
      if (denySource) throw Object.assign(Error('源文件拒绝访问'), { code: 'WPS_CLOUD_SOURCE_FORBIDDEN', status: 403 });
      seen.add(accessToken);
      return { title: '云表', document: remote, url: sourceUrl + '?transient=1' };
    },
  } });
  t.after(() => h.close());
  const ownerCookie = await h.nodeLogin();
  const project = await h.request('/api/projects', { cookie: ownerCookie, body: { name: '云关联权限', accessMode: 'wps',
    wpsMembers: [{ companyId: 'company', userId: 'reader', role: 'reader' }] } });
  assert.equal(project.status, 201);
  const { id, revision } = project.data.project;
  const base = `/api/projects/${id}/wps-cloud-relations`;
  const owner = { cookie: ownerCookie, token: project.data.token };
  const entries = { entries: [wpsSource] };
  assert.equal((await h.request(`${base}/select`, { ...owner, body: entries })).status, 401);
  assert.match((await h.nodeAuthorizeCloud(ownerCookie)).headers.get('location'), /flow=cloud-files$/u);
  assert.equal((await h.request(`${base}/status`, owner)).data.authorized, false);
  assert.match((await h.nodeAuthorizeCloud(ownerCookie, { relation: true })).headers.get('location'), /flow=cloud-relations$/u);
  assert.equal((await h.request(`${base}?view=recent`, owner)).data.items[0].fileId, wpsSource.fileId);
  assert.equal((await h.request(`${base}?view=sharedByMe`, owner)).data.items[0].fileId, wpsSource.fileId);
  assert.equal((await h.request(`${base}?view=starred`, owner)).data.items[0].fileId, wpsSource.fileId);
  assert.equal((await h.request(`${base}?view=frequent`, owner)).data.items[0].fileId, wpsSource.fileId);
  assert.equal((await h.request(`/api/projects/${id}/wps-cloud-files?view=sharedByMe`, owner)).status, 400);
  assert.deepEqual(origins, ['recent', 'sharedByMe', 'starred', 'frequent']);
  assert.equal((await h.request(`${base}/read`, { ...owner, body: entries })).status, 403);
  const selected = await h.request(`${base}/select`, { ...owner, body: entries });
  assert.equal(selected.status, 200);
  assert.equal(selected.data.source.id, smartWpsRelationSourceId(wpsSource));
  assert.deepEqual(selected.data.source.document, remote);
  assert.equal(selected.data.source.url, sourceUrl);
  const ownerSync = selected.data.source.updatedAt;
  assert.ok(Number.isFinite(Date.parse(ownerSync)));
  assert.equal((await h.request(`${base}/select`, { ...owner, body: { ...entries, refresh:true } })).status, 400);
  const smartTable = applySmartDocumentOperations(createSmartDocument(), [
    { type: 'field:add', tableId: 'table_1', field: { id: 'link', title: '关联云表', type: 'recordLink',
      recordLinkSettings: { wpsSource, tableId: 'table_1', multiple: true } } },
    { type: 'record:add', tableId: 'table_1', record: { id: 'test_record', values: { field_1: '项目记录', link: ['remote_record'] } } },
  ]);
  const saved = await h.request(`/api/v1/projects/${id}/operations`, { token: owner.token, body: {
    requestId: 'save_cloud_relation', expectedRevision: revision, ops: [{ kind: 'resource:add',
      resource: { id: 'linked_table', name: '项目表', type: 'smartTable', smartTable } }],
  } });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.doesNotMatch(JSON.stringify(saved.data), /云端合成记录/u);
  assert.doesNotMatch(JSON.stringify(saved.data), /synthetic-source/u);
  assert.equal((await h.request(`${base}/read`, { ...owner, body: entries })).data.source.updatedAt, ownerSync);
  const readerCookie = await h.nodeLogin('reader');
  const joined = await h.request(`/api/projects/${id}/join`, { cookie: readerCookie, body: {} });
  const reader = { cookie: readerCookie, token: joined.data.token, body: entries };
  assert.equal((await h.request(`${base}/read`, reader)).status, 401);
  await h.nodeAuthorizeCloud(readerCookie, { relation: true });
  assert.equal((await h.request(`${base}/select`, reader)).status, 403);
  assert.equal((await h.request(`${base}?view=sharedByMe`, { cookie: reader.cookie, token: reader.token })).status, 403);
  const read = await h.request(`${base}/read`, reader);
  assert.equal(read.status, 200);
  assert.equal(read.headers.get('cache-control'), 'no-store');
  assert.deepEqual(read.data.source.document, remote);
  assert.equal(read.data.source.url, sourceUrl);
  assert.equal(seen.size, 2);
  assert.equal((await h.request(`${base}/read`, { ...reader, body: { ...entries, refresh:'true' } })).status, 400);
  // The in-memory provider can serve both requests within the same clock tick.
  // Start the manual refresh in a distinct millisecond before comparing ISO times.
  while (Date.now() === Date.parse(read.data.source.updatedAt)) await new Promise(resolve => setTimeout(resolve, 1));
  const refreshed = await h.request(`${base}/read`, { ...reader, body: { ...entries, refresh:true } });
  assert.ok(refreshed.data.source.updatedAt > read.data.source.updatedAt);
  assert.equal((await h.request(`${base}/read`, { ...owner, body: entries })).data.source.updatedAt, ownerSync);
  denySource = true;
  const denied = await h.request(`${base}/read`, { ...reader, body: { ...entries, refresh:true } });
  assert.equal(denied.status, 403);
  assert.equal(denied.data.source, undefined);
});

test('WPS Wiki browsing keeps separate account grants and rechecks ordinary file access before resolving a source', async t => {
  const wpsSource = { driveId: 'wiki_original_drive', fileId: 'wiki_original_file' };
  const wikiTokens = new Set(), relationTokens = new Set();
  let revoked = false;
  const h = await hostWpsApplication({ wpsCloudWiki: true, wpsCloudRelationFiles: {
    list() { return { items: [] }; },
    listWiki({ accessToken, spaceId }) {
      wikiTokens.add(accessToken);
      if (revoked) throw Object.assign(Error('模拟授权过期'), { status: 401, code: 'WPS_CLOUD_REAUTHORIZE' });
      return spaceId ? { items: [{ kind: 'file', spaceId, nodeId: 'node', name: '知识库台账.dbt', selectable: true }] }
        : { items: [{ kind: 'library', spaceId: 'space', name: '知识库' }] };
    },
    resolveWikiFile({ accessToken, fileAccessToken, spaceId, nodeId }) {
      assert.deepEqual([spaceId, nodeId], ['space', 'node']);
      assert.ok(wikiTokens.has(accessToken));
      assert.notEqual(fileAccessToken, accessToken);
      relationTokens.add(fileAccessToken);
      return wpsSource;
    },
  }, wpsCloudDbsheet: { read({ accessToken, driveId, fileId }) {
    assert.deepEqual({ driveId, fileId }, wpsSource);
    assert.ok(relationTokens.has(accessToken));
    return { title: '知识库台账', document: createSmartDocument() };
  } } });
  t.after(() => h.close());
  const cookie = await h.nodeLogin();
  const created = await h.request('/api/projects', { cookie, body: { name: '知识库关联权限', accessMode: 'wps',
    wpsMembers: [{ companyId: 'company', userId: 'reader', role: 'reader' }] } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const base = `/api/projects/${created.data.project.id}`, relation = `${base}/wps-cloud-relations`;
  const owner = { cookie, token: created.data.token }, entries = { spaceId: 'space', nodeId: 'node' };
  assert.deepEqual((await h.request(`${relation}/wiki/status`, owner)).data, { available: true, authorized: false });
  assert.equal((await h.request(`${relation}/wiki`, owner)).data.code, 'WPS_WIKI_REAUTHORIZE');
  await h.nodeAuthorizeCloud(cookie, { wiki: true });
  assert.equal((await h.request(`${relation}/wiki`, owner)).data.items[0].spaceId, 'space');
  assert.equal((await h.request(`${relation}/wiki?spaceId=space`, owner)).headers.get('cache-control'), 'no-store');
  assert.equal((await h.request(`${relation}/wiki/select`, { ...owner, body: entries })).data.code, 'WPS_CLOUD_REAUTHORIZE');
  await h.nodeAuthorizeCloud(cookie, { relation: true });
  const chosen = await h.request(`${relation}/wiki/select`, { ...owner, body: entries });
  assert.equal(chosen.status, 200, JSON.stringify(chosen.data));
  assert.deepEqual(chosen.data.source.wpsSource, wpsSource);
  const readerCookie = await h.nodeLogin('reader');
  const joined = await h.request(`${base}/join`, { cookie: readerCookie, body: {} });
  const reader = { cookie: readerCookie, token: joined.data.token };
  assert.deepEqual((await h.request(`${relation}/wiki/status`, reader)).data, { available: true, authorized: false });
  assert.equal((await h.request(`${relation}/wiki`, { ...owner, cookie: readerCookie })).status, 401);
  await h.nodeAuthorizeCloud(readerCookie, { wiki: true });
  assert.equal((await h.request(`${relation}/wiki`, reader)).status, 403);
  revoked = true;
  assert.equal((await h.request(`${relation}/wiki`, owner)).data.code, 'WPS_WIKI_REAUTHORIZE');
  assert.deepEqual((await h.request(`${relation}/wiki/status`, owner)).data, { available: true, authorized: false });
  assert.deepEqual((await h.request(`${relation}/status`, owner)).data, { available: true, authorized: true });
});

test('an enabled external task checks again at its own deadline without waiting for the inbox tick', async t => {
  const tableId = 'table_1';
  const wpsSource = { driveId:'drive', fileId:'task_activation_source' };
  const readerId = smartAutomationContactId({ appId:'browser_fixture_app', companyId:'company', userId:'reader' });
  const start = Date.now(), testDate = Date.parse('2026-12-02T09:45:11Z');
  let title = '来源初值', elapsedDuringRead = 0, reads = 0;
  const now = () => testDate + Date.now() - start + elapsedDuringRead;
  const h = await hostWpsApplication({ automationNow:now, automationTickMs:60_000,
    wpsCloudRelationFiles:{}, wpsCloudDbsheet:{ read({ driveId, fileId }) {
      assert.deepEqual({ driveId, fileId }, wpsSource);
      reads++;
      const document = applySmartDocumentOperations(createSmartDocument(), [
        { type:'record:add', tableId, record:{ id:'linked', values:{ field_1:title } } },
      ]);
      // Leave one second until the next source deadline while keeping the inbox tick sixty seconds away.
      if (reads === 1) elapsedDuringRead = 29_000;
      return { title:'合成来源表', document };
    } },
  });
  t.after(() => h.close());
  const paused = applySmartDocumentOperations(createSmartDocument(), [
    { type:'field:add', tableId, field:{ id:'cloud', title:'物料来源', type:'recordLink',
      recordLinkSettings:{ wpsSource, tableId, multiple:true } } },
    { type:'field:add', tableId, field:{ id:'contacts', title:'联系人', type:'contact' } },
    { type:'field:add', tableId, field:{ id:'notice', title:'外部变更提醒', type:'automation',
      automationSettings:{ trigger:'updated', triggerFieldId:'cloud', contactFieldId:'contacts', enabled:false } } },
    { type:'record:add', tableId, record:{ id:'row', values:{ field_1:'项目记录', cloud:['linked'],
      contacts:[{ id:readerId, name:'测试收件人' }] } } },
  ]);
  const cookie = await h.nodeLogin();
  const created = await h.request('/api/projects', { cookie, body:{ name:'合成任务首次启用', accessMode:'wps',
    wpsMembers:[{ companyId:'company', userId:'reader', role:'reader' }],
    resources:[createResource('smartTable', { id:'inventory', smartTable:paused })] } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const { id, revision } = created.data.project;
  assert.equal((await h.nodeAuthorizeCloud(cookie, { relation:true })).status, 303);
  const readerCookie = await h.nodeLogin('reader');
  const reader = await h.request(`/api/projects/${id}/join`, { cookie:readerCookie, body:{} });
  assert.equal(reader.status, 200);
  const inbox = async () => (await h.request(`/api/projects/${id}/smart-notifications`, { cookie:readerCookie, token:reader.data.token })).data;
  const enabled = structuredClone(paused);
  enabled.tables[0].fields.find(field => field.id === 'notice').automationSettings.enabled = true;
  const save = expectedRevision => h.request(`/api/v1/projects/${id}/operations`, { token:created.data.token, body:{
    requestId:'activate_external_task', expectedRevision, ops:[{ kind:'resource:update', resourceId:'inventory',
      patch:{ smartTable:enabled }, expected:{ smartTable:paused } }],
  } });
  assert.equal((await save(revision + 1)).status, 409);
  assert.equal(reads, 0);
  assert.equal((await save(revision)).status, 200);
  async function until(check, description) {
    for (let attempt = 0; attempt < 120; attempt++) {
      if (await check()) return;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.fail(description);
  }
  await until(() => reads === 1, 'the saved task schedules its first read at the current time');
  assert.equal((await inbox()).unread, 0, 'activation establishes a baseline without notifying');
  title = '来源后续变化';
  await until(async () => (await inbox()).unread === 1, 'the source deadline wakes the reader between inbox ticks');
  assert.equal((await inbox()).notices[0].fieldId, 'notice');
  assert.equal(reads, 2);
});

test('a slow WPS source cannot hold free background slots or delay another source reminder', async t => {
  const tableId = 'table_1';
  const recipient = smartAutomationContactId({ appId:'browser_fixture_app', companyId:'company', userId:'reader' });
  const fileIds = Array.from({ length:6 }, (_, index) => 'watch_' + index);
  const slow = Promise.withResolvers();
  const reads = new Map();
  let now = Date.parse('2026-12-02T09:45:11Z'), active = 0, peak = 0;
  let lastTitle = '初始值';
  const h = await hostWpsApplication({ automationNow:() => now, automationTickMs:25,
    wpsCloudRelationFiles:{}, wpsCloudDbsheet:{ async read({ fileId }) {
      reads.set(fileId, (reads.get(fileId) ?? 0) + 1);
      peak = Math.max(peak, ++active);
      try {
        if (fileId === fileIds[0]) await slow.promise;
        else await new Promise(resolve => setTimeout(resolve, 8));
        const title = fileId === fileIds.at(-1) ? lastTitle : '初始值';
        const document = applySmartDocumentOperations(createSmartDocument(), [
          { type:'record:add', tableId, record:{ id:'linked', values:{ field_1:title } } },
        ]);
        return { title:'合成来源', document };
      } finally { active--; }
    } },
  });
  t.after(() => h.close());
  async function until(check, description) {
    for (let attempt = 0; attempt < 80; attempt++) {
      if (await check()) return;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.fail(description);
  }

  try {
    const links = fileIds.flatMap((fileId, index) => [
      { type:'field:add', tableId, field:{ id:'cloud' + index, title:'来源' + index, type:'recordLink',
        recordLinkSettings:{ wpsSource:{ driveId:'drive', fileId }, tableId, multiple:true } } },
      { type:'field:add', tableId, field:{ id:'notice' + index, title:'提醒' + index, type:'automation',
        automationSettings:{ trigger:'updated', triggerFieldId:'cloud' + index, contactFieldId:'contacts', enabled:true } } },
    ]);
    const smartTable = applySmartDocumentOperations(createSmartDocument(), [
      { type:'field:add', tableId, field:{ id:'contacts', title:'联系人', type:'contact' } },
      ...links,
      { type:'record:add', tableId, record:{ id:'row', values:{
        field_1:'项目记录', contacts:[{ id:recipient, name:'测试收件人' }],
        ...Object.fromEntries(fileIds.map((_, index) => ['cloud' + index, ['linked']])),
      } } },
    ]);
    const cookie = await h.nodeLogin();
    const created = await h.request('/api/projects', { cookie, body:{ name:'合成多来源提醒', accessMode:'wps',
      wpsMembers:[{ companyId:'company', userId:'reader', role:'reader' }],
      resources:[createResource('smartTable', { id:'inventory', smartTable })] } });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const base = '/api/projects/' + created.data.project.id;
    const readerCookie = await h.nodeLogin('reader');
    const reader = await h.request(base + '/join', { cookie:readerCookie, body:{} });
    assert.equal(reader.status, 200, JSON.stringify(reader.data));
    const inbox = async () => (await h.request(base + '/smart-notifications', {
      cookie:readerCookie, token:reader.data.token,
    })).data;
    h.setActor('owner');
    const authorized = await h.nodeAuthorizeCloud(cookie, { relation:true });
    assert.equal(authorized.headers.get('location'), '/wps-auth-complete.html?flow=cloud-relations');
    await until(() => reads.size === fileIds.length && active === 1, 'all other sources establish their baseline while one is blocked');
    assert.equal(peak, 4, 'the scheduler enforces the four-source concurrency limit');
    assert.equal((await inbox()).unread, 0, 'baselines do not notify');
    lastTitle = '来源已变更';
    now += 30_000;
    await until(async () => (await inbox()).unread === 1, 'the late source reports its change before the first source returns');
    assert.equal(reads.get(fileIds[0]), 1, 'one source group never has two reads in flight');
    assert.deepEqual((await inbox()).notices.map(notice => notice.fieldId), ['notice5']);
  } finally { slow.resolve(); }
});

test('a new owner grant restores saved external tasks without a foreground read in either authorization order', async t => {
  const tableId = 'table_1', wpsSource = { driveId:'drive', fileId:'authorized_task_source' };
  const recipient = smartAutomationContactId({ appId:'browser_fixture_app', companyId:'company', userId:'reader' });
  const reads = [];
  let title = '合成初值', now = Date.parse('2026-12-02T09:45:11Z');
  const h = await hostWpsApplication({ automationNow:() => now, automationTickMs:25,
    wpsCloudRelationFiles:{}, wpsCloudDbsheet:{ read({ driveId, fileId }) {
      assert.deepEqual({ driveId, fileId }, wpsSource);
      reads.push(title);
      const document = applySmartDocumentOperations(createSmartDocument(), [
        { type:'record:add', tableId, record:{ id:'linked', values:{ field_1:title } } },
      ]);
      return { title:'合成来源', document };
    } },
  });
  t.after(() => h.close());
  const smartTable = applySmartDocumentOperations(createSmartDocument(), [
    { type:'field:add', tableId, field:{ id:'cloud', title:'关联', type:'recordLink',
      recordLinkSettings:{ wpsSource, tableId, multiple:true } } },
    { type:'field:add', tableId, field:{ id:'contacts', title:'联系人', type:'contact' } },
    { type:'field:add', tableId, field:{ id:'notice', title:'外部变更提醒', type:'automation',
      automationSettings:{ trigger:'updated', triggerFieldId:'cloud', contactFieldId:'contacts', enabled:true } } },
    { type:'record:add', tableId, record:{ id:'row', values:{ field_1:'目标记录', cloud:['linked'],
      contacts:[{ id:recipient, name:'测试读者' }] } } },
  ]);
  let owner = await h.nodeLogin();
  const created = await h.request('/api/projects', { cookie:owner, body:{ name:'合成授权恢复', accessMode:'wps',
    wpsMembers:[{ companyId:'company', userId:'reader', role:'reader' }],
    resources:[createResource('smartTable', { id:'inventory', smartTable })] } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const base = `/api/projects/${created.data.project.id}`;
  const join = cookie => h.request(base + '/join', { cookie, body:{} });
  const reader = await h.nodeLogin('reader');
  const joined = await join(reader);
  assert.equal(joined.status, 200);
  const inbox = async () => (await h.request(base + '/smart-notifications', { token:joined.data.token })).data;
  await h.nodeAuthorizeCloud(reader, { relation:true });
  await new Promise(resolve => setTimeout(resolve, 75));
  assert.deepEqual(reads, [], 'a reader grant cannot start project-wide monitoring');

  async function until(check, description) {
    for (let attempt = 0; attempt < 60; attempt++) {
      if (await check()) return;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.fail(description);
  }

  h.setActor('owner');
  await h.nodeAuthorizeCloud(owner, { relation:true });
  await until(() => reads.length === 1, 'authorization starts a baseline for the already joined owner');
  assert.equal((await inbox()).unread, 0);
  title = '授权后的变更';
  now += 30_000;
  await until(async () => (await inbox()).unread === 1, 'the next background observation generates one notice');
  assert.equal((await h.request('/api/auth/wps/logout', { cookie:owner, method:'POST' })).status, 200);

  owner = await h.nodeLogin();
  title = '退出期间的变更';
  now += 30_000;
  await h.nodeAuthorizeCloud(owner, { relation:true });
  await new Promise(resolve => setTimeout(resolve, 75));
  assert.equal(reads.length, 2, 'the fresh login has not joined this project');
  assert.equal((await join(owner)).status, 200);
  await until(() => reads.length === 3, 'joining with a current grant starts a new baseline');
  assert.equal((await inbox()).unread, 1, 'a new grant does not replay changes made while signed out');
  assert.equal((await join(owner)).status, 200);
  await new Promise(resolve => setTimeout(resolve, 75));
  assert.equal(reads.length, 3, 'joining again keeps the current baseline and polling interval');
  title = '重新授权后的变更';
  now += 30_000;
  await until(async () => (await inbox()).unread === 2, 'monitoring continues after the owner rejoins');
  assert.deepEqual(reads, ['合成初值', '授权后的变更', '退出期间的变更', '重新授权后的变更']);
});

test('authorized WPS title refresh and background reads notify the assigned contact without storing remote titles', async t => {
  const wpsSource = { driveId:'drive', fileId:'reminder_source' };
  const readerId = smartAutomationContactId({ appId:'browser_fixture_app', companyId:'company', userId:'reader' });
  const tableId = 'table_1';
  const originalSource = createSmartDocument();
  let linkedTitle = 'Private source label 1', unlinkedTitle = 'Unrelated source row', denied = false;
  let delayNextRead, providerReads = 0;
  let now = Date.parse('2026-12-02T09:45:11Z');
  const h = await hostWpsApplication({ automationNow:() => now, automationTickMs:25,
    wpsCloudRelationFiles:{}, wpsCloudDbsheet:{ read({ signal }) {
      providerReads++;
      if (denied) throw Object.assign(Error('source denied'), { status:403, code:'WPS_CLOUD_SOURCE_FORBIDDEN' });
      const snapshot = { title:'Private WPS document title', document:applySmartDocumentOperations(originalSource, [
        { type:'record:add', tableId, record:{ id:'linked', values:{ field_1:linkedTitle } } },
        { type:'record:add', tableId, record:{ id:'other', values:{ field_1:unlinkedTitle } } },
      ]) };
      const delay = delayNextRead;
      delayNextRead = undefined;
      return delay ? delay(signal).then(() => snapshot) : snapshot;
    } },
  });
  t.after(() => h.close());
  const smartTable = applySmartDocumentOperations(createSmartDocument(), [
    { type:'field:add', tableId, field:{ id:'cloud', title:'物料来源', type:'recordLink',
      recordLinkSettings:{ wpsSource, tableId, multiple:true } } },
    { type:'field:add', tableId, field:{ id:'contacts', title:'联系人', type:'contact' } },
    { type:'field:add', tableId, field:{ id:'ready', title:'接受提醒', type:'checkbox' } },
    ...['notice', 'conditional'].map(id => ({ type:'field:add', tableId, field:{ id, title:id === 'notice' ? '物料变更提醒' : '条件提醒',
      type:'automation', automationSettings:{ trigger:'updated', triggerFieldId:'cloud', contactFieldId:'contacts', enabled:true,
        ...(id === 'conditional' ? { conditions:[{ fieldId:'ready', operator:'eq', value:true }] } : {}) } } })),
    { type:'record:add', tableId, record:{ id:'row', values:{ field_1:'项目记录', cloud:['linked'],
      contacts:[{ id:readerId, name:'测试收件人' }], ready:false } } },
  ]);
  const cookie = await h.nodeLogin();
  const created = await h.request('/api/projects', { cookie, body:{ name:'合成外部提醒', accessMode:'wps',
    wpsMembers:[{ companyId:'company', userId:'reader', role:'reader' }],
    resources:[createResource('smartTable', { id:'inventory', smartTable })] } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const { id, revision } = created.data.project;
  const owner = { cookie, token:created.data.token };
  const base = `/api/projects/${id}`;
  const readSource = (session = owner, extras = {}) => h.request(base + '/wps-cloud-relations/read', {
    ...session, body:{ entries:[wpsSource], ...extras },
  });
  await h.nodeAuthorizeCloud(cookie, { relation:true });
  const readerCookie = await h.nodeLogin('reader');
  const joined = await h.request(base + '/join', { cookie:readerCookie, body:{} });
  assert.equal(joined.status, 200);
  const reader = { cookie:readerCookie, token:joined.data.token };
  const inbox = async () => (await h.request(base + '/smart-notifications', reader)).data;
  await h.nodeAuthorizeCloud(readerCookie, { relation:true });
  assert.equal((await readSource()).status, 200);
  assert.equal((await inbox()).unread, 0);
  unlinkedTitle += ' changed';
  assert.equal((await readSource(owner, { refresh:true })).status, 200);
  assert.equal((await inbox()).unread, 0);
  linkedTitle = 'Private source label 2';
  now += 2000;
  assert.equal((await readSource(reader)).status, 200);
  assert.equal((await inbox()).unread, 0, 'a reader does not create project-wide reminders');
  assert.deepEqual((await Promise.all([readSource(), readSource()])).map(result => result.status), [200, 200]);
  const { notices } = await inbox();
  assert.deepEqual(notices.map(({ id:_, ...notice }) => notice), [{
    sourceId:'resource:inventory', tableId, recordId:'row', fieldId:'notice', tableTitle:smartTable.tables[0].title,
    fieldTitle:'物料变更提醒', recordTitle:'项目记录', trigger:'updated', createdAt:new Date(now).toISOString(),
  }]);
  assert.equal((await h.request(base, owner)).data.project.revision, revision);
  const filename = await realpath(projectRecordPath(h.dataDir,id));
  assert.doesNotMatch(await readFile(filename, 'utf8'), /Private source label|Private WPS document title/u);

  denied = true;
  assert.equal((await readSource()).status, 403);
  denied = false;
  linkedTitle = 'Private source label after restoration';
  assert.equal((await readSource()).status, 200);
  assert.equal((await inbox()).unread, 1, 'the first read after access returns is a fresh baseline');

  const rename = fsPromises.rename;
  const error = Object.assign(Error('fixture notification disk failure'), { code:'EIO' });
  fsPromises.rename = async (from, to) => {
    if (String(to) === filename) throw error;
    return rename(from, to);
  };
  syncBuiltinESMExports();
  try {
    linkedTitle = 'Private source label after disk error';
    now += 2000;
    assert.equal((await readSource()).status, 503);
    assert.equal((await inbox()).unread, 1);
  } finally {
    fsPromises.rename = rename;
    syncBuiltinESMExports();
  }
  assert.equal((await readSource()).status, 200);
  assert.equal((await readSource()).status, 200);
  assert.equal((await inbox()).unread, 2);

  const entered = Promise.withResolvers(), release = Promise.withResolvers();
  delayNextRead = () => { entered.resolve(); return release.promise; };
  const staleRead = readSource();
  try {
    await entered.promise;
    linkedTitle = 'Private source label with newer read';
    now += 2000;
    assert.equal((await readSource()).status, 200);
  } finally {
    release.resolve();
  }
  assert.equal((await staleRead).status, 200);
  assert.equal((await readSource()).status, 200);
  assert.equal((await inbox()).unread, 3, 'a late older read never moves the notification baseline backward');

  async function waitFor(check, description) {
    for (let attempt = 0; attempt < 60; attempt++) {
      if (await check()) return;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.fail(description);
  }
  linkedTitle = 'Private source label changed with no foreground reads';
  now += 30_000;
  await waitFor(async () => (await inbox()).unread === 4, 'the authorized background read delivers the notice');
  assert.equal((await inbox()).notices[0].createdAt, new Date(now).toISOString());
  assert.doesNotMatch(await readFile(filename, 'utf8'), /Private source label/u);
  const beforeDenial = providerReads;
  denied = true;
  now += 30_000;
  await waitFor(() => providerReads > beforeDenial, 'the outstanding grant is rechecked against WPS');
  await new Promise(resolve => setTimeout(resolve, 100));
  now += 30_000;
  await new Promise(resolve => setTimeout(resolve, 125));
  assert.equal(providerReads, beforeDenial + 1, 'WPS source denial stops scheduled reads');
  assert.equal((await inbox()).unread, 4);
  denied = false;
  assert.equal((await readSource()).status, 200);

  const pausedTable = structuredClone(smartTable);
  for (const field of pausedTable.tables[0].fields) {
    if (field.type === 'automation') field.automationSettings.enabled = false;
  }
  async function saveTaskState(expectedRevision, before, after, requestId) {
    const saved = await h.request(`/api/v1/projects/${id}/operations`, { token:owner.token, body:{
      requestId, expectedRevision, ops:[{ kind:'resource:update', resourceId:'inventory',
        patch:{ smartTable:after }, expected:{ smartTable:before } }],
    } });
    assert.equal(saved.status, 200, JSON.stringify(saved.data));
  }
  let taskRevision = revision, unread = 4;
  for (const mode of ['foreground', 'first_read', 'background']) {
    if (mode === 'first_read') {
      denied = true;
      assert.equal((await readSource()).status, 403);
      denied = false;
    }
    const finishPauseRead = Promise.withResolvers();
    delayNextRead = () => finishPauseRead.promise;
    const readBeforePause = mode === 'background' ? null : readSource();
    if (mode === 'background') now += 30_000;
    try {
      await waitFor(() => !delayNextRead, `${mode} read starts before pause`);
      await saveTaskState(taskRevision++, smartTable, pausedTable, `pause_${mode}`);
      linkedTitle = `Private source label changed while both tasks were paused (${mode})`;
      await saveTaskState(taskRevision++, pausedTable, smartTable, `resume_${mode}`);
    } finally { finishPauseRead.resolve(); }
    if (readBeforePause) {
      assert.equal((await readBeforePause).status, 200, 'a delayed refresh can still return the readable source');
    }
    if (mode === 'foreground') {
      assert.equal((await readSource()).status, 200);
    } else {
      const readsBeforeBaseline = providerReads;
      now += 30_000;
      await waitFor(() => providerReads > readsBeforeBaseline, `${mode} schedules a fresh background baseline`);
    }
    assert.equal((await inbox()).unread, unread, `${mode} pre-pause read cannot establish the resumed task baseline`);

    linkedTitle = `Private source label changed after the resumed read (${mode})`;
    now += 2000;
    assert.equal((await readSource()).status, 200);
    assert.equal((await inbox()).unread, ++unread, `${mode} still detects a later source change`);
  }

  const readsBeforeShortPause = providerReads;
  await saveTaskState(taskRevision++, smartTable, pausedTable, 'short_pause');
  await saveTaskState(taskRevision++, pausedTable, smartTable, 'resume_before_due');
  await new Promise(resolve => setTimeout(resolve, 125));
  assert.equal(providerReads, readsBeforeShortPause, 'resuming before the previous deadline does not read early');

  await saveTaskState(taskRevision++, smartTable, pausedTable, 'pause_across_poll');
  const readsBeforePause = providerReads;
  linkedTitle = 'Private source label changed during the scheduled pause';
  now += 30_000;
  await new Promise(resolve => setTimeout(resolve, 125));
  assert.equal(providerReads, readsBeforePause, 'a paused task makes no WPS reads even when a poll is due');
  await saveTaskState(taskRevision++, pausedTable, smartTable, 'resume_after_poll');
  await waitFor(() => providerReads === readsBeforePause + 1, 'a resumed task whose source is due takes a baseline before its next polling interval');
  assert.equal((await inbox()).unread, unread, 'resuming does not replay the change observed during the pause');
  linkedTitle = 'Private source label changed after the background baseline';
  now += 30_000;
  await waitFor(async () => (await inbox()).unread === unread + 1, 'a later background read notifies the recipient once');
  unread++;

  const backgroundStarted = Promise.withResolvers(), finishBackground = Promise.withResolvers();
  delayNextRead = signal => { backgroundStarted.resolve(signal); return finishBackground.promise; };
  linkedTitle = 'Private source label while logout is in progress';
  now += 30_000;
  let pollingSignal;
  try {
    await waitFor(() => !delayNextRead, 'a background read starts before logout');
    pollingSignal = await backgroundStarted.promise;
    assert.equal((await h.request('/api/auth/wps/logout', { cookie, body:{} })).status, 200);
    assert.equal(pollingSignal.aborted, true, 'revoking the owner session cancels its in-flight cloud read');
  } finally {
    finishBackground.resolve();
  }
  const beforeLogout = providerReads;
  now += 30_000;
  await new Promise(resolve => setTimeout(resolve, 125));
  assert.equal(providerReads, beforeLogout, 'logging out immediately withdraws background read eligibility');
  assert.equal((await inbox()).unread, unread, 'a late response after logout cannot produce a notice');
});

test('WPS source observations notify only when readable lookup, chained formula or match results change', async t => {
  const wpsSource = { driveId:'drive', fileId:'derived_reminder_source' }, tableId = 'table_1';
  const recipient = smartAutomationContactId({ appId:'browser_fixture_app', companyId:'company', userId:'reader' });
  let amounts = [2, 3], match = '其他', showAmount = true, showRight = true, now = Date.parse('2026-12-02T09:45:11Z');
  let reads = 0;
  const h = await hostWpsApplication({ automationNow:() => now, automationTickMs:25,
    wpsCloudRelationFiles:{}, wpsCloudDbsheet:{ read() {
      reads++;
      return { title:'私有 WPS 来源', document:applySmartDocumentOperations(createSmartDocument(), [
        { type:'field:add', tableId, field:{ id:'sku', type:'text', title:'料号' } },
        ...(showAmount ? [{ type:'field:add', tableId, field:{ id:'amount', type:'number', title:'库存' } }] : []),
        ...(showRight ? ['left','right'] : ['left']).map((id, index) => ({ type:'record:add', tableId, record:{ id,
          values:{ field_1:'私有源记录 ' + id, sku:index ? match : '目标', ...(showAmount ? { amount:amounts[index] } : {}) },
        } })),
      ]) };
    } },
  });
  t.after(() => h.close());
  const saved = applySmartDocumentOperations(createSmartDocument(), [
    { type:'field:add', tableId, field:{ id:'links', title:'关联', type:'recordLink', recordLinkSettings:{ wpsSource, tableId, multiple:true } } },
    { type:'field:add', tableId, field:{ id:'matching', title:'自动匹配', type:'recordLink',
      recordLinkSettings:{ wpsSource, tableId, multiple:true, mode:'automatic', rules:[{ currentFieldId:'field_1', targetFieldId:'sku' }] } } },
    { type:'field:add', tableId, field:{ id:'stock', title:'库存合计', type:'lookup',
      lookupSettings:{ source:'relation', linkFieldId:'links', targetFieldId:'amount', aggregation:'Sum' } } },
    { type:'field:add', tableId, field:{ id:'forecast', title:'两倍库存', type:'formula', formula:'IFERROR([@stock]*2,0)' } },
    { type:'field:add', tableId, field:{ id:'band', title:'库存等级', type:'formula', formula:'IF([@forecast]>=12,"高","低")' } },
    { type:'field:add', tableId, field:{ id:'contact', title:'收件人', type:'contact' } },
    ...['stock','matching','band'].map(id => ({ type:'field:add', tableId, field:{ id:id + '_notice', title:id + ' 变更', type:'automation',
      automationSettings:{ trigger:'updated', triggerFieldId:id, contactFieldId:'contact', enabled:true } } })),
    { type:'record:add', tableId, record:{ id:'row', values:{ field_1:'目标', links:['left','right'], contact:[{ id:recipient, name:'测试读者' }] } } },
  ]);
  const cookie = await h.nodeLogin();
  await h.nodeAuthorizeCloud(cookie, { relation:true });
  const created = await h.request('/api/projects', { cookie, body:{ name:'外部计算提醒', accessMode:'wps',
    wpsMembers:[{ companyId:'company', userId:'reader', role:'reader' }],
    resources:[createResource('smartTable', { id:'inventory', smartTable:saved })] } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const { id, revision } = created.data.project;
  const base = `/api/projects/${id}`, owner = { cookie, token:created.data.token };
  const read = () => h.request(base + '/wps-cloud-relations/read', { ...owner, body:{ entries:[wpsSource] } });
  const readerCookie = await h.nodeLogin('reader');
  const reader = await h.request(base + '/join', { cookie:readerCookie, body:{} });
  const notes = async () => (await h.request(base + '/smart-notifications', { token:reader.data.token })).data.notices;
  const notifiedFields = async () => (await notes()).map(item => item.fieldId).sort();
  assert.equal((await read()).status, 200);
  amounts = [4, 1];
  now += 2000;
  assert.equal((await read()).status, 200);
  assert.deepEqual(await notes(), [], 'a source write with the same computed aggregate is silent');
  amounts = [4, 2];
  now += 2000;
  assert.equal((await read()).status, 200);
  assert.deepEqual(await notifiedFields(), ['band_notice','stock_notice']);
  showRight = false;
  now += 2000;
  assert.equal((await read()).status, 200);
  assert.deepEqual(await notifiedFields(), ['band_notice','stock_notice'], 'an unreadable linked row cannot change the formula baseline');
  showRight = true;
  amounts = [1, 4];
  now += 2000;
  assert.equal((await read()).status, 200);
  assert.deepEqual(await notifiedFields(), ['band_notice','stock_notice'], 'recovery establishes a baseline even when values changed');
  match = '目标';
  now += 30_000;
  for (let attempt = 0; attempt < 60 && (await notes()).length < 3; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  assert.equal(reads, 6, 'a matching-only change can be detected in the background');
  assert.deepEqual(await notifiedFields(), ['band_notice','matching_notice','stock_notice']);
  showAmount = false;
  now += 2000;
  assert.equal((await read()).status, 200);
  showAmount = true;
  amounts = [9, 9];
  assert.equal((await read()).status, 200);
  assert.equal((await notes()).length, 3, 'a newly readable value establishes a baseline');
  const disk = await readFile(projectRecordPath(h.dataDir,id), 'utf8');
  assert.doesNotMatch(disk, /私有源记录|私有 WPS 来源/u);
  assert.equal(JSON.parse(disk).project.revision, revision);
});

test('saving a local fallback while a WPS source is denied cannot notify the recipient', async t => {
  const tableId = 'table_1', wpsSource = { driveId:'test_drive', fileId:'fallback_source' };
  const recipient = smartAutomationContactId({ appId:'browser_fixture_app', companyId:'company', userId:'reader' });
  let amount = 2, denied = false, now = Date.parse('2026-12-02T10:00:00Z');
  const h = await hostWpsApplication({ automationNow:() => now, automationTickMs:0,
    wpsCloudRelationFiles:{}, wpsCloudDbsheet:{ read() {
      if (denied) throw Object.assign(Error('合成来源已拒绝'), { status:403, code:'WPS_CLOUD_SOURCE_FORBIDDEN' });
      return { title:'合成来源', document:applySmartDocumentOperations(createSmartDocument(), [
        { type:'field:add', tableId, field:{ id:'qty', title:'数量', type:'number' } },
        { type:'record:add', tableId, record:{ id:'item', values:{ field_1:'合成源记录', qty:amount } } },
      ]) };
    } },
  });
  t.after(() => h.close());
  const smartTable = applySmartDocumentOperations(createSmartDocument(), [
    { type:'field:add', tableId, field:{ id:'link', title:'来源', type:'recordLink', recordLinkSettings:{ wpsSource, tableId, multiple:true } } },
    { type:'field:add', tableId, field:{ id:'qty', title:'来源数量', type:'lookup',
      lookupSettings:{ source:'relation', linkFieldId:'link', targetFieldId:'qty', aggregation:'Sum' } } },
    { type:'field:add', tableId, field:{ id:'fallback', title:'本表备用值', type:'number' } },
    { type:'field:add', tableId, field:{ id:'total', title:'计算结果', type:'formula', formula:'IF([@qty]>0,[@qty],[@fallback])' } },
    { type:'field:add', tableId, field:{ id:'contact', title:'联系人', type:'contact' } },
    { type:'field:add', tableId, field:{ id:'notice', title:'内容变更', type:'automation',
      automationSettings:{ trigger:'updated', triggerFieldId:'total', contactFieldId:'contact', enabled:true } } },
    { type:'record:add', tableId, record:{ id:'row', values:{ field_1:'合成目标记录', link:['item'], fallback:1,
      contact:[{ id:recipient, name:'合成收件人' }] } } },
  ]);
  const cookie = await h.nodeLogin();
  await h.nodeAuthorizeCloud(cookie, { relation:true });
  const created = await h.request('/api/projects', { cookie, body:{ name:'合成回退提醒', accessMode:'wps',
    wpsMembers:[{ companyId:'company', userId:'reader', role:'reader' }],
    resources:[createResource('smartTable', { id:'inventory', smartTable })] } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const { id, revision } = created.data.project;
  const owner = { cookie, token:created.data.token }, base = `/api/projects/${id}`;
  const reader = await h.request(base + '/join', { cookie:await h.nodeLogin('reader'), body:{} });
  assert.equal(reader.status, 200, JSON.stringify(reader.data));
  const inbox = async () => (await h.request(base + '/smart-notifications', { token:reader.data.token })).data.notices;
  const read = () => h.request(base + '/wps-cloud-relations/read', { ...owner, body:{ entries:[wpsSource] } });
  assert.equal((await read()).status, 200);
  denied = true;
  assert.equal((await read()).status, 403);

  const updated = applySmartDocumentOperations(smartTable, [{ type:'record:update', tableId, recordId:'row', values:{ fallback:9 } }]);
  const saved = await h.request(`/api/v1/projects/${id}/operations`, { token:owner.token, body:{
    requestId:'change_local_fallback', expectedRevision:revision, ops:[{ kind:'resource:update', resourceId:'inventory',
      patch:{ smartTable:updated }, expected:{ smartTable } }],
  } });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.deepEqual(await inbox(), [], 'an unreadable external formula cannot notify based on its saved fallback');

  denied = false;
  amount = 3;
  assert.equal((await read()).status, 200);
  assert.deepEqual(await inbox(), [], 'the first recovered value establishes a baseline');
  amount = 4;
  now += 1000;
  assert.equal((await read()).status, 200);
  assert.deepEqual((await inbox()).map(({ fieldId, recordTitle, createdAt }) => [fieldId, recordTitle, createdAt]),
    [['notice', '合成目标记录', new Date(now).toISOString()]]);
});

test('a formula combining two WPS files compares complete authorized reads and rebaselines after denial', async t => {
  const tableId = 'table_1';
  const sources = ['left', 'right'].map(fileId => ({ driveId:'formula_drive', fileId }));
  const recipient = smartAutomationContactId({ appId:'browser_fixture_app', companyId:'company', userId:'reader' });
  const amounts = { left:3, right:3 }, reads = [];
  let denied = false, temporarilyUnavailable = false, now = Date.parse('2026-12-02T10:00:00Z');
  let delayRightRead;
  const h = await hostWpsApplication({ automationNow:() => now, automationTickMs:25,
    wpsCloudRelationFiles:{}, wpsCloudDbsheet:{ read({ fileId, signal }) {
      reads.push(fileId);
      if (fileId === 'right' && denied) throw Object.assign(Error('测试来源暂不可读'), { status:403, code:'WPS_CLOUD_SOURCE_FORBIDDEN' });
      if (fileId === 'right' && temporarilyUnavailable) {
        throw Object.assign(Error('测试 WPS 服务暂时不可用'), { status:503, code:'WPS_CLOUD_DBSHEET_UNAVAILABLE' });
      }
      const snapshot = { title:`私有云文件 ${fileId}`, document:applySmartDocumentOperations(createSmartDocument(), [
        { type:'field:add', tableId, field:{ id:'qty', type:'number', title:'数量' } },
        { type:'record:add', tableId, record:{ id:'item', values:{ field_1:'私有来源记录', qty:amounts[fileId] } } },
      ]) };
      if (fileId !== 'right' || !delayRightRead) return snapshot;
      const delay = delayRightRead;
      delayRightRead = undefined;
      return delay(signal).then(() => snapshot);
    } },
  });
  t.after(() => h.close());
  const smartTable = applySmartDocumentOperations(createSmartDocument(), [
    ...sources.flatMap(wpsSource => [
      { type:'field:add', tableId, field:{ id:`${wpsSource.fileId}_link`, type:'recordLink', title:`关联 ${wpsSource.fileId}`,
        recordLinkSettings:{ wpsSource, tableId, multiple:true } } },
      { type:'field:add', tableId, field:{ id:`${wpsSource.fileId}_qty`, type:'lookup', title:`数量 ${wpsSource.fileId}`,
        lookupSettings:{ source:'relation', linkFieldId:`${wpsSource.fileId}_link`, targetFieldId:'qty', aggregation:'Sum' } } },
    ]),
    { type:'field:add', tableId, field:{ id:'total', type:'formula', title:'合计', formula:'[@left_qty]+[@right_qty]' } },
    { type:'field:add', tableId, field:{ id:'contact', type:'contact', title:'收件人' } },
    { type:'field:add', tableId, field:{ id:'notice', type:'automation', title:'合计变更提醒',
      automationSettings:{ trigger:'updated', triggerFieldId:'total', contactFieldId:'contact', enabled:true } } },
    { type:'record:add', tableId, record:{ id:'row', values:{ field_1:'目标单据', left_link:['item'], right_link:['item'],
      contact:[{ id:recipient, name:'测试读者' }] } } },
  ]);
  const cookie = await h.nodeLogin();
  await h.nodeAuthorizeCloud(cookie, { relation:true });
  const unrelated = applySmartDocumentOperations(createSmartDocument(), [
    { type:'record:add', tableId, record:{ id:'independent', values:{ field_1:'无关记录' } } },
  ]);
  const unrelatedChange = applySmartDocumentOperations(unrelated, [
    { type:'record:update', tableId, recordId:'independent', values:{ field_1:'无关记录已修改' } },
  ]);
  const created = await h.request('/api/projects', { cookie, body:{ name:'双来源提醒', accessMode:'wps',
    wpsMembers:[{ companyId:'company', userId:'reader', role:'reader' }],
    resources:[createResource('smartTable', { id:'inventory', name:'双来源库存', smartTable }),
      createResource('smartTable', { id:'unrelated', smartTable:unrelated })] } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const { id, revision } = created.data.project;
  const base = `/api/projects/${id}`;
  const reader = await h.request(base + '/join', { cookie:await h.nodeLogin('reader'), body:{} });
  const inbox = async () => (await h.request(base + '/smart-notifications', { token:reader.data.token })).data.notices;
  const refresh = () => h.request(base + '/wps-cloud-relations/read', { cookie, token:created.data.token, body:{ entries:[sources[0]] } });
  async function waitFor(predicate, message) {
    for (let attempt = 0; attempt < 80; attempt++) {
      if (await predicate()) return;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.fail(message);
  }
  const advance = () => { now += 30_000; };
  assert.equal((await refresh()).status, 200);
  await waitFor(() => reads.includes('right'), 'the first authorized refresh reads all formula sources');
  assert.deepEqual(await inbox(), []);

  amounts.left = 5;
  amounts.right = 1;
  const rightReads = () => reads.filter(id => id === 'right').length;
  let previousReads = rightReads();
  advance();
  await waitFor(() => rightReads() > previousReads, 'a background batch refreshes both files');
  assert.deepEqual(await inbox(), [], 'offsetting source updates do not emit an intermediate total');

  amounts.right = 2;
  advance();
  await waitFor(async () => (await inbox()).length === 1, 'a changed complete total generates one notice');
  assert.deepEqual((await inbox()).map(item => [item.fieldId, item.recordTitle]), [['notice','目标单据']]);

  denied = true;
  amounts.left = 8;
  previousReads = rightReads();
  advance();
  await waitFor(() => rightReads() > previousReads, 'the next complete read encounters the denial');
  assert.equal((await inbox()).length, 1);
  denied = false;
  previousReads = rightReads();
  assert.equal((await refresh()).status, 200);
  await waitFor(() => rightReads() > previousReads, 'an owner refresh restarts a previously denied group');
  assert.equal((await inbox()).length, 1, 'the recovered source group establishes a new baseline');

  amounts.left = 9;
  advance();
  await waitFor(async () => (await inbox()).length === 2, 'a later change uses the recovered baseline');

  const revisionRead = Promise.withResolvers();
  amounts.left = 10;
  delayRightRead = () => revisionRead.promise;
  advance();
  try {
    await waitFor(() => !delayRightRead, 'the second source is in flight before the project edit');
    const saved = await h.request(`/api/v1/projects/${id}/operations`, { token:created.data.token, body:{
      requestId:'rename_inventory', expectedRevision:revision,
      ops:[{ kind:'resource:update', resourceId:'inventory', patch:{ name:'更新资源名称' }, expected:{ name:'双来源库存' } },
        { kind:'resource:update', resourceId:'unrelated', patch:{ smartTable:unrelatedChange }, expected:{ smartTable:unrelated } }],
    } });
    assert.equal(saved.status, 200, JSON.stringify(saved.data));
    amounts.left = 11;
  } finally {
    revisionRead.resolve();
  }
  previousReads = rightReads();
  advance();
  await waitFor(async () => rightReads() > previousReads && (await inbox()).length === 3,
    'a fresh source change is still detected after a rename and an unrelated table edit');
  assert.equal((await inbox())[0].createdAt, new Date(now).toISOString());

  const patchTask = async (expectedRevision, before, after, requestId) => {
    const result = await h.request(`/api/v1/projects/${id}/operations`, { token:created.data.token, body:{
      requestId, expectedRevision, ops:[{ kind:'resource:update', resourceId:'inventory',
        patch:{ smartTable:after }, expected:{ smartTable:before } }],
    } });
    assert.equal(result.status, 200, JSON.stringify(result.data));
  };
  const pausedTable = structuredClone(smartTable);
  pausedTable.tables[0].fields.find(field => field.id === 'notice').automationSettings.enabled = false;
  await patchTask(revision + 1, smartTable, pausedTable, 'pause_external_watch');
  amounts.left = 12;
  const readsWhilePaused = reads.length;
  advance();
  await new Promise(resolve => setTimeout(resolve, 125));
  assert.equal(reads.length, readsWhilePaused, 'the due watch reads neither file while paused');
  previousReads = rightReads();
  await patchTask(revision + 2, pausedTable, smartTable, 'resume_external_watch');
  await waitFor(() => rightReads() > previousReads, 'the resumed task refreshes both sources without a manual refresh');
  assert.equal((await inbox()).length, 3, 'a pause between reads resets the comparison even when the settings are restored');

  amounts.left = 13;
  advance();
  await waitFor(async () => (await inbox()).length === 4, 'a later change triggers the resumed task');

  temporarilyUnavailable = true;
  amounts.left = 14;
  previousReads = rightReads();
  advance();
  await waitFor(() => rightReads() > previousReads, 'the next scheduled batch reaches the unavailable source');
  assert.equal((await inbox()).length, 4, 'a temporary source error never emits a notice from an incomplete batch');

  temporarilyUnavailable = false;
  advance();
  await waitFor(async () => (await inbox()).length === 5, 'the next complete read detects the change without a manual refresh');
  assert.equal((await inbox())[0].createdAt, new Date(now).toISOString());
  previousReads = rightReads();
  advance();
  await waitFor(() => rightReads() > previousReads, 'a later background batch retries both sources');
  assert.equal((await inbox()).length, 5, 'the recovered snapshot is not delivered again');

  const logoutRead = Promise.withResolvers();
  let pollingSignal;
  delayRightRead = signal => {
    pollingSignal = signal;
    return logoutRead.promise;
  };
  amounts.right = 4;
  advance();
  try {
    await waitFor(() => pollingSignal, 'the second source is in flight before logout');
    assert.equal((await h.request('/api/auth/wps/logout', { cookie, body:{} })).status, 200);
    assert.equal(pollingSignal.aborted, true, 'logout aborts an in-flight source group');
  } finally {
    logoutRead.resolve();
  }
  previousReads = reads.length;
  advance();
  await new Promise(resolve => setTimeout(resolve, 125));
  assert.equal(reads.length, previousReads, 'logout stops future reads for the whole group');
  assert.equal((await inbox()).length, 5, 'a late source response after logout cannot produce a notice');

  const disk = await readFile(projectRecordPath(h.dataDir,id), 'utf8');
  assert.doesNotMatch(disk, /私有云文件|私有来源记录/u);
  assert.equal(JSON.parse(disk).project.revision, revision + 3);
});

test('WPS cloud selection validates the relation source without rejecting ordinary cloud attachments', async t => {
  const calls = [];
  const file = (id, name) => ({ id, name, type: 'file', drive_id: 'drive', permission: { preview: true },
    link_id: id, link_url: `https://365.kdocs.cn/l/${id}` });
  const pdf = file('pdf', '附件.pdf'), nativeTitle = file('native', '无后缀文件');
  const data = value => Response.json({ code: 0, data: value });
  const provider = {
    appId: 'test_wps_app', appSecret: 'synthetic-test-secret',
    fetchImpl(rawUrl) {
      const { pathname } = new URL(rawUrl);
      calls.push(pathname);
      if (pathname.endsWith('/children')) return data({ items: [pdf, nativeTitle] });
      if (pathname.endsWith('/pdf/meta')) return data(pdf);
      if (pathname.endsWith('/native/meta')) return data(nativeTitle);
      if (pathname === '/v7/coop/dbsheet/native/schema') return data({ sheets: [] });
      throw Error('Unexpected synthetic WPS request');
    },
  };
  const h = await hostWpsApplication({ wpsCloudFiles: createWpsCloudFiles(provider), wpsCloudDbsheet: createWpsCloudDbsheet(provider) });
  t.after(() => h.close());
  const cookie = await h.nodeLogin();
  const created = await h.request('/api/projects', { cookie, body: { name: 'WPS 文件类型校验', accessMode: 'wps' } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const owner = { cookie, token: created.data.token }, base = `/api/projects/${created.data.project.id}`;
  await h.nodeAuthorizeCloud(cookie);
  await h.nodeAuthorizeCloud(cookie, { relation: true });
  const folder = '?view=folder&driveId=drive';
  const relation = `${base}/wps-cloud-relations`, attachment = `${base}/wps-cloud-files`;
  assert.deepEqual((await h.request(relation + folder, owner)).data.items.map(item => item.selectable), [false, true]);
  assert.deepEqual((await h.request(attachment + folder, owner)).data.items.map(item => item.selectable), [true, true]);
  const select = (route, fileId) => h.request(route + '/select', { ...owner, body: { entries: [{ driveId: 'drive', fileId }] } });
  const forced = await select(relation, 'pdf');
  assert.deepEqual([forced.status, forced.data.code], [403, 'WPS_CLOUD_DBSHEET_UNSUPPORTED']);
  assert.equal(calls.at(-1), '/v7/drives/drive/files/pdf/meta');
  const noTable = await select(relation, 'native');
  assert.deepEqual([noTable.status, noTable.data.code], [403, 'WPS_CLOUD_DBSHEET_UNSUPPORTED']);
  const attached = await select(attachment, 'pdf');
  assert.equal(attached.status, 200);
  assert.equal(attached.data.files[0].url, pdf.link_url);
});
