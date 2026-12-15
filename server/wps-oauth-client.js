import { createHash, createHmac } from 'node:crypto';
import { normalizeWpsAvatarUrl } from '../public/core/wps-identity.js';

const BASE = 'https://openapi.wps.cn';
const LOGIN_SCOPE = 'kso.user_base.read';
const CLOUD_FILES_SCOPE = [LOGIN_SCOPE, 'kso.file.read', 'kso.file.search', 'kso.doclib.read'].join(',');
const RESPONSE_BYTES = 65536;
const controls = /[\u0000-\u001f\u007f]/;
class WpsOAuthError extends Error {
  constructor(code, message) { super(message); this.name = 'WpsOAuthError'; this.code = code; }
}
const fail = (code, message) => { throw new WpsOAuthError(code, message); };
const text = (value, maximum, minimum = 1) => typeof value === 'string' && value.length >= minimum && value.length <= maximum && !controls.test(value);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const bearer = value => text(value, 16384) && /^[\x21-\x7e]+$/.test(value);
const duration = value => Number.isSafeInteger(value) && value > 0 && value <= 2147483647;
function configuration(appId, appSecret) {
  if (!text(appId, 128) || !/^[A-Za-z0-9_-]+$/.test(appId) || !text(appSecret, 2048) || appSecret.trim() !== appSecret) fail('WPS_CONFIG_INVALID', 'WPS 应用配置无效');
}
function httpUrl(value, maximum = 4096) {
  if (!text(value, maximum) || value.trim() !== value) return false;
  try { const url = new URL(value); return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password && !url.hash; }
  catch { return false; }
}

/** Official KSO-1: the body-hash segment is EMPTY for an empty request body. */
export function kso1Signature({ appId, appSecret, method, requestUri, contentType, ksoDate, body = '' } = {}) {
  configuration(appId, appSecret);
  if (!text(method, 16) || !/^[A-Z]+$/.test(method) || !text(requestUri, 4096) || !requestUri.startsWith('/') || requestUri.startsWith('//') || !text(contentType, 128) || !text(ksoDate, 64) || !Number.isFinite(Date.parse(ksoDate)) || typeof body !== 'string' || Buffer.byteLength(body) > RESPONSE_BYTES) fail('WPS_CONFIG_INVALID', 'WPS 签名参数无效');
  const bodyHash = body.length ? createHash('sha256').update(body, 'utf8').digest('hex') : '';
  const input = `KSO-1${method}${requestUri}${contentType}${ksoDate}${bodyHash}`;
  const signature = createHmac('sha256', appSecret).update(input, 'utf8').digest('hex');
  return `KSO-1 ${appId}:${signature}`;
}

async function readJSON(response, signal) {
  if (!response || !Number.isInteger(response.status) || !response.headers?.get) fail('WPS_RESPONSE_INVALID', 'WPS 响应格式无效');
  if (response.redirected || response.status >= 300 && response.status < 400) fail('WPS_REDIRECT', 'WPS 响应发生了不允许的重定向');
  if (response.status !== 200) fail('WPS_HTTP_ERROR', 'WPS 请求未成功，请稍后重试或检查服务配置');
  const declared = response.headers.get('content-length');
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > RESPONSE_BYTES)) fail('WPS_RESPONSE_TOO_LARGE', 'WPS 响应超过允许大小');
  if (!/^application\/(?:json|[\w.+-]+\+json)(?:\s*;|$)/i.test(response.headers.get('content-type') || '') || !response.body?.getReader) fail('WPS_RESPONSE_INVALID', 'WPS 返回了无效的 JSON 响应');
  const reader = response.body.getReader(), chunks = []; let size = 0;
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      if (!(value instanceof Uint8Array)) fail('WPS_RESPONSE_INVALID', 'WPS 响应格式无效');
      size += value.byteLength;
      if (size > RESPONSE_BYTES) { cancel(); fail('WPS_RESPONSE_TOO_LARGE', 'WPS 响应超过允许大小'); }
      chunks.push(Buffer.from(value));
    }
    let data;
    try { data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, size))); }
    catch { fail('WPS_RESPONSE_INVALID', 'WPS 返回了无效的 JSON 响应'); }
    if (!object(data)) fail('WPS_RESPONSE_INVALID', 'WPS 响应格式无效');
    return data;
  } finally { signal.removeEventListener('abort', cancel); reader.releaseLock(); }
}

/** Pure provider adapter: construction does not make network requests or start sessions. */
export function createWpsOAuthClient({ appId, appSecret, redirectUri, fetchImpl = globalThis.fetch, timeoutMs = 10000 } = {}) {
  configuration(appId, appSecret);
  if (!httpUrl(redirectUri, 2048) || typeof fetchImpl !== 'function' || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60000) fail('WPS_CONFIG_INVALID', 'WPS 回调地址或客户端配置无效');
  async function request(path, init) {
    const controller = new AbortController(); let timer, response;
    const timeout = new Promise((_, reject) => { timer = setTimeout(() => { reject(new WpsOAuthError('WPS_TIMEOUT', 'WPS 请求超时，请重试')); controller.abort(); }, timeoutMs); });
    try {
      const work = (async () => {
        response = await fetchImpl(`${BASE}${path}`, { ...init, redirect: 'error', credentials: 'omit', cache: 'no-store', signal: controller.signal });
        controller.signal.throwIfAborted();
        return readJSON(response, controller.signal);
      })();
      return await Promise.race([work, timeout]);
    } catch (error) {
      if (error instanceof WpsOAuthError) throw error;
      // Upstream exceptions and response bodies may contain credentials. Never expose them.
      fail('WPS_NETWORK_ERROR', 'WPS 服务连接失败，请稍后重试');
    } finally {
      clearTimeout(timer); controller.abort();
      if (response?.body && !response.bodyUsed) void response.body.cancel().catch(() => {});
    }
  }
  function authorizationUrl(state, scope) {
    if (typeof state !== 'string' || !/^[A-Za-z0-9_-]{20,256}$/.test(state)) fail('WPS_STATE_INVALID', '登录状态校验参数无效');
    const url = new URL('/oauth2/auth', BASE);
    url.search = new URLSearchParams({ response_type: 'code', client_id: appId, redirect_uri: redirectUri, scope, state }).toString();
    return url.href;
  }
  return Object.freeze({
    appId, redirectUri,
    authorizationUrl: state => authorizationUrl(state, LOGIN_SCOPE),
    cloudFilesAuthorizationUrl: state => authorizationUrl(state, CLOUD_FILES_SCOPE),
    cloudRelationsAuthorizationUrl: state => authorizationUrl(state, CLOUD_FILES_SCOPE + ',kso.dbsheet.read'),
    cloudWikiAuthorizationUrl: state => authorizationUrl(state, `${LOGIN_SCOPE},kso.wiki.readwrite`),
    async exchangeCode(code) {
      if (!text(code, 8192) || !code.trim()) fail('WPS_CODE_INVALID', 'WPS 授权码无效，请重新登录');
      const body = new URLSearchParams({ grant_type: 'authorization_code', client_id: appId, client_secret: appSecret, code, redirect_uri: redirectUri }).toString();
      const data = await request('/oauth2/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body });
      if (Object.hasOwn(data, 'code') || Object.hasOwn(data, 'error')) fail('WPS_OAUTH_REJECTED', 'WPS 授权未成功，请重新登录或检查应用配置');
      if (!bearer(data.access_token) || !duration(data.expires_in) || typeof data.token_type !== 'string' || data.token_type.toLowerCase() !== 'bearer') fail('WPS_RESPONSE_INVALID', 'WPS 授权响应缺少有效凭证');
      const result = { accessToken: data.access_token, expiresIn: data.expires_in, tokenType: 'bearer' };
      if (data.refresh_token !== undefined) {
        if (!bearer(data.refresh_token)) fail('WPS_RESPONSE_INVALID', 'WPS 刷新凭证无效');
        result.refreshToken = data.refresh_token;
      }
      if (data.refresh_expires_in !== undefined) {
        const seconds = typeof data.refresh_expires_in === 'string' && /^\d+$/.test(data.refresh_expires_in) ? Number(data.refresh_expires_in) : data.refresh_expires_in;
        if (!result.refreshToken || !duration(seconds)) fail('WPS_RESPONSE_INVALID', 'WPS 刷新凭证有效期无效');
        result.refreshExpiresIn = seconds;
      }
      return result;
    },
    async fetchUser(accessToken) {
      if (!bearer(accessToken)) fail('WPS_TOKEN_INVALID', 'WPS 用户凭证无效，请重新登录');
      const ksoDate = new Date().toUTCString();
      const data = await request('/v7/users/current', { method: 'GET', headers: {
        'content-type': 'application/json', accept: 'application/json', authorization: `Bearer ${accessToken}`,
        'x-kso-date': ksoDate, 'x-kso-authorization': kso1Signature({ appId, appSecret, method: 'GET', requestUri: '/v7/users/current', contentType: 'application/json', ksoDate, body: '' }),
      } });
      if (data.code !== 0) fail('WPS_USER_REJECTED', 'WPS 用户信息校验未成功，请重新登录');
      const user = data.data;
      if (!object(user) || !text(user.id, 256) || !user.id.trim() || !text(user.company_id, 256) || !user.company_id.trim() || !text(user.user_name, 256, 0)) fail('WPS_IDENTITY_INVALID', 'WPS 返回的用户身份信息不完整');
      const result = { id: user.id, companyId: user.company_id, name: user.user_name };
      const avatar = normalizeWpsAvatarUrl(user.avatar);
      if (avatar) result.avatar = avatar;
      return result;
    },
  });
}
