import {withArchivedBodies,repackArchives} from './core/document-archive.js';
import { digestBlob } from './core/portable-archive.js';
import { validateProject } from './core/operations.js';
import { embeddedMedia } from './core/embedded-media.js';
import { modelNoteMedia } from './core/model-notes.js';
import { rewriteMarkdownDestinations } from './core/media-markdown.js';
import { rewriteSmartTableMedia, smartTableImageFiles } from './core/smart-document-media.js';
import { safeUrl, bundledAssetPath } from './core/wiki-url.js';
import {
  PROJECT_MEDIA_BYTES, PROJECT_ASSET_FILE_BYTES, projectAssetMime, projectAssetDownloadName,
  verifyProjectAssetBlob,
} from './core/project-asset-types.js';
import { readImageBytes } from './local-image-worker.js';

function* blocks(project) {
  for (const page of project.pages ?? []) yield* page.blocks;
  for (const module of project.home?.modules ?? []) if (module.block) yield module.block;
}

function* images(project) {
  project=withArchivedBodies(project);
  for (const block of blocks(project)) {
    for (const file of embeddedMedia(block)) if (file.type === 'image') yield file;
    for (const file of modelNoteMedia(block)) if (file.type === 'image') yield file;
  }
  yield* smartTableImageFiles(project);
}

function sources(project, assets) {
  const groups = new Map();
  const available = new Set(assets.map(asset=>asset.id));
  for (const file of images(project)) {
    if (!file.url) continue;
    const local = /^local-asset:(a_[a-f0-9]{32})(?:[?#]|$)/.exec(file.url);
    if (local && available.has(local[1])) continue;
    const url = safeUrl(file.url, {image:true});
    if (!url) continue;
    // Fragments don't affect the bytes. Keep the query for remote image
    // variants, but don't store a signed URL in the directory manifest.
    const key = local ? 'local-asset:'+local[1] : bundledAssetPath(url.split(/[?#]/,1)[0]) || url.split('#',1)[0];
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(file);
  }
  return groups;
}

export const pendingFolderImages = (project,assets=[]) => sources(project,assets).size;

function readExternalImage(url, limit, signal) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./local-image-worker.js', import.meta.url), {type:'module'});
    function finish(blob) {
      worker.terminate();
      signal.removeEventListener('abort', abort);
      if (blob instanceof Blob) resolve(blob);
      else reject(new Error('图片来源不允许跨域读取，或原件无法访问'));
    }
    const abort = () => finish(null);
    worker.onmessage = event => finish(event.data);
    worker.onerror = abort;
    signal.addEventListener('abort',abort,{once:true});
    worker.postMessage({url,limit});
  });
}

const projectPath = /^\/api\/projects\/[A-Za-z_][A-Za-z0-9_-]{0,63}\/assets\/(a_[a-f0-9]{32})$/;
async function loadImage(url, limit, signal) {
  signal.throwIfAborted();
  const target = new URL(url, location.origin);
  if (target.origin !== location.origin) return readExternalImage(target.href, limit, signal);
  const pathname = decodeURIComponent(target.pathname);
  // Never use credentials for arbitrary paths. A project file must pass
  // download permission checks, even when a read-only preview is visible.
  if (projectPath.test(pathname)) return readImageBytes(pathname + '?download=1',limit,{download:true,signal});
  if (pathname.startsWith('/api/')) throw new Error('不支持此接口地址');
  return readImageBytes(url,limit,{signal});
}

function matches(file, asset) {
  return asset?.mime.startsWith('image/') && (!file.sha256 || file.sha256 === asset.sha256) &&
    (file.size === undefined || file.size === asset.size) && (!file.mime || file.mime === asset.mime);
}

async function prepareImage(key, files, id, limit, read, signal) {
  const blob = await read(key, limit, signal);
  if (!(blob instanceof Blob) || !blob.size || blob.size > limit) return;
  const path = key.split('?',1)[0];
  const label = files.find(file=>file.name)?.name || decodeURIComponent(path.split('/').at(-1));
  const name = label.replace(/[\\/\x00-\x1f\x7f]/g, '_').trim().slice(0,249) || '图片';
  const mime = projectAssetMime(name,blob.type) || projectAssetMime(name);
  if (!mime.startsWith('image/') || !await verifyProjectAssetBlob(blob,mime)) return;
  const {sha256} = await digestBlob(blob);
  return {id, name:projectAssetDownloadName(name, mime), mime, size:blob.size, sha256, blob};
}

export function rewriteFolderImages(project, mapping) {
  if (!mapping.size) return project;
  const draft = structuredClone(withArchivedBodies(project));
  for (const block of blocks(draft)) {
    if (block.type === 'image' && mapping.has(block.url)) {
      block.url = mapping.get(block.url);
      block.assetId = block.url.slice(12).split(/[?#]/,1)[0];
    } else if (['markdown','callout'].includes(block.type)) {
      block.content = rewriteMarkdownDestinations(block.content,mapping,{imagesOnly:true});
    }
    for (const file of modelNoteMedia(block)) if (file.type === 'image' && mapping.has(file.url)) file.url = mapping.get(file.url);
  }
  rewriteSmartTableMedia(draft,mapping,{imagesOnly:true});
  return validateProject(repackArchives(project,draft));
}

// Build a new project/asset pair before publishing a generation. All old
// references stay usable when offline, denied, invalid or out of space.
export async function collectFolderImages(project, assets, {read = loadImage, recentFailures, retry = false, recover, importedSources} = {}) {
  const pending = sources(project,assets);
  const mapping = new Map(), additions = [];
  if (!pending.size) return {project,assets,mapping,additions};
  const byId = new Map(assets.map(file=>[file.id,file]));
  let remaining = PROJECT_MEDIA_BYTES - assets.reduce((sum,file)=>sum+file.size,0);
  const jobs = pending.entries();
  // Cap latency and parallelism even for a document full of unavailable URLs.
  const signal = AbortSignal.timeout(retry ? 10000 : 2000);
  async function copy() {
    for (const [key,files] of jobs) {
      if (signal.aborted) return;
      if (!retry && recentFailures?.get(key) > Date.now()) continue;
      try {
        // A queued edit may still have the pre-save URL. Resolve it to the
        // same project-scoped ID on later saves without re-fetching the file.
        const local = key.startsWith('local-asset:');
        const id = local ? key.slice(12) : 'a_' + (await digestBlob(new Blob(['folder-image:',key]))).sha256.slice(0,32);
        let asset = byId.get(id);
        if (local) asset = await recover?.(id);
        const source = local ? importedSources?.get(id) : key;
        if (!asset && (!local || projectPath.exec(source)?.[1] === id)) {
          asset = await prepareImage(source, files, id, Math.min(remaining, PROJECT_ASSET_FILE_BYTES), read, signal);
        }
        if (!asset || !files.every(file=>matches(file,asset))) throw new Error();
        if (!byId.has(asset.id)) {
          if (asset.size > remaining || byId.size >= 60000) throw new Error();
          byId.set(asset.id,asset);
          additions.push(asset);
          remaining -= asset.size;
        }
        const canonical = bundledAssetPath(key);
        if (!local) for (const {url} of files) {
          const suffix = url.slice(url.split(canonical ? /[?#]/ : /#/,1)[0].length);
          mapping.set(url,'local-asset:'+asset.id+suffix);
        }
        recentFailures?.delete(key);
      } catch { recentFailures?.set(key,Date.now()+60000); }
    }
  }
  await Promise.all(Array.from({length:Math.min(pending.size,3)},copy));
  try {
    const next = rewriteFolderImages(project,mapping);
    return {project:next, assets:[...assets,...additions], mapping, additions};
  } catch {
    // A URL replacement can exceed a field limit or be ambiguous in Markdown.
    // Saving the unmodified source takes precedence over making a copy.
    return {project, assets, mapping:new Map(), additions:[]};
  }
}
