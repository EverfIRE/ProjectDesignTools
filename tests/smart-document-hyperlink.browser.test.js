import test from 'node:test';
import assert from 'node:assert/strict';
import { launchChromium, connectCDP } from '../server/render-cdp.js';
import { hostSmartDocument } from './helpers/smart-document-fixture.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;
test('hyperlink pencil confirms address and label in the grid and form, and reader links are read-only', { skip: !executable, timeout: 60000 }, async t => {
  const host = await hostSmartDocument();
  let browser, cdp;
  t.after(async () => { cdp?.close(); await browser?.dispose(); await host.close(); });
  browser = await launchChromium({ executable });
  cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params) => cdp.send(method, params, sessionId);
  const evaluate = async body => {
    const result = await send('Runtime.evaluate', { expression: `(async()=>{${body}})()`, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  await send('Page.navigate', { url: host.url });
  for (let tries = 0; tries < 100 && !await evaluate('return window.ready'); tries++) await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(await evaluate('return window.ready'), true);
  await evaluate(`
    const table = sample.tables[0];
    table.fields.splice(1, 0, { id: 'website', title: '网站', type: 'url', defaultValue: 'https://sample.example/default' });
    table.records[0].values.website = 'https://sample.example/first';
    window.find = selector => document.querySelector(selector);
    window.click = selector => find(selector).click();
    window.set = (selector, value) => { const input = find(selector); input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); };
    window.row = () => find('[data-record-row=a] [data-smart-hyperlink]');
    await reopen();
  `);
  assert.equal(await evaluate('return row()?.querySelector("a")?.textContent'), 'https://sample.example/first');
  await evaluate(`row().querySelector('[data-hyperlink-edit]').click();
    set('[data-hyperlink-address]', 'javascript:alert(1)'); click('[data-hyperlink-apply]');`);
  assert.match(await evaluate("return find('[data-hyperlink-error]').textContent"), /http/);
  await evaluate(`click('[data-hyperlink-cancel]'); row().querySelector('[data-hyperlink-edit]').click();
    set('[data-hyperlink-label]', '第一份资料'); click('[data-hyperlink-apply]');`);
  assert.equal(await evaluate('return row().querySelector("a").textContent'), '第一份资料');
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.deepEqual(await evaluate('return persisted.at(-1).tables[0].records[0].values.website'), { address: 'https://sample.example/first', label: '第一份资料' });

  await evaluate("click('[data-action=field-edit][data-field-id=website]')");
  for (let tries = 0; tries < 100 && !await evaluate("return !!find('[name=urlStyle]')"); tries++) await new Promise(resolve => setTimeout(resolve, 15));
  const displayStyles = await evaluate(`return [...find('[name=urlStyle]').options].map(option => option.textContent.trim());`);
  await evaluate(`set('[name=urlStyle]', 'button'); set('[name=urlButtonText]', '查看资料');
    find('[data-panel-form]').requestSubmit();`);
  for (let tries = 0; tries < 100 && !await evaluate("return !find('[data-panel-form]')"); tries++) await new Promise(resolve => setTimeout(resolve, 15));
  assert.equal(await evaluate('return row().querySelector("a").textContent'), '查看资料');
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 });
  await evaluate('document.activeElement.blur()');
  await evaluate(`window.editLink = () => row().querySelector('[data-hyperlink-edit]');
    window.editOpacity = () => getComputedStyle(editLink()).opacity;`);
  assert.equal(await evaluate('return editOpacity()'), '0', 'a populated button cell rests with only the link button visible');
  assert.deepEqual(displayStyles, ['以超链接形式显示', '以按钮形式显示']);
  assert.equal(await evaluate(`return getComputedStyle(find('[data-record-row=b] [data-hyperlink-edit]')).opacity;`), '1', 'an empty button cell retains its edit affordance');

  const editPoint = await evaluate(`const rect = editLink().getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };`);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...editPoint });
  assert.equal(await evaluate('return editOpacity()'), '1');
  for (const type of ['mousePressed', 'mouseReleased']) {
    await send('Input.dispatchMouseEvent', { type, ...editPoint, button: 'left', clickCount: 1 });
  }
  assert.equal(await evaluate(`return !!find('.sd-hyperlink-dialog[open]');`), true);
  await evaluate(`click('[data-hyperlink-cancel]'); row().querySelector('a').focus();`);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 });
  for (const type of ['keyDown', 'keyUp']) {
    await send('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
  }
  assert.equal(await evaluate('return document.activeElement === editLink() && editOpacity() === "1";'), true);
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  assert.equal(await evaluate(`return !!find('.sd-hyperlink-dialog[open]');`), true);
  await evaluate(`click('[data-hyperlink-cancel]')`);

  await evaluate("click('[data-record-row=a] [data-action=record-menu]')");
  await evaluate("click('[data-panel-form] [data-action=record-detail]')");
  for (let tries = 0; tries < 100 && !await evaluate("return !!find('.sd-record-detail [data-hyperlink-edit]')"); tries++) await new Promise(resolve => setTimeout(resolve, 15));
  await evaluate(`click('.sd-record-detail [data-hyperlink-edit]');
    set('[data-hyperlink-label]', '未确认的修改'); editor.setEditable(false);`);
  assert.deepEqual(await evaluate(`return [
    !!find('.sd-hyperlink-dialog'), !!find('.sd-record-detail [data-hyperlink-edit]'),
    find('.sd-record-detail [data-smart-hyperlink] a')?.textContent,
    editor.getDocument().tables[0].records[0].values.website.label,
  ];`), [false, false, '查看资料', '第一份资料']);
  await evaluate("editor.setEditable(true); click('[data-action=detail-close]')");

  await evaluate(`window.createdDownloads = [];
    const createURL = URL.createObjectURL.bind(URL);
    URL.createObjectURL = blob => { createdDownloads.push(blob); return createURL(blob); };
    click('[data-action=export]'); click('[data-action=export-csv]');`);
  const csv = await evaluate("return await createdDownloads.at(-1).text()");
  assert.match(csv, /"第一条","https:\/\/sample\.example\/first",/);
  assert.doesNotMatch(csv, /第一份资料|\[object Object\]/);
  await evaluate(`click('[data-action=panel-cancel]');
    navigator.clipboard.writeText = async content => { window.copiedRow = content; };
    click('[data-record-row=a] [data-action=record-menu]'); click('[data-action=record-copy]');`);
  assert.match(await evaluate('return copiedRow'), /^第一条\thttps:\/\/sample\.example\/first\t/);

  await evaluate("click('[data-select-view=form]')");
  for (let tries = 0; tries < 100 && !await evaluate("return !!find('[data-record-form]')"); tries++) await new Promise(resolve => setTimeout(resolve, 15));
  const destination = new URL('/?opened-hyperlink', host.url).href;
  await evaluate(`set('[data-form-field=title]', '表单记录'); click('[data-record-form] [data-hyperlink-edit]');
    set('[data-hyperlink-address]', ${JSON.stringify(destination)}); set('[data-hyperlink-label]', '表单链接');
    click('[data-hyperlink-apply]'); find('[data-record-form]').requestSubmit();`);
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.deepEqual(await evaluate("return persisted.at(-1).tables[0].records.find(r => r.values.title === '表单记录')?.values.website"),
    { address: destination, label: '表单链接' });
  await evaluate(`showReader(); click('#reader [data-record-row=a] [data-action=record-detail]');`);
  assert.deepEqual(await evaluate(`const link = find('#reader [data-record-row=a] [data-smart-hyperlink] a');
    return [link.textContent, link.href, link.target, !!find('#reader [data-hyperlink-edit]')];`),
    ['查看资料', 'https://sample.example/first', '_blank', false]);
  assert.equal(await evaluate("return find('#reader [data-reader-detail] [data-smart-hyperlink] a')?.textContent"), '查看资料');
  const openedInNewTab = async () => (await cdp.send('Target.getTargets')).targetInfos
    .some(target => target.targetId !== targetId && target.url === destination);
  assert.equal(await openedInNewTab(), false);
  const point = await evaluate(`const link = [...document.querySelectorAll('#reader [data-smart-hyperlink] a')]
    .find(item => item.href === ${JSON.stringify(destination)});
    link.scrollIntoView({ block: 'center', inline: 'center' });
    const rect = link.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };`);
  for (const type of ['mousePressed', 'mouseReleased']) {
    await send('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
  }
  for (let tries = 0; tries < 100 && !await openedInNewTab(); tries++) await new Promise(resolve => setTimeout(resolve, 15));
  assert.equal(await openedInNewTab(), true);
});
