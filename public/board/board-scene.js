import {createBoardMedia} from './board-media.js';

// The editor keeps an immutable element list between completed gestures. Cache the
// split and the id map across camera changes. No DOM or bitmap per off-screen card.
export function createBoardScene({session, mark, sameSession}) {
  let previous, index, pictures, other, cache, dirty = false, settle;
  const invalidate = () => { dirty = true; mark(); };
  const media = createBoardMedia({session, sameSession, mark: invalidate});

  function refresh(elements) {
    if (elements === previous) return;
    previous = elements;
    pictures = []; other = []; index = new Map();
    for (const el of elements) {
      index.set(el.id, el);
      if (el.kind === 'media') pictures.push(el);
      else other.push(el);
    }
    dirty = true;
  }

  function prepare(elements, camera, width, height, dpr, palette) {
    refresh(elements);
    const {x, y, zoom} = camera;
    if (!pictures.length) {
      if (cache) cache = null;
      media.prepare([], camera, width, height, dpr);
      return {elements: other, index, paintMedia: () => {}};
    }
    // For a dense overview, composite a slightly larger working area once.
    // Short pans and wheel zooms then cost one drawImage, including on a 20k board.
    if (!dirty && cache && cache.palette === palette && width === cache.width && height === cache.height && dpr === cache.dpr) {
      const ratio = zoom / cache.zoom;
      const left = x - cache.x * ratio, top = y - cache.y * ratio;
      if (ratio <= 1.45 && left <= 0 && top <= 0 && left + cache.w * ratio >= width && top + cache.h * ratio >= height) {
        if (ratio !== 1) {
          clearTimeout(settle); settle = setTimeout(invalidate, 130);
        }
        return {elements: other, index, paintMedia: ctx => {
          ctx.drawImage(cache.canvas, -cache.x / cache.zoom, -cache.y / cache.zoom, cache.w / cache.zoom, cache.h / cache.zoom);
        }};
      }
    }
    const mx = width * .18, my = height * .18;
    const left = (-x - mx) / zoom, right = (width - x + mx) / zoom;
    const top = (-y - my) / zoom, bottom = (height - y + my) / zoom;
    const visible = pictures.filter(el => el.x < right && el.y < bottom && el.x + el.w > left && el.y + el.h > top);
    media.prepare(visible, camera, width, height, dpr);
    if (visible.length < 240) {
      cache = null;
      return {elements: other, index, paintMedia: ctx => {
        for (const el of visible) media.draw(ctx, el, palette);
      }};
    }
    clearTimeout(settle);
    const w = Math.ceil(width + mx * 2), h = Math.ceil(height + my * 2);
    const scale = Math.min(dpr, Math.sqrt(6_000_000 / (w * h)));
    const canvas = cache?.canvas || document.createElement('canvas');
    if (canvas.width !== Math.ceil(w * scale)) canvas.width = Math.ceil(w * scale);
    if (canvas.height !== Math.ceil(h * scale)) canvas.height = Math.ceil(h * scale);
    const buffer = canvas.getContext('2d');
    buffer.resetTransform();
    buffer.clearRect(0, 0, canvas.width, canvas.height);
    buffer.setTransform(zoom * scale, 0, 0, zoom * scale, (x + mx) * scale, (y + my) * scale);
    for (const el of visible) media.draw(buffer, el, palette);
    cache = {palette, canvas, width, height, dpr, w, h, x: x + mx, y: y + my, zoom};
    dirty = false;
    return {elements: other, index, paintMedia: ctx => ctx.drawImage(canvas, left, top, w / zoom, h / zoom)};
  }
  return {prepare, media, destroy() {
    clearTimeout(settle); cache = previous = index = pictures = other = null; media.destroy();
  }};
}
