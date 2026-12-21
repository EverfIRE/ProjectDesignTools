import {createHash} from 'node:crypto';
import {mayaASCII,mayaBinary} from './helpers/maya.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {createApp} from '../server/app.js';
import {createLocalProject} from '../public/wiki-demo.js';
import {createPage,createBlock} from '../public/core/wiki.js';
import {validateProject,applyOperations} from '../public/core/operations.js';
import {createResource,resourceToBlock} from '../public/core/resources.js';
import * as projectTransfer from '../public/project-transfer.js';
import {boardAssetIds} from '../public/core/visual-board.js';
import {collectMediaReferences, prepareProjectBackup} from '../server/backup.js';
const {prepareLocalBackup,readProjectBackup,migrateLocalToServer,migrateServerToLocal}=projectTransfer;

const aid='a_'+'7'.repeat(32);
async function bundle(){const bytes=await readFile(new URL('../public/assets/knowledge-overview.png',import.meta.url));const media={id:aid,name:'资料.png',mime:'image/png',size:bytes.length,blob:new Blob([bytes],{type:'image/png'})};const resource=createResource('spreadsheet',{id:'r_budget',name:'预算工作簿'}),standalone=createResource('webgl',{id:'r_program',name:'独立程序',content:'const kept = 42;'});const project=validateProject({...createLocalProject(),id:'local_source',name:'迁移工程',resources:[resource,standalone],pages:[createPage('预算与说明',{id:'p_budget',updatedBy:'编辑甲',blocks:[createBlock('image',{id:'b_image',url:'local-asset:'+aid,assetId:aid}),resourceToBlock(resource,{id:'b_sheet'}),createBlock('plot',{id:'b_plot'}),createBlock('markdown',{id:'b_text',content:`![引用图片](local-asset:${aid})\n\n正文与图片一起迁移。`})]})]});return {project,assets:[media]};}
function repository(seed){const values=new Map();if(seed)values.set(seed.project.id,{...structuredClone(seed),id:seed.project.id,version:1});return {
 values,async read(id){const item=values.get(id);return item&&structuredClone(item);},async exportBundle(id){const item=values.get(id);if(!item)throw new Error('missing');return structuredClone({project:item.project,assets:item.assets});},async importBundle(input,{name}={}){const id='local_target',value=structuredClone(input);value.project.id=id;if(name)value.project.name=name;const record={id,version:1,...value};values.set(id,record);return structuredClone(record);},async remove(id,{expectedVersion}={}){if(expectedVersion!==undefined&&values.get(id)?.version!==expectedVersion)throw new Error('版本冲突');values.delete(id);return {deleted:true};}
 };}
function transport(origin,{afterCommit}={}){return {
 async upload(file){const response=await fetch(origin+'/api/project-imports',{method:'POST',headers:{'Content-Type':'application/zip'},body:file});const data=await response.json();assert.equal(response.status,201,JSON.stringify(data));return data;},
 async commit(job,fields){const response=await fetch(`${origin}/api/project-imports/${job.importId}/commit`,{method:'POST',headers:{Authorization:'Bearer '+job.token,'Content-Type':'application/json'},body:JSON.stringify(fields)});const data=await response.json();assert.equal(response.status,201,JSON.stringify(data));afterCommit?.();return data;},
 async status(job){return fetch(`${origin}/api/project-imports/${job.importId}`,{headers:{Authorization:'Bearer '+job.token}}).then(r=>r.json());}
 };}
test('complete local ZIP roundtrip preserves media, authors, workbook and plot',async()=>{
 const source=await bundle(),{blob}=await prepareLocalBackup(source),restored=await readProjectBackup(blob);
 assert.deepEqual(restored.project,source.project);assert.equal(restored.assets[0].size,source.assets[0].size);assert.deepEqual(new Uint8Array(await restored.assets[0].blob.arrayBuffer()),new Uint8Array(await source.assets[0].blob.arrayBuffer()));
});

function boardBundle() {
 const makeAsset = (index, name, mime, hex) => {
  const blob = new Blob([Buffer.from(hex, 'hex')], {type:mime});
  return {id:'a_' + String(index).repeat(32), name, mime, size:blob.size, blob};
 };
 // File signature fixtures exercise storage and transfer without requiring a media decoder.
 const gif = makeAsset(1, '动画.gif', 'image/gif', '47494638396101000100800000000000ffffff2c00000000010001000002024401003b');
 const movie = makeAsset(2, '短片.webm', 'video/webm', '1a45dfa38b4282847765626d42878102');
 const sheet = makeAsset(3, '预览.webp', 'image/webp', '5249464616000000574542505650384c0a0000002f0000000007d0fffe00');
 const elements = [gif, movie].map(({id, name, mime}, i) => ({
  id:'m'+i, kind:'media', x:i*240, y:-20, w:200, h:140, assetId:id, mime, name, previewId:sheet.id, previewIndex:i,
 }));
 const resource = createResource('visualBoard', {id:'r_board', name:'设计参考', board:{version:1, elements}});
 const page = createPage('参考图', {id:'p_refs', kind:'board', resourceId:resource.id});
 const project = validateProject({...createLocalProject(), id:'local_source', name:'参考库', resources:[resource], pages:[page]});
 return {project, assets:[gif, movie, sheet]};
}

test('board backup rejects missing originals, missing thumbnail sheets and mismatched media metadata', async () => {
 const {project, assets} = boardBundle();
 await assert.rejects(prepareLocalBackup({project, assets:assets.slice(1)}), /缺少白板媒体原件/);
 await assert.rejects(prepareLocalBackup({project, assets:assets.slice(0,2)}), /缺少.*白板缩略图/);
 const serverAssets = assets.map(asset => ({...asset, url:`/api/projects/${project.id}/assets/${asset.id}`}));
 assert.equal(collectMediaReferences(project).local.length, 3);
 await assert.rejects(prepareProjectBackup({snapshot:{project, assets:serverAssets.slice(0,2)}}), {code:'BACKUP_MEDIA_MISSING'});
 const first = project.resources[0].board.elements[0];
 first.previewId = assets[0].id;
 await assert.rejects(prepareLocalBackup({project, assets}), /缩略图.*WebP/);
 first.previewId = assets[2].id;
 first.mime = 'image/png';
 await assert.rejects(prepareLocalBackup({project, assets}), /原件格式不一致/);
 await assert.rejects(prepareProjectBackup({snapshot:{project, assets:serverAssets}}), {code:'BACKUP_MEDIA_INVALID'});
});

test('board ZIP and server roundtrip retain original bytes and remap both uses of one thumbnail sheet', async t => {
 const source = boardBundle(), {blob} = await prepareLocalBackup(source), local = await readProjectBackup(blob);
 assert.deepEqual(local.project, source.project);
 assert.equal(local.assets.length, 3);
 const dataDir = await mkdtemp(path.join(tmpdir(), 'wenshu-board-transfer-'));
 const app = await createApp({dataDir, host:'127.0.0.1', port:0});
 t.after(async () => {await app.close(); await rm(dataDir,{recursive:true, force:true});});
 const origin = `http://127.0.0.1:${app.port}`, fetchImpl = (url, opts) => fetch(new URL(url, origin), opts);
 const session = {localRepository:repository(source), activeLocalProjectId:source.project.id, project:source.project,
  isShared:false, writable:true, pending:[], status:'local', async flushLocalWrites(){},
  enter(result){this.project=result.project; this.room={projectId:result.project.id,token:result.token}; this.isShared=true;},
  async openLocalProject(id){this.project=(await this.localRepository.read(id)).project; this.isShared=false;}};
 const server = await projectTransfer.copyLocalToServer({session, fields:{name:'参考库', nickname:'迁移测试', password:'secret123'},
  transport:transport(origin), fetchImpl});
 const ids = [...boardAssetIds(server.project)];
 assert.equal(ids.length,3);
 assert.ok(ids.every(id => !source.assets.some(asset => asset.id === id)));
 const [image, video] = server.project.resources[0].board.elements;
 assert.equal(image.previewId, video.previewId);
 assert.deepEqual([image.previewIndex, video.previewIndex], [0, 1]);
 const restored = await migrateServerToLocal({session, fetchImpl});
 assert.deepEqual(restored.project.resources, server.project.resources);
 for (const [index, id] of [image.assetId, video.assetId, image.previewId].entries()) {
  const saved = restored.assets.find(asset => asset.id === id);
  assert.equal(saved.mime, source.assets[index].mime);
  assert.deepEqual(await saved.blob.arrayBuffer(), await source.assets[index].blob.arrayBuffer());
 }
});
test('media query strings and fragments survive complete local backups',async()=>{
 const source=await bundle();source.project.pages[0].blocks[0].url+='?v=2#detail';source.project.pages[0].blocks[3].content=`![片段](local-asset:${aid}#t=2)`;
 const restored=await readProjectBackup((await prepareLocalBackup(source)).blob);assert.deepEqual(restored.project,source.project);
});
test('local to server to local migrates complete content and removes source only after verification',async t=>{
 const root=await mkdtemp(path.join(tmpdir(),'wenshu-migration-')),app=await createApp({dataDir:root});t.after(async()=>{await app.close();await rm(root,{recursive:true,force:true});});const origin=`http://127.0.0.1:${app.port}`,fetchImpl=(url,opts)=>fetch(new URL(url,origin),opts);
 const source=await bundle(),repo=repository(source),session={localRepository:repo,activeLocalProjectId:source.project.id,project:source.project,isShared:false,writable:true,status:'local',pending:[],async flushLocalWrites(){},enter(result){this.project=result.project;this.room={projectId:result.project.id,token:result.token};this.isShared=true;this.activeLocalProjectId=null;},async openLocalProject(id){this.activeLocalProjectId=id;this.project=(await repo.read(id)).project;this.isShared=false;}};
 const stream=Blob.prototype.stream;
 let typedMediaReads=0;
 t.mock.method(Blob.prototype,'stream',function(){
  if(this.type==='image/png'&&this.size===source.assets[0].size)typedMediaReads++;
  return stream.call(this);
 });
 const result=await migrateLocalToServer({session,fields:{name:'迁移工程',nickname:'迁移测试',password:'secret123'},transport:transport(origin),fetchImpl});
 assert.ok(!repo.values.has(source.project.id));assert.deepEqual(result.project.resources,source.project.resources);assert.equal(result.project.pages[0].updatedBy,'编辑甲');assert.ok(result.project.pages[0].blocks[0].url.startsWith(`/api/projects/${result.project.id}/assets/`));assert.deepEqual(result.project.pages[0].blocks[1].workbook,source.project.pages[0].blocks[1].workbook);
 const record=await migrateServerToLocal({session,fetchImpl});assert.deepEqual(record.project.resources,source.project.resources);assert.equal(record.project.pages[0].blocks[0].url.startsWith('local-asset:'),true);assert.deepEqual(record.project.pages[0].blocks[2].plot,source.project.pages[0].blocks[2].plot);assert.equal((await fetch(origin+'/api/workspace').then(r=>r.json())).projects.length,0);assert.equal(repo.values.size,1);
 assert.equal(typedMediaReads,1,'migration comparisons should reuse the checksums already verified when reading the backups');
});
test('concurrent local edits keep source and verified destination instead of losing updates',async t=>{
 const root=await mkdtemp(path.join(tmpdir(),'wenshu-migration-conflict-')),app=await createApp({dataDir:root});t.after(async()=>{await app.close();await rm(root,{recursive:true,force:true});});const origin=`http://127.0.0.1:${app.port}`,source=await bundle(),repo=repository(source),session={localRepository:repo,activeLocalProjectId:source.project.id,project:source.project,isShared:false,writable:true,status:'local',pending:[],async flushLocalWrites(){},enter(){throw new Error('must not switch');}};
 await assert.rejects(migrateLocalToServer({session,fields:{name:'安全副本',nickname:'测试',password:'secret123'},transport:transport(origin,{afterCommit:()=>{repo.values.get(source.project.id).version++;repo.values.get(source.project.id).project.name='另一标签页的新修改';}}),fetchImpl:(url,opts)=>fetch(new URL(url,origin),opts)}),/原本地工程仍保留/);
 assert.equal(repo.values.get(source.project.id).project.name,'另一标签页的新修改');assert.equal((await fetch(origin+'/api/workspace').then(r=>r.json())).projects.length,1);
});

test('copying a local project opens the independently verified server copy and preserves the whole local source',async t=>{
 const root=await mkdtemp(path.join(tmpdir(),'wenshu-copy-')),app=await createApp({dataDir:root});
 t.after(async()=>{await app.close();await rm(root,{recursive:true,force:true});});
 const origin=`http://127.0.0.1:${app.port}`,source=await bundle(),repo=repository(source);
 const session={localRepository:repo,activeLocalProjectId:source.project.id,project:source.project,isShared:false,writable:true,status:'local',
  async flushLocalWrites(){},enter(result){this.project=result.project;this.isShared=true;}};
 const result=await projectTransfer.copyLocalToServer({session,fields:{name:'服务器副本',nickname:'测试',password:'secret123'},
  transport:transport(origin),fetchImpl:(url,opts)=>fetch(new URL(url,origin),opts)});
 assert.notEqual(result.project.id,source.project.id);assert.equal(session.project.id,result.project.id);
 assert.deepEqual(result.project.resources,source.project.resources);
 const local=await repo.exportBundle(source.project.id);
 assert.deepEqual(local.project,source.project);assert.equal(local.assets.length,1);
 assert.deepEqual(await local.assets[0].blob.arrayBuffer(),await source.assets[0].blob.arrayBuffer());
});

test('migration keeps the local source when the verified destination contains different bytes of the same size',async()=>{
 const source={
  project:{...createLocalProject(),id:'local_source'},
  assets:[{id:aid,name:'记录.txt',mime:'text/plain',size:3,blob:new Blob(['one'],{type:'text/plain'})}],
 };
 const destination=structuredClone(source);
 destination.project.id='P123456789ABC';
 destination.assets[0].blob=new Blob(['two'],{type:'text/plain'});
 const {blob}=await prepareLocalBackup(destination);
 const repo=repository(source);
 const session={
  localRepository:repo,activeLocalProjectId:source.project.id,project:source.project,isShared:false,status:'local',
  async flushLocalWrites(){},enter(){assert.fail('must not switch to the different destination');},
 };
 const transport={
  async upload(){return {importId:'ticket'};},
  async commit(){return {project:destination.project,token:'test'};},
 };
 const fetchImpl=async url=>String(url).endsWith('/export-ticket')
  ? Response.json({url:`/api/projects/${destination.project.id}/export?ticket=test`})
  : new Response(blob);
 const migration=migrateLocalToServer({session,fields:{name:'迁移工程'},transport,fetchImpl});
 await assert.rejects(migration,/目标工程或媒体校验失败.*原本地工程仍保留/);
 const saved=await repo.exportBundle(source.project.id);
 assert.equal(await saved.assets[0].blob.text(),'one');
});

test('ZIP page previews use working relative model and image links and retain the importable component settings',async()=>{
 const {openPortableZip}=await import('../public/core/portable-archive.js');
 const {importMarkdown}=await import('../public/wiki-import.js');
 const source=await bundle(),id='a_'+'8'.repeat(32);
 const mime='model/obj',data=new Blob(['v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n'],{type:mime});
 source.assets.push({id,name:'样件.obj',mime,size:data.size,blob:data});
 source.project.pages[0].blocks.push(createBlock('model',{url:'local-asset:'+id,assetId:id,alt:'样件.obj',height:320,caption:'细节'}));
 const {blob}=await prepareLocalBackup(source),zip=await openPortableZip(blob);
 const page=await (await zip.read('pages/p_budget.md')).text();
 assert.ok(page.includes('(<../media/'+id+'.obj>)'));
 assert.ok(page.includes('(<../media/'+aid+'.png>)'));
 assert.doesNotMatch(page,/模型不可用|图片不可用/);
 const imported=importMarkdown(page,'预算.md',source.project);
 assert.equal(imported.page.blocks.at(-1).type,'model');
 assert.equal(imported.page.blocks.at(-1).height,320);
 assert.equal(imported.page.blocks.at(-1).assetId,id);
 const restored=await readProjectBackup(blob);
 assert.deepEqual(restored.project,source.project);
 assert.equal(await restored.assets.find(asset=>asset.id===id).blob.text(),await data.text());
});

test('Maya ZIP and server roundtrip preserve references, original files and review hashes',async t=>{
 const source=await bundle(), now=new Date().toISOString();
 const clip=boardBundle().assets[1];
 source.assets.push(clip);
 const attachments=[{type:'image',name:'资料.png',url:'local-asset:'+aid},
  {type:'video',name:clip.name,url:'local-asset:'+clip.id},
  {type:'video',name:'演示',url:'https://youtu.be/abcdefghijk?t=14'}];
 const modelFiles=[['ma','model/x-maya-ascii',Buffer.from(mayaASCII)],['mb','model/x-maya-binary',mayaBinary()]];
 for(const [ext,mime,bytes] of modelFiles){
  const id='a_'+ext.at(-1).repeat(32), name='样件.'+ext;
  source.assets.push({id,name,mime,size:bytes.length,blob:new Blob([bytes],{type:mime})});
  const modelNotes=[{id:'note_'+ext,text:'这里加圆角',hash:createHash('sha256').update(bytes).digest('hex'),
   camera:{eye:[0,0,2],target:[0,0,0],aspect:1},strokes:[{tool:'bubble',width:.025,points:[[.5,.5]]}],attachments,
   version:1,done:false,author:'张晴',updatedBy:'张晴',createdAt:now,updatedAt:now}];
  source.project.pages[0].blocks.push(createBlock('model',{url:'local-asset:'+id,assetId:id,alt:name,modelNotes}));
 }
 const {blob}=await prepareLocalBackup(source);
 assert.deepEqual((await readProjectBackup(blob)).project,source.project);
 const dataDir = await mkdtemp(path.join(tmpdir(), 'wenshu-model-transfer-'));
 const app = await createApp({dataDir, host:'127.0.0.1', port:0});
 t.after(async () => {await app.close(); await rm(dataDir,{recursive:true, force:true});});
 const origin = `http://127.0.0.1:${app.port}`, fetchImpl = (url, opts) => fetch(new URL(url, origin), opts);
 const session = {localRepository:repository(source), activeLocalProjectId:source.project.id, project:source.project,
  isShared:false, writable:true, pending:[], status:'local', async flushLocalWrites(){},
  enter(result){this.project=result.project; this.room={projectId:result.project.id,token:result.token}; this.isShared=true;},
  async openLocalProject(id){this.project=(await this.localRepository.read(id)).project; this.isShared=false;}};
 const server = await projectTransfer.copyLocalToServer({session, fields:{name:'参考库', nickname:'迁移测试', password:'secret123'},
  transport:transport(origin), fetchImpl});

 const restored=await migrateServerToLocal({session,fetchImpl});
 for(const [ext,mime,bytes] of modelFiles){
  const getBlock=project=>project.pages[0].blocks.find(block=>block.alt==='样件.'+ext);
  const original=getBlock(source.project),remote=getBlock(server.project),local=getBlock(restored.project);
  assert.notEqual(remote.assetId,original.assetId);
  assert.equal(remote.url,'/api/projects/'+server.project.id+'/assets/'+remote.assetId);
  assert.equal(local.url,'local-asset:'+local.assetId);
  assert.equal(local.modelNotes[0].hash,createHash('sha256').update(bytes).digest('hex'));
  const files=local.modelNotes[0].attachments, remoteFiles=remote.modelNotes[0].attachments;
  for(const [index,mime] of ['image/png','video/webm'].entries()){
   const id=files[index].url.slice('local-asset:'.length);
   assert.equal(remoteFiles[index].url,'/api/projects/'+server.project.id+'/assets/'+id);
   assert.notEqual(files[index].url,attachments[index].url);
   assert.equal(restored.assets.find(item=>item.id===id).mime,mime);
  }
  assert.equal(files[2].url,attachments[2].url);
  assert.deepEqual(local.modelNotes,[{...original.modelNotes[0],attachments:files}]);
  const asset=restored.assets.find(asset=>asset.id===local.assetId);
  assert.equal(asset.mime,mime);
  assert.deepEqual(Buffer.from(await asset.blob.arrayBuffer()),bytes);
 }
});

test('page and home PDF blocks retain one original with its outline in Markdown, ZIP and server transfers',async t=>{
 const {makeAttachmentPdf}=await import('./helpers/pdf-fixture.js');
 const {createDefaultHome,createHomeModule}=await import('../public/core/home.js');
 const {collectProjectResources}=await import('../public/core/resource-index.js');
 const {openPortableZip}=await import('../public/core/portable-archive.js');
 const {importMarkdown}=await import('../public/wiki-import.js');
 const source=await bundle(),id='a_'+'b'.repeat(32),mime='application/pdf';
 const original=makeAttachmentPdf(0,true),name='设计资料.pdf',data=new Blob([original],{type:mime});
 source.assets.push({id,name,mime,size:data.size,blob:data});
 const file={url:'local-asset:'+id,assetId:id,alt:name};
 const page=source.project.pages[0], block=createBlock('pdf',{...file,height:520,caption:'参考设计'});
 page.blocks.push(block);
 source.project.home??=createDefaultHome();
 source.project.home.modules.push(createHomeModule('content',{block:createBlock('pdf',file)}));
 for(const bad of ['https://example.invalid/elsewhere.pdf','local-asset:'+aid]){
  block.url=bad;
  assert.throws(()=>validateProject(source.project),/PDF/);
 }
 block.url=file.url;
 source.project=validateProject(source.project);
 const records=collectProjectResources(source.project).filter(record=>record.kind==='pdf');
 assert.equal(records.length,1);
 assert.equal(records[0].locations.length,2);
 const {blob}=await prepareLocalBackup(source),zip=await openPortableZip(blob);
 const markdown=await (await zip.read('pages/p_budget.md')).text();
 assert.ok(markdown.includes('(<../media/'+id+'.pdf>)'));
 const imported=importMarkdown(markdown,'设计.md',source.project).page.blocks.at(-1);
 assert.equal(imported.type,'pdf');
 assert.equal(imported.height,520);
 assert.equal(imported.assetId,id);
 const local=await readProjectBackup(blob);
 assert.deepEqual(local.project,source.project);
 assert.equal(await local.assets.find(asset=>asset.id===id).blob.text(),original);
 const dataDir=await mkdtemp(path.join(tmpdir(),'luojian-pdf-transfer-'));
 const app=await createApp({dataDir,host:'127.0.0.1',port:0});
 t.after(async()=>{await app.close();await rm(dataDir,{recursive:true,force:true});});
 const origin='http://127.0.0.1:'+app.port,fetchImpl=(url,opts)=>fetch(new URL(url,origin),opts);
 const session={localRepository:repository(source),activeLocalProjectId:source.project.id,project:source.project,
  isShared:false,writable:true,pending:[],status:'local',async flushLocalWrites(){},
  enter(result){this.project=result.project;this.room={projectId:result.project.id,token:result.token};this.isShared=true;},
  async openLocalProject(id){this.project=(await this.localRepository.read(id)).project;this.isShared=false;}};
 const server=await projectTransfer.copyLocalToServer({session,fields:{name:'设计参考',nickname:'迁移测试',password:'secret123'},
  transport:transport(origin),fetchImpl});
 const remote=server.project.pages[0].blocks.at(-1);
 assert.equal(remote.url,'/api/projects/'+server.project.id+'/assets/'+remote.assetId);
 assert.equal(server.project.home.modules.at(-1).block.url,remote.url);
 const response=await fetchImpl(remote.url+'?preview=1',{headers:{Authorization:'Bearer '+session.room.token}});
 assert.equal(response.status,200);
 assert.equal(await response.text(),original);
 const restored=await migrateServerToLocal({session,fetchImpl});
 const restoredFile=restored.project.pages[0].blocks.at(-1);
 assert.equal(restoredFile.url,'local-asset:'+restoredFile.assetId);
 assert.equal(restored.project.home.modules.at(-1).block.url,restoredFile.url);
});

test('AI rules survive both transfer directions and a destination missing the rules cannot remove its source',async t=>{
 const {normalizeAiRules,aiRulesFileText}=await import('../public/core/ai-rules.js');
 const {openPortableZip}=await import('../public/core/portable-archive.js');
 const dataDir=await mkdtemp(path.join(tmpdir(),'luojian-rules-transfer-'));
 const app=await createApp({dataDir,host:'127.0.0.1',port:0});
 t.after(async()=>{await app.close();await rm(dataDir,{recursive:true,force:true});});
 const origin='http://127.0.0.1:'+app.port,fetchImpl=(url,opts)=>fetch(new URL(url,origin),opts);
 const source=await bundle();
 const rules=normalizeAiRules({version:1,instructions:'按模块组织，先写结论。',requiredPaths:['设计/交付'],intervalMinutes:1440});
 source.project.aiRules=rules;
 const repo=repository(source);
 const session={localRepository:repo,activeLocalProjectId:source.project.id,project:source.project,
  isShared:false,writable:true,pending:[],status:'local',async flushLocalWrites(){},
  enter(result){this.project=result.project;this.room={projectId:result.project.id,token:result.token};this.isShared=true;},
  async openLocalProject(id){this.project=(await repo.read(id)).project;this.isShared=false;}};
 const fields={name:'参考设计',nickname:'迁移测试',password:'secret123'};
 const server=await migrateLocalToServer({session,fields,transport:transport(origin),fetchImpl});
 assert.deepEqual(server.project.aiRules,rules);
 assert.equal(await readFile(path.join(dataDir,'projects',server.project.id,'AI_RULES.json'),'utf8'),aiRulesFileText(rules));
 const zip=await openPortableZip(await projectTransfer.fetchServerBackup(session.room,{fetchImpl}));
 assert.equal(await (await zip.read('AI_RULES.json')).text(),aiRulesFileText(rules));
 const exportBundle=repo.exportBundle;
 repo.exportBundle=async id=>{const value=await exportBundle(id);delete value.project.aiRules;return value;};
 await assert.rejects(migrateServerToLocal({session,fetchImpl}),/目标本地工程校验失败/);
 repo.exportBundle=exportBundle;
 const local=await migrateServerToLocal({session,fetchImpl});
 assert.deepEqual(local.project.aiRules,rules);
});

test('full ZIP keeps archived text, original assets and shared workbook links restorable',async()=>{
 const source=await bundle(),original=source.project.pages[0];
 const pageId=original.id;
 source.project=applyOperations(source.project,[{kind:'page:store',pageId}]);
 assert.throws(()=>applyOperations(source.project,[{kind:'resource:remove',resourceId:'r_budget'}]),/引用/);
 const {blob}=await prepareLocalBackup(source);
 const restored=await readProjectBackup(blob);
 assert.equal(restored.project.pages[0].blocks.length,0);
 assert.ok(restored.project.pages[0].vault);
 const opened=applyOperations(restored.project,[{kind:'page:unstore',pageId}]);
 assert.deepEqual(opened.pages[0],original);
 assert.ok(restored.assets.some(asset=>asset.id===aid));
});
