import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkbook } from '../public/core/spreadsheet.js';
import { workbookToNative, nativeToWorkbook } from '../public/core/spreadsheet-adapter.js';
import { createFormulaEngine, formatCellValue, setSpreadsheetPreviewResults, getSpreadsheetPreviewResults, getSpreadsheetPreviewRevision } from '../public/core/spreadsheet-formula.js';

function nativeCells(cells) {
  const snapshot = workbookToNative(createWorkbook());
  snapshot.sheets.sheet1.cellData = { 0: cells };
  return nativeToWorkbook(snapshot, 'sheet1');
}

test('saved native numbers, booleans and empty strings are ordinary formula values', () => {
  const model = nativeCells({
    0: { f: '=LOG10(100)', v: 2, t: 2 },
    1: { f: '=0', v: 0, t: 2 },
    2: { f: '=FALSE()', v: 0, t: 3 },
    3: { f: '=IF(TRUE(),"",1)', v: '', t: 1 },
  });
  const engine = createFormulaEngine(model);
  for (const [address, value] of [['A1', 2], ['B1', 0], ['C1', false], ['D1', '']]) {
    const result = engine.getCell('sheet1', address);
    assert.equal(result.value, value);
    assert.equal(result.calculationState, 'saved');
    assert.equal(result.warning, undefined);
    assert.equal(result.error, undefined);
  }
});

test('typed native cached formula errors remain errors, while identical string values remain text', () => {
  const model = nativeCells({ 0: { f: '=1/0', v: '#DIV/0!', t: 1 }, 1: { f: '="#DIV/0!"', v: '#DIV/0!', t: 4 } });
  const engine = createFormulaEngine(model);
  const failure = engine.getCell('sheet1', 'A1');
  assert.equal(failure.error, '#DIV/0!');
  assert.equal(failure.calculationState, 'error');
  assert.equal(formatCellValue(model.sheets[0].cells.A1, failure), '#DIV/0!');
  assert.equal(engine.getCell('sheet1', 'B1').error, undefined);
  assert.equal(engine.getCell('sheet1', 'B1').value, '#DIV/0!');
});

test('native missing or null caches await the real engine instead of the limited interpreter', () => {
  const model = nativeCells({ 0: { f: '=LOG10(100)' }, 1: { f: '=LOG10(100)', v: null }, 2: { f: '=1+1', v: null } });
  const engine = createFormulaEngine(model);
  for (const address of ['A1', 'B1', 'C1']) {
    const result = engine.getCell('sheet1', address);
    assert.equal(result.calculationState, 'pending');
    assert.equal(result.error, undefined);
    assert.equal(result.value, null);
    assert.match(result.warning, /计算/);
  }
});

test('legacy formula errors and unsupported cached results have different calculation states', () => {
  const model = createWorkbook();
  model.sheets[0].cells = { A1: { value: null, formula: '=1/0' }, B1: { value: null, formula: '=UNSUPPORTED(1)', cachedValue: 77 } };
  const engine = createFormulaEngine(model);
  assert.equal(engine.getCell('sheet1', 'A1').calculationState, 'error');
  assert.equal(engine.getCell('sheet1', 'A1').error, '#DIV/0!');
  const unsupported = engine.getCell('sheet1', 'B1');
  assert.equal(unsupported.calculationState, 'unavailable');
  assert.equal(unsupported.cached, 77);
  assert.match(unsupported.warning, /未重算/);
});

test('ephemeral preview results are consumed without altering the original native snapshot', () => {
  const model = nativeCells({ 0: { f: '=LOG10(100)', v: null } });
  const before = JSON.stringify(model);
  const previewResults = { sheet1: { A1: { value: 2, calculationState: 'calculated' }, B1: { value: 3, calculationState: 'calculated' } } };
  const engine = createFormulaEngine(model, { previewResults });
  assert.equal(engine.getCell('sheet1', 'A1').value, 2);
  assert.equal(engine.getCell('sheet1', 'B1').value, 3);
  assert.equal(JSON.stringify(model), before);
});

test('failed preview calculation reports unavailable only for missing caches', () => {
  const model = nativeCells({ 0: { f: '=LOG10(100)', v: null }, 1: { f: '=LOG10(100)', v: 2, t: 2 } });
  const engine = createFormulaEngine(model, { calculationState: 'unavailable', calculationWarning: '计算超时，请在工作簿中检查公式' });
  assert.equal(engine.getCell('sheet1', 'A1').calculationState, 'unavailable');
  assert.match(engine.getCell('sheet1', 'A1').warning, /超时/);
  assert.equal(engine.getCell('sheet1', 'B1').value, 2);
  assert.equal(engine.getCell('sheet1', 'B1').warning, undefined);
});


test('registered preview results are shared by readers and cleared without persisted changes', () => {
  const model = nativeCells({ 0: { f: '=LOG10(100)', v: null } });
  const before = JSON.stringify(model);
  const initialRevision = getSpreadsheetPreviewRevision(model);
  const results = { sheet1: { A1: { value: 2, calculationState: 'calculated' } } };
  assert.equal(getSpreadsheetPreviewResults(model), undefined);
  setSpreadsheetPreviewResults(model, results);
  assert.equal(getSpreadsheetPreviewResults(model), results);
  const revision = getSpreadsheetPreviewRevision(model);
  assert.notEqual(revision, initialRevision);
  assert.equal(createFormulaEngine(model).getCell('sheet1', 'A1').value, 2);
  assert.equal(createFormulaEngine(model, { previewResults: null }).getCell('sheet1', 'A1').value, 2);
  assert.equal(createFormulaEngine(model, { previewResults: { sheet1: { A1: { value: 9 } } } }).getCell('sheet1', 'A1').value, 9);
  assert.equal(createFormulaEngine(structuredClone(model)).getCell('sheet1', 'A1').calculationState, 'pending');
  setSpreadsheetPreviewResults(model, null);
  assert.equal(getSpreadsheetPreviewResults(model), undefined);
  assert.notEqual(getSpreadsheetPreviewRevision(model), revision);
  assert.equal(createFormulaEngine(model).getCell('sheet1', 'A1').calculationState, 'pending');
  assert.equal(JSON.stringify(model), before);
});
