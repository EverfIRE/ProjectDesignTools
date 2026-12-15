import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoProject} from '../public/wiki-demo.js';
import {createBlock} from '../public/core/wiki.js';
import {findResourcePage,renderResourcePage} from '../public/resource-page.js';
import {createResource,resourceReferenceBlock} from '../public/core/resources.js';
import {applyOperations} from '../public/core/operations.js';

test('visual board views resolve the live board directly and provide a safe text fallback', () => {
 const resource = createResource('visualBoard', {id:'plans', name:'规划', board:{version:1,elements:[
  {kind:'note',id:'n1',x:10,y:10,w:250,h:120,text:'<周计划>'},
 ]}});
 const project = {id:'project',pages:[],resources:[resource]};
 const standalone = findResourcePage(project, 'resource:plans');
 assert.equal(standalone.source.resource, resource);
 assert.equal(standalone.block, null);
 assert.match(renderResourcePage(project, 'resource:plans'), /&lt;周计划&gt;/);
 project.pages.push({id:'board_page',kind:'board',title:'本周安排',resourceId:'plans'});
 const html = renderResourcePage(project, 'resource:plans');
 assert.match(html, /data-open-page="board_page"/);
 assert.match(html, /本周安排/);
 assert.doesNotMatch(html, /<周计划>|关系图|data-open-resource-editor/);
});

test('legacy inline spreadsheet has an independently addressable view without copying data',()=>{
 const project=createDemoProject(),page=project.pages[0];
 const block=createBlock('spreadsheet',{id:'sheet_view',caption:'预算 <safe>'});
 block.workbook.sheets[0].cells.A1={value:'项目总计'};
 page.blocks.push(block);
 const id=`page:${page.id}:sheet_view`,before=JSON.stringify(project);
 const result=findResourcePage(project,id);
 assert.equal(result.record.title,'预算 <safe>');
 assert.equal(result.block.id,'sheet_view');
 const html=renderResourcePage(project,id,{editable:true});
 assert.match(html,/预算 &lt;safe&gt;/);
 assert.match(html,/项目总计/);
 assert.match(html,/data-open-resource-editor/);
 assert.match(html,/data-open-page="guide"/);
 assert.equal(JSON.stringify(project),before);
});

test('missing and archived sources show a recoverable empty state',()=>{
 const project=createDemoProject(),page=project.pages[0];
 page.blocks.push(createBlock('plot',{id:'old_plot'}));
 page.archived=true;
 assert.equal(findResourcePage(project,`page:${page.id}:old_plot`),null);
 assert.match(renderResourcePage(project,'resource:gone'),/资料已不存在|未找到资料/);
 assert.doesNotMatch(renderResourcePage(project,'resource:gone'),/data-open-resource-editor/);
});

test('reader standalone resource offers viewing without rename or deletion',()=>{
 const project=createDemoProject(),page=project.pages[0];
 page.blocks.push(createBlock('webgl',{id:'simulation',content:'console.log("demo")',language:'javascript'}));
 const html=renderResourcePage(project,`page:${page.id}:simulation`,{editable:false});
 assert.match(html,/只读/);
 assert.doesNotMatch(html,/data-rename-resource|data-delete-resource/);
 assert.match(html,/data-webgl-action="run"/);
});

test('canonical resources open before any embedding and keep the same identity after reuse',()=>{
 const project=createDemoProject(),page=project.pages[0],resource=createResource('spreadsheet',{id:'shared_sheet',name:'公共预算'});
 resource.workbook.sheets[0].cells.A1={value:'共享内容'};
 let next=applyOperations(project,[{kind:'resource:add',resource}]);
 assert.equal(findResourcePage(next,'resource:shared_sheet').block.workbook.sheets[0].cells.A1.value,'共享内容');
 assert.match(renderResourcePage(next,'resource:shared_sheet',{editable:true}),/公共预算|data-rename-resource/);
 next=applyOperations(next,[{kind:'block:add',pageId:page.id,block:resourceReferenceBlock(resource,{id:'sheet_copy'})}]);
 const source=findResourcePage(next,`page:${page.id}:sheet_copy`);
 assert.equal(source.record.id,'resource:shared_sheet');
 assert.equal(source.block.resourceId,'shared_sheet');
 assert.match(renderResourcePage(next,'resource:shared_sheet'),/data-open-page="guide"/);
 next=applyOperations(next,[{kind:'page:archive',pageId:page.id,archived:true}]);
 assert.equal(findResourcePage(next,`page:${page.id}:sheet_copy`).record.id,'resource:shared_sheet');
});
test('opening a resource by ID does not read unrelated resource payloads', () => {
 const project = {id:'project',pages:[],documents:[],resources:[
  {id:'target',name:'图形资料',type:'webgl',language:'javascript',content:'const value = 1;'},
  {id:'unrelated',name:'无关工作簿',type:'spreadsheet',get workbook(){throw new Error('unexpected workbook scan');}},
 ]};
 const result = findResourcePage(project,'resource:target');
 assert.equal(result.record.title,'图形资料');
 assert.equal(result.block.content,'const value = 1;');
});
