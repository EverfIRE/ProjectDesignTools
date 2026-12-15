import test from 'node:test';
import assert from 'node:assert/strict';
import * as canvas from '../public/canvas.js';

const node = (id, x = 100, y = 100) => ({ id, label: id, x, y, width: 160, height: 64, shape: 'rect', color: 'mint' });
const edge = (source, target, label = '') => ({ id: 'relation', source, target, label, style: 'solid', direction: 'forward' });
function exportBounds(graph, rendered) {
  assert.equal(typeof canvas.graphExportBounds, 'function', 'SVG exports need geometry-aware bounds');
  return canvas.graphExportBounds({ direction: 'LR', groups: [], ...graph }, rendered);
}

test('SVG export includes the upper and right self-loop curve with arrowhead clearance', () => {
  const bounds = exportBounds({ nodes: [node('A')], edges: [edge('A', 'A')] });
  // This loop reaches y=20 and passes through (332.5, 76), outside the node box.
  assert.ok(bounds.y <= -4, 'top of loop plus marker/stroke clearance');
  assert.ok(bounds.x + bounds.w >= 356.5, 'right of loop plus marker/stroke clearance');
  assert.ok(bounds.x <= 76 && bounds.y + bounds.h >= 188, 'node remains inside the export');
});

test('long edge labels remain inside SVG bounds even beyond the capped label background', () => {
  const bounds = exportBounds({ nodes: [node('A'), node('B', 450, 100)], edges: [edge('A', 'B', '关系'.repeat(30))] });
  // Sixty CJK characters at 12px span 720px around the edge midpoint x=355.
  assert.ok(bounds.x <= -29, 'leftmost label glyph has clearance');
  assert.ok(bounds.x + bounds.w >= 739, 'rightmost label glyph has clearance');
});

test('group titles extending beyond their group rectangle remain inside SVG bounds', () => {
  const bounds = exportBounds({ nodes: [node('A')], edges: [], groups: [{ id: 'team', label: '研究'.repeat(30), nodeIds: ['A'], color: 'blue' }] });
  // Group text starts at x=91; sixty CJK characters at 13px extend to x=871.
  assert.ok(bounds.x + bounds.w >= 895);
  assert.ok(bounds.y <= 30);
});

test('live SVG text measurements extend export bounds when glyphs exceed fallback estimates', () => {
  const bounds = exportBounds({ nodes: [node('A')], edges: [edge('A', 'A', 'label')] }, {
    edges: { x: -750, y: -250, width: 1500, height: 900 },
  });
  assert.ok(bounds.x <= -774 && bounds.y <= -274);
  assert.ok(bounds.x + bounds.w >= 774 && bounds.y + bounds.h >= 674);
  for (const value of Object.values(bounds)) assert.ok(Number.isFinite(value));
});

test('dragging one node leaves unselected prototype-named nodes intact', () => {
  const originalNodes = [node('A', 0, 0), node('constructor', 100, 100), node('__proto__', 200, 200)];
  const state = {
    options: {}, frame: 1, connectFrom: null,
    graph: { nodes: structuredClone(originalNodes), edges: [], groups: [] },
    getPoint: () => ({ x: 15, y: 10 }), getScreen: () => ({ x: 15, y: 10 }),
    gesture: { type: 'nodes', ids: ['A'], pos: { x: 0, y: 0 }, screen: { x: 0, y: 0 }, original: { A: { x: 0, y: 0 } } },
  };
  canvas.GraphCanvas.prototype.move.call(state, {});
  assert.equal(state.graph.nodes[0].x, 15); assert.equal(state.graph.nodes[0].y, 10);
  assert.deepEqual(state.graph.nodes.slice(1), originalNodes.slice(1));
});

test('explicit pins stay on their chosen sides when connected nodes cross each other', () => {
  const a = node('A', 100, 100), b = node('B', 450, 300);
  const sides = [
    ['top', { x: 180, y: 100 }, { x: 530, y: 300 }, { x: -120, y: -100 }],
    ['right', { x: 260, y: 132 }, { x: 610, y: 332 }, { x: -40, y: -68 }],
    ['bottom', { x: 180, y: 164 }, { x: 530, y: 364 }, { x: -120, y: -36 }],
    ['left', { x: 100, y: 132 }, { x: 450, y: 332 }, { x: -200, y: -68 }],
  ];
  for (const [side, start, end, movedEnd] of sides) {
    const relation = { ...edge('A', 'B'), sourcePort: side, targetPort: side };
    const before = canvas.edgeGeometry(relation, [a, b]);
    assert.deepEqual(before.start, start, `source ${side}`);
    assert.deepEqual(before.end, end, `target ${side}`);
    const after = canvas.edgeGeometry(relation, [a, { ...b, x: -200, y: -100 }]);
    assert.deepEqual(after.start, start, `source ${side} must not follow target direction`);
    assert.deepEqual(after.end, movedEnd, `target ${side} moves with its node`);
  }
});

test('legacy auto endpoints retain position-based attachment and explicit sides can mix with auto', () => {
  const nodes = [node('A', 0, 0), node('B', 400, 0)];
  const automatic = canvas.edgeGeometry(edge('A', 'B'), nodes);
  assert.deepEqual(automatic.start, { x: 160, y: 32 });
  assert.deepEqual(automatic.end, { x: 400, y: 32 });
  const mixed = canvas.edgeGeometry({ ...edge('A', 'B'), sourcePort: 'top', targetPort: 'auto' }, nodes);
  assert.deepEqual(mixed.start, { x: 80, y: 0 });
  assert.deepEqual(mixed.end, { x: 400, y: 32 });
});

test('self-loops keep both explicit pins including same-side endpoints', () => {
  const a = node('A', 100, 100);
  const sides = [['top', { x: 180, y: 100 }], ['right', { x: 260, y: 132 }], ['bottom', { x: 180, y: 164 }], ['left', { x: 100, y: 132 }]];
  for (const [sourcePort, start] of sides) for (const [targetPort, end] of sides) {
    const geometry = canvas.edgeGeometry({ ...edge('A', 'A'), sourcePort, targetPort }, [a]);
    assert.deepEqual(geometry.start, start, `${sourcePort} → ${targetPort} source`);
    assert.deepEqual(geometry.end, end, `${sourcePort} → ${targetPort} target`);
    assert.ok(geometry.bounds.w > 0 && geometry.bounds.h > 0, 'a same-pin loop must remain visible');
    assert.ok(Object.values(geometry.bounds).every(Number.isFinite));
  }
});
test('manual edge geometry preserves a dragged bend through every saved line type', () => {
  const nodes = [
    {id:'a',x:0,y:0,width:100,height:60},
    {id:'b',x:300,y:0,width:100,height:60},
  ];
  const edge = {source:'a',target:'b',bend:{x:40,y:80}};
  const curve = canvas.edgeGeometry({...edge,lineType:'curve'},nodes);
  const polyline = canvas.edgeGeometry({...edge,lineType:'polyline'},nodes);
  const straight = canvas.edgeGeometry({...edge,lineType:'straight'},nodes);
  assert.deepEqual(curve.label,{x:240,y:110});
  assert.match(curve.d,/ C .* 240 110 C /);
  assert.equal(polyline.d,'M 100 30 L 240 110 L 300 30');
  assert.equal(straight.d,'M 100 30 L 300 30');
});
