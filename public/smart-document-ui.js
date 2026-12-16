import { esc } from './core/escape-html.js';
import { SMART_VIEW_TYPES } from './core/smart-document.js';

const symbols = {
  grid: 'M3 4h18v16H3zM3 9h18M3 14h18M9 9v11',
  kanban: 'M3 5h4v14H3zM10 5h4v8h-4zM17 5h4v11h-4z',
  calendar: 'M3 5h18v16H3zM7 3v4M17 3v4M3 10h18M8 14h2M14 14h2M8 17h2',
  gantt: 'M3 3v18h18M6 5h8v2H6zM10 11h9v2h-9zM15 16h6v2h-6z',
  flow: 'M3 9h6v6H3zM15 3h6v6h-6zM15 15h6v6h-6zM9 12h3V6h3M12 12v6h3',
  gallery: 'M3 4h18v16H3zM3 17l6-6 4 4 3-3 5 5M15 8h1',
  form: 'M5 3h14v18H5zM9 8h6M9 12h6M9 16h3',
};
export function viewSymbol(type){
  if(!Object.hasOwn(symbols,type))type='grid';
  return `<span class="sd-view-icon" data-kind="${type}" aria-hidden="true" title="${SMART_VIEW_TYPES[type]}"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"><path d="${symbols[type]}"/></svg></span>`;
}
const purposes = {grid:'按行列编辑记录',kanban:'按状态或成员分列',calendar:'按日期安排记录',gantt:'查看工期与进度',
  flow:'连接任务与前后依赖',gallery:'浏览封面与卡片',form:'逐条收集信息'};
export function viewChoices(){
  return `<div class="sd-view-choices" role="group" aria-label="视图类型">${Object.entries(SMART_VIEW_TYPES).map(([type,label])=>
    `<button type="button" data-kind="${type}" data-choose-view="${type}" aria-pressed="${type==='grid'}">${viewSymbol(type)}<span>${label}<small>${purposes[type]}</small></span></button>`).join('')}</div>`;
}

export function bindSmartTools(editor, signal) {
  const close = () => {
    const menu=editor.querySelector('.sd-more-tools[open]');
    if(menu) menu.open=false;
  };
  editor.ownerDocument.addEventListener('pointerdown', e=>{
    if(!e.target.closest?.('.sd-more-tools')) close();
  },{signal,capture:true});
  editor.addEventListener('keydown',e=>{
    if(e.key==='Escape' && editor.querySelector('.sd-more-tools[open]')){
      e.preventDefault();e.stopPropagation();close();editor.querySelector('.sd-more-tools summary').focus();
    }
  },{signal,capture:true});
  editor.addEventListener('click',e=>{
    const choice=e.target.closest('[data-choose-view]');
    if(choice){
      const type=choice.dataset.chooseView;
      choice.form.elements.type.value=type;
      for(const item of choice.form.querySelectorAll('[data-choose-view]'))item.setAttribute('aria-pressed',String(item===choice));
    }
    if(!e.target.closest('.sd-more-tools summary'))close();
  },{signal});
}

// Keep the actual cell controls mounted so filtering never drops drafts or focus.
export function bindDetailTools(surface, fields, record, previous, pending) {
  const rows=[];
  const byId=new Map(fields.map(f=>[f.id,f]));
  for(const label of surface.querySelectorAll('[data-detail-field]')){
    const field=byId.get(label.dataset.detailField);
    if(!field)continue;
    const value=pending?.(field.id)?.raw ?? record.values[field.id];
    const empty=(value==null || value==='' || Array.isArray(value)&&!value.length) &&
      !field.required && !['button','automation','checkbox'].includes(field.type) &&
      !record.issues?.some(i=>i.fieldId===field.id) && !label.parentElement.querySelector('[role=alert],.sd-error');
    rows.push({node:label.parentElement, title:field.title.toLocaleLowerCase(),empty});
  }
  if(rows.length<6)return;
  const doc=surface.ownerDocument, bar=doc.createElement('div');
  bar.className='sd-detail-tools';
  bar.innerHTML=`<input type="search" placeholder="查找字段" aria-label="查找字段" value="${esc(previous?.text)}">
    <button type="button" data-no-empty aria-pressed="${!!previous?.compact}">隐藏空项</button><small role="status"></small>`;
  const input=bar.querySelector('input'), toggle=bar.querySelector('button');
  function update(){
    const query=input.value.trim().toLocaleLowerCase(), compact=toggle.getAttribute('aria-pressed')==='true';
    let count=0;
    for(const row of rows){
      const hide=!row.title.includes(query)||compact&&row.empty&&!query;
      row.node.toggleAttribute('data-detail-hidden',hide);
      if(!hide)count++;
    }
    bar.querySelector('small').textContent= count ? count+' / '+rows.length : '无匹配字段';
    surface.detailFilter={text:input.value,compact};
  }
  for (const row of rows) if(row.empty) {
    const protectDraft=()=>{row.empty=false;};
    row.node.addEventListener('input',protectDraft,{once:true});
    row.node.addEventListener('change',protectDraft,{once:true});
  }
  toggle.onclick=()=>{toggle.setAttribute('aria-pressed',String(toggle.getAttribute('aria-pressed')!=='true'));update();};
  input.oninput=update;
  surface.querySelector('header,summary').after(bar);
  update();
}
