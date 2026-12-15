import test from 'node:test';
import assert from 'node:assert/strict';
import {formatBoardText,textValue} from '../public/board/board-text.js';
import {connectionGeometry,labelBox,hitTest} from '../public/board/board-geometry.js';
import {normalizeVisualBoard} from '../public/core/visual-board.js';
import {mergeBoard} from '../public/collaboration.js';
import {planBoardAction} from '../public/core/board-automation.js';
import {compressBoardMove,expandBoardMove} from '../public/core/collaboration-updates.js';
import {createResource} from '../public/core/resources.js';
import {collectProjectResources} from '../public/core/resource-index.js';
import {exportStandaloneResource,parseStandaloneResourceFile} from '../public/resource-import.js';

const note={kind:'note',id:'a',x:0,y:0,w:150,h:100,text:'便签'};
const plain={...note,id:'b',x:500,plain:true,text:'大标题'};
const frame={kind:'frame',id:'c',x:0,y:300,w:500,h:400,title:'分组'};
const edge={kind:'edge',id:'e',from:'a',to:'b',label:'注释'};
const style={fontSize:36,fontFamily:'serif',fontWeight:700,fontStyle:'italic',textAlign:'right',textColor:'#333333',textDecoration:'underline'};
const board=(...elements)=>({version:1,elements});

test('board text styles persist across JSON, resource preview and validation without rewriting old elements',()=>{
  const old=board(note,frame);
  assert.deepEqual(normalizeVisualBoard(old),old);
  const data=board(...[note,plain,frame,edge].map(item=>({...item,...style})));
  const resource=createResource('visualBoard',{name:'白板',board:data});
  assert.deepEqual(parseStandaloneResourceFile('a.json',exportStandaloneResource(resource)).board,data);
  const [entry]=collectProjectResources({pages:[],resources:[resource]});
  assert.deepEqual(entry.preview.elements,data.elements);
  assert.match(entry.summary,/1 段文字 · 1 张便签/);
  assert.ok(entry.searchText.includes(plain.text));
  for(const patch of [{fontSize:7},{fontSize:129},{fontSize:12.5},{fontSize:'16'},{fontWeight:800},
    {textColor:'red'},{plain:1},{fontStyle:'italic;background:red'},{fontFamily:'toString'},{textAlign:'start'},{textDecoration:[]}]){
    assert.throws(()=>normalizeVisualBoard(board({...note,...patch})));
  }
});

test('board text reset, size, independent style merges and conflicting styles',()=>{
  assert.equal(formatBoardText(note,'reset'),note);
  assert.equal(textValue(plain,'fontSize'),24);
  assert.deepEqual(formatBoardText({...plain,...style},'reset'),plain);
  const large=formatBoardText(note,'fontSize',128);
  assert.ok(large.h>=192&&large.w>=128);
  const base=board(note),remote=board({...note,fontSize:36,text:'新内容'});
  assert.deepEqual(mergeBoard(base,remote,board({...note,x:30,fontStyle:'italic'})),
    board({...remote.elements[0],x:30,fontStyle:'italic'}));
  assert.throws(()=>mergeBoard(base,remote,board({...note,fontSize:42})),/文字格式.*冲突/);
  assert.deepEqual(mergeBoard(base,remote,board({...note,fontSize:36})),remote);
});

test('board text retains move compression but formatting requires a full patch',()=>{
  const el={...plain,...style};
  const project={revision:3,resources:[{id:'board',board:board(el)}]};
  const op={kind:'resource:board-edit',expectedRevision:3,resourceId:'board',upsert:[{...el,x:32}],remove:[]};
  assert.deepEqual(expandBoardMove(project,compressBoardMove(project,op)),op);
  assert.equal(compressBoardMove(project,{...op,upsert:[{...el,fontSize:24}]}),undefined);
});

test('board text automation can set and clear formatting on a note without changing its contents',()=>{
  const patch=(item,changes)=>planBoardAction(
    {revision:1,resources:[{id:'r',type:'visualBoard',board:board(item)}]},
    {resourceId:'r',operations:[{type:'element:update',elementId:item.id,patch:changes}]}
  ).ops[0].upsert[0];
  const formatted=patch(plain,style);
  assert.deepEqual(formatted,{...plain,...style});
  assert.deepEqual(patch(formatted,Object.fromEntries(Object.keys(style).map(key=>[key,null]))),plain);
  assert.throws(()=>patch(plain,{fontSize:0}),/字号/);
});

test('board text scales the hit area of a large connector label',()=>{
  const index=new Map([[note.id,note],[plain.id,plain]]);
  const path=connectionGeometry(edge,index),large={...edge,fontSize:70};
  const before=labelBox(edge,path),after=labelBox(large,path);
  assert.ok(after.h>before.h&&after.w>before.w);
  const p={x:path.label.x,y:path.label.y+before.h};
  assert.equal(hitTest([note,plain,large],p,1),large);
  assert.ok(!hitTest([note,plain,edge],p,1));
});
