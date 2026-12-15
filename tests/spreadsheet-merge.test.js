import test from 'node:test';
import assert from 'node:assert/strict';
import {createWorkbook} from '../public/core/spreadsheet.js';
import {nativeToWorkbook,workbookToNative} from '../public/core/spreadsheet-adapter.js';
import {mergeSpreadsheetWorkbook} from '../public/spreadsheet-merge.js';
import {rebaseShared} from '../public/collaboration.js';

const edit = (book, patch) => {
  const result = structuredClone(book);
  Object.assign(result.sheets[0].cells,patch);
  return result;
};
test('spreadsheet merge keeps independent edits and deletions without stale calculation results',()=>{
  const base = edit(createWorkbook(),{A1:{value:'item'},C2:{value:null,formula:'=B2+D2',cachedValue:1}});
  const mine = edit(base,{B2:{value:4},C2:{value:null,formula:'=B2+D2',cachedValue:4}});
  delete mine.sheets[0].cells.A1;
  const other = edit(base,{D2:{value:2},C2:{value:null,formula:'=B2+D2',cachedValue:2}});
  const merged = mergeSpreadsheetWorkbook(base,mine,other);
  assert.deepEqual(merged.sheets[0].cells,{B2:{value:4},C2:{value:null,formula:'=B2+D2'},D2:{value:2}});
  assert.equal(other.sheets[0].cells.A1.value,'item');
  assert.equal(mine.sheets[0].cells.C2.cachedValue,4);
});
test('spreadsheet merge retains native plugin data, styles and formula projection',()=>{
  const snapshot = workbookToNative(createWorkbook());
  snapshot.resources=[{name:'future',data:'opaque'}];
  snapshot.sheets.sheet1.cellData[0]={0:{f:'=B1+C1',v:4,t:2}};
  const base = nativeToWorkbook(snapshot,'sheet1');
  const local = structuredClone(snapshot), remote = structuredClone(snapshot);
  local.styles.blue={cl:{rgb:'#0022ff'}};
  local.sheets.sheet1.cellData[0][1]={v:11,t:2,s:'blue'};
  local.sheets.sheet1.cellData[0][0].v=11;
  remote.sheets.sheet1.cellData[0][2]={v:12,t:2};
  remote.sheets.sheet1.cellData[0][0].v=12;
  const merged = mergeSpreadsheetWorkbook(base,nativeToWorkbook(local),nativeToWorkbook(remote));
  assert.deepEqual(merged.native.snapshot.resources,snapshot.resources);
  assert.equal(merged.sheets[0].cells.B1.style.textColor,'#0022FF');
  assert.deepEqual(merged.sheets[0].cells.A1,{value:null,formula:'=B1+C1'});
  assert.equal(merged.sheets[0].cells.C1.value,12);
});
test('spreadsheet rejects overlapping writes, structural changes and delete-versus-edit',()=>{
  const base = edit(createWorkbook(),{A1:{value:1}});
  const mine = edit(base,{A1:{value:2},A2:{value:'local'}});
  const other = edit(base,{A1:{value:3},A3:{value:'other'}});
  assert.throws(()=>mergeSpreadsheetWorkbook(base,mine,other),/A1.*并发/);
  const merged=mergeSpreadsheetWorkbook(base,mine,other,()=> 'mine');
  assert.deepEqual(merged.sheets[0].cells,{A1:{value:2},A2:{value:'local'},A3:{value:'other'}});
  delete other.sheets[0].cells.A1;
  assert.throws(()=>mergeSpreadsheetWorkbook(base,mine,other),/A1.*并发/);
  other.sheets[0].rowCount++;
  assert.throws(()=>mergeSpreadsheetWorkbook(base,mine,other),/结构/);
});
test('spreadsheet rebase is opt-in and preserves inline source preconditions',()=>{
  const base=createWorkbook(), mine=edit(base,{A1:{value:'local'}}), remote=edit(base,{B1:{value:'other'}});
  const project={pages:[{id:'p',blocks:[{id:'b',workbook:remote}]}]};
  const item={ops:[{kind:'block:update',pageId:'p',id:'b',patch:{workbook:mine},expected:{workbook:base,resourceId:''}}]};
  assert.equal(rebaseShared(project,item),item);
  const {ops}=rebaseShared(project,{...item,context:{sharedWorkbook:true}});
  assert.deepEqual(ops[0].expected,{workbook:remote,resourceId:''});
  assert.deepEqual(ops[0].patch.workbook.sheets[0].cells,{A1:{value:'local'},B1:{value:'other'}});
});
