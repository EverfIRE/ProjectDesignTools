import { safeUrl } from './wiki-url.js';
import { withResourcePayload } from './resource-references.js';
import {normalizeWorkbook,cellAddress,parseCellAddress} from './spreadsheet.js';
import {createFormulaEngine,formatCellValue} from './spreadsheet-formula.js';
import {normalizePlot} from './plot.js';
import { serializeMermaid } from './graph.js';
import { resolveTypedPage } from './typed-pages.js';
import { isSmartRichText, plainSmartRichText } from './smart-document-rich-text.js';
import { isSmartAttachmentList } from './smart-document-attachment.js';
import { isSmartHyperlink, smartHyperlinkAddress } from './smart-document-hyperlink.js';
import { smartAddressText } from './smart-document-address.js';
import { formatSmartValue, projectSmartRecords } from './smart-document-query.js';
const ID = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;
const text = value => typeof value === 'string' ? value : '';

function markdownText(value) {
  return text(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/[\\`*_[\]{}()#+.!|~-]/g, '\\$&').replace(/[\r\n]+/g, ' ');
}

function fenced(content, language = '') {
  const source = text(content);
  let width = 3;
  for (const run of source.matchAll(/`+/g)) width = Math.max(width, run[0].length + 1);
  const fence = '`'.repeat(width);
  const info = text(language).split(/[\r\n]/, 1)[0].replace(/[^A-Za-z0-9_+.-]/g, '').slice(0, 40);
  return `${fence}${info}\n${source}${source.endsWith('\n') ? '' : '\n'}${fence}`;
}

function layoutComment(kind, value) {
  // JSON escapes keep arbitrary titles, captions and IDs inside one inert comment.
  const json = JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
  return `<!-- linkweave:${kind} ${json} -->`;
}

function workbookMarkdown(value){
 const workbook=normalizeWorkbook(value),engine=createFormulaEngine(workbook),parts=[];
 for(const sheet of workbook.sheets){
  const points=Object.keys(sheet.cells).map(parseCellAddress);const rows=Math.min(100,Math.max(1,...points.map(p=>p.row+1))),cols=Math.min(20,Math.max(1,...points.map(p=>p.column+1)));
  parts.push('### '+markdownText(sheet.name));
  const row=r=>'| '+Array.from({length:cols},(_,c)=>{const address=cellAddress(r,c);return markdownText(formatCellValue(sheet.cells[address],engine.getCell(sheet.id,address)));}).join(' | ')+' |';
  parts.push([row(0),'| '+Array(cols).fill('---').join(' | ')+' |',...Array.from({length:rows-1},(_,i)=>row(i+1))].join('\n'));
  if(points.some(p=>p.row>=100||p.column>=20))parts.push('表格预览显示前 100 行、20 列；完整数据保存在内容块元数据中。');
 }
 return parts.join('\n\n');
}
function smartTableMarkdown(document) {
  const extractionFields = new Set(['documentExtraction', 'documentExtractionResult']);
  const cell = (field, value) => markdownText(extractionFields.has(field.type) ? formatSmartValue(field, value)
    : field.type === 'address' ? smartAddressText(value)
    : isSmartRichText(value) ? plainSmartRichText(value)
    : isSmartHyperlink(value) ? smartHyperlinkAddress(value)
    : isSmartAttachmentList(value) ? value.map(file => file.name).join('、')
    : Array.isArray(value) ? value.join('、') : typeof value === 'number' ? String(value) : value ?? '');
  const row = values => `| ${values.join(' | ')} |`;
  return (document?.tables ?? []).map(table => {
    const records = table.records.slice(0, 100);
    const projected = records.length && table.fields.some(field => extractionFields.has(field.type))
      ? projectSmartRecords(document, table) : records;
    return [
      `### ${markdownText(table.title)}`,
      row(table.fields.map(field => markdownText(field.title))),
      row(table.fields.map(() => '---')),
      ...records.map((record, index) => row(table.fields.map(field => {
        const source = extractionFields.has(field.type) ? projected[index] : record;
        return cell(field, source.values[field.id]);
      }))),
    ].join('\n');
  }).join('\n\n');
}
function exportBlock(block, project) {
  if(block.unconfigured)return '';
  const content = text(block.content);
  switch (block.type) {
    case 'markdown': return content;
    case 'heading': return `${block.level === 3 ? '###' : '##'} ${markdownText(content)}`;
    case 'callout': {
      const tone = { info: 'NOTE', success: 'TIP', warning: 'WARNING', neutral: 'NOTE' }[block.tone] ?? 'NOTE';
      return `> [!${tone}]\n${content.split(/\r?\n/).map(line => `> ${line}`).join('\n')}`;
    }
    case 'image': {
      const url = safeUrl(block.url, { image: true });
      const alt = markdownText(block.alt || block.caption || '图片');
      return url ? `![${alt}](<${url}>)` : `> 图片不可用：${alt}`;
    }
    case 'video': {
      const url = safeUrl(block.url, { image: true });
      const label = markdownText(block.caption || block.alt || '视频');
      return url ? `[${label}](<${url}>)` : `> 视频不可用：${label}`;
    }
    case 'diagram': {
      const doc = (project?.documents ?? []).find(item => item.id === block.docId);
      if (block.docId && !doc) return `> 图表不存在：${markdownText(block.docId)}`;
      const source = doc ? (doc.mode === 'text' ? doc.source : serializeMermaid(doc.graph)) : content;
      return fenced(source, 'mermaid');
    }
    case 'spreadsheet': return workbookMarkdown(block.workbook);
    case 'smartTable': return smartTableMarkdown(block.smartTable);
    case 'webgl': return fenced(content, 'wenshu-webgl');
    case 'plot': return fenced(JSON.stringify(normalizePlot(block.plot),null,2),'wenshu-plot');
    case 'extension': return `> 扩展资料：${markdownText(block.extension?.resourceType || block.resourceId || '资料不可用')}`;
    case 'pageLink': {
      const target = (project?.pages ?? []).find(item => item.id === block.pageId);
      const label = markdownText(content || target?.title || block.pageId || '页面链接');
      if (!target || target.archived || !ID.test(target.id)) return `> ${label}（${target?.archived ? '已归档' : '页面不存在'}：${markdownText(block.pageId)}）`;
      return `[${label}](#/page/${target.id})`;
    }
    case 'divider': return '---';
    case 'code': return fenced(content, block.language);
    default: return content;
  }
}

/** Export content as ordinary Markdown; comments retain block identity and layout. */
export function pageToMarkdown(page, project = {}) {
  const parts = [`# ${markdownText(page?.title || '未命名页面')}`];
  if (page?.summary) parts.push(markdownText(page.summary));
  const metadata = {};
  for (const key of ['id', 'kind', 'resourceId', 'docId', 'title', 'summary', 'icon', 'cover', 'parentId', 'order', 'tags', 'archived', 'createdAt', 'updatedAt', 'updatedBy']) {
    if (page?.[key] !== undefined) metadata[key] = page[key];
  }
  parts.push(layoutComment('page', metadata));
  const typed = resolveTypedPage(project, page);
  if (typed) {
    // One snapshot preserves the canonical source without binding the imported page
    // to a possibly unrelated resource/document in its destination project.
    parts.push(layoutComment('source', typed.kind !== 'graph'
      ? {kind: typed.kind, resource: typed.resource} : {kind: typed.kind, document: typed.document}));
    parts.push(exportBlock(typed.kind !== 'graph'
      ? {type: typed.kind, ...typed.resource} : {type: 'diagram', docId: typed.document.id}, project));
    return `${parts.join('\n\n')}\n`;
  }
  const extensionSources = new Set();
  for (const original of page?.blocks ?? []) {
    if (original.type !== 'extension' || extensionSources.has(original.resourceId)) continue;
    const resource = project.resources?.find(item => item.id === original.resourceId && item.type === 'extension');
    if (!resource) continue;
    extensionSources.add(resource.id);
    parts.push(layoutComment('source', {kind:'extension', resource}));
  }
  for (const original of page?.blocks ?? []) {
    const resource = original.resourceId && project.resources?.find(item => item.id === original.resourceId && item.type === original.type);
    const block = resource ? withResourcePayload(original,resource) : original;
    // A standalone Markdown file is a portable snapshot. Do not retain a resourceId
    // that could bind to unrelated data when imported into another project.
    const layout = {};
    for (const key of ['id', 'type', 'span', 'height', 'caption', 'url', 'assetId', 'alt', 'docId', 'pageId', 'tone', 'language', 'level', 'workbook', 'smartTable', 'plot', 'unconfigured']) {
      if (block[key] !== undefined) layout[key] = block[key];
    }
    if (block.type === 'extension' && block.resourceId) layout.resourceId = block.resourceId;
    parts.push(layoutComment('block', layout));
    const body = exportBlock(block, project);
    if (body) parts.push(body);
    if (block.caption && block.type !== 'video') parts.push(`_${markdownText(block.caption)}_`);
  }
  return `${parts.join('\n\n')}\n`;
}
