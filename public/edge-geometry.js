// Pure graph geometry shared by the SVG graph and the canvas whiteboard.
import {EDGE_BEND_LIMIT} from './core/graph-appearance.js';

const box=n=>({x:n.x,y:n.y,w:n.width||180,h:n.height||72});
const center=n=>({x:n.x+(n.width||180)/2,y:n.y+(n.height||72)/2});
const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
const pointBounds=points=>{const x=Math.min(...points.map(p=>p.x)),y=Math.min(...points.map(p=>p.y));return{x,y,w:Math.max(...points.map(p=>p.x))-x,h:Math.max(...points.map(p=>p.y))-y};};
const PORTS={top:{x:0,y:-1},right:{x:1,y:0},bottom:{x:0,y:1},left:{x:-1,y:0}};
const explicitPort=port=>Object.hasOwn(PORTS,port);
const portPoint=(node,port)=>{const c=center(node),normal=PORTS[port];return{x:c.x+normal.x*(node.width||180)/2,y:node.appearance?.kind==='underline'&&normal.x?node.y+(node.height||72):c.y+normal.y*(node.height||72)/2};};
const offsetPoint=(point,normal,distance)=>({x:point.x+normal.x*distance,y:point.y+normal.y*distance});
const nearestPort=(node,point)=>Object.keys(PORTS).reduce((best,port)=>{const p=portPoint(node,port),b=portPoint(node,best);return Math.hypot(p.x-point.x,p.y-point.y)<Math.hypot(b.x-point.x,b.y-point.y)?port:best;},'top');
const cubicPath=(start,c1,c2,end)=>`M ${start.x} ${start.y} C ${c1.x} ${c1.y} ${c2.x} ${c2.y} ${end.x} ${end.y}`;
const cubicMiddle=(start,c1,c2,end)=>({x:(start.x+3*c1.x+3*c2.x+end.x)/8,y:(start.y+3*c1.y+3*c2.y+end.y)/8});
const nodeAt=(nodes,id)=>nodes instanceof Map?nodes.get(id):nodes.find(n=>n.id===id);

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
    if(!explicitPort(edge.sourcePort)&&!explicitPort(edge.targetPort)){const {x,y}=start;
      const mid={x:ac.x,y:a.y-80},curves=[[start,{x:x+110,y},{x:x+110,y:mid.y},mid],[mid,{x:ac.x-50,y:mid.y},{x:ac.x-50,y:a.y-30},end]];
      return {start,end,sourcePort,targetPort,curves,d:`M ${x} ${y} C ${x+110} ${y} ${x+110} ${a.y-80} ${ac.x} ${a.y-80} C ${ac.x-50} ${a.y-80} ${ac.x-50} ${a.y-30} ${end.x} ${end.y}`,label:{x:x+55,y:a.y-55},bounds:{x:ac.x-50,y:a.y-80,w:x+110-(ac.x-50),h:y-(a.y-80)}};}
    const sn=PORTS[sourcePort],tn=PORTS[targetPort],reach=Math.max(80,Math.max(aw,ah)*.65)+index*18;
    let c1=offsetPoint(start,sn,reach),c2=offsetPoint(end,tn,reach);
    if(sourcePort===targetPort){const tangent={x:-sn.y,y:sn.x};c1=offsetPoint(c1,tangent,reach*.7);c2=offsetPoint(c2,tangent,-reach*.7);}
    if(sn.x===-tn.x&&sn.y===-tn.y){
      const middle=sn.x?{x:ac.x,y:a.y-reach}:{x:a.x+aw+reach,y:ac.y};
      const approach=offsetPoint(middle,sn,reach),depart=offsetPoint(middle,tn,reach);
      return{start,end,sourcePort,targetPort,curves:[[start,c1,approach,middle],[middle,depart,c2,end]],d:`${cubicPath(start,c1,approach,middle)} C ${depart.x} ${depart.y} ${c2.x} ${c2.y} ${end.x} ${end.y}`,label:middle,bounds:pointBounds([start,c1,approach,middle,depart,c2,end])};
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
  return routeGeometry(edge,automaticEdgeGeometry(edge,nodes,index));
}

export function routeGeometry(edge,base){
  if(!base)return null;
  const {start,end,sourcePort,targetPort}=base;
  const center=mixPoint(start,end,.5),loop=edge.source===edge.target;
  if(edge.lineType==='straight'&&!loop){
    return {...base,points:[start,end],d:`M ${start.x} ${start.y} L ${end.x} ${end.y}`,label:center,bounds:pointBounds([start,end])};
  }
  const bend=edge.bend?{x:center.x+edge.bend.x,y:center.y+edge.bend.y}:null;
  if(edge.lineType==='polyline'){
    const middle=bend||(loop?base.label:center);
    const points=edge.waypoints?.length?[start,...edge.waypoints.map(point=>({x:center.x+point.x,y:center.y+point.y})),end]:bend||loop?[start,middle,end]:PORTS[sourcePort].x
      ?[start,{x:middle.x,y:start.y},{x:middle.x,y:end.y},end]
      :[start,{x:start.x,y:middle.y},{x:end.x,y:middle.y},end];
    return {...base,points,d:points.map((p,i)=>`${i?'L':'M'} ${p.x} ${p.y}`).join(' '),label:middle,bounds:pointBounds(points)};
  }
  if(edge.curveControls&&edge.lineType!=='straight'){
    if(edge.curveControls.length===5){
      const [first,before,middle,after,last]=edge.curveControls;
      const join=offsetPoint(center,middle,1);
      const curves=[
        [start,offsetPoint(start,first,1),offsetPoint(join,before,1),join],
        [join,offsetPoint(join,after,1),offsetPoint(end,last,1),end]
      ];
      const d=cubicPath(...curves[0])+' C '+curves[1].slice(1).map(p=>p.x+' '+p.y).join(' ');
      return {...base,curve:null,points:null,curves,d,label:join,bounds:pointBounds(curves.flat())};
    }
    const [first,second]=edge.curveControls;
    const curve=[start,offsetPoint(start,first,1),offsetPoint(end,second,1),end];
    return {...base,d:cubicPath(...curve),curve,label:cubicMiddle(...curve),bounds:pointBounds(curve)};
  }
  if(edge.waypoints?.length&&edge.lineType!=='straight'){
    const points=edge.waypoints.map(point=>({x:center.x+point.x,y:center.y+point.y}));
    const curves=waypointCurves([start,...points,end],sourcePort,targetPort);
    const d=curves.map(([a,b,c,t],i)=>i?`C ${b.x} ${b.y} ${c.x} ${c.y} ${t.x} ${t.y}`:cubicPath(a,b,c,t)).join(' ');
    return {...base,curve:null,curves,d,label:points[Math.floor(points.length/2)],bounds:pointBounds(curves.flat())};
  }
  if(!bend||edge.lineType==='straight')return base;
  const reach=(a,b)=>clamp(Math.hypot(b.x-a.x,b.y-a.y)*.35,12,160);
  const c1=offsetPoint(start,PORTS[sourcePort],reach(start,bend)),c2=offsetPoint(end,PORTS[targetPort],reach(end,bend));
  const length=Math.hypot(end.x-start.x,end.y-start.y);
  const tangent=length?{x:(end.x-start.x)/length,y:(end.y-start.y)/length}:{x:1,y:0};
  const before=offsetPoint(bend,tangent,-reach(start,bend)*.7),after=offsetPoint(bend,tangent,reach(end,bend)*.7);
  return {...base,curve:null,curves:[[start,c1,before,bend],[bend,after,c2,end]],d:`${cubicPath(start,c1,before,bend)} C ${after.x} ${after.y} ${c2.x} ${c2.y} ${end.x} ${end.y}`,
    label:bend,bounds:pointBounds([start,c1,before,bend,after,c2,end])};
}

export {box, center, clamp, pointBounds, PORTS, explicitPort, portPoint, offsetPoint, nearestPort, cubicPath, flattenCubic, splitCubic};

function curveHalves(geometry){
  if(geometry.curves?.length===2)return geometry.curves;
  if(geometry.curve&&!geometry.points)return splitCubic(geometry.curve);
  return null;
}

function routeKnots(edge,geometry){
  const {start,end,label,points}=geometry;
  if(edge.waypoints?.length>=2&&(edge.lineType==='polyline'||edge.lineType!=='straight'&&!edge.curveControls)){
    const center=mixPoint(start,end,.5);
    return edge.waypoints.map(p=>offsetPoint(center,p,1));
  }
  if(!points)return null;
  // Keep a pre-existing elbow when the first grip is moved.
  const elbow=(p,q)=>p&&Math.hypot(p.x-label.x,p.y-label.y)>1?p:mixPoint(q,label,.5);
  return [elbow(points.length===4&&points[1],start),label,elbow(points.length===4&&points[2],end)];
}

export function routeHandles(edge,geometry,zoom){
  const knots=routeKnots(edge,geometry);
  const halves=curveHalves(geometry);
  const grips=knots?[knots[0],knots.at(-1)]:halves?.map(curve=>cubicMiddle(...curve))??[];
  return grips.map((point,segment)=>({...point,segment}))
    .filter(p=>[geometry.start,geometry.end,geometry.label].every(q=>Math.hypot(p.x-q.x,p.y-q.y)*zoom>=14));
}

// The middle remains a whole-route grip. Away from it, drag only the
// picked half. A first edit splits an existing cubic exactly at t = 1/2.
export function beginEdgeRoute(edge,geometry,pos,path,segment){
  const knots=routeKnots(edge,geometry);
  if(knots&&segment!==undefined)return {knots,knot:Number(segment)===0?0:knots.length-1};
  if(['polyline','straight'].includes(edge.lineType)){
    if(edge.lineType==='polyline'&&edge.waypoints?.length===3&&edge.bend)return {knots,knot:1};
    return {};
  }
  const halves=curveHalves(geometry);
  if(halves){
    const join=halves[0][3];
    const hits=halves.map((curve,index)=>{
      const t=nearestCurveParameter(curve,pos);
      const point=splitCubic(curve,t)[0][3];
      return {segment:index,t,distance:Math.hypot(point.x-pos.x,point.y-pos.y)};
    });
    const hit=hits[segment]??(hits[0].distance<=hits[1].distance?hits[0]:hits[1]);
    const atJoin=hit.segment===0?hit.t>=.9:hit.t<=.1;
    if(segment!==undefined||!atJoin)return {halves,segment:hit.segment,t:hit.t};
    if(edge.curveControls?.length===5)return {join};
  }
  const curve=globalCurve(geometry,path);
  return {curve,t:nearestCurveParameter(curve,pos)};
}

function relativePoint(p,origin){
  const offset=axis=>clamp(p[axis]-origin[axis],-EDGE_BEND_LIMIT,EDGE_BEND_LIMIT);
  return {x:offset('x'),y:offset('y')};
}

export function edgeRoutePatch(edge,geometry,gesture,pos){
  const center=mixPoint(geometry.start,geometry.end,.5);
  const offset=axis=>clamp(Math.round(pos[axis]-center[axis]),-EDGE_BEND_LIMIT,EDGE_BEND_LIMIT);
  const point={x:offset('x'),y:offset('y')};
  if(gesture.knots){
    const waypoints=gesture.knots.map(p=>relativePoint(p,center));
    waypoints[gesture.knot]=point;
    const lineType=edge.lineType==='straight'?'polyline':edge.lineType;
    const bend=lineType==='polyline'&&waypoints.length===3?waypoints[1]:edge.bend??null;
    return {waypoints,bend,curveControls:null,...(lineType&&{lineType})};
  }
  if(gesture.join||gesture.halves){
    // Symmetric offsets let reversing the edge reverse the five values.
    // The two inner controls follow the join when either endpoint moves.
    let controls=edge.curveControls?.slice();
    if(gesture.join)controls[2]=relativePoint(pos,center);
    else{
      const [left,right]=gesture.halves,join=left[3];
      const middle=relativePoint(join,mixPoint(left[0],right[3],.5));
      controls=[relativePoint(left[1],left[0]),relativePoint(left[2],join),middle,
        relativePoint(right[1],join),relativePoint(right[2],right[3])];
      const shifted=offsetPoint(center,middle,1);
      const [start,end]=gesture.segment?[shifted,geometry.end]:[geometry.start,shifted];
      const i=gesture.segment*3;
      const curve=[start,offsetPoint(start,controls[i],1),offsetPoint(end,controls[i+1],1),end];
      controls.splice(i,2,...dragCurveControls(curve,gesture.t,pos));
    }
    return {curveControls:controls,waypoints:[],bend:null};
  }
  if(gesture.curve){
    const [,first,second]=gesture.curve,[start,end]=[gesture.curve[0],gesture.curve[3]];
    const current=[geometry.start,{x:first.x+geometry.start.x-start.x,y:first.y+geometry.start.y-start.y},
      {x:second.x+geometry.end.x-end.x,y:second.y+geometry.end.y-end.y},geometry.end];
    return {curveControls:dragCurveControls(current,gesture.t,pos),waypoints:[],bend:null};
  }else return {bend:point,waypoints:[],curveControls:null,...(edge.lineType==='straight'?{lineType:'polyline'}:{})};
}
