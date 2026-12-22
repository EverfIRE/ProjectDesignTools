import assert from 'node:assert/strict';
import test from 'node:test';
import {liveChanges,projectUpdates,peerPatch} from '../server/collaboration-updates.js';
import {applyPeerPatches,applyProjectChanges,expandTextEdit,compressTextEdit,compressBoardMove,expandBoardMove} from '../public/core/collaboration-updates.js';
import {validateProject,applyOperations,applyLiveEdit} from '../public/core/operations.js';
import {createResource,compactProject,resourceReferenceBlock} from '../public/core/resources.js';
import {createPage} from '../public/core/wiki.js';
import {ProjectSession} from '../public/session.js';
import {watchResourcePresence} from '../public/resource-presence.js';
import {visibleProject} from '../server/page-permissions.js';
const date='2026-12-01T00:00:00.000Z';
function sample(){
  const sheet=createResource('spreadsheet',{id:'budget'});
  sheet.workbook.sheets[0].cells={B1:{value:'已录入'},C1:{value:'甲'.repeat(2000)}};
  return validateProject({id:'sample',name:'协作',createdAt:date,updatedAt:date,revision:5,resources:[sheet],
    documents:[{id:'flow',name:'流程',mode:'graph',source:'',graph:{direction:'LR',nodes:[],edges:[],groups:[]}}],
    pages:[createPage('页面',{id:'article',blocks:[
      {id:'intro',type:'markdown',content:'前'.repeat(10000)+'🤔'+'后'.repeat(10000)},
      resourceReferenceBlock(sheet,{id:'sheet'})]})]},{compact:true});
}

function roundtrip(before,after){
  const {patches,whole}=projectUpdates(before,after,{whole:true,patches:true});
  const baseline=validateProject(before),saved=structuredClone(baseline);
  for(const payload of [whole,patches]){
    if(!payload)continue;
    const restored=validateProject(applyProjectChanges(baseline,JSON.parse(payload)));
    assert.equal(JSON.stringify(restored),JSON.stringify(validateProject(after)));
  }
  assert.deepEqual(baseline,saved);
  return {patches,whole};
}

test('a patch preserves cell order, hydrated references, long text, Unicode and subsequent expected guards',()=>{
  const before=sample(),after=structuredClone(before);
  after.revision++;
  const block=after.pages[0].blocks[0];
  block.content=block.content.replace('🤔','🤗');
  const sheet=after.resources[0].workbook.sheets[0];
  sheet.cells={A1:{value:'首列'},...sheet.cells};
  const {patches,whole}=roundtrip(before,after);
  assert.ok(patches.length<whole.length/10);
  const changes=JSON.parse(patches);
  assert.equal(changes.pages.patches[0][0],'article');
  assert.equal(changes.resources.patches[0][0],'budget');
  const next=validateProject(applyProjectChanges(validateProject(before),changes));
  assert.equal(next.pages[0].blocks[1].workbook.sheets[0].cells.A1.value,'首列');
  assert.doesNotThrow(()=>applyOperations(after,[{kind:'resource:update',resourceId:'budget',
    expected:{name:next.resources[0].name,workbook:next.resources[0].workbook},patch:{name:'决算'}}]));
  assert.throws(()=>applyProjectChanges(next,changes),/不连续/);
});

test('array insertions, deletes, key order, moves, graphs and home survive compact deltas',()=>{
  const before=sample();
  before.home.title='首页';
  before.documents[0].source='a'.repeat(12000);
  const next=structuredClone(before);
  next.revision++;
  next.documents[0].source+='!';
  next.pages.unshift(createPage('新页',{id:'new_page'}));
  next.pages[1].blocks.unshift({...next.pages[1].blocks[0],id:'new_block',content:'新内容'});
  const cells=next.resources[0].workbook.sheets[0].cells;
  next.resources[0].workbook.sheets[0].cells={C1:cells.C1,B1:cells.B1};
  next.home.title='新首页';
  roundtrip(before,next);
  const last=structuredClone(next);
  last.revision++;
  last.pages.reverse();
  last.pages[0].blocks.splice(0,1);
  delete last.resources[0].workbook.sheets[0].cells.B1;
  roundtrip(next,last);
  const empty={...last,revision:last.revision+1,pages:[]};
  delete empty.resources;
  roundtrip(last,empty);
});

test('large board changes send a single stroke edit, not all points, and bulk changes fall back to snapshots',()=>{
  const before=sample();
  const board=createResource('visualBoard',{id:'board'});
  board.board.elements=Array.from({length:40},(_,i)=>({id:'pen_'+i,kind:'stroke',color:'#ff9933',width:2,
    points:Array.from({length:2048},(_,n)=>[n,n,.3])}));
  before.resources.push(board);
  const after=structuredClone(before);
  after.revision++;
  after.resources[1].board.elements[0].width=3;
  const {patches,whole}=roundtrip(before,after);
  assert.ok(patches.length<512);
  assert.equal(whole,undefined);
  const all=structuredClone(after);
  all.revision++;
  all.resources[1].board.elements.forEach(stroke=>stroke.points.forEach(point=>point[0]+=7));
  assert.equal(projectUpdates(after,all,{patches:true}).patches,undefined);
});

test('bad patches never write through a prototype or partially overwrite the committed state',()=>{
  const initial=sample(),orig=JSON.stringify(initial);
  const attempt=patch=>applyProjectChanges(initial,{baseRevision:5,pages:{items:[],patches:[['article',patch]]}});
  const result=attempt(['fields',[['__proto__',['set',{tainted:true}]]]]);
  assert.equal(result.pages[0].tainted,undefined);
  assert.equal({}.tainted,undefined);
  assert.throws(()=>attempt(['fields',[['title',['set','错']],['blocks',['splice',0,10,[]]]]]));
  assert.equal(JSON.stringify(initial),orig);
  assert.equal(JSON.stringify(compactProject(validateProject(initial))),orig);
});

test('peer updates preserve unrelated references, remove stale motion and never wake another sheet',()=>{
  const a={clientId:'one',surface:'spreadsheet',sourceKey:'resource:budget',row:1,editing:true};
  const b={clientId:'two',surface:'board',cursor:{x:0,y:1},selection:['note'],motion:{kind:'move',dx:7,dy:8}};
  const session=new ProjectSession();
  session.room={clientId:'self'};
  session.peers=[a,b];
  let draws=0;
  const watch=watchResourcePresence({session,resourceId:'budget',surface:'spreadsheet',onPeers:()=>draws++});
  session.emitPeers();
  assert.equal(peerPatch(b,structuredClone(b)),undefined);
  const c={...b,cursor:{x:5,y:6}};
  delete c.motion;
  const update=peerPatch(b,c);
  assert.deepEqual(update,['two',{cursor:c.cursor},['motion']]);
  session.peers=applyPeerPatches(session.peers,[update]);
  session.emitPeers();
  assert.equal(session.peers[0],a);
  assert.deepEqual(session.peers[1],c);
  assert.equal(draws,1);
  session.peers=applyPeerPatches(session.peers,[peerPatch(a,{...a,row:2})]);
  session.emitPeers();
  assert.equal(draws,2);
  assert.throws(()=>applyPeerPatches([], [update]));
  watch.destroy();session.disconnect();
});

test('presence defers only pointer packets under backpressure, publishes the final position and suppresses duplicates',t=>{
  t.mock.timers.enable({apis:['setTimeout','Date'],now:1000});
  const packets=[],session=new ProjectSession();
  session.room={clientId:'self'};session.status='synced';
  session.socket={readyState:WebSocket.OPEN,bufferedAmount:180000,send:m=>packets.push(JSON.parse(m)),close(){}};
  for(let x=0;x<80;x++)session.sendPresence({cursor:{x,y:50}});
  assert.equal(packets.length,0);
  session.socket.bufferedAmount=0;
  t.mock.timers.tick(100);
  assert.deepEqual(packets,[{type:'presence',cursor:{x:79,y:50}}]);
  session.sendPresence({cursor:{x:79,y:50}});
  t.mock.timers.tick(100);
  assert.equal(packets.length,1);
  session.sendPresence({cursor:null});
  t.mock.timers.tick(100);
  assert.equal(packets.length,2);
  assert.equal(packets.at(-1).cursor,null);
  session.disconnect();
});

test('revision gaps request a snapshot, while an invalid full snapshot stops retries without discarding local edits',t=>{
  const original=Object.getOwnPropertyDescriptor(globalThis,'location'),WebSocket=globalThis.WebSocket;
  t.after(()=>{
    globalThis.WebSocket=WebSocket;
    if(original)Object.defineProperty(globalThis,'location',original);
    else delete globalThis.location;
  });
  globalThis.location=new URL('http://127.0.0.1/');
  globalThis.WebSocket=class {
    close(code){this.code=code;}
    deliver(message){this.onmessage({data:JSON.stringify(message)});}
  };
  const notices=[];
  const session=new ProjectSession({onNotice:text=>notices.push(text)});
  session.room={clientId:'me',projectId:'sample'};
  session.project=sample();
  session.authoritative=sample();
  session.pending=[{opId:'draft'}];
  session.openSocket();
  session.socket.deliver({type:'update',changes:{baseRevision:4,revision:6}});
  assert.equal(session.socket.code,4000);
  assert.equal(session.blocked,false);
  assert.equal(session.project.revision,5);
  session.openSocket();
  session.socket.deliver({type:'snapshot',projectEncoding:'compact',project:{id:'sample'}});
  assert.equal(session.status,'snapshot-error');
  assert.equal(session.blocked,true);
  assert.equal(session.writable,false);
  assert.equal(session.pending[0].opId,'draft');
  assert.match(notices.at(-1),/无法载入/);
  session.disconnect();
});

test('live field and board patches match the regular operation path, including mixed revisions and references',t=>{
  const date2='2026-12-02T01:00:01.000Z';
  t.mock.timers.enable({apis:['Date'],now:Date.parse(date2)});
  const parent=sample();
  const note={id:'a1',kind:'note',x:10,y:10,w:100,h:70,text:'中文和 emoji 🐈'};
  const shape=createResource('visualBoard',{id:'b1',board:{version:1,elements:[note]}});
  parent.resources.push(shape);
  parent.pages.push(createPage('白板',{id:'draw',kind:'board',resourceId:'b1'}));
  const before=validateProject(parent,{compact:true}),original=structuredClone(before);
  const values=before.pages[0].blocks[0].content;
  const text={kind:'block:update',id:'intro',pageId:'article',expected:{content:values},patch:{content:values.replace('🤔','🤗很好')}};
  const move={kind:'resource:board-edit',resourceId:'b1',remove:[],expectedRevision:6,upsert:[{...note,x:20,y:30}]};
  const title={kind:'page:update',pageId:'draw',expected:{title:'白板'},patch:{title:'设计'}};
  const add={...move,expectedRevision:8,upsert:[{kind:'stroke',id:'new',points:[[1,2,.3],[1,3]],color:'#fd3300',width:3}]};
  const first=compressTextEdit(before,text);
  assert.deepEqual(expandTextEdit(before,first),text);
  assert.throws(()=>expandTextEdit(before,[...first.slice(0,3),-1,0,'oops']));
  let actual=before,reference=before;
  for(const op of [text,move,title,add]){
    if(op===move){
      const compact=compressBoardMove(actual,op);
      assert.deepEqual(compact,['b1','a1',20,30]);
      assert.deepEqual(expandBoardMove(actual,compact),op);
      assert.equal(compressBoardMove(actual,{...op,upsert:[{...op.upsert[0],text:'different'}]}),undefined);
      assert.throws(()=>expandBoardMove(actual,['b1','unknown',10,30]));
    }
    const actor=op.kind+actual.revision;
    const next=applyLiveEdit(actual,op,actor,date2);
    next.revision=actual.revision+1;next.updatedAt=date2;
    reference=applyOperations(reference,[op],{actor,compact:true});
    reference.revision=next.revision;reference.updatedAt=date2;
    assert.deepEqual(next,reference);
    actual=next;
  }
  const changes=JSON.parse(liveChanges(before,actual));
  assert.deepEqual(applyProjectChanges(before,changes),reference);
  const hydrated=validateProject(before);
  const result=applyProjectChanges(hydrated,changes);
  assert.deepEqual(result,validateProject(reference));
  assert.equal(result.pages[0].blocks[1],hydrated.pages[0].blocks[1]);
  for(const revision of [-1,5,70,5.5])assert.throws(()=>applyProjectChanges(before,{...changes,revision}));
  for(const edit of [[-1,0,0],[0,1e8,1],[0,{...note,id:'different'}],[1,{...add.upsert[0],id:note.id}],[1,{...add.upsert[0],points:[[1,null]]}]]){
    const broken=structuredClone(changes);
    broken.live.boards[0][3]=[edit];
    assert.throws(()=>applyProjectChanges(before,broken));
  }
  const malicious=structuredClone(changes);
  malicious.live.pages[0][3]=[['__proto__',0,0,'x']];
  assert.throws(()=>applyProjectChanges(before,malicious));
  assert.deepEqual(before,original);
  const removed=applyLiveEdit(actual,{...add,expectedRevision:9,upsert:[],remove:['new']},'删除',date2);
  assert.equal(liveChanges(actual,removed),undefined);
  removed.revision=actual.revision+1;
  assert.equal(liveChanges(actual,removed,()=>false),undefined);
  const compactRemoval=JSON.parse(liveChanges(actual,removed,()=>true));
  assert.deepEqual(compactRemoval.live.boards[0][4],['new']);
  assert.deepEqual(applyProjectChanges(actual,compactRemoval),removed);
  for(const invalid of [['new','new'],['unknown'],null,'new']){
    const broken=structuredClone(compactRemoval);
    broken.live.boards[0][4]=invalid;
    assert.throws(()=>applyProjectChanges(actual,broken));
  }
  const moved=applyLiveEdit(removed,{...move,expectedRevision:removed.revision,upsert:[{...note,x:36}]},'再移动',date2);
  moved.revision=removed.revision+1;
  assert.deepEqual(applyProjectChanges(actual,JSON.parse(liveChanges(actual,moved,()=>true))),moved);
});

test('online roster deduplicates verified users without losing the per-device patch baseline',()=>{
  const s=new ProjectSession();
  s.room={clientId:'self'};
  const device=(clientId,memberId,pageId)=>({clientId,memberId,nickname:'张同学',pageId,surface:'page'});
  const a=device('self','A','a'),b=device('tablet','A','b');
  const c=device('peer1','B','a'),d=device('peer2','B','b');
  const e=device('guest1',undefined,'b'),f=device('guest2',undefined,'b');
  s.peers=[b,a,c,d,e,f];
  assert.deepEqual(s.peers,[a,c,e,f]);
  s.peers=applyPeerPatches(s.devicePeers,[['peer2',{pageId:'a',editing:true}],['tablet',{cursor:{x:1,y:2}}]]);
  assert.equal(s.peers[0],a);
  assert.equal(s.peers[1].clientId,'peer2');
  assert.equal(s.devicePeers.length,6);
  s.peers=s.devicePeers.filter(p=>p.clientId!=='peer2');
  assert.deepEqual(s.peers,[a,c,e,f]);
});

test('whole and incremental updates keep author maps on their owners and page grants exclude hidden authors',()=>{
  const before=sample(),after=structuredClone(before);
  after.revision++;
  after.home.paragraphAuthors={title:['首页作者']};
  after.pages[0].paragraphAuthors={'block:intro:content':['甲']};
  after.resources[0].paragraphAuthors={name:['乙']};
  after.documents[0].paragraphAuthors={name:['图表作者']};
  after.pages.push(createPage('另一页',{id:'hidden'}));
  after.pages[1].paragraphAuthors={title:['隐藏作者']};
  roundtrip(before,after);
  const view=visibleProject(after,{base:'deny',pages:{article:'reader'}});
  assert.deepEqual(view.pages[0].paragraphAuthors,after.pages[0].paragraphAuthors);
  assert.deepEqual(view.resources[0].paragraphAuthors,after.resources[0].paragraphAuthors);
  assert.doesNotMatch(JSON.stringify(view),/隐藏作者|图表作者|首页作者/);
  roundtrip(after,{...before,revision:after.revision+1});
});

test('live deltas preserve multiple editors, remove the final author index and reject malformed names atomically',()=>{
  const before=sample(),key='block:intro:content',count=1000;
  const old=Array.from({length:count},(_,i)=>'第'+i+'段').join('\n\n');
  before.pages[0].blocks[0].content=old;
  before.pages[0].paragraphAuthors={[key]:Array(count).fill('原作者')};
  const saved=structuredClone(before);
  const edit=(project,content,actor)=>{
    const op={kind:'block:update',id:'intro',pageId:'article',expected:{content:project.pages[0].blocks[0].content},patch:{content}};
    return {...applyLiveEdit(project,op,actor,date),revision:project.revision+1,updatedAt:date};
  };
  const one=edit(before,old.replace('第10段','修改一'),'甲');
  const two=edit(one,one.pages[0].blocks[0].content.replace('第11段','修改二'),'乙');
  const wire=liveChanges(before,two);
  assert.ok(Buffer.byteLength(wire)<1024);
  const changes=JSON.parse(wire);
  const received=applyProjectChanges(before,changes);
  assert.deepEqual(received.pages[0].paragraphAuthors[key].slice(9,13),['原作者','甲','乙','原作者']);
  assert.deepEqual(received,two);
  const empty=edit(two,'','丙');
  assert.equal(applyProjectChanges(two,JSON.parse(liveChanges(two,empty))).pages[0].paragraphAuthors,undefined);
  for(const value of [JSON.parse('{"__proto__":["甲"]}'),{title:['a'.repeat(49)]},{title:[null]}]){
    changes.live.pages[0][4]=['set',value];
    assert.throws(()=>applyProjectChanges(before,changes),/段落修改人/);
    assert.deepEqual(before,saved);
  }
});
