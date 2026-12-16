// Development only. Private signing material never enters a release directory.
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { homedir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_VERSION } from '../public/core/app-version.js';
import { signedDigest, magic, maxUpload } from './app-update.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const keyPath = join(homedir(), '.config', 'luojian', 'release', 'ed25519.pem');
if (process.argv.includes('--init')) {
  await mkdir(dirname(keyPath), {recursive:true, mode:0o700});
  const {privateKey} = generateKeyPairSync('ed25519');
  await writeFile(keyPath, privateKey.export({type:'pkcs8',format:'pem'}), {flag:'wx', mode:0o600});
  console.log('已创建发布密钥，请离线备份并限制访问', keyPath);
}
const secret = await readFile(keyPath).catch(error => {
  if (error.code === 'ENOENT') throw Error('缺少发布密钥。请恢复原有备份，仅首次部署可使用 npm run release -- --init。');
  throw error;
});
const key = createPrivateKey(secret);
const publicKey = createPublicKey(key).export({type:'spki',format:'der'}).toString('base64');
const out = resolve(process.env.LUOJIAN_RELEASE_DIR || join(root, 'dist'));
const base = join(out, 'LuojianWorkspace_v' + APP_VERSION);
const zip = base + '_runtime.zip';
const build = spawnSync(process.execPath, ['scripts/package.mjs','--profile','runtime','--output',zip], {
  cwd:root, stdio:'inherit', env:{...process.env, LUOJIAN_SIGNING_PUBLIC:publicKey},
});
if (build.status !== 0) throw Error('发行校验或打包失败，未生成更新包');
const bytes = await readFile(zip);
if(bytes.length+72>maxUpload)throw Error('更新包超过 256 MiB，请手工安装完整运行包');
const signature = sign(null, signedDigest(bytes), key);
const target = base + '.lju';
const temporary = target + '.' + process.pid + '.tmp';
await writeFile(temporary, Buffer.concat([magic,signature,bytes]), {flag:'wx'});
await rename(temporary, target);
console.log('签名更新包',target);
