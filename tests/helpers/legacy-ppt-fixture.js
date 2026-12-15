import { CFB } from '../../public/vendor/spreadsheet/xlsx.mjs';

function record(type, payload = Buffer.alloc(0), version = 0, instance = 0) {
  const header = Buffer.alloc(8);
  header.writeUInt16LE(instance * 16 + version, 0);
  header.writeUInt16LE(type, 2);
  header.writeUInt32LE(payload.length, 4);
  return Buffer.concat([header, payload]);
}

function container(type, ...children) {
  return record(type, Buffer.concat(children), 15);
}

function numbers(...values) {
  const bytes = Buffer.alloc(values.length * 4);
  for (const [index, value] of values.entries()) bytes.writeUInt32LE(value, index * 4);
  return bytes;
}

function text(role, value, encoding = 'utf16le', placeholder = 0) {
  return Buffer.concat([
    record(3999, numbers(role), 0, placeholder),
    record(encoding === 'latin1' ? 4008 : 4000, Buffer.from(value, encoding)),
  ]);
}

function document(hasMacros, ...slides) {
  const documentAtom = Buffer.alloc(40);
  numbers(5760, 4320, 4320, 5760, 1, 1, 0, 0).copy(documentAtom);
  documentAtom.writeUInt16LE(1, 32);
  const macroInfo = record(1023, record(1024, numbers(0, Number(hasMacros), 2), 2), 15, 1);
  return container(1000, record(1001, documentAtom, 1), container(2000, macroInfo), container(4080, ...slides), record(1002));
}

function slideReference(id, slideId, ...texts) {
  return Buffer.concat([record(1011, numbers(id, 0, texts.length, slideId, 0)), ...texts]);
}

function slide({ titleAnchor = false } = {}) {
  const slideAtom = record(1007, Buffer.alloc(24), 2);
  if (!titleAnchor) return container(1006, slideAtom);
  const anchor = Buffer.alloc(8);
  for (const [index, value] of [360, 480, 5280, 1200].entries()) anchor.writeInt16LE(value, index * 2);
  const title = container(0xf004, record(0xf010, anchor), container(0xf00d, record(3998, numbers(0))));
  return container(1006, slideAtom, container(1036, container(0xf002, container(0xf003, title))));
}

function userEdit(previousEdit, directoryOffset) {
  const edit = Buffer.alloc(28);
  edit.writeUInt32LE(256, 0);
  edit.writeUInt16LE(0x1fe9, 4);
  edit[7] = 3;
  numbers(previousEdit, directoryOffset, 1, 5).copy(edit, 8);
  edit.writeUInt16LE(1, 24);
  return record(4085, edit);
}

/** Synthetic MS-PPT structure with a second edit, deleted slide, and non-physical slide order. */
export function makeLegacyPptFixture({ hasMacros = false, currentUserLayout = 'standard' } = {}) {
  let offset = 0;
  const records = [];
  const append = item => {
    const start = offset;
    records.push(item);
    offset += item.length;
    return start;
  };
  const oldDoc = append(document(false,
    slideReference(3, 257, text(0, '随后交付')),
    slideReference(2, 256, text(0, '旧标题')),
    slideReference(4, 258, text(0, '已删除页')),
  ));
  const second = append(slide());
  const oldFirst = append(slide());
  const removed = append(slide());
  const oldDirectory = append(record(6002, numbers(4 * 2 ** 20 + 1, oldDoc, oldFirst, second, removed)));
  const oldEdit = append(userEdit(0, oldDirectory));
  const latestDoc = append(document(hasMacros,
    slideReference(2, 256, text(0, '旧版采购计划'), text(1, '<b>正文</b>', 'utf16le', 1)),
    slideReference(3, 257, text(0, '随后交付'), text(1, 'Résumé reçu', 'latin1', 1)),
  ));
  const currentFirst = append(slide({ titleAnchor: true }));
  const directory = append(record(6002, numbers(2 * 2 ** 20 + 1, latestDoc, currentFirst)));
  const currentEdit = append(userEdit(oldEdit, directory));

  const author = currentUserLayout === 'multibyte' ? Buffer.from('b2e2cad4d5df', 'hex') : Buffer.from('Fixture', 'ascii');
  const unicodeAuthor = Buffer.from(currentUserLayout === 'multibyte' ? '测试者' : 'Fixture', 'utf16le');
  const currentUser = Buffer.alloc(24 + author.length);
  numbers(20, 0xe391c05f, currentEdit).copy(currentUser);
  currentUser.writeUInt16LE(author.length, 12);
  currentUser.writeUInt16LE(0x03f4, 14);
  currentUser[16] = 3;
  author.copy(currentUser, 20);
  currentUser.writeUInt32LE(8, 20 + author.length);
  const compound = CFB.utils.cfb_new();
  CFB.utils.cfb_add(compound, 'PowerPoint Document', Buffer.concat(records));
  const stream = Buffer.concat([record(4086, currentUser), unicodeAuthor]);
  const stored = currentUserLayout === 'padded' ? Buffer.concat([stream, Buffer.alloc(4096 - stream.length)]) : stream;
  CFB.utils.cfb_add(compound, 'Current User', stored);
  return Buffer.from(CFB.write(compound, { type: 'buffer' }));
}
