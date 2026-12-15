import test from 'node:test';
import assert from 'node:assert/strict';
import { Lexer } from '../public/vendor/markdown/marked.esm.js';
import { createBlock, createPage, searchPages, backlinks } from '../public/core/wiki.js';
import { renderMarkdown, extractWikiPageIds } from '../public/wiki-render.js';
import * as baseline from '../scripts/fixtures/wiki-v1.3-baseline.mjs';

const page = (id, patch = {}) => createPage(id, { id, createdAt: '2025-01-01T00:00:00.000Z', ...patch });
const project = pages => ({ id: 'cache_project', pages, documents: [] });
const block = content => createBlock('markdown', { id: 'body', content });
const ids = pages => pages.map(page => page.id);

function countLexing(run) {
  const original = Lexer.prototype.blockTokens;
  let calls = 0;
  Lexer.prototype.blockTokens = function (...args) { calls++; return original.apply(this, args); };
  try { run(() => calls); } finally { Lexer.prototype.blockTokens = original; }
}

test('search accepts a display summary without copying pages or changing stored content', () => {
  const source = page('guide', { summary: 'legacy-only-text', blocks: [block('body-only-text')] });
  const data = project([source]), summaryForPage = () => '';
  assert.deepEqual(searchPages(data, 'legacy-only-text', { summaryForPage }), []);
  const hit = searchPages(data, 'body-only-text', { summaryForPage })[0];
  assert.equal(hit.page, source);
  assert.equal(source.summary, 'legacy-only-text');
  assert.equal(searchPages(data, 'legacy-only-text').length, 1);
});

test('typing another search query reuses normalized page text', () => {
  const marker = 'performance-normalization-probe-', content = marker + '正文 ＡＰＩ ㍿。'.repeat(100);
  const data = project([page('source', { blocks: [block(content)] })]);
  const original = String.prototype.normalize;
  let calls = 0;
  String.prototype.normalize = function (...args) {
    if (String(this).includes(marker)) calls++;
    return original.apply(this, args);
  };
  try {
    searchPages(data, 'first-absent-term');
    const afterCold = calls;
    assert.equal(afterCold, 1, 'a nonmatching page needs no excerpt normalization on the cold path');
    searchPages(data, 'second-absent-term');
    assert.equal(calls, afterCold, 'unchanged source is not normalized again for each key');
  } finally { String.prototype.normalize = original; }
});

test('repeated Markdown and backlinks reuse parsing while retaining the existing parser', () => {
  const data = project([page('target'), page('other'), page('source', { blocks: [block('## Cache probe\n\n**[[target]]** and [[other]].')] })]);
  countLexing(calls => {
    const first = renderMarkdown(data.pages[2].blocks[0].content, { pages: data.pages, prefix: 'source-body' });
    const afterCold = calls();
    assert.ok(afterCold > 0);
    assert.deepEqual(renderMarkdown(data.pages[2].blocks[0].content, { pages: data.pages, prefix: 'source-body' }), first);
    assert.deepEqual(ids(backlinks(data, 'target')), ['source']);
    assert.deepEqual(ids(backlinks(data, 'other')), ['source']);
    assert.equal(calls(), afterCold, 'rendered wiki-link metadata is reusable by backlinks');
  });
});

test('search matches the v1.3 reference including scores, order, Unicode excerpts and all results', () => {
  const data = project(Array.from({ length: 500 }, (_, index) => page(`page_${index}`, {
    title: index % 7 === 0 ? 'ＡＰＩ 部署手册' : `页面 ${index}`, summary: index % 3 === 0 ? '部署说明' : '',
    tags: [index % 2 ? '运维' : 'Backend'], updatedAt: `2025-01-${String(index % 28 + 1).padStart(2, '0')}T00:00:00.000Z`,
    blocks: [block('㍿'.repeat(60) + '目标命中。部署 API ' + '结束。'.repeat(90))],
  })));
  for (const query of ['', '部署', '目标命中', 'ａｐｉ', 'api 部署', '不存在', '部署 部署']) {
    for (const tag of ['', '运维', 'ＢＡＣＫＥＮＤ']) {
      assert.deepEqual(searchPages(data, query, { tag }), baseline.searchPages(data, query, { tag }));
    }
  }
  assert.equal(searchPages(data, '').length, 500);
});

test('search invalidates in-place source changes and immediately observes sort and archive changes', () => {
  const first = page('first', { title: '部署', tags: ['before'], blocks: [block('before-body')] });
  const second = page('second', { title: '部署', blocks: [block('second-body')] });
  const data = project([first, second]);
  const check = () => {
    for (const query of ['', '部署', 'before-body', 'after-body', 'caption', 'alt', 'summary', 'newtitle']) {
      assert.deepEqual(searchPages(data, query), baseline.searchPages(data, query));
    }
    assert.deepEqual(searchPages(data, '', { tag: 'after' }), baseline.searchPages(data, '', { tag: 'after' }));
  };
  check();
  first.blocks[0].content = 'after-body'; check();
  first.blocks[0].caption = 'caption'; check();
  first.blocks[0].alt = 'alt'; check();
  first.summary = 'summary'; check();
  first.title = 'newtitle'; first.tags[0] = 'after'; check();
  first.blocks.push(block('another-body')); check();
  first.blocks.reverse(); check();
  first.updatedAt = '2025-12-01T00:00:00.000Z'; check();
  first.archived = true; check();
  first.archived = false; first.blocks.splice(0, 1); check();
  data.pages = structuredClone(data.pages); check();
});

test('Markdown cache preserves exact safe output and returns caller-owned headings and link arrays', () => {
  const pages = [page('target', { title: '部署手册' }), page('old', { archived: true })];
  const sources = [
    '# 标题 **加粗**\n\n## 标题 **加粗**\n\n[[target]] [[部署手册]] [[missing]] [[old]]',
    '<script>alert(1)</script>\n\n[bad](javascript:alert%281%29)\n\n![bad](data:image/png;base64,AAAA)',
    '- parent\n  - [[target]]\n\n[outer [[target]]](https://example.com)\n\n![alt [[target]]](/assets/demo.png)',
    '`[[target]]`\n\n```md\n[[target]]\n```\n\n\\[[target]]\n\n<div>\n[[target]]\n</div>',
    '```mermaid\nflowchart LR\nA["</code><script>alert(1)</script>"] --> B\n```',
  ];
  for (const source of sources) {
    const options = { pages, prefix: 'safe-prefix' }, expected = baseline.renderMarkdown(source, options);
    const first = renderMarkdown(source, options);
    assert.deepEqual(first, expected);
    first.headings.push({ id: 'poison', text: 'poison', level: 1 });
    if (first.headings[0]) first.headings[0].text = 'mutated';
    const extracted = extractWikiPageIds(source, { pages }); extracted.push('poison');
    assert.deepEqual(renderMarkdown(source, options), expected);
    assert.deepEqual(extractWikiPageIds(source, { pages }), baseline.extractWikiPageIds(source, { pages }));
  }
});

test('wiki link caches invalidate titles, IDs, ambiguity, archive state, ordering and content', () => {
  const data = project([page('target', { title: 'ＡＰＩ' }), page('source', { blocks: [block('[[api]] [[target]] [[old]]')] })]);
  const check = () => {
    for (const source of ['[[api]] [[target]] [[old]]', data.pages.find(page => page.id === 'source').blocks[0].content]) {
      assert.deepEqual(renderMarkdown(source, { pages: data.pages }), baseline.renderMarkdown(source, { pages: data.pages }));
      assert.deepEqual(extractWikiPageIds(source, { pages: data.pages }), baseline.extractWikiPageIds(source, { pages: data.pages }));
    }
    for (const id of ['target', 'second', 'old']) assert.deepEqual(backlinks(data, id), baseline.backlinks(data, id));
  };
  check();
  data.pages.push(page('second', { title: 'api' })); check();
  data.pages[0].archived = true; check();
  data.pages[0].title = 'old'; check();
  data.pages[0].archived = false; check();
  data.pages[2].id = 'old'; check();
  data.pages[1].blocks[0].content = '**[[old]]**'; check();
  data.pages[1].blocks.unshift(createBlock('pageLink', { id: 'card', pageId: 'target' })); check();
  data.pages.reverse(); check();
  data.pages = structuredClone(data.pages); check();
});

test('projects with identical page IDs cannot reuse other project content or link destinations', () => {
  const a = project([page('same', { title: 'Project A', blocks: [block('alpha [[Alpha]]')] }), page('target', { title: 'Alpha' })]);
  const b = { ...project([page('same', { title: 'Project B', blocks: [block('beta [[Alpha]]')] }), page('other', { title: 'Alpha' })]), id: 'other_project' };
  for (const data of [a, b, a, b]) {
    assert.deepEqual(searchPages(data, 'alpha'), baseline.searchPages(data, 'alpha'));
    assert.deepEqual(renderMarkdown('[[Alpha]]', { pages: data.pages }), baseline.renderMarkdown('[[Alpha]]', { pages: data.pages }));
    for (const id of ['target', 'other']) assert.deepEqual(backlinks(data, id), baseline.backlinks(data, id));
  }
});

test('bounded cache evicts by count and retained text weight and skips oversized retention', async () => {
  const api = await import('../public/core/bounded-cache.js').catch(() => ({}));
  assert.equal(typeof api.createBoundedCache, 'function', 'bounded cache is implemented');
  const cache = api.createBoundedCache({ maxEntries: 2, maxWeight: 6 });
  cache.set('a', 'aaa', 3); cache.set('b', 'bb', 2);
  assert.equal(cache.get('a'), 'aaa');
  cache.set('c', 'c', 1);
  assert.equal(cache.get('b'), undefined);
  assert.equal(cache.size, 2);
  cache.set('d', 'ddddd', 5);
  assert.equal(cache.get('a'), undefined);
  assert.ok(cache.weight <= 6);
  cache.set('huge', 'toolarge', 7);
  assert.equal(cache.get('huge'), undefined);
  assert.ok(cache.size <= 2);
  cache.clear();
  assert.equal(cache.size, 0); assert.equal(cache.weight, 0);
});
