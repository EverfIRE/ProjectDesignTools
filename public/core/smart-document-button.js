import { smartDateParts, smartDateTimeInShanghai } from './smart-document-temporal.js';
import { isSmartHyperlink, smartHyperlinkAddress, smartHyperlinkHref, smartHyperlinkLabel, SMART_HYPERLINK_TEXT_MAX } from './smart-document-hyperlink.js';
import { isSmartRichText, plainSmartRichText } from './smart-document-rich-text.js';
import { smartIdCardExtractValueType } from './smart-document-id-card-extract.js';
import { smartInvoiceOutputType } from './smart-document-invoice.js';
import { smartOcrOutputType } from './smart-document-ocr.js';
import { smartExtractionOutputType } from './smart-document-extraction.js';
import { formatSmartLookupValues } from './smart-document-lookup.js';

export const SMART_BUTTON_COLORS = Object.freeze({
  yellow: '黄色', red: '橙红色', green: '绿色', teal: '蓝绿色',
  blue: '青蓝色', purple: '紫色', magenta: '玫红色', slate: '灰蓝色',
});
export const SMART_BUTTON_ICONS = Object.freeze({
  thumbsUp: '点赞', send: '发送', circlePlus: '添加', star: '星标', stamp: '盖章', camera: '相机', messageSquare: '消息', chat: '对话', bell: '提醒',
  bulb: '灵感', heartPulse: '心跳', gift: '礼物', users: '联系人', circleCheck: '完成', sparkles: '魔法', fit: '选区', calendarCheck: '日程', printer: '打印',
});
export const SMART_BUTTON_LABEL_MAX = 100;
export const SMART_BUTTON_MESSAGE_MAX = 256;
export const SMART_BUTTON_PROMPT_MAX = 100;
export const SMART_BUTTON_MAX_STEPS = 50;
export const SMART_BUTTON_DELAY_MAX_SECONDS = 60;
export const SMART_BUTTON_ADD_MAX = 5000;
export const SMART_BUTTON_LINK_LIMIT = 4096;
export const SMART_BUTTON_TEXT_PART_LIMIT = 65;
const buttonTextLimit = 32767;
const directLinkToken = /\{\{([A-Za-z0-9_-]{1,64})\}\}/gu;
const directLinkOnlyToken = /^\{\{([A-Za-z0-9_-]{1,64})\}\}$/u;
const directLinkAuthority = /^https?:\/\/([^/?#]+)(?=[/?#]|$)/iu;
export const SMART_WPS_MESSAGE_LIMITS = Object.freeze({ title: 200, content: 4000, links: 3, interactions: 3, label: 80, url: 2048 });
export const SMART_WPS_MESSAGE_TOKEN_RE = /\{\{([A-Za-z0-9_-]{1,64})\}\}/gu;
const messageMemberId = /^wps:[a-f0-9]{64}$/u;
const messageUrlPattern = /^https?:\/\/\S+$/iu;

const writableTypes = new Set(['text', 'longText', 'number', 'currency', 'percent', 'progress', 'date', 'time', 'checkbox', 'select', 'multiSelect', 'email']);
const comparisonTypes = new Map(Object.entries({
  text: ['text', 'longText', 'richText', 'url', 'barcode', 'phone', 'idCard', 'email', 'numbering', 'tenure', 'duplicateMark'],
  number: ['number', 'currency', 'percent', 'progress', 'rating', 'accumulation', 'dateInterval'],
  choice: ['select', 'multiSelect'],
  date: ['date'], time: ['time'], timestamp: ['createdAt', 'updatedAt'],
  person: ['createdBy', 'updatedBy'],
  checkbox: ['checkbox'],
}).flatMap(([kind, types]) => types.map(type => [type, kind])));
const projectedTypes = new Set(['formula', 'lookup', 'statistic']);
const comparisonType = field => field?.type === 'invoiceResult' ? smartInvoiceOutputType(field)
  : field?.type === 'ocrResult' ? smartOcrOutputType(field)
  : field?.type === 'documentExtractionResult' ? smartExtractionOutputType(field) : smartIdCardExtractValueType(field);
const textOperators = new Set(['contains', 'notContains', 'startsWith', 'endsWith']);
const orderOperators = new Set(['gt', 'gte', 'lt', 'lte']);
const membershipOperators = new Set(['in', 'notIn']);
const dynamicOperators = ['eq', 'ne', ...textOperators, ...orderOperators, ...membershipOperators];
const maxUpdates = 100;
const firstActionNumber = 2;
const idPattern = /^(?!(?:__proto__|prototype|constructor)$)[A-Za-z0-9_-]{1,64}$/;
const allowedObject = (value, keys) => value && typeof value === 'object'
  && [Object.prototype, null].includes(Object.getPrototypeOf(value))
  && Reflect.ownKeys(value).every(key => keys.includes(key) && Object.hasOwn(Object.getOwnPropertyDescriptor(value, key), 'value'));
const validText = (input, max) => typeof input === 'string' && input.length <= max && !/[\u0000-\u001f\u007f]/u.test(input);
const validWpsMessageText = (input, max) => validText(input, max) && !!input.trim() && !/[\u0080-\u009f]/u.test(input);
const globalPromptTextPattern = /^(?=[\s\S]*\S)[^\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]+$/u;

export function assertSmartButtonPromptText(text) {
  if (typeof text !== 'string' || text.length > SMART_BUTTON_PROMPT_MAX || !globalPromptTextPattern.test(text)) {
    throw Error(`提示信息须为非空文本，最多 ${SMART_BUTTON_PROMPT_MAX} 个字符`);
  }
}

export const isSmartButtonNavigation = action => ['openForm', 'openLink'].includes(action?.type);
export const smartButtonLinkFieldIds = url => [...new Set([...url.matchAll(directLinkToken)].map(match => match[1]))];
export const canUseSmartButtonLinkField = field => !!field && !['automation', 'button', 'attachment', 'signature'].includes(field.type);

function checkedButtonUrl(text) {
  if (!validWpsMessageText(text, SMART_BUTTON_LINK_LIMIT) || !messageUrlPattern.test(text) || !directLinkAuthority.test(text) || text.includes('\\')) throw Error('请填写完整的 HTTP 或 HTTPS 链接');
  const url = new URL(smartHyperlinkHref(text) || 'about:blank');
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw Error('请填写不含登录凭据的 HTTP 或 HTTPS 链接');
  return url.href;
}

function normalizeSmartButtonLink(url) {
  if (!validWpsMessageText(url, SMART_BUTTON_LINK_LIMIT)) throw Error('按钮链接无效');
  url = url.trim();
  const ids = smartButtonLinkFieldIds(url);
  if (ids.some(id => !validId(id)) || /\{\{|\}\}/u.test(url.replace(directLinkToken, ''))) throw Error('按钮链接的字段引用格式无效');
  if (directLinkOnlyToken.test(url)) return url;
  const authority = directLinkAuthority.exec(url)?.[1];
  if (authority?.includes('{{')) throw Error('链接的域名须固定，或使用单个包含完整链接的字段');
  checkedButtonUrl(url.replace(directLinkToken, 'field'));
  return url;
}

export function resolveSmartButtonLink(action, readField) {
  const template = normalizeSmartButtonLink(action.url), only = directLinkOnlyToken.exec(template);
  const read = id => {
    const value = readField?.(id);
    if (typeof value !== 'string' || !value.trim()) throw Error('按钮链接引用的字段为空或不可用');
    return value;
  };
  if (only) return checkedButtonUrl(read(only[1]));
  const pathEnd = template.search(/[?#]/u);
  const url = template.replace(directLinkToken, (_, id, offset) => {
    const value = read(id);
    if ((pathEnd < 0 || offset < pathEnd) && (value === '.' || value === '..')) throw Error('按钮链接的路径字段不能是 . 或 ..');
    return encodeURIComponent(value);
  });
  return checkedButtonUrl(url);
}

export const canUseSmartWpsMessageField = field => !!field && !['automation', 'button'].includes(field.type);
export function smartWpsMessageFieldIds({ title, content }) {
  return [...new Set([title, content].flatMap(text => [...text.matchAll(SMART_WPS_MESSAGE_TOKEN_RE)].map(match => match[1])))];
}

export function normalizeSmartWpsMessageAction(action) {
  if (!allowedObject(action, ['type', 'recipient', 'title', 'content', 'links', 'interactions']) || action.type !== 'sendWpsMessage') {
    throw Error('WPS 协作消息配置无效');
  }
  const { recipient, title, content, links, interactions } = action;
  let receiver;
  if (allowedObject(recipient, ['type', 'fieldId']) && recipient.type === 'user' && validId(recipient.fieldId)) {
    receiver = { type: 'user', fieldId: recipient.fieldId };
  } else if (allowedObject(recipient, ['type', 'memberId']) && recipient.type === 'user' && typeof recipient.memberId === 'string' && messageMemberId.test(recipient.memberId)) {
    receiver = { type: 'user', memberId: recipient.memberId };
  } else if (allowedObject(recipient, ['type', 'groupId']) && recipient.type === 'chat' && validId(recipient.groupId)) {
    receiver = { type: 'chat', groupId: recipient.groupId };
  } else throw Error('请选择有效的 WPS 协作消息接收者');
  if (!validWpsMessageText(title, SMART_WPS_MESSAGE_LIMITS.title)
      || typeof content !== 'string' || !content.trim() || content.length > SMART_WPS_MESSAGE_LIMITS.content
      || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(content)) throw Error('请输入有效的 WPS 协作消息标题和正文');
  if ([title, content].some(text => /\{\{|\}\}/u.test(text.replace(SMART_WPS_MESSAGE_TOKEN_RE, '')))
      || smartWpsMessageFieldIds({ title, content }).some(id => !validId(id))) throw Error('WPS 协作消息字段引用格式无效');
  let navigation;
  if (links !== undefined) {
    if (!Array.isArray(links) || links.length > SMART_WPS_MESSAGE_LIMITS.links) throw Error('WPS 协作消息最多支持 3 个链接按钮');
    navigation = Array.from(links, link => {
      if (!allowedObject(link, ['label', 'url']) || !validWpsMessageText(link.label, SMART_WPS_MESSAGE_LIMITS.label)
          || !validWpsMessageText(link.url, SMART_WPS_MESSAGE_LIMITS.url) || !messageUrlPattern.test(link.url)
          || /\{\{|\}\}/u.test(link.url)) throw Error('WPS 协作消息链接按钮配置无效，请填写完整的 HTTP 或 HTTPS 链接');
      const address = smartHyperlinkHref(link.url);
      if (!address || new URL(address).username || new URL(address).password) throw Error('请输入不带登录凭据的 HTTP 或 HTTPS 链接');
      return { label: link.label, url: link.url };
    });
  }
  let buttons;
  if (interactions !== undefined) {
    if (!Array.isArray(interactions) || !interactions.length || interactions.length > SMART_WPS_MESSAGE_LIMITS.interactions) throw Error('请配置 1 至 3 个互动按钮');
    if (receiver.type !== 'user') throw Error('互动按钮仅支持发送给个人');
    if (navigation?.length) throw Error('同一张卡片不能同时配置链接按钮和互动按钮');
    buttons = Array.from(interactions, entry => {
      if (!allowedObject(entry, ['label', 'afterLabel', 'action']) || !validWpsMessageText(entry.label, SMART_WPS_MESSAGE_LIMITS.label)
          || !validWpsMessageText(entry.afterLabel, SMART_WPS_MESSAGE_LIMITS.label)) throw Error('请输入有效的互动按钮名称和点击后文案');
      return { label: entry.label, afterLabel: entry.afterLabel, action: normalizeSmartWpsInteractionAction(entry.action) };
    });
  }
  return { type: 'sendWpsMessage', recipient: receiver, title, content,
    ...(navigation?.length ? { links: navigation } : {}), ...(buttons ? { interactions: buttons } : {}) };
}

function normalizeSmartWpsInteractionAction(action) {
  if (!allowedObject(action, ['type', 'tableId', 'updates'])) throw Error('互动按钮执行操作无效');
  const adding = action.type === 'addRecord';
  if (adding ? !validId(action.tableId) : action.type !== 'updateRecord' || Object.hasOwn(action, 'tableId')) {
    throw Error('互动按钮仅支持向指定表新增一条记录或修改触发记录');
  }
  const input = action.updates ?? (adding ? [] : null);
  if (!Array.isArray(input) || !input.every(item => allowedObject(item, ['fieldId', 'value', 'sourceFieldId']))) {
    throw Error('互动按钮的字段值须填写或引用触发记录中的字段');
  }
  const updates = normalizeUpdates(input, adding ? 0 : 1, firstActionNumber);
  return adding ? { type: 'addRecord', tableId: action.tableId, updates } : { type: 'updateRecord', updates };
}

const smartWpsMessageBaseSchema = {
  type: 'object', additionalProperties: false, required: ['type', 'recipient', 'title', 'content'], properties: {
    type: { const: 'sendWpsMessage' },
    recipient: { oneOf: [
      { type: 'object', additionalProperties: false, required: ['type', 'fieldId'], properties: { type: { const: 'user' }, fieldId: { type: 'string', pattern: idPattern.source } } },
      { type: 'object', additionalProperties: false, required: ['type', 'memberId'], properties: { type: { const: 'user' }, memberId: { type: 'string', pattern: messageMemberId.source } } },
      { type: 'object', additionalProperties: false, required: ['type', 'groupId'], properties: { type: { const: 'chat' }, groupId: { type: 'string', pattern: idPattern.source } } },
    ] },
    title: { type: 'string', minLength: 1, maxLength: SMART_WPS_MESSAGE_LIMITS.title },
    content: { type: 'string', minLength: 1, maxLength: SMART_WPS_MESSAGE_LIMITS.content },
    links: { type: 'array', maxItems: SMART_WPS_MESSAGE_LIMITS.links, items: {
      type: 'object', additionalProperties: false, required: ['label', 'url'], properties: {
        label: { type: 'string', minLength: 1, maxLength: SMART_WPS_MESSAGE_LIMITS.label },
        url: { type: 'string', minLength: 1, maxLength: SMART_WPS_MESSAGE_LIMITS.url, pattern: '^[Hh][Tt][Tt][Pp][Ss]?://\\S+$' },
      },
    } },
  },
};

export function defaultSmartButtonSettings() {
  return { label: '执行', color: 'blue', successMessage: '', action: null };
}

export function canTargetSmartButtonField(field) {
  return writableTypes.has(field?.type);
}

export function canCopySmartButtonField(source, target) {
  if (!canTargetSmartButtonField(source) || !canTargetSmartButtonField(target)) return false;
  return source.type === target.type || ['text', 'longText'].includes(source.type) && ['text', 'longText'].includes(target.type);
}

export function canCompareSmartButtonFields(left, right, operator) {
  const leftType = comparisonType(left), rightType = comparisonType(right);
  const kind = comparisonTypes.get(leftType), rightKind = comparisonTypes.get(rightType);
  const projected = projectedTypes.has(right?.type);
  if (!kind || rightKind !== kind && !projected || !dynamicOperators.includes(operator)) return false;
  if (textOperators.has(operator)) return kind === 'text' || kind === 'choice' && rightType !== 'multiSelect';
  if (orderOperators.has(operator)) return ['number', 'date', 'time', 'timestamp'].includes(kind);
  return kind !== 'choice' || membershipOperators.has(operator) || leftType === 'multiSelect' || rightType !== 'multiSelect';
}

export function canUseSmartButtonCurrentTimeField(field) {
  return field?.type === 'date' || field?.type === 'time';
}

export function canUseSmartButtonTriggerActorField(field) {
  return field?.type === 'contact';
}

export function canUseSmartButtonHyperlinkSource(field) {
  return ['text', 'longText', 'url', 'lookup'].includes(field?.type);
}

export const canComposeSmartButtonText = field => ['text', 'longText'].includes(field?.type);
export const canUseSmartButtonTextSource = field => canComposeSmartButtonText(field) || field?.type === 'lookup';

export function smartButtonEnabled(settings) {
  return Boolean(settings?.action && settings.enabled !== false);
}

export function smartButtonActions(action) {
  if (!action) return [];
  return action.type === 'sequence' ? action.steps : [action];
}

export function smartButtonFlowSteps(action) {
  return smartButtonActions(action).flatMap(step => step.type === 'branch'
    ? [step, ...step.branches.flatMap(path => path.steps)] : [step]);
}

export const smartButtonHasDelay = action => smartButtonFlowSteps(action).some(step => step.type === 'delay');
export const smartButtonHasWpsMessage = action => smartButtonFlowSteps(action).some(step => step.type === 'sendWpsMessage');

export function smartButtonRequiresPhases(settings) {
  const action = settings?.action;
  return smartButtonHasDelay(action) || (action?.type !== 'sendWpsMessage' || settings.conditions?.length)
    && smartButtonHasWpsMessage(action);
}

export function assertSmartButtonDelay(seconds) {
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > SMART_BUTTON_DELAY_MAX_SECONDS) {
    throw Error(`延迟时长须为 1 至 ${SMART_BUTTON_DELAY_MAX_SECONDS} 秒的整数`);
  }
}

export function smartButtonFieldUpdates(action) {
  if (action?.styles) return [];
  if (action?.type === 'updateRecord') return action.updates ?? [action];
  return action?.type === 'addRecord' ? action.updates ?? [] : [];
}

const cellStyleKeys = ['textColor', 'fillColor'];
const cellColorPattern = /^#[0-9a-f]{6}$/iu;
const cellColorSchema = { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' };
export const SMART_CELL_STYLE_SCHEMA = {
  type: 'object', additionalProperties: false, minProperties: 1,
  properties: { textColor: cellColorSchema, fillColor: cellColorSchema },
};

export function normalizeSmartCellStyle(style, allowClear = false) {
  if (!allowedObject(style, cellStyleKeys) || !Object.keys(style).length) throw Error('至少须设置一种单元格颜色');
  return Object.fromEntries(Object.entries(style).map(([key, value]) => {
    if (value === null && allowClear) return [key, null];
    if (typeof value !== 'string' || !cellColorPattern.test(value)) throw Error('单元格颜色须为六位十六进制颜色');
    return [key, value.toLowerCase()];
  }));
}

export const canStyleSmartButtonField = field => !!field && field.type !== 'button' && field.type !== 'automation';

export function normalizeSmartButtonStyles(styles) {
  if (!Array.isArray(styles) || !styles.length || styles.length > maxUpdates) throw Error('请选择一个或多个要修改样式的字段');
  const seen = new Set();
  return Array.from(styles, item => {
    if (!allowedObject(item, ['fieldId', ...cellStyleKeys]) || !validId(item.fieldId) || seen.has(item.fieldId)) {
      throw Error('样式字段无效或重复');
    }
    const { fieldId, ...style } = item;
    seen.add(fieldId);
    return { fieldId, ...normalizeSmartCellStyle(style, true) };
  });
}

export function smartButtonAssignmentParts(assignment) {
  if (assignment.contactSources) return assignment.contactSources;
  if (assignment.textParts) return assignment.textParts;
  return assignment.hyperlink ? Object.values(assignment.hyperlink) : [assignment];
}

export function smartButtonTargetTableId(action, sourceTableId) {
  return action?.tableId ?? sourceTableId;
}

export function smartButtonActionOutputKind(action, previousKind, outputKindByStep) {
  if (action?.type === 'findRecords') return 'records';
  if (action?.type === 'addRecord') {
    return action.count > 1 || action.updates?.flatMap(smartButtonAssignmentParts)
      .some(part => part.sourceStep !== undefined && outputKindByStep?.(part.sourceStep) === 'records')
      ? 'records' : 'record';
  }
  if (action?.type === 'updateRecord' && (!action.scope || action.scope.type === 'step' && previousKind === 'record')) return 'record';
  return undefined;
}

const validId = id => typeof id === 'string' && idPattern.test(id);
const validEarlierStep = (sourceStep, stepNumber) => Number.isInteger(sourceStep) && sourceStep >= firstActionNumber
  && sourceStep < stepNumber && sourceStep <= SMART_BUTTON_MAX_STEPS;

function normalizeLiteral(value) {
  if (value === null || typeof value === 'boolean' || Number.isFinite(value) || typeof value === 'string' && value.length <= 32767) return value;
  if (Array.isArray(value) && value.length <= 1000 && [...value].every(item => typeof item === 'string' && item.length <= 256)) return value.slice();
  throw Error('按钮设置值无效');
}

function normalizeHyperlinkAssignment(hyperlink, stepNumber) {
  if (!allowedObject(hyperlink, ['label', 'address'])) throw Error('按钮超链接设置无效');
  function normalizePart(part, key) {
    if (allowedObject(part, ['value']) && validText(part.value, SMART_HYPERLINK_TEXT_MAX)) {
      if (key === 'address' && !smartHyperlinkHref(part.value)) throw Error('按钮超链接须为有效的 http 或 https 链接');
      return { value: part.value.trim() ? part.value : '' };
    }
    if (!allowedObject(part, ['sourceFieldId', 'sourceStep', 'sourcePart']) || !validId(part.sourceFieldId)) {
      throw Error('按钮的显示文本或超链接配置无效');
    }
    const out = { sourceFieldId: part.sourceFieldId };
    if (Object.hasOwn(part, 'sourceStep')) {
      if (!validEarlierStep(part.sourceStep, stepNumber)) throw Error('按钮超链接的来源步骤须为更早的操作步骤');
      out.sourceStep = part.sourceStep;
    }
    if (Object.hasOwn(part, 'sourcePart')) {
      if (!['address', 'label'].includes(part.sourcePart)) throw Error('按钮超链接的来源内容无效');
      out.sourcePart = part.sourcePart;
    }
    return out;
  }
  return { label: normalizePart(hyperlink.label, 'label'), address: normalizePart(hyperlink.address, 'address') };
}

function normalizeContactSources(input, stepNumber) {
  if (!Array.isArray(input) || input.length < 1 || input.length > 2) throw Error('按钮联系人赋值来源无效');
  let actor = false, field = false;
  const parts = [];
  for (const part of input) {
    if (!actor && allowedObject(part, ['triggerActor']) && part.triggerActor === true) {
      parts.push({ triggerActor: true });
      actor = true;
      continue;
    }
    if (field || !allowedObject(part, ['sourceFieldId', 'sourceStep']) || !validId(part.sourceFieldId)) {
      throw Error('按钮联系人赋值最多可选一项联系人字段来源和一项触发人');
    }
    const source = { sourceFieldId: part.sourceFieldId };
    if (Object.hasOwn(part, 'sourceStep')) {
      if (!validEarlierStep(part.sourceStep, stepNumber)) throw Error('按钮联系人的来源步骤须为更早的操作步骤');
      source.sourceStep = part.sourceStep;
    }
    parts.push(source);
    field = true;
  }
  if (!field) throw Error('按钮联系人赋值须选择一个联系人字段来源');
  return parts;
}

function normalizeTextParts(input, stepNumber) {
  if (!Array.isArray(input) || !input.length || input.length > SMART_BUTTON_TEXT_PART_LIMIT) throw Error('按钮组合文本项数无效');
  const parts = Array.from(input, part => {
    if (allowedObject(part, ['value']) && typeof part.value === 'string' && part.value.length <= buttonTextLimit) {
      return { value:part.value };
    }
    if (!allowedObject(part, ['sourceFieldId', 'sourceStep']) || !validId(part.sourceFieldId)) throw Error('按钮组合文本的来源字段无效');
    if (!Object.hasOwn(part, 'sourceStep')) return { sourceFieldId:part.sourceFieldId };
    if (!validEarlierStep(part.sourceStep, stepNumber)) throw Error('按钮来源步骤须为更早的操作步骤');
    return { sourceFieldId:part.sourceFieldId, sourceStep:part.sourceStep };
  });
  if (!parts.some(part => part.sourceFieldId) || parts.reduce((sum, part) => sum + (part.value?.length ?? 0), 0) > buttonTextLimit) {
    throw Error('按钮组合文本须有至少一个变量，且固定文字不能超过 32767 字符');
  }
  return parts;
}

function normalizeUpdates(input, minimum, stepNumber, { allowCompound = false, allowTextParts = allowCompound } = {}) {
  if (!Array.isArray(input) || input.length < minimum || input.length > maxUpdates) throw Error('按钮执行操作无效');
  const seen = new Set(), updates = [];
  for (const update of input) {
    if (!allowedObject(update, ['fieldId', 'value', 'sourceFieldId', 'sourceStep', 'currentTime', 'triggerActor', 'hyperlink', 'contactSources', 'textParts']) || !validId(update.fieldId)) throw Error('按钮执行操作无效');
    const literal = Object.hasOwn(update, 'value'), copy = Object.hasOwn(update, 'sourceFieldId'), time = Object.hasOwn(update, 'currentTime');
    const actor = Object.hasOwn(update, 'triggerActor');
    const link = Object.hasOwn(update, 'hyperlink'), contacts = Object.hasOwn(update, 'contactSources');
    const text = Object.hasOwn(update, 'textParts');
    if ([literal, copy, time, actor, link, contacts, text].filter(Boolean).length !== 1 || copy && !validId(update.sourceFieldId)
        || time && update.currentTime !== true || actor && update.triggerActor !== true
        || (link || contacts) && !allowCompound || text && !allowTextParts) {
      throw Error('按钮字段须选择一种设置值方式');
    }
    if (seen.has(update.fieldId)) throw Error('按钮不能重复设置同一个字段');
    seen.add(update.fieldId);
    const assignment = { fieldId: update.fieldId };
    if (literal) assignment.value = normalizeLiteral(update.value);
    else if (copy) assignment.sourceFieldId = update.sourceFieldId;
    else if (time) assignment.currentTime = true;
    else if (actor) assignment.triggerActor = true;
    else if (link) assignment.hyperlink = normalizeHyperlinkAssignment(update.hyperlink, stepNumber);
    else if (text) assignment.textParts = normalizeTextParts(update.textParts, stepNumber);
    else assignment.contactSources = normalizeContactSources(update.contactSources, stepNumber);
    if (Object.hasOwn(update, 'sourceStep')) {
      const { sourceStep } = update;
      if (!copy || !validEarlierStep(sourceStep, stepNumber)) {
        throw Error('按钮来源步骤须为更早的操作步骤');
      }
      assignment.sourceStep = sourceStep;
    }
    updates.push(assignment);
  }
  return updates;
}

function normalizeScopeComparison(rule, stepNumber) {
  if (!rule || !Object.hasOwn(rule, 'sourceFieldId') && !Object.hasOwn(rule, 'sourceStep')) return rule;
  if (!allowedObject(rule, ['fieldId', 'operator', 'sourceFieldId', 'sourceStep'])
      || !validId(rule.fieldId) || !validId(rule.sourceFieldId) || !dynamicOperators.includes(rule.operator)) {
    throw Error('按钮动态条件的字段、运算符或比较来源无效');
  }
  const { fieldId, operator, sourceFieldId, sourceStep } = rule;
  if (!Object.hasOwn(rule, 'sourceStep')) return { fieldId, operator, sourceFieldId };
  if (!validEarlierStep(sourceStep, stepNumber)) throw Error('按钮条件的来源步骤须为更早的操作步骤');
  return { fieldId, operator, sourceFieldId, sourceStep };
}

function normalizeBranchComparison(rule, stepNumber) {
  if (!rule || !Object.hasOwn(rule, 'findStep')) return normalizeScopeComparison(rule, stepNumber);
  if (!allowedObject(rule, ['findStep', 'operator']) || !['empty', 'notEmpty'].includes(rule.operator)
      || !validEarlierStep(rule.findStep, stepNumber)) {
    throw Error('按钮分支的查找结果须引用更早的步骤，并选择为空或不为空');
  }
  return { findStep:rule.findStep, operator:rule.operator };
}

function normalizeRecordScope(scope, stepNumber, actionType) {
  if (allowedObject(scope, ['type', 'sourceStep']) && scope.type === 'step') {
    if (!validEarlierStep(scope.sourceStep, stepNumber)) throw Error('按钮来源步骤须为更早的操作步骤');
    return { type: 'step', sourceStep: scope.sourceStep };
  }
  if (allowedObject(scope, ['type']) && (scope.type === 'all' || actionType !== 'updateRecord' && scope.type === 'trigger')) return { type: scope.type };
  if (allowedObject(scope, ['type', 'conditions']) && scope.type === 'matching') {
    if (!Array.isArray(scope.conditions) || !scope.conditions.length) throw Error('按钮选择符合条件的记录时至少须有一条条件');
    return { type: 'matching', conditions: scope.conditions.map(rule => normalizeScopeComparison(rule, stepNumber)) };
  }
  const actionName = { findRecords:'查找', updateRecord:'修改', deleteRecord:'删除' }[actionType];
  throw Error(`按钮${actionName}记录的范围无效`);
}

function normalizeLeafAction(action, stepNumber = firstActionNumber) {
  if (action?.type === 'delay' && allowedObject(action, ['type', 'seconds'])) {
    assertSmartButtonDelay(action.seconds);
    return { type:'delay', seconds:action.seconds };
  }
  if (allowedObject(action, ['type', 'templateId']) && action.type === 'printRecord') throw Error('打印记录须单独配置');
  if (action?.type === 'sendWpsMessage') return normalizeSmartWpsMessageAction(action);
  if (action?.type === 'runAirScript') throw Error('执行 AirScript 脚本须单独配置');
  if (isSmartButtonNavigation(action)) throw Error('打开表单或链接须单独配置');
  if (action?.type === 'showGlobalPrompt') {
    if (!allowedObject(action, ['type', 'text', 'conditions'])) throw Error('全局提示的操作配置无效');
    const { text, conditions } = action;
    assertSmartButtonPromptText(text);
    if (conditions !== undefined && !Array.isArray(conditions)) throw Error('提示条件须为数组');
    return { type: action.type, text, ...(conditions?.length ? { conditions } : {}) };
  }
  if (!allowedObject(action, ['type', 'fieldId', 'value', 'updates', 'styles', 'tableId', 'scope', 'fieldIds', 'onEmpty', 'count', 'position'])) throw Error('按钮执行操作无效');
  if (action.type === 'findRecords') {
    const { tableId, fieldIds, onEmpty } = action;
    if (!allowedObject(action, ['type', 'tableId', 'scope', 'fieldIds', 'onEmpty']) || !validId(tableId)) throw Error('按钮查找记录配置无效');
    if (!Array.isArray(fieldIds) || !fieldIds.length || fieldIds.length > maxUpdates
        || ![...fieldIds].every(validId) || new Set(fieldIds).size !== fieldIds.length) throw Error('按钮查找记录须选择不重复的返回字段');
    if (onEmpty !== 'continue' && onEmpty !== 'stop') throw Error('按钮查找结果为空时须选择继续或停止');
    return { type: 'findRecords', tableId, scope: normalizeRecordScope(action.scope, stepNumber, action.type), fieldIds: fieldIds.slice(), onEmpty };
  }
  if (action.type === 'deleteRecord' && allowedObject(action, ['type', 'tableId', 'scope']) && validId(action.tableId)) {
    return { type: 'deleteRecord', tableId: action.tableId, scope: normalizeRecordScope(action.scope, stepNumber, action.type) };
  }
  if (action.type === 'updateRecord') {
    if (Object.hasOwn(action, 'styles')) {
      const styles = normalizeSmartButtonStyles(action.styles);
      if (allowedObject(action, ['type', 'styles'])) return { type: 'updateRecord', styles };
      if (allowedObject(action, ['type', 'tableId', 'scope', 'styles']) && validId(action.tableId)) {
        return { type: 'updateRecord', tableId: action.tableId, scope: normalizeRecordScope(action.scope, stepNumber, action.type), styles };
      }
      throw Error('按钮修改字段样式的配置无效');
    }
    if (allowedObject(action, ['type', 'tableId', 'scope', 'updates']) && validId(action.tableId) && Object.hasOwn(action, 'scope')) {
      const scope = normalizeRecordScope(action.scope, stepNumber, action.type);
      return { type: 'updateRecord', tableId: action.tableId, scope, updates: normalizeUpdates(action.updates, 1, stepNumber, { allowCompound:true }) };
    }
    if (allowedObject(action, ['type', 'fieldId', 'value']) && validId(action.fieldId) && Object.hasOwn(action, 'value')) {
      return { type: 'updateRecord', fieldId: action.fieldId, value: normalizeLiteral(action.value) };
    }
    if (allowedObject(action, ['type', 'updates'])) {
      const updates = normalizeUpdates(action.updates, 1, stepNumber, { allowCompound:true });
      if (updates.length === 1 && Object.hasOwn(updates[0], 'value')) return { type: 'updateRecord', ...updates[0] };
      return { type: 'updateRecord', updates };
    }
  }
  if (action.type === 'addRecord' && allowedObject(action, ['type', 'tableId', 'updates', 'count', 'position']) && validId(action.tableId)) {
    const { count = 1, position = 'last' } = action;
    if (!Number.isSafeInteger(count) || count < 1 || count > SMART_BUTTON_ADD_MAX) throw Error(`按钮新增数量须为 1 至 ${SMART_BUTTON_ADD_MAX} 的整数`);
    if (position !== 'first' && position !== 'last') throw Error('按钮新增位置须为表首或表尾');
    const updates = normalizeUpdates(action.updates, 0, stepNumber, { allowTextParts:true });
    if (count > 1 && updates.flatMap(smartButtonAssignmentParts).some(part => part.sourceStep !== undefined)) {
      throw Error('固定数量不能与前序步骤的记录来源同时使用');
    }
    return { type: 'addRecord', tableId: action.tableId, updates,
      ...(count > 1 ? { count } : {}), ...(position === 'first' ? { position } : {}) };
  }
  throw Error('按钮执行操作无效');
}

export const SMART_AIR_SCRIPT_ARGUMENT_LIMIT = 20;
export const SMART_AIR_SCRIPT_ARGUMENT_NAME = /^(?!(?:__proto__|prototype|constructor)$)[A-Za-z_][A-Za-z0-9_]{0,63}$/u;
const smartAirScriptSourceTypes = new Set(['text','longText','number','currency','percent','progress','rating','date','time','checkbox','select','multiSelect','email','phone','barcode']);
export const canUseSmartAirScriptField = field => smartAirScriptSourceTypes.has(field?.type);

export function normalizeSmartAirScriptAction(action, stepNumber = firstActionNumber) {
  if (!allowedObject(action, ['type', 'scriptId', 'arguments']) || action.type !== 'runAirScript' || !validId(action.scriptId)) {
    throw Error('请选择工程内已登记的 AirScript 脚本');
  }
  const nameSet = new Set();
  const bindings = action.arguments ?? [];
  if (action.arguments === null || !Array.isArray(bindings) || bindings.length > SMART_AIR_SCRIPT_ARGUMENT_LIMIT) throw Error('AirScript 参数配置无效');
  const normalized = Array.from(bindings, binding => {
    if (!allowedObject(binding, ['name', 'fieldId', 'sourceStep']) || typeof binding.name !== 'string'
        || !SMART_AIR_SCRIPT_ARGUMENT_NAME.test(binding.name) || nameSet.has(binding.name)) throw Error('AirScript 参数名称无效');
    nameSet.add(binding.name);
    if (Object.hasOwn(binding, 'sourceStep')) {
      if (Object.hasOwn(binding, 'fieldId') || !validEarlierStep(binding.sourceStep, stepNumber)) {
        throw Error('AirScript 参数须引用较早步骤的脚本返回值');
      }
      return { name:binding.name, sourceStep:binding.sourceStep };
    }
    if (!validId(binding.fieldId)) throw Error('AirScript 参数来源字段无效');
    return { name:binding.name, fieldId:binding.fieldId };
  });
  return { type:'runAirScript', scriptId:action.scriptId, ...(normalized.length ? { arguments:normalized } : {}) };
}

const airScriptArgumentNameSchema = { type:'string', pattern:SMART_AIR_SCRIPT_ARGUMENT_NAME.source };
const airScriptFieldArgumentSchema = {
  type:'object', additionalProperties:false, required:['name','fieldId'], properties:{
    name:airScriptArgumentNameSchema, fieldId:{ type:'string', pattern:idPattern.source },
  },
};
const airScriptResultArgumentSchema = {
  type:'object', additionalProperties:false, required:['name','sourceStep'], properties:{
    name:airScriptArgumentNameSchema,
    sourceStep:{ type:'integer', minimum:firstActionNumber, maximum:SMART_BUTTON_MAX_STEPS, description:'Number of an earlier script step, with the trigger counted as step 1.' },
  },
};
function airScriptActionSchema(allowResults) {
  return { type:'object', additionalProperties:false, required:['type','scriptId'], properties:{
    type:{ const:'runAirScript' }, scriptId:{ type:'string', pattern:idPattern.source },
    arguments:{ type:'array', maxItems:SMART_AIR_SCRIPT_ARGUMENT_LIMIT, uniqueItems:true,
      items:allowResults ? { oneOf:[airScriptFieldArgumentSchema, airScriptResultArgumentSchema] } : airScriptFieldArgumentSchema },
  } };
}
export const SMART_AIR_SCRIPT_ACTION_SCHEMA = airScriptActionSchema(false);

export function smartAirScriptSteps(action) {
  if (action?.type === 'runAirScript') return [action];
  if (action?.type === 'sequence' && Array.isArray(action.steps) && action.steps.every(step => step?.type === 'runAirScript')) return action.steps;
  return [];
}

export function normalizeSmartAirScriptButtonAction(action) {
  if (action?.type === 'runAirScript') return normalizeSmartAirScriptAction(action);
  if (!allowedObject(action, ['type', 'steps']) || action.type !== 'sequence' || !Array.isArray(action.steps)
      || action.steps.length < 2 || action.steps.length > SMART_BUTTON_MAX_STEPS || !smartAirScriptSteps(action).length) {
    throw Error('AirScript 流程须由已登记的脚本步骤组成');
  }
  return { type:'sequence', steps:Array.from(action.steps, (step, index) => normalizeSmartAirScriptAction(step, index + firstActionNumber)) };
}

export const SMART_AIR_SCRIPT_SEQUENCE_SCHEMA = { type:'object', additionalProperties:false, required:['type','steps'], properties:{
  type:{ const:'sequence' }, steps:{ type:'array', minItems:2, maxItems:SMART_BUTTON_MAX_STEPS,
    prefixItems:[SMART_AIR_SCRIPT_ACTION_SCHEMA], items:airScriptActionSchema(true) },
} };

function normalizeAction(action) {
  if (action === null) return null;
  if (allowedObject(action, ['type', 'viewId', 'tableId', 'published']) && action.type === 'openForm') {
    const { viewId, tableId, published } = action;
    if (!validId(viewId) || tableId !== undefined && !validId(tableId)) throw Error('表单视图或数据表标识无效');
    if (published !== undefined && typeof published !== 'boolean') throw Error('表单打开方式无效');
    return { type: 'openForm', viewId, ...(tableId === undefined ? {} : { tableId }), ...(published ? { published } : {}) };
  }
  if (allowedObject(action, ['type', 'url']) && action.type === 'openLink') return { type: 'openLink', url: normalizeSmartButtonLink(action.url) };
  if (action?.type === 'sendWpsMessage') return normalizeSmartWpsMessageAction(action);
  if (action?.type === 'runAirScript') return normalizeSmartAirScriptAction(action);
  if (allowedObject(action, ['type', 'templateId']) && action.type === 'printRecord') {
    if (!validId(action.templateId)) throw Error('打印模板标识无效');
    return { type: 'printRecord', templateId: action.templateId };
  }
  let number = firstActionNumber;
  function nextNumber() {
    if (number - firstActionNumber >= SMART_BUTTON_MAX_STEPS) throw Error(`按钮最多可配置 ${SMART_BUTTON_MAX_STEPS} 个操作`);
    return number++;
  }
  function normalizeStep(step) {
    const stepNumber = nextNumber();
    if (!allowedObject(step, ['type', 'branches']) || step.type !== 'branch') return normalizeLeafAction(step, stepNumber);
    if (!Array.isArray(step.branches) || !step.branches.length || step.branches.length > SMART_BUTTON_MAX_STEPS) throw Error('按钮须配置至少一个分支');
    const branches = Array.from(step.branches, path => {
      if (!allowedObject(path, ['title', 'conditions', 'steps']) || !validText(path.title, SMART_BUTTON_LABEL_MAX) || !path.title.trim()) {
        throw Error('按钮分支名称无效');
      }
      if (!Array.isArray(path.conditions) || !path.conditions.length) throw Error('按钮每个分支至少须配置一条条件');
      if (!Array.isArray(path.steps) || path.steps.length >= SMART_BUTTON_MAX_STEPS) throw Error('按钮分支操作无效');
      const conditions = Array.from(path.conditions, rule => normalizeBranchComparison(rule, stepNumber));
      return { title:path.title.trim(), conditions, steps:Array.from(path.steps, leaf => normalizeLeafAction(leaf, nextNumber())) };
    });
    return { type:'branch', branches };
  }
  if (!allowedObject(action, ['type', 'steps']) || action.type !== 'sequence') return normalizeStep(action);
  if (!Array.isArray(action.steps) || action.steps.length < 2 || action.steps.length > SMART_BUTTON_MAX_STEPS) {
    throw Error(`多步按钮须配置 2–${SMART_BUTTON_MAX_STEPS} 个操作`);
  }
  if (action.steps.some(step => step?.type === 'runAirScript')) return normalizeSmartAirScriptButtonAction(action);
  return { type: 'sequence', steps: Array.from(action.steps, normalizeStep) };
}

export function normalizeSmartButtonSettings(value = defaultSmartButtonSettings()) {
  if (!allowedObject(value, ['label', 'color', 'successMessage', 'action', 'icon', 'enabled', 'conditions', 'conditionMode'])
      || !validText(value.label, SMART_BUTTON_LABEL_MAX) || !value.label.trim()
      || typeof value.color !== 'string' || !Object.hasOwn(SMART_BUTTON_COLORS, value.color)
      || !validText(value.successMessage, SMART_BUTTON_MESSAGE_MAX)) {
    throw Error('按钮名称、颜色或成功提示无效');
  }
  const { label, color, successMessage, action, icon, enabled, conditions, conditionMode } = value;
  if (icon !== undefined && (typeof icon !== 'string' || !Object.hasOwn(SMART_BUTTON_ICONS, icon))) throw Error('按钮图标无效');
  if (enabled !== undefined && enabled !== false) throw Error('按钮停用状态无效');
  if (conditions !== undefined && !Array.isArray(conditions)) throw Error('按钮条件须为数组');
  if (conditionMode !== undefined && conditionMode !== 'and' && conditionMode !== 'or') throw Error('按钮条件的匹配方式无效');
  const operation = normalizeAction(action);
  if (operation?.type === 'printRecord' && (conditions?.length || successMessage)) throw Error('打印记录不支持触发条件或成功提示');
  if (conditions?.length && smartAirScriptSteps(operation).length) throw Error('执行 AirScript 脚本不支持触发条件');
  if (isSmartButtonNavigation(operation) && conditions?.length) throw Error('打开表单或链接不支持触发条件');
  return { label, color, successMessage, action: operation, ...(icon ? { icon } : {}), ...(enabled === false ? { enabled } : {}),
    ...(conditions?.length ? { conditions, ...(conditions.length >= 2 && conditionMode === 'or' ? { conditionMode } : {}) } : {}) };
}

function checkedButtonValue(field, target, value, coerceValue, source) {
  try {
    const raw = source ? coerceValue(source, value) : value;
    const typed = coerceValue(target, raw);
    if (!source && JSON.stringify(typed) !== JSON.stringify(value)) throw Error('设置值与目标字段类型不符');
    if (target.required && typed === null) throw Error('目标字段为必填项');
    return typed;
  } catch (error) {
    throw Error(`按钮“${field.title}”的${source ? '复制值' : '设置值'}无效：${error.message}`);
  }
}

export function validateSmartButtonAction(field, sourceFields, coerceValue, targetFields = sourceFields, action = field.buttonSettings?.action,
  priorStepOutputs, { allowClearHyperlink = false } = {}) {
  if (!action) return [];
  if (!targetFields) throw Error(`按钮“${field.title}”的目标数据表不存在，请先调整按钮设置`);
  if (action.styles) {
    if (action.styles.some(({ fieldId }) => !canStyleSmartButtonField(targetFields.get(fieldId)))) {
      throw Error(`按钮“${field.title}”的样式字段不存在或不可设置`);
    }
    return [];
  }
  const sourceScope = step => step === undefined ? sourceFields : priorStepOutputs?.get(step)?.fields;
  function resolveHyperlinkPart(part) {
    if (!part.sourceFieldId) return part;
    const { sourceFieldId, sourceStep, sourcePart } = part;
    const source = sourceScope(sourceStep)?.get(sourceFieldId);
    if (!canUseSmartButtonHyperlinkSource(source) || sourcePart && source.type !== 'url') {
      throw Error(`按钮“${field.title}”的超链接来源不存在或与目标字段不兼容，请先调整按钮设置`);
    }
    return { source, sourceStep, sourcePart };
  }
  return smartButtonFieldUpdates(action).map(({ fieldId, value, sourceFieldId, sourceStep, currentTime, triggerActor, hyperlink, contactSources, textParts }) => {
    const target = targetFields.get(fieldId);
    if (textParts) {
      if (!canComposeSmartButtonText(target)) throw Error(`按钮“${field.title}”的组合文本仅适用于文本或多行文本字段`);
      const parts = textParts.map(part => {
        if (!part.sourceFieldId) return part;
        const source = sourceScope(part.sourceStep)?.get(part.sourceFieldId);
        if (!canUseSmartButtonTextSource(source)) throw Error(`按钮“${field.title}”的组合文本来源不存在或类型不兼容，请重新选择`);
        return { source, sourceStep:part.sourceStep };
      });
      return { target, textParts:parts };
    }
    if (contactSources) {
      if (target?.type !== 'contact' || target.multipleContacts === false) throw Error(`按钮“${field.title}”的组合赋值仅适用于多选联系人字段`);
      const parts = contactSources.map(part => {
        if (part.triggerActor) return part;
        const source = sourceScope(part.sourceStep)?.get(part.sourceFieldId);
        if (source?.type !== 'contact') throw Error(`按钮“${field.title}”的联系人来源不存在或类型不兼容，请先调整按钮设置`);
        return { source, sourceStep: part.sourceStep };
      });
      return { target, contactSources: parts };
    }
    if (hyperlink) {
      if (target?.type !== 'url') throw Error(`按钮“${field.title}”的显示文本和超链接仅适用于超链接字段`);
      return { target, hyperlink: { label: resolveHyperlinkPart(hyperlink.label), address: resolveHyperlinkPart(hyperlink.address) } };
    }
    if (triggerActor) {
      if (!canUseSmartButtonTriggerActorField(target)) throw Error(`按钮“${field.title}”的触发人仅适用于联系人字段`);
      return { target, triggerActor };
    }
    const clearingHyperlink = allowClearHyperlink && target?.type === 'url' && value === null;
    if (!clearingHyperlink && !canTargetSmartButtonField(target)) throw Error(`按钮“${field.title}”的目标字段不存在或不支持修改，请先调整按钮设置`);
    if (sourceFieldId !== undefined) {
      const scope = sourceScope(sourceStep);
      if (!scope) throw Error(`按钮“${field.title}”的来源步骤 ${sourceStep} 没有可引用的记录输出`);
      const source = scope.get(sourceFieldId);
      if (!canCopySmartButtonField(source, target)) throw Error(`按钮“${field.title}”的来源字段不存在或与目标字段不兼容，请先调整按钮设置`);
      return { target, source, sourceStep };
    }
    if (currentTime) {
      if (!canUseSmartButtonCurrentTimeField(target)) throw Error(`按钮“${field.title}”的当前时间仅适用于日期或时间字段`);
      return { target, currentTime };
    }
    return { target, value: checkedButtonValue(field, target, value, coerceValue) };
  });
}

export function resolveSmartButtonSteps(field, sourceTableId, coerceValue, fieldsOfTable, branchMayMatch) {
  const sourceFields = fieldsOfTable(sourceTableId);
  const priorStepOutputs = new Map();
  const plan = [];
  function resolveComparisons(conditions, targetFields, outputs) {
    return conditions.map(rule => {
      if (!rule?.sourceFieldId) return { rule };
      const { fieldId, operator, sourceFieldId, sourceStep } = rule;
      const candidates = sourceStep === undefined ? sourceFields : outputs.get(sourceStep)?.fields;
      if (!candidates) throw Error(`按钮“${field.title}”条件的来源步骤 ${sourceStep} 没有可引用的记录输出`);
      const target = targetFields.get(fieldId), source = candidates.get(sourceFieldId);
      if (!target) throw Error(`按钮“${field.title}”的条件字段不存在，请先调整按钮设置`);
      if (!canCompareSmartButtonFields(target, source, operator)) {
        throw Error(`按钮“${field.title}”条件的来源字段不存在或与目标字段不兼容，请先调整按钮设置`);
      }
      return { rule, source, target };
    });
  }
  function resolveLeaf(action, outputs, branchPath) {
    const stepNumber = plan.length + firstActionNumber;
    if (action.type === 'delay') {
      plan.push({ type:action.type, stepNumber, assignments:[], comparisons:[], seconds:action.seconds, branchPath });
      return;
    }
    if (action.type === 'showGlobalPrompt') {
      const comparisons = (action.conditions ?? []).map(rule => ({ rule }));
      plan.push({ type:action.type, stepNumber, tableId:sourceTableId, assignments:[], comparisons, prompt:action, branchPath });
      return;
    }
    if (action.type === 'sendWpsMessage') {
      plan.push({ type:action.type, stepNumber, tableId:sourceTableId, assignments:[], comparisons:[], message:action, branchPath });
      return;
    }
    const tableId = smartButtonTargetTableId(action, sourceTableId);
    const targetFields = fieldsOfTable(tableId) ?? null;
    const { scope, fieldIds, onEmpty, count, position } = action;
    const previous = scope?.type === 'step' ? outputs.get(scope.sourceStep) : undefined;
    if (scope?.type === 'step' && previous?.tableId !== tableId) {
      throw Error(`按钮“${field.title}”的来源步骤 ${scope.sourceStep} 须输出目标表中的记录`);
    }
    if (scope?.type === 'trigger' && tableId !== sourceTableId) {
      throw Error(`按钮“${field.title}”只能在本表${action.type === 'deleteRecord' ? '删除' : '查找'}触发记录`);
    }
    const assignments = validateSmartButtonAction(field, sourceFields, coerceValue, targetFields, action, outputs,
      { allowClearHyperlink:action.type === 'updateRecord' });
    const comparisons = scope?.type === 'matching' ? resolveComparisons(scope.conditions, targetFields, outputs) : [];
    const kind = smartButtonActionOutputKind(action, previous?.kind, step => outputs.get(step)?.kind);
    if (kind) {
      const fields = fieldIds ? new Map(fieldIds.map(id => {
        const selected = targetFields.get(id);
        if (!selected) throw Error(`按钮“${field.title}”的查找结果字段不存在，请先调整按钮设置`);
        return [id, selected];
      })) : targetFields;
      outputs.set(stepNumber, { tableId, fields, kind, type:action.type });
    }
    plan.push({ type:action.type, stepNumber, tableId, scope, assignments, comparisons, fieldIds, onEmpty, count, position, branchPath,
      ...(previous ? { scopeOutputType:previous.type } : {}),
      ...(action.styles ? { styles: action.styles } : {}) });
  }
  for (const action of smartButtonActions(field.buttonSettings?.action)) {
    if (action.type !== 'branch') { resolveLeaf(action, priorStepOutputs); continue; }
    const stepNumber = plan.length + firstActionNumber;
    const branches = action.branches.map(path => {
      const findConditions = path.conditions.filter(rule => rule?.findStep !== undefined);
      for (const { findStep } of findConditions) {
        if (priorStepOutputs.get(findStep)?.type !== 'findRecords') {
          throw Error(`按钮“${field.title}”第 ${findStep} 步必须是此前主流程中的查找内容`);
        }
      }
      const comparisons = resolveComparisons(path.conditions.filter(rule => rule?.findStep === undefined), sourceFields, priorStepOutputs);
      const excluded = branchMayMatch?.(path.conditions) === false;
      return { path, comparisons, findConditions, excluded };
    });
    const comparisons = branches.filter(branch => !branch.excluded).flatMap(branch => branch.comparisons);
    plan.push({ type:'branch', stepNumber, tableId:sourceTableId, assignments:[], comparisons, branches });
    for (const branch of branches) {
      const visible = new Map(priorStepOutputs);
      for (const child of branch.path.steps) resolveLeaf(child, visible, branch);
    }
  }
  return plan;
}

const nonblankText = value => typeof value === 'string' && value.trim() !== '';

function comparisonValue(value, target) {
  switch (comparisonTypes.get(comparisonType(target))) {
    case 'number': return Number.isFinite(value) ? value : undefined;
    case 'checkbox': return typeof value === 'boolean' ? value : undefined;
    case 'date': return typeof value === 'string' && smartDateParts(value) ? value : undefined;
    case 'time': return typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(value) ? value : undefined;
    case 'timestamp': return typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value)
      && Number.isFinite(Date.parse(value)) ? value : undefined;
    case 'person':
      if (nonblankText(value?.id)) return { personId: value.id };
      return nonblankText(value) ? value : undefined;
    case 'text': {
      const text = isSmartHyperlink(value) ? smartHyperlinkAddress(value) : isSmartRichText(value) ? plainSmartRichText(value) : value;
      return nonblankText(text) ? text : undefined;
    }
    case 'choice': return nonblankText(value) ? value : undefined;
    default: return undefined;
  }
}

function* planButtonOperations(table, recordId, buttonFieldId, coerceValue, {
  tables = [table], readSourceValue, readConditionValue, matchesBranch, selectRecordIds, readFoundRecords, onFind, onBranch, onPrompt,
  actorContact, now = Date.now(), yieldDelays = false, yieldMessages = false, branchMayMatch, captureTriggerRecord,
  formatTextSource = (_field, value) => Array.isArray(value) ? formatSmartLookupValues(value) : String(value ?? ''),
} = {}, single = false) {
  const fieldsById = new Map(table?.fields.map(field => [field.id, field]));
  const field = fieldsById.get(buttonFieldId);
  const settings = field?.type === 'button' && field.buttonSettings;
  const action = settings?.action;
  if (!action) throw Error('此按钮尚未配置可执行的操作');
  if (!smartButtonEnabled(settings)) throw Error('此按钮已停用');
  if (!yieldDelays && smartButtonHasDelay(action)) throw Error('含延迟的按钮须由后台分步执行');
  if (action.type === 'printRecord') throw Error('打印记录须从打印预览打开');
  if (!yieldMessages && smartButtonHasWpsMessage(action)) throw Error('WPS 协作消息须从已保存的智能表格发送');
  if (smartAirScriptSteps(action).length) throw Error('AirScript 须从已保存的智能表格执行');
  if (isSmartButtonNavigation(action)) throw Error('打开表单或链接须从智能表格界面执行');
  const steps = smartButtonActions(action);
  if (single && steps.length !== 1) throw Error('此按钮配置了多个执行操作');
  if (single && steps[0].type === 'branch') throw Error('此按钮的分支须逐步执行');
  const record = table.records.find(record => record.id === recordId);
  if (!record) throw Error('按钮对应的记录已不存在');
  const readValue = readSourceValue ?? (source => record.values[source.id]);
  const targetsByTable = new Map([[table.id, fieldsById]]);
  const plan = resolveSmartButtonSteps(field, table.id, coerceValue, id => {
    if (!targetsByTable.has(id)) {
      const target = tables.find(item => item?.id === id);
      targetsByTable.set(id, target ? new Map(target.fields.map(item => [item.id, item])) : null);
    }
    return targetsByTable.get(id);
  }, branchMayMatch);
  if (captureTriggerRecord && plan.some(step => step.type === 'findRecords'
    && step.scope.type === 'trigger' && !step.branchPath?.excluded)) {
    captureTriggerRecord();
  }
  const snapshotValue = value => value && typeof value === 'object' ? structuredClone(value) : value;
  function snapshotOperand(read) {
    try { return snapshotValue(read()); }
    catch { return undefined; }
  }
  const snapshot = new Map(), conditionSnapshot = new Map(), outputFields = new Map(), outputs = new Map();
  function outputUse(step) {
    if (!outputFields.has(step)) outputFields.set(step, { assignments:new Map(), comparisons:new Set(), findFields:new Set() });
    return outputFields.get(step);
  }
  for (const { type, assignments, comparisons, scope, scopeOutputType, fieldIds, branchPath } of plan) {
    if (branchPath?.excluded) continue;
    if (scope?.type === 'step') {
      const use = outputUse(scope.sourceStep);
      if (type === 'findRecords' && scopeOutputType === 'updateRecord') {
        for (const id of fieldIds) use.findFields.add(id);
      }
    }
    for (const { source, sourceStep } of assignments.flatMap(smartButtonAssignmentParts)) {
      if (!source) continue;
      const projected = source.type === 'lookup';
      if (sourceStep === undefined) {
        if (!snapshot.has(source.id)) snapshot.set(source.id, snapshotValue((projected ? readConditionValue ?? readValue : readValue)(source)));
      } else {
        outputUse(sourceStep).assignments.set(source.id, projected);
      }
    }
    for (const { rule, source } of comparisons) {
      if (!source) continue;
      if (rule.sourceStep !== undefined) outputUse(rule.sourceStep).comparisons.add(source.id);
      else if (!conditionSnapshot.has(source.id)) conditionSnapshot.set(source.id, snapshotOperand(() => (readConditionValue ?? readValue)(source)));
    }
  }
  let timestamp;
  function readTime(target) {
    if (timestamp === undefined) {
      const instant = new Date(now);
      if (!Number.isFinite(instant.getTime())) throw Error(`按钮“${field.title}”无法读取当前时间`);
      timestamp = smartDateTimeInShanghai(instant);
    }
    return target.type === 'date' ? timestamp : timestamp.slice(11);
  }
  function readActor() {
    if (!actorContact) throw Error(`按钮“${field.title}”需要触发人的 WPS 身份，请使用获授权的 WPS 账号进入项目后重试`);
    return actorContact;
  }
  function readAssignmentValue({ target, value, currentTime, triggerActor, hyperlink, contactSources, textParts },
    readTextValue = (source, step) => readSnapshot(source, step, findCounts.has(step))) {
    if (textParts) {
      const text = textParts.map(({ source, sourceStep, value }) => source
        ? formatTextSource(source, readTextValue(source, sourceStep)) : value).join('');
      return checkedButtonValue(field, target, text || null, coerceValue);
    }
    if (currentTime) return checkedButtonValue(field, target, readTime(target), coerceValue);
    if (triggerActor) return coerceValue(target, [readActor()]);
    if (contactSources) {
      const selected = new Map();
      for (const part of contactSources) {
        const contacts = part.triggerActor ? [readActor()] : coerceValue(part.source, readSnapshot(part.source, part.sourceStep)) ?? [];
        for (const contact of contacts) if (!selected.has(contact.id)) selected.set(contact.id, contact);
      }
      return coerceValue(target, [...selected.values()]);
    }
    if (hyperlink) {
      try {
        const label = readHyperlinkPart(hyperlink.label, 'label');
        const address = readHyperlinkPart(hyperlink.address, 'address');
        return coerceValue(target, { address, label });
      } catch (error) {
        throw Error(`按钮“${field.title}”的超链接${error.message}`);
      }
    }
    return value;
  }
  const missingOutput = sourceStep => Error(`按钮“${field.title}”缺少第 ${sourceStep} 步的记录输出，请使用逐步执行`);
  function readOutput(sourceStep) {
    const previous = outputs.get(sourceStep);
    if (!previous) throw missingOutput(sourceStep);
    return previous;
  }
  function readSnapshot(source, sourceStep, firstResult = false) {
    if (sourceStep === undefined) return snapshot.get(source.id);
    const previous = readOutput(sourceStep);
    if (previous.length === 0) return null;
    if (previous.length > 1 && !firstResult) throw Error(`按钮“${field.title}”第 ${sourceStep} 步查找到 ${previous.length} 条记录，复制字段须恰好有一条记录`);
    return readOutputField(previous[0], source, sourceStep);
  }
  function readHyperlinkPart({ source, sourceStep, sourcePart, value }, key) {
    let result = source ? readSnapshot(source, sourceStep) : value;
    if (Array.isArray(result)) {
      if (result.length !== 1) throw Error('来源须恰好有一项内容');
      [result] = result;
    }
    if (isSmartHyperlink(result)) result = (sourcePart ?? key) === 'address' ? smartHyperlinkAddress(result) : smartHyperlinkLabel(result);
    if (key === 'label' && (result == null || typeof result === 'string' && !result.trim())) return '';
    if (!nonblankText(result)) throw Error(`的${key === 'address' ? '地址' : '显示文本'}须为非空文本`);
    return result;
  }
  function readOutputField(record, source, sourceStep) {
    if (!record.values.has(source.id)) throw missingOutput(sourceStep);
    return record.values.get(source.id);
  }
  function buildAdditionRows(assignments, fixedCount) {
    const references = new Map();
    for (const { source, sourceStep } of assignments.flatMap(smartButtonAssignmentParts)) {
      if (source && !references.has(sourceStep)) references.set(sourceStep, sourceStep === undefined ? [{ values: snapshot }] : readOutput(sourceStep));
    }
    const count = fixedCount ?? (references.size ? Math.max(...[...references.values()].map(records => records.length)) : 1);
    return Array.from({ length: count }, (_, index) => {
      const values = {};
      const recordAt = step => references.get(step)[fixedCount && step === undefined ? 0 : index];
      const readTextValue = (source, step) => {
        const record = recordAt(step);
        return record ? readOutputField(record, source, step) : null;
      };
      for (const assignment of assignments) {
        const { target, source, sourceStep } = assignment;
        if (source) {
          const record = recordAt(sourceStep);
          if (record) values[target.id] = checkedButtonValue(field, target, readOutputField(record, source, sourceStep), coerceValue, source);
        } else {
          values[target.id] = readAssignmentValue(assignment, readTextValue);
        }
      }
      return { values };
    });
  }
  function snapshotRecord({ recordId, values, readValue }, use) {
    const selected = new Map();
    for (const [fieldId, projected] of use.assignments) {
      if (projected && readValue) selected.set(fieldId, snapshotValue(readValue(fieldId)));
      else if (values && Object.hasOwn(values, fieldId)) selected.set(fieldId, snapshotValue(values[fieldId]));
    }
    const operands = new Map();
    for (const fieldId of use.comparisons) {
      operands.set(fieldId, snapshotOperand(() => readValue ? readValue(fieldId) : values?.[fieldId]));
    }
    const findValues = use.findFields.size ? Object.fromEntries([...use.findFields].map(id =>
      [id, snapshotValue(readValue ? readValue(id) : values?.[id])])) : undefined;
    return { recordId, values:selected, operands, findValues };
  }
  function rememberOutput(stepNumber, result, count = 1) {
    const use = outputFields.get(stepNumber);
    if (!use) return;
    const records = count === 1 ? [result] : result?.records;
    if (Array.isArray(records) && records.length === count && records.every(record => validId(record?.recordId))) {
      outputs.set(stepNumber, records.map(record => snapshotRecord(record, use)));
    }
  }
  function resolveScopeComparison({ rule, target }) {
    if (!target) return rule;
    const { fieldId, operator, sourceFieldId, sourceStep } = rule;
    const values = sourceStep === undefined ? [conditionSnapshot.get(sourceFieldId)]
      : readOutput(sourceStep).map(record => record.operands.get(sourceFieldId));
    let value;
    if (membershipOperators.has(operator)) {
      const unique = new Map();
      for (const raw of values.flat()) {
        const operand = comparisonValue(raw, target);
        if (operand !== undefined) unique.set(JSON.stringify(operand), operand);
      }
      if (unique.size) value = [...unique.values()];
    } else {
      if (values.length > 1) throw Error(`按钮“${field.title}”第 ${sourceStep} 步查找到 ${values.length} 条记录，当前条件须使用单条记录的字段值`);
      const raw = values[0];
      if (Array.isArray(raw) && target.type === 'multiSelect' && (operator === 'eq' || operator === 'ne')) {
        const choices = raw.map(item => comparisonValue(item, target));
        if (choices.length && choices.every(item => item !== undefined)) value = choices;
      } else value = comparisonValue(raw, target);
    }
    return value === undefined ? null : { fieldId, operator, value };
  }
  function scopeRecordIds(scope, tableId, comparisons) {
    if (!scope || scope.type === 'trigger') return [recordId];
    if (scope.type === 'step') return readOutput(scope.sourceStep).map(record => record.recordId);
    if (!selectRecordIds) throw Error(`按钮“${field.title}”无法选择目标记录，请使用逐步执行`);
    if (scope.type === 'all') return selectRecordIds(tableId, undefined);
    const resolved = comparisons.map(resolveScopeComparison);
    return resolved.includes(null) ? [] : selectRecordIds(tableId, resolved);
  }
  function matchesClickedRecord(comparisons, label) {
    if (!matchesBranch) throw Error(`按钮“${field.title}”无法判断${label}，请使用逐步执行`);
    const conditions = comparisons.map(resolveScopeComparison);
    return !conditions.includes(null) && matchesBranch(conditions);
  }
  const matchedBranches = new Set(), findCounts = new Map();
  function matchesFindResult({ findStep, operator }) {
    if (!findCounts.has(findStep)) throw Error(`按钮“${field.title}”缺少第 ${findStep} 步的查找结果`);
    return (findCounts.get(findStep) === 0) === (operator === 'empty');
  }
  for (const { type, stepNumber, tableId, scope, scopeOutputType, assignments, comparisons, styles, fieldIds, onEmpty, count: fixedCount, position, branches, prompt, branchPath, seconds } of plan) {
    if (branches) {
      const matched = branches.filter(({ comparisons, findConditions, excluded }) => !excluded && findConditions.every(matchesFindResult)
        && (!comparisons.length || matchesClickedRecord(comparisons, '分支条件')));
      for (const branch of matched) matchedBranches.add(branch);
      onBranch?.({ matched:matched.length, total:branches.length });
      continue;
    }
    if (branchPath && !matchedBranches.has(branchPath)) continue;
    if (type === 'delay') {
      yield { type:'button:delay', stepNumber, seconds };
      continue;
    }
    if (type === 'sendWpsMessage') {
      yield { type:'button:wpsMessage', stepNumber };
      continue;
    }
    if (prompt) {
      if (!comparisons.length || matchesClickedRecord(comparisons, '提示条件')) onPrompt?.({ text:prompt.text, stepNumber });
      continue;
    }
    if (type === 'addRecord') {
      const records = buildAdditionRows(assignments, fixedCount);
      if (!records.length) {
        if (outputFields.has(stepNumber)) outputs.set(stepNumber, []);
        continue;
      }
      const destination = { tableId, ...(position === 'first' ? { index: 0 } : {}) };
      const operation = records.length === 1 ? { type: 'record:add', ...destination, record: records[0] }
        : { type: 'record:addMany', ...destination, records };
      rememberOutput(stepNumber, yield operation, records.length);
      continue;
    }
    const recordIds = scopeRecordIds(scope, tableId, comparisons);
    if (type === 'findRecords') {
      const count = recordIds.length;
      findCounts.set(stepNumber, count);
      if (count && !readFoundRecords) throw Error(`按钮“${field.title}”无法读取查找记录，请使用逐步执行`);
      const priorValues = count && scopeOutputType === 'updateRecord'
        ? readOutput(scope.sourceStep).map(record => record.findValues) : undefined;
      const found = count ? readFoundRecords(tableId, recordIds, fieldIds, scope.type, priorValues) : [];
      if (!Array.isArray(found) || found.length !== count || found.some((record, index) => record?.recordId !== recordIds[index])) {
        throw Error(`按钮“${field.title}”未能读取查找到的记录`);
      }
      const usedFields = outputFields.get(stepNumber);
      if (usedFields) outputs.set(stepNumber, found.map(record => snapshotRecord(record, usedFields)));
      const stopped = count === 0 && onEmpty === 'stop';
      onFind?.({ tableId, count, stopped, ...(stopped && branchPath ? { stopScope:'branch' } : {}) });
      if (stopped) {
        if (!branchPath) return;
        matchedBranches.delete(branchPath);
      }
      continue;
    }
    if (!recordIds.length) continue;
    if (type === 'deleteRecord') {
      yield { type: 'record:remove', tableId, recordIds };
      continue;
    }
    if (styles) {
      const result = yield { type: 'record:style', tableId, recordIds, styles };
      if (recordIds.length === 1) rememberOutput(stepNumber, result);
      continue;
    }
    const values = Object.fromEntries(assignments.map(assignment => {
      const { target, source, sourceStep } = assignment;
      const firstResult = findCounts.has(sourceStep) && ['text', 'longText'].includes(target.type);
      const value = source ? checkedButtonValue(field, target, readSnapshot(source, sourceStep, firstResult), coerceValue, source)
        : readAssignmentValue(assignment);
      return [target.id, value];
    }));
    if (recordIds.length > 1 || scope?.type === 'all' || scope?.type === 'matching') {
      yield { type: 'record:updateMany', tableId, recordIds, values };
      continue;
    }
    rememberOutput(stepNumber, yield { type: 'record:update', tableId, recordId: recordIds[0], values });
  }
}

export function smartButtonOperationSteps(table, recordId, buttonFieldId, coerceValue, options) {
  return planButtonOperations(table, recordId, buttonFieldId, coerceValue, options);
}

export function smartButtonOperations(table, recordId, buttonFieldId, coerceValue, options) {
  return [...smartButtonOperationSteps(table, recordId, buttonFieldId, coerceValue, options)];
}

export function smartButtonOperation(table, recordId, buttonFieldId, coerceValue, options) {
  return planButtonOperations(table, recordId, buttonFieldId, coerceValue, options, true).next().value;
}

const updateProperties = {
  fieldId: { type: 'string', pattern: idPattern.source },
  value: { anyOf: [{ type: ['string', 'number', 'boolean', 'null'], maxLength: 32767 }, {
    type: 'array', maxItems: 1000, items: { type: 'string', maxLength: 256 },
  }] },
};
const copyAssignment = {
  type: 'object', additionalProperties: false, required: ['fieldId', 'sourceFieldId'],
  properties: { fieldId: updateProperties.fieldId, sourceFieldId: updateProperties.fieldId },
};
const cardAssignment = { anyOf: [
  { type: 'object', additionalProperties: false, required: ['fieldId', 'value'], properties: updateProperties },
  copyAssignment,
] };
const cardActionSchema = { oneOf: [
  { type: 'object', additionalProperties: false, required: ['type', 'tableId'], properties: {
    type: { const: 'addRecord' }, tableId: updateProperties.fieldId,
    updates: { type: 'array', maxItems: maxUpdates, items: cardAssignment },
  } },
  { type: 'object', additionalProperties: false, required: ['type', 'updates'], properties: {
    type: { const: 'updateRecord' }, updates: { type: 'array', minItems: 1, maxItems: maxUpdates, items: cardAssignment },
  } },
] };
const cardCaptionSchema = { type: 'string', minLength: 1, maxLength: SMART_WPS_MESSAGE_LIMITS.label };
export const SMART_WPS_MESSAGE_ACTION_SCHEMA = { ...smartWpsMessageBaseSchema, properties: {
  ...smartWpsMessageBaseSchema.properties,
  interactions: { type: 'array', minItems: 1, maxItems: SMART_WPS_MESSAGE_LIMITS.interactions, items: {
    type: 'object', additionalProperties: false, required: ['label', 'afterLabel', 'action'], properties: {
      label: cardCaptionSchema, afterLabel: cardCaptionSchema, action: cardActionSchema,
    },
  } },
}, if: { required: ['interactions'] }, then: { properties: {
  recipient: { properties: { type: { const: 'user' } } },
  links: { maxItems: 0 },
} } };
const previousStepAssignment = {
  ...copyAssignment, required: [...copyAssignment.required, 'sourceStep'],
  properties: { ...copyAssignment.properties, sourceStep: { type: 'integer', minimum: firstActionNumber, maximum: SMART_BUTTON_MAX_STEPS,
    description: '来源动作的显示序号，须早于当前动作。' } },
};
const timeAssignment = {
  type: 'object', additionalProperties: false, required: ['fieldId', 'currentTime'],
  properties: { fieldId: updateProperties.fieldId, currentTime: { const: true } },
};
const triggerActorAssignment = {
  type: 'object', additionalProperties: false, required: ['fieldId', 'triggerActor'],
  properties: { fieldId: updateProperties.fieldId, triggerActor: { const: true, description: '将点击按钮的 WPS 用户写入联系人。' } },
};
function buttonComparisonSchema(conditionRulesSchema, allowPreviousStep, allowFindResult = false) {
  const fieldOperand = {
    type: 'object', additionalProperties: false, required: ['fieldId', 'operator', 'sourceFieldId'],
    properties: { fieldId: updateProperties.fieldId, operator: { enum: dynamicOperators }, sourceFieldId: updateProperties.fieldId },
  };
  const rules = [conditionRulesSchema.items, fieldOperand];
  if (allowPreviousStep) rules.push({
    ...fieldOperand, required: [...fieldOperand.required, 'sourceStep'],
    properties: { ...fieldOperand.properties, sourceStep: previousStepAssignment.properties.sourceStep },
  });
  if (allowPreviousStep && allowFindResult) rules.push({
    type:'object', additionalProperties:false, required:['findStep', 'operator'], properties:{
      findStep:{ ...previousStepAssignment.properties.sourceStep, description:'此前主流程中查找内容动作的序号。' },
      operator:{ enum:['empty', 'notEmpty'] },
    },
  });
  return { ...conditionRulesSchema, minItems:1, items:{ anyOf:rules } };
}

function leafActionSchemas(conditionRulesSchema, allowPreviousStep = false) {
  const dynamic = [copyAssignment, timeAssignment, triggerActorAssignment];
  if (allowPreviousStep) dynamic.push(previousStepAssignment);
  const linkSource = {
    type: 'object', additionalProperties: false, required: ['sourceFieldId'], properties: {
      sourceFieldId: updateProperties.fieldId, sourcePart: { enum: ['address', 'label'] },
      ...(allowPreviousStep ? { sourceStep: previousStepAssignment.properties.sourceStep } : {}),
    },
  };
  const linkPart = minLength => ({ anyOf: [linkSource, {
    type: 'object', additionalProperties: false, required: ['value'],
    properties: { value: { type: 'string', minLength, maxLength: SMART_HYPERLINK_TEXT_MAX } },
  }] });
  const linkAssignment = {
    type: 'object', additionalProperties: false, required: ['fieldId', 'hyperlink'], properties: {
      fieldId: updateProperties.fieldId, hyperlink: { type: 'object', additionalProperties: false, required: ['label', 'address'],
        properties: { label: linkPart(0), address: linkPart(1) } },
    },
  };
  const contactActor = { type: 'object', additionalProperties: false, required: ['triggerActor'], properties: { triggerActor: { const: true } } };
  const contactField = {
    type: 'object', additionalProperties: false, required: ['sourceFieldId'], properties: {
      sourceFieldId: updateProperties.fieldId,
      ...(allowPreviousStep ? { sourceStep: previousStepAssignment.properties.sourceStep } : {}),
    },
  };
  const contactAssignment = {
    type: 'object', additionalProperties: false, required: ['fieldId', 'contactSources'], properties: {
      fieldId: updateProperties.fieldId, contactSources: {
        type: 'array', minItems: 1, maxItems: 2, items: { anyOf: [contactActor, contactField] },
        contains: contactField, maxContains: 1,
      },
    },
  };
  const literal = { type: 'object', additionalProperties: false, required: ['fieldId', 'value'], properties: updateProperties };
  const textAssignment = {
    type:'object', additionalProperties:false, required:['fieldId', 'textParts'], properties:{
      fieldId:updateProperties.fieldId,
      textParts:{ type:'array', minItems:1, maxItems:SMART_BUTTON_TEXT_PART_LIMIT, contains:contactField, items:{ anyOf:[
        { type:'object', additionalProperties:false, required:['value'], properties:{ value:{ type:'string', maxLength:buttonTextLimit } } },
        contactField,
      ] } },
    },
  };
  const assignments = { type:'array', maxItems:maxUpdates, items:{ anyOf:[literal, ...dynamic, textAssignment] } };
  const updateDynamic = [...dynamic, linkAssignment, contactAssignment, textAssignment];
  const updateAssignments = { ...assignments, minItems: 1, items: { anyOf: [literal, ...updateDynamic] } };
  const allScope = { type: 'object', additionalProperties: false, required: ['type'], properties: { type: { const: 'all' } } };
  const scope = [
    allScope,
    { type: 'object', additionalProperties: false, required: ['type', 'conditions'], properties: {
      type: { const: 'matching' },
      conditions: { ...buttonComparisonSchema(conditionRulesSchema, allowPreviousStep), description: '目标表中选入的记录须同时满足的条件。' },
    } },
  ];
  const previousScope = { type: 'object', additionalProperties: false, required: ['type', 'sourceStep'], properties: {
    type: { const: 'step' }, sourceStep: { ...previousStepAssignment.properties.sourceStep, description: '须输出目标表中的记录。' },
  } };
  if (allowPreviousStep) scope.push(previousScope);
  const trigger = { type: 'object', additionalProperties: false, required: ['type'],
    properties: { type: { const: 'trigger', description: '查找触发记录时须使用按钮所在的数据表。' } } };
  const deleteTrigger = { ...trigger, properties: { type: { const: 'trigger', description: '删除触发记录时须使用按钮所在的数据表。' } } };
  const styles = { type: 'array', minItems: 1, maxItems: maxUpdates, items: {
    type: 'object', additionalProperties: false, required: ['fieldId'], minProperties: 2,
    properties: { fieldId: updateProperties.fieldId,
      textColor: { anyOf: [cellColorSchema, { type: 'null' }] },
      fillColor: { anyOf: [cellColorSchema, { type: 'null' }] } },
  } };
  return [{
    type: 'object', additionalProperties: false, required: ['type', 'fieldId', 'value'], properties: {
      type: { const: 'updateRecord' }, ...updateProperties,
    },
  }, {
    type: 'object', additionalProperties: false, required: ['type', 'tableId', 'scope', 'updates'], properties: {
      type: { const: 'updateRecord' }, tableId: updateProperties.fieldId, scope: { anyOf: scope }, updates: updateAssignments,
    },
  }, {
    type: 'object', additionalProperties: false, required: ['type', 'updates'], properties: {
      type: { const: 'updateRecord' },
      updates: { ...updateAssignments, if: { maxItems: 1 }, then: { items: { anyOf: updateDynamic } } },
    },
  }, {
    type: 'object', additionalProperties: false, required: ['type', 'styles'], properties: { type: { const: 'updateRecord' }, styles },
  }, {
    type: 'object', additionalProperties: false, required: ['type', 'tableId', 'scope', 'styles'], properties: {
      type: { const: 'updateRecord' }, tableId: updateProperties.fieldId, scope: { anyOf: scope }, styles,
    },
  }, {
    type: 'object', additionalProperties: false, required: ['type', 'tableId', 'updates'], properties: {
      type: { const: 'addRecord' }, tableId: updateProperties.fieldId, updates: assignments,
      count: { type: 'integer', minimum: 1, maximum: SMART_BUTTON_ADD_MAX, default: 1 },
      position: { enum: ['first', 'last'], default: 'last' },
    },
    if: { required: ['count'], properties: { count: { minimum: 2 } } },
    then: { properties: { updates: { items: { not:{ anyOf:[
      { required:['sourceStep'] },
      { required:['textParts'], properties:{ textParts:{ contains:{ required:['sourceStep'] } } } },
    ] } } } } },
  }, {
    type: 'object', additionalProperties: false, required: ['type', 'tableId', 'scope', 'fieldIds', 'onEmpty'], properties: {
      type: { const: 'findRecords' }, tableId: updateProperties.fieldId, scope: { anyOf: [...scope, trigger] },
      fieldIds: { type: 'array', minItems: 1, maxItems: maxUpdates, uniqueItems: true, items: updateProperties.fieldId },
      onEmpty: { enum: ['continue', 'stop'] },
    },
  }, {
    type: 'object', additionalProperties: false, required: ['type', 'tableId', 'scope'], properties: {
      type: { const: 'deleteRecord' }, tableId: updateProperties.fieldId,
      scope: { anyOf: [...scope, deleteTrigger] },
    },
  }, {
    type: 'object', additionalProperties: false, required: ['type', 'text'], properties: {
      type: { const: 'showGlobalPrompt' },
      text: { type: 'string', maxLength: SMART_BUTTON_PROMPT_MAX, pattern: globalPromptTextPattern.source },
      conditions: conditionRulesSchema,
    },
  }, {
    type:'object', additionalProperties:false, required:['type','seconds'],
    properties:{ type:{ const:'delay' }, seconds:{ type:'integer', minimum:1, maximum:SMART_BUTTON_DELAY_MAX_SECONDS } },
  }];
}

export function createSmartButtonSettingsSchema(conditionRulesSchema, triggerRulesSchema = conditionRulesSchema) {
  const leaves = [...leafActionSchemas(conditionRulesSchema), SMART_WPS_MESSAGE_ACTION_SCHEMA];
  const laterLeaves = [...leafActionSchemas(conditionRulesSchema, true), SMART_WPS_MESSAGE_ACTION_SCHEMA];
  const branch = allowPreviousStep => ({
    type:'object', additionalProperties:false, required:['type', 'branches'], properties:{
      type:{ const:'branch' }, branches:{ type:'array', minItems:1, maxItems:SMART_BUTTON_MAX_STEPS, items:{
        type:'object', additionalProperties:false, required:['title', 'conditions', 'steps'], properties:{
          title:{ type:'string', minLength:1, maxLength:SMART_BUTTON_LABEL_MAX },
          conditions:buttonComparisonSchema(conditionRulesSchema, allowPreviousStep, true),
          steps:{ type:'array', maxItems:SMART_BUTTON_MAX_STEPS - 1, items:{ anyOf:laterLeaves } },
        },
      } },
    },
  });
  const firstActions = [...leaves, branch(false)];
  const laterActions = [...laterLeaves, branch(true)];
  const printType = { const: 'printRecord' };
  const printAction = { type: 'object', additionalProperties: false, required: ['type', 'templateId'], properties: {
    type: printType, templateId: { type: 'string', pattern: idPattern.source, description: '按钮所在数据表的打印模板标识。' },
  } };
  const linkAction = { type: 'object', additionalProperties: false, required: ['type', 'url'], properties: {
    type: { const: 'openLink' }, url: { type: 'string', minLength: 1, maxLength: SMART_BUTTON_LINK_LIMIT },
  } };
  const formAction = { type: 'object', additionalProperties: false, required: ['type', 'viewId'], properties: {
    type: { const: 'openForm' }, viewId: { type: 'string', pattern: idPattern.source },
    tableId: { type: 'string', pattern: idPattern.source, description: 'For a form in another data table in the same resource. Omit to use the button’s data table.' },
    published: { type: 'boolean', description: 'Resolve the active published form at click time.' },
  } };
  return {
    type: 'object', additionalProperties: false, required: ['label', 'color', 'successMessage', 'action'], properties: {
      label: { type: 'string', minLength: 1, maxLength: SMART_BUTTON_LABEL_MAX },
      color: { enum: Object.keys(SMART_BUTTON_COLORS) },
      icon: { enum: Object.keys(SMART_BUTTON_ICONS) },
      enabled: { const: false },
      successMessage: { type: 'string', maxLength: SMART_BUTTON_MESSAGE_MAX },
      conditions: { ...triggerRulesSchema, description: '点击按钮时对当前记录检查的执行条件。' },
      conditionMode: { enum: ['and', 'or'], default: 'and', description: 'and 要求满足所有条件，or 要求满足任一条件。只有两条或更多触发条件时才保留 or。' },
      action: { anyOf: [{ type: 'null' }, ...firstActions, printAction, linkAction, formAction,
        SMART_AIR_SCRIPT_ACTION_SCHEMA, {
        type: 'object', additionalProperties: false, required: ['type', 'steps'], properties: {
          type: { const: 'sequence' }, steps: { type: 'array', minItems: 2, maxItems: SMART_BUTTON_MAX_STEPS,
            prefixItems: [{ anyOf: firstActions }], items: { anyOf:laterActions } },
        },
      }, SMART_AIR_SCRIPT_SEQUENCE_SCHEMA] },
    },
    allOf: [{
      if: { properties: { action: { type: 'object', properties: { type: printType } } } },
      then: { properties: { successMessage: { const: '' }, conditions: { maxItems: 0 } } },
    }, {
      if: { properties: { action: { type: 'object', properties: { type: { enum: ['openLink', 'openForm', 'runAirScript'] } } } } },
      then: { properties: { conditions: { maxItems: 0 } } },
    }, {
      if: { properties: { action: SMART_AIR_SCRIPT_SEQUENCE_SCHEMA } },
      then: { properties: { conditions: { maxItems:0 } } },
    }],
  };
}
