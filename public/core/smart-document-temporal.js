const shanghaiDateTimeFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

const relativeDayOffsets = Object.freeze({ yesterday: -1, today: 0, tomorrow: 1 });
const relativeWeekOffsets = Object.freeze({ lastWeek: -1, thisWeek: 0, nextWeek: 1 });
const relativeMonthOffsets = Object.freeze({ lastMonth: -1, thisMonth: 0, nextMonth: 1 });
const pastDayCounts = Object.freeze({ past7Days: 7, past30Days: 30 });
const recentDayCounts = Object.freeze({ last7Days: 7, last30Days: 30 });
const dayMilliseconds = 86_400_000;
export const SMART_RELATIVE_DATE_LABELS = Object.freeze({
  today: '当天', yesterday: '昨天', tomorrow: '明天',
  thisWeek: '本周（周一至周日）', lastWeek: '上周（周一至周日）', nextWeek: '下周（周一至周日）',
  thisMonth: '本月', lastMonth: '上个月', nextMonth: '下个月',
  past7Days: '过去7天内（不含今天）', past30Days: '过去30天内（不含今天）',
  last7Days: '最近7天（含今天）', last30Days: '最近30天（含今天）',
});

export function isSmartRelativeDateOperand(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 1
    && Object.hasOwn(value, 'relativeDate') && typeof value.relativeDate === 'string'
    && Object.hasOwn(SMART_RELATIVE_DATE_LABELS, value.relativeDate);
}

export function supportsSmartRelativeDateFilter(field, operator, relativeDate) {
  if (field?.type !== 'date' || !['eq', 'gt', 'gte', 'lt', 'lte'].includes(operator)) return false;
  if (relativeDate === undefined) return true;
  return typeof relativeDate === 'string' && Object.hasOwn(operator === 'eq' ? SMART_RELATIVE_DATE_LABELS : relativeDayOffsets, relativeDate);
}

export function supportsSmartDateRangeFilter(field, operator = 'between') {
  return ['date', 'createdAt', 'updatedAt'].includes(field?.type) && operator === 'between';
}

export const SMART_DATE_VALUE_PREFIX_PATTERN = /^(?!0000)\d{4}(?:-(?:0[1-9]|1[0-2])(?:-(?:0[1-9]|[12]\d|3[01])(?:T(?:[01]\d|2[0-3])(?::[0-5]\d)?)?)?)?$/;
export const SMART_DATE_VALUE_PREFIX_LENGTHS = Object.freeze([4, 7, 10, 13, 16]);

export function supportsSmartDateValueFilter(field, operator = 'dateValues') {
  return field?.type === 'date' && operator === 'dateValues';
}

export function isSmartDateValuePrefix(value) {
  return typeof value === 'string' && SMART_DATE_VALUE_PREFIX_PATTERN.test(value)
    && (value.length < 10 || isSmartDocumentDate(value.slice(0, 10)));
}

export function smartDateValueMinute(parts) {
  return `${parts.day}T${parts.time ? parts.time.slice(0, 5) : '00:00'}`;
}

export function createSmartDateValueMatcher({ dates, includeEmpty, all }) {
  if (all) return () => true;
  const selected = new Set(dates);
  return value => {
    if (value == null || value === '') return includeEmpty;
    const parts = smartDateParts(value);
    if (!parts) return false;
    const minute = smartDateValueMinute(parts);
    return SMART_DATE_VALUE_PREFIX_LENGTHS.some(length => selected.has(minute.slice(0, length)));
  };
}

export function createSmartRelativeDateMatcher(relativeDate, operator, now) {
  const instant = new Date(now);
  if (!Number.isFinite(instant.getTime()) || !supportsSmartRelativeDateFilter({ type: 'date' }, operator, relativeDate)) return () => false;
  const today = smartDateTimeInShanghai(instant).slice(0, 10);
  const monthOffset = relativeMonthOffsets[relativeDate];
  // Use UTC midnight as a numeric key for a Shanghai calendar date, independent of the host timezone.
  const dateKey = monthOffset === undefined ? day => Date.parse(`${day}T00:00:00Z`)
    : day => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7));
  const current = dateKey(today), weekOffset = relativeWeekOffsets[relativeDate];
  const pastDays = pastDayCounts[relativeDate], recentDays = recentDayCounts[relativeDate];
  let first, last;
  if (weekOffset !== undefined) {
    const daysSinceMonday = (new Date(current).getUTCDay() + 6) % 7;
    first = current + (weekOffset * 7 - daysSinceMonday) * dayMilliseconds;
    last = first + 6 * dayMilliseconds;
  } else if (pastDays !== undefined || recentDays !== undefined) {
    last = pastDays === undefined ? current : current - dayMilliseconds;
    first = last - ((pastDays ?? recentDays) - 1) * dayMilliseconds;
  } else {
    first = last = current + (monthOffset ?? relativeDayOffsets[relativeDate] * dayMilliseconds);
  }
  return value => {
    const actualDay = smartDateParts(value)?.day;
    if (!actualDay) return false;
    const actual = dateKey(actualDay);
    switch (operator) {
      case 'gt': return actual > first;
      case 'gte': return actual >= first;
      case 'lt': return actual < first;
      case 'lte': return actual <= first;
      default: return actual >= first && actual <= last;
    }
  };
}

export function isSmartDocumentDate(value) {
  if (typeof value !== 'string' || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function smartDateParts(value) {
  if (typeof value !== 'string') return null;
  const match = /^(\d{4}-\d{2}-\d{2})(?:T((?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?))?$/.exec(value);
  if (!match || !isSmartDocumentDate(match[1])) return null;
  const [, day, time = ''] = match;
  return { day, time: time.length === 5 ? `${time}:00` : time };
}

/** Subtract Shanghai wall-clock date values with millisecond arithmetic independent of host time zone. */
export function smartDateIntervalDays(start, end) {
  const first = smartDateParts(start);
  const last = smartDateParts(end);
  if (!first || !last) return null;
  const millis = ({ day, time }) => Date.parse(`${day}T${time || '00:00:00'}Z`);
  return (millis(last) - millis(first)) / 86400000;
}

export function smartDateTimeInShanghai(instant = new Date()) {
  const parts = Object.fromEntries(shanghaiDateTimeFormat.formatToParts(new Date(instant)).map(({ type, value }) => [type, value]));
  return `${parts.year.padStart(4, '0')}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
}
