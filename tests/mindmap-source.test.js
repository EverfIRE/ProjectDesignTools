import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMermaid, serializeMermaid, preserveManualLayout } from '../public/core/graph.js';
import { measureNodeText, nodeAppearance } from '../public/core/graph-appearance.js';

const appearance = { kind: 'underline', fill: 'none', stroke: '#333333', text: '#222222', fontSize: 14, fontWeight: 400, paddingX: 8, paddingY: 4 };
const model = () => ({ direction: 'LR', nodes: [
  { id: 'topic', label: '主题', x: 270, y: -90, width: 160, height: 32, shape: 'rounded', color: 'slate', appearance: { ...appearance } },
  { id: 'end_topic', label: '终点', x: 520, y: 40, width: 160, height: 32, shape: 'rounded', color: 'slate', appearance: { ...appearance } },
], edges: [{ id: 'link', source: 'topic', target: 'end_topic', label: '', style: 'solid', direction: 'none', sourcePort: 'right', targetPort: 'left', routing: 'mindmap-branch', stroke: '#333333' }], groups: [] });

test('metadata-free source changes palette and shape while preserving positions and untouched appearance', () => {
  const old = model(), changed = model();
  changed.nodes[0].color = 'blue'; changed.nodes[0].shape = 'circle';
  const parsed = parseMermaid(serializeMermaid(changed, { metadata: false }));
  const next = preserveManualLayout(parsed.graph, old);
  assert.equal(next.nodes[0].x, 270); assert.equal(next.nodes[0].y, -90);
  assert.equal(next.nodes[0].appearance.text, '#365c88');
  assert.equal(next.nodes[0].appearance.kind, 'box');
  assert.deepEqual(next.nodes[1].appearance, appearance);
});

test('metadata-free long source labels get a complete text hit area', () => {
  const old = model(), changed = model(); changed.nodes[0].label = '这是导入之后继续修改的长主题。'.repeat(30);
  const next = preserveManualLayout(parseMermaid(serializeMermaid(changed, { metadata: false })).graph, old);
  const n = next.nodes[0], required = measureNodeText(n.label, { ...nodeAppearance(n), maxWidth: n.width });
  assert.equal(n.label, changed.nodes[0].label);
  assert.ok(n.height >= required.height);
  assert.equal(n.x, old.nodes[0].x);
});

test('layout merge never replaces explicitly supplied appearance or port edits', () => {
  const old = model(), changed = model();
  changed.nodes[0].appearance = { ...appearance, text: '#102030' };
  changed.nodes[1].appearance = null;
  changed.edges[0].sourcePort = 'auto'; changed.edges[0].stroke = '#112233';
  const next = preserveManualLayout(changed, old);
  assert.equal(next.nodes[0].appearance.text, '#102030');
  assert.equal(next.nodes[1].appearance, null);
  assert.equal(next.edges[0].sourcePort, 'auto'); assert.equal(next.edges[0].stroke, '#112233');
});

test('parsed hasLayout describes an applied valid layout, not the presence of a comment', () => {
  assert.equal(parseMermaid(serializeMermaid(model())).hasLayout, true);
  assert.equal(parseMermaid(serializeMermaid(model(), { metadata: false })).hasLayout, false);
  const bad = parseMermaid(serializeMermaid(model(), { metadata: false }) + '\n%% linkweave:{"version":1}');
  assert.equal(bad.hasLayout, false); assert.ok(bad.warnings.length);
});

test('visible edits in metadata-bearing source take effect without dropping the saved layout', () => {
  const original = model();
  const source = serializeMermaid(original).replace('topic("主题"):::slate', 'topic(("修改后的主题")):::blue') + '\nclassDef blue fill:#e7eff9,stroke:#87a6cf,color:#365c88';
  const parsed = parseMermaid(source);
  assert.equal(parsed.unsupported, false);
  const n = parsed.graph.nodes[0];
  assert.equal(n.label, '修改后的主题'); assert.equal(n.shape, 'circle');
  assert.equal(n.appearance.kind, 'box'); assert.equal(n.appearance.text, '#365c88');
  assert.equal(n.x, 270); assert.equal(n.y, -90);
});

test('long visible labels in metadata-bearing source grow height at the saved width', () => {
  const label = '可编辑且不截断的内容'.repeat(30);
  const parsed = parseMermaid(serializeMermaid(model()).replace('"主题"', `"${label}"`));
  const n = parsed.graph.nodes[0], required = measureNodeText(n.label, { ...nodeAppearance(n), maxWidth: n.width });
  assert.equal(n.width, 160); assert.ok(n.height >= required.height);
  assert.equal(n.x, 270); assert.equal(n.y, -90);
});
