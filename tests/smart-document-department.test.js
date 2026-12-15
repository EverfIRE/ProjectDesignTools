import test from 'node:test';
import assert from 'node:assert/strict';
import { applySmartDocumentOperations as apply, createSmartDocument, normalizeSmartDocument } from '../public/core/smart-document.js';
import { formatSmartValue, matchesSmartCondition } from '../public/core/smart-document-query.js';
import { renderSmartBody } from '../public/smart-document-render.js';

const tableId = 'table_1';
const addField = field => ({ type: 'field:add', tableId, field });
const updateField = (fieldId, patch) => ({ type: 'field:update', tableId, fieldId, patch });
const add = (id, departments) => ({ type: 'record:add', tableId, record: { id, values: { dept: departments } } });
const department = { id: 'dept', title: '部门', type: 'department' };
const north = { id: 'north:ops', name: '运营', path: '北区 / 运营' };
const south = { id: 'south:ops', name: '运营', path: '南区 / 运营' };

test('department cells save IDs and names separately, display paths, and preserve snapshots offline', () => {
  const doc = apply(createSmartDocument(), [
    addField({ ...department, departmentSettings: { multiple: true, fullPath: true } }),
    add('a', [north, south]),
  ]);
  const field = doc.tables[0].fields.at(-1);
  assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(doc))), doc);
  assert.deepEqual(doc.tables[0].records[0].values.dept, [north, south]);
  assert.equal(formatSmartValue(field, [north, south]), '北区 / 运营、南区 / 运营');
  assert.equal(matchesSmartCondition([north, south], { operator: 'contains', value: '北区' }, field), true);
  assert.match(renderSmartBody(doc, { editable: false }).html, /北区 \/ 运营/);
  assert.throws(() => apply(doc, [add('b', [north, { ...north, name: '分部' }])]), /部门.*重复/);
  const unique = apply(doc, [updateField('dept', { unique: true })]);
  assert.throws(() => apply(unique, [add('b', [south, { ...north, name: '分部' }])]), /只能|重复/);
});

test('automatic department fields require an existing single-contact source without affecting existing snapshots', () => {
  const doc = apply(createSmartDocument(), [
    addField({ id: 'person', title: '成员', type: 'contact', multipleContacts: false }), addField(department), add('a', [north]),
  ]);
  assert.deepEqual(doc.tables[0].fields.at(-1).departmentSettings, { multiple: false, fullPath: false });
  assert.throws(() => apply(doc, [add('b', [north, south])]), /一个部门/);
  assert.throws(() => apply(doc, [updateField('dept', { departmentSettings: { sourceContactFieldId: 'field_1' } })]), /单个联系人/);
  const automatic = apply(doc, [updateField('dept', { departmentSettings: { sourceContactFieldId: 'person' } })]);
  assert.deepEqual(automatic.tables[0].records[0].values.dept, [north]);
  assert.throws(() => apply(automatic, [updateField('person', { multipleContacts: true })]), /单个联系人/);
  assert.throws(() => apply(automatic, [{ type: 'field:remove', tableId, fieldId: 'person' }]), /单个联系人/);
});
