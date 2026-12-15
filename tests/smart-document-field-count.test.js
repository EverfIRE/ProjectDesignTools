import assert from 'node:assert/strict';
import test from 'node:test';
import { applySmartDocumentOperations, normalizeSmartDocument, SMART_DOCUMENT_SCHEMA } from '../public/core/smart-document.js';
import { formatSmartValue, projectSmartTable } from '../public/core/smart-document-query.js';
import { isSmartTransformSource, normalizeSmartTransformSettings } from '../public/core/smart-document-transform.js';

const tableId = 'items';
const targetId = 'linked_items';
const tags = Array.from({ length: 10 }, (_, index) => `选项${index + 1}`);
const countField = (id, sourceFieldId) => ({ id, title: id, type: 'fieldCount', transformSettings: { sourceFieldId } });
const view = { id: 'grid', title: '表格', type: 'grid' };

function fixture() {
  return { version: 1, activeTableId: tableId, tables: [{
    id: tableId, title: '事项', fields: [
      { id: 'title', title: '标题', type: 'text' },
      { id: 'people', title: '联系人', type: 'contact', multipleContacts: true },
      { id: 'tags', title: '标签', type: 'multiSelect', options: tags },
      { id: 'files', title: '附件', type: 'attachment' },
      { id: 'links', title: '手动关联', type: 'recordLink', recordLinkSettings: { tableId: targetId, multiple: true } },
      { id: 'automatic', title: '自动关联', type: 'recordLink', recordLinkSettings: {
        tableId: targetId, mode: 'automatic', multiple: true, rules: [{ currentFieldId: 'title', targetFieldId: 'match' }],
      } },
      countField('people_count', 'people'), countField('tags_count', 'tags'), countField('files_count', 'files'),
      countField('links_count', 'links'), countField('auto_count', 'automatic'),
      { id: 'plus_one', title: '标签加一', type: 'formula', formula: '[@tags_count]+1' },
      { id: 'column_count', title: '筛选后标签总数', type: 'formula', formula: 'SUMIFS([#tags_count],[#tags_count],">=2")' },
    ], records: [
      { id: 'few', values: {
        title: '匹配项', people: [{ id: 'a', name: '甲' }, { id: 'b', name: '乙' }], tags: tags.slice(0, 2),
        files: [{ url: 'local-asset:a_' + '0'.repeat(32), name: '附件一.pdf' }], links: ['r_2', 'r_1'],
      } },
      { id: 'many', values: { title: '较多标签', tags } },
      { id: 'empty', values: { title: '空记录', people: [], tags: [], files: [], links: [] } },
    ], views: [view],
  }, {
    id: targetId, title: '关联事项', fields: [
      { id: 'title', title: '标题', type: 'text' }, { id: 'match', title: '匹配值', type: 'text' },
    ], records: [
      { id: 'r_1', values: { title: '事项一', match: '匹配项' } },
      { id: 'r_2', values: { title: '事项二', match: '匹配项' } },
    ], views: [view],
  }] };
}

const countIds = ['people_count', 'tags_count', 'files_count', 'links_count', 'auto_count'];
const apply = applySmartDocumentOperations;

test('field count settings allow only countable source types and have no mode', () => {
  for (const type of ['contact', 'multiSelect', 'attachment', 'recordLink']) {
    assert.equal(isSmartTransformSource('fieldCount', { type }), true);
  }
  for (const type of ['text', 'select', 'date', 'number', 'lookup', 'fieldCount']) {
    assert.equal(isSmartTransformSource('fieldCount', { type }), false);
  }
  const settings = { sourceFieldId: 'people' };
  assert.deepEqual(normalizeSmartTransformSettings('fieldCount', settings), settings);
  assert.throws(() => normalizeSmartTransformSettings('fieldCount', { ...settings, mode: 'multi' }), /mode/u);
  assert.throws(() => normalizeSmartTransformSettings('fieldCount', { sourceFieldId: 'constructor' }), /来源字段/u);
  const schema = SMART_DOCUMENT_SCHEMA.properties.tables.items.properties.fields.items;
  const branch = schema.allOf.find(item => item.if?.properties?.type?.enum?.includes('fieldCount') && item.then?.properties?.transformSettings);
  assert.deepEqual(branch.then.properties.transformSettings.required, ['sourceFieldId']);
  assert.deepEqual(Object.keys(branch.then.properties.transformSettings.properties), ['sourceFieldId']);
  assert.equal(branch.then.properties.transformSettings.additionalProperties, false);
});

test('field counts project numeric values for all supported inputs and feed formulas and filters', () => {
  const document = normalizeSmartDocument(fixture());
  assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(document))), document);
  assert.ok(document.tables[0].records.every(row => countIds.every(id => row.values[id] === null)));
  const { records, fields, summary } = projectSmartTable(document);
  assert.deepEqual(records.map(row => countIds.map(id => row.values[id])), [[2, 2, 1, 2, 2], [0, 10, 0, 0, 0], [0, 0, 0, 0, 0]]);
  assert.deepEqual(records.map(row => row.values.plus_one), [3, 11, 1]);
  assert.deepEqual(records.map(row => row.values.column_count), [12, 12, 12]);
  assert.deepEqual(summary.tags_count, { count: 3, filled: 3, sum: 12, average: 4, min: 0, max: 10 });
  assert.equal(formatSmartValue(fields.find(field => field.id === 'tags_count'), 0), '0');
  const sorted = projectSmartTable(document, { options: { filters: [{ fieldId: 'tags_count', operator: 'gte', value: 2 }],
    sorts: [{ fieldId: 'tags_count', direction: 'desc' }] } });
  assert.deepEqual(sorted.records.map(row => row.id), ['many', 'few']);
  const empty = projectSmartTable(document, { options: { filters: [{ fieldId: 'tags_count', operator: 'eq', value: 0 }] } });
  assert.deepEqual(empty.records.map(row => row.id), ['empty']);
});

test('field counts recalculate after source changes and reject stored or invalid values', () => {
  const document = normalizeSmartDocument(fixture());
  const changed = apply(document, [
    { type: 'record:remove', tableId: targetId, recordId: 'r_1' },
    { type: 'record:update', tableId, recordId: 'few', values: { people: null, tags: [tags[0]], files: null } },
  ]);
  const counted = projectSmartTable(changed).records[0].values;
  assert.deepEqual(countIds.map(id => counted[id]), [0, 1, 0, 1, 1]);
  assert.throws(() => apply(document, [{ type: 'record:update', tableId, recordId: 'few', values: { tags_count: 7 } }]), /计算|直接编辑/u);
  const forged = fixture();
  forged.tables[0].records[0].values.tags_count = 7;
  assert.throws(() => normalizeSmartDocument(forged), /计算|手填/u);
  for (const sourceFieldId of ['title', 'match', 'tags_count']) {
    assert.throws(() => apply(document, [{ type: 'field:update', tableId, fieldId: 'tags_count',
      patch: { transformSettings: { sourceFieldId } } }]), /来源字段/u);
  }
  assert.throws(() => apply(document, [{ type: 'field:remove', tableId, fieldId: 'tags' }]), /来源字段/u);
});
