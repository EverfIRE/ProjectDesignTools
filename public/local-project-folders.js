// Shared by the read-only workspace search and the full disk reader.
export const LOCAL_PROJECT_ID = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;
export const MAX_LOCAL_ASSETS = 60000;
const GENERATION = /^g_[a-f0-9]{32}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const SKIP = new Set(['.git','.svn','.hg','node_modules','$recycle.bin','system volume information']);

export async function sameDirectory(handle, other) {
  if (!handle || !other || typeof handle.isSameEntry !== 'function') return false;
  try { return await handle.isSameEntry(other); }
  catch { return false; }
}

export async function readLocalManifest(file, {discovery = false} = {}) {
  if (file.size > 32 * 1024 * 1024) throw new Error('manifest too large');
  const manifest = JSON.parse(await file.text());
  if (discovery && manifest?.format !== 'wenshu-local-folder') return null;
  if (manifest?.format !== 'wenshu-local-folder' || ![1, 2].includes(manifest.version) ||
    typeof manifest.projectId !== 'string' || !LOCAL_PROJECT_ID.test(manifest.projectId) ||
    !GENERATION.test(manifest.generation || '') || !Array.isArray(manifest.assets) || manifest.assets.length > MAX_LOCAL_ASSETS ||
    !SHA256.test(manifest.projectSha256 || '')) throw new Error('invalid manifest');
  if (manifest.version === 2 && manifest.previous !== undefined) {
    const previous = manifest.previous;
    if (!previous || !GENERATION.test(previous.generation) || previous.generation === manifest.generation ||
        !Array.isArray(previous.hashes) || previous.hashes.length > MAX_LOCAL_ASSETS || previous.hashes.some(hash => !SHA256.test(hash)) ||
        (previous.manifestHash !== undefined && !SHA256.test(previous.manifestHash))) {
      throw new Error('invalid previous generation');
    }
  }
  return manifest;
}

function accessState(error) {
  if (['NotAllowedError','SecurityError'].includes(error.name)) return 'permission';
  return error.name === 'NotFoundError' ? 'missing' : 'unavailable';
}

// Only enumerate selected roots. Never request permissions, open project.json,
// traverse a project's media, or register an entry while building this list.
export async function scanLocalProjects(roots, {
  known = [], isCurrent = () => true, onProgress = () => {},
  maxDirectories = 2048, maxEntries = 20000,
} = {}) {
  const registered = new Set(), directories = new Map(), found = new Map(), reports = [];
  function remember(handle) {
    if (!handle) return;
    const key = handle.name?.toLowerCase();
    if (!directories.has(key)) directories.set(key, []);
    directories.get(key).push(handle);
  }
  for (const entry of known) {
    for (const id of entry.ids) registered.add(id);
    remember(entry.binding?.handle);
  }
  async function collect({handle,path}, manifest) {
    const id = manifest.projectId;
    if (registered.has(id)) return;
    for (const existing of directories.get(handle.name.toLowerCase()) || []) {
      if (!isCurrent() || await sameDirectory(handle, existing)) return;
    }
    remember(handle);
    const name = typeof manifest.name === 'string' && manifest.name.trim() ? manifest.name.trim().slice(0,120) : handle.name;
    if (!found.has(id)) found.set(id,{id,name,locations:[]});
    found.get(id).locations.push({handle,path,name,version:manifest.recordVersion});
  }

  for (const root of roots) {
    if (!isCurrent()) break;
    const report = {id:root.id,state:'ok',checked:0,skipped:0,invalid:0,limited:false};
    reports.push(report);
    const queue = [{handle:root.handle,path:root.label || root.handle.name}];
    let entries = 0;
    function inaccessible(item, error) {
      if (item === queue[0]) report.state = accessState(error);
      else report.skipped++;
    }
    async function inspect(item) {
      const {handle,path} = item;
      let file;
      try {
        file = await (await handle.getFileHandle('manifest.json')).getFile();
      } catch (error) {
        if (error.name !== 'NotFoundError' && error.name !== 'TypeMismatchError') {
          inaccessible(item,error);
          return;
        }
      }
      if (file && isCurrent()) {
        try {
          const manifest = await readLocalManifest(file,{discovery:true});
          if (manifest) {
            const {recordVersion,projectId,name} = manifest;
            if (Number.isSafeInteger(recordVersion) && recordVersion > 0) return {recordVersion,projectId,name};
            report.invalid++;
            return;
          }
        } catch (error) {
          if (error.name === 'NotAllowedError' || error.name === 'SecurityError') inaccessible(item,error);
          else report.invalid++;
          return;
        }
      }
      if (!isCurrent() || report.limited) return;
      try {
        for await (const child of handle.values()) {
          if (!isCurrent() || report.limited) break;
          if (++entries > maxEntries) { report.limited = true; break; }
          if (child.kind !== 'directory' || SKIP.has(child.name.toLowerCase()) || GENERATION.test(child.name)) continue;
          if (queue.length >= maxDirectories) { report.limited = true; break; }
          queue.push({handle:child,path:path+'/'+child.name});
        }
      } catch (error) { inaccessible(item,error); }
    }

    try {
      if (root.handle.queryPermission && await root.handle.queryPermission({mode:'read'}) !== 'granted') {
        report.state = 'permission';
        continue;
      }
    } catch (error) { report.state = accessState(error); continue; }
    // Breadth first, with bounded concurrent reads and a separate budget per root.
    for (let cursor = 0; cursor < queue.length && isCurrent();) {
      const batch = queue.slice(cursor,cursor+4);
      const manifests = await Promise.all(batch.map(inspect));
      for (const [index,manifest] of manifests.entries()) {
        if (manifest && isCurrent()) await collect(batch[index],manifest);
      }
      cursor += batch.length;
      report.checked = cursor;
      if (isCurrent()) onProgress(report);
    }
  }
  return {projects:[...found.values()].sort((a,b)=>a.name.localeCompare(b.name,'zh-CN')),reports};
}
