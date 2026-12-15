import { formatSmartNumbering, SMART_NUMBERING_DATE_PATTERNS, SMART_NUMBERING_MAX_DIGITS, SMART_NUMBERING_MAX_PARTS } from './core/smart-document.js';
import { esc } from './smart-document-render.js';

const partLabels = { text: '固定字符', createdDate: '创建日期', sequence: '自增数字' };

function ruleRow(part, stamp) {
  const label = partLabels[part.type];
  let input;
  if (part.type === 'text') {
    input = `<input data-numbering-value type="text" aria-label="${label}" value="${esc(part.value)}" maxlength="256">`;
  } else if (part.type === 'createdDate') {
    input = `<select data-numbering-value aria-label="${label}">${[...SMART_NUMBERING_DATE_PATTERNS].map(pattern => {
      const example = formatSmartNumbering({ mode: 'custom', parts: [{ type: 'createdDate', pattern }] }, 1, stamp);
      return `<option value="${pattern}"${pattern === part.pattern ? ' selected' : ''}>${esc(example)}</option>`;
    }).join('')}</select>`;
  } else {
    input = `<div class="sd-numbering-digits"><input data-numbering-value type="number" min="1" max="${SMART_NUMBERING_MAX_DIGITS}" step="1" value="${part.digits}" aria-label="自增数字位数"><span>位</span></div>`;
  }
  return `<div class="sd-numbering-row" data-numbering-part="${part.type}">
    <button type="button" draggable="true" data-numbering-move aria-label="移动${label}，使用上下方向键" title="拖动调整顺序">⠿</button>
    <span>${label}</span>${input}${part.type === 'sequence' ? '' : `<button type="button" data-numbering-remove aria-label="移除${label}">⊖</button>`}
  </div>`;
}

export function numberingSettingsMarkup(field) {
  const saved = field?.numberingFormat;
  const custom = saved?.mode === 'custom';
  const stamp = new Date().toISOString();
  return `<div data-numbering-settings data-numbering-date="${stamp}" hidden>
    <label class="sd-setting-label">编号类型<select name="numberingMode"><option value="simple">自增数字</option><option value="custom"${custom ? ' selected' : ''}>自定义拼接</option></select></label>
    <label class="sd-setting-label" data-numbering-simple${custom ? ' hidden' : ''}>编号格式<select name="numberingDigits">
      <option value="6">000001</option><option value="8"${saved?.digits === 8 ? ' selected' : ''}>00000001</option>
    </select></label>
    <section class="sd-setting-label" data-numbering-custom${custom ? '' : ' hidden'}><span>拼接规则</span>
      <div class="sd-numbering-rules">
        <div class="sd-numbering-preview"><span>编号预览</span><output data-numbering-preview aria-live="polite"></output></div>
        <div data-numbering-list>${(custom ? saved.parts : [{ type: 'sequence', digits: 3 }]).map(part => ruleRow(part, stamp)).join('')}</div>
        <select data-numbering-part-add aria-label="添加编号规则"><option value="">＋ 编号规则</option><option value="text">固定字符</option><option value="createdDate">创建日期</option></select>
      </div>
    </section>
  </div>`;
}

export function readNumberingFormat(form) {
  const digits = Number(form.elements.numberingDigits.value);
  if (form.elements.numberingMode.value === 'simple') return { mode: 'simple', digits };
  const parts = [...form.querySelectorAll('[data-numbering-part]')].map(row => {
    const type = row.dataset.numberingPart;
    const control = row.querySelector('[data-numbering-value]');
    if (type === 'text') return { type, value: control.value };
    if (type === 'createdDate') return { type, pattern: control.value };
    if (!Number.isInteger(control.valueAsNumber) || control.valueAsNumber < 1 || control.valueAsNumber > SMART_NUMBERING_MAX_DIGITS) throw Error(`自增数字须为 1 至 ${SMART_NUMBERING_MAX_DIGITS} 位`);
    return { type, digits: control.valueAsNumber };
  });
  return { mode: 'custom', parts };
}

export function bindNumberingSettings(form) {
  const root = form.querySelector('[data-numbering-settings]');
  const simple = root.querySelector('[data-numbering-simple]');
  const custom = root.querySelector('[data-numbering-custom]');
  const list = root.querySelector('[data-numbering-list]');
  const add = root.querySelector('[data-numbering-part-add]');
  const preview = root.querySelector('[data-numbering-preview]');
  const stamp = root.dataset.numberingDate;
  let dragging;

  function paint() {
    const enabled = form.elements.type.value === 'numbering';
    const concatenated = form.elements.numberingMode.value === 'custom';
    root.hidden = !enabled;
    simple.hidden = concatenated;
    custom.hidden = !concatenated;
    list.querySelector('input[type=number]').disabled = !enabled || !concatenated;
    add.disabled = list.children.length >= SMART_NUMBERING_MAX_PARTS;
    if (!concatenated || !enabled) return;
    try { preview.textContent = formatSmartNumbering(readNumberingFormat(form), 1, stamp); }
    catch { preview.textContent = ''; }
  }
  function changed() {
    paint();
    root.dispatchEvent(new form.ownerDocument.defaultView.Event('input', { bubbles: true }));
  }
  function move(row, before) {
    list.insertBefore(row, before);
    row.querySelector('[data-numbering-move]').focus({ preventScroll: true });
    changed();
  }

  form.elements.type.addEventListener('input', paint);
  form.elements.type.addEventListener('change', paint);
  root.addEventListener('input', paint);
  root.addEventListener('change', paint);
  add.addEventListener('change', () => {
    const type = add.value;
    add.value = '';
    if (!type || list.children.length >= SMART_NUMBERING_MAX_PARTS) return;
    const sequence = list.querySelector('[data-numbering-part=sequence]');
    sequence.insertAdjacentHTML('beforebegin', ruleRow(type === 'text' ? { type, value: '' } : { type, pattern: 'YYYYMMDD' }, stamp));
    sequence.previousElementSibling.querySelector('[data-numbering-value]').focus();
    changed();
  });
  list.addEventListener('click', event => {
    if (!event.target.closest('[data-numbering-remove]')) return;
    event.target.closest('[data-numbering-part]').remove();
    changed();
    add.focus();
  });
  list.addEventListener('keydown', event => {
    if (!event.target.matches('[data-numbering-move]') || event.isComposing) return;
    const row = event.target.closest('[data-numbering-part]');
    if (event.key === 'ArrowUp' && row.previousElementSibling) {
      event.preventDefault(); move(row, row.previousElementSibling);
    } else if (event.key === 'ArrowDown' && row.nextElementSibling) {
      event.preventDefault(); move(row, row.nextElementSibling.nextElementSibling);
    }
  });
  list.addEventListener('dragstart', event => {
    if (!event.target.matches('[data-numbering-move]')) return;
    dragging = event.target.closest('[data-numbering-part]');
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', dragging.dataset.numberingPart);
  });
  list.addEventListener('dragover', event => { if (dragging && event.target.closest('[data-numbering-part]')) event.preventDefault(); });
  list.addEventListener('drop', event => {
    const row = event.target.closest('[data-numbering-part]');
    if (!dragging || !row || dragging === row) return;
    event.preventDefault();
    const rect = row.getBoundingClientRect();
    move(dragging, event.clientY < rect.top + rect.height / 2 ? row : row.nextElementSibling);
    dragging = null;
  });
  list.addEventListener('dragend', () => { dragging = null; });
  paint();
}
