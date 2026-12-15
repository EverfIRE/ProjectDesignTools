import { DOCUMENT_DRAG_TYPE, graphDragPayload, graphEmbedOperations } from './core/project-navigation.js';
export { projectURL, projectShareOrigin, projectShareURL, smartRelationSourceURL, pageTreeRows } from './core/project-navigation.js';
export { DOCUMENT_DRAG_TYPE, graphDragPayload, graphEmbedOperations };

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

