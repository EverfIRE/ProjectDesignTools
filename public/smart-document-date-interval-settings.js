import { makeId } from './core/graph.js';
import { SMART_DOCUMENT_LIMITS } from './core/smart-document.js';
import { esc, fieldOption } from './smart-document-render.js';

const sources = [
  { key: 'startFieldId', name: 'dateIntervalStartFieldId', label: '选择起始日期', title: '起始日期' },
  { key: 'endFieldId', name: 'dateIntervalEndFieldId', label: '选择结束日期', title: '结束日期' },
];
const createOption = ':create';
const draftFields = new WeakMap();
const datesIn = (table, ownFieldId) => (table?.fields ?? []).filter(field => field.type === 'date' && field.id !== ownFieldId);

export function dateIntervalSettingsMarkup(field, table) {
  const dates = datesIn(table, field?.id);
  const labels = sources.map(({ key, name, label }) => `<label class="sd-setting-label">
    <span>${label}</span><select name="${name}" required>
      <option value="">请选择</option>
      ${dates.map(date => fieldOption(date, field?.dateIntervalSettings?.[key])).join('')}
    </select></label>`).join('');
  return `<fieldset class="sd-date-interval-settings" data-date-interval-settings data-field-id="${esc(field?.id ?? '')}" hidden disabled>${labels}</fieldset>`;
}

export function bindDateIntervalSettings(form, getTable) {
  const root = form.querySelector('[data-date-interval-settings]');
  const ownFieldId = root.dataset.fieldId;
  const drafts = new Map();
  draftFields.set(form, drafts);
  const pickers = sources.map(source => ({ ...source, control: form.elements[source.name] }));
  const readDraftId = id => [...drafts.values()].find(field => field.id === id);

  function canCreate(picker, table, valueOf) {
    if (!table) return false;
    const selectedDrafts = new Set(pickers.filter(other => other !== picker)
      .map(other => valueOf(other)).filter(readDraftId));
    return table.fields.length + Number(!ownFieldId) + selectedDrafts.size < SMART_DOCUMENT_LIMITS.fields;
  }

  function refresh(changed, selection) {
    const table = getTable();
    const dates = [...datesIn(table, ownFieldId), ...drafts.values()];
    const values = new Map(pickers.map(picker => [picker, picker === changed ? selection : picker.control.value]));
    for (const picker of pickers) {
      const id = values.get(picker);
      const create = !drafts.has(picker.key) && canCreate(picker, table, other => values.get(other));
      picker.control.innerHTML = `<option value="">请选择</option>${dates.map(date => fieldOption(date, id)).join('')}
        ${drafts.has(picker.key) ? '' : `<option value="${createOption}"${create ? '' : ' disabled'}>${create ? '快速创建空白字段' : '已达字段数量上限'}</option>`}`;
    }
  }

  for (const picker of pickers) {
    picker.control.addEventListener('focus', () => refresh());
    picker.control.addEventListener('change', () => {
      if (picker.control.value !== createOption) return;
      const table = getTable();
      if (drafts.has(picker.key) || !canCreate(picker, table, other => other.control.value)) {
        refresh(picker, '');
        return;
      }
      const field = { id: makeId('field'), type: 'date', title: picker.title };
      drafts.set(picker.key, field);
      refresh(picker, field.id);
      picker.control.dispatchEvent(new form.ownerDocument.defaultView.Event('input', { bubbles: true }));
    });
  }
  return type => {
    root.hidden = root.disabled = type !== 'dateInterval';
    if (!root.hidden) refresh();
  };
}

export function readDateIntervalSettings(form, table) {
  const root = form.querySelector('[data-date-interval-settings]');
  const settings = Object.fromEntries(sources.map(({ key, name }) => [key, form.elements[name].value]));
  const dates = new Set([...datesIn(table, root.dataset.fieldId), ...readDateIntervalDraftFields(form, settings)].map(field => field.id));
  for (const { key, name, label } of sources) {
    if (dates.has(settings[key])) continue;
    form.elements[name].focus();
    throw Error(`请${label}`);
  }
  return settings;
}

export function readDateIntervalDraftFields(form, settings) {
  if (!settings) return [];
  const drafts = draftFields.get(form);
  return drafts ? [...drafts.values()].filter(field => [settings.startFieldId, settings.endFieldId].includes(field.id)) : [];
}
