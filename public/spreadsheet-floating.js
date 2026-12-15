import { renderSpreadsheetViewBody, mountSpreadsheetCharts, loadSpreadsheetViewStyles } from './spreadsheet-data-view.js';
import { getSpreadsheetPreviewRevision, setSpreadsheetPreviewResults } from './core/spreadsheet-formula.js';
import { mountSpreadsheetCalculation } from './spreadsheet-preview-controller.js';
import {esc} from './core/escape-html.js';


const clamp=(value,min,max)=>Math.max(min,Math.min(max,Math.round(value)));
export function floatingGeometry(item,{offsetX=0,offsetY=0,scale=1}={}){return {left:offsetX+item.x*scale,top:offsetY+item.y*scale,width:item.width,height:item.height,scale};}
export function floatingGesture(item,{dx=0,dy=0,scale=1,resize=false}={}){if(!Number.isFinite(scale)||scale<=0)throw new Error('缩放比例无效');return resize?{...item,width:clamp(item.width+dx/scale,180,2400),height:clamp(item.height+dy/scale,120,1600)}:{...item,x:clamp(item.x+dx/scale,0,1000000),y:clamp(item.y+dy/scale,0,2000000)};}

/** Nonrecursive views float above sheet cells, never above the editor's toolbars. */
export function mountFloatingSpreadsheetViews(layer,initial={}){
 let options={...initial},disposed=false,selected='',gesture=null,pending=false,frame=0;
 const cards=new Map(),calculations=new Map(),doc=layer.ownerDocument,view=doc.defaultView;
 loadSpreadsheetViewStyles(doc);layer.classList.add('ws-floating-layer');
 const viewport=()=>options.getViewport?.()||{offsetX:0,offsetY:0,scale:1};
 const items=()=>options.workbook?.extensions?.floating.filter(item=>{
  if(item.sheetId!==options.sheetId)return false;
  if(!options.excludedViewTypes?.length)return true;
  let source=options.workbook;
  if(item.resourceId){try{const resolved=options.resolveResource?.(item.resourceId);source=resolved?.workbook||resolved;}catch{source=null;}}
  const type=source?.extensions?.views.find(view=>view.id===item.viewId)?.type;
  return !options.excludedViewTypes.includes(type);
 })||[];
 function position(){
  if(disposed)return;const vp=viewport();if(!vp){layer.hidden=true;return;}layer.hidden=false;
  if(vp.bounds)Object.assign(layer.style,{left:`${vp.bounds.left}px`,top:`${vp.bounds.top}px`,width:`${Math.max(0,vp.bounds.width)}px`,height:`${Math.max(0,vp.bounds.height)}px`,right:'auto',bottom:'auto'});
  for(const item of items()){const entry=cards.get(item.id);if(!entry)continue;const current=gesture?.id===item.id?gesture.next:item,g=floatingGeometry(current,vp);Object.assign(entry.element.style,{left:`${g.left}px`,top:`${g.top}px`,width:`${g.width}px`,height:`${g.height}px`,transformOrigin:'0 0',transform:`scale(${g.scale})`,zIndex:selected===item.id?'2':'1'});entry.element.classList.toggle('is-selected',selected===item.id&&options.editable);}
 }
 function select(id){selected=id;position();}
 function render(){
  if(disposed)return;const all=items(),keep=new Set(all.map(i=>i.id)),sourceKeys=new Set(all.map(i=>i.resourceId||''));for(const [key,calculation] of calculations)if(!sourceKeys.has(key)){calculation.controller.destroy();calculations.delete(key);}for(const [id,entry] of cards)if(!keep.has(id)){entry.cleanup();entry.element.remove();cards.delete(id);}
  const sources=new Map([['',options.workbook]]),signatures=new Map();
  for(const item of all){
   if(!sources.has(item.resourceId||'')){let resource;try{resource=options.resolveResource?.(item.resourceId);}catch{}sources.set(item.resourceId,resource?.workbook||resource||null);}
   const source=sources.get(item.resourceId||''),definition=source?.extensions?.views.find(v=>v.id===item.viewId);
   if(!signatures.has(item.resourceId||''))signatures.set(item.resourceId||'',source?JSON.stringify([source.sheets,source.native,source.extensions?.views,source.extensions?.smartTables]):'missing');
   const sourceKey=item.resourceId||'',sourceSignature=signatures.get(sourceKey);
   if(!source&&calculations.has(sourceKey)){calculations.get(sourceKey).controller.destroy();calculations.delete(sourceKey);}
   if(source&&options.calculate!==false&&(sourceKey||options.calculateCurrent!==false)){
    let calculation=calculations.get(sourceKey);
    if(calculation&&calculation.signature!==sourceSignature){calculation.controller.destroy();calculations.delete(sourceKey);calculation=null;}
    if(!calculation){
     calculation={signature:sourceSignature,source,results:null};calculations.set(sourceKey,calculation);
     calculation.controller=mountSpreadsheetCalculation(source,{onResult:results=>{if(disposed||calculations.get(sourceKey)!==calculation)return;calculation.results=results;render();return Promise.all([...cards.values()].map(card=>card.cleanup.ready));},onError:error=>options.onError?.(error)});
    }else if(calculation.results&&source!==calculation.source&&!getSpreadsheetPreviewRevision(source))setSpreadsheetPreviewResults(source,calculation.results);
   }
   const signature=`${item.viewId}:${!!options.editable}:${getSpreadsheetPreviewRevision(source)}:${sourceSignature}`;
   let entry=cards.get(item.id);
   if(entry?.signature===signature)continue;
   if(!entry){const element=doc.createElement('section');element.className='ws-floating-card';element.dataset.floatingId=item.id;layer.append(element);entry={element,cleanup:()=>{}};cards.set(item.id,entry);}
   entry.cleanup();entry.signature=signature;
   entry.element.innerHTML=`<header class="ws-floating-header" ${options.editable?'tabindex="0" title="拖动移动；方向键移动，Shift 精细移动；Delete 移除"':''}><strong>${esc(definition?.title||'表格视图不可用')}</strong><button type="button" data-floating-open title="打开视图设置" aria-label="打开视图">↗</button>${options.editable?'<button type="button" data-floating-remove title="移除此悬浮组件" aria-label="移除此悬浮组件">×</button>':''}</header><div class="ws-floating-content">${source?renderSpreadsheetViewBody(source,item.viewId):'<p class="ws-view-unavailable">来源资料已不存在或不可访问，请在视图设置中重新选择。</p>'}</div>${options.editable?'<button type="button" class="ws-floating-resize" aria-label="拖动调整视图大小"></button>':''}`;
   entry.cleanup=source?mountSpreadsheetCharts(entry.element,source):()=>{};
  }
  position();
 }
 const error=err=>{if(!disposed)options.onError?.(err);};
 async function apply(item){if(disposed||pending||!options.editable)return;pending=true;try{await options.onUpdate?.(item);}catch(err){error(err);}finally{pending=false;if(!disposed){gesture=null;render();}}}
 const down=event=>{const element=event.target.closest?.('[data-floating-id]'),handle=event.target.closest?.('.ws-floating-header,.ws-floating-resize');if(!element)return;select(element.dataset.floatingId);if(!options.editable||pending||!handle||event.target.closest('button:not(.ws-floating-resize)')||event.button!==0)return;const item=items().find(v=>v.id===element.dataset.floatingId);if(!item)return;event.preventDefault();event.stopPropagation();handle.focus?.({preventScroll:true});const vp=viewport();gesture={id:item.id,start:item,next:item,x:event.clientX,y:event.clientY,scale:vp?.scale||1,resize:handle.classList.contains('ws-floating-resize'),pointerId:event.pointerId,target:handle};handle.setPointerCapture?.(event.pointerId);};
 const move=event=>{if(!gesture||event.pointerId!==gesture.pointerId)return;if(!options.editable){gesture=null;position();return;}event.preventDefault();gesture.next=floatingGesture(gesture.start,{dx:event.clientX-gesture.x,dy:event.clientY-gesture.y,scale:gesture.scale,resize:gesture.resize});position();};
 const up=event=>{if(!gesture||event.pointerId!==gesture.pointerId)return;const current=gesture;gesture=null;current.target.releasePointerCapture?.(event.pointerId);if(event.type==='pointercancel'){position();return;}if(JSON.stringify(current.start)!==JSON.stringify(current.next))void apply(current.next);};
 const click=event=>{const element=event.target.closest?.('[data-floating-id]');if(!element)return;const item=items().find(v=>v.id===element.dataset.floatingId);if(!item)return;if(event.target.closest('[data-floating-open]')){event.preventDefault();options.onOpen?.(item);}if(event.target.closest('[data-floating-remove]')&&options.editable&&!pending){event.preventDefault();Promise.resolve(options.onRemove?.(item)).catch(error);}};
 const key=event=>{if(event.key==='Escape'&&gesture){event.preventDefault();event.stopPropagation();gesture.target.releasePointerCapture?.(gesture.pointerId);gesture=null;position();return;}if(!options.editable||pending||!event.target.matches('.ws-floating-header'))return;const item=items().find(v=>v.id===event.target.closest('[data-floating-id]')?.dataset.floatingId);if(!item)return;if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)){event.preventDefault();event.stopPropagation();const step=event.shiftKey?1:10;void apply(floatingGesture(item,{dx:event.key==='ArrowLeft'?-step:event.key==='ArrowRight'?step:0,dy:event.key==='ArrowUp'?-step:event.key==='ArrowDown'?step:0}));}else if(event.key==='Delete'||event.key==='Backspace'){event.preventDefault();event.stopPropagation();Promise.resolve(options.onRemove?.(item)).catch(error);}};
 const dblclick=event=>{const header=event.target.closest('.ws-floating-header');if(!header)return;const item=items().find(v=>v.id===header.closest('[data-floating-id]').dataset.floatingId);if(item){event.preventDefault();event.stopPropagation();options.onOpen?.(item);}};
 layer.addEventListener('pointerdown',down);layer.addEventListener('click',click);layer.addEventListener('keydown',key);layer.addEventListener('dblclick',dblclick);view.addEventListener('pointermove',move);view.addEventListener('pointerup',up);view.addEventListener('pointercancel',up);
 const observer=typeof ResizeObserver!=='undefined'?new ResizeObserver(()=>position()):null;observer?.observe(layer.parentElement||layer);
 render();
 return {get ready(){return Promise.all([...cards.values()].map(card=>card.cleanup.ready).concat([...calculations.values()].map(c=>c.controller.ready)));},update(next){options={...options,...next};if(!options.editable)gesture=null;render();},position(){if(!disposed){view.cancelAnimationFrame(frame);frame=view.requestAnimationFrame(position);}},destroy(){disposed=true;view.cancelAnimationFrame(frame);observer?.disconnect();for(const calculation of calculations.values())calculation.controller.destroy();calculations.clear();for(const entry of cards.values()){entry.cleanup();entry.element.remove();}cards.clear();layer.removeEventListener('pointerdown',down);layer.removeEventListener('click',click);layer.removeEventListener('keydown',key);layer.removeEventListener('dblclick',dblclick);view.removeEventListener('pointermove',move);view.removeEventListener('pointerup',up);view.removeEventListener('pointercancel',up);}};
}
