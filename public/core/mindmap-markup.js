import { MINDMAP_LIMITS, fail } from './mindmap-limits.js';

const XML_NAMES = /^[A-Za-z_\u0080-\uFFFF][\w.\-:\u0080-\uFFFF]*$/u;
const XML_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const HTML_ENTITIES = { ...XML_ENTITIES, nbsp: ' ', ensp: ' ', emsp: ' ', thinsp: ' ', ndash: '–', mdash: '—', hellip: '…', copy: '©', reg: '®', bull: '•', middot: '·', laquo: '«', raquo: '»', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', trade: '™', NewLine: '\n', Tab: '\t' };
const validXMLPoint = n => n === 9 || n === 10 || n === 13 || (n >= 0x20 && n <= 0xD7FF) || (n >= 0xE000 && n <= 0xFFFD) || (n >= 0x10000 && n <= 0x10FFFF);
export const localName = name => name.slice(name.lastIndexOf(':') + 1);
export const elements = (node, name) => node.children.filter(c => typeof c !== 'string' && (!name || c.local === name));
export const first = (node, name) => elements(node, name)[0];
export function attr(node, name) {
  if (Object.hasOwn(node.attrs, name)) return node.attrs[name];
  const keys = Object.keys(node.attrs).filter(k => localName(k) === name);
  if (keys.length > 1) fail('INVALID_XML', `XML 属性 ${name} 存在歧义。`);
  return keys.length ? node.attrs[keys[0]] : undefined;
}
export function textContent(node) { return node.children.map(c => typeof c === 'string' ? c : textContent(c)).join(''); }

export function decodeEntities(text, html = false, warn = () => {}) {
  const values = html ? HTML_ENTITIES : XML_ENTITIES;
  if (!html && /&(?!#(?:[0-9]+|x[0-9a-fA-F]+);|[A-Za-z][A-Za-z0-9]*;)/u.test(text)) {
    fail('INVALID_XML_ENTITY', 'XML 含有未转义或不完整的实体。');
  }
  return text.replace(/&(#(?:x[0-9a-fA-F]+|[0-9]+)|[A-Za-z][A-Za-z0-9]*);/gu, (whole, key) => {
    if (key[0] === '#') {
      const n = key[1] === 'x' ? Number.parseInt(key.slice(2), 16) : Number.parseInt(key.slice(1), 10);
      if (!validXMLPoint(n)) {
        if (!html) fail('INVALID_XML_ENTITY', 'XML 实体包含无效字符。');
        warn('HTML_ENTITY_UNRESOLVED'); return whole;
      }
      return String.fromCodePoint(n);
    }
    if (Object.hasOwn(values, key)) return values[key];
    if (!html) fail('INVALID_XML_ENTITY', `XML 使用了不支持的实体 &${key};。`);
    warn('HTML_ENTITY_UNRESOLVED'); return whole;
  });
}

/** A small non-validating XML reader: no DTD, entity expansion, network or DOM. */
export function parseXML(source) {
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/iu.test(source)) fail('XML_DTD_FORBIDDEN', '不允许 XML DTD 或自定义实体。');
  for (const ch of source) if (!validXMLPoint(ch.codePointAt(0))) fail('INVALID_XML', 'XML 包含无效字符。');
  const holder = { children: [] }, stack = [holder];
  let pos = 0, count = 0, rootCount = 0;
  while (pos < source.length) {
    if (source[pos] !== '<') {
      let end = source.indexOf('<', pos); if (end < 0) end = source.length;
      const raw = source.slice(pos, end);
      if (raw.includes(']]>')) fail('INVALID_XML', 'XML 文本包含非法 CDATA 终止符。');
      const value = decodeEntities(raw);
      if (stack.length === 1 && value.trim()) fail('INVALID_XML', 'XML 根元素外有文本。');
      stack.at(-1).children.push(value); pos = end; continue;
    }
    if (source.startsWith('<!--', pos)) {
      const end = source.indexOf('-->', pos + 4);
      if (end < 0 || source.slice(pos + 4, end).includes('--')) fail('INVALID_XML', 'XML 注释未正确结束。');
      pos = end + 3; continue;
    }
    if (source.startsWith('<![CDATA[', pos)) {
      if (stack.length === 1) fail('INVALID_XML', 'CDATA 必须在 XML 根元素内。');
      const end = source.indexOf(']]>', pos + 9);
      if (end < 0) fail('INVALID_XML', 'CDATA 未结束。');
      stack.at(-1).children.push(source.slice(pos + 9, end)); pos = end + 3; continue;
    }
    if (source.startsWith('<?', pos)) {
      const end = source.indexOf('?>', pos + 2);
      if (end < 0) fail('INVALID_XML', 'XML 处理指令未结束。');
      pos = end + 2; continue;
    }
    if (source.startsWith('<!', pos)) fail('INVALID_XML', 'XML 含有不支持的声明。');
    if (source.startsWith('</', pos)) {
      const end = source.indexOf('>', pos + 2);
      const name = source.slice(pos + 2, end).trim();
      if (end < 0 || !XML_NAMES.test(name) || stack.length === 1 || stack.at(-1).name !== name) fail('INVALID_XML', 'XML 元素没有正确配对。');
      stack.pop(); pos = end + 1; continue;
    }
    pos++;
    const nameStart = pos;
    while (pos < source.length && !/[\s/>]/u.test(source[pos])) pos++;
    const name = source.slice(nameStart, pos);
    if (!XML_NAMES.test(name)) fail('INVALID_XML', 'XML 元素名称无效。');
    const attrs = Object.create(null);
    let selfClosing = false, ended = false;
    while (pos < source.length) {
      const before = pos;
      while (/\s/u.test(source[pos] || '') && pos < source.length) pos++;
      if (source.startsWith('/>', pos)) { selfClosing = true; pos += 2; ended = true; break; }
      if (source[pos] === '>') { pos++; ended = true; break; }
      if (pos === before) fail('INVALID_XML', 'XML 属性之间缺少空白。');
      const start = pos;
      while (pos < source.length && !/[\s=/>]/u.test(source[pos])) pos++;
      const key = source.slice(start, pos);
      if (!XML_NAMES.test(key) || Object.hasOwn(attrs, key)) fail('INVALID_XML', 'XML 属性无效或重复。');
      while (/\s/u.test(source[pos] || '') && pos < source.length) pos++;
      if (source[pos++] !== '=') fail('INVALID_XML', 'XML 属性缺少等号。');
      while (/\s/u.test(source[pos] || '') && pos < source.length) pos++;
      const quote = source[pos++];
      if (quote !== '"' && quote !== "'") fail('INVALID_XML', 'XML 属性值必须加引号。');
      const end = source.indexOf(quote, pos);
      if (end < 0 || source.slice(pos, end).includes('<')) fail('INVALID_XML', 'XML 属性值无效。');
      attrs[key] = decodeEntities(source.slice(pos, end).replace(/[\t\n\r]/gu, ' ')); pos = end + 1;
    }
    if (!ended) fail('INVALID_XML', 'XML 起始标签未结束。');
    if (++count > MINDMAP_LIMITS.xmlElements) fail('XML_TOO_MANY_ELEMENTS', 'XML 元素数量超过 50000。');
    if (stack.length > MINDMAP_LIMITS.xmlDepth) fail('XML_TOO_DEEP', 'XML 嵌套深度超过 256。');
    const node = { name, local: localName(name), attrs, children: [] };
    if (stack.length === 1 && ++rootCount > 1) fail('INVALID_XML', 'XML 只能包含一个根元素。');
    stack.at(-1).children.push(node);
    if (!selfClosing) stack.push(node);
  }
  if (stack.length !== 1 || rootCount !== 1) fail('INVALID_XML', 'XML 不完整。');
  return elements(holder)[0];
}

const VOID = new Set(['area','base','br','col','embed','hr','img','input','link','meta','param','source','track','wbr']);
const ACTIVE = new Set(['script','style','iframe','object','embed','template','head','noscript']);
const BLOCK = new Set(['p','div','br','li','h1','h2','h3','h4','h5','h6','tr','section','blockquote']);
/** Tolerant HTML list reader. Never hands markup to a browser DOM or executes it. */
export function parseHTML(source, warn = () => {}) {
  const holder = { name: 'fragment', local: 'fragment', attrs: Object.create(null), children: [] };
  const stack = [holder]; let pos = 0, count = 0;
  while (pos < source.length) {
    if (source.startsWith('<!--', pos)) {
      const end = source.indexOf('-->', pos + 4); if (end < 0) fail('INVALID_HTML', 'HTML 注释未结束。'); pos = end + 3; continue;
    }
    if (source[pos] !== '<' || !/[!/?A-Za-z]/u.test(source[pos + 1] || '')) {
      let end = source.indexOf('<', pos + 1); if (end < 0) end = source.length;
      stack.at(-1).children.push(decodeEntities(source.slice(pos, end), true, warn)); pos = end; continue;
    }
    const start = pos++; let quote = '';
    while (pos < source.length) {
      const ch = source[pos++];
      if (quote) { if (ch === quote) quote = ''; }
      else if (ch === '"' || ch === "'") quote = ch;
      else if (ch === '>') break;
    }
    if (source[pos - 1] !== '>') fail('INVALID_HTML', 'HTML 标签未结束。');
    const tag = source.slice(start + 1, pos - 1).trim();
    if (tag.startsWith('!') || tag.startsWith('?')) continue;
    const closing = tag.startsWith('/'), match = /^\/?([A-Za-z][\w:-]*)/u.exec(tag);
    if (!match) continue;
    const name = match[1].toLowerCase();
    if (closing) {
      for (let i = stack.length - 1; i > 0; i--) if (stack[i].name === name) { stack.length = i; break; }
      continue;
    }
    if (++count > MINDMAP_LIMITS.xmlElements) fail('HTML_TOO_MANY_ELEMENTS', 'HTML 元素数量超过 50000。');
    if (ACTIVE.has(name)) {
      warn('HTML_ACTIVE_CONTENT_IGNORED');
      if (!VOID.has(name) && !tag.endsWith('/')) {
        const close = new RegExp(`</${name}\\s*>`, 'ig'); close.lastIndex = pos;
        const end = close.exec(source); pos = end ? close.lastIndex : source.length;
      }
      continue;
    }
    if (name === 'li') {
      // A new <li> closes its previous sibling but not a containing list item.
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].name === 'ul' || stack[i].name === 'ol') break;
        if (stack[i].name === 'li') { stack.length = i; break; }
      }
    }
    if (stack.length > MINDMAP_LIMITS.xmlDepth) fail('HTML_TOO_DEEP', 'HTML 嵌套深度超过 256。');
    const node = { name, local: name, attrs: Object.create(null), children: [] };
    const rest = tag.slice(match[0].length);
    const attribute = /([^\s=/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/gu;
    let a; while ((a = attribute.exec(rest))) node.attrs[a[1].toLowerCase()] = decodeEntities(a[2] ?? a[3] ?? a[4] ?? '', true, warn);
    if (name === 'a' && node.attrs.href) warn('LINKS_NOT_IMPORTED');
    if (name === 'img' || name === 'video' || name === 'audio') warn('ATTACHMENTS_NOT_IMPORTED');
    if (Object.keys(node.attrs).some(k => k.startsWith('on'))) warn('HTML_ACTIVE_CONTENT_IGNORED');
    stack.at(-1).children.push(node);
    if (!VOID.has(name) && !tag.endsWith('/')) stack.push(node);
  }
  return holder;
}

export function plainMarkup(node, { excludeLists = false } = {}) {
  let out = '';
  for (const child of node.children) {
    if (typeof child === 'string') { out += child; continue; }
    const tag = child.local.toLowerCase();
    if (ACTIVE.has(tag) || (excludeLists && (tag === 'ul' || tag === 'ol'))) continue;
    const value = plainMarkup(child, { excludeLists });
    out += BLOCK.has(tag) ? `\n${value}\n` : value;
  }
  return out;
}
export const compactMarkup = node => plainMarkup(node).replace(/\s+/gu, ' ').trim();
