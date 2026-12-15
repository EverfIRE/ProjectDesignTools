import assert from 'node:assert/strict';
import test from 'node:test';
import { applySmartDocumentOperations, normalizeSmartDocument } from '../public/core/smart-document.js';
import { invoiceAttachmentSignature } from '../public/core/smart-document-invoice.js';
import { formatSmartValue, projectSmartTable } from '../public/core/smart-document-query.js';
import { rewriteSmartTableMedia } from '../public/core/smart-document-media.js';

const original = { url: `local-asset:a_${'0'.repeat(32)}`, name: '合成电子发票.xml', mime: 'application/xml', size: 455 };
const replacement = { ...original, url: `local-asset:a_${'1'.repeat(32)}` };
const tableId = 'invoices';
const parts = [['date', '开票日期', 'issueDate'], ['amount', '税前金额', 'preTaxAmount'], ['number', '发票号码', 'invoiceNumber']];
const invoiceNumber = '01234567890123456789';
const snapshot = { sourceSignature: invoiceAttachmentSignature([original]), status: 'partial', documents: [
  { fileName: original.name, facts: { invoiceNumber, issueDate: '2026-11-20', preTaxAmount: '17.00' } },
] };
function fixture(autoUpdate = true) {
  return normalizeSmartDocument({ version: 1, activeTableId: tableId, tables: [{
    id: tableId, title: '历史发票', fields: [
      { id: 'title', title: '名称', type: 'text' }, { id: 'files', title: '附件', type: 'attachment' },
      { id: 'invoice', title: '电子发票识别', type: 'invoiceRecognition', invoiceRecognitionSettings: {
        sourceFieldId: 'files', parts: parts.map(([, , part]) => part), autoUpdate,
      } },
      ...parts.map(([id, title, part]) => ({ id, title, type: 'invoiceResult',
        invoiceOutputSettings: { recognitionFieldId: 'invoice', part } })),
    ], records: [{ id: 'example', values: { title: '样例', files: [original], invoice: snapshot } }],
    views: [{ id: 'grid', title: '表格', type: 'grid' }],
  }] });
}
const apply = (document, ...ops) => applySmartDocumentOperations(document, ops.map(op => ({ tableId, ...op })));

test('archived invoice columns preserve typed outputs and are read-only', () => {
  const document = fixture(), [table] = document.tables;
  const row = projectSmartTable(document).records[0];
  assert.deepEqual([row.values.date, row.values.amount, row.values.number], ['2026-11-20', 17, invoiceNumber]);
  assert.match(formatSmartValue(table.fields[2], row.values.invoice), /部分/u);
  assert.throws(() => apply(document, { type: 'record:update', recordId: 'example', values: { amount: 18 } }), /只读/u);
  assert.throws(() => apply(document, { type: 'record:update', recordId: 'example', values: { invoice: '内容' } }), /只读/u);
  assert.throws(() => apply(document, { type: 'record:applyInvoice', fieldId: 'invoice', sourceFieldId: 'files', results: [
    { recordId: 'example', value: snapshot },
  ] }), /停用/u);
  assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(document))), document);
  assert.equal(apply(document, { type: 'field:remove', fieldId: 'invoice' }).tables[0].fields.length, 2);
});

test('source changes preserve stored invoice snapshots and historical display rules', () => {
  for (const autoUpdate of [true, false]) {
    const document = fixture(autoUpdate);
    const state = apply(document, { type: 'record:update', recordId: 'example', values: { files: [replacement] } });
    assert.equal(projectSmartTable(state).records[0].values.number, autoUpdate ? null : invoiceNumber);
    const cleared = apply(state, { type: 'record:update', recordId: 'example', values: { files: null } });
    assert.deepEqual(cleared.tables[0].records[0].values.invoice, document.tables[0].records[0].values.invoice);
  }
});

test('rewriting a restored project attachment keeps an up-to-date invoice snapshot linked to its original bytes', () => {
  const restored = { resources: [{ id: 'table', type: 'smartTable', smartTable: fixture() }], pages: [] };
  const target = `/api/projects/p_restored/assets/a_${'2'.repeat(32)}`;
  rewriteSmartTableMedia(restored, new Map([[original.url, target]]));
  const next = normalizeSmartDocument(restored.resources[0].smartTable);
  assert.equal(next.tables[0].records[0].values.files[0].url, target);
  assert.equal(projectSmartTable(next).records[0].values.number, invoiceNumber);
});
