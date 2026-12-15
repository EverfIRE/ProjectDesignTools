import {APP_VERSION} from '../public/core/app-version.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {renderWikiSidebar,renderWikiTopbar} from '../public/wiki-frame.js';
import {createDemoProject} from '../public/wiki-demo.js';

test('shared reader frame reflects real project, current page, collapsed navigation and access',()=>{
 const project=createDemoProject();project.name='资料 <safe>';
 const page=project.pages.find(page=>!page.archived);
 const sidebar=renderWikiSidebar(project,{route:'page',pageId:page.id,collapsed:new Set(),editable:false,shared:true,bookmarkCount:2});
 assert.match(sidebar,/资料 &lt;safe&gt;/);assert.match(sidebar,/络简/);assert.ok(sidebar.includes(`class="version">${APP_VERSION}</span>`));
 assert.ok(sidebar.includes(`data-tree-page="${page.id}"`));assert.match(sidebar,/nav-count">2/);assert.doesNotMatch(sidebar,/draggable="true"/);
 const topbar=renderWikiTopbar(project,{route:'page',pageId:page.id,mode:'read',access:'authenticate',shared:true,role:'reader'});
 assert.ok(topbar.includes(page.title));assert.match(topbar,/role="tablist"/);assert.match(topbar,/使用编辑密码进入编辑模式/);
});

test('shared reader frame supports a document heading without an invented page',()=>{
 const project=createDemoProject();
 const topbar=renderWikiTopbar(project,{route:'document',title:'流程 <safe>',shared:true,role:'reader'});
 assert.match(topbar,/流程 &lt;safe&gt;/);assert.doesNotMatch(topbar,/role="tablist"/);
});
