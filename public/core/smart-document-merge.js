import { normalizeSmartDocument } from './smart-document.js';

const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
const byId = items => new Map(items.map(item => [item.id, item]));
function conflict(location) {
  throw Object.assign(Error(`${location}已被其他操作修改。你的草稿已保留，可导出后采用最新版本。`), {code: 'SMART_CONFLICT'});
}

// Treat a cell value (including rich text, attachments and links) as an atomic
// typed value. Combining the internals would bypass field-specific invariants.
function choose(base, remote, local, where, combine) {
  if (same(base, local) || same(remote, local)) return remote;
  if (same(base, remote)) return local;
  if (combine && base && remote && local) return combine(base, remote, local);
  conflict(where);
}

function entries(base, remote, local, where, combine) {
  const prior = byId(base), theirs = byId(remote), mine = byId(local);
  const kept = items => items.map(item => item.id).filter(id => prior.has(id) && theirs.has(id) && mine.has(id));
  const order = choose(kept(base), kept(remote), kept(local), where);
  const merged = new Map();
  for (const id of new Set([...prior.keys(), ...theirs.keys(), ...mine.keys()])) {
    const value = choose(prior.get(id), theirs.get(id), mine.get(id), where, combine);
    if (value) merged.set(id, value);
  }
  // Preserve each insertion's right-hand neighbour. Independent appends follow
  // server commit order. A concurrent reorder must not move an inserted row.
  const insertions = new Map(), seen = new Set();
  for (const items of [remote, local]) {
    let pending = [];
    for (const {id} of items) {
      if (!merged.has(id)) continue;
      if (prior.has(id)) {
        if (pending.length) insertions.set(id, [...(insertions.get(id) || []), ...pending]);
        pending = [];
      } else if (!seen.has(id)) { pending.push(id); seen.add(id); }
    }
    order.push(...pending);
  }
  return order.flatMap(id => [...(insertions.get(id) || []), id]).map(id => merged.get(id));
}

function mergeRecord(base, remote, local, table) {
  const rest = ({ values, cellStyles, fieldUpdates, updatedBy, updatedAt, ...other }) => other;
  const result = {...choose(rest(base), rest(remote), rest(local), '记录'), values:{}};
  const changed = new Set();
  for (const field of table.fields) {
    const id = field.id, where = `「${table.title}」中的「${field.title}」单元格`;
    result.values[id] = choose(base.values[id], remote.values[id], local.values[id], where);
    const style = choose(base.cellStyles?.[id], remote.cellStyles?.[id], local.cellStyles?.[id], where);
    if (style) (result.cellStyles ??= {})[id] = style;
    if (!same(result.values[id], remote.values[id])) changed.add(id);
  }
  const author = changed.size || result.parentId !== remote.parentId ? local : remote;
  if (author.updatedAt !== undefined) result.updatedAt = author.updatedAt;
  if (author.updatedBy !== undefined) result.updatedBy = author.updatedBy;
  const history = (row, own) => (row.fieldUpdates ?? []).flatMap(entry => {
    const fieldIds = entry.fieldIds.filter(id => changed.has(id) === own);
    return fieldIds.length ? [{...entry, fieldIds}] : [];
  });
  const updates = [...history(remote, false), ...history(local, true)];
  if (updates.length) result.fieldUpdates = updates;
  return result;
}

function mergeTable(base, remote, local) {
  // Type conversions, derived fields and reciprocal links may rewrite an entire
  // column. Never apply an older cell edit under a different schema.
  if (!same(base.fields, remote.fields) || !same(base.fields, local.fields)) conflict(`「${base.title}」的字段设置`);
  const rest = ({records, views, ...other}) => other;
  return {
    ...choose(rest(base), rest(remote), rest(local), '数据表设置'),
    views: entries(base.views, remote.views, local.views, '视图'),
    records: entries(base.records, remote.records, local.records, '记录或顺序',
      (before, next, input) => mergeRecord(before, next, input, base)),
  };
}

export function mergeSmartDocument(base, remote, local) {
  return choose(base, remote, local, '智能表格', () => {
    const rest = ({tables, ...other}) => other;
    const next = {
      ...choose(rest(base), rest(remote), rest(local), '智能表格设置'),
      tables: entries(base.tables, remote.tables, local.tables, '数据表或顺序', mergeTable),
    };
    // Recheck uniqueness, cross-record references, hierarchy and size limits
    // after combining two independently valid snapshots.
    return normalizeSmartDocument(next);
  });
}

export function checkSmartInputs(base, remote, inputs) {
  for (const {tableId, recordId, fieldId} of inputs) {
    const table = base.tables.find(item => item.id === tableId);
    const other = remote.tables.find(item => item.id === tableId);
    const field = table?.fields.find(item => item.id === fieldId);
    const before = table?.records.find(item => item.id === recordId);
    const after = other?.records.find(item => item.id === recordId);
    if (!field || !same(field, other?.fields.find(item => item.id === fieldId)) ||
        !before || !after || !same(before.values[fieldId], after.values[fieldId])) {
      conflict(field ? `「${table.title}」中的「${field.title}」单元格` : '正在编辑的单元格');
    }
  }
}
