import test from 'node:test';
import assert from 'node:assert/strict';
import {accessSummary,passwordRequired,bindJoinAccess} from '../public/project-access-ui.js';

const policies={protected:{mode:'protected',hasEditorPassword:true,hasReaderPassword:false},preview:{mode:'public-read',hasEditorPassword:true,hasReaderPassword:false},open:{mode:'open',hasEditorPassword:false,hasReaderPassword:false}};
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function input(value=''){
 const handlers=new Map(),label={hidden:false};
 return {value,required:false,disabled:false,label,handlers,closest:()=>label,addEventListener(type,fn){handlers.set(type,fn);},removeEventListener(type,fn){if(handlers.get(type)===fn)handlers.delete(type);},emit(type){handlers.get(type)?.({target:this});}};
}
function formFixture(role='reader'){
 const status={textContent:'',dataset:{}},form={isConnected:true,elements:{projectId:input('PTEST'),role:input(role),password:input('')},querySelector:()=>status,closest:()=>({open:true})};
 return {form,status};
}
const response=access=>({ok:true,json:async()=>({access})});

test('password requirements follow requested role and unknown policies remain protected',()=>{
 for(const role of ['reader','editor']){assert.equal(passwordRequired(policies.protected,role),true);assert.equal(passwordRequired(policies.open,role),false);assert.equal(passwordRequired(null,role),true);}
 assert.equal(passwordRequired(policies.preview,'reader'),false);assert.equal(passwordRequired(policies.preview,'editor'),true);
 assert.match(accessSummary(policies.preview),/预览无需密码/);assert.match(accessSummary(policies.open),/都无需密码/);assert.match(accessSummary(policies.protected),/均需密码/);
});

test('real join form binder hides disabled password inputs only for an allowed passwordless role',async()=>{
 const {form,status}=formFixture();const requests=[];
 const binding=bindJoinAccess(form,{autoStart:false,fetchImpl:async url=>{requests.push(url);return response(policies.preview);}});
 await binding.refresh();assert.equal(form.elements.password.required,false);assert.equal(form.elements.password.disabled,true);assert.equal(form.elements.password.label.hidden,true);assert.match(status.textContent,/编辑需要密码/);
 form.elements.role.value='editor';form.elements.role.emit('change');assert.equal(form.elements.password.required,true);assert.equal(form.elements.password.disabled,false);assert.equal(form.elements.password.label.hidden,false);
 assert.deepEqual(requests,['/api/projects/PTEST/access']);binding.dispose();
});

test('new project, detached form and changed workspace discard a late policy response',async()=>{
 for(const change of ['project','detach','workspace']){
  const {form,status}=formFixture();const session={workspace:{workspaceId:'first'}};let resolve;
  const binding=bindJoinAccess(form,{autoStart:false,session,fetchImpl:()=>new Promise(done=>{resolve=done;})});
  const pending=binding.refresh();
  if(change==='project')form.elements.projectId.value='POTHER';
  if(change==='detach')form.isConnected=false;
  if(change==='workspace')session.workspace.workspaceId='second';
  resolve(response(policies.open));await pending;
  assert.equal(form.elements.password.required,true,change);assert.ok(!status.textContent.includes('都无需密码'),change);binding.dispose();
 }
});

test('a later project request wins even when an earlier open policy arrives last',async()=>{
 const {form}=formFixture('editor');const pending=[];
 const binding=bindJoinAccess(form,{autoStart:false,fetchImpl:()=>new Promise(resolve=>pending.push(resolve))});
 const first=binding.refresh();form.elements.projectId.value='POTHER';const second=binding.refresh();
 pending[1](response(policies.protected));await second;pending[0](response(policies.open));await first;
 assert.equal(form.elements.password.required,true);assert.equal(form.elements.password.disabled,false);binding.dispose();
});

test('lookup failures and malformed access responses do not leave a stale passwordless form',async()=>{
 const {form,status}=formFixture();let fail=false;
 const binding=bindJoinAccess(form,{autoStart:false,fetchImpl:async()=>{if(fail)throw new Error('网络不可用');return response(policies.open);}});
 await binding.refresh();assert.equal(form.elements.password.disabled,true);fail=true;await binding.refresh();
 assert.equal(form.elements.password.required,true);assert.equal(form.elements.password.disabled,false);assert.match(status.textContent,/网络不可用/);binding.dispose();
 const next=formFixture();const malformed=bindJoinAccess(next.form,{autoStart:false,fetchImpl:async()=>response({mode:'unknown'})});await malformed.refresh();assert.equal(next.form.elements.password.required,true);malformed.dispose();
});

test('binding disposal removes input listeners and ignores already-started results',async()=>{
 const {form}=formFixture();let resolve;const binding=bindJoinAccess(form,{autoStart:false,fetchImpl:()=>new Promise(done=>{resolve=done;})});
 const pending=binding.refresh();binding.dispose();resolve(response(policies.open));await pending;await tick();
 assert.equal(form.elements.password.required,true);assert.equal(form.elements.projectId.handlers.size,0);assert.equal(form.elements.role.handlers.size,0);
});
