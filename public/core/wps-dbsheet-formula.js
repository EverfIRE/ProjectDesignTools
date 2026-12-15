import { parseSmartFormula, resolveSmartBareCountifsScopes, resolveSmartBareCrossTableLookupKey, resolveSmartPackedFormulaColumn,
  resolveSmartBareDateScopes, resolveSmartBareLinkCount, resolveSmartPriorRecordRatio } from './smart-document-formula.js';
import { formatSmartFormulaResult, SMART_FORMULA_CURRENCIES, SMART_FORMULA_DATE_PATTERNS, SMART_FORMULA_TIME_PATTERNS } from './smart-document-formula-format.js';
import { projectSmartTable } from './smart-document-query.js';

const fieldKeys = new Set(['formula', 'number_format', 'value_type']);
const rawTypes = new Map([['Fvt_number', 'number'], ['Fvt_Text', 'string']]);
const dateMasks = new Map(Object.keys(SMART_FORMULA_DATE_PATTERNS).map(pattern => [
  pattern.toLowerCase().replace('dddd', 'aaaa'), pattern,
]));
const timeMasks = new Map(SMART_FORMULA_TIME_PATTERNS.flatMap(pattern => {
  const mask = pattern.toLowerCase();
  return pattern.endsWith('AM/PM') ? [[mask, pattern], [`[$-409]${mask}`, pattern]] : [[mask, pattern]];
}));
// Preserve the existing interpretation of a bare ¥ mask, which has no currency code.
const currencyCodes = new Map(Object.entries(SMART_FORMULA_CURRENCIES)
  .filter(([code]) => code !== 'JPY').map(([code, symbol]) => [symbol, code]));
const temporalLabels = { date:'日期', time:'时间' };
const arithmeticOperators = new Set(['+', '-', '*', '/']);
const comparisonOperators = new Set(['=', '==', '<>', '!=', '<', '>', '<=', '>=']);
const formulaTokens = /(?:(?:'(?<quotedRangeTable>(?:[^']|'')+)'|(?<bareRangeTable>[\p{L}\p{N}_-]+))!)?\[@\[(?<rangeStart>[^\[\]\r\n]+)\]\s*:\s*\[(?<rangeEnd>[^\[\]\r\n]+)\]\]|(?:'(?<quotedColumnTable>(?:[^']|'')+)'|(?<bareColumnTable>[\p{L}\p{N}_-]+))!\[(?<column>[^\[\]\r\n]+)\]|(?<literal>"(?:[^"]|"")*"|'(?:[^']|'')*')|\[(?<reference>[^\[\]\r\n]+)\]|(?<![\w.])(?<percent>(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*%|!(?!=)|\{[A-Za-z0-9_-]{1,64}\}|[\[\]{}%]/gu;

function isScalarArithmetic(node) {
  if (node.type === 'ref') return true;
  if (node.type === 'value') return typeof node.value === 'number';
  if (node.type === 'unary' || node.type === 'percent') return isScalarArithmetic(node.value);
  return node.type === 'binary' && arithmeticOperators.has(node.op)
    && isScalarArithmetic(node.left) && isScalarArithmetic(node.right);
}

function isKnownBareRangeArgument(call, argument, index) {
  if (call.name === 'FILTER' && index === 1) return isKnownFilterMask(argument);
  if (call.name === 'XLOOKUP' && (index === 1 || index === 2)) return isKnownXlookupRange(argument);
  if (argument?.type !== 'column') return false;
  switch (call.name) {
    // The parser puts the result range first for single-condition aggregates.
    case 'SUMIF':
    case 'AVERAGEIF': return index < 2;
    case 'SUMIFS':
    case 'AVERAGEIFS':
    case 'MINIFS':
    case 'MAXIFS': return index === 0 || index % 2 === 1;
    case 'COUNTIF':
    case 'COUNTIFS': return index % 2 === 0;
    case 'FILTER': return index === 0;
    case 'SHEET': return index === 0;
    case 'RANK': return index === 1;
    default: return false;
  }
}

function isKnownXlookupRange(node) {
  if (node?.type === 'column') return true;
  if (node?.type !== 'binary' || node.op !== '&') return false;
  const { left, right } = node;
  const scalar = operand => operand.type === 'ref' || operand.type === 'value';
  const leftRange = isKnownXlookupRange(left), rightRange = isKnownXlookupRange(right);
  return leftRange && (rightRange || scalar(right)) || rightRange && scalar(left);
}

function isKnownFilterMask(node) {
  if (node.type === 'column') return true;
  if (node.type === 'call' && node.name === 'IFERROR') {
    const [find, fallback] = node.args;
    if (find.type !== 'call' || find.name !== 'FIND') return false;
    const [needle, source, start] = find.args;
    const scalar = argument => argument.type === 'value' || isScalarArithmetic(argument);
    // The documented substring filter uses a whole text column as FIND's second argument.
    // Bare search terms, start positions and fallback values remain ambiguous.
    return source.type === 'column' && scalar(needle) && (!start || scalar(start)) && scalar(fallback);
  }
  if (node.type !== 'binary') return false;
  const { op, left, right } = node;
  if (op === '*') return isKnownFilterMask(left) && isKnownFilterMask(right);
  if (!comparisonOperators.has(op) || left.type !== 'column' && right.type !== 'column') return false;
  const scalar = left.type === 'column' ? right : left;
  return scalar.type === 'value' || isScalarArithmetic(scalar);
}

function isKnownBareTemporalTextArgument(call, argument, index, sourceFieldTypes) {
  if (call.name !== 'TEXT' || index !== 0 || argument?.type !== 'column' || argument.tableId !== null) return false;
  const type = sourceFieldTypes.get(argument.fieldId);
  return type === 'Date' && call.textMask?.withDay === true || type === 'Time' && call.textMask?.withDay === false;
}

function isKnownCompositeIdentifierFormula(node, sourceFieldTypes) {
  if (node.type !== 'call' || node.name !== 'CONCATENATE' || node.args.length !== 5) return false;
  const [category, firstSeparator, formattedDate, secondSeparator, orderNumber] = node.args;
  const textReference = argument => argument?.type === 'ref'
    && ['SingleLineText', 'MultiLineText'].includes(sourceFieldTypes.get(argument.value));
  const separator = argument => argument?.type === 'value' && argument.value === '-';
  if (!textReference(category) || !textReference(orderNumber) || !separator(firstSeparator) || !separator(secondSeparator)
    || formattedDate?.type !== 'call' || formattedDate.name !== 'TEXT') return false;
  const [date, mask] = formattedDate.args;
  return date?.type === 'ref' && sourceFieldTypes.get(date.value) === 'Date'
    && mask?.type === 'value' && typeof mask.value === 'string' && mask.value.toUpperCase() === 'YYYYMMDD';
}

function isKnownProfitTextFormula(node, sourceFieldTypes) {
  if (node.type !== 'call' || node.name !== 'TEXT' || !node.textMask?.numberSections) return false;
  const [difference] = node.args;
  if (difference.type !== 'binary' || difference.op !== '-') return false;
  return [difference.left, difference.right].every(argument => argument.type === 'ref'
    && ['Number', 'Currency'].includes(sourceFieldTypes.get(argument.value)));
}

function isKnownFixedDateDifference(node, sourceFieldTypes) {
  if (node.type !== 'call' || node.name !== 'DATEDIF') return false;
  const [start, end, unit] = node.args;
  return start.type === 'ref' && sourceFieldTypes.get(start.value) === 'Date'
    && end.type === 'call' && end.name === 'DATE'
    && end.args.every(argument => argument.type === 'value' && Number.isInteger(argument.value))
    && unit.type === 'value' && (unit.value === 'd' || unit.value === 'D');
}

function usesBareColumnsOnlyInKnownArguments(node, knownArgument) {
  if (node === null) return true;
  switch (node.type) {
    case 'column': return node.tableId !== null;
    case 'call':
      return node.args.every((arg, index) => knownArgument(node, arg, index) || usesBareColumnsOnlyInKnownArguments(arg, knownArgument));
    case 'binary': return usesBareColumnsOnlyInKnownArguments(node.left, knownArgument) && usesBareColumnsOnlyInKnownArguments(node.right, knownArgument);
    case 'unary':
    case 'percent': return usesBareColumnsOnlyInKnownArguments(node.value, knownArgument);
    case 'value':
    case 'array':
    case 'ref':
    case 'rowRange': return true;
    default: return false;
  }
}

function fieldsByNameFor({ sourceFields, fieldIds }) {
  const fieldsByName = new Map();
  for (const field of sourceFields) {
    fieldsByName.set(field.name, fieldsByName.has(field.name) ? null : fieldIds.get(field.id));
  }
  return fieldsByName;
}

export function indexWpsFormulaTables(indexes) {
  const tables = new Map();
  for (const index of indexes) {
    const { id, sheet: { name } } = index;
    tables.set(name, tables.has(name) ? null : { id, fieldsByName: fieldsByNameFor(index) });
  }
  return tables;
}

function readField(fieldsByName, name) {
  const id = fieldsByName.get(name);
  if (!id) throw Error(`无法唯一定位源字段「${name}」`);
  return id;
}

function readTable(tables, quoted, bare) {
  const name = bare ?? quoted.replaceAll("''", "'");
  const table = tables.get(name);
  if (!table) throw Error(`无法唯一定位源数据表「${name}」`);
  return table;
}

function compileFormula(source, tableId, fieldsByName, tables, sourceFieldTypes) {
  if (typeof source !== 'string' || source.length > 2048 || !source.trim().startsWith('=')) {
    throw Error('formula 须为以 = 开头、最多 2048 字符的公式文本');
  }
  let hasBareReference = false, hasPackedColumn = false;
  const rewrite = bareScope => source.replace(formulaTokens, (token, ...captures) => {
    const { quotedRangeTable, bareRangeTable, rangeStart, rangeEnd, quotedColumnTable, bareColumnTable,
      column, literal, reference, percent } = captures.at(-1);
    // Group WPS postfix literals so an adjacent + or - cannot turn % into remainder.
    if (percent !== undefined) return `(${percent}%)`;
    if (literal !== undefined || token === '{' || token === '}') return token;
    if (rangeStart !== undefined) {
      if ((quotedRangeTable ?? bareRangeTable) !== undefined && readTable(tables, quotedRangeTable, bareRangeTable).id !== tableId) {
        throw Error('跨表行范围缺少可确定的当前记录');
      }
      return `[@[${readField(fieldsByName, rangeStart)}]:[${readField(fieldsByName, rangeEnd)}]]`;
    }
    if (column !== undefined) {
      if (/^[@#]/u.test(column)) throw Error('带表名字段的引用范围编码尚无法确认');
      const table = readTable(tables, quotedColumnTable, bareColumnTable);
      return `${table.id}![${readField(table.fieldsByName, column)}]`;
    }
    if (token === '!') throw Error('跨表公式引用的 V7 编码尚无法确认');
    if (reference === undefined) throw Error('公式包含未识别的引用或运算符');
    if (reference.startsWith('#')) throw Error('整列引用的 V7 编码尚无法确认');
    const explicit = reference.startsWith('@'), name = explicit ? reference.slice(1) : reference;
    if (!explicit && !fieldsByName.has(name)) {
      const packed = resolveSmartPackedFormulaColumn(name,
        label => tables.get(label), (table, label) => table.fieldsByName.get(label));
      if (packed) {
        hasPackedColumn = true;
        return `${packed.table.id}![${packed.field}]`;
      }
    }
    const id = fieldsByName.get(name);
    if (!id || explicit && fieldsByName.has(reference)) throw Error(`无法唯一定位源字段「${name}」`);
    hasBareReference ||= !explicit;
    return `[${explicit ? '@' : bareScope}${id}]`;
  }).trim();
  const rowFormula = rewrite('@');
  if (hasBareReference && hasPackedColumn) {
    const lookup = resolveSmartBareCrossTableLookupKey(rewrite(''));
    if (lookup) return lookup;
  }
  let rowError;
  try {
    const { tree } = parseSmartFormula(rowFormula);
    // Preserve bare current-row references in verified WPS examples.
    if (!hasBareReference || isScalarArithmetic(tree) || isKnownCompositeIdentifierFormula(tree, sourceFieldTypes)
      || isKnownProfitTextFormula(tree, sourceFieldTypes) || isKnownFixedDateDifference(tree, sourceFieldTypes)) return rowFormula;
  } catch (error) {
    if (!hasBareReference) throw error;
    rowError = error;
  }

  const bareFormula = rewrite('');
  const countifs = resolveSmartBareCountifsScopes(bareFormula);
  if (countifs) return countifs;
  const linkCount = resolveSmartBareLinkCount(bareFormula, id => sourceFieldTypes.get(id) === 'Link');
  if (linkCount) return linkCount;
  const dateScopes = resolveSmartBareDateScopes(bareFormula, id => sourceFieldTypes.get(id) === 'Date');
  if (dateScopes) return dateScopes;

  // In these verified range arguments a bare name denotes a whole column.
  const columnFormula = rewrite('#');
  let tree;
  try { ({ tree } = parseSmartFormula(columnFormula)); }
  catch (error) { throw rowError ?? error; }
  if (usesBareColumnsOnlyInKnownArguments(tree, isKnownBareRangeArgument)) return columnFormula;
  const priorRecordRatio = resolveSmartPriorRecordRatio(columnFormula, tree);
  if (priorRecordRatio) return priorRecordRatio;
  // The documented date/time TEXT example uses bare names for the current row.
  if (!rowError && usesBareColumnsOnlyInKnownArguments(tree,
    (call, argument, index) => isKnownBareTemporalTextArgument(call, argument, index, sourceFieldTypes))) return rowFormula;
  throw Error('裸字段引用在此处可能指整列，请使用 [@字段名称] 明示当前记录后再导出');
}

function readFormat(mask) {
  if (mask == null || mask === '' || typeof mask === 'string' && /^general$/i.test(mask)) return;
  const percent = typeof mask === 'string' && /^0(?:\.(0{1,2}))?%$/u.exec(mask);
  if (percent) {
    return { kind: 'percent', decimalPlaces: percent[1]?.length ?? 0, showProgress: false };
  }
  const temporalMask = typeof mask === 'string' ? mask.toLowerCase().replace(/;@$/, '') : '';
  const date = dateMasks.get(temporalMask);
  if (date) return { kind: 'date', pattern: date };
  const time = timeMasks.get(temporalMask);
  if (time) return { kind: 'time', pattern: time };
  const number = typeof mask === 'string' && /^([$€£¥])?(#,##)?0(?:\.(0{1,4}))?(?:_ )?$/.exec(mask);
  if (number) {
    const [, symbol, grouping, decimals] = number;
    const decimalPlaces = decimals?.length ?? 0, useGrouping = Boolean(grouping);
    if (symbol && decimalPlaces <= 3) return { kind: 'currency', code: currencyCodes.get(symbol), decimalPlaces, useGrouping };
    if (!symbol && (!useGrouping || decimalPlaces === 0 || decimalPlaces === 2)) return { kind: 'number', decimalPlaces, useGrouping };
  }
  throw Error('number_format 暂无法在络简中保留');
}

/** Import supported formulas and compare the original values before saving. */
export function createWpsFormulaMapper(index, tables) {
  const { id, sheet, sourceFields, sourceRecords, fieldIds, recordIds } = index;
  const fieldsByName = tables.get(sheet.name)?.fieldsByName ?? fieldsByNameFor(index);
  const sourceFieldTypes = new Map(sourceFields.map(field => [fieldIds.get(field.id), field.type]));
  const formulas = new Map();
  return {
    field(source) {
      const data = source.data;
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error('Formula.data 须为对象');
      const unknown = Object.keys(data).find(key => !fieldKeys.has(key));
      if (unknown !== undefined) throw Error(`Formula.data 含有未识别的配置 ${unknown}`);
      const rawType = rawTypes.get(data.value_type);
      // WPS can leave the result type empty while returning the original scalar value.
      if (data.value_type !== undefined && data.value_type !== '' && !rawType) {
        throw Error('value_type 缺少可确认的原始结果类型');
      }
      const formula = data.formula === '' ? '' : compileFormula(data.formula, id, fieldsByName, tables, sourceFieldTypes);
      const formulaResultFormat = readFormat(data.number_format);
      const temporalLabel = temporalLabels[formulaResultFormat?.kind];
      if (temporalLabel && rawType === 'string') throw Error(`${temporalLabel}显示格式需要公式返回数字序列值`);
      formulas.set(source.id, { id: fieldIds.get(source.id), title: source.name, unconfigured: formula === '',
        rawType, formulaResultFormat, temporalLabel, expected: new Map() });
      return { formula, ...(formulaResultFormat ? { formulaResultFormat } : {}) };
    },
    value(source, value, recordId) {
      const spec = formulas.get(source.id);
      if (!spec || value == null || spec.unconfigured && value === '') return;
      if (typeof value !== 'string' && !Number.isFinite(value) || spec.rawType && typeof value !== spec.rawType) {
        throw Error('公式结果须为与 value_type 一致的原始数值或文本');
      }
      if (spec.temporalLabel && value !== ''
        && (typeof value !== 'number' || formatSmartFormulaResult(spec.formulaResultFormat, value) === undefined)) {
        throw Error(`公式${spec.temporalLabel}结果须为可显示的数字序列值`);
      }
      spec.expected.set(recordIds.get(recordId), value);
    },
    verify(document, now) {
      if (!formulas.size || !sourceRecords.length) return;
      const { records } = projectSmartTable(document, { tableId: id, options: { filters: [], sorts: [], groups: [] }, now });
      const byId = new Map(records.map(record => [record.id, record]));
      for (const row of sourceRecords) {
        const recordId = recordIds.get(row.id), record = byId.get(recordId);
        for (const { id: fieldId, title, expected } of formulas.values()) {
          const error = record.issues.find(issue => issue.fieldId === fieldId && issue.code === 'formula');
          if (error || record.values[fieldId] !== (expected.get(recordId) ?? null)) {
            const suffix = error ? `计算失败（${error.message}）` : '计算结果与 WPS 原始值不同';
            throw Error(`「${sheet.name}」记录 ${row.id}：字段「${title}」的${suffix}`);
          }
        }
      }
    },
  };
}
