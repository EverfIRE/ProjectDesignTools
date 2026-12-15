import test from 'node:test';
import assert from 'node:assert/strict';
import { ProjectSession } from '../public/session.js';
import { applyOperations } from '../public/core/operations.js';
import { createDefaultHome } from '../public/core/home.js';

function fixture(name='理线 · 项目知识库',id='local') {
  const time='2025-01-01T00:00:00.000Z';
  return {id,name,revision:12,createdAt:time,updatedAt:time,home:{...createDefaultHome(),title:'我自己的首页'},pages:[{id:'guide',parentId:null,title:'用户的理线资料',icon:'📄',summary:'我的自定义摘要',tags:[],order:0,archived:false,createdAt:time,updatedAt:time,blocks:[{id:'intro',type:'markdown',span:12,content:'这里是保留的用户正文。'}]}],documents:[{id:'welcome',name:'用户图表',mode:'graph',source:'',graph:{direction:'LR',nodes:[],edges:[],groups:[]}}]};
}
function installStorage(t,original,{failWrites=false}={}) {
  const key='linkweave:local:v1',values=new Map([[key,JSON.stringify(original)]]);
  const descriptor=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  const storage={getItem:key=>values.get(key)??null,setItem(key,value){if(failWrites)throw new Error('quota');values.set(key,value);},removeItem:key=>values.delete(key)};
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:storage});
  t.after(()=>descriptor?Object.defineProperty(globalThis,'localStorage',descriptor):delete globalThis.localStorage);
  return {read:()=>JSON.parse(values.get(key))};
}

for(const name of ['理线 · 项目知识库','理线·项目知识库'])test(`opening a saved default local workspace migrates ${name} without changing user content`,t=>{
  const original=applyOperations(fixture(name),[]),storage=installStorage(t,original),session=new ProjectSession();
  session.loadLocal(fixture('我的工作空间'));
  assert.equal(session.project.name,'我的工作空间');
  assert.equal(storage.read().name,'我的工作空间');
  assert.equal(session.status,'local');
  for(const key of ['id','revision','createdAt','updatedAt','pages','documents','home'])assert.deepEqual(session.project[key],original[key]);
});

test('custom project names and names from shared projects are preserved',t=>{
  for(const [name,id] of [['理线 · 项目知识库：团队资料','local'],['我自己的项目','local'],['理线 · 项目知识库','SHARED1']]){
    const original=fixture(name,id),storage=installStorage(t,original),session=new ProjectSession();
    session.loadLocal(fixture('我的工作空间'));
    assert.equal(session.project.name,name);
    assert.equal(storage.read().name,name);
  }
});

test('a migration that cannot be persisted reports unsaved local state',t=>{
  const original=fixture(),storage=installStorage(t,original,{failWrites:true}),notices=[],session=new ProjectSession({onNotice:(message,type)=>notices.push({message,type})});
  session.loadLocal(fixture('我的工作空间'));
  assert.equal(session.project.name,'我的工作空间');
  assert.equal(storage.read().name,original.name);
  assert.equal(session.status,'local-unsaved');
  assert.ok(notices.some(n=>n.type==='error'));
});
