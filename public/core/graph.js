import {adaptiveNodeSize, normalizeNodeNote, normalizeNodeAppearance, noteAnchorIsValid, nodeAppearance, measureNodeText, graphPaint, MINDMAP_ROUTINGS, EDGE_LINE_TYPES, normalizeEdgeBend, normalizeEdgeWaypoints, normalizeGroupFrame, normalizeCurveControls} from './graph-appearance.js';

import {groupHierarchy} from './graph-group-hierarchy.js';

/** Browser-compatible graph model and deliberately conservative Mermaid subset. */
export const PALETTE = Object.freeze({
  mint: Object.freeze({ fill: '#e4f2eb', stroke: '#77a991', text: '#285b46', label: '薄荷绿' }),
  blue: Object.freeze({ fill: '#e7eff9', stroke: '#87a6cf', text: '#365c88', label: '雾蓝' }),
  amber: Object.freeze({ fill: '#fcf1d9', stroke: '#d4ae61', text: '#896627', label: '暖黄' }),
  rose: Object.freeze({ fill: '#f8e7e7', stroke: '#cb999b', text: '#8d5156', label: '蔷薇' }),
  slate: Object.freeze({ fill: '#edf0f2', stroke: '#9daab2', text: '#526470', label: '岩灰' }),
  violet: Object.freeze({ fill: '#eee9f7', stroke: '#ac98ca', text: '#6e538d', label: '浅紫' }),
});

const ID = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;
const validId = value => typeof value === 'string' && ID.test(value);
const DIRECTIONS = new Set(['LR', 'RL', 'TB', 'BT']);
const PORTS = new Set(['auto', 'top', 'right', 'bottom', 'left']);
const PORT_FIELDS = ['sourcePort', 'targetPort'];
const EDGE_PRESENTATION = [...PORT_FIELDS, 'routing', 'avoidObstacles', 'stroke', 'lineType', 'bend', 'waypoints', 'curveControls'];
export function normalizeNameRouter(value) {
  if (value === null) return null;
  if (!value || typeof value !== 'object' || ![Object.prototype,null].includes(Object.getPrototypeOf(value))) fail('别名节点配置无效。');
  if (value.kind === 'anchor' && Object.keys(value).every(key=>['kind','name','docId','nodeId'].includes(key)) &&
      typeof value.name === 'string' && value.name.trim() && value.name.length <= 120 &&
      (!Object.hasOwn(value,'nodeId')||validId(value.nodeId)) &&
      (!Object.hasOwn(value,'docId')||validId(value.docId)&&validId(value.nodeId))) {
    return {kind:'anchor',name:value.name.trim(),...(value.nodeId?{nodeId:value.nodeId}:{}),...(value.docId?{docId:value.docId}:{})};
  }
  if (value.kind === 'alias' && Object.keys(value).every(key=>['kind','docId','nodeId'].includes(key)) &&
      validId(value.nodeId) && (!Object.hasOwn(value,'docId') || validId(value.docId))) {
    return {kind:'alias',nodeId:value.nodeId,...(value.docId?{docId:value.docId}:{})};
  }
  fail('别名节点配置无效。');
}

/** Resolve a route in the current project. Missing targets keep a recoverable alias. */
export function resolveNameRouter(documents, sourceDocId, route, sourceNodeId) {
  const graphDocuments=documents.filter(item=>item.mode==='graph');
  if(route?.kind==='alias'){
    const document=graphDocuments.find(item=>item.id===(route.docId||sourceDocId));
    const node=document?.graph.nodes.find(item=>item.id===route.nodeId&&item.nameRouter?.kind==='anchor');
    return node?{document,node}:null;
  }
  if(route?.kind!=='anchor'||!sourceNodeId)return null;
  const pointsBack=(node,document)=>node.nameRouter?.kind==='alias'&&node.nameRouter.nodeId===sourceNodeId&&
    (node.nameRouter.docId||document.id)===sourceDocId;
  const preferred=graphDocuments.find(item=>item.id===(route.docId||sourceDocId));
  const paired=preferred?.graph.nodes.find(node=>node.id===route.nodeId&&pointsBack(node,preferred));
  if(paired)return {document:preferred,node:paired};
  // Legacy anchors and reused aliases may not have a stored reverse link.
  for(const document of graphDocuments){
    const node=document.graph.nodes.find(item=>pointsBack(item,document));
    if(node)return {document,node};
  }
  return null;
}

function validPresentation(node) {
  if (Object.hasOwn(node, 'appearance')) normalizeNodeAppearance(node.appearance);
  if (Object.hasOwn(node, 'nameRouter')) normalizeNameRouter(node.nameRouter);
  if (Object.hasOwn(node, 'autoSize')&&typeof node.autoSize!=='boolean') fail('自适应尺寸标记无效。');
  if (Object.hasOwn(node, 'note')) normalizeNodeNote(node.note);
  return true;
}
function validEdgePresentation(edge) {
  if (Object.hasOwn(edge, 'routing') && !MINDMAP_ROUTINGS.has(edge.routing)) fail('脑图连线布局无效。');
  if (Object.hasOwn(edge, 'avoidObstacles') && typeof edge.avoidObstacles !== 'boolean') fail('自动避让设置无效。');
  if (Object.hasOwn(edge, 'stroke')) graphPaint(edge.stroke);
  if (Object.hasOwn(edge, 'lineType') && !EDGE_LINE_TYPES.has(edge.lineType)) fail('连线形状无效。');
  if (Object.hasOwn(edge, 'bend')) normalizeEdgeBend(edge.bend);
  if (Object.hasOwn(edge, 'waypoints')) normalizeEdgeWaypoints(edge.waypoints);
  if (Object.hasOwn(edge, 'curveControls')) normalizeCurveControls(edge.curveControls);
  return true;
}
const nodePresentation = node => Object.fromEntries(['appearance','nameRouter','autoSize','note'].filter(key=>Object.hasOwn(node,key)).map(key=>[key,structuredClone(node[key])]));
function reconcileNoteAnchors(graph){
  const nodes=new Map(graph.nodes.map(node=>[node.id,node])),groups=new Set(graph.groups.map(group=>group.id));
  graph.nodes=graph.nodes.map(node=>node.note?.anchor&&!noteAnchorIsValid(node.note.anchor,nodes,groups)?
    {...node,note:{style:node.note.style}}:node);
  return graph;
}
const validPorts = edge => PORT_FIELDS.every(key => !Object.hasOwn(edge, key) || PORTS.has(edge[key]));
const SHAPES = { rect: ['[', ']'], rounded: ['(', ')'], diamond: ['{', '}'], circle: ['((', '))'], stadium: ['([', '])'], cylinder: ['[(', ')]'],
  hexagon:['{{','}}'], parallelogram:['[/','/]'], subroutine:['[[',']]'] };
export const NODE_SHAPES = Object.keys(SHAPES);
const ARROWS = {
  solid: { forward: '-->', both: '<-->', none: '---' },
  dashed: { forward: '-.->', both: '<-.->', none: '-.-' },
  thick: { forward: '==>', both: '<==>', none: '===' },
};
const RESERVED = new Set(['end', 'subgraph', 'graph', 'flowchart', 'flowchart-elk', 'swimlane-beta', 'direction', 'class', 'classDef', 'style', 'linkStyle', 'click', 'default', 'interpolate', '_self', '_blank', '_parent', '_top']);
const reservedId = id => RESERVED.has(id) || RESERVED.has(id.split('-')[0]);
let idCounter = 0;

export function makeId(prefix = 'n') {
  let safe = String(prefix).replace(/[^A-Za-z0-9_]/g, '_').slice(0, 24);
  if (!/^[A-Za-z_]/.test(safe)) safe = `n_${safe}`;
  const unique = globalThis.crypto?.randomUUID?.().replace(/-/g, '').slice(0, 20)
    ?? `${Date.now().toString(36)}_${(++idCounter).toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
  return `${safe || 'n'}_${unique}`.slice(0, 64);
}

export function emptyGraph() { return { direction: 'LR', nodes: [], edges: [], groups: [] }; }

export function createNode(label = '新节点', x = 0, y = 0, patch = {}) {
  const text = String(label);
  const lines = text.split('\n');
  const estimatedWidth = Math.max(...lines.map(line => [...line].reduce((w, char) => w + (char.codePointAt(0) > 255 ? 15 : 8), 0)), 0);
  const node = {
    id: makeId('n'), label: text, x, y,
    width: Math.min(320, Math.max(152, estimatedWidth + 44)),
    height: Math.max(64, Math.min(8, lines.length) * 22 + 30),
    shape: 'rect', color: 'mint', ...patch,
  };
  return node.autoSize===true?{...node,...adaptiveNodeSize(node)}:node;
}

/** Keep imported visuals editable through the ordinary node inspector. */
export function nodeEditPatch(node, patch) {
  const result = { ...patch };
  const explicit = Object.hasOwn(patch, 'appearance');
  const selected = explicit ? patch.appearance : node?.appearance;
  let appearance = selected?{ ...selected }:null;
  if (appearance && !explicit && Object.hasOwn(patch, 'color') && PALETTE[patch.color]) appearance = { ...appearance, ...PALETTE[patch.color] };
  // Palette labels are interface copy, never stored inside appearance.
  if(appearance)delete appearance.label;
  if (appearance && !explicit && Object.hasOwn(patch, 'shape')) {
    appearance.kind = 'box';
    if (appearance.fill === 'none') appearance.fill = PALETTE[patch.color || node.color]?.fill || '#EEEEEE';
    appearance.paddingX = patch.shape === 'diamond' ? Math.max(30, appearance.paddingX || 0) : Math.max(8, appearance.paddingX || 0);
  }
  if (appearance&&(explicit || Object.hasOwn(patch, 'color') || Object.hasOwn(patch, 'shape'))) result.appearance = appearance;
  const dimensions=Object.hasOwn(patch,'width')||Object.hasOwn(patch,'height');
  if(dimensions && !Object.hasOwn(patch,'autoSize')){
    result.autoSize=false;
    return result;
  }
  if(patch.autoSize===true||node?.autoSize===true&&patch.autoSize!==false&&['label','appearance','shape','note'].some(key=>Object.hasOwn(patch,key))){
    Object.assign(result,{autoSize:true,...adaptiveNodeSize({...node,...result})});
  }else if (appearance && node?.autoSize===undefined && patch.autoSize!==false &&
    (explicit || Object.hasOwn(patch, 'label') || Object.hasOwn(patch, 'shape'))) {
    const visual = nodeAppearance({ ...node, appearance });
    const maxWidth = Object.hasOwn(patch, 'width') ? patch.width : Math.max(node.width, 320);
    const measured = measureNodeText(patch.label ?? node.label, { ...visual, maxWidth });
    if (!Object.hasOwn(patch, 'width')) result.width = Math.max(node.width, measured.width);
    result.height = Math.max(node.height, measured.height);
  }
  return result;
}

function fail(message) { throw new Error(message); }
function cloneGraph(graph) {
  return { ...graph, nodes: graph.nodes.map(n => ({ ...n })), edges: graph.edges.map(e => ({ ...e })), groups: graph.groups.map(g => ({ ...g, nodeIds: [...g.nodeIds] })) };
}

function edgePorts(edge) {
  return Object.fromEntries(EDGE_PRESENTATION.filter(key => Object.hasOwn(edge, key)).map(key => [key, edge[key]]));
}

/** Apply metadata-free source edits without discarding existing manual layout. */
export function preserveManualLayout(nextGraph, previousGraph) {
  const graph = cloneGraph(nextGraph);
  const nodes = new Map(previousGraph.nodes.map(node => [node.id, node]));
  for (const node of graph.nodes) {
    const saved = nodes.get(node.id);
    if (!saved) continue;
    const patch = Object.fromEntries(['label', 'color', 'shape'].filter(key => node[key] !== saved[key]).map(key => [key, node[key]]));
    if (Object.hasOwn(node, 'appearance')) patch.appearance = node.appearance;
    Object.assign(node, { x: saved.x, y: saved.y, width: saved.width, height: saved.height });
    for (const [key,value] of Object.entries(nodePresentation(saved))) if (!Object.hasOwn(node,key)) node[key]=value;
    Object.assign(node, nodeEditPatch(node, patch));
  }
  const remainingEdges = [...previousGraph.edges];
  for (const edge of graph.edges) {
    const match = remainingEdges.findIndex(saved => saved.source === edge.source && saved.target === edge.target);
    if (match >= 0) {
      const saved = remainingEdges.splice(match, 1)[0];
      for (const [key, value] of Object.entries(edgePorts(saved))) if (!Object.hasOwn(edge, key)) edge[key] = value;
    }
  }
  const previousGroups=new Map(previousGraph.groups.map(group=>[group.id,group]));
  for(const group of graph.groups){
    const saved=previousGroups.get(group.id);
    if(!group.frame&&saved?.frame)group.frame={...saved.frame};
    if(saved?.collection)group.collection=true;
  }
  return reconcileNoteAnchors(graph);
}

function validateGraphForExport(graph) {
  if (!graph || !DIRECTIONS.has(graph.direction) || !Array.isArray(graph.nodes) || !Array.isArray(graph.edges) || !Array.isArray(graph.groups)) fail('图形数据不完整。');
  const nodes = new Map(), edges = new Set(), groups = new Set(), grouped = new Set();
  for (const n of graph.nodes) {
    if (!validId(n.id) || nodes.has(n.id) || typeof n.label !== 'string' || !Object.hasOwn(SHAPES, n.shape) || !Object.hasOwn(PALETTE, n.color)) fail('节点标识、文字、形状或颜色无效。');
    if (![n.x, n.y, n.width, n.height].every(Number.isFinite) || n.width <= 0 || n.height <= 0) fail('节点位置或尺寸无效。');
    validPresentation(n);
    nodes.set(n.id,n);
  }
  for (const e of graph.edges) {
    if (!validId(e.id) || edges.has(e.id) || !nodes.has(e.source) || !nodes.has(e.target) || typeof e.label !== 'string' || !Object.hasOwn(ARROWS, e.style) || !Object.hasOwn(ARROWS[e.style], e.direction)) fail('连线数据无效，或引用了不存在的节点。');
    if (!validPorts(e)) fail('连线连接点无效，请使用 auto、top、right、bottom 或 left。');
    if(nodes.get(e.source).note||nodes.get(e.target).note) fail('备注节点不能连接。');
    validEdgePresentation(e);
    edges.add(e.id);
  }
  for (const g of graph.groups) {
    if (!validId(g.id) || groups.has(g.id) || typeof g.label !== 'string' || !Object.hasOwn(PALETTE, g.color) || !Array.isArray(g.nodeIds)) fail('分组数据无效。');
    if(Object.hasOwn(g,'collection')&&typeof g.collection!=='boolean')fail('Collection 标记必须为布尔值。');
    if(g.parentId!==undefined&&g.parentId!==null&&!validId(g.parentId))fail('上级分组标识无效。');
    groups.add(g.id);
    if (Object.hasOwn(g,'frame')) normalizeGroupFrame(g.frame);
    for (const id of g.nodeIds) {
      if (!nodes.has(id)) fail('分组引用了不存在的节点。');
      if (grouped.has(id)) fail('一个节点只能属于一个分组；请先移出原分组。');
      grouped.add(id);
    }
  }
  for(const node of graph.nodes)if(node.note?.anchor&&!noteAnchorIsValid(node.note.anchor,nodes,groups))fail('备注依附对象不存在或不可用。');
  groupHierarchy(graph.groups);
}

function escapeLabel(value) {
  return String(value).replace(/[&"#<>\[\](){}|;`\\\r\n]/g, char => char === '\n' ? '<br/>' : `#${char.codePointAt(0)};`);
}

function paletteStyle(color) {
  const { fill, stroke, text } = PALETTE[color];
  return `fill:${fill},stroke:${stroke},color:${text}`;
}

// A compact change detector for visible labels, not a security or identity hash.
function sourceLabelHash(label) {
  let hash = 2166136261;
  for (let i = 0; i < label.length; i++) hash = Math.imul(hash ^ label.charCodeAt(i), 16777619);
  return `${label.length}:${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

export function serializeMermaid(graph, { metadata = true, fenced = false } = {}) {
  validateGraphForExport(graph);
  const usedIds = new Set();
  const alias = (id, prefix, index) => {
    let result = id;
    if (!/^[A-Za-z_][A-Za-z0-9_]*(?:-[A-Za-z0-9_]+)*$/.test(id) || reservedId(id) || usedIds.has(id)) result = `lw_${prefix}_${index}`;
    while (usedIds.has(result)) result = `_${result}`;
    usedIds.add(result); return result;
  };
  const nodeIds = new Map(graph.nodes.map((n, i) => [n.id, alias(n.id, 'n', i)]));
  const groupIds = new Map(graph.groups.map((g, i) => [g.id, alias(g.id, 'g', i)]));
  const lines = [`flowchart ${graph.direction}`];
  const usedColors = new Set();
  for (const n of graph.nodes) {
    const [open, close] = SHAPES[n.shape];
    lines.push(`  ${nodeIds.get(n.id)}${open}"${escapeLabel(n.label)}"${close}:::${n.color}`);
    usedColors.add(n.color);
  }
  const {children}=groupHierarchy(graph.groups);
  function emitGroup(group,indent){
    lines.push(`${indent}subgraph ${groupIds.get(group.id)}["${escapeLabel(group.label)}"]`);
    for(const id of group.nodeIds)lines.push(`${indent}  ${nodeIds.get(id)}`);
    for(const child of children.get(group.id)||[])emitGroup(child,indent+'  ');
    lines.push(indent+'end');
  }
  for(const group of children.get(null)||[])emitGroup(group,'  ');
  for (const e of graph.edges) {
    const label = e.label ? `|"${escapeLabel(e.label)}"|` : '';
    lines.push(`  ${nodeIds.get(e.source)} ${ARROWS[e.style][e.direction]}${label} ${nodeIds.get(e.target)}`);
  }
  for (const color of usedColors) lines.push(`  classDef ${color} ${paletteStyle(color)}`);
  for (const group of graph.groups) lines.push(`  style ${groupIds.get(group.id)} ${paletteStyle(group.color)}`);
  if (metadata) {
    const layout = {
      version: 1,
      nodes: graph.nodes.map(n => ({ key: nodeIds.get(n.id), id: n.id, x: n.x, y: n.y, width: n.width, height: n.height, ...nodePresentation(n), ...(n.appearance||n.autoSize ? { appearanceBase: { color: n.color, shape: n.shape, labelHash: sourceLabelHash(n.label) } } : {}) })),
      edges: graph.edges.map(e => ({ id: e.id, source: nodeIds.get(e.source), target: nodeIds.get(e.target), ...edgePorts(e) })),
      groups: graph.groups.map(g => ({ key: groupIds.get(g.id), id: g.id, ...(g.frame?{frame:g.frame}:{}),...(Object.hasOwn(g,'collection')?{collection:g.collection}:{}),...(Object.hasOwn(g,'parentId')?{parentId:g.parentId}:{}) })),
    };
    lines.push(`%% linkweave:${JSON.stringify(layout)}`);
  }
  const source = lines.join('\n');
  return fenced ? `\`\`\`mermaid\n${source}\n\`\`\`` : source;
}

/** Offsets refer to source content, excluding fence lines, in the original string. */
export function extractMermaidBlocks(text) {
  text = String(text);
  const blocks = [];
  let fence = null;
  const linePattern = /[^\r\n]*(?:\r\n|\n|\r|$)/g;
  for (const match of text.matchAll(linePattern)) {
    if (!match[0]) continue;
    const line = match[0].replace(/[\r\n]+$/, '');
    if (!fence) {
      const opening = /^ {0,3}(`{3,}|~{3,})([^\r\n]*)$/.exec(line);
      if (opening) fence = { char: opening[1][0], length: opening[1].length, mermaid: /^mermaid\s*$/i.test(opening[2].trim()), start: match.index + match[0].length };
    } else {
      const closing = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
      if (closing && closing[1][0] === fence.char && closing[1].length >= fence.length) {
        if (fence.mermaid) blocks.push({ source: text.slice(fence.start, match.index), start: fence.start, end: match.index });
        fence = null;
      }
    }
  }
  return blocks;
}

function splitStatements(text) {
  const statements = [];
  let current = '', quote = false, pipe = false;
  const brackets = [];
  const flush = () => { if (current.trim()) statements.push(current.trim()); current = ''; };
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '"') { quote = !quote; current += char; continue; }
    if (quote) { current += char; continue; }
    if (!brackets.length && char === '|') { pipe = !pipe; current += char; continue; }
    if (!pipe) {
      if (!brackets.length && char === '%' && text[i + 1] === '%') {
        if (/^%%\s*\{/.test(text.slice(i))) fail('此图包含 Mermaid 配置指令，请在源码模式中保留并预览。');
        while (i < text.length && text[i] !== '\n' && text[i] !== '\r') i++;
        flush(); continue;
      }
      if ('[({'.includes(char)) brackets.push(char);
      else if ('])}'.includes(char)) {
        const expected = { ']': '[', ')': '(', '}': '{' }[char];
        if (brackets.pop() !== expected) fail('节点括号不匹配，请检查 Mermaid 源码。');
      }
      if (!brackets.length && (char === ';' || char === '\n' || char === '\r')) { flush(); continue; }
    }
    current += char;
  }
  if (quote || pipe || brackets.length) fail('文字、连线标签或节点括号尚未闭合。');
  flush(); return statements;
}

const ENTITIES = { quot: '"', amp: '&', lt: '<', gt: '>', apos: "'", nbsp: '\u00a0', copy: '©', reg: '®', trade: '™', hellip: '…', ndash: '–', mdash: '—', laquo: '«', raquo: '»', bull: '•', times: '×', divide: '÷', hearts: '♥' };
function decodeLabel(raw) {
  let text = raw.trim();
  if (text.startsWith('"')) {
    if (!text.endsWith('"') || text.length < 2) fail('文字引号尚未闭合。');
    text = text.slice(1, -1);
  } else if (text.includes('"')) fail('请使用成对的双引号包裹特殊文字。');
  if (text.includes('`')) fail('Markdown 富文本标签暂以源码模式保留。');
  text = text.replace(/<br\s*\/?>/gi, '\n');
  if (/<\/?[A-Za-z][^>]*>/.test(text)) fail('HTML 富文本标签暂以源码模式保留。');
  return text.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z][a-z0-9]+));|#(\d+|[a-z][a-z0-9]+);/gi, (match, decimal, hex, named, mermaid) => {
    const token = decimal ?? hex ?? named ?? mermaid;
    if (decimal !== undefined || hex !== undefined || /^\d+$/.test(token)) {
      const code = Number.parseInt(token, hex !== undefined ? 16 : 10);
      if (code <= 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) fail('文字包含无效的字符编码。');
      return String.fromCodePoint(code);
    }
    if (!Object.hasOwn(ENTITIES, token.toLowerCase())) fail(`暂不支持字符实体 ${match}，请保留源码模式。`);
    return ENTITIES[token.toLowerCase()];
  });
}

function styleColor(raw) {
  const declarations = Object.create(null);
  for (const item of raw.split(',')) {
    const match = /^\s*(fill|stroke|color)\s*:\s*(#[0-9a-f]{6})\s*$/i.exec(item);
    if (!match || Object.hasOwn(declarations, match[1].toLowerCase())) fail('自定义 CSS 样式超出可视编辑范围，请保留源码模式。');
    declarations[match[1].toLowerCase()] = match[2].toLowerCase();
  }
  const entry = Object.entries(PALETTE).find(([, p]) => p.fill === declarations.fill && p.stroke === declarations.stroke && p.text === declarations.color);
  if (!entry) fail('此自定义颜色不属于编辑器调色板，请保留源码模式以保留样式。');
  return entry[0];
}

class StatementReader {
  constructor(source, addNode, addClass) { this.source = source; this.pos = 0; this.addNode = addNode; this.addClass = addClass; }
  space() { while (/\s/.test(this.source[this.pos] ?? '') && this.pos < this.source.length) this.pos++; }
  done() { this.space(); return this.pos >= this.source.length; }
  id() {
    this.space(); const start = this.pos;
    if (!/[A-Za-z_]/.test(this.source[this.pos] ?? '') || this.pos >= this.source.length) fail('节点标识须使用英文字母、数字、下划线或连字符。');
    this.pos++;
    while (this.pos < this.source.length && /[A-Za-z0-9_-]/.test(this.source[this.pos])) {
      if (this.source.startsWith('--', this.pos) || this.source.startsWith('-.', this.pos)) break;
      this.pos++;
    }
    const id = this.source.slice(start, this.pos);
    if (!ID.test(id) || reservedId(id)) fail(`不支持的节点标识：${id}。`);
    return id;
  }
  node() {
    const id = this.id(); this.space();
    let shape, label;
    const remaining = this.source.slice(this.pos);
    if (/^(?:\(\(\(|\(-|\[\||\[\\|>)/.test(remaining)) fail('此节点形状暂以源码模式保留。');
    for (const [name, [open, close]] of Object.entries(SHAPES).sort((a, b) => b[1][0].length - a[1][0].length)) {
      if (!this.source.startsWith(open, this.pos)) continue;
      shape = name; this.pos += open.length; this.space(); const start = this.pos;
      if (this.source[this.pos] === '"') {
        this.pos++;
        while (this.pos < this.source.length && this.source[this.pos] !== '"') this.pos++;
        if (this.pos === this.source.length) fail('节点文字引号尚未闭合。');
        this.pos++; label = decodeLabel(this.source.slice(start, this.pos)); this.space();
      } else {
        const end = this.source.indexOf(close, this.pos);
        if (end < 0) fail('节点括号尚未闭合。');
        const raw = this.source.slice(this.pos, end);
        if (/[\[\](){}]/.test(raw) || /[/\\]$/.test(raw.trimEnd())) fail('请将含括号或特殊结尾的节点文字放在双引号中。');
        label = decodeLabel(raw); this.pos = end;
      }
      if (!this.source.startsWith(close, this.pos)) fail('节点形状不在可视编辑支持范围内。');
      this.pos += close.length; break;
    }
    this.addNode(id, shape, label); this.space();
    if (this.source.startsWith(':::', this.pos)) {
      this.pos += 3; const className = this.id(); this.addClass(id, className);
    }
    return id;
  }
  nodes() {
    const ids = [this.node()];
    for (;;) { this.space(); if (this.source[this.pos] !== '&') break; this.pos++; ids.push(this.node()); }
    return [...new Set(ids)];
  }
  edge() {
    this.space();
    const direct = /^(<-\.->|<-->|<==>|-\.->|-->|==>|-\.-|---|===|<--|<==)/.exec(this.source.slice(this.pos));
    let token, label = '';
    if (direct) {
      token = direct[1]; this.pos += token.length;
      if (['---', '===', '-.-'].includes(token) && /^[ox]/.test(this.source.slice(this.pos))) fail('圆点或叉号连线暂以源码模式保留。');
    }
    else {
      const open = /^(--|==|-\.)/.exec(this.source.slice(this.pos));
      if (!open) fail('此连线或语句暂不支持可视编辑。');
      this.pos += open[1].length; const start = this.pos; let quote = false; let close;
      for (; this.pos < this.source.length; this.pos++) {
        if (this.source[this.pos] === '"') { quote = !quote; continue; }
        if (!quote) {
          const pattern = open[1] === '--' ? /^(-->|---)/ : open[1] === '==' ? /^(==>|===)/ : /^(\.->|\.-)/;
          close = pattern.exec(this.source.slice(this.pos));
          if (close) break;
        }
      }
      if (!close) fail('带文字的连线缺少结束箭头。');
      label = decodeLabel(this.source.slice(start, this.pos));
      token = open[1] === '-.' ? `-${close[1]}` : close[1];
      this.pos += close[1].length;
    }
    this.space();
    if (this.source[this.pos] === '|') {
      if (label) fail('同一条连线不能同时使用两种标签写法。');
      this.pos++; const start = this.pos; let quote = false;
      while (this.pos < this.source.length) {
        const char = this.source[this.pos];
        if (char === '"') quote = !quote;
        else if (char === '|' && !quote) break;
        this.pos++;
      }
      if (this.pos === this.source.length) fail('连线标签尚未闭合。');
      label = decodeLabel(this.source.slice(start, this.pos)); this.pos++;
    }
    if (/^[-.=<>]/.test(this.source.slice(this.pos).trimStart())) fail('此箭头长度或标记暂以源码模式保留。');
    const style = token.includes('=') ? 'thick' : token.includes('.') ? 'dashed' : 'solid';
    const reverse = token.startsWith('<') && !token.endsWith('>');
    const direction = token.startsWith('<') && token.endsWith('>') ? 'both' : token.endsWith('>') || reverse ? 'forward' : 'none';
    return { label, style, direction, reverse };
  }
}

function readMetadata(text, warnings) {
  const matches = [...text.matchAll(/^\s*%%\s*linkweave:(.*)$/gm)];
  if (!matches.length) return null;
  try {
    if (matches.length !== 1) throw new Error();
    const value = JSON.parse(matches[0][1]);
    if (value.version !== 1 || !Array.isArray(value.nodes) || !Array.isArray(value.edges) || !Array.isArray(value.groups)) throw new Error();
    const nodeKeys = new Set(), nodeIds = new Set(), edgeIds = new Set(), groupKeys = new Set(), groupIds = new Set();
    for (const n of value.nodes) {
      if (!validId(n.key) || !validId(n.id) || nodeKeys.has(n.key) || nodeIds.has(n.id) || ![n.x, n.y, n.width, n.height].every(Number.isFinite) || Math.abs(n.x) > 100000 || Math.abs(n.y) > 100000 || n.width < 16 || n.height < 16 || n.width > 4096 || n.height > 4096) throw new Error();
      validPresentation(n);
      if (Object.hasOwn(n, 'appearanceBase')) {
        const base = n.appearanceBase;
        if (!base || typeof base !== 'object' || Array.isArray(base) || !Object.hasOwn(PALETTE, base.color) || !Object.hasOwn(SHAPES, base.shape) || typeof base.labelHash !== 'string' || base.labelHash.length > 20 || !/^\d{1,7}:[a-f0-9]{8}$/.test(base.labelHash) || Object.keys(base).some(key => !['color', 'shape', 'labelHash'].includes(key))) throw new Error();
      }
      nodeKeys.add(n.key); nodeIds.add(n.id);
    }
    for (const e of value.edges) {
      if (!validId(e.id) || edgeIds.has(e.id) || !nodeKeys.has(e.source) || !nodeKeys.has(e.target) || !validPorts(e)) throw new Error();
      validEdgePresentation(e);
      edgeIds.add(e.id);
    }
    for (const g of value.groups) {
      if (!validId(g.key) || !validId(g.id) || groupKeys.has(g.key) || groupIds.has(g.id)) throw new Error();
      if(Object.hasOwn(g,'collection')&&typeof g.collection!=='boolean')throw new Error();
      if(g.parentId!==undefined&&g.parentId!==null&&!validId(g.parentId))throw new Error();
      groupKeys.add(g.key); groupIds.add(g.id);
      if (Object.hasOwn(g,'frame'))normalizeGroupFrame(g.frame);
    }
    groupHierarchy(value.groups);
    return value;
  } catch {
    warnings.push('布局注释无效，已按可见源码重新布局；节点与连线内容仍完整保留。'); return null;
  }
}

function applyMetadata(graph, metadata, warnings) {
  if (!metadata) return { graph, applied: false };
  const byKey = new Map(metadata.nodes.map(n => [n.key, n]));
  const targetIds = graph.nodes.map(n => byKey.get(n.id)?.id ?? n.id);
  if (new Set(targetIds).size !== targetIds.length) {
    warnings.push('布局注释中的标识与新节点冲突，已忽略该布局注释。'); return { graph, applied: false };
  }
  const idMap = new Map(graph.nodes.map((n, i) => [n.id, targetIds[i]]));
  const remainingEdges = [...metadata.edges]; const usedEdgeIds = new Set();
  const reservedEdgeIds = new Set(metadata.edges.map(e => e.id)); let freshEdge = 0;
  graph.edges = graph.edges.map(e => {
    const match = remainingEdges.findIndex(m => m.source === e.source && m.target === e.target);
    const saved = match >= 0 ? remainingEdges.splice(match, 1)[0] : null;
    let id = saved ? saved.id : e.id;
    while (usedEdgeIds.has(id) || (match < 0 && reservedEdgeIds.has(id))) id = `e_new_${++freshEdge}`;
    usedEdgeIds.add(id);
    return { ...e, ...(saved ? edgePorts(saved) : {}), id, source: idMap.get(e.source), target: idMap.get(e.target) };
  });
  let applied = false;
  graph.nodes = graph.nodes.map(n => {
    const saved = byKey.get(n.id);
    if (!saved) return n;
    applied = true;
    const restored = { ...n, id: saved.id, x: saved.x, y: saved.y, width: saved.width, height: saved.height, ...nodePresentation(saved) };
    if (saved.appearanceBase) {
      const edits = Object.fromEntries(['color', 'shape'].filter(key => n[key] !== saved.appearanceBase[key]).map(key => [key, n[key]]));
      const labelChanged=sourceLabelHash(n.label)!==saved.appearanceBase.labelHash;
      if(labelChanged)edits.label=n.label;
      const patch=nodeEditPatch(restored,edits);
      if(labelChanged&&saved.autoSize===undefined&&patch.appearance!==null&&restored.appearance){
        const visual=nodeAppearance({...restored,...patch});
        patch.width=saved.width;
        patch.height=Math.min(4096,Math.max(saved.height,measureNodeText(n.label,{...visual,maxWidth:saved.width}).height));
      }
      Object.assign(restored,patch);
    }
    return restored;
  });
  const order = new Map(metadata.nodes.map((n, i) => [n.id, i]));
  graph.nodes.sort((a, b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity));
  const groupMap = new Map(metadata.groups.map(g => [g.key, g.id]));
  const groupMetadata = new Map(metadata.groups.map(g=>[g.key,g]));
  const groupTargets = graph.groups.map(g => groupMap.get(g.id) ?? g.id);
  const applyGroupIds=new Set(groupTargets).size===groupTargets.length;
  if (!applyGroupIds) warnings.push('部分分组标识与布局注释冲突，保留源码中的分组标识。');
  graph.groups = graph.groups.map((g, i) => {
    const saved=groupMetadata.get(g.id),parentId=g.parentId&&(applyGroupIds?groupMap.get(g.parentId)||g.parentId:g.parentId);
    return {...g,id:applyGroupIds?groupTargets[i]:g.id,nodeIds:g.nodeIds.map(id=>idMap.get(id)),
      ...(saved?.frame?{frame:saved.frame}:{}),...(Object.hasOwn(saved||{},'collection')?{collection:saved.collection}:{}),
      ...(parentId||saved?.parentId===null?{parentId:parentId??null}:{})};
  });
  const groupOrder=new Map(metadata.groups.map((g,i)=>[g.id,i]));
  graph.groups.sort((a,b)=>(groupOrder.get(a.id)??Infinity)-(groupOrder.get(b.id)??Infinity));
  return { graph:reconcileNoteAnchors(graph), applied };
}

export function parseMermaid(input) {
  const warnings = [];
  try {
    if (typeof input !== 'string' || input.length > 2_000_000) fail('请输入不超过 2 MB 的 Mermaid 源码。');
    const blocks = extractMermaidBlocks(input);
    if (blocks.length > 1) fail('文件包含多个 Mermaid 图，请分别导入为文档。');
    const text = (blocks.length === 1 ? blocks[0].source : input).replace(/^\uFEFF/, '');
    const metadata = readMetadata(text, warnings);
    const statements = splitStatements(text);
    const header = /^(?:flowchart|graph)\s+(LR|RL|TB|BT|TD)(?:\s+([\s\S]+))?$/.exec(statements.shift() ?? '');
    if (!header) fail('当前可视编辑支持 flowchart / graph；此内容请在源码模式预览。');
    if (header[2]) statements.unshift(header[2]);
    let graph = { ...emptyGraph(), direction: header[1] === 'TD' ? 'TB' : header[1] };
    const nodes = new Map(), groups = new Map(), classes = new Map(), styles = [], membership = new Map();
    let currentGroup = null;
    const addNode = (id, shape, label) => {
      if (groups.has(id)) fail('连线连接到分组的语法暂以源码模式保留。');
      if (!nodes.has(id)) {
        if (nodes.size >= 2000) fail('节点数量超过可视编辑上限 2000。');
        const node = createNode(label ?? id, 0, 0, { id, ...(shape ? { shape } : {}) });
        nodes.set(id, node); graph.nodes.push(node);
      } else if (shape) { Object.assign(nodes.get(id), { shape, label }); }
      if (currentGroup) {
        if (membership.has(id) && membership.get(id) !== currentGroup.id) fail('节点属于多个分组，暂以源码模式保留。');
        membership.set(id, currentGroup.id);
        if (!currentGroup.nodeIds.includes(id)) currentGroup.nodeIds.push(id);
      }
    };
    const addClass = (id, className) => styles.push({ ids: [id], className });
    for (const statement of statements) {
      if (statement === 'end') { if (!currentGroup) fail('存在没有对应分组的 end。'); currentGroup = groups.get(currentGroup.parentId) || null; continue; }
      if (/^subgraph\b/.test(statement)) {
        if (groups.size >= 500) fail('分组数量超过可视编辑上限 500。');
        const match = /^subgraph\s+([A-Za-z_][A-Za-z0-9_-]{0,63})(?:\s*\[([\s\S]*)\])?$/.exec(statement);
        if (!match || reservedId(match[1]) || groups.has(match[1]) || nodes.has(match[1])) fail('此分组标识或标题写法暂以源码模式保留。');
        currentGroup = { id: match[1], label: match[2] === undefined ? match[1] : decodeLabel(match[2]), nodeIds: [], color: 'slate',
          ...(currentGroup?{parentId:currentGroup.id}:{}) };
        groups.set(currentGroup.id, currentGroup); graph.groups.push(currentGroup); continue;
      }
      if (/^classDef\b/.test(statement)) {
        const match = /^classDef\s+([A-Za-z_][A-Za-z0-9_, -]*)\s+(.+)$/.exec(statement);
        if (!match) fail('样式类定义无效。');
        const color = styleColor(match[2]);
        for (const name of match[1].split(',').map(n => n.trim())) { if (!ID.test(name)) fail('样式类名无效。'); classes.set(name, color); }
        continue;
      }
      if (/^class\b/.test(statement)) {
        const match = /^class\s+([A-Za-z_][A-Za-z0-9_, -]*)\s+([A-Za-z_][A-Za-z0-9_-]*)$/.exec(statement);
        if (!match) fail('此样式类应用写法暂不支持。');
        styles.push({ ids: match[1].split(',').map(id => id.trim()), className: match[2] }); continue;
      }
      if (/^style\b/.test(statement)) {
        const match = /^style\s+([A-Za-z_][A-Za-z0-9_-]*)\s+(.+)$/.exec(statement);
        if (!match) fail('此样式语句暂不支持。');
        styles.push({ ids: [match[1]], color: styleColor(match[2]) }); continue;
      }
      if (/^(?:click|linkStyle|direction|accTitle|accDescr)\b/.test(statement)) fail('此语句包含可视编辑不能完整保留的行为或样式，请使用源码模式。');
      const reader = new StatementReader(statement, addNode, addClass);
      let sources = reader.nodes();
      while (!reader.done()) {
        const { reverse, ...properties } = reader.edge();
        const targets = reader.nodes();
        for (const source of sources) for (const target of targets) {
          if (graph.edges.length >= 10000) fail('连线数量超过可视编辑上限 10000。');
          graph.edges.push({ id: `e_${graph.edges.length + 1}`, source: reverse ? target : source, target: reverse ? source : target, ...properties });
        }
        sources = targets;
      }
    }
    if (currentGroup) fail('分组缺少 end 结束语句。');
    if (classes.has('default')) for (const n of graph.nodes) n.color = classes.get('default');
    for (const style of styles) {
      const color = style.color ?? classes.get(style.className);
      if (!color) fail(`找不到样式类 ${style.className}，请保留源码模式。`);
      for (const id of style.ids) {
        const item = nodes.get(id) ?? groups.get(id);
        if (!item) fail(`样式引用了不存在的节点或分组 ${id}。`);
        item.color = color;
      }
    }
    const restored = applyMetadata(autoLayout(graph), metadata, warnings);
    return { graph: restored.graph, warnings, unsupported: false, hasLayout: restored.applied };
  } catch (error) {
    const message = error instanceof Error ? error.message : '此 Mermaid 源码暂不支持可视编辑。';
    return { graph: null, warnings: [...warnings, message], unsupported: true, hasLayout: false, error: message };
  }
}

function disjointSet(ids) {
  const parent = new Map(ids.map(id => [id, id]));
  function find(id) { let root = id; while (parent.get(root) !== root) root = parent.get(root); while (parent.get(id) !== id) { const next = parent.get(id); parent.set(id, root); id = next; } return root; }
  function union(a, b) { a = find(a); b = find(b); if (a === b) return false; parent.set(b, a); return true; }
  return { find, union };
}

function containsDirectedCycle(ids, edges) {
  const degrees = new Map(ids.map(id => [id, 0])), outgoing = new Map(ids.map(id => [id, []]));
  for (const [from, to] of edges) { outgoing.get(from).push(to); degrees.set(to, degrees.get(to) + 1); }
  const queue = ids.filter(id => !degrees.get(id)); let seen = 0;
  for (let cursor = 0; cursor < queue.length; cursor++) {
    const id = queue[cursor]; seen++;
    for (const next of outgoing.get(id)) { degrees.set(next, degrees.get(next) - 1); if (!degrees.get(next)) queue.push(next); }
  }
  return seen !== ids.length;
}

/** Completeness ignores arrow orientation; DAG requires exclusively forward arrows. */
export function analyzeGraph(graph) {
  const ids = graph.nodes.map(n => n.id), valid = new Set(ids);
  const edges = graph.edges.filter(e => valid.has(e.source) && valid.has(e.target));
  const connected = disjointSet(ids), undirected = disjointSet(ids), pairs = new Set();
  let hasCycle = false;
  for (const e of edges) {
    connected.union(e.source, e.target);
    if (e.source !== e.target) pairs.add(JSON.stringify([e.source, e.target].sort()));
    if (e.direction === 'none' && !undirected.union(e.source, e.target)) hasCycle = true;
  }
  const componentIds = [...new Set(ids.map(undirected.find))]; const arcs = [];
  for (const e of edges) if (e.direction !== 'none') {
    const from = undirected.find(e.source), to = undirected.find(e.target);
    arcs.push([from, to]); if (e.direction === 'both') arcs.push([to, from]);
  }
  hasCycle ||= containsDirectedCycle(componentIds, arcs);
  return {
    nodeCount: ids.length, edgeCount: edges.length, hasCycle,
    isDAG: edges.every(e => e.direction === 'forward') && !hasCycle,
    isComplete: ids.length > 1 && pairs.size === ids.length * (ids.length - 1) / 2,
    components: new Set(ids.map(connected.find)).size,
  };
}

export function layerRanks(graph) {
  const ids = graph.nodes.map(n => n.id), adjacency = new Map(ids.map(id => [id, []])), reverse = new Map(ids.map(id => [id, []]));
  const add = (a, b) => { if (adjacency.has(a) && adjacency.has(b)) { adjacency.get(a).push(b); reverse.get(b).push(a); } };
  for (const e of graph.edges) { add(e.source, e.target); if (e.direction !== 'forward') add(e.target, e.source); }
  // Iterative Kosaraju keeps large/cyclic imports away from the JS call-stack limit.
  const seen = new Set(), finish = [];
  for (const start of ids) if (!seen.has(start)) {
    seen.add(start); const stack = [[start, 0]];
    while (stack.length) {
      const frame = stack[stack.length - 1], neighbors = adjacency.get(frame[0]);
      if (frame[1] < neighbors.length) { const next = neighbors[frame[1]++]; if (!seen.has(next)) { seen.add(next); stack.push([next, 0]); } }
      else { finish.push(frame[0]); stack.pop(); }
    }
  }
  const component = new Map(); let count = 0;
  for (const start of finish.reverse()) if (!component.has(start)) {
    component.set(start, count); const stack = [start];
    while (stack.length) for (const next of reverse.get(stack.pop())) if (!component.has(next)) { component.set(next, count); stack.push(next); }
    count++;
  }
  const out = Array.from({ length: count }, () => new Set()), indegree = Array(count).fill(0), rank = Array(count).fill(0);
  for (const [id, neighbors] of adjacency) for (const next of neighbors) {
    const a = component.get(id), b = component.get(next);
    if (a !== b && !out[a].has(b)) { out[a].add(b); indegree[b]++; }
  }
  const queue = indegree.map((n, i) => n ? -1 : i).filter(i => i >= 0);
  for (let cursor = 0; cursor < queue.length; cursor++) for (const next of out[queue[cursor]]) {
    rank[next] = Math.max(rank[next], rank[queue[cursor]] + 1);
    if (--indegree[next] === 0) queue.push(next);
  }
  return new Map(ids.map(id => [id, rank[component.get(id)]]));
}

function fitLayout(graph, mode) {
  const bounds = ['x', 'y'].map(axis => ({ axis, min: Math.min(...graph.nodes.map(n => n[axis])), max: Math.max(...graph.nodes.map(n => n[axis])) }));
  if (bounds.some(b => b.max - b.min > 200000)) {
    // Very long chains cannot retain node sizes in the permitted coordinate range.
    // A grid keeps every node usable and the result persistable in shared projects.
    if (mode !== 'grid') return arrangeNodes(graph, 'grid');
    fail('节点尺寸过大，无法在画布坐标范围内完成布局。');
  }
  for (const { axis, min, max } of bounds) if (min < -100000 || max > 100000) {
    const offset = -(min + max) / 2;
    for (const n of graph.nodes) n[axis] += offset;
  }
  return graph;
}

function arrangeNodes(result, mode) {
  const {nodes} = result;
  if (!nodes.length) return result;
  const margin = 80;
  if (mode === 'circle') {
    const maxSize = Math.max(...nodes.map(n => Math.hypot(n.width, n.height)));
    const radius = nodes.length === 1 ? 0 : Math.max(180, (maxSize + 54) / (2 * Math.sin(Math.PI / nodes.length)));
    const center = margin + radius + maxSize / 2;
    nodes.forEach((n, i) => { const angle = -Math.PI / 2 + i * 2 * Math.PI / nodes.length; n.x = Math.round(center + radius * Math.cos(angle) - n.width / 2); n.y = Math.round(center + radius * Math.sin(angle) - n.height / 2); });
    return fitLayout(result, mode);
  }
  if (mode === 'grid') {
    const columns = Math.ceil(Math.sqrt(nodes.length)), rows = Math.ceil(nodes.length / columns);
    const widths = Array(columns).fill(0), heights = Array(rows).fill(0);
    nodes.forEach((n, i) => { widths[i % columns] = Math.max(widths[i % columns], n.width); heights[Math.floor(i / columns)] = Math.max(heights[Math.floor(i / columns)], n.height); });
    const xs = [margin], ys = [margin];
    for (let i = 1; i < columns; i++) xs[i] = xs[i - 1] + widths[i - 1] + 80;
    for (let i = 1; i < rows; i++) ys[i] = ys[i - 1] + heights[i - 1] + 64;
    nodes.forEach((n, i) => { n.x = xs[i % columns]; n.y = ys[Math.floor(i / columns)]; });
    return fitLayout(result, mode);
  }
  const ranks = layerRanks(result), layers = [];
  for (const n of nodes) { const rank = ranks.get(n.id); (layers[rank] ??= []).push(n); }
  const horizontal = result.direction === 'LR' || result.direction === 'RL';
  const majorSize = horizontal ? 'width' : 'height', minorSize = horizontal ? 'height' : 'width';
  const major = horizontal ? 'x' : 'y', minor = horizontal ? 'y' : 'x';
  const crossSizes = layers.map(layer => layer.reduce((sum, n) => sum + n[minorSize], 0) + Math.max(0, layer.length - 1) * 56);
  const crossMax = Math.max(...crossSizes); let position = margin;
  layers.forEach((layer, i) => {
    const size = Math.max(...layer.map(n => n[majorSize])); let cross = margin + (crossMax - crossSizes[i]) / 2;
    for (const n of layer) { n[major] = Math.round(position + (size - n[majorSize]) / 2); n[minor] = Math.round(cross); cross += n[minorSize] + 56; }
    position += size + 100;
  });
  if (result.direction === 'RL' || result.direction === 'BT') {
    const extent = position - 100 + margin;
    for (const n of nodes) n[major] = extent - n[major] - n[majorSize];
  }
  return fitLayout(result, mode);
}

export function autoLayout(graph, mode = 'layered') {
  if (!['layered', 'circle', 'grid'].includes(mode)) fail('未知的布局方式。');
  const result = cloneGraph(graph);
  const nodes = new Map(result.nodes.map(node=>[node.id,node]));
  const groups = new Map(result.groups.map(group=>[group.id,group]));
  const notes = result.nodes.filter(node=>node.note?.anchor && noteAnchorIsValid(node.note.anchor,nodes,groups));
  if (!notes.length) return arrangeNodes(result,mode);

  const anchored = new Set(notes.map(node=>node.id));
  const followers = notes.filter(node=>node.note.anchor.kind==='node').map(node=>{
    const anchor = nodes.get(node.note.anchor.id);
    return {node,anchor,x:node.x-anchor.x,y:node.y-anchor.y};
  });
  arrangeNodes({...result,nodes:result.nodes.filter(node=>!anchored.has(node.id))},mode);

  // Fit each anchor and all its notes together without reducing their offsets.
  const fitAnchor = (position, offset) => Math.max(-100000-Math.min(0,offset),Math.min(position,100000-Math.max(0,offset)));
  for (const {anchor,x,y} of followers) {
    anchor.x = fitAnchor(anchor.x,x);
    anchor.y = fitAnchor(anchor.y,y);
  }
  for (const {node,anchor,x,y} of followers) {
    node.x = anchor.x+x;
    node.y = anchor.y+y;
  }
  return result;
}

export function createTemplate(kind = 'welcome') {
  if (kind === 'blank') return emptyGraph();
  const n = (id, label, x, y, shape = 'rect', color = 'mint', width = 168) => createNode(label, x, y, { id, width, height: 68, shape, color });
  const e = (id, source, target, label = '', direction = 'forward', style = 'solid') => ({ id, source, target, label, direction, style });
  if (kind === 'dag') return autoLayout({
    direction: 'LR', nodes: [n('need', '明确需求', 0, 0, 'stadium'), n('plan', '设计方案', 0, 0, 'rounded', 'blue'), n('build', '开发实现', 0, 0), n('review', '团队评审', 0, 0, 'diamond', 'amber'), n('test', '验证结果', 0, 0, 'rounded', 'violet'), n('ship', '交付成果', 0, 0, 'stadium')],
    edges: [e('d1', 'need', 'plan'), e('d2', 'plan', 'build'), e('d3', 'plan', 'review'), e('d4', 'build', 'test'), e('d5', 'review', 'test'), e('d6', 'test', 'ship')], groups: [],
  });
  if (kind === 'complete') {
    const nodes = ['设计', '产品', '研发', '运营', '用户'].map((label, i) => n(`person${i}`, label, 0, 0, 'circle', Object.keys(PALETTE)[i], 96));
    for (const item of nodes) item.height = 96;
    const edges = []; for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) edges.push(e(`c${i}_${j}`, nodes[i].id, nodes[j].id, '', 'none'));
    return autoLayout({ direction: 'LR', nodes, edges, groups: [] }, 'circle');
  }
  if (kind !== 'welcome') fail('未知的模板。');
  return {
    direction: 'LR',
    nodes: [n('idea', '一个好想法', 80, 240, 'stadium'), n('collect', '收集灵感', 350, 140, 'rounded', 'blue'), n('connect', '建立联系', 350, 350, 'rounded', 'mint'), n('decide', '找到方向', 640, 245, 'diamond', 'amber', 150), n('share', '分享给团队', 930, 140, 'rounded', 'violet'), n('grow', '一起继续完善', 930, 350, 'rounded', 'rose')],
    edges: [e('w1', 'idea', 'collect'), e('w2', 'idea', 'connect'), e('w3', 'collect', 'decide'), e('w4', 'connect', 'decide'), e('w5', 'decide', 'share', '准备好了'), e('w6', 'share', 'grow'), e('w7', 'grow', 'connect', '再迭代', 'forward', 'dashed')],
    groups: [{ id: 'explore', label: '让思路逐渐清晰', nodeIds: ['collect', 'connect'], color: 'slate' }],
  };
}
