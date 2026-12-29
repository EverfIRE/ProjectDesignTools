import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp } from '../server/app.js';
import { launchChromium, connectCDP } from '../server/render-cdp.js';

const catalogURL = 'https://plugins.example.test/catalog.json';
const adminSecret = 'test-only-admin-secret';
const pluginId = 'sample-counter';
const entry = 'counter.html';
const firstHTML = '<!doctype html><title>Counter 1</title><button id="increment">Increment</button>';
const secondHTML = '<!doctype html><title>Counter 2</title><button id="increment">Increment</button>';

function fixture() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const manifests = [], downloads = new Map();
  function addVersion(version, html) {
    const url = `/${version}.package.json`;
    const data = Buffer.from(JSON.stringify({ format:'luojian-plugin-package', version:1, id:pluginId, pluginVersion:version,
      entries:{ [entry]:Buffer.from(html).toString('base64url') } }));
    downloads.set(new URL(url, catalogURL).href, data);
    manifests.push({ id:pluginId, version, name:'计数器', description:'独立记录数量',
      package:{ url, sha256:createHash('sha256').update(data).digest('hex'), bytes:data.byteLength },
      resources:[{ resourceType:'counter', name:'计数器', dataVersions:[1], entry }] });
  }
  function publish({ invalidSignature = false } = {}) {
    const payload = Buffer.from(JSON.stringify({ format:'luojian-plugin-catalog', version:1, plugins:manifests }, null, 2));
    const signature = sign(null, payload, privateKey);
    if (invalidSignature) signature[0] ^= 1;
    downloads.set(catalogURL, JSON.stringify({ keyId:'test', manifest:payload.toString('base64url'), signature:signature.toString('base64url') }));
  }
  addVersion('1.0.0', firstHTML);
  addVersion('1.1.0', secondHTML);
  publish();
  return { manifests, downloads, publish, config:{ url:catalogURL, adminSecret, trustedPublicKeys:{ test:publicKey },
    fetchImpl:async url => new Response(downloads.get(String(url)) ?? 'missing', { status:downloads.has(String(url)) ? 200 : 404 }) } };
}

async function fixtureApp(t, catalog) {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'wenshu-plugin-catalog-'));
  let app;
  const start = async () => { app = await createApp({ dataDir, pluginCatalog:catalog.config }); };
  t.after(async () => { await app?.close(); await rm(dataDir, { recursive:true, force:true }); });
  await start();
  const request = (pathname, options) => fetch(`http://127.0.0.1:${app.port}${pathname}`, options);
  const admin = (action, data, secret = adminSecret) => request(`/api/admin/plugins${action ? `/${action}` : ''}`, {
    method:data === undefined ? 'GET' : 'POST',
    headers:{ Authorization:`Bearer ${secret}`, ...(data && { 'Content-Type':'application/json' }) },
    ...(data && { body:JSON.stringify(data) }),
  });
  return { dataDir, request, admin, get app(){return app;}, tick:()=>app.tickPluginRules(), restart:async () => { await app.close(); await start(); } };
}

test('only catalog administrators can install and approved exact bytes are served in a sandbox', async t => {
  const source = fixture(), { request, admin, restart } = await fixtureApp(t, source);
  const plugin = { id:pluginId, version:'1.0.0' };
  assert.equal((await admin('install', plugin, 'wrong-secret')).status, 403);
  assert.deepEqual(await (await request('/api/plugins')).json(), { plugins:[] });
  assert.equal((await admin('install', plugin)).status, 200);
  assert.deepEqual(await (await request('/api/plugins')).json(), { plugins:[] });
  assert.equal((await admin('enable', { id:pluginId })).status, 200);

  const { plugins:[published] } = await (await request('/api/plugins')).json();
  assert.deepEqual(published, { ...plugin, name:'计数器', description:'独立记录数量',
    resources:[{ resourceType:'counter', name:'计数器', dataVersions:[1], entryUrl:`/api/plugins/${pluginId}/1.0.0/entries/${entry}` }] });
  const page = await request(published.resources[0].entryUrl);
  assert.match(page.headers.get('content-security-policy'), /^sandbox allow-scripts;/);
  assert.match(page.headers.get('content-security-policy'), /connect-src 'none'/);
  assert.equal(await page.text(), firstHTML);
  assert.equal((await request(`/api/plugins/${pluginId}/1.0.0/entries/missing.html`)).status, 404);

  assert.equal((await admin('install', { id:pluginId, version:'1.1.0' })).status, 200);
  assert.equal((await request(published.resources[0].entryUrl)).status, 404);
  await restart();
  assert.equal((await (await request('/api/plugins')).json()).plugins[0].version, '1.1.0');
  assert.equal((await admin('rollback', { id:pluginId })).status, 200);
  assert.equal(await (await request(published.resources[0].entryUrl)).text(), firstHTML);
  assert.equal((await admin('disable', { id:pluginId })).status, 200);
  assert.equal((await request(published.resources[0].entryUrl)).status, 404);
});

test('invalid catalog signatures and changed package bytes leave installation unchanged', async t => {
  const source = fixture(), { request, admin } = await fixtureApp(t, source);
  const plugin = { id:pluginId, version:'1.0.0' };
  source.publish({ invalidSignature:true });
  const invalid = await admin('install', plugin);
  assert.equal((await invalid.json()).code, 'PLUGIN_CATALOG_SIGNATURE');

  source.publish();
  const url = new URL('/1.0.0.package.json', catalogURL).href;
  const changed = Buffer.from(source.downloads.get(url));
  changed[changed.length - 3] ^= 1;
  source.downloads.set(url, changed);
  const tampered = await admin('install', plugin);
  assert.equal((await tampered.json()).code, 'PLUGIN_PACKAGE_DIGEST');
  assert.deepEqual(await (await request('/api/plugins')).json(), { plugins:[] });
  assert.equal((await admin('enable', { id:pluginId })).status, 404);
});

test('signed extension data contracts are versioned and invalid defaults or schema keywords reject installation', async t => {
  const source = fixture(), { admin, request } = await fixtureApp(t, source);
  const target = source.manifests[0].resources[0];
  const content = {schema:{type:'array', maxItems:5, items:{type:'string', maxLength:30}}, defaultData:[]};
  const plugin = {id:pluginId, version:'1.0.0'};
  for (const invalid of [{2:content}, {1:{...content,defaultData:['x'.repeat(31)]}}, {1:{...content,schema:{type:'array',$ref:'#'}}}]) {
    target.contentByVersion = invalid;
    source.publish();
    const response = await admin('install',plugin);
    assert.equal(response.status,502);
    assert.equal((await response.json()).code,'PLUGIN_CATALOG_INVALID');
  }
  target.contentByVersion = {1:content};
  source.publish();
  assert.equal((await admin('install',plugin)).status,200);
  await admin('enable',{id:pluginId});
  const { plugins:[published] } = await (await request('/api/plugins')).json();
  assert.deepEqual(published.resources[0].contractVersions,[1]);
  assert.equal(published.resources[0].contentByVersion,undefined);
  const response = await request(`/api/plugins/${pluginId}/types/counter/1`);
  assert.deepEqual((await response.json()).content,content);
});

test('signed rule templates pass through the same validation as assigned project rules', async t => {
  const source = fixture(), { admin, request } = await fixtureApp(t, source);
  const rule = { id:'page-rule', trigger:{ kind:'project.changed' }, actions:[{ kind:'content', action:'page.create', args:{ title:'处理结果' } }] };
  source.manifests[0].rules = [rule];
  source.publish();
  const available = (await (await admin('catalog')).json()).plugins;
  assert.deepEqual(available.find(plugin=>plugin.version==='1.0.0').rules, [rule]);
  assert.equal((await admin('install', { id:pluginId, version:'1.0.0' })).status, 200);
  assert.equal((await admin('enable', { id:pluginId })).status, 200);
  const { plugins:[published] } = await (await request('/api/plugins')).json();
  assert.deepEqual(published.rules, [{ id:rule.id, trigger:rule.trigger }]);
  source.manifests[0].rules[0].actions[0].action = 'project.delete';
  source.publish();
  const invalid = await admin('install', { id:pluginId, version:'1.0.0' });
  assert.equal((await invalid.json()).code, 'PLUGIN_CATALOG_INVALID');
});

test('restart disables an installation whose persisted catalog can no longer be verified', async t => {
  const source = fixture(), { dataDir, request, admin, restart } = await fixtureApp(t, source);
  const plugin = { id:pluginId, version:'1.0.0' };
  assert.equal((await admin('install', plugin)).status, 200);
  assert.equal((await admin('enable', { id:pluginId })).status, 200);
  const original = source.downloads.get(catalogURL);
  const sha = createHash('sha256').update(original).digest('hex');
  await writeFile(path.join(dataDir, 'plugin-catalog', `${sha}.catalog.json`), '{}');

  await restart();
  assert.deepEqual(await (await request('/api/plugins')).json(), { plugins:[] });
  const { plugins:[installed] } = await (await admin('')).json();
  assert.equal(installed.unverified, true);
  assert.equal((await admin('enable', { id:pluginId })).status, 409);
  assert.equal((await admin('install', plugin)).status, 200);
  assert.equal((await (await request('/api/plugins')).json()).plugins[0].version, '1.0.0');
});

test('a background plugin cannot use a batch to introduce forbidden tags',async t=>{
  const {saveRulesFromWorkspace}=await import('./helpers/ai-rules-fixture.js');
  const source=fixture();
  source.manifests[0].rules=[{id:'log',trigger:{kind:'project.changed'},actions:[
    {kind:'content',action:'page.create',args:{title:'允许的记录'}},
    {kind:'content',action:'page.create',args:{title:'额外记录',tags:['不在项目中']}},
  ]}];
  source.publish();
  const {app,request,admin,tick}=await fixtureApp(t,source);
  assert.equal((await admin('install',{id:pluginId,version:'1.0.0'})).status,200);
  assert.equal((await admin('enable',{id:pluginId})).status,200);
  const headers={'Content-Type':'application/json'};
  const post=(url,body)=>request(url,{method:'POST',headers,body:JSON.stringify(body)});
  const owner=await (await post('/api/projects',{name:'规则工程',password:'test-password',nickname:'创建者',pages:[]})).json();
  const base='/api/v1/projects/'+owner.project.id;
  headers.Authorization='Bearer '+owner.token;
  await saveRulesFromWorkspace(app,owner,{version:1,writeLimits:{tagMode:'existing'}});
  assert.equal((await post(base+'/plugin-rules',{pluginId,ruleId:'log',enabled:true})).status,200);
  assert.equal((await post(base+'/actions',{requestId:'trigger_once',expectedRevision:1,action:'project.rename',args:{name:'触发规则'}})).status,200);
  await tick();
  const {jobs}=await (await request(base+'/plugin-rules',{headers})).json();
  assert.equal(jobs[0].phase,'failed');
  assert.match(jobs[0].error,/AI 写入规则/);
  const {project}=await (await request(base,{headers})).json();
  assert.equal(project.revision,2);
  assert.deepEqual(project.pages,[]);
});

test('committed plugin jobs survive a restart and disabled rule never runs again', async t => {
  const source=fixture();
  source.manifests[0].rules=[{id:'log',trigger:{kind:'project.changed'},
    actions:[{kind:'content',action:'page.create',args:{title:'规则结果'}}]}];
  source.publish();
  const {request,admin,tick,restart}=await fixtureApp(t,source);
  assert.equal((await admin('install',{id:pluginId,version:'1.0.0'})).status,200);
  assert.equal((await admin('enable',{id:pluginId})).status,200);
  const post=(url,body,token)=>request(url,{method:'POST',headers:{'Content-Type':'application/json',...(token ? {Authorization:`Bearer ${token}`}:{})},body:JSON.stringify(body)});
  const password='rule-editor-secret';
  const created=await (await post('/api/projects',{name:'规则工程',password,nickname:'编辑者'})).json();
  const base='/api/v1/projects/'+created.project.id;
  let token=created.token;
  let revision=created.project.revision;
  async function rename(requestId,name) {
    const response=await post(base+'/actions',{requestId,expectedRevision:revision,action:'project.rename',args:{name}},token);
    assert.equal(response.status,200,await response.clone().text());
    revision=(await response.json()).revision;
  }
  function rules(enabled) { return post(base+'/plugin-rules',{pluginId,ruleId:'log',enabled},token); }
  assert.equal((await rules(true)).status,200);
  await rename('trigger_once','触发规则');
  await restart();
  token=(await (await post(base+'/join',{password,role:'editor'})).json()).token;
  await tick();
  await tick();
  const get=path=>request(base+path,{headers:{Authorization:`Bearer ${token}`}}).then(response=>response.json());
  const first=await get('');
  revision=first.project.revision;
  assert.equal(first.project.pages.filter(page=>page.title==='规则结果').length,1);
  assert.equal((await get('/plugin-rules')).jobs.filter(job=>job.phase==='done').length,1);
  await rename('pending_then_disable','停用前提交');
  assert.equal((await rules(false)).status,200);
  await tick();
  const after=await get('');
  assert.equal(after.project.pages.filter(page=>page.title==='规则结果').length,1);
  assert.equal((await get('/plugin-rules')).jobs.filter(job=>job.phase==='cancelled').length,1);
});

const executable = process.env.WENSHU_TEST_BROWSER_PATH;
test('plugin administrator page installs, enables, switches versions, rolls back and disconnects', { skip:!executable, timeout:60000 }, async t => {
  const { request } = await fixtureApp(t, fixture());
  const child = await launchChromium({ executable, noSandbox:process.env.WENSHU_RENDER_NO_SANDBOX === '1' });
  let cdp;
  t.after(async () => { cdp?.close(); await child.dispose(); });
  cdp = await connectCDP(child.webSocketUrl, { timeoutMs:20000 });
  const { targetId } = await cdp.send('Target.createTarget', { url:'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten:true });
  const send = (method, params) => cdp.send(method, params, sessionId);
  const evaluate = async expression => {
    const output = await send('Runtime.evaluate', { expression, awaitPromise:true, returnByValue:true });
    if (output.exceptionDetails) throw new Error(JSON.stringify(output.exceptionDetails));
    return output.result.value;
  };
  const wait = condition => evaluate(`new Promise((resolve,reject)=>{const start=Date.now();function check(){
    if(${condition})resolve();else if(Date.now()-start>10000)reject(new Error(document.body?.innerText));else setTimeout(check,30);
  }check();})`);
  const url = (await request('/plugins.html')).url;
  await send('Page.navigate', { url });
  await wait(`document.readyState==='complete' && !!document.querySelector('#authorization')`);
  await evaluate(`document.querySelector('#admin-secret').value=${JSON.stringify(adminSecret)};document.querySelector('#authorization').requestSubmit()`);
  await wait(`document.querySelectorAll('#available article').length===2 && !document.querySelector('#refresh').disabled`);

  const choose = (section, label) => evaluate(`Array.from(document.querySelectorAll('${section} button')).find(button=>button.textContent===${JSON.stringify(label)}).click()`);
  await choose('#available', '安装');
  await wait(`document.querySelector('#installed').textContent.includes('1.0.0 · 已停用') && !document.querySelector('#refresh').disabled`);
  await choose('#installed', '启用');
  await wait(`document.querySelector('#installed').textContent.includes('1.0.0 · 已启用') && !document.querySelector('#refresh').disabled`);
  await choose('#available', '切换到 1.1.0');
  await wait(`document.querySelector('#installed').textContent.includes('1.1.0 · 已启用') && !document.querySelector('#refresh').disabled`);
  await choose('#installed', '回滚到 1.0.0');
  await wait(`document.querySelector('#installed').textContent.includes('1.0.0 · 已启用') && !document.querySelector('#refresh').disabled`);
  await choose('#installed', '停用');
  await wait(`document.querySelector('#installed').textContent.includes('1.0.0 · 已停用') && !document.querySelector('#refresh').disabled`);
  await evaluate(`document.querySelector('#disconnect').click()`);
  assert.equal(await evaluate(`document.querySelector('#management').hidden && !document.querySelector('#admin-secret').value`), true);
  assert.deepEqual(await (await request('/api/plugins')).json(), { plugins:[] });
});
