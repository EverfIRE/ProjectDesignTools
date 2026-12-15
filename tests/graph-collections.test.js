import test from 'node:test';
import assert from 'node:assert/strict';
import {createNode,emptyGraph,parseMermaid,serializeMermaid} from '../public/core/graph.js';
import * as collections from '../public/core/graph-navigation.js';
import {applyOperations} from '../public/core/operations.js';
import {compileAction} from '../public/automation-actions.js';

const node=(id,x,y)=>createNode(id,x,y,{id,width:100,height:60});
const frame=(x,y,width,height)=>({x,y,width,height});
const group=(id,nodeIds,value,parentId)=>({
  id,label:id,color:'violet',nodeIds,collection:true,frame:value,...(parentId?{parentId}:{})
});
const identity={id:'doc_nested',name:'Nested',mode:'graph',source:''};
const project=graph=>({id:'nesting',name:'Nesting',revision:0,createdAt:'2026-10-01T00:00:00.000Z',
  updatedAt:'2026-10-01T00:00:00.000Z',documents:[{...identity,graph}],pages:[]});
const apply=(graph,ops)=>applyOperations(project(graph),ops).documents[0].graph;
const intersects=(a,b)=>a.x<b.x+b.width&&a.x+a.width>b.x&&a.y<b.y+b.height&&a.y+a.height>b.y;

function fixture(){
  return {...emptyGraph(),nodes:[node('outer',145,100),node('left',280,125),node('right',405,125),node('blocker',350,160)],
    edges:[{id:'inside',source:'left',target:'right',direction:'forward',style:'solid',label:''},
      {id:'boundary',source:'outer',target:'right',direction:'forward',style:'solid',label:''}],
    groups:[group('outer_c',['outer'],frame(110,50,460,235)),
      group('inner_c',['left','right'],frame(250,75,280,150),'outer_c')]};
}

test('nested collection cards resolve edge endpoints and expand clear of unrelated content',()=>{
  const {projectGraphCollections}=collections, graph=fixture(),original=structuredClone(graph);
  const folded=projectGraphCollections(graph);
  const outer=folded.nodes.find(n=>n.collectionId==='outer_c');
  assert.ok(outer);
  assert.equal(folded.nodes.some(n=>n.collectionId==='inner_c'),false);
  assert.equal(folded.edges.length,0);
  const first=projectGraphCollections(graph,new Set(['outer_c']));
  const outerFrame=first.groups.find(g=>g.id==='outer_c').frame;
  assert.equal(intersects(outerFrame,graph.nodes.at(-1)),false);
  assert.ok(first.nodes.some(n=>n.collectionId==='inner_c'));
  assert.equal(first.edges.find(e=>e.id==='boundary').target,'collection:inner_c');
  const expanded=projectGraphCollections(graph,new Set(['outer_c','inner_c']));
  assert.ok(expanded.nodes.some(n=>n.id==='right'));
  assert.equal(expanded.edges.find(e=>e.id==='inside').target,'right');
  assert.deepEqual(projectGraphCollections(graph).nodes.find(n=>n.collectionId==='outer_c'),outer);
  assert.deepEqual(graph,original);
});

test('collection hierarchy validates, persists Mermaid metadata and unpacks into the parent',()=>{
  const graph=fixture();
  const restored=parseMermaid(serializeMermaid(graph,{metadata:true}));
  assert.equal(restored.graph.groups.find(g=>g.id==='inner_c').parentId,'outer_c');
  const next=apply(graph,[{kind:'group:remove',docId:identity.id,id:'inner_c'}]);
  assert.deepEqual(next.groups[0].nodeIds,['outer','left','right']);
  assert.throws(()=>apply(graph,[{kind:'group:update',docId:identity.id,id:'outer_c',patch:{parentId:'inner_c'}}]),/循环/);
  assert.equal(parseMermaid(serializeMermaid(graph,{metadata:false})).graph.groups[1].parentId,'outer_c');
});

test('dropping a node uses the deepest open frame and persisted position in that frame',()=>{
  const graph=fixture(),open=new Set(['outer_c','inner_c']);
  const projection=collections.createCollectionProjection(graph,open);
  const inside=projection.graph.groups.find(g=>g.id==='inner_c').frame;
  const dragged={id:'blocker',x:inside.x+65,y:inside.y+40};
  const into=apply(graph,collections.collectionDropOperations({...identity,graph},projection,[dragged]));
  assert.ok(into.groups.find(g=>g.id==='inner_c').nodeIds.includes('blocker'));
  const opened=collections.createCollectionProjection(into,open);
  const out=apply(into,collections.collectionDropOperations({...identity,graph:into},opened,[{id:'blocker',x:-700,y:-700}]));
  assert.equal(out.groups.some(g=>g.nodeIds.includes('blocker')),false);
  assert.deepEqual(out.nodes.find(n=>n.id==='blocker'),{...graph.nodes.at(-1),x:-700,y:-700});
});

test('dragging a collapsed card into an expanded collection nests the entire branch',()=>{
  const graph=fixture();
  const newGroup=group('side_c',['blocker'],frame(700,100,280,140));
  graph.groups.push(newGroup);
  graph.nodes.at(-1).x=780;
  const projection=collections.createCollectionProjection(graph,new Set(['outer_c','inner_c']));
  const inner=projection.graph.groups.find(g=>g.id==='inner_c').frame;
  const card=projection.graph.nodes.find(n=>n.collectionId==='side_c');
  const next=apply(graph,collections.collectionCardDropOperations({...identity,graph},projection,card,{x:inner.x+20,y:inner.y+20}));
  assert.equal(next.groups.find(g=>g.id==='side_c').parentId,'inner_c');
  const folded=collections.projectGraphCollections(next);
  assert.equal(folded.nodes.some(n=>n.id==='blocker'||n.collectionId==='side_c'),false);
});

test('a new collection moves around a sibling that already expanded',()=>{
  const graph={...emptyGraph(),nodes:[node('a',100,100),node('b',420,100)],groups:[
    group('first',['a'],frame(0,0,340,170)),group('second',['b'],frame(310,0,340,170)),
  ]};
  const open=new Set(['second']);
  const previous=collections.createCollectionProjection(graph,open);
  const previousSecond=previous.graph.groups.find(g=>g.id==='second').frame;
  open.add('first');
  const both=collections.createCollectionProjection(graph,open,previous.localOffsets);
  assert.deepEqual(both.graph.groups.find(g=>g.id==='second').frame,previousSecond);
  assert.equal(intersects(both.graph.groups.find(g=>g.id==='first').frame,previousSecond),false);
});

test('an expanded collection clears overlaps caused by resized members and notes outside its stored frame',()=>{
  const graph={...emptyGraph(),nodes:[
    {...node('member',30,45),width:290},
    {...node('note',440,190),note:{style:'bubble',anchor:{kind:'group',id:'stack'}}},
    node('at_right',255,45),node('at_bottom',450,210),
  ],groups:[group('stack',['member'],frame(0,0,200,140))]};
  const before=collections.projectGraphCollections(graph);
  const shown=collections.createCollectionProjection(graph,new Set(['stack']));
  const visibleFrame=shown.graph.groups.find(group=>group.id==='stack').frame;
  const [member,note,atRight,atBottom]=shown.graph.nodes;
  assert.ok(member.x+member.width<=visibleFrame.x+visibleFrame.width);
  assert.ok(note.x+note.width<=visibleFrame.x+visibleFrame.width && note.y+note.height<=visibleFrame.y+visibleFrame.height);
  for(const outside of [atRight,atBottom]){
    assert.equal(intersects(visibleFrame,outside),false);
    assert.equal(intersects(member,outside),false);
    assert.equal(intersects(note,outside),false);
  }
  assert.deepEqual({x:note.x-member.x,y:note.y-member.y},{x:410,y:145});
  assert.deepEqual(collections.projectGraphCollections(graph),before);
});

test('expanding a collection moves clear of notes outside a neighboring ordinary group frame',()=>{
  const ordinary={id:'ordinary',label:'Ordinary',color:'slate',nodeIds:['remote'],frame:frame(400,0,180,150)};
  const graph={...emptyGraph(),nodes:[node('member',30,45),node('remote',430,45),
    {...node('note',30,45),note:{style:'bubble',anchor:{kind:'group',id:ordinary.id}}}],
    groups:[group('stack',['member'],frame(0,0,200,140)),ordinary]};
  const visible=collections.projectGraphCollections(graph,new Set(['stack']));
  const [member,remote,note]=visible.nodes;
  assert.equal(intersects(member,note),false);
  assert.equal(intersects(visible.groups.find(item=>item.id==='stack').frame,note),false);
  assert.deepEqual(visible.groups.find(item=>item.id===ordinary.id).frame,ordinary.frame);
  assert.deepEqual([remote,note],graph.nodes.slice(1));
});

test('a collection includes visible bounds of an ordinary nested group when it expands',()=>{
  const ordinary={id:'ordinary',label:'Ordinary',color:'slate',nodeIds:['member'],parentId:'stack',frame:frame(30,35,140,90)};
  const graph={...emptyGraph(),nodes:[node('member',40,45),node('outside',400,45),
    {...node('note',400,45),note:{style:'bubble',anchor:{kind:'group',id:ordinary.id}}}],
    groups:[group('stack',[],frame(0,0,200,150)),ordinary]};
  const visible=collections.projectGraphCollections(graph,new Set(['stack']));
  const [member,outside,note]=visible.nodes,outer=visible.groups.find(item=>item.id==='stack').frame;
  assert.equal(intersects(note,outside),false);
  assert.equal(intersects(outer,outside),false);
  assert.ok(note.x+note.width<=outer.x+outer.width);
  const ordinaryFrame=visible.groups.find(item=>item.id===ordinary.id).frame;
  assert.deepEqual([ordinaryFrame.width,ordinaryFrame.height],[ordinary.frame.width,ordinary.frame.height]);
  assert.equal(note.x-member.x,360);
});

test('packing selected child cards preserves both subtrees and detached note anchors',()=>{
  const graph=fixture();
  graph.groups.push(group('side_c',['blocker'],frame(700,100,280,140)));
  graph.nodes.push({...node('note',310,60),note:{style:'bubble',anchor:{kind:'node',id:'left'}}});
  const packed=collections.collectionOperations({...identity,graph},{id:'merged',collectionIds:['outer_c','side_c']});
  const next=apply(graph,packed.ops);
  assert.equal(next.groups.find(g=>g.id==='outer_c').parentId,'merged');
  assert.equal(next.groups.find(g=>g.id==='side_c').parentId,'merged');
  assert.equal(next.groups.find(g=>g.id==='inner_c').parentId,'outer_c');
  assert.deepEqual(collections.projectGraphCollections(next).nodes.map(n=>n.collectionId),['merged']);
  const all=collections.createCollectionProjection(next);
  const moved=apply(next,collections.collectionMoveOperations({...identity,graph:next},all,'merged',{x:23,y:42}));
  assert.equal(moved.nodes.find(n=>n.id==='note').x,333);
  assert.equal(moved.nodes.find(n=>n.id==='note').y,102);
  const action=compileAction(project(graph),'graph.collection.create',{
    documentId:identity.id,id:'merged',collectionIds:['outer_c','side_c'],
  });
  assert.deepEqual(apply(graph,action.ops),next);
});
