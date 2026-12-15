import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ofdPackage = '@ofdrw/ofdrw-viewer-engine';
const source = fileURLToPath(new URL('../node_modules/' + ofdPackage + '/', import.meta.url));
const version = '0.3.1';

export async function vendorOfd(staging) {
  const metadata = JSON.parse(await readFile(join(source, 'package.json'), 'utf8'));
  if (metadata.name !== ofdPackage || metadata.version !== version || metadata.license !== 'MIT') {
    throw Error('OFD 阅读器的发布版本或许可与固定版本不一致');
  }
  const bundle = await readFile(join(source, 'dist/ofdrw-viewer-engine.min.js'), 'utf8');
  if (!bundle.includes('var OFDRWViewer=') || !bundle.includes('/*! @ofdrw/ofdrw-viewer-engine v' + version)) {
    throw Error('OFD 阅读器的浏览器构建无效');
  }
  const dir = join(staging, 'ofd');
  const entry = join(dir, 'engine.mjs'), license = join(dir, 'LICENSE');
  await mkdir(dir, { recursive:true });
  await writeFile(entry, bundle.replace(/^\/\/# sourceMappingURL=.*$/mu, '') + '\nexport const { OFDDocument } = OFDRWViewer;\n');
  await copyFile(join(source, 'LICENSE'), license);
  return { manifest:{ version, license:'MIT', entry:'ofd/engine.mjs' }, runtimeFiles:[entry, license] };
}
