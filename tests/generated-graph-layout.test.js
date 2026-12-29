import test from 'node:test';
import assert from 'node:assert/strict';
import { createNode, emptyGraph, serializeMermaid, parseMermaid } from '../public/core/graph.js';
import { prepareGeneratedGraph } from '../public/core/generated-graph-layout.js';
import { edgeGeometry, box, segmentHitsBox } from '../public/edge-geometry.js';

const node=(id,x=0,y=0,extra={})=>createNode(id,x,y,{id,width:172,height:68,...extra});
const edge=(id,source,target,extra={})=>({id,source,target,label:'',direction:'forward',style:'solid',...extra});
const graph=(nodes,edges=[],groups=[],direction='LR')=>({nodes,edges,groups,direction});
const arrange=input=>prepareGeneratedGraph(input,null,{full:true,allRoutes:true});

test('generated graph groups keep separate lanes and links follow dependencies without runaway bends',()=>{
 const input=graph([
   node('start'),node('first',0,0,{label:'需要明确分组和相互依赖的流程应该能够展示清楚很长的节点文字。'.repeat(3),autoSize:false}),node('second'),node('end'),
 ],[
   edge('step1','start','first',{style:'dashed',label:'开始',waypoints:[{x:-12000,y:9000},{x:5000,y:-6000}],lineType:'polyline'}),
   edge('step2','first','second',{curveControls:[{x:10000,y:0},{x:0,y:14000}]}),
   edge('step3','second','end',{sourcePort:'left',targetPort:'right'}),
   edge('overview','start','end',{lineType:'polyline'}),
 ],[
   {id:'one',label:'步骤',color:'blue',nodeIds:['start','first']},
   {id:'two',label:'交付',color:'mint',nodeIds:['second','end']},
 ]);
 const {graph:out,resetRoutes}=arrange(input);
 assert.equal(resetRoutes,2);
 assert.equal(out.nodes[0].x<out.nodes[1].x&&out.nodes[1].x<out.nodes[2].x&&out.nodes[2].x<out.nodes[3].x,true);
 assert.ok(Math.max(...out.nodes.slice(0,2).map(n=>n.y+n.height)) < Math.min(...out.nodes.slice(2).map(n=>n.y)));
 assert.ok(out.nodes[1].height>input.nodes[1].height);
 assert.equal(out.edges[0].label,'开始');
 assert.equal(out.edges[0].lineType,'polyline');
 assert.equal(out.edges[0].style,'dashed');
 assert.equal(out.edges[0].waypoints,undefined);
 assert.equal(out.edges[1].curveControls,undefined);
 assert.equal(out.edges[2].sourcePort,'auto');
 assert.equal(out.edges[3].avoidObstacles,true);
 const nodes=new Map(out.nodes.map(n=>[n.id,n]));
 for(const e of out.edges){
  const geometry=edgeGeometry(e,nodes);
  assert.ok(geometry.bounds.w<1300&&geometry.bounds.h<650);
 }
 assert.equal(input.nodes.every(n=>n.x===0&&n.y===0),true);
 assert.deepEqual(parseMermaid(serializeMermaid(out)).graph.edges,out.edges);
});

test('new automatic links avoid blocking nodes without changing ordinary or hand-routed links',()=>{
 const a=node('a',0,0),b=node('b',630,0),blocker=node('blocker',300,-10);
 const e=edge('route','a','b',{lineType:'polyline'});
 const members=new Map([a,b,blocker].map(n=>[n.id,n]));
 assert.match(edgeGeometry(e,members).d,/L 630 34/);
 const auto=edgeGeometry({...e,avoidObstacles:true},members);
 assert.ok(auto.points.length>=4&&auto.d.includes('Q'));
 assert.ok(auto.points.slice(1).every((p,i)=>!segmentHitsBox(auto.points[i],p,box(blocker))));
 const original=edge('keep','a','b',{lineType:'polyline',waypoints:[{x:0,y:85}]});
 const updated={...e,waypoints:[{x:0,y:15000}]};
 const before=graph([a,b,blocker],[original]);
 const after=prepareGeneratedGraph(graph(before.nodes,[original,updated]),before,{edges:new Set([e.id])});
 assert.deepEqual(after.graph.edges[0],original);
 assert.equal(after.graph.edges[1].waypoints,undefined);
 assert.equal(after.graph.edges[1].avoidObstacles,true);
 assert.equal(after.resetRoutes,1);
 assert.deepEqual(after.graph.nodes,before.nodes);
});

test('incremental placement and reversed flows keep coordinates valid and mind maps keep their routing',()=>{
 for(const direction of ['LR','RL','TB','BT']){
  const input=graph([node('a'),node('b'),node('c')],[edge('ab','a','b'),edge('bc','b','c')],[],direction);
  const result=arrange(input).graph;
  const axis=['LR','RL'].includes(direction)?'x':'y',sign=['RL','BT'].includes(direction)?-1:1;
  assert.ok(sign*result.nodes[0][axis]<sign*result.nodes[1][axis]);
  assert.ok(sign*result.nodes[1][axis]<sign*result.nodes[2][axis]);
 }
 const first=node('t',160,85),prev=graph([first]);
 const next=prepareGeneratedGraph(graph([first,node('new')],[edge('next','t','new')]),prev,{newNodes:true,edges:new Set(['next'])});
 assert.equal(next.graph.nodes[0],first);
 assert.ok(next.graph.nodes[1].x>first.x+first.width);
 const cyclic=arrange(graph([node('a'),node('b')],[edge('ab','a','b'),edge('ba','b','a'),edge('loop','a','a')])).graph;
 assert.notEqual(cyclic.nodes[0].y,cyclic.nodes[1].y);
 assert.ok(edgeGeometry(cyclic.edges[2],cyclic.nodes).bounds.w>0);
 const manual=graph([first,node('child',450,230)],[edge('branch','t','child',{routing:'mindmap-branch'})]);
 assert.deepEqual(arrange(manual).graph,manual);
 assert.deepEqual(arrange(emptyGraph()).graph,emptyGraph());
});
