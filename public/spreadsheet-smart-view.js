import { mountSmartTableEditor } from './smart-table-editor.js';
import { assertSmartTableCellEditCurrent, assertSmartTableAppendCurrent } from './core/smart-table.js';
import { nativeToWorkbook } from './core/spreadsheet-adapter.js';
import { upsertSpreadsheetView } from './core/spreadsheet-views.js';

/** Both the view manager and the workspace write through the live workbook session. */
export function mountSpreadsheetSmartView(container, { editor, workbook: initial, viewId, fixedView = false, onChange = () => {}, onClose, onState, onSelect }) {
  let workbook = initial, disposed = false, controller;
  const definition = () => workbook.extensions?.views.find(view => view.id === viewId);
  const alive = () => {
    if (disposed) throw new Error('视图已关闭。');
    if (!editor.isEditable()) throw new Error('当前为只读，无法修改记录。');
  };
  const accept = next => { if (!disposed) { workbook = next; controller?.update({ workbook, editable: editor.isEditable() }); onChange(workbook); } return next; };
  async function change(next) {
    alive();
    return accept(await editor.updateExtensions(next.extensions, workbook.extensions || null));
  }
  async function mutate(operation) {
    alive();
    try { return accept(await editor.editWorkbook(operation)); }
    catch (error) {
      try { accept(await editor.flush({ includeView: false })); } catch {}
      throw error;
    }
  }
  const view = definition();
  controller = mountSmartTableEditor(container, {
    workbook, tableId: view.options.smartTableId, editable: editor.isEditable(), fixedView, onState,
    viewOptions: { ...view.options, type: view.type }, onClose,
    onChange: change,
    onOptionsChange: async settings => {
      if (!editor.isEditable()) return;
      alive();
      const current = fixedView ? definition() : workbook.extensions.views.find(item => item.options?.smartTableId === view.options.smartTableId && item.type === settings.type);
      if (!current) return;
      const options = { ...current.options };
      for (const key of ['titleFieldId', 'groupFieldId', 'dateFieldId', 'startFieldId', 'endFieldId']) {
        if (settings[key]) options[key] = settings[key]; else delete options[key];
      }
      const result = await change(upsertSpreadsheetView(workbook, { ...current, options }));
      viewId = current.id; onSelect?.(viewId);
      return result;
    },
    onWrite: edit => mutate((facade, current) => {
      alive();
      const fresh = nativeToWorkbook(JSON.parse(JSON.stringify(facade.save())), current.activeSheet, structuredClone(current));
      const checked = assertSmartTableCellEditCurrent(fresh, edit), sheet = facade.getSheetBySheetId(checked.sheetId);
      if (!sheet) throw new Error('来源工作表已不存在。');
      sheet.getRange(checked.range).setValues(checked.cellValues);
    }),
    onAppendRecord: plan => mutate(async (facade, current) => {
      alive();
      const fresh = nativeToWorkbook(JSON.parse(JSON.stringify(facade.save())), current.activeSheet, structuredClone(current));
      const checked = assertSmartTableAppendCurrent(fresh, plan);
      if (checked.reuse) return;
      if (!checked.nativeTableId) throw new Error('固定区域未绑定原生表格，请在字段设置中扩展来源范围。');
      const sheet = facade.getSheetBySheetId(checked.sheetId);
      if (!sheet || !await sheet.setTableRange(checked.nativeTableId, checked.nativeRange)) throw new Error('原生表格未能扩展，请检查权限和表格区域。');
    }),
  });
  return {
    flush: () => controller.flush(), isDirty: () => controller.isDirty(), isBusy: () => controller.isBusy(),
    update(next) {
      if (disposed || controller.isBusy()) return false;
      const current = definition(), incoming = next.extensions?.views.find(view => view.id === viewId);
      if (!incoming || incoming.type !== current?.type || incoming.options.smartTableId !== current.options.smartTableId) return false;
      // Preserve the extensions baseline for an open schema draft; an external
      // schema change must still fail the session's expected-value check.
      if (!controller.isDirty()) workbook = next;
      controller.update({ workbook: next, editable: editor.isEditable(), viewOptions: { ...incoming.options, type: incoming.type } });
      return true;
    },
    setEditable() { if (!disposed) controller.update({ editable: editor.isEditable() }); },
    destroy() { disposed = true; controller.destroy(); },
  };
}
