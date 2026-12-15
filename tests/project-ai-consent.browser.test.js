import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { createApp } from '../server/app.js';
import { connectCDP, launchChromium } from '../server/render-cdp.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;

test('browser consent confirms the project, checks its password, and returns an OAuth code', { skip:!executable, timeout:45_000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'linkweave-ai-browser-'));
  const holder = createServer();
  let app, browser, cdp;
  try {
    await new Promise((resolve, reject) => holder.listen(0, '127.0.0.1', resolve).once('error', reject));
    const port = holder.address().port;
    await new Promise((resolve, reject) => holder.close(error => error ? reject(error) : resolve()));
    const origin = `https://127.0.0.1:${port}`;
    const redirectUri = origin + '/api/health?callback=fixture';
    app = await createApp({ dataDir:directory, port, tls:{}, publicUrl:origin, desktopNickname:()=> '刘阳',
      aiClients:[{ id:'fixture-client', name:'本机 AI 夹具', redirectUris:[redirectUri] }] });
    browser = await launchChromium({ executable, tlsPin:app.tlsPin, selfHost:'127.0.0.1' });
    cdp = await connectCDP(browser.webSocketUrl);
    const { targetId } = await cdp.send('Target.createTarget', { url:'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten:true });
    const send = (method, params = {}) => cdp.send(method, params, sessionId);
    const evaluate = async expression => {
      const result = await send('Runtime.evaluate', { expression, awaitPromise:true, returnByValue:true, userGesture:true });
      if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
      return result.result.value;
    };
    async function until(expression) {
      for (let attempt = 0; attempt < 80; attempt++) {
        if (await evaluate(expression)) return;
        await delay(50);
      }
      assert.fail(`Browser condition did not become true: ${expression}`);
    }
    await send('Page.enable');
    await send('Page.navigate', { url:origin + '/api/health' });
    await until(`location.origin === ${JSON.stringify(origin)}`);
    const { project } = await evaluate(`fetch('/api/projects', {
      method:'POST', headers:{'Content-Type':'application/json'},
      body:JSON.stringify({name:'授权夹具', nickname:'本机编辑者', password:'fixture-password'})
    }).then(response=>response.json())`);
    const verifier = 'q'.repeat(60);
    const resource = origin + '/api/ai/v1';
    const params = new URLSearchParams({ response_type:'code', client_id:'fixture-client', redirect_uri:redirectUri, resource,
      scope:'project:edit', state:'fixture-state', code_challenge:createHash('sha256').update(verifier).digest('base64url'), code_challenge_method:'S256' });
    await send('Page.navigate', { url:origin + '/oauth/authorize?' + params });
    await until(`document.querySelector('#consent')?.hidden === false`);
    assert.equal(await evaluate("document.querySelector('#client-name').textContent"), '本机 AI 夹具');
    assert.equal(await evaluate("document.querySelector('#approve').disabled"), true);
    const link = `${origin}/?project=${project.id}#/home`;
    await evaluate(`document.querySelector('#project-link').value=${JSON.stringify(link)};document.querySelector('#check-project').click()`);
    await until(`document.querySelector('#project-name').textContent.includes('授权夹具')`);
    await until(`document.querySelector('#nickname').value==='刘阳'`);
    assert.match(await evaluate("document.querySelector('#scope').textContent"), /24 小时/);
    await evaluate(`document.querySelector('#password').value='wrong-password';document.querySelector('#approve').click()`);
    await until(`document.querySelector('#status').textContent.includes('密码不正确')`);
    await evaluate(`document.querySelector('#password').value='fixture-password';document.querySelector('#approve').click()`);
    await until(`location.pathname === '/api/health' && new URLSearchParams(location.search).has('code')`);
    assert.equal(await evaluate("new URLSearchParams(location.search).get('state')"), 'fixture-state');
    const code = await evaluate("new URLSearchParams(location.search).get('code')");
    const payload = new URLSearchParams({ grant_type:'authorization_code', client_id:'fixture-client', redirect_uri:redirectUri,
      resource, code, code_verifier:verifier }).toString();
    const token = await evaluate(`fetch('/oauth/token', {method:'POST', headers:{'Content-Type':'application/x-www-form-urlencoded'},
      body:${JSON.stringify(payload)}}).then(response=>response.json())`);
    assert.equal(token.token_type, 'Bearer');
    const read = await evaluate(`fetch('/api/ai/v1', {method:'POST', headers:{'Content-Type':'application/json',
      Authorization:${JSON.stringify('Bearer ' + token.access_token)}}, body:'{"method":"project_context"}'}).then(response=>response.json())`);
    assert.equal(read.projectId, project.id);
  } finally {
    cdp?.close();
    await browser?.dispose();
    await app?.close();
    await rm(directory, { recursive:true, force:true });
  }
});
