import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createApp} from '../server/app.js';
import {createResource,resourceToBlock} from '../public/core/resources.js';
import {applySmartDocumentOperations} from '../public/core/smart-document.js';
import {createPage} from '../public/core/wiki.js';
import {getAutomationSchema} from '../server/automation-api.js';

test('smartTable API exposes canonical schemas and preserves reader, CAS and archived-source protections',async t=>{
 const dataDir=await mkdtemp(path.join(tmpdir(),'wenshu-smart-api-')),app=await createApp({dataDir});t.after(async()=>{await app.close();await rm(dataDir,{recursive:true,force:true});});
 const origin=`http://127.0.0.1:${app.port}`;
 const request=async(route,{body,token,method=body===undefined?'GET':'POST'}={})=>{const response=await fetch(origin+route,{method,headers:{...(body!==undefined?{'Content-Type':'application/json'}:{}),...(token?{Authorization:`Bearer ${token}`}:{})},...(body!==undefined?{body:JSON.stringify(body)}:{})});return {status:response.status,data:await response.json()};};
 const resource=createResource('smartTable',{id:'smart',name:'用户自定义表名'}),typed=createPage('智能页',{id:'typed',kind:'smartTable',resourceId:'smart',blocks:[]}),reference=createPage('引用页',{id:'reference',blocks:[resourceToBlock(resource,{id:'embedded'})]});
 const tableId=resource.smartTable.tables[0].id;
 resource.smartTable=applySmartDocumentOperations(resource.smartTable,[
  {type:'field:add',tableId,field:{id:'amount',title:'金额',type:'currency'}},
  {type:'field:add',tableId,field:{id:'date',title:'日期范围测试',type:'date'}},
  {type:'field:add',tableId,field:{id:'clock',title:'时间范围测试',type:'time'}},
  {type:'record:add',tableId,record:{id:'legacy',values:{amount:-2,date:'2026-11-20',clock:'08:45:30'}}},
  {type:'field:update',tableId,fieldId:'amount',patch:{numericRange:{kind:'positive'}}},
  {type:'field:update',tableId,fieldId:'date',patch:{dateRange:{kind:'between',min:'2026-11-23',max:'2026-11-30'}}},
  {type:'field:update',tableId,fieldId:'clock',patch:{timeRange:{kind:'onOrAfter',value:'09:00'}}},
 ]);
 resource.smartTable.tables[0].description='可以搜索的独立资料内容';
 const created=await request('/api/projects',{body:{name:'智能表格API',password:'editor-secret',readerPassword:'reader-secret',nickname:'真实编辑者',resources:[resource],pages:[typed,reference]}});assert.equal(created.status,201,JSON.stringify(created.data));
 const base=`/api/v1/projects/${created.data.project.id}`,api=(route,options={})=>request(base+route,{token:created.data.token,...options});
 const joined=await request(base+'/join',{body:{password:'reader-secret',nickname:'读者',role:'reader'}});assert.equal(joined.status,200);
 const listed=await api('/resources',{token:joined.data.token});assert.equal(listed.data.resources[0].type,'smartTable');assert.deepEqual(listed.data.resources[0].smartTable,resource.smartTable);
 const search=await api('/search?q='+encodeURIComponent('独立资料内容'));assert.ok(search.data.results.some(result=>result.page.id==='typed'));
 const [sourceTable]=resource.smartTable.tables;
 const [sourceView]=sourceTable.views;
 const document=applySmartDocumentOperations(resource.smartTable,[{type:'view:update',tableId,viewId:sourceView.id,patch:{options:{...sourceView.options,
  fieldGroups:[{id:'finance',title:'财务',fieldIds:['amount'],collapsed:true,headerColor:'#F4D96A'}],
 }}}]);
 document.tables[0].title='修改后的表';document.tables[0].fields[0].maxLength=12;
 const body={requestId:'smart_save',expectedRevision:0,ops:[{kind:'resource:update',resourceId:'smart',patch:{smartTable:document},expected:{smartTable:resource.smartTable}}]};
 assert.equal((await api('/operations',{token:joined.data.token,body:{...body,requestId:'reader_save'}})).status,403);
 const saved=await api('/operations',{body});assert.equal(saved.status,200,JSON.stringify(saved.data));assert.equal(saved.data.project.pages[0].updatedBy,'真实编辑者');assert.deepEqual(saved.data.project.pages[1].blocks[0].smartTable,document);
 const outOfRange=structuredClone(document);outOfRange.tables[0].records[0].values.amount=-3;
 const rejected=await api('/operations',{body:{requestId:'out_of_range',expectedRevision:1,ops:[{kind:'resource:update',resourceId:'smart',patch:{smartTable:outOfRange},expected:{smartTable:document}}]}});
 assert.equal(rejected.status,400,JSON.stringify(rejected.data));
 assert.match(JSON.stringify(rejected.data),/大于零/);
 const wrongDate=structuredClone(document);wrongDate.tables[0].records[0].values.date='2026-11-21';
 const dateRejected=await api('/operations',{body:{requestId:'date_out_of_range',expectedRevision:1,ops:[{kind:'resource:update',resourceId:'smart',patch:{smartTable:wrongDate},expected:{smartTable:document}}]}});
 assert.equal(dateRejected.status,400,JSON.stringify(dateRejected.data));
 assert.match(JSON.stringify(dateRejected.data),/日期范围测试.*介于/);
 const wrongTime=structuredClone(document);wrongTime.tables[0].records[0].values.clock='08:59:59';
 const timeRejected=await api('/operations',{body:{requestId:'time_out_of_range',expectedRevision:1,ops:[{kind:'resource:update',resourceId:'smart',patch:{smartTable:wrongTime},expected:{smartTable:document}}]}});
 assert.equal(timeRejected.status,400,JSON.stringify(timeRejected.data));
 assert.match(JSON.stringify(timeRejected.data),/时间范围测试.*不早于/);
 const stale=await api('/operations',{body:{...body,requestId:'stale_save',expectedRevision:1}});assert.equal(stale.status,409);
 const archived=await api('/actions',{body:{requestId:'archive',expectedRevision:1,action:'page.archive',args:{pageId:'typed'}}});assert.equal(archived.status,200);
 const removed=await api('/actions',{body:{requestId:'delete_source',expectedRevision:2,action:'resource.remove',args:{resourceId:'smart'}}});assert.equal(removed.status,400);
 const defs=getAutomationSchema().$defs;assert.ok(defs.Page.properties.kind.enum.includes('smartTable'));assert.ok(defs.Block.properties.smartTable);assert.ok(defs.ResourcePatch.properties.smartTable);
 const limit=defs.ResourcePatch.properties.smartTable.properties.tables.items.properties.fields.items.properties.maxLength;
 assert.ok(limit, 'the published schema describes text limits saved by the editor');
 assert.equal(limit.minimum,1);assert.equal(limit.maximum,32767);
 const groupSchema=defs.ResourcePatch.properties.smartTable.properties.tables.items.properties.views.items.properties.options.properties.fieldGroups.items;
 assert.deepEqual(groupSchema.required,['id','title','fieldIds']);
 assert.equal(groupSchema.properties.collapsed.type,'boolean');
 assert.match('#F4D96A',new RegExp(groupSchema.properties.headerColor.pattern));
});
