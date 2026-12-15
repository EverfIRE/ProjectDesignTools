import test from 'node:test';
import assert from 'node:assert/strict';
import * as fieldTemplates from '../public/core/smart-document-field-templates.js';

const { canSavePersonalFieldTemplate, createPersonalFieldTemplateStore, applyPersonalFieldTemplate, normalizeSmartFieldTemplate } = fieldTemplates;

function fixtureStorage() {
  const state = new Map();
  const storage = () => ({ getItem: key => state.get(key), setItem: (key, value) => state.set(key, value) });
  return { storage, state };
}

test('personal field templates require an available identity key and check authorization on each access', () => {
  const { storage, state } = fixtureStorage();
  const field = { type: 'date', title: '交付日期', dateFormat: { pattern: 'YYYY/MM/DD', showWeekday: false } };
  assert.throws(() => createPersonalFieldTemplateStore(storage, undefined).save(field), /账号|身份/);
  assert.equal(state.size, 0);
  let authorized = true;
  const store = createPersonalFieldTemplateStore(storage, 'fixture-actor', () => { if (!authorized) throw Error('编辑权限已改变'); });
  const item = store.save(field);
  assert.deepEqual(store.list(), [item]);
  authorized = false;
  assert.throws(store.list, /编辑权限/);
  assert.throws(() => store.save(field), /编辑权限/);
  assert.throws(() => store.remove(item.id), /编辑权限/);
  authorized = true;
  assert.deepEqual(store.list(), [item]);
});

test('personal field templates reject configurations tied to fields, people or media', () => {
  const { storage, state } = fixtureStorage();
  const store = createPersonalFieldTemplateStore(storage, 'fixture-actor');
  const person = { id: 'source', type: 'contact', title: '负责人', multipleContacts: false, contactDefault: 'recordCreator' };
  for (const invalid of [
    { type: 'dateInterval', title: '间隔', dateIntervalSettings: { startFieldId: 'start', endFieldId: 'end' } },
    { type: 'recordLink', title: '前置任务', recordLinkSettings: { tableId: 'tasks', multiple: true } },
    { type: 'formula', title: '计算', formula: '[amount]*2' },
    { ...person, defaultValue: [{ id: 'member', name: '项目成员' }] },
    { ...person, personInfoSettings: { parts: ['department'] } },
    { type: 'createdBy', title: '创建人', personInfoSettings: { parts: ['email'] } },
    { type: 'select', title: '选择', options: [], choiceReference: { tableId: 'tasks', fieldId: 'status' } },
    { type: 'attachment', title: '照片', defaultValue: [{ url: `local-asset:a_${'a'.repeat(32)}`, name: '照片.png' }] },
    { type: 'updatedAt', title: '修改时间', trackedFieldIds: ['title'] },
  ]) {
    assert.equal(canSavePersonalFieldTemplate(invalid), false);
    assert.throws(() => store.save(invalid), /引用/);
  }
  assert.equal(state.size, 0);
  assert.deepEqual(store.save(person).field, { type: 'contact', title: '负责人', multipleContacts: false, contactDefault: 'recordCreator' });
});

test('personal formula templates bind named sources without reusing source IDs or changing literal strings', () => {
  const { storage } = fixtureStorage();
  const store = createPersonalFieldTemplateStore(storage, 'fixture-actor');
  const source = [
    { id: 'old', title: '订单', fields: [{ id: 'amount', title: '数量' }, { id: 'price', title: '单价' }] },
    { id: 'ledger', title: '价格表', fields: [{ id: 'total', title: '参考价格' }] },
  ];
  const destination = [
    { id: 'new', title: '次月订单', fields: [{ id: 'amount', title: '无关' }, { id: 'qty', title: '数量' }, { id: 'cost', title: '单价' }] },
    { id: 'catalog', title: '价格表', fields: [{ id: 'unit', title: '参考价格' }] },
  ];
  const field = {
    type: 'formula', title: '核对', formula: '=CONCAT([@amount],SUM([#price]),SUM(ledger![total]),SUM([@[amount]:[price]]),"[@amount]")',
    formulaEditorMode: 'advanced',
  };
  store.save(field, { tables: source, tableId: 'old' });
  const [template] = store.list();
  assert.equal(applyPersonalFieldTemplate(template, { tables: destination, tableId: 'new' }).formula,
    '=CONCAT([@qty],SUM([#cost]),SUM(catalog![unit]),SUM([@[qty]:[cost]]),"[@amount]")');
  assert.equal(applyPersonalFieldTemplate(template, { tables: destination, tableId: 'new' }).formulaEditorMode, 'advanced');
  assert.throws(() => applyPersonalFieldTemplate(template, { tables: destination.slice(0, 1), tableId: 'new' }), /价格表.*不存在/);
  destination[0].fields.push({ id: 'another', title: '数量' });
  assert.throws(() => applyPersonalFieldTemplate(template, { tables: destination, tableId: 'new' }), /数量.*重名/);
  assert.throws(() => normalizeSmartFieldTemplate(template.field), /引用/);
});
