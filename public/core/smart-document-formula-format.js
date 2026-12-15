import { smartDateParts, smartDateTimeInShanghai } from './smart-document-temporal.js';
import { formatSmartChineseNumber } from './smart-document-chinese-number.js';
import { SMART_FORMULA_NUM, SmartFormulaCalculationError } from './smart-document-formula-error.js';
import { formatSmartFormulaFixed, parseSmartFormulaNumberValue } from './smart-document-formula-text.js';
import { countSmartWorkdays, shiftSmartWorkday } from './smart-document-workdays.js';

export const SMART_FORMULA_DATE_PATTERNS = Object.freeze({
  'YYYY/MM/DD': '年/月/日', 'YYYY-MM-DD': '年-月-日', 'MM-DD': '月-日', dddd: '星期',
  'YYYY-MM-DD dddd': '年-月-日 星期', 'MM-DD dddd': '月-日 星期',
  'YYYY-MM-DD HH:mm': '年-月-日 时分', 'YYYY-MM-DD HH:mm:ss': '年-月-日 时间',
  'YYYY/MM/DD HH:mm': '年/月/日 时分', 'YYYY/MM/DD HH:mm:ss': '年/月/日 时间',
});
const elapsedTimePatterns = ['[h]:mm', '[h]:mm:ss'];
export const SMART_FORMULA_TIME_PATTERNS = Object.freeze(['HH:mm', 'HH:mm:ss', 'h:mm AM/PM', 'h:mm:ss AM/PM', ...elapsedTimePatterns]);
export const SMART_FORMULA_CURRENCIES = Object.freeze({ CNY: '¥', JPY: '¥', USD: '$', EUR: '€', GBP: '£' });
export const SMART_FORMULA_PERCENT_PRECISIONS = Object.freeze([0, 1, 2]);
const fieldsByKind = {
  number: { decimalPlaces: [0, 1, 2, 3, 4], useGrouping: [false, true] },
  date: { pattern: Object.keys(SMART_FORMULA_DATE_PATTERNS) },
  time: { pattern: SMART_FORMULA_TIME_PATTERNS },
  percent: { decimalPlaces: SMART_FORMULA_PERCENT_PRECISIONS, showProgress: [false, true] },
  currency: { code: Object.keys(SMART_FORMULA_CURRENCIES), decimalPlaces: [0, 1, 2, 3], useGrouping: [false, true] },
};

export const SMART_FORMULA_RESULT_FORMAT_SCHEMA = { anyOf: [{ type: 'null' }, ...Object.entries(fieldsByKind).map(([kind, fields]) => ({
  type: 'object', additionalProperties: false, required: ['kind', ...Object.keys(fields)], properties: {
    kind: { const: kind }, ...Object.fromEntries(Object.entries(fields).map(([key, options]) => [key, { enum: options }])),
  },
  ...(kind === 'number' ? { if: { properties: { useGrouping: { const: true } } }, then: { properties: { decimalPlaces: { enum: [0, 2] } } } } : {}),
}))] };

export function normalizeSmartFormulaResultFormat(input, path) {
  const kind = input?.kind;
  if (!input || typeof input !== 'object' || Array.isArray(input) || typeof kind !== 'string' || !Object.hasOwn(fieldsByKind, kind)) throw Error(`${path}: 不支持的公式结果格式`);
  const fields = fieldsByKind[kind];
  for (const key of Object.keys(input)) if (key !== 'kind' && !Object.hasOwn(fields, key)) throw Error(`${path}: 不支持的设置 ${key}`);
  const result = { kind };
  for (const [key, options] of Object.entries(fields)) {
    if (!options.includes(input[key])) throw Error(`${path}.${key}: 不支持的公式结果设置`);
    result[key] = input[key];
  }
  if (kind === 'number' && result.useGrouping && ![0, 2].includes(result.decimalPlaces)) throw Error(`${path}: 千分位数值须选择整数或两位小数`);
  return result;
}

const numberFormatters = new Map();
export function formatSmartNumber(value, { decimalPlaces, useGrouping }, style = 'decimal') {
  const key = `${style}:${decimalPlaces}:${useGrouping}`;
  let formatter = numberFormatters.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat('zh-CN', {
      minimumFractionDigits: decimalPlaces, maximumFractionDigits: decimalPlaces, useGrouping, style,
    });
    numberFormatters.set(key, formatter);
  }
  return formatter.format(value);
}

const secondsPerDay = 86400;
const millisecondsPerDay = secondsPerDay * 1000;
const lastExcelDay = 2958465;
const excelEpoch = Date.UTC(1899, 11, 31);
const twoDigits = value => String(value).padStart(2, '0');
const weekdays = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
const clockPattern = '(?:[01]\\d|2[0-3]):[0-5]\\d(?::[0-5]\\d)?';
const strictClock = new RegExp(`^${clockPattern}$`);
const strictDateTime = new RegExp(`^((?!0000)\\d{4}-\\d{2}-\\d{2})(?:T(${clockPattern})(?:\\.\\d{1,3})?Z)?$`);
const completeClock = value => value.length === 5 ? `${value}:00` : value;

function normalizeFormulaClockText(text) {
  const input = text.trim();
  const period = /^(0?[1-9]|1[0-2]):([0-5]\d)(?::([0-5]\d))?\s*([AP]M)$/i.exec(input);
  if (!period) return input.replace(/^(\d):/, '0$1:');
  const [, hour, minute, second = '00', meridiem] = period;
  const hours = Number(hour) % 12 + (meridiem.toUpperCase() === 'PM' ? 12 : 0);
  return `${twoDigits(hours)}:${minute}:${second}`;
}

function serialParts(value, withDay, display = false) {
  const day = Math.floor(value);
  if (day < 0 || day > lastExcelDay || withDay && !display && (day === 0 || day === 60)) return;
  const seconds = Math.min(secondsPerDay - 1, Math.floor((value - day) * secondsPerDay + value * Number.EPSILON * secondsPerDay));
  const time = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map(twoDigits).join(':');
  if (!withDay) return { day: null, time };
  // Spreadsheet display uses a zero day and a fictitious leap day without creating a Gregorian date.
  const date = day === 0 ? '1900-01-00'
    : day === 60 ? '1900-02-29'
    : new Date(excelEpoch + (day > 60 ? day - 1 : day) * millisecondsPerDay).toISOString().slice(0, 10);
  return { day: date, time, ...(display && day <= 60 ? { weekdayIndex: (day + 6) % 7 } : {}) };
}

function temporalParts(value, withDay, readLocalDate = smartDateParts, formatLocalInstant = smartDateTimeInShanghai) {
  if (typeof value === 'number' && Number.isFinite(value)) return serialParts(value, withDay);
  if (typeof value !== 'string') return;
  if (!withDay && strictClock.test(value)) return { time: completeClock(value) };
  const local = readLocalDate(value);
  if (local) return local;
  if (!value.endsWith('Z')) return;
  const utc = strictDateTime.exec(value);
  if (!utc?.[2] || !readLocalDate(utc[1])) return;
  const instant = new Date(value);
  if (Number.isFinite(instant.getTime())) return readLocalDate(formatLocalInstant(instant));
}

function displayTemporalParts(value, withDay, readLocalDate, formatLocalInstant) {
  return withDay && Number.isFinite(value) ? serialParts(value, true, true)
    : temporalParts(value, withDay, readLocalDate, formatLocalInstant);
}

function displayWeekday({ day, weekdayIndex }) {
  return weekdays[weekdayIndex ?? new Date(`${day}T00:00:00Z`).getUTCDay()];
}

function formulaDateTextParts(value) {
  if (typeof value !== 'string') return;
  const text = value.trim();
  const storedDate = temporalParts(text, true);
  if (storedDate) return storedDate;
  const normalized = text.replace(/^(\d{4})年(\d{1,2})月(\d{1,2})日(?=$|[T\s])/, '$1-$2-$3');
  const match = /^(\d{4})([-/])(\d{1,2})\2(\d{1,2})(?:[T\s](.+))?$/.exec(normalized);
  if (!match) return;
  const [, year, , month, date, clock] = match;
  const day = `${year}-${month.padStart(2, '0')}-${date.padStart(2, '0')}`;
  const time = clock ? normalizeFormulaClockText(clock) : '';
  if (time && !strictClock.test(time)) return;
  return smartDateParts(time ? `${day}T${time}` : day);
}

function dateTextSerial(value, name) {
  const day = formulaDateTextParts(value)?.day;
  if (!day || day < '1900-01-01') throw new SmartFormulaCalculationError(`${name} 需要 1900-01-01 至 9999-12-31 范围内的有效日期文本`);
  return smartFormulaDateSerial(...day.split('-').map(Number));
}

export function smartFormulaTime(hour, minute, second) {
  const parts = [hour, minute, second];
  if (parts.some(value => !Number.isFinite(value) || value < 0 || value > 32767)) {
    throw new SmartFormulaCalculationError('TIME 的时、分、秒须在 0 至 32767 范围内');
  }
  const [hours, minutes, seconds] = parts.map(Math.trunc);
  return ((hours * 3600 + minutes * 60 + seconds) % secondsPerDay) / secondsPerDay;
}

export function smartFormulaTimeValue(value) {
  if (typeof value !== 'string') throw new SmartFormulaCalculationError('TIMEVALUE 需要有效时间文本');
  const direct = normalizeFormulaClockText(value);
  const clock = strictClock.test(direct) ? completeClock(direct) : formulaDateTextParts(value)?.time;
  if (!clock) throw new SmartFormulaCalculationError('TIMEVALUE 需要有效时间文本');
  return smartFormulaTime(...clock.split(':').map(Number));
}

export function smartFormulaDateValue(value) {
  return dateTextSerial(value, 'DATEVALUE');
}

export function smartFormulaDays(end, start) {
  const serial = value => {
    if (typeof value !== 'number') return dateTextSerial(value, 'DAYS');
    if (!Number.isFinite(value) || !serialParts(value, true)) throw new SmartFormulaCalculationError('DAYS 需要有效的日期序列值');
    return value;
  };
  return serial(end) - serial(start);
}

function dayCountDate(value, name) {
  const parts = Number.isFinite(value) ? serialParts(value, true) : formulaDateTextParts(value);
  if (!parts?.day || parts.day < '1900-01-01') throw new SmartFormulaCalculationError(`${name} 需要 1900-01-01 至 9999-12-31 范围内的有效日期`);
  return parts.day;
}

function thirtyDayMonthDifference(start, end, { european = false, adjustFebruary = false } = {}) {
  const [startYear, startMonth, startDay] = start.split('-').map(Number);
  const [endYear, endMonth, endDay] = end.split('-').map(Number);
  let first = Math.min(startDay, 30);
  // On the synthetic 30-day calendar, an unchanged day 31 is day 1 of the next month.
  let last = endDay === 31 && (european || first === 30) ? 30 : endDay;
  // The February adjustment belongs to OpenFormula YEARFRAC basis 0, after the day-31 rule.
  if (adjustFebruary && startMonth === 2 && startDay === new Date(Date.UTC(startYear, 2, 0)).getUTCDate()) {
    first = 30;
    if (endMonth === 2 && endDay === new Date(Date.UTC(endYear, 2, 0)).getUTCDate()) last = 30;
  }
  return (endYear - startYear) * 360 + (endMonth - startMonth) * 30 + last - first;
}

export function smartFormulaDays360(start, end, method = false) {
  if (![false, true, 0, 1].includes(method)) throw new SmartFormulaCalculationError('DAYS360 的计数方法须为 FALSE 或 TRUE');
  const first = dayCountDate(start, 'DAYS360'), last = dayCountDate(end, 'DAYS360');
  return thirtyDayMonthDifference(first, last, { european: Boolean(method) });
}

function actualYearLength(start, end) {
  const firstYear = Number(start.slice(0, 4)), lastYear = Number(end.slice(0, 4));
  const crossesYear = firstYear !== lastYear;
  // OpenFormula 4.11.7.7 uses the mean year length for spans longer than one calendar year.
  if (lastYear > firstYear + 1 || crossesYear && end.slice(5) > start.slice(5)) {
    const yearCount = lastYear - firstYear + 1;
    return (Date.UTC(lastYear + 1, 0, 1) - Date.UTC(firstYear, 0, 1)) / millisecondsPerDay / yearCount;
  }
  for (const year of [firstYear, lastYear]) {
    if (new Date(Date.UTC(year, 1, 29)).getUTCMonth() !== 1) continue;
    const leapDay = `${year}-02-29`;
    if (crossesYear && year === firstYear || start <= leapDay && leapDay <= end) return 366;
  }
  return 365;
}

export function smartFormulaYearFrac(start, end, basis = 0) {
  const method = Number.isFinite(basis) ? Math.trunc(basis) : NaN;
  if (![0, 1, 2, 3, 4].includes(method)) throw new SmartFormulaCalculationError('YEARFRAC 的计数基准须在 0 至 4 范围内');
  const [first, last] = [dayCountDate(start, 'YEARFRAC'), dayCountDate(end, 'YEARFRAC')].sort();
  if (first === last) return 0;
  if (method === 0 || method === 4) {
    return thirtyDayMonthDifference(first, last, { european: method === 4, adjustFebruary: method === 0 }) / 360;
  }
  const days = (Date.parse(last) - Date.parse(first)) / millisecondsPerDay;
  const yearLength = method === 1 ? actualYearLength(first, last) : method === 2 ? 360 : 365;
  return days / yearLength;
}

export function smartFormulaLocalDate(value) {
  const parts = temporalParts(value, true);
  if (parts) return parts.time ? `${parts.day}T${parts.time}` : parts.day;
}

export function supportsSmartFormulaDateOperand(field, operator) {
  return field?.type === 'formula' && field.formulaResultFormat?.kind === 'date'
    && ['eq', 'ne', 'gt', 'gte', 'lt', 'lte'].includes(operator);
}

function formulaHolidayDates(name, holidays) {
  return holidays.map(holiday => {
    const date = temporalParts(holiday, true)?.day;
    if (!date || date < '1900-01-01') throw new SmartFormulaCalculationError(name + ' 中的假期需要有效日期');
    return date;
  });
}

export function smartFormulaWorkdays(name, start, end, holidays, countCalendarWorkdays) {
  const first = temporalParts(start, true)?.day;
  const last = temporalParts(end, true)?.day;
  if (!first || !last) throw new SmartFormulaCalculationError(name + ' 需要两个有效日期');
  if (countCalendarWorkdays) return countCalendarWorkdays(first, last);
  return countSmartWorkdays(first, last, holidays && formulaHolidayDates(name, holidays));
}

export function smartFormulaWorkday(name, value, days, weekend, holidays) {
  const start = temporalParts(value, true)?.day;
  if (!start) throw new SmartFormulaCalculationError(name + ' 需要有效的开始日期');
  let weekdaysOff;
  if (weekend == null) weekend = 1;
  if (typeof weekend === 'string' && /^[01]{7}$/.test(weekend) && weekend.includes('0')) {
    weekdaysOff = [...weekend].map(day => day === '1');
  } else if (Number.isInteger(weekend) && weekend >= 1 && weekend <= 7) {
    const firstOff = (weekend + 4) % 7;
    weekdaysOff = Array.from({ length: 7 }, (_, day) => day === firstOff || day === (firstOff + 1) % 7);
  } else if (Number.isInteger(weekend) && weekend >= 11 && weekend <= 17) {
    weekdaysOff = Array.from({ length: 7 }, (_, day) => day === (weekend + 2) % 7);
  } else {
    throw new SmartFormulaCalculationError(name + ' 的周末参数须为有效编号或七位 0/1 文本，并至少保留一个工作日');
  }
  const result = shiftSmartWorkday(start, Math.trunc(days), weekdaysOff, formulaHolidayDates(name, holidays));
  if (!result) throw new SmartFormulaCalculationError(name + ' 的结果超出日期范围');
  return smartFormulaDateSerial(...result.split('-').map(Number));
}

export function smartFormulaWeekday(value, mode = 1) {
  const day = temporalParts(value, true)?.day;
  if (!day) throw new SmartFormulaCalculationError('WEEKDAY 需要有效日期');
  const weekday = new Date(day).getUTCDay();
  if (mode === 1) return weekday + 1;
  if (mode === 2 || mode === 3) return (weekday + 6) % 7 + (mode === 2 ? 1 : 0);
  if (Number.isInteger(mode) && mode >= 11 && mode <= 17) return (weekday + 17 - mode) % 7 + 1;
  throw new SmartFormulaCalculationError('WEEKDAY 的返回类型须为 1、2、3 或 11–17');
}

export function smartFormulaWeekNumber(value, mode = 1) {
  const day = temporalParts(value, true)?.day;
  if (!day) throw new SmartFormulaCalculationError('WEEKNUM 需要有效日期');
  if (mode !== 1 && mode !== 2) throw new SmartFormulaCalculationError('WEEKNUM 的返回类型须为 1 或 2');
  const startOfYear = new Date(`${day.slice(0, 4)}-01-01`);
  const elapsedDays = (Date.parse(day) - startOfYear.getTime()) / millisecondsPerDay;
  const firstWeekOffset = (startOfYear.getUTCDay() + (mode === 2 ? 6 : 0)) % 7;
  return Math.floor((elapsedDays + firstWeekOffset) / 7) + 1;
}

export function smartFormulaDateDifference(start, end, unit) {
  const first = temporalParts(start, true)?.day;
  const last = temporalParts(end, true)?.day;
  if (!first || !last) throw new SmartFormulaCalculationError('DATEDIF 需要两个有效日期');
  if (first > last) {
    const difference = smartFormulaDateDifference(last, first, unit);
    return difference === 0 ? 0 : -difference;
  }
  const measure = typeof unit === 'string' ? unit.toUpperCase() : '';
  if (measure === 'D') return (Date.parse(last) - Date.parse(first)) / millisecondsPerDay;
  const [firstYear, firstMonth, firstDay] = first.split('-').map(Number);
  const [lastYear, lastMonth, lastDay] = last.split('-').map(Number);
  const dayDelta = lastDay - firstDay;
  if (measure === 'MD') {
    if (dayDelta >= 0) return dayDelta;
    const endMonth = new Date(`${last.slice(0, 7)}-01T00:00:00Z`);
    endMonth.setUTCDate(0);
    return dayDelta + endMonth.getUTCDate();
  }
  if (measure === 'YD') {
    // First align the start to its month's first day and apply the same shift to the end.
    // Then move the shifted end into the first yearly cycle, preserving its month and day.
    const dayShift = (firstDay - 1) * millisecondsPerDay;
    const startMonth = Date.parse(first) - dayShift;
    const shiftedEnd = new Date(Date.parse(last) - dayShift);
    const yearOffset = Number(shiftedEnd.getUTCMonth() + 1 < firstMonth);
    shiftedEnd.setUTCFullYear(firstYear + yearOffset);
    return (shiftedEnd - startMonth) / millisecondsPerDay;
  }
  const months = (lastYear - firstYear) * 12 + lastMonth - firstMonth - Number(dayDelta < 0);
  if (measure === 'M') return months;
  if (measure === 'Y') return Math.floor(months / 12);
  if (measure === 'YM') return months % 12;
  throw new SmartFormulaCalculationError('DATEDIF 的单位须为 Y、M、D、YM、MD 或 YD', SMART_FORMULA_NUM);
}

export function smartFormulaMonthOffset(name, value, months) {
  const slashDate = typeof value === 'string' && /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(value.trim());
  const dateText = slashDate ? slashDate.slice(1).map(part => part.padStart(2, '0')).join('-') : value;
  const start = temporalParts(dateText, true)?.day;
  if (!start || start < '1900-01-01') throw new SmartFormulaCalculationError(name + ' 需要有效的开始日期');
  const [year, month, day] = start.split('-').map(Number);
  const monthIndex = year * 12 + month - 1 + Math.trunc(months);
  const targetYear = Math.floor(monthIndex / 12);
  if (targetYear < 1900 || targetYear > 9999) throw new SmartFormulaCalculationError(name + ' 的结果超出日期范围');
  const targetMonth = monthIndex % 12 + 1;
  const lastDay = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
  return smartFormulaDateSerial(targetYear, targetMonth, name === 'EOMONTH' ? lastDay : Math.min(day, lastDay));
}

export function smartFormulaDateSerial(year, month, day) {
  if (![year, month, day].every(Number.isSafeInteger)) throw new SmartFormulaCalculationError('DATE 的年、月、日须为安全整数');
  if (year < 0 || year > 9999) throw new SmartFormulaCalculationError('DATE 的年份须在 0 至 9999 范围内');
  const calendarYear = year < 1900 ? year + 1900 : year;
  const dayOffset = (Date.UTC(calendarYear, month - 1, day) - excelEpoch) / millisecondsPerDay;
  // Leave serial 60 unused, consistently with reading the 1900 date system.
  const serial = dayOffset >= 60 ? dayOffset + 1 : dayOffset;
  if (!Number.isInteger(serial) || serial < 1 || serial > lastExcelDay) {
    throw new SmartFormulaCalculationError('DATE 的结果超出 1900-01-01 至 9999-12-31 范围');
  }
  return serial;
}

const plainDecimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
const decoratedDecimal = /^([+-]?)([$¥￥€£]?)(\d{1,3}(?:,\d{3})+(?:\.\d*)?|(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)(%?)$/i;

export function smartFormulaDecimalText(value) {
  if (typeof value !== 'string') return;
  const text = value.trim();
  if (!plainDecimal.test(text)) return;
  const number = Number(text);
  return Number.isFinite(number) ? number : undefined;
}

export function smartFormulaValue(value, { allowUtcTimestamp = false } = {}) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const text = value.trim();
    const decimal = smartFormulaDecimalText(text);
    if (decimal !== undefined) return decimal;
    const decorated = decoratedDecimal.exec(text);
    if (decorated) {
      const [, sign, currency, digits, percent] = decorated;
      const number = Number(sign + digits.replaceAll(',', ''));
      if (Number.isFinite(number) && !(currency && percent)) return percent ? number / 100 : number;
    }
    const temporal = strictClock.test(text) ? { time: completeClock(text) }
      : (allowUtcTimestamp ? temporalParts(text, true) : smartDateParts(text));
    if (temporal && (!temporal.day || temporal.day >= '1900-01-01')) {
      const date = temporal.day ? smartFormulaDateSerial(...temporal.day.split('-').map(Number)) : 0;
      const [hours = 0, minutes = 0, seconds = 0] = temporal.time ? temporal.time.split(':').map(Number) : [];
      return date + (hours * 3600 + minutes * 60 + seconds) / secondsPerDay;
    }
  }
  throw new SmartFormulaCalculationError('VALUE 无法将此内容转换为数值');
}

const datePartIndexes = { YEAR: 0, MONTH: 1, DAY: 2 };
export function smartFormulaDatePart(value, part) {
  const day = temporalParts(value, true)?.day;
  if (!day || day < '1900-01-01') throw new SmartFormulaCalculationError(`${part} 需要 1900-01-01 至 9999-12-31 范围内的有效日期`);
  return Number(day.split('-')[datePartIndexes[part]]);
}

const clockPartIndexes = { HOUR: 0, MINUTE: 1, SECOND: 2 };
export function smartFormulaClockPart(value, part) {
  const input = typeof value === 'string' ? normalizeFormulaClockText(value) : value;
  const time = temporalParts(input, false);
  if (!time) throw new SmartFormulaCalculationError(`${part} 需要有效时间`);
  return Number((time.time || '00:00:00').split(':')[clockPartIndexes[part]]);
}

function formatElapsedHours(value, suffix) {
  if (!Number.isFinite(value)) return;
  // Normalize to seconds before splitting the duration, including values
  // obtained by subtracting two large serial timestamps.
  const totalSeconds = Math.round(Math.abs(value) * secondsPerDay);
  if (!Number.isSafeInteger(totalSeconds)) return;
  const hours = Math.floor(totalSeconds / 3600);
  const sign = value < 0 && totalSeconds > 0 ? '-' : '';
  if (!suffix.startsWith(':')) return `${sign}${hours}${suffix}`;
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const seconds = suffix === ':mm:ss' ? `:${twoDigits(totalSeconds % 60)}` : '';
  return `${sign}${hours}:${twoDigits(minutes)}${seconds}`;
}

const textTokenKinds = Object.freeze({
  yyyy: 'year', yy: 'year', m: 'month', mm: 'month', d: 'day', dd: 'day', dddd: 'weekday', aaaa: 'weekday',
  h: 'hour', hh: 'hour', s: 'second', ss: 'second', 'am/pm': 'period',
});
const textMaskPattern = /am\/pm|y+|m+|d+|h+|s+|a+|([ ./：:\-年月日时分秒]+)|./gis;
const calendarTextTokens = new Set(['year', 'month', 'day', 'weekday']);
const invalidTextMask = () => new SmartFormulaCalculationError('TEXT 不支持此格式');
const numericTextSection = /^([\p{Script=Han} ]*)(?:0(?:\.(0{1,4}))?([\p{Script=Han} ]*))?$/u;
const integerTextMask = /^([\p{Script=Han} ()（）]*)(0+)([\p{Script=Han} ()（）]*)$/u;

export function parseSmartFormulaTextMask(value, maximumLength) {
  if (typeof value !== 'string' || !value.length) throw invalidTextMask();
  if (value.toLowerCase() === '[dbnum1]') return { dbNum1: true };
  const elapsed = /^\[h\](:mm(?::ss)?| *小时)?$/i.exec(value);
  if (elapsed?.[0] === value) return { elapsedSuffix:elapsed[1]?.toLowerCase() ?? '' };
  if (value === '0%' || value === '0.00%') return { percentPlaces: value === '0%' ? 0 : 2 };
  if (value === '0.0天') return { decimalDays: true };
  if (value.includes(';')) {
    const sections = value.split(';');
    if (sections.length !== 3) throw invalidTextMask();
    const numberSections = sections.map(section => {
      const match = numericTextSection.exec(section);
      if (!match || !section.trim()) throw invalidTextMask();
      const [, prefix, decimals, suffix] = match;
      return suffix === undefined ? { prefix } : { prefix, suffix, decimalPlaces: decimals?.length ?? 0 };
    });
    return { numberSections };
  }
  const integer = integerTextMask.exec(value);
  if (integer?.[0] === value) {
    if (value.length > maximumLength) throw Error('公式结果文本过长');
    const [, integerPrefix, zeros, integerSuffix] = integer;
    return { integerWidth: zeros.length, integerPrefix, integerSuffix };
  }
  const tokens = [], components = [];
  for (const [text, literal] of value.matchAll(textMaskPattern)) {
    if (literal) { tokens.push({ text }); continue; }
    const token = text.toLowerCase();
    if (!Object.hasOwn(textTokenKinds, token)) throw invalidTextMask();
    const component = { text, kind: textTokenKinds[token] };
    tokens.push(component);
    components.push(component);
  }
  if (!components.length) throw invalidTextMask();
  for (const [index, component] of components.entries()) {
    // m/mm means minutes after an hour or before seconds, and months elsewhere.
    if (component.kind === 'month' && (components[index - 1]?.kind === 'hour' || components[index + 1]?.kind === 'second')) {
      component.kind = 'minute';
    }
  }
  return {
    tokens,
    withDay: components.some(token => calendarTextTokens.has(token.kind)),
    clock12: components.some(token => token.kind === 'period'),
  };
}

function formatDbNum1(value) {
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  let number = value ?? 0;
  if (typeof value === 'string') {
    try { number = parseSmartFormulaNumberValue(value); }
    catch { return value; }
  }
  return formatSmartChineseNumber(number, 'dbnum1');
}

export function formatSmartFormulaText(value, {
  tokens, withDay, clock12, integerWidth, integerPrefix = '', integerSuffix = '', percentPlaces, decimalDays, numberSections, elapsedSuffix, dbNum1,
}) {
  if (dbNum1) return formatDbNum1(value);
  if (value == null || value === '') return '';
  if (elapsedSuffix !== undefined) {
    const displayed = formatElapsedHours(value, elapsedSuffix);
    if (displayed === undefined) throw new SmartFormulaCalculationError('TEXT 的累计时长需要可表示为整数秒的日序列数值');
    return displayed;
  }
  if (integerWidth !== undefined || percentPlaces !== undefined || decimalDays || numberSections) {
    if (!Number.isFinite(value)) throw new SmartFormulaCalculationError('TEXT 的数字格式需要数值');
    if (percentPlaces !== undefined) return formatSmartNumber(value, { decimalPlaces: percentPlaces, useGrouping: false }, 'percent');
    if (decimalDays) return `${formatSmartFormulaFixed(value, 1, true)}天`;
    if (numberSections) {
      const { prefix, suffix, decimalPlaces } = numberSections[value > 0 ? 0 : value < 0 ? 1 : 2];
      if (decimalPlaces === undefined) return prefix;
      return `${prefix}${formatSmartFormulaFixed(Math.abs(value), decimalPlaces, true)}${suffix}`;
    }
    const integer = formatSmartFormulaFixed(value, 0, true);
    const negative = integer.startsWith('-');
    const digits = (negative ? integer.slice(1) : integer).padStart(integerWidth, '0');
    return `${negative ? '-' : ''}${integerPrefix}${digits}${integerSuffix}`;
  }
  const parts = displayTemporalParts(value, withDay);
  if (!parts || (withDay ? !parts.day : !parts.time)) throw new SmartFormulaCalculationError('TEXT 需要有效的日期或时间值');
  const [year, month, day] = parts.day?.split('-') ?? [];
  const [clockHour, minute, second] = (parts.time || '00:00:00').split(':');
  const hour24 = Number(clockHour);
  const values = { month, day, hour: clock12 ? twoDigits(hour24 % 12 || 12) : clockHour, minute, second };
  return tokens.map(({ text, kind }) => {
    if (!kind) return text;
    if (kind === 'year') return year.slice(-text.length);
    if (kind === 'weekday') return displayWeekday(parts);
    if (kind === 'period') return hour24 < 12 ? 'AM' : 'PM';
    return text.length === 1 ? String(Number(values[kind])) : values[kind];
  }).join('');
}

function formatFormulaDate(parts, pattern) {
  const { day: value, time } = parts;
  const [year, month, day] = value.split('-');
  if (pattern === 'YYYY-MM-DD') return value;
  if (pattern === 'MM-DD') return `${month}-${day}`;
  if (pattern.includes('dddd')) {
    const weekday = displayWeekday(parts);
    if (pattern === 'dddd') return weekday;
    return `${pattern.startsWith('YYYY') ? value : `${month}-${day}`} ${weekday}`;
  }
  const date = pattern.startsWith('YYYY-MM-DD') ? value : `${year}/${month}/${day}`;
  if (!pattern.includes('HH')) return date;
  return `${date} ${(time || '00:00:00').slice(0, pattern.endsWith('ss') ? 8 : 5)}`;
}

function formatFormulaTime(time, pattern) {
  const clock = pattern.includes(':ss') ? time : time.slice(0, 5);
  if (pattern.startsWith('HH')) return clock;
  const hour = Number(time.slice(0, 2));
  return `${hour % 12 || 12}${clock.slice(2)} ${hour >= 12 ? 'PM' : 'AM'}`;
}

/** Returns undefined for values outside the display format, leaving the raw result available. */
export function formatSmartFormulaResult(format, value, readLocalDate, formatLocalInstant) {
  if (format.kind === 'time' && elapsedTimePatterns.includes(format.pattern)) {
    return formatElapsedHours(value, format.pattern.slice(3));
  }
  if (format.kind === 'date' || format.kind === 'time') {
    const withDay = format.kind === 'date';
    const parts = displayTemporalParts(value, withDay, readLocalDate, formatLocalInstant);
    if (!parts || withDay && !parts.day || !withDay && !parts.time) return;
    return withDay ? formatFormulaDate(parts, format.pattern) : formatFormulaTime(parts.time, format.pattern);
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) return;
  if (format.kind === 'percent') return formatSmartNumber(value, { ...format, useGrouping: false }, 'percent');
  if (format.kind === 'currency') return `${value < 0 ? '-' : ''}${SMART_FORMULA_CURRENCIES[format.code]}${formatSmartNumber(Math.abs(value), format)}`;
  return formatSmartNumber(value, format);
}
