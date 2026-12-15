import { smartCascadePathNodes, smartCascadeText } from './core/smart-document-cascade.js';
import { controlValue, esc } from './smart-document-render.js';

export function bindSmartCascadeCells(host, { canEdit, settingsFor }) {
  const owner = host.ownerDocument, win = owner.defaultView;
  const listeners = new win.AbortController(), { signal } = listeners;
  let active;

  function close(restoreFocus = false) {
    if (!active) return;
    const { trigger, panel } = active;
    active = undefined;
    panel.remove();
    trigger.setAttribute('aria-expanded', 'false');
    if (restoreFocus && trigger.isConnected) trigger.focus({ preventScroll: true });
  }

  function position() {
    if (!active?.trigger.isConnected) { close(); return; }
    const { panel, trigger } = active, anchor = trigger.getBoundingClientRect();
    const viewport = owner.documentElement, margin = 8;
    panel.style.left = Math.max(margin, Math.min(anchor.left, viewport.clientWidth - panel.offsetWidth - margin)) + 'px';
    const below = anchor.bottom + 4, above = anchor.top - panel.offsetHeight - 4;
    panel.style.top = Math.max(margin, below + panel.offsetHeight > viewport.clientHeight - margin && above >= margin
      ? above : Math.min(below, viewport.clientHeight - panel.offsetHeight - margin)) + 'px';
  }

  function render() {
    const { panel, settings, path, input } = active;
    const nodes = smartCascadePathNodes(settings, path);
    const groups = [settings.options, ...nodes.map(node => node.children)].filter(options => options.length);
    panel.innerHTML = `<div class="sd-cascade-menu-levels">${groups.map((options, level) => `
      <section data-cascade-menu-level="${level}" aria-label="${esc(settings.levelTitles[level])}">
        <strong>${esc(settings.levelTitles[level])}</strong>
        <div>${options.map(option => `<button type="button" data-cascade-pick="${esc(option.id)}" aria-pressed="${path[level] === option.id}"${option.children.length ? ' data-cascade-branch' : ''}>${esc(option.label)}</button>`).join('')}</div>
      </section>`).join('') || '<p class="sd-note">请先在字段设置中添加选项。</p>'}</div>
      ${input.value ? '<footer><button type="button" data-cascade-clear>清空选择</button></footer>' : ''}`;
    position();
  }

  function commit(value) {
    const { input, trigger, settings } = active;
    if (input.isConnected && canEdit()) {
      const serialized = value ? JSON.stringify(value) : '';
      if (input.value !== serialized) {
        input.value = serialized;
        const display = trigger.querySelector('[data-cascade-display]');
        display.textContent = smartCascadeText(settings, value) || '请选择';
        display.title = smartCascadeText(settings, value, true);
        display.classList.toggle('sd-cascade-tag', !!value);
        input.dispatchEvent(new win.Event('input', { bubbles: true }));
      }
    }
    close(true);
  }

  host.addEventListener('click', event => {
    const trigger = event.target.closest('[data-cascade-open]');
    if (!trigger || !canEdit() || trigger.disabled) return;
    if (active?.trigger === trigger) { close(true); return; }
    close();
    const cell = trigger.closest('[data-cascade-cell]');
    const input = cell.querySelector('[data-cascade-value]');
    const settings = settingsFor(cell.dataset.cascadeFieldId, trigger);
    if (!settings) return;
    const panel = owner.createElement('div');
    panel.className = 'sd-cascade-picker';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', '选择级联选项');
    panel.tabIndex = -1;
    const enclosingDialog = trigger.closest('dialog[open][data-record-link-create-dialog]');
    if (typeof panel.showPopover === 'function') panel.setAttribute('popover', 'manual');
    (enclosingDialog ?? host).append(panel);
    if (panel.hasAttribute('popover')) panel.showPopover();
    active = { trigger, panel, input, settings, path: controlValue(input)?.path ?? [] };
    trigger.setAttribute('aria-expanded', 'true');
    render();
    const selected = [...panel.querySelectorAll('[data-cascade-pick][aria-pressed=true]')].at(-1);
    (selected ?? panel.querySelector('[data-cascade-pick], [data-cascade-clear]') ?? panel).focus({ preventScroll: true });
    panel.addEventListener('click', event => {
      if (event.target.closest('[data-cascade-clear]')) { commit(null); return; }
      const choice = event.target.closest('[data-cascade-pick]');
      if (!choice || !canEdit()) return;
      const level = Number(choice.closest('[data-cascade-menu-level]').dataset.cascadeMenuLevel);
      active.path = [...active.path.slice(0, level), choice.dataset.cascadePick];
      if (!choice.hasAttribute('data-cascade-branch')) { commit({ path: active.path }); return; }
      render();
      panel.querySelector(`[data-cascade-menu-level="${level + 1}"] button`)?.focus();
    });
    panel.addEventListener('keydown', event => {
      const choice = event.target.closest('[data-cascade-pick]');
      if (!choice) return;
      const column = choice.closest('[data-cascade-menu-level]');
      const items = [...column.querySelectorAll('[data-cascade-pick]')], index = items.indexOf(choice);
      let focus;
      switch (event.key) {
        case 'ArrowUp': focus = items[index - 1] ?? items.at(-1); break;
        case 'ArrowDown': focus = items[index + 1] ?? items[0]; break;
        case 'Home': focus = items[0]; break;
        case 'End': focus = items.at(-1); break;
        case 'ArrowLeft': focus = column.previousElementSibling?.querySelector('[aria-pressed=true]'); break;
        case 'ArrowRight':
          if (choice.hasAttribute('data-cascade-branch')) { event.preventDefault(); choice.click(); }
          return;
        case 'Enter':
        case ' ':
          event.preventDefault();
          choice.click();
          return;
        default: return;
      }
      if (focus) { event.preventDefault(); focus.focus(); }
    });
  }, { signal });

  owner.addEventListener('pointerdown', event => {
    if (active && !active.panel.contains(event.target) && !active.trigger.contains(event.target)) close();
  }, { signal, capture: true });
  owner.addEventListener('keydown', event => {
    if (active && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); }
  }, { signal, capture: true });
  owner.addEventListener('scroll', () => { if (active) position(); }, { signal, capture: true });
  win.addEventListener('resize', () => { if (active) position(); }, { signal });
  return { close, destroy() { listeners.abort(); close(); } };
}
