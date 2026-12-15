/** A small, uncompressed Windows bitmap with rows padded to DWORD boundaries. */
export function makeBmpFixture({ bits = 24, topDown = false } = {}) {
  const width = 3, height = 2, offset = 54;
  const stride = Math.ceil(width * bits / 32) * 4;
  const bytes = Buffer.alloc(offset + stride * height);
  bytes.write('BM');
  bytes.writeUInt32LE(bytes.length, 2);
  bytes.writeUInt32LE(offset, 10);
  bytes.writeUInt32LE(40, 14);
  bytes.writeInt32LE(width, 18);
  bytes.writeInt32LE(topDown ? -height : height, 22);
  bytes.writeUInt16LE(1, 26);
  bytes.writeUInt16LE(bits, 28);
  if (topDown) bytes.writeUInt32LE(stride * height, 34);
  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      bytes.set([40 + row * 70, 80 + column * 50, 220 - row * 60], offset + row * stride + column * (bits / 8));
    }
  }
  return bytes;
}
