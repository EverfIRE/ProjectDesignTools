import { markdownPreview } from './wiki-markdown.js';
import { isTransfer, readTransfers, transferProjectId } from './markdown-transfer.js';
import { importExternalMarkdown } from './external-markdown.js';
import { createWorkbook, cellAddress, normalizeWorkbook, SPREADSHEET_LIMITS } from './spreadsheet.js';
import { Marked } from '../vendor/markdown/marked.esm.js';
import { mathSyntax } from './markdown-math.js';
import { createPage, createBlock } from './wiki.js';
import { emptyGraph, makeId, parseMermaid, extractMermaidBlocks } from './graph.js';
import {prepareGeneratedGraph} from './generated-graph-layout.js';
import { applyOperations, validateProject, LIMITS } from './operations.js';
import { createResource, externalWorkbookViews, normalizeResource, resourceReferenceBlock, RESOURCE_PAYLOAD_FIELDS } from './resources.js';
import { createTypedPageOperations } from './typed-pages.js';
import { boardAssetIds } from './visual-board.js';
import { buildPlacementOperations, planBlockPlacement } from './block-placement.js';
import { convertWorkbookToSmartDocument, normalizeSmartDocument } from './smart-document.js';
import { rewriteImportedSmartRelationSources } from './smart-document-import-links.js';
import { renderMarkdown, safeUrl } from './wiki-render.js';
import { parseStandaloneResourceFile } from './resource-import.js';

const ID = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;
const PAGE_KEYS = new Set(['id', 'markdownFile', 'kind', 'resourceId', 'docId', 'title', 'summary', 'icon', 'cover', 'parentId', 'order', 'tags', 'archived', 'createdAt', 'updatedAt', 'updatedBy']);
const BLOCK_KEYS = new Set(['id', 'type', 'span', 'height', 'caption', 'url', 'assetId', 'alt', 'docId', 'pageId', 'tone', 'language', 'level', 'workbook', 'smartTable', 'plot', 'unconfigured']);
const EXTENSION_BLOCK_KEYS = new Set([...BLOCK_KEYS, 'resourceId']);
const normalize = value => String(value ?? '').normalize('NFKC').trim().toLowerCase();
const plainParser = new Marked({ gfm: true, async: false, extensions: mathSyntax });
const warningList = () => { const values = new Set(); return { add: value => values.add(value), values: () => [...values] }; };

const markdownPageTypes = '.md,.markdown';
const workbookPageTypes = '.xlsx,.xls,.et,.csv,.tsv,.ods';

export function pageImportAccept(kind) {
  if(kind==='board')return markdownPageTypes+',.txt';
  return [markdownPageTypes, ...(kind === 'smartTable' ? [] : ['.txt']), workbookPageTypes, '.json'].join(',');
}

function allocateIds(current, extra = []) {
  const used = new Set([current.id, ...(current.resources || []).map(item => item.id), ...current.documents.map(item => item.id), ...current.pages.flatMap(item => [item.id, ...item.blocks.map(block => block.id)]), ...current.home.modules.flatMap(item => [item.id, ...(item.block ? [item.block.id] : [])]), ...extra]);
  return prefix => {
    let id;
    do { id = makeId(prefix); } while (used.has(id));
    used.add(id); return id;
  };
}

function mediaWarning(url, current, warnings) {
  if (typeof url !== 'string') return;
  const match = /^\/api\/projects\/([A-Za-z_][A-Za-z0-9_-]{0,63})\/assets\//.exec(url);
  if (!match) return;
  warnings.add('媒体文件不包含在导入内容中；导入仅保留原资源地址，迁移时仍需备份原服务器媒体文件。');
  if (match[1] !== current.id) warnings.add(`媒体仍引用项目 ${match[1]}，与当前项目 ${current.id} 不同；需要原项目的访问权限，文件不会自动复制。`);
}

function references(sourcePages, pageMap, docMap, current, fresh, warnings, resourceMap = new Map(), resourceRouteMap = new Map(), smartResourceMap) {
  const pageIds = new Set(current.pages.map(item => item.id));
  const docIds = new Set(current.documents.map(item => item.id));
  const mappedPages = new Set(pageMap.values()), mappedDocs = new Set(docMap.values());
  const missingPages = new Map(), missingDocs = new Map(), missingResourceRoutes = new Map();
  const occupiedResourceRoutes = new Set([
    ...(current.resources || []).map(item => `resource:${item.id}`),
    ...current.pages.flatMap(page => page.blocks.map(block => `page:${page.id}:${block.id}`)),
    ...current.home.modules.filter(module => module.block).map(module => `home:${module.id}:${module.block.id}`),
  ]);
  const resourceRoute = key => {
    if (resourceRouteMap.has(key)) return resourceRouteMap.get(key);
    if (!occupiedResourceRoutes.has(key)) return key;
    if (!missingResourceRoutes.has(key)) {
      const kind = key.split(':')[0];
      missingResourceRoutes.set(key, kind === 'resource' ? `resource:${fresh('missing_resource')}` : `${kind}:${fresh(`missing_${kind}`)}:${fresh('missing_block')}`);
      warnings.add(`缺失的资料引用 ${key} 与当前项目 ID 重名，已保留为未解析占位，避免关联无关目标。`);
    }
    return missingResourceRoutes.get(key);
  };
  const byId = new Map(sourcePages.map(item => [item.id, item]));
  const byTitle = new Map();
  for (const item of sourcePages) {
    const key = normalize(item.title);
    const list = byTitle.get(key) ?? [];
    list.push(item); byTitle.set(key, list);
  }
  const missing = (id, map, occupied, kind) => {
    if (!id || !occupied.has(id)) return id;
    if (!map.has(id)) {
      map.set(id, fresh(`missing_${kind}`));
      warnings.add(`缺失的${kind === 'page' ? '页面' : '图表'}引用 ${id} 与当前项目 ID 重名，已保留为未解析占位，避免关联无关目标。`);
    }
    return map.get(id);
  };
  const pageId = id => pageMap.get(id) ?? (mappedPages.has(id) ? id : missing(id, missingPages, pageIds, 'page'));
  const docId = id => docMap.get(id) ?? (mappedDocs.has(id) ? id : missing(id, missingDocs, docIds, 'doc'));
  return {
    pageId, docId, resourceId: id => resourceMap.get(id) ?? id,
    smartTable: document => rewriteImportedSmartRelationSources(document, {
      mapSourceId: id => smartResourceMap?.get(id), resourceRouteMap, onWarning: warnings.add,
    }),
    wiki(target) {
      if (byId.has(target) || mappedPages.has(target)) return { value: pageId(target), label: false };
      const matches = byTitle.get(normalize(target)) ?? [];
      const active = matches.filter(item => !item.archived);
      const resolved = active.length === 1 ? active[0] : active.length === 0 && matches.length === 1 ? matches[0] : null;
      if (resolved) return { value: pageMap.get(resolved.id), label: true };
      const value = pageId(target);
      if (value !== target) return { value, label: true };
      // An unresolved source title must not suddenly bind to an unrelated page.
      if (!matches.length && current.pages.some(item => normalize(item.title) === normalize(target))) {
        if (!missingPages.has(target)) missingPages.set(target, fresh('missing_page'));
        warnings.add(`页面引用 ${target} 不在导入内容中，已保留为未解析占位，请重新选择目标。`);
        return { value: missingPages.get(target), label: true };
      }
      return { value: target, label: false };
    },
    href(value) {
      let decoded;
      try { decoded = decodeURIComponent(value); } catch { return value; }
      const resource = /^(\/?#\/resource\/)([^?#]+)([?#].*)?$/.exec(decoded);
      if (resource) {
        const mapped = resourceRoute(resource[2]);
        return mapped === resource[2] ? value : `${resource[1]}${encodeURIComponent(mapped)}${resource[3] ?? ''}`;
      }
      const match = /^(\/?#\/page\/)([A-Za-z_][A-Za-z0-9_-]{0,63})([?#].*)?$/.exec(decoded);
      if (!match) return value;
      const mapped = pageId(match[2]);
      return mapped === match[2] ? value : `${match[1]}${mapped}${match[3] ?? ''}`;
    },
  };
}

const referenceParser = new Marked({ gfm: true, async: false, extensions: [...mathSyntax, {
  name: 'wikiReference', level: 'inline', start: source => source.indexOf('[['),
  tokenizer(source) {
    const match = /^\[\[([^\[\]\r\n]+)\]\]/.exec(source);
    if (!match) return;
    const separator = match[1].indexOf('|');
    const rawTarget = separator < 0 ? match[1] : match[1].slice(0, separator);
    const target = rawTarget.trim();
    if (!target) return;
    return { type: 'wikiReference', raw: match[0], target, targetStart: 2 + rawTarget.indexOf(target), hasLabel: separator >= 0 };
  },
}] });

/** Preserve source positions while Markdown expands tabs and normalizes CRLF. */
function normalizeSource(source) {
  let normalized = '';
  const positions = [];
  let column = 0;
  for (let index = 0; index < source.length; index++) {
    if (source[index] === '\t') {
      const width = 4 - column % 4;
      normalized += ' '.repeat(width);
      for (let space = 0; space < width; space++) positions.push(index);
      column += width;
    } else {
      positions.push(index);
      if (source[index] === '\r') { normalized += '\n'; if (source[index + 1] === '\n') index++; column = 0; }
      else { normalized += source[index]; column = source[index] === '\n' ? 0 : column + 1; }
    }
  }
  return { normalized, positions };
}

/** Children retain raw syntax but omit container prefixes (>, list indentation). */
function locateRaw(raw, parent, positions, from) {
  const exact = parent.indexOf(raw, from);
  if (exact >= 0) return { map: positions.slice(exact, exact + raw.length), end: exact + raw.length };
  const map = [];
  let cursor = from;
  for (const character of raw) {
    const found = parent.indexOf(character, cursor);
    if (found < 0) return null;
    // Keep UTF-16 offsets, as both token.raw and the source use string offsets.
    for (let unit = 0; unit < character.length; unit++) map.push(positions[found + unit]);
    cursor = found + character.length;
  }
  return { map, end: cursor };
}

function destinationRange(token) {
  const raw = token.raw;
  let start;
  if (token.type === 'def') {
    const prefix = /^ {0,3}\[(?:\\.|[^\]])+\]:\s*/.exec(raw);
    if (!prefix) return null;
    start = prefix[0].length;
  } else {
    let depth = 0, end = -1;
    for (let index = 0; index < raw.length; index++) {
      if (raw[index] === '\\') { index++; continue; }
      if (raw[index] === '`') {
        let length = 1;
        while (raw[index + length] === '`') length++;
        const close = raw.indexOf('`'.repeat(length), index + length);
        if (close >= 0) { index = close + length - 1; continue; }
      }
      if (raw[index] === '[') depth++;
      if (raw[index] === ']' && --depth === 0) { end = index; break; }
    }
    if (end < 0 || raw[end + 1] !== '(') return null; // Reference links change their definition.
    start = end + 2;
    while (/\s/.test(raw[start] ?? '') && start < raw.length) start++;
  }
  const angle = raw[start] === '<';
  if (angle) start++;
  let end = start, depth = 0;
  while (end < raw.length) {
    const character = raw[end];
    if (character === '\\' && end + 1 < raw.length) { end += 2; continue; }
    if (angle ? character === '>' : /\s/.test(character) || character === ')' && depth === 0) break;
    if (character === '(') depth++;
    if (character === ')') depth--;
    end++;
  }
  return { start, end };
}

function remapMarkdown(source, refs, current, warnings) {
  const { normalized, positions } = normalizeSource(source);
  const tokens = referenceParser.lexer(normalized);
  const edits = [];
  const edit = (raw, map, start, end, replacement) => {
    const first = map[start], last = map[end - 1];
    if (first === undefined || last === undefined || source.slice(first, last + 1) !== raw.slice(start, end)) {
      warnings.add('某个 Markdown 引用的源位置无法安全对应，已保留原文，请核对该链接。');
      return;
    }
    edits.push({ start: first, end: last + 1, replacement });
  };
  function visit(token, map) {
    if (token.type === 'wikiReference') {
      const mapped = refs.wiki(token.target);
      if (mapped.value !== token.target) edit(token.raw, map, token.targetStart, token.targetStart + token.target.length,
        `${mapped.value}${mapped.label && !token.hasLabel ? `|${token.target}` : ''}`);
      return;
    }
    if (token.type === 'image') { mediaWarning(token.href, current, warnings); return; }
    if (token.type === 'code' || token.type === 'codespan' || token.type === 'html' || token.type === 'escape') return;
    if (token.type === 'link' || token.type === 'def') {
      mediaWarning(token.href, current, warnings);
      const href = refs.href(token.href);
      const range = href === token.href ? null : destinationRange(token);
      if (range) edit(token.raw, map, range.start, range.end, href);
      return; // Wiki syntax in an existing link label is literal in the reader.
    }
    const children = token.type === 'table'
      ? [...token.header.flatMap(cell => cell.tokens), ...token.rows.flatMap(row => row.flatMap(cell => cell.tokens))]
      : token.items ?? token.tokens ?? [];
    walk(children, token.raw, map);
  }
  function walk(children, raw, map) {
    let cursor = 0;
    for (const child of children) {
      if (typeof child.raw !== 'string' || !child.raw) continue;
      const found = locateRaw(child.raw, raw, map, cursor);
      if (!found) {
        warnings.add('一段 Markdown 的嵌套源位置无法安全对应，已保留原文，请核对内部引用。');
        continue;
      }
      visit(child, found.map); cursor = found.end;
    }
  }
  walk(tokens, normalized, positions);
  let output = source, boundary = source.length;
  for (const item of edits.sort((a, b) => b.start - a.start)) {
    if (item.end > boundary) continue;
    output = output.slice(0, item.start) + item.replacement + output.slice(item.end);
    boundary = item.start;
  }
  return output;
}

function remapWorkbookViews(workbook, mapId) {
  if (externalWorkbookViews(workbook).next().done) return workbook;
  const next = structuredClone(workbook);
  for (const item of externalWorkbookViews(next)) item.resourceId = mapId(item.resourceId);
  return next;
}

function remapBlocks(page, refs, current, warnings) {
  if (['spreadsheet','smartTable','board'].includes(page.kind)) page.resourceId = refs.resourceId(page.resourceId);
  if (page.kind === 'graph') page.docId = refs.docId(page.docId);
  for (const block of page.blocks) {
    if (block.workbook && !block.resourceId) block.workbook = remapWorkbookViews(block.workbook, refs.resourceId);
    if (block.smartTable && !block.resourceId) block.smartTable = refs.smartTable(block.smartTable);
    if (block.pageId) block.pageId = refs.pageId(block.pageId);
    if (block.docId) block.docId = refs.docId(block.docId);
    if (block.resourceId) {
      block.resourceId = refs.resourceId(block.resourceId);
      // Canonical data is already added once before page/home references.
      for (const key of RESOURCE_PAYLOAD_FIELDS[block.type] || []) delete block[key];
    }
    mediaWarning(block.url, current, warnings);
    if (block.type === 'markdown' || block.type === 'callout') block.content = remapMarkdown(block.content, refs, current, warnings);
  }
}

function remapHome(home, refs, current, warnings, moduleMap, blockMap) {
  return {
    ...home,
    modules: home.modules.map(item => {
      const module = { ...item, id: moduleMap.get(item.id), pageId: refs.pageId(item.pageId), pageIds: item.pageIds.map(id => refs.pageId(id)) };
      if (item.type === 'content') {
        module.block = { ...item.block, id: blockMap.get(item.id) };
        remapBlocks({ blocks: [module.block] }, refs, current, warnings);
      }
      return module;
    }),
  };
}

function topTokens(source) {
  let cursor = 0;
  return plainParser.lexer(source).map(token => {
    const start = source.indexOf(token.raw, cursor);
    if (start < 0) throw new Error('无法定位 Markdown 原文，导入已取消。');
    cursor = start + token.raw.length;
    return { token, start, end: cursor };
  });
}

function exportedText(value) {
  return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/[\\`*_[\]{}()#+.!|~-]/g, '\\$&').replace(/[\r\n]+/g, ' ');
}

function validateMetadata(kind, value, current, warnings) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('元数据必须是对象');
  if (kind === 'source') {
    const key = ['spreadsheet','smartTable','board','extension'].includes(value.kind) ? 'resource' : value.kind === 'graph' ? 'document' : null;
    if (!key || Object.keys(value).some(name => !['kind', key].includes(name)) || !value[key] || typeof value[key] !== 'object' || Array.isArray(value[key])) throw new Error('页面资料快照不合法');
    if (value.kind !== 'extension') return value;
    const resource = normalizeResource(value.resource);
    if (resource.type !== 'extension') throw new Error('扩展资料快照类型不匹配');
    return {kind:'extension', resource};
  }
  const allowed = kind === 'page' ? PAGE_KEYS : value.type === 'extension' ? EXTENSION_BLOCK_KEYS : BLOCK_KEYS;
  if (Object.keys(value).some(key => !allowed.has(key))) warnings.add(`已忽略 ${kind === 'page' ? '页面' : '内容块'}元数据中的未知字段。`);
  value = Object.fromEntries(Object.entries(value).filter(([key]) => allowed.has(key)));
  if (kind === 'page' && value.parentId !== undefined && value.parentId !== null && !ID.test(value.parentId)) throw new Error('上级页面 ID 不合法');
  const typed = {};
  if (kind === 'page') {
    if (value.kind !== undefined && !['document', 'spreadsheet', 'smartTable', 'board', 'graph'].includes(value.kind)) throw new Error('页面类型不受支持');
    const sourceKey = ['spreadsheet','smartTable','board'].includes(value.kind) ? 'resourceId' : value.kind === 'graph' ? 'docId' : null;
    for (const key of ['resourceId', 'docId']) {
      if (key === sourceKey) {
        if (typeof value[key] !== 'string' || !ID.test(value[key])) throw new Error('页面资料 ID 不合法');
        typed[key] = value[key];
      } else if (value[key] !== undefined) throw new Error('页面资料与类型不一致');
    }
    if (value.kind !== undefined) typed.kind = value.kind;
  }
  // The standalone source is validated as part of its atomic import below.
  const {kind: pageKind, resourceId: pageResourceId, docId: pageDocId, ...metadata} = value;
  if (kind === 'block' && value.type === 'extension') {
    if (typeof pageResourceId !== 'string' || !ID.test(pageResourceId) || value.unconfigured) throw new Error('扩展内容块的资料 ID 无效');
    const candidate = createPage('元数据验证', {blocks:[createBlock('markdown', metadata)]});
    const block = validateProject({...current,pages:[candidate]}).pages[0].blocks[0];
    return {...block,type:'extension',resourceId:pageResourceId};
  }
  const candidate = kind === 'page'
    ? createPage(value.title ?? '未命名页面', { ...metadata, parentId: null, blocks: [] })
    : createPage('元数据验证', { blocks: [createBlock(value.type, value)] });
  const clean = validateProject({ ...current, pages: [candidate] }).pages[0];
  return kind === 'page' ? { ...clean, ...typed, parentId: value.parentId ?? null } : clean.blocks[0];
}

function metadataLines(source, tokens) {
  const literal = [];
  function visit(token, map) {
    if (token.type === 'code' || token.type === 'codespan') {
      literal.push([map[0], map[map.length - 1] + 1]); return;
    }
    let cursor = 0;
    for (const child of token.items ?? token.tokens ?? []) {
      if (!child.raw) continue;
      const found = locateRaw(child.raw, token.raw, map, cursor);
      if (found) { visit(child, found.map); cursor = found.end; }
    }
  }
  for (const entry of tokens) {
    if (entry.token.type === 'code' || entry.token.type === 'displayMath') literal.push([entry.start, entry.end]);
    else if (entry.token.raw.includes('`')) visit(entry.token, Array.from({ length: entry.token.raw.length }, (_, index) => entry.start + index));
  }
  const result = [];
  let fence = null;
  for (const match of source.matchAll(/[^\n]*(?:\n|$)/g)) {
    if (!match[0]) continue;
    const raw = match[0].replace(/\n$/, ''), start = match.index;
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(raw);
    if (fence) {
      if (marker && marker[1][0] === fence.character && marker[1].length >= fence.length && !marker[2].trim()) fence = null;
      continue;
    }
    if (marker && (marker[1][0] !== '`' || !marker[2].includes('`'))) {
      fence = { character: marker[1][0], length: marker[1].length }; continue;
    }
    if (literal.some(([from, to]) => start >= from && start < to)) continue;
    if (/^ {0,3}<!--\s*linkweave:[^\n]*-->[ \t]*$/i.test(raw)) result.push({ start, end: start + raw.length, token: { type: 'html', raw } });
  }
  return result;
}

function metadataEvents(source, tokens, current, warnings, recoverBoundaries = true) {
  const events = [];
  let pageMetadata = null;
  for (const entry of tokens) {
    if (entry.token.type !== 'html' || !/^\s*<!--\s*linkweave:/i.test(entry.token.raw)) continue;
    const match = /^\s*<!--\s*linkweave:(page|block|source)\s+([\s\S]*?)\s*-->\s*$/i.exec(entry.token.raw);
    if (!match) {
      warnings.add('未知或格式错误的 LinkWeave 元数据已保留为普通 Markdown 原文。');
      events.push({ ...entry, kind: 'invalid' }); continue;
    }
    const kind = match[1].toLowerCase();
    try {
      const metadata = validateMetadata(kind, JSON.parse(match[2]), current, warnings);
      if (kind === 'page' && pageMetadata) throw new Error('重复页面元数据');
      if (kind === 'page') pageMetadata = metadata;
      events.push({ ...entry, kind, metadata });
    } catch (error) {
      warnings.add(`无法采用 ${kind} 元数据，已保留原文：${String(error.message).slice(0, 180)}`);
      events.push({ ...entry, kind: 'invalid' });
    }
  }
  // In a known export, inert unclosed HTML must not swallow later block markers.
  // Code spans and all fenced examples still keep their markers as literal text.
  if (recoverBoundaries && pageMetadata) {
    const starts = new Set(events.map(event => event.start));
    const extra = metadataLines(source, tokens).filter(entry => !starts.has(entry.start));
    if (extra.length) return metadataEvents(source, [...tokens, ...extra].sort((a, b) => a.start - b.start), current, warnings, false);
  }
  return { events, pageMetadata };
}

function isMermaid(entry) {
  return entry.token.type === 'code' && /^mermaid\s*$/i.test(entry.token.lang ?? '') && extractMermaidBlocks(entry.token.raw).length === 1;
}

// Match declarations, not words in prose, filenames, list items or code samples.
const mermaidKinds='sequenceDiagram classDiagram stateDiagram stateDiagram-v2 erDiagram gantt pie journey mindmap timeline gitGraph quadrantChart requirementDiagram C4Context C4Container C4Component C4Dynamic C4Deployment xychart-beta block-beta packet-beta architecture-beta sankey-beta kanban treemap-beta'.split(' ');
function declaredDiagram(source){
  const first=source.trimStart().split('\n',1)[0].trim();
  return /^(?:flowchart|graph)\s+(?:LR|RL|TB|BT|TD)(?:\s*(?:;|$)|\s+\S+\s*[-=.]+>)/.test(first)
    || (mermaidKinds.includes(first)&&source.trim().includes('\n'))
    || /^pie\s+(?:showData\b|title\s+)/.test(first);
}
function fencedDiagram({token}){
  if(token.type!=='code'||!token.text.trim())return;
  const opening=/^ {0,3}(`{3,}|~{3,})/.exec(token.raw);
  const closing=/\n {0,3}(`{3,}|~{3,})[ \t]*\n*$/.exec(token.raw);
  if(!opening||!closing||!closing[1].startsWith(opening[1]))return;
  const label=(token.lang||'').trim().toLowerCase();
  if(['mermaid','mmd','diagram','{mermaid}','{.mermaid}'].includes(label))return token.text;
  const kind=mermaidKinds.find(value=>value.toLowerCase()===label);
  const flow=/^(?:graph|flowchart)(?:\s+(lr|rl|tb|bt|td))?$/.exec(label);
  if(!kind&&!flow)return;
  if(declaredDiagram(token.text))return token.text;
  return (kind||'flowchart '+(flow[1]||'TD').toUpperCase())+'\n'+token.text;
}

function remapDiagramRouters(document,mapDocument){
  return {...document,graph:{...document.graph,nodes:document.graph.nodes.map(node=>node.nameRouter?.docId
    ? {...node,nameRouter:{...node.nameRouter,docId:mapDocument(node.nameRouter.docId)}}
    : node)}};
}

function diagramFactory(title, fresh, warnings, layoutGeneratedGraphs) {
  const documents = [], docMap = new Map(), byOld = new Map();
  return {
    documents, docMap,
    create(source, oldId = '', caption = '') {
      const prior = oldId ? byOld.get(oldId) : null;
      if (prior && prior.source === source) return prior.document.id;
      if (prior) warnings.add(`图表引用 ${oldId} 的多个内容不同，已分别导入，避免覆盖任一版本。`);
      const parsed = parseMermaid(source);
      if(layoutGeneratedGraphs&&parsed.graph&&!parsed.hasLayout)
        parsed.graph=prepareGeneratedGraph(parsed.graph,null,{full:true}).graph;
      const document = {
        id: fresh('doc'), name: (caption || `${title} · 图表 ${documents.length + 1}`).slice(0, 120),
        mode: parsed.graph ? 'graph' : 'text', source: parsed.graph ? '' : source, graph: parsed.graph ?? emptyGraph(),
      };
      if (!parsed.graph) warnings.add(`图表“${document.name}”以完整源码模式保留，未转换为可视编辑图形。`);
      for (const message of parsed.warnings ?? []) warnings.add(`图表“${document.name}”：${message}`);
      documents.push(document);
      if (oldId && !prior) { docMap.set(oldId, document.id); byOld.set(oldId, { source, document }); }
      return document.id;
    },
  };
}

function importPlain(source, blocks, fresh, diagrams) {
  let cursor = 0;
  const addText = value => { const content = value.replace(/^\n+|\n+$/g, ''); if (content.trim()) blocks.push(createBlock('markdown', { id: fresh('block'), content })); };
  for (const entry of topTokens(source)) {
    if (!isMermaid(entry)) continue;
    addText(source.slice(cursor, entry.start));
    blocks.push(createBlock('diagram', { id: fresh('block'), docId: diagrams.create(entry.token.text) }));
    cursor = entry.end;
  }
  addText(source.slice(cursor));
}

function importAnnotated(metadata, body, fresh, diagrams, warnings) {
  const block = createBlock(metadata.type, { ...metadata, id: fresh('block') });
  if (metadata.caption && metadata.type !== 'video') {
    const caption = `_${exportedText(metadata.caption)}_`;
    const suffix = `\n\n${caption}`;
    if (block.unconfigured && body === caption) body = '';
    if (body.endsWith(suffix)) body = body.slice(0, -suffix.length);
  }
  if(block.unconfigured&&body.trim()==='')return block;
  const tokens = topTokens(body).filter(entry => entry.token.type !== 'space');
  const token = tokens[0]?.token;
  const only = tokens.length === 1;
  switch (block.type) {
    case 'markdown': block.content = body; break;
    case 'heading':
      if (!only || token.type !== 'heading') throw new Error('标题块正文不是 Markdown 标题');
      block.content = renderMarkdown(token.raw).headings[0].text;
      block.level = token.depth === 3 ? 3 : 2;
      break;
    case 'callout':
      if (!only || token.type !== 'blockquote') throw new Error('提示块正文不是引用');
      block.content = token.text.replace(/^\[![A-Z]+\]\r?\n/, '');
      break;
    case 'image':
    case 'pdf':
    case 'model':
    case 'video': {
      const media = token?.type === 'paragraph' && token.tokens?.length === 1 ? token.tokens[0] : null;
      const expected = block.type === 'image' ? 'image' : 'link';
      if (only && media?.type === expected) {
        const url = safeUrl(media.href, { image: true });
        if (!url) throw new Error('媒体地址不安全或不受支持');
        block.url = url;
      } else if (body && !/^> (?:图片|视频|PDF |模型)不可用：/.test(body)) throw new Error('媒体块包含无法对应的额外正文');
      break;
    }
    case 'diagram':
      if (only && isMermaid(tokens[0])) block.docId = diagrams.create(token.text, metadata.docId, metadata.caption);
      else if (metadata.docId && /^> 图表不存在：/.test(body)) block.docId = metadata.docId;
      else throw new Error('图表块没有独立、闭合的 Mermaid 代码围栏');
      break;
    case 'spreadsheet': case 'smartTable':
      if(body.trim()!==markdownPreview({...block,caption:''},{}).trim())throw new Error('表格预览与旧版快照不同');
      break;
    case 'extension': break;
    case 'webgl':
      if(!only||token?.type!=='code'||token.lang!=='wenshu-webgl')throw new Error('渲染预览缺少 wenshu-webgl 代码块');
      block.content=token.text;break;
    case 'plot':
      if(!only||token?.type!=='code'||token.lang!=='wenshu-plot')throw new Error('公式绘图缺少 wenshu-plot 代码块');
      block.plot=JSON.parse(token.text);break;
    case 'pageLink': {
      const link = only && token?.type === 'paragraph' && token.tokens?.length === 1 ? token.tokens[0] : null;
      const target = link?.type === 'link' ? /^#\/page\/([A-Za-z_][A-Za-z0-9_-]{0,63})$/.exec(link.href) : null;
      if (target) {
        block.pageId = target[1];
        block.content = renderMarkdown(`# ${link.text}`).headings[0].text;
      } else if (metadata.pageId && /^> /.test(body)) block.content = body.slice(2).replace(/（(?:已归档|页面不存在)：.*）$/, '');
      else throw new Error('页面链接块没有可识别的内部目标');
      break;
    }
    case 'divider': if (body && (!only || token.type !== 'hr')) throw new Error('分隔块包含额外正文'); break;
    case 'code':
      if (!only || token.type !== 'code') throw new Error('代码块没有独立代码围栏');
      block.content = token.text;
      block.language = (token.lang ?? metadata.language).slice(0, 40);
      break;
    default: throw new Error('未知内容块类型');
  }
  return block;
}

function prepareTypedPageSourceImport(current, target, resource, warnings) {
  const canonical = current.resources?.find(item => item.id === target.resourceId);
  if (!canonical || resource.type !== target.kind || canonical.type !== target.kind)
    throw new Error('导入文件与当前页面的表格类型不匹配。');
  const payload = target.kind === 'smartTable' ? 'smartTable' : 'workbook';
  const ops = [
    {kind: 'page:update', pageId: target.id, patch: {}, expected: {}},
    {kind: 'resource:update', resourceId: canonical.id, patch: {[payload]: resource[payload]}, expected: {[payload]: canonical[payload]}},
  ];
  applyOperations(current, ops);
  return {ops, warnings, tableCount: resource[payload].tables?.length ?? resource[payload].sheets.length};
}

// A concurrent rename cancels the entire import.
function pageTitlePlan(current,target,suggestedTitle,replaceTitle,plan){
  if(!target)return plan;
  const title=suggestedTitle?.trim();
  if(!replaceTitle)return {...plan,suggestedTitle:title};
  if(!title || title.length>LIMITS.pageTitle)throw new Error('页面标题必须为 1 到 160 个字符。');
  if(!plan.ops.length && title===target.title)throw new Error('页面名未改变，文件没有可导入的正文。');
  const rename={kind:'page:update',pageId:target.id,expected:{title:target.title},patch:{title}};
  const ops=[rename,...plan.ops];
  if(ops[1]?.kind==='page:update' && !Object.keys(ops[1].patch).length)ops.splice(1,1);
  if(ops[1]?.kind==='resource:board-edit'){
    // Board deltas are exclusive. A guarded full update can be committed atomically with a rename.
    const boardOf=project=>project.resources.find(r=>r.id===target.resourceId).board;
    ops[1]={kind:'resource:update',resourceId:target.resourceId,expected:{board:boardOf(current)},
      patch:{board:boardOf(applyOperations(current,plan.ops))}};
  }
  const page=applyOperations(current,ops).pages.find(item=>item.id===target.id);
  return {...plan,ops,page,...(plan.pages?{pages:[page]}:{}),suggestedTitle:title,titleOnly:!plan.ops.length};
}

/** Prepare a Markdown article, or import its content into an existing page. */
export function importMarkdown(input, filename = '未命名页面.md', currentProject, {targetPageId,replaceTitle=false,layoutGeneratedGraphs=false} = {}) {
  if (typeof input !== 'string') throw new Error('Markdown 导入内容必须是文本');
  if (new TextEncoder().encode(input).byteLength > LIMITS.projectBytes) throw new Error('Markdown 文件不能超过 8 MB');
  const current = validateProject(currentProject);
  const target = targetPageId === undefined ? null : current.pages.find(page => page.id === targetPageId && !page.archived);
  if (targetPageId !== undefined && (!target || target.kind === 'graph')) throw new Error('目标页面已删除、归档或改变类型。');
  const source = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if(typeof replaceTitle!=='boolean'||(replaceTitle&&!target))throw new Error('替换页面名需要指定目标页面。');
  if(isTransfer(source))return prepareMarkdownTransfer([source],current,target,replaceTitle);

  const warnings = warningList(), tokens = topTokens(source);
  const { events, pageMetadata } = metadataEvents(source, tokens, current, warnings);
  const firstHeading = tokens.find(entry => entry.token.type === 'heading' && entry.token.depth === 1);
  const heading = (!target || pageMetadata || replaceTitle) ? firstHeading : null;
  const fallbackTitle = String(filename).split(/[\\/]/).pop().replace(/\.(?:md|markdown|txt)$/i, '').trim() || '未命名页面';
  const suggestedTitle = (firstHeading && renderMarkdown(firstHeading.token.raw).headings[0]?.text.trim()) || pageMetadata?.title || fallbackTitle;
  const title = target && !replaceTitle && !pageMetadata ? target.title : suggestedTitle;
  const finish = plan => pageTitlePlan(current,target,suggestedTitle,replaceTitle,plan);
  if (title.length > LIMITS.pageTitle) throw new Error('页面标题超过 160 个字符，请缩短首个一级标题或文件名后重试');
  const fresh = allocateIds(current, [pageMetadata?.id, ...events.flatMap(event => [event.metadata?.id,event.metadata?.resource?.id])].filter(Boolean));
  const page = createPage(title, { ...(pageMetadata ?? {}), id: target?.id ?? fresh('page'), title, parentId: null, blocks: [] });
  if (pageMetadata?.parentId && !target) warnings.add('单页 Markdown 不包含上级页面，导入页面已放到项目根目录。');
  if (['spreadsheet','smartTable','board','graph'].includes(page.kind)) {
    if (target && target.kind !== page.kind) throw new Error('这是专用页面的 Markdown，请在相应类型的页面导入。');
    const snapshots = events.filter(event => event.kind === 'source');
    if (snapshots.length !== 1 || events.some(event => !['page', 'source'].includes(event.kind))) throw new Error('专用页面需要一个有效的资料快照，导入已取消');
    const marker=events[0];
    if(marker.kind!=='page' || (heading && (heading.end>marker.start || source.slice(0,heading.start).trim())) ||
      source.slice(heading?.end??0,marker.start).trim()!==exportedText(pageMetadata.summary).trim() ||
      source.slice(marker.end,snapshots[0].start).trim()){
      throw new Error('旧版页面的摘要或正文与快照不同，未覆盖外部修改。请将修改部分单独保存为普通 Markdown 导入。');
    }
    const snapshot = snapshots[0].metadata;
    if (snapshot.kind !== page.kind) throw new Error('页面与资料快照类型不一致');
    const documents = [], resources = [];
    const body=source.slice(snapshots[0].end).trim();
    if(page.kind==='board'){
      if(snapshot.resource.id!==page.resourceId || snapshot.resource.type!=='visualBoard' || body)
        throw new Error('旧版白板快照与页面不一致。');
      const resource={...normalizeResource(snapshot.resource),id:fresh('resource')};
      if(resource.board.elements.some(e=>e.kind==='media'))warnings.add('白板快照不包含媒体原件，请使用工程 ZIP 迁移。');
      if(target)return finish(appendBoard(current,target,resource.board.elements,warnings.values()));
      page.resourceId=resource.id;resources.push(resource);
    }else if (['spreadsheet','smartTable'].includes(page.kind)) {
      if (snapshot.resource.id !== page.resourceId || snapshot.resource.type !== page.kind) throw new Error('表格页面的资料快照不匹配');
      const resource = {...normalizeResource(snapshot.resource), id: fresh('resource')};
      if(body!==markdownPreview(resource,{}).trim())throw new Error('表格预览与旧版快照不同，未覆盖外部修改。');
      if (resource.type === 'smartTable') {
        resource.smartTable = rewriteImportedSmartRelationSources(normalizeSmartDocument(resource.smartTable), { onWarning: warnings.add });
      }
      if (target) return finish(prepareTypedPageSourceImport(current, target, resource, warnings.values()));
      page.resourceId = resource.id; resources.push(resource);
    } else {
      if (snapshot.document.id !== page.docId) throw new Error('关系图页面的资料快照不匹配');
      const document = {...snapshot.document, id: fresh('doc')};
      const validated=validateProject({...current,documents:[document],pages:[]}).documents[0];
      if(body!==markdownPreview({type:'diagram',docId:validated.id},{documents:[validated]}).trim())
        throw new Error('图表预览与旧版快照不同，未覆盖外部修改。');
      page.docId = document.id; documents.push(document);
    }
    const ops = [...resources.map(resource => ({kind: 'resource:add', resource})), ...documents.map(document => ({kind: 'doc:add', document})), {kind: 'page:add', page}];
    const preview = applyOperations(current, ops);
    return {page: preview.pages.find(item => item.id === page.id), documents, resources, ops, warnings: warnings.values()};
  }
  const plainBody = heading ? source.slice(0,heading.start) + source.slice(heading.end) : source;
  if(replaceTitle && !events.length && heading && !plainBody.trim())return finish({ops:[],warnings:[]});
  if (target?.kind && target.kind !== 'document') {
    if(events.length)throw new Error('请选择用对应表格页面导出的 Markdown，或直接导入表格文件。');
    if(target.kind==='board')return finish(appendBoard(current,target,markdownNotes(plainBody),[]));
    return finish(markdownTable(current,target,plainBody,tokens.filter(t=>t!==heading),warnings));
  }
  const diagrams = diagramFactory(title, fresh, warnings, layoutGeneratedGraphs);
  const extensionSnapshots = new Map();
  for (const event of events) {
    if (event.kind !== 'source' || event.metadata.kind !== 'extension') continue;
    const resource = event.metadata.resource;
    if (extensionSnapshots.has(resource.id)) throw new Error('扩展资料快照重复，导入已取消');
    extensionSnapshots.set(resource.id,resource);
  }
  const withoutHeading = (start, end) => {
    if (!heading || heading.start < start || heading.end > end) return source.slice(start, end);
    return source.slice(start, heading.start) + source.slice(heading.end, end);
  };
  if (!events.length) importExternalMarkdown(plainBody, page.blocks, fresh, diagrams, {topTokens,fencedDiagram,declaredDiagram});
  else {
    let preamble = withoutHeading(0, events[0].start).replace(/^\n+|\n+$/g, '');
    if (pageMetadata?.summary && preamble === exportedText(pageMetadata.summary)) preamble = '';
    importPlain(preamble, page.blocks, fresh, diagrams);
    for (let index = 0; index < events.length; index++) {
      const event = events[index], last = index === events.length - 1;
      let body = withoutHeading(event.end, last ? source.length : events[index + 1].start);
      body = body.replace(/^\n\n/, '').replace(last ? /\n$/ : /\n\n$/, '');
      if (event.kind === 'page') { if (body.trim()) importPlain(body, page.blocks, fresh, diagrams); continue; }
      if (event.kind === 'source' && event.metadata.kind === 'extension') { if (body.trim()) importPlain(body, page.blocks, fresh, diagrams); continue; }
      if (event.kind === 'invalid' || event.kind === 'source') { importPlain(`${event.token.raw}\n\n${body}`, page.blocks, fresh, diagrams); continue; }
      try { page.blocks.push(importAnnotated(event.metadata, body, fresh, diagrams, warnings)); }
      catch (error) {
        warnings.add(`内容块 ${event.metadata.id} 已保留为普通 Markdown：${error.message}`);
        importPlain(`${event.token.raw}\n\n${body}`, page.blocks, fresh, diagrams);
      }
    }
  }
  const sourceId = pageMetadata?.id ?? page.id;
  const sourcePages = [{ ...(pageMetadata ?? page), id: sourceId, title: page.title }];
  const pageMap = new Map([[sourceId, page.id]]);
  const resources = [], resourceMap = new Map();
  for (const block of page.blocks) {
    if (block.type !== 'extension' || resourceMap.has(block.resourceId)) continue;
    const snapshot = extensionSnapshots.get(block.resourceId);
    if (!snapshot) throw new Error('内容块缺少扩展资料快照，导入已取消');
    const resource = {...snapshot,id:fresh('resource')};
    resourceMap.set(snapshot.id,resource.id);
    resources.push(resource);
    if (resource.extension.assetIds.length) warnings.add('单页 Markdown 不包含扩展资料的附件原件。可使用完整工程 ZIP 转移附件。');
  }
  const resourceRoutes = new Map([...resourceMap].map(([id,mapped])=>[`resource:${id}`,`resource:${mapped}`]));
  const refs = references(sourcePages, pageMap, diagrams.docMap, current, fresh, warnings, resourceMap, resourceRoutes);
  remapBlocks(page, refs, current, warnings);
  const documents=diagrams.documents.map(document=>remapDiagramRouters(document,id=>diagrams.docMap.get(id)??id));
  if (target && !page.blocks.length) throw new Error('文件没有可导入的正文。');
  const ops = [
    ...documents.map(document => ({kind: 'doc:add', document})),
    ...resources.map(resource => ({kind: 'resource:add', resource})),
    ...(target ? page.blocks.map(block => ({kind: 'block:add', pageId: target.id, block})) : [{kind: 'page:add', page}]),
  ];
  const preview = applyOperations(current, ops);
  return finish({ page: preview.pages.find(item => item.id === page.id), documents, resources, ops, warnings: warnings.values(), blockCount: page.blocks.length });
}

export async function pageImportText(file) {
  if (file.size > LIMITS.projectBytes) throw new Error('文本文件不能超过 8 MiB。');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const encoding = bytes[0] === 0xFF && bytes[1] === 0xFE ? 'utf-16le'
    : bytes[0] === 0xFE && bytes[1] === 0xFF ? 'utf-16be' : 'utf-8';
  let text;
  try { text = new TextDecoder(encoding, {fatal: true}).decode(bytes); }
  catch { throw new Error('无法读取文件编码，请将文本另存为 UTF-8 后再导入。'); }
  if (text.includes('\0')) throw new Error('文本含有无效字符，请检查文件格式。');
  return text;
}

async function importPageWorkbook(file, kind, warnings) {
  const {importSpreadsheet} = await import('./spreadsheet-io.js');
  const {workbook, warnings: workbookWarnings} = await importSpreadsheet(file);
  for (const warning of workbookWarnings) warnings.add(typeof warning === 'string' ? warning : warning.message);
  const name = file.name.replace(/\.[^.]+$/, '').trim().slice(0, 120) || '导入的表格';
  return tableResource(workbook,kind,name,warnings);
}
function tableResource(workbook,kind,name,warnings){
  if (kind !== 'smartTable') return createResource('spreadsheet', {name, workbook});
  const tables = workbook.sheets.map(sheet => {
    const {document, warnings: conversionWarnings} = convertWorkbookToSmartDocument(workbook, {sheetId: sheet.id});
    conversionWarnings.forEach(warnings.add);
    return {...document.tables[0], id: makeId('table')};
  });
  warnings.add('工作表首行作为字段名，后续行作为记录；公式将导入计算结果。');
  return createResource('smartTable', {name, smartTable: {version: 1, activeTableId: tables[0].id, tables}});
}

export async function prepareWorkbookFileImport(file) {
  const warnings = warningList();
  const resource = await importPageWorkbook(file, 'spreadsheet', warnings);
  return {resource, warnings: warnings.values()};
}

export function prepareWorkbookImportPlacement(project, resource, {target, pageId = ''}) {
  if (resource.type !== 'spreadsheet') throw new Error('请选择电子表格资料。');
  const operations = [{kind: 'resource:add', resource}];
  if (target === 'resource') return {operations, pageId: ''};
  if (target === 'new') {
    const withSource = {...project, resources: [...(project.resources || []), resource]};
    const planned = createTypedPageOperations('spreadsheet', resource.name, {resourceId: resource.id, icon: '📊'}, withSource);
    return {operations: [...operations, ...planned.operations], pageId: planned.page.id};
  }
  if (target !== 'current') throw new Error('请选择保存位置。');
  const page = project.pages.find(item => item.id === pageId && !item.archived);
  if (!page || page.kind && page.kind !== 'document') throw new Error('目标正文页面已不存在、归档或改变类型。');
  const block = resourceReferenceBlock(resource);
  operations.push(...buildPlacementOperations(page, block, planBlockPlacement(page, {position: 'append'})));
  return {operations, pageId};
}

/** Read a chosen file without writing to the target or changing its editing state. */
export async function preparePageFileImport(file, project, pageId, {replaceTitle=false}={}) {
  const target = project.pages.find(page => page.id === pageId && !page.archived);
  if (!target || target.kind === 'graph') throw new Error('目标页面已删除、归档或改变类型。');
  const kind = target.kind ?? 'document';
  const extension = /\.[^.]+$/.exec(file.name)?.[0].toLowerCase();
  if (!pageImportAccept(kind).split(',').includes(extension)) throw new Error('请选择支持的文件格式。');
  if ([...markdownPageTypes.split(','), '.txt'].includes(extension))
    return importMarkdown(await pageImportText(file), file.name, project, {targetPageId: target.id,replaceTitle});
  const warnings = warningList();
  const resource = extension === '.json'
    ? parseStandaloneResourceFile(file.name, await pageImportText(file), {onWarning: warnings.add})
    : await importPageWorkbook(file, kind, warnings);
  if (!resource) throw new Error('此 JSON 不是受支持的络简资料文件。');
  if (kind !== 'document') return prepareTypedPageSourceImport(project, target, resource, warnings.values());
  const block = resourceReferenceBlock(resource);
  const ops = [{kind: 'resource:add', resource}, {kind: 'block:add', pageId: target.id, block}];
  applyOperations(project, ops);
  return {ops, warnings: warnings.values(), blockCount: 1};
}

/** Prepare an atomic append; validation and IDs are isolated from the live project. */
export function prepareProjectImport(input, currentProject) {
  const value = typeof input === 'string' ? JSON.parse(input) : input;
  const rawSource = value?.project ?? value;
  const source = validateProject(rawSource); // Validate the entire source before planning changes.
  if(source.pages.some(page=>page.vault))throw new Error('工程包含压缩文档。请用完整工程 ZIP 恢复归档及附件，或先取消归档后再合并 JSON。');
  const hasHome = Object.hasOwn(rawSource, 'home'); // Normalization supplies a default even when old JSON has no layout.
  const warnings=warningList();
  if (!boardAssetIds(source).next().done) warnings.add('项目 JSON 只保留白板媒体的引用。要同时恢复原件和缩略图，请导入完整工程 ZIP。');
  return prepareAppend(source, validateProject(currentProject),hasHome,warnings);
}

function prepareAppend(source,current,hasHome,warnings,target){
  const fresh = allocateIds(current, [...(source.resources || []).map(item => item.id), ...source.documents.map(item => item.id), ...source.pages.flatMap(item => [item.id, ...item.blocks.map(block => block.id)]), ...source.home.modules.flatMap(item => [item.id, ...(item.block ? [item.block.id] : [])])]);
  const pageMap = new Map(source.pages.map(item => [item.id, target?.id ?? fresh('page')]));
  const docMap = new Map(source.documents.map(item => [item.id, fresh('doc')]));
  const missingRouterDocs=new Map();
  const mapRouterDocument=id=>{
    if(docMap.has(id))return docMap.get(id);
    if(!missingRouterDocs.has(id)){
      missingRouterDocs.set(id,fresh('doc'));
      warnings.add('有别名的跳转图表不在导入文件中，请在图表中重新选择目标。');
    }
    return missingRouterDocs.get(id);
  };
  const documents = source.documents.map(item=>remapDiagramRouters({...item,id:docMap.get(item.id)},mapRouterDocument));
  const resourceMap = new Map((source.resources || []).map(item => [item.id, fresh('resource')]));
  // A floating view from a partial transfer must not silently target an
  // unrelated workbook in the destination with the same ID.
  const viewOwners=[...source.resources||[],...source.pages.flatMap(page=>page.blocks),
    ...(hasHome?source.home.modules.map(module=>module.block).filter(Boolean):[])];
  for(const item of viewOwners)for(const view of externalWorkbookViews(item.workbook)){
    if(!resourceMap.has(view.resourceId)){
      resourceMap.set(view.resourceId,fresh('missing_resource'));
      warnings.add('悬浮视图的来源表格未包含在文件中，请重新选择来源。');
    }
  }
  const smartResourceMap = new Map((source.resources || []).filter(item => item.type === 'smartTable')
    .map(item => [item.id, resourceMap.get(item.id)]));
  // Block IDs are scoped to their page or home module, so route keys include both.
  const pageBlockMap = new Map(source.pages.map(page => [page.id, new Map(page.blocks.map(block => [block.id, fresh('block')]))]));
  const homeModuleMap = new Map(source.home.modules.map(module => [module.id, fresh('home')]));
  const homeBlockMap = new Map(source.home.modules.filter(module => module.block).map(module => [module.id, fresh('block')]));
  const resourceRouteMap = new Map([
    ...[...resourceMap].map(([id, mapped]) => [`resource:${id}`, `resource:${mapped}`]),
    ...source.pages.flatMap(page => page.blocks.map(block => [`page:${page.id}:${block.id}`, `page:${pageMap.get(page.id)}:${pageBlockMap.get(page.id).get(block.id)}`])),
    ...source.home.modules.filter(module => module.block).map(module => [`home:${module.id}:${module.block.id}`, `home:${homeModuleMap.get(module.id)}:${homeBlockMap.get(module.id)}`]),
  ]);
  const resources = (source.resources || []).map(item => {
    const resource = { ...item, id: resourceMap.get(item.id) };
    if (item.workbook) resource.workbook = remapWorkbookViews(item.workbook, id => resourceMap.get(id) ?? id);
    if (item.smartTable) resource.smartTable = rewriteImportedSmartRelationSources(item.smartTable, {
      mapSourceId: id => id !== item.id ? smartResourceMap.get(id) : undefined, resourceRouteMap, onWarning: warnings.add,
    });
    return resource;
  });
  const refs = references(source.pages, pageMap, docMap, current, fresh, warnings, resourceMap, resourceRouteMap, smartResourceMap);
  const pages = source.pages.map(item => {
    const page = { ...item, id: pageMap.get(item.id), parentId: item.parentId === null ? null : pageMap.get(item.parentId), blocks: item.blocks.map(block => ({ ...block, id: pageBlockMap.get(item.id).get(block.id) })) };
    remapBlocks(page, refs, current, warnings);
    return page;
  });
  const byId = new Map(pages.map(item => [item.id, item]));
  const ordered = [], visited = new Set();
  function visit(page) {
    if (visited.has(page.id)) return;
    if (page.parentId) visit(byId.get(page.parentId));
    visited.add(page.id); ordered.push(page);
  }
  for (const page of pages) visit(page);
  for (const page of ordered) {
    if (page.parentId && byId.get(page.parentId).archived && !page.archived) {
      page.archived = true;
      warnings.add('导入文件包含归档父页面下的未归档子页面；子页面已保持归档，避免隐藏内容被意外启用。');
    }
  }
  const ops = [
    ...resources.map(resource => ({kind: 'resource:add', resource})),
    ...documents.map(document => ({ kind: 'doc:add', document })),
    ...(target ? ordered[0].blocks.map(block=>({kind:'block:add',pageId:target.id,block})) : [
      ...ordered.map(page => ({ kind: 'page:add', page: { ...page, archived: false } })),
      ...ordered.filter(page => page.archived && (!page.parentId || !byId.get(page.parentId).archived)).map(page => ({ kind: 'page:archive', pageId: page.id, archived: true })),
    ]),
  ];
  const preview = applyOperations(current, ops);
  const finalPages = new Map(preview.pages.map(item => [item.id, item]));
  const homeOperation = hasHome ? { kind: 'home:replace', home: remapHome(source.home, refs, current, warnings, homeModuleMap, homeBlockMap), expected: current.home } : undefined;
  if (homeOperation) applyOperations(current, [...ops, homeOperation]);
  return { ops, pages: pages.map(item => finalPages.get(item.id)), documents, resources, hasHome, homeOperation, warnings: warnings.values() };
}

function prepareMarkdownTransfer(inputs,current,target,replaceTitle=false){
  const warnings=warningList();
  const source=readTransfers(inputs,current,{
    warnings,exportedText,
    headingText:value=>renderMarkdown('# '+value).headings[0]?.text ?? value,
    readEditedBlock:(block,body)=>importAnnotated(block,body,()=>block.id,null,warnings),
  });
  const title=source.pages[0]?.title || source.resources[0]?.name || source.documents[0]?.name;
  const finish=plan=>pageTitlePlan(current,target,title,replaceTitle,plan);
  if(target){
    if(source.pages.length>1 || source.hasHome || source.documents.length+source.resources.length>1 && !source.pages.length)throw new Error('项目或多个页面请从工作空间一起导入。');
    const [page]=source.pages;
    if(target.kind && target.kind!=='document'){
      const [resource]=source.resources;
      if(source.resources.length!==1 || source.documents.length || (page && resource.id!==page.resourceId))
        throw new Error('导入文件与当前页面类型不匹配。');
      if(target.kind==='board' && resource.type==='visualBoard')
        return finish(replaceTitle && !resource.board.elements.length ? {ops:[],warnings:warnings.values()} : appendBoard(current,target,resource.board.elements,warnings.values()));
      if(resource.type==='spreadsheet'){
        const missing=new Map();
        resource.workbook=remapWorkbookViews(resource.workbook,id=>{
          if(id===resource.id)return target.resourceId;
          if(!missing.has(id))missing.set(id,makeId('missing_resource'));
          warnings.add('悬浮视图的来源表格未包含在文件中，请重新选择来源。');
          return missing.get(id);
        });
      }
      if(resource.type==='smartTable')
        resource.smartTable=rewriteImportedSmartRelationSources(resource.smartTable,{onWarning:warnings.add});
      return finish(prepareTypedPageSourceImport(current,target,resource,warnings.values()));
    }
    if(!page || page.resourceId){
      const [resource]=source.resources;
      if(resource?.type==='visualBoard')throw new Error('白板请从工作空间或白板页面导入。');
      const block=resource ? resourceReferenceBlock(resource) : createBlock('diagram',{docId:source.documents[0]?.id});
      source.pages=[createPage('导入内容',{id:page?.id,blocks:[block]})];
    }
    if(!source.pages[0].blocks.length && replaceTitle)return finish({ops:[],warnings:warnings.values()});
    if(!source.pages[0].blocks.length)throw new Error('文件没有可导入的正文。');
  }
  const plan=prepareAppend(source,current,source.hasHome && !target,warnings,target);
  return finish({...plan,page:plan.pages[0],blockCount:source.pages.reduce((n,p)=>n+p.blocks.length,0)});
}

/** One append plan. Never rebind IDs by guessing across unrelated projects. */
export function importMarkdownGroup(files,currentProject,{layoutGeneratedGraphs=false}={}){
  if(!Array.isArray(files)||!files.length||files.length>LIMITS.pages)throw new Error('请选择 1 到 500 个 Markdown 文件。');
  let bytes=0;
  const groups=new Map(),plain=[];
  for(const file of files){
    if(typeof file.text!=='string'||(bytes+=new TextEncoder().encode(file.text).length)>LIMITS.projectBytes)
      throw new Error('Markdown 文件合计不能超过 8 MiB。');
    const source=file.text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
    if(isTransfer(source)){
      const id=transferProjectId(source);
      if(!groups.has(id))groups.set(id,[]);
      groups.get(id).push(source);
    }else plain.push(file);
  }
  let current=validateProject(currentProject);
  const ops=[],pages=[],resources=[],documents=[],warnings=new Set(),homes=[];
  function add(plan){
    current=applyOperations(current,plan.ops);
    ops.push(...plan.ops);
    pages.push(...(plan.pages??[plan.page]));
    resources.push(...plan.resources);
    documents.push(...plan.documents);
    plan.warnings.forEach(item=>warnings.add(item));
    if(plan.homeOperation)homes.push(plan.homeOperation);
  }
  for(const sources of groups.values())add(prepareMarkdownTransfer(sources,current));
  for(const file of plain)add(importMarkdown(file.text,file.name,current,{layoutGeneratedGraphs}));
  const homeOperation=homes.length===1?homes[0]:undefined;
  if(homes.length>1)warnings.add('文件包含多个项目首页，已跳过首页替换。请分别导入以选择首页。');
  applyOperations(currentProject,ops);
  if(homeOperation)applyOperations(currentProject,[...ops,homeOperation]);
  return {ops,pages,page:pages[0],resources,documents,warnings:[...warnings],hasHome:!!homeOperation,homeOperation};
}

function markdownNotes(source){
  const notes=[];
  for(const paragraph of source.split(/\n{2,}/)){
    if(!paragraph.trim())continue;
    for(let i=0;i<paragraph.length;){
      let end=Math.min(i+4000,paragraph.length);
      if(end<paragraph.length && /[\ud800-\udbff]/.test(paragraph[end-1]))end--;
      const n=notes.length;
      if(n>=1000)throw new Error('便签数量超出单次导入限制，请拆分 Markdown。');
      notes.push({id:makeId('note'),kind:'note',text:paragraph.slice(i,end),x:(n%5)*340,y:Math.floor(n/5)*300,w:300,h:260});
      i=end;
    }
  }
  return notes;
}
function appendBoard(current,target,elements,warnings){
  if(!elements.length)throw new Error('文件中没有可导入的白板内容。');
  const original=current.resources.find(r=>r.id===target.resourceId).board.elements;
  const ids=new Map(elements.map(e=>[e.id,makeId('element')]));
  function bounds(items){
    let left=Infinity,right=-Infinity;
    for(const e of items){
      if(e.kind==='stroke'){
        for(const [x] of e.points){left=Math.min(left,x);right=Math.max(right,x);}
      }else if(e.kind!=='edge'){left=Math.min(left,e.x);right=Math.max(right,e.x+e.w);}
    }
    return {left,right};
  }
  const dx=original.length?bounds(original).right+80-bounds(elements).left:0;
  const upsert=elements.map(e=>{
    const item={...e,id:ids.get(e.id)};
    if(e.parentId)item.parentId=ids.get(e.parentId);
    if(e.kind==='edge'){item.from=ids.get(e.from);item.to=ids.get(e.to);}
    else if(e.kind==='stroke')item.points=e.points.map(([x,...rest])=>[x+dx,...rest]);
    else item.x+=dx;
    return item;
  });
  const ops=[{kind:'resource:board-edit',resourceId:target.resourceId,expectedRevision:current.revision,remove:[],upsert}];
  applyOperations(current,ops);
  return {ops,warnings,elementCount:elements.length};
}
function markdownTable(current,target,source,tokens,warnings){
  const tables=tokens.filter(entry=>entry.token.type==='table');
  const workbook=createWorkbook();
  const sheets=tables.map(({token})=>[token.header,...token.rows].map(row=>row.map(cell=>cell.text)));
  if(!tables.length){
    if(!source.trim())throw new Error('Markdown 文件没有内容。');
    sheets.push([['内容'],...source.trimEnd().split('\n').map(line=>[line])]);
    warnings.add('未找到 Markdown 表格，已将正文按行导入“内容”列。');
  }else if(tokens.some(({token})=>!['space','table'].includes(token.type)))warnings.add('仅导入 Markdown 表格，表格外的文字未写入单元格。');
  if(sheets.length>SPREADSHEET_LIMITS.sheets)throw new Error('单次最多导入 20 张表格。');
  workbook.sheets=sheets.map((rows,i)=>{
    const sheet={...createWorkbook().sheets[0],id:'sheet'+(i+1),name:'工作表'+(i+1)};
    if(rows.length>SPREADSHEET_LIMITS.rows||rows[0].length>SPREADSHEET_LIMITS.columns)throw new Error('Markdown 表格超过 5000 行或 100 列。');
    sheet.rowCount=Math.max(sheet.rowCount,rows.length);
    sheet.columnCount=Math.max(sheet.columnCount,rows[0].length);
    rows.forEach((row,r)=>row.forEach((value,c)=>{if(value)sheet.cells[cellAddress(r,c)]={value};}));
    return sheet;
  });
  const resource=tableResource(normalizeWorkbook(workbook),target.kind,target.title.slice(0,120),warnings);
  return prepareTypedPageSourceImport(current,target,resource,warnings.values());
}
