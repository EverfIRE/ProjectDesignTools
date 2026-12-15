import test from 'node:test';
import assert from 'node:assert/strict';
import { applySmartDocumentOperations as apply, createSmartDocument, normalizeSmartDocument } from '../public/core/smart-document.js';
import { projectSmartTable } from '../public/core/smart-document-query.js';
import { planFieldBatch } from '../public/smart-document-batch.js';
import { connectCDP, launchChromium } from '../server/render-cdp.js';
import { hostSmartDocument } from './helpers/smart-document-fixture.js';

const tableId = 'table_1';
const numberRange = { kind: 'between', min: 0, max: 10 };
const positive = { kind: 'positive' };
const addField = field => ({ type: 'field:add', tableId, field });
const addRecord = (id, values) => ({ type: 'record:add', tableId, record: { id, values } });
const update = (recordId, values) => ({ type: 'record:update', tableId, recordId, values });
const settings = (fieldId, patch) => ({ type: 'field:update', tableId, fieldId, patch });

test('number range uses inclusive bounds and currency range requires a positive raw value', () => {
  const doc = apply(createSmartDocument(), [
    addField({ id: 'amount', title: '数量', type: 'number', numericRange: numberRange, numberFormat: { decimalPlaces: 2, useGrouping: false } }),
    addField({ id: 'price', title: '金额', type: 'currency', numericRange: positive, defaultValue: 0.00001 }),
    addRecord('zero', { amount: 0 }), addRecord('max', { amount: 10 }),
  ]);
  assert.equal(doc.tables[0].records[0].values.price, 0.00001);
  assert.equal(doc.tables[0].records[1].values.amount, 10);
  for (const values of [{ amount: -0.00001 }, { amount: 10.00001 }, { price: 0 }, { price: -0.001 }]) {
    assert.throws(() => apply(doc, [addRecord('invalid', values)]), /请输入.*数字/);
    assert.throws(() => apply(doc, [update('max', values)]), /请输入.*数字/);
  }
  const cleared = apply(doc, [update('max', { amount: null, price: null })]);
  assert.deepEqual([cleared.tables[0].records[1].values.amount, cleared.tables[0].records[1].values.price], [null, null]);
  for (const numericRange of [{ kind: 'between', min: 10, max: 0 }, { kind: 'between', min: '0', max: 10 }, positive]) {
    assert.throws(() => apply(doc, [settings('amount', { numericRange })]), /范围|介于/);
  }
  assert.throws(() => apply(doc, [settings('price', { defaultValue: 0 })]), /默认值.*大于零/);
});

test('new constraints retain legacy values and reject new invalid edits and bulk writes atomically', () => {
  const source = apply(createSmartDocument(), [addField({ id: 'amount', title: '数量', type: 'number' }),
    addRecord('old', { amount: 99.125 }), addRecord('ok', { amount: 3 })]);
  const configured = apply(source, [settings('amount', { numericRange: numberRange })]);
  const [table] = normalizeSmartDocument(configured).tables;
  assert.equal(table.records[0].values.amount, 99.125);
  assert.equal(projectSmartTable(configured).records[0].issues.find(issue => issue.fieldId === 'amount')?.code, 'numericRange');
  const compatibleEdit = apply(configured, [update('old', { field_1: '仍可修改其他字段', amount: 99.125 })]);
  assert.equal(compatibleEdit.tables[0].records[0].values.amount, 99.125);
  assert.throws(() => apply(configured, [update('ok', { amount: 5 }), update('old', { amount: 88 })]), /0.*10.*数字/);
  assert.equal(configured.tables[0].records[1].values.amount, 3);
  assert.throws(() => planFieldBatch({ document: configured, table, view: table.views[0] }, 'amount', '11'), /0.*10.*数字/);
  assert.throws(() => apply(configured, [{ type:'record:duplicate', tableId, recordId:'old' }]), /0.*10.*数字/);
  assert.throws(() => apply(configured, [{ type:'table:duplicate', tableId }]), /0.*10.*数字/);
  const { fields, views } = table;
  assert.throws(() => apply(configured, [{ type:'table:add', table: { id:'new_table', fields, views,
    records:[{ id:'outside', values:{ amount:99.125 } }] } }]), /0.*10.*数字/);
  const converted = apply(configured, [settings('amount', { type: 'currency' })]);
  assert.equal(converted.tables[0].fields.find(field => field.id === 'amount').numericRange, undefined);
  assert.equal(converted.tables[0].records[0].values.amount, 99.125);
});

test('numeric, percentage and currency comparisons check exact raw bounds and validate defaults', () => {
  const cases = [
    ['number', { kind: 'greaterThan', value: -0.05 }, -0.04999, -0.05, /大于 -0.05/],
    ['currency', { kind: 'lessThan', value: 0.123456 }, 0.1234559, 0.123456, /小于 0.123456/],
    ['percent', { kind: 'atLeast', value: 0.0029 }, 0.0029, 0.00289999, /大于等于 0.29%/],
    ['percent', { kind: 'atMost', value: 0.2525 }, 0.2525, 0.2525001, /小于等于 25.25%/],
    ['currency', { kind: 'between', min: -0.00001, max: 0.00001 }, 0.00001, 0.000011, /-0.00001.*0.00001/],
    ['percent', { kind: 'between', min: 0.0029, max: 0.0029 }, 0.0029, 0.0029000001, /0.29%.*0.29%/],
  ];
  for (const [type, numericRange, valid, invalid, message] of cases) {
    const doc = apply(createSmartDocument(), [
      addField({ id: 'numeric', title: '数值', type, numericRange, defaultValue: valid }),
      addRecord('a', {}),
    ]);
    assert.deepEqual(normalizeSmartDocument(doc), doc);
    assert.equal(doc.tables[0].records[0].values.numeric, valid);
    assert.throws(() => apply(doc, [update('a', { numeric: invalid })]), message);
    assert.throws(() => apply(doc, [settings('numeric', { defaultValue: invalid })]), message);
    assert.equal(apply(doc, [update('a', { numeric: null })]).tables[0].records[0].values.numeric, null);
  }
});

test('numeric range metadata rejects unsupported fields, directions and invalid bounds', () => {
  for (const [type, numericRange] of [
    ['text', { kind: 'greaterThan', value: 2 }],
    ['percent', { kind: 'positive' }],
    ['number', { kind: 'atLeast' }],
    ['currency', { kind: 'lessThan', value: '2' }],
    ['number', { kind: 'greaterThan', value: 2, min: 3 }],
    ['number', { kind: ['greaterThan'], value: 2 }],
    ['percent', { kind: 'between', min: 0.5, max: 0.4 }],
  ]) {
    assert.throws(() => apply(createSmartDocument(), [addField({ id: 'numeric', title: '数值', type, numericRange })]), /数据范围|边界/);
  }
});

const executable = process.env.WENSHU_TEST_BROWSER_PATH;
test('numeric field panels persist WPS range rules and grid/form retain rejected input', { skip: !executable, timeout: 60000 }, async t => {
  const host = await hostSmartDocument();
  let browser, cdp;
  t.after(async () => { cdp?.close(); await browser?.dispose(); await host.close(); });
  browser = await launchChromium({ executable });
  cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, args = {}) => cdp.send(method, args, sessionId);
  async function run(code) {
    const result = await send('Runtime.evaluate', { expression: `(async () => {${code}})()`, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  }
  async function waitFor(code) {
    for (let tries = 0; tries < 120; tries++) {
      if (await run(`return Boolean(${code})`)) return;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.fail(`Timed out waiting for ${code}`);
  }
  await send('Page.navigate', { url: host.url });
  await waitFor('window.ready');
  await run(`
    sample.tables[0].fields.push(
      {id:'price',title:'金额',type:'currency',numericRange:{kind:'positive'}},
      {id:'net',title:'净额',type:'currency'},
      {id:'rate',title:'比率',type:'percent'}
    );
    sample.tables[0].records[0].values.price = -5;
    await reopen();
    window.q = (selector, root = document) => root.querySelector(selector);
    window.panel = () => q('[data-panel-form]');
    window.edit = id => q('thead [data-action=field-edit][data-field-id='+id+']').click();
    window.raw = (input, value) => { input.value = value; input.dispatchEvent(new Event('input', {bubbles:true})); };
    edit('amount');
  `);
  await waitFor('panel()');
  assert.equal(await run(`return panel().elements.numericRangeEnabled?.closest('label').textContent.trim()`), '限定数据范围');
  assert.deepEqual(await run(`
    const fields = panel().elements;
    const checkedByDefault = fields.numericRangeEnabled.checked;
    fields.numericRangeEnabled.click();
    return [checkedByDefault, Array.from(fields.numericRangeKind?.options ?? [], option => option.textContent), fields.numericRangeKind?.value,
      fields.numericRangeMinimum.value, fields.numericRangeMaximum.value, q('button[type=submit]',panel()).disabled];
  `), [false, ['大于','小于','大于等于','小于等于','介于'], 'between', '', '', true]);
  await run(`
    const fields = panel().elements;
    raw(fields.numericRangeMinimum, '0'); raw(fields.numericRangeMaximum, '3');
    q('button[type=submit]', panel()).click();
  `);
  await waitFor('!panel()');
  await run(`edit('price')`);
  await waitFor('panel()');
  assert.deepEqual(await run(`
    const fields = panel().elements;
    return [fields.numericRangeEnabled.checked, fields.numericRangeKind.value, fields.numericRangeMinimum.value, fields.numericRangeMaximum.disabled];
  `), [true, 'greaterThan', '0', true]);
  await run(`panel().requestSubmit()`);
  await waitFor('!panel()');
  await run(`edit('net')`);
  await waitFor('panel()');
  await run(`
    const fields = panel().elements;
    fields.numericRangeEnabled.click();
    raw(fields.numericRangeKind, 'lessThan');
    raw(fields.numericRangeMinimum, '10.1234567');
    raw(fields.defaultValue, '2.000003');
    q('button[type=submit]', panel()).click();
  `);
  await waitFor('!panel()');
  await run(`edit('rate')`);
  await waitFor('panel()');
  await run(`
    const fields = panel().elements;
    fields.numericRangeEnabled.click();
    raw(fields.numericRangeMinimum, '0.29');
  `);
  assert.equal(await run(`return q('button[type=submit]', panel()).disabled`), true);
  assert.deepEqual(await run(`
    return [...panel().querySelectorAll('[data-numeric-range-unit]:not([hidden])')].map(unit => unit.textContent);
  `), ['%', '%']);
  assert.deepEqual(await run(`
    const fields = panel().elements;
    raw(fields.type, 'currency');
    const currencyOff = !fields.numericRangeEnabled.checked && !q('button[type=submit]', panel()).disabled;
    fields.numericRangeEnabled.click();
    raw(fields.type, 'percent');
    return [currencyOff, fields.numericRangeEnabled.checked, fields.numericRangeMinimum.value, q('button[type=submit]', panel()).disabled];
  `), [true, true, '0.29', true]);
  await run(`
    raw(panel().elements.numericRangeMaximum, '0.9');
    q('button[type=submit]', panel()).click();
  `);
  await waitFor('!panel()');
  assert.equal(await run('return await editor.save()'), true);
  await run('await reopen()');
  assert.deepEqual(await run(`
    const {fields,records} = sample.tables[0];
    return [fields.find(field => field.id === 'amount').numericRange, fields.find(field => field.id === 'price').numericRange,
      fields.find(field => field.id === 'net').numericRange, fields.find(field => field.id === 'net').defaultValue,
      fields.find(field => field.id === 'rate').numericRange, records[1].values.amount, records[0].values.price];
  `), [{kind:'between',min:0,max:3}, positive, {kind:'lessThan',value:10.1234567}, 2.000003, {kind:'between',min:0.0029,max:0.009}, 5, -5]);
  await run(`edit('rate')`);
  await waitFor('panel()');
  assert.deepEqual(await run(`return [panel().elements.numericRangeMinimum.value, panel().elements.numericRangeMaximum.value]`), ['0.29', '0.9']);
  await run(`q('[data-action=panel-cancel]', panel()).click()`);
  await run(`window.amountCell = () => q('[data-cell-record=a][data-cell-field=amount]'); raw(amountCell(), '3.00001')`);
  assert.equal(await run('return await editor.save()'), false);
  assert.equal(await run(`return amountCell().value`), '3.00001');
  await run(`raw(amountCell(), '2.99999')`);
  assert.equal(await run('return await editor.save()'), true);
  assert.equal(await run(`return sample.tables[0].records[0].values.amount`), 2.99999);

  await run(`q('[data-select-view=form]').click()`);
  await waitFor(`q('[data-record-form]')`);
  await run(`
    raw(q('[data-form-field=title]'), '范围验证');
    raw(q('[data-form-field=amount]'), '3');
    raw(q('[data-form-field=price]'), '0');
    q('[data-record-form]').requestSubmit();
  `);
  await waitFor(`q('[data-form-error]').textContent.includes('大于零')`);
  assert.equal(await run(`return q('[data-form-field=price]').value`), '0');
  await run(`raw(q('[data-form-field=price]'), '0.001'); q('[data-record-form]').requestSubmit()`);
  await waitFor(`q('[data-form-field=title]').value === ''`);
  assert.equal(await run('return await editor.save()'), true);
  assert.deepEqual(await run(`const values=sample.tables[0].records.at(-1).values; return [values.amount, values.price]`), [3, 0.001]);
});
