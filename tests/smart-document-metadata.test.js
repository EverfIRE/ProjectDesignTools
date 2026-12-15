import test from 'node:test';
import assert from 'node:assert/strict';
import { applySmartDocumentOperations as apply, createSmartDocument, normalizeSmartDocument } from '../public/core/smart-document.js';
import { formatSmartValue, projectSmartTable } from '../public/core/smart-document-query.js';
import { smartProjectActorContact } from '../public/smart-document-contact-actor.js';

const tableId = 'table_1';
const times = ['2026-11-21T16:01:25.000Z', '2026-11-22T02:03:04.000Z', '2026-11-22T03:04:05.000Z'];
const context = (index, actor) => ({ actor, now: times[index] });
const addField = (id, type, settings) => ({ type: 'field:add', tableId, field: { id, type, title: id, ...settings } });
const setField = (fieldId, patch) => ({ type: 'field:update', tableId, fieldId, patch });
const edit = values => ({ type: 'record:update', tableId, recordId: 'a', values });
const add = { type: 'record:add', tableId, record: { id: 'a', values: { field_1: '名称', field_2: '未开始' } } };
const settings = [
  addField('created', 'createdAt', { dateFormat: { pattern: 'YYYY年M月D日', showTime: true } }),
  addField('modified', 'updatedAt', { trackedFieldIds: ['field_1', 'field_2'], dateFormat: { pattern: 'MM/DD' } }),
  addField('editor', 'updatedBy', { trackedFieldIds: ['field_1'] }),
  addField('unscoped', 'updatedBy'),
];

function recordOf(document, index = 0) { return projectSmartTable(document).records[index]; }

test('metadata uses the latest real edit to each configured scope and preserves UTC values', () => {
  let doc = apply(createSmartDocument(), [...settings, add], context(0, '创建者'));
  assert.equal(recordOf(doc).values.editor, '创建者');
  assert.equal(recordOf(doc).values.created, times[0]);
  const [created, modified] = doc.tables[0].fields.slice(3);
  assert.equal(formatSmartValue(created, times[0]), '2026年11月22日 00:01');
  assert.equal(formatSmartValue(modified, times[0]), '11/22');

  doc = apply(doc, [edit({ field_1: '新名称', field_2: '进行中' })], context(1, '第一位编辑者'));
  assert.deepEqual(doc.tables[0].records[0].fieldUpdates, [
    { fieldIds: ['field_1', 'field_2'], updatedAt: times[1], updatedBy: '第一位编辑者' },
  ]);
  doc = apply(doc, [edit({ field_2: '已完成' })], context(1, '同秒编辑者'));
  doc = apply(doc, [edit({ field_3: '2026-11-23' })], context(2, '其他字段编辑者'));
  assert.equal(recordOf(doc).values.modified, times[1]);
  assert.equal(recordOf(doc).values.editor, '第一位编辑者');
  assert.equal(recordOf(doc).values.unscoped, '其他字段编辑者');
  assert.deepEqual(apply(doc, [edit({ field_2: '已完成' })], context(2, '无变更')), doc);
  doc = apply(doc, [setField('editor', { trackedFieldIds: ['field_1', 'field_2'] })]);
  assert.equal(recordOf(doc).values.editor, '同秒编辑者');
  doc = apply(doc, [edit({ field_1: null })], context(2));
  assert.equal(recordOf(doc).values.editor, null);
  assert.equal(recordOf(doc).values.modified, times[2]);
  assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(doc))), doc);
});

test('old rows, scope changes, field removal, and copying keep provenance local to actual edits', () => {
  let doc = apply(createSmartDocument(), [...settings, add], context(0, '创建者'));
  delete doc.tables[0].records[0].fieldUpdates;
  assert.equal(recordOf(doc).values.editor, null);
  assert.equal(recordOf(doc).values.unscoped, '创建者');
  doc = apply(doc, [edit({ field_1: '变更' })], context(1, '追踪编辑者'));
  doc = apply(doc, [{ type: 'record:duplicate', tableId, recordId: 'a' }], context(2, '复制者'));
  assert.equal(recordOf(doc).values.editor, '追踪编辑者');
  assert.equal(recordOf(doc, 1).values.editor, '复制者');
  doc = apply(doc, [{ type: 'field:remove', tableId, fieldId: 'field_1' }]);
  assert.deepEqual(doc.tables[0].fields.find(field => field.id === 'editor').trackedFieldIds, []);
  assert.equal(recordOf(doc).values.editor, null);
  assert.equal(doc.tables[0].records[0].fieldUpdates, undefined);
  doc = apply(doc, [setField('editor', { trackedFieldIds: null })]);
  assert.equal(recordOf(doc).values.editor, '追踪编辑者');
});

test('metadata scope and history reject invalid fields, and metadata cells reject manual values', () => {
  const doc = apply(createSmartDocument(), [...settings, add], context(0, '创建者'));
  for (const ids of [['missing'], ['editor'], ['field_1', 'field_1']]) {
    assert.throws(() => apply(doc, [setField('editor', { trackedFieldIds: ids })]), /字段|重复/);
  }
  assert.throws(() => apply(doc, [setField('created', { trackedFieldIds: ['field_1'] })]), /修改/);
  assert.throws(() => apply(doc, [edit({ editor: '冒名' })]), /元信息/);
  assert.throws(() => apply(doc, [{ type: 'record:add', tableId, values: { created: times[1] } }]), /元信息/);
  const invalid = structuredClone(doc);
  invalid.tables[0].records[0].fieldUpdates.push({ fieldIds: ['field_1'], updatedAt: times[1] });
  assert.throws(() => normalizeSmartDocument(invalid), /重复/);
});

test('person metadata retains exact imported IDs, names, avatars and legacy labels', () => {
  const seed = apply(createSmartDocument(), [...settings, add], context(0, '旧昵称'));
  const record = seed.tables[0].records[0];
  const creator = { id: 'synthetic-001', name: '合成创建人', avatarUrl: 'https://example.invalid/avatar.png' };
  const priorEditor = { id: 'synthetic-002' };
  record.createdBy = creator;
  record.fieldUpdates[0].updatedBy = priorEditor;
  const restored = normalizeSmartDocument(JSON.parse(JSON.stringify(seed)));
  const [actual] = restored.tables[0].records;
  assert.deepEqual(actual.createdBy, creator);
  assert.equal(actual.updatedBy, '旧昵称');
  assert.deepEqual(actual.fieldUpdates[0].updatedBy, priorEditor);
  assert.equal(actual.values.editor, null);
  assert.deepEqual(normalizeSmartDocument(restored), restored);
  assert.throws(() => apply(restored, [edit({ editor: creator })]), /元信息/);

  for (const malformed of [{ name: '缺少 ID' }, { id: 'x', avatarUrl: 'javascript:test' }, [{ id: 'x' }]]) {
    const broken = structuredClone(restored);
    broken.tables[0].records[0].fieldUpdates[0].updatedBy = malformed;
    assert.throws(() => normalizeSmartDocument(broken), /fieldUpdates.*updatedBy/);
  }
});

test('a trusted WPS session stamps structured metadata and falls back to ordinary editor labels', () => {
  const session = { isShared: true, project: { id: 'synthetic-project' }, room: {
    projectId: 'synthetic-project', authProvider: 'wps', wpsIdentity: {
      appId: 'synthetic-app', companyId: 'synthetic-company', userId: 'synthetic-user', name: '账号昵称',
    },
  } };
  const creator = smartProjectActorContact(session);
  const seeded = apply(createSmartDocument(), [...settings, add], { ...context(0, '会话昵称'), actorContact: creator });
  const [created] = seeded.tables[0].records;
  assert.deepEqual(created.createdBy, creator);
  assert.deepEqual(created.updatedBy, creator);
  assert.deepEqual(created.fieldUpdates[0].updatedBy, creator);

  session.room.wpsIdentity.name = '更新后的账号昵称';
  const edited = apply(seeded, [edit({ field_1: '新值' })], { ...context(1, '会话昵称'), actorContact: smartProjectActorContact(session) });
  const [changed] = edited.tables[0].records;
  assert.deepEqual(changed.createdBy, creator);
  assert.deepEqual(changed.updatedBy, { id: creator.id, name: '更新后的账号昵称' });
  assert.deepEqual(changed.fieldUpdates.at(-1).updatedBy, changed.updatedBy);

  session.room.authProvider = 'password';
  const ordinary = apply(edited, [edit({ field_2: '已完成' })], { ...context(2, '普通昵称'), actorContact: smartProjectActorContact(session) });
  assert.equal(ordinary.tables[0].records[0].updatedBy, '普通昵称');
  const unknown = apply(ordinary, [edit({ field_3: '2026-11-23' })], context(2));
  assert.equal(unknown.tables[0].records[0].updatedBy, undefined);
  assert.deepEqual(unknown.tables[0].records[0].createdBy, creator);
  assert.equal(unknown.tables[0].records[0].fieldUpdates.at(-1).updatedBy, undefined);
});
