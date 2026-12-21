import test from 'node:test';
import assert from 'node:assert/strict';
import {createWpsAuthentication} from '../server/wps-auth.js';
const client={appId:'fixture',redirectUri:'http://localhost/api/auth/wps/callback',authorizationUrl:state=>'https://fixture.example/?state='+state,exchangeCode:async code=>({accessToken:code,expiresIn:1}),fetchUser:async id=>({id,companyId:'company',name:id})};
function harness(options={}){
 const auth=createWpsAuthentication({client,...options});
 const request=async(path,cookie='',method='GET',extra={})=>{const headers=new Map(),response={getHeader:key=>headers.get(key.toLowerCase()),setHeader:(key,value)=>headers.set(key.toLowerCase(),value),writeHead(status,values){this.status=status;for(const [key,value]of Object.entries(values||{}))this.setHeader(key,value);},end(){}};await auth.handle({method,headers:{cookie,...extra},socket:{},resume(){}},response,new URL(path,'http://localhost'),(_res,status,data)=>{response.status=status;response.data=data;});return {response,headers};};
 const login=async user=>{const start=await request('/api/auth/wps/start'),state=new URL(start.headers.get('location')).searchParams.get('state'),binding=start.headers.get('set-cookie')[0].split(';')[0];return request('/api/auth/wps/callback?state='+state+'&code='+user,binding);};
 return {auth,request,login};
}
test('expired browser identities release bounded capacity and revoke their associated capabilities',async()=>{
 let now=100000;const revoked=[],h=harness({now:()=>now,maxIdentities:1,onLogout:async id=>revoked.push(id)}),first=await h.login('first');assert.equal(first.headers.get('location'),'/wps-auth-complete.html');
 const cookie=first.headers.get('set-cookie').find(item=>item.startsWith('lw_wps_identity=')).split(';')[0];assert.match(first.headers.get('set-cookie').join(';'),/Path=\/api;/);
 const full=await h.login('second');assert.match(full.headers.get('location'),/error=SERVER_BUSY/);now+=1001;await h.auth.prune();assert.equal(revoked.length,1);assert.equal((await h.request('/api/auth/wps/status',cookie)).response.data.authenticated,false);
 const second=await h.login('second');assert.equal(second.headers.get('location'),'/wps-auth-complete.html');
});
test('provider failures clear browser state and reveal only a controlled callback error',async()=>{
 const h=harness({client:{...client,exchangeCode:async()=>{throw Error('provider access_token=very-secret');}}}),result=await h.login('denied');assert.equal(result.response.status,303);assert.equal(result.headers.get('location'),'/wps-auth-complete.html?error=WPS_LOGIN_FAILED');assert.ok(result.headers.get('set-cookie').some(value=>value.startsWith('lw_wps_state=;')&&value.includes('Max-Age=0')));assert.doesNotMatch(JSON.stringify([...result.headers]),/very-secret|access_token/);
});
test('denied and timed out OAuth states are consumed without exchanging a provider code',async()=>{
 let now=100000,calls=0;const h=harness({now:()=>now,client:{...client,exchangeCode:async code=>{calls++;return {accessToken:code,expiresIn:1};}}});
 const prepare=async()=>{const value=await h.request('/api/auth/wps/start');return {state:new URL(value.headers.get('location')).searchParams.get('state'),binding:value.headers.get('set-cookie')[0].split(';')[0]};};
 const denied=await prepare(),result=await h.request('/api/auth/wps/callback?state='+denied.state+'&error=access_denied',denied.binding);assert.match(result.headers.get('location'),/error=WPS_AUTH_DENIED/);assert.equal(calls,0);assert.match((await h.request('/api/auth/wps/callback?state='+denied.state+'&code=owner',denied.binding)).headers.get('location'),/error=WPS_STATE_INVALID/);
 const stale=await prepare();now+=600001;assert.match((await h.request('/api/auth/wps/callback?state='+stale.state+'&code=owner',stale.binding)).headers.get('location'),/error=WPS_STATE_INVALID/);assert.equal(calls,0);
});

const delegatedClient = {
  ...client,
  cloudFilesAuthorizationUrl: state => new URL(`https://fixture.example/cloud?state=${state}`).href,
  async exchangeCode(code) { return { accessToken: `synthetic-${code}`, expiresIn: code.includes('cloud') ? 20 : 90, tokenType:'bearer' }; },
  async fetchUser(token) {
    const [, id, companyId = 'company'] = token.split('-');
    return { id, companyId, name: id };
  },
};
const cloudStart = '/api/auth/wps/cloud-files/start';
const wikiStart = '/api/auth/wps/cloud-wiki/start';
const loginStart = '/api/auth/wps/start';
const identityCookie = response => response.headers.get('set-cookie').find(item => item.startsWith('lw_wps_identity=')).split(';')[0];
const sessionId = cookie => cookie.slice('lw_wps_identity='.length);
const cookieNames = response => (response.headers.get('set-cookie') ?? []).map(item => item.split('=')[0]);
async function begin(h, route, cookie) {
  const start = await h.request(route, cookie);
  assert.equal(start.response.status, 302);
  const target = new URL(start.headers.get('location'));
  const binding = start.headers.get('set-cookie')[0].split(';')[0];
  return { target, binding, callback: code => `/api/auth/wps/callback?${new URLSearchParams({ state:target.searchParams.get('state'), code })}` };
}
const deferred = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};

test('cloud authorization binds an existing identity and preserves the regular OAuth state and project capability', async () => {
  let now = 100000;
  const revoked = [];
  const h = harness({ client:delegatedClient, cloudFilesEnabled:true, now:() => now, onLogout:async id => revoked.push(id) });
  assert.equal(h.auth.cloudFilesAvailable, true);
  await assert.rejects(h.request(cloudStart), { status:401, code:'WPS_LOGIN_REQUIRED' });
  const cookie = identityCookie(await h.login('owner-company-login'));
  const id = sessionId(cookie);
  const identity = h.auth.get(id);
  const normal = await begin(h, loginStart, cookie);
  const cloud = await begin(h, cloudStart, cookie);
  assert.equal(normal.target.pathname, '/');
  assert.equal(cloud.target.pathname, '/cloud');
  assert.notEqual(normal.binding.split('=')[0], cloud.binding.split('=')[0]);
  const browserCookies = [cookie, normal.binding, cloud.binding].join('; ');
  const result = await h.request(cloud.callback('owner-company-cloud'), browserCookies);
  assert.equal(result.response.status, 303);
  assert.equal(result.headers.get('location'), '/wps-auth-complete.html?flow=cloud-files');
  assert.deepEqual(cookieNames(result), [cloud.binding.split('=')[0]]);
  assert.doesNotMatch(JSON.stringify([...result.headers]), /synthetic-owner/);
  assert.strictEqual(h.auth.get(id), identity);
  assert.deepEqual(revoked, []);
  assert.deepEqual(h.auth.cloudFileGrant(id), { accessToken:'synthetic-owner-company-cloud', expiresAt:120000 });
  const status = await h.request('/api/auth/wps/status', cookie);
  assert.deepEqual(status.response.data, { available:true, authenticated:true, identity:identity.identity });
  assert.match((await h.request(cloud.callback('owner-company-cloud'), browserCookies)).headers.get('location'), /flow=cloud-files&error=WPS_STATE_INVALID/);
  now = 120000;
  assert.equal(h.auth.cloudFileGrant(id), null);
  assert.strictEqual(h.auth.get(id), identity);
  const login = await h.request(normal.callback('next-company-login'), browserCookies);
  assert.equal(login.headers.get('location'), '/wps-auth-complete.html');
  assert.deepEqual(cookieNames(login), ['lw_wps_state','lw_wps_identity']);
  assert.equal(h.auth.get(id), null);
  assert.deepEqual(revoked, [id]);
});

test('Wiki authorization requires deployment opt-in and keeps consent bound to its own WPS session', async () => {
  const provider = { ...delegatedClient, cloudWikiAuthorizationUrl:state => `https://fixture.example/wiki?state=${state}` };
  const disabled = harness({ client:provider });
  assert.equal(disabled.auth.cloudWikiAvailable, false);
  await assert.rejects(disabled.request(wikiStart), { status:503, code:'WPS_CLOUD_WIKI_UNAVAILABLE' });
  const h = harness({ client:provider, wikiEnabled:true, cloudFilesEnabled:true, now:() => 100000 });
  assert.equal(h.auth.cloudWikiAvailable, true);
  await assert.rejects(h.request(wikiStart), { status:401, code:'WPS_LOGIN_REQUIRED' });
  const cookie = identityCookie(await h.login('owner-company-login'));
  const id = sessionId(cookie);
  const cloud = await begin(h, cloudStart, cookie);
  const wiki = await begin(h, wikiStart, cookie);
  assert.equal(wiki.target.pathname, '/wiki');
  assert.notEqual(wiki.binding.split('=')[0], cloud.binding.split('=')[0]);
  await h.request(cloud.callback('owner-company-cloud'), `${cookie}; ${cloud.binding}`);
  assert.equal(h.auth.cloudWikiGrant(id), null);
  const mismatch = await h.request(wiki.callback('another-company-wiki'), `${cookie}; ${wiki.binding}`);
  assert.match(mismatch.headers.get('location'), /flow=cloud-wiki&error=WPS_CLOUD_IDENTITY_MISMATCH/u);
  assert.equal(h.auth.cloudWikiGrant(id), null);
  const retry = await begin(h, wikiStart, cookie);
  const completed = await h.request(retry.callback('owner-company-wiki'), `${cookie}; ${retry.binding}`);
  assert.equal(completed.headers.get('location'), '/wps-auth-complete.html?flow=cloud-wiki');
  assert.doesNotMatch(JSON.stringify([...completed.headers]), /synthetic-owner/u);
  const grant = h.auth.cloudWikiGrant(id);
  assert.equal(grant.accessToken, 'synthetic-owner-company-wiki');
  assert.equal(h.auth.cloudFileGrant(id).accessToken, 'synthetic-owner-company-cloud');
  assert.equal(h.auth.clearCloudWikiGrant(id, { ...grant }), false);
  assert.strictEqual(h.auth.cloudWikiGrant(id), grant);
  await h.request('/api/auth/wps/logout', cookie, 'POST');
  assert.equal(h.auth.cloudWikiGrant(id), null);
  assert.equal(h.auth.cloudFileGrant(id), null);
});

test('cloud authorization rejects a wrong browser binding or another WPS identity without displacing a valid grant', async () => {
  const h = harness({ client:delegatedClient, cloudFilesEnabled:true, now:() => 100000 });
  const cookie = identityCookie(await h.login('owner-company-login'));
  const id = sessionId(cookie);
  const cloud = await begin(h, cloudStart, cookie);
  const wrongBrowser = await h.request(cloud.callback('owner-company-cloud'), cookie);
  assert.deepEqual(cookieNames(wrongBrowser), []);
  assert.match(wrongBrowser.headers.get('location'), /flow=cloud-files&error=WPS_STATE_INVALID/);
  await h.request(cloud.callback('owner-company-cloud'), `${cookie}; ${cloud.binding}`);
  const first = h.auth.cloudFileGrant(id);
  for (const code of ['another-company-cloud', 'owner-othercloud-cloud']) {
    const attempted = await begin(h, cloudStart, cookie);
    const failure = await h.request(attempted.callback(code), `${cookie}; ${attempted.binding}`);
    assert.match(failure.headers.get('location'), /flow=cloud-files&error=WPS_CLOUD_IDENTITY_MISMATCH/);
    assert.strictEqual(h.auth.cloudFileGrant(id), first);
  }
  const renewal = await begin(h, cloudStart, cookie);
  await h.request(renewal.callback('owner-company-cloud-renewal'), `${cookie}; ${renewal.binding}`);
  const current = h.auth.cloudFileGrant(id);
  assert.notStrictEqual(current, first);
  assert.equal(h.auth.clearCloudFileGrant(id, first), false);
  assert.strictEqual(h.auth.cloudFileGrant(id), current);
  assert.equal(h.auth.clearCloudFileGrant(id, current), true);
  assert.equal(h.auth.cloudFileGrant(id), null);
  const disabled = harness({ client:delegatedClient });
  assert.equal(disabled.auth.cloudFilesAvailable, false);
  await assert.rejects(disabled.request(cloudStart), { status:503, code:'WPS_CLOUD_FILES_UNAVAILABLE' });
});

test('an in-flight cloud callback cannot attach a token after logout or account replacement', async () => {
  for (const action of ['logout','replace','expire']) {
    let now = 100000;
    const entered = deferred(), continueReading = deferred();
    const provider = { ...delegatedClient, async fetchUser(token) {
      if (token.endsWith('-cloud')) { entered.resolve(); await continueReading.promise; }
      return delegatedClient.fetchUser(token);
    } };
    const h = harness({ client:provider, cloudFilesEnabled:true, now:() => now });
    const cookie = identityCookie(await h.login('owner-company-login'));
    const id = sessionId(cookie);
    const cloud = await begin(h, cloudStart, cookie);
    const pending = h.request(cloud.callback('owner-company-cloud'), `${cookie}; ${cloud.binding}`);
    await Promise.race([entered.promise, pending.then(() => assert.fail('cloud callback failed before checking provider identity'))]);
    let replacement;
    try {
      if (action === 'logout') {
        const response = await h.request('/api/auth/wps/logout', cookie, 'POST');
        assert.ok(cookieNames(response).includes(cloud.binding.split('=')[0]));
      } else if (action === 'replace') {
        const normal = await begin(h, loginStart, cookie);
        const result = await h.request(normal.callback('next-company-login'), `${cookie}; ${normal.binding}`);
        replacement = sessionId(identityCookie(result));
      } else { now += 90100; }
    } finally { continueReading.resolve(); }
    assert.match((await pending).headers.get('location'), /flow=cloud-files&error=WPS_CLOUD_SESSION_INVALID/);
    assert.equal(h.auth.cloudFileGrant(id), null);
    if (replacement) assert.equal(h.auth.cloudFileGrant(replacement), null);
  }
});

test('a superseded cloud callback cannot overwrite or expire a newer authorization', async () => {
  const entered = deferred(), continueReading = deferred();
  const provider = { ...delegatedClient, async fetchUser(token) {
    if (token.endsWith('-old')) { entered.resolve(); await continueReading.promise; }
    return delegatedClient.fetchUser(token);
  } };
  const h = harness({ client:provider, cloudFilesEnabled:true, now:() => 100000 });
  const cookie = identityCookie(await h.login('owner-company-login'));
  const id = sessionId(cookie);
  const old = await begin(h, cloudStart, cookie);
  const pending = h.request(old.callback('owner-company-cloud-old'), `${cookie}; ${old.binding}`);
  await Promise.race([entered.promise, pending.then(() => assert.fail('cloud callback failed before checking provider identity'))]);
  let newer;
  try {
    const fresh = await begin(h, cloudStart, cookie);
    const result = await h.request(fresh.callback('owner-company-cloud-new'), `${cookie}; ${fresh.binding}`);
    assert.equal(result.headers.get('location'), '/wps-auth-complete.html?flow=cloud-files');
    newer = h.auth.cloudFileGrant(id);
    assert.match(newer.accessToken, /-new$/u);
  } finally {
    continueReading.resolve();
  }
  const result = await pending;
  assert.match(result.headers.get('location'), /flow=cloud-files&error=WPS_CLOUD_SESSION_INVALID/);
  assert.deepEqual(cookieNames(result), []);
  assert.strictEqual(h.auth.cloudFileGrant(id), newer);
});


test('a late WPS login cannot resurrect an expired, cancelled or superseded browser session', async t => {
 for(const cause of ['logout','replace','expire','close']){
  await t.test(cause,async()=>{
   let now=100000;
   const waiting=deferred(),release=deferred();
   const h=harness({now:()=>now,client:{...client,async fetchUser(id){
    if(id==='late'){waiting.resolve();await release.promise;}
    return client.fetchUser(id);
   }}});
   const attempt=await begin(h,loginStart);
   const late=h.request(attempt.callback('late'),attempt.binding);
   await waiting.promise;
   if(cause==='logout')await h.request('/api/auth/wps/logout',attempt.binding,'POST');
   if(cause==='replace'){
    const fresh=await begin(h,loginStart,attempt.binding);
    const login=await h.request(fresh.callback('current'),fresh.binding);
    assert.equal(h.auth.get(sessionId(identityCookie(login))).identity.userId,'current');
   }
   if(cause==='expire'){now+=600001;await h.auth.prune();}
   if(cause==='close')h.auth.close();
   release.resolve();
   const result=await late;
   assert.match(result.headers.get('location'),/error=WPS_STATE_INVALID/);
   assert.deepEqual(cookieNames(result),[]);
  });
 }
});

test('WPS login filters ambiguous parameters and exposes only a safe provider error code',async()=>{
 let calls=0;
 const h=harness({client:{...client,exchangeCode:async()=>{
  calls++;throw Object.assign(Error('secret'),{code:'WPS_TIMEOUT'});
 }}});
 await assert.rejects(h.request(loginStart+'?returnTo=/wps-auth-complete.html&returnTo=other'),{code:'WPS_RETURN_INVALID'});
 const login=await begin(h,loginStart);
 const request=extra=>h.request(login.callback('code')+extra,login.binding);
 assert.match((await request('&state=second')).headers.get('location'),/WPS_STATE_INVALID/);
 assert.match((await request('&code=second')).headers.get('location'),/WPS_CODE_INVALID/);
 assert.equal(calls,0);
 const response=await h.login('retry');
 assert.equal(response.headers.get('location'),'/wps-auth-complete.html?error=WPS_TIMEOUT');
 assert.doesNotMatch(JSON.stringify([...response.headers]),/secret/);
});

test('deployed WPS login checks the actual callback path, protocol and public host before contact',async()=>{
 const env={WENSHU_WPS_APP_ID:'fixture',WENSHU_WPS_APP_SECRET:'synthetic',WENSHU_WPS_REDIRECT_URI:'https://host.example/api/auth/wps/callback'};
 const h=harness({client:undefined,env});
 const status=(app,headers)=>app.request('/api/auth/wps/status','','GET',headers).then(r=>r.response.data);
 const proxy={host:'host.example','x-forwarded-proto':'https'};
 for(const headers of [{host:'host.example'},{...proxy,host:'192.168.1.1:8000'}]){
  const value=await status(h,headers);
  assert.equal(value.available,false);
  assert.match(value.message,/https:\/\/host\.example/);
  await assert.rejects(h.request(loginStart,'','GET',headers),{code:'WPS_CONFIG_INVALID'});
 }
 assert.deepEqual(await status(h,proxy),{available:true,authenticated:false});
 const start=await h.request(loginStart,'','GET',proxy);
 assert.equal(new URL(start.headers.get('location')).searchParams.get('redirect_uri'),env.WENSHU_WPS_REDIRECT_URI);
 assert.match(start.headers.get('set-cookie')[0],/; Secure/);
 for(const values of [{WENSHU_WPS_APP_SECRET:'   '},{WENSHU_WPS_REDIRECT_URI:'https://host.example/wrong'}]){
  const value=await status(harness({client:undefined,env:{...env,...values}}),proxy);
  assert.equal(value.available,false);
  assert.doesNotMatch(JSON.stringify(value),/synthetic/);
 }
});

test('HTTP aliases hand WPS login to the configured HTTPS origin without forwarding supplied URLs or setting cookies',async()=>{
 const env={WENSHU_WPS_APP_ID:'fixture',WENSHU_WPS_APP_SECRET:'synthetic',WENSHU_WPS_REDIRECT_URI:'https://host.example/api/auth/wps/callback'};
 const h=harness({client:undefined,env}),alias={host:'host.example'};
 const status=await h.request('/api/auth/wps/status','','GET',alias);
 assert.equal(status.response.data.secureLogin,true);
 for(const url of ['/api/auth/wps/workspace?next=https://other.example','/api/auth/wps/start?returnTo=https://other.example']){
  const jump=await h.request(url,'','GET',{...alias,'sec-fetch-mode':'navigate'});
  assert.equal(jump.headers.get('location'),'https://host.example/api/auth/wps/start?workspace=1');
  assert.equal(jump.headers.get('set-cookie'),undefined);
 }
 await assert.rejects(h.request('/api/auth/wps/callback?code=wrong','','GET',alias),{code:'WPS_CONFIG_INVALID'});
 const fixture=harness();
 const start=await fixture.request('/api/auth/wps/start?workspace=1');
 const binding=start.headers.get('set-cookie')[0].split(';')[0],state=new URL(start.headers.get('location')).searchParams.get('state');
 const accepted=await fixture.request('/api/auth/wps/callback?state='+state+'&code=creator',binding);
 assert.equal(accepted.headers.get('location'),'/?openWorkspace=1');
 assert.ok(accepted.headers.get('set-cookie').some(c=>c.startsWith('lw_wps_identity=')));
});

test('a reserved WPS callback can use a verified domain connection while the DNS check is pending',async()=>{
 const host='test-duck.duckdns.org',origin='https://'+host;
 const env={WENSHU_WPS_APP_ID:'fixture',WENSHU_WPS_APP_SECRET:'synthetic',WENSHU_WPS_REDIRECT_URI:origin+'/api/auth/wps/callback'};
 let verified=false;
 const h=harness({client:undefined,env,isReservedDomain:name=>name===host,workspaceOrigin:request=>
  verified&&request?.headers.host===host?origin:''});
 const headers={host,'x-forwarded-proto':'https'};
 await assert.rejects(h.request(loginStart,'','GET',headers),{code:'WPS_CONFIG_INVALID'});
 verified=true;
 const login=await h.request(loginStart,'','GET',headers);
 assert.equal(new URL(login.headers.get('location')).searchParams.get('redirect_uri'),env.WENSHU_WPS_REDIRECT_URI);
 await assert.rejects(h.request('/api/auth/wps/workspace','','GET',{host:'192.168.1.10'}),{code:'WPS_CONFIG_INVALID'});
});

test('domain selection follows live workspace settings without changing the stored callback or trusting arbitrary hosts',async()=>{
 const saved='https://192.168.1.10:3210',path='/api/auth/wps/callback';
 const env={WENSHU_WPS_APP_ID:'fixture',WENSHU_WPS_APP_SECRET:'synthetic',WENSHU_WPS_REDIRECT_URI:saved+path};
 let workspace='';
 const h=harness({client:undefined,env,workspaceOrigin:()=>workspace});
 const login=origin=>h.request(loginStart,'','GET',{host:new URL(origin).host,'x-forwarded-proto':'https'});
 const uri=start=>new URL(start.headers.get('location')).searchParams.get('redirect_uri');
 assert.equal(uri(await login(saved)),saved+path);
 const domain='https://test-duck.duckdns.org';
 await assert.rejects(login(domain),{code:'WPS_CONFIG_INVALID'});
 workspace=domain;
 assert.equal(uri(await login(domain)),domain+path);
 const legacy=await h.request('/api/auth/wps/workspace','','GET',{host:'192.168.1.10:3210'});
 assert.equal(legacy.headers.get('location'),domain+'/api/auth/wps/start?workspace=1');
 const next='https://team.example:9443';
 workspace=next;
 assert.equal(uri(await login(next)),next+path);
 const old=await h.request('/api/auth/wps/status','','GET',{host:'test-duck.duckdns.org','x-forwarded-proto':'https'});
 assert.equal(old.response.data.secureOrigin,next);
 const registered=harness({client:undefined,env:{...env,WENSHU_WPS_REDIRECT_URI:domain+path},workspaceOrigin:()=>workspace});
 assert.equal(uri(await registered.request(loginStart,'','GET',{host:new URL(domain).host,'x-forwarded-proto':'https'})),domain+path);
 workspace='';
 assert.equal(uri(await login(saved)),saved+path);
 for(const host of ['unregistered.test','user@192.168.1.10:3210','unregistered.test/','workspace.example:8443']){
  await assert.rejects(h.request(loginStart,'','GET',{host,'x-forwarded-host':'192.168.1.10:3210','x-forwarded-proto':'https','sec-fetch-mode':'navigate'}),{code:'WPS_CONFIG_INVALID'});
 }
 assert.equal(env.WENSHU_WPS_REDIRECT_URI,saved+path);
});

test('signed WPS avatars are served only by opaque, login-bound handles',async t=>{
 const picture='https://wps-home.wpscdn.cn/face?signature=private&expires=321';
 const calls=[];
 t.mock.method(globalThis,'fetch',async (url,init)=>{
  calls.push({url,init});
  return new Response(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jv5sAAAAASUVORK5CYII=','base64'),{headers:{'Content-Type':'image/png'}});
 });
 const h=harness({client:{...client,fetchUser:async id=>({id,companyId:'company',name:id,avatar:picture})}});
 const sign=async id=>(await h.login(id)).headers.get('set-cookie').find(item=>item.startsWith('lw_wps_identity=')).split(';')[0];
 const cookie=await sign('owner'), viewer=await sign('member');
 const status=(await h.request('/api/auth/wps/status',cookie)).response.data;
 const route=status.identity.avatarUrl;
 assert.match(route,/^\/api\/auth\/wps\/avatar\/[A-Za-z0-9_-]{32}$/);
 assert.doesNotMatch(JSON.stringify(status),/signature|private|wpscdn/);
 assert.equal((await h.request(route)).response.status,404);
 assert.equal((await h.request(route+'?url=https://evil.invalid',cookie)).response.status,404);
 assert.equal(calls.length,0);
 const [image,other]=await Promise.all([h.request(route,cookie),h.request(route,viewer)]);
 assert.equal(image.headers.get('content-type'),'image/png');
 assert.equal(image.headers.get('cache-control'),'private, no-store');
 assert.equal(other.response.status,200);
 assert.equal(calls.length,1);
 assert.equal(calls[0].url,picture);
 assert.equal(calls[0].init.redirect,'error');
 assert.equal(calls[0].init.credentials,'omit');
 assert.deepEqual(Object.keys(calls[0].init.headers),['accept']);
 await h.request('/api/auth/wps/logout',cookie,'POST',{'x-wps-expected-principal':encodeURIComponent(JSON.stringify(['fixture','company','owner']))});
 assert.equal((await h.request(route,viewer)).response.status,404);
});

test('unavailable, oversized and disguised avatar images fail closed without delaying sign-in',async ()=>{
 const {createWpsAvatarStore}=await import('../server/wps-avatar.js');
 for(const reply of [()=>new Response('<svg/>',{headers:{'content-type':'image/png'}}),
    ()=>new Response(new Uint8Array(524289),{headers:{'content-type':'image/jpeg'}}),
    ()=>new Response('<html/>',{headers:{'content-type':'text/html'}}),()=>{throw Error('upstream timeout');}]){
  const store=createWpsAvatarStore(reply);
  assert.equal(store.register('https://127.0.0.1/photo?key=1','owner'),undefined);
  assert.equal(store.register('https://wps.cn.other.test/photo?key=1','owner'),undefined);
  const path=store.register('https://wps.cn/face?signature=test','owner');
  assert.ok(path);
  assert.equal(await store.read(path,()=>true),undefined);
 }
});
