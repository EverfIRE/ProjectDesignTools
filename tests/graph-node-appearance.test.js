import test from 'node:test';
import assert from 'node:assert/strict';
import {autoLayout,createNode,emptyGraph,nodeEditPatch,parseMermaid,serializeMermaid} from '../public/core/graph.js';
import {applyOperations,validateProject} from '../public/core/operations.js';

const docId='diagram';
const project=graph=>validateProject({
  id:'test_graph',name:'Graph',revision:0,
  createdAt:'2026-01-01T00:00:00.000Z',updatedAt:'2026-01-01T00:00:00.000Z',
  documents:[{id:docId,name:'Graph',mode:'graph',source:'',graph}],pages:[],
});

test('adaptive node dimensions follow edits and explicit dimensions remain fixed until auto sizing is restored',()=>{
  const small=createNode('小',10,10,{autoSize:true});
  const big={...small,...nodeEditPatch(small,{label:'较长的说明文字\n带有第二行文字',appearance:{kind:'box',fontSize:30}})};
  assert.ok(big.width>small.width && big.height>small.height);
  const fixed={...big,...nodeEditPatch(big,{width:90,height:44})};
  assert.equal(fixed.autoSize,false);
  const edited={...fixed,...nodeEditPatch(fixed,{label:'又一段更长的编辑结果\n第二行\n第三行'})};
  assert.equal(edited.width,90);
  assert.equal(edited.height,44);
  const fit={...edited,...nodeEditPatch(edited,{autoSize:true})};
  assert.ok(fit.width>90 && fit.height>44);
});

test('low-level node edits maintain the same auto sizing policy as the editor',()=>{
  const node=createNode('主题',0,0,{id:'topic',autoSize:true});
  const graph={...emptyGraph(),nodes:[node]};
  const initial=project(graph);
  const edit=(previous,patch)=>applyOperations(previous,[{kind:'node:update',docId,id:node.id,patch}]);
  const widened=edit(initial,{label:'一个更长的主题文字'}),wide=widened.documents[0].graph.nodes[0];
  assert.ok(wide.width>node.width);
  const fixed=edit(widened,{width:88});
  assert.equal(fixed.documents[0].graph.nodes[0].autoSize,false);
  assert.equal(edit(fixed,{label:'更多新的文字不会修改固定尺寸'}).documents[0].graph.nodes[0].width,88);
});

test('notes forbid edges and become independent when their anchor is deleted',()=>{
  const topic=createNode('主题',0,0,{id:'topic'});
  const note=createNode('备注',15,110,{id:'note',shape:'rounded',note:{style:'bubble',anchor:{kind:'node',id:'topic'}}});
  const graph={...emptyGraph(),nodes:[topic,note]};
  const initial=project(graph);
  const edge={id:'edge',source:'topic',target:'note',label:'',direction:'forward',style:'solid'};
  assert.throws(()=>applyOperations(initial,[{kind:'edge:add',docId,edge}]),/备注节点不能连接/);
  const removed=applyOperations(initial,[{kind:'node:remove',docId,id:'topic'}]);
  assert.deepEqual(removed.documents[0].graph.nodes[0].note,{style:'bubble'});
});

test('Mermaid metadata retains font, side markers, manual sizing and a note anchor',()=>{
  const topic=createNode('主题',0,0,{id:'topic',shape:'hexagon',autoSize:false,appearance:{
    kind:'box',fontFamily:'mono',fontStyle:'italic',textDecoration:'underline',marker:'#d92d20',markerSide:'right',markerShape:'diamond',
  }});
  const note=createNode('备注',20,110,{id:'note',note:{style:'sticky',anchor:{kind:'node',id:'topic'}}});
  const graph={...emptyGraph(),nodes:[topic,note]};
  assert.deepEqual(parseMermaid(serializeMermaid(graph)).graph,graph);
});

function anchoredNotesGraph() {
  const topic=createNode('主题',500,440,{id:'topic'});
  const note=createNode('节点备注',530,605,{id:'note',note:{style:'bubble',anchor:{kind:'node',id:'topic'}}});
  const groupNote=createNode('分组备注',620,540,{id:'group_note',note:{style:'sticky',anchor:{kind:'group',id:'section'}}});
  const section={id:'section',label:'分组',nodeIds:['topic'],color:'slate',frame:{x:450,y:390,width:400,height:340}};
  return {...emptyGraph(),nodes:[topic,note,groupNote],groups:[section]};
}

const positionOf=(graph,id)=>{
  const {x,y}=graph.nodes.find(node=>node.id===id);
  return {x,y};
};

test('coordinate updates carry a node’s attached notes and preserve notes attached to its group',()=>{
  const moved=applyOperations(project(anchoredNotesGraph()),[
    {kind:'node:update',docId,id:'topic',patch:{x:450.5}},
  ]).documents[0].graph;
  assert.deepEqual(positionOf(moved,'note'),{x:480.5,y:605});
  assert.deepEqual(positionOf(moved,'group_note'),{x:620,y:540});
});

test('batch moves carry omitted notes, honor explicit positions and reject stale coordinates',()=>{
  const initial=project(anchoredNotesGraph());
  const move={kind:'nodes:move',docId,positions:[{id:'topic',x:550,y:420}],expected:[{id:'topic',x:500,y:440}]};
  const implicit=applyOperations(initial,[move]).documents[0].graph;
  assert.deepEqual(positionOf(implicit,'note'),{x:580,y:585});
  const explicit=applyOperations(initial,[{
    ...move,positions:[...move.positions,{id:'note',x:720,y:734}],expected:[...move.expected,{id:'note',x:530,y:605}],
  }]).documents[0].graph;
  assert.deepEqual(positionOf(explicit,'note'),{x:720,y:734});
  const stale={...move,expected:[{id:'topic',x:488,y:450}]};
  assert.throws(()=>applyOperations(initial,[stale]),{code:'CONFLICT'});
  assert.deepEqual(positionOf(initial.documents[0].graph,'note'),{x:530,y:605});
});

test('all layout modes preserve note offsets and keep notes next to fixed group frames',()=>{
  const initial=anchoredNotesGraph();
  for (const mode of ['layered','circle','grid']) {
    const next=autoLayout(initial,mode),topic=positionOf(next,'topic');
    assert.notDeepEqual(topic,{x:500,y:440},mode);
    assert.deepEqual(positionOf(next,'note'),{x:topic.x+30,y:topic.y+165},mode);
    assert.deepEqual(positionOf(next,'group_note'),{x:620,y:540},mode);
    assert.deepEqual(next.nodes.map(node=>node.id),['topic','note','group_note'],mode);
  }
});

test('automatic layout fits an anchor and a distant note inside the canvas together',()=>{
  const topic=createNode('主题',-90000,0,{id:'topic'});
  const note=createNode('备注',85000,20,{id:'note',note:{style:'bubble',anchor:{kind:'node',id:'topic'}}});
  const next=autoLayout({...emptyGraph(),nodes:[topic,note]},'grid');
  const after=positionOf(next,'topic'),follower=positionOf(next,'note');
  assert.equal(follower.x-after.x,175000);
  assert.equal(follower.y-after.y,20);
  assert.ok(after.x>=-100000&&follower.x<=100000);
});
