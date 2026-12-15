import { createHash, createPrivateKey, sign } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const [keyFile, keyId, outputDir] = process.argv.slice(2);
if (!keyFile || !/^[a-z][a-z0-9_.-]{0,63}$/.test(keyId ?? '') || !outputDir) {
  throw new Error('用法：node examples/plugin-counter/publish.mjs <Ed25519 私钥 PEM> <公钥 ID> <输出目录>');
}
const key = createPrivateKey(await readFile(keyFile));
if (key.asymmetricKeyType !== 'ed25519') throw new Error('请使用 Ed25519 签名密钥');

const id = 'sample-counter';
const pluginVersion = '1.1.0';
const content = JSON.parse(await readFile(new URL('content.json',import.meta.url),'utf8'));
const resources = [
  {resourceType:'counter',name:'计数器',dataVersions:[1],entry:'counter.html'},
  {resourceType:'review-checklist',name:'评审清单',dataVersions:[1],entry:'review-checklist.html'},
].map(resource=>({...resource,contentByVersion:{1:content[resource.resourceType]}}));
const packageName = `${id}-${pluginVersion}.package.json`;
const entries = Object.fromEntries(await Promise.all(resources.map(async ({entry}) =>
  [entry,(await readFile(new URL(entry,import.meta.url))).toString('base64url')])));
const encode = value => Buffer.from(`${JSON.stringify(value, null, 2)}\n`, 'utf8');
const bytes = encode({ format:'luojian-plugin-package', version:1, id, pluginVersion, entries });
const sha256 = createHash('sha256').update(bytes).digest('hex');
const manifest = encode({ format:'luojian-plugin-catalog', version:1, plugins:[{
  id, version:pluginVersion, name:'工作示例', description:'记录计数和维护评审清单。',
  package:{ url:packageName, sha256, bytes:bytes.byteLength },
  resources,
}] });

await mkdir(outputDir, { recursive:true });
await writeFile(path.join(outputDir, packageName), bytes);
await writeFile(path.join(outputDir, 'catalog.json'), encode({ keyId, manifest:manifest.toString('base64url'),
  signature:sign(null, manifest, key).toString('base64url') }));
