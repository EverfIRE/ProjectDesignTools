import {splitParagraphs, alignParagraphAuthors} from './paragraph-authors.js';
import {HOME_MODULE_TITLES} from './home.js';
import {plainSmartRichText} from './smart-document-rich-text.js';

// A read-only index next to the owner, never inside Markdown or writable block patches.
export function normalizeParagraphAuthors(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      ![Object.prototype,null].includes(Object.getPrototypeOf(value))) throw Error('段落修改人索引无效');
  const clean = {};
  for (const [key,names] of Object.entries(value)) {
    if (!/^[a-zA-Z0-9_:-]{1,300}$/.test(key) || ['__proto__','constructor','prototype'].includes(key) ||
        !Array.isArray(names) || names.length > 500000) throw Error('段落修改人记录无效');
    clean[key] = Array.from(names, name => {
      if (typeof name !== 'string' || name.length > 48) throw Error('段落修改人昵称无效');
      return name;
    });
  }
  return clean;
}

const textTypes = new Set(['text','longText','richText']);
const field = (key,label,text,mode = 'plain') => ({key,label,text,mode});

// Read the template, never a filled copy. Variable labels are sufficient
// to identify a paragraph without looking up another record or user.
function printParagraphs(nodes) {
  const variables={currentDate:'当前日期',currentUser:'当前用户',detailOrdinal:'明细序号'};
  function literals(nodes) {
    return nodes.map(node=>{
      if (node.tag==='printVariable') return '〔'+(node.label||variables[node.kind]||'字段')+'〕';
      return node.children?{...node,children:literals(node.children)}:node;
    });
  }
  return plainSmartRichText({format:'wenshu-rich-text',nodes:literals(nodes)});
}

function* printFields(table,base) {
  for (const template of table.printTemplates??[]) {
    const prefix=base+'print:'+template.id+':';
    const label='打印模板 · '+template.title;
    yield field(prefix+'title','打印模板名称',template.title,'single');
    yield field(prefix+'heading',label+' · 标题',template.heading);
    yield field(prefix+'detail',label+' · 明细',template.detail?.title);
    if (template.textLayout) yield field(prefix+'body',label,printParagraphs(template.textLayout.nodes));
    for (const cell of template.layout?.cells??[]) if (cell.text) {
      yield field(prefix+cell.row+':'+cell.column,label+' · 第 '+(cell.row+1)+' 行第 '+(cell.column+1)+' 列',cell.text);
    }
  }
}

// Stable field keys belong to the original content, independent of where it is
// displayed. Display labels and record numbers can change without reattribution.
function* payloadFields(item, prefix = '') {
  if (item.type === 'visualBoard') {
    for (const el of item.board?.elements??[]) {
      const key = 'element:'+el.id;
      if (el.kind === 'note') yield field(key, el.plain?'文字':'便签', el.text);
      if (el.kind === 'frame') yield field(key,'框架',el.title);
      if (el.kind === 'edge') yield field(key,'连线',el.label);
      if (el.kind === 'media') yield field(key,'媒体',el.name);
    }
  } else if (item.type === 'spreadsheet') {
    for (const sheet of item.workbook?.sheets ?? []) {
      for (const [address,cell] of Object.entries(sheet.cells)) {
        if (!cell.formula && typeof cell.value === 'string' && cell.value)
          yield field(prefix+'sheet:'+sheet.id+':'+address,sheet.name+' · '+address,cell.value);
      }
    }
  } else if (item.type === 'smartTable') {
    for (const table of item.smartTable?.tables ?? []) {
      const base = prefix+'table:'+table.id+':';
      yield field(base+'description',table.title+' · 说明',table.description);
      yield* printFields(table,base);
      const columns = table.fields.filter(f=>textTypes.has(f.type));
      for (const f of table.fields) yield field(base+'field:'+f.id+':description',table.title+' · '+f.title+'说明',f.description);
      for (let i=0; i<table.records.length; i++) {
        const record = table.records[i];
        for (const f of columns) {
          const raw = record.values[f.id];
          if (!raw) continue;
          const text = f.type==='richText' ? plainSmartRichText(raw) : raw;
          yield field(base+record.id+':'+f.id,table.title+' · 第 '+(i+1)+' 行 · '+f.title,text);
        }
      }
    }
  } else if (item.type === 'plot') {
    yield field(prefix+'plot:title','图名',item.plot?.title);
    for (const curve of item.plot?.expressions ?? []) yield field(prefix+'plot:curve:'+curve.id,'曲线名称',curve.label);
  } else if (item.type === 'webgl') {
    yield field(prefix+'content','渲染代码',item.content,'single');
  }
}

function* blockFields(block,prefix) {
  const {type,content,caption,alt} = block;
  if (!block.resourceId) {
    if (type==='markdown' || type==='callout') yield field(prefix+'content',type==='markdown'?'正文':'提示',content,type);
    else if (type==='heading') yield field(prefix+'content','标题',content,'single');
    else if (type==='code') yield field(prefix+'content','代码',content,'single');
    else if (type==='diagram' && content) yield field(prefix+'content','图表源码',content);
    else if (!block.unconfigured) yield* payloadFields(block,prefix);
  }
  if (caption) yield field(prefix+'caption','说明',caption);
  if (alt) yield field(prefix+'alt','替代文字',alt);
  for (const note of block.modelNotes ?? []) yield field(prefix+'note:'+note.id,'模型标注',note.text);
}

function* fields(owner,kind) {
  if (!owner) return;
  if (kind==='page') {
    if (owner.vault) return;
    yield field('title','页面标题',owner.title,'single');
    yield field('summary','摘要',owner.summary);
    for (const b of owner.blocks??[]) yield* blockFields(b,'block:'+b.id+':');
  } else if (kind==='home') {
    yield field('title','首页标题',owner.title,'single');
    for (const m of owner.modules) {
      const prefix = 'module:'+m.id+':';
      if (m.title!==HOME_MODULE_TITLES[m.type]) yield field(prefix+'title','模块标题',m.title,'single');
      if (m.block) yield* blockFields(m.block,prefix);
    }
  } else if (kind==='document') {
    yield field('name','图表名称',owner.name,'single');
    if (owner.mode==='text') yield field('source','Mermaid 源码',owner.source);
    else {
      for (const n of owner.graph.nodes) yield field('node:'+n.id,n.note?'备注':'节点',n.label);
      for (const g of owner.graph.groups ?? []) yield field('group:'+g.id,'分组',g.label);
      for (const e of owner.graph.edges) yield field('edge:'+e.id,'连线',e.label);
    }
  } else if (kind==='resource') {
    yield field('name','资料名称',owner.name,'single');
    yield* payloadFields(owner);
  }
}

// Moving a block is encoded as an add and a remove. Use only unique IDs
// that disappear from their old page. A copy must not inherit this history.
export function includeMovedBlocks(originalPages, pages) {
  function uniqueBlocks(items) {
    const map=new Map();
    for (const page of items) for (const block of page.blocks??[]) {
      map.set(block.id,map.has(block.id)?null:{block,page});
    }
    return map;
  }
  const before=uniqueBlocks(originalPages.values()), after=uniqueBlocks(pages);
  const augmented=new Map();
  for (const [id,next] of after) {
    const old=before.get(id);
    if (!old||!next||old.page.id===next.page.id||old.block.type!==next.block.type) continue;
    const destination=next.page.id;
    if (!augmented.has(destination)) {
      const source=originalPages.get(destination);
      augmented.set(destination,{...source,blocks:[...source?.blocks??[]],paragraphAuthors:{...source?.paragraphAuthors}});
    }
    const page=augmented.get(destination);
    page.blocks.push(old.block);
    for (const {key} of blockFields(old.block,'block:'+id+':')) {
      const names=old.page.paragraphAuthors?.[key];
      if (names) page.paragraphAuthors[key]=names;
    }
  }
  return augmented;
}

// The verified source of a promotion owns the payload up to this revision.
// Captions and other host-only fields stay on the page or home module.
export function priorInlineResource(project,source) {
  const owner=source.pageId?project.pages?.find(p=>p.id===source.pageId):project.home;
  const block=source.pageId?owner?.blocks?.find(b=>b.id===source.blockId)
    :owner?.modules.find(m=>m.id===source.homeModuleId)?.block;
  if (!block||block.id!==source.blockId||block.resourceId) return;
  const prefix=source.pageId?'block:'+block.id+':':'module:'+source.homeModuleId+':';
  const paragraphAuthors={};
  for (const {key} of payloadFields(block)) {
    const names=owner.paragraphAuthors?.[prefix+key];
    if (names) paragraphAuthors[key]=names;
  }
  return {...block,paragraphAuthors};
}

// Skip blank fields, and keep unknown authors sparse. The server supplies the
// actor. A client-supplied index on a new/changed owner is never trusted.
export function stampAuthors(previous, owner, kind, actor) {
  const old = new Map();
  for (const f of fields(previous,kind)) if (f.text) old.set(f.key,f);
  const result = {};
  for (const {key,text,mode} of fields(owner,kind)) {
    if (!text) continue;
    const before = old.get(key);
    const prior = previous?.paragraphAuthors?.[key];
    if (before?.text===text && before.mode===mode) {
      if (prior) result[key]=prior;
      continue;
    }
    if (!prior && !actor) continue;
    const names = alignParagraphAuthors(before?.text??'',text,prior??[],actor??'',mode);
    if (names.some(Boolean)) result[key]=names;
  }
  if (Object.keys(result).length) owner.paragraphAuthors=result;
  else delete owner.paragraphAuthors;
}

// One collaborative keystroke must not split all other text on the page.
export function stampLiveText(previous,owner,target,key,actor) {
  const index=target===previous ? key : 'block:'+target.id+':content';
  const next=target===previous ? owner[key] : owner.blocks.find(b=>b.id===target.id).content;
  const mode=target===previous ? (key==='summary'?'plain':'single') :
    ['markdown','callout'].includes(target.type)?target.type:'single';
  const authors={...previous.paragraphAuthors};
  const names=alignParagraphAuthors(target[key],next,authors[index]??[],actor,mode);
  if (names.some(Boolean)) authors[index]=names;
  else delete authors[index];
  if (Object.keys(authors).length) owner.paragraphAuthors=authors;
  else delete owner.paragraphAuthors;
}

export function authorRows(owner,kind) {
  const rows=[];
  for (const {key,label,text,mode} of fields(owner,kind)) {
    if (!text) continue;
    const parts=splitParagraphs(text,mode);
    const saved=owner.paragraphAuthors?.[key];
    const names=saved?.length===parts.length?saved:undefined;
    parts.forEach(({start,end,text,kind:part},index)=>{
      rows.push({key,index,label:part==='heading'?'标题':label,text,start,end,part,author:names?.[index]||''});
    });
  }
  return rows;
}
