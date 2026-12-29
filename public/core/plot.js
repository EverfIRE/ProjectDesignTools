import {compileExpression, isParameterName, FORMULA_LIMITS, separateCoefficient} from './formula.js';

export const PLOT_LIMITS = Object.freeze({curves:8,parameters:12,expressionLength:512,titleLength:120,labelLength:64,samplesMin:32,samplesMax:1600,heightMin:240,heightMax:720,coordinate:1e9,outputPoints:52000});
const parameterSchema={type:'object',additionalProperties:false,required:['name','min','max','step','value'],properties:{name:{type:'string',pattern:'^[A-Za-z][A-Za-z0-9_]{0,31}$'},min:{type:'number',minimum:-1e9,maximum:1e9},max:{type:'number',minimum:-1e9,maximum:1e9},step:{type:'number',exclusiveMinimum:0,maximum:2e9},value:{type:'number',minimum:-1e9,maximum:1e9}}};
export const PLOT_SCHEMA = {
  type:'object',additionalProperties:false,required:['version','title','expressions','parameters','xMin','xMax','yMin','yMax','samples','height','showGrid'],
  properties:{version:{type:'integer',const:1},title:{type:'string',maxLength:120},expressions:{type:'array',minItems:1,maxItems:8,items:{type:'object',additionalProperties:false,required:['id','label','expression','color','visible'],properties:{id:{type:'string',pattern:'^[A-Za-z_][A-Za-z0-9_-]{0,63}$'},label:{type:'string',maxLength:64},expression:{type:'string',maxLength:512},color:{type:'string',pattern:'^#[0-9a-fA-F]{6}$'},visible:{type:'boolean'}}}},parameters:{type:'array',maxItems:12,items:parameterSchema},xMin:{type:'number',minimum:-1e9,maximum:1e9},xMax:{type:'number',minimum:-1e9,maximum:1e9},yMin:{type:['number','null'],minimum:-1e9,maximum:1e9},yMax:{type:['number','null'],minimum:-1e9,maximum:1e9},samples:{type:'integer',minimum:32,maximum:1600},height:{type:'integer',minimum:240,maximum:720},showGrid:{type:'boolean'}}
};
export const PLOT_KINDS=Object.freeze({function:'函数 y = f(x)',parametric:'参数曲线',polar:'极坐标 r = f(t)',implicit:'隐式关系',surface:'曲面 z = f(x,y)',parametric3d:'空间参数曲线'});
Object.assign(PLOT_SCHEMA.properties,{mode:{enum:['2d','3d']},zMin:{type:['number','null'],minimum:-1e9,maximum:1e9},zMax:{type:['number','null'],minimum:-1e9,maximum:1e9}});
Object.assign(PLOT_SCHEMA.properties.expressions.items.properties,{kind:{enum:Object.keys(PLOT_KINDS)},xExpression:{type:'string',maxLength:512},zExpression:{type:'string',maxLength:512},tMin:{type:'number',minimum:-1e9,maximum:1e9},tMax:{type:'number',minimum:-1e9,maximum:1e9}});
function freezeTree(value){if(value&&typeof value==='object'){Object.values(value).forEach(freezeTree);Object.freeze(value);}return value;}
freezeTree(PLOT_SCHEMA);
export class PlotValidationError extends Error {
  constructor(message,path='',code='INVALID_PLOT'){super(message);this.name='PlotValidationError';this.code=code;this.path=path;}
}
const fail=(message,path)=>{throw new PlotValidationError(message,path);};
function record(value,path){
  if(!value||typeof value!=='object'||Array.isArray(value)||![Object.prototype,null].includes(Object.getPrototypeOf(value)))fail('绘图配置必须是普通对象',path);
  for(const key of Object.keys(value))if(!Object.hasOwn(Object.getOwnPropertyDescriptor(value,key),'value')||['__proto__','constructor','prototype'].includes(key))fail('绘图配置含有不支持的字段',path);
  return value;
}
function text(value,fallback,max,path){const v=value===undefined?fallback:value;if(typeof v!=='string'||v.length>max)fail(`${path}最多 ${max} 个字符`,path);return v;}
function number(value,fallback,path,limit=PLOT_LIMITS.coordinate){const v=value===undefined?fallback:value;if(typeof v!=='number'||!Number.isFinite(v)||Math.abs(v)>limit)fail(`${path}必须是范围内的有限数值`,path);return Object.is(v,-0)?0:v;}
function boolean(value,fallback,path){const v=value===undefined?fallback:value;if(typeof v!=='boolean')fail(`${path}必须是开关值`,path);return v;}
function integer(value,fallback,min,max,path){const v=number(value,fallback,path,max);if(!Number.isInteger(v)||v<min||v>max)fail(`${path}须为 ${min} 至 ${max} 的整数`,path);return v;}
function span(min,max,path){if(!(max>min)||max-min<Math.max(1e-9,Math.max(Math.abs(min),Math.abs(max))*Number.EPSILON*8))fail(`${path}的上限必须大于下限，且间隔不能过小`,path);}
export function defaultPlot(){return {version:1,title:'函数图',expressions:[{id:'curve_1',label:'正弦曲线',expression:'a * sin(x)',color:'#26785b',visible:true}],parameters:[{name:'a',min:0,max:3,step:0.1,value:1}],xMin:-2*Math.PI,xMax:2*Math.PI,yMin:null,yMax:null,samples:400,height:360,showGrid:true};}
export function plotTemplate(name='function'){
  const plot=defaultPlot(),curve=plot.expressions[0];
  if(name==='interference'){
    const wave=(x,y)=>`amp * (sin(k * sqrt((${x} - gap/2)^2 + ${y}^2) - phase) + sin(k * sqrt((${x} + gap/2)^2 + ${y}^2) - phase)) / 2`;
    return normalizePlot({...plot,title:'双波源干涉',mode:'3d',xMin:-7,xMax:7,yMin:-7,yMax:7,zMin:-2,zMax:2,samples:576,height:420,
      expressions:[
        {...curve,id:'wave_surface',kind:'surface',label:'干涉曲面',expression:wave('x','y'),color:'#458bc1'},
        {...curve,id:'wave_section',kind:'parametric3d',label:'中央剖面（y = 0）',xExpression:'t',expression:'0',zExpression:wave('t','0'),tMin:-7,tMax:7,color:'#ef9743'},
      ],
      parameters:[
        {name:'phase',min:0,max:2*Math.PI,step:Math.PI/24,value:0},
        {name:'gap',min:.5,max:9,step:.1,value:5},
        {name:'k',min:.5,max:3,step:.05,value:1.8},
        {name:'amp',min:0,max:2,step:.05,value:1.35},
      ],
    });
  }
  const templates={function:{title:'函数图',kind:'function',expression:'a * sin(x)'},parametric:{title:'参数曲线',kind:'parametric',expression:'sin(3*t)',xExpression:'cos(2*t)',tMin:0,tMax:2*Math.PI},polar:{title:'极坐标图',kind:'polar',expression:'2*cos(3*t)',tMin:0,tMax:2*Math.PI},implicit:{title:'隐式关系',kind:'implicit',expression:'x^2 + y^2 <= a^2'},surface:{title:'三维曲面',kind:'surface',expression:'a * sin(sqrt(x^2+y^2))'},parametric3d:{title:'空间曲线',kind:'parametric3d',expression:'sin(t)',xExpression:'cos(t)',zExpression:'t/4',tMin:0,tMax:4*Math.PI}};
  const chosen=templates[name];if(!chosen)throw new PlotValidationError('找不到此绘图示例');
  const {title,...fields}=chosen;Object.assign(curve,fields,{label:title});plot.title=title;plot.mode=['surface','parametric3d'].includes(name)?'3d':'2d';plot.yMin=-4;plot.yMax=4;plot.xMin=-4;plot.xMax=4;
  if(name==='parametric3d'){plot.yMin=-2;plot.yMax=2;plot.xMin=-2;plot.xMax=2;}
  return normalizePlot(plot);
}
export function normalizePlot(input){
  const defaults=defaultPlot();if(input===undefined)return defaults;
  const source=record(input,'plot');
  if(source.version!==undefined&&source.version!==1)fail('不支持此绘图版本','version');
  if(source.mode!==undefined&&!['2d','3d'].includes(source.mode))fail('绘图维度须为 2D 或 3D','mode');
  const rawExpressions=source.expressions===undefined?defaults.expressions:source.expressions;
  if(!Array.isArray(rawExpressions)||rawExpressions.length<1||rawExpressions.length>PLOT_LIMITS.curves)fail('请保留 1 至 8 条曲线','expressions');
  const ids=new Set();
  const expressions=rawExpressions.map((value,index)=>{
    record(value,`expressions[${index}]`);
    const id=text(value.id,`curve_${index+1}`,64,'曲线编号');
    if(!/^[A-Za-z_][A-Za-z0-9_-]{0,63}$/.test(id)||['__proto__','constructor','prototype'].includes(id)||ids.has(id))fail('曲线编号无效或重复','expressions');ids.add(id);
    const color=text(value.color,'#26785b',7,'曲线颜色');if(!/^#[\da-f]{6}$/i.test(color))fail('曲线颜色须为六位十六进制颜色','expressions');
    const curve={id,label:text(value.label,`曲线 ${index+1}`,64,'曲线名称'),expression:text(value.expression,'x',512,'公式'),color:color.toLowerCase(),visible:boolean(value.visible,true,'显示曲线')};
    if(value.kind!==undefined){if(typeof value.kind!=='string'||!Object.hasOwn(PLOT_KINDS,value.kind))fail('不支持的绘图类型','kind');curve.kind=value.kind;}
    if(['parametric','polar','parametric3d'].includes(curve.kind)){
      curve.tMin=number(value.tMin,0,'t 下限');curve.tMax=number(value.tMax,2*Math.PI,'t 上限');span(curve.tMin,curve.tMax,'t 范围');
      if(curve.kind!=='polar')curve.xExpression=text(value.xExpression,'cos(t)',512,'x(t)');
      if(curve.kind==='parametric3d')curve.zExpression=text(value.zExpression,'t',512,'z(t)');
    }
    return curve;
  });
  const rawParameters=source.parameters===undefined?defaults.parameters:source.parameters;
  if(!Array.isArray(rawParameters)||rawParameters.length>PLOT_LIMITS.parameters)fail('参数不能超过 12 个','parameters');
  const names=new Set();
  const parameters=rawParameters.map((value,index)=>{
    record(value,`parameters[${index}]`);
    if(!isParameterName(value.name)||names.has(value.name))fail('参数名称无效、重复或与函数名冲突；请使用字母开头的名称','parameters');names.add(value.name);
    const min=number(value.min,0,'参数下限'),max=number(value.max,1,'参数上限');span(min,max,'参数范围');
    const step=number(value.step,.1,'参数步长',2e9),current=number(value.value,min,'参数值');
    if(step<=0||step>max-min)fail('参数步长须大于零且不超过参数范围','parameters');
    if(current<min||current>max)fail('参数值须在参数范围内','parameters');
    return {name:value.name,min,max,step,value:current};
  });
  const xMin=number(source.xMin,defaults.xMin,'x 下限'),xMax=number(source.xMax,defaults.xMax,'x 上限');span(xMin,xMax,'x 范围');
  const yMin=source.yMin===null||source.yMin===undefined?null:number(source.yMin,null,'y 下限');
  const yMax=source.yMax===null||source.yMax===undefined?null:number(source.yMax,null,'y 上限');
  if(yMin!==null&&yMax!==null)span(yMin,yMax,'y 范围');
  const result={version:1,title:text(source.title,defaults.title,120,'图形标题'),expressions,parameters,xMin,xMax,yMin,yMax,samples:integer(source.samples,defaults.samples,32,1600,'采样点数'),height:integer(source.height,defaults.height,240,720,'图形高度'),showGrid:boolean(source.showGrid,defaults.showGrid,'显示网格')};
  if(source.mode!==undefined)result.mode=source.mode;
  if(source.mode==='3d'||source.zMin!==undefined||source.zMax!==undefined){
    result.zMin=source.zMin==null?null:number(source.zMin,null,'z 下限');result.zMax=source.zMax==null?null:number(source.zMax,null,'z 上限');
    if(result.zMin!==null&&result.zMax!==null)span(result.zMin,result.zMax,'z 范围');
  }
  return result;
}
export function validatePlot(input){try{normalizePlot(input);return {valid:true,errors:[]};}catch(error){return {valid:false,errors:[{code:error.code||'INVALID_PLOT',message:error.message,path:error.path||''}]};}}
const errorData=error=>({code:error.code||'FORMULA_ERROR',message:error.message||'公式无法计算'});
function rangeFor(values,plot,warnings){
  let low=-1,high=1;
  if(values.length){
    values.sort((a,b)=>a-b);low=values[0];high=values.at(-1);
    if(values.length>=40){
      const qLow=values[Math.floor((values.length-1)*.02)],qHigh=values[Math.ceil((values.length-1)*.98)],qSpan=qHigh-qLow;
      if(qSpan>0&&((qLow-low)>qSpan*4||(high-qHigh)>qSpan*4)){
        low=qLow;high=qHigh;
        if(plot.yMin===null||plot.yMax===null)warnings.push('自动纵轴已略去极端值；可在调试中指定 y 范围。');
      }
    }
    if(high===low){const pad=Math.max(1,Math.abs(low)*.1);low-=pad;high+=pad;}
    else {const pad=(high-low)*.08;low-=pad;high+=pad;}
  }
  if(plot.yMin!==null)low=plot.yMin;
  if(plot.yMax!==null)high=plot.yMax;
  if(!(high>low)){
    if(plot.yMin!==null&&plot.yMax===null)high=low+Math.max(1,Math.abs(low)*.1);
    else if(plot.yMax!==null&&plot.yMin===null)low=high-Math.max(1,Math.abs(high)*.1);
  }
  return {yMin:low,yMax:high};
}
// Clip to the visible y interval before serializing. SVG never receives unbounded coordinates.
function clip(a,b,low,high){
  if((a.y<low&&b.y<low)||(a.y>high&&b.y>high))return null;
  let from=0,to=1;const dy=b.y-a.y;
  if(dy!==0){const tLow=(low-a.y)/dy,tHigh=(high-a.y)/dy;from=Math.max(0,Math.min(tLow,tHigh));to=Math.min(1,Math.max(tLow,tHigh));}
  if(from>to)return null;
  const point=t=>({x:a.x+(b.x-a.x)*t,y:Math.max(low,Math.min(high,a.y+dy*t))});
  return [from===0?{x:a.x,y:Math.max(low,Math.min(high,a.y))}:point(from),to===1?{x:b.x,y:Math.max(low,Math.min(high,b.y))}:point(to)];
}
function samePoint(a,b){return a&&b&&a.x===b.x&&a.y===b.y;}
export function evaluatePlot(input){
  const plot=normalizePlot(input),warnings=[],errors=[],values=[];
  if(plot.mode==='3d'||plot.expressions.some(curve=>curve.kind&&curve.kind!=='function'))return evaluateAdvancedPlot(plot);
  const scope=Object.fromEntries(plot.parameters.map(parameter=>[parameter.name,parameter.value]));scope.x=0;
  const variables=['x',...plot.parameters.map(parameter=>parameter.name)];
  let outputPoints=0;
  const prepared=plot.expressions.map(expression=>{
    const curve={id:expression.id,label:expression.label,color:expression.color,visible:expression.visible,segments:[],validSamples:0,invalidSamples:0,error:null};
    if(!expression.visible)return {curve};
    let compiled;
    const source=expression.expression.replace(/^\s*(?:y|f\s*\(\s*x\s*\))\s*=\s*/,'').replace(/π/g,' pi ');
    try{compiled=compileExpression(separateCoefficient(source,plot.parameters),{variables,implicitMultiplication:true});}catch(error){curve.error=errorData(error);errors.push({...curve.error,id:curve.id,label:curve.label});return {curve};}
    const sample=x=>{scope.x=x;try{return {x,y:compiled.evaluate(scope)};}catch(error){return {x,y:null};}};
    const samples=Array.from({length:plot.samples},(_,i)=>{
      const x=i===plot.samples-1?plot.xMax:plot.xMin+(plot.xMax-plot.xMin)*i/(plot.samples-1),point=sample(x);
      if(point.y===null)curve.invalidSamples++;else {curve.validSamples++;values.push(point.y);}return point;
    });
    if(!curve.validSamples){curve.error={code:'DOMAIN_ERROR',message:'此 x 范围内没有有效实数值；请检查公式和范围'};errors.push({...curve.error,id:curve.id,label:curve.label});}
    else if(curve.invalidSamples)warnings.push(`${curve.label||'曲线'}：${curve.invalidSamples} 个采样位置无有效实数值，已留空。`);
    return {curve,samples,sample,mayJump:/\b(?:floor|ceil|round|sign)\s*\(/.test(expression.expression)||expression.expression.includes('%')};
  });
  const {yMin,yMax}=rangeFor(values,plot,warnings),ySpan=yMax-yMin;
  for(const {curve,samples,sample,mayJump} of prepared){
    if(!samples||!curve.validSamples)continue;
    let active=null,breaks=0;
    const append=(a,b)=>{
      const clipped=clip(a,b,yMin,yMax);if(!clipped){active=null;return;}
      if(outputPoints+2>PLOT_LIMITS.outputPoints){active=null;return;}
      if(active&&samePoint(active.at(-1),clipped[0])){if(!samePoint(active.at(-1),clipped[1])){active.push(clipped[1]);outputPoints++;}}
      else{active=clipped;curve.segments.push(active);outputPoints+=2;}
    };
    for(let i=1;i<samples.length;i++){
      const a=samples[i-1],b=samples[i];
      if(a.y===null||b.y===null){active=null;continue;}
      const middle=sample(a.x+(b.x-a.x)/2);
      if(middle.y===null){active=null;breaks++;continue;}
      const linear=a.y+(b.y-a.y)/2,deviation=Math.abs(middle.y-linear),jump=Math.abs(b.y-a.y);
      // Midpoint curvature distinguishes a pole from a very steep straight line.
      // Confirm a flat side with quarter samples: a smooth extremum can have
      // equal midpoint/end values and must not be mistaken for a step.
      const halfA=Math.abs(middle.y-a.y),halfB=Math.abs(b.y-middle.y),flatTolerance=jump*1e-9;
      const candidate=jump>Math.max(1e-10,ySpan*1e-7)&&(mayJump||Math.min(halfA,halfB)<flatTolerance);
      let isJump=false;
      if(candidate){
        const quarter=sample(a.x+(b.x-a.x)/4),threeQuarter=sample(a.x+(b.x-a.x)*.75);
        if(quarter.y===null||threeQuarter.y===null){active=null;breaks++;continue;}
        const flatA=Math.abs(quarter.y-a.y)<flatTolerance,flatB=Math.abs(threeQuarter.y-b.y)<flatTolerance;
        isJump=(flatA&&flatB)||(halfA<flatTolerance&&flatA)||(halfB<flatTolerance&&flatB);
      }
      if(deviation>Math.max(ySpan*.6,jump*.35)||isJump){active=null;breaks++;continue;}
      append(a,middle);append(middle,b);
    }
    curve.segments=curve.segments.filter(segment=>segment.length>=2);
    if(breaks)warnings.push(`${curve.label||'曲线'}：不连续或变化过快的位置已断开；可缩小 x 范围检查。`);
  }
  return {plot,xMin:plot.xMin,xMax:plot.xMax,yMin,yMax,curves:prepared.map(item=>item.curve),errors,warnings};
}

/** Bounded grid/parameter sampling; all expressions still go through the arithmetic interpreter. */
function evaluateAdvancedPlot(plot){
  const errors=[],warnings=[],curves=[],zValues=[];
  const yMin=plot.yMin??plot.xMin,yMax=plot.yMax??Math.max(yMin+1,plot.xMax);
  const scope=Object.fromEntries(plot.parameters.map(p=>[p.name,p.value]));
  let pointsLeft=PLOT_LIMITS.outputPoints;
  const compile=(source,variables,prefix='')=>compileExpression(source.replace(prefix?new RegExp(`^\\s*${prefix}\\s*=\\s*`):/$^/,'').replace(/π/g,'pi'),{variables:[...variables,...plot.parameters.map(p=>p.name)],implicitMultiplication:true});
  const attempt=fn=>{try{const p=fn();return Object.entries(p).every(([key,v])=>Number.isFinite(v)&&Math.abs(v)<=(key==='v'?FORMULA_LIMITS.magnitude:PLOT_LIMITS.coordinate))?p:null;}catch{return null;}};
  for(const expression of plot.expressions){
    const kind=expression.kind||(plot.mode==='3d'?'surface':'function');
    const curve={id:expression.id,label:expression.label,color:expression.color,visible:expression.visible,segments:[],regions:[],faces:[],validSamples:0,invalidSamples:0,error:null,kind};
    curves.push(curve);if(!expression.visible)continue;
    const append=segment=>{if(segment.length<2||pointsLeft<segment.length)return;curve.segments.push(segment);pointsLeft-=segment.length;};
    try{
      if(plot.mode!=='3d'&&['surface','parametric3d'].includes(kind))throw new PlotValidationError('此类型需要切换到 3D 视图');
      if(plot.mode==='3d'&&['implicit','polar','parametric'].includes(kind))throw new PlotValidationError('此类型需要使用 2D 视图，空间曲线请选择空间参数曲线');
      if(kind==='function'&&plot.mode!=='3d'){
        const simple=evaluatePlot({...plot,mode:'2d',yMin,yMax,expressions:[{...expression,kind:'function'}]});
        Object.assign(curve,simple.curves[0]);curve.segments=curve.segments.filter(segment=>{if(segment.length>pointsLeft)return false;pointsLeft-=segment.length;return true;});warnings.push(...simple.warnings);errors.push(...simple.errors);continue;
      }
      if(['parametric','parametric3d','polar'].includes(kind)){
        const fy=compile(expression.expression,['t'],kind==='polar'?'r':'y');
        const fx=kind==='polar'?null:compile(expression.xExpression,['t'],'x');
        const fz=kind==='parametric3d'?compile(expression.zExpression,['t'],'z'):null;
        let active=[];const flush=()=>{append(active);active=[];};
        const maxJump=Math.hypot(plot.xMax-plot.xMin,yMax-yMin)*.8;
        for(let i=0;i<plot.samples;i++){
          scope.t=expression.tMin+(expression.tMax-expression.tMin)*i/(plot.samples-1);
          const p=attempt(()=>{const v=fy.evaluate(scope);return kind==='polar'?{x:v*Math.cos(scope.t),y:v*Math.sin(scope.t)}:{x:fx.evaluate(scope),y:v,...(fz?{z:fz.evaluate(scope)}:{})};});
          if(!p){curve.invalidSamples++;flush();continue;}
          curve.validSamples++;if(p.z!==undefined)zValues.push(p.z);
          const prev=active.at(-1);if(prev&&Math.hypot(p.x-prev.x,p.y-prev.y,(p.z??0)-(prev.z??0))>maxJump)flush();
          active.push(p);
        }
        flush();
      }else if(kind==='implicit'){
        const match=expression.expression.match(/^([^=<>]+)(<=|>=|=|<|>)([^=<>]+)$/);
        if(!match)throw new PlotValidationError('隐式关系请写为 x^2 + y^2 = 1，或使用 <、<=、>、>=');
        const left=compile(match[1],['x','y']),right=compile(match[3],['x','y']),relation=match[2];
        const grid=Math.max(24,Math.min(96,Math.round(Math.sqrt(plot.samples)*3))),dx=(plot.xMax-plot.xMin)/grid,dy=(yMax-yMin)/grid;
        const field=[];
        for(let j=0;j<=grid;j++){
          const row=[];scope.y=yMin+j*dy;
          for(let i=0;i<=grid;i++){
            scope.x=plot.xMin+i*dx;const p=attempt(()=>({x:scope.x,y:scope.y,v:left.evaluate(scope)-right.evaluate(scope)}));
            row.push(p);if(p)curve.validSamples++;else curve.invalidSamples++;
          }field.push(row);
        }
        for(let j=0;j<grid;j++)for(let i=0;i<grid;i++){
          const cell=[field[j][i],field[j][i+1],field[j+1][i+1],field[j+1][i]];
          if(cell.some(p=>!p))continue;
          const crossings=[];
          for(let k=0;k<4;k++){
            const a=cell[k],b=cell[(k+1)%4];if((a.v<0)===(b.v<0))continue;
            let low=a,high=b,valid=true;
            for(let k=0;k<8;k++){
              scope.x=(low.x+high.x)/2;scope.y=(low.y+high.y)/2;
              const middle=attempt(()=>({x:scope.x,y:scope.y,v:left.evaluate(scope)-right.evaluate(scope)}));
              if(!middle){valid=false;break;}
              if((middle.v<0)===(low.v<0))low=middle;else high=middle;
            }
            if(!valid)continue;
            const ratio=low.v/(low.v-high.v),cross={x:low.x+(high.x-low.x)*ratio,y:low.y+(high.y-low.y)*ratio};
            scope.x=cross.x;scope.y=cross.y;const check=attempt(()=>({v:left.evaluate(scope)-right.evaluate(scope)}));
            if(check&&Math.abs(check.v)<=Math.max(1e-10,Math.max(Math.abs(a.v),Math.abs(b.v))*.25))crossings.push(cross);
          }
          for(let k=0;k+1<crossings.length;k+=2)append([crossings[k],crossings[k+1]]);
          if(relation!=='='){
            // Cell-centre rasterization makes strict and non-strict boundaries visually identical.
            const middle=cell.reduce((n,p)=>n+p.v,0)/4;
            if((relation.startsWith('<')?middle<=0:middle>=0)&&pointsLeft>=4){curve.regions.push(cell.map(({x,y})=>({x,y})));pointsLeft-=4;}
          }
        }
      }else{
        const fn=compile(expression.expression,['x','y'],'z');
        const grid=Math.max(10,Math.min(40,Math.round(Math.sqrt(plot.samples)))),field=[];
        for(let j=0;j<=grid;j++){
          const row=[];scope.y=yMin+(yMax-yMin)*j/grid;
          for(let i=0;i<=grid;i++){
            scope.x=plot.xMin+(plot.xMax-plot.xMin)*i/grid;
            const p=attempt(()=>({x:scope.x,y:scope.y,z:fn.evaluate(scope)}));row.push(p);
            if(p){curve.validSamples++;zValues.push(p.z);}else curve.invalidSamples++;
          }field.push(row);
        }
        for(let j=0;j<grid;j++)for(let i=0;i<grid;i++){
          const face=[field[j][i],field[j][i+1],field[j+1][i+1],field[j+1][i]];
          if(face.some(p=>!p)||pointsLeft<4)continue;
          if(face.some(p=>(plot.zMin!==null&&plot.zMin!==undefined&&p.z<plot.zMin)||(plot.zMax!==null&&plot.zMax!==undefined&&p.z>plot.zMax)))continue;
          curve.faces.push(face);pointsLeft-=4;
        }
      }
      if(!curve.validSamples)throw Object.assign(new Error('当前范围内没有有效实数值；请检查公式和范围'),{code:'DOMAIN_ERROR'});
      if(curve.invalidSamples)warnings.push(`${curve.label||'图形'}：${curve.invalidSamples} 个采样位置无有效实数值，已留空。`);
    }catch(error){curve.error=errorData(error);errors.push({...curve.error,id:curve.id,label:curve.label});}
  }
  if(pointsLeft<4)warnings.push('已达到绘图点数上限；可减少曲线或采样数量。');
  const zRange=rangeFor(zValues,{yMin:plot.zMin??null,yMax:plot.zMax??null},[]);
  return {plot,xMin:plot.xMin,xMax:plot.xMax,yMin,yMax,zMin:zRange.yMin,zMax:zRange.yMax,curves,errors,warnings};
}
