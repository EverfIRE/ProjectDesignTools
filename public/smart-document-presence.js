import { peerSource, sourceKey, watchResourcePresence } from './resource-presence.js';
import { peerLayer } from './peer-layer.js';

// Addresses use stable IDs, never a row offset or a screen coordinate. A grid,
// filtered card view and expanded record can all refer to the same cell.
export function bindSmartPresence(element, source, context, preview = false) {
  const doc = element.ownerDocument, win = doc.defaultView;
  const lifetime = new win.AbortController();
  const layer = peerLayer(element), list = doc.createElement('div');
  list.className = 'sd-peers';
  list.setAttribute('aria-label', '当前智能表格的协作者');
  const escape = win.CSS.escape;
  let frame, pointer, opener, previous, composing = false, catalog = [];
  const schedule = () => { frame ??= win.requestAnimationFrame(draw); };
  // Passive page previews must not replace the page or another modal's
  // presence. Subscribe without claiming the session's active surface.
  const {session} = source, key = sourceKey(source);
  const presence = preview ? {
    peers: () => session.peers.filter(p => p.clientId !== session.room?.clientId && p.surface === 'smartTable' && peerSource(p) === key),
    destroy: session.observeCollaboration({onPeers:schedule}),
  } : watchResourcePresence({...source, surface:'smartTable', onPeers:schedule});
  const stage = preview ? '.sd-reader-body' : '.sd-stage';
  function location(view, detail, rich) {
    const active = doc.activeElement;
    const picker = active?.closest('.sd-time-picker,.sd-date-picker,.sd-department-picker,.sd-cascade-picker,.sd-contact-picker,.sd-choice-picker,.sd-address-picker,.sd-signature-dialog,.sd-hyperlink-dialog,.sd-barcode-dialog');
    const popup = picker && element.contains(picker) && opener?.isConnected;
    const target = rich || (popup ? opener : element.contains(active) ? active : pointer?.isConnected ? pointer : null);
    const info = {tableId:view.tableId, viewId:view.viewId, editing:false};
    if (view.fieldPanel) return {...info, ...view.fieldPanel, editing:view.editable};
    if (detail && (detail.contains(target) || !target?.closest('.sd-stage'))) {
      info.tableId = detail.dataset.detailTable;
      info.viewId = detail.dataset.detailView;
      info.recordId = detail.dataset.detailRecord;
    }
    const field = target?.closest('.sd-detail-fields > *')?.querySelector('[data-detail-field]');
    const row = target?.closest('[data-record-row],[data-card-record],[data-record-id]');
    const cell = target?.closest('[data-grid-field-id]');
    info.recordId ||= target?.dataset.cellRecord || row?.dataset.recordRow || row?.dataset.cardRecord || row?.dataset.recordId;
    info.fieldId = target?.dataset.cellField || field?.dataset.detailField || cell?.dataset.gridFieldId
      || target?.closest('[data-field-id]')?.dataset.fieldId || target?.dataset.formField;
    info.editing = !!(view.editable && info.fieldId && target && !target.disabled && !target.readOnly &&
      (rich?.dataset.editable === 'true' || target === active && target.matches('input,textarea,select,[data-write]')));
    if (popup && view.editable && info.fieldId) info.editing = true;
    if (!composing && target === active && target?.dataset.cellRecord && Number.isInteger(target.selectionStart)) {
      info.range = {field:'text', start:target.selectionStart, end:target.selectionEnd};
    }
    return info;
  }
  function targetFor(peer, view, detail) {
    const {recordId, fieldId, tableId} = peer;
    if (detail && detail.dataset.detailTable === tableId && detail.dataset.detailRecord === recordId) {
      const title = fieldId && detail.querySelector(`[data-detail-field="${escape(fieldId)}"]`);
      return title?.parentElement || detail.querySelector('header,summary');
    }
    if (view.tableId !== tableId) return;
    if (!recordId) return fieldId && element.querySelector(`${stage} th[data-field-id="${escape(fieldId)}"], ${stage} [data-form-field="${escape(fieldId)}"]`);
    const id = escape(recordId);
    const row = element.querySelector(`${stage} [data-record-row="${id}"]`);
    if (row) return (fieldId && row.querySelector(`td[data-grid-field-id="${escape(fieldId)}"]`)) || row;
    return element.querySelector(`${stage} [data-card-record="${id}"], ${stage} [data-action="record-detail"][data-record-id="${id}"]`);
  }
  function mark(peer, target, origin) {
    if (!target) return;
    const box = target.getBoundingClientRect();
    const scroll = target.closest('.sd-detail-fields, .sd-grid-scroll, .sd-stage, .sd-reader-body, .sd-reader-detail')?.getBoundingClientRect() || origin;
    const left = Math.max(scroll.left, box.left), top = Math.max(scroll.top, box.top);
    const width = Math.min(scroll.right, box.right) - left, height = Math.min(scroll.bottom, box.bottom) - top;
    if (width <= 0 || height <= 0) return;
    const x = left - origin.x, y = top - origin.y;
    layer.rect(peer, {x, y, width, height});
    if (peer.range && peer.fieldId) {
      const input = target.querySelector(`:is(input:not([type=hidden]),textarea)[data-cell-field="${escape(peer.fieldId)}"]`);
      if (input && box.top >= scroll.top && box.bottom <= scroll.bottom && box.left >= scroll.left && box.right <= scroll.right)
        layer.range(peer, input, origin);
    }
    const labelWidth = Math.min(150, 24 + [...peer.nickname].length * 12);
    layer.label(peer, x + Math.max(0, width - labelWidth), y);
  }
  function draw() {
    frame = undefined;
    const view = context();
    const detail = element.querySelector('.sd-record-detail[data-detail-record], .sd-reader-detail[open][data-detail-record]');
    const rich = element.querySelector('[data-smart-rich-text-dialog][open]');
    const here = preview ? {} : location(view, detail, rich);
    const signature = JSON.stringify(here);
    if (!preview && previous !== signature) { previous = signature; presence.publish(here); }
    const peers = presence.peers();
    if (!peers.length) {
      layer.clear();
      list.remove();
      return;
    }
    layer.begin();
    const origin = layer.layer.getBoundingClientRect();
    const parent = preview ? element.querySelector('.sd-reader-footer') : rich?.querySelector('header') || view.fieldPanel?.fieldId && element.querySelector('.sd-panel > header')
      || detail?.querySelector('header') || element.querySelector('.sd-topbar');
    if (parent && list.parentElement !== parent) parent.insertBefore(list, parent.lastElementChild);
    list.replaceChildren(...peers.map(peer => {
      const tag = doc.createElement('span');
      const table = catalog.find(item => item.id === peer.tableId);
      const field = table?.fields.find(item => item.id === peer.fieldId);
      const position = [table?.title, table?.views.find(item => item.id === peer.viewId)?.title, field?.title].filter(Boolean);
      const competing = here.editing && peer.editing && here.tableId === peer.tableId && here.recordId === peer.recordId && here.fieldId === peer.fieldId;
      const action = competing ? '也在编辑此处' : peer.editing ? '正在编辑' : '正在查看';
      tag.textContent = [peer.nickname, action, !competing && position.at(-1)].filter(Boolean).join(' ');
      tag.title = [peer.nickname, action, ...position].join(' · ');
      tag.classList.toggle('sd-peer-competing', !!competing);
      if (/^#[a-f0-9]{6}$/i.test(peer.color)) tag.style.setProperty('--peer', peer.color);
      mark(peer, targetFor(peer, view, detail), origin);
      return tag;
    }));
    layer.finish();
  }
  const listen = (root, name, run=schedule) => root.addEventListener(name, run, {capture:true, signal:lifetime.signal});
  listen(element, 'scroll');
  listen(element, 'click', e => {
    if (!preview && e.target.closest('[data-grid-field-id], .sd-detail-fields > *, [data-form-field]')) opener = e.target;
    schedule();
  });
  if (!preview) {
    listen(element, 'pointerdown', e => {pointer = e.target; schedule();});
    listen(element, 'compositionstart', () => {composing = true;});
    listen(element, 'compositionend', () => {composing = false; schedule();});
    for (const name of ['input', 'focusin', 'focusout', 'select', 'dragstart', 'dragend']) listen(element, name);
    listen(doc, 'selectionchange');
  }
  const resize = new win.ResizeObserver(schedule);
  resize.observe(element);
  return {
    render(document) { catalog = document.tables.map(({id,title,views,fields}) => ({id,title,views,fields})); schedule(); },
    schedule,
    destroy() {
      resize.disconnect();
      lifetime.abort();
      if (frame !== undefined) win.cancelAnimationFrame(frame);
      presence.destroy();
      layer.layer.remove();
      list.remove();
    },
  };
}
