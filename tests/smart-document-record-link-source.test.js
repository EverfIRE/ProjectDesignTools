import test from 'node:test';
import assert from 'node:assert/strict';
import { applySmartDocumentOperations as apply, createSmartDocument, normalizeSmartDocument, SMART_DOCUMENT_LIMITS, SMART_DOCUMENT_SCHEMA } from '../public/core/smart-document.js';
import { projectSmartLinkedRecords, projectSmartRecordLinkFilter, projectSmartTable } from '../public/core/smart-document-query.js';
import { createResource } from '../public/core/resources.js';
import { prepareLocalBackup, readProjectBackup } from '../public/project-transfer.js';
import { createLocalProject } from '../public/wiki-demo.js';

const source = 'table_1', target = 'suppliers', fieldId = 'supplier';
const linkField = { id: fieldId, title: '供应商', type: 'recordLink', recordLinkSettings: { tableId: target, viewId: 'available', multiple: false } };
const addRecord = (tableId, id, values) => ({ type: 'record:add', tableId, record: { id, values } });
function fixture() {
  return apply(createSmartDocument(), [
    { type: 'table:add', table: { id: target, title: '供应商目录', views: [{ id: 'all', title: '全部', type: 'grid' }, { id: 'available', title: '可关联', type: 'grid' }] } },
    addRecord(target, 'entry', { field_1: '目录中的记录' }),
    addRecord(target, 'another', { field_1: '另一条记录' }),
    addRecord(source, 'entry', { field_1: '主表的同 ID 记录' }),
    { type: 'field:add', tableId: source, field: linkField },
    { type: 'record:update', tableId: source, recordId: 'entry', values: { [fieldId]: ['entry'] } },
  ]);
}

test('manual record links persist a target table, view and cardinality through JSON', () => {
  const data = fixture();
  const field = data.tables[0].fields.find(field => field.id === fieldId);
  assert.deepEqual(field.recordLinkSettings, linkField.recordLinkSettings);
  assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(data))), data);
  assert.throws(() => apply(data, [{ type: 'record:update', tableId: source, recordId: 'entry', values: { [fieldId]: ['entry', 'another'] } }]), /只能关联一条/);
  assert.throws(() => apply(data, [{ type: 'record:update', tableId: source, recordId: 'entry', values: { [fieldId]: ['unknown'] } }]), /关联记录不存在/);
  assert.throws(() => apply(data, [{ type: 'field:update', tableId: source, fieldId, patch: { recordLinkSettings: { ...linkField.recordLinkSettings, viewId: 'missing' } } }]), /来源视图不存在/);
});

test('deleting a target record clears inbound links without matching same-table ID collisions', () => {
  const data = fixture();
  const removed = apply(data, [{ type: 'record:remove', tableId: target, recordId: 'entry' }]);
  assert.equal(removed.tables[0].records[0].id, 'entry');
  assert.equal(removed.tables[0].records[0].values[fieldId], null);
  assert.equal(data.tables[0].records[0].values[fieldId][0], 'entry');
});

test('copying a source table preserves external links, and retargeting populated links cannot silently reuse IDs', () => {
  const data = fixture();
  const copied = apply(data, [{ type: 'table:duplicate', tableId: source }]);
  const duplicate = copied.tables.find(table => table.id === copied.activeTableId);
  assert.deepEqual(duplicate.records[0].values[fieldId], ['entry']);
  assert.deepEqual(duplicate.fields.find(field => field.id === fieldId).recordLinkSettings, linkField.recordLinkSettings);
  assert.throws(() => apply(data, [{ type: 'field:update', tableId: source, fieldId, patch: { recordLinkSettings: { tableId: source, multiple: false } } }]), /清空.*关联/);
});

test('removed local record sources survive backup without linking same-ID replacement rows', async () => {
  const data = fixture();
  const removed = apply(data, [{ type: 'table:remove', tableId: target }]);
  assert.deepEqual(removed.tables[0].fields.find(field => field.id === fieldId).recordLinkSettings,
    { ...linkField.recordLinkSettings, sourceDeleted:true });
  assert.equal(removed.tables[0].records[0].values[fieldId], null);
  const malformed = structuredClone(removed);
  delete malformed.tables[0].fields.find(field => field.id === fieldId).recordLinkSettings.sourceDeleted;
  assert.throws(() => normalizeSmartDocument(malformed), /来源数据表不存在/u);
  const resource = createResource('smartTable', { name:'来源删除测试表', smartTable:removed });
  const { blob } = await prepareLocalBackup({ project: { ...createLocalProject(), resources:[resource] }, assets: [] });
  const restored = (await readProjectBackup(blob)).project.resources[0].smartTable;
  assert.deepEqual(restored, removed);
  const added = apply(restored, [{ type: 'table:add', table: { id:target, records:[{ id:'entry', values:{ field_1:'新表记录' } }] } }]);
  assert.throws(() => apply(added, [{ type: 'record:update', tableId:source, recordId:'entry', values:{ [fieldId]:['entry'] } }]), /来源数据表已删除/u);
});

test('deleting a chosen source view keeps linked values and returns the field to all target records', () => {
  const data = fixture();
  const changed = apply(data, [{ type: 'view:remove', tableId: target, viewId: 'available' }]);
  assert.deepEqual(changed.tables[0].records[0].values[fieldId], ['entry']);
  assert.deepEqual(changed.tables[0].fields.find(field => field.id === fieldId).recordLinkSettings, { tableId: target, multiple: false });
});

const linkSettings = (tableId, fieldId, recordLinkSettings) => ({
  type: 'field:update', tableId, fieldId, patch: { recordLinkSettings },
});
const fields = (tableId, id) => ({ type: 'field:add', tableId, field: { id, title: id, type: 'number' } });
const filteredFixture = () => apply(fixture(), [fields(source, 'threshold'), fields(target, 'stock')]);

test('linked records use source table order and retain saved IDs outside the selected view', () => {
  const data = apply(fixture(), [
    { type: 'field:add', tableId: target, field: { id: 'code', title: '编码', type: 'formula', formula: 'CONCAT("记录：", [field_1])' } },
    { type: 'view:update', tableId: target, viewId: 'available', patch: { options: { filters: [{ fieldId: 'field_1', operator: 'eq', value: '目录中的记录' }] } } },
    linkSettings(source, fieldId, { ...linkField.recordLinkSettings, multiple: true }),
    { type: 'record:update', tableId: source, recordId: 'entry', values: { [fieldId]: ['another', 'entry'] } },
  ]);
  const before = structuredClone(data);
  const result = projectSmartLinkedRecords(data, { tableId: source, recordId: 'entry', fieldId });
  assert.equal(result.owner, data.tables[0]);
  assert.equal(result.target, data.tables[1]);
  assert.equal(result.field.id, fieldId);
  assert.deepEqual(result.records.map(row => [row.id, row.values.code]), [
    ['entry', '记录：目录中的记录'], ['another', '记录：另一条记录'],
  ]);
  assert.deepEqual(data, before);
});

test('linked record projection resolves unsaved drafts and skips missing rows', () => {
  const data = fixture();
  const request = { tableId: source, fieldId };
  assert.deepEqual(projectSmartLinkedRecords(data, { ...request, draftIds: ['missing', 'another', 'entry'] }).records.map(row => row.id), ['another', 'entry']);
  assert.deepEqual(projectSmartLinkedRecords(data, { ...request, recordId: 'entry', draftIds: [] }).records, []);
  assert.equal(projectSmartLinkedRecords(data, { ...request, recordId: 'missing' }), undefined);
  assert.equal(projectSmartLinkedRecords(data, { ...request, fieldId: 'field_1', draftIds: ['entry'] }), undefined);

  const stale = structuredClone(data);
  stale.tables[1].records = stale.tables[1].records.filter(row => row.id !== 'entry');
  assert.deepEqual(projectSmartLinkedRecords(stale, { ...request, recordId: 'entry' }).records, []);
  assert.deepEqual(stale.tables[0].records[0].values[fieldId], ['entry']);

  const changed = apply(data, [{ type: 'record:remove', tableId: target, recordId: 'entry' }]);
  assert.deepEqual(projectSmartLinkedRecords(changed, { ...request, recordId: 'entry' }).records, []);
  assert.deepEqual(projectSmartLinkedRecords(changed, { ...request, draftIds: ['entry'] }).records, []);
});

test('manual association display fields preserve their order, empty selection, and legacy default', async () => {
  const data = filteredFixture();
  const displayIds = doc => doc.tables[0].fields.find(field => field.id === fieldId).recordLinkSettings.displayFieldIds;
  assert.equal(displayIds(data), undefined);
  const changed = apply(data, [linkSettings(source, fieldId, {
    ...linkField.recordLinkSettings, displayFieldIds: ['stock', 'field_2', 'stock', 'threshold'],
  })]);
  assert.deepEqual(displayIds(changed), ['stock', 'field_2']);
  assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(changed))), changed);

  const titleOnly = apply(changed, [linkSettings(source, fieldId, { ...linkField.recordLinkSettings, displayFieldIds: [] })]);
  assert.deepEqual(displayIds(titleOnly), []);
  const resources = [changed, titleOnly].map((smartTable, index) => createResource('smartTable', {
    id: `display_${index}`, name: `关联显示 ${index}`, smartTable,
  }));
  const { blob } = await prepareLocalBackup({ project: { ...createLocalProject(), resources }, assets: [] });
  assert.deepEqual((await readProjectBackup(blob)).project.resources.map(resource => displayIds(resource.smartTable)), [['stock', 'field_2'], []]);
  const schema = SMART_DOCUMENT_SCHEMA.properties.tables.items.properties.fields.items.properties.recordLinkSettings.properties.displayFieldIds;
  assert.equal(schema.uniqueItems, true);
  assert.equal(schema.maxItems, SMART_DOCUMENT_LIMITS.fields);
});

test('manual association display fields are pruned by target table identity when fields are deleted', () => {
  const data = apply(filteredFixture(), [fields(source, 'stock'), linkSettings(source, fieldId, {
    ...linkField.recordLinkSettings, displayFieldIds: ['stock'],
  })]);
  const displayIds = doc => doc.tables[0].fields.find(field => field.id === fieldId).recordLinkSettings.displayFieldIds;
  const sameIdElsewhere = apply(data, [{ type: 'field:remove', tableId: source, fieldId: 'stock' }]);
  assert.deepEqual(displayIds(sameIdElsewhere), ['stock']);
  const replacement = apply(data, [{ type: 'field:remove', tableId: target, fieldId: 'stock' }, fields(target, 'stock')]);
  assert.deepEqual(displayIds(replacement), []);
  assert.deepEqual(replacement.tables[0].records[0].values[fieldId], ['entry']);

  const retargeted = apply(data, [
    { type: 'record:update', tableId: source, recordId: 'entry', values: { [fieldId]: null } },
    linkSettings(source, fieldId, { tableId: source, multiple: false }),
  ]);
  assert.equal(displayIds(retargeted), undefined, 'a source change without explicit fields returns to all fields');
});

test('automatic associations and malformed arrays cannot store manual display fields', () => {
  const data = filteredFixture();
  const settings = { ...linkField.recordLinkSettings, displayFieldIds: [] };
  for (const displayFieldIds of [null, 'stock', ['__proto__'], [3], Array(SMART_DOCUMENT_LIMITS.fields + 1).fill('stock')]) {
    assert.throws(() => apply(data, [linkSettings(source, fieldId, { ...settings, displayFieldIds })]), /displayFieldIds/u);
  }
  assert.throws(() => apply(data, [linkSettings(source, fieldId, {
    tableId: target, multiple: true, mode: 'automatic', displayFieldIds: [],
    rules: [{ targetFieldId: 'stock', currentFieldId: 'threshold' }],
  })]), /displayFieldIds.*手动/u);
});

test('copied two-way associations preserve each end’s display configuration', () => {
  const settings = { ...linkField.recordLinkSettings, displayFieldIds: ['stock'] };
  const paired = apply(filteredFixture(), [{ ...linkSettings(source, fieldId, settings), bidirectional: true }]);
  const reverseId = paired.tables[0].fields.find(field => field.id === fieldId).recordLinkSettings.reciprocalFieldId;
  assert.equal(paired.tables[1].fields.find(field => field.id === reverseId).recordLinkSettings.displayFieldIds, undefined);
  const configured = apply(paired, [linkSettings(target, reverseId, { tableId: source, multiple: false, displayFieldIds: [] })]);
  const copied = apply(configured, [{ type: 'field:duplicate', tableId: source, fieldId }]);
  const copy = copied.tables[0].fields.find(field => field.id !== fieldId && field.type === 'recordLink');
  const reverseCopy = copied.tables[1].fields.find(field => field.id === copy.recordLinkSettings.reciprocalFieldId);
  assert.deepEqual(copy.recordLinkSettings.displayFieldIds, ['stock']);
  assert.deepEqual(reverseCopy.recordLinkSettings.displayFieldIds, []);
});

test('manual condition ranges persist through updates, JSON and project ZIP without clearing old links', async () => {
  const data = filteredFixture();
  const filter = { mode: 'any', rules: [
    { targetFieldId: 'stock', operator: 'gt', currentFieldId: 'threshold' },
    { targetFieldId: 'stock', operator: 'between', value: [2, 5] },
    { targetFieldId: 'field_2', operator: 'eq', value: '已完成' },
  ] };
  const changed = apply(data, [linkSettings(source, fieldId, { tableId: target, multiple: false, filter })]);
  const [main] = changed.tables;
  assert.deepEqual(main.fields.find(field => field.id === fieldId).recordLinkSettings, {
    tableId: target, multiple: false, filter: { ...filter, rules: [...filter.rules.slice(0, -1), { targetFieldId: 'field_2', value: '已完成' }] },
  });
  assert.deepEqual(main.records[0].values[fieldId], ['entry']);
  assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(changed))), changed);
  const resource = createResource('smartTable', { id: 'scope', name: '关联范围', smartTable: changed });
  const { blob } = await prepareLocalBackup({ project: { ...createLocalProject(), resources: [resource] }, assets: [] });
  assert.deepEqual((await readProjectBackup(blob)).project.resources[0].smartTable, changed);
  const schema = SMART_DOCUMENT_SCHEMA.properties.tables.items.properties.fields.items.properties.recordLinkSettings.properties.filter;
  assert.deepEqual(schema.properties.mode.enum, ['all', 'any']);
  assert.equal(schema.properties.rules.minItems, 1);
  assert.equal(schema.properties.rules.maxItems, SMART_DOCUMENT_LIMITS.conditions);
});

test('manual condition ranges reject incompatible modes, references and operands atomically', () => {
  const data = filteredFixture();
  const rule = { targetFieldId: 'stock', operator: 'gt', currentFieldId: 'threshold' };
  const settings = { tableId: target, multiple: false, filter: { mode: 'all', rules: [rule] } };
  for (const [candidate, error] of [
    [{ ...settings, viewId: 'available' }, /条件.*视图|视图.*条件/u],
    [{ ...settings, mode: 'automatic', multiple: true, rules: [{ targetFieldId: 'stock', currentFieldId: 'threshold' }] }, /手动.*条件|条件.*手动/u],
    [{ ...settings, filter: { mode: 'none', rules: [rule] } }, /filter\.mode/u],
    [{ ...settings, filter: { mode: 'all', rules: [] } }, /filter\.rules/u],
    [{ ...settings, filter: { mode: 'all', rules: Array.from({ length: SMART_DOCUMENT_LIMITS.conditions + 1 }, (_, value) => ({ targetFieldId: 'stock', value })) } }, /filter\.rules/u],
    ...[
      { ...rule, targetFieldId: 'threshold' },
      { ...rule, currentFieldId: 'stock' },
      { ...rule, currentFieldId: 'field_1' },
      { ...rule, value: 3 },
      { targetFieldId: 'stock', operator: 'between', value: [8, 4] },
      { targetFieldId: 'stock', operator: 'gte', value: '3' },
    ].map(rule => [{ ...settings, filter: { mode: 'all', rules: [rule] } }, /filter\.rules/u]),
  ]) {
    assert.throws(() => apply(data, [linkSettings(source, fieldId, candidate)]), error);
  }
  const changed = apply(data, [linkSettings(source, fieldId, settings)]);
  const before = structuredClone(changed);
  assert.throws(() => apply(changed, [{ type: 'field:remove', tableId: target, fieldId: 'stock' }]), /filter\.rules.*不存在/u);
  assert.throws(() => apply(changed, [{ type: 'field:remove', tableId: source, fieldId: 'threshold' }]), /filter\.rules.*不存在/u);
  assert.deepEqual(changed, before);
});

test('manual ranges follow renamed choices and remain independent at both ends of a copied link', () => {
  const data = fixture();
  const filter = value => ({ mode: 'all', rules: [{ targetFieldId: 'field_2', value }] });
  const changed = apply(data, [{
    ...linkSettings(source, fieldId, { tableId: target, multiple: false, filter: filter('已完成') }), bidirectional: true,
  }]);
  const reverse = changed.tables[0].fields.find(field => field.id === fieldId).recordLinkSettings.reciprocalFieldId;
  const scoped = apply(changed, [linkSettings(target, reverse, { tableId: source, multiple: false, filter: filter('未开始') }), {
    type: 'field:update', tableId: target, fieldId: 'field_2', patch: { options: ['未开始', '进行中', '已关闭'] },
    choiceChanges: [{ from: '已完成', to: '已关闭' }],
  }]);
  assert.deepEqual(scoped.tables[0].fields.find(field => field.id === fieldId).recordLinkSettings.filter, filter('已关闭'));
  assert.deepEqual(scoped.tables[1].fields.find(field => field.id === reverse).recordLinkSettings.filter, filter('未开始'));
  assert.throws(() => apply(scoped, [{
    type: 'field:update', tableId: target, fieldId: 'field_2', patch: { options: ['未开始', '进行中'] },
    choiceChanges: [{ from: '已关闭', to: null }],
  }]), /关联条件.*先调整/u);
  const copied = apply(scoped, [{ type: 'table:duplicate', tableId: source }]);
  const copyLink = copied.tables.find(table => table.id === copied.activeTableId).fields.find(field => field.id === fieldId);
  const copyReverse = copied.tables.find(table => table.id === target).fields.find(field => field.id === copyLink.recordLinkSettings.reciprocalFieldId);
  assert.deepEqual(copyLink.recordLinkSettings.filter, filter('已关闭'));
  assert.deepEqual(copyReverse.recordLinkSettings.filter, filter('未开始'));
});

test('manual condition ranges accept fixed text for derived values without accepting numeric literals', () => {
  const data = apply(fixture(), [{
    type: 'field:add', tableId: target, field: { id: 'label', title: '计算状态', type: 'formula', formula: '"关闭"' },
  }]);
  const settings = value => ({ tableId: target, multiple: false, filter: {
    mode: 'all', rules: [{ targetFieldId: 'label', operator: 'ne', value }],
  } });
  const changed = apply(data, [linkSettings(source, fieldId, settings('关闭'))]);
  assert.deepEqual(changed.tables[0].fields.find(field => field.id === fieldId).recordLinkSettings, settings('关闭'));
  assert.throws(() => apply(data, [linkSettings(source, fieldId, settings(1))]), /指定值类型不符/u);
});

test('a fixed Lookup inequality excludes matching values and blanks across the whole target table', () => {
  const catalog = 'review_statuses';
  const data = apply(createSmartDocument(), [
    { type: 'table:add', table: { id: catalog, title: '审核结果' } },
    addRecord(catalog, 'rejected', { field_1: '不通过' }),
    addRecord(catalog, 'approved', { field_1: '通过' }),
    { type: 'table:add', table: { id: target, title: '供应商目录', views: [{
      id: 'rejected_only', title: '未通过审核', type: 'grid',
      options: { filters: [{ fieldId: 'field_1', operator: 'eq', value: '待修改供应商' }] },
    }] } },
    { type: 'field:add', tableId: target, field: { id: 'review', title: '审核记录', type: 'recordLink',
      recordLinkSettings: { tableId: catalog, multiple: false } } },
    { type: 'field:add', tableId: target, field: { id: 'derivedStatus', title: '审核状态', type: 'lookup',
      lookupSettings: { source: 'relation', linkFieldId: 'review', targetFieldId: 'field_1', aggregation: 'Origin' } } },
    addRecord(target, 'needs_changes', { field_1: '待修改供应商', review: ['rejected'] }),
    addRecord(target, 'eligible', { field_1: '可关联供应商', review: ['approved'] }),
    addRecord(target, 'unreviewed', { field_1: '待审核供应商' }),
    { type: 'field:add', tableId: source, field: { ...linkField, recordLinkSettings: {
      tableId: target, multiple: false,
      filter: { mode: 'all', rules: [{ targetFieldId: 'derivedStatus', operator: 'ne', value: '不通过' }] },
    } } },
  ]);
  const field = data.tables.find(table => table.id === source).fields.find(field => field.id === fieldId);
  const { records, matchingIds } = projectSmartRecordLinkFilter(data, source, field);
  assert.deepEqual(records.map(record => [record.id, record.values.derivedStatus]), [
    ['needs_changes', ['不通过']], ['eligible', ['通过']], ['unreviewed', []],
  ]);
  assert.deepEqual(projectSmartTable(data, { tableId: target }).records.map(record => record.id), ['needs_changes']);
  assert.deepEqual([...matchingIds], ['eligible']);
});

test('fixed hyperlink criteria match the stored address using a string operand', () => {
  const address = 'https://example.test/entry';
  const data = apply(fixture(), [
    { type: 'field:add', tableId: target, field: { id: 'website', title: '主页', type: 'url' } },
    { type: 'record:update', tableId: target, recordId: 'entry', values: { website: { address, label: '供应商主页' } } },
    { type: 'record:update', tableId: target, recordId: 'another', values: { website: 'https://example.test/another' } },
  ]);
  for (const [operator, recordId] of [['eq', 'entry'], ['ne', 'another']]) {
    const filter = { mode: 'all', rules: [{ targetFieldId: 'website', operator, value: address }] };
    const changed = apply(data, [linkSettings(source, fieldId, { tableId: target, multiple: false, filter })]);
    const field = changed.tables[0].fields.find(field => field.id === fieldId);
    assert.equal(field.recordLinkSettings.filter.rules[0].value, address);
    assert.deepEqual([...projectSmartRecordLinkFilter(changed, source, field).matchingIds], [recordId]);
  }
});
