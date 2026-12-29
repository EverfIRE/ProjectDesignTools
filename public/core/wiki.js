import {tagKey} from './page-tags.js';
import {createWorkbook,workbookText} from './spreadsheet.js';
import {defaultPlot} from './plot.js';
import {createSmartDocument} from './smart-document.js';
/** Browser-compatible wiki builders, navigation and text discovery. */
import { makeId } from './graph.js';
import { createWikiLinkExtractor } from './wiki-links.js';
import { createBoundedCache } from './bounded-cache.js';
import { RESOURCE_KINDS, withResourcePayload } from './resource-references.js';

export const RESOURCE_BLOCK_TYPES=Object.freeze(['diagram',...RESOURCE_KINDS]);

export function createBlock(type = 'markdown', options = {}) {
  return {
    id: options.id ?? makeId('block'), type,
    ...(type==='model'&&options.modelNotes!==undefined?{modelNotes:structuredClone(options.modelNotes)}:{}),
    ...(options.unconfigured!==undefined?{unconfigured:options.unconfigured}:{}),
    ...(options.height !== undefined && options.height !== null ? {height: options.height} : {}),
    span: options.span ?? 12, content: options.content ?? '', caption: options.caption ?? '',
    url: options.url ?? '', assetId: options.assetId ?? '', alt: options.alt ?? '',
    docId: options.docId ?? '', pageId: options.pageId ?? '', tone: options.tone ?? 'info',
    ...(options.resourceId !== undefined ? {resourceId: options.resourceId} : {}),
    ...(options.viewId !== undefined ? {viewId: options.viewId} : {}),
    ...(options.extension !== undefined ? {extension:structuredClone(options.extension)} : {}),
    language: options.language ?? '', level: options.level ?? 2,
    ...((options.unconfigured!==true&&type==='spreadsheet')||options.workbook?{workbook:structuredClone(options.workbook??createWorkbook())}:{}),
    ...((options.unconfigured!==true&&type==='smartTable')||options.smartTable?{smartTable:structuredClone(options.smartTable??createSmartDocument())}:{}),
    ...((options.unconfigured!==true&&type==='plot')||options.plot?{plot:structuredClone(options.plot??defaultPlot())}:{}),
  };
}

export function createPage(title = '新页面', options = {}) {
  const createdAt = options.createdAt ?? new Date().toISOString();
  return {
    id: options.id ?? makeId('page'), title, summary: options.summary ?? '',
    ...(options.markdownFile !== undefined ? {markdownFile:structuredClone(options.markdownFile)} : {}),
    ...(options.kind !== undefined ? {kind: options.kind} : {}),
    ...(options.resourceId !== undefined ? {resourceId: options.resourceId} : {}),
    ...(options.docId !== undefined ? {docId: options.docId} : {}),
    icon: options.icon ?? '📄', cover: options.cover ?? 'sage', parentId: options.parentId ?? null,
    order: options.order ?? 0, tags: [...(options.tags ?? [])], archived: options.archived ?? false,
    createdAt, updatedAt: options.updatedAt ?? createdAt, updatedBy: options.updatedBy ?? '',
    blocks: (options.blocks ?? []).map(item => createBlock(item.type, item)),
  };
}

const compareId = (a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
const compareOrder = (a, b) => a.order - b.order || compareId(a, b);
const normalize = value => String(value ?? '').normalize('NFKC').toLowerCase().trim();
const pagesOf = project => project?.pages ?? [];

export function listChildren(project, parentId = null, { archived = false } = {}) {
  return pagesOf(project).filter(page => page.parentId === parentId && page.archived === archived).sort(compareOrder);
}

// The sidebar omits file pages without hiding their ordinary descendants.
export function sidebarChildren(project,parentId=null){
  return listChildren(project,parentId).flatMap(page=>page.markdownFile?sidebarChildren(project,page.id):[page]);
}

export function getBreadcrumbs(project, pageId) {
  const byId = new Map(pagesOf(project).map(page => [page.id, page]));
  const result = [], seen = new Set();
  let current = byId.get(pageId);
  while (current && !seen.has(current.id)) {
    result.push(current); seen.add(current.id); current = byId.get(current.parentId);
  }
  return result.reverse();
}

/** Text includes media descriptions and source blocks, so all authored material is discoverable. */
export function smartDocumentText(document) {
  return (document?.tables || []).flatMap(table => [
    table.title, table.description,
    ...(table.fields || []).map(field => field.title),
    ...(table.records || []).flatMap(record => Object.values(record.values || {}).flat())
      .map(value => value && typeof value === 'object' ? value.name || value.id : value),
  ]).filter(value=>['string','number','boolean'].includes(typeof value)).join('\n');
}
export function extractPageText(page) {
  return [page.title, page.summary, ...(page.tags ?? []),
    ...(page.blocks ?? []).flatMap(block => [block.content, block.caption, block.alt, block.workbook?workbookText(block.workbook):'',block.smartTable?smartDocumentText(block.smartTable):'',block.plot?[block.plot.title,...(block.plot.expressions||[]).flatMap(e=>[e.label,e.expression,e.xExpression,e.zExpression])].join(' '):''])]
    .filter(value => typeof value === 'string' && value.length).join('\n');
}

function excerpt(text, terms, normalized) {
  if (text.length <= 180) return text;
  const positions = terms.map(term => normalized.indexOf(term)).filter(position => position >= 0);
  const normalizedMatch = positions.length ? Math.min(...positions) : 0;
  // NFKC may expand a single character (for example ㍿), so normalized offsets
  // cannot be used directly to slice the author's original text.
  let low = 0, high = text.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (text.slice(0, middle).normalize('NFKC').toLowerCase().length <= normalizedMatch) low = middle;
    else high = middle - 1;
  }
  const match = low;
  const start = Math.max(0, match - 45), end = Math.min(text.length, start + 176);
  return `${start ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`;
}

// Keep at most one project's maximum page count and a bounded amount of derived text.
// Actual source fields are checked, so in-place edits and unsaved local values invalidate too.
const searchCache = createBoundedCache({ maxEntries: 500, maxWeight: 8 * 1024 * 1024 });
const searchKeys = new WeakMap();
const textWeight = values => values.reduce((sum, value) => sum + (typeof value === 'string' ? value.length : 0), 0);

function searchText(page, summary, blocks = page.blocks ?? []) {
  const tags = page.tags ?? [];
  let key = searchKeys.get(page);
  const cached = searchCache.get(key);
  const filename=page.markdownFile?.name;
  if (cached && cached.sourceTitle === page.title && cached.sourceSummary === summary && cached.filename===filename &&
      tags.length === cached.sourceTags.length && tags.every((tag, index) => tag === cached.sourceTags[index]) &&
      blocks.length === cached.sourceBlocks.length && blocks.every((block, index) => {
        const previous = cached.sourceBlocks[index];
        return block.content === previous[0] && block.caption === previous[1] && block.alt === previous[2] && JSON.stringify(block.workbook) === previous[3] && JSON.stringify(block.plot) === previous[4] && JSON.stringify(block.smartTable) === previous[5];
      })) return cached;
  const pageText = extractPageText({ ...page, summary, blocks });
  const fullText = filename ? filename+'\n'+pageText : pageText;
  const entry = {
    sourceTitle: page.title, sourceSummary: summary, sourceTags: [...tags],filename,
    sourceBlocks: blocks.map(block => [block.content, block.caption, block.alt, JSON.stringify(block.workbook), JSON.stringify(block.plot), JSON.stringify(block.smartTable)]),
    title: normalize(page.title), tags: tags.map(normalize), summary: normalize(summary),
    normalized: normalize(fullText), fullText,
  };
  entry.weight = textWeight([entry.sourceTitle, entry.sourceSummary, filename, ...entry.sourceTags, ...entry.sourceBlocks.flat(),
    entry.title, ...entry.tags, entry.summary, entry.normalized, entry.fullText]);
  if (!key) { key = {}; searchKeys.set(page, key); }
  return searchCache.set(key, entry, entry.weight);
}

function searchExcerpt(page, entry, terms) {
  // Nonmatching pages do not need whitespace compaction or a second normalization.
  if (entry.fullText !== undefined) {
    entry.text = entry.fullText.replace(/\s+/g, ' ').trim();
    entry.normalizedExcerpt = entry.text.length > 180 ? normalize(entry.text) : '';
    entry.weight += entry.text.length + entry.normalizedExcerpt.length - entry.fullText.length;
    entry.fullText = undefined;
    searchCache.set(searchKeys.get(page), entry, entry.weight);
  }
  return excerpt(entry.text, terms, entry.normalizedExcerpt);
}

export function searchPages(project, query, { tag, untagged=false, summaryForPage, excerptOnEmpty=true } = {}) {
  const terms = [...new Set(normalize(query).split(/\s+/).filter(Boolean))];
  const wantedTag = tagKey(tag), phrase = normalize(query), result = [];
  const resources = new Map((project?.resources ?? []).map(resource=>[resource.id,resource]));
  for (const page of pagesOf(project)) {
    if (page.archived||page.vault) continue;
    if (untagged && page.tags?.some(name=>tagKey(name))) continue;
    if (wantedTag && !(page.tags ?? []).some(tag => tagKey(tag) === wantedTag)) continue;
    if (!terms.length&&!excerptOnEmpty) {
      result.push({page,score:0,excerpt:''});
      continue;
    }
    const canonical = ['spreadsheet','smartTable'].includes(page.kind) ? resources.get(page.resourceId) : null;
    const searchable = canonical ? [canonical] : page.blocks?.map(block => {
      const resource = resources.get(block.resourceId);
      return resource && resource.type === block.type ? withResourcePayload(block,resource) : block;
    });
    const entry = searchText(page, summaryForPage ? summaryForPage(page) : page.summary, searchable);
    const { title, tags, summary, normalized } = entry;
    if (!terms.every(term => normalized.includes(term))) continue;
    let score = 0;
    for (const term of terms) score += title.includes(term) ? 30 : tags.some(value => value.includes(term)) ? 15 : summary.includes(term) ? 8 : 3;
    if (phrase && title === phrase) score += 50;
    else if (phrase && title.includes(phrase)) score += 20;
    result.push({ page, score, excerpt: searchExcerpt(page, entry, terms) });
  }
  return result.sort((a, b) => b.score - a.score || Date.parse(b.page.updatedAt) - Date.parse(a.page.updatedAt) || compareId(a.page, b.page));
}

export function backlinks(project, pageId) {
  const pages = pagesOf(project);
  if (!pages.some(page => page.id === pageId && !page.archived)) return [];
  // Validate the title/ID catalog once for this synchronous pass, not once per block.
  const extractPageIds = createWikiLinkExtractor(pages);
  return pages.filter(page => !page.archived && page.id !== pageId && (page.blocks ?? []).some(block =>
    block.type === 'pageLink' ? block.pageId === pageId :
      (block.type === 'markdown' || block.type === 'callout') && extractPageIds(block.content).includes(pageId)
  )).sort(compareOrder);
}
