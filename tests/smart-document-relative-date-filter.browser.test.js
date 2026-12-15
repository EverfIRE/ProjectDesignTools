import assert from 'node:assert/strict';
import test from 'node:test';
import { connectCDP, launchChromium } from '../server/render-cdp.js';
import { hostSmartDocument } from './helpers/smart-document-fixture.js';
import { convertWpsDbsheetSnapshot } from '../public/core/wps-dbsheet-import.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;

async function openFixture(t) {
  const host = await hostSmartDocument();
  let browser, cdp;
  t.after(async () => { cdp?.close(); await browser?.dispose(); await host.close(); });
  browser = await launchChromium({ executable });
  cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  async function run(body) {
    const result = await cdp.send('Runtime.evaluate', { expression: `(async () => {${body}})()`, awaitPromise: true, returnByValue: true }, sessionId);
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
  }
  async function waitFor(expression) {
    for (let i = 0; i < 150; i++) {
      if (await run(`return Boolean(${expression})`)) return;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.fail(`Timed out waiting for ${expression}`);
  }

  await cdp.send('Page.navigate', { url: host.url }, sessionId);
  await waitFor('window.ready');
  return { run, waitFor, cdp, sessionId };
}

test('an imported WPS relative date stays editable and follows the Shanghai calendar after reopening', {
  skip: !executable, timeout: 60000,
}, async t => {
  const capturedAt = '2027-01-03T16:00:00Z';
  const document = convertWpsDbsheetSnapshot({
    format:'wenshu-wps-dbsheet-snapshot', version:1, name:'计划表', capturedAt,
    schema:{ sheets:[{ id:7, name:'事项', sheet_type:'xlEtDataBaseSheet', records_count:2, primary_field_id:'title',
      fields:[{ id:'title', name:'事项', type:'MultiLineText' }, { id:'date', name:'计划日期', type:'Date' }],
      views:[{ id:'today', name:'当天', type:'Grid', records_count:1,
        filter:{ conditions:[{ field:'date', criteria:{ op:'Equals', values:[{ type:'DynamicSimple', dynamicType:'today' }] } }] } }],
    }] },
    recordsBySheet:{ 7:[{ id:'a', fields:'{"title":"第一条","date":"2027/1/4 23:00:00"}' },
      { id:'b', fields:'{"title":"第二条","date":"2027/1/5 09:00:00"}' }] },
    recordIdsByView:{ 7:{ today:['a'] } },
  });
  const { run, waitFor } = await openFixture(t);
  const rows = scope => run(`return [...document.querySelectorAll('${scope} tbody [data-record-row]')].map(row => row.dataset.recordRow);`);
  await run(`
    Date.now = () => Date.parse(${JSON.stringify(capturedAt)});
    sample = ${JSON.stringify(document)};
    await reopen(); showReader();
    document.querySelector('.sd-editor [data-action=filters]').click();
  `);
  await waitFor('document.querySelector(".sd-editor [data-smart-relative-date]")');
  assert.equal(await run('return document.querySelector(".sd-editor [data-smart-relative-date]").value'), 'today');
  assert.deepEqual(await rows('#reader'), ['a']);
  await run(`
    document.querySelector('.sd-editor [data-panel-form]').requestSubmit();
    await editor.save();
    Date.now = () => Date.parse('2027-01-04T16:00:00Z');
    await reopen(); showReader();
  `);
  assert.deepEqual(await rows('.sd-editor'), ['b']);
  assert.deepEqual(await rows('#reader'), ['b']);
  await run("document.querySelector('#reader [data-reader-filter]').click()");
  assert.equal(await run('return document.querySelector("#reader [data-smart-relative-date]").value'), 'today');
});

test('fixed date filters use a calendar for time-enabled fields and reopen in both reading surfaces', { skip: !executable, timeout: 60000 }, async t => {
  const { run, waitFor, cdp, sessionId } = await openFixture(t);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 775, deviceScaleFactor: 1, mobile: false }, sessionId);
  await run(`
    window.q = (selector, root = document) => root?.querySelector(selector) ?? null;
    window.filter = () => q('.sd-editor [data-panel-form]');
    window.select = (control, value) => { control.value = value; control.dispatchEvent(new Event('change', { bubbles: true })); };
    window.operand = () => q('[name=value]', filter());
    window.rows = scope => [...document.querySelectorAll(scope + ' tbody [data-record-row]')].map(row => row.dataset.recordRow);
    const table = sample.tables[0];
    table.fields.find(field => field.id === 'start').dateFormat = { pattern: 'YYYY/MM/DD', showWeekday: false, showTime: true, showSeconds: true };
    table.records = [
      ['first', '2024-02-08T09:01:01'], ['second', '2024-02-08T19:22:00'], ['other', '2024-02-09T09:01:00'],
    ].map(([id, start]) => ({ id, values: { title: id, start } }));
    await reopen();
    q('.sd-editor [data-action=filters]').click();
  `);
  await waitFor('filter()');
  await run(`
    q('[data-action=add-rule]', filter()).click();
    select(q('[name=fieldId]', filter()), 'start');
    select(q('[data-smart-relative-date]', filter()), 'today');
  `);
  assert.equal(await run('return operand().hidden'), true);
  await run(`select(q('[data-smart-relative-date]', filter()), '');`);
  assert.deepEqual(await run(`
    const input = operand(), row = q('[data-rule]', filter());
    return [input.type, input.hidden, input.step, row.scrollWidth === row.clientWidth, input.getBoundingClientRect().width >= 110];
  `), ['date', false, '', true, true]);
  await run(`select(operand(), '2024-02-08'); filter().requestSubmit();`);
  await waitFor('!filter()');
  assert.deepEqual(await run("return rows('.sd-editor')"), ['first', 'second']);
  assert.equal(await run('return await editor.save()'), true);
  const saved = [{ fieldId: 'start', operator: 'eq', value: '2024-02-08' }];
  assert.deepEqual(await run('return sample.tables[0].views[0].options.filters'), saved);

  await run(`await reopen(false); q('.sd-editor [data-action=filters]').click();`);
  await waitFor('filter()');
  assert.deepEqual(await run('return [operand().type, operand().value]'), ['date', '2024-02-08']);
  await run(`
    q('[data-action=panel-cancel]', filter()).click();
    showReader(); q('#reader [data-reader-filter]').click();
  `);
  assert.deepEqual(await run(`
    const input = q('#reader [data-reader-value]');
    return [input.type, input.value, input.getBoundingClientRect().width >= 110];
  `), ['date', '2024-02-08', true]);
  await run(`
    select(q('#reader [data-reader-value]'), '2024-02-09');
    q('#reader [data-reader-options]').requestSubmit();
  `);
  assert.deepEqual(await run("return rows('#reader')"), ['other']);
  assert.deepEqual(await run('return sample.tables[0].views[0].options.filters'), saved);
});

test('legacy fixed date and time conditions retain explicit seconds when switching date fields', { skip: !executable, timeout: 60000 }, async t => {
  const { run, waitFor } = await openFixture(t);
  await run(`
    window.q = selector => document.querySelector(selector);
    window.filter = () => q('.sd-editor [data-panel-form]');
    window.select = (control, value) => { control.value = value; control.dispatchEvent(new Event('change', { bubbles: true })); };
    window.rows = scope => [...document.querySelectorAll(scope + ' tbody [data-record-row]')].map(row => row.dataset.recordRow);
    const table = sample.tables[0];
    table.records[0].values.end = '2026-11-06T00:00:00';
    table.records[1].values.start = '2026-11-06T00:00:00';
    table.records[1].values.end = '2026-11-06T00:00:01';
    table.views[0].options.filters = [{ fieldId: 'start', operator: 'eq', value: '2026-11-06T00:00:00' }];
    await reopen(); q('.sd-editor [data-action=filters]').click();
  `);
  await waitFor('filter()');
  const exactControl = selector => run(`const input = ${selector}; return [input.type, input.step, input.value];`);
  const displayed = ['datetime-local', '1', '2026-11-06T00:00'];
  assert.deepEqual(await exactControl('filter().elements.value'), displayed);
  await run(`select(filter().elements.fieldId, 'end');`);
  assert.deepEqual(await exactControl('filter().elements.value'), displayed);
  await run('filter().requestSubmit()');
  await waitFor('!filter()');
  assert.deepEqual(await run(`return rows('.sd-editor')`), ['a']);
  assert.equal(await run('return await editor.save()'), true);
  const saved = [{ fieldId: 'end', operator: 'eq', value: '2026-11-06T00:00:00' }];
  assert.deepEqual(await run('return sample.tables[0].views[0].options.filters'), saved);
  await run(`showReader(); q('#reader [data-reader-filter]').click();`);
  assert.deepEqual(await exactControl(`q('#reader [data-reader-value]')`), displayed);
  await run(`select(q('#reader [data-reader-field]'), 'start');`);
  assert.deepEqual(await exactControl(`q('#reader [data-reader-value]')`), displayed);
  await run(`q('#reader [data-reader-options]').requestSubmit();`);
  assert.deepEqual(await run(`return rows('#reader')`), ['b']);
  assert.deepEqual(await run('return sample.tables[0].views[0].options.filters'), saved);
});

test('a relative date view filter saves, reopens, and can be changed temporarily in the reader', { skip: !executable, timeout: 60000 }, async t => {
  const { run, waitFor, cdp, sessionId } = await openFixture(t);
  const today = await run(`
    window.q = (selector, root = document) => root?.querySelector(selector) ?? null;
    window.filter = () => q('.sd-editor [data-panel-form]');
    window.selectValue = (control, value) => {
      control.value = value;
      control.dispatchEvent(new Event('input', { bubbles: true }));
      control.dispatchEvent(new Event('change', { bubbles: true }));
    };
    window.rows = scope => [...document.querySelectorAll(scope + ' tbody [data-record-row]')].map(row => row.dataset.recordRow);
    Date.now = () => Date.parse('2027-01-03T16:00:00Z');
    const format = new Intl.DateTimeFormat('sv-SE', { timeZone:'Asia/Shanghai', year:'numeric', month:'2-digit', day:'2-digit' });
    const today = format.format(Date.now());
    const earlier = new Date(Date.parse(today + 'T00:00:00Z') - 86_400_000).toISOString().slice(0, 10);
    sample.tables[0].records[0].values.start = earlier;
    sample.tables[0].records[1].values.start = today + 'T23:12:00';
    await reopen();
    q('.sd-editor [data-action=filters]').click();
    return today;
  `);
  await waitFor('filter()');
  await run(`q('[data-action=add-rule]', filter()).click(); selectValue(q('[name=fieldId]', filter()), 'start');`);
  assert.deepEqual(await run(`return [...(q('[data-smart-relative-date]', filter())?.options ?? [])].map(item => [item.value, item.text])`), [
    ['', '固定日期'], ['today', '当天'], ['yesterday', '昨天'], ['tomorrow', '明天'],
    ['thisWeek', '本周（周一至周日）'], ['lastWeek', '上周（周一至周日）'], ['nextWeek', '下周（周一至周日）'],
    ['thisMonth', '本月'], ['lastMonth', '上个月'], ['nextMonth', '下个月'],
    ['past7Days', '过去7天内（不含今天）'], ['past30Days', '过去30天内（不含今天）'],
    ['last7Days', '最近7天（含今天）'], ['last30Days', '最近30天（含今天）'],
  ]);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 775, deviceScaleFactor: 1, mobile: false }, sessionId);
  assert.equal(await run(`
    const row = q('[data-rule]', filter());
    return row.scrollWidth === row.clientWidth && q('[data-smart-relative-date]', filter()).tabIndex === 0;
  `), true);

  await run(`
    selectValue(q('[name=value]', filter()), ${JSON.stringify(today)});
    selectValue(q('[data-smart-relative-date]', filter()), 'last7Days');
    selectValue(q('[name=operator]', filter()), 'lte');
  `);
  assert.deepEqual(await run(`
    const mode = q('[data-smart-relative-date]', filter());
    return [Array.from(mode.options, item => item.text), mode.value, q('[name=value]', filter()).value];
  `), [['固定日期', '当天', '昨天', '明天'], '', today]);

  await run(`
    selectValue(q('[name=operator]', filter()), 'eq');
    selectValue(q('[data-smart-relative-date]', filter()), 'past7Days');
  `);
  assert.equal(await run(`return q('[name=value]', filter()).hidden`), true);
  await run(`filter().requestSubmit();`);
  await waitFor('!filter()');
  assert.deepEqual(await run(`return rows('.sd-editor')`), ['a']);
  assert.equal(await run(`return await editor.save()`), true);
  const saved = [{ fieldId: 'start', operator: 'eq', value: { relativeDate: 'past7Days' } }];
  assert.deepEqual(await run(`return sample.tables[0].views[0].options.filters`), saved);

  await run(`await reopen(false); q('.sd-editor [data-action=filters]').click();`);
  await waitFor('filter()');
  assert.equal(await run(`return q('[data-smart-relative-date]', filter()).value`), 'past7Days');
  await run(`q('[data-action=panel-cancel]', filter()).click(); showReader(); q('#reader [data-reader-filter]').click();`);
  assert.equal(await run(`return q('#reader [data-smart-relative-date]').value`), 'past7Days');
  await run(`
    selectValue(q('#reader [data-smart-relative-date]'), 'last7Days');
    q('#reader [data-reader-options]').requestSubmit();
  `);
  assert.deepEqual(await run(`return rows('#reader')`), ['a', 'b']);
  assert.deepEqual(await run(`return sample.tables[0].views[0].options.filters`), saved);
  await run(`
    q('#reader [data-reader-filter]').click();
    selectValue(q('#reader [data-reader-operator]'), 'lte');
    selectValue(q('#reader [data-smart-relative-date]'), 'yesterday');
    q('#reader [data-reader-options]').requestSubmit();
  `);
  assert.deepEqual(await run(`return rows('#reader')`), ['a']);
  assert.deepEqual(await run(`return sample.tables[0].views[0].options.filters`), saved);

  await run(`
    q('#reader [data-reader-filter]').click();
    selectValue(q('#reader [data-reader-operator]'), 'eq');
    selectValue(q('#reader [data-smart-relative-date]'), '');
    selectValue(q('#reader [data-reader-value]'), sample.tables[0].records[0].values.start);
    q('#reader [data-reader-options]').requestSubmit();
  `);
  assert.deepEqual(await run(`return rows('#reader')`), ['a']);
  await run(`q('#reader [data-reader-filter]').click(); q('#reader [data-reader-reset]').click();`);
  assert.deepEqual(await run(`return rows('#reader')`), ['a']);

  await run(`await reopen(); q('.sd-editor [data-action=conditionalFormats]').click();`);
  await waitFor('filter()');
  await run(`q('[data-action=add-rule]', filter()).click(); selectValue(q('[name=fieldId]', filter()), 'start');`);
  assert.equal(await run(`return Boolean(q('[data-smart-relative-date]', filter()))`), false);
});

test('specified date values show searchable years, months, days and blanks and round-trip a selection', { skip: !executable, timeout: 60000 }, async t => {
  const { run, waitFor, cdp, sessionId } = await openFixture(t);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 775, deviceScaleFactor: 1, mobile: false }, sessionId);
  await run(`
    window.q = (selector, root = document) => root?.querySelector(selector) ?? null;
    window.filter = () => q('.sd-editor [data-panel-form]');
    window.select = (control, value) => { control.value = value; control.dispatchEvent(new Event('change', { bubbles: true })); };
    window.dialog = () => q('dialog[data-date-values-dialog][open]');
    window.choice = value => q('[data-date-values-check="' + value + '"]', dialog());
    window.expand = value => q('[data-date-values-expand="' + value + '"]', dialog()).click();
    window.dateRows = scope => [...document.querySelectorAll(scope + ' tbody [data-record-row]')].map(row => row.dataset.recordRow);
    sample.tables[0].records = [
      ['a', '2024-01-06'], ['b', '2024-02-08T09:00:00'], ['c', '2024-02-08T19:00:00'], ['d', '2026-12-03'], ['blank', null],
    ].map(([id, start]) => ({ id, values: { title: id, start } }));
    await reopen();
    q('.sd-editor [data-action=filters]').click();
  `);
  await waitFor('filter()');
  await run(`
    q('[data-action=add-rule]', filter()).click();
    select(q('[name=fieldId]', filter()), 'start');
  `);
  assert.equal(await run(`return Array.from(q('[name=operator]', filter()).options).find(item => item.value === 'dateValues')?.text`), '指定值');
  await run(`select(q('[name=operator]', filter()), 'dateValues'); q('[data-date-values-open]', filter()).click();`);
  await waitFor('dialog()');
  assert.deepEqual(await run(`
    return ['all', 'blank', '2026', '2024'].map(key => [
      choice(key).value, choice(key).closest('[data-date-values-row]').querySelector('[data-date-values-count]').textContent,
    ]);
  `), [['all', '5'], ['blank', '1'], ['2026', '1'], ['2024', '3']]);
  assert.equal(await run(`return !choice('all').checked && q('[data-date-values-confirm]', dialog()).disabled`), true);
  assert.equal(await run(`return dialog().getBoundingClientRect().width <= 375 && Boolean(q('[data-date-values-search]', dialog()))`), true);
  await run(`expand('2024'); expand('2024-02');`);
  assert.equal(await run(`return choice('2024-02-08').closest('[data-date-values-row]').querySelector('[data-date-values-count]').textContent`), '2');
  await run(`
    if (choice('all').checked) choice('all').click();
    choice('2024').click();
    choice('2024-01').click();
  `);
  assert.deepEqual(await run(`return [choice('2024').indeterminate, choice('2024-02-08').checked]`), [true, true]);
  await run(`q('[data-date-values-only="2024-02-08"]', dialog()).click(); q('[data-date-values-cancel]', dialog()).click();`);
  await waitFor('!dialog()');
  await run(`q('[data-date-values-open]', filter()).click();`);
  await waitFor('dialog()');
  const initial = await run(`return choice('all').checked`);
  await run(`
    const search = q('[data-date-values-search]', dialog());
    search.value = '2024-02-08';
    search.dispatchEvent(new Event('input', { bubbles: true }));
  `);
  assert.deepEqual(await run(`return [Boolean(choice('2024-02-08')), Boolean(choice('2026')), choice('2024-02-08').checked]`), [true, false, initial]);
  await run(`
    q('[data-date-values-only="2024-02-08"]', dialog()).click();
    q('[data-date-values-confirm]', dialog()).click();
    filter().requestSubmit();
  `);
  await waitFor('!filter()');
  assert.deepEqual(await run(`return dateRows('.sd-editor')`), ['b', 'c']);
  assert.equal(await run(`return await editor.save()`), true);
  const saved = [{ fieldId: 'start', operator: 'dateValues', value: { dates: ['2024-02-08'], includeEmpty: false } }];
  assert.deepEqual(await run(`return sample.tables[0].views[0].options.filters`), saved);
  await run(`await reopen(false); q('.sd-editor [data-action=filters]').click();`);
  await waitFor('filter()');
  assert.match(await run(`return q('[data-date-values-open]', filter()).textContent`), /2024.*2.*8/);
  await run(`q('[data-action=panel-cancel]', filter()).click(); showReader(); q('#reader [data-reader-filter]').click(); q('#reader [data-date-values-open]').click();`);
  await waitFor('dialog()');
  await run(`
    q('[data-date-values-only="blank"]', dialog()).click();
    q('[data-date-values-confirm]', dialog()).click();
    q('#reader [data-reader-options]').requestSubmit();
  `);
  assert.deepEqual(await run(`return dateRows('#reader')`), ['blank']);
  assert.deepEqual(await run(`return sample.tables[0].views[0].options.filters`), saved);
  await run(`q('#reader [data-reader-filter]').click(); q('#reader [data-date-values-open]').click();`);
  await waitFor('dialog()');
  await run(`readerCleanup();`);
  assert.equal(await run(`return Boolean(dialog())`), false);

  await run(`await reopen(); q('.sd-editor [data-action=filters]').click();`);
  await waitFor('filter()');
  await run(`q('[data-date-values-open]', filter()).click();`);
  await waitFor('dialog()');
  await run(`
    q('[data-date-values-only="2024"]', dialog()).click();
    q('[data-date-values-confirm]', dialog()).click();
    filter().requestSubmit();
  `);
  await waitFor('!filter()');
  assert.equal(await run(`return await editor.save()`), true);
  assert.deepEqual(await run(`return sample.tables[0].views[0].options.filters[0].value`), { dates: ['2024'], includeEmpty: false });
  await run(`
    sample.tables[0].records.push({ id: 'e', values: { title: '新增日期', start: '2024-03-01' } });
    await reopen();
  `);
  assert.deepEqual(await run(`return dateRows('.sd-editor')`), ['a', 'b', 'c', 'e']);
  await run(`q('.sd-editor [data-action=filters]').click();`);
  await waitFor('filter()');
  assert.equal(await run(`return q('[data-date-values-open]', filter()).textContent`), '2024年');
  await run(`q('[data-date-values-open]', filter()).click();`);
  await waitFor('dialog()');
  await run(`choice('all').click(); q('[data-date-values-confirm]', dialog()).click(); filter().requestSubmit();`);
  await waitFor('!filter()');
  assert.deepEqual(await run(`return dateRows('.sd-editor')`), ['a', 'b', 'c', 'd', 'blank', 'e']);
  assert.equal(await run(`return await editor.save()`), true);
  assert.deepEqual(await run(`return sample.tables[0].views[0].options.filters[0].value`), { all: true });
  await run(`await reopen(false); q('.sd-editor [data-action=filters]').click();`);
  await waitFor('filter()');
  assert.equal(await run(`return q('[data-date-values-open]', filter()).textContent`), '全选');
});

test('specified date time expands by hour and minute with saved and temporary filters', { skip: !executable, timeout: 60000 }, async t => {
  const { run, waitFor, cdp, sessionId } = await openFixture(t);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 775, deviceScaleFactor: 1, mobile: false }, sessionId);
  await run(`
    window.q = (selector, root = document) => root?.querySelector(selector) ?? null;
    window.filter = () => q('.sd-editor [data-panel-form]');
    window.select = (control, value) => { control.value = value; control.dispatchEvent(new Event('change', { bubbles: true })); };
    window.dialog = () => q('dialog[data-date-values-dialog][open]');
    window.choice = value => q('[data-date-values-check="' + value + '"]', dialog());
    window.expand = value => q('[data-date-values-expand="' + value + '"]', dialog()).click();
    window.dateRows = scope => [...document.querySelectorAll(scope + ' tbody [data-record-row]')].map(row => row.dataset.recordRow);
    window.startField = () => sample.tables[0].fields.find(item => item.id === 'start');
    startField().dateFormat = { pattern: 'YYYY/MM/DD', showWeekday: false, showTime: true, showSeconds: true };
    sample.tables[0].records = [
      ['a', '2024-02-08T09:01:01'], ['b', '2024-02-08T09:01:59'], ['c', '2024-02-08T09:02:00'],
      ['d', '2024-02-08T19:01:00'], ['other', '2024-03-08T09:01:00'],
    ].map(([id, start]) => ({ id, values: { title: id, start } }));
    await reopen();
    q('.sd-editor [data-action=filters]').click();
  `);
  await waitFor('filter()');
  await run(`
    q('[data-action=add-rule]', filter()).click();
    select(q('[name=fieldId]', filter()), 'start');
    select(q('[name=operator]', filter()), 'dateValues');
    q('[data-date-values-open]', filter()).click();
  `);
  await waitFor('dialog()');
  assert.equal(await run(`return Boolean(q('[data-date-values-expand="2024"]', dialog()))`), true);
  await run(`expand('2024'); expand('2024-02'); expand('2024-02-08'); expand('2024-02-08T09');`);
  assert.deepEqual(await run(`
    return ['2024-02-08T09','2024-02-08T09:01','2024-02-08T09:02','2024-02-08T19'].map(key => {
      const checkbox = choice(key);
      return [checkbox.closest('label').textContent.trim(), checkbox.closest('[data-date-values-row]').querySelector('[data-date-values-count]').textContent];
    });
  `), [['9时','3'],['1分','2'],['2分','1'],['19时','1']]);
  assert.equal(await run(`
    return !q('[data-date-values-expand="2024-02-08T09:01"]', dialog())
      && dialog().getBoundingClientRect().width <= 375
      && q('[data-date-values-list]', dialog()).scrollWidth === q('[data-date-values-list]', dialog()).clientWidth;
  `), true);
  await run(`
    const search = q('[data-date-values-search]', dialog());
    search.value = '2024-02-08 09:01';
    search.dispatchEvent(new Event('input', { bubbles: true }));
  `);
  assert.deepEqual(await run(`return [Boolean(choice('2024-02-08T09:01')), Boolean(choice('2024-02-08T19'))]`), [true, false]);
  await run(`choice('2024-02-08T09:01').click(); q('[data-date-values-confirm]', dialog()).click(); filter().requestSubmit();`);
  await waitFor('!filter()');
  assert.deepEqual(await run(`return dateRows('.sd-editor')`), ['a', 'b']);
  assert.equal(await run(`return await editor.save()`), true);
  const saved = [{ fieldId: 'start', operator: 'dateValues', value: { dates: ['2024-02-08T09:01'], includeEmpty: false } }];
  assert.deepEqual(await run(`return sample.tables[0].views[0].options.filters`), saved);
  await run(`
    startField().dateFormat = { pattern: 'YYYY/MM/DD', showWeekday: false, showTime: false };
    await reopen(false);
    q('.sd-editor [data-action=filters]').click();
  `);
  await waitFor('filter()');
  assert.deepEqual(await run(`return dateRows('.sd-editor')`), ['a', 'b']);
  assert.match(await run(`return q('[data-date-values-open]', filter()).textContent`), /9时1分/);
  await run(`q('[data-date-values-open]', filter()).click();`);
  await waitFor('dialog()');
  await run(`expand('2024'); expand('2024-02'); expand('2024-02-08'); expand('2024-02-08T09');`);
  assert.equal(await run(`return choice('2024-02-08T09:01').checked`), true);
  await run(`
    q('[data-date-values-cancel]', dialog()).click();
    q('[data-action=panel-cancel]', filter()).click();
    showReader();
    q('#reader [data-reader-filter]').click();
    q('#reader [data-date-values-open]').click();
  `);
  await waitFor('dialog()');
  await run(`
    expand('2024'); expand('2024-02'); expand('2024-02-08');
    q('[data-date-values-only="2024-02-08T09"]', dialog()).click();
    q('[data-date-values-confirm]', dialog()).click();
    q('#reader [data-reader-options]').requestSubmit();
  `);
  assert.deepEqual(await run(`return dateRows('#reader')`), ['a', 'b', 'c']);
  assert.deepEqual(await run(`return sample.tables[0].views[0].options.filters`), saved);
});
