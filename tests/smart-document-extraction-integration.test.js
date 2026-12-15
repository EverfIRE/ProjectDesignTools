import assert from 'node:assert/strict';
import test from 'node:test';
import { applySmartDocumentOperations, normalizeSmartDocument } from '../public/core/smart-document.js';
import { projectSmartRecords } from '../public/core/smart-document-query.js';
import { smartExtractionSettingsSignature, smartExtractionSourceSignature } from '../public/core/smart-document-extraction.js';

const kind = 'contractManagement', text = '合成采购合同，款项 52 元';
const outputs = [
  { id: 'contractName', systemId: 'contractName', title: '合同名称', type: 'text', instructions: '从正文中读取合同名称' },
  { id: 'price', title: '合同款项', type: 'currency', instructions: '读取明确写明的金额' },
];
const settings = { kind, sourceFieldId: 'text', model: 'default', autoUpdate: true, outputs };
const snapshot = { kind, status: 'recognized', sourceSignature: smartExtractionSourceSignature(text),
  settingsSignature: smartExtractionSettingsSignature(settings), facts: { contractName: '合成采购合同', price: 52 } };

function fixture(corrections = [null]) {
  return normalizeSmartDocument({ version: 1, activeTableId: 't', tables: [{
    id: 't', title: '历史合同', fields: [
      { id: 'text', title: '合同正文', type: 'text' },
      { id: 'contract', title: '合同管理', type: 'documentExtraction', documentExtractionSettings: settings },
      ...outputs.map(({ id, title, type }) => ({ id, title, type: 'documentExtractionResult', documentExtractionOutputSettings: {
        extractionFieldId: 'contract', outputId: id, outputType: type,
      } })),
    ], records: corrections.map((value, index) => ({ id: `r${index}`, values: { text, contract: snapshot, contractName: value } })),
    views: [{ id: 'grid', title: '表格', type: 'grid' }],
  }] });
}
const apply = (document, ...operations) => applySmartDocumentOperations(document, operations.map(op => ({ tableId: 't', ...op })));
const projected = document => projectSmartRecords(document, document.tables[0]).map(row => row.values);

test('archived extraction projects typed outputs and cannot run or change settings', () => {
  const document = fixture();
  const [row] = projected(document);
  assert.deepEqual([row.contractName, row.price], ['合成采购合同', 52]);
  assert.throws(() => apply(document, { type: 'record:applyExtraction', fieldId: 'contract', sourceFieldId: 'text',
    results: [{ recordId: 'r0', value: snapshot }] }), /停用/u);
  assert.throws(() => apply(document, { type: 'field:update', fieldId: 'contract', patch: {
    documentExtractionSettings: { ...settings, model: { accountId: 'ab'.repeat(32) } },
  } }), /停用/u);
  assert.throws(() => apply(document, { type: 'field:remove', fieldId: 'text' }), /来源/u);
  assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(document))), document);
});

test('archived manual text corrections distinguish cleared values from original values', () => {
  const manual = { manualValue: '00052\n甲方确认' };
  const document = fixture([null, manual, { manualValue: null }]);
  assert.deepEqual(projected(document).map(row => row.contractName), ['合成采购合同', manual.manualValue, null]);
  assert.deepEqual(projected(document).map(row => row.price), [52, 52, 52]);
  const edited = apply(document, { type: 'record:update', recordId: 'r1', values: { text: '新合同' } });
  assert.deepEqual(edited.tables[0].records[1].values.contract, snapshot);
  assert.equal(projected(edited)[1].contractName, manual.manualValue);
  assert.equal(projected(edited)[1].price, null);
  assert.throws(() => apply(edited, { type: 'record:correctExtraction', recordId: 'r1', fieldId: 'contractName', value: null }), /停用/u);
  const duplicate = apply(edited, { type: 'record:duplicate', recordId: 'r1' });
  assert.deepEqual(duplicate.tables[0].records.filter(row => row.values.contractName?.manualValue === manual.manualValue).length, 2);
});

test('archived extraction rejects malformed corrections and corrections on incompatible columns', () => {
  for (const [field, value] of [
    ['contractName', { manualValue: 1 }], ['contractName', { manualValue: '额外', another: true }],
    ['price', { manualValue: '金额' }], ['text', { manualValue: '正文' }],
  ]) {
    const document = fixture();
    document.tables[0].records[0].values[field] = value;
    assert.throws(() => normalizeSmartDocument(document), /修正|值|文本/u);
  }
});
