import { canTriggerSmartAutomation } from './core/smart-document-automation.js';
import { bindReminderFieldPicker, reminderFieldPickerMarkup } from './smart-document-reminder-fields.js';
import { esc, fieldOption } from './smart-document-render.js';

const timeSlots = Array.from({ length: 48 }, (_, index) => `${String(Math.floor(index / 2)).padStart(2, '0')}:${index % 2 ? '30' : '00'}`);
const offsetGroups = [[-1, '提前'], [1, '推后']];
const offsetUnits = [['days', '天', 86400], ['weeks', '周', 604800], ['months', '个月']];
const offsets = new Map([['0', {}]]);
for (const [sign] of offsetGroups) for (const [unit, , seconds] of offsetUnits) {
  for (let count = 1; count <= 3; count++) {
    offsets.set(`${unit}:${sign * count}`, seconds ? { offsetSeconds: sign * count * seconds } : { offsetMonths: sign * count });
  }
}

export function dateReminderPanel({ label, trigger }, field, table, notificationsAvailable, listId, projectInbox) {
  const due = trigger === 'dueDate';
  return {
    title: label, submit: '确定', exportDraft: false,
    footerStart: '<button type="button" data-date-reminder-more>更多配置</button>',
    body: `<div class="sd-date-reminder-quick" data-date-reminder-quick>
      ${due ? `<label class="sd-setting-label">日期字段<select name="reminderDate">${table.fields.filter(item => item.type === 'date')
        .map(item => fieldOption(item, field.id)).join('')}</select></label>
        <div class="sd-date-reminder-timing">
          <label class="sd-setting-label">通知日期<select name="reminderOffset"><option value="0">当天</option>
            ${offsetGroups.map(([sign, title]) => `<optgroup label="${title}">${offsetUnits.map(([unit, label]) =>
              [1, 2, 3].map(count => `<option value="${unit}:${sign * count}">${title}${count}${label}</option>`).join('')).join('')}</optgroup>`).join('')}
          </select></label>
          <label class="sd-setting-label">通知时间<input name="reminderTime" value="00:00" list="${esc(listId)}" autocomplete="off" maxlength="5">
            <datalist id="${esc(listId)}">${timeSlots.map(time => `<option value="${time}"></option>`).join('')}</datalist>
          </label>
        </div><p class="sd-error sd-note" data-reminder-time-error hidden>请输入 00:00 至 23:59 之间的时刻</p>` : reminderFieldPickerMarkup('sources', '选择监控字段')}
      ${projectInbox ? '<p class="sd-note">提醒进入项目收件箱。</p>' : `<span class="sd-setting-label">接收人</span>
        ${reminderFieldPickerMarkup('recipients', '选择记录内的联系人')}`}
      ${notificationsAvailable ? '' : '<p class="sd-note">可保存提醒设置。共享项目可以启用自动任务。</p>'}
    </div>`,
  };
}

export function bindDateReminder(form, trigger, field, table) {
  const sourcesRoot = form.querySelector('[data-automation-fields=sources]');
  const sources = sourcesRoot && bindReminderFieldPicker(sourcesRoot, [field.id]);
  const recipientsRoot = form.querySelector('[data-automation-fields=recipients]');
  const recipients = recipientsRoot && bindReminderFieldPicker(recipientsRoot);
  const confirm = form.querySelector('[type=submit]');
  const more = form.querySelector('[data-date-reminder-more]');
  const timeError = form.querySelector('[data-reminder-time-error]');
  const { reminderTime: time, reminderOffset: offset, reminderDate: date } = form.elements;
  sources?.update(table.fields.filter(item => canTriggerSmartAutomation(item, trigger)));
  recipients?.update(table.fields.filter(item => item.type === 'contact'));

  function read() {
    const triggerFieldIds = sources?.read() ?? [date.value];
    const contactFieldIds = recipients?.read() ?? [];
    const settings = { trigger, triggerFieldId: triggerFieldIds[0], ...(recipients ? { contactFieldId: contactFieldIds[0] ?? '' } : {}) };
    if (triggerFieldIds.length > 1) settings.triggerFieldIds = triggerFieldIds;
    if (contactFieldIds.length > 1) settings.contactFieldIds = contactFieldIds;
    if (time) {
      const parts = /^(\d{1,2}):([0-5]\d)$/.exec(time.value.trim());
      if (!parts || Number(parts[1]) >= 24 || !offsets.has(offset.value)) return;
      settings.executeTime = Number(parts[1]) * 3600 + Number(parts[2]) * 60;
      Object.assign(settings, offsets.get(offset.value));
    }
    return settings.triggerFieldId ? settings : undefined;
  }

  function update() {
    const settings = read();
    if (time) {
      const invalid = !settings && !!date.value;
      time.setAttribute('aria-invalid', String(invalid));
      timeError.hidden = !invalid;
    }
    if (confirm.dataset.permissionDisabled === undefined) confirm.disabled = !settings || Boolean(recipients && !settings.contactFieldId);
    if (more.dataset.permissionDisabled === undefined) more.disabled = !settings;
  }

  for (const event of ['input', 'change']) form.addEventListener(event, update);
  time?.addEventListener('blur', () => {
    const settings = read();
    if (settings) time.value = time.value.trim().padStart(5, '0');
  });
  update();
  sourcesRoot?.querySelector('summary').focus();
  return { more, read };
}
