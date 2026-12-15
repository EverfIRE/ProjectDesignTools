import test from 'node:test';
import assert from 'node:assert/strict';
import { applySmartDocumentOperations as apply, createSmartDocument, normalizeSmartDocument, normalizeSmartViewOptions, SMART_DOCUMENT_SCHEMA } from '../public/core/smart-document.js';
import { projectSmartTable } from '../public/core/smart-document-query.js';

const tableId = 'table_1', viewId = 'view_1', fieldId = 'deadline';
const atShanghaiNewYear = Date.parse('2026-12-31T16:00:00Z');
const days = [
  ['before', '2026-11-30T23:59:59'],
  ['december', '2026-12-01T00:00:00'],
  ['yesterday', '2026-12-31T23:59:59'],
  ['today', '2027-01-01'],
  ['today_time', '2027-01-01T23:58:59'],
  ['tomorrow', '2027-01-02T23:59:59'],
  ['january_end', '2027-01-31T23:59:59'],
  ['february', '2027-02-01T00:00:00'],
  ['blank', null],
];

function fixture(dates = days) {
  return apply(createSmartDocument(), [
    { type: 'field:add', tableId, field: { id: fieldId, type: 'date', title: '到期日',
      dateFormat: { pattern: 'YYYY/MM/DD', showWeekday: false, showTime: true } } },
    ...dates.map(([id, date]) => ({ type: 'record:add', tableId, record: { id, values: { field_1: id, [fieldId]: date } } })),
  ]);
}

const dateRule = (operator, relativeDate) => ({ fieldId, operator, value: { relativeDate } });
const ids = result => result.records.map(record => record.id);

test('a saved dynamic day follows the supplied Shanghai clock without changing its stored rule', () => {
  const filter = dateRule('eq', 'today');
  const saved = apply(fixture(), [{ type: 'view:update', tableId, viewId, patch: { options: { filters: [filter] } } }]);
  const reopened = normalizeSmartDocument(JSON.parse(JSON.stringify(saved)));
  assert.deepEqual(reopened.tables[0].views[0].options.filters, [filter]);
  assert.deepEqual(ids(projectSmartTable(reopened, { now: atShanghaiNewYear - 1 })), ['yesterday']);
  assert.deepEqual(ids(projectSmartTable(reopened, { now: atShanghaiNewYear })), ['today', 'today_time']);
  assert.deepEqual(ids(projectSmartTable(reopened, { now: atShanghaiNewYear + 86400000 })), ['tomorrow']);
  const temporary = { filters: [dateRule('eq', 'tomorrow')] };
  assert.deepEqual(ids(projectSmartTable(reopened, { now: atShanghaiNewYear, options: temporary })), ['tomorrow']);
  assert.deepEqual(reopened.tables[0].views[0].options.filters, [filter]);
});

test('dynamic dates compare whole Shanghai days and compare whole natural months across years', () => {
  const document = fixture();
  const rows = (operator, relativeDate) => ids(projectSmartTable(document, {
    now: atShanghaiNewYear, options: { filters: [dateRule(operator, relativeDate)] },
  }));
  assert.deepEqual(rows('eq', 'yesterday'), ['yesterday']);
  assert.deepEqual(rows('eq', 'tomorrow'), ['tomorrow']);
  assert.deepEqual(rows('lt', 'today'), ['before', 'december', 'yesterday']);
  assert.deepEqual(rows('gt', 'today'), ['tomorrow', 'january_end', 'february']);
  assert.deepEqual(rows('lte', 'today'), ['before', 'december', 'yesterday', 'today', 'today_time']);
  assert.deepEqual(rows('gte', 'today'), ['today', 'today_time', 'tomorrow', 'january_end', 'february']);
  assert.deepEqual(rows('lt', 'tomorrow'), ['before', 'december', 'yesterday', 'today', 'today_time']);
  assert.deepEqual(rows('gt', 'yesterday'), ['today', 'today_time', 'tomorrow', 'january_end', 'february']);
  assert.deepEqual(rows('eq', 'lastMonth'), ['december', 'yesterday']);
  assert.deepEqual(rows('eq', 'thisMonth'), ['today', 'today_time', 'tomorrow', 'january_end']);
  assert.deepEqual(rows('eq', 'nextMonth'), ['february']);

  const fixed = { fieldId, operator: 'eq', value: '2027-01-01T23:58:59' };
  assert.deepEqual(ids(projectSmartTable(document, { now: atShanghaiNewYear, options: { filters: [fixed] } })), ['today_time']);
});

test('fixed date view comparisons use whole calendar days and exclude blanks', () => {
  const document = fixture([
    ['before', '2026-11-23T23:59:59'],
    ['date_only', '2026-11-24'],
    ['start', '2026-11-24T00:00:00'],
    ['during', '2026-11-24T09:17:00'],
    ['end', '2026-11-24T23:59:59'],
    ['after', '2026-11-25T00:00:00'],
    ['blank', null],
  ]);
  const filter = { fieldId, operator: 'eq', value: '2026-11-24' };
  const saved = apply(document, [{ type: 'view:update', tableId, viewId, patch: { options: { filters: [filter] } } }]);
  const reopened = normalizeSmartDocument(JSON.parse(JSON.stringify(saved)));
  assert.deepEqual(reopened.tables[0].views[0].options.filters, [filter]);
  assert.deepEqual(ids(projectSmartTable(reopened)), ['date_only', 'start', 'during', 'end']);
  const matches = (operator, value = filter.value) => ids(projectSmartTable(reopened, {
    options: { filters: [{ ...filter, operator, value }] },
  }));
  assert.deepEqual(matches('gt'), ['after']);
  assert.deepEqual(matches('gte'), ['date_only', 'start', 'during', 'end', 'after']);
  assert.deepEqual(matches('lt'), ['before']);
  assert.deepEqual(matches('lte'), ['before', 'date_only', 'start', 'during', 'end']);
  assert.deepEqual(matches('eq', '2026-11-24T09:17:00'), ['during']);
  assert.deepEqual(matches('gt', '2026-11-24T09:17:00'), ['end', 'after']);
  assert.deepEqual(matches('lte', '2026-11-24T09:17:00'), ['before', 'date_only', 'start', 'during']);
});

const atShanghaiMonday = Date.parse('2027-01-03T16:00:00Z');

test('relative weeks cross the year and change on Monday at Shanghai midnight', () => {
  const document = fixture([
    ['before', '2026-12-27T23:59:59'],
    ['last_monday', '2026-12-28'],
    ['last_sunday', '2027-01-03T23:59:59'],
    ['this_monday', '2027-01-04T00:00:00'],
    ['this_sunday', '2027-01-10T23:59:59'],
    ['next_monday', '2027-01-11'],
    ['next_sunday', '2027-01-17T23:59:59'],
    ['after', '2027-01-18T00:00:00'],
    ['blank', null],
  ]);
  const rows = (period, now = atShanghaiMonday) => ids(projectSmartTable(document, {
    now, options: { filters: [dateRule('eq', period)] },
  }));
  assert.deepEqual(rows('thisWeek', atShanghaiMonday - 1), ['last_monday', 'last_sunday']);
  assert.deepEqual(rows('lastWeek'), ['last_monday', 'last_sunday']);
  assert.deepEqual(rows('thisWeek'), ['this_monday', 'this_sunday']);
  assert.deepEqual(rows('nextWeek'), ['next_monday', 'next_sunday']);
});

test('recent day windows include today and the previous N minus one full Shanghai days', () => {
  const document = fixture([
    ['day_30', '2026-12-05T23:59:59'],
    ['day_29', '2026-12-06T00:00:00'],
    ['day_7', '2026-12-28T23:59:59'],
    ['day_6', '2026-12-29T00:00:00'],
    ['yesterday', '2027-01-03'],
    ['today', '2027-01-04T23:59:59'],
    ['tomorrow', '2027-01-05T00:00:00'],
    ['blank', null],
  ]);
  const filter = dateRule('eq', 'last7Days');
  const saved = apply(document, [{ type: 'view:update', tableId, viewId, patch: { options: { filters: [filter] } } }]);
  const reopened = normalizeSmartDocument(JSON.parse(JSON.stringify(saved)));
  assert.deepEqual(ids(projectSmartTable(reopened, { now: atShanghaiMonday })), ['day_6', 'yesterday', 'today']);
  const options = { filters: [dateRule('eq', 'last30Days')] };
  assert.deepEqual(ids(projectSmartTable(reopened, { now: atShanghaiMonday, options })), ['day_29', 'day_7', 'day_6', 'yesterday', 'today']);
  assert.deepEqual(reopened.tables[0].views[0].options.filters, [filter]);
});

test('past day windows include N full days before today and follow Shanghai midnight', () => {
  const document = fixture([
    ['before_30', '2026-12-04T23:59:59'],
    ['day_30', '2026-12-05T00:00:00'],
    ['before_7', '2026-12-27T23:59:59'],
    ['day_7', '2026-12-28T00:00:00'],
    ['yesterday', '2027-01-03T23:59:59'],
    ['today', '2027-01-04T00:00:00'],
    ['blank', null],
  ]);
  const filter = dateRule('eq', 'past7Days');
  const saved = apply(document, [{ type: 'view:update', tableId, viewId, patch: { options: { filters: [filter] } } }]);
  const reopened = normalizeSmartDocument(JSON.parse(JSON.stringify(saved)));
  assert.deepEqual(reopened.tables[0].views[0].options.filters, [filter]);
  assert.deepEqual(ids(projectSmartTable(reopened, { now: atShanghaiMonday - 1 })), ['before_7', 'day_7']);
  assert.deepEqual(ids(projectSmartTable(reopened, { now: atShanghaiMonday })), ['day_7', 'yesterday']);
  const options = { filters: [dateRule('eq', 'past30Days')] };
  assert.deepEqual(ids(projectSmartTable(reopened, { now: atShanghaiMonday, options })), ['day_30', 'before_7', 'day_7', 'yesterday']);
});

test('relative operands are confined to supported date view comparisons', () => {
  const fields = fixture().tables[0].fields;
  const good = dateRule('eq', 'today');
  assert.deepEqual(normalizeSmartViewOptions({ filters: [good] }, fields).filters, [good]);
  for (const rule of [
    { ...good, fieldId: 'field_1' },
    dateRule('ne', 'today'),
    dateRule('gt', 'thisMonth'),
    dateRule('eq', 'last90Days'),
    dateRule('eq', 'constructor'),
    { ...good, value: { relativeDate: 'today', personId: 'unexpected' } },
  ]) assert.throws(() => normalizeSmartViewOptions({ filters: [rule] }, fields), /相对日期|不支持的字段/u);
  for (const period of ['lastWeek', 'thisWeek', 'nextWeek', 'last7Days', 'last30Days', 'past7Days', 'past30Days']) {
    const filter = dateRule('eq', period);
    assert.deepEqual(normalizeSmartViewOptions({ filters: [filter] }, fields).filters, [filter]);
    for (const operator of ['gt', 'lt', 'ne', 'gte', 'lte']) {
      assert.throws(() => normalizeSmartViewOptions({ filters: [dateRule(operator, period)] }, fields), /相对日期/u);
    }
  }
  assert.throws(() => normalizeSmartViewOptions({
    conditionalFormats: [{ ...good, id: 'format', color: '#dd3333', target: 'row' }],
  }, fields), /相对日期/u);
  const schema = SMART_DOCUMENT_SCHEMA.properties.tables.items.properties.views.items.properties.options.properties;
  const rules = schema.filters.items.anyOf;
  const optionFor = operator => rules.find(rule => rule.properties.value.properties?.relativeDate && rule.properties.operator.enum.includes(operator));
  assert.deepEqual(optionFor('eq').properties.value.properties.relativeDate.enum.toSorted(), [
    'last30Days', 'last7Days', 'lastMonth', 'lastWeek', 'nextMonth', 'nextWeek', 'past30Days', 'past7Days',
    'thisMonth', 'thisWeek', 'today', 'tomorrow', 'yesterday',
  ]);
  assert.deepEqual(optionFor('gt').properties.value.properties.relativeDate.enum.toSorted(), ['today', 'tomorrow', 'yesterday']);
  assert.deepEqual(optionFor('gte').properties.value.properties.relativeDate.enum.toSorted(), ['today', 'tomorrow', 'yesterday']);
  assert.deepEqual(optionFor('lte').properties.value.properties.relativeDate.enum.toSorted(), ['today', 'tomorrow', 'yesterday']);
  assert.doesNotMatch(JSON.stringify(schema.conditionalFormats), /relativeDate/u);
});

test('specified values preserve explicit year, month and day choices through save and projection', () => {
  const filter = { fieldId, operator: 'dateValues', value: { dates: ['2026-12-31', '2025-02', '2024'], includeEmpty: true } };
  const document = fixture([
    ['year', '2024-12-31'],
    ['month', '2025-02-09'],
    ['other_month', '2025-03-01'],
    ['day_am', '2026-12-31T07:15:00'],
    ['day_pm', '2026-12-31T18:15:00'],
    ['other_day', '2026-12-30'],
    ['blank', null],
  ]);
  const saved = apply(document, [{ type: 'view:update', tableId, viewId, patch: { options: { filters: [filter] } } }]);
  const reopened = normalizeSmartDocument(JSON.parse(JSON.stringify(saved)));
  assert.deepEqual(reopened.tables[0].views[0].options.filters, [{ ...filter, value: {
    dates: ['2024', '2025-02', '2026-12-31'], includeEmpty: true,
  } }]);
  assert.deepEqual(ids(projectSmartTable(reopened)), ['year', 'month', 'day_am', 'day_pm', 'blank']);
  const updated = apply(reopened, [
    { type: 'record:add', tableId, record: { id: 'new_year_day', values: { field_1: '新年组值', [fieldId]: '2024-02-01' } } },
    { type: 'record:add', tableId, record: { id: 'new_month_day', values: { field_1: '新月组值', [fieldId]: '2025-02-28' } } },
    { type: 'record:add', tableId, record: { id: 'new_outside_day', values: { field_1: '未选日期', [fieldId]: '2026-12-29' } } },
  ]);
  assert.deepEqual(ids(projectSmartTable(updated)), ['year', 'month', 'day_am', 'day_pm', 'blank', 'new_year_day', 'new_month_day']);
  const all = { ...filter, value: { all: true } };
  const allSaved = apply(reopened, [{ type: 'view:update', tableId, viewId, patch: { options: { filters: [all] } } }]);
  const allReopened = normalizeSmartDocument(JSON.parse(JSON.stringify(allSaved)));
  assert.deepEqual(allReopened.tables[0].views[0].options.filters, [all]);
  assert.deepEqual(ids(projectSmartTable(allReopened)), document.tables[0].records.map(record => record.id));
  for (const value of ['2024-00', '2025-02-29', '2024-02-01T00:00:00', '0000']) {
    assert.throws(() => normalizeSmartViewOptions({ filters: [{ ...filter, value: { dates: [value], includeEmpty: false } }] }, document.tables[0].fields), /日期/u);
  }
  assert.throws(() => normalizeSmartViewOptions({ conditionalFormats: [{ ...filter, id: 'format', color: '#000000' }] }, document.tables[0].fields), /运算符/u);
  assert.throws(() => normalizeSmartViewOptions({ filters: [{ ...filter, value: { dates: [], includeEmpty: false } }] }, document.tables[0].fields), /选择/u);
  const asText = apply(updated, [{ type: 'field:update', tableId, fieldId, patch: { type: 'text' } }]);
  assert.deepEqual(asText.tables[0].views[0].options.filters, []);
});

test('specified date hours and minutes keep matching after the field hides time', () => {
  const day = '2026-11-24';
  const document = fixture([
    ['nine_zero', day + 'T09:00:00'],
    ['nine_first', day + 'T09:01:01'],
    ['nine_last', day + 'T09:01:59'],
    ['nine_next', day + 'T09:02:00'],
    ['ten', day + 'T10:01:59'],
    ['another_day', '2026-11-25T09:01:59'],
    ['date_only', day],
    ['blank', null],
  ]);
  const rule = value => ({ fieldId, operator: 'dateValues', value: { dates: [value], includeEmpty: false } });
  const filter = rule(day + 'T09:01');
  const saved = apply(document, [
    { type: 'view:update', tableId, viewId, patch: { options: { filters: [filter] } } },
    { type: 'field:update', tableId, fieldId, patch: { dateFormat: { pattern: 'YYYY/MM/DD', showWeekday: false, showTime: false } } },
  ]);
  const reopened = normalizeSmartDocument(JSON.parse(JSON.stringify(saved)));
  assert.equal(reopened.tables[0].fields.find(field => field.id === fieldId).dateFormat.showTime, false);
  assert.deepEqual(reopened.tables[0].views[0].options.filters, [filter]);
  assert.deepEqual(ids(projectSmartTable(reopened)), ['nine_first', 'nine_last']);
  const rows = key => ids(projectSmartTable(reopened, { options: { filters: [rule(key)] } }));
  assert.deepEqual(rows(day + 'T09'), ['nine_zero', 'nine_first', 'nine_last', 'nine_next']);
  assert.deepEqual(rows(day), ['nine_zero', 'nine_first', 'nine_last', 'nine_next', 'ten', 'date_only']);
  assert.deepEqual(rows(day + 'T00:00'), ['date_only']);
  for (const value of [day + 'T24', day + 'T09:60', day + 'T9:01', day + 'T09:01:00', '2026-02-30T09']) {
    assert.throws(() => normalizeSmartViewOptions({ filters: [rule(value)] }, reopened.tables[0].fields), /日期/u);
  }
});
