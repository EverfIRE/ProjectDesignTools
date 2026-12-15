import { smartDateParts } from './smart-document-temporal.js';

const heavenlyStems = '甲乙丙丁戊己庚辛壬癸';
const earthlyBranches = '子丑寅卯辰巳午未申酉戌亥';
const zodiac = [
  ['鼠', '🐭'], ['牛', '🐮'], ['虎', '🐯'], ['兔', '🐰'], ['龙', '🐲'], ['蛇', '🐍'],
  ['马', '🐴'], ['羊', '🐑'], ['猴', '🐵'], ['鸡', '🐔'], ['狗', '🐶'], ['猪', '🐷'],
];
const constellations = [
  [120, '水瓶座', '♒️'], [219, '双鱼座', '♓️'], [321, '白羊座', '♈️'], [420, '金牛座', '♉️'],
  [521, '双子座', '♊️'], [622, '巨蟹座', '♋️'], [723, '狮子座', '♌️'], [823, '处女座', '♍️'],
  [923, '天秤座', '♎️'], [1024, '天蝎座', '♏️'], [1123, '射手座', '♐️'], [1222, '摩羯座', '♑️'],
];

export const SMART_CONSTELLATION_SYMBOLS = Object.freeze(
  Object.fromEntries(constellations.map(([, label, symbol]) => [label, symbol])),
);
export const SMART_ZODIAC_AVATAR_LABELS = Object.freeze(
  Object.fromEntries(zodiac.map(([label, avatar]) => [avatar, label])),
);

export function parseSmartDateValue(value, mode) {
  const parts = smartDateParts(value);
  if (!parts) return null;
  const [year, month, day] = parts.day.split('-').map(Number);
  if (mode === 'leapYear') {
    // WPS retains the 1900 spreadsheet year exception for the result label.
    const leap = year === 1900 || year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    return leap ? '闰年' : '平年';
  }
  if (mode === 'constellation') {
    const monthDay = month * 100 + day;
    return (constellations.findLast(([start]) => monthDay >= start) ?? constellations.at(-1))[1];
  }
  // The cycle follows the Gregorian year used by this field tool. Year 4 is 甲子.
  const cycle = (year + 56) % 60;
  const branch = cycle % earthlyBranches.length;
  if (mode === 'sexagenary') return heavenlyStems[cycle % heavenlyStems.length] + earthlyBranches[branch] + '年';
  if (mode === 'zodiac') return zodiac[branch][0] + '年';
  if (mode === 'zodiacAvatar') return zodiac[branch][1];
  return null;
}
