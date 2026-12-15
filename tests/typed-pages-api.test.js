import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createApp} from '../server/app.js';
import {createResource} from '../public/core/resources.js';
import {createPage,createBlock} from '../public/core/wiki.js';
import {getAutomationSchema} from '../server/automation-api.js';
import {compileAction,getActionCatalog} from '../public/automation-actions.js';
import {applyOperations} from '../public/core/operations.js';
import {pageToMarkdown} from '../public/wiki-render.js';

async function harness(t){
 const dataDir=await mkdtemp(path.join(tmpdir(),'wenshu-typed-pages-'));
 const app=await createApp({dataDir});t.after(async()=>{await app.close();await rm(dataDir,{recursive:true,force:true});});
 const origin=`http://127.0.0.1:${app.port}`;
 const request=async(route,{body,token,method=body===undefined?'GET':'POST'}={})=>{
  const response=await fetch(origin+route,{method,headers:{...(body!==undefined?{'Content-Type':'application/json'}:{}),...(token?{Authorization:`Bearer ${token}`}:{})},...(body!==undefined?{body:JSON.stringify(body)}:{})});
  return {status:response.status,data:await response.json()};
 };
 const resource=createResource('spreadsheet',{id:'table',name:'专用表格'});resource.workbook.sheets[0].cells.A1={value:17};
 const pages=[createPage('表格页',{id:'sheet_page',kind:'spreadsheet',resourceId:'table',blocks:[]}),createPage('普通页',{id:'normal_page',blocks:[createBlock('markdown',{id:'block',span:7,height:321})]})];
 const created=await request('/api/projects',{body:{name:'专用页面',password:'editor-secret',readerPassword:'reader-secret',nickname:'编辑者',resources:[resource],pages}});
 assert.equal(created.status,201,JSON.stringify(created.data));
 const session=created.data,base=`/api/v1/projects/${session.project.id}`;
 const joined=await request(`${base}/join`,{body:{password:'reader-secret',nickname:'读者',role:'reader'}});assert.equal(joined.status,200);
 return {session,resource,reader:joined.data,base,request,api:(route,options={})=>request(base+route,{token:session.token,...options})};
}

test('discoverable schemas include typed pages, full grid widths, instance heights and layout guards',()=>{
 const defs=getAutomationSchema().$defs,create=getActionCatalog().find(item=>item.name==='page.create').parameters;
 assert.deepEqual(defs.Page.properties.kind.enum,['document','spreadsheet','smartTable','board','graph']);
 assert.ok(defs.Page.properties.resourceId);assert.ok(defs.Page.properties.docId);
 assert.deepEqual(create.properties.kind.enum,['document','spreadsheet','smartTable']);
 assert.deepEqual(defs.Edge.properties.lineType.enum,['auto','curve','straight','polyline']);
 for(const properties of [defs.Block.properties,defs.Home.properties.modules.items.properties]){
  assert.deepEqual(properties.span,{type:'integer',minimum:1,maximum:12});
  assert.deepEqual(properties.height.anyOf,[{type:'integer',minimum:32,maximum:2400},{type:'null'}]);
 }
 const update=defs.Operation.oneOf.find(item=>item.properties.kind.const==='block:update');
 assert.ok(update.properties.expectedLayout.items.properties.height);
});

test('typed page actions create canonical sources and Markdown import keeps them atomic',async t=>{
 const h=await harness(t),project=h.session.project;
 for(const kind of ['spreadsheet','smartTable']){
  const compiled=compileAction(project,'page.create',{kind,title:'新页面',id:`new_${kind}`});
  assert.deepEqual(compiled.ops.map(op=>op.kind),['resource:add','page:add']);
  assert.deepEqual(compiled.ops.at(-1).page.blocks,[]);
  const after=applyOperations(project,compiled.ops),page=after.pages.at(-1);
  const imported=compileAction(project,'import.markdown',{source:pageToMarkdown(page,after)});
  assert.deepEqual(imported.ops.map(op=>op.kind),['resource:add','page:add']);
  assert.equal(imported.result.resourceIds.length,1);
 }
 assert.throws(()=>compileAction(project,'page.create',{kind:'graph',title:'移除的页面类型'}));
 const reused=compileAction(project,'page.create',{kind:'spreadsheet',title:'复用表格',resourceId:'table'});
 assert.deepEqual(reused.ops.map(op=>op.kind),['page:add']);
 assert.throws(()=>compileAction(project,'page.create',{kind:'spreadsheet',title:'无效模板',template:'guide'}));
 assert.throws(()=>compileAction(project,'page.create',{kind:'document',title:'无效来源',resourceId:'table'}));
 assert.equal(project.pages.length,2);assert.equal(project.resources.length,1);
});

test('typed spreadsheet reads and layout work for readers; writes require editor and source compare values',async t=>{
 const h=await harness(t),evaluated=await h.api('/spreadsheets/evaluate',{token:h.reader.token,body:{pageId:'sheet_page',cells:['A1']}});
 assert.equal(evaluated.status,200,JSON.stringify(evaluated.data));assert.equal(evaluated.data.cells[0].value,17);
 const layout=await h.api('/layout',{token:h.reader.token});assert.equal(layout.status,200);
 assert.equal(layout.data.pages[0].kind,'spreadsheet');assert.equal(layout.data.pages[0].resourceId,'table');
 assert.equal(layout.data.pages[1].blocks[0].height,321);
 const args={pageId:'sheet_page',edit:{kind:'cells',cells:[{address:'A1',input:'42'}]}};
 const denied=await h.api('/actions',{token:h.reader.token,body:{requestId:'reader_edit',expectedRevision:0,action:'spreadsheet.edit',args}});
 assert.equal(denied.status,403);
 const changed=await h.api('/actions',{body:{requestId:'typed_edit',expectedRevision:0,action:'spreadsheet.edit',args}});
 assert.equal(changed.status,200,JSON.stringify(changed.data));assert.equal(changed.data.project.resources[0].workbook.sheets[0].cells.A1.value,42);
 assert.equal(changed.data.result.resourceId,'table');assert.equal(changed.data.project.pages[0].updatedBy,'编辑者');
 const stale=await h.api('/operations',{body:{requestId:'stale_source',expectedRevision:1,ops:[{kind:'resource:update',resourceId:'table',patch:{workbook:h.resource.workbook},expected:{workbook:h.resource.workbook}}]}});
 assert.equal(stale.status,409);
 for(const body of [{pageId:'normal_page'},{pageId:'sheet_page',resourceId:'table'}])assert.equal((await h.api('/spreadsheets/evaluate',{body})).status,400);
 assert.equal((await h.api('')).data.project.revision,1);
});

test('typed source deletion and invalid final page roll back the complete server mutation',async t=>{
 const h=await harness(t),script=createResource('webgl',{id:'script',name:'脚本',content:'const value=42;'});
 const archived=await h.api('/actions',{body:{requestId:'archive',expectedRevision:0,action:'page.archive',args:{pageId:'sheet_page'}}});assert.equal(archived.status,200);
 for(const [requestId,ops] of [
  ['protected',[{kind:'resource:add',resource:script},{kind:'resource:remove',resourceId:'table'}]],
  ['invalid_final',[{kind:'resource:add',resource:script},{kind:'page:add',page:createPage('失效表格页',{id:'invalid_page',kind:'spreadsheet',resourceId:'script',blocks:[]})}]],
 ]){
  const failed=await h.api('/operations',{body:{requestId,expectedRevision:1,ops}});assert.equal(failed.status,400,JSON.stringify(failed.data));
  const current=(await h.api('')).data.project;assert.equal(current.revision,1);assert.equal(current.resources.length,1);assert.equal(current.pages.length,2);
 }
});

test('resize actions preserve the auto-height compare value and normalize resets',async t=>{
 const h=await harness(t),project=h.session.project;
 const add=compileAction(project,'block.add',{pageId:'normal_page',type:'markdown',id:'auto_block',span:8}),withBlock=applyOperations(project,add.ops);
 const resize=compileAction(withBlock,'block.update',{pageId:'normal_page',blockId:'auto_block',patch:{span:5,height:450}});
 assert.deepEqual(resize.ops[0].expected,{span:8,height:null});
 const resized=applyOperations(withBlock,resize.ops),reset=compileAction(resized,'block.update',{pageId:'normal_page',blockId:'auto_block',patch:{height:null}});
 assert.equal(Object.hasOwn(applyOperations(resized,reset.ops).pages[1].blocks[1],'height'),false);
});
