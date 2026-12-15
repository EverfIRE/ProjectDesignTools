import { createFormulaEngine, formatCellValue } from './spreadsheet-formula.js';
import { parseViewRange, viewColumnName } from './spreadsheet-views.js';

/** Values and display values share the formula engine used by ordinary embeds. */
export function readSpreadsheetView(workbook,viewOrId){
 const view=typeof viewOrId==='string'?workbook.extensions?.views.find(v=>v.id===viewOrId):viewOrId;
 if(!view)return {error:'此视图已不存在，请在工作簿中重新选择。',rows:[],headers:[]};
 const sheet=workbook.sheets.find(s=>s.id===view.source.sheetId);if(!sheet)return {view,error:'视图引用的工作表已不存在，请修改数据范围。',rows:[],headers:[]};
 const range=parseViewRange(view.source.range),options=view.options||{},first=range.startRow+(options.header!==false?1:0),count=range.endRow-first+1;
 if(range.endRow>=sheet.rowCount||range.endColumn>=sheet.columnCount)return {view,error:'视图范围超出当前工作表，请修改数据范围。',rows:[],headers:[]};
 const engine=createFormulaEngine(workbook),warnings=new Set();
 const cell=(row,column)=>{const address=`${viewColumnName(column)}${row+1}`,raw=sheet.cells[address],result=engine.getCell(sheet.id,address);if(result.warning)warnings.add(result.warning);if(result.error)warnings.add(`${address}: ${result.error}`);return {value:result.error&&result.cached!==undefined?result.cached:result.value,text:formatCellValue(raw,result)};};
 const columns=range.endColumn-range.startColumn+1;
 const headers=Array.from({length:columns},(_,i)=>options.header!==false?(cell(range.startRow,range.startColumn+i).text||viewColumnName(range.startColumn+i)):viewColumnName(range.startColumn+i));
 const rows=[];for(let row=first;row<=Math.min(range.endRow,first+(options.maxRows||1000)-1);row++){const cells=Array.from({length:columns},(_,i)=>cell(row,range.startColumn+i));rows.push({row,values:cells.map(c=>c.value),display:cells.map(c=>c.text)});}
 return {view,sheet,range,headers,rows,warnings:[...warnings],truncated:count>rows.length,totalRows:Math.max(0,count)};
}
export function spreadsheetMetric(data){const options=data.view?.options||{},column=options.valueColumn??Math.min(1,data.headers.length-1),numbers=data.rows.map(row=>row.values[column]).filter(value=>typeof value==='number'&&Number.isFinite(value));let value=null;switch(options.aggregate||'sum'){case 'count':value=data.rows.filter(r=>r.values[column]!==null&&r.values[column]!==undefined&&r.values[column]!=='').length;break;case 'first':value=data.rows[0]?.values[column]??null;break;case 'last':value=data.rows.at(-1)?.values[column]??null;break;case 'min':value=numbers.length?Math.min(...numbers):null;break;case 'max':value=numbers.length?Math.max(...numbers):null;break;case 'average':value=numbers.length?numbers.reduce((s,v)=>s+v,0)/numbers.length:null;break;default:value=numbers.length?numbers.reduce((s,v)=>s+v,0):null;}return value;}

