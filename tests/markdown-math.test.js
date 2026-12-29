import test from 'node:test';
import assert from 'node:assert/strict';
import { renderMarkdown, extractWikiPageIds, pageToMarkdown } from '../public/wiki-render.js';
import { importMarkdown } from '../public/wiki-import.js';
import { createLocalProject } from '../public/wiki-demo.js';
import { markdownDestinations } from '../server/markdown-links.js';
import { projectMarkdown } from '../public/wiki-inline-text.js';

const render = source => renderMarkdown(source).html;
const count = html => (html.match(/class="katex"/g) ?? []).length;
const fence = (language, body) => ['~~~' + language, body, '~~~'].join('\n');

test('inline math, display math and multiline matrices keep their Markdown boundaries', () => {
  const source = [
    '## 长度 $x_1$',
    '行内 $a_1+b_2$ 和 \\(\\frac{1}{2}\\)',
    '$$', '\\begin{pmatrix}1 & 2 \\\\ 3 & 4\\end{pmatrix}', '$$',
    '接下来的段落', '\\[\\int_0^1 x^2\\,dx\\]', '行中 $$x^2$$ 结束',
  ].join('\n');
  const { html, headings } = renderMarkdown(source);
  assert.equal(headings[0].text, '长度 x_1');
  assert.equal(count(html), 6);
  assert.equal(html.match(/class="katex-display"/g).length, 3);
  assert.match(html, /<mtable/);
  assert.match(html, /<mfrac>/);
  assert.match(html, /<p>接下来的段落<\/p>/);
  assert.match(html, /<span class="wiki-math">/);
  assert.equal(count(render('| 描述 | 值 |\n|---|---|\n|正弦|$\\sin x$|')), 1);
});

test('named fences use KaTeX or AsciiMath without changing Mermaid or code', () => {
  for (const language of ['math', 'latex', 'tex', 'KaTeX']) {
    assert.match(render(fence(language, '\\sum_{i=1}^n i')), /class="katex-display"/);
  }
  assert.match(render(fence('asciimath', 'sqrt(x^2+y^2)/2')), /<mfrac>.*<msqrt>/);
  assert.match(render(fence('mermaid', 'graph TD\nA-->B')), /wiki-mermaid/);
  assert.equal(count(render(fence('js', 'const s = "$x$"'))), 0);
  assert.equal(count(render('价格 $5 到 $10，\\$20，`$x$`')), 0);
  assert.equal(count(render('价格 $10 and `$x$`')), 0);
  assert.equal(count(render('未闭合 $x + y')), 0);
  assert.equal(count(render('先 \\$5 再 $x$。')), 1);
});

test('unsafe commands cannot load resources, and failed math falls back without corrupting adjacent content', () => {
  const src = '$\\includegraphics{https://example.org/x}$ $\\href{javascript:alert(1)}{x}$';
  assert.doesNotMatch(render(src), /<img\b|<a\b|<script\b/);
  const html = render('$\\unknown{<script>}$ 和 $x^2$');
  assert.match(html, /<code>\$\\unknown\{&lt;script&gt;\}\$<\/code>/);
  assert.equal(count(html), 1);
  assert.equal(count(render('$' + 'a'.repeat(4097) + '$')), 0);
  assert.equal(count(render('$\\gdef\\hidden{x}\\hidden$ $\\hidden$')), 1);
  assert.equal(count(renderMarkdown('$x^2$', { literalMath: true }).html), 0);
  assert.equal(count(render('$x^2$')), 1);
});

test('math does not create wiki or media references and survives import, edit and export', () => {
  const pages = [{ id: 'inner', title: '矩阵' }, { id: 'outer', title: '页面' }];
  const links = '$[[inner]]$ 和 [[outer]]\n\n$$\n[x](https://example.com)\n$$';
  assert.deepEqual(extractWikiPageIds(links, { pages }), ['outer']);
  assert.deepEqual(markdownDestinations(links), []);
  assert.doesNotMatch(renderMarkdown(links, { pages }).html, /data-wiki-page="inner"/);
  const body = ['长度 $x_1+x_2$。', '$$\n\\sqrt{x^2+y^2}\n$$', fence('asciimath', 'sqrt(x^2+y^2)')].join('\n\n');
  const initial = createLocalProject();
  const { page } = importMarkdown('# 公式\n\n' + body, '数学.md', initial);
  assert.equal(page.blocks[0].content, body);
  assert.equal(count(render(page.blocks[0].content)), 3);
  assert.equal(projectMarkdown('长度 $x_1+x_2$。').text, '长度 $x_1+x_2$。');
  const matrix = '$$\n- a_1+b_2\n$$';
  assert.equal(projectMarkdown(matrix).text, matrix);
  const exported = pageToMarkdown(page, initial);
  assert.ok(exported.includes(body));
  assert.doesNotMatch(exported, /katex-html|<math /);
  assert.equal(importMarkdown(exported, '回读.md', initial).page.blocks[0].content, body);
});
