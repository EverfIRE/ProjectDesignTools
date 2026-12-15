const lowerDigits = '零一二三四五六七八九';
const dbNum1Digits = '〇一二三四五六七八九';
const upperDigits = '零壹贰叁肆伍陆柒捌玖';
const lowerPlaces = ['', '十', '百', '千'];
const upperPlaces = ['', '拾', '佰', '仟'];
const groupPlaces = ['', '万', '亿', '万亿'];
const dbNum1GroupPlaces = ['', '万', '亿', '兆'];
const integerLimit = 10 ** (4 * groupPlaces.length);

// Start from the stored number's canonical decimal, including exponent notation.
function decimalParts(magnitude) {
  const [mantissa, exponent = '0'] = String(magnitude).split('e');
  const [integer, fraction = ''] = mantissa.split('.');
  const digits = integer + fraction;
  const point = integer.length + Number(exponent);
  if (point <= 0) return ['0', '0'.repeat(-point) + digits];
  if (point >= digits.length) return [digits.padEnd(point, '0'), ''];
  return [digits.slice(0, point), digits.slice(point)];
}

function groupText(group, digits, places) {
  let text = '', zero = false;
  for (let index = 0; index < group.length; index++) {
    const digit = +group[index];
    if (digit === 0) {
      zero = !!text;
      continue;
    }
    if (zero) text += digits[0];
    text += digits[digit] + places[group.length - index - 1];
    zero = false;
  }
  return text;
}

function digitText(value, digits) {
  return Array.from(value, digit => digits[+digit]).join('');
}

function integerText(integer, digits, places, dbNum1 = false) {
  const units = dbNum1 ? dbNum1GroupPlaces : groupPlaces;
  const groups = [];
  for (let end = integer.length; end > 0;) {
    const start = groups.length === units.length - 1 ? 0 : Math.max(0, end - 4);
    groups.push(integer.slice(start, end));
    end = start;
  }
  let text = '', zero = false;
  for (let index = groups.length - 1; index >= 0; index--) {
    const group = groups[index];
    // WPS renders a 兆 group of more than four digits digit by digit.
    const part = group.length > 4 ? digitText(group, digits) : groupText(group, digits, places);
    if (!part) {
      zero = !!text;
      continue;
    }
    if (text && (group.startsWith('0') || !dbNum1 && zero)) text += digits[0];
    text += part + units[index];
    zero = false;
  }
  return text || digits[0];
}

function moneyText(integer, fraction, negative) {
  const cents = BigInt(integer + fraction.slice(0, 2).padEnd(2, '0')) + (Number(fraction[2]) >= 5 ? 1n : 0n);
  const amount = integerText(String(cents / 100n), upperDigits, upperPlaces) + '圓';
  const jiao = Number(cents / 10n % 10n);
  const fen = Number(cents % 10n);
  const sign = negative && cents !== 0n ? '负' : '';
  if (!jiao && !fen) return sign + amount + '整';
  const angle = jiao ? upperDigits[jiao] + '角' : upperDigits[0];
  return sign + amount + angle + (fen ? upperDigits[fen] + '分' : '');
}

export function formatSmartChineseNumber(value, mode) {
  if (!Number.isFinite(value)) return null;
  const magnitude = Math.abs(value);
  const dbNum1 = mode === 'dbnum1';
  if (!dbNum1 && magnitude >= integerLimit) return null;
  const [integer, fraction] = decimalParts(magnitude);
  if (mode === 'money') return moneyText(integer, fraction, value < 0);
  const digits = dbNum1 ? dbNum1Digits : mode === 'upper' ? upperDigits : lowerDigits;
  const places = mode === 'upper' ? upperPlaces : lowerPlaces;
  const decimal = fraction ? (dbNum1 ? '.' : '点') + digitText(fraction, digits) : '';
  return (value < 0 ? '负' : '') + integerText(integer, digits, places, dbNum1) + decimal;
}
