/** Read-only discovery of saved project resources. No rendering or formula/code execution. */
import {createWikiLinkExtractor} from './wiki-links.js';
import { BOARD_TEXT_FIELDS } from './visual-board.js';
import { isSmartRichText, plainSmartRichText } from './smart-document-rich-text.js';
import { embeddedMedia, isEmbeddedMedia, projectOwnedMediaId } from './embedded-media.js';
import { safeUrl } from './wiki-url.js';
import { isArchivedRendering } from './render-archive.js';
import { RESOURCE_KINDS, RESOURCE_TYPES } from './resource-references.js';
import { columnName, parseCellAddress, cellAddress } from './spreadsheet-address.js';

export { RESOURCE_TYPES } from './resource-references.js';

const labels = new Map(RESOURCE_TYPES.map(type => [type.kind, type.label]));
const typeOrder = new Map(RESOURCE_TYPES.map((type, index) => [type.kind, index]));
const list = value => Array.isArray(value) ? value : [];
const text = value => ['string', 'number', 'boolean'].includes(typeof value) ? String(value) : '';
const normalize = value => text(value).normalize('NFKC').toLowerCase().trim();
const compact = (value, limit = 180) => text(value).replace(/\s+/g, ' ').trim().slice(0, limit);
const validDate = value => typeof value === 'string' && value && Number.isFinite(Date.parse(value)) ? value : '';
const latest = (first, next) => !first || Date.parse(next) > Date.parse(first) ? next || first : first;
const color = value => /^#[a-f\d]{6}$/i.test(text(value)) ? value : '#648357';
const nameOrder = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });

function spreadsheetData(workbook) {
  const sheets = list(workbook?.sheets), active = sheets.find(sheet => sheet.id === workbook?.activeSheet) || sheets[0];
  const search = [];
  let populated = 0, firstRow = Infinity, firstColumn = Infinity;
  for (const sheet of sheets) {
    search.push(text(sheet.name));
    for (const [address, cell] of Object.entries(sheet.cells || {})) {
      if (!cell || typeof cell !== 'object') continue;
      search.push(text(cell.value), text(cell.formula));
      if (cell.value !== undefined && cell.value !== null && cell.value !== '' || cell.formula) {
        populated++;
        if (sheet === active) {
          const position = parseCellAddress(address);
          if (position) {
            firstRow = Math.min(firstRow, position.row); firstColumn = Math.min(firstColumn, position.column);
          }
        }
      }
    }
  }
  const rowStart = Number.isFinite(firstRow) ? firstRow : 0, columnStart = Number.isFinite(firstColumn) ? firstColumn : 0;
  const rows = Array.from({ length: Math.min(4, Math.max(1, (Number(active?.rowCount) || 4) - rowStart)) }, () => Array(3).fill(''));
  for (let row = 0; row < rows.length; row++) for (let column = 0; column < 3; column++) {
    const cell = active?.cells?.[cellAddress(rowStart + row,columnStart + column)];
    if (cell) rows[row][column] = compact(cell.formula || cell.value, 90);
  }
  return {
    title: text(workbook?.name || active?.name), search,
    summary: `${sheets.length} 张工作表 · ${populated} 个已填单元格`,
    preview: { type: 'spreadsheet', sheetName: text(active?.name), sheetCount: sheets.length, populatedCells: populated,
      columns: Array.from({ length: 3 }, (_, index) => columnName(columnStart + index)), rowStart: rowStart + 1, rows },
  };
}

function graphData(document, source = '') {
  const graph = document?.graph, nodes = list(graph?.nodes), edges = list(graph?.edges), groups = list(graph?.groups);
  const raw = text(source || document?.source);
  const search = [raw, ...nodes.map(node => text(node.label)), ...edges.map(edge => text(edge.label)), ...groups.map(group => text(group.label))];
  const previewNodes = nodes.slice(0, 24).map((node, index) => ({
    id: text(node.id), label: compact(node.label, 70),
    x: Number.isFinite(node.x) ? node.x : index % 4 * 180, y: Number.isFinite(node.y) ? node.y : Math.floor(index / 4) * 100,
    width: Number.isFinite(node.width) && node.width > 0 ? Math.min(node.width, 600) : 140,
    height: Number.isFinite(node.height) && node.height > 0 ? Math.min(node.height, 300) : 60,
  }));
  const ids = new Set(previewNodes.map(node => node.id));
  return { search,
    summary: document?.mode === 'graph' ? `${nodes.length} 个节点 · ${edges.length} 条关系` : raw.trim() ? 'Mermaid 图表' : '未填写图表源码',
    preview: { type: 'graph', mode: document?.mode || 'text', source: raw.slice(0, 700), nodes: previewNodes,
      edges: edges.filter(edge => ids.has(edge.source) && ids.has(edge.target)).slice(0, 40).map(edge => ({ source: text(edge.source), target: text(edge.target) })) },
  };
}

function smartTableData(document) {
  const tables=list(document?.tables),table=tables.find(item=>item.id===document?.activeTableId)||tables[0],fields=list(table?.fields),records=list(table?.records);
  const cellText = value => isSmartRichText(value) ? plainSmartRichText(value) : text(value);
  return {title:text(table?.title),search:tables.flatMap(item=>[text(item.title),text(item.description),...list(item.fields).map(field=>text(field.title)),...list(item.records).flatMap(record=>Object.values(record.values||{}).flat().map(cellText))]),
    summary:`${tables.length} 张数据表 · ${tables.reduce((sum,item)=>sum+list(item.records).length,0)} 条记录`,
    preview:{type:'smartTable',sheetName:text(table?.title),columns:fields.slice(0,3).map(field=>text(field.title)),rowStart:1,rows:records.slice(0,4).map(record=>fields.slice(0,3).map(field=>{
      const value = record.values?.[field.id];
      return compact(Array.isArray(value) ? value.join('、') : cellText(value), 90);
    }))}};
}

function boardTextPreview(item) {
  const style = {};
  for (const key of BOARD_TEXT_FIELDS) if (Object.hasOwn(item,key)) style[key]=item[key];
  if (item.kind==='note' && item.plain) style.plain=true;
  return style;
}

function visualBoardData(board) {
  // Keep all authored text searchable, but bound the work and memory of each thumbnail.
  const search = [], elements = [];
  const counts = {note: 0, frame: 0, edge: 0, stroke: 0, media: 0, videoLink: 0};
  const limits = {note: 24, frame: 8, edge: 32, stroke: 16, media: 24, videoLink: 24};
  let videos = 0, plain = 0;
  for (const item of list(board?.elements)) {
    if (!Object.hasOwn(counts, item?.kind)) continue;
    const {id, kind, x, y, w, h} = item;
    if (kind === 'edge' && item.label) search.push(text(item.label));
    if (kind === 'note' || kind === 'frame') search.push(text(kind === 'note' ? item.text : item.title));
    if (kind === 'media') {
      search.push(text(item.name), text(item.mime));
      if (text(item.mime).startsWith('video/')) videos++;
    }
    if (kind === 'videoLink') search.push(text(item.url));
    if (kind==='note' && item.plain) plain++;
    if (++counts[kind] > limits[kind]) continue;
    if (kind === 'edge') {
      const preview = {kind, id, ...boardTextPreview(item), from: item.from, to: item.to};
      for (const key of ['lineType','sourcePort','targetPort','style','direction','stroke','bend','waypoints','curveControls'])
        if (Object.hasOwn(item,key)) preview[key] = structuredClone(item[key]);
      if (item.label) preview.label = compact(item.label, 100);
      elements.push(preview);
    } else if (kind === 'stroke') {
      const source = list(item.points), length = Math.min(64, source.length);
      const points = Array.from({length}, (_, index) => {
        const point = source[Math.round(index * (source.length - 1) / Math.max(1, length - 1))];
        return list(point).slice(0, 3);
      }).filter(point => point.length >= 2 && point.every(Number.isFinite));
      if (points.length) elements.push({kind, id, points, color: color(item.color), width: Number.isFinite(item.width) ? item.width : 3});
    } else if (kind === 'videoLink') {
      if ([x,y,w,h].every(Number.isFinite)) elements.push({kind,id,x,y,w,h,url:item.url});
    } else if (kind === 'media') {
      if ([x, y, w, h].every(Number.isFinite)) elements.push({kind, id, x, y, w, h, assetId: item.assetId, mime: text(item.mime),
        name: compact(item.name, 80), ...(item.previewId ? {previewId: item.previewId, previewIndex: item.previewIndex} : {})});
    } else if ([x, y, w, h].every(Number.isFinite)) {
      elements.push({kind, id, x, y, w, h, ...boardTextPreview(item), ...(kind === 'frame' ? {title: compact(item.title, 80)}
        : {text: text(item.text).slice(0, 180), ...(item.color ? {color: color(item.color)} : {})})});
    }
  }
  const images = counts.media - videos;
  videos += counts.videoLink;
  const summary = [images && `${images} 张图片`, videos && `${videos} 个视频`,
    plain && `${plain} 段文字`, counts.note > plain && `${counts.note - plain} 张便签`, counts.frame && `${counts.frame} 个分组`,
    counts.edge && `${counts.edge} 条连线`, counts.stroke && `${counts.stroke} 条笔画`].filter(Boolean).join(' · ') || '暂无元素';
  return {search, summary, preview: {type: 'visualBoard', elements}};
}

function plotData(plot) {
  const expressions = list(plot?.expressions), parameters = list(plot?.parameters), mode = plot?.mode === '3d' ? '3D' : '2D';
  return {
    title: text(plot?.title),
    search: [text(plot?.title), ...expressions.flatMap(expression => ['label', 'expression', 'xExpression', 'yExpression', 'zExpression'].map(key => text(expression[key]))), ...parameters.map(parameter => text(parameter.name))],
    summary: `${mode} · ${expressions.length} 个表达式${parameters.length ? ` · ${parameters.length} 个参数` : ''}`,
    preview: { type: 'plot', mode, expressions: expressions.slice(0, 3).map(expression => ({
      label: compact(expression.label, 50), color: color(expression.color),
      formula: ['xExpression', 'expression', 'yExpression', 'zExpression'].map(key => compact(expression[key], 160)).filter(Boolean).join(' ; ').slice(0, 320),
    })) },
  };
}

function webglData(source, language) {
  if (language === 'material') {
    let material;
    try { material=JSON.parse(source); } catch { /* A newly created material has an empty draft. */ }
    const graph=material?.graph, names=Array.isArray(graph?.nodes)?graph.nodes.map(node=>node?.name||node?.type):[];
    return {search:['WebGPU 材质',graph?.title,...names],summary:material?.published?'材质 · 已发布 v'+material.published.revision:'材质 · 草稿',
      preview:{type:'webgl',source:names.slice(0,7).join('\n'),lineCount:names.length}};
  }
  if (isArchivedRendering(language)) return {search:['归档渲染资料'],summary:'归档渲染资料',
    preview:{type:'webgl',source:'原件与录像',lineCount:0}};
  const content = text(source), lineCount = content ? content.split('\n').length : 0;
  return { search: [content], summary: lineCount ? `${lineCount} 行代码` : '尚未填写代码',
    preview: { type: 'webgl', source: content.split('\n', 7).join('\n').slice(0, 700), lineCount } };
}

function extensionData(extension) {
  const source = [extension?.pluginId, extension?.resourceType].filter(Boolean).join(' · ');
  return {search:[source],summary:source,preview:{type:'extension',source}};
}

// Only authored content contributes to a similarity check. A shared folder,
// identical column headings or the same number of records are not evidence.
function resourceSynopsis(kind,source,terms) {
  if(kind==='smartTable'){
    const parts=[];
    for(const table of list(source.smartTable?.tables)){
      parts.push(text(table.description));
      const fields=new Set(list(table.fields).filter(field=>['text','longText','richText','select','multiSelect','number','date'].includes(field.type)).map(f=>f.id));
      for(const row of list(table.records)){
        for(const [key,value] of Object.entries(row.values??{})){
          if(fields.has(key))parts.push(isSmartRichText(value)?plainSmartRichText(value):Array.isArray(value)?value.map(text).join(' '):text(value));
        }
      }
    }
    return parts.filter(Boolean).join('\n');
  }
  if(kind==='spreadsheet'){
    return list(source.workbook?.sheets).flatMap(sheet=>Object.values(sheet.cells??{})
      .map(cell=>text(cell?.formula)||text(cell?.value))).filter(Boolean).join('\n');
  }
  if(kind==='extension'){
    const data=source.extension?.data;
    return [data?.summary,data?.description,data?.text,data?.content].map(text).filter(Boolean).join('\n');
  }
  if(kind==='webgl'&&isArchivedRendering(source.language))return '';
  if(kind==='graph'&&source.mode==='graph')terms=terms.slice(1);
  return terms.filter(Boolean).join('\n');
}

/** Stable IDs address saved sources, not card order. Locations retain all active document references. */
export function collectProjectResources(project, {targetId,includeSynopsis=false} = {}) {
  if (!project || typeof project !== 'object') return [];
  const projectId = text(project.id), records = [], documents = new Map(), documentDates = new Map(), resources = new Map(), resourceDates = new Map(), sourceText = new Map();
  const matches = id => targetId === undefined || targetId === id;
  const scanMedia = targetId === undefined || targetId.startsWith('media:');
  const pages = list(project.pages).filter(page => page && typeof page === 'object'), byPage = new Map(pages.map(page => [page.id, page]));
  const pathFor = page => {
    const path = [], visited = new Set();
    for (let current = page; current && !visited.has(current.id); current = byPage.get(current.parentId)) {
      visited.add(current.id); path.unshift(text(current.title));
    }
    return path.filter(Boolean).join(' / ');
  };
  const register = (record, search, original, terms=search) => {
    if(includeSynopsis&&original)record.synopsis=resourceSynopsis(record.kind,original,terms);
    records.push(record); sourceText.set(record.id, search); return record;
  };
  const media = new Map();
  function addMedia(block, location) {
    embeddedMedia(block).forEach((entry,index)=>{
      const url = safeUrl(entry.url, {image:true});
      if (!url) return;
      const key = entry.type + ':' + (projectOwnedMediaId(url, projectId) || url);
      const source = {...location,blockId:block.id,caption:entry.caption||''};
      const prior = media.get(key);
      if (prior) {
        if (!prior.locations.some(item=>item.pageId===source.pageId && item.homeModuleId===source.homeModuleId && item.blockId===source.blockId)) prior.locations.push(source);
        sourceText.get(prior.id).push(source.label,source.caption);
        prior.updatedAt = latest(prior.updatedAt, source.updatedAt);
        return;
      }
      const item = register({id:`media:${source.pageId?'page':'home'}:${source.pageId||source.homeModuleId}:${block.id}:${index}`,
        kind:entry.type,title:compact(entry.caption||entry.alt)||`${source.pageTitle||source.label} · ${labels.get(entry.type)}`,projectId,
        pageId:source.pageId,homeModuleId:source.homeModuleId,blockId:block.id,location:source.label,locations:[source],
        media:{...entry,url},preview:{url},updatedAt:source.updatedAt},[source.label,source.caption]);
      media.set(key,item);
    });
  }
  for (const document of list(project.documents)) {
    if (!document || !text(document.id) || documents.has(document.id)) continue;
    if (!matches(`doc:${document.id}`)) continue;
    const data = graphData(document);
    const resource = register({ id: `doc:${document.id}`, kind: 'graph', title: compact(document.name) || '未命名图表', projectId,
      pageId: '', blockId: '', docId: text(document.id), resourceId: '', homeModuleId: '', location: document.markdownFile?.name||'图表页面', locations: [],
      updatedAt: validDate(document.updatedAt), preview: data.preview, summary: data.summary }, [...data.search,document.markdownFile?.name||''],document);
    documents.set(document.id, resource);
    documentDates.set(document.id, resource.updatedAt);
  }
  for (const resource of list(project.resources)) {
    if (!resource || !text(resource.id) || !RESOURCE_KINDS.includes(resource.type) || resources.has(resource.id)) continue;
    if (!matches(`resource:${resource.id}`)) continue;
    const data = resource.type === 'spreadsheet' ? spreadsheetData(resource.workbook) : resource.type === 'smartTable' ? smartTableData(resource.smartTable)
      : resource.type === 'visualBoard' ? visualBoardData(resource.board)
      : resource.type === 'plot' ? plotData(resource.plot) : resource.type === 'extension' ? extensionData(resource.extension)
        : webglData(resource.content, resource.language);
    const record = register({id: `resource:${resource.id}`, kind: resource.type, title: compact(resource.name) || labels.get(resource.type), projectId,
      pageId: '', blockId: '', docId: '', resourceId: text(resource.id), homeModuleId: '', location: '独立资料', locations: [],
      updatedAt: validDate(resource.updatedAt), preview: data.preview, summary: data.summary}, data.search,resource);
    resources.set(resource.id, record); resourceDates.set(resource.id, record.updatedAt);
  }
  // A Markdown file has one canonical document, independent of its references.
  const markdown=new Map();
  for(const page of pages){
    if(page.archived||!page.markdownFile||!matches('markdown:'+page.id))continue;
    const {name}=page.markdownFile;
    const body=list(page.blocks).flatMap(block=>[block.content,block.caption,block.alt]).filter(Boolean);
    const summary=compact(page.summary,160);
    const excerpt=body.slice(0,6).map(value=>text(value).slice(0,220).trim()).join('\n').slice(0,360);
    const entry=register({id:'markdown:'+page.id,kind:'markdown',projectId,pageId:page.id,blockId:'',docId:'',resourceId:'',
      homeModuleId:'',title:page.title,location:name,locations:[],updatedAt:validDate(page.updatedAt),summary,
      preview:{source:excerpt}},[name,...list(page.tags),page.summary,...body],page,[page.summary,...body]);
    markdown.set(page.id,entry);
  }
  const inlinePages=markdown.size?createWikiLinkExtractor(pages):null;
  function addBlock(block, location, title = '') {
    if (!block || block.unconfigured || !text(block.id)) return;
    if (scanMedia) addMedia(block,location);
    const targets=block.type==='pageLink'?[block.pageId]:inlinePages&&['markdown','callout','heading'].includes(block.type)?inlinePages(block.content):[];
    for(const id of targets){
      const record=markdown.get(id);
      if(!record)continue;
      record.locations.push({...location,blockId:block.id,caption:block.caption||''});
      sourceText.get(record.id).push(location.label);
    }
    if(block.type==='markdown')return;
    const kind = ['diagram', 'mermaid'].includes(block.type) ? 'graph' : block.type;
    if (!labels.has(kind) || isEmbeddedMedia(kind)) return;
    const source = { ...location, blockId: text(block.id), caption: text(block.caption) };
    const shared = kind === 'graph' ? documents.get(block.docId) : resources.get(block.resourceId);
    if (shared && shared.kind === kind) {
      if (!shared.locations.length) Object.assign(shared, { pageId: source.pageId, blockId: source.blockId, homeModuleId: source.homeModuleId, location: source.label });
      shared.locations.push(source);
      if (!documentDates.get(shared.docId) && !resourceDates.get(shared.resourceId)) shared.updatedAt = latest(shared.updatedAt, source.updatedAt);
      sourceText.get(shared.id).push(source.label, source.caption, title, text(block.content));
      return;
    }
    const id = source.homeModuleId ? `home:${source.homeModuleId}:${block.id}` : `page:${source.pageId}:${block.id}`;
    if (!matches(id)) return;
    const data = kind === 'spreadsheet' ? spreadsheetData(block.workbook) : kind === 'smartTable' ? smartTableData(block.smartTable) : kind === 'plot' ? plotData(block.plot)
      : kind === 'webgl' ? webglData(block.content, block.language) : graphData(null, block.content);
    const fallback = title || source.pageTitle;
    const name = kind === 'plot' ? data.title || block.caption || fallback : block.caption || data.title || title || (fallback ? `${fallback} · ${labels.get(kind)}` : labels.get(kind));
    register({ id,
      kind, title: compact(name) || labels.get(kind), projectId, pageId: source.pageId, blockId: source.blockId, docId: '', resourceId: '', homeModuleId: source.homeModuleId,
      location: source.label, locations: [source], updatedAt: validDate(block.updatedAt) || source.updatedAt,
      preview: data.preview, summary: data.summary }, [...data.search, title, source.label, source.caption],block,data.search);
  }
  for (const page of pages) {
    if (!page || page.archived || !text(page.id)) continue;
    const location = { pageId: text(page.id), homeModuleId: '', pageTitle: text(page.title), label: pathFor(page) || '未命名页面', updatedAt: validDate(page.updatedAt) };
    const kind = page.kind === 'board' ? 'visualBoard' : page.kind;
    const shared = kind === 'graph' ? documents.get(page.docId) : ['spreadsheet','smartTable','visualBoard'].includes(kind) ? resources.get(page.resourceId) : null;
    if (shared && shared.kind === kind) {
      const source = {...location, blockId: '', pageKind: page.kind, caption: ''};
      if (!shared.locations.some(item => item.pageKind)) {
        sourceText.get(shared.id).push(shared.title);
        Object.assign(shared, {title: compact(page.title) || shared.title, pageId: source.pageId, blockId: '', homeModuleId: '', location: source.label});
      }
      shared.locations.push(source);
      if (!documentDates.get(shared.docId) && !resourceDates.get(shared.resourceId)) shared.updatedAt = latest(shared.updatedAt, source.updatedAt);
      sourceText.get(shared.id).push(source.label, text(page.summary), ...list(page.tags));
    }
    for (const block of list(page.blocks)) addBlock(block, location);
  }
  for (const module of list(project.home?.modules)) {
    if (module?.type !== 'content' || !text(module.id)) continue;
    const location = { pageId: '', homeModuleId: text(module.id), pageTitle: '',
      label: `项目首页${module.title ? ` / ${text(module.title)}` : ''}`, updatedAt: validDate(module.updatedAt) || validDate(project.home?.updatedAt) };
    addBlock(module.block, location, text(module.title));
  }
  for (const record of records) {
    if(includeSynopsis&&record.media){
      const alt=/\.[a-z0-9]{2,6}$/i.test(record.media.alt??'')?'':record.media.alt;
      record.synopsis=[...new Set([alt,...record.locations.map(item=>item.caption)].filter(Boolean))].join('\n');
    }
    record.searchText = normalize([record.title, labels.get(record.kind), ...sourceText.get(record.id)].join('\n'));
  }
  return targetId === undefined ? records : records.filter(record=>record.id===targetId);
}

/** All whitespace-separated terms must occur in the same resource; input arrays remain untouched. */
export function filterResources(records, state = {}) {
  const category = state.category === 'table' ? 'spreadsheet' : state.category;
  const terms = normalize(state.query).split(/\s+/).filter(Boolean);
  const filtered = list(records).filter(record => (!labels.has(category) || record.kind === category)
    && terms.every(term => (record.searchText || normalize([record.title, record.location, record.summary].join(' '))).includes(term)));
  const byName = (left, right) => nameOrder.compare(text(left.title), text(right.title)) || text(left.id).localeCompare(text(right.id));
  if (state.sort === 'name') return filtered.sort(byName);
  if (state.sort === 'type') return filtered.sort((left, right) => (typeOrder.get(left.kind) ?? 4) - (typeOrder.get(right.kind) ?? 4) || byName(left, right));
  return filtered.sort((left, right) => (Date.parse(right.updatedAt) || 0) - (Date.parse(left.updatedAt) || 0) || byName(left, right));
}
