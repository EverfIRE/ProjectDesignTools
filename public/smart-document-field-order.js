export const fieldRowSelector = '[data-managed-field], [data-managed-field-group]';

export function bindSmartFieldOrder(form, { canMove, onMove, moveLayout }) {
  const list = form.querySelector('.sd-field-list');
  const status = form.querySelector('[data-field-order-status]');
  const owner = form.ownerDocument, win = owner.defaultView;
  const listeners = new win.AbortController(), { signal } = listeners;
  const rows = () => [...list.querySelectorAll(fieldRowSelector)];
  const visible = () => rows().filter(row => !row.hidden);
  let cancelPointer;
  const cancel = () => cancelPointer?.();

  function refreshButtons() {
    const shown = visible();
    shown.forEach((row, index) => {
      const grip = row.querySelector('[data-field-drag]');
      const up = row.querySelector('[data-action=field-up]');
      const down = row.querySelector('[data-action=field-down]');
      if (grip) grip.disabled = shown.length < 2;
      if (up) up.disabled = index === 0;
      if (down) down.disabled = index === shown.length - 1;
    });
  }

  function move(source, target, placement, control) {
    if (!target || source === target || !canMove()) return;
    const groupedMove = moveLayout?.(source, target, placement);
    if (groupedMove !== undefined) {
      if (groupedMove) status.textContent = `${source.querySelector('[data-field-name]').textContent}的位置已更新`;
      return;
    }
    const shown = visible();
    const remaining = shown.filter(row => row !== source);
    remaining.splice(remaining.indexOf(target) + Number(placement === 'after'), 0, source);
    if (shown.every((row, index) => row === remaining[index])) return;
    let index = 0, next = list.firstElementChild;
    // Search-hidden rows keep their positions while visible rows move through the visible slots.
    const order = rows().map(row => row.hidden ? row : remaining[index++]);
    for (const row of order) {
      if (row === next) next = next.nextElementSibling;
      else list.insertBefore(row, next);
    }
    refreshButtons();
    (control.disabled ? source.querySelector('[data-field-drag]') : control).focus({ preventScroll: true });
    status.textContent = `${source.querySelector('[data-field-name]').textContent}已移动到第 ${order.indexOf(source) + 1} 位`;
    onMove();
  }

  function moveAdjacent(control, down) {
    cancel();
    const row = control.closest(fieldRowSelector);
    const shown = row.dataset.managedFieldGroup ? visible().filter(item => !item.dataset.fieldGroupId) : visible();
    move(row, shown[shown.indexOf(row) + (down ? 1 : -1)], down ? 'after' : 'before', control);
  }

  function refresh() {
    cancel();
    const text = form.querySelector('[data-field-search]').value.toLocaleLowerCase();
    const matches = row => row.querySelector('[data-field-name]').textContent.toLocaleLowerCase().includes(text);
    const items = rows(), groups = items.filter(row => row.dataset.managedFieldGroup);
    const matchingGroups = new Set(groups.filter(matches).map(row => row.dataset.managedFieldGroup));
    for (const row of items) {
      const { managedFieldGroup, fieldGroupId } = row.dataset;
      if (managedFieldGroup) row.hidden = !matches(row) && !items.some(member => member.dataset.fieldGroupId === managedFieldGroup && matches(member));
      else row.hidden = (!text && row.hasAttribute('data-field-group-collapsed')) || (!matches(row) && !matchingGroups.has(fieldGroupId));
    }
    refreshButtons();
  }
  form.addEventListener('input', event => {
    if (event.target.matches('[data-field-search]') && canMove()) refresh();
  }, { signal });
  list.addEventListener('click', event => {
    const control = event.target.closest('[data-action=field-up], [data-action=field-down]');
    if (!control || control.disabled) return;
    event.stopPropagation();
    moveAdjacent(control, control.dataset.action === 'field-down');
  }, { signal });
  list.addEventListener('keydown', event => {
    if (!event.target.matches('[data-field-drag]') || event.isComposing || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    moveAdjacent(event.target, event.key === 'ArrowDown');
  }, { signal });
  list.addEventListener('pointerdown', event => {
    const handle = event.target.closest('[data-field-drag]');
    if (!handle || handle.disabled || !event.isPrimary || event.button !== 0 || !canMove()) return;
    event.preventDefault();
    cancel();
    handle.focus({ preventScroll: true });
    const { pointerId, clientX, clientY } = event;
    const pointer = new win.AbortController();
    const source = handle.closest(fieldRowSelector);
    const lastRow = visible().at(-1);
    let target, preview, frame, x, y;

    function destination(x, y) {
      const row = owner.elementFromPoint(x, y)?.closest(fieldRowSelector);
      if (row?.parentElement !== list || row.hidden || row === source) return null;
      if (source.dataset.managedFieldGroup && row.dataset.fieldGroupId === source.dataset.managedFieldGroup) return null;
      const bounds = row.getBoundingClientRect();
      const fraction = (y - bounds.top) / bounds.height;
      const into = row.dataset.managedFieldGroup && !source.dataset.managedFieldGroup && fraction > .25 && fraction < .75;
      return { row, placement: into ? 'into' : fraction >= .5 ? 'after' : 'before' };
    }

    function scrollAndMark() {
      if (!canMove()) { cancel(); return; }
      target?.removeAttribute('data-field-drop');
      const mark = destination(x, y);
      target = mark?.row;
      if (target) target.dataset.fieldDrop = mark.placement;
      const bounds = list.getBoundingClientRect(), panelBody = list.parentElement.getBoundingClientRect();
      const previewBottom = Math.min(y + 4 + preview.offsetHeight, lastRow.getBoundingClientRect().bottom);
      preview.style.top = `${Math.max(0, previewBottom - preview.offsetHeight - bounds.top + list.scrollTop)}px`;
      if (x < bounds.left || x > bounds.right) return;
      const top = Math.max(bounds.top, panelBody.top), bottom = Math.min(bounds.bottom, panelBody.bottom);
      const speed = y >= top && y < top + 24 ? -8 : y <= bottom && y > bottom - 24 ? 8 : 0;
      if (speed) {
        const previous = list.scrollTop;
        list.scrollTop += speed;
        if (previous !== list.scrollTop) frame = win.requestAnimationFrame(scrollAndMark);
      }
    }

    function cleanup() {
      pointer.abort();
      win.cancelAnimationFrame(frame);
      target?.removeAttribute('data-field-drop');
      source.removeAttribute('data-field-dragging');
      preview?.remove();
      cancelPointer = undefined;
      if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
    }

    cancelPointer = cleanup;
    const drag = { signal: pointer.signal };
    handle.addEventListener('pointermove', event => {
      if (event.pointerId !== pointerId) return;
      x = event.clientX; y = event.clientY;
      if (!preview) {
        if (Math.hypot(x - clientX, y - clientY) < 5) return;
        source.setAttribute('data-field-dragging', '');
        preview = owner.createElement('div');
        preview.className = 'sd-field-drag-preview';
        preview.setAttribute('aria-hidden', 'true');
        preview.textContent = `⠿ ${source.querySelector('[data-field-name]').textContent}`;
        list.append(preview);
      }
      win.cancelAnimationFrame(frame);
      scrollAndMark();
    }, drag);
    handle.addEventListener('pointerup', event => {
      if (event.pointerId !== pointerId) return;
      const drop = preview && canMove() ? destination(event.clientX, event.clientY) : null;
      cleanup();
      if (drop) move(source, drop.row, drop.placement, handle);
    }, drag);
    for (const type of ['pointercancel', 'lostpointercapture']) handle.addEventListener(type, event => {
      if (event.pointerId === pointerId) cleanup();
    }, drag);
    owner.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      cleanup();
    }, { ...drag, capture: true });
    handle.setPointerCapture(pointerId);
  }, { signal });

  return { cancel, refresh, destroy() { cancel(); listeners.abort(); } };
}

// Keep a short click on the title available for editing the field. Capture
// only after the pointer moves horizontally so menus and selection still work.
export function bindSmartColumnOrder(editor, { canMove, onMove, onEnd }) {
  const owner = editor.ownerDocument, win = owner.defaultView;
  let cancelPointer;
  editor.addEventListener('pointerdown', event => {
    const source = event.target.closest('th[data-move-column]');
    if (!source || !event.isPrimary || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey ||
        event.target.closest('[data-resize-field],[data-action=field-menu],[data-field-description]') || !canMove()) return;
    cancelPointer?.();
    const grid = source.closest('[data-smart-grid]');
    const { pointerId, clientX } = event;
    const controller = new win.AbortController();
    const listen = { signal:controller.signal, capture:true };
    let marker, frame, x, y, moving = false;
    function destination() {
      const hit = owner.elementFromPoint(x,y)?.closest('thead th[data-field-id],thead th[data-grid-field-group]');
      if (!hit || hit === source || !grid.contains(hit)) return;
      const bounds = hit.getBoundingClientRect();
      // Dropping on the middle of a neighbouring title swaps the columns.
      const offset = (x-bounds.left)/bounds.width;
      const before = Math.abs(offset-.5) < .08 ? x < clientX : offset < .5;
      const position = before ? 'before' : 'after';
      return { hit, position };
    }
    function preview() {
      if (!canMove() || !source.isConnected) { cancelPointer(); return; }
      marker?.removeAttribute('data-column-drop');
      const drop = destination();
      marker = drop?.hit;
      if (marker) marker.dataset.columnDrop = drop.position;
      const bounds = grid.getBoundingClientRect();
      if (y < bounds.top || y > bounds.bottom || x < bounds.left || x > bounds.right) return;
      const speed = x > bounds.right-36 ? 12 : x < bounds.left+90 ? -12 : 0;
      if (speed) {
        const previous = grid.scrollLeft;
        grid.scrollLeft += speed;
        if (grid.scrollLeft !== previous) frame = win.requestAnimationFrame(preview);
      }
    }
    function cleanup() {
      controller.abort();
      win.cancelAnimationFrame(frame);
      marker?.removeAttribute('data-column-drop');
      source.removeAttribute('data-column-moving');
      if (source.hasPointerCapture(pointerId)) source.releasePointerCapture(pointerId);
      cancelPointer = undefined;
      onEnd();
    }
    cancelPointer = cleanup;
    win.addEventListener('pointermove', e => {
      if (e.pointerId !== pointerId) return;
      x = e.clientX; y = e.clientY;
      if (!moving) {
        if (Math.abs(x-clientX) < 6) return;
        moving = true;
        source.setPointerCapture(pointerId);
        source.setAttribute('data-column-moving','');
      }
      win.cancelAnimationFrame(frame);
      preview();
    },listen);
    win.addEventListener('pointerup', e => {
      if (e.pointerId !== pointerId) return;
      x = e.clientX; y = e.clientY;
      const drop = moving && canMove() && destination();
      cleanup();
      if (!drop) return;
      const { fieldId, gridFieldGroup:groupId } = drop.hit.dataset;
      onMove(source.dataset.fieldId, {fieldId,groupId}, drop.position);
    },listen);
    win.addEventListener('pointercancel',e=>{if (e.pointerId === pointerId) cleanup();},listen);
    source.addEventListener('lostpointercapture',e=>{
      if (e.target === source && e.pointerId === pointerId) cleanup();
    },listen);
    win.addEventListener('blur',cleanup,{signal:controller.signal});
    owner.addEventListener('keydown', e=>{
      if (e.key !== 'Escape' || e.isComposing) return;
      e.preventDefault(); e.stopPropagation(); cleanup();
    },listen);
  });
  return { cancel:()=>cancelPointer?.(), active:()=>!!cancelPointer };
}
