import test from 'node:test';
import assert from 'node:assert/strict';
import * as echarts from 'echarts';
import { createWorkbook, normalizeWorkbook } from '../public/core/spreadsheet.js';
import { workbookToNative, nativeToWorkbook } from '../public/core/spreadsheet-adapter.js';
import { setCellInputs } from '../public/core/spreadsheet-edit.js';
import { upsertSpreadsheetView, removeSpreadsheetView, upsertFloatingView, parseViewRange, normalizeSpreadsheetViews, normalizeFloatingViews } from '../public/core/spreadsheet-views.js';
import { readSpreadsheetView, spreadsheetMetric } from '../public/core/spreadsheet-view-data.js';
import { spreadsheetChartOptions } from '../public/core/spreadsheet-chart-options.js';
import { createSpreadsheetSession } from '../public/spreadsheet-session.js';
import { renderSpreadsheetViewBody } from '../public/spreadsheet-data-view.js';
import { floatingGeometry, floatingGesture } from '../public/spreadsheet-floating.js';
import { createResource, resourceReferenceBlock } from '../public/core/resources.js';
import { createPage } from '../public/core/wiki.js';
import { emptyGraph } from '../public/core/graph.js';
import { validateProject, applyOperations } from '../public/core/operations.js';
import { compileAction } from '../server/automation-actions.js';
import { prepareProjectImport } from '../public/wiki-import.js';

function workbook(){const w=createWorkbook();w.sheets[0].cells={A1:{value:'月份'},B1:{value:'收入'},C1:{value:'利润'},A2:{value:'一月'},B2:{value:12},C2:{value:null,formula:'=B2/2'},A3:{value:'二月'},B3:{value:0},C3:{value:null,formula:'=B3/2'},A4:{value:'三月'},B4:{value:24},C4:{value:null,formula:'=B4/2'}};return w;}
function definition(type='bar',patch={}){return {id:'view_a',title:'月度分析',type,source:{sheetId:'sheet1',range:'A1:C4'},options:{},...patch};}

test('view definitions and floats survive native capture, canonical edits and JSON without altering native cells',()=>{
 let w=upsertSpreadsheetView(workbook(),definition());w=upsertFloatingView(w,{id:'float_a',sheetId:'sheet1',viewId:'view_a',x:120,y:60,width:520,height:330});
 const original=structuredClone(w),snapshot=workbookToNative(w),native=nativeToWorkbook(snapshot,'sheet1',w);
 assert.deepEqual(native.extensions,w.extensions);assert.deepEqual(normalizeWorkbook(JSON.parse(JSON.stringify(native))),native);assert.deepEqual(workbookToNative(native),snapshot);
 const edited=setCellInputs(native,'sheet1',[['B2','20']]);assert.equal(edited.sheets[0].cells.B2.value,20);assert.deepEqual(edited.extensions,w.extensions);assert.deepEqual(w,original);
});
test('view inputs reject malformed ranges, duplicate identities, oversized lists and unsafe metadata',()=>{
 for(const range of ['A0','A5001','CW1','D3:A1','A1:B2:C3','<script>'])assert.throws(()=>parseViewRange(range));
 assert.throws(()=>normalizeSpreadsheetViews([definition(),definition()]),/重复/);
 assert.throws(()=>normalizeSpreadsheetViews([definition('javascript')]),/类型/);
 assert.throws(()=>normalizeSpreadsheetViews([definition('bar',{options:{color:'url(x)'}})]),/颜色/);
 assert.throws(()=>normalizeSpreadsheetViews([definition('bar',{options:JSON.parse('{"__proto__":{}}')})]),/对象/);
 assert.throws(()=>normalizeFloatingViews([{id:'f',viewId:'view_a',sheetId:'sheet1',x:-1,y:0,width:300,height:200}]),/整数/);
 assert.throws(()=>normalizeFloatingViews([{id:'f',viewId:'view_a',sheetId:'sheet1',x:0,y:0,width:Infinity,height:200}]),/整数/);
 assert.deepEqual(parseViewRange('$A$1:$CV$5000'),{startRow:0,startColumn:0,endRow:4999,endColumn:99});
});
test('range views calculate legacy formulas, preserve zero values, and report truncation and missing sources',()=>{
 const w=upsertSpreadsheetView(workbook(),definition());const data=readSpreadsheetView(w,'view_a');assert.deepEqual(data.rows.map(row=>row.values[2]),[6,0,12]);assert.equal(data.warnings.length,0);
 const small=readSpreadsheetView(w,definition('table',{options:{maxRows:2}}));assert.equal(small.truncated,true);assert.equal(small.totalRows,3);
 assert.match(readSpreadsheetView(w,'missing').error,/不存在/);assert.match(readSpreadsheetView(w,definition('bar',{source:{sheetId:'gone',range:'A1:C4'}})).error,/工作表已不存在/);
 assert.match(readSpreadsheetView(w,definition('bar',{source:{sheetId:'sheet1',range:'A1:Z70'}})).error,/超出/);
});
test('metrics distinguish counts, sums, averages and real empty values',()=>{
 const w=workbook();for(const [aggregate,expected] of [['sum',36],['average',12],['count',3],['min',0],['max',24],['first',12],['last',24]])assert.equal(spreadsheetMetric(readSpreadsheetView(w,definition('metric',{options:{aggregate}}))),expected);
 assert.equal(spreadsheetMetric(readSpreadsheetView(w,definition('metric',{source:{sheetId:'sheet1',range:'J1:K3'}}))),null);
});
for(const type of ['bar','horizontalBar','stackedBar','line','area','pie','donut','scatter','radar','heatmap'])test(`actual ECharts SVG renderer renders ${type} without script injection or NaN`,()=>{
 const w=workbook();if(type==='scatter'){w.sheets[0].cells.A2.value=1;w.sheets[0].cells.A3.value=2;w.sheets[0].cells.A4.value=3;}
 if(type==='radar'){w.sheets[0].cells.D1={value:'预算'};w.sheets[0].cells.D2={value:30};w.sheets[0].cells.D3={value:10};w.sheets[0].cells.D4={value:40};}
 const {option,error}=spreadsheetChartOptions(w,definition(type,{title:'<img src=x onerror=alert(1)>',...(type==='radar'?{source:{sheetId:'sheet1',range:'A1:D4'}}:{})}));assert.equal(error,undefined);assert.equal(option.tooltip.renderMode,'richText');
 const chart=echarts.init(null,null,{renderer:'svg',ssr:true,width:640,height:360});try{chart.setOption(option);const svg=chart.renderToSVGString();assert.ok(svg.startsWith('<svg'));assert.doesNotMatch(svg,/<script|<img|NaN/);assert.ok(svg.length>1000);}finally{chart.dispose();}
});
test('HTML table and metric values escape user content',()=>{
 let w=workbook();w.sheets[0].cells.A2.value='<img src=x onerror=alert(1)>';w=upsertSpreadsheetView(w,definition('table'));const html=renderSpreadsheetViewBody(w,'view_a');assert.match(html,/&lt;img/);assert.doesNotMatch(html,/<img/);
 w=upsertSpreadsheetView(w,definition('metric',{options:{valueColumn:0,aggregate:'first',unit:'<script>'}}));const metric=renderSpreadsheetViewBody(w,'view_a');assert.doesNotMatch(metric,/<img|<script/);
});
test('removing one view leaves cell data, foreign floats and other definitions intact',()=>{
 let w=upsertSpreadsheetView(workbook(),definition());w=upsertSpreadsheetView(w,definition('line',{id:'view_b'}));
 for(const [id,resourceId]of[['same',''],['foreign','resource_b']])w=upsertFloatingView(w,{id,sheetId:'sheet1',viewId:'view_a',...(resourceId?{resourceId}:{}),x:0,y:0,width:400,height:240});
 const before=structuredClone(w.sheets),next=removeSpreadsheetView(w,'view_a');assert.deepEqual(next.sheets,before);assert.deepEqual(next.extensions.views.map(v=>v.id),['view_b']);assert.deepEqual(next.extensions.floating.map(v=>v.id),['foreign']);
});
test('floating geometry follows scrolling and zoom; moving and resizing stays bounded',()=>{
 const item={id:'f',sheetId:'sheet1',viewId:'view_a',x:100,y:80,width:400,height:300};assert.deepEqual(floatingGeometry(item,{offsetX:-50,offsetY:-20,scale:2}),{left:150,top:140,width:400,height:300,scale:2});
 assert.equal(floatingGesture(item,{dx:20,scale:2}).x,110);assert.equal(floatingGesture(item,{dy:-1000}).y,0);assert.equal(floatingGesture(item,{dx:-1000,resize:true}).width,180);assert.equal(floatingGesture(item,{dy:5000,resize:true}).height,1600);assert.deepEqual(item,{id:'f',sheetId:'sheet1',viewId:'view_a',x:100,y:80,width:400,height:300});
});
test('session view changes are dirty, preserve native capture and obey permission/expected guards',async()=>{
 const w=workbook(),snapshot=workbookToNative(w);const engine={subscribe:()=>()=>{},setEditable(){},setLocked(){},setBusy(){},commitEditing:async()=>{},waitForCalculation:async()=>{},snapshot:()=>snapshot,activeSheet:()=> 'sheet1',dispose(){}};
 const session=createSpreadsheetSession({workbook:w,engine});const next=upsertSpreadsheetView(w,definition());await session.updateExtensions(next.extensions,null);assert.equal(session.isDirty(),true);
 const captured=await session.flush();assert.equal(captured.extensions.views[0].id,'view_a');await assert.rejects(session.updateExtensions(next.extensions,null),/已改变/);
 await session.save(async value=>assert.deepEqual(value.extensions,next.extensions));assert.equal(session.isDirty(),false);
 session.setEditable(false);await assert.rejects(session.updateExtensions(next.extensions),/只读/);session.dispose();await assert.rejects(session.updateExtensions(next.extensions),/已关闭/);
});
test('page block viewId uses ordinary actions and imported foreign floating references remap to new resources',()=>{
 const date='2026-11-06T00:00:00.000Z';let a=upsertSpreadsheetView(workbook(),definition());a=upsertFloatingView(a,{id:'floating_b',sheetId:'sheet1',viewId:'view_a',resourceId:'resource_b',x:1,y:2,width:400,height:240});
 const resources=[createResource('spreadsheet',{id:'resource_a',name:'主表',workbook:a}),createResource('spreadsheet',{id:'resource_b',name:'来源表',workbook:upsertSpreadsheetView(workbook(),definition())})];
 const page=createPage('说明',{id:'page_a',blocks:[resourceReferenceBlock(resources[0],{id:'block_a',viewId:'view_a'})]});const project=validateProject({id:'PVIEWS',name:'视图',revision:0,createdAt:date,updatedAt:date,documents:[{id:'doc_a',name:'画布',mode:'graph',source:'',graph:emptyGraph()}],resources,pages:[page]});
 const action=compileAction(project,'block.update',{pageId:'page_a',blockId:'block_a',patch:{viewId:''}});const updated=applyOperations(project,action.ops);assert.equal(updated.pages[0].blocks[0].viewId,'');
 const target=validateProject({...project,id:'PTARGET',resources:[],pages:[]});const imported=prepareProjectImport(project,target),source=imported.resources.find(r=>r.name==='来源表'),main=imported.resources.find(r=>r.name==='主表');assert.notEqual(source.id,'resource_b');assert.equal(main.workbook.extensions.floating[0].resourceId,source.id);assert.equal(imported.pages[0].blocks[0].viewId,'view_a');
});
