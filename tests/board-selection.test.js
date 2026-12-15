import test from 'node:test';
import assert from 'node:assert/strict';
import {assignFrames, duplicateElements, moveElements, snapMove} from '../public/board/board-selection.js';
import {normalizeVisualBoard} from '../public/core/visual-board.js';

const frame = {kind: 'frame', id: 'frame', x: 0, y: 0, w: 600, h: 480, title: ''};
const inner = {...frame, id: 'inner', x: 30, y: 40, w: 320, h: 180, parentId: 'frame'};
const note = {kind: 'note', id: 'note', x: 30, y: 40, w: 160, h: 100, text: '便签', parentId: 'inner'};
const ink = {kind: 'stroke', id: 'ink', points: [[40, 50], [140, 55, 0.8]], width: 4, color: '#123456', parentId: 'frame'};
const link = {kind: 'edge', id: 'link', from: 'note', to: 'ink'};
const outside = {kind: 'note', id: 'outside', x: -180, y: 0, w: 100, h: 100, text: ''};
const external = {...link, id: 'external', to: 'outside'};
const originals = [link, inner, ink, external, note, frame, outside];
const ids = (...values) => new Set(values);
const freshIds = () => { let n = 0; return () => 'copy' + n++; };
const validate = elements => assert.deepEqual(normalizeVisualBoard({version: 1, elements}).elements, elements);

test('moves nested children once while preserving link endpoints and ink pressure', () => {
  const before = structuredClone(originals);
  const result = moveElements(originals, ids('frame', 'note', 'ink'), 20, -30);
  assert.deepEqual(result, [link, {...inner, x: 50, y: 10}, {...ink, points: [[60, 20], [160, 25, 0.8]]},
    external, {...note, x: 50, y: 10}, {...frame, x: 20, y: -30}, outside]);
  assert.equal(result[0], link);
  assert.equal(result[6], outside);
  assert.deepEqual(originals, before);
  validate(result);
});

test('delta is constrained by the most extreme coordinate in each axis without distorting the group', () => {
  const selected = ids('frame');
  const result = moveElements(originals, selected, 120000, -120000);
  assert.equal(result[5].x, 99860);
  assert.equal(result[5].y, -100000);
  assert.deepEqual(result[2].points, [[99900, -99950], [100000, -99945, 0.8]]);
  assert.equal(moveElements(result, selected, 100, -10), result);
  assert.equal(moveElements(originals, selected, 0, 0), originals);
  assert.equal(moveElements(originals, ids('link'), 40, 12), originals);
  validate(result);
  const fractional = [{...outside, x: -42000.004, y: 42000.004}];
  validate(moveElements(fractional, ids('outside'), 200000, -200000));
});

test('assigns only explicit notes and ink to the smallest fully enclosing frame, accounting for ink width', () => {
  const nearby = {...ink, points: [[30, 40]], parentId: 'inner'};
  const elements = [frame, inner, {...note, parentId: 'frame'}, nearby, {...outside, parentId: 'frame'}];
  const result = assignFrames(elements, ids('note', 'ink', 'frame', 'inner'));
  assert.equal(result[0], frame);
  assert.equal(result[1], inner);
  assert.equal(result[2].parentId, 'inner');
  assert.equal(result[3].parentId, 'frame');
  assert.equal(result[4], elements[4]);
  const detached = assignFrames(result, ids('outside'));
  assert.equal(Object.hasOwn(detached[4], 'parentId'), false);
  assert.equal(assignFrames(detached, ids('outside', 'note', 'ink')), detached);
  validate(detached);
});

test('duplicating a frame includes descendants and internal links, retaining the explicit selection and source order', () => {
  const before = structuredClone(originals);
  const result = duplicateElements(originals, ids('frame', 'note', 'external'), freshIds());
  const extras = result.elements.slice(originals.length);
  assert.deepEqual(extras.map(item => item.kind), ['edge', 'frame', 'stroke', 'note', 'frame']);
  const [arrow, child, stroke, copy, parent] = extras;
  assert.equal(child.parentId, parent.id);
  assert.equal(stroke.parentId, parent.id);
  assert.equal(copy.parentId, child.id);
  assert.equal(arrow.from, copy.id);
  assert.equal(arrow.to, stroke.id);
  assert.equal(copy.x, note.x + 24);
  assert.deepEqual(stroke.points, [[64, 74], [164, 79, 0.8]]);
  assert.deepEqual(result.ids, ids(parent.id, copy.id));
  assert.deepEqual(originals, before);
  validate(result.elements);
});

test('a duplicated child keeps its external parent and an independent edge alone is a no-op', () => {
  const result = duplicateElements(originals, ids('note'), freshIds(), -10);
  assert.deepEqual(result.elements.at(-1), {...note, id: 'copy0', x: 20, y: 30});
  const skipped = duplicateElements(originals, ids('link'), freshIds());
  assert.equal(skipped.elements, originals);
  assert.equal(skipped.ids.size, 0);
  validate(result.elements);
});

test('alignment targets like elements, stays screen-sized and does not drift on an unmoved axis', () => {
  const item = {kind: 'media', x: 0, y: 0, w: 80, h: 50};
  const other = {...item, x: 100, y: 2};
  const elements = [item, other, {...item, x: 97, kind: 'note'}];
  const result = snapMove(item, elements, 97, 0, 1);
  assert.equal(result.dx, 100);
  assert.equal(result.dy, 0);
  assert.deepEqual(result.guides, [{axis:'x', line:100, from:0, to:52}]);
  assert.equal(snapMove(item, elements, 97, 0, 2).dx, 97);
  assert.equal(snapMove(item, elements, 80, 0, .01).dx, 80);
});
