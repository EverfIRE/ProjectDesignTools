import test from 'node:test';
import {useTestNickname} from './helpers/test-nickname.js';
import assert from 'node:assert/strict';
import {createHash, generateKeyPairSync, sign} from 'node:crypto';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createApp} from '../server/app.js';
import {connectCDP, launchChromium} from '../server/render-cdp.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;

test('signed plugin sandbox, unavailable-source recovery and project rule settings work in the browser', {skip: !executable, timeout: 60000}, async t => {
  const id = 'sample-counter', version = '1.0.0', secret = 'test-only-plugin-admin';
  const entry = 'counter.html', catalogUrl = 'https://plugins.example.test/catalog.json', packagePath = '/counter.package.json';
  const {publicKey, privateKey} = generateKeyPairSync('ed25519');
  const html = await readFile(new URL('../examples/plugin-counter/counter.html', import.meta.url));
  const contracts = JSON.parse(await readFile(new URL('../examples/plugin-counter/content.json',import.meta.url),'utf8'));
  const contents = Buffer.from(JSON.stringify({format: 'luojian-plugin-package', version: 1, id, pluginVersion: version, entries: {[entry]: html.toString('base64url')}}));
  const catalog = Buffer.from(JSON.stringify({format:'luojian-plugin-catalog', version:1, plugins:[{
    id, version, name:'计数器', description:'记录计数',
    package:{url:packagePath, sha256:createHash('sha256').update(contents).digest('hex'), bytes:contents.byteLength},
    resources:[{resourceType:'counter', name:'计数器', dataVersions:[1], entry, contentByVersion:{1:contracts.counter}}],
    rules:[{id:'refresh',trigger:{kind:'interval',minutes:720},
      actions:[{kind:'content',action:'page.update',args:{pageId:'tracker',title:'计数器记录'}}]}],
  }]}));
  const envelope = JSON.stringify({keyId:'test', manifest:catalog.toString('base64url'), signature:sign(null, catalog, privateKey).toString('base64url')});
  const dataDir = await mkdtemp(path.join(tmpdir(), 'wenshu-extension-ui-'));
  const app = await createApp({dataDir, pluginCatalog:{url:catalogUrl, adminSecret:secret, trustedPublicKeys:{test:publicKey},
    fetchImpl:async url => new Response(String(url) === catalogUrl ? envelope : contents)}});
  const origin = `http://127.0.0.1:${app.port}`;
  let browser, cdp;
  t.after(async () => {cdp?.close();await browser?.dispose();await app.close();await rm(dataDir,{recursive:true,force:true});});
  const admin = async (action, body) => {
    const response = await fetch(`${origin}/api/admin/plugins/${action}`, {method:'POST', body:JSON.stringify(body),
      headers:{Authorization:'Bearer '+secret,'Content-Type':'application/json'}});
    assert.equal(response.status, 200, await response.text());
  };
  await admin('install', {id,version});
  await admin('enable', {id});
  browser = await launchChromium({executable});
  cdp = await connectCDP(browser.webSocketUrl, {timeoutMs:15000});
  const {targetId} = await cdp.send('Target.createTarget', {url:'about:blank'});
  const {sessionId} = await cdp.send('Target.attachToTarget', {targetId,flatten:true});
  const send = (method, params) => cdp.send(method,params,sessionId);
  await send('Runtime.enable');await useTestNickname(send);
  const evaluate = async (expression, contextId) => {
    const outcome = await send('Runtime.evaluate', {expression, contextId, awaitPromise:true, returnByValue:true});
    if (outcome.exceptionDetails) throw new Error(outcome.exceptionDetails.exception?.description || outcome.exceptionDetails.text);
    return outcome.result.value;
  };
  const wait = expression => evaluate(`new Promise((resolve,reject)=>{const start=Date.now();function poll(){if(${expression})resolve(true);else if(Date.now()-start>10000)reject(Error('Timed out: '+${JSON.stringify(expression)}+' '+document.body.innerText.slice(-400)));else setTimeout(poll,25);}poll();})`);
  await send('Page.navigate',{url:origin+'/?action=new-extension'});
  await wait('document.querySelector("#extension-create-form")');
  await wait('!document.querySelector("#extension-create-form [type=submit]").disabled');
  assert.deepEqual(JSON.parse(await evaluate('document.querySelector("#extension-create-form textarea").value')),{count:0});
  await evaluate(`(()=>{const f=document.querySelector('#extension-create-form');f.elements.name.value='进度计数';f.elements.data.value='{"count":2}';f.requestSubmit();})()`);
  await wait('document.querySelector("[data-resource-kind=extension] [data-open-resource-editor]")');
  await evaluate('document.querySelector("[data-open-resource-editor]").click()');
  await wait('document.querySelector("[data-extension-entry-status]")?.textContent===""');
  assert.equal(await evaluate('document.querySelector(".extension-resource-dialog iframe").getAttribute("sandbox")'),'allow-scripts');
  assert.equal(await evaluate('document.querySelector(".extension-resource-dialog iframe").contentDocument===null'),true);
  const {targetInfos} = await cdp.send('Target.getTargets');
  const renderer = targetInfos.find(info=>info.type==='iframe'&&info.url.endsWith('/entries/counter.html'));
  assert.ok(renderer,JSON.stringify(targetInfos));
  const {sessionId:frameSession} = await cdp.send('Target.attachToTarget',{targetId:renderer.targetId,flatten:true});
  const click = await cdp.send('Runtime.evaluate',{expression:'document.querySelector("#increment").click()',returnByValue:true},frameSession);
  assert.equal(click.exceptionDetails,undefined,JSON.stringify(click.exceptionDetails));
  await wait('JSON.parse(document.querySelector("[data-extension-json]").value).count===3');
  const savedCount = () => evaluate('WenShu.call("project.get").then(p=>p.resources.find(r=>r.type==="extension").extension.data.count)');
  assert.equal(await savedCount(),2);
  await evaluate('document.querySelector("[data-extension-save]").click()');
  await wait('document.querySelector("[data-extension-result]").textContent==="已保存。"');
  assert.equal(await savedCount(),3);
  await evaluate('document.querySelector("[data-extension-close]").click()');
  await wait('!document.querySelector(".extension-resource-dialog")');
  await admin('disable',{id});
  await evaluate('document.querySelector("[data-open-resource-editor]").click()');
  await wait('document.querySelector("[data-extension-entry-status]")?.textContent.includes("没有可用")');
  assert.equal(await evaluate('JSON.parse(document.querySelector("[data-extension-json]").value).count'),3);
  assert.equal(await evaluate('document.querySelector("[data-extension-frame-host] iframe")===null'),true);
  assert.equal(await evaluate('document.querySelector("[data-extension-export]").disabled'),false);
  await evaluate('document.querySelector("[data-extension-close]").click()');
  await admin('enable',{id});
  const created = await fetch(origin+'/api/projects',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'规则工程',nickname:'编辑者',accessMode:'open'}),
  }).then(response=>response.json());
  await send('Page.navigate',{url:`${origin}/?project=${created.project.id}`});
  await wait(`window.WenShu?.state().projectId===${JSON.stringify(created.project.id)}&&WenShu.state().status==="synced"`);
  const openAccessSettings = async () => {
    await evaluate('document.querySelector("[data-action=share]").click()');
    await evaluate('document.querySelector("#share-access-settings").click()');
    await wait('!document.querySelector("[data-project-plugin-rules]")?.hidden&&document.querySelector("[data-plugin-rule-toggle]")');
  };
  await openAccessSettings();
  assert.match(await evaluate('document.querySelector("[data-project-plugin-rules]").textContent'),/每 720 分钟/);
  await evaluate('document.querySelector("[data-plugin-rule-toggle]").click()');
  await wait('document.querySelector("[data-plugin-rule-status]").textContent==="规则已启用。"');
  await admin('disable',{id});
  await evaluate('document.querySelector("[data-manager-close]").click()');
  await openAccessSettings();
  assert.match(await evaluate('document.querySelector("[data-project-plugin-rules]").textContent'),/插件不可用/);
  await evaluate('document.querySelector("[data-plugin-rule-toggle]").click()');
  await wait('document.querySelector("[data-plugin-rule-status]").textContent==="规则已停用。"');
});
