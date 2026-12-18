import test from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/app.js';

const publicUrl = 'https://workspace.example:8443';
const callback = '/api/auth/wps/callback';
const oldCallback = 'https://192.168.1.9:3210' + callback;
const monitorKey = 'a'.repeat(64);

async function fixture(t, configuredOrigin, {reservedDomain,unreadable=false,redirectUri=oldCallback,...options}={}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'luojian-wps-domain-'));
  let app;
  t.after(async () => {
    try { await app?.close(); }
    finally { await rm(dataDir, { recursive:true, force:true }); }
  });
  if(reservedDomain){
    // The fixture only listens on loopback, so this LAN adapter cannot be
    // selected and no external validation or certificate order can run.
    const dir=join(dataDir,'.tls','duckdns');
    await mkdir(dir,{recursive:true});
    await writeFile(join(dir,'settings.json'),unreadable?'{':JSON.stringify({
      domain:reservedDomain,address:'192.168.1.9',token:'fixture',accountKey:'fixture'
    }));
  }
  app = await createApp({
    dataDir, monitorKey, publicUrl:configuredOrigin, ...options,
    tls:{ names:['workspace.example','other.example',reservedDomain].filter(Boolean).join(',') },
    wpsEnv:{
      WENSHU_WPS_APP_ID:'AK_DomainTest', WENSHU_WPS_APP_SECRET:'synthetic-test-secret',
      WENSHU_WPS_REDIRECT_URI:redirectUri,
    },
  });
  const ca = await readFile(app.caPath);
  // Dial only loopback. The browser-facing Host and SNI retain the domain,
  // including the external port in Host. Never follow an OAuth redirect.
  return (path, origin = publicUrl, headers = {}, body) => new Promise((resolve, reject) => {
    const { host, hostname } = new URL(origin);
    const req = https.request({
      hostname:'127.0.0.1', port:app.port, path, servername:hostname, ca, agent:false,
      method:body?'POST':'GET', headers:{ Host:host, ...(body&&{'Content-Type':'application/json'}), ...headers },
    }, res => {
      const parts = [];
      res.on('error', reject);
      res.on('data', chunk => parts.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(parts).toString('utf8');
        try {
          resolve({ status:res.statusCode, headers:res.headers, text,
            data:res.headers['content-type']?.startsWith('application/json') ? JSON.parse(text) : null });
        } catch (error) { reject(error); }
      });
    });
    req.on('error', reject);
    req.end(body&&JSON.stringify(body));
  });
}

test('a pending DuckDNS name cannot be promoted by a duplicate local alias or a saved WPS callback',async t=>{
  const reservedDomain='workspace-test.duckdns.org',origin='https://'+reservedDomain,legacy=origin+':3210';
  const alias='https://other.example';
  for(const redirectUri of [oldCallback,origin+callback]){
    const get=await fixture(t,legacy,{reservedDomain,redirectUri});
    const runtime=await get('/api/local-runtime','https://localhost',{
      'X-Luojian-Local-Monitor':'1','X-Luojian-Monitor-Key':monitorKey,
    });
    assert.equal(runtime.data.publicUrl,legacy);
    assert.equal(runtime.data.duckdns.configured,true);
    assert.equal(runtime.data.duckdns.url,'');
    assert.ok(!runtime.data.wps.domainRedirectUri);
    const workspace=await get('/api/v1/workspace',alias);
    assert.equal(workspace.status,200);
    assert.equal(workspace.data.publicUrl,undefined);
    assert.equal(workspace.data.secureOrigin,undefined);
    const status=await get('/api/auth/wps/status',alias);
    assert.equal(status.data.available,false);
    assert.equal(status.data.secureOrigin,undefined);
    const auth=await get('/api/auth/wps/workspace',alias);
    assert.equal(auth.status,400);
    assert.equal(auth.headers.location,undefined);
  }
  const other=await fixture(t,publicUrl,{reservedDomain});
  assert.equal((await other('/api/v1/workspace')).data.publicUrl,publicUrl);
  assert.equal((await other('/api/auth/wps/status')).data.available,true);
});

test('an unreadable DuckDNS configuration still reserves its duplicate LAN name without inventing an address',async t=>{
  const reservedDomain='unavailable.duckdns.org',origin='https://'+reservedDomain;
  const get=await fixture(t,origin,{reservedDomain,unreadable:true,redirectUri:origin+callback});
  const monitor=await get('/api/local-runtime','https://localhost',{
    'X-Luojian-Local-Monitor':'1','X-Luojian-Monitor-Key':monitorKey
  });
  assert.equal(monitor.data.duckdns.configured,false);
  assert.match(monitor.data.duckdns.message,/无法读取/);
  assert.deepEqual(monitor.data.lanDomainTarget,{domain:reservedDomain});
  const workspace=await get('/api/v1/workspace','https://other.example');
  assert.equal(workspace.data.publicUrl,undefined);
  assert.equal(workspace.data.secureOrigin,undefined);
  const auth=await get('/api/auth/wps/status','https://other.example');
  assert.equal(auth.data.available,false);
  assert.match(auth.data.message,/HTTPS 验证/);
});

test('WPS workspace and login use the configured HTTPS domain and external port with a saved IP callback', async t => {
  const get = await fixture(t, publicUrl);
  const workspace = await get('/api/v1/workspace');
  assert.equal(workspace.status, 200);
  assert.equal(workspace.data.publicUrl, publicUrl);
  assert.equal(workspace.data.secureOrigin, undefined);
  const status = await get('/api/auth/wps/status');
  assert.equal(status.status, 200);
  assert.equal(status.data.available, true);
  assert.equal(status.data.authenticated, false);
  assert.equal(status.data.secureLogin, undefined);
  assert.doesNotMatch(workspace.text + status.text, /192\.168\.1\.9/);

  const entry = await get('/api/auth/wps/workspace');
  assert.equal(entry.status, 303);
  assert.equal(entry.headers.location, '/api/auth/wps/start?workspace=1');
  for (const path of [entry.headers.location, '/api/auth/wps/start?returnTo=%2Fwps-auth-complete.html']) {
    const start = await get(path, publicUrl, { 'Sec-Fetch-Mode':'navigate' });
    assert.equal(start.status, 302);
    const url = new URL(start.headers.location);
    assert.equal(url.origin, 'https://openapi.wps.cn');
    assert.deepEqual(url.searchParams.getAll('redirect_uri'), [publicUrl + callback]);
    assert.doesNotMatch(start.headers.location, /192\.168\.1\.9|synthetic-test-secret/);
  }
});

test('the authenticated local monitor distinguishes the saved WPS redirect URI from the domain callback', async t => {
  const get = await fixture(t, publicUrl);
  const runtime = await get('/api/local-runtime', 'https://localhost', {
    'X-Luojian-Local-Monitor':'1', 'X-Luojian-Monitor-Key':monitorKey,
  });
  assert.equal(runtime.status, 200);
  assert.equal(runtime.data.wps.redirectUri, oldCallback);
  assert.equal(runtime.data.wps.domainRedirectUri, publicUrl + callback);
  assert.doesNotMatch(runtime.text, /synthetic-test-secret/);
  const unprivileged = await get('/api/local-runtime', 'https://localhost', { 'X-Luojian-Local-Monitor':'1' });
  assert.equal(unprivileged.data.wps, undefined);
});

test('a TLS alias alone cannot nominate a WPS callback domain or move a browser to the legacy IP', async t => {
  const get = await fixture(t);
  const alias = 'https://other.example';
  const workspace = await get('/api/v1/workspace', alias);
  assert.equal(workspace.status, 200);
  assert.equal(workspace.data.secureOrigin, undefined);
  const status = await get('/api/auth/wps/status', alias);
  assert.equal(status.status, 200);
  assert.equal(status.data.available, false);
  assert.equal(status.data.secureLogin, undefined);
  assert.match(status.data.message, /域名/);
  assert.doesNotMatch(status.text, /https?:\/\/|192\.168\.1\.9/);
  for (const path of ['/api/auth/wps/workspace', '/api/auth/wps/start', '/api/auth/wps/start?workspace=1']) {
    const blocked = await get(path, alias, { 'Sec-Fetch-Mode':'navigate' });
    assert.ok(blocked.status >= 400 && blocked.status < 500, path + ' returned ' + blocked.status);
    assert.equal(blocked.headers.location, undefined);
    assert.equal(blocked.headers['set-cookie'], undefined);
  }
});

test('login, token exchange and all delegated WPS grants stay on the domain without forwarding codes between aliases', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const url = new URL(input);
    calls.push({ origin:url.origin, path:url.pathname, body:new URLSearchParams(init.body) });
    if (url.pathname === '/oauth2/token') {
      return Response.json({ access_token:'sample-token', expires_in:3600, token_type:'bearer' });
    }
    return Response.json({code:0, data:{id:'person', user_name:'测试成员', company_id:'company'}});
  });
  const get = await fixture(t, publicUrl, {wpsCloudFiles:{listWiki(){}, resolveWikiFile(){}}, wpsCloudDbsheet:{}, wpsCloudWiki:true});
  let identity;
  for (const flow of ['', 'cloud-files/', 'cloud-relations/', 'cloud-wiki/']) {
    const start = await get('/api/auth/wps/' + flow + 'start' + (!flow?'?workspace=1':''), publicUrl, identity?{Cookie:identity}:{});
    assert.equal(start.status, 302, start.text);
    const target = new URL(start.headers.location);
    assert.equal(target.searchParams.get('redirect_uri'), publicUrl + callback);
    const cookies = start.headers['set-cookie'];
    assert.match(cookies[0], /HttpOnly; SameSite=Lax; Max-Age=600; Secure/);
    const Cookie = [identity,cookies[0].split(';')[0]].filter(Boolean).join('; ');
    const finish = callback + '?code=testCode&state=' + target.searchParams.get('state');
    const prior = calls.length;
    const wrong = await get(finish, 'https://other.example', {Cookie});
    assert.equal(wrong.status,400);
    assert.equal(wrong.headers.location,undefined);
    assert.equal(calls.length, prior);
    const done = await get(finish,publicUrl,{Cookie});
    assert.equal(done.status,303);
    assert.equal(done.headers.location, !flow?'/?openWorkspace=1':'/wps-auth-complete.html?flow='+flow.slice(0,-1));
    assert.equal(calls.length,prior+2);
    assert.equal(calls[prior].path,'/oauth2/token');
    assert.deepEqual(calls[prior].body.getAll('redirect_uri'), [publicUrl + callback]);
    assert.equal(calls[prior+1].path,'/v7/users/current');
    if(!flow)identity=done.headers['set-cookie'].find(value=>value.startsWith('lw_wps_identity=')).split(';')[0];
    assert.equal((await get('/api/auth/wps/status',publicUrl,{Cookie:identity})).data.authenticated,true);
  }
  assert.ok(calls.every(call=>call.origin==='https://openapi.wps.cn'));
  const created = await get('/api/projects', publicUrl, {Cookie:identity}, {name:'域名测试',accessMode:'wps',discoverable:false});
  assert.equal(created.status,201,created.text);
  const started = await get('/api/mcp-login/start', publicUrl, {}, {projectId:created.data.project.id,challenge:'a'.repeat(43)});
  assert.equal(started.status,200,started.text);
  const info = await get('/api/mcp-login/info/'+started.data.requestId);
  assert.equal(info.data.loginOrigin,publicUrl);
  assert.doesNotMatch(info.text,/192\.168\.1\.9/);
});
