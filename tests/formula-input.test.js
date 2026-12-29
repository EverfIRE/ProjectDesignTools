import test from 'node:test';
import assert from 'node:assert/strict';
import { formatFormula, formulaPlot, parameterNames, plotExpression, sliderDefaults, unwrapFormula } from '../public/core/formula-input.js';
import { equationRanges } from '../public/core/markdown-math.js';
import { renderEquation } from '../public/core/wiki-render.js';
import { wikiPageSyntax } from '../public/core/wiki-links.js';
import { compileExpression } from '../public/core/formula.js';
import { evaluatePlot } from '../public/core/plot.js';

test('pasted formulas preserve delimiter style and prevent premature fence termination',()=>{
  for(const source of ['$x$','\\(x\\)','$$\nx\n$$','\\[\nx\n\\]','~~~~KaTeX\nx\n~~~~','~~~asciimath\nx\n~~~']){
    const original=unwrapFormula(source.replaceAll('\n','\r\n'));
    assert.equal(original.text,'x');
    assert.equal(formatFormula('x',{...original,original}),source);
  }
  assert.throws(()=>formatFormula('a\nb',{display:false}),/独立/);
  assert.throws(()=>formatFormula('a\n~~~\nb',{ascii:true,original:{fence:'~~~'}}),/围栏/);
  assert.throws(()=>formatFormula(' '.repeat(5),{}),/请输入/);
});

test('editing offsets distinguish adjacent duplicates, links, code, tables and CRLF',()=>{
  const source=['行内 $x$、**$x$**','[[id|$ignored$]]','~~~js','$x$','~~~','','| 公式 | 值 |','|---|---|','| $y$ | $x$ |','','~~~asciimath','sqrt(x)','~~~','','- $z$'].join('\r\n');
  const ranges=equationRanges(source,[wikiPageSyntax]);
  assert.deepEqual(ranges.map(r=>source.slice(r.start,r.end)),['$x$','$x$','$y$','$x$','~~~asciimath\r\nsqrt(x)\r\n~~~','$z$']);
  assert.equal(ranges[1].start,source.indexOf('**')+2);
});

test('math notation translates to numerical functions including nested fractions and coefficients',()=>{
  for(const [source,expected] of [
    ['y=ax+b',3],['f(x) = a x^{2} + b',5],['y = ax² − 3x + 1',-1],
    ['\\[y=\\frac{\\sqrt{x^{2}+5}}{\\frac{1}{2}}\\]',6],
    ['\\sin x + b',Math.sin(2)+1],['\\cos 2x',Math.cos(4)],['\\sin(x)^2',Math.sin(2)**2],
    ['y=3\\cdot\\pi x',6*Math.PI],['y=\\ln\\left(x\\right)',Math.log(2)],
    ['y=a_{1} x+b_2',3],['y=5',5],['x×2÷4',1],
    ['\\sin^2 x + \\cos^{2}(x)',1],['\\sqrt[3]{x^3}',2],
    ['\\left|x-5\\right|',3],['\\lvert x-5 \\rvert',3],
    [renderEquation('sqrt(x^2+5)/2',{ascii:true}).tex,1.5],
    [renderEquation('y = a sin(x) + b',{ascii:true}).tex,Math.sin(2)+1],
  ]){
    const plot=formulaPlot(source);
    const scope={x:2,...Object.fromEntries(plot.parameters.map(p=>[p.name,p.value]))};
    const result=compileExpression(plot.expressions[0].expression,{variables:Object.keys(scope),implicitMultiplication:true}).evaluate(scope);
    assert.ok(Math.abs(result-expected)<1e-10,source+' yielded '+result);
    assert.deepEqual(evaluatePlot(plot).errors,[]);
  }
});

test('suggestions keep declared names, ignore coordinates, constants, exponents and built-ins',()=>{
  const curves=[{expression:'y=ax+b+1e-4*max(x,pi)'},{kind:'surface',expression:'z=amp*sin(k*x+y)'},{kind:'parametric3d',expression:'t+phase',xExpression:'k*cos(t)',zExpression:'phase+height'}];
  assert.deepEqual(parameterNames(curves,[{name:'b'}]),['a','amp','k','phase','height']);
  assert.deepEqual(parameterNames([{expression:'ax+b'}],[{name:'ax'}]),['b']);
  assert.equal(plotExpression('ax + max(x,1)',[{name:'ax'}]),'ax + max(x,1)');
  const plot=formulaPlot('y=ax+b');
  plot.expressions[0].expression='ax+b';
  assert.deepEqual(evaluatePlot(plot).errors,[]);
  plot.parameters=[sliderDefaults('ax'),sliderDefaults('b')];
  assert.deepEqual(evaluatePlot(plot).errors,[]);
});

test('unsupported notation, malformed input and excessive work never become executable plots',()=>{
  for(const source of ['a+b','x+y','y = \\int_0^x t dt','\\sum_{i=1}^x i','\\frac{x}','x + (','x + window','globalThis.fn(x)','\\unknown{x}','x'.repeat(513),'{'.repeat(40)+'x'+'}'.repeat(40),'x+a+b+c+d+f+g+h+i+j+k+l+m+n']){
    assert.throws(()=>formulaPlot(source),undefined,source);
  }
});
