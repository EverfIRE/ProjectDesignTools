export function showFieldPickerPopup(popup, trigger, maxHeight, mode = 'manual') {
  popup.hidden = false;
  if (!popup.showPopover) return;
  const win = trigger.ownerDocument.defaultView, bounds = trigger.getBoundingClientRect(), margin = 8, gap = 3;
  const viewport = win.visualViewport;
  const left = (viewport?.offsetLeft ?? 0) + margin, top = (viewport?.offsetTop ?? 0) + margin;
  const right = left + (viewport?.width ?? win.innerWidth) - margin * 2;
  const bottom = top + (viewport?.height ?? win.innerHeight) - margin * 2;
  const below = bottom - bounds.bottom - gap, above = bounds.top - top - gap;
  popup.setAttribute('popover', mode);
  const width = Math.min(bounds.width, right - left);
  popup.style.width = `${width}px`;
  popup.style.left = `${Math.max(left, Math.min(bounds.left, right - width))}px`;
  popup.style.maxHeight = `${Math.min(maxHeight, Math.max(0, above, below))}px`;
  if (!popup.matches(':popover-open')) popup.showPopover(mode === 'auto' ? { source: trigger } : undefined);
  const height = popup.offsetHeight;
  const y = below < height && above > below ? bounds.top - height - gap : bounds.bottom + gap;
  popup.style.top = `${Math.max(top, Math.min(y, bottom - height))}px`;
}
