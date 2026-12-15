import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const components = ['core/BarcodeFormat', 'core/BinaryBitmap', 'core/DecodeHintType', 'core/EncodeHintType',
  'core/MultiFormatReader', 'core/RGBLuminanceSource', 'core/common/HybridBinarizer', 'core/qrcode/QRCodeWriter'];
const dependencies = [
  { name: '@zxing/library', version: '0.21.3', license: 'Apache-2.0', packageLicense: 'MIT',
    licenseSHA256: '849b3ff4527ff587eecc78736b5685bbba7a44b071f3b944da914e832292f6c0' },
  { name: 'ts-custom-error', version: '3.3.1', license: 'MIT',
    licenseSHA256: '659b010fe62ce794cf25e1e36c2d739db17ea10a159f9a46ba2293e1f26d31c7' },
];

export async function vendorZxing(staging) {
  const directory = join(staging, 'zxing');
  await mkdir(directory, { recursive: true });
  const entry = 'zxing/zxing.js';
  const result = await build({
    absWorkingDir: root,
    stdin: {
      contents: components.map(path => `export { default as ${path.split('/').at(-1)} } from '@zxing/library/es2015/${path}.js';`).join('\n'),
      resolveDir: root, sourcefile: 'wenshu-zxing-entry.js', loader: 'js',
    },
    outfile: join(staging, entry), bundle: true, format: 'esm', platform: 'browser', target: 'es2022', minify: true,
    metafile: true, legalComments: 'linked', banner: { js: '/*! ZXing JS 0.21.3. See NOTICE.txt and ../licenses/packages.json. */' },
  });
  if (Object.values(result.metafile.outputs).some(output => output.imports.some(item => item.external))) {
    throw Error('ZXing 构建仍含外部模块');
  }
  const inputs = Object.keys(result.metafile.inputs);
  const packages = new Set(inputs.map(path => path.match(/node_modules\/(@[^/]+\/[^/]+|[^/]+)/)?.[1]).filter(Boolean));
  if (packages.size !== dependencies.length || dependencies.some(item => !packages.has(item.name))) throw Error('ZXing 实际打包依赖不匹配');

  const licenses = await Promise.all(dependencies.map(async ({ name, version, license, packageLicense, licenseSHA256 }) => {
    const source = join(root, 'node_modules', name);
    const metadata = JSON.parse(await readFile(join(source, 'package.json'), 'utf8'));
    const licensePath = join(source, 'LICENSE');
    const digest = createHash('sha256').update(await readFile(licensePath)).digest('hex');
    if (metadata.version !== version || metadata.license !== (packageLicense ?? license) || digest !== licenseSHA256) {
      throw Error(`ZXing 打包依赖版本或许可不匹配：${name}`);
    }
    const destination = `licenses/${name.replace(/[^A-Za-z0-9._-]/g, '_')}@${version}`;
    await mkdir(join(staging, destination), { recursive: true });
    await copyFile(licensePath, join(staging, destination, 'LICENSE'));
    return { name, version, license, files: [`${destination}/LICENSE`], ...(packageLicense ? { packageLicense } : {}) };
  }));

  const notices = new Set();
  for (const path of inputs.filter(path => path.startsWith('node_modules/@zxing/library/')).sort()) {
    const source = await readFile(join(root, path), 'utf8');
    for (const [comment] of source.matchAll(/\/\*[\s\S]*?\*\//g)) if (/\bcopyright\b/i.test(comment)) notices.add(comment);
  }
  if (!notices.size) throw Error('ZXing 构建缺少版权声明');
  const notice = 'zxing/NOTICE.txt';
  await writeFile(join(staging, notice), 'ZXing JS 0.21.3 and ts-custom-error 3.3.1\n\n' +
    'Selected barcode readers and the QR writer were bundled and minified as a browser ES module.\n' +
    'The ZXing package metadata lists MIT. Its published LICENSE and source headers use Apache-2.0.\n' +
    'The original LICENSE files and source notices accompany this bundle.\n\n' +
    licenses.map(item => `${item.name}@${item.version}\n  ../${item.files[0]}`).join('\n') + '\n\n' +
    [...notices].join('\n\n---\n\n') + '\n');
  const manifest = { version: dependencies[0].version, license: dependencies[0].license, entry, notice, packages: licenses };
  const manifestPath = join(directory, 'MANIFEST.json');
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
  return {
    licenses, manifest,
    runtimeFiles: [...Object.keys(result.metafile.outputs).map(path => resolve(root, path)), join(staging, notice), manifestPath],
  };
}
