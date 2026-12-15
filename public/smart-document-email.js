const domains = ['qq.com', '163.com', '139.com'];
const atom = /^[\p{L}\p{N}\p{M}!#$%&'*+\/=?^_`{|}~-]+$/u;
const domainLabel = /^[\p{L}\p{N}\p{M}](?:[\p{L}\p{N}\p{M}-]*[\p{L}\p{N}\p{M}])?$/u;
const mailbox = value => value && value.split('.').every(part => atom.test(part));
let listSequence = 0;

export function smartEmailHref(value) {
  if (typeof value !== 'string') return '';
  const [local, domain, extra] = value.split('@');
  if (extra !== undefined || !mailbox(local) || !domain?.includes('.') || !domain.split('.').every(part => domainLabel.test(part))) return '';
  try {
    const host = /^[\x00-\x7f]+$/.test(domain) ? domain.toLowerCase() : new URL(`http://${domain}`).hostname;
    return `mailto:${encodeURIComponent(local)}@${host}`;
  }
  catch { return ''; }
}

export function smartEmailSuggestions(value) {
  const [local, partial = '', extra] = value.trim().split('@');
  if (extra !== undefined || !mailbox(local)) return [];
  const prefix = partial.toLowerCase();
  return domains.filter(domain => domain.startsWith(prefix) && domain !== prefix).map(domain => `${local}@${domain}`);
}

export function bindSmartEmailControls(host, { canEdit, renderLink }) {
  const owner = host.ownerDocument, win = owner.defaultView, selector = '[data-smart-email-input]';
  let active = null;

  function dismiss() {
    if (!active) return;
    active.input.setAttribute('aria-expanded', 'false');
    active.input.removeAttribute('aria-controls');
    active.input.removeAttribute('aria-activedescendant');
    active.list.remove();
    active = null;
  }

  function show(input) {
    dismiss();
    if (input.disabled || !canEdit() || owner.activeElement !== input) return;
    const suggestions = smartEmailSuggestions(input.value);
    if (!suggestions.length) return;
    const list = owner.createElement('div');
    list.id = `sd-email-suggestions-${++listSequence}`;
    list.className = 'sd-email-suggestions';
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', '常用邮箱');
    for (const [index, suggestion] of suggestions.entries()) {
      const option = owner.createElement('button');
      option.type = 'button'; option.tabIndex = -1; option.id = `${list.id}-${index}`;
      option.dataset.emailSuggestion = String(index); option.textContent = suggestion;
      option.setAttribute('role', 'option'); option.setAttribute('aria-selected', 'false');
      list.append(option);
    }
    const rect = input.getBoundingClientRect();
    (input.closest('dialog[open]') ?? host).append(list);
    const width = Math.min(win.innerWidth - 8, Math.max(180, rect.width));
    list.style.width = `${width}px`;
    list.style.left = `${Math.max(4, Math.min(rect.left, win.innerWidth - width - 4))}px`;
    list.style.top = `${rect.bottom + list.offsetHeight < win.innerHeight ? rect.bottom : Math.max(4, rect.top - list.offsetHeight)}px`;
    input.setAttribute('aria-controls', list.id);
    input.setAttribute('aria-expanded', 'true');
    active = { input, list, suggestions, index: -1 };
  }

  function apply(index) {
    if (!active || !canEdit() || active.input.disabled) return;
    const { input, suggestions } = active;
    dismiss();
    input.value = suggestions[index];
    input.dispatchEvent(new win.Event('input', { bubbles: true }));
    input.dispatchEvent(new win.Event('change', { bubbles: true }));
    if (input.matches('[data-cell-record]')) input.blur();
  }

  function input(event) { if (event.target.matches(selector)) show(event.target); }
  function blur(event) {
    const input = event.target;
    if (!input.matches(selector)) return;
    if (active?.input === input) dismiss();
    const cell = input.closest('[data-smart-email]');
    if (!cell) return;
    cell.querySelector('[data-email-preview]').innerHTML = renderLink(input.value);
    cell.dataset.emailEditing = String(!smartEmailHref(input.value));
  }
  function pointer(event) { if (event.target.closest('[data-email-suggestion]')) event.preventDefault(); }
  function click(event) {
    const suggestion = event.target.closest('[data-email-suggestion]');
    if (suggestion && active?.list.contains(suggestion)) { apply(Number(suggestion.dataset.emailSuggestion)); return; }
    const edit = event.target.closest('[data-email-edit]');
    if (!edit || edit.disabled || !canEdit()) return;
    const cell = edit.closest('[data-smart-email]');
    cell.dataset.emailEditing = 'true';
    const input = cell.querySelector(selector);
    input.focus(); input.select();
  }
  function key(event) {
    if (!active || active.input !== event.target || event.isComposing) return;
    const { key } = event;
    if (!['ArrowDown', 'ArrowUp', 'Escape', 'Enter'].includes(key) || key === 'Enter' && active.index < 0) return;
    event.preventDefault(); event.stopPropagation();
    if (key === 'Escape') { dismiss(); return; }
    if (key === 'Enter') { apply(active.index); return; }
    const options = [...active.list.children];
    active.index = key === 'ArrowDown' ? (active.index + 1) % options.length : (active.index <= 0 ? options.length - 1 : active.index - 1);
    options.forEach((option, index) => option.setAttribute('aria-selected', String(index === active.index)));
    active.input.setAttribute('aria-activedescendant', options[active.index].id);
  }
  const listeners = { input, focusin: input, focusout: blur, mousedown: pointer, click, keydown: key };
  for (const [event, listener] of Object.entries(listeners)) host.addEventListener(event, listener);
  return { dismiss, destroy() {
    dismiss();
    for (const [event, listener] of Object.entries(listeners)) host.removeEventListener(event, listener);
  } };
}
