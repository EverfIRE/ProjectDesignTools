import { parseSmartNumericRangeBound } from './smart-document-numeric-range.js';

export const SMART_PROGRESS_DEFAULT_RANGE = Object.freeze({ min: 0, max: 100 });

export function parseSmartProgressValue(input) {
  if (input == null || input === '') return null;
  if (typeof input === 'number') return input;
  if (typeof input !== 'string') return NaN;
  return parseSmartNumericRangeBound('progress', input.trim().replace(/%$/, ''));
}

export function normalizeSmartProgressRange(range) {
  if (!range || typeof range !== 'object' || Array.isArray(range) || Object.keys(range).some(key => !['min', 'max'].includes(key))
    || !Number.isSafeInteger(range.min) || !Number.isSafeInteger(range.max)) {
    throw Error('进度数值范围的下限和上限须为有效整数');
  }
  if (range.min >= range.max) throw Error('进度数值范围的下限必须小于上限');
  return { min: range.min || 0, max: range.max || 0 };
}

export function smartProgressRangeError(range, value) {
  if (value == null || value >= range.min && value <= range.max) return '';
  return `请输入 ${range.min}%–${range.max}% 之间的进度`;
}

export function smartProgressFill({ min, max }, value) {
  if (value == null || value <= min) return 0;
  if (value >= max) return 100;
  if (min === 0 && max === 100) return value;
  return (value - min) / (max - min) * 100;
}

const bound = { type: 'integer', minimum: Number.MIN_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER };
export const SMART_PROGRESS_RANGE_SCHEMA = { anyOf: [
  { type: 'null' },
  { type: 'object', additionalProperties: false, required: ['min', 'max'], properties: { min: bound, max: bound } },
] };
