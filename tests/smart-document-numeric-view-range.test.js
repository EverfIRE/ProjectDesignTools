import assert from 'node:assert/strict';
import test from 'node:test';
import { applySmartDocumentOperations as apply, createSmartDocument, normalizeSmartDocument,
  normalizeSmartViewOptions } from '../public/core/smart-document.js';
import { projectSmartTable } from '../public/core/smart-document-query.js';
import { convertWpsViews } from '../public/core/wps-dbsheet-views.js';
import { createSmartEditorSession } from '../public/smart-document-editor-state.js';
import { connectCDP, launchChromium } from '../server/render-cdp.js';
import { hostSmartDocument } from './helpers/smart-document-fixture.js';

const cases = [
  { type: 'number', title: '数字', values: [1, 2, 5, 10, 11], shown: ['2', '10'] },
  { type: 'currency', title: '货币', values: [-2.51, -2.5, 1.2, 10.25, 10.26], shown: ['-2.5', '10.25'] },
  { type: 'percent', title: '百分比', values: [0.2549, 0.255, 0.425, 0.75, 0.7501], shown: ['25.5', '75'] },
  { type: 'rating', title: '等级', values: [1, 2, 3, 4, 5], shown: ['2', '4'] },
  { type: 'progress', title: '进度', values: [25.49, 25.5, 42.5, 75, 75.01], shown: ['25.5', '75'] },
];
const rowIds = ['below', 'lower', 'inside', 'upper', 'above', 'blank'];
const tableId = 'table_1', viewId = 'view_1';

function fieldFor({ type, title }) {
  return { id: `range_${type}`, type, title };
}

const fields = cases.map(fieldFor);

function records(titleId) {
  return rowIds.map((id, index) => ({
    id,
    values: { [titleId]: id, ...Object.fromEntries(fields.map((field, fieldIndex) => [field.id, cases[fieldIndex].values[index] ?? null])) },
  }));
}

function filterFor(entry) {
  return { fieldId: fieldFor(entry).id, operator: 'between', value: { min: entry.values[1], max: entry.values[3] } };
}

function fixture() {
  return apply(createSmartDocument(), [
    ...fields.map(field => ({ type: 'field:add', tableId, field })),
    ...records('field_1').map(record => ({ type: 'record:add', tableId, record })),
  ]);
}

const save = (document, filters, filterMode = 'and') =>
  apply(document, [{ type: 'view:update', tableId, viewId, patch: { options: { filters, filterMode } } }]);

test('numeric view filters persist both inclusive endpoints for each supported field type', async t => {
  const document = fixture();
  for (const entry of cases) await t.test(entry.type, () => {
    const filter = filterFor(entry);
    const saved = save(document, [filter]);
    const reopened = normalizeSmartDocument(JSON.parse(JSON.stringify(saved)));
    const result = projectSmartTable(reopened);
    assert.deepEqual(result.view.options.filters, [filter]);
    assert.deepEqual(result.records.map(record => record.id), ['lower', 'inside', 'upper']);
  });
});

test('numeric range is a single condition in an OR view and rejects invalid bounds', () => {
  const document = fixture();
  const filter = filterFor(cases[0]);
  const filters = [filter, { fieldId: 'field_1', operator: 'eq', value: 'above' }];
  assert.deepEqual(projectSmartTable(save(document, filters, 'or')).records.map(record => record.id), ['lower', 'inside', 'upper', 'above']);
  for (const value of [{ min: '2', max: 10 }, { min: 2 }]) {
    assert.throws(() => save(document, [{ ...filter, value }]), /下限|上限/);
  }
  for (const entry of cases.filter(({ type }) => type === 'currency' || type === 'progress')) {
    const strict = filterFor(entry);
    assert.throws(() => save(document, [{ ...strict, value: { min: strict.value.max, max: strict.value.min } }]), /下限.*上限/);
  }
  assert.throws(() => normalizeSmartViewOptions({
    filters: [{ ...filter, value: { min: 2, max: Infinity } }],
  }, document.tables[0].fields), /有效数字/);
  assert.throws(() => normalizeSmartViewOptions({
    conditionalFormats: [{ ...filter, id: 'color', color: '#000000' }],
  }, document.tables[0].fields), /不支持/);
});

test('field type changes retain compatible numeric ranges and drop ranges with incompatible units', () => {
  const number = filterFor(cases[0]), percent = filterFor(cases[2]);
  const ordinary = { fieldId: percent.fieldId, operator: 'notEmpty' };
  const document = save(fixture(), [number, percent, ordinary]);
  const converted = apply(document, [
    { type: 'field:update', tableId, fieldId: number.fieldId, patch: { type: 'currency' } },
    { type: 'field:update', tableId, fieldId: percent.fieldId, patch: { type: 'number' } },
  ]);
  assert.deepEqual(converted.tables[0].views[0].options.filters, [number, ordinary]);
});

test('read-only numeric view filters reject invalid bounds before copying local overrides', () => {
  const document = fixture();
  const session = createSmartEditorSession({ document, editable: false });
  const filter = filterFor(cases[0]);
  const oneSided = { ...filter, value: { min: null, max: 2 } };
  session.setViewOptions(tableId, viewId, { filters: [oneSided] });
  assert.throws(() => session.setViewOptions(tableId, viewId, {
    filters: [{ ...filter, value: { min: NaN, max: Infinity } }],
  }), /有效数字/);
  assert.deepEqual(session.viewOptions(tableId, viewId).filters, [oneSided]);
  assert.deepEqual(projectSmartTable(document, { options: session.viewOptions(tableId, viewId) }).records.map(record => record.id), ['below', 'lower']);
  session.destroy();
});

test('V7 import diagnoses percentage ranges whose bound units have not been verified', () => {
  const issues = [];
  const [view] = convertWpsViews([{
    id: 'G', name: '表格', type: 'Grid', filter: { conditions: [{
      field: 'range_percent', criteria: {
        op: 'GreaterEquAndLessEqu', values: [{ type: 'Text', value: '25' }, { type: 'Text', value: '75' }],
      },
    }] },
  }], { fields, fieldId: id => id, viewId: id => id, issue: message => issues.push(message) });
  assert.equal(view.options.filters, undefined);
  assert.ok(issues.some(message => message.includes('GreaterEquAndLessEqu')));
});

const executable = process.env.WENSHU_TEST_BROWSER_PATH;
test('numeric view filter panel saves and reopens typed range bounds in Chrome', { skip: !executable, timeout: 60_000 }, async t => {
  const host = await hostSmartDocument();
  let browser, cdp;
  t.after(async () => { cdp?.close(); await browser?.dispose(); await host.close(); });
  browser = await launchChromium({ executable });
  cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params) => cdp.send(method, params, sessionId);
  async function run(body) {
    const reply = await send('Runtime.evaluate', { expression: '(async () => {' + body + '})()', awaitPromise: true, returnByValue: true });
    if (reply.exceptionDetails) throw Error(reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text);
    return reply.result.value;
  }
  async function waitFor(expression) {
    for (let attempt = 0; attempt < 150; attempt++) {
      if (await run('return Boolean(' + expression + ')')) return;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.fail('Timed out waiting for ' + expression);
  }

  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 775, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: host.url });
  await waitFor('window.ready');
  await run(`
    window.q = (selector, root = document) => root.querySelector(selector);
    window.panel = () => q('.sd-editor [data-panel-form]');
    window.openFilters = () => q('.sd-editor [data-action=filters]').click();
    window.rows = scope => [...document.querySelectorAll(scope + ' tbody [data-record-row]')].map(row => row.dataset.recordRow);
    window.bounds = root => ['min', 'max'].map(side => q('[data-smart-numeric-range-' + side + ']', root));
    window.change = (control, value) => {
      control.value = value;
      control.dispatchEvent(new Event('input', { bubbles: true }));
      control.dispatchEvent(new Event('change', { bubbles: true }));
    };
    sample.tables[0].fields.push(...${JSON.stringify(fields)});
    sample.tables[0].records = ${JSON.stringify(records('title'))};
    await reopen();
    openFilters();
  `);
  await waitFor('panel()');
  await run("q('[data-action=add-rule]', panel()).click()");
  for (const entry of cases) {
    const filter = filterFor(entry);
    await run(`change(q('[name=fieldId]', panel()), ${JSON.stringify(filter.fieldId)})`);
    assert.equal(await run("return Boolean(q('[name=operator] option[value=between]', panel()))"), true, entry.title + ' supports a closed range');
    const entered = entry.type === 'progress' || entry.type === 'percent' ? entry.shown.map(value => value + '%') : entry.shown;
    await run(`
      change(q('[name=operator]', panel()), 'between');
      bounds(panel()).forEach((input, index) => change(input, ${JSON.stringify(entered)}[index]));
      panel().requestSubmit();
    `);
    await waitFor('!panel()');
    assert.deepEqual(await run("return rows('.sd-editor')"), ['lower', 'inside', 'upper'], entry.title);
    assert.equal(await run('return await editor.save()'), true);
    assert.deepEqual(await run('return sample.tables[0].views[0].options.filters'), [filter]);
    await run('await reopen(); openFilters()');
    await waitFor('panel()');
    assert.deepEqual(await run('return bounds(panel()).map(input => input.value)'), entry.shown);
  }

  await run(`
    q('[data-action=panel-cancel]', panel()).click();
    showReader();
    q('#reader [data-reader-filter]').click();
    const form = q('#reader [data-reader-options]');
    change(bounds(form)[1], '25');
    form.requestSubmit();
  `);
  assert.match(await run("return q('#reader [data-reader-status]').textContent"), /下限不能大于上限/);
  assert.deepEqual(await run("return rows('#reader')"), ['lower', 'inside', 'upper']);
  await run(`
    const form = q('#reader [data-reader-options]');
    change(bounds(form)[1], '25.5');
    form.requestSubmit();
  `);
  assert.deepEqual(await run("return rows('#reader')"), ['lower']);
  assert.deepEqual(await run('return sample.tables[0].views[0].options.filters'), [filterFor(cases.at(-1))]);

  await run('openFilters()');
  await waitFor('panel()');
  await run(`
    window.setBounds = (root, min, max) => bounds(root).forEach((input, index) => change(input, [min, max][index] ?? ''));
    change(q('[name=fieldId]', panel()), 'range_number');
  `);
  assert.deepEqual(await run(`return bounds(panel()).map(input => input.required)`), [false, false]);
  await run(`setBounds(panel(), 'oops', ''); panel().requestSubmit();`);
  await waitFor("q('[data-panel-error]', panel())?.textContent.includes('有效数字')");
  assert.deepEqual(await run('return sample.tables[0].views[0].options.filters'), [filterFor(cases.at(-1))]);
  const numberFilter = (min, max) => ({ fieldId: 'range_number', operator: 'between', value: { min, max } });
  const optionalCases = [
    { min: 10, max: null, rows: ['upper', 'above'] },
    { min: null, max: null, rows: rowIds },
    { min: 10, max: 2, rows: [] },
  ];
  for (const { min, max, rows: visible } of optionalCases) {
    await run(`setBounds(panel(), ${JSON.stringify(min)}, ${JSON.stringify(max)}); panel().requestSubmit();`);
    await waitFor('!panel()');
    assert.deepEqual(await run("return rows('.sd-editor')"), visible);
    assert.equal(await run('return await editor.save()'), true);
    assert.deepEqual(await run('return sample.tables[0].views[0].options.filters'), [numberFilter(min, max)]);
    await run('await reopen(); openFilters();');
    await waitFor('panel()');
    assert.deepEqual(await run('return bounds(panel()).map(input => input.value)'), [String(min ?? ''), String(max ?? '')]);
  }

  const saved = [numberFilter(10, 2)];
  const saveCount = await run('return persisted.length');
  await run(`await reopen(false); openFilters();`);
  await waitFor('panel()');
  await run(`setBounds(panel(), '', '2'); panel().requestSubmit();`);
  await waitFor('!panel()');
  assert.deepEqual(await run("return rows('.sd-editor')"), ['below', 'lower']);
  assert.deepEqual(await run('return editor.getDocument().tables[0].views[0].options.filters'), saved);
  await run(`
    readerCleanup(); showReader();
    window.openReaderFilters = () => q('#reader [data-reader-filter]').click();
    window.readerFilters = () => q('#reader [data-reader-options]');
    openReaderFilters();
    setBounds(readerFilters(), '', 'oops'); readerFilters().requestSubmit();
  `);
  assert.match(await run("return q('#reader [data-reader-status]').textContent"), /有效数字/);
  assert.deepEqual(await run("return rows('#reader')"), []);
  await run(`setBounds(readerFilters(), '', '2'); readerFilters().requestSubmit();`);
  assert.deepEqual(await run("return rows('#reader')"), ['below', 'lower']);
  await run(`
    openReaderFilters();
    const form = readerFilters();
    setBounds(form, '', '');
    q('[data-reader-add-filter]', form).click();
    const textRule = q('[data-reader-rule=filters]:nth-child(2)', form);
    change(q('[data-reader-value]', textRule), 'inside');
    form.requestSubmit();
  `);
  assert.deepEqual(await run("return rows('#reader')"), ['inside']);
  await run(`openReaderFilters(); change(q('[data-reader-mode]', readerFilters()), 'or'); readerFilters().requestSubmit();`);
  assert.deepEqual(await run("return rows('#reader')"), rowIds);
  await run(`openReaderFilters(); q('[data-reader-reset]', readerFilters()).click();`);
  assert.deepEqual(await run("return rows('#reader')"), []);
  assert.deepEqual(await run('return sample.tables[0].views[0].options.filters'), saved);
  assert.equal(await run('return persisted.length'), saveCount);
});
