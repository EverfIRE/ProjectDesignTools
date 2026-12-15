import { SMART_NUMBERING_MAX_DIGITS } from './smart-document.js';

const maxOrdinalDigits = String(Number.MAX_SAFE_INTEGER).length;
const isOrdinal = value => Number.isSafeInteger(value) && value > 0;

/** WPS DBT parameters §12 documents number_format as an Excel-style numeric mask. */
export function readWpsAutoNumberFormat(mask) {
  if (typeof mask !== 'string' || !mask.length || mask.length > SMART_NUMBERING_MAX_DIGITS || /[^0]/.test(mask)) {
    throw Error(`自动编号格式须由 1 至 ${SMART_NUMBERING_MAX_DIGITS} 个 0 组成`);
  }
  const digits = mask.length;
  return digits === 6 || digits === 8 ? { mode: 'simple', digits }
    : { mode: 'custom', parts: [{ type: 'sequence', digits }] };
}

export function readWpsAutoNumberOrdinal(value, mask) {
  readWpsAutoNumberFormat(mask);
  // The combined GetRecords example uses a raw integer. The CreateRecord response shows padded text.
  const ordinal = typeof value === 'string' && value.length <= maxOrdinalDigits && /^[0-9]+$/.test(value)
    ? Number(value) : value;
  if (!isOrdinal(ordinal)) throw Error('自动编号须为可精确保存的正整数');
  if (typeof value === 'string' && value !== String(ordinal).padStart(mask.length, '0')) {
    throw Error('自动编号文本与字段的补零格式不一致');
  }
  return ordinal;
}

/** Keep automatic values in native numbering assignments, outside writable record values. */
export function extractWpsAutoNumbering(fields, records) {
  const sequences = fields.filter(field => field.type === 'numbering').map(field => ({
    field, last: 0, seen: new Set(), assignments: [],
  }));
  if (!sequences.length) return { records };

  const copied = records.map(record => {
    const values = { ...record.values };
    for (const sequence of sequences) {
      const { field } = sequence;
      const value = values[field.id];
      if (!Object.hasOwn(values, field.id) || !isOrdinal(value)) {
        throw Error(`字段「${field.title}」在记录 ${record.id} 中缺少可完整还原的编号`);
      }
      if (sequence.seen.has(value)) throw Error(`字段「${field.title}」含重复的自动编号`);
      sequence.seen.add(value);
      sequence.assignments.push([record.id, value]);
      sequence.last = Math.max(sequence.last, value);
      delete values[field.id];
    }
    return { ...record, values };
  });

  return {
    records: copied,
    numbering: Object.fromEntries(sequences.map(({ field, last, assignments }) => [field.id, { last, assignments: Object.fromEntries(assignments) }])),
    warning: '自动编号从快照中可见的最大编号继续递增。空表从 1 开始。快照未提供已删除记录的历史最大编号。',
  };
}
