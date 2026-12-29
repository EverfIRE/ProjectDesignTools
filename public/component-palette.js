import {BLOCK_TYPES,typeInfo} from './wiki-content.js';
import {esc,icon} from './wiki-ui.js';
import {COMPONENT_DRAG_MIME,BLOCK_DRAG_MIME,createComponentDragPayload,parseComponentDragPayload,createBlockDragPayload,parseBlockDragPayload,pagePlacementSignature,planBlockPlacement,planBlockMove} from './core/block-placement.js';
import {RESOURCE_DRAG_MIME,resourceDragRegistry} from './resource-drag.js';
export {buildPlacementOperations,planBlockPlacement,buildBlockMoveOperations,planBlockMove} from './core/block-placement.js';

const groups=[
 {name:'文字与页面',types:['markdown','heading','callout','code','pageLink','divider']},
 {name:'媒体',types:['image','video','pdf','model']},
 {name:'交互内容',types:['diagram','spreadsheet','smartTable','plot','webgl']},
];
const mounted=new WeakMap();
const componentControl='a,button,input,textarea,select,label,summary,video,iframe,[contenteditable],[data-resize-handle],[data-component-interactive],.inline-block-editor';

export function renderComponentPalette({projectId='',pageId='',collapsed=false}={}){
 return `<details class="component-palette" data-component-palette data-component-project="${esc(projectId)}" data-component-page="${esc(pageId)}" ${collapsed?'':'open'}><summary><span>${icon('grid',15)} 组件</span><small>点击添加 · 拖动排布</small>${icon('down',13)}</summary><div class="component-palette-body">${groups.map(group=>`<section class="component-palette-group" aria-label="${group.name}"><h3>${group.name}</h3><div class="component-palette-grid">${group.types.map(type=>{
  const item=BLOCK_TYPES.find(block=>block.type===type);
  return `<button type="button" class="component-tile" draggable="true" data-component-type="${item.type}" title="${esc(item.name)}：点击添加到页尾，或拖到正文放置" aria-label="添加${esc(item.name)}">${icon(item.icon,17)}<span>${esc(item.name)}</span></button>`;
 }).join('')}</div></section>`).join('')}</div><p class="component-palette-status" role="status" aria-live="polite"></p></details>`;
}

const rectOf=element=>{const r=element.getBoundingClientRect();return {left:r.left,top:r.top,width:r.width,height:r.height};};
const captureContext=value=>value&&typeof value==='object'?{...value}:value;
const sameContext=(current,origin)=>current===origin||!!current&&!!origin&&typeof current==='object'&&typeof origin==='object'&&Object.keys(current).length===Object.keys(origin).length&&Object.keys(origin).every(key=>current[key]===origin[key]);

/** Revalidate after draft persistence; the caller builds and commits synchronously next. */
export async function preparePagePlacement({projectId,pageId,placement,origin},{getPage,getProject,getContext,isEditable,flushDrafts,flushWrites,isBusy=()=>false}={}){
 const started=captureContext(origin??getContext?.());
 const validate=()=>{
  if(!isEditable?.())throw new Error('需要页面编辑权限，当前页面无法修改。');
  if(!sameContext(getContext?.(),started)||getProject?.()?.id!==projectId||getPage?.()?.id!==pageId)throw new Error('页面或工作空间已改变，请重新拖动组件。');
  if(isBusy())throw new Error('请先完成当前编辑窗口中的操作。');
  const page=getPage();
  if(page.archived)throw new Error('已归档页面只读，无法调整排布。');
  if(!placement||pagePlacementSignature(page)!==placement.signature)throw new Error('页面排布已变化，请重新拖动。');
  return page;
 };
 validate();flushDrafts?.();await flushWrites?.();return validate();
}

/**
 * The caller owns permissions, draft flushing, block defaults and persistence.
 * onInsert({type,projectId,pageId,placement,origin}) and
 * onMove({blockId,projectId,pageId,placement,origin}) and
 * onInsertResource({resource,type,projectId,pageId,placement,origin}) may return
 * false/a Promise. Resource callbacks resolve live content before committing.
 * getContext returns a shallow session/view identity (never a project snapshot).
 * Commit the appropriate operation builder atomically after preparePagePlacement.
 * Return value is a cleanup function; remounting the same root cleans up first.
 */
export function mountComponentPalette({root,getPage,getProject,getContext,isEditable=()=>false,onInsert,onMove,onInsertResource,onDragStateChange,onError,layout={}}={}){
 if(!root?.querySelector)return ()=>{};
 mounted.get(root)?.();
 const dom={grid:'#block-grid',items:':scope > .wiki-block[data-block]',item:'.wiki-block',id:'block',span:'span',grip:'[data-drag-block]',gripId:'dragBlock',tools:'.block-tools',...layout};
 const palette=root.querySelector('[data-component-palette]'),grid=root.querySelector(dom.grid);
 if(!palette||!grid)return ()=>{};
 const doc=root.ownerDocument||root,view=doc.defaultView,status=palette.querySelector('.component-palette-status');
 const mountContext=captureContext(getContext?.());
 const mountToken={};
 let activeDrag=null,sourceElement=null,indicator=null,lastAnnouncement='',disposed=false,pending=false;
 let press=null,suppressClick=false;
 const context=()=>{
  const page=getPage?.(),project=getProject?.();
  if(!isEditable()||!sameContext(getContext?.(),mountContext)||!page||!project||page.archived||page.id!==palette.dataset.componentPage||project.id!==palette.dataset.componentProject)return null;
  return {page,project,editable:true};
 };
 const announce=(message,error=false)=>{
  if(!status)return;
  if(message!==lastAnnouncement){status.textContent=message;lastAnnouncement=message;}
  status.classList.toggle('is-error',error);
 };
 const report=error=>{if(!disposed)announce(error?.message||String(error),true);onError?.(error);};
 const hideIndicator=()=>{indicator?.remove();indicator=null;};
 const clearDrag=()=>{const previous=activeDrag;activeDrag=null;sourceElement?.classList.remove('is-placement-source');sourceElement=null;hideIndicator();root.classList?.remove('component-drag-active');if(previous)onDragStateChange?.(false);if(previous?.resourceToken)resourceDragRegistry.end(previous.resourceToken);};
 const unsubscribeResource=resourceDragRegistry.subscribe(()=>{if(activeDrag?.resourceToken&&!resourceDragRegistry.has(activeDrag.resourceToken))clearDrag();});
 const hasComponentData=transfer=>!!activeDrag||Array.from(transfer?.types||[]).some(type=>type===COMPONENT_DRAG_MIME||type===BLOCK_DRAG_MIME||type===RESOURCE_DRAG_MIME);
 const payload=(transfer,current,protectedData=false)=>{
  if((!activeDrag||activeDrag.resourceToken)&&typeof onInsertResource==='function'){
   const data=resourceDragRegistry.read(transfer,{context:getContext?.(),projectId:current.project.id,pageId:current.page.id,signature:pagePlacementSignature(current.page),mount:mountToken,protectedMode:protectedData});
   if(data){
    if(!activeDrag){activeDrag={mime:RESOURCE_DRAG_MIME,resourceToken:data.token,signature:data.signature};root.classList?.add('component-drag-active');onDragStateChange?.(true);}
    return data;
   }
   if(activeDrag?.resourceToken)return null;
  }
  // Only drags begun on this mounted canvas are accepted. A copied payload or
  // a remount after navigation cannot authorize a move with coincident IDs.
  if(!activeDrag)return null;
  let encoded='';try{encoded=transfer?.getData(activeDrag.mime)||(protectedData?activeDrag.encoded:'');}catch{if(protectedData)encoded=activeDrag.encoded;}
  if(encoded!==activeDrag.encoded)return null;
  const parse=activeDrag.mime===BLOCK_DRAG_MIME?parseBlockDragPayload:parseComponentDragPayload;
  return parse(encoded,{projectId:current.project.id,pageId:current.page.id,editable:current.editable});
 };
 function measure(page){
  const bounds=rectOf(grid),elements=[...grid.querySelectorAll(dom.items)];
  const blocks=elements.map(element=>({id:element.dataset[dom.id],span:Number(element.dataset[dom.span]),...rectOf(element)}));
  const stacked=!!view?.matchMedia?.('(max-width:740px)').matches||blocks.some(block=>page.blocks.find(item=>item.id===block.id)?.span<12&&block.width>bounds.width*.9);
  const gap=Number.parseFloat(view?.getComputedStyle?.(grid).columnGap)||20;
  return {grid:bounds,blocks,gap,stacked};
 }
 function placementAt(page,data,event){
  if(data.blockId){
   const block=event.target.closest?.(dom.item),control=event.target.closest?.(dom.tools)||event.target.closest?.(dom.grip);
   // Tools sit above the block's measured body. Only the actual source tools
   // count as self: the surrounding upper-row region remains a valid drop.
   if(block?.dataset[dom.id]===data.blockId&&control&&block.contains(control))return planBlockMove(page,data.blockId,{position:'left',targetId:data.blockId});
  }
  const measured=measure(page),point={x:event.clientX,y:event.clientY};
  return data.blockId?planBlockMove(page,data.blockId,measured,point):planBlockPlacement(page,measured,point);
 }
 function showIndicator(plan,type){
  if(plan?.noOp){hideIndicator();announce('位置未改变');return;}
  if(!plan?.indicator){hideIndicator();return;}
  if(!indicator){indicator=doc.createElement('div');indicator.className='component-drop-indicator';indicator.setAttribute('aria-hidden','true');grid.append(indicator);}
  const bounds=rectOf(grid),mark=plan.indicator;
  indicator.dataset.kind=mark.kind;
  Object.assign(indicator.style,{left:`${mark.left-bounds.left}px`,top:`${mark.top-bounds.top}px`,width:`${mark.width}px`,height:`${mark.height}px`});
  const width={12:'整行',6:'半行',4:'三分之一'}[plan.span]||`${plan.span} 列`;
  const label=`${type?typeInfo(type).name:'组件'} · ${width}`;
  indicator.textContent=label;indicator.dataset.label=label;
  announce(`放置${label}${plan.operations.length?'，相邻内容自动调整宽度':''}`);
 }
 function insert(data,plan){
  const callback=data?.resource?onInsertResource:data?.blockId?onMove:onInsert;
  if(disposed||pending||!context()||!plan||plan.noOp||typeof callback!=='function')return;
  const completed=data.blockId?'已调整内容块排布':`已插入${typeInfo(data.type).name}`;
  pending=true;
  try{
   const result=callback({...data,placement:plan,origin:captureContext(mountContext)});
   if(result&&typeof result.then==='function'){
    Promise.resolve(result).then(accepted=>{if(accepted!==false&&!disposed)announce(completed);}).catch(report).finally(()=>{pending=false;});
   }else{pending=false;if(result!==false&&!disposed)announce(completed);}
  }catch(error){pending=false;report(error);}
 }
 function clearPress(){
  const previous=press;press=null;
  if(previous?.dragging){
   clearDrag();
   if(grid.hasPointerCapture(previous.pointerId))grid.releasePointerCapture(previous.pointerId);
  }
 }
 const pointerdown=event=>{
  suppressClick=false;
  if(event.button!==0||event.pointerType!=='mouse'||event.shiftKey||event.ctrlKey||event.metaKey||event.target.closest?.(componentControl))return;
  const item=event.target.closest?.(dom.item),current=context(),blockId=item?.dataset[dom.id];
  if(!current||pending||press||!grid.contains(item)||!current.page.blocks.some(block=>block.id===blockId)||!onMove)return;
  press={item,pointerId:event.pointerId,x:event.clientX,y:event.clientY,signature:pagePlacementSignature(current.page),
   data:{blockId,projectId:current.project.id,pageId:current.page.id},dragging:false};
 };
 const pointermove=event=>{
  if(!press||event.pointerId!==press.pointerId)return;
  if(!(event.buttons&1)){clearPress();return;}
  if(!press.dragging&&Math.hypot(event.clientX-press.x,event.clientY-press.y)<6)return;
  const current=context();
  if(!current||pagePlacementSignature(current.page)!==press.signature){clearPress();return;}
  if(!press.dragging){
   press.dragging=true;suppressClick=true;
   grid.setPointerCapture(event.pointerId);
   view?.getSelection?.()?.removeAllRanges();
   activeDrag={signature:press.signature};
   sourceElement=press.item;sourceElement.classList.add('is-placement-source');
   root.classList.add('component-drag-active');onDragStateChange?.(true);
  }
  event.preventDefault();
  const scroller=root.closest?.('#main-content')||root,bounds=scroller.getBoundingClientRect();
  if(scroller.scrollHeight>scroller.clientHeight){
   if(event.clientY<bounds.top+38)scroller.scrollTop-=18;
   else if(event.clientY>bounds.bottom-38)scroller.scrollTop+=18;
  }
  const hit=doc.elementFromPoint(event.clientX,event.clientY);
  press.preview=null;
  if(!hit||!grid.contains(hit)){hideIndicator();return;}
  const block=current.page.blocks.find(block=>block.id===press.data.blockId);
  const plan=placementAt(current.page,press.data,{target:hit,clientX:event.clientX,clientY:event.clientY});
  showIndicator(plan,block?.type);
  if(indicator)press.preview={plan,x:event.clientX,y:event.clientY};
 };
 const pointerup=event=>{
  if(!press||event.pointerId!==press.pointerId)return;
  const current=context(),hit=doc.elementFromPoint(event.clientX,event.clientY),{data,dragging,signature,preview}=press;
  let plan=null;
  if(dragging&&current&&pagePlacementSignature(current.page)===signature&&hit){
   // Reflow can move the grid boundary under a stationary pointer while the
   // insertion mark remains visible. Honor the displayed plan in this case.
   if(preview&&indicator&&preview.x===event.clientX&&preview.y===event.clientY&&grid.parentElement?.contains(hit))plan=preview.plan;
   else if(grid.contains(hit))plan=placementAt(current.page,data,{target:hit,clientX:event.clientX,clientY:event.clientY});
  }
  clearPress();
  if(dragging){event.preventDefault();insert(data,plan);}
 };
 const cancelPointer=event=>{if(press?.pointerId===event.pointerId)clearPress();};
 const suppressDragClick=event=>{
  if(!suppressClick||event.detail===0)return;
  suppressClick=false;event.preventDefault();event.stopImmediatePropagation();
 };
 const click=event=>{
  const button=event.target.closest?.('[data-component-type]');
  if(!button||!palette.contains(button))return;
  event.preventDefault();event.stopPropagation();
  const current=context();if(!current||pending)return;
  try{
   const data=parseComponentDragPayload(createComponentDragPayload({type:button.dataset.componentType,projectId:current.project.id,pageId:current.page.id}),{projectId:current.project.id,pageId:current.page.id,editable:true});
   insert(data,planBlockPlacement(current.page,{position:'append',stacked:measure(current.page).stacked}));
  }catch(error){report(error);}
 };
 const dragstart=event=>{
  if(press){event.preventDefault();return;}
  const button=event.target.closest?.('[data-component-type]');
  const grip=event.target.closest?.(dom.grip),moving=!!grip&&grid.contains(grip);
  if(!moving&&(!button||!palette.contains(button)))return;
  event.stopPropagation();
  const current=context();
  if(!current||pending||!event.dataTransfer){event.preventDefault();return;}
  try{
   const block=moving?current.page.blocks.find(block=>block.id===grip.dataset[dom.gripId]):null;
   if(moving&&(!block||typeof onMove!=='function')){event.preventDefault();return;}
   const data={...(moving?{blockId:block.id}:{type:button.dataset.componentType}),projectId:current.project.id,pageId:current.page.id},mime=moving?BLOCK_DRAG_MIME:COMPONENT_DRAG_MIME;
   const encoded=(moving?createBlockDragPayload:createComponentDragPayload)(data);
   clearDrag();activeDrag={mime,encoded,signature:pagePlacementSignature(current.page)};
   event.dataTransfer.setData(mime,encoded);
   event.dataTransfer.setData('text/plain',typeInfo(moving?block.type:data.type).name);
   event.dataTransfer.effectAllowed=moving?'move':'copy';
   if(moving){sourceElement=grip.closest(dom.item);sourceElement?.classList.add('is-placement-source');}
   root.classList?.add('component-drag-active');onDragStateChange?.(true);
  }catch(error){event.preventDefault();clearDrag();report(error);}
 };
 const dragover=(event,external=false)=>{
  if(!hasComponentData(event.dataTransfer))return;
  const current=context();
  if(!current||pending){clearDrag();return;}
  if(!external&&!grid.contains(event.target)){hideIndicator();return;}
  // Browsers hide drag data during dragover; the payload is validated again on drop.
  const data=payload(event.dataTransfer,current,true);
  if(!data){hideIndicator();return;}
  if(activeDrag.signature!==pagePlacementSignature(current.page)){hideIndicator();announce('页面排布已变化，请重新拖动',true);return;}
  const bounds=root.getBoundingClientRect?.();
  if(bounds&&root.scrollHeight>root.clientHeight){
   if(event.clientY<bounds.top+38)root.scrollTop-=18;
   else if(event.clientY>bounds.bottom-38)root.scrollTop+=18;
  }
  const plan=placementAt(current.page,data,event);
  if(!plan){hideIndicator();return;}
  event.preventDefault();event.stopPropagation();event.dataTransfer.dropEffect=data.blockId?'move':'copy';
  root.classList?.add('component-drag-active');showIndicator(plan,data.type||current.page.blocks.find(block=>block.id===data.blockId)?.type);
 };
 const drop=(event,external=false)=>{
  if(!hasComponentData(event.dataTransfer)||!external&&!grid.contains(event.target))return;
  event.preventDefault();event.stopPropagation();
  const current=context(),data=current?payload(event.dataTransfer,current):null;
  const stale=current&&activeDrag&&activeDrag.signature!==pagePlacementSignature(current.page);
  const plan=data&&!stale?placementAt(current.page,data,event):null;
  clearDrag();
  if(!current)return;
  if(!data){report(new Error('拖拽来源无效，请重新从资料或当前页面的组件栏拖动'));return;}
  if(!plan){report(new Error('页面排布已变化，请重新放置组件'));return;}
  insert(data,plan);
 };
 const dragleave=event=>{if(!grid.contains(event.relatedTarget))hideIndicator();};
 const keydown=event=>{if(event.key==='Escape'){clearPress();clearDrag();}};
 const handlers={click,dragstart,dragover,drop,dragleave,dragend:clearDrag,keydown};
 const detachResourceTarget=resourceDragRegistry.attachTarget(event=>{
  if(disposed||pending||!context()||!Number.isFinite(event.clientX)||!Number.isFinite(event.clientY))return false;
  const hit=doc.elementFromPoint?.(event.clientX,event.clientY);
  if(!hit||!grid.contains(hit))return false;
  if(event.type==='drop')drop(event,true);else dragover(event,true);
  return event.defaultPrevented===true;
 });
 for(const [name,handler] of Object.entries(handlers))root.addEventListener(name,handler);
 const pointerHandlers={pointermove,pointerup,pointercancel:cancelPointer,blur:clearPress};
 root.addEventListener('pointerdown',pointerdown);
 root.addEventListener('click',suppressDragClick,true);
 grid.addEventListener?.('lostpointercapture',cancelPointer);
 for(const [name,handler] of Object.entries(pointerHandlers))view?.addEventListener?.(name,handler);
 function cleanup(){
  disposed=true;unsubscribeResource();detachResourceTarget();clearPress();clearDrag();
  for(const [name,handler] of Object.entries(handlers))root.removeEventListener(name,handler);
  root.removeEventListener('pointerdown',pointerdown);
  root.removeEventListener('click',suppressDragClick,true);
  grid.removeEventListener?.('lostpointercapture',cancelPointer);
  for(const [name,handler] of Object.entries(pointerHandlers))view?.removeEventListener?.(name,handler);
  if(mounted.get(root)===cleanup)mounted.delete(root);
 }
 mounted.set(root,cleanup);return cleanup;
}
