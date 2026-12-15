import {collectProjectResources} from '../public/core/resource-index.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {renderWikiSidebar} from '../public/wiki-frame.js';
import {createDemoProject} from '../public/wiki-demo.js';
import {createBlock,createPage} from '../public/core/wiki.js';
import {validateProject} from '../public/core/operations.js';
import {pageToMarkdown} from '../public/wiki-render.js';
import {importMarkdown} from '../public/wiki-import.js';

test('graph surface retains workspace navigation and page links without duplicate resource sections',()=>{
 const project=createDemoProject(),before=structuredClone(project);
 const html=renderWikiSidebar(project,{surface:'graph',route:'graph',documentId:'dependencies',editable:true});
 for(const name of ['项目首页','搜索资料','我的收藏','最近阅读','项目页面'])assert.ok(html.includes(name),name);
 assert.match(html,/id="graph-page-list"/);
 for(const page of project.pages.filter(page=>!page.archived))assert.ok(html.includes(`data-open-page="${page.id}"`),page.title);
 assert.doesNotMatch(html,/图表工作台|下载项目|data-tree-section="(?:graphs|plots|webgl)"|data-action="import"/);
 assert.deepEqual(project,before,'removing sidebar groups must not delete the underlying resources or user content');
});

test('WebGL source stays inert project content and survives Markdown export/import',()=>{
 const project=createDemoProject(),source='const gl = canvas.getContext("webgl");\n// </script> <script>parent.alert(1)</script>\ngl.clearColor(1,0,0,1);';
 const page=createPage('交互案例',{blocks:[createBlock('webgl',{content:source,language:'javascript'})]});
 project.pages.push(page);
 const clean=validateProject(project);assert.equal(clean.pages.at(-1).blocks[0].content,source);
 const markdown=pageToMarkdown(page,project);assert.match(markdown,/wenshu-webgl/);
 const imported=importMarkdown(markdown,'案例.md',project);assert.equal(imported.page.blocks[0].type,'webgl');assert.equal(imported.page.blocks[0].content,source);
});

test('unconfigured structured blocks stay empty in storage, indexes and Markdown snapshots',()=>{
 const project=createDemoProject(),types=['diagram','spreadsheet','smartTable','plot','webgl'];
 const page=createPage('待配置资料',{id:'blank_sources',blocks:types.map(type=>createBlock(type,{unconfigured:true,caption:'保留说明'}))});
 const clean=validateProject({...project,pages:[...project.pages,page]});
 const persisted=clean.pages.find(item=>item.id===page.id);
 assert.equal(collectProjectResources(clean).some(record=>record.pageId===page.id),false);
 const markdown=pageToMarkdown(persisted,clean);
 assert.doesNotMatch(markdown,/wenshu-plot|wenshu-webgl|```mermaid/);
 const decoded=importMarkdown(markdown,'待配置资料.md',project);
 assert.deepEqual(decoded.page.blocks.map(block=>[block.type,block.unconfigured,block.caption]),types.map(type=>[type,true,'保留说明']));
 assert.ok(decoded.page.blocks.every(block=>!block.workbook&&!block.smartTable&&!block.plot&&!block.content));
});
