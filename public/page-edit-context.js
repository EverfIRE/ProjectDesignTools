import {makeId} from './core/graph.js';

const tokenPattern=/^[A-Za-z0-9_-]{1,100}$/;
const position=value=>Number.isFinite(Number(value))?Math.max(0,Number(value)):0;
const identity=session=>({workspaceId:session.workspace?.workspaceId,projectId:session.project?.id,shared:!!session.isShared,localId:session.isShared?'':session.activeLocalProjectId||session.project?.id});
const sameIdentity=(session,context)=>Object.entries(identity(session)).every(([key,value])=>context?.[key]===value);
const contextKey=(session,id)=>session.storageKey(`linkweave:page-edit-context:${session.project?.id}:${id}`);

function routeFor(hash){
 if(typeof hash!=='string'||hash.length>1024)return null;
 let id;
 if(hash.startsWith('#/page/')){try{id=decodeURIComponent(hash.slice(7));}catch{return null;}return id?{route:'page',pageId:id,resourceId:''}:null;}
 if(hash.startsWith('#/resource/')){try{id=decodeURIComponent(hash.slice(11));}catch{return null;}return id?{route:'resource',pageId:'',resourceId:id}:null;}
 const route=hash.replace(/^#\//,'');
 return ['home','search','bookmarks','recent','archives','trash','plots','webgl'].includes(route)?{route,pageId:'',resourceId:''}:null;
}

/** Only view state is copied. The existing draft stores remain authoritative,
 * so revisiting a graph cannot resurrect an old draft after Save or Cancel. */
export function capturePageEditContext(session,state,{id=makeId('pagectx'),hash='#/home',scrollTop=0,scrollLeft=0,sidebarScrollTop=0,panelExpanded=null,draftWriter}={}){
 const route=routeFor(hash),scope=identity(session);
 if(!route||!scope.workspaceId||!scope.projectId||!tokenPattern.test(id))throw new Error('无法保存当前页面的返回位置。');
 return {version:1,id,...scope,hash,...route,mode:state.mode==='edit'?'edit':'read',homeEditing:!!state.homeEditing,
  selectedBlockId:route.pageId===state.pageId?String(state.selectedBlockId||''):'',selectedHomeModuleId:String(state.selectedHomeModuleId||''),
  query:String(state.query||''),tag:String(state.tag||''),homeError:String(state.homeError||''),
  scrollTop:position(scrollTop),scrollLeft:position(scrollLeft),sidebarScrollTop:position(sidebarScrollTop),panelExpanded:typeof panelExpanded==='boolean'?panelExpanded:null,
  ...(draftWriter?{draftWriter}:{})};
}

export function writePageEditContext(storage,session,context){
 if(!sameIdentity(session,context)||context.version!==1||!tokenPattern.test(context.id))throw new Error('工程或工作空间已改变，无法保存返回位置。');
 try{const text=JSON.stringify(context),key=contextKey(session,context.id);storage.setItem(key,text);if(storage.getItem(key)!==text)throw new Error('write failed');}
 catch{throw new Error('页面编辑状态未能写入浏览器存储，请释放空间后重试；当前草稿仍留在本页。');}
 return context;
}

export function readPageEditContext(storage,session,id){
 if(typeof id!=='string'||!tokenPattern.test(id)||!session.workspace||!session.project)return null;
 try{
  const value=JSON.parse(storage.getItem(contextKey(session,id)));
  if(value?.version!==1||value.id!==id||!sameIdentity(session,value))return null;
  const route=routeFor(value.hash);if(!route||route.route!==value.route||route.pageId!==value.pageId||route.resourceId!==value.resourceId)return null;
  return value;
 }catch{return null;}
}

/** Validate against today's project, then restore UI without granting access. */
export function pageEditState(context,project,{writable=false}={}){
 if(!context||context.projectId!==project?.id)return null;
 const route=routeFor(context.hash);if(!route)return null;
 const page=route.route==='page'?project.pages?.find(item=>item.id===route.pageId&&!item.archived):null;
 if(route.route==='page'&&(!page||page.kind==='graph'))return null;
 const mode=writable&&context.mode==='edit'?'edit':'read';
 return {...route,mode,homeEditing:writable&&!!context.homeEditing,
  selectedBlockId:mode==='edit'&&page?.blocks?.some(block=>block.id===context.selectedBlockId)?context.selectedBlockId:'',
  selectedHomeModuleId:writable&&context.homeEditing?String(context.selectedHomeModuleId||''):'',
  query:String(context.query||''),tag:String(context.tag||''),homeError:String(context.homeError||''),
  scrollTop:position(context.scrollTop),scrollLeft:position(context.scrollLeft),sidebarScrollTop:position(context.sidebarScrollTop),panelExpanded:typeof context.panelExpanded==='boolean'?context.panelExpanded:null};
}

/** Same-project navigation can keep unsubmitted drafts, but must not unload a
 * write which still exists only in the outgoing document. */
export async function waitForGraphNavigationWrites(session,validate=()=>{},{timeoutMs=8000,intervalMs=30}={}){
 const started=Date.now();validate();await session.flushLocalWrites?.();validate();
 while(session.pending?.length||session.inflight||session.status==='local-saving'){
  if(session.blocked||['expired','workspace-changed','local-unsaved','deleted'].includes(session.status)||Date.now()-started>=timeoutMs)throw new Error('修改仍在等待保存确认，内容仍留在本页，请连接恢复后重试。');
  await new Promise(resolve=>setTimeout(resolve,intervalMs));validate();
 }
 if(session.blocked||['local-unsaved','workspace-changed','deleted'].includes(session.status))throw new Error('当前工程尚未安全保存，内容仍留在本页，请先处理保存状态。');
}
