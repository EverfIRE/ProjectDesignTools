import test from 'node:test';
import assert from 'node:assert/strict';
import {createBlock, createPage, searchPages} from '../public/core/wiki.js';
import {createDefaultHome, createHomeModule} from '../public/core/home.js';
import {createWorkbook} from '../public/core/spreadsheet.js';
import {defaultPlot} from '../public/core/plot.js';
import {applyOperations, validateProject} from '../public/core/operations.js';
import {compactProject} from '../public/core/resources.js';
import {collectProjectResources} from '../public/core/resource-index.js';
import * as actions from '../public/resource-actions.js';
import {prepareProjectImport, importMarkdown} from '../public/wiki-import.js';
import {pageToMarkdown} from '../public/wiki-render.js';

const date='2026-11-05T00:00:00.000Z';
function workbook(value='原始资料') { const valueModel=createWorkbook();valueModel.sheets[0].cells.A1={value};return valueModel; }
function fixture({linked=true}={}) {
 const resource={id:'resource_table',type:'spreadsheet',name:'共享预算',workbook:workbook()};
 const source={...createBlock('spreadsheet',{id:'source',workbook:resource.workbook,caption:'源页说明',span:6}),...(linked?{resourceId:resource.id}:{})};
 const target={...createBlock('spreadsheet',{id:'target',workbook:resource.workbook,caption:'另一页说明',span:4}),...(linked?{resourceId:resource.id}:{})};
 const project={id:'PROJECT',name:'资料工程',revision:3,createdAt:date,updatedAt:date,
  documents:[{id:'doc',name:'关系图',mode:'graph',source:'',graph:{direction:'LR',nodes:[],edges:[],groups:[]}}],
  pages:[createPage('源页面',{id:'page_source',createdAt:date,blocks:[source]}),createPage('另一页面',{id:'page_target',createdAt:date,blocks:[target]})],home:createDefaultHome(),...(linked?{resources:[resource]}:{})};
 project.pages[0].blocks[0]=source;project.pages[1].blocks[0]=target;
 return project;
}
const sourceRecord=project=>({id:'page:page_source:source',kind:'spreadsheet',projectId:project.id,pageId:'page_source',blockId:'source',docId:'',homeModuleId:''});
const canonicalRecord=project=>({id:'resource:resource_table',kind:'spreadsheet',projectId:project.id,resourceId:'resource_table',pageId:'',blockId:'',docId:'',homeModuleId:''});
const valueOf=block=>block.workbook.sheets[0].cells.A1.value;

test('extension resources validate, embed and survive round trips without a plugin runtime', () => {
 const project = fixture({linked:false});
 const extension = {pluginId:'review.checklist',resourceType:'checklist',dataVersion:1,data:{items:[{text:'核对',done:false}]},assetIds:['a_'+'2'.repeat(32)]};
 const resource = {id:'plugin_checklist',type:'extension',name:'评审清单',extension};
 const next = applyOperations(project, [
  {kind:'resource:add',resource},
  {kind:'block:add',pageId:'page_source',block:{id:'plugin_block',type:'extension',resourceId:resource.id}},
 ]);
 const compact = compactProject(next);
 assert.equal(compact.pages[0].blocks.at(-1).extension,undefined);
 assert.deepEqual(validateProject(JSON.parse(JSON.stringify(compact))).resources.at(-1).extension,extension);
 const changed = applyOperations(next,[{kind:'resource:update',resourceId:resource.id,expected:{extension},patch:{extension:{...extension,data:{items:[]}}}}]);
 assert.deepEqual(changed.pages[0].blocks.at(-1).extension.data,{items:[]});
 assert.throws(()=>applyOperations(next,[{kind:'resource:update',resourceId:resource.id,expected:{extension},patch:{extension:{...extension,pluginId:'other.plugin'}}}]),/扩展/);
});

test('large shared content counts once and a compact project can reopen with every reference', () => {
 const project = fixture({linked:false});
 const resource = {id:'render_source',type:'webgl',name:'渲染资料',language:'javascript',content:'x'.repeat(100000)};
 project.resources = [resource];
 project.pages[1].blocks = Array.from({length:100}, (_, index) => ({
  id:`render_${index}`, type:'webgl', resourceId:resource.id, caption:`布局 ${index}`,
 }));
 const normalized = validateProject(project);
 const portable = compactProject(normalized);
 assert.ok(JSON.stringify(portable).length < 200000);
 assert.equal(normalized.pages[1].blocks.at(-1).content, resource.content);
 assert.equal(Object.hasOwn(portable.pages[1].blocks[0], 'content'), false);
 assert.equal(portable.pages[0].blocks[0].workbook.sheets[0].cells.A1.value, '原始资料');
 assert.deepEqual(validateProject(JSON.parse(JSON.stringify(portable))), normalized);
});

test('compact command state accepts large reference sets without a compatibility projection', () => {
 const project = fixture({linked:false});
 const resource = {id:'render_source',type:'webgl',name:'程序资料',language:'javascript',content:'x'.repeat(100000)};
 project.resources = [resource];
 project.pages = Array.from({length:4}, (_, page) => createPage('引用页', {id:`refs_${page}`,createdAt:date,
  blocks:Array.from({length:200}, (_, index) => ({ id:`render_${index}`,type:'webgl',resourceId:resource.id }))}));
 const normalized = validateProject(project, {compact:true});
 const renamed = applyOperations(normalized, [{
  kind:'resource:update',resourceId:resource.id,patch:{name:'新名称'},expected:{name:resource.name},
 }], {actor:'编辑者',compact:true});
 assert.equal(renamed.pages[0].blocks[0].content,undefined);
 assert.equal(renamed.pages[0].updatedBy,normalized.pages[0].updatedBy,'renaming a source does not edit its referenced content');
 assert.equal(renamed.resources[0].content,resource.content);
 assert.equal(renamed.resources[0].name,'新名称');
});

test('compact home replacement preserves source content and basis for reference writes', () => {
 const project=fixture();
 project.home.modules.push(createHomeModule('content',{id:'home_reference',block:project.pages[0].blocks[0]}));
 const compact=compactProject(project);
 const next=applyOperations(compact, [{
  kind:'home:replace',expected:compact.home,home:{...compact.home,title:'新标题'},expectedRevision:3,
 }], {compact:true});
 assert.equal(next.home.title,'新标题');
 assert.equal(next.home.modules.at(-1).block.workbook,undefined);
 assert.equal(valueOf(next.resources[0]),'原始资料');
 const stale = structuredClone(project.home);
 stale.modules.at(-1).block.workbook=workbook('过期数据');
 assert.throws(()=>applyOperations(compact,[{
  kind:'home:replace',expected:stale,home:structuredClone(stale),
 }], {compact:true}),{code:'CONFLICT'});
});

test('search resolves compact references and sees updated canonical content', () => {
 const project=validateProject(fixture(),{compact:true});
 assert.deepEqual(searchPages(project,'原始资料').map(item=>item.page.id).sort(),['page_source','page_target']);
 project.resources[0].workbook=workbook('新表格内容');
 assert.equal(searchPages(project,'原始资料').length,0);
 assert.equal(searchPages(project,'新表格内容').length,2);
});

test('canonical resources survive validation and stale block caches never override their source',()=>{
 const project=fixture();project.pages[0].blocks[0].workbook=workbook('过期缓存');
 const saved=validateProject(project);
 assert.equal(saved.resources?.length,1);assert.equal(valueOf(saved.resources[0]),'原始资料');
 assert.equal(saved.pages[0].blocks[0].resourceId,'resource_table');assert.equal(valueOf(saved.pages[0].blocks[0]),'原始资料');
 assert.equal(valueOf(project.pages[0].blocks[0]),'过期缓存');
 assert.deepEqual(validateProject(saved),saved,'normalization is idempotent');
});
test('legacy projects stay inline and invalid or mismatched resource references are rejected',()=>{
 const legacy=fixture({linked:false}),saved=validateProject(legacy);
 assert.equal(saved.resources,undefined);assert.deepEqual(saved.pages,legacy.pages);
 for(const change of [p=>p.resources=[],p=>p.resources[0]={id:'resource_table',type:'plot',name:'错误类型',plot:defaultPlot()}]){
  const project=fixture();change(project);assert.throws(()=>validateProject(project),/资料|引用|类型/);
 }
});
test('resource builders create independent canonical values and matching reference blocks',async()=>{
 const {createResource,resourceToBlock}=await import('../public/core/resources.js');
 for(const type of ['spreadsheet','plot','webgl']){
  const resource=createResource(type,{name:'独立资料'}),block=resourceToBlock(resource,{id:'embedded',span:6,caption:'本页说明'});
  assert.equal(resource.type,type);assert.equal(block.type,type);assert.equal(block.resourceId,resource.id);assert.equal(block.caption,'本页说明');assert.equal(block.span,6);
  assert.equal(createBlock(type,block).resourceId,resource.id);
 }
 const input=workbook(),resource=createResource('spreadsheet',{workbook:input});input.sheets[0].cells.A1.value='外部变更';
 assert.equal(valueOf(resource),'原始资料');assert.throws(()=>createResource('unknown'),/类型/);
});
test('editing an embedded workbook updates its source and all references while captions and widths remain local',()=>{
 const project=fixture(),homeBlock={...project.pages[0].blocks[0],id:'home_block',caption:'首页说明'};
 project.home.modules.push(createHomeModule('content',{id:'home_reference',block:homeBlock}));project.home.modules.at(-1).block=homeBlock;
 project.pages[1].archived=true;
 const changed=applyOperations(project,[{kind:'block:update',pageId:'page_source',id:'source',patch:{workbook:workbook('全局更新'),caption:'仅此页'},expected:{workbook:workbook(),resourceId:'resource_table'}}],{actor:'编辑者'});
 assert.equal(valueOf(changed.resources[0]),'全局更新');
 assert.equal(valueOf(changed.pages[1].blocks[0]),'全局更新');assert.equal(changed.pages[1].blocks[0].caption,'另一页说明');assert.equal(changed.pages[1].blocks[0].span,4);
 assert.equal(valueOf(changed.home.modules.at(-1).block),'全局更新');assert.equal(changed.home.modules.at(-1).block.caption,'首页说明');
 assert.equal(changed.pages[0].updatedBy,'编辑者');assert.equal(changed.pages[1].updatedBy,'编辑者');assert.equal(valueOf(project.resources[0]),'原始资料');
});
test('same-batch canonical updates refresh expected-value checks before the next reference write',()=>{
 const project=fixture(),before=structuredClone(project);
 assert.throws(()=>applyOperations(project,[
  {kind:'resource:update',resourceId:'resource_table',patch:{workbook:workbook('第一位')},expected:{workbook:workbook()}},
  {kind:'block:update',pageId:'page_target',id:'target',patch:{workbook:workbook('过期编辑')},expected:{workbook:workbook()}},
 ]),error=>error.code==='CONFLICT');
 assert.deepEqual(project,before);
});
test('reference payload edits require expected data and reject missing canonical sources',()=>{
 const project=fixture();
 assert.throws(()=>applyOperations(project,[{kind:'resource:update',resourceId:'resource_table',patch:{workbook:workbook('覆盖')}}]),/预期|旧值/);
 assert.throws(()=>applyOperations(project,[{kind:'block:update',pageId:'page_source',id:'source',patch:{workbook:workbook('覆盖')}}]),/预期|旧值/);
 assert.throws(()=>applyOperations(project,[{kind:'resource:update',resourceId:'removed',patch:{name:'复活'},expected:{name:'旧名'}}]),/不存在|删除/);
});
test('home replacement propagates an existing shared edit and rejects divergent edits of one resource',()=>{
 const project=fixture(),block={...project.pages[0].blocks[0],id:'home_block'};
 project.home.modules.push(createHomeModule('content',{id:'home_reference',block}));project.home.modules.at(-1).block=block;
 const replacement=structuredClone(project.home);replacement.modules.at(-1).block.workbook=workbook('首页更新');
 const changed=applyOperations(project,[{kind:'home:replace',home:replacement,expected:project.home}]);
 assert.equal(valueOf(changed.resources[0]),'首页更新');assert.equal(valueOf(changed.pages[1].blocks[0]),'首页更新');
 const duplicate={...structuredClone(project.home.modules.at(-1)),id:'home_reference_two',block:{...structuredClone(block),id:'home_block_two'}};
 project.home.modules.push(duplicate);const conflict=structuredClone(project.home);
 conflict.modules.at(-1).block.workbook=workbook('A');conflict.modules.at(-2).block.workbook=workbook('B');
 assert.throws(()=>applyOperations(project,[{kind:'home:replace',home:conflict,expected:project.home}]),error=>error.code==='CONFLICT');
});
test('adding, retargeting and detaching references cannot overwrite canonical data',()=>{
 const project=fixture();project.resources.push({id:'other_resource',type:'spreadsheet',name:'另一资料',workbook:workbook('另一来源')});
 const changed=applyOperations(project,[{kind:'block:update',pageId:'page_source',id:'source',patch:{resourceId:'other_resource',workbook:workbook('旧缓存')},expected:{resourceId:'resource_table'}}]);
 assert.equal(valueOf(changed.resources[1]),'另一来源');assert.equal(valueOf(changed.pages[0].blocks[0]),'另一来源');
 const detached=applyOperations(changed,[{kind:'block:update',pageId:'page_source',id:'source',patch:{resourceId:''},expected:{resourceId:'other_resource'}}]);
 const edited=applyOperations(detached,[{kind:'block:update',pageId:'page_source',id:'source',patch:{workbook:workbook('独立副本')},expected:{workbook:workbook('另一来源')}}]);
 assert.equal(valueOf(edited.resources[1]),'另一来源');assert.equal(valueOf(edited.pages[0].blocks[0]),'独立副本');
});
test('removing a canonical resource is blocked by archived-page or home references; removing blocks preserves it',()=>{
 const project=fixture();project.pages[0].archived=true;
 assert.throws(()=>applyOperations(project,[{kind:'resource:remove',resourceId:'resource_table'}]),/引用/);
 const changed=applyOperations(project,[{kind:'block:remove',pageId:'page_target',id:'target'}]);assert.equal(changed.resources.length,1);
 const homeOnly=fixture();homeOnly.home.modules.push(createHomeModule('content',{id:'home_reference',block:homeOnly.pages[0].blocks[0]}));homeOnly.home.modules.at(-1).block=homeOnly.pages[0].blocks[0];homeOnly.pages=[];
 assert.throws(()=>applyOperations(homeOnly,[{kind:'resource:remove',resourceId:'resource_table'}]),/引用/);
 homeOnly.home.modules.pop();assert.equal(applyOperations(homeOnly,[{kind:'resource:remove',resourceId:'resource_table'}]).resources.length,0);
});
test('resource index lists a shared resource once and retains unreferenced resources after page archival',()=>{
 const project=fixture(),records=collectProjectResources(project),shared=records.find(record=>record.resourceId==='resource_table');
 assert.equal(shared?.id,'resource:resource_table');assert.equal(shared.title,'共享预算');assert.equal(shared.locations.length,2);
 assert.equal(records.filter(record=>record.kind==='spreadsheet').length,1);
 project.pages.forEach(page=>page.archived=true);const independent=collectProjectResources(project).find(record=>record.resourceId==='resource_table');
 assert.ok(independent);assert.equal(independent.locations.length,0);
});
test('embedding a legacy resource promotes source and target atomically without changing either block identity',()=>{
 const project=fixture({linked:false}),plan=actions.prepareResourceEmbedding(project,sourceRecord(project));
 assert.equal(plan.operations.length,1);assert.deepEqual(plan.operations[0].source,{pageId:'page_source',blockId:'source'});
 assert.ok(plan.block.resourceId);assert.notEqual(plan.block.id,'source');
 const changed=applyOperations(project,[...plan.operations,{kind:'block:add',pageId:'page_target',block:plan.block}]);
 assert.equal(changed.resources.length,1);assert.equal(changed.pages[0].blocks[0].id,'source');assert.equal(changed.pages[0].blocks[0].resourceId,plan.block.resourceId);
 assert.equal(changed.pages[0].blocks[0].caption,'源页说明');assert.equal(changed.pages[0].blocks[0].span,6);
 const stale=structuredClone(project);stale.pages[0].blocks[0].workbook=workbook('远端修改');
 assert.throws(()=>applyOperations(stale,plan.operations),error=>error.code==='CONFLICT');assert.equal(stale.resources,undefined);
 const reused=actions.prepareResourceEmbedding(changed,sourceRecord(project));assert.equal(reused.operations.length,0);assert.equal(reused.block.resourceId,plan.block.resourceId);
});
test('home legacy promotion and explicit copies preserve payload and captions',()=>{
 const project=fixture({linked:false}),block=project.pages[0].blocks[0];project.home.modules.push(createHomeModule('content',{id:'home_source',block}));
 const record={id:'home:home_source:source',kind:'spreadsheet',projectId:project.id,homeModuleId:'home_source',blockId:block.id};
 const plan=actions.prepareResourceEmbedding(project,record);assert.deepEqual(plan.operations.map(op=>op.kind),['resource:add']);assert.deepEqual(plan.operations[0].source,{homeModuleId:'home_source',blockId:'source'});
 const changed=applyOperations(project,plan.operations);assert.equal(changed.home.modules.at(-1).block.resourceId,plan.block.resourceId);
 const copy=actions.prepareResourceEmbedding(changed,{...record,resourceId:plan.block.resourceId},{mode:'copy'});
 assert.equal(copy.operations.length,0);assert.ok(!copy.block.resourceId);assert.equal(valueOf(copy.block),'原始资料');
});
test('standalone URL uses an encoded stable resource key and resolves the live project',()=>{
 const project=fixture(),url=actions.resourceURL({project,isShared:true,room:{projectId:project.id}},canonicalRecord(project));
 assert.equal(new URL(url,'http://localhost').hash,'#/resource/resource%3Aresource_table');
 assert.equal(actions.resolveResource(project,canonicalRecord(project)).resource,project.resources[0]);
});
test('project import remaps canonical IDs and page/home references once, including unreferenced resources',()=>{
 const incoming=fixture(),current=fixture();incoming.resources.push({id:'unreferenced',type:'webgl',name:'独立程序',content:'const value = 7;',language:'javascript'});
 const homeBlock={...incoming.pages[0].blocks[0],id:'home_block'};incoming.home.modules.push(createHomeModule('content',{id:'home_shared',block:homeBlock}));incoming.home.modules.at(-1).block=homeBlock;
 const plan=prepareProjectImport({project:incoming},current),saved=applyOperations(current,[...plan.ops,plan.homeOperation]);
 assert.equal(plan.resources?.length,2);assert.equal(saved.resources.length,3);
 const imported=plan.resources.find(resource=>resource.type==='spreadsheet');assert.notEqual(imported.id,'resource_table');
 for(const page of plan.pages)assert.equal(saved.pages.find(item=>item.id===page.id).blocks[0].resourceId,imported.id);
 assert.equal(saved.home.modules.at(-1).block.resourceId,imported.id);assert.equal(saved.resources.find(item=>item.id==='resource_table').name,'共享预算');
});
test('single-page Markdown exports a portable snapshot instead of binding an imported page to an unrelated shared ID',()=>{
 const project=fixture(),markdown=pageToMarkdown(project.pages[0],project),target=fixture();target.resources[0].workbook=workbook('目标工程不同资料');
 const imported=importMarkdown(markdown,'页面.md',target);
 assert.equal(valueOf(imported.page.blocks[0]),'原始资料');assert.ok(!imported.page.blocks[0].resourceId);
});

test('resource edit timestamps reflect actual canonical changes, while no-op and instance edits retain history',()=>{
 const project=fixture();Object.assign(project.resources[0],{createdAt:date,updatedAt:date,updatedBy:'原作者'});
 const noop=applyOperations(project,[{kind:'resource:update',resourceId:'resource_table',patch:{name:'共享预算'},expected:{name:'共享预算'}}],{actor:'新作者'});
 assert.equal(noop.resources[0].updatedAt,date);assert.equal(noop.resources[0].updatedBy,'原作者');
 const instance=applyOperations(project,[{kind:'block:update',pageId:'page_source',id:'source',patch:{caption:'局部说明',span:12}}],{actor:'新作者'});
 assert.equal(instance.resources[0].updatedAt,date);assert.equal(instance.resources[0].updatedBy,'原作者');
 const changed=applyOperations(project,[{kind:'block:update',pageId:'page_source',id:'source',patch:{workbook:workbook('新值')},expected:{workbook:workbook(),resourceId:'resource_table'}}],{actor:'新作者'});
 assert.equal(changed.resources[0].createdAt,date);assert.notEqual(changed.resources[0].updatedAt,date);assert.equal(changed.resources[0].updatedBy,'新作者');
 assert.equal(collectProjectResources(changed).find(item=>item.resourceId==='resource_table').updatedAt,changed.resources[0].updatedAt);
});
test('resource creation records real dates, while normalization and pure import preserve supplied history',async()=>{
 const {createResource}=await import('../public/core/resources.js'),resource=createResource('webgl',{name:'独立代码'});
 assert.ok(Number.isFinite(Date.parse(resource.createdAt)));assert.equal(resource.createdAt,resource.updatedAt);assert.equal(resource.updatedBy,'');
 const original={...resource,createdAt:date,updatedAt:date,updatedBy:'历史作者'},project=fixture({linked:false});
 const imported=applyOperations(project,[{kind:'resource:add',resource:original}]);assert.deepEqual(imported.resources[0],original);
 const attributed=applyOperations(project,[{kind:'resource:add',resource:original}],{actor:'导入者'});
 assert.equal(attributed.resources[0].createdAt,date);assert.equal(attributed.resources[0].updatedBy,'导入者');assert.notEqual(attributed.resources[0].updatedAt,date);
});

test('large legacy page and home workbooks promote with one payload below the existing operation limit',()=>{
 for(const home of [false,true]){
  const project=fixture({linked:false}),big=workbook();big.sheets[0].rowCount=50;
  for(let row=1;row<=40;row++)big.sheets[0].cells[`A${row}`]={value:'值'.repeat(10000)};
  let record=sourceRecord(project);
  if(home){project.home.modules.push(createHomeModule('content',{id:'home_source',block:createBlock('spreadsheet',{id:'home_block',workbook:big})}));record={id:'home:home_source:home_block',kind:'spreadsheet',projectId:project.id,homeModuleId:'home_source',blockId:'home_block'};}
  else project.pages[0].blocks[0].workbook=big;
  const plan=actions.prepareResourceEmbedding(project,record),ops=[...plan.operations,{kind:'block:add',pageId:'page_target',block:plan.block}];
  assert.ok(new TextEncoder().encode(JSON.stringify(ops)).byteLength<2*1024*1024-2048);
  const changed=applyOperations(project,ops);assert.equal(changed.resources.length,1);assert.deepEqual(changed.resources[0].workbook,big);
  assert.deepEqual(changed.pages[1].blocks.at(-1).workbook,big);
 }
});
test('source promotion rejects deletion, archival, content changes and duplicate source races atomically',()=>{
 const original=fixture({linked:false}),first=actions.prepareResourceEmbedding(original,sourceRecord(original)),second=actions.prepareResourceEmbedding(original,sourceRecord(original));
 for(const mutate of [p=>p.pages[0].blocks.pop(),p=>{p.pages[0].archived=true;},p=>{p.pages[0].blocks[0].workbook=workbook('已更新');}]){
  const current=structuredClone(original);mutate(current);const before=structuredClone(current);
  assert.throws(()=>applyOperations(current,first.operations),error=>error.code==='CONFLICT');assert.deepEqual(current,before);
 }
 assert.throws(()=>applyOperations(original,[...first.operations,...second.operations]),error=>error.code==='CONFLICT');assert.equal(original.resources,undefined);
 const before=structuredClone(original);
 assert.throws(()=>applyOperations(original,[...first.operations,{kind:'block:add',pageId:'page_target',block:first.block,expectedLayout:[]}]),/排布已变化/);assert.deepEqual(original,before);
 const home=fixture({linked:false});home.home.modules.push(createHomeModule('content',{id:'home_source',block:home.pages[0].blocks[0]}));
 const plan=actions.prepareResourceEmbedding(home,{kind:'spreadsheet',projectId:home.id,homeModuleId:'home_source',blockId:'source'});
 home.home.modules.at(-1).block.id='replacement';assert.throws(()=>applyOperations(home,plan.operations),error=>error.code==='CONFLICT');assert.equal(home.resources,undefined);
});

test('project import transmits a large canonical workbook once across page and home references',()=>{
 const incoming=fixture(),current=fixture({linked:false}),big=workbook();big.sheets[0].rowCount=50;
 for(let row=1;row<=40;row++)big.sheets[0].cells[`A${row}`]={value:'值'.repeat(10000)};
 incoming.resources[0].workbook=big;
 incoming.home.modules.push(createHomeModule('content',{id:'home_shared',block:{...incoming.pages[0].blocks[0],id:'home_block'}}));
 const plan=prepareProjectImport(incoming,current),ops=[...plan.ops,plan.homeOperation];
 assert.ok(new TextEncoder().encode(JSON.stringify(ops)).byteLength<2*1024*1024-2048);
 for(const operation of plan.ops.filter(operation=>operation.kind==='page:add'))assert.equal(operation.page.blocks[0].workbook,undefined);
 assert.equal(plan.homeOperation.home.modules.at(-1).block.workbook,undefined);
 assert.deepEqual(plan.pages[0].blocks[0].workbook,big,'preview remains hydrated');
 const saved=applyOperations(current,ops),resource=plan.resources[0];
 assert.deepEqual(saved.resources.find(item=>item.id===resource.id).workbook,big);
 assert.deepEqual(saved.home.modules.at(-1).block.workbook,big);
 for(const page of plan.pages)assert.deepEqual(saved.pages.find(item=>item.id===page.id).blocks[0].workbook,big);
});

test('resource history uses the same strict ISO calendar dates as page expected-value guards',()=>{
 for(const value of ['2026-02-30T00:00:00.000Z','2026-11-05T24:00:00.000Z']){
  const project=fixture();project.resources[0].updatedAt=value;
  assert.throws(()=>validateProject(project),/有效 ISO 日期/);
 }
});

test('embedded payload saves lock source identity across retarget, detach and first promotion',()=>{
 const original=fixture();original.resources.push({...structuredClone(original.resources[0]),id:'resource_other',name:'同内容另一资料'});
 const edit={kind:'block:update',pageId:'page_source',id:'source',patch:{workbook:workbook('修改 A')},expected:{workbook:workbook()}};
 const retargeted=applyOperations(original,[{kind:'block:update',pageId:'page_source',id:'source',patch:{resourceId:'resource_other'},expected:{resourceId:'resource_table'}}]);
 assert.throws(()=>applyOperations(retargeted,[edit]),error=>error.code==='CONFLICT');
 const captured={...edit,expected:{...edit.expected,resourceId:'resource_table'}};
 assert.throws(()=>applyOperations(retargeted,[captured]),error=>error.code==='CONFLICT');
 const detached=applyOperations(original,[{kind:'block:update',pageId:'page_source',id:'source',patch:{resourceId:''},expected:{resourceId:'resource_table'}}]);
 assert.throws(()=>applyOperations(detached,[captured]),error=>error.code==='CONFLICT');
 const inline=fixture({linked:false}),promotion=actions.prepareResourceEmbedding(inline,sourceRecord(inline)),promoted=applyOperations(inline,promotion.operations);
 assert.throws(()=>applyOperations(promoted,[{...edit,expected:{...edit.expected,resourceId:''}}]),error=>error.code==='CONFLICT');
 assert.equal(valueOf(applyOperations(inline,[edit]).pages[0].blocks[0]),'修改 A','legacy inline operations remain compatible');
 assert.equal(valueOf(retargeted.resources[1]),'原始资料');
});

test('project import remaps canonical and composite legacy resource routes without rewriting literals or external projects',()=>{
 const incoming=fixture(),current=fixture(),url=key=>'#/resource/'+encodeURIComponent(key);
 const originals=['resource:resource_table','page:page_source:same','page:page_target:same','home:home_one:same','home:home_two:same'];
 const external='/?project=OTHER'+url(originals[0]),absolute='https://example.test/'+external;
 const content=originals.map((key,index)=>`[link${index}](${url(key)})`).join('\n')+`\n[external](${external})\n[absolute](${absolute})\n\`[literal](${url(originals[0])})\``;
 incoming.pages[0].blocks=[createBlock('markdown',{id:'links',content}),createBlock('spreadsheet',{id:'same',workbook:workbook('page one')})];
 incoming.pages[1].blocks=[createBlock('spreadsheet',{id:'same',workbook:workbook('page two')})];
 for(const [id,title] of [['home_one','home one'],['home_two','home two']])incoming.home.modules.push(createHomeModule('content',{id,title,block:createBlock('spreadsheet',{id:'same',workbook:workbook(title)})}));
 const plan=prepareProjectImport(incoming,current),first=plan.pages.find(page=>page.title==='源页面'),second=plan.pages.find(page=>page.title==='另一页面'),homes=plan.homeOperation.home.modules.filter(module=>module.type==='content');
 const mapped=[`resource:${plan.resources[0].id}`,`page:${first.id}:${first.blocks[1].id}`,`page:${second.id}:${second.blocks[0].id}`,...homes.map(module=>`home:${module.id}:${module.block.id}`)];
 const imported=first.blocks[0].content;
 for(const [index,key] of mapped.entries())assert.ok(imported.includes(`[link${index}](${url(key)})`),imported);
 assert.ok(imported.includes(`[external](${external})`));assert.ok(imported.includes(`[absolute](${absolute})`));assert.ok(imported.includes(`\`[literal](${url(originals[0])})\``));
});
test('missing imported resource routes cannot bind to unrelated canonical or legacy targets',()=>{
 const incoming=fixture({linked:false}),current=fixture(),url=key=>'#/resource/'+encodeURIComponent(key);
 current.pages.push(createPage('目标独有页面',{id:'destination_only',blocks:[createBlock('spreadsheet',{id:'same'})]}));
 current.home.modules.push(createHomeModule('content',{id:'destination_home',block:createBlock('spreadsheet',{id:'same'})}));
 const keys=['resource:resource_table','page:destination_only:same','home:destination_home:same'];
 incoming.pages[0].blocks=[createBlock('markdown',{id:'links',content:keys.map((key,index)=>`[missing${index}](${url(key)})`).join('\n')})];
 const plan=prepareProjectImport(incoming,current),text=plan.pages[0].blocks[0].content;
 for(const key of keys)assert.ok(!text.includes(url(key)),text);
 assert.match(text,/missing_resource|missing_page|missing_home/);assert.ok(plan.warnings.some(warning=>warning.includes('资料引用')));
});

test('moving a block between pages preserves paragraph authors while a new copy is attributed separately',()=>{
 const base=fixture({linked:false}),pageId='page_source';
 const block=createBlock('markdown',{id:'memo',content:'初稿\n\n结论'});
 const written=applyOperations(base,[{kind:'block:add',pageId,block}],{actor:'原作者'});
 const add={kind:'block:add',pageId:'page_target',block};
 const copied=applyOperations(written,[add],{actor:'复制者'});
 const moved=applyOperations(written,[add,{kind:'block:remove',pageId,id:'memo'},
   {kind:'block:update',pageId:'page_target',id:'memo',patch:{content:'初稿\n\n已复核'}}],{actor:'复核人'});
 const key='block:memo:content';
 assert.deepEqual(copied.pages[1].paragraphAuthors[key],['复制者','复制者']);
 assert.deepEqual(moved.pages[1].paragraphAuthors[key],['原作者','复核人']);
 assert.equal(moved.pages[0].paragraphAuthors?.[key],undefined);
 assert.deepEqual(written.pages[0].paragraphAuthors[key],['原作者','原作者']);
});

test('promoting an embedded workbook carries bylines from a page or home, keeping its caption on the host',()=>{
 for(const home of [false,true]){
  const base=fixture({linked:false}),block=base.pages[0].blocks[0];
  const id=block.workbook.sheets[0].id;
  const key='sheet:'+id+':A1',prefix=home?'module:home_source:':'block:source:';
  const source=home?{id:'home:home_source:source',kind:'spreadsheet',projectId:base.id,homeModuleId:'home_source',blockId:block.id}:sourceRecord(base);
  if(home)base.home.modules.push(createHomeModule('content',{id:'home_source',block}));
  const host=project=>home?project.home:project.pages[0];
  host(base).paragraphAuthors={[prefix+key]:['作者'],[prefix+'caption']:['说明人']};
  const plan=actions.prepareResourceEmbedding(base,source);
  const saved=applyOperations(base,plan.operations,{actor:'分享人'});
  assert.deepEqual(saved.resources[0].paragraphAuthors,{name:['分享人'],[key]:['作者']});
  assert.deepEqual(host(saved).paragraphAuthors,{[prefix+'caption']:['说明人']});
  assert.equal(host(base).paragraphAuthors[prefix+key][0],'作者');
 }
});
