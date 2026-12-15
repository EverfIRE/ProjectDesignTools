import test from 'node:test';
import assert from 'node:assert/strict';
import { applySmartDocumentOperations as apply, normalizeSmartDocument } from '../public/core/smart-document.js';

function fixture() {
  return normalizeSmartDocument({ version: 1, activeTableId: 'table', tables: [{
    id: 'table', title: '任务',
    fields: [
      { id: 'name', title: '任务', type: 'text' },
      { id: 'status', title: '状态', type: 'select', options: ['甲', '乙'], defaultValue: '甲', optionColors: [{ value: '甲', color: '#e3f2fd' }] },
      { id: 'tags', title: '标签', type: 'multiSelect', options: ['甲', '乙', '丙'], defaultValue: ['乙', '甲'], optionColors: [{ value: '甲', color: '#d9efea' }, { value: '乙', color: '#fdf0de' }] },
    ],
    records: [
      { id: 'a', values: { name: '甲', status: '甲', tags: ['乙', '甲'] } },
      { id: 'b', values: { name: '乙', status: '乙', tags: ['乙'] } },
    ],
    views: [{ id: 'grid', title: '总表', type: 'grid', options: {
      filters: [
        { fieldId: 'status', operator: 'eq', value: '甲' },
        { fieldId: 'tags', operator: 'in', value: ['乙', '甲'] },
        { fieldId: 'tags', operator: 'eq', value: ['乙', '甲'] },
        { fieldId: 'status', operator: 'contains', value: '甲' },
        { fieldId: 'name', operator: 'eq', value: '甲' },
      ],
      conditionalFormats: [
        { id: 'status_color', fieldId: 'status', operator: 'ne', value: '甲', color: '#ececec' },
        { id: 'tags_color', fieldId: 'tags', operator: 'notIn', value: ['甲'], color: '#abcded' },
      ],
    } }],
  }] });
}

const editChoices = (fieldId, options, choiceChanges) => ({
  type: 'field:update', tableId: 'table', fieldId, patch: { options }, choiceChanges,
});

test('choice renames migrate cells, defaults, colors and exact rules in one operation', () => {
  const before = fixture();
  const { tables: [after] } = apply(before, [
    editChoices('status', ['乙', '甲'], [{ from: '甲', to: '乙' }, { from: '乙', to: '甲' }]),
    editChoices('tags', ['新甲', '乙', '丙'], [{ from: '甲', to: '新甲' }]),
  ]);
  assert.deepEqual(after.records.map(record => record.values.status), ['乙', '甲']);
  assert.deepEqual(after.records[0].values.tags, ['乙', '新甲']);
  assert.deepEqual(after.fields[1].optionColors, [{ value: '乙', color: '#e3f2fd' }]);
  assert.equal(after.fields[1].defaultValue, '乙');
  assert.deepEqual(after.fields[2].defaultValue, ['乙', '新甲']);
  assert.deepEqual(after.views[0].options.filters.map(rule => rule.value), ['乙', ['乙', '新甲'], ['乙', '新甲'], '甲', '甲']);
  assert.deepEqual(after.views[0].options.conditionalFormats.map(rule => rule.value), ['乙', ['新甲']]);
  assert.equal(before.tables[0].records[0].values.status, '甲');
});

test('explicit choice deletion clears only removed values and exact references', () => {
  const { tables: [table] } = apply(fixture(), [
    editChoices('status', ['乙'], [{ from: '甲', to: null }]),
    editChoices('tags', ['乙', '丙'], [{ from: '甲', to: null }]),
  ]);
  assert.deepEqual(table.records.map(record => record.values.status), [null, '乙']);
  assert.deepEqual(table.records.map(record => record.values.tags), [['乙'], ['乙']]);
  assert.equal(table.fields[1].defaultValue, null);
  assert.deepEqual(table.fields[1].optionColors, []);
  assert.deepEqual(table.fields[2].defaultValue, ['乙']);
  assert.deepEqual(table.fields[2].optionColors, [{ value: '乙', color: '#fdf0de' }]);
  assert.deepEqual(table.views[0].options.filters.map(rule => rule.value), [['乙'], ['乙'], '甲', '甲']);
  assert.deepEqual(table.views[0].options.conditionalFormats, []);
});

test('unsafe required, unique and ambiguous changes reject the entire draft', () => {
  const before = fixture();
  const required = structuredClone(before);
  required.tables[0].fields[1].required = true;
  assert.throws(() => apply(required, [editChoices('status', ['乙'], [{ from: '甲', to: null }])]), /必填/);
  const unique = structuredClone(before);
  unique.tables[0].fields[2].unique = true;
  assert.throws(() => apply(unique, [editChoices('tags', ['乙', '丙'], [{ from: '甲', to: null }])]), /重复/);
  assert.throws(() => apply(before, [editChoices('status', ['乙'], [{ from: '甲', to: '乙' }])]), /不能合并/);
  assert.throws(() => apply(before, [editChoices('status', ['乙', '丙'], [])]), /明确/);
  assert.deepEqual(required.tables[0].records[0].values.status, '甲');
  assert.deepEqual(unique.tables[0].records[0].values.tags, ['乙', '甲']);
  assert.deepEqual(before, fixture());
});
