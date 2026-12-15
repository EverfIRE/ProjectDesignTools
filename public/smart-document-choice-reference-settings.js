import { SMART_DOCUMENT_LIMITS } from './core/smart-document.js';
import { canMatchChoiceReference, supportsChoiceReference } from './core/smart-document-choice-reference.js';
import { esc } from './smart-document-render.js';

const options = (fields, selected, placeholder) => `<option value="">${placeholder}</option>${fields.map(field =>
  `<option value="${esc(field.id)}"${field.id === selected ? ' selected' : ''}>${esc(field.title)}</option>`).join('')}`;
const readRules = form => [...form.querySelectorAll('[data-choice-reference-rule]')].map(row => ({
  sourceFieldId: row.querySelector('[data-choice-reference-source-rule]').value,
  currentFieldId: row.querySelector('[data-choice-reference-current-rule]').value,
}));

export function choiceReferenceSettingsMarkup(field, tables, tableId) {
  const reference = field?.choiceReference;
  return `<div class="sd-field-validation" data-choice-reference-settings hidden
      data-original-field="${esc(field?.id)}" data-current-table="${esc(tableId)}" data-reference-draft="${esc(JSON.stringify(reference?.rules ?? []))}">
    <div class="sd-choice-reference-source">
      <label class="sd-setting-label">来源数据表<select name="choiceReferenceTable">${options(tables, reference?.tableId, '选择数据表')}</select></label>
      <label class="sd-setting-label">引用字段<select name="choiceReferenceField" data-reference-field="${esc(reference?.fieldId)}"></select></label>
    </div>
    <div data-choice-reference-filters hidden>
      <label class="sd-setting-label">引用条件<select name="choiceReferenceMode"><option value="all">匹配所有条件</option><option value="any"${reference?.mode === 'any' ? ' selected' : ''}>匹配任一条件</option></select></label>
      <div data-choice-reference-rules></div>
    </div>
    <button type="button" data-add-choice-reference-rule>＋ 添加筛选条件</button>
  </div>`;
}

export function readSmartChoiceReference(form) {
  const controls = form.elements;
  if (!supportsChoiceReference(controls.type.value) || !controls.choiceReferenceEnabled.checked) return null;
  const tableId = controls.choiceReferenceTable.value, fieldId = controls.choiceReferenceField.value;
  if (!tableId || !fieldId) throw Error('请选择引用选项的来源数据表和字段');
  const rules = readRules(form);
  if (rules.some(rule => !rule.sourceFieldId || !rule.currentFieldId)) throw Error('请选择引用条件两侧的字段或删除该条件');
  return { tableId, fieldId, mode: controls.choiceReferenceMode.value, rules };
}

export function bindSmartChoiceReference(form, tables, onModeChanged) {
  const root = form.querySelector('[data-choice-reference-settings]'), controls = form.elements;
  const mode = controls.choiceReferenceEnabled, table = controls.choiceReferenceTable, field = controls.choiceReferenceField;
  const rules = root.querySelector('[data-choice-reference-rules]'), filters = root.querySelector('[data-choice-reference-filters]');
  const add = root.querySelector('[data-add-choice-reference-rule]');
  const current = tables.find(item => item.id === root.dataset.currentTable);
  const eligible = list => (list ?? []).filter(item => canMatchChoiceReference(item, item));
  const sameField = item => table.value === current?.id && item.id === root.dataset.originalField;
  const currentFields = eligible(current?.fields).filter(item => item.id !== root.dataset.originalField);
  const sourceFields = () => tables.find(item => item.id === table.value)?.fields.filter(item => !sameField(item)) ?? [];

  function renderRules(drafts) {
    rules.innerHTML = drafts.map(rule => `<div class="sd-link-match-rule" data-choice-reference-rule>
      <select name="choiceReferenceRuleSource" data-choice-reference-source-rule aria-label="引用条件的来源字段">${options(eligible(sourceFields()), rule.sourceFieldId, '选择来源字段')}</select><span>等于</span>
      <select name="choiceReferenceRuleCurrent" data-choice-reference-current-rule aria-label="引用条件的当前字段">${options(currentFields, rule.currentFieldId, '选择当前字段')}</select>
      <button type="button" data-remove-choice-reference-rule aria-label="移除引用条件">×</button>
    </div>`).join('');
    filters.hidden = drafts.length === 0;
    add.disabled = !table.value || drafts.length >= SMART_DOCUMENT_LIMITS.conditions;
  }
  function updateSource(selected) {
    field.innerHTML = options(sourceFields().filter(item => supportsChoiceReference(item.type)), selected, table.value ? '选择单选项或多选项字段' : '请先选择数据表');
  }
  function setMode() {
    const supported = supportsChoiceReference(controls.type.value);
    mode.closest('label').hidden = !supported;
    root.hidden = !supported || !mode.checked;
    form.querySelector('[data-choice-local-settings]').hidden = !root.hidden;
    onModeChanged();
  }
  table.addEventListener('input', () => {
    updateSource('');
    renderRules(readRules(form).map(({ currentFieldId }) => ({ currentFieldId })));
  });
  mode.addEventListener('input', setMode);
  root.addEventListener('click', event => {
    const remove = event.target.closest('[data-remove-choice-reference-rule]');
    if (event.target === add) renderRules([...readRules(form), {}]);
    else if (remove) {
      remove.closest('[data-choice-reference-rule]').remove();
      renderRules(readRules(form));
    } else return;
    root.dispatchEvent(new form.ownerDocument.defaultView.Event('input', { bubbles: true }));
  });
  updateSource(field.dataset.referenceField);
  renderRules(JSON.parse(root.dataset.referenceDraft));
  return setMode;
}
