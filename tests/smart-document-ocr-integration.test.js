import assert from 'node:assert/strict';
import test from 'node:test';
import { applySmartDocumentOperations, normalizeSmartDocument } from '../public/core/smart-document.js';
import { projectSmartRecords } from '../public/core/smart-document-query.js';
import { ocrAttachmentSignature } from '../public/core/smart-document-ocr.js';

const image = { name: '样图.png', url: 'local-asset:a_' + 'a'.repeat(32), mime: 'image/png' };
const snapshot = { kind: 'licensePlate', sourceSignature: ocrAttachmentSignature([image]), status: 'recognized',
  documents: [{ fileName: image.name, facts: { plateNumber: '0123', plateColor: '蓝色' } }],
};
const output = (id, title, part) => ({ id, title, type: 'ocrResult',
  ocrOutputSettings: { recognitionFieldId: 'ocr', kind: 'licensePlate', part } });
function fixture() {
  return normalizeSmartDocument({ version: 1, activeTableId: 't', tables: [{
    id: 't', title: '历史证照', fields: [
      { id: 'name', title: '名称', type: 'text' }, { id: 'files', title: '附件', type: 'attachment' },
      { id: 'ocr', title: '车牌识别', type: 'ocrRecognition', ocrRecognitionSettings: {
        kind: 'licensePlate', sourceFieldId: 'files', parts: ['plateNumber', 'plateColor'], autoUpdate: true,
      } },
      output('plate', '车牌号码', 'plateNumber'), output('color', '车牌颜色', 'plateColor'),
    ], records: [{ id: 'r', values: { name: '示例', files: [image], ocr: snapshot } }],
    views: [{ id: 'grid', title: '表格', type: 'grid' }],
  }] });
}
const apply = (document, ...operations) => applySmartDocumentOperations(document, operations.map(op => ({ tableId: 't', ...op })));

test('archived certificate fields retain their IDs and project saved facts', () => {
  const document = fixture(), [table] = document.tables;
  assert.deepEqual(table.fields.filter(field => field.type === 'ocrResult').map(field => field.id), ['plate', 'color']);
  assert.equal(projectSmartRecords(document, table)[0].values.plate, '0123');
  assert.equal(table.records[0].values.plate, null);
  assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(document))), document);
  assert.throws(() => apply(document, { type: 'record:applyOcr', fieldId: 'ocr', sourceFieldId: 'files',
    results: [{ recordId: 'r', value: snapshot }] }), /停用/u);
  assert.throws(() => apply(document, { type: 'field:update', fieldId: 'ocr', patch: {
    ocrRecognitionSettings: { ...table.fields[2].ocrRecognitionSettings, parts: ['plateColor'] },
  } }), /停用/u);
});

test('editing the attachment preserves the archived certificate data', () => {
  const document = fixture();
  const changed = apply(document, { type: 'record:update', recordId: 'r', values: { files: [] } });
  assert.deepEqual(changed.tables[0].records[0].values.ocr, snapshot);
  assert.equal(projectSmartRecords(changed, changed.tables[0])[0].values.plate, null);
  assert.throws(() => apply(document, { type: 'field:remove', fieldId: 'files' }), /附件字段/u);
});

test('archived rows and tables can be duplicated with the attachment and result intact', () => {
  const document = fixture();
  const duplicatedRow = apply(document, { type: 'record:duplicate', recordId: 'r' }).tables[0].records[1];
  assert.equal(duplicatedRow.values.ocr.sourceSignature, snapshot.sourceSignature);
  const duplicated = apply(document, { type: 'table:duplicate' });
  const table = duplicated.tables.find(item => item.id !== 't');
  const plate = table.fields.find(field => field.ocrOutputSettings?.part === 'plateNumber');
  assert.equal(projectSmartRecords(duplicated, table)[0].values[plate.id], '0123');
});
