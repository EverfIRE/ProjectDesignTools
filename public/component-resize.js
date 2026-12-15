import {esc} from './wiki-ui.js';
import {COMPONENT_COLUMNS,COMPONENT_RESIZE_HANDLES,normalizeComponentSize,componentSizeSignature,resizeComponentSize,createResizeRequest,assertComponentSizeContext,captureResizeContext} from './core/component-size.js';
export {prepareComponentResize} from './core/component-size.js';

const names={n:'上边',ne:'右上角',e:'右边',se:'右下角',s:'下边',sw:'左下角',w:'左边',nw:'左上角'};
const mounted=new WeakMap();
const dimensions=size=>`宽度 ${size.span}/${COMPONENT_COLUMNS}，高度 ${size.height==null?'自动':`${size.height} 像素`}`;
const instruction='方向键调整，Enter 保存，Escape 取消；上下边双击恢复自动高度';
const itemSelector='[data-component-size]';

/** Add to any direct child of a 12-column grid, including home module wrappers. */
export function componentSizeAttributes(item){
 const size=normalizeComponentSize(item);
 return `data-component-size="${esc(item.id)}" data-component-span="${size.span}" data-component-height="${size.height??'auto'}" style="--component-span:${size.span};${size.height==null?'':`--component-height:${size.height}px;`}"`;
}
export function renderResizeHandles({id,label='组件',span=12,height=null}={}){
 const size=normalizeComponentSize({span,height});
 return `<div class="component-resize-handles" role="group" aria-label="${esc(label)}尺寸">${COMPONENT_RESIZE_HANDLES.map(handle=>`<button type="button" class="component-resize-handle component-resize-handle--${handle}" data-component-resize="${esc(id)}" data-resize-component="${esc(id)}" data-resize-handle="${handle}" aria-label="调整${esc(label)}${names[handle]}，${dimensions(size)}" title="${names[handle]}：${instruction}" draggable="false"></button>`).join('')}</div>`;
}

/** A preview changes DOM geometry only; persistence is a single guarded callback. */
export function mountComponentResize({root,getItems,getContext=()=>null,isEditable=()=>false,onResize,onStateChange=()=>{},onError=()=>{},gridSelector='#block-grid',contentSelector=':scope > .component-size-content, :scope > .block-content'}={}){
 if(!root)return Object.assign(()=>{},{cancel:()=>{},refresh:()=>{}});
 mounted.get(root)?.();
 const document=root.ownerDocument,view=document?.defaultView||globalThis;
 const eventRoot=document?.addEventListener?document:root;
 const requestFrame=view.requestAnimationFrame?.bind(view),cancelFrame=view.cancelAnimationFrame?.bind(view);
 let active=null,pending=null,disposed=false,frame=0,live=null;
 const listeners=[];
 function listen(target,type,callback,options){target?.addEventListener?.(type,callback,options);listeners.push(()=>target?.removeEventListener?.(type,callback,options));}
 function report(error){try{onError(error);}catch{ /* A consumer error must not leave capture or listeners active. */ }}
 function notify(){
  root.classList.toggle('component-resize-active',!!active);
  root.classList.toggle('component-resize-pending',!!pending);
  try{onStateChange({active:!!active,pending:!!pending,id:active?.id||pending?.id||null});}catch(error){report(error);}
 }
 function announce(text){
  if(!live){live=document?.createElement?.('div');if(!live)return;live.className='component-resize-status';live.setAttribute('role','status');live.setAttribute('aria-live','polite');root.append(live);}
  live.textContent=text;
 }
 function takeSnapshot(element){
  return {values:['--component-span','--component-height'].map(name=>[name,element.style.getPropertyValue(name),element.style.getPropertyPriority?.(name)||'']),data:['componentSpan','componentHeight','span'].map(name=>[name,element.dataset[name]])};
 }
 function restore(session){
  for(const [name,value,priority] of session.snapshot.values){if(value)session.element.style.setProperty(name,value,priority);else session.element.style.removeProperty(name);}
  for(const [name,value] of session.snapshot.data){if(value===undefined)delete session.element.dataset[name];else session.element.dataset[name]=value;}
  session.element.classList.remove('component-resizing');
  updateLabels(session.element,session.initial);
 }
 function updateLabels(element,size){
  for(const handle of element.querySelectorAll('[data-resize-handle]')){
   if(!handle.dataset.resizeLabel)handle.dataset.resizeLabel=handle.getAttribute('aria-label')?.split('，')[0]||`调整组件${names[handle.dataset.resizeHandle]}`;
   handle.setAttribute('aria-label',`${handle.dataset.resizeLabel}，${dimensions(size)}`);
  }
 }
 function preview(session,size){
  session.next=size;
  session.element.style.setProperty('--component-span',String(size.span));
  if(size.height==null)session.element.style.removeProperty('--component-height');else session.element.style.setProperty('--component-height',`${size.height}px`);
  session.element.dataset.componentSpan=String(size.span);session.element.dataset.componentHeight=String(size.height??'auto');
  if(session.element.dataset.span!==undefined)session.element.dataset.span=String(size.span);
  updateLabels(session.element,size);announce(dimensions(size));
 }
 function release(session){
  if(session.pointerId==null)return;
  try{if(session.handleElement.hasPointerCapture?.(session.pointerId))session.handleElement.releasePointerCapture(session.pointerId);}catch{ /* Capture may already be lost when the wrapper unmounts. */ }
 }
 function stopFrame(){if(frame&&cancelFrame)cancelFrame(frame);frame=0;}
 function cancel({silent=false,includePending=true}={}){
  const session=active;active=null;stopFrame();let canceled=!!session;
  if(session){session.abort.abort();restore(session);release(session);}
  if(includePending&&pending&&!pending.submitted){pending.abort.abort();restore(pending);pending=null;canceled=true;}
  // A submitted request has crossed the consumer's persistence boundary; it cannot be undone here.
  if(disposed)pending=null;else if(pending&&requestFrame)frame=requestFrame(watch);
  if(canceled&&!silent)announce('已取消尺寸调整');
  notify();return canceled;
 }
 function current(session,checkLayout=true){
  if(disposed||!root.contains(session.element)||!root.contains(session.handleElement))return false;
  try{assertComponentSizeContext(session.guard,checkLayout?getItems():session.items,getContext(),isEditable());return true;}catch{return false;}
 }
 function refresh(){
  const session=active||pending;
  if(session&&!current(session,!!active)){
   if(session.submitted){pending=null;stopFrame();notify();}
   else{cancel({silent:true});announce('页面或权限已变化，已取消尺寸调整');}
  }
 }
 function watch(){
  frame=0;refresh();
  if((active||pending)&&requestFrame)frame=requestFrame(watch);
 }
 function locate(target){
  const handle=target?.closest?.('[data-resize-handle]');
  if(!handle||!root.contains(handle)||!COMPONENT_RESIZE_HANDLES.includes(handle.dataset.resizeHandle))return null;
  const element=handle.closest(itemSelector);
  if(!element||!root.contains(element)||element.dataset.componentSize!==handle.dataset.resizeComponent)return null;
  return {handle,element,id:element.dataset.componentSize};
 }
 function begin(target,mode,pointer){
  if(disposed||pending||typeof onResize!=='function'||!isEditable())return null;
  const found=locate(target);if(!found)return null;
  if(active){if(mode==='keyboard'&&active.mode==='keyboard'&&active.handleElement===found.handle)return active;cancel({silent:true,includePending:false});}
  const items=getItems(),signature=componentSizeSignature(items),item=items?.find(item=>item.id===found.id);
  if(!signature||!item)return null;
  const grid=found.element.closest(gridSelector)||root.querySelector(gridSelector),bounds=grid?.getBoundingClientRect();
  if(!bounds||bounds.width<=0)return null;
  const styles=view.getComputedStyle?.(grid),gap=parseFloat(styles?.columnGap||styles?.gap||'0')||0;
  const body=found.element.querySelector(contentSelector)||found.element,bodyBounds=body.getBoundingClientRect();
  const initial=normalizeComponentSize(item),origin=captureResizeContext(getContext());
  const Abort=view.AbortController||globalThis.AbortController;
  const session={...found,mode,handleElement:found.handle,handle:found.handle.dataset.resizeHandle,initial,next:{...initial},signature,origin,items:items.map(item=>({id:item.id,...normalizeComponentSize(item)})),snapshot:takeSnapshot(found.element),columnWidth:(bounds.width+gap)/COMPONENT_COLUMNS,measuredHeight:bodyBounds.height,dx:0,dy:0,abort:new Abort(),pointerId:pointer?.pointerId,startX:pointer?.clientX,startY:pointer?.clientY};
  session.guard={id:session.id,signature,expectedLayout:session.items,origin,signal:session.abort.signal};
  active=session;found.element.classList.add('component-resizing');notify();
  if(requestFrame)frame=requestFrame(watch);
  return session;
 }
 function commit(){
  const session=active;if(!session)return;
  if(!current(session)){cancel();announce('页面或权限已变化，尺寸未保存');return;}
  active=null;stopFrame();release(session);session.element.classList.remove('component-resizing');
  let request;
  try{request=createResizeRequest(session.items,session.id,session.next,session.origin);}catch(error){restore(session);notify();report(error);return;}
  if(!request){restore(session);notify();return;}
  request.signal=session.abort.signal;
  request.markSubmitted=()=>{
   if(session.submitted)return;
   if(pending!==session||!current(session))throw new Error('页面或权限已变化，尺寸未提交');
   session.submitted=true;
  };
  pending=session;notify();
  if(requestFrame)frame=requestFrame(watch);
  const complete=accepted=>{
   if(pending!==session)return;
   pending=null;stopFrame();
   if(accepted===false||session.abort.signal.aborted){restore(session);announce('尺寸未保存');}else announce(`已保存，${dimensions(session.next)}`);
   notify();
  };
  const fail=error=>{
   const aborted=session.abort.signal.aborted;
   if(pending===session){restore(session);pending=null;stopFrame();notify();announce('尺寸保存失败');}
   if(!aborted&&!disposed)report(error instanceof Error?error:new Error(String(error)));
  };
  try{const result=onResize(request);if(result&&typeof result.then==='function')Promise.resolve(result).then(complete,fail);else complete(result);}catch(error){fail(error);}
 }
 function pointerdown(event){
  if(event.button!==0||event.isPrimary===false||!locate(event.target))return;
  event.preventDefault();event.stopPropagation();
  const session=begin(event.target,'pointer',event);if(!session)return;
  try{session.handleElement.setPointerCapture(event.pointerId);}catch{cancel();return;}
  session.handleElement.focus?.({preventScroll:true});
 }
 function pointermove(event){
  const session=active;if(!session||session.mode!=='pointer'||session.pointerId!==event.pointerId)return;
  event.preventDefault();event.stopPropagation();
  if(!current(session)){cancel();return;}
  session.dx=event.clientX-session.startX;session.dy=event.clientY-session.startY;
  try{preview(session,resizeComponentSize(session.initial,{handle:session.handle,dx:session.dx,dy:session.dy,columnWidth:session.columnWidth,measuredHeight:session.measuredHeight}));}catch(error){cancel();report(error);}
 }
 function pointerup(event){if(active?.mode==='pointer'&&active.pointerId===event.pointerId){event.preventDefault();event.stopPropagation();pointermove(event);commit();}}
 function pointercancel(event){if(active&&active.pointerId===event.pointerId){event.stopPropagation();cancel();}}
 function lostcapture(event){if(active?.mode==='pointer'&&active.pointerId===event.pointerId)cancel();}
 function keydown(event){
  if(event.key==='Escape'&&(active||pending)){event.preventDefault();event.stopPropagation();cancel();return;}
  const found=locate(event.target);if(!found)return;
  if(event.key==='Enter'&&active?.mode==='keyboard'){event.preventDefault();event.stopPropagation();commit();return;}
  if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key))return;
  const direction=found.handle.dataset.resizeHandle,horizontal=event.key==='ArrowLeft'||event.key==='ArrowRight';
  if((horizontal&&!/[ew]/.test(direction))||(!horizontal&&!/[ns]/.test(direction)))return;
  event.preventDefault();event.stopPropagation();
  const session=begin(event.target,'keyboard');if(!session)return;
  if(!current(session)){cancel();return;}
  const step=event.shiftKey?10:1;
  if(horizontal)session.dx+=(event.key==='ArrowRight'?1:-1)*session.columnWidth;else session.dy+=(event.key==='ArrowDown'?1:-1)*step;
  preview(session,resizeComponentSize(session.initial,{handle:session.handle,dx:session.dx,dy:session.dy,columnWidth:session.columnWidth,measuredHeight:session.measuredHeight}));
 }
 function focusout(event){if(active?.mode==='keyboard'&&event.target===active.handleElement)commit();}
 function doubleclick(event){
  const found=locate(event.target);if(!found||!['n','s'].includes(found.handle.dataset.resizeHandle))return;
  event.preventDefault();event.stopPropagation();
  const session=begin(event.target,'keyboard');if(!session)return;
  preview(session,{...session.initial,height:null});commit();
 }
 function suppress(event){if(locate(event.target)){event.preventDefault();event.stopPropagation();}}
 listen(root,'pointerdown',pointerdown,true);listen(eventRoot,'pointermove',pointermove,true);listen(eventRoot,'pointerup',pointerup,true);listen(eventRoot,'pointercancel',pointercancel,true);listen(root,'lostpointercapture',lostcapture,true);
 listen(eventRoot,'keydown',keydown,true);listen(root,'focusout',focusout);listen(root,'dblclick',doubleclick,true);listen(root,'click',suppress,true);listen(root,'dragstart',suppress,true);
 listen(view,'blur',()=>cancel());listen(document,'visibilitychange',()=>{if(document.hidden)cancel();});listen(view,'pagehide',()=>cancel());
 const dispose=()=>{if(disposed)return;disposed=true;cancel({silent:true});listeners.forEach(remove=>remove());live?.remove();live=null;if(mounted.get(root)===dispose)mounted.delete(root);};
 dispose.cancel=()=>cancel();dispose.refresh=refresh;mounted.set(root,dispose);return dispose;
}
