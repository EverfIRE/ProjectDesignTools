export function orderedSmartFields(table, options) {
  const byId = new Map(table.fields.map(field => [field.id, field]));
  const order = options.fieldOrder ?? [];
  const seen = new Set(order);
  return [...order.map(id => byId.get(id)).filter(Boolean), ...table.fields.filter(field => !seen.has(field.id))];
}

export function gridFieldGroupLayout(table, options) {
  const fields = orderedSmartFields(table, options);
  const groupByField = new Map((options.fieldGroups ?? []).flatMap(group => group.fieldIds.map(id => [id, group])));
  const groups = new Map(), layout = [];
  for (const field of fields) {
    const group = groupByField.get(field.id);
    if (!group) { layout.push({ fieldIds: [field.id] }); continue; }
    if (!groups.has(group.id)) {
      const unit = { ...group, fieldIds: [] };
      groups.set(group.id, unit);
      layout.push(unit);
    }
    groups.get(group.id).fieldIds.push(field.id);
  }
  return layout;
}

function layoutPatch(layout) {
  return {
    fieldGroups: layout.filter(unit => unit.id && unit.fieldIds.length),
    fieldOrder: layout.flatMap(unit => unit.fieldIds),
  };
}

function locate(layout, item) {
  return item.groupId ? layout.find(unit => unit.id === item.groupId) : layout.find(unit => unit.fieldIds.includes(item.fieldId));
}

function takeFields(layout, ids) {
  const selected = new Set(ids);
  const fields = layout.flatMap(unit => unit.fieldIds.filter(id => selected.has(id)));
  for (const unit of layout) unit.fieldIds = unit.fieldIds.filter(id => !selected.has(id));
  return fields;
}

export function changeGridFieldMembership(table, options, ids, target, create) {
  const layout = gridFieldGroupLayout(table, options);
  const primary = table.fields[0]?.id;
  const index = layout.findIndex(unit => unit.fieldIds.some(id => ids.includes(id) && id !== primary));
  if (index < 0) return null;
  const group = create ? { ...target, fieldIds: [] } : layout.find(unit => unit.id === target.id);
  if (!group) return null;
  const moved = takeFields(layout, ids.filter(id => id !== primary));
  group.fieldIds.push(...moved);
  if (create) layout.splice(index, 0, group);
  return layoutPatch(layout);
}

export function dragGridFieldLayout(table, options, source, target, position) {
  const layout = gridFieldGroupLayout(table, options);
  const from = locate(layout, source), to = locate(layout, target);
  if (!from || !to) return null;
  // The primary column can change its display position, never its membership.
  if (source.fieldId === table.fields[0]?.id && to.id && (target.fieldId || position === 'into')) return null;
  if (source.groupId) {
    if (from === to) return null;
    layout.splice(layout.indexOf(from), 1);
    layout.splice(layout.indexOf(to) + Number(position === 'after'), 0, from);
  } else {
    if (source.fieldId === target.fieldId) return null;
    const [field] = takeFields(layout, [source.fieldId]);
    if (to.id && (target.fieldId || position === 'into')) {
      const index = target.fieldId ? to.fieldIds.indexOf(target.fieldId) + Number(position === 'after') : to.fieldIds.length;
      to.fieldIds.splice(index, 0, field);
    } else {
      layout.splice(layout.indexOf(to) + Number(position === 'after'), 0, { fieldIds: [field] });
    }
  }
  const patch = layoutPatch(layout);
  const previous = layoutPatch(gridFieldGroupLayout(table, options));
  return JSON.stringify(patch) === JSON.stringify(previous) ? null : patch;
}

export function fieldGroupingChoices(options, ids) {
  if (!ids.length) return [];
  return [
    { value: 'field-group-create', label: '创建编组' },
    ...((options.fieldGroups ?? []).some(group => ids.some(id => !group.fieldIds.includes(id)))
      ? [{ value: 'field-group-join', label: '移入编组' }] : []),
  ];
}

export function gridFieldGroupChoices(group, options) {
  return [
    { value: 'field-group-rename', label: '修改编组' },
    { value: 'field-group-visible', label: group.fieldIds.every(id => (options.hiddenFieldIds ?? []).includes(id)) ? '显示编组' : '隐藏编组' },
    { value: 'field-group-dissolve', label: '解散编组' },
  ];
}
