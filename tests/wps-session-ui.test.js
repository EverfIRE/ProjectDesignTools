import test from 'node:test';
import assert from 'node:assert/strict';
import {ProjectSession} from '../public/session.js';

function globalValue(t,key,value){const original=Object.getOwnPropertyDescriptor(globalThis,key);Object.defineProperty(globalThis,key,{configurable:true,writable:true,value});t.after(()=>original?Object.defineProperty(globalThis,key,original):delete globalThis[key]);}
const identity={appId:'app',companyId:'company',userId:'user',name:'真实 WPS 昵称'};
const project={id:'PTEST',name:'项目',revision:0,updatedAt:'2026-11-06T00:00:00.000Z',pages:[],documents:[]};
const access={mode:'wps',canManageAccess:true,wpsOwner:{companyId:'company',userId:'user'},wpsMembers:[{companyId:'company',userId:'member',role:'reader'}]};
const result={project,token:'capability',clientId:'client',nickname:identity.name,role:'editor',authProvider:'wps',wpsIdentity:identity,access};
function sessionFixture(t){const storage=new Map();globalValue(t,'sessionStorage',{setItem:(key,value)=>storage.set(key,value),getItem:key=>storage.get(key)||null});globalValue(t,'localStorage',{setItem(){},getItem(){return null;}});const session=new ProjectSession();session.openSocket=()=>{};session.disconnect=()=>{};return {session,storage};}

test('session creation forwards scoped WPS members and keeps only public room metadata',async t=>{
 const {session,storage}=sessionFixture(t);let body;session.request=async(_url,value)=>{body=value;return result;};await session.create({name:'项目',accessMode:'wps',wpsMembers:access.wpsMembers});assert.deepEqual(body.wpsMembers,access.wpsMembers);assert.equal(session.room.authProvider,'wps');assert.deepEqual(session.room.wpsIdentity,identity);assert.equal(session.room.access.canManageAccess,true);assert.equal(JSON.stringify([...storage.values()]).includes('wpsMembers'),false);assert.equal(JSON.stringify([...storage.values()]).includes('wpsOwner'),false);
});
test('private access settings use the current project capability and nonowners cannot update WPS policy',async t=>{
 const {session}=sessionFixture(t);session.enter(result);let options;globalValue(t,'fetch',async(_url,value)=>{options=value;return Response.json({access});});const settings=await session.getAccess();assert.equal(options.headers.Authorization,'Bearer capability');assert.deepEqual(settings.wpsMembers,access.wpsMembers);session.room.access.canManageAccess=false;session.request=async()=>{assert.fail('nonowner must not send policy mutation');};await assert.rejects(session.updateAccess({accessMode:'open'}),/管理|所有者|创建者/);
});
