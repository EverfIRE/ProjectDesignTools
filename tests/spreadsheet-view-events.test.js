import test from 'node:test';
import assert from 'node:assert/strict';
import {Element} from './helpers/canvas-dom.js';
import {createWorkbook} from '../public/core/spreadsheet.js';
import {mountSpreadsheetViews} from '../public/spreadsheet-view.js';

// Only DOM/event primitives are simulated. The production viewport, toolbar
// handlers and spreadsheet exporter run unchanged, including download bytes.
class ViewElement extends Element {
 hasAttribute(name){return this.attributes.has(name);}
 removeEventListener(type,listener){this.listeners.set(type,(this.listeners.get(type)||[]).filter(item=>item!==listener));}
 get isConnected(){return this.ownerDocument.body.contains(this);}
 click(){this.ownerDocument.downloads.push({href:this.href,name:this.download});}
}
const deferred=()=>{let resolve;const promise=new Promise(done=>{resolve=done;});return {promise,resolve};};

function fixture(t,{onEdit}={}){
 const doc={downloads:[],createElement:tag=>new ViewElement(tag,doc)};
 doc.body=doc.createElement('body');
 const globals={document:doc,requestAnimationFrame:()=>0,cancelAnimationFrame:()=>{}};
 const saved=new Map(Object.keys(globals).map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]));
 for(const [key,value]of Object.entries(globals))Object.defineProperty(globalThis,key,{configurable:true,writable:true,value});
 const add=(parent,tag,attributes={})=>{const el=doc.createElement(tag);for(const [key,value]of Object.entries(attributes))el.setAttribute(key,value);parent.append(el);return el;};
 const root=add(doc.body,'main'),host=add(root,'section',{'data-spreadsheet-view':'','data-block-id':'sheet_block'});
 const book=createWorkbook();book.sheets[0].cells.A1={value:'标题栏单击回归'};
 book.sheets.push({...structuredClone(book.sheets[0]),id:'sheet_second',name:'第二表'});
 const data=add(host,'script',{class:'ws-workbook-data'});data.textContent=JSON.stringify(book);
 const toolbar=add(host,'div',{class:'ws-view-toolbar'}),title=add(toolbar,'strong',{'data-ws-title':'',role:'button',tabindex:'0'}),label=add(title,'span');
 const meta=add(toolbar,'span',{class:'ws-view-meta'}),open=add(toolbar,'button',{'data-ws-open':''});
 const excel=add(toolbar,'button',{'data-ws-export':'xlsx'}),csv=add(toolbar,'button',{'data-ws-export':'csv'});
 const exportLabel=add(csv,'span'),tabs=add(host,'div',{class:'ws-sheet-tabs'});
 const tabButtons=book.sheets.map(sheet=>add(tabs,'button',{'data-sheet-id':sheet.id,'aria-selected':String(sheet.id===book.activeSheet)}));
 const scroller=add(host,'div',{class:'ws-scroll'}),status=add(host,'p',{class:'ws-view-status'});
 scroller.scrollTop=0;scroller.scrollLeft=0;
 const calls=[];let cleanup=mountSpreadsheetViews(root,{onEdit:onEdit||((...args)=>{calls.push(args);})});
 t.after(()=>{cleanup();for(const [key,descriptor]of saved)descriptor?Object.defineProperty(globalThis,key,descriptor):delete globalThis[key];});
 const dispatch=async(type,target,extra={})=>{
  const event={type,target,key:'',button:0,defaultPrevented:false,propagationStopped:false,preventDefault(){this.defaultPrevented=true;},stopPropagation(){this.propagationStopped=true;},...extra};
  for(let node=target;node;node=node.parentElement){for(const handler of [...(node.listeners.get(type)||[])])await handler(event);if(event.propagationStopped)break;}
  return event;
 };
 return {root,host,toolbar,title,label,meta,open,excel,csv,exportLabel,tabs,tabButtons,scroller,status,calls,book,doc,dispatch,cleanup:()=>{cleanup();cleanup=()=>{};}};
}

test('one click anywhere in the spreadsheet heading opens the same workbook without selecting the surrounding block',async t=>{
 const h=fixture(t);let bubbled=0;h.root.addEventListener('click',()=>{bubbled++;});
 for(const target of [h.toolbar,h.meta,h.title,h.label]){
  const event=await h.dispatch('click',target);
  assert.deepEqual(h.calls.at(-1),['sheet_block']);
  assert.equal(event.propagationStopped,true);
 }
 assert.equal(h.calls.length,4);assert.equal(bubbled,0);
});

test('Enter and Space open the heading; unrelated keys and export-button keys do not open it',async t=>{
 const h=fixture(t);
 for(const key of ['Enter',' ']){
  const event=await h.dispatch('keydown',h.title,{key});
  assert.equal(event.defaultPrevented,true);assert.equal(event.propagationStopped,true);
 }
 await h.dispatch('keydown',h.title,{key:'a'});
 await h.dispatch('keydown',h.csv,{key:'Enter'});
 assert.equal(h.calls.length,2);
});

test('all heading open affordances share the pending-open guard',async t=>{
 const gate=deferred();let opened=0;
 const h=fixture(t,{onEdit:()=>{opened++;return gate.promise;}});
 const first=h.dispatch('click',h.open),second=h.dispatch('click',h.open),third=h.dispatch('click',h.toolbar);
 assert.equal(opened,1,'a delayed module/open callback is invoked once');
 gate.resolve();await Promise.all([first,second,third]);
 await h.dispatch('click',h.meta);assert.equal(opened,2,'opening is available again after completion');
});

test('heading opening errors remain visible and a later click can retry',async t=>{
 let attempts=0;const h=fixture(t,{onEdit:async()=>{if(++attempts===1)throw new Error('连接已过期');}});
 await h.dispatch('click',h.toolbar);
 assert.match(h.status.textContent,/无法打开电子表格.*连接已过期/);
 await h.dispatch('click',h.toolbar);assert.equal(attempts,2);
});

test('Excel and CSV controls export real files without opening the spreadsheet',async t=>{
 const h=fixture(t),originalSetTimeout=globalThis.setTimeout;
 t.mock.method(globalThis,'setTimeout',(callback,delay,...args)=>{const timer=originalSetTimeout(callback,delay,...args);if(delay===10000)timer.unref?.();return timer;});
 await h.dispatch('click',h.excel);await h.dispatch('click',h.exportLabel);
 assert.equal(h.calls.length,0);assert.equal(h.doc.downloads.length,2);
 const [excel,csv]=h.doc.downloads;
 assert.match(excel.name,/\.xlsx$/);assert.match(csv.name,/\.csv$/);
 const excelBytes=new Uint8Array(await(await fetch(excel.href)).arrayBuffer());
 assert.deepEqual([...excelBytes.slice(0,2)],[0x50,0x4b]);
 assert.match(await(await fetch(csv.href)).text(),/标题栏单击回归/);
 assert.equal(h.excel.disabled,false);assert.equal(h.csv.disabled,false);
 for(const download of h.doc.downloads)URL.revokeObjectURL(download.href);
});

test('sheet tabs and body clicks keep their existing local navigation without opening a dialog',async t=>{
 const h=fixture(t);
 await h.dispatch('click',h.tabButtons[1]);await h.dispatch('click',h.scroller);
 assert.equal(h.tabButtons[1].getAttribute('aria-selected'),'true');
 assert.equal(h.tabButtons[0].getAttribute('aria-selected'),'false');
 assert.match(h.scroller.innerHTML,/aria-label="第二表"/);assert.equal(h.calls.length,0);
});

test('unmounting removes header activation handlers',async t=>{
 const h=fixture(t);h.cleanup();
 await h.dispatch('click',h.toolbar);await h.dispatch('keydown',h.title,{key:'Enter'});
 assert.equal(h.calls.length,0);assert.equal(h.host.dataset.wsMounted,undefined);
});
