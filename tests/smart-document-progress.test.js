import test from 'node:test';
import assert from 'node:assert/strict';
import { connectCDP, launchChromium } from '../server/render-cdp.js';
import { hostSmartDocument } from './helpers/smart-document-fixture.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;

test('the editable progress track stages pointer and keyboard values without changing direct numeric or readonly behavior', { skip: !executable, timeout: 60000 }, async t => {
  const host = await hostSmartDocument();
  let browser, cdp;
  t.after(async () => { cdp?.close(); await browser?.dispose(); await host.close(); });
  browser = await launchChromium({ executable });
  cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, args = {}) => cdp.send(method, args, sessionId);
  async function run(code) {
    const result = await send('Runtime.evaluate', { expression: `(async () => {${code}})()`, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  }
  async function waitFor(code) {
    for (let tries = 0; tries < 120; tries++) {
      if (await run(`return Boolean(${code})`)) return;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.fail(`Timed out waiting for ${code}`);
  }
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: host.url });
  await waitFor('window.ready');
  await run(`
    const table = sample.tables[0];
    table.fields.push({id:'work',title:'进度',type:'progress'}, {id:'computed',title:'汇总',type:'formula',formula:'[work]/100',
      formulaResultFormat:{kind:'percent', decimalPlaces:0, showProgress:true}});
    table.records[0].values.work = 27.5;
    await reopen();
    window.q = (selector, root = document) => root.querySelector(selector);
    window.control = (scope = '[data-record-row=a]') => q(scope + ' [data-progress-control]');
    window.slider = (scope) => q('[data-progress-slider]', control(scope));
    window.text = (scope) => q('[data-progress-text]', control(scope));
    window.enter = (input, value) => { input.value = value; input.dispatchEvent(new Event('input', {bubbles:true})); };
  `);
  assert.equal(await run(`return control()?.querySelector('input[type=range]')?.valueAsNumber`), 27.5);
  assert.equal(await run(`return q('[data-record-row=b] [data-progress-text]').value`), '');
  await run(`enter(text(), '72.5%')`);
  assert.equal(await run(`return slider().valueAsNumber`), 72.5);
  assert.equal(await run('return await editor.save()'), true);
  assert.equal(await run(`return sample.tables[0].records[0].values.work`), 72.5);

  const box = await run(`
    slider().scrollIntoView({block:'nearest',inline:'nearest'});
    const rect = slider().getBoundingClientRect();
    return {left:rect.left,width:rect.width,y:rect.y+rect.height/2};
  `);
  const start = box.left + box.width * 0.725;
  const mouse = (type, x, buttons) => send('Input.dispatchMouseEvent', { type, x, y: box.y, button: 'left', buttons, clickCount: 1 });
  await mouse('mousePressed', start, 1);
  await mouse('mouseMoved', box.left + box.width - 1, 1);
  await mouse('mouseReleased', box.left + box.width - 1, 0);
  assert.equal(await run(`return text().value`), '100%');
  assert.equal(await run(`return sample.tables[0].records[0].values.work`), 72.5);
  assert.equal(await run('return await editor.save()'), true);
  assert.equal(await run(`return sample.tables[0].records[0].values.work`), 100);

  await run(`q('[data-action=undo]').click()`);
  await waitFor(`slider().valueAsNumber === 72.5`);
  await run(`slider().focus()`);
  for (const type of ['rawKeyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'Home', code: 'Home', windowsVirtualKeyCode: 36 });
  assert.equal(await run(`return text().value`), '0%');
  assert.equal(await run('return await editor.save()'), true);
  assert.equal(await run(`return sample.tables[0].records[0].values.work`), 0);

  await run(`q('[data-record-row=a] [data-action=record-menu]').click(); q('[data-action=record-detail]').click()`);
  await waitFor(`control('.sd-record-detail')`);
  await run(`enter(slider('.sd-record-detail'), '35')`);
  assert.equal(await run(`return text('.sd-record-detail').value`), '35%');
  assert.equal(await run('return await editor.save()'), true);
  assert.equal(await run(`return sample.tables[0].records[0].values.work`), 35);

  await run(`q('[data-select-view=form]').click()`);
  await waitFor(`control('[data-record-form]')`);
  await run(`q('[data-form-field=title]').value = '新任务'; enter(slider('[data-record-form]'), '85'); q('[data-record-form]').requestSubmit()`);
  await waitFor(`q('[data-form-field=title]').value === ''`);
  assert.equal(await run('return await editor.save()'), true);
  assert.equal(await run(`return sample.tables[0].records.at(-1).values.work`), 85);

  await run(`q('[data-select-view=grid]').click()`);
  await waitFor(`control()`);
  await run(`enter(slider(), '90'); editor.setEditable(false); showReader()`);
  assert.deepEqual(await run(`return [editor.isDirty(), q('#app [data-progress-slider]') !== null, q('#reader [data-progress-slider]') !== null,
    [...document.querySelectorAll('#reader [data-record-row=a] progress')].map(bar => bar.value)]`), [true, false, false, [35, 35]]);
  await run(`q('#reader [data-record-row=a] [data-action=record-detail]').click()`);
  assert.deepEqual(await run(`return [...document.querySelectorAll('#reader [data-reader-detail] progress')].map(bar => bar.value)`), [35, 35]);
  assert.equal(await run('return await editor.save()'), false);
  assert.equal(await run(`return sample.tables[0].records[0].values.work`), 35);
});
