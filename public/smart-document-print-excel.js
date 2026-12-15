import { exportPrintSpreadsheet } from './spreadsheet-io.js';
import { SMART_PRINT_GRID_FONT } from './core/smart-document.js';

const pixelsPerMillimeter = 96 / 25.4;
const recordSeparatorRowHeight = 40; // 30 pt in the WPS print workbook.
const excelRowLimit = 1_048_576;
const fontNames = { 'sans-serif':'Arial', serif:'Times New Roman', monospace:'Consolas', 'Microsoft YaHei':'微软雅黑', SimSun:'宋体' };

function excelColor(css) {
  const components = css.match(/^rgb\((\d+), (\d+), (\d+)\)$/);
  return components && '#' + components.slice(1).map(value => Number(value).toString(16).padStart(2, '0')).join('');
}

function readCell(cell, grid) {
  const inline = cell.style;
  const fontFamily = inline.fontFamily.replace(/^(["'])(.+)\1$/u, '$2') || (grid ? SMART_PRINT_GRID_FONT.family : '');
  const files = cell.querySelector('.print-files');
  const value = files
    ? [...files.children].map(item => (item.querySelector('figcaption') ?? item).textContent).join('\n')
    : cell.textContent;
  return {
    value,
    textFormat: grid && cell.hasAttribute('data-print-value-cell'),
    style: {
      fontName: fontNames[fontFamily] ?? fontFamily,
      fontSize: inline.fontSize ? parseFloat(inline.fontSize) * 0.75 : grid ? SMART_PRINT_GRID_FONT.size : 11,
      bold: cell.tagName === 'TH' || inline.fontWeight === '700',
      italic: inline.fontStyle === 'italic',
      underline: inline.textDecorationLine.includes('underline'),
      strike: inline.textDecorationLine.includes('line-through'),
      align: inline.textAlign || 'left',
      vertical: inline.verticalAlign === 'middle' ? 'center' : inline.verticalAlign || (grid ? 'center' : 'top'),
      wrap: !grid || inline.whiteSpace === 'pre-wrap' || Boolean(files),
      borderColor: grid ? excelColor(inline.borderTopColor) : '#b7bfcc',
      textColor: excelColor(inline.color) || (grid ? SMART_PRINT_GRID_FONT.color : '#172135'),
      fillColor: excelColor(inline.backgroundColor),
    },
  };
}

function extractPrintSheet(document, paper) {
  const groups = [...document.body.children];
  if (groups.length > 1027) throw Error('Excel 最多支持 1027 个打印分段，请减少所选记录后重试');
  const tables = [...document.querySelectorAll('article > table, article > section > table')];
  const grid = tables.find(table => table.classList.contains('print-layout'));
  const tableColumns = new Map(tables.map(table => [table, [...table.rows].reduce((count, row) =>
    Math.max(count, [...row.cells].reduce((sum, cell) => sum + cell.colSpan, 0)), 1)]));
  const columnCount = Math.max(1, ...tableColumns.values());
  const availableWidth = ((paper.orientation === 'landscape' ? 297 : 210) - paper.margins.left - paper.margins.right) * pixelsPerMillimeter;
  const gridWidth = Number(/,\s*(\d+)px/.exec(grid?.style.width ?? '')?.[1]) || availableWidth;
  const gridColumns = [...(grid?.querySelectorAll('col') ?? [])].map(column => parseFloat(column.style.width) / 100);
  const rows = [];
  const breaks = [];

  function addRow(height, cells) {
    if (rows.length >= excelRowLimit) throw Error('已超过 Excel 工作表行数上限，请减少所选记录后重试');
    rows.push({ height, cells });
  }

  function addTable(table) {
    const isGrid = table.classList.contains('print-layout');
    const fixed = table.classList.contains('print-layout-fixed');
    const covered = [];
    for (const [index, tr] of [...table.rows].entries()) {
      let column = 0;
      const height = fixed ? parseFloat(tr.style.height) : tr.offsetHeight;
      const cells = [];
      for (const cell of tr.cells) {
        while (covered[column] > index) column++;
        const columnSpan = !isGrid && cell.cellIndex === tr.cells.length - 1
          ? columnCount - column : cell.colSpan;
        const rowSpan = cell.rowSpan;
        cells.push({ column, columnSpan, rowSpan, ...readCell(cell, isGrid) });
        for (let offset = 0; offset < columnSpan; offset++) covered[column + offset] = index + rowSpan;
        column += columnSpan;
      }
      addRow(height, cells);
    }
  }

  function addBlock(block) {
    if (block.tagName === 'TABLE') return addTable(block);
    if (block.tagName === 'SECTION') {
      for (const child of block.children) addBlock(child);
      return;
    }
    if (!['H1', 'H2', 'P'].includes(block.tagName)) return;
    const heading = block.tagName !== 'P';
    addRow(block.offsetHeight, [{
      column: 0, columnSpan: columnCount, rowSpan: 1, value: block.textContent,
      style: { fontSize: block.tagName === 'H1' ? 17 : heading ? 13 : 11, bold: heading, wrap: true, vertical: 'top', textColor: '#172135' },
    }]);
  }

  let previousWasGrid = false;
  for (const group of groups) {
    const articles = group.tagName === 'ARTICLE' ? [group] : [...group.children];
    for (const [index, article] of articles.entries()) {
      if (previousWasGrid) addRow(recordSeparatorRowHeight, []);
      if (index === 0 && rows.length) breaks.push(rows.length);
      for (const block of article.children) addBlock(block);
      previousWasGrid = Boolean(article.querySelector(':scope > .print-layout'));
    }
  }
  if (!rows.length) throw Error('打印预览中没有可导出的表格');
  const hasGridWidths = gridColumns.length === columnCount;
  const sheetWidth = hasGridWidths ? gridWidth : availableWidth;
  // Fixed scaling preserves manual breaks. Leave room for the printer's rounding at the right edge.
  const fixedScaleWidth = availableWidth - 1;
  const scale = breaks.length ? Math.max(10, Math.min(100, Math.floor(fixedScaleWidth * 100 / sheetWidth))) : 100;
  const exportWidth = breaks.length ? Math.min(sheetWidth, fixedScaleWidth * 100 / scale) : sheetWidth;
  const widths = hasGridWidths ? gridColumns.map(fraction => fraction * exportWidth)
    : Array.from({ length: columnCount }, (_, index) => exportWidth *
      (columnCount === 2 ? (index === 0 ? 0.28 : 0.72) : 1 / columnCount));
  return { rows, widths, breaks, scale, ...paper };
}

export async function prepareSmartPrintExcel(previewDocument, paper, signal) {
  const body = previewDocument.body;
  const { templateMarkup, ...pageOptions } = paper;
  const paginated = body.hasAttribute('data-print-paginated');
  let layout;
  try {
    if (paginated) body.removeAttribute('data-print-paginated');
    layout = extractPrintSheet(previewDocument, pageOptions);
  } finally {
    if (paginated) body.setAttribute('data-print-paginated', '');
  }
  if (templateMarkup) {
    const templateDocument = previewDocument.implementation.createHTMLDocument();
    templateDocument.body.innerHTML = '<article>' + templateMarkup + '</article>';
    layout.templateSheet = extractPrintSheet(templateDocument, pageOptions);
    const { family, size, color } = SMART_PRINT_GRID_FONT;
    layout.normalFont = { family:fontNames[family] ?? family, size, color };
  }
  return exportPrintSpreadsheet(layout, { signal });
}
