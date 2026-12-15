import { readProjectCompoundStreams } from './project-asset-cfb.js';

const wordStream = 'worddocument';
const dataStream = 'data';
const blockedRootNames = ['macros', 'book', 'workbook', 'powerpoint document', 'current user',
  'encryptedpackage', 'encryptioninfo', 'encryption', '\u0005encryptedsummary'];
const fibVersions = new Map([[0x00c1, [0x005d, 0]], [0x00d9, [0x006c, 2]], [0x0101, [0x0088, 2]],
  [0x010c, [0x00a4, 2]], [0x0112, [0x00b7, 5]]]);
const maxPieces = 200000;
const maxPropertyRecords = 0x8000;

function requireWord(condition) {
  if (!condition) throw new Error('Invalid legacy Word document');
}

const view = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

// [MS-DOC] 2.5.1–2.5.6: the variable FIB declares the only live table stream.
function readFib(word) {
  const pairsOffset = 154;
  requireWord(word && word.length >= pairsOffset);
  const data = view(word), u16 = offset => data.getUint16(offset, true), u32 = offset => data.getUint32(offset, true);
  const baseVersion = u16(2), flags = u16(10), previousVersion = u16(12);
  const pairCount = u16(152), versionOffset = pairsOffset + pairCount * 8;
  // DOC and DOT share the main-story layout. The glossary and encryption flags
  // are unsupported, including templates that point to a separate AutoText FIB.
  requireWord(u16(0) === 0xa5ec && (flags & 0x1000) && !(flags & 0x0102)
    && u16(8) === 0 && u32(14) === 0 && [0x00bf, 0x00c1].includes(previousVersion));
  requireWord(u16(32) === 14 && u16(62) === 22 && versionOffset + 2 <= word.length);
  const versionWords = u16(versionOffset), end = versionOffset + 2 + versionWords * 2;
  requireWord(end <= word.length);
  const version = versionWords ? u16(versionOffset + 2) : baseVersion;
  const layout = fibVersions.get(version);
  // Older producers can write the exact version in FibBase and leave cswNew empty.
  requireWord(layout && layout[0] === pairCount && (!versionWords || layout[1] === versionWords));
  const wordEnd = u32(64);
  requireWord(end <= wordEnd && wordEnd <= word.length);
  const storyCounts = [3, 4, 5, 7, 8, 9, 10].map(index => data.getInt32(64 + index * 4, true));
  requireWord(storyCounts.every(count => count >= 0));
  const mainCharacters = storyCounts[0];
  const totalCharacters = storyCounts.reduce((sum, count) => sum + count, 0) + Number(storyCounts.slice(1).some(Boolean));
  requireWord(totalCharacters <= 0x7fffffff);
  const range = index => [u32(pairsOffset + index * 8), u32(pairsOffset + index * 8 + 4)];
  return { tableName:flags & 0x0200 ? '1table' : '0table', end, wordEnd, mainCharacters, totalCharacters,
    styles:range(1), characterRuns:range(12), paragraphRuns:range(13), fields:range(16), bookmarks:range(21),
    moveMetadata: version === 0x0112 && [165, 166, 167, 168, 169, 170].some(index => range(index)[1] !== 0),
    properties:range(31), associations:range(32), clx:range(33) };
}

function tablePart(table, [offset, length], minimum = 1) {
  requireWord(length >= minimum && offset <= table.length - length);
  return table.subarray(offset, offset + length);
}

// The Word parts are checked as data only. Formatting, objects and fields are never evaluated.
function checkTableParts(table, fib) {
  const styles = tablePart(table, fib.styles, 20);
  const styleHeaderBytes = view(styles).getUint16(0, true);
  requireWord(styleHeaderBytes >= 18 && styleHeaderBytes <= styles.length - 2);
  tablePart(table, fib.properties, 84);
  if (fib.associations[1]) tablePart(table, fib.associations);
  for (const range of [fib.characterRuns, fib.paragraphRuns]) {
    if (!range[1]) continue;
    const runs = tablePart(table, range, 4);
    requireWord((runs.length - 4) % 8 === 0);
  }
}

// [MS-DOC] 2.4.1: validate the live CLX and piece table before using its text.
function checkPieceTable(word, table, fib, visit) {
  const clx = tablePart(table, fib.clx, 9), entry = view(clx);
  let offset = 0, properties = 0;
  while (clx[offset] === 1) {
    requireWord(++properties <= maxPropertyRecords && offset + 3 <= clx.length);
    const length = entry.getInt16(offset + 1, true);
    requireWord(length >= 0 && length <= 0x3fa2 && offset + 3 + length <= clx.length);
    offset += 3 + length;
  }
  requireWord(clx[offset] === 2 && offset + 9 <= clx.length);
  const length = entry.getUint32(offset + 1, true);
  const pieceCount = (length - 4) / 12;
  requireWord(offset + 5 + length === clx.length && Number.isInteger(pieceCount) && pieceCount >= 0 && pieceCount <= maxPieces);
  const positions = offset + 5, descriptors = positions + (pieceCount + 1) * 4;
  let cp = entry.getInt32(positions, true);
  requireWord(cp === 0);
  const data = view(word);
  for (let index = 0; index < pieceCount; index++) {
    const next = entry.getInt32(positions + (index + 1) * 4, true);
    requireWord(next > cp && next <= fib.totalCharacters);
    const descriptor = descriptors + index * 8;
    const packed = entry.getUint32(descriptor + 2, true), property = entry.getUint16(descriptor + 6, true);
    const compressed = Boolean(packed & 0x40000000), address = packed & 0x3fffffff;
    const start = compressed ? address / 2 : address, unit = compressed ? 1 : 2;
    requireWord(!(packed & 0x80000000) && (!(property & 1) || (property >>> 1) < properties)
      && Number.isInteger(start) && start >= fib.end && next - cp <= (fib.wordEnd - start) / unit);
    if (cp < fib.mainCharacters && fib.mainCharacters <= next) {
      const last = start + (fib.mainCharacters - cp - 1) * unit;
      requireWord((compressed ? word[last] : data.getUint16(last, true)) === 0x0d);
    }
    if (visit && cp < fib.mainCharacters) visit({ cp, end: Math.min(next, fib.mainCharacters), start, unit, property });
    cp = next;
  }
  requireWord(cp === fib.totalCharacters);
}

function readWordParts(bytes, preview = false) {
  const fib = readFib(readProjectCompoundStreams(bytes, { names:[wordStream], blockedRootNames }).get(wordStream));
  // Read the selected streams together to detect shared sectors, leaving the inactive table untouched.
  const names = [wordStream, fib.tableName];
  if (preview) names.push(dataStream);
  // WPS protected-document wrappers expose only a compatibility message.
  const blocked = preview ? [...blockedRootNames, 'wpscustomdata'] : blockedRootNames;
  const streams = readProjectCompoundStreams(bytes, { names, blockedRootNames:blocked });
  const word = streams.get(wordStream), table = streams.get(fib.tableName);
  requireWord(table);
  checkTableParts(table, fib);
  return { word, table, fib, formatting:streams.get(dataStream) };
}

export function isLegacyWordBytes(bytes) {
  try {
    const { word, table, fib } = readWordParts(bytes);
    checkPieceTable(word, table, fib);
    return true;
  } catch {
    return false;
  }
}

const maxPreviewCharacters = 250000;
const maxFormattingPages = 2048;
const maxFormattingRuns = 100000;
const maxReferencedFormattingBytes = 2 * 1024 * 1024;
const maxPreviewTableCells = 10000;
const visibilityModifiers = new Set([0x0800, 0x0802, 0x0806, 0x080a, 0x0811, 0x0818, 0x083c, 0x0855, 0x0856, 0x2a90]);
const replacementModifiers = new Set([0x6a03, 0x6a09, 0x6817, 0x4863, 0x6864, 0x4867]);
// The bounded plain-text reader understands these ordinary layout, font,
// language and revision-ID modifiers. Unknown or indirect formatting,
// including nested conditional/revision properties, defers to the original file.
const plainCharacterModifiers = new Set([
  0x0801, 0x0835, 0x0836, 0x0837, 0x0838, 0x0839, 0x083a, 0x083b, 0x085a, 0x085c, 0x085d,
  0x2a3e, 0x2a42, 0x2a48, 0x2a53, 0x4a30, 0x4a43, 0x4845, 0x484b, 0x4a4f, 0x4a50, 0x4a51,
  0x4852, 0x4a5e, 0x485f, 0x4a60, 0x4a61, 0x4866, 0x486d, 0x486e, 0x4873, 0x4874, 0x6815, 0x6816, 0x6870, 0x8840,
  0x286f, 0x0875,
]);
const plainParagraphModifiers = new Set([
  0x2403, 0x2405, 0x2406, 0x2407, 0x240c, 0x2431, 0x242a, 0x245b, 0x245c,
  0x2461, 0x2640, 0x460b, 0x6412, 0x6467, 0x840e, 0x840f, 0x8411, 0xa413, 0xa414, 0xc60d,
  // Text direction, spacing, list level, legacy borders and paragraph indents.
  0x2441, 0x246d, 0x260a, 0x6424, 0x6425, 0x6426, 0x6427, 0x845d, 0x845e, 0x8460,
  0xf617, 0xf661, 0xd634, 0x2447, 0x8418, 0x8419, 0x261b, 0x2423, 0x842f, 0x2462,
]);
const paragraphBorders = new Set([0xc64e, 0xc64f, 0xc650, 0xc651]);
const tableLayoutModifiers = new Set([0x3403, 0x3465, 0x3466, 0x360d, 0x442d, 0x5400, 0x548a, 0x7623,
  0x9407, 0x940e, 0x940f, 0x9410, 0x941e, 0x9601, 0x9602, 0xf614, 0xf618]);
const tableBorderColors = new Set([0xd61a, 0xd61b, 0xd61c, 0xd61d]);
const tableMarkModifiers = new Set([0x2416, 0x2417, 0x6649]);
const compressedUnicode = new Map([
  [0x82, 0x201a], [0x83, 0x0192], [0x84, 0x201e], [0x85, 0x2026], [0x86, 0x2020], [0x87, 0x2021],
  [0x88, 0x02c6], [0x89, 0x2030], [0x8a, 0x0160], [0x8b, 0x2039], [0x8c, 0x0152],
  [0x91, 0x2018], [0x92, 0x2019], [0x93, 0x201c], [0x94, 0x201d], [0x95, 0x2022], [0x96, 0x2013],
  [0x97, 0x2014], [0x98, 0x02dc], [0x99, 0x2122], [0x9a, 0x0161], [0x9b, 0x203a], [0x9c, 0x0153], [0x9f, 0x0178],
]);

// [MS-DOC] TDefTableOperand has a two-byte count, unlike ordinary variable
// properties. TC80 cells may be omitted, in which case they use defaults.
function simpleTableColumnCount(data, offset, size) {
  requireWord(size >= 5 && offset + size <= data.byteLength);
  const columns = data.getUint8(offset + 2);
  const cells = offset + 3 + 2 * (columns + 1);
  const end = offset + size;
  requireWord(columns > 0 && columns <= 63 && cells <= end && (end - cells) % 20 === 0);
  let edge = data.getInt16(offset + 3, true);
  for (let entry = offset + 5; entry < cells; entry += 2) {
    const nextEdge = data.getInt16(entry, true);
    requireWord(nextEdge >= edge);
    edge = nextEdge;
  }
  for (let cell = cells; cell < end; cell += 20) {
    // TCGRF horizontal and vertical merge flags require a different layout.
    requireWord(!(data.getUint16(cell, true) & 0x0063));
  }
  return columns;
}

function potentiallyHidden(bytes, paragraphProperties = false, structure, referencedTable = false) {
  const data = view(bytes);
  let hidden = false;
  for (let offset = 0; offset < bytes.length;) {
    requireWord(offset + 3 <= bytes.length);
    const opcode = data.getUint16(offset, true);
    offset += 2;
    const visibility = visibilityModifiers.has(opcode), replacement = replacementModifiers.has(opcode);
    const operand = bytes[offset];
    if (opcode === 0xd608) {
      requireWord(structure && !structure.columns && offset + 2 <= bytes.length);
      const size = data.getUint16(offset, true) + 1;
      structure.columns = simpleTableColumnCount(data, offset, size);
      offset += size;
      continue;
    }
    if (opcode === 0x7621) {
      requireWord(referencedTable && !structure.columns && offset + 4 <= bytes.length
        && operand === 0 && bytes[offset + 1] > 0 && bytes[offset + 1] <= 63);
      structure.columns = bytes[offset + 1];
      offset += 4;
      continue;
    }
    // BrcOperand and SHDOperand are length-prefixed with fixed-size payloads.
    const decorationSize = opcode === 0xca71 ? 10 : paragraphProperties && paragraphBorders.has(opcode) ? 8 : 0;
    const tableMark = structure && tableMarkModifiers.has(opcode);
    const tableDecoration = paragraphProperties && (tableLayoutModifiers.has(opcode)
      || opcode === 0xc64d && operand === 10 || opcode === 0xd62f && operand === 11
      || opcode === 0xd609 && operand <= 126 && operand % 2 === 0
      || (opcode === 0xd612 || opcode === 0xd670) && operand <= 220 && operand % 10 === 0
      || opcode === 0x563a && operand === 11 && bytes[offset + 1] === 0
      || opcode === 0xd605 && operand === 24 || opcode === 0xd613 && operand === 48
      || opcode === 0xd635 && operand === 5
      || tableBorderColors.has(opcode) && operand <= 252 && operand % 4 === 0);
    requireWord(visibility || replacement || plainCharacterModifiers.has(opcode)
      || paragraphProperties && plainParagraphModifiers.has(opcode) || decorationSize && operand === decorationSize
      || tableMark || tableDecoration);
    const sizeCode = opcode >>> 13;
    const size = [1, 1, 2, 4, 2, 2, operand + 1, 3][sizeCode];
    requireWord(offset + size <= bytes.length);
    if (sizeCode === 0) requireWord([0, 1, 0x80, 0x81].includes(operand));
    if (tableMark) {
      const value = opcode === 0x6649 ? data.getUint32(offset, true) : operand;
      requireWord(value <= 1);
      if (opcode === 0x2416) structure.inTable = Boolean(value);
      if (opcode === 0x2417) structure.endRow = Boolean(value);
      if (opcode === 0x6649) structure.depth = value;
    }
    if (visibility && operand !== 0 || replacement) hidden = true;
    offset += size;
  }
  return hidden;
}

// [MS-DOC] 2.9.258 and 2.9.271: any style may contribute a visibility rule.
// Conservatively decline the preview when a style might conceal body text.
function requireVisibleStyles(styles) {
  const data = view(styles);
  const count = data.getUint16(2, true), baseSize = data.getUint16(4, true);
  requireWord(count >= 15 && count < 0x0ffe && [10, 18].includes(baseSize));
  let offset = data.getUint16(0, true) + 2;
  for (let index = 0; index < count; index++) {
    requireWord(offset + 2 <= styles.length);
    const length = data.getUint16(offset, true);
    const start = offset + 2, end = start + length;
    requireWord(end <= styles.length);
    offset = end;
    if (!length) continue;
    const name = start + baseSize;
    requireWord(name + 4 <= end);
    const nameUnits = data.getUint16(name, true);
    let property = name + 4 + nameUnits * 2;
    requireWord(property <= end && data.getUint16(property - 2, true) === 0);
    const groups = data.getUint16(start + 4, true) & 15;
    const kind = data.getUint16(start + 2, true) & 15;
    requireWord(groups === [undefined, 2, 1, 3, 1][kind]);
    for (let group = 0; group < groups; group++) {
      requireWord(property + 2 <= end);
      const size = data.getUint16(property, true);
      property += 2;
      const paragraphGroup = kind === 1 && group === 0 || kind === 3 && group === 1 || kind === 4;
      const tableGroup = kind === 3 && group === 0;
      const header = paragraphGroup ? 2 : 0;
      requireWord(size >= header && property + size <= end);
      requireWord(!potentiallyHidden(styles.subarray(property + header, property + size), paragraphGroup || tableGroup));
      property += size + (size % 2);
    }
    requireWord(property === end);
  }
  requireWord(offset === styles.length);
}

function checkedParagraphLayout(bytes, formatting, referencedTables) {
  let referenced;
  if (bytes.length >= 2 && view(bytes).getUint16(0, true) === 0x646b) {
    requireWord(bytes.length >= 6 && formatting);
    const offset = view(bytes).getUint32(2, true);
    referenced = referencedTables.layouts.get(offset);
    if (!referenced) {
      requireWord(offset + 2 <= formatting.length);
      const size = view(formatting).getUint16(offset, true);
      requireWord(size >= 10 && size <= 0x3fa2 && offset + 2 + size <= formatting.length);
      referencedTables.bytes += size;
      requireWord(referencedTables.bytes <= maxReferencedFormattingBytes);
      referenced = {};
      requireWord(!potentiallyHidden(formatting.subarray(offset + 2, offset + 2 + size), true, referenced, true));
      requireWord(referenced.inTable === true && referenced.endRow === true && referenced.depth === 1 && referenced.columns);
      referencedTables.layouts.set(offset, referenced);
    }
    bytes = bytes.subarray(6);
  }
  const layout = {};
  requireWord(!potentiallyHidden(bytes, true, layout));
  requireWord(!referenced || ['inTable', 'endRow', 'depth', 'columns'].every(key => referenced[key] === layout[key]));
  requireWord((layout.depth === undefined || Boolean(layout.depth) === Boolean(layout.inTable))
    && Boolean(layout.columns) === Boolean(layout.endRow) && (!layout.endRow || layout.inTable));
  return layout;
}

function formattingRuns(word, bte, fib, paragraphs, pages, formatting) {
  const data = view(bte), count = (bte.length - 4) / 8;
  requireWord(Number.isInteger(count) && count > 0 && count <= maxFormattingPages);
  const runs = [];
  const referencedTables = { layouts:new Map(), bytes:0 };
  const descriptorBytes = paragraphs ? 13 : 1;
  for (let index = 0; index < count; index++) {
    const pageNumber = data.getUint32(4 * (count + 1 + index), true) & 0x003fffff;
    const pageOffset = pageNumber * 512;
    requireWord(!pages.has(pageNumber) && pageOffset >= fib.end && pageOffset + 512 <= fib.wordEnd);
    pages.add(pageNumber);
    const page = word.subarray(pageOffset, pageOffset + 512), fkp = view(page);
    const runCount = page[511], descriptors = 4 * (runCount + 1), properties = descriptors + runCount * descriptorBytes;
    requireWord(runCount > 0 && runCount <= (paragraphs ? 0x1d : 0x65) && runs.length + runCount <= maxFormattingRuns);
    const first = fkp.getUint32(0, true), last = fkp.getUint32(4 * runCount, true);
    requireWord(first === data.getUint32(4 * index, true) && last === data.getUint32(4 * (index + 1), true)
      && first >= fib.end && last <= fib.wordEnd);
    for (let run = 0; run < runCount; run++) {
      const start = fkp.getUint32(4 * run, true), end = fkp.getUint32(4 * (run + 1), true);
      const address = page[descriptors + run * descriptorBytes] * 2;
      requireWord(start < end);
      let hidden = false;
      let layout;
      if (address) {
        requireWord(address >= properties && address < 511);
        let content = address + 1, size = page[address];
        if (paragraphs) {
          size = size ? size * 2 - 1 : page[content++] * 2;
          requireWord(size >= 2 && content + size <= 511);
          layout = checkedParagraphLayout(page.subarray(content + 2, content + size), formatting, referencedTables);
        } else {
          requireWord(content + size <= 511);
          hidden = potentiallyHidden(page.subarray(content, content + size));
        }
      }
      runs.push({ start, end, hidden, layout });
    }
  }
  return runs;
}

function requireCoverage(runs, start, end) {
  requireWord(start >= runs[0].start && end <= runs.at(-1).end);
}

function* overlappingRuns(runs, { cp, start, unit }, byteEnd) {
  let low = 0, high = runs.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (runs[mid].end <= start) low = mid + 1;
    else high = mid;
  }
  for (let index = low; index < runs.length && runs[index].start < byteEnd; index++) {
    const run = runs[index];
    const from = (Math.max(run.start, start) - start) / unit;
    const to = (Math.min(run.end, byteEnd) - start) / unit;
    requireWord(Number.isInteger(from) && Number.isInteger(to));
    yield { run, from:cp + from, to:cp + to };
  }
}

function mainFieldMarkers(table, fib, characters) {
  const markers = new Map();
  if (!fib.fields[1]) return markers;
  const fields = tablePart(table, fib.fields, 4), data = view(fields);
  const count = (fields.length - 4) / 6;
  requireWord(Number.isInteger(count) && count <= characters.length);
  let previous = -1;
  for (let index = 0; index < count; index++) {
    const cp = data.getInt32(index * 4, true), mark = fields[4 * (count + 1) + index * 2] & 0x1f;
    requireWord(cp > previous && cp < characters.length && [0x13, 0x14, 0x15].includes(mark) && characters[cp] === mark);
    markers.set(cp, fields[4 * (count + 1) + index * 2 + 1]);
    previous = cp;
  }
  requireWord(data.getInt32(count * 4, true) > previous);
  return markers;
}

function requirePublicStory(table, fib) {
  requireWord(!fib.moveMetadata);
  if (!fib.bookmarks[1]) return;
  const bookmarks = tablePart(table, fib.bookmarks, 6), data = view(bookmarks);
  const count = data.getUint16(2, true);
  requireWord(data.getUint16(0, true) === 0xffff && data.getUint16(4, true) === 0 && count <= 0x3ffb);
  let offset = 6;
  for (let index = 0; index < count; index++) {
    requireWord(offset + 2 <= bookmarks.length);
    const length = data.getUint16(offset, true);
    offset += 2;
    requireWord(length > 0 && length < 40 && offset + length * 2 <= bookmarks.length);
    const name = new TextDecoder('utf-16le', { fatal: true }).decode(bookmarks.subarray(offset, offset + length * 2));
    requireWord(!/^_PictureBullets$|^_MoveFrom/i.test(name));
    offset += length * 2;
  }
  requireWord(offset === bookmarks.length);
}

const structuralText = new Map([[7, '\t'], [9, '\t'], [10, '\n'], [11, '\n'], [12, '\n'], [13, '\n'], [30, '\u2011']]);
const blankBodyCharacters = new Set([9, 10, 11, 12, 13, 32, 0x3000]);

function visibleText(characters, hidden, markers, start, end) {
  const fields = [], text = [];
  let suppressedFields = 0;
  for (let cp = start; cp < end; cp++) {
    const character = characters[cp];
    if (character === 0x13) {
      requireWord(fields.length < 64);
      fields.push({ indexed: markers.has(cp), code: true, showResult: markers.get(cp) === 0x58, textStart: text.length });
      suppressedFields++;
    } else if (character === 0x14) {
      const field = fields.at(-1);
      requireWord(field?.code && markers.has(cp) === field.indexed);
      field.code = false;
      if (field.showResult) suppressedFields--;
    } else if (character === 0x15) {
      const field = fields.pop();
      requireWord(field && markers.has(cp) === field.indexed);
      if (field.code || !field.showResult) suppressedFields--;
      if (field.indexed) {
        const flags = markers.get(cp);
        requireWord(Boolean(flags & 0x80) === !field.code);
        // GrffldEnd: no display of private, reversed or embedded-object results.
        if (flags & 0x23) text.length = field.textStart;
      }
    } else if (!suppressedFields && !hidden[cp]) {
      if (character < 32) text.push(structuralText.get(character) ?? '');
      else if (character >= 0xa0 || character < 0x7f) text.push(String.fromCharCode(character));
    }
  }
  requireWord(!fields.length);
  const result = text.join('');
  requireWord(result.isWellFormed());
  return result;
}

// At depth one, cell and row marks both use U+0007. Only the directly applied
// PAPX row definitions distinguish them. Validate the row before exposing cells.
function simpleTableBlocks(characters, hidden, markers, inTable, rowEnds) {
  const blocks = [];
  const text = (start, end) => visibleText(characters, hidden, markers, start, end);
  let paragraphStart = 0, cellCount = 0;
  for (let cp = 0; cp < characters.length;) {
    if (!inTable[cp]) { cp++; continue; }
    if (paragraphStart < cp) blocks.push({ text:text(paragraphStart, cp) });
    const rows = [];
    let row = [], cellStart = cp;
    for (; inTable[cp]; cp++) {
      const columns = rowEnds.get(cp);
      if (characters[cp] !== 7) { requireWord(!columns); continue; }
      requireWord(!hidden[cp]);
      if (columns) {
        requireWord(cellStart === cp && row.length === columns);
        rows.push(row);
        row = [];
      } else {
        requireWord(++cellCount <= maxPreviewTableCells && row.length < 63);
        row.push(text(cellStart, cp));
      }
      cellStart = cp + 1;
    }
    requireWord(rows.length && !row.length && cellStart === cp);
    blocks.push({ rows });
    paragraphStart = cp;
  }
  if (paragraphStart < characters.length) blocks.push({ text:text(paragraphStart, characters.length).replace(/\n$/, '') });
  return blocks;
}

export function readLegacyWordPreview(bytes) {
  const { word, table, fib, formatting } = readWordParts(bytes, true);
  requireWord(fib.mainCharacters && fib.mainCharacters <= maxPreviewCharacters);
  requirePublicStory(table, fib);
  requireVisibleStyles(tablePart(table, fib.styles, 20));
  const pages = new Set();
  const charRuns = formattingRuns(word, tablePart(table, fib.characterRuns, 12), fib, false, pages);
  const paragraphRuns = formattingRuns(word, tablePart(table, fib.paragraphRuns, 12), fib, true, pages, formatting);
  const characters = new Uint16Array(fib.mainCharacters), hidden = new Uint8Array(fib.mainCharacters);
  const inTable = paragraphRuns.some(run => run.layout?.inTable) ? new Uint8Array(fib.mainCharacters) : null;
  const rowEnds = new Map();
  const data = view(word);
  checkPieceTable(word, table, fib, piece => {
    const { cp, end, start, unit, property } = piece;
    requireWord(!property);
    const byteEnd = start + (end - cp) * unit;
    for (let page = Math.floor(start / 512); page < Math.ceil(byteEnd / 512); page++) requireWord(!pages.has(page));
    requireCoverage(charRuns, start, byteEnd);
    requireCoverage(paragraphRuns, start, byteEnd);
    for (const { run, from, to } of overlappingRuns(charRuns, piece, byteEnd)) {
      if (run.hidden) hidden.fill(1, from, to);
    }
    if (inTable) {
      for (const { run, from, to } of overlappingRuns(paragraphRuns, piece, byteEnd)) {
        if (!run.layout?.inTable) continue;
        inTable.fill(1, from, to);
        if (run.layout.endRow && run.end <= byteEnd) rowEnds.set(to - 1, run.layout.columns);
      }
    }
    for (let index = cp, offset = start; index < end; index++, offset += unit) {
      let code = unit === 2 ? data.getUint16(offset, true) : word[offset];
      if (unit === 1 && code >= 0x80 && code < 0xa0) {
        code = compressedUnicode.get(code);
        requireWord(code !== undefined);
      }
      characters[index] = code;
    }
  });
  const markers = mainFieldMarkers(table, fib, characters);
  const blocks = inTable ? simpleTableBlocks(characters, hidden, markers, inTable, rowEnds)
    : [{ text:visibleText(characters, hidden, markers, 0, characters.length).replace(/\n$/, '') }];
  if (characters.every(character => blankBodyCharacters.has(character))) return [];
  requireWord(blocks.some(block => block.rows?.some(row => row.some(cell => cell.trim())) || block.text?.trim()));
  return blocks;
}

export function readLegacyWordMainText(bytes) {
  return readLegacyWordPreview(bytes).map(block => block.text ?? `${block.rows.map(row => row.join('\t')).join('\n')}\n`).join('');
}
