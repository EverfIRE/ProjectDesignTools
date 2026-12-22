// A paragraph is a source range, never a wrapper in the saved document. Offsets
// use UTF-16 (the editor's selection units) and retain the original line endings.
export function splitParagraphs(source, mode = 'markdown') {
  if (typeof source !== 'string' || !source.trim()) return [];
  if (mode === 'single') return [{start:0, end:source.length, text:source, kind:'paragraph'}];
  const parts = [];
  const add = (start, end, kind) => parts.push({start,end,text:source.slice(start,end),kind});
  let current, fence, depth = 0;
  function flush() {
    if (current) add(current.start, current.end, current.kind);
    current = undefined;
  }
  // One pass over the original source. Never parse/render untrusted inline
  // markup just to attribute a save, and never split a literal code fence.
  const breaks = /\r\n?|\n/g;
  let cursor = 0;
  while (cursor < source.length) {
    const start = cursor;
    const end = breaks.exec(source)?.index ?? source.length;
    cursor = breaks.lastIndex || source.length;
    const line = source.slice(start,end);
    if (mode === 'plain') {
      if (line.trim()) add(start,end,'paragraph');
      continue;
    }
    const prefix = /^ {0,3}(?:> ?)+/.exec(line)?.[0] ?? '';
    const level = prefix ? prefix.split('>').length - 1 : 0;
    const body = line.slice(prefix.length);
    const marker = /^[ \t]*(`{3,}|~{3,})/.exec(body);
    if (fence && level >= depth) {
      current.end = end;
      if (level === depth && marker?.[1].startsWith(fence) && !body.slice(marker[0].length).trim()) {
        flush();
        fence = undefined;
      }
      continue;
    }
    // A wrapped line of prose may omit the quote marker (GFM lazy
    // continuation). A blank line or new block explicitly ends the quote.
    if (current?.kind === 'quote' && level < depth && body.trim() && !marker &&
        !/^ {0,3}(?:#{1,6}(?:[ \t]|$)|(?:[-+*]|\d{1,9}[.)])(?:[ \t]|$)|-{3}|\*{3}|_{3})/.test(body)) {
      current.end = end;
      continue;
    }
    if (depth !== level) {
      flush();
      depth = level;
      fence = undefined;
    }
    if (!body.trim()) {
      // Indented code may contain blank lines between two indented lines.
      if (current?.kind !== 'code') flush();
      continue;
    }
    const indented = /^(?: {4}| {0,3}\t)/.test(body);
    if (indented && (!current || current.kind === 'code')) {
      current ??= {start,kind:'code'};
      current.end = end;
      continue;
    }
    if (current?.kind === 'code') flush();
    if (marker && (!marker[1].startsWith('`') || !body.slice(marker[0].length).includes('`'))) {
      flush();
      fence = marker[1];
      current = {start,end,kind:'code'};
      continue;
    }
    if (/^ {0,3}#{1,6}(?:[ \t]|$)/.test(body)) {
      flush();
      add(start,end,'heading');
      continue;
    }
    const prose = current?.kind === 'paragraph' || current?.kind === 'quote';
    if (prose && /^ {0,3}(?:-+|=+)[ \t]*$/.test(body)) {
      current.kind = 'heading';
      current.end = end;
      flush();
      continue;
    }
    if (/^ {0,3}[-*_]/.test(body) && /^(?:-{3,}|\*{3,}|_{3,})$/.test(body.replace(/[ \t]/g,''))) {
      flush();
      add(start,end,'divider');
      continue;
    }
    const list = /^[ \t]*([-+*]|\d{1,9}[.)])(?:[ \t]|$)/.exec(body);
    if (list && (!prose || list[1].length === 1 || /^1[.)]$/.test(list[1]))) {
      flush();
      current = {start,end,kind:'list'};
      continue;
    }
    if (prose && !current.wrapped && body.includes('|') &&
        body.trim().replace(/^\||\|$/g,'').split('|').every(cell => /^:?-+:?$/.test(cell.trim()))) {
      current.kind = 'table';
    }
    // Markdown single line breaks (including Shift+Enter) stay in one
    // paragraph. A new list marker starts a new item, even without a blank.
    if (current) current.wrapped = true;
    else current = {start,kind:depth ? 'quote' : 'paragraph'};
    current.end = end;
  }
  flush();
  return parts;
}

const author = value => typeof value === 'string' && value.length <= 48 && value.trim() ? value : '';
const key = part => part.text.replace(/\r\n?/g,'\n');

/**
 * Match identical source paragraphs one-to-one between revisions. A move
 * keeps its author; an insertion, rewrite, split or merge takes the actor.
 * Missing attribution stays unknown even if a neighbouring paragraph changes.
 */
export function alignParagraphAuthors(previous, next, authors, actor, mode = 'markdown') {
  const after = splitParagraphs(next,mode);
  if (!after.length) return [];
  const editor = author(actor);
  const before = previous === next ? after : splitParagraphs(previous,mode);
  if (!before.length) return Array(after.length).fill(editor);
  const known = Array.isArray(authors) && authors.length === before.length;
  const oldName = i => known ? author(authors[i]) : '';
  if (previous === next) return after.map((_,i) => oldName(i));

  const old = before.map(key), fresh = after.map(key);
  const used = new Uint8Array(old.length);
  const matches = new Int32Array(fresh.length).fill(-1);
  function pair(i,j) {
    if (i < 0 || i >= old.length || used[i] || matches[j] !== -1 || old[i] !== fresh[j]) return false;
    used[i] = 1;
    matches[j] = i;
    return true;
  }

  // Prefer unchanged edges, then extend unique matches into duplicate runs.
  // Remaining identical copies are consumed in source order. This stays
  // linear in paragraph count even if every paragraph has the same text.
  let left = 0, oldRight = old.length - 1, right = fresh.length - 1;
  while (left <= right && pair(left,left)) left++;
  while (right >= left && pair(oldRight,right)) { oldRight--; right--; }
  const candidates = new Map();
  for (let i = oldRight; i >= left; i--) {
    let group = candidates.get(old[i]);
    if (!group) candidates.set(old[i],group = {indices:[],count:0});
    group.indices.push(i);
  }
  for (let j = left; j <= right; j++) {
    const group = candidates.get(fresh[j]);
    if (group) group.count++;
  }
  for (let j = left; j <= right; j++) {
    const group = candidates.get(fresh[j]);
    if (group?.count === 1 && group.indices.length === 1) pair(group.indices[0],j);
    else if (j && matches[j-1] >= 0) pair(matches[j-1]+1,j);
  }
  for (let j = right; j >= left; j--) {
    if (matches[j+1] >= 0) pair(matches[j+1]-1,j);
  }
  for (let j = left; j <= right; j++) {
    if (matches[j] !== -1) continue;
    const indices = candidates.get(fresh[j])?.indices;
    while (indices?.length && !pair(indices.pop(),j)) { /* already consumed */ }
  }
  return Array.from(matches,i => i < 0 ? editor : oldName(i));
}
