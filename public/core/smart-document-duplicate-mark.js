import { smartDateParts } from './smart-document-temporal.js';

export const SMART_DUPLICATE_MARK_MODES = Object.freeze({ all: '全部标记', exceptFirst: '首条不标记', exceptLast: '末条不标记' });
const sourceExclusions = new Set(['button', 'automation', 'signature']);
const indexTypes = new Set(['date', 'createdAt', 'updatedAt', 'numbering']);

export const isSmartDuplicateMarkSource = field => !!field && !sourceExclusions.has(field.type);
export const isSmartDuplicateMarkIndex = field => indexTypes.has(field?.type);

export function smartDuplicateMarkIndexValue(record, field, numbering) {
  if (field.type === 'numbering') return numbering[field.id].assignments[record.id];
  const value = record.values[field.id];
  if (value == null) return null;
  if (field.type !== 'date') return Date.parse(value);
  const { day, time } = smartDateParts(value);
  return `${day}T${time || '00:00:00'}`;
}
