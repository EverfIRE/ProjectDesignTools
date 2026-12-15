import { normalizeSmartHyperlink, smartHyperlinkAddress, SMART_HYPERLINK_TEXT_MAX } from './core/smart-document-hyperlink.js';
import { controlValue, hyperlinkAnchorMarkup } from './smart-document-render.js';

export function bindSmartHyperlinkControls(host, { canEdit }) {
  const owner = host.ownerDocument, win = owner.defaultView;
  let active;

  function close() {
    if (!active) return;
    const { dialog, trigger } = active;
    active = null;
    dialog.close();
    dialog.remove();
    if (trigger.isConnected && !trigger.disabled) trigger.focus({ preventScroll: true });
  }

  function open(event) {
    const trigger = event.target.closest('[data-hyperlink-edit]');
    if (!trigger || trigger.disabled || active || !canEdit()) return;
    const cell = trigger.closest('[data-smart-hyperlink]');
    const input = cell.querySelector('[data-hyperlink-value]');
    const value = controlValue(input);
    const dialog = owner.createElement('dialog');
    dialog.className = 'sd-hyperlink-dialog';
    dialog.setAttribute('aria-label', '编辑超链接');
    dialog.innerHTML = `<form novalidate>
      <h3>编辑超链接</h3>
      <label>链接地址<input type="text" inputmode="url" autocomplete="off" spellcheck="false" maxlength="${SMART_HYPERLINK_TEXT_MAX}" placeholder="https://" data-hyperlink-address autofocus></label>
      <label>显示文字<input type="text" maxlength="${SMART_HYPERLINK_TEXT_MAX}" placeholder="留空时显示链接地址" data-hyperlink-label></label>
      <p class="sd-error" role="alert" data-hyperlink-error></p>
      <footer><button type="button" data-hyperlink-cancel>取消</button><button type="submit" class="sd-primary" data-hyperlink-apply>确定</button></footer>
    </form>`;
    const address = dialog.querySelector('[data-hyperlink-address]');
    const label = dialog.querySelector('[data-hyperlink-label]');
    address.value = smartHyperlinkAddress(value);
    label.value = value?.label ?? '';
    dialog.querySelector('[data-hyperlink-cancel]').addEventListener('click', close);
    dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
    dialog.addEventListener('keydown', event => event.stopPropagation());
    dialog.addEventListener('submit', event => {
      event.preventDefault();
      event.stopPropagation();
      if (!canEdit() || !input.isConnected) { close(); return; }
      try {
        const destination = address.value.trim(), display = label.value;
        const next = normalizeSmartHyperlink(display.trim() ? { address: destination, label: display } : destination);
        const serialized = next == null ? '' : JSON.stringify(next);
        if (serialized !== input.value) {
          input.value = serialized;
          cell.querySelector('[data-hyperlink-preview]').innerHTML = hyperlinkAnchorMarkup(next, cell.dataset.hyperlinkButtonText);
          input.dispatchEvent(new win.Event('input', { bubbles: true }));
        }
        close();
      } catch (error) {
        dialog.querySelector('[data-hyperlink-error]').textContent = error.message;
        address.focus();
      }
    });
    const enclosingDialog = trigger.closest('dialog[open][data-record-link-create-dialog]');
    (enclosingDialog ?? host).append(dialog);
    active = { dialog, trigger };
    dialog.showModal();
  }

  host.addEventListener('click', open);
  return { close, destroy() { host.removeEventListener('click', open); close(); } };
}
