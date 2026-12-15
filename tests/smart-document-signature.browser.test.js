import test from 'node:test';
import assert from 'node:assert/strict';
import { launchChromium, connectCDP } from '../server/render-cdp.js';
import { hostSmartDocument } from './helpers/smart-document-fixture.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;

test('signature can be drawn, kept for reuse, selected, replaced, downloaded and cleared', { skip: !executable, timeout: 60000 }, async t => {
  const host = await hostSmartDocument(); let browser, cdp;
  t.after(async () => { cdp?.close(); await browser?.dispose(); await host.close(); });
  browser = await launchChromium({ executable }); cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params = {}) => cdp.send(method, params, sessionId);
  const evaluate = async expression => {
    const result = await send('Runtime.evaluate', { expression: `(async()=>(${expression}))()`, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const drawing = async (leftAnchor, topAnchor) => {
    const { x, y, width, height } = await evaluate(`document.querySelector('[data-signature-canvas]').getBoundingClientRect().toJSON()`);
    const start = { x: x + width * leftAnchor, y: y + height * topAnchor };
    const end = { x: start.x + width / 4, y: start.y + height / 5 };
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...start, button: 'left', buttons: 1, clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...end, button: 'left', buttons: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...end, button: 'left', buttons: 0, clickCount: 1 });
  };
  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: host.url });
  for (let i = 0; i < 70 && !await evaluate('window.ready'); i++) await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(await evaluate('window.ready'), true);
  await evaluate(`await reopen(true, { signatureLibraryKey: 'synthetic-signatures' })`);
  await click('[data-action=field-add]');
  await click('[data-field-type-toggle]');
  await click('[data-choose-type=signature]');
  assert.equal(await evaluate(`document.querySelector('[data-default-setting]').hidden`), true);
  await evaluate(`(() => { const form = document.querySelector('[data-panel-form]'); form.elements.title.value = '签名'; form.requestSubmit(); })()`);
  const fieldId = await evaluate(`editor.getDocument().tables[0].fields.find(f => f.type === 'signature').id`);
  const value = id => evaluate(`editor.getDocument().tables[0].records.find(r => r.id === '${id}').values[${JSON.stringify(fieldId)}]`);
  await click('#app [data-record-row=a] [data-signature-open]');
  await click('[data-signature-start]');
  await drawing(0.15, 0.3);
  await click('[data-signature-clear]');
  await click('[data-signature-save-template]');
  assert.match(await evaluate(`document.querySelector('[data-signature-error]').textContent`), /请先/);
  await drawing(0.25, 0.4);
  await click('[data-signature-save-template]');
  assert.equal(await value('a'), null);
  await click('[data-signature-select="0"]');
  assert.equal(await evaluate('await editor.save()'), true);
  const first = await value('a');
  assert.equal(first.format, 'wenshu-signature');
  assert.equal(first.strokes[0].length, 2);

  await evaluate(`await reopen(true, { signatureLibraryKey: 'synthetic-signatures' })`);
  await click('#app [data-record-row=b] [data-signature-open]');
  await click('[data-signature-select="0"]');
  await click('#app [data-record-row=a] [data-signature-open]');
  await click('[data-signature-start]');
  await drawing(0.35, 0.25);
  await click('[data-signature-save-template]');
  await click('[data-signature-select="1"]');
  assert.equal(await evaluate('await editor.save()'), true);
  assert.deepEqual(await value('b'), first);
  assert.notDeepEqual(await value('a'), first);
  await click('#app [data-record-row=b] [data-signature-remove]');
  assert.equal(await evaluate('await editor.save()'), true);
  assert.equal(await value('b'), null);
  await evaluate(`(() => {
    showReader();
    window.signatureFile = new Promise(resolve => {
      const create = URL.createObjectURL.bind(URL);
      URL.createObjectURL = blob => { blob.arrayBuffer().then(bytes => resolve({ type: blob.type, header: Array.from(new Uint8Array(bytes, 0, 8)) })); return create(blob); };
    });
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () { if (this.download !== '签名.png') click.call(this); };
  })()`);
  assert.equal(await evaluate(`document.querySelector('#reader [data-signature-open]')`), null);
  await click('#reader [data-record-row=a] [data-signature-download]');
  assert.deepEqual(await evaluate('await signatureFile'), { type: 'image/png', header: [137, 80, 78, 71, 13, 10, 26, 10] });
});
