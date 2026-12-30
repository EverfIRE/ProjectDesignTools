import test from 'node:test';
import assert from 'node:assert/strict';
import {beginScale,scaleElements,scaleGroup} from '../public/board/board-selection.js';
import {normalizeVisualBoard} from '../public/core/visual-board.js';

const frame = {id:'f',kind:'frame',x:0,y:0,w:500,h:400,title:'Group'};
const card = {id:'a',kind:'note',x:60,y:50,w:200,h:120,text:'Note',parentId:'inner',tags:['A']};
const second = {...card,id:'b',x:200,y:160,plain:true};
const ink = {id:'s',kind:'stroke',color:'#123456',width:4,points:[[100,140],[135,156,.9]],parentId:'inner'};
const link = {id:'ab',kind:'edge',from:'a',to:'b',label:'关联',bend:{x:10,y:20},waypoints:[{x:5,y:5}],
  curveControls:[{x:-20,y:2},{x:40,y:-10}]};
const outside = {id:'other',kind:'note',x:800,y:0,w:160,h:100,text:'Untouched'};
const cross = {...link,id:'cross',to:'other'};
const elements=[card,second,ink,link,cross,outside,{...frame,id:'inner',x:30,y:20,w:420,h:350,parentId:'f'},frame];
const selected = new Set(['a','f','cross']);
const group=scaleGroup(elements,selected);

test('uniform resize carries nested children once, preserves pressure, and scales internal routes only',()=>{
  const before=structuredClone(elements);
  const data=beginScale(elements,group,'se');
  const {elements:scaled,factor}=scaleElements(elements,data,250,200);
  assert.equal(factor,1.5);
  assert.deepEqual(scaled[0],{...card,x:90,y:75,w:300,h:180,fontSize:24});
  assert.equal(scaled[1].fontSize,36);
  assert.deepEqual(scaled[2],{...ink,width:6,points:[[150,210],[202.5,234,.9]]});
  assert.deepEqual(scaled[3],{...link,fontSize:21,bend:{x:15,y:30},waypoints:[{x:7.5,y:7.5}],
    curveControls:[{x:-30,y:3},{x:60,y:-15}]});
  assert.equal(scaled[4],cross);
  assert.equal(scaled[5],outside);
  assert.deepEqual(scaled.at(-1),{...frame,w:750,h:600,fontSize:21});
  assert.deepEqual(elements,before);
  assert.deepEqual(normalizeVisualBoard({version:1,elements:scaled}).elements,scaled);
  assert.equal(scaleElements(elements,data,0,0).elements,elements);
});

test('all four opposite anchors are fixed and size constraints apply to the whole selection',()=>{
  for (const corner of ['se','sw','ne','nw']) {
    const data=beginScale(elements,group,corner);
    const {elements:scaled,box,factor,limited}=scaleElements(elements,data,-data.vx,-data.vy);
    assert.equal(factor,1/3);
    assert.equal(limited,true);
    assert.equal(scaled[0].h,40);
    assert.ok(Math.abs((scaled[1].x-scaled[0].x)-(second.x-card.x)*factor)<1e-9);
    assert.ok(Math.abs(box.x+(data.x?box.w:0)-data.x)<1e-9);
    assert.ok(Math.abs(box.y+(data.y?box.h:0)-data.y)<1e-9);
    normalizeVisualBoard({version:1,elements:scaled});
  }
  assert.equal(scaleGroup(elements,new Set(['f'])),null);
  assert.equal(scaleGroup(elements,new Set(['ab','cross'])),null);
});

test('a shared factor respects edge offsets, stroke widths and world limits',()=>{
  const pair=[{...outside,x:99500},{kind:'stroke',color:ink.color,id:'other_ink',points:[[99900,0,.5]],width:75}];
  const scale=items=>{
    const group=scaleGroup(items,new Set(items.map(el=>el.id)));
    const result=scaleElements(items,beginScale(items,group,'se'),30000,30000);
    normalizeVisualBoard({version:1,elements:result.elements});
    return result;
  };
  assert.equal(scale(pair).factor,1.25);
  assert.equal(scale([pair[0],{...pair[1],width:95}]).elements[1].width,100);
  assert.equal(scale([...elements,{...link,id:'big',bend:{x:180000,y:1}}]).factor,200000/180000);
});
