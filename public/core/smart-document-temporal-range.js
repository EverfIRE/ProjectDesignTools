import { smartDateParts } from './smart-document-temporal.js';

export const SMART_TEMPORAL_RANGE_LABELS = Object.freeze({
  after: '晚于', before: '早于', onOrBefore: '不晚于', onOrAfter: '不早于', between: '介于',
});

const temporalNames = { date: '日期', time: '时间' };
const timeBoundPattern = /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/;

function rangeBound(type, value) {
  if (type === 'date') {
    const parts = smartDateParts(value);
    if (parts) return parts.time ? `${parts.day}T${parts.time}` : parts.day;
  } else if (typeof value === 'string' && timeBoundPattern.test(value)) return value;
  const name = temporalNames[type];
  throw Error(`${name}范围的边界须为有效${name}`);
}

export function normalizeSmartTemporalRange(type, input) {
  const name = temporalNames[type];
  if (!input || typeof input !== 'object' || Array.isArray(input)
    || typeof input.kind !== 'string' || !Object.hasOwn(SMART_TEMPORAL_RANGE_LABELS, input.kind)) {
    throw Error(`无效的${name}范围设置`);
  }
  const { kind } = input;
  const keys = kind === 'between' ? ['kind', 'min', 'max'] : ['kind', 'value'];
  if (Object.keys(input).some(key => !keys.includes(key))) throw Error(`无效的${name}范围设置`);
  if (kind !== 'between') return { kind, value: rangeBound(type, input.value) };
  const min = rangeBound(type, input.min), max = rangeBound(type, input.max);
  const sharedPrecision = Math.min(min.length, max.length);
  if (min.slice(0, sharedPrecision) > max.slice(0, sharedPrecision)) throw Error(`${name}范围的下限不能晚于上限`);
  return { kind, min, max };
}

export function smartTemporalRangeError(type, range, value) {
  if (!range || value == null) return '';
  const name = temporalNames[type];
  const timestamp = type === 'date' && value.length === 10 ? `${value}T00:00:00` : value;
  const compare = bound => {
    const observed = timestamp.slice(0, bound.length);
    return observed < bound ? -1 : observed > bound ? 1 : 0;
  };
  const { kind } = range;
  if (kind === 'between') return compare(range.min) >= 0 && compare(range.max) <= 0 ? ''
    : `请输入介于 ${range.min.replace('T', ' ')} 和 ${range.max.replace('T', ' ')} 的${name}（含边界）`;
  const difference = compare(range.value);
  const valid = kind === 'after' ? difference > 0 : kind === 'before' ? difference < 0 : kind === 'onOrBefore' ? difference <= 0 : difference >= 0;
  return valid ? '' : `请输入${SMART_TEMPORAL_RANGE_LABELS[kind]} ${range.value.replace('T', ' ')} 的${name}`;
}

const temporalRangeSchema = boundary => ({ oneOf: [
  { type: 'object', additionalProperties: false, required: ['kind', 'min', 'max'],
    properties: { kind: { const: 'between' }, min: boundary, max: boundary } },
  { type: 'object', additionalProperties: false, required: ['kind', 'value'],
    properties: { kind: { enum: ['after', 'before', 'onOrBefore', 'onOrAfter'] }, value: boundary } },
  { type: 'null' },
] });
export const SMART_DATE_BOUNDARY_SCHEMA = { type: 'string', pattern: '^(?!0000)\\d{4}-\\d{2}-\\d{2}(?:T(?:[01]\\d|2[0-3]):[0-5]\\d(?::[0-5]\\d)?)?$' };
export const SMART_DATE_RANGE_SCHEMA = temporalRangeSchema(SMART_DATE_BOUNDARY_SCHEMA);
export const SMART_TIME_RANGE_SCHEMA = temporalRangeSchema({ type: 'string', pattern: timeBoundPattern.source });
