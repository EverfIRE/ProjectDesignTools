import assert from 'node:assert/strict';
import test from 'node:test';
import { applySmartDocumentOperations, normalizeSmartDocument } from '../public/core/smart-document.js';
import { formatSmartValue, projectSmartTable } from '../public/core/smart-document-query.js';
import { parseSmartInput } from '../public/smart-document-editor-state.js';
import { planFieldBatch } from '../public/smart-document-batch.js';

function fixture() {
  return { version: 1, activeTableId: 'departments', tables: [
    { id: 'departments', title: '部门', fields: [
      { id: 'name', title: '名称', type: 'text' },
      { id: 'team', title: '协作部门', type: 'cascade', cascadeSettings: {
        levelTitles: ['部门', '小组'], showFullPath: false,
        options: [
          { id: 'tech', label: '研发部', children: [{ id: 'tech_platform', label: '平台组', children: [] }] },
          { id: 'design', label: '设计部', children: [{ id: 'design_platform', label: '平台组', children: [] }] },
        ],
      } },
      { id: 'formula', title: '公式', type: 'formula', formula: 'CONCAT("组别：", {team})' },
      { id: 'lookup', title: '查找团队', type: 'lookup', lookupSettings: {
        source: 'match', tableId: 'departments', rules: [{ currentFieldId: 'name', targetFieldId: 'name' }],
        targetFieldId: 'team', aggregation: 'Origin',
      } },
    ], records: [
      { id: 'tech_row', values: { name: '研发项目', team: { path: ['tech', 'tech_platform'] } } },
      { id: 'design_row', values: { name: '设计项目', team: { path: ['design', 'design_platform'] } } },
    ], views: [{ id: 'grid', title: '表格', type: 'grid', options: {} }] },
  ] };
}
const setField = (doc, settings) => applySmartDocumentOperations(doc, [
  { type: 'field:update', tableId: 'departments', fieldId: 'team', patch: { cascadeSettings: settings } },
]);
const setRecord = (doc, team) => applySmartDocumentOperations(doc, [
  { type: 'record:update', tableId: 'departments', recordId: 'tech_row', values: { team } },
]);

test('cascade records store leaf paths, preserving identical labels under different parents', () => {
  const doc = normalizeSmartDocument(fixture());
  const field = doc.tables[0].fields[1];
  assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(doc))), doc);
  assert.equal(formatSmartValue(field, doc.tables[0].records[0].values.team), '平台组');
  assert.deepEqual(parseSmartInput(field, '研发部/平台组'), { path: ['tech', 'tech_platform'] });
  assert.throws(() => parseSmartInput(field, '平台组'), /多个/);
  assert.throws(() => setRecord(doc, { path: ['tech', 'design_platform'] }), /路径/);
  assert.throws(() => setRecord(doc, { path: ['tech'] }), /末级|下级/);
});

test('cascade settings can rename labels while retaining values, with an atomic error for used branches', () => {
  const doc = normalizeSmartDocument(fixture());
  const settings = structuredClone(doc.tables[0].fields[1].cascadeSettings);
  settings.options[0].label = '软件工程部';
  settings.showFullPath = true;
  const changed = setField(doc, settings), { fields, records } = changed.tables[0];
  assert.deepEqual(records[0].values.team, { path: ['tech', 'tech_platform'] });
  assert.equal(formatSmartValue(fields[1], records[0].values.team), '软件工程部/平台组');
  settings.options.shift();
  assert.throws(() => setField(changed, settings), /1 条记录.*重新选择/);
  assert.equal(changed.tables[0].records.length, 2);
  assert.throws(() => setField(doc, { ...settings, levelTitles: ['1', '2', '3', '4', '5'] }), /4/);
  assert.throws(() => setField(doc, {
    ...settings, options: [settings.options[0], { ...settings.options[0], id: 'another' }],
  }), /同级.*重复/);
});

test('cascade query, expressions, lookup and batch can use plain full paths with typed storage intact', () => {
  const doc = fixture();
  const projection = projectSmartTable(doc, { search: '研发部', options: {
    filters: [{ fieldId: 'team', operator: 'contains', value: '平台组' }],
  } });
  assert.equal(projection.filteredCount, 1);
  const value = projection.records[0].values;
  assert.deepEqual(value.team, { path: ['tech', 'tech_platform'] });
  assert.equal(value.formula, '组别：研发部/平台组');
  assert.deepEqual(value.lookup, ['研发部/平台组']);
  assert.equal(planFieldBatch({ document: doc, ...projection }, 'name', '{team}').changes[0].value, '研发部/平台组');
});
