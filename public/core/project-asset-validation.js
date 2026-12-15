import { isProjectAssetMime, isProjectAssetSize, DXF_ASSET_MIME, DWG_ASSET_MIME, OFD_ASSET_MIME, DOTX_ASSET_MIME, DOCM_ASSET_MIME, DOTM_ASSET_MIME,
  XLTX_ASSET_MIME, XLSM_ASSET_MIME, XLTM_ASSET_MIME, KEYNOTE_ASSET_MIME, LEGACY_WORD_ASSET_MIME, RTF_ASSET_MIME,
  PPSX_ASSET_MIME, POTX_ASSET_MIME, PPTM_ASSET_MIME, PPSM_ASSET_MIME, POTM_ASSET_MIME, MACRO_OFFICE_ASSET_MAIN_TYPES,
  PROJECT_ASSET_FILE_BYTES, PROJECT_PRESENTATION_FILE_BYTES } from './project-asset-types.js';
import { validateDeflate } from './mindmap-deflate.js';
import { elements, parseXML, textContent } from './mindmap-markup.js';
import { extractInvoiceXml, INVOICE_XML_MAX_BYTES } from './smart-document-invoice-xml.js';
import { compoundSignatureMatches } from './project-asset-cfb.js';
import { isLegacyWorkbookBytes, legacyWorkbookPrefixMatches } from './project-asset-xls.js';
import { isRtfAttachment, rtfPrefixMatches } from './project-asset-rtf.js';
import { dwgHeaderMatches } from './project-asset-dwg.js';

const officeMainPart = {
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'word/document.xml',
  [DOTX_ASSET_MIME]: 'word/document.xml',
  [DOCM_ASSET_MIME]: 'word/document.xml',
  [DOTM_ASSET_MIME]: 'word/document.xml',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xl/workbook.xml',
  [XLTX_ASSET_MIME]: 'xl/workbook.xml',
  [XLSM_ASSET_MIME]: 'xl/workbook.xml',
  [XLTM_ASSET_MIME]: 'xl/workbook.xml',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'ppt/presentation.xml',
  [PPSX_ASSET_MIME]: 'ppt/presentation.xml',
  [POTX_ASSET_MIME]: 'ppt/presentation.xml',
  [PPTM_ASSET_MIME]: 'ppt/presentation.xml',
  [PPSM_ASSET_MIME]: 'ppt/presentation.xml',
  [POTM_ASSET_MIME]: 'ppt/presentation.xml',
};
const ascii = (bytes, offset, length) => String.fromCharCode(...bytes.subarray(offset, offset + length));
const headIs = (bytes, expected) => expected.every((byte, index) => bytes[index] === byte);
const view = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

function bitmapMatches(bytes, size) {
  const headersSize = 14 + 40;
  if (bytes.length < headersSize || !headIs(bytes, [0x42, 0x4d])) return false;
  const header = view(bytes);
  if (header.getUint32(2, true) !== size || header.getUint32(6, true) !== 0 ||
      header.getUint32(14, true) !== 40 || header.getUint16(26, true) !== 1 ||
      header.getUint32(30, true) !== 0) return false;
  const width = header.getInt32(18, true), height = Math.abs(header.getInt32(22, true));
  const bits = header.getUint16(28, true), pixelOffset = header.getUint32(10, true);
  const colors = header.getUint32(46, true);
  if (width < 1 || height < 1 || (bits !== 24 && bits !== 32) || colors > 2 ** bits ||
      pixelOffset < headersSize + colors * 4 || pixelOffset >= size) return false;
  const stride = Math.ceil(width * bits / 32) * 4;
  const pixelBytes = size - pixelOffset, declaredBytes = header.getUint32(34, true);
  // Divide the bounded byte range instead of multiplying two file-controlled dimensions.
  return pixelBytes % stride === 0 && pixelBytes / stride === height && (declaredBytes === 0 || declaredBytes === pixelBytes);
}

const objVertex = /^[ \t]*v(?:[ \t]+[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?){3}(?=[ \t\r\n]|$)/m;
const objPrimitive = /^[ \t]*(?:f|l|p)[ \t]+-?\d/m;
const binaryFbx = bytes => bytes.length >= 27 && ascii(bytes,0,23) === 'Kaydara FBX Binary  \x00\x1a\x00';

export function projectAssetPrefixMatches(bytes, mime, size) {
  if (mime === 'model/x-maya-ascii') return /^\s*\/\/\s*Maya ASCII\s+[\w.]+\s+scene\b/i.test(new TextDecoder().decode(bytes));
  if (mime === 'model/x-maya-binary') {
    if(bytes.length<24)return false;
    const group=ascii(bytes,0,4),head=group==='FOR8'?16:8;
    if(!['FOR4','FOR8'].includes(group)||size<head*2+8||bytes.length<head*2+8)return false;
    const data=view(bytes);
    const length=at=>head===16?Number(data.getBigUint64(at+8)):data.getUint32(at+4);
    const child=head+4,n=length(child);
    return length(0)===size-head&&ascii(bytes,head,4)==='Maya'&&ascii(bytes,child,4)===group&&
      n>=4&&child+head+n<=size&&ascii(bytes,child+head,4)==='HEAD';
  }
  if (mime === 'model/fbx') {
    if (binaryFbx(bytes)) {
      const version = view(bytes).getUint32(23,true);
      return size > 40 && version >= 7000 && version < 8000;
    }
    return /^[ \t]*FBXVersion:[ \t]*7\d{3}[ \t]*$/m.test(new TextDecoder().decode(bytes));
  }
  if (mime === 'model/obj') {
    const source = new TextDecoder().decode(bytes);
    return !source.includes('\0') && objVertex.test(source);
  }
  if (mime === 'application/vnd.ms-excel') return legacyWorkbookPrefixMatches(bytes);
  if (mime === 'application/vnd.ms-powerpoint' || mime === LEGACY_WORD_ASSET_MIME) return compoundSignatureMatches(bytes);
  if (mime === RTF_ASSET_MIME) return rtfPrefixMatches(bytes);
  if (mime === 'image/png') return headIs(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (mime === 'image/jpeg') return headIs(bytes, [0xff, 0xd8, 0xff]);
  if (mime === 'image/gif') return bytes.length >= 10 && ['GIF87a', 'GIF89a'].includes(ascii(bytes, 0, 6));
  if (mime === 'image/webp') return bytes.length >= 16 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP' && ['VP8 ', 'VP8L', 'VP8X'].includes(ascii(bytes, 12, 4));
  if (mime === 'image/bmp') return bitmapMatches(bytes, size);
  if (mime === 'video/mp4' || mime === 'video/quicktime') {
    if (bytes.length < 16 || ascii(bytes, 4, 4) !== 'ftyp') return false;
    const block = view(bytes).getUint32(0), brand = ascii(bytes, 8, 4);
    return block >= 16 && block <= size && (mime === 'video/quicktime' ? brand === 'qt  ' : /^(?:isom|iso[2-9]|mp4[12]|avc1|M4V |M4A |MSNV|dash|cmfc|cmfs)$/.test(brand));
  }
  if (mime === 'video/webm') return bytes.length >= 12 && headIs(bytes, [0x1a, 0x45, 0xdf, 0xa3]) && new TextDecoder().decode(bytes).includes('webm');
  if (['video/ogg', 'audio/ogg', 'application/ogg'].includes(mime)) return bytes.length >= 27 && ascii(bytes, 0, 4) === 'OggS' && bytes[4] === 0;
  if (mime === 'audio/flac') return size > 42 && ascii(bytes, 0, 4) === 'fLaC' && (bytes[4] & 0x7f) === 0 && bytes[5] === 0 && bytes[6] === 0 && bytes[7] === 34;
  return false;
}

export function jpegDimensions(bytes) {
  if (!headIs(bytes, [0xff, 0xd8, 0xff])) return;
  const data = view(bytes);
  for (let offset = 2; offset + 4 < data.byteLength;) {
    if (bytes[offset++] !== 0xff) return;
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (offset + 2 > data.byteLength || marker === 0xda || marker === 0xd9) return;
    const length = data.getUint16(offset);
    if (length < 2 || offset + length > data.byteLength) return;
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker) && length >= 8) {
      return [data.getUint16(offset + 5), data.getUint16(offset + 3)];
    }
    offset += length;
  }
}

async function waveMatches(prefix, size, read) {
  if (prefix.length < 12 || ascii(prefix, 0, 4) !== 'RIFF' || ascii(prefix, 8, 4) !== 'WAVE') return false;
  const end = view(prefix).getUint32(4, true) + 8;
  if (end > size) return false;
  let format = false;
  for (let offset = 12, count = 0; count < 128 && offset + 8 <= end; count++) {
    const header = await read(offset, 8);
    if (header.length !== 8) return false;
    const name = ascii(header, 0, 4), length = view(header).getUint32(4, true);
    const next = offset + 8 + length + (length % 2);
    if (next > end) return false;
    if (name === 'fmt ' && length >= 16) {
      const bytes = await read(offset + 8, 16);
      if (bytes.length !== 16) return false;
      const fields = view(bytes);
      format = fields.getUint16(0, true) > 0 && fields.getUint16(2, true) > 0 && fields.getUint32(4, true) > 0;
    } else if (name === 'data' && format) return length > 0;
    offset = next;
  }
  return false;
}

const mpeg1Rates = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const mpeg2Rates = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
async function mp3Matches(prefix, size, read) {
  let start = 0;
  if (ascii(prefix, 0, 3) === 'ID3') {
    if (prefix.length < 10 || ![2, 3, 4].includes(prefix[3]) || prefix[4] === 255 || prefix.subarray(6, 10).some(byte => byte >= 128)) return false;
    start = 10 + prefix.subarray(6, 10).reduce((total, byte) => total * 128 + byte, 0);
    if (prefix[3] === 4 && prefix[5] & 0x10) start += 10;
  }
  if (start + 4 > size) return false;
  const frame = start + 4 <= prefix.length ? prefix.subarray(start, start + 4) : await read(start, 4);
  if (frame.length < 4 || frame[0] !== 0xff || (frame[1] & 0xe0) !== 0xe0 || (frame[1] >> 1 & 3) !== 1) return false;
  const version = frame[1] >> 3 & 3, sampleIndex = frame[2] >> 2 & 3;
  const rate = (version === 3 ? mpeg1Rates : mpeg2Rates)[frame[2] >> 4];
  const frequency = [44100, 48000, 32000][sampleIndex] / (version === 3 ? 1 : version === 2 ? 2 : 4);
  if (version === 1 || !rate || !frequency) return false;
  const length = Math.floor((version === 3 ? 144000 : 72000) * rate / frequency) + (frame[2] >> 1 & 1);
  return start + length <= size;
}

const invalidTextCharacters = /[\u0000-\u0008\u000b-\u000c\u000e-\u001f\u007f-\u009f]/u;

function projectAssetTextDecoder(prefix) {
  const encoding = headIs(prefix, [0xff, 0xfe]) ? 'utf-16le' : headIs(prefix, [0xfe, 0xff]) ? 'utf-16be' : 'utf-8';
  return new TextDecoder(encoding, { fatal: true });
}

export function decodeProjectAssetText(bytes) {
  let text;
  try { text = projectAssetTextDecoder(bytes).decode(bytes); }
  catch { throw Error('附件文本编码无效'); }
  if (invalidTextCharacters.test(text)) throw Error('附件含无效的文本字符');
  return text;
}

async function textMatches(prefix, size, read, inspect) {
  const decoder = projectAssetTextDecoder(prefix);
  for (let position = 0; position < size;) {
    const length = Math.min(256 * 1024, size - position);
    const bytes = await read(position, length);
    if (bytes.length !== length) return false;
    position += length;
    try {
      const text = decoder.decode(bytes, { stream: position < size });
      if (invalidTextCharacters.test(text)) return false;
      inspect?.(text);
    }
    catch { return false; }
  }
  return true;
}

const zipLocal = 0x04034b50, zipEntry = 0x02014b50, zipEnd = 0x06054b50;
const officeTypesName = '[Content_Types].xml';
const officeTypesLimit = 2 * 1024 * 1024;
const keynoteIndexLimit = 16 * 1024 * 1024;

async function zipEntryReader(read, item, directoryOffset, inflateLimit) {
  if (!item || item.flags & 1 || ![0, 8].includes(item.method) || !item.size) return null;
  const header = await read(item.offset, 30);
  if (header.length !== 30) return null;
  const fields = view(header);
  if (fields.getUint32(0, true) !== zipLocal || fields.getUint16(6, true) !== item.flags || fields.getUint16(8, true) !== item.method) return null;
  const nameLength = fields.getUint16(26, true);
  const offset = item.offset + 30 + nameLength + fields.getUint16(28, true);
  if (nameLength !== item.nameBytes.length || offset + item.compressed > directoryOffset) return null;
  const localName = await read(item.offset + 30, nameLength);
  if (localName.length !== nameLength || !item.nameBytes.every((byte, index) => byte === localName[index])) return null;
  if (item.method === 0) return item.size === item.compressed ? (position, length) => read(offset + position, length) : null;
  if (item.size > inflateLimit || item.compressed > inflateLimit) return null;
  const bytes = await read(offset, item.compressed);
  if (bytes.length !== item.compressed) return null;
  try {
    validateDeflate(bytes, item.size);
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    const output = new Uint8Array(await new Response(stream).arrayBuffer());
    return output.length === item.size ? async (position, length) => output.subarray(position, position + length) : null;
  } catch { return null; }
}

async function zipOfficeXml(read, item, directoryOffset, limit = officeTypesLimit) {
  if (item.size > limit || item.compressed > limit) return '';
  const entryRead = await zipEntryReader(read, item, directoryOffset, limit);
  if (!entryRead) return '';
  const bytes = await entryRead(0, item.size);
  if (bytes.length !== item.size) return '';
  try {
    const encoding = headIs(bytes, [0xff, 0xfe]) || headIs(bytes, [0x3c, 0]) ? 'utf-16le'
      : headIs(bytes, [0xfe, 0xff]) || headIs(bytes, [0, 0x3c]) ? 'utf-16be' : 'utf-8';
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch { return ''; }
}

const contentTypesNamespace = 'http://schemas.openxmlformats.org/package/2006/content-types';
const packageRelationshipsNamespace = 'http://schemas.openxmlformats.org/package/2006/relationships';
const officeRelationshipTypes = new Set([
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument',
  'http://purl.oclc.org/ooxml/officeDocument/relationships/officeDocument',
]);
const wordVariant = { family: 'wordprocessingml', rootName: 'document' };
const excelVariant = { family: 'spreadsheetml', rootName: 'workbook' };
const presentationVariant = { family: 'presentationml', rootName: 'presentation' };
const strictOfficeVariants = {
  [DOTX_ASSET_MIME]: wordVariant, [DOCM_ASSET_MIME]: wordVariant, [DOTM_ASSET_MIME]: wordVariant,
  [XLTX_ASSET_MIME]: excelVariant, [XLSM_ASSET_MIME]: excelVariant, [XLTM_ASSET_MIME]: excelVariant,
  [PPSX_ASSET_MIME]: presentationVariant, [POTX_ASSET_MIME]: presentationVariant,
  [PPTM_ASSET_MIME]: presentationVariant, [PPSM_ASSET_MIME]: presentationVariant, [POTM_ASSET_MIME]: presentationVariant,
};
const officeMainTypeFamily = /^application\/vnd\.openxmlformats-officedocument\.(wordprocessingml|spreadsheetml|presentationml)\.[a-z]+\.main\+xml$/i;
const macroMainTypeFamily = /^application\/vnd\.ms-(word|excel|powerpoint)\.[a-z.]+\.macroEnabled(?:Template)?\.main(?:\+xml)?$/i;
const families = { word: 'wordprocessingml', excel: 'spreadsheetml', powerpoint: 'presentationml' };
const macroType = /macroEnabled|vbaProject|vbaData/i;

function xmlNamespace(node, parent) {
  const parts = node.name.split(':');
  if (parts.length > 2 || parts.some(part => !part)) return undefined;
  const attribute = parts.length === 2 ? `xmlns:${parts[0]}` : 'xmlns';
  return node.attrs[attribute] ?? parent?.attrs[attribute];
}

function caseInsensitivePartPath(path) {
  try { return decodeURIComponent(path).toLowerCase(); }
  catch { return path.toLowerCase(); }
}

async function zipOfficeVariantMatches(read, entries, offset, main, mime, { family, rootName }) {
  try {
    const macroMainType = MACRO_OFFICE_ASSET_MAIN_TYPES[mime];
    const types = parseXML(await zipOfficeXml(read, entries.get(officeTypesName), offset));
    if (types.local !== 'Types' || xmlNamespace(types) !== contentTypesNamespace) return false;
    let hasMain = false;
    for (const node of elements(types)) {
      if (xmlNamespace(node, types) !== contentTypesNamespace || !['Override', 'Default'].includes(node.local)) return false;
      const { PartName, ContentType, Extension } = node.attrs;
      if (node.local === 'Override' ? !PartName : !Extension) return false;
      const partPath = caseInsensitivePartPath(PartName ?? '');
      if (!ContentType || !macroMainType && (macroType.test(ContentType) || macroType.test(partPath))) return false;
      const macroFamily = macroMainTypeFamily.exec(ContentType)?.[1].toLowerCase();
      const declaredFamily = families[macroFamily] ?? officeMainTypeFamily.exec(ContentType)?.[1].toLowerCase();
      if (partPath === `/${main}` || declaredFamily === family) {
        if (hasMain || node.local !== 'Override' || PartName !== `/${main}` || ContentType !== (macroMainType ?? `${mime}.main+xml`)) return false;
        hasMain = true;
      }
    }
    if (!hasMain) return false;
    const relationships = parseXML(await zipOfficeXml(read, entries.get('_rels/.rels'), offset));
    if (relationships.local !== 'Relationships' || xmlNamespace(relationships) !== packageRelationshipsNamespace) return false;
    const ids = new Set();
    let hasDocument = false;
    for (const node of elements(relationships)) {
      const { Id, Type, Target, TargetMode } = node.attrs;
      if (node.local !== 'Relationship' || xmlNamespace(node, relationships) !== packageRelationshipsNamespace ||
        !Id || !Type || !Target || ids.has(Id)) return false;
      ids.add(Id);
      if (officeRelationshipTypes.has(Type)) {
        if (hasDocument || (TargetMode && TargetMode !== 'Internal') || (Target !== main && Target !== `/${main}`)) return false;
        hasDocument = true;
      }
    }
    if (!hasDocument) return false;
    const root = parseXML(await zipOfficeXml(read, entries.get(main), offset, 4 * 1024 * 1024));
    const namespace = xmlNamespace(root);
    return root.local === rootName && (namespace === `http://schemas.openxmlformats.org/${family}/2006/main`
      || namespace === `http://purl.oclc.org/ooxml/${family}/main`);
  } catch { return false; }
}

async function zipDirectory(prefix, size, read, visit, listNames = false) {
  if (prefix.length < 22 || ![zipLocal, zipEnd].includes(view(prefix).getUint32(0, true))) return null;
  let tailLength = 22, tail = await read(size - tailLength, tailLength);
  if (tail.length !== tailLength) return null;
  if (view(tail).getUint32(0, true) !== zipEnd || view(tail).getUint16(20, true) !== 0) {
    tailLength = Math.min(size, 65557);
    tail = await read(size - tailLength, tailLength);
    if (tail.length !== tailLength) return null;
  }
  const footer = view(tail);
  let end = tail.length - 22;
  while (end >= 0 && !(footer.getUint32(end, true) === zipEnd && end + 22 + footer.getUint16(end + 20, true) === tail.length)) end--;
  if (end < 0 || footer.getUint16(end + 4, true) || footer.getUint16(end + 6, true)) return null;
  const count = footer.getUint16(end + 10, true), sizeOfDirectory = footer.getUint32(end + 12, true), offset = footer.getUint32(end + 16, true);
  if (footer.getUint16(end + 8, true) !== count || count > 60000 || sizeOfDirectory > 16 * 1024 * 1024 || offset + sizeOfDirectory !== size - tailLength + end) return null;
  const directory = sizeOfDirectory ? await read(offset, sizeOfDirectory) : new Uint8Array();
  if (directory.length !== sizeOfDirectory) return null;
  const headers = view(directory);
  let position = 0;
  for (let index = 0; index < count; index++) {
    if (position + 46 > directory.length || headers.getUint32(position, true) !== zipEntry || headers.getUint16(position + 34, true)) return null;
    const nameLength = headers.getUint16(position + 28, true), compressed = headers.getUint32(position + 20, true);
    const localOffset = headers.getUint32(position + 42, true), next = position + 46 + nameLength + headers.getUint16(position + 30, true) + headers.getUint16(position + 32, true);
    if (!nameLength || next > directory.length || localOffset + 30 + nameLength + compressed > offset) return null;
    if (visit && (listNames || nameLength < 1024)) {
      const flags = headers.getUint16(position + 8, true);
      const name = listNames ? decodeZipEntryName(directory.subarray(position + 46, position + 46 + nameLength), flags)
        : ascii(directory, position + 46, nameLength);
      const item = { name, offset: localOffset, compressed, size: headers.getUint32(position + 24, true), flags,
        method: headers.getUint16(position + 10, true), crc: headers.getUint32(position + 16, true),
        nameBytes: directory.subarray(position + 46, position + 46 + nameLength),
      };
      if (listNames) {
        const attrs = headers.getUint32(position + 38, true);
        item.folder = name.endsWith('/') || (attrs & 16) !== 0 || (attrs >>> 16 & 0xf000) === 0x4000;
      }
      if (visit(item) === false) return null;
    }
    position = next;
  }
  return position === directory.length ? offset : null;
}

const cp437 = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0';
const utf8ZipNames = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function decodeZipEntryName(bytes, flags) {
  let name;
  if (flags & 0x800) {
    name = new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
  } else {
    try { name = utf8ZipNames.decode(bytes); }
    catch { name = Array.from(bytes, byte => byte < 128 ? String.fromCharCode(byte) : cp437[byte - 128]).join(''); }
  }
  return name.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu, '�');
}

function ofdPartPath(path, parent = '') {
  if (typeof path !== 'string' || !path.trim() || /[\\:\x00-\x1f\x7f]/u.test(path)) return '';
  const parts = parent && !path.startsWith('/') ? parent.split('/').slice(0, -1) : [];
  for (const part of path.trim().split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (!parts.length) return '';
      parts.pop();
    } else parts.push(part);
  }
  return parts.join('/');
}

async function zipOfdMatches(prefix, size, read) {
  const entries = new Map();
  const boundary = await zipDirectory(prefix, size, read, item => {
    let name;
    try { name = utf8ZipNames.decode(item.nameBytes); } catch { return false; }
    const path = item.folder ? name.replace(/\/$/u, '') : name;
    if (path.length > 1024 || !path || ofdPartPath(path) !== path || entries.has(path)
      || item.flags & ~0x80e || ![0, 8].includes(item.method)) return false;
    entries.set(path, item);
  }, true);
  if (boundary === null || !entries.has('OFD.xml')) return false;
  const { crc32 } = await import('./spreadsheet-archive.js');
  const namespace = 'http://www.ofdspec.org/2016';
  async function readXml(path, rootName) {
    const item = entries.get(path);
    const maxXml = 2 * 1024 * 1024;
    if (!item || item.folder || item.size > maxXml || item.compressed > maxXml) throw Error('OFD 文档结构无效');
    const readEntry = await zipEntryReader(read, item, boundary, maxXml);
    const bytes = await readEntry?.(0, item.size);
    if (!bytes || bytes.length !== item.size || crc32(bytes) !== item.crc) throw Error('OFD 文档结构无效');
    const decoded = new TextDecoder('utf-8', { fatal:true }).decode(bytes);
    const root = parseXML(decoded);
    if (root.local !== rootName || xmlNamespace(root) !== namespace) throw Error('OFD 文档结构无效');
    return root;
  }
  try {
    const index = await readXml('OFD.xml', 'OFD');
    const bodies = elements(index, 'DocBody');
    if (!bodies.length || bodies.length > 100) return false;
    const documents = new Set();
    for (const body of bodies) {
      const [root, extra] = elements(body, 'DocRoot');
      const path = root && ofdPartPath(textContent(root));
      if (!path || extra || documents.has(path)) return false;
      documents.add(path);
      const document = await readXml(path, 'Document');
      const [pages, duplicate] = elements(document, 'Pages');
      if (!pages || duplicate) return false;
      const pageList = elements(pages, 'Page'), ids = new Set();
      if (!pageList.length) return false;
      for (const { attrs:{ ID, BaseLoc } } of pageList) {
        const entry = entries.get(ofdPartPath(BaseLoc, path));
        if (!/^[1-9]\d*$/u.test(ID ?? '') || ids.has(ID) || !entry || entry.folder || !entry.size) return false;
        ids.add(ID);
      }
    }
    return true;
  } catch { return false; }
}

/** Directory metadata only. Entry payloads are never parsed or extracted. */
export async function listProjectZipDirectory(size, read) {
  if (!Number.isSafeInteger(size) || size < 22 || size > PROJECT_ASSET_FILE_BYTES) throw Error('ZIP 大小无效，无法查看目录');
  const prefix = await read(0, 22);
  const entries = [];
  const indexed = await zipDirectory(prefix, size, read, ({ name, folder, size }) => {
    entries.push({ name, folder, size });
  }, true);
  if (indexed === null) throw Error('无法读取此 ZIP 的目录，请下载原件');
  return entries;
}

/** Load the XML and supported bitmap parts used by the read-only presentation renderer. */
export async function readProjectPresentationParts(size, read) {
  const invalid = message => Error(`演示文稿无法预览：${message}，请下载原件`);
  if (!Number.isSafeInteger(size) || size < 22 || size > PROJECT_PRESENTATION_FILE_BYTES) {
    throw invalid('PPTX 文件大小无效或超过 200 MB');
  }
  const maxPartBytes = 4 * 1024 * 1024, maxTotalBytes = 32 * 1024 * 1024;
  const names = new Set(), entries = [];
  const directoryOffset = await zipDirectory(await read(0, 22), size, read, item => {
    let name;
    try { name = utf8ZipNames.decode(item.nameBytes); } catch { return false; }
    if (entries.length >= 2048 || name.length >= 1024 || /[\\:\x00-\x1f\x7f]/u.test(name)
      || name.startsWith('/') || name.split('/').includes('..') || names.has(name.toLowerCase())
      || macroType.test(caseInsensitivePartPath(name)) || item.flags & ~0x80e || ![0, 8].includes(item.method)) return false;
    item.name = name;
    names.add(name.toLowerCase());
    entries.push(item);
  }, true);
  if (directoryOffset === null) throw invalid('ZIP 目录无效');

  entries.sort((first, second) => first.offset - second.offset);
  let total = 0;
  const selected = [];
  for (const [index, item] of entries.entries()) {
    const nextOffset = entries[index + 1]?.offset ?? directoryOffset;
    if (item.offset + 30 + item.nameBytes.length + item.compressed > nextOffset) throw invalid('ZIP 部件重叠');
    const bitmap = /\.(?:png|jpe?g)$/iu.test(item.name);
    if (!item.size || !bitmap && !/\.(?:xml|rels)$/iu.test(item.name)) continue;
    if (item.size > maxPartBytes || item.compressed > maxPartBytes) {
      if (bitmap) continue;
      throw invalid('文稿部件超过预览大小上限');
    }
    total += item.size;
    if (total > maxTotalBytes) throw invalid('可预览内容超过 32 MiB');
    selected.push({ item, nextOffset });
  }
  const { crc32 } = await import('./spreadsheet-archive.js');
  const readGroups = [], maxCombinedRange = 512 * 1024;
  for (const entry of selected) {
    const group = readGroups.at(-1);
    if (group && group.at(-1).nextOffset === entry.item.offset
        && entry.nextOffset - group[0].item.offset <= maxCombinedRange) group.push(entry);
    else readGroups.push([entry]);
  }
  const parts = new Map();
  async function readGroup(group) {
    let readEntryRange = read;
    if (group.length > 1) {
      const start = group[0].item.offset, length = group.at(-1).nextOffset - start;
      const window = await read(start, length);
      if (window.length !== length) throw invalid('ZIP 部件无效');
      readEntryRange = (offset, size) => window.subarray(offset - start, offset - start + size);
    }
    for (const { item, nextOffset } of group) {
      const entryRead = await zipEntryReader(readEntryRange, item, nextOffset, maxPartBytes);
      if (!entryRead) throw invalid('ZIP 部件无效');
      const bytes = await entryRead(0, item.size);
      if (bytes.length !== item.size || crc32(bytes) !== item.crc) throw invalid('ZIP 部件校验失败');
      parts.set(item.name, bytes);
    }
  }
  for (let index = 0; index < readGroups.length; index += 6) {
    await Promise.all(readGroups.slice(index, index + 6).map(readGroup));
  }
  return parts;
}

async function zipOfficeMatches(prefix, size, mime, read) {
  const main = officeMainPart[mime];
  const needed = new Set([officeTypesName, '_rels/.rels', main]), officeEntries = new Map();
  const strictVariant = strictOfficeVariants[mime];
  const allowsMacros = Object.hasOwn(MACRO_OFFICE_ASSET_MAIN_TYPES, mime);
  const expectedPaths = strictVariant ? new Set([...needed].map(name => name.toLowerCase())) : null;
  const offset = await zipDirectory(prefix, size, read, item => {
    if (!allowsMacros && /\bvbaProject\.bin$/i.test(item.name)) return false;
    if (strictVariant) {
      const name = caseInsensitivePartPath(item.name);
      if ((!allowsMacros && macroType.test(name)) || (expectedPaths.has(name) && !needed.has(item.name))) return false;
    }
    if (!needed.has(item.name)) return;
    if (officeEntries.has(item.name) || !item.size || item.flags & 1) return false;
    officeEntries.set(item.name, item);
  });
  if (offset === null || officeEntries.size !== needed.size) return false;
  if (strictVariant) return zipOfficeVariantMatches(read, officeEntries, offset, main, mime, strictVariant);
  const xml = (await zipOfficeXml(read, officeEntries.get(officeTypesName), offset)).replace(/<!--[\s\S]*?-->/g, '');
  if (!/^\s*(?:<\?xml[^>]*>\s*)?<(?:[\w.-]+:)?Types\b/.test(xml) || /<!DOCTYPE|<!ENTITY|macroEnabled|vbaProject/i.test(xml)) return false;
  for (const match of xml.matchAll(/<(?:[\w.-]+:)?Override\b([^<>]*)\/?\s*>/g)) {
    const attributes = new Map([...match[1].matchAll(/\b(PartName|ContentType)\s*=\s*(['"])(.*?)\2/g)].map(item => [item[1], item[3]]));
    if (attributes.get('PartName') === `/${main}` && attributes.get('ContentType') === `${mime}.main+xml`) return true;
  }
  return false;
}

const keynotePartPath = /^(?:([^/\\]+\.key)\/)?(Metadata\/Properties\.plist|Index\.zip|Index\/Document\.iwa|Index\/Slide(?:-[0-9]+)*\.iwa)$/iu;
const keynotePreviewPath = /^(?:([^/\\]+\.key)\/)?(preview\.jpg|preview-web\.jpg)$/u;

async function keynoteZipMembers(prefix, size, read, { nested = false, includePreview = false } = {}) {
  const groups = new Map();
  const offset = await zipDirectory(prefix, size, read, item => {
    const match = keynotePartPath.exec(item.name) || (includePreview && keynotePreviewPath.exec(item.name));
    if (!match) return;
    const [, folder = '', path] = match;
    if (nested && folder) return;
    const group = groups.get(folder) ?? new Map();
    groups.set(folder, group);
    const key = path.startsWith('Index/Slide') ? 'slide' : path;
    if (group.has(key)) return key === 'slide' && group.get(key).name !== item.name;
    group.set(key, item);
  });
  if (offset === null) return null;
  const candidates = [...groups.values()].filter(group => nested ? group.has('Index/Document.iwa') : group.has('Metadata/Properties.plist'));
  return candidates.length === 1 ? { offset, members: candidates[0] } : null;
}

/** Preview the saved JPEG without opening the slide index or reading media parts. */
export async function readProjectKeynotePreview(size, read) {
  const invalid = message => Error('Keynote：' + message + '，请下载原件');
  if (!Number.isSafeInteger(size) || size < 22 || size > PROJECT_PRESENTATION_FILE_BYTES) throw invalid('文件大小无效');
  const zip = await keynoteZipMembers(await read(0, 22), size, read, { includePreview: true });
  if (!zip) throw invalid('无法读取演示目录');
  const { crc32 } = await import('./spreadsheet-archive.js');
  const limit = 4 * 1024 * 1024, maxPixels = 24 * 1024 * 1024;
  const images = ['preview.jpg', 'preview-web.jpg'].map(name => zip.members.get(name)).filter(Boolean);
  if (!images.length) throw invalid('没有保存的预览图');
  for (const entry of images) {
    if (entry.size > limit || entry.compressed > limit) continue;
    const readEntry = await zipEntryReader(read, entry, zip.offset, limit);
    if (!readEntry) continue;
    const bytes = await readEntry(0, entry.size);
    if (bytes.length !== entry.size || crc32(bytes) !== entry.crc) continue;
    const [width, height] = jpegDimensions(bytes) ?? [0, 0];
    if (width && height && width <= 8192 && height <= 8192 && width * height <= maxPixels) return bytes;
  }
  throw invalid('预览图无法读取');
}

function skipVarint(bytes, offset, limit) {
  for (let i = offset; i < bytes.length && i - offset < limit; i++) {
    if (!(bytes[i] & 0x80)) return i + 1;
  }
  return -1;
}

// An IWA member starts with a Snappy chunk. Inspect the first literal for the
// Protobuf archive record, without expanding the presentation or any slide.
function keynoteArchiveTypeMatches(bytes, size, type) {
  if (bytes.length < 10 || bytes[0] !== 0) return false;
  const chunkEnd = 4 + bytes[1] + bytes[2] * 256 + bytes[3] * 65536;
  if (chunkEnd > size) return false;
  const chunk = bytes.subarray(0, chunkEnd);
  const control = skipVarint(chunk, 4, 5);
  if (control < 0 || control >= chunk.length || chunk[control] & 3) return false;
  const literalCode = chunk[control] >> 2, extra = Math.max(0, literalCode - 59);
  const start = control + 1 + extra;
  if (start >= chunk.length) return false;
  let length = literalCode + 1;
  if (extra) {
    length = 1;
    for (let i = 0; i < extra; i++) length += chunk[control + 1 + i] * 256 ** i;
  }
  const literal = chunk.subarray(start, start + length);
  const id = skipVarint(literal, 0, 5);
  if (id < 0 || literal[id] !== 8 || type === 1 && literal[id + 1] !== 1) return false;
  const message = skipVarint(literal, id + 1, 10);
  if (message < 0 || literal[message] !== 18) return false;
  const messageType = skipVarint(literal, message + 1, 5);
  return messageType >= 0 && literal[messageType] === 8 && literal[messageType + 1] === type;
}

async function keynotePrefix(read, item, offset, length) {
  const source = await zipEntryReader(read, item, offset, officeTypesLimit);
  return source ? source(0, Math.min(item.size, length)) : new Uint8Array();
}

async function zipKeynoteMatches(prefix, size, read) {
  let zip = await keynoteZipMembers(prefix, size, read);
  if (!zip) return false;
  const property = ascii(await keynotePrefix(read, zip.members.get('Metadata/Properties.plist'), zip.offset, 512), 0, 512);
  if (!/^bplist00|^\s*(?:<\?xml[^>]*>\s*)?(?:<!DOCTYPE plist[^>]*>\s*)?<plist\b/u.test(property)) return false;
  const index = zip.members.get('Index.zip');
  if (index) {
    if (zip.members.has('Index/Document.iwa') || zip.members.has('slide')) return false;
    read = await zipEntryReader(read, index, zip.offset, keynoteIndexLimit);
    if (!read) return false;
    zip = await keynoteZipMembers(await read(0, Math.min(index.size, 4096)), index.size, read, { nested: true });
  }
  if (!zip) return false;
  const document = zip.members.get('Index/Document.iwa'), slide = zip.members.get('slide');
  if (!document || !slide) return false;
  const documentPrefix = await keynotePrefix(read, document, zip.offset, 64);
  if (!keynoteArchiveTypeMatches(documentPrefix, document.size, 1)) return false;
  return keynoteArchiveTypeMatches(await keynotePrefix(read, slide, zip.offset, 64), slide.size, 5);
}

/** `read` exposes only checked offsets within one immutable upload or archive entry. */
export async function verifyProjectAsset(size, mime, read) {
  if (!isProjectAssetMime(mime) || !isProjectAssetSize(mime, size)) return false;
  if (mime === DXF_ASSET_MIME) {
    const { DXF_MAX_BYTES, isDxf } = await import('./project-asset-dxf.js');
    if (size > DXF_MAX_BYTES) return false;
    const bytes = await read(0, size);
    return bytes.length === size && isDxf(bytes);
  }
  if (mime === 'application/xml') {
    if (size > INVOICE_XML_MAX_BYTES) return false;
    const bytes = await read(0, size);
    if (bytes.length !== size) return false;
    try {
      const xml = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      const result = extractInvoiceXml(xml);
      return result.status === 'recognized' || result.status === 'partial';
    } catch {
      return false;
    }
  }
  const prefixLength = Math.min(size, 4096), prefix = await read(0, prefixLength);
  if (prefix.length !== prefixLength) return false;
  if (mime === 'model/x-maya-binary') return projectAssetPrefixMatches(prefix,mime,size);
  if (mime === 'model/x-maya-ascii') {
    if(!projectAssetPrefixMatches(prefix,mime,size))return false;
    let declaration=false,tail='';
    const valid=await textMatches(prefix,size,read,chunk=>{
      if(declaration)return;
      const value=tail+chunk;
      declaration=/^[ \t]*(?:requires\s+["']?maya\b|createNode\s+\w+)/m.test(value);
      tail=value.slice(-128);
    });
    return valid&&declaration;
  }
  if (mime === 'model/obj' || mime === 'model/fbx') {
    const obj = mime === 'model/obj';
    if (!obj && binaryFbx(prefix)) return projectAssetPrefixMatches(prefix,mime,size);
    // Preserve a bounded overlap so declarations crossing read boundaries are recognized.
    let header = false, geometry = false, tail = '';
    const valid = await textMatches(prefix,size,read,chunk => {
      if (header && geometry) return;
      const text = tail + chunk;
      header ||= obj ? objVertex.test(text) : /^[ \t]*FBXVersion:[ \t]*7\d{3}[ \t]*$/m.test(text);
      geometry ||= obj ? objPrimitive.test(text) : /^[ \t]*Geometry:[ \t]*-?\d/m.test(text);
      tail = text.slice(-256);
    });
    return valid && header && geometry;
  }
  if (mime === DWG_ASSET_MIME) return dwgHeaderMatches(prefix, size);
  if (mime === RTF_ASSET_MIME) {
    if (!rtfPrefixMatches(prefix)) return false;
    const bytes = size === prefix.length ? prefix : await read(0, size);
    return bytes.length === size && isRtfAttachment(bytes);
  }
  if (mime === 'application/vnd.ms-excel' || mime === 'application/vnd.ms-powerpoint' || mime === LEGACY_WORD_ASSET_MIME) {
    if (!projectAssetPrefixMatches(prefix, mime, size)) return false;
    const bytes = size === prefix.length ? prefix : await read(0, size);
    if (bytes.length !== size) return false;
    if (mime === 'application/vnd.ms-excel') return isLegacyWorkbookBytes(bytes);
    if (mime === LEGACY_WORD_ASSET_MIME) {
      const { isLegacyWordBytes } = await import('./project-asset-doc.js');
      return isLegacyWordBytes(bytes);
    }
    const { isLegacyPresentationBytes } = await import('./project-asset-ppt.js');
    return isLegacyPresentationBytes(bytes);
  }
  if (mime === 'application/pdf') {
    if (!/^%PDF-(?:1\.[0-7]|2\.0)[\r\n]/.test(ascii(prefix, 0, 16))) return false;
    const length = Math.min(1024, size);
    const tail = await read(size - length, length);
    return /%%EOF[\t\r\n\f ]*$/.test(ascii(tail, 0, tail.length));
  }
  if (mime === 'text/plain' || mime === 'text/csv') return textMatches(prefix, size, read);
  if (mime === OFD_ASSET_MIME) return zipOfdMatches(prefix, size, read);
  if (mime === KEYNOTE_ASSET_MIME) return zipKeynoteMatches(prefix, size, read);
  if (mime === 'application/zip') return (await zipDirectory(prefix, size, read)) !== null;
  if (Object.hasOwn(officeMainPart, mime)) return zipOfficeMatches(prefix, size, mime, read);
  if (mime === 'audio/wav') return waveMatches(prefix, size, read);
  if (mime === 'audio/mpeg') return mp3Matches(prefix, size, read);
  return projectAssetPrefixMatches(prefix, mime, size);
}
