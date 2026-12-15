export function validateReciprocalLink(table, field, target, targetRecords, path) {
  const { reciprocalFieldId, multiple } = field.recordLinkSettings;
  const opposite = target.fields.find(item => item.id === reciprocalFieldId);
  const settings = opposite?.recordLinkSettings;
  if (table === target || opposite?.type !== 'recordLink' || settings?.mode === 'automatic'
    || settings?.tableId !== table.id || settings.reciprocalFieldId !== field.id || settings.multiple !== multiple) {
    throw new Error(`${path}: 双向关联必须指向其他数据表中的对应字段，两侧的关联数量设置须一致`);
  }
  for (const record of table.records) {
    for (const id of record.values[field.id] ?? []) {
      if (!targetRecords.get(id)?.values[opposite.id]?.includes(record.id)) {
        throw new Error(`${path}: 双向关联记录在对应字段中缺少匹配`);
      }
    }
  }
}

export function planReciprocalLinkChanges(target, opposite, fieldId, changes, maxLinks) {
  const recordsById = new Map(target.records.map(record => [record.id, record]));
  const updates = new Map();
  for (const { record, previous } of changes) {
    const before = new Set(previous ?? []), after = new Set(record.values[fieldId] ?? []);
    for (const id of before) if (!after.has(id)) edit(id, record.id, false);
    for (const id of after) if (!before.has(id)) edit(id, record.id, true);
  }
  return updates;

  function edit(id, sourceId, add) {
    const record = recordsById.get(id);
    if (!record) throw new Error('双向关联记录不存在');
    const old = (updates.has(record) ? updates.get(record) : record.values[opposite.id]) ?? [];
    const next = add ? [...old, sourceId] : old.filter(id => id !== sourceId);
    if (!opposite.recordLinkSettings.multiple && next.length > 1) throw new Error('对应的双向关联字段只能关联一条记录，请先解除已有的关联');
    if (next.length > maxLinks) throw new Error(`对应的双向关联字段最多可关联 ${maxLinks} 条记录`);
    updates.set(record, next.length ? next : null);
  }
}
