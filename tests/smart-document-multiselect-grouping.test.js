import test from 'node:test';
import assert from 'node:assert/strict';
import { projectSmartTable } from '../public/core/smart-document-query.js';
import { renderSmartBody } from '../public/smart-document-render.js';

const fixture = () => ({ version: 1, activeTableId: 't', tables: [{
  id: 't', title: '任务', fields: [
    { id: 'name', title: '名称', type: 'text' },
    { id: 'tags', title: '标签', type: 'multiSelect', options: ['A', 'B', 'C'] },
    { id: 'team', title: '小组', type: 'select', options: ['1', '2'] },
    { id: 'amount', title: '数量', type: 'number' },
  ], records: [
    { id: 'one', values: { name: '双标签', tags: ['B', 'A'], team: '1', amount: 4 } },
    { id: 'two', values: { name: '单标签', tags: ['A'], team: '2', amount: 2 } },
    { id: 'three', values: { name: '未填写', tags: [], team: '1', amount: 1 } },
  ], views: [{ id: 'grid', title: '表格', type: 'grid', options: { groups: [{ fieldId: 'tags', direction: 'asc' }] } }],
}] });
const labelsAndIds = groups => groups.map(group => [group.label, group.records.map(record => record.id)]);

test('grid grouping repeats a multi-select record in each chosen option and totals each record once', () => {
  const result = projectSmartTable(fixture());
  assert.deepEqual(labelsAndIds(result.groups), [['A', ['one', 'two']], ['B', ['one']], ['未分组', ['three']]]);
  assert.deepEqual(result.groups.map(group => group.count), [2, 1, 1]);
  assert.equal(result.filteredCount, 3);
  assert.equal(result.summary.amount.sum, 7);
});

test('nested option groups keep their own members, direction, stable keys and filtered row order', () => {
  const doc = fixture(), table = doc.tables[0];
  table.fields.push({ id: 'regions', title: '区域', type: 'multiSelect', options: ['X', 'Y'] });
  table.records[0].values.regions = ['X', 'Y'];
  table.records[1].values.regions = ['X'];
  const options = {
    groups: [{ fieldId: 'tags', direction: 'desc' }, { fieldId: 'regions', direction: 'asc' }],
    filters: [{ fieldId: 'amount', operator: 'gte', value: 2 }], recordOrder: ['two', 'one', 'three'],
  };
  const result = projectSmartTable(doc, { options });
  assert.deepEqual(labelsAndIds(result.groups), [['B', ['one']], ['A', ['two', 'one']]]);
  assert.deepEqual(labelsAndIds(result.groups[0].children), [['X', ['one']], ['Y', ['one']]]);
  assert.deepEqual(labelsAndIds(result.groups[1].children), [['X', ['two', 'one']], ['Y', ['one']]]);
  assert.equal(result.summary.amount.sum, 6);
  const single = projectSmartTable(doc, { search: '双标签', options });
  assert.deepEqual(single.groups.map(group => group.key), result.groups.map(group => group.key));
  assert.deepEqual(single.groups[1].children.map(group => group.key), result.groups[1].children.map(group => group.key));
  table.views.push({ id: 'gantt', type: 'gantt', title: '甘特', options });
  assert.deepEqual(labelsAndIds(projectSmartTable(doc, { viewId: 'gantt' }).groups), [['B、A', ['one']], ['A', ['two']]]);
});

test('collapsing a parent hides its child in all option groups without changing either group counts or totals', () => {
  const doc = fixture(), table = doc.tables[0];
  table.records[1].parentId = 'one';
  table.records[1].values.tags = ['A', 'B'];
  const { html, projection } = renderSmartBody(doc, { editable: false, preview: true, collapsedParents: new Set(['one']) });
  assert.equal((html.match(/data-record-row="one"/g) ?? []).length, 2);
  assert.doesNotMatch(html, /data-record-row="two"/);
  assert.deepEqual(projection.groups.map(group => group.count), [2, 2, 1]);
  assert.equal(projection.filteredCount, 3);
});

function expansionFixture(levels, optionCount) {
  const doc = fixture(), [table] = doc.tables;
  table.records.length = 1;
  table.views[0].options.groups = [];
  const options = Array.from({ length: optionCount }, (_, index) => `选项${index}`);
  for (let i = 0; i < levels; i++) {
    const id = `choice_${i}`;
    table.fields.push({ id, title: id, type: 'multiSelect', options });
    table.records[0].values[id] = options;
    table.views[0].options.groups.push({ fieldId: id, direction: 'asc' });
  }
  return doc;
}

test('all 1000 attainable nested memberships are built and no input arrays are changed', () => {
  const doc = expansionFixture(3, 10), before = structuredClone(doc);
  const result = projectSmartTable(doc);
  const countLeaves = groups => groups.reduce((count, group) => count + (group.children.length ? countLeaves(group.children) : group.count), 0);
  assert.equal(result.groupingLimited, false);
  assert.equal(countLeaves(result.groups), 1000);
  assert.deepEqual(doc, before);
});

test('excessive nested memberships or repeated cell content show the filtered records with a notice', () => {
  const longGroups = expansionFixture(3, 10), [table] = longGroups.tables;
  table.fields.push({ id: 'notes', title: '说明', type: 'longText' });
  table.records[0].values.notes = '详'.repeat(30000);
  table.views[0].options.groups.push({ fieldId: 'notes', direction: 'asc' });
  for (const input of [expansionFixture(8, 10), expansionFixture(1, 1000), longGroups]) {
    const { html, projection } = renderSmartBody(input, { editable: false, preview: true });
    assert.equal(projection.groupingLimited, true);
    assert.deepEqual(projection.groups, []);
    assert.equal(projection.view.options.groups.length, input.tables[0].views[0].options.groups.length);
    assert.equal(projection.summary.amount.sum, 4);
    assert.match(html, /data-grouping-limit[^>]*>多选分组结果超出显示上限/);
    assert.doesNotMatch(html, /data-group-toggle/);
    assert.equal((html.match(/data-record-row="one"/g) ?? []).length, 1);
  }
});
