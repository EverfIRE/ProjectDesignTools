import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMindmapText } from '../public/core/mindmap.js';
import { GraphCanvas, edgeGeometry } from '../public/canvas.js';
import { Element, installCanvasDOM } from './helpers/canvas-dom.js';

const topic = (id, children = [], extra = {}) => ({ id, title: id, ...(children.length ? { children: { attached: children } } : {}), ...extra });
const parse = rootTopic => parseMindmapText(JSON.stringify([{ title: 'Routing', rootTopic }]), { format: 'xmind-json' }).documents[0].graph;
function points(d) {
  const tokens = d.match(/[MLQC]|-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/gi) || [], result = []; let i = 0, current;
  const point = () => ({ x: Number(tokens[i++]), y: Number(tokens[i++]) });
  while (i < tokens.length) {
    const command = tokens[i++], start = current;
    if (command === 'M') { current = point(); result.push(current); continue; }
    if (command === 'L') { current = point(); for (let j = 1; j <= 100; j++) { const t = j / 100; result.push({ x: start.x + (current.x - start.x) * t, y: start.y + (current.y - start.y) * t }); } continue; }
    const c1 = point(), c2 = command === 'C' ? point() : null; current = point();
    for (let j = 1; j <= 150; j++) {
      const t = j / 150, s = 1 - t;
      result.push(command === 'C' ? { x: s ** 3 * start.x + 3 * s * s * t * c1.x + 3 * s * t * t * c2.x + t ** 3 * current.x, y: s ** 3 * start.y + 3 * s * s * t * c1.y + 3 * s * t * t * c2.y + t ** 3 * current.y } : { x: s * s * start.x + 2 * s * t * c1.x + t * t * current.x, y: s * s * start.y + 2 * s * t * c1.y + t * t * current.y });
    }
  }
  return result;
}
function assertClear(graph) {
  for (const edge of graph.edges) {
    const geometry = edgeGeometry(edge, graph.nodes), samples = points(geometry.d);
    assert.deepEqual(samples[0], geometry.start); assert.deepEqual(samples.at(-1), geometry.end);
    assert.ok(Object.values(geometry.bounds).every(Number.isFinite));
    for (const node of graph.nodes) {
      if (node.id === edge.source || node.id === edge.target) continue;
      assert.ok(!samples.some(p => p.x > node.x + .5 && p.x < node.x + node.width - .5 && p.y > node.y + .5 && p.y < node.y + node.height - .5), `${edge.source}→${edge.target} crosses ${node.label}`);
    }
  }
}

test('a locally reversed tree does not put its incoming branch through a child label', () => {
  assertClear(parse(topic('Root', [topic('Branch', [topic('Backwards leaf')], { structureClass: 'org.xmind.ui.logic.left' })], { structureClass: 'org.xmind.ui.logic.right' })));
});

test('a local two-sided map keeps its incoming connector outside the left child', () => {
  assertClear(parse(topic('Root', [topic('Local map', [topic('Local right'), topic('Local left')], { structureClass: 'org.xmind.ui.map.unbalanced', rightNumber: 1 })])));
});

test('explicit positions keep their positions while connectors go around intervening topics', () => {
  const graph = parse(topic('Root', [topic('Far child', [], { position: { x: 600, y: 0 } }), topic('Middle child', [], { position: { x: 300, y: 0 } })], { position: { x: 0, y: 0 } }));
  const before = structuredClone(graph); assertClear(graph); assert.deepEqual(graph, before);
  graph.nodes.find(n => n.label === 'Middle child').y = -70;
  assertClear(graph);
});

test('automatic main curves fan out at the root boundary while explicit pins remain fixed', () => {
  const root = { id: 'root', x: -139, y: -34, width: 278, height: 68, appearance: { kind: 'box' } };
  const child = { id: 'child', x: -287, y: 980, width: 98, height: 40, appearance: { kind: 'box' } };
  const edge = { source: 'root', target: 'child', routing: 'mindmap-curve', sourcePort: 'auto', targetPort: 'right' };
  const auto = edgeGeometry(edge, [root, child]);
  assert.ok(Math.abs(auto.start.y - 34) < .01); assert.ok(auto.start.x > -139 && auto.start.x < 0);
  const pinned = edgeGeometry({ ...edge, sourcePort: 'left' }, [root, child]);
  assert.deepEqual(pinned.start, { x: -139, y: 0 });
  assertClear({ nodes: [root, child], edges: [edge] });
});

test('reconnection previews retain the actual auto anchor and follow updated node positions', t => {
  const env = installCanvasDOM(); t.after(() => env.restore());
  const graph = parse(topic('Root', [topic('Branch', [topic('Child')]), topic('Other')]));
  const edge = graph.edges[0], root = graph.nodes.find(n => n.id === edge.source), target = graph.nodes.find(n => n.id === edge.target);
  target.y = root.y + 900; edge.sourcePort = 'auto';
  const canvas = new GraphCanvas(new Element('div', env.doc)); canvas.setGraph(graph);
  canvas.view = { x: 0, y: 0, zoom: 1 }; canvas.transform(); canvas.select([], edge.id);
  const initial = edgeGeometry(edge, graph.nodes), handle = canvas.endpointLayer.querySelector('[data-endpoint="target"]');
  canvas.svg.emit('pointerdown', { target: handle, clientX: 120 + initial.end.x, clientY: 80 + initial.end.y });
  assert.deepEqual(points(canvas.world.querySelector('.ghost-edge').getAttribute('d'))[0], initial.start);
  root.x += 50; root.y -= 70; canvas.setGraph(graph);
  const updated = edgeGeometry(edge, graph.nodes);
  assert.notDeepEqual(updated.start, initial.start);
  assert.deepEqual(points(canvas.world.querySelector('.ghost-edge').getAttribute('d'))[0], updated.start);
});
