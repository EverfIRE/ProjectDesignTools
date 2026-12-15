import { copyFile, mkdir, readFile, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const source = fileURLToPath(new URL('../node_modules/pdfjs-dist/', import.meta.url));
const version = '6.5.438';

export async function vendorPdfjs(staging) {
  const metadata = JSON.parse(await readFile(join(source, 'package.json'), 'utf8'));
  if (metadata.version !== version || metadata.license !== 'Apache-2.0') {
    throw Error('PDF.js 的发布版本或许可与固定版本不一致');
  }
  const assets = [
    ['legacy/build/pdf.min.mjs', 'pdf.mjs'],
    ['legacy/build/pdf.worker.min.mjs', 'pdf.worker.mjs'],
    ['LICENSE', 'LICENSE'],
  ];
  for (const directory of ['cmaps', 'standard_fonts']) {
    for (const name of (await readdir(join(source, directory))).sort()) {
      const path = directory + '/' + name;
      assets.push([path, path]);
    }
  }
  for (const name of ['jbig2_nowasm_fallback.js', 'openjpeg_nowasm_fallback.js',
    'LICENSE_JBIG2', 'LICENSE_OPENJPEG', 'LICENSE_PDFJS_JBIG2', 'LICENSE_PDFJS_OPENJPEG']) {
    assets.push(['wasm/' + name, 'wasm/' + name]);
  }
  const runtimeFiles = [];
  for (const [from, to] of assets) {
    const target = join(staging, 'pdfjs', to);
    await mkdir(dirname(target), { recursive:true });
    await copyFile(join(source, from), target);
    runtimeFiles.push(target);
  }
  const manifest = {
    version, license:'Apache-2.0', entry:'pdfjs/pdf.mjs', worker:'pdfjs/pdf.worker.mjs',
  };
  return { manifest, runtimeFiles, license:{ name:'pdfjs-dist', version, license:manifest.license,
    files:assets.map(([, to]) => to).filter(name => name.split('/').at(-1).startsWith('LICENSE')).map(name => 'pdfjs/' + name) } };
}
