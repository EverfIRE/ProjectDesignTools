/** Worker lifetime belongs to the viewport; never autosaves or edits its source. */
export { requiresSpreadsheetCalculation } from './core/spreadsheet-formula-preview.js';

// A page may contain many views of the same or different workbooks. Bound the
// number of full Univer runtimes while keeping every viewport's abort independent.
const workerQueue = [];
const maximumWorkers = 2;
let activeWorkers = 0, draining = false;
function drainWorkerQueue() {
  if (draining) return;
  draining = true;
  try {
    while (activeWorkers < maximumWorkers && workerQueue.length) {
      const job = workerQueue.shift();
      activeWorkers++;
      job.start();
    }
  } finally { draining = false; }
}

export function recalculateSpreadsheetPreview(workbook, { signal, timeout = 15000, workerFactory } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new DOMException('预览计算已取消', 'AbortError')); return; }
    let worker, timer, settled = false, started = false;
    const job = { start };
    const abort = () => finish(new DOMException('预览计算已取消', 'AbortError'));
    const finish = (error, results) => {
      if (settled) return; settled = true;
      clearTimeout(timer); signal?.removeEventListener('abort', abort);
      if (worker) { worker.onmessage = null; worker.onerror = null; worker.onmessageerror = null; worker.terminate(); }
      if (started) activeWorkers--;
      else { const index = workerQueue.indexOf(job); if (index >= 0) workerQueue.splice(index, 1); }
      if (error) reject(error); else resolve(results);
      drainWorkerQueue();
    };
    function start() {
      started = true;
      try {
        if (signal?.aborted) { abort(); return; }
        worker = workerFactory ? workerFactory() : new Worker(new URL('./vendor/univer/formula-preview.js', import.meta.url), { type: 'module' });
        if (settled) { worker.terminate(); return; }
        worker.onmessage = event => {
          if (event.data?.ok && event.data.results && typeof event.data.results === 'object') finish(null, event.data.results);
          else finish(new Error(event.data?.error || '预览计算失败，请在工作簿中检查公式'));
        };
        worker.onerror = event => { event.preventDefault?.(); finish(new Error('预览计算引擎未能加载，请在工作簿中检查公式')); };
        worker.onmessageerror = () => finish(new Error('预览计算结果无法读取，请在工作簿中检查公式'));
        // Queue time does not consume the engine's own calculation timeout.
        timer = setTimeout(() => finish(new Error('预览计算超时，请在工作簿中检查公式')), timeout);
        worker.postMessage({ workbook, timeout });
      } catch (error) {
        finish(new Error(`预览计算不可用；${error?.message || '请在工作簿中检查公式'}`));
      }
    }
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) { abort(); return; }
    workerQueue.push(job); drainWorkerQueue();
  });
}
