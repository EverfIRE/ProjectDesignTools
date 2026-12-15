import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp } from '../server/app.js';
import { createZipWriter } from '../server/zip.js';

async function fixture(t){
 const dataDir=await mkdtemp(path.join(tmpdir(),'wenshu-mindmap-api-')),app=await createApp({dataDir});
 t.after(async()=>{await app.close();await rm(dataDir,{recursive:true,force:true});});
 const origin=`http://127.0.0.1:${app.port}`;
 const created=await fetch(`${origin}/api/v1/projects`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'脑图接口',password:'editor-password',readerPassword:'reader-password',nickname:'导入员'})}).then(r=>r.json());
 const base=`${origin}/api/v1/projects/${created.project.id}`;
 const request=async(suffix,{body,raw,token=created.token,type,method=body===undefined&&raw===undefined?'GET':'POST'}={})=>{
  const response=await fetch(base+suffix,{method,headers:{...(token?{Authorization:`Bearer ${token}`}:{ }),...((body!==undefined||raw!==undefined)?{'Content-Type':type??(raw!==undefined?'application/octet-stream':'application/json')}:{})},body:raw??(body!==undefined?JSON.stringify(body):undefined)});
  return{status:response.status,data:await response.json()};
 };
 const chunks=[],zip=createZipWriter({writeFile:async bytes=>chunks.push(bytes),sync:async()=>{}},{maxBytes:1024*1024});
 await zip.add('content.json',JSON.stringify([{id:'sheet_one',title:'研发计划',rootTopic:{id:'root',title:'项目',children:{attached:[{id:'child',title:'实现'}]}}}]));await zip.finish();
 return{created,request,archive:Buffer.concat(chunks)};
}

test('authenticated raw XMind parse returns graphs without saving or changing the project revision',async t=>{
 const h=await fixture(t);
 assert.equal((await h.request('/mindmaps/parse?filename=test.xmind',{raw:h.archive,token:null})).status,401);
 const parsed=await h.request('/mindmaps/parse?filename=test.xmind',{raw:h.archive});
 assert.equal(parsed.status,200,JSON.stringify(parsed.data));assert.equal(parsed.data.revision,0);
 assert.equal(parsed.data.documents.length,1);assert.equal(parsed.data.documents[0].graph.nodes.length,2);
 assert.equal(parsed.data.documents[0].graph.edges.length,1);
 const current=await h.request('');assert.equal(current.data.project.documents.length,1);assert.equal(current.data.revision,0);
 assert.equal((await h.request('/mindmaps/parse?filename=test.xmind',{raw:h.archive,type:'multipart/form-data'})).status,415);
 const broken=await h.request('/mindmaps/parse?filename=bad.xmind',{raw:Buffer.from('not zip')});assert.equal(broken.status,400);
 assert.equal((await h.request('')).data.revision,0);
});

test('parsed graph import supports dry run, idempotent commit and atomic paste through existing AI guards',async t=>{
 const h=await fixture(t),parsed=await h.request('/mindmaps/parse?filename=test.xmind',{raw:h.archive});
 assert.equal(parsed.status,200,JSON.stringify(parsed.data));
 const payload={requestId:'mindmap_import',expectedRevision:0,action:'import.graphs',args:{documents:parsed.data.documents}};
 const dry=await h.request('/actions',{body:{...payload,dryRun:true}});
 assert.equal(dry.status,200,JSON.stringify(dry.data));assert.equal(dry.data.project.documents.length,2);assert.equal((await h.request('')).data.revision,0);
 const saved=await h.request('/actions',{body:payload});assert.equal(saved.status,200,JSON.stringify(saved.data));assert.equal(saved.data.revision,1);
 const replay=await h.request('/actions',{body:payload});assert.equal(replay.status,200);assert.equal(replay.data.deduplicated,true);assert.deepEqual(replay.data.result.documentIds,saved.data.result.documentIds);
 const pasted=await h.request('/actions',{body:{requestId:'paste',expectedRevision:1,action:'import.graphs',args:{documents:parsed.data.documents,targetDocumentId:saved.data.result.documentIds[0],position:{x:1000,y:500}}}});
 assert.equal(pasted.status,200,JSON.stringify(pasted.data));assert.equal(pasted.data.project.documents[1].graph.nodes.length,4);
 assert.equal((await h.request('/actions',{body:{...payload,requestId:'stale'}})).status,409);
 const reader=await h.request('/join',{token:null,body:{password:'reader-password',nickname:'阅读者',role:'reader'}});
 assert.equal(reader.status,200);assert.equal((await h.request('/mindmaps/parse?filename=test.xmind',{raw:h.archive,token:reader.data.token})).status,200);
 assert.equal((await h.request('/actions',{token:reader.data.token,body:{...payload,requestId:'forbidden',expectedRevision:2}})).status,403);
});

test('mindmap text action is discoverable and converts an outline with strict revision and validation',async t=>{
 const h=await fixture(t);
 const added=await h.request('/actions',{body:{requestId:'outline',expectedRevision:0,action:'import.mindmap',args:{source:'项目\n\t设计\n\t实现',format:'text',filename:'大纲.txt'}}});
 assert.equal(added.status,200,JSON.stringify(added.data));assert.equal(added.data.project.documents[1].graph.nodes.length,3);
 const invalid=await h.request('/actions',{body:{requestId:'bad',expectedRevision:1,action:'import.mindmap',args:{source:'<map><node TEXT="x"/></map>',format:'opml'}}});
 assert.equal(invalid.status,400);assert.equal((await h.request('')).data.revision,1);
});
