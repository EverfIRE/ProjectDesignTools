import assert from 'node:assert/strict';
import test from 'node:test';
import { applySmartDocumentOperations, normalizeSmartDocument, smartDerivedFieldOrder } from '../public/core/smart-document.js';

const account = { id: `wps:${'a'.repeat(64)}`, name: '同名用户' };
const contact = { id: 'contact', title: '负责人', type: 'contact', multipleContacts: false };
const creator = { id: 'creator', title: '创建人', type: 'createdBy' };
const baseFields = [
  { id: 'text', title: '记录', type: 'text' },
  contact,
  { id: 'tail', title: '其他字段', type: 'text' },
];
const initial = (fields = baseFields, people = [account]) => ({
  version: 1, activeTableId: 't', tables: [{
    id: 't', title: '人员扩展', fields: structuredClone(fields),
    records: [{ id: 'r', values: { text: '任务', contact: people }, createdBy: account }],
    views: [{ id: 'grid', title: '表格', type: 'grid' }],
  }],
});
const apply = (document, ...operations) => applySmartDocumentOperations(document, operations.map(operation => ({ tableId: 't', ...operation })));
const configure = (document, parts) => apply(document, { type: 'field:update', fieldId: 'contact', patch: { personInfoSettings: { parts } } });
const outputFields = document => document.tables[0].fields.filter(field => field.type === 'personInfoResult');

test('contact extension inserts checked outputs after the source in canonical order and preserves retained IDs and titles', () => {
  const configured = configure(initial(), ['employeeId', 'department']);
  const [department, employee] = outputFields(configured);
  assert.deepEqual(configured.tables[0].fields.map(field => field.title), ['记录', '负责人', '部门', '工号', '其他字段']);
  assert.deepEqual(configured.tables[0].fields[1].personInfoSettings, { parts: ['department', 'employeeId'] });
  assert.deepEqual(department.personInfoOutputSettings, { sourceFieldId: 'contact', part: 'department' });

  const updated = apply(configured,
    { type: 'field:update', fieldId: employee.id, patch: { title: '自定义工号标题' } },
    { type: 'field:update', fieldId: 'contact', patch: { personInfoSettings: { parts: ['email', 'employeeId'] } } });
  assert.deepEqual(updated.tables[0].fields.map(field => field.title), ['记录', '负责人', '企业邮箱', '自定义工号标题', '其他字段']);
  assert.equal(outputFields(updated)[1].id, employee.id);
  assert.equal(updated.tables[0].records[0].values[employee.id], null);
  assert.equal(Object.hasOwn(updated.tables[0].records[0].values, department.id), false);
  assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(updated))), updated);
});

test('adding an extended creator column and clearing individual or all parts preserve the opt-in distinction', () => {
  const first = apply(initial(), { type: 'field:add', field: { ...creator, personInfoSettings: { parts: ['manager'] } } });
  const [output] = outputFields(first);
  assert.deepEqual(output.personInfoOutputSettings, { sourceFieldId: 'creator', part: 'manager' });
  assert.deepEqual(smartDerivedFieldOrder(first.tables, 't').find(node => node.field.id === output.id).refs, ['t/creator']);

  const cleared = apply(first, { type: 'field:remove', fieldId: output.id });
  assert.deepEqual(cleared.tables[0].fields.find(field => field.id === 'creator').personInfoSettings, { parts: [] });
  assert.equal(outputFields(cleared).length, 0);
  const disabled = apply(cleared, { type: 'field:update', fieldId: 'creator', patch: { personInfoSettings: null } });
  assert.equal(Object.hasOwn(disabled.tables[0].fields.find(field => field.id === 'creator'), 'personInfoSettings'), false);
});

test('enabling person expansion requires a single-person source and preserves values on failure', () => {
  const multiple = initial([baseFields[0], { ...contact, multipleContacts: true }, baseFields[2]], [account, { id: 'local', name: '其他联系人' }]);
  const before = structuredClone(multiple);
  assert.throws(() => configure(multiple, ['department']), /单选|一位/);
  assert.throws(() => apply(multiple, { type: 'field:update', fieldId: 'contact',
    patch: { multipleContacts: false, personInfoSettings: { parts: ['department'] } },
  }), /一位/);
  assert.deepEqual(multiple, before);
  assert.throws(() => apply(initial(), { type: 'field:update', fieldId: 'text',
    patch: { personInfoSettings: { parts: [] } },
  }), /联系人|创建人/);
  assert.throws(() => configure(initial(), ['department', 'department']), /重复/);
  assert.throws(() => configure(initial(), ['unknown']), /扩展|信息/);
});

test('generated personnel fields reject authored values and orphaned or duplicate outputs', () => {
  const configured = configure(initial(), ['email']);
  const [email] = outputFields(configured);
  const malformed = structuredClone(configured);
  malformed.tables[0].records[0].values[email.id] = 'forged@example.test';
  assert.throws(() => normalizeSmartDocument(malformed), /不能存放手填值/);
  assert.throws(() => apply(configured, { type: 'record:update', recordId: 'r', values: { [email.id]: 'forged@example.test' } }), /不能直接编辑/);
  assert.throws(() => apply(configured, { type: 'field:add', field: { ...email, id: 'forged' } }), /扩展|人员/);
  assert.throws(() => apply(configured, { type: 'field:update', fieldId: email.id,
    patch: { personInfoOutputSettings: { sourceFieldId: 'contact', part: 'department' } },
  }), /扩展|人员/);

  const duplicate = structuredClone(configured);
  duplicate.tables[0].fields.push({ ...duplicate.tables[0].fields[2], id: 'duplicate' });
  assert.throws(() => normalizeSmartDocument(duplicate), /扩展|人员/);
  const missing = structuredClone(configured);
  missing.tables[0].fields = missing.tables[0].fields.filter(field => field.id !== email.id);
  delete missing.tables[0].records[0].values[email.id];
  assert.throws(() => normalizeSmartDocument(missing), /扩展|人员/);
});

test('removing person outputs is atomic when another field depends on them', () => {
  const configured = configure(initial(), ['department', 'email']);
  const [department] = outputFields(configured);
  const dependent = apply(configured, { type: 'field:add', field: {
    id: 'derived', type: 'formula', title: '公式', formula: `CONCAT([${department.id}])`,
  } });
  const before = structuredClone(dependent);
  assert.throws(() => configure(dependent, ['email']), /公式/);
  assert.throws(() => apply(dependent, { type: 'field:remove', fieldId: 'contact' }), /公式/);
  assert.deepEqual(dependent, before);
  const removed = apply(configured, { type: 'field:remove', fieldId: 'contact' });
  assert.equal(outputFields(removed).length, 0);
});

test('person information reads only one verified-style contact ID or stored creator identity', async () => {
  const { smartPersonInfoContactId } = await import('../public/core/smart-document-person-info.js');
  const record = { values: { contact: [account], creator: account }, createdBy: account };
  assert.equal(smartPersonInfoContactId(contact, record), account.id);
  assert.equal(smartPersonInfoContactId(creator, record), account.id);
  assert.equal(smartPersonInfoContactId(creator, { ...record, createdBy: account.id }), undefined);
  assert.equal(smartPersonInfoContactId(creator, { ...record, createdBy: { id: 'local', name: account.name } }), undefined);
  assert.equal(smartPersonInfoContactId(contact, { values: { contact: [account, account] } }), undefined);
  assert.equal(smartPersonInfoContactId(contact, { values: { contact: [{ ...account, id: 'wps:incomplete' }] } }), undefined);
  assert.equal(smartPersonInfoContactId({ ...contact, multipleContacts: true }, record), undefined);
});
