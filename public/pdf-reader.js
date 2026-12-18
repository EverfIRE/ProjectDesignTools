import { esc } from './core/escape-html.js';
import { bindDocumentPreviewZoom, previewDisplayTools, previewZoomDisplay } from './document-preview-zoom.js';

// The embedding surface owns its actions (download permissions, full window, close).
export function pdfReaderHTML({ title, actions = '', nativeURL = '' }) {
  const name = esc(title || 'PDF');
  return `<section class="sd-attachment-pdf-viewer" aria-label="PDF 预览" data-component-interactive>
    <div class="sd-attachment-pdf-heading">
      <strong title="${name}">${name}</strong>
      ${nativeURL ? '' : `<button type="button" data-attachment-pdf-bookmarks-toggle aria-expanded="false" hidden>目录</button>
        <button type="button" data-rich-text-find-toggle aria-expanded="false" aria-label="查找 PDF" title="查找 PDF（Ctrl+F）" hidden>查找</button>`}
      ${actions}
    </div>
    ${nativeURL ? `<iframe data-attachment-pdf src="${esc(nativeURL)}" title="${name}"></iframe>` : `
      <div data-attachment-pdf-fallback>
        <div class="sd-attachment-document-find" data-rich-text-find-panel role="search" aria-label="查找 PDF" hidden>
          <input type="search" data-rich-text-find-query aria-label="查找 PDF" placeholder="查找 PDF" autocomplete="off">
          <output data-rich-text-find-count aria-live="polite"></output>
          <button type="button" data-rich-text-find-prev aria-label="上一个匹配" title="上一个匹配" disabled>↑</button>
          <button type="button" data-rich-text-find-next aria-label="下一个匹配" title="下一个匹配" disabled>↓</button>
          <button type="button" data-rich-text-find-close aria-label="关闭查找" title="关闭查找">×</button>
        </div>
        <div data-attachment-pdf-navigation role="group" aria-label="PDF 翻页" hidden>
          <button type="button" data-attachment-pdf-previous disabled>上一页</button>
          <span class="sd-attachment-pdf-page-entry">
            <input type="text" data-attachment-pdf-page-input inputmode="numeric" autocomplete="off" aria-label="跳转到 PDF 页码" title="输入页码后按 Enter 跳转">
            <span data-attachment-pdf-total aria-hidden="true"></span>
          </span>
          <output data-attachment-pdf-position aria-label="页码" aria-live="polite"></output>
          <button type="button" data-attachment-pdf-next disabled>下一页</button>
        </div>
        <p data-attachment-pdf-status role="status">正在载入 PDF…</p>
        <div class="sd-attachment-pdf-reading-area">
          <nav data-attachment-pdf-bookmarks aria-label="PDF 目录" hidden></nav>
          <div data-attachment-pdf-viewport tabindex="0" aria-label="PDF 页面" hidden>
            <div data-attachment-pdf-zoom-frame><div data-attachment-pdf-page>
              <canvas data-attachment-pdf-canvas aria-label="当前 PDF 页面"></canvas>
              <div data-attachment-pdf-text-layer aria-hidden="true"></div>
            </div></div>
          </div>
        </div>
        ${previewDisplayTools('data-attachment-pdf-tools', '恢复适应宽度', { fullscreen:false, extra:`
          <button type="button" data-attachment-pdf-rotate-left>向左旋转</button>
          <button type="button" data-attachment-pdf-rotate-right>向右旋转</button>` })}
      </div>`}
  </section>`;
}

/** Lazily load PDF.js. Abort the signal when the source or its access changes. */
export async function bindPdfReader(root, input, { signal, canRead = () => true, position = () => {}, canDownload = false }) {
  const available = () => !signal.aborted && canRead();
  if (!available()) return;
  const { bindSmartPdfPreview } = await import('./pdf-attachment-preview.js');
  if (!available()) return;
  const find = await bindSmartPdfPreview(root, input, { signal, canRead:available, position, canDownload });
  if (!find || !available()) return;
  const viewport = root.querySelector('[data-attachment-pdf-viewport]');
  const tools = root.querySelector('[data-attachment-pdf-tools]');
  const zoom = bindDocumentPreviewZoom(viewport.firstElementChild, viewport, {
    canRead:available, position, onChange:previewZoomDisplay(tools),
  });
  signal.addEventListener('abort', () => zoom.dispose(), { once:true });
  tools.querySelector('[data-attachment-zoom-out]').addEventListener('click', () => zoom.zoomByStep(-1), { signal });
  tools.querySelector('[data-attachment-zoom-in]').addEventListener('click', () => zoom.zoomByStep(1), { signal });
  tools.querySelector('[data-attachment-zoom-reset]').addEventListener('click', () => zoom.reset(), { signal });
  root.addEventListener('keydown', event => {
    if (event.isComposing || event.defaultPrevented || !available()) return;
    const search = (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'f';
    if (!search && !(event.key === 'Escape' && find.isOpen())) return;
    event.preventDefault();
    event.stopPropagation();
    if (search) find.open(); else find.close();
  }, { signal });
  tools.hidden = false;
  position();
  return { find, zoom };
}
