import assert from 'node:assert/strict';
import test from 'node:test';
import { applySmartDocumentOperations, createSmartDocument, normalizeSmartDocument } from '../public/core/smart-document.js';
import { evaluateSmartFormula, parseSmartFormula } from '../public/core/smart-document-formula.js';
import { projectSmartTable } from '../public/core/smart-document-query.js';

const run = (formula, values = {}) => evaluateSmartFormula(parseSmartFormula(formula), id => values[id]);

test('FIXED returns rounded decimal text with optional grouping and defaults', () => {
  for (const [formula, expected] of [
    ['FIXED(1234.567)', '1,234.57'],
    ['FIXED(1234.567,1)', '1,234.6'],
    ['FIXED(1234.567,-1)', '1,230'],
    ['FIXED(-1234.567,-1,TRUE)', '-1230'],
    ['FIXED(1200,,TRUE)', '1200.00'],
    ['FIXED(-1.005,2)', '-1.01'],
    ['FIXED(1250,-2)', '1,300'],
    ['FIXED(-1250,-2)', '-1,300'],
    ['FIXED(-0.01,0)', '0'],
    ['FIXED(0.125,5)', '0.12500'],
    ['FIXED([@empty])', '0.00'],
  ]) assert.equal(run(formula, { empty: null }), expected, formula);
  assert.equal(run('FIXED([@value],127)', { value: 1e-120 }), '0.' + '0'.repeat(119) + '1' + '0'.repeat(7));
  assert.equal(run('IFERROR(FIXED(1,128),"位数")'), '位数');
  assert.equal(run('IFERROR(FIXED(1,2,"无效"),"分组")'), '分组');
  assert.throws(() => parseSmartFormula('FIXED()'), /参数数量/);
});

test('NUMBERVALUE uses explicit regional separators and applies each percent suffix', () => {
  for (const [formula, expected] of [
    ['NUMBERVALUE("2.500,27",",",".")', 2500.27],
    ['NUMBERVALUE("2.500,27",",extra",".extra")', 2500.27],
    ['NUMBERVALUE(" 3 000 ")', 3000],
    ['NUMBERVALUE(" 9 % % ")', 0.0009],
    ['NUMBERVALUE("3.5%")', 0.035],
    ['NUMBERVALUE("1,2,3")', 123],
    ['NUMBERVALUE("+1’234.25",,"’")', 1234.25],
    ['NUMBERVALUE("1，234．56","．","，")', 1234.56],
    ['NUMBERVALUE("-.5")', -0.5],
    ['NUMBERVALUE("-3.25e2%")', -3.25],
    ['NUMBERVALUE([@empty])', 0],
    ['NUMBERVALUE("   ")', 0],
  ]) assert.equal(run(formula, { empty: null }), expected, formula);
  for (const formula of [
    'NUMBERVALUE("1.2.3")', 'NUMBERVALUE("1.2,3")', 'NUMBERVALUE("8%2")', 'NUMBERVALUE("%")',
    'NUMBERVALUE("€12")', 'NUMBERVALUE("0x11")', 'NUMBERVALUE("1,2",",",",")',
    'NUMBERVALUE("1.23",","," ")', 'NUMBERVALUE("1e400")',
  ]) assert.equal(run(`IFERROR(${formula},"错误")`), '错误', formula);
  assert.throws(() => parseSmartFormula('NUMBERVALUE("1",".",","," ")'), /参数数量/);
});

test('ENCODEURL escapes reserved characters and emits uppercase UTF-8 percent encoding', () => {
  assert.equal(run('ENCODEURL([@value])', { value: "https://例子.test/a b?x=+%&q=!'()*#中文🧰" }),
    'https%3A%2F%2F%E4%BE%8B%E5%AD%90.test%2Fa%20b%3Fx%3D%2B%25%26q%3D%21%27%28%29%2A%23%E4%B8%AD%E6%96%87%F0%9F%A7%B0');
  assert.equal(run('ENCODEURL("AZaz19-._~")'), 'AZaz19-._~');
  assert.equal(run('ENCODEURL([@empty])', { empty: null }), '');
  assert.equal(run('IFERROR(ENCODEURL([@value]),"破损")', { value: '\ud800' }), '破损');
  assert.equal(run('IFERROR(ENCODEURL([@value]),"太长")', { value: '甲'.repeat(5000) }), '太长');
  assert.throws(() => parseSmartFormula('ENCODEURL()'), /参数数量/);
});

test('regional conversion and URI encoding preserve output types through saved formulas', () => {
  const tableId = 'table_1';
  const formula = 'ENCODEURL(FIXED(NUMBERVALUE([@field_1],",","."),2))';
  const source = applySmartDocumentOperations(createSmartDocument(), [
    { type: 'field:add', tableId, field: { id: 'result', title: '参数', type: 'formula', formula } },
    { type: 'record:add', tableId, record: { id: 'row', values: { field_1: '2.500,27' } } },
  ]);
  const { table, records } = projectSmartTable(normalizeSmartDocument(JSON.parse(JSON.stringify(source))));
  assert.equal(table.fields.at(-1).formula, formula);
  assert.equal(records[0].values.result, '2%2C500.27');
});
