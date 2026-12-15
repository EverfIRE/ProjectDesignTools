import { build } from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const chartModules = ['BarChart', 'LineChart', 'PieChart', 'ScatterChart', 'RadarChart', 'HeatmapChart'];
const componentModules = ['GridComponent', 'RadarComponent', 'LegendComponent', 'TooltipComponent', 'VisualMapComponent', 'AriaComponent', 'TitleComponent'];
const entrySource = `
import { use, init } from 'echarts/core';
import { ${chartModules.join(', ')} } from 'echarts/charts';
import { ${componentModules.join(', ')} } from 'echarts/components';
import { SVGRenderer } from 'echarts/renderers';
use([${[...chartModules, ...componentModules, 'SVGRenderer'].join(', ')}]);
export { init };
`;

/** Trace the resolved input package, including a dependency's nested node_modules. */
function inputPackageDirectory(input) {
  const normalized = input.replace(/\\/g, '/');
  const index = normalized.lastIndexOf('node_modules/');
  if (index < 0) return null;
  const remainder = normalized.slice(index + 'node_modules/'.length).split('/');
  const nameLength = remainder[0].startsWith('@') ? 2 : 1;
  return resolve(root, normalized.slice(0, index + 'node_modules/'.length) + remainder.slice(0, nameLength).join('/'));
}

export async function vendorEcharts(staging) {
  const metadata = JSON.parse(await readFile(join(root, 'node_modules', 'echarts', 'package.json'), 'utf8'));
  if (metadata.version !== '6.0.0' || metadata.license !== 'Apache-2.0') {
    throw new Error('ECharts 版本/许可不匹配；需要 echarts@6.0.0 / Apache-2.0。');
  }
  const target = join(staging, 'echarts');
  await mkdir(target, { recursive: true });
  const result = await build({
    absWorkingDir: root,
    stdin: { contents: entrySource, resolveDir: root, sourcefile: 'wenshu-echarts-entry.js', loader: 'js' },
    outfile: join(target, 'echarts.js'),
    bundle: true, format: 'esm', platform: 'browser', target: 'es2022', minify: true,
    metafile: true, legalComments: 'linked',
    define: { 'process.env.NODE_ENV': '"production"' },
    banner: { js: '/*! Apache ECharts 6.0.0; Apache-2.0. See ./NOTICE.txt and ../licenses/packages.json. */' },
    logLevel: 'warning',
  });
  for (const output of Object.values(result.metafile.outputs)) {
    if (output.imports.some(item => item.external)) throw new Error('ECharts 构建仍含外部模块。');
  }
  const packagesByVersion = new Map();
  const directories = new Set(Object.keys(result.metafile.inputs).map(inputPackageDirectory).filter(Boolean));
  for (const directory of directories) {
    const pkg = JSON.parse(await readFile(join(directory, 'package.json'), 'utf8'));
    if (!['echarts', 'zrender', 'tslib'].includes(pkg.name)) throw new Error(`未审核的 ECharts 打包依赖：${pkg.name}`);
    const key = `${pkg.name}@${pkg.version}`;
    packagesByVersion.set(key, { name: pkg.name, version: pkg.version, license: pkg.license });
  }
  const packages = [...packagesByVersion.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
  for (const [name, version, license] of [['echarts', '6.0.0', 'Apache-2.0'], ['zrender', '6.0.0', 'BSD-3-Clause'], ['tslib', '2.3.0', '0BSD']]) {
    if (!packages.some(pkg => pkg.name === name && pkg.version === version && pkg.license === license)) {
      throw new Error(`ECharts 实际打包依赖版本/许可不匹配：${name}@${version} (${license})`);
    }
  }
  const manifest = {
    version: metadata.version, license: metadata.license, entry: 'echarts/echarts.js',
    renderer: 'svg', exports: ['init'], charts: chartModules, components: componentModules,
    packages,
    changes: ['Selected open-source chart and component modules; compiled and minified as a self-contained ESM bundle.', 'SVGRenderer is the only registered renderer; RadarComponent is explicitly registered for radar coordinate options.'],
  };
  await writeFile(join(target, 'MANIFEST.json'), JSON.stringify(manifest, null, 2) + '\n');
  return {
    manifest,
    runtimeFiles: Object.keys(result.metafile.outputs).map(path => resolve(root, path)),
    packages: [...new Set(packages.map(pkg => pkg.name))],
  };
}
