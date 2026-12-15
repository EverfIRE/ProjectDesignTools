import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { assembleWpsSnapshot, collectWpsSchema, collectWpsSnapshot, signWpsRequest } from '../scripts/wps-dbsheet-snapshot.mjs';

const schema = {
  sheets: [{
    id: 3,
    name: '项目',
    sheet_type: 'xlEtDataBaseSheet',
    records_count: 2,
    primary_field_id: 'B',
    fields: [{ id: 'B', name: '名称', type: 'MultiLineText', data: { unique_value: false } }],
    views: [{ id: 'V1', name: '可见项目', type: 'Grid', records_count: 2, fields_attribute: [{ field: 'B', hidden: false }] }],
  }, { id: 4, name: '仪表盘', sheet_type: 'xlDbDashBoardSheet' }],
};
const first = {
  id: 'rec1',
  fields: '{"B":"项目一"}',
  created_time: '2026-05-29T03:00:00Z',
  creator: '123456',
};
const second = { id: 'rec2', fields: '{"B":"项目二"}' };
const viewDetail = {
  id: 'V1', name: '可见项目', type: 'Grid', records_count: 2, is_personal: false,
  sort: { auto_sort: true, conditions: [{ field: '名称', is_ascending: false }] },
};
const response = data => Response.json({ code: 0, data });
const credentials = { appId: 'mock-app', appSecret: 'mock-secret', accessToken: 'mock-token' };
const collectOptions = { ...credentials, fileId: 'file+example/1', name: '示例' };
const fileEndpoint = 'https://openapi.wps.cn/v7/coop/dbsheet/file%2Bexample%2F1';
const viewEndpoint = 'https://openapi.wps.cn/v7/dbsheet/file%2Bexample%2F1/sheets/3/views/V1';

test('KSO-1 signs bodyless GET and the exact transmitted POST bytes', () => {
  const options = {
    appId: 'AK123456', appSecret: 'sk098765', date: 'Mon, 02 Jan 2006 15:04:05 GMT',
    contentType: 'application/json',
  };
  assert.deepEqual(signWpsRequest({ ...options, method: 'GET', uri: '/v7/test?key=value' }), {
    'X-Kso-Date': options.date,
    'X-Kso-Authorization': 'KSO-1 AK123456:ce8df66877175e5198c8ea1362ffddf82e4941c6f25a4ca205a1ad09d0faaf03',
  });
  assert.equal(
    signWpsRequest({ ...options, method: 'POST', uri: '/v7/test/body', body: '{"key": "value"}' })['X-Kso-Authorization'],
    'KSO-1 AK123456:c46e6c988130818ecba2484d51ac685948fbbef6814602c7874d6bfc41dc17b3',
  );
});

test('schema-only collection reads field and view settings with a single signed GET', async () => {
  const requests = [];
  const raw = await collectWpsSchema({
    ...credentials, fileId: collectOptions.fileId,
    fetchImpl: async (url, options) => {
      requests.push([url, options.method]);
      assert.equal(options.body, undefined);
      assert.equal(options.headers.Authorization, 'Bearer mock-token');
      assert.match(options.headers['X-Kso-Authorization'], /^KSO-1 mock-app:[a-f0-9]{64}$/);
      return response(schema);
    },
  });
  assert.deepEqual(requests, [[fileEndpoint + '/schema', 'GET']]);
  assert.deepEqual(raw, schema);
  await assert.rejects(collectWpsSchema({
    ...credentials, fileId: collectOptions.fileId, fetchImpl: async () => response({ sheets: [schema.sheets[0], schema.sheets[0]] }),
  }), /重复的数据表 ID/);
});

test('collector reads all table records and preserves order returned for each view', async () => {
  const requests = [];
  const fetchImpl = async (url, options) => {
    requests.push([url, options.method, options.body && JSON.parse(options.body)]);
    assert.equal(options.headers.Authorization, 'Bearer mock-token');
    assert.equal(options.redirect, 'error');
    assert.match(options.headers['X-Kso-Authorization'], /^KSO-1 mock-app:[a-f0-9]{64}$/);
    if (url.endsWith('/schema')) return response(schema);
    if (url === viewEndpoint) return response({ view: viewDetail });
    const body = JSON.parse(options.body);
    if (body.view_id) return response({ records: [second, first], page_token: '' });
    return body.page_token
      ? response({ records: [second], page_token: '' })
      : response({ records: [first], page_token: 'cursor' });
  };
  const startedAt = Date.now();
  const snapshot = await collectWpsSnapshot({ ...collectOptions, fetchImpl, includeViewRecords: true });
  assert.ok(Date.parse(snapshot.capturedAt) >= startedAt && Date.parse(snapshot.capturedAt) <= Date.now());
  const query = { prefer_id: true, text_value: 'original', page_size: 100 };
  assert.deepEqual(requests, [
    [fileEndpoint + '/schema', 'GET', undefined],
    [fileEndpoint + '/sheets/3/records', 'POST', { ...query, show_record_extra_info: true }],
    [fileEndpoint + '/sheets/3/records', 'POST', { ...query, show_record_extra_info: true, page_token: 'cursor' }],
    [viewEndpoint, 'GET', undefined],
    [fileEndpoint + '/sheets/3/records', 'POST', { ...query, view_id: 'V1' }],
    [fileEndpoint + '/schema', 'GET', undefined],
  ]);
  assert.deepEqual(snapshot, {
    format: 'wenshu-wps-dbsheet-snapshot', version: 1, name: '示例', schema, capturedAt:snapshot.capturedAt,
    recordsBySheet: { 3: [first, second] }, viewDetailsBySheet: { 3: { V1: viewDetail } },
    recordIdsByView: { 3: { V1: ['rec2', 'rec1'] } },
  });
});

test('collector retains dashboard names in Schema order and indexes records only for data tables', async () => {
  const [table, existing] = schema.sheets;
  const mixed = { sheets: [
    { ...existing, id: 2, name: '前置仪表盘' }, table, existing,
    { ...existing, id: 5, name: '结束仪表盘' },
  ] };
  const requests = [];
  const snapshot = await collectWpsSnapshot({ ...collectOptions, fetchImpl: async url => {
    requests.push(url);
    if (url.endsWith('/schema')) return response(mixed);
    if (url === viewEndpoint) return response({ view: viewDetail });
    assert.equal(url, fileEndpoint + '/sheets/3/records');
    return response({ records: [first, second] });
  } });
  assert.deepEqual(snapshot.schema.sheets.map(sheet => sheet.name), ['前置仪表盘', '项目', '仪表盘', '结束仪表盘']);
  assert.deepEqual(Object.keys(snapshot.recordsBySheet), ['3']);
  assert.deepEqual(Object.keys(snapshot.viewDetailsBySheet), ['3']);
  assert.deepEqual(requests, [fileEndpoint + '/schema', fileEndpoint + '/sheets/3/records', viewEndpoint, fileEndpoint + '/schema']);
});

test('collector rejects cyclic pagination, denied view queries and an altered schema', async () => {
  const collect = list => collectWpsSnapshot({
    ...collectOptions,
    includeViewRecords: true,
    fetchImpl: async (url, options) => {
      if (url.endsWith('/schema')) return response(schema);
      if (url === viewEndpoint) return response({ view: viewDetail });
      return list(JSON.parse(options.body));
    },
  });
  await assert.rejects(collect(() => response({ records: [first], page_token: 'same' })), /数据表 3.*游标/);
  await assert.rejects(collect(body => body.view_id
    ? Response.json({ code: 403000001 }, { status: 403 })
    : response({ records: [first, second], page_token: '' })), /数据表 3.*视图 V1.*403000001/);
  let schemaReads = 0;
  await assert.rejects(collectWpsSnapshot({
    ...collectOptions,
    fetchImpl: async url => {
      if (url === viewEndpoint) return response({ view: viewDetail });
      if (!url.endsWith('/schema')) return response({ records: [first, second], page_token: '' });
      const current = structuredClone(schema);
      if (schemaReads++) current.sheets[0].fields[0].name = '已变更';
      return response(current);
    },
  }), /Schema.*变化/);
});

test('offline assembly rejects missing pages, duplicate IDs, name-keyed fields and incomplete view records', () => {
  const options = { name: '示例', schema: { code: 0, data: schema }, recordsBySheet: { 3: [first, second] } };
  assert.deepEqual(assembleWpsSnapshot(options).schema, schema);
  assert.throws(() => assembleWpsSnapshot({ ...options, recordsBySheet: {} }), /数据表 3.*缺少/);
  assert.throws(() => assembleWpsSnapshot({ ...options, recordsBySheet: { 3: [first] } }), /数据表 3.*数量/);
  assert.throws(() => assembleWpsSnapshot({ ...options, recordsBySheet: { 3: [first, first] } }), /数据表 3.*重复/);
  assert.throws(() => assembleWpsSnapshot({
    ...options, recordsBySheet: { 3: [first, { ...second, fields: '{"名称":"项目二"}' }] },
  }), /数据表 3.*字段 ID/);
  assert.throws(() => assembleWpsSnapshot({ ...options, recordIdsByView: { 3: {} } }), /视图 V1.*缺少/);
  assert.throws(() => assembleWpsSnapshot({ ...options, recordIdsByView: { 3: { V1: ['rec1'] } } }), /视图 V1.*数量/);
  assert.throws(() => assembleWpsSnapshot({
    ...options, recordIdsByView: { 3: { V1: ['rec1', 'unknown'] } },
  }), /视图 V1.*未知记录/);
});

test('offline assembly preserves raw view details and checks them against the schema', () => {
  const options = { name: '示例', schema, recordsBySheet: { 3: [first, second] } };
  const viewDetailsBySheet = { 3: { V1: viewDetail } };
  assert.deepEqual(assembleWpsSnapshot({ ...options, viewDetailsBySheet }), {
    format: 'wenshu-wps-dbsheet-snapshot', version: 1, ...options, viewDetailsBySheet,
  });
  for (const mismatched of [{ id: 'V2' }, { name: '其他视图' }, { type: 'Gallery' }, { records_count: 1 }]) {
    assert.throws(() => assembleWpsSnapshot({
      ...options, viewDetailsBySheet: { 3: { V1: { ...viewDetail, ...mismatched } } },
    }), /视图 V1.*Schema/);
  }
  assert.throws(() => assembleWpsSnapshot({ ...options, viewDetailsBySheet: { 3: {} } }), /视图 V1.*缺少/);
});

test('offline CLI leaves existing output intact and writes no snapshot for invalid records', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'wenshu-wps-snapshot-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const script = fileURLToPath(new URL('../scripts/wps-dbsheet-snapshot.mjs', import.meta.url));
  const schemaPath = join(folder, 'schema.json');
  const recordsPath = join(folder, 'records.json');
  const detailPath = join(folder, 'views.json');
  const output = join(folder, 'snapshot.json');
  const run = () => promisify(execFile)(process.execPath, [
    script, 'assemble', '--name', '示例', '--schema', schemaPath, '--records', recordsPath,
    '--view-details-file', detailPath, '--captured-at', '2027-01-03T16:00:00Z', '--out', output,
  ]);
  await writeFile(schemaPath, JSON.stringify({ code: 0, data: schema }));
  await writeFile(recordsPath, '{}');
  await writeFile(detailPath, JSON.stringify({ 3: { V1: viewDetail } }));
  await assert.rejects(run(), /数据表 3.*缺少/);
  await assert.rejects(readFile(output), { code: 'ENOENT' });
  await writeFile(recordsPath, JSON.stringify({ 3: [first, second] }));
  await run();
  const saved = await readFile(output, 'utf8');
  assert.deepEqual(JSON.parse(saved).recordsBySheet, { 3: [first, second] });
  assert.deepEqual(JSON.parse(saved).viewDetailsBySheet, { 3: { V1: viewDetail } });
  assert.equal(JSON.parse(saved).capturedAt, '2027-01-03T16:00:00Z');
  await assert.rejects(run(), /已存在/);
  assert.equal(await readFile(output, 'utf8'), saved);
});

test('schema CLI saves a usable structure file without requiring a name or replacing an existing file', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'wenshu-wps-schema-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const script = fileURLToPath(new URL('../scripts/wps-dbsheet-snapshot.mjs', import.meta.url));
  const output = join(folder, 'schema.json');
  const fakeApi = `globalThis.fetch = async (url, options) => {
    if (url !== ${JSON.stringify(fileEndpoint + '/schema')} || options.method !== 'GET') throw Error('unexpected request');
    return Response.json(${JSON.stringify({ code: 0, data: schema })});
  };`;
  const run = () => promisify(execFile)(process.execPath, [
    '--import', `data:text/javascript,${encodeURIComponent(fakeApi)}`, script,
    'schema', '--file-id', collectOptions.fileId, '--out', output,
  ], { env: { ...process.env, WENSHU_WPS_APP_ID: credentials.appId,
    WENSHU_WPS_APP_SECRET: credentials.appSecret, WENSHU_WPS_ACCESS_TOKEN: credentials.accessToken } });
  const saved = await run();
  assert.match(saved.stdout, /已保存字段与视图结构/u);
  const raw = await readFile(output, 'utf8');
  assert.deepEqual(assembleWpsSnapshot({ name: '表格', schema: JSON.parse(raw), recordsBySheet: { 3: [first, second] } }).schema, schema);
  await assert.rejects(run(), /已存在/u);
  assert.equal(await readFile(output, 'utf8'), raw);
});
