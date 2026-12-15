import test from 'node:test';
import assert from 'node:assert/strict';
import { applySmartDocumentOperations as apply, createSmartDocument, normalizeSmartDocument, SMART_DOCUMENT_SCHEMA } from '../public/core/smart-document.js';
import { formatSmartValue, projectSmartTable } from '../public/core/smart-document-query.js';
import { evaluateSmartFormula, parseSmartFormula } from '../public/core/smart-document-formula.js';
import { inputMarkup, renderSmartBody } from '../public/smart-document-render.js';

const tableId = 'table_1';
const percent = { kind: 'percent', decimalPlaces: 2, showProgress: true };
const amount = { kind: 'currency', code: 'GBP', decimalPlaces: 3, useGrouping: true };
const field = (id, formula, formulaResultFormat) => ({ type: 'field:add', tableId, field: { id, title: id, type: 'formula', formula, formulaResultFormat } });
const pretty = (format, value) => formatSmartValue({ type: 'formula', formulaResultFormat: format }, value);
const date = (pattern, value) => pretty({ kind: 'date', pattern }, value);
const time = (pattern, value) => pretty({ kind: 'time', pattern }, value);

test('formula result formats persist while formulas, sort, filters and aggregates use raw values', () => {
  let doc = apply(createSmartDocument(), [
    { type: 'field:add', tableId, field: { id: 'source', title: '预算', type: 'number' } },
    field('total', '[source]', amount), field('double', '[total] * 2', null), field('completion', '[total] / 10', percent),
    ...[1234.5, 0, -3.125].map((source, index) => ({ type: 'record:add', tableId, record: { id: `row_${index}`, values: { source } } })),
  ]);
  doc = normalizeSmartDocument(JSON.parse(JSON.stringify(doc)));
  assert.deepEqual(doc.tables[0].fields.find(item => item.id === 'total').formulaResultFormat, amount);
  assert.deepEqual(doc.tables[0].fields.find(item => item.id === 'completion').formulaResultFormat, percent);
  const result = projectSmartTable(doc, { options: { sorts: [{ fieldId: 'total' }] } });
  assert.deepEqual(result.records.map(row => [row.values.total, row.values.double]), [[-3.125, -6.25], [0, 0], [1234.5, 2469]]);
  assert.equal(result.summary.total.sum, 1231.375);
  const selected = projectSmartTable(doc, { options: { filters: [{ fieldId: 'total', operator: 'eq', value: 0 }] } });
  assert.deepEqual(selected.records.map(row => row.id), ['row_1']);
  assert.equal(pretty(amount, -1234.5), '-£1,234.500');
  assert.equal(pretty({ kind: 'number', decimalPlaces: 2, useGrouping: true }, 1234.5), '1,234.50');
  assert.equal(pretty(percent, 0), '0.00%');
  assert.equal(pretty(percent, false), 'FALSE');
  assert.equal(formatSmartValue({ type: 'formula' }, true), 'TRUE');
  assert.equal(formatSmartValue({ type: 'formula' }, 'false'), 'false');
  assert.equal(formatSmartValue({ type: 'checkbox' }, false), '未勾选');
  assert.equal(pretty(amount, '1234.50'), '1234.50');
  assert.ok(SMART_DOCUMENT_SCHEMA.properties.tables.items.properties.fields.items.properties.formulaResultFormat);
});

test('date and time result formatting handles Excel serials and strict date or time values', () => {
  const timestamp = '2026-11-21T16:01:25.000Z';
  assert.deepEqual([
    'YYYY/MM/DD', 'YYYY-MM-DD', 'MM-DD', 'dddd', 'YYYY-MM-DD dddd', 'MM-DD dddd', 'YYYY/MM/DD HH:mm', 'YYYY/MM/DD HH:mm:ss',
  ].map(pattern => date(pattern, timestamp)), [
    '2026/11/22', '2026-11-22', '11-22', '星期日', '2026-11-22 星期日', '11-22 星期日', '2026/11/22 00:01', '2026/11/22 00:01:25',
  ]);
  assert.equal(date('YYYY/MM/DD HH:mm:ss', 46174.5), '2026/06/01 12:00:00');
  assert.equal(date('YYYY-MM-DD', 1), '1900-01-01');
  assert.equal(date('YYYY-MM-DD', 59), '1900-02-28');
  assert.equal(date('YYYY-MM-DD', 61), '1900-03-01');
  assert.equal(date('YYYY-MM-DD', 0), '1900-01-00');
  assert.equal(date('YYYY-MM-DD dddd', 0.15), '1900-01-00 星期六');
  assert.equal(date('YYYY/MM/DD HH:mm:ss', 0.5), '1900/01/00 12:00:00');
  assert.equal(date('YYYY-MM-DD dddd', 60), '1900-02-29 星期三');
  assert.equal(time('h:mm:ss AM/PM', '07:15:56'), '7:15:56 AM');
  assert.equal(time('h:mm AM/PM', 0.75), '6:00 PM');
  assert.equal(time('HH:mm', 0), '00:00');
  assert.equal(time('HH:mm:ss', timestamp), '00:01:25');
  assert.equal(time('HH:mm:ss', '2026-11-22T08:31'), '08:31:00');
  for (const value of ['46174', '11/1/22', '2026-02-30', 'Jan 2, 2026', 'text', '2026-11-21T12:61:00Z']) {
    assert.equal(date('YYYY/MM/DD', value), String(value));
    assert.equal(time('HH:mm', value), String(value));
  }
});

test('TEXT formats the spreadsheet zero day and leap-day label', () => {
  const read = source => evaluateSmartFormula(parseSmartFormula(source), () => null);
  assert.equal(read('TEXT(TIME(1,2,3)+0.1,"yyyy-mm-dd")'), '1900-01-00');
  assert.equal(read('TEXT(DATE(1900,2,28)+1,"yyyy-mm-dd")'), '1900-02-29');
  assert.equal(read('TEXT(0,"aaaa")&"|"&TEXT(60,"aaaa")'), '星期六|星期三');
  assert.equal(read('TEXT(0.5,"yyyy/mm/dd hh:mm:ss")'), '1900/01/00 12:00:00');
  assert.throws(() => read('TEXT(-1,"yyyy-mm-dd")'), /日期或时间/);
});

test('view filters compare formatted formula dates without losing the numeric serial path', () => {
  const doc = apply(createSmartDocument(), [
    { type:'field:add', tableId, field:{ id:'serial', title:'原值', type:'number' } },
    field('withDay', 'IF(ISBLANK([serial]),"",[serial])', { kind:'date', pattern:'YYYY-MM-DD' }),
    field('withTime', 'IF(ISBLANK([serial]),"",[serial])', { kind:'date', pattern:'YYYY/MM/DD HH:mm:ss' }),
    field('difference', '[withDay] - 46174', null),
    ...[46174.5, 46174.75, 46175, null].map((serial, index) => ({ type:'record:add', tableId, record:{ id:`r${index}`, values:{ serial } } })),
  ]);
  const filters = (fieldId, operator, value) => ({ filters:[{ fieldId, operator, ...(value !== undefined ? { value } : {}) }] });
  const rows = (...args) => projectSmartTable(doc, { options:filters(...args) }).records.map(row => row.id);
  assert.deepEqual(rows('withDay','eq','2026-06-01'), ['r0','r1']);
  assert.deepEqual(rows('withTime','gt','2026-06-01T12:00'), ['r1','r2']);
  assert.deepEqual(rows('withTime','eq','2026-06-01T18:00:00'), ['r1']);
  assert.deepEqual(rows('withTime','eq','2026-06-02T00:00:00'), ['r2']);
  assert.deepEqual(rows('withDay','eq',46174.5), ['r0']);
  assert.deepEqual(rows('withDay','gte','46174.75'), ['r1','r2']);
  assert.deepEqual(rows('withDay','contains','46174'), ['r0','r1']);
  assert.deepEqual(rows('withDay','in',['46174.5']), ['r0']);
  assert.deepEqual(rows('withDay','empty'), ['r3']);
  const sorted = projectSmartTable(doc, { options:{ sorts:[{ fieldId:'withDay', direction:'desc' }] } }).records;
  assert.deepEqual(sorted.map(row => row.id), ['r2','r1','r0','r3']);
  assert.deepEqual(sorted.slice(0,3).map(row => row.values.difference), [1,0.75,0.5]);
});

test('elapsed time formats preserve numeric day fractions while displaying hours beyond midnight', () => {
  const fraction = seconds => seconds / 86400;
  const duration = fraction(27 * 3600 + 5 * 60 + 7);
  const doc = normalizeSmartDocument(JSON.parse(JSON.stringify(apply(createSmartDocument(), [
    { type:'field:add', tableId, field:{ id:'serial', title:'时长原值', type:'number' } },
    field('elapsed', '[@serial]', { kind:'time', pattern:'[h]:mm:ss' }),
    field('totalHours', '[@elapsed]*24', null),
    ...[duration, -duration, 0].map((serial, index) => ({ type:'record:add', tableId, record:{ id:`r${index}`, values:{ serial } } })),
  ]))));
  const view = projectSmartTable(doc, { options:{ sorts:[{ fieldId:'elapsed', direction:'desc' }],
    filters:[{ fieldId:'elapsed', operator:'gte', value:0 }] } });
  assert.deepEqual(view.records.map(record => record.values.elapsed), [duration, 0]);
  assert.deepEqual(view.records.map(record => record.values.totalHours), [duration * 24, 0]);
  assert.equal(view.summary.elapsed.sum, duration);
  assert.equal(time('[h]:mm:ss', duration), '27:05:07');
  assert.equal(time('[h]:mm:ss', -duration), '-27:05:07');
  assert.equal(time('[h]:mm', duration), '27:05');
  assert.equal(time('[h]:mm', fraction(86399.6)), '24:00');
  assert.equal(time('[h]:mm:ss', 0), '0:00:00');
  assert.equal(time('[h]:mm:ss', fraction(-0.4)), '0:00:00');
  assert.equal(time('HH:mm:ss', duration), '03:05:07');
  assert.equal(time('[h]:mm:ss', '任意文字'), '任意文字');
});

test('TEXT accepts elapsed masks and a Chinese hour unit without coercing text', () => {
  const run = (formula, value) => evaluateSmartFormula(parseSmartFormula(formula), () => value);
  assert.equal(run('TEXT([@d],"[h]:mm:ss")', (32 * 3600 + 61) / 86400), '32:01:01');
  assert.equal(run('TEXT([@d],"[H]:MM")', -1.125), '-27:00');
  assert.equal(run('TEXT([@d],"[h]小时")', 1.125), '27小时');
  assert.equal(run('TEXT([@d],"[h]")', 0), '0');
  assert.equal(run('TEXT([@d],"[h]:mm:ss")', null), '');
  assert.throws(() => run('TEXT([@d],"[h]:mm")', '4:30'), /时长.*数值/u);
  assert.throws(() => run('TEXT([@d],"[h] AM/PM")', 1), /TEXT 不支持/u);
});

test('conditional formatting accepts calendar operands from EDATE and retains legacy text rules', () => {
  const source = apply(createSmartDocument(), [
    field('result', 'IF(ISBLANK([field_3]),"",EDATE([field_3],0))', { kind:'date', pattern:'YYYY-MM-DD' }),
    { type:'record:add', tableId, record:{ id:'yesterday', values:{ field_3:'2026-05-31' } } },
    { type:'record:add', tableId, record:{ id:'today', values:{ field_3:'2026-06-01' } } },
    { type:'record:add', tableId, record:{ id:'blank', values:{} } },
  ]);
  const doc = apply(source, [{ type:'view:update', tableId, viewId:'view_1', patch:{ options:{ conditionalFormats:[
    { id:'date', fieldId:'result', operator:'eq', value:'2026-06-01', color:'#ff0000', target:'row' },
    { id:'legacy', fieldId:'result', operator:'contains', value:'46173', color:'#0000ff', target:'row' },
  ] } } }]);
  const { html } = renderSmartBody(normalizeSmartDocument(JSON.parse(JSON.stringify(doc))));
  const row = id => new RegExp(`<tr[^>]*data-record-row="${id}"[^>]*>[\\s\\S]+?<\\/tr>`).exec(html)?.[0] ?? '';
  assert.match(row('today'), /#ff0000/);
  assert.match(row('yesterday'), /#0000ff/);
  assert.doesNotMatch(row('blank'), /#ff0000|#0000ff/);
});

test('progress only renders a numeric result and clamps decorative fill while preserving its label', () => {
  const config = { type: 'formula', title: '完成', formulaResultFormat: percent };
  assert.match(inputMarkup(config, 0), /<progress max="100" value="0"[^>]*>.*0\.00%/);
  assert.match(inputMarkup(config, 1.25), /<progress max="100" value="100"[^>]*>.*125\.00%/);
  assert.match(inputMarkup(config, -0.1), /<progress max="100" value="0"[^>]*>.*-10\.00%/);
  assert.doesNotMatch(inputMarkup(config, false), /<progress/);
});

test('one-place formula percentages round only their display and preserve the result after reopen', () => {
  const format = { ...percent, decimalPlaces: 1 };
  const doc = apply(createSmartDocument(), [
    field('rate', '1/6', format),
    field('scaled', '[@rate]*6', null),
    { type: 'record:add', tableId, record: { id: 'row', values: {} } },
  ]);
  const reopened = normalizeSmartDocument(JSON.parse(JSON.stringify(doc)));
  const { table, records } = projectSmartTable(reopened);
  const rate = table.fields.find(item => item.id === 'rate');
  assert.deepEqual(rate.formulaResultFormat, format);
  assert.equal(records[0].values.rate, 1/6);
  assert.equal(records[0].values.scaled, 1);
  assert.match(inputMarkup(rate, records[0].values.rate), /<progress[^>]*>.*16\.7%/u);
});

test('invalid formula formats fail atomically, and resetting format does not change the expression', () => {
  const doc = apply(createSmartDocument(), [field('result', '2', amount)]);
  const change = formulaResultFormat => ({ type: 'field:update', tableId, fieldId: 'result', patch: { formulaResultFormat } });
  for (const invalid of [
    { ...amount, code: 'CHF' }, { ...amount, decimalPlaces: 4 }, { ...percent, decimalPlaces: 3 },
    { ...percent, showProgress: 1 }, { kind: 'number', decimalPlaces: 3, useGrouping: true },
    { kind: 'date', pattern: 'any' }, { kind: 'time', pattern: 'HH' }, { kind: 'time', pattern: 'HH:mm', seconds: true },
  ]) assert.throws(() => apply(doc, [change(invalid)]), /formulaResultFormat|公式结果/);
  assert.throws(() => apply(doc, [{ ...change(amount), fieldId: 'field_1' }]), /公式/);
  const reset = apply(doc, [change(null)]).tables[0].fields.at(-1);
  assert.equal(reset.formula, '2');
  assert.equal(reset.formulaResultFormat, undefined);
  assert.equal(apply(doc, [{ ...change(null), patch: { type: 'text' } }]).tables[0].fields.at(-1).formulaResultFormat, undefined);
});
