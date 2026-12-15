const scrollLaneWidth = 60;

export function observeSmartGridFreeze(grid) {
  const table = grid?.querySelector('.sd-grid');
  const header = table?.tHead;
  const candidates = [...header?.querySelectorAll('[data-frozen-column]') ?? []]
    .sort((a, b) => a.dataset.frozenColumn - b.dataset.frozenColumn);
  if (!candidates.length) return () => {};
  const groupHeaders = [...header.querySelectorAll('[data-frozen-group-start]')];

  function update() {
    const viewport = grid.clientWidth, rowNumberWidth = header.rows[0].cells[0].offsetWidth;
    const widths = candidates.map(cell => cell.offsetWidth);
    const available = grid.scrollWidth > viewport ? viewport - scrollLaneWidth : viewport;
    let left = rowNumberWidth, active = 0;
    for (const width of widths) {
      if (!width || left + width > available) break;
      active++;
      left += width;
    }

    left = rowNumberWidth;
    widths.forEach((width, index) => {
      const column = index + 1, pinned = column <= active;
      table.style.setProperty(`--sd-freeze-left-${column}`, pinned ? `${left}px` : 'auto');
      table.style.setProperty(`--sd-freeze-layer-${column}`, pinned ? '1' : '0');
      table.style.setProperty(`--sd-freeze-bg-${column}`, pinned ? 'var(--sd-bg, #fff)' : 'transparent');
      table.style.setProperty(`--sd-freeze-line-${column}`, pinned && column === active ? '2px' : '0px');
      left += width;
    });
    for (const group of groupHeaders) {
      const pinned = Number(group.dataset.frozenGroupEnd) <= active;
      group.style.left = pinned ? `var(--sd-freeze-left-${group.dataset.frozenGroupStart})` : '';
      group.toggleAttribute('data-frozen-group-active', pinned);
    }
    grid.dataset.frozenActive = String(active);
  }

  update();
  const Resize = grid.ownerDocument.defaultView.ResizeObserver;
  const observer = Resize && new Resize(update);
  observer?.observe(grid);
  observer?.observe(table);
  return () => observer?.disconnect();
}
