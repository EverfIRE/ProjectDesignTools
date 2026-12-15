import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSmartDocument, applySmartDocumentOperations } from '../public/core/smart-document.js';
import { projectSmartTable } from '../public/core/smart-document-query.js';
import { createSmartFormulaArrayBudget, createSmartFormulaColumn, evaluateSmartFormula, parseSmartFormula } from '../public/core/smart-document-formula.js';
import { resolveSmartFormulaNames } from '../public/smart-document-formula-editor.js';

const view = [{ id: 'grid', title: '表格', type: 'grid', options: {} }];
const field = (id, type, extra = {}) => ({ id, title: id, type, ...extra });
const formula = (id, expression) => field(id, 'formula', { formula: expression });
const record = (id, values) => ({ id, values });
const fixture = () => ({
  version: 1, activeTableId: 'orders', tables: [
    { id: 'orders', title: '订单', views: view, fields: [
      field('sku', 'text'), field('amount', 'number'), formula('row', '[@amount] + [amount]'),
      formula('local', 'SUM([#amount])'), formula('total', 'SUM(stock![double])'),
      formula('price', 'IFNA(XLOOKUP([@sku], stock![sku], stock![amount]), \"缺货\")'),
    ], records: [record('one', { sku: '001', amount: 2 }), record('two', { sku: '004', amount: 3 })] },
    { id: 'stock', title: '商品', views: view, fields: [
      field('sku', 'text'), field('amount', 'number'), formula('double', '[amount] * 2'),
    ], records: [record('a', { sku: '001', amount: 5 }), record('b', { sku: '001', amount: 99 }), record('c', { sku: '003', amount: null })] },
  ],
});

test('whole-column references use full, calculated source tables and recompute after edits', () => {
  const doc = normalizeSmartDocument(fixture());
  const projection = projectSmartTable(doc, { tableId: 'orders', options: { filters: [{ fieldId: 'sku', operator: 'eq', value: '001' }] } });
  assert.deepEqual(projection.records.map(({ values }) => [values.row, values.local, values.total, values.price]), [[4, 5, 208, 5]]);
  const changed = applySmartDocumentOperations(doc, [{ type: 'record:update', tableId: 'stock', recordId: 'a', values: { amount: 8 } }]);
  assert.deepEqual(projectSmartTable(changed).records.map(({ values }) => [values.total, values.price]), [[214, 8], [214, '缺货']]);
  assert.equal(changed.tables[0].records[0].values.total, null);
});

const exactLookupColumns = {
  key: createSmartFormulaColumn(['001', 1, '001', '003']),
  value: createSmartFormulaColumn([5, 7, 99, null]),
};
const calculateExactLookup = source => evaluateSmartFormula(parseSmartFormula(source), () => null,
  (_tableId, id) => exactLookupColumns[id]);

test('XLOOKUP exact search takes the first or last repeated key without mixing text and numbers', () => {
  assert.equal(calculateExactLookup('XLOOKUP("001",[#key],[#value],,, -1)'), 99);
  assert.equal(calculateExactLookup('XLOOKUP("001",[#key],[#value],,0,1)'), 5);
  assert.equal(calculateExactLookup('XLOOKUP("001",[#key],[#value],,0)'), 5);
  assert.equal(calculateExactLookup('XLOOKUP(1,[#key],[#value],,, -1)'), 7);
});

test('XLOOKUP advanced search modes return the exact or nearest candidate in sorted direction', () => {
  for (const [expression, expected] of [
    ['XLOOKUP(4,{1,3,5},{10,30,50},"M",1,2)', 50],
    ['XLOOKUP(4,{5,3,1},{50,30,10},"M",-1,-2)', 30],
    ['XLOOKUP(3,{1,3,3,5},{10,30,31,50},"M",0,2)', 30],
    ['XLOOKUP(3,{5,3,3,1},{50,30,31,10},"M",0,-2)', 31],
    ['XLOOKUP(4,{5,3,3,1},{50,30,31,10},"M",-1,-2)', 30],
    ['XLOOKUP(3,{1,3},{10,30},1/0,0,2)', 30],
    ['IFNA(XLOOKUP(4,{1,3},{10,30},,1,2),"NA")', 'NA'],
    ['IFERROR(XLOOKUP("a*",{"ab","ac"},{1,2},"M",2,2),"ERR")', 'ERR'],
  ]) assert.equal(calculateExactLookup(expression), expected, expression);
});

test('XLOOKUP accepts WPS single-column array constants and case-insensitive exact text', () => {
  for (const [expression, expected] of [
    ['XLOOKUP(4,{1;3;5},{10;30;50},"M",-1)', 30],
    ['XLOOKUP(3,{1;3;3;5},{10;30;31;50},"M",0,-1)', 31],
    ['XLOOKUP("a*?",{"ab";"acb";"z"},{"one";"two";"three"},"M",2,-1)', 'two'],
    ['XLOOKUP("A",{"a";"A"},{1;2},"M")', 1],
    ['XLOOKUP("a",{"a";"A"},{1;2},"M",0,-1)', 2],
    ['XLOOKUP(3,{"3";3},{1;2},"M")', 2],
    ['XLOOKUP("a~*",{"abc";"a*"},{1;2},"M",2)', 2],
    ['XLOOKUP(TRUE,{FALSE;TRUE},{1;2},"M")', 2],
    ['INDEX({10;20;30}+1,2,1)', 21],
    ['INDEX({10,20,30}+1,1,2)', 21],
  ]) assert.equal(calculateExactLookup(expression), expected, expression);
  assert.throws(() => parseSmartFormula('SUM({1;2,3})'), /公式数组/u);
  assert.throws(() => parseSmartFormula('SUM({1;2}+{1,2})'), /公式数组/u);
});

test('XLOOKUP binary search stays within a shared projection work limit on sorted source data', () => {
  const keys = createSmartFormulaColumn(Array.from({ length: 5000 }, (_, index) => index * 2));
  const formula = parseSmartFormula('XLOOKUP([@key],[#keys],[#keys],,-1,2)');
  const budget = createSmartFormulaArrayBudget(5000);
  for (let index = 0; index < 220; index++) {
    const key = (index * 41) % 9999;
    assert.equal(evaluateSmartFormula(formula, () => key, () => keys, undefined, budget), key - key % 2);
  }
});

test('XLOOKUP matches numeric ordinals and padded text in direct sequence-only columns after reopen', () => {
  const tableId = 'sales';
  const sequence = (digits, ...parts) => ({
    numberingFormat: { mode: 'custom', parts: [...parts, { type: 'sequence', digits }] },
  });
  const doc = normalizeSmartDocument({ version: 1, activeTableId: tableId, tables: [{
    id: tableId, title: '订单', views: view, fields: [
      field('name', 'text'), field('amount', 'number'), field('serial', 'numbering'),
      field('sequence', 'numbering', sequence(2)), field('prefixed', 'numbering', sequence(2, { type: 'text', value: 'P-' })),
      formula('previous', 'XLOOKUP([@serial]-1,[#serial],[#amount],0)'),
      formula('reverse', 'XLOOKUP(2,[#sequence],[#amount],0,0,-1)'),
      formula('text', 'XLOOKUP("000002",[#serial],[#amount],0)'),
      formula('plainText', 'XLOOKUP("2",[#serial],[#amount],0)'),
      formula('prefixedNumber', 'XLOOKUP(2,[#prefixed],[#amount],0)'),
      formula('prefixedText', 'XLOOKUP("P-02",[#prefixed],[#amount],0)'),
      formula('concatenated', 'XLOOKUP(2,[#sequence]&"",[#amount],0)'),
      formula('returned', 'XLOOKUP(2,[#serial],[#serial],0)'),
    ], records: [100, 125, 100].map((amount, index) => record(`r${index + 1}`, { name: `第${index + 1}月`, amount })),
  }] });
  const reopened = normalizeSmartDocument(JSON.parse(JSON.stringify(doc)));
  const values = projectSmartTable(reopened).records.map(record => record.values);
  assert.deepEqual(values.map(({ previous }) => previous), [0, 100, 125]);
  for (const entry of values) {
    const { reverse, text, plainText, prefixedNumber, prefixedText, concatenated, returned } = entry;
    assert.deepEqual([reverse, text, plainText, prefixedNumber, prefixedText, concatenated, returned],
      [125, 125, 0, 0, 125, 0, '000002']);
  }
});

test('bracketed table and field names preserve literals and local names, and reject ambiguous splits', () => {
  const tables = [
    { id:'main', title:'主表', fields:[{ id:'local', title:'来源!价格' }] },
    { id:'source', title:'来源', fields:[{ id:'price', title:'价格' }, { id:'total', title:'价格!含税' }] },
    { id:'tax', title:'来源!价格', fields:[{ id:'total', title:'含税' }] },
  ];
  const resolve = source => resolveSmartFormulaNames(source, tables, 'main');
  assert.equal(resolve('=CONCAT([@来源!价格],"[来源!价格]",SUM(来源![价格]))'),
    '=CONCAT([@local],"[来源!价格]",SUM(source![price]))');
  assert.throws(() => resolve('=SUM([来源!价格!含税])'), /跨表引用.*歧义/u);
  assert.equal(resolve('=SUM(\'来源!价格\'![含税])'), '=SUM(tax![total])');
});

test('XLOOKUP omitted fallbacks return #N/A and explicit fallbacks are lazy', () => {
  assert.equal(calculateExactLookup('IFNA(XLOOKUP("004",[#key],[#value],,, -1),"缺货")'), '缺货');
  assert.equal(calculateExactLookup('XLOOKUP("004",[#key],[#value],"",0,-1)'), '');
  assert.equal(calculateExactLookup('XLOOKUP("004",[#key],[#value],0,0,-1)'), 0);
  assert.equal(calculateExactLookup('XLOOKUP("001",[#key],[#value],1/0,0,-1)'), 99);
  assert.equal(calculateExactLookup('XLOOKUP("003",[#key],[#value],1/0,0,-1)'), null);
  assert.throws(() => calculateExactLookup('XLOOKUP("004",[#key],[#value],1/0,0,-1)'), /除以零/);
});

test('XLOOKUP picks the nearest lower or higher value and honors search direction for duplicates', () => {
  const columns = {
    key: createSmartFormulaColumn([800, 0, '300', null, 300, 300, 1000]),
    value: createSmartFormulaColumn(['适中', '告急', '文本', '空白', '偏少', '备选', '偏多']),
  };
  const lookup = source => evaluateSmartFormula(parseSmartFormula(source), () => null, (_tableId, id) => columns[id]);
  for (const [source, expected] of [
    ['XLOOKUP(200,[#key],[#value],,-1)', '告急'],
    ['XLOOKUP(500,[#key],[#value],,-1)', '偏少'],
    ['XLOOKUP(500,[#key],[#value],,-1,-1)', '备选'],
    ['XLOOKUP(200,[#key],[#value],,1)', '偏少'],
    ['XLOOKUP(200,[#key],[#value],,1,-1)', '备选'],
    ['XLOOKUP(300,[#key],[#value],1/0,1,-1)', '备选'],
    ['XLOOKUP("300",[#key],[#value],,-1)', '文本'],
    ['XLOOKUP(500,[#key],[#value],,1)', '适中'],
    ['XLOOKUP(-1,[#key],[#value],"缺少",-1)', '缺少'],
    ['IFNA(XLOOKUP(1100,[#key],[#value],,1),"缺少")', '缺少'],
  ]) assert.equal(lookup(source), expected, source);
});

test('XLOOKUP wildcard matching uses the whole text and respects source record order', () => {
  const columns = {
    key: createSmartFormulaColumn(['蓝色外套', '红色连衣裙', '红色T恤', 'A*?~', '型😀号', '前型😀号后', 123, '123', 'ITEM\nX', '其他A*?~']),
    value: createSmartFormulaColumn([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]),
  };
  const lookup = (source, budget) => evaluateSmartFormula(parseSmartFormula(source), () => null,
    (_tableId, id) => columns[id], undefined, budget);
  for (const [source, expected] of [
    ['XLOOKUP("*红色*",[#key],[#value],1/0,2)', 2],
    ['XLOOKUP("*红色*",[#key],[#value],,2,-1)', 3],
    ['XLOOKUP("A~*~?~~",[#key],[#value],,2,-1)', 4],
    ['XLOOKUP("型?号",[#key],[#value],,2,-1)', 5],
    ['XLOOKUP("item?x",[#key],[#value],,2)', 9],
    ['XLOOKUP("12?",[#key],[#value],,2)', 8],
    ['XLOOKUP(123,[#key],[#value],,2)', 7],
    ['XLOOKUP("红色",[#key],[#value],"缺少",2)', '缺少'],
    ['XLOOKUP("红色*",[#key],[#value],"缺少",0)', '缺少'],
    ['IFNA(XLOOKUP("缺*",[#key],[#value],,2),"缺少")', '缺少'],
  ]) assert.equal(lookup(source), expected, source);
  assert.throws(() => lookup('XLOOKUP("没有*",[#key],[#value],,2)', createSmartFormulaArrayBudget(10)),
    /数组计算超过限制/u);
});

test('XLOOKUP wildcard reuses repeated matches and misses within the same source range', () => {
  const source = createSmartFormulaColumn([...Array(100).fill('蓝色外套'), '红色T恤']);
  const expression = parseSmartFormula('XLOOKUP([@term],[#name],[#name],"无",2)');
  const budget = createSmartFormulaArrayBudget(4_000);
  for (let index = 0; index < 100; index++) {
    assert.equal(evaluateSmartFormula(expression, () => '*红色*', () => source, undefined, budget), '红色T恤');
    assert.equal(evaluateSmartFormula(expression, () => '*黑色*', () => source, undefined, budget), '无');
  }
});

test('XLOOKUP rejects unsupported modes and requires its first three arguments', () => {
  for (const mode of [-2, 3]) {
    assert.throws(() => calculateExactLookup(`XLOOKUP("001",[#key],[#value],,${mode})`), /XLOOKUP.*匹配模式/);
  }
  for (const mode of [0, -3, 3]) {
    assert.throws(() => calculateExactLookup(`XLOOKUP("001",[#key],[#value],,0,${mode})`), /XLOOKUP.*搜索模式/);
  }
  assert.throws(() => parseSmartFormula('XLOOKUP("001",,[#value],,, -1)'), /公式表达式/);
  assert.throws(() => parseSmartFormula('XLOOKUP("001",[#key],[#value],,0,1,9)'), /公式参数数量/);
});

test('XLOOKUP concatenates search and return columns and keeps plain returns typed', () => {
  const rowAxis = {};
  const columns = {
    order: createSmartFormulaColumn(['001', '002', '001'], { rowAxis }),
    cycle: createSmartFormulaColumn([1, 1, 1], { rowAxis }),
    amount: createSmartFormulaColumn(['0005', null, 99], { rowAxis }),
  };
  const calculate = source => evaluateSmartFormula(parseSmartFormula(source), () => null, (_tableId, id) => columns[id]);
  assert.equal(calculate('XLOOKUP("001"&1,[#order]&1,[#amount])'), '0005');
  assert.equal(calculate('XLOOKUP("001"&1,[#order]&[#cycle],[#amount],,,-1)'), 99);
  assert.equal(calculate('XLOOKUP(1&"002",1&[#order],[#amount],1/0)'), null);
  assert.equal(calculate('XLOOKUP("001"&1,[#order]&1,[#amount]&1)'), '00051');
  assert.equal(calculate('XLOOKUP("001",[#order],[#amount]&"",,,-1)'), '99');
  assert.equal(calculate('XLOOKUP("002",[#order],[#amount]&"","没找到")'), '');
  assert.throws(() => calculate('XLOOKUP("001",[#order],[#amount]+1)'), /整列引用/);
  assert.throws(() => calculate('[#order]&1'), /整列引用/);
  assert.throws(() => calculate('XLOOKUP(1,[#cycle]+1,[#amount])'), /整列引用/);
});

test('XLOOKUP concatenated ranges check their row axes and share the array work budget', () => {
  const rowAxis = {};
  const columns = {
    order: createSmartFormulaColumn(['001', '002', '001'], { rowAxis }),
    amount: createSmartFormulaColumn([5, 9, 99], { rowAxis }),
    foreign: createSmartFormulaColumn([5, 9, 99], { rowAxis: {} }),
  };
  const runLookup = (source, budget) => evaluateSmartFormula(parseSmartFormula(source), () => null,
    (_tableId, id) => columns[id], undefined, budget);
  assert.throws(() => runLookup('XLOOKUP("0011",[#order]&1,[#foreign])'), /XLOOKUP.*同一数据表/);
  assert.throws(() => runLookup('XLOOKUP("001",[#order],[#foreign]&"")'), /XLOOKUP.*同一数据表/);
  assert.throws(() => runLookup('XLOOKUP("0015",[#order]&[#foreign],[#amount])'), /XLOOKUP.*同一数据表/);
  const budget = createSmartFormulaArrayBudget(15);
  assert.equal(runLookup('XLOOKUP("0011",[#order]&1,[#amount])', budget), 5);
  assert.throws(() => runLookup('IFERROR(XLOOKUP("0012",[#order]&2,[#amount]),0)', budget), /数组计算超过限制/);
  assert.equal(runLookup('XLOOKUP("001",[#order],[#amount])', budget), 5);
});

test('XLOOKUP only reuses row-independent concatenated ranges within a projection', () => {
  const rowAxis = {};
  const columns = {
    order: createSmartFormulaColumn(['001', '002', '003'], { rowAxis }),
    amount: createSmartFormulaColumn([5, 9, 0], { rowAxis }),
  };
  const evaluate = (parsed, key, suffix, budget) => evaluateSmartFormula(parsed, id => ({ key, suffix })[id],
    (_tableId, id) => columns[id], undefined, budget);
  const stable = parseSmartFormula('XLOOKUP([@key]&"",[#order]&"",[#amount]&"","")');
  const budget = createSmartFormulaArrayBudget(24);
  assert.equal(evaluate(stable, '001', '', budget), '5');
  assert.equal(evaluate(stable, '002', '', budget), '9');
  assert.equal(evaluate(stable, '003', '', budget), '0');
  assert.equal(evaluate(stable, '009', '', budget), '');
  const varying = parseSmartFormula('XLOOKUP([@key]&[@suffix],[#order]&[@suffix],[#amount]&[@suffix],"")');
  const varyingBudget = createSmartFormulaArrayBudget(300);
  assert.equal(evaluate(varying, '001', 'A', varyingBudget), '5A');
  assert.equal(evaluate(varying, '002', 'B', varyingBudget), '9B');
});

test('cross-table references guard missing sources, cycles, and scalar use of arrays', () => {
  const doc = fixture();
  doc.tables[0].fields.push(formula('bad', 'stock![amount] + 1'), formula('spill', '[#amount]'));
  const [one] = projectSmartTable(doc).records;
  assert.equal(one.values.bad, null);
  assert.equal(one.values.spill, null);
  assert.match(one.issues.find(issue => issue.fieldId === 'bad').message, /整列/);
  assert.match(one.issues.find(issue => issue.fieldId === 'spill').message, /整列/);
  const missing = fixture(); missing.tables[0].fields[4].formula = 'MAX(stock![missing])';
  assert.throws(() => normalizeSmartDocument(missing), /公式.*字段不存在/);
  const cyclic = fixture(); cyclic.tables[1].fields[2].formula = 'MAX(orders![total])';
  assert.throws(() => normalizeSmartDocument(cyclic), /循环引用/);
  const removed = applySmartDocumentOperations(fixture(), [{ type: 'field:remove', tableId: 'stock', fieldId: 'double' }]);
  assert.ok(removed.tables[0].fields.some(field => field.formula?.includes('#REF!')));
  assert.ok(projectSmartTable(removed).records[0].issues.some(issue => /引用已失效/.test(issue.message)));
});

test('named references leave string literals intact, and stored references survive a source rename', () => {
  const doc = fixture();
  doc.tables[0].fields[1].title = '金额';
  doc.tables[1].title = "供应商's 库存";
  doc.tables[1].fields[1].title = '单价';
  const authored = "SUM([金额]) + [@金额] + SUM('供应商''s 库存'![单价]) + LEN(\"商品![金额]\")";
  const resolved = resolveSmartFormulaNames(authored, doc.tables, 'orders');
  assert.equal(resolved, 'SUM([#amount]) + [@amount] + SUM(stock![amount]) + LEN("商品![金额]")');
  doc.tables[0].fields.push(formula('named', resolved),
    formula('count', 'COUNT(stock![amount]) + COUNTA(stock![sku])'));
  doc.tables[1].title = '供应库存';
  doc.tables[1].fields[1].title = '结算价';
  const [row] = projectSmartTable(doc).records;
  assert.equal(row.values.named, 5 + 2 + 104 + '商品![金额]'.length);
  assert.equal(row.values.count, 5);
});

test('WPS grouped ranking uses filtered unique scores and the full source rows', () => {
  const doc = fixture();
  const table = doc.tables[0];
  table.fields = [field('exam', 'text', { title: '考试场次' }), field('score', 'number', { title: '分数' })];
  const written = 'COUNTA(UNIQUE(FILTER([分数],([考试场次]=[@考试场次])*([分数]>=[@分数]),"")))';
  table.fields.push(formula('rank', resolveSmartFormulaNames(written, doc.tables, table.id)));
  table.records = [record('one', { exam: '春季', score: 100 }), record('two', { exam: '春季', score: 90 }),
    record('three', { exam: '春季', score: 90 }), record('four', { exam: '春季', score: 0 }),
    record('five', { exam: '秋季', score: 80 }), record('six', { exam: '秋季', score: 70 })];
  const normalized = normalizeSmartDocument(doc);
  const visible = projectSmartTable(normalized, { options: {
    filters: [{ fieldId: 'score', operator: 'lt', value: 100 }],
    sorts: [{ fieldId: 'score', direction: 'asc' }],
  } });
  assert.deepEqual(Object.fromEntries(visible.records.map(row => [row.id, row.values.rank])), {
    two: 2, three: 2, four: 3, five: 1, six: 2,
  });
  assert.equal(visible.records.some(row => row.id === 'one'), false);
  assert.ok(normalized.tables[0].records.every(row => row.values.rank === null));
});

test('WPS monthly FILTER and INDEX formulas project four 5,000-record lists and recalculate after a source edit', () => {
  const orders = { id:'orders', title:'订单数据', views:view, fields:[
    field('code', 'numbering', { title:'编号' }), field('month', 'number', { title:'月' }),
  ], records:Array.from({ length:5000 }, (_, index) => record(`o${index}`, { month:index % 4 + 1 })) };
  const report = { id:'report', title:'筛选模型', views:view, fields:[field('row', 'number', { title:'行号' })],
    records:Array.from({ length:5000 }, (_, index) => record(`r${index}`, { row:index + 1 })) };
  const source = { version:1, activeTableId:report.id, tables:[report, orders] };
  const formulaIds = [1, 2, 3, 4].map(month => {
    const id = `month${month}`;
    const authored = `=IFERROR(INDEX(FILTER(订单数据![编号],订单数据![月]=${month}),[@行号]),"")`;
    report.fields.push(formula(id, resolveSmartFormulaNames(authored, source.tables, report.id)));
    return id;
  });
  const doc = normalizeSmartDocument(source);
  function project(value) {
    const { records } = projectSmartTable(value);
    const failed = records.find(row => row.issues.length);
    assert.equal(failed, undefined, failed?.issues.map(issue => issue.message).join('，'));
    return records.map(({ values }) => formulaIds.map(id => values[id]));
  }
  const rows = project(doc);
  assert.equal(rows.length, 5000);
  assert.deepEqual(rows[0], ['000001', '000002', '000003', '000004']);
  assert.deepEqual(rows[1249], ['004997', '004998', '004999', '005000']);
  assert.deepEqual(rows[1250], ['', '', '', '']);
  const changed = applySmartDocumentOperations(doc, [{ type:'record:update', tableId:orders.id, recordId:'o0', values:{ month:4 } }]);
  const updated = project(changed);
  assert.deepEqual(updated[0], ['000005', '000002', '000003', '000001']);
  assert.deepEqual(updated[1250], ['', '', '', '005000']);
});

test('ranking uses all source rows and rebuilds its sorted values after a record edit', () => {
  const doc = fixture();
  const table = doc.tables[0];
  table.fields = [field('score', 'number', { title: '分数' })];
  const ranking = resolveSmartFormulaNames('RANK([@分数],[分数])', doc.tables, table.id);
  assert.equal(ranking, 'RANK([@score],[#score])');
  table.fields.push(formula('rank', ranking), formula('large', 'LARGE([#score],2)'), formula('small', 'SMALL([#score],2)'));
  table.records = [record('first', { score: 20 }), record('second', { score: 10 }),
    record('third', { score: 10 }), record('last', { score: 1 })];
  const normalized = normalizeSmartDocument(doc);
  const options = { filters: [{ fieldId: 'score', operator: 'lt', value: 20 }], sorts: [{ fieldId: 'score', direction: 'asc' }] };
  const results = document => projectSmartTable(document, { options }).records.map(({ id, values }) =>
    [id, values.rank, values.large, values.small]);
  assert.deepEqual(results(normalized), [['last', 4, 10, 10], ['second', 2, 10, 10], ['third', 2, 10, 10]]);
  const changed = applySmartDocumentOperations(normalized, [{ type: 'record:update', tableId: table.id, recordId: 'first', values: { score: 3 } }]);
  assert.deepEqual(results(changed), [['last', 4, 10, 3], ['first', 3, 10, 3], ['second', 1, 10, 3], ['third', 1, 10, 3]]);
});

test('the first unique value displays in each derived cell and padded numbering indexes individual values', () => {
  const doc = fixture();
  const [items, stock] = doc.tables;
  items.fields = [field('serial', 'numbering'), formula('first', 'UNIQUE(stock![sku])'),
    formula('distinct', 'IFERROR(INDEX(UNIQUE(stock![sku]),[@serial]),"")')];
  items.records = ['one', 'two', 'three'].map(id => record(id, {}));
  stock.fields = [field('sku', 'text')];
  stock.records = [record('a', { sku: '乙' }), record('b', { sku: '甲' }), record('c', { sku: '乙' })];
  const rows = projectSmartTable(normalizeSmartDocument(doc)).records;
  assert.deepEqual(rows.map(({ values }) => [values.serial, values.first, values.distinct]), [
    ['000001', '乙', '乙'], ['000002', '乙', '甲'], ['000003', '乙', ''],
  ]);
});

const axis = {};
const arrayColumns = {
  value: createSmartFormulaColumn([null, 0, '', false, '0', 0], { rowAxis: axis }),
  keep: createSmartFormulaColumn([true, 1, false, true, null, 2], { rowAxis: axis }),
  other: createSmartFormulaColumn([true, true, true, true, true, true], { rowAxis: {} }),
  short: createSmartFormulaColumn([true], { rowAxis: axis }),
};
const calculateArray = (source, row = {}, budget) => evaluateSmartFormula(parseSmartFormula(source), id => row[id],
  (_tableId, id) => arrayColumns[id], undefined, budget);

test('FILTER and UNIQUE retain order and typed values, including blank, zero and false', () => {
  assert.equal(calculateArray('FILTER([#value],[#keep],1/0)'), null);
  assert.deepEqual([1, 2, 3, 4, 5].map(row => calculateArray('INDEX(UNIQUE([#value]),[@row])', { row })),
    [null, 0, '', false, '0']);
  assert.deepEqual([1, 2, 3].map(row => calculateArray('INDEX(UNIQUE(FILTER([#value],[#keep])),[@row])', { row })),
    [null, 0, false]);
  assert.equal(calculateArray('COUNTA(UNIQUE(FILTER([#value],[#keep])))'), 2);
});

test('empty FILTER and invalid INDEX positions use bounded calculation errors and lazy fallback', () => {
  assert.equal(calculateArray('FILTER([#value],[#value]="缺少","空结果")'), '空结果');
  assert.equal(calculateArray('COUNTA(UNIQUE(FILTER([#value],[#value]="缺少","")))'), 0);
  assert.equal(calculateArray('IFERROR(FILTER([#value],[#value]="缺少"),"空结果")'), '空结果');
  assert.equal(calculateArray('IFERROR(FILTER([#value],[#value]="0"),"空结果")'), '0');
  assert.equal(calculateArray('INDEX([#value],"000002")'), 0);
  assert.equal(calculateArray('IFERROR(INDEX([#value],7),"越界")'), '越界');
  assert.equal(calculateArray('ERROR.TYPE(INDEX([#value],7))'), 4);
  assert.equal(calculateArray('ERROR.TYPE(INDEX([#value],2,"2"))'), 4);
  assert.equal(calculateArray('ERROR.TYPE(INDEX({10,20,30},1,4))'), 4);
  assert.equal(calculateArray('ERROR.TYPE(INDEX({10,20,30},2,1))'), 4);
  assert.equal(calculateArray('ERROR.TYPE(INDEX([#value],-1))'), 3);
  assert.equal(calculateArray('ERROR.TYPE(INDEX([#value],2,"文字"))'), 3);
  assert.equal(calculateArray('ERROR.TYPE(IFNA(INDEX([#value],7),"无匹配"))'), 4);
  assert.throws(() => calculateArray('INDEX([#value],0)'), /INDEX.*行号/);
  assert.throws(() => calculateArray('INDEX([#value],1.5)'), /INDEX.*行号/);
});

test('FILTER keeps row-dependent conditions and fallback values separate within one projection', () => {
  const parsed = parseSmartFormula('INDEX(FILTER([#value],[#value]=[@key],[@missing]),1)');
  const shared = createSmartFormulaArrayBudget();
  const run = row => evaluateSmartFormula(parsed, id => row[id], (_table, id) => arrayColumns[id], undefined, shared);
  assert.deepEqual([run({ key:'0' }), run({ key:false }), run({ key:'坏值', missing:'甲' }), run({ key:'坏值', missing:'乙' })],
    ['0', false, '甲', '乙']);
});

test('INDEX saves and reopens an explicit first column and preserves omitted column forms', () => {
  assert.equal(calculateArray('INDEX([#value],2,1)'), 0);
  assert.equal(calculateArray('INDEX([#value],2,"1")'), 0);
  assert.equal(calculateArray('INDEX(UNIQUE([#value]),2,1)'), 0);
  assert.equal(calculateArray('INDEX([#value],2)'), 0);
  assert.equal(calculateArray('INDEX([#value],2,)'), 0);
  assert.equal(calculateArray('IFERROR(INDEX([#value],7,),"越界")'), '越界');
  assert.equal(calculateArray('IFERROR(INDEX([#value],2,2),"越界")'), '越界');
  assert.throws(() => parseSmartFormula('INDEX([#value],2,1,1)'), /公式参数数量/);
  assert.throws(() => parseSmartFormula('INDEX([#value],,)'), /公式表达式/);
  const horizontal = createSmartFormulaColumn([17, 8, 25]);
  const calculateHorizontal = source => evaluateSmartFormula(parseSmartFormula(source), () => null,
    undefined, undefined, undefined, undefined, () => horizontal);
  assert.equal(calculateHorizontal('INDEX([@[first]:[last]],2)'), 8);
  assert.throws(() => calculateHorizontal('INDEX([@[first]:[last]],2,1)'), /INDEX.*单列/u);

  const source = 'INDEX(stock![amount],2,1)';
  const document = applySmartDocumentOperations(normalizeSmartDocument(fixture()), [
    { type: 'field:add', tableId: 'orders', field: formula('indexed', source) },
  ]);
  const reopened = normalizeSmartDocument(JSON.parse(JSON.stringify(document)));
  assert.equal(reopened.tables[0].fields.find(field => field.id === 'indexed').formula, source);
  assert.equal(reopened.tables[0].records[0].values.indexed, null);
  assert.deepEqual(projectSmartTable(reopened).records.map(({ values }) => values.indexed), [99, 99]);
});

test('FILTER refuses unequal axes and unaligned mask lengths without enabling raw column expressions', () => {
  assert.throws(() => calculateArray('FILTER([#value],[#other])'), /同一数据表.*长度一致/);
  assert.throws(() => calculateArray('FILTER([#value],[#short])'), /同一数据表.*长度一致/);
  assert.throws(() => calculateArray('FILTER([#value],([#keep]=1)*([#other]=TRUE))'), /同一数据表.*长度一致/);
  assert.throws(() => calculateArray('FILTER([#value],TRUE)'), /FILTER.*条件/);
  assert.throws(() => calculateArray('FILTER([#value],[#value])'), /FILTER.*条件/);
  assert.throws(() => calculateArray('[#value]'), /整列/);
  assert.throws(() => calculateArray('[#value] + 1'), /整列/);
  assert.throws(() => calculateArray('UNIQUE(1)'), /UNIQUE.*整列/);
});

test('shared array work is bounded and exhaustion leaves scalar evaluation available', () => {
  const budget = createSmartFormulaArrayBudget(12);
  const formula = 'IFERROR(FILTER([#value],[#keep]),"备用值")';
  assert.equal(calculateArray(formula, {}, budget), null);
  assert.equal(calculateArray(formula, {}, budget), null);
  assert.throws(() => calculateArray(formula, {}, budget), /公式数组计算超过限制/);
  assert.equal(calculateArray('[@amount] + 1', { amount: 1 }, budget), 2);
});
