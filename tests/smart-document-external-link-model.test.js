import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  applySmartDocumentOperations as apply,
  normalizeSmartDocument,
  smartDerivedFieldOrder,
} from '../public/core/smart-document.js';
import { copySmartRelationSources, resolveSmartRelationTarget, setSmartRelationSources } from '../public/core/smart-document-relation-sources.js';
import { projectSmartTable } from '../public/core/smart-document-query.js';
import { normalizeSmartWpsRelationSource, smartWpsRelationSourceId } from '../public/core/smart-document-wps-source.js';

const source = { sourceResourceId: 'other_file', tableId: 'catalog', multiple: true };
const relation = recordLinkSettings => ({ id: 'related', title: '关联', type: 'recordLink', recordLinkSettings });
const text = id => ({ id, title: id, type: 'text' });
const grid = id => ({ id, title: id, type: 'grid', options: {} });
const wpsSource = { driveId: 'drive_1', fileId: 'file_1' };
const wpsId = value => 'wps_' + createHash('sha256').update(JSON.stringify([value.driveId, value.fileId])).digest('hex').slice(0, 60);
const wpsSettings = { wpsSource, tableId: 'catalog', multiple: true };

function fixture(settings = source) {
  return { version: 1, activeTableId: 'tasks', tables: [
    { id: 'tasks', title: '任务', fields: [text('name'), relation(settings)],
      records: [{ id: 'task', values: { name: '甲' } }], views: [grid('tasks_view')] },
    { id: 'catalog', title: '同 ID 的本地目录', fields: [text('name'), {
      id: 'status', title: '状态', type: 'select', options: ['已完成'],
    }], records: [{ id: 'same_record', values: { name: '本地目录' } }], views: [grid('grid'), grid('external_view')] },
  ] };
}

test('standalone external relation preserves IDs, default values and display settings even without its source file', () => {
  const settings = { ...source, tableId: 'tasks', viewId: 'external_view', displayFieldIds: ['remote_column'] };
  const input = fixture(settings);
  input.tables[0].fields[1].defaultValue = ['offsite_default'];
  input.tables[0].records[0].values.related = ['offsite_row'];

  const doc = normalizeSmartDocument(input);
  const table = doc.tables[0];
  assert.deepEqual(table.fields[1].recordLinkSettings, settings);
  assert.deepEqual(table.fields[1].defaultValue, ['offsite_default']);
  assert.deepEqual(table.records[0].values.related, ['offsite_row']);
  const updated = apply(doc, [
    { type: 'record:update', tableId: 'tasks', recordId: 'task', values: { related: ['unseen_external_record'] } },
    { type: 'record:add', tableId: 'tasks', record: { id: 'new_task', values: {} } },
  ]);
  assert.deepEqual(updated.tables[0].records.map(row => row.values.related), [['unseen_external_record'], ['offsite_default']]);
});

test('local data changes with matching IDs cannot modify an external association', () => {
  const filter = { mode: 'all', rules: [{ targetFieldId: 'status', value: '已完成' }] };
  const input = fixture({ ...source, filter });
  input.tables[0].fields[1].defaultValue = ['same_record'];
  input.tables[0].records[0].values.related = ['same_record'];
  input.tables[0].fields.push({ ...relation({ ...source, viewId: 'external_view' }), id: 'external_view_relation' });
  const changed = apply(input, [
    { type: 'field:update', tableId: 'catalog', fieldId: 'status', patch: { options: ['已关闭'] },
      choiceChanges: [{ from: '已完成', to: '已关闭' }] },
    { type: 'record:remove', tableId: 'catalog', recordId: 'same_record' },
    { type: 'view:remove', tableId: 'catalog', viewId: 'external_view' },
    { type: 'table:remove', tableId: 'catalog' },
  ]);
  const table = changed.tables[0];
  assert.deepEqual(table.fields[1].recordLinkSettings.filter, filter);
  assert.equal(table.fields[2].recordLinkSettings.viewId, 'external_view');
  assert.deepEqual(table.fields[1].defaultValue, ['same_record']);
  assert.deepEqual(table.records[0].values.related, ['same_record']);
});

test('duplicating a table preserves a relation to an external table with the same ID', () => {
  const settings = { ...source, tableId: 'tasks' };
  const input = fixture(settings);
  input.tables[0].fields[1].defaultValue = ['task'];
  input.tables[0].records[0].values.related = ['task'];

  const doc = apply(input, [{ type: 'table:duplicate', tableId: 'tasks' }]);
  const copy = doc.tables.find(table => table.id === doc.activeTableId);
  assert.notEqual(copy.records[0].id, 'task');
  assert.deepEqual(copy.fields[1].recordLinkSettings, settings);
  assert.deepEqual(copy.fields[1].defaultValue, ['task']);
  assert.deepEqual(copy.records[0].values.related, ['task']);
});

test('external automatic associations depend on their local key only', () => {
  const settings = { ...source, tableId: 'tasks', mode: 'automatic',
    rules: [{ currentFieldId: 'name', targetFieldId: 'result' }] };
  const input = fixture(settings);
  input.tables[0].fields.push({ id: 'result', title: '本地同 ID 的结果', type: 'formula', formula: 'CONCAT([related])' });
  const doc = normalizeSmartDocument(input);
  const order = smartDerivedFieldOrder(doc.tables, 'tasks');
  assert.deepEqual(order.map(({ field, refs }) => [field.id, refs]), [
    ['related', ['tasks/name']],
    ['result', ['tasks/related']],
  ]);
  assert.equal(doc.tables[0].records[0].values.related, null);
  settings.rules[0].currentFieldId = 'related';
  assert.throws(() => normalizeSmartDocument(input), /类型/);
  settings.rules[0].currentFieldId = 'missing';
  assert.throws(() => normalizeSmartDocument(input), /当前字段不存在/);
});

test('external filters and related lookups keep local dependency validation without binding to local target IDs', () => {
  const input = fixture({ ...source, filter: { mode: 'all', rules: [
    { targetFieldId: 'external_name', currentFieldId: 'name' },
  ] } });
  input.tables[0].fields.push({ id: 'lookup', title: '查找', type: 'lookup', lookupSettings: {
    source: 'relation', linkFieldId: 'related', targetFieldId: 'remote_value', aggregation: 'Origin',
    rules: [{ targetFieldId: 'remote_rule', currentFieldId: 'name' }],
  } });
  const doc = normalizeSmartDocument(input);
  const [node] = smartDerivedFieldOrder(doc.tables, 'tasks');
  assert.equal(node.target, undefined);
  assert.equal(node.link, doc.tables[0].fields[1]);
  assert.deepEqual(node.refs, ['tasks/related', 'tasks/name']);
  input.tables[0].fields[2].lookupSettings.rules[0].currentFieldId = 'missing';
  assert.throws(() => normalizeSmartDocument(input), /当前字段不存在/);
  input.tables[0].fields[1].recordLinkSettings.filter.rules[0].currentFieldId = 'missing';
  assert.throws(() => normalizeSmartDocument(input), /关联条件的当前字段不存在/);
});

test('external filter literals enforce the operator’s operand type when the source is absent', () => {
  for (const [operator, value] of [['contains', 1], ['gt', '1']]) {
    const input = fixture({ ...source, filter: { mode: 'all', rules: [{ targetFieldId: 'status', operator, value }] } });
    assert.throws(() => normalizeSmartDocument(input), /关联条件/);
  }
});

test('external relations reject reciprocal pairs and populated fields cannot be retargeted to a different file', () => {
  assert.throws(() => normalizeSmartDocument(fixture({ ...source, reciprocalFieldId: 'reverse' })), /双向关联/);
  assert.throws(() => normalizeSmartDocument(fixture({ ...source, sourceResourceId: 'unsafe/id' })), /sourceResourceId/);
  assert.throws(() => apply(fixture(), [{ type: 'field:add', tableId: 'tasks',
    field: { ...relation(source), id: 'new_relation' }, bidirectional: true,
  }]), /双向关联/);

  const input = fixture();
  input.tables[0].records[0].values.related = ['same_record'];
  for (const settings of [{ ...source, sourceResourceId: 'another_file' }, { tableId: 'catalog', multiple: true }]) {
    assert.throws(() => apply(input, [{ type: 'field:update', tableId: 'tasks', fieldId: 'related',
      patch: { recordLinkSettings: settings },
    }]), /清空已有的关联记录/);
  }
});

test('WPS link settings normalize a stable source ID and preserve selected records on copy and reload', () => {
  const input = fixture(wpsSettings);
  input.tables[0].fields[1].defaultValue = ['unavailable_remote'];
  input.tables[0].records[0].values.related = ['same_record'];
  const normalized = normalizeSmartDocument(input);
  const settings = { ...wpsSettings, sourceResourceId: wpsId(wpsSource) };
  assert.match(settings.sourceResourceId, /^wps_[a-f0-9]{60}$/u);
  assert.equal(smartWpsRelationSourceId({ fileId: wpsSource.fileId, driveId: wpsSource.driveId }), settings.sourceResourceId);
  assert.deepEqual(normalized.tables[0].fields[1].recordLinkSettings, settings);
  assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(normalized))), normalized);
  const duplicated = apply(normalized, [{ type: 'table:duplicate', tableId: 'tasks' }]);
  const copy = duplicated.tables.find(table => table.id === duplicated.activeTableId);
  assert.deepEqual(copy.fields[1].recordLinkSettings, settings);
  assert.deepEqual(copy.fields[1].defaultValue, ['unavailable_remote']);
  assert.deepEqual(copy.records[0].values.related, ['same_record']);
  const ordinary = normalizeSmartDocument(fixture({ ...source, sourceResourceId: settings.sourceResourceId }));
  assert.deepEqual(ordinary.tables[0].fields[1].recordLinkSettings, { ...source, sourceResourceId: settings.sourceResourceId });
});

test('WPS link descriptors reject forged IDs, storage fields, and bidirectional sources', () => {
  const withAccessor = { fileId: 'file', get driveId() { assert.fail('the WPS descriptor should not invoke accessors'); } };
  assert.throws(() => normalizeSmartWpsRelationSource(withAccessor), /云文件/u);
  assert.throws(() => normalizeSmartWpsRelationSource({ ...wpsSource, [Symbol('private')]: true }), /云文件/u);
  for (const invalid of [
    null, [], { driveId: '0', fileId: 'file' }, { driveId: 'drive', fileId: '0' },
    { driveId: 'drive/path', fileId: 'file' }, { driveId: 'drive', fileId: '%2Ffile' },
    { driveId: 'a'.repeat(129), fileId: 'file' }, { driveId: 'drive', fileId: 'file\n' },
    { ...wpsSource, records: [{ id: 'cached' }] }, { ...wpsSource, accessToken: 'synthetic' },
  ]) {
    assert.throws(() => normalizeSmartDocument(fixture({ ...wpsSettings, wpsSource: invalid })), /云文件|WPS/u);
  }
  assert.throws(() => normalizeSmartDocument(fixture({ ...wpsSettings, sourceResourceId: source.sourceResourceId })), /sourceResourceId/u);
  assert.throws(() => normalizeSmartDocument(fixture({ ...wpsSettings, reciprocalFieldId: 'reverse' })), /双向关联/u);
  assert.throws(() => apply(fixture(), [{ type: 'field:add', tableId: 'tasks',
    field: { ...relation(wpsSettings), id: 'new_wps' }, bidirectional: true,
  }]), /双向关联/u);
  const input = fixture(wpsSettings);
  input.tables[0].records[0].values.related = ['same_record'];
  assert.throws(() => apply(input, [{ type: 'field:update', tableId: 'tasks', fieldId: 'related',
    patch: { recordLinkSettings: { ...source, sourceResourceId: wpsId(wpsSource) } },
  }]), /清空已有的关联记录/u);
  input.tables[0].fields[1].recordLinkSettings = { ...source, sourceResourceId: wpsId(wpsSource) };
  assert.throws(() => apply(input, [{ type: 'field:update', tableId: 'tasks', fieldId: 'related',
    patch: { recordLinkSettings: wpsSettings },
  }]), /清空已有的关联记录/u);
  const aliases = [{ driveId:'a_b', fileId:'c' }, { driveId:'a', fileId:'b_c' }]
    .map(wpsSource => normalizeSmartDocument(fixture({ ...wpsSettings, wpsSource })).tables[0].fields[1].recordLinkSettings.sourceResourceId);
  assert.equal(new Set(aliases).size, 2);
});

test('WPS link projection and lookup never resolve a coexisting local source with the same ID', () => {
  const input = fixture(wpsSettings);
  input.tables[0].records[0].values.related = ['same_record'];
  input.tables[0].fields.push({ id:'auto', title:'自动关联', type:'recordLink', recordLinkSettings:{
    ...wpsSettings, mode:'automatic', rules:[{ currentFieldId:'name', targetFieldId:'match' }],
  } });
  for (const [id, linkFieldId] of [['manual_value','related'],['auto_value','auto']]) {
    input.tables[0].fields.push({ id, title:id, type:'lookup',
      lookupSettings:{ source:'relation', linkFieldId, targetFieldId:'name', aggregation:'Origin' } });
  }
  const owner = normalizeSmartDocument(input);
  const link = owner.tables[0].fields[1];
  const resourceId = wpsId(wpsSource);
  const local = normalizeSmartDocument(fixture());
  const remoteInput = fixture();
  remoteInput.tables[1].fields.push(text('match'));
  Object.assign(remoteInput.tables[1].records[0].values, { name:'远程标题', match:'甲' });
  const remote = normalizeSmartDocument(remoteInput);
  const resolveLocal = id => id === resourceId ? local : null;
  setSmartRelationSources(owner, resolveLocal);
  assert.equal(resolveSmartRelationTarget(owner, link, 'tasks'), null);
  const ordinary = relation({ ...source, sourceResourceId: resourceId });
  setSmartRelationSources(owner, resolveLocal, (id, descriptor) => {
    assert.equal(id, resourceId);
    assert.deepEqual(descriptor, wpsSource);
    return remote;
  });
  const copied = copySmartRelationSources(owner, structuredClone(owner));
  const target = resolveSmartRelationTarget(copied, link, 'tasks');
  assert.strictEqual(target.document, remote);
  assert.deepEqual(target.wpsSource, wpsSource);
  assert.strictEqual(resolveSmartRelationTarget(remote, ordinary, 'tasks').document, local);
  assert.strictEqual(resolveSmartRelationTarget(local, link, 'tasks').document, remote);
  const [row] = projectSmartTable(copied, { tableId:'tasks' }).records;
  assert.deepEqual(row.values.auto, ['same_record']);
  assert.deepEqual(row.values.manual_value, ['远程标题']);
  assert.deepEqual(row.values.auto_value, ['远程标题']);
  assert.doesNotMatch(JSON.stringify(copied), /远程标题/u);
});

test('an automatic WPS source view never falls back to a local file or all rows when access or view is lost', () => {
  const ownerInput = fixture({ ...wpsSettings, viewId: 'external_view', mode: 'automatic',
    rules: [{ currentFieldId: 'name', targetFieldId: 'name' }],
  });
  const owner = normalizeSmartDocument(ownerInput);
  const remoteInput = fixture();
  const catalog = remoteInput.tables[1];
  catalog.records = [
    { id: 'remote_visible', values: { name: '甲', status: '已完成' } },
    { id: 'remote_filtered', values: { name: '甲' } },
  ];
  catalog.views[1].options.filters = [{ fieldId: 'status', operator: 'notEmpty' }];
  const remote = normalizeSmartDocument(remoteInput);
  const local = normalizeSmartDocument(remoteInput);
  let resolved = remote;
  setSmartRelationSources(owner, () => local, () => resolved);
  const projected = () => projectSmartTable(owner, { tableId: 'tasks' }).records[0].values.related;
  assert.deepEqual(projected(), ['remote_visible']);
  resolved = apply(remote, [{ type: 'view:remove', tableId: 'catalog', viewId: 'external_view' }]);
  assert.equal(projected(), null);
  resolved = null;
  assert.equal(projected(), null);
});
