import { smartProgressInputValue } from './smart-document-render.js';
import { smartProgressFill } from './core/smart-document-progress.js';

export function bindSmartProgressControls(editor, { canEdit }) {
  const win = editor.ownerDocument.defaultView;
  const listeners = new win.AbortController();
  const { signal } = listeners;

  function applySlider(slider) {
    if (slider.disabled || !canEdit()) return;
    const control = slider.closest('[data-progress-control]');
    const input = control.querySelector('[data-progress-text]');
    const value = Math.round(slider.valueAsNumber);
    if (value === smartProgressInputValue(input.value)) return;
    input.value = `${value}%`;
    input.dispatchEvent(new win.Event('input', { bubbles: true }));
  }

  editor.addEventListener('input', event => {
    const input = event.target;
    if (input.matches('[data-progress-slider]')) { applySlider(input); return; }
    if (!input.matches('[data-progress-text]')) return;
    const control = input.closest('[data-progress-control]');
    const slider = control.querySelector('[data-progress-slider]');
    const value = smartProgressInputValue(input.value);
    const range = { min: Number(slider.min), max: Number(slider.max) };
    slider.valueAsNumber = value ?? range.min;
    slider.setAttribute('aria-valuetext', value === null ? '未设置' : `${slider.valueAsNumber}%`);
    control.querySelector('progress').value = smartProgressFill(range, value);
  }, { signal });
  editor.addEventListener('change', event => {
    if (event.target.matches('[data-progress-slider]')) applySlider(event.target);
  }, { signal });
  return () => listeners.abort();
}
