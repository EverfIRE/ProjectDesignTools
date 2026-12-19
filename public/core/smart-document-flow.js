import { layerRanks, makeId } from './graph.js';
import { FLOW_POSITION_LIMIT, recordLinkTableId } from './smart-document.js';
import { projectSmartRecordLinkFilter, projectSmartTable } from './smart-document-query.js';

export function flowDirection(field) {
  const name = field?.title.replace(/\s/g, '').toLowerCase();
  if (/^(后置|后续|后继|下游|紧后)(任务|事项|依赖|工序)?$|^successors?$/.test(name)) return 'successors';
  if (/^(前置|前序|前驱|依赖|上游|紧前|先决)(任务|事项|依赖|工序|关系)?$|^(predecessors?|dependencies|dependency|dependson)$/.test(name)) return 'predecessors';
}

export function flowBinding(table, options = {}) {
  const fields = table.fields.filter(field => {
    const s = field.recordLinkSettings;
    return field.type === 'recordLink' && recordLinkTableId(field, table.id) === table.id &&
      !s?.sourceResourceId && !s?.wpsSource && !s?.sourceDeleted && s?.mode !== 'automatic';
  });
  const field = options.flowFieldId === undefined
    ? fields.find(f => flowDirection(f) === 'predecessors') ?? fields.find(flowDirection)
    : fields.find(f => f.id === options.flowFieldId);
  return { fields, field, direction: options.flowDirection ?? flowDirection(field) ?? 'predecessors' };
}

export function initialFlowOptions(table) {
  const { field, direction } = flowBinding(table);
  return field ? { flowFieldId: field.id, flowDirection: direction } : {};
}

function edgesFor(records, field, direction) {
  const edges = [];
  if (field) for (const record of records) for (const id of record.values[field.id] ?? []) {
    const [source, target] = direction === 'successors' ? [record.id, id] : [id, record.id];
    edges.push({ source, target, direction: 'forward' });
  }
  return edges;
}

export function flowLayout({ table, view, records }) {
  const binding = flowBinding(table, view.options);
  const ids = new Set(records.map(record => record.id));
  const edges = edgesFor(records, binding.field, binding.direction).filter(e => ids.has(e.source) && ids.has(e.target));
  const connected = new Set(edges.flatMap(e => [e.source, e.target]));
  const ranks = layerRanks({ nodes: records, edges });
  const layers = [], positions = new Map(), parents = new Map(), cycle = new Set();
  for (const { id } of records) if (connected.has(id)) (layers[ranks.get(id)] ??= []).push(id);
  for (const { source, target } of edges) {
    if (ranks.get(source) === ranks.get(target)) {
      cycle.add(source);
      cycle.add(target);
    } else {
      if (!parents.has(target)) parents.set(target, []);
      parents.get(target).push(source);
    }
  }
  const maxRows = Math.max(0, ...layers.map(ids => ids.length));
  // Order each layer by its predecessors, preserving document order for ties.
  // Unrelated chains then run parallel even if their rows were entered out of order.
  layers.forEach((ids, column) => {
    const targetRows = new Map();
    for (const id of ids) {
      const previous = parents.get(id);
      if (previous) targetRows.set(id, previous.reduce((sum, key) => sum + positions.get(key).row, 0) / previous.length);
    }
    ids.sort((a, b) => (targetRows.get(a) ?? Infinity) - (targetRows.get(b) ?? Infinity));
    ids.forEach((id, i) => positions.set(id, { column, row: i + (maxRows - ids.length) / 2 }));
  });
  let isolated = 0;
  const count = records.length - connected.size;
  const across = Math.min(4, Math.ceil(Math.sqrt(count * 1.6)));
  for (const { id } of records) {
    if (!positions.has(id)) {
      positions.set(id, { column: isolated % across, row: maxRows + Math.floor(isolated / across) });
      isolated++;
    }
  }
  return { ...binding, edges, positions, cycle, columns: Math.max(layers.length, Math.min(across, count)),
    rows: maxRows + (count ? Math.ceil(count / across) : 0) };
}

export const FLOW_CARD = Object.freeze({ width:216, height:114, stepX:312, stepY:158, margin:40 });
const { width, height, stepX, stepY, margin } = FLOW_CARD;
const gapX = width + 32, gapY = height + 20;

// Index neighbouring boxes so rendering the largest supported table remains
// linear in the common case. If a new row, filter or link puts an automatic
// card on top of a manually placed one, use the closest clear row.
function slots() {
  const columns = new Map();
  return ({ x, y }) => {
    const index = Math.floor(x / gapX);
    const nearby = [];
    for (let i = index - 1; i <= index + 1; i++) {
      const column = columns.get(i);
      if (!column) continue;
      const row = Math.floor(y / gapY);
      for (let j = row - 1; j <= row + 1; j++) {
        const other = column.get(j);
        if (other && Math.abs(other.x - x) < gapX && Math.abs(other.y - y) < gapY) nearby.push(other);
      }
    }
    if (nearby.length) {
      let above = y, below = y;
      const occupied = [];
      for (let i = index - 1; i <= index + 1; i++)
        for (const other of columns.get(i)?.values() ?? []) if (Math.abs(other.x - x) < gapX) occupied.push(other.y);
      occupied.sort((a, b) => a - b);
      for (const row of occupied) if (Math.abs(row - below) < gapY) below = row + gapY;
      for (const row of occupied.reverse()) if (Math.abs(row - above) < gapY) above = row - gapY;
      y = below > FLOW_POSITION_LIMIT || (above >= -FLOW_POSITION_LIMIT && y - above < below - y) ? above : below;
    }
    if (!columns.has(index)) columns.set(index, new Map());
    const point = { x, y };
    columns.get(index).set(Math.floor(y / gapY), point);
    return point;
  };
}

export function flowCanvas(layout, options) {
  const put = slots(), points = new Map();
  const { positions } = layout;
  for (const saved of options.flowPositions ?? []) {
    if (positions.has(saved.recordId)) points.set(saved.recordId, put(saved));
  }
  for (const [id, position] of positions) if (!points.has(id))
    points.set(id, put({ x:position.column * stepX, y:position.row * stepY }));
  const xs = Array.from(points.values(), point => point.x), ys = Array.from(points.values(), point => point.y);
  if (!points.size) { xs.push(0); ys.push(0); }
  const left = Math.min(...xs) - margin, top = Math.min(...ys) - margin;
  return { left, top, points, width:Math.max(...xs) + width + margin - left,
    height:Math.max(...ys) + height + margin - top };
}

// Only manual overrides are stored. Resetting linked tasks does not rewrite
// records, hidden positions, or an unrelated task's manually arranged position.
export function arrangeFlow(projection) {
  const { edges, positions } = flowLayout(projection);
  const linked = edges.length ? new Set(edges.flatMap(e => [e.source, e.target])) : positions;
  return { flowPositions:(projection.view.options.flowPositions ?? []).filter(p => !linked.has(p.recordId)) };
}

export function moveFlowTask(options, points, recordId, dx, dy) {
  const before = points.get(recordId);
  if (!before) throw Error('任务已移除');
  const put = slots();
  for (const [id, other] of points) if (id !== recordId) put(other);
  const { x, y } = put({ x:Math.round(before.x + dx), y:Math.round(before.y + dy) });
  if (before.x === x && before.y === y) return;
  const rest = (options.flowPositions ?? []).filter(p => p.recordId !== recordId);
  return { flowPositions:[...rest, { recordId, x, y }] };
}

// A new dependency column and its first link share one undo step.
export function newFlowField(table, view) {
  const base = '前置任务';
  let title = base, suffix = 2;
  while (table.fields.some(f => f.title === title)) title = base + ' ' + suffix++;
  const field = { id: makeId('dep'), title, type: 'recordLink', recordLinkSettings: { tableId: table.id, multiple: true } };
  return [
    { type: 'field:add', tableId: table.id, field },
    { type: 'view:update', tableId: table.id, viewId: view.id, patch: { options: {
      ...view.options, flowFieldId: field.id, flowDirection: 'predecessors',
    } } },
  ];
}

export function flowLinkOperations({ document, table, view, viewerContactId }, source, target, remove = false) {
  const binding = flowBinding(table, view.options);
  const operations = binding.field ? [] : newFlowField(table, view);
  const field = binding.field ?? operations[0].field;
  const direction = binding.field ? binding.direction : 'predecessors';
  const [recordId, linkedId] = direction === 'successors' ? [source, target] : [target, source];
  const record = table.records.find(r => r.id === recordId);
  if (!record || !table.records.some(r => r.id === linkedId)) throw Error('任务已移除');
  const ids = record.values[field.id] ?? [];
  if (remove) {
    if (!ids.includes(linkedId)) throw Error('依赖关系已改变');
  } else {
    if (source === target) throw Error('任务不能依赖自身');
    if (ids.includes(linkedId)) throw Error('已存在这条依赖');
    const settings = field.recordLinkSettings;
    if (settings?.multiple === false && ids.length) throw Error('该字段只允许关联一个任务，请先解除已有依赖');
    if (settings?.filter && !projectSmartRecordLinkFilter(document, table.id, field, { recordId }).matchingIds.has(linkedId))
      throw Error('该任务不符合关联字段的筛选条件');
    if (settings?.viewId && !projectSmartTable(document, { tableId: table.id, viewId: settings.viewId, viewerContactId }).records.some(r => r.id === linkedId))
      throw Error('该任务不在关联字段指定的视图内');
    // Use all rows here, including those hidden by search and filters.
    const next = new Map(table.records.map(r => [r.id, []]));
    for (const e of edgesFor(table.records, field, direction)) next.get(e.source)?.push(e.target);
    const queue = new Set([target]);
    for (const id of queue) {
      if (id === source) throw Error('无法连线，这会形成循环依赖');
      for (const child of next.get(id) ?? []) queue.add(child);
    }
  }
  operations.push({ type: 'record:update', tableId: table.id, recordId,
    values: { [field.id]: remove ? ids.filter(id => id !== linkedId) : [...ids, linkedId] } });
  return operations;
}
