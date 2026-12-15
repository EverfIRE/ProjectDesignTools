import { formatSmartPerson, isSmartPersonMetadataField, smartRecordMetadataValue } from './core/smart-document-query.js';
import { isSmartContactViewerOperand, supportsSmartContactViewerFilter } from './core/smart-document.js';
import { esc, contactNameHints, personDisplayLabel } from './smart-document-render.js';

const many = operator => operator === 'in' || operator === 'notIn';
const exact = operator => operator === 'eq' || operator === 'ne' || many(operator);
const lower = value => value.toLocaleLowerCase('zh-CN');
const selections = new WeakMap();
const personId = value => value?.personId;
const viewerLabel = '我（当前登录人）';
const shownValue = value => isSmartContactViewerOperand(value) ? viewerLabel
  : Array.isArray(value) ? value.map(item => personId(item) ?? item).join(', ') : personId(value) ?? value;

export function smartPersonFilterInputAttrs(table, fieldId, value) {
  return smartPersonFilterValueAttrs(table.fields.find(field => field.id === fieldId), value);
}

export function smartPersonFilterValueAttrs(field, value) {
  const preserve = field?.type === 'contact' && (isSmartContactViewerOperand(value) || Array.isArray(value))
    || (Array.isArray(value) || personId(value) || typeof value === 'string' && value) && isSmartPersonMetadataField(field);
  return preserve ? `value="${esc(shownValue(value))}" data-person-filter-value="${esc(JSON.stringify(value))}"` : `value="${esc(value)}"`;
}

export function readSmartFilterInput(input, operator) {
  const picked = selections.get(input);
  const stored = picked?.text === input.value ? picked.value
    : input.dataset.personFilterValue && input.defaultValue === input.value ? JSON.parse(input.dataset.personFilterValue) : undefined;
  if (exact(operator) && isSmartContactViewerOperand(stored)) return stored;
  if (many(operator)) {
    if (Array.isArray(stored)) return stored;
    if (personId(stored) || typeof stored === 'string') return [stored];
    return input.value.split(/[,，]/).map(item => item.trim()).filter(Boolean);
  }
  return exact(operator) && personId(stored) ? stored : input.value;
}

function peopleFor(table, field) {
  const people = new Map(), signatures = new Set(), scope = field.trackedFieldIds && new Set(field.trackedFieldIds);
  for (const record of table.records) {
    const contacts = field.type === 'contact' ? record.values[field.id] ?? [] : [smartRecordMetadataValue(record, field.type, scope)];
    for (const person of contacts) {
      if (typeof person === 'string' && person.trim()) signatures.add(person);
      if (person?.id && (!people.has(person.id) || !people.get(person.id).name && person.name)) people.set(person.id, person);
    }
  }
  const entries = [...people.values(), ...signatures];
  const hints = contactNameHints(entries);
  return entries.map(person => ({
    id: person.id ?? person, signature: typeof person === 'string',
    name: formatSmartPerson(person), label: personDisplayLabel(person, hints),
  })).sort((left, right) => left.name.localeCompare(right.name, 'zh-CN') || left.id.localeCompare(right.id));

}

export function bindSmartPersonFilters(root, getTable, { buttonCondition = false } = {}) {
  const owner = root.ownerDocument, win = owner.defaultView, lifetime = new win.AbortController();
  const { signal } = lifetime;
  const ruleSelector = buttonCondition ? '[data-automation-condition]' : '[data-rule], [data-reader-rule="filters"]';
  const fieldSelector = buttonCondition ? '[data-automation-condition-field]' : '[name="fieldId"], [data-reader-field]';
  const operatorSelector = buttonCondition ? '[data-automation-condition-operator]' : '[name="operator"], [data-reader-operator]';
  const inputSelector = buttonCondition ? '[data-automation-condition-value]' : '[name="value"], [data-reader-value]';
  let active;

  function details(row, table) {
    const fieldId = row.querySelector(fieldSelector)?.value, operator = row.querySelector(operatorSelector)?.value;
    const field = table?.fields.find(item => item.id === fieldId), input = row.querySelector(inputSelector);
    return input && exact(operator) && (!buttonCondition && isSmartPersonMetadataField(field) || supportsSmartContactViewerFilter(field, operator))
      ? { table, field, input, operator } : null;
  }

  function close(restoreFocus = false) {
    if (!active) return;
    const { control, toggle } = active;
    active = undefined;
    control.querySelector('[data-person-filter-menu]').hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
    if (restoreFocus && toggle.isConnected) toggle.focus();
  }

  function sync(row, table) {
    const control = row.querySelector('[data-person-filter]');
    const rule = details(row, table);
    if (!rule) { control?.remove(); return; }
    const host = buttonCondition ? rule.input : row;
    if (!control) host.insertAdjacentHTML(buttonCondition ? 'afterend' : 'beforeend', `<div class="sd-person-filter" data-person-filter>
      <button type="button" data-person-filter-open aria-expanded="false">选择人员</button>
      <div data-person-filter-menu hidden><input type="search" data-person-filter-search aria-label="搜索人员" placeholder="搜索姓名或 ID" autocomplete="off" maxlength="256"><div class="sd-contact-people" data-person-filter-results></div></div>
    </div>`);
  }

  function paint() {
    const { people, search, results, input, operator, field } = active;
    const query = lower(search.value.trim()), current = readSmartFilterInput(input, operator);
    const viewing = isSmartContactViewerOperand(current);
    const operands = Array.isArray(current) ? current : [current];
    const selected = new Set(operands.map(item => field.type === 'contact' ? item : personId(item)));
    const signatures = new Set(operands.filter(item => typeof item === 'string'));
    const matches = people.filter(person => lower(person.name).includes(query) || lower(person.id).includes(query));
    const options = matches.slice(0, 120).map(person => {
      const option = owner.createElement('button');
      option.type = 'button';
      if (person.signature) option.dataset.personFilterSignature = person.id;
      else option.dataset.personFilterChoice = person.id;
      option.textContent = person.label;
      option.setAttribute('aria-pressed', String((person.signature ? signatures : selected).has(person.id)));
      return option;
    });
    results.replaceChildren(...options);
    const showViewer = supportsSmartContactViewerFilter(field, operator) && viewerLabel.includes(query);
    if (showViewer) {
      const option = owner.createElement('button');
      option.type = 'button';
      option.dataset.personFilterViewer = '';
      option.textContent = viewerLabel;
      option.setAttribute('aria-pressed', String(viewing));
      results.prepend(option);
    }
    if (!matches.length && !showViewer) results.textContent = query ? '没有匹配的人员' : '此字段暂无人员记录';
    if (matches.length > options.length) {
      const note = owner.createElement('p');
      note.textContent = '请继续搜索以缩小范围';
      results.append(note);
    }
  }

  root.addEventListener('change', event => {
    if (!event.target.matches(`${fieldSelector}, ${operatorSelector}`)) return;
    const row = event.target.closest(ruleSelector);
    if (!row) return;
    const table = getTable();
    const field = table?.fields.find(item => item.id === row.querySelector(fieldSelector)?.value);
    const input = row.querySelector(inputSelector);
    const operator = row.querySelector(operatorSelector)?.value;
    const viewerSelected = input && isSmartContactViewerOperand(readSmartFilterInput(input, 'eq'));
    if (viewerSelected && !supportsSmartContactViewerFilter(field, operator)) input.value = '';
    if (event.target.matches(fieldSelector)) {
      if (input && !isSmartPersonMetadataField(field) && !(viewerSelected && field?.type === 'contact')) {
        selections.delete(input);
        delete input.dataset.personFilterValue;
      }
    }
    close();
    sync(row, table);
  }, { signal });
  root.addEventListener('input', event => {
    if (active?.search === event.target) paint();
    if (event.isTrusted && event.target.matches(inputSelector)) {
      selections.delete(event.target);
      delete event.target.dataset.personFilterValue;
      if (active?.input === event.target) paint();
    }
  }, { signal });
  root.addEventListener('click', event => {
    const toggle = event.target.closest('[data-person-filter-open]');
    if (toggle) {
      const row = toggle.closest(ruleSelector);
      if (!row || !root.contains(row)) return;
      if (active?.toggle === toggle) { close(true); return; }
      close();
      const rule = details(row, getTable());
      if (!rule) return;
      const control = toggle.closest('[data-person-filter]');
      const menu = control.querySelector('[data-person-filter-menu]');
      const search = menu.querySelector('[data-person-filter-search]');
      search.value = '';
      active = { input: rule.input, operator: rule.operator, field:rule.field, toggle, control, search,
        results: menu.querySelector('[data-person-filter-results]'), people: peopleFor(rule.table, rule.field) };
      menu.hidden = false;
      toggle.setAttribute('aria-expanded', 'true');
      paint();
      search.focus();
      return;
    }
    const choice = event.target.closest('[data-person-filter-choice], [data-person-filter-signature], [data-person-filter-viewer]');
    if (!active || !active.results.contains(choice)) return;
    const { input, operator, results, search, field } = active;
    const key = choice.hasAttribute('data-person-filter-signature') ? 'personFilterSignature' : 'personFilterChoice';
    const id = choice.dataset[key];
    const viewing = choice.hasAttribute('data-person-filter-viewer');
    const plain = field.type === 'contact' || key === 'personFilterSignature';
    const selected = viewing ? { currentViewer:true } : plain ? id : { personId:id };
    let value = selected;
    if (many(operator) && !viewing) {
      const previous = readSmartFilterInput(input, operator);
      value = Array.isArray(previous) ? [...previous] : [];
      const index = value.findIndex(item => plain ? item === id : personId(item) === id);
      if (index >= 0) value.splice(index, 1);
      else value.push(selected);
    }
    input.value = shownValue(value);
    selections.set(input, { text: input.value, value });
    if (many(operator) && !viewing) {
      paint();
      ([...results.children].find(option => option.dataset[key] === id) ?? search).focus();
    } else {
      close(true);
    }
    input.dispatchEvent(new win.Event('input', { bubbles: true }));
  }, { signal });
  root.addEventListener('keydown', event => {
    if (!active?.control.contains(event.target)) return;
    if (event.key === 'Escape' && !event.isComposing) {
      event.preventDefault();
      event.stopImmediatePropagation();
      close(true);
    }
    if (event.target === active?.search && event.key === 'Enter' && !event.isComposing) event.preventDefault();
  }, { signal });

  return { refresh(row) {
      close();
      const table = getTable();
      for (const item of row ? [row] : root.querySelectorAll(ruleSelector)) sync(item, table);
    },
    dismiss: close, destroy() { close(); lifetime.abort(); } };
}
