import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applySmartDocumentOperations as apply,
  createSmartDocument,
  normalizeSmartDocument,
  normalizeSmartViewOptions,
} from '../public/core/smart-document.js';
import { projectSmartTable } from '../public/core/smart-document-query.js';

const tableId = 'table_1', viewId = 'view_1', fieldId = 'deadline';
const records = [
  ['before', '2026-12-31T23:59:59'],
  ['first_midnight', '2027-01-01'],
  ['first_before', '2027-01-01T08:59:59'],
  ['first_boundary', '2027-01-01T09:00:00'],
  ['last_boundary', '2027-01-02T17:30:01'],
  ['last_after', '2027-01-02T17:30:02'],
  ['last_end', '2027-01-02T23:59:59'],
  ['after', '2027-01-03T00:00:00'],
  ['blank', null],
];

function fixture() {
  return apply(createSmartDocument(), [
    { type: 'field:add', tableId, field: { id: fieldId, type: 'date', title: '到期日',
      dateFormat: { pattern: 'YYYY/MM/DD', showWeekday: false, showTime: true } } },
    ...records.map(([id, date]) => ({ type: 'record:add', tableId,
      record: { id, values: { field_1: id, [fieldId]: date } } })),
  ]);
}

const between = (min, max) => ({ fieldId, operator: 'between', value: { min, max } });
const ids = (document, config) => projectSmartTable(document, config).records.map(record => record.id);

test('a saved fixed date range includes all times on both selected calendar days', () => {
  const filter = between('2027-01-01', '2027-01-02');
  const saved = apply(fixture(), [{ type: 'view:update', tableId, viewId, patch: { options: { filters: [filter] } } }]);
  const reopened = normalizeSmartDocument(JSON.parse(JSON.stringify(saved)));
  assert.deepEqual(reopened.tables[0].views[0].options.filters, [filter]);
  assert.deepEqual(ids(reopened, { now: Date.parse('2040-01-02T19:00:00Z') }),
    ['first_midnight', 'first_before', 'first_boundary', 'last_boundary', 'last_after', 'last_end']);
});

test('a temporary date-time range includes both exact endpoints and skips blanks', () => {
  const document = fixture();
  const filter = between('2027-01-01T09:00', '2027-01-02T17:30:01');
  assert.deepEqual(ids(document, { options: { filters: [filter] } }), ['first_boundary', 'last_boundary']);
  assert.equal(document.tables[0].views[0].options.filters?.length ?? 0, 0);
});

test('an equal pair of date-only endpoints selects a single full day', () => {
  const document = fixture();
  const filter = between('2027-01-02', '2027-01-02');
  assert.deepEqual(ids(document, { options: { filters: [filter] } }), ['last_boundary', 'last_after', 'last_end']);
});

test('a range can combine an exact starting time with the entire ending day', () => {
  const document = fixture();
  const filter = between('2027-01-02T17:30:02', '2027-01-02');
  assert.deepEqual(ids(document, { options: { filters: [filter] } }), ['last_after', 'last_end']);
});

test('the fixed range rejects invalid boundaries and unsupported contexts', () => {
  const fields = fixture().tables[0].fields;
  const filter = between('2027-01-01', '2027-01-02');
  const normalize = rule => normalizeSmartViewOptions({ filters: [rule] }, fields);
  assert.deepEqual(normalize(filter).filters, [filter]);
  for (const bad of [
    between('2027-02-29', '2027-03-02'),
    between('2027-01-02T17:30:02', '2027-01-02T17:30:01'),
    between('2027-01-02', ''),
    { ...filter, fieldId: 'field_1' },
    { ...filter, value: { ...filter.value, relativeDate: 'today' } },
  ]) assert.throws(() => normalize(bad));
  assert.throws(() => normalizeSmartViewOptions({
    conditionalFormats: [{ ...filter, id: 'format', color: '#dd3333' }],
  }, fields));
});

test('converting the filtered date to text removes only the date-specific comparison rules', () => {
  const ordinary = { fieldId, operator: 'notEmpty' };
  const otherField = { fieldId: 'field_1', operator: 'contains', value: 'first' };
  const filters = [ordinary, otherField, { fieldId, operator: 'eq', value: { relativeDate: 'today' } }];
  const save = filters => apply(fixture(), [{ type: 'view:update', tableId, viewId, patch: { options: { filters } } }]);
  const convert = document => apply(document, [{ type: 'field:update', tableId, fieldId, patch: { type: 'text' } }]);
  const changedRelative = convert(save(filters));
  assert.deepEqual(changedRelative.tables[0].views[0].options.filters, [ordinary, otherField]);
  const changedBoth = convert(save([...filters, between('2027-01-01', '2027-01-02')]));
  assert.deepEqual(changedBoth.tables[0].views[0].options.filters, [ordinary, otherField]);
});
