import { formatSmartValue, projectSmartRecords } from './core/smart-document-query.js';
import { SMART_PRINT_CELL_FONT_FAMILIES, SMART_PRINT_GRID_FONT, SMART_PRINT_TEMPLATE_LIMITS, smartPrintDetailTargetTable, smartPrintPageDimensions, smartPrintTemplateHasContent } from './core/smart-document.js';
import { isSmartAttachmentList } from './core/smart-document-attachment.js';
import { smartPrintTextReferences } from './core/smart-document-rich-text.js';
import { projectAssetMime } from './core/project-asset-types.js';
import { attachmentPreviewURL, attachmentWatermarkMarkup, esc, recordLinkLabel, recordLinkPresentations } from './smart-document-render.js';
import { bindSmartRecordLinkPicker, printRecordPicker, readSmartRecordLinkPicker } from './smart-document-record-link-picker.js';
import { preparePrintText } from './smart-document-print-text-preview.js';

const previewPageGap = 12;

export const smartPrintPageNavigationMarkup = `<nav class="sd-print-page-navigation" data-print-page-navigation aria-label="打印预览翻页" hidden>
  <button type="button" data-print-page-previous>上一页</button>
  <output data-print-page-index aria-label="当前页与总页数"></output>
  <button type="button" data-print-page-next>下一页</button>
</nav>`;

function printTarget(document, tableId, templateId) {
  const table = document.tables.find(item => item.id === tableId);
  const template = table?.printTemplates?.find(item => item.id === templateId);
  if (!template) throw Error('打印模板已不可用');
  if (!smartPrintTemplateHasContent(template)) {
    throw Error(template.textLayout ? '请先设置打印正文' : '请选择模板要打印的字段');
  }
  return { table, template };
}

function printFieldText(field, record, links, inline = false, linkSeparator = '、') {
  const value = record.values[field.id];
  if (isSmartAttachmentList(value)) {
    const files = value.map(file => {
      const source = projectAssetMime(file.name, file.mime).startsWith('image/') && attachmentPreviewURL(file);
      if (!source) return inline ? `<span class="print-inline-file">${esc(file.name)}</span>` : `<li>${esc(file.name)}</li>`;
      const image = `<img src="${esc(source)}" alt="${esc(file.name)}">`;
      const artwork = file.watermark
        ? `<span class="sd-attachment-image">${image}${attachmentWatermarkMarkup(file, { eager: true })}</span>`
        : image;
      return inline ? `<span class="print-inline-file">${artwork}</span>`
        : `<li><figure>${artwork}<figcaption>${esc(file.name)}</figcaption></figure></li>`;
    }).join('');
    return inline ? `<span class="print-inline-files">${files}</span>` : `<ul class="print-files">${files}</ul>`;
  }
  const link = links.get(field.id);
  const text = esc(link && Array.isArray(value)
    ? value.map(id => recordLinkLabel(link, id)).join(linkSeparator) : formatSmartValue(field, value));
  return inline && text ? `<span data-print-field-value>${text}</span>` : text;
}

function printCellStyle(style) {
  if (!style) return '';
  const color = /^#[0-9a-f]{6}$/i;
  const decorations = [style.underline === true && 'underline', style.strike === true && 'line-through'].filter(Boolean).join(' ');
  const { minFontSize, maxFontSize } = SMART_PRINT_TEMPLATE_LIMITS;
  const declarations = [
    style.bold === true && 'font-weight:700',
    style.italic === true && 'font-style:italic',
    decorations && `text-decoration:${decorations}`,
    ['left', 'center', 'right'].includes(style.align) && `text-align:${style.align}`,
    ['top', 'middle', 'bottom'].includes(style.vertical) && `vertical-align:${style.vertical}`,
    style.wrap === true && 'white-space:pre-wrap',
    Number.isInteger(style.fontSize) && style.fontSize >= minFontSize && style.fontSize <= maxFontSize && `font-size:${style.fontSize}px`,
    SMART_PRINT_CELL_FONT_FAMILIES.includes(style.fontFamily) && `font-family:${style.fontFamily}`,
    typeof style.color === 'string' && color.test(style.color) && `color:${style.color}`,
    typeof style.background === 'string' && color.test(style.background) && `background-color:${style.background}`,
    style.border === true && 'border:1px solid #000',
  ].filter(Boolean);
  return declarations.length ? ` style="${esc(declarations.join(';'))}"` : '';
}

function printDimensions(sizes, count, min, max) {
  return sizes.slice(0, count).map(size => Number.isFinite(size) ? Math.min(max, Math.max(min, size)) : min);
}

function printSpan(span, remaining) {
  return Number.isInteger(span) && span > 1 ? Math.min(span, remaining) : 1;
}

function compilePrintRows(rows, widths, fieldsById, fixedHeight) {
  const rowOffsets = [0];
  if (fixedHeight) for (const { height } of rows) rowOffsets.push(rowOffsets.at(-1) + height);
  const noteArea = new Set();
  for (const [row, { cells }] of rows.entries()) {
    for (const [column, cell] of cells) {
      if (!cell.ownerNote) continue;
      const rowSpan = printSpan(cell.rowSpan, rows.length - row);
      const columnSpan = printSpan(cell.columnSpan, widths.length - column);
      for (let r = row; r < row + rowSpan; r++) {
        for (let c = column; c < column + columnSpan; c++) noteArea.add(`${r}:${c}`);
      }
    }
  }
  const covered = new Set();
  return rows.map(({ height, cells: rowCells }, row) => {
    const cells = widths.flatMap((_, column) => {
      const key = `${row}:${column}`;
      const source = rowCells.get(column);
      if (covered.has(key) || (noteArea.has(key) && !source?.ownerNote)) return [];
      const rowSpan = printSpan(source?.rowSpan, rows.length - row);
      let columnSpan = printSpan(source?.columnSpan, widths.length - column);
      if (!source?.ownerNote) {
        for (let offset = 1; offset < columnSpan; offset++) {
          if (noteArea.has(`${row}:${column + offset}`)) columnSpan = offset;
        }
      }
      for (let r = row; r < row + rowSpan; r++) {
        for (let c = column; c < column + columnSpan; c++) covered.add(`${r}:${c}`);
      }
      const attrs = (rowSpan > 1 ? ` rowspan="${rowSpan}"` : '')
        + (columnSpan > 1 ? ` colspan="${columnSpan}"` : '')
        + (source?.fieldId || source?.pageNumber || source?.detail ? ' data-print-value-cell' : '')
        + printCellStyle(source?.style);
      return [{
        attrs, field: fieldsById.get(source?.fieldId), text: esc(source?.text), pageNumber: source?.pageNumber === true,
        detail: source?.detail, ownerNote: source?.ownerNote,
        fixedHeight: fixedHeight ? rowOffsets[row + rowSpan] - rowOffsets[row] : undefined,
      }];
    });
    return { height, cells };
  });
}

function inheritDetailSlot(prototype, slot) {
  const reservedMerges = [...slot.values()].filter(cell => cell.columnSpan > 1);
  const cells = new Map();
  for (const [column, cell] of prototype) {
    // Valid templates only overlap a differently anchored reserved merge with an unused prototype cell.
    const overlaps = reservedMerges.some(merge => merge.column !== column
      && merge.column < column + (cell.columnSpan ?? 1) && column < merge.column + merge.columnSpan);
    if (!overlaps) cells.set(column, cell);
  }
  for (const [column, cell] of slot) {
    const inherited = cells.get(column);
    cells.set(column, {
      ...inherited,
      columnSpan: cell.columnSpan > 1 ? cell.columnSpan : inherited?.columnSpan,
      style: { ...inherited?.style, ...cell.style },
    });
  }
  return cells;
}

function renderPrintRow({ height, cells }, owner, child) {
  const markup = cells.map(cell => {
    let content = '';
    if (cell.ownerNote || !child || child.record) {
      if (cell.detail?.ordinal) content = child?.ordinal ?? '';
      else if (cell.detail?.fieldId) {
        const field = child?.fieldsById.get(cell.detail.fieldId);
        if (field) content = printFieldText(field, child.record, child.links, false, ',');
      } else if (cell.pageNumber) content = owner.number;
      else if (!cell.field) content = cell.text;
      else if (!owner.omittedFields?.has(cell.field.id)) content = printFieldText(cell.field, owner.record, owner.links, false, ',');
    }
    if (content && cell.fixedHeight !== undefined) {
      content = `<div class="print-cell-content" style="--print-cell-height:${cell.fixedHeight}px">${content}</div>`;
    }
    return `<td${cell.attrs}>${content}</td>`;
  }).join('');
  return `<tr style="height:${height}px">${markup}</tr>`;
}

function placePrintNotes(rows, notes) {
  const first = new Map(), last = new Map();
  for (const [index, row] of rows.entries()) {
    if (!first.has(row.sourceRow)) first.set(row.sourceRow, index);
    last.set(row.sourceRow, index);
  }
  for (const note of notes) {
    const start = first.get(note.row);
    let end = note.row + note.rowSpan - 1;
    while (end > note.row && !last.has(end)) end--;
    const rowSpan = last.get(end) - start + 1;
    const row = rows[start];
    row.cells = new Map(row.cells).set(note.column, { ...note, rowSpan, ownerNote: true });
  }
}

function dynamicPrintSlots({ records, slots, fieldsById, links }, notes) {
  const prototype = slots[0];
  const first = prototype.sourceRow, last = slots.at(-1).sourceRow;
  const retained = new Set(slots.slice(0, records.length).map(slot => slot.sourceRow));
  const intervals = [];
  for (const note of notes) {
    const start = Math.max(first, note.row), end = Math.min(last, note.row + note.rowSpan - 1);
    if (start > end) continue;
    if (note.row >= first) retained.add(note.row);
    intervals.push({ start, end });
  }
  // Prefer a single shared structural row when notes overlap a removed part of the band.
  for (const { start, end } of intervals.sort((left, right) => left.end - right.end)) {
    if (![...retained].some(row => row >= start && row <= end)) retained.add(end);
  }
  const sourceRows = [...retained].sort((left, right) => left - right);
  for (let extra = slots.length; extra < records.length; extra++) sourceRows.push(last);
  return sourceRows.map((sourceRow, offset) => ({
    ...prototype, sourceRow,
    child: { record: records[offset], ordinal: offset + 1, fieldsById, links },
  }));
}

function preparePrintLayout(layout, fieldsById, links, prepareRelation) {
  const { columns, rows, minColumnWidth, maxColumnWidth, minRowHeight, maxRowHeight } = SMART_PRINT_TEMPLATE_LIMITS;
  const widths = printDimensions(layout.columnWidths, columns, minColumnWidth, maxColumnWidth);
  const heights = printDimensions(layout.rowHeights, rows, minRowHeight, maxRowHeight);
  const width = widths.reduce((sum, column) => sum + column, 0);
  const colgroup = widths.map(column => `<col style="width:${column / width * 100}%">`).join('');
  const fixedHeight = layout.autoRowHeight === false;
  const rowSources = heights.map((height, sourceRow) => ({ height, sourceRow, cells: new Map() }));
  for (const cell of layout.cells) rowSources[cell.row]?.cells.set(cell.column, cell);
  const templateRows = compilePrintRows(rowSources, widths, fieldsById, false);

  const dynamic = layout.detailMode === 'dynamic';
  const detailRows = layout.detailRows ?? [];
  const detailSourceFields = new Set(detailRows.map(band => band.linkFieldId));
  const notes = layout.cells.filter(cell => cell.rowSpan > 1
    && detailRows.some(band => band.row < cell.row + cell.rowSpan && band.lastRow >= cell.row));
  for (const note of notes) rowSources[note.row].cells.delete(note.column);

  const bands = new Map();
  for (const { row, lastRow, linkFieldId } of detailRows) {
    const prototype = rowSources[row]?.cells;
    if (!prototype || !rowSources[lastRow] || lastRow < row) throw Error('打印明细行范围已不可用');
    const fieldIds = [...new Set([...prototype.values()].map(cell => cell.detail?.fieldId).filter(Boolean))];
    const relation = prepareRelation(linkFieldId, fieldIds);
    bands.set(row, { lastRow, linkFieldId, relation, fieldsById: new Map(relation.fields.map(field => [field.id, field])) });
    if (!dynamic) {
      for (let slot = row + 1; slot <= lastRow; slot++) {
        rowSources[slot].cells = inheritDetailSlot(prototype, rowSources[slot].cells);
      }
    }
  }
  if (!dynamic && notes.length) placePrintNotes(rowSources, notes);
  const printRows = dynamic ? rowSources : compilePrintRows(rowSources, widths, fieldsById, fixedHeight);
  const sections = [];
  for (let row = 0; row < printRows.length; row++) {
    const band = bands.get(row);
    if (!band) sections.push({ row: printRows[row] });
    else {
      const slots = printRows.slice(row, band.lastRow + 1);
      const { links, readRecords } = band.relation;
      sections.push({ slots, readRecords, links, fieldsById: band.fieldsById });
      row = band.lastRow;
    }
  }

  const renderTable = (tbody, fixed = fixedHeight) => `<table class="print-layout${fixed ? ' print-layout-fixed' : ''}" style="width:min(100%,${width}px)"><colgroup>${colgroup}</colgroup><tbody>${tbody}</tbody></table>`;
  const templateMarkup = renderTable(templateRows.map(({ height, cells }, row) => {
    const band = bands.get(row);
    const markup = cells.map(cell => {
      let value = cell.text;
      if (cell.detail && band) {
        const linkTitle = fieldsById.get(band.linkFieldId)?.title;
        const label = cell.detail.ordinal ? '明细数据序号（自动）' : band.fieldsById.get(cell.detail.fieldId)?.title;
        value = esc(`@${linkTitle}'-'${label}`);
      } else if (cell.pageNumber) value = '@记录分页编号（自动）';
      else if (cell.field) value = esc('@' + cell.field.title);
      return `<td${cell.attrs}>${value}</td>`;
    }).join('');
    return `<tr style="height:${height}px">${markup}</tr>`;
  }).join(''), true);
  const render = record => {
    const content = sections.map(section => section.row ? section : { ...section, records: section.readRecords(record) });
    if (dynamic) {
      const owner = { record, links, number: '1-1' };
      const rows = content.flatMap(section => section.row ? [{ ...section.row }] : dynamicPrintSlots(section, notes));
      if (notes.length) placePrintNotes(rows, notes);
      const tbody = compilePrintRows(rows, widths, fieldsById, fixedHeight)
        .map((row, offset) => renderPrintRow(row, owner, rows[offset].child)).join('');
      return [renderTable(tbody)];
    }
    const pages = Math.max(1, ...content.map(section => section.row
      ? 1 : Math.ceil(section.records.length / section.slots.length)));
    return Array.from({ length: pages }, (_, page) => {
      const number = `${pages}-${page + 1}`;
      // A fixed continuation carries the next detail rows without repeating their source list.
      const owner = { record, links, number, omittedFields:page > 0 ? detailSourceFields : undefined };
      const tbody = content.map(section => {
        if (section.row) return renderPrintRow(section.row, owner);
        const { records, slots, fieldsById, links: relatedLinks } = section;
        return slots.map((slot, offset) => renderPrintRow(slot, owner, {
          record: records[page * slots.length + offset], ordinal: offset + 1, fieldsById, links: relatedLinks,
        })).join('');
      }).join('');
      return renderTable(tbody);
    });
  };
  return { render, templateMarkup };
}

function preparePrintRelations(document, table, now, ownerRecords) {
  const recordsByTable = new Map([[table.id, ownerRecords]]);
  return (linkFieldId, fieldIds, { allowMissing = false } = {}) => {
    const target = smartPrintDetailTargetTable(table, linkFieldId, document.tables);
    if (!target) {
      if (allowMissing) return undefined;
      throw Error('打印明细的关联来源已不可用');
    }
    const columnsById = new Map(target.fields.map(field => [field.id, field]));
    const requested = fieldIds.map(id => columnsById.get(id));
    if (!allowMissing && requested.some(field => !field)) throw Error('打印明细的字段已不可用');
    const fields = requested.filter(Boolean);
    if (!recordsByTable.has(target.id)) {
      recordsByTable.set(target.id, new Map(projectSmartRecords(document, target, now).map(record => [record.id, record])));
    }
    const related = recordsByTable.get(target.id);
    const links = recordLinkPresentations(target, document, fields, now);
    return {
      fields, links,
      readRecords(record) {
        const ids = record.values[linkFieldId];
        return Array.isArray(ids) ? ids.map(id => related.get(id)).filter(Boolean) : [];
      },
    };
  };
}

function preparePrintDetail(table, detail, relation) {
  if (!detail?.fields.length) return () => '';
  const { fields: columns, links, readRecords } = relation(detail.linkFieldId, detail.fields.map(entry => entry.fieldId));
  const header = columns.map((field, index) => `<th scope="col">${esc(detail.fields[index].label || field.title)}</th>`).join('');
  const title = esc(detail.title || table.fields.find(field => field.id === detail.linkFieldId).title);
  return record => {
    const rows = readRecords(record).map(related => {
      const cells = columns.map(field => `<td>${printFieldText(field, related, links)}</td>`).join('');
      return `<tr>${cells}</tr>`;
    }).join('');
    return `<section><h2>${title}</h2>${rows ? `<table><thead><tr>${header}</tr></thead><tbody>${rows}</tbody></table>`
      : '<p>暂无关联记录</p>'}</section>`;
  };
}

export function renderSmartPrintPage(document, { tableId, templateId, recordIds, now = Date.now(), actorName }) {
  const { table, template } = printTarget(document, tableId, templateId);
  const fieldsById = new Map(table.fields.map(field => [field.id, field]));
  const textReferences = template.textLayout && smartPrintTextReferences(template.textLayout);
  const fieldIds = textReferences?.fieldIds ?? (template.layout?.cells ?? template.fields).map(item => item.fieldId);
  const fields = fieldIds.map(id => fieldsById.get(id));
  if (!template.layout && !template.textLayout && fields.some(field => !field)) throw Error('打印字段已不可用');
  const recordsById = new Map(projectSmartRecords(document, table, now).map(record => [record.id, record]));
  const records = [...new Set(recordIds)].map(id => recordsById.get(id));
  if (!records.length || records.some(record => !record)) throw Error('请选择仍可用的记录');
  const links = recordLinkPresentations(table, document, [...new Set(fields.filter(Boolean))], now);
  const prepareRelation = preparePrintRelations(document, table, now, recordsById);
  const renderDetail = preparePrintDetail(table, template.detail, prepareRelation);
  let renderLayout;
  let templateMarkup;
  if (template.layout) {
    ({ render: renderLayout, templateMarkup } = preparePrintLayout(template.layout, fieldsById, links, prepareRelation));
  }
  else if (template.textLayout) {
    const text = preparePrintText(template.textLayout.nodes, {
      fieldsById, links, now, actorName, detailReferences:textReferences.details, prepareRelation, renderField:printFieldText,
    });
    renderLayout = record => [text(record)];
  }
  const title = esc(template.heading || template.title);
  const heading = !renderLayout || template.heading ? `<h1>${title}</h1>` : '';
  const renderFieldList = record => {
    const rows = fields.map((field, index) =>
      `<tr><th scope="row">${esc(template.fields[index].label || field.title)}</th><td>${printFieldText(field, record, links)}</td></tr>`
    ).join('');
    return `<table><tbody>${rows}</tbody></table>`;
  };
  const continuous = template.recordPagination === 'continuous';
  const groups = [];
  for (const record of records) {
    const sheets = renderLayout ? renderLayout(record) : [renderFieldList(record)];
    for (const [page, sheet] of sheets.entries()) {
      const detail = page === sheets.length - 1 ? renderDetail(record) : '';
      const article = `<article>${heading}${sheet}${detail}</article>`;
      if (continuous && page === 0 && groups.length) groups.at(-1).push(article);
      else groups.push([article]);
    }
  }
  const pages = continuous
    ? groups.map(group => `<div class="print-group">${group.join('')}</div>`).join('')
    : groups.flat().join('');
  const orientation = template.orientation === 'landscape' ? 'landscape' : 'portrait';
  const margins = ['top', 'right', 'bottom', 'left'].map(side => `${Number(template.margins[side])}mm`).join(' ');
  const paperSize = template.textLayout ? template.paperSize ?? 'A4' : 'A4';
  const [pageWidth, pageHeight] = smartPrintPageDimensions(paperSize, orientation);
  const cssPageSize = paperSize === 'A4' ? `A4 ${orientation}` : `${pageWidth}mm ${pageHeight}mm`;
  const markup = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${title}</title>
    <link rel="stylesheet" href="/smart-document-attachment.css"><style>
    @page { size:${cssPageSize}; margin:${margins}; }
    * { box-sizing:border-box; }
    body { margin:0; color:#172135; font:11pt/1.5 system-ui,sans-serif; }
    h1 { margin:0 0 1em; font-size:17pt; overflow-wrap:anywhere; }
    h2 { margin:1.2em 0 .6em; font-size:13pt; break-after:avoid; }
    table { width:100%; border-collapse:collapse; table-layout:fixed; }
    tr { break-inside:avoid; }
    th,td { border:1px solid #b7bfcc; padding:.5em .75em; text-align:left; vertical-align:top; overflow-wrap:anywhere; }
    th { font-weight:600; }
    th[scope=row] { width:28%; }
    thead { display:table-header-group; }
    td { white-space:pre-wrap; }
    .print-layout { print-color-adjust:exact; color:${SMART_PRINT_GRID_FONT.color};
      font-family:"${SMART_PRINT_GRID_FONT.family}",sans-serif; font-size:${SMART_PRINT_GRID_FONT.size}pt; }
    .print-center .print-layout { margin-inline:auto; }
    .print-group article + article { margin-top:1em; }
    /* The WPS table template separates continuous records with a blank worksheet row. */
    .print-group > article:has(> .print-layout) + article { margin-top:26pt; }
    .print-layout td { border:0; padding:2px 5px; vertical-align:middle; line-height:1.25;
      white-space:pre; overflow:hidden; text-overflow:ellipsis; }
    .print-layout-fixed td { padding-block:0; }
    .print-cell-content { padding-block:2px; max-height:calc(var(--print-cell-height) - 1px); overflow:hidden; text-overflow:ellipsis; }
    .print-cell-content .print-files img { max-height:min(60mm, calc(var(--print-cell-height) - 5px)); }
    .print-files { list-style:none; margin:0; padding:0; }
    .print-files li + li { margin-top:.45em; }
    .print-files figure { margin:0; white-space:normal; }
    .print-files img { display:block; max-width:100%; max-height:60mm; object-fit:contain; }
    .print-files .sd-attachment-image { display:inline-block; vertical-align:top; max-width:100%; }
    .print-files .sd-attachment-watermark { print-color-adjust:exact; }
    .print-text { overflow-wrap:anywhere; white-space:pre-wrap; print-color-adjust:exact; }
    .print-text :is(h1,h2,h3,h4,h5,h6) { break-after:avoid; }
    .print-text pre { white-space:pre-wrap; }
    .print-text blockquote { margin:0.7em 0; padding-inline-start:1em; border-inline-start:3px solid #b7bfcc; }
    .print-text p { margin:0.55em 0; }
    .print-text img { max-width:100%; max-height:60mm; object-fit:contain; vertical-align:middle; }
    .print-text-columns { display:grid; grid-auto-flow:column; grid-auto-columns:minmax(0,1fr); gap:1em; }
    .print-inline-file { display:inline-block; max-width:100%; margin-inline-end:0.35em; vertical-align:middle; }
    @media screen {
      html { background:#edf0f5; }
      body { padding:12px; }
      body > article, .print-group { width:${pageWidth}mm; min-height:${pageHeight}mm; zoom:var(--print-preview-scale, 1); margin:0 auto 12px; padding:${margins}; background:white; outline:1px solid #d4dce8; }
      body[data-print-paginated] {
        --print-sheet-width:${pageWidth}mm;
        --print-sheet-pitch:calc(var(--print-sheet-width) + ${previewPageGap}px);
        width:var(--print-sheet-width); height:${pageHeight}mm; margin:${previewPageGap}px; padding:${margins};
        position:relative; isolation:isolate; columns:1; column-fill:auto;
        column-gap:calc(${template.margins.left}mm + ${template.margins.right}mm + ${previewPageGap}px);
        zoom:var(--print-preview-scale, 1);
      }
      body[data-print-paginated] > :is(article, .print-group) {
        width:auto; min-height:0; margin:0; padding:0; zoom:1; background:none; outline:none;
      }
      body[data-print-paginated] > :is(article, .print-group) + :is(article, .print-group) { break-before:column; }
      body[data-print-paginated] .print-group > article:not(.print-oversized) { break-inside:avoid-column; }
      body[data-print-paginated]::before {
        content:''; position:absolute; inset-block:0; inset-inline-start:0; z-index:-1;
        width:calc(var(--print-preview-pages, 1) * var(--print-sheet-pitch) - ${previewPageGap}px);
        background:repeating-linear-gradient(to right, white 0 var(--print-sheet-width),
          #d4dce8 var(--print-sheet-width) calc(var(--print-sheet-width) + 1px),
          transparent calc(var(--print-sheet-width) + 1px) var(--print-sheet-pitch));
      }
      body[data-print-paginated][data-print-multipage]::after {
        content:''; position:absolute; inset-block-start:0; width:1px; height:1px;
        inset-inline-start:calc((var(--print-preview-pages, 1) - 1) * var(--print-sheet-pitch) + var(--print-scroll-end, 0px));
      }
      body[data-print-paginated][data-print-stacked-height] {
        --print-sheet-height:${pageHeight}mm;
        --print-sheet-pitch:calc(var(--print-sheet-height) + ${previewPageGap}px);
        height:auto; margin-inline:auto; column-wrap:wrap;
        column-height:calc(var(--print-sheet-height) - ${template.margins.top}mm - ${template.margins.bottom}mm);
        row-gap:calc(${template.margins.top}mm + ${template.margins.bottom}mm + ${previewPageGap}px);
      }
      body[data-print-paginated][data-print-stacked-height]::before {
        width:100%; height:100%;
        background:repeating-linear-gradient(to bottom, white 0 var(--print-sheet-height),
          #d4dce8 var(--print-sheet-height) calc(var(--print-sheet-height) + 1px),
          transparent calc(var(--print-sheet-height) + 1px) var(--print-sheet-pitch));
      }
      body[data-print-paginated][data-print-stacked-height][data-print-multipage]::after {
        inset-inline-start:0;
        inset-block-start:calc((var(--print-preview-pages, 1) - 1) * var(--print-sheet-pitch) + var(--print-scroll-end, 0px));
      }
    }
    @media print {
      body > article + article, .print-group + .print-group { break-before:page; }
      .print-group > article:not(.print-oversized) { break-inside:avoid-page; }
    }
  </style></head><body${template.horizontalCenter === true ? ' class="print-center"' : ''}>${pages}</body></html>`;
  const exportLayout = {
    format: template.textLayout ? 'word' : 'excel', title: template.title, orientation,
    ...(paperSize === 'A4' ? {} : { paperSize }),
    ...(templateMarkup ? { templateMarkup } : {}),
    margins: template.margins, horizontalCenter: template.horizontalCenter === true,
  };
  return { markup, exportLayout };
}

export function scaleSmartPrintFrame(frame, fit, { preserveVerticalOffset = false } = {}) {
  const document = frame.contentDocument;
  const body = document?.body;
  const paginated = body?.hasAttribute('data-print-paginated');
  const paper = paginated ? body : body?.firstElementChild;
  const stackedHeight = paginated && Number(body.dataset.printStackedHeight);
  const paperWidth = paper?.offsetWidth, paperHeight = stackedHeight || paper?.offsetHeight;
  if (!paperWidth || !paperHeight) return;
  const root = document.documentElement;
  const previousWidth = paginated && body.getBoundingClientRect().width;
  const { scrollLeft, scrollTop } = root;
  const availableWidth = Math.max(1, root.clientWidth - previewPageGap * 2);
  const availableHeight = Math.max(1, root.clientHeight - previewPageGap * 2);
  const scale = fit ? Math.min(1, availableWidth / paperWidth, availableHeight / paperHeight) : 1;
  body.style.setProperty('--print-preview-scale', scale);
  if (paginated) {
    const scrollViewport = stackedHeight ? root.clientHeight : root.clientWidth;
    body.style.setProperty('--print-scroll-end', `${scrollViewport / scale}px`);
    const width = body.getBoundingClientRect().width;
    if (previousWidth > 0 && width !== previousWidth) {
      const ratio = width / previousWidth;
      frame.contentWindow.scrollTo({
        left: scrollLeft * ratio,
        top: stackedHeight && preserveVerticalOffset ? scrollTop : scrollTop * ratio,
      });
    }
  }
}

function prepareContinuousPrint(document, { paperSize, orientation, margins }) {
  const [, paperHeight] = smartPrintPageDimensions(paperSize, orientation);
  const contentHeight = (paperHeight - margins.top - margins.bottom) * 96 / 25.4;
  for (const article of document.querySelectorAll('.print-group > article')) {
    // offsetHeight is in layout pixels, before the preview's fit-to-window zoom.
    article.classList.toggle('print-oversized', article.offsetHeight > Math.floor(contentHeight));
  }
}

export function bindSmartPrintPageNavigation(form, frame) {
  const navigation = form.querySelector('[data-print-page-navigation]');
  const output = navigation.querySelector('[data-print-page-index]');
  const previous = navigation.querySelector('[data-print-page-previous]');
  const next = navigation.querySelector('[data-print-page-next]');
  const css = form.ownerDocument.defaultView.CSS;
  const canStackPages = css.supports('column-wrap', 'wrap') && css.supports('column-height', '100px');
  let loadedDocument, pages = 0, stackedHeight = 0;

  function position() {
    const { body, documentElement } = loadedDocument;
    const scale = body.getBoundingClientRect().width / body.offsetWidth;
    const pitch = ((stackedHeight || body.offsetWidth) + previewPageGap) * scale;
    const scroll = stackedHeight ? documentElement.scrollTop : documentElement.scrollLeft;
    const index = Math.max(0, Math.min(pages - 1, Math.floor((scroll + 2) / pitch)));
    return { pitch, index };
  }
  function sync() {
    if (loadedDocument !== frame.contentDocument || pages < 2) return;
    const { index } = position();
    output.textContent = `${index + 1} / ${pages}`;
    previous.disabled = index <= 0;
    next.disabled = index >= pages - 1;
  }
  function turn(direction) {
    if (loadedDocument !== frame.contentDocument || pages < 2) return;
    const { index, pitch } = position();
    const target = Math.max(0, Math.min(pages - 1, index + direction));
    loadedDocument.defaultView.scrollTo(stackedHeight ? { top: target * pitch } : { left: target * pitch, top: 0 });
    sync();
  }
  previous.addEventListener('click', () => turn(-1));
  next.addEventListener('click', () => turn(1));
  return {
    load(layout) {
      loadedDocument = frame.contentDocument;
      const { body } = loadedDocument;
      prepareContinuousPrint(loadedDocument, layout);
      body.setAttribute('data-print-paginated', '');
      stackedHeight = canStackPages ? smartPrintPageDimensions(layout.paperSize, layout.orientation)[1] * 96 / 25.4 : 0;
      if (stackedHeight) body.dataset.printStackedHeight = String(stackedHeight);
      pages = stackedHeight
        ? Math.max(1, Math.round((body.offsetHeight + previewPageGap) / (stackedHeight + previewPageGap)))
        : 1 + Math.round((body.scrollWidth - body.offsetWidth) / (body.offsetWidth + previewPageGap));
      body.style.setProperty('--print-preview-pages', pages);
      body.toggleAttribute('data-print-multipage', pages > 1);
      loadedDocument.addEventListener('scroll', sync, { passive: true });
      navigation.hidden = pages < 2;
      sync();
    },
    reset() {
      loadedDocument = undefined;
      pages = 0;
      navigation.hidden = true;
      output.textContent = '';
    },
    sync,
  };
}

export function bindSmartPrintFullWindow(panel, frame, syncScale) {
  panel.querySelector(':scope > header h3').insertAdjacentHTML('afterend',
    '<button type="button" data-print-fullscreen aria-pressed="false">全屏</button>');
  const fullscreen = panel.querySelector('[data-print-fullscreen]');
  function setFullWindow(expanded) {
    panel.toggleAttribute('data-print-full-window', expanded);
    fullscreen.setAttribute('aria-pressed', String(expanded));
    fullscreen.textContent = expanded ? '退出全屏' : '全屏';
    fullscreen.focus({ preventScroll:true });
    syncScale();
  }
  function exitFullWindow(event) {
    if (event.key !== 'Escape' || event.isComposing || !panel.hasAttribute('data-print-full-window')) return;
    event.preventDefault();
    event.stopPropagation();
    setFullWindow(false);
  }
  fullscreen.addEventListener('click', () => setFullWindow(!panel.hasAttribute('data-print-full-window')));
  panel.addEventListener('keydown', exitFullWindow);
  frame.addEventListener('load', () => {
    if (frame.contentDocument?.URL === 'about:srcdoc') {
      frame.contentDocument.addEventListener('keydown', exitFullWindow);
    }
  });
}

export function openSmartReaderPrintPreview(host, trigger, readDocument, selection, onClose) {
  const document = host.ownerDocument;
  let dialog, onDismiss;
  const close = () => {
    if (!dialog) return;
    onDismiss?.();
    dialog.close();
    dialog.remove();
    dialog = undefined;
    onClose();
    if (trigger.isConnected) trigger.focus({ preventScroll:true });
  };
  function openPanel(definition, _submit, _kind, options) {
    dialog = document.createElement('dialog');
    dialog.className = 'sd-panel sd-panel-wide sd-print-draft-dialog';
    dialog.dataset.readerPrintDialog = '';
    dialog.setAttribute('aria-label', definition.title);
    dialog.innerHTML = `<header><h3>${esc(definition.title)}</h3><button type="button" data-reader-print-close aria-label="关闭打印预览">×</button></header>
      <form><div class="sd-panel-body">${definition.body}</div><p class="sd-panel-error sd-error" data-panel-error role="alert"></p>
      <footer><button type="button" data-reader-print-close>关闭</button>${definition.footerEnd}</footer></form>`;
    onDismiss = options.onDismiss;
    for (const button of dialog.querySelectorAll('[data-reader-print-close]')) button.addEventListener('click', close);
    dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
    host.append(dialog);
    dialog.showModal();
    return dialog.querySelector('form');
  }
  try { openSmartPrintPreview(openPanel, readDocument, selection); }
  catch (error) { close(); throw error; }
  return close;
}

export function openSmartPrintPreview(openPanel, readDocument, target) {
  const selection = { ...target, now: target.now ?? Date.now() };
  let page = renderSmartPrintPage(readDocument(), selection);
  let resize;
  let exporting;
  let loadedPage;
  const form = openPanel({
    title: '打印预览',
    body: `<div class="sd-print-preview-stage">
      <iframe class="sd-print-preview" data-print-frame title="打印预览" sandbox="allow-same-origin allow-modals"></iframe>
      <div class="sd-print-preview-controls">${smartPrintPageNavigationMarkup}
        <button type="button" data-print-fit aria-pressed="false">适应屏幕</button>
      </div>
    </div>`,
    footerEnd: '<button type="button" data-print-export-excel title="图片和附件以文件名导出" disabled hidden>导出 Excel</button>'
      + '<button type="button" data-print-export-word title="可用图片嵌入文档，其他附件以文件名导出" disabled hidden>导出 Word</button>'
      + '<button type="button" class="sd-primary" data-print-execute disabled>打印</button>',
  }, undefined, 'print-preview', { wide: true, onDismiss() {
    resize?.disconnect();
    exporting?.abort();
  } });
  const frame = form.querySelector('[data-print-frame]');
  const navigation = bindSmartPrintPageNavigation(form, frame);
  const fit = form.querySelector('[data-print-fit]');
  const print = form.querySelector('[data-print-execute]');
  const downloadFormats = [
    { format: 'excel', button: form.querySelector('[data-print-export-excel]'), label: '导出 Excel', extension: 'xlsx',
      load: async () => (await import('./smart-document-print-excel.js')).prepareSmartPrintExcel },
    { format: 'word', button: form.querySelector('[data-print-export-word]'), label: '导出 Word', extension: 'docx',
      load: async () => (await import('./smart-document-print-word.js')).prepareSmartPrintWord },
  ];
  const status = form.querySelector('[data-panel-error]');
  const dialog = form.closest('.sd-panel');

  function syncScale({ preserveVerticalOffset = false } = {}) {
    scaleSmartPrintFrame(frame, fit.getAttribute('aria-pressed') === 'true', { preserveVerticalOffset });
    navigation.sync();
  }

  function syncActions() {
    print.disabled = loadedPage !== page;
    for (const { format, button } of downloadFormats) {
      button.hidden = page.exportLayout.format !== format;
      button.disabled = print.disabled || button.hidden || Boolean(exporting);
    }
  }

  function confirmedPage() {
    const latest = renderSmartPrintPage(readDocument(), selection);
    if (page.markup !== latest.markup || page.exportLayout.title !== latest.exportLayout.title
      || page.exportLayout.format !== latest.exportLayout.format
      || page.exportLayout.templateMarkup !== latest.exportLayout.templateMarkup) {
      page = latest;
      navigation.reset();
      frame.srcdoc = page.markup;
      syncActions();
      status.textContent = '记录或模板已更新，请核对预览';
      return false;
    }
    status.textContent = '';
    return true;
  }

  fit.addEventListener('click', () => {
    const fitted = fit.getAttribute('aria-pressed') !== 'true';
    fit.setAttribute('aria-pressed', String(fitted));
    fit.textContent = fitted ? '实际大小' : '适应屏幕';
    syncScale({ preserveVerticalOffset: !fitted });
  });
  bindSmartPrintFullWindow(dialog, frame, syncScale);
  resize = new form.ownerDocument.defaultView.ResizeObserver(() => syncScale());
  resize.observe(frame);
  frame.addEventListener('load', () => {
    if (frame.contentDocument?.URL !== 'about:srcdoc') return;
    navigation.load(page.exportLayout);
    syncScale();
    loadedPage = page;
    syncActions();
  });
  frame.srcdoc = page.markup;
  syncActions();
  print.addEventListener('click', () => {
    try {
      if (!confirmedPage()) return;
      frame.contentWindow.print();
    } catch (error) {
      status.textContent = error.message;
    }
  });
  for (const { format, button, label, extension, load } of downloadFormats) {
    button.addEventListener('click', async () => {
      if (button.disabled) return;
      const controller = new AbortController();
      try {
        if (!confirmedPage() || page.exportLayout.format !== format) return;
        exporting = controller;
        syncActions();
        button.textContent = '导出中…';
        const requestedPage = page;
        const valid = () => !controller.signal.aborted && form.isConnected && page === requestedPage;
        const prepare = await load();
        if (!valid()) return;
        const { bytes, mime, warning } = await prepare(frame.contentDocument, requestedPage.exportLayout, controller.signal);
        if (!valid() || !confirmedPage()) return;
        const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
        const download = form.ownerDocument.createElement('a');
        download.href = url;
        download.download = requestedPage.exportLayout.title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_') + '.' + extension;
        download.click();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        if (warning) status.textContent = warning;
      } catch (error) {
        if (!controller.signal.aborted && form.isConnected) status.textContent = error.message;
      } finally {
        exporting = undefined;
        if (form.isConnected) {
          button.textContent = label;
          syncActions();
        }
      }
    });
  }
}

export function openSmartPrintRecordPicker(openPanel, readDocument, { tableId, templateId, actorName }) {
  const document = readDocument();
  const { table, template } = printTarget(document, tableId, templateId);
  const picker = printRecordPicker(document, table, template.title);
  const form = openPanel(picker, form => {
    const recordIds = readSmartRecordLinkPicker(form);
    openSmartPrintPreview(openPanel, readDocument, { tableId, templateId, recordIds, actorName });
  }, 'print-record-picker', { wide:true });
  bindSmartRecordLinkPicker(form, picker);
}
