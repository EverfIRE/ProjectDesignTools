/** Pure JSON bridge. This module intentionally has no browser or engine dependency. */
export const NATIVE_SPREADSHEET_VERSION = '1.3.1';
// Only these resources are consumed by the pinned, bundled OSS plugins. Unknown
// resources remain in the document but never enter the runtime deserializers.
export const NATIVE_RESOURCE_NAMES = Object.freeze([
  'SHEET_FILTER_PLUGIN', 'SHEET_DATA_VALIDATION_PLUGIN',
  'SHEET_CONDITIONAL_FORMATTING_PLUGIN', 'SHEET_RANGE_THEME_MODEL_PLUGIN',
  'SHEET_DEFINED_NAME_PLUGIN', 'SHEET_WORKSHEET_PROTECTION_PLUGIN',
  'SHEET_WORKSHEET_PROTECTION_POINT_PLUGIN', 'SHEET_RANGE_PROTECTION_PLUGIN',
  'SHEET_TABLE_PLUGIN',
]);
const resourceNames = new Set(NATIVE_RESOURCE_NAMES);
const forbidden = new Set(['__proto__', 'prototype', 'constructor']);
const own = (x,k) => Object.prototype.hasOwnProperty.call(x,k);
const fail = text => { throw new Error(`workbook.native: ${text}`); };
const object = x => x && typeof x === 'object' && !Array.isArray(x);
const color = x => typeof x?.rgb === 'string' && /^#[0-9a-f]{6}$/i.test(x.rgb) ? x.rgb.toUpperCase() : undefined;
const address = (r,c) => { let s='',n=c+1;while(n){n--;s=String.fromCharCode(65+n%26)+s;n=Math.floor(n/26);}return `${s}${r+1}`; };
const point = a => {const m=/^([A-Z]+)(\d+)$/.exec(a);let c=0;for(const x of m[1])c=c*26+x.charCodeAt(0)-64;return {r:Number(m[2])-1,c:c-1};};
export function stableSpreadsheetJSON(value) {return JSON.stringify(value,(_,v)=>object(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);}
// The newly enabled table deserializer consumes these shapes directly. Accept
// both upstream layouts, but reject malformed tables before opening the engine.
function validateTableResource(data, snapshot) {
  const ids = new Set(); let count = 0;
  for (const [sheetId, model] of Object.entries(data)) {
    const tables = Array.isArray(model) ? model : model?.tables;
    if (!Array.isArray(tables)) fail('SHEET_TABLE_PLUGIN 的 tables 必须是数组');
    if (model?.tableFilteredOutRows !== undefined && (!Array.isArray(model.tableFilteredOutRows) || model.tableFilteredOutRows.some(row => !Number.isInteger(row) || row < 0 || row >= 5000))) fail('SHEET_TABLE_PLUGIN 的筛选行无效');
    const sheet = snapshot.sheets[sheetId], ranges = [];
    for (const table of tables) {
      if (++count > 500 || !object(table) || typeof table.id !== 'string' || !table.id || ids.has(table.id) || typeof table.name !== 'string' || !table.name) fail('SHEET_TABLE_PLUGIN 的表格标识或名称无效');
      ids.add(table.id);
      const r = table.range;
      if (!object(r) || !['startRow','endRow','startColumn','endColumn'].every(key => Number.isInteger(r[key]) && r[key] >= 0)
        || r.startRow > r.endRow || r.startColumn > r.endColumn || r.endRow >= (sheet?.rowCount ?? 5000) || r.endColumn >= (sheet?.columnCount ?? 100)) fail('SHEET_TABLE_PLUGIN 的表格范围无效');
      if (ranges.some(previous => previous.startRow <= r.endRow && previous.endRow >= r.startRow && previous.startColumn <= r.endColumn && previous.endColumn >= r.startColumn)) fail('SHEET_TABLE_PLUGIN 的表格范围重叠');
      ranges.push(r);
      if (!Array.isArray(table.columns) || table.columns.length > 100) fail('SHEET_TABLE_PLUGIN 的字段必须是数组');
      const columns = new Set();
      for (const column of table.columns) {
        if (!object(column) || typeof column.id !== 'string' || !column.id || columns.has(column.id) || typeof column.displayName !== 'string') fail('SHEET_TABLE_PLUGIN 的字段标识或名称无效');
        columns.add(column.id);
      }
      if (table.options !== undefined && !object(table.options)) fail('SHEET_TABLE_PLUGIN 的选项无效');
      if (table.filters !== undefined && (!object(table.filters) || table.filters.tableColumnFilterList !== undefined && !Array.isArray(table.filters.tableColumnFilterList))) fail('SHEET_TABLE_PLUGIN 的筛选规则无效');
    }
  }
}
/** Reject non-JSON/prototype payloads and excessive nesting before retaining opaque plugin data. */
export function validateNativeEnvelope(native) {
  if(!object(native)||native.engine!=='univer'||native.formatVersion!==1||native.version!==NATIVE_SPREADSHEET_VERSION)fail('不支持的高级表格引擎或快照版本；请使用匹配版本打开，不能丢弃快照继续保存。');
  const seen=new Set();let nodes=0;
  const walk=(v,depth)=>{
    if(++nodes>350000||depth>50)fail('快照结构过大或嵌套过深');
    if(v===null||typeof v==='string'||typeof v==='boolean')return;
    if(typeof v==='number'){if(!Number.isFinite(v))fail('快照包含非有限数值');return;}
    if(!object(v)&&!Array.isArray(v))fail('快照只能包含 JSON 数据');
    if(!Array.isArray(v)&&Object.getPrototypeOf(v)!==Object.prototype&&Object.getPrototypeOf(v)!==null)fail('快照必须是普通对象');
    if(seen.has(v))fail('快照包含循环引用');seen.add(v);
    for(const k of Object.keys(v)){if(forbidden.has(k))fail('快照包含不安全字段');walk(v[k],depth+1);}seen.delete(v);
  };
  walk(native,0);
  const s=native.snapshot;
  if(!object(s)||typeof s.id!=='string'||!s.id||!Array.isArray(s.sheetOrder)||!object(s.sheets)||!object(s.styles??{}))fail('原生工作簿结构无效');
  if(!s.sheetOrder.length||s.sheetOrder.length>20||new Set(s.sheetOrder).size!==s.sheetOrder.length)fail('工作表数量必须为 1–20，标识不能重复');
  if(Object.keys(s.sheets).some(id=>!s.sheetOrder.includes(id)))fail('快照包含未列入顺序的工作表');
  let count=0;
  for(const id of s.sheetOrder){
    const sheet=s.sheets[id];if(!object(sheet)||sheet.id!==id)fail('工作表标识不一致');
    if(!Number.isInteger(sheet.rowCount)||sheet.rowCount<1||sheet.rowCount>5000)fail('行数必须为 1–5000');
    if(!Number.isInteger(sheet.columnCount)||sheet.columnCount<1||sheet.columnCount>100)fail('列数必须为 1–100');
    if(sheet.cellData!==undefined&&!object(sheet.cellData))fail('单元格矩阵无效');
    if(sheet.mergeData!==undefined&&!Array.isArray(sheet.mergeData))fail('合并区域格式无效');
    for(const field of ['rowData','columnData'])if(sheet[field]!==undefined&&!object(sheet[field]))fail('行列尺寸格式无效');
    for(const [r,cols] of Object.entries(sheet.cellData??{})){
      if(!/^\d+$/.test(r)||Number(r)>=sheet.rowCount||!object(cols))fail('单元格行超出范围');
      for(const [c,cell] of Object.entries(cols)){
        if(!/^\d+$/.test(c)||Number(c)>=sheet.columnCount)fail('单元格列超出范围');
        if(cell!==null&&!object(cell))fail('单元格数据无效');if(cell&&++count>50000)fail('非空单元格超过 50000 个');
        if(cell?.f!==undefined&&cell.f!==null&&cell.f!==''&&(typeof cell.f!=='string'||!cell.f.startsWith('=')||cell.f.length>2048))fail('公式无效或过长');
        if(cell?.p!=null){
          if(!object(cell.p)||!object(cell.p.body)||typeof cell.p.body.dataStream!=='string')fail('富文本单元格的 body.dataStream 必须是字符串');
        }
        if(cell?.s!=null&&typeof cell.s!=='string'&&!object(cell.s))fail('单元格样式无效');
        if(typeof cell?.s==='string'&&!own(s.styles??{},cell.s))fail('单元格引用了缺失的样式');
      }
    }
  }
  if(s.resources!==undefined&&(!Array.isArray(s.resources)||s.resources.some(r=>!object(r)||typeof r.name!=='string'||typeof r.data!=='string')))fail('插件资源格式无效');
  const names=new Set();
  for(const resource of s.resources??[]){
    if(!resource.name||names.has(resource.name))fail('插件资源名称为空或重复');names.add(resource.name);
    if(resourceNames.has(resource.name)){
      // The pinned plugins serialize an empty model as an empty string.
      if(resource.data==='')continue;
      let value;try{value=JSON.parse(resource.data);}catch{fail(`插件资源 ${resource.name} 不是有效 JSON`);}
      if(!object(value))fail(`插件资源 ${resource.name} 必须是对象`);
      walk(value,1);
      if(resource.name==='SHEET_TABLE_PLUGIN')validateTableResource(value,s);
    }
  }
  if(new TextEncoder().encode(JSON.stringify(native)).byteLength>1572864)fail('工作簿数据超过 1.5 MiB 上限');
  return structuredClone(native);
}
export function resolveNativeStyle(snapshot,style) {return typeof style==='string'?(snapshot.styles?.[style]??{}):(style??{});}
export function canonicalStyle(nativeStyle) {
  const s={};if(nativeStyle.bl===1)s.bold=true;if(nativeStyle.it===1)s.italic=true;if(nativeStyle.ul?.s===1)s.underline=true;if(nativeStyle.tb===3)s.wrap=true;
  if(color(nativeStyle.cl))s.textColor=color(nativeStyle.cl);if(color(nativeStyle.bg))s.fillColor=color(nativeStyle.bg);
  if([1,2,3].includes(nativeStyle.ht))s.align=['','left','center','right'][nativeStyle.ht];return s;
}
export function nativeStyle(style={},numberFormat,prior={}) {
  const s=structuredClone(prior);
  for(const [k,n] of Object.entries({bold:'bl',italic:'it',wrap:'tb'}))if(own(style,k))s[n]=style[k]?(k==='wrap'?3:1):0;
  if(own(style,'underline'))s.ul={...(s.ul??{}),s:style.underline?1:0};
  if(own(style,'textColor')){if(style.textColor)s.cl={rgb:style.textColor};else delete s.cl;}if(own(style,'fillColor')){if(style.fillColor)s.bg={rgb:style.fillColor};else delete s.bg;}if(own(style,'align')){if(style.align)s.ht={left:1,center:2,right:3}[style.align];else delete s.ht;}
  if(numberFormat!==undefined)s.n={pattern:numberFormat};return s;
}
// Excel A1 references, including whole rows/columns. A sheet token and function
// identifier are consumed/protected as a unit; strings and structured references
// are not A1 addresses. The native formula itself is never rewritten on read.
export function shiftedFormula(formula, dr, dc) {
  const references = /(?<![\p{L}\p{N}_.])((?:(?:'(?:[^']|'')+'|(?:\[[^\]\r\n]+\])?[\p{L}\p{N}_][\p{L}\p{N}_.]*)!))?(\$?[A-Za-z]{1,3}\$?[1-9]\d*(?::\$?[A-Za-z]{1,3}\$?[1-9]\d*)?|\$?[A-Za-z]{1,3}:\$?[A-Za-z]{1,3}|\$?[1-9]\d*:\$?[1-9]\d*)(?![\p{L}\p{N}_.]|\s*\()/gu;
  const column = n => address(0, n).replace(/\d+$/, '');
  const shift = ref => {
    const m = /^(\$?)([A-Za-z]+)?(\$?)(\d+)?$/.exec(ref);
    if (!m) return ref;
    if (!m[2]) { const n = +m[4] + (m[1] ? 0 : dr); return n < 1 ? '#REF!' : `${m[1]}${n}`; }
    const c = point(`${m[2].toUpperCase()}1`).c + (m[1] ? 0 : dc);
    if (c < 0 || c >= 16384) return '#REF!';
    if (!m[4]) return `${m[1]}${column(c)}`;
    const r = +m[4] + (m[3] ? 0 : dr);
    return r < 1 || r > 1048576 ? '#REF!' : `${m[1]}${column(c)}${m[3]}${r}`;
  };
  return formula.split(/("(?:[^"]|"")*")/g).map((part, i) => i % 2 ? part : part.replace(references, (all, prefix = '', ref, offset) => {
    // Brackets contain table field names, except when part of an external sheet
    // prefix already captured above (e.g. [Book.xlsx]Sheet1!A1).
    const preceding = part.slice(0, offset);
    if (preceding.lastIndexOf('[') > preceding.lastIndexOf(']')) return all;
    return prefix + ref.split(':').map(shift).join(':');
  })).join('');
}
export function composedNativeStyle(snapshot, sheet, row, column, cellStyle) {
  return {...resolveNativeStyle(snapshot, snapshot.defaultStyle), ...resolveNativeStyle(snapshot, sheet.defaultStyle), ...resolveNativeStyle(snapshot, sheet.columnData?.[column]?.s), ...resolveNativeStyle(snapshot, sheet.rowData?.[row]?.s), ...resolveNativeStyle(snapshot, cellStyle)};
}
/** Project only the reading/API subset; snapshot remains the source for every other feature. */
export function projectNativeSnapshot(snapshot,activeSheet) {
  const sheets=snapshot.sheetOrder.map(id=>{
    const s=snapshot.sheets[id],cells={},anchors=new Map();
    for(const [r,cols]of Object.entries(s.cellData??{}))for(const [c,v]of Object.entries(cols))if(v?.si&&v.f)anchors.set(v.si,{r:+r,c:+c,f:v.f});
    for(const [r,cols]of Object.entries(s.cellData??{}))for(const [c,v]of Object.entries(cols)){
      if(!v)continue;let formula=v.f||undefined;
      if(!formula&&v.si){const a=anchors.get(v.si);if(!a)fail('共享公式缺少主单元格');formula=shiftedFormula(a.f,+r-a.r,+c-a.c);}
      let value=v.v??null;if(typeof value==='number'&&v.t===3)value=!!value;
      if(!formula&&v.p?.body?.dataStream!==undefined){if(typeof v.p.body.dataStream!=='string')fail('富文本单元格的 body.dataStream 必须是字符串');value=v.p.body.dataStream.replace(/\r?\n$/,'');}
      const cell={value:formula?null:value};if(formula){cell.formula=formula;if(own(v,'v'))cell.cachedValue=value;}
      const ns=composedNativeStyle(snapshot,s,r,c,v.s);
      const style=canonicalStyle(ns);if(Object.keys(style).length)cell.style=style;if(ns.n?.pattern)cell.numberFormat=ns.n.pattern;
      if(cell.value!==null||formula||cell.style||cell.numberFormat)cells[address(+r,+c)]=cell;
    }
    const columnWidths={},rowHeights={};
    for(const [i,v]of Object.entries(s.columnData??{}))if(+i<s.columnCount&&typeof v?.w==='number')columnWidths[i]=Math.round(Math.max(36,Math.min(600,v.w)));
    for(const [i,v]of Object.entries(s.rowData??{}))if(+i<s.rowCount&&typeof v?.h==='number')rowHeights[i]=Math.round(Math.max(20,Math.min(400,v.h)));
    return {id,name:s.name,rowCount:s.rowCount,columnCount:s.columnCount,cells,merges:(s.mergeData??[]).map(({startRow,startColumn,endRow,endColumn})=>({startRow,startColumn,endRow,endColumn})),columnWidths,rowHeights};
  });
  return {version:1,activeSheet:snapshot.sheetOrder.includes(activeSheet)?activeSheet:snapshot.sheetOrder[0],sheets};
}
export function makeNativeSnapshot(workbook) {
  const sheets={};for(const s of workbook.sheets){
    const cellData={};for(const [a,cell]of Object.entries(s.cells)){const {r,c}=point(a),v={v:cell.formula?(cell.cachedValue??null):cell.value};if(cell.formula)v.f=cell.formula;else if(typeof cell.value==='string')v.t=1;else if(typeof cell.value==='boolean'){v.t=3;v.v=cell.value?1:0;}else if(typeof cell.value==='number')v.t=2;
      const style=nativeStyle(cell.style,cell.numberFormat);if(Object.keys(style).length)v.s=style;(cellData[r]??={})[c]=v;
    }
    sheets[s.id]={id:s.id,name:s.name,rowCount:s.rowCount,columnCount:s.columnCount,cellData,mergeData:structuredClone(s.merges),columnData:Object.fromEntries(Object.entries(s.columnWidths).map(([i,w])=>[i,{w}])),rowData:Object.fromEntries(Object.entries(s.rowHeights).map(([i,h])=>[i,{h}])),defaultColumnWidth:100,defaultRowHeight:24,zoomRatio:1,scrollTop:0,scrollLeft:0,showGridlines:1,rowHeader:{width:46},columnHeader:{height:24},freeze:{startRow:-1,startColumn:-1,xSplit:0,ySplit:0}};
  }
  return {id:'wenshu-workbook',name:'工作簿',appVersion:NATIVE_SPREADSHEET_VERSION,locale:'zhCN',styles:{},sheetOrder:workbook.sheets.map(s=>s.id),sheets};
}
/** Legacy value/format/size helpers may update their subset, while preserving native extras. */
export function synchronizeNativeCells(previous,next) {
  if(!previous.native)return next;
  const snapshot=structuredClone(previous.native.snapshot);
  for(const s of next.sheets){
    const old=previous.sheets.find(x=>x.id===s.id),ns=snapshot.sheets[s.id];if(!old||!ns)fail('工作表结构请通过高级表格编辑器修改');
    ns.rowCount=s.rowCount;ns.columnCount=s.columnCount;
    const changedGroups=new Set();
    for(const [a,before] of Object.entries(old.cells)) {
      const after=s.cells[a],{r,c}=point(a),cell=ns.cellData?.[r]?.[c];
      if(cell?.si&&cell.f&&before.formula!==after?.formula)changedGroups.add(cell.si);
    }
    for(const [r,cols]of Object.entries(ns.cellData??{}))for(const [c,cell]of Object.entries(cols))if(cell?.si&&changedGroups.has(cell.si)) {
      const formula=old.cells[address(+r,+c)]?.formula;
      if(formula)cell.f=formula;
      delete cell.si;delete cell.ref;
    }
    for(const a of new Set([...Object.keys(old.cells),...Object.keys(s.cells)])){
      const before=old.cells[a],after=s.cells[a];if(stableSpreadsheetJSON(before)===stableSpreadsheetJSON(after))continue;
      const {r,c}=point(a),prior=ns.cellData?.[r]?.[c]??{};
      if(!after){if(ns.cellData?.[r])delete ns.cellData[r][c];continue;}
      const cell=structuredClone(prior);
      if(before?.value!==after.value||before?.formula!==after.formula){delete cell.p;delete cell.si;delete cell.ref;delete cell.ft;delete cell.fd;delete cell.xf;if(after.formula&&!own(after,'cachedValue'))delete cell.v;else cell.v=after.formula?after.cachedValue:after.value;delete cell.f;delete cell.t;if(after.formula)cell.f=after.formula;else cell.t=typeof after.value==='number'?2:typeof after.value==='boolean'?3:1;}
      else if(own(after,'cachedValue'))cell.v=after.cachedValue;else if(after.formula)delete cell.v;
      const inherited=composedNativeStyle(snapshot,ns,r,c,prior.s),bs=before?.style??canonicalStyle(inherited),as=after.style??{},patch={};for(const k of new Set([...Object.keys(bs),...Object.keys(as)]))if(bs[k]!==as[k])patch[k]=as[k]??false;
      const beforeFormat=before?.numberFormat??inherited.n?.pattern;
      let sty=resolveNativeStyle(snapshot,prior.s);if(Object.keys(patch).length||beforeFormat!==after.numberFormat){sty=nativeStyle(patch,after.numberFormat,sty);if(!after.numberFormat&&beforeFormat)delete sty.n;cell.s=sty;}
      ((ns.cellData??={})[r]??={})[c]=cell;
    }
    ns.mergeData=structuredClone(s.merges);
    for(const [field,key,target]of [['columnWidths','w','columnData'],['rowHeights','h','rowData']])for(const i of new Set([...Object.keys(old[field]),...Object.keys(s[field])]))if(old[field][i]!==s[field][i]){const entry=((ns[target]??={})[i]??={});if(s[field][i]===undefined)delete entry[key];else entry[key]=s[field][i];}
  }
  // The canonical representation is a derived reading/API view. In particular,
  // newly occupied cells inherit row/column/default styles in the native model.
  // Re-project that effective style rather than treating an omitted blank cell
  // as an explicit instruction to clear inherited formatting.
  const projected=projectNativeSnapshot(snapshot,next.activeSheet);
  return {...next,...projected,native:{...previous.native,snapshot}};
}

/** Validate before plugin loading; retain the opaque remainder outside Univer. */
export function splitNativeResources(snapshot) {
  const resources=snapshot.resources??[];
  return {snapshot:{...structuredClone(snapshot),resources:structuredClone(resources.filter(r=>resourceNames.has(r.name)))},opaqueResources:structuredClone(resources.filter(r=>!resourceNames.has(r.name)))};
}
export function restoreNativeResources(snapshot,opaqueResources=[]) {
  const names=new Set((snapshot.resources??[]).map(r=>r.name));
  return {...snapshot,resources:[...(snapshot.resources??[]),...structuredClone(opaqueResources.filter(r=>!names.has(r.name)))]};
}
