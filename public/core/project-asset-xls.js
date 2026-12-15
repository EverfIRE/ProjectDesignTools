import { compoundSignatureMatches, readProjectCompoundStreams } from './project-asset-cfb.js';

const workbookNames = new Map([['book', 5], ['workbook', 8]]);
const otherOfficeStreams = new Set(['worddocument', 'powerpoint document', 'encryptedpackage', 'encryptioninfo', 'encryption']);

function fieldsOf(bytes) { return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); }

// BIFF5/8 use positioned sheet substreams. BIFF4 workbooks can embed BIFF4 sheet substreams.
const bofLengths = new Map([[0x0009, 4], [0x0209, 6], [0x0409, 6], [0x0809, 8]]);
const worksheet = 0x0010, chartSheet = 0x0020, workbookGlobals = 0x0005, workspaceGlobals = 0x0100;

export function legacyWorkbookPrefixMatches(bytes) {
  return bytes.length >= 8 && (compoundSignatureMatches(bytes) || bofLengths.has(fieldsOf(bytes).getUint16(0, true)));
}

function biffMatches(bytes, expectedVersion = null) {
  if (bytes.length < 8) return false;
  const fields = fieldsOf(bytes);
  const u16 = offset => fields.getUint16(offset, true);
  const bof = u16(0);
  const version = bof === 0x0809 ? ({ 0x0500: 5, 0x0600: 8 })[u16(4)] : null;
  const biffLength = version === 8 ? 16 : bofLengths.get(bof);
  if (!biffLength || expectedVersion !== null && version !== expectedVersion || bof === 0x0809 && ![5, 8].includes(version)) return false;
  const sheets = new Map();
  const isBiff4Workspace = bof === 0x0409 && u16(6) === workspaceGlobals;
  const workspaceNames = [];
  let firstWorkspaceSheet = null, workspaceSheetsRead = 0;

  function validBof(start, type) {
    if (start + 4 + biffLength > bytes.length || u16(start) !== bof || u16(start + 2) !== biffLength || u16(start + 6) !== type) return false;
    return version !== 8 || u16(start + 4) === 0x0600;
  }

  function endOfSubstream(start, type, limit = bytes.length) {
    if (!validBof(start, type)) return -1;
    let chart = false;
    for (let offset = start + 4 + biffLength; offset + 4 <= limit;) {
      const id = u16(offset), length = u16(offset + 2), data = offset + 4;
      offset = data + length;
      // FilePass, ObProj and macro flags in defined names.
      if (offset > limit || length > 8224 || id === 0x002f || id === 0x00d3
        || (id === 0x0018 || id === 0x0218) && length >= 2 && u16(data) & 0x000e) return -1;
      if (id === 0x000a) {
        if (length) return -1;
        if (!chart) return offset;
        chart = false;
      } else if (bofLengths.has(id)) {
        if (chart || type !== worksheet || !validBof(data - 4, chartSheet)) return -1;
        chart = true;
      } else if (id === 0x0085 && type === workbookGlobals) {
        const nameOffset = version === 8 ? 8 : 7;
        if (length <= nameOffset) return -1;
        const position = fields.getUint32(data, true), sheetType = bytes[data + 5], nameLength = bytes[data + 6];
        const width = version === 8 && bytes[data + 7] & 1 ? 2 : 1;
        const substreamType = sheetType === 2 ? chartSheet : worksheet;
        if (position < offset || !validBof(position, substreamType) || sheets.has(position)
          || !nameLength || nameLength > 31 || length !== nameOffset + nameLength * width
          || (sheetType !== 0 && sheetType !== 2)) return -1;
        sheets.set(position, substreamType);
      } else if (isBiff4Workspace && (id === 0x0085 || id === 0x008e || id === 0x008f)) {
        if (type !== workspaceGlobals) return -1;
        if (id === 0x008e) { // SHEETSOFFSET gives the absolute position of the first sheet header.
          if (length !== 4 || firstWorkspaceSheet !== null) return -1;
          firstWorkspaceSheet = fields.getUint32(data, true);
        } else if (id === 0x0085) { // SHEET lists names in the same order as the embedded sheets.
          if (length <= 1 || length !== 1 + bytes[data] || workspaceSheetsRead) return -1;
          workspaceNames.push(String.fromCharCode(...bytes.subarray(data + 1, offset)));
        } else { // SHEETHDR names the following substream and bounds its size.
          if (length <= 5 || length !== 5 + bytes[data + 4] || offset + 4 + biffLength > limit
            || (!workspaceSheetsRead && firstWorkspaceSheet !== data - 4)) return -1;
          const name = String.fromCharCode(...bytes.subarray(data + 5, offset));
          const sheetEnd = offset + fields.getUint32(data, true);
          const sheetType = u16(offset + 6);
          if (workspaceNames[workspaceSheetsRead] !== name || sheetEnd > limit
            || (sheetType !== worksheet && sheetType !== chartSheet)
            || endOfSubstream(offset, sheetType, sheetEnd) !== sheetEnd) return -1;
          workspaceSheetsRead++;
          offset = sheetEnd;
        }
      }
    }
    return -1;
  }

  const initialType = isBiff4Workspace ? workspaceGlobals : version === null ? worksheet : workbookGlobals;
  let end = endOfSubstream(0, initialType);
  if (end < 0 || version !== null && !sheets.size) return false;
  if (isBiff4Workspace && (!workspaceSheetsRead || workspaceSheetsRead !== workspaceNames.length)) return false;
  for (const [position, type] of [...sheets].sort(([a], [b]) => a - b)) {
    if (position < end || bytes.subarray(end, position).some(value => value !== 0)) return false;
    end = endOfSubstream(position, type);
    if (end < 0) return false;
  }
  return !bytes.subarray(end).some(value => value !== 0);
}

/** Validate the Excel container and return only its worksheet/workbook BIFF stream for preview. */
export function legacyWorkbookStream(bytes) {
  if (!(bytes instanceof Uint8Array) || !legacyWorkbookPrefixMatches(bytes)) return null;
  if (!compoundSignatureMatches(bytes)) return biffMatches(bytes) ? bytes : null;
  try {
    const streams = readProjectCompoundStreams(bytes, { names: workbookNames.keys(), blockedRootNames: otherOfficeStreams });
    for (const [name, stream] of streams) {
      if (!biffMatches(stream, workbookNames.get(name))) return null;
    }
    return streams.get('workbook') ?? streams.get('book') ?? null;
  } catch {
    return null;
  }
}

export function isLegacyWorkbookBytes(bytes) { return legacyWorkbookStream(bytes) !== null; }
