/** Bounded, data-only view definitions. No executable chart options are persisted. */

export const SPREADSHEET_VIEW_TYPES = Object.freeze({table:'范围表格',metric:'指标卡',bar:'柱状图',horizontalBar:'条形图',stackedBar:'堆叠柱状图',line:'折线图',area:'面积图',pie:'饼图',donut:'环形图',scatter:'散点图',radar:'雷达图',heatmap:'热力图',grid:'智能表格',kanban:'看板',calendar:'日历',gantt:'甘特图'});
export const VIEW_LIMITS = Object.freeze({views:80,floating:80,rows:5000,columns:100,series:24});
const ID=/^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;
const sheetID=/^[A-Za-z0-9_-]{1,64}$/;
const object=(v,p)=>{if(!v||typeof v!=='object'||Array.isArray(v)||![Object.prototype,null].includes(Object.getPrototypeOf(v))||Object.keys(v).some(k=>['__proto__','prototype','constructor'].includes(k)))throw new Error(`${p} 必须是安全的普通对象`);return v;};
const id=(v,p,pattern=ID)=>{if(typeof v!=='string'||!pattern.test(v))throw new Error(`${p} 标识不合法`);return v;};
const str=(v,p,max=160)=>{if(typeof v!=='string'||v.length>max||/[\u0000-\u001f]/.test(v))throw new Error(`${p} 文本不合法`);return v;};
const int=(v,min,max,p)=>{if(!Number.isInteger(v)||v<min||v>max)throw new Error(`${p} 必须为 ${min}–${max} 的整数`);return v;};
export function viewColumnName(column){let out='',n=column+1;while(n>0){n--;out=String.fromCharCode(65+n%26)+out;n=Math.floor(n/26);}return out;}
export function parseViewRange(value){
 const parts=typeof value==='string'?value.toUpperCase().replaceAll('$','').split(':'):[];
 const point=text=>{const m=/^([A-Z]{1,2})([1-9]\d{0,3})$/.exec(text||'');if(!m)return null;let c=0;for(const char of m[1])c=c*26+char.charCodeAt(0)-64;return {row:Number(m[2])-1,column:c-1};};
 const a=point(parts[0]),b=point(parts[1]||parts[0]);
 if(!a||!b||parts.length>2||a.row>b.row||a.column>b.column||b.row>=VIEW_LIMITS.rows||b.column>=VIEW_LIMITS.columns)throw new Error('视图范围须为 A1 或 A1:D20，且不超过 5000 行、100 列');
 return {startRow:a.row,startColumn:a.column,endRow:b.row,endColumn:b.column};
}
export function viewRangeAddress(range){return `${viewColumnName(range.startColumn)}${range.startRow+1}:${viewColumnName(range.endColumn)}${range.endRow+1}`;}
const optionStrings=['smartTableId','groupFieldId','dateFieldId','startFieldId','endFieldId','titleFieldId'];
export function normalizeSpreadsheetViews(raw=[]){
 if(!Array.isArray(raw)||raw.length>VIEW_LIMITS.views)throw new Error(`最多 ${VIEW_LIMITS.views} 个表格视图`);
 const ids=new Set();
 return raw.map((raw,index)=>{
  const p=`views[${index}]`;object(raw,p);const key=id(raw.id,`${p}.id`);if(ids.has(key))throw new Error('视图 ID 重复');ids.add(key);
  if(!Object.hasOwn(SPREADSHEET_VIEW_TYPES,raw.type))throw new Error('不支持的表格视图类型');
  const source=object(raw.source,`${p}.source`),range=parseViewRange(source.range),options={};object(raw.options||{},`${p}.options`);
  const input=raw.options||{};
  for(const name of optionStrings)if(input[name]!==undefined&&input[name]!=='')options[name]=id(input[name],`${p}.options.${name}`);
  for(const name of ['header','legend','smooth','showLabels'])if(input[name]!==undefined){if(typeof input[name]!=='boolean')throw new Error(`${name} 必须为布尔值`);options[name]=input[name];}
  for(const name of ['categoryColumn','valueColumn'])if(input[name]!==undefined)options[name]=int(input[name],0,99,name);
  if(input.maxRows!==undefined)options.maxRows=int(input.maxRows,1,5000,'maxRows');
  if(input.precision!==undefined)options.precision=int(input.precision,0,10,'precision');
  if(input.seriesColumns!==undefined){if(!Array.isArray(input.seriesColumns)||input.seriesColumns.length>VIEW_LIMITS.series)throw new Error('图表最多 24 个数据系列');options.seriesColumns=[...new Set(input.seriesColumns.map(n=>int(n,0,99,'seriesColumns')))];}
  if(input.aggregate!==undefined){if(!['sum','average','count','min','max','first','last'].includes(input.aggregate))throw new Error('指标汇总方式不支持');options.aggregate=input.aggregate;}
  if(input.color!==undefined){if(!/^#[0-9a-f]{6}$/i.test(input.color))throw new Error('视图颜色须为六位十六进制');options.color=input.color;}
  if(input.unit!==undefined)options.unit=str(input.unit,'unit',32);
  const width=range.endColumn-range.startColumn+1;
  if(options.categoryColumn!==undefined&&options.categoryColumn>=width)throw new Error('分类列超出数据范围');
  if(['metric','pie','donut','scatter'].includes(raw.type)&&options.valueColumn!==undefined&&options.valueColumn>=width)throw new Error('数值列超出数据范围');
  if(options.seriesColumns?.some(column=>column>=width))throw new Error('数据系列列超出数据范围');
  return {id:key,title:str(raw.title??SPREADSHEET_VIEW_TYPES[raw.type],`${p}.title`),type:raw.type,source:{sheetId:id(source.sheetId,`${p}.source.sheetId`,sheetID),range:viewRangeAddress(range)},options};
 });
}
export function normalizeFloatingViews(raw=[]){
 if(!Array.isArray(raw)||raw.length>VIEW_LIMITS.floating)throw new Error(`最多 ${VIEW_LIMITS.floating} 个悬浮视图`);
 const ids=new Set();return raw.map((value,index)=>{const p=`floating[${index}]`;object(value,p);const key=id(value.id,`${p}.id`);if(ids.has(key))throw new Error('悬浮视图 ID 重复');ids.add(key);
  return {id:key,sheetId:id(value.sheetId,`${p}.sheetId`,sheetID),viewId:id(value.viewId,`${p}.viewId`),...(value.resourceId?{resourceId:id(value.resourceId,`${p}.resourceId`)}:{}),x:int(value.x,0,1000000,`${p}.x`),y:int(value.y,0,2000000,`${p}.y`),width:int(value.width,180,2400,`${p}.width`),height:int(value.height,120,1600,`${p}.height`)};
 });
}
export function spreadsheetExtensions(workbook){return structuredClone(workbook.extensions||{version:1,views:[],smartTables:[],floating:[]});}
export function upsertSpreadsheetView(workbook,input){const next=structuredClone(workbook),ext=spreadsheetExtensions(next),view=normalizeSpreadsheetViews([input])[0],index=ext.views.findIndex(v=>v.id===view.id);if(index<0)ext.views.push(view);else ext.views[index]=view;ext.views=normalizeSpreadsheetViews(ext.views);next.extensions=ext;return next;}
export function removeSpreadsheetView(workbook,viewId){const next=structuredClone(workbook),ext=spreadsheetExtensions(next);ext.views=ext.views.filter(v=>v.id!==viewId);ext.floating=ext.floating.filter(v=>v.resourceId||v.viewId!==viewId);next.extensions=ext;return next;}
export function upsertFloatingView(workbook,input){const next=structuredClone(workbook),ext=spreadsheetExtensions(next),item=normalizeFloatingViews([input])[0],index=ext.floating.findIndex(v=>v.id===item.id);if(index<0)ext.floating.push(item);else ext.floating[index]=item;ext.floating=normalizeFloatingViews(ext.floating);next.extensions=ext;return next;}
export function removeFloatingView(workbook,id){const next=structuredClone(workbook),ext=spreadsheetExtensions(next);ext.floating=ext.floating.filter(v=>v.id!==id);next.extensions=ext;return next;}

const idSchema={type:'string',pattern:ID.source,maxLength:64},sheetSchema={type:'string',pattern:sheetID.source,maxLength:64},integerSchema=(minimum,maximum)=>({type:'integer',minimum,maximum});
export const SPREADSHEET_VIEW_SCHEMA={type:'object',additionalProperties:false,required:['id','title','type','source'],properties:{id:idSchema,title:{type:'string',maxLength:160},type:{enum:Object.keys(SPREADSHEET_VIEW_TYPES)},source:{type:'object',additionalProperties:false,required:['sheetId','range'],properties:{sheetId:sheetSchema,range:{type:'string',maxLength:24}}},options:{type:'object',additionalProperties:false,properties:{...Object.fromEntries(optionStrings.map(name=>[name,idSchema])),...Object.fromEntries(['header','legend','smooth','showLabels'].map(name=>[name,{type:'boolean'}])),categoryColumn:integerSchema(0,99),valueColumn:integerSchema(0,99),maxRows:integerSchema(1,5000),precision:integerSchema(0,10),seriesColumns:{type:'array',maxItems:24,items:integerSchema(0,99)},aggregate:{enum:['sum','average','count','min','max','first','last']},color:{type:'string',pattern:'^#[0-9a-fA-F]{6}$'},unit:{type:'string',maxLength:32}}}}};
export const FLOATING_VIEW_SCHEMA={type:'object',additionalProperties:false,required:['id','sheetId','viewId','x','y','width','height'],properties:{id:idSchema,sheetId:sheetSchema,viewId:idSchema,resourceId:idSchema,x:integerSchema(0,1000000),y:integerSchema(0,2000000),width:integerSchema(180,2400),height:integerSchema(120,1600)}};
