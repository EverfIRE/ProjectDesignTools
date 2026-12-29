import { Marked } from '../public/vendor/markdown/marked.esm.js';
import { mathSyntax } from '../public/core/markdown-math.js';
import { BackupError } from './backup-files.js';

const parser = new Marked({ gfm: true, async: false, extensions: mathSyntax });
const unsafeLocation = () => new BackupError(409, 'BACKUP_REFERENCE_INVALID', '无法安全定位 Markdown 媒体引用，备份未生成；请检查该链接语法');

function childrenOf(token) {
  return token.type === 'table'
    ? [...token.header.flatMap(cell => cell.tokens), ...token.rows.flatMap(row => row.flatMap(cell => cell.tokens))]
    : token.items ?? token.tokens ?? [];
}

/** Image alt text, code and escaped HTML never create active resource dependencies. */
export function markdownDestinations(source) {
  const destinations = [];
  function visit(token) {
    if (['code', 'codespan', 'html', 'escape'].includes(token.type)) return;
    if (['image', 'link'].includes(token.type)) destinations.push(token.href);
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
    if (end < 0 || raw[end + 1] !== '(') return null; // Reference links use their definition.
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

/** Replace exact parsed destinations, preserving code, prose, HTML, URL hosts and formatting. */
export function rewriteMarkdownDestinations(source, mapping) {
  const { normalized, positions } = normalizeSource(source);
  const edits = [];
  function needsRewrite(token) {
    let found = false;
    parser.walkTokens([token], child => { if (mapping.has(child.href)) found = true; });
    return found;
  }
  function visit(token, map) {
    if (['code', 'codespan', 'html', 'escape'].includes(token.type)) return;
    if (['image', 'link', 'def'].includes(token.type) && mapping.has(token.href)) {
      const replacement = mapping.get(token.href);
      const range = replacement === token.href ? null : destinationRange(token);
      if (range) {
        const first = map[range.start]; const last = map[range.end - 1];
        if (first === undefined || last === undefined || source.slice(first, last + 1) !== token.raw.slice(range.start, range.end)) throw unsafeLocation();
        edits.push({ start: first, end: last + 1, replacement });
      }
    }
    if (token.type === 'image' || token.type === 'def') return; // Image alt text has no active destinations.
    walk(childrenOf(token), token.raw, map);
  }
  function walk(children, raw, map) {
    let cursor = 0;
    for (const child of children) {
      if (typeof child.raw !== 'string' || !child.raw) continue;
      const found = locateRaw(child.raw, raw, map, cursor);
      if (!found) { if (needsRewrite(child)) throw unsafeLocation(); continue; }
      visit(child, found.map); cursor = found.end;
    }
  }
  walk(parser.lexer(normalized), normalized, positions);
  let result = source; let boundary = source.length;
  for (const edit of edits.sort((a, b) => b.start - a.start)) {
    if (edit.end > boundary) throw unsafeLocation();
    result = result.slice(0, edit.start) + edit.replacement + result.slice(edit.end); boundary = edit.start;
  }
  return result;
}
