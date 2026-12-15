import { isSmartContactViewerOperand, SMART_DOCUMENT_LIMITS, SMART_FIELD_TYPES, SMART_FILTER_OPERATORS, supportsSmartContactViewerFilter } from './core/smart-document.js';
import { canTriggerSmartAutomation, SMART_AUTOMATION_MONTH_LIMIT, SMART_AUTOMATION_OFFSET_LIMIT, SMART_AUTOMATION_TRIGGERS } from './core/smart-document-automation.js';
import { projectSmartRecords } from './core/smart-document-query.js';
import { icon } from './icons.js';
import { openSmartButtonSpecifiedValues, readSmartButtonSpecifiedValues, smartButtonSpecifiedValuesMarkup } from './smart-document-button-text-values.js';
import { bindSmartConditionChoices, readSmartConditionValue, smartConditionOperatorLabel, smartConditionOperators, smartConditionUsesValue, smartConditionValueMarkup, smartNumericRangeOperandMarkup } from './smart-document-condition-input.js';
import { showFieldPickerPopup } from './smart-document-field-popup.js';
import { esc, fieldOption, smartFieldIcon } from './smart-document-render.js';
import { bindSmartPersonFilters } from './smart-document-person-filter.js';
import { bindReminderFieldPicker, reminderFieldPickerMarkup } from './smart-document-reminder-fields.js';

const triggerFieldTypes = { checked: 'checkbox', dueDate: 'date' };
const triggerFieldLabels = { checked: '状态所在字段', updated: '内容所在字段', dueDate: '日期所在字段' };
const createOption = '+new';
const automationConditionsByForm = new WeakMap();
const additionalFieldsByForm = new WeakMap();
const halfHour = 1800;
const defaultDueTime = 8 * 3600 + halfHour;
const fieldTimeLabel = '字段内填写的时间';
const timingModes = { onTime: '当天', early: '提前', late: '推后' };
const offsetUnits = [
  { id: 'days', title: '天', seconds: 86400 }, { id: 'hours', title: '小时', seconds: 3600 },
  { id: 'minutes', title: '分钟', seconds: 60 }, { id: 'seconds', title: '秒', seconds: 1 },
  { id: 'weeks', title: '周', seconds: 604800 }, { id: 'months', title: '个月' },
];
const weeks = offsetUnits.find(unit => unit.id === 'weeks');
const months = offsetUnits.find(unit => unit.id === 'months');
const conditionHeadings = { dueDate: '到达指定时间同时满足以下条件', updated: '记录被修改时同时满足以下条件', button: '点击按钮时检查以下条件', recordScope: '筛选条件', branch: '分支条件', globalPrompt: '需要同时满足的条件' };
const numberOperators = { eq: '=', ne: '≠', gt: '>', gte: '≥', lt: '<', lte: '≤', between: '介于' };
const triggerSupportsConditions = trigger => Object.hasOwn(conditionHeadings, trigger);
const findResultPrefix = 'find:';

function timeOption(seconds, selected) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const parts = seconds % 60 ? [minutes, seconds % 60] : [minutes];
  const label = [hours, ...parts.map(value => String(value).padStart(2, '0'))].join(':');
  return `<option value="${seconds}"${seconds === selected ? ' selected' : ''}>${label}</option>`;
}

export function smartAutomationConditionsMarkup(conditions = [], launcherLabel = '添加同时满足的条件', conditionMode) {
  return `    <div class="sd-automation-condition-root" data-automation-condition-root data-saved-conditions="${esc(JSON.stringify(conditions))}" hidden>
      <button type="button" data-automation-conditions-open>＋ ${esc(launcherLabel)}</button>
      <section class="sd-automation-conditions" data-automation-conditions aria-label="筛选条件" hidden>
        <div class="sd-automation-condition-heading"><strong data-automation-condition-heading></strong>
          <button type="button" data-automation-conditions-remove aria-label="移除所有条件"${conditionMode === undefined ? '' : ' aria-haspopup="dialog"'}>${icon('trash', 14)}</button>
          <button type="button" data-automation-conditions-toggle aria-label="收起筛选条件" aria-expanded="true">${icon('down', 14)}</button>
        </div>
        <div class="sd-automation-condition-body" data-automation-condition-body>
          <span class="sd-note">设置筛选条件</span>
          ${conditionMode === undefined ? '' : `<select data-automation-condition-mode aria-label="条件匹配方式">
            <option value="and">满足所有条件</option><option value="or"${conditionMode === 'or' ? ' selected' : ''}>满足任一条件</option>
          </select>`}
          <div class="sd-automation-condition-list" data-automation-condition-list></div>
          <button type="button" data-automation-condition-add>＋ 筛选条件</button>
        </div>
      </section>
      ${conditionMode === undefined ? '' : `<dialog class="sd-panel sd-link-file-dialog" data-automation-condition-delete-dialog aria-label="删除筛选条件">
        <header><h3>删除筛选条件？</h3></header>
        <footer><button type="button" data-automation-condition-delete-cancel autofocus>取消</button><button type="button" class="sd-danger" data-automation-condition-delete-confirm>删除</button></footer>
      </dialog>`}
    </div>`;
}

const notificationScope = (available, projectInbox) => projectInbox
  ? '触发后，提醒进入项目收件箱，项目成员可以查看。'
  : available ? '触发后，通知会送达相关联系人在该项目的络简收件箱。' : '共享项目可以启用自动任务。';

export function automationSettingsMarkup(field, { notificationsAvailable = false, notificationsProjectInbox = false } = {}) {
  const saved = field?.automationSettings;
  const time = saved?.executeTime ?? (field?.id ? undefined : defaultDueTime);
  const offset = saved?.offsetMonths ?? saved?.offsetSeconds ?? 0;
  const timingMode = offset < 0 ? 'early' : offset > 0 ? 'late' : 'onTime';
  const unit = saved?.offsetMonths ? months : offset && offset % weeks.seconds === 0 ? weeks
    : offsetUnits.find(unit => offset % unit.seconds === 0);
  const period = Math.abs(offset) / (unit.seconds ?? 1) || 1;
  const times = Array.from({ length: 48 }, (_, index) => index * halfHour);
  if (time != null && !times.includes(time)) {
    times.push(time);
    times.sort((left, right) => left - right);
  }
  return `<div data-automation-settings data-automation-field-id="${esc(field?.id)}"${notificationsProjectInbox ? ' data-automation-project-inbox' : ''} hidden>
    <label class="sd-setting-label">任务类型<select name="automationTrigger">${Object.entries(SMART_AUTOMATION_TRIGGERS).map(([trigger, label]) =>
      `<option value="${trigger}"${saved?.trigger === trigger ? ' selected' : ''}>${notificationsProjectInbox ? label.replace('通知联系人', '提醒') : label}</option>`).join('')}</select></label>
    <fieldset class="sd-setting-label sd-automation-trigger-group">
      <legend data-automation-field-label></legend>
      <div class="sd-automation-trigger-controls">
        <select name="automationTriggerFieldId" data-selected-id="${esc(saved?.triggerFieldId)}" data-extra-ids="${esc(JSON.stringify(saved?.triggerFieldIds?.slice(1) ?? []))}"></select>
        <span data-automation-time-connector aria-hidden="true" hidden>于</span>
        <div class="sd-automation-time-picker" data-automation-time-picker hidden>
          <select name="automationExecuteTime" aria-label="到期时间" hidden>
            <option value="">${fieldTimeLabel}</option>${times.map(seconds => timeOption(seconds, time)).join('')}
          </select>
          <button type="button" data-automation-time-open aria-expanded="false"></button>
          <div class="sd-automation-time-menu" data-automation-time-menu role="group" aria-label="到期时间选项" hidden></div>
        </div>
      </div>
      <div data-automation-extra="sources" hidden>${reminderFieldPickerMarkup('extra-sources', '同时监听其他字段')}</div>
    </fieldset>
    <label class="sd-setting-label"${notificationsProjectInbox ? ' hidden' : ''}>通知联系人<select name="automationContactFieldId" data-selected-id="${esc(saved?.contactFieldId)}"
      data-extra-ids="${esc(JSON.stringify(saved?.contactFieldIds?.slice(1) ?? []))}"${saved?.contactFieldId === '' ? ' data-empty-selection' : ''}></select></label>
    <div data-automation-extra="recipients" hidden>${reminderFieldPickerMarkup('extra-recipients', '同时通知其他联系人字段')}</div>
    <div class="sd-automation-timing" data-automation-due-time hidden>
      <div class="sd-automation-offset-grid">
        <label class="sd-setting-label">触发时机<select name="automationTimingMode">${Object.entries(timingModes).map(([mode, label]) =>
          `<option value="${mode}"${mode === timingMode ? ' selected' : ''}>${label}</option>`).join('')}</select></label>
        <div class="sd-automation-offset-duration" data-automation-offset-duration${timingMode === 'onTime' ? ' hidden' : ''}>
          <label class="sd-setting-label">时长<input type="number" name="automationOffsetPeriod" inputmode="numeric" min="0" step="1" value="${period}"></label>
          <label class="sd-setting-label">时间单位<select name="automationOffsetUnit">${offsetUnits.map(item => fieldOption(item, unit.id)).join('')}</select></label>
        </div>
      </div>
    </div>
    ${smartAutomationConditionsMarkup(saved?.conditions)}
    <label class="sd-display-format-check"><input type="checkbox" name="automationEnabled"${typeof saved?.enabled === 'boolean' ? ' data-enabled-saved' : ''}${saved?.enabled ? ' checked' : ''}${notificationsAvailable ? '' : ' disabled'}>启用自动任务</label>
    <p class="sd-note" data-automation-notification-status>${notificationScope(notificationsAvailable, notificationsProjectInbox)}</p>
  </div>`;
}

export function bindAutomationConditions(root, table, getDocument, selfId, { mountSourceOperand, canEditTrigger, findResults, contactViewer = false } = {}) {
  const container = root.querySelector('[data-automation-condition-root]');
  const launcher = container.querySelector('[data-automation-conditions-open]');
  const panel = container.querySelector('[data-automation-conditions]');
  const heading = panel.querySelector('[data-automation-condition-heading]');
  const body = panel.querySelector('[data-automation-condition-body]');
  const list = panel.querySelector('[data-automation-condition-list]');
  const people = contactViewer ? bindSmartPersonFilters(list, () => getDocument().tables.find(item => item.id === table?.id),
    { buttonCondition: true }) : undefined;
  const toggle = panel.querySelector('[data-automation-conditions-toggle]');
  const add = panel.querySelector('[data-automation-condition-add]');
  const mode = panel.querySelector('[data-automation-condition-mode]');
  const trash = panel.querySelector('[data-automation-conditions-remove]');
  const deleteDialog = container.querySelector('[data-automation-condition-delete-dialog]');
  const byId = new Map((table?.fields ?? []).filter(field => field.id !== selfId).map(field => [field.id, field]));
  const fields = Array.from(byId.values(), field => ({ ...field, title: `${smartFieldIcon(field)} ${field.title}` }));
  const isFindResult = id => Boolean(findResults && id.startsWith(findResultPrefix));
  function populateFields(select, selected, choices = findResults?.choices() ?? []) {
    const invalid = isFindResult(selected) && !choices.some(choice => findResultPrefix + choice.id === selected);
    select.innerHTML = '<option value="">选择字段</option>' + fields.map(field => fieldOption(field, selected)).join('')
      + choices.map(({ id, number }) => fieldOption({ id:findResultPrefix + id, title:`第${number}步的查找结果` }, selected)).join('')
      + (invalid ? fieldOption({ id:selected, title:'查找结果（来源失效）' }, selected) : '');
    if (findResults) {
      if (invalid) select.setAttribute('aria-invalid', 'true');
      else select.removeAttribute('aria-invalid');
    }
  }
  const savedOperands = new WeakMap(), sourceOperands = new WeakMap();
  const fieldControl = row => row.querySelector('[data-automation-condition-field]');
  const methodControl = row => row.querySelector('[data-automation-condition-operator]');
  const supportsSpecifiedValues = field => canEditTrigger && ['text', 'longText', 'number'].includes(field?.type);
  const supportsNumericRange = field => canEditTrigger && field?.type === 'number';
  const supportsContactViewer = (field, operator) => contactViewer && supportsSmartContactViewerFilter(field, operator);
  const win = root.ownerDocument.defaultView;
  const changed = () => container.dispatchEvent(new win.Event('input', { bubbles: true }));
  let groupOpen = false;
  let projected;
  const getRecords = () => {
    if (projected) return projected;
    const document = getDocument();
    const source = document.tables.find(item => item.id === table?.id);
    return projected = source ? projectSmartRecords(document, source) : [];
  };

  function expand(open) {
    body.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? '收起筛选条件' : '展开筛选条件');
  }
  function updateRows() {
    const count = list.children.length;
    panel.hidden = !groupOpen && count === 0;
    if (mode) {
      mode.hidden = count < 2;
      if (mode.hidden) mode.value = 'and';
    }
    launcher.hidden = !panel.hidden;
    launcher.disabled = !fields.length;
    add.disabled = count >= SMART_DOCUMENT_LIMITS.conditions || Boolean(mode && !fields.length);
  }
  function populate(row, rule) {
    const { fieldId, operator, value } = rule;
    const field = byId.get(fieldId);
    const findResult = isFindResult(fieldId);
    const specified = supportsSpecifiedValues(field);
    const method = methodControl(row);
    const oldSource = sourceOperands.get(row);
    const priorBinding = row.dataset.conditionField === fieldId ? oldSource?.binding() : undefined;
    oldSource?.dismiss();
    sourceOperands.delete(row);
    if (row.dataset.conditionField !== fieldId) {
      let methods = findResult ? ['empty', 'notEmpty'] : field ? smartConditionOperators(field) : [];
      if (field?.type === 'select' || specified) methods = ['in', ...methods.filter(id => id !== 'in')];
      if (supportsNumericRange(field)) methods.splice(methods.indexOf('empty'), 0, 'between');
      if (Object.hasOwn(SMART_FILTER_OPERATORS, operator) && !methods.includes(operator)) methods.push(operator);
      const selected = operator || methods[0];
      method.innerHTML = findResult ? methods.map(id => fieldOption({ id, title:SMART_FILTER_OPERATORS[id] }, selected)).join('')
        : field ? methods.map(id => {
        const label = specified && field.type === 'number' ? numberOperators[id] : undefined;
        const title = field.type === 'checkbox' && id === 'eq' || specified && id === 'in' ? '指定值' : label ?? smartConditionOperatorLabel(field, id);
        return fieldOption({ id, title }, selected);
      }).join('') : '<option value="">选择条件</option>';
      method.disabled = !field && !findResult;
      row.dataset.conditionField = fieldId;
    }
    row.dataset.conditionOperator = method.value;
    const operand = row.querySelector('[data-automation-condition-operand]');
    if (supportsNumericRange(field) && method.value === 'between') {
      operand.innerHTML = smartNumericRangeOperandMarkup(field, value, { button: true });
    } else if (specified && method.value === 'in') operand.innerHTML = smartButtonSpecifiedValuesMarkup(field, value);
    else operand.innerHTML = field ? smartConditionValueMarkup(field, method.value, {
      value, getRecords, attr: 'data-automation-condition-value', booleanLabels: { true: '是', false: '否' },
      colorChoices: field.type === 'select' && method.value === 'in',
      contactViewer,
    }) : '';
    if (mountSourceOperand && field && smartConditionUsesValue(method.value)) {
      sourceOperands.set(row, mountSourceOperand(operand, { rule, field, operator:method.value, binding:priorBinding }));
    }
    const control = row.querySelector('[data-automation-condition-value]');
    if (control && value !== undefined) {
      savedOperands.set(control, { display: control.value, value });
      if (value === null || value === '') control.title = '空值';
    }
    people?.refresh(row);
  }
  function addRule(rule = {}) {
    if (list.children.length >= SMART_DOCUMENT_LIMITS.conditions) return;
    let fieldId = byId.has(rule.fieldId) ? rule.fieldId : '';
    if (findResults && rule.findStep !== undefined) fieldId = findResultPrefix + (findResults.stepId(rule.findStep) ?? `missing-${rule.findStep}`);
    list.insertAdjacentHTML('beforeend', `<div class="sd-automation-condition-row" data-automation-condition>
      <select data-automation-condition-field aria-label="条件字段"></select>
      <select data-automation-condition-operator aria-label="条件运算符"></select>
      <div data-automation-condition-operand></div>
      <button type="button" data-automation-condition-remove aria-label="移除此条件">⊖</button>
    </div>`);
    const row = list.lastElementChild;
    populateFields(fieldControl(row), fieldId);
    populate(row, { ...rule, fieldId });
    return row;
  }
  function append() {
    const row = addRule(mode ? { fieldId: fields[0]?.id } : undefined);
    if (!row) return;
    updateRows();
    expand(true);
    fieldControl(row).focus();
    changed();
  }
  function remove(row) {
    people?.dismiss();
    if (row) { sourceOperands.get(row)?.dismiss(); row.remove(); }
    else {
      groupOpen = false;
      for (const rule of list.children) sourceOperands.get(rule)?.dismiss();
      list.replaceChildren();
    }
    updateRows();
    (panel.hidden ? launcher : add).focus();
    changed();
  }
  function update(event) {
    const row = event.target.closest('[data-automation-condition]');
    if (!row) return;
    if (event.target.hasAttribute('data-button-specified-values')) savedOperands.delete(event.target);
    const select = fieldControl(row), fieldId = select.value;
    if (event.target === select && fieldId !== row.dataset.conditionField) {
      if (select.hasAttribute('aria-invalid')) populateFields(select, fieldId);
      populate(row, { fieldId });
    } else if (event.target === methodControl(row) && event.target.value !== row.dataset.conditionOperator) {
      const operator = event.target.value, field = byId.get(fieldId), previous = row.dataset.conditionOperator;
      const oldValue = supportsContactViewer(field, previous) && supportsContactViewer(field, operator)
        ? readSmartConditionValue(row.querySelector('[data-automation-condition-value]'), field, previous) : undefined;
      populate(row, { fieldId, operator, ...(isSmartContactViewerOperand(oldValue) ? { value: oldValue } : {}) });
    }
  }
  function validationError(row, control, message) {
    expand(true);
    (control?.type === 'hidden' ? row.querySelector('summary, [data-button-text-values-open]') : control)?.focus();
    throw Error(message);
  }

  bindSmartConditionChoices(list, details => byId.get(fieldControl(details.closest('[data-automation-condition]')).value), getRecords);
  launcher.addEventListener('click', () => {
    if (!mode) { append(); return; }
    groupOpen = true;
    updateRows();
    expand(true);
    add.focus();
  });
  add.addEventListener('click', append);
  toggle.addEventListener('click', () => expand(body.hidden));
  trash.addEventListener('click', () => {
    if (!deleteDialog) { remove(); return; }
    if (!deleteDialog.open) deleteDialog.showModal();
  });
  if (deleteDialog) {
    const cancelDelete = () => { deleteDialog.close(); trash.focus(); };
    deleteDialog.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault();
      cancelDelete();
    });
    deleteDialog.addEventListener('cancel', event => { event.preventDefault(); event.stopPropagation(); cancelDelete(); });
    deleteDialog.querySelector('[data-automation-condition-delete-cancel]').addEventListener('click', cancelDelete);
    deleteDialog.querySelector('[data-automation-condition-delete-confirm]').addEventListener('click', () => {
      deleteDialog.close();
      if (canEditTrigger?.() !== false) remove();
    });
  }
  list.addEventListener('click', event => {
    const button = event.target.closest('[data-automation-condition-remove]');
    if (button) remove(button.closest('[data-automation-condition]'));
    const picker = event.target.closest('[data-button-text-values-open]');
    if (picker && canEditTrigger?.()) {
      const row = picker.closest('[data-automation-condition]');
      const field = byId.get(fieldControl(row).value);
      if (supportsSpecifiedValues(field) && methodControl(row).value === 'in') {
        const source = getDocument().tables.find(item => item.id === table?.id);
        if (source) openSmartButtonSpecifiedValues(picker, field, source.records, canEditTrigger);
      }
    }
  });
  list.addEventListener('input', update);
  list.addEventListener('change', update);
  list.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Enter' && event.target.matches('input:not([type=checkbox])')) event.preventDefault();
    const details = event.target.closest('[data-smart-condition-choices][open]');
    if (event.key === 'Escape' && details) {
      event.preventDefault();
      event.stopPropagation();
      details.open = false;
      details.querySelector('summary').focus();
    }
  });
  for (const rule of JSON.parse(container.dataset.savedConditions)) addRule(rule);
  groupOpen = Boolean(mode && list.children.length);
  updateRows();
  return {
    readMode: () => mode?.value,
    show(trigger, applicable) {
      container.hidden = !applicable || !triggerSupportsConditions(trigger);
      heading.textContent = conditionHeadings[trigger] ?? '';
    },
    refreshSources() {
      if (findResults) {
        const choices = findResults.choices();
        for (const row of list.children) {
          const select = fieldControl(row);
          populateFields(select, select.value, choices);
        }
      }
      if (mountSourceOperand) for (const row of list.children) sourceOperands.get(row)?.refresh();
    },
    read({ allowMissingValue = false } = {}) {
      return Array.from(list.children, (row, index) => {
        const fieldId = fieldControl(row).value;
        const field = byId.get(fieldId), findResult = isFindResult(fieldId);
        if (!field && !findResult) validationError(row, fieldControl(row), `请选择第 ${index + 1} 条条件的字段`);
        const operator = methodControl(row).value;
        if (!operator) validationError(row, methodControl(row), `请选择第 ${index + 1} 条条件的运算符`);
        if (findResult) {
          const source = findResults.choices().find(choice => choice.id === fieldId.slice(findResultPrefix.length));
          if (!source) validationError(row, fieldControl(row), '查找结果须来自此前的查找内容步骤，请重新选择或调整顺序');
          return { findStep:source.number, operator };
        }
        if (!smartConditionUsesValue(operator)) return { fieldId, operator };
        if (supportsNumericRange(field) && operator === 'between') {
          const value = {};
          for (const [side, label] of [['min', '下限'], ['max', '上限']]) {
            const input = row.querySelector(`[data-smart-numeric-range-${side}]`);
            const number = input.valueAsNumber;
            if (input.validity.badInput || (input.value && !Number.isFinite(number))) {
              validationError(row, input, `第 ${index + 1} 条条件的${label}须为有效数字`);
            }
            value[side] = input.value === '' ? null : number;
          }
          return { fieldId, operator, value };
        }
        const control = row.querySelector('[data-automation-condition-value]');
        const saved = savedOperands.get(control);
        const source = sourceOperands.get(row);
        let value;
        try {
          const binding = source?.read();
          if (binding) return { fieldId, operator, ...binding };
          if (supportsContactViewer(field, operator)) {
            value = readSmartConditionValue(control, field, operator);
            if (value === undefined && saved?.display === control.value) value = saved.value;
          }
          else if (saved && saved.display === control.value) value = saved.value;
          else if (supportsSpecifiedValues(field) && operator === 'in') value = readSmartButtonSpecifiedValues(control);
          else value = readSmartConditionValue(control, field, operator);
        } catch (error) { validationError(row, source?.binding() ? source.control : control, `第 ${index + 1} 条条件的值无效：${error.message}`); }
        if (value !== undefined) return { fieldId, operator, value };
        if (allowMissingValue) return { fieldId, operator };
        validationError(row, control, `请填写第 ${index + 1} 条条件的值`);
      });
    },
  };
}

export function bindSmartAutomationSettings(form, table, tables = [table], {
  notificationsAvailable, quickCreateField, getDocument = () => ({ tables }),
} = {}) {
  const root = form.querySelector('[data-automation-settings]');
  const projectInbox = root.hasAttribute('data-automation-project-inbox');
  const { type, automationTrigger: trigger, automationTriggerFieldId: triggerField, automationContactFieldId: contactField } = form.elements;
  const { automationTimingMode: timingMode, automationOffsetPeriod: offsetPeriod, automationOffsetUnit: offsetUnit,
    automationExecuteTime: executeTime } = form.elements;
  const triggerControls = triggerField.parentElement;
  const triggerFieldLabel = root.querySelector('[data-automation-field-label]');
  const timeConnector = root.querySelector('[data-automation-time-connector]');
  const dueTime = root.querySelector('[data-automation-due-time]');
  const offsetDuration = root.querySelector('[data-automation-offset-duration]');
  const currentFields = table?.fields ?? [];
  const fieldId = root.dataset.automationFieldId;
  const extraSources = root.querySelector('[data-automation-extra=sources]');
  const sourcePicker = bindReminderFieldPicker(extraSources, JSON.parse(triggerField.dataset.extraIds));
  const extraRecipients = root.querySelector('[data-automation-extra=recipients]');
  const contactPicker = bindReminderFieldPicker(extraRecipients, JSON.parse(contactField.dataset.extraIds));
  additionalFieldsByForm.set(form, { sourcePicker, contactPicker });
  const timePicker = bindAutomationTimePicker(root, executeTime);
  let dueDateId = trigger.value === 'dueDate' ? triggerField.dataset.selectedId : '';
  const legacyFieldTimeId = trigger.value === 'dueDate' && executeTime.value === '' ? dueDateId : '';
  let lastFixedTime = executeTime.value || String(defaultDueTime);
  if (notificationsAvailable !== undefined) {
    form.elements.automationEnabled.disabled = !notificationsAvailable;
    root.querySelector('[data-automation-notification-status]').textContent = notificationScope(notificationsAvailable, projectInbox);
  }
  const canCreateSource = currentFields.length < SMART_DOCUMENT_LIMITS.fields;
  let activeTrigger = trigger.value;
  let triggerSelection = triggerField.dataset.selectedId || undefined;
  let contactSelection = contactField.dataset.selectedId;
  if (!fieldId && !contactSelection && !contactField.hasAttribute('data-empty-selection')) {
    contactSelection = currentFields.find(field => field.type === 'contact')?.id ?? '';
  }
  const conditions = bindAutomationConditions(root, table, getDocument, fieldId);
  automationConditionsByForm.set(form, conditions);

  function setFieldOptions(control, fields, createType, selected, placeholder = '选择字段') {
    const create = quickCreateField && createType && !fields.length
      ? `<option value="${createOption}"${canCreateSource ? '' : ' disabled'}>${canCreateSource ? `创建一个${SMART_FIELD_TYPES[createType]}字段` : '已达字段数量上限'}</option>` : '';
    control.innerHTML = `<option value="">${placeholder}</option>${fields.map(field => fieldOption(field, selected)).join('')}${create}`;
  }

  function showFields() {
    const triggerOptions = currentFields.filter(field => canTriggerSmartAutomation(field, trigger.value, fieldId));
    const contactOptions = currentFields.filter(field => field.type === 'contact' && field.id !== fieldId);
    const checked = trigger.value === 'checked';
    setFieldOptions(triggerField, triggerOptions, triggerFieldTypes[trigger.value], triggerSelection ?? triggerOptions[0]?.id,
      checked ? '请指定状态字段' : trigger.value === 'dueDate' ? '选择日期字段' : undefined);
    setFieldOptions(contactField, contactOptions, 'contact', contactSelection, '选择联系人字段');
    const extraSourceOptions = triggerOptions.filter(field => field.id !== triggerField.value);
    const extraContactOptions = contactOptions.filter(field => field.id !== contactField.value);
    extraSources.hidden = trigger.value !== 'updated' || !triggerField.value || !extraSourceOptions.length;
    extraRecipients.hidden = projectInbox || !contactField.value || !extraContactOptions.length;
    sourcePicker.update(extraSources.hidden ? [] : extraSourceOptions);
    // Retain the contact draft if the main selection is temporarily empty.
    contactPicker.update(extraContactOptions);
    showTiming();
    conditions.show(trigger.value, !root.hidden);
  }

  function showTiming() {
    const due = type.value === 'automation' && trigger.value === 'dueDate';
    const dateSelected = due && triggerField.value !== '';
    const dateId = triggerField.value;
    const showsTime = currentFields.some(field => field.id === dateId && field.dateFormat?.showTime);
    if (dateSelected && dateId !== dueDateId) {
      dueDateId = dateId;
      executeTime.value = showsTime ? '' : lastFixedTime;
    }
    if (dateSelected && executeTime.value !== '') lastFixedTime = executeTime.value;
    timePicker.show(dateSelected, showsTime || dateId === legacyFieldTimeId, lastFixedTime);
    const offset = due && timingMode.value !== 'onTime';
    const fieldLabel = triggerFieldLabels[trigger.value];
    triggerFieldLabel.textContent = due ? '设置到期时间' : fieldLabel;
    triggerField.setAttribute('aria-label', fieldLabel);
    triggerControls.toggleAttribute('data-date-trigger', dateSelected);
    timeConnector.hidden = !dateSelected;
    dueTime.hidden = !due;
    offsetDuration.hidden = !offset;
    offsetPeriod.disabled = !offset;
    offsetUnit.disabled = !offset;
    const unit = offsetUnits.find(unit => unit.id === offsetUnit.value);
    offsetPeriod.max = String(unit === months ? SMART_AUTOMATION_MONTH_LIMIT : Math.floor(SMART_AUTOMATION_OFFSET_LIMIT / unit.seconds));
  }

  const showType = () => {
    root.hidden = type.value !== 'automation';
    showTiming();
    conditions.show(trigger.value, !root.hidden);
  };
  function chooseTrigger() {
    if (trigger.value !== activeTrigger) {
      activeTrigger = trigger.value;
      triggerSelection = undefined;
      sourcePicker.update([], []);
      dueDateId = '';
      lastFixedTime = String(defaultDueTime);
      executeTime.value = lastFixedTime;
    }
    showFields();
  }
  function chooseSource(control, createType, select) {
    if (!form.isConnected || root.hidden || control.disabled) return;
    const creating = control.value === createOption;
    const allowed = !control.selectedOptions[0]?.disabled;
    if (allowed && !creating) select(control.value);
    showFields();
    if (creating && allowed) quickCreateField?.({ type: createType, title: SMART_FIELD_TYPES[createType] });
  }
  for (const event of ['input', 'change']) {
    type.addEventListener(event, showType);
    trigger.addEventListener(event, chooseTrigger);
    executeTime.addEventListener(event, showTiming);
    timingMode.addEventListener(event, showTiming);
    offsetUnit.addEventListener(event, showTiming);
  }
  triggerField.addEventListener('change', () =>
    chooseSource(triggerField, triggerFieldTypes[trigger.value], value => { triggerSelection = value; }));
  contactField.addEventListener('change', () =>
    chooseSource(contactField, 'contact', value => { contactSelection = value; }));
  showType();
  showFields();
}

function bindAutomationTimePicker(root, control) {
  const container = root.querySelector('[data-automation-time-picker]');
  const trigger = container.querySelector('[data-automation-time-open]');
  const menu = container.querySelector('[data-automation-time-menu]');
  const win = container.ownerDocument.defaultView;
  let canUseFieldTime, lastFixedTime;

  function close(restoreFocus = false) {
    if (menu.hidden) return;
    if (menu.hasAttribute('popover') && menu.matches(':popover-open')) menu.hidePopover();
    menu.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    if (restoreFocus) trigger.focus({ preventScroll:true });
  }

  function showMenu(fixed) {
    if (fixed || !canUseFieldTime) {
      const back = canUseFieldTime ? '<button type="button" data-automation-time-back>返回时间方式</button>' : '';
      menu.innerHTML = back + Array.from(control.options).filter(option => option.value !== '').map(option => {
        const current = lastFixedTime === option.value;
        return `<button type="button" data-automation-time-value="${esc(option.value)}" aria-pressed="${current}">${esc(option.textContent)}</button>`;
      }).join('');
    } else {
      menu.innerHTML = `<button type="button" data-automation-time-value="" aria-pressed="${control.value === ''}">${fieldTimeLabel}</button>
        <button type="button" data-automation-time-fixed>统一时间</button>`;
    }
    showFieldPickerPopup(menu, trigger, 260, 'auto');
    trigger.setAttribute('aria-expanded', 'true');
    (menu.querySelector('[aria-pressed=true]') ?? menu.querySelector('button'))?.focus();
  }

  trigger.addEventListener('click', () => {
    if (trigger.disabled || container.hidden) return;
    if (menu.hidden) showMenu(false);
    else close();
  });
  menu.addEventListener('beforetoggle', event => {
    if (event.newState === 'closed') {
      menu.hidden = true;
      trigger.setAttribute('aria-expanded', 'false');
    }
  });
  menu.addEventListener('click', event => {
    if (trigger.disabled || container.hidden) return;
    const option = event.target.closest('button');
    if (!option) return;
    if (option.hasAttribute('data-automation-time-fixed')) { showMenu(true); return; }
    if (option.hasAttribute('data-automation-time-back')) { showMenu(false); return; }
    control.value = option.dataset.automationTimeValue;
    close(true);
    control.dispatchEvent(new win.Event('input', { bubbles:true }));
  });
  container.addEventListener('keydown', event => {
    if (menu.hidden || event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      const options = [...menu.querySelectorAll('button')];
      const index = options.indexOf(event.target);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1
        : event.key === 'ArrowDown' ? (index + 1) % options.length : (index + options.length - 1) % options.length;
      options[next]?.focus();
    }
  });
  container.addEventListener('focusout', event => {
    if (event.relatedTarget && !container.contains(event.relatedTarget)) close();
  });
  new win.MutationObserver(() => { if (trigger.disabled) close(); })
    .observe(trigger, { attributes:true, attributeFilter:['disabled'] });

  return {
    show(visible, fieldTime, fixedTime) {
      if (!visible || canUseFieldTime !== fieldTime) close();
      canUseFieldTime = fieldTime;
      lastFixedTime = fixedTime;
      container.hidden = !visible;
      trigger.textContent = control.value === '' ? fieldTimeLabel : `统一时间 (${control.selectedOptions[0].textContent})`;
    },
  };
}

export function readSmartAutomationSettings(form) {
  const { automationTrigger, automationTriggerFieldId, automationContactFieldId, automationExecuteTime, automationEnabled } = form.elements;
  const projectInbox = automationTrigger.closest('[data-automation-project-inbox]');
  const trigger = automationTrigger.value, triggerFieldId = automationTriggerFieldId.value;
  const contactFieldId = projectInbox ? automationContactFieldId.dataset.selectedId : automationContactFieldId.value;
  if (!triggerFieldId) throw Error(`请选择${triggerFieldLabels[trigger]}`);
  if (!contactFieldId && !projectInbox) throw Error('请选择通知联系人字段');
  const settings = { trigger, triggerFieldId, ...(contactFieldId ? { contactFieldId } : {}) };
  const { sourcePicker, contactPicker } = additionalFieldsByForm.get(form) ?? {};
  const sources = sourcePicker?.read();
  const contacts = projectInbox ? JSON.parse(automationContactFieldId.dataset.extraIds) : contactPicker?.read();
  if (trigger === 'updated' && sources?.length) settings.triggerFieldIds = [triggerFieldId, ...sources];
  if (contactFieldId && contacts?.length) settings.contactFieldIds = [contactFieldId, ...contacts];
  if (automationEnabled.checked || automationEnabled.hasAttribute('data-enabled-saved')) settings.enabled = automationEnabled.checked;
  if (trigger === 'dueDate') {
    if (automationExecuteTime.value !== '') settings.executeTime = Number(automationExecuteTime.value);
    const { automationTimingMode, automationOffsetPeriod, automationOffsetUnit } = form.elements;
    if (automationTimingMode.value !== 'onTime') {
      const period = Number(automationOffsetPeriod.value);
      const unit = offsetUnits.find(unit => unit.id === automationOffsetUnit.value);
      const offset = period * (unit.seconds ?? 1);
      const limit = unit === months ? SMART_AUTOMATION_MONTH_LIMIT : SMART_AUTOMATION_OFFSET_LIMIT;
      if (automationOffsetPeriod.value === '' || !Number.isInteger(period) || period < 0 || offset > limit) {
        throw Error(unit === months ? `请输入 ${SMART_AUTOMATION_MONTH_LIMIT} 个月以内的整数时长` : '请输入 365 天以内的整数时长');
      }
      if (offset) settings[unit === months ? 'offsetMonths' : 'offsetSeconds'] = automationTimingMode.value === 'early' ? -offset : offset;
    }
  }
  if (triggerSupportsConditions(trigger)) {
    const conditions = automationConditionsByForm.get(form)?.read();
    if (conditions?.length) settings.conditions = conditions;
  }
  return settings;
}

