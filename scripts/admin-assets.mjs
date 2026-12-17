import {readFile} from 'node:fs/promises';

// A controller started before an upgrade still serves management.js and
// admin.css from disk, but may not know the new location of the shared picker.
// Resolve these two includes at packaging time and in source checkouts.
const includes = new Map([
  ['management.js', ['/* @include wps-picker.js */', 'wps-access-picker.js']],
  ['admin.css', ['/* @include wps-picker.css */', 'wps-access-picker.css']],
]);

export async function readAdminAsset(file) {
  const bytes = await readFile(new URL('./admin/'+file,import.meta.url));
  const include = includes.get(file);
  if (!include || !bytes.includes(include[0])) return bytes; // Already bundled.
  const [marker,source] = include;
  let code = await readFile(new URL('../public/permissions/'+source,import.meta.url),'utf8');
  if (file==='management.js') {
    // This shared module has one named export and no runtime dependencies.
    if (!/^export const wpsPicker\s*=/m.test(code)) throw Error('权限组件缺少 wpsPicker 导出');
    code = code.replace(/^export const wpsPicker\s*=/m,'const wpsPicker=');
    if (/^\s*(?:import|export)\b/m.test(code)) throw Error('权限组件须能在管理页独立运行');
  }
  return Buffer.from(bytes.toString('utf8').replace(marker,()=>code));
}

export async function bundledAdminAssets() {
  const assets = {};
  for (const file of includes.keys()) {
    assets['scripts/admin/'+file]=(await readAdminAsset(file)).toString('utf8');
  }
  return assets;
}
