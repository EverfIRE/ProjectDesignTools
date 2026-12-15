import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';

import {
  SMART_INVOICE_PARTS, normalizeSmartInvoiceSettings, normalizeSmartInvoiceOutputSettings,
  invoiceAttachmentSignature, normalizeSmartInvoiceSnapshot, smartInvoiceOutputType,
  smartInvoiceOutputValue, formatSmartInvoiceSnapshot,
} from '../public/core/smart-document-invoice.js';

const allParts = ['issueDate', 'preTaxAmount', 'totalAmount', 'totalAmountInChinese', 'taxAmount',
  'invoiceNumber', 'buyerName', 'buyerTaxId', 'sellerName', 'sellerTaxId'];
const sourceSignature = 'a'.repeat(64);
const facts = { sellerTaxId: '00000000000000000A', totalAmount: '-70.20', invoiceNumber: '01234567890123456789',
  issueDate: '2024-02-29', preTaxAmount: '-60.00', taxAmount: '-10.20', sellerName: '示例企业' };
const first = { fileName: '发票.xml', facts };
const second = { fileName: '另一份.xml', facts: { invoiceNumber: '11234567890123456789', buyerName: '第二份购买方' } };
const base = { sourceSignature, status: 'partial', documents: [first] };

test('uses the verified invoice result order, types and defaults', () => {
  assert.deepEqual(Object.keys(SMART_INVOICE_PARTS), allParts);
  assert.deepEqual(allParts.map(part => SMART_INVOICE_PARTS[part].type),
    ['date', 'number', 'text', 'text', 'number', 'text', 'text', 'text', 'text', 'text']);
  assert.deepEqual(normalizeSmartInvoiceSettings({ sourceFieldId: 'file-a' }), {
    sourceFieldId: 'file-a', parts: allParts, autoUpdate: true,
  });
  assert.deepEqual(normalizeSmartInvoiceSettings({
    sourceFieldId: 'file-a', parts: ['sellerName', 'invoiceNumber'], autoUpdate: false,
  }), { sourceFieldId: 'file-a', parts: ['invoiceNumber', 'sellerName'], autoUpdate: false });
  assert.deepEqual(normalizeSmartInvoiceSettings({ sourceFieldId: 'file-a', parts: [] }), {
    sourceFieldId: 'file-a', parts: [], autoUpdate: true,
  });
  assert.deepEqual(normalizeSmartInvoiceSettings({ sourceFieldId: 'file-a', parts: [], autoUpdateImages: false }), {
    sourceFieldId: 'file-a', parts: [], autoUpdate: true,
  });
  assert.deepEqual(normalizeSmartInvoiceSettings({ sourceFieldId: 'file-a', parts: [], autoUpdate: false, autoUpdateImages: true }), {
    sourceFieldId: 'file-a', parts: [], autoUpdate: false, autoUpdateImages: true,
  });
});

test('rejects ambiguous or malformed recognition and result-column settings', () => {
  for (const settings of [{ sourceFieldId: 'constructor' }, { sourceFieldId: 'file/a' },
    { sourceFieldId: 'files', parts: ['issueDate', 'issueDate'] },
    { sourceFieldId: 'files', parts: ['unknown'] }, { sourceFieldId: 'files', parts: Array(1) },
    { sourceFieldId: 'files', autoUpdate: 'false' }, { sourceFieldId: 'files', autoUpdateImages: 'true' },
    { sourceFieldId: 'files', unrelated: false }]) {
    assert.throws(() => normalizeSmartInvoiceSettings(settings));
  }
  assert.deepEqual(normalizeSmartInvoiceOutputSettings({ recognitionFieldId: 'rec-1', part: 'buyerTaxId' }), {
    recognitionFieldId: 'rec-1', part: 'buyerTaxId',
  });
  assert.throws(() => normalizeSmartInvoiceOutputSettings({ recognitionFieldId: '__proto__', part: 'invoiceNumber' }));
  assert.throws(() => normalizeSmartInvoiceOutputSettings({ recognitionFieldId: 'valid', part: 'toString' }));
});

test('fingerprints attachment identities in order and ignores watermarks', () => {
  const one = { url: 'local-asset:a_11111111111111111111111111111111', name: '发票.xml', mime: 'application/xml', size: 304 };
  const two = { name: '其他.xml', url: 'local-asset:a_22222222222222222222222222222222' };
  const expected = createHash('sha256').update(JSON.stringify([
    [one.url, '发票.xml', 'application/xml', 304], [two.url, '其他.xml', null, null],
  ])).digest('hex');
  assert.equal(invoiceAttachmentSignature([one, two]), expected);
  assert.equal(invoiceAttachmentSignature([{ ...one, watermark: { title: '不同的水印' } }, two]), expected);
  assert.notEqual(invoiceAttachmentSignature([two, one]), expected);
  for (const patch of [{ url: two.url }, { name: '新文件名.xml' }, { mime: 'text/xml' }, { size: 305 }]) {
    assert.notEqual(invoiceAttachmentSignature([{ ...one, ...patch }, two]), expected);
  }
  assert.equal(invoiceAttachmentSignature(null), invoiceAttachmentSignature([]));
  assert.equal(invoiceAttachmentSignature(undefined), invoiceAttachmentSignature([]));
});

test('normalizes all recognized documents but projects results from the first one', () => {
  const snapshot = normalizeSmartInvoiceSnapshot({
    ...base, documents: [{ ...first, missing: ['buyerTaxId', 'buyerName'] }, second],
  });
  assert.deepEqual(snapshot, { ...base, documents: [first, second] });
  const field = { type: 'invoiceResult', invoiceOutputSettings: { recognitionFieldId: 'rec', part: 'taxAmount' } };
  assert.equal(smartInvoiceOutputType(field), 'number');
  assert.equal(smartInvoiceOutputType({ type: 'text' }), 'text');
  assert.equal(smartInvoiceOutputValue(snapshot, 'invoiceNumber'), '01234567890123456789');
  assert.equal(smartInvoiceOutputValue(snapshot, 'sellerTaxId'), '00000000000000000A');
  assert.equal(smartInvoiceOutputValue(snapshot, 'totalAmount'), '-70.20');
  assert.equal(smartInvoiceOutputValue(snapshot, 'issueDate'), '2024-02-29');
  assert.equal(smartInvoiceOutputValue(snapshot, 'preTaxAmount'), -60);
  assert.equal(smartInvoiceOutputValue(snapshot, 'taxAmount'), -10.2);
  assert.equal(smartInvoiceOutputValue(snapshot, 'buyerName'), null);
});

test('preserves decimal facts whose conversion would lose precision', () => {
  const snapshot = normalizeSmartInvoiceSnapshot({ ...base, documents: [
    { ...first, facts: { ...facts, preTaxAmount: '9007199254740991.01', taxAmount: '-0000.0000001' } },
  ] });
  assert.equal(snapshot.documents[0].facts.preTaxAmount, '9007199254740991.01');
  assert.equal(smartInvoiceOutputValue(snapshot, 'preTaxAmount'), null);
  assert.equal(smartInvoiceOutputValue(snapshot, 'taxAmount'), -0.0000001);
  assert.equal(smartInvoiceOutputValue(snapshot, 'unrecognized'), null);
});

test('rejects malformed, oversized or contradictory recognition snapshots', () => {
  for (const replacement of [
    { sourceSignature: 'invalid' }, { status: 'invalid' }, { documents: [] },
    { status: 'failed' }, { documents: Array(101).fill(first) },
    { documents: [{ ...first, fileName: '../发票.xml' }] },
    { documents: [{ ...first, facts: { ...facts, added: 'x' } }] },
    { documents: [{ ...first, facts: { ...facts, invoiceNumber: 123456789 } }] },
    { documents: [{ ...first, facts: { ...facts, issueDate: '2025-02-29' } }] },
    { documents: [{ ...first, facts: { ...facts, taxAmount: '2e3' } }] },
    { documents: [{ ...first, facts: { ...facts, sellerName: '\u0000' } }] },
    { documents: [{ ...first, facts: { ...facts, sellerName: '字'.repeat(1025) } }] },
    { documents: [{ ...first, missing: ['invoiceNumber'] }] },
    { documents: [{ ...first, missing: ['unknown'] }] },
  ]) {
    assert.throws(() => normalizeSmartInvoiceSnapshot({ ...base, ...replacement }));
  }
  assert.equal(normalizeSmartInvoiceSnapshot({ ...base, documents: Array(100).fill(first) }).documents.length, 100);
  const failed = normalizeSmartInvoiceSnapshot({ ...base, status: 'failed', documents: [] });
  assert.equal(smartInvoiceOutputValue(failed, 'invoiceNumber'), null);
  assert.match(formatSmartInvoiceSnapshot(failed), /识别失败/u);
  assert.match(formatSmartInvoiceSnapshot(base), /部分识别/u);
  assert.match(formatSmartInvoiceSnapshot({ ...base, status: 'recognized' }), /已识别/u);
  assert.equal(formatSmartInvoiceSnapshot(null), '');
});
