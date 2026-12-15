import assert from 'node:assert/strict';
import test from 'node:test';
import { applySmartDocumentOperations, createSmartDocument, normalizeSmartDocument } from '../public/core/smart-document.js';
import { evaluateSmartFormula, parseSmartFormula } from '../public/core/smart-document-formula.js';
import { projectSmartTable } from '../public/core/smart-document-query.js';

const run = (formula, values = {}) => evaluateSmartFormula(parseSmartFormula(formula), id => values[id]);

test('TEXT zero-only mask uses a minimum integer width and returns ungrouped text', () => {
  for (const [formula, expected] of [
    ['TEXT(7,"000")', '007'], ['TEXT(12,"0000")', '0012'], ['TEXT(1234,"000")', '1234'],
    ['TEXT(0,"000")', '000'], ['TEXT(-7,"000")', '-007'], ['TEXT(1.5,"000")', '002'],
    ['TEXT(-1.5,"000")', '-002'], ['TEXT(1e21,"000")', '1000000000000000000000'],
  ]) assert.equal(run(formula), expected, formula);
});

test('TEXT formats the WPS natural-week integer label with literal Chinese text and parentheses', () => {
  assert.equal(run('YEAR([@day])&TEXT(WEEKNUM([@day],2),"年第0周(按自然周)")', { day:'2025-12-31' }), '2025年第53周(按自然周)');
  assert.equal(run('TEXT([@week],[@mask])', { week:2, mask:'第00周（按自然周）' }), '第02周（按自然周）');
  assert.equal(run('TEXT(0,"共0件")'), '共0件');
  assert.throws(() => parseSmartFormula('TEXT(7,"第0周0天")'), /TEXT.*格式/u);
  assert.throws(() => run('TEXT(7,[@mask])', { mask:'第0周\n' }), /TEXT.*格式/u);
});

test('TEXT keeps date and time formatting, accepts dynamic zero masks and enforces output limits', () => {
  assert.equal(run('TEXT([@amount],[@mask])', { amount: 9, mask: '0000' }), '0009');
  assert.equal(run('TEXT([@amount],"000")', { amount: null }), '');
  assert.equal(run('TEXT([@amount],"000")', { amount: '' }), '');
  for (const amount of ['9', false, Infinity]) {
    assert.equal(run('IFERROR(TEXT([@amount],"000"),"无效")', { amount }), '无效');
  }
  const maximumMask = '0'.repeat(32767);
  assert.equal(run('LEN(TEXT(1,[@mask]))', { mask: maximumMask }), maximumMask.length);
  assert.throws(() => run('TEXT(1,[@mask])', { mask: maximumMask + '0' }), /公式结果文本过长/u);
  assert.throws(() => run('TEXT(-1,[@mask])', { mask: maximumMask }), /公式结果文本过长/u);
  assert.equal(run('TEXT(DATE(2026,1,2),"YYMMDD")'), '260102');
  assert.equal(run('TEXT(TIME(12,0,0),"hh:mm:ss")'), '12:00:00');
  assert.throws(() => parseSmartFormula('TEXT(9,"0.00")'), /TEXT.*格式/u);
});

test('TEXT formats the WPS day-age label with one decimal and a literal day suffix', () => {
  const formula = 'TEXT([@days],"0.0天")';
  for (const [days, expected] of [[1.5, '1.5天'], [2, '2.0天'], [0, '0.0天'], [1234.56, '1234.6天'], [-1.5, '-1.5天'], [null, '']]) {
    assert.equal(run(formula, { days }), expected);
  }
  assert.equal(run('TEXT([@days],[@mask])', { days:0.5, mask:'0.0天' }), '0.5天');
  for (const days of ['1.5', false, Infinity]) {
    assert.equal(run(`IFERROR(${formula},"无效")`, { days }), '无效');
  }
  for (const mask of ['0.00', '0.0%', '0.00天', '0.0 天', '0.0日', '0.0天;0.0天']) {
    assert.throws(() => parseSmartFormula(`TEXT(1.5,${JSON.stringify(mask)})`), /TEXT.*格式/u);
  }
});

test('TEXT formats the WPS profit report by positive, negative and zero sections', () => {
  const formula = 'TEXT([@price]-[@cost],"盈利0.00元;亏本0.00元;持平")';
  for (const [price, cost, expected] of [
    [79.8, 50, '盈利29.80元'], [40.5, 70, '亏本29.50元'], [50, 50, '持平'],
    [5.125, 4, '盈利1.13元'], [4, 5.125, '亏本1.13元'],
  ]) assert.equal(run(formula, { price, cost }), expected);
  assert.equal(run('TEXT([@amount],[@mask])', { amount: -3, mask: '盈利;亏本;持平' }), '亏本');
  assert.equal(run('TEXT([@amount],"盈利0.00元;亏本0.00元;持平")', { amount: null }), '');
  assert.equal(run('IFERROR(TEXT([@amount],"盈利0.00元;亏本0.00元;持平"),"无效")', { amount: '坏数据' }), '无效');
  for (const mask of ['盈利0.00元;亏本0.00元', '盈利0.00元;亏本0.00元;持平;文本', '[红色]0.00元;亏本0.00元;持平']) {
    assert.throws(() => parseSmartFormula(`TEXT(0,${JSON.stringify(mask)})`), /TEXT.*格式/u);
  }
});

test('TEXT formats ratios as ungrouped two-decimal percentage text', () => {
  const formula = 'TEXT([@ratio],"0.00%")';
  for (const [ratio, expected] of [[0.4419, '44.19%'], [-0.2347, '-23.47%'], [0, '0.00%'], [12.5, '1250.00%']]) {
    assert.equal(run(formula, { ratio }), expected);
  }
  assert.equal(run('TEXT([@ratio],[@mask])', { ratio: 0.125, mask: '0.00%' }), '12.50%');
  assert.equal(run(formula, { ratio: null }), '');
  for (const ratio of ['0.125', false, Infinity]) {
    assert.equal(run(`IFERROR(${formula},"无效")`, { ratio }), '无效');
  }
  assert.match(run(formula, { ratio: Number.MAX_VALUE }), /^\d{311}\.00%$/u);
});

test('TEXT accepts integer percentage masks and formats only numeric ratios', () => {
  const literal = 'TEXT([@ratio],"0%")', dynamic = 'TEXT([@ratio],[@mask])';
  for (const [ratio, expected] of [[0.756, '76%'], [0.125, '13%'], [-0.125, '-13%'], [0, '0%'], [12.5, '1250%'], [null, '']]) {
    assert.equal(run(literal, { ratio }), expected);
    assert.equal(run(dynamic, { ratio, mask: '0%' }), expected);
  }
  for (const ratio of ['0.756', false, Infinity]) assert.equal(run(`IFERROR(${literal},"无效")`, { ratio }), '无效');
  assert.throws(() => parseSmartFormula('TEXT(0.756,"0.0%")'), /TEXT.*格式/u);
});

test('TEXT returns the WPS work-order percentage as text for downstream comparisons', () => {
  const tableId = 'table_1';
  const ratio = '1-COUNTIFS([#orderId],[@orderId],[#stock],"<0")/COUNTIFS([#orderId],[@orderId])';
  const field = (id, title, type, formula) => ({ type: 'field:add', tableId, field: { id, title, type, ...(formula ? { formula } : {}) } });
  const document = applySmartDocumentOperations(createSmartDocument(), [
    field('orderId', '工单', 'text'), field('stock', '库存', 'number'),
    field('rawRatio', '齐套率数值', 'formula', ratio),
    field('orderRatio', '工单齐套率', 'formula', `TEXT(${ratio},"0%")`),
    field('complete', '工单齐套判断', 'formula', 'IF([@orderRatio]="100%","是","否")'),
    ...[['甲', 5], ['甲', -3], ['乙', 2]].map(([orderId, stock], index) => ({
      type: 'record:add', tableId, record: { values: { field_1: String(index + 1), orderId, stock } },
    })),
  ]);
  const { records } = projectSmartTable(normalizeSmartDocument(JSON.parse(JSON.stringify(document))));
  assert.deepEqual(records.map(({ values }) => [values.stock, values.rawRatio, values.orderRatio, values.complete]), [
    [5, 0.5, '50%', '否'], [-3, 0.5, '50%', '否'], [2, 1, '100%', '是'],
  ]);
});

test('TEXT preserves a zero-padded group count as text through formula save and reopen', () => {
  const tableId = 'table_1';
  const formula = '[@team]&TEXT(COUNTIFS([#serial],"<="&[@serial],[#team],[@team]),"0000")';
  const document = applySmartDocumentOperations(createSmartDocument(), [
    { type: 'field:add', tableId, field: { id: 'serial', title: '编号', type: 'number' } },
    { type: 'field:add', tableId, field: { id: 'team', title: '分组', type: 'text' } },
    { type: 'field:add', tableId, field: { id: 'code', title: '组内编号', type: 'formula', formula } },
    ...[['甲', 1], ['乙', 2], ['甲', 4]].map(([team, serial]) => ({
      type: 'record:add', tableId, record: { values: { field_1: String(serial), team, serial } },
    })),
  ]);
  const reopened = normalizeSmartDocument(JSON.parse(JSON.stringify(document)));
  assert.equal(reopened.tables[0].fields.at(-1).formula, formula);
  const { records } = projectSmartTable(reopened);
  assert.deepEqual(records.map(record => record.values.code), ['甲0001', '乙0001', '甲0002']);
});
