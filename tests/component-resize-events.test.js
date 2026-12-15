import test from 'node:test';
import assert from 'node:assert/strict';
import {mountComponentResize,prepareComponentResize} from '../public/component-resize.js';

class Surface extends EventTarget {
 constructor({dataset={},selectors=[],width=1200,height=200}={}){
  super();this.dataset=dataset;this.selectors=new Set(selectors);this.bounds={left:0,top:0,width,height};this.children=[];this.parentElement=null;this.attrs=new Map();this.capture=new Set();
  const properties=new Map(),classes=new Set();
  this.style={getPropertyValue:name=>properties.get(name)?.[0]||'',getPropertyPriority:name=>properties.get(name)?.[1]||'',setProperty:(name,value,priority='')=>properties.set(name,[String(value),priority]),removeProperty:name=>properties.delete(name)};
  this.classList={add:name=>classes.add(name),remove:name=>classes.delete(name),contains:name=>classes.has(name),toggle:(name,force)=>force?classes.add(name):classes.delete(name)};
 }
 append(child){child.parentElement=this;child.ownerDocument=this.ownerDocument;this.children.push(child);}
 remove(){if(this.parentElement)this.parentElement.children=this.parentElement.children.filter(child=>child!==this);this.parentElement=null;}
 contains(target){for(let current=target;current;current=current.parentElement)if(current===this)return true;return false;}
 closest(selector){for(let current=this;current;current=current.parentElement)if(current.selectors.has(selector))return current;return null;}
 querySelectorAll(selector){return this.children.flatMap(child=>[...(child.selectors.has(selector)?[child]:[]),...child.querySelectorAll(selector)]);}
 querySelector(selector){if(selector.startsWith(':scope > '))return this.children.find(child=>selector.split(', ').some(part=>child.selectors.has(part.replace(':scope > ',''))))||null;return this.querySelectorAll(selector)[0]||null;}
 getBoundingClientRect(){return {...this.bounds,right:this.bounds.left+this.bounds.width,bottom:this.bounds.top+this.bounds.height};}
 setAttribute(name,value){this.attrs.set(name,String(value));}
 getAttribute(name){return this.attrs.get(name)??null;}
 setPointerCapture(id){this.capture.add(id);}
 hasPointerCapture(id){return this.capture.has(id);}
 releasePointerCapture(id){this.capture.delete(id);}
 focus(){this.ownerDocument.activeElement=this;}
}
function emit(surface,type,target,properties={}){
 const event=new Event(type,{cancelable:true});Object.defineProperty(event,'target',{value:target});
 for(const [key,value] of Object.entries(properties))Object.defineProperty(event,key,{value});surface.dispatchEvent(event);return event;
}
function fixture({span=6,height=null,home=false,onResize}={}){
 const view=new EventTarget(),document=new Surface(),frames=new Map();let counter=0;
 view.requestAnimationFrame=callback=>{frames.set(++counter,callback);return counter;};view.cancelAnimationFrame=id=>frames.delete(id);view.getComputedStyle=()=>({columnGap:'20px'});
 document.defaultView=view;document.ownerDocument=document;document.createElement=()=>{const element=new Surface();element.ownerDocument=document;return element;};
 const root=new Surface();root.ownerDocument=document;
 const grid=new Surface({selectors:[home?'.home-module-grid':'#block-grid'],width:1200});root.append(grid);
 const element=new Surface({selectors:['[data-component-size]'],dataset:{componentSize:'block_a',componentSpan:String(span),componentHeight:String(height??'auto'),span:String(span)},height:260});grid.append(element);
 element.style.setProperty('--component-span',span);if(height!=null)element.style.setProperty('--component-height',`${height}px`);
 const body=new Surface({selectors:[home?'.home-module-preview':'.component-size-content'],height:180});element.append(body);
 const handles=Object.fromEntries(['n','ne','e','se','s','sw','w','nw'].map(direction=>{const handle=new Surface({selectors:['[data-resize-handle]'],dataset:{resizeHandle:direction,resizeComponent:'block_a'}});handle.setAttribute('aria-label',`调整组件${direction}，宽度 ${span}/12，高度自动`);element.append(handle);return [direction,handle];}));
 const state={items:[{id:'block_a',span,...(height==null?{}:{height}),content:'保留原文',docId:'resource_original'},{id:'block_b',span:6,height:120}],context:{workspace:'workspace_a',projectId:'project_a',pageId:home?'project_home':'page_a',view:'edit',localId:'session_a'},editable:true,requests:[],errors:[],states:[]};
 const adapters={getItems:()=>state.items,getContext:()=>state.context,isEditable:()=>state.editable};
 const options={root,...adapters,onResize:request=>{state.requests.push(request);return onResize?onResize(request,adapters,state):true;},onError:error=>state.errors.push(error),onStateChange:value=>state.states.push(value),...(home?{gridSelector:'.home-module-grid',contentSelector:':scope > .home-module-preview'}:{})};
 const dispose=mountComponentResize(options),pitch=1220/12;
 const down=(direction='se',extra={})=>emit(root,'pointerdown',handles[direction],{button:0,isPrimary:true,pointerId:7,clientX:500,clientY:500,...extra});
 const move=(dx=0,dy=0,extra={})=>emit(document,'pointermove',handles.se,{pointerId:7,clientX:500+dx,clientY:500+dy,...extra});
 const up=(dx=0,dy=0)=>emit(document,'pointerup',handles.se,{pointerId:7,clientX:500+dx,clientY:500+dy});
 const key=(key,direction='se',extra={})=>emit(document,'keydown',handles[direction],{key,...extra});
 const tick=()=>{const callbacks=[...frames.values()];frames.clear();callbacks.forEach(callback=>callback());};
 return {root,grid,element,body,handles,state,view,document,dispose,options,adapters,pitch,down,move,up,key,tick,frames};
}
const settled=async()=>{await new Promise(resolve=>setImmediate(resolve));};
const savedSize=f=>[f.element.style.getPropertyValue('--component-span'),f.element.style.getPropertyValue('--component-height'),f.element.dataset.componentHeight];

test('corner drag previews measured content dimensions, captures pointer and saves one guarded request',async()=>{
 const f=fixture({onResize:async(request,adapters,state)=>{await prepareComponentResize(request,adapters);state.items=state.items.map(item=>item.id===request.id?{...item,...request.patch}:item);}});
 f.down();assert.equal(f.handles.se.hasPointerCapture(7),true);assert.equal(f.document.activeElement,f.handles.se);
 f.move(f.pitch*2,70);assert.deepEqual(savedSize(f),['8','250px','250']);assert.equal(f.state.requests.length,0);assert.equal(f.state.items[0].span,6);assert.equal(f.state.items[0].height,undefined);
 f.up(f.pitch*2,70);await settled();
 assert.equal(f.state.requests.length,1);assert.deepEqual(f.state.requests[0].patch,{span:8,height:250});assert.deepEqual(f.state.requests[0].expected,{span:6,height:null});
 assert.deepEqual(f.state.items[0],{id:'block_a',span:8,height:250,content:'保留原文',docId:'resource_original'});assert.equal(f.handles.se.hasPointerCapture(7),false);assert.equal(f.frames.size,0);
 f.up(f.pitch*2,70);assert.equal(f.state.requests.length,1);f.dispose();
});

test('all physical edges and corners preview the correct axes; a no-change release does not save',()=>{
 const expectations={n:[6,160],ne:[7,160],e:[7,200],se:[7,240],s:[6,240],sw:[5,240],w:[5,200],nw:[5,160]};
 for(const [direction,[span,height]] of Object.entries(expectations)){
  const f=fixture({height:200});f.down(direction);f.move(f.pitch,40);assert.deepEqual(savedSize(f),[String(span),`${height}px`,String(height)],direction);f.up(f.pitch,40);assert.equal(f.state.requests.length,1);f.dispose();
 }
 const f=fixture();f.down('e');f.move(f.pitch*.2);f.up(f.pitch*.2);assert.equal(f.state.requests.length,0);assert.deepEqual(savedSize(f),['6','','auto']);f.dispose();
});

test('Escape, pointer cancel, lost capture, window lifecycle, detachment and disposal roll previews back',()=>{
 for(const cause of ['Escape','pointercancel','lostpointercapture','blur','pagehide','hidden','detach','dispose','cancel']){
  const f=fixture();f.down();f.move(f.pitch*2,100);
  if(cause==='Escape')f.key('Escape');else if(cause==='pointercancel')emit(f.document,cause,f.handles.se,{pointerId:7});else if(cause==='lostpointercapture')emit(f.root,cause,f.handles.se,{pointerId:7});else if(cause==='blur'||cause==='pagehide')emit(f.view,cause,f.view);else if(cause==='hidden'){f.document.hidden=true;emit(f.document,'visibilitychange',f.document);}else if(cause==='detach'){f.element.remove();f.tick();}else if(cause==='cancel')f.dispose.cancel();else f.dispose();
  assert.deepEqual(savedSize(f),['6','','auto'],cause);assert.equal(f.handles.se.hasPointerCapture(7),false,cause);assert.equal(f.state.requests.length,0,cause);assert.equal(f.frames.size,0,cause);f.dispose();
 }
});

test('layout order, sibling dimensions, origin and permission changes abort before release without a save',()=>{
 for(const change of ['order','span','height','pageId','workspace','localId','permission']){
  const f=fixture();f.down();f.move(f.pitch,30);
  if(change==='order')f.state.items.reverse();else if(change==='span')f.state.items[1].span=5;else if(change==='height')f.state.items[1].height=121;else if(change==='permission')f.state.editable=false;else f.state.context[change]='changed';
  f.tick();f.up(f.pitch,30);assert.deepEqual(savedSize(f),['6','','auto'],change);assert.equal(f.state.requests.length,0,change);f.dispose();
 }
 const f=fixture();f.down('e');f.state.items[0].content='刚刚输入的新文字';f.move(f.pitch);f.up(f.pitch);assert.equal(f.state.requests.length,1);f.dispose();
});

test('pending commit cancellation aborts its signal so an awaited final guard prevents saving',async()=>{
 for(const cause of ['Escape','route','permission','dispose']){
  let release,commits=0;const gate=new Promise(resolve=>{release=resolve;});
  const f=fixture({onResize:async(request,adapters)=>{await prepareComponentResize(request,{...adapters,flushWrites:()=>gate});commits++;}});
  f.down();f.up(f.pitch,20);assert.equal(f.state.requests.length,1);assert.equal(f.root.classList.contains('component-resize-pending'),true);
  if(cause==='Escape')f.key('Escape');else if(cause==='route'){f.state.context.pageId='other_page';f.tick();}else if(cause==='permission'){f.state.editable=false;f.tick();}else f.dispose();
  assert.equal(f.state.requests[0].signal.aborted,true,cause);release();await settled();assert.equal(commits,0,cause);assert.deepEqual(savedSize(f),['6','','auto'],cause);assert.equal(f.state.errors.length,0,cause);f.dispose();
 }
});

test('submitted saves survive Escape and blur while route changes and disposal only detach their preview',async()=>{
 for(const cause of ['Escape','blur','route','permission','dispose']){
  let release;const gate=new Promise(resolve=>{release=resolve;});
  const f=fixture({onResize:request=>{request.markSubmitted();return gate;}});
  f.down();f.up(f.pitch,20);assert.deepEqual(savedSize(f),['7','200px','200']);
  if(cause==='Escape')f.key('Escape');else if(cause==='blur')emit(f.view,'blur',f.view);else if(cause==='route'){f.state.context.pageId='other_page';f.tick();}else if(cause==='permission'){f.state.editable=false;f.tick();}else f.dispose();
  assert.equal(f.state.requests[0].signal.aborted,false,cause);assert.deepEqual(savedSize(f),['7','200px','200'],cause);
  assert.equal(f.root.children.some(child=>child.textContent?.includes('已取消')),false,cause);
  release(true);await settled();assert.equal(f.state.requests.length,1,cause);assert.equal(f.root.classList.contains('component-resize-pending'),false,cause);assert.equal(f.frames.size,0,cause);f.dispose();
 }
});

test('submission rechecks the live layout and an actual submitted save failure still restores dimensions',async()=>{
 let attempted=0;
 const stale=fixture({onResize:(request,adapters,state)=>{state.items[1].height=121;request.markSubmitted();attempted++;}});
 stale.down();stale.up(stale.pitch,20);assert.equal(attempted,0);assert.equal(stale.state.errors.length,1);assert.deepEqual(savedSize(stale),['6','','auto']);stale.dispose();
 let release;const gate=new Promise(resolve=>{release=resolve;});
 const rejected=fixture({onResize:request=>{request.markSubmitted();return gate;}});
 rejected.down();rejected.up(rejected.pitch,20);release(false);await settled();assert.deepEqual(savedSize(rejected),['6','','auto']);rejected.dispose();
});

test('keyboard keeps one transaction through arrows and Enter, respects axes and supports automatic height reset',()=>{
 const f=fixture({height:200});
 assert.equal(f.key('ArrowLeft','s').defaultPrevented,false);assert.equal(f.state.states.length,0);
 f.key('ArrowRight');f.key('ArrowDown','se',{shiftKey:true});f.key('ArrowRight');assert.deepEqual(savedSize(f),['8','210px','210']);assert.equal(f.state.requests.length,0);
 f.key('Enter');assert.equal(f.state.requests.length,1);assert.deepEqual(f.state.requests[0].patch,{span:8,height:210});f.dispose();
 const reset=fixture({height:200});emit(reset.root,'dblclick',reset.handles.s);assert.equal(reset.state.requests.length,1);assert.deepEqual(reset.state.requests[0].patch,{height:null});assert.deepEqual(reset.state.requests[0].expected,{height:200});assert.deepEqual(savedSize(reset),['6','','auto']);reset.dispose();
 const canceled=fixture();canceled.key('ArrowLeft','nw');canceled.key('ArrowUp','nw');canceled.key('Escape');assert.deepEqual(savedSize(canceled),['6','','auto']);assert.equal(canceled.state.requests.length,0);canceled.dispose();
});

test('home selectors measure the preview while dimension patches preserve embedded resource identity',()=>{
 const f=fixture({home:true,span:3});f.state.items[0].block={id:'resource_instance',type:'diagram',resourceId:'shared_resource',docId:'shared_doc'};
 f.down('s');f.up(0,70);assert.equal(f.state.requests[0].origin.pageId,'project_home');assert.deepEqual(f.state.requests[0].patch,{height:250});assert.deepEqual(f.state.items[0].block,{id:'resource_instance',type:'diagram',resourceId:'shared_resource',docId:'shared_doc'});f.dispose();
});

test('failed or rejected saves roll back the preview and report an error only for failures',async()=>{
 for(const rejection of [false,new Error('保存冲突')]){
  const f=fixture({onResize:()=>rejection===false?false:Promise.reject(rejection)});f.down();f.up(f.pitch,30);await settled();assert.deepEqual(savedSize(f),['6','','auto']);assert.equal(f.state.errors.length,rejection===false?0:1);assert.equal(f.frames.size,0);f.dispose();
 }
});

test('resize events suppress competing drag handlers while content events and read-only surfaces remain unaffected',()=>{
 const f=fixture();assert.equal(emit(f.root,'dragstart',f.handles.e).defaultPrevented,true);assert.equal(emit(f.root,'dragstart',f.body).defaultPrevented,false);
 f.state.editable=false;f.down();f.move(f.pitch,40);f.up(f.pitch,40);assert.equal(f.state.requests.length,0);assert.equal(f.handles.se.hasPointerCapture(7),false);
 f.state.editable=true;f.down('se',{button:2});f.down('se',{isPrimary:false});f.move(f.pitch,40);f.up(f.pitch,40);assert.equal(f.state.requests.length,0);f.dispose();
});

test('re-mount disposes the previous transaction and controller without duplicate saves',()=>{
 const f=fixture();f.down();f.move(f.pitch,20);const replacement=mountComponentResize(f.options);assert.deepEqual(savedSize(f),['6','','auto']);assert.equal(f.handles.se.hasPointerCapture(7),false);
 f.down();f.up(f.pitch,20);assert.equal(f.state.requests.length,1);replacement();f.dispose();
});
