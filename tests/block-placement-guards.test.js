import test from 'node:test';
import assert from 'node:assert/strict';
import {createBlock, createPage} from '../public/core/wiki.js';
import {applyOperations} from '../public/core/operations.js';

function project(spans = [6, 12, 12]) {
  const now = '2026-11-05T00:00:00.000Z';
  return {id: 'PROJECT', name: '排布并发测试', revision: 0, createdAt: now, updatedAt: now,
    documents: [{id: 'doc', name: '图表', mode: 'graph', source: '', graph: {direction: 'LR', nodes: [], edges: [], groups: []}}],
    pages: [createPage('页面', {id: 'page', blocks: spans.map((span, i) => createBlock('markdown', {id: `block_${i}`, span, content: `正文${i}`}))})]};
}
const layout = p => p.pages[0].blocks.map(({id, span}) => ({id, span}));
const guardedAdd = p => ({kind: 'block:add', pageId: 'page', afterId: 'block_1', block: createBlock('markdown', {id: 'new_block', span: 6}), expectedLayout: layout(p)});

test('guarded block:add rejects concurrent order, insertion, removal and untouched-width changes atomically', () => {
  const original = project(), add = guardedAdd(original);
  for (const change of [
    p => { [p.pages[0].blocks[1], p.pages[0].blocks[2]] = [p.pages[0].blocks[2], p.pages[0].blocks[1]]; },
    p => p.pages[0].blocks.push(createBlock('markdown', {id: 'remote_block'})),
    p => p.pages[0].blocks.splice(2, 1),
    p => { p.pages[0].blocks[2].span = 6; },
  ]) {
    const remote = structuredClone(original); change(remote); const before = structuredClone(remote);
    assert.throws(() => applyOperations(remote, [add,
      {kind: 'block:update', pageId: 'page', id: 'block_0', patch: {span: 12}, expected: {span: 6}},
      {kind: 'block:update', pageId: 'page', id: 'block_1', patch: {span: 6}, expected: {span: 12}},
    ]), /排布已变化/);
    assert.deepEqual(remote, before, 'rejected insertion does not partially add or resize blocks');
  }
});

test('guarded insertion checks the original layout before add and keeps concurrent authored content', () => {
  const p = project(), add = guardedAdd(p); p.pages[0].blocks[0].content = '远端刚修改的正文';
  const saved = applyOperations(p, [add,
    {kind: 'block:update', pageId: 'page', id: 'block_0', patch: {span: 12}, expected: {span: 6}},
    {kind: 'block:update', pageId: 'page', id: 'block_1', patch: {span: 6}, expected: {span: 12}},
  ]);
  assert.deepEqual(layout(saved), [{id: 'block_0', span: 12}, {id: 'block_1', span: 6}, {id: 'new_block', span: 6}, {id: 'block_2', span: 12}]);
  assert.equal(saved.pages[0].blocks[0].content, '远端刚修改的正文');
  assert.equal(p.pages[0].blocks.length, 3);
});

test('empty-page insertion and older unguarded block:add remain compatible', () => {
  const empty = project([]), saved = applyOperations(empty, [{...guardedAdd(empty), afterId: null}]);
  assert.deepEqual(layout(saved), [{id: 'new_block', span: 6}]);
  const p = project(), add = guardedAdd(p); delete add.expectedLayout;
  p.pages[0].blocks.reverse();
  assert.equal(applyOperations(p, [add]).pages[0].blocks.length, 4);
});

test('invalid explicit layout guards fail without changing the project', () => {
  const p = project(), before = structuredClone(p);
  for (const expectedLayout of [null, {}, [{id: 'block_0', span: 5}], [{id: '../bad', span: 6}]]) {
    assert.throws(() => applyOperations(p, [{...guardedAdd(p), expectedLayout}]));
    assert.deepEqual(p, before);
  }
});

test('guarded block:move retains its full-layout protection after the shared guard refactor', () => {
  const p = project(), expectedLayout = layout(p), remote = structuredClone(p);
  remote.pages[0].blocks[0].span = 4;
  assert.throws(() => applyOperations(remote, [{kind: 'block:move', pageId: 'page', id: 'block_2', beforeId: 'block_1', expectedLayout}]), /排布已变化/);
  const saved = applyOperations(p, [{kind: 'block:move', pageId: 'page', id: 'block_2', beforeId: 'block_1', expectedLayout}]);
  assert.deepEqual(saved.pages[0].blocks.map(block => block.id), ['block_0', 'block_2', 'block_1']);
});
