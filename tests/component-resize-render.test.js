import test from 'node:test';
import assert from 'node:assert/strict';
import {createBlock,createPage} from '../public/core/wiki.js';
import {COMPONENT_TYPES} from '../public/core/block-placement.js';
import {COMPONENT_RESIZE_HANDLES} from '../public/core/component-size.js';
import {componentSizeAttributes,renderResizeHandles} from '../public/component-resize.js';
import {renderArticle} from '../public/wiki-editor.js';
import {renderBlock} from '../public/wiki-content.js';

const page=createPage('组件尺寸',{id:'page_size_render',blocks:COMPONENT_TYPES.map((type,index)=>createBlock(type,{id:`block_${type}`,span:index%12+1,height:32+index*100}))});
const project={pages:[page],documents:[]};

test('all supported block types expose eight accessible resize handles only while editing',()=>{
 const before=structuredClone(project),editing=renderArticle(page,project,{editing:true}).html,reading=renderArticle(page,project).html;
 for(const block of page.blocks){
  const handles=[...editing.matchAll(new RegExp(`data-resize-component="${block.id}" data-resize-handle="(.*?)"`,'g'))].map(match=>match[1]);
  assert.deepEqual(handles,COMPONENT_RESIZE_HANDLES);
  assert.ok(editing.includes(`data-component-size="${block.id}" data-component-span="${block.span}" data-component-height="${block.height}"`));
  assert.ok(reading.includes(`data-component-size="${block.id}" data-component-span="${block.span}" data-component-height="${block.height}"`));
 }
 assert.equal((editing.match(/class="component-resize-handle /g)||[]).length,COMPONENT_TYPES.length*COMPONENT_RESIZE_HANDLES.length);
 assert.doesNotMatch(reading,/data-resize-handle=|component-resize-handles/);
 assert.deepEqual(project,before);
});

test('sizing wraps the original visual and authored content for both reading and editing',()=>{
 for(const editing of [false,true]){
  const article=renderArticle(page,project,{editing}).html;
  for(const block of page.blocks){
   const content=renderBlock(block,project,{prefix:page.id,editable:editing&&['markdown','callout','diagram','model','pdf'].includes(block.type)}).html;
   assert.ok(article.includes(`<div class="block-content component-size-content">${content}</div>`),`${block.type} retains original content inside the sized viewport`);
  }
 }
});

test('automatic heights omit the fixed-size style and explicit sizes use whole validated CSS values',()=>{
 for(const height of [undefined,null]){
  const attrs=componentSizeAttributes({id:'module_note',span:5,height});
  assert.match(attrs,/data-component-height="auto"/);assert.match(attrs,/--component-span:5/);assert.doesNotMatch(attrs,/--component-height:/);
 }
 assert.match(componentSizeAttributes({id:'module_note',span:1,height:32}),/--component-height:32px/);
 assert.match(componentSizeAttributes({id:'module_note',span:12,height:2400}),/--component-height:2400px/);
 const invalid=componentSizeAttributes({id:'bad" onclick="alert(1)',span:'2; color:red',height:'100px;position:fixed'});
 assert.doesNotMatch(invalid,/onclick="|color:red|position:fixed/);assert.match(invalid,/--component-span:12/);assert.match(invalid,/data-component-height="auto"/);
});

test('handle labels expose current width, height, direction and keyboard instructions without injecting labels as markup',()=>{
 const html=renderResizeHandles({id:'module_note',label:'说明 <img src=x>',span:7,height:180});
 assert.equal((html.match(/<button /g)||[]).length,8);assert.equal((html.match(/type="button"/g)||[]).length,8);
 assert.equal((html.match(/aria-label="调整说明 &lt;img src=x&gt;/g)||[]).length,8);
 assert.match(html,/宽度 7\/12，高度 180 像素/);assert.match(html,/Enter 保存，Escape 取消/);assert.doesNotMatch(html,/<img\b/);
 assert.match(renderResizeHandles({id:'module_note',span:6}),/高度 自动/);
});
