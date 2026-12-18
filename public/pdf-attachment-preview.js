import { getDocument, GlobalWorkerOptions } from './vendor/pdfjs/pdf.mjs';
import { bindSmartPdfFind } from './pdf-attachment-find.js';
import { bindSmartPdfHighlight } from './pdf-attachment-highlight.js';
import { bindSmartPdfBookmarks } from './pdf-attachment-bookmarks.js';

const vendor = new URL('./vendor/pdfjs/', import.meta.url);
const canvasPixelLimit = 4_000_000;
const canvasEdgeLimit = 2048;
GlobalWorkerOptions.workerSrc = new URL('pdf.worker.mjs', vendor).href;

export async function bindSmartPdfPreview(root, input, { signal, canRead, position, canDownload }) {
  if (signal.aborted || !canRead()) return;
  const status = root.querySelector('[data-attachment-pdf-status]');
  const navigation = root.querySelector('[data-attachment-pdf-navigation]');
  const canvas = root.querySelector('[data-attachment-pdf-canvas]');
  const previous = root.querySelector('[data-attachment-pdf-previous]');
  const next = root.querySelector('[data-attachment-pdf-next]');
  const pageInput = root.querySelector('[data-attachment-pdf-page-input]');
  const pageTotal = root.querySelector('[data-attachment-pdf-total]');
  const counter = root.querySelector('[data-attachment-pdf-position]');
  const viewport = root.querySelector('[data-attachment-pdf-viewport]');
  const displayTools = root.querySelector('[data-attachment-pdf-tools]');
  const highlight = bindSmartPdfHighlight(root, { signal });
  const task = getDocument({
    ...input, cMapUrl:new URL('cmaps/', vendor).href, cMapPacked:true,
    standardFontDataUrl:new URL('standard_fonts/', vendor).href, wasmUrl:new URL('wasm/', vendor).href,
    useWasm:false, isEvalSupported:false, disableWorkerRendering:true, enableXfa:false,
    maxImageSize:16_000_000, disableAutoFetch:true, disableStream:true,
  });
  let pdf, rendering, page, pageLoad, find, bookmarks, failed = false;
  let viewRotation = 0;
  const destroy = () => {
    rendering?.cancel();
    void task.destroy().catch(() => {});
    canvas.width = canvas.height = 0;
  };
  signal.addEventListener('abort', destroy, { once:true });

  function failure(error) {
    if (signal.aborted || !canRead()) return;
    failed = true;
    const message = error?.name === 'PasswordException' ? '此 PDF 需要密码' : '无法预览此 PDF';
    status.textContent = canDownload ? message + '，请下载原件打开' : message;
    navigation.hidden = viewport.hidden = displayTools.hidden = true;
    find?.close(false);
    bookmarks?.hide();
    root.querySelector('[data-rich-text-find-toggle]').hidden = true;
    destroy();
    signal.removeEventListener('abort', destroy);
    position();
  }

  function showPage(number, stillNeeded = () => true) {
    if (failed || !canRead() || !stillNeeded() || number < 1 || number > pdf.numPages) return;
    if (pageLoad) return pageLoad.then(() => showPage(number, stillNeeded));
    if (number === page?.number && viewRotation === page.viewRotation) return page;
    pageLoad = renderPage(number).finally(() => { pageLoad = undefined; });
    return pageLoad;
  }

  async function renderPage(number) {
    const focused = root.ownerDocument.activeElement;
    highlight?.clearPage();
    previous.disabled = next.disabled = true;
    clearPageError();
    pageInput.readOnly = true;
    status.textContent = '正在载入 PDF 页面…';
    try {
      const source = await pdf.getPage(number);
      if (!canRead()) return;
      const rotation = (source.rotate + viewRotation) % 360;
      const base = source.getViewport({ scale:1, rotation });
      const scale = Math.min(2, canvasEdgeLimit / Math.max(base.width, base.height),
        Math.sqrt(canvasPixelLimit / (base.width * base.height)));
      const area = source.getViewport({ scale, rotation });
      canvas.width = Math.ceil(area.width);
      canvas.height = Math.ceil(area.height);
      canvas.parentElement.style.width = `min(100%, ${canvas.width}px)`;
      rendering = source.render({ canvas, viewport:area });
      await rendering.promise;
      if (!canRead()) return;
      source.cleanup();
      page = { number, source, area, viewRotation };
      bookmarks?.setPage(number);
      pageInput.value = String(number);
      pageInput.readOnly = false;
      counter.textContent = `${number} / ${pdf.numPages}`;
      previous.disabled = number === 1;
      next.disabled = number === pdf.numPages;
      navigation.hidden = viewport.hidden = false;
      viewport.scrollTo({ left:0, top:0 });
      status.textContent = '';
      if ((focused === previous || focused === next) && root.ownerDocument.activeElement === root.ownerDocument.body) {
        (focused.disabled ? (previous.disabled ? next : previous) : focused).focus({ preventScroll:true });
      }
      position();
      return page;
    } catch (error) {
      failure(error);
    } finally {
      rendering = undefined;
    }
  }

  async function paintMatches(displayed, scrollToMatch) {
    if (!displayed || !highlight) return;
    const matches = find?.matchesOnPage(displayed.number);
    if (!matches) return;
    const stillNeeded = () => !pageLoad && displayed === page && matches.stillNeeded();
    if (stillNeeded()) await highlight.show(displayed, matches, { stillNeeded, scrollToMatch });
  }

  async function revealMatch(number, stillNeeded) {
    bookmarks?.cancel();
    const displayed = await showPage(number, stillNeeded);
    if (stillNeeded()) await paintMatches(displayed, true);
  }

  async function navigate(number) {
    bookmarks?.cancel();
    await paintMatches(await showPage(number), false);
  }

  async function rotate(delta) {
    if (!page || pageLoad || failed || !canRead()) return;
    bookmarks?.cancel();
    viewRotation = (viewRotation + delta + 360) % 360;
    await paintMatches(await showPage(page.number), true);
  }

  async function jumpToBookmark(number, destination, stillNeeded) {
    const displayed = await showPage(number, stillNeeded);
    if (!displayed || displayed !== page || !stillNeeded()) return;
    const { area, source } = displayed;
    const mode = destination[1]?.name;
    const x = ['XYZ', 'FitV', 'FitBV', 'FitR'].includes(mode) ? destination[2] : null;
    const y = mode === 'XYZ' ? destination[3] : mode === 'FitR' ? destination[5]
      : ['FitH', 'FitBH'].includes(mode) ? destination[2] : null;
    if (Number.isFinite(x) || Number.isFinite(y)) {
      const [left, top] = area.convertToViewportPoint(Number.isFinite(x) ? x : source.view[0], Number.isFinite(y) ? y : source.view[3]);
      const paper = canvas.getBoundingClientRect(), view = viewport.getBoundingClientRect();
      viewport.scrollTo({ left:viewport.scrollLeft + paper.left - view.left + left * paper.width / area.width,
        top:viewport.scrollTop + paper.top - view.top + top * paper.height / area.height });
    } else viewport.scrollTo({ left:0, top:0 });
    await paintMatches(displayed, false);
  }

  function clearPageError() {
    if (!pageInput.hasAttribute('aria-invalid')) return;
    pageInput.removeAttribute('aria-invalid');
    status.textContent = '';
    position();
  }

  function submitPage(event) {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    if (!page || pageLoad || failed || !canRead()) return;
    const value = pageInput.value.trim();
    const number = Number(value);
    if (!/^\d+$/u.test(value) || !Number.isSafeInteger(number) || number < 1 || number > pdf.numPages) {
      pageInput.setAttribute('aria-invalid', 'true');
      status.textContent = `请输入 1 至 ${pdf.numPages} 的页码`;
      position();
      return;
    }
    clearPageError();
    pageInput.value = String(number);
    if (number !== page.number) void navigate(number);
  }

  try {
    pdf = await task.promise;
    if (!canRead()) return;
    pageTotal.textContent = `/ ${pdf.numPages}`;
    pageInput.addEventListener('keydown', submitPage, { signal });
    pageInput.addEventListener('input', clearPageError, { signal });
    pageInput.addEventListener('blur', () => {
      if (page && !pageLoad) pageInput.value = String(page.number);
      clearPageError();
    }, { signal });
    previous.addEventListener('click', () => { void navigate(page.number - 1); }, { signal });
    next.addEventListener('click', () => { void navigate(page.number + 1); }, { signal });
    root.querySelector('[data-attachment-pdf-rotate-left]').addEventListener('click', () => { void rotate(-90); }, { signal });
    root.querySelector('[data-attachment-pdf-rotate-right]').addEventListener('click', () => { void rotate(90); }, { signal });
    await showPage(1);
    if (!failed && canRead()) {
      find = bindSmartPdfFind(root, pdf, revealMatch, {
        signal, canRead: () => !failed && canRead(), position, clearMatch: () => highlight?.clearMatch(),
      });
      bookmarks = bindSmartPdfBookmarks(root, pdf, { signal, canRead: () => !failed && canRead(), position, jump:jumpToBookmark });
      return find;
    }
  } catch (error) {
    failure(error);
  }
}
