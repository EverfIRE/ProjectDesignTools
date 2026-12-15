import {peerLayer,visiblePeers} from '../peer-layer.js';
import {boxOf} from './board-geometry.js';

export function boardPresence({stage,session,pageId,resourceId,screen,camera,get}){
 const view=peerLayer(stage);
 let index=new Map(),cursor=null,frame=0,last='';
 function publish(force=false){
  if(!session.isShared||!session.ready)return;
  const {editing,drag,selected}=get();
  const el=editing?.input;
  const range=el?{field:editing.field,start:el.selectionStart,end:el.selectionEnd}:null;
  let motion;
  if(drag?.mode==='move'&&drag.delta)motion={kind:'move',...drag.delta};
  if(drag?.mode==='resize'&&drag.bounds)motion={kind:'resize',...drag.bounds};
  if(drag?.mode==='stroke'){
   const path=drag.stroke.points;
   const step=Math.max(1,Math.ceil((path.length-1)/63));
   const points=[];
   for(let i=0;i<path.length-1;i+=step)points.push(path[i].slice(0,2));
   points.push(path.at(-1).slice(0,2));motion={kind:'stroke',points};
  }
  const selection=[];for(const id of selected){selection.push(id);if(selection.length===100)break;}
  const data={surface:'board',resourceId,docId:session.project.documents[0].id,pageId:pageId||null,cursor,selection,range,motion};
  const key=JSON.stringify(data);
  if(force||last!==key){last=key;session.sendPresence(data);}
 }
 function draw(){
  frame=0;view.clear();
  const {editing}=get();
  for(const peer of visiblePeers(session,'board')){
   if(peer.resourceId!==resourceId)continue;
   const {motion}=peer;
   let label;
   for(const id of peer.selection){
    const item=index.get(id);if(!item)continue;
    const bounds=motion?.kind==='resize'?motion:boxOf(item);if(!bounds)continue;
    const pos=screen({x:bounds.x+(motion?.dx||0),y:bounds.y+(motion?.dy||0)});
    const width=bounds.w*camera.zoom,height=bounds.h*camera.zoom;
    if(pos.x+width<0||pos.y+height<0||pos.x>stage.clientWidth||pos.y>stage.clientHeight)continue;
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
 }
 function queue(){if(!frame)frame=requestAnimationFrame(draw);}
 return {queue,publish,point(p){cursor=p;publish();},paint(map){index=map;publish();if(session.isShared)draw();},
  destroy(){cancelAnimationFrame(frame);view.layer.remove();}};
}
