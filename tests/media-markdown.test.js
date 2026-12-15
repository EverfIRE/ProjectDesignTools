import test from 'node:test';
import assert from 'node:assert/strict';
import { Marked } from '../public/vendor/markdown/marked.esm.js';
import * as markdown from '../public/core/media-markdown.js';

const matches = href => href === 'target.png';

test('remove Markdown images without removing ordinary links, reference definitions or code', () => {
  const source = '前 ![图](target.png "说明") 后 [打开](target.png) ![保留](other.png)\n'
    + '[查看 ![引用][photo]](/details) [普通链接][photo]\n'
    + '![photo] `![代码](target.png)` \\![转义](target.png) <img src="target.png">\n\n'
    + '[photo]: target.png\n\n```md\n![代码块](target.png)\n```\n';
  const result = markdown.removeMarkdownImages(source, matches);
  assert.equal(result, '前  后 [打开](target.png) ![保留](other.png)\n'
    + '[查看 ](/details) [普通链接][photo]\n'
    + ' `![代码](target.png)` \\![转义](target.png) <img src="target.png">\n\n'
    + '[photo]: target.png\n\n```md\n![代码块](target.png)\n```\n');
  assert.deepEqual(markdown.markdownDestinations(result, {imagesOnly: true}), ['other.png']);
});

test('remove images nested in links, indented lists, quotes and tables without changing original line breaks', () => {
  const source = '1. 前 [![图](target.png)](/details) 后\r\n'
    + '   - ![图][photo] 保留\r\n\r\n'
    + '> 前 ![多行\r\n> 说明](target.png) 后\r\n> 保留\r\n\r\n'
    + '图片|说明\r\n---|---\r\n![带\\|分隔符](target.png)|保留\r\n\r\n[photo]: target.png\r\n';
  const result = markdown.removeMarkdownImages(source, matches);
  assert.equal(result, '1. 前 [](/details) 后\r\n'
    + '   -  保留\r\n\r\n'
    + '> 前  后\r\n> 保留\r\n\r\n'
    + '图片|说明\r\n---|---\r\n||保留\r\n\r\n[photo]: target.png\r\n');
  assert.deepEqual(markdown.markdownDestinations(result, {imagesOnly: true}), []);
  assert.deepEqual(new Marked().lexer(result).find(token => token.type === 'table').rows[0].map(cell => cell.text), ['', '保留']);
});

test('removing an image-only table header preserves its column', () => {
  const source = '名称|![图](target.png)\n---|---\n|名称|保留图片 ![图](other.png)|\n';
  const result = markdown.removeMarkdownImages(source, matches);
  assert.equal(result, '名称||\n---|---\n|名称|保留图片 ![图](other.png)|\n');
  assert.deepEqual(new Marked().lexer(result)[0].header.map(cell => cell.text), ['名称', '']);
});
