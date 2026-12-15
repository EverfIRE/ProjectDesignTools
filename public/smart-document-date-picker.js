import { smartDateParts, smartDateTimeInShanghai } from './core/smart-document.js';
import { DEFAULT_SMART_WORKDAY_CALENDAR, hasSmartWorkdaySchedule, smartRestDay } from './core/smart-document-workdays.js';
import { controlValue } from './smart-document-render.js';
import { mountSmartTimeColumns, smartTimePartOptions } from './smart-document-time-picker.js';

const weekdayNames = ['一', '二', '三', '四', '五', '六', '日'];
const restDayLabels = { holiday: '节假日或调休休息', weekend: '每周休息日', custom: '自定义休息日' };
const dayText = date => date.getUTCFullYear() >= 1 && date.getUTCFullYear() <= 9999 ? date.toISOString().slice(0, 10) : '';
const utcDate = day => new Date(`${day}T00:00:00Z`);
const pad = value => String(value).padStart(2, '0');
const monthIndex = day => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1;
const firstOfMonth = index => `${String(Math.floor(index / 12)).padStart(4, '0')}-${pad(index % 12 + 1)}-01`;
const firstMonth = 12, lastMonth = 9999 * 12 + 11;
const clampMonth = index => Math.min(lastMonth, Math.max(firstMonth, index));
let nextPickerId = 0;

export function smartCalendarDays(firstOfMonth) {
  const first = utcDate(firstOfMonth);
  first.setUTCDate(first.getUTCDate() - (first.getUTCDay() + 6) % 7);
  return Array.from({ length: 42 }, (_, index) => {
    const date = new Date(first);
    date.setUTCDate(date.getUTCDate() + index);
    return date;
  });
}

function inMonth(index, day) {
  const first = utcDate(firstOfMonth(index));
  const last = new Date(first);
  last.setUTCMonth(last.getUTCMonth() + 1, 0);
  first.setUTCDate(Math.min(day, last.getUTCDate()));
  return dayText(first);
}

export function bindSmartDatePicker(editor, { canEdit, getWorkdayCalendar }) {
  const owner = editor.ownerDocument, win = owner.defaultView;
  const lifetime = new win.AbortController();
  let active;

  function dismiss(restoreFocus = false) {
    if (!active) return;
    const { trigger, popup, listeners, returnFocus } = active;
    active = undefined;
    listeners.abort();
    popup.remove();
    trigger.setAttribute('aria-expanded', 'false');
    trigger.removeAttribute('aria-controls');
    if (restoreFocus && returnFocus.isConnected) returnFocus.focus({ preventScroll: true });
  }

  function open(trigger, returnFocus = trigger) {
    if (active?.trigger === trigger) { dismiss(true); return; }
    dismiss();
    const wrapper = trigger.closest('[data-smart-date]');
    const input = wrapper?.querySelector('input');
    const editable = () => input?.isConnected && !input.matches(':disabled, [readonly]') && !wrapper.hidden && canEdit();
    if (!editable()) return;

    const showTime = input.type === 'datetime-local', markRestDays = wrapper.hasAttribute('data-mark-rest-days');
    const calendar = markRestDays ? getWorkdayCalendar?.() ?? DEFAULT_SMART_WORKDAY_CALENDAR : null;
    const today = smartDateParts(smartDateTimeInShanghai());
    const original = smartDateParts(controlValue(input));
    let selected = original?.day ?? '', time = original?.time ?? '', clear = false;
    let focusedDay = selected || today.day, month = monthIndex(focusedDay);
    const popup = owner.createElement('div');
    popup.id = `sd-date-picker-${++nextPickerId}`;
    popup.className = 'sd-date-picker';
    popup.setAttribute('data-date-picker', '');
    popup.setAttribute('popover', 'manual');
    popup.setAttribute('role', 'dialog');
    popup.setAttribute('aria-label', trigger.getAttribute('aria-label') || '选择日期');
    popup.innerHTML = `<div class="sd-date-picker-body">
      <section class="sd-date-calendar" aria-label="日历">
        <header class="sd-date-picker-nav">
          <button type="button" data-date-shift="-12" aria-label="上一年">«</button><button type="button" data-date-shift="-1" aria-label="上个月">‹</button>
          <span data-date-picker-month aria-live="polite"></span>
          <button type="button" data-date-shift="1" aria-label="下个月">›</button><button type="button" data-date-shift="12" aria-label="下一年">»</button>
        </header>
        <div class="sd-date-weekdays" aria-hidden="true">${weekdayNames.map(name => `<span>${name}</span>`).join('')}</div>
        <div class="sd-date-days" data-date-days role="group" aria-label="日期"></div>
        <small class="sd-note" data-date-rest-scope hidden></small>
      </section>
      ${showTime ? '<section class="sd-date-clock" aria-label="时间"><output data-date-clock></output><div class="sd-time-picker-columns"></div></section>' : ''}
      </div><footer>
        <button type="button" data-date-picker-now>${showTime ? '选择此刻' : '今天'}</button><button type="button" data-date-picker-clear>清除</button>
        <button type="button" data-date-picker-cancel>取消</button><button type="button" class="sd-primary" data-date-picker-apply>确定</button>
      </footer>`;
    const title = popup.querySelector('[data-date-picker-month]');
    const grid = popup.querySelector('[data-date-days]');
    const scope = popup.querySelector('[data-date-rest-scope]');
    const apply = popup.querySelector('[data-date-picker-apply]');
    const listeners = new win.AbortController();
    const { signal } = listeners;

    function renderCalendar(restoreDayFocus = false) {
      const year = Math.floor(month / 12), monthNumber = month % 12 + 1;
      const monthTitle = `${year}年${monthNumber}月`;
      if (title.textContent !== monthTitle) title.textContent = monthTitle;
      for (const control of popup.querySelectorAll('[data-date-shift]')) control.disabled = month === clampMonth(month + Number(control.dataset.dateShift));
      const ignoredYear = calendar?.statutoryHolidays && !hasSmartWorkdaySchedule(year);
      scope.hidden = !ignoredYear;
      scope.textContent = ignoredYear ? '该年份未内置法定节假日' : '';
      grid.innerHTML = smartCalendarDays(firstOfMonth(month)).map(date => {
        const day = dayText(date);
        if (!day) return '<span aria-hidden="true"></span>';
        const rest = calendar ? smartRestDay(day, calendar) : '';
        const restTitle = rest ? `，${restDayLabels[rest]}` : '';
        return `<button type="button" data-date-day="${day}" aria-label="${day}${restTitle}" aria-pressed="${day === selected}" tabindex="${day === focusedDay ? 0 : -1}"${date.getUTCMonth() !== month % 12 ? ' data-other-month' : ''}${day === today.day ? ' aria-current="date"' : ''}${rest ? ` data-rest-day="${rest}"` : ''}>${date.getUTCDate()}</button>`;
      }).join('');
      apply.disabled = !selected && !clear;
      if (restoreDayFocus) grid.querySelector('[tabindex="0"]')?.focus({ preventScroll: true });
    }

    const [hours = 0, minutes = 0] = time ? time.split(':').map(Number) : [];
    const parts = [
      { key: 'hour', label: '时', options: smartTimePartOptions(24), selected: hours },
      { key: 'minute', label: '分', options: smartTimePartOptions(60), selected: minutes },
    ];
    const clock = popup.querySelector('[data-date-clock]');
    const updateClock = () => { if (clock) clock.textContent = time.slice(0, 5) || '00:00'; };
    const chooseTime = showTime ? mountSmartTimeColumns(popup.querySelector('.sd-time-picker-columns'), parts, {
      signal, onSelect() {
        const next = parts.map(part => pad(part.selected)).join(':');
        time = next === time.slice(0, 5) ? time : `${next}:00`;
        if (!selected) { selected = focusedDay; clear = false; renderCalendar(); }
        updateClock();
      },
    }) : null;

    function position() {
      if (!editable()) { dismiss(); return; }
      const rect = trigger.getBoundingClientRect();
      const width = Math.min(showTime ? 426 : 302, win.innerWidth - 16);
      popup.style.width = `${width}px`;
      const below = win.innerHeight - rect.bottom - 12, above = rect.top - 12;
      const useAbove = below < popup.scrollHeight && above > below;
      popup.style.maxHeight = `${Math.max(1, useAbove ? above : below)}px`;
      popup.style.left = `${Math.max(8, Math.min(rect.right - width, win.innerWidth - width - 8))}px`;
      popup.style.top = `${Math.max(8, useAbove ? rect.top - popup.offsetHeight - 4 : rect.bottom + 4)}px`;
    }

    function moveFocus(day) {
      focusedDay = day;
      month = monthIndex(day);
      renderCalendar(true);
    }

    function applyChoice() {
      if (!editable()) { dismiss(); return; }
      const previous = controlValue(input);
      const next = selected ? `${selected}${time ? `T${time}` : ''}` : '';
      input.value = !selected ? '' : showTime ? `${selected}T${time.slice(0, 5) || '00:00'}` : selected;
      if (next) input.dataset.storedDateValue = next;
      else delete input.dataset.storedDateValue;
      dismiss(true);
      if (controlValue(input) !== previous || clear && input.hasAttribute('data-form-use-record-date')) {
        input.dispatchEvent(new win.Event('input', { bubbles: true }));
        input.dispatchEvent(new win.Event('change', { bubbles: true }));
      }
    }

    active = { trigger, popup, listeners, returnFocus };
    (trigger.closest('.sd-panel') || editor).append(popup);
    trigger.setAttribute('aria-expanded', 'true');
    trigger.setAttribute('aria-controls', popup.id);
    renderCalendar();
    updateClock();
    popup.showPopover?.();
    position();
    if (chooseTime) parts.forEach(part => chooseTime(part, part.selected));
    grid.querySelector('[tabindex="0"]')?.focus({ preventScroll: true });

    popup.addEventListener('click', event => {
      const day = event.target.closest('[data-date-day]');
      if (day) { selected = day.dataset.dateDay; clear = false; moveFocus(selected); return; }
      const shift = event.target.closest('[data-date-shift]');
      if (shift) {
        month = clampMonth(month + Number(shift.dataset.dateShift));
        focusedDay = inMonth(month, Number(focusedDay.slice(-2)));
        renderCalendar();
        position();
      }
    }, { signal });
    popup.querySelector('[data-date-picker-now]').addEventListener('click', () => {
      const now = smartDateParts(smartDateTimeInShanghai());
      if (chooseTime) {
        time = now.time;
        const [hour, minute] = time.split(':').map(Number);
        chooseTime(parts[0], hour); chooseTime(parts[1], minute); updateClock();
      }
      selected = now.day; clear = false; moveFocus(selected); position();
    }, { signal });
    popup.querySelector('[data-date-picker-clear]').addEventListener('click', () => {
      selected = ''; clear = true; renderCalendar();
    }, { signal });
    popup.querySelector('[data-date-picker-cancel]').addEventListener('click', () => dismiss(true), { signal });
    apply.addEventListener('click', applyChoice, { signal });
    popup.addEventListener('keydown', event => {
      if (event.isComposing) return;
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); dismiss(true); return; }
      const day = event.target.dataset.dateDay;
      if (!day) return;
      const date = utcDate(day), weekday = (date.getUTCDay() + 6) % 7;
      const shift = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, Home: -weekday, End: 6 - weekday }[event.key];
      let next;
      if (shift !== undefined) {
        date.setUTCDate(date.getUTCDate() + shift);
        next = dayText(date);
      } else if (event.key === 'PageUp' || event.key === 'PageDown') {
        const delta = (event.key === 'PageUp' ? -1 : 1) * (event.shiftKey ? 12 : 1);
        next = inMonth(clampMonth(month + delta), date.getUTCDate());
      } else return;
      event.preventDefault();
      if (next) { moveFocus(next); position(); }
    }, { signal });
    owner.addEventListener('pointerdown', event => {
      if (!popup.contains(event.target) && !trigger.contains(event.target)) dismiss();
    }, { signal, capture: true });
    owner.addEventListener('scroll', event => { if (!popup.contains(event.target)) position(); }, { signal, capture: true });
    win.addEventListener('resize', position, { signal });
  }

  function inactiveGridDateInput(target) {
    const input = target.closest('[data-smart-grid] [data-smart-date] > input[data-cell-field]:not(:disabled, [readonly])');
    return input && owner.activeElement !== input && canEdit() ? input : null;
  }

  editor.addEventListener('pointerdown', event => {
    // Keep the first click for the calendar and let an already focused input edit its date segments.
    if (event.button === 0 && inactiveGridDateInput(event.target)) event.preventDefault();
  }, { signal: lifetime.signal });
  editor.addEventListener('click', event => {
    const trigger = event.target.closest('[data-date-picker-open]');
    if (trigger) { open(trigger); return; }
    const input = inactiveGridDateInput(event.target);
    if (input) open(input.parentElement.querySelector('[data-date-picker-open]'), input);
  }, { signal: lifetime.signal });
  editor.addEventListener('keydown', event => {
    if (event.isComposing || !(event.key === 'F4' || event.altKey && event.key === 'ArrowDown')) return;
    const input = event.target.closest('[data-smart-date] > input');
    const trigger = input?.parentElement.querySelector('[data-date-picker-open]');
    if (trigger) { event.preventDefault(); open(trigger); }
  }, { signal: lifetime.signal });
  return { dismiss, destroy() { dismiss(); lifetime.abort(); } };
}
