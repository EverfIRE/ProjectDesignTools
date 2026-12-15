import { CFB } from '../../public/vendor/spreadsheet/xlsx.mjs';

export function makeLegacyDocPreviewFixture({ hiddenStyle = false, corruptField = false, ambiguousEncoding = false,
  uncovered = false, indirectFormatting = false, pieceFormatting = false, brokenCharacterProperties = false,
  hiddenOpcode = 0x083c, privateResult = false, differField = false, unknownField = false,
  template = false, shadingLength } = {}) {
  const word = Buffer.alloc(4096), table = Buffer.alloc(512);
  const ansi = Buffer.concat([Buffer.from('Legacy'), Buffer.from([ambiguousEncoding ? 0x81 : 0x92]), Buffer.from('s ')]);
  const first = '正文\r<img src=x onerror=alert(1)>\r';
  const instructions = '\u0013 HYPERLINK "https://preview.invalid/doc-target"\u0014';
  const hidden = '隐藏密文', fields = first + instructions + '显示文字\u0015\r';
  const main = fields + hidden + '最后一行\r';
  const mainCount = ansi.length + main.length;
  const nonMain = '页眉密文\r批注密文\r\r';
  const ansiOffset = 1024, unicodeOffset = 1056;
  const end = unicodeOffset + (main.length + nonMain.length) * 2;
  ansi.copy(word, ansiOffset);
  word.write(main + nonMain, unicodeOffset, 'utf16le');
  word.writeUInt16LE(0xa5ec, 0);
  word.writeUInt16LE(0xc1, 2);
  word.writeUInt16LE(0x1200 | Number(template), 10);
  word.writeUInt16LE(0xbf, 12);
  word.writeUInt16LE(14, 32);
  word.writeUInt16LE(22, 62);
  word.writeUInt32LE(word.length, 64);
  word.writeUInt32LE(mainCount, 76);
  word.writeUInt32LE(5, 84); // Header story
  word.writeUInt32LE(5, 92); // Comment story
  word.writeUInt16LE(93, 152);
  const fibPart = (id, offset, length) => {
    word.writeUInt32LE(offset, 154 + id * 8);
    word.writeUInt32LE(length, 158 + id * 8);
  };

  table.writeUInt16LE(18, 0);
  table.writeUInt16LE(15, 2); // STSH with the required fixed-index style slots.
  table.writeUInt16LE(10, 4);
  if (hiddenStyle) {
    table.writeUInt16LE(22, 20);
    table.writeUInt16LE(2, 24); // Character style
    table.writeUInt16LE(1, 26); // One UPX
    table.writeUInt16LE(1, 32);
    table.write('S', 34, 'utf16le');
    table.writeUInt16LE(3, 38);
    table.writeUInt16LE(0x083c, 40); // Hidden character style
    table[42] = 1;
  }
  fibPart(1, 0, hiddenStyle ? 72 : 50);
  fibPart(31, 80, 84);

  const chpxPage = 6, papxPage = 7;
  for (const [id, offset, page] of [[12, 164, chpxPage], [13, 176, papxPage]]) {
    table.writeUInt32LE(uncovered ? ansiOffset + 1 : ansiOffset, offset);
    table.writeUInt32LE(end, offset + 4);
    table.writeUInt32LE(page, offset + 8);
    fibPart(id, offset, 12);
  }
  const firstHidden = unicodeOffset + fields.length * 2;
  const firstField = unicodeOffset + first.length * 2;
  const firstFieldResult = firstField + instructions.length * 2;
  const endField = firstFieldResult + '显示文字'.length * 2;
  const chpx = word.subarray(chpxPage * 512, (chpxPage + 1) * 512);
  const boundaries = [uncovered ? ansiOffset + 1 : ansiOffset, firstField, firstFieldResult - 2, firstFieldResult,
    endField, endField + 2, firstHidden, firstHidden + hidden.length * 2, end];
  for (const [index, value] of boundaries.entries()) chpx.writeUInt32LE(value, index * 4);
  for (const index of [1, 2, 4]) chpx[boundaries.length * 4 + index] = 0xfa;
  const hiddenProperties = 464;
  chpx[boundaries.length * 4 + 6] = hiddenProperties / 2;
  let hiddenModifier = hiddenProperties + 1;
  if (shadingLength !== undefined) {
    chpx.writeUInt16LE(0xca71, hiddenModifier); // sprmCShd has a ten-byte payload.
    chpx[hiddenModifier + 2] = shadingLength;
    hiddenModifier += 3 + shadingLength;
  }
  chpx.writeUInt16LE(hiddenOpcode, hiddenModifier); // Visibility modifier or unsupported property.
  chpx[hiddenModifier + 2] = 1;
  chpx[hiddenProperties] = brokenCharacterProperties ? 255 : hiddenModifier + 2 - hiddenProperties;
  chpx[500] = 3;
  chpx.writeUInt16LE(0x0855, 501); // Field delimiters are special characters.
  chpx[503] = 1;
  chpx[511] = boundaries.length - 1;

  const papx = word.subarray(papxPage * 512, (papxPage + 1) * 512);
  papx.writeUInt32LE(uncovered ? ansiOffset + 1 : ansiOffset, 0);
  papx.writeUInt32LE(end, 4);
  if (indirectFormatting) {
    papx[8] = 0xfa;
    papx[501] = 4;
    papx.writeUInt16LE(0x6646, 504); // Unresolved formatting in the Data stream.
  }
  papx[511] = 1;

  const fieldIndex = 188, fieldCp = ansi.length + first.length;
  for (const [index, cp] of [fieldCp, fieldCp + instructions.length - 1,
    fieldCp + instructions.length + '显示文字'.length, mainCount].entries()) {
    table.writeUInt32LE(index === 1 && corruptField ? cp - 1 : cp, fieldIndex + index * 4);
  }
  table.set([0x13, unknownField ? 0 : 0x58, 0x14, 0xff, 0x15,
    0x80 | (privateResult ? 0x20 : 0) | (differField ? 0x01 : 0)], fieldIndex + 16);
  fibPart(16, fieldIndex, 22);

  const clx = 216, positions = clx + 5, descriptors = positions + 12;
  table[clx] = 2;
  table.writeUInt32LE(28, clx + 1);
  table.writeUInt32LE(ansi.length, positions + 4);
  table.writeUInt32LE(ansi.length + main.length + nonMain.length, positions + 8);
  table.writeUInt32LE(0x40000000 | ansiOffset * 2, descriptors + 2);
  table.writeUInt32LE(unicodeOffset, descriptors + 10);
  if (pieceFormatting) table.writeUInt16LE(0x01b8, descriptors + 14); // Prm0 carrying sprmCFVanish.
  fibPart(33, clx, 33);

  const compound = CFB.utils.cfb_new();
  CFB.utils.cfb_add(compound, 'WordDocument', word);
  CFB.utils.cfb_add(compound, '1Table', table);
  return Buffer.from(CFB.write(compound, { type: 'buffer' }));
}
