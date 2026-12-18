import { normalizeSmartAttachments } from './core/smart-document-attachment.js';
import { PROJECT_ASSET_MIME_EXTENSIONS, projectAssetFileLimit, projectAssetMime, projectAssetPdfPreviewUrl,
  WORD_ATTACHMENT_PREVIEW_FORMATS, XML_PRESENTATION_ATTACHMENT_FORMATS } from './core/project-asset-types.js';
import { splitSmartTableMediaReference } from './core/smart-document-media.js';
import { projectTransferTimeout, STANDARD_REQUEST_BODY_MS } from './core/project-transfer-deadlines.js';
import { spreadsheetAttachmentLimit } from './core/spreadsheet.js';
import { registerLocalMedia } from './local-media.js';

const assetId = /^a_[a-f0-9]{32}$/;
async function attachmentDeadline(work, timeoutMs, callerSignal, message) {
  callerSignal?.throwIfAborted();
  const controller = new AbortController(), { signal } = controller;
  const abort = () => controller.abort(callerSignal.reason);
  let onAbort;
  const cancelled = new Promise((_, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
  });
  callerSignal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(() => controller.abort(Error(message)), timeoutMs);
  try { return await Promise.race([Promise.resolve().then(() => work(signal)), cancelled]); }
  finally {
    clearTimeout(timer);
    callerSignal?.removeEventListener('abort', abort);
    signal.removeEventListener('abort', onAbort);
    controller.abort();
  }
}

async function readAttachmentBytes(response, limit, signal, check, label) {
  const length = response.headers.get('content-length');
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > limit)) return null;
  if (!response.body) throw Error(label + '未返回原始文件内容');
  const reader = response.body.getReader();
  let body = new Uint8Array(Math.min(Number(length) || 0, 64 * 1024));
  let bytes = 0, finished = false;
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    for (;;) {
      check();
      let chunk;
      try { chunk = await reader.read(); }
      catch { check(); throw Error('读取' + label + '失败'); }
      check();
      if (chunk.done) { finished = true; break; }
      if (!(chunk.value instanceof Uint8Array)) throw Error(label + '未返回原始文件内容');
      const total = bytes + chunk.value.byteLength;
      if (total > limit) return null;
      if (total > body.length) {
        const grown = new Uint8Array(Math.min(limit, Math.max(total, 2 * body.length)));
        grown.set(body);
        body = grown;
      }
      body.set(chunk.value, bytes);
      bytes = total;
    }
  } finally {
    signal.removeEventListener('abort', cancel);
    if (!finished) cancel();
    reader.releaseLock();
  }
  return body.subarray(0, bytes);
}

export function createSmartAttachmentSource(session, origin, assertCurrent, assertReadable, {
  fetchWorkbook = globalThis.fetch,
  fetchDocument = globalThis.fetch,
  canDownload = () => !origin.shared || session.room?.access?.canDownload !== false,
} = {}) {
  if (!origin.projectId || !origin.shared && (!origin.localId || typeof session.putLocalAsset !== 'function')) return {};
  const assetsUrl = `/api/projects/${encodeURIComponent(origin.projectId)}/assets`;

  function projectAsset(asset, shared) {
    if (!assetId.test(asset?.id ?? '')) throw Error('媒体服务返回了无效的附件 ID');
    const url = shared ? `${assetsUrl}/${asset.id}` : `local-asset:${asset.id}`;
    if (asset.url !== undefined && asset.url !== url) throw Error('媒体服务返回了无效的附件地址');
    return normalizeSmartAttachments([{ url, name: asset.name, mime: asset.mime, size: asset.size }])[0];
  }

  async function serverRequest(suffix, init, check) {
    check();
    const room = session.room, token = room?.token;
    if (!token || room.projectId !== origin.projectId) throw Error('当前会话未获得项目附件访问授权');
    const timeout = AbortSignal.timeout(init.body ? projectTransferTimeout(init.body.size, STANDARD_REQUEST_BODY_MS) : 30000);
    const response = await fetch(assetsUrl + suffix, {
      ...init, headers: { Authorization: `Bearer ${token}`, ...init.headers },
      redirect: 'error', signal: init.signal ? AbortSignal.any([init.signal, timeout]) : timeout,
    });
    const body = await response.json().catch(() => null);
    check();
    if (session.room?.token !== token || session.room?.projectId !== origin.projectId) throw Error('项目会话已改变');
    if (!response.ok || !body) throw Error(body?.message || body?.error || '附件服务请求失败');
    return body;
  }

  function previewAttachment(file, formats) {
    if (file?.wpsSource || typeof file?.url !== 'string') return null;
    const mime = projectAssetMime(file.name, file.mime), format = PROJECT_ASSET_MIME_EXTENSIONS[mime];
    if (!formats.includes(format)) return null;
    const path = file.url.split(/[?#]/, 1)[0], reference = splitSmartTableMediaReference(path);
    if (!reference || reference.pathname !== path) return null;
    if (origin.shared) {
      if (reference.projectId !== origin.projectId || !path.startsWith(assetsUrl + '/')
        || !assetId.test(path.slice(assetsUrl.length + 1))) return null;
    } else if (!reference.localAssetId) return null;
    return { path, mime, format };
  }

  function capturePreviewAccess(label) {
    const token = origin.shared ? session.room?.token : undefined;
    const assertAccess = () => {
      assertReadable();
      if (origin.shared) {
        const room = session.room;
        if (!token || session.blocked || room?.token !== token || room.projectId !== origin.projectId
          || origin.clientId !== undefined && room.clientId !== origin.clientId) throw Error('当前工程附件访问授权已改变');
      } else if (session.room || session.activeLocalProjectId !== origin.localId) {
        throw Error(`读取${label}附件时工程已改变`);
      }
    };
    return { token, assertAccess };
  }

  async function readRangedAttachment({ path, mime, format }, { fetchAsset, label, load, render }, signal) {
    const { token, assertAccess } = capturePreviewAccess(label);
    const check = () => { signal?.throwIfAborted(); assertAccess(); };
    let localAsset;
    const parts = await attachmentDeadline(async readSignal => {
      const checkRead = () => { readSignal.throwIfAborted(); check(); };
      checkRead();
      if (!origin.shared) {
        localAsset = await readLocalAsset(path, checkRead, check);
        return load(localAsset.blob.size, async (offset, length) => {
          checkRead();
          const bytes = new Uint8Array(await localAsset.blob.slice(offset, offset + length).arrayBuffer());
          checkRead();
          return bytes;
        });
      }

      async function request(method, range, etag) {
        checkRead();
        const response = await fetchAsset(path, {
          method, headers: { Authorization: `Bearer ${token}`, ...(range ? { Range: range } : {}), ...(etag ? {'If-Match':etag} : {}) },
          credentials: 'omit', redirect: 'error', mode: 'same-origin', cache: 'no-store', signal: readSignal,
        }).catch(() => { checkRead(); throw Error(`读取${label}失败`); });
        try {
          checkRead();
          if (response.redirected || projectAssetMime('', response.headers.get('content-type') ?? '') !== mime) {
            throw Error(`无法读取原始 ${format.toUpperCase()} 附件`);
          }
          return response;
        } catch (error) {
          if (response.body) void response.body.cancel().catch(() => {});
          throw error;
        }
      }

      const head = await request('HEAD');
      const etag = head.headers.get('etag');
      const length = head.headers.get('content-length');
      if (head.status !== 200 || !/^\d+$/u.test(length ?? '')) throw Error(`无法读取 ${format.toUpperCase()} 大小，请下载原件`);
      const size = Number(length);
      return load(size, async (offset, length) => {
        const end = offset + length - 1;
        const part = await request('GET', `bytes=${offset}-${end}`, etag);
        try {
          if (part.status !== 206 || part.headers.get('content-range') !== `bytes ${offset}-${end}/${size}`) {
            throw Error(`无法按范围读取${label}，请下载原件`);
          }
          const bytes = await readAttachmentBytes(part, length, readSignal, checkRead, label);
          if (!bytes || bytes.length !== length) throw Error(`${label}数据不完整，请下载原件`);
          return bytes;
        } finally {
          if (part.body && !part.bodyUsed) void part.body.cancel().catch(() => {});
        }
      });
    }, 15000, signal, `读取${label}超时`);
    if (localAsset && !await localAsset.isCurrent()) throw Error(`读取时本机${label}附件已改变`);
    check();
    const preview = await render(parts);
    try { check(); return preview; }
    catch (error) { preview?.dispose?.(); throw error; }
  }

  async function readPreview(file, { formats, label, fetchAsset, render }, { signal, document } = {}) {
    const attachment = previewAttachment(file, formats);
    if (!attachment) throw Error(`此附件地址不支持${label}预览`);
    const { path, mime, format } = attachment;
    if (format === 'zip') return readRangedAttachment(attachment, {
      fetchAsset, label:'压缩包目录',
      async load(size, read) {
        const { listProjectZipDirectory } = await import('./core/project-asset-validation.js');
        return listProjectZipDirectory(size, read);
      },
      async render(entries) {
        const { renderZipAttachmentDirectory } = await import('./zip-attachment-preview.js');
        return renderZipAttachmentDirectory(entries, document);
      },
    }, signal);
    if (format === 'key') return readRangedAttachment(attachment, {
      fetchAsset, label: 'Keynote',
      async load(size, read) {
        const { readProjectKeynotePreview } = await import('./core/project-asset-validation.js');
        return readProjectKeynotePreview(size, read);
      },
      async render(bytes) {
        const element = document.createElement('div');
        const image = document.createElement('img');
        const urls = document.defaultView.URL;
        const url = urls.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
        element.dataset.attachmentKeynotePreview = '';
        image.alt = 'Keynote 文件内预览图';
        image.src = url;
        const dispose = () => {
          image.removeAttribute('src');
          urls.revokeObjectURL(url);
        };
        try {
          await image.decode();
          signal?.throwIfAborted();
        } catch (error) {
          dispose();
          signal?.throwIfAborted();
          throw Error('Keynote 预览图无法显示，请下载原件', { cause: error });
        }
        element.append(image);
        return { element, dispose };
      },
    }, signal);
    const { bytes: limit, label: sizeLabel } = spreadsheetAttachmentLimit(format);
    if (format === 'pptx' && (file.size === undefined || file.size > limit)) {
      return readRangedAttachment(attachment, {
        fetchAsset, label:'演示文稿',
        async load(size, read) {
          const { readProjectPresentationParts } = await import('./core/project-asset-validation.js');
          return readProjectPresentationParts(size, read);
        },
        async render(entries) {
          const { renderPptxParts } = await import('./pptx-attachment-preview.js');
          return renderPptxParts(entries, document, { signal });
        },
      }, signal);
    }
    const { token, assertAccess } = capturePreviewAccess(label);
    const check = () => { signal?.throwIfAborted(); assertAccess(); };
    check();
    const sizeError = `${label}附件超过 ${sizeLabel}，无法预览`;
    if (file.size > limit) throw Error(sizeError);
    let repository, localAsset;
    const bytes = await attachmentDeadline(async readSignal => {
      const checkRead = () => { readSignal.throwIfAborted(); check(); };
      checkRead();
      let response;
      if (origin.shared) {
        response = await fetchAsset(path, {
          headers: { Authorization: `Bearer ${token}` },
          credentials: 'omit', redirect: 'error', mode: 'same-origin', cache: 'no-store', signal: readSignal,
        }).catch(() => { checkRead(); throw Error(`读取${label}附件失败`); });
      } else {
        repository = session.requireLocalRepository();
        localAsset = await repository.readAssetBlob(origin.localId, path);
        checkRead();
        if (localAsset.blob.size > limit) throw Error(sizeError);
        response = new Response(localAsset.blob);
      }
      try {
        checkRead();
        if (response.redirected || response.status !== 200
          || projectAssetMime('', response.headers.get('content-type') ?? '') !== mime) throw Error(`无法读取原始 ${format.toUpperCase()} 附件`);
        const data = await readAttachmentBytes(response, limit, readSignal, checkRead, `${label}附件`);
        if (!data) throw Error(sizeError);
        return data;
      } finally {
        if (response.body && !response.bodyUsed) void response.body.cancel().catch(() => {});
      }
    }, 15000, signal, `读取${label}附件超时`);
    check();
    const preview = await render(bytes, { format, signal, document, check });
    try {
      check();
      if (repository) {
        const current = await repository.readAssetBlob(origin.localId, path);
        check();
        if (current.sha256 !== localAsset.sha256 || current.blob.type !== localAsset.blob.type
          || current.blob.size !== localAsset.blob.size) throw Error(`读取时本机${label}附件已改变`);
      }
      return preview;
    } catch (error) {
      preview?.dispose?.();
      throw error;
    }
  }

  function createPreview(options) {
    return {
      accepts: file => Boolean(previewAttachment(file, options.formats)),
      captureAccess: () => capturePreviewAccess(options.label).assertAccess,
      read: (file, settings) => readPreview(file, options, settings),
      ...(options.pdfInput ? { pdfInput:options.pdfInput, canDownload } : {}),
    };
  }

  async function readLocalAsset(url, check, checkCurrent = check) {
    const repository = session.requireLocalRepository();
    const asset = await repository.readAssetBlob(origin.localId, url);
    check();
    const { id, blob, sha256 } = asset;
    const isCurrent = async () => {
      checkCurrent();
      const current = await repository.readAssetBlob(origin.localId, url);
      checkCurrent();
      return current.id === id && current.sha256 === sha256 && current.blob.type === blob.type && current.blob.size === blob.size;
    };
    return { blob, isCurrent };
  }

  return {
    workbookPreview: createPreview({
      formats: ['xls', 'xlsx', 'xltx', 'xlsm', 'xltm', 'csv'], label: '工作簿', fetchAsset: fetchWorkbook,
      async render(bytes, { format, signal, check }) {
        const { parseAttachmentWorkbook } = await import('./spreadsheet-io.js');
        check();
        return parseAttachmentWorkbook(bytes, { format, signal });
      },
    }),
    documentPreview: createPreview({
      async pdfInput(file, { signal, onLocalBlob } = {}) {
        const attachment = previewAttachment(file, ['pdf']);
        if (!attachment) throw Error('工程 PDF 附件不可用');
        const { token, assertAccess } = capturePreviewAccess('PDF');
        const check = () => { signal?.throwIfAborted(); assertAccess(); };
        check();
        if (origin.shared) return {
          url: new URL(projectAssetPdfPreviewUrl(attachment.path), location.origin).href,
          httpHeaders: { Authorization: `Bearer ${token}` },
        };
        const asset = await readLocalAsset(attachment.path, check);
        if (asset.blob.type !== attachment.mime || asset.blob.size > projectAssetFileLimit(attachment.mime).bytes) {
          throw Error('工程 PDF 附件不可用');
        }
        const bytes = new Uint8Array(await asset.blob.arrayBuffer());
        if (!await asset.isCurrent()) throw Error('本机 PDF 附件已改变');
        check();
        onLocalBlob?.(asset.blob);
        return { data: bytes };
      },
      formats: [...WORD_ATTACHMENT_PREVIEW_FORMATS, ...XML_PRESENTATION_ATTACHMENT_FORMATS, 'ppt', 'key', 'dxf', 'dwg', 'ofd', 'txt', 'zip'],
      label: '文档', fetchAsset: fetchDocument,
      async render(bytes, { format, document, signal, check }) {
        if (format === 'ofd') {
          const { renderOfdAttachment } = await import('./ofd-attachment-preview.js');
          check();
          return renderOfdAttachment(bytes, document, { signal, check });
        }
        if (format === 'txt') {
          const { decodeProjectAssetText } = await import('./core/project-asset-validation.js');
          check();
          const element = document.createElement('div'), text = document.createElement('pre');
          element.className = 'attachment-text-document';
          text.textContent = decodeProjectAssetText(bytes);
          element.append(text);
          return { element, dispose: () => element.replaceChildren() };
        }
        if (format === 'dwg') {
          const { renderDwgAttachment } = await import('./dwg-attachment-preview.js');
          check();
          return renderDwgAttachment(bytes, document, { signal, check });
        }
        if (format === 'dxf') {
          const { renderDxfAttachment } = await import('./dxf-attachment-preview.js');
          check();
          return renderDxfAttachment(bytes, document, { signal });
        }
        if (format === 'ppt') {
          const { renderLegacyPptAttachment } = await import('./legacy-ppt-attachment-preview.js');
          check();
          return renderLegacyPptAttachment(bytes, document, { signal });
        }
        if (XML_PRESENTATION_ATTACHMENT_FORMATS.includes(format)) {
          const { renderPptxAttachment } = await import('./pptx-attachment-preview.js');
          check();
          return renderPptxAttachment(bytes, document, { format, signal });
        }
        if (format === 'doc') {
          const { renderLegacyDocAttachment } = await import('./legacy-doc-attachment-preview.js');
          check();
          return renderLegacyDocAttachment(bytes, document, { signal });
        }
        if (format === 'rtf') {
          const { renderRtfAttachment } = await import('./rtf-attachment-preview.js');
          check();
          return renderRtfAttachment(bytes, document, { signal });
        }
        const { renderDocxAttachment } = await import('./docx-attachment-preview.js');
        check();
        return renderDocxAttachment(bytes, document, { format, signal });
      },
    }),
    async upload(file, ensureTarget, { signal, requestId } = {}) {
      const check = () => { signal?.throwIfAborted(); assertCurrent(); ensureTarget(); };
      check();
      if (!Number.isSafeInteger(file?.size) || file.size < 1 || !file.name?.trim() || file.name.length > 255) throw Error('附件文件名或大小无效');
      const mime = projectAssetMime(file.name, file.type);
      if (!mime) throw Error('不支持此附件格式');
      const limit = projectAssetFileLimit(mime);
      if (file.size > limit.bytes) throw Error(`单个附件不能超过 ${limit.label}`);
      if (origin.shared) {
        const body = await serverRequest(`?name=${encodeURIComponent(file.name)}`, {
          method: 'POST', headers: { 'Content-Type': mime, ...(requestId ? { 'Idempotency-Key':requestId } : {}) }, body: file, signal,
        }, check);
        return projectAsset(body.asset, true);
      }
      const blob = file.slice(0, file.size, mime);
      const uploadId = requestId === undefined ? undefined : `a_${requestId}`;
      const asset = await session.putLocalAsset({ id:uploadId, blob, name: file.name, mime }, { beforeWrite: check, idempotent:uploadId !== undefined });
      check();
      const value = projectAsset(asset, false);
      registerLocalMedia(origin.localId, { ...asset, blob });
      return value;
    },
    async listAssets(ensureTarget) {
      const check = () => { assertCurrent(); ensureTarget(); };
      if (origin.shared) {
        const body = await serverRequest('', {}, check);
        if (!Array.isArray(body.assets)) throw Error('项目附件列表无效');
        return body.assets.map(asset => projectAsset(asset, true));
      }
      check();
      const assets = await session.requireLocalRepository().listAssetMetadata(origin.localId);
      check();
      return assets.map(asset => projectAsset(asset, false));
    },
    async exportFiles(files, ensureTarget, onProgress, { naming, signal, workbook } = {}) {
      const check = () => { signal?.throwIfAborted(); assertReadable(); ensureTarget(); };
      check();
      const token = origin.shared ? session.room?.token : '';
      let localAssets;
      async function read(file) {
        const reference = splitSmartTableMediaReference(file.url);
        if (!reference) throw Error('附件地址无效：' + file.name);
        if (reference.localAssetId) {
          if (origin.shared || !origin.localId) throw Error('当前工程无法读取本机附件：' + file.name);
          if (!localAssets) {
            const bundle = await session.requireLocalRepository().exportBundle(origin.localId);
            check();
            localAssets = new Map(bundle.assets.map(asset => [asset.id, asset.blob]));
          }
          const blob = localAssets.get(reference.localAssetId);
          if (!blob) throw Error('本机工程缺少附件：' + file.name);
          return blob;
        }
        const owned = !!reference.projectId;
        if (owned && (reference.projectId !== origin.projectId || !origin.shared || !token || session.room?.token !== token)) {
          throw Error('当前会话无权读取此项目附件：' + file.name);
        }
        const mime = projectAssetMime(file.name, file.mime);
        const limit = projectAssetFileLimit(mime).bytes;
        const timeout = AbortSignal.timeout(projectTransferTimeout(file.size ?? limit, STANDARD_REQUEST_BODY_MS));
        const response = await fetch(reference.pathname, { ...(owned ? { headers: { Authorization: `Bearer ${token}` } } : {}),
          redirect: 'error', signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
        check();
        if (!response.ok || owned && session.room?.token !== token) throw Error('无法读取附件：' + file.name);
        if (Number(response.headers.get('content-length')) > limit) throw Error('文件大小超过导出上限：' + file.name);
        return response.blob();
      }
      const { exportSmartAttachments } = await import('./smart-document-attachment-export.js');
      return exportSmartAttachments(files, { read, check, onProgress, naming, signal, workbook });
    },
  };
}
