import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,rename,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import WebSocket from 'ws';
import {createApp} from '../server/app.js';
import {projectRecordPath} from '../server/project-paths.js';
import {createPage,createBlock} from '../public/core/wiki.js';
import {createResource} from '../public/core/resources.js';
import {applyProjectChanges} from '../public/core/collaboration-updates.js';
import {packPage} from '../public/core/document-archive.js';

const password='edit-password',readerPassword='read-password';
const note={kind:'note',id:'note',x:20,y:10,w:200,h:160,text:'初稿'};
const field=(opId,after,baseRevision=0,before='正文')=>({
  type:'op',opId,baseRevision,liveEdit:true,
  ops:[{kind:'block:update',pageId:'article',id:'body',patch:{content:after},expected:{content:before}}],
});
const delta=(opId,offset,insert,baseRevision=0)=>({
  type:'op',opId,baseRevision,liveEdit:true,textEdit:['article','body','content',offset,0,insert],
});
const board=(opId,patch,baseRevision=0)=>({
  type:'op',opId,baseRevision,liveEdit:true,
  ops:[{kind:'resource:board-edit',resourceId:'canvas',expectedRevision:baseRevision,remove:[],upsert:[{...note,...patch}]}],
});
const content=project=>project.pages.find(p=>p.id==='article').blocks[0].content;
const element=project=>project.resources.find(r=>r.id==='canvas').board.elements[0];

async function fixture(t,extraPages=[]){
  const dataDir=await mkdtemp(path.join(tmpdir(),'luojian-live-'));
  let app=await createApp({dataDir});
  const sockets=new Set();
  const close=async()=>{for(const ws of sockets)ws.terminate();sockets.clear();await app.close();};
  t.after(async()=>{await close();await rm(dataDir,{recursive:true,force:true});});
  const url=()=>'http://127.0.0.1:'+app.port;
  async function api(route,data,token){
    const r=await fetch(url()+'/api/projects'+route,{method:data?'POST':'GET',body:JSON.stringify(data),
      headers:{'Content-Type':'application/json',...(token&&{Authorization:'Bearer '+token})}});
    const body=await r.json();
    assert.ok(r.ok,JSON.stringify(body));return body;
  }
  const owner=await api('',{name:'协同验证',nickname:'创建者',password,readerPassword,
    pages:[createPage('页面',{id:'article',blocks:[createBlock('markdown',{id:'body',content:'正文'})]}),
      createPage('白板',{kind:'board',resourceId:'canvas',id:'drawing'}),...extraPages],
    resources:[createResource('visualBoard',{id:'canvas',board:{version:1,elements:[note]}})]});
  const id=owner.project.id,primary=projectRecordPath(dataDir,id);
  async function peer(nickname,{reader=false,legacy=false,liveDelta=false}={}){
    const session=await api('/'+id+'/join',{nickname,role:reader?'reader':'editor',password:reader?readerPassword:password});
    const ws=new WebSocket(url().replace('http:','ws:')+'/ws',{origin:url()});
    sockets.add(ws);
    const all=[],queued=[],waiting=[];
    ws.on('message',bytes=>{
      const value=JSON.parse(bytes.toString());
      if(!['snapshot','update','error'].includes(value.type))return;
      all.push(value);
      const i=waiting.findIndex(w=>w.match(value));
      if(i<0)queued.push(value);else waiting.splice(i,1)[0].done(value);
    });
    const send=value=>ws.send(JSON.stringify(value));
    function next(match){
      const i=queued.findIndex(match);
      if(i>=0)return Promise.resolve(queued.splice(i,1)[0]);
      return new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(Error('未收到协同消息 '+JSON.stringify(all.map(m=>[m.type,m.opId,m.code])))),5000);
        waiting.push({match,done:v=>{clearTimeout(timer);resolve(v);}});
      });
    }
    await once(ws,'open');
    send({type:'hello',projectId:id,token:session.token,clientId:session.clientId,role:'editor',
      ...(!legacy&&{liveBatch:true,projectEncoding:'compact',projectPatches:true,liveDelta,liveRemoval:liveDelta})});
    const snapshot=await next(m=>m.type==='snapshot');
    assert.equal(snapshot.liveBatch,legacy?undefined:true);
    const reply=opId=>next(m=>m.opId===opId&&(m.type==='error'||m.clientId===session.clientId));
    const submit=msg=>{send(msg);return reply(msg.opId);};
    return {send,next,submit,all,snapshot,session,reply};
  }
  return {peer,primary,record:async()=>JSON.parse(await readFile(primary,'utf8')),
    current:async()=>(await api('/'+id,undefined,owner.token)).project,
    restart:async()=>{await close();app=await createApp({dataDir});}};
}

test('live text preserves simultaneous UTF-16 edits, sender receipts and legacy snapshots across restart',async t=>{
  const h=await fixture(t),a=await h.peer('甲'),b=await h.peer('乙'),old=await h.peer('旧版',{legacy:true});
  const first=delta('same_id',0,'🌼'),second=field('same_id','正文乙');
  const answers=await Promise.all([a.submit(first),b.submit(second)]);
  for(const m of answers){
    assert.equal(m.type,'update',m.message);
    assert.deepEqual(m.recentOpIds,['same_id']);
  }
  const last=await old.next(m=>m.type==='update'&&m.project?.revision===2);
  assert.equal(content(last.project),'🌼正文乙');
  for(const client of [a,b]){
    const complete=m=>m.type==='update'&&(m.project??m.changes)?.revision===2;
    if(!client.all.some(complete))await client.next(complete);
    let project=client.snapshot.project;
    for(const m of client.all.filter(m=>m.type==='update'))project=m.changes?applyProjectChanges(project,m.changes):m.project;
    assert.equal(content(project),'🌼正文乙');
    assert.equal(project.revision,2);
  }
  const retry=await b.submit(second);
  assert.equal(retry.project.revision,2);
  assert.equal((await h.record()).appliedOperations.length,2);
  const legacy=field('older','🌼正文乙！',2,'🌼正文乙');
  delete legacy.liveEdit;
  const saved=await old.submit(legacy);
  assert.equal(saved.project.revision,3);
  assert.equal(content(saved.project),'🌼正文乙！');
  assert.equal(saved.project.pages[0].updatedBy,'旧版');
  const expiredRetry=await a.submit(first);
  assert.equal(expiredRetry.type,'update',expiredRetry.message);
  assert.equal(expiredRetry.project.revision,3);
  assert.equal(content(expiredRetry.project),'🌼正文乙！');
  await h.restart();
  const rejoined=await h.peer('重连');
  assert.equal(content(rejoined.snapshot.project),'🌼正文乙！');
  assert.equal(rejoined.snapshot.project.revision,3);
});

test('live board preserves independent moves and edits and rejects stale changes outside the known base',async t=>{
  const h=await fixture(t),a=await h.peer('甲'),b=await h.peer('乙');
  const moves=await Promise.all([a.submit(board('move',{x:45})),b.submit(board('type',{text:'详细初稿'}))]);
  for(const m of moves)assert.equal(m.type,'update',m.message);
  const project=await h.current();
  assert.equal(element(project).text,'详细初稿');
  assert.equal(element(project).x,45);
  assert.equal(project.revision,2);
  assert.equal(project.pages.find(p=>p.id==='drawing').updatedBy,project.resources[0].updatedBy);
  assert.equal((await a.submit(field('new_base','新正文',2))).type,'update');
  assert.equal((await b.submit(board('stale',{x:99}))).code,'CONFLICT');
  assert.equal((await b.submit(field('wrong','覆盖',3,'已过期'))).code,'CONFLICT');
  assert.equal((await h.current()).revision,3);
  await h.restart();
  const persisted=(await h.peer('重新打开')).snapshot.project;
  assert.equal(content(persisted),'新正文');
  assert.equal(element(persisted).x,45);
  assert.equal(element(persisted).text,'详细初稿');
});

test('a live reader receives the same paragraph authors as snapshots, persisted state and a fresh session',async t=>{
  const h=await fixture(t);
  const a=await h.peer('甲'),b=await h.peer('乙'),reader=await h.peer('丙',{reader:true,liveDelta:true});
  assert.equal(reader.snapshot.liveDelta,true);
  const initial='第一段\n\n第二段';
  assert.equal((await a.submit(field('seed',initial))).type,'update');
  const updates=await Promise.all([
    b.submit(delta('revise',initial.length,'，乙的修订',1)),
    a.submit(board('post',{text:'进展\n阻塞'},1)),
  ]);
  for(const message of updates)assert.equal(message.type,'update',message.message);
  assert.equal((await b.submit(board('note',{text:'进展\n已解决'},3))).type,'update');
  let view=reader.snapshot.project;
  while(view.revision<4){
    const update=await reader.next(m=>m.type==='update');
    assert.ok(update.changes?.live);
    view=applyProjectChanges(view,update.changes);
  }
  const verify=project=>{
    assert.equal(content(project),initial+'，乙的修订');
    assert.deepEqual(project.pages[0].paragraphAuthors['block:body:content'],['甲','乙']);
    assert.deepEqual(project.resources[0].paragraphAuthors['element:note'],['甲','乙']);
    assert.equal(project.pages[1].paragraphAuthors?.['element:note'],undefined);
  };
  verify(view);
  verify(await h.current());
  verify((await h.record()).project);
  await h.restart();
  verify((await h.peer('读者',{reader:true})).snapshot.project);
});

test('live validation isolates unauthorized peers, conflicting expectations and invalid revisions',async t=>{
  const h=await fixture(t),a=await h.peer('甲'),b=await h.peer('乙'),reader=await h.peer('只读',{reader:true});
  assert.equal(reader.snapshot.role,'reader');
  const [ok,conflict,denied]=await Promise.all([
    a.submit(field('text','正确正文')),b.submit(field('bad','冲突',0,'其他正文')),reader.submit(delta('forbidden',1,'不能保存')),
  ]);
  assert.equal(ok.type,'update',ok.message);
  assert.equal(denied.code,'READ_ONLY');
  assert.equal(conflict.code,'CONFLICT');
  assert.equal((await reader.submit(board('denied',{x:500},1))).code,'READ_ONLY');
  for(const revision of [-1,1.5,99])assert.equal((await b.submit(field('invalid_'+String(revision).replace(/\W/g,'_'),'错误',revision,'正确正文'))).code,'INVALID_REVISION');
  assert.equal((await b.submit(delta('bounds',300,'越界',1))).code,'INVALID_OPERATION');
  assert.equal((await b.submit({...delta('mix',0,'错误',1),ops:field('unused','错误').ops})).code,'INVALID_OPERATION');
  assert.equal((await b.submit({...field('reminder','错误',1,'正确正文'),contactReminders:[]})).code,'WPS_NOTIFICATIONS_REQUIRED');
  const current=await h.current();
  assert.equal(content(current),'正确正文');
  assert.equal(current.revision,1);
  assert.equal(current.pages[0].updatedBy,'甲');
  assert.equal(element(current).x,20);
});

test('failed live persistence publishes no provisional changes and pauses further writes',async t=>{
  const h=await fixture(t),a=await h.peer('甲'),b=await h.peer('乙'),observer=await h.peer('丙',{legacy:true});
  await rename(h.primary,h.primary+'.saved');
  await mkdir(h.primary);
  const errors=await Promise.all([a.submit(field('text','未保存')),b.submit(board('move',{x:300}))]);
  for(const m of errors){
    assert.equal(m.code,'STORAGE_ERROR',m.message);
    assert.equal(m.project.revision,0);
    assert.equal(content(m.project),'正文');
    assert.equal(element(m.project).x,20);
  }
  await rm(h.primary,{recursive:true});
  await rename(h.primary+'.saved',h.primary);
  assert.equal((await a.submit(field('retry','仍然暂停'))).code,'STORAGE_ERROR');
  assert.equal((await h.current()).revision,0);
  assert.equal((await h.record()).appliedOperations.length,0);
  assert.equal(observer.all.some(m=>m.type==='update'),false);
});

test('live page titles remain editable on a board-backed page and preserve its resource link',async t=>{
  const h=await fixture(t),a=await h.peer('甲');
  const rename={type:'op',opId:'title',baseRevision:0,liveEdit:true,ops:[
    {kind:'page:update',pageId:'drawing',expected:{title:'白板'},patch:{title:'共同白板'}},
  ]};
  const saved=await a.submit(rename);
  assert.equal(saved.type,'update',saved.message);
  const project=await h.current();
  const page=project.pages.find(p=>p.id==='drawing');
  assert.equal(page.title,'共同白板');
  assert.equal(page.updatedBy,'甲');
  assert.equal(page.resourceId,'canvas');
  assert.equal(element(project).text,'初稿');
});

test('two erasers of the same element receive separate deletion receipts and the board stays usable',async t=>{
  const h=await fixture(t),a=await h.peer('甲'),b=await h.peer('乙'),reader=await h.peer('阅读者',{reader:true});
  const erase=id=>({...board(id,{}),ops:[{kind:'resource:board-edit',resourceId:'canvas',expectedRevision:0,remove:['note'],upsert:[]}]});
  const replies=await Promise.all([a.submit(erase('aa')),b.submit(erase('bb'))]);
  assert.equal(replies.every(r=>r.type==='update'),true);
  assert.deepEqual(replies.map(r=>r.skippedBoardRemovals).filter(Boolean),[['note']]);
  assert.deepEqual(reader.all.filter(m=>m.skippedBoardRemovals),[]);
  assert.equal(element(await h.current()),undefined);
  assert.equal((await a.submit(board('later',{id:'another'},2))).type,'update');
  assert.equal(element(await h.current()).id,'another');
});

test('live authors cannot consume the space reserved for restoring archived documents',async t=>{
  const archive=createPage('历史记录',{id:'archive',blocks:Array.from({length:83},(_,i)=>
    createBlock('markdown',{id:'part_'+i,content:'x'.repeat(100000)}))});
  packPage(archive,new Date().toISOString());
  const h=await fixture(t,[archive]),a=await h.peer('甲');
  // Both edits are 39 KB. Only the paragraph-level author index tips the
  // expanded project over 8 MiB; its compressed snapshot is still tiny.
  const many='a\n\n'.repeat(13000);
  const rejected=await a.submit(field('too_many',many));
  assert.equal(rejected.code,'PROJECT_STORAGE_LIMIT');
  assert.match(rejected.message,/取消归档/);
  const saved='a'.repeat(many.length);
  assert.equal((await a.submit(field('fits',saved))).type,'update');
  await h.restart();
  const reopened=(await h.peer('重连')).snapshot.project;
  assert.equal(reopened.revision,1);
  assert.equal(content(reopened),saved);
  assert.deepEqual(reopened.pages.find(p=>p.id==='article').paragraphAuthors['block:body:content'],['甲']);
});
