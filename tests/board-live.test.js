import test from 'node:test';
import assert from 'node:assert/strict';
import {projectBoardMotions} from '../public/board/board-peers.js';
import {mergeBoard,protectedBoardRemovals,rebaseShared} from '../public/collaboration.js';
import {normalizeVisualBoard,removeElements} from '../public/core/visual-board.js';
import {removeBoardItems} from '../public/core/operations.js';

const ink={id:'ink',kind:'stroke',points:[[3,5,.6],[8,4]],color:'#998844',width:3};
const note={id:'note',kind:'note',x:50,y:0,w:120,h:100,text:'写字'};
const frame={id:'outer',kind:'frame',x:0,y:0,w:500,h:300,title:'分组'};
const edge={id:'link',kind:'edge',from:ink.id,to:note.id};
const board=(...elements)=>({version:1,elements});

test('move projections include nested frames, translate strokes once and converge on the saved anchor',()=>{
 const elements=[frame,{...frame,id:'inner',parentId:'outer'},{...ink,parentId:'inner'},note,edge];
 const before=structuredClone(elements);
 const peers=[{selection:['outer','inner'],motion:{kind:'move',anchor:'outer',dx:8,dy:5,x:8,y:5}}];
 const preview=projectBoardMotions(elements,peers);
 assert.deepEqual(preview[2].points,[[11,10,.6],[16,9]]);
 assert.equal(preview[1].x,8);
 assert.equal(preview[3],note);
 assert.equal(preview[4],edge);
 assert.deepEqual(elements,before);
 assert.equal(projectBoardMotions(preview,peers),preview);
 assert.equal(projectBoardMotions(elements,peers,new Set(['ink']))[2],elements[2]);
 const resize={kind:'resize',x:30,y:50,w:360,h:200};
 assert.equal(projectBoardMotions(elements,[{selection:['note'],motion:resize}])[3].w,360);
});

test('eraser preview hides strokes and dependent edges, never unrelated cards or committed data',()=>{
 const elements=[ink,note,edge];
 assert.deepEqual(projectBoardMotions(elements,[{selection:['ink','note'],motion:{kind:'erase'}}]),[note]);
 assert.deepEqual(elements,[ink,note,edge]);
 assert.throws(()=>removeBoardItems(elements,['ink']),/端点/);
 assert.throws(()=>removeBoardItems([frame,{...ink,parentId:'outer'}],['outer']),/分组/);
 assert.throws(()=>removeBoardItems(elements,['link','link']));
 assert.throws(()=>removeBoardItems(elements,['missing']));
 assert.deepEqual(removeBoardItems(elements,['link','ink']),board(note));
});

test('remote erasure wins over a stale drag, keeping independent edits and detaching new references',()=>{
 const base=board(ink,note,frame),other=board(note);
 const moved={...ink,points:[[9,9]]},text={...note,text:'继续写'};
 const local=board(moved,{...text,parentId:'outer'},frame,edge);
 assert.deepEqual(mergeBoard(base,other,local),board(text));
 const item={context:{sharedBoard:true},boardBefore:[ink,note],ops:[{kind:'resource:board-edit',resourceId:'b',expectedRevision:5,upsert:[moved,text],remove:[]}]};
 const latest={revision:6,resources:[{id:'b',board:other}]};
 const op=rebaseShared(latest,item).ops[0];
 assert.deepEqual(op.upsert,[text]);
 assert.equal(op.expectedRevision,6);
 const updated={...ink,width:7},skipped=[];
 assert.throws(()=>mergeBoard(base,board(updated,note,frame),board(note,frame)));
 assert.deepEqual(mergeBoard(base,board(updated,note,frame),board(note,frame),{onSkippedRemoval:id=>skipped.push(id)}),board(updated,note,frame));
 assert.deepEqual(skipped,['ink']);
 const shuffled=Object.fromEntries(Object.entries(ink).reverse());
 assert.deepEqual(mergeBoard(base,board(shuffled,text,frame),board(note,frame)),board(text,frame));
});

test('a new chained connector protects its endpoints during an active erasure and a delayed save',()=>{
 const spare={...ink,id:'spare'},other={...ink,id:'other'};
 const base=board(ink,note,other,spare,edge);
 const linked={id:'new',kind:'edge',from:edge.id,to:other.id,label:'新增说明'};
 const remote=board(...base.elements,linked);
 const targets=new Set(['ink','other','spare']);
 const skipped=protectedBoardRemovals(base.elements,remote.elements,targets);
 assert.deepEqual(skipped,new Set(['ink','other']));
 const remaining=new Set([...targets].filter(id=>!skipped.has(id)));
 const expected=board(ink,note,other,edge,linked);
 assert.deepEqual(removeElements(remote.elements,remaining),expected.elements);
 const local=board(...removeElements(base.elements,targets)),reported=[];
 assert.throws(()=>mergeBoard(base,remote,local),/连线/);
 const saved=mergeBoard(base,remote,local,{onSkippedRemoval:id=>reported.push(id)});
 assert.deepEqual(normalizeVisualBoard(saved),expected);
 assert.deepEqual(reported,['ink','other','link']);
});

test('changed labels protect the cut path while untouched connectors follow normal deletion',()=>{
 const parent={id:'parent',kind:'edge',from:edge.id,to:note.id,label:'初始'};
 const base=board(ink,note,edge,parent);
 const changed=board(ink,note,edge,{...parent,label:'刚改过的说明'});
 const targets=new Set(['ink','link']);
 assert.deepEqual(protectedBoardRemovals(base.elements,changed.elements,targets),targets);
 assert.deepEqual(mergeBoard(base,changed,board(note),{onSkippedRemoval(){}}),changed);
 const remote=board(ink,{...note,text:'另一端的文字'},edge,parent);
 assert.deepEqual(protectedBoardRemovals(base.elements,remote.elements,targets),new Set());
 assert.deepEqual(mergeBoard(base,remote,board(note),{onSkippedRemoval:assert.fail}),board(remote.elements[1]));
 const rerouted=board(ink,note,edge,{...parent,from:'note'});
 assert.deepEqual(protectedBoardRemovals(base.elements,rerouted.elements,targets),new Set());
});

test('cycle of connectors cannot make erasure protection loop or swallow unrelated removals',()=>{
 const cycle={...edge,from:'back'},back={id:'back',kind:'edge',from:'link',to:'ink'};
 const before=[ink,note,cycle,back],after=[ink,note,cycle,{...back,label:'保留'}];
 assert.deepEqual(protectedBoardRemovals(before,after,new Set(['ink','note','link'])),new Set(['ink','note','link']));
 assert.deepEqual(protectedBoardRemovals(before,[{...ink,width:7},note,cycle,back],new Set(['ink','note'])),new Set(['ink']));
});

test('a skipped pending removal keeps its dependent links unless the other endpoint is still being removed',()=>{
 const other={...ink,id:'other'},bridge={...edge,id:'bridge',to:'other'};
 const base=board(ink,note,other,edge,bridge);
 const moved={...ink,points:[[20,50],[30,40]]};
 const remote=board(moved,note,other,edge,bridge),skipped=[];
 const saved=mergeBoard(base,remote,board(note),{onSkippedRemoval:id=>skipped.push(id)});
 assert.deepEqual(normalizeVisualBoard(saved),board(moved,note,edge));
 assert.deepEqual(skipped,['ink','link']);
});
