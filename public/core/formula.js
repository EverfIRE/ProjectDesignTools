/** Bounded arithmetic interpreter shared by the browser and server. No source execution. */
export const FORMULA_LIMITS = Object.freeze({characters:512,tokens:256,nodes:256,depth:32,variables:16,operations:1024,magnitude:1e100});
const CONSTANTS = new Map([['pi',Math.PI],['e',Math.E]]);
const BAD_NAMES = new Set(['__proto__','prototype','constructor','toString','valueOf','hasOwnProperty','isPrototypeOf','propertyIsEnumerable','toLocaleString','__defineGetter__','__defineSetter__','__lookupGetter__','__lookupSetter__','globalThis','window','document','process','Function','eval','fetch','import','Infinity','NaN']);
const FUNCTIONS = new Map([
  ['sin',[1,Math.sin]],['cos',[1,Math.cos]],['tan',[1,x => Math.abs(Math.cos(x)) < 1e-12 ? NaN : Math.tan(x)]],
  ['asin',[1,Math.asin]],['acos',[1,Math.acos]],['atan',[1,Math.atan]],['atan2',[2,Math.atan2]],
  ['sinh',[1,Math.sinh]],['cosh',[1,Math.cosh]],['tanh',[1,Math.tanh]],
  ['abs',[1,Math.abs]],['sqrt',[1,Math.sqrt]],['cbrt',[1,Math.cbrt]],
  ['log',[1,Math.log]],['ln',[1,Math.log]],['log10',[1,Math.log10]],['log2',[1,Math.log2]],['exp',[1,Math.exp]],
  ['floor',[1,Math.floor]],['ceil',[1,Math.ceil]],['round',[1,Math.round]],['sign',[1,Math.sign]],
  ['min',[2,Math.min]],['max',[2,Math.max]],['pow',[2,Math.pow]],
]);
export const FORMULA_FUNCTIONS = Object.freeze([...FUNCTIONS.keys()]);
export const FORMULA_CONSTANTS = Object.freeze([...CONSTANTS.keys()]);

export class FormulaError extends Error {
  constructor(code,message,position=null) { super(message); this.name='FormulaError'; this.code=code; this.position=position; }
}
const fail=(code,message,position)=>{throw new FormulaError(code,message,position);};
export function isParameterName(name) {
  return typeof name==='string' && /^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(name) && name!=='x' && !BAD_NAMES.has(name) && !CONSTANTS.has(name) && !FUNCTIONS.has(name);
}
// "ax" means a times x in an ordinary function, unless ax is a named parameter.
// Keep longer identifiers, including "max", intact.
export function separateCoefficient(source, parameters=[]) {
  const names=new Set(parameters.map(p=>p.name));
  return source.replace(/[a-zA-Z]\w*/g,name=>
    /^[a-zA-Z]x$/.test(name)&&!names.has(name)?name[0]+'*x':name);
}
function finite(value,message='计算结果超出有限数值范围') {
  if(typeof value!=='number'||!Number.isFinite(value)||Math.abs(value)>FORMULA_LIMITS.magnitude) fail('DOMAIN_ERROR',message);
  return value;
}
function tokenize(source) {
  if(typeof source!=='string'||source.length>FORMULA_LIMITS.characters) fail('EXPRESSION_LIMIT',`公式最多 ${FORMULA_LIMITS.characters} 个字符`);
  if(!source.trim()) fail('SYNTAX_ERROR','请输入公式，例如 a * sin(x)');
  const tokens=[];
  for(let i=0;i<source.length;) {
    if(/\s/.test(source[i])) {i++;continue;}
    const rest=source.slice(i), number=rest.match(/^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/);
    if(number) { tokens.push({type:'number',value:finite(Number(number[0]),'数字必须在有限数值范围内'),at:i}); i+=number[0].length; }
    else {
      const name=rest.match(/^[A-Za-z][A-Za-z0-9_]*/);
      if(name) {
        if(name[0].length>32||BAD_NAMES.has(name[0])) fail('UNKNOWN_NAME',`名称「${name[0].slice(0,32)}」不可用于公式`,i);
        tokens.push({type:'name',value:name[0],at:i}); i+=name[0].length;
      } else if(rest.startsWith('**')) { tokens.push({type:'^',at:i}); i+=2; }
      else if('+-*/%^(),'.includes(source[i])) {tokens.push({type:source[i],at:i});i++;}
      else fail('SYNTAX_ERROR',`第 ${i+1} 个字符不受支持；请使用数学运算和函数`,i);
    }
    if(tokens.length>FORMULA_LIMITS.tokens) fail('EXPRESSION_LIMIT','公式过于复杂，请拆分或简化');
  }
  tokens.push({type:'end',at:source.length});
  return tokens;
}

export function compileExpression(source,{variables=['x'],implicitMultiplication=false}={}) {
  if(!Array.isArray(variables)||variables.length>FORMULA_LIMITS.variables) fail('EXPRESSION_LIMIT','变量数量超出限制');
  const allowed=new Set();
  for(const name of variables) {
    if(name!=='x'&&!isParameterName(name)) fail('UNKNOWN_NAME',`参数名称「${String(name).slice(0,32)}」不可用`);
    if(allowed.has(name)) fail('UNKNOWN_NAME',`参数名称「${name}」重复`);
    allowed.add(name);
  }
  const tokens=tokenize(source), used=new Set();
  let cursor=0,nodes=0;
  const peek=()=>tokens[cursor];
  const take=type=>{const t=peek();if(t.type!==type)fail('SYNTAX_ERROR',`第 ${t.at+1} 个字符附近需要${type===')'?'右括号':type}`,t.at);cursor++;return t;};
  const node=value=>{if(++nodes>FORMULA_LIMITS.nodes)fail('EXPRESSION_LIMIT','公式节点数超出限制');return value;};
  function parse(minBinding=0,depth=0) {
    if(depth>FORMULA_LIMITS.depth) fail('EXPRESSION_LIMIT',`公式嵌套不能超过 ${FORMULA_LIMITS.depth} 层`);
    const token=peek(); cursor++;
    let left;
    if(token.type==='number') left=node({kind:'number',value:token.value});
    else if(token.type==='+'||token.type==='-') left=node({kind:'unary',operator:token.type,arg:parse(25,depth+1)});
    else if(token.type==='(') {left=parse(0,depth+1);take(')');}
    else if(token.type==='name') {
      if(peek().type==='('&&(!implicitMultiplication||FUNCTIONS.has(token.value))) {
        const fn=FUNCTIONS.get(token.value);
        if(!fn) fail('UNKNOWN_NAME',`未知函数「${token.value}」；曲线之间不能相互调用`,token.at);
        cursor++; const args=[];
        if(peek().type!==')') {args.push(parse(0,depth+1)); while(peek().type===',') {cursor++; if(args.length>=2)fail('SYNTAX_ERROR',`函数 ${token.value} 需要 ${fn[0]} 个参数`,token.at);args.push(parse(0,depth+1));}}
        take(')');
        if(args.length!==fn[0]) fail('SYNTAX_ERROR',`函数 ${token.value} 需要 ${fn[0]} 个参数`,token.at);
        left=node({kind:'call',fn:token.value,args});
      } else if(CONSTANTS.has(token.value)) left=node({kind:'number',value:CONSTANTS.get(token.value)});
      else {
        if(!allowed.has(token.value)) fail('UNKNOWN_NAME',`未知变量「${token.value}」；请先添加同名数值参数`,token.at);
        used.add(token.value);left=node({kind:'variable',name:token.value});
      }
    } else fail('SYNTAX_ERROR',`第 ${token.at+1} 个字符附近缺少数字、变量或函数`,token.at);
    for(;;) {
      const implied=implicitMultiplication&&['number','name','('].includes(peek().type),op=implied?'*':peek().type,binding=op==='+'||op==='-'?[10,11]:op==='*'||op==='/'||op==='%'?[20,21]:op==='^'?[30,30]:null;
      if(!binding||binding[0]<minBinding)break;
      if(!implied)cursor++;left=node({kind:'binary',operator:op,left,right:parse(binding[1],depth+1)});
    }
    return left;
  }
  const ast=parse();
  if(peek().type!=='end') fail('SYNTAX_ERROR',`第 ${peek().at+1} 个字符附近缺少运算符；乘法请写 *`,peek().at);
  const stack=[[ast,1]];
  while(stack.length) {
    const [current,depth]=stack.pop();
    if(depth>FORMULA_LIMITS.depth) fail('EXPRESSION_LIMIT',`公式嵌套不能超过 ${FORMULA_LIMITS.depth} 层`);
    if(current.arg)stack.push([current.arg,depth+1]);
    if(current.left)stack.push([current.left,depth+1],[current.right,depth+1]);
    for(const child of current.args||[])stack.push([child,depth+1]);
  }
  const compiled={source,variables:Object.freeze([...used]),nodeCount:nodes,evaluate(values={}, {budget=FORMULA_LIMITS.operations}={}) {
    if(!values||typeof values!=='object'||Array.isArray(values))fail('UNKNOWN_NAME','变量值必须是对象');
    if(!Number.isInteger(budget)||budget<1||budget>FORMULA_LIMITS.operations)fail('EVALUATION_LIMIT','计算预算不合法');
    const scope=new Map();
    for(const name of used) {
      const descriptor=Object.getOwnPropertyDescriptor(values,name);
      if(!descriptor||!Object.hasOwn(descriptor,'value'))fail('UNKNOWN_NAME',`缺少数值参数「${name}」`);
      scope.set(name,finite(descriptor.value,`参数「${name}」必须是有限数值`));
    }
    let remaining=budget;
    function run(current) {
      if(--remaining<0)fail('EVALUATION_LIMIT','计算量超出限制，请简化公式');
      if(current.kind==='number')return current.value;
      if(current.kind==='variable')return scope.get(current.name);
      if(current.kind==='unary') {const v=run(current.arg);return current.operator==='-'?-v:v;}
      if(current.kind==='call')return finite(FUNCTIONS.get(current.fn)[1](...current.args.map(run)),`函数 ${current.fn} 在此处无有效实数值`);
      const a=run(current.left),b=run(current.right);
      switch(current.operator) {
        case '+':return finite(a+b);case '-':return finite(a-b);case '*':return finite(a*b);
        case '/':return finite(a/b,'除数为零或计算结果超出范围');case '%':return finite(a%b,'取余运算的除数不能为零');
        case '^':return finite(Math.pow(a,b),'幂运算在此处无有效实数值');
        default:fail('SYNTAX_ERROR','不支持的运算符');
      }
    }
    return finite(run(ast));
  }};
  return Object.freeze(compiled);
}
export function evaluateExpression(source,values={}) {
  if(!values||typeof values!=='object'||Array.isArray(values))fail('UNKNOWN_NAME','变量值必须是对象');
  return compileExpression(source,{variables:Object.keys(values)}).evaluate(values);
}
