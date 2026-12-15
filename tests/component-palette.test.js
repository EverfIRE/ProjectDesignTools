import test from 'node:test';
import assert from 'node:assert/strict';
import {createPage,createBlock} from '../public/core/wiki.js';
import {applyOperations} from '../public/core/operations.js';
import {renderArticle} from '../public/wiki-editor.js';

const placement=await import('../public/core/block-placement.js').catch(error=>{
 if(error.code==='ERR_MODULE_NOT_FOUND')return {};
 throw error;
});
const call=(name,...args)=>{assert.equal(typeof placement[name],'function',`${name} implements component placement`);return placement[name](...args);};
const date='2026-11-05T00:00:00.000Z';
const page=(spans=[])=>createPage('组件排布',{id:'page_layout',createdAt:date,blocks:spans.map((span,index)=>createBlock('markdown',{id:`block_${index}`,span,content:`原文 ${index}`}))});
const project=p=>({id:'PROJECT',name:'项目',revision:0,createdAt:date,updatedAt:date,documents:[{id:'doc_1',name:'图表',mode:'text',source:'graph LR',graph:{direction:'LR',nodes:[],edges:[],groups:[]}}],pages:[p]});
const newBlock=()=>createBlock('image',{id:'block_new',caption:'新图片'});
const geometry=(blocks,options={})=>({grid:{left:0,top:0,width:1200,height:500},gap:20,blocks:blocks.map(([id,left,top,width,height=100])=>({id:`block_${id}`,left,top,width,height})),...options});
const apply=(p,plan)=>applyOperations(project(p),call('buildPlacementOperations',p,newBlock(),plan)).pages[0];
const values=p=>p.blocks.map(b=>[b.id,b.span]);

// These cases catch wrong anchors and width changes by applying the real operation batch.
test('dropping into an empty grid creates one full-width block without changing page metadata',()=>{
 const p=page(),original=structuredClone(p);
 const plan=call('planBlockPlacement',p,geometry([]),{x:500,y:90});
 assert.equal(plan.span,12);assert.equal(plan.index,0);assert.deepEqual(plan.operations,[]);
 assert.deepEqual(values(apply(p,plan)),[['block_new',12]]);assert.deepEqual(p,original);
});

test('left and right drops split a full-width block and preserve the existing block order',()=>{
 const p=page([12,12]),rects=geometry([[0,0,0,1200],[1,0,120,1200]]);
 const left=call('planBlockPlacement',p,rects,{x:80,y:50});
 assert.deepEqual(values(apply(p,left)),[['block_new',6],['block_0',6],['block_1',12]]);
 const right=call('planBlockPlacement',p,rects,{x:1120,y:50});
 assert.deepEqual(values(apply(p,right)),[['block_0',6],['block_new',6],['block_1',12]]);
 assert.equal(left.indicator.kind,'area');assert.equal(left.indicator.left,0);assert.equal(left.indicator.width,590);
 assert.equal(right.indicator.left,610);assert.equal(right.indicator.width,590);
 assert.equal(p.blocks[0].span,12);
});

test('a full row of two halves becomes three equal thirds when a component is placed between them',()=>{
 const p=page([6,6,12]),rects=geometry([[0,0,0,590],[1,610,0,590],[2,0,120,1200]]);
 const plan=call('planBlockPlacement',p,rects,{x:650,y:50});
 assert.deepEqual(values(apply(p,plan)),[['block_0',4],['block_new',4],['block_1',4],['block_2',12]]);
 assert.deepEqual(plan.operations.map(op=>[op.id,op.patch.span]),[['block_0',4],['block_1',4]]);
 assert.equal(plan.indicator.left,1220/3);assert.equal(plan.indicator.width,1160/3);
});

test('top and bottom drops insert around the entire row, even when the pointer is over its second block',()=>{
 const p=page([6,6,12]),rects=geometry([[0,0,0,590],[1,610,0,590],[2,0,120,1200]]);
 const before=call('planBlockPlacement',p,rects,{x:900,y:2});
 assert.deepEqual(values(apply(p,before)),[['block_new',12],['block_0',6],['block_1',6],['block_2',12]]);
 const after=call('planBlockPlacement',p,rects,{x:900,y:99});
 assert.deepEqual(values(apply(p,after)),[['block_0',6],['block_1',6],['block_new',12],['block_2',12]]);
 assert.equal(before.indicator.kind,'line');assert.equal(after.indicator.width,1200);
});

test('unused row slots accept the largest allowed fitting width without resizing existing blocks',()=>{
 for(const [spans,rects,point,expected] of [
  [[6,12],[[0,0,0,590],[1,0,120,1200]],{x:1000,y:50},[['block_0',6],['block_new',6],['block_1',12]]],
  [[4,4,12],[[0,0,0,1160/3],[1,1220/3,0,1160/3],[2,0,120,1200]],{x:1100,y:50},[['block_0',4],['block_1',4],['block_new',4],['block_2',12]]],
  [[4,12],[[0,0,0,1160/3],[1,0,120,1200]],{x:1000,y:50},[['block_0',4],['block_new',6],['block_1',12]]],
 ]){
  const p=page(spans),plan=call('planBlockPlacement',p,geometry(rects),point);
  assert.deepEqual(values(apply(p,plan)),expected);assert.deepEqual(plan.operations,[]);
 }
});

test('a narrow gap beside a half and a third is fitted by making three thirds',()=>{
 const p=page([6,4,12]);
 const plan=call('planBlockPlacement',p,geometry([[0,0,0,590],[1,610,0,1160/3],[2,0,120,1200]]),{x:1160,y:50});
 assert.deepEqual(values(apply(p,plan)),[['block_0',4],['block_1',4],['block_new',4],['block_2',12]]);
 assert.deepEqual(plan.operations.map(op=>[op.id,op.patch.span]),[['block_0',4]]);
});

test('three occupied thirds cannot be squeezed further and use a clearly indicated new row',()=>{
 const p=page([4,4,4,12]);
 const left=call('planBlockPlacement',p,{targetId:'block_1',position:'left'});
 const right=call('planBlockPlacement',p,{targetId:'block_1',position:'right'});
 assert.deepEqual(values(apply(p,left)),[['block_new',12],['block_0',4],['block_1',4],['block_2',4],['block_3',12]]);
 assert.deepEqual(values(apply(p,right)),[['block_0',4],['block_1',4],['block_2',4],['block_new',12],['block_3',12]]);
 assert.deepEqual(left.operations,[]);assert.deepEqual(right.operations,[]);
});

test('the gaps between rows and the area after the last row insert full-width content',()=>{
 const p=page([12,6]);const rects=geometry([[0,0,0,1200],[1,0,140,590]]);
 const between=call('planBlockPlacement',p,rects,{x:500,y:120});
 assert.deepEqual(values(apply(p,between)),[['block_0',12],['block_new',12],['block_1',6]]);
 const tail=call('planBlockPlacement',p,rects,{x:400,y:350});
 assert.deepEqual(values(apply(p,tail)),[['block_0',12],['block_1',6],['block_new',12]]);
});

test('click insertion fits a partial final row and otherwise appends a new full row',()=>{
 for(const [spans,expected] of [[[12],[['block_0',12],['block_new',12]]],[[6],[['block_0',6],['block_new',6]]],[[4,4],[['block_0',4],['block_1',4],['block_new',4]]]]){
  const p=page(spans);assert.deepEqual(values(apply(p,call('planBlockPlacement',p,{position:'append'}))),expected);
 }
});

test('stacked mobile geometry inserts before or after the visible block without changing saved widths',()=>{
 const p=page([6,6]),rects=geometry([[0,0,0,1200],[1,0,120,1200]],{stacked:true});
 const plan=call('planBlockPlacement',p,rects,{x:100,y:90});
 assert.deepEqual(values(apply(p,plan)),[['block_0',6],['block_new',12],['block_1',6]]);
 assert.deepEqual(plan.operations,[]);assert.equal(plan.indicator.kind,'line');
});

test('malformed geometry or missing targets do not silently insert into another position',()=>{
 const p=page([12]);
 for(const [target,point] of [[{targetId:'gone',position:'left'}],[geometry([]),{x:200,y:50}],[geometry([[0,0,0,1200]]),{x:NaN,y:50}],[geometry([[0,0,0,1200]]),{x:-200,y:50}],[geometry([[0,0,0,-1200]]),{x:200,y:50}]])assert.equal(call('planBlockPlacement',p,target,point),null);
 assert.equal(call('planBlockPlacement',{...p,archived:true},{position:'append'}),null);
});

test('a stale insertion plan cannot resize or reorder a page that changed while dragging',()=>{
 const p=page([12,12]),plan=call('planBlockPlacement',p,{targetId:'block_0',position:'left'});
 const changed=structuredClone(p);changed.blocks[0].span=6;
 assert.throws(()=>call('buildPlacementOperations',changed,newBlock(),plan),/排布.*变化|重新放置/);
 const reordered=structuredClone(p);reordered.blocks.reverse();assert.throws(()=>call('buildPlacementOperations',reordered,newBlock(),plan),/排布.*变化|重新放置/);
 assert.throws(()=>call('buildPlacementOperations',{...p,archived:true},newBlock(),plan),/只读|归档/);
 assert.throws(()=>call('buildPlacementOperations',p,p.blocks[0],plan),/已存在/);
});

test('component drag payloads are bound to the current project, page and editable mode',()=>{
 const source={type:'image',projectId:'PROJECT',pageId:'page_layout'};
 const encoded=call('createComponentDragPayload',source);
 assert.deepEqual(call('parseComponentDragPayload',encoded,{projectId:'PROJECT',pageId:'page_layout',editable:true}),source);
 for(const context of [{projectId:'OTHER',pageId:'page_layout',editable:true},{projectId:'PROJECT',pageId:'other_page',editable:true},{projectId:'PROJECT',pageId:'page_layout',editable:false}])assert.equal(call('parseComponentDragPayload',encoded,context),null);
 for(const data of ['{}','not json','<img src=x>',JSON.stringify({version:1,kind:'wenshu-component',...source,type:'iframe'}),encoded.repeat(100)])assert.equal(call('parseComponentDragPayload',data,{projectId:'PROJECT',pageId:'page_layout',editable:true}),null);
 assert.throws(()=>call('createComponentDragPayload',{...source,type:'script'}));
});

test('reading mode restores the original outline rail without exposing editing controls or changing content',()=>{
 const p=createPage('阅读页',{id:'page_read',blocks:[createBlock('heading',{content:'说明'}),createBlock('markdown',{content:'正文保持原样'})]});
 const before=structuredClone(p);const {html,headings}=renderArticle(p,project(p));
 assert.match(html,/<aside class="article-toc"/);assert.doesNotMatch(html,/data-component-type=|data-editor-panel=|article-outline/);
 assert.equal(headings.length,1);assert.ok(html.includes(`data-scroll-heading="${headings[0].id}"`));
 assert.ok(html.indexOf('本页目录')>html.indexOf('</article>'));assert.match(html,/class="toc-list"/);assert.match(html,/项目导航/);
 assert.ok(html.includes('正文保持原样'));assert.deepEqual(p,before);
});

test('the edit rail exposes all component types while the body renders the selected draft',()=>{
 const p=page([12]),drafts={'page_layout:block_0:content':{pageId:p.id,blockId:'block_0',field:'content',value:'正在输入的草稿'}};
 const {html}=renderArticle(p,project(p),{editing:true,selectedBlockId:'block_0',drafts});
 for(const type of ['markdown','heading','callout','image','video','model','diagram','spreadsheet','plot','webgl','pageLink','code','divider'])assert.ok(html.includes(`data-component-type="${type}"`),type);
 assert.match(html,/data-editor-panel=/);assert.doesNotMatch(html,/data-block-field="content"/);
 assert.match(html,/data-block-action="edit-text"/);assert.match(html,/正在输入的草稿/);
});

test('concurrent remote width edits reject the entire insertion batch instead of being overwritten',()=>{
 const p=page([12,12]),plan=call('planBlockPlacement',p,{targetId:'block_0',position:'right'});
 const operations=call('buildPlacementOperations',p,newBlock(),plan);
 const remote=structuredClone(p);remote.blocks[0].span=6;
 assert.throws(()=>applyOperations(project(remote),operations),/排布已变化|span.*修改|冲突/);
 assert.deepEqual(values(remote),[['block_0',6],['block_1',12]]);
});

test('insertion guards the original complete layout before resizing rows or adding content',()=>{
 const p=page([6,12,12]),plan=call('planBlockPlacement',p,{targetId:'block_1',position:'right'}),ops=call('buildPlacementOperations',p,newBlock(),plan);
 assert.equal(ops[0].kind,'block:add');assert.deepEqual(ops[0].expectedLayout,p.blocks.map(({id,span})=>({id,span})));
 assert.deepEqual(values(applyOperations(project(p),ops).pages[0]),[['block_0',12],['block_1',6],['block_new',6],['block_2',12]]);
 for(const change of [remote=>{[remote.blocks[1],remote.blocks[2]]=[remote.blocks[2],remote.blocks[1]];},remote=>{remote.blocks[2].span=6;},remote=>{remote.blocks.splice(2,1);},remote=>{remote.blocks.push(createBlock('markdown',{id:'block_remote'}));}]){
  const remote=structuredClone(p);change(remote);const before=structuredClone(remote);
  assert.throws(()=>applyOperations(project(remote),ops),/排布已变化/);assert.deepEqual(remote,before);
 }
});

test('empty-page insertion guards emptiness and insertion allows concurrent text-only edits',()=>{
 const empty=page(),ops=call('buildPlacementOperations',empty,newBlock(),call('planBlockPlacement',empty,{position:'append'}));
 assert.deepEqual(ops[0].expectedLayout,[]);assert.deepEqual(values(applyOperations(project(empty),ops).pages[0]),[['block_new',12]]);
 const changed=page([12]);assert.throws(()=>applyOperations(project(changed),ops),/排布已变化/);
 const p=page([12]),plan=call('planBlockPlacement',p,{targetId:'block_0',position:'left'}),batch=call('buildPlacementOperations',p,newBlock(),plan);
 const remote=structuredClone(p);remote.blocks[0].content='刚保存的正文';const result=applyOperations(project(remote),batch).pages[0];
 assert.deepEqual(values(result),[['block_new',6],['block_0',6]]);assert.equal(result.blocks[1].content,'刚保存的正文');
});

test('a canvas deferred during remote edits cannot use stale order or width measurements',()=>{
 const p=page([12,12]);
 const reordered=geometry([[1,0,0,1200],[0,0,120,1200]]);
 assert.equal(call('planBlockPlacement',p,reordered,{x:200,y:50}),null);
 const oldWidths=geometry([[0,0,0,590],[1,610,0,590]]);
 oldWidths.blocks.forEach(block=>{block.span=6;});
 assert.equal(call('planBlockPlacement',p,oldWidths,{x:200,y:50}),null);
});
