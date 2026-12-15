import { isSmartRichText, plainSmartRichText } from './smart-document-rich-text.js';
import { isSmartHyperlink, smartHyperlinkAddress } from './smart-document-hyperlink.js';
import { isSmartAttachment } from './smart-document-attachment.js';
import { isSmartSignature } from './smart-document-signature.js';
import { smartDateParts } from './smart-document-temporal.js';

export const SMART_LOOKUP_AGGREGATIONS = Object.freeze({
  Origin: '原始值', Sum: '求和', Counta: '计数', Average: '平均值', Max: '最大值', Min: '最小值',
  Unique: '去重', CountaUnique: '去重计数', ToString: '连接字符串',
});

export const SMART_LOOKUP_OPERATORS = Object.freeze({ in: '指定值', eq: '等于', ne: '不等于', contains: '包含', notContains: '不包含',
  startsWith: '开头是', endsWith: '结尾是', empty: '为空', notEmpty: '不为空' });
const comparisonOperators = { eq: '等于', ne: '不等于', contains: '包含',
  gt: '大于', gte: '大于等于', lt: '小于', lte: '小于等于', between: '介于' };
export const SMART_STATISTIC_OPERATORS = Object.freeze({ in: '指定值', ...comparisonOperators,
  notContains: '不包含', startsWith: '开头是', endsWith: '结尾是', empty: '为空', notEmpty: '不为空' });
export const SMART_RECORD_LINK_FILTER_OPERATORS = SMART_STATISTIC_OPERATORS;
export const SMART_STATISTIC_RULE_LIMIT = 6;
const numericalOperators = new Set(['gt', 'gte', 'lt', 'lte', 'between']);
export const SMART_STATISTIC_DATE_OPERATORS = Object.freeze({ gt: '晚于', gte: '不早于', lt: '早于', lte: '不晚于' });
const textOperators = new Set(['contains', 'notContains', 'startsWith', 'endsWith']);
const numericSources = new Set(['number', 'currency', 'percent', 'progress', 'rating']);
export const isLookupBlankOperator = operator => operator === 'empty' || operator === 'notEmpty';
export const isTextLookupOperator = operator => textOperators.has(operator);
export const supportsLookupSpecifiedValues = (field, statistic = false) =>
  field?.type === 'text' || field?.type === 'longText' || statistic && field?.type === 'number';
export const isNumericLookupOperator = operator => numericalOperators.has(operator);
export const isNumericLookupSource = field => numericSources.has(field?.type);
export const supportsStatisticDateComparison = (field, operator) =>
  ['date', 'createdAt', 'updatedAt'].includes(field?.type) && Object.hasOwn(SMART_STATISTIC_DATE_OPERATORS, operator);
export const statisticLookupLiteralField = (field, operator) => supportsStatisticDateComparison(field, operator)
  ? { type: 'date', dateFormat: field.dateFormat } : field;
export const isSmartLookupField = field => field?.type === 'lookup' || field?.type === 'statistic';
const textCriteriaTypes = new Set(['text', 'longText', 'richText', 'select', 'url', 'email', 'cascade', 'barcode', 'address', 'formula']);
const literalTypes = new Set(['text', 'longText', 'richText', 'number', 'currency', 'percent', 'progress', 'rating',
  'date', 'time', 'checkbox', 'select', 'url', 'email', 'cascade', 'barcode', 'address']);
export const canContainLookupText = field => textCriteriaTypes.has(field?.type)
  || isSmartLookupField(field) && field.lookupSettings?.aggregation === 'ToString';
export const canUseLookupLiteral = (field, operator, statistic = false) => {
  if (isTextLookupOperator(operator)) return canContainLookupText(field);
  if (isNumericLookupOperator(operator)) return isNumericLookupSource(field) || statistic && supportsStatisticDateComparison(field, operator);
  return literalTypes.has(field?.type);
};

export function recordLinkLiteralField(field, operator = 'eq') {
  const derived = field?.type === 'formula' || isSmartLookupField(field);
  return derived && (operator === 'eq' || operator === 'ne' || isTextLookupOperator(operator)) ? { type: 'text' } : field;
}

export function normalizeLookupLiteral(field, value, operator, coerce, statistic = false) {
  if (!canUseLookupLiteral(field, operator, statistic)) throw Error('此字段类型不支持指定值');
  if (statistic) field = statisticLookupLiteralField(field, operator);
  if (operator === 'between') {
    if (!Array.isArray(value) || value.length !== 2) throw Error('请填写范围的起点和终点');
    const [min, max] = value.map(item => coerce(field, item));
    if (!Number.isFinite(min) || !Number.isFinite(max) || min > max) throw Error('范围起点不能大于终点，且两端必须填写数字');
    return [min, max];
  }
  if (isTextLookupOperator(operator) || ['richText', 'cascade', 'address'].includes(field.type)) {
    if (typeof value !== 'string' || !value.length) throw Error('请输入用于匹配的文本');
    return value;
  }
  const typed = coerce(field, value);
  if (typed === null) throw Error('请填写指定值');
  return typed;
}

const identity = value => isSmartAttachment(value) ? ['attachment', value.url] : value && typeof value === 'object' ? value.id : value;
const formatValue = value => value && typeof value === 'object' ? value.name || value.id : String(value);

export function formatSmartLookupValues(values) {
  return values.map(formatValue).join(',');
}

function* nonblankValues(cells) {
  for (const cell of cells) {
    for (const value of Array.isArray(cell) ? cell : [cell]) {
      const plain = isSmartRichText(value) ? plainSmartRichText(value) : isSmartSignature(value) ? '已签名' : value;
      if (plain != null && plain !== '') yield isSmartHyperlink(plain) ? smartHyperlinkAddress(plain) : plain;
    }
  }
}

export function aggregateSmartDateExtremum(cells, aggregation) {
  let result = null, best;
  for (const value of cells) {
    const date = smartDateParts(value);
    if (!date) continue;
    const key = `${date.day}T${date.time || '00:00:00'}`;
    if (best === undefined || (aggregation === 'Min' ? key < best : key > best)) {
      best = key;
      result = value;
    }
  }
  return result;
}

export function aggregateSmartLookup(cells, aggregation, limits) {
  const values = nonblankValues(cells);
  switch (aggregation) {
    case 'Origin':
    case 'Unique':
    case 'CountaUnique': {
      const result = [], seen = new Set();
      let textLength = 0;
      for (const value of values) {
        if (aggregation !== 'Origin') {
          const key = JSON.stringify([typeof value, identity(value)]);
          if (seen.has(key)) continue;
          seen.add(key);
        }
        if (aggregation === 'CountaUnique') continue;
        if (result.length >= limits.values) throw new Error('查找引用结果数量超出范围');
        // Chained lookups can expand shared text far beyond the stored document size.
        if (typeof value === 'string') textLength += value.length;
        else if (isSmartAttachment(value)) textLength += value.url.length + value.name.length + (value.mime?.length ?? 0);
        else if (typeof value === 'object') textLength += value.id.length + (value.name?.length ?? 0) + (value.avatarUrl?.length ?? 0);
        if (textLength > limits.bytes) throw new Error('查找引用结果超过大小限制');
        result.push(value);
      }
      return aggregation === 'CountaUnique' ? seen.size : result;
    }
    case 'ToString': {
      let result = '';
      for (const value of values) {
        result += (result ? ',' : '') + formatValue(value);
        if (result.length > limits.text) throw new Error('查找引用结果文本过长');
      }
      return result;
    }
    case 'Counta': {
      let count = 0;
      for (const _value of values) count++;
      return count;
    }
    case 'Sum':
    case 'Average':
    case 'Max':
    case 'Min': {
      let count = 0, sum = 0, min = Infinity, max = -Infinity;
      for (const value of values) {
        if (typeof value !== 'number') continue;
        count++;
        sum += value;
        min = Math.min(min, value);
        max = Math.max(max, value);
      }
      if (aggregation === 'Min') return count ? min : null;
      if (aggregation === 'Max') return count ? max : null;
      if (!Number.isFinite(sum)) throw new Error('查找引用结果超出数值范围');
      return aggregation === 'Sum' ? sum : count ? sum / count : null;
    }
    default: throw new Error('查找引用的汇总方式无效');
  }
}
