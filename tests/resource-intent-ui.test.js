import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {ProjectSession} from '../public/session.js';
import {createProjectManager} from '../public/project-manager.js';
import {confirmedWpsIdentity} from '../public/wps-login.js';
import {bindJoinAccess} from '../public/project-access-ui.js';

// Run the real authentication handler. Only its browser/session dependencies
// are substituted, so delayed success/error exercises the production guards.
const source=readFileSync(new URL('../public/wiki.js',import.meta.url),'utf8').replaceAll('\r\n','\n');
const start=source.indexOf('function joinProjectModal('),end=source.indexOf('\nfunction shareModal(',start);
assert.ok(start>=0&&end>start);
const handler=source.slice(start,end);
const deferred=()=>{let resolve,reject;const promise=new Promise((done,fail)=>{resolve=done;reject=fail;});return {promise,resolve,reject};};

function fixture({deferGuard=false}={}){
 const gate=deferred(),requested=deferred(),guard=deferred(),guardStarted=deferred(),listeners=[],closeEvents=[],result={cancelled:0,routes:0,scheduled:0,entered:0,closed:[],joins:[]};
 if(!deferGuard)guard.resolve();
 const dialog={open:false,addEventListener:(type,listener,options)=>{if(type==='close')listeners.push({listener,once:options?.once});}};
 function form(){
  const button={disabled:false},error={textContent:''},status={textContent:''},passwordWrapper={hidden:false},fields=new Map([['projectId','P_ONE'],['nickname','测试'],['password','test-password'],['role','reader']]),elements={};
  for(const [name]of fields){const field=new EventTarget();Object.assign(field,{name,disabled:false,required:name==='password',isConnected:true,closest:()=>passwordWrapper});Object.defineProperty(field,'value',{get:()=>fields.get(name),set:value=>fields.set(name,value)});elements[name]=field;}
  return {isConnected:true,button,error,fields,elements,
   closest:()=>dialog,querySelector:selector=>selector==='#join-error'?error:selector==='[data-access-status]'?status:button};
 }
 const original=form();let current=original,currentName='';
 const close=()=>{if(!dialog.open)return;result.closed.push(currentName);dialog.open=false;closeEvents.push(()=>{
  for(const item of [...listeners]){item.listener();if(item.once)listeners.splice(listeners.indexOf(item),1);}
 });};
 const session={ordinaryNickname:'测试',project:{id:'local_demo'},workspace:{workspaceId:'workspace'},room:null,storageKey:key=>key,assertWorkspaceCurrent(){},flushLocalWrites:async()=>{},refreshWorkspace:async()=>session.workspace,
  request:async(url,values)=>{const projectId=url.match(/\/projects\/([^/]+)\/join$/)[1];result.joins.push({...values,projectId});requested.resolve();await gate.promise;return {project:{id:projectId},token:'authenticated_token',clientId:'authenticated_client',nickname:values.nickname,role:values.role};},
  enter:value=>{result.entered++;session.project=value.project;session.room={projectId:value.project.id,token:value.token,clientId:value.clientId,role:value.role};},
  join:ProjectSession.prototype.join};
 const projectManager=createProjectManager({session,show(){},close,getDialog:()=>dialog,beforeSwitch:async()=>{guardStarted.resolve();await guard.promise;}});
 const scope={session,projectManager,confirmedWpsIdentity,state:{mode:'read'},params:new URLSearchParams(),
  $:selector=>selector==='#join-form'?current:selector==='#join-error'?current.error:dialog,
  FormData:class extends Map{constructor(control){super([...control.fields].filter(([name])=>!control.elements[name].disabled));}},
  bindJoinAccess:(control,options)=>bindJoinAccess(control,{...options,fetchImpl:async()=>({ok:true,json:async()=>({access:{mode:'protected',hasEditorPassword:true,hasReaderPassword:false}})})}),
  modal:title=>{currentName=title;dialog.open=true;},closeModal:close,flushDrafts(){},esc:String,icon:()=>'',readStore:()=>'',writeStore(){},toast(){},editHome(){},
  routeFromHash:()=>{result.routes++;},scheduleInitialAction:()=>{result.scheduled++;},
 };
 vm.runInNewContext(handler+'\nthis.openJoin=joinProjectModal;',scope);
 scope.openJoin('P_ONE','editor',{resourceActionAfterJoin:true,onCancelled:()=>{result.cancelled++;}});
 const dispatchClose=()=>{while(closeEvents.length)closeEvents.shift()();};
 return {gate,requested,guard,guardStarted,result,session,dialog,original,scope,
  submit:()=>original.onsubmit({preventDefault(){},currentTarget:original,target:original}),
  cancel:()=>{close();dispatchClose();},dispatchClose,
  replace:()=>{original.isConnected=false;current=form();currentName='后开的表单';dialog.open=true;return current;},
 };
}

for(const replace of [false,true])test(`cancelled authentication cannot resume the resource intent or close ${replace?'a later dialog':'the dismissed dialog'} on completion`,async()=>{
 const h=fixture(),joining=h.submit();await h.requested.promise;h.cancel();const later=replace?h.replace():null;
 h.gate.resolve();await joining;
 assert.equal(h.result.cancelled,1);assert.equal(h.result.routes,0);assert.equal(h.result.scheduled,0);
 assert.equal(h.result.entered,0);assert.equal(h.session.project.id,'local_demo');assert.equal(h.session.room,null);
 assert.deepEqual(h.result.closed,['取得编辑权限']);
 assert.equal(h.dialog.open,replace);if(later)assert.equal(later.error.textContent,'');
});

test('closing the authentication form during the project guard prevents the request and preserves a later dialog',async()=>{
 const h=fixture({deferGuard:true}),joining=h.submit();await h.guardStarted.promise;
 h.cancel();const later=h.replace();h.gate.resolve();h.guard.resolve();await joining;
 assert.equal(h.result.joins.length,0);assert.equal(h.result.entered,0);assert.equal(h.session.project.id,'local_demo');
 assert.equal(h.dialog.open,true);assert.equal(later.error.textContent,'');assert.equal(h.result.routes,0);assert.equal(h.result.scheduled,0);
 assert.deepEqual(h.result.closed,['取得编辑权限']);
});

test('a late authentication rejection does not write into a replacement form or throw on a removed one',async()=>{
 const h=fixture(),joining=h.submit();await h.requested.promise;h.cancel();const later=h.replace();later.error.textContent='新表单自己的提示';
 h.gate.reject(new Error('旧请求认证失败'));await joining;
 assert.equal(later.error.textContent,'新表单自己的提示');assert.equal(h.dialog.open,true);
 assert.equal(h.result.routes,0);assert.equal(h.result.scheduled,0);assert.deepEqual(h.result.closed,['取得编辑权限']);
});

test('successful authentication in its live form accepts the new session and resumes the requested editor action',async()=>{
 const h=fixture(),joining=h.submit();assert.equal(h.original.button.disabled,true);
 h.gate.resolve();await joining;h.dispatchClose();
 assert.equal(h.session.project.id,'P_ONE');assert.equal(h.result.joins[0].role,'editor');
 assert.equal(h.result.cancelled,0);assert.equal(h.result.routes,1);assert.equal(h.result.scheduled,1);
 assert.deepEqual(h.result.closed,['取得编辑权限']);assert.equal(h.dialog.open,false);
});

test('an authentication failure in the original form remains visible and permits a retry',async()=>{
 const h=fixture(),joining=h.submit();h.gate.reject(new Error('编辑密码不正确'));await joining;
 assert.equal(h.original.error.textContent,'编辑密码不正确');assert.equal(h.original.button.disabled,false);
 assert.equal(h.dialog.open,true);assert.equal(h.result.cancelled,0);assert.equal(h.result.scheduled,0);
});
