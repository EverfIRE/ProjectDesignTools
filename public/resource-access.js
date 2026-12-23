import {libraryPresence} from './peer-activity.js';
import {mountResourceLibrary} from './resource-library.js';
import {isResourceShortcut,resourceDeletionSnapshot,resolveResource} from './resource-actions.js';
import {showImagePreview,refreshImagePreview} from './image-preview.js';
import {pagePlacementSignature} from './core/block-placement.js';
import {RESOURCE_DRAG_MIME,resourceDragRegistry} from './resource-drag.js';
import {isEmbeddedMedia} from './core/embedded-media.js';

/** One launcher follows the active top-layer editor; opening the library leaves its drafts mounted. */
export function mountResourceAccess({session,getProject,getContext=()=>({}),onOpen,onInsert,onCreate,onImport,onRemove,getCanManage,getPlacementPage,onDragToPage,onError=()=>{}}){
 const button=document.createElement('button');
 button.id='resource-library-button';button.type='button';button.className='resource-launcher';
 button.innerHTML='<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M3 9h18M9 9v11" fill="none" stroke="currentColor" stroke-width="1.6"/></svg><span>资料</span>';
 button.setAttribute('aria-haspopup','dialog');button.setAttribute('aria-controls','resource-library-dialog');
 button.title='资料（B）';button.setAttribute('aria-label',button.title);button.setAttribute('aria-keyshortcuts','B Control+Alt+M Meta+Alt+M');
 const dialog=document.createElement('dialog');dialog.id='resource-library-dialog';dialog.className='resource-library-dialog';
 dialog.setAttribute('aria-label','项目资料');
 const container=document.createElement('div');container.className='resource-library-root';dialog.append(container);
 document.body.append(button,dialog);document.body.classList.add('has-resource-access');
 let presence,controller=null,previousFocus=null,previousRange=null,sourceProjectId='',sourceContext=null,openInNewTab=false,disposed=false,relocating=false,savedView=null,savedProjectId='',generation=0,drag=null;
 let clock=0,deleteDialog=null;const order=new WeakMap();
 const visibleDialogs=()=>[...document.querySelectorAll('dialog[open]')].filter(item=>item!==dialog);
 const activeDialog=()=>visibleDialogs().sort((a,b)=>(order.get(b)||0)-(order.get(a)||0))[0];
 const blocksLibrary=target=>target?.matches('[data-resource-library-disabled]')||target?.querySelector('section[data-resource-library-disabled]');
 const contextMatches=()=>getProject()?.id===sourceProjectId&&['workspaceId','shared','localId','clientId'].every(key=>getContext()[key]===sourceContext?.[key]);
 function relocate(){
  if(disposed||relocating)return;
  // Moving a launcher or rebuilding a source during native DnD can abort it.
  if(drag){button.hidden=true;return;}
  relocating=true;
  try{
   for(const item of visibleDialogs())if(!order.has(item))order.set(item,++clock);
   const target=activeDialog();
   let parent=document.body;
   if(target&&!blocksLibrary(target)){
    parent=target.querySelector('.ws-editor-header,.formula-plot-dialog__header,.webgl-editor-header,:scope > header');
    if(!parent){parent=target.querySelector(':scope > .resource-modal-bar');if(!parent){parent=document.createElement('div');parent.className='resource-modal-bar';target.prepend(parent);}}
   }
   if(button.parentElement!==parent)parent.append(button);
   button.classList.toggle('resource-launcher--modal',parent!==document.body);button.hidden=dialog.open||!!blocksLibrary(target);
   for(const bar of document.querySelectorAll('.resource-modal-bar'))if(!bar.contains(button))bar.remove();
  }finally{relocating=false;}
 }
 function canInsert(record){
  const context=getContext();
  if(record?.kind==='markdown'&&record.pageId===context.pageId)return false;
  return !!onInsert&&!openInNewTab&&contextMatches()&&context.editable===true&&context.surface==='wiki'&&['read','edit'].includes(context.mode)&&!!context.pageId&&context.pageId===sourceContext?.pageId;
 }
 function canManageProject(){return getContext().editable===true&&(typeof getCanManage!=='function'||getCanManage()===true);}
 function canManage(){return contextMatches()&&canManageProject();}
 function canDrag(record){
  const context=getContext();
  if(record?.kind==='markdown'&&record.pageId===context.pageId)return false;
  return typeof onDragToPage==='function'&&!openInNewTab&&contextMatches()&&context.editable===true&&context.surface==='wiki'&&!!context.pageId&&context.pageId===sourceContext?.pageId&&!activeDialog()&&!document.querySelector('#modal.open');
 }
 function dragContextValid(current){
  if(!current||!canDrag())return false;
  const context=getContext();
  return ['projectId','workspaceId','shared','localId','clientId','pageId'].every(key=>context[key]===current.context[key])&&(current.handed||current.context.viewVersion===undefined||context.viewVersion===current.context.viewVersion);
 }
 function finishDrag(current){
  if(drag!==current)return;
  drag=null;dialog.classList.remove('resource-library-dialog--dragging');dialog.removeAttribute('aria-hidden');
  current.controller?.finishDrag();relocate();
 }
 function startDrag(resource,event){
  if(!canDrag(resource))throw new Error('请关闭其他编辑窗口，并在有编辑权限的页面中拖入资料。');
  if(drag)resourceDragRegistry.end(drag.token);
  const context={...getContext()},page=getPlacementPage?.()||getProject()?.pages?.find(page=>page.id===context.pageId&&!page.archived);
  if(!page)throw new Error('当前页面已不存在，请重新打开页面。');
  const current={context,resource,controller,handed:false,token:null};
  current.token=resourceDragRegistry.begin({resource,context,signature:pagePlacementSignature(page),onEnd:()=>finishDrag(current)},event.dataTransfer);
  drag=current;button.hidden=true;return true;
 }
 function moveDrag(event){
  const current=drag;
  if(!current||!resourceDragRegistry.has(current.token))return;
  if(!dragContextValid(current)){resourceDragRegistry.end(current.token);onError(new Error('页面或编辑权限已改变，请重新拖入资料。'));return;}
  if(current.handed){resourceDragRegistry.route(event);return;}
  const x=event.clientX,y=event.clientY;
  if(!Number.isFinite(x)||!Number.isFinite(y))return;
  const bounds=dialog.getBoundingClientRect();
  if(x>=bounds.left&&x<=bounds.left+bounds.width&&y>=bounds.top&&y<=bounds.top+bounds.height)return;
  current.handed=true;savedView=controller?.getState?.()||null;savedProjectId=sourceProjectId;
  // close() releases the modal document. Keep the existing source rendered and
  // connected until dragend; display:none/removing it can terminate native DnD.
  dialog.classList.add('resource-library-dialog--dragging');dialog.setAttribute('aria-hidden','true');
  const focus=previousFocus&&!previousFocus.contains?.(dialog)?previousFocus:null,wasInert=focus?.getAttribute?.('inert');
  // Native dialog.close also restores focus. Temporarily making that prior
  // control inert avoids refocusing an editor during the page handoff.
  focus?.setAttribute?.('inert','');
  presence?.destroy();presence=null;
  try{dialog.close();}finally{if(focus){if(wasInert===null)focus.removeAttribute('inert');else focus.setAttribute('inert',wasInert);}}
  previousFocus=null;previousRange=null;
  try{
   const accepted=onDragToPage(current.resource,{context:{...current.context}});
   if(accepted!==true)throw new Error('当前页面暂时不能接收资料，请完成当前操作后重试。');
   if(!dragContextValid(current)||!resourceDragRegistry.activate(current.token))throw new Error('页面或工程已改变，请重新拖入资料。');
   resourceDragRegistry.route(event);
  }catch(error){resourceDragRegistry.end(current.token);onError(error);}
 }
 function close(){
  presence?.destroy();presence=null;
  if(drag)resourceDragRegistry.end(drag.token);
  deleteDialog?.close();
  controller?.closeContextMenu();
  if(!dialog.open)return;
  savedView=controller?.getState?.()||null;savedProjectId=sourceProjectId;
  dialog.close();relocate();
  refreshImagePreview();
  const focus=previousFocus;previousFocus=null;
  const range=previousRange;previousRange=null;
  if(focus?.isConnected){
   focus.focus({preventScroll:true});
   if(range&&range.value===focus.value)focus.setSelectionRange(range.start,range.end,range.direction);
  }
 }
 function confirmRemoval(resource,parent,locationCount){
  const confirm=document.createElement('dialog');
  confirm.className='resource-delete-dialog';
  confirm.setAttribute('aria-label','删除资料');
  confirm.setAttribute('data-resource-library-disabled','');
  confirm.innerHTML='<form method="dialog"><h2>删除资料</h2><p data-resource-delete-name></p><p data-resource-delete-note></p><footer><button type="submit" value="cancel" data-resource-delete-cancel autofocus>取消</button><button type="submit" value="delete" data-resource-delete-confirm>删除</button></footer></form>';
  confirm.querySelector('[data-resource-delete-name]').textContent=`确定删除“${resource.title}”？`;
  confirm.querySelector('[data-resource-delete-note]').textContent=isEmbeddedMedia(resource.kind)
   ?`将从资料库列出的 ${locationCount} 处位置移除此${resource.kind==='image'?'图片':resource.kind==='model'?'三维模型':'视频'}。媒体原件保留。`
   :resource.docId||resource.resourceId?'如有页面或其他资料引用，请先移除引用。':'将同时移除其来源页面或首页中的对应组件。';
  confirm.addEventListener('keydown',event=>{
   event.stopPropagation();
   if(event.key==='Escape'&&!event.isComposing){event.preventDefault();confirm.close();}
  });
  confirm.addEventListener('keyup',event=>event.stopPropagation());
  deleteDialog=confirm;
  parent.append(confirm);
  return new Promise((resolve,reject)=>{
   confirm.addEventListener('close',()=>{
    if(deleteDialog===confirm)deleteDialog=null;
    confirm.remove();
    resolve(confirm.returnValue==='delete');
   },{once:true});
   try{confirm.showModal();}catch(error){deleteDialog=null;confirm.remove();reject(error);}
  });
 }
 async function remove(resource,{isCurrent,parent=document.body}){
  if(deleteDialog)return;
  const live=()=>!disposed&&typeof onRemove==='function'&&canManageProject()&&isCurrent();
  if(!live())throw new Error('工程或编辑权限已改变，请重新打开资料。');
  const source=resourceDeletionSnapshot(getProject(),resource),snapshot=JSON.stringify(source);
  if(!await confirmRemoval(resource,parent,source.locations?.length))return;
  if(!live())throw new Error('工程或编辑权限已改变，请重新打开资料。');
  if(snapshot!==JSON.stringify(resourceDeletionSnapshot(getProject(),resource)))throw new Error('资料已改变，请重新选择要删除的资料。');
  return onRemove(resource);
 }
 function open(){
  if(disposed||!getProject()||blocksLibrary(activeDialog()))return false;
  if(drag)resourceDragRegistry.end(drag.token);
  if(dialog.open){controller?.focusSearch();return true;}
  previousFocus=document.activeElement;
  previousRange=Number.isInteger(previousFocus?.selectionStart)?{start:previousFocus.selectionStart,end:previousFocus.selectionEnd,direction:previousFocus.selectionDirection,value:previousFocus.value}:null;
  sourceProjectId=getProject().id;sourceContext={...getContext()};
  const opening=++generation;
  openInNewTab=!!activeDialog()||!!document.querySelector('#modal.open');
  controller?.destroy();
  controller=mountResourceLibrary(container,{
   getProject,onResults:()=>presence?.draw(),onClose:close,getCanInsert:canInsert,getCanDrag:canDrag,getCanManage:canManage,openInNewTab,initialState:savedProjectId===sourceProjectId?savedView:undefined,
   isContextCurrent:()=>dialog.open&&opening===generation&&contextMatches(),
   onPreviewImage:(record,onDetails)=>{
    const url=record.media.url;
    const isCurrent=()=>{
     if(!dialog.open||opening!==generation||!contextMatches())return false;
     try{return resolveResource(getProject(),record).block.url===url;}catch{return false;}
    };
    showImagePreview({url,title:record.title,alt:record.media.alt,isCurrent,onDetails});
   },
   onRemove:typeof onRemove==='function'&&!openInNewTab?resource=>remove(resource,{
    isCurrent:()=>dialog.open&&opening===generation&&contextMatches(),parent:dialog,
   }):undefined,
   onDragStart:typeof onDragToPage==='function'?startDrag:undefined,onDragEnd:()=>{if(drag)resourceDragRegistry.end(drag.token);},
   onCreate:typeof onCreate==='function'?async(kind)=>{
    try{
     if(!canManage())throw new Error('需要当前工程的编辑权限才能新建资料。');
     const result=await onCreate(kind,{newTab:openInNewTab});
     if(result===false)throw new Error('资料尚未创建，请重试。');
     if(opening===generation)close();return result;
    }catch(error){if(!disposed&&(!dialog.open||opening!==generation))onError(error);throw error;}
   }:undefined,
   onImport:typeof onImport==='function'?async()=>{
    try{
     if(!canManage())throw new Error('需要当前工程的编辑权限才能导入资料。');
     const result=await onImport({newTab:openInNewTab});
     if(result===false)throw new Error('导入尚未打开，请重试。');
     if(opening===generation)close();return result;
    }catch(error){if(!disposed&&(!dialog.open||opening!==generation))onError(error);throw error;}
   }:undefined,
   onOpen:async resource=>{
    try{
     if(!contextMatches())throw new Error('当前工程已改变，请关闭资料页后重新打开。');
     const result=await onOpen(resource,{newTab:openInNewTab});
     if(result===false)throw new Error('资料来源尚未打开，请重试。');
     if(opening===generation)close();return result;
    }catch(error){if(!disposed&&(!dialog.open||opening!==generation))onError(error);throw error;}
   },
   onInsert:async resource=>{
    try{
     if(!canInsert())throw new Error('请回到有编辑权限的页面后再插入资料。');
     const result=await onInsert(resource,{pageId:sourceContext.pageId});
     if(result===false)throw new Error('资料尚未插入，请检查保存状态。');
     if(opening===generation)close();return result;
    }catch(error){if(!disposed&&(!dialog.open||opening!==generation))onError(error);throw error;}
   }
  });
  dialog.showModal();presence=libraryPresence(session,dialog);relocate();controller.focusSearch();return true;
 }
 const launch=()=>{try{open();}catch(error){onError(error);}};
 button.addEventListener('mousedown',event=>{if(event.button===0&&document.activeElement?.matches('input,textarea'))event.preventDefault();});
 button.addEventListener('click',launch);
 // Capture the global shortcut outside typing controls. Other keys reach controls
 // before being stopped at the dialog, keeping background editor shortcuts inert.
 const shortcut=event=>{if(drag){if(event.key==='Escape'&&!event.isComposing){resourceDragRegistry.end(drag.token);event.preventDefault();event.stopImmediatePropagation?.();}return;}if(!isResourceShortcut(event)||blocksLibrary(activeDialog()))return;event.preventDefault();event.stopImmediatePropagation();launch();};
 window.addEventListener('keydown',shortcut,true);
 const endDrag=()=>{if(drag)resourceDragRegistry.end(drag.token);};
 const dropDrag=event=>{
  // A stale/cancelled resource still carries text/plain for native drag support.
  // Never let the browser paste that title into an unrelated editable field.
  if(Array.from(event.dataTransfer?.types||[]).includes(RESOURCE_DRAG_MIME))event.preventDefault();
  resourceDragRegistry.route(event);
  // Native event dispatch can run a microtask checkpoint between capture and
  // target listeners. Cleanup must not invalidate the target's pending drop.
  const token=drag?.token;if(token)setTimeout(()=>resourceDragRegistry.end(token),0);
 };
 // Closing a top-layer modal in the source `drag` event can skip the next
 // target event. Handoff only when a target can accept the current gesture.
 const dragListeners={dragenter:moveDrag,dragover:moveDrag,dragend:endDrag,drop:dropDrag,pagehide:endDrag};
 for(const [name,handler]of Object.entries(dragListeners))window.addEventListener(name,handler,true);
 const containKey=event=>{event.stopPropagation();if(event.type==='keydown'&&event.key==='Escape'&&!event.isComposing){event.preventDefault();close();}};
 dialog.addEventListener('keydown',containKey);dialog.addEventListener('keyup',containKey);
 dialog.addEventListener('cancel',event=>{event.preventDefault();close();});
 dialog.addEventListener('close',()=>{if(!dialog.open){presence?.destroy();presence=null;}relocate();});
 const observer=new MutationObserver(records=>{
  for(const record of records)if(record.type==='attributes'&&record.target!==dialog&&record.target.open)order.set(record.target,++clock);
  relocate();
 });
 observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['open']});
 function refresh(){
  refreshImagePreview();
  button.disabled=!getProject();
  if(drag&&!dragContextValid(drag))resourceDragRegistry.end(drag.token);
  if(dialog.open){if(!contextMatches())close();else controller?.update();}
  relocate();
 }
 refresh();
 return {open,close,refresh,remove,isOpen:()=>dialog.open,destroy(){
  if(disposed)return;close();disposed=true;controller?.destroy();observer.disconnect();window.removeEventListener('keydown',shortcut,true);
  for(const [name,handler]of Object.entries(dragListeners))window.removeEventListener(name,handler,true);
  button.remove();dialog.remove();document.querySelectorAll('.resource-modal-bar').forEach(item=>item.remove());document.body.classList.remove('has-resource-access');
 }};
}
