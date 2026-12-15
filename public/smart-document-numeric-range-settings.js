import {
  formatSmartNumericRangeBound, normalizeSmartNumericRange, parseSmartNumericRangeBound,
  SMART_NUMERIC_RANGE_LABELS, supportsSmartNumericRange,
} from './core/smart-document-numeric-range.js';
import { esc } from './smart-document-render.js';
import { setFieldRangeSubmitBlocked } from './smart-document-field-validation.js';

export function numericRangeSettingsMarkup(field) {
  const range = field?.numericRange;
  const legacyPositive = range?.kind === 'positive';
  const kind = legacyPositive ? 'greaterThan' : range?.kind ?? 'between';
  const min = formatSmartNumericRangeBound(field?.type, legacyPositive ? 0 : range?.min ?? range?.value);
  const max = formatSmartNumericRangeBound(field?.type, range?.max);
  const options = Object.entries(SMART_NUMERIC_RANGE_LABELS).map(([key, label]) =>
    `<option value="${key}"${key === kind ? ' selected' : ''}>${label}</option>`).join('');
  return `<div data-numeric-range${legacyPositive ? ' data-legacy-positive' : ''} hidden>
    <label><input type="checkbox" name="numericRangeEnabled"${range ? ' checked' : ''}>限定数据范围</label>
    <div data-numeric-range-bounds hidden>
      <select name="numericRangeKind" aria-label="数据范围条件">${options}</select>
      <div data-numeric-range-bound>
        <input type="text" inputmode="decimal" name="numericRangeMinimum" aria-label="范围下限" placeholder="请输入" value="${esc(min)}">
        <span data-numeric-range-unit aria-hidden="true" hidden>%</span>
      </div>
      <span data-numeric-range-separator aria-hidden="true" hidden>至</span>
      <div data-numeric-range-bound hidden>
        <input type="text" inputmode="decimal" name="numericRangeMaximum" aria-label="范围上限" placeholder="请输入" value="${esc(max)}">
        <span data-numeric-range-unit aria-hidden="true" hidden>%</span>
      </div>
    </div>
    <small class="sd-error" data-numeric-range-error role="status" hidden></small>
  </div>`;
}

export function bindSmartNumericRangeSettings(form, originalType) {
  const wrapper = form.querySelector('[data-numeric-range]');
  const bounds = wrapper.querySelector('[data-numeric-range-bounds]');
  const separator = wrapper.querySelector('[data-numeric-range-separator]');
  const error = wrapper.querySelector('[data-numeric-range-error]');
  const units = wrapper.querySelectorAll('[data-numeric-range-unit]');
  const { numericRangeEnabled: toggle, numericRangeKind: kind, numericRangeMinimum: min, numericRangeMaximum: max } = form.elements;
  const drafts = new Map();
  let previous = originalType;

  function show(type) {
    const supported = supportsSmartNumericRange(type);
    if (type !== previous) {
      if (supportsSmartNumericRange(previous)) {
        drafts.set(previous, { enabled: toggle.checked, kind: kind.value, min: min.value, max: max.value });
      }
      const draft = drafts.get(type);
      toggle.checked = draft?.enabled ?? false;
      kind.value = draft?.kind ?? 'between';
      min.value = draft?.min ?? '';
      max.value = draft?.max ?? '';
      previous = type;
    }
    const active = supported && toggle.checked;
    const between = kind.value === 'between';
    const showMaximum = active && between;
    wrapper.hidden = toggle.disabled = !supported;
    bounds.hidden = kind.disabled = min.disabled = !active;
    max.parentElement.hidden = separator.hidden = max.disabled = !showMaximum;
    bounds.toggleAttribute('data-numeric-range-between', showMaximum);
    const percent = type === 'percent';
    bounds.toggleAttribute('data-numeric-range-percent', percent);
    min.required = active;
    max.required = showMaximum;
    const unitLabel = percent ? '百分比' : '';
    min.setAttribute('aria-label', unitLabel + (between ? '范围下限' : '范围边界'));
    max.setAttribute('aria-label', unitLabel + '范围上限');
    units[0].hidden = !percent || !active;
    units[1].hidden = !percent || !showMaximum;
    let message = '';
    let invalid = active && (!min.value.trim() || showMaximum && !max.value.trim());
    if (active && !invalid) {
      try { readSmartNumericRangeSettings(form, type); }
      catch (issue) { message = issue.message; invalid = true; }
    }
    error.textContent = message;
    error.hidden = !message;
    setFieldRangeSubmitBlocked(form, 'numericRange', invalid);
  }

  const refresh = () => show(form.elements.type.value);
  wrapper.addEventListener('input', refresh);
  kind.addEventListener('change', refresh);
  return show;
}

export function readSmartNumericRangeSettings(form, type) {
  const { numericRangeEnabled, numericRangeKind, numericRangeMinimum, numericRangeMaximum } = form.elements;
  if (!numericRangeEnabled.checked) return null;
  const kind = numericRangeKind.value;
  const value = parseSmartNumericRangeBound(type, numericRangeMinimum.value);
  if (type === 'currency' && kind === 'greaterThan' && value === 0 && form.querySelector('[data-numeric-range][data-legacy-positive]')) {
    return { kind: 'positive' };
  }
  const range = kind === 'between' ? { kind, min: value, max: parseSmartNumericRangeBound(type, numericRangeMaximum.value) } : { kind, value };
  return normalizeSmartNumericRange(type, range);
}
