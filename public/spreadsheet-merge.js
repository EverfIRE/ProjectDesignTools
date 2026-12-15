import { cellAddress, normalizeWorkbook } from './core/spreadsheet.js';
import { workbookToNative, nativeToWorkbook } from './core/spreadsheet-adapter.js';
import { stableSpreadsheetJSON } from './core/spreadsheet-native.js';

const same = (a, b) => a === b || stableSpreadsheetJSON(a) === stableSpreadsheetJSON(b);
const keys = (...objects) => new Set(objects.flatMap(value => Object.keys(value || {})));
const conflict = what => { throw new Error(`${what}存在并发修改，已保留当前草稿。请核对后再保存，或先导出备份。`); };
function choose(base, mine, remote, what) {
  if (same(base, mine) || same(mine, remote)) return remote;
  if (same(base, remote)) return mine;
  conflict(what);
}
function mergeFields(base, mine, remote, omit, what) {
  const result = {};
  for (const key of keys(base, mine, remote)) {
    if (omit.includes(key)) continue;
    const value = choose(base?.[key], mine?.[key], remote?.[key], what);
    if (value !== undefined) result[key] = value;
  }
  return result;
}
// Calculated results are not edits. Invalidate these caches after combining
// independent changes, even if the input cells live on another worksheet.
function authored(cell, native) {
  if (!cell) return undefined;
  if (native && (cell.f || cell.si)) {
    const { v, t, ...formula } = cell;
    return formula;
  }
  if (!native && cell.formula) {
    const { cachedValue, ...formula } = cell;
    return formula;
  }
  return cell;
}
function mergeCells(before, local, latest, sheet, row, resolve) {
  const cells = {}, native = row !== undefined;
  for (const key of keys(before, local, latest)) {
    const [base, mine, remote] = [before, local, latest].map(cells => authored(cells?.[key], native));
    let value;
    if (same(base, mine) || same(mine, remote)) value = remote;
    else if (same(base, remote)) value = mine;
    else {
      const address = native ? cellAddress(+row, +key) : key;
      const choice = resolve?.({sheetId:sheet.id, name:sheet.name, address});
      if (choice !== 'mine' && choice !== 'remote') conflict(`${sheet.name} · ${address} `);
      value = choice === 'mine' ? mine : remote;
    }
    if (value !== undefined) cells[key] = value;
  }
  return cells;
}

const shape = workbook => workbook.sheets.map(({id, name, rowCount, columnCount, merges}) => ({id, name, rowCount, columnCount, merges}));
/** Three-way merge of whole cells in a stable coordinate system. Rebuild
 * the reading projection from the merged native snapshot, never vice versa. */
export function mergeSpreadsheetWorkbook(base, mine, remote, resolve) {
  if (same(base, remote)) return mine;
  if (same(mine, remote) || same(base, mine)) return remote;
  for (const item of [mine, remote]) {
    if (!same(shape(base), shape(item)) || !same(base.sourceFile, item.sourceFile) ||
        base.native && !item.native) conflict('工作簿结构或来源');
  }
  const extensions = choose(base.extensions, mine.extensions, remote.extensions, '工作簿视图');
  if (!mine.native && !remote.native) {
    const sheets = base.sheets.map((sheet, i) => {
      const local = mine.sheets[i], latest = remote.sheets[i];
      return {...mergeFields(sheet, local, latest, ['cells'], '行列设置'),
        cells:mergeCells(sheet.cells, local.cells, latest.cells, sheet, undefined, resolve)};
    });
    return normalizeWorkbook({...remote, sheets, extensions});
  }

  const [before, local, latest] = [base, mine, remote].map(workbookToNative);
  if (before.id !== local.id || before.id !== latest.id) conflict('工作簿身份');
  const snapshot = mergeFields(before, local, latest, ['sheets','styles'], '工作簿设置');
  snapshot.styles = mergeFields(before.styles, local.styles, latest.styles, [], '工作簿样式');
  snapshot.sheets = {};
  for (const id of before.sheetOrder) {
    const sheets = [before, local, latest].map(book => book.sheets[id]);
    const sheet = mergeFields(...sheets, ['cellData','scrollTop','scrollLeft','zoomRatio'], '工作表设置');
    for (const key of ['scrollTop','scrollLeft','zoomRatio']) {
      if (sheets[2][key] !== undefined) sheet[key] = sheets[2][key];
    }
    sheet.cellData = {};
    const matrices = sheets.map(item => item.cellData);
    for (const row of keys(...matrices)) {
      const cells = mergeCells(...matrices.map(data => data?.[row]), sheet, row, resolve);
      if (Object.keys(cells).length) sheet.cellData[row] = cells;
    }
    snapshot.sheets[id] = sheet;
  }
  return nativeToWorkbook(snapshot, remote.activeSheet, {...remote, extensions});
}
