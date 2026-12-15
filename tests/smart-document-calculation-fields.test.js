import assert from 'node:assert/strict';
import test from 'node:test';
import { applySmartDocumentOperations, normalizeSmartDocument } from '../public/core/smart-document.js';
import { formatSmartValue, projectSmartRecords } from '../public/core/smart-document-query.js';
import { isSmartTransformSource, normalizeSmartTransformSettings } from '../public/core/smart-document-transform.js';

const fields = [
  { id: 'title', title: '文本', type: 'text' },
  { id: 'a', title: '甲', type: 'number' },
  { id: 'b', title: '乙', type: 'number' },
  { id: 'c', title: '丙', type: 'currency' },
  { id: 'date', title: '日期', type: 'date' },
  { id: 'average', title: '平均分', type: 'averageScore', transformSettings: { sourceFieldIds: ['a', 'b', 'c'] } },
  { id: 'compare', title: '对比', type: 'fieldComparison', transformSettings: { sourceFieldId: 'a', comparisonFieldId: 'b' } },
  { id: 'growth', title: '增长', type: 'periodGrowth', transformSettings: { dateFieldId: 'date', valueFieldId: 'a' } },
  { id: 'derivedAverage', title: '派生均分', type: 'averageScore', transformSettings: { sourceFieldIds: ['average', 'compare'] } },
];

function fixture() {
  return { version: 1, activeTableId: 'table', tables: [{ id: 'table', title: '验证', fields: structuredClone(fields),
    records: [
      { id: 'p1', values: { a: 8, b: 0, c: 4, date: '2026-03-28' } },
      { id: 'p2', values: { a: 12, c: 6, date: '2026-03-01' } },
      { id: 'p3', values: { a: -4, b: -4, date: '2026-04-01' } },
      { id: 'p4', values: { a: 24, date: '2026-04-03' } },
      { id: 'p5', values: { b: 0, date: '2026-04-02' } },
    ], views: [{ id: 'grid', title: '表格', type: 'grid' }],
  }] };
}

test('calculation settings enforce supported sources and round-trip with defaults', () => {
  const data = normalizeSmartDocument(fixture());
  assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(data))), data);
  assert.deepEqual(data.tables[0].fields[5].transformSettings, { sourceFieldIds: ['a', 'b', 'c'], ignoreZero: true });
  assert.throws(() => normalizeSmartTransformSettings('averageScore', { sourceFieldIds: ['a', 'a'] }), /来源字段/u);
  assert.throws(() => normalizeSmartTransformSettings('fieldComparison', { sourceFieldId: 'a', comparisonFieldId: '__proto__' }), /来源字段/u);
  assert.equal(isSmartTransformSource('periodGrowth', { type: 'currency' }, 'valueFieldId'), true);
  assert.equal(isSmartTransformSource('periodGrowth', { type: 'currency' }, 'dateFieldId'), false);
  const edit = operation => applySmartDocumentOperations(data, [{ ...operation, tableId: 'table' }]);
  assert.throws(() => edit({ type: 'field:remove', fieldId: 'b' }), /来源字段/u);
  assert.throws(() => edit({ type: 'field:update', fieldId: 'average', patch: { transformSettings: { sourceFieldIds: ['derivedAverage'] } } }), /循环/u);
  assert.throws(() => edit({ type: 'record:update', recordId: 'p3', values: { growth: 1 } }), /不能直接编辑/u);
});

test('calculations project WPS sample values and recompute after upstream edits', () => {
  const data = normalizeSmartDocument(fixture());
  const read = doc => projectSmartRecords(doc, doc.tables[0]).map(({ values }) => [values.average, values.compare, values.growth, values.derivedAverage]);
  assert.deepEqual(read(data), [[6, '不同', 0, 3], [9, '不同', 0, 4.5], [-4, '相同', -1.5, -2], [24, '不同', 2, 12], [null, '相同', -1, 0]]);
  assert.equal(formatSmartValue(fields[5], 6), '6.00');
  assert.equal(formatSmartValue(fields[7], 0), '0.00');
  assert.equal(formatSmartValue(fields[7], -0.375), '-0.38');
  const updated = applySmartDocumentOperations(data, [
    { type: 'field:update', tableId: 'table', fieldId: 'average', patch: { transformSettings: { sourceFieldIds: ['a', 'b', 'c'], ignoreZero: false } } },
    { type: 'record:update', tableId: 'table', recordId: 'p1', values: { a: 0 } },
  ]);
  assert.equal(updated.tables[0].records[0].values.growth ?? null, null);
  assert.deepEqual(read(updated).slice(2).map(row => row[2]), [0, 0, 0]);
  assert.equal(read(updated)[4][0], 0);
});

test('date parsing and progress tracking expose WPS results through read-only projection', () => {
  const input = fixture();
  const table = input.tables[0];
  table.fields.push(
    { id: 'actual', title: '实际日期', type: 'date' },
    { id: 'parsed', title: '生肖', type: 'dateParse', transformSettings: { sourceFieldId: 'date', mode: 'zodiac' } },
    { id: 'progress', title: '进度追踪', type: 'progressTracking', transformSettings: { expectedDateFieldId: 'date', actualDateFieldId: 'actual' } },
  );
  table.records[0].values = { date: '2024-01-01', actual: '2023-12-31' };
  table.records[1].values = { date: '2024-02-04', actual: '2024-02-04' };
  table.records[2].values = { date: '2024-02-09', actual: '2024-02-10' };
  table.records[3].values = { actual: '2024-03-01' };
  table.records[4].values = { date: '2024-04-01' };
  const document = normalizeSmartDocument(input);
  assert.deepEqual(projectSmartRecords(document, document.tables[0]).map(({ values }) => [values.parsed, values.progress]), [
    ['龙年', '正常'], ['龙年', '正常'], ['龙年', '已延期'], [null, null], ['龙年', null],
  ]);
  assert.throws(() => normalizeSmartTransformSettings('dateParse', { sourceFieldId: 'date' }), /转换格式/u);
  assert.throws(() => applySmartDocumentOperations(document, [{ type: 'field:remove', tableId: 'table', fieldId: 'actual' }]), /来源字段/u);
});
