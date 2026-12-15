import { readZipEntries } from './core/spreadsheet-archive.js';
import { jpegDimensions, projectAssetPrefixMatches } from './core/project-asset-validation.js';
import { DOCM_ASSET_MIME, DOTM_ASSET_MIME, DOTX_ASSET_MIME, MACRO_OFFICE_ASSET_MAIN_TYPES, verifyProjectAssetBlob } from './core/project-asset-types.js';

const WORD = ['http://schemas.openxmlformats.org/wordprocessingml/2006/main', 'http://purl.oclc.org/ooxml/wordprocessingml/main'];
const DRAWING = ['http://schemas.openxmlformats.org/drawingml/2006/main', 'http://purl.oclc.org/ooxml/drawingml/main'];
const WORD_DRAWING = ['http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing', 'http://purl.oclc.org/ooxml/drawingml/wordprocessingDrawing'];
const OFFICE_RELS = ['http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'http://purl.oclc.org/ooxml/officeDocument/relationships'];
const PACKAGE_RELS = ['http://schemas.openxmlformats.org/package/2006/relationships'];
const CONTENT_TYPES = ['http://schemas.openxmlformats.org/package/2006/content-types'];
const COMPATIBILITY = ['http://schemas.openxmlformats.org/markup-compatibility/2006'];
const MAIN = 'word/document.xml';
const MAIN_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml';
const wordVariants = { dotx: DOTX_ASSET_MIME, docm: DOCM_ASSET_MIME, dotm: DOTM_ASSET_MIME };
const MAX_XML_BYTES = 4 * 1024 * 1024;
const MAX_XML_ELEMENTS = 60000;
const MAX_XML_DEPTH = 64;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_IMAGE_SIDE = 8192;
const MAX_IMAGE_PIXELS = 24 * 1024 * 1024;
const MAX_IMAGE_REFERENCES = 128;

const invalid = message => Error('Word 文档无法预览：' + message);
const matches = (node, name, namespace = WORD) => node?.localName === name && namespace.includes(node.namespaceURI);
const children = (node, name, namespace = WORD) => Array.from(node?.children ?? []).filter(element => matches(element, name, namespace));
function child(node, name, namespace = WORD) {
  for (const element of node?.children ?? []) if (matches(element, name, namespace)) return element;
}
const wordAttr = (node, name) => node?.getAttributeNS(node.namespaceURI, name);
const value = (node, name) => wordAttr(child(node, name), 'val');
const color = raw => /^[a-f\d]{6}$/i.test(raw ?? '') ? '#' + raw : '';
const flag = node => Boolean(node) && !/^(?:0|false|off)$/i.test(wordAttr(node, 'val') ?? '');

function measure(raw, min, max) {
  if (typeof raw !== 'string' || !/^-?\d{1,10}$/.test(raw)) return undefined;
  const number = Number(raw);
  return number >= min && number <= max ? number : undefined;
}

function parseXml(data, expected, namespaces, budget) {
  if (data.byteLength > MAX_XML_BYTES) throw invalid('正文或设置超过预览大小上限');
  const encoding = data[0] === 0xff && data[1] === 0xfe || data[0] === 0x3c && data[1] === 0 ? 'utf-16le'
    : data[0] === 0xfe && data[1] === 0xff || data[0] === 0 && data[1] === 0x3c ? 'utf-16be' : 'utf-8';
  let xml;
  try { xml = new TextDecoder(encoding, { fatal: true }).decode(data); }
  catch { throw invalid('正文或设置编码无效'); }
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw invalid('不支持 XML 文档类型声明');
  const parsed = new DOMParser().parseFromString(xml, 'application/xml'), root = parsed.documentElement;
  if (!matches(root, expected, namespaces) || parsed.doctype || parsed.getElementsByTagNameNS('*', 'parsererror').length) {
    throw invalid('正文或设置的 XML 无效');
  }
  let node = root, depth = 1;
  for (;;) {
    if (--budget.remaining < 0 || depth > MAX_XML_DEPTH) throw invalid('正文或设置过于复杂');
    if (node.firstElementChild) {
      node = node.firstElementChild;
      depth++;
      continue;
    }
    while (node !== root && !node.nextElementSibling) {
      node = node.parentElement;
      depth--;
    }
    if (node === root) break;
    node = node.nextElementSibling;
  }
  return root;
}

function resolvePartPath(owner, target) {
  if (!target || target.length > 1024 || target.startsWith('//')) return '';
  const absolute = target.startsWith('/');
  const segments = absolute || !owner ? [] : owner.split('/').slice(0, -1);
  for (const segment of (absolute ? target.slice(1) : target).split('/')) {
    let name;
    try { name = decodeURIComponent(segment); }
    catch { return ''; }
    if (!name || /[\\/:?#\x00-\x1f\x7f]/.test(name)) return '';
    if (name === '..') {
      if (!segments.length) return '';
      segments.pop();
    } else if (name !== '.') segments.push(name);
  }
  return segments.join('/');
}

function relationships(root, owner = '') {
  const byId = new Map(), seen = new Set();
  for (const node of children(root, 'Relationship', PACKAGE_RELS)) {
    const id = node.getAttribute('Id'), type = node.getAttribute('Type'), mode = node.getAttribute('TargetMode');
    if (!id || seen.has(id)) throw invalid('部件关系重复或无效');
    seen.add(id);
    if (mode && mode !== 'Internal') continue;
    const path = resolvePartPath(owner, node.getAttribute('Target'));
    if (path) byId.set(id, { path, type });
  }
  return byId;
}

const relationType = (relation, type) => OFFICE_RELS.some(prefix => relation.type === prefix + '/' + type);
const supportedProperties = new Set(['jc', 'spacing', 'shd', 'ind', 'outlineLvl', 'numPr', 'pageBreakBefore', 'b', 'i', 'sz', 'color', 'highlight', 'u', 'strike', 'dstrike', 'vertAlign', 'rFonts']);
const properties = node => new Map(Array.from(node?.children ?? [])
  .filter(item => WORD.includes(item.namespaceURI) && supportedProperties.has(item.localName)).map(item => [item.localName, item]));
const mergeProperties = (...sources) => new Map(sources.flatMap(source => [...(source ?? [])]));

function readStyles(root) {
  const byId = new Map(), defaults = child(root, 'docDefaults');
  const base = { p: properties(child(child(defaults, 'pPrDefault'), 'pPr')), r: properties(child(child(defaults, 'rPrDefault'), 'rPr')) };
  let defaultParagraph;
  for (const style of children(root, 'style')) {
    const id = wordAttr(style, 'styleId'), type = wordAttr(style, 'type');
    if (!id || !['paragraph', 'character'].includes(type)) continue;
    byId.set(id, { type, parent: value(style, 'basedOn'), name: value(style, 'name'), p: properties(child(style, 'pPr')), r: properties(child(style, 'rPr')) });
    if (type === 'paragraph' && /^(?:true|1|on)$/i.test(wordAttr(style, 'default') ?? '')) defaultParagraph = id;
  }
  const resolved = new Map();
  function resolve(id, type) {
    const style = byId.get(id);
    if (!style || style.type !== type) return undefined;
    if (resolved.has(id)) return resolved.get(id);
    const chain = [], seen = new Set();
    let current = id;
    while (byId.get(current)?.type === type && !seen.has(current) && chain.length < 24) {
      const entry = byId.get(current);
      chain.unshift(entry);
      seen.add(current);
      current = entry.parent;
    }
    const result = { name: style.name, p: mergeProperties(...chain.map(entry => entry.p)), r: mergeProperties(...chain.map(entry => entry.r)) };
    resolved.set(id, result);
    return result;
  }
  return { base, defaultParagraph, resolve };
}

const LIST_FORMATS = Object.freeze({ decimal: 'decimal', decimalZero: 'decimal-leading-zero', lowerLetter: 'lower-alpha',
  upperLetter: 'upper-alpha', lowerRoman: 'lower-roman', upperRoman: 'upper-roman' });

function numberingLevels(node, name) {
  return new Map(children(node, name).map(level => [measure(wordAttr(level, 'ilvl'), 0, 8), level]));
}

function readNumbering(root) {
  const abstracts = new Map(children(root, 'abstractNum').map(node => [wordAttr(node, 'abstractNumId'), numberingLevels(node, 'lvl')]));
  const instances = new Map(children(root, 'num').map(node => [wordAttr(node, 'numId'), {
    levels: abstracts.get(value(node, 'abstractNumId')),
    overrides: numberingLevels(node, 'lvlOverride'),
  }]));
  return (id, depth) => {
    if (!id || id === '0') return undefined;
    const instance = instances.get(id), override = instance?.overrides.get(depth);
    const level = child(override, 'lvl') ?? instance?.levels?.get(depth);
    if (!level) return undefined;
    const format = value(level, 'numFmt');
    const ordered = format !== 'bullet' && format !== 'none';
    const start = measure(value(override, 'startOverride') ?? value(level, 'start'), 0, 999999) ?? 1;
    const marker = ordered ? (Object.hasOwn(LIST_FORMATS, format) ? LIST_FORMATS[format] : 'decimal') : format === 'none' ? 'none' : '';
    return { id, depth, ordered, start, marker };
  };
}

const HIGHLIGHTS = Object.freeze({ black: '#000', blue: '#00f', cyan: '#0ff', green: '#0f0', magenta: '#f0f', red: '#f00', yellow: '#ff0', white: '#fff',
  darkBlue: '#000080', darkCyan: '#008080', darkGreen: '#008000', darkMagenta: '#800080', darkRed: '#800000', darkYellow: '#808000', darkGray: '#808080', lightGray: '#c0c0c0' });

function styleRun(element, props) {
  const style = element.style, val = key => wordAttr(props.get(key), 'val');
  if (props.has('b')) style.fontWeight = flag(props.get('b')) ? 'bold' : 'normal';
  if (props.has('i')) style.fontStyle = flag(props.get('i')) ? 'italic' : 'normal';
  const size = measure(val('sz'), 4, 288);
  if (size !== undefined) style.fontSize = String(size / 2) + 'pt';
  const foreground = color(val('color'));
  if (foreground) style.color = foreground;
  const highlight = val('highlight');
  const fill = Object.hasOwn(HIGHLIGHTS, highlight) ? HIGHLIGHTS[highlight] : color(wordAttr(props.get('shd'), 'fill'));
  if (fill) style.backgroundColor = fill;
  const decorations = [];
  if (props.has('u') && !/^(?:none|0|false|off)$/i.test(val('u') ?? '')) decorations.push('underline');
  if (flag(props.get('strike')) || flag(props.get('dstrike'))) decorations.push('line-through');
  if (decorations.length) style.textDecorationLine = decorations.join(' ');
  if (val('u') === 'double' || flag(props.get('dstrike'))) style.textDecorationStyle = 'double';
  const vertical = val('vertAlign');
  if (vertical === 'subscript' || vertical === 'superscript') {
    style.verticalAlign = vertical === 'subscript' ? 'sub' : 'super';
    if (size === undefined) style.fontSize = '0.8em';
  }
  const fonts = props.get('rFonts');
  const names = new Set(['ascii', 'eastAsia', 'hAnsi'].map(key => wordAttr(fonts, key))
    .filter(name => typeof name === 'string' && /^[\p{L}\p{N} _.-]{1,80}$/u.test(name)));
  if (names.size) style.fontFamily = [...names].map(name => '"' + name + '"').concat('serif').join(', ');
}

const ALIGNMENTS = Object.freeze({ left: 'left', right: 'right', center: 'center', both: 'justify', distribute: 'justify', start: 'start', end: 'end' });

function styleParagraph(element, props, isList) {
  const style = element.style, alignment = wordAttr(props.get('jc'), 'val');
  if (Object.hasOwn(ALIGNMENTS, alignment)) style.textAlign = ALIGNMENTS[alignment];
  const spacing = props.get('spacing');
  for (const [property, attribute] of [['marginTop', 'before'], ['marginBottom', 'after']]) {
    const amount = measure(wordAttr(spacing, attribute), 0, 5760);
    if (amount !== undefined) style[property] = String(amount / 20) + 'pt';
  }
  const line = measure(wordAttr(spacing, 'line'), 1, 5760), lineRule = wordAttr(spacing, 'lineRule');
  if (line !== undefined) style.lineHeight = ['exact', 'atLeast'].includes(lineRule) ? String(line / 20) + 'pt' : String(Math.max(0.8, line / 240));
  const shade = color(wordAttr(props.get('shd'), 'fill'));
  if (shade) style.backgroundColor = shade;
  if (isList) return;
  const indent = props.get('ind');
  for (const [property, logical, physical] of [['marginInlineStart', 'start', 'left'], ['marginInlineEnd', 'end', 'right']]) {
    const amount = measure(wordAttr(indent, logical) ?? wordAttr(indent, physical), 0, 5760);
    if (amount !== undefined) style[property] = String(amount / 20) + 'pt';
  }
  const first = measure(wordAttr(indent, 'firstLine'), 0, 2880), hanging = measure(wordAttr(indent, 'hanging'), 0, 2880);
  if (first !== undefined || hanging !== undefined) style.textIndent = String((first ?? -hanging) / 20) + 'pt';
}

const CONTENT_WRAPPERS = new Set(['sdt', 'sdtContent', 'customXml', 'ins', 'moveTo', 'hyperlink', 'fldSimple', 'smartTag']);

function* content(node) {
  for (const element of node.children) {
    if (matches(element, 'AlternateContent', COMPATIBILITY)) {
      const branch = child(element, 'Choice', COMPATIBILITY) ?? child(element, 'Fallback', COMPATIBILITY);
      if (branch) yield* content(branch);
    } else if (WORD.includes(element.namespaceURI)) {
      if (CONTENT_WRAPPERS.has(element.localName)) yield* content(element);
      else yield element;
    }
  }
}

function imageDimensions(bytes, mime) {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (mime === 'image/png') {
    if (bytes.length < 33 || data.getUint32(8) !== 13 || data.getUint32(12) !== 0x49484452) return undefined;
    for (let offset = 8; offset + 12 <= data.byteLength;) {
      const type = data.getUint32(offset + 4), next = offset + 12 + data.getUint32(offset);
      if (next > data.byteLength || [0x6163544c, 0x6663544c, 0x66644154].includes(type)) return undefined;
      if (type === 0x49454e44 && next === data.byteLength) return [data.getUint32(16), data.getUint32(20)];
      offset = next;
    }
    return undefined;
  }
  return jpegDimensions(bytes);
}

function imagePart(bytes, path) {
  if (!bytes || bytes.length > MAX_IMAGE_BYTES) return undefined;
  const mime = /\.png$/i.test(path) ? 'image/png' : /\.jpe?g$/i.test(path) ? 'image/jpeg' : '';
  if (!projectAssetPrefixMatches(bytes, mime, bytes.length)) return undefined;
  const [width, height] = imageDimensions(bytes, mime) ?? [0, 0];
  if (!width || !height || width > MAX_IMAGE_SIDE || height > MAX_IMAGE_SIDE || width * height > MAX_IMAGE_PIXELS) return undefined;
  return { mime, width, height };
}

function firstDescendant(node, namespaces, name) {
  for (const namespace of namespaces) {
    const found = node.getElementsByTagNameNS(namespace, name)[0];
    if (found) return found;
  }
}

function createRenderer(document, entries, rels, styles, numbering, signal) {
  const images = new Map();
  let pixels = 0, references = 0, tableSlots = 0;
  function dispose() {
    signal?.removeEventListener('abort', dispose);
    for (const image of images.values()) if (image) URL.revokeObjectURL(image.url);
    images.clear();
  }
  signal?.addEventListener('abort', dispose, { once: true });

  function appendDrawing(element, drawing) {
    if (++references > MAX_IMAGE_REFERENCES) return;
    const blip = firstDescendant(drawing, DRAWING, 'blip');
    const id = OFFICE_RELS.map(ns => blip?.getAttributeNS(ns, 'embed')).find(Boolean), rel = rels.get(id);
    if (!rel || !relationType(rel, 'image')) return;
    let image = images.get(rel.path);
    if (!images.has(rel.path)) {
      const bytes = entries.get(rel.path), part = imagePart(bytes, rel.path);
      if (!part || pixels + part.width * part.height > MAX_IMAGE_PIXELS) image = null;
      else {
        pixels += part.width * part.height;
        image = { width: part.width, url: URL.createObjectURL(new Blob([bytes], { type: part.mime })) };
      }
      images.set(rel.path, image);
    }
    if (!image) return;
    const label = firstDescendant(drawing, WORD_DRAWING, 'docPr'), size = firstDescendant(drawing, WORD_DRAWING, 'extent');
    const width = measure(size?.getAttribute('cx'), 1, MAX_IMAGE_SIDE * 9525);
    const preview = document.createElement('img');
    preview.alt = (label?.getAttribute('descr') || label?.getAttribute('title') || '').slice(0, 1024);
    preview.width = width ? Math.max(1, Math.round(width / 9525)) : image.width;
    preview.decoding = 'async';
    if (references > 1) preview.loading = 'lazy';
    preview.src = image.url;
    element.append(preview);
  }

  function* paragraph(node, paginate) {
    const direct = child(node, 'pPr'), id = value(direct, 'pStyle') || styles.defaultParagraph;
    const style = styles.resolve(id, 'paragraph'), pStyle = mergeProperties(styles.base.p, style?.p, properties(direct));
    const baseRun = mergeProperties(styles.base.r, style?.r), outline = measure(wordAttr(pStyle.get('outlineLvl'), 'val'), 0, 8);
    const styleName = (style?.name || id || '').trim(), heading = /^(?:heading|标题)\s*([1-9])$/i.exec(styleName);
    const isTitle = /^(?:title|标题)$/i.test(styleName), level = outline === undefined ? Number(heading?.[1]) : outline + 1;
    const template = document.createElement(isTitle ? 'h1' : level ? 'h' + Math.min(6, level) : 'p');
    if (isTitle) template.className = 'attachment-docx-title';
    const num = pStyle.get('numPr'), list = numbering(value(num, 'numId'), measure(value(num, 'ilvl'), 0, 8) ?? 0);
    styleParagraph(template, pStyle, Boolean(list));
    let element = template.cloneNode(false), continuation = false, hasRunBreak = false;
    if (paginate && flag(pStyle.get('pageBreakBefore'))) yield { pageBreak:'boundary' };
    for (const run of content(node)) {
      if (!matches(run, 'r')) continue;
      const directRun = child(run, 'rPr'), charStyle = styles.resolve(value(directRun, 'rStyle'), 'character');
      let span = document.createElement('span');
      styleRun(span, mergeProperties(baseRun, charStyle?.r, properties(directRun)));
      for (const part of content(run)) {
        const manualBreak = part.localName === 'br' && wordAttr(part, 'type') === 'page';
        if (paginate && (manualBreak || part.localName === 'lastRenderedPageBreak')) {
          if (span.hasChildNodes()) element.append(span);
          if (element.hasChildNodes()) {
            yield { element, list, continuation };
            continuation = true;
          }
          yield { pageBreak:manualBreak ? 'manual' : 'boundary' };
          hasRunBreak = true;
          element = template.cloneNode(false);
          span = span.cloneNode(false);
        } else if (part.localName === 't') span.append(part.textContent);
        else if (part.localName === 'tab') span.append('\t');
        else if (part.localName === 'softHyphen') span.append('\u00ad');
        else if (part.localName === 'noBreakHyphen') span.append('\u2011');
        else if (part.localName === 'br' || part.localName === 'cr') span.append(document.createElement('br'));
        else if (part.localName === 'drawing') appendDrawing(span, part);
      }
      if (span.hasChildNodes()) element.append(span);
    }
    if (!hasRunBreak && !element.hasChildNodes()) element.append(document.createElement('br'));
    if (element.hasChildNodes()) yield { element, list, continuation };
  }

  function table(node) {
    const element = document.createElement('table'), body = document.createElement('tbody');
    element.append(body);
    let merges = new Map(), rows = 0;
    for (const row of content(node)) {
      if (!matches(row, 'tr')) continue;
      if (++rows > 4096) throw invalid('表格超过预览规模上限');
      const tr = body.insertRow(), rowProps = child(row, 'trPr'), header = flag(child(rowProps, 'tblHeader'));
      let column = measure(value(rowProps, 'gridBefore'), 0, 64) ?? 0;
      if (column) {
        const padding = tr.insertCell();
        padding.colSpan = column;
        padding.setAttribute('aria-hidden', 'true');
      }
      const nextMerges = new Map();
      for (const cell of content(row)) {
        if (!matches(cell, 'tc')) continue;
        const props = child(cell, 'tcPr'), span = measure(value(props, 'gridSpan'), 1, 64) ?? 1;
        const merge = child(props, 'vMerge'), restart = wordAttr(merge, 'val') === 'restart', above = merges.get(column);
        if (merge && !restart && above?.colSpan === span) {
          above.rowSpan++;
          nextMerges.set(column, above);
        } else {
          const td = document.createElement(header ? 'th' : 'td');
          if (header) td.scope = 'col';
          td.colSpan = span;
          const fill = color(wordAttr(child(props, 'shd'), 'fill'));
          if (fill) td.style.backgroundColor = fill;
          const valign = value(props, 'vAlign');
          if (['top', 'center', 'bottom'].includes(valign)) td.style.verticalAlign = valign === 'center' ? 'middle' : valign;
          tr.append(td);
          appendBlocks(td, cell);
          if (restart) nextMerges.set(column, td);
        }
        column += span;
      }
      tableSlots += column;
      if (column > 256 || tableSlots > 250000) throw invalid('表格超过预览规模上限');
      merges = nextMerges;
    }
    return element;
  }

  function appendBlocks(host, source, openPage) {
    const counters = new Map(), levels = [];
    let pendingPage = Boolean(openPage), hasPage = false, manualBreaks = 0;
    function currentHost() {
      if (pendingPage) {
        // A saved position or paragraph start can coincide with a manual break.
        // Repeated authored breaks can separate existing content by blank pages.
        if (hasPage) for (let index = 1; index < manualBreaks; index++) openPage();
        host = openPage();
        hasPage = true;
        pendingPage = false;
        manualBreaks = 0;
        levels.length = 0;
      }
      return host;
    }
    for (const node of content(source)) {
      signal?.throwIfAborted();
      if (matches(node, 'tbl')) {
        levels.length = 0;
        currentHost().append(table(node));
      } else if (matches(node, 'p')) {
        for (const fragment of paragraph(node, Boolean(openPage))) {
          if (fragment.pageBreak) {
            pendingPage = true;
            if (fragment.pageBreak === 'manual') manualBreaks++;
            continue;
          }
          const page = currentHost();
          const { element, list, continuation } = fragment;
          if (!list) {
            levels.length = 0;
            page.append(element);
            continue;
          }
          const { id, depth, ordered, start, marker } = list;
          while (levels.length && (levels.at(-1).id !== id || levels.at(-1).depth > depth)) levels.pop();
          const counts = counters.get(id) ?? [];
          if (!continuation) {
            counts.length = depth + 1;
            counts[depth] = (counts[depth] ?? start - 1) + 1;
            counters.set(id, counts);
          }
          if (levels.at(-1)?.depth !== depth) {
            const group = document.createElement(ordered ? 'ol' : 'ul');
            if (ordered) group.start = counts[depth];
            if (marker) group.style.listStyleType = marker;
            (levels.at(-1)?.element.lastElementChild ?? page).append(group);
            levels.push({ element: group, depth, id });
          }
          const item = document.createElement('li');
          if (continuation) item.style.listStyleType = 'none';
          item.append(element);
          levels.at(-1).element.append(item);
        }
      }
    }
  }

  return { appendBlocks, dispose };
}

export async function renderDocxAttachment(bytes, document, { format = 'docx', signal } = {}) {
  signal?.throwIfAborted();
  if (format !== 'docx' && (!Object.hasOwn(wordVariants, format) || !await verifyProjectAssetBlob(new Blob([bytes]), wordVariants[format]))) {
    throw invalid(`不是受支持的 ${format.toUpperCase()} 文件`);
  }
  signal?.throwIfAborted();
  let entries;
  try { entries = await readZipEntries(bytes); }
  catch (error) {
    signal?.throwIfAborted();
    throw invalid(error.message.replace(/^Excel 文件无效：/, ''));
  }
  signal?.throwIfAborted();
  const budget = { remaining: MAX_XML_ELEMENTS };
  function part(path, expected, namespaces = WORD, required = false) {
    const data = entries.get(path);
    if (data) return parseXml(data, expected, namespaces, budget);
    if (required) throw invalid('缺少必要的文档部件');
  }
  const types = part('[Content_Types].xml', 'Types', CONTENT_TYPES, true);
  const mainType = format === 'docx' ? MAIN_TYPE : MACRO_OFFICE_ASSET_MAIN_TYPES[wordVariants[format]] ?? `${DOTX_ASSET_MIME}.main+xml`;
  if (!children(types, 'Override', CONTENT_TYPES).some(node => node.getAttribute('PartName') === '/' + MAIN && node.getAttribute('ContentType') === mainType)) {
    throw invalid(`不是受支持的 ${format.toUpperCase()} 文件`);
  }
  const rootRels = relationships(part('_rels/.rels', 'Relationships', PACKAGE_RELS, true));
  if (![...rootRels.values()].some(rel => relationType(rel, 'officeDocument') && rel.path === MAIN)) throw invalid('正文关系无效');
  const root = part(MAIN, 'document', WORD, true), body = child(root, 'body');
  if (!body) throw invalid('缺少正文');
  const rels = relationships(part('word/_rels/document.xml.rels', 'Relationships', PACKAGE_RELS), MAIN);
  const pathFor = type => [...rels.values()].find(rel => relationType(rel, type))?.path ?? 'word/' + type + '.xml';
  const styles = readStyles(part(pathFor('styles'), 'styles'));
  const numbering = readNumbering(part(pathFor('numbering'), 'numbering'));
  const element = document.createElement('article');
  element.className = 'attachment-docx-document';
  const renderer = createRenderer(document, entries, rels, styles, numbering, signal);
  const pages = [];
  let currentPage = 0;
  try {
    renderer.appendBlocks(element, body, () => {
      const page = document.createElement('section');
      page.className = 'attachment-docx-page';
      page.dataset.docxPage = String(pages.length);
      page.setAttribute('aria-label', `第 ${pages.length + 1} 页`);
      page.hidden = pages.length > 0;
      pages.push(page);
      element.append(page);
      return page;
    });
    signal?.throwIfAborted();
    if (!pages.length) throw invalid('没有可显示的正文');
    function showPage(index) {
      if (!Number.isSafeInteger(index) || index < 0 || index >= pages.length) return false;
      if (index !== currentPage) {
        pages[currentPage].hidden = true;
        pages[index].hidden = false;
        currentPage = index;
      }
      return true;
    }
    return { element, dispose: renderer.dispose, pageCount:pages.length, showPage };
  } catch (error) {
    renderer.dispose();
    throw error;
  } finally {
    entries.clear();
  }
}
