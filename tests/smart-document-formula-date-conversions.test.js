import assert from 'node:assert/strict';
import test from 'node:test';
import * as format from '../public/core/smart-document-formula-format.js';
import { SmartFormulaCalculationError } from '../public/core/smart-document-formula-error.js';
import { evaluateSmartFormula, parseSmartFormula } from '../public/core/smart-document-formula.js';

const { smartFormulaTime, smartFormulaTimeValue, smartFormulaDateValue, smartFormulaDays } = format;

test('TIME carries overflowing units and wraps the result within one day', () => {
  assert.equal(typeof smartFormulaTime, 'function');
  assert.equal(smartFormulaTime(12, 0, 0), 0.5);
  assert.equal(smartFormulaTime(27, 0, 0), 0.125);
  assert.equal(smartFormulaTime(0, 750, 0), 12.5 / 24);
  assert.equal(smartFormulaTime(23, 60, 1), 1 / 86_400);
  assert.equal(smartFormulaTime(1.9, 0, 0), 1 / 24);
  assert.throws(() => smartFormulaTime(-1, 120, 0), SmartFormulaCalculationError);
  assert.throws(() => smartFormulaTime(0, 0, 32768), SmartFormulaCalculationError);
});

test('TIME treats each explicitly empty argument position as zero', () => {
  for (const [source, expected] of [
    ['=TIME(7,,)', 7 / 24],
    ['=TIME(,15,)', 15 / 1440],
    ['=TIME(, ,5)', 5 / 86400],
    ['=TIME(,,)', 0],
    ['=TIME(2+5,,30)', 25_230 / 86_400],
    ['=TEXT(TIME(7,,),"hh:mm:ss")', '07:00:00'],
  ]) {
    assert.equal(evaluateSmartFormula(parseSmartFormula(source)), expected, source);
  }
});

test('TIME still needs three positions and leaves other functions’ arity rules in place', () => {
  for (const source of ['TIME()', 'TIME(7)', 'TIME(7,)', 'TIME(7,,0,)', 'DATE(2026,,25)', 'IF(TRUE,,0)']) {
    assert.throws(() => parseSmartFormula(source), /公式(?:参数数量无效|表达式无效)/u, source);
  }
});

test('TIME argument omissions preserve formula length and token limits', () => {
  assert.throws(() => parseSmartFormula('TIME(7,,)'.padEnd(2049)), /公式须为 1–2048 个字符/u);
  const tokens = new Array(87).fill('TIME(,,)').join(',');
  assert.throws(() => parseSmartFormula(`SUM(${tokens})`), /公式过于复杂/u);
});

test('TIMEVALUE reads 24-hour and AM/PM clocks and drops an explicitly supplied date', () => {
  assert.equal(typeof smartFormulaTimeValue, 'function');
  assert.equal(smartFormulaTimeValue('6:45 PM'), 18.75 / 24);
  assert.equal(smartFormulaTimeValue('12:00 AM'), 0);
  assert.equal(smartFormulaTimeValue(' 2024/2/29 12:00 PM '), 0.5);
  assert.equal(smartFormulaTimeValue('2024-02-28T18:30:00Z'), 2.5 / 24);
  for (const input of ['2024-02-29', '24:00', '13:00 AM', '12:60', 0.5]) {
    assert.throws(() => smartFormulaTimeValue(input), SmartFormulaCalculationError);
  }
});

test('DATEVALUE accepts explicit year-first date text and excludes the clock from the serial', () => {
  assert.equal(typeof smartFormulaDateValue, 'function');
  for (const input of ['2024/2/29', '2024-2-29', '2024年2月29日 21:32', '2024-02-29T23:58:59', '2024-02-28T18:30:00Z']) {
    assert.equal(smartFormulaDateValue(input), 45351);
  }
  assert.equal(smartFormulaDateValue('1900/1/1'), 1);
  assert.equal(smartFormulaDateValue('9999-12-31'), 2958465);
  for (const input of ['02/03/2024', '24/2/29', '2024/2/30', '2024-2/29', '2024-02-29 噪声', '1900-02-29', '1899-12-31', 45351]) {
    assert.throws(() => smartFormulaDateValue(input), SmartFormulaCalculationError);
  }
});

test('DAYS subtracts end minus start, preserving numeric fractions and ignoring text clocks', () => {
  assert.equal(typeof smartFormulaDays, 'function');
  assert.equal(smartFormulaDays('2024年3月1日 01:02:03', '2024/2/28 23:15:00'), 2);
  assert.equal(smartFormulaDays('2024/2/28', '2024-03-01'), -2);
  assert.equal(smartFormulaDays(5.5, 2.25), 3.25);
  assert.equal(smartFormulaDays(45351.5, '2024/2/29 23:59:00'), 0.5);
  assert.throws(() => smartFormulaDays(-1, 2), SmartFormulaCalculationError);
  assert.throws(() => smartFormulaDays('2024/2/30', '2024/2/29'), SmartFormulaCalculationError);
});
