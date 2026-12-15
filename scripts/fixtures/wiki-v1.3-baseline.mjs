// Frozen v1.3 pure-function reference (6aa3be9), for benchmarks and equivalence tests only.
// Keep the production implementation independent; this file intentionally retains the old work.
import { Marked } from '../../public/vendor/markdown/marked.esm.js';

const ID = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;
const ENTITIES = Object.freeze({
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', colon: ':', Tab: '\t', NewLine: '\n',
  copy: '©', reg: '®', trade: '™', hellip: '…', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
});
const text = value => typeof value === 'string' ? value : '';
const normalizeTitle = value => text(value).normalize('NFKC').trim().toLowerCase();

function escapeHtml(value, preserveEntities = false) {
  const source = String(value ?? '');
  return source.replace(preserveEntities ? /&(?!#\d+;|#x[\da-f]+;|[a-z][a-z\d]+;)/gi : /&/g, '&amp;')
    .replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function decodeEntities(value) {
  return text(value).replace(/&(#x[\da-f]+|#\d+|[a-z][a-z\d]*);/gi, (raw, entity) => {
    if (entity[0] !== '#') return Object.hasOwn(ENTITIES, entity) ? ENTITIES[entity] : raw;
    const point = entity[1].toLowerCase() === 'x' ? Number.parseInt(entity.slice(2), 16) : Number.parseInt(entity.slice(1), 10);
    return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff) ? String.fromCodePoint(point) : '\ufffd';
  });
}

/** Return an inert destination or a URL that can be placed in an escaped HTML attribute. */
export function safeUrl(value, { image = false } = {}) {
  if (typeof value !== 'string') return '';
  const url = decodeEntities(value.trim());
  if (!url || url.length > 4096 || /[\s\u0000-\u001f\u007f-\u009f<>"'`\\]/u.test(url) || url.startsWith('//')) return '';
  // Never interpret another entity layer after validation. This also rejects
  // malformed / unterminated numeric references and their ambiguous URL forms.
  if (/&(?:#|[a-z][a-z\d]*;)/i.test(url)) return '';
  if (/^https?:\/\//i.test(url)) {
    try {
      const parsed = new URL(url);
      return parsed.hostname && !parsed.username && !parsed.password ? url : '';
    } catch { return ''; }
  }
  if (!image && /^(?:mailto|tel):[^:]+$/i.test(url)) return url;
  if (/^[a-z][a-z\d+.-]*:/i.test(url)) return '';
  if (image) {
    const path = url.split(/[?#]/, 1)[0];
    let decoded;
    try { decoded = decodeURIComponent(path); } catch { return ''; }
    if (/[\s\u0000-\u001f\u007f-\u009f<>"'`\\%]/u.test(decoded) || decoded.split('/').some(part => part === '.' || part === '..')) return '';
    if (/^\/assets\/[\p{L}\p{N}_./-]+$/u.test(decoded)) return url;
    if (/^\/api\/projects\/[A-Za-z_][A-Za-z0-9_-]{0,63}\/assets\/[A-Za-z_][A-Za-z0-9_-]{0,63}$/.test(decoded)) return url;
    return '';
  }
  // URL resolves the same relative references the browser will. The fixed base
  // is a validator only; no network call is made and the original URL survives.
  try {
    const base = 'https://linkweave.invalid/';
    return new URL(url, base).origin === new URL(base).origin ? url : '';
  } catch { return ''; }
}

function resolvePage(target, pages) {
  const byId = pages.find(page => page?.id === target);
  if (byId) return byId.archived ? { status: 'archived' } : { page: byId };
  const title = normalizeTitle(target);
  const matches = pages.filter(page => normalizeTitle(page?.title) === title);
  const active = matches.filter(page => !page.archived);
  if (active.length === 1) return { page: active[0] };
  return { status: active.length > 1 ? 'ambiguous' : matches.length ? 'archived' : 'missing' };
}

function inlineText(tokens = []) {
  return tokens.map(token => {
    if (token.type === 'wikiPage') return token.label;
    if (token.type === 'br') return ' ';
    if (token.tokens) return inlineText(token.tokens);
    return token.type === 'codespan' || token.type === 'html' ? text(token.text) : decodeEntities(token.text);
  }).join('');
}

function slug(value, fallback) {
  const result = text(value).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '');
  return Array.from(result).slice(0, 80).join('') || fallback;
}

function renderWiki(source, { pages = [], prefix = 'md' } = {}) {
  const headings = [];
  const pageIds = new Set();
  const usedIds = new Set();
  const pageList = Array.isArray(pages) ? pages.filter(page => page && ID.test(page.id)) : [];
  const safePrefix = slug(prefix, 'md');
  let linkDepth = 0;
  const renderer = {
    html({ text: content }) { return escapeHtml(content); },
    text(token) { return token.tokens ? this.parser.parseInline(token.tokens) : escapeHtml(token.text, true); },
    codespan({ text: content }) { return `<code>${escapeHtml(content)}</code>`; },
    heading({ tokens, depth }) {
      const label = inlineText(tokens).replace(/\s+/g, ' ').trim();
      const base = `${safePrefix}-${slug(label, 'section')}`;
      let id = base;
      for (let suffix = 2; usedIds.has(id); suffix++) id = `${base}-${suffix}`;
      usedIds.add(id);
      headings.push({ id, text: label, level: depth });
      return `<h${depth} id="${id}">${this.parser.parseInline(tokens)}</h${depth}>\n`;
    },
    code({ text: content, lang }) {
      const language = text(lang).trim().split(/\s+/, 1)[0].replace(/[^A-Za-z0-9_+.-]/g, '').slice(0, 40);
      const escaped = `${escapeHtml(content)}\n`;
      return language.toLowerCase() === 'mermaid'
        ? `<pre class="wiki-mermaid"><code>${escaped}</code></pre>\n`
        : `<pre><code${language ? ` class="language-${language}"` : ''}>${escaped}</code></pre>\n`;
    },
    link({ href, title, tokens }) {
      let label;
      linkDepth++;
      try { label = this.parser.parseInline(tokens); } finally { linkDepth--; }
      const url = safeUrl(href);
      if (!url) return `<span class="wiki-unsafe-link">${label}</span>`;
      return `<a href="${escapeHtml(url)}"${title ? ` title="${escapeHtml(decodeEntities(title))}"` : ''} rel="noopener noreferrer">${label}</a>`;
    },
    image({ href, title, text: alt, tokens }) {
      const label = tokens ? inlineText(tokens) : decodeEntities(alt);
      const url = safeUrl(href, { image: true });
      if (!url) return `<span class="wiki-media-missing">${escapeHtml(label || '图片地址不可用')}</span>`;
      return `<img src="${escapeHtml(url)}" alt="${escapeHtml(label)}"${title ? ` title="${escapeHtml(decodeEntities(title))}"` : ''} loading="lazy" decoding="async">`;
    },
  };
  const wikiPage = {
    name: 'wikiPage',
    level: 'inline',
    start: source => source.indexOf('[['),
    tokenizer(source) {
      const match = /^\[\[([^\[\]\r\n]+)\]\]/.exec(source);
      if (!match) return;
      const separator = match[1].indexOf('|');
      const target = (separator < 0 ? match[1] : match[1].slice(0, separator)).trim();
      if (!target) return;
      const label = (separator < 0 ? target : match[1].slice(separator + 1).trim()) || target;
      return { type: 'wikiPage', raw: match[0], target, label };
    },
    renderer(token) {
      const label = escapeHtml(token.label);
      if (linkDepth) return label;
      const { page, status } = resolvePage(token.target, pageList);
      if (page) {
        pageIds.add(page.id);
        return `<a class="wiki-page-link" data-wiki-page="${page.id}" href="#/page/${page.id}">${label}</a>`;
      }
      const message = { archived: '已归档', ambiguous: '标题不唯一', missing: '页面不存在' }[status];
      return `<span class="wiki-link-missing" data-wiki-status="${status}">${label} <small>（${message}）</small></span>`;
    },
  };
  // A fresh instance keeps extension state, headings and lookup context local.
  const markdown = new Marked({ gfm: true, breaks: false, async: false, renderer, extensions: [wikiPage] });
  const html = markdown.parse(text(source));
  return { html, headings, pageIds: [...pageIds] };
}

/** Safe GFM, wiki links and an article TOC; usable in browsers and plain Node. */
export function renderMarkdown(source, options = {}) {
  const { html, headings } = renderWiki(source, options);
  return { html, headings };
}

/** Backlinks use exactly the same active links and literal-code rules as readers. */
export function extractWikiPageIds(source, { pages = [] } = {}) {
  return renderWiki(source, { pages }).pageIds;
}

const compareId = (a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
const compareOrder = (a, b) => a.order - b.order || compareId(a, b);
const normalize = value => String(value ?? '').normalize('NFKC').toLowerCase().trim();
const pagesOf = project => project?.pages ?? [];

export function listChildren(project, parentId = null, { archived = false } = {}) {
  return pagesOf(project).filter(page => page.parentId === parentId && page.archived === archived).sort(compareOrder);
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
export function extractPageText(page) {
  return [page.title, page.summary, ...(page.tags ?? []),
    ...(page.blocks ?? []).flatMap(block => [block.content, block.caption, block.alt])]
    .filter(value => typeof value === 'string' && value.length).join('\n');
}

function excerpt(text, terms) {
  text = text.replace(/\s+/g, ' ').trim();
  if (text.length <= 180) return text;
  const normalized = normalize(text);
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

export function searchPages(project, query, { tag } = {}) {
  const terms = [...new Set(normalize(query).split(/\s+/).filter(Boolean))];
  const wantedTag = normalize(tag), phrase = normalize(query), result = [];
  for (const page of pagesOf(project)) {
    if (page.archived) continue;
    const title = normalize(page.title), tags = (page.tags ?? []).map(normalize);
    if (wantedTag && !tags.includes(wantedTag)) continue;
    const summary = normalize(page.summary), text = extractPageText(page), normalized = normalize(text);
    if (!terms.every(term => normalized.includes(term))) continue;
    let score = 0;
    for (const term of terms) score += title.includes(term) ? 30 : tags.some(value => value.includes(term)) ? 15 : summary.includes(term) ? 8 : 3;
    if (phrase && title === phrase) score += 50;
    else if (phrase && title.includes(phrase)) score += 20;
    result.push({ page, score, excerpt: excerpt(text, terms) });
  }
  return result.sort((a, b) => b.score - a.score || Date.parse(b.page.updatedAt) - Date.parse(a.page.updatedAt) || compareId(a.page, b.page));
}

export function backlinks(project, pageId) {
  const pages = pagesOf(project);
  if (!pages.some(page => page.id === pageId && !page.archived)) return [];
  return pages.filter(page => !page.archived && page.id !== pageId && (page.blocks ?? []).some(block =>
    block.type === 'pageLink' ? block.pageId === pageId :
      (block.type === 'markdown' || block.type === 'callout') && extractWikiPageIds(block.content, { pages }).includes(pageId)
  )).sort(compareOrder);
}
