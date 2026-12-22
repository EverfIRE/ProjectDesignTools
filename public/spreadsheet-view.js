import {automaticCellInk} from './spreadsheet-colors.js';
import {markSheetCells,renderSheetPeers} from './spreadsheet-peers.js';
import {sourceKey,peerSource} from './resource-presence.js';
import { normalizeWorkbook, cellAddress, columnName } from './core/spreadsheet.js';
import { createFormulaEngine, formatCellValue } from './core/spreadsheet-formula.js';
import { downloadSpreadsheet } from './spreadsheet-io.js';
import { renderSpreadsheetDataView, renderSpreadsheetViewBody, mountSpreadsheetCharts, renderSpreadsheetReaderNavigation } from './spreadsheet-data-view.js';
import { mountFloatingSpreadsheetViews } from './spreadsheet-floating.js';
import { mountSpreadsheetCalculation } from './spreadsheet-preview-controller.js';
import {esc as escapeSpreadsheetHtml} from './core/escape-html.js';

export {escapeSpreadsheetHtml};
const esc = escapeSpreadsheetHtml;
export const rowHeight = (sheet, row) => sheet.rowHeights?.[row] || 28;
export const columnWidth = (sheet, column) => sheet.columnWidths?.[column] || 112;
export function cellCss(cell) {
  const style = cell?.style || {}, rules = [];
  if (style.bold) rules.push('font-weight:700');
  if (style.italic) rules.push('font-style:italic');
  if (style.underline) rules.push('text-decoration:underline');
  if (style.wrap) rules.push('white-space:pre-wrap;overflow-wrap:anywhere');
  const ink = /^#[a-f0-9]{6}$/i.test(style.textColor || '') ? style.textColor : automaticCellInk(style.fillColor);
  if (ink) rules.push(`color:${ink}`);
  if (/^#[a-f0-9]{6}$/i.test(style.fillColor || '')) rules.push(`background-color:${style.fillColor}`);
  if (['left','center','right'].includes(style.align)) rules.push(`text-align:${style.align}`);
  return rules.join(';');
}
export function sheetOffsets(sheet) {
  const rows = [0], columns = [48];
  for (let r = 0; r < sheet.rowCount; r++) rows.push(rows.at(-1) + rowHeight(sheet, r));
  for (let c = 0; c < sheet.columnCount; c++) columns.push(columns.at(-1) + columnWidth(sheet, c));
  return { rows, columns };
}
function selected(rect, row, column) { return rect && row >= rect.startRow && row <= rect.endRow && column >= rect.startColumn && column <= rect.endColumn; }
export function renderSheetTable(workbook, sheet, { startRow = 0, endRow = Math.min(sheet.rowCount, 60), selection, engine = createFormulaEngine(workbook), editable = false } = {}) {
  const offsets = sheetOffsets(sheet), width = offsets.columns.at(-1);
  const colgroup = `<colgroup><col style="width:48px">${Array.from({ length:sheet.columnCount }, (_, c) => `<col style="width:${columnWidth(sheet,c)}px">`).join('')}</colgroup>`;
  let html = `<table class="ws-grid" role="grid" data-author-sheet="${esc(sheet.id)}" aria-label="${esc(sheet.name)}" aria-rowcount="${sheet.rowCount + 1}" aria-colcount="${sheet.columnCount + 1}" style="width:${width}px">${colgroup}<thead><tr><th class="ws-corner" aria-label="选择全部" data-grid-corner></th>${Array.from({length:sheet.columnCount},(_,c)=>`<th scope="col" data-column="${c}" aria-label="${columnName(c)} 列">${columnName(c)}</th>`).join('')}</tr></thead><tbody>`;
  if (startRow) html += `<tr class="ws-spacer" aria-hidden="true"><td colspan="${sheet.columnCount + 1}" style="height:${offsets.rows[startRow]}px"></td></tr>`;
  for (let row = startRow; row < endRow; row++) {
    html += `<tr style="height:${rowHeight(sheet,row)}px" aria-rowindex="${row+2}"><th scope="row" data-row="${row}">${row+1}</th>`;
    for (let column = 0; column < sheet.columnCount; column++) {
      const merge = sheet.merges.find(m => row >= m.startRow && row <= m.endRow && column >= m.startColumn && column <= m.endColumn);
      if (merge && (column !== merge.startColumn || row !== Math.max(merge.startRow, startRow))) continue;
      const valueRow = merge?.startRow ?? row, address = cellAddress(valueRow,column), cell = sheet.cells[address];
      const result = engine.getCell(sheet.id,address), value = formatCellValue(cell,result), isSelected = selected(selection,valueRow,column) || (merge && selection && merge.startRow <= selection.endRow && merge.endRow >= selection.startRow && merge.startColumn <= selection.endColumn && merge.endColumn >= selection.startColumn);
      const title = [cell?.formula, result.warning, result.error && !result.warning ? result.error : null].filter(Boolean).join('\n');
      const style = cellCss(cell), numeric = typeof (result.error && result.cached !== undefined ? result.cached : result.value) === 'number';
      html += `<td role="gridcell" data-cell="${address}" data-row="${valueRow}" data-column="${column}" aria-colindex="${column+2}" aria-selected="${!!isSelected}" class="${[isSelected?'is-selected':'',result.error?'has-error':'',numeric?'is-number':'',cell?.formula?'has-formula':''].filter(Boolean).join(' ')}"${merge?` rowspan="${Math.min(endRow-1,merge.endRow)-row+1}" colspan="${merge.endColumn-merge.startColumn+1}"`:''}${style?` style="${style}"`:''}${title?` title="${esc(title)}"`:''}${editable?' aria-readonly="false"':' aria-readonly="true"'}><span>${esc(value)}</span>${result.warning?`<small class="ws-cache-flag">${result.calculationState==='pending'?'计算中':result.calculationState==='unavailable'?'待检查':result.error?'计算错误':'计算提示'}</small>`:''}</td>`;
    }
    html += '</tr>';
  }
  if (endRow < sheet.rowCount) html += `<tr class="ws-spacer" aria-hidden="true"><td colspan="${sheet.columnCount + 1}" style="height:${offsets.rows.at(-1)-offsets.rows[endRow]}px"></td></tr>`;
  return `${html}</tbody></table>`;
}
export function mountSheetViewport(scroller, initial = {}) {
  let options = { ...initial }, currentStart = -1, currentEnd = -1, frame = 0, disposed = false;
  let offsets, engine, sheet, scale = 1;
  function configure() { const workbook = options.workbook; sheet = workbook.sheets.find(s=>s.id===options.sheetId) || workbook.sheets[0]; offsets=sheetOffsets(sheet); engine=options.engine||createFormulaEngine(workbook); currentStart=-1; }
  function render(force=false) {
    if(disposed)return;
    const top = Math.max(0, scroller.scrollTop / scale - 28);
    const bottom = top + (scroller.clientHeight || 400) / scale;
    let lo=0,hi=sheet.rowCount;
    while(lo<hi){const mid=(lo+hi)>>>1;if(offsets.rows[mid+1]<top)lo=mid+1;else hi=mid;}
    const start=Math.max(0,lo-6); let end=Math.min(sheet.rowCount,lo+12);
    while(end<sheet.rowCount&&offsets.rows[end]<bottom)end++;
    end=Math.min(sheet.rowCount,end+6);
    if(!force&&start===currentStart&&end===currentEnd)return;
    currentStart=start;currentEnd=end;
    scroller.innerHTML=renderSheetTable(options.workbook,sheet,{startRow:start,endRow:end,selection:options.selection,engine,editable:options.editable});
    options.onRender?.();
  }
  function onScroll(){cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>render());}
  scroller.addEventListener('scroll',onScroll,{passive:true});
  const observer=typeof ResizeObserver!=='undefined'?new ResizeObserver(()=>render()):null;observer?.observe(scroller);
  configure();render(true);
  return {
    update(next={}, { resetScroll=false }={}) {const changed=next.forceFormula||next.workbook&&next.workbook!==options.workbook||next.sheetId&&next.sheetId!==options.sheetId;options={...options,...next};if(changed)configure();if(resetScroll){scroller.scrollTop=0;scroller.scrollLeft=0;}render(true);},
    setScale(nextScale) {
      if (disposed || !Number.isFinite(nextScale) || nextScale <= 0 || nextScale === scale) return;
      const x = (scroller.scrollLeft + scroller.clientWidth / 2) / scale;
      const y = (scroller.scrollTop + scroller.clientHeight / 2) / scale;
      scale = nextScale;
      if (scale === 1) scroller.style.removeProperty('--ws-viewport-scale');
      else scroller.style.setProperty('--ws-viewport-scale', String(scale));
      scroller.scrollTo({ left:x * scale - scroller.clientWidth / 2,
        top:y * scale - scroller.clientHeight / 2, behavior:'instant' });
      render();
    },
    setSelection(selection) {options.selection=selection;for(const cell of scroller.querySelectorAll('[data-cell]')){const r=Number(cell.dataset.row),c=Number(cell.dataset.column),merge=sheet.merges.find(m=>m.startRow===r&&m.startColumn===c);const active=selected(selection,r,c)||(merge&&selection&&merge.startRow<=selection.endRow&&merge.endRow>=selection.startRow&&merge.startColumn<=selection.endColumn&&merge.endColumn>=selection.startColumn);cell.classList.toggle('is-selected',!!active);cell.setAttribute('aria-selected',String(!!active));}},
    ensureVisible(row, column) {
      const y = offsets.rows[row] * scale, bottom = (offsets.rows[row + 1] + 28) * scale;
      const x = offsets.columns[column] * scale, right = offsets.columns[column + 1] * scale;
      const headingWidth = 48 * scale;
      if (y < scroller.scrollTop) scroller.scrollTop = y;
      else if (bottom > scroller.scrollTop + scroller.clientHeight) scroller.scrollTop = bottom - scroller.clientHeight;
      if (x < scroller.scrollLeft + headingWidth) scroller.scrollLeft = x - headingWidth;
      else if (right > scroller.scrollLeft + scroller.clientWidth) scroller.scrollLeft = right - scroller.clientWidth;
      render();
    },
    destroy() {
      disposed = true;
      cancelAnimationFrame(frame);
      observer?.disconnect();
      scroller.removeEventListener('scroll', onScroll);
      if (scale !== 1) scroller.style.removeProperty('--ws-viewport-scale');
    },
  };
}
export function renderSpreadsheet(input, { editable=false, blockId='', viewId='' }={}) {
  let workbook;try{workbook=normalizeWorkbook(input);}catch(error){return `<div class="ws-view ws-invalid" role="alert">电子表格无法显示：${esc(error.message)}</div>`;}
  if(viewId)return renderSpreadsheetDataView(workbook,{editable,blockId,viewId});
  const sheet=workbook.sheets.find(s=>s.id===workbook.activeSheet)||workbook.sheets[0];
  const hasViews=workbook.extensions?.views.some(view=>!['grid','kanban','calendar','gantt'].includes(view.type));
  const json=JSON.stringify(workbook).replace(/</g,'\\u003c').replace(/>/g,'\\u003e').replace(/&/g,'\\u0026');
  return `<section class="ws-view" data-spreadsheet-view data-block-id="${esc(blockId)}"><script type="application/json" class="ws-workbook-data">${json}</script><div class="ws-view-toolbar"><strong class="ws-view-title" data-ws-title role="button" tabindex="0" title="打开电子表格" aria-label="打开电子表格">电子表格</strong><span class="ws-view-meta">${workbook.sheets.length} 张工作表</span>${editable?'<button type="button" data-ws-open>打开编辑</button>':''}<button type="button" data-ws-export="xlsx">导出 Excel</button><button type="button" data-ws-export="csv">导出 CSV</button></div>${hasViews?`<div class="ws-reader-workspace">${renderSpreadsheetReaderNavigation(workbook)}<div class="ws-reader-main"><div data-ws-reader-raw>`:''}<div class="ws-sheet-tabs" role="tablist" aria-label="工作表">${workbook.sheets.map(s=>`<button type="button" role="tab" aria-selected="${s.id===sheet.id}" data-sheet-id="${esc(s.id)}">${esc(s.name)}</button>`).join('')}</div><div class="ws-reader-stage"><div class="ws-reader-grid ws-scroll" tabindex="0" aria-label="表格内容，可横向和纵向滚动">${renderSheetTable(workbook,sheet)}</div><div class="ws-floating-layer" data-ws-floating></div></div>${hasViews?'</div><div class="ws-data-view-body" data-ws-reader-preview hidden></div></div></div>':''}<p class="ws-view-status" role="status" aria-live="polite"></p></section>`;
}
export function mountSpreadsheetViews(root, { onEdit, resolveResource, spreadsheetContext }={}) {
  const cleanups=[],readies=[];
  for(const host of root.querySelectorAll('[data-spreadsheet-view]')) {
    if(host.dataset.wsMounted==='true')continue;
    host.dataset.wsMounted='true';
    let workbook;try{workbook=normalizeWorkbook(JSON.parse(host.querySelector('.ws-workbook-data').textContent));}catch{continue;}
    let sheetId=workbook.activeSheet,busy=false,opening=false,disposed=false,selectedView=host.dataset.viewId||'';
    const scroller=host.querySelector('.ws-scroll'),status=host.querySelector('.ws-view-status');
    const target=spreadsheetContext?.(host.dataset.blockId),session=target?.session;
    let peers=[];
    const mark=()=>{if(peers.length&&scroller)markSheetCells(scroller,sheetId,peers);};
    const viewport=scroller?mountSheetViewport(scroller,{workbook,sheetId,onRender:mark}):null;
    if(session?.isShared&&sourceKey(target)){
      const roster=document.createElement('div');
      roster.className='ws-peers';
      host.querySelector('.ws-view-toolbar')?.after(roster);
      const draw=()=>{
        const next=session.peers.filter(peer=>peer.clientId!==session.room?.clientId&&peer.surface==='spreadsheet'&&peerSource(peer)===sourceKey(target));
        if(peers.length===next.length&&peers.every((peer,i)=>peer===next[i]))return;
        peers=next;
        if(scroller)markSheetCells(scroller,sheetId,peers);
        renderSheetPeers(roster,workbook,peers);
      };
      const unsubscribe=session.observeCollaboration({onPeers:draw});
      draw();cleanups.push(()=>{unsubscribe();roster.remove();});
    }
    let chartCleanup=host.dataset.viewId?mountSpreadsheetCharts(host,workbook):()=>{};
    const readerPreview=host.querySelector('[data-ws-reader-preview]'),readerRaw=host.querySelector('[data-ws-reader-raw]');
    function renderSelectedView(){
      chartCleanup();
      const body=readerPreview||host.querySelector('.ws-data-view-body');
      if(body&&selectedView){body.innerHTML=renderSpreadsheetViewBody(workbook,selectedView);chartCleanup=mountSpreadsheetCharts(body,workbook);}
      else {readerPreview?.replaceChildren();chartCleanup=()=>{};}
      if(readerPreview){readerPreview.hidden=!selectedView;readerRaw.hidden=!!selectedView;}
      for(const button of host.querySelectorAll('[data-ws-reader-view]'))button.setAttribute('aria-current',String(button.dataset.wsReaderView===selectedView));
    }
    const floatingLayer=host.querySelector('[data-ws-floating]');let floating=null;
    if(floatingLayer&&workbook.extensions?.floating.length){floating=mountFloatingSpreadsheetViews(floatingLayer,{workbook,sheetId,editable:false,calculateCurrent:false,excludedViewTypes:['grid','kanban','calendar','gantt'],resolveResource,getViewport:()=>({offsetX:48-scroller.scrollLeft,offsetY:28-scroller.scrollTop,scale:1}),onOpen:()=>void open()});}
    const scrollFloat=()=>floating?.position();scroller?.addEventListener('scroll',scrollFloat,{passive:true});
    const open=async()=>{
      if(opening||disposed)return;opening=true;
      try{if(onEdit)await onEdit(host.dataset.blockId);else{const {openSpreadsheetEditor}=await import('./spreadsheet-editor.js');if(!disposed)openSpreadsheetEditor({...target,workbook,editable:false,resolveResource});}}
      catch(error){if(!disposed)status.textContent=`无法打开电子表格：${error.message}`;}
      finally{opening=false;}
    };
    const calculation=mountSpreadsheetCalculation(workbook,{onResult:async()=>{
      if(disposed)return;viewport?.update({workbook,forceFormula:true});
      if(selectedView){renderSelectedView();await chartCleanup.ready;}
      if(!disposed){floating?.update({workbook});await floating?.ready;}
    },onError:error=>{if(!disposed)status.textContent=error.message;}});
    readies.push(Promise.all([chartCleanup.ready,calculation.ready,floating?.ready]));
    const click=async event=>{
      const button=event.target.closest('button');
      if(button&&host.contains(button)){
        if(button.hasAttribute('data-ws-reader-view')){event.preventDefault();event.stopPropagation();selectedView=button.dataset.wsReaderView;renderSelectedView();return;}
        if(button.dataset.sheetId){sheetId=button.dataset.sheetId;for(const tab of host.querySelectorAll('[data-sheet-id]'))tab.setAttribute('aria-selected',String(tab.dataset.sheetId===sheetId));viewport?.update({sheetId},{resetScroll:true});floating?.update({sheetId});return;}
        if(button.hasAttribute('data-ws-open')){event.preventDefault();event.stopPropagation();await open();return;}
        if(button.dataset.wsExport&&!busy){busy=true;button.disabled=true;status.textContent='正在导出…';try{await calculation.ready;if(disposed)return;const result=await downloadSpreadsheet(workbook,{format:button.dataset.wsExport,sheetId,name:workbook.sheets.find(s=>s.id===sheetId).name});status.textContent=result.warnings?.join('；')||'导出文件已生成';}catch(error){status.textContent=`导出失败：${error.message}`;}finally{busy=false;button.disabled=false;}}
        return;
      }
      const header=event.target.closest('.ws-view-toolbar');
      if(header&&host.contains(header)&&!event.target.closest('a,input,textarea,select,summary,[contenteditable]')){event.preventDefault();event.stopPropagation();await open();}
    };
    const titleKey=event=>{if(event.target.matches('[data-ws-title]')&&['Enter',' '].includes(event.key)){event.preventDefault();event.stopPropagation();return open();}};
    host.addEventListener('keydown',titleKey);host.addEventListener('click',click);
    cleanups.push(()=>{disposed=true;calculation.destroy();viewport?.destroy();chartCleanup();floating?.destroy();scroller?.removeEventListener('scroll',scrollFloat);host.removeEventListener('click',click);host.removeEventListener('keydown',titleKey);delete host.dataset.wsMounted;});
  }
  const cleanup=()=>cleanups.forEach(fn=>fn());cleanup.ready=Promise.all(readies);return cleanup;
}
