import { normalizeSmartProgressRange, parseSmartProgressValue, SMART_PROGRESS_DEFAULT_RANGE } from './core/smart-document-progress.js';
import { esc } from './smart-document-render.js';
import { setFieldRangeSubmitBlocked } from './smart-document-field-validation.js';

export function progressRangeSettingsMarkup(field) {
  const { min, max } = field?.progressRange ?? SMART_PROGRESS_DEFAULT_RANGE;
  return `<div class="sd-setting-label" data-progress-range role="group" aria-label="进度数值范围" hidden>
    <span>进度数值范围</span>
    <div class="sd-progress-range-bounds">
      <label><input type="text" inputmode="decimal" name="progressRangeMinimum" value="${esc(min)}" aria-label="进度下限（百分比）"><span aria-hidden="true">%</span></label>
      <span aria-hidden="true">至</span>
      <label><input type="text" inputmode="decimal" name="progressRangeMaximum" value="${esc(max)}" aria-label="进度上限（百分比）"><span aria-hidden="true">%</span></label>
    </div>
    <small class="sd-error" data-progress-range-error role="status" hidden></small>
  </div>`;
}

function readBound(input) {
  const value = input.value.trim();
  return value ? Math.trunc(parseSmartProgressValue(value)) : 0;
}

export function readSmartProgressRangeSettings(form) {
  const { progressRangeMinimum, progressRangeMaximum } = form.elements;
  return normalizeSmartProgressRange({ min: readBound(progressRangeMinimum), max: readBound(progressRangeMaximum) });
}

export function bindSmartProgressRangeSettings(form) {
  const root = form.querySelector('[data-progress-range]');
  const error = root.querySelector('[data-progress-range-error]');
  const { type, progressRangeMinimum: min, progressRangeMaximum: max } = form.elements;
  function refresh() {
    const active = type.value === 'progress';
    root.hidden = min.disabled = max.disabled = !active;
    let message = '';
    if (active) {
      try { readSmartProgressRangeSettings(form); }
      catch (issue) { message = issue.message; }
    }
    error.textContent = message;
    error.hidden = !message;
    setFieldRangeSubmitBlocked(form, 'progressRange', Boolean(message));
  }
  root.addEventListener('input', refresh);
  for (const input of [min, max]) input.addEventListener('blur', () => {
    const value = readBound(input);
    if (Number.isSafeInteger(value)) input.value = String(value);
    refresh();
  });
  return refresh;
}
