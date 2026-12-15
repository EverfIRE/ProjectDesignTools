import {boundsOf, edgePath, strokeWidthAt} from './board-geometry.js';

export const NOTE_COLORS = ['#fff0a8', '#ffd5c0', '#ffd4e3', '#e4d9ff', '#cde9ff', '#c8f1db'];
export const INKS = ['#253c39', '#1c866d', '#3375d0', '#8956be', '#db4964', '#e97a2e'];
export const FONT = 'Inter, "PingFang SC", "Microsoft YaHei", sans-serif';
const accent = '#147960';
const ink = '#273932';

export function noteInk(hex) {
  const [r, g, b] = hex.slice(1).match(/../g).map(pair => {
    const n = parseInt(pair, 16) / 255;
    return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
  });
  return r * .2126 + g * .7152 + b * .0722 > .24 ? ink : '#ffffff';
}

function rect(ctx, {x, y, w, h}, radius, fill, line) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (line) { ctx.strokeStyle = line; ctx.stroke(); }
}

function drawText(ctx, text, x, y, width, rows, lineHeight) {
  // Stop measuring as soon as the last visible row is full.
  let row = 0, line = '', used = 0;
  for (const ch of text) {
    const advance = ctx.measureText(ch).width;
    if (ch === '\n' || (line && used + advance > width)) {
      if (++row === rows) {
        const chars = Array.from(line);
        while (chars.length && ctx.measureText(chars.join('') + '…').width > width) chars.pop();
        ctx.fillText(chars.join('') + '…', x, y);
        return;
      }
      ctx.fillText(line, x, y);
      line = ''; used = 0; y += lineHeight;
      if (ch === '\n') continue;
    }
    line += ch; used += advance;
  }
  ctx.fillText(line, x, y);
}

function drawNote(ctx, note, zoom) {
  const color = note.color || NOTE_COLORS[0];
  ctx.save();
  ctx.lineWidth = .9;
  ctx.shadowColor = '#31483522'; ctx.shadowOffsetY = 3 * zoom; ctx.shadowBlur = 7 * zoom;
  rect(ctx, note, 6, color);
  ctx.shadowColor = 'transparent';
  rect(ctx, note, 6, null, '#1d332416');
  ctx.clip();
  const pad = Math.min(17, Math.floor(note.w / 6), Math.floor(note.h / 5));
  ctx.fillStyle = noteInk(color);
  ctx.font = '16px ' + FONT;
  drawText(ctx, note.text, note.x + pad, note.y + pad + 17, note.w - 2 * pad,
    Math.max(1, Math.floor((note.h - 2 * pad) / 24)), 24);
  ctx.restore();
}

function drawFrame(ctx, frame) {
  ctx.save();
  ctx.lineWidth = 1.5;
  rect(ctx, frame, 10, '#e5efe97a', '#98b3a8');
  ctx.clip();
  ctx.fillStyle = '#46665b'; ctx.font = '600 14px ' + FONT;
  drawText(ctx, frame.title, frame.x + 12, frame.y + 24, frame.w - 24, 1, 20);
  ctx.restore();
}

function drawStroke(ctx, stroke) {
  const points = stroke.points;
  ctx.strokeStyle = ctx.fillStyle = stroke.color;
  if (points.length === 1) {
    ctx.beginPath(); ctx.arc(...points[0].slice(0, 2), stroke.width / 2, 0, 2 * Math.PI); ctx.fill();
    return;
  }
  for (let i = 1; i < points.length; ++i) {
    ctx.lineWidth = strokeWidthAt(stroke, i);
    ctx.beginPath(); ctx.moveTo(points[i - 1][0], points[i - 1][1]);
    ctx.lineTo(points[i][0], points[i][1]); ctx.stroke();
  }
}

function arrow(ctx, path, color, width) {
  if (!path) return;
  const {start, control, end} = path;
  ctx.save();
  ctx.strokeStyle = ctx.fillStyle = color; ctx.lineWidth = width;
  ctx.beginPath(); ctx.moveTo(start.x, start.y);
  ctx.quadraticCurveTo(control.x, control.y, end.x, end.y); ctx.stroke();
  ctx.translate(end.x, end.y); ctx.rotate(Math.atan2(end.y - control.y, end.x - control.x));
  ctx.beginPath(); ctx.moveTo(1, 0); ctx.lineTo(-11, -5); ctx.lineTo(-9, 0); ctx.lineTo(-11, 5);
  ctx.closePath(); ctx.fill(); ctx.restore();
}

// The same four points drive both the renderer and pointer targeting.
export function handles({x, y, w, h}) {
  return [{x, y, corner: 'nw'}, {x: x + w, y, corner: 'ne'},
    {x: x + w, y: y + h, corner: 'se'}, {x, y: y + h, corner: 'sw'}];
}

export function drawBoard(ctx, elements, zoom, {
  selected, hover, source, pointer, draft, marquee, canResize, erasing, guides, paintMedia, index, foregroundOnly,
} = {}) {
  ctx.save();
  ctx.lineJoin = ctx.lineCap = 'round';
  index ??= new Map(elements.map(item => [item.id, item]));
  if (!foregroundOnly) {
    drawBackground(ctx, elements, index, selected, hover);
    if (paintMedia) paintMedia(ctx);
    else for (const item of elements) if (item.kind === 'media') {
      rect(ctx, item, 4, '#ccdfd9', '#82afa2');
      ctx.fillStyle = '#79a79a';
      ctx.beginPath(); ctx.moveTo(item.x, item.y + item.h);
      ctx.lineTo(item.x + item.w * .6, item.y + item.h * .32);
      ctx.lineTo(item.x + item.w, item.y + item.h); ctx.fill();
    }
  }
  for (const item of elements) if (item.kind === 'note') drawNote(ctx, item, zoom);
  for (const item of elements) if (item.kind === 'stroke') drawStroke(ctx, item);
  if (source && pointer) {
    const target = index.get(hover);
    if (!target) index.set('', {x: pointer.x, y: pointer.y, w: 0, h: 0});
    ctx.save(); ctx.setLineDash([6 / zoom, 5 / zoom]);
    if (hover !== source) arrow(ctx, edgePath({from: source, to: target?.id || ''}, index), accent, 2 / zoom);
    if (!target) index.delete('');
    ctx.restore();
  }
  if (guides?.length) {
    ctx.strokeStyle = '#b34593'; ctx.lineWidth = 1 / zoom;
    ctx.setLineDash([5 / zoom, 3 / zoom]);
    for (const {axis, line, from, to} of guides) {
      ctx.beginPath();
      if (axis === 'x') { ctx.moveTo(line, from); ctx.lineTo(line, to); }
      else { ctx.moveTo(from, line); ctx.lineTo(to, line); }
      ctx.stroke();
    }
  }
  if (selected) {
    // Avoid covering a dense overview with thousands of overlapping outlines.
    const grouped = selected.size > 128;
    if (grouped) {
      const box = boundsOf(Array.from(selected, id => index.get(id)));
      if (box) {
        const pad = 3 / zoom;
        ctx.lineWidth = 2 / zoom;
        rect(ctx, {x: box.x - pad, y: box.y - pad, w: box.w + pad * 2, h: box.h + pad * 2}, 6 / zoom, null, accent);
      }
    }
    const outlined = new Set(grouped ? [hover, source] : [...selected, hover, source]);
    for (const id of outlined) {
      const item = index.get(id);
      if (!item || item.kind === 'edge') continue;
      const box = boundsOf([item]);
      const active = selected.has(id) || source === id;
      const pad = 3 / zoom;
      ctx.lineWidth = (active ? 2 : 1.5) / zoom;
      rect(ctx, {x: box.x - pad, y: box.y - pad, w: box.w + pad * 2, h: box.h + pad * 2},
        6 / zoom, null, erasing ? '#ba4437' : active ? accent : '#60a892');
      if (canResize && selected.size === 1 && selected.has(id) && item.kind !== 'stroke') {
        const side = 10 / zoom;
        for (const {x, y} of handles(box)) rect(ctx, {x: x - side / 2, y: y - side / 2, w: side, h: side}, 2 / zoom, '#fff', accent);
      }
    }
  }
  if (draft || marquee) {
    ctx.setLineDash([5 / zoom, 4 / zoom]); ctx.lineWidth = 1.5 / zoom;
    rect(ctx, draft || marquee, (draft ? 9 : 2) / zoom, '#14796012', accent);
  }
  ctx.restore();
}

function drawBackground(ctx, elements, index, selected, hover) {
  for (const item of elements) if (item.kind === 'frame') drawFrame(ctx, item);
  for (const item of elements) if (item.kind === 'edge') {
    const active = selected?.has(item.id) || item.id === hover;
    arrow(ctx, edgePath(item, index), active ? accent : '#567871', active ? 3.5 : 2);
  }
}

export async function boardPNG(elements, media) {
  const bounds = boundsOf(elements);
  if (!bounds) throw new Error('白板没有可导出的图形。');
  const w = bounds.w + 128, h = bounds.h + 128;
  const zoom = Math.min(2, 8192 / w, 8192 / h, Math.sqrt(16_000_000 / (w * h)));
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(w * zoom); canvas.height = Math.ceil(h * zoom);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(zoom, zoom); ctx.translate(64 - bounds.x, 64 - bounds.y);
  const index = new Map(elements.map(el => [el.id, el]));
  drawBackground(ctx, elements, index);
  for (const el of elements) if (el.kind === 'media') await media.drawExport(ctx, el, zoom);
  drawBoard(ctx, elements, zoom, {index, foregroundOnly: true});
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('图片导出失败，请尝试导出 JSON。')), 'image/png'));
}
