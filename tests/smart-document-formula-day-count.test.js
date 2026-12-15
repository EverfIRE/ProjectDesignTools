import assert from 'node:assert/strict';
import test from 'node:test';
import * as format from '../public/core/smart-document-formula-format.js';
import { SmartFormulaCalculationError } from '../public/core/smart-document-formula-error.js';

const { smartFormulaDays360, smartFormulaYearFrac } = format;

test('DAYS360 distinguishes US rollover and the European adjustment of day 31', () => {
  assert.equal(typeof smartFormulaDays360, 'function');
  assert.equal(smartFormulaDays360('2024-01-29', '2024-03-31'), 62);
  assert.equal(smartFormulaDays360('2024/1/29', '2024年3月31日', true), 61);
  assert.equal(smartFormulaDays360('2024-03-31', '2024-01-29', false), -61);
  assert.equal(smartFormulaDays360('2024-01-30', '2024-02-01'), 1);
  assert.equal(smartFormulaDays360('2024-01-01', '2024-12-31'), 360);
});

test('DAYS360 follows the stated AirScript day-31 rule at a leap-day endpoint', () => {
  assert.equal(typeof smartFormulaDays360, 'function');
  assert.equal(smartFormulaDays360('2024-02-29', '2024-03-31'), 32);
  assert.equal(smartFormulaDays360('2024-02-29', '2024-03-31', true), 31);
  assert.equal(smartFormulaDays360('2023-01-31', '2023-02-28'), 28);
});

test('YEARFRAC accepts all five basis codes and excludes time fractions', () => {
  assert.equal(typeof smartFormulaYearFrac, 'function');
  const start = '2024-01-01T17:00:00', end = '2024-07-01T01:00:00';
  const expected = [0.5, 182 / 366, 182 / 360, 182 / 365, 0.5];
  assert.equal(smartFormulaYearFrac(start, end), 0.5);
  assert.deepEqual(expected.map((_, basis) => smartFormulaYearFrac(start, end, basis)), expected);
  assert.equal(smartFormulaYearFrac(45292.75, 45474.25, 1.9), 182 / 366);
  assert.equal(smartFormulaYearFrac('2022-03-10', '2022-11-10'), 240 / 360);
  assert.equal(smartFormulaYearFrac('2022-03-10', '2022-11-10', 3), 245 / 365);
  assert.throws(() => smartFormulaYearFrac(start, end, 5), SmartFormulaCalculationError);
  assert.throws(() => smartFormulaYearFrac('2024-02-30', end), SmartFormulaCalculationError);
});

test('YEARFRAC basis 0 applies the separate OpenFormula February adjustments', () => {
  assert.equal(typeof smartFormulaYearFrac, 'function');
  assert.equal(smartFormulaYearFrac('2024-02-29', '2024-03-31', 0), 31 / 360);
  assert.equal(smartFormulaYearFrac('2023-02-28', '2024-02-29', 0), 1);
  assert.equal(smartFormulaYearFrac('2023-02-28', '2024-02-29', 4), 361 / 360);
});

test('YEARFRAC basis 1 follows the documented actual-year denominator convention', () => {
  assert.equal(typeof smartFormulaYearFrac, 'function');
  assert.equal(smartFormulaYearFrac('2024-01-01', '2024-02-29', 1), 59 / 366);
  assert.equal(smartFormulaYearFrac('2024-07-01', '2024-08-01', 1), 31 / 365);
  assert.equal(smartFormulaYearFrac('2024-12-31', '2025-01-03', 1), 3 / 366);
  assert.equal(smartFormulaYearFrac('2023-07-01', '2025-07-01', 1), 731 / ((365 + 366 + 365) / 3));
  assert.equal(smartFormulaYearFrac('2025-07-01', '2023-07-01', 1), 731 / ((365 + 366 + 365) / 3));
});
