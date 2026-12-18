// Native drag data is protected until drop. This in-memory registry authorizes
// that interval without treating a copied MIME payload as permission to write.
export const RESOURCE_DRAG_MIME='application/x-wenshu-resource+json';
const kinds=new Set(['spreadsheet','smartTable','graph','plot','webgl','image','video','pdf']);
const identityKeys=['projectId','workspaceId','shared','localId','clientId','pageId'];
const sameIdentity=(a,b)=>identityKeys.every(key=>a?.[key]===b?.[key]);
const sameContext=(a,b)=>!!a&&!!b&&Object.keys(a).length===Object.keys(b).length&&Object.keys(a).every(key=>a[key]===b[key]);
const locator=resource=>Object.fromEntries(['id','kind','title','projectId','resourceId','docId','pageId','blockId','homeModuleId'].filter(key=>resource[key]!==undefined).map(key=>[key,resource[key]]));

/** DOM-free controller; callers own source visibility, permissions and writes. */
export function createResourceDragRegistry(){
 let active=null,sequence=0;
 const listeners=new Set(),targets=new Set();
 function end(token){
  if(!active||active.token!==token)return false;
  const previous=active;active=null;
  for(const listener of listeners)listener();
  previous.onEnd?.();return true;
 }
 return {
  begin({resource,context,signature,onEnd}={},transfer){
   if(!context?.editable||context.surface!=='wiki'||!context.pageId||!signature)throw new Error('请在有编辑权限的页面中拖入资料。');
   if(!resource?.id||!kinds.has(resource.kind)||resource.projectId!==context.projectId)throw new Error('资料或工程已改变，请重新选择资料。');
   if(!transfer?.setData)throw new Error('浏览器无法开始拖拽，请使用插入按钮。');
   if(active)end(active.token);
   const token=globalThis.crypto?.randomUUID?.()||`resource-${Date.now()}-${++sequence}`;
   const encoded=JSON.stringify({version:1,kind:'wenshu-resource',token});
   transfer.setData(RESOURCE_DRAG_MIME,encoded);transfer.setData('text/plain',String(resource.title||'资料'));transfer.effectAllowed='copy';
   active={token,encoded,resource:locator(resource),origin:{...context},signature,onEnd,phase:'library',mount:null,target:null};
   return token;
  },
  activate(token){if(!active||active.token!==token)return false;active.phase='page';return true;},
  has:token=>!!active&&active.token===token,
  read(transfer,{context,projectId,pageId,signature,mount,protectedMode=true}={}){
   if(!active||active.phase!=='page'||!mount||!transfer?.types||!Array.from(transfer.types).includes(RESOURCE_DRAG_MIME))return null;
   let encoded='';try{encoded=transfer.getData(RESOURCE_DRAG_MIME);}catch{return null;}
   if((encoded&&encoded!==active.encoded)||(!protectedMode&&!encoded))return null;
   // Permission and render-mode checks belong to the page. The original page,
   // storage and connection identity must nevertheless remain unchanged here.
   if(!sameIdentity(active.origin,{...context,projectId:context?.projectId??projectId,pageId:context?.pageId??pageId})||projectId!==active.origin.projectId||pageId!==active.origin.pageId||signature!==active.signature)return null;
   if(active.mount&&(active.mount!==mount||!sameContext(active.target,context)))return null;
   if(!active.mount){active.mount=mount;active.target={...context};}
   return {resource:{...active.resource},type:active.resource.kind==='graph'?'diagram':active.resource.kind,projectId,pageId,token:active.token,signature:active.signature};
  },
  end,
  // The original native event may still target a closing modal. A mounted page
  // can accept that same event using its current DOM hit location and planner.
  route(event){
   if(!active||active.phase!=='page'||!['dragenter','dragover','drop'].includes(event?.type))return false;
   for(const target of targets)if(target(event)===true)return true;
   return false;
  },
  attachTarget(handler){targets.add(handler);return()=>targets.delete(handler);},
  subscribe(listener){listeners.add(listener);return()=>listeners.delete(listener);},
 };
}

export const resourceDragRegistry=createResourceDragRegistry();
