import test from 'node:test';
import assert from 'node:assert/strict';
import { GraphCanvas } from '../public/canvas.js';
import { Element, installCanvasDOM } from './helpers/canvas-dom.js';

const model = () => ({ direction: 'LR', nodes: [
  { id: 'A', label: 'A', x: 0, y: 0, width: 160, height: 64, shape: 'rect', color: 'mint' },
  { id: 'B', label: 'B', x: 400, y: 200, width: 160, height: 64, shape: 'rect', color: 'blue' },
], edges: [{ id: 'AB', source: 'A', target: 'B', sourcePort: 'right', targetPort: 'top', label: 'AB', style: 'solid', direction: 'forward' }], groups: [] });
function harness(t, graph = model()) {
  const env = installCanvasDOM(); t.after(() => env.restore());
  const minimap = new Element('svg', env.doc);
  const canvas = new GraphCanvas(new Element('div', env.doc), { minimap, interactive: false });
  canvas.setGraph(graph, 'first');
  return { ...env, canvas, minimap };
}

test('panning and zooming reuse minimap geometry while immediately updating its viewport', t => {
  const h = harness(t), scene = h.minimap.children[0], viewport = h.minimap.children[1];
  const width = Number(viewport.getAttribute('width'));
  h.canvas.zoom(2);
  assert.equal(h.minimap.children[0], scene, 'viewport-only updates must retain minimap node/edge elements');
  assert.equal(h.minimap.children[1], viewport);
  assert.ok(Number(viewport.getAttribute('width')) < width, 'the visible world shrinks when zooming in');
  h.resetMetrics();
  h.canvas.wheel({ preventDefault() {}, deltaX: 23, deltaY: 19 });
  assert.equal(h.minimap.children[0], scene);
  assert.equal(h.metrics.created, 0, 'panning an unselected graph creates no SVG geometry');
});

test('minimap geometry follows moved nodes and graph replacement without leaking another document', t => {
  const h = harness(t);
  h.canvas.graph.nodes[0].x = 80; h.canvas.redrawPositions();
  assert.equal(h.minimap.children[0].querySelector('rect').getAttribute('x'), '80');
  assert.equal(h.minimap.children[0].querySelector('line').getAttribute('x1'), '160');
  const changed = model(); changed.nodes.splice(1, 1); changed.nodes[0].x = -240; changed.edges = [];
  h.canvas.setGraph(changed, 'second');
  assert.equal(h.minimap.children[0].querySelectorAll('rect').length, 1);
  assert.equal(h.minimap.children[0].querySelector('line'), null);
  assert.equal(h.minimap.children[0].querySelector('rect').getAttribute('x'), '-240');
  h.canvas.setGraph({ direction: 'LR', nodes: [], edges: [], groups: [] }, 'empty');
  h.canvas.zoom(.8);
  assert.equal(h.minimap.children[0].children.length, 0);
});

test('rendering many connections has bounded lookup work and keeps parallel explicit-port geometry', t => {
  const count = 200, graph = model();
  graph.nodes = Array.from({ length: count }, (_, i) => ({ ...graph.nodes[0], id: `n${i}`, x: i * 10 }));
  graph.edges = Array.from({ length: count * 3 }, (_, i) => ({ ...graph.edges[0], id: `e${i}`, source: `n${i % count}`, target: `n${(i + 17) % count}` }));
  const h = harness(t), nativeFind = Array.prototype.find;
  let comparisons = 0;
  try {
    Array.prototype.find = function(predicate, thisArg) {
      return nativeFind.call(this, (value, index, array) => { comparisons++; return predicate.call(thisArg, value, index, array); });
    };
    h.canvas.setGraph(graph, 'large'); h.canvas.select([], 'e0'); h.canvas.redrawPositions();
  } finally { Array.prototype.find = nativeFind; }
  assert.ok(comparisons < 20 * (graph.nodes.length + graph.edges.length), `lookup comparisons should scale with content, received ${comparisons}`);
  const first = h.canvas.edgeElements.get('e0').path.getAttribute('d');
  const parallel = h.canvas.edgeElements.get('e200').path.getAttribute('d');
  assert.match(first, /^M 160 32 C /); assert.match(first, / 250 0$/);
  assert.notEqual(first, parallel, 'parallel edges retain distinct curves after indexing');
  assert.equal(h.canvas.nodeElements.size, count); assert.equal(h.canvas.edgeElements.size, count * 3);
});
