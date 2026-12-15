import {VISUAL_BOARD_LIMITS} from '../core/visual-board.js';
import {boxOf} from './board-geometry.js';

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
