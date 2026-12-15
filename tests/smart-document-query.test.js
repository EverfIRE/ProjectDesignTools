import test from 'node:test';
import assert from 'node:assert/strict';
const api = await import('../public/core/smart-document-query.js');
const { projectSmartTable: project, formatSmartValue } = api;
const model = await import('../public/core/smart-document.js');
const fixture = () => ({ version: 1, activeTableId: 't', tables: [{ id: 't', title: '任务', fields: [
  { id: 'name', title: '名称', type: 'text' }, { id: 'amount', title: '数量', type: 'number' },
  { id: 'team', title: '小组', type: 'select', options: ['甲', '乙'] }, { id: 'done', title: '完成', type: 'checkbox' },
  { id: 'double', title: '两倍', type: 'formula', formula: '{amount} * 2 + IF({done}, 1, 0)' },
  { id: 'author', title: '创建人', type: 'createdBy' },
], records: [
  { id: 'r1', values: { name: '记录一', amount: 5, team: '甲', done: true }, createdBy: '张三' },
  { id: 'r2', values: { name: '记录二', amount: 2, team: '乙', done: false }, parentId: 'r1' },
  { id: 'r3', values: { name: '记录三', amount: 8, team: '甲', done: false } },
], views: [{ id: 'v', title: '表格', type: 'grid', options: {} }] }] });

test('filters with multiple conditions and sorts stable record ids without mutating data', () => {
  assert.equal(typeof project, 'function');
  const doc = fixture(), before = structuredClone(doc);
  const result = project(doc, { options: { filters: [{ fieldId: 'amount', operator: 'gte', value: 5 }, { fieldId: 'done', operator: 'eq', value: false }], sorts: [{ fieldId: 'amount', direction: 'desc' }], hiddenFieldIds: ['author'], fieldOrder: ['amount', 'name'] } });
  assert.deepEqual(result.records.map(r => r.id), ['r3']);
  assert.equal(result.totalCount, 3); assert.equal(result.filteredCount, 1);
  assert.deepEqual(result.fields.map(f => f.id), ['amount', 'name', 'team', 'done', 'double']);
  assert.equal(result.records[0].values.double, 16);
  assert.equal(result.summary.amount.sum, 8);
  assert.deepEqual(doc, before);
  assert.deepEqual(project(doc, { options: { filterMode: 'or', filters: [{ fieldId: 'amount', operator: 'lt', value: 3 }, { fieldId: 'done', operator: 'eq', value: true }] } }).records.map(r => r.id), ['r1', 'r2']);
});

test('produces recursive multilevel groups and numeric summaries on displayed records', () => {
  const result = project(fixture(), { options: { groups: [{ fieldId: 'team', direction: 'asc' }, { fieldId: 'done', direction: 'asc' }], sorts: [{ fieldId: 'amount', direction: 'desc' }] } });
  assert.deepEqual(result.records.map(r => r.id), ['r3', 'r1', 'r2']);
  assert.equal(result.groups[0].label, '甲'); assert.equal(result.groups[0].count, 2);
  assert.equal(result.groups[0].children[0].label, '未勾选');
  assert.deepEqual(result.groups[0].children[0].records.map(r => r.id), ['r3']);
  assert.deepEqual(result.summary.amount, { count: 3, filled: 3, sum: 15, average: 5, min: 2, max: 8 });
  assert.equal(result.records.find(r => r.id === 'r2').parentId, 'r1');
  assert.equal(result.records[1].values.author, '张三');
  assert.equal(result.records[0].values.author, null);
});

test('formula parser rejects scripts, missing references, cycles and exposes calculation errors', () => {
  for (const formula of ['globalThis.alert(1)', 'constructor.constructor("return process")()', '{missing} + 1', '{double}+1']) {
    const doc = fixture(); doc.tables[0].fields[4].formula = formula; assert.throws(() => model.normalizeSmartDocument(doc));
  }
  const doc = fixture(); doc.tables[0].fields[4].formula = '1 / ({amount} - 5)';
  const projected = project(doc);
  assert.equal(projected.records[0].values.double, null);
  assert.equal(projected.records[0].issues[0].code, 'formula');
  assert.match(projected.records[0].issues[0].message, /零/);
  assert.equal(formatSmartValue({ type: 'multiSelect' }, ['甲', '乙']), '甲、乙');
  assert.equal(formatSmartValue({ type: 'checkbox' }, false), '未勾选');
});

test('saved view configuration and transient overrides preserve source data and formula dependencies', () => {
  const doc = fixture(); doc.tables[0].fields.push({ id: 'label', title: '计算名称', type: 'formula', formula: 'CONCAT(UPPER("a"), [double])' });
  doc.tables[0].views[0].options = { filters: [{ fieldId: 'team', operator: 'eq', value: '甲' }], sorts: [{ fieldId: 'done', direction: 'desc' }, { fieldId: 'amount', direction: 'asc' }] };
  assert.deepEqual(project(doc).records.map(record => record.id), ['r1', 'r3']);
  assert.equal(project(doc).records[0].values.label, 'A11');
  const overridden = project(doc, { search: '记录二', options: { filters: [] } });
  assert.deepEqual(overridden.records.map(record => record.id), ['r2']);
  assert.equal(overridden.records[0].values.label, 'A4');
  assert.equal(doc.tables[0].views[0].options.filters.length, 1);
  const blankDoc = model.createSmartDocument(); const result = project(blankDoc);
  assert.equal(result.filteredCount, 0); assert.deepEqual(result.groups, []); assert.equal(result.summary.field_1.average, null);
});

test('ordinary numeric view range keeps optional bounds and matches a two-empty rule in AND and OR', () => {
  const document = fixture();
  const [table] = document.tables;
  table.records.push({ id: 'blank', values: { name: '空白' } }, { id: 'zero', values: { name: '零', amount: 0 } });
  const original = structuredClone(document);
  const save = options => model.applySmartDocumentOperations(document, [{ type: 'view:update', tableId: 't', viewId: 'v', patch: { options } }]);
  const range = value => ({ fieldId: 'amount', operator: 'between', value });
  const cases = [
    [{ min: 2, max: 5 }, ['r1', 'r2']], [{ min: 5, max: 5 }, ['r1']],
    [{ min: 5, max: null }, ['r1', 'r3']], [{ min: null, max: 2 }, ['r2', 'zero']],
    [{ min: 8, max: 2 }, []], [{ min: null, max: null }, ['r1', 'r2', 'r3', 'blank', 'zero']],
  ];
  for (const [value, ids] of cases) {
    const options = { filters: [range(value)] };
    const reopened = model.normalizeSmartDocument(JSON.parse(JSON.stringify(save(options))));
    assert.deepEqual(reopened.tables[0].views[0].options.filters, options.filters);
    assert.deepEqual(project(reopened).records.map(record => record.id), ids);
    const transient = project(document, { options });
    assert.deepEqual(transient.records.map(record => record.id), ids);
    assert.equal(transient.summary.amount.count, ids.length);
  }
  const filters = [range({ min: null, max: null }), { fieldId: 'name', operator: 'eq', value: '记录二' }];
  assert.deepEqual(project(save({ filters, filterMode: 'and' })).records.map(record => record.id), ['r2']);
  assert.deepEqual(project(save({ filters, filterMode: 'or' })).records.map(record => record.id), cases.at(-1)[1]);
  assert.deepEqual(document, original);
  for (const value of [{ min: 0 }, { min: '0', max: null }, { min: false, max: null }, { min: 0, max: null, extra: true }]) {
    assert.throws(() => save({ filters: [range(value)] }), /filters.*value/);
  }
});

test('ordinary numeric view range drops only incompatible intervals when converted to currency', () => {
  const document = fixture();
  const range = (min, max) => ({ fieldId: 'amount', operator: 'between', value: { min, max } });
  const compatible = [range(2, 5), range(5, 5), { fieldId: 'amount', operator: 'notEmpty' }];
  const filters = [...compatible, range(null, 5), range(5, null), range(null, null), range(5, 2)];
  document.tables[0].views[0].options.filters = filters;
  const converted = model.applySmartDocumentOperations(document, [{ type: 'field:update', tableId: 't', fieldId: 'amount', patch: { type: 'currency' } }]);
  assert.equal(converted.tables[0].fields[1].type, 'currency');
  assert.deepEqual(converted.tables[0].views[0].options.filters, compatible);
  assert.deepEqual(document.tables[0].views[0].options.filters, filters);
  for (const value of [{ min: null, max: 5 }, { min: 5, max: 2 }]) {
    assert.throws(() => project(converted, { options: { filters: [{ fieldId: 'amount', operator: 'between', value }] } }), /有效数字|下限不能大于上限/);
  }
});

test('ordinary numeric view range contract requires both nullable numeric endpoint keys', () => {
  const options = model.SMART_DOCUMENT_SCHEMA.properties.tables.items.properties.views.items.properties.options.properties;
  const ranges = options.filters.items.anyOf.filter(item => item.properties.operator.const === 'between');
  const nullableNumber = ranges.find(item => item.properties.value.properties.min.type?.includes('null'));
  assert.ok(nullableNumber?.required.includes('value'));
  assert.deepEqual(nullableNumber.properties.value.required, ['min', 'max']);
  assert.equal(nullableNumber.properties.value.additionalProperties, false);
  assert.deepEqual(nullableNumber.properties.value.properties, { min: { type: ['number', 'null'] }, max: { type: ['number', 'null'] } });
});

test('a saved current viewer contact filter resolves by contact ID for each viewer and preserves fixed filters', () => {
  const document = fixture(), table = document.tables[0];
  const owner = 'wps:' + 'a'.repeat(64), member = 'wps:' + 'b'.repeat(64);
  table.fields.push({ id:'contact', title:'负责人', type:'contact', multipleContacts:true });
  table.records[0].values.contact = [{ id:owner, name:'同名' }];
  table.records[1].values.contact = [{ id:member, name:'同名' }];
  table.records[2].values.contact = [{ id:owner, name:'同名' }, { id:member, name:'同名' }];
  const filter = { fieldId:'contact', operator:'in', value:{ currentViewer:true } };
  table.views[0].options.filters = [filter, { fieldId:'amount', operator:'gt', value:0 }];
  const saved = JSON.parse(JSON.stringify(model.normalizeSmartDocument(document)));
  assert.deepEqual(saved.tables[0].views[0].options.filters[0], filter);
  const rows = options => project(saved, options).records.map(record => record.id);
  assert.deepEqual(rows({ viewerContactId:owner }), ['r1','r3']);
  assert.deepEqual(rows({ viewerContactId:member }), ['r2','r3']);
  assert.deepEqual(rows({ viewerContactId:'同名' }), []);
  assert.deepEqual(rows(), []);
  assert.deepEqual(rows({ viewerContactId:member, options:{ filters:[{ ...filter, operator:'ne' }] } }), ['r1']);
  assert.deepEqual(rows({ options:{ filters:[{ ...filter, operator:'ne' }] } }), []);
  assert.deepEqual(rows({ viewerContactId:member, options:{ filters:[{ fieldId:'contact', operator:'eq', value:owner }] } }), ['r1','r3']);
  for (const invalid of [{ ...filter, fieldId:'name' }, { ...filter, operator:'contains' },
    { ...filter, value:{ currentViewer:false } }, { ...filter, value:{ currentViewer:true, personId:owner } }]) {
    assert.throws(() => project(saved, { viewerContactId:owner, options:{ filters:[invalid] } }));
  }
  assert.throws(() => project(saved, { options:{ conditionalFormats:[{ ...filter, id:'invalid', color:'#aa0000' }] } }));
});
