import { SMART_DATE_VALUE_PREFIX_LENGTHS, smartDateParts, smartDateValueMinute } from './core/smart-document-temporal.js';
import { esc } from './smart-document-render.js';

const controlSelector = '[data-date-values-filter]';
const all = 'all', blank = 'blank';

function dateName(key) {
  if (key === all) return '全选';
  if (key === blank) return '空白';
  const [date, time] = key.split('T');
  const [year, month, day] = date.split('-');
  const [hour, minute] = time?.split(':') ?? [];
  return year + '年' + (month ? Number(month) + '月' : '') + (day ? Number(day) + '日' : '')
    + (hour ? Number(hour) + '时' : '') + (minute ? Number(minute) + '分' : '');
}

function rowName(key) {
  const suffix = { 7: '月', 10: '日', 13: '时', 16: '分' }[key.length];
  return suffix ? Number(key.slice(-2)) + suffix : dateName(key);
}

function summary(value) {
  if (!value) return '选择日期值';
  if (value.all) return dateName(all);
  const keys = value.includeEmpty ? [...value.dates, blank] : value.dates;
  if (!keys.length) return '未选择';
  if (keys.length <= 2) return keys.map(dateName).join('、');
  return `已选择 ${keys.length} 项`;
}

export function smartDateValueFilterMarkup(field, value) {
  return `<div class="sd-date-values" data-date-values-filter="${esc(field.id)}">
    <button type="button" data-date-values-open aria-haspopup="dialog" title="${esc(summary(value))}">${esc(summary(value))}</button>
    <input type="hidden" data-date-values-value value="${esc(value ? JSON.stringify(value) : '')}">
  </div>`;
}

export function readSmartDateValueFilter(control) {
  const value = control?.querySelector('[data-date-values-value]').value;
  return value ? JSON.parse(value) : undefined;
}

function createDateTree(records, field, selected) {
  const root = { key: all, children: new Map(), count: 0 };
  function add(parent, key) {
    if (!parent.children.has(key)) parent.children.set(key, { key, parent, children: new Map(), count: 0 });
    return parent.children.get(key);
  }
  const empty = add(root, blank);
  function path(key) {
    if (key === blank) return [root, empty];
    if (key === all) return [root];
    const nodes = [root];
    for (const length of SMART_DATE_VALUE_PREFIX_LENGTHS) {
      if (length > key.length) break;
      nodes.push(add(nodes.at(-1), key.slice(0, length)));
    }
    return nodes;
  }
  const savedTimeDays = new Set([...selected].filter(key => key.length > 10).map(key => key.slice(0, 10)));
  for (const record of records) {
    const parts = smartDateParts(record.values[field.id]);
    const showTime = parts && (field.dateFormat?.showTime || savedTimeDays.has(parts.day));
    const key = showTime ? smartDateValueMinute(parts) : parts?.day ?? blank;
    for (const node of path(key)) node.count++;
  }
  for (const key of selected) path(key);
  return root;
}

function covers(ancestor, key) {
  return ancestor === all || key.startsWith(ancestor);
}

function selectedOrCovered(node, selected) {
  for (let item = node; item; item = item.parent) {
    if (selected.has(item.key)) return true;
  }
  return false;
}

function orderedChildren(node) {
  const keys = [...node.children.keys()].sort();
  if (node.key === all) keys.reverse();
  return keys.map(key => node.children.get(key));
}

function checkState(node, selected) {
  if (selectedOrCovered(node, selected)) return 'checked';
  if (!node.children.size) return '';
  const states = [...node.children.values()].map(child => checkState(child, selected));
  return states.every(state => state === 'checked') ? 'checked' : states.some(Boolean) ? 'mixed' : '';
}

function setChecked(node, checked, selected) {
  for (const key of selected) if (covers(node.key, key)) selected.delete(key);
  if (checked) { selected.add(node.key); return; }
  for (let child = node; child.parent; child = child.parent) {
    const parent = child.parent;
    if (!selectedOrCovered(parent, selected)) continue;
    selected.delete(parent.key);
    for (const sibling of parent.children.values()) if (sibling !== child) selected.add(sibling.key);
  }
}

function openDateValues(control, records, field) {
  const input = control.querySelector('[data-date-values-value]'), toggle = control.querySelector('[data-date-values-open]');
  if (control.querySelector('dialog[open]')) return;
  const saved = readSmartDateValueFilter(control);
  let selected = new Set(saved?.all ? [all] : [...(saved?.dates ?? []), ...(saved?.includeEmpty ? [blank] : [])]);
  const tree = createDateTree(records, field, selected);
  const expanded = new Set();
  const owner = control.ownerDocument;
  const dialog = owner.createElement('dialog');
  dialog.className = 'sd-date-values-dialog';
  dialog.dataset.dateValuesDialog = '';
  dialog.setAttribute('aria-label', '指定日期值');
  dialog.innerHTML = `<input type="search" data-date-values-search aria-label="搜索日期" placeholder="搜索日期" autocomplete="off" maxlength="32">
    <div class="sd-date-values-list" data-date-values-list></div>
    <footer><button type="button" data-date-values-cancel>取消</button><button type="button" class="sd-primary" data-date-values-confirm>确定</button></footer>`;
  control.append(dialog);
  const list = dialog.querySelector('[data-date-values-list]');
  const search = dialog.querySelector('[data-date-values-search]');
  const confirm = dialog.querySelector('[data-date-values-confirm]');
  const activeNodes = new Map();

  function render() {
    const entered = search.value.trim();
    const query = entered.replace(/[年月/]/g, '-').replace(/日\s*(?=\d)/g, 'T').replace(/日$/, '').replace(/\s+(?=\d{1,2}:)/g, 'T');
    const matched = key => !query || key.includes(query) || dateName(key).includes(entered)
      || key.replace(/-0/g, '-').includes(query);
    activeNodes.clear();
    function row(node, depth = 0) {
      const { key } = node;
      const children = key === all || query || expanded.has(key)
        ? orderedChildren(node).map(child => row(child, depth + 1)).join('') : '';
      if (key !== all && !matched(key) && !children) return '';
      activeNodes.set(key, node);
      const group = key !== all && node.children.size;
      const open = Boolean(query || expanded.has(key));
      const label = rowName(key);
      const state = checkState(node, selected);
      return `<div class="sd-date-values-row" data-date-values-row style="--sd-date-values-depth:${Math.max(0, depth - 1)}">
        ${group ? `<button type="button" data-date-values-expand="${key}" aria-expanded="${open}" aria-label="${open ? '折叠' : '展开'}${dateName(key)}">${open ? '▾' : '▸'}</button>` : '<span aria-hidden="true"></span>'}
        <label><input type="checkbox" data-date-values-check="${key}" value="${key}"${state === 'checked' ? ' checked' : ''}${state === 'mixed' ? ' data-mixed' : ''}>${label}</label>
        <span data-date-values-count>${node.count}</span>
        ${key === all ? '' : `<button type="button" data-date-values-only="${key}" aria-label="仅筛选此项：${dateName(key)}">仅筛选此项</button>`}
      </div>${children}`;
    }
    const focus = owner.activeElement;
    const action = ['dateValuesExpand', 'dateValuesCheck', 'dateValuesOnly'].find(key => focus?.dataset[key] !== undefined);
    const previous = action && focus.dataset[action];
    const scrollTop = list.scrollTop;
    list.innerHTML = row(tree);
    for (const checkbox of list.querySelectorAll('[data-mixed]')) checkbox.indeterminate = true;
    confirm.disabled = selected.size === 0;
    list.scrollTop = scrollTop;
    if (previous) {
      const attr = { dateValuesExpand: 'expand', dateValuesCheck: 'check', dateValuesOnly: 'only' }[action];
      list.querySelector(`[data-date-values-${attr}="${previous}"]`)?.focus({ preventScroll: true });
    }
  }

  dialog.addEventListener('input', event => {
    event.stopPropagation();
    if (event.target === search) render();
    else if (event.target.matches('[data-date-values-check]')) {
      setChecked(activeNodes.get(event.target.value), event.target.checked, selected);
      render();
    }
  });
  dialog.addEventListener('keydown', event => {
    event.stopPropagation();
    if (event.key === 'Enter' && event.target === search) event.preventDefault();
  });
  dialog.addEventListener('click', event => {
    const { dateValuesExpand: expand, dateValuesOnly: only } = event.target.dataset;
    if (expand) {
      if (expanded.has(expand)) expanded.delete(expand);
      else expanded.add(expand);
      render();
    } else if (only) {
      selected = new Set([only]);
      render();
    } else if (event.target.matches('[data-date-values-cancel]')) dialog.close();
    else if (event.target === confirm && selected.size) {
      const value = selected.has(all) ? { all: true } : {
        dates: [...selected].filter(key => key !== blank).sort(),
        includeEmpty: selected.has(blank),
      };
      input.value = JSON.stringify(value);
      toggle.textContent = summary(value);
      toggle.title = summary(value);
      input.dispatchEvent(new owner.defaultView.Event('input', { bubbles: true }));
      dialog.close();
    }
  });
  dialog.addEventListener('close', () => {
    if (dialog.isConnected) { dialog.remove(); toggle.focus({ preventScroll: true }); }
  }, { once: true });
  render();
  dialog.showModal();
  search.focus();
  return dialog;
}

export function bindSmartDateValueFilters(root, getTable) {
  const lifetime = new root.ownerDocument.defaultView.AbortController();
  let dialog;
  function dismiss() {
    if (dialog?.open) dialog.close();
    dialog?.remove();
    dialog = undefined;
  }
  root.addEventListener('click', event => {
    const toggle = event.target.closest('[data-date-values-open]');
    if (!toggle) return;
    const control = toggle.closest(controlSelector);
    const table = getTable();
    const field = table?.fields.find(item => item.id === control.dataset.dateValuesFilter && item.type === 'date');
    if (field) {
      dismiss();
      dialog = openDateValues(control, table.records, field);
    }
  }, { signal: lifetime.signal });
  return { dismiss, destroy() { dismiss(); lifetime.abort(); } };
}
