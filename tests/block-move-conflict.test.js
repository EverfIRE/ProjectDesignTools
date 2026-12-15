import test from 'node:test';
import assert from 'node:assert/strict';
import { applyOperations, validateProject } from '../public/core/operations.js';
import { createPage, createBlock } from '../public/core/wiki.js';

function project() {
  return validateProject({ id: 'P_drag', name: '拖动测试', revision: 0, createdAt: '2026-11-05T00:00:00Z', updatedAt: '2026-11-05T00:00:00Z', documents: [{ id: 'doc', name: '图表', mode: 'graph', source: '', graph: { direction: 'LR', nodes: [], edges: [], groups: [] } }], pages: [
    createPage('排布', { id: 'page', blocks: [createBlock('markdown', { id: 'a', content: '第一段', span: 6 }), createBlock('markdown', { id: 'b', content: '第二段', span: 6 }), createBlock('image', { id: 'c', span: 12 })] }),
  ] });
}
const expectedLayout = [{ id: 'a', span: 6 }, { id: 'b', span: 6 }, { id: 'c', span: 12 }];
const move = () => ({ kind: 'block:move', pageId: 'page', id: 'c', beforeId: 'b', expectedLayout });

test('server rejects a stale block drag after another user reordered the same-width blocks', () => {
  const changed = applyOperations(project(), [{ kind: 'block:move', pageId: 'page', id: 'b', beforeId: 'a' }]);
  const before = structuredClone(changed);
  assert.throws(() => applyOperations(changed, [move()]), /排布已变化/);
  assert.deepEqual(changed, before);
});

test('server checks the full layout before applying an atomic move and column resizing batch', () => {
  const source = project();
  const changed = applyOperations(source, [{ kind: 'block:update', pageId: 'page', id: 'a', patch: { span: 12 } }]);
  assert.throws(() => applyOperations(changed, [move()]), /排布已变化/);
  const result = applyOperations(source, [move(), ...['a', 'b', 'c'].map(id => ({ kind: 'block:update', pageId: 'page', id, patch: { span: 4 }, expected: { span: id === 'c' ? 12 : 6 } }))]);
  assert.deepEqual(result.pages[0].blocks.map(b => [b.id, b.span]), [['a', 4], ['c', 4], ['b', 4]]);
  assert.equal(result.pages[0].blocks[0].content, '第一段');
  assert.deepEqual(source.pages[0].blocks.map(b => [b.id, b.span]), [['a', 6], ['b', 6], ['c', 12]]);
});

test('invalid layout preconditions cannot be treated as absent', () => {
  for (const value of [null, {}, [], [{ id: 'a', span: 5 }]]) {
    assert.throws(() => applyOperations(project(), [{ ...move(), expectedLayout: value }]));
  }
});
