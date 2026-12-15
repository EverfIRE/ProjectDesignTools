import test from 'node:test';
import assert from 'node:assert/strict';
import { formatSmartValue, matchesSmartCondition, projectSmartTable } from '../public/core/smart-document-query.js';
import { applySmartDocumentOperations, normalizeSmartDocument } from '../public/core/smart-document.js';
import { planFieldBatch } from '../public/smart-document-batch.js';

const field = (id, type, settings = {}) => ({ id, type, title: id, ...settings });
const table = (id, fields, records) => ({ id, title: id, fields, records, views: [{ id: 'grid', type: 'grid', title: '表格' }] });
const record = (id, metadata = {}, values = {}) => ({ id, ...metadata, values: { name: id, ...values } });
const actor = (id, name, avatarUrl) => ({ id, ...(name ? { name } : {}), ...(avatarUrl ? { avatarUrl } : {}) });
const documentWith = (...tables) => ({ version: 1, activeTableId: tables[0].id, tables });

test('author conditions use exact IDs and search visible names without exposing avatar addresses', () => {
  const creator = field('creator', 'createdBy');
  const person = actor('person-1', 'Ava', 'https://example.test/hidden-avatar');
  assert.equal(formatSmartValue(creator, person), 'Ava');
  assert.equal(formatSmartValue(creator, actor('person-2')), 'person-2');
  assert.equal(formatSmartValue(creator, '旧记录作者'), '旧记录作者');
  assert.equal(matchesSmartCondition(person, { operator: 'eq', value: { personId: 'person-1' } }, creator), true);
  assert.equal(matchesSmartCondition(person, { operator: 'ne', value: { personId: 'person-1' } }, creator), false);
  assert.equal(matchesSmartCondition(person, { operator: 'eq', value: 'Ava' }, creator), false);
  assert.equal(matchesSmartCondition(person, { operator: 'in', value: [{ personId: 'person-1' }, '旧记录作者'] }, creator), true);
  assert.equal(matchesSmartCondition(person, { operator: 'notIn', value: [{ personId: 'person-1' }] }, creator), false);
  assert.equal(matchesSmartCondition(person, { operator: 'contains', value: 'av' }, creator), true);
  assert.equal(matchesSmartCondition(person, { operator: 'notContains', value: 'av' }, creator), false);
  assert.equal(matchesSmartCondition(person, { operator: 'contains', value: 'hidden-avatar' }, creator), false);
  assert.equal(matchesSmartCondition(null, { operator: 'empty' }, creator), true);
  assert.equal(matchesSmartCondition('旧记录作者', { operator: 'eq', value: '旧记录作者' }, creator), true);
  assert.equal(matchesSmartCondition('person-1', { operator: 'eq', value: { personId: 'person-1' } }, creator), false);
  assert.equal(matchesSmartCondition(person, { operator: 'eq', value: 'person-1' }, creator), false);
});

test('projected author identities group renames and preserve scoped editors while sorting by displayed name', () => {
  const document = documentWith(table('projects', [
    field('name', 'text'), field('creator', 'createdBy'), field('editor', 'updatedBy', { trackedFieldIds: ['name'] }),
    field('formula_name', 'formula', { formula: 'CONCAT([creator], "!")' }),
  ], [
    record('first', { createdBy: actor('person-1', 'Mia', 'https://example.test/hidden-avatar'),
      updatedBy: actor('last-editor', 'Later'), updatedAt: '2026-01-02T12:00:00Z', fieldUpdates: [
        { fieldIds: ['name'], updatedAt: '2026-01-02T11:00:00Z', updatedBy: actor('scoped-editor', 'Scoped') },
      ] }),
    record('namesake', { createdBy: actor('person-2', 'Mia') }),
    record('renamed', { createdBy: actor('person-1', 'Ava') }),
    record('legacy', { createdBy: 'Mia' }),
    record('empty'),
  ]));
  const grouped = projectSmartTable(document, { options: { groups: [{ fieldId: 'creator', direction: 'asc' }] } });
  assert.deepEqual(grouped.groups.map(group => group.records.map(item => item.id)), [['first', 'renamed'], ['namesake'], ['legacy'], ['empty']]);
  assert.equal(grouped.groups.some(group => group.key.includes('hidden-avatar')), false);
  assert.equal(new Set(grouped.groups.map(group => group.key)).size, 4);
  const first = grouped.records.find(item => item.id === 'first');
  assert.deepEqual(first.values.editor, actor('scoped-editor', 'Scoped'));
  assert.equal(first.values.formula_name, 'Mia!');
  const sorted = projectSmartTable(document, { options: { sorts: [{ fieldId: 'creator', direction: 'asc' }] } });
  assert.deepEqual(sorted.records.map(item => item.id), ['renamed', 'first', 'namesake', 'legacy', 'empty']);
  assert.deepEqual(projectSmartTable(document, { search: 'Mia' }).records.map(item => item.id), ['first', 'namesake', 'legacy']);
  assert.deepEqual(projectSmartTable(document, { search: 'hidden-avatar' }).records, []);
  const filtered = projectSmartTable(document, { options: { filters: [{ fieldId: 'creator', operator: 'eq', value: { personId: 'person-1' } }] } });
  assert.deepEqual(filtered.records.map(item => item.id), ['first', 'renamed']);
});

test('saving a person criterion preserves legacy and account distinction and clears it on incompatible field conversion', () => {
  const tableWithPeople = table('projects', [field('name', 'text'), field('creator', 'createdBy')], [
    record('structured', { createdBy: actor('same', 'Equal') }), record('legacy', { createdBy: 'same' }),
  ]);
  tableWithPeople.views[0].options = { filters: [{ fieldId: 'creator', operator: 'in', value: [{ personId: 'same' }] }], groups: [{ fieldId: 'creator', direction: 'asc' }] };
  const doc = normalizeSmartDocument(documentWith(tableWithPeople));
  assert.deepEqual(projectSmartTable(doc).records.map(item => item.id), ['structured']);
  const changed = applySmartDocumentOperations(doc, [{ type: 'field:update', tableId: 'projects', fieldId: 'creator', patch: { type: 'text' } }]);
  assert.deepEqual(changed.tables[0].views[0].options.filters, []);
  assert.deepEqual(changed.tables[0].views[0].options.groups, [{ fieldId: 'creator', direction: 'asc' }]);
});

test('batch expressions read structured creators the same way as formula fields', () => {
  const author = actor('account-1', '可见姓名');
  const source = table('projects', [field('name', 'text'), field('creator', 'createdBy')], [record('row', { createdBy: author })]);
  const result = planFieldBatch({ document: documentWith(source), table: source, view: source.views[0] }, 'name', 'CONCAT([creator],"！")');
  assert.equal(result.operations[0].values.name, '可见姓名！');
});

test('automatic relations and lookup compare stable author IDs across roles and single-contact fields', () => {
  const link = (id, targetFieldId) => field(id, 'recordLink', { recordLinkSettings: { tableId: 'source', mode: 'automatic', multiple: true, rules: [
    { currentFieldId: 'creator', targetFieldId },
  ] } });
  const lookup = (id, type, operator) => field(id, type, { lookupSettings: { source: 'match', tableId: 'source', targetFieldId: 'name', aggregation: 'Origin', rules: [
    { currentFieldId: 'creator', targetFieldId: 'editor', operator },
  ] } });
  const document = documentWith(table('projects', [
    field('name', 'text'), field('creator', 'createdBy'), link('same_person', 'editor'), link('contact', 'assignee'), link('text_key', 'legacy_formula'),
    lookup('result', 'lookup', 'eq'), lookup('other', 'statistic', 'ne'),
  ], [
    record('current', { createdBy: actor('person-1', 'Mia', 'https://example.test/avatar-one') }),
    record('legacy', { createdBy: 'person-1' }),
  ]), table('source', [field('name', 'text'), field('editor', 'updatedBy'), field('assignee', 'contact'),
    field('legacy_formula', 'formula', { formula: '"person-1"' })], [
    record('same', { updatedBy: actor('person-1', 'Ava', 'https://example.test/avatar-two') }, { assignee: [actor('person-1', 'Ava')] }),
    record('namesake', { updatedBy: actor('person-2', 'Mia') }, { assignee: [actor('person-1'), actor('person-2')] }),
    record('old', { updatedBy: 'person-1' }),
  ]));
  const [current, legacy] = projectSmartTable(document).records;
  assert.deepEqual(current.values.same_person, ['same']);
  assert.deepEqual(current.values.contact, ['same']);
  assert.deepEqual(current.values.result, ['same']);
  assert.deepEqual(current.values.other, ['namesake', 'old']);
  assert.deepEqual(legacy.values.same_person, ['old']);
  assert.equal(legacy.values.contact, null);
  assert.equal(current.values.text_key, null);
  assert.deepEqual(legacy.values.text_key, ['same', 'namesake', 'old']);
});
