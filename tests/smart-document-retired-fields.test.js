import test from 'node:test';
import assert from 'node:assert/strict';
import { applySmartDocumentOperations, normalizeSmartDocument, SMART_FIELD_TYPES } from '../public/core/smart-document.js';
import { ocrAttachmentSignature } from '../public/core/smart-document-ocr.js';
import { projectSmartTable } from '../public/core/smart-document-query.js';
import { applyOperations } from '../public/core/operations.js';
import { createResource } from '../public/core/resources.js';
import { createLocalProject } from '../public/wiki-demo.js';

const legacyTenure = { id: 'tenure', title: '工龄', type: 'tenure', tenureSettings: { dateFieldId: 'joined' } };
const legacyCategory = {
  id: 'classification', title: '历史分类', type: 'aiGenerated',
  aiGeneratedSettings: { outputType: 'select', preset: {
    kind: 'classification', sourceFieldId: 'title', categories: ['售后', '回访'], allowAdditionalCategories: true, example: '',
  } },
};
const legacyLocation = {
  id: 'place', title: '旧定位', type: 'location', width: 240,
  locationSettings: { mobileOnly: true, range: {
    center: { name: '合成地点', latitude: 31.2, longitude: 121.5 },
    radiusMeters: 500, allowedOffsetMeters: 0,
  } },
};

test('retiring location preserves saved coordinates, labels and field references as text', () => {
  const old = legacyDocument();
  const table = old.tables[0];
  table.fields.push(legacyLocation);
  table.records[0].values.place = { latitude: 31.23456789, longitude: 121.54321098, address: '合成地点', accuracy: 4.25 };
  table.records.push({ id: 'null_place', values: { title: '空白地点' } });
  table.views[0].options = { filters: [{ fieldId: 'place', operator: 'notEmpty' }] };
  const migrated = normalizeSmartDocument(old);
  assert.deepEqual(migrated.tables[0].fields.at(-1), { id: 'place', title: '旧定位', type: 'longText', width: 240 });
  assert.equal(migrated.tables[0].records[0].values.place, '合成地点 · 31.23456789, 121.54321098（精度 ±4.25 米）');
  assert.equal(migrated.tables[0].records[1].values.place, null);
  assert.deepEqual(projectSmartTable(migrated).records.map(record => record.id), ['first']);
  assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(migrated))), migrated);
  assert.equal(old.tables[0].fields.at(-1).type, 'location');
});

test('retired location cannot be selected by field creation or conversion', () => {
  assert.equal(Object.hasOwn(SMART_FIELD_TYPES, 'location'), false);
  const old = legacyDocument();
  assert.throws(() => applySmartDocumentOperations(old, [
    { type: 'field:add', tableId: 'main', field: legacyLocation },
  ]), /已停用|字段类型不支持|不支持的字段/u);
  assert.throws(() => applySmartDocumentOperations(old, [
    { type: 'field:update', tableId: 'main', fieldId: 'title', patch: { type: 'location' } },
  ]), /已停用|字段类型不支持|不支持的字段/u);
});

function legacyDocument() {
  return {
    version: 1, activeTableId: 'main', tables: [{
      id: 'main', title: '数据表',
      fields: [
        { id: 'title', title: '名称', type: 'text' },
        { id: 'joined', title: '入职时间', type: 'date' },
        legacyTenure, legacyCategory,
        { id: 'summary', title: '分类摘要', type: 'formula', formula: 'CONCAT([@classification],"记录")' },
      ],
      records: [{ id: 'first', values: { title: '示例', joined: '2024-03-15', classification: '购买咨询' } }],
      views: [{ id: 'grid', title: '表格', type: 'grid', options: {
        filters: [{ fieldId: 'classification', operator: 'eq', value: '购买咨询' }],
      } }],
    }],
  };
}

test('a pre-upgrade table keeps historical results, field IDs and formulas across an unrelated edit and reopen', () => {
  const context = Date.parse('2026-11-14T16:00:00Z');
  const old = normalizeSmartDocument(legacyDocument());
  const classification = old.tables[0].fields.find(field => field.id === 'classification');
  assert.deepEqual(classification, {
    id: 'classification', title: '历史分类', type: 'select', options: ['售后', '回访', '购买咨询'],
  });
  const edited = applySmartDocumentOperations(old, [{
    type: 'record:update', tableId: 'main', recordId: 'first', values: { title: '已编辑' },
  }]);
  const reopened = normalizeSmartDocument(JSON.parse(JSON.stringify(edited)));
  const table = projectSmartTable(reopened, { now: context });
  assert.deepEqual(table.fields.map(field => field.id), ['title', 'joined', 'tenure', 'classification', 'summary']);
  assert.deepEqual(table.records.map(record => [record.values.title, record.values.classification, record.values.summary]),
    [['已编辑', '购买咨询', '购买咨询记录']]);
  assert.match(table.records[0].values.tenure, /^\d+年\d+个月$/u);
});

test('adding a new field cannot restore retired field types or AI presets', () => {
  const old = legacyDocument();
  old.tables[0].fields = old.tables[0].fields.slice(0, 2);
  old.tables[0].records = [];
  delete old.tables[0].views[0].options;
  for (const field of [legacyTenure, legacyCategory]) {
    assert.throws(() => applySmartDocumentOperations(old, [{ type: 'field:add', tableId: 'main', field }]), /已停用|不支持的字段/);
    assert.throws(() => applySmartDocumentOperations(old, [{
      type: 'table:add', table: { ...old.tables[0], id: 'new', fields: [...old.tables[0].fields, field] },
    }]), /退役|已停用/);
  }
});

test('retired columns remain read-only while migrated choice values are editable', () => {
  const old = legacyDocument();
  const edit = (fieldId, patch) => ({ type: 'field:update', tableId: 'main', fieldId, patch });
  assert.throws(() => applySmartDocumentOperations(old, [edit('title', { type: 'tenure', tenureSettings: legacyTenure.tenureSettings })]), /退役|已停用/);
  assert.throws(() => applySmartDocumentOperations(old, [edit('classification', {
    aiGeneratedSettings: { ...legacyCategory.aiGeneratedSettings, autoUpdate: true },
  })]), /不支持的字段/);
  assert.throws(() => applySmartDocumentOperations(old, [{ type: 'field:duplicate', tableId: 'main', fieldId: 'tenure' }]), /退役|已停用/);
  assert.throws(() => applySmartDocumentOperations(old, [{ type: 'record:applyAI', tableId: 'main', fieldId: 'classification',
    results: [{ recordId: 'first', value: '售后' }],
  }]), /不支持的字段|不支持的记录操作/);
  const edited = applySmartDocumentOperations(old, [edit('classification', { title: '调整标题' }), {
    type: 'record:update', tableId: 'main', recordId: 'first', values: { classification: '售后' },
  }]);
  assert.equal(edited.tables[0].fields[3].title, '调整标题');
  assert.equal(edited.tables[0].records[0].values.classification, '售后');
  assert.equal(Object.hasOwn(SMART_FIELD_TYPES, 'aiGenerated'), false);
});

test('archived outputs retain ordinary types, history, values and configured choice order after reopening', () => {
  const doc = legacyDocument();
  const [table] = doc.tables;
  const outputs = [
    ['text', 'longText', '第一行\n第二行'],
    ['number', 'number', 0],
    ['currency', 'currency', -12.375],
    ['date', 'date', '2026-11-12T08:15:34'],
    ['multiSelect', 'multiSelect', ['标签二', '标签一']],
  ];
  for (const [outputType, , value] of outputs) {
    const id = `legacy_${outputType}`;
    table.fields.push({ id, title: id, type: 'aiGenerated', aiGeneratedSettings: {
      outputType, prompt: [{ type: 'text', text: '旧配置' }],
    } });
    table.records[0].values[id] = value;
  }
  const change = { fieldIds: ['legacy_text'], updatedAt: '2026-11-13T00:00:00.000Z', updatedBy: '存档成员' };
  table.records[0].fieldUpdates = [change];
  const migrated = normalizeSmartDocument(doc);
  const reopened = normalizeSmartDocument(JSON.parse(JSON.stringify(migrated)));
  assert.deepEqual(reopened, migrated);
  const [result] = reopened.tables;
  for (const [outputType, type, value] of outputs) {
    const field = result.fields.find(item => item.id === `legacy_${outputType}`);
    assert.equal(field.type, type);
    assert.equal(field.aiGeneratedSettings, undefined);
    assert.deepEqual(result.records[0].values[field.id], value);
  }
  assert.deepEqual(result.records[0].fieldUpdates, [change]);
  assert.deepEqual(result.fields.at(-1).options, ['标签二', '标签一']);
});

test('grandfathered generated choice lists preserve settings and values over the ordinary choice limit', () => {
  const doc = legacyDocument();
  const [table] = doc.tables;
  const labels = Array.from({ length: 2000 }, (_, index) => `历史选项 ${index + 1}`);
  table.fields[3] = { ...legacyCategory, aiGeneratedSettings: {
    ...legacyCategory.aiGeneratedSettings, preset: { ...legacyCategory.aiGeneratedSettings.preset, categories: labels },
  } };
  const migrated = normalizeSmartDocument(doc);
  const edited = applySmartDocumentOperations(migrated, [{
    type: 'field:update', tableId: 'main', fieldId: 'classification', patch: { title: '历史标签' },
  }]);
  assert.deepEqual(edited.tables[0].fields[3].options, [...labels, '购买咨询']);
  assert.equal(edited.tables[0].records[0].values.classification, '购买咨询');
});

test('direct field and table creation cannot supply a grandfathered choice count', () => {
  const doc = legacyDocument();
  const field = { id: 'extra', title: '附加', type: 'select', retainedChoiceCount: 1001,
    options: Array.from({ length: 1001 }, (_, index) => `选择 ${index}`),
  };
  assert.throws(() => applySmartDocumentOperations(doc, [{ type: 'field:add', tableId: 'main', field }]), /旧版/);
  assert.throws(() => applySmartDocumentOperations(doc, [{
    type: 'table:add', table: { id: 'new', title: '新表', fields: [field], records: [], views: [{ id: 'grid', title: '表格', type: 'grid' }] },
  }]), /旧版/);
});

test('large legacy choice outputs keep unlisted labels in their cells without doubling archive size', () => {
  const doc = legacyDocument();
  const [table] = doc.tables;
  table.fields[3] = { ...legacyCategory, aiGeneratedSettings: { outputType: 'multiSelect', prompt: [{ type: 'text', text: '归类' }] } };
  delete table.views[0].options;
  table.records.splice(1, 0, ...Array.from({ length: 60 }, (_, row) => ({
    id: `archive_${row}`, values: { title: `条目 ${row}`,
      classification: Array.from({ length: 300 }, (_, column) => `${row}:${column}`.padEnd(256, 'X')),
    },
  })));
  table.records[0].values.classification = ['购买咨询'];
  const migrated = normalizeSmartDocument(doc);
  assert.ok(Buffer.byteLength(JSON.stringify(migrated)) < 8388608);
  const reopened = normalizeSmartDocument(JSON.parse(JSON.stringify(migrated)));
  assert.deepEqual(reopened, migrated);
  assert.equal(reopened.tables[0].fields[3].type, 'multiSelect');
  assert.deepEqual(reopened.tables[0].records.at(-1).values.classification, table.records.at(-1).values.classification);
  const kept = table.records[1].values.classification.slice(0, 2);
  const change = classification => ({ type: 'record:update', tableId: 'main', recordId: 'archive_0', values: { classification } });
  const edited = applySmartDocumentOperations(reopened, [change(kept)]);
  assert.deepEqual(edited.tables[0].records[1].values.classification, kept);
  assert.throws(() => applySmartDocumentOperations(edited, [change([...kept, '未经定义的新选项'])]), /选项/u);
});

test('historical recognition data survives removal of a source attachment, while it is no longer projected as the current result', () => {
  const doc = legacyDocument();
  const table = doc.tables[0];
  const record = table.records[0];
  const photo = { name: '样例.png', url: `local-asset:a_${'a'.repeat(32)}`, mime: 'image/png' };
  const snapshot = {
    kind: 'licensePlate', sourceSignature: ocrAttachmentSignature([photo]), status: 'recognized',
    documents: [{ fileName: photo.name, facts: { plateNumber: '00037' } }],
  };
  table.fields.push(
    { id: 'files', title: '附件', type: 'attachment' },
    { id: 'ocr', title: '历史识别结果', type: 'ocrRecognition', ocrRecognitionSettings: {
      kind: 'licensePlate', sourceFieldId: 'files', autoUpdate: true, parts: ['plateNumber'],
    } },
    { id: 'number', title: '车牌号', type: 'ocrResult', ocrOutputSettings: {
      recognitionFieldId: 'ocr', kind: 'licensePlate', part: 'plateNumber',
    } },
  );
  Object.assign(record.values, { files: [photo], ocr: snapshot });
  assert.equal(projectSmartTable(doc).records[0].values.number, '00037');
  assert.throws(() => applySmartDocumentOperations(doc, [{
    type: 'record:applyOcr', tableId: table.id, fieldId: 'ocr', sourceFieldId: 'files',
    results: [{ recordId: record.id, value: snapshot }],
  }]), /已停用/u);
  assert.throws(() => applySmartDocumentOperations(doc, [{
    type: 'record:update', tableId: table.id, recordId: record.id, values: { ocr: null },
  }]), /已停用/u);
  const edited = applySmartDocumentOperations(doc, [{
    type: 'record:update', tableId: table.id, recordId: record.id, values: { files: null },
  }]);
  const reopened = normalizeSmartDocument(JSON.parse(JSON.stringify(edited)));
  assert.deepEqual(reopened.tables[0].records[0].values.ocr, snapshot);
  assert.equal(projectSmartTable(reopened).records[0].values.number, null);
});

test('raw resource updates cannot reinstate retired settings but existing archives and their table copies can be saved', () => {
  const resource = createResource('smartTable', { id: 'historical', smartTable: legacyDocument() });
  const project = applyOperations(createLocalProject(), [{ kind: 'resource:add', resource }]);
  const archived = project.resources[0].smartTable;
  const save = document => applyOperations(project, [{ kind: 'resource:update', resourceId: resource.id,
    expected: { smartTable: archived }, patch: { smartTable: document },
  }]);
  const oldArchive = legacyDocument();
  oldArchive.tables[0].fields[3] = {
    ...legacyCategory, aiGeneratedSettings: { ...legacyCategory.aiGeneratedSettings, autoUpdate: true },
  };
  assert.deepEqual(save(oldArchive).resources[0].smartTable, archived);
  const restored = structuredClone(archived);
  restored.tables[0].fields.push({ ...legacyTenure, id: 'new_tenure', title: '新工龄' });
  assert.throws(() => save(restored), /已停用/u);
  const copied = applySmartDocumentOperations(archived, [{ type: 'table:duplicate', tableId: 'main' }]);
  assert.deepEqual(save(copied).resources[0].smartTable, copied);
});
