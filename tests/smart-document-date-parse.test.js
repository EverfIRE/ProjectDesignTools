import assert from 'node:assert/strict';
import test from 'node:test';
import {
  parseSmartDateValue, SMART_CONSTELLATION_SYMBOLS, SMART_ZODIAC_AVATAR_LABELS,
} from '../public/core/smart-document-date-parse.js';

test('leap year follows Gregorian century rules and preserves WPS 1900 compatibility', () => {
  const dates = ['1900-01-01', '2000-02-29', '2024-12-31', '2026-01-01', '2100-02-28'];
  assert.deepEqual(dates.map(date => parseSmartDateValue(date, 'leapYear')), [
    '闰年', '闰年', '闰年', '平年', '平年',
  ]);
});

test('zodiac and sexagenary names use the Gregorian year throughout the year', () => {
  const dates = ['1900-12-31', '2023-12-31', '2024-01-01', '2024-02-04', '2024-02-09', '2024-02-10'];
  assert.deepEqual(dates.map(date => parseSmartDateValue(date, 'zodiac')), [
    '鼠年', '兔年', '龙年', '龙年', '龙年', '龙年',
  ]);
  assert.deepEqual(dates.map(date => parseSmartDateValue(date, 'sexagenary')), [
    '庚子年', '癸卯年', '甲辰年', '甲辰年', '甲辰年', '甲辰年',
  ]);
  assert.equal(parseSmartDateValue('0001-01-01', 'sexagenary'), '辛酉年');
  assert.equal(parseSmartDateValue('9999-12-31', 'sexagenary'), '己亥年');
});

test('constellations change at the observed boundaries and wrap around the calendar year', () => {
  const dates = ['2024-03-20T23:59:59', '2024-03-21', '2024-06-21', '2024-06-22',
    '2024-12-21', '2024-12-22', '2025-01-01', '2025-01-19', '2025-01-20'];
  assert.deepEqual(dates.map(date => parseSmartDateValue(date, 'constellation')), [
    '双鱼座', '白羊座', '双子座', '巨蟹座', '射手座', '摩羯座', '摩羯座', '摩羯座', '水瓶座',
  ]);
  assert.ok(SMART_CONSTELLATION_SYMBOLS.白羊座.startsWith('♈'));
  assert.equal(Object.keys(SMART_CONSTELLATION_SYMBOLS).length, 12);
});

test('all twelve zodiac avatars have a distinct native emoji and an accessible name', () => {
  const avatars = Array.from({ length: 12 }, (_, index) => parseSmartDateValue(`${2020 + index}-01-01`, 'zodiacAvatar'));
  assert.equal(new Set(avatars).size, 12);
  assert.deepEqual(avatars.map(avatar => SMART_ZODIAC_AVATAR_LABELS[avatar]), [...'鼠牛虎兔龙蛇马羊猴鸡狗猪']);
  assert.match(avatars[4], /^\p{Extended_Pictographic}/u);
});

test('invalid or empty source values and unknown modes produce no result', () => {
  for (const mode of ['leapYear', 'zodiac', 'sexagenary', 'constellation', 'zodiacAvatar']) {
    for (const value of [null, '', '1900-02-29', '2026-02-29', '2024-01-01T24:00:00', '2024-01-01T00:00:00Z']) {
      assert.equal(parseSmartDateValue(value, mode), null);
    }
  }
  assert.equal(parseSmartDateValue('2024-01-01', 'invalid'), null);
});
