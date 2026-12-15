import {mergeText,updateTextControl} from './collaboration.js';
import {peerLayer} from './peer-layer.js';

// Keep the DOM input mounted, including when the server acknowledges an
// earlier keystroke or a different user moves the node during composition.
export function liveLabel(input,{id,kind,docId,value,read,write,publish}){
 const key=kind==='doc:update'?'name':'label';
 let base=value,undo=value,composing=false,timer,closed=false;
 function sync(){
  const latest=read();
  if(closed||composing||latest==null||base===latest)return;
  const text=mergeText(base,latest,input.value);
  undo=mergeText(base,latest,undo);
  base=latest;updateTextControl(input,text);
 }
 function flush(){
  clearTimeout(timer);timer=null;
  if(composing||closed||read()==null)return;
  sync();
  const label=input.value;
  if(label===base||key==='name'&&!label.trim())return;
  const old=base;
  base=label;
  if(!write({kind,docId,...(key==='label'?{id}:{}),patch:{[key]:label},expected:{[key]:old}},undo))base=old;
 }
 function change(){
  if(!composing&&!timer)timer=setTimeout(flush,130);
  publish();
 }
 input.addEventListener('input',change);
 input.addEventListener('compositionstart',()=>{composing=true;});
 input.addEventListener('compositionend',()=>{composing=false;sync();change();});
 input.addEventListener('selectionchange',publish);
 input.addEventListener('focus',publish);
 input.addEventListener('change',flush);
 input.addEventListener('blur',()=>{flush();queueMicrotask(publish);});
 return input.sharedGraph={id,kind,docId,sync,finish(save,cancel){
  clearTimeout(timer);
  if(save||cancel){
   composing=false;sync();if(cancel)input.value=undo;flush();
  }
  closed=true;queueMicrotask(publish);
 }};
}

export function graphPresence(canvas,pos){
 const ids=[...canvas.selection].map(id=>canvas.nodesById.get(id)?.collectionId||id);
 if(canvas.selectedEdge)ids.push(canvas.selectedEdge);
 const input=document.activeElement;
 const active=input?.sharedGraph;
 if(active)ids.splice(0,ids.length,...(active.kind==='doc:update'?[]:[active.id]));
 const range=active?{field:active.kind==='doc:update'?'title':'label',start:input.selectionStart,end:input.selectionEnd}:null;
 const g=canvas.gesture;
 let motion;
 if(g?.type==='nodes'||g?.type==='group-move'){
  const id=g.ids?.[0],node=canvas.nodesById.get(id),base=g.original[id];
  if(node&&base)motion={kind:'move',dx:node.x-base.x,dy:node.y-base.y};
 }else if(g?.type==='node-resize'){
  const node=canvas.nodesById.get(g.id);
  if(node)motion={kind:'resize',x:node.x,y:node.y,w:node.width,h:node.height};
 }
 return {surface:'graph',cursor:pos,selection:ids.slice(0,100),range,motion};
}

export function drawGraphPeers(canvas){
 const {peers,view,container}=canvas;
 if(!peers.length)return canvas.peerLayer?.clear();
 const overlay=canvas.peerLayer??=peerLayer(container);
 overlay.begin();
 const clip=container.getBoundingClientRect();
 for(const peer of peers){
  let label;
  for(const id of peer.selection||[]){
   const node=canvas.nodesById.get(id)||canvas.graph.nodes.find(n=>n.collectionId===id);
   const edge=canvas.edgeElements.get(id);
   const motion=peer.motion;
   if(node){
    const x=view.x+(node.x+(motion?.dx||0))*view.zoom,y=view.y+(node.y+(motion?.dy||0))*view.zoom;
    const width=(motion?.w||node.width||180)*view.zoom,height=(motion?.h||node.height||72)*view.zoom;
    const box=overlay.add('peer-selection',x-3,y-3,peer.color,width+6,height+6);
    if(motion)box.dataset.moving='';
    label??={x,y:y-4};
   }else{
    const anchor=edge?.path || (canvas.graph.groups.some(g=>g.id===id)&&canvas.groupLayer.querySelector('[data-group="'+id+'"] [data-group-grab=title]'));
    if(!anchor)continue;
    const rect=anchor.getBoundingClientRect();
    const x=rect.x-clip.x,y=rect.y-clip.y;
    overlay.rect(peer,{x:x-5,y:y-5,width:rect.width+10,height:rect.height+10});
    label??={x,y};
   }
   if(peer.range&&canvas.editing?.id===id)
    label=overlay.range(peer,canvas.editing.input,clip)||label;
  }
  if(peer.cursor){
   const x=view.x+peer.cursor.x*view.zoom,y=view.y+peer.cursor.y*view.zoom;
   overlay.pointer(peer,x,y);
   if(!peer.range)label={x:x+9,y:y+35};
  }
  if(label)overlay.label(peer,label.x,label.y);
 }
 overlay.finish();
}
