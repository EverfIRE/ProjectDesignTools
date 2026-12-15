import { createFormulaEngine, setSpreadsheetPreviewResults } from './core/spreadsheet-formula.js';
import { requiresSpreadsheetCalculation, recalculateSpreadsheetPreview } from './spreadsheet-formula-preview.js';

/** A failed calculation is visible, and never changes saved cells or cached values. */
export function failedSpreadsheetPreview(workbook,error){
 const engine=createFormulaEngine(workbook),results={};
 for(const sheet of workbook.sheets)for(const [address,cell] of Object.entries(sheet.cells))if(cell.formula){const result=engine.getCell(sheet.id,address);if(['pending','unavailable'].includes(result.calculationState))(results[sheet.id]??={})[address]={...result,calculationState:'unavailable',warning:`计算失败：${error.message}`};}
 return results;
}
export function mountSpreadsheetCalculation(workbook,{onResult=()=>{},onError=()=>{},calculate=recalculateSpreadsheetPreview}={}){
 const controller=new AbortController();let disposed=false;
 const ready=requiresSpreadsheetCalculation(workbook)?(async()=>{
  let results,calculationError;
  try{results=await calculate(workbook,{signal:controller.signal});}
  catch(error){if(disposed||error.name==='AbortError')return;calculationError=error;results=failedSpreadsheetPreview(workbook,error);}
  if(disposed)return;setSpreadsheetPreviewResults(workbook,results);
  // A redraw failure must not replace successful values with failed calculations.
  try{await onResult(results);}catch(error){if(!disposed)onError(error);}
  if(calculationError&&!disposed)onError(calculationError);
 })():Promise.resolve();
 return {ready,destroy(){disposed=true;controller.abort();}};
}
