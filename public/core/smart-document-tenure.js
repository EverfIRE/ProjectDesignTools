import { smartDateParts } from './smart-document-temporal.js';

export function formatSmartTenure(joined, today) {
  const date = smartDateParts(joined)?.day;
  if (!today || !date || date > today) return null;
  const [year, month, day] = today.split('-').map(Number);
  const [startYear, startMonth, startDay] = date.split('-').map(Number);
  const months = (year - startYear) * 12 + month - startMonth - Number(day < startDay);
  return `${Math.floor(months / 12)}年${months % 12}个月`;
}
