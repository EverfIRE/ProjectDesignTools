const matchLimit = 1000;
const inputDelay = 180;

export function bindSmartPdfFind(viewer, pdf, revealMatch, { signal, canRead, position, clearMatch }) {
  const toggle = viewer.querySelector('[data-rich-text-find-toggle]');
  const panel = viewer.querySelector('[data-rich-text-find-panel]');
  const input = panel.querySelector('[data-rich-text-find-query]');
  const count = panel.querySelector('[data-rich-text-find-count]');
  const previous = panel.querySelector('[data-rich-text-find-prev]');
  const next = panel.querySelector('[data-rich-text-find-next]');
  let timer, generation = 0, matches = [], index = 0, moreMatches = false;
  const isOpen = () => !panel.hidden;

  function clear() {
    clearTimeout(timer);
    generation++;
    matches = [];
    index = 0;
    moreMatches = false;
    previous.disabled = next.disabled = true;
    count.textContent = '';
    clearMatch();
  }

  function open() {
    if (!canRead()) return;
    panel.hidden = false;
    toggle.setAttribute('aria-expanded', 'true');
    position();
    input.focus({ preventScroll:true });
    input.select();
  }

  function close(restoreFocus = true) {
    clear();
    panel.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
    input.value = '';
    if (restoreFocus) toggle.focus({ preventScroll:true });
    position();
  }

  function currentQuery(request) {
    return generation === request && !signal.aborted && isOpen() && canRead();
  }

  function displayMatches() {
    count.textContent = `${matches.length ? index + 1 : 0} / ${matches.length}${moreMatches ? '+' : ''}`;
    previous.disabled = next.disabled = matches.length <= 1;
    if (!matches.length) return;
    const request = generation, selected = index;
    void revealMatch(matches[selected].number, () => currentQuery(request) && index === selected);
  }

  function matchesOnPage(number) {
    const request = generation, selectedIndex = index;
    if (!matches.length || !currentQuery(request)) return;
    const pageMatches = matches.filter(match => match.number === number);
    if (pageMatches.length) return { pageMatches, selected:matches[selectedIndex],
      stillNeeded:() => currentQuery(request) && index === selectedIndex };
  }

  async function search(query, request) {
    const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(escaped, 'giu');
    const found = [];
    try {
      for (let number = 1; number <= pdf.numPages; number++) {
        const page = await pdf.getPage(number);
        if (!currentQuery(request)) return;
        const { items } = await page.getTextContent();
        if (!currentQuery(request)) return;
        const text = items.map(item => (item.str ?? '') + (item.hasEOL ? ' ' : '')).join('');
        for (const match of text.matchAll(pattern)) {
          found.push({ number, start:match.index, end:match.index + match[0].length });
          if (found.length > matchLimit) break;
        }
        if (found.length > matchLimit) break;
      }
      if (!currentQuery(request)) return;
      moreMatches = found.length > matchLimit;
      matches = found.slice(0, matchLimit);
      displayMatches();
    } catch {
      if (currentQuery(request)) count.textContent = '查找失败';
    }
  }

  function changeQuery(event) {
    clear();
    if (!input.value.trim() || event.isComposing) return;
    const query = input.value, request = generation;
    count.textContent = '正在查找…';
    timer = setTimeout(() => { if (currentQuery(request)) void search(query, request); }, inputDelay);
  }

  function move(offset) {
    if (!matches.length || !canRead()) return;
    index = (index + offset + matches.length) % matches.length;
    displayMatches();
  }

  toggle.addEventListener('click', () => { if (isOpen()) close(); else open(); }, { signal });
  input.addEventListener('input', changeQuery, { signal });
  input.addEventListener('compositionend', changeQuery, { signal });
  input.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    move(event.shiftKey ? -1 : 1);
  }, { signal });
  previous.addEventListener('click', () => move(-1), { signal });
  next.addEventListener('click', () => move(1), { signal });
  panel.querySelector('[data-rich-text-find-close]').addEventListener('click', () => close(), { signal });
  signal.addEventListener('abort', clear, { once:true });
  toggle.hidden = false;
  return { open, close, isOpen, matchesOnPage };
}
