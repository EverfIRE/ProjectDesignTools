import { SMART_ATTACHMENT_LIMIT } from './smart-document-attachment.js';
import { invoiceAttachmentSignature } from './smart-document-invoice.js';
import { isSmartDocumentDate } from './smart-document-temporal.js';

function card(title, documentName, parts, sourcePlaceholder = `请选择${documentName}文件所在字段`) {
  return Object.freeze({
    title,
    sourceLabel: `选择${documentName}文件`,
    sourcePlaceholder,
    autoUpdateDefault: true,
    parts: Object.freeze(Object.fromEntries(parts.map(([id, label, type = 'text']) => [id, Object.freeze({ label, type })]))),
  });
}

export const SMART_OCR_CATALOG = Object.freeze({
  driverLicense: card('驾驶证识别', '驾驶证', [
    ['name', '姓名'], ['documentNumber', '证件号码'], ['firstIssueDate', '初次领证日期', 'date'],
    ['vehicleClass', '准驾车型'], ['validFrom', '有效期开始时间', 'date'], ['validUntil', '有效期截止时间', 'date'],
  ]),
  licensePlate: card('车牌识别', '车牌', [['plateNumber', '车牌号码'], ['plateColor', '车牌颜色']]),
  identityCard: card('身份证信息识别', '身份证', [
    ['name', '姓名'], ['sex', '性别', 'select'], ['ethnicity', '民族'], ['address', '家庭住址'], ['identityNumber', '身份证号码'],
    ['birthDate', '出生年月', 'date'],
  ], '请选择身份证字段列'),
  householdRegister: card('户口本识别', '户口本', [
    ['name', '姓名'], ['sex', '性别', 'select'], ['ethnicity', '民族'], ['nativePlace', '籍贯'],
    ['birthDate', '出生日期', 'date'], ['identityNumber', '身份证号码'],
  ]),
  trainTicket: card('火车票识别', '火车票', [
    ['totalAmount', '总金额', 'number'], ['passengerName', '乘车人姓名'], ['travelDate', '乘车日期', 'date'], ['departureStation', '出发车站'],
    ['arrivalStation', '到达车站'], ['identityNumber', '身份证号'], ['trainNumber', '车次'], ['seatType', '座位类型'],
  ]),
  businessLicense: card('营业执照识别', '营业执照', [
    ['creditCode', '统一社会信用代码'], ['companyName', '公司名称'], ['entityType', '主体类型'], ['operatingPeriod', '营业期限'],
    ['establishmentDate', '成立日期', 'date'],
  ]),
  passport: card('护照识别', '护照', [
    ['countryCode', '国家码'], ['passportNumber', '护照号'], ['sex', '性别', 'select'], ['nationality', '国籍'],
    ['name', '姓名'], ['issueDate', '签发日期', 'date'], ['expiryDate', '有效期', 'date'],
  ]),
  taxiInvoice: card('出租车发票识别', '出租车发票', [
    ['invoiceCode', '发票代码'], ['invoiceNumber', '发票号码'], ['fare', '车票金额', 'number'],
    ['travelDate', '乘车日期', 'date'], ['expenseType', '发票消费类型'], ['invoiceLocation', '发票所在地'],
  ]),
  bankCard: card('银行卡识别', '银行卡', [
    ['cardNumber', '卡号'], ['bankInfo', '银行信息'], ['validity', '有效期'], ['cardType', '卡类型'], ['cardName', '卡名字'],
  ]),
  vehicleLicense: card('行驶证识别', '行驶证', [
    ['plateNumber', '车牌号码'], ['vehicleType', '车辆类型'], ['ownerName', '所有人姓名'], ['vehicleId', '车辆识别代号'],
    ['engineNumber', '发动机号码'], ['fileNumber', '档案编号'], ['passengerCapacity', '核定人数'], ['totalWeight', '总质量'],
    ['curbWeight', '整备质量'],
  ]),
});

const kinds = Object.keys(SMART_OCR_CATALOG);
const statuses = ['recognized', 'partial', 'failed'];
const fieldIdPattern = /^(?!(?:__proto__|prototype|constructor)$)[A-Za-z0-9_-]{1,64}$/u;
const signaturePattern = /^[a-f0-9]{64}$/u;
const fileNamePattern = /^(?!\.{1,2}$)[^/\\\u0000-\u001f\u007f-\u009f]+$/u;
const invalidText = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u;
const maxFileNameLength = 255;
const maxFactLength = 1024;
const maxChoiceLength = 256;

function allowedObject(value, keys) {
  return value && typeof value === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(value))
    && Reflect.ownKeys(value).every(key => keys.includes(key) && Object.hasOwn(Object.getOwnPropertyDescriptor(value, key), 'value'));
}

const validFieldId = value => typeof value === 'string' && fieldIdPattern.test(value);
const specFor = kind => typeof kind === 'string' && Object.hasOwn(SMART_OCR_CATALOG, kind) ? SMART_OCR_CATALOG[kind] : undefined;
const partFor = (spec, part) => spec && typeof part === 'string' && Object.hasOwn(spec.parts, part) ? spec.parts[part] : undefined;

export function normalizeSmartOcrSettings(input, path = '证照识别设置') {
  if (!allowedObject(input, ['kind', 'sourceFieldId', 'parts', 'autoUpdate'])) throw Error(path + '：识别设置无效');
  const { kind, sourceFieldId, autoUpdate = true } = input;
  const spec = specFor(kind);
  if (!spec) throw Error(path + '.kind：识别类型无效');
  if (!validFieldId(sourceFieldId)) throw Error(path + '.sourceFieldId：请选择附件来源字段');
  if (typeof autoUpdate !== 'boolean') throw Error(path + '.autoUpdate：实时更新须为布尔值');
  const partIds = Object.keys(spec.parts);
  const { parts = partIds } = input;
  if (!Array.isArray(parts) || parts.length > partIds.length || Array.from(parts).some(part => !partFor(spec, part))) {
    throw Error(path + '.parts：识别选项无效');
  }
  const selected = new Set(parts);
  if (selected.size !== parts.length) throw Error(path + '.parts：识别选项不能重复');
  return { kind, sourceFieldId, parts: partIds.filter(part => selected.has(part)), autoUpdate };
}

export function normalizeSmartOcrOutputSettings(input, path = '证照识别结果字段设置') {
  if (!allowedObject(input, ['recognitionFieldId', 'kind', 'part']) || !validFieldId(input.recognitionFieldId)
    || !partFor(specFor(input.kind), input.part)) throw Error(path + '：结果字段设置无效');
  const { recognitionFieldId, kind, part } = input;
  return { recognitionFieldId, kind, part };
}

export const ocrAttachmentSignature = invoiceAttachmentSignature;

export function normalizeSmartOcrFacts(kind, input, path = '证照识别原文') {
  const spec = specFor(kind);
  if (!spec || !allowedObject(input, Object.keys(spec.parts))) throw Error(path + '：识别信息无效');
  const facts = {};
  for (const [part, { type }] of Object.entries(spec.parts)) {
    if (!Object.hasOwn(input, part) || input[part] === null) continue;
    const raw = input[part];
    if (type === 'number') {
      if (!Number.isFinite(raw)) throw Error(path + '.' + part + '：识别结果须为数值');
      facts[part] = raw === 0 ? 0 : raw;
      continue;
    }
    const limit = type === 'select' ? maxChoiceLength : maxFactLength;
    if (typeof raw !== 'string' || raw.length > limit || invalidText.test(raw) || !raw.trim()
      || type === 'date' && !isSmartDocumentDate(raw.trim())) throw Error(path + '.' + part + '：识别结果格式无效');
    facts[part] = raw.trim();
  }
  return facts;
}

export function normalizeSmartOcrSnapshot(input, path = '证照识别结果') {
  if (!allowedObject(input, ['kind', 'sourceSignature', 'status', 'documents'])) throw Error(path + '：识别快照无效');
  const { kind, sourceSignature, status, documents } = input;
  if (!specFor(kind)) throw Error(path + '.kind：识别类型无效');
  if (typeof sourceSignature !== 'string' || !signaturePattern.test(sourceSignature)) throw Error(path + '.sourceSignature：附件签名无效');
  if (!statuses.includes(status)) throw Error(path + '.status：识别状态无效');
  if (!Array.isArray(documents) || documents.length > SMART_ATTACHMENT_LIMIT || (status === 'failed') !== !documents.length) {
    throw Error(path + '.documents：识别文档数量无效');
  }
  const normalized = Array.from(documents, (document, index) => {
    const location = path + '.documents.' + index;
    if (!allowedObject(document, ['fileName', 'facts']) || typeof document.fileName !== 'string'
      || !document.fileName.trim() || document.fileName.length > maxFileNameLength || !fileNamePattern.test(document.fileName)) {
      throw Error(location + '：识别文档无效');
    }
    const facts = normalizeSmartOcrFacts(kind, document.facts, location + '.facts');
    if (!Object.keys(facts).length) throw Error(location + '.facts：缺少已识别信息');
    return { fileName: document.fileName, facts };
  });
  return { kind, sourceSignature, status, documents: normalized };
}

export function smartOcrOutputType(field) {
  if (field?.type !== 'ocrResult') return field?.type;
  const { kind, part } = field.ocrOutputSettings ?? {};
  return partFor(specFor(kind), part)?.type ?? 'text';
}

export function smartOcrOutputValue(snapshot, part) {
  if (!partFor(specFor(snapshot?.kind), part)) return null;
  return snapshot.documents[0]?.facts[part] ?? null;
}

export function formatSmartOcrSnapshot(snapshot) {
  if (!snapshot) return '';
  if (snapshot.status === 'failed') return '识别失败';
  const count = snapshot.documents.length;
  return snapshot.status === 'partial' ? `部分识别（${count} 张）` : `已识别 ${count} 张`;
}

const fieldIdSchema = { type: 'string', pattern: fieldIdPattern.source };
const kindSchema = { type: 'string', enum: kinds };
const kindCondition = kind => ({ properties: { kind: { const: kind } }, required: ['kind'] });
const fileNameSchema = { type: 'string', minLength: 1, maxLength: maxFileNameLength, pattern: fileNamePattern.source };

export const SMART_OCR_SETTINGS_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['kind', 'sourceFieldId'],
  properties: { kind: kindSchema, sourceFieldId: fieldIdSchema, parts: { type: 'array', uniqueItems: true },
    autoUpdate: { type: 'boolean', default: true } },
  allOf: kinds.map(kind => {
    const parts = Object.keys(SMART_OCR_CATALOG[kind].parts);
    return { if: kindCondition(kind), then: { properties: { parts: { maxItems: parts.length, items: { enum: parts }, default: parts } } } };
  }),
};

export const SMART_OCR_OUTPUT_SETTINGS_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['recognitionFieldId', 'kind', 'part'],
  properties: { recognitionFieldId: fieldIdSchema, kind: kindSchema, part: { type: 'string' } },
  allOf: kinds.map(kind => ({ if: kindCondition(kind), then: { properties: {
    part: { enum: Object.keys(SMART_OCR_CATALOG[kind].parts) },
  } } })),
};

function factSchema(type) {
  if (type === 'number') return { type: 'number' };
  if (type === 'date') return { type: 'string', format: 'date' };
  return { type: 'string', minLength: 1, maxLength: type === 'select' ? maxChoiceLength : maxFactLength };
}

export const SMART_OCR_SNAPSHOT_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['kind', 'sourceSignature', 'status', 'documents'],
  properties: {
    kind: kindSchema, sourceSignature: { type: 'string', pattern: signaturePattern.source }, status: { enum: statuses },
    documents: { type: 'array', maxItems: SMART_ATTACHMENT_LIMIT },
  },
  if: { properties: { status: { const: 'failed' } } },
  then: { properties: { documents: { maxItems: 0 } } },
  else: { properties: { documents: { minItems: 1 } } },
  allOf: kinds.map(kind => ({
    if: kindCondition(kind), then: { properties: { documents: { items: {
      type: 'object', additionalProperties: false, required: ['fileName', 'facts'],
      properties: {
        fileName: fileNameSchema,
        facts: { type: 'object', additionalProperties: false, minProperties: 1,
          properties: Object.fromEntries(Object.entries(SMART_OCR_CATALOG[kind].parts).map(([part, spec]) => [part, factSchema(spec.type)])) },
      },
    } } } },
  })),
};
