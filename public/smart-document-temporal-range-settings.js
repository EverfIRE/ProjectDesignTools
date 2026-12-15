import { normalizeSmartTemporalRange, SMART_TEMPORAL_RANGE_LABELS } from './core/smart-document-temporal-range.js';
import { setFieldRangeSubmitBlocked } from './smart-document-field-validation.js';
import { controlValue, esc, inputMarkup } from './smart-document-render.js';

const rangeTypes = { date: { label: '日期', picker: '[data-date-picker-open]' }, time: { label: '时间', picker: '[data-time-picker-open]' } };
const comparisonSymbols = { after: '>', before: '<', onOrBefore: '<=', onOrAfter: '>=' };

export function temporalRangeSettingsMarkup(field) {
  return Object.entries(rangeTypes).map(([type, { label }]) => {
    const range = field?.[`${type}Range`];
    const options = Object.entries(SMART_TEMPORAL_RANGE_LABELS).map(([kind, name]) => {
      const symbol = comparisonSymbols[kind];
      const text = symbol ? `${name}(${symbol})` : name;
      return `<option value="${kind}"${(range?.kind ?? 'between') === kind ? ' selected' : ''}>${esc(text)}</option>`;
    }).join('');
    return `<div data-temporal-range="${type}" data-saved-range="${esc(JSON.stringify(range ?? null))}" hidden>
      <label><input type="checkbox" name="${type}RangeEnabled"${range ? ' checked' : ''}>限制${label}范围</label>
      <div data-temporal-range-bounds hidden>
        <select name="${type}RangeKind" aria-label="${label}范围条件">${options}</select>
        <div class="sd-temporal-range-values">
          <div data-temporal-range-minimum></div>
          <span data-temporal-range-separator aria-hidden="true">至</span>
          <div data-temporal-range-maximum></div>
        </div>
        <small class="sd-error" data-${type}-range-error role="status" hidden></small>
      </div>
    </div>`;
  }).join('');
}

function readBound(input) {
  const value = controlValue(input), stored = input.dataset.storedTimeValue;
  return value.length === 5 && stored?.length === 8 ? `${value}${stored.slice(5)}` : value;
}

export function readSmartTemporalRangeSettings(form, type) {
  const controls = form.elements, prefix = `${type}Range`;
  if (!controls[`${prefix}Enabled`].checked) return null;
  const kind = controls[`${prefix}Kind`].value, min = readBound(controls[`${prefix}Minimum`]);
  const range = kind === 'between' ? { kind, min, max: readBound(controls[`${prefix}Maximum`]) } : { kind, value: min };
  return normalizeSmartTemporalRange(type, range);
}

function bindRange(form, type, { label, picker }, update) {
  const root = form.querySelector(`[data-temporal-range="${type}"]`);
  const initial = JSON.parse(root.dataset.savedRange);
  const bounds = root.querySelector('[data-temporal-range-bounds]');
  const minimum = root.querySelector('[data-temporal-range-minimum]');
  const maximum = root.querySelector('[data-temporal-range-maximum]');
  const separator = root.querySelector('[data-temporal-range-separator]');
  const error = root.querySelector(`[data-${type}-range-error]`);
  const controls = form.elements, prefix = `${type}Range`;
  const enabled = controls[`${prefix}Enabled`], kind = controls[`${prefix}Kind`];
  const { dateTime, dateMarkRestDays } = controls;
  let timeMode;

  function renderBound(container, suffix, title, value, dateFormat) {
    const field = { type, title, dateFormat, timeFormat: 'HH:mm' };
    container.innerHTML = `${inputMarkup(field, value, `name="${prefix}${suffix}"`)}<span aria-hidden="true">请选择${label}</span>`;
    if (type === 'time') {
      const input = container.querySelector('input');
      input.parentElement.setAttribute('data-time-range-bound', '');
      input.step = '60';
      input.defaultValue = value?.slice(0, 5) ?? '';
      if (value) input.dataset.storedTimeValue = value;
    }
  }

  function renderBounds(showTime) {
    const min = timeMode === undefined ? initial?.min ?? initial?.value : readBound(controls[`${prefix}Minimum`]);
    const max = timeMode === undefined ? initial?.max : readBound(controls[`${prefix}Maximum`]);
    timeMode = showTime;
    root.toggleAttribute('data-datetime-bounds', showTime);
    const dateFormat = { showTime, markRestDays: dateMarkRestDays.checked };
    renderBound(minimum, 'Minimum', `${label}范围的开始${label}`, min, dateFormat);
    renderBound(maximum, 'Maximum', `${label}范围的结束${label}`, max, dateFormat);
  }

  function refresh(fieldType) {
    const supported = fieldType === type, active = supported && enabled.checked, between = kind.value === 'between';
    const displayMaximum = active && between;
    root.hidden = enabled.disabled = !supported;
    bounds.hidden = kind.disabled = !active;
    separator.hidden = maximum.hidden = !displayMaximum;
    const showTime = type === 'date' && dateTime.checked;
    if (supported && timeMode !== showTime) renderBounds(showTime);
    const min = controls[`${prefix}Minimum`], max = controls[`${prefix}Maximum`];
    if (min && max) {
      min.disabled = !active;
      max.disabled = !displayMaximum;
      min.required = active;
      max.required = displayMaximum;
      const title = `${label}范围的${between ? '开始' : '边界'}${label}`;
      min.setAttribute('aria-label', title);
      minimum.querySelector(picker).setAttribute('aria-label', `选择${title}`);
    }
    let message = '';
    let invalid = active && (!min.value || displayMaximum && !max.value);
    if (active && !invalid) {
      try { readSmartTemporalRangeSettings(form, type); }
      catch (issue) { message = issue.message; invalid = true; }
    }
    error.textContent = message;
    error.hidden = !message;
    return invalid;
  }

  root.addEventListener('input', update);
  kind.addEventListener('change', update);
  if (type === 'date') {
    dateTime.addEventListener('input', update);
    dateMarkRestDays.addEventListener('input', () => {
      for (const entry of root.querySelectorAll('[data-smart-date]')) entry.toggleAttribute('data-mark-rest-days', dateMarkRestDays.checked);
    });
  }
  return refresh;
}

export function bindSmartTemporalRangeSettings(form) {
  const update = () => refresh(form.elements.type.value);
  const date = bindRange(form, 'date', rangeTypes.date, update);
  const time = bindRange(form, 'time', rangeTypes.time, update);
  function refresh(type) {
    const dateInvalid = date(type), timeInvalid = time(type);
    setFieldRangeSubmitBlocked(form, 'temporalRange', dateInvalid || timeInvalid);
  }
  return refresh;
}
