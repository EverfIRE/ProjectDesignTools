export {removeElements} from '../core/visual-board.js';
import {edgeGeometry, routeGeometry, routeHandles, pointBounds, nearestPort, portPoint, flattenCubic, splitCubic} from '../edge-geometry.js';

// All geometry uses board coordinates. Hit tolerances are measured in screen pixels.
export function strokeWidthAt(stroke, index) {
  if (!index || stroke.pen==='marker' || stroke.pen==='highlighter') return stroke.width;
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
  // A diagonal square cap can extend beyond the radius on either axis.
  const cap = element.pen==='highlighter' ? Math.SQRT2 : 1;
  let previous = points.length === 1 ? element.width : 0;
  for (let i = 0; i < points.length; i++) {
    const [x, y] = points[i];
    const after = i + 1 < points.length ? strokeWidthAt(element, i + 1) : 0;
    const radius = Math.max(previous, after) * cap / 2;
    previous = after;
    left = Math.min(left, x - radius); top = Math.min(top, y - radius);
    right = Math.max(right, x + radius); bottom = Math.max(bottom, y + radius);
  }
  return {x: left, y: top, w: right - left, h: bottom - top};
}

export function boundsOf(elements, index) {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const element of elements) {
    if (element?.kind === 'edge') index ??= new Map(elements.filter(Boolean).map(el => [el.id, el]));
    const box = element?.kind === 'edge' ? edgeBounds(element, index) : boxOf(element);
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

// The graph engine uses width/height and source/target. Keep the original
// board vocabulary on disk, including the absence of optional presentation fields.
export function boardNode(item) {
  const box = boxOf(item);
  return box && {id:item.id, x:box.x, y:box.y, width:box.w, height:box.h};
}

// Clicking the card body keeps both ports automatic. A deliberate drag
// from/to one of the four pins fixes that end to the specified side.
export function pinAt(item, point, zoom) {
  if (!item) return 'auto';
  const node = boardNode(item), side = nearestPort(node,point), pin = portPoint(node,side);
  return Math.hypot(pin.x-point.x,pin.y-point.y)*zoom <= 10 ? side : 'auto';
}

// A click on one card starts a connection. Only two distinct pins on
// that card form an intentional loop, never an ordinary click.
export function canConnect(from, to, sourcePort, targetPort) {
  return from !== to || (sourcePort !== 'auto' && targetPort !== 'auto' && sourcePort !== targetPort);
}

const parallelLanes = new WeakMap();
function laneOf(edge, index) {
  if (!parallelLanes.has(index)) {
    const lanes = new Map(), counts = new Map();
    for (const item of index.values()) if (item.kind === 'edge') {
      const key = [item.from,item.to].sort().join(':'), lane = counts.get(key) || 0;
      counts.set(key, lane + 1); lanes.set(item.id, lane);
    }
    parallelLanes.set(index, lanes);
  }
  return parallelLanes.get(index).get(edge.id) || 0;
}

export function connectionGeometry(edge, index) {
  const a = boardNode(index.get(edge.from)), b = boardNode(index.get(edge.to));
  if (!a || !b) return null;
  const link = {...edge, source:edge.from, target:edge.to};
  const autoPorts = (!edge.sourcePort || edge.sourcePort === 'auto') && (!edge.targetPort || edge.targetPort === 'auto');
  const overlap = a.x <= b.x+b.width+8 && b.x <= a.x+a.width+8 && a.y <= b.y+b.height+8 && b.y <= a.y+a.height+8;
  if (autoPorts && (!edge.lineType || (overlap && edge.from !== edge.to))) {
    // Preserve old arcs and the board-specific inner anchors for nested frames.
    // Convert the quadratic exactly so the graph's draggable cubic controls apply.
    const {start,control,end} = edgePath(edge,index);
    const handle = p => ({x:(p.x+2*control.x)/3, y:(p.y+2*control.y)/3});
    const curve = [start,handle(start),handle(end),end];
    const label = {x:(start.x+2*control.x+end.x)/4,y:(start.y+2*control.y+end.y)/4};
    return routeGeometry(link,{start,end,curve,label,bounds:pointBounds(curve),
      sourcePort:nearestPort(a,start),targetPort:nearestPort(b,end)});
  }
  return edgeGeometry(link, [a,b], laneOf(edge,index));
}

export function connectionPoints(path) {
  if (path.points) return path.points;
  if (path.curve) return flattenCubic(path.curve);
  return path.curves.flatMap((curve,i) => flattenCubic(curve).slice(i ? 1 : 0));
}

export function labelBox(edge, path) {
  const lines = edge.label.split('\n');
  const size = edge.fontSize ?? 14, scale = size / 14;
  const widths = lines.map(line => [...line].reduce((n,c) => n + (c.codePointAt(0)>255 ? 14 : 9),0) *
    scale * (edge.fontWeight >= 600 ? 1.08 : 1));
  const limit = Math.max(338, size * 10);
  const width = Math.min(limit,Math.max(...widths)) + 22;
  const height = 10 + Math.round(20*scale) * Math.min(4,widths.reduce((n,w)=>n+Math.max(1,Math.ceil(w/limit)),0));
  return {x:path.label.x-width/2,y:path.label.y-height/2,w:width,h:height};
}

export function edgeBounds(edge, index) {
  const path = connectionGeometry(edge,index);
  if (!path) return null;
  const b = pointBounds(connectionPoints(path));
  const stroke = {x:b.x-7,y:b.y-7,w:b.w+14,h:b.h+14};
  return edge.label ? boundsOf([stroke,labelBox(edge,path)]) : stroke;
}

export function connectionHandles(path, zoom, edge) {
  const {start,end} = path;
  const pad = Math.hypot(end.x-start.x,end.y-start.y)*zoom < 16 ? 10/zoom : 0;
  return [{endpoint:'from',x:start.x-pad,y:start.y},{endpoint:'to',x:end.x+pad,y:end.y},
    ...(edge ? routeHandles(edge,path,zoom) : [])];
}

function nearConnection(point, edge, path, tolerance) {
  const inside = ({x,y,w,h}) => point.x>=x-tolerance && point.x<=x+w+tolerance && point.y>=y-tolerance && point.y<=y+h+tolerance;
  if (edge.label && inside(labelBox(edge,path))) return true;
  if (!inside(path.bounds)) return false;
  const points = connectionPoints(path);
  return points.some((p,i) => i && nearSegment(point, points[i-1].x, points[i-1].y, p.x, p.y, tolerance));
}

export function hitTest(elements, point, zoom = 1, {nodesOnly = false, index} = {}) {
  const tolerance = 5 / zoom;
  let note = null, video = null, media = null, frame = null, hasEdges = false;
  for (let i = elements.length - 1; i >= 0; i--) {
    const item = elements[i];
    if (item.kind === 'stroke') {
      if (!nodesOnly && nearStroke(point, item, tolerance)) return item;
    } else if (item.kind === 'edge') hasEdges = true;
    else if ((point.x >= item.x && point.x <= item.x + item.w && point.y >= item.y && point.y <= item.y + item.h) ||
        (nodesOnly && point.x >= item.x-2*tolerance && point.x <= item.x+item.w+2*tolerance &&
         point.y >= item.y-2*tolerance && point.y <= item.y+item.h+2*tolerance && pinAt(item,point,zoom) !== 'auto')) {
      if (item.kind === 'note') {
        if (nodesOnly) return item;
        note ??= item;
      } else if (item.kind === 'videoLink') video ??= item;
      else if (item.kind === 'media') media ??= item;
      else frame ??= item;
    }
  }
  if (note || video || media) return note || video || media;
  if (hasEdges && !nodesOnly) {
    const byId = index ?? new Map(elements.map(item => [item.id, item]));
    for (let i = elements.length - 1; i >= 0; i--) {
      const item = elements[i];
      if (item.kind !== 'edge') continue;
      const path = connectionGeometry(item, byId);
      if (path && nearConnection(point, item, path, tolerance + (item.style === 'thick' ? 2 : 1))) return item;
    }
  }
  return frame;
}

// Use the rendered arrow polygon for both drawing and marquee selection.
export function arrowPolygons(edge, path) {
  if (edge.direction === 'none') return [];
  const {start, end} = path;
  const controls = path.points || path.curve || path.curves.flat();
  const polygons = [];
  function add(at, toward) {
    if (!toward) return;
    const angle = Math.atan2(at.y - toward.y, at.x - toward.x);
    const scale = edge.style === 'thick' ? 1.25 : 1;
    const c = Math.cos(angle) * scale, s = Math.sin(angle) * scale;
    polygons.push([[0,0],[-12,-5],[-10,0],[-12,5]].map(([x,y]) =>
      ({x:at.x + x*c - y*s, y:at.y + x*s + y*c})));
  }
  add(end, controls.findLast(p => p.x !== end.x || p.y !== end.y));
  if (edge.direction === 'both') add(start, controls.find(p => p.x !== start.x || p.y !== start.y));
  return polygons;
}

function overlaps(a, b, pad = 0) {
  return a.x <= b.x+b.w+pad && b.x <= a.x+a.w+pad && a.y <= b.y+b.h+pad && b.y <= a.y+a.h+pad;
}

function touchesSegment(rect, x, y, u, v, radius) {
  const left = rect.x, right = left+rect.w, top = rect.y, bottom = top+rect.h;
  if (Math.max(x,u)+radius < left || Math.min(x,u)-radius > right ||
      Math.max(y,v)+radius < top || Math.min(y,v)-radius > bottom) return false;
  // Test the segment against the two strips of the expanded rectangle.
  // Its rounded corners are covered by the point-to-segment tests below.
  const crosses = (l,t,r,b) => {
    if (Math.max(x,u)<l || Math.min(x,u)>r || Math.max(y,v)<t || Math.min(y,v)>b) return false;
    const dx = u-x, dy = v-y;
    return Math.abs((l+r-2*x)*dy - (t+b-2*y)*dx) <= (r-l)*Math.abs(dy) + (b-t)*Math.abs(dx);
  };
  return crosses(left-radius,top,right+radius,bottom) || crosses(left,top-radius,right,bottom+radius)
    || [left,right].some(cx => [top,bottom].some(cy => nearSegment({x:cx,y:cy},x,y,u,v,radius)));
}

function touchesArrow(rect, polygon) {
  let inside = false;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i], b = polygon[(i+1)%polygon.length];
    if (touchesSegment(rect,a.x,a.y,b.x,b.y,0)) return true;
    if ((a.y>rect.y) !== (b.y>rect.y) && rect.x < a.x+(rect.y-a.y)*(b.x-a.x)/(b.y-a.y)) inside = !inside;
  }
  return inside;
}

// Subdivide only the portions near the selection. The coarser polyline used
// for pointer targeting can miss a box grazing the outer edge of a curve.
function touchesCurve(rect, curve, radius, depth = 0) {
  if (!overlaps(pointBounds(curve),rect,radius)) return false;
  const [a,b,c,d] = curve;
  if (touchesSegment(rect,a.x,a.y,a.x,a.y,radius) || touchesSegment(rect,d.x,d.y,d.x,d.y,radius)) return true;
  const epsilon = 1e-6;
  if (depth >= 24 || (nearSegment(b,a.x,a.y,d.x,d.y,epsilon) && nearSegment(c,a.x,a.y,d.x,d.y,epsilon))) {
    return touchesSegment(rect,a.x,a.y,d.x,d.y,radius+epsilon);
  }
  const [left,right] = splitCubic(curve);
  return touchesCurve(rect,left,radius,depth+1) || touchesCurve(rect,right,radius,depth+1);
}

export function marqueeIntersects(item, rect, index) {
  if (item.kind === 'stroke') {
    return item.points.some(([x,y], i, points) => {
      if (!i && points.length > 1) return false;
      const [u,v] = points[i-1] || points[i];
      return touchesSegment(rect,x,y,u,v,strokeWidthAt(item,i)/2);
    });
  }
  if (item.kind !== 'edge') return overlaps(item,rect);
  const path = connectionGeometry(item,index);
  if (!path) return false;
  if (item.label && overlaps(labelBox(item,path),rect)) return true;
  if (!overlaps(path.bounds,rect,17)) return false;
  const radius = item.style === 'thick' ? 2 : 1;
  const touchesLine = path.points
    ? path.points.some((p,i,points) => i && touchesSegment(rect,points[i-1].x,points[i-1].y,p.x,p.y,radius))
    : (path.curve ? [path.curve] : path.curves).some(curve => touchesCurve(rect,curve,radius));
  return touchesLine || arrowPolygons(item,path).some(polygon => touchesArrow(rect,polygon));
}
