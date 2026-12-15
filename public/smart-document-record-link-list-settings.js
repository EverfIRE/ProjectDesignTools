import { SMART_DOCUMENT_LIMITS } from './core/smart-document.js';
import { icon } from './icons.js';
import { bindSmartConditionChoices, isNumericSmartConditionField, readSmartConditionValue, smartConditionOperatorLabel, smartConditionOperators, smartConditionUsesValue, smartConditionValueMarkup } from './smart-document-condition-input.js';
import { esc, smartFieldIcon } from './smart-document-render.js';

const filters = 'filters';
const sorts = 'sorts';
const optionOrder = field => field.type === 'select' && !field.choiceReference;
const token = (value, title = value) => ({ value, title });
const option = ({ value, title }, selected) => `<option value="${esc(value)}"${value === selected ? ' selected' : ''}>${esc(title)}</option>`;
const itemOptions = (fields, selected) => fields.map(field => option(token(field.id, `${smartFieldIcon(field)} ${field.title}`), selected)).join('');

function directionOptions(field, direction) {
  const labels = optionOrder(field) ? ['选项顺序', '选项倒序']
    : isNumericSmartConditionField(field) || field.type === 'numbering' && field.numberingFormat?.mode !== 'custom' ? ['从小到大', '从大到小'] : ['升序', '降序'];
  return ['asc', 'desc'].map((id, index) => option(token(id, labels[index]), direction)).join('');
}

export function recordLinkListSettingsMarkup(fields) {
  if (!fields.length) return { buttons: '', panels: '' };
  const toggle = (kind, label, glyph) => `<button type="button" data-record-link-list-toggle="${kind}" aria-expanded="false">${icon(glyph, 15)}${label}</button>`;
  const panel = (kind, label, title, content = '') => `<section class="sd-record-link-list-panel" data-record-link-list-panel="${kind}" aria-label="${label}" hidden>
    <div class="sd-record-link-list-heading"><span>${label}</span>${content}</div>
    <div data-record-link-list-rules="${kind}"></div>
    <button type="button" data-record-link-list-add="${kind}">＋ ${title}</button>
  </section>`;
  return {
    buttons: `<div class="sd-record-link-list-toggles">${toggle(filters, '筛选', 'filter')}${toggle(sorts, '排序', 'sort')}</div>`,
    panels: `<div data-record-link-list-settings>
      ${panel(filters, '设置筛选条件', '筛选条件', '<select data-record-link-list-mode aria-label="条件关系"><option value="and">满足所有条件</option><option value="or">满足任一条件</option></select>')}
      ${panel(sorts, '设置排序规则', '排序规则')}
    </div>`,
  };
}

export function bindRecordLinkListSettings(picker, fields, changed, { getRecords } = {}) {
  const root = picker.querySelector('[data-record-link-list-settings]');
  if (!root) return { read: () => ({ filters: [], filterMode: 'and', sorts: [] }) };
  const filterMode = root.querySelector('[data-record-link-list-mode]');
  const byId = new Map(fields.map(field => [field.id, field]));
  const panel = kind => root.querySelector(`[data-record-link-list-panel=${kind}]`);
  const list = kind => root.querySelector(`[data-record-link-list-rules=${kind}]`);
  const toggle = kind => picker.querySelector(`[data-record-link-list-toggle=${kind}]`);
  const addControl = kind => root.querySelector(`[data-record-link-list-add=${kind}]`);
  const selectedField = row => row.querySelector('[data-record-link-list-field]');
  let lastState;

  function read() {
    const active = [];
    for (const row of list(filters).children) {
      const fieldId = selectedField(row).value;
      const field = byId.get(fieldId);
      const operator = row.querySelector('[data-record-link-list-operator]').value;
      if (!smartConditionUsesValue(operator)) { active.push({ fieldId, operator }); continue; }
      const control = row.querySelector('[data-record-link-list-value]');
      try {
        const value = readSmartConditionValue(control, field, operator);
        control.removeAttribute('aria-invalid');
        control.removeAttribute('title');
        if (value !== undefined) active.push({ fieldId, operator, value });
      } catch (error) {
        control.setAttribute('aria-invalid', 'true');
        control.title = error.message;
      }
    }
    return {
      filters: active, filterMode: filterMode.value,
      sorts: Array.from(list(sorts).children, row => {
        const fieldId = selectedField(row).value;
        const direction = row.querySelector('[data-record-link-list-direction]').value;
        return { fieldId, direction, ...(optionOrder(byId.get(fieldId)) ? { optionOrder: true } : {}) };
      }),
    };
  }

  function sync() {
    const state = read();
    const signature = JSON.stringify(state);
    toggle(filters).classList.toggle('has-rules', !!state.filters.length);
    toggle(sorts).classList.toggle('has-rules', !!state.sorts.length);
    if (signature === lastState) return;
    lastState = signature;
    changed(state);
  }

  function populateFilter(row, field, operator) {
    const method = row.querySelector('[data-record-link-list-operator]');
    const methods = smartConditionOperators(field);
    const active = methods.includes(operator) ? operator : methods[0];
    if (row.dataset.filterField !== field.id) {
      method.innerHTML = methods.map(id => option(token(id, smartConditionOperatorLabel(field, id)), active)).join('');
      row.dataset.filterField = field.id;
    }
    row.dataset.filterOperator = active;
    row.querySelector('[data-record-link-list-operand]').innerHTML = smartConditionValueMarkup(field, active, { getRecords, attr: 'data-record-link-list-value' });
  }

  function usedSortFields() {
    return new Set(Array.from(list(sorts).children, row => selectedField(row).value));
  }

  function syncSortFields() {
    const controls = Array.from(list(sorts).children, selectedField);
    const used = new Set(controls.map(control => control.value));
    for (const control of controls) control.innerHTML = itemOptions(fields.filter(field => field.id === control.value || !used.has(field.id)), control.value);
    addControl(sorts).disabled = used.size >= fields.length;
  }

  function addRule(kind) {
    const filter = kind === filters;
    const rules = list(kind);
    if (filter && rules.children.length >= SMART_DOCUMENT_LIMITS.conditions) return;
    const used = filter ? undefined : usedSortFields();
    const field = filter ? fields[0] : fields.find(item => !used.has(item.id));
    if (!field) return;
    rules.insertAdjacentHTML('beforeend', `<div class="sd-record-link-list-rule" data-record-link-list-${filter ? 'filter' : 'sort'}>
      <select data-record-link-list-field aria-label="字段">${itemOptions(fields, field.id)}</select>
      ${filter ? '<select data-record-link-list-operator aria-label="筛选条件"></select><div data-record-link-list-operand></div>'
        : `<select data-record-link-list-direction aria-label="排序方向">${directionOptions(field, 'asc')}</select>`}
      <button type="button" data-record-link-list-remove aria-label="移除${filter ? '筛选条件' : '排序规则'}">⊖</button>
    </div>`);
    const row = rules.lastElementChild;
    if (filter) {
      populateFilter(row, field);
      addControl(filters).disabled = rules.children.length >= SMART_DOCUMENT_LIMITS.conditions;
    } else syncSortFields();
    return row;
  }

  function setPanel(kind, open) {
    for (const item of [filters, sorts]) {
      const shown = item === kind && open;
      if (!shown) for (const details of panel(item).querySelectorAll('details[open]')) details.open = false;
      panel(item).hidden = !shown;
      toggle(item).setAttribute('aria-expanded', String(shown));
    }
  }

  function update(event) {
    event.stopPropagation();
    const control = event.target;
    const row = control.closest('[data-record-link-list-filter], [data-record-link-list-sort]');
    if (row && control === selectedField(row)) {
      const field = byId.get(control.value);
      if (row.hasAttribute('data-record-link-list-filter')) {
        if (row.dataset.filterField !== field.id) populateFilter(row, field);
      } else {
        const direction = row.querySelector('[data-record-link-list-direction]');
        direction.innerHTML = directionOptions(field, direction.value);
        syncSortFields();
      }
    } else if (row && control.matches('[data-record-link-list-operator]') && row.dataset.filterOperator !== control.value) {
      populateFilter(row, byId.get(selectedField(row).value), control.value);
    }
    sync();
  }

  bindSmartConditionChoices(root, details => byId.get(selectedField(details.closest('[data-record-link-list-filter]')).value), getRecords);
  for (const kind of [filters, sorts]) toggle(kind).addEventListener('click', () => setPanel(kind, panel(kind).hidden));
  root.addEventListener('input', update);
  root.addEventListener('change', update);
  root.addEventListener('click', event => {
    const add = event.target.closest('[data-record-link-list-add]');
    if (add && !add.disabled) { addRule(add.dataset.recordLinkListAdd)?.querySelector('select')?.focus(); sync(); return; }
    const remove = event.target.closest('[data-record-link-list-remove]');
    if (remove && !remove.disabled) {
      const kind = remove.closest('[data-record-link-list-rules]').dataset.recordLinkListRules;
      remove.parentElement.remove();
      if (kind === sorts) syncSortFields();
      else addControl(filters).disabled = false;
      addControl(kind).focus();
      sync();
      return;
    }
  });
  root.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Enter' && event.target.matches('input:not([type=checkbox])')) event.preventDefault();
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    const details = event.target.closest('details[open]');
    if (details) {
      details.open = false;
      details.querySelector('summary').focus();
    } else {
      const kind = event.target.closest('[data-record-link-list-panel]').dataset.recordLinkListPanel;
      setPanel(kind, false);
      toggle(kind).focus();
    }
  });
  sync();
  return {
    read,
    updateFields(next) {
      const previous = new Map(byId);
      fields = next;
      byId.clear();
      for (const field of fields) byId.set(field.id, field);
      for (const row of [...list(filters).children]) {
        const control = selectedField(row);
        const field = byId.get(control.value);
        if (!field || field.type !== previous.get(field.id)?.type
            || !smartConditionOperators(field).includes(row.dataset.filterOperator)) {
          row.remove();
          continue;
        }
        control.innerHTML = itemOptions(fields, control.value);
      }
      for (const row of [...list(sorts).children]) {
        const field = byId.get(selectedField(row).value);
        if (!field || field.type !== previous.get(field.id)?.type) row.remove();
      }
      addControl(filters).disabled = list(filters).children.length >= SMART_DOCUMENT_LIMITS.conditions;
      syncSortFields();
      sync();
    },
  };
}
