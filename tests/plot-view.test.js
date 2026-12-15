import test from 'node:test';
import assert from 'node:assert/strict';
import {defaultPlot} from '../public/core/plot.js';
const view=await import('../public/plot-view.js').catch(error=>{if(error.code==='ERR_MODULE_NOT_FOUND')return {};throw error;});
test('plot view: pure reading render includes a visible SVG, axes, formulas and parameters',()=>{
  assert.equal(typeof view.renderPlot,'function');const html=view.renderPlot(defaultPlot());
  assert.match(html,/<svg[^>]*role="img"/);assert.match(html,/formula-plot__curve/);assert.match(html,/x 下限/);assert.match(html,/a \* sin\(x\)/);assert.match(html,/type="range"/);assert.match(html,/调试/);assert.doesNotMatch(html,/NaN|Infinity/);
  assert.doesNotMatch(html,/<script|<iframe|https?:\/\//);
});
test('plot view: untrusted text is escaped in visible content and JSON attributes',()=>{
  assert.equal(typeof view.renderPlot,'function');const plot=defaultPlot();plot.title='<img src=x onerror=alert(1)>';plot.expressions[0].label='" onmouseover="alert(2)';plot.expressions[0].expression='<script>alert(3)</script>';
  const html=view.renderPlot(plot);assert.doesNotMatch(html,/<img|<script| onmouseover="alert/);assert.match(html,/&lt;img/);assert.match(html,/公式|字符/);
});
test('plot view: malformed geometry returns a usable error, editor controls require explicit option',()=>{
  assert.equal(typeof view.renderPlot,'function');assert.match(view.renderPlot({...defaultPlot(),height:1e12}),/绘图配置/);
  assert.doesNotMatch(view.renderPlot(defaultPlot()),/data-plot-action="save"/);
  assert.match(view.renderPlot(defaultPlot(),{editable:true,editor:true}),/data-plot-action="save"/);
});
