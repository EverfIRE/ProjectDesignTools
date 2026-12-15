import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkbook } from '../public/core/spreadsheet.js';
import { workbookToNative, nativeToWorkbook } from '../public/core/spreadsheet-adapter.js';
import { createFormulaEngine, getSpreadsheetPreviewRevision } from '../public/core/spreadsheet-formula.js';
import { mountSpreadsheetCalculation } from '../public/spreadsheet-preview-controller.js';
import { readSpreadsheetView } from '../public/core/spreadsheet-view-data.js';
import { renderSheetTable } from '../public/spreadsheet-view.js';
import { exportSpreadsheet, importSpreadsheet } from '../public/spreadsheet-io.js';

function fixture(cached){const snapshot=workbookToNative(createWorkbook());snapshot.sheets.sheet1.cellData={0:{0:{v:'结果'}},1:{0:{f:'=SUM(2,3)',...(cached===undefined?{}:{v:cached,t:2})}}};return nativeToWorkbook(snapshot,'sheet1');}
test('already-calculated native results render without 未重算 and start no worker',async()=>{
 const workbook=fixture(5);let calls=0;const mount=mountSpreadsheetCalculation(workbook,{calculate:async()=>{calls++;throw new Error('unexpected');}});await mount.ready;
 assert.equal(calls,0);assert.doesNotMatch(renderSheetTable(workbook,workbook.sheets[0]),/未重算|计算中|待检查/);assert.equal(createFormulaEngine(workbook).getCell('sheet1','A2').value,5);mount.destroy();
});
test('ephemeral results refresh grid and chart data without changing the saved workbook',async()=>{
 const workbook=fixture(),before=JSON.stringify(workbook);let refreshed=0;const result={sheet1:{A2:{value:5,calculationState:'calculated'}}};
 const mount=mountSpreadsheetCalculation(workbook,{calculate:async()=>result,onResult:()=>{refreshed++;}});await mount.ready;
 assert.equal(refreshed,1);assert.equal(JSON.stringify(workbook),before);assert.equal(createFormulaEngine(workbook).getCell('sheet1','A2').value,5);assert.ok(getSpreadsheetPreviewRevision(workbook)>0);
 const data=readSpreadsheetView(workbook,{id:'v',title:'指标',type:'metric',source:{sheetId:'sheet1',range:'A1:A2'},options:{valueColumn:0}});assert.equal(data.rows[0].values[0],5);assert.deepEqual(data.warnings,[]);mount.destroy();
});
test('late calculation results cannot mutate a removed viewport or mark another workbook calculated',async()=>{
 const workbook=fixture(),other=fixture();let resolve,refreshed=0;const gate=new Promise(done=>resolve=done);const mount=mountSpreadsheetCalculation(workbook,{calculate:()=>gate,onResult:()=>{refreshed++;}});mount.destroy();resolve({sheet1:{A2:{value:5,calculationState:'calculated'}}});await mount.ready;
 assert.equal(refreshed,0);assert.equal(getSpreadsheetPreviewRevision(workbook),0);assert.equal(getSpreadsheetPreviewRevision(other),0);
});
test('worker failure reports the true failure and retains the original formula for recovery',async()=>{
 const workbook=fixture(),before=JSON.stringify(workbook);let reported='';const mount=mountSpreadsheetCalculation(workbook,{calculate:async()=>{throw new Error('计算引擎超时');},onError:error=>{reported=error.message;}});await mount.ready;
 assert.equal(reported,'计算引擎超时');assert.equal(JSON.stringify(workbook),before);const result=createFormulaEngine(workbook).getCell('sheet1','A2');assert.equal(result.calculationState,'unavailable');assert.match(result.warning,/计算失败.*超时/);assert.match(renderSheetTable(workbook,workbook.sheets[0]),/待检查/);mount.destroy();
});
test('a redraw failure does not clear successful calculation results or rerun the result callback',async()=>{
 const workbook=fixture(),before=JSON.stringify(workbook);let redraws=0;const errors=[];
 const mount=mountSpreadsheetCalculation(workbook,{calculate:async()=>({sheet1:{A2:{value:5,calculationState:'calculated'}}}),onResult:()=>{if(++redraws===1)throw new Error('视图刷新失败');},onError:error=>errors.push(error.message)});
 await mount.ready;assert.equal(redraws,1);assert.deepEqual(errors,['视图刷新失败']);assert.equal(createFormulaEngine(workbook).getCell('sheet1','A2').value,5);assert.equal(createFormulaEngine(workbook).getCell('sheet1','A2').calculationState,'calculated');assert.equal(JSON.stringify(workbook),before);mount.destroy();
});
test('CSV and XLSX exchange exports use visible transient results while full JSON preserves the original model',async()=>{
 const workbook=fixture(),before=JSON.stringify(workbook);const mount=mountSpreadsheetCalculation(workbook,{calculate:async()=>({sheet1:{A2:{value:5,calculationState:'calculated'}}})});await mount.ready;
 const csv=await exportSpreadsheet(workbook,{format:'csv'});assert.match(new TextDecoder().decode(csv.bytes),/结果\r\n5$/);
 const xlsx=await exportSpreadsheet(workbook,{format:'xlsx'}),reopened=await importSpreadsheet(xlsx.bytes,{name:'result.xlsx'});assert.equal(reopened.workbook.sheets[0].cells.A2.cachedValue,5);
 const json=await exportSpreadsheet(workbook,{format:'json'});assert.deepEqual(JSON.parse(new TextDecoder().decode(json.bytes)).workbook,workbook);assert.equal(JSON.stringify(workbook),before);mount.destroy();
});
