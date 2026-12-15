import test from 'node:test';
import assert from 'node:assert/strict';
import { applyOperations, validateProject } from '../public/core/operations.js';
import { serializeMermaid, parseMermaid, preserveManualLayout } from '../public/core/graph.js';
import * as graphModel from '../public/core/graph.js';
import { GraphCanvas, edgeGeometry, graphExportBounds } from '../public/canvas.js';
import { Element, installCanvasDOM } from './helpers/canvas-dom.js';

const appearance = { kind: 'underline', fill: 'none', stroke: '#333333', text: '#222222', fontSize: 12, fontWeight: 400, strokeWidth: 1, marker: '#20BD87' };
const node = (id, x, y, patch = {}) => ({ id, label: id, x, y, width: 150, height: 30, shape: 'rounded', color: 'slate', ...patch });
function model() {
  return { direction: 'LR', nodes: [
    node('root', 0, 0, { appearance: { kind: 'box', fill: '#3D47AD', stroke: '#333333', text: '#FFFFFF', fontSize: 20, fontWeight: 700, strokeWidth: 1.5 } }),
    node('child', 260, -100, { label: '主题文字', appearance: { ...appearance } }),
  ], edges: [{ id: 'edge', source: 'root', target: 'child', label: '', direction: 'none', style: 'solid', sourcePort: 'right', targetPort: 'left', routing: 'mindmap-branch', stroke: '#333333' }], groups: [] };
}
function project(graph = model()) {
  return { id: 'P_example', name: '布局测试', revision: 0, createdAt: '2026-11-05T00:00:00.000Z', updatedAt: '2026-11-05T00:00:00.000Z', documents: [{ id: 'doc', name: '脑图', mode: 'graph', source: '', graph }] };
}

test('imported appearance and branch routing survive validation, move, JSON storage and Mermaid round trip', () => {
  const graph = model();
  const clean = validateProject(project());
  assert.deepEqual(clean.documents[0].graph, graph);
  const moved = applyOperations(clean, [{ kind: 'nodes:move', docId: 'doc', positions: [{ id: 'child', x: 300, y: -70 }] }]);
  const restored = validateProject(JSON.parse(JSON.stringify(moved))).documents[0].graph;
  assert.deepEqual(restored.nodes[1].appearance, appearance);
  const parsed = parseMermaid(serializeMermaid(restored));
  assert.equal(parsed.unsupported, false);
  assert.deepEqual(parsed.graph, restored);
});

test('node add/update and metadata-free source edits retain mindmap appearance', () => {
  const original = project();
  const added = applyOperations(original, [{ kind: 'node:add', docId: 'doc', node: node('new_topic', 450, 100, { appearance: { ...appearance } }) }]);
  assert.deepEqual(added.documents[0].graph.nodes.at(-1).appearance, appearance);
  const patched = applyOperations(added, [{ kind: 'node:update', docId: 'doc', id: 'new_topic', patch: { appearance: { ...appearance, text: '#102030' } } }]);
  assert.equal(patched.documents[0].graph.nodes.at(-1).appearance.text, '#102030');
  const next = parseMermaid(serializeMermaid(model(), { metadata: false }).replace('主题文字', '修改主题')).graph;
  const preserved = preserveManualLayout(next, model());
  assert.equal(preserved.nodes[1].label, '修改主题');
  assert.deepEqual(preserved.nodes[1].appearance, appearance);
  assert.equal(preserved.edges[0].routing, 'mindmap-branch');
});

test('unsafe styles and invalid routing are rejected on import, patch and exported metadata', () => {
  for (const bad of [
    { ...appearance, fill: 'url(https://example.invalid/a)' },
    { ...appearance, text: 'red;display:none' },
    { ...appearance, fontSize: Infinity },
    { ...appearance, fontSize: 0 },
    { ...appearance, strokeWidth: -1 },
    { ...appearance, marker: '<script>' },
    { ...appearance, kind: '__proto__' },
  ]) {
    const g = model(); g.nodes[1].appearance = bad;
    assert.throws(() => validateProject(project(g)));
    assert.throws(() => serializeMermaid(g));
    assert.throws(() => applyOperations(project(), [{ kind: 'node:update', docId: 'doc', id: 'child', patch: { appearance: bad } }]));
  }
  const g = model(); g.edges[0].routing = 'javascript:alert(1)';
  assert.throws(() => validateProject(project(g)));
  assert.throws(() => serializeMermaid(g));
});

test('mindmap branches use the underline baseline instead of arbitrary node faces', () => {
  const nodes = [node('a', 0, 0, { appearance }), node('b', 230, 80, { appearance })];
  const e = { ...model().edges[0], source: 'a', target: 'b' };
  const geometry = edgeGeometry(e, nodes);
  assert.deepEqual(geometry.start, { x: 150, y: 30 });
  assert.deepEqual(geometry.end, { x: 230, y: 110 });
  assert.match(geometry.d, /[LQ]/, 'deep branches use compact rounded elbows');
  const moved = edgeGeometry(e, [nodes[0], { ...nodes[1], x: -300 }]);
  assert.ok(Object.values(moved.bounds).every(Number.isFinite));
  const rootCurve = edgeGeometry({ ...e, routing: 'mindmap-curve' }, nodes);
  assert.match(rootCurve.d, /C/);
});

test('rendered mindmap preserves custom colors, markers, underlines and complete long labels', t => {
  const env = installCanvasDOM(); t.after(() => env.restore());
  const graph = model();
  graph.nodes[1].label = '首行\n第二行\n第三行\n第四行\n第五行\n第六行\n最后一行';
  graph.nodes[1].height = 140;
  const canvas = new GraphCanvas(new Element('div', env.doc), { interactive: false });
  canvas.setGraph(graph);
  const root = canvas.nodeElements.get('root'), child = canvas.nodeElements.get('child');
  assert.equal(root.querySelector('.node-body').getAttribute('fill'), '#3D47AD');
  assert.equal(child.querySelector('.node-body').tagName, 'path');
  assert.match(child.querySelector('.node-body').getAttribute('d'), /M 0 140.*150 140/);
  assert.equal(child.querySelector('.node-marker').getAttribute('fill'), '#20BD87');
  const shown = child.querySelector('.node-label').children.map(span => span.textContent);
  assert.deepEqual(shown, ['首行', '第二行', '第三行', '第四行', '第五行', '第六行', '最后一行']);
  assert.equal(child.querySelector('.node-label').getAttribute('font-size'), '12');
  assert.equal(canvas.edgeElements.get('edge').path.getAttribute('stroke'), '#333333');
  canvas.select(['child']); canvas.select([]);
  assert.equal(root.querySelector('.node-body').getAttribute('stroke-width'), '1.5');
  assert.equal(canvas.edgeElements.get('edge').path.getAttribute('stroke'), '#333333');
  const bounds = graphExportBounds(graph);
  assert.ok(bounds.y + bounds.h >= graph.nodes[1].y + 140);
});

test('editing an imported node applies palette/shape choices and grows the box for complete text', () => {
  assert.equal(typeof graphModel.nodeEditPatch, 'function');
  const n = model().nodes[1];
  const color = graphModel.nodeEditPatch(n, { color: 'blue' });
  assert.equal(color.appearance.text, '#365c88');
  assert.equal(color.appearance.stroke, '#87a6cf');
  assert.equal(color.appearance.kind, 'underline');
  assert.equal(color.appearance.marker, '#20BD87');
  const shape = graphModel.nodeEditPatch(n, { shape: 'diamond' });
  assert.equal(shape.appearance.kind, 'box');
  const label = '这是需要完整显示的长主题。'.repeat(20);
  const patch = graphModel.nodeEditPatch(n, { label });
  const result = applyOperations(project(), [{ kind: 'node:update', docId: 'doc', id: 'child', patch }]);
  const changed = result.documents[0].graph.nodes[1];
  assert.equal(changed.label, label);
  assert.ok(changed.height > 30);
  assert.ok(changed.width >= 150 && changed.width <= 320);
  assert.deepEqual(graphModel.nodeEditPatch({ ...n, appearance: undefined }, { color: 'blue' }), { color: 'blue' });
});

test('underline self-loops keep their path and reconnection handles on the same endpoints', () => {
  for (const ports of [{}, { sourcePort: 'auto', targetPort: 'auto' }, { sourcePort: 'left', targetPort: 'right' }]) {
    for (const [x, y] of [[260, 80], [-120, -65]]) {
      const n = node('self', x, y, { appearance });
      const geometry = edgeGeometry({ id: 'loop', source: n.id, target: n.id, label: '', direction: 'none', style: 'solid', ...ports }, [n]);
      const numbers = geometry.d.match(/-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/gi).map(Number);
      assert.deepEqual({ x: numbers[0], y: numbers[1] }, geometry.start);
      assert.deepEqual({ x: numbers.at(-2), y: numbers.at(-1) }, geometry.end);
    }
  }
});

test('SVG export restores stored appearance in the copy without changing the live selection', t => {
  const env = installCanvasDOM(); t.after(() => env.restore());
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'XMLSerializer');
  t.after(() => descriptor ? Object.defineProperty(globalThis, 'XMLSerializer', descriptor) : delete globalThis.XMLSerializer);
  let output;
  globalThis.XMLSerializer = class { serializeToString(root) { output = root; return '<svg />'; } };
  const graph = model(); graph.nodes[0].appearance.strokeWidth = 0; graph.edges[0].direction = 'both';
  const canvas = new GraphCanvas(new Element('div', env.doc), { interactive: false }); canvas.setGraph(graph);
  canvas.select(['root'], 'edge'); canvas.exportSVG();
  const exportedNode = output.querySelector('[data-node="root"]');
  const exportedEdge = output.querySelector('[data-edge="edge"]').querySelector('path');
  assert.equal(exportedNode.querySelector('rect').getAttribute('stroke-width'), '0');
  assert.equal(exportedEdge.getAttribute('stroke'), '#333333');
  assert.equal(exportedEdge.getAttribute('stroke-width'), '1.3');
  assert.equal(exportedEdge.getAttribute('marker-end'), 'url(#arrow)');
  assert.equal(exportedEdge.getAttribute('marker-start'), 'url(#arrow)');
  assert.equal(canvas.nodeElements.get('root').querySelector('.node-body').getAttribute('stroke-width'), '2.2');
  assert.equal(canvas.edgeElements.get('edge').path.getAttribute('stroke'), '#258374');
  assert.deepEqual([...canvas.selection], ['root']); assert.equal(canvas.selectedEdge, 'edge');
});
