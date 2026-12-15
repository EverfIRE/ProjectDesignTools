// All geometry uses board coordinates. Hit tolerances are measured in screen pixels.
export function strokeWidthAt(stroke, index) {
  if (!index) return stroke.width;
  const pressure = stroke.points[index][2] ?? stroke.points[index - 1][2] ?? 0.5;
  return Math.max(0.5, Math.min(stroke.width * 2, stroke.width * (0.4 + pressure * 1.2)));
}

export function boxOf(element) {
  if (!element || element.kind === 'edge') return null;
  if (element.kind !== 'stroke') {
    const {x, y, w, h} = element;
    return {x, y, w, h};
  }
  const {points} = element;
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  // Each point belongs to up to two round-capped segments.
  let previous = points.length === 1 ? element.width : 0;
  for (let i = 0; i < points.length; i++) {
    const [x, y] = points[i];
    const after = i + 1 < points.length ? strokeWidthAt(element, i + 1) : 0;
    const radius = Math.max(previous, after) / 2;
    previous = after;
    left = Math.min(left, x - radius); top = Math.min(top, y - radius);
    right = Math.max(right, x + radius); bottom = Math.max(bottom, y + radius);
  }
  return {x: left, y: top, w: right - left, h: bottom - top};
}

export function boundsOf(elements) {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const element of elements) {
    const box = boxOf(element);
    if (!box) continue;
    left = Math.min(left, box.x); top = Math.min(top, box.y);
    right = Math.max(right, box.x + box.w); bottom = Math.max(bottom, box.y + box.h);
  }
  return left === Infinity ? null : {x: left, y: top, w: right - left, h: bottom - top};
}

function arc(start, end) {
  const dx = end.x - start.x, dy = end.y - start.y;
  const bend = Math.min(0.2, 48 / (Math.hypot(dx, dy) || 1));
  const control = {x: (start.x + end.x) / 2 - dy * bend, y: (start.y + end.y) / 2 + dx * bend};
  return {start, control, end};
}

// A frame can enclose the other endpoint. Draw inside it, across the widest gap.
function insideFrame(frame, child) {
  const gaps = [child.x - frame.x, frame.x + frame.w - child.x - child.w,
    child.y - frame.y, frame.y + frame.h - child.y - child.h];
  if (Math.min(...gaps) < 0 || Math.max(...gaps) < 12) return null;
  const side = gaps.indexOf(Math.max(...gaps));
  const x = child.x + child.w / 2, y = child.y + child.h / 2;
  if (side === 0) return arc({x: frame.x + 3, y}, {x: child.x - 3, y});
  if (side === 1) return arc({x: frame.x + frame.w - 3, y}, {x: child.x + child.w + 3, y});
  if (side === 2) return arc({x, y: frame.y + 3}, {x, y: child.y - 3});
  return arc({x, y: frame.y + frame.h - 3}, {x, y: child.y + child.h + 3});
}

export function edgePath(edge, byId) {
  const from = byId.get(edge.from), to = byId.get(edge.to);
  const a = boxOf(from), b = boxOf(to);
  if (!a || !b) return null;
  const ax = a.x + a.w / 2, ay = a.y + a.h / 2, bx = b.x + b.w / 2, by = b.y + b.h / 2;
  const dx = bx - ax, dy = by - ay;
  const gapX = Math.abs(dx) - (a.w + b.w) / 2, gapY = Math.abs(dy) - (a.h + b.h) / 2;
  // Clip the center line against expanded bounds so neither endpoint hides the arrow.
  if (Math.max(gapX, gapY) > 8) {
    const anchor = (box, sign) => {
      const tx = (box.w / 2 + 3) / Math.abs(dx), ty = (box.h / 2 + 3) / Math.abs(dy);
      const t = sign * Math.min(tx, ty);
      return {axis: tx < ty ? 'x' : 'y', point: {x: box.x + box.w / 2 + dx * t, y: box.y + box.h / 2 + dy * t}};
    };
    const first = anchor(a, 1), last = anchor(b, -1);
    const path = arc(first.point, last.point);
    // Very narrow cards can hide a highly oblique curve. Keep the control
    // point outside the two faces the connector crosses.
    for (const {axis} of [first, last]) {
      const lo = Math.min(path.start[axis], path.end[axis]), hi = Math.max(path.start[axis], path.end[axis]);
      path.control[axis] = Math.max(lo, Math.min(hi, path.control[axis]));
    }
    return path;
  }
  const inner = from.kind === 'frame' && insideFrame(a, b);
  if (inner) return inner;
  const reverse = to.kind === 'frame' && insideFrame(b, a);
  if (reverse) return {start: reverse.end, control: reverse.control, end: reverse.start};
  // Touching or overlapping nodes need a loop instead of a backwards arrow.
  if (Math.abs(dx) >= Math.abs(dy)) {
    const sign = dx < 0 ? -1 : 1;
    const start = {x: ax - sign * a.w / 4, y: a.y - 3}, end = {x: bx + sign * b.w / 4, y: b.y - 3};
    return {start, control: {x: (start.x + end.x) / 2, y: Math.min(start.y, end.y) - 64}, end};
  }
  const sign = Math.sign(dy);
  const start = {x: a.x - 3, y: ay - sign * a.h / 4}, end = {x: b.x - 3, y: by + sign * b.h / 4};
  return {start, control: {x: Math.min(start.x, end.x) - 64, y: (start.y + end.y) / 2}, end};
}

function nearSegment(point, x, y, endX, endY, tolerance) {
  const dx = endX - x, dy = endY - y;
  const px = point.x - x, py = point.y - y;
  const t = Math.max(0, Math.min(1, (px * dx + py * dy) / (dx * dx + dy * dy || 1)));
  return (px - t * dx) ** 2 + (py - t * dy) ** 2 <= tolerance ** 2;
}

function nearStroke(point, stroke, tolerance) {
  const {points} = stroke;
  for (let i = points.length === 1 ? 0 : 1; i < points.length; i++) {
    const a = points[i - 1] ?? points[i], b = points[i];
    if (nearSegment(point, a[0], a[1], b[0], b[1], tolerance + strokeWidthAt(stroke, i) / 2)) return true;
  }
  return false;
}

function nearCurve(point, {start, control, end}, tolerance) {
  if (point.x < Math.min(start.x, control.x, end.x) - tolerance || point.x > Math.max(start.x, control.x, end.x) + tolerance ||
      point.y < Math.min(start.y, control.y, end.y) - tolerance || point.y > Math.max(start.y, control.y, end.y) + tolerance) return false;
  // Quadratic chord error falls as 1/n². Bound it to a fraction of the tolerance.
  const curvature = Math.hypot(start.x + end.x - 2 * control.x, start.y + end.y - 2 * control.y);
  const steps = Math.max(1, Math.ceil(Math.sqrt(2 * curvature / tolerance)));
  let x = start.x, y = start.y;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps, u = 1 - t;
    const nextX = u * u * start.x + 2 * t * u * control.x + t * t * end.x;
    const nextY = u * u * start.y + 2 * t * u * control.y + t * t * end.y;
    if (nearSegment(point, x, y, nextX, nextY, tolerance)) return true;
    x = nextX; y = nextY;
  }
  return false;
}

export function hitTest(elements, point, zoom = 1, {nodesOnly = false} = {}) {
  const tolerance = 5 / zoom;
  let note = null, media = null, frame = null, hasEdges = false;
  for (let i = elements.length - 1; i >= 0; i--) {
    const item = elements[i];
    if (item.kind === 'stroke') {
      if (!nodesOnly && nearStroke(point, item, tolerance)) return item;
    } else if (item.kind === 'edge') hasEdges = true;
    else if (point.x >= item.x && point.x <= item.x + item.w && point.y >= item.y && point.y <= item.y + item.h) {
      if (item.kind === 'note') {
        if (nodesOnly) return item;
        note ??= item;
      } else if (item.kind === 'media') media ??= item;
      else frame ??= item;
    }
  }
  if (note || media) return note || media;
  if (hasEdges && !nodesOnly) {
    const byId = new Map(elements.map(item => [item.id, item]));
    for (let i = elements.length - 1; i >= 0; i--) {
      const item = elements[i];
      if (item.kind !== 'edge') continue;
      const path = edgePath(item, byId);
      if (path && nearCurve(point, path, tolerance + 1)) return item;
    }
  }
  return frame;
}

export function removeElements(elements, idsSet) {
  const removed = new Set(idsSet), dependents = new Map();
  for (const item of elements) if (item.kind === 'edge') {
    for (const endpoint of [item.from, item.to]) {
      if (!dependents.has(endpoint)) dependents.set(endpoint, []);
      dependents.get(endpoint).push(item.id);
    }
  }
  // Set iteration visits appended IDs too, including edges attached to other edges.
  for (const id of removed) for (const edge of dependents.get(id) ?? []) removed.add(edge);
  return elements.filter(item => !removed.has(item.id)).map(item => {
    if (!removed.has(item.parentId)) return item;
    const {parentId, ...detached} = item;
    return detached;
  });
}
