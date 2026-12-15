import test from 'node:test';
import assert from 'node:assert/strict';
import { Workbook } from '@univerjs/core';
import { LexerTreeBuilder } from '@univerjs/engine-formula';
import { createWorkbook, normalizeWorkbook, cellAddress } from '../public/core/spreadsheet.js';
import { workbookToNative, nativeToWorkbook } from '../public/core/spreadsheet-adapter.js';
import { setCellInputs, clearCells, formatCells } from '../public/core/spreadsheet-edit.js';
import { canonicalStyle, NATIVE_RESOURCE_NAMES, splitNativeResources, restoreNativeResources } from '../public/core/spreadsheet-native.js';

const emptySnapshot = () => workbookToNative(createWorkbook());
const a1 = { startRow: 0, endRow: 0, startColumn: 0, endColumn: 0 };

test('submitting unchanged native formulas retains present, false and null caches', () => {
  const snapshot = emptySnapshot();
  snapshot.sheets.sheet1.cellData = {
    0: { 0: { f: '=1+1', v: 2 } },
    1: { 0: { f: '=FALSE()', t: 3, v: 0 } },
    2: { 0: { f: '=UNSUPPORTED()', v: null } },
    3: { 0: { f: '=2+2' } },
  };
  const original = nativeToWorkbook(snapshot);
  const result = setCellInputs(original, 'sheet1', Object.entries(original.sheets[0].cells).map(([address, cell]) => [address, cell.formula]));
  assert.deepEqual(result, original);
  assert.deepEqual(workbookToNative(result), snapshot);
  const formatted = formatCells(original, 'sheet1', a1, { bold: true });
  assert.equal(formatted.sheets[0].cells.A1.cachedValue, 2, 'formatting does not invalidate calculated values');
  assert.equal(formatted.native.snapshot.sheets.sheet1.cellData[0][0].v, 2);
});

test('compatibility value edits invalidate native formula caches in every sheet', () => {
  const snapshot = emptySnapshot();
  snapshot.sheets.sheet1.cellData = { 0: { 0: { v: 1 }, 1: { f: '=A1+1', v: 2 } } };
  snapshot.sheetOrder.push('sheet2');
  snapshot.sheets.sheet2 = { ...structuredClone(snapshot.sheets.sheet1), id: 'sheet2', name: '另页', cellData: { 0: { 0: { f: "='工作表1'!A1", v: 1 } } } };
  const original = nativeToWorkbook(snapshot);
  const result = setCellInputs(original, 'sheet1', [['A1', '9']]);
  assert.equal(result.sheets[0].cells.A1.value, 9);
  for (const [index, address, row, column] of [[0, 'B1', 0, 1], [1, 'A1', 0, 0]]) {
    assert.equal(Object.hasOwn(result.sheets[index].cells[address], 'cachedValue'), false);
    const id = result.sheets[index].id;
    assert.equal(Object.hasOwn(result.native.snapshot.sheets[id].cellData[row][column], 'v'), false);
  }
  assert.deepEqual(workbookToNative(original), snapshot, 'the caller retains its original workbook');
  assert.deepEqual(normalizeWorkbook(JSON.parse(JSON.stringify(result))), result);
});

for (const [name, edit] of [
  ['replace with a value', workbook => setCellInputs(workbook, 'sheet1', [['A1', '100']])],
  ['replace with a different formula', workbook => setCellInputs(workbook, 'sheet1', [['A1', '=B1*100']])],
  ['clear contents', workbook => clearCells(workbook, 'sheet1', a1)],
  ['clear contents and formats', workbook => clearCells(workbook, 'sheet1', a1, { formats: true })],
]) test(`editing a shared formula anchor preserves follower formulas: ${name}`, () => {
  const snapshot = emptySnapshot();
  snapshot.styles.detail = { ff: '宋体', fs: 18, bd: { b: { s: 1 } } };
  snapshot.sheets.sheet1.cellData = {
    0: { 0: { f: '=B1+$C$2', si: 'group', ref: 'A1:A3', v: 2 }, 3: { p: { body: { dataStream: '保留富文本\r\n', textRuns: [{ st: 0, ed: 5, ts: { bl: 1 } }] } } } },
    1: { 0: { si: 'group', v: 3, s: 'detail', custom: { keep: 'follower metadata' } } },
    2: { 0: { si: 'group', v: 4 } },
  };
  snapshot.resources = [{ name: 'UNLOADED_PLUGIN', data: '{"keep":"规则原文"}' }];
  const original = nativeToWorkbook(snapshot);
  const result = edit(original);
  for (const [address, row, formula] of [['A2', 1, '=B2+$C$2'], ['A3', 2, '=B3+$C$2']]) {
    assert.equal(result.sheets[0].cells[address].formula, formula);
    const nativeCell = result.native.snapshot.sheets.sheet1.cellData[row][0];
    assert.equal(nativeCell.f, formula);
    assert.equal(Object.hasOwn(nativeCell, 'si'), false, 'no follower references a removed anchor');
    assert.equal(Object.hasOwn(nativeCell, 'v'), false, 'the old cached result is not presented as current');
  }
  assert.equal(result.native.snapshot.sheets.sheet1.cellData[1][0].s, 'detail');
  assert.deepEqual(result.native.snapshot.sheets.sheet1.cellData[1][0].custom, { keep: 'follower metadata' });
  assert.deepEqual(result.native.snapshot.sheets.sheet1.cellData[0][3], snapshot.sheets.sheet1.cellData[0][3]);
  assert.deepEqual(result.native.snapshot.resources, snapshot.resources);
  assert.deepEqual(workbookToNative(original), snapshot);
  assert.deepEqual(nativeToWorkbook(workbookToNative(result)), result);
});

const inheritedStyleCases = [
  ['column', (sheet, style) => { sheet.columnData[0] = { s: style, w: 175, hd: 1 }; }],
  ['row', (sheet, style) => { sheet.rowData[0] = { s: style, h: 37, hd: 1 }; }],
  ['worksheet', (sheet, style) => { sheet.defaultStyle = style; }],
];
for (const [name, apply] of inheritedStyleCases) {
  test(`writing an empty cell retains effective ${name} formatting`, t => {
    const snapshot = emptySnapshot();
    snapshot.styles.inherited = { bl: 1, it: 1, bg: { rgb: '#ABCDEF' }, n: { pattern: '0.00' }, ff: '宋体' };
    apply(snapshot.sheets.sheet1, 'inherited');
    const upstream = new Workbook(structuredClone(snapshot), { warn() {} });
    t.after(() => upstream.dispose());
    const effective = upstream.getSheetBySheetId('sheet1').getComposedCellStyle(0, 0);
    const result = setCellInputs(nativeToWorkbook(snapshot), 'sheet1', [['A1', '7']]);
    assert.equal(result.sheets[0].cells.A1.value, 7);
    assert.deepEqual(result.sheets[0].cells.A1.style, canonicalStyle(effective));
    assert.equal(result.sheets[0].cells.A1.numberFormat, effective.n.pattern);
    for (const key of ['columnData', 'rowData', 'defaultStyle']) assert.deepEqual(result.native.snapshot.sheets.sheet1[key], snapshot.sheets.sheet1[key]);
    assert.deepEqual(result.native.snapshot.styles, snapshot.styles);
  });

  test(`an empty cell with inherited ${name} text format preserves leading zeros`, () => {
    const snapshot = emptySnapshot();
    apply(snapshot.sheets.sheet1, { n: { pattern: '@' } });
    const result = setCellInputs(nativeToWorkbook(snapshot), 'sheet1', [['A1', '00123']]);
    assert.equal(result.sheets[0].cells.A1.value, '00123');
    assert.equal(result.sheets[0].cells.A1.numberFormat, '@');
    assert.equal(result.native.snapshot.sheets.sheet1.cellData[0][0].v, '00123');
  });
}

test('value-only edits preserve native inheritance and existing local overrides', t => {
  const snapshot = emptySnapshot();
  snapshot.sheets.sheet1.columnData[0] = { s: { bl: 1, n: { pattern: '@' } } };
  snapshot.sheets.sheet1.cellData = { 1: { 0: { v: '已有局部格式', s: { bl: 1, n: { pattern: '@' } } } } };
  const result = setCellInputs(nativeToWorkbook(snapshot), 'sheet1', [['A1', '00123']]);
  const upstream = new Workbook(workbookToNative(result), { warn() {} });
  t.after(() => upstream.dispose());
  const sheet = upstream.getSheetBySheetId('sheet1');
  sheet.setColumnStyle(0, { bl: 0, n: { pattern: 'General' } });
  assert.equal(sheet.getCell(0, 0).v, '00123');
  assert.equal(sheet.getComposedCellStyle(0, 0).bl, 0, 'newly occupied cells still inherit later column changes');
  assert.equal(sheet.getComposedCellStyle(0, 0).n.pattern, 'General');
  assert.equal(sheet.getComposedCellStyle(1, 0).bl, 1, 'unrelated explicit cell styles are preserved');
  assert.equal(sheet.getComposedCellStyle(1, 0).n.pattern, '@');
});

test('shared formula projection agrees with the pinned Univer lexer on sheet names, functions and whole ranges', () => {
  const lexer = new LexerTreeBuilder();
  try {
    for (const [formula, rowOffset, columnOffset] of [
      ['=Q1.2024!B1', 1, 0],
      ['=LOG10 (B1)', 1, 0],
      ['=SUM(1:1)', 1, 0],
      ['=SUM(A:A)', 0, 1],
      ['=SUM($1:2)+SUM($A:B)', 1, 1],
      ['="A1"&\'页\'\'名\'!$C2', 1, 1],
    ]) {
      const snapshot = emptySnapshot();
      const cells = snapshot.sheets.sheet1.cellData = { 0: { 0: { f: formula, si: 'shared', v: 9 } } };
      (cells[rowOffset] ??= {})[columnOffset] = { si: 'shared', v: 10 };
      const result = nativeToWorkbook(snapshot);
      const projected = result.sheets[0].cells[cellAddress(rowOffset, columnOffset)].formula;
      // Normalize optional sheet quoting with the independent upstream lexer.
      assert.equal(lexer.moveFormulaRefOffset(projected, 0, 0), lexer.moveFormulaRefOffset(formula, columnOffset, rowOffset), formula);
      assert.deepEqual(workbookToNative(result), snapshot, 'reading never rewrites the source snapshot');
    }
  } finally { lexer.dispose(); }
});

test('empty real plugin resources load while unknown resources remain opaque through saves', () => {
  const snapshot = emptySnapshot();
  const opaque = { name: 'CUSTOM_UNLOADED_PLUGIN', data: '(()=>{throw new Error("must remain data")})()', custom: { format: 7 } };
  snapshot.resources = [...NATIVE_RESOURCE_NAMES.map(name => ({ name, data: '' })), opaque];
  const validated = nativeToWorkbook(snapshot);
  const { snapshot: runtime, opaqueResources } = splitNativeResources(workbookToNative(validated));
  assert.deepEqual(runtime.resources.map(resource => resource.name), NATIVE_RESOURCE_NAMES);
  assert.deepEqual(opaqueResources, [opaque]);
  runtime.resources.find(resource => resource.name === 'SHEET_FILTER_PLUGIN').data = '{"sheet1":{"ref":{"startRow":0,"endRow":2,"startColumn":0,"endColumn":1},"filterColumns":[]}}';
  const saved = nativeToWorkbook(restoreNativeResources(runtime, opaqueResources));
  assert.deepEqual(saved.native.snapshot.resources.find(resource => resource.name === opaque.name), opaque);
  assert.equal(snapshot.resources[0].data, '', 'the input snapshot was not mutated');
});

test('known plugin resources reject malformed and prototype-bearing JSON before runtime loading', () => {
  for (const data of ['not json', '[]', '{"__proto__":{"polluted":true}}', '{"sheet1":{"constructor":{"prototype":{"polluted":true}}}}']) {
    const snapshot = emptySnapshot();
    snapshot.resources = [{ name: 'SHEET_FILTER_PLUGIN', data }];
    assert.throws(() => nativeToWorkbook(snapshot), /插件资源|不安全/);
  }
  const snapshot = emptySnapshot();
  snapshot.resources = [{ name: 'SHEET_FILTER_PLUGIN', data: '' }, { name: 'SHEET_FILTER_PLUGIN', data: '{}' }];
  assert.throws(() => nativeToWorkbook(snapshot), /重复/);
});
