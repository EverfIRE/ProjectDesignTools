import { createHash, createHmac } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { parseWpsSnapshotCaptureTime } from '../public/core/wps-dbsheet-snapshot-time.js';

const FORMAT = 'wenshu-wps-dbsheet-snapshot';
const DATA_SHEET = 'xlEtDataBaseSheet';
const WPS_ORIGIN = 'https://openapi.wps.cn';
const CONTENT_TYPE = 'application/json';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const nonempty = value => typeof value === 'string' && value.trim().length > 0;
const count = value => Number.isSafeInteger(value) && value >= 0;

export function signWpsRequest({ appId, appSecret, method, uri, contentType, date, body = '' }) {
  const digest = body ? createHash('sha256').update(body).digest('hex') : '';
  const signature = createHmac('sha256', appSecret)
    .update(`KSO-1${method}${uri}${contentType}${date}${digest}`)
    .digest('hex');
  return { 'X-Kso-Date': date, 'X-Kso-Authorization': `KSO-1 ${appId}:${signature}` };
}

function apiData(payload, location, status) {
  if (payload?.code === 0 && object(payload.data) && (status === undefined || status === 200)) return payload.data;
  const details = [status === undefined ? '' : `HTTP ${status}`,
    Number.isSafeInteger(payload?.code) && payload.code !== 0 ? `WPS ${payload.code}` : '',
  ].filter(Boolean).join('，');
  const guidance = status === 401 || status === 403
    ? '请核对访问令牌、应用权限和对此文件或视图的访问权限。'
    : '请核对文件 ID、数据表和视图是否可通过 WPS 开放接口读取。';
  throw new Error(`${location}读取失败${details ? `（${details}）` : ''}。${guidance}`);
}

function schemaTables(schema) {
  if (!object(schema) || !Array.isArray(schema.sheets)) throw new Error('WPS Schema 缺少 sheets 列表。');
  const sheetIds = new Set();
  for (const sheet of schema.sheets) {
    if (!object(sheet) || !Number.isSafeInteger(sheet.id) || sheet.id <= 0 || sheetIds.has(sheet.id)) {
      throw new Error('WPS Schema 含无效或重复的数据表 ID。');
    }
    if (!nonempty(sheet.sheet_type)) throw new Error(`数据表 ${sheet.id} 缺少 sheet_type。`);
    sheetIds.add(sheet.id);
  }
  const tables = schema.sheets.filter(sheet => sheet.sheet_type === DATA_SHEET);
  for (const table of tables) {
    if (!count(table.records_count)) throw new Error(`数据表 ${table.id} 缺少有效的记录总数。`);
    for (const key of ['fields', 'views']) {
      const values = table[key];
      const ids = Array.isArray(values) ? values.map(value => value?.id) : [];
      if (!Array.isArray(values) || ids.some(id => !nonempty(id)) || ids.length !== new Set(ids).size) {
        throw new Error(`数据表 ${table.id} 的 ${key} 列表无效或含重复 ID。`);
      }
    }
  }
  return tables;
}

function verifyCount(actual, expected, location) {
  if (expected !== undefined && (!count(expected) || actual !== expected)) {
    throw new Error(`${location}的记录数量与 WPS Schema 不一致（取得 ${actual} 条，Schema 为 ${count(expected) ? expected : '无效值'}）。`);
  }
}

function getRecordIds(table, records) {
  const location = `数据表 ${table.id}`;
  if (!Array.isArray(records)) throw new Error(`${location}缺少记录列表。空表也须提供空数组。`);
  verifyCount(records.length, table.records_count, location);
  const fields = new Set(table.fields.map(field => field.id));
  const recordIds = new Set();
  for (const [index, record] of records.entries()) {
    const row = `${location}第 ${index + 1} 条记录`;
    if (!nonempty(record?.id)) throw new Error(`${row}缺少记录 ID。`);
    if (recordIds.has(record.id)) throw new Error(`${row}的记录 ID 重复。`);
    recordIds.add(record.id);
    let values;
    if (typeof record.fields === 'string') {
      try { values = JSON.parse(record.fields); } catch { /* Invalid JSON is reported with row context below. */ }
    }
    if (!object(values)) throw new Error(`${row}的 fields 须为表示对象的 JSON 字符串。`);
    if (Object.keys(values).some(id => !fields.has(id))) {
      throw new Error(`${row}含未知字段 ID。请确认列举记录时使用 prefer_id: true。`);
    }
  }
  return recordIds;
}

function verifyViewIds(table, views, recordIds, details) {
  const location = `数据表 ${table.id}`;
  if (!object(views)) throw new Error(`${location}缺少视图记录列表。`);
  const viewIds = new Set(table.views.map(view => view.id));
  if (Object.keys(views).some(id => !viewIds.has(id))) throw new Error(`${location}含未知视图 ID。`);
  for (const view of table.views) {
    const label = `${location}视图 ${view.id}`;
    const ids = views[view.id];
    if (!Object.hasOwn(views, view.id) || !Array.isArray(ids)) throw new Error(`${label}缺少记录 ID 列表。`);
    verifyCount(ids.length, details?.[view.id]?.records_count ?? view.records_count, label);
    if (new Set(ids).size !== ids.length) throw new Error(`${label}有重复记录 ID。`);
    if (ids.some(id => !recordIds.has(id))) throw new Error(`${label}引用未知记录 ID。`);
  }
}

function verifyViewDetail(view, detail, label) {
  if (!object(detail)) throw new Error(`${label}缺少视图详情。`);
  if (detail.id !== view.id || detail.name !== view.name || detail.type !== view.type
    || (view.records_count !== undefined && detail.records_count !== undefined && detail.records_count !== view.records_count)) {
    throw new Error(`${label}的详细信息与 WPS Schema 不一致。请重新采集。`);
  }
}

function verifyViewDetails(table, details) {
  const location = `数据表 ${table.id}`;
  if (!object(details)) throw new Error(`${location}缺少视图详情列表。`);
  const viewIds = new Set(table.views.map(view => view.id));
  if (Object.keys(details).some(id => !viewIds.has(id))) throw new Error(`${location}的详情含未知视图 ID。`);
  for (const view of table.views) {
    const detail = Object.hasOwn(details, view.id) ? details[view.id] : undefined;
    verifyViewDetail(view, detail, `${location}视图 ${view.id}`);
  }
}

/** Assemble raw WPS data while checking that all declared records were collected. */
export function assembleWpsSnapshot({ name, schema, recordsBySheet, viewDetailsBySheet, recordIdsByView, capturedAt }) {
  if (!nonempty(name)) throw new Error('请提供快照名称。');
  parseWpsSnapshotCaptureTime(capturedAt);
  const schemaData = object(schema) && Object.hasOwn(schema, 'code') ? apiData(schema, 'WPS Schema') : schema;
  const tables = schemaTables(schemaData);
  if (!object(recordsBySheet)) throw new Error('请提供按数据表 ID 索引的记录列表。');
  const tableIds = new Set(tables.map(table => String(table.id)));
  if (Object.keys(recordsBySheet).some(id => !tableIds.has(id))) throw new Error('记录列表包含 Schema 未声明的数据表。');
  if (viewDetailsBySheet !== undefined && (!object(viewDetailsBySheet) || Object.keys(viewDetailsBySheet).some(id => !tableIds.has(id)))) {
    throw new Error('视图详情须按数据表 ID 和视图 ID 索引。');
  }
  if (recordIdsByView !== undefined && (!object(recordIdsByView) || Object.keys(recordIdsByView).some(id => !tableIds.has(id)))) {
    throw new Error('视图记录列表须按数据表 ID 和视图 ID 索引。');
  }
  for (const table of tables) {
    const recordIds = getRecordIds(table, recordsBySheet[table.id]);
    const details = viewDetailsBySheet?.[table.id];
    if (viewDetailsBySheet !== undefined) verifyViewDetails(table, details);
    if (recordIdsByView !== undefined) verifyViewIds(table, recordIdsByView[table.id], recordIds, details);
  }
  return {
    format: FORMAT, version: 1, name, schema: schemaData, recordsBySheet,
    ...(capturedAt === undefined ? {} : { capturedAt }),
    ...(viewDetailsBySheet === undefined ? {} : { viewDetailsBySheet }),
    ...(recordIdsByView === undefined ? {} : { recordIdsByView }),
  };
}

function wpsReader({ appId, appSecret, accessToken, fetchImpl }) {
  let lastStarted = 0;
  return async function read(uri, label, query) {
    const pause = 120 - (Date.now() - lastStarted);
    if (pause > 0) await wait(pause);
    const method = query ? 'POST' : 'GET';
    const body = query ? JSON.stringify(query) : undefined;
    const date = new Date().toUTCString();
    const headers = {
      Authorization: `Bearer ${accessToken}`, 'Content-Type': CONTENT_TYPE,
      ...signWpsRequest({ appId, appSecret, method, uri, contentType: CONTENT_TYPE, date, body }),
    };
    let result;
    lastStarted = Date.now();
    try {
      result = await fetchImpl(WPS_ORIGIN + uri, {
        method, headers, body, redirect: 'error', signal: AbortSignal.timeout(30000),
      });
    } catch {
      throw new Error(`${label}请求失败。请检查能否连接 WPS 开放平台后重试。`);
    }
    const payload = await result.json().catch(() => null);
    return apiData(payload, label, result.status);
  };
}

async function listRecords(read, uri, label, query, expected) {
  const records = [];
  const cursors = new Set();
  let pageToken;
  do {
    const { records: page, page_token: next } = await read(uri, label, {
      prefer_id: true, text_value: 'original', page_size: 100, ...query,
      ...(pageToken ? { page_token: pageToken } : {}),
    });
    if (!Array.isArray(page)) throw new Error(`${label}响应缺少 records 列表。`);
    for (const record of page) records.push(record);
    if (expected !== undefined && records.length > expected) verifyCount(records.length, expected, label);
    if (next !== undefined && typeof next !== 'string') throw new Error(`${label}响应的分页游标无效。`);
    if (next && cursors.has(next)) throw new Error(`${label}返回重复的分页游标。请重新采集。`);
    cursors.add(next);
    pageToken = next;
  } while (pageToken);
  return records;
}

function connectWpsDbsheet({ fileId, appId, appSecret, accessToken, fetchImpl = fetch }) {
  if (!nonempty(fileId) || fileId.length > 128 || ['.', '..'].includes(fileId)) {
    throw new Error('请提供有效的 WPS 多维表格 file_id（1–128 个字符）。');
  }
  if (![appId, appSecret, accessToken].every(nonempty)) {
    throw new Error('请在运行环境提供 WENSHU_WPS_APP_ID、WENSHU_WPS_APP_SECRET 和 WENSHU_WPS_ACCESS_TOKEN。');
  }
  const encodedId = encodeURIComponent(fileId);
  return {
    encodedId, base: `/v7/coop/dbsheet/${encodedId}`,
    read: wpsReader({ appId, appSecret, accessToken, fetchImpl }),
  };
}

export async function collectWpsSchema(options) {
  const { read, base } = connectWpsDbsheet(options);
  const schema = await read(`${base}/schema`, 'WPS Schema');
  schemaTables(schema);
  return schema;
}

export async function collectWpsSnapshot({ name, includeViewRecords = false, ...options }) {
  if (!nonempty(name)) throw new Error('请提供快照名称。');
  const { read, base, encodedId } = connectWpsDbsheet(options);
  const capturedAt = new Date().toISOString();
  const schema = await read(`${base}/schema`, 'WPS Schema');
  const tables = schemaTables(schema);
  const recordsBySheet = {};
  const viewDetailsBySheet = {};
  const recordIdsByView = includeViewRecords ? {} : undefined;
  for (const table of tables) {
    const uri = `${base}/sheets/${table.id}/records`;
    const label = `数据表 ${table.id}`;
    recordsBySheet[table.id] = await listRecords(read, uri, label, { show_record_extra_info: true }, table.records_count);
    const details = [];
    const viewRecords = [];
    for (const view of table.views) {
      const viewLabel = `${label}视图 ${view.id}`;
      if (['.', '..'].includes(view.id)) throw new Error(`${viewLabel} ID 无效。`);
      const viewUri = `/v7/dbsheet/${encodedId}/sheets/${table.id}/views/${encodeURIComponent(view.id)}`;
      const { view: detail } = await read(viewUri, `${viewLabel}详情`);
      verifyViewDetail(view, detail, viewLabel);
      details.push([view.id, detail]);
      if (recordIdsByView) {
        const expected = detail.records_count ?? view.records_count;
        const records = await listRecords(read, uri, viewLabel, { view_id: view.id }, expected);
        viewRecords.push([view.id, records.map(record => record?.id)]);
      }
    }
    viewDetailsBySheet[table.id] = Object.fromEntries(details);
    if (recordIdsByView) recordIdsByView[table.id] = Object.fromEntries(viewRecords);
  }
  const currentSchema = await read(`${base}/schema`, 'WPS Schema');
  if (!isDeepStrictEqual(schema, currentSchema)) throw new Error('采集期间 WPS Schema 发生变化。请结束编辑后重新采集。');
  return assembleWpsSnapshot({ name, schema, recordsBySheet, viewDetailsBySheet, recordIdsByView, capturedAt });
}

const usage = `WPS 多维表格快照
  node scripts/wps-dbsheet-snapshot.mjs schema --file-id ID --out FILE
  node scripts/wps-dbsheet-snapshot.mjs collect --file-id ID --name NAME --out FILE [--view-records]
  node scripts/wps-dbsheet-snapshot.mjs assemble --schema FILE --records FILE --name NAME --out FILE [--view-details-file FILE] [--view-records-file FILE] [--captured-at ISO_UTC]
`;

async function readJson(path) {
  const content = await readFile(path, 'utf8');
  try { return JSON.parse(content.replace(/^\uFEFF/, '')); }
  catch { throw new Error(`文件不是有效的 JSON：${path}`); }
}

async function main([mode, ...args]) {
  if (mode === '--help' || mode === '-h') { process.stdout.write(usage); return; }
  if (!['schema', 'collect', 'assemble'].includes(mode)) throw new Error(usage);
  const schemaOnly = mode === 'schema';
  const online = mode !== 'assemble';
  const string = { type: 'string' };
  const required = schemaOnly ? ['file-id', 'out'] : online ? ['file-id', 'name', 'out'] : ['schema', 'records', 'name', 'out'];
  const { values } = parseArgs({ args, options: {
    ...Object.fromEntries(required.map(key => [key, string])),
    ...(mode === 'collect' ? { 'view-records': { type: 'boolean' } } : {}),
    ...(mode === 'assemble' ? { 'view-details-file': string, 'view-records-file': string, 'captured-at': string } : {}),
  } });
  for (const key of required) if (!nonempty(values[key])) throw new Error(`缺少参数 --${key}。\n${usage}`);
  let snapshot;
  if (online) {
    const options = {
      fileId: values['file-id'],
      appId: process.env.WENSHU_WPS_APP_ID, appSecret: process.env.WENSHU_WPS_APP_SECRET,
      accessToken: process.env.WENSHU_WPS_ACCESS_TOKEN,
    };
    snapshot = schemaOnly ? await collectWpsSchema(options)
      : await collectWpsSnapshot({ ...options, name: values.name, includeViewRecords: values['view-records'] });
  } else {
    const [schema, recordsBySheet, viewDetailsBySheet, recordIdsByView] = await Promise.all([
      readJson(values.schema), readJson(values.records),
      values['view-details-file'] === undefined ? undefined : readJson(values['view-details-file']),
      values['view-records-file'] === undefined ? undefined : readJson(values['view-records-file']),
    ]);
    snapshot = assembleWpsSnapshot({
      name: values.name, schema, recordsBySheet, viewDetailsBySheet, recordIdsByView, capturedAt: values['captured-at'],
    });
  }
  try {
    await writeFile(values.out, JSON.stringify(snapshot) + '\n', { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error(`输出文件已存在：${values.out}`);
    throw error;
  }
  process.stdout.write(`已保存${schemaOnly ? '字段与视图结构' : '快照'}：${values.out}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { await main(process.argv.slice(2)); }
  catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
