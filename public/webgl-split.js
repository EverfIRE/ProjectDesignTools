export function mountWebGLSplit(layout){
 const handle=layout.querySelector('[data-webgl-split]');
 let gesture=null,ratio=48;
 function setRatio(value){
  ratio=Math.round(Math.max(27,Math.min(73,value)));
  layout.style.setProperty('--webgl-split',ratio+'%');
  handle.setAttribute('aria-valuenow',ratio);
 }
 function finish(cancel=false){
  if(!gesture)return;
  const {id,initial}=gesture;gesture=null;
  if(cancel)setRatio(initial);
  delete layout.dataset.splitting;
  if(handle.hasPointerCapture(id))handle.releasePointerCapture(id);
 }
 handle.addEventListener('pointerdown',event=>{
  if(event.button!==0||gesture)return;
  event.preventDefault();
  handle.focus({preventScroll:true});
  gesture={id:event.pointerId,initial:ratio,x:event.clientX};
  layout.dataset.splitting='';
  handle.setPointerCapture(event.pointerId);
 });
 handle.addEventListener('pointermove',event=>{
  if(gesture?.id!==event.pointerId)return;
  setRatio(gesture.initial+(event.clientX-gesture.x)*100/layout.clientWidth);
 });
 handle.addEventListener('pointerup',event=>{if(gesture?.id===event.pointerId)finish();});
 for(const type of ['pointercancel','lostpointercapture'])handle.addEventListener(type,event=>{
  if(gesture?.id===event.pointerId)finish(true);
 });
 handle.addEventListener('keydown',event=>{
  const step=event.shiftKey?10:3;
  const targets={ArrowLeft:ratio-step,ArrowRight:ratio+step,Home:27,End:73};
  if(event.key==='Escape'&&gesture){event.preventDefault();event.stopPropagation();finish(true);}
  else if(Object.hasOwn(targets,event.key)){event.preventDefault();setRatio(targets[event.key]);}
 });
 handle.addEventListener('dblclick',()=>setRatio(48));
 setRatio(ratio);
 return finish;
}
