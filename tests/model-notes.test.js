import assert from 'node:assert/strict';
import test from 'node:test';
import {createBlock,createPage} from '../public/core/wiki.js';
import {createHomeModule,createDefaultHome} from '../public/core/home.js';
import {applyOperations,validateProject} from '../public/core/operations.js';
import {prepareLocalBackup,readProjectBackup} from '../public/project-transfer.js';
import {pageToMarkdown} from '../public/wiki-render.js';
import {importMarkdown} from '../public/wiki-import.js';
import {digestModel} from '../public/model-review.js';
import {sha256Bytes} from '../public/core/portable-archive.js';
import {reconcilePending} from '../public/session.js';

const assetId='a_'+'a'.repeat(32),mime='model/obj';
const geometry='v 0 0 0\nv 0 1 0\nv 1 0 0\nf 1 2 3\n';
const bytes=new TextEncoder().encode(geometry);
const hash=sha256Bytes(bytes);
const data={id:'noteA',text:'减少圆角',hash,
  camera:{eye:[0,0,3],target:[0,0,0],aspect:1.5},
  strokes:[{tool:'brush',width:.04,points:[[.2,.4],[.6,.7]]},{tool:'box',width:.02,points:[[.7,.8],[.4,.3]]}]};
const model=createBlock('model',{id:'part',url:'local-asset:'+assetId,alt:'样件.obj',assetId});
const action=(edit,where={pageId:'review'})=>({kind:'model:annotate',assetId,blockId:'part',...where,edit});
const add=(overrides={},where)=>action({action:'add',note:{...data,...overrides}},where);
const write=(project,op,actor='小林')=>applyOperations(project,[op],{actor});
const now=new Date().toISOString();
function fixture(){
  const home=createDefaultHome();
  home.modules.push(createHomeModule('content',{block:model,id:'sample'}));
  return validateProject({id:'parts',name:'模型',revision:1,createdAt:now,updatedAt:now,home,
    documents:[{id:'doc',name:'图表',mode:'graph',source:'',graph:{direction:'LR',nodes:[],groups:[],edges:[]}}],
    pages:[createPage('样件',{id:'review',blocks:[model]})]});
}
const notes=p=>p.pages[0].blocks[0].modelNotes;
test('a model review survives a local ZIP, page Markdown and a server-assigned signature',async()=>{
  assert.equal(await digestModel(bytes.buffer),hash);
  const start=fixture();
  const p=write(start,add({author:'冒名',done:true,version:800}));
  assert.equal(notes(start),undefined);
  assert.equal(notes(p)[0].author,'小林');
  assert.equal(notes(p)[0].version,1);
  assert.equal(notes(p)[0].done,false);
  assert.equal(p.pages[0].updatedBy,'小林');
  const home=write(p,add({text:'首页意见'},{moduleId:'sample'}),'小魏');
  assert.equal(home.home.modules.at(-1).block.modelNotes[0].author,'小魏');
  assert.equal(notes(home)[0].text,'减少圆角');
  const md=pageToMarkdown(p.pages[0],p);
  assert.match(md,/减少圆角 · 小林/);
  assert.deepEqual(importMarkdown(md,'样件.md',p).page.blocks[0].modelNotes,notes(p));
  const file=new Blob([bytes],{type:mime});
  const zip=await prepareLocalBackup({project:home,assets:[{id:assetId,name:'样件.obj',mime,blob:file,size:file.size}]});
  const restored=await readProjectBackup(zip.blob);
  assert.deepEqual(restored.project,home);
});
test('parallel additions merge, independent notes accept changes, same-note stale edits never overwrite',()=>{
  const remote=write(fixture(),add({id:'noteB',text:'加强边线'}),'另一位');
  const rebased=reconcilePending(remote,[{opId:'add_one',ops:[add()]}],[],{actor:'小林'});
  assert.deepEqual(rebased.errors,[]);
  assert.deepEqual(notes(rebased.project).map(n=>n.author),['另一位','小林']);
  const p=write(rebased.project,action({action:'resolve',id:'noteB',version:1,done:true}));
  const next=write(p,action({action:'edit',id:'noteA',version:1,text:'降低高度'}),'小杨');
  assert.equal(notes(next)[0].done,true);
  assert.equal(notes(next)[1].author,'小林');
  assert.equal(notes(next)[1].updatedBy,'小杨');
  assert.equal(notes(next)[1].version,2);
  assert.throws(()=>write(next,action({action:'remove',id:'noteA',version:1})),{code:'CONFLICT'});
  assert.throws(()=>write(next,action({action:'edit',id:'noteB',version:1,text:'延迟提交'})),{code:'CONFLICT'});
  const removed=write(next,action({action:'remove',id:'noteA',version:2}));
  assert.equal(notes(removed).length,1);
  assert.throws(()=>write(removed,action({action:'edit',id:'noteA',version:2,text:'延迟修改'})),{code:'CONFLICT'});
  assert.throws(()=>write(next,add()),{code:'CONFLICT'});
  assert.throws(()=>write(next,{kind:'block:update',pageId:'review',id:'part',patch:{modelNotes:[]}}),/不能修改/);
  assert.throws(()=>write(next,{...add(),assetId:'a_'+'b'.repeat(32)}),{code:'CONFLICT'});
  assert.throws(()=>write(next,{...add(),moduleId:'sample'}),/所在/);
});
test('malformed or excessive projection data is rejected before saving or importing',()=>{
  const p=fixture();
  for(const bad of [
    {text:'   '},{text:'汉'.repeat(1001)},{hash:'not-a-digest'},{camera:{...data.camera,aspect:0}},
    {camera:{...data.camera,target:data.camera.eye}},{strokes:[]},{strokes:Array(25).fill(data.strokes[0])},
    ...[[1,-1,3],[0,2,3],[1,2.5,3],[1,2,4],[],null].map(axes=>({camera:{...data.camera,axes}})),
    {strokes:[{tool:'brush',width:.01,points:[[1.1,.1]]}]},{strokes:[{tool:'brush',width:.01,points:Array(2049).fill([0,0])}]},
    {strokes:[{tool:'box',width:.02,points:[[.3,.2],[.3,.4]]}]},
  ])assert.throws(()=>write(p,add(bad)));
  const saved=write(p,add());
  notes(saved)[0].strokes[0].points.push([NaN,1]);
  assert.throws(()=>validateProject(saved),/坐标/);
});

test('old and calibrated cameras coexist and survive the Markdown extension',()=>{
  const base=write(fixture(),add());
  const model=write(base,add({id:'other',camera:{...data.camera,axes:[-1,3,-2]}}));
  assert.deepEqual(notes(model)[0].camera,data.camera);
  assert.deepEqual(notes(model)[1].camera.axes,[-1,3,-2]);
  const md=pageToMarkdown(model.pages[0],model);
  assert.deepEqual(importMarkdown(md,'评审.md',model).page.blocks[0].modelNotes,notes(model));
});

test('bubble and video feedback survives Markdown, text-only edits and resolution, with explicit removal',()=>{
  const attachments=[{name:'演示',type:'video',url:'https://vimeo.com/12345#t=30s'}];
  const bubble={tool:'bubble',width:.01,points:[[.4,.5]]};
  const p=write(fixture(),add({strokes:[bubble],attachments}));
  const md=pageToMarkdown(p.pages[0],p);
  assert.ok(md.includes(attachments[0].url));
  assert.deepEqual(importMarkdown(md,'评审.md',p).page.blocks[0].modelNotes,notes(p));
  const edited=write(p,action({action:'edit',id:'noteA',version:1,text:'已核对'}));
  assert.deepEqual(notes(edited)[0].attachments,attachments);
  const closed=write(edited,action({action:'resolve',id:'noteA',version:2,done:true}));
  assert.deepEqual(notes(closed)[0].attachments,attachments);
  const clean=write(closed,action({action:'edit',id:'noteA',version:3,text:'已核对',attachments:[]}));
  assert.equal(notes(clean)[0].attachments,undefined);
  assert.equal(notes(clean)[0].version,4);
  assert.throws(()=>write(fixture(),add({strokes:[{...bubble,points:[[.1,.1],[.2,.3]]}]})));
  for(const url of ['javascript:alert(1)','https://unknown.example/iframe','/api/projects/other/assets/'+assetId])
    assert.throws(()=>write(fixture(),add({attachments:[{...attachments[0],url}]})));
  assert.throws(()=>write(fixture(),add({attachments:Array(9).fill(attachments[0])})));
});
