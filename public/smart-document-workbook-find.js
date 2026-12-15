import { parseCellAddress } from './core/spreadsheet.js';
import { formatCellValue } from './core/spreadsheet-formula.js';

function indexSheet(sheet, engine) {
  const cells = [];
  for (const [address, cell] of Object.entries(sheet.cells)) {
    const text = formatCellValue(cell, engine.getCell(sheet.id, address)).toLowerCase();
    if (!text) continue;
    const { row, column } = parseCellAddress(address);
    const covered = sheet.merges.some(merge => row >= merge.startRow && row <= merge.endRow
      && column >= merge.startColumn && column <= merge.endColumn
      && (row !== merge.startRow || column !== merge.startColumn));
    if (!covered) cells.push({ row, column, text });
  }
  return cells.sort((a, b) => a.row - b.row || a.column - b.column);
}

export function bindWorkbookFind(shell, { workbook, viewport, engine, getSheetId, selectSheet, canRead, position, signal }) {
  const toggle = shell.querySelector('[data-workbook-find-toggle]');
  const panel = shell.querySelector('[data-workbook-find-panel]');
  const query = panel.querySelector('input');
  const scope = panel.querySelector('select');
  const count = panel.querySelector('output');
  const previous = panel.querySelector('[data-workbook-find-previous]');
  const next = panel.querySelector('[data-workbook-find-next]');
  const index = new Map();
  let matches = [], active = 0;

  function highlight(reveal = false) {
    const match = matches[active];
    if (!match || match.sheetId !== getSheetId()) {
      viewport.setSelection(undefined);
      return;
    }
    const { row, column } = match;
    viewport.setSelection({ startRow: row, endRow: row, startColumn: column, endColumn: column });
    if (reveal) viewport.ensureVisible(row, column);
  }

  function goTo(matchIndex) {
    active = matchIndex;
    const match = matches[active];
    if (match) selectSheet(match.sheetId);
    highlight(true);
    count.textContent = matches.length ? `${active + 1} / ${matches.length}` : query.value.trim() ? '0 / 0' : '';
    previous.disabled = next.disabled = matches.length < 2;
  }

  function search() {
    if (!canRead()) return;
    const term = query.value.trim().toLowerCase();
    matches = [];
    if (term) {
      for (const sheet of workbook.sheets) {
        if (scope.value === 'sheet' && sheet.id !== getSheetId()) continue;
        if (!index.has(sheet.id)) index.set(sheet.id, indexSheet(sheet, engine));
        for (const { row, column, text } of index.get(sheet.id)) {
          if (text.includes(term)) matches.push({ sheetId: sheet.id, row, column });
        }
      }
    }
    goTo(0);
  }

  function move(direction) {
    if (canRead() && matches.length) goTo((active + direction + matches.length) % matches.length);
  }

  function open() {
    if (!canRead()) return;
    panel.hidden = false;
    toggle.setAttribute('aria-expanded', 'true');
    position();
    query.focus({ preventScroll: true });
    query.select();
  }

  function close() {
    panel.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
    query.value = '';
    matches = [];
    goTo(0);
    position();
    toggle.focus({ preventScroll: true });
  }

  toggle.addEventListener('click', () => {
    if (panel.hidden) open();
    else close();
  }, { signal });
  query.addEventListener('input', event => { if (!event.isComposing) search(); }, { signal });
  query.addEventListener('compositionend', search, { signal });
  query.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    move(event.shiftKey ? -1 : 1);
  }, { signal });
  scope.addEventListener('change', search, { signal });
  previous.addEventListener('click', () => move(-1), { signal });
  next.addEventListener('click', () => move(1), { signal });
  panel.querySelector('[data-workbook-find-close]').addEventListener('click', close, { signal });
  toggle.hidden = false;

  return {
    open, close, isOpen: () => !panel.hidden,
    sheetChanged() {
      if (panel.hidden) return;
      if (scope.value === 'sheet') search();
      else highlight();
    },
  };
}
