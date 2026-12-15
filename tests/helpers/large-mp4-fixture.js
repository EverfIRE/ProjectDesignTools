import { open, readFile } from 'node:fs/promises';

export async function writeLargeMp4Fixture(filename, size,
  source = new URL('../../public/assets/collaboration-flow.mp4', import.meta.url)) {
  const sample = await readFile(source);
  // Leave the playable tracks intact and append a valid 64-bit ISO base media padding box.
  const box = Buffer.alloc(16);
  box.writeUInt32BE(1);
  box.write('free', 4);
  box.writeBigUInt64BE(BigInt(size - sample.length), 8);
  const handle = await open(filename, 'wx');
  try {
    await handle.writeFile(Buffer.concat([sample, box]));
    await handle.truncate(size);
  } finally { await handle.close(); }
}
