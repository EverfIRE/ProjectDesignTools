import {gpuSourceLanguage,normalizeGpuCase} from './gpu-case.js';
import {createResource,RESOURCE_KINDS} from './resources.js';
import {boardAssetError,boardAssetIds} from './visual-board.js';
import {convertWpsDbsheetSnapshot} from './wps-dbsheet-import.js';
import {rewriteImportedSmartRelationSources} from './smart-document-import-links.js';
import {rewriteSmartTableMedia, smartTableImageFiles, smartTableMediaReferences, splitSmartTableMediaReference} from './smart-document-media.js';

const fileTitle=name=>String(name||'资料').replace(/\.[^.]+$/,'').trim().slice(0,120)||'资料';

function standaloneSmartTable(name,smartTable,onWarning){
 const resource=createResource('smartTable',{name,smartTable});
 resource.smartTable=rewriteImportedSmartRelationSources(resource.smartTable,{onWarning});
 return resource;
}

/** Board JSON carries project-local IDs. Reject a broken import before it can become a draft. */
export async function checkBoardImport(resource, repository, projectId) {
 if (resource.type !== 'visualBoard' || !resource.board.elements.some(item => item.kind === 'media')) return;
 const metadata = await repository.listAssetMetadata(projectId);
 const assets = new Map(metadata.map(asset => [asset.id, asset]));
 const error = boardAssetError({resources:[resource]}, id => assets.get(id));
 if (error) throw new Error(`${error}。请在原工程中导入白板 JSON，或用完整工程 ZIP 恢复原件和缩略图。`);
}

/** A standalone JSON carries attachment references but no original files. */
export async function prepareLocalSmartTableImport(resource, repository, projectId, {directory = false} = {}) {
 if(resource.type!=='smartTable')return {resource,missingAssetIds:[]};
 const project={resources:[resource]},mapping=new Map(),requested=new Set();
 for(const url of smartTableMediaReferences(project)){
  const ref=splitSmartTableMediaReference(url);
  const id=ref?.localAssetId??(ref?.projectId?ref.pathname.split('/').at(-1):'');
  if(!/^a_[a-f0-9]{32}$/.test(id))continue;
  requested.add(id);
  if(ref.projectId)mapping.set(url,'local-asset:'+id+ref.suffix);
 }
 if(!requested.size)return {resource,missingAssetIds:[]};
 const present=new Set((await repository.listAssetMetadata(projectId)).map(asset=>asset.id));
 const missingAssetIds=[...requested].filter(id=>!present.has(id));
 const imageSources=[];
 // Keep cross-project references out of project data. Only pass source
 // paths to the directory writer for the confirmed import.
 if(directory)for(const {url} of smartTableImageFiles(project)){
  const ref=splitSmartTableMediaReference(url);
  if(ref?.projectId&&!present.has(ref.assetId))imageSources.push([ref.assetId,ref.pathname]);
 }
 if(mapping.size){
  const draft=structuredClone(project);
  rewriteSmartTableMedia(draft,mapping);
  resource=draft.resources[0];
 }
 const copying=imageSources.length?'确认导入后会尝试下载有权限的图片到工程文件夹。':'';
 return {resource,missingAssetIds,...(imageSources.length?{imageSources}:{}),...(missingAssetIds.length?{warning:
  `此文件引用了 ${missingAssetIds.length} 个本工程中没有的附件原件。${copying}导入后会保留附件信息，可重新上传原件。要一并恢复原件，请使用完整工程 ZIP。`}:{})};
}

/** Parse only the standalone formats; never execute imported code. */
export function parseStandaloneResourceFile(filename,source,{onWarning}={}){
 const name=String(filename||''),text=String(source??'');
 const gpuLanguage=gpuSourceLanguage(name);
 if(gpuLanguage){
  if(text.length>100000)throw new Error('图形案例代码不能超过 100000 个字符。');
  if(!['javascript','html'].includes(gpuLanguage))normalizeGpuCase(text,gpuLanguage);
  return createResource('webgl',{name:fileTitle(name),content:text,language:gpuLanguage});
 }
 if(!/\.json$/i.test(name))return null;
 const data=JSON.parse(text);
 const shaderLanguage=gpuSourceLanguage(name,data);
 if(shaderLanguage){
  normalizeGpuCase(text,shaderLanguage);
  return createResource('webgl',{name:fileTitle(name),content:text,language:shaderLanguage});
 }
 if(!data||typeof data!=='object'||Array.isArray(data))return null;
 if(data.format==='wenshu-wps-dbsheet-snapshot'){
  return createResource('smartTable',{name:data.name,smartTable:convertWpsDbsheetSnapshot(data,{onWarning})});
 }
 if(data.format==='wenshu-smart-draft'){
  if(!data.document)throw new Error('智能表格草稿缺少独立文档。');
  if(data.pending!==undefined&&(!Array.isArray(data.pending)||data.pending.length)||data.drafts!==undefined&&(!data.drafts||typeof data.drafts!=='object'||Object.keys(data.drafts).length))throw new Error('此智能表格草稿含未提交输入或设置。请保留原 JSON，在编辑器中核对并修正输入后再导入；未提交值不会被丢弃或自动覆盖记录。');
  return standaloneSmartTable(fileTitle(name),data.document,onWarning);
 }
 if(Object.hasOwn(data,'activeTableId')||Object.hasOwn(data,'tables'))return standaloneSmartTable(fileTitle(name),data,onWarning);
 if(data.format==='wenshu-workbook'){
  if(data.version!==1||Object.keys(data).some(key=>!['format','version','workbook'].includes(key)))throw new Error('不支持此工作簿格式或版本。');
  if(!data.workbook||!Array.isArray(data.workbook.sheets)||!data.workbook.sheets.length)throw new Error('完整工作簿备份缺少有效工作簿内容。');
  return createResource('spreadsheet',{name:fileTitle(name.replace(/\.wenshu-sheet\.json$/i,'.json')),workbook:data.workbook});
 }
 if(data.format==='wenshu-resource'){
  if(data.version!==1)throw new Error('不支持此资料文件版本。');
  const resource=data.resource;
  if(!resource||!RESOURCE_KINDS.includes(resource.type))throw new Error('不支持此资料类型。');
  if(resource.type==='spreadsheet'&&(!resource.workbook||!Array.isArray(resource.workbook.sheets)||!resource.workbook.sheets.length))throw new Error('电子表格资料缺少有效工作簿内容。');
  if(resource.type==='smartTable'&&!resource.smartTable)throw new Error('智能表格资料缺少独立文档。');
  if(resource.type==='visualBoard'){
   if(!resource.board)throw new Error('视觉白板资料缺少画布。');
   const board=createResource('visualBoard',{name:resource.name||fileTitle(name),board:resource.board});
   if(!boardAssetIds({resources:[board]}).next().done)onWarning?.('白板 JSON 只保留媒体引用。要同时恢复原件和缩略图，请导入完整工程 ZIP。');
   return board;
  }
  if(resource.type==='plot'&&(!resource.plot||!Array.isArray(resource.plot.expressions)||!resource.plot.expressions.length||resource.plot.expressions.some(curve=>!curve||typeof curve.expression!=='string')))throw new Error('函数绘图资料缺少有效公式内容。');
  if(resource.type==='webgl'&&typeof resource.content!=='string')throw new Error('渲染预览资料缺少有效内容。');
  if(resource.type==='smartTable')return standaloneSmartTable(resource.name||fileTitle(name),resource.smartTable,onWarning);
  return createResource(resource.type,{name:resource.name||fileTitle(name),workbook:resource.workbook,plot:resource.plot,content:resource.content,language:resource.language,extension:resource.extension});
 }
 if(Array.isArray(data.expressions)&&!data.project)return createResource('plot',{name:data.title||fileTitle(name),plot:data});
 return null;
}

export function exportStandaloneResource(resource){
 if(!resource||!RESOURCE_KINDS.includes(resource.type))throw new Error('不支持导出此资料类型。');
 const {id,...content}=resource;
 return JSON.stringify({format:'wenshu-resource',version:1,resource:content},null,2);
}
