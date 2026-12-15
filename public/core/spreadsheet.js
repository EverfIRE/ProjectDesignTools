import { validateNativeEnvelope, projectNativeSnapshot, stableSpreadsheetJSON } from './spreadsheet-native.js';
import { normalizeSpreadsheetViews, normalizeFloatingViews, SPREADSHEET_VIEW_SCHEMA, FLOATING_VIEW_SCHEMA } from './spreadsheet-views.js';
import { normalizeSmartTables } from './smart-table.js';
import { SMART_TABLE_SCHEMA } from './smart-table-schema.js';
import { cellAddress, parseCellAddress } from './spreadsheet-address.js';
export { columnName, cellAddress, parseCellAddress } from './spreadsheet-address.js';
/** WenShu workbook v1: bounded, JSON-only, and safe to use in browser and server. */
export const SPREADSHEET_LIMITS = Object.freeze({ sheets:20, rows:5000, columns:100, cells:50000, bytes:1572864, text:32767, formula:2048, merges:1000, importBytes:10485760, expandedBytes:33554432 });
export function spreadsheetAttachmentLimit(format) {
  return format === 'xls' || format === 'xlsx'
    ? { bytes:12_000_000, label:'12 MB' }
    : { bytes:SPREADSHEET_LIMITS.importBytes, label:'10 MiB' };
}
export class SpreadsheetValidationError extends Error { constructor(message,path='workbook'){ super(`${path}: ${message}`);this.name='SpreadsheetValidationError';this.path=path; } }
const fail=(message,path)=>{throw new SpreadsheetValidationError(message,path);};
const own=(object,key)=>Object.prototype.hasOwnProperty.call(object,key);
const plain=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&(Object.getPrototypeOf(x)===Object.prototype||Object.getPrototypeOf(x)===null);
const forbidden=new Set(['__proto__','constructor','prototype']);
function record(x,path){if(!plain(x))fail('必须是对象',path);for(const k of Object.keys(x))if(forbidden.has(k))fail('不安全的字段',path);return x;}
function integer(v,min,max,path){if(!Number.isInteger(v)||v<min||v>max)fail(`必须是 ${min}–${max} 的整数`,path);return v;}
function string(v,max,path){if(typeof v!=='string'||v.length>max||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v))fail(`必须是长度不超过 ${max} 的文本`,path);return v;}
function scalar(v,path){if(v===null||typeof v==='boolean')return v;if(typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=1e308)return v;if(typeof v==='string')return string(v,SPREADSHEET_LIMITS.text,path);fail('仅支持文本、有限数字、布尔值或空值',path);}
export function createWorkbook(){return {version:1,activeSheet:'sheet1',sheets:[{id:'sheet1',name:'工作表1',rowCount:60,columnCount:20,cells:{},merges:[],columnWidths:{},rowHeights:{}}]};}
function dimensionMap(value,max,minSize,maxSize,path){const out={};if(value===undefined)return out;record(value,path);for(const [key,size] of Object.entries(value)){if(!/^(0|[1-9]\d*)$/.test(key)||Number(key)>=max)fail('行列索引越界',path);out[key]=integer(size,minSize,maxSize,`${path}.${key}`);}return out;}
function normalizeStyle(value,path){if(value===undefined)return undefined;record(value,path);const out={};for(const key of ['bold','italic','underline','wrap'])if(own(value,key)){if(typeof value[key]!=='boolean')fail('必须是布尔值',`${path}.${key}`);if(value[key])out[key]=true;}for(const key of ['textColor','fillColor'])if(own(value,key)){if(!/^#[\da-fA-F]{6}$/.test(value[key]))fail('必须是六位十六进制颜色',`${path}.${key}`);out[key]=value[key].toUpperCase();}if(own(value,'align')){if(!['left','center','right'].includes(value.align))fail('不支持的对齐方式',`${path}.align`);out.align=value.align;}return Object.keys(out).length?out:undefined;}
export function normalizeWorkbook(input){
 if(input===undefined||input===null)return createWorkbook();record(input,'workbook');if(input.version!==1)fail('不支持的版本','workbook.version');
 if(!Array.isArray(input.sheets)||input.sheets.length<1||input.sheets.length>SPREADSHEET_LIMITS.sheets)fail('工作表数量必须为 1–20','workbook.sheets');
 let populated=0;const ids=new Set(),names=new Set();
 const sheets=input.sheets.map((sheet,si)=>{const p=`workbook.sheets[${si}]`;record(sheet,p);const id=string(sheet.id,64,`${p}.id`);if(!/^[A-Za-z0-9_-]+$/.test(id)||ids.has(id))fail('标识必须唯一且仅含字母数字、下划线和短横线',`${p}.id`);ids.add(id);
 const name=string(sheet.name,31,`${p}.name`).trim();if(!name||/[\[\]:*?/\\]/.test(name)||names.has(name.toLowerCase()))fail('名称必须唯一，且不能包含 []:*?/\\',`${p}.name`);names.add(name.toLowerCase());
 const rowCount=integer(sheet.rowCount,1,SPREADSHEET_LIMITS.rows,`${p}.rowCount`),columnCount=integer(sheet.columnCount,1,SPREADSHEET_LIMITS.columns,`${p}.columnCount`);
 const cells={};record(sheet.cells,`${p}.cells`);for(const [address,raw] of Object.entries(sheet.cells)){if(++populated>SPREADSHEET_LIMITS.cells)fail('非空单元格超过 50000 个',`${p}.cells`);const point=parseCellAddress(address);if(!point||address!==cellAddress(point.row,point.column)||point.row>=rowCount||point.column>=columnCount)fail('单元格地址无效或超出表格范围',`${p}.cells.${address}`);record(raw,`${p}.cells.${address}`);const cell={value:own(raw,'value')?scalar(raw.value,`${p}.cells.${address}.value`):null};if(own(raw,'formula')){const formula=string(raw.formula,SPREADSHEET_LIMITS.formula,`${p}.cells.${address}.formula`);if(!formula.startsWith('=')||formula.length<2)fail('公式必须以 = 开头',`${p}.cells.${address}.formula`);cell.formula=formula;}if(own(raw,'cachedValue'))cell.cachedValue=scalar(raw.cachedValue,`${p}.cells.${address}.cachedValue`);if(own(raw,'numberFormat'))cell.numberFormat=string(raw.numberFormat,256,`${p}.cells.${address}.numberFormat`);const style=normalizeStyle(raw.style,`${p}.cells.${address}.style`);if(style)cell.style=style;if(cell.value!==null||cell.formula||cell.style||cell.numberFormat||own(cell,'cachedValue'))cells[address]=cell;}
 const merges=[];if(sheet.merges!==undefined){if(!Array.isArray(sheet.merges)||sheet.merges.length>SPREADSHEET_LIMITS.merges)fail('合并范围过多',`${p}.merges`);for(const [mi,raw] of sheet.merges.entries()){const mp=`${p}.merges[${mi}]`;record(raw,mp);const m={startRow:integer(raw.startRow,0,rowCount-1,mp),startColumn:integer(raw.startColumn,0,columnCount-1,mp),endRow:integer(raw.endRow,0,rowCount-1,mp),endColumn:integer(raw.endColumn,0,columnCount-1,mp)};if(m.startRow>m.endRow||m.startColumn>m.endColumn||(m.startRow===m.endRow&&m.startColumn===m.endColumn))fail('合并范围无效',mp);if(merges.some(x=>m.startRow<=x.endRow&&m.endRow>=x.startRow&&m.startColumn<=x.endColumn&&m.endColumn>=x.startColumn))fail('合并范围不能重叠',mp);merges.push(m);}}
 return {id,name,rowCount,columnCount,cells,merges,columnWidths:dimensionMap(sheet.columnWidths,columnCount,36,600,`${p}.columnWidths`),rowHeights:dimensionMap(sheet.rowHeights,rowCount,20,400,`${p}.rowHeights`)};
 });
 const activeSheet=ids.has(input.activeSheet)?input.activeSheet:sheets[0].id;const out={version:1,activeSheet,sheets};
 if(input.native!==undefined){try{const native=validateNativeEnvelope(input.native),projection=normalizeWorkbook(projectNativeSnapshot(native.snapshot,activeSheet));if(stableSpreadsheetJSON(projection)!==stableSpreadsheetJSON(out))fail('规范单元格与高级表格快照不一致；请通过高级表格接口修改，不能覆盖丢失原生数据');out.native=native;}catch(error){if(error instanceof SpreadsheetValidationError)throw error;fail(error.message,'workbook.native');}}
 if(input.sourceFile!==undefined){const source=record(input.sourceFile,'workbook.sourceFile');if(source.encoding!=='base64'||typeof source.data!=='string'||!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(source.data))fail('原始文件编码无效','workbook.sourceFile');out.sourceFile={name:string(source.name,256,'workbook.sourceFile.name'),encoding:'base64',data:source.data};}
 if(input.extensions!==undefined){const extensions=record(input.extensions,'workbook.extensions');if(extensions.version!==1)fail('不支持的视图扩展版本','workbook.extensions');out.extensions={version:1,views:normalizeSpreadsheetViews(extensions.views),smartTables:normalizeSmartTables(extensions.smartTables??[],sheets),floating:normalizeFloatingViews(extensions.floating)};}
 if(new TextEncoder().encode(JSON.stringify(out)).byteLength>SPREADSHEET_LIMITS.bytes)fail('工作簿超过 1.5 MiB，请拆分表格');return out;
}
export function validateWorkbook(input){try{normalizeWorkbook(input);return {valid:true,errors:[]};}catch(error){return {valid:false,errors:[error.message]};}}
export function workbookText(input){try{return normalizeWorkbook(input).sheets.map(s=>`${s.name}\n${Object.values(s.cells).map(c=>[c.value,c.formula].filter(v=>v!==null&&v!==undefined).join(' ')).join(' ')}`).join('\n');}catch{return '';}}
const scalarSchema = { type: ['string', 'number', 'boolean', 'null'] };
const styleSchema = {
  type: 'object', additionalProperties: false,
  properties: {
    bold: { type: 'boolean' }, italic: { type: 'boolean' }, underline: { type: 'boolean' }, wrap: { type: 'boolean' },
    textColor: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' }, fillColor: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' },
    align: { enum: ['left', 'center', 'right'] },
  },
};
export const WORKBOOK_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['version', 'activeSheet', 'sheets'],
  properties: {
    native: { type:'object', additionalProperties:false, required:['engine','formatVersion','version','snapshot'], properties:{engine:{const:'univer'},formatVersion:{const:1},version:{const:'1.3.1'},snapshot:{type:'object'}} },
    extensions: {type:'object',additionalProperties:false,required:['version'],properties:{version:{const:1},views:{type:'array',maxItems:80,items:SPREADSHEET_VIEW_SCHEMA},smartTables:{type:'array',maxItems:24,items:SMART_TABLE_SCHEMA},floating:{type:'array',maxItems:80,items:FLOATING_VIEW_SCHEMA}}},
    sourceFile: {type:'object',additionalProperties:false,required:['name','encoding','data'],properties:{name:{type:'string',maxLength:256},encoding:{const:'base64'},data:{type:'string'}}},
    version: { const: 1 }, activeSheet: { type: 'string', maxLength: 64 },
    sheets: {
      type: 'array', minItems: 1, maxItems: 20,
      items: {
        type: 'object', additionalProperties: false, required: ['id', 'name', 'rowCount', 'columnCount', 'cells'],
        properties: {
          id: { type: 'string', pattern: '^[A-Za-z0-9_-]+$', maxLength: 64 }, name: { type: 'string', minLength: 1, maxLength: 31 },
          rowCount: { type: 'integer', minimum: 1, maximum: 5000 }, columnCount: { type: 'integer', minimum: 1, maximum: 100 },
          cells: {
            type: 'object', maxProperties: 50000,
            additionalProperties: {
              type: 'object', additionalProperties: false, required: ['value'],
              properties: {
                value: scalarSchema, formula: { type: 'string', pattern: '^=', maxLength: 2048 },
                cachedValue: scalarSchema, numberFormat: { type: 'string', maxLength: 256 }, style: styleSchema,
              },
            },
          },
          merges: {
            type: 'array', maxItems: 1000,
            items: {
              type: 'object', additionalProperties: false, required: ['startRow', 'startColumn', 'endRow', 'endColumn'],
              properties: Object.fromEntries(['startRow', 'startColumn', 'endRow', 'endColumn'].map(k => [k, { type: 'integer', minimum: 0 }])),
            },
          },
          columnWidths: { type: 'object', additionalProperties: { type: 'integer', minimum: 36, maximum: 600 } },
          rowHeights: { type: 'object', additionalProperties: { type: 'integer', minimum: 20, maximum: 400 } },
        },
      },
    },
  },
};
