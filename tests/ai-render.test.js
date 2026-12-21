import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareSnapshot, renderSnapshotMarkup } from '../public/ai-render.js';
import { renderArticle } from '../public/wiki-editor.js';
import { renderHomePage } from '../public/wiki-home.js';
import { renderBlock } from '../public/wiki-content.js';
import { createDefaultHome, createHomeModule } from '../public/core/home.js';
import { createBlock } from '../public/core/wiki.js';
import { createResource } from '../public/core/resources.js';
import { esc } from '../public/wiki-ui.js';
import { installCanvasDOM } from './helpers/canvas-dom.js';

const fixture=()=>({id:'fixture',name:'文枢测试',revision:7,createdAt:'2025-01-01T00:00:00.000Z',updatedAt:'2025-01-01T00:00:00.000Z',home:createDefaultHome(),pages:[{id:'notes',title:'项目资料 <safe>',icon:'📄',summary:'摘要',tags:[],parentId:null,order:0,archived:false,createdAt:'2025-01-01T00:00:00.000Z',updatedAt:'2025-01-01T00:00:00.000Z',blocks:[{id:'body',type:'markdown',content:'## 正文\n\n**原有阅读渲染**',span:12}]}],documents:[{id:'flow',name:'流程 <safe>',mode:'text',source:'flowchart LR\n A-->B',graph:{direction:'LR',nodes:[],edges:[],groups:[]}}]});

test('snapshot page and home use the existing shared reader renderers',()=>{
 const page=prepareSnapshot({project:fixture(),target:{kind:'page',id:'notes'}});
 assert.equal(renderSnapshotMarkup(page),renderArticle(page.page,page.project).html);
 const home=prepareSnapshot({project:fixture(),target:{kind:'home'}});
 assert.equal(renderSnapshotMarkup(home),renderHomePage(home.project,{withPalette:true}));
 assert.equal(page.project.revision,7);
 assert.match(renderSnapshotMarkup(page),/项目资料 &lt;safe&gt;/);
});

function typedFixture(kind){
 const project=fixture();
 const page={...project.pages[0],id:'typed',kind,title:'专用页 <safe>',icon:'📊',summary:'专用摘要 <safe>',tags:['标签 <safe>'],updatedBy:'页面作者 <safe>',blocks:[]};
 if(kind==='spreadsheet'){
  const resource=createResource('spreadsheet',{id:'budget',name:'规范工作簿',createdAt:page.createdAt});
  Object.assign(resource.workbook.sheets[0],{rowCount:2,columnCount:2,cells:{A1:{value:21},B1:{value:null,formula:'=A1*2'},A2:{value:'预算 <safe>'}}});
  project.resources=[resource];page.resourceId=resource.id;
 }else page.docId='flow';
 project.pages.push(page);
 return project;
}

test('typed spreadsheet snapshots show the canonical calculated read-only sheet and preserve page metadata',()=>{
 const project=typedFixture('spreadsheet'),original=structuredClone(project);
 const snapshot=prepareSnapshot({project,target:{kind:'page',id:'typed'}}),before=structuredClone(snapshot.project);
 const markup=renderSnapshotMarkup(snapshot);
 assert.match(markup,/data-spreadsheet-view/);
 assert.match(markup,/data-cell="B1"[^>]*aria-readonly="true"><span>42<\/span>/);
 assert.match(markup,/预算 &lt;safe&gt;/);
 for(const text of ['专用页 &lt;safe&gt;','专用摘要 &lt;safe&gt;','标签 &lt;safe&gt;','页面作者 &lt;safe&gt;','📊'])assert.ok(markup.includes(text),text);
 assert.equal(markup.match(/<header class="article-header">[\s\S]*?<\/header>/)[0],renderArticle(snapshot.page,snapshot.project).html.match(/<header class="article-header">[\s\S]*?<\/header>/)[0]);
 assert.doesNotMatch(markup,/article-empty|typed-spreadsheet-editor|data-ws-open|aria-readonly="false"|data-resize-handle/);
 assert.deepEqual(snapshot.page.blocks,[]);
 assert.deepEqual(snapshot.project,before);
 assert.deepEqual(project,original);
 project.resources[0].workbook.sheets[0].cells.A1.value=100;
 assert.match(renderSnapshotMarkup(snapshot),/data-cell="B1"[^>]*><span>42<\/span>/,'later source changes must not enter this frozen snapshot');
});

test('typed graph snapshots resolve legacy Mermaid documents without losing the page header',()=>{
 const project=typedFixture('graph'),original=structuredClone(project);
 const snapshot=prepareSnapshot({project,target:{kind:'page',id:'typed'}}),markup=renderSnapshotMarkup(snapshot);
 assert.match(markup,/class="wiki-mermaid"/);
 assert.match(markup,/flowchart LR\n A--&gt;B/);
 assert.match(markup,/流程 &lt;safe&gt;/);
 assert.match(markup,/<h1 class="article-title">专用页 &lt;safe&gt;<\/h1>/);
 assert.match(markup,/页面作者 &lt;safe&gt;/);
 assert.doesNotMatch(markup,/article-empty|typed-graph-page|data-graph-link="flow"/);
 assert.equal(snapshot.page.blocks[0].docId,'flow');
 assert.equal(snapshot.page.kind,'document');
 assert.deepEqual(project,original);
});

test('typed graph snapshots render canonical nodes and edges through the existing noninteractive SVG renderer',t=>{
 const env=installCanvasDOM();t.after(()=>env.restore());
 const descriptor=Object.getOwnPropertyDescriptor(globalThis,'XMLSerializer');
 t.after(()=>descriptor?Object.defineProperty(globalThis,'XMLSerializer',descriptor):delete globalThis.XMLSerializer);
 globalThis.XMLSerializer=class{
  serializeToString(element){
   const attrs=[...element.attributes].map(([key,value])=>` ${key}="${esc(value)}"`).join('');
   return `<${element.tagName}${attrs}>${esc(element.textContent||'')}${element.children.map(child=>this.serializeToString(child)).join('')}</${element.tagName}>`;
  }
 };
 const project=typedFixture('graph'),document=project.documents[0];
 document.mode='graph';document.source='';
 document.graph.nodes=[{id:'start',label:'源节点 <safe>',x:0,y:0,width:160,height:64,shape:'rect',color:'mint'},{id:'finish',label:'完成',x:300,y:0,width:160,height:64,shape:'rect',color:'blue'}];
 document.graph.edges=[{id:'relation',source:'start',target:'finish',label:'下一步',style:'solid',direction:'forward'}];
 const original=structuredClone(project),snapshot=prepareSnapshot({project,target:{kind:'page',id:'typed'}}),markup=renderSnapshotMarkup(snapshot);
 assert.match(markup,/class="embedded-graph"><svg/);
 assert.match(markup,/data-node="start"/);assert.match(markup,/源节点 &lt;safe&gt;/);
 assert.match(markup,/data-edge="relation"/);assert.match(markup,/下一步/);
 assert.match(markup,/aria-label="关系图表"/);
 assert.doesNotMatch(markup,/article-empty|typed-graph-page|双击空白处添加节点|role="button"/);
 assert.equal(snapshot.page.blocks[0].docId,'flow');assert.deepEqual(project,original);
});

test('ordinary page and home snapshots keep saved dimensions and the current reading canvas geometry',()=>{
 const project=fixture();
 Object.assign(project.pages[0].blocks[0],{span:7,height:321});
 project.home.modules.push(createHomeModule('content',{id:'sized_home',span:5,height:240,block:createBlock('markdown',{id:'home_note',content:'首页固定高度'})}));
 const original=structuredClone(project),page=renderSnapshotMarkup(prepareSnapshot({project,target:{kind:'page',id:'notes'}}));
 const home=renderSnapshotMarkup(prepareSnapshot({project,target:{kind:'home'}}));
 assert.match(page,/data-component-span="7" data-component-height="321" style="--component-span:7;--component-height:321px;?"/);
 assert.match(home,/class="project-home"/);
 assert.doesNotMatch(home,/home-with-palette/);
 assert.match(home,/data-component-size="sized_home" data-component-span="5" data-component-height="240" style="--component-span:5;--component-height:240px;?"/);
 assert.match(home,/class="home-module-preview component-size-content"/);
 assert.match(home,/首页固定高度/);
 for(const markup of [page,home])assert.doesNotMatch(markup,/data-resize-handle|home-is-editing|home-component-rail|data-home-command="save"/);
 assert.deepEqual(project,original);
});

test('document snapshot embeds the same diagram renderer and escapes its title',()=>{
 const snapshot=prepareSnapshot({project:fixture(),target:{kind:'document',id:'flow'}});
 const markup=renderSnapshotMarkup(snapshot);
 assert.ok(markup.includes(renderBlock(snapshot.block,snapshot.project,{prefix:'document-flow'}).html));
 assert.match(markup,/流程 &lt;safe&gt;/);
 assert.match(markup,/flowchart LR/);
});

test('snapshot preparation rejects missing, archived, and unsupported targets without changing its input',()=>{
 const project=fixture(),original=structuredClone(project);
 for(const target of [{kind:'invalid'},{kind:'page',id:'missing'},{kind:'document',id:'missing'},{kind:'page'}])assert.throws(()=>prepareSnapshot({project,target}),error=>typeof error.code==='string');
 project.pages[0].archived=true;
 assert.throws(()=>prepareSnapshot({project,target:{kind:'page',id:'notes'}}),error=>error.code==='TARGET_NOT_FOUND');
 project.pages[0].archived=false;
 prepareSnapshot({project,target:{kind:'home'}});
 assert.deepEqual(project,original);
});
