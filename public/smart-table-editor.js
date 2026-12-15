import {
  SMART_TABLE_FIELD_TYPES, SMART_TABLE_VIEW_TYPES, SMART_TABLE_LIMITS,
  readSmartTable, projectSmartTable, makeSmartTableCellEdit, updateSmartTable,
  inferSmartTableFields, makeSmartTableAppendPlan,
} from './core/smart-table.js';
import {esc as escape} from './core/escape-html.js';
import { getSpreadsheetPreviewResults, setSpreadsheetPreviewResults } from './core/spreadsheet-formula.js';

const fieldLabels = { text: '文本', number: '数字', date: '日期', checkbox: '勾选', status: '状态' };
const viewLabels = { grid: '表格', kanban: '看板', calendar: '日历', gantt: '甘特图' };
const checked = value => value ? ' checked' : '';
const selected = (value, expected) => value === expected ? ' selected' : '';
const empty = value => value === null || value === undefined || value === '';
const optionsKeys = ['type', 'titleFieldId', 'groupFieldId', 'dateFieldId', 'startFieldId', 'endFieldId', 'month', 'search', 'sortFieldId', 'sortDirection'];
const pickOptions = options => Object.fromEntries(optionsKeys.filter(key => options[key] !== undefined).map(key => [key, options[key]]));
const rowTitle = (projection, record) => record.displayValues[projection.titleFieldId] || `第 ${record.row + 1} 行`;
const issueText = (record, fieldId) => record.issues.filter(issue => issue.fieldId === fieldId).map(issue => issue.message).join('；');
const draftKey = (row, fieldId) => `${row}:${fieldId}`;
const defaultLimit = 200;
function copyWorkbook(workbook) {
  const copy = structuredClone(workbook), preview = getSpreadsheetPreviewResults(workbook);
  if (preview) setSpreadsheetPreviewResults(copy, preview);
  return copy;
}
function boundedLimit(value, fallback = defaultLimit) { return Number.isInteger(value) ? Math.max(1, Math.min(500, value)) : fallback; }
function statusTone(field, value) { return Math.max(0, (field.options?.indexOf(value) ?? -1) + 1) % 7; }
function fieldValue(record, field) {
  const value = record.displayValues[field.id], issue = issueText(record, field.id);
  let content = escape(value);
  if (field.type === 'status' && value) content = `<span class="smart-status" data-tone="${statusTone(field, value)}">${content}</span>`;
  if (field.type === 'checkbox' && record.typedValues[field.id] !== null) content = `<span class="smart-check" aria-label="${escape(value)}">${record.typedValues[field.id] ? '☑' : '☐'}</span>`;
  if (record.formulas[field.id]) content += `<span class="smart-formula" title="${escape(record.formulas[field.id])}" aria-label="公式">fx</span>`;
  else if (record.computed?.[field.id]) content += '<span class="smart-formula" title="公式生成的结果" aria-label="公式生成的结果">fx</span>';
  if (issue) content += `<span class="smart-issue" title="${escape(issue)}" aria-label="${escape(issue)}">!</span>`;
  return content || '<span class="smart-empty-value">—</span>';
}
function fieldInput(record, field, settings) {
  if (record.formulas[field.id] || record.computed?.[field.id]) return fieldValue(record, field);
  const draft = settings.drafts?.get(draftKey(record.row, field.id));
  const value = draft ? draft.input : record.typedValues[field.id] ?? record.values[field.id] ?? '';
  const issue = draft?.error || issueText(record, field.id);
  const attrs = `data-smart-cell="${escape(field.id)}" data-row="${record.row}" aria-label="第 ${record.row + 1} 行，${escape(field.title)}"${settings.disabled ? ' disabled' : ''}${issue ? ` aria-invalid="true" title="${escape(issue)}"` : ''}`;
  if (field.type === 'status') {
    const invalid = !empty(value) && !field.options.includes(value) ? `<option value="${escape(value)}" selected disabled>${escape(value)}（未定义）</option>` : '';
    return `<select ${attrs}><option value="">未设置</option>${invalid}${field.options.map(option => `<option value="${escape(option)}"${selected(option, value)}>${escape(option)}</option>`).join('')}</select>`;
  }
  if (field.type === 'checkbox') return `<select ${attrs}><option value=""${selected('', String(value))}>未设置</option><option value="false"${selected('false', String(value))}>未勾选</option><option value="true"${selected('true', String(value))}>已勾选</option></select>`;
  if (field.type === 'text') return `<textarea ${attrs} rows="1" maxlength="${SMART_TABLE_LIMITS.text}"${field.required ? ' aria-required="true"' : ''}>${escape(value)}</textarea>${issue ? `<span class="smart-cell-error">${escape(issue)}</span>` : ''}`;
  const type = field.type === 'date' ? 'date' : 'text', inputMode = field.type === 'number' ? ' inputmode="decimal"' : '';
  return `<input ${attrs} type="${type}"${inputMode} value="${escape(value)}" maxlength="${SMART_TABLE_LIMITS.text}"${field.required ? ' aria-required="true"' : ''}>${issue ? `<span class="smart-cell-error">${escape(issue)}</span>` : ''}`;
}
function recordCard(projection, record, settings, extra = '') {
  const body = projection.fields.filter(field => field.id !== projection.titleFieldId && field.id !== projection.groupFieldId && !empty(record.values[field.id])).slice(0, 3)
    .map(field => `<div class="smart-card-field"><span>${escape(field.title)}</span><span>${fieldValue(record, field)}</span></div>`).join('');
  const title = settings.interactive ? `<button type="button" class="smart-record-title" data-smart-record="${record.row}"${settings.disabled ? ' disabled' : ''}>${escape(rowTitle(projection, record))}</button>` : `<strong class="smart-record-title">${escape(rowTitle(projection, record))}</strong>`;
  return `<article class="smart-card"${settings.editable && !settings.disabled ? ` draggable="true" data-smart-drag="${record.row}"` : ''}>${title}${body}${extra}${record.issues.length ? `<span class="smart-card-warning">${record.issues.length} 项需检查</span>` : ''}</article>`;
}
function renderGrid(projection, settings) {
  const limit = boundedLimit(settings.limit), offset = Math.max(0, Number.isInteger(settings.offset) ? settings.offset : 0), records = projection.records.slice(offset, offset + limit);
  let html = `<div class="smart-grid-scroll" tabindex="0" role="region" aria-label="${escape(projection.table.title)}表格"><table class="smart-grid"><thead><tr><th scope="col" class="smart-row-number">行</th>${projection.fields.map(field => `<th scope="col"><span>${escape(field.title)}</span><small>${fieldLabels[field.type]}${field.required ? ' · 必填' : ''}</small></th>`).join('')}</tr></thead><tbody>`;
  html += records.map(record => `<tr${record.empty ? ' class="smart-blank-row"' : ''}><th scope="row" class="smart-row-number">${settings.interactive ? `<button type="button" data-smart-record="${record.row}" aria-label="${settings.editable ? '编辑' : '查看'}第 ${record.row + 1} 行"${settings.disabled ? ' disabled' : ''}>${record.row + 1}</button>` : record.row + 1}</th>${projection.fields.map(field => `<td>${settings.editable ? fieldInput(record, field, settings) : fieldValue(record, field)}</td>`).join('')}</tr>`).join('');
  html += `</tbody></table>${records.length ? '' : '<p class="smart-empty">暂无符合条件的记录</p>'}</div>`;
  if (projection.records.length > records.length) html += `<p class="smart-render-limit">显示第 ${records.length ? offset + 1 : 0}–${offset + records.length} 条，共 ${projection.records.length} 条</p>`;
  return html;
}
function renderKanban(projection, settings) {
  const limit = boundedLimit(settings.limit), groups = projection.groups.slice(0, 60);
  return `<div class="smart-kanban">${groups.map(group => `<section class="smart-kanban-group"${settings.editable ? ` data-smart-drop="${escape(JSON.stringify(group.value))}"` : ''}><h4>${escape(group.label)}<span>${group.count}</span></h4><div class="smart-kanban-cards">${group.records.slice(0, limit).map(record => recordCard(projection, record, settings)).join('') || '<p class="smart-empty">暂无记录</p>'}${group.count > limit ? `<p class="smart-render-limit">另有 ${group.count - limit} 条，可用搜索缩小范围</p>` : ''}</div></section>`).join('')}</div>${projection.groups.length > groups.length ? `<p class="smart-render-limit">显示前 ${groups.length} 个分组，共 ${projection.groups.length} 个</p>` : ''}`;
}
function recordLabel(projection, record, settings, className = '') {
  return settings.interactive ? `<button type="button" class="smart-record-label ${className}" data-smart-record="${record.row}"${settings.disabled ? ' disabled' : ''}>${escape(rowTitle(projection, record))}</button>` : `<span class="smart-record-label ${className}">${escape(rowTitle(projection, record))}</span>`;
}
function renderCalendar(projection, settings) {
  const limit = boundedLimit(settings.limit);
  let html = `<div class="smart-calendar-scroll"><div class="smart-calendar" aria-label="${escape(projection.month)}日历"><div class="smart-calendar-weekdays">${['一', '二', '三', '四', '五', '六', '日'].map(day => `<span>周${day}</span>`).join('')}</div><div class="smart-calendar-days">`;
  html += projection.cells.map(cell => `<section class="smart-calendar-day${cell.inMonth ? '' : ' is-outside'}${cell.today ? ' is-today' : ''}" aria-label="${escape(cell.date)}"><time datetime="${escape(cell.date)}">${cell.day}</time>${cell.records.slice(0, 5).map(record => recordLabel(projection, record, settings, 'smart-calendar-record')).join('')}${cell.records.length > 5 ? `<details><summary>另有 ${cell.records.length - 5} 条</summary>${cell.records.slice(5, limit).map(record => recordLabel(projection, record, settings, 'smart-calendar-record')).join('')}${cell.records.length > limit ? `<p class="smart-render-limit">还有 ${cell.records.length - limit} 条，可用搜索缩小范围</p>` : ''}</details>` : ''}</section>`).join('');
  html += `</div></div></div><p class="smart-view-count">${escape(projection.month)}：${projection.monthCount} 条${projection.outsideMonthCount ? ` · 其他月份 ${projection.outsideMonthCount} 条` : ''}</p>`;
  if (projection.undated.length) html += `<section class="smart-unscheduled"><h4>日期未设置或无效（${projection.undated.length}）</h4><div class="smart-unscheduled-list">${projection.undated.slice(0, limit).map(record => recordLabel(projection, record, settings)).join('')}</div>${projection.undated.length > limit ? `<p class="smart-render-limit">另有 ${projection.undated.length - limit} 条</p>` : ''}</section>`;
  return html;
}
function renderGantt(projection, settings) {
  const limit = boundedLimit(settings.limit), bars = projection.bars.slice(0, limit);
  let html = `<div class="smart-gantt-scroll"><div class="smart-gantt" aria-label="甘特图"><div class="smart-gantt-heading"><span>记录 / 日期</span><div class="smart-gantt-axis">${projection.ticks.map(tick => `<time datetime="${escape(tick.date)}" style="left:${tick.percent.toFixed(5)}%">${escape(tick.date)}</time>`).join('')}</div></div>`;
  html += bars.map(bar => `<div class="smart-gantt-row"><div class="smart-gantt-label">${recordLabel(projection, bar.record, settings)}<small>${escape(bar.start)} – ${escape(bar.end)}</small></div><div class="smart-gantt-track"><div class="smart-gantt-bar" style="left:${bar.percentLeft.toFixed(5)}%;width:${bar.percentWidth.toFixed(5)}%" title="${escape(rowTitle(projection, bar.record))}：${escape(bar.start)} 至 ${escape(bar.end)}，${bar.span} 天"><span>${bar.span} 天</span></div></div></div>`).join('');
  html += `${bars.length ? '' : '<p class="smart-empty">暂无有效排期</p>'}</div></div>`;
  if (projection.bars.length > limit) html += `<p class="smart-render-limit">显示前 ${limit} 条排期，共 ${projection.bars.length} 条</p>`;
  if (projection.unscheduled.length) html += `<section class="smart-unscheduled"><h4>未排期（${projection.unscheduled.length}）</h4>${projection.unscheduled.slice(0, limit).map(item => `<div class="smart-unscheduled-item">${recordLabel(projection, item.record, settings)}<span>${escape(item.reason)}</span></div>`).join('')}</section>`;
  return html;
}
function renderProjection(projection, settings = {}) {
  if (projection.error) return `<div class="smart-table-unavailable" role="status">${escape(projection.error)}</div>`;
  const render = { grid: renderGrid, kanban: renderKanban, calendar: renderCalendar, gantt: renderGantt }[projection.type];
  return `<section class="smart-table-view smart-table-${projection.type}" aria-label="${escape(projection.table.title)}${viewLabels[projection.type]}">${render(projection, settings)}</section>`;
}

/** Pure, Node-importable HTML for page previews and floating/read-only views. */
export function renderSmartTableView(workbook, tableId, options = {}) {
  const projection = projectSmartTable(workbook, tableId, options);
  return renderProjection(projection, { limit: options.limit, offset: options.offset, interactive: false, editable: false });
}

function fieldSelect(fields, key, label, value, disabled, types) {
  const eligible = types ? fields.filter(field => types.includes(field.type)) : fields;
  return `<label class="smart-option">${label}<select data-smart-option="${key}"${disabled ? ' disabled' : ''}><option value="">自动</option>${eligible.map(field => `<option value="${escape(field.id)}"${selected(field.id, value)}>${escape(field.title)}</option>`).join('')}</select></label>`;
}
function schemaHtml(schema, workbook, disabled, busy = false) {
  const bound = !!schema.nativeTableId;
  const sourceExists = workbook.sheets.some(sheet => sheet.id === schema.source.sheetId);
  return `<form class="smart-schema" data-smart-schema><h3>字段设置</h3><div class="smart-schema-source"><label>表格名称<input data-schema="title" value="${escape(schema.title)}" maxlength="${SMART_TABLE_LIMITS.title}" required${disabled ? ' disabled' : ''}></label><label>来源工作表<select data-schema="sheetId"${disabled || bound ? ' disabled' : ''}>${sourceExists ? '' : `<option value="${escape(schema.source.sheetId)}">来源已移除</option>`}${workbook.sheets.map(sheet => `<option value="${escape(sheet.id)}"${selected(sheet.id, schema.source.sheetId)}>${escape(sheet.name)}</option>`).join('')}</select></label><label>范围（首行为表头）<input data-schema="range" value="${escape(schema.source.range)}" maxlength="32" required${disabled || bound ? ' disabled' : ''}></label></div>${bound ? `<div class="smart-schema-binding"><span>已绑定原生表格</span><button type="button" data-smart-action="unbind"${disabled ? ' disabled' : ''}>解除绑定</button></div>` : ''}<div class="smart-schema-fields">${schema.fields.map(field => `<div class="smart-schema-field" data-schema-field="${escape(field.id)}"><span class="smart-schema-column">第 ${field.column + 1} 列</span><label>显示名称<input data-field-setting="title" value="${escape(field.title)}" maxlength="${SMART_TABLE_LIMITS.title}" required${disabled ? ' disabled' : ''}></label><label>类型<select data-field-setting="type"${disabled ? ' disabled' : ''}>${SMART_TABLE_FIELD_TYPES.map(type => `<option value="${type}"${selected(type, field.type)}>${fieldLabels[type]}</option>`).join('')}</select></label><label class="smart-required"><input data-field-setting="required" type="checkbox"${checked(field.required)}${disabled ? ' disabled' : ''}>必填</label>${field.type === 'status' ? `<label class="smart-schema-options">状态选项（每行一项）<textarea data-field-setting="options" rows="3"${disabled ? ' disabled' : ''}>${escape((field.options ?? []).join('\n'))}</textarea></label>` : ''}</div>`).join('')}</div><div class="smart-schema-actions"><button type="button" data-smart-action="infer-fields"${disabled ? ' disabled' : ''}>从表头重新读取字段</button><span></span><button type="button" data-smart-action="cancel-schema"${busy ? ' disabled' : ''}>取消</button><button type="submit" class="smart-primary"${disabled ? ' disabled' : ''}>应用字段设置</button></div><p class="smart-schema-notice">字段类型用于校验和视图编辑；已有单元格不会因设置类型而自动转换。</p></form>`;
}
function draftRecoveryHtml(drafts, fields, busy) {
  return `<section class="smart-draft-recovery"><h3>未提交输入</h3><p>当前不能写入。可先复制以下输入，再决定是否放弃。</p>${[...drafts.values()].map(draft => `<label>第 ${draft.row + 1} 行 · ${escape(fields.find(field => field.id === draft.fieldId)?.title ?? draft.fieldId)}<textarea readonly rows="2">${escape(draft.input)}</textarea></label>`).join('')}<button type="button" data-smart-action="discard-drafts"${busy ? ' disabled' : ''}>放弃未提交输入</button></section>`;
}
function detailHtml(data, row, settings) {
  const record = data.records.find(item => item.row === row);
  if (!record) return '';
  return `<aside class="smart-record-detail"><div class="smart-record-detail-heading"><h3>第 ${row + 1} 行</h3><button type="button" data-smart-action="close-record"${settings.disabled ? ' disabled' : ''}>收起</button></div>${data.fields.map(field => `<label class="smart-record-detail-field"><span>${escape(field.title)}${field.required ? ' *' : ''}</span>${settings.editable ? fieldInput(record, field, settings) : `<span>${fieldValue(record, field)}</span>`}</label>`).join('')}</aside>`;
}

/**
 * No global document/window access at import time. Host mutations run through its
 * guarded session. onWrite must return a full workbook or invoke update(workbook).
 */
export function mountSmartTableEditor(container, options) {
  if (!container?.ownerDocument || typeof container.replaceChildren !== 'function') throw new Error('智能表格需要有效的容器。');
  const document = container.ownerDocument;
  let workbook = copyWorkbook(options.workbook), tableId = options.tableId, editable = options.editable !== false;
  let viewOptions = { type: 'grid', ...pickOptions(options), ...pickOptions(options.viewOptions ?? {}) };
  let disposed = false, busy = false, epoch = 0, pending = null, schema = null, schemaDirty = false, selectedRow = null, page = 0, message = '', messageError = false;
  const drafts = new Map();
  const root = document.createElement('section'); root.className = 'smart-table-editor'; container.replaceChildren(root);
  const writable = () => editable && typeof options.onWrite === 'function';
  const assertWritable = () => { if (disposed) throw new Error('智能表格已关闭。'); if (!writable()) throw new Error('当前为只读，不能修改单元格。'); };
  const status = (text, error = false) => {
    message = text; messageError = error;
    const target = root.querySelector('[data-smart-status]');
    if (target) { target.textContent = text; target.classList.toggle('is-error', error); target.setAttribute('role', error ? 'alert' : 'status'); }
  };
  function settings() { return { editable: writable(), disabled: busy || !editable, interactive: true, drafts, limit: 100, offset: page * 100 }; }
  function focusSnapshot() {
    const target = document.activeElement;
    if (!root.contains(target) || !target.matches('input,select,textarea')) return null;
    return { cell: target.dataset.smartCell, row: target.dataset.row, detail: !!target.closest('.smart-record-detail'), option: target.dataset.smartOption, schema: target.dataset.schema,
      field: target.closest('[data-schema-field]')?.dataset.schemaField, setting: target.dataset.fieldSetting,
      start: target.selectionStart, end: target.selectionEnd };
  }
  function restoreFocus(snapshot) {
    if (!snapshot) return;
    const target = [...root.querySelectorAll('input,select,textarea')].find(item => snapshot.cell ? item.dataset.smartCell === snapshot.cell && item.dataset.row === snapshot.row && !!item.closest('.smart-record-detail') === snapshot.detail
      : snapshot.option ? item.dataset.smartOption === snapshot.option
      : snapshot.schema ? item.dataset.schema === snapshot.schema
      : snapshot.field && item.dataset.fieldSetting === snapshot.setting && item.closest('[data-schema-field]')?.dataset.schemaField === snapshot.field);
    if (target && !target.disabled) { target.focus({ preventScroll: true }); if (snapshot.start !== null && typeof target.setSelectionRange === 'function' && target.type !== 'date') try { target.setSelectionRange(snapshot.start, snapshot.end); } catch {} }
  }
  function render() {
    if (disposed) return;
    options.onState?.();
    root.setAttribute('aria-busy', String(busy));
    const focus = focusSnapshot(), data = readSmartTable(workbook, tableId), projection = projectSmartTable(workbook, tableId, viewOptions);
    if (page * 100 >= projection.records.length) page = Math.max(0, Math.ceil(projection.records.length / 100) - 1);
    const disabled = busy, fields = data.fields;
    let controls = fieldSelect(fields, 'titleFieldId', '标题', viewOptions.titleFieldId, disabled);
    if (viewOptions.type === 'kanban') controls += fieldSelect(fields, 'groupFieldId', '分组', viewOptions.groupFieldId, disabled);
    if (viewOptions.type === 'calendar') controls += fieldSelect(fields, 'dateFieldId', '日期', viewOptions.dateFieldId, disabled, ['date']) + `<label class="smart-option">月份<input type="month" data-smart-option="month" value="${escape(viewOptions.month ?? projection.month ?? '')}"${disabled ? ' disabled' : ''}></label>`;
    if (viewOptions.type === 'gantt') controls += fieldSelect(fields, 'startFieldId', '开始', viewOptions.startFieldId, disabled, ['date']) + fieldSelect(fields, 'endFieldId', '结束', viewOptions.endFieldId, disabled, ['date']);
    controls += fieldSelect(fields, 'sortFieldId', '排序', viewOptions.sortFieldId, disabled) + `<label class="smart-option">顺序<select data-smart-option="sortDirection"${disabled ? ' disabled' : ''}><option value="asc"${selected('asc', viewOptions.sortDirection ?? 'asc')}>升序</option><option value="desc"${selected('desc', viewOptions.sortDirection)}>降序</option></select></label>`;
    root.innerHTML = `<header class="smart-editor-heading"><div><h2>${escape(data.table?.title ?? '智能表格')}</h2>${data.source ? `<span>${escape(data.sheetName ?? data.source.sheetId)} · ${escape(data.source.range)} · ${data.count} 条记录</span>` : ''}</div><div class="smart-editor-actions">${editable && typeof options.onChange === 'function' ? `<button type="button" data-smart-action="schema"${busy ? ' disabled' : ''}>字段设置</button>` : '<span class="smart-readonly">只读</span>'}${writable() ? `<button type="button" data-smart-action="add-record"${busy || data.error ? ' disabled' : ''}>添加记录</button>` : ''}${typeof options.onClose === 'function' ? `<button type="button" data-smart-action="close"${busy ? ' disabled' : ''}>关闭</button>` : ''}</div></header><nav class="smart-view-tabs" aria-label="视图类型"${options.fixedView ? ' hidden' : ''}>${SMART_TABLE_VIEW_TYPES.map(type => `<button type="button" data-smart-view="${type}" aria-pressed="${viewOptions.type === type}"${busy ? ' disabled' : ''}>${viewLabels[type]}</button>`).join('')}</nav><div class="smart-view-options">${controls}<label class="smart-search">搜索记录<input type="search" data-smart-option="search" value="${escape(viewOptions.search ?? '')}"${busy ? ' disabled' : ''}></label></div><p class="smart-editor-status${messageError ? ' is-error' : ''}" data-smart-status role="${messageError ? 'alert' : 'status'}" aria-live="polite">${escape(message)}</p>${schema ? schemaHtml(schema, workbook, busy || !editable, busy) : ''}${drafts.size && !writable() ? draftRecoveryHtml(drafts, fields, busy) : ''}<div class="smart-editor-content"><div class="smart-editor-main">${renderProjection(projection, settings())}${viewOptions.type === 'grid' && projection.records.length > 100 ? `<div class="smart-pagination"><button type="button" data-smart-action="previous-page"${busy || page === 0 ? ' disabled' : ''}>上一页</button><span>${page + 1} / ${Math.ceil(projection.records.length / 100)}</span><button type="button" data-smart-action="next-page"${busy || (page + 1) * 100 >= projection.records.length ? ' disabled' : ''}>下一页</button></div>` : ''}</div>${selectedRow !== null && !data.error ? detailHtml(data, selectedRow, settings()) : ''}</div>`;
    restoreFocus(focus);
  }
  function captureDraft(target) {
    const row = Number(target.dataset.row), fieldId = target.dataset.smartCell, key = draftKey(row, fieldId), data = readSmartTable(workbook, tableId), record = data.records.find(item => item.row === row);
    if (!record) return;
    const before = drafts.get(key);
    drafts.set(key, { input: target.value, tableId, row, fieldId, base: before?.base ?? JSON.stringify(record.values), source: before?.source ?? JSON.stringify(data.source), error: '' });
  }
  async function commitDraft(key) {
    assertWritable();
    const draft = drafts.get(key);
    if (!draft) return;
    const data = readSmartTable(workbook, tableId), record = data.records.find(item => item.row === draft.row);
    if (data.error || draft.tableId !== tableId || !record || draft.base !== JSON.stringify(record.values) || draft.source !== JSON.stringify(data.source)) throw new Error('这条记录或来源区域已改变。请保留输入，核对工作表后重新编辑。');
    const edit = makeSmartTableCellEdit(workbook, tableId, draft.row, draft.fieldId, draft.input);
    if (edit.values[0][0] === record.values[draft.fieldId]) { drafts.delete(key); return; }
    const issuedEpoch = epoch, issuedTable = tableId;
    const result = await options.onWrite(edit);
    if (disposed || tableId !== issuedTable) return;
    if (result?.sheets) { workbook = copyWorkbook(result); epoch++; }
    else if (epoch === issuedEpoch) throw new Error('修改已提交，但未收到更新后的工作簿。请刷新视图后核对结果。');
    const currentData = readSmartTable(workbook, tableId), currentRecord = currentData.records.find(item => item.row === draft.row);
    if (currentData.error || !currentRecord || currentRecord.values[draft.fieldId] !== edit.values[0][0] || JSON.stringify(currentData.source) !== draft.source) throw new Error('工作簿未应用这次修改。请检查权限、公式生成区域或记录位置后重试。');
    if (drafts.get(key) === draft) drafts.delete(key);
    const onlyThisWrite = currentRecord && JSON.stringify(currentData.source) === draft.source && data.fields.every(field => field.id === draft.fieldId
      || record.formulas[field.id] && record.formulas[field.id] === currentRecord.formulas[field.id]
      || record.values[field.id] === currentRecord.values[field.id] && record.formulas[field.id] === currentRecord.formulas[field.id]);
    // Another draft in the same row may coexist with this successfully submitted
    // field. Advance only its baseline for our own write and recalculation.
    if (onlyThisWrite) for (const other of drafts.values()) if (other.row === draft.row && other.tableId === tableId && other.base === draft.base && other.source === draft.source) other.base = JSON.stringify(currentRecord.values);
    status('已写入工作簿，随工作簿保存。');
  }
  async function run(operation) {
    if (disposed) throw new Error('智能表格已关闭。');
    if (busy) throw new Error('当前修改尚未完成，请稍后重试。');
    const focus = focusSnapshot(); busy = true; render();
    pending = (async () => {
      try { return await operation(); }
      catch (error) { if (!disposed) status(error.message, true); throw error; }
      finally { pending = null; busy = false; if (!disposed) { render(); restoreFocus(focus); } }
    })();
    return pending;
  }
  async function flush() {
    if (disposed) throw new Error('智能表格已关闭。');
    if (pending) await pending;
    if (disposed) throw new Error('智能表格已关闭。');
    if (schemaDirty) throw new Error('字段设置尚未应用。请先应用或取消字段设置。');
    if (!drafts.size) return structuredClone(workbook);
    return run(async () => { for (const key of [...drafts.keys()]) await commitDraft(key); return structuredClone(workbook); });
  }
  async function writeTarget(target) {
    if (!target.dataset.smartCell) return;
    const key = draftKey(Number(target.dataset.row), target.dataset.smartCell);
    if (!drafts.has(key)) captureDraft(target);
    try { await run(() => commitDraft(key)); }
    catch (error) { const draft = drafts.get(key); if (draft) draft.error = error.message; render(); }
  }
  async function applySchema() {
    if (!editable || typeof options.onChange !== 'function') throw new Error('当前不能修改字段设置。');
    if (drafts.size) throw new Error('请先提交或修正单元格输入，再应用字段设置。');
    const patch = { title: schema.title, source: schema.source, fields: schema.fields, nativeTableId: schema.nativeTableId ?? null };
    const next = updateSmartTable(workbook, tableId, patch), issuedTable = tableId;
    await run(async () => {
      const result = await options.onChange(next);
      if (disposed || issuedTable !== tableId) return;
      workbook = copyWorkbook(result?.sheets ? result : next); epoch++; schema = null; schemaDirty = false;
      status('字段设置已应用，随工作簿保存。');
    });
  }
  async function notifyOptions() {
    if (typeof options.onOptionsChange !== 'function') return;
    const issuedTable = tableId, currentOptions = { ...viewOptions };
    await run(async () => {
      const result = await options.onOptionsChange(currentOptions);
      if (disposed || issuedTable !== tableId) return;
      if (result?.sheets) { workbook = copyWorkbook(result); epoch++; }
    });
  }
  function updateSchemaInput(target) {
    if (!schema || !editable || busy) return;
    if (target.dataset.schema) {
      const key = target.dataset.schema;
      if (key === 'title') schema.title = target.value;
      else if (key === 'sheetId') schema.source.sheetId = target.value;
      else if (key === 'range') schema.source.range = target.value;
      schemaDirty = true;
    }
    if (target.dataset.fieldSetting) {
      const field = schema.fields.find(item => item.id === target.closest('[data-schema-field]')?.dataset.schemaField), key = target.dataset.fieldSetting;
      if (!field) return;
      if (key === 'required') field.required = target.checked;
      else if (key === 'options') field.options = target.value.split(/\r?\n/).filter(value => value.trim());
      else field[key] = target.value;
      if (key === 'type') {
        if (field.type === 'status') {
          const data = readSmartTable(workbook, tableId), existing = [...new Set(data.records.map(record => record.values[field.id]).filter(value => typeof value === 'string' && value.trim() && value.length <= SMART_TABLE_LIMITS.title))];
          field.options = existing.length && existing.length <= SMART_TABLE_LIMITS.options ? existing : ['待办', '进行中', '完成'];
        } else delete field.options;
        render();
      }
      schemaDirty = true;
    }
  }
  function onInput(event) {
    const target = event.target;
    if (!root.contains(target) || busy) return;
    if (target.dataset.smartCell) captureDraft(target);
    else if (target.dataset.smartOption === 'search') { viewOptions.search = target.value; page = 0; render(); }
    else updateSchemaInput(target);
    options.onState?.();
  }
  function onChange(event) {
    const target = event.target;
    if (!root.contains(target) || busy) return;
    if (target.dataset.smartCell) { void writeTarget(target); return; }
    if (target.dataset.smartOption) {
      const key = target.dataset.smartOption;
      if (target.value === '') delete viewOptions[key]; else viewOptions[key] = target.value;
      page = 0; render();
      void notifyOptions().catch(error => status(error.message, true));
      return;
    }
    // Text inputs were already captured by input; select/checkbox need change.
    if (target.tagName === 'SELECT' || target.type === 'checkbox') updateSchemaInput(target);
  }
  async function onClick(event) {
    const button = event.target.closest('button');
    if (!button || !root.contains(button) || button.disabled || busy) return;
    try {
      if (button.dataset.smartView) { await flush(); viewOptions.type = button.dataset.smartView; page = 0; render(); await notifyOptions(); return; }
      if (button.dataset.smartRecord !== undefined) { await flush(); selectedRow = Number(button.dataset.smartRecord); render(); return; }
      const action = button.dataset.smartAction;
      if (action === 'schema') {
        await flush(); const data = readSmartTable(workbook, tableId); if (!data.table) throw new Error(data.error);
        schema = structuredClone(data.table); if (data.source) schema.source = structuredClone(data.source);
        if (!data.error) schema.fields = data.fields.map(({ absoluteColumn, headerAddress, ...field }) => structuredClone(field));
        schemaDirty = false; render();
      } else if (action === 'cancel-schema') { schema = null; schemaDirty = false; render(); }
      else if (action === 'discard-drafts') { drafts.clear(); status('已放弃未提交输入。'); render(); }
      else if (action === 'unbind') { schema.nativeTableId = null; schema.fields = schema.fields.map(({ nativeColumnId, ...field }) => field); schemaDirty = true; render(); }
      else if (action === 'infer-fields') { schema.fields = inferSmartTableFields(workbook, schema.source); schemaDirty = true; render(); status('已重新读取字段；请检查类型后应用。'); }
      else if (action === 'add-record') {
        await flush(); assertWritable(); const data = readSmartTable(workbook, tableId);
        if (data.error) throw new Error(data.error);
        if (data.blankRows.length) selectedRow = data.blankRows[0];
        else {
          if (typeof options.onAppendRecord !== 'function') throw new Error('当前区域没有空行。请先在工作表中扩展表格范围。');
          const plan = makeSmartTableAppendPlan(workbook, tableId), issuedTable = tableId;
          await run(async () => {
            const result = await options.onAppendRecord(plan);
            if (disposed || issuedTable !== tableId) return;
            if (!result?.sheets) throw new Error('未收到添加记录后的工作簿，请刷新视图核对。');
            workbook = copyWorkbook(result); epoch++;
            const current = readSmartTable(workbook, tableId);
            if (current.error || !current.blankRows.includes(plan.row)) throw new Error(current.error || '新增行未能应用，请刷新后核对表格范围。');
            selectedRow = plan.row; status('已扩展表格。填写记录后随工作簿保存。');
          });
        }
        render(); root.querySelector('.smart-record-detail textarea, .smart-record-detail input, .smart-record-detail select')?.focus();
      } else if (action === 'close-record') { await flush(); selectedRow = null; render(); }
      else if (action === 'previous-page' || action === 'next-page') { await flush(); page += action === 'previous-page' ? -1 : 1; render(); }
      else if (action === 'close') { await flush(); if (!disposed) await options.onClose?.(); }
    } catch (error) { status(error.message, true); }
  }
  function onSubmit(event) {
    if (!event.target.matches('[data-smart-schema]')) return;
    event.preventDefault();
    if (busy) return;
    void applySchema().catch(error => status(error.message, true));
  }
  function onKeydown(event) {
    if (!event.target.dataset.smartCell) return;
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') { event.preventDefault(); drafts.delete(draftKey(Number(event.target.dataset.row), event.target.dataset.smartCell)); status('已撤销此单元格的未提交输入。'); render(); }
    else if (event.key === 'Enter' && event.target.tagName !== 'TEXTAREA') { event.preventDefault(); void writeTarget(event.target); }
  }
  let dragged = null;
  function onDragStart(event) {
    const card = event.target.closest('[data-smart-drag]');
    if (!card || !writable() || busy || drafts.size) { event.preventDefault(); return; }
    const data = readSmartTable(workbook, tableId), record = data.records.find(item => item.row === Number(card.dataset.smartDrag));
    dragged = record ? { row: record.row, tableId, base: JSON.stringify(record.values), source: JSON.stringify(data.source) } : null;
    if (!dragged) { event.preventDefault(); return; }
    event.dataTransfer?.setData('text/plain', String(dragged.row));
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
  }
  function onDragOver(event) { if (dragged && root.contains(event.target.closest('[data-smart-drop]')) && writable() && !busy) event.preventDefault(); }
  async function onDrop(event) {
    const lane = event.target.closest('[data-smart-drop]'), captured = dragged; dragged = null;
    if (!captured || !lane || !root.contains(lane) || busy || !writable()) return;
    event.preventDefault();
    let key;
    try {
      const projection = projectSmartTable(workbook, tableId, viewOptions), record = projection.records.find(item => item.row === captured.row);
      if (projection.error || captured.tableId !== tableId || !record || captured.base !== JSON.stringify(record.values) || captured.source !== JSON.stringify(projection.source)) throw new Error('拖动期间记录已改变，请重新拖动。');
      const value = JSON.parse(lane.dataset.smartDrop); key = draftKey(record.row, projection.groupFieldId);
      drafts.set(key, { ...captured, fieldId: projection.groupFieldId, input: value, error: '' });
      await run(() => commitDraft(key));
    } catch (error) { if (key) drafts.delete(key); status(error.message, true); render(); }
  }
  const listeners = { input: onInput, change: onChange, click: onClick, submit: onSubmit, keydown: onKeydown, dragstart: onDragStart, dragover: onDragOver, drop: onDrop, dragend: () => { dragged = null; } };
  for (const [name, listener] of Object.entries(listeners)) root.addEventListener(name, listener);
  render();
  return {
    update(next = {}) {
      if (disposed) return;
      if (next.tableId !== undefined && next.tableId !== tableId && (busy || drafts.size || schemaDirty)) throw new Error('智能表格仍有未提交输入，请先提交或取消。');
      if (next.workbook !== undefined) { workbook = copyWorkbook(next.workbook); epoch++; }
      if (next.tableId !== undefined && next.tableId !== tableId) { tableId = next.tableId; selectedRow = null; schema = null; page = 0; }
      if (next.editable !== undefined) editable = next.editable !== false;
      viewOptions = { ...viewOptions, ...pickOptions(next), ...pickOptions(next.viewOptions ?? {}) };
      render();
    },
    flush, isDirty: () => drafts.size > 0 || schemaDirty, isBusy: () => busy,
    destroy() { if (disposed) return; disposed = true; for (const [name, listener] of Object.entries(listeners)) root.removeEventListener(name, listener); root.remove(); drafts.clear(); schema = null; schemaDirty = false; },
  };
}
