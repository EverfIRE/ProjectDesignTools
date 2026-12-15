import test from 'node:test';
import assert from 'node:assert/strict';
import {createBoardSave} from '../public/board/board-save.js';

const board = text => ({version: 1, elements: text
  ? [{id: 'n1', kind: 'note', x: 0, y: 0, w: 120, h: 80, text}] : []});

function setup(t, persist, delay = 600, onState) {
  const resource = {id: 'r', board: board()};
  const session = {writable: true, isShared: true, status: 'synced', pending: [],
    authoritative: {resources: [structuredClone(resource)]}};
  const messages = [], updates = [];
  const controls = createBoardSave({session, resourceId: resource.id, initialBoard: resource.board, delay, onState,
    live() {
      if (session.changed) throw new Error('白板页面或资料引用已改变');
      return {resource};
    },
    persist([op]) {
      assert.equal(op.kind, 'resource:update');
      assert.equal(op.resourceId, resource.id);
      assert.deepEqual(op.expected.board, resource.board);
      updates.push(op.patch.board);
      if (persist) return persist(op.patch.board);
      resource.board = op.patch.board;
      return {status: 'saved'};
    },
    onMessage(text, error) { messages.push({text, error}); },
  });
  t.after(controls.destroy);
  return {controls, resource, session, messages, updates};
}

test('board skips unchanged drafts and adopts remote contents only when clean', async t => {
  const {controls, resource, updates} = setup(t);
  controls.change(board('草稿'));
  assert.ok(controls.isDirty());
  controls.change(board());
  assert.ok(!controls.isDirty());
  await controls.save();
  assert.deepEqual(updates, []);
  resource.board = board('新内容');
  const adopted = controls.refresh();
  assert.deepEqual(adopted, resource.board);
  assert.notEqual(adopted, resource.board);
  assert.equal(controls.refresh(), null);
  controls.change({...adopted, extra: 123});
  await controls.save();
  assert.deepEqual(updates, []);
  assert.ok(!controls.isDirty());
});

test('board debounces completed gestures, then automatically saves newer edits after acknowledgement', async t => {
  const first = Promise.withResolvers(), second = Promise.withResolvers();
  const {controls, updates, resource} = setup(t, value => {
    resource.board = value;
    if (updates.length === 1) return first.promise;
    return {status: 'saved'};
  }, 5, () => { if (!controls.isDirty()) second.resolve(); });
  controls.change(board('一'));
  const saving = controls.save();
  controls.change(board('二'));
  controls.change(board('三'));
  assert.ok(controls.isBusy());
  assert.equal(controls.refresh(), null);
  first.resolve({status: 'saved'});
  await saving;
  assert.ok(!controls.isBusy() && controls.isDirty());
  await second.promise;
  assert.deepEqual(updates, [board('一'), board('三')]);
  assert.ok(!controls.isDirty());
});

test('manual flush during a write respects undo back to the original contents', async t => {
  const ack = Promise.withResolvers();
  const {controls, resource, updates} = setup(t, value => {
    resource.board = value;
    return ack.promise;
  });
  controls.change(board('先保存'));
  const first = controls.save();
  controls.change(board());
  const flush = controls.save();
  assert.ok(controls.isDirty());
  assert.equal(updates.length, 1);
  ack.resolve({status: 'saved'});
  await Promise.all([first, flush]);
  assert.deepEqual(updates, [board('先保存'), board()]);
  assert.ok(!controls.isBusy() && !controls.isDirty());
});

test('pending saves wait for actual confirmation before sending the next draft', async t => {
  const {controls, resource, session, messages, updates} = setup(t, value => {
    resource.board = value;
    if (updates.length === 1) return {status: 'pending', requestId: 'req'};
    return {status: 'saved'};
  });
  session.pending = [{opId: 'req'}];
  controls.change(board('排队'));
  await controls.save();
  assert.ok(controls.isBusy());
  assert.equal(messages.at(-1).error, false);
  controls.change(board('排队之后'));
  controls.refresh();
  await controls.save();
  assert.equal(updates.length, 1);
  session.authoritative.resources[0].board = resource.board;
  session.pending = [];
  assert.equal(controls.refresh(), null);
  assert.ok(!controls.isBusy() && controls.isDirty());
  await controls.save();
  assert.deepEqual(updates, [board('排队'), board('排队之后')]);
  assert.deepEqual(messages.at(-1), {text: '', error: false});
});

test('missing acknowledgement preserves the draft for manual retry', async t => {
  const {controls, messages, updates, resource} = setup(t, value => {
    if (updates.length === 1) return {status: 'pending', requestId: 'req'};
    resource.board = value;
    return {status: 'saved'};
  });
  controls.change(board('等待重试'));
  await controls.save();
  controls.refresh();
  assert.ok(controls.isDirty() && !controls.isBusy());
  assert.equal(messages.at(-1).error, true);
  await controls.save();
  assert.deepEqual(updates, [board('等待重试'), board('等待重试')]);
  assert.ok(!controls.isDirty());
});

test('failed local storage leaves an optimistic project value that can be retried', async t => {
  const {controls, session, resource, updates, messages} = setup(t, value => {
    resource.board = value;
    if (updates.length === 1) {
      session.status = 'local-unsaved';
      throw new Error('存储空间不足');
    }
    session.status = 'local';
    return {status: 'saved'};
  });
  session.isShared = false;
  controls.change(board('重试'));
  await assert.rejects(controls.save(), /存储空间不足/);
  assert.equal(controls.refresh(), null);
  assert.deepEqual(messages.at(-1), {text: '存储空间不足', error: true});
  await controls.save();
  assert.deepEqual(updates, [board('重试'), board('重试')]);
  assert.ok(!controls.isDirty());
  assert.deepEqual(messages.at(-1), {text: '', error: false});
});

test('a separate successful local project write can confirm a previously rejected board', async t => {
  const {controls, session, resource, updates} = setup(t, value => {
    resource.board = value;
    session.status = 'local-unsaved';
    throw new Error('本机未保存');
  });
  session.isShared = false;
  controls.change(board('本地内容'));
  await assert.rejects(controls.save(), /本机未保存/);
  session.authoritative.resources[0].board = resource.board;
  session.status = 'local';
  assert.equal(controls.refresh(), null);
  assert.ok(!controls.isDirty());
  assert.equal(updates.length, 1);
});

test('a late response after a page is rebound cannot acknowledge the wrong draft', async t => {
  const ack = Promise.withResolvers();
  const {controls, session, messages} = setup(t, () => ack.promise);
  controls.change(board('原始页面'));
  const saving = controls.save();
  session.changed = true;
  ack.resolve({status: 'saved'});
  await assert.rejects(saving, /引用已改变/);
  assert.equal(messages.at(-1).error, true);
  assert.ok(controls.isDirty() && !controls.isBusy());
});

test('remote changes, lost permission and stale references cannot overwrite draft or live board', async t => {
  const {controls, session, resource, updates, messages} = setup(t);
  controls.change(board('保留'));
  session.writable = false;
  await assert.rejects(controls.save(), /编辑权限/);
  session.writable = true;
  resource.board = board('其他成员的内容');
  assert.equal(controls.refresh(), null);
  assert.equal(messages.at(-1).error, true);
  await assert.rejects(controls.save(), /已被其他操作修改/);
  session.changed = true;
  await assert.rejects(controls.save(), /引用已改变/);
  assert.ok(controls.isDirty());
  assert.deepEqual(updates, []);
  assert.deepEqual(resource.board, board('其他成员的内容'));
});

test('destroy cancels autosave and ignores late responses', async t => {
  const ack = Promise.withResolvers();
  const {controls, messages, updates} = setup(t, () => ack.promise);
  controls.change(board('先提交'));
  const saving = controls.save();
  controls.change(board('新草稿'));
  controls.destroy();
  ack.resolve({status: 'saved'});
  await saving;
  assert.equal(updates.length, 1);
  assert.ok(!controls.isBusy() && !controls.isDirty());
  assert.deepEqual(messages, []);
  await assert.rejects(controls.save(), /已关闭/);
});
