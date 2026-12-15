import test from 'node:test';
import assert from 'node:assert/strict';
import {renderWikiSidebar,renderWikiTopbar} from '../public/wiki-frame.js';
import {createDemoProject} from '../public/wiki-demo.js';
import {createPage} from '../public/core/wiki.js';

function projectFixture(){
 const project=createDemoProject();project.id='local_navigation';
 project.pages=[
  createPage('函数 <自定义>',{id:'page_plot',blocks:[{id:'plot_one',type:'plot'}]}),
  createPage('WebGL 案例 · 我的标题',{id:'page_webgl',blocks:[{id:'webgl_one',type:'webgl'}]}),
  createPage('归档案例',{id:'page_archived',archived:true,blocks:[{id:'webgl_archived',type:'webgl'}]}),
 ];
 return project;
}

for(const surface of ['wiki','graph'])test(`${surface} navigation keeps each real page once and leaves resource collections to the library`,()=>{
 const project=projectFixture(),before=structuredClone(project);
 const html=renderWikiSidebar(project,{surface,pageId:'page_webgl',editable:true});
 const treeId=surface==='graph'?'graph-page-list':'project-pages-tree';
 const pages=new RegExp(`<nav id="${treeId}"[^>]*>([\\s\\S]*?)<\\/nav>`).exec(html)?.[1];
 assert.ok(pages,'the shared sidebar must retain the real page tree');
 assert.match(pages,/函数 &lt;自定义&gt;/);
 assert.match(pages,/WebGL 案例 · 我的标题/);
 for(const id of ['page_plot','page_webgl'])assert.equal((html.match(new RegExp(`data-open-page="${id}"`,'g'))||[]).length,1,'a page must not be duplicated in a removed resource category');
 assert.doesNotMatch(pages,/page_archived/);
 const menu=/<details class="page-create-types">([\s\S]*?)<\/details>/.exec(html);
 assert.ok(menu,'page creation belongs in one disclosure');
 assert.match(menu[1],/<summary[^>]*aria-label="新建页面"/);
 assert.deepEqual([...menu[1].matchAll(/data-action="(new-[^"]+)"/g)].map(match=>match[1]),
  ['new-page','new-spreadsheet-page','new-smart-table-page','new-board-page']);
 assert.doesNotMatch(html.replace(menu[0],''),/data-action="new-(?:page|spreadsheet-page|smart-table-page|board-page)"/);
 assert.doesNotMatch(html,/data-tree-section="(?:graphs|plots|webgl)"|id="project-(?:graphs|plots|webgl)-tree"/);
 assert.doesNotMatch(html,/data-action="(?:plots|webgl|new-graph|new-plot|new-webgl|import|resources|resource-library)"/);
 assert.deepEqual(project,before,'navigation labels must not rewrite project content');
});

test('page tree still collapses and readers have no creation, import or page-drag controls',()=>{
 const html=renderWikiSidebar(projectFixture(),{editable:false,collapsed:new Set(['section:pages','section:plots','section:webgl'])});
 assert.match(html,/data-tree-section="pages" aria-expanded="false"/);
 assert.match(html,/<nav id="project-pages-tree"[^>]* hidden>/);
 assert.match(html,/data-open-page="page_plot"/);
 assert.doesNotMatch(html,/data-tree-section="(?:graphs|plots|webgl)"/);
 assert.doesNotMatch(html,/class="page-create-types"|data-action="(?:new-(?:page|graph|plot|webgl)|import)"|draggable="true"/);
});

test('rendering preview topbar uses the current section name and preserves a user page title',()=>{
 const project=projectFixture();
 assert.match(renderWikiTopbar(project,{route:'webgl'}),/class="current">渲染预览<\/span>/);
 assert.match(renderWikiTopbar(project,{route:'page',pageId:'page_webgl'}),/class="current">WebGL 案例 · 我的标题<\/span>/);
});
