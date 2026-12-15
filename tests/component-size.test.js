import test from 'node:test';
import assert from 'node:assert/strict';
import {COMPONENT_RESIZE_HANDLES,normalizeComponentSize,componentSizeSignature,resizeComponentSize,createResizeRequest,assertResizeRequest,prepareComponentResize} from '../public/core/component-size.js';

const origin=()=>({workspace:'workspace_a',projectId:'project_a',pageId:'page_a',view:'edit',localId:'session_a'});
const items=()=>[{id:'block_a',span:6,content:'原文',docId:'resource_a'},{id:'block_b',span:6,height:180,content:'第二块'}];
const request=()=>createResizeRequest(items(),'block_a',{span:7,height:220},origin());
const adapters=(getItems=items,getContext=origin)=>({getItems,getContext,isEditable:()=>true});

test('all eight handles resize only their own axes with physical edge directions',()=>{
 const expected={n:{span:6,height:160},ne:{span:8,height:160},e:{span:8,height:200},se:{span:8,height:240},s:{span:6,height:240},sw:{span:4,height:240},w:{span:4,height:200},nw:{span:4,height:160}};
 for(const handle of COMPONENT_RESIZE_HANDLES)assert.deepEqual(resizeComponentSize({span:6,height:200},{handle,dx:200,dy:40,columnWidth:100,measuredHeight:500}),expected[handle]);
});

test('column snapping is based on the original column pitch and remains integer at both limits',()=>{
 const resize=dx=>resizeComponentSize({span:5,height:90},{handle:'e',dx,columnWidth:102});
 assert.equal(resize(50).span,5);assert.equal(resize(52).span,6);
 assert.equal(resize(-52).span,4);assert.equal(resize(-99999).span,1);assert.equal(resize(99999).span,12);
 for(let delta=-2000;delta<=2000;delta+=13){const {span}=resize(delta);assert.ok(Number.isInteger(span)&&span>=1&&span<=12);}
});

test('auto height measures only on a vertical change, and height clamps to actual supported pixels',()=>{
 assert.deepEqual(resizeComponentSize({span:4},{handle:'se',dx:100,dy:0,columnWidth:100,measuredHeight:125}),{span:5,height:null});
 assert.deepEqual(resizeComponentSize({span:4},{handle:'s',dy:26.6,measuredHeight:125}),{span:4,height:152});
 assert.equal(resizeComponentSize({span:4},{handle:'n',dy:200,measuredHeight:125}).height,32);
 assert.equal(resizeComponentSize({span:4,height:2000},{handle:'s',dy:1000}).height,2400);
 assert.equal(resizeComponentSize({span:4,height:100},{handle:'s',dy:1,measuredHeight:900}).height,101);
});

test('invalid deltas, handles and measurement are rejected without producing invalid dimensions',()=>{
 for(const options of [{handle:'x'},{handle:'s',dy:NaN},{handle:'e',columnWidth:0},{handle:'e',columnWidth:Infinity},{handle:'s',dy:1},{handle:'s',dy:1,measuredHeight:-1}])assert.throws(()=>resizeComponentSize({span:6},options));
 assert.deepEqual(normalizeComponentSize({span:99,height:-1}),{span:12,height:null});
});

test('layout signature observes order and dimensions while content and references do not conflict',()=>{
 const original=items(),signature=componentSizeSignature(original);
 const contentOnly=structuredClone(original);contentOnly[0].content='更新原文';contentOnly[0].docId='other_resource';contentOnly[0].type='diagram';
 assert.equal(componentSizeSignature(contentOnly),signature);
 assert.equal(componentSizeSignature(original.map(item=>({...item,height:item.height??null}))),signature);
 for(const changed of [original.toReversed(),original.map((item,i)=>i?item:{...item,span:5}),original.map((item,i)=>i?item:{...item,height:32}),original.slice(1)])assert.notEqual(componentSizeSignature(changed),signature);
 for(const changed of [[...original,original[0]],[{id:'bad id',span:1}],[{id:'valid_id',span:2.5}],[{id:'valid_id',span:3,height:31}]])assert.equal(componentSizeSignature(changed),null);
});

test('request contains changed dimensions and layout guards without copying payload or resource identity',()=>{
 const source=items(),context=origin(),before=structuredClone(source),result=createResizeRequest(source,'block_a',{span:6,height:150},context);
 assert.deepEqual(result.patch,{height:150});assert.deepEqual(result.expected,{height:null});
 assert.deepEqual(result.expectedLayout,[{id:'block_a',span:6,height:null},{id:'block_b',span:6,height:180}]);
 assert.equal(JSON.stringify(result).includes('resource_a'),false);assert.equal(JSON.stringify(result).includes('原文'),false);
 context.pageId='another_page';assert.equal(result.origin.pageId,'page_a');assert.deepEqual(source,before);
 assert.equal(createResizeRequest(source,'block_a',{height:null,span:6},origin()),null);
});

test('request validation rejects payload changes, malformed expectations and stale dimension snapshots',()=>{
 for(const patch of [{content:'unexpected'},{span:0},{span:13},{height:31},{height:2401},{height:undefined},{}])assert.throws(()=>createResizeRequest(items(),'block_a',patch,origin()));
 const result=request();assert.equal(assertResizeRequest(result,items(),origin()).id,'block_a');
 for(const changed of [{...result,expected:{span:5,height:null}},{...result,patch:{...result.patch,content:'hidden'}},{...result,expectedLayout:items().toReversed()}])assert.throws(()=>assertResizeRequest(changed,items(),origin()));
});

test('draft and queued writes settle before the final check and content-only updates stay eligible',async()=>{
 let current=items();const order=[];
 const target=await prepareComponentResize(request(),{...adapters(()=>current),flushDrafts:async()=>{order.push('draft');current=current.map(item=>({...item,content:'新文字'}));},flushWrites:async()=>{order.push('writes');}});
 assert.deepEqual(order,['draft','writes']);assert.equal(target.content,'新文字');assert.equal(target.docId,'resource_a');
});

test('final guard rejects stale dimensions, order, route, workspace, session and permissions after awaits',async()=>{
 for(const mutation of ['span','height','order','pageId','workspace','localId','permission','abort','busy']){
  let current=items(),context=origin(),editable=true,busy=false;const abort=new AbortController(),result={...request(),signal:abort.signal};
  await assert.rejects(prepareComponentResize(result,{getItems:()=>current,getContext:()=>context,isEditable:()=>editable,isBusy:()=>busy,flushWrites:async()=>{
   if(mutation==='span')current[1].span=5;else if(mutation==='height')current[1].height=181;else if(mutation==='order')current.reverse();else if(mutation==='permission')editable=false;else if(mutation==='abort')abort.abort();else if(mutation==='busy')busy=true;else context[mutation]='changed';
  }}),undefined,mutation);
 }
});

test('auto reset is an explicit guarded null-height request and a no-op does not write',()=>{
 const source=items(),result=createResizeRequest(source,'block_b',{height:null},origin());
 assert.deepEqual(result.patch,{height:null});assert.deepEqual(result.expected,{height:180});assert.equal(assertResizeRequest(result,source,origin()),source[1]);
 assert.equal(createResizeRequest(source,'block_b',{height:180},origin()),null);
});
