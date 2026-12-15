import test from 'node:test';
import assert from 'node:assert/strict';
import { Element } from './helpers/canvas-dom.js';
import { createWorkbook } from '../public/core/spreadsheet.js';
import { workbookToNative, nativeToWorkbook } from '../public/core/spreadsheet-adapter.js';
import { createSmartTable } from '../public/core/smart-table.js';
import { upsertSpreadsheetView, upsertFloatingView } from '../public/core/spreadsheet-views.js';
import { getSpreadsheetPreviewRevision } from '../public/core/spreadsheet-formula.js';
import { mountFloatingSpreadsheetViews } from '../public/spreadsheet-floating.js';

// Only browser primitives are simulated. Rendering, source resolution, gestures,
// permission checks and the abortable production preview controller run unchanged.
class FloatingElement extends Element {
  constructor(tag, doc) {
    super(tag, doc);
    this.dataset = new Proxy(this.dataset, { set: (target, key, value) => {
      target[key] = String(value);
      this.attributes.set(`data-${key.replace(/[A-Z]/g, char => `-${char.toLowerCase()}`)}`, String(value));
      return true;
    } });
  }
  removeEventListener(type, listener) { this.listeners.set(type, (this.listeners.get(type) || []).filter(item => item !== listener)); }
  get isConnected() { return this.ownerDocument.body.contains(this); }
  matches(selector) {
    if (selector === 'button:not(.ws-floating-resize)') return this.tagName === 'button' && !this.classList.contains('ws-floating-resize');
    return super.matches(selector);
  }
  get innerHTML() { return this.html || ''; }
  set innerHTML(value) {
    this.html = value; this.replaceChildren();
    const stack = [this], voidTags = new Set(['input', 'br', 'hr', 'img', 'link', 'meta']);
    for (const token of value.matchAll(/<\/?([a-z][\w-]*)\b([^>]*)>/gi)) {
      if (token[0].startsWith('</')) { if (stack.length > 1) stack.pop(); continue; }
      const node = this.ownerDocument.createElement(token[1].toLowerCase());
      for (const attr of token[2].matchAll(/([\w-]+)(?:="([^"]*)"|'([^']*)'|=([^\s>]+))?/g)) node.setAttribute(attr[1], attr[2] ?? attr[3] ?? attr[4] ?? '');
      stack.at(-1).append(node);
      if (!voidTags.has(node.tagName)) stack.push(node);
    }
  }
}

function fixture(t) {
  const doc = { createElement: tag => new FloatingElement(tag, doc) };
  doc.head = doc.createElement('head'); doc.body = doc.createElement('body');
  doc.querySelector = selector => doc.head.querySelector(selector) || doc.body.querySelector(selector);
  const win = doc.defaultView = new FloatingElement('window', doc);
  win.requestAnimationFrame = () => 0; win.cancelAnimationFrame = () => {};
  const layer = doc.createElement('div'); doc.body.append(layer);
  let mounted;
  t.after(() => mounted?.destroy());
  return {
    layer, win,
    mount: options => (mounted = mountFloatingSpreadsheetViews(layer, options)),
    dispatch(type, target, extra = {}) {
      const event = { type, target, button: 0, pointerId: 1, clientX: 0, clientY: 0,
        preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.propagationStopped = true; }, ...extra };
      for (let node = target; node; node = node.parentElement) {
        for (const handler of [...(node.listeners.get(type) || [])]) handler(event);
        if (event.propagationStopped) break;
      }
      return event;
    },
  };
}

const floating = (id = 'floating_one', patch = {}) => ({ id, sheetId: 'sheet1', viewId: 'view_one', x: 40, y: 60, width: 400, height: 240, ...patch });
function sourceWorkbook() {
  const workbook = createWorkbook();
  workbook.sheets[0].cells = {
    A1: { value: '名称' }, A2: { value: '移动前的记录' },
    A3: { value: '名称' }, A4: { value: '移动后的记录' },
  };
  const snapshot = workbookToNative(workbook);
  snapshot.resources = [{ name: 'SHEET_TABLE_PLUGIN', data: JSON.stringify({ sheet1: { tables: [{
    id: 'native_table', name: '记录表', range: { startRow: 0, endRow: 1, startColumn: 0, endColumn: 0 },
    columns: [{ id: 'native_name', displayName: '名称' }], options: { showHeader: true }, filters: {},
  }], tableFilteredOutRows: [] } }) }];
  const native = createSmartTable(nativeToWorkbook(snapshot, 'sheet1'), {
    id: 'table_one', title: '记录表', source: { sheetId: 'sheet1', range: 'A1:A2' }, nativeTableId: 'native_table',
  });
  return upsertSpreadsheetView(native, {
    id: 'view_one', title: '记录视图', type: 'grid', source: { sheetId: 'sheet1', range: 'A1:A2' }, options: { smartTableId: 'table_one' },
  });
}
function moveNativeTable(workbook) {
  const next = structuredClone(workbook), resource = next.native.snapshot.resources.find(item => item.name === 'SHEET_TABLE_PLUGIN');
  const data = JSON.parse(resource.data);
  data.sheet1.tables[0].range = { startRow: 2, endRow: 3, startColumn: 0, endColumn: 0 };
  resource.data = JSON.stringify(data);
  return next;
}
function formulaSource() {
  const snapshot = workbookToNative(createWorkbook());
  snapshot.sheets.sheet1.cellData = { 0: { 0: { v: '结果' } }, 1: { 0: { f: '=SUM(2,3)' } } };
  return upsertSpreadsheetView(nativeToWorkbook(snapshot, 'sheet1'), {
    id: 'view_one', title: '计算结果', type: 'table', source: { sheetId: 'sheet1', range: 'A1:A2' }, options: {},
  });
}
function installWorker(t) {
  const workers = [], original = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
  class Worker {
    constructor() { this.terminations = 0; workers.push(this); }
    postMessage(payload) { this.payload = structuredClone(payload); }
    terminate() { this.terminations++; }
  }
  Object.defineProperty(globalThis, 'Worker', { configurable: true, writable: true, value: Worker });
  t.after(() => original ? Object.defineProperty(globalThis, 'Worker', original) : delete globalThis.Worker);
  return workers;
}

for (const scope of ['current', 'foreign']) test(`${scope} floating smart table refreshes when only its native table range moves`, async t => {
  const h = fixture(t);
  let source = sourceWorkbook();
  const host = scope === 'current' ? upsertFloatingView(source, floating()) : upsertFloatingView(createWorkbook(), floating('floating_one', { resourceId: 'resource_source' }));
  if (scope === 'current') source = host;
  const before = structuredClone(source);
  const mounted = h.mount({ workbook: host, sheetId: 'sheet1', editable: false, calculate: false, resolveResource: () => ({ workbook: source }) });
  await mounted.ready;
  assert.match(h.layer.children[0].innerHTML, /移动前的记录/);
  assert.doesNotMatch(h.layer.children[0].innerHTML, /移动后的记录/);

  source = moveNativeTable(source);
  assert.deepEqual(source.sheets, before.sheets, 'canonical cells did not change');
  assert.deepEqual(source.extensions, before.extensions, 'view and smart-table definitions did not change');
  const changed = structuredClone(source);
  mounted.update({ workbook: scope === 'current' ? source : host });
  await mounted.ready;
  assert.match(h.layer.children[0].innerHTML, /移动后的记录/);
  assert.doesNotMatch(h.layer.children[0].innerHTML, /移动前的记录/);
  assert.deepEqual(source, changed, 'refreshing cannot mutate the saved source');
});

for (const mode of ['remove last card', 'switch sheet']) test(`foreign preview aborts on ${mode}, keeps shared visible references, and ignores late results`, async t => {
  const h = fixture(t), workers = installWorker(t), source = formulaSource(), sourceBefore = structuredClone(source), errors = [];
  let host = createWorkbook();
  host.sheets.push({ ...structuredClone(host.sheets[0]), id: 'sheet_second', name: '第二表' });
  host = upsertFloatingView(upsertFloatingView(host, floating('floating_one', { resourceId: 'resource_source' })), floating('floating_two', { resourceId: 'resource_source', x: 480 }));
  const mounted = h.mount({ workbook: host, sheetId: 'sheet1', calculateCurrent: false, resolveResource: () => ({ workbook: source }), onError: error => errors.push(error) });
  const initialReady = mounted.ready;
  assert.equal(workers.length, 1, 'two cards sharing one source use one preview calculation');
  assert.equal(h.layer.children.length, 2);
  assert.deepEqual(workers[0].payload.workbook, source);
  const lateMessage = workers[0].onmessage;
  const oneCard = structuredClone(host); oneCard.extensions.floating.pop();
  mounted.update({ workbook: oneCard });
  assert.equal(h.layer.children.length, 1);
  assert.equal(workers[0].terminations, 0, 'a remaining visible card retains the calculation');

  const noCards = structuredClone(oneCard); noCards.extensions.floating = [];
  mounted.update(mode === 'switch sheet' ? { sheetId: 'sheet_second' } : { workbook: noCards });
  assert.equal(h.layer.children.length, 0);
  assert.equal(workers[0].terminations, 1);
  assert.equal(workers[0].onmessage, null);
  assert.equal(workers[0].onerror, null);
  await initialReady;
  lateMessage({ data: { ok: true, results: { sheet1: { A2: { value: 999, calculationState: 'calculated' } } } } });
  assert.equal(getSpreadsheetPreviewRevision(source), 0, 'an aborted result cannot become a source cache');
  assert.deepEqual(errors, [], 'expected cancellation is not reported as a calculation failure');

  mounted.update({ workbook: oneCard, sheetId: 'sheet1' });
  assert.equal(workers.length, 2, 'showing the card again starts a fresh calculation');
  const reopenedReady = mounted.ready;
  workers[1].onmessage({ data: { ok: true, results: { sheet1: { A2: { value: 5, calculationState: 'calculated' } } } } });
  await reopenedReady;
  assert.match(h.layer.children[0].innerHTML, /<td>5<\/td>/);
  assert.doesNotMatch(h.layer.children[0].innerHTML, /<td>999<\/td>/);
  assert.deepEqual(source, sourceBefore, 'preview results remain outside the saved workbook');
});

test('read-only floating views cannot move, resize, remove or edit cells, including permission loss during a drag', async t => {
  const h = fixture(t), workbook = upsertFloatingView(sourceWorkbook(), floating()), before = structuredClone(workbook);
  const updates = [], removals = [], opens = [];
  const mounted = h.mount({ workbook, sheetId: 'sheet1', editable: true, calculate: false,
    onUpdate: item => updates.push(item), onRemove: item => removals.push(item), onOpen: item => opens.push(item) });
  let card = h.layer.children[0], header = card.querySelector('.ws-floating-header');
  h.dispatch('pointerdown', header, { clientX: 10, clientY: 10 });
  h.dispatch('pointermove', h.win, { clientX: 60, clientY: 60 });
  assert.equal(card.style.left, '90px', 'the editable drag reached the production gesture handler');
  mounted.update({ editable: false });
  h.dispatch('pointerup', h.win, { clientX: 60, clientY: 60 });
  card = h.layer.children[0]; header = card.querySelector('.ws-floating-header');
  assert.equal(card.style.left, '40px');
  assert.equal(card.querySelector('.ws-floating-resize'), null);
  assert.equal(card.querySelector('[data-floating-remove]'), null);
  assert.doesNotMatch(card.innerHTML, /data-smart-cell|contenteditable|draggable="true"/);
  for (const key of ['ArrowRight', 'ArrowDown', 'Delete', 'Backspace']) h.dispatch('keydown', header, { key });
  h.dispatch('pointerdown', header, { clientX: 10, clientY: 10 });
  h.dispatch('pointermove', h.win, { clientX: 100, clientY: 100 });
  h.dispatch('pointerup', h.win, { clientX: 100, clientY: 100 });
  h.dispatch('click', card.querySelector('[data-floating-open]'));
  await mounted.ready;
  assert.equal(opens.length, 1, 'readers can still open the source for inspection');
  assert.deepEqual(updates, []);
  assert.deepEqual(removals, []);
  assert.deepEqual(workbook, before);
});
