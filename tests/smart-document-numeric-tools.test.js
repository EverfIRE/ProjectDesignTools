import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateSmartAverageScore, calculateSmartGrowthRate, projectSmartGrowthRates } from '../public/core/smart-document-numeric-tools.js';

test('average score excludes zero by default and always skips empty values', () => {
  assert.equal(calculateSmartAverageScore([8, 0, 4]), 6);
  assert.equal(calculateSmartAverageScore([8, 0, 4], false), 4);
  assert.equal(calculateSmartAverageScore([8, null, 4], false), 6);
  assert.equal(calculateSmartAverageScore([-3, 2]), -0.5);
  assert.equal(calculateSmartAverageScore([0, null]), null);
  assert.equal(calculateSmartAverageScore([0, null], false), 0);
  assert.equal(calculateSmartAverageScore([null, undefined, '8', NaN, Infinity]), null);
});

test('average score remains finite when the sum exceeds the number range', () => {
  assert.equal(calculateSmartAverageScore([Number.MAX_VALUE, Number.MAX_VALUE]), Number.MAX_VALUE);
});

test('comparison results count as zero even when numeric zeros are ignored', () => {
  assert.equal(calculateSmartAverageScore(['相同', 4, 0]), 2);
  assert.equal(calculateSmartAverageScore(['不同', 9, null]), 4.5);
  assert.equal(calculateSmartAverageScore(['相同', null]), 0);
  assert.equal(calculateSmartAverageScore(['不同', 9, 0], false), 3);
});

test('growth uses a numeric ratio and leaves missing or zero baselines empty', () => {
  assert.equal(calculateSmartGrowthRate(12, 8), 0.5);
  assert.equal(calculateSmartGrowthRate(0, 8), -1);
  assert.equal(calculateSmartGrowthRate(8, 8), 0);
  assert.equal(calculateSmartGrowthRate(-4, -8), -0.5);
  assert.equal(calculateSmartGrowthRate(8, 0), null);
  assert.equal(calculateSmartGrowthRate(8, null), null);
  assert.equal(calculateSmartGrowthRate(null, 8), null);
  assert.equal(calculateSmartGrowthRate('8', 8), null);
});

test('growth handles overflowing differences and returns only finite ratios', () => {
  assert.equal(calculateSmartGrowthRate(Number.MAX_VALUE, -Number.MAX_VALUE), -2);
  assert.equal(calculateSmartGrowthRate(Number.MAX_VALUE, Number.MIN_VALUE), null);
});

const project = rows => projectSmartGrowthRates(
  rows.map(([id, date, amount]) => ({ id, values: { date, amount } })),
  { dateFieldId: 'date', valueFieldId: 'amount' },
);

test('monthly growth uses the first record of the prior calendar month', () => {
  const results = project([
    ['firstMarch', '2026-03-28', 8],
    ['earliestMarch', '2026-03-01', 0],
    ['marchWithTime', '2026-03-03T15:30:00', 12],
    ['duplicateMarch', '2026-03-03', 20],
    ['endMarch', '2026-03-31', 10],
    ['firstApril', '2026-04-01', -4],
    ['secondApril', '2026-04-02', 5],
    ['aprilWithTime', '2026-04-03T01:00:00', 24],
    ['endApril', '2026-04-30', 30],
    ['duplicateApril', '2026-04-01', 12],
    ['firstMay', '2026-05-01', -2],
    ['endMay', '2026-05-31', 11],
    ['blankApril', '2026-04-01', null],
    ['noDate', null, 42],
  ]);
  assert.deepEqual(Object.fromEntries(results), {
    firstMarch: 0, earliestMarch: 0, marchWithTime: 0, duplicateMarch: 0, endMarch: 0,
    firstApril: -1.5, secondApril: -0.375, aprilWithTime: 2, endApril: 2.75, duplicateApril: 0.5,
    firstMay: -0.5, endMay: -3.75, blankApril: -1, noDate: 0,
  });
});

test('monthly growth crosses years and uses records from the previous calendar month only', () => {
  const results = project([
    ['january', '2026-01-15', 20],
    ['december', '2025-12-15', 10],
    ['march', '2026-03-15', 40],
    ['april', '2026-04-15', 0],
    ['anotherApril', '2026-04-01', 80],
    ['may', '2026-05-15', 10],
    ['june', '2026-06-15', null],
    ['anotherJune', '2026-06-01', 20],
    ['july', '2026-07-15', 15],
  ]);
  assert.deepEqual(Object.fromEntries(results), {
    january: 1, december: 0, march: 0, april: -1, anotherApril: 1, may: 0, june: -1, anotherJune: 1, july: 0,
  });
});
