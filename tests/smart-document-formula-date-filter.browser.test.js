import test from 'node:test';
import assert from 'node:assert/strict';
import { connectCDP, launchChromium } from '../server/render-cdp.js';
import { hostSmartDocument } from './helpers/smart-document-fixture.js';

const executable = process.env.WENSHU_TEST_BROWSER_PATH;

async function openEditor(t) {
  const host = await hostSmartDocument();
  let browser, cdp;
  t.after(async () => { cdp?.close(); await browser?.dispose(); await host.close(); });
  browser = await launchChromium({ executable });
  cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  async function run(body) {
    const result = await cdp.send('Runtime.evaluate', {
      expression: `(async () => {${body}})()`, awaitPromise: true, returnByValue: true,
    }, sessionId);
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  }
  async function waitFor(expression) {
    for (let attempt = 0; attempt < 150; attempt++) {
      if (await run(`return Boolean(${expression})`)) return;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.fail(`Timed out waiting for ${expression}`);
  }
  await cdp.send('Page.navigate', { url: host.url }, sessionId);
  await waitFor('window.ready');
  await run(`
    const { projectSmartTable } = await import('/core/smart-document-query.js');
    const table = sample.tables[0];
    window.formula = 'EDATE([start], 1) + [amount] / 24';
    table.fields.push(
      { id: 'computedDay', title: '到期日期', type: 'formula', formula, formulaResultFormat: { kind: 'date', pattern: 'YYYY-MM-DD' } },
      { id: 'computedAt', title: '到期时间', type: 'formula', formula: formula + ' + 15 / 86400',
        formulaResultFormat: { kind: 'date', pattern: 'YYYY/MM/DD HH:mm:ss' } },
    );
    table.records.push({ id: 'c', values: { title: '同日稍晚', amount: 14, start: '2026-11-06' } });
    window.q = (selector, root = document) => root.querySelector(selector);
    window.panel = () => q('#app [data-panel-form]');
    window.set = (input, value) => {
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    };
    window.recordIds = scope => [...document.querySelectorAll(scope + ' [data-record-row]')].map(row => row.dataset.recordRow);
    window.rows = () => projectSmartTable(editor.getDocument()).records;
    window.openPanel = action => q('#app [data-action=' + action + ']').click();
    window.addRule = (field, operator) => {
      q('[data-add-rule]', panel()).click();
      set(q('[name=fieldId]', panel()), field);
      set(q('[name=operator]', panel()), operator);
    };
    window.ruleValue = () => q('[name=value]', panel());
    window.cell = (scope, row, field) => {
      const header = q(scope + ' thead [data-field-id=' + field + ']');
      return q(scope + ' [data-record-row=' + row + ']').cells[header.closest('th').cellIndex];
    };
    await reopen();
  `);
  return { run, waitFor };
}

test('date-formatted EDATE serials filter by calendar day and retain their numeric results', { skip: !executable, timeout: 60000 }, async t => {
  const { run, waitFor } = await openEditor(t);
  assert.deepEqual(await run(`return recordIds('#app')`), ['a', 'b', 'c']);
  assert.deepEqual(await run(`
    return recordIds('#app').map(row => cell('#app', row, 'computedDay').textContent.trim());
  `), ['2026-12-06', '2026-12-08', '2026-12-06']);
  const serials = await run(`return rows().map(row => row.values.computedDay)`);
  assert.ok(serials.every(Number.isFinite));
  assert.equal(Math.floor(serials[0]), Math.floor(serials[2]));
  assert.notEqual(serials[0], serials[2]);

  await run(`openPanel('filters')`);
  await waitFor('panel()');
  await run(`addRule('computedDay', 'eq')`);
  assert.equal(await run(`return ruleValue().type`), 'date');
  await run(`set(ruleValue(), '2026-12-06'); panel().requestSubmit();`);
  await waitFor('!panel()');
  assert.deepEqual(await run(`return recordIds('#app')`), ['a', 'c']);
  assert.deepEqual(await run(`return rows().map(row => row.values.computedDay)`), [serials[0], serials[2]]);
  assert.equal(await run(`return await editor.save()`), true);
  assert.equal(await run(`
    return sample.tables[0].fields.find(field => field.id === 'computedDay').formula === formula &&
      sample.tables[0].records.every(row => row.values.computedDay == null);
  `), true);

  await run(`await reopen(); showReader(); openPanel('filters');`);
  await waitFor('panel()');
  assert.deepEqual(await run(`return [ruleValue().type, ruleValue().value]`), ['date', '2026-12-06']);
  assert.deepEqual(await run(`return recordIds('#reader')`), ['a', 'c']);
  await run(`q('#reader [data-reader-filter]').click()`);
  assert.deepEqual(await run(`
    const input = q('#reader [data-reader-value]');
    return [input.type, input.value];
  `), ['date', '2026-12-06']);
  await run(`
    set(q('#reader [data-reader-value]'), '2026-12-08');
    q('#reader [data-reader-options]').requestSubmit();
  `);
  assert.deepEqual(await run(`return recordIds('#reader')`), ['b']);
  assert.deepEqual(await run(`return recordIds('#app')`), ['a', 'c']);
  assert.deepEqual(await run(`return sample.tables[0].views[0].options.filters`), [
    { fieldId: 'computedDay', operator: 'eq', value: '2026-12-06' },
  ]);
});

test('date-and-time formula formatting uses a native operand and shades the exact matching row', { skip: !executable, timeout: 60000 }, async t => {
  const { run, waitFor } = await openEditor(t);
  const serials = await run(`return rows().map(row => row.values.computedAt)`);
  assert.ok(serials.every(Number.isFinite));
  await run(`openPanel('conditionalFormats')`);
  await waitFor('panel()');
  await run(`addRule('computedAt', 'eq')`);
  assert.equal(await run(`return ruleValue().type`), 'datetime-local');
  await run(`
    set(ruleValue(), '2026-12-06T14:00:15');
    set(q('[name=color]', panel()), '#ffdfbf');
    set(q('[name=target]', panel()), 'row');
    panel().requestSubmit();
  `);
  await waitFor('!panel()');
  const shaded = `scope => recordIds(scope).filter(row =>
    q(scope + ' [data-record-row=' + row + ']').cells[1].style.backgroundColor === 'rgb(255, 223, 191)')`;
  assert.deepEqual(await run(`return (${shaded})('#app')`), ['c']);
  assert.deepEqual(await run(`return rows().map(row => row.values.computedAt)`), serials);
  assert.equal(await run(`return await editor.save()`), true);
  await run(`await reopen(); showReader(); openPanel('conditionalFormats');`);
  await waitFor('panel()');
  assert.deepEqual(await run(`return [ruleValue().type, ruleValue().value]`), ['datetime-local', '2026-12-06T14:00:15']);
  assert.deepEqual(await run(`return (${shaded})('#reader')`), ['c']);
  assert.equal(await run(`return sample.tables[0].records.every(row => row.values.computedAt == null)`), true);

  await run(`set(ruleValue(), '2026-12-06T14:00:14'); panel().requestSubmit();`);
  await waitFor('!panel()');
  assert.deepEqual(await run(`return (${shaded})('#app')`), [], 'seconds affect the comparison');
});

test('historic number and text rules on date-formatted formulas remain editable after save and reopen', { skip: !executable, timeout: 60000 }, async t => {
  const { run, waitFor } = await openEditor(t);
  const [serial] = await run(`return rows().map(row => row.values.computedDay)`);
  await run(`
    sample.tables[0].views[0].options.filters = [
      { fieldId: 'computedDay', operator: 'eq', value: ${serial} },
      { fieldId: 'computedDay', operator: 'contains', value: '${String(serial)}' },
    ];
    window.ruleControls = () => [...panel().querySelectorAll('[data-rule]')].map(row => [
      q('[name=operator]', row).value, q('[name=value]', row).type, q('[name=value]', row).value,
    ]);
    await reopen();
    openPanel('filters');
  `);
  await waitFor('panel()');
  const legacyControls = [['eq', 'text', String(serial)], ['contains', 'text', String(serial)]];
  assert.deepEqual(await run(`return recordIds('#app')`), ['a']);
  assert.deepEqual(await run(`return ruleControls()`), legacyControls);
  await run(`panel().requestSubmit()`);
  await waitFor('!panel()');
  assert.deepEqual(await run(`return editor.getDocument().tables[0].views[0].options.filters.map(rule => rule.value)`), [serial, String(serial)]);
  assert.equal(await run(`return await editor.save()`), true);
  await run(`await reopen(); showReader(); openPanel('filters');`);
  await waitFor('panel()');
  assert.deepEqual(await run(`return ruleControls()`), legacyControls);
  assert.deepEqual(await run(`return recordIds('#reader')`), ['a']);
  await run(`q('[data-action=remove-rule]', panel()).click(); panel().requestSubmit();`);
  await waitFor('!panel()');
  assert.deepEqual(await run(`return recordIds('#app')`), ['a'], 'the historic text operator still matches on its own');
});
