import { smartTemporalRangeError } from './smart-document-temporal-range.js';
import { smartNumericRangeError } from './smart-document-numeric-range.js';
import { smartProgressRangeError } from './smart-document-progress.js';

export function smartFieldRangeIssue(field, value) {
  if (field.dateRange || field.timeRange) {
    const code = field.dateRange ? 'dateRange' : 'timeRange';
    const message = smartTemporalRangeError(field.type, field[code], value);
    return message ? { code, message } : null;
  }
  if (field.progressRange) {
    const message = smartProgressRangeError(field.progressRange, value);
    return message ? { code: 'progressRange', message } : null;
  }
  const message = smartNumericRangeError(field.numericRange, value, field.type);
  return message ? { code: 'numericRange', message } : null;
}

export function validateSmartRangeWrites(before, after) {
  for (const table of after.tables) {
    const fields = table.fields.filter(field => field.numericRange || field.dateRange || field.timeRange || field.progressRange);
    if (!fields.length) continue;
    const existing = before?.tables.find(item => item.id === table.id);
    const records = new Map((existing?.records ?? []).map(record => [record.id, record.values]));
    for (const record of table.records) for (const field of fields) {
      const value = record.values[field.id];
      if (value === records.get(record.id)?.[field.id]) continue;
      const issue = smartFieldRangeIssue(field, value);
      if (issue) throw Error(`${field.title}：${issue.message}`);
    }
  }
}
