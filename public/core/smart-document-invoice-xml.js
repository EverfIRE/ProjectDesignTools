import { byteLength } from './mindmap-limits.js';
import { elements, parseXML } from './mindmap-markup.js';

export const INVOICE_XML_MAX_BYTES = 2 * 1024 * 1024;

const invoiceNumberPattern = /^\d{20}$/u;
const amountPattern = /^-?\d+(?:\.\d+)?$/u;

function invoiceElement(parent, name) {
  if (!parent) return undefined;
  const matches = elements(parent, name).filter(node => node.name === name);
  if (matches.length > 1 || matches[0]?.attrs.xmlns) throw new Error(`Ambiguous invoice element: ${name}`);
  return matches[0];
}

function invoiceText(parent, name) {
  const node = invoiceElement(parent, name);
  if (!node) return undefined;
  if (elements(node).length) throw new Error(`Expected plain invoice text: ${name}`);
  return node.children.join('').trim() || undefined;
}

function isInvoiceDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Extracts raw digital-invoice facts without performing authenticity checks. */
export function extractInvoiceXml(source) {
  if (typeof source !== 'string') return { status: 'invalid', reason: 'invalid-xml' };
  if (source.length > INVOICE_XML_MAX_BYTES || byteLength(source) > INVOICE_XML_MAX_BYTES) {
    return { status: 'invalid', reason: 'size-limit' };
  }

  let root;
  try {
    root = parseXML(source);
  } catch {
    return { status: 'invalid', reason: 'invalid-xml' };
  }

  const unsupported = { status: 'unrecognized', reason: 'unsupported-invoice-xml' };
  if (root.name !== 'EInvoice' || root.attrs.xmlns) return unsupported;

  const invalidFields = { status: 'invalid', reason: 'invalid-invoice-fields' };
  try {
    const header = invoiceElement(root, 'Header');
    const tag = invoiceText(header, 'EInvoiceTag');
    if (!tag || !/^SWEI\d{4}$/u.test(tag)) return unsupported;

    const data = invoiceElement(root, 'EInvoiceData');
    const amounts = invoiceElement(data, 'BasicInformation');
    const tax = invoiceElement(root, 'TaxSupervisionInfo');
    const invoiceNumber = invoiceText(tax, 'InvoiceNumber');
    const headerNumber = invoiceText(header, 'EIid');
    if (!amounts || !invoiceNumberPattern.test(invoiceNumber ?? '') || (headerNumber && headerNumber !== invoiceNumber)) {
      return invalidFields;
    }

    const buyer = invoiceElement(data, 'BuyerInformation');
    const seller = invoiceElement(data, 'SellerInformation');
    const values = {
      issueDate: invoiceText(tax, 'IssueTime'),
      preTaxAmount: invoiceText(amounts, 'TotalAmWithoutTax'),
      totalAmount: invoiceText(amounts, 'TotalTax-includedAmount'),
      totalAmountInChinese: invoiceText(amounts, 'TotalTax-includedAmountInChinese'),
      taxAmount: invoiceText(amounts, 'TotalTaxAm'),
      invoiceNumber,
      buyerName: invoiceText(buyer, 'BuyerName'),
      buyerTaxId: invoiceText(buyer, 'BuyerIdNum'),
      sellerName: invoiceText(seller, 'SellerName'),
      sellerTaxId: invoiceText(seller, 'SellerIdNum'),
    };
    if (values.issueDate && !isInvoiceDate(values.issueDate)) return invalidFields;
    if ([values.preTaxAmount, values.totalAmount, values.taxAmount].some(value => value && !amountPattern.test(value))) {
      return invalidFields;
    }

    const facts = {};
    const missing = [];
    for (const [key, value] of Object.entries(values)) {
      if (value === undefined) missing.push(key);
      else facts[key] = value;
    }
    return { status: missing.length ? 'partial' : 'recognized', facts, missing };
  } catch {
    return invalidFields;
  }
}
