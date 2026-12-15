const scalarTypes = new Set(['text', 'longText', 'number', 'currency', 'percent', 'progress', 'rating', 'email', 'select', 'checkbox', 'date', 'time']);
const present = value => value !== null && value !== undefined && value !== '';

export function supportsChoiceReference(type) {
  return type === 'select' || type === 'multiSelect';
}

const selectedLabels = value => Array.isArray(value) ? value : present(value) ? [value] : [];

export function canMatchChoiceReference(source, current) {
  return Boolean(source && current && source.type === current.type && scalarTypes.has(source.type));
}

export function validateChoiceReferenceTargets(tables) {
  const tablesById = new Map(tables.map(table => [table.id, table]));
  const key = (tableId, fieldId) => `${tableId}/${fieldId}`;
  const links = new Map();
  for (const table of tables) for (const field of table.fields) {
    if (!field.choiceReference) continue;
    const { tableId, fieldId, rules } = field.choiceReference;
    const source = tablesById.get(tableId);
    const findSource = id => source?.fields.find(item => item.id === id);
    if (!supportsChoiceReference(findSource(fieldId)?.type)) throw Error(`字段「${field.title}」的引用选项来源须为单选项或多选项字段`);
    const dependencies = [key(tableId, fieldId)];
    for (const rule of rules) {
      const from = findSource(rule.sourceFieldId), current = table.fields.find(item => item.id === rule.currentFieldId);
      if (!canMatchChoiceReference(from, current)) throw Error(`字段「${field.title}」的引用条件须使用类型相同的可填写字段`);
      dependencies.push(key(tableId, from.id), key(table.id, current.id));
    }
    links.set(key(table.id, field.id), dependencies);
  }
  const visiting = new Set(), visited = new Set();
  function visit(id) {
    if (visited.has(id) || !links.has(id)) return;
    if (visiting.has(id)) throw Error('引用选项不能循环引用');
    visiting.add(id);
    for (const dependency of links.get(id)) visit(dependency);
    visiting.delete(id);
    visited.add(id);
  }
  for (const id of links.keys()) visit(id);
}

/** Index source records once per field. Cache choices across rows with the same condition values. */
export function createChoiceReferenceResolver(tables) {
  const tablesById = new Map(tables.map(table => [table.id, table])), fields = new WeakMap();
  return (field, values = {}) => {
    const reference = field.choiceReference;
    if (!reference) return field;
    if (!fields.has(field)) {
      const source = tablesById.get(reference.tableId), records = source?.records ?? [];
      const sourceField = source?.fields.find(item => item.id === reference.fieldId);
      const indexes = reference.rules.map(rule => {
        const index = new Map();
        records.forEach((record, position) => {
          const value = record.values[rule.sourceFieldId];
          if (!present(value)) return;
          if (!index.has(value)) index.set(value, []);
          index.get(value).push(position);
        });
        return index;
      });
      fields.set(field, { records, indexes, sourceField, choices: new Map() });
    }
    const { records, indexes, sourceField, choices } = fields.get(field);
    const keys = reference.rules.map(rule => values[rule.currentFieldId] ?? null);
    const signature = JSON.stringify(keys);
    if (choices.has(signature)) return choices.get(signature);
    const matches = indexes.map((index, position) => index.get(keys[position]) ?? []);
    let rows = records;
    if (matches.length && reference.mode === 'any') {
      rows = [...new Set(matches.flat())].sort((a, b) => a - b).map(position => records[position]);
    } else if (matches.length) {
      const shortest = matches.reduce((first, group) => group.length < first.length ? group : first);
      rows = shortest.map(position => records[position]).filter(record => reference.rules.every((rule, index) =>
        present(keys[index]) && record.values[rule.sourceFieldId] === keys[index]));
    }
    const labels = new Set();
    for (const record of rows) {
      for (const label of selectedLabels(record.values[reference.fieldId])) labels.add(label);
    }
    const resolved = { ...field, options: [...labels], optionColors: sourceField?.optionColors, allowAddOptions: false };
    choices.set(signature, resolved);
    return resolved;
  };
}

export function assertChoiceReferenceWrite(resolve, field, values, previous) {
  const value = values[field.id];
  if (!field.choiceReference || value === previous || !present(value)) return;
  const retained = new Set(selectedLabels(previous));
  const added = selectedLabels(value).filter(label => !retained.has(label));
  if (!added.length) return;
  const available = new Set(resolve(field, values).options);
  if (added.some(label => !available.has(label))) {
    throw Error(`字段「${field.title}」的值不在引用来源当前可选范围内`);
  }
}

/** Whole-document saves preserve historical values and validate every changed linked selection. */
export function validateChoiceReferenceWrites(before, after) {
  if (!after?.tables.some(table => table.fields.some(field => field.choiceReference))) return;
  const resolve = createChoiceReferenceResolver(after.tables);
  for (const table of after.tables) {
    const linked = table.fields.filter(field => field.choiceReference);
    if (!linked.length) continue;
    const previous = before?.tables.find(item => item.id === table.id);
    const priorRows = new Map((previous?.records ?? []).map(record => [record.id, record]));
    for (const record of table.records) for (const field of linked) {
      assertChoiceReferenceWrite(resolve, field, record.values, priorRows.get(record.id)?.values[field.id]);
    }
  }
}
