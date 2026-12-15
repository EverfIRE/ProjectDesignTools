import {
  normalizeSmartSignature, SMART_SIGNATURE_FORMAT, SMART_SIGNATURE_HEIGHT, SMART_SIGNATURE_MAX_POINTS,
  SMART_SIGNATURE_MAX_STROKES, SMART_SIGNATURE_WIDTH,
} from './core/smart-document-signature.js';

const maxTemplates = 16;
const signatureSize = `${SMART_SIGNATURE_WIDTH} ${SMART_SIGNATURE_HEIGHT}`;

function thumbnail(value) {
  const paths = value.strokes.map(stroke => stroke.length === 1
    ? `<circle cx="${stroke[0][0]}" cy="${stroke[0][1]}" r="3.5"/>`
    : `<path d="${stroke.map(([x, y], index) => `${index ? 'L' : 'M'}${x} ${y}`).join('')}"/>`).join('');
  return `<svg class="sd-signature-ink" viewBox="0 0 ${signatureSize}" role="img" aria-label="已签名">${paths}</svg>`;
}

export function smartSignaturePreview(value, editable) {
  const signature = normalizeSmartSignature(value);
  const open = editable ? `<button type="button" data-signature-open data-write>${signature ? '重新签名' : '请签名'}</button>` : '';
  if (!signature) return open;
  return `${thumbnail(signature)}<span class="sd-signature-actions"><button type="button" data-signature-download aria-label="下载签名" title="下载签名">↓</button>${editable ? '<button type="button" data-signature-remove data-write aria-label="删除签名" title="删除签名">×</button>' : ''}${open}</span>`;
}

function paint(canvas, strokes, background = false) {
  const context = canvas.getContext('2d');
  context.clearRect(0, 0, canvas.width, canvas.height);
  if (background) { context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height); }
  context.strokeStyle = context.fillStyle = '#202733';
  context.lineWidth = 7; context.lineJoin = context.lineCap = 'round';
  for (const [first, ...points] of strokes) {
    context.beginPath();
    if (!points.length) { context.arc(...first, 3.5, 0, Math.PI * 2); context.fill(); continue; }
    context.moveTo(...first);
    for (const point of points) context.lineTo(...point);
    context.stroke();
  }
}

export function bindSmartSignatureControls(host, { libraryKey, canEdit = () => false, onError = () => {} } = {}) {
  const owner = host.ownerDocument, win = owner.defaultView;
  let library = [], active, disposed = false;
  if (libraryKey) {
    try {
      const saved = JSON.parse(win.localStorage.getItem(libraryKey) || '[]');
      if (Array.isArray(saved)) library = saved.slice(0, maxTemplates).map(value => normalizeSmartSignature(value)).filter(Boolean);
    } catch { /* Session-local library remains usable when browser storage is unavailable. */ }
  }

  function saveLibrary() {
    if (libraryKey) {
      try { win.localStorage.setItem(libraryKey, JSON.stringify(library)); }
      catch { /* The current editor can still reuse the saved strokes. */ }
    }
  }

  function writtenValue(cell) {
    const raw = cell.querySelector('[data-signature-value]').value;
    return normalizeSmartSignature(raw ? JSON.parse(raw) : null);
  }

  function apply(cell, value) {
    const input = cell.querySelector('[data-signature-value]');
    input.value = value ? JSON.stringify(value) : '';
    cell.querySelector('[data-signature-preview]').innerHTML = smartSignaturePreview(value, true);
    input.dispatchEvent(new win.Event('input', { bubbles: true }));
    cell.querySelector('[data-signature-open]')?.focus({ preventScroll: true });
  }

  function download(cell) {
    const value = writtenValue(cell);
    if (!value) return;
    const canvas = owner.createElement('canvas');
    canvas.width = SMART_SIGNATURE_WIDTH; canvas.height = SMART_SIGNATURE_HEIGHT;
    paint(canvas, value.strokes, true);
    canvas.toBlob(blob => {
      if (disposed || !cell.isConnected) return;
      if (!blob) { onError(new Error('无法导出签名')); return; }
      const link = owner.createElement('a'), url = win.URL.createObjectURL(blob);
      link.href = url; link.download = '签名.png'; link.click();
      win.setTimeout(() => win.URL.revokeObjectURL(url), 0);
    }, 'image/png');
  }

  function close() {
    if (!active) return;
    const { dialog, trigger } = active;
    active = undefined;
    dialog.close(); dialog.remove();
    if (trigger.isConnected) trigger.focus({ preventScroll: true });
  }

  function open(trigger, cell) {
    if (active || !canEdit()) return;
    const dialog = owner.createElement('dialog');
    dialog.className = 'sd-signature-dialog';
    dialog.setAttribute('aria-label', '我的签名');
    dialog.innerHTML = `<header><h3>我的签名</h3><button type="button" data-signature-cancel aria-label="关闭签名">×</button></header>
      <section data-signature-library></section>
      <section data-signature-drawing hidden><canvas data-signature-canvas width="${SMART_SIGNATURE_WIDTH}" height="${SMART_SIGNATURE_HEIGHT}" aria-label="签名画板"></canvas>
        <footer><button type="button" data-signature-back>返回</button><button type="button" data-signature-clear>清除</button><button type="button" class="sd-primary" data-signature-save-template>保存签名</button></footer></section>
      <p class="sd-error" role="alert" data-signature-error></p>`;
    const list = dialog.querySelector('[data-signature-library]'), pane = dialog.querySelector('[data-signature-drawing]');
    const canvas = dialog.querySelector('canvas'), error = dialog.querySelector('[data-signature-error]');
    let strokes = [], points = 0, pointer;

    function showLibrary() {
      pane.hidden = true; list.hidden = false;
      list.innerHTML = `<button type="button" data-signature-start>＋ 添加新签名</button>${library.map((value, index) =>
        `<div class="sd-signature-template"><button type="button" data-signature-select="${index}" aria-label="使用签名 ${index + 1}">${thumbnail(value)}</button><button type="button" data-signature-delete-template="${index}" aria-label="移除常用签名 ${index + 1}" title="移除常用签名">×</button></div>`).join('')}`;
    }
    function clear() { strokes = []; points = 0; pointer = undefined; error.textContent = ''; paint(canvas, strokes); }
    function point(event) {
      const bounds = canvas.getBoundingClientRect();
      const x = Math.round((event.clientX - bounds.left) * canvas.width / bounds.width);
      const y = Math.round((event.clientY - bounds.top) * canvas.height / bounds.height);
      return [Math.max(0, Math.min(canvas.width, x)), Math.max(0, Math.min(canvas.height, y))];
    }
    canvas.addEventListener('pointerdown', event => {
      if (!canEdit() || pointer !== undefined || event.button !== 0 || !canvas.clientWidth) return;
      event.preventDefault();
      if (points >= SMART_SIGNATURE_MAX_POINTS || strokes.length >= SMART_SIGNATURE_MAX_STROKES) {
        error.textContent = '签名笔迹已达上限，可保存或清除后重写'; return;
      }
      pointer = event.pointerId;
      canvas.setPointerCapture(pointer);
      strokes.push([point(event)]); points++; paint(canvas, strokes);
    });
    canvas.addEventListener('pointermove', event => {
      if (!canEdit() || pointer !== event.pointerId || points >= SMART_SIGNATURE_MAX_POINTS) return;
      const stroke = strokes.at(-1), [x, y] = point(event), [lastX, lastY] = stroke.at(-1);
      if (Math.abs(x - lastX) + Math.abs(y - lastY) < 3) return;
      stroke.push([x, y]); points++; paint(canvas, strokes);
    });
    canvas.addEventListener('lostpointercapture', () => { pointer = undefined; });
    dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
    dialog.addEventListener('keydown', event => event.stopPropagation());
    dialog.addEventListener('click', event => {
      const button = event.target.closest('button');
      if (!button) return;
      if (button.hasAttribute('data-signature-cancel') || !canEdit() || !cell.isConnected) { close(); return; }
      if (button.hasAttribute('data-signature-start')) {
        clear(); list.hidden = true; pane.hidden = false; return;
      }
      if (button.hasAttribute('data-signature-back')) { clear(); showLibrary(); return; }
      if (button.hasAttribute('data-signature-clear')) { clear(); return; }
      if (button.hasAttribute('data-signature-save-template')) {
        if (!strokes.length) { error.textContent = '请先在画板上签名'; return; }
        if (library.length >= maxTemplates) { error.textContent = '常用签名已满，请先移除不再使用的签名'; return; }
        library.push(normalizeSmartSignature({ format: SMART_SIGNATURE_FORMAT, strokes }));
        saveLibrary(); clear(); showLibrary(); return;
      }
      if (button.dataset.signatureDeleteTemplate !== undefined) {
        library.splice(Number(button.dataset.signatureDeleteTemplate), 1); saveLibrary(); showLibrary(); return;
      }
      const value = library[Number(button.dataset.signatureSelect)];
      if (value) { close(); apply(cell, value); }
    });
    showLibrary();
    (trigger.closest('dialog[open]') ?? host).append(dialog);
    active = { dialog, trigger }; dialog.showModal();
  }

  function click(event) {
    const cell = event.target.closest('[data-smart-signature]');
    if (!cell) return;
    try {
      if (event.target.closest('[data-signature-download]')) { download(cell); return; }
      if (!canEdit()) return;
      const trigger = event.target.closest('[data-signature-open]');
      if (trigger && !trigger.disabled) open(trigger, cell);
      if (event.target.closest('[data-signature-remove]:not(:disabled)')) apply(cell, null);
    } catch (error) { onError(error); }
  }
  host.addEventListener('click', click);
  return { close, destroy() { disposed = true; close(); host.removeEventListener('click', click); } };
}
