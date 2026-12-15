import test from 'node:test';
import assert from 'node:assert/strict';
import {boxOf, boundsOf, edgePath, hitTest, removeElements, strokeWidthAt} from '../public/board/board-geometry.js';
import {normalizeVisualBoard} from '../public/core/visual-board.js';

const note = (id, x, y) => ({kind: 'note', id, x, y, w: 160, h: 100, text: ''});
const frame = {kind: 'frame', id: 'f', x: -20, y: -20, w: 600, h: 260, title: ''};
const ink = {kind: 'stroke', id: 's', points: [[-8, 0], [0, 40], [60, 40]], width: 4, color: '#112233'};
const dot = {...ink, id: 'dot', points: [[-10, 20]]};
const left = note('l', 0, 0), right = note('r', 400, 0);
const edge = {kind: 'edge', id: 'e', from: 'l', to: 'r'};
const mapOf = (...items) => new Map(items.map(item => [item.id, item]));
const middle = ({start, control, end}) => ({
  x: (start.x + 2 * control.x + end.x) / 4, y: (start.y + 2 * control.y + end.y) / 4,
});

test('bounds include ink caps, pressure changes and dots, and ignore edges', () => {
  assert.equal(boxOf(edge), null);
  assert.equal(boundsOf([]), null);
  assert.equal(boundsOf([edge]), null);
  assert.deepEqual(boxOf(dot), {x: -12, y: 18, w: 4, h: 4});
  assert.deepEqual(boxOf(ink), {x: -10, y: -2, w: 72, h: 44});
  assert.deepEqual(boundsOf([right, edge, ink, dot]), {x: -12, y: -2, w: 572, h: 102});
  const pressure = {...ink, points: [[10, 0], [100, 10, 5], [110, 10, 0.5]]};
  assert.equal(strokeWidthAt(pressure, 1), 8);
  assert.deepEqual(boxOf(pressure), {x: 6, y: -4, w: 106, h: 18});
});

test('connectors terminate outside both elements in all directions, including stroke endpoints', () => {
  const horizontal = edgePath(edge, mapOf(left, right));
  assert.deepEqual(horizontal.start, {x: 163, y: 50});
  assert.deepEqual(horizontal.end, {x: 397, y: 50});
  assert.ok(horizontal.control.y > 50);
  const vertical = edgePath(edge, mapOf(left, note('r', 0, -300)));
  assert.equal(vertical.start.y, -3);
  assert.equal(vertical.end.y, -197);
  const diagonal = edgePath(edge, mapOf(left, note('r', -200, 300)));
  assert.ok(diagonal.start.y > 100 && diagonal.end.y < 300);
  const toInk = edgePath({...edge, to: 's'}, mapOf(note('l', -300, 0), ink));
  assert.ok(toInk.end.x < boxOf(ink).x);
  assert.equal(edgePath(edge, mapOf(left)), null);
  assert.equal(edgePath({...edge, to: 'e'}, mapOf(left, edge)), null);
});

test('touching and coincident cards retain a selectable path, nested frames connect inside', () => {
  for (const [x, y] of [[160, 0], [0, 95], [0, 0]]) {
    const other = note('r', x, y);
    const path = edgePath(edge, mapOf(left, other));
    assert.notDeepEqual(path.start, path.end);
    assert.equal(hitTest([left, other, edge], middle(path), 4), edge);
  }
  const out = edgePath({...edge, from: 'f', to: 'l'}, mapOf(frame, left));
  const back = edgePath({...edge, to: 'f'}, mapOf(frame, left));
  assert.deepEqual(out, {start: back.end, control: back.control, end: back.start});
  assert.ok(out.start.x < frame.x + frame.w && out.end.x > left.x + left.w);
});

test('a diagonal connector approaches a long narrow card from its outside face', () => {
  const source = {...left, w: 460, h: 780};
  const target = {...right, x: 353, y: -784, w: 70, h: 687};
  const path = edgePath(edge, mapOf(source, target));
  assert.equal(path.end.x, target.x - 3);
  assert.ok(path.control.x <= path.end.x);
  assert.ok(path.control.y <= path.start.y);
});

test('hit testing follows painter order and tests the actual curved path', () => {
  const upper = note('n', 0, 0);
  const all = [ink, left, upper, edge, right, frame];
  assert.equal(hitTest(all, {x: 25, y: 40}, 1), ink);
  assert.equal(hitTest(all, {x: 25, y: 40}, 1, {nodesOnly: true}), upper);
  assert.equal(hitTest(all, {x: 25, y: 85}, 1), upper);
  const midpoint = middle(edgePath(edge, mapOf(left, right)));
  assert.equal(hitTest(all, midpoint, 4), edge);
  assert.equal(hitTest(all, midpoint, 1, {nodesOnly: true}), frame);
  assert.equal(hitTest(all, {x: midpoint.x, y: 50}, 1), frame);
  assert.equal(hitTest(all, {x: -100, y: -100}, 1), null);
});

test('stroke distance tolerances scale with zoom and include zero-length segments', () => {
  for (const stroke of [dot, {...dot, points: [...dot.points, ...dot.points]}]) {
    assert.equal(hitTest([stroke], {x: -5, y: 20}, 1), stroke);
    assert.equal(hitTest([stroke], {x: -5, y: 20}, 4), null);
    assert.equal(hitTest([stroke], {x: -10, y: 20}, 1, {nodesOnly: true}), null);
  }
  assert.equal(hitTest([ink], {x: 30, y: 15}, 1), null);
  assert.equal(hitTest([ink], {x: -4, y: 20}, 1), ink);
});

test('deletion detaches surviving children and removes dependent edges transitively without mutation', () => {
  const chain = {...edge, id: 'chain', from: 'e'};
  const cycle = {...edge, id: 'loop', from: 'loop', to: 'chain'};
  const elements = [cycle, chain, edge, {...left, parentId: 'f'}, right, frame, {...ink, parentId: 'f'}];
  const original = structuredClone(elements);
  const selected = new Set(['f', 'r']);
  const remaining = removeElements(elements, selected);
  assert.deepEqual(remaining, [left, ink]);
  assert.deepEqual(normalizeVisualBoard({version: 1, elements: remaining}).elements, remaining);
  assert.deepEqual(elements, original);
  assert.deepEqual([...selected], ['f', 'r']);
  assert.deepEqual(removeElements([edge, left, right], new Set(['e'])), [left, right]);
});
