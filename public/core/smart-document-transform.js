import { isSmartDocumentDate, smartDateIntervalDays, smartDateParts, smartDateTimeInShanghai } from './smart-document-temporal.js';
import { formatSmartChineseNumber } from './smart-document-chinese-number.js';
import { parseSmartDateValue } from './smart-document-date-parse.js';

export const SMART_TRANSFORM_TITLES = Object.freeze({
  phoneFormat: '电话号码格式化', dateConvert: '日期转换', wordCase: '单词大小写转换', numberUnit: '数字单位转换',
  textReplace: '查找替换', countdown: '倒数日',
  yearWeek: '年度第几周', monthWeek: '月度第几周',
  numberChinese: '数字转汉字',
  fieldCount: '字段计数',
  averageScore: '平均分计算', fieldComparison: '字段对比', periodGrowth: '环比增长率',
  dateParse: '日期解析', progressTracking: '进度追踪',
});
export const SMART_TRANSFORM_TEXT_LIMIT = 32767;

export const SMART_TRANSFORM_MODES = Object.freeze({
  phoneFormat: Object.freeze({ space: '空格', hyphen: '连字符' }),
  dateConvert: Object.freeze({ weekday: '星期', month: '月份', yearMonth: '年度-月份', quarter: '季度',
    yearQuarter: '年度-季度', year: '年度', time: '时分' }),
  wordCase: Object.freeze({ upper: '全大写', lower: '全小写', capitalized: '首字母大写' }),
  numberUnit: Object.freeze({ tenThousand: '万', million: '百万', hundredMillion: '亿' }),
  yearWeek: Object.freeze({ week: '第几周', range: '第几周和日期', yearWeek: '年和第几周' }),
  monthWeek: Object.freeze({ firstDay: '1号所在周', naturalWeek: '当月第一个自然周' }),
  numberChinese: Object.freeze({ upper: '大写汉字', lower: '小写汉字', money: '大写汉字金额' }),
  dateParse: Object.freeze({ leapYear: '闰年', zodiac: '生肖', sexagenary: '天干地支', constellation: '星座', zodiacAvatar: '生肖头像' }),
});

export const SMART_TRANSFORM_DEFAULT_MODES = Object.freeze({
  phoneFormat: 'space',
  dateConvert: 'weekday',
  wordCase: null,
  numberUnit: 'tenThousand',
  yearWeek: 'week',
  monthWeek: 'firstDay',
  numberChinese: 'upper',
});

const sourceTypes = {
  phoneFormat: ['phone', 'text', 'longText'],
  dateConvert: ['date', 'createdAt', 'updatedAt'],
  wordCase: ['text', 'longText'],
  numberUnit: ['number', 'currency'],
  countdown: ['date'],
  yearWeek: ['date'],
  monthWeek: ['date'],
  numberChinese: ['number', 'currency'],
  fieldCount: ['contact', 'multiSelect', 'attachment', 'recordLink'],
  averageScore: ['number', 'currency', 'averageScore', 'fieldComparison', 'periodGrowth'],
  periodGrowth: ['number', 'currency'],
  dateParse: ['date'],
  progressTracking: ['date'],
};
const divisors = { tenThousand: 10000, million: 1000000, hundredMillion: 100000000 };
const reservedIds = new Set(['__proto__', 'prototype', 'constructor']);
const unitNumberFormat = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2, useGrouping: false });
const weekdayFormat = new Intl.DateTimeFormat('zh-CN', { weekday: 'long', timeZone: 'UTC' });

export const SMART_AVERAGE_SOURCE_LIMIT = 99;
const calculationKeys = {
  averageScore: ['sourceFieldIds', 'ignoreZero'],
  fieldComparison: ['sourceFieldId', 'comparisonFieldId'],
  periodGrowth: ['dateFieldId', 'valueFieldId'],
  progressTracking: ['expectedDateFieldId', 'actualDateFieldId'],
};

export function isSmartTransformSource(type, field, sourceKey) {
  if (type === 'textReplace' || type === 'fieldComparison') return typeof field?.type === 'string';
  if (type === 'periodGrowth' && sourceKey === 'dateFieldId') return field?.type === 'date';
  return Object.hasOwn(sourceTypes, type) && sourceTypes[type].includes(field?.type);
}

export function smartTransformSourceEntries(type, settings) {
  if (type === 'averageScore') return settings.sourceFieldIds.map(id => ['sourceFieldIds', id]);
  if (Object.hasOwn(calculationKeys, type)) return calculationKeys[type].map(key => [key, settings[key]]);
  return [['sourceFieldId', settings.sourceFieldId]];
}

function validateSourceId(value, path) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/u.test(value) || reservedIds.has(value)) {
    throw Error(path + '：请选择来源字段');
  }
  return value;
}

function isMode(type, mode) {
  return Object.hasOwn(SMART_TRANSFORM_MODES, type) && typeof mode === 'string'
    && Object.hasOwn(SMART_TRANSFORM_MODES[type], mode);
}

export function normalizeSmartTransformSettings(type, settings, path = '字段转换设置') {
  if (!Object.hasOwn(SMART_TRANSFORM_TITLES, type)) throw Error(path + '：转换字段类型无效');
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw Error(path + '：转换设置无效');
  const sourceOnly = type === 'countdown' || type === 'fieldCount';
  const calculation = Object.hasOwn(calculationKeys, type) ? calculationKeys[type] : null;
  const allowed = calculation ?? (type === 'textReplace' ? ['sourceFieldId', 'searchText', 'replacementText']
    : sourceOnly ? ['sourceFieldId'] : ['sourceFieldId', 'mode']);
  const unknownKey = Object.keys(settings).find(key => !allowed.includes(key));
  if (unknownKey !== undefined) throw Error(path + '.' + unknownKey + '：未知的转换设置');
  if (type === 'averageScore') {
    const { sourceFieldIds, ignoreZero = true } = settings;
    if (!Array.isArray(sourceFieldIds) || !sourceFieldIds.length || sourceFieldIds.length > SMART_AVERAGE_SOURCE_LIMIT
        || new Set(sourceFieldIds).size !== sourceFieldIds.length) {
      throw Error(path + '.sourceFieldIds：请选择互不重复的来源字段');
    }
    if (typeof ignoreZero !== 'boolean') throw Error(path + '.ignoreZero：请选择计算方式');
    return { sourceFieldIds: Array.from(sourceFieldIds, id => validateSourceId(id, path + '.sourceFieldIds')), ignoreZero };
  }
  if (calculation) return Object.fromEntries(calculation.map(key => [key, validateSourceId(settings[key], path + '.' + key)]));
  const { sourceFieldId, mode = SMART_TRANSFORM_DEFAULT_MODES[type] } = settings;
  validateSourceId(sourceFieldId, path + '.sourceFieldId');
  if (sourceOnly) return { sourceFieldId };
  if (type === 'textReplace') {
    const { searchText, replacementText = '' } = settings;
    const valid = value => typeof value === 'string' && value.length <= SMART_TRANSFORM_TEXT_LIMIT && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(value);
    if (!searchText || !valid(searchText)) throw Error(path + '.searchText：请输入有效的查找字符串');
    if (!valid(replacementText)) throw Error(path + '.replacementText：请输入有效的替换字符串');
    return { sourceFieldId, searchText, replacementText };
  }
  if (!isMode(type, mode)) throw Error(path + '.mode：请选择有效的转换格式');
  return { sourceFieldId, mode };
}

export function evaluateSmartProgressTracking(expected, actual) {
  const elapsed = smartDateIntervalDays(expected, actual);
  return elapsed === null ? null : elapsed > 0 ? '已延期' : '正常';
}

function formatPhone(value, mode) {
  if (typeof value !== 'string') return null;
  const match = /^(1[3-9]\d)([ -]?)(\d{4})\2(\d{4})$/u.exec(value.trim());
  if (!match) return null;
  const [, first, , middle, last] = match;
  return [first, middle, last].join(mode === 'hyphen' ? '-' : ' ');
}

function dateParts(value) {
  const local = smartDateParts(value);
  if (local || typeof value !== 'string') return local;
  // Record timestamps are absolute instants. Date cells already hold Shanghai wall-clock time.
  const instant = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-]\d{2}:[0-5]\d)$/u.exec(value);
  if (!instant || !isSmartDocumentDate(instant[1]) || !Number.isFinite(Date.parse(value))) return null;
  return smartDateParts(smartDateTimeInShanghai(value));
}

function convertDate(value, mode) {
  const parts = dateParts(value);
  if (!parts) return null;
  const [year, month] = parts.day.split('-');
  const quarter = Math.ceil(Number(month) / 3);
  switch (mode) {
    case 'weekday': return weekdayFormat.format(new Date(parts.day + 'T00:00:00Z'));
    case 'month': return month + ' 月';
    case 'yearMonth': return year + '-' + month;
    case 'quarter': return 'Q' + quarter;
    case 'yearQuarter': return year + '-Q' + quarter;
    case 'year': return year + ' 年';
    case 'time': return (parts.time || '00:00').slice(0, 5);
    default: return null;
  }
}

function convertWordCase(value, mode) {
  if (typeof value !== 'string' || value === '') return null;
  if (mode === 'upper') return value.toUpperCase();
  const lower = value.toLowerCase();
  if (mode === 'lower') return lower;
  return lower.replace(/(^|[^\p{L}\p{M}\p{N}])(\p{L})/gu, (_, boundary, letter) => boundary + letter.toUpperCase());
}

function convertNumberUnit(value, mode) {
  if (!Number.isFinite(value)) return null;
  const number = unitNumberFormat.format(value / divisors[mode]);
  return (number === '-0' ? '0' : number) + SMART_TRANSFORM_MODES.numberUnit[mode];
}

function replaceText(value, { searchText, replacementText = '' } = {}) {
  if (typeof value !== 'string' || !value || typeof searchText !== 'string' || !searchText || typeof replacementText !== 'string') return null;
  const parts = [];
  let cursor = 0, length = 0;
  for (let match = value.indexOf(searchText); match !== -1; match = value.indexOf(searchText, cursor)) {
    length += match - cursor + replacementText.length;
    if (length > SMART_TRANSFORM_TEXT_LIMIT) return null;
    if (match > cursor) parts.push(value.slice(cursor, match));
    if (replacementText) parts.push(replacementText);
    cursor = match + searchText.length;
  }
  if (length + value.length - cursor > SMART_TRANSFORM_TEXT_LIMIT) return null;
  parts.push(value.slice(cursor));
  return parts.join('') || null;
}

function countdownText(value, today) {
  const target = smartDateParts(value);
  const days = target && smartDateIntervalDays(today, target.day);
  if (!Number.isFinite(days)) return null;
  if (!days) return '今天';
  return `${Math.abs(days)} 天${days < 0 ? '前' : '后'}`;
}

const calendarDayMs = 86400000;
const calendarDay = day => Date.parse(day + 'T00:00:00Z') / calendarDayMs;
const calendarDate = day => new Date(day * calendarDayMs);
const mondayOf = day => day - (calendarDate(day).getUTCDay() + 6) % 7;
const twoDigits = value => String(value).padStart(2, '0');

function weekRangeDay(day) {
  const date = calendarDate(day);
  return `${twoDigits(date.getUTCMonth() + 1)}.${twoDigits(date.getUTCDate())}`;
}

function yearWeekText(value, mode) {
  const parts = smartDateParts(value);
  if (!parts) return null;
  const start = mondayOf(calendarDay(parts.day));
  // ISO assigns a week to the calendar year containing its Thursday.
  const year = String(calendarDate(start + 3).getUTCFullYear()).padStart(4, '0');
  const firstWeek = mondayOf(calendarDay(year + '-01-04'));
  const week = (start - firstWeek) / 7 + 1;
  if (mode === 'range') return `${week}周 ${weekRangeDay(start)}-${weekRangeDay(start + 6)}`;
  if (mode === 'yearWeek') return `${year}年第${week}周`;
  return `第${week}周`;
}

function monthWeekText(value, mode) {
  const parts = smartDateParts(value);
  if (!parts) return null;
  const month = Number(parts.day.slice(5, 7));
  if (mode === 'firstDay') {
    const day = Number(parts.day.slice(8, 10));
    return `${month}月第${Math.ceil(day / 7)}周`;
  }
  const start = mondayOf(calendarDay(parts.day));
  const monthStart = calendarDay(parts.day.slice(0, 7) + '-01');
  const monthStartWeek = mondayOf(monthStart);
  const firstMonday = monthStartWeek < monthStart ? monthStartWeek + 7 : monthStartWeek;
  const week = (start - firstMonday) / 7 + 1;
  return week > 0 ? `${month}月第${week}周` : null;
}

/** Returns the derived value for a supported transform. */
export function evaluateSmartTransform(type, settings, value, today) {
  if (type === 'textReplace') return replaceText(value, settings);
  if (type === 'countdown') return countdownText(value, today);
  if (type === 'fieldCount') return Array.isArray(value) ? value.length : 0;
  const mode = settings?.mode === undefined ? SMART_TRANSFORM_DEFAULT_MODES[type] : settings.mode;
  if (!isMode(type, mode)) return null;
  switch (type) {
    case 'phoneFormat': return formatPhone(value, mode);
    case 'dateConvert': return convertDate(value, mode);
    case 'wordCase': return convertWordCase(value, mode);
    case 'numberUnit': return convertNumberUnit(value, mode);
    case 'numberChinese': return formatSmartChineseNumber(value, mode);
    case 'dateParse': return parseSmartDateValue(value, mode);
    case 'yearWeek': return yearWeekText(value, mode);
    case 'monthWeek': return monthWeekText(value, mode);
    default: return null;
  }
}
