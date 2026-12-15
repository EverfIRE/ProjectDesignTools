import assert from 'node:assert/strict';
import test from 'node:test';
import { smartFieldValuesEqual } from '../public/core/smart-document-field-compare.js';

const field = (type, settings) => ({ type, ...settings });
const compare = (left, leftValue, right, rightValue) => smartFieldValuesEqual(left, leftValue, right, rightValue, 'items');
const text = field('text');
const number = field('number');
const choice = field('multiSelect');
const contact = field('contact');

test('comparison distinguishes blank, zero, false and numeric text', () => {
  assert.equal(compare(text, null, choice, []), true);
  assert.equal(compare(text, '', number, null), true);
  assert.equal(compare(text, ' ', text, null), false);
  assert.equal(compare(number, 0, text, ''), false);
  assert.equal(compare(number, 0, field('checkbox'), false), false);
  assert.equal(compare(number, 2, text, '2'), false);
  assert.equal(compare(text, '8', number, 8), false);
  assert.equal(compare(text, '0', number, 0), false);
  assert.equal(compare(text, '12.0', number, 12), false);
  assert.equal(compare(number, 2, field('formula'), 2), true);
});

test('comparison treats a blank numeric field as zero alongside a numeric value', () => {
  assert.equal(compare(number, null, number, 0), true);
  assert.equal(compare(number, 0, field('currency'), null), true);
  assert.equal(compare(number, null, field('formula'), 0), true);
  assert.equal(compare(number, null, number, 12), false);
  assert.equal(compare(number, 8, number, 0), false);
  assert.equal(compare(number, -4, number, -4), true);
  assert.equal(compare(number, null, text, '0'), false);
  assert.equal(compare(number, null, field('checkbox'), false), false);
  assert.equal(compare(text, null, number, 0), false);
});

test('comparison uses stored numbers and dates independently of their display format', () => {
  const precise = field('number', { numberFormat: { decimalPlaces: 2 } });
  assert.equal(compare(precise, 1.23, number, 1.23), true);
  assert.equal(compare(precise, 1.231, precise, 1.232), false);
  const date = field('date', { dateFormat: { showTime: false } });
  assert.equal(compare(date, '2026-11-23', text, '2026-11-23'), false);
  assert.equal(compare(date, '2026-11-23T08:00:00', date, '2026-11-23T09:00:00'), false);
});

test('comparison matches unordered choices and stable contact identities', () => {
  assert.equal(compare(choice, ['蓝', '红'], choice, ['红', '蓝']), true);
  assert.equal(compare(choice, ['甲', '乙'], choice, ['甲']), false);
  assert.equal(compare(choice, ['甲'], field('select'), '甲'), false);
  const current = [{ id: 'person1', name: '甲' }, { id: 'person2', name: '乙' }];
  const renamed = [{ id: 'person2', name: '乙' }, { id: 'person1', name: '新甲' }];
  assert.equal(compare(contact, current, contact, renamed), true);
  assert.equal(compare(contact, current, contact, [{ ...current[0], id: 'other' }, current[1]]), false);
  assert.equal(compare(contact, [current[0]], field('createdBy'), { ...current[0], name: '新甲' }), true);
});

test('relationship equality uses member IDs within the target table', () => {
  const link = tableId => field('recordLink', { recordLinkSettings: { tableId } });
  assert.equal(compare(link('people'), ['a', 'b'], link('people'), ['b', 'a']), true);
  assert.equal(compare(link('people'), ['a'], link('other'), ['a']), false);
  assert.equal(compare(link('items'), ['a'], field('recordLink'), ['a']), true);
  assert.equal(compare(link('people'), ['a'], choice, ['a']), false);
});

test('relationship equality keeps matching table and record IDs scoped to their source files', () => {
  const link = sourceResourceId => field('recordLink', { recordLinkSettings: { tableId: 'catalog', sourceResourceId } });
  assert.equal(compare(link('file_one'), ['a'], link('file_two'), ['a']), false);
  assert.equal(compare(link('file_one'), ['a'], link(), ['a']), false);
  assert.equal(compare(link('file_one'), ['a', 'b'], link('file_one'), ['b', 'a']), true);
});

test('link and attachment display names do not replace their identities', () => {
  const url = field('url');
  assert.equal(compare(url, { label: '旧名称', address: 'https://example.test' }, url, {
    label: '新名称', address: 'https://example.test',
  }), true);
  assert.equal(compare(url, { label: '同名', address: 'https://example.test' }, url, {
    label: '同名', address: 'https://example.test/other',
  }), false);
  const media = field('attachment');
  assert.equal(compare(media, [{ name: '图一', url: 'https://example.test/file' }], media, [
    { name: '改名', url: 'https://example.test/file' },
  ]), true);
  assert.equal(compare(media, [{ name: '图一', url: 'https://example.test/file' }], media, [
    { name: '图一', url: 'https://example.test/other' },
  ]), false);
});
