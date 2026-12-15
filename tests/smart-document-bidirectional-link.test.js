import test from 'node:test';
import assert from 'node:assert/strict';
import { applySmartDocumentOperations as apply, normalizeSmartDocument } from '../public/core/smart-document.js';
import { projectSmartRecords } from '../public/core/smart-document-query.js';
import { createSmartEditorSession } from '../public/smart-document-editor-state.js';

const context = { now: '2026-11-22T02:00:00Z', actor: '编辑人' };
const table = (id, title) => ({ id, title, fields: [{ id: 'name', title: '名称', type: 'text' }],
  records: ['same', 'other'].map(id => ({ id, values: { name: id } })),
  views: [{ id: 'grid', title: '表格', type: 'grid' }, { id: 'extra', title: '其他', type: 'grid' }],
});
const fixture = () => ({ version: 1, activeTableId: 'orders', tables: [table('orders', '订单'), table('products', '产品'), table('other', '仓库')] });
const add = (target = 'products', multiple = true) => ({ type: 'field:add', tableId: 'orders', bidirectional: true,
  field: { id: 'goods', title: '商品', type: 'recordLink', recordLinkSettings: { tableId: target, multiple, viewId: 'extra' } },
});
const update = (tableId, recordId, fieldId, value) => ({ type: 'record:update', tableId, recordId, values: { [fieldId]: value } });
const rename = (tableId, fieldId, title) => ({ type: 'field:update', tableId, fieldId, patch: { title } });
const findTable = (doc, id) => doc.tables.find(table => table.id === id);
const read = (doc, tableId, recordId, fieldId) => findTable(doc, tableId).records.find(record => record.id === recordId).values[fieldId];
const linkField = (doc, tableId, fieldId = 'goods') => findTable(doc, tableId).fields.find(field => field.id === fieldId);
const reverseId = doc => linkField(doc, 'orders').recordLinkSettings.reciprocalFieldId;
const paired = multiple => apply(fixture(), [add('products', multiple)], context);

test('a field add creates a paired endpoint and edits on either side synchronize in relation order', () => {
  const initial = paired();
  const reverse = reverseId(initial);
  assert.deepEqual(linkField(initial, 'products', reverse).recordLinkSettings, { tableId: 'orders', multiple: true, reciprocalFieldId: 'goods' });
  assert.equal(linkField(initial, 'products', reverse).title, '订单');
  const first = apply(initial, [update('orders', 'same', 'goods', ['other', 'same']), update('orders', 'other', 'goods', ['same'])], context);
  assert.deepEqual(read(first, 'orders', 'same', 'goods'), ['other', 'same']);
  assert.deepEqual(read(first, 'products', 'same', reverse), ['same', 'other']);
  assert.deepEqual(read(first, 'products', 'other', reverse), ['same']);
  const edited = apply(first, [update('products', 'same', reverse, ['other']), rename('products', reverse, '订单反向')], context);
  assert.deepEqual(read(edited, 'orders', 'same', 'goods'), ['other']);
  assert.deepEqual(read(edited, 'orders', 'other', 'goods'), ['same']);
  assert.equal(findTable(edited, 'orders').records[0].updatedBy, '编辑人');
  assert.equal(linkField(edited, 'orders').title, '商品');
  assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(edited))), edited);
});

test('bidirectional cardinality rejects a conflicting inbound link and changing to single is atomic', () => {
  const one = paired(false);
  const occupied = apply(one, [update('orders', 'same', 'goods', ['same'])]);
  assert.throws(() => apply(occupied, [update('orders', 'other', 'goods', ['same'])]), /一条|单条/);
  assert.equal(read(occupied, 'orders', 'other', 'goods'), null);
  const multi = apply(paired(), [update('orders', 'same', 'goods', ['same']), update('orders', 'other', 'goods', ['same'])]);
  const toggle = { type: 'field:update', tableId: 'orders', fieldId: 'goods', patch: { recordLinkSettings: { tableId: 'products', multiple: false } } };
  assert.throws(() => apply(multi, [toggle]), /一条|单条/);
  const next = apply(multi, [update('orders', 'other', 'goods', null), toggle]);
  assert.equal(linkField(next, 'products', reverseId(next)).recordLinkSettings.multiple, false);
});

test('pair-safe row creation, duplication and cascade deletion update only linked target rows', () => {
  const initial = paired();
  const reverse = reverseId(initial);
  const created = apply(initial, [
    { type: 'record:add', tableId: 'orders', record: { id: 'child', parentId: 'same', values: { goods: ['same'] } } },
    { type: 'record:duplicate', tableId: 'orders', recordId: 'child' },
  ], context);
  assert.equal(read(created, 'products', 'same', reverse).length, 2);
  assert.equal(read(created, 'products', 'other', reverse), null);
  const removed = apply(created, [{ type: 'record:remove', tableId: 'orders', recordId: 'same', cascade: true }], context);
  assert.equal(read(removed, 'products', 'same', reverse), null);
  assert.equal(findTable(removed, 'orders').records.length, 1);
});

test('converting and copying a pair preserve the explicitly kept edges', () => {
  const normal = { ...add(), bidirectional: false };
  const values = apply(fixture(), [normal, update('orders', 'same', 'goods', ['same'])]);
  const enabled = apply(values, [{ type: 'field:update', tableId: 'orders', fieldId: 'goods', bidirectional: true, patch: {} }]);
  assert.deepEqual(read(enabled, 'products', 'same', reverseId(enabled)), ['same']);
  const copy = apply(enabled, [{ type: 'table:duplicate', tableId: 'orders' }]);
  const copyField = linkField(copy, copy.activeTableId);
  const copyReverse = copyField.recordLinkSettings.reciprocalFieldId;
  assert.notEqual(copyReverse, reverseId(copy));
  assert.deepEqual(read(copy, 'products', 'same', copyReverse), ['record_copy_1']);
  assert.deepEqual(read(copy, 'products', 'same', reverseId(copy)), ['same']);
  const single = apply(enabled, [{ type: 'field:update', tableId: 'orders', fieldId: 'goods', bidirectional: false, patch: {} }]);
  assert.equal(reverseId(single), undefined);
  assert.equal(linkField(single, 'products', reverseId(enabled)), undefined);
  assert.deepEqual(read(single, 'orders', 'same', 'goods'), ['same']);
});

test('deleting a paired table keeps the invalid endpoint and its dependent fields available for repair', () => {
  const initial = paired();
  const reverse = reverseId(initial);
  const removeField = { type: 'field:remove', tableId: 'orders', fieldId: 'goods' };
  const removeTable = { type: 'table:remove', tableId: 'orders' };
  const related = apply(initial, [update('orders', 'same', 'goods', ['same']), { type: 'field:add', tableId: 'products', field: {
    id: 'formula', title: '公式', type: 'formula', formula: `CONCAT([${reverse}])`,
  } }, { type: 'field:add', tableId: 'products', field: {
    id: 'lookup', title: '查找引用', type: 'lookup',
    lookupSettings: { source: 'relation', linkFieldId: reverse, targetFieldId: 'name', aggregation: 'Origin' },
  } }, { type: 'field:add', tableId: 'products', field: {
    id: 'count', title: '关联计数', type: 'statistic',
    lookupSettings: { source: 'relation', linkFieldId: reverse, targetFieldId: 'name', aggregation: 'Counta' },
  } }]);
  assert.throws(() => apply(related, [removeField]), /引用/);
  assert.equal(linkField(apply(initial, [removeField]), 'products', reverse), undefined);
  const removed = apply(related, [removeTable], context);
  assert.equal(findTable(removed, 'orders'), undefined);
  assert.deepEqual(linkField(removed, 'products', reverse).recordLinkSettings,
    { ...linkField(related, 'products', reverse).recordLinkSettings, sourceDeleted: true });
  assert.equal(linkField(removed, 'products', 'lookup').lookupSettings.sourceDeleted, true);
  assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(removed))), removed);
  assert.deepEqual(read(related, 'products', 'same', reverse), ['same']);
  assert.equal(read(removed, 'products', 'same', reverse), null);
  const projected = projectSmartRecords(removed, findTable(removed, 'products'))[0].values;
  assert.deepEqual([projected.lookup, projected.count, projected.formula], [null, null, '']);
  const session = createSmartEditorSession({ document:related });
  const removedDraft = session.apply([removeTable]);
  assert.equal(session.undo(), true);
  assert.deepEqual(session.getDocument(), related);
  assert.equal(session.redo(), true);
  assert.deepEqual(session.getDocument(), removedDraft);

  const repaired = apply(removed, [{ type: 'field:update', tableId: 'products', fieldId: reverse, bidirectional: true,
    patch: { recordLinkSettings: { tableId: 'other', multiple: true } } }]);
  const restored = linkField(repaired, 'products', reverse).recordLinkSettings;
  assert.equal(restored.sourceDeleted, undefined);
  assert.equal(linkField(repaired, 'other', restored.reciprocalFieldId).recordLinkSettings.reciprocalFieldId, reverse);
  assert.equal(linkField(repaired, 'products', 'lookup').lookupSettings.sourceDeleted, true, 'matching field IDs do not repair a lookup implicitly');
  assert.equal(read(repaired, 'products', 'same', reverse), null);
  const full = apply(repaired, [update('products', 'same', reverse, ['same']), { type: 'field:update', tableId: 'products', fieldId: 'lookup',
    patch: { lookupSettings: { source: 'relation', linkFieldId: reverse, targetFieldId: 'name', aggregation: 'Origin' } } }]);
  assert.deepEqual(projectSmartRecords(full, findTable(full, 'products'))[0].values.lookup, ['same']);
});

test('pair validation rejects self-targets, forged reciprocal IDs and asymmetric saved values', () => {
  assert.throws(() => apply(fixture(), [add('orders')]), /不同|当前/);
  const initial = paired();
  const reverse = reverseId(initial);
  const asymmetric = structuredClone(initial);
  findTable(asymmetric, 'orders').records[0].values.goods = ['same'];
  assert.throws(() => normalizeSmartDocument(asymmetric), /双向|对应/);
  const broken = structuredClone(initial);
  linkField(broken, 'products', reverse).recordLinkSettings.reciprocalFieldId = 'name';
  assert.throws(() => normalizeSmartDocument(broken), /双向|对应/);
  const forged = add();
  forged.field.recordLinkSettings.reciprocalFieldId = 'name';
  assert.throws(() => apply(fixture(), [forged]), /双向|对应/);
});

test('the endpoints have independent source views and populated pairs cannot be retargeted', () => {
  const initial = paired();
  const reverse = reverseId(initial);
  const withViews = apply(initial, [{ type: 'field:update', tableId: 'products', fieldId: reverse,
    patch: { recordLinkSettings: { tableId: 'orders', multiple: true, viewId: 'extra' } },
  }]);
  const withoutProductView = apply(withViews, [{ type: 'view:remove', tableId: 'products', viewId: 'extra' }]);
  assert.equal(linkField(withoutProductView, 'orders').recordLinkSettings.viewId, undefined);
  assert.equal(linkField(withoutProductView, 'products', reverse).recordLinkSettings.viewId, 'extra');
  const retarget = { type: 'field:update', tableId: 'orders', fieldId: 'goods', bidirectional: true,
    patch: { recordLinkSettings: { tableId: 'other', multiple: true } },
  };
  const occupied = apply(withoutProductView, [update('orders', 'same', 'goods', ['same'])]);
  assert.throws(() => apply(occupied, [retarget]), /清空已有的关联记录/);
  const moved = apply(withoutProductView, [retarget, update('orders', 'same', 'goods', ['same'])]);
  assert.equal(linkField(moved, 'products', reverse), undefined);
  assert.deepEqual(read(moved, 'other', 'same', reverseId(moved)), ['same']);
});
