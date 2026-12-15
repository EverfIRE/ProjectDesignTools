import { readProjectCompoundStreams } from './project-asset-cfb.js';

// [MS-PPT] 2.1.2, 2.3, 2.4, 2.7 and 2.9. Only live presentation slides supply preview content.
const documentStream = 'powerpoint document';
const currentUserStream = 'current user';
const blockedRootNames = ['worddocument', 'book', 'workbook', 'encryptedpackage', 'encryptioninfo', 'encryption', '\u0005encryptedsummary'];
const recordTypes = {
  document: 0x03e8,
  documentAtom: 0x03e9,
  slide: 0x03ee,
  slideAtom: 0x03ef,
  slidePersist: 0x03f3,
  vbaInfo: 0x03ff,
  vbaInfoAtom: 0x0400,
  drawing: 0x040c,
  docInfoList: 0x07d0,
  outlineTextRef: 0x0f9e,
  textHeader: 0x0f9f,
  textChars: 0x0fa0,
  textBytes: 0x0fa8,
  slideListWithText: 0x0ff0,
  userEdit: 0x0ff5,
  currentUser: 0x0ff6,
  persistDirectory: 0x1772,
  cryptSession: 0x2f14,
  drawingContainer: 0xf002,
  groupShapeContainer: 0xf003,
  shapeContainer: 0xf004,
  clientTextBox: 0xf00d,
  clientAnchor: 0xf010,
};
const containerVersion = 0x0f;
const headerSize = 8;
const maxRecords = 200000;
const maxPersistEntries = 200000;
const maxDrawingDepth = 48;
const maxPreviewTextBytes = 2 * 1024 * 1024;
const maxTextBodiesPerSlide = 2000;
const maxPersistId = 0xffffe;
const plainFileToken = 0xe391c05f;
const encryptedFileToken = 0xf3d1c4df;
const utf16 = new TextDecoder('utf-16le', { fatal: true, ignoreBOM: true });
const defaultFormatError = '旧版 PowerPoint 文稿结构损坏或格式不受支持。';

function requirePpt(condition, message = defaultFormatError) {
  if (!condition) throw new Error(message);
}

function readView(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    u8: offset => view.getUint8(offset),
    u16: offset => view.getUint16(offset, true),
    u32: offset => view.getUint32(offset, true),
    i16: offset => view.getInt16(offset, true),
    i32: offset => view.getInt32(offset, true),
  };
}

function reader(bytes, budget, signal) {
  const view = readView(bytes);
  function record(offset, end = bytes.length) {
    signal?.throwIfAborted();
    requirePpt(--budget.records >= 0 && Number.isInteger(offset) && offset >= 0 && offset + headerSize <= end);
    const flags = view.u16(offset), size = view.u32(offset + 4);
    const data = offset + headerSize;
    requirePpt(size <= end - data);
    return { type: view.u16(offset + 2), version: flags & 0x0f, instance: flags >>> 4, size, data, end: data + size, offset };
  }
  function* records(start, end) {
    for (let offset = start; offset < end;) {
      const child = record(offset, end);
      yield child;
      offset = child.end;
    }
  }
  return { ...view, record, records, childRecords: parent => records(parent.data, parent.end), bytes };
}

function matches(record, type, version, size = null, instance = 0) {
  return record?.type === type && record.version === version && record.instance === instance
    && (size === null || record.size === size);
}

function latestEditOffset(userBytes, budget, signal) {
  const readerUser = reader(userBytes, budget, signal);
  const { u8, u16, u32 } = readerUser;
  const current = readerUser.record(0), start = current.data;
  requirePpt(matches(current, recordTypes.currentUser, 0) && current.size >= 24 && u32(start) === 20);
  const token = u32(start + 4);
  requirePpt(token !== encryptedFileToken, '加密的旧版 PowerPoint 文稿无法读取。');
  requirePpt(token === plainFileToken && u16(start + 14) === 0x03f4 && u8(start + 16) === 3 && u8(start + 17) === 0);
  const nameLength = u16(start + 12), release = start + 20 + nameLength;
  const releaseEnd = release + 4, unicodeEnd = releaseEnd + 2 * nameLength;
  requirePpt(nameLength <= 255 && (current.end === releaseEnd || current.end === unicodeEnd)
    && [8, 9].includes(u32(release)));
  if (userBytes.length !== releaseEnd && userBytes.length !== unicodeEnd) {
    // Some WPS producers store fewer UTF-16 units than ANSI bytes for the user name.
    const unicodeBytes = userBytes.length - releaseEnd;
    const multibyteName = unicodeBytes > 0 && unicodeBytes < 2 * nameLength && unicodeBytes % 2 === 0
      && userBytes.subarray(start + 20, release).some(byte => byte >= 0x80);
    // WPS template files can zero-fill the metadata stream to the CFB cutoff.
    const paddedStream = userBytes.length === 4096 && userBytes.subarray(unicodeEnd).every(byte => byte === 0);
    requirePpt(current.end === releaseEnd && (multibyteName || paddedStream));
  }
  return u32(start + 8);
}

function persistDirectory(records, ppt, editOffset) {
  const { u8, u32 } = ppt;
  const objects = new Map();
  let remainingEntries = maxPersistEntries;
  do {
    const edit = records.get(editOffset);
    requirePpt(matches(edit, recordTypes.userEdit, 0) && [28, 32].includes(edit.size));
    const start = edit.data;
    requirePpt(edit.size !== 32 || u32(start + 28) === 0, '加密的旧版 PowerPoint 文稿无法读取。');
    requirePpt(u8(start + 6) === 0 && u8(start + 7) === 3 && u32(start + 16) === 1);
    const previous = u32(start + 8), directory = records.get(u32(start + 12));
    requirePpt(matches(directory, recordTypes.persistDirectory, 0) && previous < directory.offset && directory.offset < editOffset);
    const revisionIds = new Set();
    for (let offset = directory.data; offset < directory.end;) {
      requirePpt(offset + 4 <= directory.end);
      const run = u32(offset), firstId = run & 0xfffff, count = run >>> 20;
      offset += 4;
      requirePpt(count > 0 && firstId + count - 1 <= maxPersistId && offset + count * 4 <= directory.end);
      remainingEntries -= count;
      requirePpt(remainingEntries >= 0);
      for (let index = 0; index < count; index++, offset += 4) {
        const id = firstId + index, location = u32(offset);
        const object = records.get(location);
        requirePpt(object && location >= previous && object.end <= directory.offset && !revisionIds.has(id));
        revisionIds.add(id);
        // Traverse newest to oldest so an earlier edit cannot replace a newer object.
        if (!objects.has(id)) objects.set(id, object);
      }
    }
    editOffset = previous;
  } while (editOffset);
  return objects;
}

function requireNoMacros(docInfo, ppt) {
  for (const info of ppt.childRecords(docInfo)) {
    if (info.type !== recordTypes.vbaInfo) continue;
    requirePpt(matches(info, recordTypes.vbaInfo, containerVersion, 20, 1));
    const macro = ppt.record(info.data, info.end);
    requirePpt(matches(macro, recordTypes.vbaInfoAtom, 2, 12) && macro.end === info.end);
    requirePpt(ppt.u32(macro.data + 4) === 0, '含 VBA 宏的旧版 PowerPoint 文稿无法读取。');
  }
}

function textRole(code) {
  if (code === 0 || code === 6) return 'title';
  return code === 1 || code === 5 || code === 7 || code === 8 ? 'body' : 'other';
}

function readTextBody(record, ppt, budget) {
  requirePpt(matches(record, record.type, 0) && (record.type !== recordTypes.textChars || record.size % 2 === 0));
  budget.textBytes += record.size;
  requirePpt(budget.textBytes <= maxPreviewTextBytes, '旧版 PowerPoint 文稿的文字超出预览范围。');
  const bytes = ppt.bytes.subarray(record.data, record.end);
  if (record.type === recordTypes.textChars) {
    try { return utf16.decode(bytes); } catch { throw new Error(defaultFormatError); }
  }
  // TextBytesAtom stores the exact low byte of each UTF-16 code unit, including 0x80–0x9f.
  let text = '';
  for (let start = 0; start < bytes.length; start += 8192) text += String.fromCharCode(...bytes.subarray(start, start + 8192));
  return text;
}

function parseTextRecord(record, state, ppt, budget) {
  if (record.type === recordTypes.textHeader) {
    requirePpt(record.version === 0 && record.size === 4 && record.instance <= 5);
    state.push({ role: textRole(ppt.u32(record.data)) });
    requirePpt(state.length <= maxTextBodiesPerSlide);
  } else if (record.type === recordTypes.textChars || record.type === recordTypes.textBytes) {
    const body = state.at(-1);
    requirePpt(body && body.text === undefined);
    body.text = readTextBody(record, ppt, budget).replace(/\r\n?|\u000b/g, '\n').replaceAll('\u0000', '');
  }
}

function shapePosition(anchor, ppt) {
  if (!matches(anchor, recordTypes.clientAnchor, 0) || ![8, 16].includes(anchor.size)) return {};
  const step = anchor.size / 4, integer = step === 2 ? ppt.i16 : ppt.i32;
  const [top, left, right, bottom] = [0, 1, 2, 3].map(index => integer(anchor.data + index * step));
  return right > left && bottom > top ? { left, top, width: right - left, height: bottom - top } : {};
}

function readShape(shape, state, ppt, budget) {
  let anchor, textbox;
  for (const item of ppt.childRecords(shape)) {
    if (item.type === recordTypes.clientAnchor) anchor = item;
    if (item.type === recordTypes.clientTextBox) textbox = item;
  }
  if (!textbox) return;
  // Some producers write the client textbox header as an atom, but its payload still contains records.
  requirePpt(textbox.version === containerVersion || textbox.version === 0);
  const position = shapePosition(anchor, ppt);
  const bodies = [];
  for (const item of ppt.childRecords(textbox)) {
    if (item.type === recordTypes.outlineTextRef) {
      requirePpt(matches(item, recordTypes.outlineTextRef, 0, 4));
      const index = ppt.i32(item.data);
      const body = state.outline[index];
      requirePpt(body);
      if (!state.referenced.has(index)) {
        state.referenced.add(index);
        if (body.text?.trim()) state.placed.push({ ...body, ...position });
      }
    } else {
      parseTextRecord(item, bodies, ppt, budget);
    }
  }
  for (const body of bodies) {
    if (body.text?.trim()) state.placed.push({ ...body, ...position });
  }
  requirePpt(state.placed.length <= maxTextBodiesPerSlide);
}

function readDrawing(container, state, ppt, budget, depth = 0) {
  requirePpt(container.version === containerVersion && depth <= maxDrawingDepth);
  for (const shape of ppt.childRecords(container)) {
    if (shape.type === recordTypes.drawingContainer || shape.type === recordTypes.groupShapeContainer) {
      readDrawing(shape, state, ppt, budget, depth + 1);
    } else if (shape.type === recordTypes.shapeContainer) {
      requirePpt(shape.version === containerVersion);
      readShape(shape, state, ppt, budget);
    }
  }
}

function readSlides(outlineList, objects, ppt, budget, maxSlides, includeText) {
  const slides = [], indexes = new Set(), locations = new Set();
  if (!outlineList) return slides;
  for (const item of ppt.childRecords(outlineList)) {
    if (item.type !== recordTypes.slidePersist) {
      if (item.type === recordTypes.textHeader || item.type === recordTypes.textChars || item.type === recordTypes.textBytes) {
        requirePpt(slides.length > 0);
        if (includeText) parseTextRecord(item, slides.at(-1).outline, ppt, budget);
      }
      continue;
    }
    requirePpt(matches(item, recordTypes.slidePersist, 0, 20));
    requirePpt(slides.length < maxSlides, '旧版 PowerPoint 文稿的页数超出预览范围。');
    const id = ppt.u32(item.data + 12);
    const location = objects.get(ppt.u32(item.data));
    requirePpt(matches(location, recordTypes.slide, containerVersion) && !indexes.has(id) && !locations.has(location.offset));
    indexes.add(id);
    locations.add(location.offset);
    const slideAtom = ppt.record(location.data, location.end);
    requirePpt(matches(slideAtom, recordTypes.slideAtom, 2, 24));
    slides.push({ location, outline: [] });
  }
  if (!includeText) return slides;
  return slides.map(({ location, outline }) => {
    const state = { outline, placed: [], referenced: new Set() };
    for (const item of ppt.childRecords(location)) {
      if (item.type === recordTypes.drawing) readDrawing(item, state, ppt, budget);
    }
    const remaining = outline.filter((body, index) => !state.referenced.has(index) && body.text?.trim());
    return { paragraphs: [...state.placed, ...remaining] };
  });
}

function parseLegacyPresentation(bytes, maxSlides, includeText, signal) {
  signal?.throwIfAborted();
  requirePpt(bytes instanceof Uint8Array);
  let streams;
  try {
    streams = readProjectCompoundStreams(bytes, { names: [currentUserStream, documentStream], blockedRootNames });
  } catch {
    throw new Error(defaultFormatError);
  }
  const userBytes = streams.get(currentUserStream), pptBytes = streams.get(documentStream);
  requirePpt(userBytes && pptBytes);
  const budget = { records: maxRecords, textBytes: 0 };
  const lastEdit = latestEditOffset(userBytes, budget, signal);
  const ppt = reader(pptBytes, budget, signal);
  const topLevel = new Map();
  for (const record of ppt.records(0, pptBytes.length)) {
    requirePpt(record.type !== recordTypes.cryptSession, '加密的旧版 PowerPoint 文稿无法读取。');
    topLevel.set(record.offset, record);
  }
  const objects = persistDirectory(topLevel, ppt, lastEdit);
  const document = objects.get(1);
  requirePpt(matches(document, recordTypes.document, containerVersion));
  const documentAtom = ppt.record(document.data, document.end);
  requirePpt(matches(documentAtom, recordTypes.documentAtom, 1, 40));
  const width = ppt.i32(documentAtom.data), height = ppt.i32(documentAtom.data + 4);
  requirePpt(width >= 576 && width <= 32256 && height >= 576 && height <= 32256);
  let outlineList;
  for (const item of ppt.childRecords(document)) {
    if (item.type === recordTypes.docInfoList) {
      requirePpt(matches(item, recordTypes.docInfoList, containerVersion));
      requireNoMacros(item, ppt);
    }
    if (item.type === recordTypes.slideListWithText && item.instance === 0) {
      requirePpt(!outlineList && item.version === containerVersion);
      outlineList = item;
    }
  }
  return { width, height, slides: readSlides(outlineList, objects, ppt, budget, maxSlides, includeText) };
}

export function isLegacyPresentationBytes(bytes) {
  try {
    parseLegacyPresentation(bytes, Infinity, false);
    return true;
  } catch {
    return false;
  }
}

/** Read only the slide text and its available absolute anchors. No embedded content is loaded. */
export function readLegacyPresentation(bytes, { maxSlides = 500, signal } = {}) {
  const presentation = parseLegacyPresentation(bytes, maxSlides, true, signal);
  requirePpt(presentation.slides.length > 0, '旧版 PowerPoint 文稿中没有可预览的幻灯片。');
  return presentation;
}
