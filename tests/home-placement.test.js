import test from 'node:test';
import assert from 'node:assert/strict';
import {createDefaultHome,createHomeModule} from '../public/core/home.js';
import {createPage,createBlock} from '../public/core/wiki.js';
import {createResource} from '../public/core/resources.js';
import {validateProject,applyOperations} from '../public/core/operations.js';
import {collectProjectResources} from '../public/core/resource-index.js';
import {planBlockPlacement,planBlockMove} from '../public/core/block-placement.js';
import {beginHomeDraft,settleHomeSave} from '../public/wiki-home-drafts.js';
const api=await import('../public/home-placement.js').catch(()=>({}));
const date='2026-11-05T00:00:00.000Z';
function project({homeSource=false,canonical=false}={}){
 const sheet=createBlock('spreadsheet',{id:'sheet'});sheet.workbook.sheets[0].cells.A1={value:'初始'};
 const p={id:'PROJECT',name:'首页测试',revision:0,createdAt:date,updatedAt:date,documents:[{id:'doc',name:'图表',mode:'graph',source:'',graph:{direction:'LR',nodes:[],edges:[],groups:[]}}],home:createDefaultHome(),pages:[createPage('普通页',{id:'source_page',blocks:homeSource?[]:[sheet]})]};
 if(homeSource)p.home.modules.push(createHomeModule('content',{id:'source_home',block:sheet}));
 if(canonical){const resource=createResource('spreadsheet',{id:'resource_sheet',name:'共享表',workbook:sheet.workbook});p.resources=[resource];(homeSource?p.home.modules.at(-1).block:p.pages[0].blocks[0]).resourceId=resource.id;}
 return validateProject(p);
}
const record=p=>collectProjectResources(p).find(r=>r.kind==='spreadsheet');
test('home placement reuses row plans while retaining core modules and block identity',()=>{
 const p=project(),view=api.homePlacementPage(p.home),plan=planBlockPlacement(view,{position:'right',targetId:'home_search'}),block=createBlock('heading',{content:'标题'});
 const result=api.placeHomeBlock(p.home,block,plan);
 assert.equal(result.home.modules.length,p.home.modules.length+1);assert.equal(result.home.modules.find(m=>m.id==='home_search').span,6);assert.equal(result.module.span,6);assert.equal(result.module.block.id,block.id);
 assert.deepEqual(p.home.modules.map(m=>m.span),[12,12,12,6,6]);
 for(const kind of ['search','pages','recent','tags'])assert.equal(result.home.modules.filter(m=>m.type===kind).length,1);
 const move=planBlockMove(api.homePlacementPage(result.home),result.module.id,{position:'before',targetId:'home_featured'});
 assert.equal(api.moveHomeModule(result.home,result.module.id,move).modules[0].block.id,block.id);
 assert.throws(()=>api.placeHomeBlock({...p.home,modules:p.home.modules.slice(1)},block,plan),/排布/);
});
test('home resource insertion is a draft; cancel leaves canonical and legacy projects unchanged',()=>{
 for(const canonical of [false,true]){const p=project({canonical}),before=structuredClone(p),draft=beginHomeDraft(p.id,p.home),plan=planBlockPlacement(api.homePlacementPage(draft.value));const placed=api.placeHomeResource(p,draft,record(p),plan);
 assert.deepEqual(p,before);assert.equal(placed.draft.value.modules.length,p.home.modules.length+1);assert.equal(placed.draft.resourceOperations.length,canonical?0:1);assert.equal(placed.draft.value.modules.at(-1).block.workbook.sheets[0].cells.A1.value,'初始');}
});
test('legacy page promotion and final home commit share one atomic batch with truthful acknowledgement',()=>{
 const p=project(),draft=beginHomeDraft(p.id,p.home),placed=api.placeHomeResource(p,draft,record(p),planBlockPlacement(api.homePlacementPage(draft.value))),save=api.prepareHomeCommit(p,placed.draft),saved=applyOperations(p,save.operations,{nickname:'本机作者'});
 assert.equal(saved.resources.length,1);assert.equal(saved.pages[0].blocks[0].resourceId,saved.home.modules.at(-1).block.resourceId);assert.equal(settleHomeSave(save.draft,{status:'ack',context:save.context,project:saved}),null);
 const changed=structuredClone(p);changed.pages[0].blocks[0].workbook.sheets[0].cells.A1={value:'远端改动'};
 assert.throws(()=>applyOperations(changed,save.operations),/改变|变化|冲突|修改/);assert.equal(changed.resources,undefined);assert.equal(changed.home.modules.length,p.home.modules.length);
});
test('promoting an existing home source uses base CAS and preserves edits in that same draft',()=>{
 const p=project({homeSource:true}),draft=beginHomeDraft(p.id,p.home);draft.value.modules.at(-1).block.workbook.sheets[0].cells.A1={value:'首页草稿'};
 const placed=api.placeHomeResource(p,draft,record(p),planBlockPlacement(api.homePlacementPage(draft.value))),save=api.prepareHomeCommit(p,placed.draft),saved=applyOperations(p,save.operations);
 assert.equal(saved.resources.length,1);const refs=saved.home.modules.filter(m=>m.block?.resourceId);assert.equal(refs.length,2);assert.ok(refs.every(m=>m.block.workbook.sheets[0].cells.A1.value==='首页草稿'));
 const remote=structuredClone(p);remote.home.title='远端首页';assert.throws(()=>applyOperations(remote,save.operations),/首页.*修改/);assert.equal(remote.resources,undefined);
});
test('repeated reuse of a pending legacy source creates one resource and coherent references',()=>{
 const p=project({homeSource:true}),draft=beginHomeDraft(p.id,p.home),r=record(p);let placed=api.placeHomeResource(p,draft,r,planBlockPlacement(api.homePlacementPage(draft.value)));
 placed=api.placeHomeResource(p,placed.draft,r,planBlockPlacement(api.homePlacementPage(placed.draft.value)));
 assert.equal(placed.draft.resourceOperations.length,1);const save=api.prepareHomeCommit(p,placed.draft),saved=applyOperations(p,save.operations);assert.equal(saved.resources.length,1);assert.equal(saved.home.modules.filter(m=>m.block?.resourceId).length,3);
});
test('home placement enforces capacity and draft identity before preparing any write',()=>{
 const p=project(),draft=beginHomeDraft(p.id,p.home);assert.throws(()=>api.prepareHomeCommit({...p,id:'OTHER'},draft),/工程/);
 while(draft.value.modules.length<40)draft.value.modules.push(createHomeModule('content'));
 assert.throws(()=>api.placeHomeResource(p,draft,record(p),planBlockPlacement(api.homePlacementPage(draft.value))),/40/);assert.equal(p.resources,undefined);
});
test('a newly inserted reference keeps edits made before the first explicit home save',()=>{
 for(const canonical of [false,true]){
  const p=project({canonical}),draft=beginHomeDraft(p.id,p.home);
  const placed=api.placeHomeResource(p,draft,record(p),planBlockPlacement(api.homePlacementPage(draft.value)));
  placed.draft.value.modules.at(-1).block.workbook.sheets[0].cells.A1={value:'拖入后修改'};
  const prepared=api.prepareHomeCommit(p,placed.draft),saved=applyOperations(p,prepared.operations);
  assert.equal(saved.resources[0].workbook.sheets[0].cells.A1.value,'拖入后修改');
  assert.equal(saved.pages[0].blocks[0].workbook.sheets[0].cells.A1.value,'拖入后修改');
  assert.equal(saved.home.modules.at(-1).block.workbook.sheets[0].cells.A1.value,'拖入后修改');
  assert.equal(settleHomeSave(prepared.draft,{status:'ack',context:prepared.context,project:saved}),null);
 }
});
test('new home reference edits use captured source expectations and keep concurrent data intact',()=>{
 const p=project({canonical:true}),draft=beginHomeDraft(p.id,p.home),placed=api.placeHomeResource(p,draft,record(p),planBlockPlacement(api.homePlacementPage(draft.value)));
 placed.draft.value.modules.at(-1).block.workbook.sheets[0].cells.A1={value:'我的修改'};
 const remote=structuredClone(p);remote.resources[0].workbook.sheets[0].cells.A1={value:'他人修改'};
 assert.throws(()=>api.prepareHomeCommit(validateProject(remote),placed.draft),/变化|修改|冲突|改变/);
 assert.equal(remote.resources[0].workbook.sheets[0].cells.A1.value,'他人修改');
});
test('editing one new reference updates unchanged copies and divergent draft edits are rejected',()=>{
 const p=project({canonical:true}),draft=beginHomeDraft(p.id,p.home),first=api.placeHomeResource(p,draft,record(p),planBlockPlacement(api.homePlacementPage(draft.value)));
 const second=api.placeHomeResource(p,first.draft,record(p),planBlockPlacement(api.homePlacementPage(first.draft.value)));
 second.draft.value.modules.at(-1).block.workbook.sheets[0].cells.A1={value:'统一修改'};
 const saved=applyOperations(p,api.prepareHomeCommit(p,second.draft).operations);
 assert.ok(saved.home.modules.filter(m=>m.block?.resourceId).every(m=>m.block.workbook.sheets[0].cells.A1.value==='统一修改'));
 second.draft.value.modules.at(-2).block.workbook.sheets[0].cells.A1={value:'不同的修改'};
 assert.throws(()=>api.prepareHomeCommit(p,second.draft),/冲突|不同/);
});
