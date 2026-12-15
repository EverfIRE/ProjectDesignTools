import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createSmartFormulaArrayBudget,
  createSmartFormulaColumn,
  evaluateSmartFormula,
  parseSmartFormula,
} from '../public/core/smart-document-formula.js';

const rowAxis = {};
const scores = createSmartFormulaColumn([5, 10, 5, 0, -3, '12', '', null, false], { rowAxis });
const groups = createSmartFormulaColumn([1, 2, 1, 2, 1, 1, 1, 1, 1], { rowAxis });
const empty = createSmartFormulaColumn([null, false, '', '7']);
const sources = { scores, groups, empty };

function calculate(formula, row = {}, columns = sources, chargeProjectionWork) {
  return evaluateSmartFormula(parseSmartFormula(formula), id => row[id],
    (_tableId, id) => columns[id], undefined, chargeProjectionWork);
}

test('RANK skips occupied positions after ties and ignores nonnumeric source cells', () => {
  const values = [10, 5, 0, -3];
  const rank = (value, order = '') => calculate(`RANK([@score],[#scores]${order})`, { score: value });
  assert.deepEqual(values.map(value => rank(value)), [1, 2, 4, 5]);
  assert.deepEqual(values.map(value => rank(value, ',0')), [1, 2, 4, 5]);
  assert.deepEqual(values.map(value => rank(value, ',2')), [5, 3, 2, 1]);
  assert.equal(calculate('IFNA(RANK(12,[#scores]),"未找到")'), '未找到');
  assert.equal(calculate('IFERROR(RANK([@score],[#scores]),"无数值")', { score: null }), '无数值');
});

test('LARGE and SMALL count repeated data points as separate positions', () => {
  const formulas = ['LARGE([#scores],1)', 'LARGE([#scores],2)', 'LARGE([#scores],3)', 'LARGE([#scores],5)',
    'SMALL([#scores],1)', 'SMALL([#scores],3)', 'SMALL([#scores],4)', 'SMALL([#scores],5)'];
  assert.deepEqual(formulas.map(formula => calculate(formula)), [10, 5, 5, -3, -3, 5, 5, 10]);
  assert.equal(calculate('LARGE(FILTER([#scores],[#groups]=1),2)'), 5);
  assert.equal(calculate('RANK(5,FILTER([#scores],[#groups]=1),1)'), 2);
});

test('missing order-statistic values follow the existing calculation-error fallback', () => {
  for (const expression of ['LARGE([#scores],0)', 'SMALL([#scores],1.5)', 'LARGE([#scores],6)', 'SMALL([#empty],1)']) {
    assert.equal(calculate(`IFERROR(${expression},"无位次")`), '无位次');
  }
  for (const expression of ['RANK(1)', 'RANK(1,[#scores],0,2)', 'LARGE([#scores])', 'SMALL([#scores],1,2)']) {
    assert.throws(() => parseSmartFormula(expression), /参数/);
  }
});

test('a shared column spends the sort work once and its source order stays intact', () => {
  const values = Array.from({ length: 5000 }, (_, index) => (index * 1237 % 5000) + 1);
  const column = createSmartFormulaColumn(values);
  const projectionBudget = createSmartFormulaArrayBudget(100_000);
  const columns = { scores: column };
  assert.throws(() => calculate('LARGE([#scores],1)', {}, columns, createSmartFormulaArrayBudget(100)), /计算超过限制/);
  assert.equal(calculate('LARGE([#scores],1)', {}, columns, projectionBudget), 5000);
  const parsedRank = parseSmartFormula('RANK([@score],[#scores])');
  for (const score of [1, 5000, 3600, 200, 2500]) {
    assert.equal(evaluateSmartFormula(parsedRank, () => score, () => column, undefined, projectionBudget), 5001 - score);
  }
  assert.equal(calculate('SMALL([#scores],2)', {}, columns, projectionBudget), 2);
  assert.equal(calculate('INDEX([#scores],2)', {}, columns, projectionBudget), 1238);
});
