import test from 'node:test';
import assert from 'node:assert/strict';
import { applySmartDocumentOperations, normalizeSmartDocument } from '../public/core/smart-document.js';
import { createSmartFormulaArrayBudget, createSmartFormulaColumn, evaluateSmartFormula, parseSmartFormula } from '../public/core/smart-document-formula.js';
import { projectSmartTable } from '../public/core/smart-document-query.js';

const rowAxis = {};
const makeColumn = values => createSmartFormulaColumn(values, { rowAxis });
const fixtures = {
  mixed: makeColumn([true, 'A11', 12, 'A100', '12', false, null, '', -2]),
  names: makeColumn(['甲', '乙', '丙', '丁', '戊', '己']),
  groups: makeColumn([2, 1, 1, null, 1, 2]),
  scores: makeColumn([1, 10, 10, 999, 20, null]),
  foreign: createSmartFormulaColumn([0, 0, 0, 0, 0, 0], { rowAxis: {} }),
  uneven: makeColumn([0, 0]),
};
const run = (formula, values = {}, columns = fixtures) => evaluateSmartFormula(parseSmartFormula(formula),
  id => values[id], (_table, id) => columns[id]);

test('SORT keeps distinct scalar types and moves blank values last in both directions', () => {
  const ascending = [-2, 12, '12', 'A100', 'A11', false, true, null, ''];
  const descending = [true, false, 'A11', 'A100', '12', 12, -2, null, ''];
  for (const [expression, expected] of [['SORT([#mixed])', ascending], ['SORT([#mixed],,-1,FALSE)', descending]]) {
    assert.equal(run(expression), expected[0]);
    assert.deepEqual(expected.map((_value, index) => run(`INDEX(${expression},${index + 1})`)), expected);
  }
  assert.deepEqual(fixtures.mixed.values, [true, 'A11', 12, 'A100', '12', false, null, '', -2]);
});

test('SORTBY compares aligned keys in order and preserves ties by original row order', () => {
  assert.equal(run('TEXTJOIN("|",TRUE,SORTBY([#names],[#groups],1,[#scores],-1))'), '戊|乙|丙|甲|己|丁');
  assert.equal(run('TEXTJOIN("|",TRUE,SORTBY([#names],[#groups],,[#scores]))'), '乙|丙|戊|甲|己|丁');
  assert.equal(run('TEXTJOIN("|",TRUE,SORTBY([#names],[#groups],-1,[#scores],-1))'), '甲|己|戊|乙|丙|丁');
  assert.equal(run('TEXTJOIN("|",TRUE,SORTBY([#names],[#groups]))'), '乙|丙|戊|甲|己|丁');
});

test('missing SORTBY keys, mismatched row axes and unsupported orientation surface errors', () => {
  for (const expression of [
    'SORTBY([#names])', 'SORTBY([#names],,1)', 'SORTBY([#names],[#groups],1,,1)', 'SORT([#names],1,1,FALSE,0)',
  ]) assert.throws(() => parseSmartFormula(expression), /参数|公式表达式/u, expression);
  for (const expression of [
    'SORT(123)', 'SORT([#names],2)', 'SORT([#names],1,2)', 'SORT([#names],1,1,TRUE)',
    'SORTBY([#names],1)', 'SORTBY([#names],[#groups],0)', 'SORTBY([#names],[#uneven])',
    'SORTBY([#names],[#foreign])', 'SORTBY([#names],[#missing])', 'SORTBY(SORT([#names]),[#groups])',
  ]) assert.throws(() => run(expression), /SORT(?:BY)?/u, expression);
  const maximum = 'SORTBY([#names],' + Array(126).fill('[#groups],1').join(',') + ')';
  assert.doesNotThrow(() => parseSmartFormula(maximum));
});

test('SORT composes with FILTER and UNIQUE and exposes positions for INDEX', () => {
  assert.equal(run('TEXTJOIN("|",TRUE,SORT(UNIQUE([#groups])))'), '1|2');
  assert.equal(run('INDEX(SORT(FILTER([#scores],[#scores]>5),1,-1),2)'), 20);
});

test('current-row ranges keep their horizontal shape through a derived array', () => {
  const horizontal = createSmartFormulaColumn([2, 1, 3]);
  for (const expression of ['SORT([@[first]:[last]])', 'SORT(UNIQUE([@[first]:[last]]))']) {
    assert.throws(() => evaluateSmartFormula(parseSmartFormula(expression), () => null,
      undefined, undefined, undefined, undefined, () => horizontal), /SORT.*单列/u);
  }
  assert.equal(evaluateSmartFormula(parseSmartFormula('INDEX(UNIQUE([@[first]:[last]]),2)'), () => null,
    undefined, undefined, undefined, undefined, () => horizontal), 1);
});

test('nested and plain column sorts reuse an unchanged permutation across record evaluations', () => {
  const size = 256;
  const sequence = Array.from({ length: size }, (_v, index) => (index * 17) % size);
  const columns = { key: makeColumn(sequence), value: makeColumn(sequence.map(value => String(value))) };
  const sortBy = parseSmartFormula('INDEX(SORTBY([#value],[#key]),[@pos])');
  const sortFiltered = parseSmartFormula('INDEX(SORT(FILTER([#key],[#key]>=128),1,-1),[@pos])');
  const select = (_table, id) => columns[id];
  const sharedBudget = createSmartFormulaArrayBudget(12_000);
  for (let position = 1; position <= size / 2; position++) {
    assert.equal(evaluateSmartFormula(sortBy, () => position, select, undefined, sharedBudget), String(position - 1));
    assert.equal(evaluateSmartFormula(sortFiltered, () => position, select, undefined, sharedBudget), size - position);
  }
});

test('row-dependent directions reuse each ordering while retaining per-record values', () => {
  const parsed = parseSmartFormula('INDEX(SORT([#groups],1,[@direction]),1)');
  const budget = createSmartFormulaArrayBudget(96);
  for (let index = 0; index < 128; index++) {
    const direction = index % 2 ? -1 : 1;
    assert.equal(evaluateSmartFormula(parsed, () => direction, (_table, id) => fixtures[id], undefined, budget), direction === 1 ? 1 : 2);
  }
});

test('a stored sort uses every source row and recomputes after editing a sort key', () => {
  const tableId = 'table_1';
  const model = normalizeSmartDocument({ version: 1, activeTableId: tableId, tables: [{ id: tableId, title: '排序',
    views: [{ id: 'grid', title: '表格', type: 'grid', options: {} }],
    fields: [
      { id: 'label', title: '名称', type: 'text' }, { id: 'score', title: '分数', type: 'number' },
      { id: 'first', title: '第一', type: 'formula', formula: 'INDEX(SORTBY([#label],[#score],-1),1)' },
    ], records: [{ id: 'a', values: { label: '甲', score: 10 } }, { id: 'b', values: { label: '乙', score: 20 } }] }] });
  const options = { filters: [{ fieldId: 'label', operator: 'eq', value: '甲' }] };
  assert.deepEqual(projectSmartTable(model, { options }).records.map(({ values }) => values.first), ['乙']);
  const saved = normalizeSmartDocument(JSON.parse(JSON.stringify(model)));
  const changed = applySmartDocumentOperations(saved, [{ type: 'record:update', tableId, recordId: 'a', values: { score: 30 } }]);
  assert.deepEqual(projectSmartTable(changed, { options }).records.map(({ values }) => values.first), ['甲']);
});
