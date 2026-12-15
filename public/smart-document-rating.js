export function smartRatingStarsMarkup(maximum, value) {
  const score = Number(value);
  return Array.from({ length: maximum }, (_, index) => {
    const rank = index + 1, filled = rank <= score;
    return `<button type="button" data-write data-rating-star="${rank}" data-rating-filled="${filled}" aria-label="${rank} 星" aria-pressed="${rank === score}" tabindex="${rank === (score || 1) ? 0 : -1}">${filled ? '★' : '☆'}</button>`;
  }).join('');
}

export function writeSmartRating(control, value, { notify = true } = {}) {
  const input = control.querySelector('[data-rating-value]');
  const next = String(value ?? '');
  if (input.value === next) return;
  input.value = next;
  const buttons = control.querySelectorAll('[data-rating-star]');
  const selected = Number(next);
  for (const button of buttons) {
    const rank = Number(button.dataset.ratingStar), filled = rank <= selected;
    button.dataset.ratingFilled = String(filled);
    button.setAttribute('aria-pressed', String(rank === selected));
    button.tabIndex = rank === (selected || 1) ? 0 : -1;
    button.textContent = filled ? '★' : '☆';
  }
  control.setAttribute('aria-description', next === '' ? '未评分' : `${next} / ${buttons.length} 星`);
  if (notify) input.dispatchEvent(new control.ownerDocument.defaultView.Event('input', { bubbles: true }));
}

export function bindSmartRatingControls(editor, { canEdit }) {
  const win = editor.ownerDocument.defaultView;
  const listeners = new win.AbortController();
  const { signal } = listeners;

  editor.addEventListener('click', event => {
    const button = event.target.closest('[data-rating-star]');
    if (!button) {
      const control = event.target.closest('label')?.querySelector('[data-rating-control]');
      if (!control) return;
      event.preventDefault();
      if (canEdit()) control.querySelector('[data-rating-star][tabindex="0"]')?.focus({ preventScroll: true });
      return;
    }
    if (button.disabled || !canEdit()) return;
    const control = button.closest('[data-rating-control]');
    const input = control.querySelector('[data-rating-value]');
    const rank = button.dataset.ratingStar;
    writeSmartRating(control, input.value === rank ? '0' : rank);
  }, { signal });

  editor.addEventListener('keydown', event => {
    const button = event.target.closest('[data-rating-star]');
    if (!button || button.disabled || !canEdit() || event.isComposing) return;
    const control = button.closest('[data-rating-control]');
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      writeSmartRating(control, '');
      control.querySelector('[data-rating-star="1"]').focus({ preventScroll: true });
      return;
    }
    const rank = Number(button.dataset.ratingStar), maximum = control.querySelectorAll('[data-rating-star]').length;
    const positions = { ArrowLeft: Math.max(1, rank - 1), ArrowRight: Math.min(maximum, rank + 1), Home: 1, End: maximum };
    if (!Object.hasOwn(positions, event.key)) return;
    event.preventDefault();
    const next = positions[event.key];
    writeSmartRating(control, next);
    control.querySelector(`[data-rating-star="${next}"]`).focus({ preventScroll: true });
  }, { signal });
  return () => listeners.abort();
}
