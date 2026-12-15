import assert from 'node:assert/strict';
import test from 'node:test';
import { applySmartDocumentOperations, createSmartDocument } from '../public/core/smart-document.js';
import { projectSmartLinkedRecords, projectSmartRecordLinkFilter, projectSmartTable } from '../public/core/smart-document-query.js';
import { setSmartRelationSources } from '../public/core/smart-document-relation-sources.js';
import { setSmartPersonInfo, smartPersonInfoRequests } from '../public/core/smart-document-person-info-runtime.js';
import { createSmartPersonInfoLoader } from '../public/smart-document-person-info-reader.js';

const first = `wps:${'a'.repeat(64)}`, second = `wps:${'b'.repeat(64)}`;

function fixture(contactId = first) {
  const tableId = 'table_1';
  const document = applySmartDocumentOperations(createSmartDocument(), [
    { type: 'field:add', tableId, field: { id: 'responsible', title: '负责人', type: 'contact', multipleContacts: false, personInfoSettings: { parts: ['employeeId', 'department'] } } },
    { type: 'record:add', tableId, record: { id: 'sample', values: { field_1: '合成任务', responsible: [{ id: contactId, name: '合成人员' }] } } },
  ]);
  const outputs = document.tables[0].fields.filter(field => field.type === 'personInfoResult');
  return { document, outputs };
}

test('person information is projected for rendering without adding directory values to the saved document', () => {
  const { document: source, outputs } = fixture();
  const document = applySmartDocumentOperations(source, [{ type: 'field:add', tableId: 'table_1',
    field: { id: 'copy', title: '工号引用', type: 'formula', formula: `[@${outputs[1].id}]` } }]);
  assert.deepEqual(smartPersonInfoRequests(document), [{ contactId: first, parts: ['department', 'employeeId'] }]);
  const results = { department: '测试研发部', employeeId: '0006' };
  setSmartPersonInfo(document, (id, part) => id === first ? results[part] : undefined);
  const read = input => outputs.map(field => projectSmartTable(input).records[0].values[field.id]);
  assert.deepEqual(read(document), ['测试研发部', '0006']);
  const filtered = projectSmartTable(document, { options: { filters: [
    { fieldId: outputs[0].id, operator: 'contains', value: '研发' },
  ] } });
  assert.equal(filtered.records[0]?.values.copy, '0006');
  assert.deepEqual(read(structuredClone(document)), [null, null]);
  assert.doesNotMatch(JSON.stringify(document), /测试研发部|0006/);
  setSmartPersonInfo(document, undefined);
  assert.deepEqual(read(document), [null, null]);
});

test('directory projection ignores a late response for a changed record and clears on permission loss', async t => {
  let document = fixture().document, authorized = true;
  const requests = [];
  const loader = createSmartPersonInfoLoader({ getDocument: () => document, reader: {
    isCurrent: () => authorized,
    list(request, { signal }) {
      return new Promise(resolve => requests.push({ request, signal, resolve }));
    },
  } });
  t.after(() => loader.destroy());
  const firstRead = loader.refresh();
  assert.equal(requests[0].request[0].contactId, first);
  document = fixture(second).document;
  const secondRead = loader.refresh();
  assert.equal(requests[0].signal.aborted, true);
  requests[0].resolve({ people: [{ id: first, values: { employeeId: '旧工号' } }] });
  requests[1].resolve({ people: [{ id: second, values: { employeeId: '0007', email: 'unasked@example.invalid' } }] });
  await Promise.all([firstRead, secondRead]);
  assert.equal(loader.value(first, 'employeeId'), undefined);
  assert.equal(loader.value(second, 'employeeId'), '0007');
  assert.equal(loader.value(second, 'email'), undefined);
  authorized = false;
  assert.equal(loader.value(second, 'employeeId'), undefined);
  await loader.refresh();
});

test('external linked records and source filters use the owning session projection', () => {
  const { document: source, outputs } = fixture();
  const tableId = 'table_1', fieldId = 'linked';
  const document = applySmartDocumentOperations(createSmartDocument(), [
    { type: 'field:add', tableId, field: { id: fieldId, type: 'recordLink', title: '关联来源', recordLinkSettings: {
      sourceResourceId: 'source_file', tableId, multiple: true, filter: {
        mode: 'all', rules: [{ targetFieldId: outputs[1].id, operator: 'eq', value: '0006' }],
      },
    } } },
    { type: 'record:add', tableId, record: { id: 'owner', values: { [fieldId]: ['sample'] } } },
  ]);
  setSmartRelationSources(document, () => source);
  setSmartPersonInfo(document, (id, part) => id === first && part === 'employeeId' ? '0006' : undefined);
  const linked = () => projectSmartLinkedRecords(document, { tableId, fieldId, recordId: 'owner' });
  assert.equal(linked().records[0].values[outputs[1].id], '0006');
  const relation = document.tables[0].fields.find(field => field.id === fieldId);
  assert.deepEqual([...projectSmartRecordLinkFilter(document, tableId, relation, { recordId: 'owner' }).matchingIds], ['sample']);
  setSmartPersonInfo(document, undefined);
  assert.equal(linked().records[0].values[outputs[1].id], null);
});
