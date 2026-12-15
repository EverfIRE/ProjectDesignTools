import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { connectCDP, launchChromium } from '../server/render-cdp.js';
import { hostSmartDocument } from './helpers/smart-document-fixture.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;

test('choice batch editing sits beside desktop settings and applies only to the field draft', { skip: !executable, timeout: 60000 }, async t => {
  const host = await hostSmartDocument();
  let browser, cdp;
  t.after(async () => { cdp?.close(); await browser?.dispose(); await host.close(); });
  browser = await launchChromium({ executable });
  cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: host.url });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params) => cdp.send(method, params, sessionId);
  const evaluate = async script => {
    const output = await send('Runtime.evaluate', { expression: `(async()=>{${script}})()`, awaitPromise: true, returnByValue: true });
    if (output.exceptionDetails) throw Error(output.exceptionDetails.exception?.description || output.exceptionDetails.text);
    return output.result.value;
  };
  const size = (width, height) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  for (let i = 0; i < 100 && !await evaluate('return window.ready'); i++) await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(await evaluate('return window.ready'), true);
  await size(1440, 900);
  await evaluate(`
    const field = sample.tables[0].fields.find(field => field.id === 'status');
    field.optionColors = [{ value: '待办', color: '#d9efea' }];
    field.defaultValue = '待办';
    await reopen();
    window.batchForm = () => document.querySelector('[data-panel-form]');
    window.batchControl = name => batchForm().querySelector('[data-choice-batch' + (name ? '-' + name : '') + ']');
    window.batchOptions = () => Array.from(batchForm().querySelectorAll('[data-choice-label]'), input => input.value);
    window.savedField = () => editor.getDocument().tables[0].fields.find(field => field.id === 'status');
    window.openField = async () => {
      document.querySelector('[data-action=field-edit][data-field-id=status]').click();
      for (let attempt = 0; attempt < 100 && !batchForm(); attempt++) await new Promise(resolve => requestAnimationFrame(resolve));
      if (!batchForm()) throw Error('field settings did not open');
    };
    window.typeChoices = value => {
      batchControl('text').value = value;
      batchControl('text').dispatchEvent(new Event('input', { bubbles: true }));
    };
    await openField(); batchControl('open').click();
  `);
  const desktop = await evaluate(`
    const rows = batchForm().querySelector('[data-choice-list]').getBoundingClientRect();
    const settings = batchForm().querySelector('.sd-panel-body').getBoundingClientRect();
    const batch = batchControl('').getBoundingClientRect();
    const title = batchControl('').querySelector('h4')?.textContent;
    return { visible: rows.height > 0 && batch.height > 0, adjacent: batch.left >= settings.right - 1 && Math.abs(batch.top - settings.top) < 2,
      inside: batch.right <= innerWidth, title, focused: document.activeElement === batchControl('text') };
  `);
  assert.deepEqual(desktop, { visible: true, adjacent: true, inside: true, title: '批量编辑', focused: true });
  if (process.env.WENSHU_SMART_SCREENSHOT_DIR) {
    const directory = process.env.WENSHU_SMART_SCREENSHOT_DIR;
    await mkdir(directory, { recursive: true });
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    await writeFile(path.join(directory, 'smart-choice-batch.png'), Buffer.from(data, 'base64'));
  }
  await evaluate(`typeChoices('待办\\n完成\\n未确认');`);
  assert.equal(await evaluate('return await editor.requestClose();'), false, 'an active batch draft protects closing the editor');
  await evaluate(`
    batchControl('text').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  `);
  assert.deepEqual(await evaluate(`return [batchControl('').hidden, document.activeElement === batchControl('open'), editor.isDirty(), batchOptions()];`),
    [true, true, false, ['待办', '完成']]);

  await size(375, 700);
  await evaluate(`batchControl('open').click();`);
  assert.equal(await evaluate(`
    const rows = batchForm().querySelector('[data-field-settings]').getBoundingClientRect();
    const batch = batchControl('').getBoundingClientRect();
    return batch.top >= rows.bottom - 1 && batch.width > 0 && batch.left >= 0 && batch.right <= innerWidth;
  `), true, 'the narrow batch stacks within the form bounds');
  await evaluate(`typeChoices('待办\\n完成\\n复核'); batchControl('apply').click();`);
  assert.deepEqual(await evaluate(`return [batchOptions(), savedField().options, batchControl('').hidden];`),
    [['待办', '完成', '复核'], ['待办', '完成'], true]);
  await evaluate(`batchForm().querySelector('footer [data-action=panel-cancel]').click(); await openField(); batchControl('open').click();`);
  assert.equal(await evaluate(`return batchControl('text').value;`), '待办\n完成');
  await evaluate(`
    typeChoices('待办\\n完成\\n已复核');
    batchControl('apply').click();
    batchForm().requestSubmit();
  `);
  const saved = await evaluate(`return savedField();`);
  assert.deepEqual(saved.options, ['待办', '完成', '已复核']);
  assert.deepEqual(saved.optionColors, [{ value: '待办', color: '#d9efea' }]);
  assert.equal(saved.defaultValue, '待办');
  assert.deepEqual(await evaluate(`
    await openField(); batchControl('open').click();
    typeChoices('随类型变化丢弃的草稿');
    batchForm().querySelector('[data-field-type-toggle]').click();
    batchForm().querySelector('[data-choose-type=multiSelect]').click();
    const closedForType = batchControl('').hidden && !batchControl('text').value;
    batchControl('open').click();
    const multiCount = batchControl('count').textContent;
    typeChoices('随来源变化丢弃的草稿');
    batchForm().elements.choiceReferenceEnabled.click();
    return [closedForType, multiCount, batchControl('').hidden, batchOptions(), savedField().type];
  `), [true, '每个多选项字段最多创建 1000 个选项，已有 3 个选项', true, ['待办', '完成', '已复核'], 'select']);
});
