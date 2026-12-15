import { measureNodeText } from './graph-appearance.js';
import { fail } from './mindmap-limits.js';

// Logical SVG units. Font measurement is shared with rendering, including markers.
const STYLES = [
  { kind: 'box', fill: '#3D47AD', stroke: '#333333', text: '#FFFFFF', fontSize: 28, fontWeight: 700, strokeWidth: 1, paddingX: 24, paddingY: 14 },
  { kind: 'box', fill: '#EEEEEE', stroke: '#333333', text: '#222222', fontSize: 16, fontWeight: 600, strokeWidth: 1, paddingX: 16, paddingY: 8 },
  { kind: 'underline', fill: 'none', stroke: '#333333', text: '#222222', fontSize: 14, fontWeight: 400, strokeWidth: 1, paddingX: 8, paddingY: 3 },
];
const WIDTHS = [340, 300, 320];
const ROOT_GAP = 50, DEPTH_GAP = 22, SIBLING_GAP = 12, BRANCH_GAP = 42, FOREST_GAP = 80;
const DIRECTIONS = new Set(['left', 'right', 'up', 'down']);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const number = value => typeof value === 'number' && Number.isFinite(value) ? value
  : typeof value === 'string' && /^-?\d+(?:\.\d+)?$/.test(value.trim()) ? Number(value) : null;
function paint(value, none = false) {
  if (none && value === 'none') return value;
  if (typeof value !== 'string') return null;
  if (/^#[\da-f]{6}$/i.test(value)) return value.toUpperCase();
  if (/^#[\da-f]{3}$/i.test(value)) return `#${[...value.slice(1)].map(char => char + char).join('')}`.toUpperCase();
  return null;
}
function length(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const match = typeof value === 'string' && value.trim().match(/^(-?\d+(?:\.\d+)?)(px|pt)?$/);
  return match ? Number(match[1]) * (match[2] === 'pt' ? 4 / 3 : 1) : null;
}
function direction(value) { return typeof value === 'string' && DIRECTIONS.has(value.toLowerCase()) ? value.toLowerCase() : null; }
function structure(value, warn) {
  if (value === undefined) return null;
  if (typeof value === 'string') {
    if (/^org\.xmind\.ui\.(?:logic|tree)\.(?:left|right)$/.test(value) || /^org\.xmind\.ui\.orgchart\.(?:up|down)$/.test(value)) return value.split('.').at(-1);
    if (/^org\.xmind\.ui\.map\.(?:unbalanced|balanced|clockwise)$/.test(value)) return 'map';
    if (DIRECTIONS.has(value)) return value;
  }
  warn('METADATA_NOT_IMPORTED'); return null;
}

/** Only copy supported scalar hints. Source objects never become stored graph metadata. */
export function readXmindTopicHints(topic, warn) {
  const hints = { appearance: {} };
  hints.structure = structure(topic.structureClass ?? topic['structure-class'], warn);
  const sideValue = topic.side ?? topic.direction;
  if (sideValue !== undefined) { hints.side = direction(sideValue); if (!hints.side) warn('METADATA_NOT_IMPORTED'); }
  if (topic.position !== undefined) {
    const x = object(topic.position) ? number(topic.position.x) : null, y = object(topic.position) ? number(topic.position.y) : null;
    if (x !== null && y !== null && Math.abs(x) <= 1e12 && Math.abs(y) <= 1e12) hints.position = { x, y };
    else warn('SOURCE_POSITIONS_ADJUSTED');
  }
  if (topic.width !== undefined) {
    const width = number(topic.width);
    if (width !== null && width >= 16 && width <= 4096) hints.width = width;
    else warn('METADATA_NOT_IMPORTED');
  }
  const count = value => {
    const parsed = number(value);
    if (parsed === -1) return;
    if (Number.isInteger(parsed) && parsed >= 0 && parsed <= 2000) hints.rightCount = parsed;
    else warn('METADATA_NOT_IMPORTED');
  };
  if (topic.rightNumber !== undefined || topic['right-number'] !== undefined) count(topic.rightNumber ?? topic['right-number']);
  if (topic.extensions !== undefined) {
    if (!Array.isArray(topic.extensions)) warn('METADATA_NOT_IMPORTED');
    else for (const extension of topic.extensions) {
      if (!object(extension) || !/^org\.xmind\.ui\.map\./.test(extension.provider || '') || !Array.isArray(extension.content)) { warn('METADATA_NOT_IMPORTED'); continue; }
      for (const entry of extension.content) {
        if (object(entry) && entry.name === 'right-number') count(entry.content);
        else warn('METADATA_NOT_IMPORTED');
      }
    }
  }
  if (topic.markers !== undefined) {
    if (!Array.isArray(topic.markers)) warn('LABELS_NOT_IMPORTED');
    else for (const marker of topic.markers) {
      if (object(marker) && marker.markerId === 'tag-green' && !hints.appearance.marker) hints.appearance.marker = '#20BD87';
      else warn('LABELS_NOT_IMPORTED');
    }
  }
  if (topic.style !== undefined) {
    const properties = object(topic.style) && object(topic.style.properties) ? topic.style.properties : null;
    if (!properties) warn('METADATA_NOT_IMPORTED');
    else for (const [key, value] of Object.entries(properties)) {
      if (['svg:fill', 'fo:color', 'border-line-color', 'line-color'].includes(key)) {
        const color = paint(value, key !== 'fo:color' && key !== 'line-color');
        if (!color) warn('METADATA_NOT_IMPORTED');
        else if (key === 'line-color') hints.branchStroke = color;
        else hints.appearance[{ 'svg:fill': 'fill', 'fo:color': 'text', 'border-line-color': 'stroke' }[key]] = color;
      } else if (key === 'fo:font-size' || key === 'border-line-width') {
        const size = length(value), [min, max] = key === 'fo:font-size' ? [8, 48] : [0, 8];
        if (size === null || size < min || size > max) warn('METADATA_NOT_IMPORTED');
        else hints.appearance[key === 'fo:font-size' ? 'fontSize' : 'strokeWidth'] = size;
      } else if (key === 'fo:font-weight') {
        const weight = value === 'normal' ? 400 : value === 'bold' ? 700 : number(value);
        if (weight === null || weight < 100 || weight > 900) warn('METADATA_NOT_IMPORTED');
        else hints.appearance.fontWeight = weight < 500 ? 400 : weight < 650 ? 600 : 700;
      } else if (key === 'shape-class') {
        if (value === 'org.xmind.topicShape.underline') hints.appearance.kind = 'underline';
        else if (['org.xmind.topicShape.roundedRect', 'org.xmind.topicShape.rect'].includes(value)) hints.appearance.kind = 'box';
        else warn('METADATA_NOT_IMPORTED');
      } else warn('METADATA_NOT_IMPORTED');
    }
  }
  return hints;
}

function measure(record) {
  const level = Math.min(record.depth, 2), appearance = { ...STYLES[level], ...record.hints.appearance };
  let maxWidth = record.hints.width || WIDTHS[level], size = measureNodeText(record.node.label, { ...appearance, maxWidth });
  while (size.height > 4096 && maxWidth < 4096) {
    maxWidth = Math.min(4096, maxWidth * 2); size = measureNodeText(record.node.label, { ...appearance, maxWidth });
  }
  if (size.height > 4096) fail('NODE_TEXT_TOO_TALL', '主题的显式换行过多，完整文字超过 4096 像素节点高度；请拆分该主题后再导入。');
  record.node.appearance = appearance;
  record.node.width = Math.max(size.width, record.hints.width || 0);
  record.node.height = size.height;
}
function bbox(items) {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const { record, x, y } of items) {
    left = Math.min(left, x - record.node.width / 2); right = Math.max(right, x + record.node.width / 2);
    top = Math.min(top, y - record.node.height / 2); bottom = Math.max(bottom, y + record.node.height / 2);
  }
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}
function positionSide(child, parent) {
  const point = child.hints.position;
  if (!point) return null;
  const origin = parent.hints.position || { x: 0, y: 0 }, x = point.x - origin.x;
  return x === 0 ? null : x < 0 ? 'left' : 'right';
}
function splitIndex(children, previews, sides) {
  if (children.length <= 1) return children.length;
  let best = 1, difference = Infinity;
  for (let split = 1; split < children.length; split++) {
    let left = 0, right = 0, nl = 0, nr = 0;
    children.forEach((_, i) => {
      const side = sides[i] || (i < split ? 'right' : 'left');
      if (side === 'left') { left += previews[i].bounds.height; nl++; }
      else { right += previews[i].bounds.height; nr++; }
    });
    const delta = Math.abs(left + Math.max(0, nl - 1) * BRANCH_GAP - right - Math.max(0, nr - 1) * BRANCH_GAP);
    if (delta < difference) { difference = delta; best = split; }
  }
  return best;
}
function planner() {
  const cache = new Map();
  function plan(record, inherited = 'right', isRoot = false) {
    const key = `${record.node.id}:${inherited}:${isRoot}`;
    if (cache.has(key)) return cache.get(key);
    const items = [{ record, x: 0, y: 0, side: null }], children = record.children;
    const fixed = DIRECTIONS.has(record.hints.structure) ? record.hints.structure : null;
    const balanced = !fixed && (isRoot || record.hints.structure === 'map' || record.hints.rightCount !== undefined);
    const gap = isRoot ? ROOT_GAP : DEPTH_GAP, siblingGap = isRoot ? BRANCH_GAP : SIBLING_GAP;
    const sides = children.map(child => child.hints.side || positionSide(child, record));
    let split = record.hints.rightCount;
    if (balanced && split === undefined) split = splitIndex(children, children.map((child, i) => plan(child, sides[i] || 'right')), sides);
    const groups = new Map([...DIRECTIONS].map(side => [side, []]));
    children.forEach((child, i) => {
      const side = sides[i] || fixed || (balanced ? i < split ? 'right' : 'left' : inherited);
      groups.get(side).push(plan(child, side));
    });
    if (balanced && isRoot) groups.get('left').reverse();
    // Children occupy disjoint complete subtree bands. Parent text is anchored at
    // the midpoint of the first/last direct child, not the full descendant extent.
    for (const side of ['left', 'right']) {
      const group = groups.get(side); if (!group.length) continue;
      const height = group.reduce((sum, child) => sum + child.bounds.height, 0) + (group.length - 1) * siblingGap;
      let cursor = -height / 2;
      const placements = group.map(child => {
        const y = cursor - child.bounds.top; cursor += child.bounds.height + siblingGap;
        return { child, y };
      });
      const anchor = (placements[0].y + placements.at(-1).y) / 2;
      for (const { child, y } of placements) {
        const x = side === 'right' ? record.node.width / 2 + gap - child.bounds.left : -record.node.width / 2 - gap - child.bounds.right;
        for (const item of child.items) items.push({ ...item, x: item.x + x, y: item.y + y - anchor, side: item.record === child.root ? side : item.side });
      }
    }
    for (const side of ['up', 'down']) {
      const group = groups.get(side); if (!group.length) continue;
      const width = group.reduce((sum, child) => sum + child.bounds.width, 0) + (group.length - 1) * siblingGap;
      const horizontal = bbox(items); let cursor = -width / 2;
      const placements = group.map(child => { const x = cursor - child.bounds.left; cursor += child.bounds.width + siblingGap; return { child, x }; });
      const anchor = (placements[0].x + placements.at(-1).x) / 2;
      for (const { child, x } of placements) {
        const y = side === 'down' ? horizontal.bottom + gap - child.bounds.top : horizontal.top - gap - child.bounds.bottom;
        for (const item of child.items) items.push({ ...item, x: item.x + x - anchor, y: item.y + y, side: item.record === child.root ? side : item.side });
      }
    }
    const result = { root: record, items, bounds: bbox(items) }; cache.set(key, result); return result;
  }
  return plan;
}
function overlaps(nodes) {
  // At most 2000 topics; sorting avoids quadratic checks for ordinary trees.
  const sorted = [...nodes].sort((a, b) => a.x - b.x);
  for (let i = 0; i < sorted.length; i++) for (let j = i + 1; j < sorted.length && sorted[j].x < sorted[i].x + sorted[i].width - .001; j++) {
    const a = sorted[i], b = sorted[j];
    if (a.y + a.height > b.y + .001 && b.y + b.height > a.y + .001) return true;
  }
  return false;
}
function shiftTree(record, x, y) {
  record.node.x += x; record.node.y += y;
  for (const child of record.children) shiftTree(child, x, y);
}
function sourcePositions(records, nodes, warn) {
  const positioned = records.filter(record => record.hints.position);
  if (!positioned.length) return;
  const original = nodes.map(node => [node.x, node.y]);
  // Source positions anchor topic centers. Missing descendant positions inherit
  // their ancestor's translation, while explicit descendants keep their anchors.
  for (const record of positioned) {
    const point = record.hints.position, node = record.node;
    shiftTree(record, point.x - node.x - node.width / 2, point.y - node.y - node.height / 2);
  }
  if (overlaps(nodes)) {
    nodes.forEach((node, i) => { [node.x, node.y] = original[i]; });
    warn('SOURCE_POSITIONS_ADJUSTED');
  }
}
function keepBounded(nodes, records, warn) {
  const current = bbox(records.map(record => ({ record, x: record.node.x + record.node.width / 2, y: record.node.y + record.node.height / 2 })));
  if (current.width > 198000 || current.height > 198000) {
    // A 45×45 maximum-size grid fits every allowed 2000-topic graph. This is only
    // for pathological extents: keep all text and edges, and disclose the reflow.
    const columns = Math.ceil(Math.sqrt(nodes.length)), rows = Math.ceil(nodes.length / columns);
    const width = Math.max(...nodes.map(node => node.width)) + 48, height = Math.max(...nodes.map(node => node.height)) + 48;
    nodes.forEach((node, i) => { node.x = (i % columns - (columns - 1) / 2) * width - node.width / 2; node.y = (Math.floor(i / columns) - (rows - 1) / 2) * height - node.height / 2; });
    warn('LAYOUT_BOUNDED'); return true;
  }
  if (current.left < -100000 || current.right > 100000 || current.top < -100000 || current.bottom > 100000) {
    const x = (current.left + current.right) / 2, y = (current.top + current.bottom) / 2;
    nodes.forEach(node => { node.x -= x; node.y -= y; });
    if (records.some(record => record.hints.position)) warn('SOURCE_POSITIONS_ADJUSTED');
  }
  return false;
}
function ports(side) {
  return { left: ['left', 'right'], right: ['right', 'left'], up: ['top', 'bottom'], down: ['bottom', 'top'] }[side];
}
function explicitBranchDirection(child, parent, byId, sides) {
  // A side belongs to its incoming branch; a structure controls its children.
  // Both continue down that branch until a local map starts a new split.
  let branch = child, ancestor = parent;
  while (ancestor) {
    if (branch.hints.side) return branch.hints.side;
    if (DIRECTIONS.has(ancestor.hints.structure)) return ancestor.hints.structure;
    if (ancestor.hints.rightCount !== undefined) return sides.get(branch.node.id);
    if (ancestor.hints.structure === 'map') return null;
    branch = ancestor; ancestor = byId.get(ancestor.parentId);
  }
  return null;
}
function placedDirection(child, parent, preferred) {
  const x = child.x + child.width / 2 - parent.x - parent.width / 2;
  const y = child.y + child.height / 2 - parent.y - parent.height / 2;
  // Keep the branch axis: tall horizontal fans still enter left/right faces.
  // Only an aligned pair needs the other axis to choose a useful connection.
  if (preferred === 'left' || preferred === 'right') {
    if (Math.abs(x) > .001) return x < 0 ? 'left' : 'right';
    if (Math.abs(y) > .001) return y < 0 ? 'up' : 'down';
  } else {
    if (Math.abs(y) > .001) return y < 0 ? 'up' : 'down';
    if (Math.abs(x) > .001) return x < 0 ? 'left' : 'right';
  }
  return preferred;
}

export function layoutXmind(graph, records, warn) {
  const byId = new Map(records.map(record => [record.node.id, record]));
  for (const record of records) { record.children = []; measure(record); }
  for (const record of records) if (record.parentId) byId.get(record.parentId).children.push(record);
  const plan = planner(), sides = new Map(); let bottom = null;
  for (const root of records.filter(record => !record.parentId)) {
    const tree = plan(root, 'right', true), offset = bottom === null ? 0 : bottom + FOREST_GAP - tree.bounds.top;
    for (const item of tree.items) {
      item.record.node.x = item.x - item.record.node.width / 2;
      item.record.node.y = item.y + offset - item.record.node.height / 2;
      sides.set(item.record.node.id, item.side);
    }
    bottom = tree.bounds.bottom + offset;
  }
  sourcePositions(records, graph.nodes, warn);
  keepBounded(graph.nodes, records, warn);
  for (const edge of graph.edges) {
    const child = byId.get(edge.target), parent = byId.get(edge.source);
    if (child?.parentId !== parent?.node.id || edge.style !== 'solid') continue;
    const side = explicitBranchDirection(child, parent, byId, sides)
      || placedDirection(child.node, parent.node, sides.get(child.node.id) || 'right');
    [edge.sourcePort, edge.targetPort] = ports(side);
    edge.direction = 'none'; edge.routing = child.depth === 1 ? 'mindmap-curve' : 'mindmap-branch';
    if (edge.routing === 'mindmap-curve') edge.sourcePort = 'auto';
    edge.stroke = child.hints.branchStroke || parent.hints.branchStroke || '#333333';
  }
  if (records.some(record => !record.hints.position)) warn('LAYOUT_REPLACED');
}
