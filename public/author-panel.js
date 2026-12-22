// Local viewing state only. Render a separate index, never write into an editor,
// clipboard serialization, history, the shared project or the user's preferences.
let serial = 0;
const bylineIcon = '<svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="7.5" r="3.5"/><path d="M2.8 20v-1.6A5.4 5.4 0 0 1 8.2 13h1.6c1.2 0 2.4.4 3.3 1.1M14 21l.7-3 5.9-5.9 2.2 2.2-5.9 5.9z"/></svg>';
const clearIcon = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" stroke="currentColor" fill="none" stroke-width="1.7" stroke-linecap="round"><path d="m5 5 10 10M15 5 5 15"/></svg>';
const pageSize = 80;
export function mountAuthorPanel(host,{rows,select,decorate,savedOnly,wiki=false}={}) {
  const button=document.createElement('button');
  button.type='button';
  button.className='author-toggle';
  button.innerHTML=bylineIcon+'<span>修改人</span>';
  const id='author-panel-'+(++serial);
  let panel,list,search,count,entries=[],shown=[],limit=pageSize,selected;
  function state(open) {
    const label=open?'隐藏修改人':'显示修改人';
    button.setAttribute('aria-label',label);
    button.title=label;
    button.setAttribute('aria-expanded',String(open));
    button.setAttribute('aria-pressed',String(open));
    if(open)button.setAttribute('aria-controls',id);
    else button.removeAttribute('aria-controls');
  }
  function close() {
    if (!panel) return;
    const focused=panel.contains(document.activeElement);
    document.removeEventListener('keydown',key,true);
    panel.closest('dialog')?.removeEventListener('close',close);
    panel.remove();
    panel=list=search=count=selected=null;
    entries=[];shown=[];
    state(false);
    decorate?.([],false);
    if (focused&&button.isConnected) button.focus({preventScroll:true});
  }
  function key(event) {
    if(event.key!=='Escape'||event.isComposing)return;
    if(event.target.closest?.('dialog[open]')!==panel.closest('dialog[open]'))return;
    if(!panel.contains(event.target)&&event.target!==button&&event.target.closest?.('input,textarea,[contenteditable=true]'))return;
    event.preventDefault();event.stopPropagation();
    if(search.value){search.value='';filter();return;}
    close();
  }
  function line(tag,className,value) {
    const el=document.createElement(tag);
    el.className=className;el.textContent=value;
    return el;
  }
  function paint() {
    const fragment=document.createDocumentFragment();
    const before=list.scrollTop;
    count.textContent=search.value.trim()?shown.length+' / '+entries.length:entries.length+' 段';
    if (!shown.length) fragment.append(line('p','author-empty',entries.length?'未找到匹配的段落':'暂无可标注的段落'));
    const end=Math.min(limit,shown.length);
    for (let i=0;i<end;i++) {
      const n=shown[i],row=entries[n];
      const item=document.createElement(select && row.selectable!==false?'button':'div');
      item.className='author-row';
      item.dataset.authorIndex=String(n);
      if (item.tagName==='BUTTON') item.type='button';
      if (selected===n) item.setAttribute('aria-current','true');
      const meta=line('span','author-row-meta','');
      const name=line('b','author-name',row.author||'未记录');
      name.title=name.textContent;
      if(!row.author)name.classList.add('unknown');
      const label=line('span','author-label',row.label);
      label.title=row.label;
      meta.append(label,name);
      const excerpt=row.text.trim().slice(0,320);
      const text=line('span','author-excerpt',row.part==='heading'
        ?excerpt.replace(/^#{1,6}\s+|\n[-=]+$/g,''):excerpt);
      item.append(meta,text);
      fragment.append(item);
    }
    if(end<shown.length) {
      const more=line('button','author-more','继续显示 '+Math.min(shown.length-end,pageSize)+' 段');
      more.type='button';more.dataset.authorMore='';fragment.append(more);
    }
    list.replaceChildren(fragment);
    list.scrollTop=before;
  }
  function filter(reset=true) {
    const needle=search.value.trim().toLocaleLowerCase();
    if(reset){limit=pageSize;list.scrollTop=0;}
    shown=[];
    entries.forEach((row,i)=>{
      if(!needle||[row.author||'未记录',row.label,row.text].some(v=>v.toLocaleLowerCase().includes(needle)))shown.push(i);
    });
    paint();
  }
  function refresh() {
    if(!panel)return;
    const next=rows();
    panel.querySelector('.author-saved-note').hidden=!savedOnly?.();
    decorate?.(next,true);
    const old=entries[selected],fresh=next[selected];
    if(!old||!fresh||old.key!==fresh.key||old.text!==fresh.text||old.index!==fresh.index)selected=undefined;
    const changed=next.length!==entries.length||next.some(({key,index,label,author,text,selectable,host},i)=>{
      const old=entries[i];
      return old.selectable!==selectable||old.host!==host||old.key!==key||old.index!==index||old.label!==label||old.author!==author||old.text!==text;
    });
    entries=next;
    if(changed||!list.childElementCount) filter(false);
  }
  function open() {
    panel=document.createElement('aside');panel.id=id;
    panel.className='author-panel';
    panel.setAttribute('aria-label','段落修改人');
    if(wiki)panel.dataset.wikiAuthors='';
    panel.innerHTML='<div class="author-heading">'+bylineIcon+'<strong>段落修改人</strong><small aria-live="polite"></small><button type="button" aria-label="关闭修改人面板" title="关闭">'+clearIcon+'</button></div>'+
      '<input class="author-search" type="search" aria-label="搜索修改人或段落" placeholder="搜索修改人或段落" autocomplete="off">'+
      '<p class="author-saved-note" hidden>仅显示已保存内容的修改人</p><div class="author-list"></div>';
    panel.querySelector('button').onclick=close;
    list=panel.querySelector('.author-list');
    search=panel.querySelector('input');
    count=panel.querySelector('small');
    search.oninput=()=>filter();
    list.onclick=event=>{
      if(event.target.closest('[data-author-more]')){
        const first=limit;limit+=pageSize;paint();list.children[first]?.focus();return;
      }
      const item=event.target.closest('button[data-author-index]');
      if(!item)return;
      selected=Number(item.dataset.authorIndex);
      list.querySelector('[aria-current]')?.removeAttribute('aria-current');
      item.setAttribute('aria-current','true');
      select(entries[selected]);
    };
    state(true);
    const dialog=button.closest('dialog');
    (dialog||document.body).append(panel);
    dialog?.addEventListener('close',close,{once:true});
    document.addEventListener('keydown',key,true);
    refresh();
  }
  button.onclick=()=>panel?close():open();
  state(false);
  host.append(button);
  return {refresh,close,attach:next=>next.append(button),get open(){return !!panel;},destroy(){close();button.remove();}};
}
