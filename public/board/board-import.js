import {VISUAL_BOARD_MEDIA_MIMES, VISUAL_BOARD_LIMITS} from '../core/visual-board.js';
import {projectAssetMime, projectAssetFileLimit, verifyProjectAssetBlob} from '../core/project-asset-types.js';

const TILE = 128, COLUMNS = 8, BATCH = COLUMNS * COLUMNS;
const MAX_BATCH_BYTES = 256 * 1024 ** 2;
const validId = id => /^a_[a-f0-9]{32}$/.test(id);

async function pool(items, limit, work) {
  let cursor = 0, stopped;
  const worker = async () => {
    while (!stopped && cursor < items.length) {
      const index = cursor++;
      try { await work(items[index], index); }
      catch (error) { stopped = error; }
    }
  };
  await Promise.all(Array.from({length: Math.min(limit, items.length)}, worker));
  if (stopped) throw stopped;
}

// Keep only the current unfinished row across uploads, never the source files or decoded bitmaps.
function arrange(origin, count, emit) {
  const width = 244 * Math.sqrt(count), gap = 12, max = VISUAL_BOARD_LIMITS.coordinate;
  const start = value => Math.max(-max, Math.min(Math.round(value), max - Math.ceil(width * 1.5)));
  const left = start(origin.x);
  let top = start(origin.y), row = [], sum = 0;
  function finish(last = false) {
    if (!row.length) return;
    const desired = Math.min(last ? 200 : 300, (width - gap * (row.length - 1)) / sum);
    let x = left, height = 0;
    for (const {element, ratio} of row) {
      const h = Math.min(10000, 10000 / ratio, Math.max(40, 40 / ratio, desired));
      const w = Math.min(10000, Math.max(40, h * ratio));
      if (x > max || top > max) throw new Error('媒体排布超出白板坐标范围，请分批放置。');
      emit({...element, x, y:top, w, h});
      height = Math.max(height, h);
      x += w + gap;
    }
    row = [];
    sum = 0;
    top += height + gap;
  }
  return {
    add(element, aspect) {
      const ratio = Math.min(250, Math.max(1 / 250, aspect));
      if (row.length && sum * 200 + gap * row.length + ratio * 100 > width) finish();
      row.push({element, ratio});
      sum += ratio;
      if (sum * 200 + gap * (row.length - 1) >= width) finish();
    },
    end: () => finish(true),
  };
}

function drawTile(ctx, index, source, width, height) {
  if (!(width > 0 && height > 0)) throw new Error('无法读取画面尺寸');
  const scale = TILE / Math.max(width, height);
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
  ctx.drawImage(source, index % COLUMNS * TILE + Math.floor((TILE - w) / 2),
    Math.floor(index / COLUMNS) * TILE + Math.floor((TILE - h) / 2), w, h);
  return width / height;
}

async function preview(ctx, index, {blob, mime}, signal) {
  const video = mime.startsWith('video/');
  if (!video && globalThis.createImageBitmap) {
    const image = await createImageBitmap(blob).catch(() => { throw new Error('无法解码图片，请检查文件是否完整'); });
    try {
      signal?.throwIfAborted();
      return drawTile(ctx, index, image, image.width, image.height);
    } finally { image.close(); }
  }
  const media = document.createElement(video ? 'video' : 'img');
  const ready = video ? 'loadeddata' : 'load', url = URL.createObjectURL(blob);
  if (video) { media.preload = 'auto'; media.muted = true; media.playsInline = true; }
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => done(new Error('读取画面超时')), 20000);
      const loaded = () => done();
      const failed = () => done(new Error(video ? '无法解码视频首帧' : '无法解码图片'));
      const abort = () => done(signal.reason);
      function done(error) {
        clearTimeout(timer);
        media.removeEventListener(ready, loaded);
        media.removeEventListener('error', failed);
        signal?.removeEventListener('abort', abort);
        if (error) reject(error); else resolve();
      }
      media.addEventListener(ready, loaded);
      media.addEventListener('error', failed);
      signal?.addEventListener('abort', abort, {once:true});
      media.src = url;
    });
    return drawTile(ctx, index, media, video ? media.videoWidth : media.naturalWidth, video ? media.videoHeight : media.naturalHeight);
  } finally {
    media.removeAttribute('src');
    if (video) media.load();
    URL.revokeObjectURL(url);
  }
}

async function decode(ctx, file, index, signal) {
  let mime = projectAssetMime(file.name, file.type);
  if (/\.ogg$/i.test(file.name) && ['application/ogg', 'audio/ogg'].includes(mime)) mime = 'video/ogg';
  if (!VISUAL_BOARD_MEDIA_MIMES.includes(mime)) throw new Error('白板不支持此格式');
  const limit = projectAssetFileLimit(mime);
  if (!file.size || file.size > limit.bytes) throw new Error(file.size ? '超过 ' + limit.label : '文件为空');
  const name = (file.name || '粘贴图片').trim();
  if (!name || name.length > 255 || /[\\/\x00-\x1f\x7f]/.test(name) || ['.', '..'].includes(name))
    throw new Error('文件名无效');
  const blob = file.slice(0, file.size, mime);
  if (!await verifyProjectAssetBlob(blob, mime)) throw new Error('文件内容与格式不符');
  signal?.throwIfAborted();
  const entry = {mime, name, blob};
  const ratio = await preview(ctx, index, entry, signal);
  return {entry, index, ratio};
}

function sharedUploader(session, guard, signal, waiting) {
  const root = '/api/projects/' + encodeURIComponent(session.project.id) + '/assets?name=';
  let cooldown;
  function pause(seconds) {
    waiting(true);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(); }, seconds * 1000);
      const abort = () => { clearTimeout(timer); reject(signal.reason); };
      signal?.addEventListener('abort', abort, {once:true});
      if (signal?.aborted) abort();
    }).finally(() => { cooldown = null; if (!signal?.aborted) waiting(false); });
  }
  return async ({name, mime, blob}) => {
    for (let attempt = 0; ; attempt++) {
      if (cooldown) await cooldown;
      guard();
      const response = await fetch(root + encodeURIComponent(name), {method:'POST', body:blob, signal,
        headers:{Authorization:'Bearer ' + session.room.token, 'Content-Type':mime}});
      const body = await response.json();
      if (response.status === 429 && attempt < 2) {
        // Respect the shared server's existing minute window. Retry only an
        // explicitly rejected request, never a write with an unknown outcome.
        cooldown ??= pause(Math.max(1, Number(response.headers?.get('Retry-After')) || 61));
        continue;
      }
      if (!response.ok) throw new Error(body.message || body.error || '上传失败');
      if (!validId(body.asset?.id)) throw new Error('未收到有效的媒体编号');
      return body.asset.id;
    }
  };
}

/** Persist originals together with one transparent 8 × 8 WebP sheet per batch. */
export async function importBoardFiles({files, session, signal, check, onProgress = () => {}, onBatch, origin, makeId}) {
  const input = Array.from(files), total = input.length, errors = [], ready = [];
  let added = 0, processed = 0, completed = 0, waiting = false;
  const guard = () => { signal?.throwIfAborted(); check(); };
  const report = (name, error) => {
    guard();
    if (errors.length < 4) errors.push((name.slice(0, 55) + '：' + error.message).slice(0, 150));
  };
  const layout = arrange(origin, total, item => ready.push(item));
  const deliver = () => {
    while (ready.length) {
      guard();
      const group = ready.splice(0, BATCH);
      onBatch(group);
      added += group.length;
    }
  };
  guard();
  const upload = session.isShared && sharedUploader(session, guard, signal, paused => {
    waiting = paused;
    onProgress({processed:completed, total, waiting});
  });
  const batchLimit = session.isShared ? 59 : BATCH; // One of the 60 requests per minute is the preview.
  onProgress({processed, total});
  while (processed < total) {
    guard();
    let end = processed, bytes = 0;
    while (end < total && end - processed < batchLimit) {
      if (end > processed && bytes + input[end].size > MAX_BATCH_BYTES) break;
      bytes += input[end++].size;
    }
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = TILE * COLUMNS;
    try {
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      const results = [];
      await pool(input.slice(processed, end), 2, async (file, index) => {
        guard();
        try { results[index] = await decode(ctx, file, index, signal); }
        catch (error) { report(file.name || '未命名文件', error); }
      });
      const items = results.filter(Boolean);
      if (items.length) {
        guard();
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', .85));
        if (blob?.type !== 'image/webp') throw new Error('浏览器无法生成 WebP 缩略图');
        const sheet = {name:'白板缩略图.webp', mime:blob.type, blob};
        guard();
        let previewId;
        if (session.isShared) {
          completed = end - items.length;
          previewId = await upload(sheet);
          await pool(items, 3, async item => {
            guard();
            try { item.assetId = await upload(item.entry); }
            catch (error) { report(item.entry.name, error); }
            guard();
            onProgress({processed:++completed, total, waiting});
          });
        } else {
          const values = [sheet, ...items.map(item => item.entry)];
          const assets = await session.putLocalAssets(values, {signal, beforeWrite:guard, deferFolderSync:true});
          if (assets.length !== values.length || assets.some(asset => !validId(asset.id))) throw new Error('未收到完整的媒体编号');
          previewId = assets[0].id;
          items.forEach((item, index) => { item.assetId = assets[index + 1].id; });
        }
        guard();
        for (const {entry, assetId, ratio, index} of items) {
          if (assetId) layout.add({id:makeId(), kind:'media', name:entry.name, mime:entry.mime,
            assetId, previewId, previewIndex:index}, ratio);
        }
      }
    } catch (error) {
      report('批量导入', error);
      if (!session.isShared) break;
    } finally {
      canvas.width = canvas.height = 0;
    }
    processed = completed = end;
    deliver();
    onProgress({processed, total});
  }
  guard();
  layout.end();
  deliver();
  return {added, failed:total - added, errors};
}
