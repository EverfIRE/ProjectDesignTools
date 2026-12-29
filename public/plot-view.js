import {defaultPlot,normalizePlot,evaluatePlot,plotTemplate,PLOT_LIMITS,PLOT_KINDS} from './core/plot.js';
import {parameterNames,plotExpression,sliderDefaults} from './core/formula-input.js';
import {createPlotSession} from './core/plot-session.js';
import {esc as escape} from './core/escape-html.js';
import {createDraftUndo,undoShortcut,nativeTextUndo} from './draft-undo.js';


const mounts=new WeakMap();
const palette=['#26785b','#3f6fba','#bd7042','#9860b5','#b84e6b','#3f8c96','#a5822b','#666c78'];
const checked=value=>value?' checked':'';
const number=value=>Number.isFinite(value)?String(value):'';
const compact=value=>{if(!Number.isFinite(value))return '';if(Math.abs(value)<1e-14)return '0';return Math.abs(value)>=1e5||(Math.abs(value)>0&&Math.abs(value)<.001)?value.toExponential(2):String(Number(value.toPrecision(5)));};
const coordinate=value=>Number.isFinite(value)?Number(value.toFixed(2)):0;

function ticks(min,max){
  const span=max-min;
  if(!Number.isFinite(span)||span<=0)return [];
  const raw=span/6,base=10**Math.floor(Math.log10(raw));
  const step=[1,2,5,10].map(value=>value*base).find(value=>value>=raw)||base*10;
  if(!Number.isFinite(step)||step<=0)return [];
  const first=Math.ceil(min/step)*step,result=[];
  for(let i=0;i<9;i++){const value=first+i*step;if(value>max+step*1e-8)break;if(value>=min-step*1e-8)result.push(Math.abs(value)<step*1e-8?0:value);}
  return result;
}

/** A complete accessible vector chart. Values have already been clipped by the core. */
export function renderPlotSvg(result,{width=900,height=result.plot.height,camera}={}){
  width=Math.max(280,Math.min(2400,Number(width)||900));
  height=Math.max(PLOT_LIMITS.heightMin,Math.min(PLOT_LIMITS.heightMax,Number(height)||360));
  if(result.plot.mode==='3d')return render3d(result,{width,height,camera});
  const left=62,right=24,top=22,bottom=40,w=width-left-right,h=height-top-bottom;
  const sx=x=>left+(x-result.xMin)/(result.xMax-result.xMin)*w;
  const sy=y=>top+(result.yMax-y)/(result.yMax-result.yMin)*h;
  const xt=ticks(result.xMin,result.xMax),yt=ticks(result.yMin,result.yMax);
  const grid=result.plot.showGrid?`${xt.map(x=>`<line x1="${coordinate(sx(x))}" y1="${top}" x2="${coordinate(sx(x))}" y2="${height-bottom}"/>`).join('')}${yt.map(y=>`<line x1="${left}" y1="${coordinate(sy(y))}" x2="${width-right}" y2="${coordinate(sy(y))}"/>`).join('')}`:'';
  const xAxis=result.yMin<=0&&result.yMax>=0?sy(0):height-bottom;
  const yAxis=result.xMin<=0&&result.xMax>=0?sx(0):left;
  const paths=result.curves.filter(curve=>curve.visible).map(curve=>`${(curve.regions||[]).map(region=>`<polygon points="${region.map(p=>`${coordinate(sx(p.x))},${coordinate(sy(p.y))}`).join(' ')}" fill="${escape(curve.color)}" fill-opacity=".15"/>`).join('')}${curve.segments.map(segment=>segment.length>1?`<path class="formula-plot__curve" d="${segment.map((point,index)=>`${index?'L':'M'}${coordinate(sx(point.x))},${coordinate(sy(point.y))}`).join(' ')}" stroke="${escape(curve.color)}" fill="none" vector-effect="non-scaling-stroke"/>`:'').join('')}`).join('');
  const description=`${result.plot.title||'函数图'}，横轴 ${compact(result.xMin)} 至 ${compact(result.xMax)}，纵轴 ${compact(result.yMin)} 至 ${compact(result.yMax)}`;
  return `<svg class="formula-plot__svg" viewBox="0 0 ${coordinate(width)} ${height}" width="100%" height="${height}" role="img" aria-label="${escape(description)}"><title>${escape(result.plot.title||'函数图')}</title><desc>${escape(description)}。侧栏列出函数表达式和可调整参数。</desc><rect class="formula-plot__plot-area" x="${left}" y="${top}" width="${coordinate(w)}" height="${h}"/><g class="formula-plot__grid">${grid}</g><g class="formula-plot__axes"><line x1="${left}" y1="${coordinate(xAxis)}" x2="${width-right}" y2="${coordinate(xAxis)}"/><line x1="${coordinate(yAxis)}" y1="${top}" x2="${coordinate(yAxis)}" y2="${height-bottom}"/></g><g class="formula-plot__ticks">${xt.map(x=>`<text x="${coordinate(sx(x))}" y="${height-bottom+21}" text-anchor="middle">${escape(compact(x))}</text>`).join('')}${yt.map(y=>`<text x="${left-10}" y="${coordinate(sy(y)+4)}" text-anchor="end">${escape(compact(y))}</text>`).join('')}<text class="formula-plot__axis-label" x="${width-right+9}" y="${height-bottom+3}">x</text><text class="formula-plot__axis-label" x="${left-6}" y="${top-8}">y</text></g><svg x="${left}" y="${top}" width="${coordinate(w)}" height="${h}" viewBox="${left} ${top} ${coordinate(w)} ${h}" overflow="hidden"><g class="formula-plot__curves">${paths}</g></svg></svg>`;
}

function render3d(result,{width,height,camera={yaw:-.65,pitch:.55,zoom:1}}){
  const c={yaw:-.65,pitch:.55,zoom:1,...camera},size=Math.min(width,height)*.3*c.zoom;
  const normalize=p=>({x:2*(p.x-result.xMin)/(result.xMax-result.xMin)-1,y:2*(p.y-result.yMin)/(result.yMax-result.yMin)-1,z:2*((p.z??0)-result.zMin)/(result.zMax-result.zMin)-1});
  const project=p=>{
    const n=normalize(p),x=n.x*Math.cos(c.yaw)-n.y*Math.sin(c.yaw),depth=n.x*Math.sin(c.yaw)+n.y*Math.cos(c.yaw);
    return {x:width/2+x*size,y:height/2+(depth*Math.sin(c.pitch)-n.z*Math.cos(c.pitch))*size,depth:depth*Math.cos(c.pitch)+n.z*Math.sin(c.pitch)};
  };
  const points=face=>face.map(p=>{const q=project(p);return `${coordinate(q.x)},${coordinate(q.y)}`;}).join(' ');
  const faces=result.curves.filter(c=>c.visible).flatMap(curve=>(curve.faces||[]).map(face=>({face,color:curve.color,depth:face.reduce((v,p)=>v+project(p).depth,0)/face.length})));
  faces.sort((a,b)=>a.depth-b.depth);
  const mesh=faces.map(({face,color})=>`<polygon class="formula-plot__surface" points="${points(face)}" fill="${escape(color)}" fill-opacity=".62" stroke="${escape(color)}" stroke-opacity=".5" stroke-width=".5"/>`).join('');
  const paths=result.curves.filter(c=>c.visible).map(curve=>curve.segments.map(segment=>`<polyline class="formula-plot__curve" points="${points(segment)}" fill="none" stroke="${escape(curve.color)}"/>`).join('')).join('');
  const origin={x:Math.max(result.xMin,Math.min(result.xMax,0)),y:Math.max(result.yMin,Math.min(result.yMax,0)),z:Math.max(result.zMin,Math.min(result.zMax,0))};
  const axes=['x','y','z'].map((axis,i)=>{
    const min=result[`${axis}Min`],max=result[`${axis}Max`],a=project({...origin,[axis]:min}),b=project({...origin,[axis]:max});
    return `<line x1="${coordinate(a.x)}" y1="${coordinate(a.y)}" x2="${coordinate(b.x)}" y2="${coordinate(b.y)}" stroke="${['#c65f50','#488c60','#527ec1'][i]}"/><text x="${coordinate(b.x+8)}" y="${coordinate(b.y-6)}">${axis} ${escape(compact(max))}</text><text x="${coordinate(a.x-10)}" y="${coordinate(a.y+13)}">${escape(compact(min))}</text>`;
  }).join('');
  let grid='';if(result.plot.showGrid){
    for(let i=0;i<=8;i++){
      const x=result.xMin+(result.xMax-result.xMin)*i/8,y=result.yMin+(result.yMax-result.yMin)*i/8;
      grid+=`<polyline points="${points([{x,y:result.yMin,z:origin.z},{x,y:result.yMax,z:origin.z}])}"/><polyline points="${points([{x:result.xMin,y,z:origin.z},{x:result.xMax,y,z:origin.z}])}"/>`;
    }
  }
  return `<svg class="formula-plot__svg" data-plot-dimension="3d" viewBox="0 0 ${width} ${height}" width="100%" height="${height}" role="img" aria-label="${escape(result.plot.title)}，3D 图形"><title>${escape(result.plot.title)} · 3D</title><desc>拖动旋转，滚轮缩放。横轴 x，纵轴 y，高度 z。</desc><rect width="100%" height="100%" fill="#fff" class="formula-plot__plot-area"/><g class="formula-plot__grid" fill="none">${grid}</g><g>${mesh}${paths}</g><g class="formula-plot__ticks">${axes}</g></svg>`;
}

function renderLegend(plot){
  return plot.expressions.map(curve=>{
    const parametric=['parametric','parametric3d'].includes(curve.kind);
    const parts=parametric?['x = '+curve.xExpression,'y = '+curve.expression]:[curve.expression||'未填写表达式'];
    if(curve.kind==='parametric3d')parts.push('z = '+curve.zExpression);
    const formula=parts.join('\n');
    return `<div class="formula-plot__legend-item">
      <div class="formula-plot__legend-heading"><label><input type="checkbox" data-plot-visible="${escape(curve.id)}"${checked(curve.visible)} aria-label="显示${escape(curve.label||curve.expression||'此曲线')}">
        <span class="formula-plot__swatch" style="background:${escape(curve.color)}"></span>
        <span class="formula-plot__legend-name">${escape(curve.label||'函数')}</span>
      </label><button type="button" data-plot-action="locate" data-curve="${escape(curve.id)}" aria-label="修改公式 ${escape(curve.label||'函数')}">修改</button></div>
      ${formula.length>26||parametric
        ?`<details><summary title="展开或收起公式"><code>${escape(formula)}</code></summary></details>`
        :`<code>${escape(formula)}</code>`}
    </div>`;
  }).join('');
}
function renderParameters(plot){return plot.parameters.map(parameter=>`<div class="formula-plot__parameter"><label class="formula-plot__parameter-name">${escape(parameter.name)}</label><input type="range" data-plot-slider="${escape(parameter.name)}" min="${number(parameter.min)}" max="${number(parameter.max)}" step="${number(parameter.step)}" value="${number(parameter.value)}" aria-label="参数 ${escape(parameter.name)}"><input type="number" data-plot-number="${escape(parameter.name)}" min="${number(parameter.min)}" max="${number(parameter.max)}" step="${number(parameter.step)}" value="${number(parameter.value)}" aria-label="参数 ${escape(parameter.name)} 的数值"><span class="formula-plot__parameter-range">${escape(compact(parameter.min))} 至 ${escape(compact(parameter.max))} <button type="button" data-plot-animate="${escape(parameter.name)}" aria-label="播放参数 ${escape(parameter.name)}">播放</button></span></div>`).join('');}
function renderIssues(result){
  const errors=result.curves.filter(curve=>curve.error).map(curve=>`${curve.label||curve.id}：${curve.error.message}`);
  const warnings=result.warnings.map(item=>typeof item==='string'?item:item.message);
  const items=[...errors.map(message=>`<p class="formula-plot__issue formula-plot__issue--error">${escape(message)}</p>`),...warnings.map(message=>`<p class="formula-plot__issue">${escape(message)}</p>`)];
  if(items.length<2)return items.join('');
  const counts=[errors.length&&`${errors.length} 条错误`,warnings.length&&`${warnings.length} 条绘图提示`].filter(Boolean);
  return `<details><summary class="formula-plot__issue${errors.length?' formula-plot__issue--error':''}">${counts.join(' · ')}</summary>${items.join('')}</details>`;
}
function field(label,name,value,{type='number',placeholder='',min,max,step='any'}={}){
  return `<label class="formula-plot__field"><span>${escape(label)}</span><input data-plot-field="${escape(name)}" type="${type}" value="${escape(value===null?'':value)}"${placeholder?` placeholder="${escape(placeholder)}"`:''}${min!==undefined?` min="${min}"`:''}${max!==undefined?` max="${max}"`:''}${type==='number'?` step="${step}"`:''}${type==='text'?' maxlength="120"':''}></label>`;
}
function curveRow(curve){
  const kind=curve.kind||'function';
  const expressionField=(label,key,value)=>`<label class="formula-plot__field formula-plot__expression"><span>${label}</span><textarea data-curve-field="${key}" rows="2" maxlength="${PLOT_LIMITS.expressionLength}" spellcheck="false" autocomplete="off">${escape(value??'')}</textarea></label>`;
  const parametric=['parametric','parametric3d'].includes(kind);
  const label=kind==='implicit'?'关系式':kind==='surface'?'z(x,y) =':kind==='polar'?'r(t) =':parametric?'y(t) =':'y =';
  return `<div class="formula-plot__curve-row" data-plot-curve-row data-id="${escape(curve.id)}">
    <div class="formula-plot__curve-title">
      <input type="color" aria-label="曲线颜色" data-curve-field="color" value="${escape(curve.color)}">
      <input type="text" aria-label="曲线名称" data-curve-field="label" value="${escape(curve.label)}" maxlength="64" placeholder="名称">
      <label class="formula-plot__check"><input type="checkbox" data-curve-field="visible"${checked(curve.visible)}>显示</label>
      <button type="button" class="formula-plot__remove" data-plot-action="remove-curve" aria-label="移除${escape(curve.label||'函数')}">移除</button>
    </div>
    ${parametric?expressionField('x(t) =','xExpression',curve.xExpression??'cos(t)'):''}
    ${expressionField(label,'expression',curve.expression)}
    ${kind==='parametric3d'?expressionField('z(t) =','zExpression',curve.zExpression??'t'):''}
    <div class="formula-plot__feedback" data-curve-feedback hidden></div>
    <label class="formula-plot__field formula-plot__kind"><span>类型</span><select data-curve-field="kind">${Object.entries(PLOT_KINDS).map(([value,label])=>`<option value="${value}"${kind===value?' selected':''}>${label}</option>`).join('')}</select></label>
    ${parametric||kind==='polar'?['tMin','tMax'].map((key,i)=>`<label class="formula-plot__field"><span>t ${i?'上限':'下限'}</span><input type="number" step="any" data-curve-field="${key}" value="${curve[key]??(i?2*Math.PI:0)}"></label>`).join(''):''}
  </div>`;
}
function parameterRow(parameter){
  const input=(label,key)=>`<input aria-label="${label}" data-parameter-field="${key}" type="${key==='name'?'text':'number'}" value="${escape(parameter[key])}"${key==='name'?' maxlength="32" spellcheck="false" autocomplete="off"':' step="any"'}>`;
  return `<div class="formula-plot__parameter-row" data-plot-parameter-row>
    <div class="formula-plot__param-inputs">
      ${input('参数名称','name')}
      <input type="range" data-draft-slider aria-label="调节 ${escape(parameter.name)}" min="${number(parameter.min)}" max="${number(parameter.max)}" step="${number(parameter.step)}" value="${number(parameter.value)}">
      ${input('参数值','value')}
      <button type="button" class="formula-plot__remove" data-plot-action="remove-parameter" aria-label="移除参数 ${escape(parameter.name)}">移除</button>
    </div>
    <details><summary data-parameter-range>${compact(parameter.min)} 至 ${compact(parameter.max)} · 步长 ${compact(parameter.step)}</summary>
      <div class="formula-plot__bounds">${[['下限','min'],['上限','max'],['步长','step']].map(([label,key])=>`<label class="formula-plot__field"><span>${label}</span>${input(label,key)}</label>`).join('')}</div>
    </details>
  </div>`;
}
function debugPanel(plot,{editor}){return `<section class="formula-plot__debug" data-plot-debug${editor?'':' hidden'} aria-label="绘图调试配置">
  <div class="formula-plot__form">
    <div class="formula-plot__setup">
      <select aria-label="绘图维度" data-plot-field="mode"><option value="2d"${plot.mode!=='3d'?' selected':''}>2D 平面</option><option value="3d"${plot.mode==='3d'?' selected':''}>3D 空间</option></select>
      <select aria-label="载入示例并替换当前配置" data-plot-template><option value="">载入示例</option>${Object.entries(PLOT_KINDS).map(([value,label])=>`<option value="${value}">${label}</option>`).join('')}<option value="interference">双波源干涉</option></select>
    </div>
    <div data-plot-curves>${plot.expressions.map(curveRow).join('')}</div>
    <div class="formula-plot__add">
      <button type="button" data-plot-action="add-curve">＋ 函数</button>
      <button type="button" data-plot-action="add-parameter">＋ 参数</button>
      <button type="button" data-plot-action="run" title="立即预览 (Ctrl + Enter)">预览</button>
    </div>
    <div data-plot-parameters>${plot.parameters.map(parameterRow).join('')}</div>
    <details class="formula-plot__settings"><summary>坐标与显示</summary><div class="formula-plot__fields">${field('横轴下限','xMin',plot.xMin,{placeholder:'x 下限'})}${field('横轴上限','xMax',plot.xMax)}${field('纵轴下限','yMin',plot.yMin,{placeholder:'自动'})}${field('纵轴上限','yMax',plot.yMax,{placeholder:'自动'})}${field('高度轴下限','zMin',plot.zMin??null,{placeholder:'3D 自动'})}${field('高度轴上限','zMax',plot.zMax??null,{placeholder:'3D 自动'})}${field('采样数量','samples',plot.samples,{min:32,max:1600,step:1})}${field('图形高度','height',plot.height,{min:240,max:720,step:1})}${field('标题','title',plot.title,{type:'text'})}<label class="formula-plot__check formula-plot__grid-toggle"><input type="checkbox" data-plot-field="showGrid"${checked(plot.showGrid)}>显示网格</label></div></details>
    <details class="formula-plot__help"><summary>公式写法</summary><p>可粘贴 LaTeX 函数。参数名以字母开头，可含数字和下划线。输入新参数后，可直接添加滑块。</p><p>函数使用 x；曲面使用 x、y；参数曲线与极坐标使用 t。乘法可写 *，也支持 2x、2sin(x)、x(x+1)；幂写 ^，角度使用弧度。常量：pi、e、π。</p><p><code>sin(x)</code>、<code>a * x^2</code>、<code>sqrt(abs(x))</code>、<code>log(x)</code>；支持 sin、cos、tan、asin、acos、atan、atan2、sinh、cosh、tanh、abs、sqrt、cbrt、log（自然对数）、ln、log10、log2、exp、floor、ceil、round、sign、min、max、pow。min、max、pow 需要两个参数。</p><p>隐式关系支持 =、&lt;、&lt;=、&gt;、&gt;=，例如 x^2+y^2&lt;=4。每条函数独立计算，不能引用其他函数。无效定义域和检测到的间断会留空。网格与曲面为有限采样，细小结构可能需要调整范围和采样数量。</p></details>
  </div>
</section>`;}

/** Pure markup with a pre-rendered chart: usable for screenshots and without JavaScript. */
export function renderPlot(input,{editable=false,blockId='',editor=false}={}){
  try{
    const plot=normalizePlot(input),result=evaluatePlot(plot);
    return `<figure class="formula-plot${editor?' formula-plot--editor':''}" data-plot-config="${escape(JSON.stringify(plot))}" data-block-id="${escape(blockId)}" style="--plot-height:${plot.height}px">
      <header class="formula-plot__header">
        <button type="button" data-plot-action="panel" aria-expanded="true">收起侧栏</button>
        <strong data-plot-title>${escape(plot.title||'函数图')}</strong>
        <div class="formula-plot__toolbar">
          <button type="button" data-plot-action="view-reset">恢复视图</button>
          <button type="button" data-plot-action="reset">重置</button>
          ${editable&&editor?'<button type="button" class="formula-plot__save" data-plot-action="save">保存默认配置</button>':''}
          ${editable&&!editor?'<button type="button" data-plot-action="edit">编辑配置</button>':''}
        </div>
      </header>
      <div class="formula-plot__workspace" data-component-interactive>
        <aside class="formula-plot__sidebar" aria-label="公式与参数">
          <div class="formula-plot__tabs" role="group" aria-label="侧栏内容">
            <button type="button" data-plot-action="formulas" aria-pressed="${!editor}">公式 <span data-plot-count>${plot.expressions.length}</span></button>
            <button type="button" data-plot-action="parameters" aria-pressed="false"${plot.parameters.length?'':' hidden'}>参数 <span data-parameter-count>${plot.parameters.length}</span></button>
            <button type="button" data-plot-action="debug" aria-pressed="${editor}">${editor?'配置':'调试'}</button>
          </div>
          <div class="formula-plot__legend" data-plot-legend${editor?' hidden':''}>${renderLegend(plot)}</div>
          <div class="formula-plot__controls" data-plot-controls hidden>
            <div class="formula-plot__playback" data-plot-playback>
              <label>速度 <select data-plot-rate aria-label="播放速度"><option value="0.5">0.5×</option><option value="1" selected>1×</option><option value="2">2×</option></select></label>
              <label>方式 <select data-plot-loop aria-label="播放方式"><option value="alternate">往返</option><option value="repeat">循环</option></select></label>
            </div>
            <div class="formula-plot__sliders" data-plot-sliders>${renderParameters(plot)}</div>
          </div>
          ${debugPanel(plot,{editor})}
        </aside>
        <div class="formula-plot__divider" data-keyboard-owner role="separator" tabindex="0" aria-orientation="vertical" aria-label="调整公式侧栏宽度" aria-valuenow="${editor?38:32}"></div>
        <div class="formula-plot__canvas" data-plot-canvas tabindex="0" aria-label="绘图交互视图：拖动平移或旋转，滚轮缩放，双击恢复视图">${renderPlotSvg(result)}</div>
      </div>
      <footer class="formula-plot__footer">
        <div class="formula-plot__issues" data-plot-issues>${renderIssues(result)}</div>
        <p class="formula-plot__message" data-plot-message role="status" aria-live="polite"></p>
        <p class="formula-plot__notice">${editor?'保存后，页面将使用当前配置。':'调整仅在本次查看中生效。'}</p>
      </footer>
    </figure>`;
  }catch(error){return `<figure class="formula-plot formula-plot--invalid"><strong>绘图配置无法显示</strong><p class="formula-plot__issue formula-plot__issue--error">${escape(error.message||'请检查绘图配置')}</p></figure>`;}
}

function rawConfiguration(element){
  const text=name=>element.querySelector(`[data-plot-field="${name}"]`).value;
  const numeric=name=>text(name).trim()===''?NaN:Number(text(name));
  return {version:1,mode:text('mode'),zMin:text('zMin').trim()===''?null:numeric('zMin'),zMax:text('zMax').trim()===''?null:numeric('zMax'),title:text('title'),xMin:numeric('xMin'),xMax:numeric('xMax'),yMin:text('yMin').trim()===''?null:numeric('yMin'),yMax:text('yMax').trim()===''?null:numeric('yMax'),samples:numeric('samples'),height:numeric('height'),showGrid:element.querySelector('[data-plot-field="showGrid"]').checked,
    expressions:[...element.querySelectorAll('[data-plot-curve-row]')].map(row=>({id:row.dataset.id,label:row.querySelector('[data-curve-field="label"]').value,expression:row.querySelector('[data-curve-field="expression"]').value,color:row.querySelector('[data-curve-field="color"]').value,visible:row.querySelector('[data-curve-field="visible"]').checked,kind:row.querySelector('[data-curve-field="kind"]').value,...Object.fromEntries(['xExpression','zExpression','tMin','tMax'].flatMap(key=>{const input=row.querySelector(`[data-curve-field="${key}"]`);return input?[[key,key.startsWith('t')?Number(input.value):input.value]]:[];}))})),
    parameters:[...element.querySelectorAll('[data-plot-parameter-row]')].map(row=>Object.fromEntries(['name','min','max','step','value'].map(key=>{const value=row.querySelector(`[data-parameter-field="${key}"]`).value;return [key,key==='name'?value:value.trim()===''?NaN:Number(value)];})))
  };
}

/** Mount one isolated local session. Only an explicitly editable save can call onSave. */
export function mountPlot(root,{editable=false,onSave,onEdit,plot:input,editor=false}={}){
  if(!root)return null;
  let element=root.matches?.('.formula-plot')?root:root.querySelector?.('.formula-plot');
  if(!element&&input!==undefined){root.innerHTML=renderPlot(input,{editable,editor});element=root.querySelector('.formula-plot');}
  if(!element)return null;
  mounts.get(element)?.destroy();
  let initial;
  try{initial=normalizePlot(input===undefined?JSON.parse(element.dataset.plotConfig||'null'):input);}catch{return null;}
  const document=element.ownerDocument,view=document.defaultView,events=new view.AbortController();
  let session=createPlotSession(initial,{editable:editable===true,onSave});
  const blockId=element.dataset.blockId||'';
  let panel=editor?'debug':'formulas',collapsed=false,dirtyForm=false,destroyed=false,nextId=1,lastResult=session.evaluate();
  let camera={yaw:-.65,pitch:.55,zoom:1},drag=null,animation=null,animationFrame=0,drawFrame=0;
  let playbackRate=1,playbackLoop='alternate',previewTimer=0,sliderFrame=0;
  const query=selector=>element.querySelector(selector);
  function syncPanel(plot){
    if(panel==='parameters'&&!plot.parameters.length)panel='formulas';
    const toggle=query('[data-plot-action="panel"]');
    toggle.textContent=collapsed?'展开侧栏':'收起侧栏';
    toggle.setAttribute('aria-expanded',String(!collapsed));
    query('.formula-plot__sidebar').hidden=collapsed;
    query('.formula-plot__divider').hidden=collapsed;
    query('[data-plot-count]').textContent=plot.expressions.length;
    query('[data-parameter-count]').textContent=plot.parameters.length;
    query('[data-plot-action="parameters"]').hidden=!plot.parameters.length;
    for(const button of element.querySelectorAll('.formula-plot__tabs button')){
      button.setAttribute('aria-pressed',String(button.dataset.plotAction===panel));
    }
    query('[data-plot-legend]').hidden=panel!=='formulas';
    query('[data-plot-controls]').hidden=panel!=='parameters';
    query('[data-plot-debug]').hidden=panel!=='debug';
  }
  // Resizing the reader's sidebar only changes local presentation, never the plot draft.
  function resizePanel(divider,width){
    const total=divider.parentElement.clientWidth;
    const size=Math.max(editor?280:244,Math.min(width,total*.55,total-300));
    element.style.setProperty('--plot-panel-width',size+'px');
    divider.setAttribute('aria-valuenow',String(Math.round(size/total*100)));
  }
  const message=(text,error=false)=>{const target=query('[data-plot-message]');target.textContent=text;target.classList.toggle('formula-plot__message--error',error);};
  function updateLimits(){
    query('[data-plot-action="add-curve"]').disabled=element.querySelectorAll('[data-plot-curve-row]').length>=PLOT_LIMITS.curves;
    query('[data-plot-action="add-parameter"]').disabled=element.querySelectorAll('[data-plot-parameter-row]').length>=PLOT_LIMITS.parameters;
    for(const button of element.querySelectorAll('[data-plot-action="remove-curve"]'))button.disabled=element.querySelectorAll('[data-plot-curve-row]').length<=1;
  }
  function graph(){
    if(destroyed)return;
    const canvas=query('[data-plot-canvas]'),current=session.getPlot();
    element.style.setProperty('--plot-height',current.height+'px');
    const height=canvas.clientHeight||current.height;
    canvas.innerHTML=renderPlotSvg(lastResult,{width:canvas.clientWidth||900,height,camera});
    query('[data-plot-title]').textContent=current.title||'函数图';
    const issues=query('[data-plot-issues]'),html=renderIssues(lastResult);
    if(issues.innerHTML!==html){
      const expanded=issues.firstElementChild?.open;
      issues.innerHTML=html;
      if(expanded&&issues.firstElementChild?.matches('details'))issues.firstElementChild.open=true;
    }
  }
  function redraw({controls=true}={}){
    lastResult=session.evaluate();graph();
    if(controls){const current=session.getPlot();query('[data-plot-legend]').innerHTML=renderLegend(current);query('[data-plot-sliders]').innerHTML=renderParameters(current);syncPanel(current);}
  }
  function rebuild(){
    cancelPreview();
    const template=document.createElement('template');template.innerHTML=renderPlot(session.getPlot(),{editable:editable===true,blockId,editor});
    const fresh=template.content.firstElementChild;element.className=fresh.className;element.innerHTML=fresh.innerHTML;
    syncPanel(session.getPlot());
    observer?.disconnect();
    observer?.observe(query('[data-plot-canvas]'));
    query('[data-plot-rate]').value=String(playbackRate);query('[data-plot-loop]').value=playbackLoop;
    dirtyForm=false;redraw({controls:false});updateLimits();
    if(!editor&&(!editable||typeof onEdit!=='function'))query('[data-plot-action="edit"]')?.remove();
  }
  function cancelPreview(){
    view.clearTimeout(previewTimer);
    view.cancelAnimationFrame(sliderFrame);
    previewTimer=sliderFrame=0;
  }
  function schedulePreview(event){
    stopAnimation();
    dirtyForm=true;
    cancelPreview();
    if(event?.isComposing)return;
    const preview=()=>{
      try{
        run();
        if(editor&&editable&&!session.isSaving())history.replaceCurrent(historyValue());
      }catch{/* The draft stays in the form for correction. */}
    };
    if(event?.target.matches('[data-draft-slider]'))sliderFrame=view.requestAnimationFrame(preview);
    else previewTimer=view.setTimeout(preview,150);
  }
  function syncParameters(parameters){
    const rows=element.querySelectorAll('[data-plot-parameter-row]');
    parameters.forEach(({name,min,max,step,value},i)=>{
      const row=rows[i],slider=row.querySelector('[data-draft-slider]');
      Object.assign(slider,{min,max,step,value});
      slider.setAttribute('aria-label','调节 '+name);
      row.querySelector('[data-parameter-range]').textContent=compact(min)+' 至 '+compact(max)+' · 步长 '+compact(step);
      row.querySelector('[data-plot-action="remove-parameter"]').setAttribute('aria-label','移除参数 '+name);
    });
  }
  function feedback(raw,errors=[]){
    for(const row of element.querySelectorAll('[data-plot-curve-row]')){
      const target=row.querySelector('[data-curve-feedback]');
      const error=errors.find(e=>e.id===row.dataset.id);
      const curve=raw.expressions.find(c=>c.id===row.dataset.id);
      const names=error?.code==='UNKNOWN_NAME'?parameterNames([curve],raw.parameters):[];
      target.hidden=!error;
      target.textContent=error?.message||'';
      for(const input of row.querySelectorAll('textarea'))input.setAttribute('aria-invalid',String(!!error&&!names.length));
      if(!names.length)continue;
      if(names.length+raw.parameters.length>PLOT_LIMITS.parameters){
        target.textContent='最多可添加 '+PLOT_LIMITS.parameters+' 个参数，请先移除未使用的参数。';
        continue;
      }
      const add=document.createElement('button');
      add.type='button';add.dataset.plotAction='suggest';add.textContent='添加滑块 '+names.join('、');
      target.replaceChildren(add);
    }
  }
  function run(){
    cancelPreview();stopAnimation();
    const raw=rawConfiguration(element);
    try{
      const candidate=evaluatePlot(raw);
      feedback(raw,candidate.errors);
      if(candidate.errors.length)throw Error(candidate.errors[0].message);
      const previous=lastResult.plot,current=session.setPlot(candidate.plot);
      dirtyForm=false;
      lastResult=candidate;
      graph();syncParameters(current.parameters);
      if(JSON.stringify(current.expressions)!==JSON.stringify(previous.expressions))query('[data-plot-legend]').innerHTML=renderLegend(current);
      if(JSON.stringify(current.parameters)!==JSON.stringify(previous.parameters))query('[data-plot-sliders]').innerHTML=renderParameters(current);
      syncPanel(current);
      message(editor&&session.isDirty()?'预览中，尚未保存。':'');
      return current;
    }catch(error){
      dirtyForm=true;
      if(error.path)feedback(raw);
      message(error.message+'（保留上次图形）',true);
      throw error;
    }
  }
  function reset(){stopAnimation();camera={yaw:-.65,pitch:.55,zoom:1};session.reset();rebuild();message('已恢复默认配置。');return session.getPlot();}
  function viewReset(){
    camera={yaw:-.65,pitch:.55,zoom:1};
    const current=session.getPlot(),saved=session.getDefaultPlot();
    session.setPlot({...current,xMin:saved.xMin,xMax:saved.xMax,yMin:saved.yMin,yMax:saved.yMax});
    syncRangeFields();redraw({controls:false});message('已恢复坐标视图。');
  }
  function syncRangeFields(){const p=session.getPlot();for(const key of ['xMin','xMax','yMin','yMax'])query(`[data-plot-field="${key}"]`).value=p[key]??'';}
  function navigate2d(next){
    try{session.setPlot({...session.getPlot(),...next});syncRangeFields();redraw({controls:false});}catch(error){message(error.message,true);}
  }
  function stopAnimation(){
    animation=null;view.cancelAnimationFrame(animationFrame);animationFrame=0;
    for(const button of element.querySelectorAll('[data-plot-animate]'))button.textContent='播放';
  }
  function playParameter(name){
    if(animation?.name===name){stopAnimation();return;}stopAnimation();
    if(session.isSaving())return;
    history.separate();
    animation={name,last:0,direction:1};
    const button=[...element.querySelectorAll('[data-plot-animate]')].find(b=>b.dataset.plotAnimate===name);if(button)button.textContent='暂停';
    const tick=time=>{
      if(!animation||destroyed)return;
      if(time-animation.last>=100/playbackRate){
        const bounds=element.getBoundingClientRect();
        if(!document.hidden&&bounds.bottom>=0&&bounds.top<=view.innerHeight){
          const p=session.getPlot().parameters.find(p=>p.name===name);if(!p){stopAnimation();return;}
          if(playbackLoop==='repeat')animation.direction=1;
          let value=p.value+animation.direction*p.step;
          if(playbackLoop==='repeat'&&p.value===p.max)value=p.min;
          else if(value>=p.max){value=p.max;animation.direction=-1;}
          else if(value<=p.min){value=p.min;animation.direction=1;}
          const input=[...element.querySelectorAll('[data-plot-number]')].find(input=>input.dataset.plotNumber===name);
          if(input){
            input.value=String(value);changeParameter(input,{quiet:true});
            if(editor&&editable)history.record(historyValue(),`playback:${name}`);
          }
        }animation.last=time;
      }
      animationFrame=view.requestAnimationFrame(tick);
    };
    animationFrame=view.requestAnimationFrame(tick);
  }
  async function save(){
    if(destroyed)throw new Error('编辑面板已关闭');
    stopAnimation();
    if(dirtyForm)run();
    const button=query('[data-plot-action="save"]');if(button)button.disabled=true;message('正在保存…');
    try{const saved=await session.save();if(!destroyed){message(dirtyForm||session.isDirty()?'已保存。还有新的调整尚未保存。':'默认配置已保存。');element.dataset.plotConfig=JSON.stringify(saved);}return saved;}
    catch(error){if(!destroyed)message(`保存失败：${error.message||'请重试'}。草稿已保留。`,true);throw error;}
    finally{if(!destroyed&&button)button.disabled=false;}
  }
  function changeParameter(target,{quiet=false}={}){
    const name=target.dataset.plotSlider||target.dataset.plotNumber,value=target.value.trim()===''?NaN:Number(target.value);
    try{
      session.setParameter(name,value);
      for(const control of element.querySelectorAll('[data-plot-slider],[data-plot-number]'))if((control.dataset.plotSlider||control.dataset.plotNumber)===name&&control!==target)control.value=String(value);
      for(const row of element.querySelectorAll('[data-plot-parameter-row]'))if(row.querySelector('[data-parameter-field="name"]').value===name){
        row.querySelector('[data-parameter-field="value"]').value=String(value);
        row.querySelector('[data-draft-slider]').value=String(value);
      }
      redraw({controls:false});if(!quiet)message(dirtyForm?'已更新参数，配置中还有未完成的修改。':'参数已更新。');
    }catch(error){message(error.message,true);}
  }
  const history=createDraftUndo();
  const historyValue=()=>({plot:session.getPlot(),form:dirtyForm?rawConfiguration(element):null,camera:{...camera}});
  function restoreHistory(value){
    stopAnimation();session.setPlot(value.plot);camera=value.camera;rebuild();
    if(value.form){
      const raw=value.form;
      query('[data-plot-curves]').innerHTML=raw.expressions.map(curveRow).join('');
      query('[data-plot-parameters]').innerHTML=raw.parameters.map(parameterRow).join('');
      for(const field of element.querySelectorAll('[data-plot-field]')){
        const next=raw[field.dataset.plotField];
        if(field.type==='checkbox')field.checked=!!next;
        else field.value=Number.isNaN(next)?'':next??'';
      }
      dirtyForm=true;updateLimits();
      try{run();}catch{/* Restore invalid drafts as typed. */}
    }
  }
  const observer=view.ResizeObserver?new view.ResizeObserver(()=>graph()):null;
  rebuild();
  history.reset(historyValue());
  element.addEventListener('input',event=>{
    const target=event.target;
    if(target.matches('[data-plot-slider],[data-plot-number]')){stopAnimation();changeParameter(target);return;}
    if(target.matches('[data-draft-slider]'))target.closest('[data-plot-parameter-row]').querySelector('[data-parameter-field="value"]').value=target.value;
    if(target.closest('[data-plot-debug]')&&!target.matches('[data-plot-template]'))schedulePreview(event);
  },{signal:events.signal});
  element.addEventListener('compositionend',event=>{
    if(event.target.closest('[data-plot-debug]'))schedulePreview(event);
  },{signal:events.signal});
  element.addEventListener('paste',event=>{
    const target=event.target;
    if(!target.matches('[data-curve-field="expression"]')||target.selectionEnd-target.selectionStart!==target.value.length)return;
    if(target.closest('[data-plot-curve-row]').querySelector('[data-curve-field="kind"]').value!=='function')return;
    const text=event.clipboardData?.getData('text/plain');
    if(!text)return;
    if(text.trim().length>PLOT_LIMITS.expressionLength){
      event.preventDefault();
      message('公式超过 512 个字符，请简化后再粘贴。',true);return;
    }
    try{
      const converted=plotExpression(text,rawConfiguration(element).parameters);
      if(converted===text||converted.length>PLOT_LIMITS.expressionLength)return;
      event.preventDefault();target.setRangeText(converted,0,target.value.length,'end');
      target.dispatchEvent(new view.Event('input',{bubbles:true}));
    }catch{/* Fall back to the pasted text and regular inline validation. */}
  },{signal:events.signal});
  element.addEventListener('change',event=>{
    const target=event.target;
    if(target.matches('[data-plot-rate]'))playbackRate=Number(target.value);
    else if(target.matches('[data-plot-loop]'))playbackLoop=target.value;
    else if(target.matches('[data-plot-template]')&&target.value){
      stopAnimation();session.setPlot(plotTemplate(target.value));camera={yaw:-.65,pitch:.55,zoom:1};rebuild();message('示例已载入，保存后替换默认配置。');
    }else if(target.matches('[data-curve-field="kind"]')){
      const row=target.closest('[data-plot-curve-row]'),raw=rawConfiguration(element).expressions.find(curve=>curve.id===row.dataset.id);
      row.outerHTML=curveRow(raw);updateLimits();schedulePreview();
    }else if(target.matches('[data-plot-visible]')){
      const current=session.getPlot(),id=target.dataset.plotVisible;
      session.setPlot({...current,expressions:current.expressions.map(curve=>curve.id===id?{...curve,visible:target.checked}:curve)});
      for(const row of element.querySelectorAll('[data-plot-curve-row]'))if(row.dataset.id===id)row.querySelector('[data-curve-field="visible"]').checked=target.checked;
      redraw({controls:false});message('曲线显示已更新。');
    }else if(target.matches('select[data-plot-field]'))schedulePreview(event);
  },{signal:events.signal});
  element.addEventListener('click',event=>{
    const play=event.target.closest('[data-plot-animate]');if(play){playParameter(play.dataset.plotAnimate);return;}
    const button=event.target.closest('[data-plot-action]');if(!button||!element.contains(button))return;
    const action=button.dataset.plotAction;
    if(action==='panel'||['formulas','parameters','debug'].includes(action)){
      if(action==='panel')collapsed=!collapsed;
      else panel=action;
      syncPanel(session.getPlot());
    }
    if(action==='run'){try{run();}catch{}}
    if(action==='locate'){
      panel='debug';syncPanel(session.getPlot());
      const row=[...element.querySelectorAll('[data-plot-curve-row]')].find(r=>r.dataset.id===button.dataset.curve);
      if(row){
        const input=row.querySelector('[data-curve-field="expression"]');
        input.focus({preventScroll:true});
        input.setSelectionRange(input.value.length,input.value.length);
        input.scrollIntoView({block:'center',behavior:'instant',container:'nearest'});
      }else message('此公式已从草稿移除。');
    }
    if(action==='reset')reset();
    if(action==='view-reset')viewReset();
    if(action==='save')save().catch(()=>{});
    if(action==='edit'&&editable===true&&typeof onEdit==='function')onEdit(blockId);
    if(action==='suggest'){
      const raw=rawConfiguration(element),id=button.closest('[data-plot-curve-row]').dataset.id;
      const names=parameterNames(raw.expressions.filter(c=>c.id===id),raw.parameters);
      if(!names.length||names.length+raw.parameters.length>PLOT_LIMITS.parameters)return;
      const list=query('[data-plot-parameters]'),index=raw.parameters.length;
      list.insertAdjacentHTML('beforeend',names.map(name=>parameterRow(sliderDefaults(name))).join(''));
      dirtyForm=true;updateLimits();
      try{run();}catch{/* Other rows can still need corrections. */}
      list.children[index].querySelector('[data-draft-slider]').focus();
    }
    if(action==='add-curve'&&element.querySelectorAll('[data-plot-curve-row]').length<PLOT_LIMITS.curves){
      let id;do{id=`curve_new_${nextId++}`;}while([...element.querySelectorAll('[data-plot-curve-row]')].some(row=>row.dataset.id===id));
      const count=element.querySelectorAll('[data-plot-curve-row]').length;query('[data-plot-curves]').insertAdjacentHTML('beforeend',curveRow({id,label:`函数 ${count+1}`,expression:'cos(x)',color:palette[count%palette.length],visible:true}));updateLimits();schedulePreview();query('[data-plot-curves]').lastElementChild.querySelector('textarea').select();
    }
    if(action==='add-parameter'&&element.querySelectorAll('[data-plot-parameter-row]').length<PLOT_LIMITS.parameters){
      const used=[...element.querySelectorAll('[data-parameter-field="name"]')].map(input=>input.value);let name='a',index=0;while(used.includes(name))name=`p${++index}`;
      query('[data-plot-parameters]').insertAdjacentHTML('beforeend',parameterRow(sliderDefaults(name)));updateLimits();schedulePreview();query('[data-plot-parameters]').lastElementChild.querySelector('input').select();
    }
    if(action==='remove-curve'&&element.querySelectorAll('[data-plot-curve-row]').length>1){button.closest('[data-plot-curve-row]').remove();updateLimits();schedulePreview();}
    if(action==='remove-parameter'){button.closest('[data-plot-parameter-row]').remove();updateLimits();schedulePreview();}
  },{signal:events.signal});
  let dividerOffset=0;
  element.addEventListener('pointerdown',event=>{
    const divider=event.target.closest('.formula-plot__divider');
    if(divider&&event.button===0){
      dividerOffset=event.clientX-divider.getBoundingClientRect().left;
      divider.setPointerCapture(event.pointerId);
      divider.focus({preventScroll:true});
      event.preventDefault();
      return;
    }
    const canvas=event.target.closest('[data-plot-canvas]');if(!canvas||event.button!==0)return;
    canvas.focus({preventScroll:true});canvas.setPointerCapture(event.pointerId);
    drag={id:event.pointerId,x:event.clientX,y:event.clientY,result:lastResult,camera:{...camera},width:canvas.clientWidth,height:canvas.clientHeight};
    event.preventDefault();
  },{signal:events.signal});
  element.addEventListener('pointermove',event=>{
    const divider=event.target.closest('.formula-plot__divider');
    if(divider?.hasPointerCapture(event.pointerId)){
      resizePanel(divider,event.clientX-divider.parentElement.getBoundingClientRect().left-dividerOffset);
      return;
    }
    if(!drag||event.pointerId!==drag.id)return;
    const dx=event.clientX-drag.x,dy=event.clientY-drag.y,currentDrag=drag;
    view.cancelAnimationFrame(drawFrame);drawFrame=view.requestAnimationFrame(()=>{
      if(destroyed)return;
      if(session.getPlot().mode==='3d'){camera={...currentDrag.camera,yaw:currentDrag.camera.yaw+dx*.008,pitch:Math.max(-1.45,Math.min(1.45,currentDrag.camera.pitch+dy*.008))};graph();}
      else{
        const r=currentDrag.result,sx=(r.xMax-r.xMin)/Math.max(1,currentDrag.width-86),sy=(r.yMax-r.yMin)/Math.max(1,currentDrag.height-62);
        navigate2d({xMin:r.xMin-dx*sx,xMax:r.xMax-dx*sx,yMin:r.yMin+dy*sy,yMax:r.yMax+dy*sy});
      }
    });
  },{signal:events.signal});
  const endDrag=()=>{drag=null;};
  element.addEventListener('pointerup',endDrag,{signal:events.signal});element.addEventListener('pointercancel',endDrag,{signal:events.signal});
  element.addEventListener('wheel',event=>{
    const canvas=event.target.closest('[data-plot-canvas]');if(!canvas)return;event.preventDefault();
    const factor=Math.exp(Math.max(-.5,Math.min(.5,event.deltaY*.001)));
    if(session.getPlot().mode==='3d'){camera.zoom=Math.max(.3,Math.min(5,camera.zoom/factor));graph();return;}
    const r=lastResult,box=canvas.getBoundingClientRect(),fx=Math.max(0,Math.min(1,(event.clientX-box.left-62)/Math.max(1,box.width-86))),fy=Math.max(0,Math.min(1,(event.clientY-box.top-22)/Math.max(1,box.height-62)));
    const x=r.xMin+fx*(r.xMax-r.xMin),y=r.yMax-fy*(r.yMax-r.yMin);
    navigate2d({xMin:x+(r.xMin-x)*factor,xMax:x+(r.xMax-x)*factor,yMin:y+(r.yMin-y)*factor,yMax:y+(r.yMax-y)*factor});
  },{passive:false,signal:events.signal});
  element.addEventListener('dblclick',event=>{if(event.target.closest('[data-plot-canvas]'))viewReset();},{signal:events.signal});
  element.addEventListener('keydown',event=>{
    if(event.key==='Enter'&&!event.isComposing&&(event.ctrlKey||event.metaKey)&&event.target.closest('[data-plot-debug]')){
      event.preventDefault();event.stopPropagation();
      try{run();}catch{}return;
    }
    if(event.target.matches('.formula-plot__divider')&&['ArrowLeft','ArrowRight'].includes(event.key)){
      event.preventDefault();
      resizePanel(event.target,query('.formula-plot__sidebar').offsetWidth+(event.key==='ArrowRight'?20:-20));
      return;
    }
    const shortcut=undoShortcut(event);
    if(editor&&editable&&shortcut&&!nativeTextUndo(event.target)){
      event.preventDefault();event.stopPropagation();
      if(session.isSaving())return;
      const next=history.step(shortcut==='redo');
      if(next){restoreHistory(next);element.querySelector('[data-plot-canvas]')?.focus({preventScroll:true});message(shortcut==='redo'?'已重做绘图配置':'已撤销绘图配置');}
      return;
    }
    if(!event.target.matches('[data-plot-canvas]'))return;
    if(event.key==='Home'){event.preventDefault();viewReset();return;}
    if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key))return;event.preventDefault();
    const horizontal=event.key==='ArrowLeft'?-1:event.key==='ArrowRight'?1:0,vertical=event.key==='ArrowDown'?-1:event.key==='ArrowUp'?1:0;
    if(session.getPlot().mode==='3d'){camera.yaw+=horizontal*.1;camera.pitch=Math.max(-1.45,Math.min(1.45,camera.pitch+vertical*.1));graph();}
    else{const r=lastResult,dx=horizontal*(r.xMax-r.xMin)*.1,dy=vertical*(r.yMax-r.yMin)*.1;navigate2d({xMin:r.xMin+dx,xMax:r.xMax+dx,yMin:r.yMin+dy,yMax:r.yMax+dy});}
  },{signal:events.signal});
  for(const type of ['input','change','click','pointerup','wheel','keydown'])element.addEventListener(type,event=>{
    if(!editor||!editable||undoShortcut(event)||event.defaultPrevented&&type==='keydown'||session.isSaving())return;
    const target=event.target,key=type==='input'?(target.dataset.plotField||target.dataset.plotSlider||(target.matches('[data-draft-slider]')?'draft-slider':'')||target.dataset.curveField||target.dataset.parameterField||''):'';
    history.record(historyValue(),key);
  },{signal:events.signal});
  element.addEventListener('focusout',()=>history.separate(),{signal:events.signal});

  function replaceSaved(plot){
    if(session.isSaving())return false;
    stopAnimation();
    session=createPlotSession(plot,{editable:editable===true,onSave});
    element.dataset.plotConfig=JSON.stringify(session.getPlot());
    rebuild();history.reset(historyValue());
  }
  const controller={replaceSaved,getDraft:()=>dirtyForm?rawConfiguration(element):session.getPlot(),getPlot:()=>dirtyForm?normalizePlot(rawConfiguration(element)):session.getPlot(),getDefaultPlot:()=>session.getDefaultPlot(),isDirty:()=>dirtyForm||session.isDirty(),isSaving:()=>session.isSaving(),reset,run,save,viewReset,destroy(){if(destroyed)return;cancelPreview();stopAnimation();view.cancelAnimationFrame(drawFrame);destroyed=true;events.abort();observer?.disconnect();mounts.delete(element);}};
  mounts.set(element,controller);return controller;
}

export function mountPlotViews(root,options={}){
  const elements=[...(root?.matches?.('.formula-plot')?[root]:[]),...(root?.querySelectorAll?.('.formula-plot')||[])];
  const controllers=elements.map(element=>mountPlot(element,options)).filter(Boolean);
  return ()=>controllers.forEach(controller=>controller.destroy());
}

export {defaultPlot};
