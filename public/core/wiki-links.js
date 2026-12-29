import { Marked } from '../vendor/markdown/marked.esm.js';
import { mathSyntax } from './markdown-math.js';
import { createBoundedCache } from './bounded-cache.js';

const ID = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;
const text = value => typeof value === 'string' ? value : '';
const normalizeTitle = value => text(value).normalize('NFKC').trim().toLowerCase();

// Weak keys never keep a departed project's full page bodies alive. Only two
// bounded catalogs and their pure parse results are retained at a time.
export const EMPTY_PAGES = Object.freeze([]);
const contextKeys = new WeakMap();
const contexts = createBoundedCache({ maxEntries: 2, maxWeight: 2 * 1024 * 1024 });

function sameCatalog(pages, snapshot) {
  let index = 0;
  for (const page of pages) {
    if (!page || !ID.test(page.id)) continue;
    const previous = snapshot[index++];
    if (!previous || page.id !== previous.id || page.title !== previous.title || page.archived !== previous.archived) return false;
  }
  return index === snapshot.length;
}

export function linkContext(pages) {
  const list = Array.isArray(pages) ? pages : EMPTY_PAGES;
  let key = contextKeys.get(list), context = contexts.get(key);
  if (context && sameCatalog(list, context.snapshot)) return context;
  if (key) contexts.delete(key);
  const snapshot = list.filter(page => page && ID.test(page.id)).map(({ id, title, archived }) => ({ id, title, archived }));
  const byId = new Map(), byTitle = new Map();
  for (const page of snapshot) {
    if (!byId.has(page.id)) byId.set(page.id, page);
    const title = normalizeTitle(page.title), matches = byTitle.get(title) || { active: [] };
    if (!page.archived) matches.active.push(page);
    byTitle.set(title, matches);
  }
  context = {
    snapshot, byId, byTitle,
    renders: createBoundedCache({ maxEntries: 500, maxWeight: 2 * 1024 * 1024 }),
    links: createBoundedCache({ maxEntries: 4096, maxWeight: 2 * 1024 * 1024 }),
  };
  key = {}; contextKeys.set(list, key);
  return contexts.set(key, context, snapshot.reduce((sum, page) => sum + text(page.id).length + text(page.title).length * 2 + 1, 0));
}

export function resolvePage(target, context) {
  const byId = context.byId.get(target);
  if (byId) return byId.archived ? { status: 'archived' } : { page: byId };
  const matches = context.byTitle.get(normalizeTitle(target));
  const active = matches?.active ?? [];
  if (active.length === 1) return { page: active[0] };
  return { status: active.length > 1 ? 'ambiguous' : matches ? 'archived' : 'missing' };
}

export const wikiPageSyntax = {
  name:'wikiPage',
  level:'inline',
  start:source=>source.indexOf('[['),
  tokenizer(source) {
    const match = /^\[\[([^\[\]\r\n]+)\]\]/.exec(source);
    if (!match) return;
    const separator = match[1].indexOf('|');
    const target = (separator < 0 ? match[1] : match[1].slice(0, separator)).trim();
    if (!target) return;
    const label = (separator < 0 ? target : match[1].slice(separator + 1).trim()) || target;
    return {type:'wikiPage',raw:match[0],target,label};
  },
};

/** Backlinks use exactly the same active links and literal-code rules as readers. */
export function extractWikiPageIds(source, { pages = EMPTY_PAGES } = {}) {
  return createWikiLinkExtractor(pages)(source);
}

export function rememberLinks(context, source, pageIds) {
  return context.links.set(source, pageIds, source.length + pageIds.reduce((sum, id) => sum + String(id).length, 0));
}

/** A catalog snapshot for one synchronous backlink pass; reacquire after page changes. */
export function createWikiLinkExtractor(pages) {
  const context = linkContext(pages);
  return value => {
    const source = text(value);
    if (!source.includes('[[')) return [];
    let pageIds = context.links.get(source);
    if (!pageIds) pageIds = rememberLinks(context, source, parseWikiLinks(source, context));
    return [...pageIds];
  };
}

function parseWikiLinks(source, context) {
  const pageIds = new Set();
  const markdown = new Marked({gfm:true,breaks:false,async:false,extensions:[wikiPageSyntax, ...mathSyntax]});
  function walk(tokens) {
    for (const token of tokens ?? []) {
      if (token.type === 'link' || token.type === 'image') continue;
      if (token.type === 'wikiPage') {
        const {page} = resolvePage(token.target,context);
        if (page) pageIds.add(page.id);
      }
      walk(token.tokens);
      walk(token.items);
      for (const cell of token.header ?? []) walk(cell.tokens);
      for (const row of token.rows ?? []) for (const cell of row) walk(cell.tokens);
    }
  }
  walk(markdown.lexer(source));
  return [...pageIds];
}
