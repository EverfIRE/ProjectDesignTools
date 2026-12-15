/** Ephemeral calculation for previews. Never returns a replacement saved workbook. */
import { cellAddress, parseCellAddress } from './spreadsheet.js';
import { workbookToNative } from './spreadsheet-adapter.js';
import { createFormulaEngine, nativeFormulaError } from './spreadsheet-formula.js';

export function requiresSpreadsheetCalculation(workbook) {
  const engine = createFormulaEngine(workbook);
  return workbook.sheets.some(sheet => Object.entries(sheet.cells).some(([address, cell]) => {
    if (!cell.formula) return false;
    const state = engine.getCell(sheet.id, address).calculationState;
    return state === 'pending' || state === 'unavailable';
  }));
}

function resultFromCell(cell, formula) {
  if (!cell || !Object.hasOwn(cell, 'v') || cell.v === null || cell.v === undefined) {
    return formula ? { value: null, calculationState: 'unavailable', warning: '公式未返回计算结果，请在工作簿中检查' } : { value: null };
  }
  const code = formula && nativeFormulaError(cell);
  if (code) return { value: null, error: code, calculationState: 'error' };
  return { value: cell.t === 3 ? Boolean(cell.v) : cell.v, calculationState: 'calculated' };
}

/** Include formula outputs and spill values, without exposing the disposable snapshot. */
export function collectSpreadsheetPreviewResults(workbook, calculatedSnapshot, arrayFormulaCells = {}) {
  const results = {};
  for (const sheet of workbook.sheets) {
    const cells = calculatedSnapshot.sheets?.[sheet.id]?.cellData || {};
    const output = results[sheet.id] = {};
    for (const [row, columns] of Object.entries(cells)) for (const [column, cell] of Object.entries(columns || {})) {
      if (!/^\d+$/.test(row) || !/^\d+$/.test(column) || Number(row) >= sheet.rowCount || Number(column) >= sheet.columnCount) continue;
      const address = cellAddress(Number(row), Number(column));
      output[address] = resultFromCell(cell, Boolean(sheet.cells[address]?.formula || cell?.f || cell?.si));
    }
    // Spilled children are computed values even when no cell/formula exists in the saved grid.
    for (const [row, columns] of Object.entries(arrayFormulaCells[sheet.id] || {})) for (const [column, cell] of Object.entries(columns || {})) {
      if (!cell || !/^\d+$/.test(row) || !/^\d+$/.test(column) || Number(row) >= sheet.rowCount || Number(column) >= sheet.columnCount) continue;
      output[cellAddress(Number(row), Number(column))] = resultFromCell(cell, true);
    }
    // An absent formula result must not accidentally turn into an empty success.
    for (const [address, cell] of Object.entries(sheet.cells)) if (cell.formula && !Object.hasOwn(output, address)) {
      const position = parseCellAddress(address);
      output[address] = resultFromCell(cells[position.row]?.[position.column], true);
    }
  }
  return results;
}

/**
 * createRuntime receives an owned native clone and returns {api, workbook, dispose,
 * getArrayFormulaCellData?}. Array data is keyed by sheet id, row and column.
 * Both the force calculation and applied-result barrier are Univer's real APIs.
 */
export async function calculateSpreadsheetPreview(workbook, { createRuntime, timeout = 15000, signal } = {}) {
  if (typeof createRuntime !== 'function') throw new Error('预览计算引擎不可用');
  if (signal?.aborted) throw new DOMException('预览计算已取消', 'AbortError');
  const snapshot = workbookToNative(workbook);
  let runtime, timer, onAbort;
  try {
    runtime = createRuntime(snapshot);
    const formula = runtime.api.getFormula();
    const interrupted = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('预览计算超时，请在工作簿中检查公式')), timeout);
      onAbort = () => reject(new DOMException('预览计算已取消', 'AbortError'));
      signal?.addEventListener('abort', onAbort, { once: true });
      if (signal?.aborted) onAbort();
    });
    formula.executeCalculation();
    await Promise.race([formula.onCalculationResultApplied(timeout), interrupted]);
    if (signal?.aborted) throw new DOMException('预览计算已取消', 'AbortError');
    // Serialize across runtime realms before reading results; no native model is persisted.
    return collectSpreadsheetPreviewResults(
      workbook,
      JSON.parse(JSON.stringify(runtime.workbook.save())),
      JSON.parse(JSON.stringify(runtime.getArrayFormulaCellData?.() || {})),
    );
  } finally {
    clearTimeout(timer);
    if (onAbort) signal?.removeEventListener('abort', onAbort);
    runtime?.dispose();
  }
}
