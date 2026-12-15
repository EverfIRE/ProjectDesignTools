import { newSmartAttachmentUploadId, normalizeSmartAttachments, readSmartAttachmentInput, smartAttachmentUploadLimit, SMART_ATTACHMENT_LIMIT } from './core/smart-document-attachment.js';
import { PROJECT_ASSET_ACCEPT, PROJECT_ASSET_MIME_EXTENSIONS, projectAssetDownloadName, projectAssetDownloadUrl, projectAssetMime,
  WORD_ATTACHMENT_PREVIEW_FORMATS, XML_PRESENTATION_ATTACHMENT_FORMATS } from './core/project-asset-types.js';
import { renderedMediaURL } from './local-media.js';
import { attachmentImageMarkup, attachmentPreviewURL, attachmentSummaryMarkup, attachmentWatermarkMarkup, esc } from './smart-document-render.js';
import { openSmartWpsCloudPicker } from './smart-document-wps-cloud-picker.js';
import { safeWpsCloudDownloadUrl } from './core/smart-document-wps-source.js';
import { bindSmartRichTextFind } from './smart-document-rich-text-find.js';
import { bindAttachmentImageZoom, bindDocumentPreviewZoom, bindPreviewZoom } from './document-preview-zoom.js';
import { captureSmartAttachmentPhoto, isSmartAttachmentMobile, startSmartAttachmentCamera } from './smart-attachment-camera.js';

const pageKeys = Object.freeze({ ArrowLeft: -1, ArrowRight: 1, PageUp: -1, PageDown: 1, Home: -Infinity, End: Infinity });
const imageZoomKeys = Object.freeze({ '+': 1, '=': 1, '-': -1 });

function previewDisplayTools(attribute, resetTitle, { fullscreen = true, extra = '', fitToggle = false } = {}) {
  return `<div class="sd-attachment-preview-tools" ${attribute} role="group" aria-label="预览显示" hidden>
    <button type="button" data-attachment-zoom-out aria-label="缩小" title="${fitToggle ? '缩小（-）' : '缩小'}">−</button>
    <output data-attachment-zoom-value aria-label="缩放比例" aria-live="polite"></output>
    <button type="button" data-attachment-zoom-in aria-label="放大" title="${fitToggle ? '放大（+ 或 =）' : '放大'}">＋</button>
    <button type="button" data-attachment-zoom-reset title="${resetTitle}"${fitToggle ? ' aria-keyshortcuts="0" disabled' : ''}>${fitToggle ? '适应窗口' : '重置'}</button>
    ${fullscreen ? '<button type="button" data-attachment-fullscreen aria-pressed="false">全屏</button>' : ''}
    ${extra}
  </div>`;
}

function fileAction(file) {
  if (/^https?:\/\//i.test(file.url)) {
    return '<a href="' + esc(file.url) + '" target="_blank" rel="noopener noreferrer">打开链接</a>';
  }
  const href = renderedMediaURL(projectAssetDownloadUrl(file.url));
  const name = projectAssetDownloadName(file.name, projectAssetMime(file.name, file.mime));
  return href ? '<a href="' + esc(href) + '" download="' + esc(name) + '">下载</a>' : '';
}

function attachmentArtwork(file, url) {
  const mime = projectAssetMime(file.name, file.mime);
  if (url && mime.startsWith('image/')) return attachmentImageMarkup(file, url);
  const cloud = /^https?:\/\//i.test(file.url);
  const extension = PROJECT_ASSET_MIME_EXTENSIONS[mime]?.toUpperCase();
  return '<span data-attachment-badge="' + (extension || 'file') + '">' + (cloud ? '链接' : extension || '文件') + '</span>';
}

export function bindSmartAttachmentControls(host, { canEdit = () => false, saving = () => false, upload, listAssets, wpsCloudFiles, workbookPreview, documentPreview, prepareWatermark, onError } = {}) {
  const document = host.ownerDocument, win = document.defaultView;
  const listeners = new win.AbortController(), { signal } = listeners;
  const mobile = () => isSmartAttachmentMobile(win);
  let active, highlightedGridCell;

  function clearGridDrop() {
    highlightedGridCell?.removeAttribute('data-attachment-file-drop');
    highlightedGridCell = undefined;
  }

  function dismiss(restoreFocus = false) {
    clearGridDrop();
    const context = active;
    if (!context) return;
    const focusTarget = context.directOpener?.isConnected ? context.directOpener : context.trigger;
    active = undefined;
    context.cloudPicker?.close();
    context.cloudAction?.abort();
    clearPreview(context);
    for (const track of context.stream?.getTracks() || []) track.stop();
    context.panel.remove();
    context.trigger.setAttribute('aria-expanded', 'false');
    if (restoreFocus && focusTarget.isConnected) focusTarget.focus({ preventScroll: true });
  }
  const savingError = Error('表格正在保存，请稍后重试');
  function requireCurrent(context) {
    if (active !== context || !context.input?.isConnected || context.input.disabled || !context.trigger.isConnected
      || !context.cell.contains(context.input)) throw Error('输入位置或编辑权限已改变');
    if (saving()) throw savingError;
    if (!canEdit()) throw Error('输入位置或编辑权限已改变');
  }
  function refreshAccess() {
    if (!active) return;
    if (!active.trigger.isConnected) { dismiss(); return; }
    try { active.inlinePreview?.checkAccess?.(); }
    catch { dismiss(true); }
  }
  function status(context, message = '', error = false) {
    const output = context.panel.querySelector('[data-attachment-status]');
    output.textContent = message;
    output.classList.toggle('sd-error', error);
  }
  function clearPreview(context) {
    context.inlinePreview?.controller.abort();
    context.inlinePreview?.dispose?.();
    context.inlinePreview = undefined;
    context.panel.removeAttribute('data-attachment-full-window');
    context.panel.removeAttribute('aria-modal');
    const preview = context.panel.querySelector('[data-attachment-preview-host]');
    preview.replaceChildren();
    preview.hidden = true;
    context.previewTrigger = undefined;
    context.imagePreview = undefined;
  }
  function closePreview(context) {
    if (context.directOpener) { dismiss(true); return; }
    const opener = context.previewTrigger?.isConnected ? context.previewTrigger
      : context.panel.querySelector('[data-attachment-preview="' + context.imagePreview?.openerIndex + '"]');
    clearPreview(context);
    position();
    if (opener && !opener.closest('[hidden]')) opener.focus({ preventScroll: true });
    else focusPanel(context);
  }
  function moveImagePreview(context, direction = 0) {
    const current = context.imagePreview;
    if (!previewReadable(current)) return;
    const images = context.files.flatMap(file => {
      if (!projectAssetMime(file.name, file.mime).startsWith('image/')) return [];
      const url = attachmentPreviewURL(file);
      return url ? [{ file, url }] : [];
    });
    const previousIndex = images.findIndex(({ file }) => file.url === current.url);
    const index = Math.max(0, Math.min(images.length - 1, previousIndex + direction));
    const item = images[index];
    if (!item) return;
    current.url = item.file.url;
    const viewer = context.panel.querySelector('[data-attachment-image-viewer]');
    const image = viewer.querySelector('img'), name = viewer.querySelector('strong');
    const previous = viewer.querySelector('[data-attachment-image-previous]');
    const next = viewer.querySelector('[data-attachment-image-next]');
    const focused = document.activeElement;
    name.textContent = name.title = image.alt = item.file.name;
    if (image.getAttribute('src') !== item.url) {
      current.setRotation(0);
      image.src = item.url;
      viewer.querySelector('[data-attachment-image-scroll]').scrollTo(0, 0);
    }
    current.updateImageInfo(item.file);
    const downloadMarkup = fileAction(item.file);
    if (downloadMarkup !== current.downloadMarkup) {
      const actions = viewer.querySelector('[data-attachment-image-actions]');
      const downloadWasFocused = actions.contains(focused);
      current.downloadMarkup = downloadMarkup;
      actions.innerHTML = downloadMarkup;
      if (downloadWasFocused) actions.querySelector('a')?.focus({ preventScroll: true });
    }
    const watermarkMarkup = attachmentWatermarkMarkup(item.file);
    if (watermarkMarkup !== current.watermarkMarkup) {
      current.watermarkMarkup = watermarkMarkup;
      viewer.querySelector('[data-attachment-image-overlay]').innerHTML = watermarkMarkup;
    }
    viewer.querySelector('[data-attachment-image-position]').textContent = (index + 1) + ' / ' + images.length;
    previous.disabled = index === 0;
    next.disabled = index === images.length - 1;
    if (focused === previous && previous.disabled || focused === next && next.disabled) viewer.focus({ preventScroll: true });
    position();
  }
  function openImagePreview(context, preview, file, index) {
    const current = {
      url: file.url, openerIndex: index, controller: new win.AbortController(),
      checkAccess: documentPreview?.captureAccess?.() ?? workbookPreview?.captureAccess?.(),
    };
    context.imagePreview = context.inlinePreview = current;
    if (!previewReadable(current)) return;
    preview.innerHTML = `
      <section class="sd-attachment-image-viewer" data-attachment-image-viewer role="group" aria-label="图片预览" tabindex="-1">
        <div class="sd-attachment-image-heading"><strong></strong><span data-attachment-image-actions></span><button type="button" data-attachment-preview-close aria-label="关闭图片预览">×</button></div>
        <div class="sd-attachment-image-scroll" data-attachment-image-scroll role="region" aria-label="图片内容，可滚动" tabindex="0">
          <div class="sd-attachment-image sd-attachment-image-stage"><img alt="" draggable="false"><div data-attachment-image-overlay></div></div>
        </div>
        ${previewDisplayTools('data-attachment-image-tools', '适应窗口', { fitToggle: true, extra: `
          <button type="button" data-attachment-image-rotate="left">向左旋转</button>
          <button type="button" data-attachment-image-rotate="right">向右旋转</button>
          <button type="button" data-attachment-image-info-toggle aria-expanded="false">图片信息</button>` })}
        <dl class="sd-attachment-image-info" data-attachment-image-info hidden>
          <div><dt>图片大小</dt><dd data-image-size></dd></div>
          <div><dt>图片尺寸</dt><dd data-image-dimensions></dd></div>
          <div><dt>图片格式</dt><dd data-image-format></dd></div>
        </dl>
        <div class="sd-attachment-image-nav">
          <button type="button" data-attachment-image-previous>上一张</button>
          <output data-attachment-image-position aria-live="polite"></output>
          <button type="button" data-attachment-image-next>下一张</button>
        </div>
      </section>`;
    const viewer = preview.firstElementChild;
    const contents = viewer.querySelector('[data-attachment-image-scroll]');
    const stage = contents.firstElementChild, image = stage.querySelector('img');
    const info = viewer.querySelector('[data-attachment-image-info]');
    const infoToggle = viewer.querySelector('[data-attachment-image-info-toggle]');
    const dimensions = info.querySelector('[data-image-dimensions]');
    const listenerOptions = { signal:current.controller.signal };
    let rotation = 0;
    function updateDimensions(center = false) {
      dimensions.textContent = image.complete && image.naturalWidth ? `${image.naturalWidth} × ${image.naturalHeight}` : '暂不可用';
      current.zoom?.refresh(center);
    }
    current.toggleImageSize = () => current.zoom.toggleSize();
    current.setRotation = degrees => {
      rotation = (degrees + 360) % 360;
      stage.style.setProperty('--sd-preview-image-rotation', `${rotation}deg`);
      current.zoom?.refresh(true);
    };
    current.updateImageInfo = file => {
      info.querySelector('[data-image-size]').textContent = file.size === undefined ? '未记录' : `${(file.size / 1024).toFixed(2)} KB`;
      const mime = projectAssetMime(file.name, file.mime);
      info.querySelector('[data-image-format]').textContent = PROJECT_ASSET_MIME_EXTENSIONS[mime]?.toUpperCase() || '未记录';
      updateDimensions();
    };
    image.addEventListener('load', () => updateDimensions(true), listenerOptions);
    image.addEventListener('error', () => updateDimensions(), listenerOptions);
    for (const button of viewer.querySelectorAll('[data-attachment-image-rotate]')) {
      const degrees = button.dataset.attachmentImageRotate === 'left' ? -90 : 90;
      button.addEventListener('click', () => {
        if (previewReadable(current)) current.setRotation(rotation + degrees);
      }, listenerOptions);
    }
    infoToggle.addEventListener('click', () => {
      if (!previewReadable(current)) return;
      info.hidden = !info.hidden;
      infoToggle.setAttribute('aria-expanded', String(!info.hidden));
      position();
    }, listenerOptions);
    viewer.querySelector('[data-attachment-image-actions]').addEventListener('click', event => {
      if (!previewReadable(current)) event.preventDefault();
    }, listenerOptions);
    moveImagePreview(context);
    if (!previewReadable(current)) return;
    setupPreviewTools(context, current, viewer.querySelector('[data-attachment-image-tools]'),
      settings => bindAttachmentImageZoom(stage, contents, image, { ...settings, isSideways: () => rotation % 180 !== 0 }));
    current.dispose = () => current.zoom.dispose();
    position();
    viewer.focus({ preventScroll: true });
  }
  async function openWorkbookPreview(context, preview, file) {
    const controller = new win.AbortController();
    const current = { controller, checkAccess: workbookPreview.captureAccess?.() };
    context.inlinePreview = current;
    preview.innerHTML = `
      <section class="sd-attachment-workbook ws-view" data-attachment-workbook aria-label="工作簿预览">
        <div class="sd-attachment-workbook-heading">
          <strong title="${esc(file.name)}">${esc(file.name)}</strong><span>只读</span>
          ${fileAction(file)}
          <button type="button" data-workbook-find-toggle aria-expanded="false" aria-label="查找工作簿" title="查找工作簿（Ctrl+F）" hidden>查找</button>
          <button type="button" data-attachment-preview-close aria-label="关闭工作簿预览">×</button>
        </div>
        <p data-attachment-workbook-status role="status">正在读取工作簿…</p>
        <div class="sd-attachment-workbook-find" data-workbook-find-panel role="search" aria-label="查找工作簿" hidden>
          <input type="search" data-workbook-find-query aria-label="查找内容" placeholder="查找内容" autocomplete="off">
          <select data-workbook-find-scope aria-label="查找范围"><option value="sheet">当前工作表</option><option value="workbook">整个工作簿</option></select>
          <output data-workbook-find-count aria-label="匹配位置及总数" aria-live="polite"></output>
          <button type="button" data-workbook-find-previous aria-label="上一个匹配" title="上一个匹配" disabled>↑</button>
          <button type="button" data-workbook-find-next aria-label="下一个匹配" title="下一个匹配" disabled>↓</button>
          <button type="button" data-workbook-find-close aria-label="关闭查找" title="关闭查找">×</button>
        </div>
        <div class="ws-scroll sd-attachment-workbook-grid" aria-label="工作表内容，可横向和纵向滚动" tabindex="0" hidden></div>
        ${previewDisplayTools('data-attachment-workbook-tools', '恢复 100%')}
        <div class="ws-sheet-tabs" data-attachment-workbook-tabs role="tablist" aria-label="工作表" hidden></div>
      </section>`;
    const shell = preview.firstElementChild;
    shell.querySelector('a[download]')?.addEventListener('click', event => {
      if (!previewReadable(current)) event.preventDefault();
    }, { signal:controller.signal });
    shell.querySelector('[data-attachment-preview-close]').focus({ preventScroll: true });
    const notice = shell.querySelector('[data-attachment-workbook-status]');
    position();
    try {
      const [workbook, { mountSheetViewport }, { bindWorkbookFind }] = await Promise.all([
        workbookPreview.read(file, { signal: controller.signal }),
        import('./spreadsheet-view.js'),
        import('./smart-document-workbook-find.js'),
      ]);
      if (!previewReadable(current)) return;
      const grid = shell.querySelector('.ws-scroll'), tabs = shell.querySelector('[data-attachment-workbook-tabs]');
      const sheets = new Map(workbook.sheets.map(sheet => [sheet.id, sheet]));
      const engine = {
        getCell(sheetId, address) {
          const cell = sheets.get(sheetId).cells[address];
          return { value: cell?.formula ? cell.cachedValue : cell?.value };
        },
      };
      tabs.innerHTML = workbook.sheets.map(sheet =>
        `<button type="button" role="tab" data-attachment-sheet="${esc(sheet.id)}">${esc(sheet.name)}</button>`).join('');
      notice.hidden = true;
      grid.hidden = tabs.hidden = false;
      const viewport = mountSheetViewport(grid, { workbook, sheetId: workbook.activeSheet, engine });
      current.dispose = () => { current.zoom?.dispose(); viewport.destroy(); };
      let sheetId;
      const selectSheet = id => {
        if (sheetId === id) return;
        sheetId = id;
        for (const tab of tabs.querySelectorAll('button')) {
          const selected = tab.dataset.attachmentSheet === id;
          tab.setAttribute('aria-selected', String(selected));
          tab.tabIndex = selected ? 0 : -1;
        }
        viewport.update({ sheetId: id, selection: undefined }, { resetScroll: true });
      };
      selectSheet(workbook.activeSheet);
      current.find = bindWorkbookFind(shell, {
        workbook, viewport, engine, getSheetId: () => sheetId, selectSheet, position,
        canRead: () => previewReadable(current), signal: controller.signal,
      });
      current.select = id => {
        if (!previewReadable(current) || id === sheetId || !sheets.has(id)) return;
        selectSheet(id);
        current.find.sheetChanged();
      };
      setupPreviewTools(context, current, shell.querySelector('[data-attachment-workbook-tools]'),
        settings => bindPreviewZoom(viewport.setScale, settings));
      position();
    } catch (error) {
      if (controller.signal.aborted || active !== context || context.inlinePreview !== current) return;
      notice.hidden = false;
      notice.textContent = error.message || '无法预览此工作簿';
      notice.classList.add('sd-error');
      position();
    }
  }
  function previewReadable(current) {
    if (active?.inlinePreview !== current || current.controller.signal.aborted) return false;
    try { current.checkAccess?.(); return true; }
    catch { dismiss(true); return false; }
  }
  function setupDocumentPages(current, { kind, count, show, failure, onPageChange }, shell, contents, notice) {
    const previous = shell.querySelector(`[data-attachment-${kind}-previous]`);
    const next = shell.querySelector(`[data-attachment-${kind}-next]`);
    const progress = shell.querySelector(`[data-attachment-${kind}-position]`);
    let index = 0, move = 0;
    function updateNavigation() {
      previous.disabled = index === 0;
      next.disabled = index === count - 1;
      progress.textContent = `${index + 1} / ${count}`;
    }
    updateNavigation();
    const gotoPage = target => {
      if (!previewReadable(current)) return false;
      if (target === index) return true;
      const focused = document.activeElement;
      const sequence = ++move;
      const fail = error => {
        if (sequence !== move || !previewReadable(current)) return false;
        notice.hidden = false;
        notice.textContent = error.message || failure;
        notice.classList.add('sd-error');
        position();
        return false;
      };
      const commit = shown => {
        if (shown === false || sequence !== move || !previewReadable(current)) return false;
        index = target;
        notice.hidden = true;
        contents.scrollTop = 0;
        if (kind === 'page') contents.scrollLeft = 0;
        updateNavigation();
        onPageChange?.(index);
        if (focused === previous && previous.disabled) next.focus({ preventScroll: true });
        if (focused === next && next.disabled) previous.focus({ preventScroll: true });
        position();
        return true;
      };
      try {
        const shown = show(target);
        return shown?.then ? shown.then(commit, fail) : commit(shown);
      } catch (error) { return fail(error); }
    };
    current.movePage = offset => gotoPage(Math.max(0, Math.min(count - 1, index + offset)));
    shell.querySelector(`[data-attachment-${kind}-navigation]`).hidden = false;
    return gotoPage;
  }
  function setupSlideThumbnails(current, result, shell, gotoPage) {
    const strip = shell.querySelector('[data-attachment-slide-thumbnails]');
    const toggle = shell.querySelector('[data-attachment-slide-thumbnails-toggle]');
    if (result.slideCount < 2 || !result.renderThumbnail || !win.IntersectionObserver) return;
    const { signal } = current.controller;
    let selected = 0;
    strip.style.setProperty('--attachment-thumbnail-aspect', String(result.slideAspectRatio));
    function fillPreview(button, visible) {
      const canvas = button.firstElementChild;
      if (!visible) { canvas.replaceChildren(); return; }
      if (!previewReadable(current) || canvas.firstChild) return;
      try {
        const slide = result.renderThumbnail(Number(button.dataset.attachmentSlideThumbnail));
        if (slide) canvas.append(slide);
      } catch { canvas.textContent = '预览不可用'; }
    }
    const observer = new win.IntersectionObserver(entries => {
      if (strip.hidden || signal.aborted) return;
      for (const { target, isIntersecting } of entries) fillPreview(target, isIntersecting);
    }, { root: strip });
    function reveal(button) {
      const visible = strip.getBoundingClientRect(), bounds = button.getBoundingClientRect();
      if (bounds.left < visible.left) strip.scrollLeft += bounds.left - visible.left;
      else if (bounds.right > visible.right) strip.scrollLeft += bounds.right - visible.right;
    }
    current.updateSlideThumbnail = index => {
      const previous = strip.children[selected], next = strip.children[index];
      const focus = previous === document.activeElement;
      selected = index;
      if (!next) return;
      if (previous && previous !== next) { previous.removeAttribute('aria-current'); previous.tabIndex = -1; }
      next.setAttribute('aria-current', 'page');
      next.tabIndex = 0;
      if (!strip.hidden) reveal(next);
      if (focus) next.focus({ preventScroll: true });
    };
    current.handleSlideThumbnailKey = event => {
      if (!strip.contains(event.target) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false;
      const targets = { Home: 0, End: result.slideCount - 1, ArrowLeft: selected - 1, ArrowRight: selected + 1 };
      if (!Object.hasOwn(targets, event.key)) return false;
      event.preventDefault(); event.stopPropagation();
      gotoPage(Math.max(0, Math.min(result.slideCount - 1, targets[event.key])));
      return true;
    };
    toggle.addEventListener('click', () => {
      if (!previewReadable(current)) return;
      strip.hidden = !strip.hidden;
      toggle.setAttribute('aria-expanded', String(!strip.hidden));
      if (strip.hidden) {
        observer.disconnect();
        for (const button of strip.children) fillPreview(button, false);
      } else {
        if (!strip.childElementCount) strip.innerHTML = Array.from({ length: result.slideCount }, (_, index) =>
          `<button type="button" data-attachment-slide-thumbnail="${index}" tabindex="-1" aria-label="第 ${index + 1} 页">
            <span class="sd-attachment-slide-thumbnail-canvas" aria-hidden="true" inert></span><span>${index + 1}</span>
          </button>`).join('');
        current.updateSlideThumbnail(selected);
        for (const button of strip.children) observer.observe(button);
      }
      position();
    }, { signal });
    strip.addEventListener('click', event => {
      const button = event.target.closest('[data-attachment-slide-thumbnail]');
      if (button) gotoPage(Number(button.dataset.attachmentSlideThumbnail));
    }, { signal });
    signal.addEventListener('abort', () => observer.disconnect(), { once: true });
    toggle.hidden = false;
  }
  function setupFullWindow(context, current, button) {
    current.setFullWindow = (expanded = !current.fullWindow) => {
      if (!previewReadable(current)) return;
      current.fullWindow = expanded;
      context.panel.toggleAttribute('data-attachment-full-window', expanded);
      if (expanded) {
        context.panel.setAttribute('aria-modal', 'true');
        context.panel.style.removeProperty('left');
        context.panel.style.removeProperty('top');
      } else context.panel.removeAttribute('aria-modal');
      button.setAttribute('aria-pressed', String(expanded));
      button.textContent = expanded ? '退出全屏' : '全屏';
      position();
      button.focus({ preventScroll: true });
    };
    button.hidden = false;
  }
  function openMediaPreview(context, preview, file, url, mime) {
    const current = {
      controller: new win.AbortController(),
      checkAccess: documentPreview?.captureAccess?.() ?? workbookPreview?.captureAccess?.(),
    };
    context.inlinePreview = current;
    if (!previewReadable(current)) return;
    const video = mime.startsWith('video/');
    const type = video ? '视频' : '音频';
    const title = esc(file.name);
    preview.innerHTML = `<section class="sd-attachment-media-viewer" aria-label="${type}预览">
      <div class="sd-attachment-media-heading">
        <strong title="${title}">${title}</strong>
        ${fileAction(file)}
        <button type="button" data-attachment-preview-close aria-label="关闭${type}预览">×</button>
      </div>
      <p data-attachment-media-status role="status" hidden>当前浏览器无法播放此文件，请下载原件</p>
    </section>`;
    const message = preview.querySelector('[data-attachment-media-status]');
    const player = document.createElement(video ? 'video' : 'audio');
    player.controls = true;
    player.preload = 'metadata';
    if (video) player.playsInline = true;
    player.setAttribute('aria-label', file.name);
    const { signal } = current.controller;
    player.addEventListener('error', () => {
      if (!previewReadable(current)) return;
      player.hidden = true;
      message.hidden = false;
      position();
    }, { signal });
    preview.querySelector('a[download]')?.addEventListener('click', event => {
      if (!previewReadable(current)) event.preventDefault();
    }, { signal });
    current.dispose = () => {
      player.removeAttribute('src');
      player.load();
    };
    message.before(player);
    player.src = url;
    position();
    preview.querySelector('[data-attachment-preview-close]').focus({ preventScroll: true });
  }

  function openPdfPreview(context, preview, file, url, native = false) {
    const previous = context.inlinePreview;
    const current = {
      controller: new win.AbortController(),
      checkAccess: documentPreview?.captureAccess?.() ?? workbookPreview?.captureAccess?.(),
    };
    context.inlinePreview = current;
    if (!previewReadable(current)) return;
    const canSwitch = win.navigator.pdfViewerEnabled === true;
    const nativeViewer = canSwitch && (native || !documentPreview?.pdfInput);
    const title = esc(file.name);
    preview.innerHTML = `<section class="sd-attachment-pdf-viewer" aria-label="PDF 预览">
      <div class="sd-attachment-pdf-heading">
        <strong title="${title}">${title}</strong>
        ${fileAction(file)}
        ${nativeViewer ? '' : '<button type="button" data-rich-text-find-toggle aria-expanded="false" aria-label="查找 PDF" title="查找 PDF（Ctrl+F）" hidden>查找</button>'}
        ${nativeViewer ? '' : '<button type="button" data-attachment-pdf-bookmarks-toggle aria-expanded="false" hidden>书签</button>'}
        ${canSwitch && documentPreview?.pdfInput ? `<button type="button" data-attachment-pdf-switch>${nativeViewer ? '附件预览' : '浏览器阅读器'}</button>` : ''}
        <button type="button" data-attachment-fullscreen aria-pressed="false">全屏</button>
        <button type="button" data-attachment-preview-close aria-label="关闭 PDF 预览">×</button>
      </div>
      ${nativeViewer ? `<iframe data-attachment-pdf src="${esc(url)}" title="${title}"></iframe>` : `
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
            <nav data-attachment-pdf-bookmarks aria-label="PDF 书签" hidden></nav>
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
    preview.querySelector('a[download]')?.addEventListener('click', event => {
      if (!previewReadable(current)) event.preventDefault();
    }, { signal: current.controller.signal });
    setupFullWindow(context, current, preview.querySelector('[data-attachment-fullscreen]'));
    if (previous?.fullWindow) current.setFullWindow(true);
    preview.querySelector('[data-attachment-pdf-switch]')?.addEventListener('click', () => {
      if (!previewReadable(current)) return;
      current.controller.abort();
      current.dispose?.();
      openPdfPreview(context, preview, file, url, !nativeViewer);
      preview.querySelector('[data-attachment-pdf-switch]')?.focus({ preventScroll:true });
    }, { signal: current.controller.signal });
    if (!nativeViewer) {
      const viewer = preview.firstElementChild;
      const { signal } = current.controller;
      const canRead = () => previewReadable(current);
      void (async () => {
        const { bindSmartPdfPreview } = await import('./pdf-attachment-preview.js');
        if (!canRead()) return;
        const input = documentPreview?.pdfInput ? await documentPreview.pdfInput(file, { signal }) : { url };
        const find = await bindSmartPdfPreview(viewer, input, { signal, canRead, position });
        if (!canRead() || !find) return;
        current.find = find;
        const viewport = viewer.querySelector('[data-attachment-pdf-viewport]');
        setupPreviewTools(context, current, viewer.querySelector('[data-attachment-pdf-tools]'),
          settings => bindDocumentPreviewZoom(viewport.firstElementChild, viewport, settings));
        current.dispose = () => current.zoom.dispose();
        position();
      })().catch(() => {
        if (!canRead()) return;
        viewer.querySelector('[data-attachment-pdf-status]').textContent = '无法预览此 PDF，请下载原件';
        position();
      });
    }
    position();
    preview.querySelector('[data-attachment-preview-close]').focus({ preventScroll: true });
  }
  function setupPreviewTools(context, current, tools, bindZoom) {
    const zoomIn = tools.querySelector('[data-attachment-zoom-in]');
    const zoomOut = tools.querySelector('[data-attachment-zoom-out]');
    const reset = tools.querySelector('[data-attachment-zoom-reset]');
    const value = tools.querySelector('[data-attachment-zoom-value]');
    function updateZoom({ percent, canZoomIn, canZoomOut, sizeAction }) {
      const focused = document.activeElement;
      zoomIn.disabled = !canZoomIn;
      zoomOut.disabled = !canZoomOut;
      if (current.toggleImageSize) {
        reset.disabled = !sizeAction;
        reset.textContent = sizeAction === 'actual' ? '实际大小' : '适应窗口';
        reset.title = reset.textContent + '（0）';
      } else reset.disabled = percent === 100;
      value.textContent = `${percent}%`;
      if (focused === zoomIn && zoomIn.disabled) zoomOut.focus({ preventScroll: true });
      if (focused === zoomOut && zoomOut.disabled || focused === reset && reset.disabled) zoomIn.focus({ preventScroll: true });
    }
    current.zoom = bindZoom({
      canRead: () => previewReadable(current), position, onChange: updateZoom,
    });
    const fullscreen = tools.querySelector('[data-attachment-fullscreen]');
    if (fullscreen) setupFullWindow(context, current, fullscreen);
    tools.hidden = false;
  }
  function keepFullWindowFocus(event, panel) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const focusable = [...panel.querySelectorAll('button, a[href], input, select, iframe, [tabindex]')].filter(control =>
      control.tabIndex >= 0 && !control.disabled && control.getClientRects().length > 0);
    const first = focusable[0], last = focusable.at(-1);
    if (!first || event.target !== (event.shiftKey ? first : last)) return;
    event.preventDefault(); event.stopPropagation();
    (event.shiftKey ? last : first).focus({ preventScroll: true });
  }
  async function openDocumentPreview(context, preview, file) {
    const controller = new win.AbortController();
    const current = { controller, checkAccess: documentPreview.captureAccess?.() };
    context.inlinePreview = current;
    const format = PROJECT_ASSET_MIME_EXTENSIONS[projectAssetMime(file.name, file.mime)];
    const legacyPresentation = format === 'ppt';
    const keynote = format === 'key';
    const drawing = format === 'dxf' || format === 'dwg';
    const archive = format === 'zip';
    const presentation = legacyPresentation || XML_PRESENTATION_ATTACHMENT_FORMATS.includes(format);
    const wordDocument = WORD_ATTACHMENT_PREVIEW_FORMATS.includes(format);
    const searchable = wordDocument || format === 'txt';
    const ofd = format === 'ofd';
    const title = archive ? '压缩包目录' : drawing ? 'CAD 图纸' : presentation || keynote ? '演示文稿' : ofd ? 'OFD 文档' : '文档';
    const navigation = presentation ? 'slide' : 'page';
    preview.innerHTML = `
      <section class="sd-attachment-document" data-attachment-document${presentation ? ' data-attachment-presentation' : ''} aria-label="${title}预览">
        <div class="sd-attachment-document-heading">
          <strong title="${esc(file.name)}">${esc(file.name)}</strong><span>${keynote ? '只读 · 文件内预览图' : legacyPresentation ? '只读 · 文字预览' : ['doc', 'rtf'].includes(format) ? '只读 · 正文预览' : '只读'}</span>
          ${fileAction(file)}
          ${searchable ? '<button type="button" data-rich-text-find-toggle aria-expanded="false" aria-label="查找文档" title="查找文档（Ctrl+F）" hidden>查找</button>' : ''}
          <button type="button" data-attachment-preview-close aria-label="关闭${title}预览">×</button>
        </div>
        <p data-attachment-document-status role="status">正在读取${title}…</p>
        ${searchable ? `<div class="sd-attachment-document-find" data-rich-text-find-panel role="search" aria-label="查找文档" hidden>
          <input type="search" data-rich-text-find-query aria-label="查找文档" placeholder="查找文档" autocomplete="off">
          <output data-rich-text-find-count aria-live="polite"></output>
          <button type="button" data-rich-text-find-prev aria-label="上一个匹配" title="上一个匹配" disabled>↑</button>
          <button type="button" data-rich-text-find-next aria-label="下一个匹配" title="下一个匹配" disabled>↓</button>
          <button type="button" data-rich-text-find-close aria-label="关闭查找" title="关闭查找">×</button>
        </div>` : ''}
        <div class="sd-attachment-document-scroll" role="region" aria-label="${presentation ? '幻灯片' : title + '内容，可滚动'}" tabindex="0" hidden></div>
        ${archive ? '' : previewDisplayTools('data-attachment-document-tools', '恢复适应宽度')}
        ${presentation || wordDocument || ofd ? `<div class="sd-attachment-${navigation}-nav" data-attachment-${navigation}-navigation role="group" aria-label="${presentation ? '幻灯片' : '文档'}翻页" hidden>
          <button type="button" data-attachment-${navigation}-previous>上一页</button>
          <output data-attachment-${navigation}-position aria-live="polite"></output>
          <button type="button" data-attachment-${navigation}-next>下一页</button>
          ${presentation ? '<button type="button" data-attachment-slide-thumbnails-toggle aria-expanded="false" hidden>幻灯片缩略图</button>' : ''}
        </div>` : ''}
        ${presentation ? '<nav class="sd-attachment-slide-thumbnails" data-attachment-slide-thumbnails aria-label="幻灯片缩略图" hidden></nav>' : ''}
      </section>`;
    const shell = preview.firstElementChild;
    shell.querySelector('[data-attachment-preview-close]').focus({ preventScroll: true });
    const notice = shell.querySelector('[data-attachment-document-status]');
    position();
    const isCurrent = () => !controller.signal.aborted && active === context && context.inlinePreview === current;
    try {
      const result = await documentPreview.read(file, { signal: controller.signal, document });
      if (!isCurrent()) { result.dispose(); return; }
      current.dispose = () => { current.find?.close(false); current.zoom?.dispose(); result.dispose(); };
      if (!previewReadable(current)) return;
      const contents = shell.querySelector('.sd-attachment-document-scroll');
      // The find controller captures the scrolling element before the zoom frame is inserted.
      contents.append(result.element);
      if (archive) {
        contents.hidden = false;
        notice.hidden = true;
        position();
        return;
      }
      if (presentation) {
        const gotoSlide = setupDocumentPages(current, {
          kind: navigation, count: result.slideCount, show: result.showSlide, failure: '无法预览此幻灯片',
          onPageChange: index => current.updateSlideThumbnail?.(index),
        }, shell, contents, notice);
        setupSlideThumbnails(current, result, shell, gotoSlide);
      }
      let gotoPage;
      if ((searchable || ofd) && result.pageCount > 1) {
        shell.dataset.attachmentPagedDocument = '';
        gotoPage = setupDocumentPages(current, {
          kind: navigation, count: result.pageCount, show: result.showPage, failure: '无法预览此页',
        }, shell, contents, notice);
      }
      if (searchable) {
        const pages = [...result.element.children].filter(child => child.hasAttribute('data-docx-page'));
        current.find = bindSmartRichTextFind(shell, result.element, {
          roots: pages.length ? pages : [result.element],
          beforeReveal(range) {
            if (!gotoPage) return previewReadable(current);
            const index = pages.indexOf(range.startContainer.parentElement?.closest('[data-docx-page]'));
            return index >= 0 && gotoPage(index);
          },
          maxMatches: 1000,
          onToggle() { if (isCurrent()) position(); },
        });
        shell.querySelector('[data-rich-text-find-toggle]').hidden = false;
      }
      const frame = document.createElement('div');
      frame.className = 'sd-attachment-document-zoom-frame';
      frame.append(result.element);
      contents.append(frame);
      contents.hidden = false;
      notice.hidden = true;
      setupPreviewTools(context, current, shell.querySelector('[data-attachment-document-tools]'),
        settings => bindDocumentPreviewZoom(frame, contents, settings));
      position();
    } catch (error) {
      if (!isCurrent()) return;
      notice.textContent = error.message || `无法预览此${title}`;
      notice.classList.add('sd-error');
      position();
    }
  }
  function position() {
    if (!active?.trigger.isConnected) { dismiss(); return; }
    const { trigger, panel } = active;
    if (panel.hasAttribute('data-attachment-full-window')) return;
    const anchor = trigger.getBoundingClientRect();
    const viewport = document.documentElement;
    panel.style.left = Math.max(8, Math.min(anchor.left, viewport.clientWidth - panel.offsetWidth - 8)) + 'px';
    const below = anchor.bottom + 5, above = anchor.top - panel.offsetHeight - 5;
    panel.style.top = Math.max(8, below + panel.offsetHeight > viewport.clientHeight - 8 && above >= 8
      ? above : Math.min(below, viewport.clientHeight - panel.offsetHeight - 8)) + 'px';
  }
  function filterList(context) {
    const search = context.panel.querySelector('[data-attachment-list-search]');
    const rows = context.panel.querySelectorAll('[data-attachment-list] li');
    search.hidden = rows.length < 2;
    if (search.hidden) search.value = '';
    const query = search.value.trim().toLocaleLowerCase('zh-CN');
    if (query && context.orderSource !== undefined) selectReorderSource(context);
    context.panel.toggleAttribute('data-attachment-list-filtered', Boolean(query));
    let matches = 0;
    for (const row of rows) {
      const name = context.files[Number(row.dataset.attachmentIndex)].name;
      row.hidden = !name.toLocaleLowerCase('zh-CN').includes(query);
      if (!row.hidden) matches++;
    }
    const empty = context.panel.querySelector('[data-attachment-list-empty]');
    empty.textContent = query && matches === 0 ? '没有匹配的附件' : '';
    position();
  }
  function refreshList(context) {
    const list = context.panel.querySelector('[data-attachment-list]');
    const drop = context.panel.querySelector('[data-attachment-drop]');
    if (context.orderSource !== undefined) status(context);
    context.orderSource = undefined;
    context.draggingAttachment = undefined;
    list.hidden = !context.files.length;
    if (drop) drop.hidden = !list.hidden;
    list.replaceChildren();
    context.files.forEach((file, index) => {
      const row = document.createElement('li'), url = attachmentPreviewURL(file);
      const name = esc(file.name);
      const entry = '<span data-attachment-art aria-hidden="true">' + attachmentArtwork(file, url) + '</span>' +
        '<span class="sd-attachment-filename" title="' + name + '">' + name + '</span>';
      const title = url || workbookPreview?.accepts(file) || documentPreview?.accepts(file)
        ? '<button type="button" class="sd-attachment-entry" data-attachment-preview="' + index + '" aria-label="预览 ' + name + '">' + entry + '</button>'
        : '<div class="sd-attachment-entry">' + entry + '</div>';
      const download = file.wpsSource && wpsCloudFiles?.download
        ? '<button type="button" data-attachment-download-wps="' + index + '" aria-label="下载 ' + name + '">下载</button>' : '';
      const reorder = context.input && context.files.length > 1
        ? `<button type="button" draggable="true" data-attachment-reorder="${index}" aria-pressed="false"
            aria-label="调整 ${name} 的顺序" aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight Home End" title="拖动或点击调整顺序">⠿</button>` : '';
      const actions = reorder + fileAction(file) + download + (context.input
        ? '<button type="button" data-attachment-remove="' + index + '" aria-label="移除 ' + name + '">×</button>' : '');
      row.dataset.attachmentIndex = index;
      row.innerHTML = title + (actions ? '<span class="sd-attachment-file-actions">' + actions + '</span>' : '');
      list.append(row);
    });
    filterList(context);
    if (context.imagePreview) moveImagePreview(context);
  }
  function commit(context, files) {
    requireCurrent(context);
    const value = normalizeSmartAttachments(files);
    context.files = value ?? [];
    context.input.value = value ? JSON.stringify(value) : '';
    context.cell.querySelector('[data-attachment-summary]').innerHTML =
      attachmentSummaryMarkup(context.files, context.cell.dataset.attachmentDisplay, true);
    if (context.directOpener) {
      const index = context.directOpener.dataset.attachmentItem;
      context.directOpener = context.cell.querySelector('[data-attachment-item="' + index + '"]') || context.directOpener;
    }
    context.input.dispatchEvent(new win.Event('input', { bubbles: true }));
    refreshList(context);
  }
  function canReorder(context) {
    return active === context && context.input?.isConnected && !context.input.disabled
      && !context.busy && !context.cloudPicker && !context.panel.hasAttribute('data-attachment-list-filtered') && canEdit();
  }
  function selectReorderSource(context, index) {
    context.orderSource = index;
    for (const handle of context.panel.querySelectorAll('[data-attachment-reorder]')) {
      handle.setAttribute('aria-pressed', String(Number(handle.dataset.attachmentReorder) === index));
    }
    status(context, index === undefined ? '' : '请选择要移动到的位置');
  }
  function moveAttachment(context, from, to) {
    if (!canReorder(context) || from === to || !context.files[from] || !context.files[to]) return;
    const files = context.files.slice();
    const [file] = files.splice(from, 1);
    files.splice(to, 0, file);
    clearPreview(context);
    commit(context, files);
    context.panel.querySelector(`[data-attachment-reorder="${to}"]`)?.focus();
    status(context, `${file.name} 已移至第 ${to + 1} 项`);
  }
  function markReorderTarget(context, target) {
    context.panel.querySelector('[data-attachment-reorder-target]')?.removeAttribute('data-attachment-reorder-target');
    target?.setAttribute('data-attachment-reorder-target', '');
  }
  function addFile(context, file) {
    if (context.files.some(existing => existing.url === file.url)) throw Error('此单元格已有同一个附件');
    commit(context, [...context.files, file]);
  }
  function openCloudPicker(context, launcher) {
    requireCurrent(context);
    const limit = Math.min(20, SMART_ATTACHMENT_LIMIT - context.files.length);
    if (limit < 1) throw Error('此单元格的附件数量已达上限');
    context.cloudPicker = openSmartWpsCloudPicker(context.panel, {
      provider: wpsCloudFiles, launcher, limit,
      canUse: () => active === context && context.input.isConnected && !context.input.disabled && canEdit()
        && context.cell.dataset.attachmentCameraOnly !== 'true',
      onSelect({ files }) {
        requireCurrent(context);
        if (!Array.isArray(files) || files.length > limit || files.some(file => !/^https:\/\//i.test(file?.url))) {
          throw Error('收到无效的 WPS 云文件');
        }
        const seen = new Set(context.files.map(file => file.url));
        const added = files.filter(file => {
          if (seen.has(file.url)) return false;
          seen.add(file.url);
          return true;
        });
        if (added.length) commit(context, [...context.files, ...added]);
        status(context, !files.length ? '没有可添加的文件' : added.length < files.length ? '已跳过单元格中已有的附件' : '');
      },
      onClose() { context.cloudPicker = undefined; },
    });
  }
  async function downloadCloud(context, button) {
    if (context.cloudAction) return;
    const authorizing = button.hasAttribute('data-attachment-authorize-download-wps');
    const file = authorizing ? undefined : context.files[Number(button.dataset.attachmentDownloadWps)];
    if (!authorizing && !file?.wpsSource) return;
    const controller = new win.AbortController();
    const { signal } = controller;
    const output = context.panel.querySelector('[data-attachment-status]');
    context.cloudAction = controller;
    button.disabled = true;
    try {
      if (authorizing) {
        await wpsCloudFiles.authorize({ signal });
        if (active !== context || signal.aborted) return;
        status(context, '已授权 WPS 云文件，请重新下载。');
        const retry = context.panel.querySelector('[data-attachment-download-wps="' + button.dataset.attachmentAuthorizeDownloadWps + '"]');
        retry?.focus({ preventScroll: true });
        return;
      }
      status(context, '正在向 WPS 获取下载地址…');
      const result = await wpsCloudFiles.download(file, { signal });
      if (active !== context || signal.aborted || !context.files.includes(file)) return;
      const url = safeWpsCloudDownloadUrl(result?.url);
      if (!url) throw Error('WPS 未返回受支持的下载地址，请打开原件后下载。');
      const link = document.createElement('a');
      link.className = 'sd-attachment-wps-download';
      link.href = url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.referrerPolicy = 'no-referrer';
      link.download = file.name;
      link.textContent = '下载原件';
      status(context);
      output.append(link);
      link.addEventListener('click', () => {
        win.setTimeout(() => {
          if (active === context && link.isConnected) status(context);
        }, 0);
      }, { once: true });
      if (win.navigator.userActivation?.isActive) link.click();
      else link.focus({ preventScroll: true });
    } catch (error) {
      if (active !== context || signal.aborted) return;
      status(context, error.message || '无法下载 WPS 云文件', true);
      if (error.code === 'WPS_CLOUD_REAUTHORIZE' && wpsCloudFiles.authorize) {
        const authorize = document.createElement('button');
        authorize.type = 'button';
        authorize.dataset.attachmentAuthorizeDownloadWps = button.dataset.attachmentDownloadWps ?? button.dataset.attachmentAuthorizeDownloadWps;
        authorize.textContent = '授权 WPS 云文件';
        output.append(' ', authorize);
        authorize.focus({ preventScroll: true });
      }
    } finally {
      context.cloudAction = undefined;
      button.disabled = context.busy;
      if (active === context) position();
    }
  }
  function toggleBusy(context, busy) {
    context.busy = busy;
    context.panel.setAttribute('aria-busy', String(busy));
    for (const control of context.panel.querySelectorAll('button, input')) control.disabled = busy;
    if (!busy && active === context && context.imagePreview) moveImagePreview(context);
  }
  function focusPanel(context) {
    const target = context.panel.querySelector('[data-attachment-image-viewer]')
      || context.panel.querySelector('[data-attachment-upload-retry]:not([hidden]):not(:disabled)')
      || context.panel.querySelector('[data-attachment-list] li:not([hidden]) :is(button, a), [data-attachment-drop]:not([hidden])')
      || context.panel.querySelector('[data-attachment-list-search]:not([hidden])')
      || context.panel.querySelector('[data-attachment-close]');
    target.focus({ preventScroll: true });
  }
  function uploadFiles(context, files, captured = false) {
    return uploadEntries(context, files.map(file => ({ file, captured, requestId:newSmartAttachmentUploadId(win.crypto) })));
  }
  async function uploadEntries(context, entries) {
    if (!upload || context.busy || context.cloudPicker || !entries.length) return;
    const retry = context.panel.querySelector('[data-attachment-upload-retry]');
    const failed = context.failedUploads;
    let retrying;
    const failures = [];
    const hadFocus = context.panel.contains(document.activeElement);
    toggleBusy(context, true);
    try {
      for (const [index, entry] of entries.entries()) {
        requireCurrent(context);
        if (context.files.length >= SMART_ATTACHMENT_LIMIT) { failures.push('此单元格的附件数量已达上限'); break; }
        const { file, captured } = entry;
        status(context, '正在上传 ' + (index + 1) + ' / ' + entries.length + ' · ' + file.name);
        retrying = failed.delete(entry) ? entry : undefined;
        try {
          if (file.size === 0) throw Error('附件文件为空，请重新选择');
          const mime = projectAssetMime(file.name, file.type);
          if (context.cameraOnly && !captured && mime.startsWith('image/')) throw Error('此字段的图片须通过移动端拍摄上传');
          const limit = smartAttachmentUploadLimit(file.name, mime);
          if (file.size > limit.bytes) throw Error(`单个附件不能超过 ${limit.label}`);
          const finishWatermark = mime.startsWith('image/') ? prepareWatermark?.(context.input) : undefined;
          let asset;
          try { asset = await upload(file, () => requireCurrent(context), { requestId:entry.requestId }); }
          catch (error) {
            requireCurrent(context);
            if (failed.size < SMART_ATTACHMENT_LIMIT) failed.add(entry);
            throw error;
          }
          requireCurrent(context);
          addFile(context, finishWatermark ? finishWatermark(asset) : asset);
          // The new list's edit buttons must remain disabled until the batch ends.
          toggleBusy(context, true);
        } catch (error) {
          requireCurrent(context);
          failures.push(file.name + ' · ' + error.message);
        }
        retrying = undefined;
      }
      status(context, failures.join('；'), failures.length > 0);
    } catch (error) {
      // A save temporarily locks an otherwise valid cell. Keep the same
      // failed requests, including upload IDs, until a retry actually applies.
      if (error !== savingError) failed.clear();
      else if (retrying) failed.add(retrying);
      if (active === context) status(context, error.message, true);
    } finally {
      retry.hidden = !failed.size;
      toggleBusy(context, false);
      if (active === context && hadFocus && document.activeElement === document.body) focusPanel(context);
    }
  }
  async function showLibrary(context) {
    const library = context.panel.querySelector('[data-attachment-library]');
    library.hidden = !library.hidden;
    if (library.hidden) { position(); return; }
    const request = library.dataset.request = String(Number(library.dataset.request || 0) + 1);
    library.textContent = '正在读取项目附件…'; position();
    try {
      const files = await listAssets(() => requireCurrent(context));
      requireCurrent(context);
      if (library.dataset.request !== request || library.hidden) return;
      const available = files.filter(file => !context.files.some(existing => existing.url === file.url)
        && !(context.cameraOnly && projectAssetMime(file.name, file.mime).startsWith('image/')));
      if (available.length === 0) { library.textContent = '暂无可添加的项目附件'; return; }
      const search = document.createElement('input'), results = document.createElement('div');
      search.type = 'search';
      search.placeholder = '搜索项目附件';
      search.setAttribute('aria-label', '搜索项目附件');
      function renderResults() {
        const query = search.value.trim().toLocaleLowerCase('zh-CN');
        const selected = new Set(context.files.map(file => file.url));
        const remaining = available.filter(file => !selected.has(file.url) && file.name.toLocaleLowerCase('zh-CN').includes(query));
        results.replaceChildren();
        for (const file of remaining.slice(0, 100)) {
          const button = document.createElement('button');
          button.type = 'button';
          button.textContent = file.name;
          button.addEventListener('click', () => {
            if (context.busy) return;
            try { addFile(context, file); renderResults(); search.focus(); status(context); }
            catch (error) { status(context, error.message, true); }
          });
          results.append(button);
        }
        if (!remaining.length || remaining.length > 100) {
          const note = document.createElement('span');
          note.textContent = remaining.length ? '显示前 100 项，可搜索文件名' : '没有可添加的匹配项';
          results.append(note);
        }
        position();
      }
      search.addEventListener('input', renderResults);
      library.replaceChildren(search, results);
      renderResults();
    } catch (error) { if (library.dataset.request === request) library.textContent = error.message; }
    finally { position(); }
  }
  async function showCamera(context) {
    const area = context.panel.querySelector('[data-attachment-camera-preview]');
    if (context.stream || context.startingCamera) return;
    context.startingCamera = true;
    try {
      requireCurrent(context);
      const stream = await startSmartAttachmentCamera(win);
      try { requireCurrent(context); } catch (error) { for (const track of stream.getTracks()) track.stop(); throw error; }
      context.stream = stream;
      area.hidden = false;
      const video = area.querySelector('video');
      video.srcObject = stream;
      await video.play();
      position();
    } catch (error) {
      for (const track of context.stream?.getTracks() || []) track.stop();
      context.stream = undefined;
      area.hidden = true;
      if (active === context) status(context, error.message || '无法打开相机', true);
    } finally { context.startingCamera = false; }
  }
  async function takePhoto(context) {
    try {
      requireCurrent(context);
      const area = context.panel.querySelector('[data-attachment-camera-preview]'), video = area.querySelector('video');
      const file = await captureSmartAttachmentPhoto(video);
      requireCurrent(context);
      for (const track of context.stream.getTracks()) track.stop();
      context.stream = undefined; video.srcObject = null; area.hidden = true;
      await uploadFiles(context, [file], true);
    } catch (error) { if (active === context) status(context, error.message, true); }
  }
  function open(trigger, directOpener) {
    const cell = trigger.closest('[data-attachment-cell]'), input = cell.querySelector('[data-attachment-value]');
    if (input && !canEdit()) return;
    if (active?.busy || active?.cloudPicker || active?.cloudAction) return;
    if (active?.trigger === trigger && active.directOpener === directOpener) { dismiss(true); return; }
    dismiss();
    const files = normalizeSmartAttachments(readSmartAttachmentInput(input?.value ?? cell.dataset.attachmentContent)) ?? [];
    const panel = document.createElement('section');
    const cameraOnly = cell.dataset.attachmentCameraOnly === 'true';
    const chooser = input && upload ? '<div class="sd-attachment-drop" data-attachment-drop tabindex="0">' +
      (cameraOnly ? '图片仅可通过移动端拍摄上传。其他文件可拖拽或粘贴至此' : '将文件拖拽或粘贴至此') + '</div>' : '';
    const sourceActions = input ? '<div class="sd-attachment-actions">' +
      (upload ? '<button type="button" data-attachment-local>＋ 本地文件</button><input type="file" data-attachment-files hidden multiple accept="' + PROJECT_ASSET_ACCEPT + '">' : '') +
      (upload && mobile() ? '<button type="button" data-attachment-camera>拍摄上传</button>' : '') +
      (listAssets ? '<button type="button" data-attachment-project>项目附件</button>' : '') +
      (!cameraOnly && wpsCloudFiles ? '<button type="button" data-attachment-wps-cloud aria-haspopup="dialog">WPS 云文件</button>' : '') +
      (cameraOnly ? '' : '<button type="button" data-attachment-cloud>添加云文档链接</button>') + '</div>' : '';
    panel.className = 'sd-attachment-panel';
    panel.dataset.attachmentDisplay = cell.dataset.attachmentDisplay === 'list' ? 'list' : 'thumbnail';
    panel.setAttribute('popover', 'manual'); panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', cell.dataset.attachmentTitle);
    panel.innerHTML = '<header><strong>' + esc(cell.dataset.attachmentTitle) + '</strong><button type="button" data-attachment-close aria-label="关闭附件面板">×</button></header>' +
      '<input type="search" data-attachment-list-search aria-label="搜索文件名" placeholder="搜索文件名" autocomplete="off" hidden>' +
      '<ul data-attachment-list hidden></ul><p data-attachment-list-empty role="status"></p><div data-attachment-preview-host hidden></div>' + chooser + sourceActions +
      '<div data-attachment-camera-preview hidden><video muted playsinline></video><button type="button" data-attachment-take>拍照并添加</button></div>' +
      '<div data-attachment-library hidden></div><div class="sd-attachment-cloud" data-attachment-cloud-inputs hidden>' +
      '<label>云文档地址<input type="url" data-attachment-link-url placeholder="https://"></label><label>显示名称<input type="text" data-attachment-link-name maxlength="255"></label>' +
      '<button type="button" data-attachment-link-add>添加链接</button></div><p data-attachment-status role="status" aria-live="polite"></p>' +
      (input && upload ? '<button type="button" data-attachment-upload-retry hidden>重试失败项</button>' : '');
    const context = { trigger, directOpener, panel, cell, input, files, cameraOnly, busy: false, failedUploads: new Set() };
    active = context;
    host.append(panel);
    panel.showPopover?.();
    trigger.setAttribute('aria-expanded', 'true');
    refreshList(context);
    const list = panel.querySelector('[data-attachment-list]');
    panel.querySelector('[data-attachment-list-search]').addEventListener('input', () => filterList(context));
    const drop = panel.querySelector('[data-attachment-drop]');
    panel.querySelector('[data-attachment-upload-retry]')?.addEventListener('click', () => {
      void uploadEntries(context, [...context.failedUploads]);
    });
    focusPanel(context);
    if (directOpener) previewFile(context, Number(directOpener.dataset.attachmentItem), directOpener);
    if (!input) return;
    const picker = panel.querySelector('[data-attachment-files]');
    picker?.addEventListener('change', () => {
      const selected = [...picker.files]; picker.value = '';
      void uploadFiles(context, selected);
    });
    list.addEventListener('dragstart', event => {
      const handle = event.target.closest('[data-attachment-reorder]');
      if (!handle) return;
      if (!canReorder(context)) { event.preventDefault(); return; }
      selectReorderSource(context);
      context.draggingAttachment = Number(handle.dataset.attachmentReorder);
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('application/x-wenshu-attachment-order', String(context.draggingAttachment));
    });
    const finishDrag = () => {
      context.draggingAttachment = undefined;
      markReorderTarget(context);
    };
    list.addEventListener('dragend', finishDrag);
    list.addEventListener('dragleave', event => {
      if (!list.contains(event.relatedTarget)) markReorderTarget(context);
    });
    for (const target of drop ? [drop, list] : [list]) {
      target.addEventListener('dragover', event => {
        if (context.draggingAttachment !== undefined) {
          event.preventDefault();
          const row = target === list && canReorder(context) ? event.target.closest('[data-attachment-index]') : null;
          markReorderTarget(context, row);
          event.dataTransfer.dropEffect = row ? 'move' : 'none';
        } else if (drop) {
          event.preventDefault();
          event.dataTransfer.dropEffect = context.busy ? 'none' : 'copy';
        }
      });
      target.addEventListener('drop', event => {
        if (!drop && context.draggingAttachment === undefined) return;
        event.preventDefault(); event.stopPropagation();
        if (context.draggingAttachment !== undefined) {
          const from = context.draggingAttachment;
          const row = target === list ? event.target.closest('[data-attachment-index]') : null;
          finishDrag();
          if (row) moveAttachment(context, from, Number(row.dataset.attachmentIndex));
          return;
        }
        void uploadFiles(context, [...event.dataTransfer.files]);
      });
    }
    panel.addEventListener('paste', event => {
      if (context.inlinePreview && !context.imagePreview) return;
      const pasted = [...(event.clipboardData?.files ?? [])];
      if (!pasted.length) return;
      event.preventDefault(); void uploadFiles(context, pasted);
    });
  }
  function fileDropGridCell(event) {
    const transfer = event.dataTransfer;
    if (!transfer || !(Array.from(transfer.types).includes('Files') || transfer.files.length)) return null;
    const cell = event.target.closest?.('td'), row = cell?.parentElement;
    const grid = row?.closest('table.sd-grid');
    if (!row?.matches('tr[data-record-row]') || grid?.closest('.sd-editor, .sd-reader') !== host) return null;
    const stage = grid.closest('.sd-stage, .sd-reader-body');
    return stage && stage === host.querySelector('.sd-stage, .sd-reader-body') ? cell : null;
  }
  function gridUploadTrigger(cell) {
    if (!upload || !canEdit() || active?.busy || active?.cloudPicker || active?.cloudAction || active?.draggingAttachment !== undefined) return null;
    const picker = cell.querySelector('[data-attachment-cell]');
    const input = picker?.querySelector('[data-attachment-value][data-cell-record][data-cell-field]');
    const trigger = picker?.querySelector('[data-attachment-open][data-write]');
    return input && trigger && input.isConnected && trigger.isConnected && !input.disabled && !trigger.disabled
      && input.dataset.cellRecord === cell.parentElement.dataset.recordRow ? trigger : null;
  }
  function onGridDragOver(event) {
    const cell = fileDropGridCell(event);
    if (!cell) return;
    // Do not let the browser navigate away when local files miss an editable attachment cell.
    event.preventDefault();
    event.stopPropagation();
    const target = gridUploadTrigger(cell);
    event.dataTransfer.dropEffect = target ? 'copy' : 'none';
    if (highlightedGridCell !== cell || !target) clearGridDrop();
    if (target) {
      cell.setAttribute('data-attachment-file-drop', '');
      highlightedGridCell = cell;
    }
  }
  function onGridDrop(event) {
    const cell = fileDropGridCell(event);
    if (!cell) return;
    event.preventDefault();
    event.stopPropagation();
    clearGridDrop();
    const trigger = gridUploadTrigger(cell);
    if (!trigger) return;
    try {
      const files = [...event.dataTransfer.files];
      if (!files.length) return;
      if (active?.trigger !== trigger) open(trigger);
      const context = active;
      if (context?.trigger === trigger) void uploadFiles(context, files);
    } catch (error) { onError?.(error); }
  }
  function previewFile(context, index, opener) {
    const file = context.files[index];
    if (!file) return;
    const url = attachmentPreviewURL(file);
    const workbook = workbookPreview?.accepts(file);
    const officeDocument = documentPreview?.accepts(file);
    if (!url && !workbook && !officeDocument) {
      const row = context.panel.querySelector('[data-attachment-index="' + index + '"]');
      row?.querySelector('a, [data-attachment-download-wps]')?.focus();
      return;
    }
    if (context.orderSource !== undefined) selectReorderSource(context);
    clearPreview(context);
    const preview = context.panel.querySelector('[data-attachment-preview-host]');
    const mime = projectAssetMime(file.name, file.mime);
    context.previewTrigger = opener;
    preview.hidden = false;
    if (workbook) void openWorkbookPreview(context, preview, file);
    else if (officeDocument) void openDocumentPreview(context, preview, file);
    else if (mime.startsWith('image/')) openImagePreview(context, preview, file, index);
    else if (mime === 'application/pdf') openPdfPreview(context, preview, file, url);
    else openMediaPreview(context, preview, file, url, mime);
  }
  function onClick(event) {
    const control = event.target.closest('[data-attachment-open], [data-attachment-item]');
    if (control) {
      event.preventDefault();
      event.stopPropagation();
      const directOpener = control.hasAttribute('data-attachment-item') ? control : undefined;
      const trigger = directOpener ? control.closest('[data-attachment-cell]').querySelector('[data-attachment-open]') : control;
      try { open(trigger, directOpener); } catch (error) { dismiss(); onError?.(error); }
      return;
    }
    const context = active, button = event.target.closest('button');
    if (!button || !context?.panel.contains(button) || context.busy || context.cloudPicker) return;
    try {
      if (button.hasAttribute('data-attachment-close')) dismiss(true);
      else if (button.hasAttribute('data-attachment-download-wps') || button.hasAttribute('data-attachment-authorize-download-wps')) void downloadCloud(context, button);
      else if (button.hasAttribute('data-attachment-preview-close')) closePreview(context);
      else if (button.hasAttribute('data-attachment-image-previous')) moveImagePreview(context, -1);
      else if (button.hasAttribute('data-attachment-image-next')) moveImagePreview(context, 1);
      else if (button.matches('[data-attachment-slide-previous], [data-attachment-page-previous]')) context.inlinePreview?.movePage?.(-1);
      else if (button.matches('[data-attachment-slide-next], [data-attachment-page-next]')) context.inlinePreview?.movePage?.(1);
      else if (button.hasAttribute('data-attachment-zoom-out')) context.inlinePreview?.zoom?.zoomByStep(-1);
      else if (button.hasAttribute('data-attachment-zoom-in')) context.inlinePreview?.zoom?.zoomByStep(1);
      else if (button.hasAttribute('data-attachment-zoom-reset')) {
        const preview = context.inlinePreview;
        if (preview?.toggleImageSize) preview.toggleImageSize();
        else preview?.zoom?.reset();
      }
      else if (button.hasAttribute('data-attachment-fullscreen')) context.inlinePreview?.setFullWindow?.();
      else if (button.dataset.attachmentSheet) context.inlinePreview?.select?.(button.dataset.attachmentSheet);
      else if (button.dataset.attachmentPreview !== undefined) {
        previewFile(context, Number(button.dataset.attachmentPreview), button);
      } else if (button.dataset.attachmentReorder !== undefined) {
        if (!canReorder(context)) return;
        const index = Number(button.dataset.attachmentReorder), source = context.orderSource;
        if (source === undefined) selectReorderSource(context, index);
        else if (source === index) selectReorderSource(context);
        else moveAttachment(context, source, index);
      } else if (button.dataset.attachmentRemove !== undefined) {
        const removed = Number(button.dataset.attachmentRemove);
        clearPreview(context);
        commit(context, context.files.filter((_, index) => index !== removed));
        const nextIndex = Math.min(removed, context.files.length - 1);
        const next = context.panel.querySelector(`li:not([hidden]) [data-attachment-remove="${nextIndex}"]`)
          || context.panel.querySelector('[data-attachment-list-search]:not([hidden]), [data-attachment-drop]:not([hidden])')
          || context.panel.querySelector('[data-attachment-close]');
        next.focus({ preventScroll: true });
      } else if (button.hasAttribute('data-attachment-local')) {
        requireCurrent(context); context.panel.querySelector('[data-attachment-files]').click();
      } else if (button.hasAttribute('data-attachment-project')) void showLibrary(context);
      else if (button.hasAttribute('data-attachment-camera')) void showCamera(context);
      else if (button.hasAttribute('data-attachment-take')) void takePhoto(context);
      else if (button.hasAttribute('data-attachment-wps-cloud')) openCloudPicker(context, button);
      else if (button.hasAttribute('data-attachment-cloud')) {
        const fields = context.panel.querySelector('[data-attachment-cloud-inputs]');
        fields.hidden = !fields.hidden;
        if (!fields.hidden) fields.querySelector('input').focus({ preventScroll: true });
        position();
      } else if (button.hasAttribute('data-attachment-link-add')) {
        const url = context.panel.querySelector('[data-attachment-link-url]'), name = context.panel.querySelector('[data-attachment-link-name]');
        const address = url.value.trim();
        if (!/^https?:\/\//i.test(address)) throw Error('请输入完整的 HTTP 或 HTTPS 云文档地址');
        addFile(context, { url: address, name: name.value.trim() || new URL(address).hostname });
        url.value = ''; name.value = ''; status(context);
      }
    } catch (error) { status(context, error.message, true); }
  }
  host.addEventListener('click', onClick, { signal });
  host.addEventListener('dragover', onGridDragOver, { signal });
  host.addEventListener('drop', onGridDrop, { signal });
  host.addEventListener('dragleave', event => {
    if (highlightedGridCell && !highlightedGridCell.contains(event.relatedTarget)) clearGridDrop();
  }, { signal });
  host.addEventListener('dragend', clearGridDrop, { signal });
  document.addEventListener('pointerdown', event => {
    if (active && !active.busy && !active.panel.contains(event.target) && !active.cell.contains(event.target)) dismiss();
  }, { capture: true, signal });
  document.addEventListener('keydown', event => {
    if (!active || active.busy || event.isComposing || !(active.panel.contains(event.target) || active.cell.contains(event.target))) return;
    if (active.cloudPicker?.contains(event.target)) return;
    const find = active.inlinePreview?.find;
    const inFind = event.target.closest?.('[data-rich-text-find-panel]');
    if (find && event.target.closest?.('[data-attachment-document], [data-attachment-workbook], .sd-attachment-pdf-viewer') && (event.ctrlKey || event.metaKey)
      && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'f') {
      event.preventDefault(); event.stopPropagation();
      if (previewReadable(active.inlinePreview)) find.open();
    } else if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation();
      if (active.orderSource !== undefined) selectReorderSource(active);
      else if (find?.isOpen()) find.close();
      else if (active.inlinePreview?.fullWindow) active.inlinePreview.setFullWindow(false);
      else if (active.imagePreview || active.inlinePreview) closePreview(active);
      else if (event.target.matches?.('[data-attachment-list-search]') && event.target.value) {
        event.target.value = '';
        filterList(active);
      }
      else dismiss(true);
    } else if (event.key === 'Tab' && active.inlinePreview?.fullWindow) {
      keepFullWindowFocus(event, active.panel);
    } else if (event.target.matches?.('[data-attachment-reorder]') && canReorder(active)
      && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey
      && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
      const from = Number(event.target.dataset.attachmentReorder);
      const to = event.key === 'Home' ? 0 : event.key === 'End' ? active.files.length - 1
        : from + (['ArrowUp', 'ArrowLeft'].includes(event.key) ? -1 : 1);
      event.preventDefault(); event.stopPropagation();
      moveAttachment(active, from, to);
    } else if (active.inlinePreview?.select && event.target.matches?.('[data-attachment-sheet]')
      && !event.altKey && !event.ctrlKey && !event.metaKey && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
      const tabs = [...event.target.parentElement.querySelectorAll('[data-attachment-sheet]')];
      const index = tabs.indexOf(event.target);
      const next = event.key === 'Home' ? tabs[0] : event.key === 'End' ? tabs.at(-1)
        : tabs[(index + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
      event.preventDefault(); event.stopPropagation();
      active.inlinePreview.select(next.dataset.attachmentSheet);
      next.focus({ preventScroll: true });
    } else if (active.inlinePreview?.handleSlideThumbnailKey?.(event)) {
      return;
    } else if (active.inlinePreview?.movePage && Object.hasOwn(pageKeys, event.key) && !inFind
      && event.target.closest?.('[data-attachment-presentation], [data-attachment-paged-document]')
      && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      event.preventDefault(); event.stopPropagation();
      active.inlinePreview.movePage(pageKeys[event.key]);
    } else if (active.imagePreview && event.target.closest?.('[data-attachment-image-viewer]')
      && !event.altKey && !event.ctrlKey && !event.metaKey
      && (Object.hasOwn(imageZoomKeys, event.key) || event.key === '0' && !event.shiftKey)) {
      event.preventDefault(); event.stopPropagation();
      if (event.key === '0') active.imagePreview.toggleImageSize();
      else active.imagePreview.zoom.zoomByStep(imageZoomKeys[event.key]);
    } else if (active.imagePreview && event.target.closest?.('[data-attachment-image-viewer]')
      && (event.key === 'ArrowLeft' || event.key === 'ArrowRight') && !event.altKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault(); event.stopPropagation();
      moveImagePreview(active, event.key === 'ArrowLeft' ? -1 : 1);
    }
  }, { capture: true, signal });
  win.addEventListener('resize', position, { signal });
  document.addEventListener('scroll', position, { capture: true, signal });
  return {
    dismiss: () => dismiss(),
    dismissWithin(region) { if (active && region.contains(active.trigger)) dismiss(); },
    refreshAccess,
    isBusy: () => !!active?.busy,
    destroy() { dismiss(); listeners.abort(); },
  };
}
