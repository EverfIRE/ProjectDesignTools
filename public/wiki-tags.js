import {esc,icon,modal,closeModal} from './wiki-ui.js';
import {tagKey,pageTagIndex,matchPageTags} from './core/page-tags.js';

function tagButton(name,count,selected=false){
  return `<button type="button" class="tag${selected?' active':''}" data-filter-tag="${esc(name)}" aria-pressed="${selected}" title="${esc(name)}">${selected?icon('check',13):''}<span class="tag-name">${esc(name)}</span>${count===undefined?'':`<span class="tag-count">${count}</span>`}</button>`;
}
function allTagsButton(count) {
  return `<button type="button" class="browse-tags" data-browse-tags aria-haspopup="dialog">${icon('tag',15)}全部标签<span class="tag-count">${count}</span>${icon('chevron',13)}</button>`;
}

export function homeTags(pages,limit){
  const {tags}=pageTagIndex(pages);
  if(!tags.length)return '<p class="home-empty">暂无标签</p>';
  return `<div class="home-tags">${tags.slice(0,limit).map(t=>tagButton(t.name,t.count)).join('')}${tags.length>limit?allTagsButton(tags.length):''}</div>`;
}

export function articleTags(page){
  const items=[...pageTagIndex([page]).byKey.values()].map(item=>item.name);
  if(!items.length)return '';
  return `<div class="article-tags" data-article-tags>${items.map(name=>tagButton(name)).join('')}${items.length>3?`<button type="button" class="article-more-tags" data-more-tags="${items.length-3}" aria-expanded="false" aria-label="显示其余 ${items.length-3} 个标签">+${items.length-3}</button>`:''}</div>`;
}

export function tagBar(index,tag,untagged){
  const selected=tagKey(tag);
  const {tags,byKey}=index;
  if(!tags.length&&!selected&&!untagged)return '';
  const picks=tags.filter(t=>t.key!==selected).slice(0,selected||untagged?3:4);
  const current=byKey.get(selected);
  return `<div class="tag-filter-bar" role="group" aria-label="按标签筛选">
    <button type="button" data-filter-tag="" class="tag tag-all" aria-pressed="${!selected&&!untagged}">全部</button>
    ${selected||untagged?`<button type="button" class="tag tag-current" data-filter-tag="" title="取消筛选 · ${esc(untagged?'未标记':tag)}" aria-label="取消筛选 · ${esc(untagged?'未标记':tag)}"><span class="tag-name">${esc(untagged?'未标记':current?.name??tag)}</span>${icon('close',14)}</button>`:''}
    ${picks.map(t=>tagButton(t.name,t.count)).join('')}
    ${allTagsButton(tags.length)}
  </div>`;
}

export function browsePageTags(project,{tag,untagged},select){
  const index=pageTagIndex(project.pages);
  const dialog=modal('全部标签','',`<section class="tag-browser" data-resource-library-disabled>
    <div class="tag-browser-bar">
      <label>${icon('search',17)}<input autofocus type="search" placeholder="查找标签" aria-label="查找标签" autocomplete="off"></label>
      <select aria-label="标签排序"><option value="freq">按使用次数</option><option value="name">按名称</option></select>
    </div>
    <div class="tag-options" aria-label="标签列表"></div>
    <footer><span role="status"></span><button type="button" data-untagged aria-pressed="${untagged}">未标记的页面 <span>${index.untagged}</span></button></footer>
  </section>`);
  const root=dialog.querySelector('.tag-browser'),input=root.querySelector('input'),sort=root.querySelector('select');
  const options=root.querySelector('.tag-options'),status=root.querySelector('[role=status]');
  const selected=tagKey(tag);
  let matches,shown;
  function append(){
    const batch=matches.slice(shown,shown+60);
    options.querySelector('[data-more]')?.remove();
    options.insertAdjacentHTML('beforeend',batch.map(t=>tagButton(t.name,t.count,t.key===selected)).join(''));
    shown+=batch.length;
    if(shown<matches.length)options.insertAdjacentHTML('beforeend','<button class="browse-tags" type="button" data-more>显示更多</button>');
  }
  function draw(){
    matches=matchPageTags(index.tags,input.value,sort.value==='name');
    options.replaceChildren();shown=0;append();options.scrollTop=0;
    if(!shown)options.innerHTML='<p>没有匹配的标签</p>';
    status.textContent=(input.value?`匹配 ${matches.length} / `:'共 ')+index.tags.length+' 个标签';
  }
  function choose(name,withoutTags=false){
    closeModal();select(name,withoutTags);
  }
  root.onclick=event=>{
    event.stopPropagation();
    const button=event.target.closest('button');
    if(!button)return;
    if(button.hasAttribute('data-more')){
      const first=shown;append();options.children[first]?.focus();
    }else if(button.hasAttribute('data-untagged'))choose('',!untagged);
    else if(button.hasAttribute('data-filter-tag'))choose(button.getAttribute('aria-pressed')==='true'?'':button.dataset.filterTag);
  };
  root.onkeydown=event=>{
    if(event.isComposing||event.target===sort)return;
    if(event.target===input&&event.key==='Enter'){
      event.preventDefault();options.querySelector('[data-filter-tag]')?.click();
    }else if(['ArrowDown','ArrowUp'].includes(event.key)){
      event.preventDefault();
      const items=[input,...options.querySelectorAll('button')];
      items[items.indexOf(event.target)+(event.key==='ArrowUp'?-1:1)]?.focus();
    }
  };
  input.oninput=event=>{if(!event.isComposing)draw();};
  input.oncompositionend=draw;sort.onchange=draw;draw();input.focus();
}

export function pageTagEditor(page,project,root){
  const {tags,byKey}=pageTagIndex(project.pages);
  const values=[...page.tags];
  root.innerHTML=`<div class="page-tag-title"><label for="edit-page-tag">标签</label><span></span></div>
    <div class="page-tag-input"><div class="page-tags-chosen"></div><input id="edit-page-tag" name="tags" placeholder="查找或输入标签，回车添加" autocomplete="off" aria-label="添加标签"></div>
    <div class="tag-suggestions"></div><div class="form-error" role="alert"></div>`;
  const input=root.querySelector('input'),chosen=root.querySelector('.page-tags-chosen'),suggestions=root.querySelector('.tag-suggestions'),error=root.querySelector('[role=alert]');
  const counter=root.querySelector('.page-tag-title span');
  function hint(){
    const keys=new Set(values.map(tagKey));
    const matches=matchPageTags(tags,input.value).filter(t=>!keys.has(t.key)).slice(0,5);
    suggestions.innerHTML=values.length>=12?'':matches.map(t=>`<button type="button" data-add-tag="${esc(t.name)}" title="${esc(t.name)}">${icon('plus',12)}<span class="tag-name">${esc(t.name)}</span></button>`).join('');
  }
  function draw(){
    chosen.innerHTML=values.map((name,i)=>`<button type="button" class="tag" data-remove-tag="${i}" title="${esc(name)}" aria-label="移除标签 ${esc(name)}"><span class="tag-name">${esc(name)}</span>${icon('close',12)}</button>`).join('');
    counter.textContent=values.length+' / 12';hint();
  }
  function accept(raw=input.value){
    const next=[...values],used=new Set(next.map(tagKey));
    for(const entry of raw.split(/[,，\r\n]/)){
      const key=tagKey(entry);
      if(!key||used.has(key))continue;
      const name=byKey.get(key)?.name??entry.trim();
      if(next.length>=12||name.length>32){
        error.textContent=next.length>=12?'每页最多 12 个标签。':'每个标签最多 32 个字。';
        input.focus();return false;
      }
      next.push(name);used.add(key);
    }
    values.splice(0,values.length,...next);
    error.textContent='';input.value='';draw();return true;
  }
  root.onclick=event=>{
    event.stopPropagation();
    const button=event.target.closest('button');
    if(!button)return;
    if(button.hasAttribute('data-add-tag'))accept(button.dataset.addTag);
    else {values.splice(Number(button.dataset.removeTag),1);error.textContent='';draw();}
    input.focus();
  };
  input.onkeydown=event=>{
    if(event.isComposing||event.keyCode===229)return;
    if(['Enter',',','，'].includes(event.key)){event.preventDefault();accept();}
    else if(event.key==='Backspace'&&!input.value&&values.length){values.pop();draw();}
  };
  input.onpaste=event=>{
    const text=event.clipboardData?.getData('text');
    if(!text||!/[\r\n]/.test(text))return;
    event.preventDefault();
    input.setRangeText(text.replace(/\r?\n|\r/g,','),input.selectionStart,input.selectionEnd,'end');
    accept();
  };
  input.oninput=event=>{
    if(event.isComposing)return;
    error.textContent='';
    if(/[,，]/.test(input.value))accept();else hint();
  };
  input.oncompositionend=()=>hint();
  draw();
  return ()=>accept()?[...values]:null;
}
