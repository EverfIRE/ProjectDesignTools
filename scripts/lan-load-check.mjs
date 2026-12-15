#!/usr/bin/env node
// Standalone loopback check using its own data directory, CA and ephemeral
// port. Never accepts a deployment URL or uses an existing user's project.
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import https from 'node:https';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import WebSocket from 'ws';
import {createApp} from '../server/app.js';

const users=Number(process.argv[2]||160);
if (!Number.isInteger(users)||users<32||users>256) throw Error('请输入 32–256 的连接数。');
const dataDir=await mkdtemp(join(tmpdir(),'luojian-load-'));
const app=await createApp({dataDir,host:'127.0.0.1',port:0,tls:{},automationTickMs:0});
const ca=await readFile(app.caPath), origin='https://127.0.0.1:'+app.port;
const agent=new https.Agent({ca,keepAlive:true,maxSockets:32});
const sockets=[],errors=[];
let handshakeRetries=0;
async function request(path,{token,body,verify}={}) {
  const binary=Buffer.isBuffer(body),data=binary?body:body&&Buffer.from(JSON.stringify(body));
  const headers=data?{'Content-Type':binary?'text/plain':'application/json','Content-Length':data.length}:{};
  if (token) headers.Authorization='Bearer '+token;
  return new Promise((resolve,reject)=>{
    const req=https.request(origin+path,{agent,headers,method:body?'POST':'GET',signal:AbortSignal.timeout(30000)},response=>{
      const chunks=[],hash=verify&&createHash('sha256');
      response.on('error',reject);
      response.on('data',chunk=>hash?hash.update(chunk):chunks.push(chunk));
      response.on('end',()=>{
        try {
          const text=Buffer.concat(chunks).toString();
          if (response.statusCode>=300) throw Error(path+' '+response.statusCode+' '+text.slice(0,150));
          if (verify) {assert.equal(hash.digest('hex'),verify);resolve();}
          else resolve(JSON.parse(text));
        } catch(error){reject(error);}
      });
    });
    req.on('error',reject);req.end(data);
  });
}
const until=async condition=>{for(let i=0;i<200;i++){if(condition())return;await delay(50);}throw Error('成员同步超时');};
try {
  const owner=await request('/api/projects',{body:{accessMode:'open',name:'本机临时压测',nickname:'owner'}});
  const projectId=owner.project.id,base='/api/projects/'+projectId;
  const start=performance.now();
  const clients=[owner,...await Promise.all(Array.from({length:users-1},(_,i)=>request(base+'/join',{body:{nickname:'user-'+i}})))];
  const seen=new Set(); let members=0;
  // Bound the simultaneous TCP handshakes. All users stay connected for the
  // full presence and file-transfer workload. Pass --burst to stress accept().
  const batch=process.argv.includes('--burst')?users:64;
  for(let offset=0;offset<clients.length;offset+=batch) await Promise.all(clients.slice(offset,offset+batch).map(async ({clientId,token},i)=>{
    const index=offset+i;
    let ws;
    for(let attempt=0;;attempt++) {
      ws=new WebSocket(origin.replace('https:','wss:')+'/ws',{origin,ca,perMessageDeflate:false});
      try { await once(ws,'open',{signal:AbortSignal.timeout(20000)}); break; }
      catch(e) {
        if(attempt>=2 || e.code!=='ECONNREFUSED')throw e;
        handshakeRetries++; await delay((800+Math.random()*600)*2**attempt);
      }
    }
    sockets.push(ws);
    ws.on('error',e=>errors.push(e.message));
    ws.on('message',data=>{
      const msg=JSON.parse(data);
      if(msg.type==='error') errors.push(msg.code);
      if(index===0 && msg.peers){
        if(msg.type==='peers'||msg.type==='snapshot') members=msg.peers.length;
        for (const peer of msg.peers) if(peer.cursor?.x===3)seen.add(peer.clientId);
      }
    });
    const first=once(ws,'message',{signal:AbortSignal.timeout(15000)});
    ws.send(JSON.stringify({type:'hello',projectId,clientId,token,projectEncoding:'compact',peerChanges:true}));
    assert.equal(JSON.parse((await first)[0]).type,'snapshot');
  }));
  await until(()=>members===users);
  const joinMs=Math.round(performance.now()-start);
  for(const socket of sockets) for(let i=0;i<4;i++)socket.send(JSON.stringify({type:'presence',cursor:{x:i,y:1}}));
  await until(()=>seen.size===users);
  const data=Buffer.alloc(8*1024*1024,97),verify=createHash('sha256').update(data).digest('hex');
  const beforeWrite=performance.now();
  const uploaded=await Promise.all(clients.slice(0,12).map(({token},i)=>request(base+'/assets?name=test'+i+'.txt',{token,body:data})));
  const uploadMs=performance.now()-beforeWrite;
  const beforeRead=performance.now();
  await Promise.all(clients.slice(0,32).map(({token},i)=>request(uploaded[i%12].asset.url,{token,verify})));
  const downloadMs=performance.now()-beforeRead;
  assert.equal(sockets.filter(socket=>socket.readyState===1).length,users);
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({users,handshakeBatch:batch,handshakeRetries,joinMs,presenceUpdates:users*4,observedMembers:seen.size,uploadMiB:96,
    uploadMiBs:Math.round(96000/uploadMs),verifiedDownloadMiB:256,downloadMiBs:Math.round(256000/downloadMs),errors:errors.length}));
} finally {
  for(const socket of sockets)socket.terminate();
  agent.destroy();
  await app.close();
  await rm(dataDir,{recursive:true,force:true});
}
