import test from 'node:test';
import assert from 'node:assert/strict';
import { applySmartDocumentOperations, normalizeSmartDocument, SMART_DOCUMENT_LIMITS, SMART_DOCUMENT_SCHEMA } from '../public/core/smart-document.js';
import { projectSmartTable } from '../public/core/smart-document-query.js';

const fixture = () => ({ version: 1, activeTableId: 't', tables: [{
  id: 't', title: '任务', fields: [
    { id: 'name', title: '任务', type: 'text' }, { id: 'date', title: '开始日期', type: 'date' },
    { id: 'group', title: '组别', type: 'text' }, { id: 'category', title: '分类', type: 'text' },
  ], records: [
    { id: 'a', values: { name: '第一个', date: '2026-11-16', group: 'X', category: 'A' } },
    { id: 'b', parentId: 'a', values: { name: '第二个', date: '2026-11-08', group: 'X', category: 'A' } },
    { id: 'c', values: { name: '第三个', date: '2026-11-18', group: 'X', category: 'A' } },
    { id: 'd', values: { name: '第四个', date: '2026-11-05', group: 'Y', category: 'B' } },
  ], views: [
    { id: 'gantt', title: '甘特图', type: 'gantt', options: {
      recordOrder: ['c', 'd', 'a'], autoSort: false, sorts: [{ fieldId: 'date', direction: 'asc' }],
      groups: [{ fieldId: 'group', direction: 'asc' }, { fieldId: 'category', direction: 'asc' }],
    } },
    { id: 'grid', title: '表格', type: 'grid', options: { sorts: [{ fieldId: 'date', direction: 'asc' }] } },
  ],
}] });

test('manual order survives filtering and persists within grouped Gantt leaves', () => {
  const doc = fixture();
  const result = projectSmartTable(doc);
  assert.deepEqual(result.records.map(record => record.id), ['c', 'd', 'a', 'b']);
  assert.deepEqual(result.groups.map(group => group.label), ['X', 'Y']);
  assert.deepEqual(result.groups[0].children[0].records.map(record => record.id), ['c', 'a', 'b']);
  assert.deepEqual(result.groups[1].children[0].records.map(record => record.id), ['d']);
  const filtered = projectSmartTable(doc, { options: { filters: [{ fieldId: 'group', operator: 'eq', value: 'X' }] } });
  assert.deepEqual(filtered.records.map(record => record.id), ['c', 'a', 'b']);
  assert.equal(filtered.totalCount, 4);
  assert.deepEqual(projectSmartTable(doc, { options: { recordOrder: [] } }).records.map(record => record.id), ['a', 'b', 'c', 'd']);
});

test('auto sorting remains opt-out and can be applied on demand without changing the saved mode', () => {
  const doc = fixture();
  const extract = projection => projection.records.map(record => record.id);
  assert.deepEqual(extract(projectSmartTable(doc, { viewId: 'grid' })), ['d', 'b', 'a', 'c']);
  assert.deepEqual(extract(projectSmartTable(doc, { options: { autoSort: true } })), ['d', 'b', 'a', 'c']);
  assert.equal(doc.tables[0].views[0].options.autoSort, false);
  doc.tables[0].records[0].values.date = '2026-11-18';
  assert.deepEqual(extract(projectSmartTable(doc, { options: { autoSort: true } })), ['d', 'b', 'c', 'a']);
});

test('manual record order validates IDs, duplicates, maximum length and schema', () => {
  const doc = fixture(), options = doc.tables[0].views[0].options;
  const schema = SMART_DOCUMENT_SCHEMA.properties.tables.items.properties.views.items.properties.options.properties;
  assert.equal(schema.recordOrder.maxItems, SMART_DOCUMENT_LIMITS.records);
  assert.equal(schema.recordOrder.uniqueItems, true);
  assert.equal(schema.autoSort.type, 'boolean');
  assert.deepEqual(normalizeSmartDocument(doc).tables[0].views[0].options.recordOrder, ['c', 'd', 'a']);
  assert.throws(() => projectSmartTable(doc, { options: { recordOrder: ['nonexistent'] } }), /记录不存在/);
  for (const [recordOrder, expected] of [
    [['a', 'a'], /重复/], [['missing'], /记录不存在/], [['bad:id'], /标识/],
    [Array(SMART_DOCUMENT_LIMITS.records + 1).fill('a'), /数量/],
  ]) {
    options.recordOrder = recordOrder;
    assert.throws(() => normalizeSmartDocument(doc), expected);
  }
  options.recordOrder = [];
  options.autoSort = 'false';
  assert.throws(() => normalizeSmartDocument(doc), /布尔/);
});

test('record cascade deletion prunes view orders and table duplication remaps them', () => {
  const doc = fixture();
  doc.tables[0].views[0].options.recordOrder.push('b');
  doc.tables[0].views[1].options.recordOrder = ['a', 'd', 'b'];
  const trimmed = applySmartDocumentOperations(doc, [{ type: 'record:remove', tableId: 't', recordId: 'a', cascade: true }]);
  assert.deepEqual(trimmed.tables[0].views.map(view => view.options.recordOrder), [['c', 'd'], ['d']]);
  const copied = applySmartDocumentOperations(doc, [{ type: 'table:duplicate', tableId: 't' }]);
  const duplicate = copied.tables.at(-1);
  const [a, b, c, d] = duplicate.records.map(record => record.id);
  assert.deepEqual(duplicate.views.map(view => view.options.recordOrder), [[c, d, a, b], [a, d, b]]);
  assert.deepEqual(copied.tables[0].views[0].options.recordOrder, ['c', 'd', 'a', 'b']);
});
