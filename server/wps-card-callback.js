import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { applyOperations } from '../public/core/operations.js';
import { applySmartDocumentOperations, coerceSmartValue } from '../public/core/smart-document.js';
import { resolveSmartAutomationDocument, smartAutomationDocumentOperations } from '../public/core/smart-document-automation-events.js';
import { normalizeSmartButtonSettings, smartButtonEnabled, smartButtonFlowSteps, smartButtonOperations, SMART_BUTTON_MAX_STEPS } from '../public/core/smart-document-button.js';
import { smartAutomationContactId } from '../public/core/smart-document-contact-actor.js';
import { normalizeWpsIdentity } from '../public/core/wps-identity.js';
import { accessMode } from './project-access.js';
import { projectWpsMessageRecord, SMART_BUTTON_MESSAGE_SOURCE_PATTERN } from './smart-button-messages.js';
import { buildWpsMessageCard } from './wps-collaboration-messages.js';
import { kso1Signature } from './wps-oauth-client.js';
import { wpsRole } from './wps-policy.js';

export const WPS_CARD_CALLBACK_PATH = '/api/wps/card-callback';
export const WPS_CARD_CHALLENGE_MAX_LENGTH = 4096;
export const WPS_CARD_RECEIPT_BYTES = 512 * 1024;
const bodyLimit = 8192;
const challengeDeadlineMs = 900;
const deadlineMs = 2800;
const timestampWindowMs = 5 * 60 * 1000;
const receiptDurationMs = 7 * 24 * 60 * 60 * 1000;
const receiptCountLimit = 1024;
const appIdPattern = /^[A-Za-z0-9_-]{1,128}$/u;
const receiptIdPattern = /^[A-Za-z0-9_-]{16}$/u;
const actionKeyPattern = /^([A-Za-z_][A-Za-z0-9_-]{0,63})([A-Za-z0-9_-]{16})([0-2])([A-Za-z0-9_-]{22})$/u;
const dataIdPattern = /^(?!(?:__proto__|prototype|constructor)$)[A-Za-z0-9_-]{1,64}$/u;
const contactIdPattern = /^wps:[a-f0-9]{64}$/u;
const controls = /[\u0000-\u001f\u007f-\u009f]/u;
const utcDate = / (?:GMT|UTC|[+-]0000)$/u;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const bounded = (value, limit) => typeof value === 'string' && value.length <= limit && Boolean(value.trim()) && !controls.test(value);
const matches = (value, pattern) => typeof value === 'string' && pattern.test(value);
const error = (status, code, message) => Object.assign(Error(message), { status, code });
const forbidden = () => error(403, 'WPS_CARD_FORBIDDEN', '此交互卡片已失效，或当前 WPS 账号无权操作');
const changed = () => error(400, 'WPS_CARD_CHANGED', '智能表格的按钮配置、触发记录或目标字段已更新，请从表格重新发送卡片');
const timedOut = () => error(503, 'WPS_CARD_TIMEOUT', '处理 WPS 卡片已超时，请重试');
const equal = (actual, expected) => typeof actual === 'string' && Buffer.byteLength(actual) === Buffer.byteLength(expected)
  && timingSafeEqual(Buffer.from(actual), Buffer.from(expected));

export function configuredWpsCardCallback(env = process.env) {
  if (env.WENSHU_WPS_MESSAGES === '1') return { appId:env.WENSHU_WPS_APP_ID, key:env.WENSHU_WPS_CARD_CALLBACK_KEY };
}

export function wpsCardCallbackError(failure) {
  const status = failure.status || 500;
  const code = {
    WPS_CARD_SIGNATURE:40100011, WPS_CARD_FORBIDDEN:403000001, WPS_CARD_CHANGED:400000003,
    CONTENT_TYPE:415000001, INVALID_JSON:400000002, PAYLOAD_TOO_LARGE:413000001,
    STORAGE_ERROR:500000003, RATE_LIMITED:429000001, WPS_CARD_TIMEOUT:50300007,
  }[failure.code] ?? status * 1000000 + 1;
  return { status, body:{ code, msg:failure.status ? failure.message : 'WPS 卡片回调处理失败' } };
}

export function normalizeWpsCardReceipts(value) {
  if (!Array.isArray(value) || value.length > receiptCountLimit || Buffer.byteLength(JSON.stringify(value)) > WPS_CARD_RECEIPT_BYTES) {
    throw Error('WPS 互动卡片回执过大或无效');
  }
  const ids = new Set();
  return value.map(receipt => {
    if (!object(receipt)) throw Error('WPS 互动卡片回执无效');
    const { id, sender, receiver, expiresAt, sourceId, tableId, fieldId, recordId, stepNumber, actionDigest, title, body, buttons, used } = receipt;
    if (!matches(id, receiptIdPattern) || ids.has(id) || !matches(sender, contactIdPattern) || !matches(receiver, contactIdPattern)
      || !Number.isSafeInteger(expiresAt) || expiresAt <= 0 || !matches(sourceId, SMART_BUTTON_MESSAGE_SOURCE_PATTERN)
      || ![tableId, fieldId, recordId].every(item => matches(item, dataIdPattern)) || !matches(actionDigest, /^[a-f0-9]{64}$/u)
      || stepNumber !== undefined && (!Number.isInteger(stepNumber) || stepNumber < 2 || stepNumber > SMART_BUTTON_MAX_STEPS + 1)
      || !Array.isArray(buttons) || buttons.length === 0 || buttons.length > 3
      || !buttons.every(button => object(button) && bounded(button.label, 80) && bounded(button.afterLabel, 80))
      || !Number.isSafeInteger(used) || used < 0 || used >= 2 ** buttons.length) throw Error('WPS 互动卡片回执无效');
    buildWpsMessageCard({ title, body, interactions:buttons.map(({ label, afterLabel }) => ({ label:largerLabel(label, afterLabel), key:'a'.repeat(103) })) });
    ids.add(id);
    return { id, sender, receiver, expiresAt, sourceId, tableId, fieldId, recordId,
      ...(stepNumber === undefined ? {} : { stepNumber }), actionDigest, title, body,
      buttons:buttons.map(({ label, afterLabel }) => ({ label, afterLabel })), used };
  });
}

function largerLabel(label, afterLabel) {
  return Buffer.byteLength(JSON.stringify(label)) >= Buffer.byteLength(JSON.stringify(afterLabel)) ? label : afterLabel;
}

function actionHash(action) {
  const canonical = value => Array.isArray(value) ? value.map(canonical) : object(value)
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
  return createHash('sha256').update(JSON.stringify(canonical(action))).digest('hex');
}

function enqueue(room, callback) {
  if (room.queued >= 64) throw error(429, 'RATE_LIMITED', '项目有较多待保存操作，请稍后重试');
  room.queued++;
  const result = room.queue.then(callback).finally(() => { room.queued--; });
  room.queue = result.catch(() => {});
  return result;
}

function editor(record, identity) {
  return accessMode(record) === 'wps' && wpsRole(record.wpsAccess, identity) === 'editor';
}

function editorContact(record, id) {
  const { appId, owner, members } = record.wpsAccess;
  return [owner, ...members.filter(member => ['editor','manager'].includes(member.role))].some(member =>
    smartAutomationContactId({ appId, companyId:member.companyId, userId:member.userId }) === id);
}

async function readSignedRequest(request, { appId, key }, assertTime) {
  const contentType = request.headers['content-type'];
  const ksoDate = request.headers['x-kso-date'];
  const authorization = request.headers['x-kso-authorization'];
  const invalid = () => error(401, 'WPS_CARD_SIGNATURE', 'WPS 卡片回调签名无效');
  const at = Date.parse(ksoDate);
  if (typeof authorization !== 'string' || !authorization.startsWith(`KSO-1 ${appId}:`)
    || !Number.isFinite(at) || new Date(at).toUTCString() !== ksoDate.replace(utcDate, ' GMT')
    || Math.abs(Date.now() - at) > timestampWindowMs) throw invalid();
  if (typeof contentType !== 'string' || contentType.length > 128 || !/^application\/json(?:\s*;|$)/iu.test(contentType)
    || request.headers['content-encoding']) throw error(415, 'CONTENT_TYPE', 'WPS 卡片回调须使用 JSON');
  const tooLarge = () => error(413, 'PAYLOAD_TOO_LARGE', 'WPS 卡片回调载荷过大');
  if (Number(request.headers['content-length']) > bodyLimit) throw tooLarge();
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn:false })) {
    assertTime();
    size += chunk.length;
    if (size > bodyLimit) throw tooLarge();
    chunks.push(chunk);
  }
  let body;
  try { body = new TextDecoder('utf-8', { fatal:true, ignoreBOM:true }).decode(Buffer.concat(chunks, size)); }
  catch { throw invalid(); }
  let expected;
  try { expected = kso1Signature({ appId, appSecret:key, method:'POST', requestUri:request.url, contentType, ksoDate, body }); }
  catch { throw invalid(); }
  if (!equal(authorization, expected)) throw invalid();
  try {
    const value = JSON.parse(body);
    if (object(value)) return value;
  } catch { /* Report a uniform JSON error for signed malformed bodies. */ }
  throw error(400, 'INVALID_JSON', 'WPS 卡片回调载荷无效');
}

function applyCardAction(project, receipt, index, identity) {
  const document = resolveSmartAutomationDocument(project, receipt.sourceId);
  const table = document?.tables.find(candidate => candidate.id === receipt.tableId);
  const button = table?.fields.find(field => field.id === receipt.fieldId && field.type === 'button');
  const settings = button?.buttonSettings;
  const source = table?.records.find(record => record.id === receipt.recordId);
  if (!source || !smartButtonEnabled(settings) || actionHash(settings.action) !== receipt.actionDigest) throw changed();
  const message = receipt.stepNumber === undefined ? settings.action : smartButtonFlowSteps(settings.action)[receipt.stepNumber - 2];
  if (message?.type !== 'sendWpsMessage' || !message.interactions?.[index]
    || receipt.stepNumber === undefined && settings.conditions?.length) throw changed();
  const { action } = message.interactions[index];
  const target = identity.name ? { id:smartAutomationContactId(identity), name:identity.name } : { id:smartAutomationContactId(identity) };
  const syntheticButton = { ...button, buttonSettings:normalizeSmartButtonSettings({ ...settings, action, conditions:undefined }) };
  const sourceTable = { ...table, fields:table.fields.map(field => field === button ? syntheticButton : field) };
  let projected;
  const readConditionValue = field => {
    projected ??= projectWpsMessageRecord(project, document, table, source);
    if (!projected || projected.issues?.some(issue => issue.fieldId === field.id)) throw changed();
    return projected.values[field.id];
  };
  try {
    const ops = smartButtonOperations(sourceTable, receipt.recordId, receipt.fieldId, coerceSmartValue, {
      tables:document.tables, actorContact:target, readConditionValue,
    });
    const nextDocument = applySmartDocumentOperations(document, ops, { actor:identity.name, actorContact:target });
    return applyOperations(project, smartAutomationDocumentOperations(project, receipt.sourceId, document, nextDocument), {actor:identity.name,compact:true});
  } catch { throw changed(); }
}

export function createWpsCardCallbacks({ config, getRoom, save, commit }) {
  if (!matches(config?.appId, appIdPattern) || !bounded(config?.key, 2048)) return undefined;
  const { appId, key } = config;
  const canSend = actor => actor?.appId === appId && actor.companyId !== '0';
  function actionKey(projectId, id, index) {
    const input = `${projectId}${id}${index}`;
    const mac = createHmac('sha256', key).update(`wenshu:wps-card:v1\0${input}`).digest().subarray(0, 16).toString('base64url');
    return input + mac;
  }
  const activeButtons = (projectId, { id, buttons, used }) => buttons.map(({ label, afterLabel }, index) => used & (1 << index)
    ? { label:afterLabel, disabled:true } : { label, key:actionKey(projectId, id, index) });

  async function reserve({ projectId, actor, receiver, input, action, flowAction, stepNumber, card, getLiveRoom, expectedProject }) {
    if (!canSend(actor) || receiver.type !== 'user') throw forbidden();
    const room = getLiveRoom();
    return enqueue(room, async () => {
      if (getLiveRoom() !== room || room.record.project !== expectedProject) throw changed();
      const previous = room.record;
      const recipient = { appId, companyId:actor.companyId, userId:receiver.id };
      if (!editor(previous, actor) || !editor(previous, recipient)) throw forbidden();
      const now = Date.now();
      const active = (previous.wpsCardReceipts ?? []).filter(receipt => receipt.expiresAt > now);
      const receipt = {
        id:randomBytes(12).toString('base64url'), sender:smartAutomationContactId(actor), receiver:smartAutomationContactId(recipient),
        expiresAt:now + receiptDurationMs, sourceId:input.sourceId, tableId:input.tableId, fieldId:input.fieldId,
        recordId:input.recordId, ...(stepNumber === undefined ? {} : { stepNumber }),
        actionDigest:actionHash(flowAction), title:card.title, body:card.body, used:0,
        buttons:action.interactions.map(({ label, afterLabel }) => ({ label, afterLabel })),
      };
      const receipts = [...active, receipt];
      if (receipts.length > receiptCountLimit || Buffer.byteLength(JSON.stringify(receipts)) > WPS_CARD_RECEIPT_BYTES) {
        throw error(429, 'WPS_CARD_CAPACITY', '项目的 WPS 互动卡片较多，请等待已发送的卡片到期后再试');
      }
      const interactions = activeButtons(projectId, receipt);
      buildWpsMessageCard({ ...card, interactions });
      await save(room, { ...previous, wpsCardReceipts:receipts });
      return interactions;
    });
  }

  async function handle(request) {
    const started = performance.now();
    const deadline = started + deadlineMs;
    const assertTime = () => { if (performance.now() >= deadline) throw timedOut(); };
    const work = async () => {
      const payload = await readSignedRequest(request, config, assertTime);
      assertTime();
      if (Object.keys(payload).length === 1 && typeof payload.challenge === 'string' && payload.challenge.length <= WPS_CARD_CHALLENGE_MAX_LENGTH) {
        if (performance.now() - started >= challengeDeadlineMs) throw timedOut();
        return { challenge:payload.challenge };
      }
      const data = payload.data;
      if (payload.callback_name !== 'xz_card' || payload.app_id !== appId || !object(data) || !object(data.content)) throw forbidden();
      let identity;
      try { identity = normalizeWpsIdentity({ appId, companyId:data.company_id, userId:data.user_id, name:'' }); }
      catch { throw forbidden(); }
      const received = data.content.action;
      const parts = typeof received === 'string' && actionKeyPattern.exec(received);
      if (!parts || !canSend(identity)) throw forbidden();
      const [, projectId, id, position] = parts;
      const index = Number(position);
      if (!equal(received, actionKey(projectId, id, index))) throw forbidden();
      const room = getRoom(projectId);
      if (!room) throw forbidden();
      return enqueue(room, async () => {
        assertTime();
        if (getRoom(projectId) !== room) throw forbidden();
        if (room.storageError) throw error(503, 'STORAGE_ERROR', 'WPS 互动卡片操作未确认保存');
        const previous = room.record;
        const existing = previous.wpsCardReceipts?.find(receipt => receipt.id === id);
        if (!existing || existing.expiresAt <= Date.now() || index >= existing.buttons.length || !editor(previous, identity)
          || existing.receiver !== smartAutomationContactId(identity) || !editorContact(previous, existing.sender)) throw forbidden();
        const receipt = { ...existing, used:existing.used | (1 << index) };
        const card = buildWpsMessageCard({ title:receipt.title, body:receipt.body, interactions:activeButtons(projectId, receipt) });
        if (existing.used !== receipt.used) {
          const name = previous.wpsParticipantNames?.[existing.receiver];
          const project = applyCardAction(previous.project, receipt, index, { ...identity, ...(name ? { name } : {}) });
          const receipts = previous.wpsCardReceipts.map(item => item === existing ? receipt : item);
          assertTime();
          await commit(room, project, receipts, id, index, assertTime);
        }
        return { code:0, msg:'操作成功', data:{ type:'card', content:{ card } } };
      });
    };
    let timer;
    try {
      return await Promise.race([work(), new Promise((_, reject) => { timer = setTimeout(() => reject(timedOut()), deadlineMs).unref(); })]);
    } finally { clearTimeout(timer); }
  }
  return { canSend, reserve, handle };
}
