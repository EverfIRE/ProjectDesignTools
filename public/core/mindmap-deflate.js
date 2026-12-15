// RFC 1951 structural validation before allocating decompressed bytes. This also
// detects trailing streams, which DecompressionStream does not report portably.
import { fail } from './mindmap-limits.js';
const invalid = () => fail('ZIP_INVALID_DEFLATE', 'ZIP 中的 DEFLATE 数据损坏或包含多余数据。');
const lengthBase = [3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258];
const lengthBits = [0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0];
const distanceBase = [1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577];
const distanceBits = [0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13];
const codeOrder = [16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15];

function huffman(lengths, allowEmpty = false) {
  const counts = new Uint16Array(16), next = new Uint16Array(16);
  let max = 0, used = 0;
  for (const len of lengths) {
    if (!Number.isInteger(len) || len < 0 || len > 15) invalid();
    if (len) { counts[len]++; used++; max = Math.max(max, len); }
  }
  if (!used) { if (allowEmpty) return null; invalid(); }
  let remaining = 1;
  for (let bits = 1; bits <= 15; bits++) { remaining = remaining * 2 - counts[bits]; if (remaining < 0) invalid(); }
  // Incomplete trees are permitted only for the one-symbol distance/literal case.
  if (remaining > 0 && !(used === 1 && max === 1)) invalid();
  let code = 0;
  for (let bits = 1; bits <= 15; bits++) { code = (code + counts[bits - 1]) * 2; next[bits] = code; }
  const tables = Array.from({ length: max + 1 }, () => new Map());
  lengths.forEach((len, symbol) => { if (len) tables[len].set(next[len]++, symbol); });
  return { tables, max };
}
const fixedLiteral = huffman(Array.from({ length: 288 }, (_, i) => i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8));
const fixedDistance = huffman(Array(32).fill(5));

export function validateDeflate(data, expectedSize) {
  let bit = 0, produced = 0;
  function read(n) {
    if (bit + n > data.length * 8) invalid();
    let value = 0;
    for (let i = 0; i < n; i++, bit++) value |= ((data[bit >>> 3] >>> (bit & 7)) & 1) << i;
    return value;
  }
  function symbol(tree) {
    if (!tree) invalid();
    let code = 0;
    for (let size = 1; size <= tree.max; size++) {
      code = code * 2 + read(1);
      const value = tree.tables[size].get(code);
      if (value !== undefined) return value;
    }
    invalid();
  }
  function add(count) {
    produced += count;
    if (produced > expectedSize) fail('ZIP_SIZE_MISMATCH', 'ZIP 解压大小与目录声明不一致。');
  }
  let final = false;
  while (!final) {
    final = Boolean(read(1));
    const type = read(2);
    if (type === 3) invalid();
    if (type === 0) {
      bit = Math.ceil(bit / 8) * 8;
      const size = read(16), inverse = read(16);
      if ((size ^ inverse) !== 65535 || bit + size * 8 > data.length * 8) invalid();
      add(size); bit += size * 8; continue;
    }
    let literals = fixedLiteral, distances = fixedDistance;
    if (type === 2) {
      const literalCount = read(5) + 257, distanceCount = read(5) + 1, codeCount = read(4) + 4;
      if (literalCount > 286 || distanceCount > 32) invalid();
      const codeLengths = Array(19).fill(0);
      for (let i = 0; i < codeCount; i++) codeLengths[codeOrder[i]] = read(3);
      const codeTree = huffman(codeLengths), lengths = [];
      while (lengths.length < literalCount + distanceCount) {
        const value = symbol(codeTree);
        if (value <= 15) lengths.push(value);
        else {
          if (value === 16 && !lengths.length) invalid();
          const repeated = value === 16 ? lengths.at(-1) : 0;
          const count = value === 16 ? read(2) + 3 : value === 17 ? read(3) + 3 : read(7) + 11;
          if (lengths.length + count > literalCount + distanceCount) invalid();
          for (let i = 0; i < count; i++) lengths.push(repeated);
        }
      }
      if (!lengths[256]) invalid();
      literals = huffman(lengths.slice(0, literalCount));
      distances = huffman(lengths.slice(literalCount), true);
    }
    while (true) {
      const value = symbol(literals);
      if (value < 256) { add(1); continue; }
      if (value === 256) break;
      if (value > 285) invalid();
      const index = value - 257, length = lengthBase[index] + read(lengthBits[index]);
      const distanceSymbol = symbol(distances);
      if (distanceSymbol > 29) invalid();
      const distance = distanceBase[distanceSymbol] + read(distanceBits[distanceSymbol]);
      if (distance > produced || distance > 32768) invalid();
      add(length);
    }
  }
  if (Math.ceil(bit / 8) !== data.length) invalid();
  if (produced !== expectedSize) fail('ZIP_SIZE_MISMATCH', 'ZIP 解压大小与目录声明不一致。');
}
