#!/usr/bin/env node
// 50 independent editors, a dedicated server process, real filesystem and
// WebSocket connections. No existing server or project is ever opened.
import {fork} from 'node:child_process';
import {once} from 'node:events';
import {Worker,parentPort,workerData} from 'node:worker_threads';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import {createPage} from '../public/core/wiki.js';
import {createResource} from '../public/core/resources.js';
import * as protocol from '../public/core/collaboration-updates.js';
import {validateProject} from '../public/core/operations.js';
import {rebaseShared,captureBoardEdit} from '../public/collaboration.js';

const users=50, rounds=Number(process.env.ROUNDS||20), tls=process.argv.includes('--tls');
const until=async(test,ms=30000)=>{
  const start=performance.now();
  while(!test()){
    if(performance.now()-start>ms)throw Error('协作同步超时');
    await delay(1);
  }
};
const workers=Number(process.argv.find(a=>a.startsWith('--workers='))?.slice(10)??0);
assert.ok(Number.isInteger(workers)&&workers>=0&&workers<=users,'--workers 取值为 0 到 50');
assert.ok(Number.isInteger(rounds)&&rounds>0,'ROUNDS 必须是正整数');
if(parentPort){
  const group=await connect(workerData);
  parentPort.on('message',async({action,n})=>{
    if(action==='round'){
      group.prepare(n);
      // All packets are ready before any sender leaves the barrier. If the
      // main thread releases early, wait returns "not-equal" immediately.
      parentPort.postMessage('ready');
      if(Atomics.wait(workerData.barrier,0,n-1,30000)==='timed-out')throw Error('等待同步发送超时');
      await group.broadcast();
      parentPort.postMessage('received');
    }else if(action==='report')parentPort.postMessage(group.report());
    else if(action==='close'){group.close();parentPort.close();}
  });
  parentPort.postMessage('connected');
}else if(process.argv[2]==='serve'){
  const {createApp}=await import('../server/app.js');
  const app=await createApp({dataDir:process.argv[3],host:'127.0.0.1',port:0,automationTickMs:0,...(tls?{tls:{}}:{})});
  process.on('disconnect',async()=>{await app.close();process.exit(0);});
  process.send({port:app.port,ca:tls?await readFile(app.caPath,'utf8'):null});
}else{
  const modes=process.argv.slice(2).filter(a=>!a.startsWith('--'));
  for(const mode of modes.length?modes:['text','paragraph','board'])await benchmark(mode);
}


// Both the single-threaded baseline and each worker run this same WS client.
async function connect({mode,ids,members,origin,ca,projectId}){
  const board=['board','stroke','erase'].includes(mode),paragraph=mode==='paragraph';
  const sockets=[],packets=[],encodeTimes=[];
  let start;
  let error,peerCount=0,bytes=0,retries=0,batches=0;
  const states=[],started=[],end=[],acks=[],attempts=[];
  const encode=i=>{
    const ops=attempts[i].item.ops;
    const boardMove=sockets[i].liveDelta===true&&board&&protocol.compressBoardMove?.(states[i],ops[0]);
    const textEdit=sockets[i].liveBatch&&!board&&protocol.compressTextEdit(states[i],ops[0]);
    return JSON.stringify({type:'op',opId:attempts[i].id,baseRevision:states[i].revision,
      ...(textEdit?{textEdit}:boardMove?{boardMove}:{ops}),liveEdit:true});
  };
  const send=i=>sockets[i].send(encode(i));
  await Promise.all(members.map(async({clientId,token},index)=>{
    const i=ids[index];
    const socket=sockets[i]=new WebSocket(origin.replace('http','ws')+'/ws',{ca,origin,perMessageDeflate:false});
    await once(socket,'open',{signal:AbortSignal.timeout(10000)});
    socket.on('error',e=>{error=e;});
    socket.on('message',packet=>{
      const now=performance.now();
      try{
        const msg=JSON.parse(packet);
        if(!i&&msg.peers)peerCount=msg.peers.length;
        if(msg.type==='snapshot'){states[i]=msg.project;socket.liveBatch=msg.liveBatch;socket.liveDelta=msg.liveDelta;return;}
        if(msg.type==='error'){
          if(msg.code==='RATE_LIMITED'){setTimeout(()=>send(i),750);return;}
          if(msg.code!=='CONFLICT'||!msg.project||!attempts[i])throw Error(JSON.stringify([msg.code,msg.message]));
          retries++;
          states[i]=msg.project;
          attempts[i].item=rebaseShared(msg.project,attempts[i].item);
          send(i);return;
        }
        if(msg.type!=='update')return;
        if(!i)batches++;
        bytes+=packet.length;
        states[i]=msg.changes?protocol.applyProjectChanges(states[i],msg.changes):msg.project;
        if(process.argv.includes('--validate'))states[i]=validateProject(states[i]);
        if(msg.recentOpIds?.includes(attempts[i]?.id)||(msg.clientId===clientId&&msg.opId===attempts[i]?.id))
          acks[i]??=now-started[i];
        if(states[i].revision===attempts[i].revision)end[i]=performance.now();
      }catch(e){error=e;}
    });
    socket.send(JSON.stringify({type:'hello',projectId,clientId,token,projectEncoding:'compact',
      peerChanges:true,peerPatches:true,projectPatches:true,liveBatch:true,liveDelta:true,liveRemoval:true}));
  }));
  const check=cond=>{if(error)throw error;return cond;};
  await until(()=>check((!ids.includes(0)||peerCount===users)&&ids.every(i=>states[i])));
  function prepare(n){
    check(true);
    const rev=(n-1)*users;
    acks.fill(null);end.fill(null);
    for(const i of ids){
      const project=states[i];
      assert.equal(project.revision,rev);
      const token='【'+n+'-'+i+'】';
      let op;
      if(mode==='erase'){
        const id='ink_'+((n-1)*users+i);
        assert.equal(project.resources[0].board.elements[i].id,id);
        op={kind:'resource:board-edit',resourceId:'design',expectedRevision:rev,remove:[id],upsert:[]};
      }else if(board){
        const old=project.resources[0].board.elements[i];
        const element=mode==='stroke'?{kind:'stroke',id:'stroke_'+n+'_'+i,width:2,color:'#334455',
          points:Array.from({length:24},(_,x)=>[x+i,x*n])}:{...old,y:10+n};
        op={kind:'resource:board-edit',resourceId:'design',expectedRevision:rev,remove:[],upsert:[element]};
      }else{
        const block=project.pages[0].blocks[paragraph?0:i];
        op={kind:'block:update',pageId:'page',id:block.id,expected:{content:block.content},patch:{content:block.content+token}};
      }
      attempts[i]={id:'save_'+n+'_'+i,revision:rev+users,item:{ops:[op],context:board?{sharedBoard:true}:{sharedText:true},
        ...(board?{boardBefore:captureBoardEdit(project,op)}:{})}};
    }
    // Model separate clients preparing their edits independently. Include
    // each sender's own serialization time, without serializing 49 peers'
    // work into one keystroke.
    for(const i of ids){
      const t=performance.now(),packet=encode(i);
      encodeTimes[i]=performance.now()-t;
      packets[i]=packet;
    }
  }
  async function broadcast(){
    start=performance.now();
    for(const i of ids){started[i]=performance.now()-encodeTimes[i];sockets[i].send(packets[i]);}
    await until(()=>check(ids.every(i=>acks[i]!=null&&end[i]!=null)));
  }
  function report(){
    check(true);
    const project=states[ids[0]];
    for(const i of ids){
      assert.equal(states[i].revision,attempts[i].revision);
      assert.deepEqual(states[i],project);
    }
    const local=arr=>ids.map(i=>arr[i]);
    return {project,acks:local(acks),end:local(end),started:local(started),start,batches,retries,bytes};
  }
  return {prepare,broadcast,report,close(){for(const ws of sockets)ws?.terminate();}};
}

async function clients(options){
  if(!workers){
    const group=await connect(options);
    return {async round(n){group.prepare(n);await group.broadcast();return [group.report()];},close:group.close};
  }
  const barrier=new Int32Array(new SharedArrayBuffer(4));
  const pool=[];
  const stop=()=>Promise.all(pool.map(worker=>worker.terminate()));
  // Register exit/error handlers for the entire worker lifetime, including
  // intervals between rounds. Communicate clocks only after the timed phase.
  let rejectFailure;
  const failure=new Promise((_,reject)=>{rejectFailure=reject;});
  failure.catch(()=>{});
  const receive=worker=>once(worker,'message',{signal:AbortSignal.timeout(40000)}).then(([message])=>message);
  const collect=(pending,action)=>Promise.race([Promise.all(pending),failure]).then(messages=>{
    if(action)for(const message of messages)assert.equal(message,action);
    return messages;
  });
  try{
    const connected=[];
    for(let index=0;index<workers;index++){
      const from=Math.floor(users*index/workers),to=Math.floor(users*(index+1)/workers);
      const worker=new Worker(new URL(import.meta.url),{argv:process.argv.slice(2),workerData:{
        ...options,barrier,ids:options.ids.slice(from,to),members:options.members.slice(from,to)
      }});
      pool.push(worker);
      worker.on('error',rejectFailure);
      worker.on('exit',code=>rejectFailure(Error('协作客户端线程退出 '+code)));
      connected.push(receive(worker));
    }
    await collect(connected,'connected');
  }catch(error){await stop();throw error;}
  return {async round(n){
    await collect(pool.map(worker=>{
      const ready=receive(worker);worker.postMessage({action:'round',n});return ready;
    }),'ready');
    const received=pool.map(receive);
    Atomics.store(barrier,0,n);
    Atomics.notify(barrier,0);
    await collect(received,'received');
    return collect(pool.map(worker=>{
      const result=receive(worker);worker.postMessage({action:'report'});return result;
    }));
  },async close(){
    await Promise.all(pool.map(worker=>{
      const exit=once(worker,'exit',{signal:AbortSignal.timeout(5000)});
      worker.postMessage({action:'close'});
      return exit;
    })).catch(stop);
  },abort:stop};
}

async function benchmark(mode){
  assert.ok(['text','paragraph','board','stroke','erase'].includes(mode));
  const board=['board','stroke','erase'].includes(mode),paragraph=mode==='paragraph';
  const dataDir=await mkdtemp(join(tmpdir(),'luojian-live-'));
  let server,group,origin,ca;
  async function launch(){
    server=fork(new URL(import.meta.url),['serve',dataDir,...(tls?['--tls']:[])]);
    const [address]=await once(server,'message',{signal:AbortSignal.timeout(20000)});
    ca=address.ca;
    origin=(tls?'https':'http')+'://127.0.0.1:'+address.port;
  }
  async function shutdown(){
    if(!server||server.exitCode!==null||server.signalCode)return;
    const exited=once(server,'exit',{signal:AbortSignal.timeout(15000)});
    if(server.connected)server.disconnect();
    try{
      const [code]=await exited;
      assert.equal(code,0,'验证服务器异常退出');
    }catch(error){server.kill('SIGKILL');throw error;}
  }
  try{
    await launch();
    async function post(path,body){
      const {request}=await import(tls?'node:https':'node:http');
      return new Promise((resolve,reject)=>{
        const req=request(origin+path,{ca,method:'POST',headers:{'Content-Type':'application/json'}},response=>{
          let text='';response.setEncoding('utf8');response.on('data',chunk=>text+=chunk);
          response.on('end',()=>response.statusCode===200||response.statusCode===201?resolve(JSON.parse(text)):reject(Error(text)));
        });
        req.on('error',reject);req.end(JSON.stringify(body));
      });
    }
    const ids=Array.from({length:users},(_,i)=>i);
    const content='多人同步验证'.repeat(Number(process.env.REPEAT||20));
    const pages=[board?createPage('白板',{id:'page',kind:'board',resourceId:'design'}):
      createPage('正文',{id:'page',blocks:(paragraph?[0]:ids).map(i=>({id:'p_'+i,type:'markdown',content}))})];
    const resources=board?[createResource('visualBoard',{id:'design',board:{version:1,elements:mode==='erase'?
      Array.from({length:rounds*users},(_,i)=>({kind:'stroke',id:'ink_'+i,width:2,color:'#334455',
        points:Array.from({length:24},(_,x)=>[x+i,x*2])})):ids.map(i=>({
      kind:'note',id:'note_'+i,x:i*30,y:10,w:200,h:120,text:'便签 '+i
    }))}})]:[];
    const owner=await post('/api/projects',{name:'临时性能验证',accessMode:'open',nickname:'editor0',pages,resources});
    const projectId=owner.project.id,joinPath='/api/projects/'+projectId+'/join';
    const members=[owner,...await Promise.all(ids.slice(1).map(i=>post(joinPath,{nickname:'editor'+i})))];
    const credentials=members.map(({clientId,token})=>({clientId,token}));
    group=await clients({mode,ids,members:credentials,origin,ca,projectId});
    await delay(100);
    const ackTimes=[],receiveTimes=[],slowest=[],expectedTokens=[];
    let project,bytes,retries,batches;
    for(let n=1;n<=rounds;n++){
      const reports=await group.round(n);
      project=reports[0].project;
      assert.equal(project.revision,n*users);
      for(const report of reports)assert.deepEqual(report.project,project);
      const sum=key=>reports.reduce((total,report)=>total+report[key],0);
      bytes=sum('bytes');retries=sum('retries');batches=sum('batches');
      const started=reports.flatMap(r=>r.started),end=reports.flatMap(r=>r.end);
      assert.equal(started.length,users);assert.equal(end.length,users);
      for(const report of reports)ackTimes.push(...report.acks);
      for(const finish of end)for(const sent of started)receiveTimes.push(finish-sent);
      slowest.push(Math.max(...end)-Math.min(...reports.map(r=>r.start)));
      if(!board)for(const i of ids)expectedTokens.push('【'+n+'-'+i+'】');
      if(mode==='board')assert.ok(project.resources[0].board.elements.every(el=>el.y===10+n));
      else if(mode==='stroke')assert.equal(project.resources[0].board.elements.length,users*(n+1));
      else if(mode==='erase'){
        const remaining=project.resources[0].board.elements;
        assert.equal(remaining.length,(rounds-n)*users);
        assert.ok(remaining.every((el,i)=>el.id==='ink_'+(n*users+i)));
      }
      else{
        const values=project.pages[0].blocks.map(b=>b.content).join('');
        for(const token of expectedTokens)assert.ok(values.includes(token),'未回读到 '+token);
      }
      await delay(75);
    }
    await group.close();group=null;
    await shutdown();
    await launch();
    const result=await post(joinPath,{nickname:'读取验证'});
    assert.deepEqual(validateProject(result.project),validateProject(project));
    const q=(values,p)=>+values.slice().sort((a,b)=>a-b)[Math.ceil(values.length*p)-1].toFixed(3);
    const p95=q(receiveTimes,.95);
    console.log(JSON.stringify({mode,tls,users,rounds,...(workers?{workers}:{}),revision:result.project.revision,batches,retries,bytes,ackP95:q(ackTimes,.95),
      allP50:q(receiveTimes,.5),allP95:p95,allP99:q(receiveTimes,.99),roundP95:q(slowest,.95),max:Math.max(...slowest).toFixed(2)}));
    if(process.argv.includes('--gate'))assert.ok(p95<=20,mode+' P95 '+p95+' ms');
  }finally{
    await (group?.abort??group?.close)?.();
    try{await shutdown();}finally{await rm(dataDir,{recursive:true,force:true});}
  }
}
