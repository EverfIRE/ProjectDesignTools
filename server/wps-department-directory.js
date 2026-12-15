import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { kso1Signature } from './wps-oauth-client.js';
import { SMART_PERSON_INFO_PARTS } from '../public/core/smart-document-person-info.js';
import { smartAutomationContactId } from '../public/core/smart-document-contact-actor.js';
import { normalizeWpsAvatarUrl } from '../public/core/wps-identity.js';

const base = 'https://openapi.wps.cn';
const pageSize = 100;
const contactsPageSize = 50;
const maxPages = 10;
const maxDirectoryBytes = 512 * 1024;
const maxTokenBytes = 16 * 1024;
const requestSpacingMs = 105;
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
  const timer = setTimeout(() => controller.abort(unavailable()), timeoutMs);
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
  let credential, tokenRequest;
  let nextRequestAt = 0;

  async function waitForRequestSlot(signal) {
    for (;;) {
      signal.throwIfAborted();
      const current = performance.now();
      if (current >= nextRequestAt) {
        nextRequestAt = current + requestSpacingMs;
        return;
      }
      await delay(Math.ceil(nextRequestAt - current), undefined, { signal });
    }
  }

  async function request(path, init, signal, limit, { signed = false, optional = false, partnerDirectory = false } = {}) {
    signal.throwIfAborted();
    let response;
    try {
      response = await fetchImpl(base + path, { ...init, redirect: 'error', credentials: 'omit', cache: 'no-store', signal });
      signal.throwIfAborted();
      if (!(response instanceof Response) || response.redirected) throw unavailable();
      if (signed && response.status === 401) throw tokenRejected;
      if (partnerDirectory && response.status === 403) throw partnerForbidden();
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
    }, timeoutMs).finally(() => { tokenRequest = undefined; });
    return tokenRequest;
  }

  async function signedRequest(path, signal, { body = '', optional = false, partnerDirectory = false } = {}) {
    const method = body ? 'POST' : 'GET';
    for (let attempt = 0; attempt < 2; attempt++) {
      signal.throwIfAborted();
      const access = await appToken();
      await waitForRequestSlot(signal);
      const ksoDate = new Date(now()).toUTCString(), contentType = 'application/json';
      try {
        return await request(path, { method, ...(body ? { body } : {}), headers: {
          accept: contentType, 'content-type': contentType, authorization: `Bearer ${access.bearer}`,
          'x-kso-date': ksoDate, 'x-kso-authorization': kso1Signature({ appId, appSecret, method, requestUri: path, contentType, ksoDate, body }),
        } }, signal, maxDirectoryBytes, { signed: true, optional, partnerDirectory });
      } catch (error) {
        if (error !== tokenRejected) throw error;
        if (credential === access) credential = undefined;
      }
    }
    throw unavailable();
  }

  async function readCatalogue(signal) {
    const departments = new Map(), cursors = new Set();
    const query = new URLSearchParams({ recursive: 'true', page_size: String(pageSize) });
    const path = `/v7/depts/${encodeURIComponent(rootDepartmentId)}/children`;
    for (let page = 0; page < maxPages; page++) {
      const data = directoryData(await signedRequest(`${path}?${query}`, signal), pageSize);
      for (const value of data.items) {
        const department = parseDepartment(value);
        if (!departments.has(department.id)) departments.set(department.id, department);
      }
      const cursor = data.next_page_token;
      if (cursor === undefined || cursor === '') return departments;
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
            const visible = catalogue.get(department.id) ?? (department.id === rootDepartmentId ? department : undefined);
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

  async function listContacts({ identity, cursor, signal } = {}) {
    if (!belongsToEnterprise(identity)) {
      throw new WpsDirectoryError('WPS_DIRECTORY_FORBIDDEN', '当前账号没有此企业的 WPS 通讯录访问权限');
    }
    if (cursor !== undefined && !text(cursor, 256)) {
      throw new WpsDirectoryError('WPS_DIRECTORY_CURSOR_INVALID', 'WPS 通讯录分页标记无效');
    }
    const path = `/v7/depts/${encodeURIComponent(rootDepartmentId)}/members`;
    const query = new URLSearchParams({ status: 'active', recursive: 'true', with_user_detail: 'true', page_size: String(contactsPageSize) });
    if (cursor !== undefined) query.set('page_token', cursor);
    try {
      return await bounded(async requestSignal => {
        const data = directoryData(await signedRequest(`${path}?${query}`, requestSignal), contactsPageSize);
        const next = data.next_page_token;
        if (next !== undefined && next !== '' && (!text(next, 256) || next === cursor)) throw unavailable();
        const people = data.items.map(parseContact).filter(Boolean);
        const catalogue = people.some(person => person.departmentId !== rootDepartmentId) ? await readCatalogue(requestSignal) : new Map();
        const contacts = new Map();
        for (const { userId, departmentId, name, avatarUrl } of people) {
          if (departmentId !== rootDepartmentId && !catalogue.has(departmentId)) continue;
          const id = smartAutomationContactId({ appId, companyId, userId });
          if (!contacts.has(id)) contacts.set(id, { id, name, ...(avatarUrl ? { avatarUrl } : {}) });
        }
        return { contacts: [...contacts.values()], ...(next ? { nextCursor: next } : {}) };
      }, timeoutMs, signal);
    } catch (error) {
      if (error instanceof WpsDirectoryError && error.code === 'WPS_DIRECTORY_ABORTED') throw error;
      throw unavailable();
    }
  }

  async function readPartnerPage({ identity, cursor, signal }, path, collection, output, parse) {
    if (!belongsToEnterprise(identity)) throw partnerForbidden();
    if (cursor !== undefined && !text(cursor, 256)) {
      throw new WpsDirectoryError('WPS_DIRECTORY_CURSOR_INVALID', 'WPS 通讯录分页标记无效');
    }
    const query = new URLSearchParams({ page_size: String(contactsPageSize) });
    if (cursor !== undefined) query.set('page_token', cursor);
    try {
      return await bounded(async requestSignal => {
        const upstream = await signedRequest(`${path}?${query}`, requestSignal, { partnerDirectory: true });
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
      if (error instanceof WpsDirectoryError && ['WPS_DIRECTORY_ABORTED', 'WPS_DIRECTORY_FORBIDDEN'].includes(error.code)) throw error;
      throw unavailable();
    }
  }

  // The application route must bind partner, department, and cursor handles to its own authenticated scope.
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
        const visible = catalogue.get(id) ?? (id === rootDepartmentId ? { name } : undefined);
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

  return Object.freeze({ listDepartments, listContacts, listPartners, listPartnerDepartments, listPartnerContacts, readPersonInfo });
}
