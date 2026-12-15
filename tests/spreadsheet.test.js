import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createWorkbook, normalizeWorkbook, validateWorkbook, SPREADSHEET_LIMITS } from '../public/core/spreadsheet.js';
import { createFormulaEngine, formatCellValue } from '../public/core/spreadsheet-formula.js';
import { setCellInputs, pasteCells, parseTsv, serializeTsv, rawCellInput, inputCell, mergeCells, unmergeCells, formatCells, changeSheetAxis, addSheet, renameSheet, deleteSheet, offsetFormula } from '../public/core/spreadsheet-edit.js';
import { readZipEntries, writeZipEntries, zipText, putZipText } from '../public/core/spreadsheet-archive.js';
import { importSpreadsheet, exportSpreadsheet } from '../public/spreadsheet-io.js';
import { renderSpreadsheet } from '../public/spreadsheet-view.js';
import * as XLSX from '../public/vendor/spreadsheet/xlsx.mjs';

const fixture = new URL('./fixtures/spreadsheet/independent.xlsx', import.meta.url);
const rect = (r0,c0,r1=r0,c1=c0) => ({startRow:r0,startColumn:c0,endRow:r1,endColumn:c1});
const workbook = cells => {const w=createWorkbook();w.sheets[0].cells=cells;return normalizeWorkbook(w);};

test('sparse workbook bounds and hostile metadata fail before persistence',()=>{
  const w=workbook({A1:{value:'<script>example</script>',style:{bold:true,fillColor:'#aabbcc'}}});
  assert.equal(w.sheets[0].cells.A1.style.fillColor,'#AABBCC');
  assert.equal(validateWorkbook(w).valid,true);
  for(const edit of [w=>w.version=2,w=>w.sheets[0].rowCount=5001,w=>w.sheets[0].columnCount=101,w=>w.sheets[0].cells.CW1={value:1},w=>w.sheets[0].cells.A1.value=Infinity,w=>w.sheets[0].cells.A1.style.fillColor='red; background:url(javascript:1)',w=>w.sheets[0].name='Bad/Name']){
    const copy=structuredClone(w);edit(copy);assert.throws(()=>normalizeWorkbook(copy));
  }
  const malicious=JSON.parse(JSON.stringify(w).replace('"cells":{','"cells":{"__proto__":{"value":1},'));
  assert.throws(()=>normalizeWorkbook(malicious),/不安全/);
  const overlap=structuredClone(w);overlap.sheets[0].merges=[rect(0,0,1,1),rect(1,1,2,2)];assert.throws(()=>normalizeWorkbook(overlap),/重叠/);
  const large=workbook({});large.sheets[0].rowCount=5000;large.sheets[0].columnCount=100;
  for(let i=0;i<50;i++)large.sheets[0].cells[`A${i+1}`]={value:'表'.repeat(12000)};
  assert.throws(()=>normalizeWorkbook(large),/1.5|大小|MiB/);
});

test('safe formulas calculate ranges, cross sheets and lazy conditions with clear errors',()=>{
  let w=workbook({A1:{value:12},A2:{value:8},A3:{value:'text'},B1:{value:null,formula:'=SUM(A1:A3)*2'},B2:{value:null,formula:'=IF(A1>A2,ROUND(2.345,2),1/0)'},B3:{value:null,formula:'=IFERROR(1/0,"恢复")'},C1:{value:null,formula:'=AVERAGE(A1:A2)'},C2:{value:null,formula:'=COUNT(A1:A3)'},C3:{value:null,formula:'=MIN(A1:A2)+MAX(A1:A2)'},D1:{value:null,formula:'=D2'},D2:{value:null,formula:'=D1'},E1:{value:null,formula:'=UNSUPPORTED(7)',cachedValue:77},E2:{value:null,formula:'=E1+1'},F1:{value:null,formula:'=globalThis.alert(1)',cachedValue:'cached'}});
  w=addSheet(w,'另外 表');w=setCellInputs(w,w.activeSheet,[['A1',"='工作表1'!B1+ABS(-3)"]]);
  const e=createFormulaEngine(w);
  assert.equal(e.getCell('sheet1','B1').value,40);assert.equal(e.getCell('sheet1','B2').value,2.35);assert.equal(e.getCell('sheet1','B3').value,'恢复');assert.equal(e.getCell('sheet1','C1').value,10);assert.equal(e.getCell('sheet1','C2').value,2);assert.equal(e.getCell('sheet1','C3').value,20);
  assert.equal(e.getCell(w.activeSheet,'A1').value,43);assert.equal(e.getCell('sheet1','D1').error,'#CYCLE!');
  assert.equal(e.getCell('sheet1','E1').cached,77);assert.match(e.getCell('sheet1','E1').warning,/未重算/);assert.equal(e.getCell('sheet1','E2').error,'#NAME?');assert.equal(e.getCell('sheet1','F1').cached,'cached');
  const limited=createFormulaEngine(workbook({A1:{value:null,formula:'=SUM(B1:T60)'}}),{maxRange:10});assert.equal(limited.getCell('sheet1','A1').error,'#LIMIT!');
});

test('clipboard preserves quoted multiline text, performs rectangular fill and enforces limits',()=>{
  const rows=[['中文','line1\nline2','a\tb','"quoted"'],['1','2','3','4']];assert.deepEqual(parseTsv(serializeTsv(rows)),rows);
  assert.deepEqual(parseTsv('A\tB\r\n1\t2\r\n'),[['A','B'],['1','2']]);assert.throws(()=>parseTsv('"unterminated'),/引号/);
  let w=pasteCells(createWorkbook(),'sheet1',rect(1,1,2,2),[['5']]);assert.equal(w.sheets[0].cells.C3.value,5);assert.equal(Object.keys(w.sheets[0].cells).length,4);
  w=pasteCells(w,'sheet1',rect(4,0),[['标题','2'],['行二','=SUM(B2:C3)']]);assert.equal(createFormulaEngine(w).getCell('sheet1','B6').value,20);
  assert.throws(()=>pasteCells(w,'sheet1',rect(4999,99),[['a','b']]),/范围/);
  for(const value of ['00123','=literal',"'original",'TRUE','12.4'])assert.equal(inputCell(rawCellInput({value})).value,value);
});

test('merge, formatting and structural operations retain data and rewrite formula references',()=>{
  let w=workbook({A1:{value:'标题'},A2:{value:10},A3:{value:20},B1:{value:null,formula:'=SUM(A2:A3)+$A$2'},C1:{value:null,formula:'="A2"&A2'}});
  w=mergeCells(w,'sheet1',rect(4,0,4,2));assert.equal(w.sheets[0].merges.length,1);w=unmergeCells(w,'sheet1',rect(4,1));assert.equal(w.sheets[0].merges.length,0);
  assert.throws(()=>mergeCells(w,'sheet1',rect(0,0,2,0)),/非空/);
  w=formatCells(w,'sheet1',rect(0,0),{bold:true,numberFormat:'0.00'});assert.equal(w.sheets[0].cells.A1.style.bold,true);
  w=addSheet(w,'旁页');const id=w.activeSheet;w=setCellInputs(w,id,[['A1',"='工作表1'!A2"]]);
  w=changeSheetAxis(w,'sheet1','row',1,1);assert.equal(w.sheets[0].cells.A3.value,10);assert.equal(w.sheets[0].cells.B1.formula,'=SUM(A3:A4)+$A$3');assert.equal(w.sheets[0].cells.C1.formula,'="A2"&A3');assert.equal(w.sheets[1].cells.A1.formula,"='工作表1'!A3");
  w=changeSheetAxis(w,'sheet1','row',2,1,true);assert.equal(w.sheets[0].cells.B1.formula,'=SUM(A3:A3)+#REF!');assert.equal(w.sheets[1].cells.A1.formula,'=#REF!');
  assert.equal(offsetFormula('=A1+$A1+A$1+$A$1+"A1"',2,3),'=D3+$A3+D$1+$A$1+"A1"');
  w=setCellInputs(w,id,[['A1',"='工作表1'!A1"]]);w=renameSheet(w,'sheet1',"名字'一");assert.equal(w.sheets[1].cells.A1.formula,"='名字''一'!A1");w=deleteSheet(w,'sheet1');assert.equal(w.sheets[0].cells.A1.formula,'=#REF!');assert.throws(()=>deleteSheet(w,id),/至少/);
});

test('ZIP import checks checksums, duplicate paths and actual expansion budgets',async()=>{
  const entries=new Map([['xl/a.xml',new TextEncoder().encode('<xml>safe</xml>')]]);const bytes=writeZipEntries(entries);
  assert.equal(zipText(await readZipEntries(bytes),'xl/a.xml'),'<xml>safe</xml>');
  const corrupt=bytes.slice();corrupt[38]^=1;await assert.rejects(()=>readZipEntries(corrupt),/CRC|校验|不一致/);
  const traversal=writeZipEntries(new Map([['../escape',new Uint8Array([1])]]));await assert.rejects(()=>readZipEntries(traversal),/路径/);
  await assert.rejects(()=>readZipEntries(bytes,{maxBytes:5}),/解压|限制|大小/);
});

test('sheet rename preserves formulas and original data when a proposed name is invalid',()=>{
 let w=addSheet(createWorkbook(),'Source');w=setCellInputs(w,w.activeSheet,[['A1','12']]);
 w=setCellInputs(w,'sheet1',[['A1','=Source!A1'],['A2','="Source!A1"']]);
 const before=structuredClone(w);
 assert.deepEqual(renameSheet(w,w.activeSheet,'Source'),before,'unchanged names do not rewrite formula text');
 for(const name of ['','source/invalid','工作表1','名'.repeat(32)])assert.throws(()=>renameSheet(w,w.activeSheet,name));
 assert.deepEqual(w,before);
 const renamed=renameSheet(w,w.activeSheet,"预算'2026");
 assert.equal(renamed.sheets[0].cells.A1.formula,"='预算''2026'!A1");
 assert.equal(renamed.sheets[0].cells.A2.formula,'="Source!A1"');
 assert.equal(createFormulaEngine(renamed).getCell('sheet1','A1').value,12);
 assert.deepEqual(w,before);
});

test('independent Excel fixture imports Unicode, cached unknown formulas, styles and dates',async()=>{
  const {workbook:w,warnings}=await importSpreadsheet(new Uint8Array(await readFile(fixture)),{name:'independent.xlsx'});const s=w.sheets[0];
  assert.deepEqual(w.sheets.map(s=>s.name),['采购清单','说明 表']);assert.equal(w.activeSheet,'sheet2');
  assert.equal(s.cells.A2.value,'纸张');assert.equal(s.cells.B2.value,12.5);assert.equal(s.cells.D2.formula,'=B2*C2');assert.equal(s.cells.D2.cachedValue,50);assert.equal(s.cells.E5.cachedValue,77);assert.equal(s.cells.F3.value,'=这是普通文本');assert.equal(s.cells.F3.formula,undefined);assert.equal(s.cells.F5.value,'00123');
  assert.equal(s.cells.A1.style.bold,true);assert.equal(s.cells.A1.style.italic,true);assert.equal(s.cells.A1.style.underline,true);assert.equal(s.cells.A1.style.fillColor,'#F1D26D');assert.equal(s.cells.A1.style.textColor,'#123456');assert.equal(s.cells.A1.style.align,'center');assert.equal(s.cells.F2.style.wrap,true);assert.equal(s.cells.G7.style.fillColor,'#00FF00');
  assert.equal(s.cells.E2.numberFormat,'yyyy-mm-dd');assert.equal(formatCellValue(s.cells.E2,{value:s.cells.E2.value}),'2025-03-08');assert.equal(s.rowHeights['1'],48);assert.equal(s.columnWidths['0'],132);assert.deepEqual(s.merges,[rect(4,0,4,2)]);
  assert.match(warnings.join('\n'),/图表/);assert.match(warnings.join('\n'),/筛选/);assert.match(warnings.join('\n'),/冻结|边框|字体/);assert.match(warnings.join('\n'),/缓存/);
  const html=renderSpreadsheet(w,{editable:false});assert.ok(!html.includes('<img src=x'));assert.ok(html.includes('&lt;img')||html.includes('\\u003cimg'));assert.ok(!html.includes('data-spreadsheet-action="edit"'));
});

test('1904 date workbooks preserve the displayed calendar date',async()=>{
  const {workbook:w}=await importSpreadsheet(new Uint8Array(await readFile(new URL('./fixtures/spreadsheet/date1904.xlsx',import.meta.url))),{name:'date1904.xlsx'});const c=w.sheets[0].cells.A1;
  assert.equal(formatCellValue(c,{value:c.value}),'2025-03-08');assert.equal(w.sheets[0].cells.B1.value,123);
});

test('actual XLSX roundtrip is independently readable with formulas, styles and merged cells',async t=>{
  const {workbook:w}=await importSpreadsheet(new Uint8Array(await readFile(fixture)),{name:'independent.xlsx'});const output=await exportSpreadsheet(w,{format:'xlsx'});
  assert.equal(output.bytes[0],0x50);assert.equal(output.bytes[1],0x4b);assert.match(output.mime,/spreadsheetml/);assert.equal(output.extension,'xlsx');
  const {workbook:again}=await importSpreadsheet(output.bytes,{name:'roundtrip.xlsx'});assert.equal(again.sheets[0].cells.A1.style.fillColor,'#F1D26D');assert.equal(again.sheets[0].cells.G7.style.fillColor,'#00FF00');assert.equal(again.sheets[0].cells.D5.formula,'=SUM(D2:D3)');assert.equal(again.sheets[0].cells.E5.cachedValue,77);assert.equal(again.activeSheet,'sheet2');
  const dir=await mkdtemp(join(tmpdir(),'wenshu-spreadsheet-'));t.after(()=>rm(dir,{recursive:true,force:true}));const file=join(dir,'roundtrip.xlsx');await writeFile(file,output.bytes);
  const result=execFileSync('python',['-X','utf8','-c',`import openpyxl,json,sys\nw=openpyxl.load_workbook(sys.argv[1],data_only=False)\ns=w.worksheets[0]\nc=openpyxl.load_workbook(sys.argv[1],data_only=True)\nprint(json.dumps({'sheets':w.sheetnames,'active':w.active.title,'name':s['A2'].value,'formula':s['D5'].value,'cached':c.worksheets[0]['D5'].value,'unknown':c.worksheets[0]['E5'].value,'fill':s['A1'].fill.fgColor.rgb,'bold':s['A1'].font.bold,'blankfill':s['G7'].fill.fgColor.rgb,'rowheight':s.row_dimensions[2].height,'date':s['E2'].value.strftime('%Y-%m-%d'),'merges':[str(x) for x in s.merged_cells.ranges]},ensure_ascii=False))`,file],{encoding:'utf8'});
  const independent=JSON.parse(result);assert.deepEqual(independent,{sheets:['采购清单','说明 表'],active:'说明 表',name:'纸张',formula:'=SUM(D2:D3)',cached:104,unknown:77,fill:'FFF1D26D',bold:true,blankfill:'FF00FF00',rowheight:36,date:'2025-03-08',merges:['A5:C5']});
});

test('legacy XLS, Unicode CSV and safe CSV export use actual spreadsheet formats',async()=>{
  const source=XLSX.utils.book_new();XLSX.utils.book_append_sheet(source,XLSX.utils.aoa_to_sheet([['中文','金额'],['张三',12.5]]),'旧表');const bytes=new Uint8Array(XLSX.write(source,{type:'array',bookType:'biff8'}));
  const xls=await importSpreadsheet(bytes,{name:'旧表.xls'});assert.equal(xls.workbook.sheets[0].cells.A2.value,'张三');assert.equal(xls.workbook.sheets[0].cells.B2.value,12.5);
  const fromBuffer=await importSpreadsheet(Buffer.from(bytes),{name:'node-buffer.xls'});assert.equal(fromBuffer.workbook.sheets[0].cells.A2.value,'张三');
  const csv=await importSpreadsheet(new TextEncoder().encode('\uFEFF姓名,值\r\n张三,00123\r\n李四,"多行\n文本"'),{name:'chinese.csv'});assert.equal(csv.workbook.sheets[0].cells.A2.value,'张三');assert.equal(csv.workbook.sheets[0].cells.B2.value,'00123');assert.equal(csv.workbook.sheets[0].cells.B3.value,'多行\n文本');
  const out=await exportSpreadsheet(workbook({A1:{value:'=HYPERLINK("https://bad.test")'},B1:{value:-12},A2:{value:'a,b'},B2:{value:null,formula:'=1+2'}}),{format:'csv'});const text=new TextDecoder().decode(out.bytes);assert.match(text,/'=HYPERLINK/);assert.match(text,/-12/);assert.match(text,/"a,b",3/);assert.match(out.warnings.join(''),/单引号/);
  await assert.rejects(()=>exportSpreadsheet(createWorkbook(),{format:'et'}),/不支持.*et/);
});
