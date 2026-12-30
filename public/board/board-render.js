import {pens} from '../pen-tools.js';
import {parseBoardVideo} from '../core/board-video.js';
import {boardFonts,fontPadding,fontLineHeight,textValue} from './board-text.js';
import {portPoint,PORTS} from '../edge-geometry.js';
import {arrowPolygons, boundsOf, boardNode, pinAt, canConnect, connectionGeometry, connectionHandles, labelBox, strokeWidthAt} from './board-geometry.js';

export const NOTE_COLORS = ['#fff0a8', '#ffd5c0', '#ffd4e3', '#e4d9ff', '#cde9ff', '#c8f1db'];
export const INKS = ['#253c39', '#1c866d', '#3375d0', '#8956be', '#db4964', '#e97a2e', '#ffdf18'];
export const FONT = boardFonts.sans;

const ink = '#273932';

// Exports keep a fixed palette. A live board reads theme tokens only on mount
// and theme changes, never during pointer movement or while saving content.
const original = {
  accent:'#147960', text:ink, muted:'#46665b', surface:'#ffffff', border:'#c7d7d2',
  frame:'#e5efe97a', frameBorder:'#98b3a8', edge:'#567871', note:NOTE_COLORS[0],
  guide:'#b34593', danger:'#ba4437', hover:'#60a892', placeholder:'#ccdfd9',
};

export function boardPalette(root) {
  if (!root?.dataset?.wenshuTheme) return original;
  const token = name => root.style.getPropertyValue('--w-'+name).trim();
  const dark = root.dataset.colorScheme === 'dark';
  return {
    accent:token('primary'), text:token('text'), muted:token('muted-text'),
    surface:token('surface'), border:token('border'), frame:token('primary-soft')+'99',
    frameBorder:token('focus'), edge:token('muted-text'), note:dark ? token('elevated') : NOTE_COLORS[0],
    guide:token('warning'), danger:token('danger'), hover:token('focus'), placeholder:token('hover'),
    canvasLuminance:luminance(token('canvas')),
  };
}

function luminance(hex) {
  const [r, g, b] = hex.slice(1).match(/../g).map(pair => {
    const n = parseInt(pair, 16) / 255;
    return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
  });
  return r * .2126 + g * .7152 + b * .0722;
}

export function noteInk(hex) {
  return luminance(hex) > .24 ? ink : '#ffffff';
}

function needsOutline(palette, color) {
  if (palette === original) return false;
  const a = palette.canvasLuminance, b = luminance(color);
  return (Math.max(a,b)+.05)/(Math.min(a,b)+.05) < 2;
}

function rect(ctx, {x, y, w, h}, radius, fill, line) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (line) { ctx.strokeStyle = line; ctx.stroke(); }
}

export function boardTextInk(item,palette) {
  if (item.textColor) return item.textColor;
  if (item.kind==='frame') return palette.muted;
  if (item.kind!=='note'||item.plain) return palette.text;
  const paper=item.color||palette.note;
  return item.color||paper===NOTE_COLORS[0] ? noteInk(paper) : palette.text;
}

function drawText(ctx, item, palette, text, x, y, width, rows) {
  const size=textValue(item,'fontSize'), lineHeight=fontLineHeight(item);
  const align=textValue(item,'textAlign'), offset=align==='center' ? .5 : align==='right' ? 1 : 0;
  x+=width*offset;
  ctx.fillStyle=boardTextInk(item,palette);
  ctx.textAlign=align;
  ctx.font=`${item.fontStyle==='italic'?'italic ':''}${textValue(item,'fontWeight')} ${size}px ${boardFonts[item.fontFamily||'sans']}`;
  function paint(line) {
    ctx.fillText(line,x,y);
    if (!item.textDecoration||item.textDecoration==='none'||!line) return;
    const length=ctx.measureText(line).width;
    ctx.fillRect(x-length*offset,y+size*(item.textDecoration==='underline' ? .13 : -.34),length,Math.max(1,size/16));
  }
  // Measure short, single-line labels once so kerning and ligatures
  // match the actual draw, including during multi-user drag previews.
  if(text.length<=80&&!text.includes('\n')&&ctx.measureText(text).width<=width){
    paint(text);return;
  }
  // Stop measuring as soon as the last visible row is full.
  let row = 0, line = '', used = 0;
  for (const ch of text) {
    const advance = ctx.measureText(ch).width;
    if (ch === '\n' || (line && used + advance > width)) {
      if (++row === rows) {
        const chars = Array.from(line);
        while (chars.length && ctx.measureText(chars.join('') + '…').width > width) chars.pop();
        paint(chars.join('') + '…');
        return;
      }
      paint(line);
      line = ''; used = 0; y += lineHeight;
      if (ch === '\n') continue;
    }
    line += ch; used += advance;
  }
  paint(line);
}

function drawNote(ctx, note, zoom, palette) {
  const color = note.color || palette.note;
  ctx.save();
  if (note.plain) rect(ctx,note,0);
  else {
    ctx.lineWidth = .9;
    ctx.shadowColor = '#31483522'; ctx.shadowOffsetY = 3 * zoom; ctx.shadowBlur = 7 * zoom;
    rect(ctx, note, 6, color);
    ctx.shadowColor = 'transparent';
    rect(ctx, note, 6, null, note.color || palette === original ? '#1d332416' : palette.border);
  }
  ctx.clip();
  const pad = fontPadding(note);
  drawText(ctx,note,palette,note.text,note.x+pad,note.y+pad+textValue(note,'fontSize')*1.0625,note.w-2*pad,
    Math.max(1,Math.floor((note.h-2*pad)/fontLineHeight(note))));
  ctx.restore();
}

const videoTitles = new WeakMap();
function drawVideoLink(ctx, item, zoom, palette, status) {
  const {x,y,w,h} = item, cx = x+w/2, cy = y+h/2, r = Math.min(w,h)*.14;
  ctx.save();
  ctx.lineWidth = 1/zoom;
  const ready=status==='ready'||status==='poster';
  rect(ctx,item,8,ready?null:palette.placeholder,palette.border);
  ctx.clip();
  if (ready) ctx.clearRect(x,y,w,h);
  rect(ctx,{x:cx-r,y:cy-r,w:2*r,h:2*r},r,ready?'#10171d99':palette.accent);
  ctx.fillStyle = ready?'#fff':noteInk(palette.accent);
  ctx.beginPath(); ctx.moveTo(cx-r*.3,cy-r*.5); ctx.lineTo(cx+r*.55,cy); ctx.lineTo(cx-r*.3,cy+r*.5); ctx.fill();
  if (status==='poster' && r*zoom>=10 && h>=80) {
    ctx.font='13px '+FONT;ctx.textAlign='center';
    rect(ctx,{x:cx-65,y:y+h-31,w:130,h:23},5,'#10171dbb');
    ctx.fillText('无法定位 · 显示封面',cx,y+h-15,120);
  }
  if (!ready && r*zoom >= 10 && h >= 80) {
    if (!videoTitles.has(item)) videoTitles.set(item,parseBoardVideo(item.url)?.title || '视频');
    ctx.fillStyle = palette.text; ctx.font = '14px '+FONT; ctx.textAlign = 'center';
    ctx.fillText(videoTitles.get(item)+(status==='error'?' · 预览不可用':''),cx,y+h-14,w-16);
  }
  ctx.restore();
}

function drawFrame(ctx, frame, palette) {
  ctx.save();
  ctx.lineWidth = 1.5;
  rect(ctx, frame, 10, palette.frame, palette.frameBorder);
  ctx.clip();
  drawText(ctx,frame,palette,frame.title,frame.x+12,frame.y+10+textValue(frame,'fontSize'),frame.w-24,1);
  ctx.restore();
}

function drawStroke(ctx, stroke, color = stroke.color, extra = 0) {
  const points = stroke.points;
  ctx.strokeStyle = ctx.fillStyle = color;
  if (stroke.pen==='highlighter' || stroke.pen==='marker') {
    // Composite the whole path once so samples do not leave dark seams.
    ctx.save();
    ctx.globalAlpha *= pens[stroke.pen].opacity;
    ctx.lineWidth = stroke.width + extra;
    ctx.lineCap = stroke.pen==='highlighter' ? 'square' : 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    if (points.length===1) {
      ctx.arc(points[0][0],points[0][1],ctx.lineWidth/2,0,2*Math.PI);
      ctx.fill();
    } else {
      ctx.moveTo(points[0][0],points[0][1]);
      for (const [x,y] of points) ctx.lineTo(x,y);
      ctx.stroke();
    }
    ctx.restore();
    return;
  }
  if (points.length === 1) {
    ctx.beginPath(); ctx.arc(...points[0].slice(0, 2), (stroke.width + extra) / 2, 0, 2 * Math.PI); ctx.fill();
    return;
  }
  for (let i = 1; i < points.length; ++i) {
    ctx.lineWidth = strokeWidthAt(stroke, i) + extra;
    ctx.beginPath(); ctx.moveTo(points[i - 1][0], points[i - 1][1]);
    ctx.lineTo(points[i][0], points[i][1]); ctx.stroke();
  }
}

function drawLink(ctx, edge, path, zoom, active, palette, preview = false) {
  const {accent} = palette;
  if (!path) return;
  const {start,end,points} = path;
  const color = preview ? accent : edge.stroke || palette.edge;
  const width = preview ? 2/zoom : edge.style === 'thick' ? 4 : 2;
  ctx.save();
  ctx.beginPath(); ctx.moveTo(start.x,start.y);
  const curves = path.curve ? [path.curve] : path.curves;
  if (points) for (const p of points.slice(1)) ctx.lineTo(p.x,p.y);
  else for (const [,a,b,c] of curves) ctx.bezierCurveTo(a.x,a.y,b.x,b.y,c.x,c.y);
  const outlined = edge.stroke && needsOutline(palette, edge.stroke);
  if (outlined) {
    ctx.strokeStyle = palette.text; ctx.lineWidth = width+2/zoom;
    if (edge.style === 'dashed') ctx.setLineDash([7,6]);
    ctx.stroke(); ctx.setLineDash([]);
  }
  if (active) {
    ctx.strokeStyle = accent+'55'; ctx.lineWidth = width+6/zoom; ctx.stroke();
  }
  ctx.strokeStyle = ctx.fillStyle = color; ctx.lineWidth = width;
  if (preview || edge.style === 'dashed') ctx.setLineDash(preview ? [6/zoom,5/zoom] : [7,6]);
  ctx.stroke(); ctx.setLineDash([]);
  for (const [tip,...corners] of arrowPolygons(edge,path)) {
    ctx.beginPath(); ctx.moveTo(tip.x,tip.y);
    for (const p of corners) ctx.lineTo(p.x,p.y);
    ctx.closePath();
    if (outlined) { ctx.strokeStyle = palette.text; ctx.lineWidth = 2/zoom; ctx.stroke(); }
    ctx.fill();
  }
  if (edge.label) {
    const box = labelBox(edge,path);
    ctx.lineWidth = 1;
    rect(ctx,box,6,palette.surface,active ? accent : palette.border);
    ctx.clip();
    drawText(ctx,edge,palette,edge.label,box.x+7,box.y+6+textValue(edge,'fontSize'),box.w-14,(box.h-10)/fontLineHeight(edge));
  }
  ctx.restore();
}

// The same four points drive both the renderer and pointer targeting.
export function handles({x, y, w, h}) {
  return [{x, y, corner: 'nw'}, {x: x + w, y, corner: 'ne'},
    {x: x + w, y: y + h, corner: 'se'}, {x, y: y + h, corner: 'sw'}];
}

export function drawBoard(ctx, elements, zoom, {
  palette = original, selected, hover, source, sourcePort, pointer, draft, marquee, looseEnd, connecting, canResize, groupBox, erasing, guides, paintMedia, paintVideo, index, foregroundOnly,
} = {}) {
  ctx.save();
  const {accent} = palette;
  ctx.lineJoin = ctx.lineCap = 'round';
  index ??= new Map(elements.map(item => [item.id, item]));
  if (!foregroundOnly) {
    drawBackground(ctx, elements, index, selected, hover, zoom, palette);
    if (paintMedia) paintMedia(ctx);
    else for (const item of elements) if (item.kind === 'media') {
      rect(ctx, item, 4, palette.placeholder, palette.border);
      ctx.fillStyle = palette.hover;
      ctx.beginPath(); ctx.moveTo(item.x, item.y + item.h);
      ctx.lineTo(item.x + item.w * .6, item.y + item.h * .32);
      ctx.lineTo(item.x + item.w, item.y + item.h); ctx.fill();
    }
  }
  for (const item of elements) if (item.kind === 'videoLink') drawVideoLink(ctx,item,zoom,palette,paintVideo?.(item));
  for (const item of elements) if (item.kind === 'note') drawNote(ctx, item, zoom, palette);
  for (const item of elements) if (item.kind === 'stroke') {
    if (item.pen!=='highlighter' && needsOutline(palette,item.color)) drawStroke(ctx,item,palette.text,2/zoom);
    drawStroke(ctx,item);
  }
  if (looseEnd) {
    const [start,end] = looseEnd;
    drawLink(ctx,{direction:'none'},{points:looseEnd,start,end},zoom,false,palette,true);
  }
  if (source && pointer) {
    const target = index.get(hover);
    if (!target) index.set('', {id:'', x:pointer.x-.5, y:pointer.y-.5, w:1, h:1});
    const edge = {from:source, to:target?.id || '', lineType:'auto', sourcePort, targetPort:pinAt(target,pointer,zoom)};
    if (canConnect(source,hover,sourcePort,edge.targetPort))
      drawLink(ctx,edge,connectionGeometry(edge,index),zoom,false,palette,true);
    if (!target) index.delete('');
  }
  if (connecting && pointer) {
    for (const id of new Set([source,hover])) {
      const item = index.get(id);
      if (!item) continue;
      const active = id === source ? sourcePort : pinAt(item,pointer,zoom);
      for (const side of Object.keys(PORTS)) {
        const {x,y} = portPoint(boardNode(item),side), r = (side === active ? 6 : 4)/zoom;
        ctx.lineWidth = 1.5/zoom;
        rect(ctx,{x:x-r,y:y-r,w:r*2,h:r*2},r,side === active ? accent : palette.surface,accent);
      }
    }
  }
  if (guides?.length) {
    ctx.strokeStyle = palette.guide; ctx.lineWidth = 1 / zoom;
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
    if (grouped && !(groupBox && canResize)) {
      const box = boundsOf(Array.from(selected, id => index.get(id)),index);
      if (box) {
        const pad = 3 / zoom;
        ctx.lineWidth = 2 / zoom;
        rect(ctx, {x: box.x - pad, y: box.y - pad, w: box.w + pad * 2, h: box.h + pad * 2}, 6 / zoom, null, accent);
      }
    }
    const outlined = new Set(grouped ? [hover, source] : [...selected, hover, source]);
    for (const id of outlined) {
      const item = index.get(id);
      if (!item) continue;
      if (item.kind === 'edge') {
        if (canResize && selected.size === 1 && selected.has(id)) {
          const path = connectionGeometry(item,index);
          if (!path) continue;
          ctx.lineWidth = 2/zoom;
          for (const {x,y,endpoint} of connectionHandles(path,zoom,item)) {
            const radius = (endpoint ? 6 : 4)/zoom;
            rect(ctx,{x:x-radius,y:y-radius,w:radius*2,h:radius*2},endpoint ? radius : 1/zoom,palette.surface,accent);
          }
        }
        continue;
      }
      const box = boundsOf([item]);
      const active = selected.has(id) || source === id;
      const inGroup = groupBox && canResize && selected.has(id);
      const pad = inGroup ? 0 : 3 / zoom;
      ctx.lineWidth = (inGroup ? 1 : active ? 2 : 1.5) / zoom;
      rect(ctx, {x: box.x - pad, y: box.y - pad, w: box.w + pad * 2, h: box.h + pad * 2},
        6 / zoom, null, erasing ? palette.danger : active && !inGroup ? accent : palette.hover);
      if (canResize && selected.size === 1 && selected.has(id) && item.kind !== 'stroke') {
        const side = 10 / zoom;
        for (const {x, y} of handles(box)) rect(ctx, {x: x - side / 2, y: y - side / 2, w: side, h: side}, 2 / zoom, palette.surface, accent);
      }
    }
  }
  if (groupBox && canResize) {
    ctx.save();
    ctx.lineWidth = 1.5 / zoom;
    ctx.setLineDash([5 / zoom, 3 / zoom]);
    rect(ctx,groupBox,0,null,accent);
    ctx.setLineDash([]);
    const r = 5.5 / zoom;
    for (const {x,y} of handles(groupBox)) {
      rect(ctx,{x:x-r,y:y-r,w:2*r,h:2*r},2/zoom,palette.surface,accent);
    }
    ctx.restore();
  }
  if (draft || marquee) {
    ctx.setLineDash([5 / zoom, 4 / zoom]); ctx.lineWidth = 1.5 / zoom;
    rect(ctx, draft || marquee, (draft ? 9 : 2) / zoom, accent+'20', accent);
  }
  ctx.restore();
}

function drawBackground(ctx, elements, index, selected, hover, zoom = 1, palette = original) {
  for (const item of elements) if (item.kind === 'frame') drawFrame(ctx, item, palette);
  for (const item of elements) if (item.kind === 'edge') {
    const active = selected?.has(item.id) || item.id === hover;
    drawLink(ctx,item,connectionGeometry(item,index),zoom,active,palette);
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
