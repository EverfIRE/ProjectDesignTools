import {mountTableDialogAuthors} from './table-dialog-authors.js';
import {pageRefreshAction} from './context-menu.js';
import {mountSpreadsheetCollaboration} from './spreadsheet-collaboration.js';
import { createWorkbook } from './core/spreadsheet.js';
import { stableSpreadsheetJSON } from './core/spreadsheet-native.js';
import { escapeSpreadsheetHtml as esc } from './spreadsheet-view.js';
import { importSpreadsheet, downloadSpreadsheet, exportSpreadsheet } from './spreadsheet-io.js';
import { closeSpreadsheetEditor, installSpreadsheetPublicApi, receiveSpreadsheetWorkbook as normalizeWorkbook } from './spreadsheet-session.js';
import { mountSpreadsheetWorkspace } from './spreadsheet-workspace.js';
import { readSmartTable } from './core/smart-table.js';
import {undoShortcut,nativeTextUndo} from './draft-undo.js';
import {themeCSSVariables,DEFAULT_THEME} from './core/theme.js';

const sessions = new Map();
const defaultThemeTokens=themeCSSVariables(DEFAULT_THEME);
let sequence = 0, activeId = null;
const copy = value => structuredClone(value);
const button = (action, label, disabled = false) => `<button type="button" data-ws-action="${action}"${disabled ? ' disabled' : ''}>${label}</button>`;
function stylesheet() {
  if (document.querySelector('link[data-wenshu-spreadsheet-editor]')) return;
  const link = document.createElement('link'); link.rel = 'stylesheet'; link.href = new URL('./spreadsheet-editor.css', import.meta.url).href;
  link.dataset.wenshuSpreadsheetEditor = ''; document.head.append(link);
}
export function renderSpreadsheetEditor({ title = '电子表格', editable = true } = {}) {
  return `<section class="ws-editor ws-advanced" aria-label="${esc(title)}"><header class="ws-editor-header"><div><h2>${esc(title)}</h2><span class="ws-save-state" role="status">正在载入工作簿…</span></div><div>${button('save', '保存到页面', !editable)}${button('close', '关闭')}</div></header><div class="ws-file-toolbar" aria-label="文件操作">${button('import', '导入工作簿', !editable)}${button('views', '图表与指标')}${button('convert-smart', '转换为智能表格', !editable)}${button('export-xlsx', '导出 Excel')}${button('export-csv', '导出 CSV')}${button('export-json', '完整工作簿备份')}${button('export-original', '下载导入原文件')}</div><div class="ws-editor-notice" role="status" aria-live="polite"></div><div class="ws-workspace"><aside class="ws-workspace-sidebar"><header><strong>表格视图</strong></header><nav data-workbook-views aria-label="工作簿与图表视图"></nav><div class="ws-workspace-create"><button type="button" data-workspace-create="new">＋ 新建视图</button></div></aside><label class="ws-workspace-mobile">切换视图<select data-workbook-view-picker aria-label="切换表格视图"></select></label><main class="ws-workspace-main"><div class="ws-frame-host"><div class="ws-frame-loading" role="status">正在载入离线表格组件…</div></div><section class="ws-workspace-preview" data-workspace-preview hidden><header class="ws-workspace-preview-heading"><div><h3 data-workspace-title></h3><span data-workspace-source></span></div><button type="button" data-workspace-settings>视图设置</button></header><div class="ws-workspace-view-body" data-workspace-body></div></section></main></div><input class="ws-file-input" type="file" accept=".xlsx,.xls,.et,.csv,.tsv,.txt,.ods,.json,.wenshu-sheet.json" hidden></section>`;
}

/** The iframe owns Univer UI. This controller owns file actions and WenShu transactions. */
export function mountSpreadsheetEditor(container, options = {}) {
  stylesheet();
  const id = `spreadsheet-${++sequence}`;
  let current = normalizeWorkbook(options.workbook || createWorkbook()), saved = stableSpreadsheetJSON(current);
  let editable = options.editable !== false, disposed = false, outerBusy = false, loading = true, replacementDirty = false;
  let generation = 0, runtime = null, frame = null, fallback = null, initError = null, viewManager = null, viewsOpening = false;
  let collaboration = null, saving = false;
  let editorState = { dirty: false, busy: false }, ready, workspace = null;
  container.innerHTML = renderSpreadsheetEditor({ ...options, editable });
  const element = container.querySelector('.ws-advanced'), host = element.querySelector('.ws-frame-host');
  const status = element.querySelector('.ws-save-state'), notice = element.querySelector('.ws-editor-notice');
  const fileInput = element.querySelector('.ws-file-input');
  const live = token => !disposed && token === generation;
  const dirty = () => replacementDirty || !!runtime?.isDirty() || editorState.dirty || !!viewManager?.isDirty?.() || !!workspace?.isDirty();
  const busy = () => loading || outerBusy || !!runtime?.isBusy() || !!workspace?.isBusy();
  const hasPendingSave = () => !!collaboration?.waiting();
  const canEdit = () => editable && !!runtime;
  const announce = (message, error = false) => { if (disposed) return; notice.textContent = message || ''; notice.classList.toggle('is-error', error); };
  function update() {
    if (disposed) return;
    const readMode = fallback ? '只读预览' : '只读';
    status.textContent = loading ? '正在载入工作簿…' : busy() ? '正在处理，请稍候…'
      : hasPendingSave() ? '已提交，等待服务器确认' : !canEdit() ? `${readMode} · ${dirty() ? '草稿未保存，可导出' : '可查看和导出'}`
        : dirty() ? '有未保存的更改' : '更改已保存';
    for (const item of element.querySelectorAll('[data-ws-action]')) {
      if (item.closest('.ws-editor') !== element) continue;
      const action = item.dataset.wsAction;
      item.disabled = busy() || (hasPendingSave() && ['save','import'].includes(action)) || (action === 'views' && !runtime) || ((action === 'save' || action === 'import' || action === 'convert-smart') && !canEdit()) || (action === 'convert-smart' && typeof options.onConvertToSmartTable !== 'function');
      if (action === 'export-original') item.hidden = !current.sourceFile;
    }
    element.setAttribute('aria-busy', String(busy()));
    workspace?.updateAccess();
    collaboration?.schedule();
    options.onState?.({ dirty: dirty(), busy: busy(), editable: canEdit(), id });
  }
  function assertLive() { if (disposed) throw new Error('表格编辑器已关闭。'); }
  function assertWritable() {
    assertLive();
    if (!editable || fallback) throw new Error('当前为只读，草稿仍可导出。');
  }
  function active() { if (!disposed) activeId = id; }
  function themeOptions() {
    const root = document.documentElement, body = document.body;
    const dark = root.dataset.colorScheme === 'dark' || root.dataset.theme === 'dark' || body.dataset.theme === 'dark' || root.classList.contains('dark') || body.classList.contains('dark');
    const colors=Object.fromEntries(Object.entries(defaultThemeTokens).map(([name,value])=>[name,root.style.getPropertyValue(name)||value]));
    return {dark,colors};
  }
  function theme() {
    if (!runtime) return;
    const {dark,colors}=themeOptions();
    runtime.setTheme(dark,colors);
  }
  async function initialize(value, { allowFallback = true } = {}) {
    const token = ++generation;
    workspace?.reset(value);
    runtime?.dispose(); runtime = null; fallback?.destroy(); fallback = null;
    editorState = { dirty: false, busy: false }; loading = true; initError = null; update();
    host.replaceChildren();
    const loadingBox = document.createElement('div'); loadingBox.className = 'ws-frame-loading'; loadingBox.textContent = '正在载入离线表格组件…'; host.append(loadingBox);
    const child = document.createElement('iframe'); frame = child;
    child.className = 'ws-editor-frame'; child.title = `${options.title || '电子表格'}工作簿`;
    const expected = new URL('./spreadsheet-frame.html', import.meta.url);
    child.src = expected.href;
    try {
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => { cleanup(); reject(new Error('离线表格组件载入超时。')); }, 30000);
        function cleanup() { clearTimeout(timeout); child.removeEventListener('load', loaded); child.removeEventListener('error', failed); }
        function failed() { cleanup(); reject(new Error('离线表格组件载入失败。')); }
        function loaded() {
          cleanup();
          try {
            if (!live(token) || frame !== child) throw new Error('表格实例已替换。');
            // Direct capability access is same-origin only. No postMessage listener or untrusted command dispatch exists.
            if (child.contentWindow.location.origin !== expected.origin || child.contentWindow.location.pathname !== expected.pathname) throw new Error('表格组件来源不匹配。');
            const bridge = child.contentWindow.WenShuSpreadsheetFrame;
            if (!bridge?.mount) throw new Error('离线表格组件不可用，请检查发行文件。');
            const mounted = bridge.mount({ workbook: copy(value), editable, ...themeOptions(),
              onState(state) { if (live(token) && frame === child) { editorState = state; active(); update(); } },
              onSelection:collaboration ? value => { if (live(token)) collaboration.publish(value); } : undefined,
              onError(message) { if (live(token)) announce(message, true); },
              onSaveShortcut() { if (live(token)) void save(); },
              onRefreshPage:pageRefreshAction(child.ownerDocument) && (() => {
                if (!live(token) || frame !== child) return;
                if (dirty() || busy() || hasPendingSave() || viewManager?.isBusy?.()) {
                  announce('请先保存表格并等待同步完成，再刷新页面。',true);
                  return;
                }
                return pageRefreshAction(child.ownerDocument)?.run();
              }),
              resolveResource(resourceId) { return live(token) ? options.resolveResource?.(resourceId) : null; },
              onOpenViews(viewId) { if (live(token)) void openViews(viewId); },
            });
            if (!live(token)) { mounted.dispose(); throw new Error('表格实例已替换。'); }
            runtime = mounted; current = normalizeWorkbook(value); theme(); collaboration?.redraw(); resolve();
          } catch (error) { reject(error); }
        }
        child.addEventListener('load', loaded); child.addEventListener('error', failed); host.append(child);
      });
      if (live(token)) loadingBox.remove();
    } catch (error) {
      if (!live(token)) throw error;
      runtime?.dispose(); runtime = null;
      initError = error;
      if (!allowFallback) throw error;
      host.replaceChildren();
      const { mountSpreadsheetEditor: mountBasic } = await import('./spreadsheet-basic-editor.js');
      if (!live(token)) throw error;
      current = normalizeWorkbook(value);
      fallback = mountBasic(host, { workbook: value, title: options.title, editable: false, onClose: () => void requestClose(),
        onSelection:value => collaboration?.publish(value) });
      collaboration?.redraw();
      announce(`${error.message} 已保留只读预览；可导出完整工作簿备份。`, true);
    } finally { if (live(token)) { loading = false; update(); } }
  }
  async function waitReady() { await ready; assertLive(); }
  async function flush({ includeView = true } = {}) {
    await waitReady();
    if (outerBusy) throw new Error('表格正在处理，请等待完成。');
    if (includeView) await workspace?.flush();
    if (runtime) current = normalizeWorkbook(await runtime.flush());
    assertLive(); return copy(current);
  }
  async function replaceConfirmed(value) {
    const selection = runtime?.getSelection();
    const view = workspace?.getSelected();
    saved = stableSpreadsheetJSON(value);
    replacementDirty = false;
    ready = initialize(value);
    await ready;
    if (disposed) return;
    if (selection) runtime?.restoreSelection(selection);
    if (view && value.extensions?.views.some(v=>v.id===view)) await workspace.selectView(view);
  }
  async function save(choice) {
    if (hasPendingSave()) { announce('正在等待服务器确认，请勿重复提交。',true); return false; }
    if (saving) return false;
    saving = true;
    try {
      await waitReady(); assertWritable();
      if (outerBusy) throw new Error('表格正在处理，请等待完成。');
      if (!runtime) throw initError || new Error('高级表格组件尚未就绪。');
      const token = generation;
      if (typeof options.onSave !== 'function') throw new Error('此表格没有可用的保存目标。');
      await workspace?.flush();
      let confirmed;
      const value = await runtime.save(async workbook => {
        assertWritable();
        const local = copy(workbook);
        const txn = collaboration?.prepare(local,replacementDirty,choice);
        try {
          const result = await options.onSave(txn?.workbook ?? local, {base:txn?.base, replace:replacementDirty});
          confirmed = result?.workbook ?? txn?.workbook ?? local;
        } catch (error) {
          // A competing commit may arrive after capture, while this op is
          // in flight. Offer the same review as a conflict known at save time.
          if (live(token) && error.requestId) collaboration?.waitForSave(error.requestId,local);
          if (error.code === 'SAVE_REJECTED') collaboration?.prepare(local,replacementDirty);
          throw error;
        }
      });
      if (!live(token)) return false;
      current = normalizeWorkbook(value); saved = stableSpreadsheetJSON(current); replacementDirty = false;
      collaboration?.accept(dirty() ? current : confirmed);
      if (collaboration && saved !== stableSpreadsheetJSON(confirmed) && !dirty()) {
        try { await replaceConfirmed(confirmed); }
        catch (error) { announce(`已保存合并结果，刷新工作簿失败：${error.message}`,true); return true; }
        if (fallback) { announce(`已保存合并结果，当前为只读预览：${initError.message}`,true); return true; }
      }
      announce(options.homeDraft ? '工作簿已写入首页草稿，保存首页后提交。' : '工作簿已保存到页面。'); update(); return true;
    } catch (error) { announce(`保存未完成：${error.message}`, true); update(); return false; }
    finally { saving = false; collaboration?.schedule(); }
  }
  async function exportFile(format, { download = true } = {}) {
    const value = await flush();
    outerBusy = true; update();
    try {
      const result = download ? await downloadSpreadsheet(value, { name: options.title || '电子表格', format }) : await exportSpreadsheet(value, { format });
      assertLive(); announce(result.warnings?.join('；') || '已导出工作簿。'); return result;
    } finally { outerBusy = false; update(); }
  }
  async function importFile(file) {
    await waitReady(); assertWritable();
    if (hasPendingSave()) throw new Error('请等待服务器确认后再导入工作簿。');
    if (busy()) throw new Error('表格正在处理，请等待完成。');
    const previous = await flush(), oldDirty = dirty();
    if (oldDirty && !window.confirm('导入会替换当前未保存的工作簿。继续导入？')) return false;
    outerBusy = true; update(); announce('正在验证导入工作簿…');
    try {
      const result = await importSpreadsheet(file); assertWritable();
      const value = normalizeWorkbook(result.workbook);
      try { ready = initialize(value, { allowFallback: false }); await ready; }
      catch (error) {
        if (!disposed) { ready = initialize(previous); await ready; replacementDirty = oldDirty; }
        throw error;
      }
      assertLive(); current = value; workspace?.sync(current); replacementDirty = stableSpreadsheetJSON(value) !== saved;
      announce(result.warnings?.join('；') || '工作簿已导入，请保存到页面。'); return true;
    } finally { outerBusy = false; update(); }
  }
  async function convertToSmartTable({viewId} = {}) {
    try {
      await waitReady(); assertWritable();
      if (busy()) throw new Error('工作簿正在处理，请稍后转换。');
      if (typeof options.onConvertToSmartTable !== 'function') throw new Error('当前工作簿没有可用的智能表格创建目标。');
      const value = await flush();
      let selection = await runtime?.getSelection?.(), legacyTableId;
      if (viewId) {
        const view = value.extensions?.views.find(item => item.id === viewId);
        if (!view) throw new Error('来源视图已不存在，请重新选择。');
        legacyTableId = view.options?.smartTableId;
        if (legacyTableId) {
          const resolved = readSmartTable(value, legacyTableId);
          if (resolved.error) throw new Error(resolved.error);
          selection = {...resolved.source};
        } else selection = {...view.source};
      }
      assertWritable();
      outerBusy = true; update();
      try { await options.onConvertToSmartTable(copy(value), {selection,legacyTableId}); return true; }
      finally { outerBusy = false; update(); }
    } catch (error) { announce(`转换未完成：${error.message}`, true); return false; }
  }
  async function openViews(viewId = '', settings = {}) {
    await waitReady(); assertLive();
    const selectedDefinition = current.extensions?.views.find(view => view.id === viewId);
    if (settings.mode === 'smart' || ['grid','kanban','calendar','gantt'].includes(selectedDefinition?.type)) return convertToSmartTable({viewId: selectedDefinition?.id});
    if (viewManager?.dialog.isConnected || viewsOpening) return;
    if (busy() || !runtime) throw new Error('表格尚未准备好，请稍后打开视图。');
    viewsOpening = true;
    try { await workspace?.flush(); const { openSpreadsheetViewsEditor } = await import('./spreadsheet-views-editor.js'); assertLive(); viewManager = await openSpreadsheetViewsEditor(api, { viewId, ...settings, resources: options.listResources || (() => []), onClose: async selected => { if (!disposed) await workspace?.refresh(selected); } }); }
    catch (error) { announce(error.message, true); }
    finally { viewsOpening = false; }
  }
  async function requestClose() {
    if (hasPendingSave()) { announce('正在等待服务器确认，请稍后关闭。',true); return false; }
    if (viewManager?.dialog.isConnected) { await viewManager.close(); if (viewManager.dialog.isConnected) return false; }
    return closeSpreadsheetEditor({ isDisposed: () => disposed, isBusy: busy, flush,
      beforeClose: options.beforeClose, isDirty: dirty, confirmDiscard: message => window.confirm(message),
      destroy, onClose: options.onClose, announce });
  }
  function destroy() {
    if (disposed) return;
    disposed = true; generation++;
    collaboration?.destroy(); observer?.disconnect(); window.removeEventListener('beforeunload', beforeUnload);
    document.removeEventListener('wenshu:themechange',theme);
    viewManager?.destroy(); workspace?.destroy(); runtime?.dispose(); fallback?.destroy(); sessions.delete(id);
    if (activeId === id) activeId = [...sessions.keys()].at(-1) || null;
    element.remove();
  }
  const beforeUnload = event => { if (hasPendingSave() || dirty() || busy() && !loading || viewManager?.isBusy?.()) { event.preventDefault(); event.returnValue = ''; } };
  window.addEventListener('beforeunload', beforeUnload);
  document.addEventListener('wenshu:themechange',theme);
  const observer = typeof MutationObserver === 'function' ? new MutationObserver(theme) : null;
  observer?.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme', 'data-color-scheme'] });
  observer?.observe(document.body, { attributes: true, attributeFilter: ['class', 'data-theme', 'data-color-scheme'] });
  element.addEventListener('pointerdown', active); element.addEventListener('focusin', active);
  element.addEventListener('click', event => {
    const target = event.target.closest('[data-ws-action]'); if (!target || target.disabled || target.closest('.ws-editor') !== element) return;
    const action = target.dataset.wsAction;
    if (action === 'save') void save();
    else if (action === 'close') void requestClose();
    else if (action === 'import') fileInput.click();
    else if (action === 'views') void openViews();
    else if (action === 'convert-smart') void convertToSmartTable();
    else if (action.startsWith('export-')) void exportFile(action.slice(7)).catch(error => announce(`导出未完成：${error.message}`, true));
  });
  element.addEventListener('keydown', event => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); event.stopPropagation(); void save(); }
    const shortcut=undoShortcut(event);
    if(shortcut&&!nativeTextUndo(event.target)&&runtime?.changeHistory){
      event.preventDefault();event.stopPropagation();
      if(editable&&!busy())void Promise.resolve().then(()=>runtime?.changeHistory(shortcut==='redo')).catch(error=>announce(error.message,true));
    }
  });
  fileInput.addEventListener('change', () => { const file = fileInput.files[0]; fileInput.value = ''; if (file) void importFile(file).catch(error => announce(`导入未完成：${error.message}`, true)); });
  const api = {
    id, element, openViews, convertToSmartTable, selectView: viewId => workspace.selectView(viewId), isEditable: canEdit, canOpenViews: () => !!runtime,
    async getSelection() { await waitReady(); return runtime?.getSelection?.(); },
    async updateExtensions(extensions, expected) { await waitReady(); assertWritable(); if (outerBusy || !runtime) throw new Error('表格正在处理或尚未就绪。'); const result = await runtime.updateExtensions(copy(extensions), expected === undefined ? undefined : copy(expected)); current = normalizeWorkbook(result); workspace?.sync(current); update(); return copy(current); },
    getWorkbook: () => copy(current), flush, save, requestClose, destroy, isDirty: dirty, isBusy: busy,
    setEditable(value) { editable = value !== false; runtime?.setEditable(editable); viewManager?.setEditable?.(); workspace?.setEditable(); update(); },
    setTitle(value) { options.title = String(value); element.querySelector('h2').textContent = options.title; if (frame) frame.title = `${options.title}工作簿`; },
    hasPendingSave, refreshRemote() { collaboration?.refresh(); },
    acknowledge(value) {
      if (disposed) return;
      const confirmed = normalizeWorkbook(value); saved = stableSpreadsheetJSON(confirmed);
      collaboration?.accept(confirmed); runtime?.acknowledge(confirmed);
      if (saved === stableSpreadsheetJSON(runtime?.getWorkbook() || current)) replacementDirty = false;
      update();
    },
    async readRange(sheetId, address, settings) { await waitReady(); if (outerBusy) throw new Error('表格正在处理，请等待完成。'); if (!runtime) throw initError; const result = await runtime.readRange(sheetId, address, settings); current = normalizeWorkbook(runtime.getWorkbook()); return copy(result); },
    async writeRange(sheetId, address, values) { await waitReady(); assertWritable(); if (outerBusy) throw new Error('表格正在处理，请等待完成。'); if (!runtime) throw initError; const result = await runtime.writeRange(sheetId, address, values); current = normalizeWorkbook(runtime.getWorkbook()); workspace?.sync(current); update(); return copy(result); },
    async editWorkbook(callback) { await waitReady(); assertWritable(); if (outerBusy) throw new Error('表格正在处理，请等待完成。'); if (!runtime) throw initError; const result = await runtime.editWorkbook(callback); current = normalizeWorkbook(runtime.getWorkbook()); workspace?.sync(current); update(); return copy(result); },
    export: (settings = {}) => exportFile(settings.format || 'json', { download: settings.download === true }),
    import: importFile,
    get ready() { return ready; },
  };
  workspace = mountSpreadsheetWorkspace(element, { editor: api, workbook: current, onState: update, onError: error => announce(error.message, true) });
  sessions.set(id, api); active();
  collaboration = mountSpreadsheetCollaboration(options,{
    notice, host, current:()=>current, save, replace:replaceConfirmed, error:error=>announce(error.message,true),
    acknowledge(submitted) {
      replacementDirty = false;
      saved = stableSpreadsheetJSON(submitted);
      runtime?.acknowledge(submitted);
      announce(dirty() ? '已收到上次保存确认，后续编辑尚未保存。' : '已收到保存确认。');
      update();
    },
    reject(message) { announce(message,true); update(); },
    busy:()=>saving || busy(), dirty:()=>dirty() || runtime?.isEditing() || viewsOpening || viewManager?.dialog.isConnected,
    mark:peers => { runtime?.setPeers(peers); fallback?.setPeers(peers); },
  });
  ready = initialize(current);
  // Event handlers report initialization failure; attaching a handler also prevents detached-instance unhandled rejections.
  ready.catch(() => {});
  installPublicApi(); return api;
}

function installPublicApi() {
  if (typeof window === 'undefined') return;
  // The existing automation bridge freezes window.WenShu. Keep this independently
  // versioned API beside it; never replace or modify the automation bridge.
  installSpreadsheetPublicApi(window, sessions, () => activeId);
}
export function openSpreadsheetEditor(options = {}) {
  const dialog = document.createElement('dialog'); dialog.className = 'ws-editor-dialog'; dialog.setAttribute('aria-label', options.title || '电子表格'); document.body.append(dialog);
  const previousFocus = document.activeElement; let closed = false;
  const close = () => { if (closed) return; closed = true; removeAuthors?.(); dialog.close(); dialog.remove(); if (previousFocus?.isConnected) previousFocus.focus(); options.onClose?.(); };
  const mounted = mountSpreadsheetEditor(dialog, { ...options, onClose: close });
  const removeAuthors = mountTableDialogAuthors(dialog, options, 'spreadsheet');
  dialog.addEventListener('cancel', event => { event.preventDefault(); void mounted.requestClose(); });
  dialog.showModal(); mounted.ready.then(() => { if (!closed) dialog.querySelector('iframe')?.focus(); }).catch(() => {});
  return { ...mounted, dialog, destroy() { mounted.destroy(); close(); } };
}
