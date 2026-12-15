import test from 'node:test';
import assert from 'node:assert/strict';
import { applySmartDocumentOperations as apply, createSmartDocument, normalizeSmartDocument } from '../public/core/smart-document.js';
import { projectSmartTable } from '../public/core/smart-document-query.js';

const tableId = 'table_1';
const range = { kind: 'between', min: '2026-11-23', max: '2026-11-25' };
const dateField = dateRange => ({ type: 'field:add', tableId, field: { id: 'date', type: 'date', title: '日期', ...(dateRange && { dateRange }) } });
const settings = patch => ({ type: 'field:update', tableId, fieldId: 'date', patch });
const add = (id, date) => ({ type: 'record:add', tableId, record: { id, values: { date } } });
const update = (recordId, values) => ({ type: 'record:update', tableId, recordId, values });

test('new date field operations use slash formatting while saved legacy dates retain ISO formatting', () => {
  const legacy = createSmartDocument();
  legacy.tables[0].fields.push({ id: 'legacy', type: 'date', title: '旧日期' });
  const doc = apply(legacy, [dateField()]);
  const [legacyField, newField] = doc.tables[0].fields.slice(-2);
  assert.equal(legacyField.dateFormat, undefined);
  assert.deepEqual(newField.dateFormat, { pattern: 'YYYY/MM/DD', showWeekday: false });
});

test('date-only range includes both days, accepts blanks and rejects new dates outside the range', () => {
  const original = createSmartDocument();
  const doc = apply(original, [dateField(range), add('a', '2026-11-23'), add('b', '2026-11-25T23:59:59'), add('blank', null)]);
  assert.deepEqual(normalizeSmartDocument(doc).tables[0].fields.at(-1).dateRange, range);
  assert.equal(doc.tables[0].records.at(-1).values.date, null);
  assert.throws(() => apply(doc, [add('outside', '2026-11-22T23:59:59')]), /日期.*介于/);
  assert.throws(() => apply(doc, [update('a', { date: '2026-11-26' })]), /日期.*介于/);
  assert.throws(() => apply(doc, [settings({ defaultValue: '2026-11-26' })]), /默认值.*介于/);
  assert.throws(() => apply(doc, [settings({ dateRange: { ...range, min: '2026-12-01' } })]), /下限.*上限/);
  assert.throws(() => apply(doc, [settings({ dateRange: { ...range, min: '2026-02-30' } })]), /有效日期/);
});

test('single date comparisons distinguish inclusive and exclusive timestamp boundaries', () => {
  const boundary = '2026-11-23T10:20:00';
  const earlier = '2026-11-23T10:19:59', later = '2026-11-23T10:20:01';
  for (const [kind, allowed, rejected] of [
    ['after', [later], [earlier, boundary]], ['before', [earlier], [boundary, later]],
    ['onOrBefore', [earlier, boundary], [later]], ['onOrAfter', [boundary, later], [earlier]],
  ]) {
    const doc = apply(createSmartDocument(), [dateField({ kind, value: boundary })]);
    for (const value of allowed) assert.doesNotThrow(() => apply(doc, [add('new', value)]));
    for (const value of rejected) assert.throws(() => apply(doc, [add('new', value)]), /日期.*请输入/);
  }
});

test('date range metadata rejects an array that resembles a comparison operator', () => {
  assert.throws(() => apply(createSmartDocument(), [dateField({ kind: ['after'], value: '2026-11-23' })]), /无效的日期范围设置/);
});

test('a new date range preserves legacy dates while preventing invalid copies or replacement edits', () => {
  const source = apply(createSmartDocument(), [dateField(), add('legacy', '2026-11-20'), add('valid', '2026-11-23')]);
  const doc = apply(source, [settings({ dateRange: range })]);
  assert.equal(projectSmartTable(doc).records[0].issues.find(issue => issue.fieldId === 'date')?.code, 'dateRange');
  const updated = apply(doc, [update('legacy', { field_1: '编辑另外一列', date: '2026-11-20' })]);
  assert.equal(updated.tables[0].records[0].values.date, '2026-11-20');
  assert.throws(() => apply(doc, [update('valid', { date: '2026-11-25' }), update('legacy', { date: '2026-11-21' })]), /日期.*介于/);
  assert.equal(doc.tables[0].records[1].values.date, '2026-11-23');
  assert.throws(() => apply(doc, [{ type: 'record:duplicate', tableId, recordId: 'legacy' }]), /日期.*介于/);
  assert.throws(() => apply(doc, [{ type: 'table:duplicate', tableId }]), /日期.*介于/);
  const converted = apply(doc, [settings({ type: 'text' })]);
  assert.equal(converted.tables[0].fields.at(-1).dateRange, undefined);
});
