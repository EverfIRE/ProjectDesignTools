import { sha256Bytes } from './portable-archive.js';
import { SMART_ATTACHMENT_LIMIT } from './smart-document-attachment.js';
import { isSmartDocumentDate } from './smart-document-temporal.js';

export const SMART_INVOICE_PARTS = Object.freeze({
  issueDate: Object.freeze({ label: '开票日期', type: 'date' }),
  preTaxAmount: Object.freeze({ label: '税前金额', type: 'number' }),
  totalAmount: Object.freeze({ label: '价税合计（小写）', type: 'text' }),
  totalAmountInChinese: Object.freeze({ label: '价税合计（大写）', type: 'text' }),
  taxAmount: Object.freeze({ label: '合计税额', type: 'number' }),
  invoiceNumber: Object.freeze({ label: '发票号码', type: 'text' }),
  buyerName: Object.freeze({ label: '购买方名称', type: 'text' }),
  buyerTaxId: Object.freeze({ label: '购买方纳税人识别号', type: 'text' }),
  sellerName: Object.freeze({ label: '销售方名称', type: 'text' }),
  sellerTaxId: Object.freeze({ label: '销售方纳税人识别号', type: 'text' }),
});

export const SMART_INVOICE_IMAGE_OCR_KIND = 'electronicInvoice';
export const isSmartInvoiceImageMime = mime => mime === 'image/jpeg' || mime === 'image/png';

const invoiceParts = Object.keys(SMART_INVOICE_PARTS);
const statuses = ['recognized', 'partial', 'failed'];
const fieldIdPattern = /^(?!(?:__proto__|prototype|constructor)$)[A-Za-z0-9_-]{1,64}$/u;
const signaturePattern = /^[a-f0-9]{64}$/u;
const invoiceNumberPattern = /^\d{20}$/u;
const amountPattern = /^-?\d+(?:\.\d+)?$/u;
const fileNamePattern = /^(?!\.{1,2}$)[^/\\\u0000-\u001f\u007f-\u009f]+$/u;
const invalidText = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u;
const amountParts = new Set(['preTaxAmount', 'totalAmount', 'taxAmount']);
const maxFactLength = 1024;
const maxFileNameLength = 255;
const textEncoder = new TextEncoder();

function allowedObject(value, keys) {
  return value && typeof value === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(value))
    && Reflect.ownKeys(value).every(key => keys.includes(key) && Object.hasOwn(Object.getOwnPropertyDescriptor(value, key), 'value'));
}

const isPart = part => typeof part === 'string' && Object.hasOwn(SMART_INVOICE_PARTS, part);
const isFieldId = value => typeof value === 'string' && fieldIdPattern.test(value);

function selectedParts(parts, path) {
  if (!Array.isArray(parts) || parts.length > invoiceParts.length || Array.from(parts).some(part => !isPart(part))) {
    throw Error(path + '：发票提取项无效');
  }
  const selected = new Set(parts);
  if (selected.size !== parts.length) throw Error(path + '：发票提取项不能重复');
  return invoiceParts.filter(part => selected.has(part));
}

export function normalizeSmartInvoiceSettings(input, path = '电子发票识别设置') {
  if (!allowedObject(input, ['sourceFieldId', 'parts', 'autoUpdate', 'autoUpdateImages', 'recognizeScannedPdf'])) throw Error(path + '：发票识别设置无效');
  const { sourceFieldId, parts = invoiceParts, autoUpdate = true, autoUpdateImages = false, recognizeScannedPdf = false } = input;
  if (!isFieldId(sourceFieldId)) throw Error(path + '.sourceFieldId：请选择附件来源字段');
  if (typeof autoUpdate !== 'boolean') throw Error(path + '.autoUpdate：实时更新须为布尔值');
  if (typeof autoUpdateImages !== 'boolean') throw Error(path + '.autoUpdateImages：图片实时识别须为布尔值');
  if (typeof recognizeScannedPdf !== 'boolean') throw Error(path + '.recognizeScannedPdf：扫描 PDF 识别须为布尔值');
  return { sourceFieldId, parts: selectedParts(parts, path + '.parts'), autoUpdate,
    ...(autoUpdateImages ? { autoUpdateImages } : {}), ...(recognizeScannedPdf ? { recognizeScannedPdf } : {}) };
}

export function normalizeSmartInvoiceOutputSettings(input, path = '电子发票结果设置') {
  if (!allowedObject(input, ['recognitionFieldId', 'part'])
    || !isFieldId(input.recognitionFieldId) || !isPart(input.part)) throw Error(path + '：发票结果字段设置无效');
  return { recognitionFieldId: input.recognitionFieldId, part: input.part };
}

/** Fingerprint canonical attachment metadata in cell order, independent of presentation settings. */
export function invoiceAttachmentSignature(files) {
  const identity = (files ?? []).map(({ url, name, mime, size, sha256 }) =>
    [url, name, mime ?? null, size ?? null, ...(sha256 === undefined ? [] : [sha256])]);
  return sha256Bytes(textEncoder.encode(JSON.stringify(identity)));
}

export function normalizeSmartInvoiceFacts(input, path = '电子发票票面数据') {
  if (!allowedObject(input, invoiceParts) || !Object.hasOwn(input, 'invoiceNumber')) {
    throw Error(path + '：发票票面数据无效');
  }
  const facts = {};
  for (const part of invoiceParts) {
    if (!Object.hasOwn(input, part)) continue;
    const raw = input[part];
    if (typeof raw !== 'string' || raw.length > maxFactLength || invalidText.test(raw)) {
      throw Error(path + '.' + part + '：发票票面数据无效');
    }
    const value = raw.trim();
    if (!value || part === 'issueDate' && !isSmartDocumentDate(value)
      || part === 'invoiceNumber' && !invoiceNumberPattern.test(value) || amountParts.has(part) && !amountPattern.test(value)) {
      throw Error(path + '.' + part + '：发票票面数据格式无效');
    }
    facts[part] = value;
  }
  return facts;
}

function normalizeDocument(input, path) {
  if (!allowedObject(input, ['fileName', 'facts', 'missing'])) throw Error(path + '：发票识别文档无效');
  const { fileName, missing } = input;
  if (typeof fileName !== 'string' || !fileName.trim() || fileName.length > maxFileNameLength || !fileNamePattern.test(fileName)) {
    throw Error(path + '.fileName：附件文件名无效');
  }
  const facts = normalizeSmartInvoiceFacts(input.facts, path + '.facts');
  if (missing !== undefined && selectedParts(missing, path + '.missing').some(part => Object.hasOwn(facts, part))) {
    throw Error(path + '.missing：已识别的票面信息不能标记为缺失');
  }
  return { fileName, facts };
}

export function normalizeSmartInvoiceSnapshot(input, path = '电子发票识别结果') {
  if (!allowedObject(input, ['sourceSignature', 'status', 'documents'])) throw Error(path + '：发票识别结果无效');
  const { sourceSignature, status, documents } = input;
  if (typeof sourceSignature !== 'string' || !signaturePattern.test(sourceSignature)) {
    throw Error(path + '.sourceSignature：附件签名无效');
  }
  if (!statuses.includes(status)) throw Error(path + '.status：识别状态无效');
  if (!Array.isArray(documents) || documents.length > SMART_ATTACHMENT_LIMIT || (status === 'failed') !== !documents.length) {
    throw Error(path + '.documents：识别文档数量无效');
  }
  return { sourceSignature, status, documents: Array.from(documents, (doc, i) => normalizeDocument(doc, path + '.documents.' + i)) };
}

export function smartInvoiceOutputType(field) {
  if (field?.type !== 'invoiceResult') return field?.type;
  const part = field.invoiceOutputSettings?.part;
  return isPart(part) ? SMART_INVOICE_PARTS[part].type : 'text';
}

// Compare the shortest decimal representation of a Number with the invoice decimal,
// ignoring formatting zeros while detecting lost digits or conversion to zero.
function canonicalDecimal(value) {
  const [mantissa, exponent = '0'] = value.split('e');
  const [integer, fraction = ''] = mantissa.replace(/^-/, '').split('.');
  const digits = (integer + fraction).replace(/^0+/, '');
  const significant = digits.replace(/0+$/, '');
  if (!significant) return '0';
  const power = Number(exponent) - fraction.length + digits.length - significant.length;
  return (mantissa.startsWith('-') ? '-' : '') + significant + 'e' + power;
}

export function smartInvoiceOutputValue(snapshot, part) {
  if (!isPart(part)) return null;
  const value = snapshot?.documents?.[0]?.facts?.[part];
  if (typeof value !== 'string') return null;
  if (SMART_INVOICE_PARTS[part].type !== 'number') return value;
  const amount = Number(value);
  if (!Number.isFinite(amount) || Math.abs(amount) > Number.MAX_SAFE_INTEGER
    || canonicalDecimal(value) !== canonicalDecimal(String(amount))) return null;
  return amount === 0 ? 0 : amount;
}

export function formatSmartInvoiceSnapshot(snapshot) {
  if (!snapshot) return '';
  if (snapshot.status === 'failed') return '识别失败';
  const count = snapshot.documents.length;
  return snapshot.status === 'partial' ? '部分识别（' + count + ' 张）' : '已识别 ' + count + ' 张';
}

const fieldIdSchema = { type: 'string', pattern: fieldIdPattern.source };
const partSchema = { type: 'string', enum: invoiceParts };
const partsSchema = { type: 'array', items: partSchema, maxItems: invoiceParts.length, uniqueItems: true };

export const SMART_INVOICE_SETTINGS_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['sourceFieldId'],
  properties: {
    sourceFieldId: fieldIdSchema,
    parts: { ...partsSchema, default: invoiceParts },
    autoUpdate: { type: 'boolean', default: true },
    autoUpdateImages: { type: 'boolean', default: false },
    recognizeScannedPdf: { type: 'boolean', default: false },
  },
};

export const SMART_INVOICE_OUTPUT_SETTINGS_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['recognitionFieldId', 'part'],
  properties: { recognitionFieldId: fieldIdSchema, part: partSchema },
};

const documentSchema = {
  type: 'object', additionalProperties: false, required: ['fileName', 'facts'],
  properties: {
    fileName: { type: 'string', minLength: 1, maxLength: maxFileNameLength, pattern: fileNamePattern.source },
    facts: {
      type: 'object', additionalProperties: false, required: ['invoiceNumber'],
      properties: Object.fromEntries(invoiceParts.map(part => {
        const base = { type: 'string', minLength: 1, maxLength: maxFactLength };
        if (part === 'invoiceNumber') base.pattern = invoiceNumberPattern.source;
        else if (part === 'issueDate') base.format = 'date';
        else if (amountParts.has(part)) base.pattern = amountPattern.source;
        return [part, base];
      })),
    },
    missing: partsSchema,
  },
};

export const SMART_INVOICE_SNAPSHOT_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['sourceSignature', 'status', 'documents'],
  properties: {
    sourceSignature: { type: 'string', pattern: signaturePattern.source },
    status: { type: 'string', enum: statuses },
    documents: { type: 'array', maxItems: SMART_ATTACHMENT_LIMIT, items: documentSchema },
  },
  if: { properties: { status: { const: 'failed' } } },
  then: { properties: { documents: { maxItems: 0 } } },
  else: { properties: { documents: { minItems: 1 } } },
};
