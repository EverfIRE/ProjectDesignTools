import { SMART_DOCUMENT_LIMITS } from './core/smart-document.js';
import { esc } from './smart-document-render.js';

const batchSize = 200;
const summary = count => count ? `已选择 ${count} 项` : '选择值';

function specifiedValue(field, value) {
  if (value === null) return '';
  if (field.type === 'number') {
    if (typeof value === 'number') return Number.isFinite(value) ? String(value) : undefined;
    if (typeof value === 'string' && value.trim()) {
      const number = Number(value);
      if (Number.isFinite(number)) return String(number);
    }
  }
  return typeof value === 'string' ? value : undefined;
}

export function smartButtonSpecifiedValuesMarkup(field, value) {
  const saved = Array.isArray(value) ? value : [value];
  const selected = [...new Set(saved.map(item => specifiedValue(field, item)).filter(item => item !== undefined))];
  return `<button type="button" data-button-text-values-open aria-haspopup="dialog">${summary(selected.length)}</button>
    <input type="hidden" data-automation-condition-value data-smart-condition-value data-button-specified-values value="${esc(JSON.stringify(selected))}">`;
}

export function readSmartButtonSpecifiedValues(input) {
  const values = JSON.parse(input.value);
  return values.length ? values : undefined;
}

export function openSmartButtonSpecifiedValues(toggle, field, records, canEdit, { includeBlank = false } = {}) {
  const host = toggle.parentElement;
  if (!canEdit() || host.querySelector('[data-button-text-values-dialog]')) return;
  const input = host.querySelector('[data-automation-condition-value]');
  const selected = new Set(JSON.parse(input.value));
  const distinct = new Set(records.map(record => specifiedValue(field, record.values[field.id] ?? null)).filter(value => value !== undefined));
  if (includeBlank) distinct.add('');
  for (const value of selected) distinct.add(value);
  const values = [...distinct];
  if (distinct.has('')) { values.splice(values.indexOf(''), 1); values.unshift(''); }
  const candidates = values.map((value, index) => {
    const label = value === '' ? '空白（空单元格）' : value.trim() === '' ? `“${value}”` : value;
    const snippet = label.split('\n', 4).slice(0, 3).join('\n').slice(0, 120);
    const preview = snippet === label ? label : `${snippet}…`;
    return { index, label, preview, search: label.toLowerCase(), value };
  });
  const dialog = host.ownerDocument.createElement('dialog');
  dialog.className = 'sd-button-text-values-dialog';
  dialog.dataset.buttonTextValuesDialog = '';
  dialog.setAttribute('aria-label', field.type === 'number' ? '指定数字值' : '指定文本值');
  dialog.innerHTML = `<input type="search" data-button-text-values-search aria-label="搜索值" placeholder="搜索值" autocomplete="off">
    <label class="sd-button-text-values-all"><input type="checkbox" data-button-text-values-all>全选</label>
    <label class="sd-button-text-values-append" hidden><input type="checkbox" data-button-text-values-append>将当前所选内容添加到筛选器</label>
    <div class="sd-button-text-values-list" data-button-text-values-list></div>
    <p class="sd-error" data-button-text-values-limit role="status" hidden>最多选择 ${SMART_DOCUMENT_LIMITS.records} 项</p>
    <footer><button type="button" data-button-text-values-cancel>取消</button><button type="button" class="sd-primary" data-button-text-values-confirm>确定</button></footer>`;
  host.append(dialog);
  const search = dialog.querySelector('[data-button-text-values-search]');
  const selectAll = dialog.querySelector('[data-button-text-values-all]');
  const append = dialog.querySelector('[data-button-text-values-append]');
  const list = dialog.querySelector('[data-button-text-values-list]');
  const warning = dialog.querySelector('[data-button-text-values-limit]');
  const confirm = dialog.querySelector('[data-button-text-values-confirm]');
  let matches, matchedValues, checked, shown;
  let searching = false;

  function confirmedValues() {
    if (!searching || !append.checked) return checked;
    const retained = [...selected].filter(value => !matchedValues.has(value));
    return new Set([...retained, ...checked]);
  }

  function updateSelection() {
    const count = matches.reduce((total, item) => total + Number(checked.has(item.value)), 0);
    selectAll.checked = count > 0 && count === matches.length;
    selectAll.indeterminate = count > 0 && count < matches.length;
    selectAll.parentElement.hidden = matches.length === 0;
    append.parentElement.hidden = !searching || matches.length === 0;
    const total = confirmedValues().size;
    warning.hidden = total <= SMART_DOCUMENT_LIMITS.records;
    confirm.disabled = matches.length === 0 || total === 0 || !warning.hidden;
  }

  function appendValues() {
    list.querySelector('[data-button-text-values-more]')?.remove();
    list.insertAdjacentHTML('beforeend', matches.slice(shown, shown + batchSize).map(({ index, label, preview, value }) =>
      `<div class="sd-button-text-value"><label><input type="checkbox" data-button-text-value="${index}"${checked.has(value) ? ' checked' : ''}${value === '' ? ' data-button-text-blank' : ''}>
      <span>${esc(preview)}</span></label>${label !== preview ? `<button type="button" data-button-text-values-expand="${index}" aria-expanded="false">展开</button>` : ''}
      <button type="button" data-button-text-values-only="${index}" aria-label="仅筛选此项：${esc(preview)}">仅筛选此项</button></div>`).join(''));
    shown += batchSize;
    if (shown < matches.length) list.insertAdjacentHTML('beforeend', '<button type="button" data-button-text-values-more>显示更多</button>');
  }

  function render() {
    const query = search.value.toLowerCase();
    searching = query !== '';
    matches = candidates.filter(item => item.search.includes(query));
    matchedValues = new Set(matches.map(item => item.value));
    checked = searching ? new Set([...selected].filter(value => matchedValues.has(value))) : selected;
    shown = 0;
    list.replaceChildren();
    if (matches.length) appendValues();
    else list.innerHTML = '<span class="sd-note">没有匹配的数据</span>';
    list.scrollTop = 0;
    updateSelection();
  }

  function setChecked(value, active) {
    if (active) checked.add(value);
    else checked.delete(value);
  }

  function apply(values) {
    if (toggle.isConnected && canEdit()) {
      input.value = JSON.stringify(values);
      toggle.textContent = summary(values.length);
      input.dispatchEvent(new host.ownerDocument.defaultView.Event('input', { bubbles: true }));
    }
    dialog.close();
  }

  dialog.addEventListener('input', event => {
    event.stopPropagation();
    const target = event.target;
    if (target === search) { render(); return; }
    if (target === selectAll) {
      for (const { value } of matches) setChecked(value, target.checked);
      for (const item of list.querySelectorAll('[data-button-text-value]')) item.checked = target.checked;
    } else if (target.hasAttribute('data-button-text-value')) {
      setChecked(candidates[Number(target.dataset.buttonTextValue)].value, target.checked);
    }
    updateSelection();
  });
  dialog.addEventListener('click', event => {
    event.stopPropagation();
    const target = event.target;
    if (target.hasAttribute('data-button-text-values-more')) {
      const firstNew = matches[shown].index;
      appendValues();
      list.querySelector(`[data-button-text-value="${firstNew}"]`)?.focus();
    } else if (target.hasAttribute('data-button-text-values-expand')) {
      const { label, preview } = candidates[Number(target.dataset.buttonTextValuesExpand)];
      const opening = target.getAttribute('aria-expanded') === 'false';
      target.previousElementSibling.querySelector('span').textContent = opening ? label : preview;
      target.setAttribute('aria-expanded', String(opening));
      target.textContent = opening ? '收起' : '展开';
    } else if (target.hasAttribute('data-button-text-values-only')) {
      apply([candidates[Number(target.dataset.buttonTextValuesOnly)].value]);
    } else if (target.hasAttribute('data-button-text-values-cancel')) dialog.close();
    else if (target === confirm && !confirm.disabled) apply([...confirmedValues()]);
  });
  dialog.addEventListener('keydown', event => {
    event.stopPropagation();
    if (event.isComposing) return;
    if (event.key === 'Escape') { event.preventDefault(); dialog.close(); }
    else if (event.key === 'Enter' && event.target.matches('input')) event.preventDefault();
  });
  dialog.addEventListener('close', () => {
    dialog.remove();
    if (toggle.isConnected) toggle.focus({ preventScroll: true });
  }, { once:true });
  render();
  dialog.showModal();
  search.focus();
}
