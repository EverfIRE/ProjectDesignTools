import { OFDDocument } from './vendor/ofd/engine.mjs';

const canvasPixels = 8_000_000;
const canvasEdge = 4096;
const fallbackFonts = [
  ['Liberation Sans', './vendor/pdfjs/standard_fonts/LiberationSans-Regular.ttf'],
  ['Noto Sans SC', './assets/fonts/NotoSansSC.ttf'],
];
const incompleteGraphics = new Set([
  'W_IMAGE_DECODE', 'W_JBIG2_DECODE', 'W_UNSUPPORTED_PAINT', 'W_UNSUPPORTED_CLIP', 'W_COMPOSITE_DEPTH', 'W_PATTERN_LIMIT',
]);

export async function renderOfdAttachment(bytes, document, { signal, check }) {
  const element = document.createElement('div');
  element.dataset.attachmentOfd = '';
  const fonts = await Promise.allSettled(fallbackFonts.map(async ([family, path]) => {
    const response = await fetch(new URL(path, import.meta.url), { signal });
    if (!response.ok) throw Error('OFD 替代字体暂不可用');
    return { family, data:await response.arrayBuffer() };
  }));
  check();
  const incompleteTextPages = new Set(), incompleteGraphicPages = new Set();
  const ofd = await OFDDocument.open({
    source:{ kind:'arraybuffer', data:bytes },
    signal,
    defaultFonts:fonts.filter(font => font.status === 'fulfilled').map(font => font.value),
    onWarning({ code, pageIndex }) {
      if (pageIndex === undefined) return;
      if (code === 'W_FONT_MISSING' || code === 'W_GLYPH_MISSING') incompleteTextPages.add(pageIndex);
      if (incompleteGraphics.has(code)) incompleteGraphicPages.add(pageIndex);
    },
    limits:{
      maxPackageBytes:10 * 1024 * 1024,
      maxEntries:2048,
      maxEntryBytes:12 * 1024 * 1024,
      maxTotalUncompressedBytes:64 * 1024 * 1024,
      maxXmlBytes:4 * 1024 * 1024,
      maxFontBytes:20 * 1024 * 1024,
      maxImagePixels:16_000_000,
      maxCanvasPixels:canvasPixels,
    },
  });
  let renderController;
  async function showPage(index) {
    check();
    renderController?.abort();
    const controller = new AbortController();
    renderController = controller;
    const request = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    try {
      const page = await ofd.getPage(index, { signal:request });
      const initial = page.getViewport({ dpi:96 });
      const { width, height } = initial;
      if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1
        || width > 20_000 || height > 20_000) throw Error('OFD 页幅超出可预览范围，请下载原件');
      const scale = Math.min(1, (canvasEdge - 1) / width, (canvasEdge - 1) / height,
        Math.sqrt((canvasPixels - 2 * canvasEdge) / (width * height)));
      const viewport = scale < 1 ? page.getViewport({ dpi:96 * scale }) : initial;
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      canvas.style.width = Math.ceil(width) + 'px';
      canvas.style.height = Math.ceil(height) + 'px';
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('aria-label', `OFD 第 ${index + 1} 页`);
      const canvasContext = canvas.getContext('2d', { alpha:false });
      if (!canvasContext) throw Error('浏览器无法显示 OFD 预览，请下载原件');
      canvasContext.fillStyle = '#fff';
      canvasContext.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext, viewport, signal:request }).promise;
      request.throwIfAborted();
      check();
      element.replaceChildren(canvas);
      const missingText = incompleteTextPages.has(index);
      const missingGraphics = incompleteGraphicPages.has(index);
      if (missingText || missingGraphics) {
        const notice = document.createElement('p');
        notice.dataset.attachmentOfdWarning = '';
        notice.setAttribute('role', 'status');
        const content = missingText && missingGraphics ? '文字和图形' : missingText ? '文字' : '图形';
        notice.textContent = `此页部分${content}无法显示，请下载原件查看。`;
        element.prepend(notice);
      }
      return true;
    } catch (error) {
      if (request.aborted) return false;
      throw error;
    }
  }
  function dispose() {
    renderController?.abort();
    element.replaceChildren();
    void ofd.close().catch(() => {});
  }
  try {
    if (ofd.pageCount < 1 || ofd.pageCount > 1000) throw Error('OFD 页数超出可预览范围，请下载原件');
    if (!await showPage(0)) throw Error('OFD 预览已取消');
    return { element, pageCount:ofd.pageCount, showPage, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}
