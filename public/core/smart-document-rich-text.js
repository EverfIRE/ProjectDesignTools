import { isSmartDocumentDate } from './smart-document-temporal.js';

const FORMAT = 'wenshu-rich-text';
export const SMART_PRINT_TEXT_FORMAT = 'wenshu-print-text';
const MAX_NODES = 1000;
const MAX_DEPTH = 8;
export const SMART_RICH_TEXT_MAX_TEXT = 32767;
const MAX_URL = 4096;
const MAX_ALT = 256;
const MAX_MENTION_TEXT = 256;
const mentionKinds = ['person', 'document', 'date'];
const printFieldKinds = ['field', 'detailField'];
const printSystemKinds = ['currentDate', 'currentUser', 'detailOrdinal'];
const printIdPattern = /^[A-Za-z0-9_-]{1,64}$/u;
const printReservedIds = new Set(['__proto__', 'prototype', 'constructor']);

export const SMART_RICH_TEXT_TAGS = Object.freeze([
  'p', 'div', 'br', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'b', 'strong', 'i', 'em', 'u', 's', 'strike',
  'sub', 'sup', 'blockquote', 'pre', 'code', 'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tr', 'td', 'th',
  'hr', 'a', 'img', 'span', 'mention',
]);
export const SMART_RICH_TEXT_VOID_TAGS = Object.freeze(['br', 'hr', 'img', 'mention']);
export const SMART_RICH_TEXT_FONT_SIZES = Object.freeze([10, 13, 16, 18, 24, 32, 48]);
export const SMART_RICH_TEXT_COLUMN_COUNTS = Object.freeze([2, 3, 4]);
export const SMART_RICH_TEXT_ALIGNMENTS = Object.freeze(['left', 'center', 'right', 'justify']);
export const SMART_RICH_TEXT_ALIGN_TAGS = Object.freeze(['p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'li', 'td', 'th']);
export const SMART_RICH_TEXT_STYLE_TAGS = Object.freeze([...SMART_RICH_TEXT_ALIGN_TAGS, 'span', 'a', 'b', 'strong', 'i', 'em', 'u', 's', 'strike', 'sub', 'sup', 'code']);
export const SMART_PRINT_TEXT_FONT_FAMILIES = Object.freeze([
  'sans-serif', 'serif', 'monospace', 'Microsoft YaHei', 'SimSun', 'Arial', 'FangSong', 'KaiTi', 'SimHei',
]);
export const SMART_PRINT_TEXT_FONT_SIZES = Object.freeze(Array.from({ length: 65 }, (_, index) => index + 8));
export const SMART_PRINT_TEXT_LINE_HEIGHTS = Object.freeze([1, 1.15, 1.5, 2]);
const colorProperties = ['color', 'backgroundColor'];
const hexColor = /^#[0-9a-fA-F]{6}$/u;
const blockTags = new Set(['p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tr', 'hr']);
const rejectedText = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u;
const rejectedUrl = /[\s\u0000-\u001f\u007f-\u009f<>"'`\\]/u;
const mentionDocumentUrl = /^[Hh][Tt][Tt][Pp][Ss]?:\/\/[^/?#@]+(?:[/?#]|$)/;

const isMentionText = value => typeof value === 'string' && value.length <= MAX_MENTION_TEXT && !rejectedText.test(value) && !!value.trim();
const plainMention = ({ kind, label }) => kind === 'person' ? `@${label}` : label;
const printLiteralTags = new Set(['a', 'pre', 'code']);
const printRowParents = ['table', 'thead', 'tbody'];
const printStructuralChildren = new Map([
  ['table', ['thead', 'tbody', 'tr']], ['thead', ['tr']], ['tbody', ['tr']], ['tr', ['td', 'th']],
  ['ul', ['li']], ['ol', ['li']],
]);

function hasTextFormat(value, format) {
  return value != null && typeof value === 'object'
    && Object.getOwnPropertyDescriptor(value, 'format')?.value === format
    && Array.isArray(Object.getOwnPropertyDescriptor(value, 'nodes')?.value);
}

export function isSmartRichText(value) { return hasTextFormat(value, FORMAT); }
export function isSmartPrintTextLayout(value) { return hasTextFormat(value, SMART_PRINT_TEXT_FORMAT); }

export function* smartPrintTextNodes(nodes = []) {
  for (const node of nodes) {
    if (typeof node !== 'object' || !node) continue;
    yield node;
    if (node.children) yield* smartPrintTextNodes(node.children);
  }
}

export function smartPrintTextReferences(textLayout) {
  const fieldIds = new Set(), details = new Map();
  for (const node of smartPrintTextNodes(textLayout?.nodes)) {
    if (node.tag === 'printVariable' && node.kind === 'field') fieldIds.add(node.fieldId);
    if (!node.printRepeatLink) continue;
    if (!details.has(node.printRepeatLink)) details.set(node.printRepeatLink, new Set());
    const childIds = details.get(node.printRepeatLink);
    for (const child of smartPrintTextNodes(node.children)) {
      if (child.tag === 'printVariable' && child.kind === 'detailField') childIds.add(child.fieldId);
    }
  }
  return { fieldIds: [...fieldIds], details: [...details].map(([linkFieldId, ids]) => ({ linkFieldId, fieldIds: [...ids] })) };
}

export function isSmartDocumentMediaUrl(url) {
  if (typeof url !== 'string' || url.length > MAX_URL || rejectedUrl.test(url)) return false;
  if (/^https?:\/\//i.test(url)) {
    try {
      const parsed = new URL(url);
      return Boolean(parsed.hostname && !parsed.username && !parsed.password);
    } catch { return false; }
  }
  const resource = url.split(/[?#]/, 1)[0];
  if (/^local-asset:a_[a-f0-9]{32}$/.test(resource)) return true;
  if (!['/assets/', '/api/projects/'].some(prefix => resource.startsWith(prefix)) || /%2f/i.test(resource)) return false;
  let path;
  try { path = decodeURIComponent(resource); } catch { return false; }
  if (rejectedUrl.test(path) || path.includes('%') || path.split('/').some(part => part === '.' || part === '..')) return false;
  return /^\/assets\/(?:[\p{L}\p{N}_.-]+\/)*[\p{L}\p{N}_.-]+$/u.test(path)
    || /^\/api\/projects\/[A-Za-z_][A-Za-z0-9_-]{0,63}\/assets\/[A-Za-z_][A-Za-z0-9_-]{0,63}$/.test(path);
}

export function isSmartRichTextDocumentMentionUrl(url) {
  return isSmartDocumentMediaUrl(url) && mentionDocumentUrl.test(url);
}

export function normalizeSmartRichText(input, path = '富文本') {
  return normalizeTextNodes(input, path);
}

export function normalizeSmartPrintTextLayout(input, fieldIds, path = '文字模板') {
  return normalizeTextNodes(input, path, { fieldIds });
}

function normalizeTextNodes(input, path, printOptions) {
  const format = printOptions ? SMART_PRINT_TEXT_FORMAT : FORMAT;
  const fontSizes = printOptions ? SMART_PRINT_TEXT_FONT_SIZES : SMART_RICH_TEXT_FONT_SIZES;
  const fail = message => { throw new Error(`${path}: ${message}`); };
  let nodeCount = 0, textLength = 0;

  function dataObject(value, allowed) {
    if (!value || typeof value !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail('须为普通对象');
    for (const key of Reflect.ownKeys(value)) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!allowed.includes(key) || !Object.hasOwn(descriptor, 'value') || !descriptor.enumerable) fail(`不支持的富文本属性 ${String(key)}`);
    }
    return value;
  }
  function boundedText(value, limit) {
    if (typeof value !== 'string' || rejectedText.test(value) || value.length > limit) fail(`文本须为最多 ${limit} 个有效字符`);
    textLength += value.length;
    if (textLength > SMART_RICH_TEXT_MAX_TEXT) fail(`文本总长不能超过 ${SMART_RICH_TEXT_MAX_TEXT} 个字符`);
    return value;
  }
  function destination(value) {
    if (!isSmartDocumentMediaUrl(value)) fail('图片或超链接地址无效');
    return value;
  }
  function mention(node) {
    dataObject(node, ['tag', 'kind', 'target', 'label']);
    if (!['kind', 'target', 'label'].every(key => Object.hasOwn(node, key))) fail('提及缺少类型、目标或名称');
    const { kind, target, label } = node;
    if (!mentionKinds.includes(kind)) fail('不支持的提及类型');
    if (!isMentionText(label)) fail(`提及名称须为最多 ${MAX_MENTION_TEXT} 个有效字符的非空文本`);
    if (kind === 'person' && !isMentionText(target)) fail('提及的联系人标识无效');
    if (kind === 'document' && !isSmartRichTextDocumentMentionUrl(target)) fail('提及的云文档地址无效');
    if (kind === 'date' && !isSmartDocumentDate(target)) fail('提及日期须为 YYYY-MM-DD 格式的有效日期');
    return { tag: 'mention', kind, target, label: boundedText(label, MAX_MENTION_TEXT) };
  }
  function printId(value, scope, message) {
    if (typeof value !== 'string' || !printIdPattern.test(value) || printReservedIds.has(value) || scope && !scope.has(value)) fail(message);
    return value;
  }
  function printVariable(node, { literal, parentTag, repeatLink }) {
    const kind = Object.getOwnPropertyDescriptor(node, 'kind')?.value;
    if (!printFieldKinds.includes(kind) && !printSystemKinds.includes(kind) && kind !== 'removedField') fail('不支持的打印变量类型');
    if (literal || printStructuralChildren.has(parentTag)) fail('打印变量须放在正文或表格单元格中');
    if ((kind === 'detailField' || kind === 'detailOrdinal') && !repeatLink) fail('打印明细变量须放在关联明细行中');
    const isField = printFieldKinds.includes(kind), hasLabel = isField || kind === 'removedField';
    dataObject(node, ['tag', 'kind', ...(isField ? ['fieldId'] : []), ...(hasLabel ? ['label'] : [])]);
    const result = { tag: 'printVariable', kind };
    if (isField) {
      result.fieldId = printId(Object.hasOwn(node, 'fieldId') ? node.fieldId : undefined,
        kind === 'field' ? printOptions.fieldIds : undefined, '打印模板字段不存在或标识无效');
    }
    if (hasLabel) {
      if (!Object.hasOwn(node, 'label') || !isMentionText(node.label)) fail('打印变量须提供有效的字段名称');
      result.label = boundedText(node.label, MAX_MENTION_TEXT);
    }
    return result;
  }

  function nodesOf(input, depth, scope = {}) {
    if (!Array.isArray(input) || input.length > MAX_NODES) fail(`富文本节点数量不能超过 ${MAX_NODES}`);
    if (Reflect.ownKeys(input).length !== input.length + 1) fail('富文本节点数组包含缺失或额外属性');
    const result = [];
    for (let index = 0; index < input.length; index++) {
      const descriptor = Object.getOwnPropertyDescriptor(input, index);
      if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) fail('富文本节点数组包含无效属性');
      const node = descriptor.value;
      if (++nodeCount > MAX_NODES) fail(`富文本节点数量不能超过 ${MAX_NODES}`);
      if (depth > MAX_DEPTH) fail(`富文本嵌套最多 ${MAX_DEPTH} 层`);
      const permittedChildren = printOptions && printStructuralChildren.get(scope.parentTag);
      if (typeof node === 'string') {
        if (permittedChildren && node.trim()) fail('文字模板的表格或列表须使用有效的内容结构');
        result.push(boundedText(node, SMART_RICH_TEXT_MAX_TEXT));
        continue;
      }
      const tag = node && typeof node === 'object' && Object.getOwnPropertyDescriptor(node, 'tag')?.value;
      if (printOptions && tag === 'printVariable') { result.push(printVariable(node, scope)); continue; }
      if (!SMART_RICH_TEXT_TAGS.includes(tag)) fail(`不支持的富文本标签 ${typeof tag === 'string' ? tag : ''}`);
      if (permittedChildren && !permittedChildren.includes(tag)) fail('文字模板的表格或列表须使用有效的内容结构');
      if (tag === 'mention') { result.push(mention(node)); continue; }
      const allowed = ['tag'];
      if (!SMART_RICH_TEXT_VOID_TAGS.includes(tag)) allowed.push('children');
      if (tag === 'a') allowed.push('href');
      if (tag === 'img') allowed.push('src', 'alt');
      if (tag === 'li') allowed.push('checked');
      if (tag === 'div' && depth === 1) allowed.push('layout');
      if (SMART_RICH_TEXT_STYLE_TAGS.includes(tag)) allowed.push(...colorProperties, 'fontSize');
      if (SMART_RICH_TEXT_ALIGN_TAGS.includes(tag)) allowed.push('align');
      if (printOptions && SMART_RICH_TEXT_STYLE_TAGS.includes(tag)) allowed.push('fontFamily');
      if (printOptions && SMART_RICH_TEXT_ALIGN_TAGS.includes(tag)) allowed.push('lineHeight');
      if (printOptions && tag === 'tr') allowed.push('printRepeatLink');
      dataObject(node, allowed);
      const item = { tag };
      let repeatLink = scope.repeatLink;
      if (Object.hasOwn(node, 'printRepeatLink')) {
        if (!scope.inTable || !printRowParents.includes(scope.parentTag) || repeatLink) fail('关联明细须绑定在独立的打印表格行中');
        repeatLink = printId(node.printRepeatLink, printOptions.fieldIds, '打印明细的关联字段不存在或标识无效');
        item.printRepeatLink = repeatLink;
      }
      if (Object.hasOwn(node, 'children')) item.children = nodesOf(node.children, depth + 1, printOptions ? {
        parentTag: tag, literal: scope.literal || printLiteralTags.has(tag), repeatLink, inTable: scope.inTable || tag === 'table',
      } : undefined);
      if (Object.hasOwn(node, 'layout')) {
        if (node.layout !== 'columns' || !SMART_RICH_TEXT_COLUMN_COUNTS.includes(item.children?.length)
          || item.children.some(column => column?.tag !== 'div')) fail('分栏须包含 2–4 个独立栏');
        item.layout = 'columns';
      }
      if (tag === 'a') item.href = destination(Object.hasOwn(node, 'href') ? node.href : undefined);
      if (tag === 'img') {
        item.src = destination(Object.hasOwn(node, 'src') ? node.src : undefined);
        if (Object.hasOwn(node, 'alt')) item.alt = boundedText(node.alt, MAX_ALT);
      }
      if (Object.hasOwn(node, 'checked')) {
        if (typeof node.checked !== 'boolean') fail('待办项状态须为布尔值');
        item.checked = node.checked;
      }
      for (const property of colorProperties) if (Object.hasOwn(node, property)) {
        if (typeof node[property] !== 'string' || node[property].length !== 7 || !hexColor.test(node[property])) fail('颜色须为六位十六进制值');
        item[property] = node[property].toLowerCase();
      }
      if (Object.hasOwn(node, 'fontSize')) {
        if (!fontSizes.includes(node.fontSize)) fail('不支持的字号');
        item.fontSize = node.fontSize;
      }
      if (Object.hasOwn(node, 'fontFamily')) {
        if (!SMART_PRINT_TEXT_FONT_FAMILIES.includes(node.fontFamily)) fail('不支持的打印字体');
        item.fontFamily = node.fontFamily;
      }
      if (Object.hasOwn(node, 'lineHeight')) {
        if (!SMART_PRINT_TEXT_LINE_HEIGHTS.includes(node.lineHeight)) fail('不支持的打印行距');
        item.lineHeight = node.lineHeight;
      }
      if (Object.hasOwn(node, 'align')) {
        if (!SMART_RICH_TEXT_ALIGNMENTS.includes(node.align)) fail('不支持的段落对齐方式');
        item.align = node.align;
      }
      result.push(item);
    }
    return result;
  }

  if (!printOptions && typeof input === 'string') return { format, nodes: input ? [boundedText(input, SMART_RICH_TEXT_MAX_TEXT)] : [] };
  const data = dataObject(input, ['format', 'nodes']);
  if (data.format !== format) fail('不支持的富文本格式');
  return { format, nodes: nodesOf(data.nodes, 1) };
}

export function isSmartRichTextEmpty(value) {
  return !value.nodes.some(function hasContent(node) {
    if (typeof node === 'string') return node.length > 0;
    return node.tag === 'img' || node.tag === 'hr' || node.tag === 'table' || node.tag === 'pre' || node.tag === 'blockquote' || node.tag === 'mention'
      || node.layout === 'columns' || node.href !== undefined || node.checked !== undefined
      || node.children?.some(hasContent);
  });
}

export function plainSmartRichText(value) {
  if (!isSmartRichText(value)) return typeof value === 'string' ? value : '';
  function renderNodes(nodes) {
    let output = '', linePending = false, previousTableCell = false;
    for (const node of nodes) {
      const tag = typeof node === 'string' ? '' : node.tag;
      const block = blockTags.has(tag), tableCell = tag === 'td' || tag === 'th';
      let text;
      if (typeof node === 'string') text = node;
      else if (tag === 'br') text = '\n';
      else if (tag === 'hr') text = '---';
      else if (tag === 'img') text = node.alt || '[图片]';
      else if (tag === 'mention') text = plainMention(node);
      else {
        text = renderNodes(node.children ?? []) || node.href || '';
        if (node.checked !== undefined) text = `${node.checked ? '[x]' : '[ ]'} ${text}`;
      }
      if (previousTableCell && tableCell) output += '\t';
      if (text && (block || linePending) && output && !output.endsWith('\n') && !text.startsWith('\n')) output += '\n';
      output += text;
      if (text) linePending = block;
      previousTableCell = tableCell;
    }
    return output;
  }
  return renderNodes(value.nodes);
}

const mentionTextSchema = { type: 'string', minLength: 1, maxLength: MAX_MENTION_TEXT, pattern: '\\S', not: { pattern: rejectedText.source } };
const mentionTargetSchemas = {
  person: mentionTextSchema,
  document: { type: 'string', maxLength: MAX_URL, pattern: mentionDocumentUrl.source, not: { pattern: rejectedUrl.source } },
  date: { type: 'string', format: 'date', minLength: 10, maxLength: 10, pattern: '^(?!0000)\\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\\d|3[01])$' },
};
const mentionSchema = { type: 'object', additionalProperties: false, required: ['tag', 'kind', 'target', 'label'], properties: {
  tag: { const: 'mention' }, kind: { enum: mentionKinds }, target: { type: 'string' }, label: mentionTextSchema,
}, allOf: Object.entries(mentionTargetSchemas).map(([kind, target]) => ({
  if: { properties: { kind: { const: kind } } }, then: { properties: { target } },
})) };
const elementTags = SMART_RICH_TEXT_TAGS.filter(tag => tag !== 'mention');

function printVariableSchema(fieldId) {
  const tag = { const: 'printVariable' };
  return { anyOf: [
    { type: 'object', additionalProperties: false, required: ['tag', 'kind', 'fieldId', 'label'],
      properties: { tag, kind: { enum: printFieldKinds }, fieldId, label: mentionTextSchema } },
    { type: 'object', additionalProperties: false, required: ['tag', 'kind'],
      properties: { tag, kind: { enum: printSystemKinds } } },
    { type: 'object', additionalProperties: false, required: ['tag', 'kind', 'label'],
      properties: { tag, kind: { const: 'removedField' }, label: mentionTextSchema } },
  ] };
}

function nodeListSchema(depth, printIdSchema) {
  const tags = { type: 'string', enum: elementTags };
  const url = { type: 'string', minLength: 1, maxLength: MAX_URL };
  const properties = { tag: tags, href: url, src: url, alt: { type: 'string', maxLength: MAX_ALT }, checked: { type: 'boolean' } };
  for (const property of colorProperties) properties[property] = { type: 'string', minLength: 7, maxLength: 7, pattern: hexColor.source };
  properties.fontSize = { type: 'integer', enum: printIdSchema ? SMART_PRINT_TEXT_FONT_SIZES : SMART_RICH_TEXT_FONT_SIZES };
  properties.align = { type: 'string', enum: SMART_RICH_TEXT_ALIGNMENTS };
  const inlineStyleProperties = [...colorProperties, 'fontSize'], blockStyleProperties = ['align'];
  if (printIdSchema) {
    properties.fontFamily = { enum: SMART_PRINT_TEXT_FONT_FAMILIES };
    properties.lineHeight = { enum: SMART_PRINT_TEXT_LINE_HEIGHTS };
    properties.printRepeatLink = printIdSchema;
    inlineStyleProperties.push('fontFamily');
    blockStyleProperties.push('lineHeight');
  }
  if (depth < MAX_DEPTH) properties.children = nodeListSchema(depth + 1, printIdSchema);
  else properties.children = { type: 'array', maxItems: 0 };
  if (depth === 1) properties.layout = { const: 'columns' };
  const onlyOn = (attribute, tag, required = false) => ({
    if: { properties: { tag: { const: tag } } }, ...(required ? { then: { required: [attribute] } } : {}),
    else: { not: { required: [attribute] } },
  });
  return { type: 'array', maxItems: MAX_NODES, items: { anyOf: [
    { type: 'string', maxLength: SMART_RICH_TEXT_MAX_TEXT },
    mentionSchema,
    ...(printIdSchema ? [printVariableSchema(printIdSchema)] : []),
    { type: 'object', additionalProperties: false, properties, required: ['tag'], allOf: [
      onlyOn('href', 'a', true), onlyOn('src', 'img', true), onlyOn('alt', 'img'), onlyOn('checked', 'li'),
      ...(printIdSchema ? [onlyOn('printRepeatLink', 'tr')] : []),
      ...(depth === 1 ? [{ if: { required: ['layout'] }, then: { required: ['children'], properties: {
        tag: { const: 'div' }, children: { minItems: SMART_RICH_TEXT_COLUMN_COUNTS[0], maxItems: SMART_RICH_TEXT_COLUMN_COUNTS.at(-1),
          items: { type: 'object', required: ['tag'], properties: { tag: { const: 'div' } } } },
      } } }] : []),
      { if: { properties: { tag: { enum: SMART_RICH_TEXT_STYLE_TAGS } } },
        else: { not: { anyOf: inlineStyleProperties.map(name => ({ required: [name] })) } } },
      { if: { properties: { tag: { enum: SMART_RICH_TEXT_ALIGN_TAGS } } }, else: { not: printIdSchema
        ? { anyOf: blockStyleProperties.map(name => ({ required: [name] })) } : { required: blockStyleProperties } } },
      { if: { properties: { tag: { enum: SMART_RICH_TEXT_VOID_TAGS } } }, then: { not: { required: ['children'] } } },
    ] },
  ] } };
}

export const SMART_RICH_TEXT_SCHEMA = { type: 'object', additionalProperties: false, required: ['format', 'nodes'], properties: {
  format: { const: FORMAT }, nodes: nodeListSchema(1),
} };

export function createSmartPrintTextLayoutSchema(fieldIdSchema) {
  return {
    type: 'object', additionalProperties: false, required: ['format', 'nodes'],
    description: '正文变量引用本表字段。明细变量仅能放在关联行的单元格中，引用本文档内关联表的字段。',
    properties: { format: { const: SMART_PRINT_TEXT_FORMAT }, nodes: nodeListSchema(1, fieldIdSchema) },
  };
}
