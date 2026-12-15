import {normalizeWorkbook} from './spreadsheet.js';
import {setCellInputs,clearCells,formatCells,mergeCells,unmergeCells,changeSheetAxis,addSheet,renameSheet,deleteSheet,resizeDimension} from './spreadsheet-edit.js';

export function editWorkbook(input,edit){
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
  case 'sheet.add':{const next=addSheet(workbook);return edit.name?renameSheet(next,next.activeSheet,edit.name):next;}
  case 'sheet.rename':return renameSheet(workbook,sheetId,edit.name);
  case 'sheet.remove':return deleteSheet(workbook,sheetId);
  case 'resize':return resizeDimension(workbook,sheetId,edit.axis,edit.index,edit.size);
  default:throw new Error('不支持的表格编辑操作');
 }
}
