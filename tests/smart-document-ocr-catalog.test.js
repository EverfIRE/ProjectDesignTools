import assert from 'node:assert/strict';
import test from 'node:test';
import { invoiceAttachmentSignature } from '../public/core/smart-document-invoice.js';
import * as ocr from '../public/core/smart-document-ocr.js';

const cards = [
  ['driverLicense', '驾驶证识别', ['姓名', '证件号码', '初次领证日期', '准驾车型', '有效期开始时间', '有效期截止时间']],
  ['licensePlate', '车牌识别', ['车牌号码', '车牌颜色']],
  ['identityCard', '身份证信息识别', ['姓名', '性别', '民族', '家庭住址', '身份证号码', '出生年月']],
  ['householdRegister', '户口本识别', ['姓名', '性别', '民族', '籍贯', '出生日期', '身份证号码']],
  ['trainTicket', '火车票识别', ['总金额', '乘车人姓名', '乘车日期', '出发车站', '到达车站', '身份证号', '车次', '座位类型']],
  ['businessLicense', '营业执照识别', ['统一社会信用代码', '公司名称', '主体类型', '营业期限', '成立日期']],
  ['passport', '护照识别', ['国家码', '护照号', '性别', '国籍', '姓名', '签发日期', '有效期']],
  ['taxiInvoice', '出租车发票识别', ['发票代码', '发票号码', '车票金额', '乘车日期', '发票消费类型', '发票所在地']],
  ['bankCard', '银行卡识别', ['卡号', '银行信息', '有效期', '卡类型', '卡名字']],
  ['vehicleLicense', '行驶证识别', ['车牌号码', '车辆类型', '所有人姓名', '车辆识别代号', '发动机号码', '档案编号', '核定人数', '总质量', '整备质量']],
];

test('OCR catalog preserves the captured card labels and ordering of all extension fields', () => {
  const catalog = ocr.SMART_OCR_CATALOG;
  assert.deepEqual(Object.keys(catalog), cards.map(([kind]) => kind));
  for (const [kind, title, labels] of cards) {
    const card = catalog[kind];
    assert.equal(card.title, title);
    assert.deepEqual(Object.values(card.parts).map(part => part.label), labels);
    assert.ok(Object.keys(card.parts).every(id => /^[a-z][A-Za-z0-9]*$/u.test(id)));
    assert.ok(Object.values(card.parts).every(part => ['text', 'number', 'date', 'select'].includes(part.type)));
    assert.equal(card.autoUpdateDefault, true);
    assert.match(card.sourceLabel, /^选择.+文件$/u);
    assert.match(card.sourcePlaceholder, /^请选择.+字段(?:列)?$/u);
    assert.deepEqual(ocr.normalizeSmartOcrSettings({ kind, sourceFieldId: 'photos' }), {
      kind, sourceFieldId: 'photos', parts: Object.keys(card.parts), autoUpdate: true,
    });
  }
  assert.equal(catalog.identityCard.sourcePlaceholder, '请选择身份证字段列');
});

test('OCR catalog matches the confirmed dates, amount types and sex choices', () => {
  const byType = type => Object.entries(ocr.SMART_OCR_CATALOG).flatMap(([kind, card]) => (
    Object.values(card.parts).filter(part => part.type === type).map(part => [kind, part.label])
  ));
  assert.deepEqual(byType('date'), [
    ['driverLicense', '初次领证日期'], ['driverLicense', '有效期开始时间'], ['driverLicense', '有效期截止时间'],
    ['identityCard', '出生年月'], ['householdRegister', '出生日期'], ['trainTicket', '乘车日期'],
    ['businessLicense', '成立日期'], ['passport', '签发日期'], ['passport', '有效期'], ['taxiInvoice', '乘车日期'],
  ]);
  assert.deepEqual(byType('number'), [['trainTicket', '总金额'], ['taxiInvoice', '车票金额']]);
  assert.deepEqual(byType('select'), [['identityCard', '性别'], ['householdRegister', '性别'], ['passport', '性别']]);
});

test('OCR catalog entries and typed part definitions are immutable', () => {
  const catalog = ocr.SMART_OCR_CATALOG;
  assert.equal(Object.isFrozen(catalog), true);
  for (const card of Object.values(catalog)) {
    assert.equal(Object.isFrozen(card), true);
    assert.equal(Object.isFrozen(card.parts), true);
    assert.ok(Object.values(card.parts).every(Object.isFrozen));
  }
  for (const [kind, label] of [
    ['driverLicense', '证件号码'], ['identityCard', '身份证号码'], ['trainTicket', '身份证号'],
    ['businessLicense', '统一社会信用代码'], ['passport', '护照号'], ['taxiInvoice', '发票代码'],
    ['bankCard', '卡号'], ['vehicleLicense', '车辆识别代号'],
  ]) {
    assert.equal(Object.values(catalog[kind].parts).find(part => part.label === label)?.type, 'text');
  }
});

test('OCR settings reject unknown fields, unsafe IDs, foreign parts and duplicates', () => {
  const normalize = ocr.normalizeSmartOcrSettings;
  const parts = Object.keys(ocr.SMART_OCR_CATALOG.licensePlate.parts);
  const raw = { kind: 'licensePlate', sourceFieldId: 'photo_1', parts: [...parts].reverse(), autoUpdate: false };
  assert.deepEqual(normalize(raw), { ...raw, parts });
  assert.deepEqual(normalize({ ...raw, parts: [] }).parts, []);
  for (const patch of [
    { kind: 'invoiceRecognition' }, { kind: '__proto__' }, { sourceFieldId: '' }, { sourceFieldId: 'constructor' },
    { sourceFieldId: 'x'.repeat(65) }, { parts: [parts[0], parts[0]] }, { parts: ['cardNumber'] },
    { parts: Array(parts.length + 1).fill(parts[0]) }, { parts: Array(1) }, { parts: null },
    { autoUpdate: 'true' }, { token: 'test' },
  ]) {
    assert.throws(() => normalize({ ...raw, ...patch }));
  }
});

test('OCR schemas keep output keys scoped to their card and cap persisted recognition documents', () => {
  const forKind = (schema, kind) => schema.allOf.find(branch => branch.if.properties.kind.const === kind).then.properties;
  const settings = ocr.SMART_OCR_SETTINGS_SCHEMA;
  const output = ocr.SMART_OCR_OUTPUT_SETTINGS_SCHEMA;
  const recognition = ocr.SMART_OCR_SNAPSHOT_SCHEMA;
  const plateParts = ['plateNumber', 'plateColor'];
  assert.deepEqual(settings.properties.kind.enum, cards.map(([kind]) => kind));
  assert.deepEqual(settings.required, ['kind', 'sourceFieldId']);
  assert.equal(settings.properties.parts.uniqueItems, true);
  assert.deepEqual(forKind(settings, 'licensePlate').parts, { maxItems: 2, items: { enum: plateParts }, default: plateParts });
  assert.deepEqual(forKind(output, 'licensePlate').part, { enum: plateParts });
  assert.equal(recognition.properties.documents.maxItems, 100);
  const invoice = forKind(recognition, 'taxiInvoice').documents.items.properties.facts;
  assert.equal(invoice.additionalProperties, false);
  assert.equal(invoice.minProperties, 1);
  assert.equal(invoice.properties.fare.type, 'number');
  assert.equal(invoice.properties.invoiceNumber.type, 'string');
  assert.equal(invoice.properties.travelDate.format, 'date');
});

const signature = 'a'.repeat(64);
const plate = { fileName: '样例.jpg', facts: { plateNumber: '00123', plateColor: '蓝色' } };
const snapshot = { kind: 'licensePlate', sourceSignature: signature, status: 'recognized', documents: [plate] };

test('OCR output settings and facts stay scoped to the selected recognition kind', () => {
  const output = { recognitionFieldId: 'ocr_1', kind: 'licensePlate', part: 'plateNumber' };
  assert.deepEqual(ocr.normalizeSmartOcrOutputSettings(output), output);
  assert.equal(ocr.smartOcrOutputType({ type: 'ocrResult', ocrOutputSettings: output }), 'text');
  assert.equal(ocr.smartOcrOutputType({ type: 'number' }), 'number');
  assert.throws(() => ocr.normalizeSmartOcrOutputSettings({ ...output, part: 'cardNumber' }));
  assert.throws(() => ocr.normalizeSmartOcrOutputSettings({ ...output, recognitionFieldId: '__proto__' }));
  assert.deepEqual(ocr.normalizeSmartOcrFacts('licensePlate', { plateNumber: ' 00123 ', plateColor: '蓝色' }), plate.facts);
  assert.deepEqual(ocr.normalizeSmartOcrFacts('licensePlate', { plateColor: null }), {});
  assert.deepEqual(ocr.normalizeSmartOcrFacts('trainTicket', { totalAmount: 0, travelDate: '2024-02-29' }),
    { totalAmount: 0, travelDate: '2024-02-29' });
  assert.deepEqual(ocr.normalizeSmartOcrFacts('passport', { sex: 'X', passportNumber: '000127' }),
    { passportNumber: '000127', sex: 'X' });
  assert.throws(() => ocr.normalizeSmartOcrFacts('licensePlate', { plateNumber: 123 }));
  assert.throws(() => ocr.normalizeSmartOcrFacts('licensePlate', { cardNumber: '00123' }));
  assert.throws(() => ocr.normalizeSmartOcrFacts('trainTicket', { travelDate: '2025-02-29' }));
  assert.throws(() => ocr.normalizeSmartOcrFacts('trainTicket', { totalAmount: Infinity }));
});

test('OCR snapshots preserve valid per-file facts and project the first file without merging credentials across files', () => {
  const another = { fileName: '无颜色.jpg', facts: { plateNumber: '00124' } };
  const input = { ...snapshot, documents: [another, plate] };
  assert.deepEqual(ocr.normalizeSmartOcrSnapshot(snapshot), snapshot);
  assert.equal(ocr.smartOcrOutputValue(snapshot, 'plateNumber'), '00123');
  assert.equal(ocr.smartOcrOutputValue(ocr.normalizeSmartOcrSnapshot(input), 'plateColor'), null);
  assert.equal(ocr.smartOcrOutputValue(snapshot, 'cardNumber'), null);
  assert.match(ocr.formatSmartOcrSnapshot(snapshot), /已识别/u);
  const failed = { ...snapshot, status: 'failed', documents: [] };
  assert.deepEqual(ocr.normalizeSmartOcrSnapshot(failed), failed);
  assert.equal(ocr.smartOcrOutputValue(failed, 'plateNumber'), null);
  assert.match(ocr.formatSmartOcrSnapshot(failed), /识别失败/u);
  assert.equal(ocr.formatSmartOcrSnapshot(null), '');
  const attachment = { url: 'local-asset:a_' + '0'.repeat(32), name: '样例.jpg', mime: 'image/jpeg', size: 42 };
  assert.equal(ocr.ocrAttachmentSignature([attachment]), invoiceAttachmentSignature([attachment]));
  assert.notEqual(ocr.ocrAttachmentSignature([attachment]), ocr.ocrAttachmentSignature([{ ...attachment, size: 43 }]));
});

test('OCR snapshots refuse unsafe filenames, unknown facts and invalid statuses', () => {
  for (const patch of [
    { kind: 'constructor' }, { sourceSignature: 'not-a-hash' }, { status: 'unknown' }, { status: 'failed' }, { documents: [] },
    { documents: Array(101).fill(plate) }, { documents: Array(1) }, { documents: [{ ...plate, url: '/private' }] },
    { documents: [{ ...plate, fileName: '../样例.jpg' }] },
    { documents: [{ ...plate, facts: { plateNumber: 'A', invalid: 'B' } }] },
    { documents: [{ ...plate, facts: { plateNumber: '\u0000' } }] },
    { documents: [{ ...plate, facts: { plateNumber: '甲'.repeat(1025) } }] },
    { documents: [{ ...plate, facts: {} }] },
  ]) {
    assert.throws(() => ocr.normalizeSmartOcrSnapshot({ ...snapshot, ...patch }));
  }
});
