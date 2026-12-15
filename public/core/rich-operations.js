import {normalizeWorkbook} from './spreadsheet.js';
import {makeNativeSnapshot,projectNativeSnapshot} from './spreadsheet-native.js';
import {setCellInputs,clearCells,formatCells,mergeCells,unmergeCells,changeSheetAxis,addSheet,renameSheet,deleteSheet,resizeDimension} from './spreadsheet-edit.js';
import {parseViewRange,upsertSpreadsheetView,removeSpreadsheetView,upsertFloatingView,removeFloatingView} from './spreadsheet-views.js';
import {createSmartTable,updateSmartTable,removeSmartTable,projectSmartTable,SMART_TABLE_VIEW_TYPES} from './smart-table.js';

// Imported workbooks may contain old references. Only check the source being
// changed, so repairing one chart never requires replacing the other views.
function requireSheet(workbook,id) {
 const sheet=workbook.sheets.find(item=>item.id===id);
 if(!sheet)throw new Error('工作表不存在');
 return sheet;
}
function saveView(workbook,view){
 const sheet=requireSheet(workbook,view.source.sheetId),range=parseViewRange(view.source.range);
 if(range.endRow>=sheet.rowCount||range.endColumn>=sheet.columnCount)throw new Error('视图范围超出来源工作表');
 if(SMART_TABLE_VIEW_TYPES.includes(view.type)){
  const data=projectSmartTable(workbook,view.options?.smartTableId,{...view.options,type:view.type});
  if(data.error)throw new Error(data.error);
 }
 return normalizeWorkbook(upsertSpreadsheetView(workbook,view));
}
function requireView(workbook,id) {
 if(!workbook?.extensions?.views.some(item=>item.id===id))throw new Error('电子表格视图不存在');
}

// Appending an empty sheet does not move existing ranges or change any sheet
// identifiers. Build only the new native sheet. Rebuilding the old sheets from
// the API projection would lose plugin data, rich text and shared formulas.
function appendSheet(workbook,{name,sheetId}){
 const {native,...canonical}=workbook;
 const next=addSheet(canonical,name);
 const added=next.sheets.at(-1);
 if(sheetId!==undefined){
  if(['__proto__','prototype','constructor'].includes(sheetId))throw new Error('工作表标识无效');
  if(workbook.sheets.some(sheet=>sheet.id===sheetId))throw new Error('工作表标识已存在');
  next.activeSheet=added.id=sheetId;
 }
 // SHEETS and references to a previously missing sheet may now recalculate.
 for(const sheet of next.sheets)for(const cell of Object.values(sheet.cells))if(cell.formula)delete cell.cachedValue;
 if(!native)return normalizeWorkbook(next);
 const snapshot=native.snapshot;
 for(const sheet of Object.values(snapshot.sheets))for(const row of Object.values(sheet.cellData??{})){
  for(const cell of Object.values(row))if(cell?.f||cell?.si)delete cell.v;
 }
 snapshot.sheets[added.id]=makeNativeSnapshot({sheets:[added]}).sheets[added.id];
 snapshot.sheetOrder.push(added.id);
 return normalizeWorkbook({...next,...projectNativeSnapshot(snapshot,added.id),native});
}

export function editWorkbook(input,edit,project){
 const workbook=normalizeWorkbook(input),sheetId=edit.sheetId||workbook.activeSheet;
 if(['clear','format','merge','unmerge'].includes(edit.kind)){
  const r=edit.range;if(!r||r.startRow>r.endRow||r.startColumn>r.endColumn||(r.endRow-r.startRow+1)*(r.endColumn-r.startColumn+1)>50000)throw new Error('单次范围无效或超过 50000 个单元格');
 }
 switch(edit.kind){
  case 'cells':return setCellInputs(workbook,sheetId,edit.cells.map(c=>[c.address,c.input]));
  case 'clear':return clearCells(workbook,sheetId,edit.range,{formats:edit.formats===true});
  case 'format':return formatCells(workbook,sheetId,edit.range,edit.patch);
  case 'merge':return mergeCells(workbook,sheetId,edit.range);
  case 'unmerge':return unmergeCells(workbook,sheetId,edit.range);
  case 'axis':return changeSheetAxis(workbook,sheetId,edit.axis,edit.index,edit.count,edit.remove===true);
  case 'sheet.add':return appendSheet(workbook,edit);
  case 'sheet.rename':return renameSheet(workbook,sheetId,edit.name);
  case 'sheet.remove':return deleteSheet(workbook,sheetId);
  case 'sheet.activate':return {...workbook,activeSheet:requireSheet(workbook,edit.sheetId).id};
  case 'view.upsert':return saveView(workbook,edit.view);
  case 'view.remove':{
   requireView(workbook,edit.viewId);
   return removeSpreadsheetView(workbook,edit.viewId);
  }
  case 'floating.upsert':{
   const {sheetId,viewId,resourceId}=edit.floating;
   requireSheet(workbook,sheetId);
   requireView(resourceId?project?.resources?.find(item=>item.id===resourceId&&item.type==='spreadsheet')?.workbook:workbook,viewId);
   return normalizeWorkbook(upsertFloatingView(workbook,edit.floating));
  }
  case 'floating.remove':{
   if(!workbook.extensions?.floating.some(item=>item.id===edit.floatingId))throw new Error('悬浮视图不存在');
   return removeFloatingView(workbook,edit.floatingId);
  }
  case 'smartTable.upsert':{
   const {id,...patch}=edit.smartTable;
   const existing=workbook.extensions?.smartTables.some(item=>item.id===id);
   const next=existing?updateSmartTable(workbook,id,patch):createSmartTable(workbook,edit.smartTable);
   return normalizeWorkbook(next);
  }
  case 'smartTable.remove':return removeSmartTable(workbook,edit.smartTableId);
  case 'resize':return resizeDimension(workbook,sheetId,edit.axis,edit.index,edit.size);
  default:throw new Error('不支持的表格编辑操作');
 }
}
