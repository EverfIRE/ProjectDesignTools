import { TextLayer } from './vendor/pdfjs/pdf.mjs';

const currentName = 'wenshu-pdf-find-current';
const otherName = 'wenshu-pdf-find-other';

function* matchRanges(document, { items, spans }, matches) {
  // The search returns non-overlapping matches in text order.
  let index = 0, offset = 0;
  for (const match of matches) {
    const { start, end } = match;
    let range;
    while (index < items.length && offset < end) {
      const item = items[index], finish = offset + item.str.length;
      const node = spans[index]?.firstChild;
      if (node && finish > start) {
        if (!range) {
          range = document.createRange();
          range.setStart(node, Math.max(0, start - offset));
        }
        range.setEnd(node, Math.min(end, finish) - offset);
      }
      if (finish > end) break;
      offset = finish + (item.hasEOL ? 1 : 0);
      index++;
    }
    if (range) yield { match, range };
  }
}

export function bindSmartPdfHighlight(root, { signal }) {
  const document = root.ownerDocument, win = document.defaultView;
  const registry = win.CSS?.highlights;
  if (!registry || typeof win.Highlight !== 'function') return;
  const viewport = root.querySelector('[data-attachment-pdf-viewport]');
  const canvas = root.querySelector('[data-attachment-pdf-canvas]');
  const layer = root.querySelector('[data-attachment-pdf-text-layer]');
  let currentPage;
  const painted = new Map();

  function resize() {
    if (!currentPage) return;
    const area = currentPage.page.area;
    const scale = canvas.offsetWidth / area.width * area.scale * area.userUnit;
    layer.style.setProperty('--total-scale-factor', String(scale));
  }

  function clearMatch() {
    for (const [name, ranges] of painted) {
      const highlight = registry.get(name);
      if (!highlight) continue;
      for (const range of ranges) highlight.delete(range);
      if (!highlight.size) registry.delete(name);
    }
    painted.clear();
  }

  function addHighlights(name, ranges) {
    if (!ranges.length) return;
    const highlight = registry.get(name) ?? new win.Highlight();
    for (const range of ranges) highlight.add(range);
    registry.set(name, highlight);
    painted.set(name, ranges);
  }

  function clearPage() {
    clearMatch();
    currentPage?.task?.cancel();
    currentPage = undefined;
    layer.replaceChildren();
  }

  async function loadText(state) {
    const { source, area } = state.page;
    const content = await source.getTextContent();
    if (signal.aborted || currentPage !== state) return;
    state.task = new TextLayer({ textContentSource:content, container:layer, viewport:area });
    try {
      await state.task.render();
      return { items:content.items.filter(item => typeof item.str === 'string'), spans:state.task.textDivs };
    } finally {
      TextLayer.cleanup();
    }
  }

  async function show(page, { pageMatches, selected }, { stillNeeded, scrollToMatch }) {
    if (currentPage?.page !== page) {
      clearPage();
      currentPage = { page };
      resize();
      currentPage.ready = loadText(currentPage).catch(() => undefined);
    }
    const state = currentPage;
    const text = await state.ready;
    if (!text || state !== currentPage || signal.aborted || !stillNeeded()) return;
    clearMatch();
    let current;
    const others = [];
    for (const { match, range } of matchRanges(document, text, pageMatches)) {
      if (match === selected) current = range;
      else others.push(range);
    }
    addHighlights(otherName, others);
    if (!current) return;
    addHighlights(currentName, [current]);
    if (!scrollToMatch) return;
    const bounds = current.getBoundingClientRect(), visible = viewport.getBoundingClientRect();
    if (bounds.top < visible.top || bounds.bottom > visible.bottom) {
      viewport.scrollTop += bounds.top - visible.top - (viewport.clientHeight - bounds.height) / 2;
    }
    if (bounds.left < visible.left || bounds.right > visible.right) {
      viewport.scrollLeft += bounds.left - visible.left - (viewport.clientWidth - bounds.width) / 2;
    }
  }

  const observer = new win.ResizeObserver(resize);
  observer.observe(canvas);
  signal.addEventListener('abort', () => {
    observer.disconnect();
    clearPage();
  }, { once:true });
  return { show, clearMatch, clearPage };
}
