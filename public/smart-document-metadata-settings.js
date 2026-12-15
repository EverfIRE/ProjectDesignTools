import { isTrackableSmartField } from './core/smart-document.js';
import { esc, fieldIcons } from './smart-document-render.js';

const scoped = new Set(['updatedAt', 'updatedBy']);
const descriptions = {
  createdAt: '显示记录的创建时间',
  createdBy: '显示创建记录的人',
  updatedAt: '显示记录在所选范围内的最后修改时间',
  updatedBy: '显示记录在所选范围内的最后修改人',
};

export function metadataSettingsMarkup(field, table) {
  const candidates = table?.fields.filter(item => item.id !== field?.id && isTrackableSmartField(item)) ?? [];
  return `<div data-metadata-settings hidden>
    <p class="sd-metadata-description" data-metadata-description></p>
    <div class="sd-metadata-scope" data-metadata-scope hidden>
      <label class="sd-setting-label">范围<select name="metadataScope"><option value="all">所有字段</option><option value="specified"${field?.trackedFieldIds ? ' selected' : ''}>指定字段</option></select></label>
      <div data-metadata-select hidden>
        <input type="hidden" name="trackedFieldIds" value="${esc(JSON.stringify(field?.trackedFieldIds ?? []))}">
        <div class="sd-metadata-picker">
          <div class="sd-metadata-chips" data-metadata-chips></div>
          <button type="button" data-metadata-picker aria-label="选择字段" aria-expanded="false"><span>选择字段</span><span aria-hidden="true">⌄</span></button>
        </div>
        <div class="sd-metadata-options" data-metadata-options hidden>
          ${candidates.map(item => `<button type="button" data-metadata-option="${esc(item.id)}" aria-pressed="false"><span class="sd-type-icon" aria-hidden="true">${esc(fieldIcons[item.type])}</span><span data-metadata-title>${esc(item.title)}</span></button>`).join('') || '<p>没有可选择的字段</p>'}
        </div>
      </div>
    </div>
  </div>`;
}

export function readMetadataSettings(form, type) {
  if (!scoped.has(type)) return {};
  const controls = form.elements;
  return { trackedFieldIds: controls.metadataScope.value === 'specified' ? JSON.parse(controls.trackedFieldIds.value) : null };
}

export function bindMetadataSettings(form) {
  const settings = form.querySelector('[data-metadata-settings]'), controls = form.elements;
  const scope = settings.querySelector('[data-metadata-scope]'), description = settings.querySelector('[data-metadata-description]');
  const selector = settings.querySelector('[data-metadata-select]'), toggle = settings.querySelector('[data-metadata-picker]');
  const chips = settings.querySelector('[data-metadata-chips]'), options = settings.querySelector('[data-metadata-options]');
  const entries = new Map([...options.querySelectorAll('[data-metadata-option]')].map(button => [button.dataset.metadataOption, button]));
  const { trackedFieldIds } = controls;
  const selected = new Set(JSON.parse(trackedFieldIds.value));
  function showOptions(open) {
    options.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
  }
  function showScope() {
    const type = controls.type.value, text = descriptions[type];
    settings.hidden = !text;
    description.textContent = text ?? '';
    scope.hidden = !scoped.has(type);
    selector.hidden = scope.hidden || controls.metadataScope.value !== 'specified';
    if (selector.hidden) showOptions(false);
  }
  function showSelection() {
    for (const [id, entry] of entries) entry.setAttribute('aria-pressed', String(selected.has(id)));
    chips.innerHTML = [...selected].map(id => {
      const entry = entries.get(id), title = entry.querySelector('[data-metadata-title]').textContent;
      return `<button type="button" data-metadata-remove="${esc(id)}" aria-label="移除${esc(title)}"><span>${esc(title)}</span><span aria-hidden="true">×</span></button>`;
    }).join('');
    toggle.firstElementChild.hidden = Boolean(selected.size);
  }
  for (const id of selected) if (!entries.has(id)) selected.delete(id);
  trackedFieldIds.value = JSON.stringify([...selected]);
  showSelection();
  showScope();
  controls.type.addEventListener('input', showScope);
  controls.type.addEventListener('change', showScope);
  controls.metadataScope.addEventListener('input', showScope);
  controls.metadataScope.addEventListener('change', showScope);
  toggle.addEventListener('click', () => showOptions(options.hidden));
  form.addEventListener('click', event => {
    if (!selector.contains(event.target)) showOptions(false);
  });
  selector.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || options.hidden) return;
    event.preventDefault();
    event.stopPropagation();
    showOptions(false);
    toggle.focus();
  });
  selector.addEventListener('click', event => {
    const pick = event.target.closest('[data-metadata-option]'), remove = event.target.closest('[data-metadata-remove]');
    if (!pick && !remove) return;
    const id = pick?.dataset.metadataOption ?? remove.dataset.metadataRemove;
    if (selected.has(id)) selected.delete(id);
    else selected.add(id);
    trackedFieldIds.value = JSON.stringify([...selected]);
    showSelection();
    if (remove) toggle.focus();
    trackedFieldIds.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
