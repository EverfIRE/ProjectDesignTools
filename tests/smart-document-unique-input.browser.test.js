import test from 'node:test';
import assert from 'node:assert/strict';
import { launchChromium, connectCDP } from '../server/render-cdp.js';
import { hostSmartDocument } from './helpers/smart-document-fixture.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;
const browserOptions = { skip: !executable, timeout: 60000 };

async function setup(t) {
  const host = await hostSmartDocument();
  let browser, cdp;
  t.after(async () => { cdp?.close(); await browser?.dispose(); await host.close(); });
  browser = await launchChromium({ executable });
  cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params) => cdp.send(method, params, sessionId);
  async function evaluate(code) {
    const result = await send('Runtime.evaluate', {
      expression: `(async () => {${code}})()`, awaitPromise: true, returnByValue: true,
    });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  }
  async function waitFor(expression) {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await evaluate(`return Boolean(${expression})`)) return;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.fail(`Timed out waiting for ${expression}`);
  }
  await send('Page.navigate', { url: host.url });
  await waitFor('window.ready');
  await evaluate(`
    const table = sample.tables[0];
    table.fields[0].unique = true;
    table.fields.push({ id: 'code', title: '编号文本', type: 'text', unique: true },
      { id: 'note', title: '备注', type: 'longText', unique: true });
    table.records[1].values.code = '001';
    table.records[0].values.note = '甲';
    table.records[1].values.note = '乙';
    await reopen();
    window.cell = (record, field) => document.querySelector('[data-cell-record="' + record + '"][data-cell-field="' + field + '"]');
    window.stage = (record, field, text) => {
      const input = cell(record, field);
      input.value = text;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    window.savedValue = (record, field) => editor.getDocument().tables[0].records.find(item => item.id === record).values[field];
    window.gridStatus = () => document.querySelector('[data-smart-status]').textContent;
  `);
  return { evaluate, send, waitFor };
}

test('Enter clears only the duplicate text draft and restores the existing committed value', browserOptions, async t => {
  const { evaluate, send } = await setup(t);
  await evaluate(`stage('a', 'amount', '7'); cell('a', 'title').focus(); cell('a', 'title').select();`);
  await send('Input.insertText', { text: '第二条' });
  assert.equal(await evaluate(`return cell('a', 'title').value`), '第二条');
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  assert.deepEqual(await evaluate(`return [cell('a', 'title').value, savedValue('a', 'title'), cell('a', 'amount').value, savedValue('a', 'amount'), persisted.length]`),
    ['第一条', '第一条', '7', 2, 0]);
  assert.match(await evaluate('return gridStatus()'), /任务不能重复/);
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.deepEqual(await evaluate(`return [savedValue('a', 'title'), savedValue('a', 'amount')]`), ['第一条', 7]);
});

test('native input confirmation clears duplicate text in an empty grid cell and keeps a valid replacement', browserOptions, async t => {
  const { evaluate, send } = await setup(t);
  await evaluate(`cell('a', 'code').focus()`);
  await send('Input.insertText', { text: '001' });
  await evaluate(`cell('a', 'code').blur()`);
  assert.deepEqual(await evaluate(`return [cell('a', 'code').value, savedValue('a', 'code'), editor.isDirty()]`), ['', null, false]);
  assert.match(await evaluate('return gridStatus()'), /编号文本不能重复/);
  await evaluate(`cell('a', 'code').focus()`);
  await send('Input.insertText', { text: '000000000000000000002' });
  await evaluate(`cell('a', 'code').blur()`);
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.equal(await evaluate(`return savedValue('a', 'code')`), '000000000000000000002');
});

test('batch flush, multi-cell paste and unique long-text fields retain their strict duplicate errors', browserOptions, async t => {
  const { evaluate, waitFor } = await setup(t);
  const error = await evaluate(`
    stage('a', 'title', '第二条');
    stage('a', 'amount', '8');
    try { await editor.flush(); } catch (error) { return error.message; }
  `);
  assert.match(error, /任务不能重复/);
  assert.deepEqual(await evaluate(`return [savedValue('a', 'title'), savedValue('a', 'amount'), cell('a', 'title').value, cell('a', 'amount').value]`),
    ['第一条', 2, '第二条', '8']);

  await evaluate(`
    await reopen();
    stage('a', 'note', '乙');
    cell('a', 'note').dispatchEvent(new Event('change', { bubbles: true }));
  `);
  assert.equal(await evaluate(`return cell('a', 'note').value`), '乙');
  assert.equal(await evaluate('return await editor.save()'), false);
  assert.match(await evaluate('return gridStatus()'), /备注不能重复/);

  await evaluate(`
    await reopen();
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', '第二条\t完成');
    cell('a', 'title').dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  `);
  await waitFor(`document.querySelector('[data-panel-error]') || document.querySelector('.sd-panel textarea')`);
  assert.equal(await evaluate(`return document.querySelector('.sd-panel textarea')?.value`), '第二条\t完成');
  assert.deepEqual(await evaluate(`return [savedValue('a', 'title'), savedValue('a', 'status'), persisted.length]`), ['第一条', '待办', 0]);
});
