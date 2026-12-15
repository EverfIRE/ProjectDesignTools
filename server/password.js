import { randomBytes, scrypt } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);

/** Shared password derivation for the server and offline restore; never persist plaintext. */
export function derivePasswordKey(password, salt) {
  return scryptAsync(password, Buffer.from(salt, 'hex'), 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
}

export async function createPasswordRecord(password) {
  if (typeof password !== 'string' || password.length < 6 || password.length > 128) throw new Error('编辑密码长度应为 6–128 个字符');
  const salt = randomBytes(16).toString('hex');
  return { algorithm: 'scrypt', salt, hash: (await derivePasswordKey(password, salt)).toString('hex') };
}
