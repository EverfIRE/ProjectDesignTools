import test from 'node:test';
import assert from 'node:assert/strict';
import { readWpsStatus, openWpsLogin, openWpsCloudWiki, bindWpsSubmitGate, bindWpsIdentity, logoutWps } from '../public/wps-login.js';

const identity={appId:'app',companyId:'company',userId:'user',name:'测试账号'};
const response=body=>({ok:true,json:async()=>body});
function windowFixture(){const handlers=new Map(),popup={closed:false,close(){this.closed=true;}};return {location:{origin:'http://127.0.0.1:9000'},popup,opened:[],open(...args){this.opened.push(args);return popup;},addEventListener(name,handler){handlers.set(name,handler);},removeEventListener(name,handler){if(handlers.get(name)===handler)handlers.delete(name);},message(data,source=popup,origin='http://127.0.0.1:9000'){handlers.get('message')?.({data,source,origin});},handlers};}

test('popup accepts only its own same-origin completion and verifies identity with a fresh status request',async()=>{
 const windowImpl=windowFixture(),calls=[];
 const pending=openWpsLogin({windowImpl,fetchImpl:async(url,options)=>{calls.push({url,options});return response({available:true,authenticated:true,identity});}});
 assert.equal(windowImpl.opened.length,1,'popup opens before awaiting network');
 windowImpl.message({type:'wenshu-wps-auth-complete',ok:true},windowImpl.popup,'https://other.example');
 windowImpl.message({type:'wenshu-wps-auth-complete',ok:true},{closed:false});
 assert.equal(calls.length,0);
 windowImpl.message({type:'wenshu-wps-auth-complete',ok:true,token:'must-not-be-trusted'});
 const status=await pending;assert.deepEqual(status.identity,identity);assert.equal(calls.length,1);assert.equal(calls[0].url,'/api/auth/wps/status');assert.equal(calls[0].options.credentials,'same-origin');assert.equal(windowImpl.popup.closed,true);assert.equal(windowImpl.handlers.size,0);
});
test('completion cannot manufacture an authenticated identity or write to an obsolete form',async()=>{
 for(const mode of ['unauthenticated','obsolete']){let current=true;const windowImpl=windowFixture();const pending=openWpsLogin({windowImpl,isCurrent:()=>current,fetchImpl:async()=>response({available:true,authenticated:false})});if(mode==='obsolete')current=false;windowImpl.message({type:'wenshu-wps-auth-complete',ok:true});await assert.rejects(pending,mode==='obsolete'?/改变|关闭|失效/:/确认|登录/);assert.equal(windowImpl.popup.closed,true);}
});

test('domain logins retain the original HTTPS authority and only accept callbacks from the original port', async()=>{
 const windowImpl=windowFixture(),origin='https://studio.example.org:8443';
 windowImpl.location.origin=origin;
 const pending=openWpsLogin({windowImpl,fetchImpl:async(path,init)=>{
  assert.equal(init.redirect,'error');
  return response({available:true,authenticated:true,identity});
 }});
 assert.equal(new URL(windowImpl.opened[0][0],origin).origin,origin);
 const ok={type:'wenshu-wps-auth-complete',ok:true};
 for(const other of ['https://192.168.3.20:3210','https://studio.example.org','http://studio.example.org:8443']){
  windowImpl.message(ok,windowImpl.popup,other);
  assert.equal(windowImpl.popup.closed,false);
 }
 windowImpl.message(ok,windowImpl.popup,origin);
 assert.deepEqual((await pending).identity,identity);
});

test('domain WPS forms block stale IP or unknown secure-login targets and retain IP-to-domain upgrades',async()=>{
 const domain='https://studio.example.org:8443',ip='https://192.168.3.20:3210';
 for(const [origin,secureOrigin,allowed] of [[domain,ip,false],[domain,undefined,false],[domain,'https://[fd00::1]',false],
    ['http://studio.example.org',domain,true],['http://192.168.3.20',domain,true],['http://localhost',ip,true]]){
  const windowImpl=windowFixture(),button=new EventTarget(),form={isConnected:true};
  windowImpl.location.origin=origin;
  const container={querySelector:selector=>selector==='[data-wps-login]'?button:null};
  const fetchImpl=async()=>response({available:false,authenticated:false,secureLogin:true,secureOrigin});
  const binding=bindWpsIdentity(form,{container,windowImpl,fetchImpl});
  const state=await binding.refresh();
  assert.equal(button.disabled,!allowed);
  await assert.rejects(binding.ensureAuthenticated(),{code:allowed?'WPS_SECURE_WORKSPACE':'WPS_UNAVAILABLE'});
  assert.equal(windowImpl.opened.length,allowed?1:0);
  if(allowed)assert.equal(windowImpl.opened[0][0],'/api/auth/wps/workspace');
  else assert.match(state.message,/回调.*域名/);
  binding.dispose();
 }
});

test('Wiki authorization only resumes after its own popup and server confirmation', async () => {
  const windowImpl = windowFixture();
  const status = { available:true, authorized:true };
  let checks = 0;
  const pending = openWpsCloudWiki({ windowImpl, readStatus:async () => { checks++; return status; } });
  assert.equal(windowImpl.opened[0][0], '/api/auth/wps/cloud-wiki/start');
  windowImpl.message({ type:'wenshu-wps-cloud-relations-complete', ok:true });
  windowImpl.message({ type:'wenshu-wps-cloud-wiki-complete', ok:true }, { closed:false });
  assert.equal(checks, 0);
  windowImpl.message({ type:'wenshu-wps-cloud-wiki-complete', ok:true });
  assert.strictEqual(await pending, status);
  assert.equal(checks, 1);
  assert.equal(windowImpl.popup.closed, true);
});
test('blocked popups and unavailable or malformed status responses do not claim login success',async()=>{
 const windowImpl=windowFixture();windowImpl.open=()=>null;await assert.rejects(openWpsLogin({windowImpl}),/弹窗/);
 const status=await readWpsStatus({fetchImpl:async()=>response({available:false,authenticated:false,message:'尚未配置 WPS 应用'})});assert.equal(status.available,false);
 await assert.rejects(readWpsStatus({fetchImpl:async()=>response({available:true,authenticated:true})}),/身份|响应/);
 const long={...identity,companyId:'c'.repeat(256),userId:'u'.repeat(256)};assert.deepEqual((await readWpsStatus({fetchImpl:async()=>response({available:true,authenticated:true,identity:long})})).identity,long);
});
test('an authenticated WPS subject remains valid when its optional display name is empty',async()=>{
 const status=await readWpsStatus({fetchImpl:async()=>response({available:true,authenticated:true,identity:{...identity,name:''}})});
 assert.equal(status.authenticated,true);assert.equal(status.identity.userId,'user');assert.equal(status.identity.name,'');
});
test('WPS avatar is optional and only an unsigned HTTPS WPS-owned URL survives status normalization',async()=>{
 const read=avatarUrl=>readWpsStatus({fetchImpl:async()=>response({available:true,authenticated:true,identity:{...identity,avatarUrl}})});
 const trusted='https://wps-home.wpscdn.cn/images/synthetic-avatar.png';
 assert.deepEqual((await read(trusted)).identity,{...identity,avatarUrl:trusted});
 for(const unsafe of ['http://wps-home.wpscdn.cn/face.png','https://wpscdn.cn.evil.invalid/face.png','https://other.invalid/face.png',
  'https://wpscdn.cn:444/face.png','https://u:p@wpscdn.cn/face.png','https://wpscdn.cn/face.png?credential=test','https://wpscdn.cn/face.png#preview',
  'data:image/png;base64,x','https://127.0.0.1/face.png']){
  assert.deepEqual((await read(unsafe)).identity,identity);
 }
});
test('a submit gate rechecks its workspace after asynchronous identity confirmation',async()=>{
 const form=new EventTarget();form.isConnected=true;let submitted=0,finish;form.requestSubmit=()=>submitted++;const session={workspace:{workspaceId:'original'}};
 const binding=bindWpsSubmitGate(form,{session,enabled:()=>true,ensureAuthenticated:()=>new Promise(resolve=>{finish=resolve;})});form.dispatchEvent(new Event('submit',{cancelable:true}));await new Promise(resolve=>setImmediate(resolve));session.workspace.workspaceId='replacement';finish();await new Promise(resolve=>setImmediate(resolve));assert.equal(submitted,0);binding.dispose();
});

test('late status cannot replace popup identity and a different account requires a second confirmation',async()=>{
 const windowImpl=windowFixture();
 const button=new EventTarget(),form={isConnected:true},container={querySelector:selector=>selector==="[data-wps-login]"?button:null};
 let finish,current=identity;
 const delayed=new Promise(resolve=>{finish=resolve;});
 let first=true;
 const fetchImpl=async()=>{
  if(first){first=false;return delayed;}
  return response({available:true,authenticated:true,identity:current});
 };
 const binding=bindWpsIdentity(form,{container,windowImpl,fetchImpl});
 const old=binding.refresh();
 button.dispatchEvent(new Event('click'));
 windowImpl.message({type:'wenshu-wps-auth-complete',ok:true});
 await new Promise(resolve=>setImmediate(resolve));
 finish(response({available:true,authenticated:false}));
 await old;
 assert.deepEqual(binding.status.identity,identity);
 current={...identity,userId:'different'};
 await assert.rejects(binding.ensureAuthenticated(),{code:'WPS_ACCOUNT_CHANGED'});
 assert.deepEqual(binding.status.identity,current);
 assert.deepEqual((await binding.ensureAuthenticated()).identity,current);
 binding.dispose();
});

test('a cancelled native resubmission does not bypass the next identity check',async()=>{
 const form=new EventTarget();form.isConnected=true;
 let checks=0;
 form.requestSubmit=()=>{}; // native form validation failed
 const binding=bindWpsSubmitGate(form,{enabled:()=>true,ensureAuthenticated:async()=>{checks++;return {identity};}});
 for(let i=0;i<2;i++){
  assert.equal(form.dispatchEvent(new Event('submit',{cancelable:true})),false);
  await new Promise(resolve=>setImmediate(resolve));
 }
 assert.equal(checks,2);binding.dispose();
});

test('logout binds to the exact verified account and reports cookie replacement',async()=>{
 const fetchImpl=async(path,options)=>{
  assert.equal(path,'/api/auth/wps/logout');
  assert.equal(options.method,'POST');
  assert.deepEqual(JSON.parse(decodeURIComponent(options.headers['X-WPS-Expected-Principal'])),['app','company','user']);
  return {status:409};
 };
 await assert.rejects(logoutWps(identity,{fetchImpl}),{code:'WPS_ACCOUNT_CHANGED'});
});

test('first login completes from server status on focus or after popup closes without a message',async()=>{
 for (const closed of [false,true]) {
  const windowImpl=windowFixture();
  let checks=0;
  const pending=openWpsLogin({windowImpl,recoverLogin:true,timeoutMs:3000,fetchImpl:async()=>{
   checks++;
   return response({available:true,authenticated:!closed||checks>1,identity});
  }});
  windowImpl.popup.closed=closed;
  windowImpl.handlers.get('focus')();
  assert.deepEqual((await pending).identity,identity);
  assert.equal(windowImpl.handlers.size,0);
  assert.equal(windowImpl.popup.closed,true);
 }
});
test('re-login does not accept an existing cookie on focus',async()=>{
 const windowImpl=windowFixture();
 let checks=0;
 const pending=openWpsLogin({windowImpl,fetchImpl:async()=>{checks++;return response({available:true,authenticated:true,identity});}});
 windowImpl.handlers.get('focus')?.();
 windowImpl.popup.closed=true;
 await assert.rejects(pending,{code:'WPS_LOGIN_CANCELLED'});
 assert.equal(checks,0);
});
