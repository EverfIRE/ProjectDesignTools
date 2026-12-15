import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp} from '../server/app.js';
import {getActionCatalog} from '../server/automation-actions.js';
import {createWorkbook} from '../public/core/spreadsheet.js';
import {addSheet} from '../public/core/spreadsheet-edit.js';
import {workbookToNative,nativeToWorkbook} from '../public/core/spreadsheet-adapter.js';
import {editWorkbook} from '../public/core/rich-operations.js';

const source={sheetId:'sheet1',range:'A1:B3'};
const view={id:'sales',title:'销售额',type:'bar',source,options:{categoryColumn:0,seriesColumns:[1]}};
const floating={id:'widget',sheetId:'sheet1',viewId:'sales',x:30,y:40,width:380,height:260};
const smartTable={id:'data',title:'销售明细',source,fields:[
  {id:'name',type:'text',title:'姓名',column:0},
  {id:'amount',type:'number',title:'金额',column:1},
]};
const range={startRow:0,endRow:0,startColumn:0,endColumn:0};

test('sheet.add creates an addressable blank sheet without flattening the previous native snapshot',()=>{
 const snapshot=workbookToNative(createWorkbook());
 snapshot.resources=[{name:'plugin',data:'{"keep":1}'}];
 snapshot.sheets.sheet1.cellData={
  0:{0:{f:'=SHEETS()',v:1}},
  1:{0:{p:{body:{dataStream:'标题\r\n',textRuns:[{st:0,ed:2,ts:{bl:1}}]}}}},
 };
 const source=nativeToWorkbook(snapshot,'sheet1');
 const added=editWorkbook(source,{kind:'sheet.add',sheetId:'plan',name:'计划'});
 assert.deepEqual(added.native.snapshot.sheetOrder,['sheet1','plan']);
 assert.equal(added.activeSheet,'plan');
 assert.deepEqual(added.native.snapshot.resources,snapshot.resources);
 assert.deepEqual(added.native.snapshot.sheets.sheet1.cellData[1],snapshot.sheets.sheet1.cellData[1]);
 assert.deepEqual(added.sheets[0].cells.A1,{value:null,formula:'=SHEETS()'});
 const changed=editWorkbook(added,{kind:'cells',sheetId:'plan',cells:[{address:'A1',input:'已确认'}]});
 assert.equal(changed.native.snapshot.sheets.plan.cellData[0][0].v,'已确认');
 assert.deepEqual(source.native.snapshot,snapshot);
 for(const sheetId of ['plan','__proto__','constructor'])assert.throws(()=>editWorkbook(added,{kind:'sheet.add',sheetId}));
});

test('view and floating changes retain native sheets and imported files, validate new references and never drop cell data',()=>{
 const book=addSheet(createWorkbook());
 book.sheets[0].cells.A1={value:'客户'};
 const original=nativeToWorkbook(workbookToNative(book),'sheet2');
 original.sourceFile={name:'明细.xlsx',encoding:'base64',data:'AA=='};
 let workbook=editWorkbook(original,{kind:'sheet.activate',sheetId:'sheet1'});
 assert.equal(workbook.activeSheet,'sheet1');
 const edit=op=>workbook=editWorkbook(workbook,op);
 edit({kind:'smartTable.upsert',smartTable});
 edit({kind:'smartTable.upsert',smartTable:{...smartTable,title:'年度汇总'}});
 edit({kind:'view.upsert',view:{...view,type:'grid',options:{smartTableId:'data'}}});
 edit({kind:'floating.upsert',floating});
 edit({kind:'floating.upsert',floating:{...floating,x:80}});
 assert.deepEqual(workbook.extensions.floating,[{...floating,x:80}]);
 assert.equal(workbook.extensions.smartTables.length,1);
 assert.equal(workbook.extensions.smartTables[0].title,'年度汇总');
 edit({kind:'floating.remove',floatingId:'widget'});
 assert.deepEqual(workbook.extensions.floating,[]);
 edit({kind:'floating.upsert',floating});
 edit({kind:'view.remove',viewId:'sales'});
 assert.deepEqual(workbook.extensions.floating,[]);
 assert.deepEqual(workbook.extensions.views,[]);
 edit({kind:'smartTable.remove',smartTableId:'data'});
 assert.deepEqual(workbook.extensions.smartTables,[]);
 assert.deepEqual(workbook.native,original.native);
 assert.deepEqual(workbook.sourceFile,original.sourceFile);
 assert.equal(workbook.sheets[0].cells.A1.value,'客户');
 assert.equal(original.extensions,undefined);
 assert.throws(()=>edit({kind:'sheet.activate',sheetId:'missing'}),/工作表不存在/);
 assert.throws(()=>edit({kind:'view.upsert',view:{...view,source:{...source,range:'A1:B500'}}}),/范围/);
 assert.throws(()=>edit({kind:'view.upsert',view:{...view,type:'grid',options:{smartTableId:'missing'}}}));
 assert.throws(()=>edit({kind:'floating.upsert',floating}),/视图不存在/);
 assert.throws(()=>edit({kind:'floating.upsert',floating:{...floating,resourceId:'unknown'}}),/视图不存在/);
});

test('server actions discover, preview and atomically save workbook charts and smart record styles, links and calendar',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'table-automation-'));
 const app=await createApp({dataDir:dir});
 t.after(async()=>{await app.close();await rm(dir,{recursive:true,force:true});});
 const origin='http://127.0.0.1:'+app.port;
 async function request(path,token,body,status=200){
  const response=await fetch(origin+path,{method:body?'POST':'GET',headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},body:JSON.stringify(body)});
  const result=await response.json();
  assert.equal(response.status,status,JSON.stringify(result).slice(0,320));
  return result;
 }
 const owner=await request('/api/projects',null,{name:'资料编辑',nickname:'文昊',password:'editor-test',readerPassword:'reader-test'},201);
 const root='/api/v1/projects/'+owner.project.id;
 const reader=await request(root+'/join',null,{nickname:'读者',role:'reader',password:'reader-test'});
 const post=(body,status=200,user=owner)=>request(root+'/actions',user.token,body,status);
 const read=async()=> (await request(root,reader.token)).project;
 const book={resourceId:'book'};
 const edit=(edit,target=book)=>({action:'spreadsheet.edit',args:{...target,edit}});
 const calendar={statutoryHolidays:false,weekendDays:[0,6],workdays:[],restDays:['2027-01-02']};
 const tableId='tasks';
 const operations=[
  {type:'table:add',table:{id:'clients',title:'客户',fields:[{id:'name',title:'姓名',type:'text'}]}},
  {type:'record:add',tableId:'clients',record:{id:'business',values:{name:'公司'}}},
  {type:'field:add',tableId,field:{id:'client',title:'客户',type:'recordLink',recordLinkSettings:{tableId:'clients',multiple:true}}},
  {type:'record:pasteLinks',tableId,fieldId:'client',records:[{recordId:'r1',links:['business']}]},
  {type:'record:style',tableId,recordIds:['r1'],styles:[{fieldId:'title',textColor:'#AABBCC',fillColor:'#112233'}]},
  {type:'record:style',tableId,recordIds:['r1'],styles:[{fieldId:'title',fillColor:null}]},
  {type:'table:activate',tableId},
  {type:'workdayCalendar:update',calendar},
  {type:'formulaDashboards:update',formulaDashboards:[{title:'进度',afterTableId:tableId}]},
 ];
 const steps=[
  {action:'resource.create',args:{id:book.resourceId,type:'spreadsheet',name:'销售记录'}},
  {action:'page.create',args:{id:'sales_page',title:'销售记录',kind:'spreadsheet',...book}},
  edit({kind:'cells',cells:[{address:'A1',input:'姓名'},{address:'B1',input:'金额'},{address:'B2',input:'200'}]}),
  edit({kind:'format',range,patch:{textColor:'#012345',bold:true}}),
  edit({kind:'format',range,patch:{textColor:null}}),
  edit({kind:'view.upsert',view},{pageId:'sales_page'}),
  edit({kind:'floating.upsert',floating}),
  {action:'smartTable.create',args:{id:'todos',name:'任务清单',tableId,fields:[{id:'title',type:'text',title:'任务'}],records:[{id:'r1',values:{title:'检查'}}]}},
  {action:'smartTable.edit',args:{resourceId:'todos',operations}},
 ];
 const catalog=getActionCatalog();
 const sheetKinds=catalog.find(item=>item.name==='spreadsheet.edit').parameters.properties.edit.anyOf;
 for(const name of ['sheet.activate','view.upsert','view.remove','floating.upsert','floating.remove','smartTable.upsert','smartTable.remove'])
  assert.ok(sheetKinds.some(item=>item.properties.kind.const===name));
 const smartKinds=catalog.find(item=>item.name==='smartTable.edit').parameters.properties.operations.items.properties.type.enum;
 for(const op of operations)assert.ok(smartKinds.includes(op.type));
 const payload={requestId:'create_tables',action:'project.batch',expectedRevision:0,args:{steps}};
 await post(payload,403,reader);
 const dry=await post({...payload,dryRun:true});
 assert.equal(dry.applied,false);assert.equal((await read()).revision,0);
 const saved=await post(payload);
 assert.equal(saved.revision,1);
 assert.equal(saved.result.steps[5].result.viewId,'sales');
 assert.equal(saved.result.steps[6].result.floatingId,'widget');
 assert.equal(saved.result.steps[8].result.tableId,tableId);
 assert.equal((await post(payload)).deduplicated,true);
 await post({...payload,requestId:'stale_tables'},409);
 const after=await read(),workbook=after.resources.find(item=>item.id==='book').workbook;
 assert.deepEqual(workbook.extensions.views,[view]);
 assert.deepEqual(workbook.extensions.floating,[floating]);
 assert.deepEqual(workbook.sheets[0].cells.A1.style,{bold:true});
 const smart=after.resources.find(item=>item.id==='todos').smartTable;
 assert.equal(smart.activeTableId,tableId);
 assert.deepEqual(smart.workdayCalendar,calendar);
 assert.deepEqual(smart.formulaDashboards,[{title:'进度',afterTableId:tableId}]);
 const row=smart.tables[0].records[0];
 assert.deepEqual(row.cellStyles,{title:{textColor:'#aabbcc'}});
 assert.deepEqual(row.values.client,['business']);
 const invalid={...payload,requestId:'rollback_tables',expectedRevision:1,args:{steps:[
  edit({kind:'view.remove',viewId:'sales'}),
  {action:'smartTable.edit',args:{resourceId:'todos',operations:[{type:'record:style',tableId,recordIds:['r1'],styles:[{fieldId:'unknown',fillColor:'#123456'}]}]}},
 ]}};
 await post(invalid,400);
 assert.deepEqual(await read(),after);
});
