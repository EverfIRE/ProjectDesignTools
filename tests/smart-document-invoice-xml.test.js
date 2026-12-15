import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { extractInvoiceXml } from '../public/core/smart-document-invoice-xml.js';

const invoiceXml = `<?xml version="1.0" encoding="utf-8" standalone="yes"?>
<EInvoice>
  <Header>
    <EIid>01234567890123456789</EIid>
    <EInvoiceTag>SWEI4100</EInvoiceTag>
    <Version>0.31</Version>
  </Header>
  <EInvoiceData>
    <SellerInformation>
      <SellerIdNum>000000000000000001</SellerIdNum>
      <SellerName>甲方 &amp; 合作商</SellerName>
    </SellerInformation>
    <BuyerInformation>
      <BuyerIdNum>00000000000000000A</BuyerIdNum>
      <BuyerName><![CDATA[乙方测试公司]]></BuyerName>
    </BuyerInformation>
    <BasicInformation>
      <TotalAmWithoutTax>-61.68</TotalAmWithoutTax>
      <TotalTaxAm>-0.62</TotalTaxAm>
      <TotalTax-includedAmount>-62.30</TotalTax-includedAmount>
      <TotalTax-includedAmountInChinese>负陆拾贰圆叁角</TotalTax-includedAmountInChinese>
      <RequestTime>2024-03-01 10:00:00</RequestTime>
    </BasicInformation>
    <IssuItemInformation><Amount>-61.68</Amount></IssuItemInformation>
  </EInvoiceData>
  <TaxSupervisionInfo>
    <InvoiceNumber>01234567890123456789</InvoiceNumber>
    <IssueTime>2024-02-29</IssueTime>
  </TaxSupervisionInfo>
</EInvoice>`;

test('extracts the ten verified raw-invoice facts as exact strings', () => {
  assert.deepEqual(extractInvoiceXml(invoiceXml), {
    status: 'recognized',
    facts: {
      issueDate: '2024-02-29',
      preTaxAmount: '-61.68',
      totalAmount: '-62.30',
      totalAmountInChinese: '负陆拾贰圆叁角',
      taxAmount: '-0.62',
      invoiceNumber: '01234567890123456789',
      buyerName: '乙方测试公司',
      buyerTaxId: '00000000000000000A',
      sellerName: '甲方 & 合作商',
      sellerTaxId: '000000000000000001',
    },
    missing: [],
  });
});

test('reports absent facts without substituting request time or calculating missing text', () => {
  const partialInvoice = invoiceXml
    .replace('<IssueTime>2024-02-29</IssueTime>', '')
    .replace('<BuyerIdNum>00000000000000000A</BuyerIdNum>', '<BuyerIdNum />')
    .replace('<TotalTax-includedAmountInChinese>负陆拾贰圆叁角</TotalTax-includedAmountInChinese>', '');
  const result = extractInvoiceXml(partialInvoice);
  assert.equal(result.status, 'partial');
  assert.deepEqual(result.missing, ['issueDate', 'totalAmountInChinese', 'buyerTaxId']);
  for (const key of result.missing) assert.equal(Object.hasOwn(result.facts, key), false);
  assert.equal(result.facts.invoiceNumber, '01234567890123456789');
});

test('distinguishes accounting XBRL and fiscal electronic receipts from raw tax invoices', () => {
  const xbrl = '<xbrli:xbrl xmlns:xbrli="http://www.xbrl.org/2003/instance" />';
  const fiscalReceipt = invoiceXml.replace('SWEI4100', 'CZ-EI-41');
  assert.equal(extractInvoiceXml(xbrl).status, 'unrecognized');
  assert.equal(extractInvoiceXml(fiscalReceipt).status, 'unrecognized');
});

test('rejects malformed XML, DTDs, and undeclared custom entities', () => {
  const withDtd = invoiceXml.replace('<EInvoice>', '<!DOCTYPE EInvoice SYSTEM "https://example.invalid/invoice.dtd"><EInvoice>');
  const customEntity = invoiceXml.replace('&amp;', '&custom;');
  for (const source of [invoiceXml.replace('</SellerName>', ''), withDtd, customEntity]) {
    assert.equal(extractInvoiceXml(source).status, 'invalid');
  }
});

test('rejects inconsistent invoice IDs, impossible dates, malformed amounts and ambiguous facts', () => {
  const conflictingIdentity = invoiceXml.replace('<EIid>01234567890123456789</EIid>', '<EIid>11234567890123456789</EIid>');
  const invalidDate = invoiceXml.replace('2024-02-29', '2025-02-29');
  const invalidAmount = invoiceXml.replace('-62.30', '-62.30元');
  const duplicate = invoiceXml.replace('</TaxSupervisionInfo>', '<InvoiceNumber>21234567890123456789</InvoiceNumber></TaxSupervisionInfo>');
  for (const source of [conflictingIdentity, invalidDate, invalidAmount, duplicate]) {
    const result = extractInvoiceXml(source);
    assert.equal(result.status, 'invalid');
    assert.equal('facts' in result, false);
  }
});

test('rejects blank or oversized input before extracting facts', () => {
  assert.equal(extractInvoiceXml(' ').status, 'invalid');
  const oversized = invoiceXml.replace('<EInvoice>', `<EInvoice><!--${'票'.repeat(1024 * 1024)}-->`);
  assert.equal(extractInvoiceXml(oversized).status, 'invalid');
});
