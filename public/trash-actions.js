import {trashDeletionPages} from './core/trash.js';
import {captureResourceSession,matchesResourceSession} from './resource-actions.js';
import {commitAutomation} from './automation-session.js';
import {embeddedMedia,projectMediaIds,projectOwnedMediaId} from './core/embedded-media.js';

function reject(message,code='CONFLICT'){
 throw Object.assign(new Error(message),{code});
}
function requireStableEditor(session){
 if(!session?.writable||session.role==='reader'||session.accessUpdating||session.blocked){
  reject(session?.role==='reader'?'当前是只读访问，无法删除回收站内容。':'当前无法编辑，请等待项目连接或权限更新后重新确认。','NOT_WRITABLE');
 }
 if(session.pending?.length||session.inflight||session.status==='local-saving'){
  reject('仍有修改等待保存，请保存完成后重新确认删除范围。','SAVE_PENDING');
 }
}

/** Capture exactly the archived pages the user will review, including local-only projects. */
export function prepareTrashDeletion(session,{pageId,empty=false}={}){
 requireStableEditor(session);
 const expectedRevision=session.project.revision;
 const pages=trashDeletionPages(session.project,{pageId,empty,expectedRevision});
 if(!pages.length)reject('回收站已为空。','EMPTY_TRASH');
 return {origin:captureResourceSession(session),pageId,empty,expectedRevision,
  pages:pages.map(page=>({id:page.id,title:page.title})),snapshot:JSON.stringify(pages)};
}

export function trashDeletionOperations(session,intent){
 if(!intent||!matchesResourceSession(session,intent.origin))reject('当前工程已改变，请重新打开回收站确认。','STALE_CONTEXT');
 requireStableEditor(session);
 const pages=trashDeletionPages(session.project,intent);
 // Legacy browser storage may keep the same revision while content changes.
 if(JSON.stringify(pages)!==intent.snapshot)reject('回收站内容已改变，请重新打开回收站确认删除范围。');
 return [{kind:intent.empty?'trash:empty':'page:purge',...(intent.empty?{}:{pageId:intent.pageId}),expectedRevision:intent.expectedRevision}];
}

export function trashMediaCandidates(project, pageIds) {
 const removedPages = new Set(pageIds), candidates = new Map();
 const retained = projectMediaIds({...project,pages:project.pages.filter(page=>!removedPages.has(page.id))});
 for (const page of project.pages) {
  if (!removedPages.has(page.id)) continue;
  for (const block of page.blocks) for (const media of embeddedMedia(block)) {
   const id = projectOwnedMediaId(media.url, project.id);
   if (id && !retained.has(id) && !candidates.has(id)) candidates.set(id,{id,title:media.caption||media.alt||page.title+' · '+(media.type==='image'?'图片':'视频')});
  }
 }
 return [...candidates.values()];
}

export async function removeTrashMedia(session, origin, ids) {
 requireStableEditor(session);
 if (!matchesResourceSession(session,origin)) reject('当前工程已改变，请重新选择媒体。','STALE_CONTEXT');
 if (!session.isShared) return session.removeLocalMedia(ids);
 const removed=[],kept=[],token=session.room.token;
 for(let i=0;i<ids.length;i+=4096){
  if(!matchesResourceSession(session,origin))reject('当前工程已改变，请重新选择媒体。','STALE_CONTEXT');
  const response=await fetch(`/api/projects/${encodeURIComponent(origin.projectId)}/assets/cleanup`,{
   method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},
   body:JSON.stringify({ids:ids.slice(i,i+4096)}),
  });
  const result=await response.json();
  if(!response.ok)throw new Error(result.message||'未能清理工程媒体。');
  removed.push(...result.removed);kept.push(...result.kept);
 }
 return {removed,kept};
}

/** Submit once through the real session, and wait for its actual persistence outcome. */
export async function commitTrashDeletion({session,intent,isCurrent=()=>true,timeoutMs}){
 if(!isCurrent())reject('确认窗口已失效，请重新打开回收站确认。','STALE_CONTEXT');
 const ops=trashDeletionOperations(session,intent);
 return commitAutomation({session,ops,timeoutMs,commit:(operations,context)=>session.commit(operations,context)});
}
