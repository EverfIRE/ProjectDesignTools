import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { copyFile, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const converter = join(root, 'scripts/dwg-preview');
const destination = join(root, 'public/vendor/dwg');
const acadsharp = '3.8.35', runtime = '10.0.15';
const licenses = ['ACadSharp-LICENSE.txt', 'CSUtilities-LICENSE.txt', 'DOTNET-LICENSE.txt', 'DOTNET-THIRD-PARTY-NOTICES.txt',
  'WEBASSEMBLY-PACK-THIRD-PARTY-NOTICES.txt'];
const manifestName = 'MANIFEST.json';
const assetName = /^[A-Za-z0-9_.-]+\.(?:js|wasm)$/u;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

export async function verifyDwgVendor(directory = destination) {
  const manifest = JSON.parse(await readFile(join(directory, manifestName), 'utf8'));
  const { files } = manifest;
  const names = await readdir(directory);
  if (manifest.acadsharp !== acadsharp || manifest.runtime !== runtime || manifest.entry !== 'dotnet.js'
    || !files || !Object.hasOwn(files, manifest.entry) || !licenses.every(name => Object.hasOwn(files, name))
    || !Object.keys(files).some(name => /^dotnet\.native\..+\.wasm$/u.test(name))
    || !Object.keys(files).some(name => /^DwgPreview\..+\.wasm$/u.test(name))
    || names.length !== Object.keys(files).length + 1) {
    throw Error('DWG 转换器清单不完整或版本不一致');
  }
  for (const [name, expected] of Object.entries(files)) {
    if (!(assetName.test(name) || licenses.includes(name))) throw Error('DWG 转换器清单包含无效文件名');
    const bytes = await readFile(join(directory, name));
    if (bytes.length !== expected.bytes || hash(bytes) !== expected.sha256) throw Error(`DWG 转换器校验失败：${name}`);
  }
}

async function buildDwgVendor() {
  const build = await mkdtemp(join(tmpdir(), 'wenshu-dwg-build-'));
  const stage = await mkdtemp(join(root, 'public/vendor/.dwg-stage-'));
  try {
    const output = join(build, 'publish');
    const packages = process.env.NUGET_PACKAGES ? resolve(process.env.NUGET_PACKAGES) : join(build, 'packages');
    const dotnet = process.env.WENSHU_DWG_DOTNET ?? 'dotnet';
    const result = spawnSync(dotnet, [
      'publish', join(converter, 'DwgPreview.csproj'), '-c', 'Release',
      '--artifacts-path', join(build, 'artifacts'), '-o', output,
    ], { cwd:root, env:{ ...process.env, NUGET_PACKAGES:packages, DOTNET_CLI_TELEMETRY_OPTOUT:'1' }, stdio:'inherit', windowsHide:true });
    if (result.error || result.status !== 0) throw result.error ?? Error('DWG 转换器编译失败');
    const framework = join(output, 'wwwroot/_framework');
    const names = (await readdir(framework)).filter(name => assetName.test(name));
    for (const name of names) await copyFile(join(framework, name), join(stage, name));
    for (const name of licenses.slice(0, 2)) await copyFile(join(converter, name), join(stage, name));
    const runtimePack = join(packages, 'microsoft.netcore.app.runtime.mono.browser-wasm', runtime);
    const wasmPack = join(packages, 'microsoft.net.sdk.webassembly.pack', runtime);
    await copyFile(join(runtimePack, 'LICENSE.TXT'), join(stage, 'DOTNET-LICENSE.txt'));
    await copyFile(join(runtimePack, 'THIRD-PARTY-NOTICES.TXT'), join(stage, 'DOTNET-THIRD-PARTY-NOTICES.txt'));
    await copyFile(join(wasmPack, 'THIRD-PARTY-NOTICES.TXT'), join(stage, 'WEBASSEMBLY-PACK-THIRD-PARTY-NOTICES.txt'));
    const files = {};
    for (const name of [...names, ...licenses].sort()) {
      const bytes = await readFile(join(stage, name));
      files[name] = { bytes:bytes.length, sha256:hash(bytes) };
    }
    await writeFile(join(stage, manifestName), JSON.stringify({ acadsharp, runtime, entry:'dotnet.js', files }, null, 2) + '\n');
    await verifyDwgVendor(stage);
    const backup = await mkdtemp(join(root, 'public/vendor/.dwg-old-'));
    const previous = join(backup, 'bundle');
    let saved = false;
    try { await rename(destination, previous); saved = true; }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    try { await rename(stage, destination); }
    catch (error) {
      if (saved) await rename(previous, destination);
      throw error;
    }
    await rm(backup, { recursive:true, force:true });
  } finally {
    await rm(stage, { recursive:true, force:true });
    await rm(build, { recursive:true, force:true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await buildDwgVendor();
}
