import { createPreviewFormulaRuntime } from './univer-formula-runtime.js';
import { calculateSpreadsheetPreview } from '../public/core/spreadsheet-formula-preview.js';

// Each client request owns a disposable worker. It has no server/save access.
self.onmessage = async event => {
  try {
    const results = await calculateSpreadsheetPreview(event.data.workbook, { createRuntime: createPreviewFormulaRuntime, timeout: event.data.timeout });
    self.postMessage({ ok: true, results });
  } catch (error) {
    self.postMessage({ ok: false, error: error?.message || '预览计算失败，请在工作簿中检查公式' });
  }
};
