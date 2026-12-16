import { layerRanks, makeId } from './graph.js';
import { recordLinkTableId } from './smart-document.js';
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
  const rows = new Map(), positions = new Map();
  let maxRows = 0, columns = 0, isolated = 0;
  for (const { id } of records) {
    if (!connected.has(id)) continue;
    const column = ranks.get(id), row = rows.get(column) ?? 0;
    positions.set(id, { column, row });
    rows.set(column, row + 1);
    maxRows = Math.max(maxRows, row + 1);
    columns = Math.max(columns, column + 1);
  }
  const cycle = new Set();
  for (const { source, target } of edges) if (ranks.get(source) === ranks.get(target)) {
    cycle.add(source);
    cycle.add(target);
  }
  const count = records.length - connected.size;
  const across = Math.min(4, Math.ceil(Math.sqrt(count * 1.6)));
  for (const { id } of records) {
    const position = positions.get(id);
    if (position) position.row += (maxRows - rows.get(position.column)) / 2;
    else {
      positions.set(id, { column: isolated % across, row: maxRows + Math.floor(isolated / across) });
      isolated++;
    }
  }
  return { ...binding, edges, positions, cycle, columns: Math.max(columns, Math.min(across, count)),
    rows: maxRows + (count ? Math.ceil(count / across) : 0) };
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
