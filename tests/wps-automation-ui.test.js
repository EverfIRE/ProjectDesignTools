import test from 'node:test';import assert from 'node:assert/strict';import {withProjectAutomation,getProjectAutomationCatalog} from '../public/project-automation.js';
test('WPS automation forwards scoped members without demanding an unrelated project password',async()=>{
 let created;const session={nickname:'本机昵称',create:async fields=>{created=fields;},project:null},manager={busy:false,perform:work=>work(),opened:async()=>{}},base={state:()=>({}),list:()=>[],call:()=>{throw Error('unexpected');}};
 const members=[{companyId:'company',userId:'user',role:'reader'}],bridge=withProjectAutomation(base,{session,manager});await bridge.call('ui.projects.create',{storage:'server',name:'WPS工程',nickname:'测试',accessMode:'wps',wpsMembers:members});assert.equal(created.accessMode,'wps');assert.deepEqual(created.wpsMembers,members);assert.equal(created.password,undefined);assert.ok(getProjectAutomationCatalog().find(item=>item.name==='ui.projects.create').parameters.properties.wpsMembers);
});
