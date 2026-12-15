import test from 'node:test';
import assert from 'node:assert/strict';
import { applySmartDocumentOperations as apply, normalizeSmartDocument, validateSmartRecord } from '../public/core/smart-document.js';
import { formatSmartValue, projectSmartTable } from '../public/core/smart-document-query.js';

const synthetic = `179${'0'.repeat(8)}`;
const fixture = (type = 'phone', unique = true) => ({
  version: 1, activeTableId: 'items', tables: [{ id: 'items', title: '事项',
    fields: [{ id: 'phone', title: '电话', type, unique }],
    records: [{ id: 'a', values: { phone: synthetic } }, { id: 'b', values: { phone: null } }],
    views: [{ id: 'grid', type: 'grid', title: '表格' }],
  }],
});
const update = value => ({ type: 'record:update', tableId: 'items', recordId: 'b', values: { phone: value } });

test('phone fields retain a checked mobile string and use optional uniqueness', () => {
  const original = normalizeSmartDocument(fixture());
  assert.equal(original.tables[0].records[0].values.phone, synthetic);
  const table = original.tables[0];
  assert.equal(validateSmartRecord(table, { phone: synthetic }, { recordId: 'a' }).length, 0);
  assert.throws(() => apply(original, [update(synthetic)]), /不能重复/);
  for (const invalid of ['123', `129${'0'.repeat(8)}`, `+86${synthetic}`, 'ABC' + '0'.repeat(8), Number(synthetic)]) {
    assert.throws(() => apply(original, [update(invalid)]), /11 位|文本/);
  }
  const duplicateAllowed = apply(fixture('phone', false), [update(synthetic)]);
  assert.equal(duplicateAllowed.tables[0].records[1].values.phone, synthetic);
  assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(duplicateAllowed))), duplicateAllowed);
  const { fields, records } = projectSmartTable(duplicateAllowed, { search: synthetic.slice(0, 3) });
  assert.equal(records.length, 2);
  assert.equal(formatSmartValue(fields[0], records[1].values.phone), synthetic);
});

test('conversion between phone and text preserves values and leaves invalid legacy text untouched on failure', () => {
  const retype = type => ({ type: 'field:update', tableId: 'items', fieldId: 'phone', patch: { type } });
  const original = fixture('text');
  const phone = apply(original, [retype('phone')]);
  assert.equal(phone.tables[0].records[0].values.phone, synthetic);
  assert.equal(apply(phone, [retype('text')]).tables[0].records[0].values.phone, synthetic);
  original.tables[0].records[1].values.phone = '001-002';
  assert.throws(() => apply(original, [retype('phone')]), /11 位/);
  assert.deepEqual(original.tables[0].records[1].values, { phone: '001-002' });
  assert.equal(original.tables[0].fields[0].type, 'text');
});
