import test from 'node:test';
import assert from 'node:assert/strict';
import { applySmartDocumentOperations, normalizeSmartDocument } from '../public/core/smart-document.js';
import { projectSmartTable } from '../public/core/smart-document-query.js';
import { createResource } from '../public/core/resources.js';
import { exportStandaloneResource, parseStandaloneResourceFile } from '../public/resource-import.js';
import { extractWpsAutoNumbering, readWpsAutoNumberFormat, readWpsAutoNumberOrdinal } from '../public/core/wps-dbsheet-auto-number.js';

const sourceFormat = '000000';
const fields = [
  { id: 'name', title: '名称', type: 'text' },
  { id: 'serial', title: '编号', type: 'numbering', numberingFormat: { mode: 'simple', digits: 6 } },
];
const row = (id, ordinal) => ({ id, values: { name: id, serial: ordinal } });
const tableId = 'items';

function documentFor(fields, records, numbering) {
  return normalizeSmartDocument({ version: 1, activeTableId: tableId, tables: [{
    id: tableId, title: '编号示例', fields, records, ...(numbering ? { numbering } : {}),
    views: [{ id: 'grid', type: 'grid', title: '表格' }],
  }] });
}

function displayedNumbers(document) {
  return projectSmartTable(document).records.map(({ id, values }) => [id, values.serial]);
}

test('AutoNumber accepts documented raw integers and exact padded strings', () => {
  assert.deepEqual(readWpsAutoNumberFormat(sourceFormat), { mode: 'simple', digits: 6 });
  assert.deepEqual(readWpsAutoNumberFormat('00000000'), { mode: 'simple', digits: 8 });
  assert.deepEqual(readWpsAutoNumberFormat('000'), { mode: 'custom', parts: [{ type: 'sequence', digits: 3 }] });
  for (const [value, ordinal] of [[2, 2], ['000001', 1], ['1000023', 1000023], [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER]]) {
    assert.equal(readWpsAutoNumberOrdinal(value, sourceFormat), ordinal);
  }
  for (const value of ['0000001', '2', '000001 ', '+000001', '1.0', '1e6', 0, -1, 1.5, null, 9007199254740992, '9007199254740993']) {
    assert.throws(() => readWpsAutoNumberOrdinal(value, sourceFormat), /自动编号|自增编号/);
  }
  for (const mask of [null, undefined, '', 'General', '0;0', '#,##0', '000-000', '0'.repeat(13)]) {
    assert.throws(() => readWpsAutoNumberFormat(mask), /格式/);
  }
});

test('imported ordinal gaps and ordering survive native export, moves, deletion and future allocation', () => {
  const importedRows = [row('c', 1000023), row('b', 9), row('a', 3)];
  const result = extractWpsAutoNumbering(fields, importedRows);
  assert.deepEqual(result.numbering.serial, { last: 1000023, assignments: { c: 1000023, b: 9, a: 3 } });
  assert.equal(importedRows[0].values.serial, 1000023);
  assert.equal(Object.hasOwn(result.records[0].values, 'serial'), false);
  assert.match(result.warning, /最大.*已删除/);
  let document = documentFor(fields, result.records, result.numbering);
  assert.deepEqual(displayedNumbers(document), [['c', '1000023'], ['b', '000009'], ['a', '000003']]);
  const resource = createResource('smartTable', { name: '自动编号示例', smartTable: document });
  const reopened = parseStandaloneResourceFile('编号.json', exportStandaloneResource(resource));
  assert.deepEqual(reopened.smartTable, document);
  document = applySmartDocumentOperations(reopened.smartTable, [{ type: 'record:move', tableId, recordId: 'a', index: 0 }]);
  assert.deepEqual(displayedNumbers(document), [['a', '000003'], ['c', '1000023'], ['b', '000009']]);
  document = applySmartDocumentOperations(document, [
    { type: 'record:remove', tableId, recordIds: ['c'] },
    { type: 'record:add', tableId, record: { id: 'new', values: { name: '新记录' } } },
  ]);
  assert.deepEqual(displayedNumbers(document), [['a', '000003'], ['b', '000009'], ['new', '1000024']]);
});

test('incomplete and duplicate snapshots fail before native normalization can invent ordinals', () => {
  assert.throws(() => extractWpsAutoNumbering(fields, [row('a', 2), row('b', undefined)]), /缺少|完整/);
  assert.throws(() => extractWpsAutoNumbering(fields, [row('a', 2), row('b', 2)]), /重复/);
  assert.throws(() => extractWpsAutoNumbering(fields, [row('a', null)]), /缺少|完整/);
  const empty = extractWpsAutoNumbering(fields, []);
  assert.deepEqual(empty.numbering.serial, { last: 0, assignments: {} });
  assert.match(empty.warning, /已删除/);
  const withoutNumbering = [{ id: 'a', values: { name: 'A' } }];
  assert.deepEqual(extractWpsAutoNumbering(fields.slice(0, 1), withoutNumbering), { records: withoutNumbering });
  const old = documentFor(fields, withoutNumbering);
  assert.deepEqual(displayedNumbers(normalizeSmartDocument(JSON.parse(JSON.stringify(old)))), [['a', '000001']]);
});
