import test from 'node:test';
import assert from 'node:assert/strict';
import { applySmartDocumentOperations, normalizeSmartDocument } from '../public/core/smart-document.js';
import { createSmartFormulaColumn, evaluateSmartFormula, parseSmartFormula } from '../public/core/smart-document-formula.js';
import { projectSmartTable } from '../public/core/smart-document-query.js';

const run = (formula, values = {}) => evaluateSmartFormula(parseSmartFormula(formula), id => values[id]);
const formula = (id, expression) => ({ id, title: id, type: 'formula', formula: expression });
const grid = [{ id: 'grid', title: '表格', type: 'grid' }];

test('information functions recognize formula errors and scalar types without coercion', () => {
  assert.equal(run('ISERROR(1/0)'), true);
  assert.equal(run('ISERROR(IFS(FALSE,1))'), true);
  assert.equal(run('ISERROR(IFERROR(1/0,7))'), false);
  assert.equal(run('ISNUMBER(1/0)'), false);
  assert.equal(run('ISTEXT(IFS(FALSE,1))'), false);
  assert.equal(run('ISNUMBER("18")'), false);
  assert.equal(run('ISNUMBER(18)'), true);
  assert.equal(run('ISTEXT("18")'), true);
  assert.equal(run('ISTEXT("")'), true);
  assert.equal(run('ISTEXT([blank])', { blank: null }), false);
  assert.equal(run('ISNUMBER(TRUE)'), false);
  assert.equal(run('IF(TRUE(),FALSE(),TRUE)'), false);
  assert.throws(() => parseSmartFormula('FALSE(1)'), /参数/);
  assert.throws(() => run('ISERROR(UNKNOWN())'), /不支持的公式函数/);
  assert.throws(() => evaluateSmartFormula(parseSmartFormula('ISERROR([#value])'), () => null,
    () => createSmartFormulaColumn([1])), /整列引用/);
});

test('ERROR.TYPE returns standard codes for recoverable calculation errors', () => {
  assert.equal(run('ERROR.TYPE(1/0)'), 2);
  assert.equal(run('ERROR.TYPE(MOD(1,0))'), 2);
  assert.equal(run('ERROR.TYPE(1+"文本")'), 3);
  assert.equal(run('ERROR.TYPE(SQRT(-4))'), 6);
  assert.equal(run('ERROR.TYPE(IFS(FALSE,1))'), 7);
  assert.equal(run('IFNA(ERROR.TYPE(40),"没有错误")'), '没有错误');
  assert.throws(() => parseSmartFormula('ERROR.TYPE()'), /参数/);
  assert.throws(() => evaluateSmartFormula(parseSmartFormula('ERROR.TYPE([#value])'),
    () => null, () => createSmartFormulaColumn([1])), /整列引用/);
});

test('a copied broken reference acts as an error operand while quoted text stays literal', () => {
  assert.equal(run('=ERROR.TYPE(1+#REF!)'), 4);
  assert.equal(run('=IFERROR(#REF!,"引用已失效")'), '引用已失效');
  assert.equal(run('=IF(FALSE,#REF!,8)'), 8);
  assert.equal(run('=ISERROR("#REF!")'), false);
  assert.throws(() => run('=IFNA(#REF!,0)'), /引用.*失效/);
});

test('removing a source field invalidates only formulas that actually reference it', () => {
  const source = normalizeSmartDocument({ version: 1, activeTableId: 'main', tables: [
    { id: 'main', title: '本表', views: grid, fields: [
      { id: 'kept', title: '保留', type: 'number' },
      { id: 'source', title: '来源', type: 'number' },
      formula('direct', ' = [@source] + {source} + [source] + [@kept] '),
      formula('literal', 'IFERROR(SUM([#source]),"[@source] ""本行""")'),
      formula('range', 'IFERROR(SUM([@[kept]:[source]]),9)'),
      formula('aggregate', 'ERROR.TYPE(SUMIFS([#source],[#kept],1))'),
      formula('metadata', 'ERROR.TYPE(FORMULATEXT([@source]))'),
    ], records: [{ id: 'a', values: { kept: 1, source: 4 } }] },
    { id: 'other', title: '另一表', views: grid, fields: [
      { id: 'source', title: '同名编号', type: 'number' },
      formula('cross', 'IFERROR(SUM(main![source])+[@source],[@source])'),
      formula('local', 'SUM([#source])'),
    ], records: [{ id: 'b', values: { source: 7 } }] },
  ] });
  const updated = applySmartDocumentOperations(source, [{ type: 'field:remove', tableId: 'main', fieldId: 'source' }]);
  assert.equal(source.tables[0].records[0].values.source, 4);
  assert.equal(updated.tables[0].fields.some(field => field.id === 'source'), false);
  assert.deepEqual(updated.tables[0].fields.slice(1).map(field => field.formula), [
    ' = #REF! + #REF! + #REF! + [@kept] ',
    'IFERROR(SUM(#REF!),"[@source] ""本行""")',
    'IFERROR(SUM(#REF!),9)',
    'ERROR.TYPE(SUMIFS(#REF!,[#kept],1))',
    'ERROR.TYPE(FORMULATEXT(#REF!))',
  ]);
  assert.deepEqual(updated.tables[1].fields.slice(1).map(field => field.formula), [
    'IFERROR(SUM(#REF!)+[@source],[@source])', 'SUM([#source])',
  ]);
  const reopened = normalizeSmartDocument(JSON.parse(JSON.stringify(updated)));
  const { values } = projectSmartTable(reopened, { tableId: 'main' }).records[0];
  assert.deepEqual([values.direct, values.literal, values.range, values.aggregate, values.metadata],
    [null, '[@source] "本行"', 9, 4, 4]);
  const remote = projectSmartTable(reopened, { tableId: 'other' }).records[0].values;
  assert.deepEqual([remote.source, remote.cross, remote.local], [7, 7, 7]);
});

test('deleting a legacy short reference preserves formulas at the size limit', () => {
  const references = Array(250).fill('[n]').join('+');
  const prefix = `IFERROR(${references},"`;
  const suffix = '")';
  const fallback = '中'.repeat(2048 - prefix.length - suffix.length);
  const expression = prefix + fallback + suffix;
  const source = normalizeSmartDocument({ version: 1, activeTableId: 'main', tables: [{
    id: 'main', title: '计算', views: grid, fields: [
      { id: 'name', title: '名称', type: 'text' },
      { id: 'n', title: '来源', type: 'number' },
      formula('result', expression),
    ], records: [{ id: 'row', values: { name: '合成测试', n: 2 } }],
  }] });

  const updated = applySmartDocumentOperations(source, [{ type: 'field:remove', tableId: 'main', fieldId: 'n' }]);
  const reopened = normalizeSmartDocument(JSON.parse(JSON.stringify(updated)));
  assert.equal(reopened.tables[0].fields[1].formula, expression.replaceAll('[n]', '#REF!'));
  assert.equal(projectSmartTable(reopened).records[0].values.result, fallback);
  assert.throws(() => parseSmartFormula(`"${'#REF!'.repeat(410)}"`), /2048/);
});

test('ISERROR recognizes calculation errors propagated from other formula fields', () => {
  const doc = normalizeSmartDocument({ version: 1, activeTableId: 'table', tables: [{
    id: 'table', title: '计算', views: grid,
    fields: [
      { id: 'units', title: '数量', type: 'number' }, formula('ratio', '85/[@units]'),
      formula('broken', 'ISERROR([@ratio])'), formula('number', 'ISNUMBER([@ratio])'),
      formula('kind', 'IFNA(ERROR.TYPE([@ratio]),0)'),
    ],
    records: [{ id: 'zero', values: { units: 0 } }, { id: 'ok', values: { units: 5 } }],
  }] });
  assert.deepEqual(projectSmartTable(doc).records.map(row => [row.values.broken, row.values.number, row.values.kind]),
    [[true, false, 2], [false, true, 0]]);
});

test('IFERROR chooses a lazy fallback for computed errors and retains successful values', () => {
  assert.equal(run('IFERROR([total]/[units],"分母不能为零")', { total: 85, units: 0 }), '分母不能为零');
  assert.equal(run('iferror([total]/[units],1/0)', { total: 320, units: 40 }), 8);
  assert.equal(run('IFERROR(0,1/0)'), 0);
  assert.equal(run('IFERROR(FALSE,1/0)'), false);
  assert.equal(run('IFERROR([blank],1/0)', { blank: null }), '');
  assert.equal(run('IFERROR(1/0,[blank])', { blank: null }), '');
  assert.equal(run('IFERROR(IFS(FALSE,1),"无匹配")'), '无匹配');
  assert.equal(run('IFERROR(1+[value],"类型错误")', { value: '文本' }), '类型错误');
  assert.equal(run('IFERROR(1e308*1e308,"范围错误")'), '范围错误');
  assert.equal(run('IFERROR(YEAR([bad]),"日期错误")', { bad: '2026-02-30' }), '日期错误');
  assert.equal(run('IFERROR(TEXT(1,[mask]),"格式错误")', { mask: '0.00' }), '格式错误');
  assert.throws(() => run('IFERROR(1/0,1/0)'), /除以零/);
  assert.throws(() => run('IFNA(1/0,1)'), /除以零/);
});

test('IFERROR leaves application failures, unsupported reference shapes and parser errors visible', () => {
  for (const applicationError of [new TypeError('应用状态异常'), Object.assign(new Error('存储错误'), { code: 'SMART_FORMULA_NA' })]) {
    const read = () => { throw applicationError; };
    for (const name of ['IFERROR', 'IFNA']) {
      assert.throws(() => evaluateSmartFormula(parseSmartFormula(`${name}([broken],0)`), read), error => error === applicationError);
    }
  }
  assert.throws(() => evaluateSmartFormula(parseSmartFormula('IFERROR([#amount],0)'), () => null, () => createSmartFormulaColumn([1])), /整列引用/);
  assert.throws(() => run('IFERROR(unknown(),0)'), /不支持的公式函数/);
  assert.throws(() => run('IFERROR(TEXT(1,"0.00"),0)'), /TEXT.*格式/);
  for (const invalid of ['IFERROR()', 'IFERROR(1)', 'IFERROR(1,2,3)']) {
    assert.throws(() => parseSmartFormula(invalid), /参数数量/);
  }
});

test('cross-field #N/A propagates to IFNA while division errors retain their distinction', () => {
  const doc = normalizeSmartDocument({ version: 1, activeTableId: 'table', tables: [{
    id: 'table', title: '计算', views: grid,
    fields: [
      { id: 'units', title: '数量', type: 'number' },
      formula('ratio', '85/[@units]'), formula('matched', 'IFS([@units]>0,42)'),
      formula('naFallback', 'IFNA([@matched],"无匹配")'),
      formula('naRejectsDivision', 'IFNA([@ratio],"无匹配")'),
    ],
    records: [{ id: 'zero', values: { units: 0 } }, { id: 'ok', values: { units: 5 } }],
  }] });
  const [zero, ok] = projectSmartTable(doc).records;
  assert.deepEqual([zero.values.naFallback, zero.values.naRejectsDivision], ['无匹配', null]);
  assert.deepEqual([ok.values.naFallback, ok.values.naRejectsDivision], [42, 17]);
  assert.deepEqual(zero.issues, [
    { fieldId: 'ratio', code: 'formula', message: '公式不能除以零' },
    { fieldId: 'matched', code: 'formula', message: 'IFS 没有为 TRUE 的条件' },
    { fieldId: 'naRejectsDivision', code: 'formula', message: '公式不能除以零' },
  ]);
  assert.deepEqual(doc.tables[0].records[0].values, {
    units: 0, ratio: null, matched: null, naFallback: null, naRejectsDivision: null,
  });
});

test('IFERROR and IFNA retain error categories through a scalar Lookup and treat empty matches as empty', () => {
  const link = (id, targetFieldId) => ({ id, title: id, type: 'lookup',
    lookupSettings: { source: 'relation', linkFieldId: 'related', targetFieldId, aggregation: 'Max' } });
  const doc = { version: 1, activeTableId: 'orders', tables: [
    { id: 'orders', title: '订单', views: grid, fields: [
      { id: 'title', title: '名称', type: 'text' },
      { id: 'related', title: '关联', type: 'recordLink', recordLinkSettings: { tableId: 'catalog', multiple: false } },
      link('maybe', 'matched'), link('fraction', 'ratio'),
      formula('naFallback', 'IFNA([@maybe],"无匹配")'),
      formula('naRejectsDivision', 'IFNA([@fraction],"无匹配")'),
      formula('anyFallback', 'IFERROR([@fraction],"分母不能为零")'),
    ], records: [
      { id: 'bad', values: { title: '异常', related: ['zero'] } },
      { id: 'normal', values: { title: '正常', related: ['ok'] } },
      { id: 'absent', values: { title: '无关联' } },
    ] },
    { id: 'catalog', title: '来源', views: grid, fields: [
      { id: 'units', title: '数量', type: 'number' },
      formula('ratio', '85/[@units]'), formula('matched', 'IFS([@units]>0,42)'),
    ], records: [{ id: 'zero', values: { units: 0 } }, { id: 'ok', values: { units: 5 } }] },
  ] };
  const [bad, ok, absent] = projectSmartTable(doc).records;
  assert.deepEqual([bad.values.naFallback, bad.values.naRejectsDivision, bad.values.anyFallback], ['无匹配', null, '分母不能为零']);
  assert.deepEqual([ok.values.naFallback, ok.values.naRejectsDivision, ok.values.anyFallback], [42, 17, 17]);
  assert.deepEqual([absent.values.naFallback, absent.values.naRejectsDivision, absent.values.anyFallback], [null, null, '']);
  assert.deepEqual(bad.issues.map(issue => [issue.fieldId, issue.code]), [
    ['maybe', 'lookup'], ['fraction', 'lookup'], ['naRejectsDivision', 'formula'],
  ]);
});
