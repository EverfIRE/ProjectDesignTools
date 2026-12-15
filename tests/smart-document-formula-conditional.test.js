import test from 'node:test';
import assert from 'node:assert/strict';
import { applySmartDocumentOperations, normalizeSmartDocument } from '../public/core/smart-document.js';
import { parseSmartFormula } from '../public/core/smart-document-formula.js';
import { formatSmartValue, projectSmartTable } from '../public/core/smart-document-query.js';
import { resolveSmartFormulaNames } from '../public/smart-document-formula-editor.js';

const field = (id, title, type, settings) => ({ id, title, type, ...settings });
const record = (id, values) => ({ id, values });
const table = (id, title, fields, records) => ({ id, title, fields, records, views: [{ id: 'grid', title: '表格', type: 'grid', options: {} }] });
const document = (...tables) => ({ version: 1, activeTableId: tables[0].id, tables });

function addFormula(doc, target, id, expression, format) {
  const formula = resolveSmartFormulaNames(expression, doc.tables, target.id);
  const settings = format ? { formula, formulaResultFormat: format } : { formula };
  target.fields.push(field(id, id, 'formula', settings));
  return formula;
}

test('COUNTA counts links in the current record for the WPS duplicate-customer formula', () => {
  const customers = table('customers', '客户信息', [
    field('name', '客户名称', 'text'),
    field('matches', '关联本表', 'recordLink', { recordLinkSettings: {
      tableId: 'customers', mode: 'automatic', multiple: true,
      rules: [{ targetFieldId: 'name', currentFieldId: 'name' }],
    } }),
  ], [record('a', { name: '甲' }), record('b', { name: '甲' }), record('c', { name: '乙' }), record('d', {})]);
  const doc = document(customers);
  addFormula(doc, customers, 'duplicate', '=IF(COUNTA([@关联本表])>1,"重复客户","")');
  addFormula(doc, customers, 'linkedRows', '=COUNTA([关联本表])');
  const read = state => projectSmartTable(state).records.map(({ values }) => [values.duplicate, values.linkedRows]);
  const saved = normalizeSmartDocument(JSON.parse(JSON.stringify(doc)));
  assert.deepEqual(read(saved), [['重复客户', 3], ['重复客户', 3], ['', 3], ['', 3]]);
  const renamed = applySmartDocumentOperations(saved, [
    { type: 'record:update', tableId: 'customers', recordId: 'b', values: { name: '丙' } },
  ]);
  assert.deepEqual(read(renamed), [['', 3], ['', 3], ['', 3], ['', 3]]);
});

test('MAXIFS finds a daily maximum in an entire calculated column on another table', () => {
  const daily = table('daily', '每日接单分析表', [field('day', '接单日期', 'date')], [
    record('one', { day: '2026-01-17' }), record('none', { day: '2026-01-18' }),
  ]);
  const orders = table('orders', '销售订单需求明细表', [
    field('day', '接单日期', 'date'), field('amount', '金额', 'number'),
    field('value', '订单金额', 'formula', { formula: 'IF([@amount]=0,"空白",[@amount])' }),
  ], [
    record('a', { day: '2026-01-17', amount: -10000 }),
    record('b', { day: '2026-01-17T00:00:00', amount: -20000 }),
    record('c', { day: '2026-01-17', amount: 0 }),
    record('d', { day: '2026-01-19', amount: 99999 }),
  ]);
  const doc = document(daily, orders);
  assert.equal(addFormula(doc, daily, 'maximum', '=MAXIFS(销售订单需求明细表![订单金额],销售订单需求明细表![接单日期],[@接单日期])/10000'),
    '=MAXIFS(orders![value],orders![day],[@day])/10000');
  assert.deepEqual(projectSmartTable(doc).records.map(item => item.values.maximum), [-1, 0]);
  const updated = applySmartDocumentOperations(doc, [{ type: 'record:update', tableId: 'orders', recordId: 'b', values: { amount: 30000 } }]);
  assert.deepEqual(projectSmartTable(updated).records.map(item => item.values.maximum), [3, 0]);
});

test('MAXIFS returns the latest payment date with its time and lets IF hide an unmatched zero', () => {
  const contracts = table('contracts', '项目合同', [field('code', '合同-编号', 'text')], [
    record('one', { code: '001' }), record('none', { code: '1' }), record('blank', { code: '002' }),
  ]);
  const payments = table('payments', '项目回款', [field('code', '合同-编号', 'text'), field('paidOn', '回款日期', 'date')], [
    record('late', { code: '001', paidOn: '2026-01-17T14:03:07' }),
    record('early', { code: '001', paidOn: '2026-01-17T08:03:07' }),
    record('blankDate', { code: '002', paidOn: null }),
  ]);
  const doc = document(contracts, payments);
  const max = 'MAXIFS(项目回款![回款日期],项目回款![合同-编号],[@合同-编号])';
  addFormula(doc, contracts, 'latest', `=IF(${max}=0,"",${max})`, { kind: 'date', pattern: 'YYYY/MM/DD HH:mm:ss' });
  const { records, fields } = projectSmartTable(doc);
  assert.deepEqual(records.map(item => formatSmartValue(fields.find(item => item.id === 'latest'), item.values.latest)),
    ['2026/01/17 14:03:07', '', '']);
  assert.ok(records.every(item => item.issues.length === 0));
});

test('SUMIFS includes the current payment and ignores view order, filtered rows and other contracts', () => {
  const payments = table('payments', '项目回款', [
    field('amount', '回款金额', 'currency'), field('code', '合同-编号', 'text'), field('index', '项目回款-项次', 'number'),
  ], [
    record('c', { amount: 30, code: '001', index: 3 }), record('a', { amount: 10, code: '001', index: 1 }),
    record('x', { amount: 200, code: '1', index: 2 }), record('b', { amount: 20, code: '001', index: 2 }),
    record('empty', { amount: null, code: '001', index: 2 }),
  ]);
  const doc = document(payments);
  assert.equal(addFormula(doc, payments, 'total', 'SUMIFS([回款金额],[合同-编号],[@合同-编号],[项目回款-项次],"<=" & [@项目回款-项次])'),
    'SUMIFS([#amount],[#code],[@code],[#index],"<=" & [@index])');
  addFormula(doc, payments, 'pos', 'SUMIFS([回款金额], [项目回款-项次], ">=2", [回款金额], "<40")');
  const { records } = projectSmartTable(doc, { options: {
    filters: [{ fieldId: 'index', operator: 'gte', value: 2 }, { fieldId: 'code', operator: 'eq', value: '001' }],
    sorts: [{ fieldId: 'index', direction: 'asc' }],
  } });
  assert.deepEqual(records.map(item => [item.id, item.values.total, item.values.pos]), [['b', 30, 50], ['empty', 30, 50], ['c', 60, 50]]);
});

test('SUMIF sums a separate column or the criteria column with WPS argument order', () => {
  const orders = table('orders', '生产订单', [field('code', '订单号', 'text')], [
    record('a', { code: 'GD01' }), record('b', { code: 'GD02' }), record('c', { code: 'GD03' }),
  ]);
  const logs = table('logs', '报工记录', [field('code', '订单号', 'text'), field('qty', '数量', 'number')], [
    record('l1', { code: 'GD01', qty: 5 }), record('l2', { code: 'GD01', qty: 7 }),
    record('l3', { code: 'GD02', qty: 13 }), record('l4', { code: 'GD02' }),
  ]);
  const doc = document(orders, logs);
  assert.equal(addFormula(doc, orders, 'total', 'SUMIF(报工记录![订单号],[@订单号],报工记录![数量])'),
    'SUMIF(logs![code],[@code],logs![qty])');
  addFormula(doc, orders, 'large', 'SUMIF(报工记录![数量],">=7")');
  addFormula(doc, orders, 'wildcard', 'SUMIF(报工记录![订单号],"GD0?",报工记录![数量])');
  addFormula(doc, orders, 'wrong', 'SUMIF(报工记录![订单号],[@订单号],[订单号])');
  const records = projectSmartTable(normalizeSmartDocument(JSON.parse(JSON.stringify(doc)))).records;
  assert.deepEqual(records.map(item => [item.values.total, item.values.large, item.values.wildcard]), [
    [12, 20, 25], [13, 20, 25], [0, 20, 25],
  ]);
  assert.match(records[0].issues.find(issue => issue.fieldId === 'wrong').message, /同一数据表/);
  assert.throws(() => parseSmartFormula('SUMIF([#code])'), /参数/);
  assert.throws(() => parseSmartFormula('SUMIF([#code], "GD01", [@qty])'), /整列/);
});

test('conditional averages support columns, current row ranges, wildcard criteria and empty results', () => {
  const logs = table('logs', '报工记录',
    [field('label', '工段', 'text'), field('qty', '数量', 'number'), field('lot', '批次', 'number')],
    [record('a', { label: 'A01', qty: 0, lot: 1 }), record('b', { label: 'A01', qty: 10, lot: 2 }),
      record('c', { label: 'A02', qty: 20, lot: 3 }), record('d', { label: 'A01', lot: 2 }),
      record('e', { label: 'B01', qty: 999, lot: 1 })]);
  const doc = document(logs);
  addFormula(doc, logs, 'perStage', 'AVERAGEIF([工段],[@工段],[数量])');
  addFormula(doc, logs, 'wildcard', 'AVERAGEIF([工段],"A*",[数量])');
  addFormula(doc, logs, 'positive', 'AVERAGEIF([数量],">0")');
  addFormula(doc, logs, 'filtered', 'AVERAGEIFS([数量],[工段],"A*",[批次],">=2")');
  addFormula(doc, logs, 'rowRange', 'AVERAGEIF([@[数量]:[批次]],">0")');
  addFormula(doc, logs, 'missing', 'IFERROR(AVERAGEIF([工段],"Z",[数量]),"无匹配")');
  const records = projectSmartTable(normalizeSmartDocument(JSON.parse(JSON.stringify(doc)))).records;
  assert.deepEqual(records.map(item => item.values.perStage), [5, 5, 20, 5, 999]);
  assert.deepEqual(records.map(item => item.values.rowRange), [1, 6, 11.5, 2, 500]);
  for (const { values } of records) {
    assert.equal(values.wildcard, 10);
    assert.equal(values.positive, 343);
    assert.equal(values.filtered, 15);
    assert.equal(values.missing, '无匹配');
  }
  assert.throws(() => parseSmartFormula('AVERAGEIFS([#qty], [#lot])'), /参数/);
});

test('conditional aggregates require range/condition pairs and reject same-size ranges from different tables', () => {
  assert.throws(() => parseSmartFormula('MAXIFS([#amount], [#code])'), /参数/);
  assert.throws(() => parseSmartFormula('SUMIFS([amount], [#code], 1)'), /整列/);
  assert.throws(() => parseSmartFormula('SUMIFS([#amount], [#code], [#code])'), /条件/);
  const data = table('data', '付款', [field('amount', '金额', 'number')], [record('a', { amount: 10 })]);
  const foreign = table('foreign', '合同', [field('code', '合同号', 'text')], [record('b', { code: '001' })]);
  const doc = document(data, foreign);
  addFormula(doc, data, 'wrong', 'SUMIFS([金额], 合同![合同号], "001")');
  addFormula(doc, data, 'right', 'SUMIFS(付款![金额], [金额], 10)');
  const [row] = projectSmartTable(doc).records;
  assert.equal(row.values.wrong, null);
  assert.match(row.issues.find(issue => issue.fieldId === 'wrong').message, /同一数据表/);
  assert.equal(row.values.right, 10);
});

test('COUNTIF and COUNTIFS count matching rows across the entire source table', () => {
  const totals = table('totals', '合同', [field('code', '合同编号', 'text'), field('day', '统计日期', 'date')], [
    record('one', { code: '001', day: '2026-01-17' }), record('none', { code: '003', day: '2026-01-17' }),
  ]);
  const payments = table('payments', '回款', [field('code', '合同编号', 'text'), field('day', '回款日期', 'date')], [
    record('a', { code: '001', day: '2026-01-17' }), record('b', { code: '001', day: '2026-01-17T08:03:07' }),
    record('c', { code: '1', day: '2026-01-17' }), record('blank', { code: '001', day: null }),
    record('late', { code: '001', day: '2026-01-18' }),
  ]);
  const doc = document(totals, payments);
  addFormula(doc, totals, 'count', 'COUNTIF(回款![合同编号],[@合同编号])');
  addFormula(doc, totals, 'recent', 'COUNTIFS(回款![合同编号],[@合同编号],回款![回款日期],">="&[@统计日期],回款![回款日期],"<"&DATE(2026,1,18))');
  assert.deepEqual(projectSmartTable(doc).records.map(({ values }) => [values.count, values.recent]), [[4, 2], [0, 0]]);
  const updated = applySmartDocumentOperations(doc, [{ type: 'record:update', tableId: 'payments', recordId: 'blank', values: { day: '2026-01-17' } }]);
  assert.deepEqual(projectSmartTable(updated).records.map(({ values }) => [values.count, values.recent]), [[4, 3], [0, 0]]);
  assert.throws(() => parseSmartFormula('COUNTIF([#code], "001", [#code], "002")'), /参数/);
  assert.throws(() => parseSmartFormula('COUNTIFS([#code], "001", [#day])'), /参数/);
  assert.throws(() => parseSmartFormula('COUNTIFS([@code], "001")'), /整列/);
  assert.throws(() => parseSmartFormula('COUNTIFS([#code], [#code])'), /单个值/);
  addFormula(doc, totals, 'wrong', 'COUNTIFS(回款![合同编号],[@合同编号],[统计日期],[@统计日期])');
  assert.match(projectSmartTable(doc).records[0].issues.find(issue => issue.fieldId === 'wrong').message, /同一数据表/);
});

test('ordered conditional formulas use pure numbering ordinals without changing string operators', () => {
  const sequence = (id, digits, prefix = '') => field(id, id, 'numbering', { numberingFormat: {
    mode: 'custom', parts: [...(prefix ? [{ type: 'text', value: prefix }] : []), { type: 'sequence', digits }],
  } });
  const source = table('numbers', '编号', [
    field('name', '名称', 'text'), field('ordinary', '数字文本', 'text'), field('limit', '条件', 'text'),
    field('simple', '内置编号', 'numbering', { numberingFormat: { mode: 'simple', digits: 6 } }),
    sequence('serial', 1), sequence('padded', 2), sequence('prefixed', 1, 'P-'),
  ], [record('first', { name: '甲', ordinary: '2', limit: '9x' }), record('second', { name: '乙', ordinary: '10', limit: '2' })]);
  const numbering = (first, second) => ({ last: second, assignments: { first, second } });
  source.numbering = { simple: numbering(999999, 1000000), serial: numbering(2, 10), padded: numbering(2, 10), prefixed: numbering(2, 10) };
  const doc = document(source);
  for (const id of ['simple', 'serial', 'ordinary', 'prefixed']) {
    addFormula(doc, source, `${id}_rank`, `COUNTIF([#${id}],"<="&[@${id}])`);
  }
  addFormula(doc, source, 'mixed', 'COUNTIF([#serial],"<="&[@limit])');
  addFormula(doc, source, 'scan', 'COUNTIFS([#serial],"<="&[@serial],[#serial],">0")');
  addFormula(doc, source, 'exact', 'COUNTIF([#padded],"02")&COUNTIF([#padded],"=2")&COUNTIF([#padded],"0?")&COUNTIF([#padded],"<>02")');
  const { records } = projectSmartTable(doc);
  assert.deepEqual(records.map(({ values }) => [values.simple, values.serial, values.padded, values.prefixed]), [
    ['999999', '2', '02', 'P-2'], ['1000000', '10', '10', 'P-10'],
  ]);
  assert.deepEqual(records.map(({ values }) => [values.simple_rank, values.serial_rank, values.ordinary_rank, values.prefixed_rank,
    values.mixed, values.scan, values.exact]), [[1, 1, 2, 2, 2, 1, '1011'], [2, 2, 1, 1, 1, 2, '1011']]);
});

test('MINIFS finds the earliest matching date and the lowest matching number, skipping blank values', () => {
  const orders = table('orders', '采购', [field('batch', '批次', 'text'), field('time', '日期', 'date'), field('amount', '金额', 'number')], [
    record('a', { batch: '1', time: '2026-01-17T14:03:07', amount: 10 }),
    record('b', { batch: '1', time: '2026-01-17T08:03:07', amount: -4 }),
    record('c', { batch: '2', time: '2026-01-17T06:00:00', amount: -10 }),
    record('empty', { batch: '1', time: null, amount: null }),
  ]);
  const doc = document(orders);
  addFormula(doc, orders, 'earliest', 'MINIFS([日期],[批次],[@批次])');
  addFormula(doc, orders, 'lowest', 'MINIFS([金额],[批次],[@批次])');
  assert.deepEqual(projectSmartTable(doc).records.map(({ values }) => [values.earliest, values.lowest]), [
    ['2026-01-17T08:03:07', -4], ['2026-01-17T08:03:07', -4], ['2026-01-17T06:00:00', -10], ['2026-01-17T08:03:07', -4],
  ]);
});

test('COUNTBLANK recognizes empty cells and empty formula results while preserving zero', () => {
  const tasks = table('tasks', '任务', [field('amount', '结果', 'number')], [
    record('a', { amount: 0 }), record('b', { amount: null }), record('c', { amount: 4 }),
  ]);
  const doc = document(tasks);
  addFormula(doc, tasks, 'display', 'IF([@结果]=0,"",[@结果])');
  addFormula(doc, tasks, 'emptyRow', 'COUNTBLANK([@结果])');
  addFormula(doc, tasks, 'emptyColumn', 'COUNTBLANK([#display])');
  assert.deepEqual(projectSmartTable(doc).records.map(({ values }) => [values.emptyRow, values.emptyColumn]), [[0, 2], [1, 2], [0, 2]]);
  assert.throws(() => parseSmartFormula('COUNTBLANK()'), /参数/);
});

test('COUNTIFS wildcard criteria also work over whole columns and keep literal escapes', () => {
  const tasks = table('tasks', '任务', [field('status', '状态', 'text')], [
    record('a', { status:'已完成审核' }), record('b', { status:'已完成' }), record('c', { status:'未完成' }),
    record('d', { status:'*' }), record('e', { status:'😀行' }), record('empty', { status:null }),
  ]);
  const doc = document(tasks);
  addFormula(doc, tasks, 'done', 'COUNTIFS([状态], "*"&"已完成"&"*")');
  addFormula(doc, tasks, 'literal', 'COUNTIF([状态], "~*")');
  addFormula(doc, tasks, 'one', 'COUNTIF([状态], "?行")');
  addFormula(doc, tasks, 'text', 'COUNTIF([状态], "*")');
  assert.ok(projectSmartTable(doc).records.every(({ values }) => values.done === 2 && values.literal === 1 && values.one === 1 && values.text === 5));
});

test('WPS horizontal row ranges use calculated cells, stable endpoint IDs and actual field order', () => {
  const tasks = table('tasks', "项目 'A'", [field('first', '上游', 'text'), field('middle', '审核', 'formula', {
    formula:'IF([@first]="已完成", "已完成审核", "待审核")',
  }), field('last', '下游', 'text')], [
    record('a', { first:'已完成', last:'已完成归档' }), record('b', { first:'未开始', last:null }),
  ]);
  const doc = document(tasks);
  const authored = `COUNTIFS('项目 ''A'''![@[上游]:[下游]],"*"&"已完成"&"*")`;
  assert.equal(addFormula(doc, tasks, 'hits', authored), 'COUNTIFS([@[first]:[last]],"*"&"已完成"&"*")');
  addFormula(doc, tasks, 'blank', 'COUNTBLANK([@[上游]:[下游]])');
  addFormula(doc, tasks, 'joined', 'TEXTJOIN("|",1,[@[上游]:[下游]])');
  const results = value => projectSmartTable(value).records.map(({ values }) => [values.hits,values.blank,values.joined]);
  assert.deepEqual(results(doc), [[3,0,'已完成|已完成审核|已完成归档'],[0,1,'未开始|待审核']]);
  const updated = applySmartDocumentOperations(doc, [
    { type:'table:update', tableId:'tasks', patch:{title:'项目改名'} },
    { type:'field:update', tableId:'tasks', fieldId:'last', patch:{title:'完成状态'} },
    { type:'record:update', tableId:'tasks', recordId:'b', values:{last:'已完成复核'} },
  ]);
  assert.deepEqual(results(updated), [[3,0,'已完成|已完成审核|已完成归档'],[1,0,'未开始|待审核|已完成复核']]);
  const moved = applySmartDocumentOperations(updated, [{type:'field:move',tableId:'tasks',fieldId:'middle',index:5}]);
  assert.deepEqual(results(moved), [[2,0,'已完成|已完成归档'],[1,0,'未开始|已完成复核']]);
  const removed = applySmartDocumentOperations(updated, [{type:'field:remove',tableId:'tasks',fieldId:'last'}]);
  assert.deepEqual(results(removed), [[null,null,null],[null,null,null]]);
  assert.match(removed.tables[0].fields.find(item => item.id === 'hits').formula, /^COUNTIFS\(#REF!,/);
  assert.throws(() => addFormula(doc,tasks,'invalid','COUNTIFS(外部表![@[上游]:[下游]],"*已完成*")'), /数据表/);
  assert.throws(() => addFormula(doc,tasks,'missing','COUNTIFS([@[上游]:[不再存在]],"*已完成*")'), /字段不存在/);
  assert.throws(() => applySmartDocumentOperations(updated, [{type:'field:update',tableId:'tasks',fieldId:'hits',patch:{formula:'COUNTIFS([@[first]:[hits]],"*已完成*")'}}]), /循环/);
});

function manyPayments() {
  return table('payments', '项目回款', [
    field('amount', '回款金额', 'number'), field('code', '合同-编号', 'text'), field('index', '项目回款-项次', 'number'),
  ], Array.from({ length: 5000 }, (_, index) =>
    record(`r${index}`, { amount: 1, code: index % 2 ? '001' : '1', index: 5000 - index })));
}

test('SUMIFS handles cumulative payments across all 5000 supported records', () => {
  const payments = manyPayments(), doc = normalizeSmartDocument(document(payments));
  addFormula(doc, doc.tables[0], 'total', 'SUMIFS([回款金额],[合同-编号],[@合同-编号],[项目回款-项次],"<=" & [@项目回款-项次])');
  const { records } = projectSmartTable(doc);
  assert.equal(records.length, 5000);
  assert.deepEqual(records.slice(0, 4).map(item => item.values.total), [2500, 2500, 2499, 2499]);
  assert.deepEqual(records.slice(-2).map(item => item.values.total), [1, 1]);
  assert.ok(records.every(item => item.issues.length === 0));
});

test('projection bounds cumulative scans and IFERROR cannot suppress the resource error', () => {
  const payments = manyPayments(), doc = document(payments);
  addFormula(doc, payments, 'total', 'IFERROR(SUMIFS([回款金额],[项目回款-项次],"<=" & [@项目回款-项次],[回款金额],">0"), 123)');
  const { records } = projectSmartTable(doc);
  assert.equal(records[0].values.total, 5000);
  assert.equal(records.at(-1).values.total, null);
  assert.match(records.at(-1).issues.find(issue => issue.fieldId === 'total').message, /计算超过限制/);
});

test('repeated multi-condition scans reuse the total for identical criteria', () => {
  const payments = manyPayments(), doc = document(payments);
  addFormula(doc, payments, 'total', 'SUMIFS([回款金额],[项目回款-项次],">2500",[项目回款-项次],"<=4000")');
  const { records } = projectSmartTable(doc);
  assert.equal(records[0].values.total, 1500);
  assert.equal(records.at(-1).values.total, 1500);
});
