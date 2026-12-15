import { inflateSync } from 'node:zlib';

/** Minimal lossless RGB/RGBA decoder for real Chromium screenshot assertions. */
export function pngPixels(png) {
  const width = png.readUInt32BE(16), height = png.readUInt32BE(20), type = png[25];
  if (png[24] !== 8 || ![2, 6].includes(type) || png[28] !== 0) throw new Error('Expected an 8-bit, noninterlaced RGB screenshot');
  const channels = type === 2 ? 3 : 4, stride = width * channels, chunks = [];
  for (let offset = 8; offset < png.length;) {
    const length = png.readUInt32BE(offset), name = png.toString('ascii', offset + 4, offset + 8);
    if (name === 'IDAT') chunks.push(png.subarray(offset + 8, offset + 8 + length));
    offset += length + 12;
  }
  const raw = inflateSync(Buffer.concat(chunks), { maxOutputLength: (stride + 1) * height });
  if (raw.length !== (stride + 1) * height) throw new Error('Unexpected PNG row length');
  const bytes = Buffer.alloc(stride * height);
  const paeth = (a, b, c) => {
    const p = a + b - c, da = Math.abs(p - a), db = Math.abs(p - b), dc = Math.abs(p - c);
    return da <= db && da <= dc ? a : db <= dc ? b : c;
  };
  for (let y = 0; y < height; y++) {
    const source = y * (stride + 1), filter = raw[source], row = y * stride;
    if (filter > 4) throw new Error('Invalid PNG filter');
    for (let x = 0; x < stride; x++) {
      const left = x >= channels ? bytes[row + x - channels] : 0;
      const up = y ? bytes[row + x - stride] : 0;
      const upperLeft = y && x >= channels ? bytes[row + x - stride - channels] : 0;
      const prediction = filter === 0 ? 0 : filter === 1 ? left : filter === 2 ? up : filter === 3 ? Math.floor((left + up) / 2) : paeth(left, up, upperLeft);
      bytes[row + x] = (raw[source + x + 1] + prediction) & 255;
    }
  }
  return { width, height, at(x, y) {
    const index = y * stride + x * channels;
    return [bytes[index], bytes[index + 1], bytes[index + 2], channels === 4 ? bytes[index + 3] : 255];
  } };
}
