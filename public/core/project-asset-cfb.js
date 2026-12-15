// [MS-CFB] compound files contain sector chains and a tree of directory entries.
const compoundSignature = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const freeSector = 0xffffffff;
const endOfChain = 0xfffffffe;
const fatSector = 0xfffffffd;
const difatSector = 0xfffffffc;
const directoryEntryBytes = 128;
const miniSectorBytes = 64;
const miniStreamCutoff = 4096;
const macroStorages = new Set(['_vba_project_cur', '_vba_project', 'vba']);

function fieldsOf(bytes) { return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); }

function requireCompound(condition) {
  if (!condition) throw new Error('Invalid compound file');
}

function claimSector(index, used) {
  requireCompound(index < used.length && !used[index]);
  used[index] = 1;
  return index;
}

function sectorChain(start, next, used, expectedLength = null) {
  const chain = [];
  for (let index = start; index !== endOfChain; index = next(index)) {
    requireCompound(expectedLength === null || chain.length < expectedLength);
    chain.push(claimSector(index, used));
  }
  requireCompound(expectedLength === null || chain.length === expectedLength);
  return chain;
}

function readSectors(bytes, chain, address, sectorBytes, size) {
  const first = address(chain[0]);
  if (chain.every((index, position) => address(index) === first + position * sectorBytes)) return bytes.subarray(first, first + size);
  const content = new Uint8Array(size);
  for (const [position, index] of chain.entries()) {
    const offset = position * sectorBytes;
    const start = address(index);
    content.set(bytes.subarray(start, start + Math.min(sectorBytes, size - offset)), offset);
  }
  return content;
}

export function compoundSignatureMatches(bytes) {
  return bytes instanceof Uint8Array && compoundSignature.every((value, index) => bytes[index] === value);
}

/** Read named root streams through the checked directory and sector chains. */
export function readProjectCompoundStreams(bytes, { names, blockedRootNames = [] }) {
  requireCompound(compoundSignatureMatches(bytes) && bytes.length >= 512);
  const requested = new Set(names), blocked = new Set(blockedRootNames);
  const fields = fieldsOf(bytes);
  const u16 = offset => fields.getUint16(offset, true);
  const u32 = offset => fields.getUint32(offset, true);
  const version = u16(26);
  const sectorBytes = version === 3 ? 512 : 4096;
  requireCompound((version === 3 || version === 4) && u16(28) === 0xfffe
    && 2 ** u16(30) === sectorBytes && u16(32) === 6 && u32(56) === miniStreamCutoff
    && bytes.length >= 3 * sectorBytes && bytes.length % sectorBytes === 0);
  const fileSectors = new Uint8Array(bytes.length / sectorBytes - 1);
  const address = index => (index + 1) * sectorBytes;
  const fatCount = u32(44), difatCount = u32(72);
  requireCompound(fatCount > 0 && fatCount + difatCount < fileSectors.length && fatCount * sectorBytes / 4 >= fileSectors.length);

  const fat = [], difat = [];
  const addFat = index => {
    if (index === freeSector) return;
    requireCompound(fat.length < fatCount);
    fat.push(claimSector(index, fileSectors));
  };
  for (let offset = 76; offset < 512; offset += 4) addFat(u32(offset));
  let difatIndex = u32(68);
  for (let i = 0; i < difatCount; i++) {
    difat.push(claimSector(difatIndex, fileSectors));
    const start = address(difatIndex), last = start + sectorBytes - 4;
    for (let offset = start; offset < last; offset += 4) addFat(u32(offset));
    difatIndex = u32(last);
  }
  requireCompound(fat.length === fatCount && (difatIndex === endOfChain || !difatCount && difatIndex === freeSector));
  const next = index => u32(address(fat[Math.floor(index * 4 / sectorBytes)]) + index * 4 % sectorBytes);
  requireCompound(fat.every(index => next(index) === fatSector) && difat.every(index => next(index) === difatSector));

  requireCompound(version !== 3 || u32(40) === 0);
  const directory = sectorChain(u32(48), next, fileSectors, version === 4 ? u32(40) : null);
  requireCompound(directory.length > 0);
  const entriesPerSector = sectorBytes / directoryEntryBytes;
  const visited = new Uint8Array(directory.length * entriesPerSector);
  const entry = index => address(directory[Math.floor(index / entriesPerSector)]) + index % entriesPerSector * directoryEntryBytes;
  const root = entry(0);
  requireCompound(bytes[root + 66] === 5 && u32(root + 68) === freeSector && u32(root + 72) === freeSector);
  visited[0] = 1;
  const streams = new Map();
  const pending = [[u32(root + 76), true]];
  const decoder = new TextDecoder('utf-16le', { fatal: true, ignoreBOM: true });
  while (pending.length) {
    const [index, rootChild] = pending.pop();
    if (index === freeSector) continue;
    claimSector(index, visited);
    const offset = entry(index), type = bytes[offset + 66], nameBytes = u16(offset + 64);
    requireCompound((type === 1 || type === 2) && nameBytes >= 4 && nameBytes <= 64
      && nameBytes % 2 === 0 && u16(offset + nameBytes - 2) === 0);
    const name = decoder.decode(bytes.subarray(offset, offset + nameBytes - 2)).toLowerCase();
    requireCompound(!name.includes('\0') && !macroStorages.has(name) && !(rootChild && blocked.has(name)));
    if (rootChild && requested.has(name)) {
      requireCompound(type === 2 && !streams.has(name));
      streams.set(name, offset);
    }
    const child = u32(offset + 76);
    requireCompound(type === 1 || child === freeSector);
    pending.push([u32(offset + 68), rootChild], [u32(offset + 72), rootChild], [child, false]);
  }
  for (let index = 1; index < visited.length; index++) {
    requireCompound(visited[index] || bytes[entry(index) + 66] === 0);
  }

  function streamSize(offset) {
    const size = u32(offset + 120);
    requireCompound(size <= bytes.length && (version === 3 || u32(offset + 124) === 0));
    return size;
  }

  let miniFat, miniStream, miniSectors;
  for (const [name, offset] of streams) {
    const size = streamSize(offset), start = u32(offset + 116);
    if (size === 0) {
      streams.set(name, new Uint8Array(0));
      continue;
    }
    if (size >= miniStreamCutoff) {
      const chain = sectorChain(start, next, fileSectors, Math.ceil(size / sectorBytes));
      streams.set(name, readSectors(bytes, chain, address, sectorBytes, size));
      continue;
    }
    if (!miniFat) {
      miniFat = sectorChain(u32(60), next, fileSectors, u32(64));
      const size = streamSize(root);
      requireCompound(size >= miniSectorBytes && size % miniSectorBytes === 0 && miniFat.length * sectorBytes / 4 >= size / miniSectorBytes);
      miniStream = sectorChain(u32(root + 116), next, fileSectors, Math.ceil(size / sectorBytes));
      miniSectors = new Uint8Array(size / miniSectorBytes);
    }
    const miniNext = index => u32(address(miniFat[Math.floor(index * 4 / sectorBytes)]) + index * 4 % sectorBytes);
    const miniAddress = index => address(miniStream[Math.floor(index * miniSectorBytes / sectorBytes)]) + index * miniSectorBytes % sectorBytes;
    const chain = sectorChain(start, miniNext, miniSectors, Math.ceil(size / miniSectorBytes));
    streams.set(name, readSectors(bytes, chain, miniAddress, miniSectorBytes, size));
  }
  return streams;
}
