import test from 'node:test';
import assert from 'node:assert/strict';
import { compileAction, getActionCatalog } from '../server/automation-actions.js';
import { validateProject, applyOperations } from '../public/core/operations.js';
import { createPage, createBlock } from '../public/core/wiki.js';
import { createNode, emptyGraph } from '../public/core/graph.js';

function sample() {
  const now = '2026-11-04T02:00:00.000Z';
  return validateProject({ id:'PTEST', name:'资料项目', revision:0, createdAt:now, updatedAt:now,
    documents:[{id:'diagram',name:'关系',mode:'graph',source:'',graph:{...emptyGraph(),
      nodes:[createNode('甲',10,20,{id:'n_a'}),createNode('乙',310,20,{id:'n_b'})],
      edges:[{id:'e_ab',source:'n_a',target:'n_b',sourcePort:'bottom',targetPort:'top',label:'联系',direction:'forward',style:'solid'}]}}],
    pages:[createPage('说明',{id:'page_a',createdAt:now,updatedBy:'原作者',blocks:[createBlock('markdown',{id:'block_a',content:'原文'})]})] });
}
function run(project,action,args) {
  const built=compileAction(project,action,args);
  return { ...built, project:applyOperations(project,built.ops,{actor:'AI 编辑员'}) };
}

test('action catalog exposes typed discoverable page, home, graph and import workflows',()=>{
  const catalog=getActionCatalog();
  for(const name of ['project.rename','page.create','page.duplicate','block.update','home.module.add','graph.source.apply','graph.layout','edge.reverse','import.markdown','import.json']) {
    const entry=catalog.find(item=>item.name===name);
    assert.ok(entry,name); assert.equal(entry.parameters.type,'object'); assert.equal(entry.parameters.additionalProperties,false);
  }
  assert.equal(new Set(catalog.map(item=>item.name)).size,catalog.length);
});

test('create page with stable supplied IDs and blocks without mutating the input snapshot',()=>{
  const before=sample(),original=structuredClone(before);
  const next=run(before,'page.create',{id:'ai_page',title:'AI 方案',blocks:[{id:'ai_h',type:'heading',content:'目标'},{id:'ai_body',type:'markdown',content:'正文',span:6}]});
  assert.deepEqual(before,original); assert.equal(next.result.pageId,'ai_page');
  const page=next.project.pages.find(p=>p.id==='ai_page');
  assert.equal(page.blocks[1].span,6); assert.equal(page.updatedBy,'AI 编辑员');
});

test('page templates use existing template content; duplicate allocates distinct block IDs',()=>{
  const first=run(sample(),'page.create',{id:'decision',title:'决定',template:'decision'});
  assert.ok(first.project.pages.find(p=>p.id==='decision').blocks.length>3);
  const copied=run(first.project,'page.duplicate',{pageId:'decision',id:'decision_copy',title:'决定副本'});
  const original=first.project.pages.find(p=>p.id==='decision'),copy=copied.project.pages.find(p=>p.id==='decision_copy');
  assert.equal(copy.title,'决定副本');assert.equal(copy.blocks.length,original.blocks.length);
  assert.ok(copy.blocks.every(b=>!original.blocks.some(o=>o.id===b.id)));
});

test('block CRUD and reordering compile to the same native operations with expected fields',()=>{
  let value=run(sample(),'block.add',{pageId:'page_a',id:'second',type:'code',content:'hello',afterId:'block_a'});
  value=run(value.project,'block.update',{pageId:'page_a',blockId:'second',patch:{content:'changed',span:4}});
  assert.equal(value.ops[0].expected.content,'hello');
  value=run(value.project,'block.move',{pageId:'page_a',blockId:'second',beforeId:'block_a'});
  assert.deepEqual(value.project.pages[0].blocks.map(b=>b.id),['second','block_a']);
  value=run(value.project,'block.duplicate',{pageId:'page_a',blockId:'second',id:'third'});
  assert.equal(value.project.pages[0].blocks[1].content,'changed');
  value=run(value.project,'block.remove',{pageId:'page_a',blockId:'third'});
  assert.equal(value.project.pages[0].blocks.length,2);
});

test('page hierarchy archive and restore follow existing descendant constraints',()=>{
  let value=run(sample(),'page.create',{id:'child',title:'子页',parentId:'page_a'});
  value=run(value.project,'page.archive',{pageId:'page_a'});
  assert.ok(value.project.pages.every(p=>p.archived));
  assert.throws(()=>compileAction(value.project,'page.restore',{pageId:'child'}),/上级页面/);
  value=run(value.project,'page.restore',{pageId:'page_a'});
  assert.ok(value.project.pages.every(p=>!p.archived));
  assert.throws(()=>compileAction(value.project,'page.move',{pageId:'page_a',parentId:'child'}),/循环/);
});

test('home actions retain required modules and produce a guarded whole-layout operation',()=>{
  const before=sample();
  let value=run(before,'home.module.add',{id:'ai_content',type:'content',span:6,block:{id:'home_text',type:'markdown',content:'项目进展'}});
  assert.deepEqual(value.ops[0].expected,before.home);
  value=run(value.project,'home.module.update',{moduleId:'ai_content',patch:{span:4,title:'进展'}});
  value=run(value.project,'home.block.update',{moduleId:'ai_content',patch:{content:'已完成'}});
  value=run(value.project,'home.module.move',{moduleId:'ai_content',toIndex:0});
  assert.equal(value.project.home.modules[0].block.content,'已完成');
  assert.throws(()=>compileAction(value.project,'home.module.remove',{moduleId:'home_search'}),/基础模块/);
  assert.throws(()=>compileAction(value.project,'home.replace',{home:{...value.project.home,modules:[]}}));
});

test('homepage bindings use the selected source and drop stale view caches without editing either workbook',()=>{
  let project=sample();
  for(const id of ['old','next']) {
    project=run(project,'resource.create',{type:'spreadsheet',id,name:id}).project;
    project=run(project,'spreadsheet.edit',{resourceId:id,edit:{kind:'cells',cells:[{address:'A1',input:id}]}}).project;
  }
  project=run(project,'spreadsheet.edit',{resourceId:'old',edit:{kind:'view.upsert',view:{
    id:'old_view',type:'table',title:'旧视图',source:{sheetId:'sheet1',range:'A1:A3'},
  }}}).project;
  project=run(project,'home.module.add',{id:'test_module',type:'content',block:{
    id:'test_sheet',type:'spreadsheet',resourceId:'old',viewId:'old_view',
  }}).project;
  const args=patch=>({moduleId:'test_module',patch});
  const result=run(project,'home.block.update',args({resourceId:'next'}));
  const block=result.project.home.modules.at(-1).block;
  assert.equal(block.resourceId,'next');
  assert.equal(block.viewId,undefined);
  assert.deepEqual(block.workbook,project.resources.find(item=>item.id==='next').workbook);
  assert.deepEqual(result.project.resources,project.resources);
  assert.throws(()=>compileAction(project,'home.block.update',args({resourceId:'next',viewId:'old_view'})),/视图不存在/);
  assert.throws(()=>compileAction(project,'home.block.update',args({resourceId:'next',workbook:block.workbook})),/更换引用/);
});

test('fixed edge ports survive layout, node movement, reversal and document duplication',()=>{
  let value=run(sample(),'graph.layout',{documentId:'diagram',mode:'circle'});
  assert.equal(value.project.documents[0].graph.edges[0].sourcePort,'bottom');
  value=run(value.project,'nodes.move',{documentId:'diagram',positions:[{id:'n_a',x:8.5,y:-2.25}]});
  value=run(value.project,'edge.reverse',{documentId:'diagram',edgeId:'e_ab'});
  const edge=value.project.documents[0].graph.edges[0];
  assert.deepEqual([edge.source,edge.target,edge.sourcePort,edge.targetPort],['n_b','n_a','top','bottom']);
  value=run(value.project,'document.duplicate',{documentId:'diagram',id:'copied'});
  assert.deepEqual(value.project.documents[1].graph,value.project.documents[0].graph);
  assert.equal(value.project.documents[1].graph.nodes[0].x,8.5);
});

test('source application keeps unsupported Mermaid source and preserves manual geometry for supported graphs',()=>{
  let value=run(sample(),'graph.source.apply',{documentId:'diagram',source:'flowchart LR\nn_a[甲改] --> n_b[乙]'});
  assert.equal(value.project.documents[0].graph.nodes.find(n=>n.id==='n_a').x,10);
  assert.equal(value.project.documents[0].graph.edges[0].sourcePort,'bottom');
  const source='sequenceDiagram\nAlice->>Bob: hello';
  value=run(value.project,'graph.source.apply',{documentId:'diagram',source});
  assert.equal(value.project.documents[0].mode,'text');assert.equal(value.project.documents[0].source,source);
  assert.ok(value.result.warnings.length);
});

test('source-only document converts safely back to graph mode before replacing graph',()=>{
  let value=run(sample(),'graph.source.apply',{documentId:'diagram',source:'sequenceDiagram\nA->>B: x'});
  value=run(value.project,'graph.source.apply',{documentId:'diagram',source:'flowchart LR\na[A] --> b[B]'});
  assert.equal(value.project.documents[0].mode,'graph');assert.equal(value.project.documents[0].graph.nodes.length,2);
});

test('Markdown and JSON imports use existing parsing/remapping and only explicitly replace home',()=>{
  const before=sample();
  let value=run(before,'import.markdown',{source:'# 计划\n\n正文\n\n```mermaid\nflowchart LR\na[A]-->b[B]\n```',filename:'plan.md'});
  assert.equal(value.project.pages.length,2);assert.equal(value.project.documents.length,2);
  assert.equal(value.result.pageIds.length,1);
  const incoming=sample();incoming.home.title='导入首页';
  const keep=run(value.project,'import.json',{data:{project:incoming}});
  assert.deepEqual(keep.project.home,value.project.home);
  const replace=run(value.project,'import.json',{data:{project:incoming},includeHome:true});
  assert.equal(replace.project.home.title,'导入首页');
});

test('unknown entities, action names, fields and malformed inputs fail without silent success',()=>{
  const before=sample();
  assert.throws(()=>compileAction(before,'page.update',{pageId:'missing',patch:{title:'x'}}),/不存在/);
  assert.throws(()=>compileAction(before,'block.remove',{pageId:'page_a',blockId:'missing'}),/不存在/);
  assert.throws(()=>compileAction(before,'run.script',{code:'process.exit()'}),/不支持/);
  assert.throws(()=>compileAction(before,'page.create',{title:'x',execute:'bad'}),/execute/);
  assert.throws(()=>compileAction(before,'page.create',{title:'x',template:'misspelled'}),/template/);
  assert.throws(()=>compileAction(before,'page.update',{pageId:'page_a',patch:{updatedBy:'冒名'}}),/updatedBy/);
  assert.throws(()=>compileAction(before,'home.module.add',{type:'content',span:13}),/span/);
  assert.throws(()=>compileAction(before,'node.create',{documentId:'diagram',x:Infinity}),/x/);
});

test('node/edge/group creation and cascading node deletion honor graph integrity',()=>{
  let value=run(sample(),'node.create',{documentId:'diagram',id:'n_c',label:'丙',x:600,y:30});
  value=run(value.project,'edge.create',{documentId:'diagram',id:'e_bc',source:'n_b',target:'n_c',sourcePort:'right',targetPort:'left'});
  value=run(value.project,'group.create',{documentId:'diagram',id:'group_c',label:'一组',nodeIds:['n_c']});
  assert.equal(value.project.documents[0].graph.edges.at(-1).targetPort,'left');
  value=run(value.project,'node.remove',{documentId:'diagram',nodeId:'n_c'});
  assert.equal(value.project.documents[0].graph.edges.length,1);
  assert.deepEqual(value.project.documents[0].graph.groups[0].nodeIds,[]);
});

test('selection duplication remaps internal edge endpoints and preserves pinned ports',()=>{
  const next=run(sample(),'nodes.duplicate',{documentId:'diagram',nodeIds:['n_a','n_b'],offset:{x:35,y:40}});
  assert.equal(next.result.nodeIds.length,2);assert.equal(next.result.edgeIds.length,1);
  const graph=next.project.documents[0].graph,edge=graph.edges.at(-1);
  assert.ok(next.result.nodeIds.includes(edge.source));assert.ok(next.result.nodeIds.includes(edge.target));
  assert.equal(edge.sourcePort,'bottom');assert.equal(graph.nodes.find(n=>n.id===next.result.nodeIds[0]).x,45);
});

test('complete selection adds only missing pairs and retains the UI density limit',()=>{
  let next=run(sample(),'node.create',{documentId:'diagram',id:'n_c'});
  next=run(next.project,'nodes.connectAll',{documentId:'diagram',nodeIds:['n_a','n_b','n_c']});
  assert.equal(next.project.documents[0].graph.edges.length,3);
  assert.equal(next.project.documents[0].graph.edges[0].sourcePort,'bottom');
  const again=run(next.project,'nodes.connectAll',{documentId:'diagram',nodeIds:['n_a','n_b','n_c']});
  assert.equal(again.ops.length,0);
  assert.throws(()=>compileAction(sample(),'nodes.connectAll',{documentId:'diagram',nodeIds:Array.from({length:36},(_,i)=>`n_${i}`)}));
});

test('regrouping selected nodes removes prior memberships without dropping other members',()=>{
  let next=run(sample(),'group.create',{documentId:'diagram',id:'g_ab',nodeIds:['n_a','n_b']});
  next=run(next.project,'nodes.group',{documentId:'diagram',id:'g_a',nodeIds:['n_a'],label:'新组'});
  assert.deepEqual(next.project.documents[0].graph.groups.find(g=>g.id==='g_ab').nodeIds,['n_b']);
  assert.deepEqual(next.project.documents[0].graph.groups.find(g=>g.id==='g_a').nodeIds,['n_a']);
  next=run(next.project,'nodes.ungroup',{documentId:'diagram',nodeIds:['n_a']});
  assert.deepEqual(next.project.documents[0].graph.groups.map(g=>g.id),['g_ab']);
});


test('purge and empty actions compile guarded deletion scopes and preserve source documents',()=>{
  const before=sample();
  before.pages.push(createPage('归档父页',{id:'trash_parent',archived:true}),createPage('归档子页',{id:'trash_child',parentId:'trash_parent',archived:true}),createPage('另一归档页',{id:'trash_other',archived:true}));
  before.pages[0].blocks.push(createBlock('pageLink',{id:'trash_link',pageId:'trash_parent'}));
  const snapshot=structuredClone(before),purged=run(before,'page.purge',{pageId:'trash_parent'});
  assert.deepEqual(purged.ops,[{kind:'page:purge',pageId:'trash_parent',expectedRevision:0}]);
  assert.deepEqual(purged.result.pageIds,['trash_parent','trash_child']);assert.equal(purged.result.pageCount,2);
  assert.deepEqual(purged.project.pages.map(page=>page.id),['page_a','trash_other']);
  assert.deepEqual(purged.project.documents,before.documents);assert.deepEqual(purged.project.pages[0],before.pages[0]);assert.deepEqual(before,snapshot);
  const emptied=run(purged.project,'trash.empty',{});
  assert.deepEqual(emptied.ops,[{kind:'trash:empty',expectedRevision:0}]);assert.deepEqual(emptied.result.pageIds,['trash_other']);
  assert.deepEqual(emptied.project.pages.map(page=>page.id),['page_a']);assert.deepEqual(emptied.project.documents,before.documents);
  for(const name of ['page.purge','trash.empty'])assert.ok(getActionCatalog().some(action=>action.name===name));
});

test('permanent-deletion actions refuse live targets and live descendants',()=>{
  assert.throws(()=>compileAction(sample(),'page.purge',{pageId:'page_a'}),/只能永久删除回收站/);
  const project=sample();project.pages[0].archived=true;
  project.pages.push(createPage('仍在使用的子页',{id:'live_child',parentId:'page_a'}));
  const snapshot=structuredClone(project);
  for(const [action,args] of [['page.purge',{pageId:'page_a'}],['trash.empty',{}]])assert.throws(()=>compileAction(project,action,args),/未归档的子页面/);
  assert.deepEqual(project,snapshot);
});

test('spreadsheet view selection is an optional guarded reference including an empty default',()=>{
  const added=run(sample(),'block.add',{pageId:'page_a',id:'sheet_view',type:'spreadsheet'});
  const selected=run(added.project,'block.update',{pageId:'page_a',blockId:'sheet_view',patch:{viewId:'view_one'}});
  assert.deepEqual(selected.ops[0].expected,{viewId:''});
  assert.equal(selected.project.pages[0].blocks.find(block=>block.id==='sheet_view').viewId,'view_one');
  const cleared=run(selected.project,'block.update',{pageId:'page_a',blockId:'sheet_view',patch:{viewId:''}});
  assert.deepEqual(cleared.ops[0].expected,{viewId:'view_one'});assert.equal(cleared.project.pages[0].blocks.find(block=>block.id==='sheet_view').viewId,'');
  const concurrent=structuredClone(added.project);concurrent.pages[0].blocks.find(block=>block.id==='sheet_view').viewId='view_two';
  assert.throws(()=>applyOperations(concurrent,selected.ops),error=>error.code==='CONFLICT');
  for(const viewId of [null,7,'bad view'])assert.throws(()=>compileAction(added.project,'block.update',{pageId:'page_a',blockId:'sheet_view',patch:{viewId}}));
});

test('AI batch publishes a mixed page, smart table and reciprocal graph navigation atomically',()=>{
 const project=sample();
 const before=structuredClone(project);
 const steps=[
  {action:'document.create',args:{id:'ai_overview',name:'总览'}},
  {action:'document.create',args:{id:'ai_detail',name:'细节'}},
  {action:'graph.router.create',args:{documentId:'ai_overview',targetDocumentId:'ai_detail',name:'细节',entryId:'ai_entry',exitId:'ai_exit'}},
  {action:'node.create',args:{documentId:'ai_detail',id:'ai_task',label:'核对'}},
  {action:'graph.collection.create',args:{documentId:'ai_detail',id:'ai_collection',nodeIds:['ai_exit','ai_task'],label:'核对流程'}},
  {action:'smartTable.create',args:{id:'ai_table_resource',name:'任务',tableId:'ai_table',fields:[{id:'name',title:'任务',type:'text'}],records:[{id:'ai_row',values:{name:'核对'}}]}},
  {action:'smartTable.edit',args:{resourceId:'ai_table_resource',operations:[{type:'record:update',tableId:'ai_table',recordId:'ai_row',values:{name:'已经核对'}}]}},
  {action:'page.create',args:{id:'ai_page',title:'项目核对',blocks:[{type:'diagram',docId:'ai_overview'},{type:'smartTable',resourceId:'ai_table_resource'}]}},
 ];
 assert.throws(()=>compileAction(project,'project.batch',{steps:[...steps,{action:'node.create',args:{documentId:'missing'}}]}),/第 9 步/);
 const plan=compileAction(project,'project.batch',{steps},{actor:'编辑者'});
 assert.deepEqual(project,before);
 const next=applyOperations(project,plan.ops,{actor:'编辑者'});
 const detail=next.documents.find(doc=>doc.id==='ai_detail').graph;
 assert.deepEqual(detail.nodes[0].nameRouter,{kind:'anchor',name:'细节',nodeId:'ai_entry',docId:'ai_overview'});
 assert.equal(detail.groups[0].collection,true);
 const table=next.resources.find(resource=>resource.id==='ai_table_resource').smartTable.tables[0];
 assert.equal(table.records[0].values.name,'已经核对');
 assert.equal(table.records[0].updatedBy,'编辑者');
 assert.equal(next.pages.find(page=>page.id==='ai_page').blocks[1].resourceId,'ai_table_resource');
 assert.equal(plan.result.steps.length,8);
});

test('Markdown title changes require a target and a single source',()=>{
  const before=sample();
  const args={source:'# 新名称\n\n正文',replaceTitle:true};
  assert.throws(()=>run(before,'import.markdown',args),/目标页面/);
  assert.throws(()=>run(before,'import.markdown',{files:[{name:'a.md',text:args.source}],replaceTitle:true}));
  const {project}=run(before,'import.markdown',{...args,targetPageId:before.pages[0].id});
  assert.equal(project.pages[0].title,'新名称');
  assert.equal(project.pages[0].blocks.at(-1).content,'正文');
});

test('long-term storage promotes only immediate children, preserves order, originals and the real author',()=>{
  let p=sample();
  const original=p.pages[0];
  original.blocks[0].content='验证压缩与还原。'.repeat(3000);
  original.summary='人工摘要'; original.tags=['保留'];
  p.pages.push(createPage('同级',{id:'sibling',order:1}),createPage('后',{id:'second',parentId:'page_a',order:2}),
    createPage('先',{id:'first',parentId:'page_a',order:1}),createPage('孙页',{id:'third',parentId:'first'}));
  const saved=run(p,'page.store',{pageId:'page_a'}).project;
  const entry=saved.pages[0];
  assert.equal(entry.updatedBy,'原作者');
  assert.ok(entry.vault.bytes*10<entry.vault.size);
  assert.doesNotMatch(JSON.stringify(saved),/验证压缩|人工摘要/);
  assert.deepEqual(saved.pages.filter(x=>!x.archived&&!x.parentId).sort((a,b)=>a.order-b.order).map(x=>x.id),['first','second','sibling']);
  assert.equal(saved.pages.find(x=>x.id==='third').parentId,'first');
  for(const action of ['page.restore','page.duplicate','page.purge'])assert.throws(()=>run(saved,action,{pageId:'page_a'}));
  const cleared=run(saved,'trash.empty',{}).project;
  const restored=run(JSON.parse(JSON.stringify(cleared)),'page.unstore',{pageId:'page_a'}).project;
  assert.deepEqual(restored.pages[0],original);
  assert.equal(restored.pages.find(x=>x.id==='first').parentId,null);
  for(const patch of [{size:9000000},{checksum:'0'.repeat(64)},{data:'broken'},{format:'other'}]){
    const bad=structuredClone(saved);Object.assign(bad.pages[0].vault,patch);
    assert.throws(()=>validateProject(bad),/归档/);
  }
});

test('stored pages survive parent purge, retain media and graph references, and remap on transfer',async()=>{
  const {projectMediaIds}=await import('../public/core/embedded-media.js');
  const {rewriteProjectMedia,collectMediaReferences}=await import('../server/backup.js');
  const p=sample(),id='a_'+'1'.repeat(32),other='a_'+'2'.repeat(32);
  const url='/api/projects/PTEST/assets/'+id,next='/api/projects/PTEST/assets/'+other;
  p.pages[0].parentId='parent';
  p.pages.push(createPage('上级',{id:'parent'}));
  p.pages[0].blocks.push(createBlock('image',{id:'old_image',url,assetId:id}),createBlock('diagram',{docId:'diagram'}));
  p.documents.push({...p.documents[0],id:'other'});
  let saved=run(p,'page.store',{pageId:'page_a'}).project;
  saved=run(saved,'page.archive',{pageId:'parent'}).project;
  saved=run(saved,'trash.empty',{}).project;
  assert.equal(saved.pages.length,1);
  assert.equal(saved.pages[0].parentId,null);
  assert.ok(projectMediaIds(saved).has(id));
  assert.ok(collectMediaReferences(saved).local.some(item=>item.original===url));
  assert.throws(()=>applyOperations(saved,[{kind:'doc:remove',docId:'diagram'}]),/引用/);
  const moved=rewriteProjectMedia(saved,new Map([[url,next]]),new Map([[id,other]]));
  assert.ok(moved.pages[0].vault);
  const restored=run(moved,'page.unstore',{pageId:'page_a'}).project;
  assert.equal(restored.pages[0].blocks[1].url,next);
  assert.equal(restored.pages[0].blocks[1].assetId,other);
});
