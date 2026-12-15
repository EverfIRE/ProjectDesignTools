import test from 'node:test';
import assert from 'node:assert/strict';
import { compileAction } from '../public/automation-actions.js';
import { applyOperations, validateProject } from '../public/core/operations.js';
import { serializeMermaid } from '../public/core/graph.js';

const now = '2026-11-05T00:00:00.000Z';
const underline = {
  kind: 'underline', fill: 'none', stroke: '#333333', text: '#222222',
  fontSize: 14, fontWeight: 400, strokeWidth: 1, paddingX: 8, paddingY: 4, marker: '#20BD87',
};
function graph() {
  return { direction: 'LR', nodes: [
    { id: 'root', label: '根主题', x: 0, y: 0, width: 180, height: 68, shape: 'rounded', color: 'slate',
      appearance: { kind: 'box', fill: '#3949AB', stroke: 'none', text: '#FFFFFF', fontSize: 28, fontWeight: 700, strokeWidth: 0 } },
    { id: 'child', label: '原主题', x: 280, y: 80, width: 160, height: 32, shape: 'rounded', color: 'slate', appearance: { ...underline } },
  ], edges: [{ id: 'branch', source: 'root', target: 'child', sourcePort: 'right', targetPort: 'left',
    label: '', direction: 'none', style: 'solid', routing: 'mindmap-branch', stroke: '#333333' }], groups: [] };
}
function project(model = graph()) {
  return validateProject({ id: 'P_actions', name: '脑图操作', revision: 0, createdAt: now, updatedAt: now,
    documents: [{ id: 'diagram', name: '已有脑图', mode: 'graph', source: '', graph: model }] });
}
function run(action, args, original = project()) {
  const built = compileAction(original, action, args);
  return { ...built, project: applyOperations(original, built.ops) };
}
const currentGraph = result => result.project.documents.find(doc => doc.id === 'diagram').graph;
const importedDocument = () => ({ id: 'incoming', name: '导入脑图', mode: 'graph', source: '', graph: graph() });

test('import.graphs preserves presentation while remapping document and graph identities', () => {
  const before = project(), snapshot = structuredClone(before), incoming = importedDocument();
  const result = run('import.graphs', { documents: [incoming] }, before);
  const added = result.project.documents.find(doc => doc.id === result.result.documentIds[0]);
  assert.ok(added); assert.notEqual(added.id, 'incoming');
  assert.deepEqual(added.graph.nodes[0].appearance, incoming.graph.nodes[0].appearance);
  assert.deepEqual(added.graph.nodes[1].appearance, underline);
  assert.equal(added.graph.edges[0].routing, 'mindmap-branch');
  assert.equal(added.graph.edges[0].stroke, '#333333');
  assert.equal(added.graph.edges[0].source, added.graph.nodes[0].id);
  assert.equal(added.graph.edges[0].target, added.graph.nodes[1].id);
  assert.notEqual(added.graph.nodes[0].id, 'root');
  assert.deepEqual(before, snapshot);
});

test('graph.replace accepts a full current graph with appearance, custom routing and stroke', () => {
  const replacement = graph(); replacement.nodes[1].appearance.text = '#112233';
  const result = run('graph.replace', { documentId: 'diagram', graph: replacement });
  assert.deepEqual(currentGraph(result), replacement);
});

test('document.create accepts presentation-bearing graph data without stripping fields', () => {
  const incoming = graph();
  const result = run('document.create', { id: 'new_doc', name: '新脑图', graph: incoming });
  assert.deepEqual(result.project.documents.find(doc => doc.id === 'new_doc').graph, incoming);
});

test('graph.source.apply honors valid explicit layout and appearance metadata by default', () => {
  const incoming = graph();
  incoming.nodes[0].appearance.fill = '#ABCDEF';
  incoming.nodes[1].x = 640; incoming.nodes[1].y = -180;
  incoming.edges[0].routing = 'mindmap-curve'; incoming.edges[0].stroke = '#123ABC';
  const result = run('graph.source.apply', { documentId: 'diagram', source: serializeMermaid(incoming) });
  const next = currentGraph(result);
  assert.equal(next.nodes[0].appearance.fill, '#ABCDEF');
  assert.equal(next.nodes[1].x, 640); assert.equal(next.nodes[1].y, -180);
  assert.equal(next.edges[0].routing, 'mindmap-curve'); assert.equal(next.edges[0].stroke, '#123ABC');
});

test('graph.source.apply still preserves existing layout when metadata is malformed', () => {
  const original = graph(), edited = graph(); edited.nodes[1].label = '改名';
  const source = `${serializeMermaid(edited, { metadata: false })}\n%% linkweave:{"version":1,"nodes":"broken"}`;
  const result = run('graph.source.apply', { documentId: 'diagram', source });
  const next = currentGraph(result);
  assert.ok(result.result.warnings.length);
  assert.equal(next.nodes[1].label, '改名');
  assert.equal(next.nodes[1].x, original.nodes[1].x); assert.equal(next.nodes[1].y, original.nodes[1].y);
  assert.deepEqual(next.nodes[1].appearance, underline);
  assert.equal(next.edges[0].routing, 'mindmap-branch');
});

for (const [name, nodes] of [
  ['empty', []],
  ['unmatched', [{ key: 'stale_key', id: 'stale_id', x: 900, y: 900, width: 160, height: 64 }]],
]) {
  test(`graph.source.apply preserves manual layout when valid metadata is ${name}`, () => {
    const metadata = { version: 1, nodes, edges: [], groups: [] };
    const source = `${serializeMermaid(graph(), { metadata: false })}\n%% linkweave:${JSON.stringify(metadata)}`;
    const next = currentGraph(run('graph.source.apply', { documentId: 'diagram', source }));
    assert.deepEqual(next.nodes.map(({ id, x, y }) => ({ id, x, y })), [
      { id: 'root', x: 0, y: 0 }, { id: 'child', x: 280, y: 80 },
    ]);
    assert.deepEqual(next.nodes[1].appearance, underline);
    assert.equal(next.edges[0].routing, 'mindmap-branch');
  });
}

test('node.create accepts explicit appearance and leaves the existing graph intact', () => {
  const original = project(), before = structuredClone(original.documents[0].graph);
  const result = run('node.create', { documentId: 'diagram', id: 'new_topic', label: '新主题',
    x: 600, y: 150, width: 180, height: 40, appearance: { ...underline } }, original);
  const next = currentGraph(result);
  assert.equal(result.result.nodeId, 'new_topic');
  assert.deepEqual(next.nodes.slice(0, 2), before.nodes);
  assert.deepEqual(next.nodes[2].appearance, underline);
  assert.deepEqual(next.edges, before.edges);
});

test('node.update palette edits change the imported appearance without losing its marker', () => {
  const result = run('node.update', { documentId: 'diagram', nodeId: 'child', patch: { color: 'blue' } });
  const node = currentGraph(result).nodes[1];
  assert.equal(node.color, 'blue');
  assert.equal(node.appearance.text, '#365c88');
  assert.equal(node.appearance.stroke, '#87a6cf');
  assert.equal(node.appearance.kind, 'underline');
  assert.equal(node.appearance.marker, '#20BD87');
  assert.equal(Object.hasOwn(node.appearance, 'label'), false);
});

test('node.update shape edits turn an imported underline into the requested box', () => {
  const result = run('node.update', { documentId: 'diagram', nodeId: 'child', patch: { shape: 'circle' } });
  const node = currentGraph(result).nodes[1];
  assert.equal(node.shape, 'circle'); assert.equal(node.appearance.kind, 'box');
  assert.notEqual(node.appearance.fill, 'none');
});

test('node.update long labels grow imported nodes instead of keeping an obsolete hit area', () => {
  const label = '第一行\n第二行\n第三行\n第四行\n第五行';
  const result = run('node.update', { documentId: 'diagram', nodeId: 'child', patch: { label } });
  const node = currentGraph(result).nodes[1];
  assert.equal(node.label, label);
  assert.ok(node.height >= 106, `five 19.6px lines plus padding require 106px, received ${node.height}`);
  assert.deepEqual(node.appearance, underline);
});

test('explicit node.update appearance takes priority over simultaneous palette and shape edits', () => {
  const appearance = { kind: 'underline', fill: 'none', stroke: '#102030', text: '#ABCDEF',
    fontSize: 18, fontWeight: 600, strokeWidth: 2, paddingX: 5, paddingY: 6, marker: '#34ABCD' };
  const result = run('node.update', { documentId: 'diagram', nodeId: 'child',
    patch: { color: 'blue', shape: 'circle', appearance } });
  const node = currentGraph(result).nodes[1];
  assert.equal(node.color, 'blue'); assert.equal(node.shape, 'circle');
  assert.deepEqual(node.appearance, appearance);
});

test('explicit null clears appearance even when palette, shape and text change together', () => {
  const result = run('node.update', { documentId: 'diagram', nodeId: 'child',
    patch: { appearance: null, color: 'blue', shape: 'circle', label: '恢复普通节点' } });
  const node = currentGraph(result).nodes[1];
  assert.equal(node.appearance, null);
  assert.equal(node.color, 'blue'); assert.equal(node.shape, 'circle'); assert.equal(node.label, '恢复普通节点');
});

test('explicit new appearance determines text sizing rather than the old font', () => {
  const appearance = { kind: 'box', fontSize: 48, fontWeight: 700, paddingX: 0, paddingY: 0 };
  const result = run('node.update', { documentId: 'diagram', nodeId: 'child',
    patch: { label: '一\n二\n三', appearance } });
  const node = currentGraph(result).nodes[1];
  assert.deepEqual(node.appearance, appearance);
  assert.ok(node.height >= 202, `three 67.2px lines require 202px, received ${node.height}`);
});

test('a legacy node can gain explicit appearance and the corresponding text size', () => {
  const model = graph(); delete model.nodes[1].appearance;
  const appearance = { kind: 'box', fontSize: 48, fontWeight: 700, paddingX: 0, paddingY: 0 };
  const result = run('node.update', { documentId: 'diagram', nodeId: 'child',
    patch: { label: '一\n二\n三', appearance } }, project(model));
  const node = currentGraph(result).nodes[1];
  assert.deepEqual(node.appearance, appearance);
  assert.ok(node.height >= 202);
});

test('ordinary legacy nodes keep their existing palette, shape and dimension edit contract', () => {
  const model = graph(); delete model.nodes[1].appearance;
  const result = run('node.update', { documentId: 'diagram', nodeId: 'child',
    patch: { color: 'blue', shape: 'diamond', label: '普通节点' } }, project(model));
  const node = currentGraph(result).nodes[1];
  assert.equal(node.color, 'blue'); assert.equal(node.shape, 'diamond'); assert.equal(node.label, '普通节点');
  assert.equal(node.width, 160); assert.equal(node.height, 32);
  assert.equal(Object.hasOwn(node, 'appearance'), false);
});

test('appearance schema accepts optional null and the inclusive core numeric limits', () => {
  for (const appearance of [null,
    { kind: 'underline', fill: 'none', stroke: 'none', text: '#aBcDeF', marker: '#00ffFF', fontSize: 8, fontWeight: 400, strokeWidth: 0, paddingX: 0, paddingY: 0 },
    { kind: 'box', fill: '#112233', stroke: '#445566', fontSize: 48, fontWeight: 700, strokeWidth: 8, paddingX: 64, paddingY: 64 },
  ]) {
    const result = run('node.create', { documentId: 'diagram', id: 'boundary', appearance });
    assert.deepEqual(currentGraph(result).nodes.at(-1).appearance, appearance);
  }
});

test('all graph creation and update entry points reject unsafe or malformed appearance without mutation', () => {
  const original = project(), snapshot = structuredClone(original);
  const unsafe = [
    {}, [], 'underline', { kind: 'script' }, { kind: 'box', fill: 'url(https://example.invalid/x)' },
    { kind: 'box', stroke: '#abc' }, { kind: 'box', text: 'none' }, { kind: 'box', marker: '<script>' },
    { kind: 'box', fontSize: 7 }, { kind: 'box', fontSize: 49 }, { kind: 'box', fontSize: Infinity },
    { kind: 'box', fontWeight: 550 }, { kind: 'box', strokeWidth: -1 }, { kind: 'box', strokeWidth: 9 },
    { kind: 'box', paddingX: -1 }, { kind: 'box', paddingY: 65 }, { kind: 'box', paddingX: '8' },
    { kind: 'box', css: 'display:none' }, JSON.parse('{"kind":"box","__proto__":{"polluted":true}}'),
  ];
  for (const appearance of unsafe) {
    const bad = graph(); bad.nodes[1].appearance = appearance;
    const entries = [
      ['import.graphs', { documents: [{ name: '坏图', mode: 'graph', graph: bad }] }],
      ['graph.replace', { documentId: 'diagram', graph: bad }],
      ['document.create', { name: '坏图', graph: bad }],
      ['node.create', { documentId: 'diagram', appearance }],
      ['node.update', { documentId: 'diagram', nodeId: 'child', patch: { appearance } }],
    ];
    for (const [action, args] of entries) assert.throws(() => compileAction(original, action, args), { code: 'INVALID_ACTION' }, `${action}: ${JSON.stringify(appearance)}`);
  }
  assert.deepEqual(original, snapshot);
  assert.equal(Object.prototype.polluted, undefined);
});

test('edge.create and edge.update preserve explicit safe routing and colors', () => {
  const created = run('edge.create', { documentId: 'diagram', id: 'new_edge', source: 'child', target: 'root',
    routing: 'mindmap-curve', stroke: '#ABC123', direction: 'none' });
  const edge = currentGraph(created).edges.find(item => item.id === 'new_edge');
  assert.equal(edge.routing, 'mindmap-curve'); assert.equal(edge.stroke, '#ABC123');
  const updated = run('edge.update', { documentId: 'diagram', edgeId: 'new_edge',
    patch: { routing: 'mindmap-branch', stroke: '#12ab34' } }, created.project);
  const changed = currentGraph(updated).edges.find(item => item.id === 'new_edge');
  assert.equal(changed.routing, 'mindmap-branch'); assert.equal(changed.stroke, '#12ab34');
});

test('edge presentation validation rejects unsupported routing and executable or nonhex paint', () => {
  for (const patch of [{ routing: 'custom-path' }, { routing: null }, { stroke: 'none' }, { stroke: '#abc' },
    { stroke: 'url(#external)' }, { stroke: 'red;display:none' }, { stroke: '#123456\n' }]) {
    assert.throws(() => compileAction(project(), 'edge.update', { documentId: 'diagram', edgeId: 'branch', patch }), { code: 'INVALID_ACTION' });
    const bad = graph(); Object.assign(bad.edges[0], patch);
    assert.throws(() => compileAction(project(), 'graph.replace', { documentId: 'diagram', graph: bad }), { code: 'INVALID_ACTION' });
  }
});
