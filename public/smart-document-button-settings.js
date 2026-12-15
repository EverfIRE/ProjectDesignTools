import { canUseSmartButtonLinkField, defaultSmartButtonSettings, isSmartButtonNavigation, normalizeSmartButtonSettings,
  SMART_BUTTON_COLORS, SMART_BUTTON_ICONS, SMART_BUTTON_LABEL_MAX, SMART_BUTTON_LINK_LIMIT, SMART_BUTTON_MESSAGE_MAX } from './core/smart-document-button.js';
import { esc, fieldOption } from './smart-document-render.js';
import { icon } from './icons.js';
import { openSmartButtonFlow, smartButtonFlowSummary } from './smart-document-button-flow.js';
import { bindSmartAirScriptInputs, readSmartAirScriptInputs, smartAirScriptInputs } from './smart-document-button-airscripts.js';
import { openSmartMenu } from './smart-document-toolbar.js';

const chooseActionText = '选择点击按钮后执行的操作';
const actionLabels = {
  addRecord: '添加记录', updateRecord: '修改记录', runAirScript: '执行 AirScript', sendWpsMessage: '发送 WPS 协作消息', printRecord: '打印记录',
  openForm: '打开表单', openLink: '打开链接',
};
const actionChoice = value => ({ value, label: actionLabels[value] });

export function smartButtonSettingsMarkup(field) {
  const settings = field?.buttonSettings ?? { ...defaultSmartButtonSettings(), label: '点击按钮', color: 'teal' };
  const { label, color, successMessage, action, icon: iconName = '' } = settings;
  const flow = { action, enabled: settings.enabled !== false, conditions: settings.conditions ?? [], conditionMode: settings.conditionMode };
  const iconButtons = Object.entries(SMART_BUTTON_ICONS).map(([id, name]) => `<button type="button" data-button-icon-choice="${id}"
    aria-label="${name}" title="${name}" aria-pressed="${iconName === id}">${icon(id, 18)}</button>`);
  const colorChoices = Object.entries(SMART_BUTTON_COLORS).map(([id, name]) => `<label data-button-color="${id}" title="${name}">
    <input type="radio" name="buttonColor" value="${id}" data-button-color-choice="${id}" aria-label="${name}"${color === id ? ' checked' : ''}>
    <span aria-hidden="true">${icon('check', 16)}</span></label>`);
  return `<fieldset class="sd-button-settings" data-button-settings data-button-field-id="${esc(field?.id)}" hidden disabled>
    <legend>按钮设置</legend>
    <div class="sd-setting-label"><span>执行操作</span>
      <button type="button" data-button-flow-choice aria-label="${chooseActionText}" aria-haspopup="menu" aria-expanded="false">
        <span data-button-flow-choice-label>${chooseActionText}</span>${icon('down', 14)}
      </button>
      <button type="button" data-button-flow-open class="sd-button-flow-card" aria-label="编辑执行操作" aria-haspopup="dialog" hidden></button>
      <input name="buttonFlowDraft" type="hidden" value="${esc(JSON.stringify(flow))}">
    </div>
    <fieldset class="sd-button-direct-options" data-button-open-link hidden disabled>
      <legend>打开链接</legend>
      <label class="sd-setting-label">链接地址<input name="buttonLinkUrl" placeholder="https://" maxlength="${SMART_BUTTON_LINK_LIMIT}"></label>
      <label class="sd-setting-label">插入字段<select data-button-link-insert><option value="">选择本行记录字段</option></select></label>
    </fieldset>
    <fieldset class="sd-button-direct-options" data-button-open-form hidden disabled>
      <legend>打开表单</legend>
      <label class="sd-setting-label">表单视图<select name="buttonFormView"></select></label>
      <label class="sd-setting-label" data-button-form-destination hidden>打开方式<select name="buttonFormDestination">
        <option value="view">在智能表格中打开</option><option value="published">打开已发布的填写页</option>
      </select></label>
    </fieldset>
    <fieldset class="sd-button-direct-options" data-button-air-script hidden disabled>
      <legend>执行 AirScript</legend>
      ${smartAirScriptInputs()}
      <button type="button" data-air-script-flow>配置脚本流程</button>
    </fieldset>
    <label class="sd-setting-label">执行成功的提示<input name="buttonSuccessMessage" placeholder="无" maxlength="${SMART_BUTTON_MESSAGE_MAX}" value="${esc(successMessage)}"></label>
    <div class="sd-setting-label"><span>按钮名称</span><div class="sd-button-label-editor">
      <button type="button" data-button-icon-toggle aria-label="选择按钮图标" aria-expanded="false"><span data-button-icon-preview>${iconName ? icon(iconName, 18) : '无'}</span>${icon('down', 13)}</button>
      <input name="buttonLabel" aria-label="按钮名称" maxlength="${SMART_BUTTON_LABEL_MAX}" value="${esc(label)}">
      <input type="hidden" name="buttonIcon" value="${esc(iconName)}">
      <div class="sd-button-icon-menu" data-button-icon-menu role="group" aria-label="按钮图标" hidden>
        <strong>不使用图标</strong><button type="button" data-button-icon-choice="" aria-pressed="${!iconName}">无</button>
        <strong>图标</strong><div class="sd-button-icon-grid">${iconButtons.join('')}</div>
      </div>
    </div></div>
    <div class="sd-setting-label"><span>按钮颜色</span><div class="sd-button-color-options" role="radiogroup" aria-label="按钮颜色">${colorChoices.join('')}</div></div>
  </fieldset>`;
}

export function readSmartButtonSettings(form) {
  const controls = form.elements;
  if (form.hasAttribute('data-button-flow-editing')) throw Error('请先确认或取消自动化流程');
  const { action, enabled, conditions, conditionMode } = JSON.parse(controls.buttonFlowDraft.value);
  const printing = action?.type === 'printRecord';
  let configured = action;
  if (action?.type === 'openLink') configured = { type:'openLink', url:controls.buttonLinkUrl.value };
  if (action?.type === 'openForm') {
    const value = controls.buttonFormView.value;
    if (!value) throw Error('请选择表单视图');
    const [localViewOrTable, remoteView] = value.split(':');
    configured = remoteView ? { type:'openForm', tableId:localViewOrTable, viewId:remoteView }
      : { type:'openForm', viewId:localViewOrTable };
    if (controls.buttonFormDestination.value === 'published') configured.published = true;
  }
  if (action?.type === 'runAirScript') configured = readSmartAirScriptInputs(form.querySelector('[data-button-air-script]'), action);
  return normalizeSmartButtonSettings({
    label: controls.buttonLabel.value.trim(), color: controls.buttonColor.value,
    successMessage: printing ? '' : controls.buttonSuccessMessage.value.trim(), action:configured,
    ...(action && !enabled ? { enabled: false } : {}),
    ...(action && !printing && conditions?.length ? { conditions, conditionMode } : {}),
    ...(controls.buttonIcon.value ? { icon: controls.buttonIcon.value } : {}),
  });
}

function bindButtonIconPicker(root, input) {
  const toggle = root.querySelector('[data-button-icon-toggle]');
  const editor = toggle.parentElement;
  const preview = toggle.querySelector('[data-button-icon-preview]');
  const menu = editor.querySelector('[data-button-icon-menu]');
  const choices = [...menu.querySelectorAll('[data-button-icon-choice]')];
  function open(value, focus = false) {
    toggle.setAttribute('aria-expanded', String(value));
    menu.hidden = !value;
    if (value) menu.querySelector('[aria-pressed=true]')?.focus();
    else if (focus) toggle.focus({ preventScroll: true });
  }
  toggle.addEventListener('click', () => open(menu.hidden));
  menu.addEventListener('click', event => {
    const choice = event.target.closest('[data-button-icon-choice]');
    if (!choice) return;
    input.value = choice.dataset.buttonIconChoice;
    preview.innerHTML = input.value ? icon(input.value, 18) : '无';
    for (const option of choices) option.setAttribute('aria-pressed', String(option === choice));
    open(false, true);
    input.dispatchEvent(new root.ownerDocument.defaultView.Event('input', { bubbles: true }));
  });
  editor.addEventListener('focusout', event => { if (!editor.contains(event.relatedTarget)) open(false); });
  editor.addEventListener('keydown', event => {
    if (menu.hidden || event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      open(false, true);
    } else {
      const position = choices.indexOf(event.target);
      const direction = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -9, ArrowDown: 9 }[event.key];
      if (position < 0 || !direction) return;
      event.preventDefault();
      choices[Math.max(0, Math.min(choices.length - 1, position + direction))].focus();
    }
  });
}

export function bindSmartButtonSettings(form, table, tables, { getDocument, wpsButtonMessages, wpsButtonScripts, formPublication, buttonDelays } = {}) {
  const root = form.querySelector('[data-button-settings]');
  bindButtonIconPicker(root, form.elements.buttonIcon);
  const input = form.elements.buttonFlowDraft;
  const choiceTrigger = root.querySelector('[data-button-flow-choice]'), card = root.querySelector('[data-button-flow-open]');
  const choiceLabel = choiceTrigger.querySelector('[data-button-flow-choice-label]');
  const linkPane = root.querySelector('[data-button-open-link]'), formPane = root.querySelector('[data-button-open-form]');
  const scriptPane = root.querySelector('[data-button-air-script]');
  const scriptEditor = bindSmartAirScriptInputs(scriptPane, { service:wpsButtonScripts, table, getDocument });
  const linkInput = form.elements.buttonLinkUrl, viewInput = form.elements.buttonFormView;
  const insert = root.querySelector('[data-button-link-insert]');
  const current = () => JSON.parse(input.value);
  const initial = current().action;
  const quickActions = ['addRecord', 'updateRecord', ...(wpsButtonScripts || initial?.type === 'runAirScript' ? ['runAirScript'] : []),
    ...(wpsButtonMessages ? ['sendWpsMessage'] : []), 'printRecord'];
  let dismissChoice;
  const directSettings = action => isSmartButtonNavigation(action) || action?.type === 'runAirScript';
  root.querySelector('[data-button-form-destination]').hidden = !formPublication;
  form.elements.buttonFormDestination.value = initial?.published ? 'published' : formPublication && initial?.type !== 'openForm' ? 'published' : 'view';
  if (initial?.type === 'openLink') linkInput.value = initial.url;
  const viewOptionValue = (targetTableId, viewId) => targetTableId && targetTableId !== table?.id ? `${targetTableId}:${viewId}` : viewId;
  function fillViews(selected = viewInput.value) {
    const currentTables = getDocument?.()?.tables ?? tables;
    const groups = currentTables.flatMap(item => {
      const forms = item.views.filter(view => view.type === 'form');
      if (!forms.length) return [];
      const choices = forms.map(view => fieldOption({ id:viewOptionValue(item.id, view.id), title:view.title }, selected));
      return [`<optgroup label="${esc(item.title)}">${choices.join('')}</optgroup>`];
    });
    viewInput.innerHTML = `<option value="">${groups.length ? '选择表单视图' : '暂无表单视图'}</option>${groups.join('')}`;
  }
  fillViews(initial?.type === 'openForm' ? viewOptionValue(initial.tableId, initial.viewId) : '');
  insert.insertAdjacentHTML('beforeend', (table?.fields ?? []).filter(canUseSmartButtonLinkField).map(field => fieldOption(field)).join(''));
  function refresh() {
    const { action, enabled } = current(), direct = directSettings(action);
    const summary = direct ? null : smartButtonFlowSummary(action);
    form.elements.buttonSuccessMessage.disabled = action?.type === 'printRecord';
    choiceTrigger.hidden = Boolean(summary);
    choiceTrigger.value = direct ? action.type : '';
    choiceLabel.textContent = direct ? actionLabels[action.type] : chooseActionText;
    choiceTrigger.setAttribute('aria-label', direct ? `执行操作：${choiceLabel.textContent}` : chooseActionText);
    card.hidden = !summary;
    linkPane.hidden = linkPane.disabled = action?.type !== 'openLink';
    formPane.hidden = formPane.disabled = action?.type !== 'openForm';
    scriptPane.hidden = scriptPane.disabled = action?.type !== 'runAirScript';
    if (!scriptPane.hidden) scriptEditor.load(action);
    else scriptEditor.dispose();
    if (!summary) return;
    card.innerHTML = `<span class="sd-button-flow-card-icons">${icon('cursor', 16)}<span aria-hidden="true">→</span>${icon(summary.icon, 16)}
      ${!enabled ? '<span class="sd-button-flow-inactive">未启用</span>' : ''}${icon('more', 18)}</span>
      <span>点击按钮时，${summary.title}</span>`;
  }
  function open(trigger, type, action) {
    if (form.hasAttribute('data-button-flow-editing')) return;
    const canEdit = () => form.isConnected && !root.hidden && !trigger.matches(':disabled');
    const { conditions, conditionMode } = current();
    openSmartButtonFlow(form, trigger, { table, tables, getDocument, type, action, conditions, conditionMode, wpsButtonMessages, wpsButtonScripts, buttonDelays,
      selfId: root.dataset.buttonFieldId, canEdit, onSave(next, enabled, conditions, conditionMode) {
      input.value = JSON.stringify({ action: next, enabled, conditions, conditionMode });
      refresh();
      input.dispatchEvent(new form.ownerDocument.defaultView.Event('input', { bubbles: true }));
      (next && !directSettings(next) ? card : choiceTrigger).focus({ preventScroll: true });
    } });
  }
  function setDirect(type) {
    input.value = JSON.stringify({ action:type ? { type } : null, enabled:true, conditions:[] });
    if (type === 'openForm') fillViews();
    refresh();
    input.dispatchEvent(new form.ownerDocument.defaultView.Event('input', { bubbles: true }));
  }
  function choose(type) {
    const { action } = current();
    if (type === (action?.type ?? '') || form.hasAttribute('data-button-flow-editing')) return;
    if (!type || directSettings({ type })) setDirect(type);
    else open(choiceTrigger, type);
  }
  const menuOptions = { viewport: true };
  const back = { value: 'back', label: '‹ 返回' };
  function showActionMenu(level = 'root') {
    if (root.hidden || choiceTrigger.matches(':disabled') || form.hasAttribute('data-button-flow-editing')) return;
    const selected = current().action?.type;
    const automation = level === 'automation';
    const choices = automation ? [back, ...quickActions.map(actionChoice), { value: 'more', label: '更多动作 ›' }]
      : [actionChoice('openForm'), actionChoice('openLink'), { value: 'automation', label: '自动化任务' },
        ...(selected ? [{ value: '', label: '清除当前操作' }] : [])];
    const label = automation ? '自动化任务' : '执行操作';
    dismissChoice = openSmartMenu(root, choiceTrigger, label, choices.map(choice => choice.value === selected ? { ...choice, checked:true } : choice), value => {
      if (value === 'back') showActionMenu();
      else if (value === 'automation') showActionMenu(value);
      else if (value === 'more') open(choiceTrigger);
      else if (!root.hidden && !choiceTrigger.matches(':disabled')) choose(value);
    }, menuOptions);
  }
  viewInput.addEventListener('focus', () => fillViews());
  insert.addEventListener('change', () => {
    const insertion = insert.value && `{{${insert.value}}}`;
    insert.value = '';
    if (!insertion || linkInput.value.length - (linkInput.selectionEnd - linkInput.selectionStart) + insertion.length > linkInput.maxLength) return;
    linkInput.setRangeText(insertion, linkInput.selectionStart, linkInput.selectionEnd, 'end');
    linkInput.dispatchEvent(new form.ownerDocument.defaultView.Event('input', { bubbles:true }));
    linkInput.focus({ preventScroll:true });
  });
  choiceTrigger.addEventListener('click', () => {
    if (choiceTrigger.getAttribute('aria-expanded') === 'true') dismissChoice?.(true);
    else showActionMenu();
  });
  const permission = new form.ownerDocument.defaultView.MutationObserver(() => {
    if (root.hidden || choiceTrigger.matches(':disabled')) dismissChoice?.();
  });
  permission.observe(root, { attributes:true, attributeFilter:['hidden', 'disabled'] });
  permission.observe(choiceTrigger, { attributes:true, attributeFilter:['disabled'] });
  card.addEventListener('click', () => {
    const { action } = current();
    if (action) open(card, action.type, action);
  });
  const scriptFlow = scriptPane.querySelector('[data-air-script-flow]');
  scriptFlow.hidden = !wpsButtonScripts;
  scriptFlow.addEventListener('click', () => {
    let action;
    try { action = readSmartAirScriptInputs(scriptPane, current().action); }
    catch { /* The first step can be configured inside the flow editor. */ }
    open(scriptFlow, 'runAirScript', action);
  });
  refresh();
  return () => { dismissChoice?.(); permission.disconnect(); };
}
