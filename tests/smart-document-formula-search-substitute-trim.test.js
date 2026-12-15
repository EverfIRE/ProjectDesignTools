import assert from 'node:assert/strict';
import test from 'node:test';
import { applySmartDocumentOperations, createSmartDocument, normalizeSmartDocument } from '../public/core/smart-document.js';
import { evaluateSmartFormula, parseSmartFormula } from '../public/core/smart-document-formula.js';
import { projectSmartTable } from '../public/core/smart-document-query.js';

const run = (formula, values = {}) => evaluateSmartFormula(parseSmartFormula(formula), id => values[id]);

test('SEARCH finds case-insensitive character positions with WPS wildcards and start offsets', () => {
  for (const [formula, expected] of [
    ['SEARCH("wps","金山WPS")', 3],
    ['SEARCH("y","AYF0093.YoungMensApparel",8)', 9],
    ['SEARCH("第*天","预计第12天；第3天")', 3],
    ['SEARCH("第?天","预计第12天；第3天")', 8],
    ['SEARCH("*","abc",2)', 2],
    ['SEARCH("~*","abc*")', 4],
    ['SEARCH("~?","甲~乙?")', 4],
    ['SEARCH("~~","甲~乙?")', 2],
    ['SEARCH(".+","甲.+乙")', 2],
    ['SEARCH("x","İ前X后")', 3],
    ['SEARCH("W?S","前\nWpS后")', 3],
  ]) assert.equal(run(formula), expected, formula);
  assert.equal(run('IFERROR(SEARCH("不存在","甲乙"),"无")'), '无');
  assert.equal(run('IFERROR(SEARCH("乙","甲乙",3),"超出")'), '超出');
  assert.throws(() => run('IFNA(SEARCH("丙","甲乙"),"缺失")'), /SEARCH.*找不到/);
  assert.throws(() => parseSmartFormula('SEARCH("甲")'), /参数数量/);
});

test('SEARCH accounts for large wildcard inputs before scanning unbounded work', () => {
  const pattern = '?'.repeat(300) + 'Z';
  assert.equal(run('SEARCH([@pattern],[@source])', { pattern, source: 'a'.repeat(300) + 'z' }), 1);
  assert.throws(() => run('SEARCH([@pattern],[@source])', { pattern, source: 'a'.repeat(12000) }), /公式数组计算超过限制/);
});

test('SUBSTITUTE replaces literal occurrences, supports deletion and bounds result size', () => {
  for (const [formula, expected] of [
    ['SUBSTITUTE("2022","2","1",3)', '2021'],
    ['SUBSTITUTE("2022","2","1")', '1011'],
    ['SUBSTITUTE("aAaA","a","$&")', '$&A$&A'],
    ['SUBSTITUTE("~,~","~","",2)', '~,'],
    ['SUBSTITUTE("2级","级",)', '2'],
    ['SUBSTITUTE("甲级乙级","级",,2)', '甲级乙'],
    ['SUBSTITUTE("aaaaa","aa","X",2)', 'aaXa'],
    ['SUBSTITUTE("aaaaa","aa","X",3)', 'aaaaa'],
    ['SUBSTITUTE("甲乙","","X")', '甲乙'],
    ['IFERROR(SUBSTITUTE("甲甲","甲","乙",0),"错误")', '错误'],
  ]) assert.equal(run(formula), expected, formula);
  assert.equal(run('IFERROR(SUBSTITUTE([@source],"a",[@replacement]),"太长")', {
    source: 'a'.repeat(32_767), replacement: 'b'.repeat(32_767),
  }), '太长');
  assert.throws(() => parseSmartFormula('SUBSTITUTE("甲","甲")'), /参数数量/);
  assert.throws(() => parseSmartFormula('SUBSTITUTE("甲",,"乙")'), /表达式/);
});

test('TRIM removes only ordinary ASCII spaces and keeps meaningful nonbreaking spacing', () => {
  assert.equal(run('TRIM([@source])', { source: '  广东省    深圳市  ' }), '广东省 深圳市');
  assert.equal(run('TRIM([@source])', { source: ' \u00a0甲  乙\t   \n ' }), '\u00a0甲 乙\t \n');
  assert.equal(run('TRIM("   ")'), '');
  assert.equal(run('TRIM([@empty])', { empty: null }), '');
  assert.throws(() => parseSmartFormula('TRIM("甲",1)'), /参数数量/);
});

test('text cleaning and search stay usable through the stored smart table formula path', () => {
  const tableId = 'table_1';
  const formula = 'SEARCH("wps",TRIM(SUBSTITUTE([@field_1],"-","")))';
  const source = applySmartDocumentOperations(createSmartDocument(), [
    { type: 'field:add', tableId, field: { id: 'position', title: '位置', type: 'formula', formula } },
    { type: 'record:add', tableId, record: { id: 'present', values: { field_1: '  金山W-PS  ' } } },
    { type: 'record:add', tableId, record: { id: 'missing', values: { field_1: '文档' } } },
  ]);
  const { records, table } = projectSmartTable(normalizeSmartDocument(JSON.parse(JSON.stringify(source))));
  assert.equal(table.fields.at(-1).formula, formula);
  assert.equal(records[0].values.position, 3);
  assert.match(records[1].issues[0].message, /SEARCH.*找不到/);
});
