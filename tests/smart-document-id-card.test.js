import test from 'node:test';
import assert from 'node:assert/strict';
import { applySmartDocumentOperations as apply, normalizeSmartDocument } from '../public/core/smart-document.js';
import { formatSmartValue, projectSmartTable } from '../public/core/smart-document-query.js';

// 110000 is a province-level code, so these numbers cannot identify a person under GB 11643.
const synthetic = '11000020000229018X';
const fixture = (type = 'idCard', unique = true) => ({
  version: 1, activeTableId: 'items', tables: [{ id: 'items', title: '事项',
    fields: [{ id: 'card', title: '身份证', type, unique }],
    records: [{ id: 'a', values: { card: synthetic } }, { id: 'b', values: { card: null } }],
    views: [{ id: 'grid', type: 'grid', title: '表格' }],
  }],
});
const update = value => ({ type: 'record:update', tableId: 'items', recordId: 'b', values: { card: value } });
const retype = type => ({ type: 'field:update', tableId: 'items', fieldId: 'card', patch: { type } });

test('ID fields preserve strings and use the birthday, province prefix and checksum to validate values', () => {
  const source = normalizeSmartDocument(fixture());
  assert.equal(source.tables[0].records[0].values.card, synthetic);
  const accepted = apply(fixture('idCard', false), [update(synthetic.toLowerCase())]);
  assert.equal(accepted.tables[0].records[1].values.card, synthetic);
  assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(accepted))), accepted);
  const { fields, records } = projectSmartTable(accepted, { search: synthetic.slice(-5) });
  assert.equal(records.length, 2);
  assert.equal(formatSmartValue(fields[0], records[0].values.card), synthetic);
  for (const [invalid, message] of [
    ['110000000229018', /18 位/], ['AA00TEST', /18 位/], [Number(synthetic.slice(0, -1)), /文本/],
    ['110000300202280013', /生日无效/], ['110000200102290013', /生日无效/],
    ['99000020000229001X', /地区代码无效/], ['110000200002290180', /校验码无效/],
    [synthetic.toLowerCase(), /不能重复/],
  ]) assert.throws(() => apply(source, [update(invalid)]), message);
});

test('converting imported text to an ID field retains stable field IDs and rolls back invalid data', () => {
  const source = fixture('text');
  const converted = apply(source, [retype('idCard')]);
  assert.equal(converted.tables[0].fields[0].id, 'card');
  assert.equal(apply(converted, [retype('text')]).tables[0].records[0].values.card, synthetic);
  source.tables[0].records[1].values.card = '000000000000000';
  assert.throws(() => apply(source, [retype('idCard')]), /18 位/);
  assert.equal(source.tables[0].records[1].values.card, '000000000000000');
  assert.equal(source.tables[0].fields[0].type, 'text');
});
