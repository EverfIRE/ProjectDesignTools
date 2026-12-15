import test from 'node:test';
import assert from 'node:assert/strict';
const plot = await import('../public/core/plot.js').catch(error => {if(error.code==='ERR_MODULE_NOT_FOUND')return {};throw error;});
const session = await import('../public/core/plot-session.js').catch(error => {if(error.code==='ERR_MODULE_NOT_FOUND')return {};throw error;});
function call(name,...args) { assert.equal(typeof plot[name],'function',`${name} implements plot data`);return plot[name](...args); }
function config(expression='x',overrides={}) { return {...call('defaultPlot'),expressions:[{id:'f',label:'函数',expression,color:'#26785b',visible:true}],parameters:[],xMin:-2,xMax:2,...overrides}; }

test('plot: defaults and schema are canonical, independent and bounded', () => {
  const a=call('defaultPlot'),b=call('normalizePlot',undefined);
  assert.deepEqual(a,b);a.parameters[0].value=2;assert.notEqual(a.parameters[0].value,b.parameters[0].value);
  assert.equal(plot.PLOT_SCHEMA.properties.version.const,1);
  assert.deepEqual(call('validatePlot',b),{valid:true,errors:[]});
  const clean=call('normalizePlot',{...b,unused:'drop'});assert.equal(Object.hasOwn(clean,'unused'),false);
  for(const bad of [null,{...b,version:2},{...b,xMin:b.xMax},{...b,xMax:Infinity},{...b,yMin:2,yMax:1},{...b,samples:1e9},{...b,samples:2.5},{...b,height:2000},{...b,expressions:Array(9).fill(b.expressions[0])},{...b,expressions:[{...b.expressions[0],color:'url(javascript:x)'}]},{...b,expressions:[{...b.expressions[0],expression:'x'.repeat(513)}]}]) {
    assert.throws(()=>call('normalizePlot',bad));assert.equal(call('validatePlot',bad).valid,false);
  }
});

test('plot: parameter names, numeric ranges and duplicate identities are validated', () => {
  const b=call('defaultPlot'),p=b.parameters[0];
  for(const bad of [{name:'x'},{name:'sin'},{name:'constructor'},{name:'__proto__'},{name:'a.b'},{name:'a'.repeat(33)},{step:0},{value:4},{value:'a+1'},{min:3,max:3}])assert.throws(()=>call('normalizePlot',{...b,parameters:[{...p,...bad}]}));
  assert.throws(()=>call('normalizePlot',{...b,parameters:[p,p]}));
  assert.throws(()=>call('normalizePlot',{...b,expressions:[b.expressions[0],b.expressions[0]]}));
  assert.throws(()=>call('normalizePlot',{...b,parameters:[Object.assign(Object.create({name:'a'}),p)]}));
});

test('plot: numerical sampling applies parameter values and explicit ranges', () => {
  const result=call('evaluatePlot',config('a*x',{parameters:[{name:'a',min:0,max:5,step:.1,value:2}],yMin:-5,yMax:5,samples:101}));
  assert.equal(result.errors.length,0);assert.equal(result.curves[0].validSamples,101);
  assert.equal(result.yMin,-5);assert.equal(result.yMax,5);
  const points=result.curves[0].segments.flat();
  assert.ok(points.length>=101);assert.ok(points.every(p=>Math.abs(p.y-2*p.x)<1e-10));
  assert.equal(points[0].x,-2);assert.equal(points.at(-1).x,2);
});

test('plot: singularities and jumps do not create lines between branches', () => {
  for(const expression of ['1/x','1/(x-0.0137)','tan(x)']) {
    const result=call('evaluatePlot',config(expression,{xMin:-2,xMax:2,yMin:-10,yMax:10,samples:200}));
    assert.ok(result.curves[0].segments.length>=2,expression);
    const pole=expression==='1/(x-0.0137)'?.0137:0;
    if(expression!=='tan(x)')assert.ok(result.curves[0].segments.every(segment=>!(segment[0].x<pole&&segment.at(-1).x>pole)),expression);
    assert.ok(result.curves[0].segments.flat().every(p=>Number.isFinite(p.x)&&p.y>=-10-1e-9&&p.y<=10+1e-9));
  }
  const linear=call('evaluatePlot',config('100000000*x',{yMin:-1,yMax:1,samples:200}));
  assert.equal(linear.curves[0].segments.length,1,'a steep continuous line remains visible');
});

test('plot: smooth cosine stays connected while finite step jumps are separated', () => {
  const cosine=call('evaluatePlot',{...call('defaultPlot'),expressions:[{id:'f',label:'余弦',expression:'cos(x)',color:'#26785b',visible:true}]});
  assert.equal(cosine.curves[0].segments.length,1);assert.deepEqual(cosine.warnings,[]);
  for(const expression of ['sign(x)','floor(x)','ceil(x)','round(x)']){
    const result=call('evaluatePlot',config(expression,{samples:400}));
    assert.ok(result.curves[0].segments.length>1,expression);
    assert.ok(result.curves[0].segments.every(segment=>segment.every(point=>point.y===segment[0].y)),expression);
  }
});

test('plot: invalid domains make gaps and formula errors are rendered data', () => {
  const sqrt=call('evaluatePlot',config('sqrt(x)',{samples:101}));
  assert.equal(sqrt.errors.length,0);assert.equal(sqrt.curves[0].invalidSamples,50);
  assert.ok(sqrt.curves[0].segments.flat().every(p=>p.x>=0));assert.ok(sqrt.warnings.length);
  const bad=call('evaluatePlot',config('a+x'));
  assert.equal(bad.errors[0].code,'UNKNOWN_NAME');assert.equal(bad.curves[0].segments.length,0);
  const noDomain=call('evaluatePlot',config('sqrt(-abs(x)-1)'));
  assert.equal(noDomain.errors[0].code,'DOMAIN_ERROR');
  assert.ok(Number.isFinite(noDomain.yMin)&&noDomain.yMax>noDomain.yMin);
  const hidden=call('evaluatePlot',config('x',{expressions:[{id:'f',label:'隐藏',expression:'x',color:'#26785b',visible:false}]}));
  assert.equal(hidden.curves[0].segments.length,0);
});

test('plot: automatic range and worst-case output stay finite and bounded', () => {
  const result=call('evaluatePlot',config('1/x',{samples:1600}));
  assert.ok(result.yMax-result.yMin<200);assert.ok(result.warnings.some(w=>w.includes('自动')));
  const huge=call('evaluatePlot',config('exp(x)',{xMin:-1000,xMax:1000,samples:1600}));
  assert.ok(Number.isFinite(huge.yMin)&&Number.isFinite(huge.yMax)&&huge.yMax>huge.yMin);
  assert.ok(huge.curves.flatMap(c=>c.segments.flat()).length<=plot.PLOT_LIMITS.outputPoints);
});

test('plot session: reader adjustment is ephemeral and cannot call persistence', async () => {
  assert.equal(typeof session.createPlotSession,'function');
  const original=call('defaultPlot');let saves=0;
  const s=session.createPlotSession(original,{onSave:()=>saves++});
  s.setParameter('a',2);assert.equal(s.getPlot().parameters[0].value,2);assert.equal(original.parameters[0].value,1);
  assert.equal(s.getDefaultPlot().parameters[0].value,1);assert.equal(saves,0);
  await assert.rejects(()=>s.save(),/权限|只读/);assert.equal(saves,0);
  s.reset();assert.equal(s.getPlot().parameters[0].value,1);
});

test('plot session: failed save preserves draft, successful save updates only the captured defaults', async () => {
  assert.equal(typeof session.createPlotSession,'function');
  const original=call('defaultPlot');let reject=true;let release;
  const s=session.createPlotSession(original,{editable:true,onSave:async()=>{if(reject)throw Error('服务暂不可用');await new Promise(resolve=>{release=resolve;});}});
  s.setParameter('a',2);await assert.rejects(()=>s.save(),/服务暂不可用/);
  assert.equal(s.getPlot().parameters[0].value,2);assert.equal(s.getDefaultPlot().parameters[0].value,1);
  reject=false;const saved=s.save();s.setParameter('a',2.5);release();await saved;
  assert.equal(s.getDefaultPlot().parameters[0].value,2);assert.equal(s.getPlot().parameters[0].value,2.5);
  s.reset();assert.equal(s.getPlot().parameters[0].value,2);
});
