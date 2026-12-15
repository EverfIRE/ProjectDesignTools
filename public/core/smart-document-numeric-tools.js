import { smartDateParts } from './smart-document-temporal.js';

export function calculateSmartAverageScore(values, ignoreZero = true) {
  const scores = [];
  for (const value of values) {
    // Comparison results count as an entry before WPS converts them to zero.
    if (value === '相同' || value === '不同') scores.push(0);
    else if (Number.isFinite(value) && (!ignoreZero || value !== 0)) scores.push(value);
  }
  if (!scores.length) return null;
  const total = scores.reduce((sum, value) => sum + value, 0);
  if (Number.isFinite(total)) return total / scores.length;
  // Scaling keeps the average in range when the intermediate sum overflows.
  const scale = scores.reduce((maximum, value) => Math.max(maximum, Math.abs(value)), 0);
  const scaledTotal = scores.reduce((sum, value) => sum + value / scale, 0);
  return scaledTotal / scores.length * scale;
}

export function calculateSmartGrowthRate(current, previous) {
  if (!Number.isFinite(current) || !Number.isFinite(previous) || previous === 0) return null;
  const difference = current - previous;
  const ratio = Number.isFinite(difference) ? difference / previous : current / previous - 1;
  return Number.isFinite(ratio) ? ratio : null;
}

export function projectSmartGrowthRates(records, { dateFieldId, valueFieldId }) {
  const monthByRecord = new Map();
  const firstAmountByMonth = new Map();
  for (const { id, values } of records) {
    const date = smartDateParts(values[dateFieldId]);
    if (!date) continue;
    const [year, month] = date.day.split('-').map(Number);
    const monthIndex = year * 12 + month - 1;
    monthByRecord.set(id, monthIndex);
    if (!firstAmountByMonth.has(monthIndex)) firstAmountByMonth.set(monthIndex, values[valueFieldId]);
  }
  const results = new Map();
  for (const { id, values } of records) {
    const monthIndex = monthByRecord.get(id);
    const previous = monthIndex === undefined ? null : firstAmountByMonth.get(monthIndex - 1);
    results.set(id, calculateSmartGrowthRate(values[valueFieldId] ?? 0, previous) ?? 0);
  }
  return results;
}

