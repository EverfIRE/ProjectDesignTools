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
