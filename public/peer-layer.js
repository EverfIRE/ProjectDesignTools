// Draw into a separate, clipped layer. Remote pointers never capture input or
// change the local browser selection, viewport, editor focus or undo stack.
export const visiblePeers=(session,surface)=>session.isShared?session.peers.filter(p=>p.clientId!==session.room?.clientId&&p.surface===surface):[];
export function peerLayer(host){
 const layer=document.createElement('div');
 layer.className='peer-layer';layer.ariaHidden='true';
 host.append(layer);
 const add=(cls,x,y,color,w,h)=>{
  const el=document.createElement('div');el.className=cls;
  el.style.setProperty('--peer',/^#[a-f0-9]{6}$/i.test(color)?color:'#31725f');
  el.style.transform=`translate3d(${x}px,${y}px,0)`;
  if(w!=null)el.style.width=Math.max(0,w)+'px';
  if(h!=null)el.style.height=Math.max(0,h)+'px';
  layer.append(el);return el;
 };
 const used=[];
 return {
  layer,add,
  clear(){layer.replaceChildren();used.length=0;},
  rect(p,box){add('peer-selection',box.x,box.y,p.color,box.width,box.height);},
  pointer(p,x,y){add('peer-pointer',x,y,p.color);},
  label(p,x,y){
   const width=Math.min(150,24+[...p.nickname].length*12);
   x=Math.max(0,Math.min(layer.clientWidth-width,x));y=y>=23?y-22:Math.max(0,y+4);
   while(used.some(pt=>Math.abs(pt.x-x)<width&&Math.abs(pt.y-y)<21)&&y<layer.clientHeight-46)y+=22;
   used.push({x,y});const tag=add('peer-label',x,y,p.color);tag.textContent=p.nickname;
  },
  range(p,el,origin={x:0,y:0}){
   const {start,end}=p.range,rect=el.getBoundingClientRect();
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

export function articlePresence({session,currentPage,state,board}){
 let pointer=null,frame=0,view;
 function render(){
  frame=0;view?.clear();
  const page=currentPage(),grid=document.getElementById('block-grid'),main=document.getElementById('main-content');
  if(!page||state.route!=='page'||!grid)return;
  const peers=visiblePeers(session,'article').filter(p=>p.pageId===page.id);
  if(!peers.length)return;
  view??=peerLayer(document.body);const clip=main.getBoundingClientRect();
  view.layer.style.clipPath=`inset(${clip.top}px ${innerWidth-clip.right}px ${innerHeight-clip.bottom}px ${clip.left}px)`;
  const sections=new Map([...grid.querySelectorAll(':scope > .wiki-block')].map(el=>[el.dataset.block,el]));
  for(const p of peers){
   let label;
   for(const id of p.selection){
    const section=sections.get(id);if(!section)continue;
    const rect=section.getBoundingClientRect();
    view.rect(p,rect);label??={x:rect.x,y:rect.y};
   }
   if(p.range){
    const section=p.blockId?sections.get(p.blockId):main.querySelector('.article-header');
    const field=p.range.field==='preview'?null:[...(section?.querySelectorAll('[data-block-field],[data-page-field]')||[])].find(el=>(el.dataset.blockField||el.dataset.pageField)===p.range.field);
    const preview=section?.querySelector(p.blockId?':scope > .block-content':p.range.field==='title'?'.article-title':'.article-summary');
    if(field||preview)label=view.range(p,field||preview)||label;
   }
   if(p.cursor){
    const rect=(p.anchorId?sections.get(p.anchorId):grid)?.getBoundingClientRect();
    if(rect){
     const x=rect.x+p.cursor.x*rect.width,y=rect.y+p.cursor.y*rect.height;
     view.pointer(p,x,y);
     if(!p.range)label={x:x+9,y:y+35};
    }
   }
   if(label)view.label(p,label.x,label.y);
  }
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
  const page=state.route==='page'?currentPage():null;
  const el=document.activeElement,t=el?.wikiField?.target;
  const active=page&&t?.pageId===page.id&&el.selectionStart!=null;
  const reading=page&&!active&&selectedPreview();
  const range=active?{field:t.field,start:el.selectionStart,end:el.selectionEnd}:reading?.range;
  const blockId=page?(active?t.blockId:reading?.blockId||state.selectedBlockId||null):null;
  const selected=page?(reading?.blockId?[reading.blockId]:state.selectedBlockIds.slice(0,100)):[];
  const valid=id=>page?.blocks.some(b=>b.id===id);
  session.sendPresence({surface:'article',docId:session.project.documents[0].id,pageId:page?.id||null,blockId:valid(blockId)?blockId:null,
    range,selection:selected,...(pointer&&page&&page.id===pointer.pageId?pointer:{cursor:null})});
 }
 for(const name of ['selectionchange','input','focusin','focusout'])document.addEventListener(name,()=>{
  if(!session.isShared||!document.getElementById('block-grid'))return;
  queueMicrotask(publish);draw();
 });
 document.addEventListener('pointermove',e=>{
  if(!session.isShared||!document.getElementById('block-grid'))return;
  const anchor=e.target.closest('.wiki-block,#block-grid');
  if(!anchor){if(pointer){pointer=null;publish();}return;}
  const r=anchor.getBoundingClientRect();
  if(!r.width||!r.height)return;
  pointer={pageId:currentPage()?.id,anchorId:anchor.dataset.block,cursor:{x:(e.clientX-r.x)/r.width,y:(e.clientY-r.y)/r.height}};
  publish();
 },{passive:true});
 document.documentElement.addEventListener('pointerleave',()=>{if(pointer){pointer=null;publish();}});
 window.addEventListener('scroll',draw,true);window.addEventListener('resize',draw);
 return {draw,publish,selectedPreview};
}
