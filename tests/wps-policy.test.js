import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeWpsAccess,normalizeWpsMembers,wpsRole,wpsOwner} from '../server/wps-policy.js';
const owner={companyId:'company',userId:'owner'},base={version:1,appId:'fixture',owner,members:[{companyId:'company',userId:'reader',role:'reader'}]};
test('WPS persisted policy requires an explicit member array and rejects dangerous or contradictory records',()=>{
 const {members,...missing}=base;assert.throws(()=>normalizeWpsAccess(missing),/成员|列表/);
 for(const value of [null,{},Array.from({length:201},(_,i)=>({companyId:'company',userId:'user'+i,role:'reader'})),[{...owner,role:'reader'}],[{companyId:'company',userId:'reader',role:'owner'}],[{companyId:'company',userId:'reader',role:'reader'},{companyId:'company',userId:'reader',role:'editor'}],JSON.parse('[{"companyId":"company","userId":"reader","role":"reader","__proto__":{}}]')])assert.throws(()=>normalizeWpsMembers(value,owner));
 assert.deepEqual(normalizeWpsAccess(base),base);
});
test('WPS account roles are scoped to application and company rather than a display name or requested role',()=>{
 assert.equal(wpsRole(base,{appId:'fixture',...owner}),'editor');assert.equal(wpsOwner(base,{appId:'fixture',...owner}),true);assert.equal(wpsRole(base,{appId:'fixture',companyId:'company',userId:'reader'}),'reader');
 for(const identity of [{appId:'other',...owner},{appId:'fixture',companyId:'other',userId:'owner'},{appId:'fixture',companyId:'company',userId:'unknown',name:'owner'}]){assert.equal(wpsRole(base,identity),null);assert.equal(wpsOwner(base,identity),false);}
});
