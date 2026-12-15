import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSmartDocument, applySmartDocumentOperations } from '../public/core/smart-document.js';
import { projectSmartTable } from '../public/core/smart-document-query.js';

const fixture = () => ({
  version: 1, activeTableId: 'table', tables: [{
    id: 'table', title: '在途项目',
    fields: ['a', 'b', 'c', 'd'].map(id => ({ id, title: id, type: 'text' })),
    records: [], views: [
      { id: 'one', title: '核对', type: 'grid', options: {
        fieldOrder: ['c', 'b', 'a', 'd'], hiddenFieldIds: ['b'], freezeThroughFieldId: 'b',
      } },
      { id: 'two', title: '完整', type: 'grid', options: {} },
    ],
  }],
});

test('freezing follows view order and remains scoped to the view when its boundary is hidden', () => {
  const doc = normalizeSmartDocument(fixture());
  assert.equal(doc.tables[0].views[0].options.freezeThroughFieldId, 'b');
  assert.deepEqual(projectSmartTable(doc).frozenFieldIds, ['c']);
  assert.deepEqual(projectSmartTable(doc, { viewId: 'two' }).frozenFieldIds, []);
  assert.deepEqual(projectSmartTable(doc, { options: { hiddenFieldIds: [] } }).frozenFieldIds, ['c', 'b']);
});

test('removing a freeze boundary clears it and invalid references fail before applying', () => {
  const doc = normalizeSmartDocument(fixture());
  const after = applySmartDocumentOperations(doc, [{ type: 'field:remove', tableId: 'table', fieldId: 'b' }]);
  assert.equal(after.tables[0].views[0].options.freezeThroughFieldId, undefined);
  assert.equal(doc.tables[0].views[0].options.freezeThroughFieldId, 'b');
  assert.throws(() => normalizeSmartDocument({
    ...doc, tables: doc.tables.map(table => ({ ...table, views: [{ ...table.views[0], options: { freezeThroughFieldId: 'missing' } }] })),
  }), /字段不存在/);
});

test('an explicit field-menu option sort follows choice order and keeps blanks last in both directions', () => {
  const doc = fixture(), table = doc.tables[0];
  Object.assign(table.fields[0], { type: 'select', options: ['Zulu', 'Alpha'] });
  table.records = [
    { id: 'alpha', values: { a: 'Alpha' } }, { id: 'empty', values: {} }, { id: 'zulu', values: { a: 'Zulu' } },
  ];
  const ids = (direction, optionOrder) => projectSmartTable(doc, { viewId: 'two', options: {
    sorts: [{ fieldId: 'a', direction, ...optionOrder && { optionOrder } }],
  } }).records.map(record => record.id);
  assert.deepEqual(ids('asc', false), ['alpha', 'zulu', 'empty']);
  assert.deepEqual(ids('asc', true), ['zulu', 'alpha', 'empty']);
  assert.deepEqual(ids('desc', true), ['alpha', 'zulu', 'empty']);
  assert.deepEqual(table.fields[0].options, ['Zulu', 'Alpha']);
});

test('a field header color persists in its own view and is cleared with the field', () => {
  const doc = fixture();
  doc.tables[0].views[0].options.headerColors = { c: '#3e4758' };
  const normalized = normalizeSmartDocument(doc);
  assert.deepEqual(projectSmartTable(normalized).view.options.headerColors, { c: '#3e4758' });
  assert.equal(projectSmartTable(normalized, { viewId: 'two' }).view.options.headerColors, undefined);
  const removed = applySmartDocumentOperations(normalized, [{ type: 'field:remove', tableId: 'table', fieldId: 'c' }]);
  assert.deepEqual(removed.tables[0].views[0].options.headerColors, {});
  doc.tables[0].views[0].options.headerColors.c = 'url(https://example.invalid/)';
  assert.throws(() => normalizeSmartDocument(doc), /标题颜色/);
});
