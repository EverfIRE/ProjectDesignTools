import { autoLayout, layerRanks } from './graph.js';
import { groupHierarchy } from './graph-group-hierarchy.js';
import { measureNodeText, mindmapTextLayout, MINDMAP_ROUTINGS } from './graph-appearance.js';
import { edgeGeometry, flattenCubic, PORTS, pointBounds, center, box, segmentHitsBox } from '../edge-geometry.js';

const LIMIT = 100000, GAP = 32;
const routeKeys = ['sourcePort','targetPort','lineType','routing','bend','waypoints','curveControls'];
export const editsEdgeRoute = patch => routeKeys.concat('source','target').some(key => Object.hasOwn(patch,key));
const sameRoute = (a,b) => routeKeys.every(key => JSON.stringify(a[key]) === JSON.stringify(b[key]));
const hasControls = edge => edge.bend || edge.waypoints?.length || edge.curveControls;
const pairKey = edge => edge.source + ':' + edge.target;

function fitLabel(node) {
  if (node.note) return node;
  if(node.width<120)node={...node,width:120};
  const appearance=mindmapTextLayout(node)?.appearance;
  const layout=appearance&&measureNodeText(node.label,{...appearance,maxWidth:node.width});
  // Match the legacy SVG wrapping as well as nodes with explicit typography.
  const capacity = Math.max(4, Math.floor((node.width - (node.shape === 'diamond' ? 60 : 30)) / 15));
  const lines = layout?.lines.length ?? measureNodeText(node.label, {
    fontSize:15, paddingX:0, maxWidth:capacity*15,
  }).lines.length;
  const inset=['diamond','hexagon','cylinder','circle'].includes(node.shape)?16:4;
  const height=layout?layout.height+inset:Math.min(5,lines)*20+22+inset;
  return height > node.height ? {...node,height:Math.min(4096,height)} : node;
}

/** Rank by dependencies and reserve a separate cross-axis band for each group. */
function generatedLayout(graph) {
  const input = {...graph,nodes:graph.nodes.map(fitLabel)};
  if (input.nodes.some(node => node.note?.anchor)) return autoLayout(input);
  const ranks = layerRanks(input);
  const horizontal = ['LR','RL'].includes(input.direction);
  const major = horizontal ? 'x' : 'y', cross = horizontal ? 'y' : 'x';
  const majorSize = horizontal ? 'width' : 'height', crossSize = horizontal ? 'height' : 'width';
  const owner = new Map(input.groups.flatMap(group => group.nodeIds.map(id => [id,group.id])));
  const hierarchy = groupHierarchy(input.groups);
  const bands = new Map(), widths = [];
  for (const node of input.nodes) {
    const id = owner.get(node.id) ?? null, rank = ranks.get(node.id);
    if (!bands.has(id)) bands.set(id,new Map());
    const layer = bands.get(id);
    if (!layer.has(rank)) layer.set(rank,[]);
    layer.get(rank).push(node);
    widths[rank] = Math.max(widths[rank] ?? 0,node[majorSize]);
  }
  const xs = [];
  let start = 80;
  for (const width of widths) { xs.push(start); start += width + 112; }
  const incoming = new Map(), outgoing = new Map();
  for (const {source,target} of input.edges) {
    if (!incoming.has(target)) incoming.set(target,[]);
    if (!outgoing.has(source)) outgoing.set(source,[]);
    if (ranks.get(source) < ranks.get(target)) {
      incoming.get(target).push(source);
      outgoing.get(source).push(target);
    }
  }
  // Reorder only within a group/layer. Adjoining ranks use each other's order.
  const order = new Map(input.nodes.map((node,i) => [node.id,i]));
  const bandOrder = [];
  const pending = [null];
  while (pending.length) {
    const id = pending.pop();
    bandOrder.push(id);
    const children = hierarchy.children.get(id) ?? [];
    for (const group of [...children].reverse()) pending.push(group.id);
  }
  for (const [neighbors,reverse] of [[incoming,false],[outgoing,true]]) {
    const positions = new Map();
    let index = 0;
    for (const id of bandOrder) for (const list of bands.get(id)?.values() ?? []) {
      list.forEach((node,i) => positions.set(node.id,index+i/Math.max(1,list.length)));
      index++;
    }
    for (const id of bandOrder) {
      const layers = [...(bands.get(id)?.entries() ?? [])].sort(([a],[b]) => reverse ? b-a : a-b);
      for (const [rank,list] of layers) {
        const score = new Map(list.map(node => {
          const linked = neighbors.get(node.id) ?? [];
          return [node.id,linked.length ? linked.reduce((sum,target) => sum + positions.get(target),0)/linked.length : positions.get(node.id)];
        }));
        list.sort((a,b) => score.get(a.id)-score.get(b.id) || order.get(a.id)-order.get(b.id));
      }
    }
  }
  const placements = new Map();
  const size = list => list.reduce((sum,node) => sum + node[crossSize], GAP*(list.length-1));
  let lane = 80, previous = null;
  for (const id of bandOrder) {
    const layers = bands.get(id);
    if (!layers?.size) continue;
    if (id !== previous && placements.size) {
      const path = key => key ? hierarchy.ancestors(key,true).reverse().map(group => group.id) : [];
      const a = path(previous), b = path(id);
      let common = 0;
      while (common < Math.min(a.length,b.length) && a[common] === b[common]) common++;
      lane += 112 + 52 * Math.max(0,a.length+b.length-2*common-2);
    }
    const extent = Math.max(...[...layers.values()].map(size));
    for (const [rank,list] of layers) {
      let offset = lane+(extent-size(list))/2;
      for (const node of list) {
        let position = xs[rank]+(widths[rank]-node[majorSize])/2;
        if (['RL','BT'].includes(input.direction)) position = start-112+80-position-node[majorSize];
        placements.set(node.id,{[major]:Math.round(position),[cross]:Math.round(offset)});
        offset += node[crossSize]+GAP;
      }
    }
    lane += extent;
    previous = id;
  }
  if (Math.max(start,lane) > LIMIT*2) return autoLayout(input,'grid');
  const nodes = input.nodes.map(node => {
    const p = placements.get(node.id);
    return {...node,...p,[major]:p[major]-(start>LIMIT?Math.ceil(start/2):0),[cross]:p[cross]-(lane>LIMIT?Math.ceil(lane/2):0)};
  });
  // Generated boxes follow their content. Empty framed groups keep their bounds.
  const groups = input.groups.map(group => {
    if (!group.frame || !group.nodeIds.length && !hierarchy.children.get(group.id)?.length) return group;
    const { frame, ...rest } = group;
    return rest;
  });
  return {...input,nodes,groups};
}

function placeNewNodes(graph, previous) {
  const existing = new Set(previous.map(node => node.id));
  const occupied = graph.nodes.filter(node=>existing.has(node.id));
  const placed = new Map(occupied.map(node=>[node.id,node]));
  const horizontal = ['LR','RL'].includes(graph.direction);
  const links = new Map();
  for (const {source,target} of graph.edges) if(source!==target){
    if(!links.has(source))links.set(source,[]);
    if(!links.has(target))links.set(target,[]);
    links.get(source).push({id:target,after:false});
    links.get(target).push({id:source,after:true});
  }
  for (const original of graph.nodes) {
    if (existing.has(original.id)) continue;
    let node = fitLabel(original);
    if(node.x===0&&node.y===0){
      const link=links.get(node.id)?.find(link=>placed.has(link.id));
      if(link){
        const parent=placed.get(link.id),after=link.after!==['RL','BT'].includes(graph.direction);
        node=horizontal?{...node,x:parent.x+(after?parent.width+112:-node.width-112),y:parent.y+(parent.height-node.height)/2}
          :{...node,x:parent.x+(parent.width-node.width)/2,y:parent.y+(after?parent.height+112:-node.height-112)};
        node.x=Math.max(-LIMIT,Math.min(LIMIT,Math.round(node.x)));
        node.y=Math.max(-LIMIT,Math.min(LIMIT,Math.round(node.y)));
      }
    }
    let available = null;
    for (const minor of horizontal ? ['y','x'] : ['x','y']) {
      const major = minor === 'y' ? 'x' : 'y';
      const majorSize = major === 'x' ? 'width' : 'height', minorSize = minor === 'x' ? 'width' : 'height';
      const blocked = occupied.filter(n => n[major] < node[major]+node[majorSize]+GAP && n[major]+n[majorSize]+GAP > node[major])
        .map(n => [n[minor]-node[minorSize]-GAP,n[minor]+n[minorSize]+GAP]).sort((a,b)=>a[0]-b[0]);
      let below=node[minor],above=node[minor];
      for (const [low,high] of blocked) if (above>low && above<high) above=high;
      for (let i=blocked.length-1;i>=0;i--) {
        const [low,high]=blocked[i];
        if (below>low&&below<high) below=low;
      }
      const shift = [below,above].filter(n=>Math.abs(n)<=LIMIT).sort((a,b)=>Math.abs(a-node[minor])-Math.abs(b-node[minor]))[0];
      if (shift!==undefined) { available = {...node,[minor]:shift}; break; }
    }
    const next = available ?? node;
    occupied.push(next); placed.set(node.id,next);
  }
  return {...graph,nodes:graph.nodes.map(node=>placed.get(node.id))};
}

function resetsRoute(edge, nodes) {
  if (!hasControls(edge) || edge.lineType === 'straight') return false;
  const a=nodes.get(edge.source),b=nodes.get(edge.target);
  if (!a||!b) return false;
  const geometry=edgeGeometry(edge,new Map([[a.id,a],[b.id,b]]));
  const {start,end}=geometry, span=Math.hypot(end.x-start.x,end.y-start.y);
  const room=Math.max(70,Math.min(240,Math.max(a.width,a.height,b.width,b.height)*.65),span*.25);
  const bounds = pointBounds([start,end]);
  const outside=point=>point.x<bounds.x-room||point.x>bounds.x+bounds.w+room||point.y<bounds.y-room||point.y>bounds.y+bounds.h+room;
  const curves=geometry.curves??(geometry.curve?[geometry.curve]:[]);
  if((geometry.points??curves.flat()).some(outside))return true;
  const points=geometry.points??curves.flatMap(curve=>flattenCubic(curve));
  const obstacles=nodes.size<=120?[...nodes.values()].filter(n=>n!==a&&n!==b).map(box).filter(r=>
    r.x<geometry.bounds.x+geometry.bounds.w&&r.x+r.w>geometry.bounds.x&&
    r.y<geometry.bounds.y+geometry.bounds.h&&r.y+r.h>geometry.bounds.y):[];
  let length=0,reverse=0;
  for (let i=0;i<points.length;i++) {
    const point=points[i];
    const prior=points[i-1];
    if (!prior) continue;
    if(obstacles.some(r=>segmentHitsBox(prior,point,r)))return true;
    length+=Math.hypot(point.x-prior.x,point.y-prior.y);
    if(span)reverse+=Math.max(0,-((point.x-prior.x)*(end.x-start.x)+(point.y-prior.y)*(end.y-start.y))/span);
  }
  return length > span*2.15+room || a!==b && reverse > Math.max(36,span*.18);
}

const reset = ({bend,waypoints,curveControls,...edge}) => edge;
function alignPorts(edge,nodes) {
  const a=nodes.get(edge.source),b=nodes.get(edge.target);
  if(!a||!b||a===b||MINDMAP_ROUTINGS.has(edge.routing)) return edge;
  const from=center(a),to=center(b),dx=to.x-from.x,dy=to.y-from.y;
  let result=edge;
  for(const [key,sign] of [['sourcePort',1],['targetPort',-1]]) {
    const port=PORTS[edge[key]];
    if(port && sign*(port.x*dx+port.y*dy)<-24) result={...result,[key]:'auto'};
  }
  return result;
}

/** Repair only graphs the current AI action generated or the routes it touched. */
export function prepareGeneratedGraph(graph, before, change) {
  const old=before?.nodes ?? [];
  const full=!change.layout&&!graph.edges.some(edge=>MINDMAP_ROUTINGS.has(edge.routing))&&
    (change.full||(change.newNodes&&!old.length&&graph.nodes.length>1));
  const next=full && graph.nodes.length ? generatedLayout(graph)
    : change.newNodes && !change.layout ? placeNewNodes(graph,old) : graph;
  const nodes=new Map(next.nodes.map(node=>[node.id,node]));
  const originals=new Map(old.map(node=>[node.id,node]));
  const existingEdges=new Map((before?.edges??[]).map(edge=>[edge.id,edge]));
  const priorPairs=new Map();
  for (const edge of before?.edges??[]) {
    const key=pairKey(edge);
    if (!priorPairs.has(key)) priorPairs.set(key,[]);
    priorPairs.get(key).push(edge);
  }
  const moved=id=>{
    const a=nodes.get(id),b=originals.get(id);
    return !b||a?.x!==b.x||a?.y!==b.y||a?.width!==b.width||a?.height!==b.height;
  };
  let resetRoutes=0;
  const edges=next.edges.map(edge=>{
    const saved = existingEdges.get(edge.id) ?? (change.source && priorPairs.get(pairKey(edge))?.shift());
    const wasMoved = moved(edge.source)||moved(edge.target);
    const touched = change.allRoutes || change.edges?.has(edge.id) || change.positions && wasMoved ||
      change.source && (!saved || !sameRoute(saved,edge) || wasMoved);
    if (MINDMAP_ROUTINGS.has(edge.routing)||!full&&!touched)return edge;
    const aligned=full&&!change.layout?alignPorts(edge,nodes):edge;
    const clear=resetsRoute(aligned,nodes);
    if(clear)resetRoutes++;
    const safe=clear?reset(aligned):aligned;
    return !hasControls(safe)&&safe.source!==safe.target&&safe.lineType!=='straight'&&safe.avoidObstacles===undefined
      ?{...safe,avoidObstacles:true}:safe;
  });
  return {graph:{...next,edges},resetRoutes};
}
