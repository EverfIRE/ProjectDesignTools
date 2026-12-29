import { access, realpath, stat } from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { networkInterfaces } from 'node:os';
import { isIP } from 'node:net';
import { validateProject } from '../public/core/operations.js';
import { isSmartPrintTextLayout, isSmartRichText } from '../public/core/smart-document-rich-text.js';
import { smartTableAttachmentMediaContainers, smartTableMediaReferences } from '../public/core/smart-document-media.js';
import { connectCDP, launchChromium } from './render-cdp.js';

export const RENDER_LIMITS = Object.freeze({
  minWidth: 320, maxWidth: 1920, minHeight: 240, maxHeight: 1440,
  maxDeviceScaleFactor: 2, maxCaptureWidth: 4096, maxCaptureDimension: 16384,
  maxPixels: 16000000, maxPngBytes: 32 * 1024 * 1024, maxLayoutBytes: 4 * 1024 * 1024,
  concurrency: 1, maxQueue: 4, timeoutMs: 30000, mediaTimeoutMs: 4000,
});
const ASSET_ID = /^a_[a-f0-9]{32}$/;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const SCRIPT_PATHS = new Set([
  '/core/smart-document.js','/core/smart-document-query.js','/core/smart-document-page-link.js','/core/smart-document-relation-sources.js','/core/smart-document-formula.js','/core/smart-document-lookup.js','/core/smart-document-tenure.js','/core/smart-document-duplicate-mark.js','/core/smart-document-accumulation.js','/smart-document-view.js','/smart-document-render.js','/smart-document-ui.js','/smart-document-flow.js','/core/smart-document-flow.js','/smart-document-rating.js','/smart-document-editor-state.js','/smart-document-page-picker.js',
  '/core/smart-document-media.js',
  '/smart-document-contact-actor.js',
  '/core/smart-document-contact-actor.js','/core/wps-identity.js','/core/workspace-origin.js','/core/escape-html.js',
  '/core/smart-document-wps-source.js',
  '/smart-document-wps-relation-reader.js','/smart-document-wps-attachment-access.js','/wps-login.js',
  '/core/smart-document-person-info.js','/core/smart-document-person-info-runtime.js','/smart-document-person-info-reader.js',
  '/core/smart-document-invoice.js','/core/smart-document-ocr.js','/core/smart-document-extraction.js','/core/portable-archive.js','/core/mindmap-deflate.js','/core/mindmap-limits.js',
  '/core/smart-document-attachment.js','/core/project-asset-types.js','/smart-document-attachment-controls.js','/smart-attachment-camera.js','/document-preview-zoom.js','/smart-document-attachment-batch.js','/smart-document-wps-cloud-picker.js','/core/smart-document-hyperlink.js',
  '/core/smart-document-parent-record.js','/smart-document-hierarchy.js','/smart-document-record-detail.js','/smart-document-linked-records.js',
  '/core/smart-document-cascade.js','/smart-document-email.js',
  '/core/smart-document-signature.js','/smart-document-signature-controls.js',
  '/core/smart-document-numeric-range.js','/core/smart-document-temporal-range.js','/core/smart-document-field-range.js','/core/smart-document-progress.js',
  '/core/smart-document-address.js','/core/smart-document-department.js','/core/smart-document-transform.js','/core/smart-document-chinese-number.js',
  '/core/smart-document-numeric-tools.js','/core/smart-document-field-compare.js','/core/smart-document-date-parse.js',
  '/core/smart-document-choice-reference.js','/core/smart-document-id-card.js','/core/smart-document-id-card-extract.js',
  '/smart-document-grid-freeze.js','/smart-document-field-groups.js','/smart-document-field-order.js','/smart-document-person-filter.js','/smart-document-condition-input.js','/smart-document-date-values.js',
  '/core/smart-document-button.js','/core/smart-document-automation.js','/core/smart-document-automation-events.js',
  '/core/smart-document-formula-format.js','/core/smart-document-formula-error.js','/core/smart-document-formula-conditional.js','/core/smart-document-formula-text.js','/core/smart-document-workdays.js',
  '/core/smart-document-temporal.js','/core/smart-document-bidirectional-link.js','/core/smart-document-rich-text.js','/smart-document-rich-text-controls.js','/smart-document-rich-text-editor.js','/smart-document-rich-text-find.js',
  '/smart-document-rich-text-mentions.js','/smart-document-rich-text-autosave.js','/smart-document-print-text-controls.js',
  '/vendor/univer/formula-preview.js','/core/formula-input.js','/formula-editor.js',
  '/page-icon.js', '/core/page-icon.js', '/core/spreadsheet-native.js', '/core/spreadsheet-address.js',
  '/model-space.js', '/core/board-edit.js', '/core/pen-types.js', '/pen-tools.js', '/member-avatars.js',
  '/local-media.js', '/ai-render.js', '/wiki-content.js','/pdf-block.js','/pdf-reader.js', '/inline-video.js', '/board/board-video-player.js', '/model-view.js', '/vendor/three/model.js', '/mermaid-theme.js', '/wiki-render.js', '/core/wiki-markdown.js', '/core/external-markdown.js', '/core/markdown-transfer.js', '/wiki-inline-text.js', '/wiki-inline-caption.js', '/wiki-ui.js', '/wiki-copy.js', '/clipboard.js','/extension-resource-ui.js',
  '/wiki-editor.js', '/block-source-picker.js', '/wiki-editor-preview.js', '/wiki-smart-text.js', '/wiki-home.js', '/wiki-frame.js', '/core/app-version.js', '/wiki-drafts.js', '/wiki-home-drafts.js', '/drafts.js',
  '/component-palette.js', '/core/block-placement.js', '/resource-drag.js',
  '/wiki-tags.js','/core/page-tags.js',
  '/core/resource-index.js', '/core/embedded-media.js', '/core/media-markdown.js',
  '/context-menu.js', '/resource-actions.js', '/project-navigation.js', '/typed-page-editor.js', '/core/typed-pages.js', '/home-placement.js', '/component-resize.js', '/core/component-size.js',
  '/smart-document-presence.js','/resource-presence.js','/core/smart-document-merge.js','/spreadsheet-merge.js','/spreadsheet-peers.js',
  '/canvas.js', '/edge-geometry.js', '/graph-collaboration.js', '/peer-layer.js', '/collaboration.js', '/icons.js', '/core/graph.js', '/core/graph-appearance.js', '/core/graph-navigation.js', '/core/graph-group-hierarchy.js', '/core/wiki.js', '/core/home.js',
  '/core/flow-sources.js','/core/document-archive.js','/core/document-authors.js','/core/paragraph-authors.js','/core/archive-codec.js','/core/operations.js','/core/ai-rules.js','/core/project-capabilities.js', '/core/model-notes.js', '/core/trash.js', '/core/resources.js', '/core/resource-references.js', '/core/visual-board.js', '/core/board-video.js', '/core/extension-resource.js','/core/wiki-links.js','/core/wiki-url.js', '/core/bounded-cache.js', '/core/plot.js','/core/formula.js','/core/plot-session.js','/plot-view.js','/draft-undo.js','/webgl-view.js','/core/gpu-case.js','/gpu-case-media.js','/gpu-live-input.js',
  '/core/render-archive.js','/material-assets.js','/material-view.js','/core/material-resource.js',
  '/spreadsheet-preview-controller.js','/spreadsheet-formula-preview.js','/core/spreadsheet-formula-preview.js','/core/spreadsheet-adapter.js',
  '/spreadsheet-data-view.js','/spreadsheet-floating.js','/smart-table-editor.js','/core/smart-table.js','/core/spreadsheet-views.js','/core/spreadsheet-chart-options.js','/core/spreadsheet-view-data.js','/core/smart-table-schema.js',
  '/spreadsheet-view.js','/spreadsheet-colors.js','/core/theme.js','/smart-document-workbook-find.js','/spreadsheet-io.js','/spreadsheet-worker.js','/core/spreadsheet.js','/core/rich-operations.js','/core/spreadsheet-edit.js','/core/spreadsheet-formula.js','/core/spreadsheet-archive.js',
  '/core/spreadsheet-io.js','/core/local-media.js','/core/wiki-render.js','/core/markdown-math.js','/core/wiki-import.js','/core/resource-import.js','/core/mindmap-import.js','/core/mindmap-operations.js',
  '/core/project-navigation.js','/core/project-access-modes.js','/core/project-automation.js','/core/smart-table-automation.js','/core/automation-actions.js','/core/template-blocks.js','/core/home-edit.js','/core/block-types.js','/core/webgl-galaxy-example.js',
  '/core/smart-document-editor-state.js','/core/smart-document-attachment-watermark.js','/core/smart-document-field-templates.js',
]);
const STYLE_PATHS = new Set([
  '/vendor/markdown/katex.min.css',
  '/pdf-block.css','/pdf-reader.css','/wiki-tags.css',
  '/smart-document-grid-edge.css','/smart-document-choice-cells.css','/smart-document-field-settings.css','/smart-document-notifications.css','/smart-document-contact-picker.css',
  '/smart-document-time-picker.css','/smart-document-record-link-picker.css','/smart-document-rating.css','/smart-document-progress.css','/smart-document-formula-editor.css',
  '/smart-document-record-link-list-settings.css',
  '/smart-document-rich-text.css','/smart-document-attachment.css','/smart-document-hyperlink.css','/smart-document-cascade.css','/smart-document-page-link.css','/smart-document-page-picker.css',
  '/smart-document-barcode.css','/smart-document-signature.css','/smart-document-button.css','/smart-document-date-picker.css','/smart-document-editor.css',
  '/smart-document-address.css',
  '/ai-render.css','/wiki.css','/wiki-home.css','/styles.css','/graph-canvas.css','/fonts.css','/spreadsheet.css','/plot.css','/webgl.css',
  '/workspace-navigation.css','/component-palette.css','/context-menu.css','/typed-page.css','/component-resize.css',
  '/spreadsheet-views.css','/smart-table-editor.css',
]);

export class RenderError extends Error {
  constructor(status, code, message, options) {
    super(message, options);
    this.name = 'RenderError';
    this.status = status;
    this.code = code;
  }
}

function invalid(message) { throw new RenderError(400, 'INVALID_RENDER_REQUEST', message); }
function record(value) { return value && typeof value === 'object' && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value)); }
function ownKeys(value, allowed, label) {
  if (!record(value)) invalid(`${label}必须是对象`);
  if (Object.keys(value).some(key => !allowed.includes(key))) invalid(`${label}含不支持的字段`);
}
function integer(value, min, max, label) {
  if (!Number.isInteger(value) || value < min || value > max) invalid(`${label}必须是 ${min} 到 ${max} 之间的整数`);
  return value;
}

/** Validates and copies the snapshot before it enters the render queue. */
export function normalizeRenderRequest(input = {}) {
  ownKeys(input, ['project', 'target', 'viewport', 'fullPage', 'format', 'sessionToken', 'signal'], '渲染请求');
  let project;
  try { project = validateProject(input.project); }
  catch (error) { throw new RenderError(400, 'INVALID_RENDER_PROJECT', `渲染项目无效：${error.message}`); }
  const target = input.target === undefined ? { kind: 'home' } : input.target;
  ownKeys(target, ['kind', 'id'], '渲染目标');
  if (!['home', 'page', 'document'].includes(target.kind)) invalid('渲染目标必须是 home、page 或 document');
  if (target.kind === 'home' && target.id !== undefined) invalid('项目首页不接受目标 ID');
  if (target.kind !== 'home') {
    if (typeof target.id !== 'string' || !/^[A-Za-z_][A-Za-z0-9_-]{0,63}$/.test(target.id)) invalid('渲染目标 ID 不合法');
    const entities = target.kind === 'page' ? project.pages : project.documents;
    if (!entities.some(entity => entity.id === target.id && (target.kind !== 'page' || !entity.archived))) throw new RenderError(404, 'RENDER_TARGET_NOT_FOUND', '渲染目标不存在或已归档');
  }
  const viewport = input.viewport === undefined ? {} : input.viewport;
  ownKeys(viewport, ['width', 'height', 'deviceScaleFactor'], '渲染视口');
  const width = integer(viewport.width === undefined ? 1280 : viewport.width, RENDER_LIMITS.minWidth, RENDER_LIMITS.maxWidth, '视口宽度');
  const height = integer(viewport.height === undefined ? 900 : viewport.height, RENDER_LIMITS.minHeight, RENDER_LIMITS.maxHeight, '视口高度');
  const deviceScaleFactor = integer(viewport.deviceScaleFactor === undefined ? 1 : viewport.deviceScaleFactor, 1, RENDER_LIMITS.maxDeviceScaleFactor, '像素比例');
  if (input.fullPage !== undefined && typeof input.fullPage !== 'boolean') invalid('fullPage 必须是布尔值');
  if (input.format !== undefined && input.format !== 'png') invalid('截图格式仅支持 png');
  if (input.sessionToken !== undefined && (typeof input.sessionToken !== 'string' || !TOKEN.test(input.sessionToken))) invalid('渲染媒体会话无效');
  if (input.signal !== undefined && !(input.signal instanceof AbortSignal)) invalid('signal 必须是 AbortSignal');
  return {
    project, target: { ...target }, viewport: { width, height, deviceScaleFactor },
    fullPage: input.fullPage ?? true, format: 'png', sessionToken: input.sessionToken, signal: input.signal,
  };
}

function systemBrowserPaths(platform, env) {
  if (platform === 'darwin') return [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  ];
  if (platform === 'win32') return [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA].filter(Boolean).flatMap(root => [
    path.win32.join(root, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.win32.join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.win32.join(root, 'Chromium', 'Application', 'chrome.exe'),
  ]);
  return ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable',
    '/usr/bin/microsoft-edge', '/usr/bin/microsoft-edge-stable', '/opt/google/chrome/chrome', '/opt/microsoft/msedge/msedge'];
}

/** No downloads, shared profiles, or remote browser services are used. */
export async function discoverBrowser({ browserPath, env = process.env, platform = process.platform, includeSystemPaths = true } = {}) {
  const explicit = browserPath ?? env.WENSHU_BROWSER_PATH;
  const candidates = [];
  if (explicit !== undefined && explicit !== '') {
    if (typeof explicit !== 'string' || !(platform === 'win32' ? path.win32 : path).isAbsolute(explicit)) {
      return { available: false, code: 'RENDER_BROWSER_UNAVAILABLE', message: 'WENSHU_BROWSER_PATH 必须是浏览器可执行文件的绝对路径' };
    }
    candidates.push({ executable: explicit, source: 'configured' });
  } else {
    const names = platform === 'win32' ? ['chrome.exe', 'msedge.exe', 'chromium.exe'] :
      ['chromium', 'chromium-browser', 'google-chrome', 'google-chrome-stable', 'microsoft-edge', 'microsoft-edge-stable', 'msedge'];
    const pathApi = platform === 'win32' ? path.win32 : path;
    for (const dir of (env.PATH ?? '').split(platform === 'win32' ? ';' : ':').filter(Boolean)) {
      if (pathApi.isAbsolute(dir)) for (const name of names) candidates.push({ executable: pathApi.join(dir, name), source: 'installed' });
    }
    if (includeSystemPaths) for (const executable of systemBrowserPaths(platform, env)) candidates.push({ executable, source: 'installed' });
  }
  for (const candidate of candidates) {
    try {
      await access(candidate.executable, platform === 'win32' ? constants.F_OK : constants.X_OK);
      if (!(await stat(candidate.executable)).isFile()) continue;
      const executable = await realpath(candidate.executable);
      return { available: true, executable, name: path.basename(candidate.executable), source: candidate.source };
    } catch { /* Keep looking, except that an explicit path never falls back to another browser. */ }
  }
  return { available: false, code: 'RENDER_BROWSER_UNAVAILABLE', message:
    explicit ? 'WENSHU_BROWSER_PATH 指定的浏览器不存在或不可执行' : '未找到本机 Chrome、Edge 或 Chromium；请安装浏览器或配置 WENSHU_BROWSER_PATH' };
}

function numericHost(value) {
  if (typeof value !== 'string') return null;
  const host = value.replace(/^\[|\]$/g, '').split('%')[0];
  if (isIP(host) === 4) return host;
  if (isIP(host) === 6) return new URL(`http://[${host}]`).hostname.slice(1, -1);
  return null;
}

/** The URL comes from server configuration, never the HTTP render body. Local
 * interface matching supports LAN-only binds without accepting remote origins. */
export function normalizeRenderBaseUrl(value, { interfaces } = {}) {
  let url;
  try { url = new URL(value); } catch { /* Rejected below. */ }
  if (!url || !['http:', 'https:'].includes(url.protocol) ||
      url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new RenderError(503, 'RENDER_ORIGIN_UNAVAILABLE', '渲染服务只接受当前应用的本机数字地址');
  }
  if (url.hostname === 'localhost') url.hostname = '127.0.0.1';
  const host = numericHost(url.hostname);
  const loopback = host === '::1' || (isIP(host ?? '') === 4 && host.startsWith('127.'));
  if (!host || ['0.0.0.0', '::'].includes(host)) {
    throw new RenderError(503, 'RENDER_ORIGIN_UNAVAILABLE', '渲染服务地址必须是回环地址或本机网卡的数字地址');
  }
  if (!loopback) {
    try { interfaces ??= networkInterfaces(); }
    catch (error) { throw new RenderError(503, 'RENDER_ORIGIN_UNAVAILABLE', '无法验证本机网卡地址；请允许读取网络接口，或将应用绑定到回环地址或 0.0.0.0', { cause: error }); }
    const local = new Set(Object.values(interfaces).flatMap(entries => (entries ?? []).map(entry => numericHost(entry.address))).filter(Boolean));
    if (!local.has(host)) throw new RenderError(503, 'RENDER_ORIGIN_UNAVAILABLE', '渲染服务地址必须是回环地址或本机网卡的数字地址');
  }
  return url.origin;
}

export function referencedAssetIds(project, origin) {
  const assets = new Set(), prefix = `/api/projects/${project.id}/assets/`;
  const attachmentContainers = new Set(smartTableAttachmentMediaContainers(project));
  function addAssetUrl(value) {
    try {
      const url = new URL(value, origin);
      if (url.origin === origin && !url.username && !url.password && url.pathname.startsWith(prefix) && ASSET_ID.test(url.pathname.slice(prefix.length))) {
        assets.add(url.pathname.slice(prefix.length));
      }
    } catch { /* Not a URL eligible for the renderer. */ }
  }
  const visit = value => {
    if (typeof value === 'string') {
      if (ASSET_ID.test(value)) assets.add(value);
      // Also handles own-project URLs in Markdown; absolute URLs must match this app origin.
      for (const match of value.matchAll(/(?:https?:\/\/[^\s<>"'()\[\]]+)?\/api\/projects\/[A-Za-z_][A-Za-z0-9_-]{0,63}\/assets\/a_[a-f0-9]{32}/g)) {
        addAssetUrl(match[0]);
      }
    } else if (Array.isArray(value)) value.forEach(visit);
    else if (record(value) && !isSmartRichText(value) && !isSmartPrintTextLayout(value) && !attachmentContainers.has(value)) {
      Object.values(value).forEach(visit);
    }
  };
  visit(project);
  for (const reference of smartTableMediaReferences(project)) addAssetUrl(reference);
  return assets;
}

/** Every request and redirect is checked, including loopback and same-origin API URLs. */
export function createRenderNetworkPolicy({ origin, project, mainFrameId }) {
  origin = normalizeRenderBaseUrl(origin);
  const assets = referencedAssetIds(project, origin), assetPrefix = `/api/projects/${project.id}/assets/`;
  return ({ request, resourceType, frameId, redirectedRequestId }) => {
    const deny = reason => ({ allowed: false, reason });
    if (redirectedRequestId) return deny('redirect');
    if (!request || !['GET', 'HEAD'].includes(request.method)) return deny('method');
    let url;
    try { url = new URL(request.url); } catch { return deny('url'); }
    if (url.origin !== origin || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) return deny('external');
    if (url.search || url.hash || /[%\\\u0000-\u0020]/.test(url.pathname)) return deny('url');
    if (resourceType === 'Document') {
      return url.pathname === '/ai-render.html' && (!mainFrameId || frameId === mainFrameId) ? { allowed: true } : deny('navigation');
    }
    if (resourceType === 'Other' && url.pathname === '/vendor/univer/formula-preview.js') return { allowed: true };
    if (resourceType === 'Script') return SCRIPT_PATHS.has(url.pathname) ||
      /^\/vendor\/(markdown|mermaid|echarts)\/(?:[A-Za-z0-9_-][A-Za-z0-9_.-]*\/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*\.m?js$/.test(url.pathname) ? { allowed: true } : deny('script');
    if (resourceType === 'Stylesheet') return STYLE_PATHS.has(url.pathname) ? { allowed: true } : deny('style');
    if (resourceType === 'Font' && /^\/vendor\/markdown\/fonts\/KaTeX_[\w-]+\.(?:woff2?|ttf)$/.test(url.pathname)) return { allowed: true };
    if (['Image', 'Media'].includes(resourceType) && url.pathname.startsWith(assetPrefix)) {
      return assets.has(url.pathname.slice(assetPrefix.length)) ? { allowed: true } : deny('asset');
    }
    if (['Image','Other'].includes(resourceType) && url.pathname === '/favicon.svg') return { allowed: true };
    if (['Image', 'Media', 'Font'].includes(resourceType) &&
        /^\/assets\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_.-]+\.(png|jpe?g|gif|webp|mp4|webm|ogg|woff2?|ttf|otf)$/.test(url.pathname)) return { allowed: true };
    return deny('resource');
  };
}

export function screenshotBounds(documentSize, viewport, fullPage) {
  if (![documentSize?.width, documentSize?.height].every(value => Number.isFinite(value) && value > 0)) {
    throw new RenderError(502, 'RENDER_LAYOUT_INVALID', '浏览器返回的页面尺寸无效');
  }
  const desiredWidth = fullPage ? Math.max(viewport.width, Math.ceil(documentSize.width)) : viewport.width;
  const desiredHeight = fullPage ? Math.max(viewport.height, Math.ceil(documentSize.height)) : viewport.height;
  const width = Math.min(desiredWidth, RENDER_LIMITS.maxCaptureWidth);
  const height = Math.min(desiredHeight, RENDER_LIMITS.maxCaptureDimension,
    Math.floor(RENDER_LIMITS.maxPixels / (width * viewport.deviceScaleFactor ** 2)));
  return { x: 0, y: 0, width, height, scale: 1, clipped: width < desiredWidth || height < desiredHeight,
    pixelWidth: width * viewport.deviceScaleFactor, pixelHeight: height * viewport.deviceScaleFactor };
}

export function pngDimensions(png) {
  if (!Buffer.isBuffer(png) || png.length < 45 || png.length > RENDER_LIMITS.maxPngBytes ||
      !png.subarray(0, 8).equals(PNG_SIGNATURE) || png.readUInt32BE(8) !== 13 || png.toString('ascii', 12, 16) !== 'IHDR' ||
      !png.subarray(-12).equals(Buffer.from([0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130]))) {
    throw new RenderError(502, 'RENDER_IMAGE_INVALID', '浏览器未返回有效的 PNG 截图');
  }
  const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
  if (!width || !height || width * height > RENDER_LIMITS.maxPixels) throw new RenderError(502, 'RENDER_IMAGE_INVALID', '浏览器截图超出像素限制');
  return { width, height };
}

function renderError(error) {
  if (error instanceof RenderError) return error;
  if (error?.code === 'RENDER_TIMEOUT') return new RenderError(504, 'RENDER_TIMEOUT', '页面渲染超时，请缩小页面或稍后重试', { cause: error });
  if (error?.code === 'RENDER_CANCELLED' || error?.name === 'AbortError') return new RenderError(499, 'RENDER_CANCELLED', '页面渲染已取消', { cause: error });
  if (error?.code === 'RENDER_BROWSER_START_FAILED') return new RenderError(503, error.code, error.message, { cause: error });
  if (error?.code === 'RENDER_CLEANUP_FAILED') return new RenderError(502,error.code,'独立渲染浏览器未能完成清理，请检查本机进程权限后重试',{cause:error});
  return new RenderError(502, 'RENDER_FAILED', '页面渲染失败，请检查本机浏览器和阅读页面资源', { cause: error });
}

// These functions are fixed application code. User data only travels in CDP arguments.value.
async function renderSnapshot(payload) {
  if (typeof globalThis.WenShuRender?.render !== 'function') throw new Error('Render bridge is unavailable');
  return await globalThis.WenShuRender.render(payload);
}
async function measureSnapshot() {
  window.scrollTo(0, 0);
  for (const media of document.querySelectorAll('video, audio')) media.pause();
  for (const animation of document.getAnimations()) animation.pause();
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  if (typeof globalThis.WenShuRender?.measure !== 'function') throw new Error('Render measurement is unavailable');
  return await globalThis.WenShuRender.measure();
}

function remoteValue(result) {
  if (result.exceptionDetails || result.result?.subtype === 'error') throw new RenderError(502, 'RENDER_PAGE_FAILED', '阅读页面无法完成渲染或布局测量');
  return result.result?.value;
}

async function navigate(cdp, sessionId, url, signal) {
  const loaded = new Set();
  let loaderId, resolveLoad, rejectLoad;
  const promise = new Promise((resolve, reject) => { resolveLoad = resolve; rejectLoad = reject; });
  // Attach a handler immediately: an abort may precede the Page.navigate reply.
  promise.catch(() => {});
  const remove = cdp.on('Page.lifecycleEvent', (event, session) => {
    if (session !== sessionId || event.name !== 'load') return;
    loaded.add(event.loaderId);
    if (loaderId === event.loaderId) resolveLoad();
  });
  const abort = () => rejectLoad(signal.reason);
  signal.addEventListener('abort', abort, { once: true });
  try {
    const result = await cdp.send('Page.navigate', { url }, sessionId);
    if (result.errorText || result.isDownload || !result.loaderId) throw new RenderError(502, 'RENDER_PAGE_UNAVAILABLE', '无法加载本机阅读渲染页面',
      { cause: new Error(result.errorText ?? 'Unexpected navigation response') });
    loaderId = result.loaderId;
    if (loaded.has(loaderId)) resolveLoad();
    if (signal.aborted) throw signal.reason;
    await promise;
  } finally { remove(); signal.removeEventListener('abort', abort); }
}

function warningCollector() {
  const warnings = [], keys = new Set();
  return {
    add(warning) {
      if (warnings.length >= 50) return;
      const value = typeof warning === 'string' ? { code: 'RENDER_WARNING', message: warning.slice(0, 500) } : warning;
      if (!record(value)) return;
      const key = JSON.stringify(value);
      if (!keys.has(key)) { keys.add(key); warnings.push(value); }
    },
    values: warnings,
  };
}

function warningURL(value) {
  try { const url = new URL(value); return `${url.protocol}//${url.host}${url.pathname}`.slice(0, 240); }
  catch { return '(invalid URL)'; }
}

/** Capture pixels and DOM measurements from the same immutable reader instance. */
export async function captureWithChromium({ browser, origin, request, signal, noSandbox = false, tlsPin, launch = launchChromium, connect = connectCDP }) {
  origin = normalizeRenderBaseUrl(origin);
  const child = await launch({ executable: browser.executable, signal, noSandbox, tlsPin, selfHost: numericHost(new URL(origin).hostname) });
  let cdp;
  const warnings = warningCollector(), networkTasks = new Set();
  let interceptionError, requiredResourceError;
  try {
    cdp = await connect(child.webSocketUrl, { signal, timeoutMs: 30000 });
    const { browserContextId } = await cdp.send('Target.createBrowserContext', { disposeOnDetach: true });
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const send = (method, params) => cdp.send(method, params, sessionId);
    await send('Page.enable');
    await send('Page.setLifecycleEventsEnabled', { enabled: true });
    await send('Runtime.enable');
    await send('Network.enable', { maxTotalBufferSize: 1024 * 1024, maxResourceBufferSize: 256 * 1024 });
    await send('Network.setCacheDisabled', { cacheDisabled: true });
    await send('Network.setBypassServiceWorker', { bypass: true });
    await send('Network.setBlockedURLs', { urls: ['file:*', 'ftp:*', 'ws:*', 'wss:*'] });
    const { frameTree } = await send('Page.getFrameTree');
    const policy = createRenderNetworkPolicy({ origin, project: request.project, mainFrameId: frameTree.frame.id });
    const requiredResource = type => ['Document', 'Script', 'Stylesheet'].includes(type);
    const requireResources = () => { if (requiredResourceError) throw requiredResourceError; };
    const failedResource = (type, url, status) => {
      warnings.add({ code: 'RESOURCE_FAILED', resourceType: type, ...(url ? { url: warningURL(url) } : {}),
        ...(status ? { status } : {}), message: '渲染资源加载失败' });
      if (requiredResource(type)) requiredResourceError ??= new RenderError(502, 'RENDER_RESOURCE_FAILED', '阅读页面必需的资源加载失败，请检查应用静态文件');
    };
    cdp.on('Network.responseReceived', (event, session) => {
      if (session === sessionId && event.response?.status >= 400) failedResource(event.type, event.response.url, event.response.status);
    });
    cdp.on('Network.loadingFailed', (event, session) => {
      if (session === sessionId && requiredResource(event.type)) failedResource(event.type);
    });
    cdp.on('Fetch.requestPaused', (event, session) => {
      if (session !== sessionId) return;
      const decision = policy(event);
      if (!decision.allowed) warnings.add({ code: 'RESOURCE_BLOCKED', reason: decision.reason,
        url: warningURL(event.request?.url), message: '渲染环境已阻止未获允许的资源请求' });
      const task = send(decision.allowed ? 'Fetch.continueRequest' : 'Fetch.failRequest',
        { requestId: event.requestId, ...(decision.allowed ? {} : { errorReason: 'BlockedByClient' }) }).catch(error => {
          interceptionError ??= error;
        }).finally(() => networkTasks.delete(task));
      networkTasks.add(task);
    });
    await send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] });
    await send('Emulation.setDeviceMetricsOverride', { ...request.viewport, mobile: false });
    await send('Emulation.setEmulatedMedia', { media: 'screen', features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    if (request.sessionToken) {
      const result = await send('Network.setCookie', {
        name: `lw_media_${request.project.id}`, value: request.sessionToken, url: `${origin}/api/projects/${request.project.id}/assets/`,
        path: `/api/projects/${request.project.id}/assets`, httpOnly: true, sameSite: 'Strict', secure: origin.startsWith('https:'),
      });
      if (result.success === false) throw new RenderError(502, 'RENDER_MEDIA_SESSION_FAILED', '无法设置当前项目的只读媒体会话');
    }
    await navigate(cdp, sessionId, `${origin}/ai-render.html`, signal);
    requireResources();
    const globalObject = await send('Runtime.evaluate', { expression: 'globalThis', objectGroup: 'wenshu-render' });
    if (!globalObject.result?.objectId) throw new RenderError(502, 'RENDER_PAGE_FAILED', '阅读页面上下文不可用');
    const call = async (fn, value) => remoteValue(await send('Runtime.callFunctionOn', {
      objectId: globalObject.result.objectId, functionDeclaration: fn.toString(),
      arguments: value === undefined ? [] : [{ value }], awaitPromise: true, returnByValue: true,
    }));
    const rendered = await call(renderSnapshot, {
      project: request.project, target: request.target, viewport: request.viewport,
      options: { readonly: true, assetTimeoutMs: RENDER_LIMITS.mediaTimeoutMs, externalMedia: false, animations: false },
    });
    for (const warning of rendered?.warnings ?? []) warnings.add(warning);
    // Incomplete media cannot keep loading and move the layout after measurement.
    await send('Page.stopLoading');
    const measured = await call(measureSnapshot);
    const layout = measured?.layout ?? measured;
    for (const warning of measured?.warnings ?? []) warnings.add(warning);
    if (!record(layout) || Buffer.byteLength(JSON.stringify(layout)) > RENDER_LIMITS.maxLayoutBytes) {
      throw new RenderError(502, 'RENDER_LAYOUT_INVALID', '阅读页面返回的布局无效或超出大小限制');
    }
    const metrics = await send('Page.getLayoutMetrics');
    const contentSize = metrics.cssContentSize;
    const bounds = screenshotBounds(contentSize, request.viewport, request.fullPage);
    if (bounds.clipped) warnings.add({ code: 'SCREENSHOT_CLIPPED', message: '页面超出截图尺寸或像素限制，已返回从左上角开始的可见范围',
      document: { width: contentSize.width, height: contentSize.height }, clip: { x: 0, y: 0, width: bounds.width, height: bounds.height } });
    const captured = await send('Page.captureScreenshot', {
      format: 'png', fromSurface: true, captureBeyondViewport: true,
      clip: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height, scale: 1 },
    });
    if (typeof captured.data !== 'string' || captured.data.length > Math.ceil(RENDER_LIMITS.maxPngBytes / 3) * 4) {
      throw new RenderError(502, 'RENDER_IMAGE_INVALID', '浏览器截图超出输出大小限制');
    }
    const png = Buffer.from(captured.data, 'base64'), pixels = pngDimensions(png);
    if (pixels.width !== bounds.pixelWidth || pixels.height !== bounds.pixelHeight) {
      throw new RenderError(502, 'RENDER_IMAGE_INVALID', '浏览器截图尺寸与页面测量不一致');
    }
    await Promise.all(networkTasks);
    if (interceptionError) throw interceptionError;
    requireResources();
    if (signal.aborted) throw signal.reason;
    return { png, warnings: warnings.values, layout: {
      ...layout, projectId: request.project.id, revision: request.project.revision, target: request.target,
      coordinateSystem: 'document-css-pixels', viewport: request.viewport,
      document: { width: contentSize.width, height: contentSize.height },
      screenshot: { format: 'png', fullPage: request.fullPage, clipped: bounds.clipped,
        clip: { x: 0, y: 0, width: bounds.width, height: bounds.height }, ...pixels },
      warnings: warnings.values, renderedAt: new Date().toISOString(),
    } };
  } finally {
    cdp?.close();
    await child.dispose();
  }
}

/** Bounded, cancellable rendering service. Driver hooks are server-local test seams, never API options. */
export function createPageRenderer({ baseUrl, getBaseUrl, browserPath, tlsPin, env = process.env,
  concurrency = RENDER_LIMITS.concurrency, maxQueue = RENDER_LIMITS.maxQueue, timeoutMs = RENDER_LIMITS.timeoutMs,
  noSandbox = env.WENSHU_RENDER_NO_SANDBOX === '1', browserResolver = discoverBrowser, driver = captureWithChromium } = {}) {
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 2 || !Number.isInteger(maxQueue) || maxQueue < 0 || maxQueue > 8 ||
      !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60000) throw new TypeError('Invalid render service limits');
  if (typeof noSandbox !== 'boolean') throw new TypeError('noSandbox must be a boolean');
  const queue = [], active = new Set(), tasks = new Set();
  let closing = false, closePromise;
  const resolveBrowser = () => browserResolver({ browserPath, env });
  const cancelError = () => new RenderError(499, 'RENDER_CANCELLED', '页面渲染已取消');

  function pump() {
    while (!closing && active.size < concurrency && queue.length) {
      const job = queue.shift();
      if (job.controller.signal.aborted) continue;
      active.add(job);
      const task = (async () => {
        try {
          const browser = await resolveBrowser();
          if (job.controller.signal.aborted) throw job.controller.signal.reason;
          if (!browser.available) throw new RenderError(503, browser.code ?? 'RENDER_BROWSER_UNAVAILABLE', browser.message);
          const origin = normalizeRenderBaseUrl(typeof getBaseUrl === 'function' ? await getBaseUrl() : baseUrl);
          const result = await driver({ browser, origin, request: job.request, signal: job.controller.signal, noSandbox, tlsPin });
          if (job.controller.signal.aborted) throw job.controller.signal.reason;
          job.finish(null, result);
        } catch (error) { job.finish(renderError(error)); }
        finally { active.delete(job); pump(); }
      })();
      tasks.add(task);
      task.finally(() => tasks.delete(task));
    }
  }

  async function status() {
    const browser = await resolveBrowser();
    let originError;
    if (browser.available && !closing) {
      try { normalizeRenderBaseUrl(typeof getBaseUrl === 'function' ? await getBaseUrl() : baseUrl); }
      catch (error) { originError = error instanceof RenderError ? error : new RenderError(503, 'RENDER_ORIGIN_UNAVAILABLE', '无法取得当前应用的本机地址'); }
    }
    return {
      available: browser.available && !originError && !closing, engine: 'chromium', mode: 'local-isolated',
      browser: browser.available ? { name: browser.name, source: browser.source } : null,
      ...(!browser.available ? { code: browser.code, message: browser.message } : {}),
      ...(originError ? { code: originError.code, message: originError.message } : {}),
      ...(closing ? { code: 'RENDER_CLOSED', message: '渲染服务已关闭' } : {}),
      externalNetwork: false, sandbox: !noSandbox, active: active.size, queued: queue.length,
      limits: { ...RENDER_LIMITS, concurrency, maxQueue, timeoutMs },
    };
  }

  return {
    status, getStatus: status,
    async capture(input) {
      if (closing) throw new RenderError(503, 'RENDER_CLOSED', '渲染服务已关闭');
      if (input?.signal instanceof AbortSignal && input.signal.aborted) throw cancelError();
      if (active.size >= concurrency && queue.length >= maxQueue) throw new RenderError(429, 'RENDER_BUSY', '渲染队列已满，请稍后重试');
      const request = normalizeRenderRequest(input);
      return await new Promise((resolve, reject) => {
        const controller = new AbortController();
        let settled = false;
        const externalAbort = () => controller.abort(cancelError());
        const job = { request, controller, finish(error, value) {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          request.signal?.removeEventListener('abort', externalAbort);
          controller.signal.removeEventListener('abort', onAbort);
          if (error) reject(error); else resolve(value);
        } };
        const onAbort = () => {
          const index = queue.indexOf(job);
          if (index >= 0) queue.splice(index, 1);
          // An active driver still owns its browser and temporary profile. Its
          // awaited finally must finish (or report a cleanup failure) first.
          if(!active.has(job))job.finish(renderError(controller.signal.reason));
          pump();
        };
        const timer = setTimeout(() => controller.abort(new RenderError(504, 'RENDER_TIMEOUT', '页面渲染超时，请缩小页面或稍后重试')), timeoutMs);
        controller.signal.addEventListener('abort', onAbort, { once: true });
        request.signal?.addEventListener('abort', externalAbort, { once: true });
        queue.push(job);
        if (request.signal?.aborted) externalAbort(); else pump();
      });
    },
    close() {
      return closePromise ??= (async () => {
        closing = true;
        const error = new RenderError(503, 'RENDER_CLOSED', '渲染服务已关闭');
        for (const job of [...queue, ...active]) job.controller.abort(error);
        await Promise.allSettled([...tasks]);
      })();
    },
  };
}
