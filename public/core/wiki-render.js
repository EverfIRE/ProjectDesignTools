import {renderedMediaURL,localMediaCacheKey} from './local-media.js';
import { Marked } from '../vendor/markdown/marked.esm.js';
import { EMPTY_PAGES, linkContext, rememberLinks, resolvePage, wikiPageSyntax } from './wiki-links.js';
import { decodeEntities, safeUrl } from './wiki-url.js';
export { createWikiLinkExtractor, extractWikiPageIds } from './wiki-links.js';
export { safeUrl } from './wiki-url.js';
export { pageToMarkdown } from './wiki-markdown.js';

const text = value => typeof value === 'string' ? value : '';

function escapeHtml(value, preserveEntities = false) {
  const source = String(value ?? '');
  return source.replace(preserveEntities ? /&(?!#\d+;|#x[\da-f]+;|[a-z][a-z\d]+;)/gi : /&/g, '&amp;')
    .replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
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

function renderWiki(source, { context, prefix = 'md' }) {
  const headings = [];
  const pageIds = new Set();
  const usedIds = new Set();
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
      const url = renderedMediaURL(safeUrl(href));
      if (!url) return `<span class="wiki-unsafe-link">${label}</span>`;
      return `<a href="${escapeHtml(url)}"${title ? ` title="${escapeHtml(decodeEntities(title))}"` : ''} rel="noopener noreferrer">${label}</a>`;
    },
    image({ href, title, text: alt, tokens }) {
      const label = tokens ? inlineText(tokens) : decodeEntities(alt);
      const url = renderedMediaURL(safeUrl(href, { image: true }));
      if (!url) return `<span class="wiki-media-missing">${escapeHtml(label || '图片地址不可用')}</span>`;
      return `<img src="${escapeHtml(url)}" alt="${escapeHtml(label)}"${title ? ` title="${escapeHtml(decodeEntities(title))}"` : ''} loading="lazy" decoding="async">`;
    },
  };
  const wikiPage = {
    ...wikiPageSyntax,
    renderer(token) {
      const label = escapeHtml(token.label);
      if (linkDepth) return label;
      const { page, status } = resolvePage(token.target, context);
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
export function renderMarkdown(source, { pages = EMPTY_PAGES, prefix = 'md' } = {}) {
  source = text(source);
  const context = linkContext(pages), safePrefix = slug(prefix, 'md'), key = JSON.stringify([safePrefix, source,source.includes('local-asset:')?localMediaCacheKey():'']);
  let result = context.renders.get(key);
  if (!result) {
    result = renderWiki(source, { context, prefix });
    context.renders.set(key, result, key.length + result.html.length + result.headings.reduce((sum, heading) => sum + heading.id.length + heading.text.length, 0));
    rememberLinks(context, source, result.pageIds);
  }
  return { html: result.html, headings: result.headings.map(heading => ({ ...heading })) };
}

