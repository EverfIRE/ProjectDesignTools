import { SMART_TIME_FORMATS, smartDateTimeInShanghai } from './core/smart-document.js';

const digits = value => String(value).padStart(2, '0');
export const smartTimePartOptions = (length, start = 0) => Array.from({ length }, (_, index) => digits(index + start));
let nextPickerId = 0;

export function mountSmartTimeColumns(columns, parts, { signal, onSelect } = {}) {
  const owner = columns.ownerDocument;
  for (const part of parts) {
    const column = owner.createElement('div');
    column.dataset.timePickerPart = part.key;
    column.setAttribute('role', 'group');
    column.setAttribute('aria-label', part.label);
    part.column = column;
    part.buttons = part.options.map((label, index) => {
      const button = owner.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.dataset.timePickerOption = index;
      button.setAttribute('aria-pressed', 'false');
      button.tabIndex = -1;
      return button;
    });
    column.append(...part.buttons);
    columns.append(column);
  }

  function select(part, index, focus = false) {
    const previous = part.buttons[part.selected];
    previous.setAttribute('aria-pressed', 'false');
    previous.tabIndex = -1;
    part.selected = index;
    const button = part.buttons[index];
    button.setAttribute('aria-pressed', 'true');
    button.tabIndex = 0;
    if (focus) button.focus({ preventScroll: true });
    const { column } = part;
    column.scrollTop = button.offsetTop + (button.offsetHeight - column.clientHeight) / 2;
  }

  const setFromInput = (part, index) => { select(part, index, true); onSelect?.(); };
  columns.addEventListener('click', event => {
    const option = event.target.closest('[data-time-picker-option]');
    if (option) setFromInput(parts.find(part => part.column === option.parentElement), Number(option.dataset.timePickerOption));
  }, { signal });
  columns.addEventListener('keydown', event => {
    if (event.isComposing) return;
    const part = parts.find(item => item.column === event.target.parentElement);
    if (!part || !['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const last = part.buttons.length - 1;
    const index = { ArrowUp: Math.max(0, part.selected - 1), ArrowDown: Math.min(last, part.selected + 1), Home: 0, End: last }[event.key];
    setFromInput(part, index);
  }, { signal });
  return select;
}

export function bindSmartTimePicker(editor, { canEdit }) {
  const owner = editor.ownerDocument;
  const win = owner.defaultView;
  const lifetime = new win.AbortController();
  let active;

  function dismiss(restoreFocus = false) {
    if (!active) return;
    const { trigger, popup, listeners } = active;
    active = undefined;
    listeners.abort();
    popup.remove();
    trigger.setAttribute('aria-expanded', 'false');
    trigger.removeAttribute('aria-controls');
    if (restoreFocus && trigger.isConnected) trigger.focus({ preventScroll: true });
  }

  function open(trigger) {
    if (active?.trigger === trigger) { dismiss(true); return; }
    dismiss();
    const wrapper = trigger.closest('[data-smart-time]');
    const input = wrapper?.querySelector('input[type=time]');
    const editable = () => input?.isConnected && !input.matches(':disabled, [readonly]') && canEdit();
    if (!editable()) return;

    const rangeBound = wrapper.hasAttribute('data-time-range-bound');
    const format = rangeBound ? 'HH:mm' : SMART_TIME_FORMATS.includes(wrapper.dataset.timeFormat) ? wrapper.dataset.timeFormat : 'HH:mm:ss';
    const twelveHour = format.endsWith('AM/PM');
    const stored = input.dataset.storedTimeValue;
    const hasHiddenSeconds = input.value.length === 5 && stored?.length === 8 && /:[0-5]\d$/.test(stored)
      && (rangeBound || stored.startsWith(`${input.value}:`));
    const value = hasHiddenSeconds ? `${input.value}${stored.slice(5)}` : input.value;
    const [hour = 0, minute = 0, second = 0] = value ? value.slice(0, 8).split(':').map(Number) : [];
    const parts = [
      { key: 'hour', label: '时', options: smartTimePartOptions(twelveHour ? 12 : 24, twelveHour ? 1 : 0), selected: twelveHour ? (hour % 12 || 12) - 1 : hour },
      { key: 'minute', label: '分', options: smartTimePartOptions(60), selected: minute },
    ];
    if (format.includes(':ss')) parts.push({ key: 'second', label: '秒', options: smartTimePartOptions(60), selected: second });
    if (twelveHour) parts.push({ key: 'period', label: '上午或下午', options: ['AM', 'PM'], selected: hour < 12 ? 0 : 1 });

    const popup = owner.createElement('div');
    popup.id = `sd-time-picker-${++nextPickerId}`;
    popup.className = 'sd-time-picker';
    popup.setAttribute('popover', 'manual');
    popup.setAttribute('role', 'dialog');
    popup.setAttribute('aria-label', trigger.getAttribute('aria-label') || '选择时间');
    popup.innerHTML = `<div class="sd-time-picker-columns"></div><footer>
      ${rangeBound ? '<button type="button" data-time-picker-now>当前时间</button>' : '<button type="button" data-time-picker-cancel>取消</button>'}
      <button type="button" data-time-picker-confirm class="sd-primary">确定</button>
    </footer>`;
    const listeners = new win.AbortController();
    const { signal } = listeners;
    const select = mountSmartTimeColumns(popup.querySelector('.sd-time-picker-columns'), parts, { signal });

    function position() {
      if (!trigger.isConnected) { dismiss(); return; }
      const rect = trigger.getBoundingClientRect();
      const width = Math.min(24 + parts.length * 66, win.innerWidth - 16);
      const above = rect.top - 12, below = win.innerHeight - rect.bottom - 12;
      const flip = below < 238 && above > below;
      popup.style.width = `${width}px`;
      popup.style.left = `${Math.max(8, Math.min(rect.left, win.innerWidth - width - 8))}px`;
      popup.style.maxHeight = `${Math.max(0, flip ? above : below)}px`;
      popup.style.setProperty('--sd-time-picker-list-height', `${Math.min(164, Math.max(48, (flip ? above : below) - 62))}px`);
      popup.style.top = `${Math.max(8, flip ? rect.top - popup.offsetHeight - 4 : rect.bottom + 4)}px`;
    }

    function confirm() {
      if (!editable()) { dismiss(); return; }
      const nextHour = twelveHour ? (parts[0].selected + 1) % 12 + parts.at(-1).selected * 12 : parts[0].selected;
      const nextSecond = format.includes(':ss') ? parts[2].selected : second;
      const nextClock = [nextHour, parts[1].selected, nextSecond].map(digits).join(':');
      dismiss(true);
      const previous = input.value;
      input.value = rangeBound ? nextClock.slice(0, 5) : nextClock;
      if (rangeBound) input.dataset.storedTimeValue = hasHiddenSeconds ? nextClock : input.value;
      else if (stored !== undefined) input.dataset.storedTimeValue = nextClock;
      if (input.value !== previous) {
        input.dispatchEvent(new win.Event('input', { bubbles: true }));
        input.dispatchEvent(new win.Event('change', { bubbles: true }));
      }
    }

    active = { trigger, popup, listeners };
    (trigger.closest('.sd-panel') || editor).append(popup);
    trigger.setAttribute('aria-expanded', 'true');
    trigger.setAttribute('aria-controls', popup.id);
    popup.showPopover?.();
    position();
    parts.forEach(part => select(part, part.selected));
    parts[0].buttons[parts[0].selected].focus({ preventScroll: true });

    popup.querySelector('[data-time-picker-cancel]')?.addEventListener('click', () => dismiss(true), { signal });
    popup.querySelector('[data-time-picker-now]')?.addEventListener('click', () => {
      const [hourNow, minuteNow] = smartDateTimeInShanghai().slice(11, 16).split(':').map(Number);
      select(parts[0], hourNow);
      select(parts[1], minuteNow);
    }, { signal });
    popup.querySelector('[data-time-picker-confirm]').addEventListener('click', confirm, { signal });
    popup.addEventListener('keydown', event => {
      if (event.isComposing) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        dismiss(true);
        return;
      }
    }, { signal });
    owner.addEventListener('pointerdown', event => {
      if (!popup.contains(event.target) && !trigger.contains(event.target)) dismiss();
    }, { signal, capture: true });
    owner.addEventListener('scroll', event => {
      if (!popup.contains(event.target)) position();
    }, { signal, capture: true });
    win.addEventListener('resize', position, { signal });
  }

  editor.addEventListener('click', event => {
    const trigger = event.target.closest('[data-time-picker-open]');
    if (trigger && !trigger.matches(':disabled')) open(trigger);
  }, { signal: lifetime.signal });
  return { dismiss, destroy() { dismiss(); lifetime.abort(); } };
}
