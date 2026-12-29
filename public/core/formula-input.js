import { compileExpression, FORMULA_FUNCTIONS, FORMULA_LIMITS, isParameterName, separateCoefficient } from './formula.js';
import { defaultPlot, normalizePlot, PLOT_LIMITS } from './plot.js';

const functions = new Set(FORMULA_FUNCTIONS);
const plotError = () => new Error('可绘制 y = f(x) 形式的函数。请检查括号，或改用简单的四则运算、根式和三角函数。');

export function unwrapFormula(input) {
  const raw = input.trim();
  const fence = /^(\x60{3,}|~{3,})[ \t]*(math|katex|latex|tex|asciimath)[ \t]*\r?\n([\s\S]+?)\r?\n\1$/i.exec(raw);
  if (fence) return { text: fence[3], ascii: fence[2].toLowerCase()==='asciimath', display: true, fence: fence[1], lang: fence[2] };
  for (const [open, close] of [['$$','$$'],['\\[','\\]'],['\\(','\\)'],['$','$']]) {
    if (raw.startsWith(open) && raw.endsWith(close) && raw.length > open.length+close.length) {
      return { text: raw.slice(open.length,-close.length).trim(), ascii: false, display: open==='$$'||open==='\\[', open, close };
    }
  }
  return { text: raw, ascii: false, display: raw.includes('\n') };
}

export function formatFormula(text, { ascii, display, original = {} }) {
  const body=text.trim();
  if (!body || body.length>4096) throw Error('请输入 1 到 4096 个字符的公式。');
  if (ascii || (display && original.fence && !original.ascii)) {
    const lang=ascii?'asciimath':original.lang;
    const fence=original.fence||'\x60\x60\x60';
    if (body.split('\n').some(line=>line.trim().startsWith(fence))) throw Error('公式中不能包含结束围栏。');
    return [fence+lang,body,fence].join('\n');
  }
  if (!display && body.includes('\n')) throw Error('多行公式请选择独立排版。');
  const pair=original.open&&original.display===display?[original.open,original.close]:display?['$$','$$']:['$','$'];
  return [pair[0],body,pair[1]].join(display?'\n':'');
}

// Translate only a bounded subset with a direct arithmetic equivalent. Unsupported
// notation stays in the document and never becomes executable input.
const assignment=/^(?:y|f\s*\(\s*x\s*\))\s*=\s*/;
function stripStyle(text) {
  return text.trim().replace(/^\\displaystyle\s*\{([^]*?)\}$/,'$1').trim();
}

export function plotExpression(input,existing=[]) {
  let s=unwrapFormula(input).text;
  if (s.length>FORMULA_LIMITS.characters) throw Error('绘图表达式最多 512 个字符。');
  s=stripStyle(s).replace(assignment,'')
    .replace(/\\(?:left|right)\s*(?=[()|]|\\[lr]vert)/g,'')
    .replace(/\\[lr]vert\b/g,'|').replace(/\|([^|]+)\|/g,' abs($1)')
    .replace(/\\sqrt\s*\[\s*3\s*\]/g,' cbrt')
    .replace(/\\(?:cdot|times)\b|[×·]/g,'*')
    .replace(/\\div\b|÷/g,'/').replace(/\\pi\b|π/g,' pi ').replace(/−/g,'-')
    .replace(/²/g,'^2').replace(/³/g,'^3').replace(/\\[,;! ]/g,' ')
    .replace(/\\(arcsin|arccos|arctan)\b/g,(_,name)=>' a'+name.slice(3))
    .replace(/\\([a-z]+)\b/g,(raw,name)=>functions.has(name)?' '+name:raw)
    .replace(/\b([a-zA-Z])_\{\s*(\d+)\s*\}/g,'$1_$2');
  let at=0;
  function group(depth) {
    if (depth>FORMULA_LIMITS.depth) throw plotError();
    let out='';
    const argument=()=>{
      while (/\s/.test(s[at])) at++;
      if (s[at++]!=='{') throw plotError();
      return group(depth+1);
    };
    while (at<s.length) {
      if (s[at]==='}') { if (!depth) throw plotError(); at++; return '('+out+')'; }
      if (s[at]==='{') { out+=argument(); continue; }
      if (s[at]==='\\') {
        const frac=/^\\[dt]?frac\b/.exec(s.slice(at));
        if (!frac) throw plotError();
        at+=frac[0].length;
        out+='('+argument()+'/'+argument()+')';
        continue;
      }
      out+=s[at++];
    }
    if (depth) throw plotError();
    return out;
  }
  const expanded=separateCoefficient(group(0),existing)
    .replace(/\b(sin|cos|tan)\s*\^\s*(?:\(\s*([23])\s*\)|([23]))\s*(\([^()]+\)|x\b)(?!\s*\^)/g,
      (_,name,braced,power,arg)=>'('+name+'('+arg+')^'+(braced||power)+')');
  // Only infer a bare function argument when its end is unambiguous.
  const result=expanded.replace(/\b(sin|cos|tan|ln|log|exp|asin|acos|atan)\s+((?:\d+(?:\.\d*)?\s*)?[a-zA-Z]\w*(?:\s*\^\s*(?:\d+|\(\s*\d+\s*\)))?|\d+(?:\.\d+)?)(?=\s*(?:[+\-),]|$))/g,'$1($2)')
    .replace(/\s+/g,' ').trim();
  if(result.length>FORMULA_LIMITS.characters)throw plotError();
  return result;
}

export function parameterNames(expressions, existing = []) {
  const known=new Set(existing.map(p=>p.name)), names=new Set();
  for (const expr of expressions) {
    const variables=expr.kind==='surface'||expr.kind==='implicit'?['x','y']:
      ['parametric','polar','parametric3d'].includes(expr.kind)?['t']:['x'];
    for (let input of [expr.expression,expr.xExpression,expr.zExpression]) {
      if (!input) continue;
      if(!expr.kind||expr.kind==='function')input=separateCoefficient(input.trim().replace(assignment,''),existing);
      else if(expr.kind!=='implicit')input=input.replace(/^\s*[xyzr]\s*=\s*/,'');
      for (const token of input.matchAll(/(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?|[a-zA-Z]\w*/g)) {
        const name=token[0];
        if (variables.includes(name)||known.has(name)||!isParameterName(name)) continue;
        if (name.length>1 && /^\s*\(/.test(input.slice(token.index+name.length))) continue;
        names.add(name);
      }
    }
  }
  return [...names];
}

export const sliderDefaults=name=>({ name, min:-10, max:10, step:0.1, value:1 });

export function formulaPlot(input) {
  const expression=plotExpression(input);
  const names=parameterNames([{expression}]);
  if (names.length>PLOT_LIMITS.parameters || names.some(name=>name==='y'||name.length>1&&!/^[a-zA-Z]_?\d+$/.test(name))) throw plotError();
  const compiled=compileExpression(expression,{variables:['x',...names],implicitMultiplication:true});
  if (!compiled.variables.includes('x')&&!assignment.test(stripStyle(unwrapFormula(input).text))) throw Error('输入含 x 的函数即可绘制曲线，例如 y = a * sin(x)。');
  const plot=defaultPlot();
  plot.title='函数图';
  plot.expressions=[{ ...plot.expressions[0],label:'y = f(x)',expression }];
  plot.parameters=names.map(sliderDefaults);
  return normalizePlot(plot);
}
