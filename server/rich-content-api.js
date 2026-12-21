import {importSpreadsheet,exportSpreadsheet} from '../public/core/spreadsheet-io.js';
import {normalizeWorkbook,SPREADSHEET_LIMITS,parseCellAddress,cellAddress} from '../public/core/spreadsheet.js';
import {createFormulaEngine,formatCellValue} from '../public/core/spreadsheet-formula.js';
import {normalizePlot,evaluatePlot} from '../public/core/plot.js';
import {resolveTypedPage} from '../public/core/typed-pages.js';
import {resolveResourceBlock} from '../public/core/resources.js';

const fail=(status,code,message)=>{throw Object.assign(new Error(message),{status,code});};
const keys=(value,allowed)=>{if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!allowed.includes(key)))fail(400,'INVALID_INPUT','请求字段无效');};
function selectedBlock(project,body,type){if(typeof body.pageId!=='string'||typeof body.blockId!=='string'||!body.pageId||!body.blockId)fail(400,'INVALID_TARGET','请提供 pageId 和 blockId，或完整内容模型');const page=project.pages.find(p=>p.id===body.pageId),block=page?.blocks.find(b=>b.id===body.blockId);if(!block||block.type!==type)fail(404,'ENTITY_NOT_FOUND','找不到指定类型的内容块');return block;}
function normalize(fn,input,code){if(!input||typeof input!=='object'||Array.isArray(input))fail(400,code,'内容模型必须为对象');try{return fn(input);}catch(error){fail(400,error.code||code,error.message);}}
function model(project,body,key){
 if(Object.hasOwn(body,key)){if(body.resourceId!==undefined)fail(400,'INVALID_TARGET','完整内容模型不能同时指定资料 ID');return body[key];}
 if(body.resourceId!==undefined){
  if(typeof body.resourceId!=='string'||!body.resourceId||body.pageId!==undefined||body.blockId!==undefined)fail(400,'INVALID_TARGET','请选择资料 ID 或页面内容块，不能混用');
  const resource=project.resources?.find(item=>item.id===body.resourceId);if(!resource||resource.type!==(key==='plot'?'plot':'spreadsheet'))fail(404,'ENTITY_NOT_FOUND','找不到指定类型的资料');return resource[key];
 }
 if(key==='workbook'&&body.pageId!==undefined&&body.blockId===undefined){
  if(typeof body.pageId!=='string'||!body.pageId)fail(400,'INVALID_TARGET','请提供有效的电子表格页面 ID');
  const page=project.pages.find(item=>item.id===body.pageId);if(!page)fail(404,'ENTITY_NOT_FOUND','找不到指定页面');
  if(page.vault)fail(409,'PAGE_ARCHIVED','请先取消文档归档再阅读');
  const typed=resolveTypedPage(project,page);if(typed?.kind!=='spreadsheet')fail(400,'INVALID_TARGET','页面不是电子表格页面');return typed.resource.workbook;
 }
 return resolveResourceBlock(project,selectedBlock(project,body,key==='plot'?'plot':'spreadsheet'))[key];
}
export function createRichContentAPI({bodyJSON,json}){
 let parsing=0;
 return async(request,response,url,project)=>{
  const suffix=url.pathname.slice(url.pathname.indexOf(project.id)+project.id.length);
  if(!['/spreadsheets/parse','/spreadsheets/export','/spreadsheets/evaluate','/plots/evaluate'].includes(suffix))return false;
  if(request.method!=='POST')fail(405,'METHOD_NOT_ALLOWED','请使用 POST');
  const envelope=result=>({projectId:project.id,revision:project.revision,...result});
  if(suffix==='/spreadsheets/parse'){
   if(parsing)fail(429,'PARSER_BUSY','已有表格正在解析，请稍后重试');const name=url.searchParams.get('filename');if(!name||name.length>255)fail(400,'INVALID_FILENAME','请提供 filename');
   if(Number(request.headers['content-length'])>SPREADSHEET_LIMITS.importBytes)fail(413,'FILE_TOO_LARGE','表格文件不能超过 10 MiB');
   if(request.headers['content-encoding']&&request.headers['content-encoding']!=='identity')fail(415,'UNSUPPORTED_ENCODING','不支持压缩 HTTP 请求体');
   parsing++;try{const chunks=[];let size=0;for await(const chunk of request.iterator({destroyOnReturn:false})){size+=chunk.length;if(size>SPREADSHEET_LIMITS.importBytes)fail(413,'FILE_TOO_LARGE','表格文件不能超过 10 MiB');chunks.push(chunk);}let parsed;try{parsed=await importSpreadsheet(new Uint8Array(Buffer.concat(chunks)),{name});}catch(error){if(error.code==='ERR_MODULE_NOT_FOUND')throw error;fail(400,'INVALID_SPREADSHEET',error.message||'表格文件无法解析');}json(response,200,envelope(parsed));}finally{parsing--;}return true;
  }
  const body=await bodyJSON(request);
  if(suffix==='/plots/evaluate'){
   keys(body,['pageId','blockId','resourceId','plot','parameters']);let plot=normalize(normalizePlot,model(project,body,'plot'),'INVALID_PLOT');
   if(body.parameters!==undefined){if(!body.parameters||typeof body.parameters!=='object'||Array.isArray(body.parameters))fail(400,'INVALID_PARAMETERS','parameters 必须为参数名与数值的对象');for(const [name,value] of Object.entries(body.parameters)){const parameter=plot.parameters.find(p=>p.name===name);if(!parameter)fail(400,'UNKNOWN_PARAMETER','参数不存在：'+name);parameter.value=value;}plot=normalize(normalizePlot,plot,'INVALID_PLOT');}
   json(response,200,envelope({result:evaluatePlot(plot),persisted:false}));return true;
  }
  keys(body,suffix.endsWith('/export')?['pageId','blockId','resourceId','workbook','format','sheetId']:['pageId','blockId','resourceId','workbook','sheetId','cells']);
  const workbook=normalize(normalizeWorkbook,model(project,body,'workbook'),'INVALID_WORKBOOK');
  if(body.sheetId!==undefined&&(typeof body.sheetId!=='string'||!body.sheetId||body.sheetId.length>64))fail(400,'INVALID_SHEET','sheetId 必须为有效字符串');
  const sheet=workbook.sheets.find(s=>s.id===(body.sheetId||workbook.activeSheet));if(!sheet)fail(404,'SHEET_NOT_FOUND','工作表不存在');
  if(suffix.endsWith('/export')){if(!['xlsx','csv'].includes(body.format))fail(400,'INVALID_FORMAT','format 必须为 xlsx 或 csv');const result=await exportSpreadsheet(workbook,{format:body.format,sheetId:body.sheetId});response.writeHead(200,{'Content-Type':result.mime,'Content-Disposition':`attachment; filename="spreadsheet.${result.extension}"`,'Cache-Control':'private, no-store','X-WenShu-Revision':String(project.revision),'X-WenShu-Export-Warnings':String(result.warnings.length)});response.end(result.bytes);return true;}
  const all=Object.keys(sheet.cells),cells=Object.hasOwn(body,'cells')?body.cells:all.slice(0,500);
  if(!Array.isArray(cells)||cells.length>500||cells.some(c=>{const point=typeof c==='string'&&parseCellAddress(c);return !point||c!==cellAddress(point.row,point.column)||point.row>=sheet.rowCount||point.column>=sheet.columnCount;}))fail(400,'INVALID_CELLS','每次最多计算 500 个表内的 A1 格式单元格');
  const engine=createFormulaEngine(workbook);json(response,200,envelope({sheetId:sheet.id,persisted:false,truncated:body.cells===undefined&&all.length>500,cells:cells.map(address=>{const result=engine.getCell(sheet.id,address);return {address,...result,text:formatCellValue(sheet.cells[address],result)};})}));return true;
 };
}
