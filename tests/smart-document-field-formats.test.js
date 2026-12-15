import test from 'node:test';
import assert from 'node:assert/strict';
import { applySmartDocumentOperations, normalizeSmartDocument, SMART_DOCUMENT_SCHEMA } from '../public/core/smart-document.js';
import { formatSmartValue, projectSmartTable } from '../public/core/smart-document-query.js';
import { controlValue, renderSmartBody } from '../public/smart-document-render.js';
import { parseSmartInput } from '../public/smart-document-editor-state.js';

const fixture = () => ({ version: 1, activeTableId: 't', tables: [{
  id: 't', title: '表格', fields: [
    { id: 'name', title: '记录', type: 'text' },
    { id: 'amount', title: '数值', type: 'number' },
    { id: 'date', title: '日期', type: 'date' },
  ], records: [
    { id: 'a', values: { name: '甲', amount: 1234.004, date: '2026-11-01' } },
    { id: 'b', values: { name: '乙', amount: 1234.001, date: '2026-10-31' } },
  ], views: [{ id: 'grid', title: '表格视图', type: 'grid', options: {} }],
}] });
const numberFormat = { decimalPlaces: 2, useGrouping: true };
const dateFormat = { pattern: 'YYYY年M月D日', showWeekday: true };
const configure = (doc, fieldId, patch) => applySmartDocumentOperations(doc, [{
  type: 'field:update', tableId: 't', fieldId, patch,
}]);

test('field formats persist as optional native settings without altering record data', () => {
  const original = fixture();
  const unchanged = normalizeSmartDocument(original);
  assert.equal('numberFormat' in unchanged.tables[0].fields[1], false);
  assert.equal('dateFormat' in unchanged.tables[0].fields[2], false);

  let doc = configure(original, 'amount', { numberFormat });
  doc = configure(doc, 'date', { dateFormat });
  const [table] = normalizeSmartDocument(JSON.parse(JSON.stringify(doc))).tables;
  assert.deepEqual(table.fields[1].numberFormat, numberFormat);
  assert.deepEqual(table.fields[2].dateFormat, dateFormat);
  assert.deepEqual(table.records, original.tables[0].records);
  assert.equal('numberFormat' in configure(doc, 'amount', { numberFormat: null }).tables[0].fields[1], false);
  assert.equal('dateFormat' in configure(doc, 'date', { type: 'text' }).tables[0].fields[2], false);

  const { properties } = SMART_DOCUMENT_SCHEMA.properties.tables.items.properties.fields.items;
  assert.equal(properties.numberFormat.properties.decimalPlaces.maximum, 9);
  assert.ok(properties.dateFormat.properties.pattern.enum.includes('MM/DD'));
});

test('field format validation rejects unsupported formats and unrelated field types', () => {
  const original = fixture();
  for (const options of [
    { decimalPlaces: -1, useGrouping: true }, { decimalPlaces: 10, useGrouping: true },
    { decimalPlaces: 2, useGrouping: 'true' }, { decimalPlaces: 2, useGrouping: true, strict: false },
  ]) assert.throws(() => configure(original, 'amount', { numberFormat: options }), /numberFormat/);
  for (const options of [{ pattern: 'DD/MM', showWeekday: false }, { pattern: 'MM/DD' }]) {
    assert.throws(() => configure(original, 'date', { dateFormat: options }), /dateFormat/);
  }
  assert.throws(() => configure(original, 'name', { numberFormat }), /numberFormat/);
  assert.throws(() => configure(original, 'amount', { dateFormat }), /dateFormat/);
});

test('number formatting keeps raw sorting, filters and totals', () => {
  const doc = configure(fixture(), 'amount', { numberFormat });
  const projected = projectSmartTable(doc, { options: { sorts: [{ fieldId: 'amount', direction: 'asc' }] } });
  const field = projected.fields[1];
  assert.deepEqual(projected.records.map(record => record.id), ['b', 'a']);
  assert.deepEqual(projected.records.map(record => formatSmartValue(field, record.values.amount)), ['1,234.00', '1,234.00']);
  assert.equal(formatSmartValue({ ...field, numberFormat: { decimalPlaces: 0, useGrouping: false } }, 1234.67), '1235');
  assert.equal(formatSmartValue({ ...field, numberFormat: { decimalPlaces: 9, useGrouping: true } }, -1234.5), '-1,234.500000000');
  assert.equal(projected.summary.amount.sum, 2468.005);
  const options = { filters: [{ fieldId: 'amount', operator: 'gt', value: 1234.002 }] };
  assert.deepEqual(projectSmartTable(doc, { options }).records.map(record => record.id), ['a']);
  assert.equal(projectSmartTable(doc, { search: '1,234.00' }).records.length, 2);
  assert.equal(projectSmartTable(doc, { search: '1234.004' }).records.length, 1);
});

test('date formats use the original calendar date with optional Chinese weekday', () => {
  const field = { type: 'date' };
  const date = '2026-11-01';
  const expected = [
    ['YYYY/MM/DD', '2026/11/01'], ['YYYY-MM-DD', date], ['YYYY年M月D日', '2026年11月1日'],
    ['YYYY年M月', '2026年11月'], ['MM/DD', '11/01'],
  ];
  assert.equal(formatSmartValue(field, date), date);
  for (const [pattern, formatted] of expected) {
    assert.equal(formatSmartValue({ ...field, dateFormat: { pattern, showWeekday: false } }, date), formatted);
    assert.equal(formatSmartValue({ ...field, dateFormat: { pattern, showWeekday: true } }, date), `${formatted} 星期日`);
  }
  assert.equal(formatSmartValue({ ...field, dateFormat }, null), '');
});

test('grid shows formatted records with raw editor values and retains a pending input', () => {
  let doc = configure(fixture(), 'amount', { numberFormat });
  doc = configure(doc, 'date', { dateFormat });
  const reader = renderSmartBody(doc, { preview: true }).html;
  assert.match(reader, /1,234\.00/);
  assert.match(reader, /2026年11月1日 星期日/);

  const editor = renderSmartBody(doc, { editable: true }).html;
  assert.match(editor, /class="sd-formatted-paint"[^>]*>1,234\.00/);
  assert.match(editor, /class="sd-formatted-paint"[^>]*>2026年11月1日 星期日/);
  assert.match(editor, /<input type="text"[^>]*value="1234\.004"/);
  assert.match(editor, /<input type="date"[^>]*value="2026-11-01"/);

  const pending = renderSmartBody(doc, { editable: true, pending: (table, record, field) => (
    record === 'a' && field === 'amount' ? { raw: 'invalid-number' } : null
  ) }).html;
  assert.match(pending, /value="invalid-number"/);
  assert.doesNotMatch(pending.match(/<tr data-record-row="a".*?<\/tr>/)[0], /1,234\.00/);
});

test('creation-date defaults use the actual Shanghai record date and leave previous rows intact', () => {
  const original = fixture();
  const configured = configure(original, 'date', { dateDefault: 'recordCreated' });
  assert.deepEqual(configured.tables[0].records, original.tables[0].records);
  const field = { id: 'creation', title: '添加日期', type: 'date', dateDefault: 'recordCreated' };
  const next = applySmartDocumentOperations(configured, [
    { type: 'field:add', tableId: 't', field },
    { type: 'record:add', tableId: 't', record: { id: 'inherited', values: { name: '新记录' } } },
    { type: 'record:add', tableId: 't', record: { id: 'explicit', values: { name: '指定日期', date: null, creation: '2026-11-24' } } },
  ], { now: '2026-11-21T16:01:00.000Z' });
  const [first, second, inherited, explicit] = next.tables[0].records;
  assert.equal(first.values.creation, null);
  assert.equal(second.values.creation, null);
  assert.equal(inherited.values.date, '2026-11-22T00:01:00');
  assert.equal(inherited.values.creation, '2026-11-22T00:01:00');
  assert.equal(inherited.createdAt, '2026-11-21T16:01:00.000Z');
  assert.equal(explicit.values.date, null);
  assert.equal(explicit.values.creation, '2026-11-24');
  assert.equal('dateDefault' in configure(next, 'date', { type: 'text' }).tables[0].fields[2], false);
  const fixed = configure(next, 'date', { dateDefault: null, defaultValue: '2026-11-26' });
  assert.equal('dateDefault' in fixed.tables[0].fields[2], false);
  assert.equal(normalizeSmartDocument(JSON.parse(JSON.stringify(next))).tables[0].fields[2].dateDefault, 'recordCreated');
});

test('creation-date default settings reject conflicting and unsupported modes', () => {
  assert.throws(() => configure(fixture(), 'date', { dateDefault: 'today' }), /dateDefault/);
  assert.throws(() => configure(fixture(), 'amount', { dateDefault: 'recordCreated' }), /dateDefault/);
  assert.throws(() => configure(fixture(), 'date', { dateDefault: 'recordCreated', defaultValue: '2026-11-26' }), /默认值/);
});

test('date time storage is canonical and field settings never change hidden time', () => {
  const original = fixture();
  original.tables[0].records[0].values.date = '2026-11-01T15:23';
  original.tables[0].records[1].values.date = '2026-10-31T08:42:19';
  let doc = configure(original, 'date', { dateFormat: { ...dateFormat, showTime: true } });
  let table = normalizeSmartDocument(JSON.parse(JSON.stringify(doc))).tables[0];
  assert.deepEqual(table.records.map(record => record.values.date), ['2026-11-01T15:23:00', '2026-10-31T08:42:19']);
  const field = table.fields[2];
  assert.equal(formatSmartValue(field, table.records[0].values.date), '2026年11月1日 星期日 15:23');
  assert.equal(formatSmartValue(field, '2026-11-01'), '2026年11月1日 星期日 00:00');
  assert.equal(parseSmartInput(field, '2026-11-01T09:12'), '2026-11-01T09:12:00');
  assert.equal(parseSmartInput(field, '2026-11-01 09:12:09'), '2026-11-01T09:12:09');
  assert.throws(() => parseSmartInput(field, '2026-11-01T24:00'), /有效日期/);
  assert.throws(() => parseSmartInput(field, '2026-02-30T09:12'), /有效日期/);
  assert.throws(() => parseSmartInput(field, '2026-11-01T09:12Z'), /有效日期/);
  assert.throws(() => configure(doc, 'date', { dateFormat: { ...dateFormat, showTime: 'true' } }), /showTime/);

  doc = configure(doc, 'date', { dateFormat: { ...dateFormat, showTime: false } });
  table = doc.tables[0];
  assert.equal(table.records[1].values.date, '2026-10-31T08:42:19');
  assert.equal(formatSmartValue(table.fields[2], table.records[1].values.date), '2026年10月31日 星期六');
  assert.match(renderSmartBody(doc, { editable: true }).html, /<input type="date"[^>]*value="2026-10-31"/);
});

test('date editors preserve seconds at the same minute and retain hidden time on date edits', () => {
  const existing = '2026-11-01T08:42:19';
  const read = (type, value, storedDateValue = existing) => controlValue({ type, value, dataset: { storedDateValue } });
  assert.equal(read('date', '2026-11-06'), '2026-11-06T08:42:19');
  assert.equal(read('date', ''), '');
  assert.equal(read('datetime-local', '2026-11-06T08:42'), '2026-11-06T08:42:19');
  assert.equal(read('datetime-local', '2026-11-06T08:43'), '2026-11-06T08:43');
  assert.equal(read('datetime-local', '2026-11-01T08:42:45'), '2026-11-01T08:42:45');
  assert.equal(read('datetime-local', '2026-11-01T00:00', '2026-11-01'), '2026-11-01');
});

test('Calendar and Gantt use local day boundaries for time-bearing dates', () => {
  const doc = fixture();
  const table = doc.tables[0];
  table.fields.push({ id: 'end', title: '结束日期', type: 'date' });
  table.records = [
    { id: 'a', values: { name: '跨月记录', date: '2026-10-31T23:40:05', end: '2026-11-02T00:05:19' } },
  ];
  const options = { titleFieldId: 'name', dateFieldId: 'date', startFieldId: 'date', endFieldId: 'end' };
  table.views.push({ id: 'calendar', type: 'calendar', title: '日历', options });
  table.views.push({ id: 'gantt', type: 'gantt', title: '甘特图', options });
  const calendar = renderSmartBody(doc, { viewId: 'calendar', month: '2026-11' }).html;
  const days = [...calendar.matchAll(/data-calendar-date="([^"]+)">([^]*?)<\/div>/g)]
    .filter(match => match[2].includes('data-record-id="a"')).map(match => match[1]);
  assert.deepEqual(days, ['2026-10-31', '2026-11-01', '2026-11-02']);
  const gantt = renderSmartBody(doc, { viewId: 'gantt' }).html;
  assert.match(gantt, /data-gantt-start value="2026-10-31"/);
  assert.match(gantt, /sd-gantt-bar[^>]*data-record-id="a"[^>]*title="2026-10-31 至 2026-11-02"/);
});
