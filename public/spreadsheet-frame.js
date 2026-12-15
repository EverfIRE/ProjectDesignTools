import { createSpreadsheetRuntime } from './vendor/univer/univer.js';
import { SPREADSHEET_LIMITS } from './core/spreadsheet.js';
import { workbookToNative, nativeToWorkbook } from './core/spreadsheet-adapter.js';
import { splitNativeResources, restoreNativeResources } from './core/spreadsheet-native.js';
import { upsertFloatingView, removeFloatingView, viewRangeAddress } from './core/spreadsheet-views.js';
import { mountFloatingSpreadsheetViews } from './spreadsheet-floating.js';
import { createSpreadsheetSession, isSpreadsheetContentMutation, receiveSpreadsheetWorkbook as normalizeWorkbook } from './spreadsheet-session.js';

// No messages or externally supplied script execute here. The owning same-origin
// frame obtains this capability directly and invalidates it when its instance closes.
let mounted = null;
function mount(config) {
  mounted?.dispose();
  const workbook = normalizeWorkbook(config.workbook);
  const { snapshot, opaqueResources } = splitNativeResources(workbookToNative(workbook));
  const container = document.getElementById('sheet');
  const errorBox = document.getElementById('sheet-error');
  container.replaceChildren(); errorBox.textContent = '';
  const { univer, univerAPI } = createSpreadsheetRuntime(container);
  const baseTheme=univerAPI.getCurrentTheme();
  let appliedTheme='';
  let fWorkbook, session, floating = null, refreshTimer = 0, disposed = false, busy = false, editable = config.editable !== false;
  const floatingLayer = document.createElement('div'); floatingLayer.style.position = 'fixed'; document.body.append(floatingLayer);
  const listeners = new Set(), subscriptions = [];
  const emit = event => { if (!disposed) for (const listener of listeners) listener(event); };
  const report = message => { if (!disposed) { errorBox.textContent = message; config.onError?.(message); } };
  const currentViewWorkbook = () => nativeToWorkbook(restoreNativeResources(JSON.parse(JSON.stringify(fWorkbook.save())), opaqueResources), fWorkbook.getActiveSheet().getSheetId(), session?.getWorkbook() || workbook);
  const floatingViewport = () => {
    const sheet = fWorkbook?.getActiveSheet();
    if (!sheet) return null;
    const canvases = [...container.querySelectorAll('canvas')].map(canvas => canvas.getBoundingClientRect()).filter(rect => rect.width > 0 && rect.height > 0).sort((a,b) => b.width*b.height-a.width*a.height);
    const canvas = canvases[0]; if (!canvas) return null;
    try {
      const scale = sheet.getZoom() || 1, first = sheet.getRange('A1').getCellRect(), scroll = sheet.getScrollState();
      const cell = sheet.getRange(scroll.sheetViewStartRow || 0, scroll.sheetViewStartColumn || 0, 1, 1).getCellRect();
      return {scale,offsetX:-(cell.left-first.left+(scroll.offsetX||0))*scale,offsetY:-(cell.top-first.top+(scroll.offsetY||0))*scale,
        bounds:{left:canvas.left+first.left*scale,top:canvas.top+first.top*scale,width:canvas.width-first.left*scale-14,height:canvas.height-first.top*scale-14}};
    } catch { return null; }
  };
  const refreshViews = () => {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => { if (disposed || !floating) return; try { floating.update({workbook:currentViewWorkbook(),sheetId:fWorkbook.getActiveSheet().getSheetId(),editable:editable&&!busy}); } catch (error) { report(`视图更新未完成：${error.message}`); } }, 120);
  };
  const onKey = event => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault(); event.stopImmediatePropagation();
      if (!busy && editable) config.onSaveShortcut?.();
    }
    // The outer application never receives events from this document. Preserve
    // the engine's clipboard, find, undo, context menu, and composition handling.
  };
  try {
    fWorkbook = univerAPI.createWorkbook(snapshot);
    if (workbook.activeSheet) fWorkbook.setActiveSheet(workbook.activeSheet);
    const assertLive = () => { if (disposed) throw new Error('表格编辑器已关闭。'); };
    const rangeFor = (sheetId, range) => {
      const sheet = fWorkbook.getSheetBySheetId(sheetId);
      if (!sheet) throw new Error('工作表不存在。');
      return sheet.getRange(range.startRow, range.startColumn, range.endRow - range.startRow + 1, range.endColumn - range.startColumn + 1);
    };
    const engine = {
      subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
      async commitEditing() {
        assertLive();
        if (fWorkbook.isCellEditing()) {
          const committed = await fWorkbook.endEditingAsync(true);
          assertLive();
          if (!committed || fWorkbook.isCellEditing()) throw new Error('当前单元格尚未完成输入，请确认后重试。');
        }
      },
      async waitForCalculation() {
        assertLive();
        try { await univerAPI.getFormula().onCalculationResultApplied(15000); }
        catch { throw new Error('公式尚未完成计算，未生成保存快照。请稍后重试。'); }
        assertLive();
      },
      snapshot() { assertLive(); return JSON.parse(JSON.stringify(fWorkbook.save())); },
      activeSheet() { return fWorkbook.getActiveSheet().getSheetId(); },
      setEditable(value) { editable = value; if (!disposed) { fWorkbook.setEditable(value); refreshViews(); } },
      setLocked(value) { if (!disposed) fWorkbook.setEditable(value ? false : editable); },
      setBusy(value) { busy = value; document.body.classList.toggle('is-busy', value); },
      readRange(sheetId, range, raw) { const target = rangeFor(sheetId, range); return raw ? target.getCellDatas() : target.getValues(); },
      writeRange(sheetId, range, matrix) { rangeFor(sheetId, range).setValues(matrix); },
      editWorkbook(callback) { assertLive(); return callback(fWorkbook); },
      refreshViews,
      dispose() {
        if (disposed) return;
        disposed = true;
        clearTimeout(refreshTimer); floating?.destroy(); floatingLayer.remove();
        window.removeEventListener('keydown', onKey, true);
        for (const subscription of subscriptions) subscription.dispose();
        listeners.clear(); univer.dispose(); container.replaceChildren();
        document.body.classList.remove('is-busy');
      },
    };
    subscriptions.push(univerAPI.addEvent(univerAPI.Event.CommandExecuted, event => {
      if (isSpreadsheetContentMutation(event, fWorkbook.getId())) emit('changed');
      if (event.params?.unitId === fWorkbook.getId() && event.id?.includes('.mutation.')) refreshViews();
    }));
    subscriptions.push(univerAPI.addEvent(univerAPI.Event.SheetEditChanging, () => emit('editing')));
    subscriptions.push(univerAPI.addEvent(univerAPI.Event.SheetEditEnded, () => emit('edited')));
    subscriptions.push(univerAPI.addEvent(univerAPI.Event.BeforeCommandExecute, event => {
      const p = event.params || {}, id = event.id;
      const sheet = p.subUnitId ? fWorkbook.getSheetBySheetId(p.subUnitId) : null;
      let error = '';
      if (id === 'sheet.mutation.insert-row' && sheet && p.range && sheet.getMaxRows() + p.range.endRow - p.range.startRow + 1 > SPREADSHEET_LIMITS.rows) error = `每张工作表最多 ${SPREADSHEET_LIMITS.rows} 行。`;
      if (id === 'sheet.mutation.insert-col' && sheet && p.range && sheet.getMaxColumns() + p.range.endColumn - p.range.startColumn + 1 > SPREADSHEET_LIMITS.columns) error = `每张工作表最多 ${SPREADSHEET_LIMITS.columns} 列。`;
      if (id === 'sheet.mutation.insert-sheet' && (fWorkbook.getSheets().length >= SPREADSHEET_LIMITS.sheets || p.sheet?.rowCount > SPREADSHEET_LIMITS.rows || p.sheet?.columnCount > SPREADSHEET_LIMITS.columns)) error = `工作簿最多 ${SPREADSHEET_LIMITS.sheets} 张表，每表最多 ${SPREADSHEET_LIMITS.rows} 行、${SPREADSHEET_LIMITS.columns} 列。`;
      if (error) { event.cancel = true; report(error); }
    }));
    window.addEventListener('keydown', onKey, true);
    session = createSpreadsheetSession({ workbook, engine, opaqueResources, editable, onState: config.onState });
    floating = mountFloatingSpreadsheetViews(floatingLayer, {workbook,sheetId:workbook.activeSheet,editable,calculateCurrent:false,excludedViewTypes:['grid','kanban','calendar','gantt'],getViewport:floatingViewport,
      resolveResource:id => { const value=config.resolveResource?.(id); return value ? structuredClone(value) : null; },
      async onUpdate(item) { const value=session.getWorkbook(),next=upsertFloatingView(value,item);await session.updateExtensions(next.extensions,value.extensions||null);refreshViews(); },
      async onRemove(item) { const value=session.getWorkbook(),next=removeFloatingView(value,item.id);await session.updateExtensions(next.extensions,value.extensions||null);refreshViews(); },
      onOpen:item => config.onOpenViews?.(item.resourceId?'':item.viewId),onError:error => report(error.message),
    });
    for (const name of ['Scroll','SheetZoomChanged']) subscriptions.push(univerAPI.addEvent(univerAPI.Event[name],()=>floating?.position()));
    subscriptions.push(univerAPI.addEvent(univerAPI.Event.ActiveSheetChanged,refreshViews));
    refreshViews();
    const api = {
      ...session,
      getSelection() { const sheet=fWorkbook.getActiveSheet(),range=sheet.getActiveRange()?.getRange();return {sheetId:sheet.getSheetId(),range:range?viewRangeAddress(range):'A1'}; },
      changeHistory(redo) { return redo?univerAPI.redo():univerAPI.undo(); },
      setTheme(dark,colors) {
        if(disposed)return;
        const signature=JSON.stringify([dark,colors]);if(signature===appliedTheme)return;appliedTheme=signature;
        document.body.classList.toggle('dark',!!dark);univerAPI.toggleDarkMode(!!dark);
        if(!colors)return;
        const root=document.documentElement;
        for(const [name,value] of Object.entries(colors))root.style.setProperty(name,value);
        root.style.colorScheme=dark?'dark':'light';
        const tone=key=>colors['--w-'+key];
        const primary={...baseTheme.primary,50:tone('primary-soft'),100:tone('primary-soft'),400:tone('focus'),500:tone('primary'),600:tone('primary'),700:tone('primary-hover')};
        const gray={...baseTheme.gray,...(dark
          ?{50:tone('text'),100:tone('text'),300:tone('muted-text'),500:tone('muted-text'),600:tone('border'),700:tone('border'),800:tone('elevated'),900:tone('surface'),1000:tone('background')}
          :{0:tone('surface'),50:tone('elevated'),100:tone('hover'),200:tone('border'),500:tone('muted-text'),700:tone('text'),900:tone('text'),1000:tone('text')})};
        univerAPI.setTheme({...baseTheme,primary,gray});
      },
      dispose() { session.dispose(); if (mounted === api) mounted = null; },
    };
    api.setTheme(config.dark);
    mounted = api;
    return api;
  } catch (error) {
    clearTimeout(refreshTimer); floating?.destroy(); floatingLayer.remove();
    for (const subscription of subscriptions) subscription.dispose();
    window.removeEventListener('keydown', onKey, true);
    univer.dispose(); container.replaceChildren();
    throw error;
  }
}
window.WenShuSpreadsheetFrame = Object.freeze({ mount });
window.addEventListener('pagehide', () => mounted?.dispose());
