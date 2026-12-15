import { normalizeWorkbook } from './core/spreadsheet.js';
import { parseViewRange, viewRangeAddress } from './core/spreadsheet-views.js';
import { convertWorkbookToSmartDocument } from './core/smart-document.js';
import {esc} from './core/escape-html.js';
import { mountSpreadsheetCalculation } from './spreadsheet-preview-controller.js';
import { readSmartTable } from './core/smart-table.js';

const copy = value => structuredClone(value);
const pretty = value => Array.isArray(value) ? value.join('、') : value === null || value === undefined ? '' : String(value);

function defaultRange(sheet, selection) {
  if (selection?.sheetId === sheet.id && selection.range) {
    try {
      const range = parseViewRange(selection.range);
      if (range.endRow > range.startRow || range.endColumn > range.startColumn) return viewRangeAddress(range);
    } catch {}
  }
  let endRow = 0, endColumn = 0;
  for (const address of Object.keys(sheet.cells)) {
    const range = parseViewRange(address);
    endRow = Math.max(endRow, range.endRow); endColumn = Math.max(endColumn, range.endColumn);
  }
  return viewRangeAddress({startRow:0,startColumn:0,endRow,endColumn});
}

/** Convert an owned snapshot; only the host's final onConvert may create a resource. */
export function openSmartDocumentConversion(options = {}) {
  const doc = options.ownerDocument || document, previousFocus = doc.activeElement;
  if (!doc.querySelector('link[data-smart-document-convert-style]')) {
    const link = doc.createElement('link'); link.rel = 'stylesheet'; link.href = new URL('./smart-document-convert.css', import.meta.url).href;
    link.dataset.smartDocumentConvertStyle = ''; doc.head.append(link);
  }
  const resources = () => (typeof options.resources === 'function' ? options.resources() : options.resources) || [];
  const sources = () => [
    ...(options.workbook ? [{id:'current',name:options.title || '当前工作簿',workbook:options.workbook}] : []),
    ...resources().filter(item => item.type === 'spreadsheet').map(item => ({id:item.id,name:item.name,workbook:item.workbook})),
  ];
  const initial = sources();
  const dialog = doc.createElement('dialog'); dialog.className = 'sd-convert-dialog'; dialog.setAttribute('aria-label', '转换为独立智能表格');
  dialog.innerHTML = `<form class="sd-convert-form"><header><div><h2>转换为智能表格</h2><p>生成独立的数据副本，原工作簿保持原样。</p></div><button type="button" data-convert-close aria-label="关闭转换窗口">×</button></header><div class="sd-convert-settings"><label>名称<input name="title" maxlength="120" required value="${esc(`${options.title || '数据'} · 智能表格`.slice(0,120))}"></label><label>数据来源<select name="source">${initial.map(item => `<option value="${esc(item.id)}">${esc(item.id === 'current' ? '当前工作簿 · ' + item.name : item.name)}</option>`).join('')}</select></label><label>来源工作表<select name="sheetId"></select></label><label>已有智能区域<select name="legacyTableId"><option value="">手动选择范围</option></select></label><label>数据范围（首行为字段名）<input name="range" required maxlength="32" placeholder="A1:F20"></label><button type="button" data-convert-preview>更新预览</button></div><div class="sd-convert-summary" data-convert-summary></div><div class="sd-convert-preview" data-convert-content aria-label="转换数据预览"></div><p class="sd-convert-notice" data-convert-status role="status" aria-live="polite"></p><footer><span>以当前窗口中的数据快照转换</span><button type="button" data-convert-close>取消</button><button type="submit" class="sd-convert-primary" data-convert-confirm disabled>创建独立智能表格</button></footer></form>`;
  doc.body.append(dialog);
  const form = dialog.querySelector('form'), fields = form.elements;
  const status = dialog.querySelector('[data-convert-status]'), summary = dialog.querySelector('[data-convert-summary]'), preview = dialog.querySelector('[data-convert-content]');
  const confirm = dialog.querySelector('[data-convert-confirm]'), refresh = dialog.querySelector('[data-convert-preview]');
  let closed = false, busy = false, awaitingConfirmation = false, epoch = 0, timer = 0, calculation = null, prepared = null, workbook = null;
  const announce = (text, error = false) => { if (closed) return; status.textContent = text; status.classList.toggle('is-error', error); };
  function lock() {
    for (const input of form.querySelectorAll('input,select,button')) input.disabled = busy || awaitingConfirmation || !initial.length && !input.hasAttribute('data-convert-close');
    confirm.disabled = busy || !prepared || typeof options.onConvert !== 'function';
    confirm.textContent = awaitingConfirmation ? '检查保存结果' : '创建独立智能表格';
  }
  function close() {
    if (closed) return true;
    if (busy || awaitingConfirmation) { announce('智能表格已提交，正在等待保存确认；请检查保存结果后关闭。'); return false; }
    closed = true; epoch++; clearTimeout(timer); calculation?.destroy(); dialog.close(); dialog.remove();
    if (previousFocus?.isConnected) previousFocus.focus({preventScroll:true});
    return true;
  }
  function source() {
    const selected = sources().find(item => item.id === fields.source.value);
    if (!selected?.workbook) throw new Error('来源工作簿已不存在，请重新选择。');
    return selected;
  }
  function settings() {
    const { title, sheetId, range, legacyTableId } = fields;
    return {
      title: title.value.trim(), sheetId: sheetId.value, range: range.value,
      ...(legacyTableId.value ? { legacyTableId: legacyTableId.value } : {}),
    };
  }
  function selectSheet() {
    prepared = null; confirm.disabled = true;
    const sheet = workbook?.sheets.find(item => item.id === fields.sheetId.value);
    if (!sheet) { announce('请选择可用的工作表。', true); return; }
    fields.range.value = defaultRange(sheet, options.selection);
    const legacy = workbook.extensions?.smartTables.filter(table => table.source.sheetId === sheet.id) || [];
    fields.legacyTableId.innerHTML = '<option value="">手动选择范围</option>' + legacy.map(table => `<option value="${esc(table.id)}">${esc(table.title)}</option>`).join('');
    fields.legacyTableId.disabled = !legacy.length;
    if (options.legacyTableId && legacy.some(table => table.id === options.legacyTableId)) {
      fields.legacyTableId.value = options.legacyTableId; fields.range.value = readSmartTable(workbook, options.legacyTableId).source?.range || legacy.find(table => table.id === options.legacyTableId).source.range;
    }
  }
  function selectSource() {
    try {
      workbook = normalizeWorkbook(copy(source().workbook));
      const sheetId = workbook.sheets.some(sheet => sheet.id === options.selection?.sheetId) ? options.selection.sheetId : workbook.activeSheet;
      fields.sheetId.innerHTML = workbook.sheets.map(sheet => `<option value="${esc(sheet.id)}" ${sheet.id === sheetId ? 'selected' : ''}>${esc(sheet.name)}</option>`).join('');
      selectSheet();
    } catch (error) { workbook = null; prepared = null; announce(error.message, true); lock(); }
  }
  async function updatePreview() {
    if (busy || awaitingConfirmation || closed || !initial.length) return false;
    clearTimeout(timer); const issued = ++epoch;
    calculation?.destroy(); prepared = null; confirm.disabled = true; refresh.disabled = true;
    summary.textContent = ''; preview.replaceChildren(); announce('正在检查数据并计算公式…');
    try {
      const conversionSettings = settings();
      if (!conversionSettings.title) throw new Error('请输入智能表格名称。');
      const selected = source(), sourceSignature = JSON.stringify(selected.workbook);
      const value = normalizeWorkbook(copy(selected.workbook));
      let calculationError;
      calculation = mountSpreadsheetCalculation(value, {onError: error => { calculationError = error; }});
      await calculation.ready;
      if (closed || issued !== epoch) return false;
      if (calculationError) throw calculationError;
      const result = convertWorkbookToSmartDocument(value, conversionSettings);
      if (closed || issued !== epoch) return false;
      const table = result.document.tables[0], shownFields = table.fields.slice(0,12), records = table.records.slice(0,8);
      const hasExtraFields = table.fields.length > shownFields.length;
      summary.textContent = `${table.fields.length} 个字段 · ${table.records.length} 条记录${hasExtraFields || table.records.length > 8 ? ` · 预览前 12 列，最多 8 条记录` : ''}`;
      preview.innerHTML = `<table><thead><tr>${shownFields.map(field => `<th>${esc(field.title)}</th>`).join('')}</tr></thead><tbody>${records.map(record => `<tr>${shownFields.map(field => {
        const value = record.values[field.id];
        return `<td>${esc(pretty(value))}</td>`;
      }).join('')}</tr>`).join('')}${!records.length ? `<tr><td colspan="${shownFields.length}">该范围只有字段名，转换后为空数据表。</td></tr>` : ''}</tbody></table>`;
      prepared = {document:result.document,title:conversionSettings.title,warnings:result.warnings || [],sourceId:selected.id,sourceSignature,settingsSignature:JSON.stringify(conversionSettings)};
      announce(prepared.warnings.length ? prepared.warnings.map(warning => typeof warning === 'string' ? warning : warning.message).join('；') : '预览已就绪。创建后可配置字段、看板、日历和甘特。');
      lock(); return true;
    } catch (error) { if (!closed && issued === epoch) announce(error.message, true); return false; }
    finally { if (!closed && issued === epoch) refresh.disabled = false; }
  }
  function invalidate() {
    if (awaitingConfirmation) return;
    epoch++; calculation?.destroy(); calculation = null; prepared = null; confirm.disabled = true;
    clearTimeout(timer); timer = setTimeout(() => void updatePreview(), 300);
  }
  fields.source.addEventListener('change', () => { selectSource(); invalidate(); });
  fields.sheetId.addEventListener('change', () => { selectSheet(); invalidate(); });
  fields.legacyTableId.addEventListener('change', () => {
    const table = workbook?.extensions?.smartTables.find(item => item.id === fields.legacyTableId.value);
    if (table) fields.range.value = readSmartTable(workbook, table.id).source?.range || table.source.range;
    invalidate();
  });
  fields.title.addEventListener('input', invalidate);
  fields.range.addEventListener('input', () => {
    fields.legacyTableId.value = '';
    invalidate();
  });
  refresh.addEventListener('click', () => void updatePreview());
  for (const button of dialog.querySelectorAll('[data-convert-close]')) button.addEventListener('click', close);
  dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
  form.addEventListener('submit', async event => {
    event.preventDefault(); if (!prepared || busy || closed) return;
    let selected;
    try { selected = awaitingConfirmation ? null : source(); }
    catch (error) { prepared = null; lock(); announce(error.message, true); return; }
    const current = prepared;
    if (!awaitingConfirmation && (current.sourceId !== selected.id || current.sourceSignature !== JSON.stringify(selected.workbook) || current.settingsSignature !== JSON.stringify(settings()))) {
      prepared = null; lock(); announce('数据来源或选区已改变，请更新预览后再创建。', true); return;
    }
    busy = true; lock(); announce(awaitingConfirmation ? '正在检查保存结果…' : '正在创建独立智能表格…');
    try {
      if (typeof options.onConvert !== 'function') throw new Error('没有可用的智能表格创建目标。');
      await options.onConvert({document:copy(current.document),title:current.title,warnings:copy(current.warnings)});
      if (closed) return;
      busy = false; awaitingConfirmation = false; close();
    } catch (error) { if (!closed) { busy = false; awaitingConfirmation = error.code === 'SAVE_PENDING'; lock(); announce(awaitingConfirmation ? error.message : `创建未完成：${error.message}`, !awaitingConfirmation); } }
  });
  dialog.showModal();
  if (initial.length) selectSource(); else announce('当前工程没有可转换的普通表格，请先新建或导入电子表格。', true);
  lock(); const ready = updatePreview();
  return {dialog, ready, close, isBusy:() => busy || awaitingConfirmation, destroy() { if (busy || awaitingConfirmation) return false; return close(); }};
}
