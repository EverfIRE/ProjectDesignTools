import {drawGraphPeers} from './graph-collaboration.js';
import { PALETTE } from './core/graph.js';
import { nodeAppearance, mindmapTextLayout, graphTextWidth, GRAPH_FONTS, EDGE_BEND_LIMIT, GROUP_FRAME_LIMIT, groupFrame } from './core/graph-appearance.js';
const NS='http://www.w3.org/2000/svg';
const element=(name,attrs={},children=[])=>{const el=document.createElementNS(NS,name);for(const [k,v] of Object.entries(attrs))el.setAttribute(k,String(v));for(const child of children)el.append(child);return el;};
const textEl=(text,attrs={})=>{const el=element('text',attrs);el.textContent=text;return el;};
const box=n=>({x:n.x,y:n.y,w:n.width||180,h:n.height||72});
const center=n=>({x:n.x+(n.width||180)/2,y:n.y+(n.height||72)/2});
const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
const NODE_FONT=15,GROUP_FONT=13,EDGE_FONT=12;
const textWidth=(value,size)=>[...String(value)].reduce((width,char)=>width+size*(char.codePointAt(0)>0xffff?2:1),0);
const pointBounds=points=>{const x=Math.min(...points.map(p=>p.x)),y=Math.min(...points.map(p=>p.y));return{x,y,w:Math.max(...points.map(p=>p.x))-x,h:Math.max(...points.map(p=>p.y))-y};};
const PORTS={top:{x:0,y:-1},right:{x:1,y:0},bottom:{x:0,y:1},left:{x:-1,y:0}};
const explicitPort=port=>Object.hasOwn(PORTS,port);
const portPoint=(node,port)=>{const c=center(node),normal=PORTS[port];return{x:c.x+normal.x*(node.width||180)/2,y:node.appearance?.kind==='underline'&&normal.x?node.y+(node.height||72):c.y+normal.y*(node.height||72)/2};};
const offsetPoint=(point,normal,distance)=>({x:point.x+normal.x*distance,y:point.y+normal.y*distance});
const nearestPort=(node,point)=>Object.keys(PORTS).reduce((best,port)=>{const p=portPoint(node,port),b=portPoint(node,best);return Math.hypot(p.x-point.x,p.y-point.y)<Math.hypot(b.x-point.x,b.y-point.y)?port:best;},'top');
const cubicPath=(start,c1,c2,end)=>`M ${start.x} ${start.y} C ${c1.x} ${c1.y} ${c2.x} ${c2.y} ${end.x} ${end.y}`;
const cubicMiddle=(start,c1,c2,end)=>({x:(start.x+3*c1.x+3*c2.x+end.x)/8,y:(start.y+3*c1.y+3*c2.y+end.y)/8});
const nodeAt=(nodes,id)=>nodes instanceof Map?nodes.get(id):nodes.find(n=>n.id===id);

function moveNodeGesture(nodes,gesture,pos,screen,release=false){
  gesture.moved=Math.abs(screen.x-gesture.screen.x)+Math.abs(screen.y-gesture.screen.y)>3;
  // A viewport change can move the world point under a stationary pointer.
  // Finish clicks at their original coordinates instead of leaving an unsaved move.
  const dragging=!release||gesture.moved,dx=dragging?pos.x-gesture.pos.x:0,dy=dragging?pos.y-gesture.pos.y:0;let changed=false;
  for(const n of nodes){if(Object.hasOwn(gesture.original,n.id)){
    const x=clamp(gesture.original[n.id].x+dx,-100000,100000),y=clamp(gesture.original[n.id].y+dy,-100000,100000);
    changed||=n.x!==x||n.y!==y;n.x=x;n.y=y;
  }}
  return changed;
}

function nodeLabelLayout(n){
  const mindmap=mindmapTextLayout(n);if(mindmap)return {...mindmap,size:mindmap.appearance.fontSize};
  const b=box(n),lines=[],capacity=Math.max(4,Math.floor((b.w-(n.shape==='diamond'?60:30))/NODE_FONT));
  for(const line of String(n.label).split('\n')){let acc='',score=0;for(const c of [...line]){const weight=c.charCodeAt(0)>255?1:.55;score+=weight;if(score>capacity){lines.push(acc);acc=c;score=weight;}else acc+=c;}lines.push(acc);}
  const shown=lines.slice(0,5);if(lines.length>5)shown[4]+='…';
  return{lines:shown,x:b.w/2,anchor:'middle',size:NODE_FONT,lineHeight:20,y:b.h/2-(shown.length-1)*10+5+(n.shape==='cylinder'?4:0)};
}

function majorityInside(node,area){
  const {x,y,w,h}=box(node);
  const width=Math.max(0,Math.min(x+w,area.x+area.w)-Math.max(x,area.x));
  const height=Math.max(0,Math.min(y+h,area.y+area.h)-Math.max(y,area.y));
  return width*height>=w*h/2;
}

function nodeBody(n,b,appearance,attrs){
  const {w,h}=b;
  const path=d=>element('path',{...attrs,d});
  const inset=Math.min(16,w/5),radius=appearance?.radius??(n.shape==='rect'?3:12);
  if(n.note?.style==='sticky'){
    const fold=Math.min(19,w/4,h/4);
    return path(`M 0 0 H ${w} V ${h-fold} L ${w-fold} ${h} H 0 Z M ${w} ${h-fold} H ${w-fold} V ${h}`);
  }
  if(n.note?.style==='card')return element('rect',{...attrs,x:0,y:0,width:w,height:h,rx:radius});
  if(n.note?.style==='bubble'){
    const r=Math.min(radius,h/4,w/4),tail=Math.min(10,h/4);
    return path(`M ${r} 0 H ${w-r} Q ${w} 0 ${w} ${r} V ${h-r-tail} Q ${w} ${h-tail} ${w-r} ${h-tail} H ${2*r+tail} L ${2*r} ${h} V ${h-tail} H ${r} Q 0 ${h-tail} 0 ${h-r-tail} V ${r} Q 0 0 ${r} 0 Z`);
  }
  if(appearance?.kind==='underline'&&!n.note)return path(`M 0 ${h} L ${w} ${h}`);
  if(n.shape==='diamond')return path(`M ${w/2} 0 L ${w} ${h/2} L ${w/2} ${h} L 0 ${h/2} Z`);
  if(n.shape==='circle')return element('ellipse',{...attrs,cx:w/2,cy:h/2,rx:w/2,ry:h/2});
  if(n.shape==='cylinder'){
    const top=Math.min(13,h/3);
    return path(`M 0 ${top} C 0 -4 ${w} -4 ${w} ${top} V ${h-top} C ${w} ${h+4} 0 ${h+4} 0 ${h-top} Z M 0 ${top} C 0 ${top*2+4} ${w} ${top*2+4} ${w} ${top}`);
  }
  if(n.shape==='hexagon')return path(`M ${inset} 0 H ${w-inset} L ${w} ${h/2} L ${w-inset} ${h} H ${inset} L 0 ${h/2} Z`);
  if(n.shape==='parallelogram')return path(`M ${inset} 0 H ${w} L ${w-inset} ${h} H 0 Z`);
  if(n.shape==='subroutine')return path(`M 0 0 H ${w} V ${h} H 0 Z M ${inset} 0 V ${h} M ${w-inset} 0 V ${h}`);
  return element('rect',{...attrs,x:0,y:0,width:w,height:h,rx:n.shape==='stadium'?h/2:radius});
}

function nodeMarker(b,appearance){
  const {w,h}=b,side=appearance.markerSide||'left';
  const x=side==='left'?10:side==='right'?w-10:w/2,y=side==='top'?10:side==='bottom'?h-10:h/2;
  const attrs={fill:appearance.marker,transform:`translate(${x} ${y})`,class:'node-marker','pointer-events':'none'};
  if(appearance.markerShape==='diamond')return element('path',{...attrs,d:'M 0 -5 L 5 0 L 0 5 L -5 0 Z'});
  if(appearance.markerShape==='flag')return element('path',{...attrs,d:'M -5 -6 H 5 L 2 0 H -3 V 6 H -5 Z'});
  if(appearance.markerShape==='bar')return side==='top'||side==='bottom'?
    element('rect',{...attrs,x:-9,y:-2,width:18,height:4,rx:2}):element('rect',{...attrs,x:-2,y:-9,width:4,height:18,rx:2});
  return element('circle',{...attrs,cx:0,cy:0,r:5});
}

function groupGeometry(group,nodes){
  const frame=groupFrame(group,nodes);
  return frame&&{x:frame.x,y:frame.y,w:frame.width,h:frame.height};
}

/** Export bounds exclude cursors/selection overlays and include label overflow.
 * Live layer getBBox values give exact font metrics; pure bounds cover hidden SVGs.
 * The outer 32px also covers marker heads, thick strokes, and node shadows, which
 * ordinary SVG getBBox() does not consistently include across browsers.
 */
export function graphExportBounds(graph,rendered={}){
  const layers={nodes:[],edges:[],groups:[]},nodes=new Map(graph.nodes.map(n=>[n.id,n]));
  for(const n of graph.nodes){
    const b=box(n),label=nodeLabelLayout(n),width=Math.max(...label.lines.map(line=>label.appearance?graphTextWidth(line,label.size,label.appearance.fontWeight,label.appearance.fontFamily):textWidth(line,label.size)));
    layers.nodes.push(b,{x:n.x+label.x-(label.anchor==='middle'?width/2:0),y:n.y+label.y-label.size,w:width,h:(label.lines.length-1)*label.lineHeight+label.size*1.35});
  }
  const parallel=new Map();
  for(const edge of graph.edges){
    const pair=[edge.source,edge.target].sort().join(':'),lane=parallel.get(pair)||0;parallel.set(pair,lane+1);
    const geometry=edgeGeometry(edge,nodes,lane);if(!geometry)continue;
    layers.edges.push(geometry.bounds);
    if(edge.label){const width=textWidth(edge.label,EDGE_FONT)+20;layers.edges.push({x:geometry.label.x-width/2,y:geometry.label.y-12,w:width,h:24});}
  }
  for(const group of graph.groups||[]){
    const b=groupGeometry(group,nodes);if(!b)continue;
    layers.groups.push(b,{x:b.x+15,y:b.y+25-GROUP_FONT,w:textWidth(group.label,GROUP_FONT),h:GROUP_FONT*1.35});
  }
  const rectangles=[];
  for(const [name,fallback]of Object.entries(layers)){
    const measured=rendered[name];
    if(measured&&[measured.x,measured.y,measured.width,measured.height].every(Number.isFinite)&&measured.width>=0&&measured.height>=0&&(measured.width>0||measured.height>0))rectangles.push({x:measured.x,y:measured.y,w:measured.width,h:measured.height});
    else rectangles.push(...fallback);
  }
  if(!rectangles.length)return{x:-32,y:-32,w:464,h:314};
  const b=pointBounds(rectangles.flatMap(r=>[{x:r.x,y:r.y},{x:r.x+r.w,y:r.y+r.h}]));
  return{x:b.x-32,y:b.y-32,w:b.w+64,h:b.h+64};
}

const mixPoint=(a,b,t)=>({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t});
function splitCubic([a,b,c,d],t=.5){
  const ab=mixPoint(a,b,t),bc=mixPoint(b,c,t),cd=mixPoint(c,d,t),abc=mixPoint(ab,bc,t),bcd=mixPoint(bc,cd,t),middle=mixPoint(abc,bcd,t);
  return [[a,ab,abc,middle],[middle,bcd,cd,d]];
}
const insideBox=(p,r)=>p.x>r.x+.01&&p.x<r.x+r.w-.01&&p.y>r.y+.01&&p.y<r.y+r.h-.01;
const boxesOverlap=(a,b)=>a.x+a.w>b.x&&b.x+b.w>a.x&&a.y+a.h>b.y&&b.y+b.h>a.y;
function segmentHitsBox(a,b,r){
  let low=0,high=1;
  for(const [value,delta,min,max]of [[a.x,b.x-a.x,r.x+.01,r.x+r.w-.01],[a.y,b.y-a.y,r.y+.01,r.y+r.h-.01]]){
    if(Math.abs(delta)<1e-9){if(value<=min||value>=max)return false;continue;}
    const t1=(min-value)/delta,t2=(max-value)/delta;low=Math.max(low,Math.min(t1,t2));high=Math.min(high,Math.max(t1,t2));if(low>high)return false;
  }
  return high>=0&&low<=1;
}
function flattenCubic(curve,depth=0){
  const [a,b,c,d]=curve,dx=d.x-a.x,dy=d.y-a.y,length=dx*dx+dy*dy;
  const distance=p=>{const t=length?clamp(((p.x-a.x)*dx+(p.y-a.y)*dy)/length,0,1):0;return Math.hypot(p.x-a.x-t*dx,p.y-a.y-t*dy);};
  if(depth>=12||Math.max(distance(b),distance(c))<.5)return[a,d];
  const [left,right]=splitCubic(curve);return [...flattenCubic(left,depth+1).slice(0,-1),...flattenCubic(right,depth+1)];
}
function roundedRoute(points){
  const compact=[];
  for(const p of points){const last=compact.at(-1);if(last&&Math.abs(p.x-last.x)+Math.abs(p.y-last.y)<.001)continue;
    while(compact.length>1){const a=compact.at(-2),b=compact.at(-1);if(Math.abs((b.x-a.x)*(p.y-b.y)-(b.y-a.y)*(p.x-b.x))>.001)break;compact.pop();}compact.push(p);}
  let d=`M ${compact[0].x} ${compact[0].y}`;
  for(let i=1;i<compact.length-1;i++){const a=compact[i-1],b=compact[i],c=compact[i+1],ab=Math.hypot(b.x-a.x,b.y-a.y),bc=Math.hypot(c.x-b.x,c.y-b.y),radius=Math.min(6,ab/2,bc/2),before=mixPoint(b,a,radius/ab),after=mixPoint(b,c,radius/bc);d+=` L ${before.x} ${before.y} Q ${b.x} ${b.y} ${after.x} ${after.y}`;}
  const end=compact.at(-1);return{d:`${d} L ${end.x} ${end.y}`,points:compact};
}
/** Keep ordinary XMind curves intact; detour only when a topic blocks the path. */
function avoidMindmapTopics(geometry,route,nodes,a,b){
  const all=nodes instanceof Map?[...nodes.values()]:nodes;
  const candidates=all.filter(n=>n.id!==a.id&&n.id!==b.id&&boxesOverlap(geometry.bounds,box(n)));
  if(!candidates.length)return geometry;
  const original=route.curve?flattenCubic(route.curve):route.points;
  if(!candidates.some(n=>original.slice(1).some((p,i)=>segmentHitsBox(original[i],p,box(n)))))return geometry;
  const obstacles=all.map(n=>({id:n.id,x:n.x-8,y:n.y-8,w:(n.width||180)+16,h:(n.height||72)+16}));
  const start=geometry.start,end=geometry.end,s=offsetPoint(start,PORTS[geometry.sourcePort],12),t=offsetPoint(end,PORTS[geometry.targetPort],12);
  if(obstacles.some(r=>insideBox(s,r)||insideBox(t,r)))return geometry;
  const clear=points=>points.slice(1).every((p,i)=>!obstacles.some(r=>segmentHitsBox(points[i],p,r)));
  const length=points=>points.slice(1).reduce((sum,p,i)=>sum+Math.hypot(p.x-points[i].x,p.y-points[i].y),0);
  const rank=(values,a,b)=>[...new Set(values)].sort((x,y)=>Math.abs(x-a)+Math.abs(x-b)-Math.abs(y-a)-Math.abs(y-b));
  const ys=rank([s.y,t.y,...obstacles.flatMap(r=>[r.y,r.y+r.h])],s.y,t.y),xs=rank([s.x,t.x,...obstacles.flatMap(r=>[r.x,r.x+r.w])],s.x,t.x);
  // Bound work for manually positioned large graphs. The outer lanes remain
  // candidates even when many nearby rows/columns fill the short-list.
  const lanes=values=>[...new Set([...values.slice(0,64),Math.min(...values),Math.max(...values)])];
  const yLanes=lanes(ys),xLanes=lanes(xs);let best=null,bestLength=Infinity;
  const consider=middle=>{const distance=length(middle);if(distance>=bestLength||!clear(middle))return;best=middle;bestLength=distance;};
  for(const y of yLanes)consider([s,{x:s.x,y},{x:t.x,y},t]);
  for(const x of xLanes)consider([s,{x,y:s.y},{x,y:t.y},t]);
  if(!best)for(const y of yLanes)for(const x of xLanes.slice(0,16)){
    consider([s,{x,y:s.y},{x,y},{x:t.x,y},t]);
    consider([s,{x:s.x,y},{x,y},{x,y:t.y},t]);
  }
  if(!best)return geometry;
  const detour=roundedRoute([start,...best,end]);
  return{...geometry,curve:null,d:detour.d,label:detour.points[Math.floor(detour.points.length/2)],bounds:pointBounds(detour.points)};
}

function mindmapEdgeGeometry(edge,a,b,nodes){
  let sourcePort=explicitPort(edge.sourcePort)?edge.sourcePort:center(b).x>=center(a).x?'right':'left';
  const targetPort=explicitPort(edge.targetPort)?edge.targetPort:sourcePort==='right'?'left':'right';
  const start=portPoint(a,sourcePort),end=portPoint(b,targetPort),dx=end.x-start.x,dy=end.y-start.y;
  const sign=sourcePort==='right'?1:-1;
  if(edge.routing==='mindmap-branch'&&['left','right'].includes(sourcePort)&&['left','right'].includes(targetPort)&&sourcePort!==targetPort&&dx*sign>=0){
    const middle=start.x+dx*.45,r=Math.min(6,Math.abs(dx)*.2,Math.abs(dy)/2),vertical=Math.sign(dy)||1;
    const d=Math.abs(dy)<.01?`M ${start.x} ${start.y} L ${end.x} ${end.y}`:
      `M ${start.x} ${start.y} L ${middle-sign*r} ${start.y} Q ${middle} ${start.y} ${middle} ${start.y+vertical*r} L ${middle} ${end.y-vertical*r} Q ${middle} ${end.y} ${middle+sign*r} ${end.y} L ${end.x} ${end.y}`;
    const points=[start,{x:middle,y:start.y},{x:middle,y:end.y},end];
    return avoidMindmapTopics({start,end,sourcePort,targetPort,d,label:{x:middle,y:(start.y+end.y)/2},bounds:pointBounds(points)},{points},nodes,a,b);
  }
  const bend=Math.max(20,Math.min(180,Math.abs(dx)*.56)),c1=offsetPoint(start,PORTS[sourcePort],bend),c2=offsetPoint(end,PORTS[targetPort],bend);
  let curve=[start,c1,c2,end];
  if(edge.routing==='mindmap-curve'&&!explicitPort(edge.sourcePort)&&a.appearance?.kind!=='underline'){
    const origin=center(a),middle=(origin.x+end.x)/2,full=[origin,{x:middle,y:origin.y},{x:middle,y:end.y},end],boundary=box(a);
    if(!insideBox(end,boundary)){
      let low=0,high=1;for(let i=0;i<36;i++){const t=(low+high)/2,p=splitCubic(full,t)[1][0];if(insideBox(p,boundary))low=t;else high=t;}
      curve=splitCubic(full,high)[1];const p=curve[0];
      sourcePort=Math.abs(p.y-boundary.y)<.02?'top':Math.abs(p.y-boundary.y-boundary.h)<.02?'bottom':p.x<origin.x?'left':'right';
    }
  }
  return avoidMindmapTopics({start:curve[0],end,sourcePort,targetPort,d:cubicPath(...curve),curve,label:cubicMiddle(...curve),bounds:pointBounds(curve)},{curve},nodes,a,b);
}

function automaticEdgeGeometry(edge,nodes,index) {
  const a=nodeAt(nodes,edge.source),b=nodeAt(nodes,edge.target);
  if(!a||!b)return null;
  if(edge.routing&&(!edge.lineType||edge.lineType==='auto')&&a.id!==b.id)return mindmapEdgeGeometry(edge,a,b,nodes);
  const ac=center(a),bc=center(b),aw=a.width||180,ah=a.height||72,bw=b.width||180,bh=b.height||72;
  if(a.id===b.id) {
    const sourcePort=explicitPort(edge.sourcePort)?edge.sourcePort:'right',targetPort=explicitPort(edge.targetPort)?edge.targetPort:'top';
    const start=portPoint(a,sourcePort),end=portPoint(a,targetPort);
    if(!explicitPort(edge.sourcePort)&&!explicitPort(edge.targetPort)){const {x,y}=start;return {start,end,sourcePort,targetPort,d:`M ${x} ${y} C ${x+110} ${y} ${x+110} ${a.y-80} ${ac.x} ${a.y-80} C ${ac.x-50} ${a.y-80} ${ac.x-50} ${a.y-30} ${end.x} ${end.y}`,label:{x:x+55,y:a.y-55},bounds:{x:ac.x-50,y:a.y-80,w:x+110-(ac.x-50),h:y-(a.y-80)}};}
    const sn=PORTS[sourcePort],tn=PORTS[targetPort],reach=Math.max(80,Math.max(aw,ah)*.65)+index*18;
    let c1=offsetPoint(start,sn,reach),c2=offsetPoint(end,tn,reach);
    if(sourcePort===targetPort){const tangent={x:-sn.y,y:sn.x};c1=offsetPoint(c1,tangent,reach*.7);c2=offsetPoint(c2,tangent,-reach*.7);}
    if(sn.x===-tn.x&&sn.y===-tn.y){
      const middle=sn.x?{x:ac.x,y:a.y-reach}:{x:a.x+aw+reach,y:ac.y};
      const approach=offsetPoint(middle,sn,reach),depart=offsetPoint(middle,tn,reach);
      return{start,end,sourcePort,targetPort,d:`${cubicPath(start,c1,approach,middle)} C ${depart.x} ${depart.y} ${c2.x} ${c2.y} ${end.x} ${end.y}`,label:middle,bounds:pointBounds([start,c1,approach,middle,depart,c2,end])};
    }
    return{start,end,sourcePort,targetPort,d:cubicPath(start,c1,c2,end),curve:[start,c1,c2,end],label:cubicMiddle(start,c1,c2,end),bounds:pointBounds([start,c1,c2,end])};
  }
  const dx=bc.x-ac.x,dy=bc.y-ac.y;
  const vertical=Math.abs(dy)>Math.abs(dx)*.85;
  let start,end,c1,c2;
  const sourcePort=explicitPort(edge.sourcePort)?edge.sourcePort:vertical?(dy>=0?'bottom':'top'):(dx>=0?'right':'left');
  const targetPort=explicitPort(edge.targetPort)?edge.targetPort:vertical?(dy>=0?'top':'bottom'):(dx>=0?'left':'right');
  const lane=index*18;
  if(vertical) {
    const sign=dy>=0?1:-1;
    start={x:ac.x,y:ac.y+sign*ah/2}; end={x:bc.x,y:bc.y-sign*bh/2};
    const bend=Math.max(46,Math.abs(end.y-start.y)*.48);
    c1={x:start.x+lane,y:start.y+sign*bend};c2={x:end.x+lane,y:end.y-sign*bend};
  } else {
    const sign=dx>=0?1:-1;
    start={x:ac.x+sign*aw/2,y:ac.y}; end={x:bc.x-sign*bw/2,y:bc.y};
    const bend=Math.max(50,Math.abs(end.x-start.x)*.48);
    c1={x:start.x+sign*bend,y:start.y+lane};c2={x:end.x-sign*bend,y:end.y+lane};
  }
  if(explicitPort(edge.sourcePort)||explicitPort(edge.targetPort)){
    start=portPoint(a,sourcePort);end=portPoint(b,targetPort);
    const bend=Math.max(50,Math.min(260,Math.hypot(end.x-start.x,end.y-start.y)*.48));
    c1=offsetPoint(start,PORTS[sourcePort],bend+lane);c2=offsetPoint(end,PORTS[targetPort],bend+lane);
  }
  return {start,end,sourcePort,targetPort,d:cubicPath(start,c1,c2,end),curve:[start,c1,c2,end],label:cubicMiddle(start,c1,c2,end),bounds:pointBounds([start,c1,c2,end])};
}

function waypointCurves(points,sourcePort,targetPort){
  const direction=(a,b)=>{const length=Math.hypot(b.x-a.x,b.y-a.y)||1;return{x:(b.x-a.x)/length,y:(b.y-a.y)/length};};
  const tangents=points.map((point,i)=>i===0?PORTS[sourcePort]:i===points.length-1
    ?{x:-PORTS[targetPort].x,y:-PORTS[targetPort].y}:direction(points[i-1],points[i+1]));
  return points.slice(1).map((end,i)=>{
    const start=points[i],reach=Math.min(140,Math.hypot(end.x-start.x,end.y-start.y)/3);
    return [start,offsetPoint(start,tangents[i],reach),offsetPoint(end,tangents[i+1],-reach),end];
  });
}

function globalCurve(geometry,path) {
  if(geometry.curve)return geometry.curve;
  const {start,end,sourcePort,targetPort}=geometry;
  const length=path?.getTotalLength?.();
  if(!length)return waypointCurves([start,end],sourcePort,targetPort)[0];
  // Fit legacy multi-segment paths to one cubic, with both endpoints fixed.
  let aa=0,ab=0,bb=0,ax=0,ay=0,bx=0,by=0;
  for(let i=1;i<32;i++){
    const t=i/32,u=1-t,a=3*u*u*t,b=3*u*t*t,point=path.getPointAtLength(t*length);
    const x=point.x-u**3*start.x-t**3*end.x,y=point.y-u**3*start.y-t**3*end.y;
    aa+=a*a;ab+=a*b;bb+=b*b;ax+=a*x;ay+=a*y;bx+=b*x;by+=b*y;
  }
  const det=aa*bb-ab*ab;
  return [start,{x:(bb*ax-ab*bx)/det,y:(bb*ay-ab*by)/det},
    {x:(aa*bx-ab*ax)/det,y:(aa*by-ab*ay)/det},end];
}

function nearestCurveParameter(curve,point){
  let best=.5,distance=Infinity;
  for(let i=2;i<=38;i++){
    const t=i/40,p=splitCubic(curve,t)[0][3],next=Math.hypot(p.x-point.x,p.y-point.y);
    if(next<distance){distance=next;best=t;}
  }
  return best;
}

function dragCurveControls(curve,t,point) {
  const anchor=splitCubic(curve,t)[0][3],weight=3*t*(1-t);
  const delta={x:(point.x-anchor.x)/weight,y:(point.y-anchor.y)/weight};
  return [1,2].map(i=>{
    const control=curve[i],endpoint=curve[i===1?0:3];
    const offset=axis=>clamp(control[axis]+delta[axis]-endpoint[axis],-EDGE_BEND_LIMIT,EDGE_BEND_LIMIT);
    return {x:offset('x'),y:offset('y')};
  });
}

export function edgeGeometry(edge,nodes,index=0) {
  const base=automaticEdgeGeometry(edge,nodes,index);
  if(!base)return null;
  const {start,end,sourcePort,targetPort}=base;
  const center=mixPoint(start,end,.5),loop=edge.source===edge.target;
  if(edge.lineType==='straight'&&!loop){
    return {...base,d:`M ${start.x} ${start.y} L ${end.x} ${end.y}`,label:center,bounds:pointBounds([start,end])};
  }
  const bend=edge.bend?{x:center.x+edge.bend.x,y:center.y+edge.bend.y}:null;
  if(edge.lineType==='polyline'){
    const middle=bend||(loop?base.label:center);
    const points=edge.waypoints?.length?[start,...edge.waypoints.map(point=>({x:center.x+point.x,y:center.y+point.y})),end]:bend||loop?[start,middle,end]:PORTS[sourcePort].x
      ?[start,{x:middle.x,y:start.y},{x:middle.x,y:end.y},end]
      :[start,{x:start.x,y:middle.y},{x:end.x,y:middle.y},end];
    return {...base,d:points.map((p,i)=>`${i?'L':'M'} ${p.x} ${p.y}`).join(' '),label:middle,bounds:pointBounds(points)};
  }
  if(edge.curveControls&&edge.lineType!=='straight'){
    const [first,second]=edge.curveControls;
    const curve=[start,offsetPoint(start,first,1),offsetPoint(end,second,1),end];
    return {...base,d:cubicPath(...curve),curve,label:cubicMiddle(...curve),bounds:pointBounds(curve)};
  }
  if(edge.waypoints?.length&&edge.lineType!=='straight'){
    const points=edge.waypoints.map(point=>({x:center.x+point.x,y:center.y+point.y}));
    const curves=waypointCurves([start,...points,end],sourcePort,targetPort);
    const d=curves.map(([a,b,c,t],i)=>i?`C ${b.x} ${b.y} ${c.x} ${c.y} ${t.x} ${t.y}`:cubicPath(a,b,c,t)).join(' ');
    return {...base,curve:null,d,label:points[Math.floor(points.length/2)],bounds:pointBounds(curves.flat())};
  }
  if(!bend||edge.lineType==='straight')return base;
  const reach=(a,b)=>clamp(Math.hypot(b.x-a.x,b.y-a.y)*.35,12,160);
  const c1=offsetPoint(start,PORTS[sourcePort],reach(start,bend)),c2=offsetPoint(end,PORTS[targetPort],reach(end,bend));
  const length=Math.hypot(end.x-start.x,end.y-start.y);
  const tangent=length?{x:(end.x-start.x)/length,y:(end.y-start.y)/length}:{x:1,y:0};
  const before=offsetPoint(bend,tangent,-reach(start,bend)*.7),after=offsetPoint(bend,tangent,reach(end,bend)*.7);
  return {...base,curve:null,d:`${cubicPath(start,c1,before,bend)} C ${after.x} ${after.y} ${c2.x} ${c2.y} ${end.x} ${end.y}`,
    label:bend,bounds:pointBounds([start,c1,before,bend,after,c2,end])};
}

export class GraphCanvas {
  constructor(container,options={}) {
    this.container=container;this.options=options;this.graph={nodes:[],edges:[],groups:[]};this.selection=new Set();this.selectedEdge=null;
    this.view={x:70,y:100,zoom:.85};this.tool='select';this.space=false;this.gesture=null;this.connectFrom=null;this.peers=[];this.frame=0;this.editing=null;this.contextKey=null;
    this.svg=element('svg',{class:'graph-svg','data-tool':'select',tabindex:'0','aria-label':'关系编辑画布，双击空白处添加节点','data-testid':'graph-canvas'});
    this.defs=element('defs');
    for(const [id,color] of [['arrow','#87958f'],['arrow-selected','#258374']]){
      this.defs.append(element('marker',{id,viewBox:'0 0 10 10',refX:9,refY:5,markerWidth:6,markerHeight:6,orient:'auto-start-reverse',markerUnits:'strokeWidth'},[element('path',{d:'M 0 1 L 9 5 L 0 9 z',fill:color})]));
    }
    this.world=element('g',{class:'world'});this.groupLayer=element('g');this.edgeLayer=element('g');this.nodeLayer=element('g');this.endpointLayer=element('g',{class:'edge-handles'});this.cursorLayer=element('g',{class:'peer-cursors'});
    this.world.append(this.groupLayer,this.edgeLayer,this.nodeLayer,this.endpointLayer,this.cursorLayer);this.svg.append(this.defs,this.world);
    this.overlay=element('g');this.svg.append(this.overlay);container.prepend(this.svg);
    this.nodeElements=new Map();this.edgeElements=new Map();this.nodesById=new Map();this.edgesById=new Map();
    if(options.interactive!==false){
    this.resize=new ResizeObserver(()=>this.transform());this.resize.observe(container);
    this.svg.addEventListener('pointerdown',e=>this.down(e));this.svg.addEventListener('pointermove',e=>this.move(e));this.svg.addEventListener('pointerup',e=>this.up(e));this.svg.addEventListener('pointercancel',e=>this.cancel(e));
    this.svg.addEventListener('lostpointercapture',()=>{if(this.gesture)this.cancel();});
    this.svg.addEventListener('dblclick',e=>this.double(e));this.svg.addEventListener('wheel',e=>this.wheel(e),{passive:false});
    window.addEventListener('keydown',e=>{if(e.code==='Space'&&!this.typing(e.target)){this.space=true;this.svg.classList.add('panning');e.preventDefault();}});
    window.addEventListener('keyup',e=>{if(e.code==='Space'){this.space=false;this.svg.classList.remove('panning');}});
    window.addEventListener('blur',()=>{this.space=false;this.svg.classList.remove('panning');this.cancel();});
    }
    this.transform();
  }
  typing(target){return target?.closest?.('input,textarea,select,[contenteditable="true"]');}
  getPoint(event){const r=this.container.getBoundingClientRect();return {x:(event.clientX-r.left-this.view.x)/this.view.zoom,y:(event.clientY-r.top-this.view.y)/this.view.zoom};}
  getScreen(event){const r=this.container.getBoundingClientRect();return{x:event.clientX-r.left,y:event.clientY-r.top};}
  setTool(tool){
    this.finishEditing(true);this.tool=tool;this.cancel();this.svg.dataset.tool=tool;
    if(tool==='connect'&&this.selectedEdge)this.select([]);
    this.renderGroups();
  }
  setGraph(graph,contextKey=this.contextKey){
    if(contextKey!==this.contextKey){this.finishEditing(false);this.cancel();this.selection.clear();this.selectedEdge=null;}
    const edgeGesture=this.gesture;
    if(edgeGesture?.type==='node-resize'){
      const incoming=graph.nodes.find(node=>node.id===edgeGesture.id);
      if(!incoming||incoming.width!==edgeGesture.width||incoming.height!==edgeGesture.height)this.cancel();
    }
    if(['reconnect','route'].includes(edgeGesture?.type)&&
      JSON.stringify(graph.edges.find(edge=>edge.id===edgeGesture.edgeId))!==JSON.stringify(this.edgesById.get(edgeGesture.edgeId)))this.cancel();
    if(['group-resize','group-move'].includes(edgeGesture?.type)&&
      JSON.stringify(graph.groups.find(group=>group.id===edgeGesture.id))!==edgeGesture.groupSnapshot)this.cancel();
    if(this.gesture?.type==='group-move'){
      const members=new Map(graph.nodes.map(node=>[node.id,node]));
      if(Object.entries(edgeGesture.original).some(([id,point])=>members.get(id)?.x!==point.x||members.get(id)?.y!==point.y))this.cancel();
    }
    this.contextKey=contextKey;
    const active=['nodes','group-move'].includes(this.gesture?.type)?this.gesture:null;
    const positions=active?Object.fromEntries(this.graph.nodes.filter(n=>active.ids.includes(n.id)).map(n=>[n.id,{x:n.x,y:n.y}])):{};
    this.graph=structuredClone(graph);
    if(active)for(const n of this.graph.nodes)if(Object.hasOwn(positions,n.id)){
      const old=active.original[n.id],p=positions[n.id];
      if(active.type==='nodes'&&old){
        active.original[n.id]={x:n.x,y:n.y};n.x+=p.x-old.x;n.y+=p.y-old.y;
      }else Object.assign(n,p);
    }
    // Rebuild indexes for every snapshot; their values are the current mutable
    // canvas nodes, so dragging never leaves geometry pointing at old objects.
    this.nodesById=new Map(this.graph.nodes.map(n=>[n.id,n]));this.edgesById=new Map(this.graph.edges.map(e=>[e.id,e]));
    this.selection=new Set([...this.selection].filter(id=>this.nodesById.has(id)));
    if(this.selectedEdge&&!this.edgesById.has(this.selectedEdge))this.selectedEdge=null;
    this.refreshAccess();this.render();
  }
  select(ids=[],edge=null,notify=true){this.selection=new Set(ids);this.selectedEdge=edge;this.paintSelection();if(notify)this.options.onSelect?.([...this.selection],edge);}
  clear(){this.finishEditing(false);this.cancel();this.select([]);}
  paintSelection(){
    this.svg.setAttribute('data-edge-selected',!!this.selectedEdge);
    for(const [id,g] of this.nodeElements){g.classList.toggle('selected',this.selection.has(id));g.classList.toggle('connect-source',this.connectFrom?.id===id);g.classList.toggle('editing',this.editing?.id===id);const body=g.querySelector('.node-body');body?.setAttribute('stroke-width',this.selection.has(id)?Math.max(2.2,nodeAppearance(this.nodesById.get(id))?.strokeWidth??0):(nodeAppearance(this.nodesById.get(id))?.strokeWidth??1.15));}
    for(const [id,ref] of this.edgeElements){const active=this.selectedEdge===id;ref.g.classList.toggle('selected',active);ref.g.classList.toggle('reconnecting',this.gesture?.type==='reconnect'&&this.gesture.edgeId===id);const edge=this.edgesById.get(id);if(!edge)continue;ref.path.setAttribute('stroke',active?'#258374':edge.stroke||'#87958f');ref.path.setAttribute('stroke-width',active?2.5:edge.style==='thick'?3.3:edge.routing?1.3:1.65);if(edge.direction!=='none')ref.path.setAttribute('marker-end',`url(#${active?'arrow-selected':'arrow'})`);if(edge.direction==='both')ref.path.setAttribute('marker-start',`url(#${active?'arrow-selected':'arrow'})`);}
    this.renderEndpointHandles();
  }
  transform(){
    this.world.setAttribute('transform',`translate(${this.view.x} ${this.view.y}) scale(${this.view.zoom})`);
    this.container.style.backgroundSize=`${24*this.view.zoom}px ${24*this.view.zoom}px`;this.container.style.backgroundPosition=`${this.view.x}px ${this.view.y}px`;
    this.options.onView?.(this.view);this.renderMiniViewport();this.renderEndpointHandles();this.positionEditor();if(this.peers?.length)this.renderPeers();
  }
  zoom(factor,screen){const p=screen||{x:this.container.clientWidth/2,y:this.container.clientHeight/2};const z=clamp(this.view.zoom*factor,.15,2.5);const wx=(p.x-this.view.x)/this.view.zoom,wy=(p.y-this.view.y)/this.view.zoom;this.view={x:p.x-wx*z,y:p.y-wy*z,zoom:z};this.transform();}
  fit(){
    if(!this.graph.nodes.length&&!this.graph.groups.some(group=>group.frame)){this.view={x:this.container.clientWidth/2-90,y:this.container.clientHeight/2-36,zoom:1};this.transform();return;}
    const b=this.graph.edges.some(edge=>edge.bend||edge.waypoints?.length||edge.curveControls)||this.graph.groups.some(group=>group.frame)?graphExportBounds(this.graph):this.bounds();
    const w=this.container.clientWidth,h=this.container.clientHeight;
    const z=clamp(Math.min((w-100)/(b.w+40),(h-160)/(b.h+80)),.15,1.1);
    this.view={x:(w-b.w*z)/2-b.x*z,y:(h-b.h*z)/2-b.y*z-15,zoom:z};this.transform();
  }
  bounds(){if(!this.graph.nodes.length)return{x:0,y:0,w:400,h:250};const ns=this.graph.nodes;const x=Math.min(...ns.map(n=>n.x)),y=Math.min(...ns.map(n=>n.y));return{x:x-32,y:y-40,w:Math.max(...ns.map(n=>n.x+(n.width||180)))-x+64,h:Math.max(...ns.map(n=>n.y+(n.height||72)))-y+80};}
  focusNode(id,minZoom=0){const n=this.nodesById.get(id);if(!n)return;const c=center(n);this.view.zoom=Math.max(minZoom,this.view.zoom);this.view.x=this.container.clientWidth/2-c.x*this.view.zoom;this.view.y=this.container.clientHeight/2-c.y*this.view.zoom;this.select([id]);this.transform();}
  revealFrame(frame){
    const margin=30,width=this.container.clientWidth,height=this.container.clientHeight;
    const {x,y,zoom}=this.view;
    if(x+frame.x*zoom>=margin&&y+frame.y*zoom>=margin&&
      x+(frame.x+frame.width)*zoom<=width-margin&&y+(frame.y+frame.height)*zoom<=height-margin)return;
    const next=Math.min(zoom,clamp(Math.min((width-margin*2)/frame.width,(height-margin*2)/frame.height),.15,2.5));
    this.view={x:width/2-(frame.x+frame.width/2)*next,y:height/2-(frame.y+frame.height/2)*next,zoom:next};
    this.transform();
  }
  render(){
    this.groupLayer.replaceChildren();this.edgeLayer.replaceChildren();this.nodeLayer.replaceChildren();this.nodeElements.clear();this.edgeElements.clear();
    this.renderGroups();
    const parallel=new Map();
    for(const edge of this.graph.edges){const pair=[edge.source,edge.target].sort().join(':');const lane=parallel.get(pair)||0;parallel.set(pair,lane+1);const geom=edgeGeometry(edge,this.nodesById,lane);if(!geom)continue;
      const g=element('g',{'data-edge':edge.id,class:'edge',role:'button','aria-label':edge.label||'关系连线'});
      const hit=element('path',{d:geom.d,class:'edge-hit',fill:'none',stroke:'transparent','stroke-width':18});
      const path=element('path',{d:geom.d,fill:'none',stroke:edge.stroke||'#87958f','stroke-width':edge.style==='thick'?3.3:edge.routing?1.3:1.65,'stroke-linecap':'round',class:'edge-line'});
      if(edge.style==='dashed')path.setAttribute('stroke-dasharray','7 6');if(edge.direction!=='none')path.setAttribute('marker-end','url(#arrow)');if(edge.direction==='both')path.setAttribute('marker-start','url(#arrow)');
      g.append(hit,path);let label=null;
      if(edge.label){label=element('g',{transform:`translate(${geom.label.x} ${geom.label.y})`,class:'edge-label'});const length=Math.min(300,[...edge.label].reduce((v,c)=>v+(c.charCodeAt(0)>255?12:7),0)+20);label.append(element('rect',{x:-length/2,y:-12,width:length,height:24,rx:6,fill:'#f7f8f4',stroke:'#e2e6de','stroke-width':.7}),textEl(edge.label,{x:0,y:4,'text-anchor':'middle','font-size':EDGE_FONT,fill:'#73817a','font-family':'Arial, Microsoft YaHei, Noto Sans SC, Apple Color Emoji, Segoe UI Emoji, Noto Color Emoji, sans-serif'}));g.append(label);}
      this.edgeLayer.append(g);this.edgeElements.set(edge.id,{g,path,hit,label,lane,geometry:geom});
    }
    this.updateOccupiedPorts();
    for(const node of this.graph.nodes)this.renderNode(node);
    this.reconcileEditor();this.paintSelection();this.renderPeers();this.renderGhost();this.renderMini();
    this.container.classList.toggle('is-empty',!this.graph.nodes.length&&!this.graph.groups.some(group=>group.frame));
  }
  renderGroups(){
    this.groupLayer.replaceChildren();
    for(const group of this.graph.groups||[]){
      const drag=this.gesture;
      const moving=drag?.type==='group-move'&&drag.groupFrames.get(group.id);
      const frame=moving?{...moving,x:moving.x+drag.frame.x-drag.base.x,y:moving.y+drag.frame.y-drag.base.y}:
        drag?.type==='group-resize'&&drag.id===group.id?drag.frame:drag?.type==='nodes'?drag.groupFrames?.get(group.id):null;
      const geometry=groupGeometry(frame?{...group,frame}:group,this.nodesById);
      if(!geometry)continue;
      const {x,y,w,h}=geometry;
      const p=PALETTE[group.color]||PALETTE.slate;
      const elementGroup=element('g',{'data-group':group.id,style:`--graph-group-tint:${p.stroke}`},[element('rect',{'data-group-grab':'body',x,y,width:w,height:h,rx:17,fill:p.fill,'fill-opacity':.32,stroke:p.stroke,'stroke-opacity':.4,'stroke-dasharray':'5 5'}),textEl(group.label,{'data-group-grab':'title',x:x+15,y:y+25,'font-size':GROUP_FONT,'font-weight':600,'font-family':'Inter, PingFang SC, Microsoft YaHei, Noto Sans SC, Apple Color Emoji, Segoe UI Emoji, Noto Color Emoji, sans-serif',fill:p.text})]);
      if(group.collection){
        const title=elementGroup.children[1];
        title.setAttribute('data-collection-toggle',group.id);
        title.setAttribute('tabindex','0');title.setAttribute('role','button');
        title.setAttribute('aria-label',group.label+'，双击收起 Collection');
        title.textContent='− '+group.label;
        title.addEventListener('keydown',event=>{
          if(event.key!=='Enter'||event.defaultPrevented)return;
          event.preventDefault();event.stopPropagation();this.options.onToggleCollection?.(group.id);
        });
      }
      if(this.options.onGroupResize&&this.tool==='select'&&!this.options.readOnly?.()){
        const handle=(direction,x1,y1,x2,y2)=>element('line',{'data-group-resize':direction,x1,y1,x2,y2,stroke:'transparent','stroke-width':15,'vector-effect':'non-scaling-stroke','stroke-linecap':'round','pointer-events':'stroke'});
        elementGroup.append(handle('n',x+10,y,x+w-10,y),handle('s',x+10,y+h,x+w-10,y+h),handle('w',x,y+10,x,y+h-10),handle('e',x+w,y+10,x+w,y+h-10));
        for(const [dir,cx,cy] of [['nw',x,y],['ne',x+w,y],['sw',x,y+h],['se',x+w,y+h]])elementGroup.append(handle(dir,cx-1,cy,cx+1,cy));
      }
      if(this.options.onGroupMove&&!this.options.readOnly?.()&&this.tool==='select'){
        elementGroup.insertBefore(element('rect',{'data-group-grab':'header',...(group.collection?{'data-collection-toggle':group.id}:{}),x:x+9,y:y+8,width:w-18,height:25,fill:'transparent'}),elementGroup.children[1]);
      }
      this.groupLayer.append(elementGroup);
    }
  }
  resizeGroup(gesture,point){
    const {base,direction,pos}=gesture,dx=Math.round(point.x-pos.x),dy=Math.round(point.y-pos.y);
    const right=base.x+base.width,bottom=base.y+base.height;
    const x=direction.includes('w')?clamp(base.x+dx,Math.max(-GROUP_FRAME_LIMIT,right-GROUP_FRAME_LIMIT),right-48):base.x;
    const y=direction.includes('n')?clamp(base.y+dy,Math.max(-GROUP_FRAME_LIMIT,bottom-GROUP_FRAME_LIMIT),bottom-40):base.y;
    const width=direction.includes('e')?clamp(base.width+dx,48,GROUP_FRAME_LIMIT):right-x;
    const height=direction.includes('s')?clamp(base.height+dy,40,GROUP_FRAME_LIMIT):bottom-y;
    gesture.frame={x,y,width,height};this.renderGroups();
  }
  moveGroup(gesture,point,screen){
    const {base,pos,original}=gesture;
    gesture.moved=Math.hypot(screen.x-gesture.screen.x,screen.y-gesture.screen.y)>3;
    const members=Object.values(original);
    const delta=axis=>{
      if(!gesture.moved)return 0;
      const minimum=Math.max(-GROUP_FRAME_LIMIT-base[axis],...members.map(member=>-100000-member[axis]));
      const maximum=Math.min(GROUP_FRAME_LIMIT-base[axis],...members.map(member=>100000-member[axis]));
      return clamp(Math.round(point[axis]-pos[axis]),minimum,maximum);
    };
    const dx=delta('x'),dy=delta('y');
    if(gesture.frame.x===base.x+dx&&gesture.frame.y===base.y+dy)return false;
    gesture.frame={...base,x:base.x+dx,y:base.y+dy};
    for(const [id,member] of Object.entries(original))Object.assign(this.nodesById.get(id),{x:member.x+dx,y:member.y+dy});
    return true;
  }
  renderNode(n){
    const b=box(n),appearance=nodeAppearance(n),p=appearance||PALETTE[n.color]||PALETTE.mint;
    const g=element('g',{'data-node':n.id,...(n.note?{'data-note-style':n.note.style}:{}),transform:`translate(${n.x} ${n.y})`,class:`node${appearance?' node-mindmap':''}`,tabindex:0,role:'button','aria-label':n.label});
    const attr={class:'node-body',fill:appearance?.kind==='underline'&&!n.note?'none':p.fill,stroke:p.stroke,'stroke-width':appearance?.strokeWidth??1.15};
    if(appearance?.strokeStyle==='dashed')attr['stroke-dasharray']='7 4';
    if(appearance?.strokeStyle==='dotted')Object.assign(attr,{'stroke-dasharray':'1 4','stroke-linecap':'round'});
    if(appearance?.kind==='underline'&&!n.note){
      g.append(element('rect',{x:0,y:0,width:b.w,height:b.h,fill:'transparent',class:'node-hit'}));
    }
    g.append(nodeBody(n,b,appearance,attr));
    const labelLayout=nodeLabelLayout(n),shown=labelLayout.lines;
    const text=textEl('',{x:labelLayout.x,y:labelLayout.y,'text-anchor':labelLayout.anchor,'font-family':GRAPH_FONTS[appearance?.fontFamily]||GRAPH_FONTS.sans,
      'font-style':appearance?.fontStyle||'normal','text-decoration':appearance?.textDecoration||'none','font-weight':appearance?.fontWeight??550,'font-size':labelLayout.size,fill:p.text,class:'node-label'});
    shown.forEach((line,i)=>{const span=element('tspan',{x:labelLayout.x,dy:i===0?0:labelLayout.lineHeight});span.textContent=line;text.append(span);});g.append(text);
    if(appearance?.marker)g.append(nodeMarker(b,appearance));
    const route=n.nameRouter;
    const collection=n.collectionId;
    if(route||collection){
      if(route){
        g.dataset.nameRouter=route.kind;
        g.append(textEl('↔',{x:Math.max(13,b.w-8),y:15,'text-anchor':'end','font-size':13,fill:p.text,class:'name-router-mark','pointer-events':'none'}));
      }else{
        g.dataset.collection=collection;
        g.dataset.collectionOpen='false';
        g.append(textEl('+',{x:b.w-10,y:17,'text-anchor':'end','font-size':15,fill:p.text,'pointer-events':'none'}));
      }
      g.setAttribute('aria-label',n.label+(route?'，双击跳转':'，双击展开 Collection'));
      g.addEventListener('keydown',event=>{
        if(event.key!=='Enter'||event.defaultPrevented)return;
        event.preventDefault();event.stopPropagation();
        if(route)this.options.onFollowRouter?.(n.id);else this.options.onToggleCollection?.(collection);
      });
    }
    const title=element('title');
    title.textContent=(n.collectionLabel||n.label)+(route?' · 双击跳转':collection?' · 双击展开 Collection':'');
    g.append(title);
    if(!collection&&!n.note)for(const [port,normal] of Object.entries(PORTS)){
      const pin=portPoint(n,port),x=pin.x-n.x,y=pin.y-n.y;
      g.append(element('circle',{cx:x,cy:y,r:5.5,class:'port','data-port':port,fill:'#fff',stroke:'#258374','stroke-width':1.7}));
      if(!this.options.onAddConnected)continue;
      const label=`在${{top:'上方',right:'右侧',bottom:'下方',left:'左侧'}[port]}添加相连节点`;
      const plus=element('g',{'data-node-add-side':port,'data-port-filled':this.occupiedPorts.get(n.id)?.has(port)||false,class:'node-add-side',transform:`translate(${x+16*normal.x} ${y+16*normal.y})`,role:'button','aria-label':label,tabindex:0},[
        element('rect',normal.x?{x:normal.x>0?-10:0,y:-6,width:10,height:12,fill:'transparent'}:
          {x:-6,y:normal.y>0?-10:0,width:12,height:10,fill:'transparent'}),
        element('circle',{r:8,fill:'#fff',stroke:'#258374','stroke-width':1.3}),
        element('path',{d:'M -3.5 0 H 3.5 M 0 -3.5 V 3.5',stroke:'#258374','stroke-width':1.45,'pointer-events':'none'}),
      ]);
      const tooltip=element('title');tooltip.textContent=label;plus.append(tooltip);
      plus.addEventListener('keydown',event=>{
        if(!['Enter',' '].includes(event.key)||this.options.readOnly?.()||this.occupiedPorts.get(n.id)?.has(port))return;
        event.preventDefault();event.stopPropagation();this.options.onAddConnected(n.id,port);
      });
      g.append(plus);
    }
    if(!collection&&this.options.onNodeResize){
      const resize=element('g',{'data-node-resize':'',class:'node-resize',transform:`translate(${b.w} ${b.h})`,'aria-label':'拖动调整节点大小'},[
        element('rect',{x:-10,y:-10,width:20,height:20,fill:'transparent'}),
        element('rect',{x:-3.5,y:-3.5,width:7,height:7,rx:1.5,fill:'#fff',stroke:'#258374','stroke-width':1.5,'pointer-events':'none'}),
      ]);
      g.append(resize);
    }
    this.nodeLayer.append(g);this.nodeElements.set(n.id,g);
    return g;
  }
  redrawPositions(){
    for(const n of this.graph.nodes)this.nodeElements.get(n.id)?.setAttribute('transform',`translate(${n.x} ${n.y})`);
    for(const e of this.graph.edges)this.redrawEdge(e);
    this.updateOccupiedPorts();
    this.renderGroups();this.renderMini();this.renderEndpointHandles();this.positionEditor();
  }
  updateOccupiedPorts(){
    if(!this.options.onAddConnected)return;
    const ports=new Map();
    for(const edge of this.graph.edges){
      const geometry=this.edgeElements.get(edge.id)?.geometry;
      if(!geometry)continue;
      for(const [id,port] of [[edge.source,geometry.sourcePort],[edge.target,geometry.targetPort]]){
        if(!ports.has(id))ports.set(id,new Set());
        ports.get(id).add(port);
      }
    }
    for(const id of new Set([...(this.occupiedPorts?.keys()||[]),...ports.keys()])){
      if([...Object.keys(PORTS)].every(port=>Boolean(this.occupiedPorts?.get(id)?.has(port))===Boolean(ports.get(id)?.has(port))))continue;
      for(const control of this.nodeElements.get(id)?.querySelectorAll('[data-node-add-side]')||[]){
        control.setAttribute('data-port-filled',ports.get(id)?.has(control.getAttribute('data-node-add-side'))||false);
      }
    }
    this.occupiedPorts=ports;
  }
  redrawEdge(edge){
    const ref=this.edgeElements.get(edge.id);if(!ref)return;
    const patch=this.gesture?.type==='route'&&this.gesture.edgeId===edge.id?this.gesture.patch:null;
    const geometry=edgeGeometry(patch?{...edge,...patch}:edge,this.nodesById,ref.lane);if(!geometry)return;
    ref.geometry=geometry;
    ref.path.setAttribute('d',geometry.d);ref.hit.setAttribute('d',geometry.d);
    ref.label?.setAttribute('transform',`translate(${geometry.label.x} ${geometry.label.y})`);
  }
  refreshAccess(){
    const readOnly=!!this.options.readOnly?.(),changed=this.svg.getAttribute('data-readonly')!==String(readOnly);this.svg.setAttribute('data-readonly',readOnly);
    if(changed&&this.options.onGroupResize)this.renderGroups();
    if(readOnly){this.finishEditing(false);if(this.connectFrom||(this.gesture&&!['pan','box'].includes(this.gesture.type)))this.cancel();}
    if(this.connectFrom&&!this.nodesById.has(this.connectFrom.id))this.cancel();
    if(this.gesture?.type==='reconnect'&&!this.edgesById.has(this.gesture.edgeId))this.cancel();
    this.renderEndpointHandles();
  }
  renderEndpointHandles(){
    this.endpointLayer.replaceChildren();if(!this.selectedEdge||this.tool!=='select'||this.options.readOnly?.())return;
    const edge=this.edgesById.get(this.selectedEdge);if(!edge||edge.collectionBoundary)return;
    const patch=this.gesture?.type==='route'&&this.gesture.edgeId===edge.id?this.gesture.patch:null;
    const geometry=edgeGeometry(patch?{...edge,...patch}:edge,this.nodesById,this.edgeElements.get(edge.id)?.lane||0);if(!geometry)return;
    const reconnect=this.gesture?.type==='reconnect'&&this.gesture.edgeId===edge.id?this.gesture:null;
    const coincident=geometry.start.x===geometry.end.x&&geometry.start.y===geometry.end.y;
    for(const endpoint of ['source','target']){
      const anchor=endpoint==='source'?geometry.start:geometry.end;
      const point=reconnect?.endpoint===endpoint&&this.ghostPoint?this.ghostPoint:coincident?{x:anchor.x+(endpoint==='source'?-10:10)/this.view.zoom,y:anchor.y}:anchor;
      const label=endpoint==='source'?'拖动起点，选择节点或连接点':'拖动终点，选择节点或连接点';
      const g=element('g',{'data-edge':edge.id,'data-endpoint':endpoint,'data-node':edge[endpoint],'data-port':geometry[`${endpoint}Port`],class:'edge-endpoint',role:'button','aria-label':label,'pointer-events':reconnect?.endpoint===endpoint?'none':'all'});
      if(coincident&&!reconnect)g.append(element('line',{x1:anchor.x,y1:anchor.y,x2:point.x,y2:point.y,stroke:'#258374','stroke-width':1/this.view.zoom,'pointer-events':'none'}));
      g.append(element('circle',{cx:point.x,cy:point.y,r:16/this.view.zoom,fill:'transparent'}),element('circle',{cx:point.x,cy:point.y,r:6/this.view.zoom,fill:endpoint==='source'?'#258374':'#fff',stroke:'#258374','stroke-width':1.8/this.view.zoom}));
      const title=element('title');title.textContent=label;g.append(title);this.endpointLayer.append(g);
    }
    if(this.options.onRoute&&!reconnect&&edge.lineType==='polyline'){
      const {x,y}=geometry.label,zoom=this.view.zoom;
      if([geometry.start,geometry.end].some(p=>Math.hypot(p.x-x,p.y-y)*zoom<14))return;
      const title=element('title');title.textContent='拖动调整连线走向';
      this.endpointLayer.append(element('g',{'data-edge':edge.id,class:'edge-bend','aria-label':title.textContent,'pointer-events':'all'},[
        element('circle',{cx:x,cy:y,r:10/zoom,fill:'transparent'}),
        element('rect',{x:x-4/zoom,y:y-4/zoom,width:8/zoom,height:8/zoom,rx:1/zoom,fill:'#fff',stroke:'#258374','stroke-width':1.5/zoom,transform:`rotate(45 ${x} ${y})`}),title,
      ]));
    }
  }
  editNode(id){
    if(this.options.readOnly?.())return;
    const node=this.nodesById.get(id);if(!node)return;
    if(this.editing?.id===id){this.editing.input.focus({preventScroll:true});return;}
    this.finishEditing(true);this.cancel();this.select([id]);this.space=false;this.svg.classList.remove('panning');
    const input=document.createElement('textarea');input.className='node-inline-editor';input.value=node.label;input.maxLength=2048;input.spellcheck=false;
    input.setAttribute('aria-label','编辑节点文字');input.setAttribute('title','Enter 保存 · Shift+Enter 换行 · Esc 取消');
    this.editing={id,input,original:node.label,contextKey:this.contextKey};
    this.options.onLabelEditor?.(input,node,'node:update');
    input.addEventListener('keydown',event=>{
      event.stopPropagation();if(event.isComposing||event.keyCode===229)return;
      if(event.key==='Escape'){event.preventDefault();this.finishEditing(false,true);this.svg.focus({preventScroll:true});}
      else if(event.key==='Enter'&&!event.shiftKey){event.preventDefault();this.finishEditing(true);this.svg.focus({preventScroll:true});}
    });
    input.addEventListener('blur',()=>{if(this.editing?.input===input)this.finishEditing(true);});
    this.container.append(input);this.positionEditor();this.paintSelection();input.focus({preventScroll:true});input.select();
  }
  positionEditor(){
    const edit=this.editing;if(!edit)return;const node=this.nodesById.get(edit.id);if(!node)return;
    const zoom=this.view.zoom,appearance=nodeAppearance(node),colors=appearance||PALETTE[node.color]||PALETTE.mint;
    Object.assign(edit.input.style,{left:`${this.view.x+node.x*zoom}px`,top:`${this.view.y+node.y*zoom}px`,width:`${(node.width||180)*zoom}px`,height:`${(node.height||72)*zoom}px`,
      fontSize:`${Math.max(10,(appearance?.fontSize||NODE_FONT)*zoom)}px`,fontWeight:appearance?.fontWeight??550,
      fontFamily:GRAPH_FONTS[appearance?.fontFamily]||GRAPH_FONTS.sans,fontStyle:appearance?.fontStyle||'normal',
      textDecoration:appearance?.textDecoration||'none',textAlign:{start:'left',end:'right'}[appearance?.textAlign]||(node.note?'left':'center'),
      background:colors.fill==='none'?'var(--paper,#fffefb)':colors.fill,color:colors.text,
      padding:`${Math.max(3,8*zoom)}px ${Math.max(4,10*zoom)}px`});
  }
  reconcileEditor(){
    const edit=this.editing;if(!edit)return;const node=this.nodesById.get(edit.id);
    if(!node||this.options.readOnly?.()||edit.contextKey!==this.contextKey){this.finishEditing(false);return;}
    if(edit.input.sharedGraph)edit.input.sharedGraph.sync();
    else if(edit.input.value===edit.original&&node.label!==edit.original){edit.original=node.label;edit.input.value=node.label;}
    this.positionEditor();
  }
  finishEditing(save=true,cancel=false){
    const edit=this.editing;if(!edit)return;this.editing=null;
    const node=this.nodesById.get(edit.id),value=edit.input.value;
    edit.input.sharedGraph?.finish(save,cancel);
    edit.input.remove();this.nodeElements.get(edit.id)?.classList.remove('editing');
    if(!edit.input.sharedGraph&&save&&!this.options.readOnly?.()&&edit.contextKey===this.contextKey&&node&&value!==node.label)this.options.onRename?.(edit.id,value);
  }
  withAttachedNotes(ids,groupIds=[]){
    const targets=new Set(ids),groups=new Set(groupIds);
    for(const node of this.graph.nodes){
      const anchor=node.note?.anchor;
      if(anchor&&(anchor.kind==='node'?targets:groups).has(anchor.id))targets.add(node.id);
    }
    return [...targets];
  }
  resizeNode(gesture,pos){
    const node=this.nodesById.get(gesture.id);
    if(!node)return;
    const width=clamp(Math.round(gesture.width+pos.x-gesture.pos.x),16,4096);
    const height=clamp(Math.round(gesture.height+pos.y-gesture.pos.y),16,4096);
    if(width===node.width&&height===node.height)return;
    Object.assign(node,{width,height});
    const previous=this.nodeElements.get(node.id),next=previous&&this.renderNode(node);
    if(next){this.nodeLayer.insertBefore(next,previous);previous.remove();}
    this.paintSelection();this.redrawPositions();
  }
  down(e){
    if(e.button!==0&&e.button!==1)return;
    this.finishEditing(true);this.svg.focus({preventScroll:true});const pos=this.getPoint(e),screen=this.getScreen(e),nEl=e.target.closest('[data-node]'),ed=e.target.closest('[data-edge]'),port=e.target.closest('[data-port]'),endpoint=e.target.closest('[data-endpoint]');
    this.svg.setPointerCapture(e.pointerId);
    if(this.space||this.tool==='hand'||e.button===1){this.gesture={type:'pan',screen,view:{...this.view}};this.svg.classList.add('panning');e.preventDefault();return;}
    const node=this.nodesById.get(nEl?.dataset.node);
    if(node?.collectionId){
      if(this.connectFrom)this.cancel();
      if(e.shiftKey){
        const ids=new Set(this.selection);
        if(ids.has(node.id))ids.delete(node.id);else ids.add(node.id);
        this.select([...ids]);
      }else if(!this.selection.has(node.id))this.select([node.id]);
      if(!this.options.readOnly?.()&&this.tool==='select'&&!e.shiftKey){
        const ids=[...this.selection];
        const original=Object.fromEntries(ids.map(id=>{const {x,y}=this.nodesById.get(id);return [id,{x,y}];}));
        this.gesture={type:'nodes',collection:true,ids,pos,screen,original};
      }
      e.preventDefault();return;
    }
    if(this.options.readOnly?.()){
      this.refreshAccess();
      if(ed)this.select([],ed.dataset.edge);
      else if(node)this.select([node.id]);
      else{this.gesture={type:'pan',screen,view:{...this.view}};this.svg.classList.add('panning');}
      e.preventDefault();return;
    }
    const nodeResize=e.target.closest('[data-node-resize]'),sideAdd=e.target.closest('[data-node-add-side]');
    if(node&&this.tool==='select'&&nodeResize&&this.options.onNodeResize){
      this.gesture={type:'node-resize',id:node.id,width:node.width,height:node.height,pos,screen};
      e.preventDefault();return;
    }
    if(node&&this.tool==='select'&&sideAdd&&this.options.onAddConnected){
      this.gesture={type:'node-side-add',id:node.id,side:sideAdd.dataset.nodeAddSide,screen};
      e.preventDefault();return;
    }
    const resize=e.target.closest('[data-group-resize]');
    if(resize&&this.options.onGroupResize){
      const group=this.graph.groups.find(item=>item.id===resize.closest('[data-group]').dataset.group),frame=group&&groupFrame(group,this.nodesById);
      if(frame){this.select([]);this.gesture={type:'group-resize',id:group.id,groupSnapshot:JSON.stringify(group),direction:resize.dataset.groupResize,pos,base:frame,frame};}
      e.preventDefault();return;
    }
    if(endpoint){
      const edge=this.edgesById.get(endpoint.dataset.edge),geometry=edge&&edgeGeometry(edge,this.nodesById,this.edgeElements.get(edge.id)?.lane||0);
      if(geometry){const end=endpoint.dataset.endpoint,opposite=end==='source'?'target':'source';this.connectFrom=null;this.ghostPoint=pos;this.gesture={type:'reconnect',edgeId:edge.id,endpoint:end,fixedId:edge[opposite],fixedPort:geometry[`${opposite}Port`],screen};this.select([],edge.id);this.renderGhost();}
      e.preventDefault();return;
    }
    if(node){const id=node.id;
      if(this.connectFrom&&!node.note){this.completeConnection({id,port:explicitPort(port?.dataset.port)?port.dataset.port:nearestPort(node,pos)});e.preventDefault();return;}
      if(!node.note&&((port&&!this.selectedEdge)||this.tool==='connect')){this.connectFrom={id,port:explicitPort(port?.dataset.port)?port.dataset.port:nearestPort(node,pos)};this.gesture={type:'connect',screen};this.ghostPoint=pos;this.select([id]);this.renderGhost();e.preventDefault();return;}
      if(e.shiftKey){if(this.selection.has(id))this.selection.delete(id);else this.selection.add(id);this.select([...this.selection]);}else if(!this.selection.has(id))this.select([id]);
      const ids=this.withAttachedNotes(this.selection),groupFrames=new Map(this.graph.groups.map(group=>[group.id,groupFrame(group,this.nodesById)]));
      this.gesture={type:'nodes',ids,pos,screen,groupFrames,original:Object.fromEntries(this.graph.nodes.filter(n=>ids.includes(n.id)).map(n=>[n.id,{x:n.x,y:n.y}]))};
    }else if(ed){
      this.select([],ed.dataset.edge);
      if(this.options.onRoute&&this.tool==='select'){
        const edge=this.edgesById.get(ed.dataset.edge);
        const geometry=edge&&!edge.collectionBoundary&&edgeGeometry(edge,this.nodesById,this.edgeElements.get(edge.id)?.lane||0);
        if(geometry){
          const curve=['polyline','straight'].includes(edge.lineType)?null:globalCurve(geometry,this.edgeElements.get(edge.id)?.path);
          this.gesture={type:'route',edgeId:edge.id,screen,curve,t:curve&&nearestCurveParameter(curve,pos),patch:null};
        }
      }
    }
    else if(this.tool==='select'&&!e.shiftKey&&this.options.onGroupMove&&e.target.closest('[data-group-grab]')){
      const group=this.graph.groups.find(item=>item.id===e.target.closest('[data-group]').dataset.group);
      const base=group&&groupFrame(group,this.nodesById);
      if(base){
        const branch=this.options.onGroupMembers?.(group.id)||{groups:[group.id],nodes:group.nodeIds};
        const frames=new Map(),members=new Set(branch.nodes),groups=new Set(branch.groups);
        for(const item of this.graph.groups)if(groups.has(item.id)&&(!e.altKey||item.id===group.id)){
          const frame=groupFrame(item,this.nodesById);
          if(frame)frames.set(item.id,frame);
        }
        const ids=e.altKey?[]:this.graph.nodes.filter(node=>members.has(node.id)||groups.has(node.collectionId)).map(node=>node.id);
        const original=Object.fromEntries(ids.map(id=>{const {x,y}=this.nodesById.get(id);return [id,{x,y}];}));
        this.select(ids.filter(id=>!this.nodesById.get(id).collectionId));
        this.gesture={type:'group-move',id:group.id,ids,groupFrames:frames,frameOnly:e.altKey,groupSnapshot:JSON.stringify(group),base,frame:base,original,pos,screen};
      }
    }
    else if(this.tool==='node'){this.options.onAdd?.(pos);}
    else if(this.connectFrom){this.connectFrom=null;this.renderGhost();this.paintSelection();}
    else{if(!e.shiftKey)this.select([]);this.gesture={type:'box',screen,base:new Set(this.selection)};this.selectionRect=element('rect',{x:screen.x,y:screen.y,width:0,height:0,fill:'#25837415',stroke:'#258374','stroke-width':1,rx:2});this.overlay.append(this.selectionRect);}
    e.preventDefault();
  }
  move(e){
    const pos=this.getPoint(e);this.options.onCursor?.(pos);
    if(this.options.readOnly?.()&&(this.connectFrom||this.gesture&&!['pan','box'].includes(this.gesture.type))){this.refreshAccess();return;}
    if(this.connectFrom||this.gesture?.type==='reconnect'){this.ghostPoint=pos;this.renderGhost();}
    const g=this.gesture;if(!g)return;const screen=this.getScreen(e);
    if(g.type==='pan'){this.view.x=g.view.x+screen.x-g.screen.x;this.view.y=g.view.y+screen.y-g.screen.y;this.transform();}
    else if(g.type==='nodes'){
      moveNodeGesture(this.graph.nodes,g,pos,screen);
      if(!this.frame)this.frame=requestAnimationFrame(()=>{this.frame=0;this.redrawPositions();});
    } else if(g.type==='group-resize'){
      this.resizeGroup(g,pos);
    } else if(g.type==='node-resize'){
      this.resizeNode(g,pos);
    } else if(g.type==='group-move'){
      if(this.moveGroup(g,pos,screen)&&!this.frame)this.frame=requestAnimationFrame(()=>{this.frame=0;this.redrawPositions();});
    } else if(g.type==='route'){
      this.routeEdge(g,pos,screen);
    } else if(g.type==='box'){
      const x=Math.min(g.screen.x,screen.x),y=Math.min(g.screen.y,screen.y),w=Math.abs(screen.x-g.screen.x),h=Math.abs(screen.y-g.screen.y);
      for(const [key,value]of Object.entries({x,y,width:w,height:h}))this.selectionRect?.setAttribute(key,value);
      const world={x:(x-this.view.x)/this.view.zoom,y:(y-this.view.y)/this.view.zoom,w:w/this.view.zoom,h:h/this.view.zoom};
      const ids=this.graph.nodes.filter(n=>majorityInside(n,world)).map(n=>n.id);this.select([...new Set([...g.base,...ids])]);
    }
  }
  routeEdge(gesture,pos,screen){
    const edge=this.edgesById.get(gesture.edgeId);if(!edge)return;
    if(Math.hypot(screen.x-gesture.screen.x,screen.y-gesture.screen.y)>4){
      const geometry=edgeGeometry(edge,this.nodesById,this.edgeElements.get(edge.id)?.lane||0);
      if(geometry){
        const center=mixPoint(geometry.start,geometry.end,.5);
        const offset=axis=>clamp(Math.round(pos[axis]-center[axis]),-EDGE_BEND_LIMIT,EDGE_BEND_LIMIT);
        const point={x:offset('x'),y:offset('y')};
        if(gesture.curve){
          const [,first,second]=gesture.curve,[start,end]=[gesture.curve[0],gesture.curve[3]];
          const current=[geometry.start,{x:first.x+geometry.start.x-start.x,y:first.y+geometry.start.y-start.y},
            {x:second.x+geometry.end.x-end.x,y:second.y+geometry.end.y-end.y},geometry.end];
          gesture.patch={curveControls:dragCurveControls(current,gesture.t,pos),waypoints:[],bend:null};
        }else gesture.patch={bend:point,waypoints:[],curveControls:null,...(edge.lineType==='straight'?{lineType:'polyline'}:{})};
      }
    }else gesture.patch=null;
    this.svg.toggleAttribute('data-routing',!!gesture.patch);
    this.redrawEdge(edge);this.renderEndpointHandles();
  }
  up(e){
    if(this.options.readOnly?.()&&(this.connectFrom||this.gesture&&!['pan','box'].includes(this.gesture.type)))this.cancel();
    const g=this.gesture;
    if(g?.type==='nodes'){
      // Release coordinates can be newer than the last pointermove. Finish the
      // real gesture synchronously before its one durable onMove operation.
      const changed=moveNodeGesture(this.graph.nodes,g,this.getPoint(e),this.getScreen(e),true),pending=!!this.frame;
      if(this.frame){cancelAnimationFrame(this.frame);this.frame=0;}
      if(changed||pending)this.redrawPositions();
    }
    if(g?.type==='route')this.routeEdge(g,this.getPoint(e),this.getScreen(e));
    if(g?.type==='group-resize')this.resizeGroup(g,this.getPoint(e));
    if(g?.type==='node-resize')this.resizeNode(g,this.getPoint(e));
    if(g?.type==='group-move'){
      const changed=this.moveGroup(g,this.getPoint(e),this.getScreen(e)),pending=!!this.frame;
      if(this.frame){cancelAnimationFrame(this.frame);this.frame=0;}
      if(changed||pending)this.redrawPositions();
    }
    this.gesture=null;this.svg.classList.remove('panning');this.options.onCursor?.(this.getPoint(e));
    if(this.svg.hasPointerCapture(e.pointerId))this.svg.releasePointerCapture(e.pointerId);
    if(g?.type==='node-resize'){
      const node=this.nodesById.get(g.id);
      if(node&&(g.width!==node.width||g.height!==node.height))this.options.onNodeResize(g.id,node.width,node.height);
    }
    if(g?.type==='node-side-add'){
      const screen=this.getScreen(e);
      if(this.nodesById.has(g.id)&&Math.hypot(screen.x-g.screen.x,screen.y-g.screen.y)<5)this.options.onAddConnected(g.id,g.side);
    }
    if(g?.type==='nodes'&&g.moved){const positions=this.graph.nodes.filter(n=>g.ids.includes(n.id)).map(n=>({id:n.id,x:Math.round(n.x),y:Math.round(n.y)}));this.options.onMove?.(positions);}
    if(g?.type==='group-move'&&(g.base.x!==g.frame.x||g.base.y!==g.frame.y)){
      this.options.onGroupMove(g.id,{x:g.frame.x-g.base.x,y:g.frame.y-g.base.y},{frameOnly:g.frameOnly});
    }
    if(g?.type==='group-resize'&&JSON.stringify(g.base)!==JSON.stringify(g.frame)){
      this.renderGroups();this.options.onGroupResize(g.id,g.frame);
    }
    if(g?.type==='route'){
      this.svg.removeAttribute('data-routing');
      const edge=this.edgesById.get(g.edgeId);if(edge)this.redrawEdge(edge);
      this.renderEndpointHandles();
      if(g.patch)this.options.onRoute(g.edgeId,g.patch);
    }
    if(g?.type==='connect'){
      const screen=this.getScreen(e),distance=Math.hypot(screen.x-g.screen.x,screen.y-g.screen.y);
      if(distance>4){const target=this.connectionTarget(e);if(target)this.completeConnection(target);else this.connectFrom=null;}
      this.renderGhost();this.paintSelection();
    }
    if(g?.type==='reconnect'){
      const screen=this.getScreen(e),moved=Math.hypot(screen.x-g.screen.x,screen.y-g.screen.y)>4;
      const target=moved?this.connectionTarget(e):null;this.ghostPoint=null;
      if(target&&!this.options.readOnly?.()&&this.edgesById.has(g.edgeId))this.options.onReconnect?.(g.edgeId,{[g.endpoint]:target.id,[`${g.endpoint}Port`]:target.port});
      this.renderGhost();this.paintSelection();
    }
    this.selectionRect?.remove();this.selectionRect=null;
  }
  connectionTarget(event){
    const hit=document.elementFromPoint(event.clientX,event.clientY);if(!hit||!this.svg.contains(hit))return null;
    const target=hit.closest('[data-node]'),node=this.nodesById.get(target?.dataset.node);if(!node||node.collectionId||node.note)return null;
    const port=hit.closest('[data-port]')?.dataset.port;
    return{id:node.id,port:explicitPort(port)?port:nearestPort(node,this.getPoint(event))};
  }
  completeConnection(target){
    const source=this.connectFrom;this.connectFrom=null;this.gesture=null;this.ghostPoint=null;
    if(source&&!this.options.readOnly?.()&&this.nodesById.has(source.id))this.options.onConnect?.(source.id,target.id,{sourcePort:source.port,targetPort:target.port});
    this.renderGhost();this.paintSelection();
  }
  cancel(){
    if(this.frame){cancelAnimationFrame(this.frame);this.frame=0;}
    const moving=['nodes','group-move'].includes(this.gesture?.type)?this.gesture:null;
    if(moving)for(const n of this.graph.nodes)if(Object.hasOwn(moving.original,n.id))Object.assign(n,moving.original[n.id]);
    const edge=this.gesture?.type==='route'?this.edgesById.get(this.gesture.edgeId):null;
    const resizing=this.gesture?.type==='group-resize',nodeResize=this.gesture?.type==='node-resize'?this.gesture:null;
    this.gesture=null;if(edge){this.svg.removeAttribute('data-routing');this.redrawEdge(edge);}
    if(moving)this.redrawPositions();else if(resizing)this.renderGroups();
    if(nodeResize){
      const node=this.nodesById.get(nodeResize.id);
      if(node){Object.assign(node,{width:nodeResize.width,height:nodeResize.height});this.render();}
    }
    this.connectFrom=null;this.ghostPoint=null;this.selectionRect?.remove();this.selectionRect=null;this.svg.classList.remove('panning');this.renderGhost();this.paintSelection();
  }
  double(e){
    if(e.button!==undefined&&e.button!==0)return;
    // Pointer capture can retarget the native double-click to the SVG.
    const hit=document.elementFromPoint(e.clientX,e.clientY),target=hit&&this.svg.contains(hit)?hit:e.target;
    if(target.closest('[data-port],[data-endpoint],[data-group-resize],[data-node-resize],[data-node-add-side]'))return;
    const n=target.closest('[data-node]'),collection=target.closest('[data-collection-toggle]')?.dataset.collectionToggle;
    if(n?.dataset.collection||collection){this.options.onToggleCollection?.(n?.dataset.collection||collection);return;}
    if(n?.dataset.nameRouter){this.options.onFollowRouter?.(n.dataset.node);return;}
    if(this.options.readOnly?.())return;
    const edge=target.closest('[data-edge]');
    if(n)this.editNode(n.dataset.node);else if(edge)this.options.onEdgeEdit?.(edge.dataset.edge);else this.options.onAdd?.(this.getPoint(e));
  }
  wheel(e){e.preventDefault();if(e.ctrlKey||e.metaKey)this.zoom(Math.exp(-e.deltaY*.006),this.getScreen(e));else{this.view.x-=e.deltaX;this.view.y-=e.deltaY;this.transform();}}
  renderGhost(){
    this.world.querySelector('.ghost-edge')?.remove();this.renderEndpointHandles();this.svg.setAttribute('data-connecting',!!this.connectFrom||this.gesture?.type==='reconnect');
    const reconnect=this.gesture?.type==='reconnect'?this.gesture:null,source=reconnect?{id:reconnect.fixedId,port:reconnect.fixedPort}:this.connectFrom;
    if(!source||!this.ghostPoint)return;const n=this.nodesById.get(source.id);if(!n)return;
    const edge=reconnect&&this.edgesById.get(reconnect.edgeId),geometry=edge&&edgeGeometry(edge,this.nodesById,this.edgeElements.get(edge.id)?.lane||0),opposite=reconnect?.endpoint==='source'?'target':'source';
    const fixed=geometry?geometry[opposite==='source'?'start':'end']:portPoint(n,source.port),normal=PORTS[geometry?geometry[`${opposite}Port`]:source.port],point=this.ghostPoint,bend=Math.max(45,Math.min(180,Math.hypot(point.x-fixed.x,point.y-fixed.y)*.4));
    const control=offsetPoint(fixed,normal,bend),freeControl={x:point.x+(control.x-point.x)*.25,y:point.y+(control.y-point.y)*.25};
    const d=reconnect?.endpoint==='source'?cubicPath(point,freeControl,control,fixed):cubicPath(fixed,control,freeControl,point);
    this.world.append(element('path',{d,class:'ghost-edge',fill:'none',stroke:'#258374','stroke-width':1.7,'stroke-dasharray':'6 5','pointer-events':'none'}));
  }
  setPeers(peers,myId,docId){
    this.peers=peers.filter(p=>p.clientId!==myId&&p.docId===docId&&(!p.surface||p.surface==='graph'));
    this.renderPeers();
  }
  renderPeers(){drawGraphPeers(this);}
  renderMini(){
    if(!this.options.minimap)return;const mini=this.options.minimap;mini.replaceChildren();const b=this.bounds();const pad=12,w=144,h=88,z=Math.min((w-pad*2)/b.w,(h-pad*2)/b.h);const tx=(w-b.w*z)/2-b.x*z,ty=(h-b.h*z)/2-b.y*z;
    const g=element('g',{transform:`translate(${tx} ${ty}) scale(${z})`});for(const e of this.graph.edges){const a=this.nodesById.get(e.source),n=this.nodesById.get(e.target);if(a&&n){const c=center(a),d=center(n);g.append(element('line',{x1:c.x,y1:c.y,x2:d.x,y2:d.y,stroke:'#cad3cc','stroke-width':2/z}));}}
    for(const n of this.graph.nodes)g.append(element('rect',{x:n.x,y:n.y,width:n.width||180,height:n.height||72,rx:8,fill:nodeAppearance(n)?.stroke||(PALETTE[n.color]||PALETTE.mint).stroke,'fill-opacity':.6}));mini.append(g);
    const viewport=element('rect',{fill:'#25837408',stroke:'#25837460','stroke-width':1,rx:3});mini.append(viewport);
    this.miniGeometry={mini,viewport,tx,ty,z,w,h};this.renderMiniViewport();
  }
  renderMiniViewport(){
    if(!this.options.minimap)return;
    if(this.miniGeometry?.mini!==this.options.minimap){this.renderMini();return;}
    const {viewport,tx,ty,z,w,h}=this.miniGeometry;
    for(const [key,value]of Object.entries({x:Math.max(0,tx+(-this.view.x/this.view.zoom)*z),y:Math.max(0,ty+(-this.view.y/this.view.zoom)*z),width:Math.min(w,this.container.clientWidth/this.view.zoom*z),height:Math.min(h,this.container.clientHeight/this.view.zoom*z)}))viewport.setAttribute(key,value);
  }
  exportSVG({themed=false}={}){
    const rendered={};for(const [name,layer]of [['nodes',this.nodeLayer],['edges',this.edgeLayer],['groups',this.groupLayer]]){try{rendered[name]=layer.getBBox();}catch{/* Hidden or detached SVGs use pure geometry bounds. */}}
    const copy=this.svg.cloneNode(true);const b=graphExportBounds(this.graph,rendered);copy.setAttribute('xmlns',NS);copy.setAttribute('viewBox',`${b.x} ${b.y} ${b.w} ${b.h}`);copy.setAttribute('width',b.w);copy.setAttribute('height',b.h);copy.removeAttribute('class');
    const world=copy.querySelector('.world');world.removeAttribute('transform');
    // Selection is written to live SVG attributes; restore only the export copy.
    for(const group of copy.querySelectorAll('[data-node]')){
      const node=this.nodesById.get(group.getAttribute('data-node'));if(!node)continue;
      group.querySelector('.node-body')?.setAttribute('stroke-width',nodeAppearance(node)?.strokeWidth??1.15);
    }
    for(const group of copy.querySelectorAll('[data-edge]')){
      const edge=this.edgesById.get(group.getAttribute('data-edge')),path=group.querySelector('.edge-line');if(!edge||!path)continue;
      path.setAttribute('stroke',edge.stroke||'#87958f');path.setAttribute('stroke-width',edge.style==='thick'?3.3:edge.routing?1.3:1.65);
      if(edge.direction!=='none')path.setAttribute('marker-end','url(#arrow)');
      if(edge.direction==='both')path.setAttribute('marker-start','url(#arrow)');
    }
    for(const el of copy.querySelectorAll('.port,.ghost-edge,.edge-hit,.edge-handles,.peer-cursors,.node-hit,[data-group-resize],[data-node-resize],[data-node-add-side]'))el.remove();
    for(const el of copy.querySelectorAll('[class]'))el.removeAttribute('class');
    copy.lastElementChild?.remove();const bg=element('rect',{x:b.x,y:b.y,width:b.w,height:b.h,fill:this.graph.nodes.some(n=>n.appearance)?'#ffffff':'#f7f8f4'});if(themed){copy.setAttribute('data-themed-graph','');bg.setAttribute('data-graph-background','');}copy.insertBefore(bg,world);return new XMLSerializer().serializeToString(copy);
  }
}
