import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { applySmartDocumentOperations as apply, normalizeSmartDocument, SMART_DOCUMENT_SCHEMA } from '../public/core/smart-document.js';
import { recordFormFields } from '../public/smart-document-render.js';
import { smartProjectActorContact, smartProjectViewerContactId } from '../public/smart-document-contact-actor.js';

const person = { id: 'exact-contact-id', name: '真实联系人' };
const field = (patch = {}) => ({ id: 'owner', title: '联系人', type: 'contact', contactDefault: 'recordCreator', ...patch });
const doc = (owner = field()) => ({ version: 1, activeTableId: 't', tables: [{ id: 't', title: '事项', fields: [owner],
  records: [{ id: 'older', values: { owner: null }, createdBy: '旧昵称' }], views: [{ id: 'grid', title: '表格', type: 'grid' }],
}] });
const add = (id, values = {}) => ({ type: 'record:add', tableId: 't', record: { id, values } });

test('record creator defaults use an actual contact for new rows and keep explicit values and older rows intact', () => {
  const result = apply(doc(), [add('automatic'), add('override', { owner: [{ id: 'mapped', name: '指定人' }] }), add('blank', { owner: null })],
    { actor: '显示昵称', actorContact: person, now: '2026-11-22T02:00:00Z' });
  assert.deepEqual(result.tables[0].records.map(record => record.values.owner), [null, [person], [{ id: 'mapped', name: '指定人' }], null]);
  assert.deepEqual(result.tables[0].records.map(record => record.createdBy), ['旧昵称', person, person, person]);
  assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(result))), result);
  const missing = apply(doc(), [add('missing')], { actor: '只有昵称' });
  assert.equal(missing.tables[0].records.at(-1).values.owner, null);
  assert.throws(() => apply(doc(), [add('wrong')], { actorContact: { name: '无标识' } }), /id/);
});

test('contact creator mode conflicts with fixed defaults and clears when changing type', () => {
  assert.throws(() => normalizeSmartDocument(doc(field({ defaultValue: [person] }))), /指定.*同时/);
  assert.throws(() => normalizeSmartDocument(doc(field({ type: 'text' }))), /联系人.*默认/);
  const updated = apply(doc(), [{ type: 'field:update', tableId: 't', fieldId: 'owner', patch: { contactDefault: null, defaultValue: [person] } }, add('fixed')]);
  assert.equal(updated.tables[0].fields[0].contactDefault, undefined);
  assert.deepEqual(updated.tables[0].records.at(-1).values.owner, [person]);
  const changedType = apply(doc(), [{ type: 'field:update', tableId: 't', fieldId: 'owner', patch: { type: 'text' } }]);
  assert.equal(changedType.tables[0].fields[0].contactDefault, undefined);
});

test('contact notification preference is optional, typed, and cleared on field type changes', () => {
  const update = patch => ({ type: 'field:update', tableId: 't', fieldId: 'owner', patch });
  const original = normalizeSmartDocument(doc());
  assert.equal(Object.hasOwn(original.tables[0].fields[0], 'noticeNewContact'), false);
  const enabled = apply(original, [update({ noticeNewContact: true })]);
  assert.equal(enabled.tables[0].fields[0].noticeNewContact, true);
  const withSelection = apply(enabled, [add('assigned', { owner: [person] })]);
  assert.deepEqual(withSelection.tables[0].records.at(-1).values.owner, [person]);
  const disabled = apply(withSelection, [update({ noticeNewContact: false }), update({ title: '执行人' })]);
  assert.equal(disabled.tables[0].fields[0].noticeNewContact, false);
  assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(disabled))), disabled);
  const changedType = apply(enabled, [update({ type: 'text' })]);
  assert.equal(Object.hasOwn(changedType.tables[0].fields[0], 'noticeNewContact'), false);
  assert.equal(Object.hasOwn(apply(changedType, [update({ type: 'contact' })]).tables[0].fields[0], 'noticeNewContact'), false);
  for (const value of ['false', 0, null]) {
    assert.throws(() => apply(original, [update({ noticeNewContact: value })]), /联系人.*通知/);
  }
  assert.throws(() => apply(enabled, [update({ type: 'text', noticeNewContact: true })]), /联系人.*通知/);
  assert.throws(() => apply(enabled, [add('invalid', { owner: [{ ...person, noticeNewContact: true }] })]), /noticeNewContact/);
  const schema = SMART_DOCUMENT_SCHEMA.properties.tables.items.properties.fields.items;
  assert.deepEqual(schema.properties.noticeNewContact, { type: 'boolean' });
});

test('new-record forms explain when contact creation defaults can and cannot run', () => {
  const identified = recordFormFields([field()], { actorContact: person });
  assert.match(identified, /data-form-use-record-creator/);
  assert.match(identified, /真实联系人/);
  assert.match(recordFormFields([field()]), /当前会话没有可用的联系人身份/);
  assert.doesNotMatch(recordFormFields([field()], { formValues: { owner: null }, actorContact: person }), /data-form-use-record-creator/);
});

test('creator contacts use the scoped WPS identity from the current project session', () => {
  const wpsIdentity = { appId: 'app', companyId: 'company', userId: 'user', name: '账号显示名' };
  const session = { isShared: true, project: { id: 'p' }, room: { authProvider: 'wps', projectId: 'p', wpsIdentity } };
  const hash = createHash('sha256').update(JSON.stringify(['app', 'company', 'user'])).digest('hex');
  const contact = smartProjectActorContact(session);
  assert.deepEqual(contact, { id: `wps:${hash}`, name: '账号显示名' });
  const withIdentity = patch => smartProjectActorContact({ ...session, room: { ...session.room, wpsIdentity: { ...wpsIdentity, ...patch } } });
  assert.deepEqual(withIdentity({ name: '重命名' }), { id: contact.id, name: '重命名' });
  for (const key of ['appId', 'companyId', 'userId']) assert.notEqual(withIdentity({ [key]: 'other' }).id, contact.id);
  assert.equal(withIdentity({ userId: '' }), null);
  assert.equal(smartProjectActorContact({ ...session, isShared: false, nickname: '本机用户' }), null);
  assert.equal(smartProjectActorContact({ ...session, room: { ...session.room, authProvider: 'password', clientId: 'client' } }), null);
  assert.equal(smartProjectActorContact({ ...session, project: { id: 'other' } }), null);
});

test('the current viewer requires a connected WPS project session even when the cached snapshot is ready', () => {
  const wpsIdentity = { appId:'test-app', companyId:'test-company', userId:'test-user', name:'测试账号' };
  const session = { isShared:true, ready:true, status:'synced', project:{ id:'p' },
    room:{ authProvider:'wps', projectId:'p', token:'fixture-token', wpsIdentity } };
  const contactId = smartProjectActorContact(session).id;
  assert.equal(smartProjectViewerContactId(session), contactId);
  assert.equal(smartProjectViewerContactId({ ...session, status:'saving' }), contactId);
  for (const status of ['connecting', 'reconnecting', 'offline', 'expired']) {
    const disconnected = { ...session, status };
    assert.equal(smartProjectViewerContactId(disconnected), undefined, status);
    assert.equal(smartProjectActorContact(disconnected).id, contactId, 'record author identity keeps its existing behavior');
  }
  assert.equal(smartProjectViewerContactId({ ...session, blocked:true }), undefined);
  assert.equal(smartProjectViewerContactId({ ...session, project:{ id:'other' } }), undefined);
});
