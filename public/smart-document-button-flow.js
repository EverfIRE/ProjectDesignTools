import { coerceSmartValue } from './core/smart-document.js';
import { canComposeSmartButtonText, canStyleSmartButtonField, canUseSmartButtonTextSource, normalizeSmartButtonStyles,
  SMART_BUTTON_TEXT_PART_LIMIT } from './core/smart-document-button.js';
import { assertSmartButtonDelay, assertSmartButtonPromptText, canCompareSmartButtonFields, canCopySmartButtonField, canTargetSmartButtonField, canUseSmartButtonCurrentTimeField, canUseSmartButtonTriggerActorField,
  canUseSmartButtonHyperlinkSource, SMART_BUTTON_ADD_MAX, SMART_BUTTON_LABEL_MAX, SMART_BUTTON_MAX_STEPS, SMART_BUTTON_PROMPT_MAX, smartButtonActionOutputKind, smartButtonActions, smartButtonAssignmentParts, smartButtonFieldUpdates } from './core/smart-document-button.js';
import { smartHyperlinkHref, SMART_HYPERLINK_TEXT_MAX } from './core/smart-document-hyperlink.js';
import { parseSmartInput } from './smart-document-editor-state.js';
import { controlValue, esc, fieldOption, inputMarkup, smartFieldIcon } from './smart-document-render.js';
import { icon } from './icons.js';
import { bindAutomationConditions, smartAutomationConditionsMarkup } from './smart-document-automation-settings.js';
import { bindSmartFieldOrder } from './smart-document-field-order.js';
import { openSmartMenu } from './smart-document-toolbar.js';
import { openSmartButtonValuePicker, smartButtonSourceTitle } from './smart-document-button-value-picker.js';
import { bindSmartButtonRecordScope, smartButtonRecordScopeMarkup } from './smart-document-button-record-scope.js';
import { findButtonActionPane } from './smart-document-button-find.js';
import { bindSmartButtonConditionValue } from './smart-document-button-condition-value.js';
import { wpsMessageButtonActionPane } from './smart-document-button-wps-message.js';
import { bindSmartAirScriptInputs, readSmartAirScriptInputs, smartAirScriptInputs } from './smart-document-button-airscripts.js';

const actions = {
  addRecord: { title: '新增记录', description: '在指定数据表中新增记录', icon: 'circlePlus', group: '多维表' },
  updateRecord: { title: '修改记录', description: '在指定数据表中修改记录', icon: 'edit', group: '多维表' },
  findRecords: { title: '查找内容', description: '查找符合条件的记录', icon: 'search', group: '多维表' },
  deleteRecord: { title: '删除记录', description: '在指定数据表中删除记录', icon: 'trash', group: '多维表' },
  printRecord: { title: '自定义打印', description: '使用打印模板预览当前记录', icon: 'printer', group: '多维表' },
  showGlobalPrompt: { title: '全局提示', icon: 'messageSquare', group: '多维表' },
  sendWpsMessage: { title: '发送 WPS 协作消息', icon: 'messageSquare', group: 'WPS协作' },
  runAirScript: { title:'执行 AirScript', icon:'file', group: '执行脚本' },
  delay: { title:'延迟', icon:'clock', group:'延迟' },
  branch: { title: '分支', description: '执行所有满足条件的分支', icon: 'nodes', group: '分支' },
};
const outputVerbs = { addRecord:'新增', updateRecord:'修改', findRecords:'查找' };
const localLeafActionTypes = ['addRecord', 'updateRecord', 'deleteRecord', 'findRecords', 'showGlobalPrompt', 'delay'];
const hyperlinkParts = { label:'显示文本', address:'超链接' };
const deletedAssignmentStep = -1; // Copy drafts only. Saved actions require a valid step number.
const actionPanes = { findRecords:findButtonActionPane, deleteRecord:deleteButtonActionPane, printRecord:printButtonActionPane,
  showGlobalPrompt:globalPromptButtonPane, sendWpsMessage:wpsMessageButtonActionPane, runAirScript:airScriptButtonPane, delay:delayButtonActionPane };

export function smartButtonFlowSummary(action) {
  return action?.type === 'sequence'
    ? { title: `依次执行 ${action.steps.length} 个执行步骤`, icon: 'layout' }
    : actions[action?.type] && { ...actions[action.type], title: `触发${actions[action.type].title}` };
}

function delayButtonActionPane(owner, { action }) {
  const pane = owner.createElement('fieldset');
  pane.className = 'sd-button-flow-config sd-button-flow-action';
  pane.dataset.buttonFlowPane = 'action';
  pane.setAttribute('aria-label', '延迟配置参数');
  pane.innerHTML = `<h3>延迟</h3><h4>配置参数</h4>
    <label>设置延迟时长（秒）<input name="buttonDelaySeconds" inputmode="numeric" maxlength="7" aria-required="true"></label>
    <p class="sd-error" data-button-flow-error role="alert"></p>`;
  const input = pane.querySelector('input'), output = pane.querySelector('[data-button-flow-error]');
  let previous = action?.seconds === undefined ? '' : String(action.seconds);
  input.value = previous;
  function readSeconds() {
    if (!input.value) throw Error('请设置延迟时长');
    const seconds = Number(input.value);
    assertSmartButtonDelay(seconds);
    return seconds;
  }
  function validateInputs() {
    let error = '';
    try { readSeconds(); }
    catch (failure) { error = failure.message; }
    input.setCustomValidity(error);
    if (error) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
    output.textContent = error;
  }
  input.addEventListener('input', () => {
    if (/^\d*$/u.test(input.value)) previous = input.value.replace(/^0+(?=\d)/u, '');
    input.value = previous;
    validateInputs();
  });
  validateInputs();
  return { pane, validateInputs, outputTable:() => undefined,
    focus:() => input.focus({ preventScroll:true }),
    readAction:() => ({ type:'delay', seconds:readSeconds() }),
    readDraft:() => ({ type:'delay', ...(input.value ? { seconds:Number(input.value) } : {}) }),
  };
}

function globalPromptButtonPane(owner, { action, table, getDocument, selfId }) {
  const pane = owner.createElement('fieldset');
  pane.className = 'sd-button-flow-config sd-button-flow-action';
  pane.dataset.buttonFlowPane = 'action';
  pane.setAttribute('aria-label', '配置全局提示');
  pane.innerHTML = `<h3>全局提示</h3><h4>配置参数</h4>
    <dl class="sd-button-prompt-options"><dt>接收人</dt><dd>触发人</dd>
      <dt>提示形式</dt><dd>提示信息</dd><dt>弹窗时机</dt><dd>执行到此操作时</dd></dl>
    <label>提示内容<textarea name="buttonPromptText" rows="3" required maxlength="${SMART_BUTTON_PROMPT_MAX}"></textarea></label>
    ${smartAutomationConditionsMarkup(action?.conditions, '添加条件')}
    <p class="sd-error" data-button-flow-error role="alert"></p>`;
  const input = pane.querySelector('[name=buttonPromptText]');
  input.value = action?.text ?? '';
  const message = pane.querySelector('[data-button-flow-error]');
  function validateInputs() {
    let reason = '';
    try { assertSmartButtonPromptText(input.value); }
    catch (error) { reason = error.message; }
    input.setCustomValidity(reason);
    if (reason) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
    message.textContent = reason;
  }
  input.addEventListener('input', validateInputs);
  validateInputs();
  const editor = bindAutomationConditions(pane, table, getDocument, selfId, { contactViewer: true });
  editor.show('globalPrompt', true);
  function readPrompt(options) {
    const conditions = editor.read(options);
    return { type:'showGlobalPrompt', text:input.value, ...(conditions.length ? { conditions } : {}) };
  }
  return {
    pane,
    outputTable: () => undefined,
    focus: () => input.focus({ preventScroll: true }),
    validateInputs,
    readAction:() => readPrompt(),
    readDraft:() => readPrompt({ allowMissingValue:true }),
  };
}

function airScriptButtonPane(owner, { action, table, getDocument, wpsButtonScripts, airScriptFlow }) {
  const pane = owner.createElement('fieldset');
  pane.className = 'sd-button-flow-config sd-button-flow-action';
  pane.dataset.buttonFlowPane = 'action';
  pane.setAttribute('aria-label', '配置 AirScript 步骤');
  pane.innerHTML = `<h3>执行 AirScript</h3>${smartAirScriptInputs()}<p class="sd-error" data-button-flow-error role="alert"></p>`;
  const editor = bindSmartAirScriptInputs(pane, { action, service:wpsButtonScripts, table, getDocument, flow:airScriptFlow });
  editor.load();
  return { pane, readAction:() => readSmartAirScriptInputs(pane, action, airScriptFlow), outputTable:() => undefined,
    scriptId:editor.scriptId, refreshReferences:editor.refresh, focus:editor.focus, dispose:editor.dispose };
}

function deleteButtonActionPane(owner, { table, tables, getDocument, action, sourcePicker, selfId }) {
  const pane = owner.createElement('fieldset');
  const config = actions.deleteRecord;
  pane.className = 'sd-button-flow-config sd-button-flow-action';
  pane.dataset.buttonFlowPane = 'action';
  pane.setAttribute('aria-label', '删除记录配置参数');
  const tableOptions = tables.map(item => fieldOption(item, action?.tableId ?? table.id)).join('');
  pane.innerHTML = `<h3>${config.title}</h3><p>${config.description}</p><h4>配置参数</h4>
    <label>选择将要删除记录所在的数据表<select name="buttonTargetTable" required>${tableOptions}</select></label>
    ${smartButtonRecordScopeMarkup(false, true)}<p class="sd-error" data-button-flow-error role="alert"></p>`;
  const tableControl = pane.querySelector('[name=buttonTargetTable]');
  const scopeEditor = bindSmartButtonRecordScope(pane, { table, getDocument, action, selfId, sources:sourcePicker, deleting:true });
  const showScope = () => scopeEditor.show(tables.find(item => item.id === tableControl.value));
  tableControl.addEventListener('input', showScope);
  tableControl.addEventListener('change', showScope);
  showScope();
  return { pane, refreshReferences:scopeEditor.refresh, outputTable:() => undefined,
    readAction:() => ({ type:'deleteRecord', tableId:tableControl.value, scope:scopeEditor.read() }),
    focus:() => tableControl.focus({ preventScroll:true }) };
}

function printButtonActionPane(owner, { table, action }) {
  const pane = owner.createElement('fieldset'), config = actions.printRecord;
  const templates = table.printTemplates ?? [];
  const unavailable = '请先在自定义打印中创建当前数据表的模板';
  const required = '请选择打印模板';
  pane.className = 'sd-button-flow-config sd-button-flow-action';
  pane.dataset.buttonFlowPane = 'action';
  pane.setAttribute('aria-label', '自定义打印配置参数');
  pane.innerHTML = `<h3>${config.title}</h3><p>${config.description}</p><h4>配置参数</h4>
    <div class="sd-button-flow-readonly"><span>数据表</span><output>${esc(table.title)}</output></div>
    <label>使用的打印模板<select name="buttonPrintTemplate" aria-required="true"${templates.length ? '' : ' disabled'}>
      <option value="">${required}</option>${templates.map(template => fieldOption(template, action?.templateId)).join('')}
    </select></label>${templates.length ? '' : `<p>${unavailable}</p>`}
    <p class="sd-error" data-button-flow-error role="alert"></p>`;
  const select = pane.querySelector('[name=buttonPrintTemplate]');
  const error = pane.querySelector('[data-button-flow-error]');
  function updateRequirement() {
    const missing = templates.length > 0 && !select.value;
    if (missing) select.setAttribute('aria-invalid', 'true');
    else select.removeAttribute('aria-invalid');
    error.textContent = missing ? required : '';
  }
  select.addEventListener('input', updateRequirement);
  updateRequirement();
  return { pane, refreshReferences() {}, outputTable: () => undefined,
    readAction() {
      if (!templates.length) throw Error(unavailable);
      if (!templates.some(template => template.id === select.value)) throw Error(required);
      return { type:'printRecord', templateId:select.value };
    },
    focus:() => select.focus({ preventScroll:true }) };
}

const styleColors = [
  ['textColor', 'Text', '字体颜色', '#202124'],
  ['fillColor', 'Fill', '填充颜色', '#ffffff'],
];

function bindButtonStyleAssignments(root, initialTableId, initialStyles) {
  const owner = root.ownerDocument;
  const list = root.querySelector('[data-button-style-rows]');
  const add = root.querySelector('[data-button-add-style]');
  const drafts = new Map();
  let tableId, targets = [];

  function refresh() {
    const selectors = [...list.querySelectorAll('[name=buttonStyleFieldId]')];
    const used = new Set(selectors.map(select => select.value));
    for (const select of selectors) for (const option of select.options) {
      option.disabled = !!option.value && option.value !== select.value && used.has(option.value);
    }
    add.disabled = selectors.length >= targets.length;
  }
  function append(style = {}) {
    const row = owner.createElement('div');
    row.className = 'sd-button-update';
    row.innerHTML = `<div class="sd-button-update-target">
      <select name="buttonStyleFieldId" aria-label="样式字段"><option value="">选择字段</option>
        ${targets.map(field => fieldOption(field, style.fieldId)).join('')}</select>
      <button type="button" data-button-remove-style aria-label="删除字段样式">×</button></div>
      <div class="sd-button-style-colors">${styleColors.map(([key, part, label, fallback]) => {
        const mode = style[key] === null ? 'clear' : style[key] ? 'set' : 'keep';
        return `<div><label>${label}<select name="button${part}ColorMode">
          <option value="keep">保留</option><option value="set"${mode === 'set' ? ' selected' : ''}>设色</option>
          <option value="clear"${mode === 'clear' ? ' selected' : ''}>清除</option></select></label>
          <input type="color" name="button${part}Color" aria-label="${label}色值" value="${esc(style[key] ?? fallback)}"${mode === 'set' ? '' : ' hidden disabled'}></div>`;
      }).join('')}</div>`;
    const select = row.querySelector('[name=buttonStyleFieldId]');
    for (const [, part] of styleColors) {
      const mode = row.querySelector(`[name=button${part}ColorMode]`), input = row.querySelector(`[name=button${part}Color]`);
      const update = () => { input.hidden = input.disabled = mode.value !== 'set'; };
      mode.addEventListener('input', update);
      mode.addEventListener('change', update);
    }
    select.addEventListener('input', refresh);
    select.addEventListener('change', refresh);
    row.querySelector('[data-button-remove-style]').addEventListener('click', () => {
      const next = row.nextElementSibling ?? row.previousElementSibling;
      row.remove();
      refresh();
      (next?.querySelector('select') ?? add).focus();
    });
    list.append(row);
    refresh();
    return select;
  }
  add.addEventListener('click', () => append().focus());
  return {
    show(table) {
      if (tableId !== undefined) drafts.set(tableId, [...list.children]);
      tableId = table?.id;
      targets = (table?.fields ?? []).filter(canStyleSmartButtonField);
      list.replaceChildren(...(drafts.get(tableId) ?? []));
      if (!drafts.has(tableId)) {
        const styles = tableId === initialTableId ? initialStyles : [];
        for (const style of styles) append(style);
        if (!styles.length && targets.length) append();
      }
      refresh();
    },
    read() {
      const styles = [...list.children].map(row => {
        const fieldId = row.querySelector('[name=buttonStyleFieldId]').value;
        if (!targets.some(field => field.id === fieldId)) throw Error('请选择要修改样式的字段');
        const style = { fieldId };
        for (const [key, part] of styleColors) {
          const mode = row.querySelector(`[name=button${part}ColorMode]`).value;
          if (mode !== 'keep') style[key] = mode === 'clear' ? null : row.querySelector(`[name=button${part}Color]`).value;
        }
        return style;
      });
      return normalizeSmartButtonStyles(styles);
    },
  };
}

function actionPane(owner, { table, tables, getDocument, type, action, sourcePicker, selfId, cardInteraction = false, requireAssignments = false }) {
  const pane = owner.createElement('fieldset');
  const config = actions[type], adding = type === 'addRecord';
  pane.className = 'sd-button-flow-config sd-button-flow-action';
  pane.dataset.buttonFlowPane = 'action';
  pane.setAttribute('aria-label', '配置参数');
  const tableOptions = tables.map(item => `<option value="${esc(item.id)}"${item.id === (action?.tableId || table.id) ? ' selected' : ''}>${esc(item.title)}</option>`).join('');
  const targetMarkup = cardInteraction && !adding ? '<p class="sd-note">修改第1步按钮触发的记录</p>'
    : `<label>${adding ? '选择新增记录所在的数据表' : '选择将要修改记录所在的数据表'}
       <select name="buttonTargetTable" required>${tableOptions}</select></label>${adding ? '' : smartButtonRecordScopeMarkup()}`;
  const additionMarkup = adding && !cardInteraction ? `<label>新增数量<input type="number" name="buttonAddCount" min="1" max="${SMART_BUTTON_ADD_MAX}" step="1" required value="${esc(action?.count ?? 1)}"></label>
    <p class="sd-note" data-button-add-count-derived hidden>按前序步骤返回的记录生成，新增数量由记录来源决定。</p>
    <label>新增位置<select name="buttonAddPosition"><option value="last">表尾</option><option value="first"${action?.position === 'first' ? ' selected' : ''}>表首</option></select></label>` : '';
  const modifyMode = !adding && !cardInteraction ? `
    <label>修改方式<select name="buttonModifyMode"><option value="values">仅修改字段内容</option>
      <option value="styles"${action?.styles ? ' selected' : ''}>仅修改字段样式</option></select></label>` : '';
  pane.innerHTML = `${cardInteraction ? '' : `<h3>${config.title}</h3><p>${config.description}</p><h4>配置参数</h4>`}
    ${targetMarkup}${additionMarkup}${modifyMode}
    <fieldset class="sd-button-action-settings" data-button-action-settings>
      <legend>${adding ? '设置记录内容' : '设置修改记录的内容'}</legend>
      <div class="sd-button-updates" data-button-updates></div>
      <button type="button" class="sd-button-add-update" data-button-add-update>＋ 增加字段值</button>
    </fieldset>
    ${modifyMode ? `<fieldset class="sd-button-action-settings" data-button-style-settings hidden>
      <legend>设置字段样式</legend><div class="sd-button-updates" data-button-style-rows></div>
      <button type="button" class="sd-button-add-update" data-button-add-style>＋ 增加字段样式</button></fieldset>` : ''}
    ${cardInteraction ? '' : '<p class="sd-error" data-button-flow-error role="alert"></p>'}`;
  const list = pane.querySelector('[data-button-updates]'), add = pane.querySelector('[data-button-add-update]');
  const chooseTable = pane.querySelector('[name=buttonTargetTable]');
  const addCount = pane.querySelector('[name=buttonAddCount]'), addPosition = pane.querySelector('[name=buttonAddPosition]');
  const fixedCountLabel = addCount?.closest('label');
  const derivedCount = pane.querySelector('[data-button-add-count-derived]');
  const scopeEditor = !adding && !cardInteraction ? bindSmartButtonRecordScope(pane, { table, getDocument, action, selfId, sources:sourcePicker }) : null;
  const mode = pane.querySelector('[name=buttonModifyMode]');
  const valueSettings = pane.querySelector('[data-button-action-settings]');
  const styleSettings = pane.querySelector('[data-button-style-settings]');
  const styleEditor = styleSettings && bindButtonStyleAssignments(styleSettings, action?.tableId ?? table.id, action?.styles ?? []);
  if (mode) {
    const showMode = () => {
      valueSettings.hidden = valueSettings.disabled = mode.value === 'styles';
      styleSettings.hidden = styleSettings.disabled = mode.value !== 'styles';
    };
    mode.addEventListener('input', showMode);
    mode.addEventListener('change', showMode);
    showMode();
  }
  const storedRows = new Map(), fieldDrafts = new WeakMap(), updateReferences = new WeakMap();
  const refreshOutput = () => { if (adding) sourcePicker.outputsChanged(); };
  let targetTable, targets = [];

  function refreshReferences() {
    scopeEditor?.refresh();
    for (const row of list.children) updateReferences.get(row)?.();
    if (addCount) {
      const automatic = outputUpdates().length > 0;
      addCount.disabled = fixedCountLabel.hidden = automatic;
      derivedCount.hidden = !automatic;
    }
  }

  function refresh() {
    const selectors = [...list.querySelectorAll('[name=buttonFieldId]')];
    const used = new Set(selectors.map(select => select.value));
    for (const select of selectors) for (const option of select.options) {
      option.disabled = !!option.value && option.value !== select.value && used.has(option.value);
    }
    add.disabled = selectors.length >= targets.length;
  }

  function appendAssignment(update = {}) {
    const { fieldId = '', value, sourceFieldId, currentTime, triggerActor, hyperlink, contactSources, textParts } = update;
    const row = owner.createElement('div');
    row.className = 'sd-button-update';
    row.dataset.buttonUpdate = '';
    row.innerHTML = `<div class="sd-button-update-target"><select name="buttonFieldId" aria-label="目标字段">
      <option value="">选择字段</option>${targets.map(field => fieldOption(field, fieldId)).join('')}</select>
      <button type="button" data-button-remove-update aria-label="删除字段值" title="删除字段值">×</button></div>
      <div class="sd-button-value-controls" data-button-value-control></div>`;
    const select = row.querySelector('[name=buttonFieldId]'), valueHost = row.querySelector('[data-button-value-control]');
    const drafts = new Map();
    if (fieldId) {
      const binding = currentTime ? { currentTime: true } : triggerActor ? { triggerActor: true } : sourceFieldId ? sourcePicker.restore(update) : null;
      const draft = { value, binding, original: Object.hasOwn(update, 'value') };
      if (hyperlink) draft.hyperlink = Object.fromEntries(Object.entries(hyperlink).map(([key, part]) =>
        [key, { value:part.value, binding:part.sourceFieldId ? sourcePicker.restore(part) : null }]));
      if (contactSources) draft.contactSources = contactSources.map(part => part.triggerActor ? part : sourcePicker.restore(part));
      if (textParts) {
        draft.textParts = [{ value:'' }];
        for (const part of textParts) {
          if (part.sourceFieldId) draft.textParts.push(sourcePicker.restore(part), { value:'' });
          else draft.textParts.at(-1).value += part.value;
        }
      }
      drafts.set(fieldId, draft);
    }
    fieldDrafts.set(row, drafts);
    let previous;

    function bindValueControl(host, target, draft, part) {
      const requiresTriggerActor = canUseSmartButtonTriggerActorField(target);
      const markup = part ? `<input type="${part === 'address' ? 'url' : 'text'}" value="${esc(draft.value)}" maxlength="${SMART_HYPERLINK_TEXT_MAX}" name="buttonTargetValue" aria-label="${hyperlinkParts[part]}">`
        : requiresTriggerActor ? '<span class="sd-note">选择触发人</span>' : inputMarkup(target, draft.value, 'name="buttonTargetValue" aria-label="设置值"');
      host.innerHTML = `<div class="sd-button-assignment-value">
        <div data-button-literal>${markup}</div>
        <span class="sd-button-assignment-token" data-button-assignment-token hidden>
          <span data-button-assignment-label></span><button type="button" data-button-remove-source aria-label="移除赋值来源">×</button>
        </span>
        <button type="button" data-button-assignment-source aria-label="选择${part ? `${hyperlinkParts[part]}的` : ''}赋值来源" aria-haspopup="dialog" aria-expanded="false">${icon('circlePlus', 18)}</button></div>`;
      const literal = host.querySelector('[name=buttonTargetValue]');
      const literalHost = host.querySelector('[data-button-literal]');
      const choose = host.querySelector('[data-button-assignment-source]');
      const token = host.querySelector('[data-button-assignment-token]');
      const tokenLabel = token.querySelector('[data-button-assignment-label]');
      if (target.type === 'longText') literal.value = draft.value ?? '';
      if (target.type === 'checkbox') literal.indeterminate = draft.value === null;
      function updateBinding() {
        const binding = draft.binding;
        token.hidden = !binding;
        literalHost.hidden = Boolean(binding);
        if (literal) literal.disabled = Boolean(binding);
        choose.disabled = !requiresTriggerActor && (cardInteraction || !canUseSmartButtonCurrentTimeField(target)) && !sourcePicker.hasSource(target, undefined, part);
        const source = binding?.sourceFieldId ? sourcePicker.resolve(binding, target, undefined, part) : null;
        token.toggleAttribute('data-current-time', Boolean(binding?.currentTime));
        token.toggleAttribute('data-invalid-source', Boolean(source?.error));
        token.title = source?.error ?? binding?.title ?? '';
        if (source?.number) token.dataset.sourceStep = String(source.number); else delete token.dataset.sourceStep;
        if (binding?.sourceFieldId) token.dataset.sourceField = binding.sourceFieldId; else delete token.dataset.sourceField;
        if (!binding) { tokenLabel.replaceChildren(); return; }
        if (source?.deleted) tokenLabel.textContent = '步骤已被删除';
        else if (source) {
          const step = source.number ? `第${source.number}步` : '已删除步骤';
          tokenLabel.innerHTML = `${step} <span aria-hidden="true">|</span> <span class="sd-button-source-icon" data-field-icon="${esc(binding.icon)}" aria-hidden="true"></span>${esc(smartButtonSourceTitle(binding.title, binding.sourcePart))}`;
        } else tokenLabel.textContent = binding.triggerActor ? '触发人' : '当前时间';
      }
      const stageLiteral = () => { draft.value = controlValue(literal); draft.original = false; };
      literal?.addEventListener('input', stageLiteral);
      literal?.addEventListener('change', stageLiteral);
      function setBinding(binding) {
        draft.binding = binding;
        updateBinding();
        refreshOutput();
      }
      choose.addEventListener('click', () => sourcePicker.open(choose, target, setBinding, undefined, part));
      token.querySelector('[data-button-remove-source]').addEventListener('click', () => {
        setBinding(null);
        (literal ?? choose).focus({ preventScroll: true });
      });
      updateBinding();
      return updateBinding;
    }

    function showValue() {
      if (select.selectedOptions[0]?.disabled) select.value = '';
      if (select.value === previous) return;
      previous = select.value;
      const target = targets.find(field => field.id === previous);
      if (!target) { valueHost.replaceChildren(); updateReferences.delete(row); refresh(); return; }
      const draft = drafts.get(previous) ?? {};
      drafts.set(previous, draft);
      if (!adding && target.type === 'contact' && target.multipleContacts !== false) {
        draft.contactSources ??= draft.binding?.triggerActor ? [draft.binding] : [];
        updateReferences.set(row, bindContactSources(valueHost, target, draft.contactSources));
      } else if (target.type === 'url') {
        draft.hyperlink ??= { label:{}, address:{} };
        const linkFields = owner.createElement('fieldset');
        linkFields.className = 'sd-button-hyperlink-values';
        linkFields.setAttribute('aria-label', '链接内容');
        const controls = Object.entries(hyperlinkParts).map(([part, title]) => {
          const entry = owner.createElement('div'), caption = owner.createElement('span'), control = owner.createElement('div');
          entry.dataset.buttonHyperlinkPart = part;
          caption.textContent = title;
          entry.append(caption, control);
          return [entry, bindValueControl(control, target, draft.hyperlink[part], part)];
        });
        linkFields.append(...controls.map(([entry]) => entry));
        valueHost.replaceChildren(linkFields);
        if (!adding && !cardInteraction) {
          const clearLabel = owner.createElement('label');
          clearLabel.className = 'sd-button-hyperlink-clear';
          clearLabel.innerHTML = '<input type="checkbox" data-button-clear-hyperlink>清空链接';
          const clear = clearLabel.firstElementChild;
          clear.disabled = target.required === true;
          clear.checked = !clear.disabled && (draft.clearHyperlink ?? (draft.original && draft.value === null));
          const updateClear = () => {
            draft.clearHyperlink = clear.checked;
            linkFields.hidden = linkFields.disabled = clear.checked;
          };
          valueHost.prepend(clearLabel);
          clear.addEventListener('change', updateClear);
          updateClear();
        }
        updateReferences.set(row, () => controls.forEach(([, refreshBinding]) => refreshBinding()));
      } else if (draft.textParts) {
        updateReferences.set(row, bindTextParts(valueHost, target, draft.textParts));
      } else {
        updateReferences.set(row, bindValueControl(valueHost, target, draft));
        if (!cardInteraction && canComposeSmartButtonText(target)) {
          const compose = owner.createElement('button');
          compose.type = 'button';
          compose.dataset.buttonTextCompose = '';
          compose.textContent = '组合文本';
          compose.addEventListener('click', () => {
            draft.textParts = [{ value:draft.value ?? '' }];
            if (draft.binding) draft.textParts.push(draft.binding, { value:'' });
            previous = undefined;
            showValue();
            refreshOutput();
            valueHost.querySelector('[data-button-text-input]').focus({ preventScroll:true });
          });
          valueHost.append(compose);
        }
      }
      refresh();
    }
    const changeField = () => {
      if (select.value === previous) return;
      showValue();
      refreshOutput();
    };
    select.addEventListener('input', changeField);
    select.addEventListener('change', changeField);
    row.querySelector('[data-button-remove-update]').addEventListener('click', () => {
      const neighbor = row.nextElementSibling || row.previousElementSibling;
      row.remove();
      refresh();
      refreshOutput();
      (neighbor?.querySelector('[name=buttonFieldId]') ?? add).focus();
    });
    list.append(row);
    showValue();
    return select;
  }

  function bindTextParts(host, target, parts) {
    host.innerHTML = '<div class="sd-button-text-parts" data-button-text-parts role="group" aria-label="组合文本"></div>';
    const list = host.firstElementChild;
    let controls;
    function refresh() {
      const canInsert = parts.length + 2 <= SMART_BUTTON_TEXT_PART_LIMIT && sourcePicker.hasSource(target, undefined, 'text');
      for (const { part, node } of controls) {
        if (!part.sourceFieldId) {
          node.querySelector('[data-button-text-variable]').disabled = !canInsert;
          continue;
        }
        const { number, error, deleted } = sourcePicker.resolve(part, target, undefined, 'text');
        node.toggleAttribute('data-invalid-source', Boolean(error));
        node.title = error ?? part.title;
        const caption = node.querySelector('[data-button-assignment-label]');
        caption.textContent = deleted ? '步骤已被删除'
          : `${number ? `第${number}步` : '已删除步骤'} | ${part.title}`;
      }
    }
    function render(focusIndex, caret) {
      controls = parts.map((part, index) => {
        const node = owner.createElement(part.sourceFieldId ? 'span' : 'div');
        if (part.sourceFieldId) {
          node.className = 'sd-button-assignment-token';
          node.dataset.buttonAssignmentToken = '';
          node.innerHTML = '<span data-button-assignment-label></span><button type="button" data-button-remove-source aria-label="移除变量">×</button>';
          node.lastElementChild.addEventListener('click', () => {
            const left = parts[index - 1], right = parts[index + 1], caret = left.value.length;
            left.value += right.value;
            parts.splice(index, 2);
            render(index - 1, caret);
            refreshOutput();
          });
        } else {
          node.className = 'sd-button-assignment-value';
          node.innerHTML = `<div data-button-literal><textarea rows="1" aria-label="固定文字" data-button-text-input></textarea></div>
            <button type="button" data-button-assignment-source data-button-text-variable aria-haspopup="dialog" aria-expanded="false"
              aria-label="插入变量" title="插入变量">${icon('circlePlus', 18)}</button>`;
          const input = node.querySelector('textarea'), choose = node.lastElementChild;
          input.value = part.value;
          input.addEventListener('input', () => { part.value = input.value; });
          choose.addEventListener('click', () => {
            const { selectionStart, selectionEnd } = input;
            sourcePicker.open(choose, target, binding => {
              const right = { value:part.value.slice(selectionEnd) };
              part.value = part.value.slice(0, selectionStart);
              parts.splice(index + 1, 0, binding, right);
              render(index + 2, 0);
              refreshOutput();
            }, undefined, 'text');
          });
        }
        return { part, node };
      });
      list.replaceChildren(...controls.map(({ node }) => node));
      refresh();
      const input = controls[focusIndex]?.node.querySelector('textarea');
      input?.focus({ preventScroll:true });
      input?.setSelectionRange(caret, caret);
    }
    render();
    return refresh;
  }

  function bindContactSources(host, target, selected) {
    host.innerHTML = `<div class="sd-button-assignment-value">
      <div class="sd-button-contact-sources" data-button-contact-sources></div>
      <button type="button" data-button-assignment-source aria-label="选择赋值来源" aria-haspopup="dialog" aria-expanded="false">${icon('circlePlus', 18)}</button></div>`;
    const list = host.querySelector('[data-button-contact-sources]');
    const choose = host.querySelector('[data-button-assignment-source]');
    const hasActor = () => selected.some(binding => binding.triggerActor);
    const hasField = () => selected.some(binding => binding.sourceFieldId);
    function refresh() {
      choose.disabled = hasActor() && (hasField() || !sourcePicker.hasSource(target, undefined, 'contacts'));
      list.innerHTML = selected.length ? selected.map((binding, index) => {
        const source = binding.sourceFieldId ? sourcePicker.resolve(binding, target, undefined, 'contacts') : null;
        const step = source?.number ? `第${source.number}步` : '已删除步骤';
        const reference = `${step} <span aria-hidden="true">|</span> <span class="sd-button-source-icon" data-field-icon="${esc(binding.icon)}" aria-hidden="true"></span>${esc(binding.title)}`;
        return `<span class="sd-button-assignment-token" data-button-assignment-token${source?.error ? ' data-invalid-source' : ''} title="${esc(source?.error ?? binding.title)}">
          <span data-button-assignment-label>${source?.deleted ? '步骤已被删除' : source ? reference : '触发人'}</span><button type="button" data-button-remove-source="${index}" aria-label="移除赋值来源">×</button></span>`;
      }).join('') : '<span class="sd-note">选择赋值来源</span>';
    }
    choose.addEventListener('click', () => sourcePicker.open(choose, target, binding => {
      selected.push(binding);
      refresh();
      if (choose.disabled) list.lastElementChild.querySelector('[data-button-remove-source]')?.focus({ preventScroll:true });
    }, undefined, 'contacts', { includeActor:!hasActor(), includeFields:!hasField() }));
    list.addEventListener('click', event => {
      const remove = event.target.closest('[data-button-remove-source]');
      if (!remove) return;
      selected.splice(Number(remove.dataset.buttonRemoveSource), 1);
      refresh();
      choose.focus({ preventScroll:true });
    });
    refresh();
    return refresh;
  }

  function showTable() {
    const id = chooseTable?.value || table.id;
    if (targetTable?.id === id) return;
    if (targetTable) storedRows.set(targetTable.id, [...list.children]);
    targetTable = tables.find(item => item.id === id);
    scopeEditor?.show(targetTable);
    styleEditor?.show(targetTable);
    targets = (targetTable?.fields ?? []).filter(field => canTargetSmartButtonField(field) || !cardInteraction
      && (canUseSmartButtonTriggerActorField(field) || !adding && field.type === 'url'));
    list.replaceChildren(...(storedRows.get(id) ?? []));
    if (!storedRows.has(id)) {
      const assignments = (action?.tableId ?? table.id) === id ? smartButtonFieldUpdates(action) : [];
      for (const assignment of assignments) appendAssignment(assignment);
      if (!adding && !assignments.length && targets.length) appendAssignment();
    }
    refresh();
    refreshReferences();
    sourcePicker.outputsChanged();
  }

  function readAction({ allowMissingFields = false } = {}) {
    if (!targetTable) throw Error(`请选择${adding ? '新增' : '修改'}记录所在的数据表`);
    const scope = scopeEditor?.read({ allowMissing:allowMissingFields });
    // The trigger scope returns null. An unfinished scope must remain explicitly empty in the copy.
    const scopeSettings = scope || (scopeEditor && scope === undefined) ? { tableId:targetTable.id, scope:scope ?? null } : undefined;
    if (mode?.value === 'styles') {
      const styles = styleEditor.read();
      return { type, ...scopeSettings, styles };
    }
    function readAssignmentSource(binding, target, title, part) {
      const { number, error, deleted } = sourcePicker.resolve(binding, target, undefined, part);
      if (error && !(allowMissingFields && deleted)) throw Error(`${title}：${error}`);
      const sourceStep = deleted ? deletedAssignmentStep : number;
      return { sourceFieldId:binding.sourceFieldId,
        ...(sourceStep > 1 || sourceStep === deletedAssignmentStep ? { sourceStep } : {}),
        ...(binding.sourcePart ? { sourcePart:binding.sourcePart } : {}) };
    }
    const updates = [], seen = new Set();
    for (const row of list.children) {
      const fieldId = row.querySelector('[name=buttonFieldId]').value;
      const target = targets.find(field => field.id === fieldId);
      if (allowMissingFields && !fieldId && !adding && list.children.length === 1) continue;
      if (!target) throw Error('请选择要设置的字段，或删除未使用的字段项');
      if (seen.has(fieldId)) throw Error('按钮不能重复设置同一个字段');
      seen.add(fieldId);
      const draft = fieldDrafts.get(row).get(fieldId);
      if (draft.textParts) {
        const parts = draft.textParts.filter(part => part.sourceFieldId || part.value);
        const title = `“${target.title}”`;
        if (parts.some(part => part.sourceFieldId)) {
          const textParts = parts.map(part => part.sourceFieldId ? readAssignmentSource(part, target, title, 'text') : part);
          updates.push({ fieldId, textParts });
        } else {
          const value = coerceSmartValue(target, parts.map(part => part.value).join(''));
          if (value === null && target.required) throw Error(`${title}为必填项，请输入设置值`);
          updates.push({ fieldId, value });
        }
        continue;
      }
      if (draft.contactSources) {
        const parts = draft.contactSources;
        if (!parts.length) throw Error(`请为“${target.title}”选择赋值来源`);
        if (parts.length === 1 && parts[0].triggerActor) updates.push({ fieldId, triggerActor:true });
        else updates.push({ fieldId, contactSources:parts.map(binding => {
          if (binding.triggerActor) return { triggerActor:true };
          return readAssignmentSource(binding, target, `“${target.title}”`, 'contacts');
        }) });
        continue;
      }
      if (target.type === 'url') {
        if (!adding && !cardInteraction && draft.clearHyperlink) {
          updates.push({ fieldId, value:null });
          continue;
        }
        const hyperlink = Object.fromEntries(Object.entries(draft.hyperlink).map(([part, { value, binding }]) => {
          const title = `“${target.title}”的${hyperlinkParts[part]}`;
          if (binding) return [part, readAssignmentSource(binding, target, title, part)];
          if (part === 'address' && !smartHyperlinkHref(value)) throw Error(`${title}须为有效的 http 或 https 链接`);
          return [part, { value:value ?? '' }];
        }));
        updates.push({ fieldId, hyperlink });
        continue;
      }
      if (draft.binding?.currentTime) { updates.push({ fieldId, currentTime: true }); continue; }
      if (draft.binding?.triggerActor) { updates.push({ fieldId, triggerActor: true }); continue; }
      if (canUseSmartButtonTriggerActorField(target)) throw Error(`“${target.title}”请选择触发人作为赋值来源`);
      if (draft.binding) {
        updates.push({ fieldId, ...readAssignmentSource(draft.binding, target, `“${target.title}”`) });
        continue;
      }
      const input = row.querySelector('[name=buttonTargetValue]');
      const raw = Object.hasOwn(draft, 'value') ? draft.value : controlValue(input);
      const value = draft.original ? raw : coerceSmartValue(target, Array.isArray(raw) && !raw.length ? null : parseSmartInput(target, raw));
      if (value === null && target.required) throw Error(`“${target.title}”为必填项，请输入设置值`);
      updates.push({ fieldId, value });
    }
    if (adding) {
      if (requireAssignments && !updates.length && !allowMissingFields) throw Error('请至少设置一个字段值');
      if (cardInteraction) return { type, tableId: targetTable.id, updates };
      const count = updates.flatMap(smartButtonAssignmentParts).some(part => part.sourceStep !== undefined) ? 1 : addCount.valueAsNumber;
      if (!Number.isSafeInteger(count) || count < 1 || count > SMART_BUTTON_ADD_MAX) throw Error(`新增数量须为 1 至 ${SMART_BUTTON_ADD_MAX} 的整数`);
      return { type, tableId: targetTable.id, updates, ...(count > 1 ? { count } : {}),
        ...(addPosition.value === 'first' ? { position: 'first' } : {}) };
    }
    if (!updates.length && !allowMissingFields) throw Error('请增加用于修改当前记录的字段值');
    if (scopeSettings) return { type, ...scopeSettings, updates };
    if (!updates.length && !cardInteraction) return { type, tableId:targetTable.id, scope:{ type:'trigger' }, updates };
    if (cardInteraction) return { type, updates };
    return updates.length === 1 && Object.hasOwn(updates[0], 'value') ? { type, ...updates[0] } : { type, updates };
  }

  function outputUpdates() {
    const updates = [];
    for (const row of list.children) {
      const fieldId = row.querySelector('[name=buttonFieldId]').value;
      const draft = fieldDrafts.get(row).get(fieldId);
      const target = targets.find(field => field.id === fieldId);
      for (const binding of draft?.textParts ?? [draft?.binding]) {
        if (!binding?.sourceFieldId) continue;
        const { number, error } = sourcePicker.resolve(binding, target, undefined, draft.textParts ? 'text' : undefined);
        if (!error && number > 1) updates.push({ sourceStep:number });
      }
    }
    return updates;
  }

  chooseTable?.addEventListener('input', showTable);
  chooseTable?.addEventListener('change', showTable);
  addCount?.addEventListener('input', refreshOutput);
  add.addEventListener('click', () => appendAssignment().focus());
  showTable();
  return { pane, readAction, refreshReferences, outputTable: () => adding ? targetTable : scopeEditor?.outputTable(),
    outputUpdates: adding ? outputUpdates : undefined,
    outputCount: addCount ? () => addCount.disabled ? undefined : addCount.valueAsNumber : undefined,
    focus: () => (chooseTable || list.querySelector('[name=buttonFieldId]') || add).focus({ preventScroll: true }) };
}

export function openSmartButtonFlow(form, trigger, { table, tables, getDocument = () => ({ tables }), action, conditions, conditionMode = 'and', type, selfId, canEdit, onSave, wpsButtonMessages, wpsButtonScripts, buttonDelays }) {
  if (!table || (!action && type && !actions[type]) || !canEdit()) return;
  const owner = form.ownerDocument, win = owner.defaultView;
  const editor = form.closest('.sd-editor');
  const dialog = owner.createElement('dialog');
  dialog.className = 'sd-button-flow-dialog';
  dialog.dataset.buttonFlowDialog = '';
  dialog.setAttribute('aria-label', '自动化流程');
  dialog.innerHTML = `<form data-button-flow-form novalidate>
    <header><h2>自动化流程</h2><div class="sd-button-flow-save-actions"><button type="submit" data-button-flow-save>仅保存</button>
      <button type="submit" data-button-flow-enable class="sd-primary">保存并启用</button></div>
      <button type="button" data-button-flow-cancel aria-label="关闭自动化流程">${icon('close', 18)}</button></header>
    <div class="sd-button-flow-body">
      <section class="sd-button-flow-canvas" aria-label="流程步骤">
        <div class="sd-button-flow-step"><span>第1步</span><button type="button" data-button-flow-step="trigger" aria-pressed="false">${icon('cursor', 20)}点击按钮时</button></div>
        <button type="button" data-button-flow-insert-after="trigger" class="sd-button-flow-plus" aria-label="在触发器后添加操作" aria-haspopup="menu">${icon('plus', 15)}</button>
        <div class="sd-field-list sd-button-flow-steps" data-button-flow-steps></div>
        <span class="sd-field-order-status" data-field-order-status role="status"></span>
        <button type="button" data-button-flow-add-step class="sd-button-flow-plus" aria-label="添加操作" aria-haspopup="menu">${icon('plus', 15)}</button>
        <p class="sd-note sd-button-flow-print-note" data-button-flow-print-note hidden></p>
      </section>
      <section class="sd-button-flow-config" aria-label="触发器参数" data-button-flow-pane="trigger" hidden>
        <h3>点击按钮时</h3><p>在数据表中点击按钮触发</p><h4>触发器设置</h4>
        <div class="sd-button-flow-readonly"><span>选择按钮所在的数据表</span><output>${esc(table.title)}</output><span>选择按钮所在的字段</span>
        <output>${esc(form.elements.title.value.trim() || '当前按钮字段')}</output></div>
        ${smartAutomationConditionsMarkup(conditions, undefined, conditionMode)}
        <p class="sd-error" data-button-flow-error role="alert"></p>
      </section>
    </div>
    <footer>${action ? '<button type="button" class="sd-danger" data-button-flow-remove>移除执行操作</button>' : ''}
      <button type="button" data-button-flow-cancel>取消</button></footer>
  </form><div class="sd-button-prompt-notice" data-button-branch-copy-notice role="status"></div>`;
  editor.append(dialog);
  const flow = dialog.querySelector('form'), body = flow.querySelector('.sd-button-flow-body');
  const canvas = flow.querySelector('.sd-button-flow-canvas'), rows = canvas.querySelector('[data-button-flow-steps]');
  const triggerButton = flow.querySelector('[data-button-flow-step=trigger]'), triggerPane = flow.querySelector('[data-button-flow-pane=trigger]');
  const conditionEditor = bindAutomationConditions(triggerPane, table, getDocument, selfId, { canEditTrigger: canEdit, contactViewer: true });
  conditionEditor.show('button', true);
  const steps = [], outputKinds = new Map();
  const scriptFlow = () => steps[0]?.type === 'runAirScript';
  const scriptRegistry = wpsButtonScripts ? new win.AbortController() : null;
  let registeredScripts;
  const stepScripts = scriptRegistry ? {
    load() {
      registeredScripts ??= wpsButtonScripts.load({ signal:scriptRegistry.signal }).catch(error => {
        registeredScripts = undefined;
        throw error;
      });
      return registeredScripts;
    },
  } : null;
  let active = null, nextStepId = 0, closed = false, dismissMenu, dismissAssignmentPicker;
  const branchCopyNotice = dialog.querySelector('[data-button-branch-copy-notice]');
  let branchCopyNoticeTimer;
  const flowSteps = () => steps.flatMap(step => step.branches ? [step, ...step.branches.flatMap(path => path.steps)] : [step]);
  const standaloneType = () => steps[0]?.type === 'printRecord' || !buttonDelays && steps[0]?.type === 'sendWpsMessage'
    ? steps[0].type : undefined;
  const order = bindSmartFieldOrder(canvas, {
    canMove: canEdit,
    onMove() {
      const byId = new Map(steps.map(step => [step.id, step]));
      steps.splice(0, steps.length, ...[...rows.children].map(row => byId.get(row.dataset.managedField)));
      refreshRows();
    },
  });

  function showStep(step) {
    if (active !== step) {
      dismissAssignmentPicker?.();
      active?.hidePicker?.();
    }
    active = step;
    step?.activate?.();
    triggerPane.hidden = !!step;
    triggerButton.setAttribute('aria-pressed', String(!step));
    for (const item of flowSteps()) {
      item.pane.hidden = item.pane.disabled = item !== step;
      item.pick.setAttribute('aria-pressed', String(item === step));
    }
  }

  function sourceRecord(id) {
    if (id === 'trigger') return { id, number:1, title:'第1步按钮触发的记录', icon:'cursor', table, kind:'record', fields:table.fields };
    const nodes = flowSteps(), index = nodes.findIndex(step => step.id === id), step = nodes[index];
    if (!step) return null;
    const number = index + 2, config = actions[step.type];
    const target = step.outputTable();
    return { id, number, title:`第${number}步${outputVerbs[step.type]}的记录`, icon:config.icon, table:target,
      fields:target ? step.outputFields?.() ?? target.fields : [],
      get kind() {
        if (!target) return undefined;
        if (!outputKinds.has(id)) {
          const kind = smartButtonActionOutputKind({ type:step.type, updates:step.outputUpdates?.(), count:step.outputCount?.() }, undefined,
            sourceStep => sourceRecord(nodes[sourceStep - 2]?.id)?.kind);
          outputKinds.set(id, kind);
        }
        return outputKinds.get(id);
      },
    };
  }

  function refreshOutputs() {
    outputKinds.clear();
    dismissAssignmentPicker?.();
    for (const step of flowSteps()) step.refreshReferences?.();
  }

  function assignmentSources(id, path) {
    const ordinal = () => flowSteps().findIndex(step => step.id === id);
    const compatible = (target, field, operator, part) => {
      if (part === 'contacts') return field?.type === 'contact';
      if (part === 'text') return canUseSmartButtonTextSource(field);
      if (part) return canUseSmartButtonHyperlinkSource(field);
      return operator ? canCompareSmartButtonFields(target, field, operator) : canCopySmartButtonField(field, target);
    };
    const preceding = () => {
      const main = path ? steps.slice(0, steps.indexOf(path.parent)) : [];
      const level = path?.steps ?? steps;
      const index = level.findIndex(step => step.id === id);
      return ['trigger', ...main.concat(level.slice(0, index < 0 ? level.length : index)).map(step => step.id)];
    };
    const sources = (target, operator, part) => preceding().map(id => {
      const source = sourceRecord(id);
      return { id, number:source.number, title:source.title, icon:source.icon, tableId:source.table?.id,
        fields: source.fields.filter(field => compatible(target, field, operator, part)).flatMap(field => part && field.type === 'url'
          ? ['label', 'address'].map(sourcePart => ({...field, sourcePart})) : [field]) };
    }).filter(item => item.fields.length);
    return {
      hasSource: (target, operator, part) => preceding().some(id => sourceRecord(id)?.fields.some(field => compatible(target, field, operator, part))),
      dismiss: () => dismissAssignmentPicker?.(),
      stepId: number => flowSteps()[number - 2]?.id,
      findResultChoices() {
        const allowed = new Set(preceding());
        return flowSteps().flatMap((step, index) => step.type === 'findRecords' && allowed.has(step.id)
          ? [{ id:step.id, number:index + 2 }] : []);
      },
      scopeChoices: target => preceding().slice(1).map(sourceRecord).filter(source => source.table?.id === target.id),
      resolveScope(sourceId, target) {
        const index = flowSteps().findIndex(step => step.id === sourceId), destination = ordinal();
        if (index < 0) return { error:'记录范围引用的步骤已删除或更换动作，请重新选择' };
        const number = index + 2;
        if (destination >= 0 && index >= destination) return { number, error:'记录范围必须引用当前步骤之前的记录，请调整顺序或重新选择' };
        if (!preceding().includes(sourceId)) return { number, error:'记录范围须来自当前分支或此前的主流程，请重新选择' };
        const source = sourceRecord(sourceId);
        if (!source.table || source.table.id !== target?.id) return { number, error:'引用步骤不再输出目标表的记录，请重新选择记录范围' };
        return { number, kind:source.kind };
      },
      outputsChanged: refreshOutputs,
      restore(update) {
        const sourceId = update.sourceStep ? flowSteps()[update.sourceStep - 2]?.id : 'trigger';
        const source = sourceRecord(sourceId);
        const field = source?.fields.find(item => item.id === update.sourceFieldId);
        return { sourceId, sourceTableId:source?.table?.id, sourceFieldId:update.sourceFieldId,
          sourcePart:update.sourcePart,
          title:field?.title ?? update.sourceFieldId, icon:field ? smartFieldIcon(field) : '' };
      },
      resolve(binding, target, operator, part) {
        const sourceIndex = flowSteps().findIndex(step => step.id === binding.sourceId);
        if (binding.sourceId !== 'trigger' && sourceIndex < 0) {
          return { deleted:true, error:'引用的步骤已删除或更换动作，请重新选择赋值来源' };
        }
        const number = sourceIndex + 2, index = ordinal();
        if (index >= 0 && sourceIndex >= index) return { number, error:'引用的记录必须来自当前步骤之前，请调整顺序或重新选择' };
        if (!preceding().includes(binding.sourceId)) return { number, error:'赋值来源须在当前分支或此前的主流程，请重新选择' };
        const source = sourceRecord(binding.sourceId);
        if (source.table?.id !== binding.sourceTableId) return { number, error:'引用的步骤目标表已改变，请重新选择赋值来源' };
        const field = source.fields.find(item => item.id === binding.sourceFieldId);
        if (!compatible(target, field, operator, part) || binding.sourcePart && field.type !== 'url') {
          return { number, error:'引用字段已不存在或类型不兼容，请重新选择来源' };
        }
        return { number };
      },
      open(anchor, target, onPick, operator, part, { includeActor = true, includeFields = true } = {}) {
        if (!canEdit()) return;
        const alreadyOpen = anchor.getAttribute('aria-expanded') === 'true';
        dismissAssignmentPicker?.();
        if (alreadyOpen) return;
        dismissMenu?.();
        dismissAssignmentPicker = openSmartButtonValuePicker(dialog, anchor, {
          sources:includeFields ? sources(target, operator, part) : [], currentTime:!operator && canUseSmartButtonCurrentTimeField(target),
          triggerActor:includeActor && !operator && canUseSmartButtonTriggerActorField(target), onPick,
          onClose: () => { dismissAssignmentPicker = undefined; },
        });
      },
    };
  }

  function refreshRows() {
    const nodes = flowSteps();
    const standalone = standaloneType();
    const scriptsOnly = scriptFlow();
    canvas.dataset.stepCount = String(nodes.length);
    canvas.querySelector('[data-button-flow-insert-after=trigger]').hidden = !steps.length;
    const note = canvas.querySelector('[data-button-flow-print-note]');
    note.hidden = !standalone && !scriptsOnly;
    note.textContent = standalone ? `${actions[standalone].title}仅支持单步流程`
      : scriptsOnly ? '从上到下执行已登记的脚本，遇到失败时停止。' : '';
    triggerPane.querySelector('[data-automation-condition-root]').hidden = Boolean(standalone) || scriptsOnly;
    for (const control of canvas.querySelectorAll('.sd-button-flow-plus')) control.disabled = Boolean(standalone) || nodes.length >= SMART_BUTTON_MAX_STEPS;
    nodes.forEach((step, index) => {
      step.row.querySelector('[data-step-number]').textContent = `第${index + 2}步`;
      const level = step.path?.steps ?? steps;
      const handle = step.row.querySelector('[data-field-drag]');
      if (handle) handle.disabled = level.length < 2;
      step.row.querySelector('[data-button-flow-replace-step]').hidden = scriptsOnly && nodes.length > 1;
      step.row.querySelector(':scope > [data-button-flow-insert-after]').hidden = step === level.at(-1);
    });
    refreshOutputs();
  }

  function branchPane(row, sources) {
    const pane = owner.createElement('fieldset');
    pane.className = 'sd-button-flow-config';
    pane.dataset.buttonFlowPane = 'branch';
    pane.setAttribute('aria-label', '配置分支');
    pane.innerHTML = `<h3>分支</h3><p>${actions.branch.description}</p><h4>配置参数</h4>
      <div class="sd-button-branch-config" data-button-branch-config></div>
      <button type="button" data-button-branch-add>＋ 添加分支</button><p class="sd-error" data-button-flow-error role="alert"></p>`;
    row.querySelector('[data-button-flow-insert-after]').insertAdjacentHTML('beforebegin', `<button type="button" class="sd-button-branch-add-lane" data-button-branch-add-lane>＋ 添加分支</button>
      <div class="sd-button-branch-lanes" data-button-branch-lanes></div>`);
    const branches = [];
    return { pane, branches, sources, outputTable:() => undefined,
      refreshReferences() { for (const path of branches) path.editor.refreshSources(); },
      readAction() {
        if (!branches.length) throw Error('请至少添加一个分支');
        return { type:'branch', branches:branches.map(path => {
          const title = path.title.value.trim();
          if (!title) throw Error('请填写分支名称');
          const conditions = path.editor.read();
          if (!conditions.length) throw Error(`请为“${title}”设置至少一条分支条件`);
          return { title, conditions };
        }) };
      },
    };
  }

  function canCopyBranch(path) {
    return canEdit() && path.parent.branches.includes(path) && path.parent.branches.length < SMART_BUTTON_MAX_STEPS
      && flowSteps().length + path.steps.length <= SMART_BUTTON_MAX_STEPS;
  }

  function copyBranch(path) {
    if (!canCopyBranch(path)) return;
    const { parent } = path;
    const message = parent.pane.querySelector('[data-button-flow-error]');
    message.textContent = '';
    let validating = parent, conditions, actionsToCopy;
    try {
      conditions = path.editor.read({ allowMissingValue:true });
      actionsToCopy = path.steps.map(step => {
        validating = step;
        showStep(step);
        const errorOutput = step.pane.querySelector('[data-button-flow-error]');
        errorOutput.textContent = '';
        return readStepAction(step, { allowMissingFields:true });
      });
    } catch (error) {
      validating.pane.querySelector('[data-button-flow-error]').textContent = error.message;
      return;
    }
    const first = flowSteps().indexOf(path.steps[0]) + 2;
    const copiedNumbers = new Map(path.steps.map((_, index) => [first + index, first + index + path.steps.length]));
    const copiedSteps = actionsToCopy.map(action => {
      const needsScope = action.type === 'updateRecord' && action.scope?.type === 'step'
        && copiedNumbers.has(action.scope.sourceStep);
      // A copied update must explicitly choose which records from its new branch it can modify.
      const { updates, ...draft } = needsScope ? { ...action, scope:null } : action;
      const copied = JSON.parse(JSON.stringify(draft, (key, value) => {
        return key === 'sourceStep' || key === 'findStep' ? copiedNumbers.get(value) ?? value : value;
      }));
      if (updates) copied.updates = JSON.parse(JSON.stringify(updates, (key, value) =>
        key === 'sourceStep' && copiedNumbers.has(value) ? deletedAssignmentStep : value));
      return copied;
    });
    const title = (path.title.value.trim() || '分支').slice(0, SMART_BUTTON_LABEL_MAX - '副本'.length) + '副本';
    const copy = addBranch(parent, { title, conditions, steps:copiedSteps }, parent.branches.indexOf(path) + 1, { copying:true });
    showStep(parent);
    copy.title.focus({ preventScroll:true });
    const notice = owner.createElement('p');
    notice.textContent = '复制成功';
    branchCopyNotice.replaceChildren(notice);
    win.clearTimeout(branchCopyNoticeTimer);
    branchCopyNoticeTimer = win.setTimeout(() => branchCopyNotice.replaceChildren(), 3000);
  }

  function addBranch(parent, saved, index = parent.branches.length, { copying = false } = {}) {
    const item = owner.createElement('section'), lane = owner.createElement('section');
    const title = saved?.title ?? `分支${parent.branches.length + 1}`;
    item.className = 'sd-button-branch-config-item sd-button-record-scope-conditions';
    item.dataset.buttonBranchConfigItem = '';
    item.innerHTML = `<div class="sd-button-branch-heading"><input type="text" maxlength="${SMART_BUTTON_LABEL_MAX}"
      aria-label="分支名称" data-button-branch-title value="${esc(title)}"><button type="button" data-button-branch-menu
      aria-label="分支操作" aria-haspopup="menu" aria-expanded="false">${icon('more', 15)}</button></div>${smartAutomationConditionsMarkup(saved?.conditions, '添加分支条件')}`;
    lane.className = 'sd-button-branch-lane';
    lane.dataset.buttonBranchLane = '';
    lane.innerHTML = `<strong>${esc(title)}</strong><div class="sd-button-branch-steps"></div><button type="button" class="sd-button-flow-plus"
      data-button-branch-add-step aria-label="在${esc(title)}中添加操作" aria-haspopup="menu">${icon('plus', 15)}</button>`;
    const editor = bindAutomationConditions(item, table, getDocument, selfId, {
      contactViewer: true,
      findResults: { choices:parent.sources.findResultChoices, stepId:parent.sources.stepId },
      mountSourceOperand: (operand, { rule, field, operator, binding }) => bindSmartButtonConditionValue(operand, {
        field, operator, binding:binding ?? (rule.sourceFieldId ? parent.sources.restore(rule) : undefined), sources:parent.sources,
      }),
    });
    editor.show('branch', true);
    const addAction = lane.querySelector('[data-button-branch-add-step]');
    const path = { parent, steps:[], lane, item, editor, title:item.querySelector('[data-button-branch-title]'), host:lane.querySelector('.sd-button-branch-steps') };
    path.title.addEventListener('input', () => {
      const title = path.title.value.trim() || '分支';
      lane.querySelector('strong').textContent = title;
      addAction.setAttribute('aria-label', `在${title}中添加操作`);
    });
    addAction.addEventListener('click', event => {
      event.stopPropagation();
      openActionMenu(addAction, path.steps.length, path);
    });
    item.querySelector('[data-button-branch-menu]').addEventListener('click', event => {
      menu(event.currentTarget, '分支操作', [
        { value:'rename', label:'重命名' },
        ...(canCopyBranch(path) ? [{ value:'copy', label:'复制' }] : []),
        { value:'delete', label:'删除' },
      ], choice => {
        if (!canEdit()) return;
        if (choice === 'rename') { path.title.focus({ preventScroll:true }); path.title.select(); return; }
        if (choice === 'copy') { copyBranch(path); return; }
        for (const step of path.steps) { step.dispose?.(); step.pane.remove(); }
        item.remove(); lane.remove();
        parent.branches.splice(parent.branches.indexOf(path), 1);
        const add = parent.pane.querySelector('[data-button-branch-add]');
        add.disabled = false;
        parent.row.querySelector('[data-button-branch-add-lane]').disabled = false;
        add.focus({ preventScroll:true });
        refreshRows();
      });
    });
    const following = parent.branches[index];
    parent.branches.splice(index, 0, path);
    parent.pane.querySelector('[data-button-branch-config]').insertBefore(item, following?.item ?? null);
    parent.row.querySelector('[data-button-branch-lanes]').insertBefore(lane, following?.lane ?? null);
    for (const step of saved?.steps ?? []) {
      createStep(step.type, step, path.steps.length, path, { requireAssignments:copying && step.type === 'addRecord' });
    }
    const full = parent.branches.length >= SMART_BUTTON_MAX_STEPS;
    parent.pane.querySelector('[data-button-branch-add]').disabled = full;
    parent.row.querySelector('[data-button-branch-add-lane]').disabled = full;
    refreshRows();
    return path;
  }

  function createStep(type, action, index = steps.length, path, { requireAssignments = false } = {}) {
    const id = String(++nextStepId), config = actions[type];
    const level = path?.steps ?? steps, host = path?.host ?? rows;
    const row = owner.createElement('div');
    row.className = 'sd-button-flow-step-row';
    row.dataset.buttonFlowStepRow = '';
    if (!path) row.dataset.managedField = id;
    row.innerHTML = `<div class="sd-button-flow-step"><span data-step-number></span><div class="sd-button-flow-node">
      ${path ? '' : `<button type="button" data-field-drag aria-label="移动${config.title}步骤（使用上下方向键）" title="拖动调整顺序">${icon('grip', 16)}</button>`}
      <button type="button" data-button-flow-step="action" data-step-type="${type}" aria-pressed="false" title="${config.title}">${icon(config.icon, 19)}<span data-field-name>${config.title}</span></button>
      <button type="button" data-button-flow-replace-step aria-label="更换${config.title}动作" title="更换动作" aria-haspopup="menu" aria-expanded="false">${icon('refresh', 16)}</button>
      <button type="button" data-button-flow-step-menu aria-label="步骤操作" aria-haspopup="menu">${icon('more', 17)}</button></div></div>
      <button type="button" class="sd-button-flow-plus sd-button-flow-insert-step" data-button-flow-insert-after="${id}" aria-label="在此步骤后添加操作" aria-haspopup="menu">${icon('plus', 15)}</button>`;
    const mount = actionPanes[type] ?? actionPane;
    const sources = assignmentSources(id, path);
    const stepIndex = () => steps.findIndex(step => step.id === id);
    const initialIds = type === 'runAirScript' ? steps.map(step => step.id) : [];
    const airScriptFlow = type === 'runAirScript' ? {
      initialStepId: number => initialIds[number - 2],
      stepNumber: () => stepIndex() + 2,
      priorSteps: () => steps.slice(0, Math.max(0, stepIndex())).map(({ id, scriptId }, i) =>
        ({ id, scriptId:scriptId(), number:i + 2 })),
      refresh: refreshOutputs,
    } : undefined;
    const step = { id, type, row, path, pick: row.querySelector('[data-button-flow-step]'),
      ...(type === 'branch' ? branchPane(row, sources) : mount(owner, { table, tables, getDocument, type, action, sourcePicker:sources, selfId, stepId:id,
        wpsButtonMessages, wpsButtonScripts:stepScripts, airScriptFlow, requireAssignments,
        mountCardInteraction: options => actionPane(owner, { ...options, table, tables, cardInteraction: true }) })) };
    if (type === 'branch') step.focus = () => step.pane.querySelector('[data-button-branch-title], [data-button-branch-add]')?.focus({ preventScroll:true });
    row.querySelector('[data-button-flow-step-menu]').addEventListener('click', event => stepMenu(event.currentTarget, step));
    row.querySelector('[data-button-flow-replace-step]').addEventListener('click', event => replaceActionMenu(event.currentTarget, step));
    step.pick.addEventListener('click', () => showStep(step));
    host.insertBefore(row, level[index]?.row ?? null);
    level.splice(index, 0, step);
    body.append(step.pane);
    if (type === 'branch') {
      const appendBranch = () => { showStep(step); addBranch(step).title.focus(); };
      step.pane.querySelector('[data-button-branch-add]').addEventListener('click', appendBranch);
      row.querySelector('[data-button-branch-add-lane]').addEventListener('click', appendBranch);
      for (const branch of action?.branches ?? [null, null]) addBranch(step, branch);
    }
    refreshRows();
    return step;
  }

  function menu(anchor, label, choices, onPick) {
    const opening = anchor.getAttribute('aria-expanded') !== 'true';
    dismissAssignmentPicker?.();
    dismissMenu?.();
    if (opening) dismissMenu = openSmartMenu(dialog, anchor, label, choices, onPick);
  }

  function removeStep(step, level, index) {
    const removed = [step, ...(step.branches?.flatMap(path => path.steps) ?? [])];
    step.row.remove();
    for (const node of removed) { node.dispose?.(); node.pane.remove(); }
    level.splice(index, 1);
    return removed;
  }

  function replaceActionMenu(anchor, step) {
    menu(anchor, '更换动作', actionChoices(step.path, step), choice => {
      const level = step.path?.steps ?? steps;
      const index = level.indexOf(step);
      if (!canEdit() || index < 0) return;
      removeStep(step, level, index);
      // A different action can select different records even when its output fields are the same.
      const defaults = ['addRecord', 'findRecords', 'updateRecord', 'deleteRecord'].includes(choice)
        ? defaultRecordAction(choice)
        : null;
      const replacement = createStep(choice, defaults, index, step.path, { requireAssignments:choice === 'addRecord' });
      showStep(replacement);
      replacement.focus();
    });
  }

  function defaultRecordAction(type) {
    return { type, tableId:tables[0]?.id ?? table.id, ...(type === 'addRecord' ? {} : { scope:{ type:'all' } }) };
  }

  function readStepAction(step, options) {
    if (options?.allowMissingFields && step.readDraft) return step.readDraft();
    step.validateInputs?.();
    const invalid = [...step.pane.querySelectorAll(':invalid:is(input,select,textarea)')].find(control =>
      !(options?.allowMissingFields && step.type === 'updateRecord' && control.name === 'buttonRecordScope' && control.validity.valueMissing));
    if (invalid) {
      showStep(step);
      invalid.reportValidity();
      throw Error(invalid.validationMessage);
    }
    return step.readAction(options);
  }

  function copyStep(step, index) {
    showStep(step);
    const message = step.pane.querySelector('[data-button-flow-error]');
    message.textContent = '';
    let action;
    try { action = readStepAction(step); }
    catch (error) { message.textContent = error.message; return; }
    const copy = createStep(step.type, action, index + 1, step.path);
    showStep(copy);
    copy.focus();
  }

  function stepMenu(anchor, step) {
    const level = step.path?.steps ?? steps, host = step.path?.host ?? rows;
    const canCopy = () => localLeafActionTypes.includes(step.type) && flowSteps().length < SMART_BUTTON_MAX_STEPS;
    const index = level.indexOf(step);
    if (!canEdit() || index < 0) return;
    menu(anchor, '步骤操作', [
      ...(canCopy() ? [{ value:'copy', label:'复制操作' }] : []),
      ...(index > 0 ? [{ value:'up', label:'上移一步' }] : []),
      ...(index < level.length - 1 ? [{ value:'down', label:'下移一步' }] : []),
      { value:'delete', label:'删除步骤' },
    ], choice => {
      if (!canEdit() || level.indexOf(step) !== index) return;
      if (choice === 'copy') {
        if (canCopy()) copyStep(step, index);
        return;
      }
      if (choice === 'delete') {
        const removed = removeStep(step, level, index);
        const next = removed.includes(active) ? level[Math.min(index, level.length - 1)] ?? step.path?.parent ?? null : active;
        showStep(next);
        refreshRows();
        (next?.pick || triggerButton).focus({ preventScroll: true });
        return;
      }
      const destination = index + (choice === 'up' ? -1 : 1);
      level.splice(index, 1);
      level.splice(destination, 0, step);
      host.insertBefore(step.row, level[destination + 1]?.row ?? null);
      refreshRows();
      anchor.focus({ preventScroll: true });
    });
  }

  function actionChoices(path, replacing) {
    const canUseStandalone = !path && (steps.length === 0 || (steps.length === 1 && replacing === steps[0]));
    const scriptsOnly = scriptFlow();
    const hasTriggerConditions = triggerPane.querySelector('[data-automation-condition-list]').childElementCount > 0;
    return Object.entries(actions).filter(([type]) => {
      if (type === replacing?.type) return true;
      if (type === 'runAirScript') return Boolean(wpsButtonScripts) && (scriptsOnly || canUseStandalone);
      if (scriptsOnly && !canUseStandalone) return false;
      if (type === 'sendWpsMessage') return Boolean(wpsButtonMessages) && (Boolean(buttonDelays) || canUseStandalone);
      if (type === 'delay') return Boolean(buttonDelays);
      return true;
    }).map(([value, { title, group }]) => ({ value, label:title, group, keepOpen:value === replacing?.type,
      ...(value === 'printRecord' && !canUseStandalone ? { unavailableReason:'如需使用自定义打印，请删除其他操作' } : {}),
      ...(value === 'runAirScript' && hasTriggerConditions ? { unavailableReason:'执行 AirScript 脚本前，请先移除按钮触发条件' } : {}),
      ...(value === 'branch' && path ? { unavailableReason:'暂不支持条件指令嵌套使用' } : {}),
    }));
  }

  function openActionMenu(anchor, index, path) {
    menu(anchor, '添加操作', actionChoices(path), choice => {
      const defaults = path && (choice === 'findRecords' || choice === 'updateRecord') ? defaultRecordAction(choice) : null;
      const step = createStep(choice, defaults, index, path, { requireAssignments:Boolean(path) && choice === 'addRecord' });
      showStep(step);
      step.focus();
    });
  }
  canvas.addEventListener('click', event => {
    const target = event.target.closest('.sd-button-flow-plus');
    if (!target || target.disabled) return;
    const after = target.dataset.buttonFlowInsertAfter;
    const previous = after ? flowSteps().find(step => step.id === after) : undefined;
    const level = previous?.path?.steps ?? steps;
    const index = after === 'trigger' ? 0 : previous ? level.indexOf(previous) + 1 : level.length;
    openActionMenu(target, index, previous?.path);
  });
  triggerButton.addEventListener('click', () => showStep(null));
  if (action) for (const leaf of smartButtonActions(action)) createStep(leaf.type, leaf);
  else if (type) createStep(type);
  else refreshRows();
  showStep(steps[0]);

  const watcher = new win.MutationObserver(() => { if (!canEdit()) close(false); });
  watcher.observe(form.closest('.sd-panel-host'), { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'hidden'] });
  if (editor.parentElement) watcher.observe(editor.parentElement, { childList: true });

  function close(restore = true) {
    if (closed) return;
    closed = true;
    watcher.disconnect();
    win.clearTimeout(branchCopyNoticeTimer);
    scriptRegistry?.abort();
    dismissMenu?.();
    dismissAssignmentPicker?.();
    order.destroy();
    for (const step of flowSteps()) step.dispose?.();
    form.removeAttribute('data-button-flow-editing');
    dialog.close();
    dialog.remove();
    if (restore && trigger.isConnected && !trigger.hidden && !trigger.matches(':disabled')) trigger.focus({ preventScroll: true });
  }
  function save(next, enabled, conditions, mode) {
    if (!canEdit()) { close(false); return; }
    close();
    onSave(next, enabled, conditions, mode);
  }

  dialog.addEventListener('keydown', event => {
    event.stopPropagation();
    if (event.isComposing) return;
    if (event.key === 'Escape') { event.preventDefault(); close(); }
    else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') event.preventDefault();
  });
  dialog.addEventListener('cancel', event => { event.preventDefault(); event.stopPropagation(); close(); });
  dialog.addEventListener('close', () => close());
  for (const event of ['input', 'change', 'click']) dialog.addEventListener(event, event => event.stopPropagation());
  for (const cancel of flow.querySelectorAll('[data-button-flow-cancel]')) cancel.addEventListener('click', () => close());
  flow.querySelector('[data-button-flow-remove]')?.addEventListener('click', () => save(null, true, []));
  flow.addEventListener('submit', event => {
    event.preventDefault();
    event.stopPropagation();
    for (const message of flow.querySelectorAll('[data-button-flow-error]')) message.textContent = '';
    let validating = null;
    try {
      // Selection changes here are synchronous. Only the invalid step is revealed on a failed save.
      showStep(null);
      const rules = standaloneType() || scriptFlow() ? [] : conditionEditor.read();
      if (!steps.length) throw Error('请添加至少一个执行操作');
      function readStep(step) {
        validating = step;
        step.pane.disabled = false;
        const value = readStepAction(step);
        if (step.branches) value.branches = value.branches.map((branch, index) =>
          ({ ...branch, steps:step.branches[index].steps.map(readStep) }));
        return value;
      }
      const leaves = steps.map(readStep);
      const mode = rules.length ? conditionEditor.readMode() : undefined;
      save(leaves.length === 1 ? leaves[0] : { type:'sequence', steps:leaves }, event.submitter?.hasAttribute('data-button-flow-enable') === true, rules, mode);
    } catch (error) {
      showStep(validating);
      (validating?.pane || triggerPane).querySelector('[data-button-flow-error]').textContent = error.message;
      if (!validating) {
        const invalid = triggerPane.querySelector('[data-automation-conditions]:not([hidden]) :focus');
        if (!invalid && !steps.length) triggerButton.focus({ preventScroll: true });
      }
    }
  });
  form.setAttribute('data-button-flow-editing', '');
  dialog.showModal();
  if (steps.length) steps[0].focus();
  else openActionMenu(canvas.querySelector('[data-button-flow-add-step]'), 0);
}
