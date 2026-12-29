#!/usr/bin/env node
/** Build self-contained browser dependencies without runtime network access. */
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { vendorSpreadsheet } from './vendor-spreadsheet.mjs';
import { vendorUniver, univerPackages } from './vendor-univer.mjs';
import { vendorEcharts } from './vendor-echarts.mjs';
import { vendorZxing } from './vendor-zxing.mjs';
import { vendorPdfjs } from './vendor-pdfjs.mjs';
import { ofdPackage, vendorOfd } from './vendor-ofd.mjs';
import { copyFile, cp, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const destination = join(root, 'public', 'vendor');
const mermaidRoot = join(root, 'node_modules', 'mermaid');
const markedRoot = join(root, 'node_modules', 'marked');
const entry = 'mermaid.esm.min.mjs';
const chunkDirectory = 'chunks/mermaid.esm.min';
const licenseName = /^(?:licen[cs]e|copying|notices?|copyrightnotice)(?:[._-].*)?$/i;
const asPosix = value => value.split(sep).join('/');
const digest = value => createHash('sha256').update(value).digest('hex');
// Only this audited npm publication omits its standalone license. A changed
// version, repository, source header or license must be reviewed explicitly.
const protocolLicensePin = Object.freeze({
  version: '1.3.1', repository: 'https://github.com/dream-num/univer',
  licenseSHA256: 'a6cba85bc92e0cff7a450b1d873c0eaa2e9fc96bf472df0247a26bec77bf3ff9',
  sourceSHA256: 'db68f95558201f9a029c233f0f1d88152ea8e22e36b4833b4cc87868e2541148',
  noticeSHA256: 'e64107037e5bd32b4a853182b3ab781ae3f199fb18f4626aa4ad3bf8bd21a413',
});
const univerApachePackage = metadata => metadata.version === protocolLicensePin.version &&
  metadata.license === 'Apache-2.0' && metadata.repository?.url === protocolLicensePin.repository;
const copyrightComments = source => [...new Set([...source.matchAll(/\/\*[\s\S]*?\*\//g)]
  .map(match => match[0]).filter(comment => /\bcopyright\b/i.test(comment)))];

async function json(path) {
  return JSON.parse(await readFile(path, 'utf8'));
}

async function filesUnder(directory) {
  const result = [];
  for (const item of (await readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    const path = join(directory, item.name);
    if (item.isDirectory()) result.push(...await filesUnder(path));
    else if (item.isFile()) result.push(path);
  }
  return result;
}

async function resolvePackage(name, fromDirectory) {
  let cursor = fromDirectory;
  while (cursor === root.replace(/[\\/]$/, '') || cursor.startsWith(root)) {
    const candidate = join(cursor, 'node_modules', ...name.split('/'));
    try {
      await stat(join(candidate, 'package.json'));
      return candidate;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    const parent = dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }
  throw new Error(`找不到依赖 ${name}；请先完整执行 npm ci。`);
}

async function collectLicensePackages(additional = []) {
  const visited = new Map();
  async function visit(directory) {
    if (visited.has(directory)) return;
    const metadata = await json(join(directory, 'package.json'));
    visited.set(directory, { directory, metadata });
    const dependencies = { ...metadata.dependencies, ...metadata.optionalDependencies };
    for (const name of Object.keys(dependencies).sort()) {
      try {
        await visit(await resolvePackage(name, directory));
      } catch (error) {
        if (!(name in (metadata.optionalDependencies ?? {}))) throw error;
      }
    }
  }
  await visit(mermaidRoot);
  await visit(markedRoot);
  await visit(join(root, 'node_modules', 'ws'));
  for (const name of new Set([...univerPackages, ...additional])) await visit(await resolvePackage(name, root));
  return [...visited.values()].sort((a, b) => a.metadata.name.localeCompare(b.metadata.name));
}

async function completeProtocolLicense({ directory, metadata }, packages, staging, targetName) {
  const core = packages.find(item => item.metadata.name === '@univerjs/core' && univerApachePackage(item.metadata));
  if (metadata.name !== '@univerjs/protocol' || !univerApachePackage(metadata) || !core) {
    throw new Error('未审核的 @univerjs/protocol 许可缺失；不能自动套用其他包的许可证。');
  }
  const [license, source] = await Promise.all([
    readFile(join(core.directory, 'LICENSE')),
    readFile(join(directory, 'lib/es/index.js')),
  ]);
  const notices = copyrightComments(source.toString('utf8'));
  if (digest(license) !== protocolLicensePin.licenseSHA256 || digest(source) !== protocolLicensePin.sourceSHA256 ||
      notices.length !== 1 || digest(notices[0]) !== protocolLicensePin.noticeSHA256) {
    throw new Error('@univerjs/protocol 许可来源或版权原文校验失败；请先审核上游发布内容。');
  }
  const provenance = {
    reason: 'The published @univerjs/protocol@1.3.1 package omits a standalone LICENSE.',
    repository: protocolLicensePin.repository,
    license: { package: '@univerjs/core', version: core.metadata.version, path: 'LICENSE', sha256: digest(license) },
    notice: { package: metadata.name, version: metadata.version, path: 'lib/es/index.js', sourceSHA256: digest(source), noticeSHA256: digest(notices[0]) },
  };
  const target = join(staging, 'licenses', targetName);
  await mkdir(target, { recursive: true });
  await writeFile(join(target, 'LICENSE'), license);
  await writeFile(join(target, 'NOTICE'), `@univerjs/protocol ${metadata.version}\n\n` +
    `Assembled by WenShu; this is not a file supplied in the npm package.\n` +
    `Upstream: ${protocolLicensePin.repository}\n` +
    `The package declares Apache-2.0. LICENSE is an unchanged copy of\n` +
    `@univerjs/core@${core.metadata.version}/LICENSE from the same upstream release.\n` +
    `Source hashes and completion provenance are recorded in ../packages.json.\n\n` +
    `Original copyright notice from @univerjs/protocol@${metadata.version}/lib/es/index.js (verbatim):\n\n${notices[0]}\n`);
  return { files: ['LICENSE', 'NOTICE'].map(name => asPosix(relative(staging, join(target, name)))), provenance };
}

async function copyLicenseFiles(packages, staging) {
  const records = [];
  for (const { directory, metadata } of packages) {
    const candidates = [];
    for (const item of await readdir(directory, { withFileTypes: true })) {
      if (item.isFile() && licenseName.test(item.name)) candidates.push(join(directory, item.name));
      if (item.isDirectory() && /^(?:licenses?|legal)$/i.test(item.name)) {
        candidates.push(...await filesUnder(join(directory, item.name)));
      }
    }
    const targetName = `${metadata.name.replace(/[^A-Za-z0-9._-]/g, '_')}@${metadata.version}`;
    const copied = [];
    for (const source of candidates.sort()) {
      const target = join(staging, 'licenses', targetName, relative(directory, source));
      await mkdir(dirname(target), { recursive: true });
      await copyFile(source, target);
      copied.push(asPosix(relative(staging, target)));
    }
    // A few MIT packages publish their complete license only in the README.
    if (!copied.length) {
      const readme = (await readdir(directory)).find(name => /^readme(?:\.[^.]+)?$/i.test(name));
      if (readme) {
        const content = await readFile(join(directory, readme), 'utf8');
        const section = /^#{1,6}\s+(?:licen[cs]e|copyright)\b.*$/im.exec(content);
        if (section) {
          const remaining = content.slice(section.index);
          const nextHeading = /^#{1,6}\s+/m.exec(remaining.slice(section[0].length));
          const license = nextHeading ? remaining.slice(0, section[0].length + nextHeading.index) : remaining;
          const target = join(staging, 'licenses', targetName, 'LICENSE.from-README.md');
          await mkdir(dirname(target), { recursive: true });
          await writeFile(target, license.trimEnd() + '\n');
          copied.push(asPosix(relative(staging, target)));
        }
      }
    }
    let completion;
    if (!copied.length && metadata.name === '@univerjs/protocol') {
      completion = await completeProtocolLicense({ directory, metadata }, packages, staging, targetName);
      copied.push(...completion.files);
    }
    records.push({ name: metadata.name, version: metadata.version, license: metadata.license ?? 'See upstream notices', files: copied,
      ...(completion ? { completion: completion.provenance } : {}) });
  }
  await writeFile(join(staging, 'licenses', 'packages.json'), JSON.stringify(records, null, 2) + '\n');
  return records;
}

async function writeUniverNotice(packages, manifest, licenses, staging) {
  const notices = new Map();
  for (const bundled of [...manifest.packages].sort((a, b) => a.name.localeCompare(b.name))) {
    const license = licenses.find(item => item.name === bundled.name && item.version === bundled.version);
    if (!license?.files.length) throw new Error(`Univer 实际打包依赖缺少许可文件：${bundled.name}@${bundled.version}`);
    if (!bundled.name.startsWith('@univerjs/') || bundled.license !== 'Apache-2.0') continue;
    const published = packages.find(item => item.metadata.name === bundled.name && item.metadata.version === bundled.version);
    if (!published || !univerApachePackage(published.metadata)) throw new Error(`Univer 版权来源未经审核：${bundled.name}`);
    const source = await readFile(join(published.directory, 'lib/es/index.js'));
    for (const notice of copyrightComments(source.toString('utf8'))) {
      if (!notices.has(notice)) notices.set(notice, []);
      notices.get(notice).push(`${bundled.name}@${bundled.version}/lib/es/index.js (SHA-256 ${digest(source)})`);
    }
  }
  if (![...notices.keys()].some(notice => digest(notice) === protocolLicensePin.noticeSHA256)) {
    throw new Error('Univer 原始 DreamNum 版权声明缺失；不能生成无版权头的发行包。');
  }
  const target = join(staging, 'univer', 'NOTICE.txt');
  const sections = [...notices].map(([notice, sources]) => `Sources:\n${sources.map(source => `- ${source}`).join('\n')}\n\n${notice}`);
  await writeFile(target, `Univer bundle: original copyright notices\n\n` +
    `Assembled by WenShu from copyright comments in the published ESM entry\n` +
    `points of the bundled Univer Apache-2.0 packages. Identical comments\n` +
    `are retained once below, unchanged, with their source files listed.\n` +
    `This file supplements esbuild's *.LEGAL.txt files, which do not retain\n` +
    `ordinary source comments. Complete package licenses and provenance are\n` +
    `in ../licenses/packages.json; this notice does not replace them.\n` +
    `The bundle is compiled and minified; build patches are in MANIFEST.json.\n\n` + sections.join('\n\n---\n\n') + '\n');
  return target;
}

async function writeEchartsNotice(manifest, licenses, staging) {
  const sections = [];
  for (const bundled of manifest.packages) {
    const license = licenses.find(item => item.name === bundled.name && item.version === bundled.version);
    if (!license?.files.length) throw new Error(`ECharts 实际打包依赖缺少许可文件：${bundled.name}@${bundled.version}`);
    bundled.licenseFiles = [...license.files];
    sections.push(`${bundled.name}@${bundled.version} (${bundled.license})\n` + license.files.map(file => `  ../${file}`).join('\n'));
  }
  const echarts = manifest.packages.find(item => item.name === 'echarts');
  const upstreamNotice = echarts?.licenseFiles.find(file => /\/NOTICE$/i.test(file));
  if (!upstreamNotice) throw new Error('ECharts 上游 NOTICE 缺失，不能生成发行包。');
  const target = join(staging, 'echarts', 'NOTICE.txt');
  await writeFile(target, `Apache ECharts ${manifest.version}: bundled dependency notices\n\n` +
    `Assembled by WenShu. Selected modules are compiled and minified; see MANIFEST.json.\n` +
    `The following licenses and original notices must be distributed with this bundle.\n` +
    `Linked *.LEGAL.txt files retain additional source license comments.\n\n` +
    sections.join('\n\n') + '\n\nOriginal Apache ECharts NOTICE (verbatim):\n\n' +
    await readFile(join(staging, upstreamNotice), 'utf8'));
  return target;
}

async function validateImports(runtimeFiles, staging) {
  const present = new Set(runtimeFiles.map(file => resolve(file)));
  for (const file of runtimeFiles) {
    if (!/\.m?js$/.test(file)) continue;
    const source = await readFile(file, 'utf8');
    // Both static imports/re-exports and lazy diagram imports in Mermaid's ESM build.
    const imports = /\b(?:from\s*|import\s*(?:\(\s*)?)(["'])(\.{1,2}\/[^"'\r\n]+)\1/g;
    for (const match of source.matchAll(imports)) {
      const resolved = resolve(dirname(file), match[2]);
      if (!present.has(resolved)) {
        throw new Error(`Mermaid 依赖不完整：${asPosix(relative(staging, file))} → ${match[2]}`);
      }
    }
  }
}

async function vendorMath(staging, runtimeFiles) {
  const dir = join(staging, 'markdown');
  const dist = join(root, 'node_modules', 'katex', 'dist');
  const entry = join(dir, 'math.js');
  const css = join(dir, 'katex.min.css');
  await build({
    stdin: { contents: "export {renderToString} from 'katex'; export {AsciiMath} from 'asciimath-parser';", resolveDir: root },
    outfile: entry, format: 'esm', bundle: true, minify: true, legalComments: 'inline', target: 'es2022',
  });
  await copyFile(join(dist, 'katex.min.css'), css);
  runtimeFiles.push(entry, css);
  await mkdir(join(dir, 'fonts'));
  const styles = await readFile(css, 'utf8');
  const fonts = new Set([...styles.matchAll(/url\((fonts\/KaTeX_[\w-]+\.(?:woff2?|ttf))\)/g)].map(m => m[1]));
  if (!fonts.size) throw Error('KaTeX 字体清单为空');
  for (const file of fonts) {
    await copyFile(join(dist, file), join(dir, file));
    runtimeFiles.push(join(dir, file));
  }
  return {
    katex: (await json(join(root, 'node_modules/katex/package.json'))).version,
    asciimath: (await json(join(root, 'node_modules/asciimath-parser/package.json'))).version,
  };
}

async function main() {
  const [mermaid, marked, ws] = await Promise.all([
    json(join(mermaidRoot, 'package.json')),
    json(join(markedRoot, 'package.json')),
    json(join(root, 'node_modules', 'ws', 'package.json')),
  ]);
  const sourceDirectory = join(mermaidRoot, 'dist');
  await stat(join(sourceDirectory, entry));
  const sourceFiles = [join(sourceDirectory, entry), ...(await filesUnder(join(sourceDirectory, chunkDirectory))).filter(file => /\.(?:mjs|js)$/.test(file))];
  if (sourceFiles.length < 2) throw new Error('Mermaid 分块文件缺失；请重新执行 npm ci。');
  await mkdir(join(root, 'public'), { recursive: true });
  const staging = await mkdtemp(join(root, 'public', '.vendor-build-'));
  try {
    const runtimeFiles = [];
    for (const source of sourceFiles) {
      const target = join(staging, 'mermaid', relative(sourceDirectory, source));
      await mkdir(dirname(target), { recursive: true });
      await copyFile(source, target);
      runtimeFiles.push(target);
    }
    await mkdir(join(staging, 'markdown'), { recursive: true });
    const markdownEntry = join(staging, 'markdown', 'marked.esm.js');
    await copyFile(join(markedRoot, 'lib', 'marked.esm.js'), markdownEntry);
    await copyFile(join(markedRoot, 'LICENSE'), join(staging, 'markdown', 'LICENSE'));
    runtimeFiles.push(markdownEntry);
    const math = await vendorMath(staging, runtimeFiles);
    const spreadsheet = await vendorSpreadsheet(staging);
    runtimeFiles.push(...spreadsheet.runtimeFiles);
    const univer = await vendorUniver(staging);
    runtimeFiles.push(...univer.runtimeFiles);
    const echarts = await vendorEcharts(staging);
    runtimeFiles.push(...echarts.runtimeFiles);
    const three = await json(join(root,'node_modules','three','package.json'));
    if(three.version !== '0.183.2' || three.license !== 'MIT') throw Error('Three.js 版本或许可不匹配');
    const modelEntry = join(staging,'three','model.js');
    await build({ entryPoints:[join(root,'scripts/model-entry.js')], bundle:true, format:'esm', outfile:modelEntry,
      minify:true, legalComments:'inline', target:'es2022',
      // Give embedded FBX images the lifetime of this viewer, including unreferenced images.
      plugins:[{name:'fbx-embedded-images',setup(build){
        build.onLoad({filter:/FBXLoader\.js$/},async ({path})=>{
          const source = await readFile(path,'utf8');
          if(!source.includes('window.URL.createObjectURL')) throw Error('请检查新版 FBXLoader 的纹理加载');
          // Keep the axis system on the returned group (including collapsed
          // scene roots). Both ASCII and binary go through this same tree.
          const anchor='sceneGraph.animations = animations;';
          if(source.split(anchor).length!==2)throw Error('请检查新版 FBXLoader 的全局坐标设置');
          const settings=`
            if(fbxTree.GlobalSettings){
              const axes={};
              for(const name of ['UpAxis','FrontAxis','CoordAxis','UpAxisSign','FrontAxisSign','CoordAxisSign','UnitScaleFactor']){
                const n=fbxTree.GlobalSettings[name]?.value;
                if(Number.isFinite(n))axes[name]=n;
              }
              sceneGraph.userData.fbxSpace=axes;
            }`;
          return {contents:source.replace('window.URL.createObjectURL','this.manager.createEmbeddedURL').replace(anchor,anchor+settings)};
        });
      }}] });
    const maya = await json(join(root,'node_modules','@rodeo.build','maya','package.json'));
    if(maya.version !== '0.1.1' || maya.license !== 'MIT OR Apache-2.0') throw Error('Maya 读取器版本或许可不匹配');
    const mayaEntry = join(staging,'three','maya.js');
    await build({entryPoints:[join(root,'scripts/maya-entry.js')],bundle:true,format:'esm',outfile:mayaEntry,
      minify:true,legalComments:'inline',target:'es2022',
      // Maya 2020 stores FOR8 groups consecutively (padding individual attributes
      // only), appends UUIDs to CREA and keeps packed MESH data in output plugs.
      plugins:[{name:'maya-native-scenes',setup(build){
        build.onLoad({filter:/[\\/]@rodeo\.build[\\/]maya[\\/]dist[\\/]index\.js$/},async ({path})=>{
          let contents=await readFile(path,'utf8');
          for(const [needle,patch] of [
            ['const next = data0 + this.align(size);','const next = data0 + (GROUPS.has(tag) ? size : this.align(size));'],
            ['const parent = this.cstring(name.next, d0 + sz).text;', 'const parent = (this.bytes[d0] & 128) ? null : this.cstring(name.next, d0 + sz).text;'],
            ['const valuesAt = name.next + 1;', `const valuesAt = name.next + 1;
              if(tag === "MESH" && node.type === "mesh" && ["o","i","outMesh","inMesh"].includes(name.text)){
                node.meshBytes = this.bytes.subarray(valuesAt,end);
                return;
              }`],
            // Limit expansion before allocating faces for primitive instances.
            ['const parts = [];','const parts = []; let triangles = 0;'],
            ['list.push(flat);','if(++triangles > 1000000)throw Error("MAYA_LIMIT");list.push(flat);']
          ]){
            if(contents.split(needle).length!==2)throw Error('请核对新版 Maya 二进制场景格式');
            contents=contents.replace(needle,patch);
          }
          return {contents};
        });
      }}]});
    runtimeFiles.push(modelEntry,mayaEntry);
    const zxing = await vendorZxing(staging);
    runtimeFiles.push(...zxing.runtimeFiles);
    await validateImports(runtimeFiles, staging);
    const pdfjs = await vendorPdfjs(staging);
    runtimeFiles.push(...pdfjs.runtimeFiles);
    const ofd = await vendorOfd(staging);
    runtimeFiles.push(...ofd.runtimeFiles);
    await copyFile(join(mermaidRoot, 'LICENSE'), join(staging, 'mermaid', 'LICENSE'));
    await mkdir(join(staging, 'licenses'), { recursive: true });
    const licensePackages = await collectLicensePackages([...univer.packages, ...echarts.packages, 'three', '@rodeo.build/maya', ofdPackage, 'katex', 'asciimath-parser']);
    const licenses = await copyLicenseFiles(licensePackages, staging);
    licenses.push(spreadsheet.license, ...zxing.licenses, pdfjs.license);
    await writeFile(join(staging,'licenses','packages.json'),JSON.stringify(licenses,null,2)+'\n');
    // The dedicated address and DWG generators maintain these files independently of npm.
    for (const path of ['address-regions', 'licenses/real-china-division@0.3.0', 'dwg', 'gpu-toolchains']) {
      await cp(join(destination, path), join(staging, path), { recursive: true });
    }
    const univerNotice = await writeUniverNotice(licensePackages, univer.manifest, licenses, staging);
    runtimeFiles.push(univerNotice);
    univer.manifest.notice = asPosix(relative(staging, univerNotice));
    await writeFile(join(staging, 'univer', 'MANIFEST.json'), JSON.stringify(univer.manifest, null, 2) + '\n');
    const echartsNotice = await writeEchartsNotice(echarts.manifest, licenses, staging);
    echarts.manifest.notice = asPosix(relative(staging, echartsNotice));
    const echartsManifest = join(staging, 'echarts', 'MANIFEST.json');
    await writeFile(echartsManifest, JSON.stringify(echarts.manifest, null, 2) + '\n');
    runtimeFiles.push(echartsNotice, echartsManifest);
    const files = [];
    for (const file of runtimeFiles.sort()) {
      const bytes = await readFile(file);
      files.push({ path: asPosix(relative(staging, file)), bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
    }
    const manifest = {
      format: 1,
      mermaid: { version: mermaid.version, entry: `mermaid/${entry}` },
      marked: { version: marked.version, entry: 'markdown/marked.esm.js' },
      math,
      ws: { version: ws.version },
      sheetjs: spreadsheet.manifest,
      univer: univer.manifest,
      maya: { version:maya.version, license:maya.license, entry:'three/maya.js' },
      three: { version:three.version, license:three.license, entry:'three/model.js' },
      echarts: echarts.manifest,
      zxing: zxing.manifest,
      pdfjs: pdfjs.manifest,
      ofd: ofd.manifest,
      files,
      licenses: 'licenses/packages.json',
      licensePackageCount: licenses.length,
    };
    await writeFile(join(staging, 'VENDOR_MANIFEST.json'), JSON.stringify(manifest, null, 2) + '\n');
    await writeFile(join(staging, 'README.md'), `# 本地浏览器依赖\n\nMermaid ${mermaid.version} 的独立 ESM 压缩构建及其全部同系列 JavaScript 分块。\n入口：\`mermaid/${entry}\`。\nMarked ${marked.version} 的独立 ESM 构建，入口：\`markdown/marked.esm.js\`。\nUniver 1.3.1 开源表格编辑器及中文语言包：\`univer/univer.js\`、\`univer/univer.css\`。\nECharts ${echarts.manifest.version} 的图表 ESM 构建（SVG）：\`echarts/echarts.js\`。\nZXing ${zxing.manifest.version} 条码识别及二维码生成：\`zxing/zxing.js\`。\n运行时无需 node_modules 或 CDN。\n\nMermaid、Marked 的发布 JavaScript 和校验后的固定版本 SheetJS 文件原样复制，保留上游内嵌许可注释。\nUniver 由锁定的 npm 依赖经 esbuild 编译、合并和压缩为 ESM/CSS；构建调整见 \`univer/MANIFEST.json\`。\nUniver 原始版权头另外保存在 \`univer/NOTICE.txt\`，需与 esbuild 的 \`*.LEGAL.txt\` 声明一起保留。\nECharts 按需合并六类图表、交互组件和 SVG 渲染器；实际打包版本与许可见 \`echarts/MANIFEST.json\`，版权声明见 \`echarts/NOTICE.txt\`。\n不分发 sourcemap、类型声明或其他重复构建。\n\n许可证文本及安装依赖清单见 \`licenses/\`；该清单为上游依赖树的保守超集，包含类型依赖。\nprotocol 1.3.1 缺失的独立 LICENSE 仅在包声明、同源版本及原文 SHA-256 全部匹配时补全；来源与原始版权头记录在其许可目录及 \`licenses/packages.json\`。\n用 \`npm ci && npm run vendor\` 重新生成。SHA-256 校验清单见 \`VENDOR_MANIFEST.json\`。\n地址数据由独立脚本生成，全量生成时沿用已检入的副本。\n`);
    await rm(destination, { recursive: true, force: true });
    await rename(staging, destination);
    const total = files.reduce((sum, file) => sum + file.bytes, 0);
    console.log(`Mermaid ${mermaid.version} + Marked ${marked.version} + ECharts ${echarts.manifest.version}：${files.length} 个运行文件，${(total / 1024 / 1024).toFixed(2)} MiB；${licenses.length} 份依赖许可记录。`);
    console.log('已生成 public/vendor/；浏览器无需访问 CDN。');
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error(`离线依赖生成失败：${error.message}`);
  console.error('请在项目目录完整执行 npm ci 后重试。原有 vendor 文件仅在校验成功后替换。');
  process.exitCode = 1;
});
