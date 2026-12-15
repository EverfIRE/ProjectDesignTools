import test from 'node:test';
import assert from 'node:assert/strict';
import { applySmartDocumentOperations, createSmartDocument, normalizeSmartDocument } from '../public/core/smart-document.js';
import { connectCDP, launchChromium } from '../server/render-cdp.js';
import { hostSmartDocument } from './helpers/smart-document-fixture.js';

test('rest-day marking is a date picker setting and preserves all stored precision', () => {
  const document = createSmartDocument();
  const table = document.tables[0];
  const field = table.fields.find(item => item.type === 'date');
  const base = { pattern: 'YYYY/MM/DD', showWeekday: false, showTime: false };
  table.records = [{ id: 'old', values: { [field.id]: '2026-09-03T14:25:41' } }];
  const changeFormat = markRestDays => [{ type: 'field:update', tableId: table.id, fieldId: field.id, patch: { dateFormat: { ...base, markRestDays } } }];
  const updated = applySmartDocumentOperations(document, changeFormat(true));
  assert.equal(normalizeSmartDocument(updated).tables[0].fields.find(item => item.id === field.id).dateFormat.markRestDays, true);
  assert.equal(updated.tables[0].records[0].values[field.id], '2026-09-03T14:25:41');
  assert.throws(() => applySmartDocumentOperations(document, changeFormat('true')), /布尔值/);
});

const executable = process.env.WENSHU_TEST_BROWSER_PATH;
test('Chrome date picker marks official rest days and keeps staged choices, seconds, defaults and keyboard edits distinct', { skip: !executable, timeout: 60000 }, async t => {
  const host = await hostSmartDocument();
  let browser, cdp;
  t.after(async () => { cdp?.close(); await browser?.dispose(); await host.close(); });
  browser = await launchChromium({ executable });
  cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (command, args = {}) => cdp.send(command, args, sessionId);
  async function run(code) {
    const result = await send('Runtime.evaluate', { expression: `(async () => {${code}})()`, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  }
  async function waitFor(code) {
    for (let tries = 0; tries < 150; tries++) {
      if (await run(`return Boolean(${code})`)) return;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.fail(`Timed out waiting for ${code}`);
  }
  async function clickGridDate(record = 'a') {
    const { x, y } = await run(`const input = dateInput(${JSON.stringify(record)});
      input.scrollIntoView({block:'nearest',inline:'nearest'});
      const rect = input.getBoundingClientRect();
      return {x: rect.left + Math.min(20, rect.width / 2), y: rect.top + rect.height / 2};`);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  }

  await send('Page.navigate', { url: host.url });
  await waitFor('window.ready');
  await run(`
    window.q = (selector, scope = document) => scope.querySelector(selector);
    window.panel = () => q('[data-panel-form]');
    const table = sample.tables[0];
    table.fields.find(field => field.id === 'start').dateFormat = { pattern: 'YYYY/MM/DD', showWeekday: false, showTime: true };
    table.records[0].values.start = '2026-09-03T14:25:41';
    table.records[1].values.start = '2026-09-04';
    await reopen();
    window.editDateField = () => q('thead [data-action=field-edit][data-field-id=start]').click();
    editDateField();
  `);
  await waitFor('panel()');
  assert.equal(await run(`return panel().elements.dateMarkRestDays?.closest('label').textContent.trim()`), '面板标记休息日');
  await run(`panel().elements.dateMarkRestDays.click(); panel().requestSubmit();`);
  await waitFor('!panel()');
  assert.equal(await run('return await editor.save()'), true);
  assert.equal(await run(`return sample.tables[0].fields.find(field => field.id === 'start').dateFormat.markRestDays`), true);

  await run(`
    window.dateInput = (record = 'a') => q('[data-record-row='+record+'] [data-cell-field=start]');
    window.openDate = (input = dateInput()) => q('[data-date-picker-open]', input.closest('[data-smart-date]')).click();
    window.picker = () => q('[data-date-picker]');
    window.pick = (selector) => q(selector, picker()).click();
    window.day = (value) => q('[data-date-day="'+value+'"]', picker());
  `);
  await clickGridDate();
  assert.equal(await run('return Boolean(picker())'), true, 'clicking the date in the grid opens the calendar');
  assert.deepEqual(await run(`
    return [q('[data-date-picker-month]', picker()).textContent,
      day('2026-09-25').dataset.restDay, day('2026-09-05').dataset.restDay,
      day('2026-09-20').dataset.restDay ?? null, day('2026-09-03').getAttribute('aria-pressed')];
  `), ['2026年9月', 'holiday', 'weekend', null, 'true']);
  await run(`pick('[data-date-shift="12"]')`);
  assert.deepEqual(await run(`return [day('2027-09-15').dataset.restDay, day('2027-09-26').dataset.restDay ?? null]`), ['holiday', null]);
  await run(`pick('[data-date-shift="-12"]')`);
  await run(`pick('[data-date-shift="1"]'); pick('[data-date-shift="-12"]')`);
  assert.equal(await run(`return q('[data-date-picker-month]', picker()).textContent`), '2025年10月');
  assert.deepEqual(await run(`return [q('[data-date-rest-scope]', picker()).hidden,
    day('2025-10-01').dataset.restDay, day('2025-10-11').dataset.restDay ?? null]`), [true, 'holiday', null]);
  await run(`pick('[data-date-shift="-12"]')`);
  assert.equal(await run(`return q('[data-date-rest-scope]', picker()).textContent`), '该年份未内置法定节假日');
  await run(`pick('[data-date-picker-cancel]'); openDate();
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {key:'ArrowRight', bubbles:true, cancelable:true}));`);
  assert.equal(await run(`return document.activeElement.dataset.dateDay`), '2026-09-04');
  await run(`day('2026-09-06').click(); pick('[data-date-picker-cancel]')`);
  assert.equal(await run('return editor.isDirty()'), false);

  await run(`openDate(); day('2026-09-06').click(); pick('[data-date-picker-apply]')`);
  assert.equal(await run('return await editor.save()'), true);
  assert.equal(await run(`return sample.tables[0].records[0].values.start`), '2026-09-06T14:25:41');
  await run(`openDate(); pick('[data-time-picker-part=hour] [data-time-picker-option="19"]'); pick('[data-date-picker-apply]')`);
  assert.equal(await run('return await editor.save()'), true);
  assert.equal(await run(`return sample.tables[0].records[0].values.start`), '2026-09-06T19:25:00');
  await run(`openDate(dateInput('b')); day('2026-09-07').click(); pick('[data-date-picker-apply]')`);
  assert.equal(await run('return await editor.save()'), true);
  assert.equal(await run(`return sample.tables[0].records[1].values.start`), '2026-09-07');

  await run(`editDateField()`);
  await waitFor('panel()');
  await run(`panel().elements.dateTime.click(); panel().requestSubmit()`);
  await waitFor('!panel()');
  await run(`openDate(); day('2026-09-08').click(); pick('[data-date-picker-apply]')`);
  assert.equal(await run('return await editor.save()'), true);
  assert.equal(await run(`return sample.tables[0].records[0].values.start`), '2026-09-08T19:25:00');

  await run(`openDate(); pick('[data-date-picker-clear]'); pick('[data-date-picker-cancel]')`);
  assert.equal(await run('return editor.isDirty()'), false);
  await run(`openDate(); pick('[data-date-picker-clear]'); pick('[data-date-picker-apply]')`);
  assert.equal(await run('return await editor.save()'), true);
  assert.equal(await run(`return sample.tables[0].records[0].values.start`), null);

  await run(`editDateField()`);
  await waitFor('panel()');
  await run(`panel().elements.dateTime.click(); panel().requestSubmit()`);
  await waitFor('!panel()');
  assert.equal(await run('return await editor.save()'), true);
  await send('Emulation.setTimezoneOverride', { timezoneId: 'America/Los_Angeles' });
  await run(`window.realDate = Date; window.Date = new Proxy(Date, {
    construct(target, args, newTarget) {
      return Reflect.construct(target, args.length ? args : ['2026-09-30T16:02:03Z'], newTarget);
    },
  });`);
  await clickGridDate();
  assert.equal(await run('return Boolean(picker())'), true, 'clicking a blank date cell opens the calendar');
  assert.equal(await run(`return q('[data-date-picker-now]',picker()).textContent`), '选择此刻');
  await run(`pick('[data-date-picker-now]')`);
  assert.deepEqual(await run(`return [day('2026-10-01').getAttribute('aria-pressed'),
    q('[data-date-clock]',picker()).textContent, dateInput().value]`), ['true', '00:02', '']);
  await run(`pick('[data-date-picker-cancel]')`);
  assert.equal(await run(`return !editor.isDirty() && document.activeElement === dateInput()`), true);
  await clickGridDate();
  assert.equal(await run(`return !picker() && document.activeElement === dateInput()`), true, 'the focused input accepts manual edits');
  await run(`openDate(); pick('[data-date-picker-now]'); pick('[data-date-picker-apply]'); window.Date = window.realDate;`);
  assert.equal(await run('return await editor.save()'), true);
  assert.equal(await run(`return sample.tables[0].records[0].values.start`), '2026-10-01T00:02:03');

  await run(`editDateField()`);
  await waitFor('panel()');
  await run(`
    panel().elements.dateTime.click();
    const mode = panel().elements.dateDefaultMode;
    mode.value = 'specified'; mode.dispatchEvent(new Event('input', {bubbles:true}));
    openDate(panel().elements.defaultValue);
    const selected = q('[data-date-day]:not([data-other-month])', picker());
    window.preset = selected.dataset.dateDay; selected.click(); pick('[data-date-picker-apply]');
    panel().requestSubmit();
  `);
  await waitFor('!panel()');
  assert.equal(await run('return await editor.save()'), true);
  assert.equal(await run(`return sample.tables[0].fields.find(field => field.id === 'start').defaultValue === preset`), true);

  await run(`editDateField()`);
  await waitFor('panel()');
  await run(`
    const mode = panel().elements.dateDefaultMode;
    mode.value = 'recordCreated'; mode.dispatchEvent(new Event('input', {bubbles:true}));
    panel().requestSubmit();
  `);
  await waitFor('!panel()');
  assert.equal(await run('return await editor.save()'), true);
  await run(`q('[data-select-view=form]').click()`);
  await waitFor(`q('[data-form-field=start]')?.hasAttribute('data-form-use-record-date')`);
  await run(`openDate(q('[data-form-field=start]')); pick('[data-date-picker-clear]'); pick('[data-date-picker-apply]')`);
  assert.equal(await run(`return q('[data-form-field=start]').hasAttribute('data-form-use-record-date')`), false);
  await run(`q('[data-form-field=title]').value = '手动清除创建日期'; q('[data-record-form]').requestSubmit()`);
  await waitFor(`q('[data-form-field=title]').value === ''`);
  assert.equal(await run('return await editor.save()'), true);
  assert.equal(await run(`return sample.tables[0].records.at(-1).values.start`), null);
  await run(`q('[data-select-view=grid]').click()`);
  await waitFor(`dateInput('b')`);

  await run(`document.head.append(Object.assign(document.createElement('meta'), { name:'viewport', content:'width=device-width, initial-scale=1' }))`);
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 640, deviceScaleFactor: 1, mobile: true });
  await run(`const input = dateInput('b'); input.scrollIntoView({block:'nearest',inline:'nearest'}); input.focus();
    input.dispatchEvent(new KeyboardEvent('keydown', {key:'ArrowDown',altKey:true,bubbles:true,cancelable:true}));`);
  assert.equal(await run(`const rect = picker().getBoundingClientRect(); return innerWidth === 390 && rect.width > 0 && rect.left >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight`), true);
  await run(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true, cancelable:true}));`);
  assert.equal(await run(`return picker() === null && document.activeElement.hasAttribute('data-date-picker-open')`), true);
});
