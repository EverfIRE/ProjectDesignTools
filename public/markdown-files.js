import {esc} from './core/escape-html.js';
import {renderPageIcon} from './page-icon.js';
import {isTransfer} from './core/markdown-transfer.js';
import {importMarkdownGroup,pageImportText} from './wiki-import.js';

export async function readMarkdownFiles(files){
  if (!files.length || files.length > 500 || files.some(file => !/\.(md|markdown)$/i.test(file.name)))
    throw new Error('多选导入仅支持 Markdown，请选择 1 到 500 个 .md 或 .markdown 文件。');
  if (files.reduce((n,file)=>n+file.size,0)>8*1024*1024) throw new Error('Markdown 文件合计不能超过 8 MiB。');
  return Promise.all(files.map(async file=>({name:file.name,text:await pageImportText(file)})));
}

export function prepareMarkdownFiles(files,project){
  const plan=importMarkdownGroup(files,project);
  if (!plan.ops.length) throw new Error('文件中没有可导入的页面或资料。');
  return plan;
}

export function importSummary({pages=[],resources=[],documents=[]}){
  return [pages.length&&pages.length+' 个页面',resources.length&&resources.length+' 份资料',documents.length&&documents.length+' 张图表'].filter(Boolean).join('、');
}

export const isMarkdownSnapshot=file=>isTransfer(file.text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n'));

export function markdownImportList({references,pages,documents,conflictDetails}){
 const added=new Set([...pages,...documents].map(p=>p.id));
 const rows=references.map(page=>{
  const matches=conflictDetails.get(page.id);
  const count=page.graph?1:page.blocks.filter(b=>b.type==='diagram').length;
  const type=page.graph?'图表':count?count+' 张图表和说明页':'Markdown 文档';
  const label=matches?'同名另建':added.has(page.id)?'新增':'复用';
  const existing=matches?.slice(0,2).map(p=>{
   const state=p.vault?'已归档':p.archived?'回收站':added.has(p.id)?'本次导入':'已有文档';
   return state+'「'+esc(p.title)+'」';
  }).join('、');
  const notice=matches?'<small class="md-import-warning">'+existing+(matches.length>2?'等 '+matches.length+' 份':'')+'，保留原件</small>':'';
  return '<li class="md-import-row">'+renderPageIcon(page.graph?'📊':page.icon)+'<div><strong>'+esc(page.title??page.name)+'</strong><small>'+type+' · '+esc(page.markdownFile.name)+'</small>'+notice+'</div><span class="md-import-state'+(matches?' conflict':'')+'">'+label+'</span></li>';
 }).join('');
 return '<ul class="markdown-file-list" aria-label="将导入或复用的文档">'+rows+'</ul>';
}
