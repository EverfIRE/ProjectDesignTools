import { normalizeWorkbook, parseCellAddress, SPREADSHEET_LIMITS } from './core/spreadsheet.js';
import { nativeToWorkbook } from './core/spreadsheet-adapter.js';
import { restoreNativeResources, stableSpreadsheetJSON } from './core/spreadsheet-native.js';

const copy = value => structuredClone(value);
// Same-origin iframe calls do not use structured serialization automatically.
// Clone in the receiving realm before the strict plain-object model validator.
export const receiveSpreadsheetWorkbook = value => normalizeWorkbook(copy(value));
export function isSpreadsheetContentMutation(event, workbookId) {
  return typeof event?.id === 'string' && event.id.includes('.mutation.')
    && event.params?.unitId === workbookId
    && !event.options?.applyFormulaCalculationResult && !event.id.startsWith('formula.');
}
/** Validate the public A1 API before passing input to the third-party engine. */
export function spreadsheetRange(workbook, sheetId, address) {
  const sheet = workbook.sheets.find(item => item.id === sheetId);
  if (!sheet) throw new Error('工作表不存在。');
  const parts = typeof address === 'string' ? address.toUpperCase().replaceAll('$', '').split(':') : [];
  const first = parseCellAddress(parts[0]), last = parseCellAddress(parts[1] || parts[0]);
  if (parts.length < 1 || parts.length > 2 || !first || !last || first.row > last.row || first.column > last.column || last.row >= sheet.rowCount || last.column >= sheet.columnCount) throw new Error('范围须为当前工作表内的 A1 或 A1:C10 地址。');
  return { startRow: first.row, endRow: last.row, startColumn: first.column, endColumn: last.column };
}
export function spreadsheetValues(values, range) {
  if (!Array.isArray(values) || values.length !== range.endRow - range.startRow + 1 || values.some(row => !Array.isArray(row) || row.length !== range.endColumn - range.startColumn + 1)) throw new Error('二维数组大小必须与写入范围一致。');
  return values.map(row => row.map(value => {
    if (value === null || typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value !== 'string' || value.length > SPREADSHEET_LIMITS.text) throw new Error('单元格只接受文本、有限数值、布尔值或 null。');
    if (value.startsWith('=') && value.length > SPREADSHEET_LIMITS.formula) throw new Error('公式长度超过工作簿限制。');
    return value;
  }));
}

/** Shared by the real dialog and typed-page editor; a close must await its last cell. */
export async function closeSpreadsheetEditor({ isDisposed, isBusy, flush, beforeClose, isDirty, confirmDiscard, destroy, onClose, announce }) {
  if (isDisposed()) return true;
  if (isBusy()) { announce('当前操作尚未完成，请稍后关闭。', true); return false; }
  if (await beforeClose?.() === false) return false;
  try { await flush(); }
  catch (error) {
    announce(`关闭前无法完成快照：${error.message}`, true);
    if (isDisposed()) return true;
    if (await beforeClose?.() === false) return false;
    if (!await confirmDiscard('当前工作簿无法生成完整快照。关闭会放弃尚未保存的内容；取消后可继续修正。确定放弃并关闭？')) return false;
    destroy(); onClose?.(); return true;
  }
  if (isDisposed()) return true;
  // Permissions, the host transaction, or a pending ACK may change during capture.
  if (await beforeClose?.() === false) return false;
  if (isDirty() && !await confirmDiscard('工作簿有未保存的更改。确定放弃并关闭？')) return false;
  destroy(); onClose?.(); return true;
}

/** Engine-neutral transaction/draft guard. The real adapter lives in spreadsheet-frame.js. */
export function createSpreadsheetSession({ workbook, engine, opaqueResources = [], editable = true, onState = () => {} }) {
  let current = receiveSpreadsheetWorkbook(workbook), revision = 0, savedRevision = 0, captureRevision = 0;
  let editing = false, busy = false, disposed = false, saved = stableSpreadsheetJSON(current);
  const assertLive = () => { if (disposed) throw new Error('表格编辑器已关闭。'); };
  const assertWritable = () => { assertLive(); if (!editable) throw new Error('当前为只读，草稿仍可导出。'); };
  const state = () => ({ dirty: editing || revision !== savedRevision, busy, editable, revision });
  const notify = () => { if (!disposed) onState(state()); };
  const unlisten = engine.subscribe?.(event => {
    if (disposed) return;
    if (event === 'editing') editing = true;
    if (event === 'edited') editing = false;
    if (event === 'changed') revision++;
    notify();
  });
  engine.setEditable(editable);
  async function capture() {
    assertLive();
    await engine.commitEditing();
    assertLive();
    // A running editor is frozen during the barrier: no new input can race the calculation result.
    engine.setLocked?.(true);
    await engine.waitForCalculation();
    assertLive();
    const snapshot = restoreNativeResources(engine.snapshot(), opaqueResources);
    current = nativeToWorkbook(snapshot, engine.activeSheet(), current);
    captureRevision = revision;
    editing = false;
    return copy(current);
  }
  async function run(operation) {
    assertLive();
    if (busy) throw new Error('表格正在处理，请等待完成。');
    busy = true; engine.setBusy?.(true); notify();
    try { return await operation(); }
    finally { busy = false; if (!disposed) { engine.setLocked?.(false); engine.setEditable(editable); engine.setBusy?.(false); notify(); } }
  }
  return {
    state,
    getWorkbook: () => copy(current),
    isDirty: () => state().dirty,
    isBusy: () => busy,
    flush: () => run(capture),
    async save(persist) {
      assertWritable();
      if (typeof persist !== 'function') throw new Error('此表格没有可用的保存目标。');
      return run(async () => {
        const value = await capture(), submittedRevision = captureRevision;
        assertWritable();
        await persist(copy(value));
        assertLive();
        saved = stableSpreadsheetJSON(value);
        if (revision === submittedRevision && !editing) savedRevision = revision;
        return copy(value);
      });
    },
    acknowledge(value) {
      assertLive();
      saved = stableSpreadsheetJSON(receiveSpreadsheetWorkbook(value));
      // A delayed ACK acknowledges its own version, never a newer draft or uncommitted cell.
      if (!editing && captureRevision === revision && saved === stableSpreadsheetJSON(current)) savedRevision = revision;
      notify();
    },
    setEditable(value) { if (disposed) return; editable = value !== false; engine.setEditable(editable && !busy); notify(); },
    async updateExtensions(extensions, expected) {
      assertWritable();
      return run(async () => {
        await capture(); assertWritable();
        if (expected !== undefined && stableSpreadsheetJSON(current.extensions || null) !== stableSpreadsheetJSON(copy(expected))) throw new Error('视图设置已改变，请刷新后重试。');
        const next = receiveSpreadsheetWorkbook({ ...current, extensions: copy(extensions) });
        if (stableSpreadsheetJSON(next) !== stableSpreadsheetJSON(current)) { current = next; revision++; captureRevision = revision; notify(); }
        engine.refreshViews?.();
        return copy(current);
      });
    },
    async readRange(sheetId, address, { raw = false } = {}) {
      return run(async () => {
        const value = await capture(); const range = spreadsheetRange(value, sheetId, address);
        return copy(engine.readRange(sheetId, range, raw));
      });
    },
    async writeRange(sheetId, address, values) {
      assertWritable();
      return run(async () => {
        await capture(); assertWritable();
        const range = spreadsheetRange(current, sheetId, address), matrix = spreadsheetValues(values, range);
        engine.setLocked?.(false); engine.setEditable(true);
        await engine.writeRange(sheetId, range, matrix);
        assertLive(); revision++;
        return capture();
      });
    },
    async editWorkbook(callback) {
      assertWritable();
      if (typeof callback !== 'function' || typeof engine.editWorkbook !== 'function') throw new Error('请提供工作簿 Facade 回调函数。');
      return run(async () => {
        await capture(); assertWritable();
        engine.setLocked?.(false); engine.setEditable(true);
        try { await engine.editWorkbook(facade => callback(facade, copy(current))); }
        finally { if (!disposed) { revision++; notify(); } }
        assertWritable();
        return capture();
      });
    },
    dispose() { if (disposed) return; disposed = true; unlisten?.(); engine.dispose(); },
  };
}

/** Install beside the existing, frozen automation namespace. */
export function installSpreadsheetPublicApi(target, sessions, getActiveId) {
  const get = id => { const editor = sessions.get(id || getActiveId()); if (!editor) throw new Error('请先打开电子表格工作簿。'); return editor; };
  const api = Object.freeze({
    version: '1.20',
    list: () => [...sessions.values()].map(editor => ({ id: editor.id, dirty: editor.isDirty(), busy: editor.isBusy() })),
    getActive: getActiveId,
    getWorkbook: id => get(id).flush(),
    readRange: (sheetId, address, settings = {}) => get(settings.editorId).readRange(sheetId, address, settings),
    writeRange: (sheetId, address, values, settings = {}) => get(settings.editorId).writeRange(sheetId, address, values),
    editWorkbook: (callback, settings = {}) => get(settings.editorId).editWorkbook(callback),
    updateExtensions: (extensions, settings = {}) => get(settings.editorId).updateExtensions(extensions, settings.expected),
    openViews: settings => get(settings?.editorId).openViews(),
    selectView: (viewId, settings = {}) => get(settings.editorId).selectView(viewId),
    save: async id => { const editor = get(id); if (!await editor.save()) throw new Error('工作簿未保存，请查看编辑器状态。'); return editor.getWorkbook(); },
    export: (settings = {}) => get(settings.editorId).export(settings),
  });
  target.WenShuSpreadsheets = api;
  return api;
}
