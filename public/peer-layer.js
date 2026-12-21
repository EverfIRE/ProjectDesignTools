import {peerSource,sourceKey} from './resource-presence.js';
// Draw into a separate, clipped layer. Remote pointers never capture input or
// change the local browser selection, viewport, editor focus or undo stack.
export const visiblePeers=(session,surface)=>session.isShared?session.peers.filter(p=>p.clientId!==session.room?.clientId&&p.surface===surface):[];
export function peerLayer(host){
 const layer=document.createElement('div');
 layer.className='peer-layer';layer.ariaHidden='true';
 host.append(layer);
 // Reuse pointer/label nodes across animation frames. Cache dimensions once
 // per frame so that drawing many labels never forces layout for every peer.
 let count=0,width,height;
 const used=[];
 const add=(cls,x,y,color,w,h)=>{
  let el=layer.children[count++];
  if(!el){el=document.createElement('div');layer.append(el);}
  if(el.className!==cls){el.className=cls;el.textContent='';}
  if(el.hasAttribute('data-moving'))delete el.dataset.moving;
  el.style.setProperty('--peer',/^#[a-f0-9]{6}$/i.test(color)?color:'#31725f');
  el.style.transformOrigin='';
  el.style.transform=`translate3d(${x}px,${y}px,0)`;
  el.style.width=w==null?'':Math.max(0,w)+'px';
  el.style.height=h==null?'':Math.max(0,h)+'px';
  return el;
 };
 function begin(){count=used.length=0;width=height=undefined;}
 return {
  layer,add,begin,
  finish(){while(layer.childElementCount>count)layer.lastElementChild.remove();},
  clear(){begin();if(layer.childElementCount)layer.replaceChildren();},
  rect(p,box){add('peer-selection',box.x,box.y,p.color,box.width,box.height);},
  pointer(p,x,y){add('peer-pointer',x,y,p.color);},
  label(p,x,y){
   width??=layer.clientWidth;height??=layer.clientHeight;
   const labelWidth=Math.min(150,24+[...p.nickname].length*12);
   x=Math.max(0,Math.min(width-labelWidth,x));y=y>=23?y-22:Math.max(0,y+4);
   while(used.some(pt=>Math.abs(pt.x-x)<labelWidth&&Math.abs(pt.y-y)<21)&&y<height-46)y+=22;
   used.push({x,y});const tag=add('peer-label',x,y,p.color);if(tag.textContent!==p.nickname)tag.textContent=p.nickname;
  },
  range(p,el,origin={x:0,y:0}){
   const offset=pos=>el.visibleOffset?.(pos)??pos;
   const start=offset(p.range.start),end=offset(p.range.end),rect=el.getBoundingClientRect();
   if(!rect.width||!rect.height)return;
   const mirror=el.matches('input,textarea')?controlMirror(el,rect):null;
   const target=mirror||el;
   try{
    const tree=document.createTreeWalker(target,NodeFilter.SHOW_TEXT);
    let node=tree.nextNode(),offset=0;
    const at=pos=>{
     while(node&&pos>offset+node.length){
      const next=tree.nextNode();if(!next)break;
      offset+=node.length;node=next;
     }
     return node?[node,Math.min(node.length,pos-offset)]:[target,0];
    };
    const r=document.createRange();
    r.setStart(...at(start));r.setEnd(...at(end));
    const clip=(box,caret)=>{
     const x=Math.max(rect.left,box.left),y=Math.max(rect.top,box.top);
     const w=caret?2:Math.min(rect.right,box.right)-x,h=Math.min(rect.bottom,box.bottom)-y;
     if(h<=0||w<=0||x>rect.right||box.right<rect.left)return;
     add(caret?'peer-caret':'peer-highlight',x-origin.x,y-origin.y,p.color,w,h);
     return {x:x-origin.x,y:y-origin.y};
    };
    if(start!==end)for(const box of r.getClientRects())clip(box,false);
    r.collapse(false);
    const b=r.getBoundingClientRect();
    return b.height?clip(b,true):undefined;
   }finally{mirror?.remove();}
  }
 };
}
function controlMirror(el,rect){
 const mirror=document.createElement('div'),style=getComputedStyle(el);
 for(const key of ['font','fontKerning','lineHeight','padding','letterSpacing','textAlign','wordSpacing','tabSize','direction','textIndent','textTransform','wordBreak','overflowWrap','whiteSpace'])mirror.style[key]=style[key];
 Object.assign(mirror.style,{position:'fixed',visibility:'hidden',pointerEvents:'none',boxSizing:'border-box',top:rect.top+el.clientTop-el.scrollTop+'px',left:rect.left+el.clientLeft-el.scrollLeft+'px',width:el.clientWidth+'px',whiteSpace:el.tagName==='INPUT'?'pre':'pre-wrap',overflowWrap:'break-word'});
 mirror.textContent=el.value+'\u200b';document.body.append(mirror);
 return mirror;
}

export function blockSource(item,page){
 const block=page?item:item.block;
 return block?sourceKey({pageId:page?.id,homeModuleId:page?null:item.id,blockId:block.id,resourceId:block.resourceId,docId:block.docId}):'';
}

export function articlePresence({session,currentPage,state,board,previewRange}){
 let pointer=null,frame=0,view;
 function render(){
  frame=0;
  const home=state.route==='home',page=state.route==='page'?currentPage():null;
  const main=document.getElementById('main-content');
  const grid=main?.querySelector(home?'.home-module-grid':page?'#block-grid':'[data-resource-page]');
  if(!grid||!session.isShared)return view?.clear();
  const peers=session.peers.filter(p=>p.clientId!==session.room?.clientId);
  if(!peers.length)return view?.clear();
  view??=peerLayer(document.body);view.begin();const clip=main.getBoundingClientRect();
  view.layer.style.clipPath=`inset(${clip.top}px ${innerWidth-clip.right}px ${innerHeight-clip.bottom}px ${clip.left}px)`;
  const sections=new Map([...grid.querySelectorAll(home?':scope > [data-home-module], :scope > :is(.home-library,.home-activity) > [data-home-module]':':scope > .wiki-block')].map(el=>[home?el.dataset.homeModule:el.dataset.block,el]));
  const locations=new Map();
  for(const item of (home?session.project.home?.modules:page?.blocks)||[]){
    const key=blockSource(item,page);
    if(!key)continue;
    if(!locations.has(key))locations.set(key,[]);
    locations.get(key).push(sections.get(item.id));
  }
  for(const p of peers){
   let label;
   const key=peerSource(p);
   if(key){
    const items=key===grid.dataset.resourcePage?[grid]:locations.get(key)||[];
    for(const item of items){
     if(!item||p.surface==='library'||p.surface==='spreadsheet'&&item.querySelector('.ws-peers')||p.surface==='smartTable'&&item.querySelector('.sd-reader'))continue;
     const rect=item.getBoundingClientRect();
     if(rect.bottom<clip.top||rect.top>clip.bottom||rect.left>clip.right||rect.right<clip.left)continue;
     if(p.surface==='resource'&&p.cursor&&key===grid.dataset.resourcePage){
       const x=rect.x+p.cursor.x*rect.width,y=rect.y+p.cursor.y*rect.height;
       view.pointer(p,x,y);view.label(p,x+9,y+35);
     }else if(p.surface!=='resource'){
       view.rect(p,rect);view.label(p,rect.x+5,Math.max(clip.y+24,rect.y));
     }
    }
    continue;
   }
   if(home?p.surface!=='home':!page||p.surface!=='article'||p.pageId!==page.id)continue;
   if(p.motion&&['drop','resize'].includes(p.motion.kind)){
    const r=grid.getBoundingClientRect(),m=p.motion;
    const x=r.x+m.x*r.width,y=r.y+m.y*r.height;
    view.add('peer-selection peer-motion',x,y,p.color,m.w*r.width,m.h);
    label={x,y};
   }
   for(const id of p.selection){
    const section=sections.get(id);if(!section)continue;
    const rect=section.getBoundingClientRect();
    view.rect(p,rect);label??={x:rect.x,y:rect.y};
   }
   if(home&&p.range){
    const id=p.selection[0],field=p.range.field;
    const section=id?sections.get(id):main.querySelector('.project-home-title');
    const target=section?.querySelector(field==='title'?'input[data-home-title],.home-heading-input':('[data-home-block-field="'+field+'"]'))||
     section?.querySelector(field==='title'?'.home-module-heading,h1':field==='caption'?'figcaption':'.markdown-body,.block-heading,.code-card pre');
    const block=session.project.home?.modules.find(item=>item.id===id)?.block;
    if(target)label=view.range(previewRange?.(p,target,block)??p,target)||label;
   }
   if(!home&&p.range){
    const section=p.blockId?sections.get(p.blockId):main.querySelector('.article-header');
    const reading=p.range.field==='preview';
    const field=[...(section?.querySelectorAll('[data-block-field],[data-page-field]')||[])].find(el=>(el.dataset.blockField||el.dataset.pageField)===(reading?'content':p.range.field));
    const body=section?.querySelector(':scope > .block-content');
    const preview=!p.blockId?section?.querySelector(p.range.field==='title'?'.article-title':'.article-summary'):
     reading?body:p.range.field==='caption'?body?.querySelector('figcaption'):
     p.range.field==='content'?body?.querySelector('.markdown-body,.block-heading,.code-card pre')||body:null;
    const inspector=[...main.querySelectorAll('[data-editor-panel] [data-block-field],[data-editor-panel] [data-page-field]')]
      .find(el=>(el.dataset.blockField||el.dataset.pageField)===p.range.field&&(el.dataset.blockId||null)===p.blockId&&el.offsetWidth);
    if(inspector)view.range(p,inspector);
    if(field||preview){
     const target=field||preview;
     const block=page.blocks.find(item=>item.id===p.blockId);
     const peer=reading&&field&&body?previewRange?.(p,body,block,true):previewRange?.(p,target,block);
     label=view.range(peer??p,target)||label;
    }
    if(!label&&section)label=section.getBoundingClientRect();
   }
   if(p.cursor){
    const rect=(p.header?main.querySelector('.article-header'):p.anchorId?sections.get(p.anchorId):grid)?.getBoundingClientRect();
    if(rect){
     const x=rect.x+p.cursor.x*rect.width,y=rect.y+p.cursor.y*rect.height;
     view.pointer(p,x,y);
     if(!p.range)label={x:x+9,y:y+35};
    }
   }
   if(label&&label.y>=clip.top-20&&label.y<clip.bottom)view.label(p,label.x,label.y);
  }
  view.finish();
 }
 function draw(){if(!frame)frame=requestAnimationFrame(render);}
 function selectedPreview(){
  const selection=window.getSelection();
  if(!selection?.rangeCount||selection.isCollapsed)return;
  const range=selection.getRangeAt(0),startNode=range.startContainer;
  const body=(startNode.nodeType===1?startNode:startNode.parentElement)?.closest('.block-content');
  if(!body||!body.contains(range.endContainer)||!body.closest('#block-grid'))return;
  const blockId=body.closest('.wiki-block')?.dataset.block;
  const prefix=document.createRange();prefix.selectNodeContents(body);prefix.setEnd(range.startContainer,range.startOffset);
  const start=prefix.toString().length;
  return {blockId,range:{field:'preview',start,end:start+range.toString().length}};
 }
 function publish(){
  if(!session.isShared||!session.ready)return;
  if(board()?.sendPresence){board().sendPresence();return;}
  const home=state.route==='home',page=state.route==='page'?currentPage():null;
  const surface=home?'home':page?'article':state.route==='resource'?'resource':'workspace';
  const el=document.activeElement,t=el?.wikiField?.target;
  const active=page&&t?.pageId===page.id&&el.selectionStart!=null;
  const reading=page&&!active&&selectedPreview();
  let range=active?{field:t.field,start:el.selectionStart,end:el.selectionEnd}:reading?.range;
  const blockId=page?(active?t.blockId:reading?.blockId||state.selectedBlockId||null):null;
  let selected=home&&state.homeEditing?state.selectedHomeModuleIds.slice(0,100):page?(reading?.blockId?[reading.blockId]:state.selectedBlockIds.slice(0,100)):[];
  if(home&&state.homeEditing&&el?.selectionStart!=null){
   const field=el.hasAttribute('data-home-title')?'title':el.dataset.homeField||el.dataset.homeBlockField;
   const id=el.closest('[data-home-module]')?.dataset.homeModule||el.closest('[data-home-owner]')?.dataset.homeOwner;
   if(el.hasAttribute('data-home-title'))selected=[];
   else if(id)selected=[id];
   if(field&&(!id||session.project.home?.modules.some(m=>m.id===id)))range={field,start:el.selectionStart,end:el.selectionEnd};
  }
  const valid=id=>page?.blocks.some(b=>b.id===id);
  let motion;
  if(state.resizing||state.placementDragging){
   const grid=document.querySelector(home?'.home-module-grid':'#block-grid');
   const source=grid?.querySelector('.component-resizing,.is-placement-source');
   const id=home?source?.dataset.homeModule:source?.dataset.block;
   if(id)selected=[id];
   const box=grid?.querySelector('.component-resizing,.component-drop-indicator')?.getBoundingClientRect();
   const bounds=grid?.getBoundingClientRect();
   if(box&&bounds.width&&bounds.height)motion={kind:state.resizing?'resize':'drop',x:(box.x-bounds.x)/bounds.width,y:(box.y-bounds.y)/bounds.height,w:box.width/bounds.width,h:box.height};
  }
  const position=pointer?.route===location.hash?pointer.data:{cursor:null};
  session.sendPresence({surface,docId:session.project.documents[0].id,pageId:page?.id||null,blockId:valid(blockId)?blockId:null,
    sourceKey:surface==='resource'?document.querySelector('[data-resource-page]')?.dataset.resourcePage:undefined,
    range,selection:selected,motion,editing:!!active||!!(home&&range)||!!motion||!!(home&&state.homeEditing&&el?.matches('[data-home-mutable]')),...position});
 }
 for(const name of ['selectionchange','input','focusin','focusout','keyup'])document.addEventListener(name,()=>{
  if(!session.isShared||!document.querySelector('#block-grid,.home-module-grid,[data-resource-page]'))return;
  queueMicrotask(publish);draw();
 });
 function point(e){
  if(!session.isShared)return;
  const anchor=e.target.closest?.('[data-home-module],.home-module-grid,#block-grid > .wiki-block,#block-grid,.article-header,[data-resource-page]');
  if(!anchor){if(pointer){pointer=null;publish();}return;}
  const r=anchor.getBoundingClientRect();
  if(!r.width||!r.height)return;
  pointer={route:location.hash,data:{anchorId:anchor.dataset.homeModule||anchor.dataset.block,header:anchor.matches('.article-header'),cursor:{x:(e.clientX-r.x)/r.width,y:(e.clientY-r.y)/r.height}}};
  publish();
 }
 // Resize handles and native drops consume events before bubbling. Read
 // the DOM only after the gesture has updated the local geometry.
 let pointFrame=0,sample;
 function track(event){
  if(!session.isShared)return;
  sample=event;
  if(!pointFrame)pointFrame=requestAnimationFrame(()=>{pointFrame=0;point(sample);sample=null;});
 }
 for(const type of ['pointermove','dragover'])document.addEventListener(type,track,{capture:true,passive:true});
 document.documentElement.addEventListener('pointerleave',()=>{cancelAnimationFrame(pointFrame);pointFrame=0;sample=null;if(pointer){pointer=null;publish();}});
 window.addEventListener('scroll',draw,true);window.addEventListener('resize',draw);
 return {draw,publish,selectedPreview};
}
