import test from 'node:test';
import assert from 'node:assert/strict';
import {createInkProcessor,refineInk,sampleInk} from '../public/board/board-ink.js';
import {normalizeVisualBoard,VISUAL_BOARD_LIMITS} from '../public/core/visual-board.js';

const pencil={mode:'natural',pen:'pencil',zoom:1,width:4};
const points=Array.from({length:60},(_,i)=>[i*2,i%2?1:-1,i%2?.45:.55]);
test('natural and soft ink attenuate hand jitter while retaining endpoints, corners and pressure',()=>{
  const variation=path=>path.slice(1).reduce((sum,p,i)=>sum+Math.abs(p[1]-path[i][1]),0);
  const copy=structuredClone(points);
  assert.deepEqual(refineInk(points,{...pencil,mode:'raw'}),points);
  for (const mode of ['natural','soft']) {
    const path=refineInk(points,{...pencil,mode});
    assert.deepEqual([path[0].slice(0,2),path.at(-1).slice(0,2)],[[0,-1],[118,1]]);
    assert.ok(variation(path)<variation(points)*.5);
    assert.ok(path[0][2]<.1&&path.at(-1)[2]<.1&&path[Math.floor(path.length/2)][2]>.4);
    const turn=refineInk([[0,0,.4],[60,0,.6],[60,60,.8]],{...pencil,mode});
    assert.ok(turn.some(([x,y])=>Math.hypot(x-60,y)<6));
  }
  assert.deepEqual(points,copy);
  assert.deepEqual(refineInk([[1,2,.7]],pencil),[[1,2,.7]]);
  const flat=[[1,2,.5],[3,3,.5],[6,2,.5]];
  for (const pen of ['marker','highlighter']) assert.ok(refineInk(flat,{...pencil,pen}).every(p=>p[2]===.5));
});

test('dense coalesced pen samples stay inside board limits at every zoom and retain the last point',()=>{
  const gesture={samples:[[0,0,.3]],options:pencil};
  for(let i=1;i<=9000;i++) sampleInk(gesture,i*2,i%3,.7);
  sampleInk(gesture,190000,-110000,0,true);
  for (const zoom of [.001,.5,1,4]) {
    const path=refineInk(gesture.samples,{...pencil,zoom});
    assert.ok(path.length<=VISUAL_BOARD_LIMITS.strokePoints);
    assert.deepEqual(path[0].slice(0,2),[0,0]);
    assert.deepEqual(path.at(-1).slice(0,2),[100000,-100000]);
    normalizeVisualBoard({version:1,elements:[{kind:'stroke',id:'s',points:path,width:4,color:'#123456'}]});
  }
});

test('preview coalesces work, ignores late results and switches to synchronous refinement after worker failure',t=>{
  const original=globalThis.Worker;
  t.after(()=>{if(original)globalThis.Worker=original;else delete globalThis.Worker;});
  let worker,jobs=0,ended=0;
  globalThis.Worker=class {
    constructor(){worker=this;}
    postMessage({samples,options}){this.send=()=>this.onmessage({data:refineInk(samples,options)});jobs++;}
    terminate(){ended++;}
  };
  const make=()=>({mode:'stroke',samples:structuredClone(points),options:pencil,stroke:{}});
  let active=make();
  const processor=createInkProcessor(()=>active,()=>{});
  processor.update(active);processor.update(active);
  assert.equal(jobs,1);
  const old=active;
  processor.update(old,true);
  const committed=old.refined;
  active=make();
  worker.send();
  assert.equal(old.refined,committed);
  assert.deepEqual(old.stroke.points,refineInk(points,pencil));
  assert.equal(active.refined,undefined);
  processor.update(active);worker.send();processor.update(active);
  assert.equal(active.stroke.points,active.refined.points);
  sampleInk(active,128,3,.7);
  processor.update(active);worker.onerror();processor.update(active);
  assert.deepEqual(active.stroke.points,refineInk(active.samples,pencil));
  processor.destroy();
  assert.equal(ended,1);
});
