import { SMART_PRINT_CELL_FONT_FAMILIES, SMART_PRINT_TEMPLATE_LIMITS as limits } from './core/smart-document.js';

const maximumHtmlLength = 1024 * 1024;
const maximumStyleRules = 512;
const simpleSelector = /^(?:[a-z][a-z0-9-]*)?(?:\.[_a-z-][\w-]*)*$/i;
const invisibleControl = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g;
const borderSides = ['top', 'right', 'bottom', 'left'];
const acceptedProperties = [
  'width', 'height', 'display', 'visibility', 'opacity', 'color', 'background-color', 'font-family', 'font-size',
  'font-weight', 'font-style', 'text-decoration-line', 'text-align', 'vertical-align', 'white-space',
  ...borderSides.flatMap(side => ['border-' + side + '-style', 'border-' + side + '-width']),
];
const skipElements = new Set([
  'audio', 'canvas', 'embed', 'iframe', 'img', 'input', 'link', 'math', 'meta', 'noscript', 'object',
  'script', 'select', 'style', 'svg', 'table', 'template', 'textarea', 'video',
]);
const lineBlocks = new Set(['div', 'li', 'p', 'pre', 'section', 'blockquote']);
const fontAliases = new Map([['微软雅黑', 'Microsoft YaHei'], ['宋体', 'SimSun']]);

function acceptedDeclarations(style) {
  if (!style?.length) return [];
  return acceptedProperties.flatMap(property => {
    const value = style.getPropertyValue(property).trim();
    return value ? [{ property, value, important: style.getPropertyPriority(property) === 'important' }] : [];
  });
}

function makeStyleReader(document, fragment) {
  const Sheet = document.defaultView?.CSSStyleSheet;
  const rules = [];
  if (Sheet) {
    for (const style of fragment.querySelectorAll('style')) {
      let sheet;
      // A constructed sheet has no owner element and is never adopted. Its @import rules are inert.
      try {
        sheet = new Sheet();
        sheet.replaceSync(style.textContent);
      } catch { continue; }
      for (const rule of sheet.cssRules) {
        const declarations = acceptedDeclarations(rule.style);
        if (!rule.selectorText || !declarations.length) continue;
        for (const source of rule.selectorText.split(',')) {
          const selector = source.trim();
          if (!selector || !simpleSelector.test(selector)) continue;
          const [tag, ...classes] = selector.split('.');
          rules.push({ tag: tag.toLowerCase(), classes, declarations, specificity: classes.length * 10 + Number(Boolean(tag)) });
          if (rules.length >= maximumStyleRules) break;
        }
        if (rules.length >= maximumStyleRules) break;
      }
      if (rules.length >= maximumStyleRules) break;
    }
  }
  rules.sort((left, right) => left.specificity - right.specificity);
  const cache = new WeakMap();
  return element => {
    if (cache.has(element)) return cache.get(element);
    const values = {};
    const priority = new Set();
    const apply = declarations => {
      for (const { property, value, important } of declarations) {
        if (!important && priority.has(property)) continue;
        values[property] = value;
        if (important) priority.add(property);
      }
    };
    for (const { tag, classes, declarations } of rules) {
      if ((!tag || tag === element.localName) && classes.every(name => element.classList.contains(name))) apply(declarations);
    }
    apply(acceptedDeclarations(element.style));
    cache.set(element, values);
    return values;
  };
}

function positivePixels(value, minimum, maximum, unitless = false) {
  const match = /^(\d+(?:\.\d+)?|\.\d+)(px|pt)?$/i.exec(value?.trim() ?? '');
  if (!match || (!unitless && !match[2])) return null;
  const size = Number(match[1]) * (match[2]?.toLowerCase() === 'pt' ? 4 / 3 : 1);
  return Number.isFinite(size) && size > 0 ? Math.min(maximum, Math.max(minimum, Math.round(size))) : null;
}

function elementSize(element, declarations, property, minimum, maximum) {
  return positivePixels(declarations[property], minimum, maximum)
    ?? positivePixels(element.getAttribute(property), minimum, maximum, true);
}

function makeColorReader(document) {
  let context;
  return color => {
    if (!color) return undefined;
    if (/^#[\da-f]{6}$/i.test(color)) return color.toLowerCase();
    context ??= document.createElement('canvas').getContext('2d');
    if (!context) return undefined;
    context.fillStyle = '#010203';
    context.fillStyle = color;
    if (context.fillStyle === '#010203') {
      // Distinguish an unsupported color from a value genuinely resolving to the sentinel.
      context.fillStyle = '#040506';
      context.fillStyle = color;
      if (context.fillStyle === '#040506') return undefined;
    }
    return /^#[\da-f]{6}$/i.test(context.fillStyle) ? context.fillStyle : undefined;
  };
}

function readFont(value) {
  for (const family of value?.split(',') ?? []) {
    const name = family.trim().replace(/^['"]|['"]$/g, '');
    const match = fontAliases.get(name) ?? SMART_PRINT_CELL_FONT_FAMILIES.find(font => font.toLowerCase() === name.toLowerCase());
    if (match) return match;
  }
}

function isOmitted(element, declarations) {
  return element.hasAttribute('hidden') || declarations.display === 'none'
    || declarations.opacity !== undefined && Number(declarations.opacity) === 0;
}

function textPresentation(element, parent, declarations, color) {
  const style = { ...parent.style };
  const name = element.localName;
  if (['b', 'strong', 'th'].includes(name)) style.bold = true;
  if (['em', 'i'].includes(name)) style.italic = true;
  if (['s', 'strike', 'del'].includes(name)) style.strike = true;
  if (['u', 'ins'].includes(name)) style.underline = true;
  const weight = declarations['font-weight'];
  if (weight) style.bold = ['bold', 'bolder'].includes(weight) || Number(weight) >= 600;
  const fontStyle = declarations['font-style'];
  if (fontStyle) style.italic = /^(?:italic|oblique)\b/.test(fontStyle);
  const decoration = declarations['text-decoration-line']?.split(/\s+/);
  if (decoration?.includes('underline')) style.underline = true;
  if (decoration?.includes('line-through')) style.strike = true;
  const font = name === 'font';
  const fontFamily = readFont(declarations['font-family'] || (font ? element.getAttribute('face') : ''));
  if (fontFamily) style.fontFamily = fontFamily;
  const fontSize = positivePixels(declarations['font-size'], limits.minFontSize, limits.maxFontSize);
  if (fontSize) style.fontSize = fontSize;
  const ink = color(declarations.color || (font ? element.getAttribute('color') : ''));
  if (ink) style.color = ink;
  const align = declarations['text-align'] || element.getAttribute('align');
  if (['left', 'center', 'right'].includes(align)) style.align = align;
  const space = declarations['white-space'] || (name === 'pre' ? 'pre' : parent.space);
  if (space) style.wrap = ['normal', 'pre-wrap', 'pre-line', 'break-spaces'].includes(space);
  const visible = declarations.visibility === 'visible' || (!['hidden', 'collapse'].includes(declarations.visibility) && parent.visible);
  return { style, visible, space };
}

function readVisibleCell(cell, parents, declarations, color) {
  const chain = [...parents, cell];
  const base = chain.reduce(
    (parent, element) => textPresentation(element, parent, declarations(element), color), { style: {}, visible: true },
  );
  if (chain.some(element => isOmitted(element, declarations(element)))) return { text: '', style: base.style };

  const parts = [];
  let sharedStyle, blockBreak = false, lastCollapsible = false;
  const stripTrailingSpace = () => {
    if (lastCollapsible && parts.length) parts[parts.length - 1] = parts.at(-1).replace(/ $/, '');
  };
  const enter = (node, state) => ({ node, state });
  const stack = [...cell.childNodes].reverse().map(node => enter(node, base));
  while (stack.length) {
    const { node, state } = stack.pop();
    if (!node) { blockBreak = true; continue; }
    if (node.nodeType === 3) {
      if (!state.visible) continue;
      const preserve = ['pre', 'pre-wrap', 'break-spaces'].includes(state.space);
      let text = node.nodeValue ?? '';
      if (!preserve) text = text.replace(state.space === 'pre-line' ? /[ \t\r\f]+/g : /[ \t\r\n\f]+/g, ' ');
      if (!preserve && (!parts.length || blockBreak || /[ \n]$/.test(parts.at(-1)))) text = text.replace(/^ /, '');
      if (!text) continue;
      if (blockBreak && parts.length && !parts.at(-1).endsWith('\n')) {
        stripTrailingSpace();
        parts.push('\n');
      }
      blockBreak = false;
      parts.push(text);
      lastCollapsible = !preserve;
      if (/[^\t\n\r ]/.test(text)) {
        if (!sharedStyle) sharedStyle = { ...state.style };
        else for (const key of Object.keys(sharedStyle)) if (sharedStyle[key] !== state.style[key]) delete sharedStyle[key];
      }
      continue;
    }
    if (node.nodeType !== 1 || skipElements.has(node.localName) || isOmitted(node, declarations(node))) continue;
    const next = textPresentation(node, state, declarations(node), color);
    if (node.localName === 'br') {
      if (!next.visible) continue;
      stripTrailingSpace();
      parts.push('\n');
      blockBreak = lastCollapsible = false;
      continue;
    }
    if (lineBlocks.has(node.localName)) {
      blockBreak = true;
      stack.push({});
    }
    for (let index = node.childNodes.length - 1; index >= 0; index--) stack.push(enter(node.childNodes[index], next));
  }
  stripTrailingSpace();
  return { text: parts.join('').replace(invisibleControl, ''), style: { ...base.style, ...sharedStyle } };
}

function appendColumnWidths(widths, table, declarations) {
  function add(element, inherited = null) {
    const width = elementSize(element, declarations(element), 'width', limits.minColumnWidth, limits.maxColumnWidth) ?? inherited;
    if (widths.length + element.span > limits.columns) throw Error('复制区域超过打印模板的行列上限');
    for (let index = 0; index < element.span; index++) widths.push(width);
  }
  for (const group of table.children) {
    if (group.localName !== 'colgroup') continue;
    const columns = [...group.children].filter(element => element.localName === 'col');
    if (!columns.length) add(group);
    else {
      const width = elementSize(group, declarations(group), 'width', limits.minColumnWidth, limits.maxColumnWidth);
      for (const column of columns) add(column, width);
    }
  }
}

function tableCellStyle(cell, parents, style, declarations, color) {
  const values = declarations(cell);
  const vertical = values['vertical-align'] || cell.getAttribute('valign');
  if (['top', 'middle', 'bottom'].includes(vertical)) style.vertical = vertical;
  for (const element of [cell, ...[...parents].reverse()]) {
    const fill = color(declarations(element)['background-color'] || element.getAttribute('bgcolor'));
    if (fill) { style.background = fill; break; }
  }
  const strokes = borderSides.map(side => [values['border-' + side + '-style'], values['border-' + side + '-width']]);
  if (strokes.some(([line]) => line)) {
    style.border = strokes.some(([line, width]) => line && !['none', 'hidden'].includes(line) && !/^0(?:px|pt)?$/.test(width ?? ''));
  } else if (Number(parents[0].getAttribute('border')) > 0) style.border = true;
  return style;
}

export function readPrintSpreadsheetClipboardHtml(ownerDocument, html) {
  if (typeof html !== 'string' || html.length > maximumHtmlLength || !/<table[\s>]/i.test(html)) return null;
  const template = ownerDocument.createElement('template');
  template.innerHTML = html;
  const fragment = template.content;
  const table = [...fragment.querySelectorAll('table')].find(element =>
    !element.parentElement?.closest('table') && element.rows?.length && [...element.rows].some(row => row.cells.length),
  );
  if (!table) return null;
  const rows = [...table.rows];
  if (rows.length > limits.rows) throw Error('复制区域超过打印模板的行列上限');
  const declarations = makeStyleReader(ownerDocument, fragment);
  const color = makeColorReader(ownerDocument);
  const columnWidths = [], rowHeights = [], cells = [];
  appendColumnWidths(columnWidths, table, declarations);
  let columnCount = columnWidths.length;
  const occupied = rows.map(() => new Set());
  for (const [row, source] of rows.entries()) {
    const parents = source.parentElement === table ? [table, source] : [table, source.parentElement, source];
    let height = elementSize(source, declarations(source), 'height', limits.minRowHeight, limits.maxRowHeight);
    let remaining = 1, column = 0;
    while (rows[row + remaining]?.parentElement === source.parentElement) remaining++;
    for (const element of source.cells) {
      while (occupied[row].has(column)) column++;
      const columnSpan = element.colSpan;
      const rowSpan = Math.min(remaining, element.rowSpan || remaining);
      if (column + columnSpan > limits.columns) throw Error('复制区域超过打印模板的行列上限');
      for (let rowIndex = row; rowIndex < row + rowSpan; rowIndex++) {
        for (let columnIndex = column; columnIndex < column + columnSpan; columnIndex++) {
          if (occupied[rowIndex].has(columnIndex)) throw Error('复制区域的合并单元格不能重叠');
          occupied[rowIndex].add(columnIndex);
        }
      }
      const { text, style } = readVisibleCell(element, parents, declarations, color);
      if (text.length > limits.cellText) throw Error('有单元格文字超过长度上限');
      tableCellStyle(element, parents, style, declarations, color);
      cells.push({
        row, column, text,
        ...(rowSpan > 1 ? { rowSpan } : {}),
        ...(columnSpan > 1 ? { columnSpan } : {}),
        ...(Object.keys(style).length ? { style } : {}),
      });
      const values = declarations(element);
      if (columnSpan === 1) columnWidths[column] ??= elementSize(element, values, 'width', limits.minColumnWidth, limits.maxColumnWidth);
      if (rowSpan === 1) height ??= elementSize(element, values, 'height', limits.minRowHeight, limits.maxRowHeight);
      column += columnSpan;
    }
    columnCount = Math.max(columnCount, column);
    rowHeights.push(height);
  }
  return {
    rowCount: rows.length, columnCount, rowHeights,
    columnWidths: Array.from({ length: columnCount }, (_, index) => columnWidths[index] ?? null),
    cells,
  };
}
