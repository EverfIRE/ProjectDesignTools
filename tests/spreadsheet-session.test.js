import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { createWorkbook, normalizeWorkbook } from '../public/core/spreadsheet.js';
import { workbookToNative, nativeToWorkbook } from '../public/core/spreadsheet-adapter.js';
import { createSpreadsheetSession, closeSpreadsheetEditor, installSpreadsheetPublicApi, isSpreadsheetContentMutation, receiveSpreadsheetWorkbook } from '../public/spreadsheet-session.js';

const nextTurn = () => new Promise(resolve => setImmediate(resolve));
function deferred() { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; }
function fixture(hooks = {}) {
  const workbook = createWorkbook(), snapshot = workbookToNative(workbook), calls = [], states = [];
  let listener = () => {}, editable, locked, disposed = false;
  const mutate = (row, column, cell) => { (snapshot.sheets.sheet1.cellData[row] ??= {})[column] = cell; listener('changed'); };
  const engine = {
    subscribe(fn) { listener = fn; return () => { listener = () => {}; calls.push('unsubscribe'); }; },
    async commitEditing() { calls.push('commit'); await hooks.commit?.({ snapshot, mutate, emit: event => listener(event) }); },
    async waitForCalculation() { calls.push('calculate'); await hooks.calculate?.({ snapshot, mutate }); },
    snapshot() { calls.push('snapshot'); return structuredClone(snapshot); },
    activeSheet: () => 'sheet1',
    setEditable(value) { editable = value; }, setLocked(value) { locked = value; }, setBusy() {},
    readRange(id, range, raw) { const rows = []; for (let r = range.startRow; r <= range.endRow; r++) { const row = []; for (let c = range.startColumn; c <= range.endColumn; c++) row.push(raw ? snapshot.sheets[id].cellData[r]?.[c] ?? null : snapshot.sheets[id].cellData[r]?.[c]?.v ?? null); rows.push(row); } return rows; },
    writeRange(id, range, values) { calls.push('write'); for (let r = 0; r < values.length; r++) for (let c = 0; c < values[r].length; c++) mutate(range.startRow + r, range.startColumn + c, { v: values[r][c] }); },
    editWorkbook: callback => callback({ mutate, snapshot }),
    dispose() { disposed = true; calls.push('dispose'); },
  };
  const session = createSpreadsheetSession({ workbook, engine, opaqueResources: [{ name: 'UNLOADED_PLUGIN', data: 'opaque unchanged' }], onState: state => states.push(state) });
  return { session, snapshot, calls, states, mutate, emit: event => listener(event), get editable() { return editable; }, get locked() { return locked; }, get disposed() { return disposed; } };
}

test('save commits the active cell and awaits applied calculations before capturing and persisting', async () => {
  const editing = deferred(), calculation = deferred();
  const f = fixture({ commit: async ({ mutate, emit }) => { await editing.promise; mutate(0, 0, { f: '=SUM(B1:B2)' }); emit('edited'); }, calculate: async ({ snapshot }) => { await calculation.promise; snapshot.sheets.sheet1.cellData[0][0].v = 9; } });
  f.emit('editing'); let persisted;
  const saving = f.session.save(async value => { f.calls.push('persist'); persisted = value; });
  await nextTurn(); assert.deepEqual(f.calls, ['commit']); assert.equal(f.session.isBusy(), true);
  await assert.rejects(f.session.writeRange('sheet1', 'B1', [[1]]), /正在处理/);
  editing.resolve(); await nextTurn(); assert.deepEqual(f.calls, ['commit', 'calculate']); assert.equal(f.locked, true); assert.equal(persisted, undefined);
  calculation.resolve(); await saving;
  assert.deepEqual(f.calls, ['commit', 'calculate', 'snapshot', 'persist']);
  assert.equal(persisted.sheets[0].cells.A1.cachedValue, 9); assert.equal(persisted.native.snapshot.resources[0].data, 'opaque unchanged');
  assert.equal(f.session.isDirty(), false); assert.equal(f.session.isBusy(), false); assert.equal(f.editable, true);
  f.session.dispose();
});

test('calculation failure retains the draft and permission revocation prevents a queued save', async () => {
  const failed = fixture({ calculate: () => { throw new Error('calculation timed out'); } }); failed.mutate(0, 0, { v: 1 });
  let writes = 0; await assert.rejects(failed.session.save(() => { writes++; }), /timed out/);
  assert.equal(writes, 0); assert.equal(failed.session.isDirty(), true); assert.equal(failed.session.isBusy(), false); failed.session.dispose();
  const barrier = deferred(), revoked = fixture({ calculate: () => barrier.promise }); revoked.mutate(0, 0, { v: 'draft' });
  const saving = revoked.session.save(() => { writes++; }); await nextTurn(); revoked.session.setEditable(false); barrier.resolve();
  await assert.rejects(saving, /只读/); assert.equal(writes, 0); assert.equal(revoked.editable, false); assert.equal(revoked.session.isDirty(), true);
  await assert.rejects(revoked.session.writeRange('sheet1', 'A1', [['blocked']]), /只读/);
  await assert.rejects(revoked.session.editWorkbook(() => { writes++; }), /只读/);
  assert.equal((await revoked.session.flush()).sheets[0].cells.A1.value, 'draft'); revoked.session.dispose();
});

test('late acknowledgement cannot clear newer edits, and disposed saves cannot update a replacement', async () => {
  const f = fixture(); f.mutate(0, 0, { v: 'submitted' }); let submitted;
  await assert.rejects(f.session.save(value => { submitted = value; throw new Error('pending acknowledgement'); }), /pending/);
  f.mutate(0, 0, { v: 'newer draft' }); f.session.acknowledge(submitted);
  assert.equal(f.session.isDirty(), true); assert.equal((await f.session.flush()).sheets[0].cells.A1.value, 'newer draft');
  f.session.acknowledge(submitted); assert.equal(f.session.isDirty(), true);
  const pending = deferred(), saving = f.session.save(() => pending.promise); await nextTurn(); f.session.dispose();
  const stateCount = f.states.length; pending.resolve(); await assert.rejects(saving, /关闭/);
  assert.equal(f.states.length, stateCount); assert.equal(f.disposed, true); await assert.rejects(f.session.flush(), /关闭/);
});

test('range APIs validate A1 and rectangular input, preserve metadata, and allow Facade edits through the same guards', async () => {
  const f = fixture();
  await f.session.writeRange('sheet1', '$A$1:B2', [[1, true], ['中文', null]]);
  assert.deepEqual(await f.session.readRange('sheet1', 'A1:B2'), [[1, true], ['中文', null]]);
  const raw = await f.session.readRange('sheet1', 'A1', { raw: true }); raw[0][0].v = 99;
  assert.equal((await f.session.readRange('sheet1', 'A1'))[0][0], 1, 'returned data is detached');
  for (const [range, value] of [['B1:A1', [[1]]], ['A5001', [[1]]], ['A1:B1', [[1]]], ['A1', [[Infinity]]], ['A1', [[{ f: '=1' }]]]]) await assert.rejects(f.session.writeRange('sheet1', range, value));
  const changed = await f.session.editWorkbook(({ mutate }) => mutate(1, 1, { f: '=1+1', v: 2, s: { bl: 1 } }));
  assert.equal(changed.sheets[0].cells.B2.formula, '=1+1'); assert.equal(changed.sheets[0].cells.B2.style.bold, true);
  assert.equal(changed.native.snapshot.resources[0].name, 'UNLOADED_PLUGIN');
  assert.equal(f.session.isDirty(), true); f.session.dispose();
});

test('formula-only and foreign unit mutations do not dirty the workbook; Escape clears an uncommitted draft', () => {
  assert.equal(isSpreadsheetContentMutation({ id: 'sheet.mutation.set-range-values', params: { unitId: 'book' }, options: { applyFormulaCalculationResult: true } }, 'book'), false);
  assert.equal(isSpreadsheetContentMutation({ id: 'sheet.mutation.set-range-values', params: { unitId: 'another' } }, 'book'), false);
  assert.equal(isSpreadsheetContentMutation({ id: 'formula.mutation.set-formula-data', params: { unitId: 'book' } }, 'book'), false);
  assert.equal(isSpreadsheetContentMutation({ id: 'sheet.mutation.set-range-values', params: { unitId: 'book' } }, 'book'), true);
  const f = fixture(); f.emit('editing'); assert.equal(f.session.isDirty(), true); f.emit('edited'); assert.equal(f.session.isDirty(), false); f.session.dispose();
});

test('the actual close contract awaits capture and rechecks a newly pending host save', async () => {
  const barrier = deferred(); let captured = false, pending = false, destroyed = 0, prompts = 0;
  const options = { isDisposed: () => false, isBusy: () => false, flush: async () => { await barrier.promise; captured = true; }, beforeClose: () => !pending, isDirty: () => true, confirmDiscard: () => { prompts++; assert.equal(captured, true); return false; }, destroy: () => { destroyed++; }, announce() {} };
  const closing = closeSpreadsheetEditor(options); await nextTurn(); assert.equal(prompts, 0); pending = true; barrier.resolve();
  assert.equal(await closing, false); assert.equal(prompts, 0); assert.equal(destroyed, 0);
  pending = false; assert.equal(await closeSpreadsheetEditor(options), false); assert.equal(prompts, 1);
  assert.equal(await closeSpreadsheetEditor({ ...options, isBusy: () => true }), false); assert.equal(prompts, 1);
  assert.equal(await closeSpreadsheetEditor({ ...options, confirmDiscard: () => true }), true); assert.equal(destroyed, 1);
});

test('an invalid snapshot offers explicit discard without trapping or silently destroying the recovery editor', async () => {
  let destroyed = 0, prompts = 0;
  const options = { isDisposed: () => false, isBusy: () => false, flush: async () => { throw new Error('超过容量'); }, isDirty: () => true, confirmDiscard: message => { prompts++; assert.match(message, /无法生成完整快照/); return false; }, destroy: () => { destroyed++; }, announce() {} };
  assert.equal(await closeSpreadsheetEditor(options), false); assert.equal(destroyed, 0); assert.equal(prompts, 1);
  assert.equal(await closeSpreadsheetEditor({ ...options, confirmDiscard: () => true }), true); assert.equal(destroyed, 1);
});

test('public API coexists with the frozen automation bridge and delegates through guarded editor methods', async () => {
  const original = Object.freeze({ version: 'automation', sentinel: true }), target = { WenShu: original }, calls = [];
  const editor = { id: 'one', isDirty: () => true, isBusy: () => false, flush: async () => ({ workbook: true }), getWorkbook: () => ({ saved: true }), readRange: (...args) => calls.push(['read', ...args]), writeRange: (...args) => calls.push(['write', ...args]), editWorkbook: callback => callback('facade'), save: async () => true, export: options => options };
  const sessions = new Map([['one', editor]]), api = installSpreadsheetPublicApi(target, sessions, () => 'one');
  assert.equal(target.WenShu, original); assert.equal(Object.isFrozen(api), true); assert.equal(target.WenShuSpreadsheets, api);
  assert.deepEqual(await api.getWorkbook(), { workbook: true }); await api.writeRange('sheet1', 'A1', [[2]]); assert.equal(calls[0][0], 'write');
  assert.equal(await api.editWorkbook(facade => facade), 'facade'); assert.deepEqual(await api.save(), { saved: true });
  sessions.delete('one'); assert.throws(() => api.getWorkbook(), /先打开/);
});

test('iframe workbook transfers clone into the receiving realm without relaxing unsafe-data validation', () => {
  const workbook = nativeToWorkbook(workbookToNative(createWorkbook()));
  const foreign = vm.runInNewContext('JSON.parse(serialized)', { serialized: JSON.stringify(workbook) });
  assert.notEqual(Object.getPrototypeOf(foreign), Object.prototype);
  assert.throws(() => normalizeWorkbook(foreign), /对象/);
  assert.deepEqual(receiveSpreadsheetWorkbook(foreign), workbook);
  const bad = vm.runInNewContext('JSON.parse(serialized)', { serialized: JSON.stringify(workbook).replace('"styles":{}', '"styles":{"__proto__":{}}') });
  assert.throws(() => receiveSpreadsheetWorkbook(bad), /不安全/);
  const f = fixture(); assert.doesNotThrow(() => f.session.acknowledge(foreign)); f.session.dispose();
});


test('Facade guarded callbacks receive a fresh isolated capture after the input and calculation barrier', async () => {
  let first = true;
  const f = fixture({ commit: ({ mutate }) => { if (first) { first = false; mutate(0, 0, { v: 'latest engine row' }); } } });
  const value = await f.session.editWorkbook((facade, captured) => {
    assert.equal(captured.sheets[0].cells.A1.value, 'latest engine row');
    assert.equal(captured.native.snapshot.sheets.sheet1.cellData[0][0].v, 'latest engine row');
    captured.sheets[0].cells.A1.value = 'mutating a guard snapshot cannot change the engine';
    facade.mutate(0, 1, { v: 'guarded update' });
  });
  assert.equal(value.sheets[0].cells.A1.value, 'latest engine row');
  assert.equal(value.sheets[0].cells.B1.value, 'guarded update');
  assert.equal(f.session.isDirty(), true);
  f.session.dispose();
});
