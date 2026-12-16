import test from 'node:test';import assert from 'node:assert/strict';import {withProjectAutomation,getProjectAutomationCatalog} from '../public/project-automation.js';
test('WPS automation rejects client grants and can create without a password',async()=>{
 let created;const session={nickname:'本机昵称',create:async fields=>{created=fields;},project:null},manager={busy:false,perform:work=>work(),opened:async()=>{}},base={state:()=>({}),list:()=>[],call:()=>{throw Error('unexpected');}};
 const bridge=withProjectAutomation(base,{session,manager});
 const args={storage:'server',name:'WPS工程',nickname:'测试',accessMode:'wps'};
 for(const key of ['wpsMembers','wpsGroups']){
  const grant={companyId:'company',role:'reader',...(key==='wpsMembers'?{userId:'user'}:{groupId:'group'})};
  await assert.rejects(bridge.call('ui.projects.create',{...args,[key]:[grant]}),{code:'INVALID_ARGUMENT'});
  assert.equal(created,undefined);
  for(const name of ['ui.projects.create','ui.projects.migrate','ui.projects.import']){
   assert.equal(getProjectAutomationCatalog().find(item=>item.name===name).parameters.properties[key],undefined);
  }
 }
 await bridge.call('ui.projects.create',args);
 assert.equal(created.accessMode,'wps');
 for(const key of ['wpsMembers','wpsGroups','nickname','password'])assert.equal(Object.hasOwn(created,key),false);
});
