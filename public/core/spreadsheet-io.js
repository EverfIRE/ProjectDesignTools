import { normalizeWorkbook, SPREADSHEET_LIMITS, cellAddress, parseCellAddress, spreadsheetAttachmentLimit } from './spreadsheet.js';
import { createFormulaEngine, formatCellValue, getSpreadsheetPreviewResults } from './spreadsheet-formula.js';
import { isZip, readZipEntries, writeZipEntries, zipText, putZipText } from './spreadsheet-archive.js';
import { verifyProjectAssetBlob, XLTX_ASSET_MIME, XLSM_ASSET_MIME, XLTM_ASSET_MIME } from './project-asset-types.js';
const workbookPreviewVariants = Object.freeze({ xltx:XLTX_ASSET_MIME, xlsm:XLSM_ASSET_MIME, xltm:XLTM_ASSET_MIME });
let libraryPromise;
async function library(){
 if(!libraryPromise)libraryPromise=Promise.all([import('../vendor/spreadsheet/xlsx.mjs'),import('../vendor/spreadsheet/cpexcel.full.mjs')]).then(([xlsx,cp])=>{xlsx.set_cptable(cp);if(xlsx.version!=='0.20.3')throw new Error('表格组件版本不匹配');return xlsx;});
 return libraryPromise;
}
const xmlEscape=text=>String(text).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
function encodeOriginal(bytes){let binary='';for(let offset=0;offset<bytes.length;offset+=32768)binary+=String.fromCharCode(...bytes.subarray(offset,offset+32768));return btoa(binary);}
function retainOriginal(workbook,bytes,name,warnings){
 const sourceName=String(name).split(/[\\/]/).at(-1).slice(0,256)||'workbook.xlsx';
 const budget=new TextEncoder().encode(JSON.stringify(workbook)).byteLength+Math.ceil(bytes.length/3)*4+new TextEncoder().encode(JSON.stringify(sourceName)).byteLength+100;
 if(budget>SPREADSHEET_LIMITS.bytes){warnings.push('原文件与单元格数据合计超过 1.5 MiB，未内嵌原文件；请另行保留导入来源文件。');return workbook;}
 return normalizeWorkbook({...workbook,sourceFile:{name:sourceName,encoding:'base64',data:encodeOriginal(bytes)}});
}
function importWorkbookJSON(bytes){
 let envelope;
 try{envelope=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{throw new Error('无法读取工作簿 JSON，请检查文件格式。');}
 if(!envelope||Array.isArray(envelope)||envelope.format!=='wenshu-workbook'||envelope.version!==1||!envelope.workbook||Object.keys(envelope).some(key=>!['format','version','workbook'].includes(key)))throw new Error('不是受支持的络简完整工作簿格式或版本。');
 return {workbook:normalizeWorkbook(envelope.workbook),warnings:[]};
}
const xmlDecode=text=>String(text||'').replace(/&(?:#(x[\da-f]+|\d+)|([a-z]+));/gi,(all,num,name)=>num?String.fromCodePoint(Math.min(0x10ffff,parseInt(num[0].toLowerCase()==='x'?num.slice(1):num,num[0].toLowerCase()==='x'?16:10))):({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"}[name]||all));
function attributes(text){const out=Object.create(null);for(const m of text.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g))out[m[1]]=xmlDecode(m[2]??m[3]);return out;}
const section=(xml,name)=>new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)<\\/${name}>`).exec(xml)?.[1]||'';
const elements=(xml,name)=>Array.from(xml.matchAll(new RegExp(`<${name}\\b([^>]*?)(?:\\/>|>([\\s\\S]*?)<\\/${name}>)`,'g')),m=>({attributes:attributes(m[1]),body:m[2]||''}));
const color=xml=>{const rgb=/<color\b[^>]*\brgb="([0-9a-fA-F]{6,8})"/.exec(xml)?.[1];return rgb?`#${rgb.slice(-6)}`:null;};
function sourceStyles(entries){
 const styles=zipText(entries,'xl/styles.xml');if(!styles)return[];
 const fonts=elements(section(styles,'fonts'),'font').map(({body})=>({bold:/<b(?:\s|\/>|>)/.test(body)&&!/<b\b[^>]*val="0"/.test(body),italic:/<i(?:\s|\/>|>)/.test(body)&&!/<i\b[^>]*val="0"/.test(body),underline:/<u(?:\s|\/>|>)/.test(body),textColor:color(body)}));
 const fills=elements(section(styles,'fills'),'fill').map(({body})=>{const rgb=/<fgColor\b[^>]*\brgb="([0-9a-fA-F]{6,8})"/.exec(body)?.[1];return /patternType="solid"/.test(body)&&rgb?`#${rgb.slice(-6)}`:null;});
 return elements(section(styles,'cellXfs'),'xf').map(({attributes:a,body})=>{const font=fonts[Number(a.fontId)]||{},style={};for(const key of ['bold','italic','underline','textColor'])if(font[key])style[key]=font[key];if(fills[Number(a.fillId)])style.fillColor=fills[Number(a.fillId)];const alignment=elements(body,'alignment')[0]?.attributes;if(['left','center','right'].includes(alignment?.horizontal))style.align=alignment.horizontal;if(alignment?.wrapText==='1')style.wrap=true;return style;});
}
function worksheetPaths(entries){
 const relationships=new Map(elements(zipText(entries,'xl/_rels/workbook.xml.rels'),'Relationship').filter(x=>x.attributes.TargetMode!=='External').map(x=>[x.attributes.Id,x.attributes.Target]));
 return elements(zipText(entries,'xl/workbook.xml'),'sheet').map(x=>{const target=relationships.get(x.attributes['r:id']);if(!target)return null;const parts=(target.startsWith('/')?target.slice(1):`xl/${target}`).split('/'),out=[];for(const p of parts){if(p==='..')out.pop();else if(p!=='.')out.push(p);}return out.join('/');});
}
function importStyles(sheet,xml,styles){for(const match of xml.matchAll(/<c\b([^>]*)>/g)){const a=attributes(match[1]),p=parseCellAddress(a.r);if(!p||p.row>=sheet.rowCount||p.column>=sheet.columnCount)continue;const style=styles[Number(a.s||0)];if(style&&Object.keys(style).length)sheet.cells[a.r]={...(sheet.cells[a.r]||{value:null}),style};}}
const isLegacyBlankCell = cell => cell.t === 'z' && cell.v == null && !cell.f;

function inferUsedRange(source, XLSX, legacyPreview) {
 const end = source['!ref'] ? XLSX.utils.decode_range(source['!ref']).e : { r: 0, c: 0 };
 const trimBlankColumns = legacyPreview && end.c >= SPREADSHEET_LIMITS.columns;
 if (trimBlankColumns) {
  // BIFF templates can declare the full column span for blank formatting.
  end.c = 0;
  for (const [address, cell] of Object.entries(source)) {
   if (address.startsWith('!') || isLegacyBlankCell(cell)) continue;
   end.c = Math.max(end.c, parseCellAddress(address)?.column ?? 0);
  }
  for (const merge of source['!merges'] || []) end.c = Math.max(end.c, merge.e.c);
 }
 if (end.r >= SPREADSHEET_LIMITS.rows || end.c >= SPREADSHEET_LIMITS.columns) {
  throw new Error('工作表超过 5000 行或 100 列，请先在 Excel/WPS 中拆分');
 }
 return { end, trimBlankColumns };
}
async function importBytes(bytes,name,preview=false){
 const extension=name.toLowerCase().split('.').pop();
 const limit = spreadsheetAttachmentLimit(preview ? extension : undefined);
 if (bytes.length > limit.bytes) throw Error(`${preview ? '预览附件' : '导入文件'}不能超过 ${limit.label}`);
 if(!bytes.length)throw new Error('文件为空');
 if(extension==='json')return importWorkbookJSON(bytes);
 const previewVariant = preview && Object.hasOwn(workbookPreviewVariants, extension) && workbookPreviewVariants[extension];
 if (!previewVariant && !['xlsx','xls','et','csv','tsv','txt','ods'].includes(extension)) throw new Error('请选择 Excel / WPS、CSV / TSV、ODS 或络简工作簿 JSON 文件');
 if (previewVariant && !await verifyProjectAssetBlob(new Blob([bytes]), previewVariant)) throw new Error(`文件内容不是有效的 ${extension.toUpperCase()} 工作簿`);
 if(preview&&extension==='xls'){
  const {legacyWorkbookStream}=await import('./project-asset-xls.js');
  const stream=legacyWorkbookStream(bytes);
  if(!stream)throw new Error('文件内容不是受支持的 XLS 工作簿');
  bytes=stream;
 }
 const warnings=[];let entries=null;if(isZip(bytes))entries=await readZipEntries(bytes,{maxArchiveBytes:limit.bytes});
 const ole=bytes.length>=8&&[0xD0,0xCF,0x11,0xE0,0xA1,0xB1,0x1A,0xE1].every((v,i)=>bytes[i]===v);
 const biff=bytes.length>=8&&bytes[0]===9&&[0,2,4,8].includes(bytes[1]);
 const prefix=new TextDecoder().decode(bytes.subarray(0,4096));
 const spreadsheetXml=/<(?:\w+:)?Workbook\b/.test(prefix)&&/urn:schemas-microsoft-com:office:spreadsheet/.test(prefix);
 if(extension==='xlsx'&&(!entries?.has('[Content_Types].xml')||!entries.has('xl/workbook.xml')))throw new Error('文件内容不是有效的 XLSX 工作簿');
 if(extension==='ods'&&(!entries?.has('content.xml')||!zipText(entries,'mimetype').includes('opendocument.spreadsheet')))throw new Error('文件内容不是有效的 ODS 工作簿');
 if(['xls','et'].includes(extension)&&!ole&&!biff&&!spreadsheetXml&&!entries?.has('xl/workbook.xml'))throw new Error('文件内容不是有效的 Excel / WPS 工作簿');
 const delimitedText=['csv','tsv','txt'].includes(extension);
 if(delimitedText&&!((bytes[0]===255&&bytes[1]===254)||(bytes[0]===254&&bytes[1]===255))&&bytes.includes(0))throw new Error('文本表格含有无效的二进制内容');
 let codepage;
 if (delimitedText) {
  try { new TextDecoder('utf-8',{fatal:true}).decode(bytes); codepage=65001; }
  catch { /* Preserve the library's default decoding for other encodings. */ }
 }
 const XLSX=await library();let parsed;
 try{parsed=XLSX.read(bytes,{type:'array',codepage,cellFormula:true,cellNF:true,cellStyles:true,cellHTML:false,bookVBA:false,bookDeps:false,dense:false,sheetRows:SPREADSHEET_LIMITS.rows+1,raw:extension==='csv'||extension==='tsv',WTF:false});}catch(e){throw new Error(`无法读取表格：${e.message}`);}
 if(parsed.SheetNames.length>SPREADSHEET_LIMITS.sheets)throw new Error('文件超过 20 个工作表，请拆分后导入');
 const date1904=!!parsed.Workbook?.WBProps?.date1904;
 let total=0;const styles=entries?sourceStyles(entries):[],paths=entries?worksheetPaths(entries):[];
 const sheets=parsed.SheetNames.map((name,index)=>{const source=parsed.Sheets[name],{end,trimBlankColumns}=inferUsedRange(source,XLSX,preview&&extension==='xls'),sheet={id:`sheet${index+1}`,name,rowCount:Math.max(30,end.r+1),columnCount:Math.max(10,end.c+1),cells:{},merges:[],columnWidths:{},rowHeights:{}};
  if(source['!fullref']){const full=XLSX.utils.decode_range(source['!fullref']);if(full.e.r>=SPREADSHEET_LIMITS.rows)throw new Error('工作表超过 5000 行，请拆分后导入');}
  for (const [address, c] of Object.entries(source)) {
   if (address[0] === '!') continue;
   const point = parseCellAddress(address);
   if (!point || point.row >= SPREADSHEET_LIMITS.rows) throw new Error('单元格超出范围');
   if (trimBlankColumns && point.column >= sheet.columnCount && isLegacyBlankCell(c)) continue;
   if (point.column >= SPREADSHEET_LIMITS.columns) throw new Error('单元格超出范围');
   if (++total > SPREADSHEET_LIMITS.cells) throw new Error('非空单元格超过 50000 个');
   let value = c.v ?? null;
   if (date1904 && typeof value === 'number' && c.z && XLSX.SSF.is_date(c.z)) value += 1462;
   if (value instanceof Date) value = XLSX.SSF.parse_date_code ? c.w || value.toISOString() : value.toISOString();
   if (c.t === 'e') value = c.w || '#ERROR!';
   if (!['string','number','boolean'].includes(typeof value) && value !== null) value = String(value);
   const cell = { value };
   if (c.f) {
    cell.formula = `=${c.f}`;
    cell.cachedValue = value;
    cell.value = null;
   }
   if (c.z && c.z !== 'General') cell.numberFormat = c.z;
   sheet.cells[address] = cell;
  }
  for(const merge of source['!merges']||[])sheet.merges.push({startRow:merge.s.r,startColumn:merge.s.c,endRow:merge.e.r,endColumn:merge.e.c});
  (source['!cols']||[]).forEach((c,i)=>{if(c&&i<sheet.columnCount){const width=c.wpx??(c.wch?c.wch*7:undefined);if(width)sheet.columnWidths[i]=Math.max(36,Math.min(600,Math.round(width)));}});
  (source['!rows']||[]).forEach((r,i)=>{if(r&&i<sheet.rowCount){const height=r.hpt?r.hpt*4/3:r.hpx;if(height)sheet.rowHeights[i]=Math.max(20,Math.min(400,Math.round(height)));}});
  if(entries&&paths[index])importStyles(sheet,zipText(entries,paths[index]),styles);return sheet;
 });
 if(!sheets.length)throw new Error('文件没有工作表');
 if(entries){const keys=Array.from(entries.keys());if(keys.some(k=>/\/(?:charts|pivotTables|pivotCache|drawings|externalLinks)\/|vbaProject|slicer/i.test(k)))warnings.push('图表、图片、透视表、宏和外部链接未导入；已保留可读取的单元格内容。');if(/<conditionalFormatting\b|<dataValidations\b|<autoFilter\b/.test(paths.map(p=>zipText(entries,p)).join('\n')))warnings.push('条件格式、数据验证和筛选设置未导入。');}
 if(entries)warnings.push('已保留基础格式；字体名称、字号、边框、冻结窗格、隐藏状态及其他高级格式未保留。');
 if(date1904)warnings.push('1904 日期值已转换为通用日期基准；复杂日期公式请在 Excel/WPS 中核对。');
 if(extension==='et')warnings.push('已读取 WPS 表格；原生 .et 导出不可用，请导出 .xlsx 后在 WPS 中打开。');
 if(['xls','et'].includes(extension))warnings.push('旧版表格的部分字体、边框和高级格式可能未保留，请核对导入结果。');
 const activeIndex=Number(entries?elements(zipText(entries,'xl/workbook.xml'),'workbookView')[0]?.attributes.activeTab:parsed.Workbook?.Views?.[0]?.activeTab)||0;
 if(preview){
  const visible=sheets.filter((sheet,index)=>!parsed.Workbook?.Sheets?.[index]?.Hidden && parsed.Sheets[sheet.name]?.['!type'] !== 'macro');
  if(!visible.length)throw new Error('工作簿没有可见的工作表');
  const activeSheet=visible.find(sheet=>sheet===sheets[activeIndex])?.id||visible[0].id;
  return normalizeWorkbook({version:1,activeSheet,sheets:visible});
 }
 const workbook=normalizeWorkbook({version:1,activeSheet:sheets[activeIndex]?.id||sheets[0].id,sheets}),engine=createFormulaEngine(workbook);let unknown=0;for(const sheet of workbook.sheets)for(const [a,c]of Object.entries(sheet.cells))if(c.formula&&engine.getCell(sheet.id,a).error)unknown++;
 if(unknown)warnings.push(`${unknown} 个公式无法重算或包含错误，单元格已标明状态；有缓存时显示原文件缓存值。`);
 return {workbook:retainOriginal(workbook,bytes,name,warnings),warnings};
}

async function styleXlsx(bytes,workbook){
 const entries=await readZipEntries(bytes,{maxBytes:SPREADSHEET_LIMITS.expandedBytes});let styles=zipText(entries,'xl/styles.xml');const paths=worksheetPaths(entries);
 const fonts=elements(section(styles,'fonts'),'font').map(({attributes:a,body})=>`<font>${body}</font>`),fills=elements(section(styles,'fills'),'fill').map(({body})=>`<fill>${body}</fill>`),xfs=elements(section(styles,'cellXfs'),'xf').map(({attributes:a,body})=>`<xf ${Object.entries(a).map(([k,v])=>`${k}="${xmlEscape(v)}"`).join(' ')}>${body}</xf>`);
 if (workbook.normalFont) {
  const { family, size, color } = workbook.normalFont;
  fonts[0] = `<font><sz val="${size}"/><color rgb="FF${color.slice(1)}"/><name val="${xmlEscape(family)}"/><charset val="134"/></font>`;
 }
 const originals=xfs.slice(),cache=new Map();
 const printBorders = new Map();
 for(const [i,sheet]of workbook.sheets.entries()){
  const path=paths[i];if(!path)continue;let xml=zipText(entries,path);
  xml=xml.replace(/<c\b([^>]*?)(\/?)>/g,(full,raw,self)=>{const a=attributes(raw),cell=sheet.cells[a.r];if(!cell?.style)return full;const base=Number(a.s||0),key=JSON.stringify([base,cell.style]);let styleId=cache.get(key);if(styleId===undefined){
    const style=cell.style,fontId=fonts.length,fillId=style.fillColor?fills.length:0;
    fonts.push(`<font><sz val="${style.fontSize ?? 11}"/><name val="${xmlEscape(style.fontName || 'Calibri')}"/>${style.bold?'<b/>':''}${style.italic?'<i/>':''}${style.underline?'<u/>':''}${style.strike?'<strike/>':''}${style.textColor?`<color rgb="FF${style.textColor.slice(1)}"/>`:''}</font>`);
    if(style.fillColor)fills.push(`<fill><patternFill patternType="solid"><fgColor rgb="FF${style.fillColor.slice(1)}"/><bgColor indexed="64"/></patternFill></fill>`);
    let borderId = printBorders.get(style.borderColor);
    if (style.borderColor && borderId === undefined) {
     const borders = section(styles, 'borders');
     borderId = elements(borders, 'border').length;
     printBorders.set(style.borderColor, borderId);
     const outline = ['left', 'right', 'top', 'bottom']
       .map(edge => `<${edge} style="thin"><color rgb="FF${style.borderColor.slice(1).toUpperCase()}"/></${edge}>`).join('');
     styles = styles.replace(/<borders\b[^>]*>[\s\S]*?<\/borders>/, `<borders count="${borderId + 1}">${borders}<border>${outline}<diagonal/></border></borders>`);
    }
    const baseAttrs=attributes(/^<xf\b([^>]*)>/.exec(originals[base]||originals[0])?.[1]||'');const xf={numFmtId:baseAttrs.numFmtId||'0',fontId:String(fontId),fillId:String(fillId),borderId:String(borderId ?? 0),xfId:'0',applyFont:'1',applyFill:'1',applyAlignment:'1',...(borderId === undefined ? {} : { applyBorder:'1' })};
    const alignment=`<alignment${style.align?` horizontal="${style.align}"`:''}${style.wrap?' wrapText="1"':''} vertical="${style.vertical ?? 'center'}"/>`;styleId=xfs.length;xfs.push(`<xf ${Object.entries(xf).map(([k,v])=>`${k}="${v}"`).join(' ')}>${alignment}</xf>`);cache.set(key,styleId);
   }const cleaned=raw.replace(/\s+s="[^"]*"/g,'');return `<c${cleaned} s="${styleId}"${self}>`;});
  if (sheet.print) xml = setXlsxPrintOptions(xml, sheet.print);
  putZipText(entries,path,xml);
 }
 for(const [name,items]of [['fonts',fonts],['fills',fills],['cellXfs',xfs]])styles=styles.replace(new RegExp(`<${name}\\b[^>]*>[\\s\\S]*?<\\/${name}>`),`<${name} count="${items.length}">${items.join('')}</${name}>`);
 putZipText(entries,'xl/styles.xml',styles);
 const activeIndex=Math.max(0,workbook.sheets.findIndex(s=>s.id===workbook.activeSheet));
 let bookXml=zipText(entries,'xl/workbook.xml').replace(/<bookViews\b[^>]*>[\s\S]*?<\/bookViews>/g,'').replace(/<calcPr\b[^>]*(?:\/>|>[\s\S]*?<\/calcPr>)/g,'');
 bookXml=bookXml.replace(/<sheets\b/,`<bookViews><workbookView activeTab="${activeIndex}" firstSheet="0"/></bookViews><sheets`).replace('</workbook>','<calcPr calcMode="auto" fullCalcOnLoad="1"/></workbook>');
 putZipText(entries,'xl/workbook.xml',bookXml);return writeZipEntries(entries);
}
// Spill outputs can be absent from the saved cell map, or occupy a style-only
// saved cell. Exchange files include them without adding them to the workbook.
function exchangeCellAddresses(sheet,previewResults){
 const addresses=new Set(Object.keys(sheet.cells));
 for(const address of Object.keys(previewResults?.[sheet.id]||{})){
  const point=parseCellAddress(address);
  if(point&&address===cellAddress(point.row,point.column)&&point.row<sheet.rowCount&&point.column<sheet.columnCount)addresses.add(address);
 }
 return addresses;
}
// Error values supported by the pinned SheetJS XLSX writer. Other error strings
// remain visible text; they are never silently changed to a blank or a number.
const xlsxErrorCodes={'#NULL!':0,'#DIV/0!':7,'#VALUE!':15,'#REF!':23,'#NAME?':29,'#NUM!':36,'#N/A':42,'#GETTING_DATA':43};
const xlsxMimeType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function writeXlsx(XLSX, workbook) {
  return new Uint8Array(XLSX.write(workbook, { type: 'array', bookType: 'xlsx', compression: true, cellStyles: true, bookSST: false }));
}

function setXlsxPrintOptions(xml, { margins, orientation, horizontalCenter, breaks, scale }) {
  const marginAttributes = ['left', 'right', 'top', 'bottom'].map(edge => `${edge}="${margins[edge] / 25.4}"`).join(' ');
  const printOptions = horizontalCenter ? '<printOptions horizontalCentered="1"/>' : '';
  const fitToPage = !breaks.length;
  const scaling = fitToPage ? 'fitToWidth="1" fitToHeight="0"' : `scale="${scale}"`;
  const setup = `<pageMargins ${marginAttributes} header="0" footer="0"/><pageSetup paperSize="9" orientation="${orientation}" ${scaling}/>`;
  const sizes = breaks.map(row => `<brk id="${row}" min="0" max="16383" man="1"/>`).join('');
  const pagination = sizes ? `<rowBreaks count="${breaks.length}" manualBreakCount="${breaks.length}">${sizes}</rowBreaks>` : '';
  if (fitToPage) xml = xml.replace(/<worksheet\b[^>]*>/, '$&<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>');
  return xml.replace(/<pageMargins\b[^>]*\/>/g, '').replace(/<ignoredErrors\b|<\/worksheet>/, tag => printOptions + setup + pagination + tag);
}

function appendPrintSheet(XLSX, book, name, { rows, widths, ...print }) {
  const styles = {};
  const digitWidth = 8; // Calibri 12 and Microsoft YaHei 10 both use eight pixels at 96 DPI.
  const worksheet = {
    '!ref': `A1:${cellAddress(rows.length - 1, widths.length - 1)}`,
    '!cols': widths.map(wpx => ({ width:Math.floor(wpx * 256 / digitWidth) / 256 })),
    '!rows': rows.map(({ height }) => ({ hpt: Math.max(1, Math.min(409, height * 0.75)) })),
    '!merges': [],
  };
  for (const [row, { cells }] of rows.entries()) {
    for (const { column, columnSpan, rowSpan, value, style, textFormat } of cells) {
      if (value.length > SPREADSHEET_LIMITS.text) {
        throw Error(`打印预览第 ${row + 1} 行包含超过 Excel 单元格长度上限的文本`);
      }
      const address = cellAddress(row, column);
      worksheet[address] = { t: 's', v: value, ...(textFormat ? { z:'@' } : {}) };
      styles[address] = { style };
      if (rowSpan > 1 || columnSpan > 1) worksheet['!merges'].push({
        s: { r: row, c: column }, e: { r: row + rowSpan - 1, c: column + columnSpan - 1 },
      });
    }
  }
  XLSX.utils.book_append_sheet(book, worksheet, name);
  return { id: name, cells: styles, print };
}

async function exportPrintXlsx({ templateSheet, normalFont, ...resultSheet }) {
  const XLSX = await library();
  const book = XLSX.utils.book_new();
  const sheets = [];
  if (templateSheet) sheets.push(appendPrintSheet(XLSX, book, 'template', templateSheet));
  const result = appendPrintSheet(XLSX, book, '打印内容', resultSheet);
  sheets.push(result);
  const bytes = await styleXlsx(writeXlsx(XLSX, book), { activeSheet: result.id, sheets, normalFont });
  return { bytes, mime: xlsxMimeType, extension: 'xlsx' };
}

async function exportRowsXlsx(rows) {
  for (const [index, row] of rows.entries()) {
    if (row.some(value => typeof value === 'string' && value.length > SPREADSHEET_LIMITS.text)) {
      throw Error(`导出第 ${index + 1} 行包含超过 Excel 单元格长度上限的文本`);
    }
  }
  const XLSX = await library();
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), '当前视图');
  return { bytes: writeXlsx(XLSX, book), mime: xlsxMimeType, extension: 'xlsx' };
}

async function exportBytes(input,{format='xlsx',sheetId,previewResults}={}){
 const workbook=normalizeWorkbook(input),warnings=[];
 if(format==='json')return {bytes:new TextEncoder().encode(JSON.stringify({format:'wenshu-workbook',version:1,workbook})),mime:'application/json;charset=utf-8',extension:'wenshu-sheet.json',warnings};
 if(format==='original'){
  if(!workbook.sourceFile)throw new Error('此工作簿没有内嵌的导入原文件。');
  const source=workbook.sourceFile,binary=atob(source.data),bytes=Uint8Array.from(binary,char=>char.charCodeAt(0));
  return {bytes,mime:'application/octet-stream',extension:source.name.split('.').pop()||'bin',filename:source.name,warnings:['这是导入时的原文件，不包含后来在络简中的编辑。']};
 }
 if(!['xlsx','csv'].includes(format))throw new Error('支持 .xlsx、.csv、络简工作簿 JSON 或下载导入原文件；不支持原生 .et 导出');
 if(workbook.extensions)warnings.push('Excel / CSV 交换文件不包含自定义视图、智能字段和悬浮位置；请使用完整工作簿备份或工程 ZIP 保留这些配置。');
 if(workbook.native)warnings.push('此交换文件仅保留可转换的单元格数据与基础格式，原生高级格式、冻结和插件数据可能未保留。请使用“完整工作簿备份”或完整工程 ZIP 保存全部数据。');
 const XLSX=await library(),engine=createFormulaEngine(workbook,{previewResults});
 if(format==='csv'){
  const sheet=workbook.sheets.find(s=>s.id===(sheetId||workbook.activeSheet))||workbook.sheets[0];let lastRow=0,lastCol=0;for(const address of exchangeCellAddresses(sheet,previewResults)){const p=parseCellAddress(address);lastRow=Math.max(lastRow,p.row);lastCol=Math.max(lastCol,p.column);}const rows=[];let neutralized=0,unavailable=0;
  for(let r=0;r<=lastRow;r++){const row=[];for(let c=0;c<=lastCol;c++){const a=cellAddress(r,c),result=engine.getCell(sheet.id,a);if(result.error||['pending','unavailable'].includes(result.calculationState))unavailable++;let text=formatCellValue(sheet.cells[a],result);if(/^[\s\uFEFF]*[=+@-]/.test(text)&&typeof result.value!=='number'){text="'"+text;neutralized++;}row.push(text);}rows.push(row);}
  const csv='\uFEFF'+rows.map(row=>row.map(v=>/[",\r\n]/.test(v)?`"${v.replace(/"/g,'""')}"`:v).join(',')).join('\r\n');if(neutralized)warnings.push(`${neutralized} 个可能被 Excel 当作公式的文本已添加前置单引号。`);if(unavailable)warnings.push(`${unavailable} 个单元格无法得到有效计算结果，CSV 中可能显示错误或空值；请检查原工作簿。`);warnings.push('CSV 仅导出当前工作表的显示值，不包含公式、格式和其他工作表。');return {bytes:new TextEncoder().encode(csv),mime:'text/csv;charset=utf-8',extension:'csv',warnings};
 }
 if(format!=='xlsx')throw new Error('仅支持 .xlsx 或 .csv 导出；不支持原生 .et 导出');
 const output=XLSX.utils.book_new();let unrecalculated=0;
 for(const sheet of workbook.sheets){const ws={};let lastRow=0,lastColumn=0;
  for(const address of exchangeCellAddresses(sheet,previewResults)){const cell=sheet.cells[address]||{},p=parseCellAddress(address);lastRow=Math.max(lastRow,p.row);lastColumn=Math.max(lastColumn,p.column);const result=engine.getCell(sheet.id,address),hasCached=Object.hasOwn(result,'cached');const value=result.error?(hasCached?result.cached:result.error):(result.value??null);const rec={t:typeof value==='number'?'n':typeof value==='boolean'?'b':value===null?'z':'s',v:value};if(result.error&&!hasCached&&Object.hasOwn(xlsxErrorCodes,result.error)){rec.t='e';rec.v=xlsxErrorCodes[result.error];}if(cell.formula)rec.f=cell.formula.slice(1);if(result.error||['pending','unavailable'].includes(result.calculationState))unrecalculated++;if(cell.numberFormat)rec.z=cell.numberFormat;ws[address]=rec;
  }
  for(const m of sheet.merges){lastRow=Math.max(lastRow,m.endRow);lastColumn=Math.max(lastColumn,m.endColumn);}
  ws['!ref']=`A1:${cellAddress(lastRow,lastColumn)}`;ws['!merges']=sheet.merges.map(m=>({s:{r:m.startRow,c:m.startColumn},e:{r:m.endRow,c:m.endColumn}}));ws['!cols']=Array.from({length:sheet.columnCount},(_,i)=>({wpx:sheet.columnWidths[i]||112}));ws['!rows']=Array.from({length:lastRow+1},(_,i)=>({hpt:(sheet.rowHeights[i]||28)*3/4}));XLSX.utils.book_append_sheet(output,ws,sheet.name);
 }
 output.Workbook={...(output.Workbook||{}),Views:[{activeTab:workbook.sheets.findIndex(s=>s.id===workbook.activeSheet)}],CalcPr:{calcMode:'auto',fullCalcOnLoad:true}};
 const bytes=await styleXlsx(writeXlsx(XLSX,output),workbook);
 if(unrecalculated)warnings.push(`${unrecalculated} 个公式保留原公式及可用缓存，请在 Excel/WPS 中重新计算。`);
 return {bytes,mime:xlsxMimeType,extension:'xlsx',warnings};
}
function readCsvField(text, start, separator) {
  if (text[start] !== '"') {
    let end = start;
    while (end < text.length && text[end] !== separator && text[end] !== '\r' && text[end] !== '\n') end++;
    return { value: text.slice(start, end), end };
  }
  let end = text.indexOf('"', start + 1);
  while (end !== -1 && text[end + 1] === '"') end = text.indexOf('"', end + 2);
  if (end < 0 || end + 1 < text.length && ![separator, '\r', '\n'].includes(text[end + 1])) {
    throw Error('CSV 字段的引号格式无效');
  }
  return { value: text.slice(start + 1, end).replaceAll('""', '"'), end: end + 1 };
}

async function previewCsv(bytes) {
  if (!bytes.length || bytes.length > SPREADSHEET_LIMITS.importBytes) throw Error('CSV 预览需要不超过 10 MiB 的非空文件');
  const { decodeProjectAssetText } = await import('./project-asset-validation.js');
  const text = decodeProjectAssetText(bytes);
  const directive = /^sep=([,;\t])(?:\r\n|\r|\n)/iu.exec(text);
  const separator = directive?.[1] ?? ',';
  const cells = {};
  let offset = directive?.[0].length ?? 0;
  let row = 0, column = 0, columnCount = 1, populated = 0;
  for (;;) {
    if (row >= SPREADSHEET_LIMITS.rows || column >= SPREADSHEET_LIMITS.columns) {
      throw Error(`CSV 预览最多支持 ${SPREADSHEET_LIMITS.rows} 行、${SPREADSHEET_LIMITS.columns} 列`);
    }
    const { value, end } = readCsvField(text, offset, separator);
    if (value) {
      if (++populated > SPREADSHEET_LIMITS.cells) throw Error('CSV 预览的非空单元格超过 50000 个');
      cells[cellAddress(row, column)] = { value };
    }
    columnCount = Math.max(columnCount, column + 1);
    if (text[end] === separator) {
      column++;
      offset = end + 1;
      continue;
    }
    row++;
    offset = end + (text[end] === '\r' && text[end + 1] === '\n' ? 2 : 1);
    if (offset >= text.length) break;
    column = 0;
  }
  const id = 'sheet1';
  return normalizeWorkbook({ version: 1, activeSheet: id, sheets: [
    { id, name: 'CSV', rowCount: row, columnCount, cells },
  ] });
}

export async function executeSpreadsheetTask(task,payload){
 if(task==='preview-xlsx')return importBytes(new Uint8Array(payload.bytes),'workbook.xlsx',true);
 if(['preview-xltx','preview-xlsm','preview-xltm'].includes(task))return importBytes(new Uint8Array(payload.bytes),`workbook.${task.slice('preview-'.length)}`,true);
 if(task==='preview-xls')return importBytes(new Uint8Array(payload.bytes),'workbook.xls',true);
 if(task==='preview-csv')return previewCsv(new Uint8Array(payload.bytes));
 if(task==='import')return importBytes(new Uint8Array(payload.bytes),payload.name);
 if(task==='export')return exportBytes(payload.workbook,payload.options);
 if(task==='export-rows-xlsx')return exportRowsXlsx(payload.rows);
 if(task==='export-print-xlsx')return exportPrintXlsx(payload);
 throw new Error('未知表格操作');
}
async function task(taskName,payload,transfer=[],signal){
 signal?.throwIfAborted();
 if(typeof Worker==='undefined'){
  const result=await executeSpreadsheetTask(taskName,payload);
  signal?.throwIfAborted();
  return result;
 }
 return new Promise((resolve,reject)=>{
  const worker=new Worker(new URL('../spreadsheet-worker.js',import.meta.url),{type:'module'});
  const finish=()=>{
   clearTimeout(timeout);
   signal?.removeEventListener('abort',abort);
   worker.terminate();
  };
  const abort=()=>{finish();reject(signal.reason);};
  const timeout=setTimeout(()=>{finish();reject(new Error('表格处理超时，请拆分较大的工作簿后重试'));},20000);
  signal?.addEventListener('abort',abort,{once:true});
  worker.onmessage=event=>{finish();if(event.data.error)reject(new Error(event.data.error));else resolve(event.data.result);};
  worker.onerror=()=>{finish();reject(new Error('表格处理失败，请检查离线表格组件是否已安装'));};
  try{worker.postMessage({task:taskName,payload},transfer);}
  catch(error){finish();reject(error);}
 });
}
export async function parseAttachmentWorkbook(bytes,{format='xlsx',signal}={}){
 if(!['xlsx','xls','csv'].includes(format) && !Object.hasOwn(workbookPreviewVariants, format))throw new Error('不支持此工作簿附件格式');
 const data=Uint8Array.from(bytes);
 return task(`preview-${format}`,{bytes:data.buffer},[data.buffer],signal);
}
export async function importSpreadsheet(fileOrBytes,{name}={}){let bytes;if(fileOrBytes instanceof Uint8Array)bytes=Uint8Array.from(fileOrBytes);else if(fileOrBytes instanceof ArrayBuffer)bytes=new Uint8Array(fileOrBytes.slice(0));else {if(fileOrBytes.size>SPREADSHEET_LIMITS.importBytes)throw new Error('导入文件不能超过 10 MiB');bytes=new Uint8Array(await fileOrBytes.arrayBuffer());name=name||fileOrBytes.name;}return task('import',{bytes:bytes.buffer,name:name||'workbook.xlsx'},[bytes.buffer]);}
export async function exportSpreadsheet(workbook,options={}){const results=getSpreadsheetPreviewResults(workbook),exchange=['xlsx','csv'].includes(options.format||'xlsx');return task('export',{workbook:normalizeWorkbook(workbook),options:{...options,...(exchange&&results?{previewResults:results}:{})}});}
export function exportSpreadsheetRows(rows, { signal } = {}) { return task('export-rows-xlsx', { rows }, [], signal); }
export function exportPrintSpreadsheet(layout, { signal } = {}) { return task('export-print-xlsx', layout, [], signal); }
export async function downloadSpreadsheet(workbook,{name='电子表格',...options}={}){const result=await exportSpreadsheet(workbook,options);if(typeof document==='undefined')return result;const url=URL.createObjectURL(new Blob([result.bytes],{type:result.mime})),a=document.createElement('a');a.href=url;a.download=(result.filename||`${name}.${result.extension}`).replace(/[<>:"/\\|?*\u0000-\u001f]/g,'_');a.click();setTimeout(()=>URL.revokeObjectURL(url),10000);return result;}
