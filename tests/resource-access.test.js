import test from 'node:test';
import assert from 'node:assert/strict';
import {Element} from './helpers/canvas-dom.js';
import {mountResourceAccess} from '../public/resource-access.js';
import {collectProjectResources} from '../public/core/resource-index.js';
import {createDemoProject} from '../public/wiki-demo.js';
import {RESOURCE_DRAG_MIME,resourceDragRegistry} from '../public/resource-drag.js';
import {pagePlacementSignature} from '../public/core/block-placement.js';

const settle=()=>new Promise(resolve=>setImmediate(resolve));
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};

// Only browser primitives are simulated. The real launcher, library event
// handlers and resource index execute. HTML stays opaque; test clicks supply
// the resource data attributes that the library's renderer emits.
class DialogElement extends Element {
 get id(){return this.getAttribute('id')||'';}
 set id(value){this.setAttribute('id',value);}
 get isConnected(){return !!this.ownerDocument.body?.contains(this);}
 get open(){return this.attributes.has('open');}
 set open(value){if(value)this.setAttribute('open','');else this.removeAttribute('open');}
 get innerHTML(){return this.html||'';}
 set innerHTML(value){this.html=String(value);this.replaceChildren();}
 showModal(){this.open=true;}
 close(){if(!this.open)return;this.open=false;queueMicrotask(()=>this.emit('close'));}
 emit(type,values={}){return super.emit(type,{type,...values});}
 removeEventListener(type,listener){this.listeners.set(type,(this.listeners.get(type)||[]).filter(item=>item!==listener));}
 matches(selector){
  return selector.split(',').some(part=>{
   const value=part.trim(),id=/^#([\w-]+)(?:\.([\w-]+))?$/.exec(value),tagAttribute=/^([a-z]+)(\[[^\]]+\])$/.exec(value);
   if(id)return this.id===id[1]&&(!id[2]||this.classList.contains(id[2]));
   if(tagAttribute)return this.tagName===tagAttribute[1]&&super.matches(tagAttribute[2]);
   return super.matches(value);
  });
 }
 querySelectorAll(selector){
  if(selector.startsWith(':scope > '))return this.children.filter(child=>child.matches(selector.slice(9)));
  return super.querySelectorAll(selector);
 }
}

function installDOM(){
 const document={activeElement:null,createElement:tag=>new DialogElement(tag,document)};
 document.body=document.createElement('body');
 document.querySelector=selector=>document.body.querySelector(selector);
 document.querySelectorAll=selector=>document.body.querySelectorAll(selector);
 const window=document.createElement('window');
 const globals={document,window,MutationObserver:class {observe(){}disconnect(){}}};
 const saved=new Map(Object.keys(globals).map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]));
 for(const [key,value]of Object.entries(globals))Object.defineProperty(globalThis,key,{configurable:true,writable:true,value});
 return {document,window,restore(){for(const [key,descriptor]of saved)descriptor?Object.defineProperty(globalThis,key,descriptor):delete globalThis[key];}};
}

function fixture(t,{onOpen=()=>true,onInsert=()=>true,...options}={}){
 const dom=installDOM(),project=createDemoProject(),errors=[];
 const context={surface:'wiki',mode:'edit',editable:true,projectId:project.id,pageId:project.pages[0].id,workspaceId:'workspace_one',shared:false};
 const resource=collectProjectResources(project).find(item=>item.kind==='graph'&&item.docId);
 const access=mountResourceAccess({getProject:()=>project,getContext:()=>context,onOpen,onInsert,onError:error=>errors.push(error),...options});
 t.after(()=>{access.destroy();dom.restore();});
 const container=()=>dom.document.querySelector('.resource-library-root');
 const click=action=>{
  const root=container(),button=dom.document.createElement('button'),status=root.querySelector('[data-resource-status]')||dom.document.createElement('span');
  button.setAttribute(`data-resource-${action}`,resource.id);status.setAttribute('data-resource-status','');root.append(button,status);
  root.emit('click',{target:button});return status;
 };
 return {...dom,project,context,resource,access,errors,click,container};
}

test('one launcher moves into a rich editor without replacing its draft and opens resources synchronously in a new tab',async t=>{
 const calls=[],h=fixture(t,{onOpen:(resource,options)=>{calls.push({docId:resource.docId,options});return true;}});
 const editor=h.document.createElement('dialog'),header=h.document.createElement('header'),input=h.document.createElement('textarea');
 header.className='webgl-editor-header';input.value='unsaved code';editor.append(header,input);h.document.body.append(editor);editor.showModal();input.focus();
 h.access.refresh();const button=h.document.querySelector('#resource-library-button');
 assert.equal(button.parentElement,header);assert.equal(h.document.querySelectorAll('#resource-library-button').length,1);
 h.access.open();h.access.open();h.container().focus();h.click('open');
 assert.deepEqual(calls,[{docId:h.resource.docId,options:{newTab:true}}],'new-tab handoff must remain inside the click gesture');
 await settle();
 assert.equal(editor.open,true);assert.equal(input.value,'unsaved code');assert.equal(h.document.activeElement,input);
 assert.equal(h.access.isOpen(),false);assert.equal(h.document.querySelectorAll('#resource-library-button').length,1);
 editor.close();editor.remove();h.access.refresh();assert.equal(button.parentElement,h.document.body);
});

for(const action of ['open','insert'])test(`a late ${action} result cannot close a reopened resource library`,async t=>{
 const gate=deferred();let started=0;
 const h=fixture(t,{[action==='open'?'onOpen':'onInsert']:()=>{started++;return gate.promise;}});
 h.access.open();h.click(action);assert.equal(started,1);
 h.access.close();h.access.open();assert.equal(h.access.isOpen(),true);
 gate.resolve(true);await settle();
 assert.equal(h.access.isOpen(),true,'the old operation must not dismiss the replacement dialog');
 assert.equal(h.document.querySelectorAll('#resource-library-button').length,1);
});

for(const action of ['open','insert'])for(const reopen of [false,true])test(`a failed ${action} after ${reopen?'reopening':'dismissing'} the library remains visible through onError`,async t=>{
 const gate=deferred(),h=fixture(t,{[action==='open'?'onOpen':'onInsert']:()=>gate.promise});
 h.access.open();h.click(action);h.access.close();if(reopen)h.access.open();
 gate.reject(new Error('存储连接失败'));await settle();
 assert.deepEqual(h.errors.map(error=>error.message),['存储连接失败']);
 assert.equal(h.access.isOpen(),reopen);
});

test('a failed action in the current library stays open with an inline error and no duplicate notification',async t=>{
 const h=fixture(t,{onOpen:async()=>{throw new Error('所选资料已删除');}});
 h.access.open();const status=h.click('open');await settle();
 assert.equal(h.access.isOpen(),true);assert.match(status.textContent,/所选资料已删除/);assert.deepEqual(h.errors,[]);
});

test('insert rechecks live page permissions and workspace before invoking its persistence callback',async t=>{
 let writes=0;const h=fixture(t,{onInsert:()=>{writes++;return true;}});
 h.access.open();h.context.editable=false;let status=h.click('insert');await settle();
 assert.equal(writes,0);assert.match(status.textContent,/权限|编辑/);
 h.context.editable=true;h.context.workspaceId='workspace_two';
 // Use the already-rendered list to model a source change before its refresh.
 status=h.click('insert');await settle();
 assert.equal(writes,0);assert.match(status.textContent,/页面|资料|工程/);
});

test('library key events stop at the overlay while IME Escape remains available to the control',t=>{
 const h=fixture(t);h.access.open();const dialog=h.document.querySelector('#resource-library-dialog');
 const key=dialog.emit('keydown',{key:'Delete'});assert.equal(key.propagationStopped,true);assert.equal(key.defaultPrevented,undefined);
 dialog.emit('keydown',{key:'Escape',isComposing:true});assert.equal(h.access.isOpen(),true);
 const escape=dialog.emit('keydown',{key:'Escape',isComposing:false});assert.equal(escape.defaultPrevented,true);assert.equal(h.access.isOpen(),false);
});

function dragCard(h){
 const card=h.document.createElement('li'),results=h.document.createElement('div');
 results.setAttribute('data-resource-results','');card.setAttribute('data-resource-item',h.resource.id);results.append(card);h.container().append(results);
 const data=new Map(),transfer={types:[],setData(type,value){data.set(type,value);this.types=[...data.keys()];},getData:type=>data.get(type)||''};
 const event=h.container().emit('dragstart',{target:card,dataTransfer:transfer});
 return {card,transfer,event};
}

test('crossing the dialog boundary releases modality without replacing the drag source or restoring old focus',async t=>{
 let h,crossings=0,received;
 h=fixture(t,{onDragToPage:(resource,{context})=>{crossings++;received={resource,context};h.context.mode='edit';h.context.viewVersion=2;h.access.refresh();return true;}});
 h.context.mode='read';h.context.viewVersion=1;
 const prior=h.document.createElement('button');h.document.body.append(prior);prior.focus();h.access.open();
 const dialog=h.document.querySelector('#resource-library-dialog'),{card,transfer,event}=dragCard(h);card.focus();
 assert.notEqual(event.defaultPrevented,true);assert.ok(transfer.getData(RESOURCE_DRAG_MIME));
 h.access.refresh();assert.equal(card.isConnected,true,'a live update must defer item replacement');
 h.window.emit('dragover',{target:dialog,clientX:500,clientY:400,dataTransfer:transfer});assert.equal(h.access.isOpen(),true);assert.equal(crossings,0);
 h.window.emit('dragover',{target:dialog,clientX:1100,clientY:400,dataTransfer:transfer});
 assert.equal(crossings,1);assert.equal(received.resource.id,h.resource.id);assert.equal(received.context.mode,'read');
 assert.equal(h.access.isOpen(),false);assert.equal(card.isConnected,true);assert.equal(h.document.activeElement,card,'handoff cannot focus the old control');
 assert.equal(dialog.classList.contains('resource-library-dialog--dragging'),true);
 const token=JSON.parse(transfer.getData(RESOURCE_DRAG_MIME)).token;
 const accepted=resourceDragRegistry.read(transfer,{context:{...h.context},projectId:h.project.id,pageId:h.context.pageId,signature:pagePlacementSignature(h.project.pages[0]),mount:{},protectedMode:false});
 assert.equal(accepted.resource.id,h.resource.id);
 h.window.emit('dragend',{target:card,dataTransfer:transfer});await settle();
 assert.equal(resourceDragRegistry.has(token),false);assert.equal(dialog.classList.contains('resource-library-dialog--dragging'),false);assert.equal(h.access.isOpen(),false);
});

test('dragging from another editor or losing permission never hands off to the underlying page',t=>{
 let crossings=0;const h=fixture(t,{onDragToPage:()=>{crossings++;return true;}});
 const editor=h.document.createElement('dialog');h.document.body.append(editor);editor.showModal();h.access.open();
 assert.equal(dragCard(h).event.defaultPrevented,true);assert.equal(crossings,0);assert.equal(editor.open,true);h.access.close();editor.close();editor.remove();
 h.access.open();const {transfer,card}=dragCard(h),token=JSON.parse(transfer.getData(RESOURCE_DRAG_MIME)).token;
 h.context.editable=false;h.access.refresh();h.window.emit('dragover',{target:card,clientX:1100,clientY:400,dataTransfer:transfer});
 assert.equal(resourceDragRegistry.has(token),false);assert.equal(crossings,0);assert.equal(h.access.isOpen(),true);
});

test('dropping outside a page clears a hidden drag session without invoking insertion and errors remain actionable',async t=>{
 let writes=0;const h=fixture(t,{onInsert:()=>writes++,onDragToPage:()=>true});h.access.open();
 const {transfer,card}=dragCard(h),token=JSON.parse(transfer.getData(RESOURCE_DRAG_MIME)).token;
 h.window.emit('dragover',{target:card,clientX:1100,clientY:400,dataTransfer:transfer});
 const drop=h.window.emit('drop',{target:h.document.body,dataTransfer:transfer});await new Promise(resolve=>setTimeout(resolve,5));
 assert.equal(drop.defaultPrevented,true,'a resource title must not be inserted as plain text into an unrelated field');
 assert.equal(resourceDragRegistry.has(token),false);assert.equal(writes,0);assert.equal(h.access.isOpen(),false);
});

test('the source drag event keeps the modal until a target enter or over event can accept the handoff',t=>{
 let crossings=0;const h=fixture(t,{onDragToPage:()=>{crossings++;return true;}});h.access.open();const {card,transfer}=dragCard(h);
 h.window.emit('drag',{target:card,clientX:1100,clientY:400,dataTransfer:transfer});
 assert.equal(h.access.isOpen(),true);assert.equal(crossings,0);
 h.window.emit('dragenter',{target:h.document.body,clientX:1100,clientY:400,dataTransfer:transfer});
 assert.equal(h.access.isOpen(),false);assert.equal(crossings,1);
});

test('a native microtask checkpoint between capture and target drop does not expire the gesture',async t=>{
 const h=fixture(t,{onDragToPage:()=>true});h.access.open();const {card,transfer}=dragCard(h);
 h.window.emit('dragover',{target:card,clientX:1100,clientY:400,dataTransfer:transfer});
 const token=JSON.parse(transfer.getData(RESOURCE_DRAG_MIME)).token;
 h.window.emit('drop',{target:h.document.body,dataTransfer:transfer});
 await Promise.resolve();assert.equal(resourceDragRegistry.has(token),true,'target listeners must still receive an authorized drop after the capture listener returns');
 await new Promise(resolve=>setTimeout(resolve,5));assert.equal(resourceDragRegistry.has(token),false);
});

test('a cancelled resource payload cannot fall back to native text insertion while normal text drops remain available',t=>{
 const h=fixture(t),field=h.document.createElement('textarea');
 const expired=h.window.emit('drop',{target:field,dataTransfer:{types:[RESOURCE_DRAG_MIME,'text/plain']}});
 assert.equal(expired.defaultPrevented,true);
 const text=h.window.emit('drop',{target:field,dataTransfer:{types:['text/plain']}});assert.notEqual(text.defaultPrevented,true);
});

test('an editable reading page retains a keyboard and touch insertion alternative',async t=>{
 let requests=0;const h=fixture(t,{onInsert:()=>{requests++;return true;}});h.context.mode='read';h.access.open();h.click('insert');
 assert.equal(requests,1);await settle();assert.equal(h.access.isOpen(),false);
});

test('creation from a rich editor forwards new-tab intent before awaiting and retains its unsaved fields',async t=>{
 const calls=[],h=fixture(t,{onCreate:(kind,options)=>{calls.push({kind,options});return true;}}),editor=h.document.createElement('dialog'),input=h.document.createElement('textarea');
 input.value='未保存的内容';editor.append(input);h.document.body.append(editor);editor.showModal();input.focus();h.access.open();
 const button=h.document.createElement('button');button.setAttribute('data-resource-create','plot');h.container().append(button);h.container().emit('click',{target:button});
 assert.deepEqual(calls,[{kind:'plot',options:{newTab:true}}]);await settle();assert.equal(input.value,'未保存的内容');assert.equal(editor.open,true);assert.equal(h.access.isOpen(),false);
});


test('home adapter starts a native resource gesture without inventing a project page',t=>{
 const view={id:'project_home',archived:false,blocks:[{id:'home_search',type:'markdown',span:12}]};let crossed=0;
 const h=fixture(t,{getPlacementPage:()=>view,onDragToPage:()=>{crossed++;return true;}});h.context.pageId=view.id;h.access.open();const {card,transfer}=dragCard(h);
 assert.ok(transfer.getData(RESOURCE_DRAG_MIME));h.window.emit('dragover',{target:card,clientX:1100,clientY:400,dataTransfer:transfer});assert.equal(crossed,1);assert.equal(h.access.isOpen(),false);assert.equal(h.project.pages.some(p=>p.id===view.id),false);
});
