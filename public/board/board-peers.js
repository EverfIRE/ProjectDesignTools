import {peerLayer,visiblePeers} from '../peer-layer.js';
import {boxOf,edgeBounds,removeElements} from './board-geometry.js';

const position=item=>item.kind==='stroke'?item.points[0]:[item.x,item.y];
const previewKinds=new Set(['move','resize','erase']);

// Project the peer gestures once, before building the scene's spatial index.
// The committed elements, undo snapshots, autosave and exports stay untouched.
export function projectBoardMotions(elements,peers,locked){
 const motions=peers.filter(p=>previewKinds.has(p.motion?.kind)&&p.selection?.length);
 if(!motions.length)return elements;
 const index=new Map(elements.map(el=>[el.id,el]));
 const moving=new Map(),erased=new Set(),resizing=new Map();
 for(const {selection,motion} of motions){
  let {dx,dy}=motion;
  if(motion.kind==='move'&&motion.anchor){
   const item=index.get(motion.anchor);
   if(!item||item.kind==='edge')continue;
   // The final position may already be in the authoritative snapshot,
   // even if the sender's pointer-up has not reached this tab.
   const [x,y]=position(item);
   dx=motion.x-x;dy=motion.y-y;
  }
  for(const id of selection){
   const item=index.get(id);
   if(!item||locked?.has(id))continue;
   if(motion.kind==='erase'){
    if(item.kind==='stroke'||item.kind==='edge')erased.add(id);
   }else if(motion.kind==='resize'){
    if(!['edge','stroke'].includes(item.kind)&&motion.w>0&&motion.h>0)resizing.set(id,motion);
   }else if(item.kind!=='edge'&&(dx||dy))moving.set(id,{dx,dy});
  }
 }
 if(!moving.size&&!erased.size&&!resizing.size)return elements;
 const contents=erased.size?removeElements(elements,erased):elements;
 if(!moving.size&&!resizing.size)return contents;
 const offsets=new Map(moving);
 function offset(item){
  if(offsets.has(item.id))return offsets.get(item.id);
  if(!item.parentId||locked?.has(item.id))return;
  const trail=[];
  let parent=item;
  while(parent?.parentId&&!offsets.has(parent.id)){
   trail.push(parent.id);offsets.set(parent.id,null);
   parent=index.get(parent.parentId);
  }
  const delta=parent&&offsets.get(parent.id);
  for(const id of trail)offsets.set(id,delta);
  return delta;
 }
 return contents.map(item=>{
  if(locked?.has(item.id))return item;
  const resize=resizing.get(item.id);
  if(resize){const {x,y,w,h}=resize;return {...item,x,y,w,h};}
  const delta=offset(item);
  if(!delta)return item;
  const {dx,dy}=delta;
  if(item.kind==='stroke')return {...item,points:item.points.map(([x,y,...rest])=>[x+dx,y+dy,...rest])};
  return {...item,x:item.x+dx,y:item.y+dy};
 });
}

export function boardPresence({stage,session,pageId,resourceId,screen,camera,get,mark}){
 const view=peerLayer(stage);
 let index=new Map(),cursor=null,frame=0,last='',projected=false;
 const members=()=>visiblePeers(session,'board').filter(p=>p.resourceId===resourceId);
 function project(elements,locked){
  const next=projectBoardMotions(elements,members(),locked);
  projected=next!==elements;
  return next;
 }
 function publish(force=false){
  if(!session.isShared||!session.ready)return;
  const {editing,drag,selected}=get();
  const el=editing?.input;
  const range=el?{field:editing.field,start:el.selectionStart,end:el.selectionEnd}:null;
  let motion;
  if(drag?.mode==='move'&&drag.delta){
   const target=drag.preview?.find(item=>item.id===drag.item.id);
   if(target){
    const [x,y]=position(target);
    motion={kind:'move',...drag.delta,anchor:target.id,x,y};
   }
  }
  if(drag?.mode==='eraser'&&drag.erased.size)motion={kind:'erase'};
  if(drag?.mode==='resize'&&drag.bounds)motion={kind:'resize',...drag.bounds};
  if(drag?.mode==='stroke' || drag?.pathPoints?.length){
   const path=drag.pathPoints ? drag.pathPoints.map(p=>[p.x,p.y]) : drag.stroke.points;
   const step=Math.max(1,Math.ceil((path.length-1)/63));
   const points=[];
   for(let i=0;i<path.length-1;i+=step)points.push(path[i].slice(0,2));
   points.push(path.at(-1).slice(0,2));motion={kind:'stroke',points};
  }
  const selection=motion?.anchor?[motion.anchor]:[];
  for(const id of motion?.kind==='erase'?drag.erased:selected){
   if(id!==motion?.anchor)selection.push(id);
   if(selection.length===100)break;
  }
  const data={surface:'board',resourceId,docId:session.project.documents[0].id,pageId:pageId||null,cursor,selection,range,motion};
  const key=JSON.stringify(data);
  if(force||last!==key){last=key;session.sendPresence(data);}
 }
 function draw(){
  frame=0;view.begin();
  const stageWidth=stage.clientWidth,stageHeight=stage.clientHeight;
  const {editing}=get();
  for(const peer of members()){
   const {motion}=peer;
   let label;
   for(const id of peer.selection){
    const item=index.get(id);if(!item)continue;
    const bounds=item.kind==='edge'?edgeBounds(item,index):boxOf(item);if(!bounds)continue;
    const pos=screen(bounds);
    const width=bounds.w*camera.zoom,height=bounds.h*camera.zoom;
    if(pos.x+width<0||pos.y+height<0||pos.x>stageWidth||pos.y>stageHeight)continue;
    view.rect(peer,{...pos,width,height});label??=pos;
    if(peer.range&&editing?.item.id===id)label=view.range(peer,editing.input,stage.getBoundingClientRect())||label;
   }
   if(motion?.kind==='stroke'){
    let prev;
    for(const [x,y] of motion.points){
     const pt=screen({x,y});
     if(prev){
      const dx=pt.x-prev.x,dy=pt.y-prev.y;
      const line=view.add('peer-caret',prev.x,prev.y,peer.color,Math.hypot(dx,dy)+1,3);
      line.style.transformOrigin='left center';line.style.transform+=' rotate('+Math.atan2(dy,dx)+'rad)';
     }
     prev=pt;
    }
   }
   if(peer.cursor){
    const pos=screen(peer.cursor);
    view.pointer(peer,pos.x,pos.y);
    if(!peer.range)label={x:pos.x+9,y:pos.y+35};
   }
   if(label)view.label(peer,label.x,label.y);
  }
  view.finish();
 }
 function queue(){
  if(projected||members().some(p=>previewKinds.has(p.motion?.kind))){mark();return;}
  if(!frame)frame=requestAnimationFrame(draw);
 }
 return {queue,project,publish,point(p){cursor=p;publish();},paint(map){index=map;publish();if(frame)cancelAnimationFrame(frame);if(session.isShared)draw();},
  destroy(){cancelAnimationFrame(frame);view.layer.remove();}};
}
