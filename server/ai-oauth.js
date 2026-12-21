import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { assetAllowed, visibleProject } from './page-permissions.js';
import { parseProjectLink } from '../public/core/project-link.js';
import { accessMode, passwordRequired } from './project-access.js';
import { AI_EDIT, AI_GRANT_LIMIT, AI_READ, AI_SCOPES, aiHash, aiId } from './ai-state.js';

const TX_MS = 10 * 60_000;
const CODE_MS = 90_000;
const GRANT_MS = 24 * 60 * 60_000;
const MAX_PENDING = 256;
const MAX_WPS_GRANTS = 4096;
const MAX_FORM_BYTES = 8192;
const OPAQUE = /^[A-Za-z0-9_-]{43}$/;
const VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/;
const TX = /^ac_[a-f0-9]{32}$/;
const TOKEN = /^lwa\.([A-Za-z_][A-Za-z0-9_-]{0,63})\.([A-Za-z0-9_-]{43})$/;
const secret = () => randomBytes(32).toString('base64url');
const cookieName = '__Host-lw-ai-consent';

export function createAiOauth({ clients, origin, getRoom, saveState, verifyConsent, verifyWpsGrant, bodyJSON, json, rate, RequestError }) {
  const transactions = new Map(), codes = new Map(), wpsBindings = new Map();
  const resources = new Set([origin + '/mcp', origin + '/api/ai/v1']);
  const fail = (status, code, message) => { throw new RequestError(status, code, message); };
  const deny = () => fail(401, 'AI_AUTH_REQUIRED', '请提供此接口的有效 AI 授权');
  const now = () => Date.now();
  function prune(entries) {
    const time = now();
    for (const [key, entry] of entries) if (entry.expiresAt <= time) entries.delete(key);
  }
  function ip(request) { return request.socket.remoteAddress || 'unknown'; }
  function requestedScope(value) {
    if (value === null) return AI_READ;
    const parts = value.split(' ');
    if (!parts.length || new Set(parts).size !== parts.length || parts.some(part => !AI_SCOPES.includes(part))) return null;
    return parts.includes(AI_EDIT) ? `${AI_READ} ${AI_EDIT}` : AI_READ;
  }
  function redirect(response, location) {
    response.writeHead(303, { Location:location, 'Cache-Control':'no-store' });
    response.end();
  }
  function callback(transaction, output) {
    const url = new URL(transaction.redirectUri);
    for (const [name, value] of Object.entries(output)) url.searchParams.set(name, value);
    url.searchParams.set('state', transaction.state);
    return url.href;
  }
  function keys(params, allowed) {
    const seen = new Set();
    for (const key of params.keys()) {
      if (!allowed.includes(key) || seen.has(key)) return false;
      seen.add(key);
    }
    return true;
  }
  function resourceUri(value) {
    if (typeof value !== 'string' || !/^https:\/\/[^/?#\s\\]+\/(?:mcp|api\/ai\/v1)$/i.test(value)) return null;
    try {
      const url = new URL(value), canonical = url.origin + url.pathname;
      return !url.username && !url.password && resources.has(canonical) ? canonical : null;
    } catch { return null; }
  }
  function method(request, expected, response) {
    if (request.method !== expected) {
      response.setHeader('Allow', expected);
      fail(405, 'METHOD_NOT_ALLOWED', `请使用 ${expected} 请求`);
    }
  }
  function begin(request, response, url) {
    method(request, 'GET', response);
    rate(`ai:authorize:${ip(request)}`, 30);
    prune(transactions);
    if (transactions.size >= MAX_PENDING) fail(503, 'AI_AUTH_BUSY', '当前待确认授权较多，请稍后再试');
    const params = url.searchParams;
    if (!keys(params, ['response_type','client_id','redirect_uri','resource','scope','state','code_challenge','code_challenge_method','project_link'])) {
      fail(400, 'invalid_request', '授权请求包含未知或重复的参数');
    }
    const client = clients.get(params.get('client_id'));
    const redirectUri = params.get('redirect_uri');
    if (!client?.redirectUris.includes(redirectUri)) fail(400, 'invalid_request', '客户端或回调地址未登记');
    const state = params.get('state');
    if (!state || state.length > 256 || /[\u0000-\u001f\u007f]/u.test(state)) fail(400, 'invalid_request', '授权请求需要有效的 state');
    const transaction = { client, redirectUri, state };
    const reject = error => redirect(response, callback(transaction, { error }));
    if (params.get('response_type') !== 'code') return reject('unsupported_response_type');
    const scope = requestedScope(params.get('scope'));
    if (!scope) return reject('invalid_scope');
    const resource = resourceUri(params.get('resource'));
    if (!resource) return reject('invalid_target');
    const challenge = params.get('code_challenge');
    if (params.get('code_challenge_method') !== 'S256' || !OPAQUE.test(challenge ?? '')) return reject('invalid_request');
    const projectLink = params.get('project_link') ?? '';
    if (projectLink && !parseProjectLink(projectLink, { origin, sharedOnly:true })) return reject('invalid_request');
    const id = aiId('ac'), value = secret();
    transactions.set(id, { ...transaction, scope, resource, challenge, projectLink, cookieHash:aiHash(value), expiresAt:now() + TX_MS, busy:false });
    response.setHeader('Set-Cookie', `${cookieName}=${value}; Path=/; Max-Age=${TX_MS / 1000}; HttpOnly; Secure; SameSite=Strict`);
    redirect(response, `/ai-consent.html?request=${id}`);
  }

  function transactionFor(request, id) {
    const transaction = transactions.get(id);
    const cookies = (request.headers.cookie || '').split(';').map(value => value.trim()).filter(value => value.startsWith(`${cookieName}=`));
    const value = cookies.length === 1 && cookies[0].slice(cookieName.length + 1);
    if (!transaction || transaction.expiresAt <= now() || !value || !OPAQUE.test(value) || aiHash(value) !== transaction.cookieHash) {
      fail(401, 'AI_CONSENT_EXPIRED', '此授权请求已失效，请从 AI 客户端重新开始');
    }
    return transaction;
  }

  function chooseProject(transaction, link) {
    const chosen = parseProjectLink(link, { origin, sharedOnly:true });
    if (!chosen) fail(400, 'AI_INVALID_LINK', '请提供本站的共享项目链接');
    const suggested = transaction.projectLink && parseProjectLink(transaction.projectLink, { origin, sharedOnly:true });
    if (suggested && suggested.projectId !== chosen.projectId) fail(400, 'AI_INVALID_LINK', '项目与 AI 客户端请求不一致，请重新发起授权');
    return getRoom(chosen.projectId).record;
  }

  async function consent(request, response, url, id) {
    const transaction = transactionFor(request, id);
    const role = transaction.scope.includes(AI_EDIT) ? 'editor' : 'reader';
    rate(`ai:consent:${ip(request)}`, 45);
    if (request.method === 'GET') {
      if (!keys(url.searchParams, ['projectLink'])) fail(400, 'AI_INVALID_INPUT', '授权请求参数无效');
      const link = url.searchParams.get('projectLink') ?? transaction.projectLink;
      const target = link && chooseProject(transaction, link);
      const project = target ? { id:target.project.id, name:target.project.name, accessMode:accessMode(target),
        passwordRequired:accessMode(target) !== 'wps' && passwordRequired(target, role) } : null;
      return json(response, 200, { client:transaction.client.name, callbackOrigin:new URL(transaction.redirectUri).origin, scope:transaction.scope, projectLink:link, project });
    }
    method(request, 'POST', response);
    if (request.headers.origin !== origin) fail(403, 'ORIGIN_FORBIDDEN', '请在授权页面确认连接');
    const input = await bodyJSON(request, 16 * 1024);
    if (Object.keys(input).some(key => !['decision','projectLink','nickname','password'].includes(key)) || !['approve','deny'].includes(input.decision)) {
      fail(400, 'AI_INVALID_INPUT', '授权决定无效');
    }
    if (transactionFor(request, id) !== transaction || transaction.busy) fail(409, 'AI_CONSENT_BUSY', '正在处理此授权请求');
    if (input.decision === 'deny') {
      transactions.delete(id);
      return json(response, 200, { redirect:callback(transaction, { error:'access_denied' }) });
    }
    transaction.busy = true;
    try {
      const record = chooseProject(transaction, input.projectLink ?? transaction.projectLink);
      const identity = await verifyConsent(request, record, role, input);
      transactionFor(request, id);
      prune(codes);
      if (codes.size >= MAX_PENDING) fail(503, 'AI_AUTH_BUSY', '当前待交换授权较多，请稍后再试');
      const code = secret();
      codes.set(aiHash(code), { ...transaction, ...identity, role, projectId:record.project.id,
        accessRevision:record.accessRevision ?? 0, authMode:accessMode(record), expiresAt:now() + CODE_MS });
      transactions.delete(id);
      json(response, 200, { redirect:callback(transaction, { code }) });
    } finally { transaction.busy = false; }
  }

  async function formBody(request) {
    if (!/^application\/x-www-form-urlencoded(?:\s*;|$)/i.test(request.headers['content-type'] || '')) {
      request.resume();
      fail(400, 'invalid_request', '请使用 URL 编码表单换取授权');
    }
    const chunks = [];
    let length = 0;
    if (Number(request.headers['content-length']) > MAX_FORM_BYTES) {
      request.resume();
      fail(400, 'invalid_request', '授权表单过大');
    }
    for await (const chunk of request) {
      length += chunk.length;
      if (length > MAX_FORM_BYTES) fail(400, 'invalid_request', '授权表单过大');
      chunks.push(chunk);
    }
    return new URLSearchParams(Buffer.concat(chunks, length).toString('utf8'));
  }

  function policyCurrent(record, grant, role, wpsSessionId) {
    if (grant.accessRevision !== (record.accessRevision ?? 0) || grant.authMode !== accessMode(record)) return false;
    if (grant.authMode !== 'wps') return true;
    const auth = verifyWpsGrant(record, role, wpsSessionId);
    if (!auth || wpsBindings.get(grant.id)?.scope !== JSON.stringify(auth.wpsScope)) return false;
    return auth;
  }

  async function token(request, response) {
    method(request, 'POST', response);
    rate(`ai:token:${ip(request)}`, 60);
    const params = await formBody(request);
    if (!keys(params, ['grant_type','client_id','redirect_uri','resource','code','code_verifier'])) fail(400, 'invalid_request', '授权表单包含未知或重复字段');
    if (params.get('grant_type') !== 'authorization_code') fail(400, 'unsupported_grant_type', '仅支持 authorization_code');
    const suppliedCode = params.get('code'), proof = params.get('code_verifier');
    const invalid = () => fail(400, 'invalid_grant', '授权码无效、已使用或已过期');
    if (!OPAQUE.test(suppliedCode ?? '') || !VERIFIER.test(proof ?? '')) invalid();
    const key = aiHash(suppliedCode);
    const code = codes.get(key);
    const digest = createHash('sha256').update(proof).digest('base64url');
    if (!code || code.expiresAt <= now() || code.client.id !== params.get('client_id') || code.redirectUri !== params.get('redirect_uri') ||
      code.resource !== resourceUri(params.get('resource')) || !timingSafeEqual(Buffer.from(digest), Buffer.from(code.challenge))) invalid();
    codes.delete(key);
    if (code.authMode === 'wps') {
      prune(wpsBindings);
      if (wpsBindings.size >= MAX_WPS_GRANTS) fail(503, 'AI_AUTH_BUSY', '当前授权较多，请稍后再试');
    }
    const accessToken = `lwa.${code.projectId}.${secret()}`;
    const issuedAt = now();
    const expiresAt = Math.min(code.principalExpiresAt ?? Infinity, issuedAt + GRANT_MS);
    const grant = { id:aiId('ai'), clientId:code.client.id, redirectUri:code.redirectUri, resource:code.resource, scope:code.scope,
      accessRevision:code.accessRevision, authMode:code.authMode, actor:code.actor, tokenHash:aiHash(accessToken), issuedAt, expiresAt,
      ...(code.subjectId && {subjectId:code.subjectId}) };
    const assertCurrent = record => {
      if (expiresAt <= now() || !policyCurrent(record, grant, code.role, code.wpsSessionId)) invalid();
    };
    if (code.wpsSessionId) {
      const auth = verifyWpsGrant(getRoom(code.projectId).record,code.role,code.wpsSessionId);
      if (!auth) invalid();
      wpsBindings.set(grant.id, { id:code.wpsSessionId, expiresAt, scope:JSON.stringify(auth.wpsScope) });
    }
    try {
      await saveState(code.projectId, record => {
        assertCurrent(record);
        const aiDelegations = (record.aiDelegations ?? []).filter(item => isActive(record, item));
        if (aiDelegations.length >= AI_GRANT_LIMIT) fail(429, 'AI_GRANT_LIMIT', '项目授权已满，请先撤销闲置授权');
        return { ...record, aiDelegations:[...aiDelegations, grant] };
      }, assertCurrent);
      assertCurrent(getRoom(code.projectId).record);
    } catch (error) {
      wpsBindings.delete(grant.id);
      throw error;
    }
    response.setHeader('Pragma', 'no-cache');
    json(response, 200, { access_token:accessToken, token_type:'Bearer', expires_in:Math.ceil((expiresAt - now()) / 1000), scope:code.scope });
  }

  function isConfigured(grant) { return resources.has(grant.resource) && clients.get(grant.clientId)?.redirectUris.includes(grant.redirectUri); }
  function isActive(record, grant) {
    const role = grant.scope.includes(AI_EDIT) ? 'editor' : 'reader';
    return grant.expiresAt > now() && isConfigured(grant) && policyCurrent(record, grant, role, wpsBindings.get(grant.id)?.id);
  }
  function authorize(request, response, path) {
    const match = /^Bearer ([^ ]+)$/i.exec(request.headers.authorization ?? '');
    const type = match ? TOKEN.exec(match[1]) : null;
    const challenge = () => {
      const error = type ? 'error="invalid_token", ' : '';
      response.setHeader('WWW-Authenticate', `Bearer ${error}scope="${AI_READ}", resource_metadata="${origin}/.well-known/oauth-protected-resource${path}"`);
      deny();
    };
    if (!type) return challenge();
    const [, projectId] = type, digest = aiHash(match[1]);
    const session = {projectId};
    let grant;
    const assert = () => {
      let room;
      try { room = getRoom(projectId); } catch (error) { if (error.code !== 'PROJECT_NOT_FOUND') throw error; return challenge(); }
      const record = room.record;
      const current = record.aiDelegations?.find(item => item.tokenHash === digest);
      const authorization = current && isActive(record,current);
      if (!authorization || (grant && current.id !== grant.id) || current.resource !== origin + path) return challenge();
      if (current.authMode === 'wps') Object.assign(session,authorization);
      grant = current;
      return {...record, project:visibleProject(record.project,session.wpsScope),
        ...(room.uncertainAiReceipts?.length && {uncertainAiReceipts:room.uncertainAiReceipts})};
    };
    assert();
    Object.assign(session,{clientId:grant.id, role:grant.scope.includes(AI_EDIT) ? 'editor' : 'reader',
      nickname:grant.actor,...(grant.subjectId&&{subjectId:grant.subjectId})});
    function assertDownload(assetId){
      const record=assert();
      if(session.wpsScope&&!assetAllowed(getRoom(projectId).record.project,session.wpsScope,assetId,'downloader'))
        throw new RequestError(403,'DOWNLOAD_FORBIDDEN','此账号没有项目附件下载权限。');
      return record;
    }
    return { grant, assert, assertDownload, session };
  }
  function list(record) {
    return (record.aiDelegations ?? []).filter(grant => isActive(record, grant)).map(grant => ({ id:grant.id,
      client:clients.get(grant.clientId).name, scope:grant.scope, resource:grant.resource,
      issuedAt:new Date(grant.issuedAt).toISOString(), expiresAt:new Date(grant.expiresAt).toISOString() }));
  }
  function forget(id) { wpsBindings.delete(id); }
  function metadata(resource) { return { resource, authorization_servers:[origin], scopes_supported:[...AI_SCOPES], bearer_methods_supported:['header'] }; }

  async function route(request, response, url) {
    if (url.pathname === '/oauth/authorize') return begin(request, response, url);
    if (url.pathname === '/oauth/token') {
      try { return await token(request, response); }
      catch (error) {
        if (!error.status || !/^[a-z_]+$/.test(error.code ?? '')) throw error;
        return json(response, error.status, { error:error.code, error_description:error.message });
      }
    }
    const id = url.pathname.slice('/api/ai/consent/'.length);
    if (TX.test(id)) return consent(request, response, url, id);
    fail(404, 'NOT_FOUND', '找不到此接口');
  }
  return { authorize, route, list, forget, metadata };
}
