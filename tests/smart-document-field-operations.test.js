import test from 'node:test';
import assert from 'node:assert/strict';
import { applySmartDocumentOperations as apply, normalizeSmartDocument, SMART_DOCUMENT_LIMITS } from '../public/core/smart-document.js';
import { projectSmartTable } from '../public/core/smart-document-query.js';
import { renderSmartBody } from '../public/smart-document-render.js';

const document = () => ({ version: 1, activeTableId: 't', tables: [{
  id: 't', title: '任务', fields: [
    { id: 'name', title: '名称', type: 'text' },
    { id: 'status', title: '状态', type: 'select', options: ['待办', '完成'], optionColors: [{ value: '完成', color: '#1055AD' }], defaultValue: '待办', allowAddOptions: true, width: 180 },
    { id: 'amount', title: '数量', type: 'number' },
    { id: 'twice', title: '倍数', type: 'formula', formula: '{amount} * 2' },
  ],
  records: [{ id: 'r', values: { name: '样例', status: '完成', amount: 4 } }],
  views: [
    { id: 'grid', title: '表格', type: 'grid', options: { fieldOrder: ['amount', 'name', 'status'], hiddenFieldIds: ['twice'] } },
    { id: 'other', title: '表二', type: 'grid', options: { fieldOrder: ['name'] } },
  ],
}] });
const visible = (doc, viewId) => projectSmartTable(doc, { viewId }).fields.map(field => field.id);
const insert = (position, id, fieldId = 'status') => ({ type: 'field:add', tableId: 't', fieldId, position, field: { id, title: id } });
const duplicate = fieldId => ({ type: 'field:duplicate', tableId: 't', fieldId });

test('field insertion respects both canonical order and explicit visible order using the field ID', () => {
  const doc = apply(document(), [insert('before', 'left'), insert('after', 'right')]);
  assert.deepEqual(doc.tables[0].fields.map(field => field.id), ['name', 'left', 'status', 'right', 'amount', 'twice']);
  assert.deepEqual(visible(doc, 'grid'), ['amount', 'name', 'left', 'status', 'right']);
  assert.deepEqual(visible(doc, 'other'), ['name', 'left', 'status', 'right', 'amount', 'twice']);
  assert.deepEqual(doc.tables[0].views[1].options.fieldOrder, ['name']);
  assert.throws(() => apply(doc, [insert('before', 'missing', 'not_here')]), /字段不存在/);
  assert.throws(() => apply(doc, [insert('somewhere', 'invalid')]), /插入位置/);
  assert.throws(() => apply(doc, [{ ...insert('before', 'conflict'), index: 3 }]), /插入位置/);
  assert.equal(doc.tables[0].records[0].values.status, '完成');
});

test('insertion visually left of the primary field preserves the canonical primary and titles', () => {
  const raw = document();
  raw.tables[0].views.push({ id: 'default', title: '默认网格', type: 'grid' }, { id: 'gallery', title: '画册', type: 'gallery' });
  const doc = apply(raw, [insert('before', 'front', 'name')]);
  const table = doc.tables[0];
  assert.equal(table.fields[0].id, 'name');
  assert.deepEqual(visible(doc, 'grid'), ['amount', 'front', 'name', 'status']);
  assert.deepEqual(visible(doc, 'other').slice(0, 2), ['front', 'name']);
  assert.deepEqual(visible(doc, 'default').slice(0, 2), ['front', 'name']);
  assert.equal(visible(doc, 'gallery')[0], 'name');
  assert.deepEqual(table.views.map(view => view.options.titleFieldId), [undefined, 'name', 'name', undefined]);
});

test('copy preserves settings and inserts a numbered field with blank stored cells', () => {
  const source = document();
  const doc = apply(source, [duplicate('status'), duplicate('status'), duplicate('twice')]);
  const table = doc.tables[0];
  const [, original, third, second, , formula, formulaCopy] = table.fields;
  assert.equal(second.title, '状态2');
  assert.equal(third.title, '状态3');
  assert.deepEqual({ ...second, id: original.id, title: original.title }, original);
  assert.deepEqual(visible(doc, 'grid').slice(0, 5), ['amount', 'name', 'status', third.id, second.id]);
  assert.equal(table.records[0].values[second.id], null);
  assert.equal(table.records[0].values[formulaCopy.id], null);
  assert.equal(formulaCopy.formula, formula.formula);
  assert.equal(projectSmartTable(doc).records[0].values[formulaCopy.id], 8);
  const next = apply(doc, [{ type: 'record:add', tableId: 't', record: { id: 'new', values: {} } }]);
  assert.equal(next.tables[0].records.at(-1).values[second.id], '待办');
  assert.throws(() => apply(source, [duplicate('status'), duplicate('no_field')]), /字段不存在/);
  assert.equal(source.tables[0].fields.length, 4);
});

test('copy of a reciprocal link creates an independent blank pair and preserves the source links', () => {
  const raw = document();
  raw.tables.push({ id: 'target', title: '目录', fields: [{ id: 'label', title: '标题', type: 'text' }], records: [{ id: 'item', values: { label: '一' } }], views: [{ id: 'items', title: '目录', type: 'grid' }] });
  const source = apply(raw, [{ type: 'field:add', tableId: 't', bidirectional: true, field: { id: 'pair', type: 'recordLink', title: '关联', recordLinkSettings: { tableId: 'target', viewId: 'items', multiple: false } } }, { type: 'record:update', tableId: 't', recordId: 'r', values: { pair: ['item'] } }]);
  const doc = apply(source, [duplicate('pair')]);
  const [table, target] = doc.tables;
  const original = table.fields.at(-2), copied = table.fields.at(-1);
  const reverse = target.fields.find(field => field.id === copied.recordLinkSettings.reciprocalFieldId);
  assert.notEqual(original.recordLinkSettings.reciprocalFieldId, reverse.id);
  assert.equal(reverse.recordLinkSettings.reciprocalFieldId, copied.id);
  assert.equal(reverse.recordLinkSettings.multiple, false);
  assert.deepEqual(table.records[0].values.pair, ['item']);
  assert.deepEqual(target.records[0].values[original.recordLinkSettings.reciprocalFieldId], ['r']);
  assert.equal(table.records[0].values[copied.id], null);
  assert.equal(target.records[0].values[reverse.id], null);
  const full = structuredClone(source);
  while (full.tables[1].fields.length < SMART_DOCUMENT_LIMITS.fields) full.tables[1].fields.push({ id: `field_${full.tables[1].fields.length}`, type: 'text', title: '补充' });
  assert.throws(() => apply(full, [duplicate('pair')]), /来源表已达到字段数量上限/);
  assert.equal(full.tables[0].fields.at(-1).id, 'pair');
});

test('field descriptions persist and render escaped in a read-only heading until cleared', () => {
  const description = '纯文本 <img src=x>\n第二行';
  const change = value => ({ type: 'field:update', tableId: 't', fieldId: 'status', patch: { description: value } });
  const doc = apply(document(), [change(description)]);
  assert.equal(normalizeSmartDocument(JSON.parse(JSON.stringify(doc))).tables[0].fields[1].description, description);
  assert.equal(apply(doc, [duplicate('status')]).tables[0].fields[2].description, description);
  const heading = renderSmartBody(doc, { viewId: 'grid', preview: true, editable: false }).html;
  assert.match(heading, /data-field-description/);
  assert.match(heading, /纯文本 &lt;img src=x&gt;/);
  assert.doesNotMatch(heading, /<img src=x>/);
  assert.equal(apply(doc, [change('')]).tables[0].fields[1].description, undefined);
});

function setFieldGroups(source, fieldGroups) {
  const [view] = source.tables[0].views;
  return apply(source, [{ type: 'view:update', tableId: 't', viewId: view.id,
    patch: { options: { ...view.options, fieldGroups } } }]);
}

test('grouping keeps columns contiguous in one saved view and retains members for queries', () => {
  const group = { id: 'work', title: '任务信息', fieldIds: ['status', 'amount'], collapsed: true };
  const grouped = setFieldGroups(document(), [group]);
  const table = normalizeSmartDocument(JSON.parse(JSON.stringify(grouped))).tables[0];
  assert.deepEqual(table.views[0].options.fieldGroups, [{ ...group, fieldIds: ['amount', 'status'] }]);
  assert.deepEqual(table.views[0].options.fieldOrder, ['amount', 'status', 'name', 'twice']);
  assert.deepEqual(table.views[0].options.hiddenFieldIds, ['twice']);
  assert.deepEqual(table.views[1].options, { fieldOrder: ['name'] });
  assert.deepEqual(visible(grouped, 'grid'), ['amount', 'status', 'name']);
  assert.equal(projectSmartTable(grouped).records[0].values.twice, 8);
});

test('a field group title color round-trips independently of member colors and other views', () => {
  const source = document();
  source.tables[0].views[0].options.headerColors = { status: '#169365' };
  const group = { id: 'work', title: '任务信息', fieldIds: ['status'], headerColor: '#F4D96A' };
  const grouped = setFieldGroups(source, [group]);
  const reopened = normalizeSmartDocument(JSON.parse(JSON.stringify(grouped)));
  const [view, other] = reopened.tables[0].views;
  assert.deepEqual(view.options.fieldGroups, [group]);
  assert.deepEqual(view.options.headerColors, { status: '#169365' });
  assert.equal(other.options.fieldGroups, undefined);
  assert.throws(() => setFieldGroups(source, [{ ...group, headerColor: 'var(--color)' }]), /编组标题颜色/);

  const cleared = setFieldGroups(reopened, [{ id: 'work', title: '任务信息', fieldIds: ['status'] }]);
  assert.equal(cleared.tables[0].views[0].options.fieldGroups[0].headerColor, undefined);
  assert.equal(cleared.tables[0].views[0].options.headerColors.status, '#169365');
});

test('invalid field group members or settings reject the whole view update', () => {
  const source = document();
  const group = { id: 'work', title: '任务信息', fieldIds: ['status'] };
  assert.throws(() => setFieldGroups(source, [{ ...group, fieldIds: ['name'] }]), /主字段/);
  assert.throws(() => setFieldGroups(source, [{ ...group, fieldIds: ['missing'] }]), /字段不存在/);
  assert.throws(() => setFieldGroups(source, [{ ...group, fieldIds: [] }]), /数量/);
  assert.throws(() => setFieldGroups(source, [group, { ...group, fieldIds: ['amount'] }]), /编组标识.*重复/);
  assert.throws(() => setFieldGroups(source, [group, { ...group, id: 'other' }]), /字段.*重复/);
  assert.throws(() => setFieldGroups(source, [{ ...group, collapsed: 'yes' }]), /布尔/);
  assert.deepEqual(source.tables[0].views[0].options, { fieldOrder: ['amount', 'name', 'status'], hiddenFieldIds: ['twice'] });
});

test('inserting in a group respects the anchor and deleting or promoting a member prunes its membership', () => {
  const source = setFieldGroups(document(), [{ id: 'work', title: '任务信息', fieldIds: ['status', 'twice', 'amount'] }]);
  const inserted = apply(source, [insert('after', 'note')]);
  assert.deepEqual(inserted.tables[0].views[0].options.fieldGroups[0].fieldIds, ['amount', 'status', 'note', 'twice']);
  const removed = apply(inserted, [
    { type: 'field:remove', tableId: 't', fieldId: 'note' },
    { type: 'field:remove', tableId: 't', fieldId: 'name' },
    { type: 'field:move', tableId: 't', fieldId: 'twice', index: 0 },
  ]);
  assert.deepEqual(removed.tables[0].fields.map(field => field.id), ['twice', 'status', 'amount']);
  assert.deepEqual(removed.tables[0].views[0].options.fieldGroups[0].fieldIds, ['amount']);
  assert.deepEqual(visible(removed, 'other'), ['twice', 'status', 'amount']);
  const dissolved = apply(setFieldGroups(document(), [{ id: 'only', title: '可移除', fieldIds: ['status'] }]),
    [{ type: 'field:remove', tableId: 't', fieldId: 'status' }]);
  assert.equal(dissolved.tables[0].views[0].options.fieldGroups, undefined);
});
