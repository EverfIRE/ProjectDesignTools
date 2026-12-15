export const SMART_PERSON_INFO_PARTS = Object.freeze({
  department: '部门', manager: '直属领导', email: '企业邮箱', employeeId: '工号',
});

const parts = Object.keys(SMART_PERSON_INFO_PARTS);
const fieldId = /^[A-Za-z0-9_-]{1,64}$/;
const reservedIds = new Set(['__proto__', 'prototype', 'constructor']);
const wpsContactId = /^wps:[a-f0-9]{64}$/;
const validPart = value => typeof value === 'string' && Object.hasOwn(SMART_PERSON_INFO_PARTS, value);

function hasShape(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
    && Reflect.ownKeys(value).length === keys.length
    && keys.every(key => Object.hasOwn(Object.getOwnPropertyDescriptor(value, key) ?? {}, 'value'));
}

export function isSmartPersonInfoSource(field) {
  return field?.type === 'createdBy' || field?.type === 'contact' && field.multipleContacts === false;
}

export function normalizeSmartPersonInfoSettings(value) {
  if (!hasShape(value, ['parts']) || !Array.isArray(value.parts) || value.parts.length > parts.length
      || Array.from(value.parts).some(part => !validPart(part))) throw Error('人员信息扩展选项无效');
  const selected = new Set(value.parts);
  if (selected.size !== value.parts.length) throw Error('人员信息扩展选项不能重复');
  return { parts: parts.filter(part => selected.has(part)) };
}

export function normalizeSmartPersonInfoOutputSettings(value) {
  if (!hasShape(value, ['sourceFieldId', 'part']) || !validPart(value.part)
      || typeof value.sourceFieldId !== 'string' || !fieldId.test(value.sourceFieldId) || reservedIds.has(value.sourceFieldId)) {
    throw Error('人员信息扩展列的来源或信息类型无效');
  }
  return { sourceFieldId: value.sourceFieldId, part: value.part };
}

/** Display names and legacy untyped metadata are not directory identities. */
export function smartPersonInfoContactId(sourceField, record) {
  if (!isSmartPersonInfoSource(sourceField)) return undefined;
  const contacts = record?.values?.[sourceField.id];
  const person = sourceField.type === 'createdBy' ? record?.createdBy
    : Array.isArray(contacts) && contacts.length === 1 ? contacts[0] : undefined;
  return typeof person?.id === 'string' && wpsContactId.test(person.id) ? person.id : undefined;
}

export const SMART_PERSON_INFO_SETTINGS_SCHEMA = {
  type: ['object', 'null'], additionalProperties: false, required: ['parts'],
  properties: { parts: { type: 'array', maxItems: parts.length, uniqueItems: true, items: { enum: parts } } },
};

export const SMART_PERSON_INFO_OUTPUT_SETTINGS_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['sourceFieldId', 'part'],
  properties: { sourceFieldId: { type: 'string', pattern: fieldId.source }, part: { enum: parts } },
};
