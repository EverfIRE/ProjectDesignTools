import { esc, smartFieldIcon } from './smart-document-render.js';

export function reminderFieldPickerMarkup(kind, label) {
  return `<div class="sd-reminder-fields" data-automation-fields="${kind}">
    <details><summary>${esc(label)}</summary>
      <div class="sd-reminder-field-options">
        <input type="search" data-reminder-search placeholder="搜索字段" aria-label="搜索${esc(label)}">
        <div data-reminder-options></div>
        <p class="sd-note" data-reminder-no-results hidden>没有匹配的字段</p>
      </div>
    </details>
    <div class="sd-reminder-field-tags" data-reminder-tags></div>
  </div>`;
}

export function bindReminderFieldPicker(root, initialIds = []) {
  const search = root.querySelector('[data-reminder-search]');
  const options = root.querySelector('[data-reminder-options]');
  const noResults = root.querySelector('[data-reminder-no-results]');
  const tags = root.querySelector('[data-reminder-tags]');
  const details = root.querySelector('details');
  let fields = [], ids = [...initialIds];

  function filter() {
    const query = search.value.trim().toLocaleLowerCase();
    for (const row of options.children) row.hidden = !row.dataset.title.toLocaleLowerCase().includes(query);
    noResults.hidden = Array.from(options.children).some(row => !row.hidden);
  }

  function updateTags() {
    const byId = new Map(fields.map(field => [field.id, field]));
    tags.innerHTML = ids.map(id => {
      const title = byId.get(id).title;
      return `<button type="button" data-reminder-remove="${esc(id)}" aria-label="移除${esc(title)}" title="${esc(title)}">${esc(title)} <span aria-hidden="true">×</span></button>`;
    }).join('');
  }

  search.addEventListener('input', filter);
  search.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing) event.preventDefault();
  });
  details.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !details.open) return;
    event.stopPropagation();
    details.open = false;
    details.querySelector('summary').focus();
  });
  options.addEventListener('change', event => {
    const { value, checked } = event.target;
    ids = checked ? [...ids, value] : ids.filter(id => id !== value);
    updateTags();
  });
  tags.addEventListener('click', event => {
    const button = event.target.closest('[data-reminder-remove]');
    if (!button || button.disabled) return;
    const input = Array.from(options.querySelectorAll('input')).find(input => input.value === button.dataset.reminderRemove);
    if (!input || input.disabled) return;
    input.click();
    details.querySelector('summary').focus();
  });

  return {
    read: () => [...ids],
    update(candidates, selected = ids) {
      fields = candidates;
      const available = new Set(fields.map(field => field.id));
      ids = selected.filter(id => available.has(id));
      options.innerHTML = fields.map(field => `<label data-title="${esc(field.title)}">
        <input type="checkbox" value="${esc(field.id)}"${ids.includes(field.id) ? ' checked' : ''}>
        <span aria-hidden="true">${smartFieldIcon(field)}</span><span>${esc(field.title)}</span>
      </label>`).join('');
      filter();
      updateTags();
    },
  };
}
