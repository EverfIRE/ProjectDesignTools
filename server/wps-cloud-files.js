import { kso1Signature } from './wps-oauth-client.js';
import { normalizeSmartWpsAttachmentReference } from '../public/core/smart-document-attachment.js';
import { isKnownNonDbsheetName, safeWpsCloudDownloadUrl, stableWpsCloudOriginalLink } from '../public/core/smart-document-wps-source.js';

const apiOrigin = 'https://openapi.wps.cn';
const pageSize = 50;
const maxResponseBytes = 512 * 1024;
export const WPS_CLOUD_SELECTION_LIMIT = 20;
const searchScopes = { recent: 'latest', personal: 'personal_drive', shared: 'share_to_me', all: 'all' };
const driveViews = { starred: '/v7/drive_star/items', frequent: '/v7/drive_freq/items' };
const views = new Set([...Object.keys(searchScopes), ...Object.keys(driveViews), 'libraries', 'folder']);
const controls = /[\u0000-\u001f\u007f-\u009f]/;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value, limit) => typeof value === 'string' && value.length <= limit && !controls.test(value);
const id = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const fileId = value => id(value) && value !== '0';
const wikiId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,1024}$/.test(value) && value !== '0';
const cursorToken = value => typeof value === 'string' && /^[\x21-\x7e]{1,1024}$/.test(value);
const fileName = value => text(value, 255) && !!value.trim() && !/[/\\]/.test(value) && value !== '.' && value !== '..';
const credential = value => typeof value === 'string' && /^[\x21-\x7e]{1,16384}$/.test(value);

function cloudError(status, code, message) {
  return Object.assign(new Error(message), { name: 'WpsCloudFilesError', status, code });
}
const invalid = () => cloudError(400, 'WPS_CLOUD_INVALID_INPUT', 'WPS 云文件查询或选择参数无效');
const reauthorize = () => cloudError(401, 'WPS_CLOUD_REAUTHORIZE', 'WPS 云文件授权已失效，请重新授权');
const forbidden = () => cloudError(403, 'WPS_CLOUD_SCOPE_DENIED', '当前 WPS 云文件授权无效或无法读取此范围');
const fileUnavailable = () => cloudError(403, 'WPS_CLOUD_FILE_UNAVAILABLE', '至少一个选中文件不可访问或没有可引用的 WPS 原件链接');
const downloadDenied = () => cloudError(403, 'WPS_CLOUD_DOWNLOAD_DENIED', '当前 WPS 账号没有下载此附件的权限，或原件链接已变更');
const unavailable = () => cloudError(503, 'WPS_CLOUD_UNAVAILABLE', '暂时无法读取 WPS 云文件，请稍后重试');
const aborted = () => cloudError(408, 'WPS_CLOUD_ABORTED', '已取消读取 WPS 云文件');

async function bounded(work, timeoutMs, callerSignal) {
  if (callerSignal?.aborted) throw aborted();
  const controller = new AbortController(), { signal } = controller;
  const stop = () => controller.abort(aborted());
  let onAbort;
  const cancellation = new Promise((_, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
  });
  callerSignal?.addEventListener('abort', stop, { once: true });
  const deadline = setTimeout(() => controller.abort(unavailable()), timeoutMs);
  try { return await Promise.race([work(signal), cancellation]); }
  finally {
    clearTimeout(deadline);
    callerSignal?.removeEventListener('abort', stop);
    signal.removeEventListener('abort', onAbort);
    controller.abort();
  }
}

async function readJson(response, signal) {
  const length = response.headers.get('content-length');
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > maxResponseBytes)) throw unavailable();
  if (!/^application\/(?:json|[\w.+-]+\+json)(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '') || !response.body) {
    throw unavailable();
  }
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
      if (bytes > maxResponseBytes) throw unavailable();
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

function parseListingRow(row, view, expectedDriveId, relation) {
  const driveView = Object.hasOwn(driveViews, view);
  if (view === 'libraries' || driveView && row?.object_type === 'drive') {
    const drive = row?.drive;
    const name = fileName(drive?.name) ? drive.name : row?.group?.name;
    if (!fileId(drive?.id) || !fileName(name)) return undefined;
    return { kind: 'library', driveId: drive.id, name };
  }
  const value = view === 'folder' ? row : row?.file;
  if (!object(value) || !fileId(value.id) || !fileId(value.drive_id) || !fileName(value.name)) return undefined;
  if (expectedDriveId && value.drive_id !== expectedDriveId) return undefined;
  if (value.type !== 'file' && value.type !== 'folder') return undefined;
  const entry = { kind: value.type, driveId: value.drive_id, fileId: value.id, name: value.name };
  if (value.type === 'file') {
    // Starred and frequent listings may omit links. select() verifies the current link and preview permission.
    entry.selectable = value.permission?.preview === true && (relation
      ? !isKnownNonDbsheetName(value.name)
      : driveView || !!stableWpsCloudOriginalLink(value.link_url, value.link_id));
  }
  return entry;
}

/** Read the visible WPS user drive using a delegated token. Never request or create a share link. */
export function createWpsCloudFiles({ appId, appSecret, fetchImpl = globalThis.fetch, timeoutMs = 10000 } = {}) {
  if (!text(appId, 128) || !/^[A-Za-z0-9_-]+$/.test(appId) || !text(appSecret, 2048) || !appSecret
    || typeof fetchImpl !== 'function' || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60000) {
    throw cloudError(500, 'WPS_CLOUD_CONFIG_INVALID', 'WPS 云文件服务配置无效');
  }

  async function request(path, query, accessToken, signal, inaccessible = forbidden) {
    const uri = query.size ? path + '?' + query.toString() : path;
    if (uri.length > 4096) throw invalid();
    const contentType = 'application/json', ksoDate = new Date().toUTCString(), method = 'GET';
    let response;
    try {
      signal.throwIfAborted();
      response = await fetchImpl(apiOrigin + uri, {
        method, redirect: 'error', credentials: 'omit', cache: 'no-store', signal,
        headers: { authorization: 'Bearer ' + accessToken, accept: contentType, 'content-type': contentType,
          'x-kso-date': ksoDate, 'x-kso-authorization': kso1Signature({ appId, appSecret, method, requestUri: uri, contentType, ksoDate }) },
      });
      signal.throwIfAborted();
      if (!(response instanceof Response) || response.redirected) throw unavailable();
      if (response.status === 401) throw reauthorize();
      if (response.status === 403) throw inaccessible();
      if (inaccessible !== forbidden && (response.status === 404 || response.status === 410)) throw inaccessible();
      if (response.status !== 200) throw unavailable();
      const result = await readJson(response, signal);
      if (!object(result)) throw unavailable();
      if (result.code === 401000001) throw reauthorize();
      if (result.code === 403000001 || result.code === 403000002) throw inaccessible();
      if (result.code !== 0 || !object(result.data)) throw inaccessible !== forbidden && result.code === 400000103 ? inaccessible() : unavailable();
      return result.data;
    } catch (error) {
      signal.throwIfAborted();
      if (error?.name === 'WpsCloudFilesError') throw error;
      throw unavailable();
    } finally {
      if (response instanceof Response && response.body && !response.bodyUsed) void response.body.cancel().catch(() => {});
    }
  }

  async function list({ accessToken, view = 'recent', query = '', cursor, driveId, parentId, relation = false, signal } = {}) {
    if (!credential(accessToken)) throw forbidden();
    const globalSearch = view === 'all';
    const driveView = Object.hasOwn(driveViews, view);
    const allowedView = views.has(view) || relation && view === 'sharedByMe';
    if (!text(query, 256) || !allowedView || globalSearch && !query.trim() || cursor !== undefined && !cursorToken(cursor)
      || (view === 'folder' ? !fileId(driveId) || parentId !== undefined && !id(parentId) : driveId !== undefined || parentId !== undefined)) {
      throw invalid();
    }
    const limit = view === 'frequent' ? 20 : pageSize;
    const keyword = query.trim(), params = new URLSearchParams({ page_size: String(limit) });
    if (cursor !== undefined) params.set('page_token', cursor);
    let path;
    if (view === 'libraries') path = '/v7/doclibs';
    else if (driveView) {
      path = driveViews[view];
      params.set('with_permission', 'true');
    }
    else if (view === 'folder') {
      path = '/v7/drives/' + driveId + '/files/' + (parentId ?? '0') + '/children';
      params.set('with_permission', 'true');
    } else {
      path = '/v7/files/search';
      params.set('type', 'file_name');
      params.set('scope', view === 'sharedByMe' ? 'share_by_me' : searchScopes[view]);
      params.set('with_permission', 'true');
      if (globalSearch) params.set('file_type', 'file');
      if (relation) params.set('file_exts', 'dbt');
      else params.set('with_link', 'true');
      if (keyword) params.set('keyword', keyword);
    }
    const data = await bounded(requestSignal => request(path, params, accessToken, requestSignal), timeoutMs, signal);
    if (!Array.isArray(data.items) || data.items.length > limit) throw unavailable();
    const next = data.next_page_token;
    if (next != null && next !== '' && (!cursorToken(next) || next === cursor)) throw unavailable();
    const localQuery = (view === 'folder' || view === 'libraries' || driveView) ? keyword.toLowerCase() : '';
    const items = [], seen = new Set();
    for (const row of data.items) {
      const entry = parseListingRow(row, view, driveId, relation);
      if (!entry || localQuery && !entry.name.toLowerCase().includes(localQuery)) continue;
      if (globalSearch && entry.kind !== 'file') continue;
      const key = entry.driveId + '/' + (entry.fileId ?? '');
      if (seen.has(key)) continue;
      seen.add(key);
      items.push(entry);
    }
    return { items, ...(next ? { nextCursor: next } : {}) };
  }

  async function select({ accessToken, entries, signal } = {}) {
    if (!credential(accessToken)) throw forbidden();
    if (!Array.isArray(entries) || !entries.length || entries.length > WPS_CLOUD_SELECTION_LIMIT
      || entries.some(entry => !object(entry) || Object.keys(entry).length !== 2 || !fileId(entry.driveId) || !fileId(entry.fileId))
      || new Set(entries.map(entry => entry.driveId + '/' + entry.fileId)).size !== entries.length) throw invalid();
    return bounded(async requestSignal => {
      const seen = new Set(), files = [];
      const query = new URLSearchParams({ with_permission: 'true' });
      for (const entry of entries) {
        const path = '/v7/drives/' + entry.driveId + '/files/' + entry.fileId + '/meta';
        const result = await request(path, query, accessToken, requestSignal, fileUnavailable);
        const url = stableWpsCloudOriginalLink(result.link_url, result.link_id);
        if (result.type !== 'file' || result.id !== entry.fileId || result.drive_id !== entry.driveId
          || !fileName(result.name) || result.permission?.preview !== true || !url || seen.has(url)) throw fileUnavailable();
        seen.add(url);
        files.push({ name: result.name, url, wpsSource: { driveId: result.drive_id, fileId: result.id } });
      }
      return { files };
    }, timeoutMs, signal);
  }

  async function listWiki({ accessToken, spaceId, nodeId, cursor, query = '', signal } = {}) {
    if (!credential(accessToken)) throw forbidden();
    if (spaceId !== undefined && !wikiId(spaceId) || nodeId !== undefined && (!spaceId || !wikiId(nodeId))
      || cursor !== undefined && !cursorToken(cursor) || !text(query, 256)) throw invalid();
    const params = new URLSearchParams({ page_size: String(pageSize) });
    if (cursor !== undefined) params.set('page_token', cursor);
    const path = spaceId ? `/v7/wiki/spaces/${spaceId}/files/${nodeId ?? '0'}/children` : '/v7/wiki/spaces';
    const data = await bounded(requestSignal => request(path, params, accessToken, requestSignal), timeoutMs, signal);
    if (!Array.isArray(data.items) || data.items.length > pageSize) throw unavailable();
    const next = data.next_page_token;
    if (next != null && next !== '' && (!cursorToken(next) || next === cursor)) throw unavailable();
    const items = [];
    const seen = new Set();
    const keyword = query.trim().toLowerCase();
    for (const row of data.items) {
      if (!wikiId(row?.id) || !fileName(row.name) || seen.has(row.id) || keyword && !row.name.toLowerCase().includes(keyword)) continue;
      if (!spaceId) items.push({ kind: 'library', spaceId: row.id, name: row.name });
      else if (row.type === 'folder') items.push({ kind: 'folder', spaceId, nodeId: row.id, name: row.name });
      else if (row.type === 'file' || row.type === 'shortcut') items.push({ kind: 'file', spaceId, nodeId: row.id,
        name: row.name, selectable: !isKnownNonDbsheetName(row.name) && (row.type === 'file' || fileId(row.origin_file_id)) });
      else continue;
      seen.add(row.id);
    }
    return { items, ...(next ? { nextCursor: next } : {}) };
  }

  async function resolveWikiFile({ accessToken, fileAccessToken, spaceId, nodeId, signal } = {}) {
    if (!credential(accessToken) || !credential(fileAccessToken)) throw forbidden();
    if (!wikiId(spaceId) || !wikiId(nodeId)) throw invalid();
    return bounded(async requestSignal => {
      const entry = await request(`/v7/wiki/spaces/${spaceId}/files/${nodeId}/meta`, new URLSearchParams(), accessToken, requestSignal, fileUnavailable);
      if (entry.id !== nodeId || !['file', 'shortcut'].includes(entry.type) || !fileName(entry.name) || isKnownNonDbsheetName(entry.name)) throw fileUnavailable();
      const original = entry.origin_file_id || (entry.type === 'file' ? entry.id : '');
      if (!fileId(original)) throw fileUnavailable();
      let result;
      try {
        result = await request(`/v7/files/${original}/meta`, new URLSearchParams({ with_permission: 'true' }), fileAccessToken, requestSignal, fileUnavailable);
      } catch (error) {
        if (error.code === 'WPS_CLOUD_REAUTHORIZE') throw cloudError(401, 'WPS_CLOUD_FILE_REAUTHORIZE', error.message);
        throw error;
      }
      if (result.type !== 'file' || result.id !== original || !fileId(result.drive_id) || !fileName(result.name)
        || isKnownNonDbsheetName(result.name) || result.permission?.preview !== true) throw fileUnavailable();
      return { driveId: result.drive_id, fileId: result.id };
    }, timeoutMs, signal);
  }
  async function download({ accessToken, url, wpsSource, signal } = {}) {
    if (!credential(accessToken)) throw forbidden();
    let reference;
    try { reference = normalizeSmartWpsAttachmentReference(url, wpsSource); }
    catch { throw invalid(); }
    return bounded(async requestSignal => {
      const { driveId, fileId } = reference.wpsSource;
      const path = '/v7/drives/' + driveId + '/files/' + fileId;
      const meta = await request(path + '/meta', new URLSearchParams({ with_permission: 'true' }), accessToken, requestSignal, downloadDenied);
      if (meta.type !== 'file' || meta.id !== fileId || meta.drive_id !== driveId || meta.permission?.download !== true
        || stableWpsCloudOriginalLink(meta.link_url, meta.link_id) !== reference.url) throw downloadDenied();
      const result = await request(path + '/download', new URLSearchParams({ storage_base_domain: 'wps.cn' }), accessToken, requestSignal, downloadDenied);
      const signedUrl = safeWpsCloudDownloadUrl(result.url);
      if (!signedUrl) throw cloudError(503, 'WPS_CLOUD_UNAVAILABLE', 'WPS 未返回受支持的下载地址，请打开原件后下载。');
      return { url: signedUrl };
    }, timeoutMs, signal);
  }
  return Object.freeze({ list, listWiki, resolveWikiFile, select, download });
}
