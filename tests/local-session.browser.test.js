import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp } from '../server/app.js';
import { launchChromium, connectCDP } from '../server/render-cdp.js';
import { readProjectBackup } from '../public/project-transfer.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;

test('two conflicted tabs stay selectable and exportable after another tab saves again', { skip: !executable, timeout: 60000 }, async t => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'wenshu-local-recovery-'));
  let app, child, cdp;
  t.after(async () => {
    cdp?.close();
    await child?.dispose();
    await app?.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  app = await createApp({ dataDir, host: '127.0.0.1', port: 0 });
  child = await launchChromium({ executable, noSandbox: process.env.WENSHU_RENDER_NO_SANDBOX === '1' });
  cdp = await connectCDP(child.webSocketUrl, { timeoutMs: 20000 });

  async function open(projectId) {
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const send = (method, params) => cdp.send(method, params, sessionId);
    const evaluate = async expression => {
      const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
      return result.result.value;
    };
    const wait = condition => evaluate(`new Promise((resolve,reject)=>{const start=Date.now();function check(){
      if(${condition})resolve();else if(Date.now()-start>10000)reject(new Error('Condition timed out: '+document.body.innerText.slice(-500)));else setTimeout(check,25);
    }check();})`);
    const query = projectId ? `?local=${encodeURIComponent(projectId)}` : '';
    await send('Page.navigate', { url: `http://127.0.0.1:${app.port}/${query}` });
    if (!projectId) {
      await wait("document.querySelector('#first-nickname input')");
      await evaluate("{const f=document.querySelector('#first-nickname');f.elements.nickname.value='恢复测试';f.requestSubmit()}");
    }
    await wait('window.WenShu?.state().projectId && !window.WenShu.state().projectOperationBusy');
    return { evaluate, wait };
  }

  const projectName = browser => browser.evaluate(`WenShu.call('project.get').then(project=>project.name)`);
  const rename = (browser, name) => browser.evaluate(`WenShu.call('operations.apply',
    {ops:[{kind:'project:rename',name:${JSON.stringify(name)}}]},
    {expectedRevision:WenShu.state().revision}).then(value=>value.status,error=>error.code)`);
  const current = await open();
  const projectId = await current.evaluate(`(async()=>{
    const folder=await (await navigator.storage.getDirectory()).getDirectoryHandle('conflict-project',{create:true});
    return (await WenShu.call('ui.projects.create',{storage:'local',name:'原工程',nickname:'编辑者',folder})).projectId;
  })()`);
  const second = await open(projectId);
  const third = await open(projectId);
  assert.equal(await rename(current, '先保存的工程'), 'saved');
  assert.equal(await rename(second, '第二标签页草稿'), 'SAVE_REJECTED');
  assert.equal(await rename(third, '第三标签页草稿'), 'SAVE_REJECTED');
  assert.equal(await rename(current, '最后保存的工程'), 'saved');

  const reopened = await open(projectId);
  assert.equal(await projectName(reopened), '最后保存的工程');
  const openDrafts = async () => {
    await reopened.evaluate(`document.querySelector('[data-action="local-project-recoveries"]').click()`);
    await reopened.wait(`document.querySelectorAll('#wiki-modal[open] [data-local-recovery-open]').length===2`);
  };
  const selectRow = (name, action) => reopened.evaluate(`Array.from(document.querySelectorAll('#wiki-modal[open] .project-row'))
    .find(row=>row.querySelector('strong').textContent===${JSON.stringify(name)}).querySelector('[data-local-recovery-${action}]').click()`);
  for (const name of ['第二标签页草稿', '第三标签页草稿']) {
    await openDrafts();
    await selectRow(name, 'open');
    await reopened.wait(`!document.querySelector('#wiki-modal[open]') && WenShu.state().status==='local-unsaved'`);
    assert.equal(await projectName(reopened), name);
  }

  await openDrafts();
  await selectRow('第二标签页草稿', 'export');
  await reopened.wait(`document.querySelector('#wiki-modal[open] a[download]')`);
  await cdp.send('Browser.setDownloadBehavior', { behavior:'allow', downloadPath:dataDir, eventsEnabled:true });
  const downloaded = new Promise(resolve => {
    const stop = cdp.on('Browser.downloadProgress', ({ state }) => {
      if (state === 'completed' || state === 'canceled') { clearTimeout(timer); stop(); resolve(state); }
    });
    const timer = setTimeout(() => { stop(); resolve('timeout'); }, 5000);
  });
  await reopened.evaluate(`document.querySelector('#wiki-modal[open] a[download]').click()`);
  assert.equal(await downloaded, 'completed');
  const bytes = await readFile(path.join(dataDir, '第二标签页草稿_恢复副本.zip'));
  assert.equal((await readProjectBackup(new Blob([bytes]))).project.name, '第二标签页草稿');
  assert.equal(await projectName(await open(projectId)), '最后保存的工程');
});
