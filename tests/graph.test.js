import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as api from '../public/core/graph.js';

function fn(name) { assert.equal(typeof api[name], 'function', `${name} is implemented`); return api[name]; }
const node = (id, patch = {}) => ({ id, label: id, x: 0, y: 0, width: 160, height: 64, shape: 'rect', color: 'mint', ...patch });
const edge = (id, source, target, patch = {}) => ({ id, source, target, label: '', direction: 'forward', style: 'solid', ...patch });
const graph = (nodes = [], edges = [], groups = [], direction = 'LR') => ({ direction, nodes, edges, groups });
function parse(text) { const result = fn('parseMermaid')(text); assert.equal(result.unsupported, false, JSON.stringify(result)); assert.ok(result.graph); return result.graph; }

test('new nodes and generated IDs can be persisted without invalid identifiers or shared references', () => {
  const makeId = fn('makeId');
  const ids = new Set(Array.from({ length: 200 }, () => makeId('节点 prefix')));
  assert.equal(ids.size, 200);
  for (const id of ids) assert.match(id, /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/);
  const n = fn('createNode')('中文说明', 20, -60, { shape: 'diamond', color: 'amber' });
  assert.equal(n.label, '中文说明'); assert.equal(n.x, 20); assert.equal(n.y, -60);
  assert.equal(n.shape, 'diamond'); assert.equal(n.color, 'amber'); assert.ok(n.width > 0 && n.height > 0);
  const first = fn('emptyGraph')(); first.nodes.push(n);
  assert.equal(fn('emptyGraph')().nodes.length, 0);
});

test('own Mermaid roundtrip preserves Unicode, punctuation, geometry, edge IDs and flat groups', () => {
  const original = graph([
    node('outside', { label: '中文 😀 "引号" & <b>括号[()]</b> | ; #34; \\ `代码`\n第二行', x: -120.5, y: 90.25, width: 233, height: 110, color: 'blue' }),
    node('inner', { label: '成员', shape: 'rounded', color: 'rose', x: 250, y: -70 }),
    node('end', { label: 'end', shape: 'cylinder', color: 'violet' }),
  ], [edge('one', 'outside', 'inner', { label: '含 | "引号" & < > ; #35;\n换行', style: 'dashed' }), edge('two', 'inner', 'end', { direction: 'both', style: 'thick' })], [{ id: 'area', label: '协作 "空间" & 记录', nodeIds: ['inner', 'end'], color: 'amber' }], 'RL');
  const source = fn('serializeMermaid')(original);
  assert.match(source, /^flowchart RL/);
  assert.match(source, /%% linkweave:/);
  assert.deepEqual(parse(source), original);
});

test('Markdown roundtrip keeps fixed pins, explicit auto pins and omitted legacy pins in version 1 metadata', () => {
  const original = graph([node('A', { x: -200, y: 100 }), node('end', { x: 320, y: -80 })], [
    edge('fixed', 'A', 'end', { sourcePort: 'top', targetPort: 'left' }),
    edge('parallel', 'A', 'end', { sourcePort: 'bottom', targetPort: 'right' }),
    edge('mixed', 'end', 'A', { sourcePort: 'auto', targetPort: 'bottom' }),
    edge('one_sided', 'A', 'A', { targetPort: 'top' }),
    edge('legacy', 'end', 'end'),
  ]);
  const markdown = `# 图形\n\n${api.serializeMermaid(original, { fenced: true })}\n\n说明。`;
  const metadata = JSON.parse(markdown.match(/^%% linkweave:(.*)$/m)[1]);
  assert.equal(metadata.version, 1);
  assert.deepEqual(parse(markdown), original);
});

test('Mermaid export rejects malformed explicit pin values', () => {
  for (const key of ['sourcePort', 'targetPort']) {
    for (const value of ['north', 'TOP', '', null, undefined, false, 0, {}, '__proto__']) {
      assert.throws(() => api.serializeMermaid(graph([node('A'), node('B')], [edge('e', 'A', 'B', { [key]: value })])),
        `${key}=${String(value)} must not be exported as a valid pin`);
    }
  }
});

test('invalid imported pin metadata warns and falls back to the visible graph', () => {
  for (const key of ['sourcePort', 'targetPort']) {
    for (const value of ['north', 'TOP', '', null, false, 0, {}, '__proto__']) {
      const metadata = {
        version: 1,
        nodes: [{ key: 'A', id: 'A', x: 40, y: 50, width: 160, height: 64 }, { key: 'B', id: 'B', x: 300, y: 50, width: 160, height: 64 }],
        edges: [{ id: 'saved', source: 'A', target: 'B', [key]: value }],
        groups: [],
      };
      const restored = api.parseMermaid(`flowchart LR\nA --> B\n%% linkweave:${JSON.stringify(metadata)}`);
      assert.equal(restored.unsupported, false);
      assert.ok(restored.warnings.length > 0, `${key}=${String(value)} must warn`);
      assert.deepEqual(restored.graph.edges.map(({ id, ...e }) => e), [{ source: 'A', target: 'B', label: '', direction: 'forward', style: 'solid' }]);
    }
  }
});

test('visible endpoint edits do not inherit pins from an unrelated metadata connection', () => {
  const source = api.serializeMermaid(graph([node('A'), node('B'), node('C')], [edge('saved', 'A', 'B', { sourcePort: 'right', targetPort: 'left' })]));
  const restored = parse(source.replace('A --> B', 'A --> C'));
  assert.equal(restored.edges[0].source, 'A');
  assert.equal(restored.edges[0].target, 'C');
  assert.equal(Object.hasOwn(restored.edges[0], 'sourcePort'), false);
  assert.equal(Object.hasOwn(restored.edges[0], 'targetPort'), false);
});

test('applying metadata-free label and style edits keeps manual node geometry and connection pins', () => {
  const previous = graph([
    node('A', { label: 'Original', x: -240, y: 80, width: 220, height: 96 }),
    node('B', { x: 360, y: -120, width: 180, height: 72 }),
  ], [edge('saved_edge', 'A', 'B', { label: 'before', sourcePort: 'right', targetPort: 'top' })]);
  const source = api.serializeMermaid(previous, { metadata: false }).replace('Original', 'Revised').replace('-->', '-.->').replace('before', 'after');
  const next = parse(source);
  const restored = fn('preserveManualLayout')(next, previous);
  assert.deepEqual(restored.nodes.map(({ id, label, x, y, width, height }) => ({ id, label, x, y, width, height })), [
    { id: 'A', label: 'Revised', x: -240, y: 80, width: 220, height: 96 },
    { id: 'B', label: 'B', x: 360, y: -120, width: 180, height: 72 },
  ]);
  assert.deepEqual(restored.edges, [edge(next.edges[0].id, 'A', 'B', { label: 'after', style: 'dashed', sourcePort: 'right', targetPort: 'top' })]);
});

test('manual pin matching consumes parallel directed connections in order and leaves new endpoints automatic', () => {
  const previous = graph([node('A'), node('B'), node('C')], [
    edge('old1', 'A', 'B', { sourcePort: 'right', targetPort: 'left' }),
    edge('old2', 'A', 'B', { sourcePort: 'auto', targetPort: 'bottom' }),
    edge('old3', 'A', 'A', { sourcePort: 'bottom' }),
    edge('old4', 'B', 'B'),
  ]);
  const next = graph([node('A'), node('B'), node('C')], [
    edge('new1', 'A', 'B', { label: 'first' }),
    edge('new2', 'B', 'A'),
    edge('new3', 'A', 'B', { direction: 'both' }),
    edge('new4', 'A', 'C'),
    edge('new5', 'A', 'B'),
    edge('new6', 'A', 'A'),
    edge('new7', 'B', 'B'),
  ]);
  assert.deepEqual(fn('preserveManualLayout')(next, previous).edges, [
    edge('new1', 'A', 'B', { label: 'first', sourcePort: 'right', targetPort: 'left' }),
    edge('new2', 'B', 'A'),
    edge('new3', 'A', 'B', { direction: 'both', sourcePort: 'auto', targetPort: 'bottom' }),
    edge('new4', 'A', 'C'),
    edge('new5', 'A', 'B'),
    edge('new6', 'A', 'A', { sourcePort: 'bottom' }),
    edge('new7', 'B', 'B'),
  ]);
});

test('manual layout restoration preserves new graph content without mutating or sharing either input', () => {
  const previous = graph([node('A', { x: 40, y: -20 })], [edge('old', 'A', 'A', { sourcePort: 'left' })]);
  const next = graph([node('A', { label: 'New label', shape: 'diamond', color: 'amber' }), node('C', { x: 700, y: 300 })],
    [edge('new', 'A', 'A')], [{ id: 'g', label: 'New group', nodeIds: ['A', 'C'], color: 'blue' }], 'TB');
  const beforePrevious = structuredClone(previous), beforeNext = structuredClone(next);
  const restored = fn('preserveManualLayout')(next, previous);
  assert.deepEqual(previous, beforePrevious); assert.deepEqual(next, beforeNext);
  assert.equal(restored.direction, 'TB');
  assert.deepEqual(restored.nodes[0], node('A', { label: 'New label', shape: 'diamond', color: 'amber', x: 40, y: -20 }));
  assert.deepEqual(restored.nodes[1], node('C', { x: 700, y: 300 }));
  restored.nodes[0].label = 'Changed result'; restored.edges[0].sourcePort = 'top'; restored.groups[0].nodeIds.pop();
  assert.deepEqual(previous, beforePrevious); assert.deepEqual(next, beforeNext);
});

test('all contracted shapes and edge directions survive portable metadata-free Mermaid', () => {
  const shapes = ['rect', 'rounded', 'diamond', 'circle', 'stadium', 'cylinder', 'hexagon', 'parallelogram', 'subroutine'];
  const colors = ['mint', 'blue', 'amber', 'rose', 'slate', 'violet'];
  const nodes = shapes.map((shape, i) => node(`N${i}`, { shape, color: colors[i%colors.length], label: `形状 ${i}` }));
  const edges = ['solid', 'dashed', 'thick'].flatMap((style, s) => ['forward', 'both', 'none'].map((direction, d) => edge(`E${s}${d}`, 'N0', `N${d + 1}`, { style, direction, label: `边 ${s}${d}` })));
  const source = fn('serializeMermaid')(graph(nodes, edges), { metadata: false, fenced: true });
  assert.ok(source.startsWith('```mermaid\n')); assert.ok(!source.includes('%% linkweave:'));
  const restored = parse(source);
  assert.deepEqual(restored.nodes.map(({ id, label, shape, color }) => ({ id, label, shape, color })), nodes.map(({ id, label, shape, color }) => ({ id, label, shape, color })));
  assert.deepEqual(restored.edges.map(({ id, ...e }) => e), edges.map(({ id, ...e }) => e));
});

test('visible Mermaid edits override metadata labels, connections and removed nodes', () => {
  const source = fn('serializeMermaid')(graph([node('A', { label: '原始', x: 123 }), node('B'), node('C')], [edge('edge1', 'A', 'B')]));
  const changed = source.replace('原始', '已编辑').replace('A --> B', 'A --> C').replace(/^\s*B\[.*\n/m, '');
  const restored = parse(changed);
  assert.equal(restored.nodes.find(n => n.id === 'A').label, '已编辑');
  assert.equal(restored.nodes.find(n => n.id === 'A').x, 123);
  assert.ok(!restored.nodes.some(n => n.id === 'B'));
  assert.equal(restored.edges[0].target, 'C');
});

test('common graph syntax parses chains, multi-target edges, labels, semicolons and comments', () => {
  const restored = parse('%% ordinary comment\ngraph TD; A[开始] -->|同意| B{选择} --> C((结束));\nA & B -. 跟进 .-> D(等待) & E([复核])\nC -- "返回 | 说明" --> A %% trailing comment\n');
  assert.equal(restored.direction, 'TB');
  assert.deepEqual(restored.nodes.map(n => [n.id, n.label, n.shape]), [['A', '开始', 'rect'], ['B', '选择', 'diamond'], ['C', '结束', 'circle'], ['D', '等待', 'rounded'], ['E', '复核', 'stadium']]);
  assert.deepEqual(restored.edges.map(e => [e.source, e.target, e.label, e.style]), [['A', 'B', '同意', 'solid'], ['B', 'C', '', 'solid'], ['A', 'D', '跟进', 'dashed'], ['A', 'E', '跟进', 'dashed'], ['B', 'D', '跟进', 'dashed'], ['B', 'E', '跟进', 'dashed'], ['C', 'A', '返回 | 说明', 'solid']]);
});

test('quoted labels protect delimiter characters and entity decoding only happens once', () => {
  const restored = parse('flowchart LR\nA["#quot;你好#quot; #35;34; #9829; &amp; <br/>后一行 (a) [b]"] -->|"x #124; y"| B[(数据库)]');
  assert.equal(restored.nodes[0].label, '"你好" #34; ♥ & \n后一行 (a) [b]');
  assert.equal(restored.edges[0].label, 'x | y');
  assert.equal(restored.nodes[1].shape, 'cylinder');
});

test('flat subgraphs retain labels and membership while referencing external edges', () => {
  const restored = parse('flowchart LR\nsubgraph team["研究小组"]\n A[甲]\n B[乙]\n A --> B\nend\nB --> C[交付]');
  assert.deepEqual(restored.groups.map(g => ({ id: g.id, label: g.label, nodeIds: g.nodeIds })), [{ id: 'team', label: '研究小组', nodeIds: ['A', 'B'] }]);
  assert.equal(restored.edges.length, 2);
});

test('palette classes and direct styles preserve the exact supported color', () => {
  assert.ok(api.PALETTE);
  const { fill, stroke, text } = api.PALETTE.violet;
  const restored = parse(`flowchart LR\nclassDef custom fill:${fill},stroke:${stroke},color:${text}\nA[一]:::custom --> B[二]\nstyle B fill:${fill},stroke:${stroke},color:${text}`);
  assert.deepEqual(restored.nodes.map(n => n.color), ['violet', 'violet']);
});

test('unsupported and malformed content never becomes a partial editable graph', () => {
  const cases = [
    'sequenceDiagram\nAlice->>Bob: 你好',
    'flowchart LR\nA --> B\nclick A "https://example.com"',
    'flowchart LR\nA@{ shape: cloud }',
    'flowchart LR\nA o--o B',
    'flowchart LR\nA --> B\nstyle A fill:#123456',
    'flowchart LR\nA --> B\nlinkStyle 0 stroke:red',
    'flowchart LR\nsubgraph a\nsubgraph b\nA\nend',
    'flowchart LR\nA["`**Markdown**`"]',
    'flowchart LR\nA["<b>rich text</b>"]',
    'flowchart LR\nA[unfinished',
    'flowchart LR\nA -->',
    '%%{init: {"theme":"dark"}}%%\nflowchart LR\nA --> B',
    'flowchart LR\nA --> B\nthis is not Mermaid',
    'flowchart LR\nA:::missing',
  ];
  for (const text of cases) {
    const result = fn('parseMermaid')(text);
    assert.equal(result.unsupported, true, text);
    assert.equal(result.graph, null, text);
    assert.ok(result.warnings.length > 0, text);
  }
});

test('malformed metadata is ignored with a warning and cannot inject graph structure', () => {
  const result = fn('parseMermaid')('flowchart LR\nA[实际内容]\n%% linkweave:{"version":1,"nodes":[{"id":"EVIL","x":1}]}');
  assert.equal(result.unsupported, false);
  assert.deepEqual(result.graph.nodes.map(n => n.id), ['A']);
  assert.ok(result.warnings.length > 0);
});

test('Markdown extraction reports exact source offsets and respects outer non-Mermaid fences', () => {
  const input = '# 笔记\r\n\r\n```mermaid\r\nflowchart LR\r\n A --> B\r\n```\r\n文字\n~~~mermaid\nsequenceDiagram\n A->>B: hi\n~~~\n````text\n```mermaid\nflowchart TB\n```\n````\n';
  const blocks = fn('extractMermaidBlocks')(input);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].source, 'flowchart LR\r\n A --> B\r\n');
  assert.equal(blocks[1].source, 'sequenceDiagram\n A->>B: hi\n');
  for (const block of blocks) assert.equal(input.slice(block.start, block.end), block.source);
  assert.equal(parse('# 标题\n```mermaid\nflowchart LR\nA-->B\n```\n说明').nodes.length, 2);
  const multi = fn('parseMermaid')(input); assert.equal(multi.unsupported, true); assert.equal(multi.graph, null);
});

test('graph analysis identifies directed cycles, DAGs and weak components', () => {
  const analyze = fn('analyzeGraph');
  assert.deepEqual(analyze(graph([node('A'), node('B'), node('C'), node('D')], [edge('e1', 'A', 'B'), edge('e2', 'B', 'C')])), { nodeCount: 4, edgeCount: 2, hasCycle: false, isDAG: true, isComplete: false, components: 2 });
  assert.equal(analyze(graph([node('A'), node('B')], [edge('e1', 'A', 'B'), edge('e2', 'B', 'A')])).hasCycle, true);
  assert.equal(analyze(graph([node('A')], [edge('e1', 'A', 'A')])).hasCycle, true);
  assert.equal(analyze(graph([node('A'), node('B')], [edge('e1', 'A', 'B', { direction: 'both' })])).isDAG, false);
});

test('undirected edges are not false two-cycles; a triangle and mixed directed return path are cycles', () => {
  const analyze = fn('analyzeGraph');
  const ns = [node('A'), node('B'), node('C')];
  assert.equal(analyze(graph(ns, [edge('one', 'A', 'B', { direction: 'none' })])).hasCycle, false);
  const tri = [edge('a', 'A', 'B', { direction: 'none' }), edge('b', 'B', 'C', { direction: 'none' }), edge('c', 'A', 'C', { direction: 'none' })];
  assert.equal(analyze(graph(ns, tri)).hasCycle, true);
  assert.equal(analyze(graph(ns, tri)).isComplete, true);
  assert.equal(analyze(graph(ns, [tri[0], edge('b', 'A', 'C'), edge('c', 'C', 'B')])).hasCycle, true);
  assert.equal(analyze(graph(ns, [tri[0], tri[0], tri[0]])).isComplete, false);
});

test('layouts are deterministic, nonmutating, finite and nonoverlapping even on cycles', () => {
  const original = graph([node('A', { width: 250, height: 130 }), node('B'), node('C'), node('D'), node('E')], [edge('a', 'A', 'B'), edge('b', 'B', 'C'), edge('c', 'C', 'A'), edge('d', 'C', 'D')]);
  const before = JSON.stringify(original);
  for (const mode of ['layered', 'circle', 'grid']) {
    const laidOut = fn('autoLayout')(original, mode);
    assert.equal(JSON.stringify(original), before);
    assert.deepEqual(laidOut, fn('autoLayout')(original, mode));
    assert.notEqual(laidOut, original);
    for (const n of laidOut.nodes) assert.ok(Number.isFinite(n.x) && Number.isFinite(n.y));
    for (let i = 0; i < laidOut.nodes.length; i++) for (let j = i + 1; j < laidOut.nodes.length; j++) {
      const a = laidOut.nodes[i], b = laidOut.nodes[j];
      assert.ok(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y, `${mode}: ${a.id} and ${b.id} overlap`);
    }
    laidOut.groups.push({ id: 'new' }); assert.equal(original.groups.length, 0);
  }
});

test('layered layout honors all four directions and handles an empty graph', () => {
  const layout = fn('autoLayout');
  for (const direction of ['LR', 'RL', 'TB', 'BT']) {
    const g = layout(graph([node('A'), node('B')], [edge('ab', 'A', 'B')], [], direction));
    const [a, b] = g.nodes;
    if (direction === 'LR') assert.ok(a.x < b.x);
    if (direction === 'RL') assert.ok(a.x > b.x);
    if (direction === 'TB') assert.ok(a.y < b.y);
    if (direction === 'BT') assert.ok(a.y > b.y);
  }
  assert.deepEqual(layout(graph()), graph());
});

test('templates are useful independent graphs and match their promised topology', () => {
  const template = fn('createTemplate'); const analyze = fn('analyzeGraph');
  assert.equal(template('blank').nodes.length, 0);
  assert.ok(template('welcome').nodes.length >= 5);
  assert.equal(analyze(template('dag')).isDAG, true);
  assert.equal(analyze(template('complete')).isComplete, true);
  const a = template('welcome'), b = template('welcome'); a.nodes[0].label = 'changed';
  assert.notEqual(b.nodes[0].label, 'changed');
  for (const kind of ['welcome', 'dag', 'complete', 'blank']) assert.deepEqual(parse(fn('serializeMermaid')(template(kind))), template(kind));
});

test('invalid graph relationships and overlapping groups cannot produce silently lossy exports', () => {
  const serialize = fn('serializeMermaid');
  assert.throws(() => serialize(graph([node('A')], [edge('e', 'A', 'missing')])));
  assert.throws(() => serialize(graph([node('A')], [], [{ id: 'one', label: '一', nodeIds: ['A'], color: 'mint' }, { id: 'two', label: '二', nodeIds: ['A'], color: 'blue' }])));
});

test('special arrow markers and Mermaid ellipse/property syntax are never misread as simpler graphs', () => {
  for (const statement of ['A <-x-> B', 'A---oB', 'A===xB', 'A-.-oB', 'A(-ellipse-)', 'A[|foo|]', 'A[foo/]']) {
    const result = api.parseMermaid(`flowchart LR\n${statement}`);
    assert.equal(result.unsupported, true, statement);
    assert.equal(result.graph, null, statement);
  }
  assert.equal(parse('flowchart LR\nA --- oB').edges[0].target, 'oB');
});

test('adversarial metadata ID collisions terminate and leave unique valid edge IDs', () => {
  const metadata = {
    version: 1,
    nodes: ['A', 'B', 'C'].map(id => ({ key: id, id, x: 0, y: 0, width: 160, height: 64 })),
    edges: Array.from({ length: 31 }, (_, i) => ({ id: `${'e_'.repeat(i + 1)}1`, source: 'B', target: 'C' })),
    groups: [],
  };
  metadata.edges.push({ id: `_${'e_'.repeat(31)}1`, source: 'B', target: 'C' });
  const source = `flowchart LR\nA --> C\n%% linkweave:${JSON.stringify(metadata)}`;
  const script = `import { parseMermaid } from ${JSON.stringify(new URL('../public/core/graph.js', import.meta.url).href)}; console.log(JSON.stringify(parseMermaid(${JSON.stringify(source)})));`;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], { timeout: 2000, encoding: 'utf8' });
  assert.equal(result.error, undefined, 'metadata parsing must not hang on ID collisions');
  assert.equal(result.status, 0, result.stderr);
  const parsed = JSON.parse(result.stdout);
  assert.equal(parsed.unsupported, false);
  assert.match(parsed.graph.edges[0].id, /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/);
});

test('Mermaid reserved identifiers are rejected in external code and safely aliased in own exports', () => {
  for (const id of ['interpolate', '_blank', '_self', '_top', '_parent', 'end-user', 'flowchart-elk', 'swimlane-beta']) {
    assert.equal(api.parseMermaid(`flowchart LR\n${id}[文字]`).unsupported, true, id);
  }
  const original = graph([node('end-user'), node('_blank'), node('interpolate'), node('flowchart-elk')], [edge('e', '_blank', 'interpolate')]);
  assert.deepEqual(parse(api.serializeMermaid(original)), original);
});

test('untrusted metadata cannot replace valid string identifiers with null or booleans', () => {
  for (const invalid of [null, true, false]) {
    const metadata = { version: 1, nodes: [{ key: 'A', id: invalid, x: 0, y: 0, width: 160, height: 64 }], edges: [], groups: [] };
    const restored = api.parseMermaid(`flowchart LR\nA\n%% linkweave:${JSON.stringify(metadata)}`);
    assert.equal(restored.unsupported, false);
    assert.equal(restored.graph.nodes[0].id, 'A');
    assert.ok(restored.warnings.length > 0);
  }
  assert.throws(() => api.serializeMermaid(graph([node('A')], [edge('bad', 'A', 'A', { style: '__proto__', direction: 'toString' })])));
});

test('large legal graphs receive layouts within shared-project coordinate bounds', () => {
  const nodes = Array.from({ length: 2000 }, (_, i) => node(`N${i}`));
  const edges = nodes.slice(1).map((n, i) => edge(`E${i}`, `N${i}`, n.id));
  for (const mode of ['layered', 'circle', 'grid']) {
    const result = api.autoLayout(graph(nodes, edges), mode);
    assert.equal(result.nodes.length, 2000);
    for (const n of result.nodes) assert.ok(Math.abs(n.x) <= 100000 && Math.abs(n.y) <= 100000, `${mode} ${n.id}`);
  }
});

test('nameRouter survives Mermaid metadata and identifies a target only in the intended graph',()=>{
 const anchor=node('detail',{nameRouter:{kind:'anchor',name:'明细'}});
 const alias=node('entry',{nameRouter:{kind:'alias',docId:'second_graph',nodeId:'detail'}});
 const original=graph([anchor,alias]);
 const reopened=parse(api.serializeMermaid(original,{metadata:true}));
 assert.deepEqual(reopened.nodes.map(item=>item.nameRouter),[anchor.nameRouter,alias.nameRouter]);
 const recoveredSource=api.preserveManualLayout(graph([node('entry')]),original);
 assert.deepEqual(recoveredSource.nodes[0].nameRouter,alias.nameRouter);
 const documents=[{id:'first_graph',mode:'graph',graph:reopened},{id:'second_graph',mode:'graph',graph:graph([anchor])}];
 assert.equal(api.resolveNameRouter(documents,'first_graph',alias.nameRouter).document.id,'second_graph');
 assert.equal(api.resolveNameRouter(documents,'first_graph',{kind:'alias',nodeId:'detail'}).document.id,'first_graph');
 assert.equal(api.resolveNameRouter(documents.slice(0,1),'first_graph',alias.nameRouter),null);
 assert.throws(()=>api.normalizeNameRouter({kind:'alias',nodeId:'../unsafe'}),/别名节点/);
});
