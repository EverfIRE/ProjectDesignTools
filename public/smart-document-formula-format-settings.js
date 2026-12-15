import { SMART_FORMULA_CURRENCIES, SMART_FORMULA_DATE_PATTERNS, SMART_FORMULA_PERCENT_PRECISIONS, SMART_FORMULA_TIME_PATTERNS } from './core/smart-document-formula-format.js';

const labels = { default: '默认格式', number: '数值', date: '日期', time: '时间', percent: '百分比', currency: '货币' };
const formatChoices = { default: ['default'], number: ['number', 'currency', 'percent'], date: ['date'], time: ['time'] };
const formatDefaults = {
  default: null,
  number: { kind: 'number', decimalPlaces: 2, useGrouping: false },
  date: { kind: 'date', pattern: 'YYYY-MM-DD' },
  time: { kind: 'time', pattern: 'HH:mm' },
};
const dateFields = new Set(['date', 'createdAt', 'updatedAt']);
const numberFields = new Set(['number', 'currency', 'percent', 'progress', 'rating']);
const dateFunctions = new Set(['DATE', 'DATEVALUE', 'EDATE', 'EOMONTH', 'TODAY', 'NOW', 'WORKDAY', 'WORKDAY.INTL']);
const timeFunctions = new Set(['TIME', 'TIMEVALUE']);
const numberFunctions = new Set([
  'DATEDIF', 'DAYS', 'DAYS360', 'YEARFRAC', 'YEAR', 'MONTH', 'DAY', 'HOUR', 'MINUTE', 'SECOND', 'WEEKDAY', 'WEEKNUM',
  'NETWORKDAYS', 'NETWORKDAYS.PLUS', 'FIND', 'SEARCH', 'FINDB', 'SEARCHB', 'LEN', 'VALUE', 'NUMBERVALUE', 'UNICODE',
  'ERROR.TYPE', 'SHEET',
]);
const defaultFunctions = new Set(['AND', 'OR', 'NOT', 'ISBLANK', 'ISERROR', 'ISNUMBER', 'ISTEXT', 'EXACT', 'SHEETSNAME']);
const sourceFunctions = new Set(['FILTER', 'INDEX', 'SORT', 'SORTBY', 'UNIQUE']);
const comparisons = new Set(['=', '==', '!=', '<>', '<', '<=', '>', '>=']);
const temporal = new Set(['date', 'time']);
const currencyNames = { CNY: '人民币', JPY: '日元', USD: '美元', EUR: '欧元', GBP: '英镑' };
const timeExamples = { 'HH:mm': '14:26', 'HH:mm:ss': '14:26:30', 'h:mm AM/PM': '2:26 PM', 'h:mm:ss AM/PM': '2:26:30 PM',
  '[h]:mm': '累计时长（27:05）', '[h]:mm:ss': '累计时长（27:05:07）' };
const option = (id, name, current) => `<option value="${id}"${id === current ? ' selected' : ''}>${name}</option>`;
const options = (entries, current) => Object.entries(entries).map(([id, name]) => option(id, name, current)).join('');
const precisionLabel = places => places ? `保留${places}位小数` : '整数';
const percentLabel = places => places === 0 ? '百分比' : places === 2 ? '百分比（小数点）' : precisionLabel(places);
const percentOptions = (choices, current) => choices.map(places => option(places, percentLabel(places), current)).join('');

function fieldFamily(field) {
  if (dateFields.has(field?.type)) return 'date';
  if (field?.type === 'time') return 'time';
  if (numberFields.has(field?.type)) return 'number';
  if (field?.type === 'formula') {
    const kind = field.formulaResultFormat?.kind;
    return ['currency', 'percent'].includes(kind) ? 'number' : kind;
  }
  return field ? 'default' : undefined;
}

function branchFamily(kinds) {
  if (kinds.includes(undefined)) return;
  const formatted = new Set(kinds.filter(kind => kind !== 'default'));
  return formatted.size === 1 ? [...formatted][0] : 'default';
}

export function formulaResultFamily(node, readField, readFunctionGroup) {
  if (!node) return 'default';
  const family = value => formulaResultFamily(value, readField, readFunctionGroup);
  if (node.type === 'value') return typeof node.value === 'number' ? 'number' : 'default';
  if (node.type === 'array') {
    if (node.values.every(value => typeof value === 'number')) return 'number';
    if (node.values.every(value => typeof value !== 'number')) return 'default';
    return;
  }
  if (node.type === 'ref') return fieldFamily(readField(node.value));
  if (node.type === 'column') return fieldFamily(readField(node.fieldId, node.tableId));
  if (node.type === 'percent' || node.type === 'unary') return 'number';
  if (node.type === 'binary') {
    if (comparisons.has(node.op) || node.op === '&') return 'default';
    if (node.op === '+' || node.op === '-') {
      const left = family(node.left), right = family(node.right);
      const forwardOffset = temporal.has(left) && right === 'number' || left === 'date' && right === 'time';
      const swappedOffset = node.op === '+' && (
        left === 'number' && temporal.has(right) || left === 'time' && right === 'date'
      );
      if (forwardOffset || swappedOffset) return 'date';
    }
    return 'number';
  }
  if (node.type !== 'call') return;
  const { name, args } = node;
  // The fallback in XLOOKUP does not determine the display type of the return column.
  if (name === 'XLOOKUP') return family(args[2]);
  if (sourceFunctions.has(name)) return family(args[0]);
  if (name === 'INT') {
    const [input] = args;
    if (input.type === 'ref' || input.type === 'column') {
      return readField(input.fieldId ?? input.value, input.tableId)?.type === 'date' ? 'date' : 'number';
    }
    if (input.type === 'binary' && family(input) === 'date'
        || input.type === 'call' && dateFunctions.has(input.name)) return 'date';
    return 'number';
  }
  if (name === 'IF') return branchFamily(args.slice(1).map(family));
  if (name === 'IFS') return branchFamily(args.filter((_, index) => index % 2 === 1).map(family));
  if (name === 'IFERROR' || name === 'IFNA') return branchFamily(args.map(family));
  if (dateFunctions.has(name)) return 'date';
  if (timeFunctions.has(name)) return 'time';
  if (numberFunctions.has(name) || ['数值函数', '统计函数'].includes(readFunctionGroup(name))) return 'number';
  if (defaultFunctions.has(name) || readFunctionGroup(name) === '文本函数') return 'default';
}

export function confirmedFormulaResultFormat(current, family, resetIncompatible) {
  const choices = formatChoices[family];
  return resetIncompatible && choices && !choices.includes(current?.kind ?? 'default')
    ? formatDefaults[family] : current;
}

export function updateFormulaFormatChoices(form, family, resetIncompatible = false) {
  const controls = form.elements;
  const select = controls.formulaResultKind;
  let kind = select.value;
  let choices = formatChoices[family];
  if (choices && !choices.includes(kind)) {
    if (resetIncompatible) {
      kind = family;
      if (kind === 'number') controls.formulaNumberPrecision.value = `${formatDefaults.number.decimalPlaces}:0`;
      if (kind === 'date') controls.formulaDatePattern.value = formatDefaults.date.pattern;
      if (kind === 'time') controls.formulaTimePattern.value = formatDefaults.time.pattern;
    } else {
      choices = undefined;
    }
  }
  select.innerHTML = choices ? choices.map(value => option(value, labels[value], kind)).join('') : options(labels, kind);
  const percent = controls.formulaPercentPrecision;
  const numericChoices = choices === formatChoices.number;
  let percentPrecision = Number(percent.value);
  if (numericChoices && select.dataset.formulaResultFamily !== 'number') {
    if (kind !== 'number') controls.formulaNumberPrecision.value = '2:0';
    if (kind !== 'currency') controls.formulaCurrencyPrecision.value = '2:1';
    if (kind !== 'percent') percentPrecision = 2;
  }
  select.dataset.formulaResultFamily = choices ? family : '';
  const keepPercent = kind === 'percent' ? percentPrecision : 2;
  percent.innerHTML = percentOptions(numericChoices ? SMART_FORMULA_PERCENT_PRECISIONS.filter(places => places !== 1 || keepPercent === 1)
    : SMART_FORMULA_PERCENT_PRECISIONS, percentPrecision);
  const time = controls.formulaTimePattern;
  const currentTime = time.value;
  time.innerHTML = SMART_FORMULA_TIME_PATTERNS.filter(pattern => !choices || pattern === currentTime || !pattern.startsWith('[h]'))
    .map(pattern => option(pattern, timeExamples[pattern], currentTime)).join('');
}

function dateOptions(current) {
  // Keep an existing hyphenated timestamp selected without adding it to the default choices.
  return Object.entries(SMART_FORMULA_DATE_PATTERNS)
    .filter(([id]) => id === current || !id.startsWith('YYYY-MM-DD HH:'))
    .map(([id, name]) => option(id, name, current)).join('');
}

function precisionOptions(plain, grouped, selected) {
  return [...plain.map(places => [places, false]), ...grouped.map(places => [places, true])].map(([places, grouping]) => {
    const value = `${places}:${Number(grouping)}`;
    const label = `${precisionLabel(places)}${grouping ? '（千分位）' : ''}`;
    return option(value, label, `${selected.decimalPlaces}:${Number(selected.useGrouping)}`);
  }).join('');
}

export function formulaResultSettingsMarkup(field) {
  const current = field?.formulaResultFormat, kind = current?.kind ?? 'default';
  const number = kind === 'number' ? current : { decimalPlaces: 0, useGrouping: false };
  const currency = kind === 'currency' ? current : { code: 'CNY', decimalPlaces: 2, useGrouping: false };
  const percent = kind === 'percent' ? current : { decimalPlaces: 0, showProgress: false };
  const datePattern = kind === 'date' ? current.pattern : 'YYYY/MM/DD', timePattern = kind === 'time' ? current.pattern : 'HH:mm';
  return `<div data-field-display-format="formula" hidden>
    <label class="sd-setting-label">数字格式<select name="formulaResultKind">${options(labels, kind)}</select></label>
    <label data-formula-result-subformat="default" class="sd-setting-label" hidden>精度<select disabled><option>默认精度</option></select></label>
    <label data-formula-result-subformat="number" class="sd-setting-label" hidden>精度<select name="formulaNumberPrecision">${precisionOptions([0, 1, 2, 3, 4], [0, 2], number)}</select></label>
    <label data-formula-result-subformat="date" class="sd-setting-label" hidden>精度<select name="formulaDatePattern">${dateOptions(datePattern)}</select></label>
    <label data-formula-result-subformat="time" class="sd-setting-label" hidden>精度<select name="formulaTimePattern">${SMART_FORMULA_TIME_PATTERNS.map(id => option(id, timeExamples[id], timePattern)).join('')}</select></label>
    <div data-formula-result-subformat="percent" class="sd-formula-percent-format" hidden>
      <label class="sd-setting-label">精度<select name="formulaPercentPrecision">${percentOptions(SMART_FORMULA_PERCENT_PRECISIONS, percent.decimalPlaces)}</select></label>
      <label class="sd-display-format-check"><input type="checkbox" name="formulaProgress"${percent.showProgress ? ' checked' : ''}>进度条</label>
    </div>
    <div data-formula-result-subformat="currency" class="sd-formula-currency-format" hidden>
      <label class="sd-setting-label">单位<select name="formulaCurrencyCode">${Object.entries(SMART_FORMULA_CURRENCIES).map(([code, symbol]) => option(code, `${currencyNames[code]}（${code === 'CNY' ? '￥' : symbol}）`, currency.code)).join('')}</select></label>
      <label class="sd-setting-label">精度<select name="formulaCurrencyPrecision">${precisionOptions([0, 1, 2, 3], [0, 1, 2, 3], currency)}</select></label>
    </div>
  </div>`;
}

export function showFormulaResultSettings(root, kind) {
  for (const section of root.querySelectorAll('[data-formula-result-subformat]')) section.hidden = section.dataset.formulaResultSubformat !== kind;
}

export function readFormulaResultSettings(controls) {
  const kind = controls.formulaResultKind.value;
  if (kind === 'default') return null;
  if (kind === 'date') return { kind, pattern: controls.formulaDatePattern.value };
  if (kind === 'time') return { kind, pattern: controls.formulaTimePattern.value };
  if (kind === 'percent') return { kind, decimalPlaces: Number(controls.formulaPercentPrecision.value), showProgress: controls.formulaProgress.checked };
  const [places, grouping] = (kind === 'currency' ? controls.formulaCurrencyPrecision : controls.formulaNumberPrecision).value.split(':');
  const precision = { decimalPlaces: Number(places), useGrouping: grouping === '1' };
  return kind === 'currency' ? { kind, code: controls.formulaCurrencyCode.value, ...precision } : { kind, ...precision };
}
