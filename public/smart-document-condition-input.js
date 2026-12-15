import { coerceSmartValue, smartDateParts, SMART_DOCUMENT_LIMITS, SMART_FILTER_OPERATORS, supportsSmartContactViewerFilter } from './core/smart-document.js';
import { supportsSmartFormulaDateOperand } from './core/smart-document-formula-format.js';
import { isSmartRelativeDateOperand, SMART_RELATIVE_DATE_LABELS, supportsSmartDateRangeFilter, supportsSmartDateValueFilter, supportsSmartRelativeDateFilter } from './core/smart-document-temporal.js';
import { formatSmartNumericRangeBound, parseSmartNumericRangeBound, supportsSmartNumericViewRange } from './core/smart-document-numeric-range.js';
import { parseSmartProgressValue } from './core/smart-document-progress.js';
import { smartIdCardExtractValueType } from './core/smart-document-id-card-extract.js';
import { smartInvoiceOutputType } from './core/smart-document-invoice.js';
import { smartOcrOutputType } from './core/smart-document-ocr.js';
import { smartExtractionOutputType } from './core/smart-document-extraction.js';
import { formatSmartPerson, isSmartPersonMetadataField } from './core/smart-document-query.js';
import { readSmartFilterInput, smartPersonFilterValueAttrs } from './smart-document-person-filter.js';
import { readSmartDateValueFilter, smartDateValueFilterMarkup } from './smart-document-date-values.js';
import { choiceTags, esc, fieldOption } from './smart-document-render.js';

const choiceTypes = new Set(['select', 'multiSelect', 'numbering']);
const conditionType = field => field?.type === 'invoiceResult' ? smartInvoiceOutputType(field)
  : field?.type === 'ocrResult' ? smartOcrOutputType(field)
  : field?.type === 'documentExtractionResult' ? smartExtractionOutputType(field) : smartIdCardExtractValueType(field);
export const isNumericSmartConditionField = field => ['number', 'currency', 'percent', 'progress', 'rating', 'accumulation', 'dateInterval', 'fieldCount', 'averageScore', 'periodGrowth'].includes(conditionType(field));
const dateTypes = new Set(['date', 'createdAt', 'updatedAt']);
const ranges = ['gt', 'gte', 'lt', 'lte'];
const blanks = ['empty', 'notEmpty'];
const equality = ['eq', 'ne'];
const membership = ['in', 'notIn'];
const choiceMenu = '[data-smart-condition-choices]';
const coloredChoices = 'data-smart-condition-colored-choices';
export const smartConditionUsesValue = operator => !blanks.includes(operator);

const dateInputAttrs = (type, step = '1') => `type="${type}"${type === 'datetime-local' ? ` step="${step}"` : ''}`;

function formulaDateInputType(field, operator, value) {
  if (!supportsSmartFormulaDateOperand(field, operator)) return 'text';
  const date = smartDateParts(value);
  if (date) return date.time ? 'datetime-local' : 'date';
  if (value !== undefined && value !== null && value !== '') return 'text';
  return field.formulaResultFormat.pattern.includes('HH:') ? 'datetime-local' : 'date';
}

export function smartFormulaDateOperandAttrs(field, operator, value) {
  if (!supportsSmartFormulaDateOperand(field, operator)) return '';
  const type = formulaDateInputType(field, operator, value);
  const original = typeof value === 'number' || type === 'datetime-local' && Boolean(value)
    ? ` data-formula-date-field="${esc(field.id)}" data-formula-date-operand="${esc(JSON.stringify(value))}"` : '';
  return `${dateInputAttrs(type)}${original}`;
}

export function syncSmartFormulaDateOperand(input, field, operator) {
  if (!input) return;
  syncConditionInputType(input, formulaDateInputType(field, operator, input.value));
}

function syncConditionInputType(input, type) {
  const value = input.value;
  if (input.type === type) return;
  input.type = type;
  if (type === 'datetime-local') input.step = '1';
  else input.removeAttribute('step');
  input.value = value;
}

const relativeDateControl = '[data-smart-relative-date]';
const dateRangeControl = '[data-smart-date-range]';
const numericRangeControl = '[data-smart-numeric-view-range]';
const dateValueControl = '[data-date-values-filter]';
const viewRangeOperator = { between: '介于' };

const supportsViewRange = field => supportsSmartDateRangeFilter(field) || supportsSmartNumericViewRange(field);

export function smartViewFilterOperators(field) {
  if (supportsSmartDateValueFilter(field)) return { dateValues: '指定值', ...SMART_FILTER_OPERATORS, ...viewRangeOperator };
  return supportsViewRange(field) ? { ...SMART_FILTER_OPERATORS, ...viewRangeOperator } : SMART_FILTER_OPERATORS;
}

function dateRangeOperandMarkup(field, value, useFieldPrecision = false) {
  const fieldShowsTime = field.dateFormat?.showTime === true || (field.type !== 'date' && !field.dateFormat);
  const boundInput = (side, label, name, dayBoundary) => {
    const parts = smartDateParts(value?.[side]);
    const showTime = parts && !useFieldPrecision ? Boolean(parts.time) : fieldShowsTime;
    const type = showTime ? 'datetime-local' : 'date';
    const bound = parts ? (showTime ? `${parts.day}T${parts.time || dayBoundary}` : parts.day) : '';
    return `<label><span>${label}</span><input ${dateInputAttrs(type)} data-smart-date-range-${side} name="${name}" value="${esc(bound)}" required></label>`;
  };
  return `<div class="sd-view-range-filter" data-smart-date-range="${esc(field.id)}">${boundInput('min', '开始日期', 'dateRangeMin', '00:00:00')}${boundInput('max', '结束日期', 'dateRangeMax', '23:59:59')}</div>`;
}

function readDateRangeOperand(range) {
  return { min: range.querySelector('[data-smart-date-range-min]').value, max: range.querySelector('[data-smart-date-range-max]').value };
}

const rangeShowsPercent = field => field.type === 'percent' || field.type === 'progress';

export function smartNumericRangeOperandMarkup(field, value, { button = false } = {}) {
  const labelSuffix = rangeShowsPercent(field) ? '（%）' : '';
  const inputAttrs = button ? 'type="number" step="any"' : `type="text"${field.type === 'number' ? '' : ' required'}`;
  const boundInput = (side, label) => `<label><span>${label}${labelSuffix}</span><input ${inputAttrs} inputmode="decimal"
    data-smart-numeric-range-${side} value="${esc(formatSmartNumericRangeBound(field.type, value?.[side]))}"></label>`;
  const wrapper = button ? 'class="sd-button-numeric-range"' : `class="sd-view-range-filter" data-smart-numeric-view-range="${esc(field.id)}"`;
  return `<div ${wrapper}>${boundInput('min', '下限')}${boundInput('max', '上限')}</div>`;
}

function readNumericRangeOperand(range, field) {
  function read(side, label) {
    const input = range.querySelector(`[data-smart-numeric-range-${side}]`);
    const raw = input.value;
    if (field.type === 'progress') return parseSmartProgressValue(raw);
    if (field.type === 'number' && !raw.trim()) return null;
    const value = parseSmartNumericRangeBound(field.type, field.type === 'percent' ? raw.trim().replace(/%$/, '') : raw);
    if (field.type === 'number' && !Number.isFinite(value)) {
      input.focus();
      throw Error(`介于范围的${label}须为有效数字`);
    }
    return value;
  }
  return { min: read('min', '下限'), max: read('max', '上限') };
}

function relativeDateOptions(field, operator, selected) {
  return '<option value="">固定日期</option>' + Object.entries(SMART_RELATIVE_DATE_LABELS)
    .filter(([id]) => supportsSmartRelativeDateFilter(field, operator, id))
    .map(([id, label]) => `<option value="${id}"${selected === id ? ' selected' : ''}>${esc(label)}</option>`).join('');
}

function relativeDateSelect(field, operator, selected) {
  return `<select name="relativeDate" data-smart-relative-date="${esc(operator)}" aria-label="日期条件值">${relativeDateOptions(field, operator, selected)}</select>`;
}

function fixedViewDateInputType(value) {
  const date = smartDateParts(value);
  if (date?.time) return 'datetime-local';
  return date || value == null || value === '' ? 'date' : 'text';
}

export function smartViewFilterOperandMarkup(field, operator, value, renderInput) {
  if (supportsSmartDateValueFilter(field, operator)) return renderInput('', 'hidden') + smartDateValueFilterMarkup(field, value);
  if (supportsSmartDateRangeFilter(field, operator)) return renderInput('', 'hidden') + dateRangeOperandMarkup(field, value);
  if (supportsSmartNumericViewRange(field, operator)) return renderInput('', 'hidden') + smartNumericRangeOperandMarkup(field, value);
  if (!supportsSmartRelativeDateFilter(field, operator)) return renderInput(value);
  const selected = isSmartRelativeDateOperand(value) ? value.relativeDate : '';
  const fixed = selected ? '' : value, type = fixedViewDateInputType(fixed);
  const attrs = `${dateInputAttrs(type)} data-smart-fixed-date-field="${esc(field.id)}"`
    + (type === 'datetime-local' ? ` data-smart-fixed-date-value="${esc(fixed)}"` : '');
  return relativeDateSelect(field, operator, selected) + renderInput(fixed, selected ? `${attrs} hidden` : attrs);
}

function syncSmartViewFilterInputType(input, field, operator) {
  const supportsFixedDate = supportsSmartRelativeDateFilter(field, operator);
  const previousDateField = input.dataset.smartFixedDateField;
  const preserveFixedDate = previousDateField && (previousDateField === field?.id || supportsFixedDate);
  if (!preserveFixedDate) {
    delete input.dataset.smartFixedDateField;
    delete input.dataset.smartFixedDateValue;
  }
  if (!supportsFixedDate) {
    syncSmartFormulaDateOperand(input, field, operator);
    return;
  }
  input.dataset.smartFixedDateField = field.id;
  syncConditionInputType(input, fixedViewDateInputType(preserveFixedDate ? input.value : ''));
}

function syncSmartRelativeDateFilter(input, field, operator) {
  const previous = input.previousElementSibling;
  const control = previous?.matches(relativeDateControl) ? previous : null;
  if (!supportsSmartRelativeDateFilter(field, operator)) {
    control?.remove();
    input.hidden = false;
    return;
  }
  if (!control) input.insertAdjacentHTML('beforebegin', relativeDateSelect(field, operator, ''));
  else if (control.dataset.smartRelativeDate !== operator) {
    control.innerHTML = relativeDateOptions(field, operator, control.value);
    control.dataset.smartRelativeDate = operator;
  }
  input.hidden = Boolean(input.previousElementSibling.value);
}

export function syncSmartViewFilterOperand(input, field, operatorControl) {
  const dateValues = operatorControl.querySelector('option[value="dateValues"]');
  if (supportsSmartDateValueFilter(field)) {
    if (!dateValues) operatorControl.insertAdjacentHTML('afterbegin', '<option value="dateValues">指定值</option>');
  } else if (dateValues) {
    if (operatorControl.value === 'dateValues') operatorControl.value = 'eq';
    dateValues.remove();
  }
  const between = operatorControl.querySelector('option[value="between"]');
  if (supportsViewRange(field)) {
    if (!between) operatorControl.insertAdjacentHTML('beforeend', `<option value="between">${viewRangeOperator.between}</option>`);
  } else if (between) {
    if (operatorControl.value === 'between') operatorControl.value = 'eq';
    between.remove();
  }
  const operator = operatorControl.value;
  syncSmartViewFilterInputType(input, field, operator);
  syncSmartRelativeDateFilter(input, field, operator);
  const sibling = input.nextElementSibling;
  const previousDateValue = sibling?.matches(dateValueControl) ? sibling : null;
  if (!supportsSmartDateValueFilter(field, operator)) previousDateValue?.remove();
  else {
    if (sibling?.matches(`${dateRangeControl}, ${numericRangeControl}`)) sibling.remove();
    if (!previousDateValue) input.insertAdjacentHTML('afterend', smartDateValueFilterMarkup(field));
    else if (previousDateValue.dataset.dateValuesFilter !== field.id) previousDateValue.outerHTML = smartDateValueFilterMarkup(field);
    input.hidden = true;
    return;
  }
  const range = input.nextElementSibling;
  const dateRange = supportsSmartDateRangeFilter(field, operator);
  const numericRange = supportsSmartNumericViewRange(field, operator);
  if (!dateRange && !numericRange) {
    if (range?.matches(`${dateRangeControl}, ${numericRangeControl}`)) range.remove();
    return;
  }
  input.hidden = true;
  if (!range?.matches(dateRange ? dateRangeControl : numericRangeControl)) {
    if (range?.matches(`${dateRangeControl}, ${numericRangeControl}`)) range.remove();
    input.insertAdjacentHTML('afterend', dateRange ? dateRangeOperandMarkup(field) : smartNumericRangeOperandMarkup(field));
  } else if (dateRange && range.dataset.smartDateRange !== field.id) {
    range.outerHTML = dateRangeOperandMarkup(field, readDateRangeOperand(range), true);
  } else if (numericRange && range.dataset.smartNumericViewRange !== field.id) range.outerHTML = smartNumericRangeOperandMarkup(field);
}

export function readSmartViewConditionOperand(input, field, operator) {
  if (supportsSmartDateValueFilter(field, operator)) return readSmartDateValueFilter(input.nextElementSibling);
  if (supportsSmartDateRangeFilter(field, operator)) return readDateRangeOperand(input.nextElementSibling);
  if (supportsSmartNumericViewRange(field, operator)) return readNumericRangeOperand(input.nextElementSibling, field);
  const control = input.previousElementSibling;
  if (control?.matches(relativeDateControl) && control.value && supportsSmartRelativeDateFilter(field, operator, control.value)) {
    return { relativeDate: control.value };
  }
  const value = readSmartFilterInput(input, operator);
  if (supportsSmartRelativeDateFilter(field, operator) && input.dataset.smartFixedDateField === field.id) {
    const stored = input.dataset.smartFixedDateValue;
    const previous = smartDateParts(stored), current = smartDateParts(value);
    if (previous && current && previous.day === current.day && previous.time === current.time) return stored;
  }
  if (!supportsSmartFormulaDateOperand(field, operator) || input.dataset.formulaDateField !== field.id) return value;
  const original = JSON.parse(input.dataset.formulaDateOperand);
  if (typeof original === 'number') return value === String(original) ? original : value;
  const previous = smartDateParts(original), current = smartDateParts(value);
  return previous && current && previous.day === current.day && previous.time === current.time ? original : value;
}

export function smartConditionOperators(field) {
  const type = conditionType(field);
  if (type === 'checkbox') return [...equality, ...blanks];
  if (type === 'numbering' || type === 'multiSelect') return [...membership, ...equality, ...blanks];
  if (type === 'select') return [...equality, ...membership, ...blanks];
  if (isNumericSmartConditionField(field) || dateTypes.has(type) || type === 'time') return [...equality, ...ranges, ...blanks];
  return ['eq', 'ne', 'contains', 'notContains', 'startsWith', 'endsWith', ...membership, ...blanks,
    ...(['formula', 'lookup', 'statistic'].includes(field.type) ? ranges : [])];
}

export function smartConditionOperatorLabel(field, operator) {
  return operator === 'in' && choiceTypes.has(conditionType(field)) ? '指定值' : SMART_FILTER_OPERATORS[operator];
}

function choicesFor(field, getRecords, selected = []) {
  if (field.type === 'checkbox') return [{ id: 'true', title: '已勾选' }, { id: 'false', title: '未勾选' }];
  const byValue = new Map((field.options ?? []).map(value => [value, value]));
  const author = isSmartPersonMetadataField(field);
  for (const id of selected) {
    const value = author ? JSON.parse(id) : id;
    if (!byValue.has(id)) byValue.set(id, value?.personId ?? value);
  }
  for (const record of getRecords?.() ?? []) {
    const value = record.values[field.id];
    if (author) {
      if (value == null || value === '') continue;
      const label = formatSmartPerson(value);
      byValue.set(JSON.stringify(value.id ? { personId: value.id } : value), value.id && label !== value.id ? `${label} · ${value.id}` : label);
    } else {
      for (const item of Array.isArray(value) ? value : [value]) {
        if (item != null && item !== '') byValue.set(String(item), String(item));
      }
    }
  }
  return Array.from(byValue, ([id, title]) => ({ id, title }));
}

const choiceSummary = count => count ? `已选择 ${count} 项` : '选择值';

function coloredChoiceSummary(field, selected) {
  if (!selected.length) return choiceSummary(0);
  const visible = selected.slice(0, 2);
  const remaining = selected.length - visible.length;
  return `<span class="sd-automation-condition-tags">${choiceTags(field, visible)}${remaining ? `<span aria-hidden="true">+${remaining}</span>` : ''}</span>`;
}

export function smartConditionValueMarkup(field, operator, { value, getRecords, attr = '', booleanLabels, colorChoices = false, contactViewer = false } = {}) {
  if (!smartConditionUsesValue(operator)) return '';
  const type = conditionType(field);
  const multi = membership.includes(operator) || type === 'multiSelect' && Array.isArray(value);
  const author = isSmartPersonMetadataField(field) && !!getRecords && (multi || equality.includes(operator));
  const hasChoices = choiceTypes.has(type) && (type !== 'numbering' || !!getRecords) || type === 'checkbox' || author;
  const attrs = `data-smart-condition-value ${attr} aria-label="条件值"`;
  if (contactViewer && supportsSmartContactViewerFilter(field, operator)) {
    return `<input type="text" ${attrs} maxlength="${SMART_DOCUMENT_LIMITS.text}" autocomplete="off"
      placeholder="选择人员或输入 ID" ${smartPersonFilterValueAttrs(field, value)}>`;
  }
  if (hasChoices) {
    const selected = (Array.isArray(value) ? value : value == null ? [] : [value]).map(item => author ? JSON.stringify(item) : String(item));
    const encoding = author ? ' data-smart-condition-author' : '';
    if (multi) {
      const count = choiceSummary(selected.length);
      const label = colorChoices ? `指定值，${count}` : '指定值';
      const summary = colorChoices ? coloredChoiceSummary(field, selected) : count;
      return `<details class="sd-record-link-list-values" data-smart-condition-choices${colorChoices ? ` ${coloredChoices}` : ''}>
        <summary aria-label="${label}">${summary}</summary>
        <input type="hidden" ${attrs}${encoding} value="${esc(JSON.stringify(selected))}">
        <div class="sd-record-link-list-choice-options" data-smart-condition-options></div>
      </details>`;
    }
    const options = choicesFor(field, getRecords, selected).map(item => fieldOption(field.type === 'checkbox' && booleanLabels
      ? { ...item, title: booleanLabels[item.id] } : item, selected[0])).join('');
    return `<select ${attrs}${encoding}><option value="">选择值</option>${options}</select>`;
  }
  if (!multi && dateTypes.has(type)) {
    const metadata = type !== 'date', timestamp = metadata ? Date.parse(value) : NaN;
    let displayed = Number.isFinite(timestamp) ? new Date(timestamp + 8 * 3600000).toISOString().slice(0, -1) : value;
    const showTime = metadata || field.dateFormat?.showTime || (typeof displayed === 'string' && displayed.includes('T'));
    if (showTime && /^\d{4}-\d{2}-\d{2}$/.test(displayed)) displayed += 'T00:00';
    return `<input ${dateInputAttrs(showTime ? 'datetime-local' : 'date', metadata ? '0.001' : '1')} ${attrs} value="${esc(displayed)}">`;
  }
  if (!multi && field.type === 'time') return `<input type="time" step="1" ${attrs} value="${esc(value)}">`;
  const placeholder = multi ? '用逗号分隔' : field.type === 'percent' ? '例如 25%' : '输入条件值';
  const text = Array.isArray(value) ? value.join(', ') : value;
  return `<input type="text"${isNumericSmartConditionField(field) ? ' inputmode="decimal"' : ''} ${attrs} maxlength="${SMART_DOCUMENT_LIMITS.text}" autocomplete="off" placeholder="${placeholder}" value="${esc(text)}">`;
}

function typedOperand(raw, field) {
  const type = conditionType(field);
  if (field.type === 'checkbox') return raw === 'true';
  if (type === 'date') return coerceSmartValue({ type }, raw);
  if (field.type === 'time') return coerceSmartValue(field, raw.length === 5 ? `${raw}:00` : raw);
  if (dateTypes.has(field.type)) {
    if (/Z$/.test(raw)) return raw;
    return new Date(`${raw}+08:00`).toISOString();
  }
  if (!isNumericSmartConditionField(field)) return raw;
  const percent = raw.trim().endsWith('%') && (field.type === 'percent' || field.type === 'progress');
  const number = coerceSmartValue({ type: 'number' }, percent ? raw.trim().slice(0, -1) : raw);
  if (number == null) return undefined;
  return percent && field.type === 'percent' ? number / 100 : number;
}

export function readSmartConditionValue(control, field, operator) {
  if (!control?.value.trim()) return undefined;
  const author = control.hasAttribute('data-smart-condition-author');
  const raw = control.value;
  if (control.type === 'hidden') {
    const selected = JSON.parse(raw);
    return selected.length ? selected.map(item => author ? JSON.parse(item) : typedOperand(item, field)) : undefined;
  }
  if (author) return JSON.parse(raw);
  const value = readSmartFilterInput(control, operator);
  if (!Array.isArray(value)) return typedOperand(value, field);
  return value.length ? value.map(item => typedOperand(item, field)) : undefined;
}

export function bindSmartConditionChoices(root, fieldForMenu, getRecords) {
  root.addEventListener('input', event => {
    const control = event.target;
    if (!control.matches('[data-smart-condition-choice]')) return;
    const details = control.closest(choiceMenu);
    const entry = details.querySelector('[data-smart-condition-value]');
    const selected = new Set(JSON.parse(entry.value));
    if (!control.checked) selected.delete(control.value);
    else selected.add(control.value);
    const values = [...selected];
    entry.value = JSON.stringify(values);
    const summary = details.querySelector('summary');
    const field = details.hasAttribute(coloredChoices) && fieldForMenu(details);
    if (field) {
      summary.innerHTML = coloredChoiceSummary(field, values);
      summary.setAttribute('aria-label', `指定值，${choiceSummary(values.length)}`);
    } else summary.textContent = choiceSummary(values.length);
  });
  root.addEventListener('click', event => {
    const details = event.target.closest(`${choiceMenu} > summary`)?.parentElement;
    if (!details || details.open) return;
    const field = fieldForMenu(details);
    if (!field) return;
    const colorChoices = details.hasAttribute(coloredChoices);
    const selected = new Set(JSON.parse(details.querySelector('[data-smart-condition-value]').value));
    details.querySelector('[data-smart-condition-options]').innerHTML = choicesFor(field, getRecords, selected).map(choice => `<label>
      <input type="checkbox" data-smart-condition-choice value="${esc(choice.id)}"${selected.has(choice.id) ? ' checked' : ''}>
      ${colorChoices ? choiceTags(field, choice.id) : `<span>${esc(choice.title)}</span>`}
    </label>`).join('') || '<span class="sd-note">暂无可选值</span>';
  });
}
