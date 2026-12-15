import {captureResourceSession,matchesResourceSession,resolveResource,resourceURL} from './resource-actions.js';

function resourceTarget(session,resource,getOrigin){
 const source=resolveResource(session.project,resource);
 return {url:new URL(resourceURL(session,resource),getOrigin()).href,docId:source.document?.id||''};
}

/** Keep the current graph's drafts and pending writes safe while opening indexed resources. */
export function createGraphResourceOpener({
 getSession,finishEditing,persistDrafts,activateDocument,isBusy=()=>false,
 getOrigin=()=>location.origin,navigate=url=>{location.href=url;},
 openWindow=url=>window.open(url,'_blank','noopener'),
}){
 return async function openResource(resource,{newTab=false}={}){
  const session=getSession(),origin=captureResourceSession(session);
  const target=resourceTarget(session,resource,getOrigin);
  // A dialog may hold unsaved input. Open directly in the user gesture rather
  // than awaiting storage and losing popup permission or replacing that dialog.
  if(newTab){openWindow(target.url);return true;}
  if(isBusy())throw new Error('工程操作正在进行，请等待完成后再打开资料。');
  finishEditing();
  if(persistDrafts()===false)throw new Error('源码草稿尚未保存，请复制备份后再打开资料。');
  await session.flushLocalWrites?.();
  if(!matchesResourceSession(getSession(),origin))
   throw new Error('当前工程已改变，请重新选择资料。');
  if(isBusy())throw new Error('工程操作正在进行，请等待完成后再打开资料。');
  if(session.pending?.length||session.inflight||session.blocked||['local-saving','local-unsaved'].includes(session.status))
   throw new Error('请等待图表保存和同步完成后再打开资料。');
  const current=resourceTarget(session,resource,getOrigin);
  if(persistDrafts()===false)throw new Error('源码草稿尚未保存，请复制备份后再打开资料。');
  if(current.docId)await activateDocument(current.docId);else navigate(current.url);
  return true;
 };
}
