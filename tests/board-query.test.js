import test from 'node:test';
import assert from 'node:assert/strict';
import {queryBoard} from '../public/core/automation-actions.js';
import {planBoardAction} from '../public/core/board-automation.js';
import {normalizeVisualBoard} from '../public/core/visual-board.js';
import {updateBoardTags} from '../public/board/board-tags.js';
import {mergeBoard} from '../public/collaboration.js';

const rect = {x:0,y:0,w:140,h:80};
const group = {id:'group',kind:'frame',title:'关卡',...rect};
const card = {id:'card',kind:'note',text:'门锁',parentId:'group',tags:['机关','待审'],...rect};
const line = (id,from,to,direction='forward')=>({id,kind:'edge',from,to,direction});
const items = [
  group,card,{...group,id:'nested',title:'室内',parentId:'group'},
  {id:'photo',kind:'media',assetId:'a_'+'a'.repeat(32),mime:'image/gif',name:'Lock.gif',parentId:'nested',tags:['待审'],...rect},
  {id:'video',kind:'videoLink',url:'https://example.org/a.mp4',parentId:'nested',...rect},
  {id:'ink',kind:'stroke',width:2,color:'#123456',points:[[12,-2],[15,8,.7]],tags:['机关']},
  {...line('a','card','photo'),label:'开门',tags:['机关']},line('b','photo','video','both'),
  line('c','video','card'),line('d','video','ink','none'),line('e','ink','ink'),
];
const projectOf = elements=>({revision:7,pages:[],resources:[{id:'board',name:'设计',type:'visualBoard',board:normalizeVisualBoard({version:1,elements})}]});
const project = projectOf(items);
const read = args=>queryBoard(project,{resourceId:'board',...args});
const ids = args=>read(args).elements.map(item=>item.id);

test('board reads return complete detached elements of every kind and compact ink on demand',()=>{
  for (const item of items) assert.deepEqual(read({elementId:item.id}).elements,[item]);
  const full=read({elementId:'ink'});
  full.elements[0].points[0][1]=9999;
  const [ink]=read({kinds:['stroke'],format:'summary'}).elements;
  assert.deepEqual(ink.bounds,{x:12,y:-2,w:3,h:10});
  assert.equal(ink.pointCount,2);
  assert.ok(!('points' in ink));
  assert.deepEqual(ids({elementIds:['ink','photo']}),['photo','ink']);
  assert.deepEqual(ids({query:'LOCK'}),['photo']);
  assert.deepEqual(ids({query:'开门'}),['a']);
  assert.deepEqual(ids({kinds:['frame']}),['group','nested']);
});

test('frame hierarchy, internal edges and tag facets compose without unrelated members',()=>{
  assert.deepEqual(ids({frameId:'group'}),['group','card','nested','photo','video','a','b','c']);
  assert.deepEqual(ids({frameId:'group',recursive:false}),['group','card','nested']);
  assert.deepEqual(ids({frameId:'nested'}),['nested','photo','video','b']);
  assert.deepEqual(ids({tags:['待审','机关']}),['card']);
  assert.deepEqual(ids({tags:['待审','机关'],tagMode:'any'}),['card','photo','ink','a']);
  assert.deepEqual(ids({frameId:'group',tags:['机关'],kinds:['edge']}),['a']);
  assert.deepEqual(read({format:'tags',frameId:'group'}).tags,[{tag:'机关',count:2},{tag:'待审',count:2}]);
  const first=read({format:'tags',limit:1});
  assert.equal(first.nextOffset,1);
  assert.deepEqual(read({format:'tags',offset:first.nextOffset,expectedRevision:first.revision}).tags,[{tag:'待审',count:2}]);
  assert.throws(()=>read({expectedRevision:6,offset:1}),{code:'STALE_REVISION'});
});

test('relation traversal respects arrows and shortest paths, returning edges and nodes once even in cycles',()=>{
  assert.deepEqual(read({connectedTo:'card',direction:'out'}).distances,{card:0,a:1,photo:1});
  assert.deepEqual(read({connectedTo:'card',direction:'in'}).distances,{card:0,c:1,video:1});
  assert.deepEqual(read({connectedTo:'card'}).distances,{card:0,a:1,photo:1,c:1,video:1});
  const walk=read({connectedTo:'card',direction:'out',depth:8});
  assert.deepEqual(walk.distances,{card:0,photo:1,a:1,b:2,video:2,c:3,ink:3,d:3,e:4});
  assert.deepEqual(walk.elements.map(item=>item.id),['card','photo','a','video','b','ink','c','d','e']);
  assert.deepEqual(ids({connectedTo:'ink',direction:'out',depth:2,kinds:['media']}),['photo']);
  assert.deepEqual(ids({connectedTo:'card',direction:'out',depth:4,tags:['机关']}),['card','a','ink']);
});

test('malformed board and traversal targets are rejected and never silently broaden a query',()=>{
  for (const args of [{frameId:'card'},{resourceId:'no'},{pageId:'p'},{elementId:'unknown'},{elementId:'ink',elementIds:['a']},
    {connectedTo:'missing'},{depth:2},{direction:'out'},{direction:'sideways',connectedTo:'card'},{recursive:false},
    {kinds:['gift']},{tags:[' ']},{tags:[]},{tagMode:'any'},{limit:0},{limit:101},{includeSecrets:true}])
    assert.throws(()=>read(args),JSON.stringify(args));
  assert.throws(()=>queryBoard({...project,pages:[{kind:'board',id:'p',archived:true,resourceId:'board'}]},{pageId:'p'}));
});

test('tag edits preserve unrelated tags, are atomic at limits, and work on every element including edges',()=>{
  const selected=new Set(items.map(item=>item.id));
  const next=updateBoardTags(items,selected,'  参考  ');
  assert.deepEqual(next[1].tags,['机关','待审','参考']);
  assert.deepEqual(normalizeVisualBoard({version:1,elements:next}).elements,next);
  assert.equal(updateBoardTags(next,selected,'参考'),next);
  assert.deepEqual(updateBoardTags(next,selected,'参考',true),items);
  assert.deepEqual(normalizeVisualBoard({version:1,elements:[{...group,tags:['é','e\u0301']}]}).elements[0].tags,['é']);
  for (const tags of ['bad',[false],['a\nb'],['x'.repeat(33)],Array(13).fill('a')])
    assert.throws(()=>normalizeVisualBoard({version:1,elements:[{...group,tags}]}));
  assert.throws(()=>updateBoardTags([group,{...card,tags:Array.from({length:12},(_,i)=>String(i))}],selected,'越界'));
  assert.equal(group.tags,undefined);
  const patch=tags=>planBoardAction(project,{resourceId:'board',operations:[{type:'element:update',elementId:'card',patch:{tags}}]}).ops[0].upsert[0];
  assert.deepEqual(patch(['标签']).tags,['标签']);
  assert.ok(!('tags' in patch(null)));
});

test('board tags match page tag spelling rules in queries, counts and edits',()=>{
  const source=projectOf([{...group,tags:['Ａrt','art']},{...card,tags:['ART']}]);
  const elements=source.resources[0].board.elements;
  const selected=new Set(['group','card']);
  const query=args=>queryBoard(source,{resourceId:'board',...args});
  assert.deepEqual(query({format:'tags'}).tags,[{tag:'Ａrt',count:2}]);
  assert.deepEqual(query({tags:['art']}).elements.map(el=>el.tags),[['Ａrt'],['ART']]);
  assert.equal(query({query:'ＡＲＴ'}).filteredCount,2);
  assert.equal(updateBoardTags(elements,selected,'art'),elements);
  assert.ok(updateBoardTags(elements,selected,'art',true).every(item=>!item.tags));
});

test('concurrent tag additions, removals and undo keep other users’ edits',()=>{
  const board=tags=>({version:1,elements:[{...group,...(tags.length?{tags}:{})}]});
  const merge=(base,remote,local)=>mergeBoard(board(base),board(remote),board(local)).elements[0].tags;
  assert.deepEqual(merge([],['A'],['B']),['A','B']);
  assert.deepEqual(merge([],['Ａ'],['a']),['Ａ']);
  assert.deepEqual(merge(['A'],['A','B'],[]),['B']);
  assert.deepEqual(merge(['A'],[],['A','B']),['B']);
  assert.equal(merge(['A','B'],['A'],['B']),undefined);
  const full=Array.from({length:12},(_,i)=>String(i));
  assert.throws(()=>merge([],full,['A']),/12/);
});

test('large board queries bound response bytes without losing stroke samples or skipping rows',()=>{
  const stroke={...items[5],points:Array.from({length:2048},(_,i)=>[i/7,i/3,(i%101)/101])};
  const source=projectOf(Array.from({length:7},(_,i)=>({...stroke,id:'s'+i})));
  let offset=0;
  const found=[];
  do {
    const reply=queryBoard(source,{resourceId:'board',limit:100,offset,expectedRevision:7});
    assert.ok(Buffer.byteLength(JSON.stringify(reply))<256*1024);
    assert.ok(reply.elements.length<7);
    for (const item of reply.elements) { assert.equal(item.points.length,2048); found.push(item.id); }
    offset=reply.nextOffset;
  } while (offset!==null);
  assert.deepEqual(found,['s0','s1','s2','s3','s4','s5','s6']);
  const many=projectOf(Array.from({length:20000},(_,i)=>({...group,id:'f'+i,...(i && {parentId:'f'+(i-1)})})));
  const last=queryBoard(many,{resourceId:'board',frameId:'f0',offset:19998});
  assert.equal(last.filteredCount,20000);
  assert.equal(last.nextOffset,null);
  assert.deepEqual(last.elements.map(item=>item.id),['f19998','f19999']);
});
