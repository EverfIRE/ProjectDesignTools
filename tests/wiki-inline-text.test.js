import test from 'node:test';
import assert from 'node:assert/strict';
import {projectMarkdown} from '../public/wiki-inline-text.js';

test('visual mode maps source precisely, preserves unsupported constructs and escapes raw HTML',()=>{
 const value='## 章节\n\n**重点**与 *原文* 以及 [链接](https://example.org/a) 和 [[page|首页]]\n- [ ] 任务\n> 引用\n```js\n**代码**\n```\n<img onerror="throw 1">';
 const visual=projectMarkdown(value);
 assert.equal(visual.text,'章节\n\n重点与 原文 以及 链接 和 首页\n任务\n引用\n```js\n**代码**\n```\n<img onerror="throw 1">');
 assert.match(visual.html,/<strong>重点<\/strong>/);
 assert.doesNotMatch(visual.html,/<img|href=|<script/i);
 for(const word of ['重点','原文','链接','首页','任务','引用','代码']){
  const i=visual.text.indexOf(word),a=visual.raw(i),b=visual.raw(i+word.length,'left');
  assert.equal(value.slice(a,b),word);
  assert.equal(visual.visible(a),i);
  const edit=visual.splice(a,b,'替换');
  assert.equal(edit.value,value.replace(word,'替换'));
 }
 assert.equal(projectMarkdown(value,true).text,value);
});
test('editing across inline boundaries preserves surrounding emphasis and destinations',()=>{
 const source='开头**重点**和[链接](https://example.org/)收尾',view=projectMarkdown(source);
 const replace=(phrase,insert)=>{
  const start=view.text.indexOf(phrase);
  return view.splice(view.raw(start),view.raw(start+phrase.length,'left'),insert).value;
 };
 assert.equal(replace('重点',''),'开头和[链接](https://example.org/)收尾');
 assert.equal(replace('链接',''),'开头**重点**和收尾');
 assert.equal(replace('头重','新'),'开新**点**和[链接](https://example.org/)收尾');
 assert.equal(replace('点和链','新'),'开头**重新**[接](https://example.org/)收尾');
});
test('simple GFM tables have editable cells and keep alignments, row breaks and text after the table',()=>{
 const source='段落\n\n| 名称 | 进度 |\n|:-----|----:|\n| A | **就绪** |\n\n尾段';
 const view=projectMarkdown(source);
 assert.equal(view.text,'段落\n\n名称\t进度\nA\t就绪\n\n尾段');
 assert.deepEqual(view.cells.map(c=>source.slice(c.from,c.to)),['名称','进度','A','**就绪**']);
 const start=view.text.indexOf('就绪');
 assert.equal(view.splice(view.raw(start),view.raw(start+2,'left'),'完成').value,source.replace('就绪','完成'));
 assert.equal(view.raw(view.text.indexOf('尾段')),source.indexOf('尾段'));
 assert.deepEqual(projectMarkdown('| a | b |\n|--|--|\n| `code|x` | other |').cells.length,2);
});

test('plain paragraph edits retain exact source mappings for later marks and table cells',()=>{
 let source='甲乙丙\n**重点** [链接](https://example.org)\n\n|名称|说明|\n|-|-|\n|项目|值|';
 const view=projectMarkdown(source);
 for(const [start,end,insert] of [[1,1,'中文🧩&'],[1,3,'替换'],[3,5,''],[0,1,'B']]){
  assert.ok(view.patchText(start,end,insert,(offset,old,local,line)=>{
   assert.equal(offset,0);assert.equal(old,source.split('\n')[0]);
   assert.equal(local,start);assert.equal(line,old.slice(0,start)+insert+old.slice(end));return true;
  }));
  source=source.slice(0,start)+insert+source.slice(end);
  const fresh=projectMarkdown(source);
  assert.equal(view.html,fresh.html);assert.equal(view.text,fresh.text);assert.deepEqual(view.cells,fresh.cells);
  for(let i=0;i<=source.length;i++)assert.equal(view.visible(i),fresh.visible(i));
  for(let i=0;i<=fresh.text.length;i++)assert.equal(view.raw(i),fresh.raw(i));
  const index=source.indexOf('重点');
  assert.deepEqual(view.splice(index,index+2,''),fresh.splice(index,index+2,''));
 }
 for(const insert of ['# ','- ','> ','**','\n','|','<b>','[','~~~']){
  assert.equal(view.patchText(0,0,insert,()=>assert.fail('syntax requires a full projection')),false);
 }
 assert.equal(view.patchText(0,0,'a',()=>false),false);
 assert.equal(view.text,projectMarkdown(source).text);
});
