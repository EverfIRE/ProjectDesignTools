import test from 'node:test';
import assert from 'node:assert/strict';
import {defaultPlot,normalizePlot,evaluatePlot,PLOT_LIMITS,plotTemplate} from '../public/core/plot.js';
import {renderPlot,renderPlotSvg} from '../public/plot-view.js';
const model=(kind,expression,extra={})=>({...defaultPlot(),parameters:[],xMin:-2,xMax:2,yMin:-2,yMax:2,expressions:[{id:'f',label:'图形',expression,color:'#26785b',visible:true,kind,...extra}]});

test('advanced plot: parametric and polar circles preserve both coordinates',()=>{
  for(const p of [model('parametric','sin(t)',{xExpression:'cos(t)',tMin:0,tMax:2*Math.PI}),model('polar','1',{tMin:0,tMax:2*Math.PI})]){
    const r=evaluatePlot(p),points=r.curves[0].segments.flat();
    assert.equal(r.errors.length,0);assert.ok(points.length>100);
    assert.ok(points.every(p=>Math.abs(p.x*p.x+p.y*p.y-1)<1e-8));
  }
});
test('advanced plot: implicit circle and inequality have bounded contour and region geometry',()=>{
  for(const expression of ['x^2+y^2=1','x^2+y^2<=1']){
    const r=evaluatePlot(model('implicit',expression)),c=r.curves[0];
    assert.equal(r.errors.length,0);assert.ok(c.segments.length>30);
    assert.ok(c.segments.flat().every(p=>Math.abs(p.x*p.x+p.y*p.y-1)<.02));
    if(expression.includes('<'))assert.ok(c.regions.length>0);
    assert.ok(c.segments.flat().length<=PLOT_LIMITS.outputPoints);
  }
});
test('advanced plot: 3D surfaces and curves carry finite z geometry and survive canonicalization',()=>{
  const p={...model('surface','sin(x)*cos(y)'),mode:'3d',zMin:-2,zMax:2};
  assert.equal(normalizePlot(p).mode,'3d');assert.equal(normalizePlot(p).expressions[0].kind,'surface');
  const r=evaluatePlot(p);assert.equal(r.errors.length,0);assert.ok(r.curves[0].faces.length>100);
  assert.ok(r.curves[0].faces.flat().every(p=>Number.isFinite(p.z)&&Math.abs(p.z)<=1));
  const helix=evaluatePlot({...model('parametric3d','sin(t)',{xExpression:'cos(t)',zExpression:'t/4',tMin:0,tMax:4*Math.PI}),mode:'3d'});
  assert.equal(helix.errors.length,0);assert.ok(helix.curves[0].segments.flat().some(p=>p.z>3));
  const svg=renderPlotSvg(r);assert.match(svg,/data-plot-dimension="3d"/);assert.match(svg,/<polygon/);assert.doesNotMatch(svg,/NaN|Infinity/);
});
test('advanced plot: malformed relation and 3D domains fail explicitly without source execution',()=>{
  assert.throws(()=>normalizePlot({...defaultPlot(),mode:'4d'}));
  assert.throws(()=>normalizePlot(model('parametric','t',{tMin:2,tMax:1})));
  for(const expression of ['x=1=2','globalThis.alert(1)','x.constructor'])assert.ok(evaluatePlot(model('implicit',expression)).errors.length);
  const bad=evaluatePlot({...model('surface','sqrt(-abs(x)-1)'),mode:'3d'});assert.equal(bad.errors[0].code,'DOMAIN_ERROR');
});
test('advanced plot: mathematical multiplication is accepted without changing strict interpreter callers',()=>{
  const p=model('function','y = 2x + 3sin(x)');const r=evaluatePlot(p);assert.equal(r.errors.length,0);
  assert.ok(r.curves[0].segments.flat().every(p=>Math.abs(p.y-(2*p.x+3*Math.sin(p.x)))<.002));
});
test('advanced plot: implicit poles and finite step jumps do not become false zero contours',()=>{
  for(const expression of ['1/(x-0.0137)=0','sign(x-0.0137)=0']){
    const r=evaluatePlot(model('implicit',expression));assert.equal(r.errors.length,0);assert.equal(r.curves[0].segments.length,0);
  }
});
test('advanced plot: editor exposes dimensional controls, templates and view reset',()=>{
  const html=renderPlot({...model('surface','x*y'),mode:'3d'},{editor:true,editable:true});
  assert.match(html,/data-plot-field="mode"/);assert.match(html,/data-curve-field="kind"/);
  assert.match(html,/data-plot-action="view-reset"/);assert.match(html,/data-plot-template/);
});

test('dual-source interference combines a surface and an animated center section',()=>{
  const plot=plotTemplate('interference'),original=evaluatePlot(plot);
  assert.deepEqual(original.errors,[]);
  assert.equal(plot.mode,'3d');
  assert.ok(original.curves[0].faces.length>200);
  assert.ok(original.curves[1].segments.flat().every(p=>p.y===0));
  assert.ok(original.curves[1].segments.flat().length>30);
  const later=evaluatePlot({...plot,parameters:plot.parameters.map(p=>p.name==='phase'?{...p,value:1.5}:p)});
  assert.notDeepEqual(later.curves[0].faces,original.curves[0].faces);
  assert.notDeepEqual(later.curves[1].segments,original.curves[1].segments);
  assert.match(renderPlot(plot),/data-plot-rate/);
  assert.match(renderPlot(plot),/data-plot-loop/);
});
