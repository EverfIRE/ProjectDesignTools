import test from 'node:test';
import assert from 'node:assert/strict';
import { launchChromium, connectCDP } from '../server/render-cdp.js';
import { hostSmartDocument } from './helpers/smart-document-fixture.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;
test('editable chips keep compact geometry, keyboard selection, draft cancellation and read-only colors', { skip: !executable, timeout: 60000 }, async t => {
  const host = await hostSmartDocument();
  let browser, cdp;
  t.after(async () => { cdp?.close(); await browser?.dispose(); await host.close(); });
  browser = await launchChromium({ executable });
  cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params) => cdp.send(method, params, sessionId);
  const evaluate = async expression => {
    const result = await send('Runtime.evaluate', { expression: `(async()=>{${expression}})()`, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  const press = async (key, code, virtualKey) => {
    for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: virtualKey });
  };
  const click = async expression => {
    const point = await evaluate(`const element=${expression}; element.scrollIntoView({block:'nearest',inline:'nearest'}); const rect=element.getBoundingClientRect(); return {x:rect.left+rect.width/2,y:rect.top+rect.height/2}`);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 });
  };
  await send('Page.navigate', { url: host.url });
  for (let i = 0; i < 100 && !await evaluate('return window.ready'); i++) await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(await evaluate('return window.ready'), true);
  await evaluate(`const table = sample.tables[0];
    table.fields.splice(2, 0, {id:'tags', title:'标签', type:'multiSelect', options:['上海，北京',' 归档 ','<内部>'], required:true});
    table.fields.find(field => field.id === 'status').allowAddOptions = true;
    table.records.forEach(record => record.values.tags = ['上海，北京']);
    table.views[0].options.rowHeight = 'compact';
    await reopen();
    window.cell = field => document.querySelector('[data-cell-record=a][data-cell-field='+field+']');
    window.paint = field => cell(field).parentElement.querySelector('.sd-choice-paint');
    window.pick = () => document.querySelector('.sd-choice-picker');
  `);
  assert.equal(await evaluate("return !!paint('tags')"), true, 'editable multi-select has a painted cell');
  assert.equal(await evaluate("return paint('tags').textContent"), '上海，北京');
  assert.ok(await evaluate("return cell('tags').closest('tr').getBoundingClientRect().height <= 35"), 'multi-select fits compact row');
  const color = await evaluate("return getComputedStyle(paint('tags').firstElementChild).backgroundColor");
  await evaluate("cell('status').focus()");
  await press('End', 'End', 35);
  assert.equal(await evaluate("return paint('status').textContent"), '完成', 'native single-select keyboard updates visible chip');
  assert.notEqual(await evaluate("return getComputedStyle(paint('status').firstElementChild).backgroundColor"), color);
  await click("cell('status')");
  assert.equal(await evaluate("return pick().querySelector('[data-choice-search]').placeholder"), '查找或添加选项');
  await press('Escape', 'Escape', 27);

  await evaluate("cell('tags').focus()");
  await press('Enter', 'Enter', 13);
  assert.equal(await evaluate("return cell('tags').getAttribute('aria-expanded')"), 'true');
  assert.equal(await evaluate("return getComputedStyle(pick()).visibility"), 'visible');
  assert.equal(await evaluate("return pick().querySelector('[data-choice-search]').placeholder"), '查找选项');
  assert.deepEqual(await evaluate("return [...pick().querySelectorAll('.sd-choice-list input')].map(input => getComputedStyle(input).opacity)"), ['0','0','0']);
  assert.equal(await evaluate("return getComputedStyle(pick().querySelector('.sd-choice-list label:first-child'), '::after').visibility"), 'visible');
  assert.equal(await evaluate("return getComputedStyle(pick().querySelector('.sd-choice-list label:nth-child(2)'), '::after').visibility"), 'hidden');
  await press('ArrowDown', 'ArrowDown', 40);
  await press(' ', 'Space', 32);
  await press('Escape', 'Escape', 27);
  assert.equal(await evaluate("return document.activeElement === cell('tags') && !pick()"), true);
  assert.equal(await evaluate("return paint('tags').textContent"), '上海，北京', 'Escape restores pre-open draft');

  await click("cell('tags')");
  await click("pick().querySelectorAll('label')[1]");
  assert.equal(await evaluate('return !!pick()'), true, 'clicking an option label keeps the picker open');
  await click("pick().querySelector('[data-choice-apply]')");
  assert.deepEqual(await evaluate("return [...paint('tags').children].map(tag=>tag.textContent)"), ['上海，北京',' 归档 ']);
  await evaluate("cell('tags').click(); pick().querySelectorAll('.sd-choice-list input')[0].click()");
  await press('Escape', 'Escape', 27);
  await evaluate('editor.setEditable(false)');
  assert.equal(await evaluate("return document.querySelectorAll('.sd-choice-control,.sd-choice-picker').length"), 0);
  assert.equal(await evaluate("return document.querySelector('[data-record-row=a]').textContent.includes(' 归档 ')"), true);
  await evaluate('editor.setEditable(true)');
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.deepEqual(await evaluate('return persisted[0].tables[0].records[0].values.tags'), ['上海，北京',' 归档 ']);

  await evaluate("cell('tags').click(); pick().querySelectorAll('.sd-choice-list input')[2].click(); editor.setEditable(false); editor.setEditable(true)");
  assert.deepEqual(await evaluate("return [...paint('tags').children].map(tag=>tag.textContent)"), ['上海，北京',' 归档 ','<内部>'], 'permission revocation preserves the open picker draft');
  await evaluate("cell('tags').click(); pick().querySelectorAll('.sd-choice-list input')[1].click()");
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.deepEqual(await evaluate('return persisted.at(-1).tables[0].records[0].values.tags'), ['上海，北京','<内部>'], 'host saves selections from an open picker');

  await evaluate("cell('tags').click(); pick().querySelectorAll('input:checked').forEach(input=>input.click()); pick().querySelector('[data-choice-apply]').click()");
  assert.equal(await evaluate('return await editor.save()'), false, 'required validation retains the empty draft');
  assert.equal(await evaluate("return paint('tags').textContent"), '');
  await evaluate('showReader()');
  assert.equal(await evaluate("return getComputedStyle(document.querySelector('#reader [data-record-row=a] .sd-option-0')).backgroundColor"), color);
});
