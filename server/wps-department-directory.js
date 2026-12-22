import { createHash, randomBytes } from 'node:crypto';
import { createBoundedCache } from '../public/core/bounded-cache.js';
import { setTimeout as delay } from 'node:timers/promises';
import { kso1Signature } from './wps-oauth-client.js';
import { SMART_PERSON_INFO_PARTS } from '../public/core/smart-document-person-info.js';
import { smartAutomationContactId } from '../public/core/smart-document-contact-actor.js';
import { normalizeWpsAvatarUrl } from '../public/core/wps-identity.js';

const base = 'https://openapi.wps.cn';
// Reserved value in the existing protected Windows/Node root configuration.
const authorizedRoots = '@wps:org';
const pageSize = 100;
const contactsPageSize = 50;
const maxPages = 10;
const maxDirectoryBytes = 512 * 1024;
const maxTokenBytes = 16 * 1024;
export const WPS_PERSON_INFO_BATCH_LIMIT = 40;
const personParts = new Set(Object.keys(SMART_PERSON_INFO_PARTS));
const controls = /[\u0000-\u001f\u007f-\u009f]/;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value, limit) => typeof value === 'string' && value.length <= limit && !!value.trim() && !controls.test(value);
const pathId = value => text(value, 128) && value === value.trim() && value !== '.' && value !== '..' && !/[\\/?#%]/.test(value);
const partnerPathId = value => pathId(value) && /^[1-9]\d*$/.test(value);
const tokenRejected = Symbol('WPS token rejected');

class WpsDirectoryError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'WpsDirectoryError';
    this.code = code;
  }
}
const unavailable = () => new WpsDirectoryError('WPS_DIRECTORY_UNAVAILABLE', 'WPS 部门目录未连接');
const aborted = () => new WpsDirectoryError('WPS_DIRECTORY_ABORTED', '已取消读取 WPS 部门目录');
const partnerForbidden = () => new WpsDirectoryError('WPS_DIRECTORY_FORBIDDEN', '当前账号没有此企业的 WPS 关联组织通讯录访问权限');
const accessForbidden = () => new WpsDirectoryError('WPS_DIRECTORY_FORBIDDEN', 'WPS 账号或应用没有此目录的访问权限');

// Only these local templates can reach the administrator. WPS errors may include
// a raw request, trace, token or personal data, even in the "message" field.
class DirectoryDiagnostic extends WpsDirectoryError {
  constructor(message, denied = false) {
    super(denied ? 'WPS_DIRECTORY_FORBIDDEN' : 'WPS_DIRECTORY_UNAVAILABLE', message);
  }
}
export const directoryAdminMessage = error => error instanceof DirectoryDiagnostic ? error.message : undefined;

function directoryFailure(path, status, data) {
  const isGroup = path.startsWith('/v7/groups');
  const isPrincipal = path === '/v7/service_principals/current';
  const code = Number.isInteger(data?.code) && /^[45]\d{8}$/.test(data.code) ? '（WPS ' + data.code + '）' : '';
  const deniedScope = [data?.message, data?.msg].some(value => typeof value === 'string' && /\binvalid_scope\b/i.test(value));
  if (status === 429) return new DirectoryDiagnostic('WPS 请求过于频繁，请稍后重试。');
  const department = path.startsWith('/v7/depts/');
  const scopeLookup = path.startsWith('/v7/contacts/permissions_scope?');
  if (status === 403 || deniedScope || (data?.code === 403000001 && (department || scopeLookup))) {
    if (isPrincipal) return new DirectoryDiagnostic('WPS 拒绝读取服务主体，请核对企业应用的授权和启用状态。' + code, true);
    if (!deniedScope && scopeLookup)
      return new DirectoryDiagnostic('WPS 拒绝查询应用授权范围，请核对已发布版本的 kso.contact.read 应用授权和数据权限。' + code, true);
    if (!deniedScope && department) {
      const reason = path === '/v7/depts/root'
        ? '企业根部门不可访问。若通讯录数据范围仅包含部分部门，请选择「按 WPS 授权范围」。'
        : 'WPS 拒绝读取部门，请核对通讯录数据范围是否覆盖该部门。';
      return new DirectoryDiagnostic(reason + code, true);
    }
    const scope = isGroup ? 'kso.group.read' : 'kso.contact.read';
    const reason = deniedScope ? '应用授权 ' + scope + ' 未生效，请确认已发布版本包含该权限并已通过企业审核。'
      : 'WPS 拒绝访问，请检查应用授权 ' + scope + (isGroup ? ' 和用户组可见范围。' : ' 和通讯录数据范围。');
    return new DirectoryDiagnostic(reason + code, true);
  }
  if (path.startsWith('/v7/depts/') && (status === 404 || status === 400)) {
    return new DirectoryDiagnostic('WPS 无法查询此部门，请核对部门 ID、大小写和应用可见范围。' + code);
  }
  return new DirectoryDiagnostic('WPS 目录接口未正常返回，请稍后重试。' + code);
}

export function validDirectoryCheckIds(appId, companyId, rootDepartmentId) {
  return typeof appId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(appId)
    && (companyId === '' || text(companyId, 256) && companyId === companyId.trim())
    && (rootDepartmentId === '' || pathId(rootDepartmentId) && rootDepartmentId !== '0');
}

function requestThrottle(spacingMs) {
  let nextAt = 0;
  return async signal => {
    for (;;) {
      signal.throwIfAborted();
      const current = performance.now();
      if (current >= nextAt) {
        nextAt = current + spacingMs;
        return;
      }
      await delay(Math.ceil(nextAt - current), undefined, { signal });
    }
  };
}

async function bounded(work, timeoutMs, callerSignal) {
  if (callerSignal?.aborted) throw aborted();
  const controller = new AbortController(), { signal } = controller;
  const stop = () => controller.abort(aborted());
  let onAbort;
  const cancelled = new Promise((_, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
  });
  callerSignal?.addEventListener('abort', stop, { once: true });
  const timer = setTimeout(() => controller.abort(new DirectoryDiagnostic('读取 WPS 目录超时，请检查网络后重试。')), timeoutMs);
  try { return await Promise.race([Promise.resolve().then(() => work(signal)), cancelled]); }
  finally {
    clearTimeout(timer);
    callerSignal?.removeEventListener('abort', stop);
    signal.removeEventListener('abort', onAbort);
    controller.abort();
  }
}

async function readJson(response, limit, signal) {
  const length = response.headers.get('content-length');
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > limit)) throw unavailable();
  if (!/^application\/(?:json|[\w.+-]+\+json)(?:\s*;|$)/i.test(response.headers.get('content-type') || '') || !response.body) {
    throw unavailable();
  }
  const reader = response.body.getReader(), chunks = [];
  let bytes = 0;
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) { cancel(); throw unavailable(); }
      chunks.push(Buffer.from(value));
    }
    signal.throwIfAborted();
    const result = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, bytes)));
    if (!object(result)) throw unavailable();
    return result;
  } finally {
    signal.removeEventListener('abort', cancel);
    reader.releaseLock();
  }
}

function directoryData(result, limit, collection = 'items') {
  if (result.code !== 0 || !object(result.data) || !Array.isArray(result.data[collection]) || result.data[collection].length > limit) {
    throw unavailable();
  }
  return result.data;
}

function parseDepartment(value) {
  if (!object(value) || !text(value.id, 128) || !text(value.name, 128)
    || value.abs_path !== undefined && value.abs_path !== '' && !text(value.abs_path, 1024)) throw unavailable();
  return { id: value.id, name: value.name, ...(value.abs_path ? { path: value.abs_path } : {}) };
}

function parseContact(value) {
  if (!object(value) || !pathId(value.user_id) || value.user_id === '0' || !pathId(value.dept_id) || value.dept_id === '0') throw unavailable();
  // Some member relationships are returned without visible user details.
  if (value.user_info === undefined) return undefined;
  const { user_info: info } = value;
  if (!object(info) || info.id !== value.user_id || !['active', 'notactive', 'disabled'].includes(info.status)) throw unavailable();
  if (info.status !== 'active') return undefined;
  if (!text(info.user_name, 128)) throw unavailable();
  const avatarUrl = normalizeWpsAvatarUrl(info.avatar);
  return { userId: value.user_id, departmentId: value.dept_id, name: info.user_name.trim(), ...(avatarUrl ? { avatarUrl } : {}) };
}

function parseAccessGroup(value, companyId) {
  if (!object(value)) throw unavailable();
  if (value.company_id !== companyId || value.source !== 'default' || value.status !== 'enable') return;
  if (!pathId(value.id) || value.id === '0' || !text(value.name, 128)) throw unavailable();
  const avatarUrl = normalizeWpsAvatarUrl(value.avatar);
  const memberCount = value.member_total;
  return { id:value.id, name:value.name.trim(), ...(avatarUrl ? { avatarUrl } : {}),
    ...(Number.isSafeInteger(memberCount) && memberCount >= 0 ? { memberCount } : {}) };
}

function parseAccessGroupUser(value, groupId, companyId) {
  if (!object(value) || value.group_id !== groupId) throw unavailable();
  const info = value.user_info;
  if (value.item_type !== 'normal' || !info || info.company_id !== companyId || info.status !== 'active') return;
  if (!pathId(info.id) || info.id === '0' || info.id !== value.item_id || !text(info.user_name, 128)) throw unavailable();
  const avatarUrl = normalizeWpsAvatarUrl(info.avatar);
  return { id:info.id, name:info.user_name.trim(), ...(avatarUrl ? { avatarUrl } : {}) };
}

function parsePartner(value) {
  if (!object(value) || !partnerPathId(value.id) || !['active', 'deleted', 'disabled'].includes(value.company_status)) throw unavailable();
  if (value.company_status !== 'active') return undefined;
  if (!text(value.company_name, 128)) throw unavailable();
  return { id: value.id, name: value.company_name.trim() };
}

function parsePartnerDepartment(value) {
  if (!object(value) || !pathId(value.dept_id) || value.dept_id === '0' || !text(value.dept_name, 128)) throw unavailable();
  return { id: value.dept_id, name: value.dept_name.trim() };
}

function createDirectoryClient({ appId, appSecret, fetchImpl, timeoutMs, now = Date.now, tokenSignal }) {
  let credential, tokenRequest;
  // Application access to /groups has a 10/s enterprise limit and a 500/s user-scoped limit.
  const directoryThrottle = requestThrottle(105);
  const membershipThrottle = requestThrottle(5);

  async function request(path, init, signal, limit, { signed = false, optional = false, forbidden } = {}) {
    signal.throwIfAborted();
    let response;
    try {
      response = await fetchImpl(base + path, { ...init, redirect: 'error', credentials: 'omit', cache: 'no-store', signal });
      signal.throwIfAborted();
      if (!(response instanceof Response) || response.redirected) throw unavailable();
      if (signed && response.status === 401) throw tokenRejected;
      if (!signed && [400, 401, 403].includes(response.status)) {
        throw new DirectoryDiagnostic('WPS 拒绝应用凭据，请核对应用 ID、密钥和应用状态。');
      }
      if (forbidden === accessForbidden) {
        const data = await readJson(response, response.ok ? limit : maxTokenBytes, signal).catch(() => null);
        signal.throwIfAborted();
        if (response.status !== 200 || data?.code !== 0) throw directoryFailure(path, response.status, data);
        return data;
      }
      if (forbidden && response.status === 403) throw forbidden();
      if (optional && (response.status === 403 || response.status === 404)) return null;
      if (response.status !== 200) throw unavailable();
      return await readJson(response, limit, signal);
    } finally {
      if (response instanceof Response && response.body && !response.bodyUsed) void response.body.cancel().catch(() => {});
    }
  }

  function appToken() {
    if (credential?.expiresAt > now()) return Promise.resolve(credential);
    if (tokenRequest) return tokenRequest;
    tokenRequest = bounded(async signal => {
      const body = new URLSearchParams({ grant_type: 'client_credentials', client_id: appId, client_secret: appSecret }).toString();
      const data = await request('/oauth2/token', {
        method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body,
      }, signal, maxTokenBytes);
      const { access_token: bearer, expires_in: seconds, token_type: type } = data;
      if (Object.hasOwn(data, 'code') || Object.hasOwn(data, 'error') || !text(bearer, 12000) || !/^[\x21-\x7e]+$/.test(bearer)
        || !Number.isSafeInteger(seconds) || seconds < 1 || seconds > 7200 || typeof type !== 'string' || type.toLowerCase() !== 'bearer') throw unavailable();
      const milliseconds = seconds * 1000;
      credential = { bearer, expiresAt: now() + milliseconds - Math.min(30000, milliseconds / 10) };
      return credential;
    }, timeoutMs, tokenSignal).finally(() => { tokenRequest = undefined; });
    return tokenRequest;
  }

  async function signedRequest(path, signal, { body = '', optional = false, forbidden, throttle = directoryThrottle } = {}) {
    const method = body ? 'POST' : 'GET';
    for (let attempt = 0; attempt < 2; attempt++) {
      signal.throwIfAborted();
      const access = await appToken();
      await throttle(signal);
      const ksoDate = new Date(now()).toUTCString(), contentType = 'application/json';
      try {
        return await request(path, { method, ...(body ? { body } : {}), headers: {
          accept: contentType, 'content-type': contentType, authorization: `Bearer ${access.bearer}`,
          'x-kso-date': ksoDate, 'x-kso-authorization': kso1Signature({ appId, appSecret, method, requestUri: path, contentType, ksoDate, body }),
        } }, signal, maxDirectoryBytes, { signed: true, optional, forbidden });
      } catch (error) {
        if (error !== tokenRejected) throw error;
        if (credential === access) credential = undefined;
      }
    }
    throw new DirectoryDiagnostic('WPS 未接受新获取的应用令牌，请核对应用配置和服务器时间。');
  }

  const safeField = value => !value.includes(appSecret) && (!credential || !value.includes(credential.bearer));
  return { appToken, signedRequest, directoryThrottle, membershipThrottle, safeField };
}

// Resolve only explicit organisation grants. Never infer an enterprise root from
// an empty list, a personal grant or an inaccessible department.
async function authorizedDepartmentIds(client, signal) {
  const grants = directoryData(await client.signedRequest('/v7/contacts/permissions_scope?scopes=org', signal,
    { forbidden:accessForbidden }), 3);
  const ids = new Set();
  let individual = false;
  for (const grant of grants.items) {
    if (grant?.scope !== 'org' || grant.permission_type !== 'visit') continue;
    const departments = grant.dept_ids ?? [];
    if (!Array.isArray(departments) || departments.length > 300) throw unavailable();
    if (Array.isArray(grant.user_ids) && grant.user_ids.length) individual = true;
    for (const id of departments) {
      if (!pathId(id) || id === '0' || id === authorizedRoots || !client.safeField(id)) throw unavailable();
      ids.add(id);
    }
  }
  if (!ids.size) throw new DirectoryDiagnostic(individual
    ? 'WPS 仅返回个人授权，没有部门入口。请在通讯录数据权限中选择部门。'
    : 'WPS 未返回可用的授权部门。请核对数据权限，若已授权整个企业可改用企业根部门 ID。', true);
  if (ids.size > 300) throw unavailable();
  return ids;
}

async function departmentBatch(client, batch, signal, { optional=false } = {}) {
  const result = await client.signedRequest('/v7/depts/batch_read', signal,
    { body:JSON.stringify({ dept_ids:batch }), optional, forbidden:optional ? undefined : accessForbidden });
  // A hidden branch must not invalidate independently verified departments.
  if (optional && result === null) return [];
  const { items } = directoryData(result, batch.length);
  const seen = new Set();
  for (const item of items) {
    if (!batch.includes(item?.id) || seen.has(item.id)) throw unavailable();
    seen.add(item.id);
  }
  return items;
}

async function readAuthorizedRoots(client, signal) {
  const ids = await authorizedDepartmentIds(client, signal);
  const roots = new Map(), ordered = [...ids].sort();
  for (let i = 0; i < ordered.length; i += 50) {
    const batch = ordered.slice(i, i + 50);
    for (const item of await departmentBatch(client, batch, signal)) {
      const { id, name } = parseDepartment(item);
      if (!client.safeField(name)) throw unavailable();
      roots.set(id, { id, name:name.trim() });
    }
  }
  if (!roots.size) throw new DirectoryDiagnostic('应用有部门授权记录，但没有可读取的部门，请检查 WPS 数据范围。', true);
  return ordered.filter(id => roots.has(id)).map(id => roots.get(id));
}

// A fresh application token on every run reflects newly approved permissions.
// Never reuse a user's login or mutate the configured directory and its caches.
export async function checkWpsDirectory({
  appId, appSecret, companyId = '', rootDepartmentId = '', fetchImpl = globalThis.fetch, timeoutMs = 14000, signal,
} = {}) {
  const checks = [], result = { checks };
  const report = (label, ok, message) => checks.push({ label, ok, message });
  if (!validDirectoryCheckIds(appId, companyId, rootDepartmentId) || !text(appSecret, 2048)
    || typeof fetchImpl !== 'function' || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30000) {
    report('应用配置', false, '请核对 WPS 应用 ID、密钥、企业和部门 ID。');
    return result;
  }
  try {
    await bounded(async requestSignal => {
      const client = createDirectoryClient({ appId, appSecret, fetchImpl, timeoutMs, tokenSignal:requestSignal });
      const { appToken, signedRequest, safeField } = client;
      const safeName = value => text(value, 128) && safeField(value) ? value.trim() : '';
      const get = async path => {
        const { data } = await signedRequest(path, requestSignal, { forbidden: accessForbidden });
        if (!object(data)) throw unavailable();
        return data;
      };
      async function check(label, test) {
        requestSignal.throwIfAborted();
        try {
          const message = await test();
          requestSignal.throwIfAborted();
          report(label, true, message);
          return true;
        } catch (error) {
          requestSignal.throwIfAborted();
          report(label, false, directoryAdminMessage(error) || '未收到有效的 WPS 响应，请检查服务器网络和应用配置。');
          return false;
        }
      }
      if (!await check('应用凭据', async () => {
        await appToken();
        return '已获取应用令牌。';
      })) return;
      if (!await check('服务主体', async () => {
        const data = await get('/v7/service_principals/current');
        if (data.app_id !== appId || data.status !== 'active') {
          throw new DirectoryDiagnostic('WPS 返回的应用 ID 不匹配或服务主体未启用，请核对企业安装的应用。');
        }
        if (!text(data.company_id, 256) || data.company_id !== data.company_id.trim() || !safeField(data.company_id)) throw unavailable();
        result.company = { id: data.company_id, name: '' };
        return '应用已启用，已识别所属企业。';
      })) return;
      if (companyId) {
        const matches = companyId === result.company.id;
        report('企业 ID', matches, matches ? '与应用所属企业一致。' : '与应用所属企业不一致，请核对大小写和易混字符，可使用下方的企业 ID。');
      }
      await check('企业信息', async () => {
        const data = await get('/v7/companies/current');
        if (data.id !== result.company.id) throw new DirectoryDiagnostic('WPS 返回的企业 ID 与服务主体不符，请核对应用配置。');
        result.company.name = safeName(data.name);
        return '可查询当前企业。';
      });
      const automatic = rootDepartmentId === authorizedRoots;
      let roots;
      if (automatic) {
        await check('通讯录数据范围', async () => {
          roots = await readAuthorizedRoots(client, requestSignal);
          const names = roots.slice(0, 4).map(item => item.name).join('、');
          return '已读取 ' + roots.length + ' 个授权部门。' + names + (roots.length > 4 ? '等。' : '。')
            + (roots.length > 5 ? '仅抽查前 5 个部门的下级部门和人员。' : '');
        });
      } else await check('根部门', async () => {
        const data = await get('/v7/depts/root');
        if (!pathId(data.id) || data.id === '0' || !safeField(data.id) || data.parent_id !== undefined && data.parent_id !== '0') throw unavailable();
        result.root = { id: data.id, name: safeName(data.name) };
        return rootDepartmentId && rootDepartmentId !== data.id
          ? '所填 ID 与企业根部门不同，下方按所填部门检测。' : '已获取企业根部门。';
      });
      const list = (label, path) => check(label, async () => {
        const { items } = await get(path);
        if (!Array.isArray(items) || items.length > 1) throw unavailable();
        return items.length ? '可读取列表。' : '接口可访问，当前范围内未返回条目。';
      });
      const targets = automatic ? (roots || []).slice(0, 5) : [{ id:rootDepartmentId || result.root?.id }];
      for (const { id, name } of targets) {
        if (!id) continue;
        const prefix = automatic ? name + ' · ' : '';
        const path = '/v7/depts/' + encodeURIComponent(id);
        await list(prefix + '下级部门', path + '/children?recursive=false&page_size=1');
        await list(prefix + '部门人员', path + '/members?status=active&recursive=false&with_user_detail=true&page_size=1');
      }
      await list('用户组', '/v7/groups?source=default&status=enable&page_size=1');
    }, timeoutMs, signal);
  } catch (error) {
    report('目录检测', false, directoryAdminMessage(error) || (signal?.aborted ? '检测已取消。' : '检测未完成，请稍后重试。'));
  }
  return result;
}

/** One self-built application and one explicitly authorised enterprise. */
export function createWpsDepartmentDirectory({
  appId, appSecret, companyId, rootDepartmentId, readEnterpriseMailbox = false,
  fetchImpl = globalThis.fetch, timeoutMs = 10000, now = Date.now,
} = {}) {
  if (!text(appId, 128) || !/^[A-Za-z0-9_-]+$/.test(appId) || !text(appSecret, 2048) || !text(companyId, 256)
    || !pathId(rootDepartmentId) || rootDepartmentId === '0' || typeof readEnterpriseMailbox !== 'boolean'
    || typeof fetchImpl !== 'function' || typeof now !== 'function'
    || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30000) {
    throw new WpsDirectoryError('WPS_DIRECTORY_CONFIG_INVALID', 'WPS 部门目录配置无效');
  }
  const belongsToEnterprise = identity => object(identity) && identity.appId === appId && identity.companyId === companyId && text(identity.userId, 256);
  const scopedId = id => `wps-dept:${createHash('sha256').update(JSON.stringify([appId, companyId, id])).digest('hex')}`;
  const client = createDirectoryClient({ appId, appSecret, fetchImpl, timeoutMs, now });
  const { signedRequest, directoryThrottle, membershipThrottle } = client;
  const automatic = rootDepartmentId === authorizedRoots;
  const positions = createBoundedCache({ maxEntries:1024, maxWeight:1024 });
  const invalidCursor = () => new WpsDirectoryError('WPS_DIRECTORY_CURSOR_INVALID', '通讯录范围已变化或翻页已失效，请重新打开。');
  // Both consumers wrap our cursors in session-specific handles. Keep upstream
  // tokens here so the 256-byte limit also works for multi-department paging.
  async function rootPage(kind, cursor, signal, batch) {
    const position = cursor === undefined ? { index:0 } : positions.get(cursor);
    if (!position || cursor !== undefined && (position.kind !== kind || position.until <= now())) throw invalidCursor();
    const roots = batch?.roots ?? await readAuthorizedRoots(client, signal);
    if (batch) batch.roots = roots;
    const revision = createHash('sha256').update(JSON.stringify(roots.map(root => root.id))).digest('hex');
    if (cursor !== undefined && revision !== position.revision) throw invalidCursor();
    function next(index, token) {
      if (index >= roots.length) return {};
      const nextCursor = randomBytes(16).toString('hex');
      positions.set(nextCursor, { kind, revision, index, token, until:now()+600000 });
      return { nextCursor };
    }
    return { roots, index:position.index, token:position.token, next };
  }

  async function readCatalogue(signal) {
    const roots = automatic ? await readAuthorizedRoots(client, signal) : [{ id:rootDepartmentId }];
    const departments = new Map();
    for (const root of roots) {
      if (automatic) departments.set(root.id, root);
      await addChildren(root.id, departments, signal);
      if (departments.size > pageSize * maxPages) throw unavailable();
    }
    return departments;
  }

  async function addChildren(id, departments, signal) {
    const cursors = new Set();
    const query = new URLSearchParams({ recursive: 'true', page_size: String(pageSize) });
    const path = '/v7/depts/' + encodeURIComponent(id) + '/children';
    for (let page = 0; page < maxPages; page++) {
      const data = directoryData(await signedRequest(`${path}?${query}`, signal), pageSize);
      for (const value of data.items) {
        const department = parseDepartment(value);
        if (!departments.has(department.id)) departments.set(department.id, department);
      }
      const cursor = data.next_page_token;
      if (cursor === undefined || cursor === '') return;
      if (!text(cursor, 256) || cursors.has(cursor)) throw unavailable();
      cursors.add(cursor);
      query.set('page_token', cursor);
    }
    throw unavailable();
  }

  async function listDepartments({ identity, contactIdentity, signal } = {}) {
    const contactUserId = contactIdentity?.userId;
    if (!belongsToEnterprise(identity)
      || contactIdentity !== undefined && (!belongsToEnterprise(contactIdentity) || !pathId(contactUserId))) {
      throw new WpsDirectoryError('WPS_DIRECTORY_FORBIDDEN', '当前账号没有此企业的 WPS 部门目录访问权限');
    }
    try {
      return await bounded(async requestSignal => {
        const catalogue = await readCatalogue(requestSignal);
        let departments = [...catalogue.values()];
        if (contactUserId !== undefined) {
          const path = `/v7/users/${encodeURIComponent(contactUserId)}/depts`;
          const data = directoryData(await signedRequest(path, requestSignal), pageSize * maxPages);
          const matches = new Map();
          for (const value of data.items) {
            const department = parseDepartment(value);
            const visible = catalogue.get(department.id) ?? (!automatic && department.id === rootDepartmentId ? department : undefined);
            if (visible && !matches.has(department.id)) matches.set(department.id, visible);
          }
          departments = [...matches.values()];
        }
        return { available: true, departments: departments.map(item => ({ ...item, id: scopedId(item.id) })) };
      }, timeoutMs, signal);
    } catch (error) {
      if (error instanceof WpsDirectoryError && error.code === 'WPS_DIRECTORY_ABORTED') throw error;
      throw unavailable();
    }
  }

  async function listContacts({ identity, cursor, signal } = {}, batch = {}) {
    if (!belongsToEnterprise(identity)) {
      throw new WpsDirectoryError('WPS_DIRECTORY_FORBIDDEN', '当前账号没有此企业的 WPS 通讯录访问权限');
    }
    if (cursor !== undefined && !text(cursor, 256)) {
      throw new WpsDirectoryError('WPS_DIRECTORY_CURSOR_INVALID', 'WPS 通讯录分页标记无效');
    }
    try {
      return await bounded(async requestSignal => {
        // Only reuse the authorized roots and child IDs within one HTTP request.
        const page = automatic ? await rootPage('contacts', cursor, requestSignal, batch) : null;
        const currentId = page ? page.roots[page.index].id : rootDepartmentId;
        const token = page ? page.token : cursor;
        const path = '/v7/depts/' + encodeURIComponent(currentId) + '/members';
        const query = new URLSearchParams({ status:'active', recursive:'true', with_user_detail:'true', page_size:String(contactsPageSize) });
        if (token !== undefined) query.set('page_token', token);
        const data = directoryData(await signedRequest(`${path}?${query}`, requestSignal), contactsPageSize);
        const next = data.next_page_token;
        if (next !== undefined && next !== '' && (!text(next, 256) || next === token)) throw unavailable();
        const people = data.items.filter(item => item?.user_info?.company_id === undefined || item.user_info.company_id === companyId)
          .map(parseContact).filter(Boolean);
        if (batch.department !== currentId && people.some(person => person.departmentId !== currentId)) {
          const catalogue = new Map();
          await addChildren(currentId, catalogue, requestSignal);
          batch.department = currentId;
          batch.catalogue = catalogue;
        }
        const contacts = new Map();
        for (const { userId, departmentId, name, avatarUrl } of people) {
          if (departmentId !== currentId && !batch.catalogue.has(departmentId)) continue;
          const id = smartAutomationContactId({ appId, companyId, userId });
          if (!contacts.has(id)) contacts.set(id, { id, name, ...(avatarUrl ? { avatarUrl } : {}) });
        }
        const more = page ? page.next(next ? page.index : page.index + 1, next) : next ? { nextCursor:next } : {};
        return { contacts:[...contacts.values()], ...more };
      }, timeoutMs, signal);
    } catch (error) {
      if (error?.code === 'WPS_DIRECTORY_CURSOR_INVALID') throw error;
      if (error instanceof WpsDirectoryError && error.code === 'WPS_DIRECTORY_ABORTED') throw error;
      throw unavailable();
    }
  }

  async function readPage({ identity, cursor, signal }, path, {
    collection = 'items', output = 'items', parse, forbidden, params = {}, throttle,
  }) {
    if (!belongsToEnterprise(identity)) throw forbidden();
    if (cursor !== undefined && !text(cursor, 256)) {
      throw new WpsDirectoryError('WPS_DIRECTORY_CURSOR_INVALID', 'WPS 通讯录分页标记无效');
    }
    const query = new URLSearchParams({ ...params, page_size: String(contactsPageSize) });
    if (cursor !== undefined) query.set('page_token', cursor);
    try {
      return await bounded(async requestSignal => {
        const upstream = await signedRequest(`${path}?${query}`, requestSignal, { forbidden, throttle });
        const data = directoryData(upstream, contactsPageSize, collection);
        const next = data.next_page_token;
        if (next !== undefined && next !== '' && (!text(next, 256) || next === cursor)) throw unavailable();
        const results = new Map();
        for (const value of data[collection]) {
          const item = parse(value);
          if (item && !results.has(item.id)) results.set(item.id, item);
        }
        return { [output]: [...results.values()], ...(next ? { nextCursor: next } : {}) };
      }, timeoutMs, signal);
    } catch (error) {
      if (error instanceof DirectoryDiagnostic || error instanceof WpsDirectoryError && ['WPS_DIRECTORY_ABORTED', 'WPS_DIRECTORY_FORBIDDEN'].includes(error.code)) throw error;
      throw unavailable();
    }
  }

  // Follow provider IDs, never names or abs_path. Accept a chain only after it
  // reaches a current directory root, even if an older grant references it.
  async function departmentMemberships({ identity, signal } = {}) {
    if (!belongsToEnterprise(identity) || !pathId(identity.userId) || identity.userId === '0') throw accessForbidden();
    return bounded(async requestSignal => {
      const path = '/v7/users/' + encodeURIComponent(identity.userId) + '/depts';
      const data = directoryData(await signedRequest(path, requestSignal, { forbidden:accessForbidden }), pageSize * maxPages);
      if (data.next_page_token) throw unavailable();
      if (!data.items.length) return new Set();
      const roots = automatic ? await authorizedDepartmentIds(client, requestSignal) : new Set([rootDepartmentId]);
      const parents = new Map(), pending = new Set();
      function record(item, direct=false) {
        const { id, parent_id:parent } = item ?? {};
        if (!pathId(id) || id === '0' || id === authorizedRoots || parents.has(id) ||
            (item.company_id !== undefined && item.company_id !== companyId)) throw unavailable();
        // A user's department summary may omit the parent. Ask for that
        // department's own record once; a name or path never proves ancestry.
        if (direct && !roots.has(id) && parent === undefined) {
          pending.add(id);
          return;
        }
        parents.set(id, parent);
        pending.delete(id);
        if (roots.has(id) || parent === '0' || parent === undefined) return;
        if (!pathId(parent) || parent === authorizedRoots) throw unavailable();
        if (!roots.has(parent) && !parents.has(parent)) pending.add(parent);
      }
      if (new Set(data.items.map(item=>item?.id)).size!==data.items.length) throw unavailable();
      for (const item of data.items) record(item,true);
      // Batch shared ancestors and bound work even on malformed or cyclic trees.
      for (let count = 0; pending.size; count++) {
        if (count >= 32) throw unavailable();
        const batch = [...pending].slice(0, 50);
        for (const id of batch) pending.delete(id);
        for (const item of await departmentBatch(client, batch, requestSignal, { optional:true })) record(item);
      }
      const verified = new Set();
      for (const item of data.items) {
        const chain = new Set();
        let id = item.id;
        while (parents.has(id) && !roots.has(id)) {
          if (chain.has(id)) throw unavailable();
          chain.add(id);
          id = parents.get(id);
        }
        if (!roots.has(id)) continue;
        verified.add(id);
        for (const ancestor of chain) verified.add(ancestor);
      }
      return verified;
    }, timeoutMs, signal);
  }

  // Raw WPS IDs are only for the owner's access editor and server-side membership checks.
  // The route binds each parent and cursor to the requesting project session.
  async function listAccessDirectory({ identity, kind, parentId, cursor, signal } = {}) {
    if (object(identity) && identity.appId === appId && text(identity.companyId, 256) && identity.companyId !== companyId) {
      throw new DirectoryDiagnostic('工程所属企业与 WPS 配置的企业 ID 不一致。请在 WPS 配置中检测，核对大小写和易混字符。', true);
    }
    if (!belongsToEnterprise(identity) || !pathId(identity.userId) || identity.userId === '0'
      || (parentId !== undefined && (!pathId(parentId) || parentId === '0'))) throw accessForbidden();
    const page = (path, params, parse, throttle) =>
      readPage({ identity, cursor, signal }, path, { params, parse, forbidden:accessForbidden, throttle });
    if (kind === 'groups' || kind === 'myGroups') {
      if (parentId !== undefined) throw accessForbidden();
      const filter = kind === 'myGroups' ? { user_id:identity.userId, joined:'true' } : {};
      return page('/v7/groups', { source:'default', status:'enable', ...filter }, value => parseAccessGroup(value, companyId),
        kind === 'myGroups' ? membershipThrottle : directoryThrottle);
    }
    if (kind === 'groupUsers') {
      if (parentId === undefined) throw accessForbidden();
      return page(`/v7/groups/${encodeURIComponent(parentId)}/members`, { with_expand:'true', with_user_info:'true' },
        value => parseAccessGroupUser(value, parentId, companyId));
    }
    if (automatic && parentId === undefined) {
      if (kind === 'users' && cursor === undefined) return { items:[] };
      if (kind !== 'departments') throw accessForbidden();
      return bounded(async requestSignal => {
        const { roots, index, next } = await rootPage('departments', cursor, requestSignal);
        const end = index + contactsPageSize;
        return { items:roots.slice(index, end), ...next(end) };
      }, timeoutMs, signal);
    }
    const departmentId = parentId ?? rootDepartmentId;
    const path = `/v7/depts/${encodeURIComponent(departmentId)}`;
    if (kind === 'departments') {
      return page(path + '/children', { recursive:'false' }, value => {
        const { id, name } = parseDepartment(value);
        if (!pathId(id) || id === '0' || id === departmentId || id === rootDepartmentId
          || value.parent_id !== undefined && value.parent_id !== departmentId) throw unavailable();
        return { id, name:name.trim() };
      });
    }
    if (kind === 'users') {
      return page(path + '/members', { status:'active', recursive:'false', with_user_detail:'true' }, value => {
        const person = parseContact(value);
        if (!person || person.departmentId !== departmentId
          || value.user_info.company_id !== undefined && value.user_info.company_id !== companyId) return;
        const { userId:id, name, avatarUrl } = person;
        return { id, name, ...(avatarUrl ? { avatarUrl } : {}) };
      });
    }
    throw accessForbidden();
  }

  // The application route must bind partner, department, and cursor handles to its own authenticated scope.
  function readPartnerPage(options, path, collection, output, parse) {
    return readPage(options, path, { collection, output, parse, forbidden:partnerForbidden });
  }

  function listPartners(options = {}) {
    return readPartnerPage(options, '/v7/partners', 'partners', 'partners', parsePartner);
  }

  async function listPartnerDepartments({ partnerId, departmentId = '0', ...options } = {}) {
    if (!partnerPathId(partnerId) || !pathId(departmentId)) throw partnerForbidden();
    const path = `/v7/partners/${partnerId}/depts/${encodeURIComponent(departmentId)}/children`;
    return readPartnerPage(options, path, 'depts', 'departments', parsePartnerDepartment);
  }

  async function listPartnerContacts({ partnerId, departmentId = '0', ...options } = {}) {
    if (!partnerPathId(partnerId) || !pathId(departmentId)) throw partnerForbidden();
    const path = `/v7/partners/${partnerId}/depts/${encodeURIComponent(departmentId)}/members`;
    return readPartnerPage(options, path, 'users', 'contacts', value => {
      if (!object(value) || !pathId(value.user_id) || value.user_id === '0' || !text(value.user_name, 128)) throw unavailable();
      const id = `wps-partner:${createHash('sha256').update(JSON.stringify([appId, companyId, partnerId, value.user_id])).digest('hex')}`;
      return { id, name: value.user_name.trim() };
    });
  }

  async function readUsers(userIds, catalogue, signal) {
    if (!userIds.length) return new Map();
    const wanted = new Set(userIds);
    const body = JSON.stringify({ user_ids: userIds, status: ['active', 'notactive', 'disabled'], with_dept: true });
    // WPS uses 403 when every requested account is outside the app's visible directory.
    const result = await signedRequest('/v7/users/batch_read', signal, { body, optional: true });
    const users = new Map(), seen = new Set();
    for (const value of result ? directoryData(result, userIds.length).items : []) {
      if (!object(value) || !wanted.has(value.id) || seen.has(value.id)) throw unavailable();
      seen.add(value.id);
      if (!Array.isArray(value.depts) || value.depts.length > pageSize * maxPages) continue;
      const departments = new Map();
      for (const { id, name } of value.depts.map(parseDepartment)) {
        const visible = catalogue.get(id) ?? (!automatic && id === rootDepartmentId ? { name } : undefined);
        if (visible) departments.set(id, visible.name);
      }
      if (departments.size) users.set(value.id, {
        name: value.user_name, employeeId: value.employee_id, managerId: value.leader_id ?? value.leaderId, departments,
      });
    }
    return users;
  }

  async function readMailbox(userId, signal) {
    const result = await signedRequest(`/v7/user_mailboxes/${encodeURIComponent(userId)}`, signal, { optional: true });
    const email = result?.code === 0 ? result.data?.email_address : undefined;
    return text(email, 254) && /^[^\s@]+@[^\s@]+$/.test(email) ? email : undefined;
  }

  async function readPersonInfo({ identity, requests, signal } = {}) {
    if (!belongsToEnterprise(identity) || !Array.isArray(requests) || !requests.length || requests.length > WPS_PERSON_INFO_BATCH_LIMIT
      || requests.some(entry => !object(entry) || !text(entry.id, 128) || !belongsToEnterprise(entry.contactIdentity)
        || !pathId(entry.contactIdentity.userId) || entry.contactIdentity.userId === '0'
        || !Array.isArray(entry.parts) || !entry.parts.length || entry.parts.length > personParts.size
        || entry.parts.some(part => !personParts.has(part)))
      || new Set(requests.map(entry => entry.id)).size !== requests.length) {
      throw new WpsDirectoryError('WPS_DIRECTORY_FORBIDDEN', '当前账号没有此企业的 WPS 人员信息访问权限');
    }
    const selected = requests.map(({ id, contactIdentity, parts }) => ({ id, userId: contactIdentity.userId, parts: new Set(parts) }));
    try {
      return await bounded(async requestSignal => {
        const catalogue = await readCatalogue(requestSignal);
        const targetIds = [...new Set(selected.map(entry => entry.userId))];
        const users = await readUsers(targetIds, catalogue, requestSignal);
        const targets = selected.filter(entry => users.has(entry.userId));
        const leaders = new Map();
        for (const entry of targets) {
          const { managerId } = users.get(entry.userId);
          if (entry.parts.has('manager') && pathId(managerId) && managerId !== '0') leaders.set(entry.userId, managerId);
        }
        const additionalIds = [...new Set(leaders.values())].filter(id => !targetIds.includes(id));
        for (const [id, person] of await readUsers(additionalIds, catalogue, requestSignal)) users.set(id, person);
        const people = await Promise.all(targets.map(async ({ id, userId, parts }) => {
          const user = users.get(userId), leader = users.get(leaders.get(userId)), values = {};
          if (parts.has('department')) values.department = [...new Set(user.departments.values())].join('、').slice(0, 1024);
          if (parts.has('manager') && text(leader?.name, 128)) values.manager = leader.name;
          if (parts.has('employeeId') && text(user.employeeId, 100)) values.employeeId = user.employeeId;
          if (readEnterpriseMailbox && parts.has('email')) {
            const email = await readMailbox(userId, requestSignal);
            if (email) values.email = email;
          }
          return { id, values };
        }));
        return { people };
      }, timeoutMs, signal);
    } catch (error) {
      if (error instanceof WpsDirectoryError && error.code === 'WPS_DIRECTORY_ABORTED') throw error;
      throw unavailable();
    }
  }

  return Object.freeze({ listDepartments, listContacts, departmentMemberships, listAccessDirectory, listPartners, listPartnerDepartments, listPartnerContacts, readPersonInfo });
}
