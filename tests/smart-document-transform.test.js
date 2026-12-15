import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateSmartTransform, isSmartTransformSource, normalizeSmartTransformSettings } from '../public/core/smart-document-transform.js';

const convert = (type, mode, value) => evaluateSmartTransform(type, { sourceFieldId: 'source', mode }, value);

test('uses the verified defaults and requires a choice for word case', () => {
  for (const [type, mode] of [['phoneFormat', 'space'], ['dateConvert', 'weekday'], ['numberUnit', 'tenThousand']]) {
    assert.deepEqual(normalizeSmartTransformSettings(type, { sourceFieldId: 's-1' }), { sourceFieldId: 's-1', mode });
  }
  assert.throws(() => normalizeSmartTransformSettings('wordCase', { sourceFieldId: 'source' }), /mode/u);
  assert.throws(() => normalizeSmartTransformSettings('dateConvert', { sourceFieldId: 'source', mode: 'hyphen' }), /mode/u);
  assert.throws(() => normalizeSmartTransformSettings('dateConvert', { sourceFieldId: '__proto__' }), /sourceFieldId/u);
  assert.throws(() => normalizeSmartTransformSettings('dateConvert', { sourceFieldId: 'source', option: true }), /option/u);
  assert.throws(() => normalizeSmartTransformSettings('dateConvert', { sourceFieldId: 'source', '': 1 }), /未知的转换设置/u);
});

test('limits source choices to compatible canonical field types', () => {
  assert.equal(isSmartTransformSource('phoneFormat', { type: 'phone' }), true);
  assert.equal(isSmartTransformSource('phoneFormat', { type: 'number' }), false);
  assert.equal(isSmartTransformSource('dateConvert', { type: 'updatedAt' }), true);
  assert.equal(isSmartTransformSource('dateConvert', { type: 'time' }), false);
  assert.equal(isSmartTransformSource('wordCase', { type: 'longText' }), true);
  assert.equal(isSmartTransformSource('wordCase', { type: 'attachment' }), false);
  assert.equal(isSmartTransformSource('numberUnit', { type: 'currency' }), true);
  assert.equal(isSmartTransformSource('numberUnit', { type: 'percent' }), false);
});

test('formats a mainland mobile number in groups of three, four and four', () => {
  assert.equal(convert('phoneFormat', 'space', '13800138000'), '138 0013 8000');
  assert.equal(convert('phoneFormat', 'hyphen', ' 138 0013 8000 '), '138-0013-8000');
  assert.equal(convert('phoneFormat', 'space', '138-0013-8000'), '138 0013 8000');
  for (const value of ['138-0013 8000', '+86 13800138000', '12345678901', 13800138000, null]) {
    assert.equal(convert('phoneFormat', 'space', value), null);
  }
});

test('converts valid Shanghai dates into all seven date formats', () => {
  const expected = { weekday: '星期六', month: '06 月', yearMonth: '2024-06', quarter: 'Q2',
    yearQuarter: '2024-Q2', year: '2024 年', time: '09:07' };
  for (const [mode, value] of Object.entries(expected)) {
    assert.equal(convert('dateConvert', mode, '2024-06-01T09:07:45'), value);
  }
  assert.equal(convert('dateConvert', 'weekday', '2026-02-28T16:03:04.000Z'), '星期日');
  assert.equal(convert('dateConvert', 'time', '2026-02-28T16:03:04.000Z'), '00:03');
  assert.equal(convert('dateConvert', 'time', '2024-02-29'), '00:00');
  assert.equal(convert('dateConvert', 'month', '2025-02-29'), null);
  assert.equal(convert('dateConvert', 'month', '2025-02-29T03:00:00.000Z'), null);
});

test('changes Unicode word case while preserving spaces and punctuation', () => {
  assert.equal(convert('wordCase', 'upper', 'École, grüße! 中文'), 'ÉCOLE, GRÜSSE! 中文');
  assert.equal(convert('wordCase', 'lower', 'ÉCOLE, GRÜßE! 中文'), 'école, grüße! 中文');
  assert.equal(convert('wordCase', 'capitalized', '  éCOLE, hELLO-world! 中文'), '  École, Hello-World! 中文');
  assert.equal(convert('wordCase', 'upper', ''), null);
  assert.equal(convert('wordCase', 'upper', 12), null);
  assert.equal(convert('wordCase', null, 'hello'), null);
});

test('scales finite numbers to the selected unit and rounds display to two decimals', () => {
  assert.equal(convert('numberUnit', 'tenThousand', 123456), '12.35万');
  assert.equal(convert('numberUnit', 'million', -1250000), '-1.25百万');
  assert.equal(convert('numberUnit', 'hundredMillion', 300000000), '3亿');
  assert.equal(convert('numberUnit', 'tenThousand', -1), '0万');
  assert.equal(convert('numberUnit', 'tenThousand', 0), '0万');
  for (const value of [NaN, Infinity, '10000', null]) assert.equal(convert('numberUnit', 'tenThousand', value), null);
});

test('find and replace settings preserve literal whitespace and validate subtype keys', () => {
  const replacement = { sourceFieldId:'source', searchText:' \t', replacementText:' $& ' };
  assert.deepEqual(normalizeSmartTransformSettings('textReplace', replacement), replacement);
  assert.deepEqual(normalizeSmartTransformSettings('textReplace', { sourceFieldId:'source', searchText:' ' }),
    { sourceFieldId:'source', searchText:' ', replacementText:'' });
  for (const [settings, error] of [
    [{ sourceFieldId:'source', searchText:'' }, /searchText/],
    [{ sourceFieldId:'source', searchText:'x', replacementText:null }, /replacementText/],
    [{ sourceFieldId:'source', searchText:'x\u0000y' }, /searchText/],
    [{ sourceFieldId:'source', searchText:'x'.repeat(32768) }, /searchText/],
    [{ sourceFieldId:'source', searchText:'x', replacementText:'y'.repeat(32768) }, /replacementText/],
    [{ ...replacement, mode:'upper' }, /mode/],
  ]) assert.throws(() => normalizeSmartTransformSettings('textReplace', settings), error);
  for (const type of ['text', 'date', 'contact', 'recordLink', 'attachment', 'textReplace']) {
    assert.equal(isSmartTransformSource('textReplace', { type }), true);
  }
  assert.equal(isSmartTransformSource('textReplace', undefined), false);
});

test('replacement replaces literal occurrences globally and bounds expansion', () => {
  const replace = (value, searchText, replacementText) =>
    evaluateSmartTransform('textReplace', { sourceFieldId:'source', searchText, replacementText }, value);
  assert.equal(replace('  X. x. X.  ', 'X.', '$&'), '  $& x. $&  ');
  assert.equal(replace(' X  X ', 'X', ''), '    ');
  assert.equal(replace('aaaa', 'aa', 'x'), 'xx');
  assert.equal(replace('a', 'a', ''), null);
  assert.equal(replace('', 'a', 'b'), null);
  assert.equal(replace('a', 'a', 'z'.repeat(32767)).length, 32767);
  assert.equal(replace('aa', 'a', 'z'.repeat(32767)), null);
  assert.equal(replace('x'.repeat(32767), 'x', 'y'.repeat(32767)), null);
});

test('countdown has one date source and uses calendar days rather than elapsed time', () => {
  const settings = { sourceFieldId:'deadline' };
  assert.deepEqual(normalizeSmartTransformSettings('countdown', settings), settings);
  assert.throws(() => normalizeSmartTransformSettings('countdown', { ...settings, mode:'weekday' }), /mode/);
  assert.equal(isSmartTransformSource('countdown', { type:'date' }), true);
  for (const type of ['createdAt', 'text', 'time', 'countdown']) assert.equal(isSmartTransformSource('countdown', { type }), false);
  const countdown = (value, today = '2024-02-29') => evaluateSmartTransform('countdown', settings, value, today);
  assert.equal(countdown('2024-02-28T23:59:59'), '1 天前');
  assert.equal(countdown('2024-02-29T23:59:59'), '今天');
  assert.equal(countdown('2024-03-01'), '1 天后');
  assert.equal(countdown('2024-03-01', '2024-03-01'), '今天');
  assert.equal(countdown(null), null);
});

test('week fields accept only date sources and preserve their verified mode defaults', () => {
  for (const [type, mode] of [['yearWeek', 'week'], ['monthWeek', 'firstDay']]) {
    assert.deepEqual(normalizeSmartTransformSettings(type, { sourceFieldId:'date' }), { sourceFieldId:'date', mode });
    assert.equal(isSmartTransformSource(type, { type:'date' }), true);
    for (const other of ['createdAt', 'updatedAt', 'text']) assert.equal(isSmartTransformSource(type, { type:other }), false);
  }
  assert.throws(() => normalizeSmartTransformSettings('monthWeek', { sourceFieldId:'date', mode:'range' }), /mode/);
  assert.throws(() => normalizeSmartTransformSettings('yearWeek', { sourceFieldId:'date', mode:'firstDay' }), /mode/);
});

test('annual ISO weeks cover cross-year ranges and ignore the source time of day', () => {
  assert.equal(convert('yearWeek', undefined, '2025-06-09'), '第24周');
  assert.equal(convert('yearWeek', 'range', '2025-06-15T23:59:59'), '24周 06.09-06.15');
  assert.equal(convert('yearWeek', 'yearWeek', '2025-06-11'), '2025年第24周');
  assert.equal(convert('yearWeek', 'yearWeek', '2021-01-01'), '2020年第53周');
  assert.equal(convert('yearWeek', 'range', '2021-01-03'), '53周 12.28-01.03');
  assert.equal(convert('yearWeek', 'yearWeek', '2021-01-04'), '2021年第1周');
  assert.equal(convert('yearWeek', 'yearWeek', '2024-12-30'), '2025年第1周');
  assert.equal(convert('yearWeek', 'yearWeek', '0001-01-01'), '0001年第1周');
  assert.equal(convert('yearWeek', 'range', '9999-12-31'), '52周 12.27-01.02');
  assert.equal(convert('yearWeek', 'week', '2025-02-29'), null);
});

test('monthly first-day weeks use seven-day blocks and include the source month', () => {
  const input = ['2026-01-01', '2026-01-05', '2026-01-07T23:59:59', '2026-01-08', '2026-01-14', '2026-01-15',
    '2026-03-01', '2026-03-02', '2026-03-07', '2026-03-08', '2026-03-14', '2026-03-15', '2026-03-31'];
  assert.deepEqual(input.map(day => convert('monthWeek', 'firstDay', day)), [
    '1月第1周', '1月第1周', '1月第1周', '1月第2周', '1月第2周', '1月第3周',
    '3月第1周', '3月第1周', '3月第1周', '3月第2周', '3月第2周', '3月第3周', '3月第5周',
  ]);
  assert.equal(convert('monthWeek', undefined, '2026-01-05'), '1月第1周');
  assert.equal(convert('monthWeek', 'firstDay', null), null);
});

test('monthly natural weeks begin on the first Monday and include the source month', () => {
  const input = ['2026-01-01', '2026-01-04', '2026-01-05', '2026-01-11T23:59:59', '2026-01-12', '2026-01-31',
    '2026-03-01', '2026-03-02', '2026-03-31', '2024-04-01'];
  assert.deepEqual(input.map(day => convert('monthWeek', 'naturalWeek', day)), [
    null, null, '1月第1周', '1月第1周', '1月第2周', '1月第4周',
    null, '3月第1周', '3月第5周', '4月第1周',
  ]);
});
