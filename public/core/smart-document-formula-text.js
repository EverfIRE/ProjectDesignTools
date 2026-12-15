import { SMART_FORMULA_NA, SmartFormulaCalculationError } from './smart-document-formula-error.js';

const surrogateRange = /[\uD800-\uDFFF]/u;
const anyCharacters = Symbol('any characters');
const singleCharacter = Symbol('single character');
const lowercase = character => character.toLowerCase();

export function compileSmartFormulaWildcard(value, ignoreCase = false) {
  const source = ignoreCase ? Array.from(value, lowercase) : Array.from(value);
  const pattern = [];
  for (let index = 0; index < source.length; index++) {
    const char = source[index];
    if (char === '~' && ['~', '*', '?'].includes(source[index + 1])) pattern.push(source[++index]);
    else if (char === '*') {
      if (pattern.at(-1) !== anyCharacters) pattern.push(anyCharacters);
    } else pattern.push(char === '?' ? singleCharacter : char);
  }
  return pattern;
}

export function matchesSmartFormulaWildcard(value, pattern, charge, ignoreCase = false) {
  if (typeof value !== 'string') return false;
  charge(value.length);
  const text = ignoreCase ? Array.from(value, lowercase) : Array.from(value);
  let offset = 0, index = 0, star = -1, resume = 0;
  while (offset < text.length) {
    charge(1);
    const token = pattern[index];
    if (token === singleCharacter || token === text[offset]) { offset++; index++; }
    else if (token === anyCharacters) { star = index++; resume = offset; }
    else if (star !== -1) { index = star + 1; offset = ++resume; }
    else return false;
  }
  while (pattern[index] === anyCharacters) index++;
  return index === pattern.length;
}

const escapedLiteral = value => value.replace(/[.*+?^{}$()|[\]\\]/g, '\\$&');

function searchSegments(needle) {
  const segments = [];
  let segment = { pattern: '', width: 0, question: false };
  for (let index = 0; index < needle.length; index++) {
    const character = needle[index];
    if (character === '~' && ['*', '?', '~'].includes(needle[index + 1])) {
      segment.pattern += escapedLiteral(needle[++index]);
    } else if (character === '*') {
      if (!segments.length || segment.width) segments.push(segment);
      segment = { pattern: '', width: 0, question: false };
      continue;
    } else if (character === '?') {
      segment.pattern += '.';
      segment.question = true;
    } else {
      segment.pattern += escapedLiteral(character);
    }
    segment.width++;
  }
  segments.push(segment);
  return segments;
}

function findSearchSegment(text, { pattern, width, question }, chargeWork) {
  if (!question) {
    const match = new RegExp(pattern, 'iu').exec(text);
    chargeWork(match ? match.index + match[0].length : text.length);
    return match;
  }
  const expression = new RegExp(pattern, 'isuy');
  for (let offset = 0; offset + width <= text.length;) {
    chargeWork(width);
    expression.lastIndex = offset;
    const match = expression.exec(text);
    if (match) return match;
    offset += text.codePointAt(offset) > 0xffff ? 2 : 1;
  }
}

export function searchSmartFormulaText(needle, source, start = 1, chargeWork = () => {}, name = 'SEARCH') {
  if (!Number.isSafeInteger(start) || start < 1 || start > Math.max(1, source.length)) {
    throw new SmartFormulaCalculationError(`${name} 的开始位置超出文本范围`);
  }
  chargeWork(needle.length);
  const segments = searchSegments(needle);
  let remaining = source.slice(start - 1), position = segments[0].width === 0 ? start : undefined;
  // Search fixed-length pieces separated by '*'. The earliest piece match always
  // leaves the longest remaining suffix, so wildcard matching needs no backtracking.
  for (const segment of segments) {
    if (!segment.width) continue;
    const match = findSearchSegment(remaining, segment, chargeWork);
    if (!match) throw new SmartFormulaCalculationError(`${name} 找不到指定的文本`);
    position ??= start + match.index;
    remaining = remaining.slice(match.index + match[0].length);
  }
  return position;
}

export function halfwidthSmartFormulaText(text, chargeWork = () => {}) {
  chargeWork(text.length);
  return text.replace(/[\u3000\uff01-\uff5e]/g, character => character === '\u3000'
    ? ' ' : String.fromCharCode(character.charCodeAt(0) - 0xfee0));
}

const unsupportedByteCharacter = /[^\u0000-\u007f\u3000-\u303f\u4e00-\u9fff\uff01-\uff60\uffe0-\uffe6]/u;

function validateByteText(name, text, chargeWork) {
  chargeWork(text.length);
  const match = unsupportedByteCharacter.exec(text);
  if (match) {
    const codePoint = match[0].codePointAt(0).toString(16).toUpperCase().padStart(4, '0');
    throw new SmartFormulaCalculationError(`${name} 的简体中文按字节计算暂不支持 U+${codePoint}`);
  }
}

function byteOffsets(name, text, chargeWork) {
  validateByteText(name, text, chargeWork);
  chargeWork(text.length);
  const offsets = new Uint32Array(text.length + 1);
  for (let index = 0; index < text.length; index++) {
    offsets[index + 1] = offsets[index] + (text.charCodeAt(index) < 128 ? 1 : 2);
  }
  return offsets;
}

function firstCharacterBoundary(offsets, byte) {
  let low = 0, high = offsets.length - 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (offsets[middle] < byte) low = middle + 1;
    else high = middle;
  }
  return low;
}

export function sliceSmartFormulaByteText(text, start, count, chargeWork = () => {}) {
  if (!Number.isSafeInteger(start) || start < 1) throw new SmartFormulaCalculationError('MIDB 的起始字节须为正整数');
  if (!Number.isSafeInteger(count) || count < 0) throw new SmartFormulaCalculationError('MIDB 的字节数须为非负整数');
  const offsets = byteOffsets('MIDB', text, chargeWork);
  const length = offsets.at(-1), begin = start - 1;
  if (!count || begin >= length) return '';
  const end = begin + Math.min(count, length - begin);
  const first = firstCharacterBoundary(offsets, begin), last = firstCharacterBoundary(offsets, end);
  // A single remaining byte of a wide character occupies one ordinary space.
  const leading = offsets[first] > begin ? ' ' : '';
  const partialEnd = offsets[last] > end;
  return leading + text.slice(first, last - Number(partialEnd)) + (partialEnd ? ' ' : '');
}

export function findSmartFormulaByteText(name, needle, source, start = 1, chargeWork = () => {}) {
  validateByteText(name, needle, chargeWork);
  const offsets = byteOffsets(name, source, chargeWork);
  if (!Number.isSafeInteger(start) || start < 1 || start > offsets.at(-1)) {
    throw new SmartFormulaCalculationError(`${name} 的开始位置超出字节范围`);
  }
  const first = firstCharacterBoundary(offsets, start - 1);
  const partial = offsets[first] !== start - 1;
  const rest = (partial ? ' ' : '') + source.slice(first);
  let match;
  if (name === 'SEARCHB') match = searchSmartFormulaText(needle, rest, 1, chargeWork, name) - 1;
  else {
    chargeWork(rest.length);
    match = rest.indexOf(needle);
    if (match < 0) throw new SmartFormulaCalculationError(`${name} 找不到指定的文本`);
  }
  if (partial && match === 0) return start;
  return offsets[first + match - Number(partial)] + 1;
}

export function substituteSmartFormulaText(source, needle, replacement, occurrence, maxLength) {
  if (occurrence !== undefined && (!Number.isSafeInteger(occurrence) || occurrence < 1)) {
    throw new SmartFormulaCalculationError('SUBSTITUTE 的出现序号须为正整数');
  }
  if (!needle) return source;
  const ensureLength = length => {
    if (length > maxLength) throw new SmartFormulaCalculationError('SUBSTITUTE 的结果不能超过 ' + maxLength + ' 个字符');
  };
  if (occurrence === undefined) {
    const parts = source.split(needle);
    ensureLength(source.length + (parts.length - 1) * (replacement.length - needle.length));
    return parts.join(replacement);
  }
  let position = -needle.length;
  for (let remaining = occurrence; remaining > 0; remaining--) {
    position = source.indexOf(needle, position + needle.length);
    if (position < 0) return source;
  }
  ensureLength(source.length - needle.length + replacement.length);
  return source.slice(0, position) + replacement + source.slice(position + needle.length);
}

export function trimSmartFormulaText(value) {
  const collapsed = value.replace(/ +/g, ' ');
  return collapsed.slice(collapsed.startsWith(' ') ? 1 : 0, collapsed.endsWith(' ') ? -1 : collapsed.length);
}

export function cleanSmartFormulaText(value) {
  return value.replace(/[\u0000-\u001f]/g, '');
}

function advanceCodePoints(text, offset, count) {
  for (let remaining = count; remaining > 0 && offset < text.length; remaining--) {
    offset += text.codePointAt(offset) > 0xffff ? 2 : 1;
  }
  return offset;
}

export function replaceSmartFormulaText(source, start, count, replacement, maxLength) {
  const position = Math.trunc(start), length = Math.trunc(count);
  if (!Number.isSafeInteger(position) || position < 1) {
    throw new SmartFormulaCalculationError('REPLACE 的开始位置须至少为 1');
  }
  if (!Number.isSafeInteger(length) || count < 0) {
    throw new SmartFormulaCalculationError('REPLACE 的字符数须为非负数');
  }
  const from = advanceCodePoints(source, 0, position - 1);
  const to = advanceCodePoints(source, from, length);
  if (source.length - (to - from) + replacement.length > maxLength) {
    throw new SmartFormulaCalculationError(`REPLACE 的结果不能超过 ${maxLength} 个字符`);
  }
  return source.slice(0, from) + replacement + source.slice(to);
}

export function smartFormulaUnicodeCodePoint(text) {
  if (!text || surrogateRange.test(text)) {
    throw new SmartFormulaCalculationError('UNICODE 需要包含有效字符的文本');
  }
  return text.codePointAt(0);
}

export function smartFormulaUnicodeCharacter(number) {
  const codePoint = Math.trunc(number);
  if (!Number.isInteger(codePoint) || codePoint < 1 || codePoint > 0x10ffff) {
    throw new SmartFormulaCalculationError('UNICHAR 的码点须介于 1 和 1114111 之间');
  }
  if (codePoint >= 0xd800 && codePoint <= 0xdfff) {
    throw new SmartFormulaCalculationError('UNICHAR 无法将孤立的代理码点转成字符', SMART_FORMULA_NA);
  }
  return String.fromCodePoint(codePoint);
}

export function formatSmartFormulaFixed(value, decimals = 2, noCommas = false) {
  const places = Math.trunc(decimals);
  if (!Number.isSafeInteger(places) || places > 127) {
    throw new SmartFormulaCalculationError('FIXED 的小数位数不能超过 127');
  }
  if (noCommas != null && noCommas !== '' && typeof noCommas !== 'boolean' && !Number.isFinite(noCommas)) {
    throw new SmartFormulaCalculationError('FIXED 的不使用千分位参数须为逻辑值或数字');
  }
  const [coefficient, exponent] = Math.abs(value).toExponential().split('e');
  const digits = coefficient.replace('.', '');
  const roundAt = Number(exponent) + 1 + places;
  let units = roundAt > 0 ? digits.slice(0, roundAt).padEnd(roundAt, '0') : '0';
  if (roundAt >= 0 && digits[roundAt] >= '5') units = String(BigInt(units) + 1n);

  const sign = value < 0 && /[1-9]/.test(units) ? '-' : '';
  const fractionPlaces = Math.max(0, places);
  const padded = fractionPlaces ? units.padStart(fractionPlaces + 1, '0') : units;
  let integer = fractionPlaces ? padded.slice(0, -fractionPlaces) : padded;
  const fraction = fractionPlaces ? '.' + padded.slice(-fractionPlaces) : '';
  if (places < 0 && integer !== '0') integer += '0'.repeat(-places);
  if (!noCommas) integer = integer.replace(/\B(?=(?:\d{3})+(?!\d))/g, ',');
  return sign + integer + fraction;
}

const numberValuePattern = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+))(?:e([+-]?\d+))?$/i;
const invalidNumberValue = () => new SmartFormulaCalculationError('NUMBERVALUE 无法用指定分隔符转换该文本');

export function parseSmartFormulaNumberValue(text, decimalSeparator = '.', groupSeparator = ',') {
  const [decimal] = decimalSeparator, [group] = groupSeparator;
  if (!decimal || !group || decimal === group || decimal === '%' || group === '%') throw invalidNumberValue();
  const normalized = text.replaceAll(' ', '');
  if (!normalized) return 0;

  let end = normalized.length;
  while (normalized[end - 1] === '%') end--;
  const percent = normalized.length - end;
  const body = normalized.slice(0, end);
  if (decimal !== '.' && group !== '.' && body.includes('.')) throw invalidNumberValue();
  const separatorAt = body.indexOf(decimal);
  const whole = separatorAt < 0 ? body : body.slice(0, separatorAt);
  const fraction = separatorAt < 0 ? undefined : body.slice(separatorAt + decimal.length);
  if (fraction?.includes(decimal) || fraction?.includes(group)) throw invalidNumberValue();
  const canonical = whole.replaceAll(group, '') + (fraction === undefined ? '' : '.' + fraction);
  const parts = numberValuePattern.exec(canonical);
  if (!parts) throw invalidNumberValue();
  const [, mantissa, exponent = '0'] = parts;
  const value = Number(`${mantissa}e${Number(exponent) - 2 * percent}`);
  if (!Number.isFinite(value)) throw invalidNumberValue();
  return value === 0 ? 0 : value;
}

export function encodeSmartFormulaUrl(text, maxLength) {
  const tooLong = () => new SmartFormulaCalculationError(`ENCODEURL 的结果不能超过 ${maxLength} 个字符`);
  if (text.length > maxLength) throw tooLong();
  let encoded;
  try { encoded = encodeURIComponent(text); }
  catch { throw new SmartFormulaCalculationError('ENCODEURL 需要有效的 Unicode 文本'); }
  encoded = encoded.replace(/[!'()*]/g, character => '%' + character.charCodeAt(0).toString(16).toUpperCase());
  if (encoded.length > maxLength) throw tooLong();
  return encoded;
}
