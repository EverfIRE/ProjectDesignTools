import { inspectSmartIdCard, SMART_ID_CARD_LENGTH } from './core/smart-document-id-card.js';

export function bindSmartIdCardFeedback(editor) {
  const owner = editor.ownerDocument;
  const win = owner.defaultView;
  const lifetime = new win.AbortController();
  const { signal } = lifetime;
  const inputSelector = '[data-smart-id-card]';
  const isOpen = hint => hint?.showPopover && hint.matches(':popover-open');

  function position(input, hint) {
    const rect = input.getBoundingClientRect();
    const width = Math.min(244, win.innerWidth - 16);
    hint.style.width = `${width}px`;
    hint.style.left = `${Math.max(8, Math.min(rect.left, win.innerWidth - width - 8))}px`;
    const below = rect.bottom + 4;
    const top = below + hint.offsetHeight <= win.innerHeight - 8 ? below : rect.top - 4 - hint.offsetHeight;
    hint.style.top = `${Math.max(8, top)}px`;
  }

  function refresh(event) {
    const input = event.target;
    if (!input.matches(inputSelector) || owner.activeElement !== input || event.isComposing) return;
    const hint = input.nextElementSibling;
    if (!hint.showPopover) return;
    if (!input.value) { if (isOpen(hint)) hint.hidePopover(); return; }
    const { province, birthDate, sex, error } = inspectSmartIdCard(input.value);
    const description = [province, birthDate, sex, error].filter(Boolean).join(' · ');
    const status = hint.querySelector('[data-id-card-status]');
    if (status.textContent !== description) status.textContent = description;
    hint.querySelector('[data-id-card-length]').textContent = `${input.value.length}/${SMART_ID_CARD_LENGTH}`;
    hint.toggleAttribute('data-id-card-invalid', Boolean(error && input.value.length >= SMART_ID_CARD_LENGTH));
    if (!isOpen(hint)) hint.showPopover();
    position(input, hint);
  }

  function reposition() {
    const input = owner.activeElement;
    if (editor.contains(input) && input.matches(inputSelector) && isOpen(input.nextElementSibling)) {
      position(input, input.nextElementSibling);
    }
  }

  editor.addEventListener('focusin', refresh, { signal });
  editor.addEventListener('input', refresh, { signal });
  editor.addEventListener('focusout', event => {
    if (event.target.matches(inputSelector) && isOpen(event.target.nextElementSibling)) event.target.nextElementSibling.hidePopover();
  }, { signal });
  editor.addEventListener('keydown', event => {
    if (event.key === 'Escape' && event.target.matches(inputSelector) && isOpen(event.target.nextElementSibling)) {
      event.preventDefault();
      event.target.nextElementSibling.hidePopover();
    }
  }, { signal });
  win.addEventListener('resize', reposition, { signal });
  win.addEventListener('scroll', reposition, { capture: true, signal });
  return () => lifetime.abort();
}
