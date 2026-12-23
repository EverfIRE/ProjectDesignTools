import {createBlock, listChildren, sidebarChildren} from './wiki.js';
import {stableWpsCloudOriginalLink} from './smart-document-wps-source.js';
import {workspaceHttpsOrigin} from './workspace-origin.js';

export const DOCUMENT_DRAG_TYPE = 'application/x-wenshu-document+json';

/** Explicit project context survives a switch between the page and graph editors. */
export function projectURL(session, {graph=false, docId='', pageId='', resourceId='', route='home'}={}) {
  const params = new URLSearchParams();
  const id = session.isShared ? session.room?.projectId || session.project?.id : session.project?.id;
  if (id) params.set(session.isShared ? 'project' : 'local', id);
  if (graph && docId) params.set('doc', docId);
  if (graph && pageId) params.set('page', pageId);
  const query = params.size ? '?' + params.toString() : '';
  if (graph) return '/graph.html' + query;
  const target = pageId ? 'page/' + encodeURIComponent(pageId) : resourceId ? 'resource/' + encodeURIComponent(resourceId) : route;
  return '/' + query + '#/' + target;
}

/** Shared invitations use the configured HTTPS entry even when an author is on a LAN alias. */
export function projectShareOrigin(session,origin=location.origin) {
  return session.isShared ? workspaceHttpsOrigin(session.workspace?.publicUrl, origin,session.workspace?.entryMode) || origin : origin;
}

export function projectShareURL(session,options={},origin=location.origin) {
  const url=new URL(projectURL(session,options),projectShareOrigin(session,origin));
  if(!options.graph)url.searchParams.set('view','read');
  return url;
}

export function smartRelationSourceURL(session, origin, source, viewId, {resolveRelationSource, readWpsSourceInfo, embeddedSource} = {}) {
  if (source.wpsSource) {
    const original = stableWpsCloudOriginalLink(readWpsSourceInfo?.(source.resourceId)?.url);
    const sheetId = source.table.id;
    if (!original || !(/^[1-9]\d*$/u.test(sheetId) && Number.isSafeInteger(Number(sheetId)))) return original;
    const url = new URL(original);
    url.searchParams.set('R', btoa('/S/' + sheetId));
    return url.href;
  }
  const id = source.resourceId || embeddedSource?.resourceId;
  const document = id ? resolveRelationSource?.(id) : embeddedSource?.document;
  const table = document?.tables.find(table => table.id === source.table.id);
  if (!table || !id && !embeddedSource?.blockId) return undefined;
  const entry = id ? {resourceId:`resource:${id}`} : {pageId:embeddedSource.pageId};
  const url = new URL(projectURL(session, entry), origin);
  url.searchParams.set('smartTable', table.id);
  if (!id) {
    url.searchParams.set('smartBlock', embeddedSource.blockId);
    url.searchParams.set('focusBlock', embeddedSource.blockId);
    if (embeddedSource.homeModuleId) url.searchParams.set('focusModule', embeddedSource.homeModuleId);
  }
  const view = table.views.find(view => view.id === viewId) ?? table.views.find(view => view.type === 'grid');
  if (view) url.searchParams.set('smartView', view.id);
  return url.href;
}

export function graphDragPayload(session, docId) {
  if (!session.project?.documents.some(doc=>doc.id===docId)) throw new Error('图表不存在');
  return JSON.stringify({version:1,workspaceId:session.workspace?.workspaceId,projectId:session.project.id,docId});
}

export function graphEmbedOperations(session, payload, pageId, {beforeId=null}={}) {
  if (!session.writable) throw new Error('需要编辑权限才能嵌入图表');
  if (typeof payload !== 'string' || payload.length>2048) throw new Error('无法读取拖拽的图表');
  let data;
  try { data=JSON.parse(payload); } catch { throw new Error('无法读取拖拽的图表'); }
  if (data?.version!==1 || data.workspaceId!==session.workspace?.workspaceId || data.projectId!==session.project?.id) throw new Error('请在同一工程中嵌入图表');
  const doc=session.project.documents.find(doc=>doc.id===data.docId);
  const page=session.project.pages.find(page=>page.id===pageId&&!page.archived);
  if (!doc || !page) throw new Error('页面或图表已不存在');
  if (beforeId && !page.blocks.some(block=>block.id===beforeId)) throw new Error('放置位置已改变，请重试');
  const block=createBlock('diagram',{docId:doc.id});
  return [{kind:'block:add',pageId,block},...(beforeId?[{kind:'block:move',pageId,id:block.id,beforeId}]:[])];
}

export function pageTreeRows(project, collapsed=new Set()) {
  const rows=[];
  const visit=(parentId,depth)=>{for(const page of sidebarChildren(project,parentId)){const children=sidebarChildren(project,page.id);rows.push({page,depth,hasChildren:children.length>0,open:!collapsed.has(page.id)});if(!collapsed.has(page.id))visit(page.id,depth+1);}};
  visit(null,0);return rows;
}

// Translate a visible row into a stable sibling anchor. The server moves the
// page once, keeping the IDs and parent links of the subtree intact.
export function pageTreeMove(project, pageId, targetId, position) {
  const pages = new Map(project.pages.map(page => [page.id,page]));
  if (!['before','after','inside','root'].includes(position)) return null;
  const source = pages.get(pageId), target = pages.get(targetId);
  if (!source || source.archived || pageId === targetId) return null;
  if (position !== 'root' && (!target || target.archived)) return null;
  const parentId = position === 'root' ? null : position === 'inside' ? target.id : target.parentId;
  for (let id = parentId; id; id = pages.get(id).parentId) {
    if (id === pageId || !pages.has(id) || pages.get(id).archived) return null;
  }
  const siblings = listChildren(project, parentId);
  const index = siblings.findIndex(item => item.id === pageId);
  if (index >= 0) siblings.splice(index, 1);
  let at = siblings.length;
  if (position === 'before' || position === 'after')
    at = siblings.findIndex(item => item.id === targetId) + Number(position === 'after');
  if (at === index) return null;
  return {kind:'page:move',pageId,parentId,beforeId:siblings[at]?.id ?? null};
}

/** Return active pages from the current authorized project snapshot. */
export function projectPageLinks(project, {excludeId = '', session} = {}) {
  const pages = (project?.pages ?? []).filter(page => !page.archived && page.id !== excludeId);
  const pageHref = id => session ? projectURL(session, { pageId: id }) : `#/page/${encodeURIComponent(id)}`;
  const byId = new Map(pages.map(page => [page.id, page]));
  const pathOf = page => {
    const parts = [], seen = new Set();
    for (let current = page; current && !seen.has(current.id); current = byId.get(current.parentId)) {
      seen.add(current.id);
      if (current.title) parts.unshift(current.title);
    }
    return parts.join(' / ');
  };
  return pages.map(page => ({
    id: page.id, title: page.title || '未命名页面', path: pathOf(page),
    href: pageHref(page.id), available: true,
  })).sort((a,b) => a.path.localeCompare(b.path, 'zh-Hans') || a.id.localeCompare(b.id));
}
