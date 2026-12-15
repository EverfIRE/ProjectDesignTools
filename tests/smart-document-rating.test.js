import test from 'node:test';
import assert from 'node:assert/strict';
import { applySmartDocumentOperations, createSmartDocument, normalizeSmartDocument, SMART_DOCUMENT_SCHEMA } from '../public/core/smart-document.js';
import { formatSmartValue, projectSmartTable } from '../public/core/smart-document-query.js';
import { convertWpsDbsheetSnapshot } from '../public/core/wps-dbsheet-import.js';
import { launchChromium, connectCDP } from '../server/render-cdp.js';
import { hostSmartDocument } from './helpers/smart-document-fixture.js';

const rating = { id: 'score', title: '等级', type: 'rating' };
const changeMaximum = (table, ratingMaximum) => ({ type: 'field:update', tableId: table.id, fieldId: rating.id, patch: { ratingMaximum } });

function fixture() {
  const doc = createSmartDocument();
  const table = doc.tables[0];
  table.fields.push(rating, { id: 'weighted', title: '双倍评分', type: 'formula', formula: '[score]*2' });
  table.records = [
    { id: 'high', values: { [rating.id]: 5 } },
    { id: 'low', values: { [rating.id]: 2 } },
    { id: 'zero', values: { [rating.id]: 0 } },
    { id: 'empty', values: { [rating.id]: null } },
  ];
  return doc;
}

test('ratings preserve zero and the default five stars as numeric values for calculation and sorting', () => {
  const doc = normalizeSmartDocument(fixture());
  const projected = projectSmartTable(doc, { options: { sorts: [{ fieldId: 'score', direction: 'asc' }] } });
  assert.deepEqual(projected.records.map(record => [record.id, record.values.score]), [['zero', 0], ['low', 2], ['high', 5], ['empty', null]]);
  assert.deepEqual(projected.records.slice(0, 3).map(record => record.values.weighted), [0, 4, 10]);
  assert.deepEqual(projected.summary.score, { count: 4, filled: 3, sum: 7, average: 7 / 3, min: 0, max: 5 });
  assert.equal(formatSmartValue(rating, 2), '★★☆☆☆');
  assert.equal(formatSmartValue(rating, 0), '☆☆☆☆☆');
  assert.equal(formatSmartValue({ ...rating, ratingMaximum: 3 }, 2), '★★☆');
});

test('rating maximum is validated and existing values cannot be clamped during a field update', () => {
  const source = fixture(), table = source.tables[0];
  assert.equal(SMART_DOCUMENT_SCHEMA.properties.tables.items.properties.fields.items.properties.ratingMaximum.maximum, 5);
  assert.throws(() => applySmartDocumentOperations(source, [changeMaximum(table, 6)]), /1–5/);
  assert.throws(() => applySmartDocumentOperations(source, [changeMaximum(table, 4)]), /现有|已有/);
  assert.equal(source.tables[0].records[0].values.score, 5);
  const changeRank = { type: 'record:update', tableId: table.id, recordId: 'high', values: { score: '3' } };
  const updated = applySmartDocumentOperations(source, [changeRank, changeMaximum(table, 3)]);
  assert.equal(updated.tables[0].fields.find(field => field.id === 'score').ratingMaximum, 3);
  assert.equal(updated.tables[0].records[0].values.score, 3);
  for (const value of [-1, 1.5, 4]) {
    assert.throws(() => applySmartDocumentOperations(updated, [{ ...changeRank, values: { score: value } }]), /0–3/);
  }
  const converted = applySmartDocumentOperations(updated, [{ type: 'field:update', tableId: table.id, fieldId: 'score', patch: { type: 'number' } }]);
  assert.equal(Object.hasOwn(converted.tables[0].fields.find(field => field.id === 'score'), 'ratingMaximum'), false);
  assert.equal(converted.tables[0].records[0].values.score, 3);
});

test('WPS rating snapshots preserve the documented max, zero, and integer records', () => {
  const field = { id: 'B', name: '等级', type: 'Rating', data: { max: 3 } };
  const snapshot = {
    format: 'wenshu-wps-dbsheet-snapshot', version: 1, name: '等级测试',
    schema: { sheets: [{ id: 3, name: '数据表', sheet_type: 'xlEtDataBaseSheet', records_count: 2,
      fields: [field], views: [{ id: 'A', name: '表格视图', type: 'Grid', records_count: 2 }] }] },
    recordsBySheet: { 3: [{ id: 'R1', fields: '{"B":3}' }, { id: 'R2', fields: '{"B":0}' }] },
  };
  const table = convertWpsDbsheetSnapshot(snapshot).tables[0];
  const nativeField = table.fields[0];
  assert.equal(nativeField.type, 'rating');
  assert.equal(nativeField.ratingMaximum, 3);
  assert.deepEqual(table.records.map(record => record.values[nativeField.id]), [3, 0]);

  for (const value of ['"3"', '4', '1.5']) {
    snapshot.recordsBySheet[3][0].fields = `{"B":${value}}`;
    assert.throws(() => convertWpsDbsheetSnapshot(snapshot), /等级.*整数/);
  }
  snapshot.recordsBySheet[3][0].fields = '{"B":3}';
  field.data = { maximum: 3 };
  assert.throws(() => convertWpsDbsheetSnapshot(snapshot), /未识别的 data 设置 maximum/);
});

const executable = process.env.WENSHU_TEST_BROWSER_PATH;
test('business field settings, grid, record details, form and reader use real star ratings', { skip: !executable, timeout: 60000 }, async t => {
  const host = await hostSmartDocument();
  let browser, cdp;
  t.after(async () => { cdp?.close(); await browser?.dispose(); await host.close(); });
  browser = await launchChromium({ executable });
  cdp = await connectCDP(browser.webSocketUrl);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  async function evaluate(code) {
    const result = await cdp.send('Runtime.evaluate', {
      expression: `(async () => {${code}})()`, awaitPromise: true, returnByValue: true,
    }, sessionId);
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  }
  await cdp.send('Page.navigate', { url: host.url }, sessionId);
  for (let tries = 0; tries < 100 && !await evaluate('return window.ready'); tries++) await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(await evaluate('return window.ready'), true);
  await evaluate(`
    window.fieldSettings = () => document.querySelector('[data-panel-form]');
    window.clickWithin = (root, query) => root.querySelector(query).click();
    clickWithin(document, '[data-action=field-add]');
  `);
  for (let tries = 0; tries < 100 && !await evaluate('return Boolean(fieldSettings())'); tries++) await new Promise(resolve => setTimeout(resolve, 20));
  await evaluate("clickWithin(fieldSettings(), '[data-field-type-toggle]')");
  assert.equal(await evaluate('return fieldSettings().querySelector("[data-choose-type=rating]")?.closest("[data-type-group]").querySelector("h4").textContent'), '业务');
  assert.deepEqual(await evaluate(`
    clickWithin(fieldSettings(), '[data-choose-type=rating]');
    const control = fieldSettings().elements.ratingMaximum;
    return [control.value, [...control.options].map(option => option.value)];
  `), ['5', ['5', '4', '3', '2', '1']]);
  await evaluate(`
    fieldSettings().elements.title.value = '任务等级';
    fieldSettings().elements.ratingMaximum.value = '3';
    fieldSettings().requestSubmit();
  `);
  for (let tries = 0; tries < 100 && await evaluate('return Boolean(fieldSettings())'); tries++) await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(await evaluate('return await editor.save()'), true);
  await evaluate(`
    window.score = persisted.at(-1).tables[0].fields.find(field => field.type === 'rating');
    window.ratingCell = (scope, attribute) => document.querySelector(scope+' [data-rating-value]['+attribute+'='+score.id+']').parentElement;
    window.mark = (scope, attribute, value) => clickWithin(ratingCell(scope, attribute), '[data-rating-star="'+value+'"]');
    mark('tbody [data-record-row=a]', 'data-cell-field', 3);
  `);
  assert.deepEqual(await evaluate('return [score.ratingMaximum, ratingCell("tbody [data-record-row=a]", "data-cell-field").querySelectorAll("[data-rating-filled=true]").length]'), [3, 3]);
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.equal(await evaluate('return persisted.at(-1).tables[0].records[0].values[score.id]'), 3);
  await evaluate(`
    clickWithin(document, 'tbody [data-record-row=a] [data-action=record-menu]');
    clickWithin(fieldSettings(), '[data-action=record-detail]');
  `);
  for (let tries = 0; tries < 100 && !await evaluate('return Boolean(document.querySelector(".sd-record-detail"))'); tries++) await new Promise(resolve => setTimeout(resolve, 20));
  await evaluate(`
    const star = ratingCell('.sd-record-detail', 'data-cell-field').querySelector('[data-rating-star="3"]');
    star.focus();
    star.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));
  `);
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.equal(await evaluate('return persisted.at(-1).tables[0].records[0].values[score.id]'), 2);

  await evaluate("clickWithin(document, '[data-select-view=form]')");
  for (let tries = 0; tries < 100 && !await evaluate('return Boolean(document.querySelector("[data-record-form]"))'); tries++) await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(await evaluate(`
    const control = ratingCell('[data-record-form]', 'data-form-field');
    control.closest('label').firstElementChild.click();
    return control.querySelector('[data-rating-value]').value;
  `), '', 'clicking the form field title does not select a star');
  await evaluate(`
    const form = document.querySelector('[data-record-form]');
    form.querySelector('[data-form-field=title]').value = '评分表单';
    mark('[data-record-form]', 'data-form-field', 1);
    mark('[data-record-form]', 'data-form-field', 1);
    form.requestSubmit();
  `);
  for (let tries = 0; tries < 100 && await evaluate('return Boolean(document.querySelector("[data-form-field=title]").value)'); tries++) await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(await evaluate('return await editor.save()'), true);
  assert.equal(await evaluate('return persisted.at(-1).tables[0].records.at(-1).values[score.id]'), 0);
  await evaluate('showReader()');
  assert.deepEqual(await evaluate(`
    const cell = document.querySelector('#reader [data-record-row=a] [data-rating-readonly]');
    return [cell.getAttribute('aria-label'), cell.querySelectorAll('[data-rating-filled=true]').length, cell.querySelectorAll('button').length];
  `), ['2 / 3 星', 2, 0]);
});
