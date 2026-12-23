import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createApp} from '../server/app.js';
import {createResource,resourceReferenceBlock,resourceToBlock} from '../public/core/resources.js';
import {createPage} from '../public/core/wiki.js';
import {getAutomationSchema,getOpenAPI} from '../server/automation-api.js';
import {compileAction} from '../public/automation-actions.js';

async function harness(t){
 const dataDir=await mkdtemp(path.join(tmpdir(),'wenshu-shared-resources-'));
 const app=await createApp({dataDir});t.after(async()=>{await app.close();await rm(dataDir,{recursive:true,force:true});});
 const origin=`http://127.0.0.1:${app.port}`;
 const request=async(route,{body,token,compact,method=body===undefined?'GET':'POST'}={})=>{
  const response=await fetch(origin+route,{method,headers:{...(body!==undefined?{'Content-Type':'application/json'}:{}),...(token?{Authorization:`Bearer ${token}`}:{}),...(compact?{'X-WenShu-Project-Encoding':'compact'}:{})},...(body!==undefined?{body:JSON.stringify(body)}:{})});
  return {status:response.status,data:await response.json()};
 };
 const resource=createResource('spreadsheet',{id:'table',name:'独立预算'});resource.workbook.sheets[0].cells.A1={value:17};
 const created=await request('/api/projects',{body:{name:'共享资料',password:'editor-secret',readerPassword:'reader-secret',nickname:'编辑者',resources:[resource],pages:[createPage('引用页面',{id:'page',blocks:[resourceToBlock(resource,{id:'block'})]})]}});
 assert.equal(created.status,201,JSON.stringify(created.data));
 const session=created.data,base=`/api/v1/projects/${session.project.id}`;
 const joined=await request(`${base}/join`,{body:{password:'reader-secret',nickname:'读者',role:'reader'}});assert.equal(joined.status,200);
 return {session,resource,reader:joined.data,base,request,api:(route,options={})=>request(base+route,{token:session.token,...options})};
}

test('resource types and native/action contracts are discoverable through schema and OpenAPI',()=>{
 const schema=getAutomationSchema(),spec=getOpenAPI(),operations=schema.$defs.Operation.oneOf;
 assert.ok(schema.$defs.Resource);assert.ok(schema.$defs.Project.properties.resources);assert.ok(schema.$defs.CreateProjectRequest.properties.resources);
 assert.ok(schema.$defs.Block.properties.resourceId);
 for(const kind of ['resource:add','resource:update','resource:remove'])assert.ok(operations.some(operation=>operation.properties.kind.const===kind),kind);
 assert.ok(spec.paths['/api/v1/projects/{projectId}/resources']);assert.ok(spec.paths['/api/v1/projects/{projectId}/resources/{resourceId}']);
});

test('a large compact project can save while small legacy page reads remain available',async t=>{
 const h=await harness(t);
 const first=createResource('webgl',{id:'code',name:'共享预览',content:'x'.repeat(90000)});
 const pages=[createPage('小页面',{id:'small'}),...Array.from({length:4},(_,index)=>
   createPage('引用页面',{id:`large_${index}`,blocks:Array.from({length:30},(_,n)=>resourceReferenceBlock(first,{id:`block_${n}`}))}))];
 const created=await h.request('/api/projects',{compact:true,body:{name:'紧凑工程',password:'editor-secret',resources:[first],pages}});
 assert.equal(created.status,201,JSON.stringify(created.data).slice(0,500));
 const {project,token}=created.data, path=`/api/v1/projects/${project.id}`;
 assert.equal('content' in project.pages[1].blocks[0],false);
 assert.equal((await h.request(path,{token})).data.code,'UPGRADE_REQUIRED');
 assert.equal((await h.request(path+'/pages/small',{token})).status,200);
 assert.equal((await h.request(path+'/pages/large_0/blocks/block_0',{token})).data.block.content.length,90000);
 const refused=await h.request(path+'/operations',{token,body:{requestId:'legacy_request',expectedRevision:0,ops:[{kind:'project:rename',name:'旧客户端'}]}});
 assert.equal(refused.data.code,'UPGRADE_REQUIRED');
 const updated=await h.request(path+'/operations',{token,compact:true,body:{requestId:'compact_request',expectedRevision:0,ops:[{kind:'project:rename',name:'紧凑保存'}]}});
 assert.equal(updated.status,200,JSON.stringify(updated.data).slice(0,500));
 assert.equal(updated.data.revision,1);
 assert.equal(updated.data.project.pages[1].blocks[0].resourceId,'code');
});
test('server creation preserves independent resources; reader can inspect/evaluate but cannot mutate them',async t=>{
 const h=await harness(t);assert.deepEqual(h.session.project.resources,[h.resource]);
 const read=await h.api('/resources/table',{token:h.reader.token});assert.equal(read.status,200,JSON.stringify(read.data));assert.equal(read.data.resource.name,'独立预算');
 const evaluated=await h.api('/spreadsheets/evaluate',{token:h.reader.token,body:{resourceId:'table',cells:['A1']}});assert.equal(evaluated.status,200,JSON.stringify(evaluated.data));assert.equal(evaluated.data.cells[0].value,17);
 const denied=await h.api('/operations',{token:h.reader.token,body:{requestId:'reader_change',expectedRevision:0,ops:[{kind:'resource:update',resourceId:'table',patch:{name:'不允许'},expected:{name:'独立预算'}}]}});
 assert.equal(denied.status,403);assert.equal((await h.api('')).data.project.revision,0);
});
test('standalone spreadsheet actions and stale embedded writes share the atomic server queue',async t=>{
 const h=await harness(t),changed=await h.api('/actions',{body:{requestId:'canonical_edit',expectedRevision:0,action:'spreadsheet.edit',args:{resourceId:'table',edit:{kind:'cells',cells:[{address:'A1',input:'42'}]}}}});
 assert.equal(changed.status,200,JSON.stringify(changed.data));assert.equal(changed.data.project.resources[0].workbook.sheets[0].cells.A1.value,42);
 assert.equal(changed.data.project.pages[0].blocks[0].workbook.sheets[0].cells.A1.value,42);
 const stale=await h.api('/operations',{body:{requestId:'stale_reference',expectedRevision:1,ops:[{kind:'block:update',pageId:'page',id:'block',patch:{workbook:h.resource.workbook},expected:{workbook:h.resource.workbook}}]}});
 assert.equal(stale.status,409);assert.equal((await h.api('')).data.project.resources[0].workbook.sheets[0].cells.A1.value,42);
 const invalid=await h.request('/api/projects',{body:{name:'无效引用',password:'editor-secret',resources:[],pages:h.session.project.pages}});assert.equal(invalid.status,400);
});
test('high-level resource actions compile guarded canonical operations and retain legacy target forms',async t=>{
 const h=await harness(t),project=h.session.project;
 const created=compileAction(project,'resource.create',{type:'webgl',name:'程序',content:'const t=1;',language:'javascript'});
 assert.equal(created.ops[0].kind,'resource:add');assert.equal(created.result.resourceId,created.ops[0].resource.id);
 const update=compileAction(project,'resource.update',{resourceId:'table',patch:{name:'预算更新'}});assert.deepEqual(update.ops[0].expected,{name:'独立预算'});
 const old=compileAction(project,'spreadsheet.edit',{pageId:'page',blockId:'block',edit:{kind:'cells',cells:[{address:'A1',input:'20'}]}});assert.equal(old.ops[0].kind,'block:update');assert.equal(old.ops[0].expected.resourceId,'table');
 const blockUpdate=compileAction(project,'block.update',{pageId:'page',blockId:'block',patch:{workbook:h.resource.workbook}});assert.equal(blockUpdate.ops[0].expected.resourceId,'table');
});
test('native resource add/update/remove execute over HTTP and a protected deletion rolls the entire batch back',async t=>{
 const h=await harness(t),resource=createResource('webgl',{id:'script',name:'独立代码',content:'const answer=42;'});
 const send=(requestId,expectedRevision,ops)=>h.api('/operations',{body:{requestId,expectedRevision,ops}});
 const added=await send('add_resource',0,[{kind:'resource:add',resource}]);assert.equal(added.status,200,JSON.stringify(added.data));assert.equal(added.data.project.resources.length,2);
 const updated=await send('update_resource',1,[{kind:'resource:update',resourceId:'script',patch:{name:'修改标题'},expected:{name:'独立代码'}}]);assert.equal(updated.status,200,JSON.stringify(updated.data));assert.equal(updated.data.project.resources.find(item=>item.id==='script').name,'修改标题');
 const removed=await send('remove_resource',2,[{kind:'resource:remove',resourceId:'script',expected:{name:'修改标题'}}]);assert.equal(removed.status,200,JSON.stringify(removed.data));assert.equal(removed.data.project.resources.length,1);
 const refused=await send('protected_delete',3,[{kind:'resource:add',resource},{kind:'resource:remove',resourceId:'table'}]);assert.equal(refused.status,400);assert.match(refused.data.message,/引用/);
 const current=(await h.api('')).data.project;assert.equal(current.revision,3);assert.equal(current.resources.length,1);
});

test('Markdown file page and link commit atomically, respect read-only access and survive a repeat import',async t=>{
 const h=await harness(t);
 const args={source:'# 阅读规范\n\n有效正文',filename:'规范.md',asResource:true,targetPageId:'page'};
 const body={action:'import.markdown',args,expectedRevision:0,requestId:'markdown_library'};
 const denied=await h.api('/actions',{token:h.reader.token,body});
 assert.equal(denied.status,403);
 const created=await h.api('/actions',{body});
 assert.equal(created.status,200,JSON.stringify(created.data).slice(0,600));
 const file=created.data.project.pages.find(p=>p.markdownFile);
 assert.equal(file.markdownFile.name,'规范.md');
 assert.equal(file.updatedBy,'编辑者');
 const links=created.data.project.pages[0].blocks.filter(b=>b.type==='pageLink');
 assert.deepEqual(links.map(b=>b.pageId),[file.id]);
 const viewer=await h.api('/pages/'+file.id,{token:h.reader.token});
 assert.equal(viewer.data.page.title,'阅读规范');
 const again=await h.api('/actions',{body:{...body,requestId:'markdown_again',expectedRevision:1}});
 assert.equal(again.status,200);
 assert.equal(again.data.project.pages.filter(p=>p.markdownFile).length,1);
 assert.deepEqual(again.data.project.pages[0].blocks.filter(b=>b.type==='pageLink').map(b=>b.pageId),[file.id,file.id]);
 const conflict=await h.api('/actions',{body:{...body,args:{...args,source:'另一份'},requestId:'markdown_collision',expectedRevision:2}});
 assert.ok(conflict.status>=400);assert.equal(conflict.data.code,'EXISTING_TARGET');
 assert.equal((await h.api('/pages')).data.pages.filter(p=>p.markdownFile).length,1);
});

test('batch Markdown references follow their anchor and a repeated library-only import keeps the revision',async t=>{
 const h=await harness(t);
 const files=[{name:'步骤.md',text:'# 步骤\n\n先检查'},{name:'验收.md',text:'# 验收\n\n再验收'}];
 const submit=(requestId,expectedRevision,args)=>h.api('/actions',{body:{
  action:'import.markdown',args:{asResource:true,files,...args},requestId,expectedRevision,
 }});
 const initial=await submit('batch',0,{targetPageId:'page',afterId:'block'});
 assert.equal(initial.status,200);
 const {pageIds,blockIds,createdPageIds}=initial.data.result;
 assert.deepEqual(createdPageIds,pageIds);
 assert.equal(pageIds.length,2);
 const repeat=await submit('same_files',1,{});
 assert.equal(repeat.status,200);
 assert.equal(repeat.data.applied,false);
 assert.equal(repeat.data.revision,1);
 assert.deepEqual(repeat.data.result.pageIds,pageIds);
 assert.deepEqual(repeat.data.result.createdPageIds,[]);
 assert.deepEqual(repeat.data.result.blockIds,[]);
 const placed=await submit('place',1,{targetPageId:'page',afterId:'block',files:files.slice().reverse()});
 assert.equal(placed.status,200);
 const blocks=placed.data.project.pages.find(p=>p.id==='page').blocks;
 assert.deepEqual(blocks.map(b=>b.id),['block',...placed.data.result.blockIds,...blockIds]);
 assert.deepEqual(blocks.slice(1).map(b=>b.pageId),[...pageIds.slice().reverse(),...pageIds]);
 assert.equal(placed.data.project.pages.length,3);
});
