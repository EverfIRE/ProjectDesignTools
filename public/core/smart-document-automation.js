import { isSmartDocumentDate, smartDateParts } from './smart-document-temporal.js';

export const SMART_AUTOMATION_TRIGGERS = Object.freeze({
  checked: '状态打勾时通知联系人',
  updated: '内容变更时通知联系人',
  dueDate: '到期时通知联系人',
});

export const SMART_AUTOMATION_PROJECT_INBOX = 'project';

const automationKeys = ['trigger', 'triggerFieldId', 'triggerFieldIds', 'contactFieldId', 'contactFieldIds',
  'enabled', 'executeTime', 'offsetSeconds', 'offsetMonths', 'conditions'];
const idPattern = /^(?!(?:__proto__|prototype|constructor)$)[A-Za-z0-9_-]{1,64}$/;
const lastSecondOfDay = 86399;
export const SMART_AUTOMATION_OFFSET_LIMIT = 365 * 86400;
export const SMART_AUTOMATION_MONTH_LIMIT = 3;
const maxSelectedFields = 100;
const isFieldId = value => typeof value === 'string' && idPattern.test(value);

export function canTriggerSmartAutomation(field, trigger, automationFieldId) {
  if (!field || field.id === automationFieldId) return false;
  if (trigger === 'checked') return field.type === 'checkbox';
  if (trigger === 'dueDate') return field.type === 'date';
  return trigger === 'updated';
}

export function normalizeSmartAutomationSettings(value, path) {
  if (!value || typeof value !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(value))
    || Object.keys(value).some(key => !automationKeys.includes(key))) {
    throw Error(`${path}: 自动任务须设置任务类型、触发字段和通知联系人字段`);
  }
  const { trigger, triggerFieldId, contactFieldId, enabled, executeTime, offsetSeconds, offsetMonths, conditions } = value;
  if (typeof trigger !== 'string' || !Object.hasOwn(SMART_AUTOMATION_TRIGGERS, trigger)
    || !isFieldId(triggerFieldId) || (Object.hasOwn(value, 'contactFieldId') && !isFieldId(contactFieldId))) {
    throw Error(`${path}: 自动任务类型、触发字段或通知联系人字段无效`);
  }
  const settings = { trigger, triggerFieldId, ...(contactFieldId ? { contactFieldId } : {}) };
  for (const [key, first] of [['triggerFieldIds', triggerFieldId], ['contactFieldIds', contactFieldId]]) {
    if (!Object.hasOwn(value, key)) continue;
    const ids = value[key];
    if (!Array.isArray(ids) || ids[0] !== first || ids.length > maxSelectedFields
      || new Set(ids).size !== ids.length || !Array.from(ids).every(isFieldId)
      || (key === 'triggerFieldIds' && trigger !== 'updated')) {
      throw Error(`${path}.${key}: 自动任务的字段列表无效`);
    }
    if (ids.length > 1) settings[key] = ids.slice();
  }
  if (Object.hasOwn(value, 'enabled')) {
    if (typeof enabled !== 'boolean') throw Error(`${path}.enabled: 自动任务的启用状态须为布尔值`);
    settings.enabled = enabled;
  }
  if (Object.hasOwn(value, 'executeTime')) {
    if (trigger !== 'dueDate' || !Number.isInteger(executeTime) || executeTime < 0 || executeTime > lastSecondOfDay) {
      throw Error(`${path}: 只有到期自动任务可设置通知时间，须为当天经过的整数秒数`);
    }
    settings.executeTime = executeTime;
  }
  if (Object.hasOwn(value, 'offsetSeconds')) {
    if (trigger !== 'dueDate' || !Number.isInteger(offsetSeconds) || Math.abs(offsetSeconds) > SMART_AUTOMATION_OFFSET_LIMIT) {
      throw Error(`${path}: 只有到期自动任务可设置偏移，须为 ±365 天范围内的整数秒数`);
    }
    if (offsetSeconds !== 0) settings.offsetSeconds = offsetSeconds;
  }
  if (Object.hasOwn(value, 'offsetMonths')) {
    if (trigger !== 'dueDate' || Object.hasOwn(value, 'offsetSeconds') || !Number.isInteger(offsetMonths)
      || Math.abs(offsetMonths) > SMART_AUTOMATION_MONTH_LIMIT) {
      throw Error(`${path}.offsetMonths: 到期自动任务的偏移须为 ±${SMART_AUTOMATION_MONTH_LIMIT} 个自然月内的整数，且不能同时设置秒数偏移`);
    }
    if (offsetMonths) settings.offsetMonths = offsetMonths;
  }
  if (Object.hasOwn(value, 'conditions')) {
    if (!['dueDate', 'updated'].includes(trigger) || !Array.isArray(conditions)) {
      throw Error(`${path}.conditions: 只有到期或内容变更自动任务可设置条件，须为数组`);
    }
    if (conditions.length) settings.conditions = conditions;
  }
  return settings;
}

export function smartAutomationScheduledDate(value, { executeTime, offsetSeconds = 0, offsetMonths = 0 }) {
  const date = smartDateParts(value);
  if (!date) return null;
  const time = executeTime === undefined ? date.time : new Date(executeTime * 1000).toISOString().slice(11, 19);
  if (!offsetSeconds && !offsetMonths) return { day: date.day, time };

  // Stored dates are Shanghai wall-clock values. Use ISO arithmetic without the host time zone.
  const shifted = new Date(`${date.day}T${time || '00:00:00'}Z`);
  if (offsetMonths) {
    const dayOfMonth = shifted.getUTCDate();
    shifted.setUTCMonth(shifted.getUTCMonth() + offsetMonths, 1);
    const lastDay = new Date(shifted);
    lastDay.setUTCMonth(lastDay.getUTCMonth() + 1, 0);
    shifted.setUTCDate(Math.min(dayOfMonth, lastDay.getUTCDate()));
  } else shifted.setTime(shifted.getTime() + offsetSeconds * 1000);
  const [day, shiftedTime] = shifted.toISOString().split('T');
  if (!isSmartDocumentDate(day)) return null;
  return { day, time: offsetMonths ? time : shiftedTime.slice(0, 8) };
}

export function validateSmartAutomationTargets(field, fieldsById) {
  const { trigger, triggerFieldId, triggerFieldIds = [triggerFieldId], contactFieldId, contactFieldIds = contactFieldId ? [contactFieldId] : [] } = field.automationSettings;
  if (triggerFieldIds.some(id => !canTriggerSmartAutomation(fieldsById.get(id), trigger, field.id))) {
    throw Error(`自动任务“${field.title}”的触发字段不存在或不适用于此任务类型，请先调整自动任务设置`);
  }
  if (contactFieldIds.some(id => fieldsById.get(id)?.type !== 'contact')) {
    throw Error(`自动任务“${field.title}”的通知联系人字段不存在或不是联系人类型，请先调整自动任务设置`);
  }
}

export function smartAutomationRecipientIds(values, { contactFieldId, contactFieldIds = contactFieldId ? [contactFieldId] : [] }) {
  const recipients = new Set();
  for (const id of contactFieldIds) for (const person of values[id] ?? []) recipients.add(person.id);
  return recipients;
}

const fieldIdSchema = { type: 'string', pattern: idPattern.source };
const fieldIdsSchema = { type: 'array', items: fieldIdSchema, minItems: 1, maxItems: maxSelectedFields, uniqueItems: true };
export function createSmartAutomationSettingsSchema(conditionRulesSchema) {
  return {
    type: 'object', additionalProperties: false, required: ['trigger', 'triggerFieldId'],
    dependentRequired: { contactFieldIds: ['contactFieldId'] },
    properties: {
      trigger: { enum: Object.keys(SMART_AUTOMATION_TRIGGERS) },
      triggerFieldId: fieldIdSchema,
      triggerFieldIds: { ...fieldIdsSchema, description: '内容变更任务监听的字段列表，第一项须与 triggerFieldId 相同。' },
      contactFieldId: { ...fieldIdSchema, description: 'WPS 登录工程中通知联系人使用的主字段。普通共享项目可省略，提醒进入项目收件箱。' },
      contactFieldIds: { ...fieldIdsSchema, description: '通知联系人字段列表，第一项须与 contactFieldId 相同。' },
      enabled: { type: 'boolean', description: '设为 true 才执行自动任务。' },
      executeTime: { type: 'integer', minimum: 0, maximum: lastSecondOfDay, description: '到期日当天经过的秒数。' },
      offsetSeconds: { type: 'integer', minimum: -SMART_AUTOMATION_OFFSET_LIMIT, maximum: SMART_AUTOMATION_OFFSET_LIMIT, description: '相对到期时间的偏移秒数。负数提前，正数推后。' },
      offsetMonths: { type: 'integer', minimum: -SMART_AUTOMATION_MONTH_LIMIT, maximum: SMART_AUTOMATION_MONTH_LIMIT, description: '相对到期日期的自然月偏移。负数提前，正数推后。' },
      conditions: { ...conditionRulesSchema, description: '到期或内容变更自动任务须同时满足的条件。' },
    },
    if: { anyOf: [{ required: ['executeTime'] }, { required: ['offsetSeconds'] }, { required: ['offsetMonths'] }] },
    then: { properties: { trigger: { const: 'dueDate' } } },
    allOf: [
      { if: { required: ['conditions'] }, then: { properties: { trigger: { enum: ['updated', 'dueDate'] } } } },
      { if: { required: ['triggerFieldIds'] }, then: { properties: { trigger: { const: 'updated' } } } },
      { not: { required: ['offsetSeconds', 'offsetMonths'] } },
    ],
  };
}
