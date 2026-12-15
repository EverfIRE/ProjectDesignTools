import test from 'node:test';
import assert from 'node:assert/strict';
import {applyOperations, validateProject} from '../public/core/operations.js';
import {createPage, createBlock} from '../public/core/wiki.js';
import {createResource} from '../public/core/resources.js';
import {createWorkbook} from '../public/core/spreadsheet.js';
import {createDefaultHome, createHomeModule} from '../public/core/home.js';

const date='2026-11-05T00:00:00.000Z';
function fixture(){
 const resource=createResource('spreadsheet',{id:'sheet_source',name:'共享表'});
 const blocks=prefix=>[
  createBlock('diagram',{id:prefix+'_graph',docId:'diagram'}),
  createBlock('spreadsheet',{id:prefix+'_sheet',resourceId:resource.id,workbook:resource.workbook}),
  createBlock('image',{id:prefix+'_image',assetId:'shared_image',url:'/api/projects/TRASH_TEST/assets/shared_image'})
 ];
 const home=createDefaultHome();home.modules.push(createHomeModule('content',{id:'home_link',block:createBlock('pageLink',{id:'home_page_link',pageId:'archived'})}));
 return validateProject({id:'TRASH_TEST',name:'回收站测试',revision:7,createdAt:date,updatedAt:date,
  documents:[{id:'diagram',name:'共享图',mode:'graph',source:'',graph:{direction:'LR',nodes:[],edges:[],groups:[]}}],resources:[resource],home,
  pages:[createPage('使用中的页面',{id:'live',createdAt:date,updatedAt:date,blocks:[...blocks('live'),createBlock('pageLink',{id:'live_link',pageId:'archived'})]}),
   createPage('归档父页',{id:'archived',archived:true,createdAt:date,blocks:blocks('archived')}),
   createPage('归档子页',{id:'child',parentId:'archived',archived:true,createdAt:date}),
   createPage('归档孙页',{id:'grandchild',parentId:'child',archived:true,createdAt:date}),
   createPage('归档兄弟页',{id:'sibling',parentId:'archived',archived:true,createdAt:date}),
   createPage('单独归档子页',{id:'live_child',parentId:'live',archived:true,createdAt:date})]});
}
const purge=(pageId='archived',expectedRevision=7)=>({kind:'page:purge',pageId,expectedRevision});
const empty=(expectedRevision=7)=>({kind:'trash:empty',expectedRevision});

test('purge removes an archived subtree atomically and preserves live references and canonical sources',()=>{
 const before=fixture(),snapshot=structuredClone(before),next=applyOperations(before,[purge()],{actor:'编辑者'});
 assert.deepEqual(next.pages.map(page=>page.id),['live','live_child']);
 assert.deepEqual(before,snapshot);assert.deepEqual(next.pages[0],before.pages[0]);
 assert.deepEqual(next.documents,before.documents);assert.deepEqual(next.resources,before.resources);assert.deepEqual(next.home,before.home);
 assert.equal(next.pages[0].blocks.find(block=>block.type==='pageLink').pageId,'archived');
 assert.equal(next.pages[0].blocks.find(block=>block.type==='image').assetId,'shared_image');
 assert.deepEqual(validateProject(next),next,'existing dangling pageLink semantics remain valid');
});
test('purging an archived child preserves its parent and siblings',()=>{
 const next=applyOperations(fixture(),[purge('child')]);
 assert.deepEqual(next.pages.map(page=>page.id),['live','archived','sibling','live_child']);
 assert.equal(next.pages.find(page=>page.id==='sibling').parentId,'archived');
});
test('empty trash removes all archived trees and children without collecting unreferenced sources',()=>{
 const before=fixture();before.pages[0].blocks=[];
 const next=applyOperations(before,[empty()]);
 assert.deepEqual(next.pages.map(page=>page.id),['live']);assert.deepEqual(next.resources,before.resources);assert.deepEqual(next.documents,before.documents);
 assert.deepEqual(next.home,before.home);
 assert.deepEqual(applyOperations(next,[empty()]),next,'emptying an empty bin is a no-op');
});
test('live descendants under archived parents refuse both deletion modes without any partial removal',()=>{
 for(const op of [purge(),empty()]){
  const before=fixture();before.pages.find(page=>page.id==='grandchild').archived=false;
  const snapshot=structuredClone(before);
  assert.throws(()=>applyOperations(before,[op]),error=>error.code==='CONFLICT'&&/未归档/.test(error.message));
  assert.deepEqual(before,snapshot);
 }
});
test('purge refuses live or absent targets, missing/invalid revision and stale revision',()=>{
 const before=fixture();
 for(const op of [purge('live'),purge('missing'),purge('archived',6)])assert.throws(()=>applyOperations(before,[op]),error=>error.code==='CONFLICT');
 for(const expectedRevision of [undefined,null,-1,1.5,'7']){
  for(const kind of ['page:purge','trash:empty'])assert.throws(()=>applyOperations(before,[{kind,pageId:'archived',expectedRevision}]),error=>error.code==='INVALID_REVISION');
 }
});
test('a restore earlier in a batch prevents a later permanent delete of the restored tree',()=>{
 const before=fixture();
 assert.throws(()=>applyOperations(before,[{kind:'page:archive',pageId:'archived',archived:false},purge()]),error=>error.code==='CONFLICT');
 assert.equal(before.pages.find(page=>page.id==='archived').archived,true);
});
function floatWorkbook(resourceId){
 const workbook=createWorkbook();
 workbook.extensions={version:1,views:[],smartTables:[],floating:[{id:'float_one',sheetId:'sheet1',viewId:'foreign_view',resourceId,x:0,y:0,width:320,height:220}]};
 return workbook;
}
test('source removal rejects foreign floating references in resources, page blocks and home blocks',()=>{
 for(const location of ['resource','page','home']){
  const project=fixture();project.pages=[];project.home=createDefaultHome();
  const workbook=floatWorkbook('sheet_source');
  if(location==='resource')project.resources.push(createResource('spreadsheet',{id:'float_host',workbook}));
  if(location==='page')project.pages.push(createPage('内联表',{id:'inline_page',blocks:[createBlock('spreadsheet',{id:'inline_sheet',workbook})]}));
  if(location==='home')project.home.modules.push(createHomeModule('content',{id:'floating_home',block:createBlock('spreadsheet',{id:'home_sheet',workbook})}));
  assert.throws(()=>applyOperations(project,[{kind:'resource:remove',resourceId:'sheet_source'}]),/引用/,location);
 }
});
test('a self-only floating reference does not prevent removal of an otherwise unused source',()=>{
 const project=fixture();project.pages=[];project.home=createDefaultHome();project.resources[0].workbook=floatWorkbook('sheet_source');
 assert.deepEqual(applyOperations(project,[{kind:'resource:remove',resourceId:'sheet_source'}]).resources,[]);
});
