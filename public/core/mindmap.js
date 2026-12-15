import { makeId, createNode } from './graph.js';
import { MINDMAP_LIMITS, MindmapImportError, fail, byteLength, checkText } from './mindmap-limits.js';
import { parseXML, parseHTML, elements, first, attr, textContent, plainMarkup, compactMarkup } from './mindmap-markup.js';
import { layoutXmind, readXmindTopicHints } from './xmind-layout.js';

export { MINDMAP_LIMITS, MindmapImportError };
const messages = {
  NOTES_NOT_IMPORTED: '附注未导入；请保留原文件以查看完整附注。',
  LINKS_NOT_IMPORTED: '链接未导入，也未访问链接指向的资源。',
  ATTACHMENTS_NOT_IMPORTED: '图片或附件未导入，也未读取外部资源。',
  LABELS_NOT_IMPORTED: '标签、图标或标记未导入。',
  METADATA_NOT_IMPORTED: '部分格式、属性或扩展元数据未导入。',
  SUMMARY_FLATTENED: '概要或特殊分支已转为普通主题，原有概要范围未保留。',
  RICH_TEXT_FLATTENED: '富文本已转为纯文本标题，原有格式未保留。',
  LAYOUT_REPLACED: '已按层级自动布局，原文件的位置、样式与折叠状态未保留。',
  LAYOUT_BOUNDED: '脑图范围超过画布坐标上限，已分区排布全部主题；层级连线与完整标题仍保留。',
  SOURCE_POSITIONS_ADJUSTED: '部分源位置超出画布范围或与完整标题重叠，已调整位置以保证主题可见。',
  RELATIONSHIP_DROPPED: '关系缺少可识别的端点，已跳过该关系。',
  NAME_TRUNCATED: '图表名称超过 120 个字符，已截短；主题标题仍完整保留。',
  HTML_ACTIVE_CONTENT_IGNORED: 'HTML 中的脚本、样式或其他活动内容已忽略。',
  HTML_ENTITY_UNRESOLVED: '部分 HTML 命名实体无法识别，已保留其原始文本。',
  HTML_OUTSIDE_LIST_IGNORED: 'HTML 列表外的可见文本未导入。',
  MARKDOWN_FORMAT_FLATTENED: 'Markdown 行内格式已转为纯文本，链接地址与图片未导入。',
};
function object(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function label(value) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') fail('INVALID_TOPIC', '主题标题必须是文本。');
  if (value.length > MINDMAP_LIMITS.label) fail('LABEL_TOO_LONG', '主题或关系标题超过 2048 个字符。');
  return value;
}
function sourceId(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') fail('INVALID_TOPIC', '主题标识必须是文本。');
  return value;
}
function context(format, options) {
  const warningMap = new Map(), documents = [];
  const stats = { documents: 0, nodes: 0, edges: 0, hierarchyEdges: 0, relationships: 0, roots: 0, droppedRelationships: 0 };
  let attemptedEdges = 0;
  function warn(code, count = 1) {
    const previous = warningMap.get(code);
    if (previous) previous.count += count;
    else warningMap.set(code, { code, message: code === 'LAYOUT_REPLACED' && format.startsWith('xmind')
      ? '未提供可用位置的主题已按树结构重新布局；可识别的方向、位置与主题样式优先保留。'
      : messages[code] || '部分源信息未转换。', count });
  }
  const defaultName = typeof options.name === 'string' && options.name.trim() ? options.name.trim()
    : typeof options.filename === 'string' ? options.filename.split(/[\\/]/).at(-1).replace(/\.[^.]+$/, '') : '导入脑图';
  function edgeBudget() {
    if (++attemptedEdges > MINDMAP_LIMITS.edges) fail('TOO_MANY_EDGES', '导入内容的层级连线与关系合计超过 10000 条。');
  }
  function doc(name, { xmind = false } = {}) {
    if (documents.length >= MINDMAP_LIMITS.documents) fail('TOO_MANY_DOCUMENTS', '导入内容超过 50 张图表。');
    if (name !== undefined && name !== null && typeof name !== 'string') fail('INVALID_DOCUMENT', '图表名称必须是文本。');
    let cleanName = (name || defaultName || '导入脑图').trim() || '导入脑图';
    if (cleanName.length > 120) { cleanName = cleanName.slice(0, 120); warn('NAME_TRUNCATED'); }
    const document = { id: makeId('doc'), name: cleanName, mode: 'graph', source: '', graph: { direction: 'LR', nodes: [], edges: [], groups: [] } };
    const ids = new Map(), depths = new Map(), pending = [], topics = [];
    documents.push(document); stats.documents++;
    function topic(title, originalId, parent, depth = 0, treeDepth = depth, hints = {}) {
      if (treeDepth >= MINDMAP_LIMITS.topicDepth) fail('TOPICS_TOO_DEEP', '主题层级超过 128 层。');
      if (++stats.nodes > MINDMAP_LIMITS.nodes) fail('TOO_MANY_TOPICS', '导入内容超过 2000 个主题。');
      const id = sourceId(originalId);
      if (id !== null && ids.has(id)) fail('DUPLICATE_TOPIC_ID', '同一工作表包含重复主题标识，无法可靠解析关系。');
      const node = createNode(label(title), 0, 0, { shape: 'rounded', color: depth === 0 ? 'blue' : 'mint' });
      document.graph.nodes.push(node); depths.set(node.id, depth);
      if (xmind) topics.push({ node, parentId: parent?.id || null, depth, hints });
      if (id !== null) ids.set(id, node.id);
      if (parent) {
        edgeBudget();
        document.graph.edges.push({ id: makeId('e'), source: parent.id, target: node.id, label: '', direction: 'forward', style: 'solid' });
        stats.edges++; stats.hierarchyEdges++;
      } else stats.roots++;
      return node;
    }
    function relation(from, to, title = '', direction = 'none', reverse = false) {
      edgeBudget();
      pending.push({ from, to, title: label(title), direction, reverse });
    }
    function finish() {
      if (!document.graph.nodes.length) fail('EMPTY_DOCUMENT', '图表没有可导入的主题。');
      for (const rel of pending) {
        const from = ids.get(rel.from), to = ids.get(rel.to);
        if (!from || !to) { stats.droppedRelationships++; warn('RELATIONSHIP_DROPPED'); continue; }
        document.graph.edges.push({ id: makeId('e'), source: rel.reverse ? to : from, target: rel.reverse ? from : to, label: rel.title, direction: rel.direction, style: 'dashed' });
        stats.edges++; stats.relationships++;
      }
      if (xmind) layoutXmind(document.graph, topics, warn);
      else layout(document.graph.nodes, depths);
    }
    return { document, topic, relation, finish };
  }
  function finish() {
    if (!documents.length) fail('EMPTY_INPUT', '没有可导入的脑图。');
    const result = { format, documents, warnings: [...warningMap.values()], stats };
    if (byteLength(JSON.stringify(result)) > MINDMAP_LIMITS.outputBytes) fail('OUTPUT_TOO_LARGE', '转换后的图表载荷超过安全操作上限（约 2 MiB），请拆分后导入。');
    return result;
  }
  return { warn, doc, finish };
}

// Bounded layered layout: very wide levels wrap into columns, keeping every coordinate
// inside the graph operation limit, including a 2000-node star and a 128-level chain.
function layout(nodes, depths) {
  const levels = new Map();
  for (const node of nodes) {
    const depth = depths.get(node.id);
    if (!levels.has(depth)) levels.set(depth, []);
    levels.get(depth).push(node);
  }
  let x = 0;
  for (const depth of [...levels.keys()].sort((a, b) => a - b)) {
    const level = levels.get(depth), width = Math.max(...level.map(n => n.width)), height = Math.max(...level.map(n => n.height));
    for (let offset = 0, column = 0; offset < level.length; offset += 200, column++) {
      const subset = level.slice(offset, offset + 200), step = height + 32;
      subset.forEach((node, i) => { node.x = x + column * (width + 64); node.y = (i - (subset.length - 1) / 2) * step; });
    }
    x += Math.ceil(level.length / 200) * (width + 64) + 64;
  }
}
function jsonValue(source) {
  let depth = 0, quoted = false, escaped = false;
  for (const char of source) {
    if (quoted) { if (escaped) escaped = false; else if (char === '\\') escaped = true; else if (char === '"') quoted = false; }
    else if (char === '"') quoted = true;
    else if (char === '[' || char === '{') { if (++depth > MINDMAP_LIMITS.jsonDepth) fail('JSON_TOO_DEEP', 'JSON 嵌套超过 512 层。'); }
    else if (char === ']' || char === '}') depth--;
  }
  try { return JSON.parse(source); } catch { fail('INVALID_JSON', 'JSON 内容不完整或语法无效。'); }
}
function warnJsonMetadata(value, allowed, warn) {
  for (const key of Object.keys(value)) {
    if (allowed.has(key)) continue;
    if (key === 'notes') warn('NOTES_NOT_IMPORTED');
    else if (key === 'href' || key === 'link') warn('LINKS_NOT_IMPORTED');
    else if (/image|attachment/i.test(key)) warn('ATTACHMENTS_NOT_IMPORTED');
    else if (['labels', 'markers'].includes(key)) warn('LABELS_NOT_IMPORTED');
    else if (['summaries', 'boundaries'].includes(key)) warn('SUMMARY_FLATTENED');
    else warn('METADATA_NOT_IMPORTED');
  }
}
function xmindJSON(source, ctx) {
  const parsed = jsonValue(source);
  const sheets = Array.isArray(parsed) ? parsed : object(parsed) && Array.isArray(parsed.sheets) ? parsed.sheets
    : object(parsed) && object(parsed.rootTopic) ? [parsed]
    : object(parsed) && typeof parsed.title === 'string' && (parsed.class === 'topic' || object(parsed.children)) ? [{ rootTopic: parsed }] : null;
  if (!sheets || !sheets.length) fail('INVALID_XMIND', '未发现 XMind 工作表与根主题。');
  if (sheets.length > MINDMAP_LIMITS.documents) fail('TOO_MANY_DOCUMENTS', '导入内容超过 50 张图表。');
  if (object(parsed) && Array.isArray(parsed.sheets)) warnJsonMetadata(parsed, new Set(['sheets']), ctx.warn);
  for (const sheet of sheets) {
    if (!object(sheet) || !object(sheet.rootTopic)) fail('INVALID_XMIND', 'XMind 工作表缺少有效根主题。');
    const builder = ctx.doc(sheet.title, { xmind: true });
    warnJsonMetadata(sheet, new Set(['id', 'title', 'rootTopic', 'relationships']), ctx.warn);
    function visit(topic, parent = null, depth = 0, treeDepth = 0) {
      if (!object(topic)) fail('INVALID_TOPIC', 'XMind 主题必须是对象。');
      const node = builder.topic(topic.title, topic.id, parent, depth, treeDepth, readXmindTopicHints(topic, ctx.warn));
      warnJsonMetadata(topic, new Set(['id', 'title', 'children', 'class', 'structureClass', 'structure-class', 'side', 'direction', 'position', 'width', 'rightNumber', 'right-number', 'extensions', 'style', 'markers']), ctx.warn);
      if (topic.children !== undefined) {
        if (!object(topic.children)) fail('INVALID_TOPIC', 'XMind 子主题集合无效。');
        for (const [kind, children] of Object.entries(topic.children)) {
          if (!Array.isArray(children)) fail('INVALID_TOPIC', 'XMind 子主题必须是数组。');
          if (!['attached', 'detached'].includes(kind)) ctx.warn('SUMMARY_FLATTENED');
          for (const child of children) visit(child, kind === 'detached' ? null : node, kind === 'detached' ? 0 : depth + 1, treeDepth + 1);
        }
      }
    }
    visit(sheet.rootTopic);
    if (sheet.relationships !== undefined && !Array.isArray(sheet.relationships)) fail('INVALID_RELATIONSHIP', 'XMind 关系集合必须是数组。');
    for (const rel of sheet.relationships || []) {
      if (!object(rel)) fail('INVALID_RELATIONSHIP', 'XMind 关系必须是对象。');
      builder.relation(sourceId(rel.end1Id), sourceId(rel.end2Id), rel.title);
      warnJsonMetadata(rel, new Set(['id', 'title', 'end1Id', 'end2Id']), ctx.warn);
    }
    builder.finish();
  }
}
function xmlTopicMetadata(topic, allowedChildren, allowedAttrs, warn) {
  for (const key of Object.keys(topic.attrs)) {
    const local = key.split(':').at(-1);
    if (allowedAttrs.has(local) || key === 'xmlns' || key.startsWith('xmlns:')) continue;
    if (/href|link|url/i.test(local)) warn('LINKS_NOT_IMPORTED');
    else if (/image|attachment/i.test(local)) warn('ATTACHMENTS_NOT_IMPORTED');
    else warn('METADATA_NOT_IMPORTED');
  }
  for (const child of elements(topic)) {
    if (allowedChildren.has(child.local)) continue;
    if (['notes', 'note'].includes(child.local)) warn('NOTES_NOT_IMPORTED');
    else if (/image|attachment/i.test(child.local)) warn('ATTACHMENTS_NOT_IMPORTED');
    else if (['labels', 'marker-refs', 'icon'].includes(child.local)) warn('LABELS_NOT_IMPORTED');
    else if (['summaries', 'boundaries'].includes(child.local)) warn('SUMMARY_FLATTENED');
    else warn('METADATA_NOT_IMPORTED');
  }
}
function xmindXML(root, ctx) {
  if (!['xmap-content', 'sheet', 'topic'].includes(root.local)) fail('INVALID_XMIND', 'XML 根元素不是 XMind 内容。');
  const sheets = root.local === 'xmap-content' ? elements(root, 'sheet') : root.local === 'sheet' ? [root] : [null];
  for (const sheet of sheets) {
    const top = sheet ? first(sheet, 'topic') : root;
    if (!top || (sheet && elements(sheet, 'topic').length !== 1)) fail('INVALID_XMIND', 'XMind 工作表必须包含一个根主题。');
    const builder = ctx.doc(sheet && first(sheet, 'title') ? textContent(first(sheet, 'title')) : undefined, { xmind: true });
    if (sheet) xmlTopicMetadata(sheet, new Set(['title', 'topic', 'relationships']), new Set(['id']), ctx.warn);
    function visit(topic, parent = null, depth = 0, treeDepth = 0) {
      const title = first(topic, 'title');
      const source = { structureClass: attr(topic, 'structure-class'), side: attr(topic, 'side') ?? attr(topic, 'direction'), rightNumber: attr(topic, 'right-number'), width: attr(topic, 'width') };
      const position = first(topic, 'position');
      if (position) source.position = { x: attr(position, 'x'), y: attr(position, 'y') };
      const markers = first(topic, 'marker-refs');
      if (markers) source.markers = elements(markers, 'marker-ref').map(marker => ({ markerId: attr(marker, 'marker-id') }));
      const extensions = first(topic, 'extensions');
      if (extensions) source.extensions = elements(extensions, 'extension').map(extension => {
        const content = first(extension, 'content');
        return { provider: attr(extension, 'provider'), content: content ? elements(content).map(entry => ({ name: entry.local, content: textContent(entry) })) : [] };
      });
      const style = first(topic, 'style'), properties = style && first(style, 'topic-properties');
      if (style) source.style = { properties: properties?.attrs || style.attrs };
      const node = builder.topic(title ? textContent(title) : '', attr(topic, 'id'), parent, depth, treeDepth, readXmindTopicHints(source, ctx.warn));
      xmlTopicMetadata(topic, new Set(['title', 'children', 'position', 'marker-refs', 'extensions', 'style']), new Set(['id', 'structure-class', 'side', 'direction', 'right-number', 'width']), ctx.warn);
      for (const container of elements(topic, 'children')) for (const topics of elements(container, 'topics')) {
        const kind = attr(topics, 'type') || 'attached';
        if (!['attached', 'detached'].includes(kind)) ctx.warn('SUMMARY_FLATTENED');
        for (const child of elements(topics, 'topic')) visit(child, kind === 'detached' ? null : node, kind === 'detached' ? 0 : depth + 1, treeDepth + 1);
      }
    }
    visit(top);
    if (sheet) for (const container of elements(sheet, 'relationships')) for (const rel of elements(container, 'relationship')) {
      builder.relation(attr(rel, 'end1'), attr(rel, 'end2'), first(rel, 'title') ? textContent(first(rel, 'title')) : '');
      xmlTopicMetadata(rel, new Set(['title']), new Set(['id', 'end1', 'end2']), ctx.warn);
    }
    builder.finish();
  }
}
function freemind(root, ctx) {
  if (!['map', 'node'].includes(root.local)) fail('INVALID_FREEMIND', 'FreeMind/Freeplane 内容必须以 map 或 node 为根元素。');
  const roots = root.local === 'node' ? [root] : elements(root, 'node');
  const builder = ctx.doc(); ctx.warn('LAYOUT_REPLACED');
  function visit(topic, parent = null, depth = 0) {
    let title = attr(topic, 'TEXT');
    const rich = elements(topic, 'richcontent');
    for (const content of rich) {
      const kind = (attr(content, 'TYPE') || '').toUpperCase();
      if (kind === 'NODE') { if (title === undefined) title = compactMarkup(content); ctx.warn('RICH_TEXT_FLATTENED'); }
      else if (kind === 'NOTE') ctx.warn('NOTES_NOT_IMPORTED');
      else ctx.warn('METADATA_NOT_IMPORTED');
      const stack = [content];
      while (stack.length) {
        const item = stack.pop();
        if (item.local === 'img') ctx.warn('ATTACHMENTS_NOT_IMPORTED');
        if (item.local === 'a' && attr(item, 'href')) ctx.warn('LINKS_NOT_IMPORTED');
        stack.push(...elements(item));
      }
    }
    const originalId = attr(topic, 'ID'), node = builder.topic(title, originalId, parent, depth);
    xmlTopicMetadata(topic, new Set(['node', 'arrowlink', 'richcontent']), new Set(['ID', 'TEXT']), ctx.warn);
    for (const child of elements(topic, 'node')) visit(child, node, depth + 1);
    for (const rel of elements(topic, 'arrowlink')) {
      const start = attr(rel, 'STARTARROW'), end = attr(rel, 'ENDARROW');
      const hasStart = start !== undefined && !['none', ''].includes(start.toLowerCase());
      const hasEnd = end === undefined || !['none', ''].includes(end.toLowerCase());
      const relLabel = [attr(rel, 'SOURCE_LABEL'), attr(rel, 'MIDDLE_LABEL'), attr(rel, 'TARGET_LABEL')].filter(v => v !== undefined && v !== '').join(' / ');
      builder.relation(originalId, attr(rel, 'DESTINATION'), relLabel, hasStart && hasEnd ? 'both' : hasStart || hasEnd ? 'forward' : 'none', hasStart && !hasEnd);
      xmlTopicMetadata(rel, new Set(), new Set(['DESTINATION', 'ID', 'STARTARROW', 'ENDARROW', 'SOURCE_LABEL', 'MIDDLE_LABEL', 'TARGET_LABEL']), ctx.warn);
    }
  }
  for (const top of roots) visit(top);
  if (root.local === 'map') xmlTopicMetadata(root, new Set(['node']), new Set(['version']), ctx.warn);
  builder.finish();
}
function opml(root, ctx) {
  if (root.local !== 'opml') fail('INVALID_OPML', 'OPML 根元素无效。');
  const body = first(root, 'body');
  if (!body || elements(root, 'body').length !== 1) fail('INVALID_OPML', 'OPML 必须包含一个 body 元素。');
  const head = first(root, 'head'), title = head && first(head, 'title');
  const builder = ctx.doc(title ? textContent(title) : undefined);
  function visit(outline, parent = null, depth = 0) {
    let value = attr(outline, 'text');
    if (value === undefined) fail('INVALID_OPML', 'OPML outline 缺少必需的 text 属性。');
    if (/<\/?[A-Za-z][^>]*>/.test(value)) { value = compactMarkup(parseHTML(value, ctx.warn)); ctx.warn('RICH_TEXT_FLATTENED'); }
    const node = builder.topic(value, undefined, parent, depth);
    xmlTopicMetadata(outline, new Set(['outline']), new Set(['text']), ctx.warn);
    if (textContent(outline).trim()) ctx.warn('METADATA_NOT_IMPORTED');
    for (const child of elements(outline, 'outline')) visit(child, node, depth + 1);
  }
  for (const outline of elements(body, 'outline')) visit(outline);
  if (head) xmlTopicMetadata(head, new Set(['title']), new Set(), ctx.warn);
  xmlTopicMetadata(root, new Set(['head', 'body']), new Set(['version']), ctx.warn);
  xmlTopicMetadata(body, new Set(['outline']), new Set(), ctx.warn);
  builder.finish();
}
function inlineMarkdown(value, warn) {
  const original = value;
  value = value.replace(/!\[([^\]]*)\]\([^)]*\)/g, (_, alt) => { warn('ATTACHMENTS_NOT_IMPORTED'); return alt; });
  value = value.replace(/\[([^\]]+)\]\([^)]*\)/g, (_, title) => { warn('LINKS_NOT_IMPORTED'); return title; });
  value = value.replace(/(`+)(.*?)\1/g, '$2').replace(/(\*\*|__|~~)(.*?)\1/g, '$2').replace(/\*([^*\n]+)\*/g, '$1');
  if (original !== value) warn('MARKDOWN_FORMAT_FLATTENED');
  return value;
}
function outlineText(source, ctx, markdown) {
  const builder = ctx.doc(), headings = [], indents = [];
  let fenced = false;
  for (const raw of source.replace(/\r\n?/g, '\n').split('\n')) {
    if (!raw.trim()) continue;
    const indent = (raw.match(/^[\t ]*/)?.[0] || '').split('').reduce((count, ch) => count + (ch === '\t' ? 4 - count % 4 : 1), 0);
    let value = raw.trim(), heading = markdown && value.match(/^(#{1,6})[ \t]+(.+?)\s*#*$/);
    if (markdown && /^(```|~~~)/.test(value)) { fenced = !fenced; ctx.warn('MARKDOWN_FORMAT_FLATTENED'); continue; }
    if (fenced) heading = null;
    if (heading) {
      while (headings.length && headings.at(-1).level >= heading[1].length) headings.pop();
      const parent = headings.at(-1);
      const depth = parent ? parent.depth + 1 : 0;
      const node = builder.topic(inlineMarkdown(heading[2], ctx.warn), undefined, parent?.node, depth);
      headings.push({ level: heading[1].length, node, depth }); indents.length = 0;
      continue;
    }
    if (markdown && !fenced) value = value.replace(/^(?:[-+*]|\d+[.)])[ \t]+/, '').replace(/^\[[ xX]\][ \t]+/, '');
    while (indents.length && indents.at(-1).indent >= indent) indents.pop();
    const parent = indents.at(-1) || headings.at(-1), depth = parent ? parent.depth + 1 : 0;
    const node = builder.topic(markdown && !fenced ? inlineMarkdown(value, ctx.warn) : value, undefined, parent?.node, depth);
    indents.push({ indent, node, depth });
  }
  if (fenced) fail('INVALID_MARKDOWN', 'Markdown 代码围栏未闭合。');
  builder.finish();
}
function htmlLists(source, ctx) {
  const root = parseHTML(source, ctx.warn), builder = ctx.doc();
  function list(container, parent = null, depth = 0) {
    for (const li of elements(container)) {
      if (li.local !== 'li') { ctx.warn('METADATA_NOT_IMPORTED'); continue; }
      const value = plainMarkup(li, { excludeLists: true }).replace(/\s+/g, ' ').trim();
      const node = builder.topic(value, undefined, parent, depth);
      function nested(element) {
        for (const child of elements(element)) {
          if (['ul', 'ol'].includes(child.local)) list(child, node, depth + 1);
          else nested(child);
        }
      }
      nested(li);
    }
  }
  function findLists(element) {
    for (const child of element.children) {
      if (typeof child === 'string') { if (child.trim()) ctx.warn('HTML_OUTSIDE_LIST_IGNORED'); }
      else if (['ul', 'ol'].includes(child.local)) list(child);
      else findLists(child);
    }
  }
  findLists(root); builder.finish();
}

const aliases = { json: 'xmind-json', mm: 'freemind', freeplane: 'freemind', md: 'markdown', txt: 'text' };
const formats = new Set(['auto', 'xmind-json', 'xmind-xml', 'freemind', 'opml', 'markdown', 'text', 'html', 'xml']);
/** Pure synchronous parser. Throws MindmapImportError; never mutates a project or reads resources. */
export function parseMindmapText(input, options = {}) {
  const source = checkText(input), requested = aliases[options.format] || options.format || 'auto';
  if (!formats.has(requested)) fail('UNSUPPORTED_FORMAT', '不支持的脑图文本格式。');
  let format = requested, xml;
  if (requested === 'auto' || requested === 'xml') {
    const trimmed = source.trimStart();
    if (requested !== 'xml' && /^[\[{]/.test(trimmed)) format = 'xmind-json';
    else if (/^<(?:!DOCTYPE\s+html|html|body|ul|ol)\b/i.test(trimmed) || /<(?:ul|ol)\b/i.test(trimmed) && !/<(?:map|opml|xmap-content)\b/i.test(trimmed)) format = 'html';
    else if (trimmed.startsWith('<')) {
      xml = parseXML(source);
      format = ['xmap-content', 'sheet', 'topic'].includes(xml.local) ? 'xmind-xml' : ['map', 'node'].includes(xml.local) ? 'freemind' : xml.local === 'opml' ? 'opml' : 'xml';
      if (format === 'xml') fail('UNSUPPORTED_FORMAT', '无法识别此 XML 脑图格式。');
    } else if (requested === 'xml') fail('INVALID_XML', 'XML 内容必须以标签开始。');
    else if (/\.md(?:own)?$/i.test(options.filename || '') || /^(?:#{1,6}\s|\s*(?:[-+*]|\d+[.)])\s)/m.test(source)) format = 'markdown';
    else format = 'text';
  }
  const ctx = context(format, options);
  if (format === 'xmind-json') xmindJSON(source, ctx);
  else if (format === 'xmind-xml') xmindXML(xml || parseXML(source), ctx);
  else if (format === 'freemind') freemind(xml || parseXML(source), ctx);
  else if (format === 'opml') opml(xml || parseXML(source), ctx);
  else if (format === 'html') htmlLists(source, ctx);
  else outlineText(source, ctx, format === 'markdown');
  return ctx.finish();
}
