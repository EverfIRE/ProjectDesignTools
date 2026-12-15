import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkbook } from '../public/core/spreadsheet.js';
import { nativeToWorkbook, workbookToNative } from '../public/core/spreadsheet-adapter.js';
import { createFormulaEngine, setSpreadsheetPreviewResults } from '../public/core/spreadsheet-formula.js';
import { calculateSpreadsheetPreview, collectSpreadsheetPreviewResults, requiresSpreadsheetCalculation } from '../public/core/spreadsheet-formula-preview.js';
import { recalculateSpreadsheetPreview } from '../public/spreadsheet-formula-preview.js';
import { createPreviewFormulaRuntime } from '../scripts/univer-formula-runtime.js';

function nativeModel(cells = { 0: { 0: { f: '=LOG10(100)' } } }) {
  const snapshot = workbookToNative(createWorkbook());
  snapshot.sheets.sheet1.cellData = cells;
  return nativeToWorkbook(snapshot, 'sheet1');
}
function deepFreeze(object) {
  Object.values(object).forEach(value => { if (value && typeof value === 'object') deepFreeze(value); });
  return Object.freeze(object);
}

test('real pinned Univer calculates advanced formulas, references, errors and spill cells without changing the source', async () => {
  const snapshot = workbookToNative(createWorkbook());
  snapshot.sheets.sheet1.cellData = {
    0: {
      0: { f: '=LOG10(100)' }, 1: { f: '=1/0' }, 2: { f: '="#DIV/0!"' },
      3: { f: '=FALSE()' }, 4: { f: '=IF(TRUE(),"",1)' }, 5: { f: '=SEQUENCE(2,2)' },
      8: { f: '=F2+G2' }, 9: { f: '=NO_SUCH_FUNCTION(1)' }, 10: { f: "='Other'!A1+1" },
      11: { f: '=2+3', v: 999, t: 2 },
    },
    3: { 5: { f: '=1/SEQUENCE(1,2,0)' } },
  };
  snapshot.sheets.other = { ...structuredClone(snapshot.sheets.sheet1), id: 'other', name: 'Other', cellData: { 0: { 0: { v: 41, t: 2 } } } };
  snapshot.sheetOrder.push('other');
  const model = nativeToWorkbook(snapshot, 'sheet1');
  const before = structuredClone(model);
  deepFreeze(model);
  const results = await calculateSpreadsheetPreview(model, { createRuntime: createPreviewFormulaRuntime });
  const engine = createFormulaEngine(model, { previewResults: results });
  for (const [address, value] of [['A1', 2], ['C1', '#DIV/0!'], ['D1', false], ['E1', ''], ['F1', 1], ['G1', 2], ['F2', 3], ['G2', 4], ['I1', 7], ['K1', 42], ['L1', 5], ['G4', 1]]) {
    assert.equal(engine.getCell('sheet1', address).value, value, address);
    assert.equal(engine.getCell('sheet1', address).error, undefined, address);
    assert.equal(engine.getCell('sheet1', address).calculationState, 'calculated', address);
  }
  assert.equal(engine.getCell('sheet1', 'B1').error, '#DIV/0!');
  assert.equal(engine.getCell('sheet1', 'F4').error, '#DIV/0!');
  assert.equal(engine.getCell('sheet1', 'J1').error, '#NAME?');
  assert.deepEqual(model, before);
  assert.equal(requiresSpreadsheetCalculation(model), true);
  setSpreadsheetPreviewResults(model, results);
  assert.equal(requiresSpreadsheetCalculation(model), false);
});

test('real pinned Univer recalculates structured table references from saved native resources', async () => {
  const snapshot = workbookToNative(createWorkbook());
  snapshot.sheets.sheet1.cellData = {
    0: { 0: { v: '任务', t: 1 }, 1: { v: '数量', t: 1 }, 3: { f: '=SUM(TasksData[数量])' }, 4: { f: '=COUNTIF(TasksData[数量],">2")' } },
    1: { 0: { v: '甲', t: 1 }, 1: { v: 3, t: 2 } },
    2: { 0: { v: '乙', t: 1 }, 1: { v: 7, t: 2 } },
    3: { 0: { v: '丙', t: 1 }, 1: { v: 1, t: 2 } },
  };
  snapshot.resources = [{ name: 'SHEET_TABLE_PLUGIN', data: JSON.stringify({ sheet1: { tables: [{
    id: 'native_tasks', name: 'TasksData',
    range: { startRow: 0, endRow: 3, startColumn: 0, endColumn: 1 },
    columns: [{ id: 'task', displayName: '任务' }, { id: 'amount', displayName: '数量' }],
    options: { showHeader: true, showFooter: false }, filters: {},
  }], tableFilteredOutRows: [] } }) }];
  const model = nativeToWorkbook(snapshot, 'sheet1');
  const before = structuredClone(model);
  deepFreeze(model);
  const results = await calculateSpreadsheetPreview(model, { createRuntime: createPreviewFormulaRuntime });
  const engine = createFormulaEngine(model, { previewResults: results });
  for (const [address, expected] of [['D1', 11], ['E1', 2]]) {
    assert.equal(engine.getCell('sheet1', address).value, expected, address);
    assert.equal(engine.getCell('sheet1', address).error, undefined, address);
    assert.equal(engine.getCell('sheet1', address).calculationState, 'calculated', address);
  }
  assert.deepEqual(model, before, 'preview calculation cannot alter the saved table resource or cells');
});

test('saved native caches need no worker, while missing outputs remain unavailable', () => {
  const cached = nativeModel({ 0: { 0: { f: '=0', v: 0, t: 2 } } });
  assert.equal(requiresSpreadsheetCalculation(cached), false);
  const missing = nativeModel();
  const result = collectSpreadsheetPreviewResults(missing, { sheets: { sheet1: { cellData: {} } } });
  assert.equal(result.sheet1.A1.calculationState, 'unavailable');
  assert.match(result.sheet1.A1.warning, /未返回/);
});

function stalledRuntime(disposals) {
  return () => ({ api: { getFormula: () => ({ executeCalculation() {}, onCalculationResultApplied: () => new Promise(() => {}) }) }, workbook: { save() { throw new Error('must not save unfinished results'); } }, dispose: () => disposals.push(true) });
}

test('headless timeout and cancellation always dispose the isolated engine', async () => {
  const disposed = [];
  await assert.rejects(calculateSpreadsheetPreview(nativeModel(), { createRuntime: stalledRuntime(disposed), timeout: 5 }), /超时/);
  assert.equal(disposed.length, 1);
  const controller = new AbortController();
  const waiting = calculateSpreadsheetPreview(nativeModel(), { createRuntime: stalledRuntime(disposed), signal: controller.signal });
  controller.abort();
  await assert.rejects(waiting, { name: 'AbortError' });
  assert.equal(disposed.length, 2);
  await assert.rejects(calculateSpreadsheetPreview(nativeModel(), { createRuntime: () => { throw new Error('must not create'); }, signal: controller.signal }), { name: 'AbortError' });
});

function fakeWorker() {
  return { terminated: false, payload: null, postMessage(payload) { this.payload = structuredClone(payload); }, terminate() { this.terminated = true; } };
}

test('worker results are ephemeral and one viewport abort cannot cancel another', async () => {
  const model = nativeModel();
  const before = structuredClone(model);
  const first = fakeWorker(), second = fakeWorker(), controller = new AbortController();
  const cancelled = recalculateSpreadsheetPreview(model, { workerFactory: () => first, signal: controller.signal });
  const pending = recalculateSpreadsheetPreview(model, { workerFactory: () => second });
  controller.abort();
  await assert.rejects(cancelled, { name: 'AbortError' });
  assert.equal(first.terminated, true);
  assert.equal(second.terminated, false);
  const results = { sheet1: { A1: { value: 2, calculationState: 'calculated' } } };
  second.onmessage({ data: { ok: true, results } });
  assert.equal(await pending, results);
  assert.equal(second.terminated, true);
  assert.equal(second.onmessage, null);
  assert.deepEqual(model, before);
});

test('worker load failures, engine errors, invalid responses and timeout do not become empty successes', async () => {
  for (const mode of ['load', 'engine', 'invalid', 'timeout']) {
    const worker = fakeWorker();
    const pending = recalculateSpreadsheetPreview(nativeModel(), { workerFactory: () => worker, timeout: mode === 'timeout' ? 5 : 1000 });
    if (mode === 'load') worker.onerror({ preventDefault() {} });
    if (mode === 'engine') worker.onmessage({ data: { ok: false, error: '真实计算失败' } });
    if (mode === 'invalid') worker.onmessage({ data: { ok: true } });
    await assert.rejects(pending, /计算|引擎/);
    assert.equal(worker.terminated, true, mode);
  }
});

test('preview workers are bounded and cancelling queued or active work does not cancel other views', async () => {
  const controllers = Array.from({ length: 5 }, () => new AbortController());
  const workers = [], started = [];
  let active = 0, maximum = 0;
  const result = { sheet1: { A1: { value: 2, calculationState: 'calculated' } } };
  const jobs = controllers.map((controller, index) => recalculateSpreadsheetPreview(nativeModel(), {
    signal: controller.signal,
    workerFactory: () => {
      started.push(index); maximum = Math.max(maximum, ++active);
      const worker = workers[index] = fakeWorker();
      const terminate = worker.terminate.bind(worker);
      worker.terminate = () => { if (!worker.terminated) active--; terminate(); };
      return worker;
    },
  }));
  try {
    assert.deepEqual(started, [0, 1], 'only two engine instances can start at once');
    const queuedCancelled = assert.rejects(jobs[2], { name: 'AbortError' });
    controllers[2].abort(); await queuedCancelled;
    assert.equal(workers[2], undefined, 'a cancelled queued view must never construct a worker');
    const activeCancelled = assert.rejects(jobs[0], { name: 'AbortError' });
    controllers[0].abort(); await activeCancelled;
    assert.deepEqual(started, [0, 1, 3]);
    assert.equal(workers[1].terminated, false, 'the other active subscriber stays alive');
    workers[1].onmessage({ data: { ok: true, results: result } });
    assert.equal(await jobs[1], result);
    assert.deepEqual(started, [0, 1, 3, 4]);
    for (const index of [3, 4]) workers[index].onmessage({ data: { ok: true, results: result } });
    assert.deepEqual(await Promise.all([jobs[3], jobs[4]]), [result, result]);
    assert.equal(maximum, 2); assert.equal(active, 0);
  } finally {
    controllers.forEach(controller => controller.abort());
    await Promise.allSettled(jobs);
  }
});
