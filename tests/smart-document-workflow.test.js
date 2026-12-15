import assert from 'node:assert/strict';
import test from 'node:test';
import { applySmartDocumentOperations, createSmartDocument, normalizeSmartDocument, SMART_FIELD_TYPES } from '../public/core/smart-document.js';
import { projectSmartRecords } from '../public/core/smart-document-query.js';

test('legacy Coze and Dify columns become ordinary long text without dropping saved results or references', () => {
  const raw = createSmartDocument();
  const table = raw.tables[0];
  table.fields.push(
    { id: 'coze', title: '旧扣子结果', type: 'workflow', width: 240, workflowSettings: {
      provider: 'coze', workflowId: '12345678901234567890', autoUpdate: true,
      parameters: [{ type: 'text', text: '{"text": ' }, { type: 'field', fieldId: 'field_1' }, { type: 'text', text: '}' }],
    } },
    { id: 'dify', title: '旧 Dify 结果', type: 'workflow', workflowSettings: {
      provider: 'dify', baseUrl: 'https://api.dify.ai/v1', resultVariable: 'answer', credentialId: 'b'.repeat(64),
    } },
  );
  const history = [{ fieldIds: ['coze'], updatedAt: '2026-11-24T12:00:00Z' }];
  table.records.push(
    { id: 'row', values: { field_1: '新正文', coze: { signature: 'a'.repeat(64), value: '前次结果\n 第二行 ' }, dify: { signature: 'b'.repeat(64), value: '旧摘要' } }, fieldUpdates: history },
    { id: 'blank', values: { dify: { signature: 'c'.repeat(64), value: null } } },
  );
  table.views[0].options.filters = [{ fieldId: 'dify', operator: 'contains', value: '旧摘要' }];

  const document = normalizeSmartDocument(raw);
  const migrated = document.tables[0];
  assert.deepEqual(migrated.fields.slice(-2), [
    { id: 'coze', title: '旧扣子结果', type: 'longText', width: 240 },
    { id: 'dify', title: '旧 Dify 结果', type: 'longText' },
  ]);
  assert.equal(migrated.records[0].values.coze, '前次结果\n 第二行 ');
  assert.equal(migrated.records[0].values.dify, '旧摘要');
  assert.equal(migrated.records[1].values.dify, null);
  assert.deepEqual(migrated.records[0].fieldUpdates, history);
  assert.deepEqual(migrated.views[0].options.filters, table.views[0].options.filters);
  assert.equal(projectSmartRecords(document, migrated)[0].values.coze, '前次结果\n 第二行 ');

  const edited = applySmartDocumentOperations(document, [
    { type: 'record:update', tableId: table.id, recordId: 'row', values: { field_1: '另一段正文', dify: '手工修订' } },
  ]);
  assert.equal(edited.tables[0].records[0].values.coze, '前次结果\n 第二行 ');
  assert.equal(edited.tables[0].records[0].values.dify, '手工修订');
  assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(edited))), edited);

  assert.equal(Object.hasOwn(SMART_FIELD_TYPES, 'workflow'), false);
  assert.throws(() => applySmartDocumentOperations(document, [
    { type: 'field:add', tableId: table.id, field: table.fields[3] },
  ]), /停用/u);
  assert.throws(() => applySmartDocumentOperations(document, [
    { type: 'record:applyWorkflow', tableId: table.id, fieldId: 'coze', results: [] },
  ]), /停用/u);
});
