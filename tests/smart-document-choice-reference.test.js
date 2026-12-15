import test from 'node:test';
import assert from 'node:assert/strict';
import { applySmartDocumentOperations as apply, normalizeSmartDocument } from '../public/core/smart-document.js';
import { createChoiceReferenceResolver, validateChoiceReferenceWrites } from '../public/core/smart-document-choice-reference.js';
import { parseSmartInput } from '../public/smart-document-editor-state.js';

const table = (id, fields, records) => ({ id, title: id, fields, records, views: [{ id: 'grid', title: '表格', type: 'grid' }] });
const scope = { id: 'scope', title: '区域', type: 'select', options: ['北', '南'] };
const add = (id, values) => ({ type: 'record:add', tableId: 'input', record: { id, values } });
const raw = () => ({ version: 1, activeTableId: 'input', tables: [
  table('input', [scope, { id: 'pick', title: '报价单位', type: 'select', options: ['原本地选项'], defaultValue: '原本地选项', choiceReference: {
    tableId: 'source', fieldId: 'options', mode: 'all', rules: [{ sourceFieldId: 'scope', currentFieldId: 'scope' }],
  } }], [{ id: 'old', values: { scope: '北', pick: '历史单位' } }]),
  table('source', [scope, { id: 'options', title: '可用单位', type: 'multiSelect', options: ['甲', '乙', '丙', '未使用'] }], [
    { id: 'north', values: { scope: '北', options: ['乙', '甲'] } },
    { id: 'south', values: { scope: '南', options: ['乙', '丙'] } },
  ]),
] });

test('linked single selection accepts only source record options matching the prospective row', () => {
  const doc = raw();
  const added = apply(doc, [add('good', { scope: '北', pick: '甲' }), add('blank', { scope: '南' })]);
  assert.deepEqual(added.tables[0].records.map(record => record.values.pick), ['历史单位', '甲', null]);
  assert.throws(() => apply(added, [add('bad', { scope: '北', pick: '丙' })]), /引用.*可选/);
  assert.throws(() => apply(added, [add('unused', { scope: '北', pick: '未使用' })]), /引用.*可选/);
  assert.throws(() => apply(added, [{ type: 'record:update', tableId: 'input', recordId: 'good', values: { scope: '南', pick: '乙' } }, add('bad', { scope: '南', pick: '甲' })]), /引用.*可选/);
  assert.deepEqual(added.tables[0].records[1].values, { scope: '北', pick: '甲' });
});

test('source record removal leaves old selections intact and blocks reassigning the absent option', () => {
  const doc = apply(raw(), [add('valid', { scope: '北', pick: '甲' }), { type: 'record:remove', tableId: 'source', recordId: 'north' }]);
  assert.equal(normalizeSmartDocument(JSON.parse(JSON.stringify(doc))).tables[0].records[1].values.pick, '甲');
  assert.throws(() => apply(doc, [add('new', { scope: '北', pick: '甲' })]), /引用.*可选/);
});

test('all and any rules use distinct recorded labels in source order', () => {
  const doc = raw();
  const code = { id: 'code', title: '代号', type: 'text' };
  for (const table of doc.tables) table.fields.push(code);
  const [north, south] = doc.tables[1].records;
  north.values.code = '共同';
  south.values.code = '共同';
  const reference = doc.tables[0].fields[1].choiceReference;
  reference.rules.push({ sourceFieldId: 'code', currentFieldId: 'code' });
  const choices = (document, values) => {
    const { tables } = normalizeSmartDocument(document);
    return createChoiceReferenceResolver(tables)(tables[0].fields[1], values).options;
  };
  assert.deepEqual(choices(doc, { scope: '北', code: '共同' }), ['乙', '甲']);
  assert.deepEqual(choices(doc, { scope: '北', code: '' }), []);
  reference.mode = 'any';
  assert.deepEqual(choices(doc, { scope: '北', code: '共同' }), ['乙', '甲', '丙']);
  assert.deepEqual(choices(doc, { scope: '北', code: '' }), ['乙', '甲']);
});

test('same-table references can use another choice field and reject dependency cycles', () => {
  const doc = raw();
  doc.tables[0].fields[1].choiceReference = { tableId: 'input', fieldId: 'scope' };
  assert.equal(apply(doc, [add('same', { scope: '南', pick: '北' })]).tables[0].records[1].values.pick, '北');
  assert.throws(() => apply(doc, [{ type: 'field:update', tableId: 'input', fieldId: 'scope', patch: {
    choiceReference: { tableId: 'input', fieldId: 'pick' },
  } }]), /不能循环引用/);
});

test('source option rename changes available labels and switching to local choices retains history', () => {
  const updatePick = patch => ({ type: 'field:update', tableId: 'input', fieldId: 'pick', patch });
  const selected = apply(raw(), [add('valid', { scope: '北', pick: '甲' })]);
  const renamed = apply(selected, [{ type: 'field:update', tableId: 'source', fieldId: 'options', patch: {
    options: ['甲改名', '乙', '丙', '未使用'],
  }, choiceChanges: [{ from: '甲', to: '甲改名' }] }]);
  assert.equal(renamed.tables[0].records[1].values.pick, '甲');
  assert.throws(() => apply(renamed, [add('stale', { scope: '北', pick: '甲' })]), /引用.*可选/);
  assert.equal(apply(renamed, [add('renamed', { scope: '北', pick: '甲改名' })]).tables[0].records[2].values.pick, '甲改名');
  assert.equal(apply(renamed, [{ type: 'record:update', tableId: 'input', recordId: 'valid', values: { pick: null } }]).tables[0].records[1].values.pick, null);
  const local = apply(renamed, [updatePick({ choiceReference: null }), add('defaulted', {})]);
  assert.equal(local.tables[0].fields[1].choiceReference, undefined);
  assert.deepEqual(local.tables[0].fields[1].options, ['原本地选项', '历史单位', '甲']);
  assert.deepEqual(local.tables[0].records.map(record => record.values.pick), ['历史单位', '甲', '原本地选项']);
});

test('whole-document and table creation checks reject new unavailable values and preserve existing history', () => {
  const before = normalizeSmartDocument(raw());
  const candidate = structuredClone(before);
  candidate.tables[0].records[0].values.scope = '南';
  assert.doesNotThrow(() => validateChoiceReferenceWrites(before, candidate));
  candidate.tables[0].records[0].values.pick = '甲';
  assert.throws(() => validateChoiceReferenceWrites(before, candidate), /引用.*可选/);
  candidate.tables[0].records[0].values.pick = '丙';
  assert.doesNotThrow(() => validateChoiceReferenceWrites(before, candidate));
  const copy = { ...raw().tables[0], id: 'new-table' };
  assert.throws(() => apply(before, [{ type: 'table:add', table: copy }]), /引用.*可选/);
  copy.records[0].values.pick = '甲';
  assert.equal(apply(before, [{ type: 'table:add', table: copy }]).tables[2].records[0].values.pick, '甲');
});

test('edits to dormant choices cannot migrate linked cell values', () => {
  const doc = raw();
  const field = doc.tables[0].fields[1];
  field.options = ['原本地选项', '历史单位'];
  const updateDormant = { type: 'field:update', tableId: 'input', fieldId: 'pick', patch: { options: ['原本地选项', '改名'] } };
  assert.equal(apply(doc, [updateDormant]).tables[0].records[0].values.pick, '历史单位');
  assert.throws(() => apply(doc, [{ ...updateDormant, choiceChanges: [{ from: '历史单位', to: '改名' }] }]), /引用选项.*迁移/);
});

const rawMulti = () => {
  const doc = raw();
  const [dest] = doc.tables;
  Object.assign(dest.fields[1], { type: 'multiSelect', defaultValue: ['原本地选项'], allowAddOptions: true });
  dest.records[0].values.pick = ['历史单位', '已停用单位'];
  return doc;
};

test('linked multi-selection preserves historical members and checks only additions against the candidate row', () => {
  const doc = rawMulti();
  const update = values => ({ type: 'record:update', tableId: 'input', recordId: 'old', values });
  const ordered = ['丙', '历史单位', '乙'];
  const updated = apply(doc, [update({ scope: '南', pick: ordered }), add('blank', { scope: '南' })]);
  assert.deepEqual(updated.tables[0].records.map(record => record.values.pick), [ordered, null]);
  assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(updated))).tables[0].records[0].values.pick, ordered);
  assert.throws(() => apply(doc, [update({ scope: '南', pick: ['甲', '历史单位'] })]), /引用.*可选/);
  assert.throws(() => apply(updated, [update({ pick: ['丙', '已停用单位'] })]), /引用.*可选/);
  assert.throws(() => apply(doc, [add('new', { scope: '北', pick: ['甲', '历史单位'] })]), /引用.*可选/);
  assert.throws(() => apply(doc, [update({ pick: ['乙', '乙'] })]), /重复/);
  assert.throws(() => apply(doc, [update({ pick: ['乙', 123] })]), /文本/);
  assert.throws(() => apply(doc, [{ type: 'record:addChoice', tableId: 'input', recordId: 'old', fieldId: 'pick', option: '手工添加' }]), /允许填写时添加/);
  assert.deepEqual(parseSmartInput(updated.tables[0].fields[1], '甲，乙'), ['甲', '乙']);
  const before = normalizeSmartDocument(doc);
  assert.doesNotThrow(() => validateChoiceReferenceWrites(before, updated));
  updated.tables[0].records[0].values.pick.push('甲');
  assert.throws(() => validateChoiceReferenceWrites(before, updated), /引用.*可选/);
});

test('linked multi-selection can source a single-select field and restores dormant defaults when disabled', () => {
  const doc = rawMulti();
  const field = doc.tables[0].fields[1];
  field.choiceReference = { tableId: 'source', fieldId: 'scope' };
  field.defaultValue = ['北'];
  assert.throws(() => normalizeSmartDocument(doc), /本地默认值.*本地选项/);
  field.defaultValue = ['原本地选项'];
  const values = ['南', '北'];
  const linked = apply(doc, [add('ordered', { pick: values })]);
  assert.deepEqual(linked.tables[0].records[1].values.pick, values);
  const local = apply(linked, [{ type: 'field:update', tableId: 'input', fieldId: 'pick', patch: { choiceReference: null } }, add('defaulted', {})]);
  assert.deepEqual(local.tables[0].fields[1].options, ['原本地选项', '历史单位', '已停用单位', '南', '北']);
  assert.deepEqual(local.tables[0].records.map(record => record.values.pick), [['历史单位', '已停用单位'], values, ['原本地选项']]);
});
