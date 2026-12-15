import test from 'node:test';
import assert from 'node:assert/strict';
import {renderArticle} from '../public/wiki-editor.js';
import {renderBlock} from '../public/wiki-content.js';
import {createPage,createBlock} from '../public/core/wiki.js';

const legacySummary='从一个清晰的入口开始，让每个人都能找到需要的资料。';
const projectFor=page=>({pages:[page],documents:[]});

test('article metadata shows the recorded editor after the update time and escapes the name',()=>{
 const page=createPage('修改记录');
 page.updatedBy='林 <img src=x onerror=alert(1)>';
 const {html}=renderArticle(page,projectFor(page));
 const meta=html.slice(html.indexOf('class="article-meta"'),html.indexOf('class="article-actions"'));
 assert.ok(meta.indexOf('林 &lt;img src=x onerror=alert(1)&gt;')>meta.indexOf('</time>'));
 assert.doesNotMatch(meta,/<img\b/);
});

test('article metadata leaves unknown historical editors unattributed',()=>{
 for(const updatedBy of [undefined,'','   ']){
  const page=createPage('旧页面');
  page.updatedBy=updatedBy;
  const {html}=renderArticle(page,projectFor(page));
  const meta=html.slice(html.indexOf('class="article-meta"'),html.indexOf('class="article-actions"'));
  assert.match(meta,/未记录/);
 }
});

test('reading hides only the untouched legacy guide summary without modifying saved content',()=>{
 const page=createPage('我的项目指南',{id:'guide',summary:legacySummary,blocks:[createBlock('markdown',{content:'用户修改过的正文，保持原样。'})]});
 const before=structuredClone(page),project=projectFor(page);
 const {html}=renderArticle(page,project);
 assert.doesNotMatch(html,/class="article-summary"/);
 assert.match(html,/用户修改过的正文，保持原样。/);
 assert.deepEqual(page,before);
 const editor=renderArticle(page,project,{editing:true}).html;
 assert.ok(editor.includes(legacySummary));
});

test('reading preserves custom guide summaries and identical text on user pages',()=>{
 for(const [id,summary] of [['guide','用户填写的项目摘要。'],['guide',`${legacySummary} 补充说明。`],['page_custom',legacySummary]]){
  const page=createPage('资料',{id,summary});
  const {html}=renderArticle(page,projectFor(page));
  assert.ok(html.includes(`<p class="article-summary">${summary}</p>`));
 }
});

test('page links omit empty and legacy summaries while preserving the page entry',()=>{
 for(const summary of ['',legacySummary]){
  const page=createPage('项目指南',{id:'guide',summary});
  const link=createBlock('pageLink',{pageId:'guide'});
  const {html}=renderBlock(link,projectFor(page));
  assert.match(html,/data-wiki-page="guide"/);
  assert.match(html,/<strong>项目指南<\/strong>/);
  assert.doesNotMatch(html,/<small>/);
 }
});

test('page links retain and escape user summaries',()=>{
 const page=createPage('资料',{id:'guide',summary:'使用 <em>用户内容</em>'});
 const {html}=renderBlock(createBlock('pageLink',{pageId:'guide'}),projectFor(page));
 assert.match(html,/<small>使用 &lt;em&gt;用户内容&lt;\/em&gt;<\/small>/);
});
