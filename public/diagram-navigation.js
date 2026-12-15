/** Embedded SVGs are pictures. Node/edge hits and controls retain their own
 * interactions; canvas whitespace, the title bar and caption open the source. */
export function diagramBlankTarget(target,root){
 if(!target?.closest||!root?.contains?.(target))return null;
 const block=target.closest('.wiki-block'),card=target.closest('[data-diagram-doc]')||block?.querySelector('[data-diagram-doc]');
 if(!card?.dataset.diagramDoc||!root.contains(card))return null;
 if(target.closest('button,a,input,textarea,select,[data-inline-caption],summary,label,video,dialog,[contenteditable],[data-resize-handle],.block-tools,.home-module-tools,.diagram-error'))return null;
 // Captions belong to this graph card. Other media content in a component is
 // not an edit shortcut, even when its container also contains a diagram.
 if(target.closest('.media-figure')&&!card.contains(target))return null;
 if(target.closest('[data-node],[data-edge],[data-group],.node,.edgePath,.edgeLabel,.cluster-label,.flowchart-link,text,foreignObject'))return null;
 return {docId:card.dataset.diagramDoc,blockId:block?.dataset.block||'',homeModuleId:target.closest('[data-home-module]')?.dataset.homeModule||''};
}

export function mountDiagramNavigation({root,element=document,onOpen,onError=()=>{}}){
 let previous=null,ignoreNative=null,disposed=false;
 const identify=event=>event.button!==undefined&&event.button!==0||event.ctrlKey||event.metaKey||event.altKey||event.shiftKey?null:diagramBlankTarget(event.target,root);
 const open=(event,hit)=>{event.preventDefault();event.stopImmediatePropagation();previous=null;Promise.resolve().then(()=>{if(!disposed)return onOpen(hit);}).catch(onError);};
 const click=event=>{
  const hit=identify(event);if(!hit){previous=null;return;}
  const now=Number(event.timeStamp)||Date.now(),x=Number(event.clientX)||0,y=Number(event.clientY)||0;
  const key=JSON.stringify(hit);
  // Selecting a previously unselected component replaces its SVG between the
  // two clicks. Compare stable component IDs instead of relying on DOM identity.
  if(previous&&previous.key===key&&now-previous.time<=550&&now>=previous.time&&Math.hypot(x-previous.x,y-previous.y)<=8){ignoreNative={key,time:now};open(event,hit);return;}
  ignoreNative=null;previous={key,time:now,x,y};
 };
 const doubleClick=event=>{
  const hit=identify(event);if(!hit)return;
  const now=Number(event.timeStamp)||Date.now(),duplicate=ignoreNative?.key===JSON.stringify(hit)&&Math.abs(now-ignoreNative.time)<120;ignoreNative=null;
  if(duplicate){event.preventDefault();event.stopImmediatePropagation();return;}open(event,hit);
 };
 element.addEventListener('click',click,true);element.addEventListener('dblclick',doubleClick,true);
 return ()=>{disposed=true;previous=null;element.removeEventListener('click',click,true);element.removeEventListener('dblclick',doubleClick,true);};
}
