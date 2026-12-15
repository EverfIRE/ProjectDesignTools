import { smartFormulaLocalDate } from './smart-document-formula-format.js';
import { SmartFormulaCalculationError } from './smart-document-formula-error.js';
import { compileSmartFormulaWildcard, matchesSmartFormulaWildcard } from './smart-document-formula-text.js';

const comparisonPrefix = /^(<=|>=|<>|=|<|>)([\s\S]*)$/;
const decimal = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
const resultKey = Symbol('conditional aggregate result');
const wildcardMarker = /[*?]|~~/u;
const projectionWorkLimit = 2_000_000;
const indexStorageLimit = 120_000;
const scanStorageLimit = 24_000;
const add = (previous, value) => (previous ?? 0) + value;
const maximum = (previous, value) => previous === undefined || value > previous ? value : previous;
const minimum = (previous, value) => previous === undefined || value < previous ? value : previous;
const accumulateMean = (previous, value) => previous ? [previous[0] + value, previous[1] + 1] : [value, 1];

function scalarKey(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value)) return value;
}

function dateKey(value) {
  if (value == null || value === '') return null;
  const date = smartFormulaLocalDate(value);
  if (date) return date.length === 10 ? `${date}T00:00:00` : date;
}

function readCondition(input, { date, numeric, keys, ordinals }, readPattern) {
  const expression = typeof input === 'string' && comparisonPrefix.exec(input);
  const operator = expression ? expression[1] : '=';
  const ordered = operator !== '=' && operator !== '<>';
  let operand = expression ? expression[2] : input;
  let ordinalOrder = false;
  if (expression && (numeric || date || ordinals && ordered)) {
    const trimmed = operand.trim();
    if (decimal.test(trimmed)) {
      const number = Number(trimmed);
      ordinalOrder = Boolean(ordinals && ordered && Number.isFinite(number));
      if (numeric || date || ordinalOrder) operand = number;
    }
  }
  const pattern = !date && typeof operand === 'string' && (operator === '=' || operator === '<>') ? readPattern(operand) : undefined;
  return { operator, operand: date ? dateKey(operand) : scalarKey(operand), keys: ordinalOrder ? ordinals : keys, pattern, ordinalOrder };
}

function compare(left, right, operator) {
  if (left === undefined || right === undefined) return false;
  if (operator === '=') return left === right;
  if (operator === '<>') return left !== right;
  if (left == null || right == null || typeof left !== typeof right || typeof left === 'boolean') return false;
  if (operator === '<') return left < right;
  if (operator === '<=') return left <= right;
  if (operator === '>') return left > right;
  return left >= right;
}

function groupFor(groups, keys, insert = false) {
  for (const key of keys) {
    if (key === undefined) return;
    if (!groups.has(key)) {
      if (!insert) return;
      groups.set(key, new Map());
    }
    groups = groups.get(key);
  }
  return groups;
}

// A single ordered condition can share cumulative results within each equality group.
function aggregateIndex(values, conditions, orderIndex, update) {
  const groups = new Map(), orderedGroups = [];
  const order = orderIndex === -1 ? undefined : conditions[orderIndex];
  const equals = conditions.filter(({ operator }) => operator === '=');
  for (let row = 0; row < values.length; row++) {
    const value = values[row];
    if (value === undefined) continue;
    const keys = equals.map(rule => rule.keys[row]);
    const rank = order?.keys[row];
    if (order) {
      if (typeof rank !== 'string' && typeof rank !== 'number') continue;
      keys.push(typeof rank);
    }
    const group = groupFor(groups, keys, true);
    if (!group) continue;
    if (!order) group.set(resultKey, update(group.get(resultKey), value));
    else {
      if (!group.has(resultKey)) {
        const rows = [];
        group.set(resultKey, rows);
        orderedGroups.push(rows);
      }
      group.get(resultKey).push([rank, value]);
    }
  }
  const direction = order?.operator.startsWith('>') ? -1 : 1;
  for (const rows of orderedGroups) {
    rows.sort(([left], [right]) => (left === right ? 0 : left < right ? -1 : 1) * direction);
    let running;
    for (const item of rows) {
      running = update(running, item[1]);
      item[1] = running;
    }
  }
  return operands => {
    const keys = operands.filter((_, index) => index !== orderIndex);
    if (order) keys.push(typeof operands[orderIndex]);
    const result = groupFor(groups, keys)?.get(resultKey);
    if (!order || !result) return result;
    let start = 0, end = result.length;
    while (start < end) {
      const middle = Math.floor((start + end) / 2);
      if (compare(result[middle][0], operands[orderIndex], order.operator)) start = middle + 1;
      else end = middle;
    }
    return result[start - 1]?.[1];
  };
}

export function createSmartFormulaConditionalEvaluator() {
  const columnData = new WeakMap(), indexes = new WeakMap(), scans = new WeakMap();
  const patterns = new Map();
  let remainingWork = projectionWorkLimit, indexedStorage = 0, scanStorage = 0;
  function charge(cost) {
    if (cost > remainingWork) throw new Error('公式条件汇总计算超过限制');
    remainingWork -= cost;
  }
  function dataFor(column) {
    if (!columnData.has(column)) {
      charge(column.values.length);
      const keys = column.values.map(column.date ? dateKey : scalarKey);
      columnData.set(column, {
        keys, date: column.date, ordinals: column.ordinals,
        numeric: column.numeric || keys.some(Number.isFinite) && keys.every(key => key === null || Number.isFinite(key)),
      });
    }
    return columnData.get(column);
  }
  function readPattern(value) {
    if (!wildcardMarker.test(value)) return;
    if (patterns.has(value)) return patterns.get(value);
    charge(value.length);
    const pattern = compileSmartFormulaWildcard(value);
    if (patterns.size < 64) patterns.set(value, pattern);
    return pattern;
  }
  return (node, column, ranges, criteria, count) => {
    const sum = node.name === 'SUMIF' || node.name === 'SUMIFS';
    const average = node.name === 'AVERAGEIF' || node.name === 'AVERAGEIFS';
    const finish = result => {
      if (!average) return result ?? 0;
      if (!result) throw new SmartFormulaCalculationError(`${node.name} 没有可用于计算平均值的匹配数值`);
      return result[0] / result[1];
    };
    const values = count ? column.values : dataFor(column).keys;
    const conditions = ranges.map((range, index) => readCondition(criteria[index], dataFor(range), readPattern));
    const operands = conditions.map(({ operand }) => operand);
    if (operands.includes(undefined)) return finish();
    const update = average ? accumulateMean : count || sum ? add : node.name === 'MINIFS' ? minimum : maximum;
    const aggregateValue = value => {
      if (count) return 1;
      if (Number.isFinite(value) || !sum && !average && column.date && typeof value === 'string') return value;
    };
    const operators = conditions.map(({ operator }) => operator);
    const orderIndex = operators.findIndex(operator => operator !== '=');
    const canIndex = !conditions.some(({ pattern }) => pattern) && (orderIndex === -1
      || operators[orderIndex] !== '<>' && operators.slice(orderIndex + 1).every(operator => operator === '='));
    const work = values.length * (conditions.length + 1);
    const conditionKey = conditions.map(({ operator, ordinalOrder }) => ordinalOrder ? `${operator}:ordinal` : operator).join(',');
    const indexKey = [node.name, ...ranges, conditionKey];
    const existingIndex = indexes.get(column);
    let indexed = canIndex && existingIndex && groupFor(existingIndex, indexKey)?.get(resultKey);
    // Keep cached indexes bounded even when criteria use different operators per record.
    const storage = work + indexKey.length;
    if (!indexed && canIndex && indexedStorage + storage <= indexStorageLimit) {
      charge(work + (orderIndex === -1 ? 0 : values.length * Math.ceil(Math.log2(Math.max(values.length, 1)))));
      if (!existingIndex) indexes.set(column, new Map());
      indexed = aggregateIndex(values.map(aggregateValue), conditions, orderIndex, update);
      groupFor(indexes.get(column), indexKey, true).set(resultKey, indexed);
      indexedStorage += storage;
    }
    if (indexed) return finish(indexed(operands));

    const scanKey = [...indexKey, ...operands], existingScan = scans.get(column);
    const cached = existingScan && groupFor(existingScan, scanKey)?.get(resultKey);
    if (cached !== undefined) return finish(cached);
    charge(work);
    let result;
    for (let row = 0; row < values.length; row++) {
      const value = aggregateValue(values[row]);
      if (value !== undefined && conditions.every(({ keys, operand, operator, pattern }) => {
        const key = keys[row];
        if (!pattern) return compare(key, operand, operator);
        return key !== undefined && matchesSmartFormulaWildcard(key, pattern, charge) === (operator === '=');
      })) {
        result = update(result, value);
      }
    }
    result ??= null;
    if (scanStorage + scanKey.length <= scanStorageLimit) {
      if (!existingScan) scans.set(column, new Map());
      groupFor(scans.get(column), scanKey, true).set(resultKey, result);
      scanStorage += scanKey.length;
    }
    return finish(result);
  };
}
