import test from 'node:test';
import assert from 'node:assert/strict';
import { applySmartDocumentOperations as apply, normalizeSmartDocument } from '../public/core/smart-document.js';
import { createSmartEditorSession } from '../public/smart-document-editor-state.js';

function fixture(allowAddOptions = true) {
  return normalizeSmartDocument({ version: 1, activeTableId: 'tasks', tables: [{
    id: 'tasks', title: '待办', fields: [
      { id: 'name', title: '任务', type: 'text', required: true },
      { id: 'status', title: '状态', type: 'select', options: ['待办', '完成'], allowAddOptions },
      { id: 'tags', title: '标签', type: 'multiSelect', options: ['甲', '乙', '丙'], allowAddOptions },
    ],
    records: [
      { id: 'a', values: { name: '第一条', status: '待办', tags: ['乙', '甲'] } },
      { id: 'b', values: { name: '第二条', status: '完成', tags: ['乙'] } },
    ],
    views: [{ id: 'grid', title: '网格', type: 'grid', options: {} }],
  }] });
}

const addChoice = (fieldId, option, values) => ({
  type: 'record:addChoice', tableId: 'tasks', recordId: 'a', fieldId, option,
  ...(values === undefined ? {} : { values }),
});

test('adding a choice assigns only the designated record and preserves multi-choice order', () => {
  const original = fixture();
  const result = apply(original, [addChoice('status', '阻塞'), addChoice('tags', '丁')]);
  const table = result.tables[0];
  assert.deepEqual(table.fields[1].options, ['待办', '完成', '阻塞']);
  assert.deepEqual(table.fields[2].options, ['甲', '乙', '丙', '丁']);
  assert.deepEqual(table.records[0].values, { name: '第一条', status: '阻塞', tags: ['乙', '甲', '丁'] });
  assert.deepEqual(table.records[1], original.tables[0].records[1]);
  assert.deepEqual(original.tables[0].fields[2].options, ['甲', '乙', '丙']);
});

test('in-cell additions reject disabled fields, existing labels, invalid selections and over-limit options atomically', () => {
  const disabled = fixture(false), original = fixture();
  assert.throws(() => apply(disabled, [addChoice('status', '阻塞')]), /允许填写时添加/);
  const omitted = structuredClone(original);
  delete omitted.tables[0].fields[1].allowAddOptions;
  assert.throws(() => apply(omitted, [addChoice('status', '阻塞')]), /允许填写时添加/);
  assert.throws(() => apply(original, [addChoice('status', '阻塞'), addChoice('tags', '乙')]), /已存在/);
  assert.throws(() => apply(original, [addChoice('tags', '丁', { tags: ['未知'] })]), /已定义/);
  assert.throws(() => apply(original, [addChoice('tags', ' ')]), /非空/);
  assert.throws(() => apply(original, [addChoice('tags', '文'.repeat(257))]), /256/);
  const full = structuredClone(original);
  full.tables[0].fields[2].options.push(...Array.from({ length: 997 }, (_, index) => `标签 ${index}`));
  assert.throws(() => apply(full, [addChoice('tags', '丁')]), /1000/);
  assert.deepEqual(original.tables[0].records[0].values, { name: '第一条', status: '待办', tags: ['乙', '甲'] });
  assert.deepEqual(original.tables[0].fields[1].options, ['待办', '完成']);
});

test('the editor commits a choice and pending input together without reviving a stale value', async () => {
  const initial = fixture();
  const state = createSmartEditorSession({ document: initial });
  state.stage('tasks', 'a', 'tags', ['丙']);
  state.stage('tasks', 'b', 'name', '');
  assert.throws(() => state.addChoice('tasks', 'a', 'tags', '丁', ['丙']), /必填/);
  assert.deepEqual(state.getDocument(), initial);
  assert.equal(state.pending().length, 2);
  state.stage('tasks', 'b', 'name', '修改');
  state.addChoice('tasks', 'a', 'tags', '丁', ['丙']);
  await state.flush();
  const table = state.getDocument().tables[0];
  assert.deepEqual(table.records[0].values.tags, ['丙', '丁']);
  assert.equal(table.records[1].values.name, '修改');
  assert.equal(state.pending().length, 0);
  assert.equal(state.undo(), true);
  assert.deepEqual(state.getDocument(), initial);
  state.setEditable(false);
  assert.throws(() => state.addChoice('tasks', 'a', 'tags', '戊', ['乙']), /只读/);
});
