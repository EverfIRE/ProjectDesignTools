import {createNode, makeId} from './graph.js';
import {groupFrame, GROUP_FRAME_LIMIT} from './graph-appearance.js';
import {groupHierarchy} from './graph-group-hierarchy.js';

export const collectionCardId=id=>"collection:"+id;
const zero=Object.freeze({x:0,y:0});
const GAP=28;
const padding={left:24,right:24,top:46,bottom:24};
const nodeBounds=node=>({x:node.x,y:node.y,width:node.width||180,height:node.height||72});
const bottom=rect=>rect.y+rect.height;
const right=rect=>rect.x+rect.width;
const shift=(box,offset)=>({...box,x:box.x+offset.x,y:box.y+offset.y});
const difference=(to,from)=>({x:to.x-from.x,y:to.y-from.y});
const contains=(frame,x,y)=>frame&&x>=frame.x&&x<=right(frame)&&y>=frame.y&&y<=bottom(frame);
const intersects=(a,b,gap=0)=>a.x<right(b)+gap&&right(a)+gap>b.x&&a.y<bottom(b)+gap&&bottom(a)+gap>b.y;
const bounded=value=>Math.min(100000,Math.max(-100000,Math.round(value)));
function boundingBox(boxes){
  if(!boxes.length)return null;
  const x=Math.min(...boxes.map(box=>box.x)),y=Math.min(...boxes.map(box=>box.y));
  return {x,y,width:Math.max(...boxes.map(right))-x,height:Math.max(...boxes.map(bottom))-y};
}
function pad(bounds){
  return bounds&&{x:bounds.x-padding.left,y:bounds.y-padding.top,width:bounds.width+padding.left+padding.right,
    height:bounds.height+padding.top+padding.bottom};
}
function clearPosition(frame,obstacles){
  const clear=offset=>obstacles.every(box=>!intersects(shift(frame,offset),box,GAP));
  if(clear(zero))return zero;
  // At a fixed X (or Y), the nearest free position is an obstacle's edge.
  // Merging each axis sweep finds that point without trying every rectangle pair.
  function slide(axis){
    const cross=axis==='x'?'y':'x',size=axis==='x'?'width':'height',crossSize=axis==='x'?'height':'width';
    const intervals=obstacles.filter(box=>frame[cross]<box[cross]+box[crossSize]+GAP&&frame[cross]+frame[crossSize]+GAP>box[cross])
      .map(box=>[box[axis]-frame[axis]-frame[size]-GAP,box[axis]+box[size]+GAP-frame[axis]]);
    let low=0,high=0;
    for(const [min,max] of intervals.slice().sort((a,b)=>b[1]-a[1]))if(min<low&&low<max)low=min;
    for(const [min,max] of intervals.sort((a,b)=>a[0]-b[0]))if(min<high&&high<max)high=max;
    return [low,high].map(value=>({...zero,[axis]:value}));
  }
  return [...slide('y'),...slide('x')].sort((a,b)=>Math.hypot(a.x,a.y)-Math.hypot(b.x,b.y))[0];
}
function ownersFor(graph){
  const owners=new Map();
  for(const group of graph.groups)for(const id of group.nodeIds)owners.set(id,group.id);
  // Notes that follow a node or a group use the same view transform as their anchor.
  for(const node of graph.nodes){
    const anchor=node.note?.anchor;
    if(anchor?.kind==='group')owners.set(node.id,anchor.id);
    else if(anchor?.kind==='node')owners.set(node.id,owners.get(anchor.id));
  }
  return owners;
}
function collectionCard(group,frame,count){
  const title=group.label.replace(/\s+/g,' ').trim(),short=[...title].slice(0,19).join('');
  const width=184,height=66;
  return {id:collectionCardId(group.id),collectionLabel:title,label:short+(short.length<title.length?'…':'')+'\n'+count+' 个节点',
    x:frame.x+(frame.width-width)/2,y:frame.y+(frame.height-height)/2,width,height,shape:'rounded',color:group.color,
    ...(group.parentId?{collectionParentId:group.parentId}:{}),collectionId:group.id};
}

export function createCollectionProjection(graph,expanded=new Set(),preferredOffsets=new Map()){
  const hierarchy=groupHierarchy(graph.groups),owners=ownersFor(graph);
  const byOwner=new Map(),hidden=new Map(),baseFrames=new Map(),counts=new Map();
  for(const node of graph.nodes){
    const owner=owners.get(node.id)??null;
    if(!byOwner.has(owner))byOwner.set(owner,[]);
    byOwner.get(owner).push(node);
  }
  function base(group){
    const children=hierarchy.children.get(group.id)||[];
    const childFrames=children.map(base);
    const nodes=byOwner.get(group.id)||[];
    counts.set(group.id,nodes.length+children.reduce((sum,child)=>sum+counts.get(child.id),0));
    const frame=group.frame||pad(boundingBox([...nodes.map(nodeBounds),...childFrames]))||
      {x:0,y:0,width:184,height:80};
    baseFrames.set(group.id,frame);
    return frame;
  }
  for(const group of hierarchy.children.get(null)||[])base(group);

  function memberLayout(parentId){
    const nodes=(byOwner.get(parentId)||[]).slice();
    const entries=(hierarchy.children.get(parentId)||[]).map(group=>{
      const frame=baseFrames.get(group.id);
      if(group.collection&&!expanded.has(group.id)){
        const card=collectionCard(group,frame,counts.get(group.id));
        for(const child of hierarchy.descendants(group.id)){
          for(const node of byOwner.get(child.id)||[])hidden.set(node.id,card.id);
        }
        const cardFrame=nodeBounds(card);
        return {group,card,frame:cardFrame,collisionBounds:cardFrame};
      }
      const children=memberLayout(group.id);
      const childrenBounds=boundingBox([...children.entries.map(item=>shift(item.collisionBounds,item.offset)),...children.nodes.map(nodeBounds)]);
      // A fixed frame supplies the folded card's stable origin. Expanded
      // collision checks must also cover members that grew after it was saved.
      const expandedBounds=group.collection||children.entries.length?pad(childrenBounds):null;
      const visibleFrame=expandedBounds?boundingBox([frame,expandedBounds]):frame;
      // Ordinary fixed frames retain their displayed size even when a note sits outside.
      const collisionBounds=childrenBounds&&!expandedBounds?boundingBox([visibleFrame,childrenBounds]):visibleFrame;
      return {group,children,frame:visibleFrame,collisionBounds};
    });
    const obstacles=[...nodes.map(nodeBounds),...entries.filter(item=>!item.group.collection||item.card).map(item=>item.collisionBounds)];
    // Keep prior placements when a collection opens or folds. A newly opened
    // collection moves around the groups already on screen.
    const pending=[];
    for(const entry of entries){
      entry.offset=zero;
      if(entry.card||!entry.group.collection)continue;
      const preferred=preferredOffsets.get(entry.group.id);
      if(!preferred||obstacles.some(box=>intersects(shift(entry.frame,preferred),box,GAP))){pending.push(entry);continue;}
      entry.offset=preferred;
      obstacles.push(shift(entry.frame,entry.offset));
    }
    for(const entry of pending){
      entry.offset=clearPosition(entry.frame,obstacles);
      obstacles.push(shift(entry.frame,entry.offset));
    }
    return {nodes,entries};
  }
  const nodes=[],groups=[],groupOffsets=new Map(),localOffsets=new Map();
  function emit({nodes:direct,entries},offset){
    for(const node of direct){
      nodes.push(shift(node,offset));
    }
    for(const {group,card,frame,offset:local,children} of entries){
      if(card){nodes.push(shift(card,offset));continue;}
      const inherited={x:offset.x+local.x,y:offset.y+local.y};
      groupOffsets.set(group.id,inherited);
      if(group.collection)localOffsets.set(group.id,local);
      groups.push({...group,frame:shift(frame,inherited)});
      emit(children,inherited);
    }
  }
  emit(memberLayout(null),zero);
  // Preserve old order for ordinary graphs. Sort only where group nesting establishes
  // a drawing order, with parents behind their children.
  const order=new Map(graph.nodes.map((node,i)=>[node.id,i]));
  nodes.sort((a,b)=>(order.get(a.id)??Infinity)-(order.get(b.id)??Infinity));
  groups.sort((a,b)=>hierarchy.depth(a.id)-hierarchy.depth(b.id));
  const originalGroups=new Map(graph.groups.map(g=>[g.id,g]));
  const edges=graph.edges.flatMap(edge=>{
    const source=hidden.get(edge.source),target=hidden.get(edge.target);
    if(source&&source===target)return [];
    if(!source&&!target)return [edge];
    const {bend,waypoints,curveControls,...visible}=edge;
    return [{...visible,source:source||edge.source,target:target||edge.target,
      sourcePort:source?'auto':edge.sourcePort,targetPort:target?'auto':edge.targetPort,collectionBoundary:true}];
  });
  // Keep implicit frames implicit for old, ordinary disjoint groups.
  for(const group of groups){
    if(!group.collection&&!group.parentId&&!hierarchy.children.get(group.id)?.length&&!originalGroups.get(group.id).frame)delete group.frame;
  }
  return {graph:{...graph,nodes,groups,edges},hierarchy,owners,groupOffsets,localOffsets,baseFrames};
}

export function projectGraphCollections(graph,expanded){
  return createCollectionProjection(graph,expanded).graph;
}

const expectedGroup=group=>({frame:group.frame??null,nodeIds:[...group.nodeIds],parentId:group.parentId??null});
const updateGroup=(docId,group,patch)=>({kind:'group:update',docId,id:group.id,patch,expected:expectedGroup(group)});

export function collectionBranchIds(projection,id){
  const groups=projection.hierarchy.descendants(id).map(group=>group.id),groupIds=new Set(groups);
  const nodes=[...projection.owners].filter(([,owner])=>groupIds.has(owner)).map(([nodeId])=>nodeId);
  return {groups,nodes};
}

export function collectionPlacement(document,projection,positions){
  const {graph, id:docId}=document;
  const existing=new Map(graph.nodes.map(node=>[node.id,node]));
  const shown=new Map(projection.graph.nodes.map(node=>[node.id,node]));
  const allGroups=new Map(graph.groups.map(group=>[group.id,{group,members:new Set(group.nodeIds)}]));
  const byMembership=new Map(graph.groups.flatMap(group=>group.nodeIds.map(id=>[id,group.id])));
  const visible=projection.graph.groups.map(group=>({group,frame:groupFrame(group,shown)}));
  const targets=new Map(),touched=new Set();
  for(const position of positions){
    const node=existing.get(position.id)||position;
    if(node.note?.anchor)continue;
    const x=position.x+(node.width||180)/2,y=position.y+(node.height||72)/2;
    const current=byMembership.get(position.id);
    const canContain=entry=>contains(entry.frame,x,y);
    const visibleCurrent=visible.find(entry=>entry.group.id===current&&canContain(entry));
    const deepest=visible.findLast(canContain);
    const isNested=projection.hierarchy.ancestors(deepest?.group.id).some(group=>group.id===current);
    const preferred=visibleCurrent&&!deepest?.group.collection&&!isNested?visibleCurrent:deepest;
    const target=preferred?.group.id;
    targets.set(node.id,target);
    if(target!==current){allGroups.get(current)?.members.delete(node.id);allGroups.get(target)?.members.add(node.id);}
    if(current)touched.add(current);
    if(target)touched.add(target);
  }
  const canonical=positions.map(position=>{
    const anchor=(existing.get(position.id)||position).note?.anchor;
    const target=anchor?.kind==='group'?anchor.id:anchor?.kind==='node'?
      (targets.has(anchor.id)?targets.get(anchor.id):projection.owners.get(anchor.id)):targets.get(position.id);
    const offset=projection.groupOffsets.get(target)||zero;
    return {...position,x:bounded(position.x-offset.x),y:bounded(position.y-offset.y)};
  });
  const groupOps=[];
  for(const [id,{group,members}] of allGroups){
    const changed=members.size!==group.nodeIds.length||group.nodeIds.some(nodeId=>!members.has(nodeId));
    const frame=touched.has(id)&&!group.frame&&(group.nodeIds.length||projection.hierarchy.children.get(id)?.length)?projection.baseFrames.get(id):null;
    if(changed||frame)groupOps.push(updateGroup(docId,group,{...(changed?{nodeIds:[...members]}:{}),...(frame?{frame}:{})}));
  }
  return {nodes:canonical,groupOps};
}

export function collectionDropOperations(document,projection,positions){
  const {nodes,groupOps}=collectionPlacement(document,projection,positions);
  const originals=new Map(document.graph.nodes.map(node=>[node.id,node]));
  return [{kind:'nodes:move',docId:document.id,positions:nodes,expected:nodes.map(({id})=>{
    const {x,y}=originals.get(id);return {id,x,y};
  })},...groupOps];
}

export function collectionMoveOperations(document,projection,id,delta,{frameOnly=false,parentId}={}){
  const {graph,id:docId}=document;
  const branch=collectionBranchIds(projection,id);
  const groups=frameOnly?branch.groups.slice(0,1):branch.groups;
  const members=frameOnly?[]:branch.nodes;
  const nodes=new Map(graph.nodes.map(node=>[node.id,node])),actual=members.map(id=>nodes.get(id));
  const frames=groups.map(id=>projection.baseFrames.get(id));
  const clamp=(axis,value)=>Math.max(Math.max(-GROUP_FRAME_LIMIT,...frames.map(frame=>-GROUP_FRAME_LIMIT-frame[axis]),...actual.map(node=>-100000-node[axis])),
    Math.min(value,GROUP_FRAME_LIMIT,...frames.map(frame=>GROUP_FRAME_LIMIT-frame[axis]),...actual.map(node=>100000-node[axis])));
  const offset={x:clamp('x',Math.round(delta.x)),y:clamp('y',Math.round(delta.y))};
  const ops=groups.map(groupId=>updateGroup(docId,projection.hierarchy.byId.get(groupId),
    {frame:shift(projection.baseFrames.get(groupId),offset),...(parentId!==undefined&&groupId===id?{parentId}:{})}));
  if(actual.length)ops.push({kind:'nodes:move',docId,positions:actual.map(({id,x,y})=>({id,x:x+offset.x,y:y+offset.y})),
    expected:actual.map(({id,x,y})=>({id,x,y}))});
  return ops;
}

export function collectionCardDropOperations(document,projection,card,position){
  const group=projection.hierarchy.byId.get(card.collectionId);
  const {x,y,width,height}=nodeBounds({...card,...position});
  const visible=projection.graph.groups.filter(candidate=>candidate.collection||candidate.id===group.parentId);
  const nodes=new Map(projection.graph.nodes.map(node=>[node.id,node]));
  const target=visible.findLast(candidate=>contains(groupFrame(candidate,nodes),x+width/2,y+height/2));
  const from=projection.groupOffsets.get(group.parentId)||zero;
  const to=projection.groupOffsets.get(target?.id)||zero;
  const delta=difference(difference({x,y},to),difference(card,from));
  return collectionMoveOperations(document,projection,group.id,delta,
    (group.parentId??null)===(target?.id??null)?{}:{parentId:target?.id??null});
}

export function collectionOperations(document,{id=makeId('collection'),nodeIds=[],collectionIds=[],parentId,label='Collection',color='violet'}){
  const {graph}=document,nodes=new Map(graph.nodes.map(node=>[node.id,node]));
  const {hierarchy,baseFrames}=createCollectionProjection(graph);
  const requested=new Set(collectionIds);
  if(requested.size!==collectionIds.length||collectionIds.some(key=>!hierarchy.byId.get(key)?.collection))throw Error('Collection 不存在或已被移除');
  const children=collectionIds.filter(key=>!hierarchy.ancestors(key).some(group=>requested.has(group.id)));
  const included=new Set(children.flatMap(key=>hierarchy.descendants(key).flatMap(group=>group.nodeIds)));
  const direct=nodeIds.filter(id=>!included.has(id)),members=new Set(direct);
  if(members.size!==direct.length||direct.some(id=>!nodes.has(id))||direct.length+children.length<2)throw Error('请选择至少两个现有节点或 Collection');
  const containing=direct.map(id=>graph.groups.find(group=>group.nodeIds.includes(id))?.id??null);
  containing.push(...children.map(key=>hierarchy.byId.get(key).parentId??null));
  const ancestry=containing.map(groupId=>hierarchy.ancestors(groupId,true));
  const inferred=ancestry[0]?.find(group=>group.collection&&ancestry.every(items=>items.some(item=>item.id===group.id)))?.id;
  const parent=parentId??inferred;
  if(parent&&(!hierarchy.byId.get(parent)?.collection||children.some(key=>hierarchy.ancestors(parent,true).some(g=>g.id===key))))throw Error('不能将 Collection 打包到本身或子级');
  const ops=[];
  for(const group of graph.groups){
    const patch={};
    if(children.includes(group.id))patch.parentId=id;
    const rest=group.nodeIds.filter(nodeId=>!members.has(nodeId));
    if(rest.length!==group.nodeIds.length)patch.nodeIds=rest;
    if(Object.keys(patch).length)ops.push(updateGroup(document.id,group,patch));
  }
  const frame=pad(boundingBox([...direct.map(id=>nodeBounds(nodes.get(id))),...children.map(id=>baseFrames.get(id))]));
  const group={id,label,nodeIds:direct,color,collection:true,frame,...(parent?{parentId:parent}:{})};
  ops.push({kind:'group:add',docId:document.id,group});
  return {ops,group};
}

function placeNode(node,center,nodes){
  const limit=100000,gap=24,clamp=value=>Math.max(-limit,Math.min(limit,Math.round(value)));
  const x=clamp(center.x-node.width/2),y=clamp(center.y-node.height/2);
  const neighbors=nodes.filter(other=>x<other.x+other.width+gap&&x+node.width+gap>other.x).sort((a,b)=>a.y-b.y);
  let below=y,above=y;
  for(const other of neighbors)if(below<other.y+other.height+gap&&below+node.height+gap>other.y)below=Math.ceil(other.y+other.height+gap);
  for(const other of neighbors.reverse())if(above<other.y+other.height+gap&&above+node.height+gap>other.y)above=Math.floor(other.y-node.height-gap);
  if(below<=limit&&(above< -limit||below-y<=y-above))return {...node,x,y:below};
  return {...node,x,y:above>=-limit?above:y};
}

export function routerPairOperations(source,destination,{name,entryId=makeId('router'),exitId=makeId('router'),entryPosition,exitPosition}){
  if(source.mode!=='graph'||destination.mode!=='graph')throw new Error('入口和出口都需要图形画布');
  const local=source.id===destination.id;
  const entryRoute={kind:'alias',nodeId:exitId,...(!local?{docId:destination.id}:{})};
  const exitRoute={kind:'anchor',name,nodeId:entryId,...(!local?{docId:source.id}:{})};
  const exit=createNode(name+'\n出口',0,0,{id:exitId,nameRouter:exitRoute,shape:'rounded',color:'blue'});
  const entry=createNode(name+'\n入口',0,0,{id:entryId,nameRouter:entryRoute,shape:'rounded',color:'violet'});
  const nearby=(graph,node)=>{const first=graph.nodes[0];return first
    ?{x:first.x+first.width+node.width/2+48,y:first.y+first.height/2}
    :{x:node.width/2,y:node.height/2};};
  const placedEntry=placeNode(entry,entryPosition||nearby(source.graph,entry),source.graph.nodes);
  const exitPoint=exitPosition||(local?{x:placedEntry.x+placedEntry.width+exit.width/2+48,y:placedEntry.y+placedEntry.height/2}:nearby(destination.graph,exit));
  const placedExit=placeNode(exit,exitPoint,local?[...source.graph.nodes,placedEntry]:destination.graph.nodes);
  return {entry:placedEntry,exit:placedExit,ops:[
    {kind:'node:add',docId:source.id,node:placedEntry},{kind:'node:add',docId:destination.id,node:placedExit},
  ]};
}

