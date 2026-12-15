import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { coerceSmartValue, normalizeSmartDocument, SMART_DOCUMENT_LIMITS } from '../public/core/smart-document.js';
import { projectSmartTable } from '../public/core/smart-document-query.js';
import { isKnownNonDbsheetName, stableWpsCloudOriginalLink } from '../public/core/smart-document-wps-source.js';
import { convertWpsFields, convertWpsRecordValues } from '../public/core/wps-dbsheet-fields.js';
import { convertWpsViews } from '../public/core/wps-dbsheet-views.js';
import { kso1Signature } from './wps-oauth-client.js';

const origin = 'https://openapi.wps.cn';
const pageSize = 100;
const maxResponseBytes = 4 * 1024 * 1024;
const maxReadBytes = 4 * SMART_DOCUMENT_LIMITS.bytes;
const requestSpacingMs = 105;
const dataTableType = 'xlEtDataBaseSheet';
const controls = /[\u0000-\u001f\u007f-\u009f]/;
const unsafeValueControls = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g;
const reserved = new Set(['__proto__', 'prototype', 'constructor']);
const derivedTypes = new Set(['createdAt', 'updatedAt', 'createdBy', 'updatedBy', 'numbering']);
const limits = SMART_DOCUMENT_LIMITS;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value, maximum) => typeof value === 'string' && value.length > 0 && value.length <= maximum && !controls.test(value);
const name = value => text(value, limits.title) && !!value.trim();
const count = value => Number.isSafeInteger(value) && value >= 0;
const fileId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value) && value !== '0';
const bearer = value => typeof value === 'string' && /^[\x21-\x7e]{1,16384}$/.test(value);
const sourceId = value => text(value, 256) && !!value.trim() && value === value.trim();
const sameIds = (a, b) => a.length === b.length && a.every((id, index) => id === b[index]);

function cloudError(status, code, message) {
  return Object.assign(new Error(message), { name: 'WpsCloudDbsheetError', status, code });
}
const invalid = () => cloudError(400, 'WPS_CLOUD_DBSHEET_INVALID_INPUT', 'WPS 多维表来源标识无效');
const reauthorize = () => cloudError(401, 'WPS_CLOUD_REAUTHORIZE', 'WPS 授权无效或已过期，请重新授权');
const denied = () => cloudError(403, 'WPS_CLOUD_DBSHEET_FILE_UNAVAILABLE', '当前账号没有此 WPS 多维表的读取权限');
const unsupported = () => cloudError(403, 'WPS_CLOUD_DBSHEET_UNSUPPORTED', '所选来源未提供可读取的 WPS 多维表数据表');
const unavailable = () => cloudError(503, 'WPS_CLOUD_DBSHEET_UNAVAILABLE', '暂时无法读取 WPS 多维表，请稍后重试');
const incomplete = message => cloudError(409, 'WPS_CLOUD_DBSHEET_INCOMPLETE', message);
const tooLarge = () => cloudError(413, 'WPS_CLOUD_DBSHEET_TOO_LARGE', 'WPS 多维表超过实时关联的读取上限');
const aborted = () => cloudError(408, 'WPS_CLOUD_DBSHEET_ABORTED', '已取消读取 WPS 多维表');
const rateLimited = () => cloudError(429, 'WPS_CLOUD_DBSHEET_RATE_LIMITED', 'WPS 多维表请求较多，请稍后重试');

function indexIds(items, entity) {
  const known = new Map(), native = new Set();
  for (const item of items) {
    const id = typeof item?.id === 'number' && count(item.id) ? String(item.id) : item?.id;
    if (!sourceId(id) || known.has(id)) throw incomplete('WPS 返回了无效或重复的' + entity + '标识');
    // Reserve a namespace for hashes so that an unrelated native ID cannot take a derived ID.
    const safe = /^[a-zA-Z0-9_-]{1,64}$/.test(id) && !reserved.has(id) && !id.startsWith('wps_hash_') ? id
      : 'wps_hash_' + createHash('sha256').update(id).digest('hex').slice(0, 48);
    if (native.has(safe)) throw incomplete('WPS 多维表的' + entity + '标识冲突');
    known.set(id, safe);
    native.add(safe);
  }
  return known;
}

async function bounded(run, timeoutMs, callerSignal) {
  if (callerSignal?.aborted) throw aborted();
  const controller = new AbortController(), { signal } = controller;
  const stop = () => controller.abort(aborted());
  let onAbort;
  const cancellation = new Promise((_, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
  });
  callerSignal?.addEventListener('abort', stop, { once: true });
  const timer = setTimeout(() => controller.abort(unavailable()), timeoutMs);
  try { return await Promise.race([run(signal), cancellation]); }
  finally {
    clearTimeout(timer);
    callerSignal?.removeEventListener('abort', stop);
    signal.removeEventListener('abort', onAbort);
    controller.abort();
  }
}

async function jsonBody(response, signal, budget) {
  const length = response.headers.get('content-length');
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > maxResponseBytes)) throw tooLarge();
  if (!/^application\/(?:json|[\w.+-]+\+json)(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '') || !response.body) throw unavailable();
  const reader = response.body.getReader(), chunks = [];
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', cancel, { once: true });
  let bytes = 0, finished = false;
  try {
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) { finished = true; break; }
      if (!(value instanceof Uint8Array)) throw unavailable();
      bytes += value.byteLength;
      budget.bytes += value.byteLength;
      if (bytes > maxResponseBytes || budget.bytes > maxReadBytes) throw tooLarge();
      chunks.push(value);
    }
    signal.throwIfAborted();
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, bytes)));
  } finally {
    signal.removeEventListener('abort', cancel);
    if (!finished) cancel();
    reader.releaseLock();
  }
}

function metadata(value, driveId, sourceFileId) {
  if (value.id !== sourceFileId || value.drive_id !== driveId || value.permission?.preview !== true) throw denied();
  if (value.type !== 'file') throw unsupported();
  if (!name(value.name)) throw incomplete('WPS 未提供有效的多维表名称');
  if (isKnownNonDbsheetName(value.name)) throw unsupported();
  return value.name;
}

function visibleFieldDefinitions(schemaFields, fields) {
  if (!Array.isArray(fields) || fields.length !== schemaFields.length) throw incomplete('WPS 未返回可核对的完整可见字段，请检查字段权限');
  const definitions = new Map(schemaFields.map(field => [field.id, field]));
  const seen = new Set();
  for (const field of fields) {
    const declared = definitions.get(field?.id);
    if (!declared || seen.has(field.id) || field.type !== declared.type || field.name !== declared.name) {
      throw incomplete('WPS 可见字段与源表结构不一致，请检查字段权限或重试');
    }
    seen.add(field.id);
  }
}

function readCells(row, fieldIds) {
  let values;
  try {
    if (typeof row.fields === 'string') {
      values = JSON.parse(row.fields, (_key, value, context) => {
        if (typeof value === 'number' && (!Number.isFinite(value) || Number.isInteger(value) && !Number.isSafeInteger(value))) {
          // Keep the original number as display text when JavaScript cannot represent it.
          return context.source;
        }
        return value;
      });
    }
  }
  catch { throw incomplete('WPS 返回无效的记录字段内容'); }
  if (!object(values) || Object.keys(values).some(key => !fieldIds.has(key))) {
    throw incomplete('WPS 记录包含无法和源表匹配的字段');
  }
  return values;
}

function displayValue(value, depth = 0) {
  if (value == null) return null;
  if (typeof value === 'string') return value.replace(unsafeValueControls, '');
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (depth >= 6) return '［WPS 复杂值］';
  if (Array.isArray(value)) {
    const readable = value.slice(0, limits.choiceOptions).map(item => displayValue(item, depth + 1)).filter(item => item != null);
    return readable.length ? readable.join('、') : null;
  }
  if (object(value)) {
    for (const key of ['displayText', 'text', 'title', 'name', 'nickname', 'label', 'value', 'address']) {
      if (Object.hasOwn(value, key) && value[key] != null) return displayValue(value[key], depth + 1);
    }
  }
  return '［WPS 复杂值］';
}

function valueAsText(value) {
  const display = displayValue(value);
  return display?.length > limits.text ? display.slice(0, limits.text - 1) + '…' : display;
}

const validUtc = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value)
  && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().startsWith(value.slice(0, 19));

function tableProjection(sheet, rows, warn) {
  const fieldIds = indexIds(sheet.fields, '字段'), recordIds = indexIds(rows, '记录'), primaryId = fieldIds.get(sheet.primary_field_id);
  const fieldId = id => fieldIds.get(String(id));
  const viewFieldId = ref => {
    if (fieldIds.has(ref)) return fieldIds.get(ref);
    const matches = sheet.fields.filter(field => field.name === ref);
    if (matches.length === 1) return fieldId(matches[0].id);
    throw Error('无法唯一定位源字段');
  };
  const definitions = new Map(convertWpsFields(sheet.fields, { fieldId, issue(detail) {
    if (detail.code !== 'unsupported-field-type') warn(detail.message);
  } }).filter(field => !derivedTypes.has(field.type)).map(field => {
    // These settings govern edits here, while the WPS source owns writes and constraints.
    const { defaultValue, unique, required, dateDefault, contactDefault, noticeNewContact, allowAddOptions, trackedFieldIds, ...display } = field;
    return [field.id, display];
  }));
  const typedFields = sheet.fields.filter(field => definitions.has(fieldId(field.id)));
  const fallbacks = new Set(sheet.fields.filter(field => !definitions.has(fieldId(field.id))).map(field => field.id));
  const cells = rows.map(row => readCells(row, fieldIds));
  const typedRows = cells.map((values, index) => convertWpsRecordValues({
    id: rows[index].id, fields: Object.fromEntries(typedFields.filter(field => Object.hasOwn(values, field.id)).map(field => [field.id, values[field.id]])),
  }, typedFields, { fieldId, fields: [...definitions.values()], actors: {}, issue(detail) { fallbacks.add(detail.fieldId); } }));
  for (const [index, values] of typedRows.entries()) for (const field of typedFields) {
    const id = fieldId(field.id);
    if (!Object.hasOwn(values, id) || fallbacks.has(field.id)) continue;
    try { typedRows[index][id] = coerceSmartValue(definitions.get(id), values[id]); }
    catch { fallbacks.add(field.id); }
  }
  const fields = sheet.fields.map(field => {
    const id = fieldId(field.id);
    if (!fallbacks.has(field.id)) return definitions.get(id);
    warn('字段「' + field.name + '」保留 WPS 已返回的结果，按文本显示');
    return { id, title: field.name, type: 'longText' };
  });
  const records = rows.map((row, index) => {
    const id = recordIds.get(row.id);
    const values = Object.fromEntries(sheet.fields.map(field => {
      const id = fieldId(field.id);
      const raw = Object.hasOwn(cells[index], field.id) ? cells[index][field.id] : null;
      return [id, fallbacks.has(field.id) ? valueAsText(raw) : typedRows[index][id] ?? null];
    }));
    const record = { id, values };
    if (validUtc(row.created_time)) record.createdAt = row.created_time;
    if (validUtc(row.last_modified_time)) record.updatedAt = row.last_modified_time;
    if (row.parent_id != null && row.parent_id !== '') {
      const parentId = recordIds.get(row.parent_id);
      if (!parentId || parentId === id) throw incomplete('WPS 子记录引用了当前未读取的父记录，请检查权限');
      record.parentId = parentId;
    }
    return record;
  });
  return { id: String(sheet.id), title: sheet.name, fields, records, primaryId, fieldIds, recordIds, viewFieldId };
}

function checkedSheets(schema, warn) {
  if (!Array.isArray(schema.sheets)) throw incomplete('WPS 多维表未返回可核对的数据表列表');
  const sheets = [], ids = new Set();
  let slots = 0;
  for (const sheet of schema.sheets) {
    if (!Number.isSafeInteger(sheet?.id) || sheet.id <= 0 || ids.has(sheet.id) || !name(sheet.name) || !text(sheet.sheet_type, 64)) {
      throw incomplete('WPS 返回了不完整的数据表定义');
    }
    ids.add(sheet.id);
    if (sheet.sheet_type !== dataTableType) {
      warn('未读取「' + sheet.name + '」，此对象没有多维表数据记录接口');
      continue;
    }
    if (!count(sheet.records_count) || !Array.isArray(sheet.fields) || !sheet.fields.length || !Array.isArray(sheet.views)) {
      throw incomplete('WPS 未提供完整的字段、视图或记录总数');
    }
    if (sheet.fields.some(field => !sourceId(field?.id) || !name(field.name) || !text(field.type, 128))
      || sheet.views.some(view => !sourceId(view?.id) || !name(view.name) || !text(view.type, 64))) {
      throw incomplete('WPS 多维表返回了无效的字段或视图定义');
    }
    if (sheet.records_count > limits.records || sheet.fields.length > limits.fields || sheet.views.length > limits.views) throw tooLarge();
    slots += sheet.records_count * sheet.fields.length;
    if (sheets.length >= limits.tables || slots > limits.values) throw tooLarge();
    sheets.push(sheet);
  }
  if (!sheets.length) throw unsupported();
  return sheets;
}

async function readRows(read, path, expected, validate, optional = {}) {
  const records = [], cursors = new Set(), ids = new Set();
  let cursor;
  do {
    const page = await read(path, { prefer_id: true, text_value: 'original', page_size: pageSize, ...optional,
      ...(cursor ? { page_token: cursor } : {}) });
    if (!Array.isArray(page.records) || page.records.length > pageSize) throw incomplete('WPS 未返回完整的记录分页');
    validate(page);
    for (const row of page.records) {
      if (!sourceId(row?.id) || ids.has(row.id)) throw incomplete('WPS 返回了缺失或重复的记录标识');
      ids.add(row.id);
      records.push(row);
    }
    if (records.length > expected) throw incomplete('WPS 返回的记录数与声明不一致');
    const next = page.page_token;
    if (next != null && next !== '' && (!text(next, 2048) || next !== next.trim() || !page.records.length || cursors.has(next))) {
      throw incomplete('WPS 返回了无效的记录分页游标');
    }
    cursor = next;
    if (cursor) cursors.add(cursor);
  } while (cursor);
  if (records.length !== expected) throw incomplete('WPS 返回的记录数与声明不一致，请检查记录权限或重试');
  return records;
}

async function projectSourceView(read, sourceFileId, sheet, table, sourceView, viewId, warn) {
  const label = '视图「' + sourceView.name + '」';
  if (sourceView.is_personal || /[/\\?#%]/.test(sourceView.id) || ['.', '..'].includes(sourceView.id)) {
    warn(label + '为个人视图或缺少可读取的视图标识');
    return undefined;
  }
  let detail;
  try {
    ({ view: detail } = await read('/v7/dbsheet/' + sourceFileId + '/sheets/' + sheet.id + '/views/' + encodeURIComponent(sourceView.id)));
  } catch (error) {
    if (error.code !== 'WPS_CLOUD_DBSHEET_FILE_UNAVAILABLE') throw error;
    warn(label + '因 WPS 读取权限不可用');
    return undefined;
  }
  if (!object(detail) || detail.id !== sourceView.id || detail.type !== sourceView.type || detail.name !== sourceView.name
    || sourceView.records_count !== undefined && detail.records_count !== undefined && detail.records_count !== sourceView.records_count) {
    throw incomplete('WPS 视图详情与源表结构不一致，请重试');
  }
  const definition = { ...sourceView, ...detail };
  if (definition.is_personal || definition.type === 'Form') {
    warn(label + '属于个人视图或表单，无法作为关联范围');
    return undefined;
  }
  const fieldsById = new Map(sheet.fields.map(field => [table.fieldIds.get(field.id), field]));
  const issues = [];
  const [view] = convertWpsViews([definition], {
    fields: table.fields, fieldId: table.viewFieldId, viewId: () => viewId, issue: message => issues.push(message),
    choiceValue(nativeId, option) {
      const item = fieldsById.get(nativeId)?.data?.items?.find(item => item?.id === option);
      if (typeof item?.value !== 'string') throw Error('WPS 未提供相应的选项值');
      return item.value;
    },
  });
  for (const issue of issues) warn(issue);
  if (!view || issues.some(issue => /(?:fields_attribute|filter).*未迁移/.test(issue))) return undefined;
  if (!count(definition.records_count) || definition.records_count > sheet.records_count) {
    warn(label + '缺少可核对的记录范围');
    return undefined;
  }
  if (table.primaryId) view.options.titleFieldId = table.primaryId;
  const visibleField = table.fields.find(field => !view.options.hiddenFieldIds?.includes(field.id));
  if (!visibleField) {
    warn(label + '未提供可读取的显示字段');
    return undefined;
  }
  let sourceRows;
  try {
    sourceRows = await readRows(read, '/v7/coop/dbsheet/' + sourceFileId + '/sheets/' + sheet.id + '/records', definition.records_count, () => {},
      { view_id: sourceView.id, fields: [fieldsById.get(visibleField.id).id] });
  } catch (error) {
    if (!['WPS_CLOUD_DBSHEET_FILE_UNAVAILABLE', 'WPS_CLOUD_DBSHEET_INCOMPLETE'].includes(error.code)) throw error;
    warn(label + '因权限或记录范围变化无法验证');
    return undefined;
  }
  const recordOrder = sourceRows.map(row => table.recordIds.get(row.id));
  if (recordOrder.some(id => !id)) {
    warn(label + '引用了未读取的源记录，无法验证记录范围');
    return undefined;
  }
  const viewTable = { id: table.id, title: table.title, fields: table.fields, records: table.records, views: [view] };
  let actual;
  try {
    actual = projectSmartTable({ version: 1, activeTableId: table.id, tables: [viewTable] }, { viewId }).records.map(row => row.id);
  } catch {
    warn(label + '的设置无法安全投影');
    return undefined;
  }
  const expected = new Set(recordOrder);
  if (actual.length !== expected.size || actual.some(id => !expected.has(id))) {
    warn(label + '的记录范围与 WPS 不一致，未作为关联范围');
    return undefined;
  }
  if (!sameIds(actual, recordOrder)) {
    view.options.recordOrder = recordOrder;
    view.options.autoSort = false;
  }
  return view;
}

export function createWpsCloudDbsheet({ appId, appSecret, fetchImpl = globalThis.fetch, timeoutMs = 30000 } = {}) {
  if (!text(appId, 128) || !/^[A-Za-z0-9_-]+$/.test(appId) || !text(appSecret, 2048)
    || typeof fetchImpl !== 'function' || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60000) {
    throw cloudError(500, 'WPS_CLOUD_DBSHEET_CONFIG_INVALID', 'WPS 多维表读取服务配置无效');
  }
  let nextStart = 0;
  async function waitForSlot(signal) {
    for (;;) {
      signal.throwIfAborted();
      const current = performance.now();
      const remaining = nextStart - current;
      if (remaining <= 0) { nextStart = current + requestSpacingMs; return; }
      await delay(Math.ceil(remaining), undefined, { signal });
    }
  }
  async function request(path, query, accessToken, signal, budget) {
    const method = query ? 'POST' : 'GET', contentType = 'application/json';
    const body = query ? JSON.stringify(query) : undefined;
    let response;
    try {
      await waitForSlot(signal);
      const ksoDate = new Date().toUTCString();
      response = await fetchImpl(origin + path, {
        method, ...(body ? { body } : {}), redirect: 'error', credentials: 'omit', cache: 'no-store', signal,
        headers: { authorization: 'Bearer ' + accessToken, accept: contentType, 'content-type': contentType, 'x-kso-date': ksoDate,
          'x-kso-authorization': kso1Signature({ appId, appSecret, method, requestUri: path, contentType, ksoDate, body }) },
      });
      signal.throwIfAborted();
      if (!(response instanceof Response) || response.redirected) throw unavailable();
      if (response.status === 401) throw reauthorize();
      if (response.status === 429) throw rateLimited();
      if (response.status === 404 || response.status === 410) throw denied();
      if (response.status !== 200 && response.status !== 403) throw unavailable();
      const payload = await jsonBody(response, signal, budget);
      if (payload?.code === 401000001) throw reauthorize();
      if (payload?.code === 429000001) throw rateLimited();
      if (payload?.code === 403410002) throw unsupported();
      if (response.status === 403 || [403000001, 403000002, 403410005].includes(payload?.code)) throw denied();
      if (payload?.code !== 0 || !object(payload.data)) throw unavailable();
      return payload.data;
    } catch (error) {
      signal.throwIfAborted();
      if (error?.name === 'WpsCloudDbsheetError') throw error;
      throw unavailable();
    } finally {
      if (response instanceof Response && response.body && !response.bodyUsed) void response.body.cancel().catch(() => {});
    }
  }
  async function read({ accessToken, driveId, fileId: sourceFileId, signal } = {}) {
    if (!fileId(driveId) || !fileId(sourceFileId)) throw invalid();
    if (!bearer(accessToken)) throw reauthorize();
    return bounded(async requestSignal => {
      const budget = { bytes: 0 };
      const get = (path, query) => request(path, query, accessToken, requestSignal, budget);
      const metaPath = '/v7/drives/' + driveId + '/files/' + sourceFileId + '/meta?with_permission=true';
      const file = await get(metaPath);
      const title = metadata(file, driveId, sourceFileId);
      const schemaPath = '/v7/coop/dbsheet/' + sourceFileId + '/schema';
      const schema = await get(schemaPath);
      const warnings = new Set();
      const tables = [], sheets = checkedSheets(schema, message => warnings.add(message));
      for (const sheet of sheets) {
        const localNotes = new Set();
        const warn = message => { localNotes.add(message); warnings.add('「' + sheet.name + '」' + message); };
        const viewIds = indexIds(sheet.views, '视图');
        const path = '/v7/coop/dbsheet/' + sourceFileId + '/sheets/' + sheet.id + '/records';
        const rows = await readRows(get, path, sheet.records_count, page => visibleFieldDefinitions(sheet.fields, page.fields_schema),
          { show_record_extra_info: true, show_fields_info: true });
        const projected = tableProjection(sheet, rows, warn);
        const views = [];
        for (const sourceView of sheet.views) {
          const view = await projectSourceView(get, sourceFileId, sheet, projected, sourceView, viewIds.get(sourceView.id), warn);
          if (view) views.push(view);
        }
        if (!views.length) throw incomplete('数据表「' + sheet.name + '」没有可核对的 WPS 关联视图');
        const { id, title: tableTitle, fields, records } = projected;
        tables.push({ id, title: tableTitle, fields, records, views,
          ...(localNotes.size ? { description: [...localNotes].join('；').slice(0, limits.text) } : {}) });
      }
      if (!isDeepStrictEqual(schema, await get(schemaPath))) throw incomplete('读取期间 WPS 源表结构发生变化，请重试');
      const checked = await get(metaPath);
      if (metadata(checked, driveId, sourceFileId) !== title || file.version !== checked.version) {
        throw incomplete('读取期间 WPS 源文件发生变化，请重试');
      }
      let document;
      try { document = normalizeSmartDocument({ version: 1, activeTableId: tables[0].id, tables }); }
      catch { throw incomplete('WPS 源表的记录或字段无法完整投影'); }
      const url = stableWpsCloudOriginalLink(checked.link_url, checked.link_id);
      return { title, document, ...(url ? { url } : {}), ...(warnings.size ? { warnings: [...warnings] } : {}) };
    }, timeoutMs, signal);
  }
  return Object.freeze({ read });
}
