/** Bounded spreadsheet expression interpreter. Never runs JavaScript or external links. */
import { cellAddress, parseCellAddress } from './spreadsheet-address.js';

const previewResultsByWorkbook = new WeakMap();
const previewRevisions = new WeakMap();
let nextPreviewRevision = 0;

/** Register display-only results. The original model and its native snapshot stay intact. */
export function setSpreadsheetPreviewResults(workbook, results) {
  if (results == null) previewResultsByWorkbook.delete(workbook);
  else previewResultsByWorkbook.set(workbook, results);
  previewRevisions.set(workbook, ++nextPreviewRevision);
}

/** Read transient results for an explicit export/worker boundary; never serialize into the model. */
export function getSpreadsheetPreviewResults(workbook) {
  return previewResultsByWorkbook.get(workbook);
}

/** Allows views to refresh when results change without changing the saved model. */
export function getSpreadsheetPreviewRevision(workbook) {
  return previewRevisions.get(workbook) || 0;
}

const nativeFormulaErrors = new Set(['#DIV/0!', '#NAME?', '#VALUE!', '#NUM!', '#N/A', '#CYCLE!', '#REF!', '#SPILL!', '#CALC!', '#ERROR!', '#GETTING_DATA', '#NULL!']);
/** Univer 1.3.1 uses STRING (1) for errors and FORCE_STRING (4) for literal error text. */
export function nativeFormulaError(cell) {
  return cell?.t !== 4 && nativeFormulaErrors.has(cell?.v) ? cell.v : null;
}
class FormulaError extends Error { constructor(code, message = code) { super(message); this.code = code; } }
const error = (code, message) => { throw new FormulaError(code, message); };
const number = value => {
  if (value === null || value === '') return 0;
  if (typeof value === 'boolean') return value ? 1 : 0;
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) error('#VALUE!', '需要数字');
  return n;
};
const truth = v => typeof v === 'string' ? v.toUpperCase() === 'TRUE' || (v !== '' && !Number.isNaN(Number(v)) && Number(v) !== 0) : Boolean(v);
const flatten = values => values.flat(Infinity);

function tokenize(source) {
  const tokens = []; let pos = 0;
  while (pos < source.length) {
    if (tokens.length >= 1024) error('#LIMIT!', '公式过长');
    const rest = source.slice(pos); const c = source[pos];
    if (/\s/.test(c)) { pos++; continue; }
    if (c === '"' || c === "'") {
      const quote = c; let text = ''; pos++; let closed = false;
      while (pos < source.length) {
        if (source[pos] === quote) { if (source[pos + 1] === quote) { text += quote; pos += 2; } else { pos++; closed = true; break; } }
        else text += source[pos++];
      }
      if (!closed) error('#ERROR!', '引号未闭合');
      tokens.push({ kind: quote === '"' ? 'string' : 'sheet', value: text }); continue;
    }
    const numeric = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(rest);
    if (numeric) { const value = Number(numeric[0]); if (!Number.isFinite(value)) error('#NUM!'); tokens.push({ kind: 'number', value }); pos += numeric[0].length; continue; }
    const err = /^#(?:REF!|DIV\/0!|VALUE!|NAME\?|N\/A|NUM!|NULL!)/i.exec(rest);
    if (err) { tokens.push({ kind: 'error', value: err[0].toUpperCase() }); pos += err[0].length; continue; }
    const ident = /^(?:\$?[A-Za-z]{1,3}\$?[1-9]\d*|[\p{L}_][\p{L}\p{N}_.]*)/u.exec(rest);
    if (ident) { tokens.push({ kind: 'ident', value: ident[0] }); pos += ident[0].length; continue; }
    const op = /^(?:<=|>=|<>|[+\-*/^%&=<>():,!;])/.exec(rest);
    if (op) { tokens.push({ kind: op[0] === ';' ? ',' : op[0] }); pos += op[0].length; continue; }
    error('#NAME?', `不支持的公式内容：${c}`);
  }
  tokens.push({ kind: 'end' }); return tokens;
}
const precedence = { '=': 1, '<>': 1, '<': 1, '>': 1, '<=': 1, '>=': 1, '&': 2, '+': 3, '-': 3, '*': 4, '/': 4, '^': 6 };
export function parseFormula(formula) {
  const tokens = tokenize(formula.startsWith('=') ? formula.slice(1) : formula); let index = 0;
  const peek = () => tokens[index]; const take = () => tokens[index++];
  const expect = kind => { if (take().kind !== kind) error('#ERROR!', `缺少 ${kind}`); };
  function expr(minimum = 0, depth = 0) {
    if (depth > 64) error('#LIMIT!', '公式嵌套过深');
    const token = take(); let left;
    if (token.kind === 'number' || token.kind === 'string') left = { type: 'literal', value: token.value };
    else if (token.kind === 'error') left = { type: 'error', value: token.value };
    else if (token.kind === '+' || token.kind === '-') left = { type: 'unary', op: token.kind, arg: expr(5, depth + 1) };
    else if (token.kind === '(') { left = expr(0, depth + 1); expect(')'); }
    else if (token.kind === 'ident' || token.kind === 'sheet') {
      if (peek().kind === '(' && token.kind === 'ident') {
        take(); const args = [];
        if (peek().kind !== ')') {
          do { if (peek().kind === ',') args.push({ type: 'literal', value: null }); else args.push(expr(0, depth + 1)); if (peek().kind !== ',') break; take(); if (peek().kind === ')') { args.push({ type: 'literal', value: null }); break; } } while (true);
        }
        expect(')'); left = { type: 'call', name: token.value.toUpperCase().replace(/^_XLFN\./, ''), args };
      } else if (peek().kind === '!') {
        take(); const ref = take(); if (ref.kind !== 'ident' || !parseCellAddress(ref.value)) error('#REF!');
        left = { type: 'ref', sheet: token.value, address: ref.value.replace(/\$/g, '').toUpperCase() };
      } else if (parseCellAddress(token.value)) left = { type: 'ref', sheet: null, address: token.value.replace(/\$/g, '').toUpperCase() };
      else if (/^(TRUE|FALSE)$/i.test(token.value)) left = { type: 'literal', value: token.value.toUpperCase() === 'TRUE' };
      else error('#NAME?', `不支持的名称：${token.value}`);
    } else error('#ERROR!', '公式不完整');
    if (peek().kind === ':') {
      if (left.type !== 'ref') error('#REF!'); take(); const end = take(); if (end.kind !== 'ident' || !parseCellAddress(end.value)) error('#REF!');
      left = { type: 'range', start: left, end: end.value.replace(/\$/g, '').toUpperCase() };
    }
    while (peek().kind === '%') { take(); left = { type: 'unary', op: '%', arg: left }; }
    while (precedence[peek().kind] !== undefined && precedence[peek().kind] >= minimum) {
      const op = take().kind; left = { type: 'binary', op, left, right: expr(precedence[op] + (op === '^' ? 0 : 1), depth + 1) };
    }
    return left;
  }
  const ast = expr(); if (peek().kind !== 'end') error('#ERROR!', '公式包含多余内容'); return ast;
}

/**
 * Read-only display results. Native caches come from Univer, not this limited
 * legacy interpreter. Preview results are ephemeral and never written back.
 */
export function createFormulaEngine(workbook, { maxSteps = 250000, maxRange = 50000, previewResults, calculationState = 'pending', calculationWarning } = {}) {
  previewResults = previewResults ?? previewResultsByWorkbook.get(workbook);
  const cache = new Map(), visiting = new Set(), byId = new Map(workbook.sheets.map(s => [s.id, s])), byName = new Map(workbook.sheets.map(s => [s.name.toLowerCase(), s]));
  let steps = 0;
  const tick = () => { if (++steps > maxSteps) error('#LIMIT!', '计算量超过限制'); };
  function lookup(sheet, address, depth) {
    tick(); if (depth > 128) error('#LIMIT!', '引用链过长');
    const pos = parseCellAddress(address); if (!sheet || !pos || pos.row >= sheet.rowCount || pos.column >= sheet.columnCount) error('#REF!', '引用超出工作表范围');
    const key = `${sheet.id}!${address}`; if (visiting.has(key)) error('#CYCLE!', '公式存在循环引用');
    if (cache.has(key)) { const r = cache.get(key); if (r.error) error(r.error, r.warning); return r.value; }
    const preview = previewResults?.[sheet.id]?.[address];
    if (preview) {
      const result = { ...preview }; cache.set(key, result);
      if (result.error) error(result.error, result.warning);
      return result.value;
    }
    const cell = sheet.cells[address]; if (!cell) return null;
    if (!cell.formula) { cache.set(key, { value: cell.value }); return cell.value; }
    // A saved native value is an ordinary result, including 0, false and ''.
    // Null/absent values are uncached; the real engine must calculate them.
    // Never substitute this interpreter's partial Excel semantics for Univer.
    if (workbook.native) {
      if (Object.hasOwn(cell, 'cachedValue') && cell.cachedValue !== null && cell.cachedValue !== undefined) {
        const nativeCell = workbook.native.snapshot?.sheets?.[sheet.id]?.cellData?.[pos.row]?.[pos.column];
        const code = nativeFormulaError({ v: cell.cachedValue, t: nativeCell?.t });
        const result = code
          ? { value: null, error: code, calculationState: 'error' }
          : { value: cell.cachedValue, cached: cell.cachedValue, calculationState: 'saved' };
        cache.set(key, result);
        if (result.error) error(result.error);
        return result.value;
      }
      const result = { value: null, calculationState, warning: calculationWarning || '公式等待计算' };
      cache.set(key, result); return null;
    }
    visiting.add(key);
    try {
      const value = evaluate(parseFormula(cell.formula), sheet, depth + 1);
      if (Array.isArray(value)) error('#VALUE!', '范围不能作为单个单元格值');
      if (typeof value === 'number' && !Number.isFinite(value)) error('#NUM!');
      cache.set(key, { value, calculationState: 'calculated' }); return value;
    } catch (e) {
      const code = e instanceof FormulaError ? e.code : '#ERROR!';
      const result = { value: null, error: code, warning: e.message, calculationState: code === '#NAME?' || code === '#ERROR!' ? 'unavailable' : 'error' };
      if ((code === '#NAME?' || code === '#ERROR!') && Object.hasOwn(cell, 'cachedValue')) { result.cached = cell.cachedValue; result.warning = `未重算，显示最近保存的计算值；${e.message}`; }
      cache.set(key, result); throw e;
    } finally { visiting.delete(key); }
  }
  function evaluate(ast, sheet, depth) {
    tick(); if (depth > 128) error('#LIMIT!');
    const run = node => evaluate(node, sheet, depth + 1);
    if (ast.type === 'literal') return ast.value;
    if (ast.type === 'error') error(ast.value);
    if (ast.type === 'ref') return lookup(ast.sheet ? byName.get(ast.sheet.toLowerCase()) : sheet, ast.address, depth + 1);
    if (ast.type === 'range') {
      const s = ast.start.sheet ? byName.get(ast.start.sheet.toLowerCase()) : sheet;
      const a = parseCellAddress(ast.start.address), b = parseCellAddress(ast.end);
      if (!s || !a || !b) error('#REF!');
      const r0 = Math.min(a.row,b.row), r1 = Math.max(a.row,b.row), c0 = Math.min(a.column,b.column), c1 = Math.max(a.column,b.column);
      if ((r1-r0+1)*(c1-c0+1) > maxRange) error('#LIMIT!', '引用范围过大');
      const out = []; for (let r=r0;r<=r1;r++) for (let c=c0;c<=c1;c++) out.push(lookup(s,cellAddress(r,c),depth+1)); return out;
    }
    if (ast.type === 'unary') { const v=number(run(ast.arg)); return ast.op==='-'?-v:ast.op==='%'?v/100:v; }
    if (ast.type === 'binary') {
      const a=run(ast.left),b=run(ast.right); if(Array.isArray(a)||Array.isArray(b))error('#VALUE!');
      if(ast.op==='&')return String(a??'')+String(b??'');
      if(['=','<>','<','>','<=','>='].includes(ast.op)){
        const x=typeof a==='string'?a.toLocaleLowerCase():a??0,y=typeof b==='string'?b.toLocaleLowerCase():b??0;
        return {'=':()=>x===y,'<>':()=>x!==y,'<':()=>x<y,'>':()=>x>y,'<=':()=>x<=y,'>=':()=>x>=y}[ast.op]();
      }
      const x=number(a),y=number(b);if(ast.op==='/'&&y===0)error('#DIV/0!');return {'+':()=>x+y,'-':()=>x-y,'*':()=>x*y,'/':()=>x/y,'^':()=>x**y}[ast.op]();
    }
    if(ast.type==='call'){
      const count=(min,max=min)=>{if(ast.args.length<min||ast.args.length>max)error('#VALUE!',`${ast.name} 参数数量不正确`);};
      if(ast.name==='IF'){count(2,3);return truth(run(ast.args[0]))?run(ast.args[1]):ast.args[2]?run(ast.args[2]):false;}
      if(ast.name==='IFERROR'){count(2);try{return run(ast.args[0]);}catch(e){if(e.code==='#LIMIT!')throw e;return run(ast.args[1]);}}
      if(!['SUM','AVERAGE','MIN','MAX','COUNT','COUNTA','ABS','ROUND','ROUNDDOWN','ROUNDUP','AND','OR','NOT','POWER','SQRT','INT','MOD','LEN','CONCAT','CONCATENATE','LOWER','UPPER','TRIM'].includes(ast.name))error('#NAME?',`不支持函数 ${ast.name}`);
      const vals=ast.args.map(run),flat=flatten(vals),nums=flat.filter(v=>typeof v==='number'&&Number.isFinite(v));
      switch(ast.name){
        case'SUM':return nums.reduce((a,b)=>a+b,0);
        case'AVERAGE':if(!nums.length)error('#DIV/0!');return nums.reduce((a,b)=>a+b,0)/nums.length;
        case'MIN':return nums.length?Math.min(...nums):0;
        case'MAX':return nums.length?Math.max(...nums):0;
        case'COUNT':return nums.length;
        case'COUNTA':return flat.filter(v=>v!==null&&v!=='').length;
        case'ABS':count(1);return Math.abs(number(vals[0]));
        case'INT':count(1);return Math.floor(number(vals[0]));
        case'SQRT':count(1);if(number(vals[0])<0)error('#NUM!');return Math.sqrt(number(vals[0]));
        case'POWER':count(2);return number(vals[0])**number(vals[1]);
        case'MOD':count(2);if(number(vals[1])===0)error('#DIV/0!');return ((number(vals[0])%number(vals[1]))+number(vals[1]))%number(vals[1]);
        case'ROUND':case'ROUNDDOWN':case'ROUNDUP':{count(2);const x=number(vals[0]),places=Math.trunc(number(vals[1]));if(Math.abs(places)>20)error('#NUM!');const k=10**places,n=Math.abs(x)*k;return Math.sign(x)*(ast.name==='ROUND'?Math.round(n+Number.EPSILON):ast.name==='ROUNDUP'?Math.ceil(n):Math.floor(n))/k;}
        case'AND':return flat.every(truth);
        case'OR':return flat.some(truth);
        case'NOT':count(1);return !truth(vals[0]);
        case'LEN':count(1);return String(vals[0]??'').length;
        case'LOWER':count(1);return String(vals[0]??'').toLowerCase();
        case'UPPER':count(1);return String(vals[0]??'').toUpperCase();
        case'TRIM':count(1);return String(vals[0]??'').trim().replace(/\s+/g,' ');
        case'CONCAT':case'CONCATENATE':return flat.map(v=>String(v??'')).join('');
      }
    }
    error('#ERROR!');
  }
  return {
    getCell(sheetId,address){const sheet=byId.get(sheetId);const key=`${sheetId}!${address}`;try{const value=lookup(sheet,address,0);return cache.get(key)||{value};}catch(e){return cache.get(key)||{value:null,error:e.code||'#ERROR!',warning:e.message,calculationState:'error'};}},
    get steps(){return steps;},
  };
}
export function formatCellValue(cell, result) {
  let value=result?.error&&Object.hasOwn(result,'cached')?result.cached:result?.value;
  if(result?.error&&!Object.hasOwn(result,'cached'))return result.error;
  if(value===null||value===undefined)return '';
  if(typeof value==='boolean')return value?'TRUE':'FALSE';
  if(typeof value!=='number')return String(value);
  const fmt=cell?.numberFormat||'General';
  if(fmt==='General'||fmt==='@')return String(Number(value.toPrecision(12)));
  const cleaned=fmt.replace(/\[[^\]]*\]/g,'').replace(/"[^\"]*"/g,'');
  if(/[yd]/i.test(cleaned)&&!/[Ee][+-]/.test(cleaned)){
    if(value<0||value>2958465)return '########';
    const date=new Date(Date.UTC(1899,11,value<60?31:30)+Math.round(value*86400000));
    const y=date.getUTCFullYear(),m=String(date.getUTCMonth()+1).padStart(2,'0'),d=String(date.getUTCDate()).padStart(2,'0');
    return `${y}-${m}-${d}${/[hs]/i.test(cleaned)?` ${String(date.getUTCHours()).padStart(2,'0')}:${String(date.getUTCMinutes()).padStart(2,'0')}:${String(date.getUTCSeconds()).padStart(2,'0')}`:''}`;
  }
  if(/h.*m/i.test(cleaned)) {const secs=Math.round(value*86400);return `${String(Math.floor(secs/3600)%24).padStart(2,'0')}:${String(Math.floor(secs/60)%60).padStart(2,'0')}${/s/i.test(cleaned)?`:${String(secs%60).padStart(2,'0')}`:''}`;}
  const part=fmt.split(';')[value<0?1:0]||fmt.split(';')[0];const fraction=/\.([0#]+)/.exec(part);const decimals=Math.min(12,fraction?fraction[1].length:0);
  if(/[0#]/.test(part)){const percent=part.includes('%'),currency=/[¥￥$€£]/.exec(part)?.[0]||'';const v=percent?value*100:value;return currency+v.toLocaleString('zh-CN',{useGrouping:part.includes(','),minimumFractionDigits:fraction?fraction[1].replace(/#/g,'').length:0,maximumFractionDigits:decimals})+(percent?'%':'');}
  return String(value);
}
