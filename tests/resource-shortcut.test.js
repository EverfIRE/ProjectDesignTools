import test from 'node:test';
import assert from 'node:assert/strict';
import {isResourceShortcut} from '../public/resource-actions.js';
import {Element} from './helpers/canvas-dom.js';

const key = target => ({key:'b',code:'KeyB',target});
test('B opens resources on the page while modified shortcuts and composing text retain their meanings',()=>{
 const page=new Element('main',{});
 assert.equal(isResourceShortcut(key(page)),true);
 assert.equal(isResourceShortcut({...key(page),key:'B'}),true);
 for(const patch of [{ctrlKey:true},{metaKey:true},{altKey:true},{shiftKey:true},{repeat:true},{isComposing:true},{defaultPrevented:true}])assert.equal(isResourceShortcut({...key(page),...patch}),false);
 assert.equal(isResourceShortcut({...key(page),key:'Process'}),false);
});

test('B does not steal typing from text controls, nested editors, spreadsheets or keyboard-driven runtimes',()=>{
 for(const tag of ['input','textarea','select','canvas','iframe'])assert.equal(isResourceShortcut(key(new Element(tag,{}))),false,tag);
 for(const [attribute,value] of [['contenteditable',''],['contenteditable','true'],['contenteditable','plaintext-only'],['role','textbox'],['role','grid'],['role','combobox'],['data-keyboard-owner','']]){
  const owner=new Element('div',{}),nested=new Element('span',{});owner.setAttribute(attribute,value);owner.append(nested);
  assert.equal(isResourceShortcut(key(nested)),false,`${attribute}=${value}`);
 }
 const sheet=new Element('div',{});sheet.className='ws-editor-grid ws-scroll';
 assert.equal(isResourceShortcut(key(sheet)),false,'a selected cell starts editing on printable keys even without an input');
 const field=new Element('input',{}),shadowHost=new Element('custom-editor',{});
 assert.equal(isResourceShortcut({...key(shadowHost),composedPath:()=>[field,shadowHost]}),false,'retargeting across a shadow root must preserve the input');
});

test('the previous explicit resource chord remains available in text controls',()=>{
 const input=new Element('textarea',{});
 assert.equal(isResourceShortcut({target:input,ctrlKey:true,altKey:true,code:'KeyM'}),true);
 assert.equal(isResourceShortcut({target:input,metaKey:true,altKey:true,code:'KeyM',key:'µ'}),true);
});
