import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoProject} from '../public/wiki-demo.js';
import {renderWikiSidebar,renderWikiTopbar} from '../public/wiki-frame.js';

test('page and graph surfaces retain project navigation while resources use the unified entry',()=>{
 const project=createDemoProject();
 for(const surface of ['wiki','graph'])for(const editable of [false,true]){
  const html=renderWikiSidebar(project,{surface,editable,pageId:project.pages[0].id});
  for(const action of ['home','search-page','bookmarks','recent'])assert.ok(html.includes(`data-action="${action}"`));
  assert.ok(html.includes(`data-open-page="${project.pages[0].id}"`));
  assert.doesNotMatch(html,/data-tree-section="(?:graphs|plots|webgl)"/);
  assert.doesNotMatch(html,/data-action="(?:new-graph|new-plot|new-webgl|import)"/);
  assert.equal(html.includes('data-action="new-page"'),editable);
 }
});

test('standalone resource breadcrumb shows its real title without page-edit controls',()=>{
 const html=renderWikiTopbar(createDemoProject(),{route:'resource',title:'预算 <2026>',access:'edit',role:'editor'});
 assert.match(html,/预算 &lt;2026&gt;/);
 assert.doesNotMatch(html,/data-mode=|data-action="edit-page"/);
});
