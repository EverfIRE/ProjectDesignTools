export function previewDisplayTools(attribute, resetTitle, { fullscreen = true, extra = '', fitToggle = false } = {}) {
  return `<div class="sd-attachment-preview-tools" ${attribute} role="group" aria-label="预览显示" hidden>
    <button type="button" data-attachment-zoom-out aria-label="缩小" title="${fitToggle ? '缩小（-）' : '缩小'}">−</button>
    <output data-attachment-zoom-value aria-label="缩放比例" aria-live="polite"></output>
    <button type="button" data-attachment-zoom-in aria-label="放大" title="${fitToggle ? '放大（+ 或 =）' : '放大'}">＋</button>
    <button type="button" data-attachment-zoom-reset title="${resetTitle}"${fitToggle ? ' aria-keyshortcuts="0" disabled' : ''}>${fitToggle ? '适应窗口' : '重置'}</button>
    ${fullscreen ? '<button type="button" data-attachment-fullscreen aria-pressed="false">全屏</button>' : ''}
    ${extra}
  </div>`;
}

export function previewZoomDisplay(tools, { fitToggle = false } = {}) {
  const zoomIn = tools.querySelector('[data-attachment-zoom-in]');
  const zoomOut = tools.querySelector('[data-attachment-zoom-out]');
  const reset = tools.querySelector('[data-attachment-zoom-reset]');
  const value = tools.querySelector('[data-attachment-zoom-value]');
  function updateZoom({ percent, canZoomIn, canZoomOut, sizeAction }) {
    const focused = tools.ownerDocument.activeElement;
    zoomIn.disabled = !canZoomIn;
    zoomOut.disabled = !canZoomOut;
    if (fitToggle) {
      reset.disabled = !sizeAction;
      reset.textContent = sizeAction === 'actual' ? '实际大小' : '适应窗口';
      reset.title = reset.textContent + '（0）';
    } else reset.disabled = percent === 100;
    value.textContent = `${percent}%`;
    if (focused === zoomIn && zoomIn.disabled) zoomOut.focus({ preventScroll: true });
    if (focused === zoomOut && zoomOut.disabled || focused === reset && reset.disabled) zoomIn.focus({ preventScroll: true });
  }
  return updateZoom;
}

const minimumPercent = 50;
const maximumPercent = 200;
const fitPercent = 100;
const stepPercent = 25;

export function bindPreviewZoom(rescale, { canRead = () => true, onChange = () => {} } = {}) {
  let percent = fitPercent, disposed = false;
  function getState() {
    return { percent, canZoomIn:percent < maximumPercent, canZoomOut:percent > minimumPercent };
  }
  function setPercent(next) {
    if (disposed || next === percent || !canRead()) return false;
    rescale(next / 100, percent / 100);
    percent = next;
    onChange(getState());
    return true;
  }
  onChange(getState());
  return {
    getState,
    zoomByStep(direction) {
      if (direction !== -1 && direction !== 1) return false;
      return setPercent(Math.max(minimumPercent, Math.min(maximumPercent, percent + direction * stepPercent)));
    },
    reset:() => setPercent(fitPercent),
    dispose() { disposed = true; },
  };
}

/** Scale the preview's layout box so enlarged pages remain scrollable. */
export function bindDocumentPreviewZoom(frame, viewport, { canRead = () => true, position = () => {}, onChange = () => {} } = {}) {
  const win = viewport.ownerDocument.defaultView;
  const originalWidth = frame.style.width, originalZoom = frame.style.zoom;

  function fitWidth() {
    const { paddingLeft, paddingRight } = win.getComputedStyle(viewport);
    const width = viewport.clientWidth - (parseFloat(paddingLeft) || 0) - (parseFloat(paddingRight) || 0);
    if (width > 0 && frame.style.width !== `${width}px`) frame.style.width = `${width}px`;
  }

  function viewportCenter() {
    const rect = viewport.getBoundingClientRect();
    return { x:rect.left + viewport.clientLeft + viewport.clientWidth / 2,
      y:rect.top + viewport.clientTop + viewport.clientHeight / 2 };
  }

  function scaleFrame(scale, previousScale) {
    fitWidth();
    const previousCenter = viewportCenter(), before = frame.getBoundingClientRect();
    const x = (previousCenter.x - before.left) / previousScale;
    const y = (previousCenter.y - before.top) / previousScale;
    frame.style.zoom = String(scale);
    position();
    fitWidth();
    const center = viewportCenter(), after = frame.getBoundingClientRect();
    viewport.scrollTo({ left:viewport.scrollLeft + after.left + x * scale - center.x,
      top:viewport.scrollTop + after.top + y * scale - center.y, behavior:'instant' });
  }

  frame.style.zoom = '1';
  fitWidth();
  const observer = new win.ResizeObserver(fitWidth);
  observer.observe(viewport);
  const zoom = bindPreviewZoom(scaleFrame, { canRead, onChange });
  let disposed = false;

  return {
    ...zoom,
    dispose() {
      if (disposed) return;
      disposed = true;
      zoom.dispose();
      observer.disconnect();
      frame.style.width = originalWidth;
      frame.style.zoom = originalZoom;
    },
  };
}

const imageZoomStep = 1.1;
const imageZoomMaximum = 5;

export function bindAttachmentImageZoom(stage, viewport, image, { isSideways, canRead, position, onChange, interactive = false }) {
  let mode = 'auto', manualScale, scale = 1;
  let drag;
  const maximum = interactive ? 8 : imageZoomMaximum;
  const step = interactive ? 1.25 : imageZoomStep;
  const win = viewport.ownerDocument.defaultView;
  const events = new win.AbortController();
  const listener = { signal:events.signal };

  function dimensions() {
    if (!image.complete || !image.naturalWidth || !image.naturalHeight) return;
    const sideways = isSideways();
    const width = sideways ? image.naturalHeight : image.naturalWidth;
    const height = sideways ? image.naturalWidth : image.naturalHeight;
    const bounds = viewport.getBoundingClientRect();
    const fit = Math.min(bounds.width / width, bounds.height / height);
    if (fit > 0) return { width, height, fit, minimum: Math.min(fit, 1) };
  }

  function nextSize({ fit }) {
    return mode === 'actual' || (mode === 'auto' && fit >= 1) ? 'fit' : 'actual';
  }

  function refresh(center = false, pointer) {
    if (!canRead()) return;
    const size = dimensions();
    if (!size) {
      onChange({ percent: 100, canZoomIn: false, canZoomOut: false });
      return;
    }
    const rect = pointer && viewport.getBoundingClientRect();
    const anchorX = pointer ? pointer.clientX - rect.left - viewport.clientLeft : viewport.clientWidth / 2;
    const anchorY = pointer ? pointer.clientY - rect.top - viewport.clientTop : viewport.clientHeight / 2;
    const x = center ? 0 : (viewport.scrollLeft + anchorX - stage.offsetWidth / 2) / scale;
    const y = center ? 0 : (viewport.scrollTop + anchorY - stage.offsetHeight / 2) / scale;
    const fitted = mode === 'fit' ? size.fit : mode === 'actual' ? 1 : size.minimum;
    scale = manualScale === undefined ? fitted : Math.max(size.minimum, manualScale);
    stage.style.setProperty('--sd-preview-image-width', size.width * scale + 'px');
    stage.style.setProperty('--sd-preview-image-height', size.height * scale + 'px');
    stage.style.setProperty('--sd-preview-image-content-width', image.naturalWidth * scale + 'px');
    viewport.scrollTo({
      left: stage.offsetWidth / 2 + x * scale - (pointer ? anchorX : viewport.clientWidth / 2),
      top: stage.offsetHeight / 2 + y * scale - (pointer ? anchorY : viewport.clientHeight / 2),
      behavior: 'instant',
    });
    image.toggleAttribute('data-image-pannable', viewport.scrollWidth > viewport.clientWidth || viewport.scrollHeight > viewport.clientHeight);
    onChange({
      percent: Math.round(scale * 100), sizeAction: nextSize(size),
      canZoomIn: scale < maximum, canZoomOut: scale > size.minimum,
    });
  }

  function zoomTo(target, pointer) {
    const size = dimensions();
    if (!size || !canRead()) return;
    const next = target > scale ? Math.max(scale, Math.min(maximum, target)) : Math.max(size.minimum, target);
    if (next === scale) return;
    manualScale = next;
    refresh(false, pointer);
    position();
  }

  image.addEventListener('wheel', event => {
    if (!event.deltaY || (event.ctrlKey && !interactive) || event.metaKey || event.shiftKey || !canRead()) return;
    event.preventDefault();
    const unit = event.deltaMode === win.WheelEvent.DOM_DELTA_LINE ? 16
      : event.deltaMode === win.WheelEvent.DOM_DELTA_PAGE ? viewport.clientHeight : 1;
    const sensitivity = interactive ? (event.ctrlKey ? 100 : 550) : 1000;
    zoomTo(scale * Math.exp(-event.deltaY * unit / sensitivity), event);
  }, { ...listener, passive:false });

  image.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.pointerType !== 'mouse' || event.button !== 0 || !canRead()
      || !image.hasAttribute('data-image-pannable')) return;
    event.preventDefault();
    viewport.focus({ preventScroll:true });
    image.setPointerCapture(event.pointerId);
    drag = { id:event.pointerId, x:event.clientX, y:event.clientY, left:viewport.scrollLeft, top:viewport.scrollTop };
    image.setAttribute('data-image-dragging', '');
  }, listener);

  image.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId || !canRead()) return;
    viewport.scrollTo({ left:drag.left + drag.x - event.clientX, top:drag.top + drag.y - event.clientY, behavior:'instant' });
  }, listener);

  function finishDrag(event) {
    if (!drag || event && event.pointerId !== drag.id) return;
    const { id } = drag;
    drag = undefined;
    image.removeAttribute('data-image-dragging');
    if (image.hasPointerCapture(id)) image.releasePointerCapture(id);
  }
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) image.addEventListener(type, finishDrag, listener);

  function setSize(next) {
    if (!dimensions() || !canRead()) return;
    mode = next;
    manualScale = undefined;
    refresh(true);
    position();
  }
  if (interactive) {
    image.addEventListener('dblclick', event => {
      const size = dimensions();
      if (!size || !canRead()) return;
      event.preventDefault();
      if (scale > size.minimum) setSize('auto');
      else zoomTo(Math.max(1, size.minimum * 2), event);
    }, listener);
    // Keep the content under the midpoint of a two-finger gesture in view.
    const touches = new Map();
    const gesture = () => {
      const [a, b = a] = touches.values();
      return { clientX:(a.x+b.x)/2, clientY:(a.y+b.y)/2, distance:Math.hypot(a.x-b.x, a.y-b.y) };
    };
    image.addEventListener('pointerdown', event => {
      if (event.pointerType === 'mouse' || touches.size >= 2 || !canRead()) return;
      image.setPointerCapture(event.pointerId);
      touches.set(event.pointerId, {x:event.clientX, y:event.clientY});
    }, listener);
    image.addEventListener('pointermove', event => {
      if (!touches.has(event.pointerId) || !canRead()) return;
      const before = gesture();
      touches.set(event.pointerId, {x:event.clientX, y:event.clientY});
      const after = gesture();
      if (before.distance && after.distance) zoomTo(scale * after.distance / before.distance, before);
      viewport.scrollBy({left:before.clientX-after.clientX, top:before.clientY-after.clientY, behavior:'instant'});
    }, listener);
    for (const name of ['pointerup','pointercancel','lostpointercapture']) {
      image.addEventListener(name, event => touches.delete(event.pointerId), listener);
    }
  }

  const observer = new win.ResizeObserver(() => refresh());
  observer.observe(viewport);
  refresh(true);

  return {
    refresh,
    fit: () => setSize('auto'),
    actual: () => setSize('actual'),
    toggleSize() {
      const size = dimensions();
      if (size) setSize(nextSize(size));
    },
    zoomByStep(direction) {
      if (direction === 1) zoomTo(scale * step);
      else if (direction === -1) zoomTo(scale / step);
    },
    dispose() {
      events.abort();
      observer.disconnect();
      finishDrag();
    },
  };
}
