export const SMART_MAX_CHILD_LEVELS = 5;

export function smartParentTitleField(table) {
  return table.fields.find(field => field.type !== 'parentRecord');
}

function childrenByParent(records) {
  const children = new Map();
  for (const record of records) {
    if (!record.parentId) continue;
    if (!children.has(record.parentId)) children.set(record.parentId, []);
    children.get(record.parentId).push(record.id);
  }
  return children;
}

export function assertSmartParentChange(records, recordId, parentId) {
  if (parentId == null) return;
  const byId = new Map(records.map(record => [record.id, record]));
  const existing = byId.get(recordId);
  if (existing?.parentId === parentId) return;

  function depthFrom(id) {
    let depth = 0;
    while (id) {
      if (id === recordId) throw new Error('父记录不能循环引用');
      const record = byId.get(id);
      if (!record) throw new Error('父记录不存在');
      depth++;
      id = record.parentId;
    }
    return depth;
  }
  const depth = depthFrom(parentId);
  if (existing && depth <= depthFrom(existing.parentId)) return;
  const children = existing ? childrenByParent(records) : new Map();
  const pending = [[recordId, depth]];
  while (pending.length) {
    const [id, level] = pending.pop();
    if (level > SMART_MAX_CHILD_LEVELS) throw new Error(`子记录最多允许 ${SMART_MAX_CHILD_LEVELS} 层`);
    for (const child of children.get(id) ?? []) pending.push([child, level + 1]);
  }
}

export function includeSmartChildRecords(records, removed) {
  const children = childrenByParent(records);
  for (const id of removed) for (const child of children.get(id) ?? []) removed.add(child);
}

export function survivingSmartParentId(parentId, parents, removed) {
  while (parentId && removed.has(parentId)) parentId = parents.get(parentId);
  return parentId;
}
