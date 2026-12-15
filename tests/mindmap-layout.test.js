import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMindmapText, MindmapImportError } from '../public/core/mindmap.js';
import { measureNodeText } from '../public/core/graph-appearance.js';
import { validateProject } from '../public/core/operations.js';

const topic = (id, children = [], extra = {}) => ({ id, title: id, ...(children.length ? { children: { attached: children } } : {}), ...extra });
const parse = rootTopic => parseMindmapText(JSON.stringify([{ title: 'Synthetic layout', rootTopic }]), { format: 'xmind-json' });
const graph = result => result.documents[0].graph;
const named = (g, name) => g.nodes.find(node => node.label === name);
const center = node => ({ x: node.x + node.width / 2, y: node.y + node.height / 2 });
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < .02, `${actual} ≠ ${expected}`);
function subtree(g, node) {
  const children = g.edges.filter(edge => edge.source === node.id && edge.style === 'solid').map(edge => g.nodes.find(n => n.id === edge.target));
  return [node, ...children.flatMap(child => subtree(g, child))];
}
function bounds(nodes) {
  return { left: Math.min(...nodes.map(n => n.x)), right: Math.max(...nodes.map(n => n.x + n.width)), top: Math.min(...nodes.map(n => n.y)), bottom: Math.max(...nodes.map(n => n.y + n.height)) };
}
function noOverlap(nodes) {
  for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
    const a = nodes[i], b = nodes[j];
    assert.ok(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y,
      `Overlapping topics: ${a.label.slice(0, 30)} / ${b.label.slice(0, 30)}`);
  }
}
function valid(result) {
  validateProject({ id: 'P_layout', name: '布局测试', revision: 0, createdAt: '2026-11-05T00:00:00.000Z', updatedAt: '2026-11-05T00:00:00.000Z', documents: result.documents });
  for (const doc of result.documents) for (const node of doc.graph.nodes) {
    assert.ok(Math.abs(node.x) <= 100000 && Math.abs(node.y) <= 100000);
    assert.ok(node.width >= 16 && node.width <= 4096 && node.height >= 16 && node.height <= 4096);
  }
}

test('XMind balances contiguous root branches by subtree height and reverses only the left root order', () => {
  const counts = [57, 18, 8, 13, 5, 19];
  const branches = counts.map((count, i) => topic(`B${i}`, Array.from({ length: count }, (_, j) => topic(`B${i}.${j}`))));
  const result = parse(topic('Root', branches)), g = graph(result), root = named(g, 'Root');
  valid(result); noOverlap(g.nodes);
  assert.deepEqual(branches.filter(t => named(g, t.title).x > root.x + root.width).map(t => t.title), ['B0']);
  assert.deepEqual(branches.filter(t => named(g, t.title).x + named(g, t.title).width < root.x).map(t => named(g, t.title)).sort((a, b) => a.y - b.y).map(n => n.label), ['B5', 'B4', 'B3', 'B2', 'B1']);
  assert.ok(named(g, 'B5.0').y < named(g, 'B5.18').y, 'left descendants retain source order');
  const left = [5, 4, 3, 2, 1].map(i => bounds(subtree(g, named(g, `B${i}`))));
  left.slice(1).forEach((box, i) => assert.ok(left[i].bottom < box.top));
  for (const branch of branches) {
    const node = named(g, branch.title), b = bounds(subtree(g, node));
    near(center(node).y, (b.top + b.bottom) / 2);
  }
});

test('branch balancing accounts for wrapped height instead of only leaf counts', () => {
  const branches = Array.from({ length: 4 }, (_, i) => topic(`Branch${i}`, [topic(`Leaf${i}`)]));
  branches[0].children.attached[0].title = Array.from({ length: 25 }, (_, i) => `line ${i}`).join('\n');
  const g = graph(parse(topic('Root', branches))), root = named(g, 'Root');
  assert.deepEqual(branches.filter(t => named(g, t.title).x > root.x).map(t => t.title), ['Branch0']);
  noOverlap(g.nodes);
});

test('an asymmetric subtree anchors its parent between first and last direct child centers', () => {
  const large = topic('Large', [topic('Fan', Array.from({ length: 9 }, (_, i) => topic(`Leaf${i}`))), topic('Tail')]);
  const g = graph(parse(topic('Root', [topic('Group', [large, topic('Short')])])));
  noOverlap(g.nodes);
  const parent = named(g, 'Group'), first = named(g, 'Large'), last = named(g, 'Short'), b = bounds(subtree(g, parent));
  near(center(parent).y, (center(first).y + center(last).y) / 2);
  assert.ok(Math.abs(center(parent).y - (b.top + b.bottom) / 2) > 10, 'descendant extent does not pull the parent away from its direct children');
});

test('subtree layout centers parents and gives actual long labels enough horizontal and vertical room', () => {
  const long = '完整保留的长主题'.repeat(100) + '\n\n末行';
  const result = parse(topic('Root', [topic('Main', [topic('Long', [topic('End')], { title: long }), topic('Sibling', [topic('Nested')])])])), g = graph(result);
  valid(result); noOverlap(g.nodes);
  const n = named(g, long), end = named(g, 'End'), sibling = named(g, 'Sibling');
  assert.equal(n.label, long);
  const measured = measureNodeText(n.label, { ...n.appearance, maxWidth: n.width });
  assert.equal(n.height, measured.height);
  assert.equal(measured.lines.join('').replace(/\n/g, ''), long.replace(/\n/g, ''));
  assert.ok(measured.lines.includes(''), 'explicit empty lines remain visible');
  assert.ok(end.x >= n.x + n.width + 20);
  assert.ok(bounds(subtree(g, n)).bottom < bounds(subtree(g, sibling)).top);
});

test('root/main/deep appearances, supported source colors, green markers and non-arrow branch routing survive import', () => {
  const result = parse(topic('Root', [topic('Main', [topic('Deep', [], { markers: [{ markerId: 'tag-green' }] })], { style: { properties: { 'svg:fill': '#2E9BAF', 'fo:color': '#FFFFFF', 'border-line-width': '0pt', 'shape-class': 'org.xmind.topicShape.roundedRect' } } })]));
  valid(result); const g = graph(result), root = named(g, 'Root'), main = named(g, 'Main'), deep = named(g, 'Deep');
  assert.equal(root.appearance.kind, 'box'); assert.equal(root.appearance.fill, '#3D47AD'); assert.equal(root.appearance.fontSize, 28);
  assert.equal(main.appearance.fill, '#2E9BAF'); assert.equal(main.appearance.text, '#FFFFFF'); assert.equal(main.appearance.strokeWidth, 0);
  assert.equal(deep.appearance.kind, 'underline'); assert.equal(deep.appearance.marker, '#20BD87');
  for (const edge of g.edges) { assert.equal(edge.direction, 'none'); assert.equal(edge.sourcePort, edge.source === root.id ? 'auto' : 'right'); assert.equal(edge.targetPort, 'left'); }
  assert.equal(g.edges[0].routing, 'mindmap-curve'); assert.equal(g.edges[1].routing, 'mindmap-branch');
  assert.ok(!result.warnings.some(w => w.code === 'LABELS_NOT_IMPORTED'));
  assert.ok(!result.warnings.some(w => /位置、样式.*未保留/.test(w.message)));
});

test('recognized explicit structure directions take precedence over automatic balancing', () => {
  for (const [structureClass, sign] of [['org.xmind.ui.logic.left', -1], ['org.xmind.ui.logic.right', 1]]) {
    const result = parse(topic('Root', [topic('One', [topic('Deep')]), topic('Two')], { structureClass })), g = graph(result), root = named(g, 'Root');
    valid(result); noOverlap(g.nodes);
    for (const name of ['One', 'Two', 'Deep']) assert.ok((center(named(g, name)).x - center(root).x) * sign > 0);
    assert.equal(g.edges[0].sourcePort, 'auto');
    assert.equal(g.edges[0].targetPort, sign < 0 ? 'right' : 'left');
    assert.equal(g.edges[1].sourcePort, sign < 0 ? 'left' : 'right');
  }
});

test('vertical organization structures keep complete subtrees apart and use vertical ports', () => {
  for (const [structureClass, sign] of [['org.xmind.ui.orgchart.up', -1], ['org.xmind.ui.orgchart.down', 1]]) {
    const result = parse(topic('Root', [topic('One', [topic('Deep')]), topic('Two')], { structureClass })), g = graph(result), root = named(g, 'Root');
    valid(result); noOverlap(g.nodes);
    for (const name of ['One', 'Two', 'Deep']) assert.ok((center(named(g, name)).y - center(root).y) * sign > 0);
    assert.equal(g.edges[0].sourcePort, 'auto');
    assert.equal(g.edges[0].targetPort, sign < 0 ? 'bottom' : 'top');
    assert.equal(g.edges[1].sourcePort, sign < 0 ? 'top' : 'bottom');
  }
});

test('primary curves have automatic root anchors and explicit target sides across the complete fan', () => {
  const result = parse(topic('Root', ['A', 'B', 'C', 'D'].map(id => topic(id)))), g = graph(result), root = named(g, 'Root');
  valid(result); noOverlap(g.nodes);
  assert.ok(g.nodes.some(node => center(node).y < center(root).y));
  assert.ok(g.nodes.some(node => center(node).y > center(root).y));
  for (const edge of g.edges) {
    const child = g.nodes.find(node => node.id === edge.target);
    assert.equal(edge.routing, 'mindmap-curve');
    assert.equal(edge.sourcePort, 'auto');
    assert.equal(edge.targetPort, center(child).x < center(root).x ? 'right' : 'left');
  }
});

test('explicit right-number extension and branch sides override inferred split', () => {
  const result = parse(topic('Root', Array.from({ length: 5 }, (_, i) => topic(`B${i}`, [], i === 4 ? { side: 'right' } : {})), {
    structureClass: 'org.xmind.ui.map.unbalanced',
    extensions: [{ provider: 'org.xmind.ui.map.unbalanced', content: [{ name: 'right-number', content: '1' }] }],
  }));
  const g = graph(result), root = named(g, 'Root'); valid(result);
  assert.deepEqual(g.nodes.filter(n => n !== root && n.x > root.x + root.width).map(n => n.label), ['B0', 'B4']);
  assert.deepEqual(g.nodes.filter(n => n.x + n.width < root.x).sort((a, b) => a.y - b.y).map(n => n.label), ['B3', 'B2', 'B1']);
});

test('a nested topic with its own explicit map split retains both sides', () => {
  const result = parse(topic('Root', [topic('Local map', [topic('Local right'), topic('Local left')], {
    structureClass: 'org.xmind.ui.map.unbalanced', rightNumber: 1,
  })]));
  const g = graph(result), local = named(g, 'Local map'); valid(result); noOverlap(g.nodes);
  assert.ok(named(g, 'Local right').x > local.x + local.width);
  assert.ok(named(g, 'Local left').x + named(g, 'Local left').width < local.x);
});

test('explicit non-overlapping source positions anchor branches and move their unpositioned descendants', () => {
  const result = parse(topic('Root', [topic('Left', [topic('Child')], { position: { x: -600, y: -80 } }), topic('Right', [], { position: { x: 650, y: 120 } })], { position: { x: 200, y: 100 } }));
  const g = graph(result); valid(result); noOverlap(g.nodes);
  assert.deepEqual(center(named(g, 'Root')), { x: 200, y: 100 });
  assert.deepEqual(center(named(g, 'Left')), { x: -600, y: -80 });
  assert.deepEqual(center(named(g, 'Right')), { x: 650, y: 120 });
  assert.ok(named(g, 'Child').x + named(g, 'Child').width < named(g, 'Left').x);
});

test('partial source positions refresh inferred ports after the unpositioned parent moves', () => {
  const result = parse(topic('Root', [topic('Branch', [topic('Leaf', [], {position: {x: 500, y: 0}})])], {position: {x: 1000, y: 0}}));
  const g = graph(result), branch = named(g, 'Branch'), leaf = named(g, 'Leaf'), edge = g.edges.find(item => item.target === leaf.id);
  valid(result); noOverlap(g.nodes);
  assert.equal(center(named(g, 'Root')).x, 1000); assert.equal(center(leaf).x, 500);
  assert.ok(center(branch).x > 1000);
  assert.equal(edge.sourcePort, 'left'); assert.equal(edge.targetPort, 'right');
});

test('explicit side or active structure directions take precedence over late position inference', () => {
  for (const explicit of [
    {leaf: {side: 'right'}, expected: ['right', 'left']},
    {branch: {structureClass: 'org.xmind.ui.logic.right'}, expected: ['right', 'left']},
    {root: {structureClass: 'org.xmind.ui.logic.right'}, expected: ['right', 'left']},
    {branch: {structureClass: 'org.xmind.ui.logic.left'}, expected: ['left', 'right']},
  ]) {
    const result = parse(topic('Root', [topic('Branch', [topic('Leaf', [], {position: {x: 500, y: 0}, ...explicit.leaf})], explicit.branch)], {position: {x: 1000, y: 0}, ...explicit.root}));
    const g = graph(result), leaf = named(g, 'Leaf'), edge = g.edges.find(item => item.target === leaf.id);
    valid(result); noOverlap(g.nodes); assert.equal(center(leaf).x, 500);
    assert.deepEqual([edge.sourcePort, edge.targetPort], explicit.expected);
  }
});

test('a nested map resets inherited one-way structure before inferring anchored child ports', () => {
  const result = parse(topic('Root', [topic('Branch', [topic('Leaf', [], {position: {x: 500, y: 0}})], {structureClass: 'org.xmind.ui.map.unbalanced'})], {position: {x: 1000, y: 0}, structureClass: 'org.xmind.ui.logic.right'}));
  const g = graph(result), leaf = named(g, 'Leaf'), edge = g.edges.find(item => item.target === leaf.id);
  valid(result); noOverlap(g.nodes);
  assert.equal(edge.sourcePort, 'left'); assert.equal(edge.targetPort, 'right');
});

test('conflicting or out-of-range source positions are disclosed and remain readable/importable', () => {
  const overlap = parse(topic('Root', [topic('Child', [], { position: { x: 0, y: 0 } })], { position: { x: 0, y: 0 } }));
  valid(overlap); noOverlap(graph(overlap).nodes);
  assert.ok(overlap.warnings.some(w => w.code === 'SOURCE_POSITIONS_ADJUSTED'));
  const distant = parse(topic('Root', [topic('Child', [], { position: { x: 1000600, y: 1000000 } })], { position: { x: 1000000, y: 1000000 } }));
  valid(distant); noOverlap(graph(distant).nodes);
  near(center(named(graph(distant), 'Child')).x - center(named(graph(distant), 'Root')).x, 600);
  assert.ok(distant.warnings.some(w => w.code === 'SOURCE_POSITIONS_ADJUSTED'));
});

test('legacy XML reads structure, right-number extensions, positions and supported markers', () => {
  const source = '<xmap-content><sheet><topic id="r" structure-class="org.xmind.ui.map.unbalanced"><title>Root</title><extensions><extension provider="org.xmind.ui.map.unbalanced"><content><right-number>1</right-number></content></extension></extensions><children><topics type="attached"><topic id="a"><title>One</title><marker-refs><marker-ref marker-id="tag-green"/></marker-refs></topic><topic id="b"><title>Two</title></topic><topic id="c"><title>Three</title></topic></topics><topics type="detached"><topic id="floating"><title>Floating</title><position x="1000" y="1000"/></topic></topics></children></topic></sheet></xmap-content>';
  const result = parseMindmapText(source, { format: 'xmind-xml' }), g = graph(result), root = named(g, 'Root'); valid(result); noOverlap(g.nodes);
  assert.ok(named(g, 'One').x > root.x + root.width);
  assert.ok(named(g, 'Three').y < named(g, 'Two').y);
  assert.equal(named(g, 'One').appearance.marker, '#20BD87');
  assert.deepEqual(center(named(g, 'Floating')), { x: 1000, y: 1000 });
});

test('detached forests receive disjoint tree space while keeping hierarchy and cross-relationships', () => {
  const root = topic('Root', [topic('Attached', [topic('A1')])]);
  root.children.detached = [topic('Floating', [topic('F1'), topic('F2')]), topic('Another', [topic('C1')])];
  const result = parse(root), g = graph(result); valid(result); noOverlap(g.nodes);
  assert.equal(result.stats.roots, 3); assert.equal(result.stats.nodes, 8); assert.equal(result.stats.hierarchyEdges, 5);
});

test('unknown or unsafe source styling is dropped with a truthful warning while labels remain intact', () => {
  const result = parse(topic('Root', [topic('Label', [], { style: { properties: { 'svg:fill': 'url(javascript:bad)', 'fo:font-size': 900, 'font-family': 'Uninstalled' } }, markers: [{ markerId: 'unsupported-icon' }] })]));
  valid(result);
  assert.ok(result.warnings.some(w => w.code === 'METADATA_NOT_IMPORTED'));
  assert.ok(result.warnings.some(w => w.code === 'LABELS_NOT_IMPORTED'));
  assert.equal(named(graph(result), 'Label').label, 'Label');
});

test('deep/wide extremes remain within graph bounds without overlap or truncating long text', () => {
  const wide = parse(topic('Root', Array.from({ length: 1999 }, (_, i) => topic(`N${i}`))));
  valid(wide); noOverlap(graph(wide).nodes);
  let chain = topic('N127', [], { title: '深'.repeat(2048), style: { properties: { 'fo:font-size': 48 } } });
  for (let i = 126; i >= 0; i--) chain = topic(`N${i}`, [chain], { title: '深'.repeat(2048), style: { properties: { 'fo:font-size': 48 } } });
  const deep = parse(chain); valid(deep); noOverlap(graph(deep).nodes);
  assert.equal(deep.stats.nodes, 128);
  assert.ok(graph(deep).nodes.every(n => n.label.length === 2048));
  for (const node of graph(deep).nodes) assert.equal(measureNodeText(node.label, { ...node.appearance, maxWidth: node.width }).height, node.height);
  assert.ok(deep.warnings.some(w => w.code === 'LAYOUT_BOUNDED'));
});

test('impossible explicit line counts fail clearly instead of clipping a valid label', () => {
  assert.throws(() => parse(topic('Root', [], { title: '\n'.repeat(2048) })), error => error instanceof MindmapImportError && error.code === 'NODE_TEXT_TOO_TALL');
});
