import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { connectCDP, launchChromium } from '../server/render-cdp.js';
import { hostSmartDocument } from './helpers/smart-document-fixture.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;

test('rich text opens beside its table, keeps modal editing and restores placement after fullscreen and resizing', { skip: !executable, timeout: 60000 }, async t => {
  const host = await hostSmartDocument();
  let browser, cdp;
  t.after(async () => { cdp?.close(); await browser?.dispose(); await host.close(); });
  browser = await launchChromium({ executable });
  cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: host.url });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params) => cdp.send(method, params, sessionId);
  const evaluate = async script => {
    const result = await send('Runtime.evaluate', { expression: `(async()=>{${script}})()`, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  const size = async (width, height) => {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await evaluate('await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));');
  };
  const shot = async name => {
    const directory = process.env.WENSHU_SMART_SCREENSHOT_DIR;
    if (!directory) return;
    await mkdir(directory, { recursive: true });
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    await writeFile(path.join(directory, `${name}.png`), Buffer.from(data, 'base64'));
  };
  for (let attempt = 0; attempt < 100 && !await evaluate('return window.ready'); attempt++) await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(await evaluate('return window.ready'), true);
  await size(1440, 900);
  await evaluate(`
    const table = sample.tables[0];
    table.fields.splice(1, 0, { id: 'notes', title: '设计记录', type: 'richText' });
    table.records[0].values.notes = { format: 'wenshu-rich-text', nodes: [
      { tag: 'h2', children: ['本周进度'] }, { tag: 'p', children: ['整理原型反馈，安排下次评审。'] },
    ] };
    const app = document.querySelector('#app'), tail = document.createElement('div');
    window.tableScroller = document.createElement('section');
    tableScroller.style.cssText = 'height: 100vh; overflow: auto;';
    tail.style.height = '96px';
    app.before(tableScroller);
    tableScroller.append(app, tail);
    await reopen();
    window.textTrigger = document.querySelector('[data-record-row=a] [data-rich-text-open]');
    textTrigger.focus(); textTrigger.click();
    window.textDialog = document.querySelector('[data-smart-rich-text-dialog]');
    window.viewportBounds = () => {
      const rect = textDialog.getBoundingClientRect();
      return [rect.left, rect.top, rect.right, rect.bottom];
    };
  `);
  const docked = await evaluate(`
    const stage = document.querySelector('.sd-stage').getBoundingClientRect();
    const [left, top, right, bottom] = viewportBounds();
    return { leftStrip: left - stage.left >= 180, usefulWidth: right - left >= 630, aligned: top >= stage.top && top - stage.top <= 12
      && right > stage.right - 12 && right <= stage.right && bottom <= stage.bottom, modal: textDialog.matches(':modal') };
  `);
  assert.deepEqual(docked, { leftStrip: true, usefulWidth: true, aligned: true, modal: true });
  await shot('smart-rich-text-placement-desktop');
  const initial = await evaluate('return viewportBounds();');
  const scrollTable = top => evaluate(`
    tableScroller.scrollTop = ${top};
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return viewportBounds()[1];
  `);
  assert.ok(await scrollTable(48) < initial[1] - 40, 'panel follows a nested scroll container');
  assert.equal(await scrollTable(0), initial[1]);
  await evaluate(`textDialog.querySelector('[data-rich-text-fullscreen]').click();`);
  assert.deepEqual(await evaluate(`return viewportBounds().map(Math.round);`), [0, 0, 1440, 900]);
  await evaluate(`
    textDialog.querySelector('[data-rich-text-fullscreen]').click();
    const content = textDialog.querySelector('[data-rich-text-content]');
    const range = document.createRange();
    range.selectNodeContents(content.lastElementChild); range.collapse(false);
    content.focus(); document.getSelection().removeAllRanges(); document.getSelection().addRange(range);
    document.execCommand('insertText', false, '已校对。');
  `);
  assert.deepEqual(await evaluate('return viewportBounds();'), initial);
  assert.equal(await evaluate(`return JSON.stringify(editor.getDocument().tables[0].records[0].values.notes).includes('已校对');`), false);

  await size(375, 680);
  assert.equal(await evaluate(`
    const [left, top, right, bottom] = viewportBounds();
    return left >= 0 && top >= 0 && right <= innerWidth && bottom <= innerHeight && right - left >= 350
      && Math.abs(left - (innerWidth - right)) < 2 && textDialog.matches(':modal');
  `), true);
  await shot('smart-rich-text-placement-narrow');
  await evaluate(`textDialog.querySelector('[data-rich-text-fullscreen]').click();`);
  await size(1440, 900);
  assert.deepEqual(await evaluate(`return viewportBounds().map(Math.round);`), [0, 0, 1440, 900]);
  await evaluate(`textDialog.querySelector('[data-rich-text-fullscreen]').click();`);
  assert.deepEqual(await evaluate('return viewportBounds();'), initial);
  const outside = await evaluate(`
    const stage = document.querySelector('.sd-stage').getBoundingClientRect();
    return { x: stage.left + 30, y: stage.top + 48 };
  `);
  for (const type of ['mousePressed', 'mouseReleased']) {
    await send('Input.dispatchMouseEvent', { type, ...outside, button: 'left', clickCount: 1 });
  }
  assert.equal(await evaluate(`
    return !textDialog.isConnected && document.activeElement === textTrigger;
  `), true);
  await evaluate('await editor.flush();');
  assert.equal(await evaluate(`return JSON.stringify(editor.getDocument().tables[0].records[0].values.notes).includes('已校对');`), true);
  assert.equal(await evaluate('return await editor.save();'), true);
  assert.deepEqual(await evaluate(`
    showReader();
    const body = document.querySelector('#reader .sd-reader-body');
    body.scrollIntoView();
    const trigger = body.querySelector('[data-record-row=a] [data-rich-text-open]');
    trigger.click();
    const reader = document.querySelector('#reader [data-smart-rich-text-dialog]');
    const rect = reader.getBoundingClientRect(), bounds = body.getBoundingClientRect();
    const docked = rect.left - bounds.left >= 180 && rect.right <= bounds.right && rect.top >= bounds.top;
    return [docked, reader.matches(':modal'), reader.querySelector('[data-rich-text-content]').contentEditable,
      reader.querySelector('[data-rich-text-content]').textContent.includes('已校对')];
  `), [true, true, 'false', true]);
});
