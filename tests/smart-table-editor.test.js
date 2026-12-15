import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkbook } from '../public/core/spreadsheet.js';
import { createSmartTable, updateSmartTable } from '../public/core/smart-table.js';
import { mountSmartTableEditor } from '../public/smart-table-editor.js';
import { setSpreadsheetPreviewResults } from '../public/core/spreadsheet-formula.js';

// Event host for transaction/permission tests. This is not a layout or browser
// substitute: actual DOM/CSS rendering must be checked separately in a browser.
function eventHost() {
  const document = { activeElement: null };
  class Element {
    constructor(tag = 'section') { this.ownerDocument = document; this.tagName = tag.toUpperCase(); this.dataset = {}; this.listeners = new Map(); this.children = []; this.innerHTML = ''; this.disabled = false; this.attributes = {}; }
    setAttribute(name, value) { this.attributes[name] = value; }
    replaceChildren(...children) { this.children = children; for (const child of children) child.parent = this; }
    remove() { this.removed = true; if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this); this.parent = null; }
    addEventListener(name, listener) { this.listeners.set(name, listener); }
    removeEventListener(name, listener) { if (this.listeners.get(name) === listener) this.listeners.delete(name); }
    querySelector() { return null; }
    querySelectorAll() { return []; }
    contains(target) { for (let current = target; current; current = current.parent) if (current === this) return true; return false; }
    matches(selector) { return selector === '[data-smart-schema]' ? this.dataset.smartSchema !== undefined : selector.split(',').map(item => item.trim().toUpperCase()).includes(this.tagName); }
    closest(selector) {
      for (let current = this; current; current = current.parent) if (selector === 'button' && current.tagName === 'BUTTON'
        || selector === '[data-schema-field]' && current.dataset.schemaField !== undefined
        || selector === '[data-smart-drop]' && current.dataset.smartDrop !== undefined) return current;
      return null;
    }
    emit(name, target, properties = {}) { return this.listeners.get(name)?.({ target, preventDefault() {}, ...properties }); }
  }
  document.createElement = tag => new Element(tag);
  const container = new Element('div');
  const element = (root, tag, dataset, value = '') => { const target = new Element(tag); target.dataset = dataset; target.value = value; target.type = 'text'; target.parent = root; return target; };
  return { container, element };
}
function fixture() {
  const workbook = createWorkbook();
  workbook.sheets[0].cells = {
    A1: { value: '名称' }, B1: { value: '数量' }, C1: { value: '状态' },
    A2: { value: '原值' }, B2: { value: 2 }, C2: { value: '待办' },
  };
  return createSmartTable(workbook, { id: 'tasks', source: { sheetId: 'sheet1', range: 'A1:C4' }, fields: [
    { id: 'name', title: '名称', type: 'text', column: 0 }, { id: 'amount', title: '数量', type: 'number', column: 1 },
    { id: 'status', title: '状态', type: 'status', options: ['待办', '完成'], column: 2 },
  ] });
}
function applyEdit(workbook, edit) {
  const next = structuredClone(workbook), sheet = next.sheets.find(sheet => sheet.id === edit.sheetId);
  sheet.cells[edit.range] = { ...sheet.cells[edit.range], value: edit.values[0][0] };
  return next;
}
function createHost(options = {}) {
  const host = eventHost();
  const editor = mountSmartTableEditor(host.container, { workbook: fixture(), tableId: 'tasks', ...options });
  return { ...host, editor, root: host.container.children[0] };
}

test('editor flush commits the active typed input through the literal descriptor before closing', async t => {
  let workbook = fixture(), edits = [];
  const host = createHost({ onWrite: async edit => { edits.push(edit); workbook = applyEdit(workbook, edit); return workbook; } });
  t.after(() => host.editor.destroy());
  host.root.emit('input', host.element(host.root, 'input', { smartCell: 'name', row: '1' }, '=SUM(1,2)'));
  assert.equal(host.editor.isDirty(), true);
  const result = await host.editor.flush();
  assert.equal(result.sheets[0].cells.A2.value, '=SUM(1,2)');
  assert.equal(edits[0].cellValues[0][0].t, 4);
  assert.equal(edits[0].cellValues[0][0].f, null);
  assert.equal(host.editor.isDirty(), false);
  assert.equal(host.editor.isBusy(), false);
});

test('permission loss preserves unsubmitted input and prevents the callback from writing', async t => {
  let writes = 0;
  const host = createHost({ onWrite: async edit => { writes++; return applyEdit(fixture(), edit); } });
  t.after(() => host.editor.destroy());
  host.root.emit('input', host.element(host.root, 'input', { smartCell: 'name', row: '1' }, '保留输入'));
  host.editor.update({ editable: false });
  await assert.rejects(host.editor.flush(), /只读/);
  assert.equal(writes, 0);
  assert.equal(host.editor.isDirty(), true);
  host.editor.update({ editable: true });
  assert.match(host.root.innerHTML, /保留输入/);
  await host.editor.flush();
  assert.equal(writes, 1);
});

test('changed row/source detection refuses a stale draft and leaves it available to correct or discard', async t => {
  let writes = 0;
  const host = createHost({ onWrite: async edit => { writes++; return applyEdit(fixture(), edit); } });
  t.after(() => host.editor.destroy());
  host.root.emit('input', host.element(host.root, 'input', { smartCell: 'name', row: '1' }, '本机草稿'));
  const changed = fixture(); changed.sheets[0].cells.A2.value = '另一份修改';
  host.editor.update({ workbook: changed });
  await assert.rejects(host.editor.flush(), /记录或来源区域已改变/);
  assert.equal(writes, 0);
  assert.equal(host.editor.isDirty(), true);
  assert.match(host.root.innerHTML, /本机草稿/);
  const input = host.element(host.root, 'input', { smartCell: 'name', row: '1' }, '本机草稿');
  host.root.emit('keydown', input, { key: 'Escape' });
  assert.equal(host.editor.isDirty(), false);
  assert.match(host.root.innerHTML, /另一份修改/);
});

test('busy guards and disposal keep a late acknowledged write from changing a later mounted editor', async () => {
  let resolveWrite;
  const deferred = new Promise(resolve => { resolveWrite = resolve; });
  const host = createHost({ onWrite: () => deferred });
  host.root.emit('input', host.element(host.root, 'input', { smartCell: 'name', row: '1' }, '提交中'));
  const pending = host.editor.flush();
  assert.equal(host.editor.isBusy(), true);
  assert.throws(() => host.editor.update({ tableId: 'other' }), /未提交输入/);
  host.editor.destroy();
  const second = mountSmartTableEditor(host.container, { workbook: fixture(), tableId: 'tasks', editable: false });
  const secondRoot = host.container.children[0], before = secondRoot.innerHTML;
  resolveWrite(fixture()); await pending;
  assert.equal(secondRoot.innerHTML, before);
  assert.equal(host.root.listeners.size, 0);
  assert.equal(host.container.children[0], secondRoot);
  second.destroy();
});

test('invalid typed drafts remain dirty and do not invoke writes', async t => {
  let writes = 0;
  const host = createHost({ onWrite: () => { writes++; return fixture(); } });
  t.after(() => host.editor.destroy());
  host.root.emit('input', host.element(host.root, 'input', { smartCell: 'amount', row: '1' }, '不是数值'));
  await assert.rejects(host.editor.flush(), /有限数值/);
  assert.equal(host.editor.isDirty(), true);
  assert.equal(writes, 0);
  assert.match(host.root.innerHTML, /不是数值/);
});

test('an ignored native write cannot be reported as applied or discard the input', async t => {
  const host = createHost({ onWrite: async () => fixture() });
  t.after(() => host.editor.destroy());
  host.root.emit('input', host.element(host.root, 'input', { smartCell: 'name', row: '1' }, '没有成功写入'));
  await assert.rejects(host.editor.flush(), /未应用这次修改/);
  assert.equal(host.editor.isDirty(), true);
  assert.match(host.root.innerHTML, /没有成功写入/);
});

test('two drafts in the same row advance only after their own acknowledged writes', async t => {
  let workbook = fixture(), edits = [];
  const host = createHost({ onWrite: async edit => { edits.push(edit); workbook = applyEdit(workbook, edit); return workbook; } });
  t.after(() => host.editor.destroy());
  host.root.emit('input', host.element(host.root, 'input', { smartCell: 'name', row: '1' }, '更新名称'));
  host.root.emit('input', host.element(host.root, 'input', { smartCell: 'amount', row: '1' }, '7'));
  const result = await host.editor.flush();
  assert.deepEqual(edits.map(edit => edit.range), ['A2', 'B2']);
  assert.equal(result.sheets[0].cells.A2.value, '更新名称');
  assert.equal(result.sheets[0].cells.B2.value, 7);
  assert.equal(host.editor.isDirty(), false);
});

test('a returned workbook from view option changes is preserved in a later schema commit', async t => {
  let received;
  const host = createHost({
    onOptionsChange: async options => {
      const workbook = fixture(); workbook.extensions.views = [{ id: 'saved_board', type: options.type, title: '已保存的看板', source: { sheetId: 'sheet1', range: 'A1:C4' }, options: { smartTableId: 'tasks', groupFieldId: 'status' } }];
      return workbook;
    },
    onChange: async next => { received = next; return next; },
  });
  t.after(() => host.editor.destroy());
  await host.root.emit('click', host.element(host.root, 'button', { smartView: 'kanban' }));
  await host.root.emit('click', host.element(host.root, 'button', { smartAction: 'schema' }));
  host.root.emit('input', host.element(host.root, 'input', { schema: 'title' }, '已修改字段设置'));
  assert.equal(host.editor.isDirty(), true);
  const form = host.element(host.root, 'form', { smartSchema: '' });
  host.root.emit('submit', form);
  await host.editor.flush();
  assert.equal(received.extensions.views[0].title, '已保存的看板');
  assert.equal(received.extensions.smartTables[0].title, '已修改字段设置');
  assert.equal(host.editor.isDirty(), false);
});

test('read-only editor offers inspection without writable field controls', t => {
  const host = createHost({ editable: false, onWrite: () => { throw new Error('不可触发'); } });
  t.after(() => host.editor.destroy());
  assert.match(host.root.innerHTML, /只读/);
  assert.doesNotMatch(host.root.innerHTML, /data-smart-cell=|data-smart-action="add-record"|draggable="true"/);
  assert.match(host.root.innerHTML, /data-smart-view="kanban"/);
});

test('editor snapshots retain temporary formula preview results only in memory', t => {
  const workbook = fixture(); workbook.sheets[0].cells.B2 = { value: null, formula: '=SPECIAL()' };
  setSpreadsheetPreviewResults(workbook, { sheet1: { B2: { value: 1742, calculationState: 'calculated' } } });
  const host = createHost({ workbook, editable: false }); t.after(() => host.editor.destroy());
  assert.match(host.root.innerHTML, /1742/);
  assert.equal(workbook.sheets[0].cells.B2.cachedValue, undefined);
});

test('adding a record awaits a guarded append callback and opens the new empty row', async t => {
  const workbook = updateSmartTable(fixture(), 'tasks', { source: { sheetId: 'sheet1', range: 'A1:C2' } });
  let plan;
  const host = createHost({ workbook, onWrite: async edit => applyEdit(workbook, edit), onAppendRecord: async requested => { plan = requested; return updateSmartTable(workbook, 'tasks', { source: requested.source }); } });
  t.after(() => host.editor.destroy());
  await host.root.emit('click', host.element(host.root, 'button', { smartAction: 'add-record' }));
  assert.equal(plan.row, 2); assert.equal(plan.source.range, 'A1:C3');
  assert.match(host.root.innerHTML, /smart-record-detail-heading"><h3>第 3 行/);
  assert.equal(host.editor.isBusy(), false);
});

test('append UI refuses an occupied next row without invoking its mutation callback', async t => {
  const workbook = updateSmartTable(fixture(), 'tasks', { source: { sheetId: 'sheet1', range: 'A1:C2' } });
  workbook.sheets[0].cells.A3 = { value: '原有其他内容' }; let calls = 0;
  const host = createHost({ workbook, onWrite: async () => workbook, onAppendRecord: async () => { calls++; return workbook; } }); t.after(() => host.editor.destroy());
  await host.root.emit('click', host.element(host.root, 'button', { smartAction: 'add-record' }));
  host.editor.update({}); // Event host has no live text node; expose stored status in its HTML snapshot.
  assert.equal(calls, 0); assert.match(host.root.innerHTML, /下一行含有内容/);
});

test('permission loss leaves copyable drafts and allows an explicit discard without a write', async t => {
  let writes = 0;
  const host = createHost({ onWrite: async () => { writes++; return fixture(); }, onChange: async next => next }); t.after(() => host.editor.destroy());
  const input = host.element(host.root, 'textarea', { smartCell: 'name', row: '1' }, '需复制的草稿\n第二行');
  host.root.emit('input', input); host.root.emit('keydown', input, { key: 'Escape', isComposing: true });
  assert.equal(host.editor.isDirty(), true, 'IME escape must not discard text');
  host.editor.update({ editable: false });
  assert.match(host.root.innerHTML, /需复制的草稿\n第二行/); assert.match(host.root.innerHTML, /<textarea readonly/);
  await host.root.emit('click', host.element(host.root, 'button', { smartAction: 'discard-drafts' }));
  await host.editor.flush(); assert.equal(writes, 0); assert.equal(host.editor.isDirty(), false);
});

test('a schema draft can be cancelled after write permission is revoked', async t => {
  const host = createHost({ onChange: async next => next }); t.after(() => host.editor.destroy());
  await host.root.emit('click', host.element(host.root, 'button', { smartAction: 'schema' }));
  host.root.emit('input', host.element(host.root, 'input', { schema: 'title' }, '暂存标题'));
  host.editor.update({ editable: false });
  assert.match(host.root.innerHTML, /data-smart-action="cancel-schema">取消/);
  await host.root.emit('click', host.element(host.root, 'button', { smartAction: 'cancel-schema' }));
  assert.equal(host.editor.isDirty(), false);
});
