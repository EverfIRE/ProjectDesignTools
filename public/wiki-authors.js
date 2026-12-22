import {tableAuthorTargets} from './table-author-targets.js';
import {mountAuthorPanel} from './author-panel.js';
import {authorRows} from './core/document-authors.js';
import {displayPageSummary} from './wiki-copy.js';

// Embedded originals keep their own authors. A caption belongs to the host.
export function wikiAuthorRows(project,route,page,resource) {
  if(!project)return [];
  const projectRows=(id,source)=> {
    const item=source==='document'?project.documents.find(d=>d.id===id):project.resources?.find(r=>r.id===id);
    return item?authorRows(item,source):[];
  };
  if(route==='resource') {
    const source=resource?.source;
    if(source?.document)return projectRows(source.document.id,'document');
    if(source?.resource)return projectRows(source.resource.id,'resource');
    if(!source?.block)return [];
    const prefix=source.homeModule?'module:'+source.homeModule.id+':':'block:'+source.block.id+':';
    return authorRows(source.homeModule?project.home:source.page,source.homeModule?'home':'page').filter(r=>r.key.startsWith(prefix));
  }
  const isHome=route==='home',owner=isHome?project.home:page;
  if(!owner||owner.archived)return [];
  const rows=authorRows(owner,isHome?'home':'page');
  const index=new Map(),result=[];
  for (const row of rows) {
    if(row.key==='summary'&&!displayPageSummary(owner))continue;
    if(!row.key.includes(':')){result.push(row);continue;}
    const id=row.key.split(':')[1];
    if(!index.has(id))index.set(id,[]);
    index.get(id).push(row);
  }
  const seen=new Set();
  if(owner.resourceId)for(const row of projectRows(owner.resourceId,'resource'))if(row.key!=='name')result.push(row);
  for(const item of (isHome?owner.modules:owner.blocks)) {
    const b=isHome?item.block:item;
    const host=(isHome?'module:':'block:')+item.id;
    for(const row of index.get(item.id)||[])result.push({...row,host});
    if(!b)continue;
    const doc=b.type==='diagram'&&b.docId;
    const id=doc||b.resourceId;
    const kind=doc?'document':'resource';
    if(!id||seen.has(kind+id))continue;
    seen.add(kind+id);
    for(const row of projectRows(id,kind))result.push({...row,host});
  }
  return result;
}

// Attach generated labels only to rendered elements. The saved text, selection
// offsets, copy/paste data and contenteditable subtree remain untouched.
function paragraphNodes(root) {
  const body=root.querySelector('.markdown-body:not([contenteditable])');
  if (!body) return [];
  return [...body.querySelectorAll('p,h1,h2,h3,h4,h5,h6,li,pre,table,hr')].filter(el=>
    !(el.matches('p')&&el.closest('li'))&&!el.closest('[contenteditable]'));
}

export function createWikiAuthors(context) {
  let panel,identity,highlight,highlightTimer;
  const tables=tableAuthorTargets(refresh);
  const marks=new Set(),targets=new Map();
  const root=()=>document.querySelector('#main-content');
  function clear() {
    for (const el of marks) el.removeAttribute('data-paragraph-author');
    marks.clear();targets.clear();
  }
  function mark(el,row) {
    if (!el||el.closest('[contenteditable],textarea,input'))return;
    targets.set(row,el);
    el.dataset.paragraphAuthor=row.author||'未记录';
    marks.add(el);
  }
  function decorate(rows,open) {
    clear();
    const main=root();
    main?.classList.toggle('authors-visible',open);
    if (!open||!main){tables.clear();return;}
    const elements=new Map();
    for(const el of main.querySelectorAll('.wiki-block[data-block],.home-module[data-home-module]')) {
      elements.set(el.dataset.block?'block:'+el.dataset.block:'module:'+el.dataset.homeModule,el);
    }
    const groups=new Map();
    const {page,state,pending}=context();
    for (const row of rows) {
      const group=(row.host||'')+'|'+row.key;
      if(!groups.has(group))groups.set(group,[]);
      groups.get(group).push(row);
    }
    for (const items of groups.values()) {
      const first=items[0],key=first.key,container=elements.get(first.host);
      if(container)for(const row of items)targets.set(row,container);
      if(pending||first.host&&!key.startsWith(first.host+':'))continue;
      if(key==='title') {
        const title=main.querySelector('.article-title,.project-home-title h1');
        if(title&&title.textContent===first.text)mark(title,first);
      } else if(key==='summary'){
        const summary=main.querySelector('.article-summary');
        if(items.length===1&&summary?.textContent===page?.summary)mark(summary,first);
        else if(summary)for(const row of items)targets.set(row,summary);
      } else if(key==='name'&&state.route==='resource'){
        mark(main.querySelector('.resource-page__header h1'),first);
      } else if(container) {
        const suffix=key.slice(first.host.length+1);
        if(suffix==='title')mark(container.querySelector('.home-module-heading'),first);
        if(suffix==='caption'&&items.length===1)mark(container.querySelector('figcaption'),first);
        if(suffix!=='content')continue;
        const preview=container.querySelector('.block-content,.home-module-body');
        if (!preview||preview.querySelector('[contenteditable],textarea'))continue;
        const single=preview.querySelector('.block-heading,.code-language');
        if(single&&items.length===1){mark(single,first);continue;}
        const nodes=paragraphNodes(preview);
        // Complex Markdown can produce a different number of rendered nodes.
        // Never infer the author of a paragraph by an uncertain DOM offset.
        if(nodes.length===items.length)nodes.forEach((el,i)=>mark(el,items[i]));
      }
    }
    for(const row of rows)if(row.selectable===undefined)row.selectable=targets.has(row);
  }
  function select(row) {
    const target=row.tableTarget||targets.get(row);
    if(row.selectable===false||!target?.isConnected)return;
    clearTimeout(highlightTimer);
    highlight?.classList.remove('author-located');
    highlight=target;
    target.classList.add('author-located');
    target.scrollIntoView({block:'center',inline:'nearest'});
    highlightTimer=setTimeout(()=>highlight.classList.remove('author-located'),1800);
  }
  function destroy() {
    panel?.destroy();
    panel=identity=null;
    clearTimeout(highlightTimer);
    highlight?.classList.remove('author-located');
    highlight=null;
  }
  function attach(host) {
    const {project,state,page,resource}=context();
    const {route}=state;
    if(!host||!project||!(route==='home'||route==='page'&&page&&page.kind!=='board'||
      route==='resource'&&resource&&resource.record.kind!=='visualBoard')){destroy();return;}
    const next=[project.id,route,state.pageId,state.resourceId].join(':');
    if(next!==identity)destroy();
    identity=next;
    if(panel)panel.attach(host);
    else panel=mountAuthorPanel(host,{wiki:true,select,decorate,savedOnly:()=>context().pending,rows:()=>{
      const {project,page,state,resource}=context();
      return tables.prepare(root(),wikiAuthorRows(project,state.route,page,resource));
    }});
    refresh();
  }
  let frame;
  function refresh() {
    if(!panel?.open||frame)return;
    frame=requestAnimationFrame(()=>{frame=null;panel?.refresh();});
  }
  return {attach,refresh,destroy};
}
