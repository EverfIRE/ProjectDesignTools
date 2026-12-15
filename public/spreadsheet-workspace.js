import { SPREADSHEET_VIEW_TYPES } from './core/spreadsheet-views.js';
import { renderSpreadsheetViewBody, mountSpreadsheetCharts, loadSpreadsheetViewStyles } from './spreadsheet-data-view.js';
import {esc} from './core/escape-html.js';

const smartTypes = new Set(['grid', 'kanban', 'calendar', 'gantt']);

export function mountSpreadsheetWorkspace(element, { editor, workbook: initial, onState = () => {}, onError = () => {} }) {
  const nav = element.querySelector('[data-workbook-views]'), picker = element.querySelector('[data-workbook-view-picker]');
  const frame = element.querySelector('.ws-frame-host'), preview = element.querySelector('[data-workspace-preview]');
  const body = preview.querySelector('[data-workspace-body]'), settings = preview.querySelector('[data-workspace-settings]');
  let workbook = initial, selected = '', disposed = false, switching = false, charts = () => {};
  loadSpreadsheetViewStyles(element.ownerDocument);
  function renderNavigation() {
    if (disposed) return;
    const views = (workbook.extensions?.views || []).filter(view => !smartTypes.has(view.type));
    nav.innerHTML = `<button type="button" data-workbook-view="" aria-current="${!selected}"><span class="ws-nav-icon" aria-hidden="true">▦</span><span>普通工作簿<small>${workbook.sheets.length} 张工作表</small></span></button>${views.map(view => `<button type="button" data-workbook-view="${esc(view.id)}" aria-current="${view.id === selected}" title="${esc(view.title)}"><span class="ws-nav-icon" aria-hidden="true">${({ grid: '▦', kanban: '▤', calendar: '▦', gantt: '☷', metric: '#' })[view.type] || '▥'}</span><span>${esc(view.title)}<small>${esc(SPREADSHEET_VIEW_TYPES[view.type])}</small></span></button>`).join('')}`;
    picker.innerHTML = `<option value="">普通工作簿</option>${views.map(view => `<option value="${esc(view.id)}" ${selected === view.id ? 'selected' : ''}>${esc(view.title)}</option>`).join('')}`;
    for (const button of element.querySelectorAll('[data-workspace-create]')) button.disabled = !editor.isEditable() || editor.isBusy();
    for (const button of nav.querySelectorAll('button')) button.disabled = switching;
    picker.disabled = switching;
    const active = nav.querySelector('[aria-current=true]'), bounds = nav.getBoundingClientRect(), item = active?.getBoundingClientRect();
    if (item && bounds.height > 0) {
      if (item.bottom > bounds.bottom) nav.scrollTop += item.bottom - bounds.bottom;
      else if (item.top < bounds.top) nav.scrollTop -= bounds.top - item.top;
    }
  }
  function renderHeading() {
    const definition = workbook.extensions?.views.find(view => view.id === selected);
    const source = definition?.source;
    preview.querySelector('[data-workspace-title]').textContent = definition?.title || '视图不可用';
    preview.querySelector('[data-workspace-source]').textContent = definition ? `${SPREADSHEET_VIEW_TYPES[definition.type]} · ${workbook.sheets.find(sheet => sheet.id === source.sheetId)?.name || '工作表已删除'} · ${source.range}` : '';
  }
  async function renderPreview() {
    const definition = workbook.extensions?.views.find(view => view.id === selected);
    charts(); charts = () => {};
    frame.hidden = !!selected; preview.hidden = !selected;
    if (!selected) { body.replaceChildren(); return; }
    renderHeading();
    body.innerHTML = renderSpreadsheetViewBody(workbook, selected);
    charts = mountSpreadsheetCharts(body, workbook); await charts.ready;
  }
  async function selectView(viewId = '') {
    if (disposed || switching) return false;
    switching = true; renderNavigation(); onState();
    try {
      const fresh = await editor.flush();
      if (disposed) return false;
      const definition = fresh.extensions?.views.find(view => view.id === viewId);
      if (viewId && !definition) throw new Error('此视图已不存在，请重新选择。');
      if (definition && smartTypes.has(definition.type)) throw new Error('智能表格已使用独立页面，请通过“转换为智能表格”打开转换窗口。');
      workbook = fresh; selected = viewId;
      await renderPreview();
      return true;
    } catch (error) { if (!disposed) onError(error); return false; }
    finally { switching = false; if (!disposed) { renderNavigation(); onState(); } }
  }
  const click = event => {
    const target = event.target.closest('[data-workbook-view],[data-workspace-create],[data-workspace-settings]');
    if (!target || target.disabled || !element.contains(target)) return;
    if (target.hasAttribute('data-workbook-view')) void selectView(target.dataset.workbookView);
    else if (target.hasAttribute('data-workspace-settings')) void editor.openViews(selected);
    else void editor.openViews('', { mode: target.dataset.workspaceCreate });
  };
  const change = () => void selectView(picker.value);
  element.addEventListener('click', click); picker.addEventListener('change', change);
  renderNavigation();
  return {
    selectView, getSelected: () => selected,
    async refresh(viewId = selected) {
      const fresh = editor.getWorkbook();
      return selectView(fresh.extensions?.views.some(view => view.id === viewId) ? viewId : '');
    },
    flush: () => Promise.resolve(), isDirty: () => false, isBusy: () => switching,
    setEditable() { renderNavigation(); },
    reset(next) { charts(); charts = () => {}; workbook = next; selected = ''; frame.hidden = false; preview.hidden = true; body.replaceChildren(); renderNavigation(); },
    sync(next) {
      workbook = next; renderNavigation();
      if (!selected || switching) return;
      const definition = workbook.extensions?.views.find(view => view.id === selected);
      if (definition && smartTypes.has(definition.type)) selected = '';
      void renderPreview().catch(onError);
    },
    updateAccess() {
      for (const button of element.querySelectorAll('[data-workspace-create]')) button.disabled = !editor.isEditable() || editor.isBusy();
      settings.disabled = !editor.canOpenViews() || editor.isBusy();
    },
    destroy() { disposed = true; charts(); element.removeEventListener('click', click); picker.removeEventListener('change', change); },
  };
}
