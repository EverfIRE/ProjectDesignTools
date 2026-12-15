import { putZipText, writeZipEntries } from './core/spreadsheet-archive.js';
import { smartPrintPageDimensions } from './core/smart-document.js';

const mime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const packageNS = 'http://schemas.openxmlformats.org/package/2006';
const wordNS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const drawingNS = 'http://schemas.openxmlformats.org/drawingml/2006';
const xmlHeader = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const mmToTwip = mm => Math.round(mm * 1440 / 25.4);
const escapes = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };
const xml = value => String(value).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/gu, '').replace(/[&<>"']/gu, letter => escapes[letter]);
const fonts = { 'sans-serif': 'Arial', serif: 'Times New Roman', monospace: 'Consolas' };
const colors = css => css?.match(/^rgb\((\d+), (\d+), (\d+)\)$/u)?.slice(1)
  .map(value => Number(value).toString(16).padStart(2, '0')).join('').toUpperCase();
const blockTags = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'PRE', 'UL', 'OL', 'TABLE', 'SECTION', 'HR']);
const inGroup = group => group.tagName === 'ARTICLE' ? [group] : [...group.children];

function withTextStyle(element, inherited) {
  const { fontFamily, fontSize, color, backgroundColor } = element.style;
  const tag = element.tagName;
  const heading = /^H[1-6]$/u.test(tag) ? Number(tag[1]) : 0;
  return {
    font: fonts[fontFamily] ?? (fontFamily || (['CODE', 'PRE'].includes(tag) ? 'Consolas' : inherited.font)),
    size: fontSize ? Math.round(parseFloat(fontSize) * 1.5) : heading ? Math.max(22, 38 - heading * 4) : inherited.size,
    color: colors(color) || inherited.color,
    background: colors(backgroundColor) || inherited.background,
    bold: inherited.bold || Boolean(heading) || ['B', 'STRONG', 'TH'].includes(tag),
    italic: inherited.italic || ['I', 'EM'].includes(tag),
    underline: inherited.underline || tag === 'U',
    strike: inherited.strike || ['S', 'STRIKE'].includes(tag),
    vertical: tag === 'SUB' ? 'subscript' : tag === 'SUP' ? 'superscript' : inherited.vertical,
  };
}

function wordRun(text, style) {
  if (!text) return '';
  const value = text.split(/(\r\n|\r|\n|\t)/u).map(part => {
    if (part === '\t') return '<w:tab/>';
    if (/^[\r\n]/u.test(part)) return '<w:br/>';
    return part ? `<w:t xml:space="preserve">${xml(part)}</w:t>` : '';
  }).join('');
  const font = style.font ? xml(style.font) : '';
  const properties = (font ? `<w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:eastAsia="${font}"/>` : '')
    + (style.bold ? '<w:b/>' : '') + (style.italic ? '<w:i/>' : '') + (style.strike ? '<w:strike/>' : '')
    + (style.color ? `<w:color w:val="${style.color}"/>` : '') + (style.size ? `<w:sz w:val="${style.size}"/>` : '')
    + (style.underline ? '<w:u w:val="single"/>' : '')
    + (style.background ? `<w:shd w:val="clear" w:fill="${style.background}"/>` : '')
    + (style.vertical ? `<w:vertAlign w:val="${style.vertical}"/>` : '');
  return `<w:r>${properties ? `<w:rPr>${properties}</w:rPr>` : ''}${value}</w:r>`;
}

function paragraph(contents, element, { indented = false, compact = false, prefix = '' } = {}) {
  const inline = element?.style;
  const heading = /^H[1-6]$/u.test(element?.tagName ?? '');
  const align = inline?.textAlign || (compact ? 'left' : '');
  const line = inline?.lineHeight;
  return '<w:p><w:pPr>' + (heading ? '<w:keepNext/>' : '')
    + (line || compact ? '<w:snapToGrid w:val="0"/>' : '')
    + (line ? `<w:spacing w:line="${Math.round(Number(line) * 240)}" w:lineRule="auto"/>` : '')
    + (indented || element?.tagName === 'BLOCKQUOTE' ? '<w:ind w:left="360"/>' : '')
    + (align ? `<w:jc w:val="${align === 'justify' ? 'both' : xml(align)}"/>` : '')
    + '</w:pPr>' + wordRun(prefix, {}) + contents + '</w:p>';
}

function wordPicture({ id, width, height }, alt, sequence, availableTwip) {
  const factor = Math.min(1, availableTwip / 15 / width, 60 * 96 / 25.4 / height);
  const cx = Math.max(1, Math.round(width * factor * 9525));
  const cy = Math.max(1, Math.round(height * factor * 9525));
  const name = xml(alt || '图片');
  return `<w:r><w:drawing><wp:inline><wp:extent cx="${cx}" cy="${cy}"/>
    <wp:docPr id="${sequence}" name="Picture ${sequence}" descr="${name}"/>
    <a:graphic><a:graphicData uri="${drawingNS}/picture"><pic:pic>
    <pic:nvPicPr><pic:cNvPr id="${sequence}" name="${name}"/><pic:cNvPicPr/></pic:nvPicPr>
    <pic:blipFill><a:blip r:embed="${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>
    <pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>
    <a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
}

function imageKey(image) {
  return image.currentSrc || image.src;
}

async function encodePicture(image, canvas) {
  const { naturalWidth: width, naturalHeight: height } = image;
  if (!width || !height) return undefined;
  const scale = Math.min(1, 1600 / Math.max(width, height));
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  try {
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    return png ? { width, height, bytes: new Uint8Array(await png.arrayBuffer()) } : undefined;
  } catch {
    return undefined;
  }
}

function gridTable(rows, width, borders) {
  if (!rows.length) return '';
  let remaining = width;
  const count = Math.max(...rows.map(row => row.cells.length));
  if (!count) return '';
  const widths = Array.from({ length: count }, (_, col) => {
    const value = Math.round(remaining / (count - col));
    remaining -= value;
    return value;
  });
  const edges = borders ? '<w:tblBorders>' + ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
    .map(edge => `<w:${edge} w:val="single" w:sz="4" w:color="B7BFCC"/>`).join('') + '</w:tblBorders>' : '';
  const grid = widths.map(value => `<w:gridCol w:w="${value}"/>`).join('');
  const cells = rows.map(row => '<w:tr>' + (row.header ? '<w:trPr><w:tblHeader/></w:trPr>' : '')
    + row.cells.map((cell, col) => `<w:tc><w:tcPr><w:tcW w:w="${widths[col]}" w:type="dxa"/>`
      + (cell.fill ? `<w:shd w:val="clear" w:fill="${cell.fill}"/>` : '') + '</w:tcPr>' + cell.contents + '</w:tc>').join('')
    + '</w:tr>').join('');
  return `<w:tbl><w:tblPr><w:tblW w:w="${width}" w:type="dxa"/>${edges}<w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>${grid}</w:tblGrid>${cells}</w:tbl>`;
}

function wordBody(document, paper, pictures, addRelationship) {
  const [pageWidth, pageHeight] = smartPrintPageDimensions(paper.paperSize, paper.orientation).map(mmToTwip);
  const pageMargins = Object.fromEntries(Object.entries(paper.margins).map(([side, value]) => [side, mmToTwip(value)]));
  const width = pageWidth - pageMargins.left - pageMargins.right;
  const margins = ['top', 'right', 'bottom', 'left'].map(side => `w:${side}="${pageMargins[side]}"`).join(' ');
  const links = new Map();
  let sequence = 0;
  let fieldSequence = 0;

  function inline(node, style, available) {
    if (node.nodeType === 3) return wordRun(node.data, style);
    if (node.nodeType !== 1) return '';
    const nextStyle = withTextStyle(node, style);
    if (node.tagName === 'BR') return '<w:r><w:br/></w:r>';
    if (node.tagName === 'IMG') {
      const asset = pictures.get(imageKey(node));
      return asset ? wordPicture(asset, node.alt, ++sequence, available) : wordRun(node.alt || '图片不可用', style);
    }
    if (node.hasAttribute('data-attachment-watermark')) {
      const text = [...node.children].filter(child => child.tagName !== 'IMG')
        .map(child => [...child.children].map(part => part.textContent).join(' ') || child.textContent).join(' · ');
      return wordRun(text ? `（${text}）` : '', nextStyle);
    }
    const content = [...node.childNodes].map(child => inline(child, nextStyle, available)).join('');
    if (content && node.hasAttribute('data-print-field-value')) {
      return `<w:sdt><w:sdtPr><w:id w:val="${++fieldSequence}"/><w:text w:multiLine="1"/></w:sdtPr>`
        + `<w:sdtContent>${content}</w:sdtContent></w:sdt>`;
    }
    if (node.tagName !== 'A' || !/^https?:\/\//iu.test(node.href)) return content;
    if (!links.has(node.href)) links.set(node.href, addRelationship('hyperlink', node.href, true));
    return `<w:hyperlink r:id="${links.get(node.href)}">${content}</w:hyperlink>`;
  }

  function blocks(element, style, available, compact = false, listPrefix = '') {
    const chunks = [];
    let runs = '';
    let prefix = listPrefix;
    function flush() {
      if (runs || prefix) chunks.push(paragraph(runs, element, { compact, indented: Boolean(listPrefix), prefix }));
      runs = prefix = '';
    }
    for (const child of element.childNodes) {
      if (blockTags.has(child.tagName)) {
        flush();
        chunks.push(block(child, style, available, compact));
      } else runs += inline(child, style, available);
    }
    flush();
    return chunks.join('') || paragraph('', element, { compact });
  }

  function table(element, style, available) {
    const htmlRows = [...element.rows].filter(row => row.cells.length);
    const columns = Math.max(1, ...htmlRows.map(row => row.cells.length));
    const cellWidth = Math.max(1, Math.floor(available / columns) - 160);
    const rows = htmlRows.map(row => ({
      header: row.parentElement.tagName === 'THEAD',
      cells: [...row.cells].map(cell => {
        const { background: fill, ...cellStyle } = withTextStyle(cell, style);
        const contents = blocks(cell, cellStyle, cellWidth, true);
        return { fill, contents: contents.endsWith('</w:tbl>') ? contents + '<w:p/>' : contents };
      }),
    }));
    return gridTable(rows, available, true);
  }

  function block(element, style, available, compact) {
    const nextStyle = withTextStyle(element, style);
    if (element.tagName === 'TABLE') return table(element, nextStyle, available);
    if (element.classList.contains('print-text-columns') && element.children.length) {
      const cellWidth = Math.max(1, Math.floor(available / element.children.length) - 160);
      return gridTable([{ cells: [...element.children].map(child => ({
        contents: blocks(child, withTextStyle(child, nextStyle), cellWidth, true) + '<w:p/>',
      })) }], available, false);
    }
    if (element.tagName === 'OL' || element.tagName === 'UL') {
      return [...element.children].map((item, index) => blocks(item, withTextStyle(item, nextStyle), available, compact,
        element.tagName === 'OL' ? `${index + 1}. ` : '• ')).join('');
    }
    if (element.tagName === 'HR') {
      return '<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="4" w:color="B7BFCC"/></w:pBdr></w:pPr></w:p>';
    }
    return blocks(element, nextStyle, available, compact);
  }

  const pageBreak = '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
  const content = [...document.body.children].map(group => inGroup(group).map(article =>
    [...article.children].map(element => block(element, {}, width, false)).join('')).join('')).join(pageBreak);
  const section = `<w:sectPr><w:pgSz w:w="${pageWidth}" w:h="${pageHeight}" w:orient="${paper.orientation}"/>`
    + `<w:pgMar ${margins} w:header="0" w:footer="0" w:gutter="0"/>`
    + '<w:docGrid w:type="lines" w:linePitch="387" w:charSpace="0"/></w:sectPr>';
  return content + section;
}

export async function prepareSmartPrintWord(document, paper, signal) {
  const entries = new Map();
  const relationships = [];
  const pictures = new Map();
  const canvas = document.createElement('canvas');
  let mediaSize = 0;
  let missing = 0;
  function addRelationship(type, target, external = false) {
    const id = `rId${relationships.length + 1}`;
    relationships.push(`<Relationship Id="${id}" Type="${office}/${type}" Target="${xml(target)}"${external ? ' TargetMode="External"' : ''}/>`);
    return id;
  }
  for (const image of document.querySelectorAll('article img:not([data-attachment-watermark-logo])')) {
    signal?.throwIfAborted();
    const source = imageKey(image);
    if (!pictures.has(source)) {
      const asset = await encodePicture(image, canvas);
      signal?.throwIfAborted();
      if (asset) {
        mediaSize += asset.bytes.length;
        if (mediaSize > 80 * 1024 * 1024) throw Error('Word 导出图片过多，请减少所选记录后重试');
        const file = `media/picture${pictures.size + 1}.png`;
        const id = addRelationship('image', file);
        entries.set(`word/${file}`, asset.bytes);
        pictures.set(source, { id, width: asset.width, height: asset.height });
      } else pictures.set(source, undefined);
    }
    if (!pictures.get(source)) missing++;
  }
  const body = wordBody(document, paper, pictures, addRelationship);
  if (body.length > 24 * 1024 * 1024) throw Error('Word 导出内容过长，请减少所选记录后重试');
  addRelationship('styles', 'styles.xml');
  putZipText(entries, '[Content_Types].xml', `${xmlHeader}<Types xmlns="${packageNS}/content-types">
    <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
    <Default Extension="png" ContentType="image/png"/>
    <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
    <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
    </Types>`);
  putZipText(entries, '_rels/.rels', `${xmlHeader}<Relationships xmlns="${packageNS}/relationships">
    <Relationship Id="rId1" Type="${office}/officeDocument" Target="word/document.xml"/></Relationships>`);
  putZipText(entries, 'word/_rels/document.xml.rels',
    `${xmlHeader}<Relationships xmlns="${packageNS}/relationships">${relationships.join('')}</Relationships>`);
  putZipText(entries, 'word/styles.xml', `${xmlHeader}<w:styles xmlns:w="${wordNS}">
    <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
      <w:name w:val="Normal"/>
      <w:pPr><w:widowControl w:val="0"/><w:spacing w:after="0"/><w:jc w:val="both"/></w:pPr>
      <w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="微软雅黑"/><w:kern w:val="2"/><w:sz w:val="21"/></w:rPr>
    </w:style></w:styles>`);
  putZipText(entries, 'word/document.xml', `${xmlHeader}<w:document xmlns:w="${wordNS}" xmlns:r="${office}"
    xmlns:wp="${drawingNS}/wordprocessingDrawing" xmlns:a="${drawingNS}/main" xmlns:pic="${drawingNS}/picture">
    <w:body>${body}</w:body></w:document>`);
  return { bytes: writeZipEntries(entries), mime, warning: missing ? `${missing} 处图片暂不可嵌入，已保留图片名称` : '' };
}
