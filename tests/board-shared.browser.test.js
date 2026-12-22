import {useTestNickname} from './helpers/test-nickname.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp} from '../server/app.js';
import {launchChromium, connectCDP} from '../server/render-cdp.js';
import {createTypedPageOperations} from '../public/core/typed-pages.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;
const credentials = {editor:'shared-board-editor', reader:'shared-board-reader'};
const pause = () => new Promise(resolve => setTimeout(resolve, 50));

async function openBoard(cdp, url, role) {
  // Separate storage, authentication cookies and WebSockets for each role.
  const {browserContextId} = await cdp.send('Target.createBrowserContext');
  const {targetId} = await cdp.send('Target.createTarget', {url:'about:blank', browserContextId});
  const {sessionId} = await cdp.send('Target.attachToTarget', {targetId, flatten:true});
  const send = (method, params = {}) => cdp.send(method, params, sessionId);
  const evaluate = async expression => {
    const {result, exceptionDetails} = await send('Runtime.evaluate', {expression, awaitPromise:true, returnByValue:true});
    if (exceptionDetails) assert.fail(exceptionDetails.exception?.description || exceptionDetails.text);
    return result.value;
  };
  async function wait(condition) {
    for (let i = 0; i < 200; i++) {
      if (await evaluate('Boolean(' + condition + ')')) return;
      await pause();
    }
    assert.fail(condition + '\n' + await evaluate('document.body?.innerText.slice(-800)'));
  }
  await send('Emulation.setDeviceMetricsOverride', {width:1280, height:900, deviceScaleFactor:1, mobile:false});
  await useTestNickname(send, role==='editor'?'编辑成员':'阅读成员');
  await send('Page.navigate', {url});
  await wait('document.querySelector("#join-form")');
  await evaluate(`(() => {
    const form = document.querySelector('#join-form');
    form.elements.role.value = '${role}';
    form.elements.role.dispatchEvent(new Event('change', {bubbles:true}));
    form.elements.password.value = '${credentials[role]}';
    form.requestSubmit();
  })()`);
  await wait(`document.querySelector('.board-canvas') && !document.querySelector('#wiki-modal').open &&
    window.WenShu?.state().writable === ${role === 'editor'}`);
  return {evaluate, wait};
}

const chooseImages = `(async () => {
  const transfer = new DataTransfer();
  for (const [name, color] of [['红色.png', '#ef1727'], ['蓝色.png', '#0ba9ee']]) {
    const canvas = document.createElement('canvas');
    canvas.width = 240; canvas.height = 160;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    transfer.items.add(new File([blob], name, {type:blob.type}));
  }
  const input = document.querySelector('.board-files');
  input.files = transfer.files;
  input.dispatchEvent(new Event('change', {bubbles:true}));
})()`;

// Verify both uploaded colors actually reached the reader's canvas.
const painted = `(() => {
  const canvas = document.querySelector('.board-canvas');
  const {width, height} = canvas;
  const {data} = canvas.getContext('2d').getImageData(0, 0, width, height);
  let red = 0, blue = 0;
  for (let y = 0; y < height; y += 8) for (let x = 0; x < width; x += 8) {
    const i = (y * width + x) * 4;
    if (data[i] > 200 && data[i+1] < 70 && data[i+2] < 80) red++;
    if (data[i] < 50 && data[i+1] > 130 && data[i+2] > 195) blue++;
  }
  return red > 25 && blue > 25;
})()`;

test('shared board persists two PNG originals and one preview sheet, renders and zooms read-only',
  {skip:!executable, timeout:65000}, async t => {
    const dataDir = await mkdtemp(join(tmpdir(), 'luojian-board-shared-'));
    let app, browser, cdp;
    t.after(async () => {
      try { cdp?.close(); await browser?.dispose(); }
      finally {
        try { await app?.close(); }
        finally { await rm(dataDir, {recursive:true, force:true}); }
      }
    });
    app = await createApp({dataDir, host:'127.0.0.1', port:0});
    const origin = 'http://127.0.0.1:' + app.port;
    const {page, operations} = createTypedPageOperations('board', '共享评审白板', {}, {});
    const created = await fetch(origin + '/api/projects', {
      method:'POST', headers:{'Content-Type':'application/json'},
      body:JSON.stringify({name:'共享白板测试', nickname:'创建者', password:credentials.editor,
        readerPassword:credentials.reader, pages:[page], resources:[operations[0].resource]}),
    });
    const shared = await created.json();
    assert.equal(created.status, 201, shared.message);
    const url = origin + '/?project=' + shared.project.id + '#/page/' + page.id;
    const get = async suffix => {
      const response = await fetch(origin + '/api/projects/' + shared.project.id + suffix,
        {headers:{Authorization:'Bearer ' + shared.token}});
      assert.equal(response.status, 200);
      return response.json();
    };
    const saved = async () => (await get('')).project.resources.find(item => item.id === page.resourceId).board.elements;
    browser = await launchChromium({executable});
    cdp = await connectCDP(browser.webSocketUrl, {timeoutMs:20000});
    const editor = await openBoard(cdp, url, 'editor');
    await editor.evaluate(chooseImages);
    let elements;
    for (let i = 0; i < 200; i++) {
      elements = await saved();
      if (elements.length === 2) break;
      await pause();
    }
    assert.equal(elements.length, 2, await editor.evaluate('document.body.innerText.slice(-800)'));
    assert.deepEqual(elements.map(item => item.name), ['红色.png', '蓝色.png']);
    assert.deepEqual(elements.map(item => item.previewIndex), [0, 1]);
    assert.equal(elements[0].previewId, elements[1].previewId);
    const {assets} = await get('/assets');
    assert.equal(assets.length, 3);
    const types = new Map(assets.map(asset => [asset.id, asset.mime]));
    assert.equal(types.get(elements[0].previewId), 'image/webp');
    assert.notEqual(elements[0].assetId, elements[1].assetId);
    for (const item of elements) assert.equal(types.get(item.assetId), 'image/png');

    const reader = await openBoard(cdp, url, 'reader');
    await reader.wait(`document.querySelector('.board-view.board-readonly')`);
    await reader.wait(painted);
    await reader.evaluate("document.querySelector('.board-options .author-toggle').click()");
    await reader.wait("[...document.querySelectorAll('.author-panel button.author-row')].some(btn=>btn.textContent.includes('红色.png') && btn.textContent.includes('编辑成员'))");
    await reader.evaluate("document.querySelector('.board-options .author-toggle').click()");
    const zoom = `document.querySelector('[data-board="reset"]').textContent`;
    const before = await reader.evaluate(zoom);
    await reader.evaluate(`document.querySelector('[data-board="out"]').click()`);
    await reader.wait(zoom + ' !== ' + JSON.stringify(before));
    await reader.wait(painted);
    await reader.evaluate(chooseImages);
    await reader.wait(`document.querySelector('#toast-region').textContent.includes('没有编辑权限')`);
    assert.equal((await get('/assets')).assets.length, 3);
    assert.deepEqual(await saved(), elements);
  });
