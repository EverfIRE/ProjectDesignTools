import { resourceBlocks } from './resources.js';
import { isSmartPrintTextLayout, isSmartRichText } from './smart-document-rich-text.js';
import { invoiceAttachmentSignature } from './smart-document-invoice.js';
import { bundledAssetPath, safeUrl } from './wiki-url.js';
import { smartExtractionSourceSignature } from './smart-document-extraction.js';
import { projectAssetMime } from './project-asset-types.js';

const projectAssetPath = /^\/api\/projects\/([A-Za-z_][A-Za-z0-9_-]{0,63})\/assets\/([A-Za-z_][A-Za-z0-9_-]{0,63})$/;
const localAssetPath = /^local-asset:(a_[a-f0-9]{32})$/;

function* mediaSlots(nodes) {
  for (const node of nodes) {
    if (!node || typeof node !== 'object') continue;
    const attribute = node.tag === 'img' ? 'src' : node.tag === 'a' ? 'href' :
      node.tag === 'mention' && node.kind === 'document' ? 'target' : null;
    if (attribute && typeof node[attribute] === 'string') yield [node, attribute];
    if (Array.isArray(node.children)) yield* mediaSlots(node.children);
  }
}

function* cellMediaSlots(field, value) {
  if (field.type === 'richText' && isSmartRichText(value)) yield* mediaSlots(value.nodes);
  if (field.type === 'attachment' && Array.isArray(value)) {
    for (const item of value) if (item && typeof item.url === 'string') {
      yield [item, 'url', true];
      if (typeof item.watermark?.logo?.url === 'string') yield [item.watermark.logo, 'url'];
    }
  }
}

function* documentMediaSlots(document) {
  for (const table of document?.tables ?? []) {
    for (const { textLayout } of table.printTemplates ?? []) {
      if (isSmartPrintTextLayout(textLayout)) yield* mediaSlots(textLayout.nodes);
    }
    const fields = table.fields.filter(field => field.type === 'richText' || field.type === 'attachment');
    if (!fields.length) continue;
    for (const field of fields) {
      yield* cellMediaSlots(field, field.defaultValue);
      const logo = field.attachmentSettings?.watermark?.logo;
      if (typeof logo?.url === 'string') yield [logo, 'url'];
    }
    for (const record of table.records) for (const field of fields) {
      yield* cellMediaSlots(field, record.values[field.id]);
    }
  }
}

function* projectSmartDocuments(project, includeHydratedBlocks = false) {
  const canonical = new Set();
  for (const resource of project.resources ?? []) if (resource.type === 'smartTable') {
    canonical.add(resource.id);
    yield resource.smartTable;
  }
  for (const block of resourceBlocks(project)) if (block.type === 'smartTable' && (includeHydratedBlocks || !canonical.has(block.resourceId))) {
    yield block.smartTable;
  }
}

function* projectMediaSlots(project, includeHydratedBlocks = false) {
  for (const document of projectSmartDocuments(project, includeHydratedBlocks)) yield* documentMediaSlots(document);
}

/** Only typed destinations are references. Literal text and image descriptions stay verbatim. */
export function* smartTableMediaReferences(project) {
  for (const [node, attribute] of projectMediaSlots(project)) yield node[attribute];
}

// Recognised image fields only. Cloud originals, document mentions and
// hyperlinks may share a URL with an image but retain their own semantics.
function imageSlot(node, attribute) {
  return attribute === 'src' || (attribute === 'url' && !node.wpsSource &&
    projectAssetMime(node.name, node.mime).startsWith('image/'));
}
export function* smartTableImageFiles(project) {
  for (const [node, attribute] of projectMediaSlots(project)) {
    if (imageSlot(node, attribute)) yield attribute === 'src' ? {url:node.src} : node;
  }
}

export function* smartTableAttachmentItems(project) {
  for (const document of projectSmartDocuments(project, true)) yield* smartDocumentAttachmentItems(document);
}

export function* smartDocumentAttachmentItems(document) {
  for (const [node, , isAttachment] of documentMediaSlots(document)) if (isAttachment) yield node;
}

/** Skip typed attachment containers when a caller scans legacy media in arbitrary strings. */
export function* smartTableAttachmentMediaContainers(project) {
  for (const document of projectSmartDocuments(project, true)) {
    yield* smartDocumentAttachmentItems(document);
    for (const table of document?.tables ?? []) for (const field of table.fields) {
      if (field.attachmentSettings?.watermark) yield field.attachmentSettings.watermark;
    }
  }
}

/** The caller owns this private copy and has prepared complete, exact replacements. */
export function rewriteSmartTableMedia(project, mapping, {imagesOnly = false} = {}) {
  const currentRecognitionSnapshots = [];
  for (const document of projectSmartDocuments(project, true)) for (const table of document?.tables ?? []) {
    for (const field of table.fields) {
      const settings = field.invoiceRecognitionSettings ?? field.ocrRecognitionSettings ?? field.documentExtractionSettings;
      if (!settings) continue;
      const signature = field.type === 'documentExtraction' ? smartExtractionSourceSignature : invoiceAttachmentSignature;
      const { sourceFieldId } = settings;
      for (const { values } of table.records) {
        const snapshot = values[field.id], files = values[sourceFieldId];
        if (snapshot && Array.isArray(files) && files.some(file => mapping.has(file.url)) && snapshot.sourceSignature === signature(files)) {
          currentRecognitionSnapshots.push({ snapshot, files, signature });
        }
      }
    }
  }
  for (const [node, attribute] of projectMediaSlots(project, true)) {
    if ((!imagesOnly || imageSlot(node, attribute)) && mapping.has(node[attribute])) node[attribute] = mapping.get(node[attribute]);
  }
  for (const { snapshot, files, signature } of currentRecognitionSnapshots) snapshot.sourceSignature = signature(files);
}

/** Split normalized rich-text references without decoding their query string or fragment. */
export function splitSmartTableMediaReference(reference) {
  const encoded = reference.split(/[?#]/, 1)[0], suffix = reference.slice(encoded.length);
  const local = localAssetPath.exec(encoded);
  if (local) return { pathname: encoded, suffix, localAssetId: local[1] };
  let pathname;
  try { pathname = decodeURIComponent(encoded); } catch { return null; }
  const project = projectAssetPath.exec(pathname);
  if (project) return { pathname, suffix, projectId: project[1], assetId:project[2] };
  if (pathname.startsWith('/assets/')) return { pathname, suffix };
  return null;
}

/** A portable attachment target. Preserve the authored query or fragment during moves. */
export function portableMediaReference(reference, {rich = false} = {}) {
  const url = rich ? reference : safeUrl(reference,{image:true});
  if (!url) return null;
  const target = splitSmartTableMediaReference(url);
  if (target && !rich && !target.projectId && !target.localAssetId && !bundledAssetPath(target.pathname)) return null;
  return target;
}
