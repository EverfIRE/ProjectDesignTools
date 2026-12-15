export const SMART_NUMERIC_RANGE_LABELS = Object.freeze({
  greaterThan: '大于', lessThan: '小于', atLeast: '大于等于', atMost: '小于等于', between: '介于',
});
export const supportsSmartNumericRange = type => ['number', 'percent', 'currency'].includes(type);
export const supportsSmartNumericViewRange = (field, operator = 'between') => operator === 'between'
  && (supportsSmartNumericRange(field?.type) || field?.type === 'rating' || field?.type === 'progress');

const comparisons = {
  greaterThan: (value, bound) => value > bound,
  lessThan: (value, bound) => value < bound,
  atLeast: (value, bound) => value >= bound,
  atMost: (value, bound) => value <= bound,
};

function shiftNumericExponent(value, shift) {
  const [digits, exponent = 0] = String(value).split(/e/i);
  return `${digits}e${Number(exponent) + shift}`;
}

export function parseSmartNumericRangeBound(type, input) {
  const value = input.trim();
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(value)) return NaN;
  return Number(type === 'percent' ? shiftNumericExponent(value, -2) : value);
}

export function formatSmartNumericRangeBound(type, value) {
  if (value == null) return '';
  if (type !== 'percent') return String(value);
  const shifted = shiftNumericExponent(value, 2);
  const readable = String(Number(shifted));
  // Shift the decimal exponent to keep the saved bound exact across reopen and submit.
  return parseSmartNumericRangeBound(type, readable) === value ? readable : shifted;
}

export function normalizeSmartNumericBounds({ min, max }) {
  if (!Number.isFinite(min) || !Number.isFinite(max)) throw Error('介于范围的下限和上限须为有效数字');
  if (min > max) throw Error('数据范围的下限不能大于上限');
  return { min, max };
}

export function normalizeSmartNumericRange(type, range) {
  if (!range || typeof range !== 'object' || Array.isArray(range) || !Object.hasOwn(range, 'kind')) throw Error('无效的数据范围设置');
  const { kind, value, min, max } = range;
  if (type === 'currency' && kind === 'positive' && Object.keys(range).length === 1) return { kind };
  if (!supportsSmartNumericRange(type) || typeof kind !== 'string' || !Object.hasOwn(SMART_NUMERIC_RANGE_LABELS, kind)) throw Error('该字段不支持此数据范围');
  const keys = kind === 'between' ? ['kind', 'min', 'max'] : ['kind', 'value'];
  if (Object.keys(range).some(key => !keys.includes(key))) throw Error('无效的数据范围设置');
  if (kind !== 'between') {
    if (!Number.isFinite(value)) throw Error('数据范围的边界须为有效数字');
    return { kind, value };
  }
  return { kind, ...normalizeSmartNumericBounds({ min, max }) };
}

export const smartNumericValueBetween = (value, { min, max }) => Number.isFinite(value) && value >= min && value <= max;

export const smartOptionalNumericValueBetween = (value, { min, max }) => (min === null && max === null)
  || (Number.isFinite(value) && (min === null || value >= min) && (max === null || value <= max));

export function smartNumericRangeError(range, value, type) {
  if (!range || value == null) return '';
  const { kind } = range;
  if (kind === 'positive') return value > 0 ? '' : '请输入大于零的数字';
  const unit = type === 'percent' ? '%' : '';
  const label = type === 'percent' ? '百分比' : '数字';
  const bound = number => formatSmartNumericRangeBound(type, number) + unit;
  if (kind === 'between') {
    return smartNumericValueBetween(value, range) ? '' : `请输入 ${bound(range.min)}–${bound(range.max)} 之间的${label}（含边界）`;
  }
  return comparisons[kind](value, range.value) ? '' : `请输入${SMART_NUMERIC_RANGE_LABELS[kind]} ${bound(range.value)} 的${label}`;
}

export const SMART_NUMERIC_RANGE_SCHEMA = { oneOf: [
  { type: 'object', additionalProperties: false, required: ['kind', 'min', 'max'],
    properties: { kind: { const: 'between' }, min: { type: 'number' }, max: { type: 'number' } } },
  { type: 'object', additionalProperties: false, required: ['kind', 'value'],
    properties: { kind: { enum: Object.keys(comparisons) }, value: { type: 'number' } } },
  { type: 'object', additionalProperties: false, required: ['kind'], properties: { kind: { const: 'positive' } } },
  { type: 'null' },
] };
