import {VISUAL_BOARD_LIMITS} from '../core/visual-board.js';
import {EDGE_BEND_LIMIT} from '../core/graph-appearance.js';
import {boundsOf,boxOf} from './board-geometry.js';
import {textValue} from './board-text.js';

// Frames store absolute child positions. Walk explicit parent links once, even
// when a frame and one of its children were both selected.
function movableIds(elements, ids) {
  const selected = new Set();
  let hasFrame = false;
  for (const item of elements) if (item.kind !== 'edge' && ids.has(item.id)) {
    selected.add(item.id);
    if (item.kind === 'frame') hasFrame = true;
  }
  if (!hasFrame) return selected;
  const children = new Map();
  for (const {id, parentId} of elements) if (parentId) {
    if (!children.has(parentId)) children.set(parentId, []);
    children.get(parentId).push(id);
  }
  for (const id of selected) for (const child of children.get(id) ?? []) selected.add(child);
  return selected;
}

export function moveElements(elements, idsSet, dx, dy) {
  if (!idsSet.size || (!dx && !dy)) return elements;
  const selected = movableIds(elements, idsSet);
  if (!selected.size) return elements;
  // Clamp the shared delta, never the individual positions, to preserve shape.
  const limit = VISUAL_BOARD_LIMITS.coordinate;
  const constrain = (x, y) => {
    dx = Math.max(-limit - x, Math.min(limit - x, dx));
    dy = Math.max(-limit - y, Math.min(limit - y, dy));
  };
  for (const item of elements) if (selected.has(item.id)) {
    if (item.kind === 'stroke') {
      for (const [x, y] of item.points) constrain(x, y);
    } else constrain(item.x, item.y);
  }
  if (!dx && !dy) return elements;
  // Cancellation can otherwise produce e.g. 100000.00000000001 at a boundary.
  const coordinate = value => Math.max(-limit, Math.min(limit, value));
  return elements.map(item => {
    if (!selected.has(item.id)) return item;
    if (item.kind === 'stroke') return {...item, points: item.points.map(([x, y, ...rest]) => [coordinate(x + dx), coordinate(y + dy), ...rest])};
    return {...item, x: coordinate(item.x + dx), y: coordinate(item.y + dy)};
  });
}

export function assignFrames(elements, idsSet) {
  if (!idsSet.size) return elements;
  const frames = elements.filter(item => item.kind === 'frame').sort((a, b) => a.w * a.h - b.w * b.h);
  let changed = false;
  const next = elements.map(item => {
    if (!idsSet.has(item.id) || item.kind === 'edge' || item.kind === 'frame') return item;
    const box = boxOf(item);
    const parent = frames.find(frame => box.x >= frame.x && box.y >= frame.y &&
      box.x + box.w <= frame.x + frame.w && box.y + box.h <= frame.y + frame.h);
    if (item.parentId === parent?.id) return item;
    changed = true;
    const {parentId, ...child} = item;
    return parent ? {...child, parentId: parent.id} : child;
  });
  return changed ? next : elements;
}

// Edges use offsets relative to their endpoints. Only transform the route if
// both endpoints are transformed. A crossing edge keeps its external anchor.
export function scaleGroup(elements,selection) {
  if (selection.size < 2) return null;
  const ids = movableIds(elements,selection);
  if (ids.size < 2) return null;
  const box = boundsOf(elements.filter(item=>ids.has(item.id)));
  if (!box || box.w*box.w+box.h*box.h === 0) return null;
  for (const item of elements) {
    if (item.kind === 'edge' && ids.has(item.from) && ids.has(item.to)) ids.add(item.id);
  }
  return {box,ids};
}

const clamp = (n,min,max) => Math.min(max,Math.max(min,n));
export function beginScale(elements,{box,ids},corner) {
  const {coordinate,frameNoteSize,strokeWidth} = VISUAL_BOARD_LIMITS;
  const vx = corner.includes('w') ? -box.w : box.w;
  const vy = corner.includes('n') ? -box.h : box.h;
  const x = box.x + (box.w-vx)/2, y = box.y + (box.h-vy)/2;
  let min = .001, max = Infinity;
  // Intersect all legal ranges once. Clamping objects separately breaks the
  // shared transform, especially when the fixed corner is outside the canvas.
  function constrain(value,anchor) {
    const delta = value-anchor;
    if (!delta) return;
    const a = (-coordinate-anchor)/delta, b = (coordinate-anchor)/delta;
    min = Math.max(min,Math.min(a,b));
    max = Math.min(max,Math.max(a,b));
  }
  for (const item of elements) if (ids.has(item.id)) {
    if (item.kind === 'edge') {
      for (const p of [item.bend,...(item.waypoints ?? []),...(item.curveControls ?? [])]) {
        if (p) max = Math.min(max,EDGE_BEND_LIMIT / Math.max(Math.abs(p.x),Math.abs(p.y)));
      }
    } else if (item.kind === 'stroke') {
      max = Math.min(max,strokeWidth/item.width);
      for (const [px,py] of item.points) { constrain(px,x); constrain(py,y); }
    } else {
      constrain(item.x,x); constrain(item.y,y);
      min = Math.max(min,40/Math.min(item.w,item.h));
      max = Math.min(max,frameNoteSize/Math.max(item.w,item.h));
    }
  }
  return {box,ids,x,y,vx,vy,min:Math.min(min,1),max:Math.max(max,1)};
}

export function scaleElements(elements,{box,ids,x,y,vx,vy,min,max},dx,dy) {
  const requested = 1 + (dx*vx + dy*vy)/(vx*vx + vy*vy);
  const factor = clamp(requested,min,max);
  const result = {factor,limited:factor!==requested,box,elements};
  if (factor === 1) return result;
  const {coordinate,frameNoteSize,strokeWidth,minFontSize,maxFontSize} = VISUAL_BOARD_LIMITS;
  const pos = (v,anchor) => clamp(anchor+(v-anchor)*factor,-coordinate,coordinate);
  const offset = v => clamp(v*factor,-EDGE_BEND_LIMIT,EDGE_BEND_LIMIT);
  const control = p => ({x:offset(p.x),y:offset(p.y)});
  result.box = {x:x+(box.x-x)*factor,y:y+(box.y-y)*factor,w:box.w*factor,h:box.h*factor};
  result.elements = elements.map(item=>{
    if (!ids.has(item.id)) return item;
    if (item.kind === 'stroke') return {...item,width:Math.min(strokeWidth,item.width*factor),
      points:item.points.map(([px,py,...pressure])=>[pos(px,x),pos(py,y),...pressure])};
    const next = {...item};
    if (item.kind === 'edge') {
      if (item.bend) next.bend = control(item.bend);
      if (item.waypoints) next.waypoints = item.waypoints.map(control);
      if (item.curveControls) next.curveControls = item.curveControls.map(control);
    } else {
      next.x = pos(item.x,x); next.y = pos(item.y,y);
      next.w = clamp(item.w*factor,40,frameNoteSize); next.h = clamp(item.h*factor,40,frameNoteSize);
    }
    if (item.kind === 'note' || item.kind === 'frame' || (item.kind === 'edge' && (item.label || item.fontSize))) {
      const size = textValue(item,'fontSize');
      const scaled = clamp(Math.round(size*factor),minFontSize,maxFontSize);
      if (scaled !== size) next.fontSize = scaled;
    }
    return next;
  });
  return result;
}

export function duplicateElements(elements, idsSet, makeId, offset = 24) {
  const selected = movableIds(elements, idsSet), ids = new Set();
  if (!selected.size) return {elements, ids};
  const originals = elements.filter(item => item.kind === 'edge'
    ? selected.has(item.from) && selected.has(item.to) : selected.has(item.id));
  const remap = new Map(originals.map(item => [item.id, makeId()]));
  const copies = originals.map(item => {
    const id = remap.get(item.id);
    if (idsSet.has(item.id)) ids.add(id);
    if (item.kind === 'edge') return {...item, id, from: remap.get(item.from), to: remap.get(item.to)};
    if (remap.has(item.parentId)) return {...item, id, parentId: remap.get(item.parentId)};
    return {...item, id};
  });
  return {elements: elements.concat(moveElements(copies, ids, offset, offset)), ids};
}

// Align like edges or centers of a single card. Work in world units but
// use a constant screen-space snap distance, capped for very wide overviews.
export function snapMove(item, others, dx, dy, zoom) {
  const guides = [];
  const threshold = Math.min(14, 5 / zoom);
  for (const [axis, size, cross, length] of [['x','w','y','h'], ['y','h','x','w']]) {
    const delta = axis === 'x' ? dx : dy;
    let best = threshold, match;
    for (const other of others) {
      if (item === other || item.kind !== other.kind) continue;
      for (const t of [0, .5, 1]) {
        const line = other[axis] + t * other[size];
        const gap = line - (item[axis] + delta + t * item[size]);
        if (Math.abs(gap) >= best || (!delta && gap)) continue;
        best = Math.abs(gap);
        match = {other, line, gap};
      }
    }
    if (!match) continue;
    const {other, line, gap} = match;
    if (axis === 'x') dx += gap;
    else dy += gap;
    const start = item[cross] + (cross === 'x' ? dx : dy);
    guides.push({axis, line, from: Math.min(start, other[cross]), to: Math.max(start + item[length], other[cross] + other[length])});
  }
  return {dx, dy, guides};
}
