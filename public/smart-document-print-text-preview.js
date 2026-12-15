import {
  isSmartDocumentMediaUrl, isSmartRichTextDocumentMentionUrl, SMART_RICH_TEXT_ALIGNMENTS,
  SMART_RICH_TEXT_ALIGN_TAGS, SMART_RICH_TEXT_COLUMN_COUNTS, SMART_RICH_TEXT_STYLE_TAGS,
  SMART_RICH_TEXT_TAGS, SMART_RICH_TEXT_VOID_TAGS,
  SMART_PRINT_TEXT_FONT_FAMILIES, SMART_PRINT_TEXT_FONT_SIZES, SMART_PRINT_TEXT_LINE_HEIGHTS,
} from './core/smart-document-rich-text.js';
import { smartDateTimeInShanghai } from './core/smart-document-temporal.js';
import { renderedMediaURL } from './local-media.js';
import { esc } from './smart-document-render.js';

function mediaURL(url) {
  return isSmartDocumentMediaUrl(url) ? esc(renderedMediaURL(url)) : '';
}

function printTextStyle(node) {
  const declarations = [];
  if (SMART_RICH_TEXT_STYLE_TAGS.includes(node.tag)) {
    const color = /^#[0-9a-f]{6}$/i;
    if (typeof node.color === 'string' && color.test(node.color)) declarations.push(`color:${node.color}`);
    if (typeof node.backgroundColor === 'string' && color.test(node.backgroundColor)) declarations.push(`background-color:${node.backgroundColor}`);
    if (SMART_PRINT_TEXT_FONT_SIZES.includes(node.fontSize)) declarations.push(`font-size:${node.fontSize}px`);
    if (SMART_PRINT_TEXT_FONT_FAMILIES.includes(node.fontFamily)) declarations.push(`font-family:${node.fontFamily}`);
  }
  if (SMART_RICH_TEXT_ALIGN_TAGS.includes(node.tag)) {
    if (SMART_RICH_TEXT_ALIGNMENTS.includes(node.align)) declarations.push(`text-align:${node.align}`);
    if (SMART_PRINT_TEXT_LINE_HEIGHTS.includes(node.lineHeight)) declarations.push(`line-height:${node.lineHeight}`);
  }
  return declarations.length ? ` style="${esc(declarations.join(';'))}"` : '';
}

function printMention(node, insideLink) {
  const label = esc(node.label);
  if (node.kind === 'person') return '@' + label;
  if (node.kind === 'document' && !insideLink && isSmartRichTextDocumentMentionUrl(node.target)) {
    return `<a href="${esc(node.target)}" rel="noopener noreferrer" target="_blank">${label}</a>`;
  }
  return label;
}

export function preparePrintText(nodes, { fieldsById, links, now, actorName, detailReferences, prepareRelation, renderField }) {
  const date = Number.isFinite(new Date(now).getTime()) ? smartDateTimeInShanghai(now).slice(0, 10) : '';
  const actor = typeof actorName === 'string' ? esc(actorName) : '';
  const relations = new Map();
  for (const { linkFieldId, fieldIds } of detailReferences) {
    const relation = prepareRelation(linkFieldId, fieldIds, { allowMissing:true });
    if (relation) relations.set(linkFieldId, { ...relation, fields: new Map(relation.fields.map(field => [field.id, field])) });
  }

  function compileVariable(node) {
    if (node.kind === 'currentDate') return () => date;
    if (node.kind === 'currentUser') return () => actor;
    if (node.kind === 'detailOrdinal') return (record, detail) => detail?.ordinal ?? '';
    if (node.kind === 'field') {
      const field = fieldsById.get(node.fieldId);
      return record => field ? renderField(field, record, links, true) : '';
    }
    if (node.kind === 'detailField') return (record, detail) => {
      const field = detail?.fields.get(node.fieldId);
      return field ? renderField(field, detail.record, detail.links, true) : '';
    };
    return () => '';
  }

  function compile(items, insideLink = false) {
    const children = (items ?? []).map(node => compileNode(node, insideLink));
    return (record, detail) => children.map(render => render(record, detail)).join('');
  }

  function compileNode(node, insideLink) {
    if (typeof node === 'string') {
      const text = esc(node);
      return () => text;
    }
    if (node?.tag === 'printVariable') return compileVariable(node);
    if (!SMART_RICH_TEXT_TAGS.includes(node?.tag)) return () => '';
    const tag = node.tag === 'a' && insideLink ? 'span' : node.tag;
    if (tag === 'mention') {
      const mention = printMention(node, insideLink);
      return () => mention;
    }
    if (tag === 'img') {
      const source = mediaURL(node.src);
      const alt = esc(node.alt);
      const markup = source ? `<img src="${source}" alt="${alt}" referrerpolicy="no-referrer">` : alt;
      return () => markup;
    }
    const attributes = printTextStyle(node);
    if (SMART_RICH_TEXT_VOID_TAGS.includes(tag)) return () => `<${tag}>`;
    const children = compile(node.children, insideLink || tag === 'a');
    if (tag === 'tr' && typeof node.printRepeatLink === 'string') {
      const relation = relations.get(node.printRepeatLink);
      if (!relation) return () => '';
      return record => relation.readRecords(record).map((child, offset) =>
        `<tr>${children(record, { record:child, ordinal:offset + 1, fields:relation.fields, links:relation.links })}</tr>`).join('');
    }
    const href = tag === 'a' ? mediaURL(node.href) : '';
    const link = href ? ` href="${href}" rel="noopener noreferrer" target="_blank"` : '';
    const columns = tag === 'div' && node.layout === 'columns' && SMART_RICH_TEXT_COLUMN_COUNTS.includes(node.children?.length)
      ? ' class="print-text-columns"' : '';
    const task = tag === 'li' && typeof node.checked === 'boolean' ? `<span aria-hidden="true">${node.checked ? '☑' : '☐'}</span> ` : '';
    return (record, detail) => `<${tag}${attributes}${columns}${link}>${task}${children(record, detail)}</${tag}>`;
  }

  const render = compile(nodes);
  return record => `<div class="print-text">${render(record)}</div>`;
}
