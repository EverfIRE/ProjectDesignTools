import {withArchivedBodies} from './document-archive.js';
import {modelNoteMedia} from './model-notes.js';
import {markdownDestinations} from './media-markdown.js';
import {smartTableMediaReferences} from './smart-document-media.js';
import {archivedRenderingAssetIds} from './render-archive.js';
import {materialResourceAssetIds} from './material-resource.js';
import {boardAssetIds} from './visual-board.js';
import {extensionAssetIds} from './extension-resource.js';

const assetId = /^a_[a-f0-9]{32}$/;
const sharedPath = /^\/api\/projects\/([^/]+)\/assets\/(a_[a-f0-9]{32})$/;
const textBlocks = new Set(['markdown', 'callout']);
export const isEmbeddedMedia = type => type === 'image' || type === 'video' || type === 'pdf' || type === 'model';
export const isVisualAssetMime = mime => /^(image|video)\//.test(mime) || mime === 'application/ogg';

export function embeddedMedia(block) {
  if (isEmbeddedMedia(block?.type)) return block.url ? [{type:block.type, url:block.url, caption:block.caption, alt:block.alt, assetId:block.assetId}] : [];
  if (!textBlocks.has(block?.type)) return [];
  return markdownDestinations(block.content, {imagesOnly:true}).map(url=>({type:'image',url}));
}

export function projectOwnedMediaId(url, projectId, {includeAbsolute = false} = {}) {
  if (typeof url !== 'string' || !url) return '';
  let pathname = url.split(/[?#]/, 1)[0];
  if (pathname.startsWith('local-asset:')) {
    const id = pathname.slice('local-asset:'.length);
    return assetId.test(id) ? id : '';
  }
  if (includeAbsolute && /^(https?:)?\/\//i.test(pathname)) {
    try { pathname = new URL(pathname, 'https://localhost').pathname; } catch { return ''; }
  }
  try { pathname = decodeURIComponent(pathname); } catch { return ''; }
  const match = sharedPath.exec(pathname);
  return match && match[1] === projectId ? match[2] : '';
}

function projectMediaBlocks(project) {
  return [...(project.pages||[]).flatMap(page=>page.blocks||[]), ...(project.home?.modules||[]).map(module=>module.block).filter(Boolean)];
}

export function* projectMediaURLs(project) {
  for (const block of projectMediaBlocks(project)) {
    if (block.url) yield block.url;
    for (const file of modelNoteMedia(block)) yield file.url;
    if (textBlocks.has(block.type)) yield* markdownDestinations(block.content);
  }
  yield* smartTableMediaReferences(project);
}

export function projectMediaIds(project) {
  project=withArchivedBodies(project);
  const ids = new Set();
  for (const url of projectMediaURLs(project)) {
    const id = projectOwnedMediaId(url, project.id, {includeAbsolute:true});
    if (id) ids.add(id);
  }
  for (const block of projectMediaBlocks(project)) {
    if (assetId.test(block.assetId || '') && isEmbeddedMedia(block.type)) ids.add(block.assetId);
  }
  for (const id of archivedRenderingAssetIds(project)) ids.add(id);
  for (const id of materialResourceAssetIds(project)) ids.add(id);
  for (const id of boardAssetIds(project)) ids.add(id);
  for (const id of extensionAssetIds(project)) ids.add(id);
  return ids;
}
