import {markSheetCells,sheetLocation} from './spreadsheet-peers.js';
import { normalizeWorkbook, createWorkbook, cellAddress, parseCellAddress, SPREADSHEET_LIMITS } from './core/spreadsheet.js';
import { createFormulaEngine, formatCellValue } from './core/spreadsheet-formula.js';
import { selectionRect, selectedAddresses, rawCellInput, setCellInputs, clearCells, formatCells, mergeCells, unmergeCells, parseTsv, serializeTsv, pasteCells, offsetFormula, changeSheetAxis, addSheet, renameSheet, deleteSheet, resizeDimension } from './core/spreadsheet-edit.js';
import { mountSheetViewport, escapeSpreadsheetHtml as esc } from './spreadsheet-view.js';
import { importSpreadsheet, downloadSpreadsheet } from './spreadsheet-io.js';

const button = (action, text, title=text, extra='') => `<button type="button" data-ws-action="${action}" title="${esc(title)}" aria-label="${esc(title)}" ${extra}>${text}</button>`;
export function renderSpreadsheetEditor({ title='电子表格', editable=true }={}) {
  const disabled=editable?'':'disabled';
  return `<div class="ws-editor"><header class="ws-editor-header"><div><h2>${esc(title)}</h2><span class="ws-save-state">${editable?'尚无更改':'只读，可以查看和导出'}</span></div><div>${button('export-xlsx','导出 Excel')}${button('save','保存到页面','保存到页面（Ctrl+S）',disabled)}${button('close','关闭','关闭表格')}</div></header><div class="ws-editor-toolbar" aria-label="表格工具"><div class="ws-tool-group">${button('undo','撤销','撤销（Ctrl+Z）',disabled)}${button('redo','重做','重做（Ctrl+Y）',disabled)}${button('import','导入','导入 Excel / WPS / CSV',disabled)}${button('export-csv','导出 CSV')}</div><div class="ws-tool-group">${button('bold','<b>粗体</b>','粗体',`aria-pressed="false" ${disabled}`)}${button('italic','<i>斜体</i>','斜体',`aria-pressed="false" ${disabled}`)}${button('underline','<u>下划线</u>','下划线',`aria-pressed="false" ${disabled}`)}<label class="ws-compact-label">格式<select data-ws-format ${disabled} aria-label="数字格式"><option value="">常规</option><option value="0">整数</option><option value="0.00">两位小数</option><option value="#,##0.00">千位分隔</option><option value="0.00%">百分比</option><option value="¥#,##0.00">人民币</option><option value="yyyy-mm-dd">日期</option><option value="@">文本</option></select></label><label class="ws-color-label" title="文字颜色">字色<input type="color" value="#24334A" data-ws-color="textColor" aria-label="文字颜色" ${disabled}></label><label class="ws-color-label" title="填充颜色">底色<input type="color" value="#FFFFFF" data-ws-color="fillColor" aria-label="填充颜色" ${disabled}></label></div><div class="ws-tool-group"><label class="ws-compact-label">对齐<select data-ws-align ${disabled} aria-label="文字对齐"><option value="left">居左</option><option value="center">居中</option><option value="right">居右</option></select></label>${button('wrap','换行','自动换行',`aria-pressed="false" ${disabled}`)}${button('merge','合并','合并单元格（仅保留一个非空单元格时可用）',disabled)}${button('unmerge','取消合并','取消合并单元格',disabled)}</div><details class="ws-more-tools"><summary>行列与清除</summary><div>${button('row-insert','插入行','在选区前插入行',disabled)}${button('row-delete','删除行','删除选中的行',disabled)}${button('column-insert','插入列','在选区前插入列',disabled)}${button('column-delete','删除列','删除选中的列',disabled)}${button('row-height','设置行高','设置选中行的高度',disabled)}${button('column-width','设置列宽','设置选中列的宽度',disabled)}${button('clear','清除内容','清除内容，保留格式',disabled)}${button('clear-all','清除内容与格式','清除选区内容和格式',disabled)}</div></details></div><div class="ws-formula-bar"><input data-ws-address aria-label="单元格或选区地址" value="A1" spellcheck="false"><span>公式 / 内容</span><textarea rows="1" data-ws-formula aria-label="公式或单元格内容" placeholder="输入内容或 =SUM(A1:A10)" autocomplete="off" spellcheck="false" ${editable?'':'readonly'}></textarea>${button('apply','填入选区','将公式栏内容填入所选单元格（Ctrl+Enter）',disabled)}</div><div class="ws-editor-grid ws-scroll" tabindex="0" aria-label="电子表格，使用方向键移动，按 Enter 或双击编辑"></div><div class="ws-editor-footer"><div class="ws-sheet-tabs" role="tablist" aria-label="工作表"></div><div class="ws-sheet-actions">${button('sheet-add','＋ 工作表','新增工作表',disabled)}${button('sheet-rename','重命名','重命名当前工作表',disabled)}${button('sheet-delete','删除工作表','删除当前工作表',disabled)}</div><span class="ws-selection-info"></span></div><div class="ws-editor-message" role="status" aria-live="polite"></div><input class="ws-file-input" type="file" accept=".xlsx,.xls,.et,.csv,.tsv,.ods" hidden></div>`;
}
export function mountSpreadsheetEditor(container, options={}) {
  let editable=options.editable!==false;
  let workbook=normalizeWorkbook(options.workbook ?? createWorkbook()), saved=JSON.stringify(workbook), sheetId=workbook.activeSheet;
  let anchor={row:0,column:0}, head={...anchor}, undo=[],redo=[],busy=false,disposed=false,dragging=false,inline=null,formulaDirty=false,clipboard=null,historyBytes=0,sheetRename=null;
  container.innerHTML=renderSpreadsheetEditor({...options,editable});
  const editor=container.querySelector('.ws-editor'),scroller=editor.querySelector('.ws-scroll'),formula=editor.querySelector('[data-ws-formula]'),addressField=editor.querySelector('[data-ws-address]'),message=editor.querySelector('.ws-editor-message');
  const sheet=()=>workbook.sheets.find(s=>s.id===sheetId)||workbook.sheets[0];
  const rect=()=>selectionRect(anchor,head);
  const dirty=()=>formulaDirty||!!(sheetRename&&sheetRename.input.value!==sheetRename.previous)||!!(inline&&inline.input.value!==rawCellInput(sheet().cells[cellAddress(inline.row,inline.column)]))||JSON.stringify(workbook)!==saved;
  const announce=(text,error=false)=>{message.textContent=text;message.classList.toggle('is-error',error);};
  let peers=[];
  const mark=()=>markSheetCells(scroller,sheetId,peers);
  const viewport=mountSheetViewport(scroller,{workbook,sheetId,selection:rect(),editable,onRender:mark});
  const historyPush=()=>{const snapshot=JSON.stringify(workbook);undo.push(snapshot);historyBytes+=snapshot.length;while(undo.length>40||historyBytes>8*1024*1024){historyBytes-=undo.shift().length;}redo=[];};
  function toolbar() {
    const active=sheet().cells[cellAddress(anchor.row,anchor.column)]||{},state=editor.querySelector('.ws-save-state');
    state.textContent=busy?'正在处理…':!editable?'只读，可以查看和导出':dirty()?'有未保存的更改':'已与页面同步';
    state.classList.toggle('is-dirty',editable&&dirty());
    for(const name of ['bold','italic','underline','wrap'])editor.querySelector(`[data-ws-action="${name}"]`).setAttribute('aria-pressed',String(!!active.style?.[name]));
    for(const b of editor.querySelectorAll('[data-ws-action]')){const action=b.dataset.wsAction;b.disabled=busy&&action!=='close'||!editable&&!['close','export-xlsx','export-csv'].includes(action)||(action==='undo'&&!undo.length)||(action==='redo'&&!redo.length)||(action==='sheet-delete'&&workbook.sheets.length<2);}
    for(const e of editor.querySelectorAll('[data-ws-format],[data-ws-align],[data-ws-color]'))e.disabled=busy||!editable;
    formula.readOnly=busy||!editable;
    options.onSelection?.(sheetLocation(sheetId,rect(),!!inline||formulaDirty));
    options.onState?.({dirty:dirty(),busy,editable});
    const format=editor.querySelector('[data-ws-format]');format.value=[...format.options].some(o=>o.value===(active.numberFormat||''))?(active.numberFormat||''):'';
    editor.querySelector('[data-ws-align]').value=active.style?.align||'left';
    for(const input of editor.querySelectorAll('[data-ws-color]'))input.value=active.style?.[input.dataset.wsColor]||(input.dataset.wsColor==='textColor'?'#24334A':'#FFFFFF');
  }
  function selectionInfo() {
    const r=rect(),a=cellAddress(r.startRow,r.startColumn),b=cellAddress(r.endRow,r.endColumn);
    addressField.value=a===b?a:`${a}:${b}`;
    if(!formulaDirty)formula.value=rawCellInput(sheet().cells[cellAddress(anchor.row,anchor.column)]);
    const count=(r.endRow-r.startRow+1)*(r.endColumn-r.startColumn+1);
    editor.querySelector('.ws-selection-info').textContent=`${count} 个单元格 · ${sheet().rowCount} 行 × ${sheet().columnCount} 列`;
    toolbar();
  }
  function tabs() {
    const parent=editor.querySelector('.ws-sheet-tabs'),existing=new Map([...parent.children].map(el=>[el.dataset.wsSheet,el]));
    for(const s of workbook.sheets){let tab=existing.get(s.id);if(!tab){tab=document.createElement('button');tab.type='button';tab.setAttribute('role','tab');tab.dataset.wsSheet=s.id;}existing.delete(s.id);tab.setAttribute('aria-selected',String(s.id===sheetId));tab.title=editable?'双击重命名工作表':s.name;tab.textContent=s.name;parent.append(tab);}
    for(const tab of existing.values())tab.remove();
  }
  function cancelSheetName(){if(!sheetRename)return;sheetRename.form.remove();sheetRename=null;toolbar();}
  function commitSheetName(){
    if(!sheetRename)return true;
    const current=sheetRename;
    if(!mutate(w=>renameSheet(w,current.id,current.input.value))){current.input.setAttribute('aria-invalid','true');current.input.focus();return false;}
    cancelSheetName();return true;
  }
  function editSheetName(id=sheetId){
    if(!editable||busy||!commitInline()||!commitFormula())return;
    if(sheetRename?.id===id){sheetRename.input.focus();sheetRename.input.select();return;}
    if(!commitSheetName())return;
    const current=workbook.sheets.find(s=>s.id===id);if(!current)return;
    const form=document.createElement('form');form.className='ws-sheet-name-editor';form.innerHTML='<label>工作表名称 <input data-ws-sheet-name maxlength="31" aria-label="工作表名称" autocomplete="off" required></label><button type="submit">确定</button><button type="button" data-ws-rename-cancel>取消</button>';
    const input=form.querySelector('input');input.value=current.name;sheetRename={id,form,input,previous:current.name};
    editor.querySelector('.ws-editor-footer').after(form);
    form.addEventListener('submit',event=>{event.preventDefault();if(commitSheetName())scroller.focus();});
    form.querySelector('[data-ws-rename-cancel]').addEventListener('click',()=>{cancelSheetName();scroller.focus();});
    input.addEventListener('input',()=>{input.removeAttribute('aria-invalid');toolbar();});
    input.addEventListener('keydown',event=>{if(event.isComposing)return;if(event.key==='Escape'){event.preventDefault();event.stopPropagation();cancelSheetName();scroller.focus();}});
    input.focus();input.select();
  }
  function clampSelection() {anchor={row:Math.min(anchor.row,sheet().rowCount-1),column:Math.min(anchor.column,sheet().columnCount-1)};head={row:Math.min(head.row,sheet().rowCount-1),column:Math.min(head.column,sheet().columnCount-1)};}
  function refresh(resetScroll=false) {clampSelection();tabs();viewport.update({workbook,sheetId,selection:rect()},{resetScroll});selectionInfo();}
  function setSelection(point,extend=false,{focus=true,ensure=true}={}) {
    if(!commitInline()||!commitFormula())return false;
    const s=sheet();point={row:Math.max(0,Math.min(s.rowCount-1,point.row)),column:Math.max(0,Math.min(s.columnCount-1,point.column))};
    const merge=s.merges.find(m=>point.row>=m.startRow&&point.row<=m.endRow&&point.column>=m.startColumn&&point.column<=m.endColumn);
    if(merge&&!extend)point={row:merge.startRow,column:merge.startColumn};
    if(!extend)anchor={...point};head={...point};
    viewport.setSelection(rect());selectionInfo();if(ensure)viewport.ensureVisible(head.row,head.column);if(focus)scroller.focus({preventScroll:true});return true;
  }
  function mutate(transform,{resetScroll=false}={}) {
    if(!editable||busy)return false;
    try{const next=normalizeWorkbook(transform(workbook));if(JSON.stringify(next)===JSON.stringify(workbook))return true;historyPush();workbook=next;sheetId=workbook.sheets.some(s=>s.id===sheetId)?sheetId:workbook.activeSheet;formulaDirty=false;announce('');refresh(resetScroll);return true;}catch(error){announce(error.message,true);return false;}
  }
  function guardSelection() {const r=rect();if((r.endRow-r.startRow+1)*(r.endColumn-r.startColumn+1)>SPREADSHEET_LIMITS.cells)throw new Error('一次最多填写或设置 50000 个单元格，请缩小选区');}
  function commitFormula(fill=false) {
    if(!formulaDirty&&!fill)return true;
    if(!editable||busy)return false;
    const value=formula.value;
    try{if(fill)guardSelection();const ok=mutate(w=>setCellInputs(w,sheetId,(fill?selectedAddresses(rect()):[cellAddress(anchor.row,anchor.column)]).map(a=>[a,value])));if(ok){formulaDirty=false;selectionInfo();}return ok;}catch(error){announce(error.message,true);return false;}
  }
  function commitInline(cancel=false) {
    if(!inline)return true;
    const current=inline;inline=null;
    if(!cancel&&!mutate(w=>setCellInputs(w,sheetId,[[cellAddress(current.row,current.column),current.input.value]]))){inline=current;current.input.focus();return false;}
    current.input.remove();current.element.classList.remove('is-editing');return true;
  }
  function editCell(initial) {
    if(!editable||busy)return;
    if(!commitInline()||!commitFormula())return;viewport.ensureVisible(anchor.row,anchor.column);
    const element=scroller.querySelector(`[data-cell="${cellAddress(anchor.row,anchor.column)}"]`);if(!element)return;
    const input=document.createElement('textarea');input.rows=1;input.className='ws-inline-cell';input.setAttribute('aria-label',`编辑 ${cellAddress(anchor.row,anchor.column)}`);input.value=initial??rawCellInput(sheet().cells[cellAddress(anchor.row,anchor.column)]);input.autocomplete='off';input.spellcheck=false;element.classList.add('is-editing');element.append(input);inline={element,input,...anchor};
    input.addEventListener('blur',()=>{if(inline?.input===input)commitInline();});
    input.addEventListener('input',toolbar);
    input.addEventListener('keydown',event=>{if(event.isComposing)return;if(event.key==='Escape'){event.preventDefault();event.stopPropagation();commitInline(true);scroller.focus();}else if((event.key==='Enter'&&!event.altKey)||event.key==='Tab'){event.preventDefault();event.stopPropagation();const ok=commitInline();if(ok)setSelection({row:anchor.row+(event.key==='Enter'?(event.shiftKey?-1:1):0),column:anchor.column+(event.key==='Tab'?(event.shiftKey?-1:1):0)});}});
    input.focus();if(initial===undefined)input.select();else input.setSelectionRange(input.value.length,input.value.length);
  }
  async function save() {
    if(!editable||busy)return false;
    if(!commitSheetName())return false;
    if(!commitInline()||!commitFormula())return false;
    if(typeof options.onSave!=='function'){announce('此视图没有可用的保存入口，请导出文件保留修改',true);return false;}
    const snapshot=normalizeWorkbook(workbook),serialized=JSON.stringify(snapshot);busy=true;toolbar();announce('正在保存到页面…');
    try{await options.onSave(snapshot);saved=serialized;announce('已保存到页面');return true;}catch(error){announce(`保存失败，修改仍保留在此处，可重试或导出：${error.message||error}`,true);return false;}finally{busy=false;if(!disposed)toolbar();}
  }
  async function exportFile(format) {if(busy||!commitInline()||!commitFormula())return;busy=true;toolbar();announce('正在生成文件…');try{const result=await downloadSpreadsheet(workbook,{format,sheetId,name:options.title||sheet().name});announce(result.warnings?.join('；')||'导出文件已生成');}catch(error){announce(`导出失败：${error.message}`,true);}finally{busy=false;if(!disposed)toolbar();}}
  function requestClose() {commitInline();commitFormula();if(busy){announce('正在保存或导入，请完成后关闭',true);return;}if(options.beforeClose?.()===false)return;if(dirty()&&!window.confirm('表格有未保存的更改。关闭会丢弃这些更改；如需保留，请取消后保存到页面或导出文件。仍要关闭吗？'))return;destroy();options.onClose?.();}
  function structural(axis,remove) {const r=rect(),start=axis==='row'?r.startRow:r.startColumn,count=axis==='row'?r.endRow-r.startRow+1:r.endColumn-r.startColumn+1;if(remove&&!window.confirm(`删除所选的 ${count} ${axis==='row'?'行':'列'}及其中内容？可以撤销。`))return;mutate(w=>changeSheetAxis(w,sheetId,axis,start,count,remove));scroller.focus();}
  const actions={
    save,close:requestClose,'export-xlsx':()=>exportFile('xlsx'),'export-csv':()=>exportFile('csv'),
    import:()=>editor.querySelector('.ws-file-input').click(),
    undo:()=>{if(!editable||busy||!undo.length)return;commitInline(true);formulaDirty=false;redo.push(JSON.stringify(workbook));const old=undo.pop();historyBytes-=old.length;workbook=normalizeWorkbook(JSON.parse(old));sheetId=workbook.sheets.some(s=>s.id===sheetId)?sheetId:workbook.activeSheet;announce('已撤销');refresh();},
    redo:()=>{if(!editable||busy||!redo.length)return;commitInline(true);formulaDirty=false;const old=JSON.stringify(workbook);undo.push(old);historyBytes+=old.length;workbook=normalizeWorkbook(JSON.parse(redo.pop()));sheetId=workbook.sheets.some(s=>s.id===sheetId)?sheetId:workbook.activeSheet;announce('已重做');refresh();},
    apply:()=>commitFormula(true),
    merge:()=>mutate(w=>mergeCells(w,sheetId,rect())),unmerge:()=>mutate(w=>unmergeCells(w,sheetId,rect())),
    clear:()=>mutate(w=>clearCells(w,sheetId,rect())),'clear-all':()=>mutate(w=>clearCells(w,sheetId,rect(),{formats:true})),
    'row-insert':()=>structural('row',false),'row-delete':()=>structural('row',true),'column-insert':()=>structural('column',false),'column-delete':()=>structural('column',true),
    'sheet-add':()=>{const name=window.prompt('新工作表名称',`工作表${workbook.sheets.length+1}`);if(name===null)return;if(mutate(w=>addSheet(w,name))){sheetId=workbook.activeSheet;anchor={row:0,column:0};head={...anchor};refresh(true);}},
    'sheet-rename':()=>editSheetName(),
    'sheet-delete':()=>{if(window.confirm(`删除工作表“${sheet().name}”及全部内容？可以撤销。`))mutate(w=>deleteSheet(w,sheetId),{resetScroll:true});},
    'row-height':()=>dimension('row'),'column-width':()=>dimension('column'),
  };
  function dimension(axis) {const s=sheet(),r=rect(),start=axis==='row'?r.startRow:r.startColumn,end=axis==='row'?r.endRow:r.endColumn,current=axis==='row'?(s.rowHeights[start]||28):(s.columnWidths[start]||112),value=window.prompt(axis==='row'?'行高（20–400 像素）':'列宽（36–600 像素）',String(current));if(value===null)return;mutate(w=>{let next=w;for(let i=start;i<=end;i++)next=resizeDimension(next,sheetId,axis,i,Number(value));return next;});}
  for(const name of ['bold','italic','underline','wrap'])actions[name]=()=>{guardSelection();const value=!sheet().cells[cellAddress(anchor.row,anchor.column)]?.style?.[name];mutate(w=>formatCells(w,sheetId,rect(),{[name]:value}));};
  const click=event=>{
    const tab=event.target.closest('[data-ws-sheet]');if(tab){if(busy||!commitSheetName()||!commitInline()||!commitFormula())return;sheetId=tab.dataset.wsSheet;anchor={row:0,column:0};head={...anchor};refresh(true);return;}
    const btn=event.target.closest('[data-ws-action]');if(!btn||btn.disabled)return;
    if(!['close','sheet-rename'].includes(btn.dataset.wsAction)&&!commitSheetName())return;
    try{if(!['close','save','undo','redo','apply'].includes(btn.dataset.wsAction)){if(!commitInline()||!commitFormula())return;}actions[btn.dataset.wsAction]?.();}catch(error){announce(error.message,true);}
  };
  editor.addEventListener('click',click);
  editor.addEventListener('dblclick',event=>{const tab=event.target.closest('[data-ws-sheet]');if(tab){event.preventDefault();editSheetName(tab.dataset.wsSheet);}});
  const pointerDown=event=>{if(event.button!==0||event.target.closest('input,textarea'))return;const cell=event.target.closest('[data-cell]'),row=event.target.closest('th[data-row]'),column=event.target.closest('th[data-column]');if(cell){event.preventDefault();setSelection({row:Number(cell.dataset.row),column:Number(cell.dataset.column)},event.shiftKey,{ensure:false});dragging=true;}else if(row){event.preventDefault();setSelection({row:Number(row.dataset.row),column:0});head={row:Number(row.dataset.row),column:sheet().columnCount-1};viewport.setSelection(rect());selectionInfo();}else if(column){event.preventDefault();setSelection({row:0,column:Number(column.dataset.column)});head={row:sheet().rowCount-1,column:Number(column.dataset.column)};viewport.setSelection(rect());selectionInfo();}else if(event.target.closest('[data-grid-corner]')){event.preventDefault();setSelection({row:0,column:0});head={row:sheet().rowCount-1,column:sheet().columnCount-1};viewport.setSelection(rect());selectionInfo();}};
  const pointerMove=event=>{if(!dragging||!(event.buttons&1))return;const cell=event.target.closest('[data-cell]');if(cell)setSelection({row:Number(cell.dataset.row),column:Number(cell.dataset.column)},true,{ensure:false});};
  const pointerUp=()=>{dragging=false;};
  scroller.addEventListener('pointerdown',pointerDown);scroller.addEventListener('pointermove',pointerMove);window.addEventListener('pointerup',pointerUp);
  scroller.addEventListener('dblclick',event=>{if(event.target.closest('[data-cell]'))editCell();});
  const keydown=event=>{
    if(event.isComposing)return;const mod=event.ctrlKey||event.metaKey,input=event.target.matches('input,select,textarea');
    if(mod&&event.key.toLowerCase()==='s'){event.preventDefault();save();return;}
    if(!input&&mod&&['z','y'].includes(event.key.toLowerCase())){event.preventDefault();actions[event.key.toLowerCase()==='y'||event.shiftKey?'redo':'undo']();return;}
    if(event.target!==scroller)return;
    if(mod&&event.key.toLowerCase()==='a'){event.preventDefault();anchor={row:0,column:0};head={row:sheet().rowCount-1,column:sheet().columnCount-1};viewport.setSelection(rect());selectionInfo();return;}
    const movement={ArrowLeft:[0,-1],ArrowRight:[0,1],ArrowUp:[-1,0],ArrowDown:[1,0],Tab:[0,event.shiftKey?-1:1],PageDown:[20,0],PageUp:[-20,0]};
    if(movement[event.key]){event.preventDefault();const [dr,dc]=movement[event.key];const point={row:head.row+dr,column:head.column+dc};const merged=sheet().merges.find(m=>head.row>=m.startRow&&head.row<=m.endRow&&head.column>=m.startColumn&&head.column<=m.endColumn);if(merged&&!event.shiftKey){if(dr>0)point.row=merged.endRow+dr;if(dc>0)point.column=merged.endColumn+dc;}if(mod){if(dr)point.row=dr>0?sheet().rowCount-1:0;if(dc)point.column=dc>0?sheet().columnCount-1:0;}setSelection(point,event.shiftKey&&event.key!=='Tab');}
    else if(event.key==='Home'||event.key==='End'){event.preventDefault();setSelection({row:mod?(event.key==='Home'?0:sheet().rowCount-1):head.row,column:event.key==='Home'?0:sheet().columnCount-1},event.shiftKey);}
    else if(event.key==='Enter'||event.key==='F2'){event.preventDefault();editCell();}
    else if(event.key==='Delete'||event.key==='Backspace'){event.preventDefault();actions.clear();}
    else if(!mod&&!event.altKey&&event.key.length===1){event.preventDefault();editCell(event.key);}
  };
  editor.addEventListener('keydown',keydown);
  formula.addEventListener('input',()=>{formulaDirty=true;toolbar();});
  formula.addEventListener('keydown',event=>{if(event.isComposing)return;if(event.key==='Enter'&&!event.altKey){event.preventDefault();if(commitFormula(event.ctrlKey||event.metaKey))scroller.focus();}else if(event.key==='Escape'){event.preventDefault();formulaDirty=false;selectionInfo();scroller.focus();}});
  formula.addEventListener('blur',()=>commitFormula());
  addressField.addEventListener('keydown',event=>{if(event.key!=='Enter')return;event.preventDefault();const parts=addressField.value.toUpperCase().split(':'),first=parseCellAddress(parts[0]),last=parseCellAddress(parts[1]||parts[0]);if(parts.length>2||!first||!last||first.row>=sheet().rowCount||last.row>=sheet().rowCount||first.column>=sheet().columnCount||last.column>=sheet().columnCount){announce('地址超出当前工作表，请先插入行列',true);return;}setSelection(first);setSelection(last,true);});
  editor.querySelector('[data-ws-format]').addEventListener('change',event=>{try{guardSelection();mutate(w=>formatCells(w,sheetId,rect(),{numberFormat:event.target.value}));}catch(error){announce(error.message,true);}});
  editor.querySelector('[data-ws-align]').addEventListener('change',event=>{try{guardSelection();mutate(w=>formatCells(w,sheetId,rect(),{align:event.target.value}));}catch(error){announce(error.message,true);}});
  for(const input of editor.querySelectorAll('[data-ws-color]'))input.addEventListener('change',()=>{try{guardSelection();mutate(w=>formatCells(w,sheetId,rect(),{[input.dataset.wsColor]:input.value}));}catch(error){announce(error.message,true);}});
  const copy=event=>{
    if(event.target!==scroller)return;const r=rect();try{guardSelection();const rows=[];const engine=createFormulaEngine(workbook);for(let row=r.startRow;row<=r.endRow;row++){const values=[];for(let col=r.startColumn;col<=r.endColumn;col++){const a=cellAddress(row,col);values.push(formatCellValue(sheet().cells[a],engine.getCell(sheetId,a)));}rows.push(values);}const text=serializeTsv(rows);clipboard={text,range:r,sheetId,cells:structuredClone(sheet().cells)};event.clipboardData.setData('text/plain',text);event.preventDefault();announce('已复制选区，可粘贴到 Excel / WPS');}catch(error){announce(error.message,true);}
  };
  const paste=event=>{
    if(event.target!==scroller||!editable||busy)return;event.preventDefault();const text=event.clipboardData?.getData('text/plain');if(text===undefined)return;
    try{const rows=parseTsv(text),r=rect();let applied=false;if(clipboard?.text===text){guardSelection();const single=rows.length===1&&rows[0].length===1,entries=[];for(let row=0;row<(single?r.endRow-r.startRow+1:rows.length);row++)for(let col=0;col<(single?r.endColumn-r.startColumn+1:rows[row].length);col++){const sourceRow=clipboard.range.startRow+(single?0:row),sourceColumn=clipboard.range.startColumn+(single?0:col),source=clipboard.cells[cellAddress(sourceRow,sourceColumn)],dest=cellAddress(r.startRow+row,r.startColumn+col);entries.push([dest,source?.formula?offsetFormula(source.formula,r.startRow+row-sourceRow,r.startColumn+col-sourceColumn):source?.value===null||source?.value===undefined?'':typeof source.value==='string'?`'${source.value}`:String(source.value)]);}applied=mutate(w=>setCellInputs(w,sheetId,entries));}else applied=mutate(w=>pasteCells(w,sheetId,r,rows));if(applied)announce('已粘贴选区');}catch(error){announce(error.message,true);}
  };
  scroller.addEventListener('copy',copy);scroller.addEventListener('paste',paste);
  scroller.addEventListener('scroll',()=>{if(inline)commitInline();},{passive:true});
  scroller.addEventListener('compositionstart',event=>{if(event.target===scroller)editCell('');});
  editor.querySelector('.ws-file-input').addEventListener('change',async event=>{const file=event.target.files[0];event.target.value='';if(!file||!editable||busy||!commitInline()||!commitFormula())return;busy=true;toolbar();announce('正在导入，当前内容会保留到导入成功…');try{const result=await importSpreadsheet(file);busy=false;if(mutate(()=>result.workbook)){sheetId=workbook.activeSheet;anchor={row:0,column:0};head={...anchor};refresh(true);announce(result.warnings?.join('；')||'已导入，请保存到页面');}}catch(error){announce(`导入失败，原表格未更改：${error.message}`,true);}finally{busy=false;if(!disposed)toolbar();}});
  const beforeUnload=event=>{if(dirty()){event.preventDefault();event.returnValue='';}};window.addEventListener('beforeunload',beforeUnload);
  function destroy(){if(disposed)return;disposed=true;commitInline(true);viewport.destroy();window.removeEventListener('pointerup',pointerUp);window.removeEventListener('beforeunload',beforeUnload);editor.removeEventListener('click',click);editor.removeEventListener('keydown',keydown);container.innerHTML='';}
  tabs();selectionInfo();
  function setEditable(value){
    const next=value!==false;if(next===editable||disposed)return;
    if(!next&&!busy){commitSheetName();commitInline();commitFormula();}
    editable=next;if(inline)inline.input.readOnly=!next;if(sheetRename)sheetRename.input.readOnly=!next;
    if(!inline)viewport.update({editable});tabs();toolbar();
  }
  return {getWorkbook:()=>normalizeWorkbook(workbook),destroy,save,requestClose,isDirty:dirty,isBusy:()=>busy,setEditable,
    setPeers(value){peers=value;mark();},
    setTitle(value){editor.querySelector('h2').textContent=value;options.title=value;},
    acknowledge(value){saved=JSON.stringify(normalizeWorkbook(value));toolbar();},
  };
}
export function openSpreadsheetEditor(options={}) {
  const dialog=document.createElement('dialog');dialog.className='ws-editor-dialog';dialog.setAttribute('aria-label',options.title||'电子表格');document.body.append(dialog);
  const previousFocus=document.activeElement;let closed=false;
  const close=()=>{if(closed)return;closed=true;dialog.close();dialog.remove();if(previousFocus?.isConnected)previousFocus.focus();options.onClose?.();};
  const mounted=mountSpreadsheetEditor(dialog,{...options,onClose:close});
  dialog.addEventListener('cancel',event=>{event.preventDefault();mounted.requestClose();});
  dialog.showModal();dialog.querySelector('.ws-scroll').focus();
  return {...mounted,dialog,destroy(){mounted.destroy();close();}};
}
