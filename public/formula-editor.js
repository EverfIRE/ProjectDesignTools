import { renderEquation } from './core/wiki-render.js';
import { equationRanges } from './core/markdown-math.js';
import { wikiPageSyntax } from './core/wiki-links.js';
import { formatFormula, formulaPlot, unwrapFormula } from './core/formula-input.js';
import { evaluatePlot } from './core/plot.js';
import { renderPlotSvg } from './plot-view.js';

const templates = [
  ['分式','\\frac{a}{b}','(a)/(b)'],
  ['根号','\\sqrt{x}','sqrt(x)'],
  ['幂','x^{2}','x^2'],
  ['求和','\\sum_{i=1}^{n} i','sum_(i=1)^n i'],
  ['积分','\\int_0^1 x^2\\,dx','int_0^1 x^2 dx'],
  ['矩阵','\\begin{pmatrix}a & b \\\\ c & d\\end{pmatrix}','((a,b),(c,d))'],
  ['正弦曲线','y = a \\sin(x) + b','y = a sin(x) + b'],
];

export function openFormulaEditor(field, { value, start, end, index, insertPlot, apply, focus }) {
  const ranges=equationRanges(value,[wikiPageSyntax]);
  const range=index===undefined ? ranges.find(r=>r&&start>=r.start&&end<=r.end&&(start!==end||start<r.end)) : ranges[index];
  if(index!==undefined&&!range)return;
  if (range) ({start,end}=range);
  const original=unwrapFormula(value.slice(start,end));
  const dialog=document.createElement('dialog');
  dialog.className='equation-editor';
  dialog.setAttribute('data-resource-library-disabled','');
  dialog.setAttribute('aria-label','数学公式');
  dialog.innerHTML=`
    <header><strong>${range?'编辑公式':'插入公式'}</strong>
      <select aria-label="公式语法"><option value="tex">LaTeX</option><option value="ascii">AsciiMath</option></select>
      <div class="eq-types"><button type="button" data-equation-mode="inline">行内</button><button type="button" data-equation-mode="block">独立</button></div>
    </header>
    <div class="eq-body">
      <div class="eq-templates">${templates.map(([label],i)=>'<button type="button" data-template="'+i+'">'+label+'</button>').join('')}</div>
      <textarea rows="3" aria-label="公式源码" spellcheck="false" autocomplete="off" placeholder="输入公式，或粘贴带有 $、$$ 的公式"></textarea>
      <div class="eq-preview" aria-label="排版预览"></div>
      <p role="alert" hidden></p>
      <div class="eq-graph" hidden>
        <label><input type="checkbox"> 同时在下方插入函数图</label>
        <div data-preview-chart></div>
        <small></small>
      </div>
    </div>
    <footer><button type="button" data-convert>转为 LaTeX</button><button type="button" data-cancel>取消</button>
      <button type="button" data-accept title="Ctrl + Enter">${range?'应用修改':'插入公式'}</button></footer>`;
  field.parentElement.append(dialog);
  const get=selector=>dialog.querySelector(selector);
  const input=get('textarea'),syntax=get('select'),preview=get('.eq-preview'),error=get('[role=alert]');
  const chart=get('.eq-graph'),checkbox=get('input'),graph=get('[data-preview-chart]');
  let display=original.display,notation=original,timer,plot,tex;
  const ascii=()=>syntax.value==='ascii';
  function showError(message){
    error.textContent=message;
    error.hidden=!message;
  }
  function update(){
    clearTimeout(timer);
    plot=null;tex='';
    graph.replaceChildren();chart.hidden=true;
    get('small').textContent='';checkbox.disabled=false;
    get('[data-convert]').hidden=!ascii();
    for(const button of dialog.querySelectorAll('[data-equation-mode]')){
      button.disabled=ascii()&&button.dataset.equationMode==='inline';
      button.setAttribute('aria-pressed',String((button.dataset.equationMode==='block')===display));
    }
    get('[data-accept]').disabled=true;
    get('[data-convert]').disabled=true;
    preview.textContent='排版预览';
    showError('');
    const text=input.value.trim();
    if(!text)return;
    try{
      const result=renderEquation(text,{ascii:ascii(),display});
      tex=result.tex;
      preview.innerHTML=result.html;
      formatFormula(text,{ascii:ascii(),display,original:notation});
      get('[data-accept]').disabled=false;
      get('[data-convert]').disabled=false;
    }catch(e){
      showError(e.message.startsWith('KaTeX')?'公式未闭合或命令无法识别，请检查括号和反斜线。':e.message);
      return;
    }
    if(!insertPlot)return;
    try{
      plot=formulaPlot(tex);
      const result=evaluatePlot(plot);
      if(result.errors.length)throw Error(result.errors[0].message);
      chart.hidden=false;
      if(checkbox.checked){
        graph.innerHTML=renderPlotSvg(result,{width:Math.max(280,preview.clientWidth),height:240});
        get('small').textContent=plot.parameters.length?'自动添加滑块　'+plot.parameters.map(p=>p.name+' = '+p.value).join('，'):'';
      }
    }catch{
      plot=null;
      if(checkbox.checked||/^(?:y|f\s*\(\s*x\s*\))\s*=/.test(text)){
        chart.hidden=false;
        checkbox.checked=false;checkbox.disabled=true;
        get('small').textContent='此式可排版。绘图支持常见单变量函数，例如 y = a sin(x) + b。';
      }
    }
  }
  function load(formula){
    notation=formula;
    input.value=formula.text;
    syntax.value=formula.ascii?'ascii':'tex';
    display=formula.display||formula.ascii;
    update();
  }
  function close(){
    clearTimeout(timer);
    dialog.close();dialog.remove();focus();
  }
  function accept(){
    update();
    if(get('[data-accept]').disabled)return;
    if(field.value!==value||field.readOnly||field.disabled){
      showError('正文已经变化，请取消后重新打开公式。');return;
    }
    const left=value.slice(0,start),right=value.slice(end);
    if(range&&input.value===original.text&&display===original.display&&ascii()===original.ascii){
      close();
      if(checkbox.checked&&plot)insertPlot(plot);
      return;
    }
    const delimiters=!display&&/^\d/.test(right)?{open:'\\(',close:'\\)',display:false}:notation;
    let source=formatFormula(input.value,{ascii:ascii(),display,original:delimiters});
    const markup=source;
    if(display){
      if(left&&!left.endsWith('\n'))source='\n\n'+source;
      if(right&&!right.startsWith('\n'))source+='\n\n';
    }
    if(left.length+source.length+right.length>100000){showError('正文已超出长度限制，请缩短后重试。');return;}
    const next=left+source+right;
    const position=left.length+source.indexOf(markup);
    if(!equationRanges(next,[wikiPageSyntax]).some(r=>r?.start===position&&r.end===position+markup.length)){
      showError('此处无法识别为公式，请检查定界符，或移到代码、链接以外的位置。');return;
    }
    const cursor=start+source.length;
    close();
    if(next!==value)apply({value:next,start:cursor,end:cursor});
    if(checkbox.checked&&plot)insertPlot(plot);
  }
  dialog.addEventListener('cancel',e=>{e.preventDefault();close();});
  dialog.addEventListener('keydown',e=>{
    e.stopPropagation();
    if(!e.isComposing&&e.key==='Enter'&&(e.ctrlKey||e.metaKey)){e.preventDefault();accept();}
  });
  dialog.addEventListener('click',e=>{
    e.stopPropagation();
    const button=e.target.closest('button');
    if(!button)return;
    if(button.hasAttribute('data-accept'))return accept();
    if(button.hasAttribute('data-cancel'))return close();
    if(button.hasAttribute('data-convert')){input.value=tex;syntax.value='tex';}
    if(button.dataset.equationMode)display=button.dataset.equationMode==='block';
    if(button.dataset.template){
      const example=templates[Number(button.dataset.template)][ascii()?2:1];
      input.setRangeText(example,input.selectionStart,input.selectionEnd,'select');
    }
    update();input.focus();
  });
  syntax.addEventListener('change',()=>{if(ascii())display=true;update();});
  checkbox.addEventListener('change',update);
  input.addEventListener('input',event=>{
    clearTimeout(timer);
    if(event.isComposing)return;
    get('[data-convert]').disabled=true;
    timer=setTimeout(update,100);
  });
  input.addEventListener('compositionend',update);
  input.addEventListener('paste',event=>{
    const text=event.clipboardData?.getData('text/plain');
    if(!text||input.selectionEnd-input.selectionStart!==input.value.length)return;
    const formula=unwrapFormula(text);
    if(formula.open||formula.fence){event.preventDefault();load(formula);}
  });
  dialog.showModal();
  load(original);input.focus();
  if(!range)input.select();
}
