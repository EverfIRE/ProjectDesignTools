import test from 'node:test';
import assert from 'node:assert/strict';
import {mountComponentPalette} from '../public/component-palette.js';
import {COMPONENT_DRAG_MIME,BLOCK_DRAG_MIME,createComponentDragPayload,createBlockDragPayload,buildPlacementOperations,buildBlockMoveOperations,pagePlacementSignature} from '../public/core/block-placement.js';
import {RESOURCE_DRAG_MIME,resourceDragRegistry} from '../public/resource-drag.js';
import {createBlock,createPage} from '../public/core/wiki.js';
import {applyOperations} from '../public/core/operations.js';

// Only the DOM event/measurement boundary is doubled. The placement planner and
// operation engine remain real, so assertions inspect saved order and widths.
class Surface extends EventTarget{
 constructor({dataset={},rect={left:0,top:0,width:1200,height:100},selector=''}={}){
  super();this.dataset=dataset;this.bounds=rect;this.selector=selector;this.children=[];this.parentElement=null;this.style={};this.textContent='';
  const classes=new Set();this.classList={add:name=>classes.add(name),remove:name=>classes.delete(name),contains:name=>classes.has(name),toggle:(name,on)=>on?classes.add(name):classes.delete(name)};
 }
 append(child){child.parentElement=this;this.children.push(child);}
 remove(){if(this.parentElement)this.parentElement.children=this.parentElement.children.filter(child=>child!==this);this.parentElement=null;}
 contains(element){for(let current=element;current;current=current.parentElement)if(current===this)return true;return false;}
 closest(selector){for(let current=this;current;current=current.parentElement)if(current.selector===selector)return current;return null;}
 querySelector(selector){return this.children.find(child=>child.selector===selector)||this.children.map(child=>child.querySelector(selector)).find(Boolean)||null;}
 querySelectorAll(selector){return selector===':scope > .wiki-block[data-block]'?this.children.filter(child=>child.dataset.block):selector===':scope > [data-home-module]'?this.children.filter(child=>child.dataset.homeModule):[];}
 getBoundingClientRect(){return {...this.bounds,right:this.bounds.left+this.bounds.width,bottom:this.bounds.top+this.bounds.height};}
 setAttribute(name,value){this[name]=value;}
}
class Transfer{
 constructor(){this.data=new Map();this.protected=false;}
 setData(type,value){this.data.set(type,value);}
 getData(type){return this.protected?'':this.data.get(type)||'';}
 get types(){return [...this.data.keys()];}
}
function fixture({onInsert,onMove,onInsertResource,editable=true,spans=[12],home=false}={}){
 const page=createPage('测试页',{id:'page_layout',blocks:spans.map((span,index)=>createBlock('markdown',{id:`block_${index}`,span,content:'保留正文'}))});
 let model={id:'PROJECT',name:'项目',revision:0,createdAt:'2026-11-05T00:00:00.000Z',updatedAt:'2026-11-05T00:00:00.000Z',documents:[{id:'doc_1',name:'图表',mode:'text',source:'graph LR',graph:{direction:'LR',nodes:[],edges:[],groups:[]}}],pages:[page]},writable=editable,view=1;
 const errors=[],drags=[],moves=[],root=new Surface({rect:{left:0,top:0,width:1550,height:700}}),palette=new Surface({selector:'[data-component-palette]',dataset:{componentProject:'PROJECT',componentPage:'page_layout'}}),grid=new Surface({selector:'#block-grid',rect:{left:0,top:0,width:1200,height:500}}),button=new Surface({selector:'[data-component-type]',dataset:{componentType:'image'}}),status=new Surface({selector:'.component-palette-status'});
 root.ownerDocument={defaultView:{matchMedia:()=>({matches:false}),getComputedStyle:()=>({columnGap:'20px'})},createElement:()=>new Surface()};
 root.append(palette);root.append(grid);palette.append(button);palette.append(status);
 let used=0,top=0;const toolbars=[],grips=spans.map((span,index)=>{if(used+span>12){used=0;top+=120;}const block=new Surface({selector:'.wiki-block',dataset:{block:`block_${index}`,span:String(span)},rect:{left:used*1220/12,top,width:span*1220/12-20,height:100}}),toolbar=new Surface({selector:'.block-tools'}),grip=new Surface({selector:'[data-drag-block]',dataset:{dragBlock:`block_${index}`}});used+=span;toolbar.append(grip);block.append(toolbar);toolbars.push(toolbar);grid.append(block);return grip;});
 const options={root,getPage:()=>model.pages[0],getProject:()=>model,getContext:()=>({view}),isEditable:()=>writable,onDragStateChange:value=>drags.push(value),onError:error=>errors.push(error.message),onInsert:onInsert||(({type,placement})=>{model=applyOperations(model,buildPlacementOperations(model.pages[0],createBlock(type,{id:`block_new_${model.pages[0].blocks.length}`}),placement));return true;}),onInsertResource:onInsertResource||(({type,resource,placement})=>{model=applyOperations(model,buildPlacementOperations(model.pages[0],createBlock(type,{id:`resource_new_${model.pages[0].blocks.length}`,docId:resource.docId||''}),placement));return true;}),onMove:request=>{moves.push(request);if(onMove)return onMove(request);model=applyOperations(model,buildBlockMoveOperations(model.pages[0],request.blockId,request.placement));return true;}};
 if(home){grid.selector='.home-module-grid';for(const [index,block] of grid.children.entries()){block.selector='[data-home-module]';block.dataset.homeModule=block.dataset.block;block.dataset.homeSpan=block.dataset.span;grips[index].selector='[data-home-drag]';grips[index].dataset.homeDrag=grips[index].dataset.dragBlock;toolbars[index].selector='.home-module-tools';}options.layout={grid:'.home-module-grid',items:':scope > [data-home-module]',item:'[data-home-module]',id:'homeModule',span:'homeSpan',grip:'[data-home-drag]',gripId:'homeDrag',tools:'.home-module-tools'};}
 let dispose=mountComponentPalette(options);
 function emit(type,target=button,transfer=new Transfer(),point={x:1100,y:50}){
  const event=new Event(type,{cancelable:true});Object.defineProperty(event,'target',{value:target});
  Object.assign(event,{dataTransfer:transfer,clientX:point.x,clientY:point.y,relatedTarget:null,key:point.key});root.dispatchEvent(event);return event;
 }
 return {root,palette,grid,button,status,errors,drags,moves,grips,toolbars,emit,get model(){return model;},changeView:()=>{view++;},setWritable:value=>{writable=value;},dispose:()=>dispose(),remount:()=>{dispose=mountComponentPalette(options);}};
}
const blocks=f=>f.model.pages[0].blocks.map(block=>[block.id,block.span]);

test('palette click inserts through the real operation batch and remounting cannot duplicate insertion',()=>{
 const f=fixture();f.remount();f.emit('click');
 assert.deepEqual(blocks(f),[['block_0',12],['block_new_1',12]]);
 f.dispose();f.emit('click');assert.equal(f.model.pages[0].blocks.length,2);
});

test('dragging from the palette shows the fitted region and preserves content through an atomic insertion',()=>{
 const f=fixture(),transfer=new Transfer();f.emit('dragstart',f.button,transfer);transfer.protected=true;
 assert.equal(f.emit('dragover',f.grid,transfer).defaultPrevented,true);
 const indicator=f.grid.children.find(child=>child.className==='component-drop-indicator');
 assert.equal(indicator.dataset.kind,'area');assert.equal(indicator.style.left,'610px');assert.equal(indicator.style.width,'590px');
 transfer.protected=false;f.emit('drop',f.grid,transfer);
 assert.deepEqual(blocks(f),[['block_0',6],['block_new_1',6]]);assert.equal(f.model.pages[0].blocks[0].content,'保留正文');
 assert.equal(f.grid.children.some(child=>child.className==='component-drop-indicator'),false);assert.equal(f.root.classList.contains('component-drag-active'),false);f.dispose();
});

test('full-row indicators expose the label used by their visible badge',()=>{
 const f=fixture(),transfer=new Transfer();f.emit('dragstart',f.button,transfer);f.emit('dragover',f.grid,transfer,{x:500,y:99});
 const indicator=f.grid.children.find(child=>child.className==='component-drop-indicator');
 assert.equal(indicator.dataset.kind,'line');assert.equal(indicator.dataset.label,'图片 / GIF · 整行');f.dispose();
});

test('read-only state and a permission loss during a drag prevent page changes',()=>{
 const reader=fixture({editable:false});reader.emit('click');assert.equal(reader.emit('dragstart').defaultPrevented,true);assert.deepEqual(blocks(reader),[['block_0',12]]);reader.dispose();
 const f=fixture(),transfer=new Transfer();f.emit('dragstart',f.button,transfer);f.setWritable(false);f.emit('drop',f.grid,transfer);assert.deepEqual(blocks(f),[['block_0',12]]);assert.equal(f.root.classList.contains('component-drag-active'),false);f.dispose();
});

test('foreign and malformed component drops cannot reach the insertion callback',()=>{
 for(const value of [createComponentDragPayload({type:'image',projectId:'OTHER',pageId:'page_layout'}),'{malformed',JSON.stringify({kind:'wenshu-component',version:1,type:'iframe',projectId:'PROJECT',pageId:'page_layout'})]){
  const f=fixture(),transfer=new Transfer();transfer.setData(COMPONENT_DRAG_MIME,value);f.emit('drop',f.grid,transfer);
  assert.deepEqual(blocks(f),[['block_0',12]]);assert.equal(f.errors.length,1);assert.match(f.errors[0],/来源无效/);f.dispose();
 }
});

test('save rejection remains visible to the global error handler after rendering disposes the rail',async()=>{
 let rejectSave;const f=fixture({onInsert:()=>new Promise((_,reject)=>{rejectSave=reject;})});
 f.emit('click');f.dispose();rejectSave(new Error('服务器拒绝保存，请重新连接'));
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(f.errors,['服务器拒绝保存，请重新连接']);assert.deepEqual(blocks(f),[['block_0',12]]);
});

test('an existing grip shows the shared fitted preview, then moves the same block in one callback',()=>{
 const f=fixture({spans:[12,12]}),transfer=new Transfer();f.emit('dragstart',f.grips[1],transfer);transfer.protected=true;
 assert.equal(transfer.effectAllowed,'move');assert.equal(f.emit('dragover',f.grid,transfer,{x:50,y:50}).defaultPrevented,true);
 const indicator=f.grid.children.find(child=>child.className==='component-drop-indicator');assert.equal(indicator.style.left,'0px');assert.equal(indicator.style.width,'590px');
 transfer.protected=false;f.emit('drop',f.grid,transfer,{x:50,y:50});
 assert.deepEqual(blocks(f),[['block_1',6],['block_0',6]]);assert.equal(f.moves.length,1);assert.equal(f.model.pages[0].blocks[0].content,'保留正文');
 assert.deepEqual(f.drags,[true,false]);assert.equal(f.root.classList.contains('component-drag-active'),false);f.dispose();
});

test('returning a grip to its original block suppresses width changes and the save callback',()=>{
 const f=fixture({spans:[6,6]}),transfer=new Transfer();f.emit('dragstart',f.grips[0],transfer);f.emit('dragover',f.grid,transfer,{x:50,y:50});
 assert.equal(f.grid.children.some(child=>child.className==='component-drop-indicator'),false);
 f.emit('drop',f.grid,transfer,{x:50,y:50});assert.deepEqual(blocks(f),[['block_0',6],['block_1',6]]);assert.equal(f.moves.length,0);f.dispose();
});

test('dropping onto the source grip or toolbar above its body is a no-op for halves and thirds',()=>{
 for(const spans of [[6,6],[4,4,4]])for(let index=0;index<spans.length;index++)for(const control of ['grips','toolbars']){
  const f=fixture({spans}),transfer=new Transfer(),original=blocks(f),source=f.grips[index].closest('.wiki-block'),point={x:source.bounds.left+15,y:source.bounds.top-12};
  f.emit('dragstart',f.grips[index],transfer);assert.equal(transfer.effectAllowed,'move');
  assert.equal(f.emit('dragover',f[control][index],transfer,point).defaultPrevented,true);
  assert.equal(f.grid.children.some(child=>child.className==='component-drop-indicator'),false,'the original toolbar must not preview a new full row');
  f.emit('drop',f[control][index],transfer,point);assert.equal(f.moves.length,0);assert.deepEqual(blocks(f),original);f.dispose();
 }
});

test('a real upper-row drop outside the source controls still moves to a full row',()=>{
 for(const target of ['grid','otherToolbar']){
  const f=fixture({spans:[6,6]}),transfer=new Transfer(),destination=target==='grid'?f.grid:f.toolbars[0];
  f.emit('dragstart',f.grips[1],transfer);f.emit('dragover',destination,transfer,{x:15,y:-12});
  assert.equal(f.grid.children.find(child=>child.className==='component-drop-indicator')?.dataset.kind,'line');
  f.emit('drop',destination,transfer,{x:15,y:-12});assert.equal(f.moves.length,1);assert.deepEqual(blocks(f),[['block_1',12],['block_0',12]]);f.dispose();
 }
});

test('move sessions reject foreign payloads, a changed layout, navigation and reader state before saving',()=>{
 for(const change of [f=>{f.model.pages[0].blocks[0].span=6;},f=>f.model.pages[0].blocks.reverse(),f=>f.changeView(),f=>f.setWritable(false),f=>f.remount()]){
  const f=fixture({spans:[12,12]}),transfer=new Transfer();f.emit('dragstart',f.grips[1],transfer);change(f);f.emit('drop',f.grid,transfer,{x:50,y:50});assert.equal(f.moves.length,0);f.dispose();
 }
 for(const encoded of [createBlockDragPayload({blockId:'block_1',projectId:'OTHER',pageId:'page_layout'}),createBlockDragPayload({blockId:'block_1',projectId:'PROJECT',pageId:'other_page'}),createBlockDragPayload({blockId:'block_1',projectId:'PROJECT',pageId:'page_layout'}),'broken']){
  const f=fixture({spans:[12,12]}),transfer=new Transfer();transfer.setData(BLOCK_DRAG_MIME,encoded);f.emit('drop',f.grid,transfer,{x:50,y:50});assert.equal(f.moves.length,0);assert.deepEqual(blocks(f),[['block_0',12],['block_1',12]]);f.dispose();
 }
 const reader=fixture({editable:false,spans:[12,12]});assert.equal(reader.emit('dragstart',reader.grips[1]).defaultPrevented,true);assert.equal(reader.moves.length,0);reader.dispose();
});

test('drop requires the actual drag payload, even after a valid local drag began',()=>{
 for(const moving of [true,false]){
  const f=fixture({spans:[12,12]}),transfer=new Transfer();f.emit('dragstart',moving?f.grips[1]:f.button,transfer);transfer.data.clear();
  f.emit('drop',f.grid,transfer,{x:50,y:50});assert.equal(f.moves.length,0);assert.deepEqual(blocks(f),[['block_0',12],['block_1',12]]);assert.equal(f.errors.length,1);f.dispose();
 }
});

test('Escape and disposal release drag busy state; an unresolved save cannot accept a second move',async()=>{
 let finish;const f=fixture({spans:[12,12],onMove:()=>new Promise(resolve=>{finish=resolve;})});
 let transfer=new Transfer();f.emit('dragstart',f.grips[1],transfer);f.emit('keydown',f.grips[1],transfer,{x:0,y:0,key:'Escape'});assert.deepEqual(f.drags,[true,false]);
 transfer=new Transfer();f.emit('dragstart',f.grips[1],transfer);f.emit('drop',f.grid,transfer,{x:50,y:50});
 assert.equal(f.emit('dragstart',f.grips[1],new Transfer()).defaultPrevented,true);assert.equal(f.moves.length,1);
 f.dispose();finish(true);await new Promise(resolve=>setImmediate(resolve));assert.equal(f.errors.length,0);
});

function startResource(f,transfer,kind='graph'){
 return resourceDragRegistry.begin({resource:{id:'document:doc_1',kind,title:'来源',projectId:'PROJECT',docId:kind==='graph'?'doc_1':'',resourceId:kind==='graph'?'':'shared_resource'},context:{surface:'wiki',editable:true,projectId:'PROJECT',pageId:'page_layout',mode:'read'},signature:pagePlacementSignature(f.model.pages[0])},transfer);
}

test('a resource drag survives the initial edit mount and uses the same half-column indicator and operation batch',()=>{
 const f=fixture(),transfer=new Transfer(),token=startResource(f,transfer);f.remount();resourceDragRegistry.activate(token);transfer.protected=true;
 assert.equal(f.emit('dragover',f.grid,transfer,{x:1100,y:50}).defaultPrevented,true);
 const indicator=f.grid.children.find(child=>child.className==='component-drop-indicator');
 assert.equal(indicator.style.left,'610px');assert.equal(indicator.style.width,'590px');
 transfer.protected=false;f.emit('drop',f.grid,transfer,{x:1100,y:50});
 assert.deepEqual(blocks(f),[['block_0',6],['resource_new_1',6]]);
 assert.equal(f.model.pages[0].blocks[1].docId,'doc_1');assert.equal(resourceDragRegistry.has(token),false);assert.deepEqual(f.drags,[true,false]);f.dispose();
});

test('every supported resource kind arrives at the dedicated callback without changing its source locator',()=>{
 for(const [kind,type]of [['graph','diagram'],['spreadsheet','spreadsheet'],['plot','plot'],['webgl','webgl']]){
  let received;const f=fixture({onInsertResource:request=>{received=request;return true;}}),transfer=new Transfer(),token=startResource(f,transfer,kind);resourceDragRegistry.activate(token);
  f.emit('drop',f.grid,transfer,{x:500,y:99});
  assert.equal(received.type,type);assert.equal(received.resource.kind,kind);assert.equal(received.projectId,'PROJECT');assert.equal(received.pageId,'page_layout');assert.equal(received.placement.span,12);assert.deepEqual(received.origin,{view:1});
  assert.deepEqual(blocks(f),[['block_0',12]]);f.dispose();resourceDragRegistry.end(token);
 }
});

test('canceling an external drag releases the page state even when its dragend occurs outside the page',()=>{
 const f=fixture(),transfer=new Transfer(),token=startResource(f,transfer);resourceDragRegistry.activate(token);f.emit('dragover',f.grid,transfer);
 resourceDragRegistry.end(token);
 assert.deepEqual(f.drags,[true,false]);assert.equal(f.grid.children.some(child=>child.className==='component-drop-indicator'),false);assert.deepEqual(blocks(f),[['block_0',12]]);f.dispose();
});

test('foreign, expired, remounted and layout-stale resource drags never reach persistence',()=>{
 for(const change of [(f,t,token)=>resourceDragRegistry.end(token),(f,t)=>t.data.set(RESOURCE_DRAG_MIME,'copied'),f=>{f.model.pages[0].blocks[0].span=6;},f=>f.setWritable(false),f=>f.remount()]){
  let writes=0;const f=fixture({onInsertResource:()=>writes++}),transfer=new Transfer(),token=startResource(f,transfer);resourceDragRegistry.activate(token);f.emit('dragover',f.grid,transfer);change(f,transfer,token);f.emit('drop',f.grid,transfer);
  assert.equal(writes,0);f.dispose();resourceDragRegistry.end(token);
 }
});

test('the crossing target event can place a resource by its hit location while its event path still belongs to the old dialog',()=>{
 const f=fixture(),transfer=new Transfer(),token=startResource(f,transfer),oldDialog=new Surface();
 f.root.ownerDocument.elementFromPoint=()=>f.grid;resourceDragRegistry.activate(token);transfer.protected=true;
 const over=new Event('dragover',{cancelable:true});Object.defineProperty(over,'target',{value:oldDialog});Object.assign(over,{dataTransfer:transfer,clientX:1100,clientY:50});
 assert.equal(resourceDragRegistry.route?.(over),true);assert.equal(over.defaultPrevented,true);
 assert.equal(f.grid.children.find(child=>child.className==='component-drop-indicator').style.width,'590px');
 transfer.protected=false;
 const drop=new Event('drop',{cancelable:true});Object.defineProperty(drop,'target',{value:oldDialog});Object.assign(drop,{dataTransfer:transfer,clientX:1100,clientY:50});
 assert.equal(resourceDragRegistry.route?.(drop),true);assert.deepEqual(blocks(f),[['block_0',6],['resource_new_1',6]]);assert.equal(resourceDragRegistry.has(token),false);f.dispose();
});

test('home surface selectors use the same placement, native handles and atomic callback',()=>{const f=fixture({home:true,spans:[12,12]}),transfer=new Transfer();f.emit('dragstart',f.grips[1],transfer);f.emit('dragover',f.grid,transfer,{x:50,y:50});f.emit('drop',f.grid,transfer,{x:50,y:50});assert.deepEqual(blocks(f),[['block_1',6],['block_0',6]]);assert.equal(f.moves.length,1);f.dispose();});
