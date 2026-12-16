import { SMART_DOCUMENT_LIMITS } from './core/smart-document.js';

// The native select remains the form value and clipboard target in every record cell.
let nextPickerId = 0;

function optionTag(option) {
  const tag = option.ownerDocument.createElement('span');
  tag.className = `sd-tag ${option.className}`;
  for (const property of ['--sd-option-bg', '--sd-option-ink']) {
    const value = option.style.getPropertyValue(property);
    if (value) tag.style.setProperty(property, value);
  }
  tag.textContent = option.value;
  tag.title = option.value;
  return tag;
}

function paint(select) {
  const selected = Array.from(select.selectedOptions).filter(option => option.value !== '');
  select.previousElementSibling.replaceChildren(...selected.map(optionTag));
  select.title = selected.map(option => option.value).join('、');
}

function orderedSelection(select, options) {
  const selected = new Map(options.map(option => [option.value, option]));
  const retained = [];
  for (const { value } of select.selectedOptions) {
    if (!selected.has(value)) continue;
    retained.push(selected.get(value));
    selected.delete(value);
  }
  return [...retained, ...selected.values()];
}

export function bindSmartChoiceCells(editor, { addOption, loadOptions, onDismiss } = {}) {
  const doc = editor.ownerDocument, win = doc.defaultView;
  const lifetime = new win.AbortController();
  let active = null;

  function close(apply, focus) {
    if (!active) return;
    const { select, popup, listeners, controls, choices } = active;
    active = null;
    listeners.abort();
    if (apply && select.isConnected && choices.some((option, index) => option.selected !== controls[index].checked)) {
      choices.forEach((option, index) => { option.selected = controls[index].checked; });
      if (select.hasAttribute('data-lazy-choice-options')) {
        const selected = choices.filter(option => option.selected || !option.value);
        select.replaceChildren(...(select.hasAttribute('data-linked-multi-choice') ? orderedSelection(select, selected) : selected));
      }
      select.dispatchEvent(new win.Event('change', { bubbles: true }));
    }
    select.setAttribute('aria-expanded', 'false');
    select.removeAttribute('aria-controls');
    popup.remove();
    if (focus && select.isConnected) select.focus({ preventScroll: true });
    onDismiss?.();
  }

  function open(select) {
    if (active?.select === select) { close(true, true); return; }
    close(true, false);
    const popup = doc.createElement('div');
    popup.className = 'sd-choice-picker';
    if (select.closest('.sd-grid')) popup.classList.add('sd-choice-grid-picker');
    // Clicking a label can focus its nearest focusable ancestor before it activates the checkbox.
    popup.tabIndex = -1;
    popup.id = `sd-choice-picker-${++nextPickerId}`;
    popup.setAttribute('role', 'dialog');
    popup.setAttribute('aria-label', select.getAttribute('aria-label'));
    popup.setAttribute('popover', 'manual');
    const list = doc.createElement('div');
    list.className = 'sd-choice-list';
    let optionsSource = select;
    if (select.hasAttribute('data-lazy-choice-options') && loadOptions) {
      optionsSource = doc.createElement('select');
      optionsSource.multiple = select.multiple;
      optionsSource.innerHTML = loadOptions(select);
    }
    const choices = Array.from(optionsSource.options);
    const controls = choices.map(option => {
      const label = doc.createElement('label'), input = doc.createElement('input');
      input.type = select.multiple ? 'checkbox' : 'radio';
      input.name = popup.id;
      input.value = option.value;
      input.checked = option.selected;
      input.disabled = option.disabled && !(select.hasAttribute('data-linked-multi-choice') && option.selected);
      label.append(input, option.value ? optionTag(option) : '未填写');
      if (option.disabled) label.append('（当前不可选）');
      list.append(label);
      return input;
    });
    const footer = doc.createElement('div');
    footer.className = 'sd-choice-actions';
    footer.innerHTML = '<button type="button" data-choice-cancel>取消</button><button type="button" class="sd-primary" data-choice-apply>确定</button>';
    const search = doc.createElement('input');
    search.type = 'search';
    search.setAttribute('data-choice-search', '');
    const allowsAdd = Boolean(addOption && select.hasAttribute('data-allow-add-options'));
    const atCapacity = choices.filter(option => option.value).length >= SMART_DOCUMENT_LIMITS.choiceOptions;
    search.placeholder = allowsAdd && !atCapacity ? '查找或添加选项' : '查找选项';
    search.setAttribute('aria-label', search.placeholder);
    search.maxLength = SMART_DOCUMENT_LIMITS.title;
    const empty = doc.createElement('p');
    empty.className = 'sd-choice-message';
    empty.textContent = '没有匹配的选项';
    const add = doc.createElement('button');
    add.type = 'button';
    add.setAttribute('data-choice-add-value', '');
    add.disabled = atCapacity;
    const error = doc.createElement('p');
    error.className = 'sd-choice-message sd-error';
    error.setAttribute('role', 'alert');
    error.hidden = true;
    popup.append(search, list, empty, add, error, footer);
    select.parentElement.append(popup);
    select.setAttribute('aria-expanded', 'true');
    select.setAttribute('aria-controls', popup.id);
    popup.showPopover?.();
    const listeners = new win.AbortController(), signal = listeners.signal;
    active = { select, popup, listeners, controls, choices };

    function position() {
      const rect = select.getBoundingClientRect(), margin = 6;
      const width = Math.min(win.innerWidth - margin * 2, Math.max(212, rect.width));
      popup.style.width = `${width}px`;
      popup.style.left = `${Math.max(margin, Math.min(rect.left, win.innerWidth - width - margin))}px`;
      const below = win.innerHeight - rect.bottom - margin * 2, above = rect.top - margin * 2;
      const desired = list.scrollHeight + search.offsetHeight + footer.offsetHeight + (add.hidden ? 0 : add.offsetHeight) + 22;
      const up = below < Math.min(292, desired) && above > below;
      popup.style.maxHeight = `${Math.max(48, Math.min(292, up ? above : below))}px`;
      const top = up ? rect.top - popup.offsetHeight - 3 : rect.bottom + 3;
      popup.style.top = `${Math.max(margin, Math.min(top, win.innerHeight - margin - popup.offsetHeight))}px`;
    }

    function visibleOptions() { return controls.filter(input => !input.disabled && !input.parentElement.hidden); }

    function filterOptions() {
      const query = search.value.trim(), normalized = query.toLocaleLowerCase();
      for (const input of controls) {
        input.parentElement.hidden = !(input.value || '未填写').toLocaleLowerCase().includes(normalized);
      }
      const matches = visibleOptions();
      add.hidden = !allowsAdd || !query || matches.length > 0;
      add.textContent = add.disabled ? `最多可添加 ${SMART_DOCUMENT_LIMITS.choiceOptions} 个选项` : `＋ 添加“${query}”`;
      empty.hidden = matches.length > 0 || !add.hidden;
      empty.textContent = query ? '没有匹配的选项' : '暂无选项';
      error.hidden = true;
      position();
    }

    function createOption() {
      if (add.hidden || add.disabled || active?.select !== select) return;
      const existing = new Set(controls.filter(input => input.checked).map(input => input.value));
      const retained = Array.from(select.previousElementSibling.children, tag => tag.textContent).filter(value => existing.delete(value));
      const selected = select.multiple ? [...retained, ...existing] : undefined;
      try {
        addOption(select, search.value.trim(), selected);
        close(false, true);
      } catch (cause) {
        error.textContent = cause.message;
        error.hidden = false;
        position();
      }
    }

    filterOptions();
    (allowsAdd ? search : controls.find(input => input.checked && !input.disabled) || controls[0] || search).focus({ preventScroll: true });
    search.addEventListener('input', filterOptions, { signal });
    list.addEventListener('change', () => { if (!select.multiple) close(true, true); }, { signal });
    popup.addEventListener('click', event => {
      if (event.target.closest('[data-choice-apply]')) close(true, true);
      if (event.target.closest('[data-choice-cancel]')) close(false, true);
      if (event.target.closest('[data-choice-add-value]')) createOption();
    }, { signal });
    popup.addEventListener('keydown', event => {
      if (event.isComposing) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close(false, true);
      } else if (event.key === 'Enter' && event.target.matches('input')) {
        event.preventDefault();
        if (event.target === search) {
          if (!add.hidden && !add.disabled) createOption(); else visibleOptions()[0]?.focus();
        } else {
          if (!select.multiple) event.target.checked = true;
          close(true, true);
        }
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        close(true, true);
      } else if (event.target === search && event.key === 'ArrowDown') {
        event.preventDefault();
        visibleOptions()[0]?.focus();
      } else if (list.contains(event.target) && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        event.preventDefault();
        const inputs = visibleOptions(), index = inputs.indexOf(event.target);
        const next = { Home: 0, End: inputs.length - 1, ArrowDown: Math.min(index + 1, inputs.length - 1), ArrowUp: Math.max(0, index - 1) };
        inputs[next[event.key]]?.focus();
      }
    }, { signal });
    const outside = event => {
      if (event.target !== select && !popup.contains(event.target)) close(true, false);
    };
    doc.addEventListener('pointerdown', outside, { capture: true, signal });
    doc.addEventListener('focusin', outside, { capture: true, signal });
    win.addEventListener('resize', position, { signal });
    doc.addEventListener('scroll', event => {
      if (!popup.contains(event.target)) position();
    }, { capture: true, signal });
  }

  const choiceControl = '.sd-choice-control';
  editor.addEventListener('pointerdown', event => {
    if (event.button === 0 && event.target.matches(choiceControl)) event.preventDefault();
  }, { signal: lifetime.signal });
  editor.addEventListener('click', event => {
    if (!event.target.matches(choiceControl)) return;
    event.preventDefault();
    open(event.target);
  }, { signal: lifetime.signal });
  editor.addEventListener('keydown', event => {
    const select = event.target;
    if (!event.defaultPrevented && !event.isComposing && !event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey
        && ['Home','End'].includes(event.key) && select.matches('.sd-choice-control:not([multiple],[disabled],[data-lazy-choice-options])')) {
      const options = [...select.options].filter(option=>!option.disabled && !option.hidden);
      const next = event.key === 'Home' ? options[0] : options.at(-1);
      event.preventDefault();
      if (next && !next.selected) {
        next.selected = true;
        select.dispatchEvent(new Event('input',{bubbles:true}));
        select.dispatchEvent(new Event('change',{bubbles:true}));
      }
      return;
    }
    const keys = event.target.multiple || event.altKey || event.target.hasAttribute('data-lazy-choice-options')
      ? ['Enter', ' ', 'ArrowDown', 'ArrowUp', 'F4'] : ['Enter', ' ', 'F4'];
    if (event.isComposing || !event.target.matches(choiceControl) || !keys.includes(event.key)) return;
    event.preventDefault();
    open(event.target);
  }, { signal: lifetime.signal });
  const repaint = event => { if (event.target.matches('.sd-choice-control')) paint(event.target); };
  editor.addEventListener('input', repaint, { signal: lifetime.signal });
  editor.addEventListener('change', repaint, { signal: lifetime.signal });
  return {
    isOpen: () => active !== null,
    isDirty() {
      if (!active) return false;
      return active.choices.some((option, index) => option.selected !== active.controls[index].checked);
    },
    dismiss: () => close(false, false),
    commit: () => close(true, false),
    destroy() { close(false, false); lifetime.abort(); }
  };
}
