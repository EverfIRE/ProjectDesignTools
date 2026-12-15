import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseMindmapText, MindmapImportError, MINDMAP_LIMITS } from '../public/core/mindmap.js';
import { parseMindmapClipboard } from '../public/core/mindmap-import.js';
import { applyOperations } from '../public/core/operations.js';
const fixture = name => readFileSync(new URL(`./fixtures/mindmap/${name}`, import.meta.url), 'utf8');
const codes = result => result.warnings.map(w => w.code);
const titles = result => result.documents.flatMap(d => d.graph.nodes.map(n => n.label));
function valid(result) {
  const project = { id: 'P123456', name: '测试', revision: 0, createdAt: '2026-11-03T00:00:00.000Z', updatedAt: '2026-11-03T00:00:00.000Z', documents: [] };
  // A valid original document is required; parsed docs then go through the actual operation batch.
  project.documents = [{ id: 'original', name: '原图', mode: 'graph', source: '', graph: { direction: 'LR', nodes: [], edges: [], groups: [] } }];
  const out = applyOperations(project, result.documents.map(document => ({ kind: 'doc:add', document })));
  assert.equal(out.documents.length, result.documents.length + 1);
  for (const doc of result.documents) {
    assert.equal(doc.mode, 'graph'); assert.equal(doc.source, '');
    assert.equal(new Set(doc.graph.nodes.map(n => n.id)).size, doc.graph.nodes.length);
    assert.ok(doc.graph.nodes.every(n => Number.isFinite(n.x) && Number.isFinite(n.y)));
  }
}
function rejects(source, format, code) {
  assert.throws(() => parseMindmapText(source, { format }), e => e instanceof MindmapImportError && e.code === code);
}

test('modern XMind JSON preserves sheets, floating trees, and relationships with explicit loss warnings', () => {
  const result = parseMindmapText(fixture('modern.json'), { format: 'xmind-json' });
  valid(result);
  assert.equal(result.documents.length, 2);
  assert.deepEqual(titles(result), ['项目', '设计', '原型', '实现', '游离主题', '游离子主题', '发布']);
  assert.equal(result.stats.nodes, 7); assert.equal(result.stats.roots, 3);
  assert.equal(result.stats.hierarchyEdges, 4); assert.equal(result.stats.relationships, 1);
  const graph = result.documents[0].graph, floating = graph.nodes.find(n => n.label === '游离主题');
  assert.ok(!graph.edges.some(e => e.target === floating.id));
  assert.equal(graph.edges.find(e => e.label === '依赖').style, 'dashed');
  assert.ok(codes(result).includes('NOTES_NOT_IMPORTED'));
  assert.ok(codes(result).includes('LINKS_NOT_IMPORTED'));
  assert.ok(codes(result).includes('ATTACHMENTS_NOT_IMPORTED'));
  assert.ok(codes(result).includes('LAYOUT_REPLACED'));
});

test('legacy XMind XML namespaces, detached topics and end1/end2 relations', () => {
  const result = parseMindmapText(fixture('legacy.xml'), { filename: 'legacy.xml' });
  valid(result); assert.equal(result.format, 'xmind-xml');
  assert.equal(result.documents.length, 2); assert.equal(result.stats.roots, 3);
  assert.equal(result.stats.relationships, 1); assert.ok(titles(result).includes('设计 & 测试'));
});

test('authored Freeplane template and FreeMind arrowlink/rich content', () => {
  const template = parseMindmapText(fixture('freeplane-template.mm'), { filename: 'template.mm' });
  valid(template); assert.deepEqual(titles(template), ['自编模板', '主题甲', '主题乙']);
  const result = parseMindmapText(fixture('freemind.mm'), { format: 'freemind' });
  valid(result); assert.deepEqual(titles(result), ['根', '甲', '乙 加粗']);
  assert.equal(result.stats.relationships, 1);
  assert.equal(result.documents[0].graph.edges.find(e => e.label === '后续').direction, 'forward');
  assert.ok(codes(result).includes('NOTES_NOT_IMPORTED')); assert.ok(codes(result).includes('RICH_TEXT_FLATTENED'));
});

test('OPML nested outline and multiple roots', () => {
  const result = parseMindmapText(fixture('sample.opml'), { format: 'opml' });
  valid(result); assert.equal(result.documents[0].name, '提纲'); assert.equal(result.stats.nodes, 5);
  assert.equal(result.stats.roots, 2); assert.ok(codes(result).includes('LINKS_NOT_IMPORTED'));
});

test('Markdown headings/lists and indented plain text preserve hierarchy', () => {
  const result = parseMindmapText('# 项目\n- 设计\n  - 原型\n- 实现\n## 发布\n- 检查', { format: 'markdown' });
  valid(result); assert.deepEqual(titles(result), ['项目', '设计', '原型', '实现', '发布', '检查']);
  assert.equal(result.stats.hierarchyEdges, 5);
  const plain = parseMindmapText('项目\n\t设计\n\t实现', { format: 'text' });
  valid(plain); assert.equal(plain.stats.nodes, 3); assert.equal(plain.stats.roots, 1);
  assert.equal(plain.stats.hierarchyEdges, 2);
});

test('text parser assigns fresh safe IDs independently of source IDs', () => {
  const source = '[{"rootTopic":{"id":"中文 id","title":"根"},"title":"图"}]';
  const a = parseMindmapText(source), b = parseMindmapText(source);
  valid(a); assert.notEqual(a.documents[0].id, b.documents[0].id);
  assert.notEqual(a.documents[0].graph.nodes[0].id, b.documents[0].graph.nodes[0].id);
});

test('dangling source relationships are counted and explicitly warned, ambiguous duplicate IDs reject', () => {
  const data = [{ title: '图', rootTopic: { id: 'root', title: '根' }, relationships: [{ end1Id: 'root', end2Id: 'missing', title: '坏关系' }] }];
  const result = parseMindmapText(JSON.stringify(data));
  assert.equal(result.stats.droppedRelationships, 1); assert.ok(codes(result).includes('RELATIONSHIP_DROPPED')); valid(result);
  data[0].rootTopic.children = { attached: [{ id: 'root', title: '重复' }] };
  rejects(JSON.stringify(data), 'xmind-json', 'DUPLICATE_TOPIC_ID');
});

test('malformed JSON/XML, DTD/entities, duplicate XML attributes and deep XML are rejected atomically', () => {
  rejects('[{"rootTopic":', 'xmind-json', 'INVALID_JSON');
  rejects('<map><node TEXT="x"></map>', 'freemind', 'INVALID_XML');
  rejects('<!DOCTYPE map [<!ENTITY x SYSTEM "file:///etc/passwd">]><map><node TEXT="&x;"/></map>', 'freemind', 'XML_DTD_FORBIDDEN');
  rejects('<map><node TEXT="&unknown;"/></map>', 'freemind', 'INVALID_XML_ENTITY');
  rejects('<map><node TEXT="x" TEXT="y"/></map>', 'freemind', 'INVALID_XML');
  rejects('<map>' + '<node TEXT="x">'.repeat(MINDMAP_LIMITS.xmlDepth + 1) + '</node>'.repeat(MINDMAP_LIMITS.xmlDepth + 1) + '</map>', 'freemind', 'XML_TOO_DEEP');
});

test('node, edge, depth, label, input and operation payload limits reject exactly', () => {
  const data = n => JSON.stringify([{ rootTopic: { id: 'root', title: '根', children: { attached: Array.from({ length: n - 1 }, (_, i) => ({ id: `n${i}`, title: '子' })) } } }]);
  const atLimit = parseMindmapText(data(2000)); valid(atLimit); assert.equal(atLimit.stats.nodes, 2000);
  rejects(data(2001), 'xmind-json', 'TOO_MANY_TOPICS');
  const relations = Array.from({ length: 10001 }, () => ({ end1Id: 'a', end2Id: 'a' }));
  rejects(JSON.stringify([{ rootTopic: { id: 'a', title: '根' }, relationships: relations }]), 'xmind-json', 'TOO_MANY_EDGES');
  rejects('x'.repeat(2049), 'text', 'LABEL_TOO_LONG');
  rejects('x'.repeat(MINDMAP_LIMITS.inputBytes + 1), 'text', 'INPUT_TOO_LARGE');
  rejects(Array.from({ length: 1200 }, () => 'x'.repeat(2000)).join('\n'), 'text', 'OUTPUT_TOO_LARGE');
  rejects(Array.from({ length: 130 }, (_, i) => '\t'.repeat(i) + 'x').join('\n'), 'text', 'TOPICS_TOO_DEEP');
});

test('clipboard ignores ordinary text and internal graph JSON but recognizes structured text', () => {
  assert.equal(parseMindmapClipboard({ text: '普通句子', types: ['text/plain'] }), null);
  assert.equal(parseMindmapClipboard({ text: '第一段\n第二段' }), null);
  assert.equal(parseMindmapClipboard({ text: '{"nodes":[],"edges":[]}' }), null);
  const result = parseMindmapClipboard({ text: '项目\n\t设计\n\t实现', types: ['text/plain'] });
  valid(result); assert.equal(result.stats.nodes, 3);
});

test('clipboard handles safe nested HTML lists and readable custom JSON without executing markup', () => {
  const html = '<html><body><!--StartFragment--><ul><li>根<ul><li>甲 &amp; 乙</li><li><a href="https://example.invalid">子</a><script>bad()</script></li></ul></li></ul><!--EndFragment--></body></html>';
  const result = parseMindmapClipboard({ html, text: '根甲乙子' });
  valid(result); assert.deepEqual(titles(result), ['根', '甲 & 乙', '子']);
  assert.equal(result.stats.hierarchyEdges, 2); assert.ok(codes(result).includes('HTML_ACTIVE_CONTENT_IGNORED'));
  const custom = parseMindmapClipboard({ text: 'fallback', custom: { 'application/x-example-mindmap': fixture('modern.json') } });
  valid(custom); assert.equal(custom.documents.length, 2);
});
