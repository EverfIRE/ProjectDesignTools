import {cellAddress} from './core/spreadsheet-address.js';
import {peerLayer} from './peer-layer.js';

export function sheetLocation(sheetId, range, editing = false) {
  if (!range) return { sheetId, editing:false };
  return {sheetId, row:range.startRow, col:range.startColumn, endRow:range.endRow, endCol:range.endColumn, editing};
}

const color = peer => /^#[a-f0-9]{6}$/i.test(peer.color) ? peer.color : '#31725f';
function located(p) {
  return [p.row, p.col, p.endRow, p.endCol].every(n => Number.isInteger(n) && n >= 0)
    && p.row <= p.endRow && p.col <= p.endCol && p.endRow < 5000 && p.endCol < 100;
}
function overlaps(a, b) {
  return a?.sheetId === b.sheetId && a.row <= b.endRow && a.col <= b.endCol &&
    b.row <= a.endRow && b.col <= a.endCol;
}
export function renderSheetPeers(host, workbook, peers, local) {
  host.replaceChildren();
  for (const peer of peers) {
    const tag = document.createElement('span');
    const sheet = workbook.sheets.find(item => item.id === peer.sheetId);
    const warning = peer.editing && overlaps(local, peer);
    tag.className = 'ws-peer' + (warning ? ' is-competing' : '');
    tag.style.setProperty('--peer',color(peer));
    const start = located(peer) ? cellAddress(peer.row,peer.col) : '';
    const end = start ? cellAddress(peer.endRow,peer.endCol) : '';
    const address = start === end ? start : start + ':' + end;
    tag.textContent = [peer.nickname, peer.editing ? '正在编辑' : start ? '选中' : '查看', sheet?.name, address,
      warning ? '与你的选区重叠' : ''].filter(Boolean).join(' ');
    tag.title = tag.textContent;
    host.append(tag);
  }
}

// The HTML viewer virtualizes its rows. Reapply marks to visible cells only
// whenever the viewport is recycled, without mutating the user's selection.
export function markSheetCells(scroller, sheetId, peers) {
  const active = peers.filter(peer => peer.sheetId === sheetId && located(peer));
  for (const cell of scroller.querySelectorAll(active.length ? '[data-cell]' : '[data-ws-peer]')) {
    const row = +cell.dataset.row, col = +cell.dataset.column;
    const peer = active.find(p => row >= p.row && row <= p.endRow && col >= p.col && col <= p.endCol);
    if (peer) {
      cell.dataset.wsPeer = peer.nickname;
      cell.style.setProperty('--ws-peer-color',color(peer));
    } else if (cell.dataset.wsPeer) {
      delete cell.dataset.wsPeer;
      cell.style.removeProperty('--ws-peer-color');
    }
  }
}

export function mountWorkbookPeers({univerAPI, book, viewport, publish}) {
  const view = peerLayer(document.body), events = [];
  let peers = [], frame = 0, editing = null;
  function draw() {
    frame = 0;
    const sheet = book.getActiveSheet();
    if (!peers.length || !sheet) return view.clear();
    const port = viewport();
    if (!port) return view.clear();
    view.begin();
    const {bounds, scale, offsetX, offsetY} = port;
    const first = sheet.getRange('A1').getCellRect(), freeze = sheet.getFreeze() || {};
    view.layer.style.clipPath = `inset(${bounds.top - 21}px ${innerWidth-bounds.left-bounds.width}px ${innerHeight-bounds.top-bounds.height}px ${bounds.left}px)`;
    for (const peer of peers) {
      if (peer.sheetId !== sheet.getSheetId() || !located(peer) ||
          peer.endRow >= sheet.getMaxRows() || peer.endCol >= sheet.getMaxColumns()) continue;
      const a = sheet.getRange(peer.row,peer.col,1,1).getCellRect();
      const b = sheet.getRange(peer.endRow,peer.endCol,1,1).getCellRect();
      const left = bounds.left + (a.left-first.left)*scale + (peer.col < freeze.xSplit ? 0 : offsetX);
      const top = bounds.top + (a.top-first.top)*scale + (peer.row < freeze.ySplit ? 0 : offsetY);
      const x = Math.max(bounds.left,left), y = Math.max(bounds.top,top);
      const width = left + (b.right-a.left)*scale - x, height = top + (b.bottom-a.top)*scale - y;
      if (width <= 0 || height <= 0 || x >= bounds.left+bounds.width || y >= bounds.top+bounds.height) continue;
      view.add('peer-selection' + (peer.editing ? ' is-editing' : ''),x,y,peer.color,width,height);
      view.label(peer,x,y);
    }
    view.finish();
  }
  function schedule() { if (!frame) frame = requestAnimationFrame(draw); }
  const share = () => {
    const sheet = book.getActiveSheet();
    if (sheet) publish(editing || sheetLocation(sheet.getSheetId(),sheet.getActiveRange()?.getRange()));
  };
  function subscribe(name, fn) { events.push(univerAPI.addEvent(univerAPI.Event[name],fn)); }
  subscribe('SheetEditStarted',({worksheet,row,column}) => {
    editing = {sheetId:worksheet.getSheetId(),row,col:column,endRow:row,endCol:column,editing:true};
    share();
  });
  subscribe('SheetEditEnded',() => { editing = null; share(); });
  const changed = ({worksheet,selections}) => {
    if (selections.length) publish(editing || sheetLocation(worksheet.getSheetId(),selections.at(-1)));
  };
  subscribe('SelectionChanged',changed);
  subscribe('SelectionMoving',changed);
  subscribe('CommandExecuted',({id,params}) => {
    if (id === 'sheet.operation.set-selections' && params?.unitId === book.getId()) share();
  });
  subscribe('ActiveSheetChanged',() => { editing = null; share(); schedule(); });
  for (const name of ['Scroll','SheetZoomChanged','SheetSkeletonChanged']) {
    if (univerAPI.Event[name]) subscribe(name,schedule);
  }
  const observer = new ResizeObserver(schedule);
  observer.observe(document.body);
  share();
  return {
    update(value) { peers = value; schedule(); },
    destroy() { cancelAnimationFrame(frame); observer.disconnect(); events.forEach(item=>item.dispose()); view.layer.remove(); },
  };
}
