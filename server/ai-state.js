import {editingGuide} from '../public/core/editing-guide.js';
import { createHash, randomBytes } from 'node:crypto';
import { isIP } from 'node:net';

export const AI_READ = 'project:read';
export const AI_EDIT = 'project:edit';
export const AI_SCOPES = Object.freeze([AI_READ, AI_EDIT]);
export const AI_GRANT_LIMIT = 24;
export const AI_RECEIPT_LIMIT = 128;
export const AI_RESULT_BYTES = 4096;
export const AI_STATE_BYTES = 640 * 1024;
export const AI_CLIENT_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/;
export const AI_GRANT_ID = /^ai_[a-f0-9]{32}$/;
export const AI_PLAN_ID = /^ap_[a-f0-9]{32}$/;
export const AI_REQUEST_ID = /^[A-Za-z0-9_-]{1,128}$/;
const DIGEST = /^[a-f0-9]{64}$/;

export function aiId(prefix) { return `${prefix}_${randomBytes(16).toString('hex')}`; }
export function aiHash(value) { return createHash('sha256').update(value).digest('hex'); }
export function aiDigest(value) {
  const canonical = item => Array.isArray(item) ? item.map(canonical) : item && typeof item === 'object'
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, canonical(item[key])])) : item;
  return aiHash(JSON.stringify(canonical(value)));
}

function timestamp(value) { return Number.isSafeInteger(value) && value >= 0 && value <= 8640000000000000; }
function opaque(value, pattern) { return typeof value === 'string' && pattern.test(value); }
function plain(value) { return !!value && typeof value === 'object' && !Array.isArray(value); }

export function aiRedirect(value) {
  if (typeof value !== 'string' || value.length > 1024 || /[\s\\]/.test(value)) return false;
  try {
    const url = new URL(value);
    return !url.username && !url.password && !url.hash && !value.includes('#') &&
      !['code','error','state','iss'].some(name => url.searchParams.has(name)) &&
      (url.protocol === 'https:' || (url.protocol === 'http:' && ['127.0.0.1','[::1]'].includes(url.hostname) && !!url.port));
  } catch { return false; }
}

export function configuredAiClients(value = process.env.WENSHU_AI_CLIENTS) {
  if (value === undefined || value === '') return new Map();
  const bad = () => { throw Error('WENSHU_AI_CLIENTS 需要预登记的客户端和精确回调地址'); };
  let input;
  try { input = typeof value === 'string' ? JSON.parse(value) : value; } catch { bad(); }
  if (!Array.isArray(input) || input.length > 32) bad();
  const clients = new Map();
  for (const item of input) {
    if (!plain(item) || !opaque(item.id, AI_CLIENT_ID) || clients.has(item.id) ||
        typeof item.name !== 'string' || !item.name.trim() || item.name.length > 80 ||
        !Array.isArray(item.redirectUris) || !item.redirectUris.length || item.redirectUris.length > 8 ||
        !item.redirectUris.every(aiRedirect) || new Set(item.redirectUris).size !== item.redirectUris.length ||
        Object.keys(item).some(key => !['id','name','redirectUris'].includes(key))) bad();
    clients.set(item.id, { id:item.id, name:item.name.trim(), redirectUris:[...item.redirectUris] });
  }
  return clients;
}

function normalizeIp(input) {
  if (typeof input !== 'string' || input.includes('%')) return null;
  const ipv4 = input.toLowerCase().replace(/^::ffff:/, '');
  if (isIP(ipv4) === 4) return ipv4;
  if (isIP(input) === 6) return new URL(`http://[${input}]`).hostname.slice(1, -1);
  return null;
}

export function configuredAiProxies(value = process.env.WENSHU_AI_TRUSTED_PROXIES) {
  if (value === undefined || value === '') return () => false;
  const addresses = (typeof value === 'string' ? value.split(',') : []).map(item => normalizeIp(item.trim()));
  if (!addresses.length || addresses.length > 32 || addresses.some(ip => !ip)) throw Error('WENSHU_AI_TRUSTED_PROXIES 需要直接反向代理的精确 IP 地址');
  const trusted = new Set(addresses);
  return address => trusted.has(normalizeIp(address));
}

export function normalizeAiState(record, { revision, accessRevision }) {
  const grants = record.aiDelegations ?? [];
  const receipts = record.aiReceipts ?? [];
  const invalid = () => { throw Error('AI 授权或操作回执记录无效'); };
  if (!Array.isArray(grants) || grants.length > AI_GRANT_LIMIT || !Array.isArray(receipts) || receipts.length > AI_RECEIPT_LIMIT) invalid();
  const seenGrants = new Set();
  const aiDelegations = grants.map(grant => {
    if (!plain(grant)) invalid();
    const { id, clientId, redirectUri, resource, scope, accessRevision:epoch, authMode, actor, tokenHash, issuedAt, expiresAt, subjectId } = grant;
    if (!opaque(id, AI_GRANT_ID) || seenGrants.has(id) || !opaque(clientId, AI_CLIENT_ID) || !aiRedirect(redirectUri) ||
        !['protected','public-read','open','wps'].includes(authMode) || !Number.isSafeInteger(epoch) || epoch < 0 || epoch > accessRevision ||
        typeof actor !== 'string' || !actor.trim() || actor.length > 80 || !opaque(tokenHash, DIGEST) ||
        (subjectId !== undefined && (authMode !== 'wps' || !opaque(subjectId,/^wps:[a-f0-9]{64}$/u))) ||
        !timestamp(issuedAt) || !timestamp(expiresAt) || expiresAt <= issuedAt || !['project:read','project:read project:edit'].includes(scope)) invalid();
    let parsed;
    try { parsed = new URL(resource); } catch { invalid(); }
    if (parsed.protocol !== 'https:' || !['/mcp','/api/ai/v1'].includes(parsed.pathname) || parsed.origin + parsed.pathname !== resource) invalid();
    seenGrants.add(id);
    return { id, clientId, redirectUri, resource, scope, accessRevision:epoch, authMode, actor, tokenHash, issuedAt, expiresAt,
      ...(subjectId && {subjectId}) };
  });
  const seenReceipts = new Set(), seenPlans = new Set();
  const aiReceipts = receipts.map(receipt => {
    if (!plain(receipt)) invalid();
    const { grantId, requestId, planId, digest, revision:at, applied, result, expiresAt } = receipt;
    const key = `${grantId}:${requestId}`;
    const planKey = `${grantId}:${planId}`;
    if (!opaque(grantId, AI_GRANT_ID) || !opaque(requestId, AI_REQUEST_ID) || seenReceipts.has(key) ||
        (planId !== undefined && (!opaque(planId, AI_PLAN_ID) || seenPlans.has(planKey))) || !opaque(digest, DIGEST) ||
        !Number.isSafeInteger(at) || at < 0 || at > revision || typeof applied !== 'boolean' || !plain(result) ||
        Buffer.byteLength(JSON.stringify(result)) > AI_RESULT_BYTES || !timestamp(expiresAt)) invalid();
    seenReceipts.add(key);
    if (planId !== undefined) seenPlans.add(planKey);
    return { grantId, requestId, ...(planId === undefined ? {} : { planId }), digest, revision:at, applied, result, expiresAt };
  });
  return { ...(aiDelegations.length ? { aiDelegations } : {}), ...(aiReceipts.length ? { aiReceipts } : {}) };
}

export function aiMutationReceipt(record, input, delegated, RequestError) {
  const { grant, digest, planId } = delegated;
  const receipts = (record.aiReceipts ?? []).filter(receipt => receipt.expiresAt > Date.now());
  const receipt = receipts.find(item => item.grantId === grant.id && item.requestId === input.requestId);
  if (receipt) {
    if (receipt.digest !== digest) throw new RequestError(409, 'IDEMPOTENCY_CONFLICT', '同一个 requestId 已用于不同的 AI 请求');
    return { response:aiMutationResponse(record.project, input, receipt, true) };
  }
  delegated.planAvailable();
  if (input.dryRun) return {};
  if (planId && receipts.some(item => item.grantId === grant.id && item.planId === planId)) {
    throw new RequestError(409, 'AI_PLAN_APPLIED', '此计划已提交，请使用原 requestId 重试');
  }
  if (receipts.length >= AI_RECEIPT_LIMIT) throw new RequestError(429, 'AI_RECEIPT_LIMIT', '此项目的 AI 操作回执已满，请稍后重试');
  function finish(project, applied, result) {
    const entry = { grantId:grant.id, requestId:input.requestId, ...(planId ? { planId } : {}), digest,
      revision:project.revision, applied, result, expiresAt:Date.now() + 24 * 60 * 60_000 };
    return { aiReceipts:[...receipts, entry], response:aiMutationResponse(project, input, entry) };
  }
  return { finish };
}

export function aiMutationResponse(project, input, { revision, applied, result, before }, deduplicated = false) {
  return { projectId:project.id, revision, currentRevision:project.revision, requestId:input.requestId,
    applied, deduplicated, dryRun:Boolean(input.dryRun), ...(input.dryRun && {editingGuide:editingGuide(project,before)}), ...(result.link ? { link:result.link } : {}), result };
}
