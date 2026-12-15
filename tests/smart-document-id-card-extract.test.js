import test from 'node:test';
import assert from 'node:assert/strict';
import { applySmartDocumentOperations as apply, normalizeSmartDocument, SMART_DOCUMENT_SCHEMA } from '../public/core/smart-document.js';
import { inspectSmartIdCard } from '../public/core/smart-document-id-card.js';
import { smartIdCardExtractValueType } from '../public/core/smart-document-id-card-extract.js';
import { formatSmartValue, projectSmartRecords, projectSmartTable } from '../public/core/smart-document-query.js';

// The province-level code 110000 is not a person-level address code.
const femaleCard = '11000020000229018X';
const maleCard = '110000200002290198';
const tableId = 'staff';
const parts = ['province', 'birthDate', 'age', 'sex'];
const afterBirthday = '2026-02-28T16:00:00.000Z';
const beforeBirthday = '2026-02-28T15:59:59.999Z';
const extraction = (part, sourceFieldId = 'card') => ({
  id: part, title: part, type: 'idCardExtract', idCardExtractSettings: { sourceFieldId, part },
});

function fixture() {
  return { version: 1, activeTableId: tableId, tables: [{
    id: tableId, title: '员工', fields: [
      { id: 'title', title: '名称', type: 'text' }, { id: 'card', title: '身份证', type: 'idCard' },
      { id: 'ageForBirth', title: '同日生日年龄', type: 'formula', formula: 'SUMIFS([#age],[#birthDate],DATE(2000,2,29))' },
      ...parts.map(part => extraction(part)),
    ],
    records: [{ id: 'valid', values: { title: '合成样本', card: femaleCard } }, { id: 'empty', values: { title: '未填写' } }],
    views: [{ id: 'grid', title: '表格', type: 'grid' }],
  }] };
}

const readParts = record => parts.map(part => record.values[part]);

test('every ID extraction part projects a typed value and reacts to the source record edit', () => {
  const document = normalizeSmartDocument(fixture());
  const { fields, records } = projectSmartTable(document, { now: afterBirthday });
  assert.deepEqual(readParts(records[0]), ['北京', '2000-02-29', 26, '女性']);
  assert.deepEqual(readParts(records[1]), [null, null, null, null]);
  const age = fields.find(field => field.id === 'age');
  assert.equal(formatSmartValue(age, records[0].values.age), '26岁');
  assert.deepEqual(projectSmartTable(document, { now: afterBirthday, search: '26岁' }).records.map(row => row.id), ['valid']);
  assert.equal(records[0].values.ageForBirth, 26);
  assert.deepEqual(records[0].issues, []);
  assert.deepEqual(fields.slice(-4).map(smartIdCardExtractValueType), ['text', 'date', 'number', 'text']);
  const edited = apply(document, [{ type: 'record:update', tableId, recordId: 'valid', values: { card: maleCard } }]);
  assert.equal(projectSmartTable(edited, { now: afterBirthday }).records[0].values.sex, '男性');
  assert.throws(() => apply(edited, [
    { type: 'field:add', tableId, field: { id: 'alternate', title: '第二身份证', type: 'idCard', defaultValue: femaleCard } },
    { type: 'field:update', tableId, fieldId: 'sex', patch: { idCardExtractSettings: { sourceFieldId: 'alternate', part: 'sex' } } },
  ]), /已停用/u);
  assert.equal(edited.tables[0].fields.some(field => field.id === 'alternate'), false);
});

test('integer age and future dates use the projection instant at Shanghai midnight', () => {
  const document = normalizeSmartDocument(fixture());
  assert.equal(projectSmartTable(document, { now: beforeBirthday }).records[0].values.age, 25);
  assert.equal(projectSmartTable(document, { now: afterBirthday }).records[0].values.age, 26);
  const beforeBirth = '2000-02-28T15:59:59.999Z';
  const atBirth = '2000-02-28T16:00:00.000Z';
  assert.deepEqual(readParts(projectSmartTable(document, { now: beforeBirth }).records[0]), [null, null, null, null]);
  assert.deepEqual(readParts(projectSmartTable(document, { now: atBirth }).records[0]), ['北京', '2000-02-29', 0, '女性']);
  assert.match(inspectSmartIdCard(femaleCard, beforeBirth).error, /生日无效/);
  assert.equal(inspectSmartIdCard(femaleCard, atBirth).birthDate, '2000-02-29');
});

test('a damaged projected source produces no extractable data and checked writes still reject it', () => {
  const document = normalizeSmartDocument(fixture());
  const damaged = femaleCard.slice(0, -1) + '0';
  assert.throws(() => apply(document, [{ type: 'record:update', tableId, recordId: 'valid', values: { card: damaged } }]), /校验码无效/);
  const staged = structuredClone(document);
  const table = staged.tables[0];
  table.records[0].values.card = damaged;
  assert.deepEqual(readParts(projectSmartRecords(staged, table, afterBirthday)[0]), [null, null, null, null]);
});

test('ID extraction consumes a live native ID field and preserves its exact settings in JSON and schema', () => {
  const document = normalizeSmartDocument(fixture());
  const persisted = normalizeSmartDocument(JSON.parse(JSON.stringify(document)));
  assert.deepEqual(persisted.tables[0].fields.slice(-4).map(field => field.idCardExtractSettings),
    parts.map(part => ({ sourceFieldId: 'card', part })));
  assert.deepEqual(readParts(persisted.tables[0].records[0]), [null, null, null, null]);
  const patch = settings => ({ type: 'field:update', tableId, fieldId: 'age', patch: { idCardExtractSettings: settings } });
  for (const sourceFieldId of ['title', 'missing', 'age']) {
    const invalid = fixture();
    invalid.tables[0].fields.find(field => field.id === 'age').idCardExtractSettings.sourceFieldId = sourceFieldId;
    assert.throws(() => normalizeSmartDocument(invalid), /身份证号信息提取|循环/u);
    assert.throws(() => apply(document, [patch({ sourceFieldId, part: 'age' })]), /已停用/u);
  }
  for (const part of ['__proto__', 'invalid', null]) {
    assert.throws(() => apply(document, [patch({ sourceFieldId: 'card', part })]), /提取内容|信息类型/);
  }
  assert.throws(() => apply(document, [{ type: 'field:remove', tableId, fieldId: 'card' }]), /身份证号信息提取/);
  assert.throws(() => apply(document, [{ type: 'field:update', tableId, fieldId: 'card', patch: { type: 'text' } }]), /身份证号信息提取/);
  const schema = SMART_DOCUMENT_SCHEMA.properties.tables.items.properties.fields.items;
  assert.ok(schema.properties.type.enum.includes('idCardExtract'));
  assert.deepEqual(schema.properties.idCardExtractSettings.required, ['sourceFieldId', 'part']);
  assert.deepEqual(schema.properties.idCardExtractSettings.properties.part.enum, parts);
});

test('extractors are read-only, changing the field type clears configuration, and old tables remain readable', () => {
  const document = normalizeSmartDocument(fixture());
  const operation = { type: 'record:update', tableId, recordId: 'valid', values: { age: 27 } };
  assert.throws(() => apply(document, [operation]), /只读/u);
  const forged = fixture();
  forged.tables[0].records[0].values.age = 27;
  assert.throws(() => normalizeSmartDocument(forged), /不能存放手填值/);
  const retyped = apply(document, [{ type: 'field:update', tableId, fieldId: 'age', patch: { type: 'number' } }]);
  assert.equal(retyped.tables[0].fields.find(field => field.id === 'age').idCardExtractSettings, undefined);
  assert.equal(retyped.tables[0].records[0].values.card, femaleCard);
  const old = fixture();
  old.tables[0].fields.splice(2);
  assert.equal(normalizeSmartDocument(old).tables[0].records[0].values.card, femaleCard);
});
