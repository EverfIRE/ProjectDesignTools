import test from 'node:test';
import assert from 'node:assert/strict';
import {createBlock,createPage} from '../public/core/wiki.js';
import {applyOperations} from '../public/core/operations.js';
import {planBlockPlacement,buildPlacementOperations,planBlockMove,buildBlockMoveOperations,pagePlacementSignature} from '../public/core/block-placement.js';

const date='2026-11-05T00:00:00.000Z';
const page=spans=>createPage('尺寸排布',{id:'page_sizes',createdAt:date,blocks:spans.map((span,index)=>createBlock('markdown',{id:`block_${index}`,span,content:`正文 ${index}`}))});
const project=p=>({id:'PROJECT',name:'项目',revision:0,createdAt:date,updatedAt:date,documents:[{id:'doc_1',name:'图表',mode:'graph',source:'',graph:{direction:'LR',nodes:[],edges:[],groups:[]}}],pages:[p]});
const rows=p=>{const result=[];let used=12;for(const block of p.blocks){if(used+block.span>12){result.push([]);used=0;}result.at(-1).push(block);used+=block.span;}return result;};
const insert=(p,target)=>{const plan=planBlockPlacement(p,target);assert.ok(plan);const added=createBlock('markdown',{id:'inserted',content:'新增正文',height:135});return {plan,result:applyOperations(project(p),buildPlacementOperations(p,added,plan)).pages[0]};};
const move=(p,id,target)=>{const plan=planBlockMove(p,id,target);assert.ok(plan);return {plan,result:applyOperations(project(p),buildBlockMoveOperations(p,id,plan)).pages[0]};};
const geometry=p=>{let column=0,top=0;return {grid:{left:0,top:0,width:1200,height:1200},gap:20,blocks:p.blocks.map(block=>{if(column+block.span>12){column=0;top+=120;}const result={id:block.id,span:block.span,left:column*1220/12,top,width:block.span*1220/12-20,height:100};column+=block.span;return result;})};};

function assertWholeRows(p){
 for(const row of rows(p)){
  assert.ok(row.every(block=>Number.isInteger(block.span)&&block.span>=1&&block.span<=12));
  assert.ok(row.reduce((total,block)=>total+block.span,0)<=12);
 }
}

test('every stored whole-column width remains eligible for insertion and existing-block movement',()=>{
 for(let span=1;span<=12;span++){
  const p=page([span,12,12]),before=structuredClone(p);
  assert.ok(pagePlacementSignature(p));
  const added=insert(p,{position:'left',targetId:'block_0'});
  assert.deepEqual(rows(added.result)[0].map(block=>[block.id,block.span]),[['inserted',6],['block_0',6]]);
  assert.equal(added.result.blocks[0].height,135);
  const moved=move(p,'block_2',{position:'left',targetId:'block_0'});
  assert.deepEqual(rows(moved.result)[0].map(block=>[block.id,block.span]),[['block_2',6],['block_0',6]]);
  assert.deepEqual(p,before);
 }
});

test('custom rows split into four through twelve integer columns without fractional or zero spans',()=>{
 for(let count=3;count<12;count++){
  const widths=count===3?[5,4,3]:Array.from({length:count},(_,index)=>Math.floor(12/count)+(index<12%count?1:0));
  const p=page([...widths,12]);
  for(const action of ['insert','move']){
   const target={position:'right',targetId:'block_1'};
   const {result}=action==='insert'?insert(p,target):move(p,`block_${count}`,target);
   const first=rows(result)[0];
   assert.equal(first.length,count+1);
   assert.equal(first.reduce((sum,block)=>sum+block.span,0),12);
   assert.ok(Math.max(...first.map(block=>block.span))-Math.min(...first.map(block=>block.span))<=1);
   assert.equal(first[2].id,action==='insert'?'inserted':`block_${count}`);
   assertWholeRows(result);
  }
 }
});

test('a full twelve-item row falls back to a distinct full row and preserves all existing small blocks',()=>{
 const p=page([...Array(12).fill(1),12]);
 for(const position of ['left','right']){
  const {plan,result}=insert(p,{position,targetId:'block_5'});
  assert.equal(plan.position,position==='left'?'before':'after');
  assert.equal(result.blocks.find(block=>block.id==='inserted').span,12);
  assert.deepEqual(rows(result).find(row=>row.length===12).map(block=>block.id),p.blocks.slice(0,12).map(block=>block.id));
  assertWholeRows(result);
 }
});

test('unused custom row slots accept one, two or three columns without rewriting neighbours',()=>{
 for(const [widths,available] of [[[5,6],1],[[7,3],2],[[9],3]]){
  const p=page([...widths,12,12]),target={position:'slot',targetId:`block_${widths.length-1}`};
  const added=insert(p,target),moved=move(p,`block_${p.blocks.length-1}`,target);
  for(const result of [added.result,moved.result]){
   const first=rows(result)[0];assert.deepEqual(first.slice(0,-1).map(block=>block.span),widths);
   assert.equal(first.at(-1).span,available);assert.equal(first.reduce((sum,block)=>sum+block.span,0),12);
   assertWholeRows(result);
  }
 }
});

test('leaving a five-item source row repacks whole columns while retaining original row boundaries and resource payload',()=>{
 const p=page([2,2,2,2,2,12,12]);
 p.blocks[2]=createBlock('image',{id:'block_2',span:2,height:193,mediaId:'media_1',url:'https://example.com/original.png',alt:'原始说明',caption:'自己的标题'});
 const original=structuredClone(p.blocks[2]),{result}=move(p,'block_2',{position:'left',targetId:'block_5'});
 assert.deepEqual(rows(result).map(row=>row.map(block=>block.id)),[['block_0','block_1','block_3','block_4'],['block_2','block_5'],['block_6']]);
 assert.deepEqual(rows(result)[0].map(block=>block.span),[3,3,3,3]);
 assert.deepEqual(result.blocks.find(block=>block.id==='block_2'),{...original,span:6});
 assertWholeRows(result);
});

test('side insertion preserves a preceding partial row when the next resized row starts smaller',()=>{
 const p=page([6,7,5,12]);
 const {result}=insert(p,{position:'left',targetId:'block_1'});
 assert.deepEqual(rows(result).map(row=>row.map(block=>block.id)),[['block_0'],['inserted','block_1','block_2'],['block_3']]);
 assert.deepEqual(rows(result)[0].map(block=>block.span),[12]);
 assertWholeRows(result);
});

test('custom-span geometric preview matches the exact final column allocation and mobile remains stacked',()=>{
 const p=page([3,3,2,2,2,12]),g=geometry(p),hit=g.blocks[2];
 const plan=planBlockPlacement(p,g,{x:hit.left+hit.width-2,y:50});
 assert.equal(plan.span,2);assert.equal(plan.position,'right');
 const result=applyOperations(project(p),buildPlacementOperations(p,createBlock('markdown',{id:'inserted'}),plan)).pages[0];
 const row=rows(result)[0],index=row.findIndex(block=>block.id==='inserted'),column=row.slice(0,index).reduce((sum,block)=>sum+block.span,0);
 assert.equal(plan.indicator.left,column*1220/12);assert.equal(plan.indicator.width,2*1220/12-20);
 const mobile={...g,stacked:true,blocks:p.blocks.map((block,index)=>({id:block.id,span:block.span,left:0,top:index*120,width:1200,height:100}))};
 const stacked=planBlockPlacement(p,mobile,{x:600,y:50});
 assert.equal(stacked.span,12);assert.equal(stacked.indicator.kind,'line');
});

test('custom-span drag signatures reject stale widths and order while content-only updates remain compatible',()=>{
 const p=page([5,3,2,2,12]),plan=planBlockMove(p,'block_4',{position:'left',targetId:'block_0'});
 const current=structuredClone(p);current.blocks[4].content='刚保存的正文';
 const ops=buildBlockMoveOperations(current,'block_4',plan);
 assert.equal(applyOperations(project(current),ops).pages[0].blocks[0].content,'刚保存的正文');
 for(const mutate of [p=>{p.blocks[1].span=2;},p=>{[p.blocks[1],p.blocks[2]]=[p.blocks[2],p.blocks[1]];}]){
  const stale=structuredClone(current);mutate(stale);
  assert.throws(()=>buildBlockMoveOperations(stale,'block_4',plan),/排布已变化/);
 }
 for(const invalid of [0,13,2.5,NaN,'5']){const bad=structuredClone(p);bad.blocks[0].span=invalid;assert.equal(pagePlacementSignature(bad),null);}
});
