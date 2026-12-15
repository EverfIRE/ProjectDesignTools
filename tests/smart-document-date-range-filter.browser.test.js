import assert from 'node:assert/strict';
import test from 'node:test';
import { connectCDP, launchChromium } from '../server/render-cdp.js';
import { hostSmartDocument } from './helpers/smart-document-fixture.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;

test('absolute date ranges preserve inclusive endpoints and temporary reader choices', { skip: !executable, timeout: 60_000 }, async t => {
  const host = await hostSmartDocument();
  let browser, cdp;
  t.after(async () => { cdp?.close(); await browser?.dispose(); await host.close(); });
  browser = await launchChromium({ executable });
  cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  async function run(body) {
    const reply = await cdp.send('Runtime.evaluate', { expression: '(async () => {' + body + '})()', awaitPromise: true, returnByValue: true }, sessionId);
    if (reply.exceptionDetails) throw Error(reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text);
    return reply.result.value;
  }
  async function waitFor(expression) {
    for (let i = 0; i < 150; i++) {
      if (await run('return Boolean(' + expression + ')')) return;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.fail('Timed out waiting for ' + expression);
  }

  await cdp.send('Page.navigate', { url: host.url }, sessionId);
  await waitFor('window.ready');
  await run(`
    window.q = (selector, root = document) => root?.querySelector(selector) ?? null;
    window.panel = () => q('.sd-editor [data-panel-form]');
    window.change = (control, value) => {
      control.value = value;
      control.dispatchEvent(new Event('input', { bubbles: true }));
      control.dispatchEvent(new Event('change', { bubbles: true }));
    };
    window.rows = scope => [...document.querySelectorAll(scope + ' tbody [data-record-row]')].map(row => row.dataset.recordRow);
    window.startBound = root => q('[data-smart-date-range-min]', root);
    window.endBound = root => q('[data-smart-date-range-max]', root);
    sample.tables[0].fields.find(field => field.id === 'end').dateFormat = { pattern:'YYYY-MM-DD', showWeekday:false, showTime:true };
    sample.tables[0].records = [
      { id:'previous', values:{ title:'前一天最后一秒', start:'2026-11-01T23:59:59' } },
      { id:'first', values:{ title:'第一天凌晨', start:'2026-11-02' } },
      { id:'last', values:{ title:'末日最后一秒', start:'2026-11-03T23:59:59' } },
      { id:'next', values:{ title:'次日凌晨', start:'2026-11-04' } },
      { id:'blank', values:{ title:'空白日期' } },
    ];
    await reopen();
    q('.sd-editor [data-action=filters]').click();
  `);
  await waitFor('panel()');
  await run("q('[data-action=add-rule]', panel()).click()");
  assert.equal(await run("return Boolean(q('[name=operator] option[value=between]', panel()))"), false);
  await run("change(q('[name=fieldId]', panel()), 'start')");
  assert.equal(await run("return Boolean(q('[name=operator] option[value=between]', panel()))"), true);
  await run("change(q('[name=operator]', panel()), 'between')");
  assert.deepEqual(await run(`
    return [startBound(panel())?.type, endBound(panel())?.type, Boolean(q('[data-smart-relative-date]', panel()))];
  `), ['date', 'date', false]);
  await run(`
    change(q('[name=operator]', panel()), 'eq');
    change(q('[name=value]', panel()), '2026-11-02');
    change(q('[name=operator]', panel()), 'between');
    change(q('[name=fieldId]', panel()), 'title');
  `);
  assert.deepEqual(await run(`
    return [q('[name=operator]', panel()).value, q('[name=value]', panel()).value, q('[name=value]', panel()).hidden, Boolean(startBound(panel()))];
  `), ['eq', '2026-11-02', false, false]);
  await run("change(q('[name=fieldId]', panel()), 'start'); change(q('[name=operator]', panel()), 'between')");
  assert.deepEqual(await run(`
    const form = panel(), field = q('[name=fieldId]', form);
    change(startBound(form), '2026-11-02');
    change(endBound(form), '2026-11-03');
    field.focus();
    change(field, 'end');
    return [startBound(form).type, startBound(form).value, endBound(form).type, endBound(form).value, document.activeElement === field];
  `), ['datetime-local', '2026-11-02T00:00', 'datetime-local', '2026-11-03T23:59:59', true]);
  assert.deepEqual(await run(`
    const form = panel(), field = q('[name=fieldId]', form), upper = endBound(form);
    upper.focus();
    change(upper, '2026-11-03T20:30:45');
    const keptInput = endBound(form) === upper && document.activeElement === upper && upper.value === '2026-11-03T20:30:45';
    field.focus();
    change(field, 'start');
    return [keptInput, startBound(form).type, startBound(form).value, endBound(form).type, endBound(form).value, document.activeElement === field];
  `), [true, 'date', '2026-11-02', 'date', '2026-11-03', true]);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 775, deviceScaleFactor: 1, mobile: false }, sessionId);
  assert.equal(await run(`
    const row = q('[data-rule]', panel());
    return row.scrollWidth === row.clientWidth && [startBound(panel()), endBound(panel())].every(input =>
      input.tabIndex === 0 && Boolean(input.labels?.length || input.getAttribute('aria-label')));
  `), true);

  await run("change(startBound(panel()), '2026-11-03'); change(endBound(panel()), '2026-11-02'); panel().requestSubmit()");
  await waitFor("q('[data-panel-error]', panel())?.textContent.includes('下限不能晚于上限')");
  assert.equal(await run('return Boolean(sample.tables[0].views[0].options.filters?.length)'), false);
  await run("change(startBound(panel()), '2026-11-02'); change(endBound(panel()), '2026-11-03'); panel().requestSubmit()");
  await waitFor('!panel()');
  assert.deepEqual(await run("return rows('.sd-editor')"), ['first', 'last']);
  assert.equal(await run('return await editor.save()'), true);
  const saved = [{ fieldId: 'start', operator: 'between', value: { min: '2026-11-02', max: '2026-11-03' } }];
  assert.deepEqual(await run('return sample.tables[0].views[0].options.filters'), saved);

  await run("await reopen(false); q('.sd-editor [data-action=filters]').click()");
  await waitFor('panel()');
  assert.deepEqual(await run('return [startBound(panel()).value, endBound(panel()).value]'), ['2026-11-02', '2026-11-03']);
  await run("q('[data-action=panel-cancel]', panel()).click(); showReader(); q('#reader [data-reader-filter]').click()");
  assert.deepEqual(await run(`
    const form = q('#reader [data-reader-options]'), field = q('[data-reader-field]', form);
    field.focus();
    change(field, 'end');
    const timed = [startBound(form).type, endBound(form).value, document.activeElement === field];
    change(field, 'start');
    return [timed, startBound(form).type, endBound(form).value, document.activeElement === field];
  `), [['datetime-local', '2026-11-03T23:59:59', true], 'date', '2026-11-03', true]);
  await run("const form = q('#reader [data-reader-options]'); change(endBound(form), '2026-11-01'); form.requestSubmit()");
  assert.equal(await run("return q('#reader [data-reader-status]').textContent.includes('下限不能晚于上限')"), true);
  assert.deepEqual(await run("return rows('#reader')"), ['first', 'last']);
  await run("const form = q('#reader [data-reader-options]'); change(endBound(form), '2026-11-02'); form.requestSubmit()");
  assert.deepEqual(await run("return rows('#reader')"), ['first']);
  assert.deepEqual(await run('return sample.tables[0].views[0].options.filters'), saved);

  await run(`
    sample.tables[0].fields.find(field => field.id === 'start').dateFormat = { pattern:'YYYY-MM-DD', showWeekday:false, showTime:true };
    sample.tables[0].views[0].options.filters[0].value.min = '2026-11-03T22:30:15';
    await reopen();
    q('.sd-editor [data-action=filters]').click();
  `);
  await waitFor('panel()');
  assert.deepEqual(await run('return [startBound(panel()).type, startBound(panel()).value, endBound(panel()).type, endBound(panel()).value]'),
    ['datetime-local', '2026-11-03T22:30:15', 'date', '2026-11-03']);
  await run('panel().requestSubmit()');
  await waitFor('!panel()');
  assert.deepEqual(await run("return rows('.sd-editor')"), ['last']);
  assert.equal(await run('return await editor.save()'), true);
  assert.deepEqual(await run('return sample.tables[0].views[0].options.filters[0].value'), { min:'2026-11-03T22:30:15', max:'2026-11-03' });

  await run("q('.sd-editor [data-action=conditionalFormats]').click()");
  await waitFor('panel()');
  await run("q('[data-action=add-rule]', panel()).click(); change(q('[name=fieldId]', panel()), 'start')");
  assert.equal(await run("return Boolean(q('[name=operator] option[value=between]', panel()))"), false);
});
