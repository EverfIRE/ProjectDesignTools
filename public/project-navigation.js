import { pageTreeMove, DOCUMENT_DRAG_TYPE, graphDragPayload, graphEmbedOperations } from './core/project-navigation.js';
export { projectURL, projectShareOrigin, projectShareURL, smartRelationSourceURL, pageTreeRows, projectPageLinks } from './core/project-navigation.js';
export { pageTreeMove, DOCUMENT_DRAG_TYPE, graphDragPayload, graphEmbedOperations };

export function mountGraphDragNavigation({element=document,getSession,getPageId=()=>'',onEmbed,onError=()=>{}}) {
  const hasGraph=event=>[...(event.dataTransfer?.types||[])].includes(DOCUMENT_DRAG_TYPE);
  const clear=()=>element.querySelectorAll('.drop-graph,.drop-before,.graph-drop-active').forEach(el=>el.classList.remove('drop-graph','drop-before','graph-drop-active'));
  const targetFor=event=>{
    const row=event.target.closest?.('[data-tree-page]');
    if(row)return {pageId:row.dataset.treePage,element:row};
    const grid=event.target.closest?.('.article-layout.editing #block-grid');
    if(grid&&getPageId())return {pageId:getPageId(),element:event.target.closest('.wiki-block')||grid,beforeId:event.target.closest('.wiki-block')?.dataset.block||null};
    return null;
  };
  const start=event=>{const row=event.target.closest?.('[data-tree-document]');if(!row||!getSession().writable)return;
    event.dataTransfer.effectAllowed='copy';event.dataTransfer.setData(DOCUMENT_DRAG_TYPE,graphDragPayload(getSession(),row.dataset.treeDocument));
  };
  const over=event=>{if(!hasGraph(event)||!getSession().writable)return;const target=targetFor(event);if(!target)return;event.preventDefault();event.dataTransfer.dropEffect='copy';clear();target.element.classList.add(target.beforeId?'drop-before':'drop-graph');};
  const drop=async event=>{if(!hasGraph(event))return;const target=targetFor(event);clear();if(!target)return;event.preventDefault();
    try {const ops=graphEmbedOperations(getSession(),event.dataTransfer.getData(DOCUMENT_DRAG_TYPE),target.pageId,{beforeId:target.beforeId});await onEmbed(ops,target.pageId);}catch(error){onError(error);}
  };
  for(const [name,handler] of [['dragstart',start],['dragover',over],['drop',drop],['dragend',clear]])element.addEventListener(name,handler);
  return ()=>{for(const [name,handler] of [['dragstart',start],['dragover',over],['drop',drop],['dragend',clear]])element.removeEventListener(name,handler);clear();};
}


export function mountPageTreeDrag({sidebar, getProject, canEdit, onDrag, onMove}) {
  let source, projectId, marker;
  function clearMarker() {
    marker?.removeAttribute('data-page-drop');
    marker?.style.removeProperty('--drop-inset');
    marker = null;
  }
  function finish() {
    if (!source) return;
    clearMarker();
    sidebar.removeAttribute('data-moving-page');
    source = null;
    onDrag?.(null);
  }
  function destination(event) {
    const project = getProject();
    if (!source?.isConnected || !canEdit() || project?.id !== projectId || !sidebar.contains(event.target)) return;
    const row = event.target.closest('[data-tree-page]');
    let node = row, position;
    if (row) {
      const rect = row.getBoundingClientRect();
      const fraction = (event.clientY-rect.top)/rect.height;
      position = fraction < .26 ? 'before' : fraction > .74 ? 'after' : 'inside';
    } else {
      node = event.target.closest('[data-page-root]') ||
        event.target.closest('.nav-section')?.querySelector('[data-tree-section="pages"]');
      if (!node) {
        const tree = event.target.closest('.tree');
        if (!tree) return;
        const rows = [...tree.querySelectorAll('[data-tree-page]')];
        // A narrow gap between rows is an insertion point, not a root drop.
        const next = rows.find(item=>item.getBoundingClientRect().top > event.clientY);
        if (next) return {node:next,position:'before',op:pageTreeMove(project,source.dataset.treePage,next.dataset.treePage,'before')};
        node = tree.querySelector('[data-page-root]');
      }
      position = 'root';
    }
    const op = pageTreeMove(project,source.dataset.treePage,row?.dataset.treePage,position);
    return {node,position,op};
  }
  sidebar.addEventListener('dragstart',event=>{
    const row = event.target.closest('[data-tree-page][draggable=true]');
    if (!row || !canEdit()) return;
    source = row;
    row.addEventListener('dragend',finish,{once:true});
    projectId = getProject().id;
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('application/x-luojian-page',row.dataset.treePage);
    sidebar.setAttribute('data-moving-page','');
    onDrag?.(row.dataset.treePage);
  });
  document.addEventListener('dragover',event=>{
    if (!source) return;
    clearMarker();
    const hit = destination(event);
    if (!hit?.op) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    marker = hit.node;
    if (hit.position === 'after') {
      // Draw below the whole expanded branch, aligned with its parent row.
      const inset = hit.node.style.paddingLeft;
      while (marker.nextElementSibling?.hasAttribute('data-tree-page') &&
        Number(marker.nextElementSibling.dataset.depth) > Number(hit.node.dataset.depth)) marker = marker.nextElementSibling;
      marker.style.setProperty('--drop-inset',inset);
    } else if (hit.position === 'before') marker.style.setProperty('--drop-inset',marker.style.paddingLeft);
    marker.setAttribute('data-page-drop',hit.position);
  });
  document.addEventListener('drop',event=>{
    if (!source) return;
    event.preventDefault();
    const hit = destination(event);
    finish();
    if (hit?.op) onMove(hit.op);
  });
}
