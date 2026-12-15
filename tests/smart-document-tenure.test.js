import test from 'node:test';
import assert from 'node:assert/strict';
import { applySmartDocumentOperations as apply, normalizeSmartDocument, SMART_DOCUMENT_SCHEMA } from '../public/core/smart-document.js';
import { projectSmartTable } from '../public/core/smart-document-query.js';

const tenure = { id: 'tenure', title: '工龄', type: 'tenure', tenureSettings: { dateFieldId: 'joined' } };
const rows = [
  { id: 'a', values: { name: '人员甲', joined: '2024-03-15T20:00' } },
  { id: 'b', values: { name: '人员乙', joined: '2026-11-15' } },
  { id: 'empty', values: { name: '未填' } },
  { id: 'future', values: { name: '待入职', joined: '2026-12-01' } },
];
const fixture = () => ({ version: 1, activeTableId: 'staff', tables: [{
  id: 'staff', title: '人员', fields: [
    { id: 'name', title: '姓名', type: 'text' },
    { id: 'label', title: '工龄摘要', type: 'formula', formula: 'CONCAT([@tenure],"")' },
    tenure,
    { id: 'joined', title: '入职时间', type: 'date' },
  ],
  records: structuredClone(rows), views: [{ id: 'grid', title: '表格', type: 'grid' }],
}] });
const before = '2026-11-14T15:59:59.999Z';
const after = '2026-11-14T16:00:00Z';

test('tenure uses Shanghai calendar days and feeds formulas without writing computed values into JSON', () => {
  const original = normalizeSmartDocument(fixture());
  const doc = normalizeSmartDocument(JSON.parse(JSON.stringify(original)));
  assert.deepEqual(doc.tables[0].fields[2].tenureSettings, { dateFieldId: 'joined' });
  assert.deepEqual(doc.tables[0].records.map(record => record.values.tenure), [null, null, null, null]);
  assert.deepEqual(projectSmartTable(doc, { now: before }).records.map(row => row.values.tenure), ['2年7个月', null, null, null]);
  assert.deepEqual(projectSmartTable(doc, { now: after }).records.map(row => [row.values.tenure, row.values.label]),
    [['2年8个月', '2年8个月'], ['0年0个月', '0年0个月'], [null, ''], [null, '']]);
  const filtered = projectSmartTable(doc, { now: after, options: { filters: [{ fieldId: 'tenure', operator: 'contains', value: '8个月' }] } });
  assert.deepEqual(filtered.records.map(row => row.id), ['a']);
  const next = apply(doc, [{ type: 'record:update', tableId: 'staff', recordId: 'a', values: { joined: '2025-11-15' } }]);
  assert.equal(projectSmartTable(next, { now: after }).records[0].values.tenure, '1年0个月');
});

test('legacy tenure requires a date source, protects its reference, and blocks new settings', () => {
  const original = normalizeSmartDocument(fixture());
  const replace = settings => ({ type: 'field:update', tableId: 'staff', fieldId: 'tenure', patch: { tenureSettings: settings } });
  assert.throws(() => apply(original, [replace({ dateFieldId: 'name' })]), /已停用/u);
  assert.throws(() => apply(original, [replace({ dateFieldId: 'other' })]), /已停用/u);
  const invalidSource = structuredClone(fixture());
  invalidSource.tables[0].fields[2].tenureSettings.dateFieldId = 'name';
  assert.throws(() => normalizeSmartDocument(invalidSource), /工龄.*日期字段/u);
  assert.throws(() => apply(original, [{ type: 'field:remove', tableId: 'staff', fieldId: 'joined' }]), /工龄.*日期字段/);
  assert.throws(() => apply(original, [{ type: 'field:update', tableId: 'staff', fieldId: 'joined', patch: { type: 'text' } }]), /工龄.*日期字段/);
  assert.throws(() => apply(original, [{ type: 'record:update', tableId: 'staff', recordId: 'a', values: { tenure: '9年0个月' } }]), /只读/u);
  const invalid = fixture();
  invalid.tables[0].records[0].values.tenure = '9年0个月';
  assert.throws(() => normalizeSmartDocument(invalid), /手填/);
  const schema = SMART_DOCUMENT_SCHEMA.properties.tables.items.properties.fields.items;
  assert.ok(schema.properties.type.enum.includes('tenure'));
  assert.deepEqual(schema.properties.tenureSettings.required, ['dateFieldId']);
});

test('removing a tenure type cleans field settings and leaves source data intact', () => {
  const doc = apply(fixture(), [{ type: 'field:update', tableId: 'staff', fieldId: 'tenure', patch: { type: 'text' } }]);
  assert.equal(doc.tables[0].fields[2].tenureSettings, undefined);
  assert.equal(doc.tables[0].records[0].values.joined, '2024-03-15T20:00:00');
});
