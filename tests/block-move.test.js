import test from 'node:test';
import assert from 'node:assert/strict';
import {createBlock,createPage} from '../public/core/wiki.js';
import {applyOperations} from '../public/core/operations.js';
import * as placement from '../public/core/block-placement.js';

const call=(name,...args)=>{assert.equal(typeof placement[name],'function',`${name} implements existing-block placement`);return placement[name](...args);};
const date='2026-11-05T00:00:00.000Z';
const page=(spans=[])=>createPage('移动排布',{id:'page_move',createdAt:date,blocks:spans.map((span,index)=>createBlock('markdown',{id:`block_${index}`,span,content:`原文 ${index}`}))});
const project=p=>({id:'PROJECT',name:'项目',revision:0,createdAt:date,updatedAt:date,documents:[{id:'doc_1',name:'图表',mode:'graph',source:'',graph:{direction:'LR',nodes:[],edges:[],groups:[]}}],pages:[p]});
const values=p=>p.blocks.map(block=>[block.id,block.span]);
const rows=p=>{const result=[];for(const block of p.blocks){let row=result.at(-1);if(!row||row.reduce((sum,b)=>sum+b.span,0)+block.span>12)result.push(row=[]);row.push(block);}return result.map(row=>row.map(block=>block.id));};
const move=(p,id,target)=>{const plan=call('planBlockMove',p,id,target);assert.ok(plan);const ops=call('buildBlockMoveOperations',p,id,plan);return {plan,ops,page:applyOperations(project(p),ops).pages[0]};};
const geometry=p=>{let left=0,top=0,used=0;return {grid:{left:0,top:0,width:1200,height:600},gap:20,blocks:p.blocks.map(block=>{if(used+block.span>12){left=0;top+=120;used=0;}const result={id:block.id,span:block.span,left,top,width:block.span*1220/12-20,height:100};left+=block.span*1220/12;used+=block.span;return result;})};};

test('left/right moves use one move operation, two equal halves and retain identity and authored references',()=>{
 for(const position of ['left','right']){
  const p=page([12,12,12]);p.blocks[2]=createBlock('diagram',{id:'block_2',span:12,docId:'doc_1',content:'graph LR\n A-->B',caption:'自己的说明'});
  const original=structuredClone(p),result=move(p,'block_2',{position,targetId:'block_0'});
  assert.deepEqual(values(result.page),position==='left'?[['block_2',6],['block_0',6],['block_1',12]]:[['block_0',6],['block_2',6],['block_1',12]]);
  assert.deepEqual(result.page.blocks.find(block=>block.id==='block_2'),{...original.blocks[2],span:6});
  assert.equal(result.ops.filter(op=>op.kind==='block:move').length,1);
  assert.ok(result.ops.every(op=>op.kind==='block:move'||op.kind==='block:update'));
  assert.ok(result.ops.filter(op=>op.kind==='block:update').every(op=>op.expected?.span===p.blocks.find(block=>block.id===op.id).span));
  assert.deepEqual(p,original);
 }
});

test('moving into two halves creates thirds and expanding the source survivors preserves original row boundaries',()=>{
 const p=page([6,6,4,4,4,12]);
 const result=move(p,'block_3',{position:'left',targetId:'block_1'});
 assert.deepEqual(values(result.page),[['block_0',4],['block_3',4],['block_1',4],['block_2',6],['block_4',6],['block_5',12]]);
 assert.deepEqual(rows(result.page),[['block_0','block_3','block_1'],['block_2','block_4'],['block_5']]);
});

test('before/after drop creates a full row and the remaining half of the source row expands',()=>{
 for(const position of ['before','after']){
  const p=page([6,6,4,4,4]),result=move(p,'block_1',{position,targetId:'block_3'});
  assert.deepEqual(values(result.page),position==='before'?[['block_0',12],['block_1',12],['block_2',4],['block_3',4],['block_4',4]]:[['block_0',12],['block_2',4],['block_3',4],['block_4',4],['block_1',12]]);
 }
});

test('moving into an unused slot uses a half or third and retains the target row widths',()=>{
 for(const [widths,expected] of [
  [[6,12,12],[['block_0',6],['block_2',6],['block_1',12]]],
  [[4,4,12,12],[['block_0',4],['block_1',4],['block_3',4],['block_2',12]]],
  [[4,12,12],[['block_0',4],['block_2',6],['block_1',12]]],
 ]){
  const p=page(widths),source=p.blocks.at(-1).id,targetId=widths[1]===4?'block_1':'block_0';
  assert.deepEqual(values(move(p,source,{position:'slot',targetId}).page),expected);
 }
});

test('moving within a row reorders only that row and retains the preceding and following rows',()=>{
 const p=page([12,4,4,4,12]),result=move(p,'block_3',{position:'left',targetId:'block_1'});
 assert.deepEqual(values(result.page),[['block_0',12],['block_3',4],['block_1',4],['block_2',4],['block_4',12]]);
 assert.deepEqual(result.ops.filter(op=>op.kind==='block:update'&&Object.keys(op.patch).length),[]);
});

test('all self drops, unchanged adjacent positions and the original vacant slot are no-ops',()=>{
 const p=page([6,4,12]),before=structuredClone(p);
 for(const position of ['left','right','before','after','slot']){
  const result=move(p,'block_0',{position,targetId:'block_0'});
  assert.equal(result.plan.noOp,true);assert.deepEqual(result.ops,[]);assert.deepEqual(result.page,p);
 }
 for(const [id,target] of [['block_0',{position:'left',targetId:'block_1'}],['block_1',{position:'right',targetId:'block_0'}],['block_1',{position:'slot',targetId:'block_0'}]]){
  const result=move(p,id,target);assert.equal(result.plan.noOp,true);assert.deepEqual(result.ops,[]);
 }
 assert.deepEqual(p,before);
});

test('dropping anywhere over the dragged block is a no-op even when edge hit testing selects a row sibling',()=>{
 const p=page([6,6,12]),rects=geometry(p);
 for(const point of [{x:20,y:1},{x:20,y:50},{x:580,y:99}]){
  const plan=call('planBlockMove',p,'block_0',rects,point);
  assert.equal(plan.noOp,true);assert.deepEqual(call('buildBlockMoveOperations',p,'block_0',plan),[]);
 }
});

test('the unused vertical space of a short source block still belongs to its original row slot',()=>{
 const p=page([6,6,12]),rects=geometry(p);rects.blocks[0].height=20;
 const plan=call('planBlockMove',p,'block_0',rects,{x:550,y:65});
 assert.equal(plan.noOp,true);assert.deepEqual(call('buildBlockMoveOperations',p,'block_0',plan),[]);
});

test('move preview matches the eventual half/third region and row boundary',()=>{
 const p=page([12,6,6,12]),rects=geometry(p);
 const left=call('planBlockMove',p,'block_3',rects,{x:60,y:50});
 assert.deepEqual(left.indicator,{kind:'area',left:0,top:0,width:590,height:100});
 const thirds=call('planBlockMove',p,'block_3',rects,{x:650,y:170});
 assert.equal(thirds.indicator.left,1220/3);assert.equal(thirds.indicator.width,1160/3);
 const before=call('planBlockMove',p,'block_3',rects,{x:800,y:122});
 assert.equal(before.indicator.kind,'line');assert.equal(before.span,12);
});

test('shrinking the target first block cannot pull it into the preceding partial row, for moves or additions',()=>{
 const p=page([6,12,12]),target={position:'right',targetId:'block_1'};
 const result=move(p,'block_2',target);
 assert.deepEqual(rows(result.page),[['block_0'],['block_1','block_2']]);
 assert.deepEqual(values(result.page),[['block_0',12],['block_1',6],['block_2',6]]);
 const insertPlan=placement.planBlockPlacement(p,target);
 const added=applyOperations(project(p),placement.buildPlacementOperations(p,createBlock('markdown',{id:'new_block'}),insertPlan)).pages[0];
 assert.deepEqual(rows(added),[['block_0'],['block_1','new_block'],['block_2']]);
});

test('removing a complete source row does not merge its formerly separated neighbours',()=>{
 const p=page([6,12,4,12]),result=move(p,'block_1',{position:'after',targetId:'block_3'});
 assert.deepEqual(rows(result.page),[['block_0'],['block_2'],['block_3'],['block_1']]);
 assert.deepEqual(values(result.page),[['block_0',12],['block_2',4],['block_3',12],['block_1',12]]);
});

test('a full row of thirds moves to a new row instead of creating a fourth unsupported column',()=>{
 const p=page([4,4,4,12]),result=move(p,'block_3',{position:'right',targetId:'block_1'});
 assert.deepEqual(values(result.page),values(p));assert.equal(result.plan.noOp,true);assert.deepEqual(result.ops,[]);
 const moved=move(p,'block_3',{position:'left',targetId:'block_1'});
 assert.deepEqual(values(moved.page),[['block_3',12],['block_0',4],['block_1',4],['block_2',4]]);
});

test('mobile stacked moves use the visible block boundary and keep desktop rows from splitting accidentally',()=>{
 const p=page([6,6,12]),rects={...geometry(p),stacked:true,blocks:p.blocks.map((block,index)=>({id:block.id,span:block.span,left:0,top:index*120,width:1200,height:100}))};
 const plan=call('planBlockMove',p,'block_2',rects,{x:200,y:90});
 const result=applyOperations(project(p),call('buildBlockMoveOperations',p,'block_2',plan)).pages[0];
 assert.deepEqual(values(result),[['block_0',12],['block_2',12],['block_1',12]]);
 assert.equal(plan.indicator.kind,'line');
});

test('returning to the same visible mobile position does not rewrite stored desktop widths',()=>{
 const p=page([6,6,12]);
 for(const [source,position,targetId] of [['block_0','before','block_1'],['block_1','after','block_0']]){
  const result=move(p,source,{position,targetId,stacked:true});assert.equal(result.plan.noOp,true);assert.deepEqual(result.ops,[]);assert.deepEqual(result.page,p);
 }
});

test('stale layouts, stale geometry, changed page, missing source and archived pages are rejected',()=>{
 const p=page([12,12,12]),plan=call('planBlockMove',p,'block_2',{position:'left',targetId:'block_0'});
 for(const mutate of [p=>p.blocks.reverse(),p=>{p.blocks[0].span=6;},p=>p.blocks.pop(),p=>{p.id='other_page';},p=>{p.archived=true;}]){
  const stale=structuredClone(p);mutate(stale);assert.throws(()=>call('buildBlockMoveOperations',stale,'block_2',plan),/排布|只读|归档|页面/);
 }
 assert.equal(call('planBlockMove',p,'missing',{position:'append'}),null);
 assert.equal(call('planBlockMove',page([]),'block_0',{position:'append'}),null);
 const staleGeometry=geometry(p);staleGeometry.blocks.reverse();assert.equal(call('planBlockMove',p,'block_2',staleGeometry,{x:50,y:50}),null);
});

test('concurrent text edits survive movement while concurrent span edits atomically reject it',()=>{
 const p=page([6,6,12]),plan=call('planBlockMove',p,'block_2',{position:'left',targetId:'block_0'});
 const edited=structuredClone(p);edited.blocks[2].content='拖动前刚保存的草稿';
 const ops=call('buildBlockMoveOperations',edited,'block_2',plan);
 assert.equal(applyOperations(project(edited),ops).pages[0].blocks.find(block=>block.id==='block_2').content,'拖动前刚保存的草稿');
 edited.blocks[0].span=4;
 assert.throws(()=>applyOperations(project(edited),ops),/排布已变化|span.*修改|冲突/);
 assert.deepEqual(values(edited),[['block_0',4],['block_1',6],['block_2',12]]);
});

test('a saved move plan rejects concurrent reorders and deletions at the atomic operation boundary',()=>{
 const p=page([12,6,6,12]),result=move(p,'block_3',{position:'left',targetId:'block_0'});
 assert.deepEqual(result.ops[0].expectedLayout,p.blocks.map(({id,span})=>({id,span})));
 for(const mutate of [p=>{[p.blocks[1],p.blocks[2]]=[p.blocks[2],p.blocks[1]];},p=>{p.blocks.splice(1,1);}]){
  const remote=structuredClone(p);mutate(remote);const before=structuredClone(remote);
  assert.throws(()=>applyOperations(project(remote),result.ops),/排布已变化/);assert.deepEqual(remote,before);
 }
});

test('existing-block payloads reject cross-page, cross-project, read-only and malformed drags',()=>{
 const origin={blockId:'block_0',pageId:'page_move',projectId:'PROJECT'},encoded=call('createBlockDragPayload',origin),context={pageId:'page_move',projectId:'PROJECT',editable:true};
 assert.deepEqual(call('parseBlockDragPayload',encoded,context),origin);
 for(const changed of [{...context,pageId:'page_other'},{...context,projectId:'OTHER'},{...context,editable:false}])assert.equal(call('parseBlockDragPayload',encoded,changed),null);
 for(const source of ['not JSON','{}',JSON.stringify({kind:'wenshu-block',version:1,...origin,blockId:'../unsafe'}),placement.createComponentDragPayload({type:'image',projectId:'PROJECT',pageId:'page_move'})])assert.equal(call('parseBlockDragPayload',source,context),null);
});
