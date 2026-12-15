const legacyVersions = new Set(['AC1012', 'AC1014', 'AC1015']);
const pagedVersions = new Set(['AC1018', 'AC1024', 'AC1027', 'AC1032']);
const headerSentinel = [0x95, 0xa0, 0x4e, 0x28, 0x99, 0x82, 0x1a, 0xe5, 0x5e, 0x41, 0xe0, 0x5f, 0x9d, 0x3a, 0x4d, 0x00];
const pagedIdentifier = [0x68, 0x40, 0xf8, 0xf7, 0x92, 0x2a, 0xb5, 0xef, 0x18, 0xdd, 0x0b, 0xf1];

function legacyDwgHeaderMatches(prefix, size, header) {
  const count = header.getUint32(0x15, true);
  if (count < 3 || count > 16) return false;
  const sentinelOffset = 0x19 + count * 9 + 2;
  const headerEnd = sentinelOffset + headerSentinel.length;
  if (headerEnd >= size || !headerSentinel.every((byte, index) => prefix[sentinelOffset + index] === byte)) return false;
  const sections = new Set();
  for (let offset = 0x19; offset < sentinelOffset - 2; offset += 9) {
    const id = prefix[offset];
    const start = header.getUint32(offset + 1, true);
    const length = header.getUint32(offset + 5, true);
    if (!start && !length && id > 2) continue;
    if (sections.has(id) || start < headerEnd || !length || start + length > size) return false;
    sections.add(id);
  }
  return sections.has(0) && sections.has(1) && sections.has(2);
}

/** Checks the container header. The drawing parser validates geometry at preview time. */
export function dwgHeaderMatches(prefix, size) {
  if (prefix.length < 0x19) return false;
  const version = String.fromCharCode(...prefix.subarray(0, 6));
  const header = new DataView(prefix.buffer, prefix.byteOffset, prefix.byteLength);
  if (legacyVersions.has(version)) return legacyDwgHeaderMatches(prefix, size, header);
  if (prefix.length < 0x100 || size <= 0x100 || header.getUint32(0x28, true) !== 0x80) return false;
  if (version === 'AC1021') {
    // R2007 encodes the header differently from the other paged versions.
    return size > 0x480 && prefix.length >= 0x480 && prefix.subarray(0x80, 0x80 + 3 * 255).some(byte => byte !== 0);
  }
  return pagedVersions.has(version) && pagedIdentifier.every((byte, index) => prefix[0x80 + index] === byte);
}
