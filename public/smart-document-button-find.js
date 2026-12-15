import { bindSmartButtonRecordScope, smartButtonRecordScopeMarkup } from './smart-document-button-record-scope.js';
import { esc, fieldOption, smartFieldIcon } from './smart-document-render.js';
import { icon } from './icons.js';

export function findButtonActionPane(owner, { table, tables, getDocument, action, sourcePicker, selfId, stepId }) {
  const pane = owner.createElement('fieldset');
  pane.className = 'sd-button-flow-config sd-button-flow-action';
  pane.dataset.buttonFlowPane = 'action';
  pane.setAttribute('aria-label', '查找内容配置参数');
  const tableOptions = tables.map(item => fieldOption(item, action?.tableId ?? table.id)).join('');
  pane.innerHTML = `<h3>查找内容</h3><p>查找符合条件的记录</p><h4>配置参数</h4>
    <label>选择记录所在的数据表<select name="buttonTargetTable" required>${tableOptions}</select></label>
    ${smartButtonRecordScopeMarkup(true)}
    <div class="sd-button-find-field-picker" data-button-find-field-picker>
      <span>选择查找内容</span><div class="sd-button-find-selection">
        <div class="sd-button-find-chips" data-button-find-chips></div>
        <button type="button" data-button-find-fields-open aria-label="选择查找内容" aria-expanded="false">${icon('down', 15)}</button>
      </div>
      <div class="sd-button-find-menu" data-button-find-fields-menu role="group" aria-label="查找结果字段" hidden>
        <input type="search" data-button-find-search aria-label="搜索返回字段" placeholder="搜索字段" autocomplete="off">
        <div data-button-find-options></div>
      </div>
    </div>
    <fieldset class="sd-button-find-empty"><legend>未查找到内容时</legend><label><input type="radio" name="buttonFindOnEmpty_${esc(stepId)}" data-button-find-on-empty value="continue"${action?.onEmpty !== 'stop' ? ' checked' : ''}>继续执行</label>
      <label><input type="radio" name="buttonFindOnEmpty_${esc(stepId)}" data-button-find-on-empty value="stop"${action?.onEmpty === 'stop' ? ' checked' : ''}>终止</label></fieldset>
    <p class="sd-error" data-button-flow-error role="alert"></p>`;
  const tableControl = pane.querySelector('[name=buttonTargetTable]');
  const picker = pane.querySelector('[data-button-find-field-picker]');
  const toggle = picker.querySelector('[data-button-find-fields-open]'), menu = picker.querySelector('[data-button-find-fields-menu]');
  const search = menu.querySelector('[data-button-find-search]'), options = menu.querySelector('[data-button-find-options]');
  const chips = picker.querySelector('[data-button-find-chips]');
  const scopeEditor = bindSmartButtonRecordScope(pane, { table, getDocument, action, selfId, sources:sourcePicker, lookup:true });
  const drafts = new Map();
  let targetTable, picked = new Set(), projection = [];

  const glyph = field => `<span class="sd-button-source-icon" data-field-icon="${esc(smartFieldIcon(field))}" aria-hidden="true"></span>`;

  function paintChips() {
    const fields = new Map((targetTable?.fields ?? []).map(field => [field.id, field]));
    projection = [...picked].map(id => fields.get(id)).filter(Boolean);
    chips.innerHTML = projection.length ? projection.map(field => `<span class="sd-button-find-chip" data-button-find-chip="${esc(field.id)}" title="${esc(field.title)}">
      ${glyph(field)}<span>${esc(field.title)}</span><button type="button" data-button-find-remove aria-label="移除 ${esc(field.title)}">×</button></span>`).join('')
      : '<span class="sd-note">选择字段</span>';
  }

  function paintOptions() {
    const phrase = search.value.trim().toLocaleLowerCase('zh-CN');
    const matching = targetTable?.fields.filter(field => field.title.toLocaleLowerCase('zh-CN').includes(phrase)) ?? [];
    options.innerHTML = matching.length ? matching.map(field => `<label><input type="checkbox" data-button-find-field="${esc(field.id)}"${picked.has(field.id) ? ' checked' : ''}>
      ${glyph(field)}<span>${esc(field.title)}</span></label>`).join('') : '<p class="sd-note">没有匹配的字段</p>';
  }

  function open(value, restore = false) {
    if (value && menu.hidden) {
      search.value = '';
      paintOptions();
    }
    menu.hidden = !value;
    toggle.setAttribute('aria-expanded', String(value));
    if (value) search.focus();
    else if (restore) toggle.focus({ preventScroll:true });
  }

  function showTable() {
    const id = tableControl.value;
    if (targetTable?.id === id) return;
    targetTable = tables.find(item => item.id === id);
    if (!drafts.has(id)) drafts.set(id, new Set(action?.tableId === id ? action.fieldIds : []));
    picked = drafts.get(id);
    open(false);
    scopeEditor.show(targetTable);
    paintChips();
    sourcePicker.outputsChanged();
  }

  function readAction({ allowMissingFields = false } = {}) {
    if (!targetTable) throw Error('请选择记录所在的数据表');
    const scope = scopeEditor.read(), fieldIds = projection.map(field => field.id);
    if (!fieldIds.length && !allowMissingFields) throw Error('请选择要返回的字段');
    return { type:'findRecords', tableId:targetTable.id, scope, fieldIds,
      onEmpty:pane.querySelector('[data-button-find-on-empty]:checked').value };
  }

  search.addEventListener('input', paintOptions);
  toggle.addEventListener('click', () => open(menu.hidden));
  picker.addEventListener('focusout', event => { if (!picker.contains(event.relatedTarget)) open(false); });
  picker.addEventListener('keydown', event => {
    if (event.isComposing || menu.hidden) return;
    if (event.key === 'Enter' && event.target === search) event.preventDefault();
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); open(false, true); }
  });
  options.addEventListener('input', event => {
    const { buttonFindField } = event.target.dataset;
    if (!buttonFindField) return;
    if (event.target.checked) picked.add(buttonFindField); else picked.delete(buttonFindField);
    paintChips();
    sourcePicker.outputsChanged();
  });
  chips.addEventListener('click', event => {
    const remove = event.target.closest('[data-button-find-remove]');
    if (!remove) return;
    picked.delete(remove.closest('[data-button-find-chip]').dataset.buttonFindChip);
    paintChips();
    if (!menu.hidden) paintOptions();
    toggle.focus({ preventScroll:true });
    sourcePicker.outputsChanged();
  });
  tableControl.addEventListener('input', showTable);
  tableControl.addEventListener('change', showTable);
  showTable();
  return { pane, readAction, outputTable:() => targetTable, outputFields:() => projection, refreshReferences:scopeEditor.refresh,
    hidePicker:() => open(false),
    focus:() => tableControl.focus({ preventScroll:true }) };
}
