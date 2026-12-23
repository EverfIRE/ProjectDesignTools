import { normalizeResource } from './resources.js';
import { validateProject } from './operations.js';
import { smartTableMediaReferences } from './smart-document-media.js';
import { safeUrl } from './wiki-url.js';
import { RESOURCE_PAYLOAD_FIELDS, withResourcePayload } from './resource-references.js';
import {normalizeWorkbook,cellAddress,parseCellAddress} from './spreadsheet.js';
import {createFormulaEngine,formatCellValue} from './spreadsheet-formula.js';
import {normalizePlot} from './plot.js';
import { makeId, serializeMermaid } from './graph.js';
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
    : Array.isArray(value) ? value.join('、') : ['number','boolean'].includes(typeof value) ? String(value) : value ?? '');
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
      ...(table.records.length>records.length ? ['','预览仅显示前 100 条记录，注释中保留完整数据。'] : []),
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
    case 'pdf': {
      const url = safeUrl(block.url, { image:true });
      const label = markdownText(block.alt || 'PDF 文档');
      return url ? `[${label}](<${url}>)` : `> PDF 不可用：${label}`;
    }
    case 'model': {
      const url = safeUrl(block.url, { image:true });
      const label = markdownText(block.alt || '三维模型');
      const link=url ? `[${label}](<${url}>)` : `> 模型不可用：${label}`;
      return [link,...(block.modelNotes??[]).map(note=>
        '- ['+(note.done?'x':' ')+'] '+markdownText(note.text)+(note.author?' · '+markdownText(note.author):'')+
        (note.attachments??[]).map(file=>{
          const target=safeUrl(file.url,{image:true});
          return target?'\n  '+(file.type==='image'?'!':'')+'['+markdownText(file.name)+'](<'+target+'>)':'';
        }).join(''))].join('\n');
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
    case 'visualBoard': {
      const elements = block.board.elements, names = new Map(elements.map(e => [e.id,(e.title || e.text || e.name || e.id).slice(0,60)]));
      let strokes = 0;
      const rows = [];
      for(const e of elements){
        if(e.kind === 'stroke'){strokes++;continue;}
        if(e.kind === 'videoLink'){
          const url=safeUrl(e.url,{image:true});
          rows.push(url ? `- [视频链接](<${url}>)` : '- 视频链接不可用');
          continue;
        }
        const value = e.kind === 'edge' ? [names.get(e.from), e.label, names.get(e.to)].filter(Boolean).join(e.direction === 'both' ? ' ↔ ' : e.direction === 'none' ? ' — ' : ' → ')
          : e.title || e.text || e.name || e.id;
        rows.push('- '+({note:'便签',frame:'框架',media:'媒体',edge:'连线'})[e.kind]+' · '+markdownText(value));
      }
      if(strokes)rows.push('- 笔画 · '+strokes);
      return rows.join('\n') || '空白白板';
    }
    case 'spreadsheet': return workbookMarkdown(block.workbook);
    case 'smartTable': return smartTableMarkdown(block.smartTable);
    case 'webgl': return fenced(content, 'wenshu-webgl');
    case 'plot': return fenced(JSON.stringify(normalizePlot(block.plot),null,2),'wenshu-plot');
    case 'extension': return [`> 扩展资料：${markdownText(block.extension?.resourceType || block.resourceId || '资料不可用')}`,
      block.extension && fenced(JSON.stringify(block.extension.data,null,2),'json')].filter(Boolean).join('\n\n');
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

export function markdownPreview(block, project) {
  const body = exportBlock(block,project);
  return [body,block.caption && block.type !== 'video' && `_${markdownText(block.caption)}_`].filter(Boolean).join('\n\n');
}

// A change detector only. Validation and fresh IDs apply independently of it.
export function previewStamp(value){
  let hash=2166136261;
  const content=value.replace(/\r\n?/g,'\n');
  for(let i=0;i<content.length;i++)hash=Math.imul(hash^content.charCodeAt(i),16777619);
  return content.length+'-'+(hash>>>0);
}

// Only explicitly portable fields belong in comments. Never serialize a
// controller, cached draft, permissions, or the original binary spreadsheet.
const pageKeys=['id','markdownFile','kind','title','summary','parentId','tags','icon','cover','archived','docId','resourceId','order','createdAt','updatedAt','updatedBy'];
const blockKeys=['id','type','modelNotes','height','span','caption','content','docId','resourceId','viewId','url','assetId','alt','pageId','tone','language','level','unconfigured'];
const fields=(object,keys)=>Object.fromEntries(keys.filter(key=>Object.hasOwn(object,key)).map(key=>[key,object[key]]));
function omitOriginal(item){
  if(!item.workbook?.sourceFile)return item;
  const {sourceFile,...workbook}=item.workbook;
  return {...item,workbook};
}
function portableBlock(item){
  const keys=RESOURCE_PAYLOAD_FIELDS[item.type]||[];
  const block=fields(item,[...blockKeys,...keys]);
  if(item.resourceId)for(const key of keys)delete block[key];
  return omitOriginal(block);
}
function portableCharts(charts){
  if(!charts.size)return [];
  const stamp='2000-01-01T00:00:00Z';
  return validateProject({id:'export',name:'图表',createdAt:stamp,updatedAt:stamp,revision:0,
    documents:[...charts.values()].map(item=>item.mode==='graph'?{...item,source:''}:item)
  },{compact:true}).documents;
}

const recordDate=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false});
function readableTime(value){
  const ms=Date.parse(value);
  return Number.isFinite(ms)?recordDate.format(ms)+'（北京时间）':markdownText(value);
}

function portableMarkdown(project, mode, title, pages, resources, documents, home, {archive=false,rewriteLinks}={}) {
  const key = makeId('md');
  const sources = new Map(resources.map(resource=>[resource.id,resource]));
  const charts = new Map(documents.map(document=>[document.id,document]));
  for(const page of pages){
    resolveTypedPage(project,page);
    for(const link of [page,...page.blocks]){
      if(link.resourceId && !sources.has(link.resourceId)){
        const source = project.resources?.find(item=>item.id===link.resourceId);
        if(!source)throw new Error('无法导出，找不到引用的资料。');
        sources.set(source.id,source);
      }
      if(link.docId && !charts.has(link.docId)){
        const doc = project.documents?.find(item=>item.id===link.docId);
        if(doc)charts.set(doc.id,doc);
      }
    }
  }
  const sourceList=[...sources.values()];
  const blocks=[...pages.flatMap(page=>page.blocks),...(home?.modules||[]).map(m=>m.block).filter(Boolean)];
  const media=sourceList.some(r=>r.workbook?.sourceFile || r.board?.elements.some(e=>e.kind==='media') || r.extension?.assetIds.length) ||
    blocks.some(b=>b.workbook?.sourceFile || b.assetId || b.url?.startsWith('/api/projects/') || b.content?.includes('/assets/')) ||
    !smartTableMediaReferences({pages,resources:sourceList,home:home||{modules:[]}}).next().done;
  const parts = ['# '+markdownText(title)];
  let size = 0;
  function push(part){
    if(!part)return;
    size += new TextEncoder().encode(part).length + 2;
    if(!archive && size>8*1024*1024-1024)throw new Error('Markdown 超过 8 MiB，请分批导出或使用工程 ZIP。');
    parts.push(part);
  }
  const origin=fields(project,['id','name','revision','createdAt','updatedAt']);
  const record=mode==='page'?pages[0]:mode==='resource'?(resources[0]||documents[0]):origin;
  const details=[];
  if(origin.name)details.push('来源工程 · '+markdownText(origin.name)+(Number.isSafeInteger(origin.revision)?' · 修订 '+origin.revision:''));
  if(record){
    if(record.tags?.length)details.push('标签 · '+record.tags.map(markdownText).join('、'));
    if(record.createdAt)details.push('创建时间 · '+readableTime(record.createdAt));
    if(record.updatedAt)details.push('最后修改 · '+readableTime(record.updatedAt)+(record.updatedBy?' · '+markdownText(record.updatedBy):''));
  }
  const description=details.map(line=>'> '+line.trimEnd()).join('  \n');
  push(layoutComment('transfer',{version:2,key,mode,title,projectId:project.id,origin,
    ...(description?{description:previewStamp(description)}:{}),home:!!home,media,pages:pages.length,
    sources:sources.size+charts.size,blocks:pages.reduce((n,page)=>n+page.blocks.length,0)}));
  push(description);
  if(media)push(MARKDOWN_MEDIA_WARNING);
  function section(kind,data,body=''){
    // Rewrite the readable ZIP links before checksumming the preview.
    // Structured metadata must retain valid project asset references.
    if(body&&archive&&rewriteLinks)body=rewriteLinks(body);
    const metadata={key,...data,preview:previewStamp(body)};
    // In particular, a dedicated page shows a table in a different section
    // from its source. Check the stored values as well as the visible preview.
    if(data.block?.type!=='markdown')metadata.snapshot=previewStamp(JSON.stringify(metadata));
    push(layoutComment(kind,metadata));
    push(body);
  }
  const shown = new Set();
  function preview(block){
    if(archive&&block.type==='diagram'&&charts.has(block.docId))
      return '[查看图表源文件：'+block.docId+'](<../diagrams/'+block.docId+'.mmd>)';
    const id = block.resourceId ? 'resource:'+block.resourceId : block.docId ? 'doc:'+block.docId : '';
    if(id && shown.has(id)){
      const name = sources.get(block.resourceId)?.name || charts.get(block.docId)?.name;
      if(name)return '> 引用资料 · '+markdownText(name)+(block.caption?'\n\n_'+markdownText(block.caption)+'_':'');
    }
    if(id)shown.add(id);
    return markdownPreview(block,project);
  }
  for(const item of sources.values()){
    const resource=normalizeResource(omitOriginal(item));
    section('source',{resource},mode==='page'?'':(mode==='project'?'## '+markdownText(resource.name)+'\n\n':'')+preview({...resource,resourceId:resource.id}));
  }
  for(const document of portableCharts(charts)){
    section('source',{document},mode==='page'?'':(mode==='project'?'## '+markdownText(document.name)+'\n\n':'')+preview({type:'diagram',docId:document.id}));
  }
  if(home){
    const modules=home.modules.map(module=>{
      const copy=fields(module,['id','type','span','height','title','pageId','pageIds','limit']);
      if(module.block)copy.block=portableBlock(module.block);
      return copy;
    });
    const rows=['## '+markdownText(home.title||'项目首页')];
    for(const module of home.modules){
      if(module.title)rows.push('### '+markdownText(module.title));
      const block=module.block;
      if(block){
        const resource=sources.get(block.resourceId);
        rows.push(preview(resource?withResourcePayload(block,resource):block));
      }
    }
    section('home',{home:{version:home.version,title:home.title,modules}},rows.filter(Boolean).join('\n\n'));
  }
  for(const page of pages){
    const {blocks}=page,metadata=fields(page,pageKeys);
    const intro=[];
    if(mode==='project')intro.push('## '+markdownText(page.title));
    if(page.summary)intro.push(markdownText(page.summary));
    const typed=resolveTypedPage(project,page);
    if(typed)intro.push(preview(typed.resource?{...typed.resource,resourceId:typed.resource.id}:{type:'diagram',docId:typed.document.id}));
    section('page',{page:metadata},intro.join('\n\n'));
    for(const original of blocks){
      const resource=sources.get(original.resourceId);
      const block=portableBlock(original);
      if(block.type==='markdown'&&!block.content?.includes('\r'))delete block.content;
      const body=preview(resource?withResourcePayload(original,resource):original);
      section('block',{block},body);
    }
  }
  return parts.join('\n\n')+'\n';
}

export const MARKDOWN_MEDIA_WARNING='> Markdown 仅保留媒体和附件引用，不包含原件或导入工作簿的原文件。完整迁移请使用工程 ZIP。';

export function pageToMarkdown(page,project={},options={}){
  if(page.vault)return '文档已归档，请在原工程中取消归档后阅读。\n';
  return portableMarkdown(project,'page',page.title||'未命名页面',[{...page,blocks:page.blocks||[]}],[],[],null,options);
}
export function resourceToMarkdown(item,project={}){
  const graph=!!item?.graph;
  return portableMarkdown(graph?{...project,documents:[item]}:project,'resource',item.name,[],graph?[]:[item],graph?[item]:[]);
}
export function projectToMarkdown(project,{pages=project.pages,resources=project.resources||[],documents=project.documents,home=pages===project.pages && (!project.resources || resources===project.resources) && documents===project.documents ? project.home : undefined}={}){
  return portableMarkdown(project,'project',project.name,pages.filter(page=>!page.vault),resources,documents,home);
}
