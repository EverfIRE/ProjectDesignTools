import { SMART_MAX_CHILD_LEVELS } from './core/smart-document-parent-record.js';

/** The tree changes the rendered order and visibility. Projection records remain available for queries and totals. */
export function smartRecordHierarchy(tableRecords, records, collapsed = new Set()) {
  const matching = new Set(records.map(record => record.id));
  const parents = new Map(tableRecords.map(record => [record.id, record.parentId]));
  const nearest = new Map(), children = new Map(), roots = [];

  function matchedParent(id) {
    const skipped = [];
    while (id && !matching.has(id) && !nearest.has(id)) {
      skipped.push(id);
      id = parents.get(id);
    }
    const parent = nearest.has(id) ? nearest.get(id) : id;
    for (const skippedId of skipped) nearest.set(skippedId, parent);
    return parent;
  }
  for (const record of records) {
    const parent = matchedParent(record.parentId);
    if (!parent) { roots.push(record); continue; }
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(record);
  }

  const visible = new Map(), ordered = [];
  const pending = roots.slice().reverse().map(record => ({ record, depth: 0 }));
  while (pending.length) {
    const { record, depth } = pending.pop();
    visible.set(record.id, { depth, order: ordered.length });
    ordered.push(record);
    const branch = children.get(record.id);
    if (!branch || collapsed.has(record.id)) continue;
    for (let i = branch.length - 1; i >= 0; i--) pending.push({ record: branch[i], depth: depth + 1 });
  }

  return {
    visible,
    depth: id => Math.min(visible.get(id)?.depth ?? 0, SMART_MAX_CHILD_LEVELS),
    hasChildren: id => children.has(id),
    isCollapsed: id => collapsed.has(id),
    canAddChild(id) {
      let depth = 0;
      while (id && depth <= SMART_MAX_CHILD_LEVELS) { id = parents.get(id); depth++; }
      return depth <= SMART_MAX_CHILD_LEVELS;
    },
    rows(subset) {
      if (subset === records) return ordered;
      return subset.filter(record => visible.has(record.id)).sort((a, b) => visible.get(a.id).order - visible.get(b.id).order);
    },
  };
}

/** Reorder from the number cell and reparent from the dedicated hierarchy grip. */
export function bindSmartParentDrag(editor, { canDrag, move, canReorder, reorder }) {
  const owner = editor.ownerDocument, win = owner.defaultView;
  let active;
  const cancel = () => active?.();

  function start(event) {
    const numberCell = event.target.closest('.sd-row-number');
    const reordering = !event.target.closest('[data-parent-drag], input, [data-action=record-menu]')
      && numberCell?.querySelector('[data-record-order-drag]');
    const handle = reordering || event.target.closest('[data-parent-drag]');
    const allowed = reordering ? canReorder : canDrag;
    if (!handle || event.button !== 0 || !event.isPrimary || !allowed?.()) return;
    event.preventDefault();
    cancel();
    const { pointerId, clientX, clientY, target:capture } = event;
    const source = handle.closest('[data-record-row]');
    const grid = handle.closest('.sd-grid'), { recordRow:recordId } = source.dataset;
    const listeners = new win.AbortController(), signal = listeners.signal;
    const marker = reordering ? 'data-record-order-target' : 'data-parent-drop-target';
    let dragging = false, target, placement;

    function targetAt(event) {
      const row = owner.elementFromPoint(event.clientX, event.clientY)?.closest('[data-record-row]');
      const matched = row?.closest('.sd-grid') === grid && row.dataset.recordRow !== recordId
        && (!reordering || row.dataset.recordOrderGroup === source.dataset.recordOrderGroup
          && row.dataset.recordOrderParent === source.dataset.recordOrderParent);
      if (!matched) return {};
      const { top, height } = row.getBoundingClientRect();
      return { row, placement:event.clientY < top + height / 2 ? 'before' : 'after' };
    }
    function setTarget({row, placement:nextPlacement} = {}) {
      if (target === row && placement === nextPlacement) return;
      target?.removeAttribute(marker);
      target = row;
      placement = nextPlacement;
      target?.setAttribute(marker, reordering ? placement : '');
    }
    function cleanup() {
      listeners.abort();
      setTarget();
      handle.removeAttribute('data-parent-dragging');
      active = undefined;
      if (capture.hasPointerCapture(pointerId)) capture.releasePointerCapture(pointerId);
    }

    active = cleanup;
    if (reordering) handle.focus({ preventScroll:true });
    capture.addEventListener('pointermove', event => {
      if (event.pointerId !== pointerId) return;
      if (!allowed()) { cleanup(); return; }
      if (!dragging && Math.hypot(event.clientX - clientX, event.clientY - clientY) < 5) return;
      dragging = true;
      handle.setAttribute('data-parent-dragging', '');
      setTarget(targetAt(event));
    }, { signal });
    capture.addEventListener('pointerup', event => {
      if (event.pointerId !== pointerId) return;
      const { row, placement } = dragging && allowed() ? targetAt(event) : {};
      cleanup();
      if (row && reordering) reorder(recordId, row.dataset.recordRow, placement);
      else if (row) move(recordId, row.dataset.recordRow);
    }, { signal });
    for (const type of ['pointercancel', 'lostpointercapture']) capture.addEventListener(type, event => {
      if (event.pointerId === pointerId) cleanup();
    }, { signal });
    owner.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      cleanup();
    }, { signal, capture: true });
    capture.setPointerCapture(pointerId);
  }
  function keyboard(event) {
    if (!event.target.matches('[data-record-order-drag]') || !canReorder?.() || event.isComposing || !['ArrowUp','ArrowDown'].includes(event.key)) return;
    const source = event.target.closest('[data-record-row]'), down = event.key === 'ArrowDown';
    const rows = [...source.closest('.sd-grid').querySelectorAll('[data-record-row]')]
      .filter(row => row.dataset.recordOrderGroup === source.dataset.recordOrderGroup && row.dataset.recordOrderParent === source.dataset.recordOrderParent);
    const target = rows[rows.indexOf(source) + (down ? 1 : -1)];
    if (!target) return;
    event.preventDefault();
    reorder(source.dataset.recordRow, target.dataset.recordRow, down ? 'after' : 'before');
  }
  editor.addEventListener('pointerdown', start);
  editor.addEventListener('keydown', keyboard);
  return { cancel, destroy() { cancel(); editor.removeEventListener('pointerdown', start); editor.removeEventListener('keydown', keyboard); } };
}
