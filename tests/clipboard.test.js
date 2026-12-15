import test from 'node:test';
import assert from 'node:assert/strict';
import {copyText,modal} from '../public/wiki-ui.js';

// Native modal dialogs make their siblings inert. This small DOM fixture models
// that focus rule and the capture/bubble order of a real browser copy event.
class Element {
 constructor(tag,document){this.tagName=tag.toUpperCase();this.ownerDocument=document;this.parentElement=null;this.children=[];this.style={};this.attributes=new Map();this.value='';this.open=false;this.classList={toggle(){}};this.selectionStart=0;this.selectionEnd=0;this.selectionDirection='none';this._html='';}
 get isConnected(){return this===this.ownerDocument.body||Boolean(this.parentElement?.isConnected);}
 get firstElementChild(){return this.children[0]??null;}
 append(...nodes){for(const node of nodes){node.parentElement=this;this.children.push(node);}}
 remove(){if(this.parentElement)this.parentElement.children=this.parentElement.children.filter(node=>node!==this);this.parentElement=null;}
 setAttribute(name,value){this.attributes.set(name,String(value));}
 getAttribute(name){return this.attributes.get(name)??null;}
 contains(node){return node===this||this.children.some(child=>child.contains(node));}
 closest(selector){if(selector==='dialog[open]'){let node=this;while(node){if(node.tagName==='DIALOG'&&node.open)return node;node=node.parentElement;}}return null;}
 focus(options){const modal=this.ownerDocument.modal;if(modal.open&&!modal.contains(this))return;this.ownerDocument.activeElement=this;this.lastFocusOptions=options;}
 select(){this.focus();if(this.ownerDocument.activeElement===this){this.selectionStart=0;this.selectionEnd=this.value.length;this.ownerDocument.selectedText=this.value;}}
 setSelectionRange(start,end,direction='none'){this.selectionStart=start;this.selectionEnd=end;this.selectionDirection=direction;}
 showModal(){this.open=true;}
 close(){this.open=false;}
 querySelectorAll(){return [];}
 querySelector(selector){if(selector.includes('textarea'))return this.manualArea??this.children.find(child=>child.tagName==='TEXTAREA')??null;return null;}
 set innerHTML(html){this._html=html;for(const child of this.children)child.parentElement=null;this.children=[];this.manualArea=null;if(/<header\b/.test(html))this.append(new Element('header',this.ownerDocument));const match=html.match(/<textarea[^>]*>([\s\S]*?)<\/textarea>/);if(match){const area=new Element('textarea',this.ownerDocument);area.value=match[1].replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&amp;/g,'&');this.manualArea=area;this.append(area);this.ownerDocument.modal.manualArea=area;}}
 get innerHTML(){return this._html;}
}

function fixture(t,{secure=false,open=true,writeText,commandResult=true,commandError,copyDataError,noCopyEvent=false,noClipboardData=false,focusDenied=false}={}){
 const listeners=[];
 const document={created:[],selectedText:'旧选区内容',clipboardText:'外部旧剪贴板',copyEvents:0,execCalls:0};
 document.body=new Element('body',document);document.modal=new Element('dialog',document);document.modal.open=open;
 document.modalContent=new Element('div',document);document.modal.append(document.modalContent);
 document.modalContent.innerHTML='<header>分享项目</header>';
 document.toasts=new Element('div',document);document.body.append(document.modal,document.toasts);
 document.button=new Element('button',document);(open?document.modal:document.body).append(document.button);document.activeElement=document.button;
 document.defaultView={isSecureContext:secure,navigator:{clipboard:writeText?{writeText:async text=>{document.modernCalls=(document.modernCalls??0)+1;await writeText(text,document);}}:undefined}};
 const range={label:'existing document selection',cloneRange(){return {...this};}};
 const selection={ranges:[range],get rangeCount(){return this.ranges.length;},getRangeAt(index){return this.ranges[index];},removeAllRanges(){this.ranges=[];},addRange(value){this.ranges.push(value);}};
 document.getSelection=()=>selection;document.selection=selection;
 document.createElement=tag=>{const element=new Element(tag,document);document.created.push(element);if(focusDenied&&tag==='textarea')element.focus=()=>{};return element;};
 document.querySelector=selector=>({'#wiki-modal':document.modal,'#modal-content':document.modalContent,'#toast-region':document.toasts,'dialog:modal':open?document.modal:null}[selector]??null);
 document.querySelectorAll=selector=>selector==='dialog[open]'||selector==='dialog:modal'?(document.modal.open?[document.modal]:[]):[];
 document.addEventListener=(name,listener,options)=>listeners.push({name,listener,capture:options===true||options?.capture===true});
 document.removeEventListener=(name,listener)=>{const index=listeners.findIndex(item=>item.name===name&&item.listener===listener);if(index>=0)listeners.splice(index,1);};
 document.listenerCount=()=>listeners.filter(item=>item.name==='copy').length;
 document.execCommand=command=>{
  assert.equal(command,'copy');document.execCalls++;
  if(commandError)throw commandError;
  if(noCopyEvent)return commandResult;
  document.copyEvents++;
  const data=new Map();
  const event={target:document.activeElement,defaultPrevented:false,immediateStopped:false,clipboardData:noClipboardData?null:{clearData(){data.clear();},setData(type,value){if(copyDataError)throw copyDataError;data.set(type,value);},getData(type){return data.get(type)??'';}},preventDefault(){this.defaultPrevented=true;},stopImmediatePropagation(){this.immediateStopped=true;},stopPropagation(){this.immediateStopped=true;}};
  for(const item of [...listeners.filter(item=>item.capture),...listeners.filter(item=>!item.capture)]){if(item.name!=='copy'||event.immediateStopped)continue;item.listener(event);}
  if(commandResult){if(event.defaultPrevented){if(data.has('text/plain'))document.clipboardText=data.get('text/plain');}else document.clipboardText=document.selectedText;}
  return commandResult;
 };
 for(const [name,value] of Object.entries({document,navigator:document.defaultView.navigator,window:document.defaultView,setTimeout:()=>0})){
  const descriptor=Object.getOwnPropertyDescriptor(globalThis,name);Object.defineProperty(globalThis,name,{configurable:true,writable:true,value});
  t.after(()=>descriptor?Object.defineProperty(globalThis,name,descriptor):delete globalThis[name]);
 }
 return document;
}

function assertClean(document){assert.equal(document.created.filter(element=>element.tagName==='TEXTAREA'&&element.isConnected).length,0,'temporary selection must be removed');assert.equal(document.listenerCount(),0,'copy event capture must be removed');}

test('LAN share dialog copies the exact project ID instead of an inert old selection',async t=>{
 const document=fixture(t);const expected='PE50EB81ACA9E';
 await copyText(expected,'项目编号已复制');
 assert.equal(document.clipboardText,expected);assert.equal(document.toasts.children.length,1);assert.equal(document.activeElement,document.button);assertClean(document);
});

test('LAN copy preserves a full reading URL with query, hash and Unicode',async t=>{
 const document=fixture(t);const expected='http://10.128.33.0:3210/?view=read&project=PE50EB81ACA9E#/page/页面_1';
 await copyText(expected);assert.equal(document.clipboardText,expected);assertClean(document);
});

test('secure Clipboard API success does not create a selection or call execCommand',async t=>{
 const document=fixture(t,{secure:true,writeText:async(text,document)=>{document.clipboardText=text;}});
 await copyText('读取链接');assert.equal(document.clipboardText,'读取链接');assert.equal(document.modernCalls,1);assert.equal(document.execCalls,0);assert.equal(document.created.filter(element=>element.tagName==='TEXTAREA').length,0);assert.equal(document.activeElement,document.button);
});

test('a rejected Clipboard API falls back to modal-local copy',async t=>{
 const document=fixture(t,{secure:true,writeText:async()=>{throw new Error('NotAllowedError');}});
 await copyText('链接 B');assert.equal(document.modernCalls,1);assert.equal(document.execCalls,1);assert.equal(document.clipboardText,'链接 B');assert.equal(document.toasts.children.length,1);assertClean(document);
});

test('an asynchronous copy failure does not reopen a share dialog the user closed',async t=>{
 let rejectWrite;
 const document=fixture(t,{secure:true,commandResult:false,writeText:()=>new Promise((resolve,reject)=>{rejectWrite=reject;})});
 const originalContent=document.modalContent.firstElementChild;
 const copying=copyText('项目编号');
 document.modal.close();rejectWrite(new Error('NotAllowedError'));
 assert.equal(await copying,false);
 assert.equal(document.modal.open,false,'a stale copy must not reopen the dialog');
 assert.ok(document.modalContent.firstElementChild===originalContent,'the original content remains untouched');
 assert.equal(document.modal.manualArea,undefined);assert.equal(document.toasts.children.length,1);
 assert.match(document.toasts.children[0].innerHTML,/复制失败.*重新复制/);assertClean(document);
});

test('an asynchronous copy failure preserves a newer dialog and its unsaved draft',async t=>{
 let rejectWrite;
 const document=fixture(t,{secure:true,commandResult:false,writeText:()=>new Promise((resolve,reject)=>{rejectWrite=reject;})});
 const copying=copyText('旧分享链接');
 modal('编辑项目资料','', '<textarea aria-label="资料草稿">新的资料内容</textarea>');
 const currentContent=document.modalContent.firstElementChild,draft=document.modal.manualArea;
 draft.value='新的资料内容：尚未保存';draft.focus();draft.setSelectionRange(2,6,'backward');
 rejectWrite(new Error('NotAllowedError'));
 assert.equal(await copying,false);
 assert.equal(document.modal.open,true);assert.ok(document.modalContent.firstElementChild===currentContent,'the newer dialog content remains untouched');
 assert.ok(document.modal.manualArea===draft,'a stale failure must not replace the new form');
 assert.equal(draft.value,'新的资料内容：尚未保存');assert.equal(document.activeElement,draft);
 assert.deepEqual([draft.selectionStart,draft.selectionEnd,draft.selectionDirection],[2,6,'backward']);
 assert.equal(document.toasts.children.length,1);assert.match(document.toasts.children[0].innerHTML,/复制失败.*重新复制/);assertClean(document);
});

test('HTTP avoids an exposed but unusable Clipboard API',async t=>{
 const document=fixture(t,{writeText:async()=>{throw new Error('Insecure context');}});
 await copyText('局域网编号');assert.equal(document.modernCalls??0,0);assert.equal(document.clipboardText,'局域网编号');assertClean(document);
});

test('copy capture prevents a graph copy handler from replacing plain share text and is then removed',async t=>{
 const document=fixture(t,{open:false});let intercepted=0;
 const graphCopy=event=>{intercepted++;event.clipboardData.setData('text/plain','flowchart LR\nA-->B');event.preventDefault();};
 document.addEventListener('copy',graphCopy);
 await copyText('project-id');assert.equal(document.clipboardText,'project-id');assert.equal(intercepted,0);assert.equal(document.listenerCount(),1);
 document.execCommand('copy');assert.equal(intercepted,1,'normal later canvas copy still reaches its handler');document.removeEventListener('copy',graphCopy);assertClean(document);
});

test('false copy result exposes manual text without a success toast',async t=>{
 const document=fixture(t,{commandResult:false});const expected='<链接 & 编号>';
 await copyText(expected);assert.equal(document.toasts.children.length,0);assert.equal(document.clipboardText,'外部旧剪贴板');assert.equal(document.modal.manualArea.value,expected);assertClean(document);
});

test('a thrown copy operation cleans up and exposes the exact manual text',async t=>{
 const document=fixture(t,{commandError:new Error('copy blocked')});
 await copyText('分享文本');assert.equal(document.toasts.children.length,0);assert.equal(document.modal.manualArea.value,'分享文本');assertClean(document);
});

test('a copy event write error is not reported as successful even if execCommand returns true',async t=>{
 const document=fixture(t,{copyDataError:new Error('write blocked')});
 await copyText('目标编号');assert.equal(document.toasts.children.length,0);assert.equal(document.modal.manualArea.value,'目标编号');assert.equal(document.clipboardText,'外部旧剪贴板');assertClean(document);
});

test('execCommand true without a copy event is not enough to claim a write',async t=>{
 const document=fixture(t,{noCopyEvent:true});
 await copyText('目标链接');assert.equal(document.toasts.children.length,0);assert.equal(document.modal.manualArea.value,'目标链接');assertClean(document);
});

test('failed focus cannot copy an unrelated selection or report success',async t=>{
 const document=fixture(t,{focusDenied:true});
 await copyText('目标编号');assert.equal(document.toasts.children.length,0);assert.equal(document.execCalls,0);assert.equal(document.modal.manualArea.value,'目标编号');assertClean(document);
});

test('copy restores previous input focus, caret direction and document ranges',async t=>{
 const document=fixture(t);const input=new Element('input',document);input.value='source text';document.modal.append(input);input.focus();input.setSelectionRange(2,7,'backward');
 await copyText('new clipboard');assert.equal(document.clipboardText,'new clipboard');assert.equal(document.activeElement,input);assert.deepEqual([input.selectionStart,input.selectionEnd,input.selectionDirection],[2,7,'backward']);assert.equal(document.selection.ranges[0].label,'existing document selection');assertClean(document);
});

test('empty and multiline text use the explicit event payload',async t=>{
 const document=fixture(t);await copyText('');assert.equal(document.clipboardText,'');
 const expected='第一行\r\n第二行 & <内容>\n🙂';await copyText(expected);assert.equal(document.clipboardText,expected);assertClean(document);
});
