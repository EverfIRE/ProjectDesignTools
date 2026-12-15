import test from 'node:test';
import assert from 'node:assert/strict';
import { indentText, continueText } from '../public/wiki-smart-text.js';
import { renderMarkdown } from '../public/wiki-render.js';

test('paragraph indentation stays visible in Markdown without becoming a code block',()=>{
  const result=indentText('第一段\n\n第二段',0,8);
  assert.equal(result.value,'　　第一段\n\n　　第二段');
  const html=renderMarkdown(result.value).html;
  assert.ok(html.includes('　　第一段'));assert.doesNotMatch(html,/<pre>/);
  assert.equal(indentText(result.value,0,result.value.length,-1).value,'第一段\n\n第二段');
});
test('list indent supports nested ordered lists and excludes the next unselected line',()=>{
  const value='1. 第一项\n2. 第二项\n3. 第三项';
  const start=value.indexOf('2.'),end=value.indexOf('3.');
  const nested=indentText(value,start,end);
  assert.equal(nested.value,'1. 第一项\n   2. 第二项\n3. 第三项');
  assert.equal(indentText(nested.value,nested.start,nested.end,-1).value,value);
  const mixed='1. 父项\n- 子项',child=mixed.indexOf('-');
  const mixedNested=indentText(mixed,child,mixed.length);
  assert.equal(mixedNested.value,'1. 父项\n   - 子项');
  assert.equal(indentText(mixedNested.value,mixedNested.start,mixedNested.end,-1).value,mixed);
});
test('Enter continues numbered and task lists and exits an empty list',()=>{
  for(const [text,expected] of [['9. 条目','9. 条目\n10. '],['  - [x] 完成','  - [x] 完成\n  - [ ] '],['- ',''],['　　正文','　　正文\n\n　　']])assert.equal(continueText(text,text.length,text.length).value,expected);
});
test('soft breaks, selections and fenced code keep the intended content',()=>{
  assert.equal(continueText('　　正文',4,4,{soft:true}).value,'　　正文  \n　　');
  const fenced='```js\n  const a = 1;';
  assert.equal(continueText(fenced,fenced.length,fenced.length).value,fenced+'\n  ');
  assert.equal(indentText('```js\na();\n```',6,10).value,'```js\n  a();\n```');
  assert.equal(continueText('前面选中后面',2,4).value,'前面\n\n后面');
});
