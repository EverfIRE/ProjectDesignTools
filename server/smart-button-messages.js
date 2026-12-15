import { isDeepStrictEqual } from 'node:util';
import { buildWpsMessageCard, createWpsCollaborationMessages } from './wps-collaboration-messages.js';
import { smartNotificationRecipients } from './smart-notifications.js';
import { resolveSmartAutomationDocument } from '../public/core/smart-document-automation-events.js';
import { resolveProjectSmartRelationSource, setSmartRelationSources } from '../public/core/smart-document-relation-sources.js';
import { normalizeSmartWpsMessageAction, smartButtonEnabled, smartButtonFlowSteps, smartWpsMessageFieldIds, SMART_WPS_MESSAGE_TOKEN_RE } from '../public/core/smart-document-button.js';
import { formatSmartValue, projectSmartRecords } from '../public/core/smart-document-query.js';
import { smartAutomationContactId } from '../public/core/smart-document-contact-actor.js';

const projectIdPattern = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/u;
const idPattern = /^(?!(?:__proto__|prototype|constructor)$)[A-Za-z0-9_-]{1,64}$/u;
export const SMART_BUTTON_MESSAGE_SOURCE_PATTERN = /^(?:resource:[A-Za-z0-9_-]{1,64}|(?:page|home):[A-Za-z0-9_-]{1,64}:[A-Za-z0-9_-]{1,64})$/u;
export const SMART_BUTTON_MESSAGE_REQUEST_PATTERN = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;
export const SMART_BUTTON_MESSAGE_GROUP_LIMIT = 100;
const receiptLimit = 2000;
const receiptExpiryMs = 300000;
export const SMART_BUTTON_MESSAGE_RUN_LIMIT = 2048;
export const SMART_BUTTON_MESSAGE_RUN_TTL = 15 * 60 * 1000;
const cardCallbackKeyMaxLength = 103; // Up to 64 characters for the project ID and 39 for the callback suffix.
export const SMART_BUTTON_MESSAGE_RECIPIENT_LIMIT = 20;
const control = /[\u0000-\u001f\u007f-\u009f]/u;
const object = item => item && typeof item === 'object' && !Array.isArray(item);
const matches = (value, pattern) => typeof value === 'string' && pattern.test(value);
const cleanText = (value, length) => typeof value === 'string' && value.length <= length && !!value.trim() && !control.test(value);
const err = (status, code, message) => Object.assign(Error(message), { status, code });
const invalid = () => err(400, 'INVALID_INPUT', '消息按钮路径、请求标识或已保存配置无效');
const changed = () => err(409, 'WPS_MESSAGE_CHANGED', '按钮配置或记录已更新，请确认最新内容后再操作');
const forbidden = () => err(403, 'WPS_MESSAGE_FORBIDDEN', '接收对象需要由本企业、本项目明确授权');
const unavailable = () => err(503, 'WPS_MESSAGE_UNAVAILABLE', 'WPS 协作消息服务未连接，请检查企业应用配置');
const uncertain = () => err(502, 'WPS_MESSAGE_UNKNOWN', 'WPS 消息发送结果未知，请先查看接收端');
export const wpsMessageRunUnknown = () => err(409, 'WPS_MESSAGE_RUN_UNKNOWN', '此按钮流程曾尝试发送 WPS 消息，请先查看接收端和表格');

export function normalizeWpsMessageRuns(value) {
  if (!Array.isArray(value) || value.length > SMART_BUTTON_MESSAGE_RUN_LIMIT) throw Error('WPS 消息流程回执无效');
  const seen = new Set();
  return value.map(item => {
    if (!object(item) || !matches(item.digest, /^[a-f0-9]{64}$/u) || seen.has(item.digest)
      || !Number.isSafeInteger(item.expiresAt) || item.expiresAt <= 0) throw Error('WPS 消息流程回执无效');
    seen.add(item.digest);
    return { digest:item.digest, expiresAt:item.expiresAt };
  });
}

export function configuredWpsMessageProvider(env = process.env) {
  if (env.WENSHU_WPS_MESSAGES !== '1' || !env.WENSHU_WPS_MESSAGES_COMPANY_ID || env.WENSHU_WPS_MESSAGES_COMPANY_ID === '0') return undefined;
  try {
    return createWpsCollaborationMessages({
      appId: env.WENSHU_WPS_APP_ID, appSecret: env.WENSHU_WPS_APP_SECRET, companyId: env.WENSHU_WPS_MESSAGES_COMPANY_ID,
    });
  } catch {
    return undefined;
  }
}

export function configuredWpsMessageGroups(env = process.env) {
  if (env.WENSHU_WPS_MESSAGES !== '1' || !env.WENSHU_WPS_MESSAGE_GROUPS) return [];
  try { return JSON.parse(env.WENSHU_WPS_MESSAGE_GROUPS); }
  catch { return []; }
}

function normalizeGroups(input) {
  if (!Array.isArray(input) || input.length > SMART_BUTTON_MESSAGE_GROUP_LIMIT) return [];
  const aliases = new Set();
  const result = [];
  for (const group of input) {
    if (!object(group) || !matches(group.id, idPattern) || aliases.has(group.id) || !cleanText(group.label, 128)
      || !cleanText(group.chatId, 256) || group.chatId !== group.chatId.trim() || !Array.isArray(group.projectIds)
      || group.projectIds.length < 1 || group.projectIds.length > 100 || !group.projectIds.every(id => matches(id, projectIdPattern))) return [];
    aliases.add(group.id);
    result.push({ id: group.id, label: group.label, chatId: group.chatId, projectIds: new Set(group.projectIds) });
  }
  return result;
}

function normalizeInput(input) {
  const keys = ['sourceId', 'tableId', 'fieldId', 'recordId', 'expectedAction', 'requestId'];
  if (!object(input) || Object.keys(input).length !== keys.length || !keys.every(key => Object.hasOwn(input, key))
    || !matches(input.sourceId, SMART_BUTTON_MESSAGE_SOURCE_PATTERN) || !matches(input.requestId, SMART_BUTTON_MESSAGE_REQUEST_PATTERN)
    || !['tableId', 'fieldId', 'recordId'].every(key => matches(input[key], idPattern))) throw invalid();
  let expectedAction;
  try { expectedAction = normalizeSmartWpsMessageAction(input.expectedAction); }
  catch { throw invalid(); }
  return { ...input, expectedAction };
}

function getTargets(record, row, config, actor, groups, interactive) {
  if (config.type === 'chat') {
    const group = groups.find(item => item.id === config.groupId);
    if (!group) throw forbidden();
    return [{ type: 'chat', id: group.chatId }];
  }
  const ids = config.memberId ? [config.memberId] : (row.values[config.fieldId] ?? []).map(person => person.id);
  if (!ids.length) throw err(400, 'WPS_MESSAGE_NO_RECIPIENT', '此记录未配置 WPS 协作消息接收人');
  if (ids.length > SMART_BUTTON_MESSAGE_RECIPIENT_LIMIT) {
    throw err(400, 'WPS_MESSAGE_TOO_MANY_RECIPIENTS', `一次最多发送给 ${SMART_BUTTON_MESSAGE_RECIPIENT_LIMIT} 位成员`);
  }
  const membership = new Map(smartNotificationRecipients(record, { editorsOnly:interactive }).map(({ id, identity }) => [id, identity]));
  return ids.map(id => {
    const member = membership.get(id);
    if (member?.appId !== actor.appId || member?.companyId !== actor.companyId) {
      if (interactive) throw err(403, 'WPS_CARD_EDITOR_REQUIRED', '交互消息只能发送给同企业且有项目编辑权限的成员');
      throw forbidden();
    }
    return { type: 'user', id: member.userId };
  });
}

export function projectWpsMessageRecord(project, document, table, row, wpsSources) {
  const context = structuredClone(document);
  const copies = new WeakMap([[document, context]]);
  setSmartRelationSources(context, resourceId => {
    const source = resolveProjectSmartRelationSource(project, resourceId);
    if (!source) return null;
    if (!copies.has(source)) copies.set(source, structuredClone(source));
    return copies.get(source);
  }, id => wpsSources?.get(id));
  return projectSmartRecords(context, context.tables.find(item => item.id === table.id), Date.now()).find(item => item.id === row.id);
}

function buildCard(project, document, table, row, action, wpsSources) {
  const refs = smartWpsMessageFieldIds(action);
  if (!refs.length) return { title: action.title, body: action.content, links: action.links };
  const projected = projectWpsMessageRecord(project, document, table, row, wpsSources);
  const values = new Map();
  for (const id of refs) {
    const field = table.fields.find(candidate => candidate.id === id);
    if (!field || !projected || projected.issues?.some(issue => issue.fieldId === id)) {
      throw err(409, 'WPS_MESSAGE_FIELD_UNAVAILABLE', '消息引用的字段目前无法计算，请检查记录和字段来源');
    }
    values.set(id, formatSmartValue(field, projected.values[id]));
  }
  const insert = part => part.replace(SMART_WPS_MESSAGE_TOKEN_RE, (_, id) => values.get(id)).replace(/\r\n?/g, '\n');
  return { title: insert(action.title).replace(/[\t\n]+/gu, ' '), body: insert(action.content), links: action.links };
}

function remapProviderError(error, accepted) {
  if (accepted) {
    return err(502, 'WPS_MESSAGE_PARTIAL', `WPS 已接受 ${accepted} 条发送请求，其余结果未全部确认，请先查看接收端`);
  }
  if (error?.status) return error;
  switch (error?.code) {
    case 'WPS_MESSAGE_INVALID': return err(400, error.code, '实际消息标题、正文或链接无效，或内容超过 WPS 消息大小限制');
    case 'WPS_MESSAGE_FORBIDDEN': return forbidden();
    case 'WPS_MESSAGE_REJECTED': return err(502, error.code, 'WPS 拒绝了消息，请检查接收对象和应用权限');
    case 'WPS_MESSAGE_UNKNOWN': return uncertain();
    default: return unavailable();
  }
}

export function createSmartButtonMessages({ provider, groups: inputGroups, callbacks, signal, rate }) {
  const configuredGroups = normalizeGroups(inputGroups);
  const receipts = new Map();
  const available = actor => actor && actor.companyId !== '0' && typeof provider?.sendCard === 'function' && provider.canSend?.(actor) === true;
  const interactiveAvailable = actor => typeof callbacks?.reserve === 'function' && callbacks.canSend?.(actor) === true;

  function capabilities(projectId, actor) {
    const enabled = available(actor) === true;
    return { available: enabled, ...(enabled && interactiveAvailable(actor) ? { interactive:true } : {}),
      groups: enabled ? configuredGroups.filter(group => group.projectIds.has(projectId))
      .map(({ id, label }) => ({ id, label })) : [] };
  }

  function assertAvailable(actor) {
    if (!available(actor)) throw unavailable();
  }

  async function deliver(projectId, actor, input, getLiveRoom, step) {
    assertAvailable(actor);
    const room = getLiveRoom();
    if (room.storageError) throw err(503, 'STORAGE_ERROR', '项目存储尚未确认安全，暂时无法发送消息');
    const snapshot = room.record;
    if (step && snapshot.project.revision !== step.revision) throw changed();
    const document = resolveSmartAutomationDocument(snapshot.project, input.sourceId);
    const table = document?.tables.find(item => item.id === input.tableId);
    const row = table?.records.find(item => item.id === input.recordId);
    const button = table?.fields.find(item => item.id === input.fieldId && item.type === 'button');
    const settings = button?.buttonSettings;
    if (!row || !smartButtonEnabled(settings)) throw changed();
    const action = step ? smartButtonFlowSteps(settings.action)[step.number - 2] : settings.action;
    if (action?.type !== 'sendWpsMessage'
      || !step && (settings.conditions?.length || !isDeepStrictEqual(action, input.expectedAction))) throw changed();
    const interactive = Boolean(action.interactions?.length);
    if (interactive && !interactiveAvailable(actor)) {
      throw err(503, 'WPS_CARD_CALLBACK_UNAVAILABLE', '服务端尚未配置 WPS 交互卡片回调');
    }
    const groups = configuredGroups.filter(group => group.projectIds.has(projectId));
    const targets = getTargets(snapshot, row, action.recipient, actor, groups, interactive);
    const card = buildCard(snapshot.project, document, table, row, action, step?.wpsSources);
    const sendSignal = step ? AbortSignal.any([signal, step.signal]) : signal;
    const beforeSend = () => {
      sendSignal?.throwIfAborted();
      step?.assertAccess?.();
      const live = getLiveRoom();
      // A queued mutation can still be committing, before its new project appears in room.record.
      if (live !== room || live.record.project !== snapshot.project || live.queued || live.storageError) throw changed();
      assertAvailable(actor);
    };
    let accepted = 0;
    let messageId;
    try {
      buildWpsMessageCard({ ...card, ...(interactive ? {
        interactions:action.interactions.map(({ label, afterLabel }) => ({
          label:Buffer.byteLength(JSON.stringify(label)) >= Buffer.byteLength(JSON.stringify(afterLabel)) ? label : afterLabel,
          key:'w'.repeat(cardCallbackKeyMaxLength),
        })),
      } : {}) });
      for (const receiver of targets) {
        beforeSend();
        const interactions = interactive ? await callbacks.reserve({
          projectId, actor, receiver, input, action, flowAction:settings.action, stepNumber:step?.number,
          card, getLiveRoom, expectedProject:snapshot.project,
        }) : undefined;
        if (interactive && (!Array.isArray(interactions) || interactions.length !== action.interactions.length)) {
          throw err(503, 'WPS_CARD_CALLBACK_UNAVAILABLE', '无法准备 WPS 交互卡片，消息未发送');
        }
        const result = await provider.sendCard({ actor, receiver, ...card, ...(interactions ? { interactions } : {}), beforeSend, signal:sendSignal });
        if (!cleanText(result?.messageId, 256)) throw uncertain();
        messageId = result.messageId;
        accepted++;
      }
    } catch (error) {
      throw remapProviderError(error, accepted);
    }
    return accepted === 1 ? { sent: true, messageId } : { sent: true, count: accepted };
  }

  function rateSend(projectId, actorId) {
    rate(`wps-message:${actorId}`, 30);
    rate(`wps-message-project:${projectId}`, 90);
  }

  async function executeStep(projectId, actor, input, getLiveRoom, step) {
    assertAvailable(actor);
    rateSend(projectId, smartAutomationContactId(actor));
    return deliver(projectId, actor, input, getLiveRoom, step);
  }

  async function execute(projectId, actor, raw, getLiveRoom) {
    const input = normalizeInput(raw);
    const actorId = smartAutomationContactId(actor);
    const key = JSON.stringify([projectId, actorId, input.requestId]);
    const now = Date.now();
    for (const [id, receipt] of receipts) if (receipt.expires && receipt.expires <= now) receipts.delete(id);
    const prior = receipts.get(key);
    if (prior) {
      if (!isDeepStrictEqual(prior.input, input)) throw err(409, 'WPS_MESSAGE_REQUEST_CONFLICT', '此消息请求标识已被其他请求使用');
      return prior.result;
    }
    assertAvailable(actor);
    rateSend(projectId, actorId);
    if (receipts.size >= receiptLimit) throw err(429, 'RATE_LIMITED', '消息请求较多，请稍后再试');
    const entry = { input };
    entry.result = Promise.resolve().then(() => deliver(projectId, actor, input, getLiveRoom))
      .finally(() => { entry.expires = Date.now() + receiptExpiryMs; });
    receipts.set(key, entry);
    return entry.result;
  }

  return { capabilities, execute, executeStep, assertAvailable };
}
