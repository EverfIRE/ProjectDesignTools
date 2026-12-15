import test from 'node:test';
import assert from 'node:assert/strict';
import {readInitialAction,initialActionReadiness} from '../public/resource-intent.js';
import {renderResourceLibrary} from '../public/resource-library.js';
import {CREATABLE_RESOURCE_TYPES,RESOURCE_KINDS,RESOURCE_PAYLOAD_FIELDS} from '../public/core/resource-references.js';

test('the library and new-tab intents agree on independently creatable resources',()=>{
 const menu=renderResourceLibrary([],{canManage:true,onCreate(){}});
 const menuKinds=[...menu.matchAll(/data-resource-create="([^"]+)"/g)].map(match=>match[1]);
 assert.deepEqual(menuKinds,CREATABLE_RESOURCE_TYPES.map(type=>type.kind));
 assert.deepEqual(RESOURCE_KINDS,Object.keys(RESOURCE_PAYLOAD_FIELDS));
 for(const type of CREATABLE_RESOURCE_TYPES){
  const action='new-'+type.kind;
  assert.equal(readInitialAction(new URLSearchParams({action})).action,action);
 }
 for(const action of ['new-image','new-video'])assert.equal(readInitialAction(new URLSearchParams({action})),null);
});

test('a restored server action waits for its snapshot and is not consumed against demo data',()=>{
 const intent=readInitialAction(new URLSearchParams('project=P_ONE&action=new-spreadsheet'));
 const session={isShared:true,room:{projectId:'P_ONE'},project:{id:'local_demo'},ready:false,role:'editor',writable:false};
 assert.equal(initialActionReadiness(intent,session),'waiting');
 session.project={id:'P_ONE'};session.ready=true;session.writable=true;
 assert.equal(initialActionReadiness(intent,session),'ready');
});

test('a new isolated tab must authenticate for its intended project instead of creating in the demo',()=>{
 for(const action of ['new-page','new-spreadsheet-page','new-smart-table-page','new-spreadsheet','new-graph','new-plot','new-webgl','import']){
  const intent=readInitialAction(new URLSearchParams({project:'P_ONE',action}));
  assert.equal(initialActionReadiness(intent,{isShared:false,project:{id:'local_demo'},writable:true}),'authenticate');
  assert.equal(initialActionReadiness(intent,{isShared:true,room:{projectId:'P_TWO'},project:{id:'P_TWO'},ready:true,writable:true}),'authenticate');
  assert.equal(initialActionReadiness(intent,{isShared:true,room:{projectId:'P_ONE'},project:{id:'P_ONE'},ready:true,role:'reader',writable:false}),'authenticate');
 }
});

test('local actions wait for the requested local project and unknown actions are ignored',()=>{
 const intent=readInitialAction(new URLSearchParams('local=local_one&action=import'));
 const session={isShared:false,project:{id:'local_one'},activeLocalProjectId:'local_one',writable:true};
 assert.equal(initialActionReadiness(intent,session),'ready');
 assert.equal(initialActionReadiness(intent,{...session,activeLocalProjectId:'local_two'}),'waiting');
 assert.equal(readInitialAction(new URLSearchParams('action=execute-code')),null);
 assert.equal(initialActionReadiness(null,session),'none');
});
