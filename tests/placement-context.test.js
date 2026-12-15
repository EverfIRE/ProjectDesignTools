import test from 'node:test';
import assert from 'node:assert/strict';
import * as palette from '../public/component-palette.js';
import {planBlockMove,buildBlockMoveOperations} from '../public/core/block-placement.js';
import {createBlock,createPage} from '../public/core/wiki.js';
import {applyOperations} from '../public/core/operations.js';

function fixture(){
 const date='2026-11-05T00:00:00.000Z',page=createPage('正文',{id:'page_context',blocks:[createBlock('markdown',{id:'block_a',content:'已保存正文'}),createBlock('markdown',{id:'block_b',content:'待保存草稿'})]});
 let project={id:'PROJECT',name:'项目',revision:0,createdAt:date,updatedAt:date,documents:[{id:'doc_1',name:'图表',mode:'graph',source:'',graph:{direction:'LR',nodes:[],edges:[],groups:[]}}],pages:[page]},writable=true,context={workspace:'workspace_a',localId:'local_a',view:1},resolveWrite,rejectWrite;
 const written=new Promise((resolve,reject)=>{resolveWrite=resolve;rejectWrite=reject;}),calls=[];
 const placement=planBlockMove(page,'block_b',{position:'left',targetId:'block_a'}),request={projectId:'PROJECT',pageId:page.id,placement,origin:{...context}};
 const hooks={getPage:()=>project.pages[0],getProject:()=>project,getContext:()=>({...context}),isEditable:()=>writable,
  flushDrafts:()=>{calls.push('draft');project=applyOperations(project,[{kind:'block:update',pageId:page.id,id:'block_b',patch:{content:'刚输入的新草稿'}}]);},
  flushWrites:()=>{calls.push('flush');return written;}};
 const execute=async()=>{assert.equal(typeof palette.preparePagePlacement,'function');const current=await palette.preparePagePlacement(request,hooks);calls.push('commit');project=applyOperations(project,buildBlockMoveOperations(current,'block_b',placement));return project;};
 return {request,hooks,calls,execute,get project(){return project;},resolveWrite,rejectWrite,changeContext:patch=>Object.assign(context,patch),setWritable:value=>{writable=value;},changePage:mutate=>mutate(project.pages[0])};
}

test('placement waits for drafts, then commits one move batch using the saved content',async()=>{
 const f=fixture(),pending=f.execute();assert.deepEqual(f.calls,['draft','flush']);
 assert.deepEqual(f.project.pages[0].blocks.map(block=>block.id),['block_a','block_b']);
 f.resolveWrite();const project=await pending;
 assert.deepEqual(f.calls,['draft','flush','commit']);
 assert.deepEqual(project.pages[0].blocks.map(block=>[block.id,block.span,block.content]),[['block_b',6,'刚输入的新草稿'],['block_a',6,'已保存正文']]);
});

test('permission loss, navigation, same-ID workspace replacement and layout changes during draft writes reject placement',async()=>{
 for(const change of [f=>f.setWritable(false),f=>f.changeContext({view:2}),f=>f.changeContext({workspace:'workspace_b'}),f=>f.changeContext({localId:'local_b'}),f=>f.changePage(page=>{page.id='page_other';}),f=>f.changePage(page=>page.blocks.reverse()),f=>f.changePage(page=>{page.blocks[0].span=6;})]){
  const f=fixture(),pending=f.execute();change(f);f.resolveWrite();await assert.rejects(pending,/权限|改变|变化|只读/);
  assert.deepEqual(f.calls,['draft','flush']);
 }
});

test('failed draft persistence and stale origins never reach a layout commit',async()=>{
 const f=fixture(),pending=f.execute();f.rejectWrite(new Error('本地存储写入失败'));await assert.rejects(pending,/写入失败/);assert.deepEqual(f.calls,['draft','flush']);
 const stale=fixture();stale.changeContext({view:2});await assert.rejects(stale.execute(),/改变|变化/);assert.deepEqual(stale.calls,[]);
});
