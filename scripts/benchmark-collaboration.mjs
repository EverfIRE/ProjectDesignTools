// Isolated local workload. Can also run inside an unpacked earlier release.
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import WebSocket from 'ws';
import {createApp} from '../server/app.js';
import {createPage} from '../public/core/wiki.js';

const users=Number(process.argv[2]||24), frames=36, writes=10;
assert.ok(Number.isInteger(users)&&users>=2&&users<=64);
const concurrent=Math.min(users,12);
const dataDir=await mkdtemp(join(tmpdir(),'luojian-sync-'));
const app=await createApp({dataDir,host:'127.0.0.1',port:0,automationTickMs:0});
const origin='http://127.0.0.1:'+app.port, sockets=[], errors=[];
async function post(path,body){
  const r=await fetch(origin+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  if(!r.ok)throw Error(await r.text());
  return r.json();
}
async function until(predicate){
  for(let i=0;i<1000;i++){
    if(errors.length)throw Error(errors.join(', '));
    if(predicate())return;
    await delay(5);
  }
  throw Error('同步超时');
}
const quantile=(samples,q)=>+samples.slice().sort((a,b)=>a-b)[Math.ceil(samples.length*q)-1].toFixed(2);
try{
  const page=createPage('同步验证',{id:'article',blocks:Array.from({length:12},(_,i)=>({id:'b_'+i,type:'markdown',content:'长页面测试'.repeat(1000)}))});
  const owner=await post('/api/projects',{name:'协作临时工程',accessMode:'open',nickname:'甲',pages:[page]});
  const projectId=owner.project.id;
  const clients=[owner,...await Promise.all(Array.from({length:users-1},(_,i)=>post('/api/projects/'+projectId+'/join',{nickname:'成员'+i})))];
  const sent=[], positions=new Map(), movement=[], editTimes=[], receipts=Array(writes).fill(0), started=[];
  let members=0, positionBytes=0, editBytes=0, burstBytes=0, burstStart;
  const burstTimes=[],revisions=clients.map(()=>0);
  await Promise.all(clients.map(async({clientId,token},i)=>{
    const ws=new WebSocket(origin.replace('http:','ws:')+'/ws',{origin,perMessageDeflate:false});
    sockets[i]=ws;
    await once(ws,'open',{signal:AbortSignal.timeout(10000)});
    ws.on('error',e=>errors.push(e.message));
    ws.on('message',bytes=>{
      const m=JSON.parse(bytes);
      if(m.type==='error')errors.push(m.code);
      if(m.type==='snapshot'||m.type==='peers'){if(!i)members=m.peers.length;}
      if(m.type==='peer-changes'||m.type==='peer-patches'||m.type==='peers'){
        if(!sent.length)return;
        positionBytes+=bytes.length;
        if(i)return;
        for(const [id,{cursor}] of m.patches??m.peers.map(p=>[p.clientId,p])){
          if(!cursor||positions.get(id)===cursor.x)continue;
          positions.set(id,cursor.x);
          movement.push(performance.now()-sent[cursor.x]);
        }
      }
      if(m.type==='update'){
        const revision=m.changes?.revision??m.project?.revision;
        if(revision!==++revisions[i])errors.push('修订号不连续');
        if(m.opId.startsWith('burst_')){
          burstBytes+=bytes.length;
          burstTimes.push(performance.now()-burstStart);
          return;
        }
        editBytes+=bytes.length;
        const index=Number(m.opId.slice(5));
        receipts[index]++;
        editTimes.push(performance.now()-started[index]);
      }
    });
    const first=once(ws,'message',{signal:AbortSignal.timeout(10000)});
    ws.send(JSON.stringify({type:'hello',projectId,clientId,token,projectEncoding:'compact',peerChanges:true,peerPatches:true,projectPatches:true}));
    assert.equal(JSON.parse((await first)[0]).type,'snapshot');
  }));
  await until(()=>members===users);
  await delay(100);
  for(let x=0;x<frames;x++){
    sent.push(performance.now());
    for(const ws of sockets)ws.send(JSON.stringify({type:'presence',cursor:{x,y:10},pageId:'article',blockId:'b_0',surface:'article'}));
    await delay(66);
  }
  await until(()=>positions.size===users&&[...positions.values()].every(x=>x===frames-1));
  for(let i=0;i<writes;i++){
    started.push(performance.now());
    sockets[i%users].send(JSON.stringify({type:'op',opId:'edit_'+i,baseRevision:i,ops:[
      {kind:'block:update',pageId:'article',id:'b_0',patch:{content:page.blocks[0].content+' '+i}}
    ]}));
    await until(()=>receipts[i]===users);
  }
  // Different writers all start from the same revision and edit different blocks.
  burstStart=performance.now();
  for(let i=0;i<concurrent;i++){
    sockets[i].send(JSON.stringify({type:'op',opId:'burst_'+i,baseRevision:writes,ops:[
      {kind:'block:update',pageId:'article',id:'b_'+i,patch:{caption:'并发写入 '+i},expected:{caption:''}}
    ]}));
  }
  await until(()=>burstTimes.length===concurrent*users);
  assert.deepEqual(errors,[]);
  assert.ok(revisions.every(n=>n===writes+concurrent));
  const result=await post('/api/projects/'+projectId+'/join',{nickname:'复核'});
  assert.equal(result.project.revision,writes+concurrent);
  for(let i=0;i<concurrent;i++)assert.equal(result.project.pages[0].blocks[i].caption,'并发写入 '+i);
  assert.equal(result.project.pages[0].blocks[0].content,page.blocks[0].content+' '+(writes-1));
  console.log(JSON.stringify({users,frames,observed:movement.length,finalPositions:positions.size,positionBytes,
    positionP50:quantile(movement,.5),positionP95:quantile(movement,.95),writes,editBytes,
    editP50:quantile(editTimes,.5),editP95:quantile(editTimes,.95),deliveries:editTimes.length,
    concurrent,burstBytes,burstP95:quantile(burstTimes,.95),burstDeliveries:burstTimes.length}));
} finally{
  for(const ws of sockets)ws?.terminate();
  await app.close();
  await rm(dataDir,{recursive:true,force:true});
}
