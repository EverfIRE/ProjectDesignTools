import test from 'node:test';
import assert from 'node:assert/strict';
import {beginEdgeRoute,edgeGeometry,edgeRoutePatch,routeHandles} from '../public/edge-geometry.js';
import {boardNode,boundsOf,marqueeIntersects,connectionGeometry,connectionPoints,hitTest,pinAt} from '../public/board/board-geometry.js';
import {normalizeVisualBoard} from '../public/core/visual-board.js';
import {mergeBoard,rebaseShared} from '../public/collaboration.js';
import {createResource} from '../public/core/resources.js';
import {collectProjectResources} from '../public/core/resource-index.js';
import {exportStandaloneResource,parseStandaloneResourceFile} from '../public/resource-import.js';

const note = (id,x) => ({kind:'note',id,text:'',x,y:0,w:160,h:100});
const left = note('a',0), right = note('b',420), third = note('c',820);
const edge = {id:'e',kind:'edge',from:'a',to:'b'};
const board = (...edges) => ({version:1,elements:[left,right,third,...edges]});
const index = new Map([left,right,third].map(n=>[n.id,n]));

test('board attachments and drags use graph geometry, including off-card paths and their labels',()=>{
  assert.equal(pinAt(left,{x:80,y:0},1),'top');
  assert.equal(pinAt(left,{x:80,y:50},1),'auto');
  for(const lineType of ['straight','curve','polyline','auto']){
    const link = {...edge,lineType,label:'依赖'};
    const path = connectionGeometry(link,index);
    const graph = edgeGeometry({...link,source:'a',target:'b'},[left,right].map(boardNode));
    assert.deepEqual(path,graph);
    assert.equal(edgeRoutePatch(link,path,beginEdgeRoute(link,path),{x:290,y:320}),null);
    const handle=routeHandles(link,path,1)[0];
    const target={x:handle.x,y:320};
    const adjusted={...link,...edgeRoutePatch(link,path,beginEdgeRoute(link,path,0),target)};
    const route=connectionGeometry(adjusted,index);
    assert.equal(hitTest(board(adjusted).elements,target,4),adjusted);
    assert.ok(boundsOf([adjusted],index).h>=269);
    assert.ok(connectionPoints(route).some(p=>p.y>318));
  }
});

test('board links retain all graph formatting across JSON, library, and validation, without rewriting old links',()=>{
  const link = {...edge,sourcePort:'right',targetPort:'left',label:'引用关系',style:'dashed',direction:'both',lineType:'curve',
    stroke:'#123456',bend:null,waypoints:[],curveControls:[{x:56,y:50},{x:-56,y:50}]};
  assert.deepEqual(normalizeVisualBoard(board(edge)),board(edge));
  const resource = createResource('visualBoard',{name:'白板',board:board(link)});
  assert.deepEqual(parseStandaloneResourceFile('a.json',exportStandaloneResource(resource)).board,board(link));
  const [entry] = collectProjectResources({pages:[],resources:[resource]});
  assert.ok(entry.searchText.includes(link.label));
  assert.deepEqual(entry.preview.elements.at(-1),link);
  for(const patch of [{stroke:'red'},{lineType:'x'},{style:'x'},{direction:'x'},{sourcePort:'x'},
      {curveControls:[{}]},{bend:{x:1e6,y:0}},{label:'x'.repeat(2049)}]){
    assert.throws(()=>normalizeVisualBoard(board({...edge,...patch})));
  }
});

test('competing changes to a link reject a stale gesture, while unrelated fields and new text merge',()=>{
  const remote = {...edge,label:'甲',style:'thick',from:'c'};
  const local = {...edge,label:'乙',direction:'both',targetPort:'top'};
  const merged = mergeBoard(board(edge),board(remote),board(local));
  assert.deepEqual(merged,board({...remote,label:'甲乙',direction:'both',targetPort:'top'}));
  assert.throws(()=>mergeBoard(board(edge),board(remote),board({...edge,sourcePort:'left'})),/冲突/);
  assert.throws(()=>mergeBoard(board(edge),board(remote),board()),/协作者/);
  assert.throws(()=>mergeBoard(board(edge),board({...edge,lineType:'straight'}),board({...edge,bend:{x:2,y:2}})),/冲突/);
  const project = {revision:2,resources:[{id:'r',board:board(remote)}]};
  const op = {kind:'resource:board-edit',resourceId:'r',expectedRevision:1,upsert:[local],remove:[]};
  const request = {ops:[op],context:{sharedBoard:true},boardBefore:[edge]};
  assert.deepEqual(rebaseShared(project,request).ops[0].upsert,[merged.elements.at(-1)]);
  assert.throws(()=>rebaseShared(project,{...request,ops:[{...op,upsert:[],remove:['e']}]}),/协作者/);
});

test('marquee selects touching edges of cards, ink, routes, labels and arrows without empty bounding regions',()=>{
  const hit=(item,x,y,w=1,h=1)=>marqueeIntersects(item,{x,y,w,h},index);
  for(const kind of ['note','media','frame']){
    assert.ok(hit({...left,kind},160,50));
    assert.ok(!hit({...left,kind},161,50));
  }
  const stroke={kind:'stroke',points:[[0,0],[100,100]],width:10};
  assert.ok(hit(stroke,40,50,10,1));
  assert.ok(!hit(stroke,0,90));
  assert.ok(!hit(stroke,-5,-5));
  assert.ok(hit({...stroke,points:[[0,0]]},-6,0));
  const line={...edge,lineType:'straight'};
  assert.ok(hit(line,250,51));
  assert.ok(!hit(line,250,55));
  assert.ok(hit({...line,label:'说明'},280,60));
  assert.ok(hit(line,409,53));
  assert.ok(!hit({...line,direction:'none'},409,53));
  for(const lineType of ['curve','polyline']){
    const link={...edge,lineType}, path=connectionGeometry(link,index);
    const grip=routeHandles(link,path,1)[0],point={x:Math.round(grip.x),y:300};
    const bent={...link,...edgeRoutePatch(link,path,beginEdgeRoute(link,path,0),point)};
    assert.ok(hit(bent,point.x,299,2,2));
    assert.ok(!hit(bent,point.x,70));
  }
});

test('tiny marquee contacts include curved stroke thickness, one-point ink, nested frames and reverse arrows',()=>{
  const touch=(item,x,y)=>marqueeIntersects(item,{x,y,w:.0001,h:.0001},index);
  const curve={...edge,lineType:'curve',curveControls:[{x:86,y:.4},{x:-86,y:.4}]};
  assert.equal(touch(curve,290,51.2999),true);
  assert.equal(touch(curve,290,51.3001),false);
  assert.equal(touch({...edge,lineType:'straight',direction:'both'},171,53),true);
  assert.equal(touch({...edge,lineType:'straight',direction:'forward'},171,53),false);
  for(const points of [[[10,20]],[[10,20],[10,20]],[[10,20],[10.001,20]]]){
    const ink={kind:'stroke',width:4,points};
    assert.equal(touch(ink,10,22),true);
    assert.equal(touch(ink,10,22.0001),false);
  }
  const outer={...left,kind:'frame'},inner={...outer,id:'inner',parentId:outer.id,x:20,y:20,w:70,h:60};
  assert.equal(touch(outer,90,45),true);
  assert.equal(touch(inner,90,45),true);
  assert.equal(touch(inner,90.0001,45),false);
});

test('independent front and back grips preserve the other half, including reversed routes and legacy arcs',()=>{
  for(const lineType of [undefined,'auto','straight','polyline','curve']){
    const link = lineType?{...edge,lineType}:edge;
    const drag = (item,segment,dy)=>{
      const path=connectionGeometry(item,index);
      const handle=routeHandles(item,path,1).find(p=>p.segment===segment);
      assert.ok(handle);
      const gesture=beginEdgeRoute(item,path,segment);
      const patch=edgeRoutePatch(item,path,gesture,{x:handle.x,y:handle.y+dy});
      return normalizeVisualBoard(board({...item,...patch})).elements.at(-1);
    };
    const first=drag(link,0,-60), second=drag(first,1,60);
    const a=connectionGeometry(first,index), b=connectionGeometry(second,index);
    if(a.points){
      assert.deepEqual(b.points.slice(0,3),a.points.slice(0,3));
      assert.notDeepEqual(b.points[3],a.points[3]);
    }else{
      assert.deepEqual(b.curves[0],a.curves[0]);
      assert.notDeepEqual(b.curves[1],a.curves[1]);
    }
    const reversed={...second,from:second.to,to:second.from,
      curveControls:second.curveControls?.slice().reverse()??null,waypoints:second.waypoints.slice().reverse()};
    const points=connectionPoints(connectionGeometry(reversed,index)).reverse(), original=connectionPoints(b);
    assert.equal(points.length,original.length);
    for(const [i,p] of points.entries())assert.ok(Math.hypot(p.x-original[i].x,p.y-original[i].y)<.001);
  }
});

test('a segment grip repairs a historical cusp and keeps a common tangent even after extreme drags',()=>{
  let link={...edge,lineType:'curve',curveControls:[{x:20,y:0},{x:-20,y:40},{x:0,y:0},{x:35,y:10},{x:-24,y:0}]};
  for(const segment of [0,1]){
    const path=connectionGeometry(link,index);
    const patch=edgeRoutePatch(link,path,beginEdgeRoute(link,path,segment),{x:segment?-1e6:1e6,y:200});
    const [start,before,,after,end]=patch.curveControls;
    assert.ok(Math.abs(before.x*after.y-before.y*after.x)<1e-6);
    assert.ok(before.x*after.x+before.y*after.y<0);
    assert.ok(start.x>=0&&end.x<=0);
    link=normalizeVisualBoard(board({...link,...patch})).elements.at(-1);
  }
});
