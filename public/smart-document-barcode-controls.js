import { parseSmartInput } from './smart-document-editor-state.js';
import { controlValue } from './smart-document-render.js';

const loadBarcodeCodec = () => import('./vendor/zxing/zxing.js').catch(() => {
  throw Error('无法加载本地条码组件，请刷新后重试');
});
const imageLimit = 20 * 1024 * 1024;
const stopStream = stream => stream?.getTracks().forEach(track => track.stop());

async function createBarcodeDecoder(canvas) {
  const { BinaryBitmap, DecodeHintType, HybridBinarizer, MultiFormatReader, RGBLuminanceSource } = await loadBarcodeCodec();
  const reader = new MultiFormatReader();
  const context = canvas.getContext('2d', { willReadFrequently: true });
  reader.setHints(new Map([[DecodeHintType.TRY_HARDER, true]]));
  return (source, width, height) => {
    const scale = Math.min(1, 1600 / Math.max(width, height));
    const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    context.fillStyle = '#fff';
    context.fillRect(0, 0, w, h);
    context.drawImage(source, 0, 0, w, h);
    const pixels = context.getImageData(0, 0, w, h).data;
    const luminance = new Uint8ClampedArray(w * h);
    for (let i = 0, offset = 0; i < luminance.length; i++, offset += 4) {
      luminance[i] = (pixels[offset] + 2 * pixels[offset + 1] + pixels[offset + 2]) >> 2;
    }
    const bitmap = new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(luminance, w, h)));
    try { return reader.decodeWithState(bitmap).getText(); }
    catch { return ''; }
  };
}

async function drawQrCode(canvas, value) {
  const { BarcodeFormat, EncodeHintType, QRCodeWriter } = await loadBarcodeCodec();
  const hints = new Map([[EncodeHintType.CHARACTER_SET, 'UTF-8']]);
  const matrix = new QRCodeWriter().encode(value, BarcodeFormat.QR_CODE, 320, 320, hints);
  canvas.width = matrix.getWidth();
  canvas.height = matrix.getHeight();
  const context = canvas.getContext('2d');
  const pixels = context.createImageData(canvas.width, canvas.height);
  pixels.data.fill(255);
  for (let y = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++) {
      if (!matrix.get(x, y)) continue;
      const i = (y * canvas.width + x) * 4;
      pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = 0;
    }
  }
  context.putImageData(pixels, 0, 0);
}

export function bindSmartBarcodeControls(editor, { canEdit }) {
  const owner = editor.ownerDocument, win = owner.defaultView;
  const listeners = new win.AbortController();
  const mobile = () => win.navigator.userAgentData?.mobile === true || /Android|iPhone|iPad|iPod|Mobile/i.test(win.navigator.userAgent)
    || (win.navigator.platform === 'MacIntel' && win.navigator.maxTouchPoints > 1);
  const hasCameraAccess = () => win.isSecureContext && Boolean(win.navigator.mediaDevices?.getUserMedia);
  let session;

  function stopCamera(current) {
    win.clearTimeout(current.timer);
    stopStream(current.stream);
    if (current.video) {
      current.video.srcObject = null;
      current.video.hidden = true;
    }
    current.stream = null;
  }

  function dismiss(restoreFocus = false) {
    if (!session) return;
    const current = session;
    session = undefined;
    stopCamera(current);
    current.dialog.close();
    current.dialog.remove();
    if (restoreFocus && editor.contains(current.trigger)) current.trigger.focus({ preventScroll: true });
  }

  function openDialog(trigger, input, scan, scanOnly) {
    dismiss();
    const dialog = owner.createElement('dialog');
    dialog.className = 'sd-barcode-dialog';
    dialog.setAttribute('aria-label', scan ? '扫码录入' : '生成二维码');
    const chooseImage = scanOnly ? '' : '<label class="sd-barcode-image-button">选择条码图片<input type="file" data-barcode-image accept="image/*"></label>';
    const body = scan
      ? `<div class="sd-barcode-dialog-actions"><button type="button" data-barcode-camera>开启相机</button>${chooseImage}</div>
         <video autoplay muted playsinline hidden></video>`
      : '<div data-barcode-qr hidden><canvas aria-label="生成的二维码" role="img"></canvas><a download="二维码.png">下载 PNG</a></div>';
    dialog.innerHTML = `<header><strong>${scan ? '扫码录入' : '生成二维码'}</strong><button type="button" data-barcode-dialog-close aria-label="关闭">×</button></header>
      ${body}<p data-barcode-status role="status" aria-live="polite"></p>`;
    editor.append(dialog);
    const current = { trigger, input, dialog, scanOnly, status: dialog.querySelector('[data-barcode-status]'), video: dialog.querySelector('video'), attempt: 0 };
    session = current;
    dialog.addEventListener('cancel', event => { event.preventDefault(); dismiss(true); });
    dialog.addEventListener('keydown', event => { if (event.key === 'Escape') event.stopPropagation(); });
    dialog.querySelector('[data-barcode-dialog-close]').addEventListener('click', () => dismiss(true));
    dialog.showModal();
    return current;
  }

  function available(current) {
    return session === current && canEdit() && editor.contains(current.input);
  }

  function acceptScan(current, value) {
    if (!available(current)) return;
    const raw = { barcodeScan: value };
    parseSmartInput({ type: 'barcode' }, raw);
    current.input.value = value;
    current.input.dataset.barcodeData = JSON.stringify(raw);
    dismiss(true);
    current.input.dispatchEvent(new win.Event('input', { bubbles: true }));
    current.input.dispatchEvent(new win.Event('change', { bubbles: true }));
  }

  async function scanImage(current, input) {
    const file = input.files[0];
    if (!file || current.scanOnly || !available(current)) return;
    input.value = '';
    const attempt = ++current.attempt;
    stopCamera(current);
    let image;
    try {
      if (file.size > imageLimit) throw Error('请选择不超过 20 MB 的条码图片');
      current.status.textContent = '正在识别图片…';
      const decode = await createBarcodeDecoder(owner.createElement('canvas'));
      if (!available(current) || attempt !== current.attempt) return;
      image = await win.createImageBitmap(file);
      if (!available(current) || attempt !== current.attempt) return;
      const value = decode(image, image.width, image.height);
      if (!value) throw Error('未识别到条码，请选择清晰且完整的图片');
      acceptScan(current, value);
    } catch (error) {
      if (available(current) && attempt === current.attempt) {
        current.status.textContent = error.name === 'InvalidStateError' ? '无法读取此图片，请更换条码图片' : error.message;
      }
    } finally { image?.close(); }
  }

  async function scanCamera(current) {
    if (!available(current) || !hasCameraAccess() || (current.scanOnly && !mobile())) return;
    const attempt = ++current.attempt;
    stopCamera(current);
    const active = () => available(current) && attempt === current.attempt;
    try {
      current.status.textContent = '正在开启相机…';
      const stream = await win.navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      if (!active()) { stopStream(stream); return; }
      current.stream = stream;
      current.video.srcObject = stream;
      current.video.hidden = false;
      await current.video.play();
      const decode = await createBarcodeDecoder(owner.createElement('canvas'));
      if (!active()) return;
      current.status.textContent = '请将完整条码对准相机';
      const scanFrame = () => {
        if (!active()) return;
        try {
          const { videoWidth, videoHeight } = current.video;
          const value = videoWidth && videoHeight && decode(current.video, videoWidth, videoHeight);
          if (value) { acceptScan(current, value); return; }
        } catch (error) { current.status.textContent = error.message; stopCamera(current); return; }
        current.timer = win.setTimeout(scanFrame, 350);
      };
      scanFrame();
    } catch (error) {
      if (!active()) return;
      stopCamera(current);
      const reason = error.name === 'NotAllowedError' ? '相机权限未开启' : '无法开启相机';
      current.status.textContent = `${reason}${current.scanOnly ? '' : '，可以选择条码图片'}`;
    }
  }

  editor.addEventListener('input', event => {
    if (!event.target.matches('[data-barcode-value]')) return;
    const generate = event.target.closest('[data-barcode-control]').querySelector('[data-barcode-generate]');
    if (generate) generate.disabled = !event.target.value;
  }, { signal: listeners.signal });

  editor.addEventListener('click', async event => {
    const trigger = event.target.closest('[data-barcode-scan], [data-barcode-generate]');
    if (!trigger || trigger.disabled || !canEdit()) return;
    const control = trigger.closest('[data-barcode-control]');
    const input = control.querySelector('[data-barcode-value]');
    const scan = trigger.hasAttribute('data-barcode-scan');
    const scanOnly = control.hasAttribute('data-barcode-scan-only');
    const current = openDialog(trigger, input, scan, scanOnly);
    if (scan) {
      const camera = current.dialog.querySelector('[data-barcode-camera]');
      const requiresMobile = scanOnly && !mobile();
      camera.disabled = requiresMobile || !hasCameraAccess();
      if (requiresMobile) current.status.textContent = '此字段仅可通过移动端扫码录入';
      else if (camera.disabled) {
        const reason = win.isSecureContext ? '当前浏览器无法开启实时相机' : '实时相机需要 HTTPS 或本机地址';
        current.status.textContent = `${reason}${scanOnly ? '' : '，可以选择条码图片'}`;
      }
      camera.addEventListener('click', () => void scanCamera(current));
      current.dialog.querySelector('[data-barcode-image]')?.addEventListener('change', event => void scanImage(current, event.target));
      return;
    }
    const qr = current.dialog.querySelector('[data-barcode-qr]'), canvas = qr.querySelector('canvas');
    try {
      const value = parseSmartInput({ type: 'barcode' }, controlValue(input));
      if (!value) throw Error('请先录入条码内容');
      current.status.textContent = '正在生成二维码…';
      await drawQrCode(canvas, value);
      if (!available(current)) return;
      qr.querySelector('a').href = canvas.toDataURL('image/png');
      qr.hidden = false;
      current.status.textContent = '';
    } catch {
      if (available(current)) current.status.textContent = '无法生成二维码，请检查条码内容和长度';
    }
  }, { signal: listeners.signal });

  return { dismiss, destroy() { listeners.abort(); dismiss(); } };
}
