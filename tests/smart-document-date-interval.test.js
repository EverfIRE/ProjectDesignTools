import assert from 'node:assert/strict';
import test from 'node:test';
import { applySmartDocumentOperations as apply, normalizeSmartDocument, SMART_DOCUMENT_SCHEMA } from '../public/core/smart-document.js';
import { formatSmartValue, projectSmartTable } from '../public/core/smart-document-query.js';

const interval = { id: 'interval', type: 'dateInterval', title: '相隔时间', dateIntervalSettings: { startFieldId: 'start', endFieldId: 'end' } };
const tableId = 'tasks';
const fixture = () => ({ version: 1, activeTableId: tableId, tables: [{
  id: tableId, title: '任务', fields: [
    { id: 'title', title: '事项', type: 'text' },
    { id: 'half', title: '间隔一半', type: 'formula', formula: '[@interval]/2' }, interval,
    { id: 'start', title: '起始日期', type: 'date' }, { id: 'end', title: '结束日期', type: 'date' },
  ],
  records: [
    { id: 'elapsed', values: { start: '2024-02-28T20:00', end: '2024-03-01T02:36' } },
    { id: 'days', values: { start: '2026-12-31', end: '2027-01-02' } },
    { id: 'reverse', values: { start: '2027-01-02', end: '2026-12-31' } },
    { id: 'zero', values: { start: '2027-01-02', end: '2027-01-02' } },
    { id: 'empty', values: { start: '2027-01-02' } },
  ],
  views: [{ id: 'grid', type: 'grid', title: '表格' }],
}] });
const updateField = (fieldId, patch) => ({ type: 'field:update', tableId, fieldId, patch });

test('date intervals recalculate as signed elapsed days, including fractional days and zero', () => {
  const document = normalizeSmartDocument(fixture());
  const restored = normalizeSmartDocument(JSON.parse(JSON.stringify(document)));
  assert.equal(restored.tables[0].records.every(record => record.values.interval === null), true);
  const rows = projectSmartTable(restored).records;
  assert.deepEqual(rows.map(record => record.values.interval), [1.275, 2, -2, 0, null]);
  assert.equal(rows[0].values.half, 0.6375);
  assert.equal(formatSmartValue(interval, rows[0].values.interval), '1.275 天');
  const changed = apply(restored, [{ type: 'record:update', tableId, recordId: 'elapsed', values: { end: '2024-02-28T20:00:01' } }]);
  assert.equal(projectSmartTable(changed).records[0].values.interval, 1 / 86400);
  const filtered = projectSmartTable(restored, { options: { filters: [{ fieldId: 'interval', operator: 'lt', value: 0 }] } });
  assert.deepEqual(filtered.records.map(row => row.id), ['reverse']);
});

test('two stable references require same-table date fields and protect their source types', () => {
  const document = normalizeSmartDocument(fixture());
  const settings = { startFieldId: 'start', endFieldId: 'end' };
  const configure = dateIntervalSettings => updateField('interval', { dateIntervalSettings });
  const renamed = apply(document, [updateField('start', { title: '改名' })]);
  assert.deepEqual(renamed.tables[0].fields.find(field => field.id === 'interval').dateIntervalSettings, settings);
  assert.throws(() => apply(document, [configure({ startFieldId: 'start' })]), /endFieldId/);
  for (const startFieldId of ['missing', 'title', 'interval']) {
    assert.throws(() => apply(document, [configure({ ...settings, startFieldId })]), /时间间隔.*日期字段/);
  }
  assert.throws(() => apply(document, [{ type: 'field:remove', tableId, fieldId: 'end' }]), /时间间隔.*日期字段/);
  assert.throws(() => apply(document, [updateField('start', { type: 'text' })]), /时间间隔.*日期字段/);
  assert.throws(() => apply(document, [{ type: 'record:update', tableId, recordId: 'zero', values: { interval: 1 } }]), /不能直接编辑/);
  const invalid = fixture();
  invalid.tables[0].records[0].values.interval = 1;
  assert.throws(() => normalizeSmartDocument(invalid), /不能存放手填值/);
  const properties = SMART_DOCUMENT_SCHEMA.properties.tables.items.properties.fields.items.properties;
  assert.ok(properties.type.enum.includes('dateInterval'));
  assert.deepEqual(properties.dateIntervalSettings.required, ['startFieldId', 'endFieldId']);
});
