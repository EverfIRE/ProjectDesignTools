import { normalizeWorkbook, SPREADSHEET_LIMITS, cellAddress, columnName, parseCellAddress } from './spreadsheet.js';
import { synchronizeNativeCells, composedNativeStyle, canonicalStyle } from './spreadsheet-native.js';
function finishEdit(previous,next){
 const native=next.native;delete next.native;
 if(native){
  // The compatibility API has no full formula engine. Any value/formula change
  // invalidates calculated caches so previews cannot show a stale native result.
  const changed=next.sheets.some(sheet=>{const old=previous.sheets.find(item=>item.id===sheet.id);return !old||[...new Set([...Object.keys(old.cells),...Object.keys(sheet.cells)])].some(address=>{const a=old.cells[address],b=sheet.cells[address];return (a?.value??null)!==(b?.value??null)||a?.formula!==b?.formula;});});
  if(changed)for(const sheet of next.sheets)for(const cell of Object.values(sheet.cells))if(cell.formula)delete cell.cachedValue;
 }
 const canonical=normalizeWorkbook(next);return normalizeWorkbook(native?synchronizeNativeCells(previous,canonical):canonical);
}
function requireLegacyStructure(workbook){if(workbook.native)throw new Error('高级工作簿的行列和工作表结构请通过高级表格编辑器修改，以保留筛选、验证与格式规则。');}
export const cloneWorkbook = workbook => structuredClone(workbook);
export function selectionRect(a,b=a){return {startRow:Math.min(a.row,b.row),endRow:Math.max(a.row,b.row),startColumn:Math.min(a.column,b.column),endColumn:Math.max(a.column,b.column)};}
export function selectedAddresses(rect){const out=[];for(let r=rect.startRow;r<=rect.endRow;r++)for(let c=rect.startColumn;c<=rect.endColumn;c++)out.push(cellAddress(r,c));return out;}
export function inputCell(input,previous={}){
 const text=String(input);const cell={value:null};if(previous.style)cell.style={...previous.style};if(previous.numberFormat)cell.numberFormat=previous.numberFormat;
 if(text==='')return cell;
 if(text.startsWith("'")){cell.value=text.slice(1);return cell;}
 if(text.startsWith('=')){cell.formula=text;if(previous.formula===text&&Object.hasOwn(previous,'cachedValue'))cell.cachedValue=previous.cachedValue;return cell;}
 if(cell.numberFormat==='@'){cell.value=text;return cell;}
 if(/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(text.trim())&&Number.isFinite(Number(text))){cell.value=Number(text);return cell;}
 if(/^[+-]?(?:\d+\.?\d*|\.\d+)%$/.test(text.trim())){cell.value=Number(text.trim().slice(0,-1))/100;cell.numberFormat='0.00%';return cell;}
 if(/^(TRUE|FALSE)$/i.test(text.trim())){cell.value=text.trim().toUpperCase()==='TRUE';return cell;}
 cell.value=text;return cell;
}
export function rawCellInput(cell){if(cell?.formula)return cell.formula;if(cell?.value===null||cell?.value===undefined)return '';const text=String(cell.value);if(typeof cell.value==='string'){const parsed=inputCell(text,cell);if(parsed.formula||parsed.value!==cell.value)return `'${text}`;}return text;}
function getSheet(workbook,id){const sheet=workbook.sheets.find(s=>s.id===id);if(!sheet)throw new Error('工作表不存在');return sheet;}
function effectiveInputCell(workbook,sheet,address,point){
 const existing=sheet.cells[address];if(existing||!workbook.native)return existing;
 const snapshot=workbook.native.snapshot,nativeSheet=snapshot.sheets[sheet.id];
 const native=composedNativeStyle(snapshot,nativeSheet,point.row,point.column,nativeSheet.cellData?.[point.row]?.[point.column]?.s);
 const style=canonicalStyle(native),cell={value:null};if(Object.keys(style).length)cell.style=style;if(native.n?.pattern)cell.numberFormat=native.n.pattern;
 return cell;
}
export function setCellInputs(workbook,sheetId,entries){const next=cloneWorkbook(workbook),sheet=getSheet(next,sheetId);for(const [address,input] of entries){const point=parseCellAddress(address);if(!point||point.row>=SPREADSHEET_LIMITS.rows||point.column>=SPREADSHEET_LIMITS.columns)throw new Error('粘贴范围超出 5000 行或 100 列');sheet.rowCount=Math.max(sheet.rowCount,point.row+1);sheet.columnCount=Math.max(sheet.columnCount,point.column+1);const cell=inputCell(input,effectiveInputCell(next,sheet,address,point));if(cell.value===null&&!cell.formula&&!cell.style&&!cell.numberFormat)delete sheet.cells[address];else sheet.cells[address]=cell;}return finishEdit(workbook,next);}
export function clearCells(workbook,sheetId,rect,{formats=false}={}){const next=cloneWorkbook(workbook),sheet=getSheet(next,sheetId);for(const address of selectedAddresses(rect)){if(formats)delete sheet.cells[address];else {const cell=sheet.cells[address];if(cell){delete cell.formula;delete cell.cachedValue;cell.value=null;if(!cell.style&&!cell.numberFormat)delete sheet.cells[address];}}}return finishEdit(workbook,next);}
export function formatCells(workbook,sheetId,rect,patch){const next=cloneWorkbook(workbook),sheet=getSheet(next,sheetId);for(const address of selectedAddresses(rect)){const old=sheet.cells[address]||{value:null};const cell={...old};if(Object.hasOwn(patch,'numberFormat')){if(patch.numberFormat)cell.numberFormat=patch.numberFormat;else delete cell.numberFormat;}const style={...cell.style};for(const [key,value] of Object.entries(patch))if(key!=='numberFormat'){if(value===null||value===false)delete style[key];else style[key]=value;}if(Object.keys(style).length)cell.style=style;else delete cell.style;sheet.cells[address]=cell;}return finishEdit(workbook,next);}
export function mergeCells(workbook,sheetId,rect){const next=cloneWorkbook(workbook),sheet=getSheet(next,sheetId);if(rect.startRow===rect.endRow&&rect.startColumn===rect.endColumn)return next;
 for(const address of selectedAddresses(rect)){if(address===cellAddress(rect.startRow,rect.startColumn))continue;const c=sheet.cells[address];if(c&&(c.formula||c.value!==null&&c.value!==''))throw new Error('合并范围内有多个非空单元格，请先移动内容，避免丢失数据');}
 sheet.merges=sheet.merges.filter(m=>!(m.startRow>=rect.startRow&&m.endRow<=rect.endRow&&m.startColumn>=rect.startColumn&&m.endColumn<=rect.endColumn));sheet.merges.push({...rect});return finishEdit(workbook,next);}
export function unmergeCells(workbook,sheetId,rect){const next=cloneWorkbook(workbook),sheet=getSheet(next,sheetId);sheet.merges=sheet.merges.filter(m=>m.startRow>rect.endRow||m.endRow<rect.startRow||m.startColumn>rect.endColumn||m.endColumn<rect.startColumn);return finishEdit(workbook,next);}

export function parseTsv(source){
 if(new TextEncoder().encode(source).byteLength>SPREADSHEET_LIMITS.bytes)throw new Error('粘贴内容超过 1.5 MiB');
 const rows=[],row=[];let text='',quote=false,start=true;
 const cell=()=>{row.push(text);text='';start=true;if(row.length>SPREADSHEET_LIMITS.columns)throw new Error('粘贴列数超过 100');};
 const end=()=>{cell();rows.push(row.splice(0));if(rows.length>SPREADSHEET_LIMITS.rows)throw new Error('粘贴行数超过 5000');};
 for(let i=0;i<source.length;i++){const ch=source[i];if(quote){if(ch==='"'&&source[i+1]==='"'){text+='"';i++;}else if(ch==='"')quote=false;else text+=ch;}else if(ch==='"'&&start){quote=true;start=false;}else if(ch==='\t'){cell();}else if(ch==='\r'||ch==='\n'){if(ch==='\r'&&source[i+1]==='\n')i++;end();}else{text+=ch;start=false;}}
 if(quote)throw new Error('粘贴文本的引号未闭合');if(text||row.length||!rows.length)end();return rows;
}
export function serializeTsv(rows){return rows.map(row=>row.map(value=>{const v=String(value??'');return /[\t\r\n"]/.test(v)?`"${v.replace(/"/g,'""')}"`:v;}).join('\t')).join('\n');}
export function pasteCells(workbook,sheetId,rect,rows){const entries=[];const fill=rows.length===1&&rows[0].length===1;for(let r=0;r<(fill?rect.endRow-rect.startRow+1:rows.length);r++)for(let c=0;c<(fill?rect.endColumn-rect.startColumn+1:rows[r].length);c++)entries.push([cellAddress(rect.startRow+r,rect.startColumn+c),fill?rows[0][0]:rows[r][c]]);return setCellInputs(workbook,sheetId,entries);}

/** Rewrite A1 references outside Excel string literals; references remain text, never code. */
const refs=/(?<![\p{L}\p{N}_.])(?:(('(?:[^']|'')+'|[\p{L}_][\p{L}\p{N}_.]*)!)?)(\$?[A-Za-z]{1,3}\$?[1-9]\d*)(?::(\$?[A-Za-z]{1,3}\$?[1-9]\d*))?(?![\p{L}\p{N}_]|\s*\()/gu;
export function transformFormulaReferences(formula,transform){return formula.split(/("(?:[^"]|"")*")/g).map((part,i)=>i%2?part:part.replace(refs,(all,prefix,sheetName,a,b)=>transform({all,prefix:prefix||'',sheetName:sheetName?sheetName.startsWith("'")?sheetName.slice(1,-1).replace(/''/g,"'"):sheetName:null,a,b})??all)).join('');}
function addressAt(original,point){const bits=/^(\$?)[A-Za-z]+(\$?)\d+$/.exec(original);return `${bits[1]}${columnName(point.column)}${bits[2]}${point.row+1}`;}
export function offsetFormula(formula,rowOffset,columnOffset){return transformFormulaReferences(formula,({prefix,a,b})=>{const offset=ref=>{const p=parseCellAddress(ref),m=/^(\$?)[A-Za-z]+(\$?)\d+$/.exec(ref);if(!m[1])p.column+=columnOffset;if(!m[2])p.row+=rowOffset;return p.row<0||p.column<0?'#REF!':addressAt(ref,p);};return prefix+offset(a)+(b?':'+offset(b):'');});}
export function changeSheetAxis(workbook,sheetId,axis,index,count,remove=false){
 requireLegacyStructure(workbook);
 const next=cloneWorkbook(workbook),sheet=getSheet(next,sheetId);if(!['row','column'].includes(axis))throw new Error('不支持的操作');const sizeKey=axis==='row'?'rowCount':'columnCount',mapKey=axis==='row'?'rowHeights':'columnWidths',max=axis==='row'?SPREADSHEET_LIMITS.rows:SPREADSHEET_LIMITS.columns;
 if(!Number.isInteger(index)||index<0||index>(remove?sheet[sizeKey]-1:sheet[sizeKey])||!Number.isInteger(count)||count<1)throw new Error('行列范围无效');
 if(remove&&index+count>sheet[sizeKey])throw new Error('删除范围超出表格');if(sheet[sizeKey]+(remove?-count:count)<1)throw new Error('至少保留一行和一列');if(sheet[sizeKey]+(remove?-count:count)>max)throw new Error(`最多支持 ${max} ${axis==='row'?'行':'列'}`);
 const shift=n=>remove?(n<index?n:n<index+count?null:n-count):(n<index?n:n+count);
 const cells={};for(const [a,cell] of Object.entries(sheet.cells)){const p=parseCellAddress(a),n=shift(p[axis]);if(n===null)continue;p[axis]=n;cells[cellAddress(p.row,p.column)]=cell;}sheet.cells=cells;
 sheet[mapKey]=Object.fromEntries(Object.entries(sheet[mapKey]).map(([n,v])=>[shift(Number(n)),v]).filter(([n])=>n!==null));
 function interval(start,end){if(!remove)return [start<index?start:start+count,end<index?end:end+count];if(end<index)return[start,end];if(start>=index+count)return[start-count,end-count];const s=start<index?start:index,e=end>=index+count?end-count:index-1;return s<=e?[s,e]:null;}
 const startKey=axis==='row'?'startRow':'startColumn',endKey=axis==='row'?'endRow':'endColumn';sheet.merges=sheet.merges.flatMap(m=>{const q=interval(m[startKey],m[endKey]);if(!q)return[];const out={...m,[startKey]:q[0],[endKey]:q[1]};return out.startRow===out.endRow&&out.startColumn===out.endColumn?[]:[out];});sheet[sizeKey]+=remove?-count:count;
 for(const current of next.sheets)for(const cell of Object.values(current.cells))if(cell.formula){cell.formula=transformFormulaReferences(cell.formula,({all,prefix,sheetName,a,b})=>{if(sheetName?sheetName.toLowerCase()!==sheet.name.toLowerCase():current.id!==sheetId)return all;const pa=parseCellAddress(a);if(b){const pb=parseCellAddress(b),q=interval(Math.min(pa[axis],pb[axis]),Math.max(pa[axis],pb[axis]));if(!q)return'#REF!';const reverse=pa[axis]>pb[axis];pa[axis]=q[reverse?1:0];pb[axis]=q[reverse?0:1];return prefix+addressAt(a,pa)+':'+addressAt(b,pb);}const n=shift(pa[axis]);if(n===null)return'#REF!';pa[axis]=n;return prefix+addressAt(a,pa);});delete cell.cachedValue;}
 return finishEdit(workbook,next);
}
export function addSheet(workbook,name){requireLegacyStructure(workbook);const next=cloneWorkbook(workbook);if(next.sheets.length>=SPREADSHEET_LIMITS.sheets)throw new Error('最多支持 20 个工作表');let n=1;while(next.sheets.some(s=>s.name===`工作表${n}`))n++;let id=`sheet${n}`;while(next.sheets.some(s=>s.id===id))id+='x';next.sheets.push({id,name:name===undefined?`工作表${n}`:String(name).trim(),rowCount:60,columnCount:20,cells:{},merges:[],columnWidths:{},rowHeights:{}});next.activeSheet=id;return finishEdit(workbook,next);}
export function renameSheet(workbook,sheetId,name){requireLegacyStructure(workbook);const next=cloneWorkbook(workbook),sheet=getSheet(next,sheetId),previous=sheet.name;sheet.name=String(name).trim();if(sheet.name===previous)return finishEdit(workbook,next);for(const s of next.sheets)for(const c of Object.values(s.cells))if(c.formula)c.formula=transformFormulaReferences(c.formula,({all,sheetName,a,b})=>sheetName?.toLowerCase()===previous.toLowerCase()?`'${sheet.name.replace(/'/g,"''")}'!${a}${b?':'+b:''}`:all);return finishEdit(workbook,next);}
export function deleteSheet(workbook,sheetId){requireLegacyStructure(workbook);if(workbook.sheets.length===1)throw new Error('至少保留一个工作表');const next=cloneWorkbook(workbook),old=getSheet(next,sheetId);next.sheets=next.sheets.filter(s=>s.id!==sheetId);for(const s of next.sheets)for(const c of Object.values(s.cells))if(c.formula)c.formula=transformFormulaReferences(c.formula,({all,sheetName})=>sheetName?.toLowerCase()===old.name.toLowerCase()?'#REF!':all);if(next.activeSheet===sheetId)next.activeSheet=next.sheets[0].id;return finishEdit(workbook,next);}
export function resizeDimension(workbook,sheetId,axis,index,size){const next=cloneWorkbook(workbook),sheet=getSheet(next,sheetId);sheet[axis==='row'?'rowHeights':'columnWidths'][index]=size;return finishEdit(workbook,next);}
