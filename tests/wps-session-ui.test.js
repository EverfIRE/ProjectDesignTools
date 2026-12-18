import test from 'node:test';
import assert from 'node:assert/strict';
import {ProjectSession} from '../public/session.js';
import {initializeWorkspace} from '../public/workspace-context.js';

test('workspace suppresses a stale IP sign-in link on a domain, retains the reason and preserves HTTPS upgrades', async t=>{
 const domain='https://studio.example.org:8443',ip='https://192.168.3.20:3210';
 const data={workspaceId:'ws_'+'1'.repeat(64),projects:[],wpsSignIn:true,secureOrigin:ip,publicUrl:ip};
 globalValue(t,'location',new URL(domain));
 globalValue(t,'fetch',async()=>Response.json(data));
 const legacy=await initializeWorkspace();
 assert.equal(legacy.secureOrigin,undefined);
 assert.equal(legacy.publicUrl,undefined);
 assert.equal(legacy.wpsSignIn,undefined);
 assert.match(legacy.wpsSignInError,/回调.*域名/);
 delete data.secureOrigin;
 data.wpsSignInError='请联系管理员核对 WPS 已登记的回调地址。';
 const blocked=await initializeWorkspace();
 assert.equal(blocked.wpsSignInError,data.wpsSignInError);
 assert.equal(blocked.wpsSignIn,undefined);
 delete data.wpsSignInError;
 data.secureOrigin=data.publicUrl=domain;
 globalThis.location=new URL('http://192.168.3.20/');
 assert.deepEqual(await initializeWorkspace(),data);
});

function globalValue(t,key,value){const original=Object.getOwnPropertyDescriptor(globalThis,key);Object.defineProperty(globalThis,key,{configurable:true,writable:true,value});t.after(()=>original?Object.defineProperty(globalThis,key,original):delete globalThis[key]);}
const identity={appId:'app',companyId:'company',userId:'user',name:'真实 WPS 昵称'};
const project={id:'PTEST',name:'项目',revision:0,updatedAt:'2026-11-06T00:00:00.000Z',pages:[],documents:[]};
const access={mode:'wps',canManageAccess:true,wpsOwner:{companyId:'company',userId:'user'},wpsMembers:[{companyId:'company',userId:'member',role:'reader'}]};
const result={project,token:'capability',clientId:'client',nickname:identity.name,role:'editor',authProvider:'wps',wpsIdentity:identity,access};
function sessionFixture(t){const storage=new Map();globalValue(t,'sessionStorage',{setItem:(key,value)=>storage.set(key,value),getItem:key=>storage.get(key)||null});globalValue(t,'localStorage',{setItem(){},getItem(){return null;}});const session=new ProjectSession();session.openSocket=()=>{};session.disconnect=()=>{};return {session,storage};}

test('session creation omits scoped WPS members and keeps only public room metadata',async t=>{
 const {session,storage}=sessionFixture(t);let body;session.request=async(_url,value)=>{body=value;return result;};await session.create({name:'项目',accessMode:'wps',wpsMembers:access.wpsMembers});assert.equal(Object.hasOwn(body,'wpsMembers'),false);assert.equal(session.room.authProvider,'wps');assert.deepEqual(session.room.wpsIdentity,identity);assert.equal(session.room.access.canManageAccess,true);assert.equal(JSON.stringify([...storage.values()]).includes('wpsMembers'),false);assert.equal(JSON.stringify([...storage.values()]).includes('wpsOwner'),false);
});
test('WPS access uses the current capability and neither owners nor editors can change a bound project policy',async t=>{
 const {session}=sessionFixture(t);session.enter(result);let options;globalValue(t,'fetch',async(_url,value)=>{options=value;return Response.json({access});});const settings=await session.getAccess();assert.equal(options.headers.Authorization,'Bearer capability');assert.equal(settings.wpsMembers,undefined);
 assert.equal(settings.wpsOwner,undefined);
 assert.equal(settings.canManageAccess,true);
 session.request=async()=>{assert.fail('the client must not send a bound project policy mutation');};
 for(const owner of [true,false]){
  session.room.access.canManageAccess=owner;
  await assert.rejects(session.updateAccess({accessMode:'open'}),/服务端管理/);
 }

});

test('private project links only auto-join after verification and never submit the device login or a requested role',async t=>{
 const {createProjectManager}=await import('../public/project-manager.js');
 globalValue(t,'location',{search:'?project=PTEST'});
 let authenticated=false;
 globalValue(t,'fetch',async path=>{
  assert.equal(path,'/api/auth/wps/status');
  return Response.json({available:true,authenticated,...(authenticated?{identity}:{})});
 });
 const calls=[];
 const session={
  ordinaryNickname:'普通设备名',
  async initializeLocalProjects(){},
  async openDemo(){},
  async getAccess(){return access;},
  async join(...args){calls.push(args);}
 };
 const manager=createProjectManager({session});
 assert.deepEqual(await manager.start(),{restored:false,join:'PTEST'});
 assert.equal(calls.length,0);
 authenticated=true;
 assert.deepEqual(await manager.start(),{restored:true});
 assert.deepEqual(calls,[[{projectId:'PTEST'},{expectedWps:identity}]]);
});

test('the WPS profile never supplies a default name to a normal project',t=>{
 const {session}=sessionFixture(t);session.enter(result);
 assert.equal(session.nickname,identity.name);
 assert.equal(session.ordinaryNickname,'本机用户');
 session.temporaryNickname='张三';
 assert.equal(session.ordinaryNickname,'张三');
});

test('reconnection accepts updated profile details but blocks a different WPS account before replay',t=>{
 const {session}=sessionFixture(t);
 const sent=[];
 globalValue(t,'location',{protocol:'https:',host:'test.invalid'});
 globalValue(t,'WebSocket',class {
  static OPEN=1;
  readyState=1;
  send(data){sent.push(JSON.parse(data));}
  close(){this.readyState=3;}
 });
 session.enter(result);
 ProjectSession.prototype.openSocket.call(session);
 const snapshot=profile=>session.socket.onmessage({data:JSON.stringify({...result,type:'snapshot',wpsIdentity:profile,nickname:profile.name})});
 snapshot({...identity,name:'新姓名'});
 assert.equal(session.room.wpsIdentity.name,'新姓名');
 assert.equal(session.status,'synced');
 session.pending=[{opId:'original-pending',ops:[]}];
 snapshot({...identity,userId:'another'});
 assert.equal(session.status,'expired');
 assert.equal(session.room.wpsIdentity.userId,identity.userId);
 assert.equal(session.pending[0].opId,'original-pending');
 assert.equal(session.socket.readyState,3);
 assert.equal(sent.length,0);
});

test('a WPS reconnect cannot replay queued changes on a snapshot missing the account',t=>{
 const {session}=sessionFixture(t);
 globalValue(t,'location',{protocol:'https:',host:'test.invalid'});
 globalValue(t,'WebSocket',class {
  static OPEN=1;
  readyState=1;
  send(){assert.fail('unverified snapshot must not send operations');}
  close(){this.readyState=3;}
 });
 session.enter(result);
 ProjectSession.prototype.openSocket.call(session);
 session.pending=[{opId:'unconfirmed',ops:[]}];
 session.socket.onmessage({data:JSON.stringify({type:'snapshot',project:result.project,role:'editor',clientId:result.clientId})});
 assert.equal(session.status,'expired');
 assert.equal(session.pending[0].opId,'unconfirmed');
 assert.equal(session.socket.readyState,3);
});
