import { readZipEntries } from './core/spreadsheet-archive.js';
import { PPSX_ASSET_MIME, POTX_ASSET_MIME, PPTM_ASSET_MIME, PPSM_ASSET_MIME, POTM_ASSET_MIME, MACRO_OFFICE_ASSET_MAIN_TYPES } from './core/project-asset-types.js';
import { jpegDimensions, projectAssetPrefixMatches, verifyProjectAsset } from './core/project-asset-validation.js';

const PRESENTATION = ['http://schemas.openxmlformats.org/presentationml/2006/main', 'http://purl.oclc.org/ooxml/presentationml/main'];
const DRAWING = ['http://schemas.openxmlformats.org/drawingml/2006/main', 'http://purl.oclc.org/ooxml/drawingml/main'];
const OFFICE_RELS = ['http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'http://purl.oclc.org/ooxml/officeDocument/relationships'];
const PACKAGE_RELS = ['http://schemas.openxmlformats.org/package/2006/relationships'];
const CONTENT_TYPES = ['http://schemas.openxmlformats.org/package/2006/content-types'];
const presentations = Object.freeze({
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  ppsx: PPSX_ASSET_MIME,
  potx: POTX_ASSET_MIME,
  pptm: PPTM_ASSET_MIME,
  ppsm: PPSM_ASSET_MIME,
  potm: POTM_ASSET_MIME,
});
const MAX_SLIDES = 500;
const MAX_XML_BYTES = 4 * 1024 * 1024;
const MAX_XML_ELEMENTS = 100000;
const MAX_XML_DEPTH = 64;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_IMAGE_SIDE = 8192;
const MAX_IMAGE_PIXELS = 24 * 1024 * 1024;
const MAX_IMAGES = 128;
const MAX_DRAWABLES_PER_SLIDE = 3000;
const EMU_PER_POINT = 12700;

const invalid = message => Error('演示文稿无法预览：' + message);
const isNode = (node, name, spaces) => node?.localName === name && spaces.includes(node.namespaceURI);
const elements = node => Array.from(node?.children ?? []);
const children = (node, name, spaces) => elements(node).filter(element => isNode(element, name, spaces));
const child = (node, name, spaces) => elements(node).find(element => isNode(element, name, spaces));
const p = (node, name) => child(node, name, PRESENTATION);
const a = (node, name) => child(node, name, DRAWING);
const attr = (node, name) => node?.getAttribute(name) ?? undefined;
const relId = (node, name) => OFFICE_RELS.map(space => node.getAttributeNS(space, name)).find(Boolean);
const off = value => ['0', 'false', 'off'].includes(value);
const on = value => ['1', 'true', 'on'].includes(value);

function number(node, name, lower, upper) {
  const raw = attr(node, name);
  if (!/^-?\d{1,12}$/.test(raw ?? '')) return undefined;
  const value = Number(raw);
  return value >= lower && value <= upper ? value : undefined;
}

function packagePath(owner, target) {
  if (!target || target.length > 1024 || target.startsWith('//')) return '';
  const absolute = target.startsWith('/');
  const parent = absolute || !owner ? [] : owner.split('/').slice(0, -1);
  for (const segment of (absolute ? target.slice(1) : target).split('/')) {
    let decoded;
    try { decoded = decodeURIComponent(segment); }
    catch { return ''; }
    if (!decoded || /[\\/:?#\x00-\x1f\x7f]/.test(decoded)) return '';
    if (decoded === '..') {
      if (!parent.length) return '';
      parent.pop();
    } else if (decoded !== '.') parent.push(decoded);
  }
  return parent.join('/');
}

function readPackage(entries, document, signal) {
  const parsed = new Map(), relationshipMaps = new Map();
  let remainingElements = MAX_XML_ELEMENTS;
  function part(path, name, spaces = PRESENTATION, required = true) {
    signal?.throwIfAborted();
    const bytes = entries.get(path);
    if (!bytes) {
      if (required) throw invalid('缺少所引用的文稿部件');
      return;
    }
    if (!parsed.has(path)) {
      if (bytes.byteLength > MAX_XML_BYTES) throw invalid('文稿部件超过预览大小上限');
      const encoding = bytes[0] === 0xff && bytes[1] === 0xfe || bytes[0] === 0x3c && bytes[1] === 0 ? 'utf-16le'
        : bytes[0] === 0xfe && bytes[1] === 0xff || bytes[0] === 0 && bytes[1] === 0x3c ? 'utf-16be' : 'utf-8';
      let xml;
      try { xml = new TextDecoder(encoding, { fatal: true }).decode(bytes); }
      catch { throw invalid('文稿编码无效'); }
      if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw invalid('不支持 XML 文档类型声明');
      const parsedDocument = new document.defaultView.DOMParser().parseFromString(xml, 'application/xml');
      const root = parsedDocument.documentElement;
      if (!isNode(root, name, spaces) || parsedDocument.doctype || parsedDocument.getElementsByTagNameNS('*', 'parsererror').length) {
        throw invalid('文稿 XML 部件无效');
      }
      let node = root, depth = 1;
      for (;;) {
        if (--remainingElements < 0 || depth > MAX_XML_DEPTH) throw invalid('文稿结构超过预览复杂度上限');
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
      parsed.set(path, root);
    }
    const root = parsed.get(path);
    if (!isNode(root, name, spaces)) throw invalid('所引用的文稿部件类型无效');
    return root;
  }

  function relations(owner) {
    if (relationshipMaps.has(owner)) return relationshipMaps.get(owner);
    const nameStart = owner.lastIndexOf('/') + 1;
    const path = owner ? `${owner.slice(0, nameStart)}_rels/${owner.slice(nameStart)}.rels` : '_rels/.rels';
    const root = part(path, 'Relationships', PACKAGE_RELS, !owner);
    const refs = new Map(), seen = new Set();
    for (const node of children(root, 'Relationship', PACKAGE_RELS)) {
      const id = attr(node, 'Id'), mode = attr(node, 'TargetMode');
      if (!id || seen.has(id)) throw invalid('文稿部件关系重复或无效');
      seen.add(id);
      if (mode && mode !== 'Internal') continue;
      const target = packagePath(owner, attr(node, 'Target'));
      const type = attr(node, 'Type');
      const prefix = OFFICE_RELS.find(space => type?.startsWith(space + '/'));
      if (target && prefix) refs.set(id, { path: target, type: type.slice(prefix.length + 1) });
    }
    relationshipMaps.set(owner, refs);
    return refs;
  }

  return { part, relations };
}

const slideTree = root => p(p(root, 'cSld'), 'spTree');
const link = (refs, type) => [...refs.values()].find(ref => ref.type === type)?.path;

function readPresentation(packageParts, format) {
  const { part, relations } = packageParts;
  const mainPath = link(relations(''), 'officeDocument');
  const types = part('[Content_Types].xml', 'Types', CONTENT_TYPES);
  const mime = presentations[format];
  const expectedType = MACRO_OFFICE_ASSET_MAIN_TYPES[mime] ?? `${mime}.main+xml`;
  if (!mainPath || !children(types, 'Override', CONTENT_TYPES).some(node =>
    packagePath('', attr(node, 'PartName')) === mainPath && attr(node, 'ContentType') === expectedType)) {
    throw invalid(`需要有效的 ${format.toUpperCase()} 演示文稿`);
  }
  const main = part(mainPath, 'presentation'), refs = relations(mainPath);
  const size = p(main, 'sldSz');
  const width = size ? number(size, 'cx', 100000, 100000000) : 9144000;
  const height = size ? number(size, 'cy', 100000, 100000000) : 6858000;
  if (!width || !height) throw invalid('幻灯片尺寸无效');
  const ids = children(p(main, 'sldIdLst'), 'sldId', PRESENTATION);
  if ((format === 'potx' || format === 'potm') && !ids.length) throw invalid('模板中没有已保存的幻灯片，请下载原件查看设计');
  if (!ids.length || ids.length > MAX_SLIDES) throw invalid(`幻灯片页数须在 1 至 ${MAX_SLIDES} 页之间`);
  const used = new Set();
  const slides = ids.map(id => {
    const ref = refs.get(relId(id, 'id'));
    if (ref?.type !== 'slide' || used.has(ref.path)) throw invalid('幻灯片关系缺失、重复或无效');
    used.add(ref.path);
    const root = part(ref.path, 'sld'), slideRefs = relations(ref.path);
    if (!slideTree(root)) throw invalid('幻灯片正文缺失');
    const layoutPath = link(slideRefs, 'slideLayout');
    const layout = layoutPath && part(layoutPath, 'sldLayout');
    const layoutRefs = layout ? relations(layoutPath) : new Map();
    const masterPath = link(layoutRefs, 'slideMaster');
    const master = masterPath && part(masterPath, 'sldMaster');
    const masterRefs = master ? relations(masterPath) : new Map();
    const themePath = link(masterRefs, 'theme');
    const theme = themePath && part(themePath, 'theme', DRAWING);
    return { root, slideRefs, layout, layoutRefs, master, masterRefs, theme };
  });
  return { width, height, slides, defaultTextStyle: p(main, 'defaultTextStyle') };
}

const DEFAULT_THEME = Object.freeze({ dk1: '000000', lt1: 'ffffff', dk2: '44546a', lt2: 'e7e6e6',
  accent1: '4472c4', accent2: 'ed7d31', accent3: 'a5a5a5', accent4: 'ffc000', accent5: '5b9bd5', accent6: '70ad47',
  hlink: '0563c1', folHlink: '954f72' });
const COLOR_MAP = Object.freeze({ bg1: 'lt1', tx1: 'dk1', bg2: 'lt2', tx2: 'dk2' });
const hex = raw => /^[a-f\d]{6}$/i.test(raw ?? '') ? raw : undefined;
const colorChoices = ['srgbClr', 'sysClr', 'schemeClr', 'prstClr'];
const colorNode = container => elements(container).find(node => DRAWING.includes(node.namespaceURI) && colorChoices.includes(node.localName));
const presetColors = Object.freeze({ black: '000000', white: 'ffffff', red: 'ff0000', blue: '0000ff', green: '008000',
  yellow: 'ffff00', gray: '808080', grey: '808080', navy: '000080', cyan: '00ffff', magenta: 'ff00ff' });

function colorValue(node, palette, mapping) {
  if (!node) return '';
  const value = attr(node, 'val');
  let base;
  switch (node.localName) {
    case 'srgbClr': base = hex(value); break;
    case 'sysClr': base = hex(attr(node, 'lastClr')); break;
    case 'schemeClr': base = palette[mapping[value] || value]; break;
    case 'prstClr': base = presetColors[value]; break;
  }
  if (!hex(base)) return '';
  let opacity = 1;
  const channels = base.match(/../g).map(part => Number.parseInt(part, 16));
  for (const effect of elements(node)) {
    if (!DRAWING.includes(effect.namespaceURI)) continue;
    const percent = number(effect, 'val', 0, 100000);
    if (percent === undefined) continue;
    const factor = percent / 100000;
    if (effect.localName === 'alpha') opacity = factor;
    if (effect.localName === 'tint' || effect.localName === 'shade') {
      for (let index = 0; index < 3; index++) {
        channels[index] = effect.localName === 'shade' ? channels[index] * factor : 255 - (255 - channels[index]) * factor;
      }
    }
  }
  return `rgba(${channels.map(Math.round).join(', ')}, ${opacity})`;
}

function themeStyles(slide) {
  const themeElements = a(slide.theme, 'themeElements'), scheme = a(themeElements, 'clrScheme');
  const palette = Object.fromEntries(Object.entries(DEFAULT_THEME).map(([key, fallback]) => {
    const definition = colorNode(a(scheme, key));
    return [key, hex(attr(definition, 'lastClr') || attr(definition, 'val')) ?? fallback];
  }));
  const colorMap = a(p(slide.root, 'clrMapOvr'), 'overrideClrMapping') ?? a(p(slide.layout, 'clrMapOvr'), 'overrideClrMapping') ?? p(slide.master, 'clrMap');
  const mapping = Object.fromEntries([...Object.keys(COLOR_MAP), ...Object.keys(DEFAULT_THEME)].map(key => [key, attr(colorMap, key) ?? COLOR_MAP[key] ?? key]));
  return { color: fill => colorValue(colorNode(fill), palette, mapping), fontScheme: a(themeElements, 'fontScheme'),
    textColor: `#${hex(palette[mapping.tx1]) ?? DEFAULT_THEME.dk1}` };
}

const nonvisual = Object.freeze({ sp: 'nvSpPr', pic: 'nvPicPr', graphicFrame: 'nvGraphicFramePr', cxnSp: 'nvCxnSpPr', grpSp: 'nvGrpSpPr' });
const shapeMeta = shape => p(shape, nonvisual[shape.localName]);
const placeholder = shape => p(p(shapeMeta(shape), 'nvPr'), 'ph');
const phType = shape => attr(placeholder(shape), 'type') ?? 'obj';
const isTitle = type => type === 'title' || type === 'ctrTitle';

function placeholderInheritance(layout, master) {
  const layouts = new Map(), masters = new Map();
  for (const shape of elements(slideTree(layout))) {
    const ph = placeholder(shape);
    if (!ph) continue;
    const index = attr(ph, 'idx') ?? '0', type = phType(shape), byType = layouts.get(index) ?? new Map();
    if (!byType.has(type)) byType.set(type, shape);
    layouts.set(index, byType);
  }
  for (const shape of elements(slideTree(master))) {
    if (placeholder(shape) && !masters.has(phType(shape))) masters.set(phType(shape), shape);
  }
  return shape => {
    const ph = placeholder(shape);
    if (!ph) return [shape];
    const byType = layouts.get(attr(ph, 'idx') ?? '0');
    const layoutShape = byType?.get(phType(shape)) ?? byType?.values().next().value;
    const type = phType(layoutShape ?? shape);
    const alternate = isTitle(type) ? 'title' : ['sldNum', 'dt', 'ftr', 'hdr'].includes(type) ? type : 'body';
    return [shape, layoutShape, masters.get(type) ?? masters.get(alternate)].filter(Boolean);
  };
}

const firstAttr = (nodes, name) => nodes.map(node => attr(node, name)).find(value => value !== undefined);
const firstNumber = (nodes, name, low, high) => nodes.map(node => number(node, name, low, high)).find(value => value !== undefined);
const findChild = (nodes, name) => nodes.map(node => a(node, name)).find(Boolean);
const percent = (value, total) => `${100 * value / total}%`;

function transform(shape, props) {
  const transforms = [p(shape, 'xfrm'), ...props.map(node => a(node, 'xfrm'))].filter(Boolean);
  const offsets = transforms.map(node => a(node, 'off')), sizes = transforms.map(node => a(node, 'ext'));
  const x = firstNumber(offsets, 'x', -200000000, 200000000), y = firstNumber(offsets, 'y', -200000000, 200000000);
  const width = firstNumber(sizes, 'cx', 0, 200000000), height = firstNumber(sizes, 'cy', 0, 200000000);
  if ([x, y, width, height].some(value => value === undefined)) return;
  return { transforms, x, y, width, height };
}

function positionShape(element, box, frame) {
  const { transforms, x, y, width, height } = box, style = element.style;
  Object.assign(style, { position: 'absolute', boxSizing: 'border-box', margin: '0',
    left: percent(x - frame.x, frame.width), top: percent(y - frame.y, frame.height),
    width: percent(width, frame.width), height: percent(height, frame.height) });
  const rotation = firstNumber(transforms, 'rot', -21600000, 21600000) ?? 0;
  const flipX = on(firstAttr(transforms, 'flipH')), flipY = on(firstAttr(transforms, 'flipV'));
  if (rotation || flipX || flipY) style.transform = `rotate(${rotation / 60000}deg) scale(${flipX ? -1 : 1}, ${flipY ? -1 : 1})`;
}

const align = Object.freeze({ l: 'left', ctr: 'center', r: 'right', just: 'justify', dist: 'justify' });
const vertical = Object.freeze({ t: 'start', ctr: 'center', b: 'end' });
const clipShapes = Object.freeze({ triangle: 'polygon(50% 0, 100% 100%, 0 100%)', diamond: 'polygon(50% 0, 100% 50%, 50% 100%, 0 50%)',
  hexagon: 'polygon(25% 0, 75% 0, 100% 50%, 75% 100%, 25% 100%, 0 50%)',
  rightArrow: 'polygon(0 25%, 70% 25%, 70% 0, 100% 50%, 70% 100%, 70% 75%, 0 75%)' });

function fillOf(properties, theme, fallback) {
  for (const property of properties) {
    if (a(property, 'noFill')) return 'transparent';
    const fill = a(property, 'solidFill');
    if (fill) return theme.color(fill) || fallback;
  }
  return fallback;
}

function styleShape(element, props, shapeStyles, theme, unit) {
  const style = element.style, preset = attr(findChild(props, 'prstGeom'), 'prst');
  const referFill = findChild(shapeStyles, 'fillRef');
  style.background = fillOf(props, theme, attr(referFill, 'idx') !== '0' ? theme.color(referFill) : '');
  const ln = findChild(props, 'ln'), referLine = findChild(shapeStyles, 'lnRef');
  const stroke = fillOf([ln], theme, attr(referLine, 'idx') !== '0' ? theme.color(referLine) : '');
  const thickness = number(ln, 'w', 0, 1000000) ?? EMU_PER_POINT;
  if (stroke && stroke !== 'transparent' && thickness > 0) {
    style.border = `${unit(thickness)} ${a(ln, 'prstDash') && attr(a(ln, 'prstDash'), 'val') !== 'solid' ? 'dashed' : 'solid'} ${stroke}`;
  }
  if (preset === 'ellipse') style.borderRadius = '50%';
  else if (preset === 'roundRect') style.borderRadius = '12%';
  else if (Object.hasOwn(clipShapes, preset)) style.clipPath = clipShapes[preset];
}

function fontFamily(properties, theme) {
  const base = ['ea', 'latin'].flatMap(font => properties.map(prop => attr(a(prop, font), 'typeface')).filter(Boolean).slice(0, 1));
  const names = base.map(name => {
    const preset = /^\+(mj|mn)-(lt|ea|cs)$/.exec(name);
    if (!preset) return name;
    const family = a(theme.fontScheme, preset[1] === 'mj' ? 'majorFont' : 'minorFont');
    return attr(a(family, preset[2] === 'lt' ? 'latin' : preset[2]), 'typeface');
  });
  return [...new Set(names.filter(name => typeof name === 'string' && /^[\p{L}\p{N} _.-]{1,80}$/u.test(name)))];
}

function styleText(element, props, context, fallbackColor, fallbackSize) {
  const style = element.style, size = firstNumber(props, 'sz', 100, 40000) ?? fallbackSize;
  style.fontSize = context.unit(size * EMU_PER_POINT / 100);
  style.fontWeight = on(firstAttr(props, 'b')) ? 'bold' : 'normal';
  style.fontStyle = on(firstAttr(props, 'i')) ? 'italic' : 'normal';
  style.color = fillOf(props, context.theme, fallbackColor);
  const underline = firstAttr(props, 'u'), strike = firstAttr(props, 'strike');
  const lines = [];
  if (underline && underline !== 'none') lines.push('underline');
  if (strike === 'sngStrike' || strike === 'dblStrike') lines.push('line-through');
  if (lines.length) style.textDecorationLine = lines.join(' ');
  if (underline === 'dbl' || strike === 'dblStrike') style.textDecorationStyle = 'double';
  const baseline = firstNumber(props, 'baseline', -100000, 100000);
  if (baseline) style.verticalAlign = percent(baseline, 100000);
  const spacing = firstNumber(props, 'spc', -4000, 4000);
  if (spacing) style.letterSpacing = context.unit(spacing * EMU_PER_POINT / 100);
  const fonts = fontFamily(props, context.theme);
  if (fonts.length) style.fontFamily = [...fonts.map(font => `"${font}"`), 'system-ui', 'sans-serif'].join(', ');
  const highlight = context.theme.color(findChild(props, 'highlight'));
  if (highlight) style.backgroundColor = highlight;
}

function textStyleChain(bodies, context, type, level) {
  const levelKey = `lvl${level + 1}pPr`;
  const local = bodies.flatMap(node => {
    const list = a(node, 'lstStyle');
    return [a(list, levelKey), a(list, 'defPPr')];
  });
  const master = p(p(context.master, 'txStyles'), isTitle(type) ? 'titleStyle' : type === 'obj' || type === 'body' ? 'bodyStyle' : 'otherStyle');
  return [...local, a(master, levelKey), a(master, 'defPPr'), a(context.defaultTextStyle, levelKey), a(context.defaultTextStyle, 'defPPr')];
}

function spacingValue(nodes, name, unit) {
  const node = findChild(nodes, name);
  const ratio = number(a(node, 'spcPct'), 'val', 0, 400000);
  const points = number(a(node, 'spcPts'), 'val', 0, 40000);
  return ratio !== undefined ? `${ratio / 100000}em` : points !== undefined ? unit(points * EMU_PER_POINT / 100) : '';
}

function drawParagraph(document, paragraph, bodies, context, counters, type, heading, fallback) {
  const props = a(paragraph, 'pPr'), level = number(props, 'lvl', 0, 8) ?? 0;
  const formats = [props, ...textStyleChain(bodies, context, type, level)];
  const inheritedRuns = formats.map(node => a(node, 'defRPr'));
  const defaults = [...inheritedRuns, a(paragraph, 'endParaRPr')];
  const element = document.createElement(heading ? 'span' : 'p');
  const style = element.style, alignment = firstAttr(formats, 'algn');
  Object.assign(style, { display: 'block', margin: '0', lineHeight: '1.15', whiteSpace: fallback.wrap ? 'pre-wrap' : 'pre', overflowWrap: 'anywhere' });
  if (Object.hasOwn(align, alignment)) style.textAlign = align[alignment];
  style.marginBlockStart = spacingValue(formats, 'spcBef', context.unit);
  style.marginBlockEnd = spacingValue(formats, 'spcAft', context.unit);
  const lineSpacing = spacingValue(formats, 'lnSpc', context.unit);
  if (lineSpacing) style.lineHeight = lineSpacing;
  if (on(firstAttr(formats, 'rtl'))) style.direction = 'rtl';
  styleText(element, defaults, context, fallback.color, fallback.size);
  const left = firstNumber(formats, 'marL', 0, 20000000), right = firstNumber(formats, 'marR', 0, 20000000);
  const indent = firstNumber(formats, 'indent', -20000000, 20000000);
  if (left) style.paddingInlineStart = context.unit(left);
  if (right) style.paddingInlineEnd = context.unit(right);
  if (indent) style.textIndent = context.unit(indent);
  const bullet = formats.map(node => a(node, 'buChar') ?? a(node, 'buAutoNum') ?? a(node, 'buNone')).find(Boolean);
  counters.length = level + 1;
  if (bullet?.localName === 'buChar') element.append((attr(bullet, 'char') ?? '•').slice(0, 8) + '\u00a0');
  if (bullet?.localName === 'buAutoNum') {
    counters[level] = (counters[level] ?? (number(bullet, 'startAt', 1, 99999) ?? 1) - 1) + 1;
    element.append(`${counters[level]}.\u00a0`);
  } else counters[level] = undefined;
  for (const run of elements(paragraph)) {
    if (!DRAWING.includes(run.namespaceURI)) continue;
    if (run.localName === 'br') element.append(document.createElement('br'));
    if (run.localName !== 'r' && run.localName !== 'fld') continue;
    const text = a(run, 't')?.textContent;
    if (!text) continue;
    const span = document.createElement('span');
    span.textContent = text;
    styleText(span, [a(run, 'rPr'), ...defaults], context, fallback.color, fallback.size);
    element.append(span);
  }
  if (!element.hasChildNodes()) element.append(document.createElement('br'));
  return element;
}

function appendText(document, shape, bodies, context, type, heading, shapeStyles) {
  const body = bodies[0];
  if (!body) return;
  const bodyProps = bodies.map(node => a(node, 'bodyPr'));
  const style = shape.style, anchor = firstAttr(bodyProps, 'anchor');
  Object.assign(style, { display: 'flex', flexDirection: 'column', justifyContent: vertical[anchor] || 'start', overflow: 'hidden',
    fontFamily: 'system-ui, sans-serif', fontWeight: 'normal' });
  for (const [property, key, fallback] of [['paddingLeft', 'lIns', 91440], ['paddingRight', 'rIns', 91440],
    ['paddingTop', 'tIns', 45720], ['paddingBottom', 'bIns', 45720]]) {
    style[property] = context.unit(firstNumber(bodyProps, key, 0, 10000000) ?? fallback);
  }
  const fontRef = findChild(shapeStyles, 'fontRef');
  const fallback = { color: context.theme.color(fontRef) || context.theme.textColor, wrap: firstAttr(bodyProps, 'wrap') !== 'none',
    size: isTitle(type) ? 3200 : type === 'subTitle' ? 2200 : 1800 };
  const counters = [];
  for (const paragraph of children(body, 'p', DRAWING)) shape.append(drawParagraph(document, paragraph, bodies, context, counters, type, heading, fallback));
}

function imageDimensions(bytes, mime) {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (mime === 'image/png') {
    if (bytes.length < 33 || data.getUint32(8) !== 13 || data.getUint32(12) !== 0x49484452) return;
    for (let offset = 8; offset + 12 <= data.byteLength;) {
      const type = data.getUint32(offset + 4), next = offset + 12 + data.getUint32(offset);
      if (next > data.byteLength || [0x6163544c, 0x6663544c, 0x66644154].includes(type)) return;
      if (type === 0x49454e44 && next === data.byteLength) return [data.getUint32(16), data.getUint32(20)];
      offset = next;
    }
    return;
  }
  return jpegDimensions(bytes);
}

function packageImages(entries, document) {
  const urls = new Map(), urlApi = document.defaultView.URL;
  let pixels = 0, unique = 0;
  function image(path) {
    if (urls.has(path)) return urls.get(path);
    const bytes = entries.get(path);
    if (!bytes || bytes.byteLength > MAX_IMAGE_BYTES || unique >= MAX_IMAGES) return;
    const mime = /\.png$/i.test(path) ? 'image/png' : /\.jpe?g$/i.test(path) ? 'image/jpeg' : '';
    const dims = projectAssetPrefixMatches(bytes, mime, bytes.length) && imageDimensions(bytes, mime);
    const count = dims ? dims[0] * dims[1] : 0;
    const usable = count && pixels + count <= MAX_IMAGE_PIXELS && Math.max(...dims) <= MAX_IMAGE_SIDE;
    const url = usable ? urlApi.createObjectURL(new Blob([bytes], { type: mime })) : undefined;
    if (url) { pixels += count; unique++; }
    urls.set(path, url);
    return url;
  }
  function dispose() {
    for (const url of urls.values()) if (url) urlApi.revokeObjectURL(url);
    urls.clear();
  }
  return { image, dispose };
}

function drawPicture(document, host, shape, element, context) {
  const fill = p(shape, 'blipFill'), embed = a(fill, 'blip');
  const ref = embed && context.refs.get(relId(embed, 'embed'));
  const url = ref?.type === 'image' && context.image(ref.path);
  if (!url) return;
  const meta = p(shapeMeta(shape), 'cNvPr');
  const image = document.createElement('img');
  image.alt = (attr(meta, 'descr') || attr(meta, 'title') || attr(meta, 'name') || '').slice(0, 1024);
  image.decoding = 'async';
  image.src = url;
  const style = image.style, crop = a(fill, 'srcRect');
  const left = (number(crop, 'l', 0, 99000) ?? 0) / 100000, top = (number(crop, 't', 0, 99000) ?? 0) / 100000;
  const right = (number(crop, 'r', 0, 99000) ?? 0) / 100000, bottom = (number(crop, 'b', 0, 99000) ?? 0) / 100000;
  const width = Math.max(0.05, 1 - left - right), height = Math.max(0.05, 1 - top - bottom);
  Object.assign(style, { position: 'absolute', left: percent(-left, width), top: percent(-top, height),
    width: percent(1, width), height: percent(1, height), maxWidth: 'none', maxHeight: 'none', objectFit: 'fill' });
  element.style.overflow = 'hidden';
  element.append(image);
  host.append(element);
}

function drawTable(document, shape, host, context) {
  const body = a(a(a(shape, 'graphic'), 'graphicData'), 'tbl');
  if (!body) return false;
  const rows = children(body, 'tr', DRAWING), columns = children(a(body, 'tblGrid'), 'gridCol', DRAWING);
  if (!rows.length || rows.length > 128 || !columns.length || columns.length > 64) return false;
  const widths = columns.map(col => number(col, 'w', 1, 200000000) ?? 1);
  const total = widths.reduce((sum, width) => sum + width, 0);
  const table = document.createElement('table'), colgroup = document.createElement('colgroup'), tbody = document.createElement('tbody');
  Object.assign(table.style, { tableLayout: 'fixed', borderCollapse: 'collapse', width: '100%', height: '100%', margin: '0' });
  for (const width of widths) {
    const col = document.createElement('col');
    col.style.width = percent(width, total);
    colgroup.append(col);
  }
  table.append(colgroup, tbody);
  const header = on(attr(a(body, 'tblPr'), 'firstRow')), occupiedUntil = new Uint16Array(columns.length);
  for (const [rowIndex, row] of rows.entries()) {
    const tr = tbody.insertRow(), height = number(row, 'h', 1, 200000000);
    if (height) tr.style.height = context.unit(height);
    for (const [index, cell] of children(row, 'tc', DRAWING).slice(0, columns.length).entries()) {
      if (on(attr(cell, 'hMerge')) || on(attr(cell, 'vMerge'))) continue;
      if (occupiedUntil[index] > rowIndex) continue;
      const element = document.createElement(header && !rowIndex ? 'th' : 'td');
      if (element.tagName === 'TH') element.scope = 'col';
      const maxSpan = number(cell, 'gridSpan', 1, columns.length - index) ?? 1;
      let span = 1;
      while (span < maxSpan && occupiedUntil[index + span] <= rowIndex) span++;
      const end = rowIndex + (number(cell, 'rowSpan', 1, rows.length - rowIndex) ?? 1);
      occupiedUntil.fill(end, index, index + span);
      element.colSpan = span;
      element.rowSpan = end - rowIndex;
      const props = a(cell, 'tcPr');
      Object.assign(element.style, { padding: '0', border: `${context.unit(0.7 * EMU_PER_POINT)} solid #d4d8e0`,
        verticalAlign: ({ t: 'top', ctr: 'middle', b: 'bottom' })[attr(props, 'anchor')] || 'middle',
        background: fillOf([props], context.theme, '') });
      const inner = document.createElement('div');
      appendText(document, inner, [a(cell, 'txBody')], context, 'other', false, []);
      for (const [style, key] of [['paddingLeft', 'marL'], ['paddingRight', 'marR'], ['paddingTop', 'marT'], ['paddingBottom', 'marB']]) {
        const margin = number(props, key, 0, 10000000);
        if (margin !== undefined) inner.style[style] = context.unit(margin);
      }
      element.append(inner);
      tr.append(element);
    }
  }
  host.style.overflow = 'hidden';
  host.append(table);
  return true;
}

const drawableTypes = new Set(Object.keys(nonvisual));
function appendShapes(document, host, tree, context, skipPlaceholders = false) {
  for (const shape of elements(tree)) {
    context.signal?.throwIfAborted();
    if (!PRESENTATION.includes(shape.namespaceURI) || !drawableTypes.has(shape.localName)) continue;
    if (skipPlaceholders && placeholder(shape) || on(attr(p(shapeMeta(shape), 'cNvPr'), 'hidden'))) continue;
    if (++context.drawn.count > MAX_DRAWABLES_PER_SLIDE) return;
    const chain = context.inherit(shape);
    const group = shape.localName === 'grpSp';
    const properties = chain.map(node => p(node, group ? 'grpSpPr' : 'spPr'));
    const box = transform(shape, properties);
    if (!box) continue;
    const type = firstAttr(chain.map(placeholder), 'type') ?? (placeholder(shape) ? 'obj' : 'other');
    const heading = isTitle(type) && shape.localName === 'sp';
    const element = document.createElement(heading ? 'h2' : 'div');
    element.className = 'attachment-pptx-shape';
    positionShape(element, box, context.frame);
    if (group) {
      const origin = findChild(box.transforms, 'chOff'), size = findChild(box.transforms, 'chExt');
      const x = number(origin, 'x', -200000000, 200000000) ?? 0;
      const y = number(origin, 'y', -200000000, 200000000) ?? 0;
      const width = number(size, 'cx', 1, 200000000) ?? box.width;
      const height = number(size, 'cy', 1, 200000000) ?? box.height;
      if (!width || !height) continue;
      const scale = Math.max(0.02, Math.min(50, context.scale * box.height / height));
      const base = context.slideWidth;
      appendShapes(document, element, shape, { ...context, frame: { x, y, width, height }, scale,
        unit: emu => `${100 * emu * scale / base}cqw` }, skipPlaceholders);
      host.append(element);
      continue;
    }
    if (shape.localName === 'pic') { drawPicture(document, host, shape, element, context); continue; }
    if (shape.localName === 'graphicFrame') { if (drawTable(document, shape, element, context)) host.append(element); continue; }
    const shapeStyles = chain.map(node => p(node, 'style'));
    styleShape(element, properties, shapeStyles, context.theme, context.unit);
    if (shape.localName === 'cxnSp' || attr(findChild(properties, 'prstGeom'), 'prst') === 'line') {
      drawLine(element, context, box, properties, shapeStyles);
    } else {
      appendText(document, element, chain.map(node => p(node, 'txBody')), context, type, heading, shapeStyles);
    }
    host.append(element);
  }
}

function drawLine(element, context, box, props, styles) {
  const ln = findChild(props, 'ln');
  const stroke = fillOf([ln], context.theme, context.theme.color(findChild(styles, 'lnRef')) || context.theme.textColor);
  const thickness = number(ln, 'w', 0, 1000000) ?? EMU_PER_POINT;
  const unit = context.unit(thickness);
  const style = element.style;
  style.border = 'none';
  if (!box.height) style.height = unit;
  if (!box.width) style.width = unit;
  style.background = box.width && box.height
    ? `linear-gradient(to top right, transparent calc(50% - ${unit} / 2), ${stroke} calc(50% - ${unit} / 2) calc(50% + ${unit} / 2), transparent calc(50% + ${unit} / 2))`
    : stroke;
}

function drawSlide(document, presentation, slide, image, signal, index) {
  const stage = document.createElement('section'), { width, height, defaultTextStyle } = presentation;
  const theme = themeStyles(slide);
  stage.className = 'attachment-pptx-slide';
  stage.setAttribute('aria-label', `第 ${index + 1} 页`);
  const background = [slide.root, slide.layout, slide.master].map(root => p(p(root, 'cSld'), 'bg')).find(Boolean);
  Object.assign(stage.style, { position: 'relative', overflow: 'hidden', width: '100%', aspectRatio: `${width} / ${height}`,
    background: fillOf([p(background, 'bgPr')], theme, theme.color(p(background, 'bgRef')) || '#fff') });
  const context = { slideWidth: width, scale: 1, frame: { x: 0, y: 0, width, height }, theme, image, signal, drawn: { count: 0 },
    defaultTextStyle, master: slide.master, unit: emu => `${100 * emu / width}cqw` };
  const showMaster = !off(attr(slide.root, 'showMasterSp')) && !off(attr(slide.layout, 'showMasterSp'));
  if (showMaster) appendShapes(document, stage, slideTree(slide.master), { ...context, refs: slide.masterRefs, inherit: shape => [shape] }, true);
  appendShapes(document, stage, slideTree(slide.layout), { ...context, refs: slide.layoutRefs, inherit: shape => [shape] }, true);
  const inherit = placeholderInheritance(slide.layout, slide.master);
  appendShapes(document, stage, slideTree(slide.root), { ...context, refs: slide.slideRefs, inherit });
  return stage;
}

export async function renderPptxAttachment(bytes, document, { format = 'pptx', signal } = {}) {
  signal?.throwIfAborted();
  if (!Object.hasOwn(presentations, format)) throw invalid('演示文稿格式不受支持');
  if (format !== 'pptx') {
    const input = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const matches = await verifyProjectAsset(input.length, presentations[format], (offset, length) => {
      signal?.throwIfAborted();
      return input.subarray(offset, offset + length);
    });
    signal?.throwIfAborted();
    if (!matches) throw invalid(`需要有效的 ${format.toUpperCase()} 演示文稿`);
  }
  let entries;
  try { entries = await readZipEntries(bytes); }
  catch (error) {
    signal?.throwIfAborted();
    throw invalid(error.message.replace(/^Excel 文件无效：/, ''));
  }
  return renderPptxParts(entries, document, { format, signal });
}

export function renderPptxParts(entries, document, { format = 'pptx', signal } = {}) {
  signal?.throwIfAborted();
  const presentation = readPresentation(readPackage(entries, document, signal), format);
  const { width, height, slides } = presentation;
  const assets = packageImages(entries, document), element = document.createElement('div');
  element.className = 'attachment-pptx-document';
  element.style.containerType = 'inline-size';
  element.style.setProperty('--pptx-aspect', String(width / height));
  let current = -1, disposed = false;
  function renderSlide(index) {
    if (disposed || !Number.isInteger(index) || index < 0 || index >= slides.length) return null;
    signal?.throwIfAborted();
    return drawSlide(document, presentation, slides[index], assets.image, signal, index);
  }
  function showSlide(index) {
    if (index === current) return false;
    const stage = renderSlide(index);
    if (!stage) return false;
    element.replaceChildren(stage);
    current = index;
    return true;
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    signal?.removeEventListener('abort', dispose);
    assets.dispose();
    element.replaceChildren();
  }
  signal?.addEventListener('abort', dispose, { once: true });
  try { showSlide(0); }
  catch (error) { dispose(); throw error; }
  return { element, dispose, slideCount: slides.length, showSlide, renderThumbnail: renderSlide, slideAspectRatio: width / height };
}
