import {renderedMediaURL,localMediaCacheKey} from './local-media.js';
import { Marked } from '../vendor/markdown/marked.esm.js';
import { AsciiMath, renderToString } from '../vendor/markdown/math.js';
import { mathSyntax, mathLanguages } from './markdown-math.js';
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

export function renderEquation(text, { ascii=false, display=true }={}) {
  if (!text.trim() || text.length>4096) throw Error('请输入 1 到 4096 个字符的公式。');
  const tex=ascii ? new AsciiMath().toTex(text) : text;
  const html=renderToString(tex, {
    displayMode: display, trust: false, strict: 'ignore', throwOnError: true,
    maxSize: 20, maxExpand: 500, output: 'htmlAndMathml',
  });
  return {tex,html};
}

function renderWiki(source, { context, prefix = 'md', literalMath }) {
  const headings = [];
  const pageIds = new Set();
  const usedIds = new Set();
  const safePrefix = slug(prefix, 'md');
  let linkDepth = 0;
  // Bound work per Markdown block. Never carry user-defined macros between formulas.
  let equation = 0;
  function math(token, ascii = false) {
    const inline = token.type === 'inlineMath';
    const displayMode = !inline || token.raw.startsWith('$$') || token.raw.startsWith('\\[');
    const fallback = () => {
      const code = '<code>' + escapeHtml(token.raw) + '</code>';
      return inline ? code : '<pre>' + code + '</pre>\n';
    };
    const index=equation++;
    if (literalMath || index>=128) return fallback();
    try {
      const {html}=renderEquation(token.text,{ascii,display:displayMode});
      const editable='<span data-md-equation="'+index+'">'+html+'</span>';
      if (!displayMode) return editable;
      return inline ? '<span class="wiki-math">' + editable + '</span>' : '<div class="wiki-math">' + editable + '</div>\n';
    } catch {
      return fallback();
    }
  }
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
    code(token) {
      const { text: content, lang } = token;
      const format = text(lang).trim().toLowerCase();
      if (mathLanguages.has(format)) {
        return math(token, format === 'asciimath');
      }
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
  const extensions = [wikiPage, ...mathSyntax.map(syntax => ({ ...syntax, renderer: token => math(token) }))];
  const markdown = new Marked({ gfm: true, breaks: false, async: false, renderer, extensions });
  const html = markdown.parse(text(source));
  return { html, headings, pageIds: [...pageIds] };
}

/** Safe GFM, wiki links and an article TOC; usable in browsers and plain Node. */
export function renderMarkdown(source, { pages = EMPTY_PAGES, prefix = 'md', literalMath = false } = {}) {
  source = text(source);
  const context = linkContext(pages), safePrefix = slug(prefix, 'md'), key = JSON.stringify([safePrefix, source,literalMath,source.includes('local-asset:')?localMediaCacheKey():'']);
  let result = context.renders.get(key);
  if (!result) {
    result = renderWiki(source, { context, prefix, literalMath });
    context.renders.set(key, result, key.length + result.html.length + result.headings.reduce((sum, heading) => sum + heading.id.length + heading.text.length, 0));
    rememberLinks(context, source, result.pageIds);
  }
  return { html: result.html, headings: result.headings.map(heading => ({ ...heading })) };
}

