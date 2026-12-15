import assert from 'node:assert/strict';
import test from 'node:test';
import { applySmartDocumentOperations, coerceSmartValue, normalizeSmartDocument, validateSmartRecord } from '../public/core/smart-document.js';
import { formatSmartValue, projectSmartTable } from '../public/core/smart-document-query.js';
import { convertWpsFields, convertWpsRecordValues } from '../public/core/wps-dbsheet-fields.js';
import { planFieldBatch } from '../public/smart-document-batch.js';

const address = 'https://project.example/resources';
const label = '内部资料';
const field = { id: 'url', title: '资料', type: 'url', defaultValue: address };
const document = {
  version: 1, activeTableId: 't', tables: [{ id: 't', title: '资料', fields: [field],
    records: [{ id: 'a', values: { url: address } }], views: [{ id: 'g', title: '表格', type: 'grid', options: {} }],
  }],
};
const update = (value, input = document) => applySmartDocumentOperations(input, [
  { type: 'record:update', tableId: 't', recordId: 'a', values: { url: value } },
]);

test('labeled links round-trip and retain legacy address values and defaults', () => {
  const legacy = normalizeSmartDocument(document);
  assert.equal(legacy.tables[0].records[0].values.url, address);
  assert.equal(legacy.tables[0].fields[0].defaultValue, address);
  const saved = update({ address, label });
  assert.deepEqual(saved.tables[0].records[0].values.url, { address, label });
  assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(saved))), saved);
  assert.equal(formatSmartValue(field, saved.tables[0].records[0].values.url), label);
  for (const search of ['内部', 'resources']) assert.equal(projectSmartTable(saved, { search }).filteredCount, 1);
  assert.equal(projectSmartTable(saved, { options: { filters: [{ fieldId: 'url', operator: 'eq', value: address }] } }).filteredCount, 1);
  assert.equal(update({ address, label: '' }, saved).tables[0].records[0].values.url, address);
});

test('link settings enforce button length, link protocols and unique addresses', () => {
  const settings = urlButtonText => applySmartDocumentOperations(document, [
    { type: 'field:update', tableId: 't', fieldId: 'url', patch: { urlButtonText, unique: true } },
  ]);
  const withButton = settings('打开资料');
  assert.equal(withButton.tables[0].fields[0].urlButtonText, '打开资料');
  assert.throws(() => settings('甲乙丙丁戊己庚辛壬癸子'), /10/);
  assert.throws(() => coerceSmartValue(field, { address: 'javascript:alert(1)', label }), /http/);
  assert.throws(() => coerceSmartValue(field, { address, label: {} }), /文本/);
  assert.equal(validateSmartRecord(withButton.tables[0], { url: { address, label } })[0].code, 'unique');
});

test('WPS Url import preserves link labels and per-field buttons', () => {
  const issues = [];
  const context = { fieldId: id => id, issue: issue => issues.push(issue) };
  const source = [{ id: 'url', name: '网站', type: 'Url', data: { display_text: '访问网站' } }];
  assert.deepEqual(convertWpsFields(source, context), [{ id: 'url', title: '网站', type: 'url', urlButtonText: '访问网站' }]);
  for (const value of [{ address, display: label }, [{ address, displayText: label }]]) {
    assert.deepEqual(convertWpsRecordValues({ id: 'a', fields: { url: value } }, source, context), { url: { address, label } });
  }
  assert.deepEqual(issues, []);
});

test('batch expressions keep the original URL text behavior and preserve a label when the address is unchanged', () => {
  const input = structuredClone(document);
  input.tables[0].fields.push({ id: 'summary', title: '摘要', type: 'text' });
  const saved = update({ address, label }, input);
  const table = saved.tables[0];
  const context = { document: saved, table, view: table.views[0] };
  assert.equal(planFieldBatch(context, 'summary', 'CONCAT("网址 ", {url})').changes[0].value, `网址 ${address}`);
  assert.deepEqual(planFieldBatch(context, 'url', '{url}').operations, []);
});
