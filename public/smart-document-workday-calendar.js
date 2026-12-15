import { smartDateTimeInShanghai } from './core/smart-document-temporal.js';
import { DEFAULT_SMART_WORKDAY_CALENDAR, SMART_WORKDAY_EXCEPTION_LIMIT, isSmartCalendarWorkday } from './core/smart-document-workdays.js';
import { smartCalendarDays } from './smart-document-date-picker.js';

const weekdays = ['日', '一', '二', '三', '四', '五', '六'];
const weekdayOrder = [1, 2, 3, 4, 5, 6, 0];
const dateText = date => date.getUTCFullYear() >= 1 && date.getUTCFullYear() <= 9999 ? date.toISOString().slice(0, 10) : '';
const monthIndex = day => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1;
const firstMonth = 12, lastMonth = 9999 * 12 + 11;
const firstOfMonth = month => `${String(Math.floor(month / 12)).padStart(4, '0')}-${String(month % 12 + 1).padStart(2, '0')}-01`;
let nextCalendarId = 0;

export function openSmartWorkdayCalendar(parent, trigger, { calendar, save }) {
  const owner = parent.ownerDocument;
  const draft = structuredClone(calendar ?? DEFAULT_SMART_WORKDAY_CALENDAR);
  const today = smartDateTimeInShanghai(new Date(Date.now())).slice(0, 10);
  let focused = today, month = monthIndex(today), saving = false;
  const dialog = owner.createElement('dialog');
  const pickerId = `sd-workday-dates-${++nextCalendarId}`;
  dialog.className = 'sd-formula-dialog sd-workday-calendar';
  dialog.dataset.workdayCalendar = '';
  dialog.setAttribute('aria-label', '自定义假期');
  dialog.innerHTML = `<header><h3>自定义假期</h3></header>
    <div class="sd-workday-form">
      <label class="sd-workday-switch"><span>法定节假日</span><input type="checkbox" data-workday-statutory${draft.statutoryHolidays ? ' checked' : ''}></label>
      <fieldset data-workday-weekdays><legend>自定义周末</legend>
        <div class="sd-workday-weekdays">${weekdayOrder.map(day => `<label><input type="checkbox" value="${day}"${draft.weekendDays.includes(day) ? ' checked' : ''}>周${weekdays[day]}</label>`).join('')}</div>
      </fieldset>
      <div class="sd-workday-dates-heading"><strong>自定义假期</strong><button type="button" data-workday-date-toggle aria-expanded="false" aria-controls="${pickerId}">设置</button></div>
      <section id="${pickerId}" data-workday-date-picker aria-label="日历" hidden>
        <header class="sd-date-picker-nav">
          <button type="button" data-workday-shift="-12" aria-label="上一年">«</button>
          <button type="button" data-workday-shift="-1" aria-label="上个月">‹</button>
          <span data-workday-month aria-live="polite"></span>
          <button type="button" data-workday-shift="1" aria-label="下个月">›</button>
          <button type="button" data-workday-shift="12" aria-label="下一年">»</button>
        </header>
        <div class="sd-date-weekdays" aria-hidden="true">${weekdayOrder.map(day => `<span>${weekdays[day]}</span>`).join('')}</div>
        <div class="sd-date-days" role="group" aria-label="选择例外日期" data-workday-days></div>
        <button type="button" data-workday-today>今天</button>
      </section>
      <dl class="sd-workday-dates">
        <div><dt>增加的工作日</dt><dd data-workday-added="workdays"></dd></div>
        <div><dt>增加的休息日</dt><dd data-workday-added="restDays"></dd></div>
      </dl>
      <small class="sd-note">设置应用于当前文档的 NETWORKDAYS.PLUS 公式和已开启休息日标记的日期选择器。</small>
    </div>
    <p class="sd-note sd-formula-error" role="status" data-workday-status></p>
    <p class="sd-error sd-formula-error" role="alert" data-workday-error></p>
    <footer><button type="button" data-workday-cancel data-action="panel-cancel">取消</button>
      <button type="button" class="sd-primary" data-workday-confirm>确定</button></footer>`;
  const get = selector => dialog.querySelector(selector);
  const picker = get('[data-workday-date-picker]'), grid = get('[data-workday-days]');
  const toggle = get('[data-workday-date-toggle]'), statutory = get('[data-workday-statutory]');
  const confirm = get('[data-workday-confirm]'), cancel = get('[data-workday-cancel]');
  const feedback = get('[data-workday-error]');
  const status = get('[data-workday-status]');
  const disabled = () => trigger.disabled || saving || !dialog.isConnected;

  function render(restoreDateFocus = false) {
    for (const kind of ['workdays', 'restDays']) {
      get(`[data-workday-added="${kind}"]`).textContent = draft[kind].slice().sort().join('、') || '暂无';
    }
    if (picker.hidden) return;
    const year = Math.floor(month / 12), monthNumber = month % 12 + 1;
    get('[data-workday-month]').textContent = `${year}年${monthNumber}月`;
    for (const button of picker.querySelectorAll('[data-workday-shift]')) {
      const next = month + Number(button.dataset.workdayShift);
      button.disabled = disabled() || next < firstMonth || next > lastMonth;
    }
    const workdays = new Set(draft.workdays), restDays = new Set(draft.restDays);
    grid.innerHTML = smartCalendarDays(firstOfMonth(month)).map(date => {
      const day = dateText(date);
      if (!day) return '<span aria-hidden="true"></span>';
      const exception = workdays.has(day) ? 'workday' : restDays.has(day) ? 'restday' : '';
      const baseline = isSmartCalendarWorkday(day, draft, { includeOverrides: false });
      const summary = { workday: '已增加的工作日', restday: '已增加的休息日' }[exception] ?? (baseline ? '工作日' : '休息日');
      return `<button type="button" data-workday-date="${day}" aria-label="${day}，${summary}" aria-pressed="${Boolean(exception)}"
        tabindex="${day === focused ? 0 : -1}"${day === today ? ' aria-current="date"' : ''}${date.getUTCMonth() + 1 !== monthNumber ? ' data-other-month' : ''}
        ${exception ? `data-workday-exception="${exception}"` : baseline ? '' : 'data-rest-day'}${disabled() ? ' disabled' : ''}>${date.getUTCDate()}</button>`;
    }).join('');
    if (restoreDateFocus) grid.querySelector('[tabindex="0"]')?.focus({ preventScroll: true });
  }

  function moveDay(day, restoreDateFocus) {
    if (!day) return;
    focused = day;
    month = monthIndex(day);
    render(restoreDateFocus);
  }

  function dismiss() {
    observer.disconnect();
    dialog.close();
    dialog.remove();
    trigger.setAttribute('aria-expanded', 'false');
    (trigger.disabled ? parent.querySelector('[data-formula-cancel]') : trigger)?.focus({ preventScroll: true });
  }

  dialog.addEventListener('change', event => {
    if (disabled()) return;
    if (event.target === statutory) draft.statutoryHolidays = statutory.checked;
    else draft.weekendDays = [...get('[data-workday-weekdays]').querySelectorAll(':checked')].map(input => Number(input.value)).sort((a, b) => a - b);
    feedback.textContent = '';
    render();
  });
  dialog.addEventListener('click', event => {
    if (disabled()) return;
    const day = event.target.closest('[data-workday-date]')?.dataset.workdayDate;
    const shift = event.target.closest('[data-workday-shift]')?.dataset.workdayShift;
    if (day) {
      const existing = draft.workdays.includes(day) ? 'workdays' : draft.restDays.includes(day) ? 'restDays' : '';
      const kind = existing || (isSmartCalendarWorkday(day, draft, { includeOverrides: false }) ? 'restDays' : 'workdays');
      if (existing) draft[kind] = draft[kind].filter(date => date !== day);
      else if (draft[kind].length < SMART_WORKDAY_EXCEPTION_LIMIT) draft[kind].push(day);
      else { feedback.textContent = `每类最多设置 ${SMART_WORKDAY_EXCEPTION_LIMIT} 个日期`; return; }
      feedback.textContent = '';
      moveDay(day, true);
    } else if (shift) {
      const next = month + Number(shift);
      if (next >= firstMonth && next <= lastMonth) moveDay(firstOfMonth(next), false);
    } else if (event.target.closest('[data-workday-today]')) moveDay(today, true);
  });
  toggle.addEventListener('click', () => {
    if (disabled()) return;
    picker.hidden = !picker.hidden;
    toggle.setAttribute('aria-expanded', String(!picker.hidden));
    render(!picker.hidden);
  });
  cancel.addEventListener('click', event => { event.stopPropagation(); if (!saving) dismiss(); });
  confirm.addEventListener('click', async () => {
    if (disabled()) return;
    saving = true;
    dialog.setAttribute('aria-busy', 'true');
    for (const control of dialog.querySelectorAll('input,button')) {
      control.dataset.workdayBeforeSave = String(control.disabled);
      control.disabled = true;
    }
    feedback.textContent = '';
    status.textContent = '正在保存自定义假期';
    try {
      await save(draft);
      if (dialog.isConnected) dismiss();
    } catch (error) {
      if (dialog.isConnected) feedback.textContent = error.message;
    } finally {
      saving = false;
      if (dialog.isConnected) {
        dialog.removeAttribute('aria-busy');
        status.textContent = '';
        for (const control of dialog.querySelectorAll('input,button')) {
          control.disabled = trigger.disabled || control.dataset.workdayBeforeSave === 'true';
          if (control.dataset.permissionDisabled !== undefined) control.dataset.permissionDisabled = control.dataset.workdayBeforeSave;
          delete control.dataset.workdayBeforeSave;
        }
        cancel.disabled = false;
        if (trigger.disabled) cancel.focus({ preventScroll: true });
      }
    }
  });
  dialog.addEventListener('cancel', event => { event.preventDefault(); if (!saving) dismiss(); });
  dialog.addEventListener('keydown', event => {
    event.stopPropagation();
    if (event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      if (!saving) dismiss();
      return;
    }
    if (disabled()) return;
    const day = event.target.dataset.workdayDate;
    const offset = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
    if (day && offset !== undefined) {
      event.preventDefault();
      const date = new Date(`${day}T00:00:00Z`);
      date.setUTCDate(date.getUTCDate() + offset);
      moveDay(dateText(date), true);
    }
  });
  const observer = new owner.defaultView.MutationObserver(() => {
    if (trigger.disabled && dialog.isConnected && !saving) cancel.focus({ preventScroll: true });
  });
  observer.observe(trigger, { attributes: true, attributeFilter: ['disabled'] });
  parent.append(dialog);
  trigger.setAttribute('aria-expanded', 'true');
  render();
  dialog.showModal();
}
