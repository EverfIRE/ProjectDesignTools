import { setTimeout as delay } from 'node:timers/promises';
import { kso1Signature } from './wps-oauth-client.js';

const BASE = 'https://openapi.wps.cn';
const PRINCIPAL_PATH = '/v7/service_principals/current';
const MESSAGE_PATH = '/v7/messages/create';
const JSON_TYPE = 'application/json';
const RESPONSE_LIMIT = 65536;
const CARD_CONTENT_LIMIT = 5000;
const MIN_SEND_INTERVAL = 51;
const controls = /[\u0000-\u001f\u007f-\u009f]/u;
const bodyControls = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value, length, invalid = controls) => typeof value === 'string' && value.length <= length && !!value.trim() && !invalid.test(value);
const id = value => text(value, 256) && value === value.trim();
const fail = code => Object.assign(Error({
  WPS_MESSAGE_INVALID: 'WPS 消息标题、正文或链接无效，或内容超过允许大小',
  WPS_MESSAGE_FORBIDDEN: '当前账号没有企业 WPS 协作消息权限',
  WPS_MESSAGE_UNAVAILABLE: 'WPS 协作消息服务未连接，请检查企业应用配置',
  WPS_MESSAGE_REJECTED: 'WPS 拒绝了消息，请检查接收对象和企业应用权限',
  WPS_MESSAGE_UNKNOWN: 'WPS 消息发送结果未知，请先查看接收端',
}[code]), { code });

function safeLink(value) {
  if (!text(value, 2048) || value !== value.trim()) return false;
  try {
    const url = new URL(value);
    return /^https?:\/\//i.test(value) && !url.username && !url.password && !/\s/u.test(value);
  } catch {
    return false;
  }
}

const plain = content => ({ content, type: 'plain' });

export function buildWpsMessageCard({ title, body, links = [], interactions = [] }) {
  if (!text(title, 200) || !text(body, 4000, bodyControls) || !Array.isArray(links) || links.length > 3
    || !Array.isArray(interactions) || interactions.length > 3 || links.length && interactions.length
    || links.some(link => !text(link?.label, 80) || !safeLink(link?.url))
    || interactions.some(button => !text(button?.label, 80) || !(button.disabled === true && !button.key
      || button.disabled === undefined && typeof button.key === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(button.key)))) {
    throw fail('WPS_MESSAGE_INVALID');
  }
  const elements = [{ text: { tag: 'text', text: plain(body) } }];
  const callbackButtons = interactions.map(({ label, key, disabled }) => ({
    tag:'button', style:disabled ? 'disable' : 'normal', text:plain(label), ...(key ? { key } : {}),
  }));
  const linkButtons = links.map(({ label, url }) => ({ tag:'button', style:'normal', text:plain(label), link:{ url } }));
  const buttons = [...linkButtons, ...callbackButtons];
  if (buttons.length) elements.push({ action:{
    tag:'action', layout:'flow', actions:buttons.map(button => ({ button })),
  } });
  const localized = { header: { title: { tag: 'text', text: plain(title) } }, elements };
  if (Buffer.byteLength(JSON.stringify(localized)) > CARD_CONTENT_LIMIT) throw fail('WPS_MESSAGE_INVALID');
  return {
    config:interactions.length ? { shared_card:false, allowd_operate_list:['disable'] } : {},
    i18n_items:[{ key:'zh-CN', value:localized }],
  };
}

function cardBody(input) {
  const { receiver, interactions } = input;
  if (!['user', 'chat'].includes(receiver?.type) || !id(receiver.id) || interactions?.length && receiver.type !== 'user') {
    throw fail('WPS_MESSAGE_INVALID');
  }
  return JSON.stringify({
    type: 'card', receiver: { type: receiver.type, receiver_id: receiver.id },
    content: { card: buildWpsMessageCard(input) },
  });
}

async function readJson(response, signal) {
  const declared = response.headers.get('content-length');
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > RESPONSE_LIMIT)) throw Error('Response too large');
  if (!/^application\/(?:json|[\w.+-]+\+json)(?:\s*;|$)/i.test(response.headers.get('content-type') || '')) {
    throw Error('JSON response required');
  }
  const reader = response.body?.getReader();
  if (!reader) throw Error('No response body');
  let size = 0;
  const chunks = [];
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    for (;;) {
      signal.throwIfAborted();
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > RESPONSE_LIMIT) throw Error('Response too large');
      chunks.push(value);
    }
    signal.throwIfAborted();
    const parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, size)));
    if (!object(parsed)) throw Error('Invalid JSON response');
    return parsed;
  } finally {
    cancel();
    signal.removeEventListener('abort', cancel);
  }
}

async function bounded(operation, deadline, parent) {
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), deadline);
  const signal = parent ? AbortSignal.any([timeout.signal, parent]) : timeout.signal;
  let stop;
  try {
    signal.throwIfAborted();
    const cancelled = new Promise((_, reject) => {
      stop = () => reject(signal.reason);
      signal.addEventListener('abort', stop, { once: true });
    });
    return await Promise.race([operation(signal), cancelled]);
  } finally {
    clearTimeout(timer);
    if (stop) signal.removeEventListener('abort', stop);
    timeout.abort();
  }
}

export function createWpsCollaborationMessages({
  appId, appSecret, companyId, fetchImpl = globalThis.fetch, timeoutMs = 10000, now = Date.now,
} = {}) {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(appId ?? '') || !text(appSecret, 2048) || !id(companyId)
    || typeof fetchImpl !== 'function' || typeof now !== 'function' || !Number.isSafeInteger(timeoutMs)
    || timeoutMs < 1 || timeoutMs > 30000) throw fail('WPS_MESSAGE_UNAVAILABLE');
  const canSend = identity => identity?.appId === appId && identity?.companyId === companyId && id(identity.userId);
  let access, loading, nextSend = 0;

  function signed(method, requestUri, bearer, body = '') {
    const ksoDate = new Date(now()).toUTCString();
    return { method, ...(body ? { body } : {}), headers: {
      'content-type': JSON_TYPE, accept: JSON_TYPE, authorization: `Bearer ${bearer}`,
      'x-kso-id-type': 'internal', 'x-kso-date': ksoDate,
      'x-kso-authorization': kso1Signature({ appId, appSecret, method, requestUri, contentType: JSON_TYPE, ksoDate, body }),
    } };
  }

  async function request(path, init, signal, accept) {
    signal.throwIfAborted();
    let response;
    try {
      response = await fetchImpl(BASE + path, { ...init, redirect: 'error', credentials: 'omit', cache: 'no-store', signal });
      signal.throwIfAborted();
      if (!(response instanceof Response) || response.redirected || response.status >= 300 && response.status < 400) throw Error('Unexpected WPS response');
      return await accept(response, signal);
    } finally {
      if (response instanceof Response && response.body && !response.bodyUsed) void response.body.cancel().catch(() => {});
    }
  }

  const parseSuccess = (response, signal) => {
    if (response.status !== 200) throw fail('WPS_MESSAGE_UNAVAILABLE');
    return readJson(response, signal);
  };

  function getAccess() {
    if (access?.expiresAt > now()) return Promise.resolve(access);
    if (loading) return loading;
    loading = bounded(async signal => {
      const body = new URLSearchParams({ grant_type: 'client_credentials', client_id: appId, client_secret: appSecret }).toString();
      const issuedAfter = now();
      const token = await request('/oauth2/token', { method: 'POST', body, headers: {
        'content-type': 'application/x-www-form-urlencoded', accept: JSON_TYPE,
      } }, signal, parseSuccess);
      const { access_token: bearer, token_type: type, expires_in: seconds } = token;
      if (Object.hasOwn(token, 'code') || Object.hasOwn(token, 'error') || typeof bearer !== 'string'
        || !/^[\x21-\x7e]{1,12000}$/.test(bearer) || typeof type !== 'string' || type.toLowerCase() !== 'bearer'
        || !Number.isSafeInteger(seconds) || seconds < 1 || seconds > 7200) throw fail('WPS_MESSAGE_UNAVAILABLE');
      const principal = await request(PRINCIPAL_PATH, signed('GET', PRINCIPAL_PATH, bearer), signal, parseSuccess);
      if (principal.code !== 0 || principal.data?.company_id !== companyId || principal.data.app_id !== appId
        || principal.data.status !== 'active') throw fail('WPS_MESSAGE_UNAVAILABLE');
      const duration = seconds * 1000;
      const expiresAt = issuedAfter + duration - Math.min(30000, duration / 10);
      if (expiresAt <= now()) throw fail('WPS_MESSAGE_UNAVAILABLE');
      return access = { bearer, expiresAt };
    }, timeoutMs).catch(() => { throw fail('WPS_MESSAGE_UNAVAILABLE'); }).finally(() => { loading = undefined; });
    return loading;
  }

  async function waitForSlot(signal) {
    for (;;) {
      signal.throwIfAborted();
      const current = performance.now();
      if (current >= nextSend) {
        nextSend = current + MIN_SEND_INTERVAL;
        return;
      }
      await delay(Math.ceil(nextSend - current), undefined, { signal });
    }
  }

  async function sendCard(input) {
    if (!canSend(input?.actor)) throw fail('WPS_MESSAGE_FORBIDDEN');
    const body = cardBody(input);
    let transmitting = false;
    let preflightFailed = false;
    try {
      return await bounded(async signal => {
        const credential = await getAccess();
        await waitForSlot(signal);
        try { input.beforeSend?.(); }
        catch (error) { preflightFailed = true; throw error; }
        const init = signed('POST', MESSAGE_PATH, credential.bearer, body);
        transmitting = true;
        return request(MESSAGE_PATH, init, signal, async response => {
          if (response.status === 401 && access === credential) access = undefined;
          if (response.status >= 400 && response.status < 500) throw fail('WPS_MESSAGE_REJECTED');
          if (response.status !== 200) throw fail('WPS_MESSAGE_UNKNOWN');
          const result = await readJson(response, signal);
          if (Number.isInteger(result.code) && result.code !== 0) throw fail('WPS_MESSAGE_REJECTED');
          if (result.code !== 0 || !id(result.data?.message_id)) throw fail('WPS_MESSAGE_UNKNOWN');
          return { messageId: result.data.message_id };
        });
      }, timeoutMs * 2, input.signal);
    } catch (error) {
      if (preflightFailed || ['WPS_MESSAGE_REJECTED', 'WPS_MESSAGE_UNKNOWN'].includes(error?.code)) throw error;
      throw fail(transmitting ? 'WPS_MESSAGE_UNKNOWN' : 'WPS_MESSAGE_UNAVAILABLE');
    }
  }

  return Object.freeze({ canSend, sendCard });
}
