import {PROJECT_ASSET_FILE_BYTES} from '../core/project-asset-types.js';

const MiB = 1024 * 1024;
const MAX_BYTES = 128 * MiB, MAX_READS = 4;
const isVideo = item => item.mime.startsWith('video/');
const longest = item => Math.max(item.w, item.h);
const level = (side, min, max) => Math.min(max, Math.max(min, 2 ** Math.ceil(Math.log2(side))));

/** Only project-owned asset IDs can reach the authenticated endpoint. */
export async function readBoardBlob(session, assetId, {signal, sameSession = () => true, imageOnly = false} = {}) {
  const shared = session.isShared, token = session.room?.token;
  const projectId = shared ? session.project?.id : session.activeLocalProjectId;
  const check = () => {
    signal?.throwIfAborted();
    if (!sameSession() || session.blocked || shared !== session.isShared ||
        (shared ? !token || token !== session.room?.token || session.project?.id !== projectId : session.activeLocalProjectId !== projectId))
      throw Error('工程会话已改变，请重新打开白板。');
  };
  check();
  if (!/^a_[a-f0-9]{32}$/.test(assetId) || !projectId) throw Error('白板媒体引用无效。');
  let blob;
  if (shared) {
    const response = await fetch('/api/projects/' + encodeURIComponent(projectId) + '/assets/' + assetId, {
      signal, headers: {Authorization: 'Bearer ' + token}, credentials: 'omit', redirect: 'error', mode: 'same-origin', cache: 'no-store',
    });
    try {
      check();
      if (response.status !== 200) throw Error('读取白板媒体失败（' + response.status + '）。');
      // A broken preview reference must never fetch a multi-gigabyte video.
      if (imageOnly && (!response.headers.get('content-type')?.startsWith('image/') ||
          Number(response.headers.get('content-length')) > PROJECT_ASSET_FILE_BYTES)) throw Error('白板预览图无效。');
      blob = await response.blob();
    } finally {
      if (!response.bodyUsed) void response.body?.cancel().catch(() => {});
    }
  } else {
    const result = await session.localRepository.readAssetBlob(projectId, assetId);
    blob = result.blob;
  }
  check();
  if (!blob || (imageOnly && (blob.size > PROJECT_ASSET_FILE_BYTES || !blob.type.startsWith('image/')))) throw Error('白板预览图无效。');
  return blob;
}

// Coalesce tiles before scheduling I/O. At 20,000 items a single overview
// needs 313 atlas reads, never 20,000 original images or hidden DOM nodes.
function visibleRequests(elements, camera, width, height, dpr, failed) {
  const atlases = new Map(), images = new Map();
  const cx = (width / 2 - camera.x) / camera.zoom, cy = (height / 2 - camera.y) / camera.zoom;
  const include = (map, id, item, size, distance) => {
    const existing = map.get(id);
    if (existing) {
      existing.distance = Math.min(existing.distance, distance);
      existing.size = Math.max(existing.size, size);
    } else map.set(id, {id, item, size, distance});
  };
  for (const item of elements) {
    if (item.kind !== 'media') continue;
    const size = longest(item) * camera.zoom * dpr;
    const distance = (item.x + item.w / 2 - cx) ** 2 + (item.y + item.h / 2 - cy) ** 2;
    if (item.previewId) include(atlases, item.previewId, item, size * 8, distance);
    if (!isVideo(item) && (!item.previewId || size > 144 || failed.has(item.previewId)))
      include(images, item.assetId, item, size, distance);
  }
  const wanted = new Map();
  function plan(requests, atlas, budget) {
    if (!requests.length) return;
    // All requested levels must fit simultaneously. Even a large set of
    // sparse (individually imported) sheets needs a visible overview.
    const share = Math.sqrt(budget / (4 * requests.length));
    const max = Math.min(atlas ? 1024 : 2048, 2 ** Math.floor(Math.log2(share)));
    for (const request of requests) {
      request.atlas = atlas;
      request.side = level(request.size, 64, max);
      wanted.set(request.id, request);
    }
  }
  const nearest = (a, b) => a.distance - b.distance;
  plan([...atlases.values()].sort(nearest), true, 80 * MiB);
  // Limit optional high-resolution upgrades, never the only available source.
  const originals = [...images.values()].sort(nearest).filter(({item}, i) =>
    i < 128 || !item.previewId || failed.has(item.previewId));
  plan(originals, false, 48 * MiB);
  return wanted;
}

function paint(ctx, item, entry) {
  const {bitmap, atlas} = entry;
  if (!atlas) { ctx.drawImage(bitmap, item.x, item.y, item.w, item.h); return; }
  // Invert the importer's centered contain placement, including integer
  // rounding. Crop before scaling, so portrait and panorama tiles stay true.
  const scale = 128 / longest(item);
  const w = Math.max(1, Math.round(item.w * scale)), h = Math.max(1, Math.round(item.h * scale));
  const x = item.previewIndex % 8 * 128 + Math.floor((128 - w) / 2);
  const y = Math.floor(item.previewIndex / 8) * 128 + Math.floor((128 - h) / 2);
  const ratio = bitmap.width / 1024;
  ctx.drawImage(bitmap, x * ratio, y * ratio, w * ratio, h * ratio, item.x, item.y, item.w, item.h);
}

function badge(ctx, item, zoom) {
  const video = isVideo(item);
  if ((!video && item.mime !== 'image/gif') || item.w * zoom < 50 || item.h * zoom < 36) return;
  ctx.save();
  ctx.translate(item.x, item.y + item.h); ctx.scale(1 / zoom, 1 / zoom);
  ctx.fillStyle = '#13231fca';
  ctx.beginPath(); ctx.roundRect(6, -26, video ? 24 : 32, 20, 5); ctx.fill();
  ctx.fillStyle = '#fff';
  if (video) {
    ctx.beginPath(); ctx.moveTo(15, -21); ctx.lineTo(23, -16); ctx.lineTo(15, -11); ctx.fill();
  } else {
    ctx.font = '600 11px sans-serif'; ctx.fillText('GIF', 13, -12);
  }
  ctx.restore();
}

export function createBoardMedia({session, mark, sameSession = () => true}) {
  const cache = new Map(), active = new Map(), failed = new Map();
  const lifetime = new AbortController();
  let wanted = new Map(), queue = [], bytes = 0, zoom = 1, exportEntry = null;
  let exportTail = Promise.resolve(), lastMark = 0;
  const live = () => !lifetime.signal.aborted && sameSession() && !session.blocked && (!session.isShared || !!session.room?.token);

  async function decode({id, atlas, side, item}, signal) {
    const blob = await readBoardBlob(session, id, {signal, sameSession: live, imageOnly: true});
    const scale = side / longest(item);
    const bitmap = await createImageBitmap(blob, {
      resizeWidth: atlas ? side : Math.max(1, Math.round(item.w * scale)),
      resizeHeight: atlas ? side : Math.max(1, Math.round(item.h * scale)), resizeQuality: 'medium',
    });
    if (signal.aborted || !live()) { bitmap.close(); throw Error('已停止读取白板媒体。'); }
    return {bitmap, id, atlas, side, bytes: bitmap.width * bitmap.height * 4};
  }
  function drop(entry) {
    cache.delete(entry.id); bytes -= entry.bytes; entry.bitmap.close();
  }
  function put(entry) {
    const old = cache.get(entry.id);
    if (old) drop(old);
    cache.set(entry.id, entry); bytes += entry.bytes;
    const limit = Math.max(768, wanted.size);
    if (bytes <= MAX_BYTES && cache.size <= limit) return;
    for (const candidate of cache.values()) {
      if (wanted.get(candidate.id)?.side !== candidate.side) drop(candidate);
      if (bytes <= MAX_BYTES && cache.size <= limit) break;
    }
  }
  async function load(request) {
    const {id} = request, controller = new AbortController();
    active.set(id, controller);
    try {
      const entry = await decode(request, controller.signal);
      if (wanted.has(id) && live()) put(entry);
      else entry.bitmap.close();
    } catch {
      if (!controller.signal.aborted && live()) failed.set(id, Date.now() + 15000);
    } finally {
      active.delete(id);
      if (live()) {
        // Rebuilding the overview on each individual sheet would contend
        // with pan/zoom input. Always deliver the final completed batch.
        const now = performance.now();
        if (queue.length < 16 || now - lastMark > 60) { lastMark = now; mark(); }
        pump();
      }
    }
  }
  function pump() {
    while (queue.length && active.size < (queue.at(-1).atlas ? MAX_READS : 2)) void load(queue.pop());
  }
  function prepare(elements, camera, width, height, dpr = 1) {
    if (!live()) { clear(); return; }
    zoom = camera.zoom;
    const now = Date.now();
    for (const [id, expiry] of failed) if (expiry <= now) failed.delete(id);
    wanted = visibleRequests(elements, camera, width, height, dpr, failed);
    for (const [id, controller] of active) if (!wanted.has(id)) controller.abort();
    for (const id of failed.keys()) if (!wanted.has(id)) failed.delete(id);
    queue = [];
    // Retain already decoded larger levels whenever there is room. Zooming
    // out a step should not require another network round trip.
    let spare = MAX_BYTES;
    for (const {side} of wanted.values()) spare -= 4 * side * side;
    for (const request of wanted.values()) {
      const entry = cache.get(request.id);
      if (entry) {
        cache.delete(request.id); cache.set(request.id, entry);
        const extra = entry.bytes - 4 * request.side * request.side;
        if (entry.side > request.side && extra <= spare) {
          request.side = entry.side;
          spare -= extra;
        }
      }
      if (entry?.side !== request.side && !active.has(request.id) && !failed.has(request.id)) queue.push(request);
    }
    queue.reverse();
    pump();
  }
  function draw(ctx, item, palette) {
    const entry = cache.get(item.assetId) || cache.get(item.previewId);
    if (entry) paint(ctx, item, entry);
    else {
      ctx.fillStyle = palette?.placeholder || '#e8eeeb'; ctx.fillRect(item.x, item.y, item.w, item.h);
      if (item.w * zoom >= 104 && item.h * zoom >= 50) {
        const missing = failed.has(item.assetId) || failed.has(item.previewId) || (!item.previewId && isVideo(item));
        ctx.save();
        ctx.fillStyle = palette?.muted || '#536760'; ctx.font = 12 / zoom + 'px sans-serif'; ctx.textAlign = 'center';
        ctx.fillText(missing ? '预览不可用' : '正在读取…', item.x + item.w / 2, item.y + item.h / 2);
        ctx.restore();
      }
    }
    badge(ctx, item, zoom);
  }

  // One separate slot keeps a sequential full-board export from displacing
  // the on-screen cache. Consecutive items sharing a sheet decode it once.
  async function exportItem(ctx, item, scale) {
    if (!live()) throw Error('工程会话已改变，请重新打开白板。');
    const size = longest(item) * scale;
    const atlas = isVideo(item) || (!!item.previewId && size <= 128);
    const id = atlas ? item.previewId : item.assetId;
    const side = atlas ? level(size * 8, 128, 1024) : level(size, 128, 2048);
    try {
      if (!id) throw Error('缺少视频预览图。');
      let entry = cache.get(id);
      if (!entry || entry.side < side) {
        if (exportEntry?.id !== id || exportEntry.side < side) {
          exportEntry?.bitmap.close(); exportEntry = null;
          exportEntry = await decode({id, atlas, side, item}, lifetime.signal);
        }
        entry = exportEntry;
      }
      paint(ctx, item, entry);
    } catch (error) {
      throw Error('无法导出“' + item.name + '”的画面。' + error.message, {cause: error});
    }
  }
  function drawExport(ctx, item, scale) {
    const result = exportTail.then(() => exportItem(ctx, item, scale));
    exportTail = result.catch(() => {});
    return result;
  }
  function clear() {
    queue = []; wanted.clear(); failed.clear();
    for (const controller of active.values()) controller.abort();
    for (const entry of cache.values()) drop(entry);
    exportEntry?.bitmap.close(); exportEntry = null;
  }
  function destroy() { lifetime.abort(); clear(); }
  const stats = () => ({entries: cache.size, bytes, active: active.size, queued: queue.length, failed: failed.size,
    exportBytes: exportEntry?.bytes || 0});
  return {prepare, draw, drawExport, destroy, stats};
}
