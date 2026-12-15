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
