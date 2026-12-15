import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { normalizeSmartDocument } from '../public/core/smart-document.js';
import { projectSmartTable } from '../public/core/smart-document-query.js';
import { createWpsCloudDbsheet } from '../server/wps-cloud-dbsheet.js';

const appId = 'AK_synthetic', appSecret = 'synthetic-secret', accessToken = 'synthetic-delegated-grant';
const readInput = { accessToken, driveId: 'drive_1', fileId: 'file_1' };
const metadata = { id: 'file_1', drive_id: 'drive_1', type: 'file', name: '测试台账.dbt', permission: { preview: true }, version: 1 };
const sourceFields = [
  { id: 'B', name: '名称', type: 'MultiLineText' },
  { id: 'C', name: '数量', type: 'Number', data: { number_format: '0_ ' } },
  { id: 'D', name: '方向', type: 'SingleSelect', data: { items: [{ id: 'e', value: '东' }, { id: 'w', value: '西' }] } },
  { id: 'E', name: '结果', type: 'Formula', data: { formula: '1+1' } },
  { id: '新 ID', name: '未来字段', type: 'FutureChip' },
];
const grid = { id: 'main', name: '全部项目', type: 'Grid', records_count: 2 };
const constrained = { id: 'east', name: '东区', type: 'Grid', records_count: 1, fields_attribute: [{ field: '结果', hidden: true }],
  filter: { mode: 'And', conditions: [{ field: '方向', criteria: { op: 'Equals', values: [{ type: 'SelectItem', value: 'e' }] } }] } };
const row = (id, fields) => ({ id, fields: JSON.stringify(fields), created_time: '2026-05-29T03:00:00Z' });
const rows = [row('row_1', { B: '甲', C: 12, D: 'e', E: 42, '新 ID': { text: '标签内容', secret: '不应转存的元数据' } }),
  row('行 2', { B: '乙', C: 0, D: 'w', E: 0, '新 ID': [{ name: '甲项' }, { name: '乙项' }] })];
const data = value => Response.json({ code: 0, data: value });
const forbidden = () => Response.json({ code: 403000001, msg: 'private upstream detail' }, { status: 403 });

function fixture(options = {}) {
  const calls = [];
  const records = options.records ?? rows;
  let schemaReads = 0;
  const source = createWpsCloudDbsheet({ appId, appSecret, timeoutMs: options.timeoutMs ?? 5000, async fetchImpl(input, request) {
    const url = new URL(input), headers = new Headers(request.headers), body = request.body;
    assert.equal(url.origin, 'https://openapi.wps.cn');
    assert.equal(request.redirect, 'error');
    assert.equal(request.credentials, 'omit');
    assert.equal(headers.get('authorization'), `Bearer ${accessToken}`);
    const digest = body ? createHash('sha256').update(body).digest('hex') : '';
    const payload = 'KSO-1' + request.method + url.pathname + url.search + 'application/json' + headers.get('x-kso-date') + digest;
    assert.equal(headers.get('x-kso-authorization'), `KSO-1 ${appId}:${createHmac('sha256', appSecret).update(payload).digest('hex')}`);
    const query = body && JSON.parse(body);
    calls.push({ url, method: request.method, query });
    if (options.respond) {
      const closed = await options.respond(url, request, query);
      if (closed) return closed;
    }
    if (url.pathname.endsWith('/meta')) return data({ ...metadata, ...options.metadata });
    if (url.pathname.endsWith('/schema')) {
      assert.equal(request.method, 'GET');
      schemaReads++;
      return data({ sheets: [
        { id: 3, name: '排期', sheet_type: 'xlEtDataBaseSheet', primary_field_id: 'B', records_count: 2,
          fields: options.fields ?? sourceFields, views: [grid, constrained] },
        { id: 4, name: '仪表盘', sheet_type: 'xlDbDashBoardSheet' },
      ], ...(options.changeSchema && schemaReads === 2 ? { revision: 2 } : {}) });
    }
    if (url.pathname.includes('/views/')) {
      assert.equal(request.method, 'GET');
      return data({ view: url.pathname.endsWith('/main') ? grid : constrained });
    }
    assert.equal(url.pathname, '/v7/coop/dbsheet/file_1/sheets/3/records');
    assert.equal(request.method, 'POST');
    assert.equal(query.prefer_id, true);
    assert.equal(query.text_value, 'original');
    if (query.view_id) return data({ records: query.view_id === 'east' ? records.slice(0, 1) : records, page_token: '' });
    assert.equal(query.show_fields_info, true);
    return data({ fields_schema: options.fieldVisibility ?? options.fields ?? sourceFields, records: query.page_token ? records.slice(1) : records.slice(0, 1),
      page_token: query.page_token ? '' : 'next/+' });
  } });
  return { source, calls };
}

test('reads and verifies full raw records, preserves native values and WPS-computed display results', async () => {
  const { source, calls } = fixture();
  const { title, document, warnings, url } = await source.read(readInput);
  assert.equal(title, '测试台账.dbt');
  assert.equal(url, undefined);
  assert.deepEqual(normalizeSmartDocument(document), document);
  const [table] = document.tables;
  assert.equal(table.id, '3');
  assert.deepEqual(table.fields.slice(0, 4).map(({ id, type }) => [id, type]), [
    ['B', 'longText'], ['C', 'number'], ['D', 'select'], ['E', 'longText'],
  ]);
  assert.deepEqual(table.records.map(item => item.values.E), ['42', '0']);
  assert.deepEqual(table.records.map(item => item.values[table.fields[4].id]), ['标签内容', '甲项、乙项']);
  assert.doesNotMatch(JSON.stringify(document), /不应转存的元数据/);
  const east = projectSmartTable(document, { tableId: '3', viewId: 'east' });
  assert.deepEqual(east.records.map(item => item.id), ['row_1']);
  assert.ok(!east.fields.some(field => field.id === 'E'));
  assert.ok(warnings.some(message => message.includes('仪表盘')));
  assert.ok(warnings.some(message => message.includes('已算') || message.includes('已返回')));
  assert.ok(calls.some(call => call.query?.page_token === 'next/+'));
  assert.ok(calls.some(call => call.query?.view_id === 'east'));
});

test('returns a stable original link from checked metadata when the link identity matches', async () => {
  const link = 'https://365.kdocs.cn/l/synthetic-source';
  const { source } = fixture({ metadata:{ link_id:'synthetic-source', link_url:link + '?transient=1#sheet' } });
  assert.equal((await source.read(readInput)).url, link);
  const mismatched = fixture({ metadata:{ link_id:'another-link', link_url:link } });
  assert.equal((await mismatched.source.read(readInput)).url, undefined);
});

test('IDs for non-native field and record identities are stable when unrelated items are inserted', async () => {
  const original = await fixture().source.read(readInput);
  const additional = { id: '新 字段', name: '新标签', type: 'MultiLineText' };
  const updated = await fixture({ fields: [...sourceFields.slice(0, 1), additional, ...sourceFields.slice(1)],
    respond(url, _request, query) {
      if (url.pathname.endsWith('/records') && !query.view_id) return data({ fields_schema: sourceFields.concat(additional),
        records: [...rows].reverse(), page_token: '' });
    } }).source.read(readInput);
  const [before] = original.document.tables, [after] = updated.document.tables;
  assert.equal(before.fields.find(field => field.title === '未来字段').id, after.fields.find(field => field.title === '未来字段').id);
  assert.equal(before.records.find(record => record.values.B === '乙').id, after.records.find(record => record.values.B === '乙').id);
});

test('retains numeric literals exactly when a WPS field cannot be represented as a native number', async () => {
  const records = [
    { ...rows[0], fields: '{"B":"甲","C":9007199254740993,"D":"e","E":1e999}' }, rows[1],
  ];
  const { document } = await fixture({ records }).source.read(readInput);
  const [table] = document.tables;
  assert.equal(table.fields.find(field => field.id === 'C').type, 'longText');
  assert.deepEqual(table.records.map(record => record.values.C), ['9007199254740993', '0']);
  assert.equal(table.records[0].values.E, '1e999');
});

test('a blank future field with a reserved source ID remains blank', async () => {
  const fields = [...sourceFields, { id: 'constructor', name: '未来字段二', type: 'FutureChip' }];
  const records = [rows[0], row('行 2', { ...JSON.parse(rows[1].fields), constructor: { text: '实际值' } })];
  const { document } = await fixture({ fields, records }).source.read(readInput);
  const [table] = document.tables;
  const field = table.fields.find(field => field.title === '未来字段二');
  assert.deepEqual(table.records.map(record => record.values[field.id]), [null, '实际值']);
});

test('refuses truncated or hidden field results rather than projecting an apparently complete source', async () => {
  await assert.rejects(fixture({ fieldVisibility: sourceFields.slice(0, -1) }).source.read(readInput),
    { code: 'WPS_CLOUD_DBSHEET_INCOMPLETE' });
  await assert.rejects(fixture({ respond(url, _request, query) {
    if (url.pathname.endsWith('/records') && !query.view_id) return data({ fields_schema: sourceFields, records: rows.slice(0, 1), page_token: '' });
  } }).source.read(readInput), { code: 'WPS_CLOUD_DBSHEET_INCOMPLETE' });
});

test('omits a denied view and warns while keeping an independently verified full view', async () => {
  const { source } = fixture({ respond(url) { if (url.pathname.endsWith('/views/east')) return forbidden(); } });
  const { document, warnings } = await source.read(readInput);
  assert.deepEqual(document.tables[0].views.map(view => view.id), ['main']);
  assert.ok(warnings.some(message => message.includes('东区') && message.includes('权限')));
});

test('does not expose an association view whose authoritative WPS row membership differs', async () => {
  const { source } = fixture({ respond(url, _request, query) {
    if (url.pathname.endsWith('/records') && query.view_id === 'east') return data({ records: rows.slice(1), page_token: '' });
  } });
  const { document, warnings } = await source.read(readInput);
  assert.deepEqual(document.tables[0].views.map(view => view.id), ['main']);
  assert.ok(warnings.some(message => message.includes('东区') && message.includes('记录范围')));
});

test('denied metadata and path ambiguity stop before fetching any sheet data', async () => {
  const { source, calls } = fixture({ metadata: { drive_id: 'another_drive' } });
  await assert.rejects(source.read(readInput), { code: 'WPS_CLOUD_DBSHEET_FILE_UNAVAILABLE' });
  assert.equal(calls.length, 1);
  await assert.rejects(source.read({ ...readInput, fileId: '../bad' }), { code: 'WPS_CLOUD_DBSHEET_INVALID_INPUT' });
  assert.equal(calls.length, 1);
});

test('rejects known non-multidimensional files before requesting their sheet schema', async () => {
  for (const metadata of [{ name: '报价.PDF' }, { name: '排期.ksheet' }, { type: 'shortcut' }, { type: 'unknown' }]) {
    const { source, calls } = fixture({ metadata });
    await assert.rejects(source.read(readInput), { code: 'WPS_CLOUD_DBSHEET_UNSUPPORTED' });
    assert.equal(calls.length, 1);
  }
});

test('a document title without an extension needs a usable data table in the native schema', async () => {
  const metadata = { name: '排期' };
  const { title, document } = await fixture({ metadata }).source.read(readInput);
  assert.equal(title, '排期');
  assert.equal(document.tables[0].id, '3');
  const { source, calls } = fixture({ metadata, respond(url) {
    if (url.pathname.endsWith('/schema')) return data({ sheets: [{ id: 1, name: '仪表盘', sheet_type: 'xlDbDashBoardSheet' }] });
  } });
  await assert.rejects(source.read(readInput), { code: 'WPS_CLOUD_DBSHEET_UNSUPPORTED' });
  assert.equal(calls.length, 2);
});

test('the deadline covers a stalled upstream request', async () => {
  let signal;
  const { source } = fixture({ timeoutMs: 20, respond(_url, request) {
    signal = request.signal;
    return new Promise(() => {});
  } });
  await assert.rejects(source.read(readInput), { code: 'WPS_CLOUD_DBSHEET_UNAVAILABLE' });
  assert.equal(signal.aborted, true);
});
