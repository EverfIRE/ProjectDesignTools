import test from 'node:test';
import assert from 'node:assert/strict';
import { applySmartDocumentOperations as apply, createSmartDocument, normalizeSmartDocument } from '../public/core/smart-document.js';
import { formatSmartValue, projectSmartTable } from '../public/core/smart-document-query.js';
import { parseSmartInput } from '../public/smart-document-editor-state.js';
import { renderSmartBody } from '../public/smart-document-render.js';

const tableId = 'table_1';
const addField = field => ({ type: 'field:add', tableId, field });
const changeField = (fieldId, patch) => ({ type: 'field:update', tableId, fieldId, patch });

test('time patterns display twelve and twenty-four hour clocks without editing seconds', () => {
  let document = apply(createSmartDocument(), [
    addField({ id: 'clock', title: '时间', type: 'time' }),
    { type: 'record:add', tableId, record: { values: { clock: '00:04:59' } } },
  ]);
  const formats = [
    ['HH:mm', '00:04', '13:04'], ['HH:mm:ss', '00:04:59', '13:04:59'],
    ['hh:mm:ss AM/PM', '12:04:59 AM', '01:04:59 PM'], ['hh:mm AM/PM', '12:04 AM', '01:04 PM'],
  ];
  for (const [timeFormat, morning, afternoon] of formats) {
    document = apply(document, [changeField('clock', { timeFormat })]);
    const field = document.tables[0].fields.find(field => field.id === 'clock');
    assert.equal(formatSmartValue(field, document.tables[0].records[0].values.clock), morning);
    assert.equal(formatSmartValue(field, '13:04:59'), afternoon);
    assert.equal(document.tables[0].records[0].values.clock, '00:04:59');
  }
  assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(document))), document);
  assert.throws(() => apply(document, [changeField('clock', { timeFormat: 'unknown' })]), /时间格式/);
});

test('currency and percent display settings leave numerical values in sorting and JSON', () => {
  const document = apply(createSmartDocument(), [
    addField({ id: 'price', title: '金额', type: 'currency', currencyFormat: { code: 'USD', decimalPlaces: 1 } }),
    addField({ id: 'ratio', title: '完成比例', type: 'percent', percentPrecision: 2 }),
    { type: 'record:add', tableId, record: { id: 'first', values: { price: 1500.581, ratio: 0.235678 } } },
    { type: 'record:add', tableId, record: { id: 'second', values: { price: 19.05, ratio: 1.2 } } },
  ]);
  const view = projectSmartTable(document, { options: { sorts: [{ fieldId: 'price', direction: 'asc' }] } });
  assert.deepEqual(view.records.map(record => record.id), ['second', 'first']);
  assert.equal(view.records[1].values.price, 1500.581);
  assert.equal(formatSmartValue(view.fields.find(field => field.id === 'price'), -1500.581), '-$1,500.6');
  assert.equal(formatSmartValue(view.fields.find(field => field.id === 'ratio'), view.records[1].values.ratio), '23.57%');
  assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(document))), document);
  assert.throws(() => apply(document, [changeField('ratio', { percentPrecision: 5 })]), /0–4/);
  assert.throws(() => apply(document, [changeField('price', { currencyFormat: { code: 'XYZ', decimalPlaces: 1 } })]), /货币类型/);
});

test('standalone pound and yen settings keep the entered amount and use grouped display precision', () => {
  const source = apply(createSmartDocument(), [
    addField({ id: 'price', title: '金额', type: 'currency', currencyFormat: { code: 'GBP', decimalPlaces: 0 }, defaultValue: 1234.575 }),
    { type: 'record:add', tableId, record: { values: { price: -5678.793 } } },
    { type: 'record:add', tableId, record: {} },
  ]);
  const getPrice = document => document.tables[0].fields.find(field => field.id === 'price');
  assert.equal(formatSmartValue(getPrice(source), -5678.793), '-£5,679');
  const yen = apply(source, [changeField('price', { currencyFormat: { code: 'JPY', decimalPlaces: 2 } })]);
  const reopened = normalizeSmartDocument(JSON.parse(JSON.stringify(yen)));
  assert.equal(formatSmartValue(getPrice(reopened), -5678.793), '-¥5,678.79');
  assert.deepEqual(reopened.tables[0].records.map(record => record.values.price), [-5678.793, 1234.575]);
  const thousandths = apply(source, [changeField('price', { currencyFormat: { code: 'GBP', decimalPlaces: 3 } })]);
  assert.equal(formatSmartValue(getPrice(thousandths), -5678.793), '-£5,678.793');
  assert.deepEqual(thousandths.tables[0].records.map(record => record.values.price), [-5678.793, 1234.575]);
  assert.throws(() => apply(source, [changeField('price', { currencyFormat: { code: 'GBP', decimalPlaces: 4 } })]), /0–3/);
});

test('progress shows a bar for filled records including zero and understands percent input', () => {
  const field = { id: 'completion', title: '进度', type: 'progress' };
  assert.equal(parseSmartInput(field, '72.5%'), 72.5);
  assert.throws(() => parseSmartInput(field, '101%'), /0–100/);
  const document = apply(createSmartDocument(), [
    addField(field), { type: 'record:add', tableId, record: { values: { completion: 0 } } },
    { type: 'record:add', tableId, record: { values: { completion: 72.5 } } },
    { type: 'record:add', tableId, record: { values: {} } },
  ]);
  const { html } = renderSmartBody(document, { editable: false });
  assert.equal((html.match(/<progress\b/g) || []).length, 2);
  assert.match(html, /<progress[^>]+value="0"/);
  assert.match(html, /<progress[^>]+value="72.5"/);
});

test('progress bounds preserve raw percentage points and grandfather values when the range changes', () => {
  const field = { id: 'completion', title: '进度', type: 'progress' };
  const add = (id, completion) => ({ type: 'record:add', tableId, record: { id, values: { completion } } });
  const update = (recordId, completion) => ({ type: 'record:update', tableId, recordId, values: { completion } });
  const source = apply(createSmartDocument(), [addField(field), add('legacy', '72.5%')]);
  const ranged = apply(source, [changeField('completion', { progressRange: { min: -50, max: 250 } }),
    add('low', '-50%'), add('middle', '100%'), add('high', 250), add('blank', null)]);
  assert.deepEqual(normalizeSmartDocument(ranged).tables[0].records.map(row => row.values.completion), [72.5, -50, 100, 250, null]);
  assert.match(renderSmartBody(ranged, { editable: false }).html, /<progress[^>]+value="50"[^>]*><\/progress><span>100%/);
  assert.throws(() => apply(ranged, [add('outside', 250.01)]), /-50%.*250%/);
  assert.throws(() => apply(ranged, [changeField('completion', { defaultValue: -50.01 })]), /默认值.*-50%.*250%/);

  const narrowed = apply(ranged, [changeField('completion', { progressRange: { min: 20, max: 225 } })]);
  assert.equal(narrowed.tables[0].records.find(row => row.id === 'high').values.completion, 250);
  assert.equal(projectSmartTable(narrowed).records.find(row => row.id === 'high').issues.find(issue => issue.fieldId === 'completion').code, 'progressRange');
  assert.doesNotThrow(() => apply(narrowed, [update('high', '250%')]));
  assert.throws(() => apply(narrowed, [update('high', '251%')]), /20%.*225%/);
  assert.throws(() => apply(narrowed, [{ type: 'record:duplicate', tableId, recordId: 'high' }]), /20%.*225%/);
  const reset = apply(narrowed, [changeField('completion', { progressRange: null })]);
  assert.deepEqual(reset.tables[0].fields.at(-1).progressRange, { min: 0, max: 100 });
  assert.equal(reset.tables[0].records.find(row => row.id === 'high').values.completion, 250);
  assert.throws(() => apply(reset, [add('outside', 101)]), /0%.*100%/);
  const changed = apply(narrowed, [changeField('completion', { type: 'number' })]);
  assert.equal(changed.tables[0].fields.at(-1).progressRange, undefined);
  assert.deepEqual(changed.tables[0].records.map(row => row.values.completion), [72.5, -50, 100, 250, null]);
});

test('progress bounds require two ordered integer percentage points', () => {
  for (const progressRange of [{ min: 1 }, { min: 1.5, max: 9 }, { min: '1', max: 9 }, { min: 9, max: 9 }, { min: 9, max: 8 }]) {
    assert.throws(() => apply(createSmartDocument(), [addField({ id: 'completion', title: '进度', type: 'progress', progressRange })]), /进度数值范围/);
  }
  assert.throws(() => apply(createSmartDocument(), [addField({ id: 'amount', title: '数量', type: 'number', progressRange: { min: 0, max: 100 } })]), /进度字段/);
});

test('checkbox conversion preserves checked, unchecked, and unfilled values as distinct text values', () => {
  const document = apply(createSmartDocument(), [
    addField({ id: 'flag', title: '确认', type: 'checkbox', defaultValue: false }),
    ...[true, false, null].map(flag => ({ type: 'record:add', tableId, record: { values: { flag } } })),
  ]);
  const table = apply(document, [changeField('flag', { type: 'text' })]).tables[0];
  assert.equal(table.fields.at(-1).defaultValue, '0');
  assert.deepEqual(table.records.map(record => record.values.flag), ['1', '0', null]);
});
