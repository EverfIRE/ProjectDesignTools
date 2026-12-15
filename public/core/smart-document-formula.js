import {
  formatSmartFormulaText, parseSmartFormulaTextMask, smartFormulaClockPart, smartFormulaDateDifference,
  smartFormulaDateSerial, smartFormulaDatePart, smartFormulaDateValue, smartFormulaDays, smartFormulaDays360, smartFormulaDecimalText,
  smartFormulaMonthOffset, smartFormulaTime, smartFormulaTimeValue, smartFormulaValue, smartFormulaWeekday,
  smartFormulaWeekNumber, smartFormulaWorkday, smartFormulaWorkdays, smartFormulaYearFrac,
} from './smart-document-formula-format.js';
import { SMART_FORMULA_DIV_ZERO, SMART_FORMULA_NA, SMART_FORMULA_NUM, SMART_FORMULA_REF, SmartFormulaCalculationError, smartFormulaErrorType } from './smart-document-formula-error.js';
import { createSmartFormulaConditionalEvaluator } from './smart-document-formula-conditional.js';
import {
  cleanSmartFormulaText, compileSmartFormulaWildcard, encodeSmartFormulaUrl, findSmartFormulaByteText, formatSmartFormulaFixed,
  halfwidthSmartFormulaText, matchesSmartFormulaWildcard, parseSmartFormulaNumberValue, replaceSmartFormulaText, searchSmartFormulaText, sliceSmartFormulaByteText,
  smartFormulaUnicodeCharacter, smartFormulaUnicodeCodePoint, substituteSmartFormulaText, trimSmartFormulaText,
} from './smart-document-formula-text.js';
import { isSmartAttachmentList } from './smart-document-attachment.js';
import { smartDateTimeInShanghai } from './smart-document-temporal.js';
import { formatSmartChineseNumber } from './smart-document-chinese-number.js';

/** Bounded expression parser. No JavaScript execution, properties or external calls. */
const textExtractors = new Set(['TEXTBEFORE', 'TEXTAFTER']);
const conditionalCounts = new Set(['COUNTIF', 'COUNTIFS']);
const singleConditionalValues = new Set(['SUMIF', 'AVERAGEIF']);
const conditionalAggregates = new Set(['MAXIFS', 'MINIFS', 'SUMIFS', 'AVERAGEIFS', ...singleConditionalValues, ...conditionalCounts]);
const typeChecks = new Set(['ERROR.TYPE', 'ISERROR', 'ISNUMBER', 'ISTEXT']);
const sheetMetadataFunctions = new Set(['SHEET', 'SHEETNAME']);
const orderStatistics = new Set(['LARGE', 'SMALL']);
const numericTextFunctions = new Set(['FIXED', 'NUMBERVALUE']);
const functions = new Set([
  'SUM', 'AVERAGE', 'AVG', 'MIN', 'MAX', ...conditionalAggregates, 'COUNT', 'COUNTA', 'COUNTBLANK',
  'RANK', ...orderStatistics,
  'ROUND', 'ROUNDUP', 'ROUNDDOWN', 'ABS', 'INT', 'MOD', 'CEILING', 'FLOOR', 'EVEN', 'ODD', 'EXP', 'SQRT', 'SIN', 'LOG', 'POWER',
  'IF', 'IFNA', 'IFERROR', 'IFS', 'SWITCH', 'AND', 'OR', 'NOT', 'ISBLANK', ...typeChecks,
  ...sheetMetadataFunctions, 'SHEETSNAME',
  'LOOKUP', 'XLOOKUP', 'FILTER', 'UNIQUE', 'INDEX', 'SORT', 'SORTBY', 'CONCAT', 'CONCATENATE', 'TEXTJOIN', 'TEXT', ...textExtractors,
  'LEN', 'LEFT', 'MID', 'RIGHT', 'FIND', 'SEARCH', 'SUBSTITUTE', 'TRIM', 'REPT', 'VALUE', 'LOWER', 'UPPER',
  'EXACT', 'CLEAN', 'T', 'REPLACE', 'UNICODE', 'UNICHAR', 'CHAR', 'ASC', 'FINDB', 'MIDB', 'SEARCHB',
  'ENCODEURL', 'NUMBERSTRING', 'FORMULATEXT', ...numericTextFunctions,
  'DATE', 'DATEDIF', 'DATEVALUE', 'DAYS', 'DAYS360', 'YEARFRAC', 'EDATE', 'EOMONTH', 'YEAR', 'MONTH', 'DAY', 'HOUR', 'MINUTE', 'SECOND',
  'TIME', 'TIMEVALUE', 'TODAY', 'NOW', 'WEEKDAY', 'WEEKNUM', 'WORKDAY', 'WORKDAY.INTL', 'NETWORKDAYS', 'NETWORKDAYS.PLUS',
]);
const aggregates = new Set(['SUM', 'AVERAGE', 'AVG', 'MIN', 'MAX', 'COUNT', 'COUNTA']);
const rowArrayFunctions = new Set(['IF', 'IFNA', 'IFERROR', 'MID', 'LEFT', 'RIGHT', 'FIND', 'SEARCH', 'TRIM',
  'SUBSTITUTE', 'REPT', 'LEN', 'LOWER', 'UPPER', 'EXACT']);
const percentTerminators = new Set([undefined, ')', ',', '=', '==', '<>', '!=', '<', '>', '<=', '>=']);
export const SMART_FORMULA_SOURCE_LENGTH = 2048;
const maxFormulaTokens = 512;
const invalidReferenceExpansion = '#REF!'.length - '[a]'.length;
export const SMART_FORMULA_STORAGE_LENGTH = SMART_FORMULA_SOURCE_LENGTH + maxFormulaTokens * invalidReferenceExpansion;
const maxFormulaTextLength = 32767;
const columnMarker = Symbol('smart formula column');
const arrayResultMarker = Symbol('smart formula array result');
const literalArray = Symbol('smart formula literal array');
const horizontalRange = Symbol('smart formula horizontal range');
const sheetNamesArray = Symbol('smart formula sheet names');
const uniqueColumns = new WeakMap();
const lookupIndexes = new WeakMap();
const xlookupIndexes = new WeakMap();
const wildcardXlookupPositions = new WeakMap();
const sortedColumns = new WeakMap();
const arrayCallStability = new WeakMap(), projectionArrayCalls = new WeakMap();
const sortTypeOrder = { number: 0, string: 1, boolean: 2 };
const sortText = new Intl.Collator('zh-CN', { sensitivity: 'accent' });
const isColumn = value => value?.[columnMarker] === true;
const isArrayResult = value => value?.[arrayResultMarker] === true;
const isBlank = value => value == null || value === '';
const formulaEquals = (left, right) => left === right || (isBlank(left) && isBlank(right));
const rowAxis = column => column.rowAxis ?? column;
const toText = value => typeof value === 'boolean' ? (value ? 'TRUE' : 'FALSE') : String(value ?? '');

function shiftDecimal(value, places) {
  const [coefficient, exponent] = value.toExponential().split('e');
  return Number(`${coefficient}e${Number(exponent) + places}`);
}

function extractText(name, [source, separator, instance, matchCaseMode, matchEndMode]) {
  const occurrence = instance ?? 1;
  const caseMode = matchCaseMode ?? 0;
  const endMode = matchEndMode ?? 0;
  if (!Number.isSafeInteger(occurrence) || occurrence === 0) {
    throw new SmartFormulaCalculationError(`${name} 的出现序号须为非零整数`);
  }
  if (![0, 1, false, true].includes(caseMode)) {
    throw new SmartFormulaCalculationError(`${name} 的忽略大小写参数须为 0 或 1`);
  }
  if (![0, 1, false, true].includes(endMode)) {
    throw new SmartFormulaCalculationError(`${name} 的末尾匹配参数须为 0 或 1`);
  }
  const text = isSmartAttachmentList(source) ? source.map(file => file.name).join('、') : toText(source);
  if (!text) return '';
  const delimiter = toText(separator);
  const fromEnd = occurrence < 0;
  const before = name === 'TEXTBEFORE';
  if (!delimiter) return before === fromEnd ? text : '';

  // Searching reversed code points counts non-overlapping matches from the right.
  // Case-insensitive matching on the source preserves its original character offsets.
  const reverse = value => Array.from(value).reverse().join('');
  const searchText = fromEnd ? reverse(text) : text;
  const searchDelimiter = fromEnd ? reverse(delimiter) : delimiter;
  const pattern = new RegExp(searchDelimiter.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), caseMode ? 'giu' : 'gu');
  let match;
  for (let remaining = Math.abs(occurrence); remaining > 0; remaining--) {
    match = pattern.exec(searchText);
    if (!match) return endMode && remaining === 1 ? (before === fromEnd ? '' : text) : undefined;
  }
  const length = match[0].length;
  const start = fromEnd ? text.length - match.index - length : match.index;
  return before ? text.slice(0, start) : text.slice(start + length);
}

function sliceText(name, source, start, count) {
  if (!Number.isSafeInteger(start) || start < 1) throw new SmartFormulaCalculationError(`${name} 的开始位置须为正整数`);
  if (!Number.isSafeInteger(count) || count < 0) throw new SmartFormulaCalculationError(`${name} 的字符数须为非负整数`);
  const text = toText(source);
  return name === 'RIGHT' ? text.slice(Math.max(0, text.length - count)) : text.slice(start - 1, start - 1 + count);
}

export function createSmartFormulaClock(now = Date.now()) {
  let today, withTime;
  return (name = 'TODAY') => {
    if (today === undefined) {
      const instant = new Date(now);
      if (!Number.isFinite(instant.getTime())) throw new SmartFormulaCalculationError(`${name} 无法读取当前日期`);
      const [day, time] = smartDateTimeInShanghai(instant).split('T');
      if (day < '1900-01-01') throw new SmartFormulaCalculationError(`${name} 的日期超出支持范围`);
      today = smartFormulaDateSerial(...day.split('-').map(Number));
      const [hour, minute, second] = time.split(':').map(Number);
      withTime = today + (hour * 3600 + minute * 60 + second) / 86400;
    }
    return name === 'NOW' ? withTime : today;
  };
}

function arrayResult(values, source) {
  const column = createSmartFormulaColumn(values);
  column[arrayResultMarker] = true;
  if (source?.[horizontalRange]) column[horizontalRange] = true;
  return column;
}

export function createSmartFormulaArrayBudget(limit = 150_000_000) {
  let remaining = limit;
  return cost => {
    if (cost > remaining) throw new Error('公式数组计算超过限制');
    remaining -= cost;
  };
}

function validateAlignedRanges(left, right, label = 'FILTER 的数据列和条件列') {
  if (rowAxis(left) !== rowAxis(right) || left.values.length !== right.values.length) {
    throw new Error(`${label}须来自同一数据表且长度一致`);
  }
}

function rowIndependentFormula(node) {
  if (!node) return true;
  switch (node.type) {
    case 'ref': case 'rowRange': return false;
    case 'binary': return rowIndependentFormula(node.left) && rowIndependentFormula(node.right);
    case 'unary': case 'percent': return rowIndependentFormula(node.value);
    case 'call': return node.name !== 'TODAY' && node.name !== 'NOW' && node.args.every(rowIndependentFormula);
    default: return true;
  }
}

function arrayCallCache(node, chargeProjectionWork) {
  if (!chargeProjectionWork) return;
  if (!arrayCallStability.has(node)) arrayCallStability.set(node, rowIndependentFormula(node));
  if (!arrayCallStability.get(node)) return;
  // The budget belongs to this projection, so results cannot leak into a later edit.
  if (!projectionArrayCalls.has(chargeProjectionWork)) projectionArrayCalls.set(chargeProjectionWork, new WeakMap());
  return projectionArrayCalls.get(chargeProjectionWork);
}

function compareSortKeys(left, right, direction) {
  if (isBlank(left) || isBlank(right)) return Number(isBlank(left)) - Number(isBlank(right));
  const leftType = typeof left, rightType = typeof right;
  if (leftType !== rightType) return direction * (sortTypeOrder[leftType] - sortTypeOrder[rightType]);
  if (leftType === 'string') return direction * sortText.compare(left, right);
  return direction * (Number(left) - Number(right));
}

function lookupKeyType(value) {
  if (isBlank(value)) return;
  const type = typeof value;
  if (type === 'string' || type === 'boolean' || Number.isFinite(value)) return type;
}

function isLookupCondition(node) {
  return node.type === 'binary' && (node.op === '=' || node.op === '=='
    || node.op === '*' && isLookupCondition(node.left) && isLookupCondition(node.right));
}

const lookupDivisionByZero = new SmartFormulaCalculationError('公式不能除以零', SMART_FORMULA_DIV_ZERO);

function approximateLookupPosition(source, key, chargeWork) {
  const type = lookupKeyType(key);
  if (!type) return;
  let groups = lookupIndexes.get(source);
  if (!groups) {
    chargeWork(source.values.length);
    groups = new Map();
    source.values.forEach((value, index) => {
      const valueType = lookupKeyType(value);
      if (!valueType) return;
      if (!groups.has(valueType)) groups.set(valueType, { positions: [], ascending: true });
      const group = groups.get(valueType);
      if (!group.ascending) return;
      const previous = group.positions.at(-1);
      if (previous !== undefined && compareSortKeys(source.values[previous], value, 1) > 0) group.ascending = false;
      else group.positions.push(index);
    });
    lookupIndexes.set(source, groups);
  }
  const group = groups.get(type);
  if (!group) return;
  if (!group.ascending) throw new SmartFormulaCalculationError('LOOKUP 的同类型查找值须按升序排列');

  return group.positions[lookupInsertionIndex(source.values, group.positions, key, true, chargeWork) - 1];
}

function lookupInsertionIndex(values, positions, key, afterEquals, chargeWork) {
  return lookupBound(positions.length, index => compareSortKeys(values[positions[index]], key, 1), afterEquals, chargeWork);
}

function lookupBound(length, compareAt, afterEquals, chargeWork) {
  chargeWork(1 + Math.ceil(Math.log2(length + 1)));
  let low = 0, high = length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    const comparison = compareAt(middle);
    if (comparison < 0 || comparison === 0 && afterEquals) low = middle + 1;
    else high = middle;
  }
  return low;
}

function binaryXlookupPosition(values, key, mode, direction, chargeWork) {
  const type = lookupKeyType(key);
  if (!type) return;
  // Traverse both sorted directions from low to high so an exact tie selects
  // the first ascending or last descending entry, matching WPS.
  const sourceIndex = direction === 2 ? index => index : index => values.length - 1 - index;
  const compareAt = index => compareSortKeys(values[sourceIndex(index)], key, 1);
  const bound = lookupBound(values.length, compareAt, false, chargeWork);
  if (bound < values.length && compareAt(bound) === 0) return sourceIndex(bound);
  if (!mode) return;
  const closest = sourceIndex(bound - Number(mode === -1));
  if (lookupKeyType(values[closest]) === type) return closest;
}

function wildcardXlookupPosition(source, key, direction, chargeWork) {
  const { values } = source;
  if (!wildcardXlookupPositions.has(source)) wildcardXlookupPositions.set(source, new Map());
  const positions = wildcardXlookupPositions.get(source);
  const cacheKey = `${direction}:${key}`;
  if (positions.has(cacheKey)) return positions.get(cacheKey);

  chargeWork(key.length);
  const pattern = compileSmartFormulaWildcard(key, true);
  let position;
  for (let index = direction === 1 ? 0 : values.length - 1; index >= 0 && index < values.length; index += direction) {
    chargeWork(1);
    if (matchesSmartFormulaWildcard(values[index], pattern, chargeWork, true)) {
      position = index;
      break;
    }
  }
  if (positions.size < 64) positions.set(cacheKey, position);
  return position;
}

function approximateXlookupPosition(source, key, mode, fromEnd, chargeWork) {
  const type = lookupKeyType(key);
  if (!type) return;
  const { values } = source;
  if (!xlookupIndexes.has(source)) xlookupIndexes.set(source, new Map());
  const indexes = xlookupIndexes.get(source);
  if (!indexes.has(type)) {
    chargeWork(values.length);
    const positions = [];
    values.forEach((value, index) => {
      if (lookupKeyType(value) === type) positions.push(index);
    });
    chargeWork(positions.length * Math.ceil(Math.log2(Math.max(1, positions.length))));
    // Keep the source index so a tie follows the requested record order.
    positions.sort((left, right) => compareSortKeys(values[left], values[right], 1) || left - right);
    indexes.set(type, positions);
  }
  const positions = indexes.get(type), lower = mode === -1;
  const offset = lookupInsertionIndex(values, positions, key, lower, chargeWork) - Number(lower);
  const closest = positions[offset];
  if (closest === undefined || lower === fromEnd) return closest;
  const tied = lookupInsertionIndex(values, positions, values[closest], fromEnd, chargeWork) - Number(fromEnd);
  return positions[tied];
}

function sortedFormulaArray(source, keys, name, chargeWork) {
  // The source and key columns belong to a projection snapshot. Weak references
  // let each permutation expire when its source or any key has been replaced.
  if (!sortedColumns.has(source)) sortedColumns.set(source, {});
  let cache = sortedColumns.get(source);
  for (const { column, direction } of keys) {
    cache.byColumn ??= new WeakMap();
    if (!cache.byColumn.has(column)) cache.byColumn.set(column, {});
    const orders = cache.byColumn.get(column);
    cache = orders[direction] ??= {};
  }
  if (cache.result) return cache.result;

  chargeWork(source.values.length * (keys.length + 2));
  for (const { column } of keys) {
    if (column.values.some(value => !isBlank(value) && typeof value !== 'string' && typeof value !== 'boolean' && !Number.isFinite(value))) {
      throw new SmartFormulaCalculationError(`${name} 的排序键须为文本、数值、逻辑值或空值`);
    }
  }
  const order = source.values.map((_value, index) => index);
  order.sort((left, right) => {
    for (const { column, direction } of keys) {
      chargeWork(1);
      const comparison = compareSortKeys(column.values[left], column.values[right], direction);
      if (comparison) return comparison;
    }
    return left - right;
  });
  return cache.result = arrayResult(order.map(index => source.values[index]));
}

function filterIncludes(value) {
  if (value instanceof SmartFormulaCalculationError) throw value;
  if (isBlank(value)) return false;
  if (typeof value === 'boolean') return value;
  if (Number.isFinite(value)) return value !== 0;
  throw new SmartFormulaCalculationError('FILTER 的条件须为布尔值或数值');
}

export function createSmartFormulaColumn(values, { rowAxis, date = false, numeric = false, ordinals } = {}) {
  let stats, matchIndexes, sortedNumbers, ordinalIndexes;
  return {
    [columnMarker]: true, values, rowAxis, date, numeric, ordinals,
    stats() {
      if (!stats) {
        stats = { count: 0, filled: 0, sum: 0, min: Infinity, max: -Infinity };
        for (const value of values) {
          if (!isBlank(value)) stats.filled++;
          if (typeof value !== 'number') continue;
          stats.count++;
          stats.sum += value;
          stats.min = Math.min(stats.min, value);
          stats.max = Math.max(stats.max, value);
        }
      }
      return stats;
    },
    sortedNumbers(chargeWork) {
      if (!sortedNumbers) {
        const length = values.length;
        chargeWork(length * (1 + Math.ceil(Math.log2(Math.max(1, length)))));
        sortedNumbers = values.filter(Number.isFinite).sort((left, right) => left - right);
      }
      return sortedNumbers;
    },
    match(value, fromEnd = false) {
      const comparable = item => typeof item === 'string' ? item.normalize('NFC').toLowerCase() : item;
      matchIndexes ??= {};
      const direction = fromEnd ? 'last' : 'first';
      if (!matchIndexes[direction]) {
        const matches = new Map();
        values.forEach((item, index) => {
          const key = comparable(item);
          if (fromEnd || !matches.has(key)) matches.set(key, index);
        });
        matchIndexes[direction] = matches;
      }
      return matchIndexes[direction].get(comparable(value));
    },
    matchOrdinal(value) {
      ordinalIndexes ??= new Map(ordinals.map((ordinal, index) => [ordinal, index]));
      return ordinalIndexes.get(value);
    },
  };
}

export function smartFormulaRowRangeFields(fields, { startId, endId }) {
  const start = fields.findIndex(field => field.id === startId), end = fields.findIndex(field => field.id === endId);
  if (start < 0 || end < 0) throw new Error(`公式引用的字段不存在：${start < 0 ? startId : endId}`);
  return fields.slice(Math.min(start, end), Math.max(start, end) + 1);
}

function resolveBareCountifsArguments(args, bareReferences) {
  const ranges = [], criteria = [];
  for (let index = 0; index + 1 < args.length; index += 2) {
    const range = args[index], criterion = args[index + 1];
    const bareRange = bareReferences.get(range);
    if (!bareRange) continue;
    const comparison = criterion.type === 'binary' && criterion.op === '&'
      && criterion.left.type === 'value' && /^(?:<=|>=|<>|=|<|>)$/u.test(criterion.left.value)
    const comparedField = comparison ? criterion.right : criterion;
    const bareCriterion = bareReferences.get(comparedField);
    if (bareCriterion && range.value === comparedField.value) criteria.push({ bareCriterion, comparison });
    ranges.push({ index, range, bareRange });
  }
  if (!criteria.some(({ comparison }) => comparison) || !criteria.some(({ comparison }) => !comparison)) return;
  for (const { bareCriterion } of criteria) bareCriterion.scope = '@';
  for (const { index, range, bareRange } of ranges) {
    bareRange.scope = '#';
    args[index] = { type: 'column', tableId: null, fieldId: range.value };
  }
}

function parseSmartFormulaSource(source, bareReferences, onReference) {
  const lengthError = `公式须为 1–${SMART_FORMULA_SOURCE_LENGTH} 个字符`;
  if (typeof source !== 'string' || !source.trim() || source.length > SMART_FORMULA_STORAGE_LENGTH
    || (source.length > SMART_FORMULA_SOURCE_LENGTH && !/#REF!/i.test(source))) throw new Error(lengthError);
  const trimmed = source.trim(), text = trimmed.replace(/^=/, '');
  const sourceOffset = onReference ? source.indexOf(trimmed) + Number(trimmed.startsWith('=')) : 0;
  const tokens = [], refs = new Set(), columns = new Map(), rowRanges = [];
  let position = 0, effectiveLength = source.length;
  while (position < text.length) {
    const rest = text.slice(position), space = /^\s+/.exec(rest);
    if (space) { position += space[0].length; continue; }
    const rowRange = /^\[@\[([A-Za-z0-9_-]{1,64})\]\s*:\s*\[([A-Za-z0-9_-]{1,64})\]\]/u.exec(rest);
    const column = /^(?:([A-Za-z0-9_-]{1,64})!\[([A-Za-z0-9_-]{1,64})\]|\[#([A-Za-z0-9_-]{1,64})\])/.exec(rest);
    const reference = /^(?:\{([A-Za-z0-9_-]{1,64})\}|\[@?([A-Za-z0-9_-]{1,64})\])/.exec(rest);
    const number = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(rest);
    const word = /^[A-Za-z_][A-Za-z_0-9]*(?:\.[A-Za-z_][A-Za-z_0-9]*)*/.exec(rest);
    const operator = /^(?:<=|>=|<>|!=|==|[+*/%^&=<>(),;{}-])/.exec(rest);
    if (rowRange) {
      const token = { type: 'rowRange', startId: rowRange[1], endId: rowRange[2] };
      onReference?.(token, sourceOffset + position, rowRange[0].length);
      rowRanges.push(token);
      tokens.push(token);
      position += rowRange[0].length;
    } else if (column) {
      const tableId = column[1] ?? null, fieldId = column[2] ?? column[3];
      const token = { type: 'column', tableId, fieldId };
      onReference?.(token, sourceOffset + position, column[0].length);
      tokens.push(token);
      columns.set(JSON.stringify([tableId, fieldId]), { tableId, fieldId });
      position += column[0].length;
    }
    else if (reference) {
      const id = reference[1] ?? reference[2], token = { type: 'ref', value: id };
      onReference?.(token, sourceOffset + position, reference[0].length);
      if (bareReferences && reference[0] === `[${id}]`) bareReferences.set(token, { position });
      tokens.push(token); refs.add(id); position += reference[0].length;
    }
    else if (/^#REF!/i.test(rest)) {
      tokens.push({ type: 'invalidReference' });
      position += '#REF!'.length;
      // A deleted legacy reference can have been shorter than the error marker.
      effectiveLength -= invalidReferenceExpansion;
    }
    else if (number) { const value = Number(number[0]); if (!Number.isFinite(value)) throw new Error('公式数字超出范围'); tokens.push({ type: 'value', value }); position += number[0].length; }
    else if (rest[0] === '"' || rest[0] === "'") {
      const quote = rest[0]; let value = '', offset = 1, closed = false;
      while (offset < rest.length) { const char = rest[offset++]; if (char === quote) { if (rest[offset] === quote) { value += quote; offset++; } else { closed = true; break; } } else value += char; }
      if (!closed) throw new Error('公式文本缺少引号');
      tokens.push({ type: 'value', value }); position += offset;
    } else if (word) { const value = word[0].toUpperCase(); tokens.push(value === 'TRUE' || value === 'FALSE' ? { type: 'value', value: value === 'TRUE' } : { type: 'word', value }); position += word[0].length; }
    else if (operator) { tokens.push({ type: operator[0], value: operator[0] }); position += operator[0].length; }
    else throw new Error(`公式包含不支持的内容（位置 ${position + 1}）`);
    if (tokens.length > maxFormulaTokens) throw new Error('公式过于复杂');
  }
  if (effectiveLength > SMART_FORMULA_SOURCE_LENGTH) throw new Error(lengthError);
  let index = 0, depth = 0;
  const expect = type => { if (tokens[index]?.type !== type) throw new Error(`公式缺少 ${type}`); index++; };
  const precedence = { '=': 1, '==': 1, '<>': 1, '!=': 1, '<': 1, '>': 1, '<=': 1, '>=': 1, '&': 2, '+': 3, '-': 3, '*': 4, '/': 4, '%': 4, '^': 5 };
  function withArrayWidth(node, operands) {
    for (const operand of operands) {
      if (!operand?.arrayWidth) continue;
      if (node.arrayWidth && (node.arrayWidth !== operand.arrayWidth || node.arrayDirection !== operand.arrayDirection)) {
        throw new Error('公式数组长度和方向须一致');
      }
      node.arrayWidth = operand.arrayWidth;
      if (operand.arrayDirection) node.arrayDirection = operand.arrayDirection;
    }
    return node;
  }
  function readArray() {
    const values = [];
    let separator;
    do {
      if (values.length) {
        const next = tokens[index++].type;
        separator ??= next;
        if (next !== separator) throw new Error('公式数组须为单行或单列');
      }
      let sign;
      if (tokens[index]?.type === '-' || tokens[index]?.type === '+') sign = tokens[index++].type;
      const token = tokens[index++];
      if (token?.type !== 'value' || sign && typeof token.value !== 'number') {
        throw new Error('公式数组只接受数值、文本和逻辑值常量');
      }
      values.push(sign === '-' ? -token.value : token.value);
    } while ([',', ';'].includes(tokens[index]?.type));
    expect('}');
    return { type: 'array', values, arrayWidth: values.length, ...(separator === ';' ? { arrayDirection: 'vertical' } : {}) };
  }
  function expression(minimum = 0) {
    if (++depth > 40) throw new Error('公式嵌套过深');
    const token = tokens[index++]; let node;
    if (!token) throw new Error('公式缺少表达式');
    if (['value', 'ref', 'column', 'rowRange', 'invalidReference'].includes(token.type)) {
      node = token;
      if (typeof token.value === 'boolean' && tokens[index]?.type === '(') {
        index++;
        if (tokens[index]?.type !== ')') throw new Error('公式参数数量无效');
        index++;
      }
    }
    else if (token.type === '+' || token.type === '-') {
      const value = expression(5);
      node = withArrayWidth({ type: 'unary', op: token.type, value }, [value]);
    }
    else if (token.type === '(') { node = expression(); expect(')'); }
    else if (token.type === '{') node = readArray();
    else if (token.type === 'word') {
      if (!functions.has(token.value)) throw new Error(`不支持的公式函数 ${token.value}`);
      expect('('); const args = [];
      const textJoin = token.value === 'TEXTJOIN';
      const textExtractor = textExtractors.has(token.value);
      const xlookup = token.value === 'XLOOKUP';
      const listSheets = token.value === 'SHEETSNAME';
      const switchFunction = token.value === 'SWITCH';
      const sort = token.value === 'SORT', sortBy = token.value === 'SORTBY';
      if (tokens[index]?.type !== ')') {
        do {
          if (args.length) expect(',');
          const next = tokens[index]?.type;
          if (token.value === 'INDEX' && args.length === 2 && next === ')') break;
          if (token.value === 'TIME' && (next === ',' || next === ')')) {
            args.push({ type: 'value', value: 0 });
            continue;
          }
          if (token.value === 'IFERROR' && args.length === 1 && next === ')') {
            args.push({ type: 'value', value: null });
            continue;
          }
          if (token.value === 'SUBSTITUTE' && args.length === 2 && (next === ',' || next === ')')) {
            args.push({ type: 'value', value: '' });
            continue;
          }
          if ((xlookup && args.length >= 3 || listSheets) && (next === ',' || next === ')')) {
            args.push(null);
            continue;
          }
          const omitted = next === ',' && (textJoin && args.length < 2 || textExtractor && args.length >= 2
            || switchFunction && args.length % 2 === 1 || token.value === 'WORKDAY.INTL' && args.length === 2
            || numericTextFunctions.has(token.value) && args.length === 1
            || sort && args.length >= 1 || sortBy && args.length >= 2 && args.length % 2 === 0);
          args.push(omitted ? { type: 'value', value: null } : expression());
        } while (tokens[index]?.type === ',');
      }
      expect(')');
      const maximumArgs = textJoin ? 255 : switchFunction ? 254 : sortBy ? 253 : 100;
      if (args.length > maximumArgs || textJoin && args.length < 3
        || textExtractor && (args.length < 2 || args.length > 6)
        || ['IF', 'DATE', 'DATEDIF', 'TIME', 'MID', 'MIDB'].includes(token.value) && args.length !== 3
        || [
          'IFNA', 'IFERROR', 'TEXT', 'MOD', 'CEILING', 'FLOOR', 'POWER',
          'EDATE', 'EOMONTH', 'DAYS', 'NETWORKDAYS.PLUS', 'REPT', 'ROUNDUP', 'ROUNDDOWN', 'EXACT', 'NUMBERSTRING',
        ].includes(token.value) && args.length !== 2
        || token.value === 'INDEX' && (args.length < 2 || args.length > 3)
        || orderStatistics.has(token.value) && args.length !== 2
        || token.value === 'RANK' && (args.length < 2 || args.length > 3)
        || token.value === 'IFS' && (args.length < 2 || args.length % 2 !== 0)
        || switchFunction && args.length < 3
        || token.value === 'CONCATENATE' && args.length === 0
        || xlookup && (args.length < 3 || args.length > 6)
        || sort && (args.length < 1 || args.length > 4) || sortBy && args.length < 2
        || ['LOOKUP', 'FILTER', 'FIND', 'FINDB', 'SEARCH', 'SEARCHB', 'WORKDAY', 'NETWORKDAYS', 'DAYS360', 'YEARFRAC'].includes(token.value)
          && (args.length < 2 || args.length > 3)
        || token.value === 'WORKDAY.INTL' && (args.length < 2 || args.length > 4)
        || token.value === 'SUBSTITUTE' && (args.length < 3 || args.length > 4)
        || numericTextFunctions.has(token.value) && (args.length < 1 || args.length > 3)
        || token.value === 'REPLACE' && args.length !== 4
        || (typeChecks.has(token.value) || [
          'ABS', 'INT', 'LEN', 'LOWER', 'UPPER', 'TRIM', 'VALUE', 'NOT', 'ISBLANK', 'YEAR', 'MONTH', 'DAY',
          'HOUR', 'MINUTE', 'SECOND', 'UNIQUE', 'COUNTBLANK', 'CLEAN', 'T', 'UNICODE', 'UNICHAR',
          'EVEN', 'ODD', 'EXP', 'SQRT', 'SIN', 'DATEVALUE', 'TIMEVALUE', 'CHAR', 'ASC', 'ENCODEURL', 'FORMULATEXT',
        ].includes(token.value)) && args.length !== 1
        || ['ROUND', 'LEFT', 'RIGHT', 'WEEKDAY', 'WEEKNUM', 'LOG'].includes(token.value) && (args.length < 1 || args.length > 2)
        || sheetMetadataFunctions.has(token.value) && args.length > 1 || listSheets && args.length > 3
        || ['TODAY', 'NOW'].includes(token.value) && args.length !== 0) throw new Error('公式参数数量无效');
      if (conditionalAggregates.has(token.value)) {
        if (token.value === 'COUNTIFS' && bareReferences) resolveBareCountifsArguments(args, bareReferences);
        if (singleConditionalValues.has(token.value)) {
          if (args.length < 2 || args.length > 3) throw new Error(`${token.value} 的参数须包含条件列、条件和可选的值列`);
          const [range, criterion, valueRange = range] = args;
          args.splice(0, args.length, valueRange, range, criterion);
        }
        const count = conditionalCounts.has(token.value);
        const pairs = count ? args : args.slice(1), columnLabel = count ? '条件列' : '值列和条件列';
        if (pairs.length < 2 || pairs.length % 2 !== 0 || token.value === 'COUNTIF' && pairs.length !== 2) {
          throw new Error(`${token.value} 的参数须包含${count ? '' : '值列及'}配对的条件列和条件`);
        }
        const isRange = arg => arg.type === 'column' || arg.type === 'rowRange';
        const acceptsRange = arg => isRange(arg) || arg.type === 'invalidReference';
        if (!count && !acceptsRange(args[0]) || pairs.some((arg, index) => index % 2 === 0 && !acceptsRange(arg))) {
          throw new Error(`${token.value} 的${columnLabel}须使用整列或本行字段范围引用`);
        }
        if (pairs.some((arg, index) => index % 2 === 1 && isRange(arg))) {
          throw new Error(`${token.value} 的条件须返回单个值`);
        }
      }
      node = { type: 'call', name: token.value, args };
      if (rowArrayFunctions.has(node.name)) withArrayWidth(node, args);
      if (node.name === 'TEXT' && args[1].type === 'value') node.textMask = parseSmartFormulaTextMask(args[1].value, maxFormulaTextLength);
    } else throw new Error('公式表达式无效');
    // Postfix percentages occupy positions where the remainder operator cannot take a right operand.
    if (tokens[index]?.type === '%' && percentTerminators.has(tokens[index + 1]?.type)) {
      index++;
      node = withArrayWidth({ type: 'percent', value: node }, [node]);
    }
    while (Object.hasOwn(precedence, tokens[index]?.type) && precedence[tokens[index].type] >= minimum) {
      const op = tokens[index++].type, right = expression(precedence[op] + (op === '^' ? 0 : 1));
      node = withArrayWidth({ type: 'binary', op, left: node, right }, [node, right]);
    }
    depth--; return node;
  }
  const tree = expression(); if (index !== tokens.length) throw new Error('公式包含多余内容');
  return { tree, references: [...refs], columns: [...columns.values()], rowRanges };
}

export function parseSmartFormula(source) {
  return parseSmartFormulaSource(source);
}

export function rewriteSmartFormulaReferences(source, replace) {
  if (source === '') return source;
  let updated = '', offset = 0;
  parseSmartFormulaSource(source, undefined, (reference, start, length) => {
    const replacement = replace(reference);
    if (replacement === undefined) return;
    updated += source.slice(offset, start) + replacement;
    offset = start + length;
  });
  return updated + source.slice(offset);
}

export function invalidateSmartFormulaField(source, ownerTableId, targetTableId, targetFieldId) {
  return rewriteSmartFormulaReferences(source, reference => {
    if ((reference.tableId ?? ownerTableId) !== targetTableId) return;
    if (reference.type === 'rowRange') {
      if (reference.startId !== targetFieldId && reference.endId !== targetFieldId) return;
    } else if ((reference.fieldId ?? reference.value) !== targetFieldId) {
      return;
    }
    return '#REF!';
  });
}

export function invalidateSmartFormulaTable(source, tableId) {
  return rewriteSmartFormulaReferences(source, reference => reference.tableId === tableId ? '#REF!' : undefined);
}

export function resolveSmartPackedFormulaColumn(name, readTable, readField) {
  let match;
  for (let at = name.indexOf('!', 1); at !== -1 && at < name.length - 1; at = name.indexOf('!', at + 1)) {
    const table = readTable(name.slice(0, at));
    const field = table && readField(table, name.slice(at + 1));
    if (table === null || field === null || match && field) {
      throw Error(`公式的跨表引用「${name}」存在歧义，请单独指定数据表和字段`);
    }
    if (!field) continue;
    match = { table, field };
  }
  return match;
}

// In the WPS work-order example, only the key is a bare local reference.
export function resolveSmartBareCrossTableLookupKey(source) {
  if (!/^\s*=?\s*XLOOKUP\s*\(/iu.test(source)) return;
  const bare = new Map();
  const { tree } = parseSmartFormulaSource(source, bare);
  if (tree.type !== 'call' || tree.name !== 'XLOOKUP' || bare.size !== 1) return;
  const [key, lookup, result] = tree.args;
  const token = bare.get(key);
  if (!token || lookup.type !== 'column' || result.type !== 'column'
    || !lookup.tableId || lookup.tableId !== result.tableId) return;
  const formula = source.trim();
  const at = token.position + (formula.startsWith('=') ? 2 : 1);
  return formula.slice(0, at) + '@' + formula.slice(at);
}

// The WPS new-customer example pairs each bare range with its own current-row
// value, with both a prefixed comparison and a direct equality criterion.
export function resolveSmartBareCountifsScopes(source) {
  if (!/\bCOUNTIFS\s*\(/iu.test(source)) return;
  const bareReferences = new Map();
  try { parseSmartFormulaSource(source, bareReferences); } catch { return; }
  const replacements = [...bareReferences.values()];
  if (!replacements.some(({ scope }) => scope === '@') || replacements.some(({ scope }) => !scope)) return;
  return writeBareFormulaScopes(source, replacements);
}

// The historical CRM duplicate check counts a single record's related customers.
export function resolveSmartBareLinkCount(source, isLinkField) {
  if (!/^\s*=?\s*IF\s*\(\s*COUNTA\s*\(/iu.test(source)) return;
  const bare = new Map();
  let tree;
  try { ({ tree } = parseSmartFormulaSource(source, bare)); } catch { return; }
  if (tree.type !== 'call' || tree.name !== 'IF' || bare.size !== 1) return;
  const [condition] = tree.args;
  if (condition.type !== 'binary' || condition.op !== '>' || condition.right.type !== 'value' || condition.right.value !== 1) return;
  const count = condition.left;
  if (count.type !== 'call' || count.name !== 'COUNTA' || count.args.length !== 1) return;
  const [reference] = count.args;
  const token = bare.get(reference);
  if (token && isLinkField(reference.value)) return writeBareFormulaScopes(source, [{ ...token, scope: '@' }]);
}

function writeBareFormulaScopes(source, replacements) {
  let formula = source.trim();
  const openingWidth = formula.startsWith('=') ? 2 : 1;
  for (const { position, scope } of replacements.reverse()) {
    const start = position + openingWidth;
    formula = formula.slice(0, start) + scope + formula.slice(start);
  }
  return formula;
}

// Older WPS date reports omit @ for date parts and current-time differences.
export function resolveSmartBareDateScopes(source, isDateField) {
  if (!/\b(?:YEAR|WEEKNUM|NOW)\s*\(/iu.test(source)) return;
  const bareReferences = new Map(), dateReferences = new Set();
  const clockDifferenceFields = new Set(), blankChecks = [];
  let tree;
  try { ({ tree } = parseSmartFormulaSource(source, bareReferences)); } catch { return; }
  if (!bareReferences.size) return;
  const isBareDate = node => bareReferences.has(node) && isDateField(node.value);
  const pending = [tree];
  while (pending.length) {
    const node = pending.pop();
    if (node.type === 'call') {
      const [date] = node.args;
      if ((node.name === 'YEAR' || node.name === 'WEEKNUM') && isBareDate(date)) dateReferences.add(date);
      if (node.name === 'ISBLANK' && isBareDate(date)) blankChecks.push(date);
      pending.push(...node.args.filter(Boolean));
    } else if (node.type === 'binary') {
      if (node.op === '-' && node.left.type === 'call' && node.left.name === 'NOW' && isBareDate(node.right)) {
        dateReferences.add(node.right);
        clockDifferenceFields.add(node.right.value);
      }
      pending.push(node.left, node.right);
    } else if (node.type === 'unary' || node.type === 'percent') {
      pending.push(node.value);
    }
  }
  for (const reference of blankChecks) if (clockDifferenceFields.has(reference.value)) dateReferences.add(reference);
  if (dateReferences.size !== bareReferences.size) return;
  return writeBareFormulaScopes(source, [...bareReferences.values()].map(({ position }) => ({ position, scope: '@' })));
}

// The WPS prior-record ratio uses a row numerator and two whole-column lookup arguments.
// Callers supply a parsed expression with its unscoped local references written as columns.
export function resolveSmartPriorRecordRatio(source, tree) {
  if (tree.type !== 'call' || tree.name !== 'IFERROR') return;
  const [ratio, fallback] = tree.args;
  if (ratio.type !== 'binary' || ratio.op !== '/' || fallback.type !== 'value') return;
  const { left: numerator, right: lookup } = ratio;
  const isLocalColumn = value => value.type === 'column' && value.tableId === null;
  if (!isLocalColumn(numerator) || lookup.type !== 'call' || lookup.name !== 'XLOOKUP' || lookup.args.length !== 3) return;
  const [position, positions, amounts] = lookup.args;
  if (position.type === 'binary' && position.op === '-' && position.left.type === 'ref'
    && position.right.type === 'value' && Number.isSafeInteger(position.right.value) && position.right.value > 0
    && isLocalColumn(positions) && positions.fieldId === position.left.value
    && isLocalColumn(amounts) && amounts.fieldId === numerator.fieldId) {
    // The numerator is the first reference in this expression.
    return source.replace('[#', '[@');
  }
}

export function smartFormulaSheetMetadata({ tables, formulaDashboards = [] }) {
  const titles = [], tablesById = new Map(), dashboardsByAnchor = new Map();
  for (const { title, afterTableId } of formulaDashboards) {
    if (!dashboardsByAnchor.has(afterTableId)) dashboardsByAnchor.set(afterTableId, []);
    dashboardsByAnchor.get(afterTableId).push(title);
  }
  titles.push(...(dashboardsByAnchor.get(undefined) ?? []));
  for (const { id, title } of tables) {
    titles.push(title);
    tablesById.set(id, { title, number: titles.length });
    titles.push(...(dashboardsByAnchor.get(id) ?? []));
  }
  return { titles, tablesById };
}

export function evaluateSmartFormula(parsed, lookup, lookupColumn, evaluateConditional, chargeProjectionArrayWork, readClock, lookupRowRange, isDateOrTimeReference, readFormulaText = undefined, readTableMetadata = undefined, countCalendarWorkdays = undefined, tableTitles = []) {
  let steps = 0;
  let chargeCellArrayWork;
  let arrayFrame;
  function chargeArrayWork(cost) {
    chargeCellArrayWork ??= createSmartFormulaArrayBudget(250_000);
    chargeCellArrayWork(cost);
    chargeProjectionArrayWork?.(cost);
  }
  const numeric = value => { if (value === null || value === '') return 0; if (typeof value === 'boolean') return Number(value); if (typeof value !== 'number' || !Number.isFinite(value)) throw new SmartFormulaCalculationError('公式需要数值'); return value; };
  const arithmeticNumber = value => smartFormulaDecimalText(value) ?? numeric(value);
  const dateOrTimeOperand = (node, value) => typeof value === 'string' && node.type === 'ref' && isDateOrTimeReference?.(node.value)
    ? smartFormulaValue(value, { allowUtcTimestamp: true }) : value;
  const finite = value => {
    if (typeof value === 'number' && !Number.isFinite(value)) {
      throw new SmartFormulaCalculationError('公式结果超出数值范围', SMART_FORMULA_NUM);
    }
    if (typeof value === 'string') {
      if (value.length > maxFormulaTextLength) throw new Error('公式结果文本过长');
      if (arrayFrame) chargeArrayWork(value.length);
    }
    return value;
  };
  function scalar(value) {
    if (value?.[sheetNamesArray]) return value.values[0] ?? null;
    if (isColumn(value)) throw new Error('整列引用只能作为支持区域的函数参数');
    return value;
  }
  function holidayValues(value) {
    if (isColumn(value)) chargeArrayWork(value.values.length);
    return (isColumn(value) ? value.values : [value]).filter(item => !isBlank(item));
  }
  function joinText([separator, ignoreEmpty, ...items]) {
    const delimiter = toText(scalar(separator));
    const ignore = scalar(ignoreEmpty);
    if (!isBlank(ignore) && typeof ignore !== 'boolean' && !Number.isFinite(ignore)) {
      throw new SmartFormulaCalculationError('TEXTJOIN 的忽略空白参数须为布尔值或数值');
    }
    const parts = [];
    let length = 0;
    function append(value) {
      if (value instanceof SmartFormulaCalculationError) throw value;
      if (ignore && isBlank(value)) return;
      const part = toText(value);
      length += part.length + (parts.length ? delimiter.length : 0);
      if (length > maxFormulaTextLength) throw new SmartFormulaCalculationError('TEXTJOIN 的结果不能超过 32767 个字符');
      parts.push(part);
    }
    for (const item of items) {
      if (isColumn(item)) {
        chargeArrayWork(item.values.length);
        item.values.forEach(append);
      } else if (Array.isArray(item)) {
        chargeArrayWork(item.length);
        if (item.every(value => value == null || ['string', 'number', 'boolean'].includes(typeof value))) {
          item.forEach(append);
        } else append(item);
      } else append(item);
    }
    return parts.join(delimiter);
  }
  function aggregate(name, values) {
    let count = 0, filled = 0, sum = 0, min = Infinity, max = -Infinity;
    for (const value of values) {
      if (isColumn(value)) {
        if (value[literalArray] && name !== 'COUNT' && name !== 'COUNTA') {
          const error = value.values.find(item => item instanceof SmartFormulaCalculationError);
          if (error) throw error;
        }
        const stats = value.stats();
        count += stats.count; filled += stats.filled; sum += stats.sum;
        min = Math.min(min, stats.min); max = Math.max(max, stats.max);
      } else if (name === 'COUNTA' && Array.isArray(value)) {
        chargeArrayWork(value.length);
        for (const item of value) if (!isBlank(item)) filled++;
      } else if (name === 'COUNT' || name === 'COUNTA') {
        if (typeof value === 'number') count++;
        if (!isBlank(value)) filled++;
      } else {
        const number = numeric(value);
        count++; sum += number; min = Math.min(min, number); max = Math.max(max, number);
      }
    }
    if (name === 'COUNT') return count;
    if (name === 'COUNTA') return filled;
    if (name === 'SUM') return finite(sum);
    if (!count) return null;
    if (name === 'MIN') return min;
    if (name === 'MAX') return max;
    return finite(sum / count);
  }
  function readSortedNumbers(source, name) {
    if (!isColumn(source)) throw new Error(`${name} 需要整列数据、本行字段范围或数组结果`);
    return source.sortedNumbers(chargeArrayWork);
  }
  function rankNumber([value, source, order = 0]) {
    const target = scalar(value), direction = scalar(order);
    if (!Number.isFinite(target) || !Number.isFinite(direction)) throw new SmartFormulaCalculationError('RANK 的数值和排序方式须为有限数值');
    const numbers = readSortedNumbers(source, 'RANK');
    chargeArrayWork(1 + Math.ceil(Math.log2(numbers.length + 1)));
    const descending = direction === 0;
    let low = 0, high = numbers.length;
    // Ascending uses the first tied value and descending uses the last tied value in the ascending copy.
    while (low < high) {
      const middle = Math.floor((low + high) / 2), current = numbers[middle];
      if (current < target || descending && current === target) low = middle + 1;
      else high = middle;
    }
    if (numbers[descending ? low - 1 : low] !== target) throw new SmartFormulaCalculationError('RANK 找不到待排名的数值', SMART_FORMULA_NA);
    return descending ? numbers.length - low + 1 : low + 1;
  }
  function orderStatistic(name, [source, position]) {
    const k = scalar(position);
    if (!Number.isSafeInteger(k) || k < 1) throw new SmartFormulaCalculationError(`${name} 的位次须为正整数`);
    const numbers = readSortedNumbers(source, name);
    if (k > numbers.length) throw new SmartFormulaCalculationError(`${name} 的位次超出数值范围`);
    chargeArrayWork(1);
    return numbers[name === 'LARGE' ? numbers.length - k : k - 1];
  }
  function binary(op, a, b, retainDivisionError = false) {
    switch (op) {
      case '&': return finite(String(a ?? '') + String(b ?? ''));
      case '=': case '==': return formulaEquals(a, b);
      case '!=': case '<>': return !formulaEquals(a, b);
      case '<': return a < b; case '>': return a > b; case '<=': return a <= b; case '>=': return a >= b;
    }
    const x = arithmeticNumber(a), y = arithmeticNumber(b);
    if ((op === '/' || op === '%') && y === 0) {
      if (retainDivisionError) return lookupDivisionByZero;
      throw new SmartFormulaCalculationError('公式不能除以零', SMART_FORMULA_DIV_ZERO);
    }
    switch (op) { case '+': return finite(x + y); case '-': return finite(x - y); case '*': return finite(x * y); case '/': return finite(x / y); case '%': return finite(x % y); case '^': return finite(x ** y); }
  }
  function binaryRange(op, left, right, arrayExpression, retainDivisionError = false) {
    const leftColumn = isColumn(left), rightColumn = isColumn(right);
    if (leftColumn && rightColumn) {
      const label = arrayExpression === 'conditional-lookup' ? 'LOOKUP 的条件列' : op === '&' ? 'XLOOKUP 中用于拼接的列' : undefined;
      validateAlignedRanges(left, right, label);
    }
    const column = leftColumn ? left : right;
    const length = column.values.length;
    chargeArrayWork(length);
    const values = new Array(length);
    for (let index = 0; index < length; index++) {
      const a = leftColumn ? left.values[index] : left, b = rightColumn ? right.values[index] : right;
      if (arrayExpression === 'filter' && (a instanceof SmartFormulaCalculationError || b instanceof SmartFormulaCalculationError)) {
        values[index] = a instanceof SmartFormulaCalculationError ? a : b;
        continue;
      }
      const value = binary(op, a, b, retainDivisionError);
      if (op === '&') chargeArrayWork(value.length);
      values[index] = value;
    }
    const result = createSmartFormulaColumn(values, { rowAxis: rowAxis(column) });
    if (column[horizontalRange]) result[horizontalRange] = true;
    return result;
  }
  function findText(values, fromColumn = false) {
    const [needle, source] = values.map(toText);
    const start = values.length > 2 ? arithmeticNumber(values[2]) : 1;
    if (!Number.isSafeInteger(start) || start < 1 || start > Math.max(1, source.length)) {
      throw new SmartFormulaCalculationError('FIND 的开始位置超出文本范围');
    }
    if (fromColumn) chargeArrayWork(needle.length + source.length);
    const offset = source.indexOf(needle, start - 1);
    if (offset < 0) throw new SmartFormulaCalculationError('FIND 找不到指定的文本');
    return offset + 1;
  }
  function findTextColumn(values, source) {
    for (const value of values) {
      if (isColumn(value)) validateAlignedRanges(source, value, 'FIND 的参数列');
    }
    chargeArrayWork(source.values.length);
    const results = source.values.map((_, index) => {
      try { return findText(values.map(value => isColumn(value) ? value.values[index] : value), true); }
      catch (error) {
        if (!(error instanceof SmartFormulaCalculationError)) throw error;
        return error;
      }
    });
    const result = createSmartFormulaColumn(results, { rowAxis: rowAxis(source) });
    if (source[horizontalRange]) result[horizontalRange] = true;
    return result;
  }
  function calculateSort(node) {
    const { name, args } = node;
    const requireColumn = input => {
      const column = evaluate(input);
      if (!isColumn(column) || column[horizontalRange]) throw new SmartFormulaCalculationError(`${name} 需要整列数据或单列数组`);
      return column;
    };
    const readDirection = input => {
      const direction = input ? scalar(evaluate(input)) ?? 1 : 1;
      if (direction !== 1 && direction !== -1) throw new SmartFormulaCalculationError(`${name} 的排序方向须为 1 或 -1`);
      return direction;
    };
    const source = requireColumn(args[0]);
    if (name === 'SORT') {
      const index = args[1] ? scalar(evaluate(args[1])) ?? 1 : 1;
      if (index !== 1) throw new SmartFormulaCalculationError('SORT 的单列排序位置须为 1');
      const direction = readDirection(args[2]);
      const byColumn = args[3] ? scalar(evaluate(args[3])) ?? false : false;
      if (byColumn !== false && byColumn !== 0) throw new SmartFormulaCalculationError('SORT 单列数组的按列参数须为 FALSE');
      return sortedFormulaArray(source, [{ column: source, direction }], name, chargeArrayWork);
    }
    const keys = [];
    for (let index = 1; index < args.length; index += 2) {
      const column = requireColumn(args[index]);
      validateAlignedRanges(source, column, 'SORTBY 的数据列和依据列');
      keys.push({ column, direction: readDirection(args[index + 1]) });
    }
    return sortedFormulaArray(source, keys, name, chargeArrayWork);
  }
  function calculateFilter(node) {
    const source = evaluate(node.args[0]), mask = evaluate(node.args[1], 'filter');
    if (!isColumn(source) || !isColumn(mask)) throw new Error('FILTER 需要整列数据和对应的条件列');
    validateAlignedRanges(source, mask);
    chargeArrayWork(source.values.length);
    const matches = source.values.filter((_, index) => filterIncludes(mask.values[index]));
    if (matches.length) return arrayResult(matches, source);
    if (node.args[2]) return arrayResult([scalar(evaluate(node.args[2]))], source);
    throw new SmartFormulaCalculationError('FILTER 没有符合条件的记录');
  }
  function evaluateArrayCall(node, calculate) {
    const cache = arrayFrame ? undefined : arrayCallCache(node, chargeProjectionArrayWork);
    const cached = cache?.get(node);
    if (cached instanceof SmartFormulaCalculationError) throw cached;
    if (cached) return cached;
    try {
      const result = calculate(node);
      cache?.set(node, result);
      return result;
    } catch (error) {
      // Budget errors can depend on the preceding work for this cell.
      if (error instanceof SmartFormulaCalculationError) cache?.set(node, error);
      throw error;
    }
  }
  function valueAt(column, index) {
    const value = column.values[index];
    if (column[literalArray] && value instanceof SmartFormulaCalculationError) throw value;
    return value;
  }
  function indexPosition(value, maximum, message) {
    const position = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
    if (!Number.isSafeInteger(position) || position < 1) throw new SmartFormulaCalculationError(message);
    if (position > maximum) throw new SmartFormulaCalculationError(message, SMART_FORMULA_REF);
    return position;
  }
  function evaluate(node, arrayExpression) {
    if (node.arrayWidth && !arrayFrame) {
      const values = new Array(node.arrayWidth);
      const frame = { index: 0, scalars: new WeakMap() };
      arrayFrame = frame;
      try {
        for (; frame.index < values.length; frame.index++) {
          try { values[frame.index] = scalar(evaluateNode(node, arrayExpression)); }
          catch (error) {
            if (!(error instanceof SmartFormulaCalculationError)) throw error;
            values[frame.index] = error;
          }
          if (typeof values[frame.index] === 'string') chargeArrayWork(values[frame.index].length);
        }
      } finally {
        arrayFrame = undefined;
      }
      const result = arrayResult(values);
      result[literalArray] = true;
      if (node.arrayDirection !== 'vertical') result[horizontalRange] = true;
      return result;
    }
    if (!arrayFrame || node.arrayWidth) return evaluateNode(node, arrayExpression);
    // A scalar subtree runs once for all positions. Array consumers inside it
    // (for example SUM) evaluate their own arrays independently.
    const frame = arrayFrame;
    if (frame.scalars.has(node)) return frame.scalars.get(node);
    arrayFrame = undefined;
    try {
      const value = evaluateNode(node, arrayExpression);
      frame.scalars.set(node, value);
      return value;
    } finally {
      arrayFrame = frame;
    }
  }
  function evaluateNode(node, arrayExpression) {
    if (arrayFrame) chargeArrayWork(1);
    else if (++steps > 2048) throw new Error('公式计算超过限制');
    if (node.type === 'array') return node.values[arrayFrame.index];
    if (node.type === 'value') return node.value;
    if (node.type === 'invalidReference') throw new SmartFormulaCalculationError('公式引用已失效', SMART_FORMULA_REF);
    if (node.type === 'ref') return lookup(node.value);
    if (node.type === 'column') {
      if (!lookupColumn) throw new Error('此处不支持整列引用');
      return lookupColumn(node.tableId, node.fieldId);
    }
    if (node.type === 'rowRange') {
      if (!lookupRowRange) throw new Error('此处不支持本行字段范围引用');
      const range = lookupRowRange(node);
      chargeArrayWork(range.values.length);
      return { ...range, rowAxis: rowAxis(range), [horizontalRange]: true };
    }
    if (node.type === 'unary') return finite((node.op === '-' ? -1 : 1) * arithmeticNumber(scalar(evaluate(node.value))));
    if (node.type === 'percent') return arithmeticNumber(scalar(evaluate(node.value))) / 100;
    if (node.type === 'binary') {
      const rangeContext = node.op === '&' ? 'lookup' : 'filter';
      const context = arrayExpression === 'conditional-lookup' ? 'filter' : arrayExpression;
      if (context !== rangeContext) {
        const left = scalar(evaluate(node.left)), right = scalar(evaluate(node.right));
        if (node.op === '+' || node.op === '-') return binary(node.op, dateOrTimeOperand(node.left, left), dateOrTimeOperand(node.right, right));
        return binary(node.op, left, right);
      }
      const left = evaluate(node.left, arrayExpression), right = evaluate(node.right, arrayExpression);
      return isColumn(left) || isColumn(right) ? binaryRange(node.op, left, right, arrayExpression) : binary(node.op, left, right);
    }
    if (node.name === 'FORMULATEXT') {
      const [reference] = node.args;
      if (reference.type === 'invalidReference') return evaluate(reference);
      if (reference.type !== 'ref' && reference.type !== 'column') {
        throw new SmartFormulaCalculationError('FORMULATEXT 需要直接引用一个公式字段');
      }
      const source = readFormulaText?.(reference.tableId, reference.fieldId ?? reference.value);
      if (typeof source !== 'string') throw new SmartFormulaCalculationError('FORMULATEXT 引用的字段没有可读取的公式', SMART_FORMULA_NA);
      return finite(source);
    }
    if (sheetMetadataFunctions.has(node.name)) {
      const [reference] = node.args;
      if (reference?.type === 'invalidReference') return evaluate(reference);
      if (reference && reference.type !== 'ref' && reference.type !== 'column') {
        if (node.name === 'SHEET') {
          const title = reference.type === 'rowRange' ? undefined : evaluate(reference);
          const index = typeof title === 'string' ? tableTitles.indexOf(title) : -1;
          if (index >= 0 && index === tableTitles.lastIndexOf(title)) return index + 1;
          throw new SmartFormulaCalculationError('SHEET 需要唯一的表项名称或直接字段引用');
        }
        throw new SmartFormulaCalculationError(`${node.name} 需要直接引用一个字段，或省略参数`);
      }
      const table = readTableMetadata?.(reference?.tableId);
      if (!table) throw new SmartFormulaCalculationError(`${node.name} 无法读取数据表信息`);
      return node.name === 'SHEET' ? table.number : table.title;
    }
    if (node.name === 'SHEETSNAME') {
      const [reference, resultDirection, worksheetRange] = node.args;
      if (reference) throw new SmartFormulaCalculationError('SHEETSNAME 的引用参数须省略');
      const direction = resultDirection ? evaluate(resultDirection) : 0;
      const scope = worksheetRange ? evaluate(worksheetRange) : 0;
      if (direction !== 0 && direction !== 1 || scope !== 0 && scope !== 1) {
        throw new SmartFormulaCalculationError('SHEETSNAME 的结果方向与名称范围须为 0 或 1');
      }
      const index = readTableMetadata?.()?.number - 1;
      const result = arrayResult(scope === 1 ? tableTitles.filter((_, position) => position !== index) : tableTitles);
      result[sheetNamesArray] = direction === 0 ? 'horizontal' : 'vertical';
      return result;
    }
    if (node.name === 'IF') return evaluate(node.args[scalar(evaluate(node.args[0])) ? 1 : 2]);
    if (node.name === 'SWITCH') {
      const key = scalar(evaluate(node.args[0]));
      for (let index = 1; index + 1 < node.args.length; index += 2) {
        const match = scalar(evaluate(node.args[index]));
        if (key === match || match === null && isBlank(key)) return evaluate(node.args[index + 1]);
      }
      if (node.args.length % 2 === 0) return evaluate(node.args.at(-1));
      throw new SmartFormulaCalculationError('SWITCH 找不到匹配值', SMART_FORMULA_NA);
    }
    if (node.name === 'IFS') {
      for (let index = 0; index < node.args.length; index += 2) {
        const condition = scalar(evaluate(node.args[index]));
        if (typeof condition !== 'boolean' && condition !== 0 && condition !== 1) {
          throw new SmartFormulaCalculationError('IFS 的条件须返回 TRUE、FALSE 或数值 1、0');
        }
        if (condition) return evaluate(node.args[index + 1]);
      }
      throw new SmartFormulaCalculationError('IFS 没有为 TRUE 的条件', SMART_FORMULA_NA);
    }
    if (node.name === 'IFNA' || node.name === 'IFERROR') {
      let result;
      // FIND produces one result per source row in a FILTER condition. Keep other
      // IFERROR calls on their established scalar or explicit array-result path.
      const guarded = node.args[0];
      const filterCondition = node.name === 'IFERROR' && arrayExpression === 'filter'
        && guarded.type === 'call' && guarded.name === 'FIND';
      try { result = evaluate(node.args[0], filterCondition ? arrayExpression : undefined); }
      catch (error) {
        if (!(error instanceof SmartFormulaCalculationError) || node.name === 'IFNA' && error.code !== SMART_FORMULA_NA) throw error;
        result = evaluate(node.args[1]);
        if (filterCondition) return scalar(result) ?? '';
      }
      if (filterCondition && isColumn(result) && !isArrayResult(result)) {
        chargeArrayWork(result.values.length);
        if (!result.values.some(value => value instanceof SmartFormulaCalculationError)) return result;
        const fallback = scalar(evaluate(node.args[1])) ?? '';
        const values = result.values.map(value => value instanceof SmartFormulaCalculationError ? fallback : value);
        const repaired = createSmartFormulaColumn(values, { rowAxis: rowAxis(result) });
        if (result[horizontalRange]) repaired[horizontalRange] = true;
        return repaired;
      }
      return node.name === 'IFNA' || isArrayResult(result) ? result : scalar(result) ?? '';
    }
    if (typeChecks.has(node.name)) {
      let value;
      try { value = scalar(evaluate(node.args[0])); }
      catch (error) {
        if (!(error instanceof SmartFormulaCalculationError)) throw error;
        return node.name === 'ERROR.TYPE' ? smartFormulaErrorType(error) : node.name === 'ISERROR';
      }
      if (node.name === 'ISNUMBER') return Number.isFinite(value);
      if (node.name === 'ISTEXT') return typeof value === 'string';
      if (node.name === 'ERROR.TYPE') throw new SmartFormulaCalculationError('ERROR.TYPE 的参数没有计算错误', SMART_FORMULA_NA);
      return false;
    }
    if (node.name === 'FILTER') return evaluateArrayCall(node, calculateFilter);
    if (node.name === 'UNIQUE') {
      const source = evaluate(node.args[0]);
      if (!isColumn(source)) throw new Error('UNIQUE 需要整列数据或数组结果');
      if (!uniqueColumns.has(source)) {
        chargeArrayWork(source.values.length);
        uniqueColumns.set(source, arrayResult([...new Set(source.values)], source));
      }
      return uniqueColumns.get(source);
    }
    if (node.name === 'SORT' || node.name === 'SORTBY') return evaluateArrayCall(node, calculateSort);
    if (node.name === 'INDEX') {
      const [range, rowNumber, columnNumber] = node.args;
      const source = evaluate(range), position = scalar(evaluate(rowNumber));
      if (!isColumn(source)) throw new Error('INDEX 需要整列数据或数组结果');
      if (columnNumber && (source[sheetNamesArray] === 'horizontal' || source[literalArray] && source[horizontalRange])) {
        const column = scalar(evaluate(columnNumber));
        const label = source[literalArray] ? '横向数组' : '表名称数组';
        const message = `INDEX 的行号和列号须在${label}范围内`;
        indexPosition(position, 1, message);
        return valueAt(source, indexPosition(column, source.values.length, message) - 1);
      }
      const row = indexPosition(position, source.values.length, 'INDEX 的行号须为范围内的正整数');
      if (columnNumber) {
        const message = 'INDEX 的显式列号仅支持单列数据中的 1';
        if (source[horizontalRange]) throw new SmartFormulaCalculationError(message);
        indexPosition(scalar(evaluate(columnNumber)), 1, message);
      }
      return valueAt(source, row - 1);
    }
    if (node.name === 'LOOKUP') {
      const [searchKey, searchVector, resultVector] = node.args;
      const key = scalar(evaluate(searchKey));
      const conditional = searchVector.type === 'binary' && searchVector.op === '/' && searchVector.left.type === 'value'
        && searchVector.left.value === 0 && isLookupCondition(searchVector.right);
      let source;
      if (conditional) {
        const divisor = evaluate(searchVector.right, 'conditional-lookup');
        // Preserve errors only for the row-wise division in 0/(condition).
        source = isColumn(divisor) ? binaryRange('/', 0, divisor, 'conditional-lookup', true) : binary('/', 0, divisor);
      } else source = evaluate(searchVector);
      const result = resultVector ? evaluate(resultVector) : source;
      if (!isColumn(source) || !isColumn(result)) {
        throw new SmartFormulaCalculationError('LOOKUP 需要整列数据、本行字段范围或单列数组');
      }
      if (source.values.length !== result.values.length) {
        throw new SmartFormulaCalculationError('LOOKUP 的查找范围和返回范围须长度一致');
      }
      if (conditional) validateAlignedRanges(source, result, 'LOOKUP 的条件列和返回列');
      const index = approximateLookupPosition(source, key, chargeArrayWork);
      if (index === undefined) throw new SmartFormulaCalculationError('LOOKUP 找不到匹配值', SMART_FORMULA_NA);
      return result.values[index];
    }
    if (node.name === 'XLOOKUP') {
      const [lookupKey, search, returns, fallback, matchMode, searchMode] = node.args;
      const key = scalar(evaluate(lookupKey));
      const isConcatenation = operand => operand.type === 'binary' && operand.op === '&';
      const evaluateRange = operand => evaluate(operand, 'lookup');
      const readRange = operand => isConcatenation(operand) || operand.type === 'array'
        ? evaluateArrayCall(operand, evaluateRange) : evaluateRange(operand);
      const source = readRange(search), result = readRange(returns);
      if (!isColumn(source) || !isColumn(result) || source.values.length !== result.values.length) {
        throw new Error('XLOOKUP 需要长度一致的查找列和返回列');
      }
      if (isConcatenation(search) || isConcatenation(returns)) {
        validateAlignedRanges(source, result, 'XLOOKUP 中使用拼接的查找列和返回列');
      }
      const mode = matchMode ? scalar(evaluate(matchMode)) : 0;
      if (![-1, 0, 1, 2].includes(mode)) {
        throw new SmartFormulaCalculationError('XLOOKUP 的匹配模式须为 0（精确）、-1（精确或下一较小值）、1（精确或下一较大值）或 2（通配符）');
      }
      const direction = searchMode ? scalar(evaluate(searchMode)) : 1;
      if (![-2, -1, 1, 2].includes(direction)) {
        throw new SmartFormulaCalculationError('XLOOKUP 的搜索模式须为 1（从首条）、-1（从末条）、2（升序二分）或 -2（降序二分）');
      }
      let index;
      if (Math.abs(direction) === 2) {
        if (mode === 2) throw new SmartFormulaCalculationError('XLOOKUP 的通配符匹配不支持二分搜索');
        const values = search.type === 'column' && source.ordinals && Number.isSafeInteger(key) ? source.ordinals : source.values;
        index = binaryXlookupPosition(values, key, mode, direction, chargeArrayWork);
      } else if (mode === 2 && typeof key === 'string') {
        index = wildcardXlookupPosition(source, key, direction, chargeArrayWork);
      } else {
        const fromEnd = direction === -1;
        // Sequence ordinals are unique, regardless of the requested search direction.
        index = search.type === 'column' && source.ordinals && Number.isSafeInteger(key)
          ? source.matchOrdinal(key) : source.match(key, fromEnd);
        if (index === undefined && (mode === -1 || mode === 1)) {
          index = approximateXlookupPosition(source, key, mode, fromEnd, chargeArrayWork);
        }
      }
      if (index !== undefined) return valueAt(result, index);
      if (fallback) return scalar(evaluate(fallback));
      throw new SmartFormulaCalculationError('XLOOKUP 找不到匹配值', SMART_FORMULA_NA);
    }
    if (conditionalAggregates.has(node.name)) {
      const valueColumn = evaluate(node.args[0]), ranges = [], criteria = [];
      const axis = valueColumn?.rowAxis ?? node.args[0].tableId;
      const count = conditionalCounts.has(node.name);
      for (let index = count ? 0 : 1; index < node.args.length; index += 2) {
        const range = index === 0 ? valueColumn : evaluate(node.args[index]);
        if (!isColumn(valueColumn) || !isColumn(range) || (range.rowAxis ?? node.args[index].tableId) !== axis
          || range.values.length !== valueColumn.values.length) {
          throw new Error(`${node.name} 的${count ? '条件列' : '值列和条件列'}须来自同一数据表且长度一致`);
        }
        ranges.push(range);
        criteria.push(scalar(evaluate(node.args[index + 1])));
      }
      evaluateConditional ??= createSmartFormulaConditionalEvaluator();
      return finite(evaluateConditional(node, valueColumn, ranges, criteria, count));
    }
    if (node.name === 'AND') return node.args.every(arg => Boolean(scalar(evaluate(arg))));
    if (node.name === 'OR') return node.args.some(arg => Boolean(scalar(evaluate(arg))));
    if (textExtractors.has(node.name)) {
      const result = extractText(node.name, node.args.slice(0, 5).map(arg => scalar(evaluate(arg))));
      if (result !== undefined) return finite(result);
      if (node.args[5]) return scalar(evaluate(node.args[5]));
      throw new SmartFormulaCalculationError(`${node.name} 找不到指定的分隔符`, SMART_FORMULA_NA);
    }
    let values = node.args.map(arg => evaluate(arg));
    if (node.name === 'FIND' && arrayExpression === 'filter') {
      const source = values.find(isColumn);
      if (source) return findTextColumn(values, source);
    }
    if (aggregates.has(node.name)) return aggregate(node.name, values);
    if (node.name === 'RANK') return rankNumber(values);
    if (orderStatistics.has(node.name)) return orderStatistic(node.name, values);
    if (node.name === 'COUNTBLANK') {
      const value = values[0];
      return isColumn(value) ? value.values.length - value.stats().filled : Number(isBlank(value));
    }
    if (node.name === 'TEXTJOIN') return joinText(values);
    if (node.name === 'NETWORKDAYS') {
      const [start, end, holiday] = values;
      return smartFormulaWorkdays(node.name, scalar(start), scalar(end), holidayValues(holiday));
    }
    if (node.name === 'WORKDAY' || node.name === 'WORKDAY.INTL') {
      const [start, days, third, fourth] = values;
      const international = node.name === 'WORKDAY.INTL';
      return smartFormulaWorkday(node.name, scalar(start), arithmeticNumber(scalar(days)),
        international ? scalar(third) : undefined, holidayValues(international ? fourth : third));
    }
    values = values.map(scalar);
    switch (node.name) {
      case 'NOT': return !values[0];
      case 'ISBLANK': return isBlank(values[0]);
      case 'DATE': return smartFormulaDateSerial(...values);
      case 'DATEDIF': return smartFormulaDateDifference(...values);
      case 'DATEVALUE': return smartFormulaDateValue(values[0]);
      case 'DAYS': return smartFormulaDays(values[0], values[1]);
      case 'DAYS360': return smartFormulaDays360(...values);
      case 'YEARFRAC': return smartFormulaYearFrac(...values);
      case 'TIME': return smartFormulaTime(...values.map(arithmeticNumber));
      case 'TIMEVALUE': return smartFormulaTimeValue(values[0]);
      case 'EDATE': case 'EOMONTH': return smartFormulaMonthOffset(node.name, values[0], arithmeticNumber(values[1]));
      case 'WEEKDAY': return smartFormulaWeekday(...values);
      case 'WEEKNUM': return smartFormulaWeekNumber(...values);
      case 'NETWORKDAYS.PLUS': return smartFormulaWorkdays(node.name, values[0], values[1], undefined, countCalendarWorkdays);
      case 'TODAY': case 'NOW': return (readClock ??= createSmartFormulaClock())(node.name);
      case 'YEAR': case 'MONTH': case 'DAY': return smartFormulaDatePart(values[0], node.name);
      case 'HOUR': case 'MINUTE': case 'SECOND': return smartFormulaClockPart(values[0], node.name);
      case 'CONCAT': case 'CONCATENATE': return finite(values.map(value => value ?? '').join(''));
      case 'TEXT': return finite(formatSmartFormulaText(values[0], node.textMask ?? parseSmartFormulaTextMask(values[1], maxFormulaTextLength)));
      case 'LEN': return String(values[0] ?? '').length;
      case 'LEFT': case 'RIGHT': return finite(sliceText(node.name, values[0], 1, values.length > 1 ? arithmeticNumber(values[1]) : 1));
      case 'MID': return finite(sliceText(node.name, values[0], arithmeticNumber(values[1]), arithmeticNumber(values[2])));
      case 'MIDB':
        return finite(sliceSmartFormulaByteText(toText(values[0]), arithmeticNumber(values[1]),
          arithmeticNumber(values[2]), chargeArrayWork));
      case 'FIND': return findText(values, Boolean(arrayFrame));
      case 'SEARCH':
        return searchSmartFormulaText(toText(values[0]), toText(values[1]),
          values.length > 2 ? arithmeticNumber(values[2]) : 1, chargeArrayWork);
      case 'FINDB': case 'SEARCHB':
        return findSmartFormulaByteText(node.name, toText(values[0]), toText(values[1]),
          values.length > 2 ? arithmeticNumber(values[2]) : 1, chargeArrayWork);
      case 'SUBSTITUTE':
        return finite(substituteSmartFormulaText(toText(values[0]), toText(values[1]), toText(values[2]),
          values.length > 3 ? arithmeticNumber(values[3]) : undefined, maxFormulaTextLength));
      case 'TRIM': {
        const text = toText(values[0]);
        if (arrayFrame) chargeArrayWork(text.length);
        return finite(trimSmartFormulaText(text));
      }
      case 'EXACT': return toText(values[0]) === toText(values[1]);
      case 'CLEAN': return finite(cleanSmartFormulaText(toText(values[0])));
      case 'T': return finite(typeof values[0] === 'string' ? values[0] : '');
      case 'REPLACE':
        return finite(replaceSmartFormulaText(toText(values[0]), arithmeticNumber(values[1]), arithmeticNumber(values[2]),
          toText(values[3]), maxFormulaTextLength));
      case 'UNICODE': return smartFormulaUnicodeCodePoint(toText(values[0]));
      case 'UNICHAR': return smartFormulaUnicodeCharacter(arithmeticNumber(values[0]));
      case 'CHAR': {
        const code = Math.trunc(arithmeticNumber(values[0]));
        if (code < 1 || code > 255) throw new SmartFormulaCalculationError('CHAR 的编码须在 1 至 255 之间');
        return code <= 127 ? String.fromCharCode(code) : '\uFFFD';
      }
      case 'ASC': return finite(halfwidthSmartFormulaText(toText(values[0]), chargeArrayWork));
      case 'FIXED':
        return finite(formatSmartFormulaFixed(arithmeticNumber(values[0]), values[1] == null ? undefined : arithmeticNumber(values[1]), values[2]));
      case 'NUMBERVALUE':
        return parseSmartFormulaNumberValue(toText(values[0]), values[1] == null ? undefined : toText(values[1]),
          values[2] == null ? undefined : toText(values[2]));
      case 'ENCODEURL': return encodeSmartFormulaUrl(toText(values[0]), maxFormulaTextLength);
      case 'NUMBERSTRING': {
        const number = arithmeticNumber(values[0]), type = arithmeticNumber(values[1]);
        if (!Number.isSafeInteger(number) || number <= 0) throw new SmartFormulaCalculationError('NUMBERSTRING 需要正整数');
        if (type === 1 || type === 2) return formatSmartChineseNumber(number, type === 1 ? 'lower' : 'upper');
        if (type === 3) return Array.from(String(number), digit => '〇一二三四五六七八九'[Number(digit)]).join('');
        throw new SmartFormulaCalculationError('NUMBERSTRING 的转换类型须为 1、2 或 3');
      }
      case 'REPT': {
        const text = toText(values[0]);
        const count = arithmeticNumber(values[1]);
        if (count < 0) throw new SmartFormulaCalculationError('REPT 的重复次数不能为负数');
        if (text === '') return '';
        const repeats = Math.trunc(count);
        if (repeats * text.length > maxFormulaTextLength) throw new SmartFormulaCalculationError('REPT 的结果不能超过 32767 个字符');
        return text.repeat(repeats);
      }
      case 'VALUE': {
        const [value] = values;
        // A lookup can return one value as an array. Joining several values can turn 2 and 500 into 2,500.
        return smartFormulaValue(Array.isArray(value) && value.length === 1 ? value[0] : value);
      }
      case 'LOWER': return String(values[0] ?? '').toLowerCase();
      case 'UPPER': return String(values[0] ?? '').toUpperCase();
      case 'ABS': return Math.abs(numeric(values[0]));
      case 'INT': return Math.floor(arithmeticNumber(dateOrTimeOperand(node.args[0], values[0])));
      case 'EVEN': case 'ODD': {
        const value = arithmeticNumber(values[0]), magnitude = Math.ceil(Math.abs(value));
        const odd = node.name === 'ODD';
        if (odd && !Number.isSafeInteger(magnitude)) throw new SmartFormulaCalculationError('ODD 的结果超出可表示的奇数范围');
        const rounded = magnitude + Number(magnitude % 2 !== Number(odd));
        return value < 0 ? -rounded : rounded;
      }
      case 'EXP': return finite(Math.exp(arithmeticNumber(values[0])));
      case 'SQRT': return finite(Math.sqrt(arithmeticNumber(values[0])));
      case 'SIN': return Math.sin(arithmeticNumber(values[0]));
      case 'LOG': {
        const value = arithmeticNumber(values[0]), base = arithmeticNumber(values[1] ?? 10);
        if (value <= 0 || base <= 0 || base === 1) throw new SmartFormulaCalculationError('LOG 需要正数和不等于 1 的正底数');
        if (base === 10) return Math.log10(value);
        if (base === 2) return Math.log2(value);
        return finite(Math.log(value) / Math.log(base));
      }
      case 'POWER': return finite(arithmeticNumber(values[0]) ** arithmeticNumber(values[1]));
      case 'CEILING': case 'FLOOR': {
        const number = arithmeticNumber(values[0]), multiple = arithmeticNumber(values[1]);
        if (number === 0 || multiple === 0) return 0;
        if (Math.sign(number) !== Math.sign(multiple)) throw new SmartFormulaCalculationError(`${node.name} 的数值与舍入基数须同号`);
        const roundUp = node.name === 'CEILING';
        const ratio = number / multiple;
        if (ratio < 1) return roundUp ? multiple : 0;
        if (!Number.isFinite(ratio) || Math.abs(ratio - Math.round(ratio)) <= ratio * Number.EPSILON) return number;
        return finite((roundUp ? Math.ceil(ratio) : Math.floor(ratio)) * multiple);
      }
      case 'MOD': {
        const dividend = arithmeticNumber(values[0]), divisor = arithmeticNumber(values[1]);
        if (divisor === 0) throw new SmartFormulaCalculationError('公式不能除以零', SMART_FORMULA_DIV_ZERO);
        const remainder = dividend % divisor;
        if (remainder === 0) return 0;
        return Math.sign(remainder) === Math.sign(divisor) ? remainder : remainder + divisor;
      }
      case 'ROUND': { const digits = numeric(values[1] ?? 0); if (!Number.isInteger(digits) || Math.abs(digits) > 15) throw new SmartFormulaCalculationError('ROUND 小数位须在 -15 至 15 之间'); const factor = 10 ** digits; return finite(Math.round(numeric(values[0]) * factor) / factor); }
      case 'ROUNDUP': case 'ROUNDDOWN': {
        const value = arithmeticNumber(values[0]), digits = arithmeticNumber(values[1]);
        if (!Number.isInteger(digits) || Math.abs(digits) > 15) {
          throw new SmartFormulaCalculationError(`${node.name} 的小数位须在 -15 至 15 之间`);
        }
        if (value === 0) return 0;
        const scaled = shiftDecimal(Math.abs(value), digits);
        if (scaled >= Number.MAX_SAFE_INTEGER) return value;
        const nearest = Math.round(scaled);
        const stable = Math.abs(scaled - nearest) <= scaled * Number.EPSILON ? nearest : scaled;
        const units = node.name === 'ROUNDUP' ? Math.max(1, Math.ceil(stable)) : Math.floor(stable);
        return units ? finite(Math.sign(value) * shiftDecimal(units, -digits)) : 0;
      }
    }
    throw new Error('公式无效');
  }
  const result = evaluate(parsed.tree);
  return isArrayResult(result) ? valueAt(result, 0) ?? null : scalar(result);
}
