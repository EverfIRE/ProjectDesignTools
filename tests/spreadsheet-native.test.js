import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkbook, normalizeWorkbook } from '../public/core/spreadsheet.js';
import { workbookToNative, nativeToWorkbook } from '../public/core/spreadsheet-adapter.js';
import { setCellInputs, formatCells, changeSheetAxis } from '../public/core/spreadsheet-edit.js';

test('native snapshot persists formulas, rich styles, sheets and open plugin metadata', () => {
  const original=createWorkbook();original.sheets[0].cells={A1:{value:4},A2:{value:null,formula:'=SUM(A1:A1)',cachedValue:4,style:{bold:true,fillColor:'#FF0000'}}};
  const snapshot=workbookToNative(original);snapshot.styles.fancy={ff:'宋体',fs:18,bd:{b:{s:1,cl:{rgb:'#000000'}}},bl:1,bg:{rgb:'#FF0000'}};
  snapshot.sheets.sheet1.cellData[1][0].s='fancy';snapshot.sheets.sheet1.freeze={startRow:1,startColumn:-1,xSplit:0,ySplit:1};
  snapshot.resources=[{name:'SHEET_FILTER_PLUGIN',data:JSON.stringify({sheet1:{ref:{startRow:0,endRow:10,startColumn:0,endColumn:3}}})}];
  const model=nativeToWorkbook(snapshot,'sheet1');const reopened=workbookToNative(normalizeWorkbook(JSON.parse(JSON.stringify(model))));
  assert.deepEqual(reopened,snapshot);assert.equal(model.sheets[0].cells.A2.cachedValue,4);assert.equal(model.sheets[0].cells.A2.formula,'=SUM(A1:A1)');assert.equal(model.sheets[0].cells.A2.style.bold,true);
});
test('canonical/native mismatch and unsupported engine versions fail explicitly',()=>{
  const w=nativeToWorkbook(workbookToNative(createWorkbook()),'sheet1');w.sheets[0].cells.A1={value:'mismatch'};
  assert.throws(()=>normalizeWorkbook(w),/不一致/);delete w.sheets[0].cells.A1;w.native.formatVersion=9;assert.throws(()=>normalizeWorkbook(w),/版本/);
});
test('safe legacy cell edits synchronize native data without dropping unrelated metadata',()=>{
  const s=workbookToNative(createWorkbook());s.styles.special={ff:'宋体',fs:16,bd:{b:{s:1}}};s.sheets.sheet1.cellData={0:{0:{v:'before',s:'special'}}};s.resources=[{name:'plugin',data:'{"untouched":true}'}];
  let w=nativeToWorkbook(s,'sheet1');w=setCellInputs(w,'sheet1',[['A1','after'],['A2','=SUM(B1:B3)']]);
  w=formatCells(w,'sheet1',{startRow:0,endRow:0,startColumn:0,endColumn:0},{bold:true});
  const result=workbookToNative(w);assert.equal(result.sheets.sheet1.cellData[0][0].v,'after');assert.equal(result.sheets.sheet1.cellData[0][0].s.ff,'宋体');assert.equal(result.sheets.sheet1.cellData[0][0].s.bl,1);assert.deepEqual(result.resources,s.resources);
  assert.throws(()=>changeSheetAxis(w,'sheet1','row',0,1),/高级表格/);
});
test('shared formulas and rich text project to the canonical reading model',()=>{
 const s=workbookToNative(createWorkbook());s.sheets.sheet1.cellData={0:{0:{f:'=B1+$C$2',si:'shared',v:7}},1:{0:{si:'shared',v:8}},2:{0:{p:{body:{dataStream:'富文本\r\n',textRuns:[{st:0,ed:3,ts:{bl:1}}]}}}}};
 const w=nativeToWorkbook(s,'sheet1');assert.equal(w.sheets[0].cells.A2.formula,'=B2+$C$2');assert.equal(w.sheets[0].cells.A3.value,'富文本');assert.deepEqual(workbookToNative(w),s);
});
test('malformed, oversized, or unsafe native data is never silently accepted',()=>{
 const s=workbookToNative(createWorkbook());s.sheets.sheet1.rowCount=5001;assert.throws(()=>nativeToWorkbook(s),/5000/);s.sheets.sheet1.rowCount=60;
 s.custom=JSON.parse('{"__proto__":{"polluted":true}}');assert.throws(()=>nativeToWorkbook(s),/不安全/);delete s.custom;
 s.sheets.sheet1.cellData={100:{0:{v:'outside'}}};assert.throws(()=>nativeToWorkbook(s),/范围/);
});
