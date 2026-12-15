import test from 'node:test';
import assert from 'node:assert/strict';
import {Element} from './helpers/canvas-dom.js';
import * as editor from '../public/wiki-editor.js';
import {createPage,createBlock} from '../public/core/wiki.js';
import {draftKey} from '../public/wiki-drafts.js';
import {COMPONENT_TYPES} from '../public/core/block-placement.js';

function fixture(){
 const add=(parent,tag,attributes={})=>{const el=new Element(tag);for(const [key,value]of Object.entries(attributes))el.setAttribute(key,value);parent?.append(el);return el;};
 const outer=add(null,'body'),root=add(outer,'main'),layout=add(root,'div',{class:'article-layout editing'}),article=add(layout,'article',{class:'article-main'});
 const header=add(article,'header',{class:'article-header'}),grid=add(article,'div',{class:'block-grid'}),footer=add(article,'footer',{class:'article-bottom'}),block=add(grid,'section',{class:'wiki-block'});
 const rail=add(layout,'aside',{class:'article-toc component-rail','data-editor-panel':'project:page'});
 return {outer,root,layout,article,header,grid,footer,block,rail,add};
}
const blank=(target,root)=>{assert.equal(typeof editor.isEditorCanvasBlankTarget,'function','the production blank-canvas predicate is exported');return editor.isEditorCanvasBlankTarget(target,root);};

test('empty canvas, row gaps, unused slots and outer article margins can clear a component selection',()=>{
 const h=fixture();
 for(const target of [h.root,h.layout,h.article,h.header,h.grid,h.footer,h.add(h.grid,'div',{class:'article-empty'})])assert.equal(blank(target,h.root),true);
});

test('component content, handles and both editor-panel views never count as blank canvas',()=>{
 const h=fixture();
 const content=h.add(h.block,'div',{class:'block-content'}),text=h.add(content,'p'),tools=h.add(h.block,'div',{class:'block-tools'}),grip=h.add(tools,'button',{'data-drag-block':'a'});
 const overview=h.add(h.rail,'div',{'data-component-overview':''}),detail=h.add(h.rail,'div',{'data-component-detail':''});
 for(const target of [h.block,content,text,tools,grip,h.rail,overview,detail])assert.equal(blank(target,h.root),false);
});

test('interactive descendants outside components retain their own actions',()=>{
 const h=fixture();
 for(const tag of ['button','a','input','textarea','select','summary','label','dialog']){
  const control=h.add(h.header,tag),child=h.add(control,'span');
  assert.equal(blank(control,h.root),false,tag);assert.equal(blank(child,h.root),false,`${tag} descendant`);
 }
 for(const attributes of [{contenteditable:'true'},{role:'button'},{role:'tab'}]){
  const control=h.add(h.article,'div',attributes);assert.equal(blank(h.add(control,'span'),h.root),false);
 }
});

test('reading, another page surface, detached targets and invalid targets cannot clear this editor',()=>{
 const h=fixture(),elsewhere=h.add(h.outer,'div');
 for(const target of [null,{},new Element('div'),elsewhere])assert.equal(blank(target,h.root),false);
 h.layout.className='article-layout reading';assert.equal(blank(h.grid,h.root),false);
 h.layout.remove();assert.equal(blank(h.root,h.root),false);
});

test('selection shows its draft details, and clearing returns all components without changing saved content',()=>{
 const block=createBlock('markdown',{id:'block_text',content:'已保存正文'}),page=createPage('页面信息',{id:'page_text',blocks:[block]});
 const project={id:'project_text',pages:[page],documents:[]},before=structuredClone(project);
 const drafts={[draftKey(page.id,block.id,'content')]:{pageId:page.id,blockId:block.id,field:'content',value:'尚未确认的草稿'}};
 const selected=editor.renderArticle(page,project,{editing:true,selectedBlockId:block.id,drafts}).html;
 assert.match(selected,/<div[^>]*data-component-overview[^>]*hidden/);
 assert.match(selected,/data-action="clear-block-selection"/);
 assert.match(selected,/data-inspector-block="block_text"/);assert.match(selected,/尚未确认的草稿/);
 assert.equal((selected.match(/data-component-type=/g)||[]).length,COMPONENT_TYPES.length,'hidden palette stays mounted for existing-block drag placement');
 const clear=editor.renderArticle(page,project,{editing:true,drafts}).html;
 assert.match(clear,/<div[^>]*data-component-overview[^>]*>/);
 assert.doesNotMatch(clear,/<div[^>]*data-component-overview[^>]*hidden/);
 assert.doesNotMatch(clear,/data-component-detail|data-inspector-block|data-selected-block-action/);
 assert.match(clear,/<details[^>]*data-component-palette[^>]*open/);
 assert.match(clear,/data-page-field="title"/);assert.match(clear,/尚未确认的草稿/);
 assert.deepEqual(project,before);
});

test('a remotely removed selected block returns to the overview instead of leaving empty details',()=>{
 const page=createPage('页面',{blocks:[]}),html=editor.renderArticle(page,{id:'p',pages:[page],documents:[]},{editing:true,selectedBlockId:'removed'}).html;
 assert.match(html,/data-editor-block=""/);
 assert.doesNotMatch(html,/<div[^>]*data-component-overview[^>]*hidden|data-component-detail/);
});
