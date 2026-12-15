import assert from 'node:assert/strict';
import test from 'node:test';
import * as extraction from '../public/core/smart-document-extraction.js';
import {
  isSmartExtractionSource, normalizeSmartExtractionFacts,
  normalizeSmartExtractionOutputSettings, normalizeSmartExtractionSettings, normalizeSmartExtractionSnapshot,
  smartExtractionOutputType, smartExtractionOutputValue, smartExtractionSettingsSignature, smartExtractionSourceSignature,
  SMART_EXTRACTION_SETTINGS_SCHEMA,
} from '../public/core/smart-document-extraction.js';

const createOutput = (id, type, settings = {}) => ({ id, title: id, type, ...settings });
const contract = (settings = {}) => normalizeSmartExtractionSettings({ kind: 'contractManagement', sourceFieldId: 'source', ...settings });

const legacyContractNumber = { id: 'contractNumber', systemId: 'contractNumber', title: '合同编号', type: 'text',
  instructions: '逐字返回合同编号，保留字母、连字符和前导零。' };
const legacyResumeSex = { id: 'sex', systemId: 'sex', title: '性别', type: 'select', options: ['男', '女'],
  instructions: '使用候选人明确填写的性别。缺失时留空。' };

test('retired extraction keeps saved fingerprints without shipping generation presets', () => {
  assert.equal(Object.hasOwn(extraction, 'SMART_EXTRACTION_CATALOG'), false);
  assert.equal(Object.hasOwn(extraction, 'createSmartExtractionSystemOutput'), false);
  for (const [kind, output, expected] of [
    ['contractManagement', legacyContractNumber, '8da44763057d80182fea6158e129dd96ed62311caedd26465c94d71c264b661f'],
    ['resumeAssistant', legacyResumeSex, '914a76804946db43d2db43f324707858d69a5561cc8671a6a4e9820d44876a45'],
  ]) {
    const settings = normalizeSmartExtractionSettings({ kind, sourceFieldId: 'source', model: { accountId: 'ab'.repeat(32) },
      autoUpdate: true, outputs: [output] });
    assert.deepEqual(settings.outputs, [output]);
    assert.equal(smartExtractionSettingsSignature(settings), expected);
  }
  assert.deepEqual(contract(), { kind: 'contractManagement', sourceFieldId: 'source', model: 'default', autoUpdate: false, outputs: [] });
});

test('the extraction input includes projected text and attachment fields', () => {
  for (const type of ['text', 'longText', 'richText', 'attachment']) assert.equal(isSmartExtractionSource({ type }), true);
  assert.equal(isSmartExtractionSource({ type: 'ocrResult', ocrOutputSettings: { kind: 'licensePlate', part: 'plateColor' } }), true);
  assert.equal(isSmartExtractionSource({ type: 'ocrResult', ocrOutputSettings: { kind: 'trainTicket', part: 'totalAmount' } }), false);
  for (const type of ['number', 'select', 'recordLink', 'documentExtraction']) assert.equal(isSmartExtractionSource({ type }), false);
  assert.equal(isSmartExtractionSource(), false);
});

test('the extraction settings accept associated models and validate output identity and choice references', () => {
  const system = legacyContractNumber;
  const ref = { tableId: 'choices', fieldId: 'status', rules: [{ sourceFieldId: 'sector', currentFieldId: 'group' }] };
  const configured = contract({ model: { connectionId: 'admin_model' }, outputs: [
    { ...system, title: '内部编号' },
    createOutput('class', 'select', { choiceReference: ref }),
  ] });
  assert.equal(configured.outputs[0].id, system.id);
  assert.equal(configured.outputs[0].systemId, system.systemId);
  assert.equal(configured.outputs[1].choiceReference.mode, 'all');
  assert.deepEqual(configured.outputs[1].choiceReference.rules, ref.rules);
  assert.throws(() => contract({ outputs: [system, { ...system, title: '内部编号' }] }), /重复/);
  assert.throws(() => contract({ outputs: [{ ...system, systemId: 'age' }] }), /系统/);
  assert.throws(() => contract({ outputs: [createOutput('text', 'text', { options: ['A'] })] }), /选项/);
  assert.throws(() => contract({ model: { connectionId: 'id', apiKey: 'fake' } }), /模型/);
  assert.throws(() => contract({ outputs: [createOutput('bad', 'select', { choiceReference: { ...ref, rules: [...ref.rules, ...ref.rules] } })] }), /重复/);
});

test('both extraction types accept opaque model-account references alongside legacy model choices', () => {
  const accountId = 'ab'.repeat(32);
  for (const kind of ['contractManagement', 'resumeAssistant']) {
    const input = { kind, sourceFieldId: 'source' };
    const saved = normalizeSmartExtractionSettings({ ...input, model: { accountId } });
    assert.deepEqual(saved.model, { accountId });
    assert.deepEqual(normalizeSmartExtractionSettings(JSON.parse(JSON.stringify(saved))), saved);
    assert.deepEqual(normalizeSmartExtractionSettings({ ...input, model: { connectionId: 'admin' } }).model, { connectionId: 'admin' });
    assert.notEqual(smartExtractionSettingsSignature(saved), smartExtractionSettingsSignature({ ...saved, model: { accountId: 'cd'.repeat(32) } }));
    for (const model of [{ accountId:'ABC' }, { accountId:42 }, { accountId, connectionId:'admin' }, { accountId, apiKey:'fixture-secret' }]) {
      assert.throws(() => normalizeSmartExtractionSettings({ ...input, model }), /模型/u);
    }
  }
  const accountSchema = SMART_EXTRACTION_SETTINGS_SCHEMA.properties.model.anyOf.find(schema => schema.required?.[0] === 'accountId');
  assert.equal(accountSchema.additionalProperties, false);
  assert.match(accountId, new RegExp(accountSchema.properties.accountId.pattern));
});

test('facts retain text identifiers, zero values, ISO dates, choices, phone and email', () => {
  const configured = contract({ outputs: [
    createOutput('identifier', 'text'), createOutput('amount', 'currency'), createOutput('count', 'number'),
    createOutput('date', 'date'), createOutput('category', 'select', { options: ['A', 'B'] }),
    createOutput('labels', 'multiSelect', { options: ['A', 'B'] }), createOutput('phone', 'phone'), createOutput('email', 'email'),
  ] });
  const facts = { identifier: '000042', amount: 0, count: 0, date: '2024-02-29', category: 'A', labels: ['B', 'A'],
    phone: '13800000000', email: 'qa@example.com' };
  assert.deepEqual(normalizeSmartExtractionFacts(configured.outputs, facts), facts);
  assert.deepEqual(normalizeSmartExtractionFacts(configured.outputs, { identifier: '', category: null, labels: [] }), {});
  assert.deepEqual(normalizeSmartExtractionFacts(configured.outputs, null), {});
  for (const value of [{ category: 'C' }, { labels: ['A', 'A'] }, { date: '2026-02-29' },
    { amount: '12.30' }, { phone: 13800000000 }, { phone: '123' }, { email: 'bad' }, { unexpected: 'bad' }]) {
    assert.throws(() => normalizeSmartExtractionFacts(configured.outputs, value), /提取结果/);
  }
});

test('an extraction snapshot is validated against typed output definitions and separate fingerprints', () => {
  const first = contract({ outputs: [createOutput('part', 'text', { instructions: '只提取原文' })] });
  const sourceSignature = smartExtractionSourceSignature('0007');
  assert.match(sourceSignature, /^[a-f0-9]{64}$/);
  assert.notEqual(smartExtractionSourceSignature('0008'), sourceSignature);
  assert.equal(smartExtractionSourceSignature(''), null);
  assert.equal(smartExtractionSourceSignature([]), null);
  assert.equal(smartExtractionSourceSignature({ nodes: [] }), null);
  const settingsSignature = smartExtractionSettingsSignature(first);
  assert.equal(smartExtractionSettingsSignature({ ...first, autoUpdate: true }), settingsSignature);
  assert.notEqual(smartExtractionSettingsSignature(contract({ model: { connectionId: 'new' }, outputs: first.outputs })), settingsSignature);
  assert.notEqual(smartExtractionSettingsSignature(contract({ outputs: [createOutput('part', 'number')] })), settingsSignature);
  const value = { kind: first.kind, sourceSignature, settingsSignature, status: 'recognized', facts: { part: '0007' } };
  assert.deepEqual(normalizeSmartExtractionSnapshot(value, first), value);
  assert.equal(smartExtractionOutputValue(value, 'part'), '0007');
  assert.equal(smartExtractionOutputValue(value, 'unknown'), null);
  assert.throws(() => normalizeSmartExtractionSnapshot({ ...value, status: 'failed' }, first), /状态/);
  assert.throws(() => normalizeSmartExtractionSnapshot({ ...value, facts: { unexpected: 'text' } }, first), /提取结果/);
  const outputSettings = normalizeSmartExtractionOutputSettings({ extractionFieldId: 'extraction', outputId: 'part', outputType: 'text' });
  assert.equal(smartExtractionOutputType({ type: 'documentExtractionResult', documentExtractionOutputSettings: { ...outputSettings, outputType:'date' } }), 'date');
});

test('attachment signatures delegate to the recognition asset identity and ignore presentation', () => {
  const file = { url: 'local-asset:a_0123456789abcdef0123456789abcdef', name: 'document.pdf', mime: 'application/pdf', size: 42 };
  const hash = smartExtractionSourceSignature([file]);
  assert.match(hash, /^[a-f0-9]{64}$/);
  assert.equal(smartExtractionSourceSignature([{ ...file, title: 'display' }]), hash);
  assert.notEqual(smartExtractionSourceSignature([{ ...file, size: 43 }]), hash);
  assert.notEqual(smartExtractionSourceSignature([{ ...file, url: 'local-asset:a_1123456789abcdef0123456789abcdef' }]), hash);
});
