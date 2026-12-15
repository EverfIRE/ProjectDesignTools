import assert from 'node:assert/strict';
import test from 'node:test';
import { applySmartDocumentOperations, createSmartDocument, normalizeSmartDocument } from '../public/core/smart-document.js';
import { createSmartFormulaArrayBudget, evaluateSmartFormula, parseSmartFormula } from '../public/core/smart-document-formula.js';
import { projectSmartTable } from '../public/core/smart-document-query.js';

const run = (formula, values = {}) => evaluateSmartFormula(parseSmartFormula(formula), id => values[id]);

test('row array constants broadcast through arithmetic, text calls and lazy branches', () => {
  assert.equal(run('TEXTJOIN("/",TRUE,{-2,3,4}*10+1,{"甲","",FALSE})'), '-19/31/41/甲/FALSE');
  assert.equal(run('TEXTJOIN("/",TRUE,IF({TRUE,FALSE},10/{2,0},"待查"))'), '5/待查');
  assert.equal(run('TEXTJOIN("/",TRUE,IFERROR(10/{2,0},"待查"))'), '5/待查');
  assert.equal(run('TEXTJOIN("/",TRUE,{2,4}+SUM({1,2,3}))'), '8/10');
  assert.equal(run('INDEX({"乙","甲"},1,2)'), '甲');
  assert.equal(run('{legacy_1}+{1}', { legacy_1: 5, 1: 7 }), 12);
  assert.throws(() => run('TEXTJOIN("/",TRUE,10/{2,0})'), /除以零/u);
  assert.throws(() => run('TEXTJOIN("/",TRUE,{1,2}+{3,4,5})'), /数组.*长度/u);
  for (const source of ['{}', '{1,}', '{1;}', '{1;2,3}', '{1,FIND("x","x")}', '{1,[@legacy_1]}']) {
    assert.throws(() => parseSmartFormula(source), /公式|数组/u, source);
  }
});

test('the native WPS attendance example evaluates every array position in a single record', () => {
  const positions = Array.from({ length: 20 }, (_, index) => index + 1).join(',');
  const student = `TRIM(MID(SUBSTITUTE([@roster],",",REPT(" ",99)),{${positions}}*99-98,99))`;
  const formula = `TEXTJOIN(",",1,IF(IFERROR(FIND(${student},[@present]),0)>0,"",${student}))`;
  assert.equal(run(formula, { roster:'张三,李四,王五', present:'王五' }), '张三,李四');
  assert.equal(run(formula, { roster:'张三,李四,王五', present:'张三,李四,王五' }), '');
  assert.equal(run(formula, { roster:'张三,李四,王五', present:'' }), '张三,李四,王五');
  const budget = createSmartFormulaArrayBudget(10);
  assert.throws(() => evaluateSmartFormula(parseSmartFormula(formula), () => '甲,乙', undefined, undefined, budget), /公式数组计算超过限制/u);
});

test('TEXTJOIN uses the selected delimiter and handles empty items in a lookup result', () => {
  const values = { names: ['甲', '', '乙', null, false, 0] };
  assert.equal(run('TEXTJOIN("|",TRUE,[@names])', values), '甲|乙|FALSE|0');
  assert.equal(run('TEXTJOIN("|",FALSE,[@names])', values), '甲||乙||FALSE|0');
});

test('EXACT compares case and every character after converting scalar values to text', () => {
  for (const [formula, expected] of [
    ['EXACT("WPS","WPS")', true],
    ['EXACT("Wps","wps")', false],
    ['EXACT("武汉 ","武汉")', false],
    ['EXACT("é","é")', false],
    ['EXACT(17,"17")', true],
    ['EXACT("0",[@empty])', false],
    ['EXACT("",[@empty])', true],
  ]) assert.equal(run(formula, { empty: null }), expected, formula);
  assert.throws(() => parseSmartFormula('EXACT("WPS")'), /参数数量/);
});

test('CLEAN removes ASCII control characters only and retains Unicode text and spacing', () => {
  assert.equal(run('CLEAN([@text])', { text: '\u0000\u0005 甲\t\n🧰\r乙\u001f\u007f\u0081\u00a0' }), ' 甲🧰乙\u007f\u0081\u00a0');
  assert.equal(run('CLEAN([@empty])', { empty: null }), '');
  assert.equal(run('CLEAN(12)'), '12');
  assert.throws(() => parseSmartFormula('CLEAN("甲","乙")'), /参数数量/);
});

test('T keeps only scalar text and propagates calculation failures', () => {
  assert.equal(run('T(" 原值 ")'), ' 原值 ');
  assert.equal(run('T(123)'), '');
  assert.equal(run('T(TRUE)'), '');
  assert.equal(run('T([@empty])', { empty: null }), '');
  assert.equal(run('T([@text])', { text: '0017' }), '0017');
  assert.equal(run('IFERROR(T(1/0),"错误")'), '错误');
  assert.throws(() => parseSmartFormula('T()'), /参数数量/);
});

test('REPLACE supports one-based substitution, insertion, deletion and complete Unicode characters', () => {
  for (const [formula, expected] of [
    ['REPLACE("abcdefghijk",6,5,"*")', 'abcde*k'],
    ['REPLACE(2009,3,2,10)', '2010'],
    ['REPLACE("甲乙",2,0,"新")', '甲新乙'],
    ['REPLACE("甲乙",2,9,"")', '甲'],
    ['REPLACE("甲乙",3,1,"新")', '甲乙新'],
    ['REPLACE("甲🧰乙",2,1,"新")', '甲新乙'],
    ['REPLACE("甲🧰乙",3,1,"新")', '甲🧰新'],
    ['REPLACE("甲🧰乙",2.8,1.8,"新")', '甲新乙'],
    ['REPLACE("甲乙",999999,999999,"新")', '甲乙新'],
    ['REPLACE([@empty],1,0,"文字")', '文字'],
  ]) assert.equal(run(formula, { empty: null }), expected, formula);
  assert.equal(run('IFERROR(REPLACE("甲",0,1,"新"),"错误")'), '错误');
  assert.equal(run('IFERROR(REPLACE("甲",1,-1,"新"),"错误")'), '错误');
  assert.equal(run('IFERROR(REPLACE([@source],1,0,"新"),"太长")', { source: '甲'.repeat(32_767) }), '太长');
  assert.throws(() => parseSmartFormula('REPLACE("甲",1,1)'), /参数数量/);
});

test('Unicode functions round-trip supplementary characters and separate invalid code points from blank input', () => {
  assert.equal(run('UNICODE(" 🧰")'), 32);
  assert.equal(run('UNICODE("🧰甲")'), 129520);
  assert.equal(run('UNICODE("金山")'), 37329);
  assert.equal(run('UNICHAR(66)'), 'B');
  assert.equal(run('UNICHAR(129520)'), '🧰');
  assert.equal(run('UNICODE(UNICHAR(129520))'), 129520);
  assert.equal(run('IFERROR(UNICODE([@empty]),"空")', { empty: null }), '空');
  assert.equal(run('IFERROR(UNICODE([@invalid]),"破损")', { invalid: '\ud83d' }), '破损');
  assert.equal(run('IFERROR(UNICODE([@invalid]),"破损")', { invalid: '甲\udc00' }), '破损');
  assert.equal(run('IFERROR(UNICHAR(0),"无效")'), '无效');
  assert.equal(run('IFERROR(UNICHAR(-1),"无效")'), '无效');
  assert.equal(run('IFERROR(UNICHAR(1114112),"无效")'), '无效');
  assert.equal(run('IFNA(UNICHAR(55296),"代理码")'), '代理码');
  assert.throws(() => run('IFNA(UNICHAR(0),"无效")'), /UNICHAR/);
  assert.throws(() => parseSmartFormula('UNICODE()'), /参数数量/);
  assert.throws(() => parseSmartFormula('UNICHAR(66,67)'), /参数数量/);
});

test('stored formulas get the same Unicode and text results after saving and reopening', () => {
  const tableId = 'table_1';
  const formula = 'IF(EXACT(T([@field_1]),"甲🧰乙"),UNICODE(REPLACE([@field_1],1,1,"")),"不同")';
  const source = applySmartDocumentOperations(createSmartDocument(), [
    { type: 'field:add', tableId, field: { id: 'result', title: '字符编号', type: 'formula', formula } },
    { type: 'record:add', tableId, record: { id: 'row', values: { field_1: '甲🧰乙' } } },
  ]);
  const { table, records } = projectSmartTable(normalizeSmartDocument(JSON.parse(JSON.stringify(source))));
  assert.equal(table.fields.at(-1).formula, formula);
  assert.equal(records[0].values.result, 129520);
});

test('ASC narrows full-width ASCII and ideographic spaces while preserving other Unicode symbols', () => {
  assert.equal(run('ASC("ＡＢＣ１２３，中文　①²ﬁ")'), 'ABC123,中文 ①²ﬁ');
  assert.equal(run('ASC("ａｚ０９！～")'), 'az09!~');
  assert.equal(run('ASC([@empty])', { empty: null }), '');
  assert.throws(() => parseSmartFormula('ASC()'), /参数数量/u);
});

test('MIDB counts aligned Chinese byte positions and pads each partial character byte with an ASCII space', () => {
  for (const [formula, expected] of [
    ['MIDB("王小明13800000000",7,11)', '13800000000'],
    ['MIDB("中A文",4,2)', '文'],
    ['MIDB("Ａ乙",3,2)', '乙'],
    ['MIDB("中国",1,1)', ' '],
    ['MIDB("中国",1,3)', '中 '],
    ['MIDB("中国",2,2)', '  '],
    ['MIDB("中国",2,3)', ' 国'],
    ['MIDB("中国",3,0)', ''],
    ['MIDB("中国",5,1)', ''],
    ['MIDB("中国A",3,9007199254740991)', '国A'],
  ]) assert.equal(run(formula), expected, formula);
  assert.equal(run('IFERROR(MIDB("中国",0,1),"界限")'), '界限');
  assert.equal(run('IFERROR(MIDB("中国",1,-1),"界限")'), '界限');
  assert.equal(run('IFERROR(MIDB("中国",1.5,1),"界限")'), '界限');
  assert.throws(() => parseSmartFormula('MIDB("中",1)'), /参数数量/u);
});

test('FINDB and SEARCHB count bytes, respect case and wildcard rules, and preserve a partial leading byte', () => {
  for (const [formula, expected] of [
    ['FINDB("B","中Ａ，B")', 7],
    ['FINDB("a","中Aa")', 4],
    ['FINDB("*","中*A")', 3],
    ['FINDB("中","中A中",2)', 4],
    ['FINDB(" ","中A",2)', 2],
    ['FINDB("","中A",2)', 2],
    ['SEARCHB("a","中Aa")', 3],
    ['SEARCHB("a","中Ａa")', 5],
    ['SEARCHB("~?","中?A")', 3],
    ['SEARCHB("~*","中*A")', 3],
    ['SEARCHB("?A","中A")', 1],
    ['SEARCHB("?A","中A",2)', 2],
    ['SEARCHB("A","中A",2)', 3],
  ]) assert.equal(run(formula), expected, formula);
  assert.equal(run('IFERROR(SEARCHB("??A","中A"),"无")'), '无');
  assert.equal(run('IFERROR(SEARCHB("A","中A",4),"界限")'), '界限');
  assert.equal(run('IFERROR(FINDB("","",1),"界限")'), '界限');
  assert.throws(() => parseSmartFormula('FINDB("中")'), /参数数量/u);
  assert.throws(() => parseSmartFormula('SEARCHB("中","中国",1,2)'), /参数数量/u);
});

test('byte-based formulas expose unsupported characters and enforce the shared calculation budget', () => {
  assert.throws(() => run('MIDB("é中",1,1)'), /MIDB.*U\+00E9/u);
  assert.throws(() => run('FINDB("A","🧰A")'), /FINDB.*U\+1F9F0/u);
  assert.equal(run('IFERROR(SEARCHB("ｶ","中文"),"编码范围")'), '编码范围');
  assert.throws(() => run('SEARCHB([@needle],[@source])', {
    needle: '?'.repeat(300) + 'Z', source: '中'.repeat(1500),
  }), /公式数组计算超过限制/u);
  assert.throws(() => evaluateSmartFormula(parseSmartFormula('MIDB([@source],1,1)'), () => '中'.repeat(32),
    undefined, undefined, createSmartFormulaArrayBudget(15)), /公式数组计算超过限制/u);
});

test('saved byte formulas compose with ASC and preserve leading zeros and source text', () => {
  const tableId = 'table_1';
  const formula = 'MIDB(ASC([@field_1]),FINDB("0",ASC([@field_1])),3)';
  const source = applySmartDocumentOperations(createSmartDocument(), [
    { type: 'field:add', tableId, field: { id: 'result', title: '编号', type: 'formula', formula } },
    { type: 'record:add', tableId, record: { id: 'row', values: { field_1: '中Ａ００７' } } },
  ]);
  const { table, records } = projectSmartTable(normalizeSmartDocument(JSON.parse(JSON.stringify(source))));
  assert.equal(table.fields.at(-1).formula, formula);
  assert.equal(records[0].values.result, '007');
  assert.equal(records[0].values.field_1, '中Ａ００７');
});
