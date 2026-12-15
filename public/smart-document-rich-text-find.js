const matchHighlight = 'wenshu-rich-find-match';
const currentHighlight = 'wenshu-rich-find-current';
const textBlock = 'p,div,blockquote,pre,h1,h2,h3,h4,h5,h6,ul,ol,li,table,tr,td,th,br,hr,img';

// Keep invisible nodes out of the search and don't join text across paragraph, row or line boundaries.
function textRuns(content) {
  const runs = [];
  let current = [];
  function finish() {
    if (!current.length) return;
    runs.push(current);
    current = [];
  }
  function visit(node) {
    if (node.nodeType === 3 && node.data) {
      current.push(node);
    } else if (node.nodeType === 1 && !node.matches('[hidden],script,style,template')) {
      const boundary = node.matches(textBlock);
      if (boundary) finish();
      for (const child of node.childNodes) visit(child);
      if (boundary) finish();
    }
  }
  for (const node of content.childNodes) visit(node);
  finish();
  return runs;
}

function findRanges(content, query, limit) {
  if (!query) return [];
  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
  const matches = [];
  for (const nodes of textRuns(content)) {
    let text = '';
    const starts = nodes.map(node => {
      const offset = text.length;
      text += node.data;
      return offset;
    });
    let start = 0, end = 0;
    for (const match of text.matchAll(pattern)) {
      const finish = match.index + match[0].length;
      while (start + 1 < nodes.length && starts[start + 1] <= match.index) start++;
      end = Math.max(start, end);
      while (end + 1 < nodes.length && starts[end + 1] < finish) end++;
      const range = content.ownerDocument.createRange();
      range.setStart(nodes[start], match.index - starts[start]);
      range.setEnd(nodes[end], finish - starts[end]);
      matches.push(range);
      if (matches.length === limit) return matches;
    }
  }
  return matches;
}

export function bindSmartRichTextFind(dialog, content, { roots = [content], beforeReveal, maxMatches = Infinity, onToggle } = {}) {
  const win = dialog.ownerDocument.defaultView;
  const toggle = dialog.querySelector('[data-rich-text-find-toggle]');
  const panel = dialog.querySelector('[data-rich-text-find-panel]');
  const input = panel.querySelector('[data-rich-text-find-query]');
  const count = panel.querySelector('[data-rich-text-find-count]');
  const previous = panel.querySelector('[data-rich-text-find-prev]');
  const next = panel.querySelector('[data-rich-text-find-next]');
  const viewport = content.parentElement;
  const registry = win.CSS?.highlights;
  let ranges = [], index = 0, painted = [], paintedCurrent = [], moreMatches = false;
  const isOpen = () => !panel.hidden;

  // Remove only this editor's ranges so closing it cannot clear another dialog's search.
  function replaceHighlights(name, oldRanges, newRanges) {
    if (!registry || typeof win.Highlight !== 'function') return;
    const highlight = registry.get(name) ?? new win.Highlight();
    for (const range of oldRanges) highlight.delete(range);
    for (const range of newRanges) highlight.add(range);
    if (highlight.size) registry.set(name, highlight);
    else registry.delete(name);
  }
  function reveal(range) {
    if (beforeReveal?.(range) === false) return;
    const bounds = range.getBoundingClientRect(), visible = viewport.getBoundingClientRect();
    if (bounds.top < visible.top || bounds.bottom > visible.bottom) {
      viewport.scrollTop += bounds.top - visible.top - (viewport.clientHeight - bounds.height) / 2;
    }
    if (bounds.left < visible.left || bounds.right > visible.right) viewport.scrollLeft += bounds.left - visible.left;
  }
  function paint(scroll) {
    const active = ranges[index];
    const others = ranges.filter(range => range !== active);
    const current = active ? [active] : [];
    replaceHighlights(matchHighlight, painted, others);
    replaceHighlights(currentHighlight, paintedCurrent, current);
    painted = others;
    paintedCurrent = current;
    count.textContent = input.value ? `${active ? index + 1 : 0} / ${ranges.length}${moreMatches ? '+' : ''}` : '';
    previous.disabled = next.disabled = ranges.length <= 1;
    if (scroll && active) reveal(active);
  }
  function refresh(reset = false) {
    if (!isOpen()) return;
    ranges = [];
    for (const root of roots) {
      ranges = ranges.concat(findRanges(root, input.value, maxMatches + 1 - ranges.length));
      if (ranges.length > maxMatches) break;
    }
    moreMatches = ranges.length > maxMatches;
    if (moreMatches) ranges.pop();
    index = reset ? 0 : Math.min(index, Math.max(0, ranges.length - 1));
    paint(reset);
  }
  function move(offset) {
    if (ranges.length) {
      index = (index + offset + ranges.length) % ranges.length;
      paint(true);
    }
  }
  function open() {
    const wasOpen = isOpen();
    panel.hidden = false;
    toggle.setAttribute('aria-expanded', 'true');
    input.focus();
    input.select();
    if (!wasOpen) onToggle?.(true);
  }
  function close(restoreFocus = true) {
    const wasOpen = isOpen();
    panel.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
    input.value = '';
    ranges = [];
    moreMatches = false;
    index = 0;
    paint(false);
    if (restoreFocus) toggle.focus({ preventScroll: true });
    if (wasOpen) onToggle?.(false);
  }
  toggle.addEventListener('click', () => { if (isOpen()) close(); else open(); });
  input.addEventListener('input', () => refresh(true));
  input.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    move(event.shiftKey ? -1 : 1);
  });
  previous.addEventListener('click', () => move(-1));
  next.addEventListener('click', () => move(1));
  panel.querySelector('[data-rich-text-find-close]').addEventListener('click', () => close());
  return { isOpen, open, close, refresh };
}
