import { Marked } from '../vendor/markdown/marked.esm.js';
import { mathSyntax } from './markdown-math.js';

const parser = new Marked({ gfm: true, async: false, extensions: mathSyntax });
const unsafeLocation = () => new Error('无法安全定位 Markdown 媒体引用，备份未生成；请检查该链接语法');
const unsafeImageLocation = () => new Error('无法安全定位 Markdown 图片，请检查图片语法后重试');
const literalTokens = new Set(['code', 'codespan', 'html', 'escape']);

function childrenOf(token) {
  return token.type === 'table'
    ? [...token.header.flatMap(cell => cell.tokens), ...token.rows.flatMap(row => row.flatMap(cell => cell.tokens))]
    : token.items ?? token.tokens ?? [];
}

/** Image alt text, code and escaped HTML never create active resource dependencies. */
export function markdownDestinations(source, {imagesOnly = false} = {}) {
  const destinations = [];
  function visit(token) {
    if (literalTokens.has(token.type)) return;
    if (token.type === 'image' || (!imagesOnly && token.type === 'link')) destinations.push(token.href);
    if (token.type !== 'image') for (const child of childrenOf(token)) visit(child);
  }
  for (const token of parser.lexer(source)) visit(token);
  return destinations;
}

// Keep original UTF-16 positions while Marked normalizes newlines and list tabs.
// This follows the same source-location approach as the browser's wiki importer.
function normalizeSource(source) {
  let normalized = ''; const positions = []; let column = 0;
  for (let index = 0; index < source.length; index++) {
    if (source[index] === '\t') {
      const width = 4 - column % 4; normalized += ' '.repeat(width);
      for (let space = 0; space < width; space++) positions.push(index);
      column += width;
    } else {
      positions.push(index);
      if (source[index] === '\r') { normalized += '\n'; if (source[index + 1] === '\n') index++; column = 0; }
      else { normalized += source[index]; column = source[index] === '\n' ? 0 : column + 1; }
    }
  }
  return { normalized, positions };
}

function locateRaw(raw, parent, positions, from) {
  const exact = parent.indexOf(raw, from);
  if (exact >= 0) return { map: positions.slice(exact, exact + raw.length), end: exact + raw.length };
  const map = []; let cursor = from;
  for (const character of raw) {
    const found = parent.indexOf(character, cursor);
    if (found < 0) return null;
    for (let unit = 0; unit < character.length; unit++) map.push(positions[found + unit]);
    cursor = found + character.length;
  }
  return { map, end: cursor };
}

function destinationRange(token) {
  const raw = token.raw; let start;
  if (token.type === 'def') {
    const prefix = /^ {0,3}\[(?:\\.|[^\]])+\]:\s*/.exec(raw);
    if (!prefix) return null;
    start = prefix[0].length;
  } else {
    let depth = 0; let end = -1;
    for (let index = 0; index < raw.length; index++) {
      if (raw[index] === '\\') { index++; continue; }
      if (raw[index] === '`') {
        let width = 1; while (raw[index + width] === '`') width++;
        const close = raw.indexOf('`'.repeat(width), index + width);
        if (close >= 0) { index = close + width - 1; continue; }
      }
      if (raw[index] === '[') depth++;
      if (raw[index] === ']' && --depth === 0) { end = index; break; }
    }
    if (end < 0) return null;
    if (raw[end + 1] !== '(') return { reference:true, end };
    start = end + 2;
    while (start < raw.length && /\s/.test(raw[start])) start++;
  }
  const angle = raw[start] === '<'; if (angle) start++;
  let end = start; let depth = 0;
  while (end < raw.length) {
    const character = raw[end];
    if (character === '\\' && end + 1 < raw.length) { end += 2; continue; }
    if (angle ? character === '>' : /\s/.test(character) || character === ')' && depth === 0) break;
    if (character === '(') depth++;
    if (character === ')') depth--;
    end++;
  }
  return { start, end };
}

function editMarkdown(source, isTarget, tokenEdit, locationError) {
  const { normalized, positions } = normalizeSource(source);
  const edits = [];
  function needsEdit(token) {
    if (literalTokens.has(token.type)) return false;
    if (isTarget(token)) return true;
    return token.type !== 'image' && token.type !== 'def' && childrenOf(token).some(needsEdit);
  }
  function visit(token, map, enclosingTable) {
    if (literalTokens.has(token.type)) return;
    if (isTarget(token)) {
      const edit = tokenEdit(token, map, enclosingTable);
      if (edit) edits.push(edit);
    }
    if (token.type === 'image' || token.type === 'def') return; // Image alt text has no active destinations.
    walk(childrenOf(token), token.raw, map, token.type === 'table' ? token : enclosingTable);
  }
  function walk(children, raw, map, enclosingTable) {
    let cursor = 0;
    for (const child of children) {
      if (typeof child.raw !== 'string' || !child.raw) continue;
      const found = locateRaw(child.raw, raw, map, cursor);
      if (!found) { if (needsEdit(child)) throw locationError(); continue; }
      visit(child, found.map, enclosingTable); cursor = found.end;
    }
  }
  walk(parser.lexer(normalized), normalized, positions);
  let result = source; let boundary = source.length;
  for (const edit of edits.sort((a, b) => b.start - a.start)) {
    if (edit.end > boundary) throw locationError();
    result = result.slice(0, edit.start) + edit.replacement + result.slice(edit.end); boundary = edit.start;
  }
  return result;
}

/** Replace exact parsed destinations, preserving code, prose, HTML, URL hosts and formatting. */
export function rewriteMarkdownDestinations(source, mapping, {imagesOnly = false} = {}) {
  const types = imagesOnly ? ['image'] : ['image', 'link', 'def'];
  return editMarkdown(source, token => types.includes(token.type) && mapping.has(token.href), (token, map) => {
    const replacement = mapping.get(token.href);
    const range = replacement === token.href ? null : destinationRange(token);
    if (!range) return null;
    if (range.reference) {
      // Keep definitions shared with ordinary links untouched. Only inline
      // the image's destination, preserving its original alt and title.
      if (!imagesOnly) return null;
      const close = map[range.end], last = map.at(-1);
      if (source[close] !== ']' || last < close) throw unsafeLocation();
      const title = token.title ? ' "' + token.title.replace(/[\\|"\n]/g, ch => ch === '\n' ? '&#10;' : '\\' + ch) + '"' : '';
      return {start:close + 1, end:last + 1, replacement:'(<' + replacement + '>' + title + ')'};
    }
    const first = map[range.start]; const last = map[range.end - 1];
    if (first === undefined || last === undefined || source.slice(first, last + 1) !== token.raw.slice(range.start, range.end)) throw unsafeLocation();
    return { start: first, end: last + 1, replacement };
  }, unsafeLocation);
}

function emptyTableCellEdges(table, isTarget) {
  const edges = new Map();
  for (const row of [table.header, ...table.rows]) {
    for (const [cell, edge] of [[row[0], 'leading'], [row.at(-1), 'trailing']]) {
      if (!cell?.tokens.every(token => isTarget(token) || token.type === 'text' && !token.raw.trim())) continue;
      const images = cell.tokens.filter(isTarget);
      const token = edge === 'leading' ? images[0] : images.at(-1);
      if (token) edges.set(token, { ...edges.get(token), [edge]: true });
    }
  }
  return edges;
}

function hasBoundaryPipe(source, offset, step) {
  while (source[offset] === ' ' || source[offset] === '\t') offset += step;
  return source[offset] === '|';
}

/** Remove rendered images whose parsed destination matches, leaving their surrounding Markdown intact. */
export function removeMarkdownImages(source, matches) {
  const isTarget = token => token.type === 'image' && matches(token.href);
  const tableEdges = new WeakMap();
  return editMarkdown(source, isTarget, (token, map, table) => {
    const start = map[0]; const last = map.at(-1);
    if (start === undefined || last === undefined || source.slice(start, start + 2) !== '![') throw unsafeImageLocation();
    for (let index = 1; index < map.length; index++) {
      if (map[index] <= map[index - 1] + 1) continue;
      const gap = source.slice(map[index - 1] + 1, map[index]);
      // Marked strips list/quote continuation prefixes and GFM table pipe escapes.
      const continuation = token.raw[index - 1] === '\n' && /^\n?(?:[ \t]*>)*[ \t]*$/.test(gap);
      if (!continuation && !(gap === '\\' && token.raw[index] === '|')) throw unsafeImageLocation();
    }
    let replacement = '';
    if (table) {
      if (!tableEdges.has(table)) tableEdges.set(table, emptyTableCellEdges(table, isTarget));
      const edges = tableEdges.get(table).get(token);
      // An empty boundary cell needs its optional outer pipe so its separator is not consumed.
      if (edges?.leading && !hasBoundaryPipe(source, start - 1, -1)) replacement += '|';
      if (edges?.trailing && !hasBoundaryPipe(source, last + 1, 1)) replacement += '|';
    }
    return { start, end: last + 1, replacement };
  }, unsafeImageLocation);
}
