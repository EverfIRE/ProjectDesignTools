import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeSmartDocument } from '../public/core/smart-document.js';
import { projectSmartLinkedRecords, projectSmartRecordLinkFilter, projectSmartTable } from '../public/core/smart-document-query.js';
import { setSmartRelationSources } from '../public/core/smart-document-relation-sources.js';
import { renderSmartBody } from '../public/smart-document-render.js';

const id = 'shared_table', fieldId = 'linked', resourceId = 'catalog_resource';
const view = (viewId = 'grid', options = {}) => ({ id: viewId, title: viewId, type: 'grid', options });
const field = (fieldId, type = 'text', settings = {}) => ({ id: fieldId, title: fieldId, type, ...settings });
const row = (rowId, values) => ({ id: rowId, values });
const input = (fields, records, views = [view()]) => ({
  version: 1, activeTableId: id, tables: [{ id, title: '查询数据', fields, records, views }],
});

function setup(settings = {}, overrides = {}) {
  const source = normalizeSmartDocument(input(
    [field('title'), field('key', 'number'), field('derived', 'formula', { formula: '[key] * 2' })],
    [row('same', { title: '外部名称', key: 2 }), row('other', { title: '第二个外部记录', key: 1 }), row('nameless', { title: '', key: 4 })],
    [view(), view('derived_view', { titleFieldId: 'derived' })],
  ));
  const owner = normalizeSmartDocument(input(
    [field('title'), field('key', 'number'), field(fieldId, 'recordLink', { recordLinkSettings: {
      sourceResourceId: resourceId, tableId: id, multiple: true, ...settings,
    } }), ...(overrides.fields ?? [])],
    [row('same', { title: '本表同 ID 记录', key: 4, ...(settings.mode === 'automatic' ? {} : { linked: overrides.ids ?? ['same'] }) })],
  ));
  setSmartRelationSources(owner, key => key === resourceId ? source : null);
  return { owner, source, relation: owner.tables[0].fields.find(field => field.id === fieldId) };
}

test('external chips use authorized primary names and keep their configured view and resource routing', () => {
  const { owner, source } = setup({ viewId: 'derived_view' }, { ids: ['same', 'other'] });
  const linked = projectSmartLinkedRecords(owner, { tableId: id, recordId: 'same', fieldId });
  assert.equal(linked.targetDocument, source);
  assert.equal(linked.resourceId, resourceId);
  assert.deepEqual(linked.records.map(record => [record.values.title, record.values.derived]), [['外部名称', 4], ['第二个外部记录', 2]]);
  const { html } = renderSmartBody(owner, { preview: true });
  assert.match(html, /data-record-view-id="derived_view"[^>]+data-record-resource-id="catalog_resource"[^>]+data-record-id="same">外部名称<\/button>/);
  assert.match(html, /data-record-resource-id="catalog_resource"[^>]+data-record-id="other">第二个外部记录<\/button>/);
  assert.doesNotMatch(JSON.stringify(owner), /外部名称|第二个外部记录/);
});

test('external auto match evaluates external formulas without conflating identical local table IDs', () => {
  const { owner } = setup({ mode: 'automatic', rules: [{ targetFieldId: 'derived', currentFieldId: 'key' }] });
  const grid = projectSmartTable(owner);
  assert.deepEqual(grid.records[0].values.linked, ['same']);
  assert.equal(owner.tables[0].records[0].values.linked, null);
  assert.match(renderSmartBody(owner, { editable: true }).html, /data-record-resource-id="catalog_resource"[^>]+data-record-id="same">外部名称<\/button>/);
});

test('external auto match selects fixed source values, including blanks, and recomputes after a source refresh', () => {
  const rule = { targetFieldId:'title', operator:'in', value:['第二个外部记录', ''] };
  const { owner, source } = setup({ mode:'automatic', rules:[rule] });
  assert.deepEqual(projectSmartTable(owner).records[0].values.linked, ['other', 'nameless']);
  assert.deepEqual(owner.tables[0].fields.find(item => item.id === fieldId).recordLinkSettings.rules, [rule]);

  const refreshed = structuredClone(source);
  refreshed.tables[0].records[1].values.title = '来源改名';
  setSmartRelationSources(owner, key => key === resourceId ? normalizeSmartDocument(refreshed) : null);
  assert.deepEqual(projectSmartTable(owner).records[0].values.linked, ['nameless']);
  setSmartRelationSources(owner, () => null);
  assert.equal(projectSmartTable(owner).records[0].values.linked, null);
  assert.equal(owner.tables[0].records[0].values.linked, null);
});

test('external auto match combines specified source values with a current text condition', () => {
  for (const [operator, query, expected] of [
    ['contains', '外部', ['same', 'other']],
    ['notContains', '名称', ['other']],
    ['startsWith', '第二', ['other']],
    ['endsWith', '名称', ['same']],
    ['empty', undefined, ['nameless']],
    ['notEmpty', undefined, ['same', 'other']],
  ]) {
    const rules = [{ targetFieldId:'title', operator:'in', value:['外部名称','第二个外部记录',''] },
      { targetFieldId:'title', operator, ...(query === undefined ? {} : { currentFieldId:'title' }) }];
    const { owner } = setup({ mode:'automatic', rules });
    const [record] = owner.tables[0].records;
    record.values.title = query ?? '本表名称';
    assert.deepEqual(projectSmartTable(owner).records[0].values.linked, expected, operator);
  }
});

test('manual filter resolves owner and external candidate computations from their own documents', () => {
  const { owner, source, relation } = setup({ filter: { mode: 'all', rules: [{ targetFieldId: 'derived', currentFieldId: 'key', operator: 'eq' }] } });
  const { records, matchingIds, targetDocument } = projectSmartRecordLinkFilter(owner, id, relation, { recordId: 'same' });
  assert.equal(targetDocument, source);
  assert.deepEqual([...matchingIds], ['same']);
  assert.deepEqual(records.map(record => record.values.derived), [4, 2, 8]);
  const draft = projectSmartRecordLinkFilter(owner, id, relation, { draftValues: { title: '草稿', key: 2 } });
  assert.deepEqual([...draft.matchingIds], ['other']);
});

test('inaccessible or deleted external records keep stored references and display no raw IDs in the reader', () => {
  const { owner } = setup({}, { ids: ['same', 'deleted_external_record', 'nameless'] });
  const request = { tableId: id, recordId: 'same', fieldId };
  const live = renderSmartBody(owner, { preview: true }).html;
  assert.match(live, /关联记录不可用/);
  assert.doesNotMatch(live, /deleted_external_record/);
  assert.match(live, /未命名记录/);
  assert.doesNotMatch(live, />nameless</);
  setSmartRelationSources(owner, () => null);
  assert.equal(projectSmartLinkedRecords(owner, request), undefined);
  const offline = renderSmartBody(owner, { preview: true }).html;
  assert.doesNotMatch(offline, /href=|data-record-resource-id|deleted_external_record|外部名称|未命名记录/);
  assert.match(offline, /关联记录不可用/);
  assert.deepEqual(owner.tables[0].records[0].values.linked, ['same', 'deleted_external_record', 'nameless']);
});

test('search and group headings use the same primary names as a scoped cross-file link', () => {
  const { owner } = setup({ viewId:'derived_view' }, { ids: ['same', 'deleted_external_record'] });
  assert.equal(projectSmartTable(owner, { search: '外部名称' }).filteredCount, 1);
  assert.equal(projectSmartTable(owner, { search: 'deleted_external_record' }).filteredCount, 0);
  const projection = projectSmartTable(owner, { options: { groups: [{ fieldId, direction: 'asc' }] } });
  assert.equal(projection.groups[0].label, '外部名称、关联记录不可用');
  assert.doesNotMatch(renderSmartBody(owner, { preview: true, options: { groups: [{ fieldId, direction: 'asc' }] } }).html, /deleted_external_record/);
});

test('a local scoped association can be searched and grouped by the visible source name', () => {
  const { owner, source, relation } = setup();
  source.tables[0].id = 'local_catalog';
  owner.tables.push(source.tables[0]);
  relation.recordLinkSettings = { tableId:'local_catalog', viewId:'derived_view', multiple:true };
  assert.equal(projectSmartTable(owner, { search:'外部名称' }).filteredCount, 1);
  const projection = projectSmartTable(owner, { options:{ groups:[{ fieldId, direction:'asc' }] } });
  assert.equal(projection.groups[0].label, '外部名称');
});

test('a gallery title backed by a cross-file association shows its display labels', () => {
  const { owner } = setup({}, { ids: ['same', 'deleted_external_record'] });
  owner.tables[0].views.push({ id: 'cards', title: '画册', type: 'gallery', options: { titleFieldId: fieldId } });
  const { html } = renderSmartBody(owner, { viewId: 'cards', preview: true });
  assert.match(html, /class="sd-card-title"[^>]+>外部名称、关联记录不可用<\/button>/);
  assert.doesNotMatch(html, /deleted_external_record/);
});

test('lookup and text replacement resolve external sources and tolerate deleted linked rows', () => {
  const { owner } = setup({ viewId:'derived_view' }, { ids: ['same', 'gone', 'other'], fields: [
    field('lookup', 'lookup', { lookupSettings: { source: 'relation', linkFieldId: fieldId, targetFieldId: 'derived', aggregation: 'Sum' } }),
    field('replace', 'textReplace', { transformSettings: { sourceFieldId: fieldId, searchText: '外部', replacementText: '目录' } }),
  ] });
  const { records } = projectSmartTable(owner);
  assert.equal(records[0].values.lookup, 6);
  assert.equal(records[0].values.replace, '目录名称、关联记录不可用、第二个目录记录');
});

test('an automatic match reports a cycle in its external formula key', () => {
  const auto = sourceResourceId => ({ sourceResourceId, tableId: id, multiple: true, mode: 'automatic',
    rules: [{ targetFieldId: 'derived', currentFieldId: 'key' }] });
  const create = (resource, id) => normalizeSmartDocument(input([
    field('key', 'number'),
    field('match', 'recordLink', { recordLinkSettings: auto(resource) }),
    field('derived', 'formula', { formula: 'IF(COUNTA([match]) > 0, 1, [key])' }),
  ], [row(id, { key: 4 })]));
  const owner = create('outbound', 'owner'), source = create('return', 'source');
  setSmartRelationSources(owner, key => key === 'outbound' ? source : key === 'return' ? owner : null);
  const [record] = projectSmartTable(owner).records;
  assert.equal(record.values.match, null);
  assert.equal(record.values.derived, null);
  for (const fieldId of ['match', 'derived']) assert.match(record.issues.find(issue => issue.fieldId === fieldId)?.message ?? '', /循环引用/);
  assert.equal(owner.tables[0].records[0].values.match, null);
});

function reciprocalLookups(targetFieldId) {
  function create(resource, recordId, targetId, label) {
    return normalizeSmartDocument(input([
      field('title'), field('link', 'recordLink', { recordLinkSettings: { sourceResourceId: resource, tableId: id, multiple: false } }),
      field('lookup', 'lookup', { lookupSettings: { source: 'relation', linkFieldId: 'link', targetFieldId, aggregation: 'ToString' } }),
      field('derived', 'formula', { formula: 'CONCAT([title], ":", [lookup])' }),
      field('independent', 'formula', { formula: 'CONCAT([title], "!")' }),
    ], [row(recordId, { title: label, link: [targetId] })]));
  }
  const a = create('resource_b', 'a', 'b', 'A'), b = create('resource_a', 'b', 'a', 'B');
  const resolve = key => key === 'resource_a' ? a : key === 'resource_b' ? b : null;
  return [setSmartRelationSources(a, resolve), setSmartRelationSources(b, resolve)];
}

test('a cross-file lookup/formula dependency cycle is reported from either file while unrelated formulas remain available', () => {
  const scopes = reciprocalLookups('derived');
  for (const [index, scope] of scopes.entries()) {
    const [record] = projectSmartTable(scope).records;
    assert.equal(record.values.lookup, null);
    assert.equal(record.values.derived, null);
    assert.equal(record.values.independent, index === 0 ? 'A!' : 'B!');
    assert.deepEqual(record.issues.map(({ fieldId, code }) => [fieldId, code]), [['lookup', 'lookup'], ['derived', 'formula']]);
    assert.ok(record.issues.every(issue => /循环引用/.test(issue.message)));
    assert.match(renderSmartBody(scope, { editable: true }).html, /跨文件关联存在循环引用/);
  }
});

test('reciprocal references to independent fields are not calculation cycles', () => {
  const scopes = reciprocalLookups('title');
  for (const [index, scope] of scopes.entries()) {
    const [record] = projectSmartTable(scope).records;
    assert.equal(record.values.lookup, index === 0 ? 'B' : 'A');
    assert.equal(record.values.derived, index === 0 ? 'A:B' : 'B:A');
    assert.deepEqual(record.issues, []);
  }
});

test('related lookup conditions do not treat a cyclic target value as an ordinary nonmatch', () => {
  const make = (resource, ownId, otherId, label) => normalizeSmartDocument(input([
    field('title'), field('link', 'recordLink', { recordLinkSettings: { tableId: id, sourceResourceId: resource, multiple: false } }),
    field('lookup', 'lookup', { lookupSettings: { source: 'relation', linkFieldId: 'link', targetFieldId: 'title', aggregation: 'Counta',
      rules: [{ targetFieldId: 'derived', value: 1 }] } }),
    field('derived', 'formula', { formula: 'IF([lookup] > 0, 0, 1)' }),
  ], [row(ownId, { title: label, link: [otherId] })]));
  const a = make('resource_b', 'a', 'b', 'A'), b = make('resource_a', 'b', 'a', 'B');
  setSmartRelationSources(a, key => key === 'resource_a' ? a : b);
  const [record] = projectSmartTable(a).records;
  assert.equal(record.values.lookup, null);
  assert.equal(record.values.derived, null);
  assert.ok(record.issues.some(issue => issue.fieldId === 'lookup' && /循环引用/.test(issue.message)));
});
