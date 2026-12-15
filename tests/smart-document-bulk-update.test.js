import test from 'node:test';
import assert from 'node:assert/strict';
import { applySmartDocumentOperations, createSmartDocument, normalizeSmartDocument } from '../public/core/smart-document.js';

test('per-record and uniform bulk updates validate their input and remain atomic', () => {
  const input = createSmartDocument();
  const table = input.tables[0];
  table.fields = [{ id:'name', title:'名称', type:'text' }];
  table.records = [{ id:'one', values:{ name:'原甲' } }, { id:'two', values:{ name:'原乙' } }];
  const document = normalizeSmartDocument(input);
  const command = { type:'record:updateMany', tableId:table.id };
  const first = { recordId:'one', values:{ name:'新甲' } };
  const second = { recordId:'two', values:{ name:'新乙' } };
  const labels = result => result.tables[0].records.map(record => record.values.name);
  assert.deepEqual(labels(applySmartDocumentOperations(document, [{ ...command, records:[first,second] }])), ['新甲','新乙']);
  assert.deepEqual(labels(applySmartDocumentOperations(document, [{ ...command, recordIds:['one','two'], values:{ name:'统一' } }])), ['统一','统一']);
  assert.throws(() => applySmartDocumentOperations(document, [{ ...command, records:[first], recordIds:['one'] }]), /统一值或逐行值/);
  assert.throws(() => applySmartDocumentOperations(document, [{ ...command, records:[first], values:first.values }]), /统一值或逐行值/);
  assert.throws(() => applySmartDocumentOperations(document, [{ ...command, records:[first,first] }]), /标识不能重复/);
  assert.throws(() => applySmartDocumentOperations(document, [{ ...command, records:[first,{ ...second, recordId:'missing' }] }]), /记录不存在/);
  assert.throws(() => applySmartDocumentOperations(document, [{ ...command, records:[first,{ ...second, values:{ wrong:'无效' } }] }]), /wrong|未知/);
  assert.deepEqual(labels(document), ['原甲','原乙']);
});
