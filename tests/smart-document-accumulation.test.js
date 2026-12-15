import test from 'node:test';
import assert from 'node:assert/strict';
import { applySmartDocumentOperations as apply, normalizeSmartDocument, SMART_DOCUMENT_SCHEMA } from '../public/core/smart-document.js';
import { formatSmartValue, projectSmartTable } from '../public/core/smart-document-query.js';
import { readSmartConditionValue, smartConditionOperators, smartConditionValueMarkup } from '../public/smart-document-condition-input.js';

const tableId = 'ledger';
const fields = [
  { id: 'name', title: '记录', type: 'text' },
  { id: 'amount', title: '金额', type: 'number' },
  { id: 'day', title: '业务日期', type: 'date' },
  { id: 'tie', title: '第二日期', type: 'date' },
  { id: 'group', title: '分类', type: 'select', options: ['甲', '乙', '丙'] },
  { id: 'ordinal', title: '编号', type: 'numbering' },
  { id: 'created', title: '创建时间', type: 'createdAt' },
  { id: 'double', title: '两倍累计', type: 'formula', formula: '[@running]*2' },
];
const settings = { valueFieldId: 'amount', indexFieldId: 'day' };

function fixture(records = [], accumulationSettings = settings) {
  return { version: 1, activeTableId: tableId, tables: [{
    id: tableId, title: '流水', fields: [...structuredClone(fields),
      { id: 'running', title: '数据累加', type: 'accumulation', accumulationSettings }],
    records, views: [{ id: 'grid', title: '表格', type: 'grid' }],
  }] };
}

function entry(id, day, amount, group, tie) {
  return { id, values: { name: id, day: day ?? null, amount: amount ?? null, group: group ?? null, tie: tie ?? null } };
}

const running = projection => projection.records.map(record => record.values.running);

test('accumulates per classification with strict earlier dates and no contribution from blank dates', () => {
  const raw = fixture([
    entry('late', '2025-09-03', 5, '甲'),
    entry('first', '2025-09-01', 10, '甲'),
    entry('other', '2025-09-01', 100, '乙'),
    entry('tie', '2025-09-01', 20, '甲'),
    entry('undated', null, 900, '甲'),
    entry('carry', '2025-09-04', null, '甲'),
    entry('blank', '2025-09-01', null, '丙'),
  ], { ...settings, groupFieldId: 'group' });
  const doc = normalizeSmartDocument(raw);
  const projection = projectSmartTable(doc);
  assert.deepEqual(running(projection), [35, 10, 100, 20, 900, 35, null]);
  assert.equal(projection.records[0].values.double, 70);
  assert.equal(projection.records[3].values.double, 40);
  const filtered = projectSmartTable(doc, { options: {
    filters: [{ fieldId: 'running', operator: 'eq', value: 35 }],
    recordOrder: ['carry', 'late', 'first', 'other', 'tie', 'undated', 'blank'],
  } });
  assert.deepEqual(filtered.records.map(row => [row.id, row.values.running]), [['carry', 35], ['late', 35]]);
  assert.deepEqual(doc.tables[0].records.map(record => record.values.running), Array(7).fill(null));
  const edited = apply(doc, [{ type: 'record:update', tableId, recordId: 'first', values: { amount: 13 } }]);
  assert.equal(projectSmartTable(edited).records[0].values.double, 76);
});

test('the second basis breaks ties within a date and missing or equal secondary keys stay independent', () => {
  const raw = fixture([
    entry('before', '2025-09-01', 5),
    entry('a', '2025-09-02', 10, null, '2025-09-02T09:00'),
    entry('b', '2025-09-02', 20, null, '2025-09-02T10:30'),
    entry('c', '2025-09-02', 2, null, '2025-09-02T10:30:00'),
    entry('missing', '2025-09-02', 7),
    entry('next', '2025-09-03', 3),
  ], { ...settings, secondaryIndexFieldId: 'tie' });
  assert.deepEqual(running(projectSmartTable(raw)), [5, 15, 35, 17, 12, 47]);
  assert.deepEqual(running(projectSmartTable(raw, { options: { sorts: [{ fieldId: 'name', direction: 'desc' }] } })), [47, 12, 17, 5, 35, 15]);
});

test('currency accumulation is exact at decimal inputs and displays two decimal places as a numeric result', () => {
  const raw = fixture([
    entry('first', '2025-09-01T07:00:00', 0.1),
    entry('next', '2025-09-01T12:00:00', 0.2),
    entry('last', '2025-09-01T18:00:00', -0.3),
  ]);
  Object.assign(raw.tables[0].fields[1], { type: 'currency', currencyFormat: { code: 'CNY', decimalPlaces: 3 } });
  const projection = projectSmartTable(raw);
  assert.deepEqual(running(projection), [0.1, 0.3, 0]);
  const field = projection.fields.find(field => field.id === 'running');
  assert.deepEqual(running(projection).map(value => formatSmartValue(field, value)), ['0.10', '0.30', '0.00']);
});

test('legacy simple numbering and created time preserve semantic order when records move', () => {
  const records = [
    { ...entry('earlier', null, 1), createdAt: '2025-09-01T00:00:00Z' },
    { ...entry('later', null, 2), createdAt: '2025-09-01T09:00:00Z' },
  ];
  for (const indexFieldId of ['ordinal', 'created']) {
    const raw = fixture(records, { ...settings, indexFieldId });
    assert.deepEqual(running(projectSmartTable(raw)), [1, 3]);
    const moved = apply(raw, [{ type: 'record:move', tableId, recordId: 'later', index: 0 }]);
    assert.deepEqual(running(projectSmartTable(moved)), [3, 1]);
    const saved = normalizeSmartDocument(JSON.parse(JSON.stringify(moved)));
    assert.deepEqual(saved.tables[0].fields.at(-1).accumulationSettings, { ...settings, indexFieldId });
  }
});

test('overflow is reported for the affected row and does not poison a later finite prefix', () => {
  const raw = fixture([
    entry('first', '2025-09-01', Number.MAX_VALUE),
    entry('overflow', '2025-09-02', Number.MAX_VALUE),
    entry('last', '2025-09-03', -Number.MAX_VALUE),
  ]);
  raw.tables[0].fields.find(field => field.id === 'double').formula = 'IFERROR([@running],-1)';
  const projection = projectSmartTable(raw);
  assert.deepEqual(running(projection), [Number.MAX_VALUE, null, Number.MAX_VALUE]);
  assert.equal(projection.records[1].values.double, -1);
  assert.ok(projection.records[1].issues.some(issue => issue.fieldId === 'running' && /超出/.test(issue.message)));
});

test('deleting an unrelated primary field preserves an accumulation field in the next position', () => {
  const doc = normalizeSmartDocument(fixture([entry('row', '2025-09-01', 3)]));
  const reordered = apply(doc, [{ type: 'field:move', tableId, fieldId: 'running', index: 1 }]);
  const changed = apply(reordered, [{ type: 'field:remove', tableId, fieldId: 'name' }]);
  assert.equal(changed.tables[0].fields[0].id, 'running');
  assert.deepEqual(running(projectSmartTable(changed)), [3]);
});

test('condition editors compare accumulation results with numeric operators and operands', () => {
  const field = fixture().tables[0].fields.at(-1);
  assert.ok(smartConditionOperators(field).includes('gt'));
  assert.equal(smartConditionOperators(field).includes('contains'), false);
  assert.match(smartConditionValueMarkup(field, 'gte', { value: 12.5 }), /inputmode="decimal"/);
  const input = { type: 'text', value: '12.50', dataset: {}, hasAttribute: () => false };
  assert.equal(readSmartConditionValue(input, field, 'gte'), 12.5);
});

test('accumulation settings reject unsafe references, custom numbering and direct writes', () => {
  const raw = fixture([entry('row', '2025-09-01', 3)], { ...settings, groupFieldId: 'group', secondaryIndexFieldId: 'tie' });
  const doc = normalizeSmartDocument(raw);
  const patch = accumulationSettings => ({ type: 'field:update', tableId, fieldId: 'running', patch: { accumulationSettings } });
  for (const invalid of [{ ...settings, valueFieldId: 'name' }, { ...settings, indexFieldId: 'amount' },
    { ...settings, indexFieldId: 'missing' }, { ...settings, groupFieldId: 'amount' },
    { ...settings, secondaryIndexFieldId: 'day' }, { ...settings, valueFieldId: 'running' }]) {
    assert.throws(() => apply(doc, [patch(invalid)]), /数据累加|累加字段|循环/);
  }
  for (const fieldId of ['amount', 'day', 'group', 'tie']) {
    assert.throws(() => apply(doc, [{ type: 'field:remove', tableId, fieldId }]), /数据累加|累加字段/);
  }
  assert.throws(() => apply(doc, [{ type: 'record:update', tableId, recordId: 'row', values: { running: 9 } }]), /不能直接编辑/);
  const invalidRecord = structuredClone(raw);
  invalidRecord.tables[0].records[0].values.running = 3;
  assert.throws(() => normalizeSmartDocument(invalidRecord), /不能存放手填值/);
  const index = apply(doc, [patch({ ...settings, indexFieldId: 'ordinal' })]);
  assert.throws(() => apply(index, [{ type: 'field:update', tableId, fieldId: 'ordinal', patch: {
    numberingFormat: { mode: 'custom', parts: [{ type: 'text', value: '流水' }, { type: 'sequence', digits: 4 }] },
  } }]), /累加.*依据/);
  const converted = apply(doc, [{ type: 'field:update', tableId, fieldId: 'running', patch: { type: 'number' } }]);
  assert.equal(converted.tables[0].fields.at(-1).accumulationSettings, undefined);
  const schema = SMART_DOCUMENT_SCHEMA.properties.tables.items.properties.fields.items;
  assert.ok(schema.properties.type.enum.includes('accumulation'));
  assert.deepEqual(schema.properties.accumulationSettings.required, ['valueFieldId', 'indexFieldId']);
});
