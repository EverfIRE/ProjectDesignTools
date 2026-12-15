import { SMART_PRINT_CELL_FONT_FAMILIES, SMART_PRINT_TEMPLATE_LIMITS as limits, normalizeSmartPrintLayout } from './core/smart-document.js';
import { makeId } from './core/graph.js';
import { cellAddress, columnName } from './core/spreadsheet.js';
import { parseTsv, selectionRect, serializeTsv } from './core/spreadsheet-edit.js';
import { esc } from './smart-document-render.js';
import { readPrintSpreadsheetClipboardHtml } from './smart-document-print-clipboard.js';

const defaults = { row:32, column:120 };
const spanKey = { row:'rowSpan', column:'columnSpan' };
const sizeKey = { row:'rowHeights', column:'columnWidths' };
const sizeLimits = { row:['minRowHeight','maxRowHeight'], column:['minColumnWidth','maxColumnWidth'] };
const arrows = { ArrowUp:[-1,0], ArrowDown:[1,0], ArrowLeft:[0,-1], ArrowRight:[0,1] };
const cellKey = ({ row, column }) => row + ':' + column;
const points = function* ({ startRow, endRow, startColumn, endColumn }) {
  for (let row = startRow; row <= endRow; row++) {
    for (let column = startColumn; column <= endColumn; column++) yield { row, column };
  }
};
const bounds = cell => ({ startRow:cell.row, endRow:cell.row+(cell.rowSpan ?? 1)-1,
  startColumn:cell.column, endColumn:cell.column+(cell.columnSpan ?? 1)-1 });
const textColors = { color:'#172135', background:'#ffffff' };
const fontNames = { 'sans-serif':'系统无衬线', serif:'系统衬线', monospace:'等宽', 'Microsoft YaHei':'微软雅黑', SimSun:'宋体' };
const control = (command, label, attrs = '') => '<button type="button" data-print-grid-command="' + command + '" ' + attrs + '>' + label + '</button>';
const styleButton = (command, label, title) => control(command, label, 'aria-label="' + title + '" title="' + title + '" aria-pressed="false"');
const gridRegion = '[data-print-grid-region]';
const layoutClipboardType = 'application/x-wenshu-print-cells';
const mergeBounds = (a, b) => ({
  startRow:Math.min(a.startRow,b.startRow), endRow:Math.max(a.endRow,b.endRow),
  startColumn:Math.min(a.startColumn,b.startColumn), endColumn:Math.max(a.endColumn,b.endColumn),
});
const intersects = (a, b) => a.endRow >= b.startRow && a.startRow <= b.endRow &&
  a.endColumn >= b.startColumn && a.startColumn <= b.endColumn;
const contains = (outer, inner) => outer.startRow <= inner.startRow && outer.endRow >= inner.endRow &&
  outer.startColumn <= inner.startColumn && outer.endColumn >= inner.endColumn;
const usableField = field => !['button','automation'].includes(field.type);
const insertIcon = '<span aria-hidden="true">＋</span>';

function fieldButtons(fields, targets) {
  return fields.filter(usableField).map(field => {
    const id = esc(field.id), title = esc(field.title), target = targets.get(field.id);
    const picker = target ? '<button type="button" data-print-grid-detail-toggle="' + id + '" aria-expanded="false" aria-label="展开' + title + '的明细字段">⌄</button>' : '';
    const group = target ? '<div class="sd-print-grid-child-fields" data-print-grid-child-list hidden>' +
      '<button type="button" data-print-grid-detail-ordinal data-print-grid-detail-link="' + id + '"><span>明细数据序号（自动）</span>' + insertIcon + '</button>' +
      target.fields.filter(usableField).map(child => '<button type="button" data-print-grid-detail-link="' + id +
        '" data-print-grid-detail-field="' + esc(child.id) + '"><span>' + esc(child.title) + '</span>' + insertIcon + '</button>').join('') +
      '</div>' : '';
    return '<div data-print-grid-picker-item><div class="sd-print-grid-field-row">' +
      '<button type="button" data-print-grid-field="' + id + '"><span>' + title + '</span>' + insertIcon + '</button>' +
      picker + '</div>' + group + '</div>';
  }).join('');
}

export function printLayoutMarkup(fields, autoRowHeight = true) {
  return '<section data-print-grid-editor aria-label="打印表格布局">' +
    '<div class="sd-print-grid-toolbar" aria-label="单元格格式">' +
    control('undo','撤销') + control('redo','重做') +
    styleButton('bold','<b>B</b>','加粗') + styleButton('italic','<i>I</i>','斜体') +
    styleButton('underline','<u>U</u>','下划线') + styleButton('strike','<s>S</s>','删除线') +
    styleButton('wrap','换行','自动换行') + styleButton('border','边框','单元格边框') +
    '<label>字体<select data-print-grid-style="fontFamily"><option value="">默认</option>' +
    SMART_PRINT_CELL_FONT_FAMILIES.map(family => '<option value="' + esc(family) + '">' + esc(fontNames[family] ?? family) + '</option>').join('') +
    '</select></label><label>字号<input type="number" data-print-grid-style="fontSize" min="' + limits.minFontSize +
    '" max="' + limits.maxFontSize + '" placeholder="默认"></label>' +
    '<label>水平<select data-print-grid-style="align"><option value="">默认</option><option value="left">左对齐</option>' +
    '<option value="center">居中</option><option value="right">右对齐</option></select></label>' +
    '<label>垂直<select data-print-grid-style="vertical"><option value="">默认</option><option value="top">顶端</option>' +
    '<option value="middle">居中</option><option value="bottom">底端</option></select></label>' +
    '<label>字色<input type="color" data-print-grid-style="color"></label>' +
    '<label>填充<input type="color" data-print-grid-style="background"></label>' +
    control('clear-format','清除格式') + '</div>' +
    '<div class="sd-print-grid-content"><div class="sd-print-grid-workspace">' +
    '<div class="sd-print-grid-cell-editor"><output data-print-grid-address aria-label="当前单元格"></output>' +
    '<textarea rows="1" maxlength="' + limits.cellText + '" data-print-grid-text aria-label="单元格文字" placeholder="输入单元格文字"></textarea>' +
    control('clear','清空内容') + '</div>' +
    '<div class="sd-print-grid-scroll" data-print-grid-region></div>' +
    '<div class="sd-print-grid-toolbar sd-print-grid-dimensions" aria-label="行列和合并">' +
    control('add-row','插入行') + control('add-column','插入列') + control('remove-row','删除行') +
    control('remove-column','删除列') + control('merge','合并') + control('unmerge','取消合并') +
    '<label>行高<input type="number" data-print-grid-size="row" min="' + limits.minRowHeight + '" max="' + limits.maxRowHeight + '"></label>' +
    '<label>列宽<input type="number" data-print-grid-size="column" min="' + limits.minColumnWidth + '" max="' + limits.maxColumnWidth + '"></label>' +
    '<label class="sd-check"><input type="checkbox" name="templateAutoRowHeight" data-write' + (autoRowHeight ? ' checked' : '') + '>自适应行高</label></div>' +
    '<div class="sd-print-grid-detail-settings" data-print-grid-detail-settings hidden>' +
    '<label>打印明细数据<select name="templateDetailMode"><option value="fixed">单据行数固定不变</option>' +
    '<option value="dynamic">单据行数随明细数据变化</option></select></label>' +
    '<label data-print-grid-detail-capacity hidden>明细预留行数<input type="number" data-print-grid-detail-rows min="1" step="1"></label>' +
    '<output data-print-grid-detail-info></output></div>' +
    '<p class="sd-error sd-print-grid-status" data-print-grid-status role="status"></p></div>' +
    '<aside class="sd-print-grid-fields" aria-label="字段列表"><label>插入字段<input type="search" data-print-grid-search placeholder="查找字段" autocomplete="off"></label>' +
    '<div class="sd-print-grid-field-list"><button type="button" data-print-grid-field data-print-grid-page-number><span>记录分页编号（自动）</span>' +
    insertIcon + '</button><div data-print-grid-picker>' + fieldButtons(fields, new Map()) + '</div></div></aside></div></section>';
}

function initialLayout(fields, selected) {
  const byId = new Map(fields.map(field => [field.id, field.title]));
  const pairs = selected.filter(field => byId.has(field.fieldId));
  const rowsPerPair = limits.rows-1;
  const columnPairs = Math.max(1, Math.ceil(pairs.length / rowsPerPair));
  return {
    columnWidths:Array.from({ length:columnPairs }, () => [144,336]).flat(),
    rowHeights:Array(Math.max(Math.min(pairs.length, rowsPerPair) + 1, 6)).fill(defaults.row),
    cells:pairs.flatMap(({ fieldId, label }, index) => {
      const row = index % rowsPerPair + 1;
      const column = Math.floor(index / rowsPerPair) * 2;
      return [
        { row, column, text:label || byId.get(fieldId), style:{ border:true } },
        { row, column:column+1, text:'', fieldId, style:{ border:true } },
      ];
    }),
  };
}

function cellStyle(style = {}) {
  const rules = [];
  if (style.bold) rules.push('font-weight:700');
  if (style.italic) rules.push('font-style:italic');
  const decoration = [style.underline && 'underline', style.strike && 'line-through'].filter(Boolean);
  if (decoration.length) rules.push('text-decoration:' + decoration.join(' '));
  if (style.fontSize) rules.push('font-size:' + style.fontSize + 'px');
  if (style.fontFamily) rules.push('font-family:' + style.fontFamily);
  if (style.align) rules.push('text-align:' + style.align);
  if (style.vertical) rules.push('vertical-align:' + style.vertical);
  if (style.wrap) rules.push('white-space:pre-wrap');
  if (style.border) rules.push('border-color:#354254');
  if (style.color) rules.push('color:' + style.color);
  if (style.background) rules.push('background:' + style.background);
  return esc(rules.join(';'));
}

export function bindPrintLayout(host, { fields, saved, tableId, clipboard, detailTargets, getSelectedFields, canEdit, onEdit }) {
  const fieldTitles = new Map(fields.map(field => [field.id, field.title]));
  const fieldIds = new Set(fieldTitles.keys());
  const childTitles = new Map([...detailTargets].map(([linkId, target]) =>
    [linkId, new Map(target.fields.map(field => [field.id, field.title]))]));
  const picker = host.querySelector('[data-print-grid-picker]');
  const fieldsById = new Map(fields.map(field => [field.id, field]));
  const ordered = [...picker.querySelectorAll('[data-print-grid-field]')].map(button => fieldsById.get(button.dataset.printGridField));
  picker.innerHTML = fieldButtons(ordered, detailTargets);
  const expandedSources = new Set();
  const search = host.querySelector('[data-print-grid-search]');
  const detailSettings = host.querySelector('[data-print-grid-detail-settings]');
  const detailMode = host.querySelector('[name=templateDetailMode]');
  const detailCapacity = host.querySelector('[data-print-grid-detail-rows]');
  const detailInfo = host.querySelector('[data-print-grid-detail-info]');
  const region = host.querySelector(gridRegion);
  const text = host.querySelector('[data-print-grid-text]');
  const address = host.querySelector('[data-print-grid-address]');
  const status = host.querySelector('[data-print-grid-status]');
  const styleControls = [...host.querySelectorAll('[data-print-grid-style]')];
  const styleButtons = ['bold','italic','underline','strike','wrap','border'];
  const commandButton = command => host.querySelector('[data-print-grid-command="' + command + '"]');
  const rowHeight = host.querySelector('[data-print-grid-size=row]');
  const columnWidth = host.querySelector('[data-print-grid-size=column]');
  const past = [], future = [];
  let layout, byCell, spans, merges, start, active, textEditKey;
  const bandAt = row => layout.detailRows?.find(band => band.row <= row && band.lastRow >= row);
  const isReserved = row => {
    const band = bandAt(row);
    return band && band.row !== row;
  };
  const readValue = cell => {
    if (cell?.detail) {
      const linkFieldId = bandAt(cell.row)?.linkFieldId;
      const label = cell.detail.ordinal ? '明细数据序号' : childTitles.get(linkFieldId)?.get(cell.detail.fieldId) ?? cell.detail.fieldId;
      return '@' + [fieldTitles.get(linkFieldId), label].filter(Boolean).join('-');
    }
    if (cell?.fieldId) return '@' + (fieldTitles.get(cell.fieldId) ?? cell.fieldId);
    return cell?.pageNumber ? '@记录分页编号' : cell?.text ?? '';
  };
  const cellElement = point => region.querySelector('[data-print-grid-cell="' + cellKey(point) + '"]');
  const at = point => byCell.get(cellKey(point));
  const canEnterContent = point => !isReserved(point.row) || at(point)?.rowSpan > 1;
  const range = () => {
    let rect = selectionRect(start, active), changed;
    do {
      changed = false;
      for (const merge of merges) {
        if (!intersects(merge, rect) || contains(rect, merge)) continue;
        rect = mergeBounds(rect, merge);
        changed = true;
      }
    } while (changed);
    return rect;
  };
  const selectedCells = () => new Map([...points(range())].map(point => {
    const cell = spans.get(cellKey(point)) ?? point;
    return [cellKey(cell), cell];
  })).values();
  const snapshot = () => ({ layout:structuredClone(layout), start, active });
  const takeSnapshot = (previous = snapshot()) => {
    past.push(previous);
    if (past.length > 40) past.shift();
    future.length = 0;
  };
  const hasContent = cell => cell?.text || cell?.fieldId || cell?.pageNumber || cell?.detail;
  const isUsed = cell => hasContent(cell) || cell.rowSpan || cell.columnSpan || cell.style;

  function indexCells() {
    byCell = new Map(layout.cells.map(cell => [cellKey(cell), cell]));
    spans = new Map();
    merges = [];
    for (const cell of layout.cells.filter(cell => cell.rowSpan || cell.columnSpan)) {
      const rect = bounds(cell);
      merges.push(rect);
      for (const point of points(rect)) spans.set(cellKey(point), cell);
    }
  }

  function read() {
    return {
      columnWidths:[...layout.columnWidths], rowHeights:[...layout.rowHeights],
      cells:layout.cells.filter(isUsed).sort((a,b) => a.row-b.row || a.column-b.column).map(cell =>
        Object.fromEntries(Object.entries(cell).filter(([, value]) => value !== undefined))),
      ...(layout.detailRows?.length ? { detailRows:structuredClone(layout.detailRows) } : {}),
      ...(layout.detailMode ? { detailMode:layout.detailMode } : {}),
    };
  }

  function setCell(point, value) {
    const old = at(point);
    if (old) layout.cells.splice(layout.cells.indexOf(old), 1);
    const cell = { row:point.row, column:point.column, text:'', ...old, ...value };
    for (const prop of ['fieldId','pageNumber','detail','rowSpan','columnSpan','style']) if (!cell[prop]) delete cell[prop];
    if (isUsed(cell)) {
      layout.cells.push(cell);
      byCell.set(cellKey(point), cell);
    } else byCell.delete(cellKey(point));
  }

  function refreshFieldSearch() {
    const query = search.value.trim().toLocaleLowerCase();
    for (const item of picker.querySelectorAll('[data-print-grid-picker-item]')) {
      const main = item.querySelector('[data-print-grid-field]');
      const toggle = item.querySelector('[data-print-grid-detail-toggle]');
      const children = item.querySelector('[data-print-grid-child-list]');
      const mainMatch = main.textContent.toLocaleLowerCase().includes(query);
      let childMatch = false;
      for (const child of children?.querySelectorAll('button') ?? []) {
        const matched = child.textContent.toLocaleLowerCase().includes(query);
        child.hidden = !mainMatch && !matched;
        childMatch ||= matched;
      }
      item.hidden = !mainMatch && !childMatch;
      if (children) {
        const open = (Boolean(query) && !mainMatch && childMatch) || expandedSources.has(main.dataset.printGridField);
        children.hidden = !open;
        toggle.setAttribute('aria-expanded', String(open));
        const title = fieldTitles.get(main.dataset.printGridField);
        toggle.setAttribute('aria-label', (open ? '收起' : '展开') + title + '的明细字段');
      }
    }
    const page = host.querySelector('[data-print-grid-page-number]');
    page.hidden = !page.textContent.toLocaleLowerCase().includes(query);
  }

  function showDetailControls() {
    const band = bandAt(active.row);
    detailSettings.hidden = !detailTargets.size;
    detailMode.value = layout.detailMode ?? 'fixed';
    detailCapacity.closest('label').hidden = !band;
    detailCapacity.max = band ? limits.rows-band.row : limits.rows;
    detailCapacity.value = band ? band.lastRow-band.row+1 : '';
    detailInfo.value = band ? (fieldTitles.get(band.linkFieldId) ?? '') + ' · 第 ' + (band.row+1) + ' 行为明细起始行' : '';
    text.readOnly = !canEnterContent(active);
  }

  function showSelection(focus = false) {
    const rect = range(), chosen = at(active);
    for (const item of region.querySelectorAll('[data-print-grid-cell]')) {
      const [row, column] = item.dataset.printGridCell.split(':').map(Number);
      const group = bounds(at({ row, column }) ?? { row, column });
      item.setAttribute('aria-selected', String(intersects(group, rect)));
      item.tabIndex = item.dataset.printGridCell === cellKey(active) ? 0 : -1;
    }
    address.value = cellAddress(active.row, active.column);
    text.value = chosen?.text ?? '';
    text.placeholder = chosen?.fieldId || chosen?.pageNumber || chosen?.detail ? readValue(chosen) : '输入单元格文字';
    rowHeight.value = layout.rowHeights[active.row];
    columnWidth.value = layout.columnWidths[active.column];
    const style = chosen?.style ?? {};
    for (const input of styleControls) {
      const prop = input.dataset.printGridStyle;
      input.value = style[prop] ?? textColors[prop] ?? '';
    }
    for (const prop of styleButtons) commandButton(prop).setAttribute('aria-pressed', String(Boolean(style[prop])));
    commandButton('merge').disabled = rect.startRow === rect.endRow && rect.startColumn === rect.endColumn;
    commandButton('unmerge').disabled = ![...points(rect)].some(point => spans.has(cellKey(point)));
    commandButton('undo').disabled = past.length === 0;
    commandButton('redo').disabled = future.length === 0;
    for (const axis of ['row','column']) {
      const sizes = layout[sizeKey[axis]];
      commandButton('add-' + axis).disabled = sizes.length >= (axis === 'row' ? limits.rows : limits.columns);
      commandButton('remove-' + axis).disabled = sizes.length <= 1;
    }
    showDetailControls();
    if (focus) cellElement(active)?.focus();
  }

  function detailRowMarker(row) {
    const band = bandAt(row);
    return band ? row === band.row ? 'source' : 'reserved' : '';
  }

  function draw(focus = false) {
    const columns = layout.columnWidths.map(width => '<col style="width:' + width + 'px">').join('');
    const headings = layout.columnWidths.map((_, index) => '<th scope="col">' + columnName(index) + '</th>').join('');
    const rows = layout.rowHeights.map((height, row) => {
      const cells = layout.columnWidths.map((_, column) => {
        const point = { row, column }, key = cellKey(point), span = spans.get(key), cell = at(point);
        if (span && cellKey(span) !== key) return '';
        const bound = cell?.fieldId || cell?.pageNumber || cell?.detail;
        return '<td role="gridcell" data-print-grid-cell="' + key + '" tabindex="-1" rowspan="' + (cell?.rowSpan ?? 1) +
          '" colspan="' + (cell?.columnSpan ?? 1) + '" style="' + cellStyle(cell?.style) + '" aria-label="' +
          cellAddress(row, column) + (readValue(cell) ? ' ' + esc(readValue(cell)) : '') + '"><span' +
          (bound ? ' class="sd-print-grid-binding"' : '') + '>' + esc(readValue(cell)) + '</span></td>';
      }).join('');
      return '<tr data-print-grid-row="' + row + '" data-print-detail-row="' + detailRowMarker(row) +
        '" style="height:' + height + 'px"><th scope="row">' + (row+1) + '</th>' + cells + '</tr>';
    }).join('');
    const width = 36 + layout.columnWidths.reduce((sum, value) => sum + value, 0);
    region.innerHTML = '<table role="grid" aria-label="打印模板单元格" aria-multiselectable="true" style="width:' + width +
      'px"><colgroup><col style="width:36px">' + columns + '</colgroup><thead><tr><th></th>' + headings +
      '</tr></thead><tbody>' + rows + '</tbody></table>';
    showSelection(focus);
  }

  function choose(point, extend = false) {
    textEditKey = undefined;
    const anchor = spans.get(cellKey(point)) ?? point;
    active = { row:anchor.row, column:anchor.column };
    if (!extend) start = active;
    showSelection(true);
  }

  function mutate(update, focus = false) {
    const previous = snapshot();
    try {
      update();
      trimDetailBands();
      if (layout.detailRows?.length) normalizeSmartPrintLayout(read(), fieldIds, '打印模板');
    } catch (error) {
      ({ layout, start, active } = previous);
      indexCells();
      throw error;
    }
    takeSnapshot(previous);
    textEditKey = undefined;
    indexCells();
    draw(focus);
    status.textContent = '';
    onEdit();
  }

  function trimDetailBands() {
    if (!layout.detailRows) return;
    const rows = new Set(layout.cells.filter(cell => cell.detail).map(cell => cell.row));
    layout.detailRows = layout.detailRows.filter(band => rows.has(band.row));
    if (!layout.detailRows.length) delete layout.detailRows;
  }

  function ensureDetailBand(row, linkFieldId, lastRow = row) {
    const band = bandAt(row);
    if (band && band.row !== row) throw Error('请在明细起始行插入字段');
    if (band && band.linkFieldId !== linkFieldId) throw Error('一行明细只能使用同一个关联字段');
    if (band) {
      band.lastRow = Math.max(band.lastRow, lastRow);
    } else {
      layout.detailRows ??= [];
      layout.detailRows.push({ row, lastRow, linkFieldId });
      layout.detailRows.sort((a,b) => a.row-b.row);
    }
  }

  function resizeDetailBand() {
    const band = bandAt(active.row), count = detailCapacity.valueAsNumber;
    if (!band || !Number.isInteger(count) || !detailCapacity.validity.valid) return;
    const lastRow = band.row + count-1;
    if (band.lastRow === lastRow) return;
    mutate(() => {
      band.lastRow = lastRow;
      while (layout.rowHeights.length <= lastRow) layout.rowHeights.push(defaults.row);
    });
  }

  function changeStyle(prop, value) {
    const selected = selectedCells();
    mutate(() => {
      for (const point of selected) {
        const style = { ...at(point)?.style };
        if (!prop) setCell(point, { style:undefined });
        else {
          if (value) style[prop] = value;
          else delete style[prop];
          setCell(point, { style:Object.keys(style).length ? style : undefined });
        }
      }
    });
  }

  function merge() {
    const rect = range(), top = { row:rect.startRow, column:rect.startColumn };
    for (const point of points(rect)) {
      const cell = at(point);
      if (cellKey(point) !== cellKey(top) && hasContent(cell)) throw Error('请先移出其他单元格中的内容');
    }
    mutate(() => {
      const keep = at(top);
      const rowSpan = rect.endRow - rect.startRow + 1, columnSpan = rect.endColumn - rect.startColumn + 1;
      layout.cells = layout.cells.filter(cell => cell.row < rect.startRow || cell.row > rect.endRow ||
        cell.column < rect.startColumn || cell.column > rect.endColumn);
      layout.cells.push({ ...top, text:'', ...keep, rowSpan:rowSpan > 1 ? rowSpan : undefined,
        columnSpan:columnSpan > 1 ? columnSpan : undefined });
      start = active = top;
    }, true);
  }

  function clearRange() {
    const selected = selectedCells();
    mutate(() => {
      for (const point of selected) setCell(point, { text:'', fieldId:undefined, pageNumber:undefined, detail:undefined });
    }, true);
  }

  function changeAxis(axis, remove) {
    const size = layout[sizeKey[axis]], index = active[axis] + (remove ? 0 : 1), span = spanKey[axis];
    mutate(() => {
      size.splice(index, remove ? 1 : 0, ...(remove ? [] : [defaults[axis]]));
      layout.cells = layout.cells.filter(cell => !(remove && cell[axis] === index && !cell[span]));
      for (const cell of layout.cells) {
        if (cell[axis] > index || (!remove && cell[axis] === index)) cell[axis] += remove ? -1 : 1;
        else if (cell[span] && index < cell[axis] + cell[span]) {
          cell[span] += remove ? -1 : 1;
          if (cell[span] === 1) delete cell[span];
        }
      }
      if (axis === 'row' && layout.detailRows) {
        layout.detailRows = layout.detailRows.filter(band => !remove || band.row !== index);
        const offset = remove ? -1 : 1;
        for (const band of layout.detailRows) {
          if (band.row >= index) band.row += offset;
          if (band.lastRow >= index) band.lastRow += offset;
        }
      }
      active = { ...active, [axis]:Math.min(index, size.length-1) };
      indexCells();
      const anchor = spans.get(cellKey(active));
      if (anchor) active = { row:anchor.row, column:anchor.column };
      start = active;
    }, true);
  }

  function undoOrRedo(redo) {
    const from = redo ? future : past;
    if (!from.length) return;
    (redo ? past : future).push({ layout, start, active });
    ({ layout, start, active } = from.pop());
    textEditKey = undefined;
    indexCells();
    draw(true);
    status.textContent = '';
    onEdit();
  }

  host.addEventListener('click', event => {
    if (!layout || !canEdit()) return;
    const cell = event.target.closest('[data-print-grid-cell]');
    const field = event.target.closest('[data-print-grid-field]');
    const toggle = event.target.closest('[data-print-grid-detail-toggle]');
    const child = event.target.closest('[data-print-grid-detail-link]');
    const command = event.target.closest('[data-print-grid-command]')?.dataset.printGridCommand;
    try {
      if (cell) {
        const [row, column] = cell.dataset.printGridCell.split(':').map(Number);
        choose({ row, column }, event.shiftKey);
      } else if (toggle) {
        const id = toggle.dataset.printGridDetailToggle;
        if (toggle.getAttribute('aria-expanded') === 'true') {
          expandedSources.delete(id);
          if (search.value) search.value = '';
        } else expandedSources.add(id);
        refreshFieldSearch();
      } else if (field) {
        if (!canEnterContent(active)) throw Error('请在明细起始行插入字段');
        mutate(() => setCell(active, { text:'', fieldId:field.dataset.printGridField, pageNumber:field.hasAttribute('data-print-grid-page-number'), detail:undefined }));
      } else if (child) {
        const { printGridDetailLink:linkFieldId, printGridDetailField:fieldId } = child.dataset;
        mutate(() => {
          ensureDetailBand(active.row, linkFieldId);
          setCell(active, { text:'', fieldId:undefined, pageNumber:undefined, detail:fieldId ? { fieldId } : { ordinal:true } });
        });
      } else if (styleButtons.includes(command)) changeStyle(command, !at(active)?.style?.[command]);
      else if (command === 'clear-format') changeStyle();
      else if (command === 'clear') clearRange();
      else if (command === 'merge') merge();
      else if (command === 'unmerge') {
        const selected = new Set([...points(range())].map(point => spans.get(cellKey(point))).filter(Boolean));
        mutate(() => {
          for (const point of selected) setCell(point, { rowSpan:undefined, columnSpan:undefined });
        }, true);
      } else if (command === 'undo' || command === 'redo') undoOrRedo(command === 'redo');
      else if (command?.startsWith('add-') || command?.startsWith('remove-')) {
        const [operation, axis] = command.split('-');
        changeAxis(axis, operation === 'remove');
      }
    } catch (error) {
      status.textContent = error.message;
    }
  });
  region.addEventListener('dblclick', event => {
    if (canEdit() && !text.readOnly && event.target.closest('[data-print-grid-cell]')) { text.focus(); text.select(); }
  });
  host.addEventListener('input', event => {
    if (!layout || !canEdit()) return;
    if (event.target === search) refreshFieldSearch();
    if (event.target !== text) return;
    if (!canEnterContent(active)) { showSelection(); return; }
    const key = cellKey(active);
    const previous = at(active);
    const beforeEdit = textEditKey !== key ? snapshot() : undefined;
    setCell(active, { text:text.value.slice(0, limits.cellText), fieldId:undefined, pageNumber:undefined, detail:undefined });
    if (!hasContent(previous) && text.value && bandAt(active.row)) {
      try {
        normalizeSmartPrintLayout(read(), fieldIds, '打印模板');
      } catch (error) {
        setCell(active, { text:previous?.text ?? '' });
        text.value = previous?.text ?? '';
        status.textContent = error.message;
        return;
      }
    }
    if (beforeEdit) {
      takeSnapshot(beforeEdit);
      textEditKey = key;
    }
    if (previous?.detail) {
      trimDetailBands();
      for (const row of region.querySelectorAll('[data-print-grid-row]')) {
        row.dataset.printDetailRow = detailRowMarker(Number(row.dataset.printGridRow));
      }
      showDetailControls();
    }
    const cell = cellElement(active), tag = cell.querySelector('span');
    tag.classList.remove('sd-print-grid-binding');
    tag.textContent = text.value;
    cell.setAttribute('aria-label', address.value + (text.value ? ' ' + text.value : ''));
    text.placeholder = '输入单元格文字';
    commandButton('undo').disabled = false;
    commandButton('redo').disabled = true;
    status.textContent = '';
    onEdit();
  });
  text.addEventListener('blur', () => { textEditKey = undefined; });
  host.addEventListener('change', event => {
    if (!layout || !canEdit()) return;
    const input = event.target, prop = input.dataset.printGridStyle, axis = input.dataset.printGridSize;
    if (!prop && !axis && input !== detailMode && input !== detailCapacity) return;
    if (!input.validity.valid) {
      status.textContent = input.validationMessage;
      showSelection();
      return;
    }
    try {
      if (axis) {
        const [min] = sizeLimits[axis];
        if (!input.value || input.valueAsNumber < limits[min]) { showSelection(); return; }
        mutate(() => { layout[sizeKey[axis]][active[axis]] = input.valueAsNumber; });
      } else if (input === detailMode) {
        mutate(() => { layout.detailMode = input.value; });
      } else if (input === detailCapacity) resizeDetailBand();
      else changeStyle(prop, input.type === 'number' ? input.valueAsNumber : input.value);
    } catch (error) {
      status.textContent = error.message;
      showSelection();
    }
  });
  host.addEventListener('keydown', event => {
    if (!layout || !canEdit() || event.isComposing) return;
    if (event.target === text && event.key === 'Escape') {
      event.stopPropagation();
      cellElement(active)?.focus();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && ['z','y'].includes(event.key.toLowerCase()) &&
      !event.target.matches('input,textarea,select')) {
      event.preventDefault();
      event.stopPropagation();
      undoOrRedo(event.shiftKey || event.key.toLowerCase() === 'y');
      return;
    }
    if (!event.target.matches('[data-print-grid-cell]')) return;
    const step = arrows[event.key];
    if (step && !event.ctrlKey && !event.metaKey) {
      const [dr, dc] = step, cell = at(active);
      const row = active.row + dr * (dr > 0 ? cell?.rowSpan ?? 1 : 1);
      const column = active.column + dc * (dc > 0 ? cell?.columnSpan ?? 1 : 1);
      event.preventDefault();
      if (row >= 0 && row < layout.rowHeights.length && column >= 0 && column < layout.columnWidths.length) {
        choose({ row, column }, event.shiftKey);
      }
    } else if (event.key === 'Enter' || event.key === 'F2') {
      event.preventDefault();
      if (text.readOnly) return;
      text.focus();
      text.select();
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      clearRange();
    } else if (!event.ctrlKey && !event.metaKey && !event.altKey && event.key.length === 1) {
      event.preventDefault();
      if (text.readOnly) return;
      text.focus();
      text.value = event.key;
      text.dispatchEvent(new Event('input', { bubbles:true }));
    }
  });
  region.addEventListener('copy', event => {
    if (!layout || !event.clipboardData) return;
    const rect = range(), rows = [];
    const cells = new Map();
    for (let row = rect.startRow; row <= rect.endRow; row++) {
      rows.push(Array.from({ length:rect.endColumn-rect.startColumn+1 }, (_, columnIndex) => {
        const rowIndex = row-rect.startRow;
        const cell = at({ row, column:rect.startColumn+columnIndex });
        if (cell) cells.set(cellKey({ row:rowIndex, column:columnIndex }), structuredClone(cell));
        return readValue(cell);
      }));
    }
    const key = makeId('print_clipboard'), text = serializeTsv(rows);
    const detailBands = new Map((layout.detailRows ?? []).filter(band => band.row >= rect.startRow && band.row <= rect.endRow)
      .map(({ row, lastRow, linkFieldId }) => [row-rect.startRow, {
        lastRow:Math.min(lastRow, rect.endRow)-rect.startRow, linkFieldId, target:detailTargets.get(linkFieldId),
      }]));
    Object.assign(clipboard, { key, tableId, text, rows, cells, detailBands });
    event.clipboardData.setData('text/plain', text);
    event.clipboardData.setData(layoutClipboardType, key);
    event.preventDefault();
  });

  function pastePosition(rows, columns) {
    const single = rows === 1 && columns === 1;
    const rect = range();
    const from = single ? active : { row:rect.startRow, column:rect.startColumn };
    const rowCount = from.row + rows, columnCount = from.column + columns;
    if (rowCount > limits.rows || columnCount > limits.columns) throw Error('粘贴范围超过打印模板的行列上限');
    return { single, from, rowCount, columnCount };
  }

  function expandPasteLayout(rowCount, columnCount) {
    while (layout.rowHeights.length < rowCount) layout.rowHeights.push(defaults.row);
    while (layout.columnWidths.length < columnCount) layout.columnWidths.push(defaults.column);
  }

  function pasteExternalTable(table) {
    const { single, from, rowCount, columnCount } = pastePosition(table.rowCount, table.columnCount);
    const destination = [...points({ startRow:from.row, startColumn:from.column, endRow:rowCount-1, endColumn:columnCount-1 })];
    if (!single && destination.some(point => spans.has(cellKey(point)))) throw Error('请先取消粘贴范围内的合并单元格');
    const cells = new Map(table.cells.map(cell => [cellKey(cell), cell]));
    mutate(() => {
      expandPasteLayout(rowCount, columnCount);
      for (const [offset, height] of table.rowHeights.entries()) {
        if (Number.isInteger(height)) layout.rowHeights[from.row + offset] = height;
      }
      for (const [offset, width] of table.columnWidths.entries()) {
        if (Number.isInteger(width)) layout.columnWidths[from.column + offset] = width;
      }
      for (const point of destination) {
        const incoming = cells.get(cellKey({ row:point.row-from.row, column:point.column-from.column }));
        setCell(point, { text:incoming?.text ?? '', fieldId:undefined, pageNumber:undefined, detail:undefined,
          style:incoming?.style, ...(!single ? { rowSpan:incoming?.rowSpan, columnSpan:incoming?.columnSpan } : {}) });
      }
      normalizeSmartPrintLayout(read(), fieldIds, '打印模板');
    }, true);
  }

  region.addEventListener('paste', event => {
    if (!layout || !canEdit() || !event.clipboardData) return;
    const source = event.clipboardData.getData('text/plain');
    const key = event.clipboardData.getData(layoutClipboardType);
    const typed = Boolean(key && key === clipboard.key && source === clipboard.text);
    const html = typed ? '' : event.clipboardData.getData('text/html');
    if (!source && !typed && !html) return;
    event.preventDefault();
    try {
      const table = html && readPrintSpreadsheetClipboardHtml(host.ownerDocument, html);
      if (table) { pasteExternalTable(table); return; }
      if (!source && !typed) return;
      const rows = typed ? clipboard.rows : parseTsv(source);
      const { single, from, rowCount, columnCount } = pastePosition(rows.length, Math.max(...rows.map(row => row.length)));
      const entries = rows.flatMap((cells, row) => cells.map((value, column) => {
        const copied = typed ? clipboard.cells.get(cellKey({ row, column })) : undefined;
        const band = typed && copied?.detail ? clipboard.detailBands.get(row) : undefined;
        return { row:from.row+row, column:from.column+column, value, copied, band };
      }));
      if (!single && entries.some(entry => spans.has(cellKey(entry)))) throw Error('请先取消粘贴范围内的合并单元格');
      if (entries.some(entry => !entry.copied && entry.value.length > limits.cellText)) throw Error('有单元格文字超过长度上限');
      mutate(() => {
        expandPasteLayout(rowCount, columnCount);
        for (const entry of entries) {
          const { copied, value, band } = entry;
          const fieldId = clipboard.tableId === tableId && fieldTitles.has(copied?.fieldId) ? copied.fieldId : undefined;
          const target = band && detailTargets.get(band.linkFieldId);
          const detailId = copied?.detail?.fieldId;
          const targetField = target?.fields.find(field => field.id === detailId);
          const copiedField = band?.target?.fields.find(field => field.id === detailId);
          const detail = clipboard.tableId === tableId && target && target.id === band.target?.id &&
            (copied.detail.ordinal || (targetField && targetField.type === copiedField?.type)) ? copied.detail : undefined;
          if (detail) ensureDetailBand(entry.row, band.linkFieldId, from.row + band.lastRow);
          const useCopiedText = copied && (!copied.fieldId || fieldId) && (!copied.detail || detail);
          setCell(entry, { text:useCopiedText ? copied.text : value, fieldId, detail, pageNumber:copied?.pageNumber,
            ...(typed ? { style:copied?.style } : {}),
            ...(!single ? { rowSpan:copied?.rowSpan, columnSpan:copied?.columnSpan } : {}) });
        }
        if (layout.detailRows?.length) normalizeSmartPrintLayout(read(), fieldIds, '打印模板');
      }, true);
    } catch (error) {
      status.textContent = error.message;
    }
  });
  return {
    show() {
      if (layout) return;
      layout = saved ? structuredClone(saved) : initialLayout(fields, getSelectedFields());
      start = active = { row:0, column:0 };
      indexCells();
      draw();
    },
    read,
  };
}
