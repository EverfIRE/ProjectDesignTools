import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoProject} from '../public/wiki-demo.js';
import {createBlock} from '../public/core/wiki.js';
import {createDefaultHome,createHomeModule} from '../public/core/home.js';
import {collectProjectResources} from '../public/core/resource-index.js';
import {applyOperations} from '../public/core/operations.js';
import {createResource} from '../public/core/resources.js';
import {createSmartDocument} from '../public/core/smart-document.js';
import {isResourceShortcut,resolveResource,resourceURL,resourceInsertOperations,resourceDeletionOperations,captureResourceSession,matchesResourceSession} from '../public/resource-actions.js';

test('a library graph deletion requires confirmation again after a concurrent project change',()=>{
 const project=createDemoProject();
 const docId='deletion_test';
 const withGraph=applyOperations(project,[{kind:'doc:add',document:{...project.documents[0],id:docId}}]);
 const operations=resourceDeletionOperations(withGraph,{kind:'graph',projectId:project.id,docId});
 assert.equal(applyOperations(withGraph,operations).documents.some(doc=>doc.id===docId),false);
 assert.throws(()=>applyOperations({...withGraph,revision:withGraph.revision+1},operations),/工程已更新/);
});
test('a smart table linked from another smart table cannot be deleted through the library',()=>{
 const project=createDemoProject();
 const source=createResource('smartTable',{id:'relation_source',name:'关联来源'});
 const smartTable=createSmartDocument();
 smartTable.tables[0].fields.push({id:'source_link',title:'关联来源',type:'recordLink',
  recordLinkSettings:{sourceResourceId:source.id,tableId:source.smartTable.tables[0].id,multiple:false}});
 const linked=createResource('smartTable',{id:'relation_target',name:'引用智能表格',smartTable});
 const withLink=applyOperations(project,[{kind:'resource:add',resource:source},{kind:'resource:add',resource:linked}]);
 assert.throws(()=>resourceDeletionOperations(withLink,{kind:'smartTable',projectId:project.id,resourceId:source.id}),/其他智能表格仍关联/);
});

test('inline resources delete the exact page block or home module',()=>{
 const project=createDemoProject(),page=project.pages[0];
 const markdown=createBlock('markdown',{id:'keep_text',content:'正文继续保留'});
 const diagram=createBlock('diagram',{id:'inline_mermaid',content:'graph TD; A-->B;',language:'mermaid'});
 const plot=createHomeModule('content',{id:'inline_plot',block:{type:'plot',id:'plot_block'}});
 page.blocks=[markdown,diagram];
 project.home={...createDefaultHome(),modules:[...createDefaultHome().modules,plot]};
 const records=collectProjectResources(project);
 for(const id of [`page:${page.id}:${diagram.id}`,`home:${plot.id}:${plot.block.id}`]){
  const current=records.find(item=>item.id===id);
  const ops=resourceDeletionOperations(project,current);
  const after=applyOperations(project,ops);
  assert.equal(collectProjectResources(after).some(item=>item.id===id),false);
  assert.equal(after.pages[0].blocks[0].content,markdown.content);
  assert.equal(after.home.modules.some(module=>module.id==='home_search'),true);
  assert.throws(()=>applyOperations({...project,revision:project.revision+1},ops),/工程已更新/);
 }
});

test('media deletion removes matching references across page and home without losing surrounding prose',()=>{
 const project=createDemoProject(),page=project.pages[0];
 const assetId='a_'+'a'.repeat(32),url=`local-asset:${assetId}`,other='/assets/knowledge-overview.png';
 const photo=createBlock('image',{id:'remove_photo',url,assetId});
 const text=createBlock('markdown',{id:'keep_text',content:`前文 ![本图](${url}#preview) 后文 [保留下载](${url}) ![另一张](${other})`});
 const movie=createHomeModule('content',{id:'remove_movie',block:{type:'video',url:'https://example.test/video.mp4',id:'movie_block'}});
 const homePhoto=createHomeModule('content',{id:'same_photo',block:{type:'image',url:`${url}?view=2`,assetId,id:'photo_block'}});
 page.blocks=[photo,text];
 project.home=createDefaultHome();
 project.home.modules.push(movie,homePhoto);
 const photoRecord=collectProjectResources(project).find(record=>record.blockId===photo.id);
 const operations=resourceDeletionOperations(project,photoRecord);
 let after=applyOperations(project,operations);
 assert.equal(after.pages[0].blocks.length,1);
 assert.equal(after.pages[0].blocks[0].content,`前文  后文 [保留下载](${url}) ![另一张](${other})`);
 assert.equal(after.home.modules.some(module=>module.id===homePhoto.id),false);
 assert.throws(()=>applyOperations({...project,revision:project.revision+1},operations),/工程已更新/);
 const movieRecord=collectProjectResources(after).find(record=>record.blockId===movie.block.id);
 after=applyOperations(after,resourceDeletionOperations(after,movieRecord));
 assert.equal(after.home.modules.some(module=>module.id===movie.id),false);
 photo.url=other;photo.assetId='';
 assert.throws(()=>resourceDeletionOperations(project,photoRecord),/资料已改变/);
});

function fixture(type='spreadsheet'){
 const project=createDemoProject(),page=project.pages.find(p=>!p.archived);
 const block=createBlock(type,{caption:'源资料',content:type==='webgl'?'const gl = canvas.getContext("webgl");':'',language:type==='webgl'?'javascript':''});
 page.blocks.push(block);
 return {project,page,block,record:{kind:type,projectId:project.id,pageId:page.id,blockId:block.id}};
}
test('resource shortcut supports Control/Command + Alt + physical M and ignores composition',()=>{
 assert.equal(isResourceShortcut({ctrlKey:true,altKey:true,code:'KeyM'}),true);
 assert.equal(isResourceShortcut({metaKey:true,altKey:true,key:'µ',code:'KeyM'}),true);
 for(const patch of [{altKey:false},{shiftKey:true},{isComposing:true},{repeat:true}])assert.equal(isResourceShortcut({ctrlKey:true,altKey:true,code:'KeyM',...patch}),false);
});
test('resource insertion copies current saved structured content without aliasing the source',()=>{
 const {project,page,block,record}=fixture();
 block.workbook.sheets[0].name='最新表页';
 const ops=resourceInsertOperations(project,record,{pageId:page.id,afterId:page.blocks[0].id,writable:true,mode:'copy'});
 const added=ops.find(op=>op.kind==='block:add').block;
 assert.notEqual(added.id,block.id);
 assert.equal(added.workbook.sheets[0].name,'最新表页');
 added.workbook.sheets[0].name='副本表页';
 assert.equal(block.workbook.sheets[0].name,'最新表页');
 const updated=applyOperations(project,ops);
 assert.equal(updated.pages.find(p=>p.id===page.id).blocks[1].id,added.id);
 assert.equal(project.pages.find(p=>p.id===page.id).blocks.length+1,updated.pages.find(p=>p.id===page.id).blocks.length);
});
test('WebGL copies source and language; project graph insertion keeps a reference',()=>{
 const {project,page,block,record}=fixture('webgl');
 const webgl=resourceInsertOperations(project,record,{pageId:page.id,writable:true,mode:'copy'})[0].block;
 assert.equal(webgl.content,block.content);assert.equal(webgl.language,'javascript');
 const graph=resourceInsertOperations(project,{kind:'graph',projectId:project.id,docId:project.documents[0].id},{pageId:page.id,writable:true})[0].block;
 assert.equal(graph.type,'diagram');assert.equal(graph.docId,project.documents[0].id);
 assert.equal(project.documents.length,applyOperations(project,[{kind:'block:add',pageId:page.id,block:graph}]).documents.length);
});
test('homepage and inline diagram resources resolve to their actual source',()=>{
 const {project,page}=fixture();
 const block=createBlock('diagram',{content:'graph TD; A-->B;',language:'mermaid'});
 page.blocks.push(block);
 const inline={kind:'graph',projectId:project.id,pageId:page.id,blockId:block.id};
 assert.equal(resolveResource(project,inline).block,block);
 const homeBlock=createBlock('plot');
 project.home=createDefaultHome();project.home.modules.push({id:'m_plot_test',type:'content',span:12,block:homeBlock});
 const home={kind:'plot',projectId:project.id,homeModuleId:'m_plot_test',blockId:homeBlock.id};
 const session={project,isShared:true,room:{projectId:project.id}};
 const url=new URL(resourceURL(session,home),'http://localhost');
 assert.equal(url.searchParams.get('project'),project.id);
 assert.equal(url.hash,`#/resource/${encodeURIComponent(`home:m_plot_test:${homeBlock.id}`)}`);
 assert.equal(new URL(resourceURL({...session,isShared:false},inline),'http://localhost').hash,`#/resource/${encodeURIComponent(`page:${page.id}:${block.id}`)}`);
});
test('readonly, stale sources, archived pages, stale target and invalid destination are rejected',()=>{
 const {project,page,block,record}=fixture();
 const options={pageId:page.id,writable:true};
 assert.throws(()=>resourceInsertOperations(project,record,{...options,writable:false}),/编辑权限/);
 assert.throws(()=>resolveResource(project,{...record,projectId:'other'}),/工程已改变/);
 assert.throws(()=>resourceInsertOperations(project,record,{...options,afterId:'removed'}),/位置已改变/);
 assert.throws(()=>resourceInsertOperations(project,record,{...options,pageId:'removed'}),/页面/);
 block.type='markdown';assert.throws(()=>resolveResource(project,record),/类型已改变/);
 block.type='spreadsheet';page.archived=true;assert.throws(()=>resolveResource(project,record),/不存在/);
});
test('async insertion identity separates identical project IDs in different storage and connection contexts',()=>{
 const session={project:{id:'same'},workspace:{workspaceId:'w1'},isShared:false,activeLocalProjectId:'local1'};
 const origin=captureResourceSession(session);
 assert.equal(matchesResourceSession(session,origin),true);
 session.project={id:'same',revision:2};assert.equal(matchesResourceSession(session,origin),true);
 session.isShared=true;assert.equal(matchesResourceSession(session,origin),false);session.isShared=false;
 session.workspace={workspaceId:'w2'};assert.equal(matchesResourceSession(session,origin),false);session.workspace={workspaceId:'w1'};
 session.activeLocalProjectId='local2';assert.equal(matchesResourceSession(session,origin),false);
});

test('an awaited resource action cannot continue under a replacement server connection or session',()=>{
 const session={project:{id:'same'},workspace:{workspaceId:'w1'},isShared:true,activeLocalProjectId:null,room:{clientId:'client_one'}};
 const origin=captureResourceSession(session);
 session.project={id:'same',revision:4};assert.equal(matchesResourceSession(session,origin),true);
 session.room={clientId:'client_two'};assert.equal(matchesResourceSession(session,origin),false);
 session.room={clientId:'client_one'};assert.equal(matchesResourceSession({...session},origin),false);
});

test('spreadsheet pages and graph resources embed the canonical source without making another resource',async()=>{
 const {createTypedPageOperations}=await import('../public/core/typed-pages.js');
 for(const kind of ['spreadsheet','graph']){
  let project=createDemoProject(),page;
  if(kind==='spreadsheet'){
   const plan=createTypedPageOperations(kind,'专用页面',{},project);
   project=applyOperations(project,plan.operations);page=project.pages.find(p=>p.id===plan.page.id);
  }
  const session={project,isShared:false},docId=project.documents[0].id;
  const record=page?{id:'resource:'+page.resourceId,kind,projectId:project.id,resourceId:page.resourceId}:{id:'doc:'+docId,kind,projectId:project.id,docId};
  const source=resolveResource(project,record),url=new URL(resourceURL(session,record),'http://localhost');
  if(page){assert.equal(source.page.id,page.id);assert.equal(url.hash,'#/page/'+page.id);}
  else {assert.equal(url.pathname,'/graph.html');assert.equal(url.searchParams.get('page'),null);assert.equal(url.searchParams.get('doc'),docId);}
  const destination=project.pages.find(p=>!p.kind),ops=resourceInsertOperations(project,record,{pageId:destination.id,writable:true}),after=applyOperations(project,ops),block=after.pages.find(p=>p.id===destination.id).blocks.at(-1);
  assert.equal(after.documents.length,project.documents.length);assert.equal(after.resources?.length,project.resources?.length);
  assert.equal(page?block.resourceId:block.docId,page?page.resourceId:docId);
  if(page){page.archived=true;const fallback=new URL(resourceURL(session,record),'http://localhost');assert.notEqual(fallback.hash,'#/page/'+page.id);}
 }
});
