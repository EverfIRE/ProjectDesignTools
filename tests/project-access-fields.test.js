import test from 'node:test';
import assert from 'node:assert/strict';
import {projectAccessFields,bindProjectAccessFields,projectAccessValues} from '../public/project-access-fields.js';

const protectedAccess={mode:'protected',hasEditorPassword:true,hasReaderPassword:true};
function input(value=''){return {value,disabled:false,required:false,checked:false,listeners:{},addEventListener(name,fn){this.listeners[name]=fn;},removeEventListener(name){delete this.listeners[name];}};}
function formFixture(mode='protected'){
 const elements={accessMode:input(mode),password:input('secret'),confirmPassword:input('secret'),readerPassword:input('reader'),clearReaderPassword:input(),storage:input('server')};
 const wrappers=new Map(['[data-access-description]','[data-access-editor]','[data-access-confirm]','[data-access-reader]','[data-access-clear-reader]'].map(key=>[key,{hidden:false,textContent:''}]));
 return {elements,querySelector:selector=>wrappers.get(selector),wrappers};
}

test('access fields default to protected and label each real admission policy',()=>{
 const html=projectAccessFields();assert.match(html,/value="protected" selected/);assert.match(html,/value="public-read"/);assert.match(html,/value="open"/);
 assert.match(html,/编辑密码/);assert.match(projectAccessFields({existingAccess:protectedAccess}),/clearReaderPassword/);
 assert.doesNotMatch(projectAccessFields({existingAccess:{mode:'open',hasEditorPassword:false,hasReaderPassword:false}}),/clearReaderPassword/);
});

test('creation and import fields disable hidden passwords and require only the selected role password',()=>{
 const form=formFixture(),binding=bindProjectAccessFields(form,{isServer:()=>form.elements.storage.value==='server'});
 assert.equal(form.elements.password.required,true);assert.equal(form.elements.confirmPassword.required,true);
 form.elements.accessMode.value='public-read';binding.refresh();assert.equal(form.elements.password.required,true);assert.equal(form.elements.readerPassword.disabled,true);
 form.elements.accessMode.value='open';binding.refresh();assert.equal(form.elements.password.required,false);assert.equal(form.elements.password.disabled,true);assert.equal(form.wrappers.get('[data-access-editor]').hidden,true);
 form.elements.accessMode.value='protected';form.elements.storage.value='local';binding.refresh();assert.equal(form.elements.accessMode.disabled,true);assert.equal(form.elements.password.required,false);assert.equal(form.elements.readerPassword.disabled,true);
 form.elements.storage.value='server';binding.refresh();assert.equal(form.elements.password.required,true);assert.equal(form.elements.accessMode.disabled,false);binding.dispose();
});

test('existing settings preserve omitted credentials, allow explicit reader clearing, and demand a password when closing an open project',()=>{
 const form=formFixture(),binding=bindProjectAccessFields(form,{existingAccess:protectedAccess});assert.equal(form.elements.password.required,false);
 assert.deepEqual(projectAccessValues({accessMode:'protected',password:'',readerPassword:''},{existingAccess:protectedAccess}),{accessMode:'protected'});
 assert.deepEqual(projectAccessValues({accessMode:'protected',clearReaderPassword:'on'},{existingAccess:protectedAccess}),{accessMode:'protected',readerPassword:''});
 form.elements.clearReaderPassword.checked=true;binding.refresh();assert.equal(form.elements.readerPassword.disabled,true);
 const open=formFixture();bindProjectAccessFields(open,{existingAccess:{mode:'open',hasEditorPassword:false,hasReaderPassword:false}});assert.equal(open.elements.password.required,true);
});

test('payload extraction never forwards hidden credentials in passwordless policies',()=>{
 assert.deepEqual(projectAccessValues(new Map([['accessMode','open'],['password','stale'],['readerPassword','stale']])),{accessMode:'open'});
 assert.deepEqual(projectAccessValues({accessMode:'public-read',password:'secret',readerPassword:'stale'}),{accessMode:'public-read',password:'secret'});
 assert.deepEqual(projectAccessValues({password:'secret'}),{accessMode:'protected',password:'secret'});
 assert.throws(()=>projectAccessValues({accessMode:'invalid'}),/访问/);
});
