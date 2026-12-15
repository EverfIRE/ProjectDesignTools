const interactive='a,button,input,textarea,select,label,summary,video,iframe,[contenteditable],[data-resize-handle],[data-component-interactive]';

export function mountComponentMarquee(root,{readSurface,readSelection,writeSelection,onActive}){
 const view=root.ownerDocument.defaultView;
 let press=null,suppressClick=false,scrollFrame=0;
 const bounds=(x,y,endX,endY)=>({left:Math.min(x,endX),top:Math.min(y,endY),right:Math.max(x,endX),bottom:Math.max(y,endY)});
 const overlaps=(a,b)=>Math.min(a.right,b.right)>Math.max(a.left,b.left)&&Math.min(a.bottom,b.bottom)>Math.max(a.top,b.top);
 function clear(){
  if(!press)return null;
  const old=press;press=null;
  view.cancelAnimationFrame(scrollFrame);scrollFrame=0;
  old.overlay?.remove();
  for(const item of old.surface.grid.querySelectorAll('.is-marquee-selected'))item.classList.remove('is-marquee-selected');
  root.classList.remove('is-marquee-active');
  if(root.hasPointerCapture(old.pointerId))root.releasePointerCapture(old.pointerId);
  if(old.overlay)onActive(false);
  return old;
 }
 function selectAt(event){
  const current=readSurface();
  if(current?.grid!==press?.surface.grid){clear();return;}
  const clip=root.getBoundingClientRect();
  const x=Math.max(clip.left,Math.min(clip.right,event.clientX)),y=Math.max(clip.top,Math.min(clip.bottom,event.clientY));
  const rect=bounds(press.x-root.scrollLeft,press.y-root.scrollTop,x,y);
  const shown={left:Math.max(rect.left,clip.left),top:Math.max(rect.top,clip.top),right:Math.min(rect.right,clip.right),bottom:Math.min(rect.bottom,clip.bottom)};
  Object.assign(press.overlay.style,{left:shown.left+'px',top:shown.top+'px',
   width:Math.max(0,shown.right-shown.left)+'px',height:Math.max(0,shown.bottom-shown.top)+'px'});
  const ids=new Set(press.base);
  for(const item of current.grid.querySelectorAll(current.items)){
   const size=item.getBoundingClientRect(),id=item.dataset[current.id];
   if(id&&overlaps(rect,size))ids.add(id);
   item.classList.toggle('is-marquee-selected',ids.has(id));
  }
  press.ids=[...ids];
 }
 function scrollNearEdge(){
  if(!press?.overlay)return;
  const clip=root.getBoundingClientRect(),edge=48;
  const velocity=(point,start,end)=>point<start+edge?-Math.min(26,(start+edge-point)/2):point>end-edge?Math.min(26,(point-end+edge)/2):0;
  const left=root.scrollLeft,top=root.scrollTop;
  const dx=velocity(press.point.clientX,clip.left,clip.right),dy=velocity(press.point.clientY,clip.top,Math.min(clip.bottom,view.innerHeight));
  if(dx||dy)root.scrollBy({left:dx,top:dy,behavior:'instant'});
  if(left!==root.scrollLeft||top!==root.scrollTop)selectAt(press.point);
  if(press?.overlay)scrollFrame=view.requestAnimationFrame(scrollNearEdge);
 }
 root.addEventListener('pointerdown',event=>{
  suppressClick=false;
  if(event.button!==0||event.pointerType!=='mouse'||event.target.closest?.(interactive))return;
  const surface=readSurface();
  if(!surface||!surface.zone.contains(event.target))return;
  const item=event.target.closest(surface.items);
  if(item&&!event.shiftKey)return;
  if(!item&&event.target!==surface.grid&&!surface.grid.contains(event.target)&&event.target!==surface.zone)return;
  press={surface,pointerId:event.pointerId,x:event.clientX+root.scrollLeft,y:event.clientY+root.scrollTop,
   startX:event.clientX,startY:event.clientY,base:event.ctrlKey||event.metaKey?readSelection(surface):[]};
 });
 root.addEventListener('pointermove',event=>{
  if(press?.pointerId!==event.pointerId)return;
  if(!(event.buttons&1)){clear();return;}
  if(!press.overlay){
   if(Math.hypot(event.clientX-press.startX,event.clientY-press.startY)<6)return;
   if(readSurface()?.grid!==press.surface.grid){clear();return;}
   press.overlay=root.ownerDocument.createElement('div');press.overlay.className='component-marquee';
   press.overlay.setAttribute('aria-hidden','true');root.append(press.overlay);
   root.setPointerCapture(event.pointerId);root.classList.add('is-marquee-active');
   view.getSelection()?.removeAllRanges();suppressClick=true;onActive(true);
  }
  event.preventDefault();press.point={clientX:event.clientX,clientY:event.clientY};selectAt(press.point);
  if(press?.overlay&&!scrollFrame)scrollFrame=view.requestAnimationFrame(scrollNearEdge);
 });
 view.addEventListener('pointerup',event=>{
  if(press?.pointerId!==event.pointerId)return;
  if(press.overlay){selectAt(event);event.preventDefault();}
  const finished=clear();
  if(finished?.overlay)writeSelection(finished.surface,finished.ids||[]);
 });
 view.addEventListener('pointercancel',clear);
 view.addEventListener('blur',clear);
 root.addEventListener('lostpointercapture',clear);
 root.ownerDocument.addEventListener('keydown',event=>{
  if(event.key!=='Escape'||!press)return;
  clear();event.preventDefault();
 },true);
 root.addEventListener('click',event=>{
  if(suppressClick&&event.detail>0){suppressClick=false;event.preventDefault();event.stopImmediatePropagation();}
 },true);
}

