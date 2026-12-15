import test from 'node:test';
import assert from 'node:assert/strict';
import { convertWpsDbsheetSnapshot as convert } from '../public/core/wps-dbsheet-import.js';
import { formatSmartValue, projectSmartTable } from '../public/core/smart-document-query.js';
import { applySmartDocumentOperations, normalizeSmartDocument } from '../public/core/smart-document.js';

const view = (id, records_count) => ({ id, name: id, type: 'Grid', records_count });
const field = (id, type = 'MultiLineText', data) => ({ id, name: id, type, ...(data ? { data } : {}) });
const row = (id, values) => ({ id, fields: JSON.stringify(values) });

function snapshot(link = { link_sheet: 12, link_view: 'target/view', is_auto: false, multiple_links: true }) {
  return {
    format: 'wenshu-wps-dbsheet-snapshot', version: 1, name: '关联迁移',
    schema: { sheets: [
      { id: 7, name: '主表', sheet_type: 'xlEtDataBaseSheet', records_count: 2, views: [view('grid', 2)],
        fields: [field('code'), field('rel', 'Link', link)] },
      { id: 12, name: '来源', sheet_type: 'xlEtDataBaseSheet', records_count: 3, views: [view('target/view', 3)],
        fields: [field('source/code'), field('label')] },
    ] },
    recordsBySheet: {
      7: [row('r1', { code: 'A', rel: ['target/2', 'first'] }), row('r2', { code: 'missing', rel: [] })],
      12: [row('first', { 'source/code': 'A', label: '甲' }), row('target/2', { 'source/code': 'A', label: '乙' }), row('next', { 'source/code': 'B', label: '丙' })],
    },
  };
}

const automaticConfig = () => ({ link_sheet: 12, is_auto: true, multiple_links: true,
  filter: { mode: 'And', conditions: [{ current_sheet_field_id: 'code', link_sheet_field_id: 'source/code' }] },
});

test('V7 manual Link remaps target table, view and ordered record IDs', () => {
  const doc = convert(snapshot());
  const [orders, source] = doc.tables;
  assert.deepEqual(orders.fields[1].recordLinkSettings, { tableId: source.id, viewId: source.views[0].id, multiple: true });
  assert.deepEqual(orders.records.map(record => record.values.rel), [[source.records[1].id, source.records[0].id], null]);
});

function reciprocalSnapshot() {
  const input = snapshot({ link_sheet: 12, link_view: 'target/view', is_auto: false, multiple_links: true, link_field: 'paired/link' });
  input.schema.sheets[1].fields.push(field('paired/link', 'Link', {
    link_sheet: 7, link_view: 'grid', is_auto: false, multiple_links: true, link_field: 'rel',
  }));
  input.recordsBySheet[7][1] = row('r2', { code: 'A', rel: ['first'] });
  input.recordsBySheet[12] = [
    row('first', { 'source/code': 'A', label: '甲', 'paired/link': ['r2', 'r1'] }),
    row('target/2', { 'source/code': 'A', label: '乙', 'paired/link': ['r1'] }),
    row('next', { 'source/code': 'B', label: '丙' }),
  ];
  return input;
}

test('V7 mutually declared manual links keep field IDs, each view and both original record orders', () => {
  const document = convert(reciprocalSnapshot());
  const [orders, source] = document.tables;
  const [forward, reverse] = [orders.fields[1], source.fields.at(-1)];
  assert.deepEqual(forward.recordLinkSettings, { tableId: source.id, viewId: source.views[0].id, multiple: true, reciprocalFieldId: reverse.id });
  assert.deepEqual(reverse.recordLinkSettings, { tableId: orders.id, viewId: orders.views[0].id, multiple: true, reciprocalFieldId: forward.id });
  assert.deepEqual(orders.records[0].values[forward.id], [source.records[1].id, source.records[0].id]);
  assert.deepEqual(source.records[0].values[reverse.id], ['r2', 'r1']);
  const edited = applySmartDocumentOperations(document, [{
    type: 'record:update', tableId: source.id, recordId: 'next', values: { [reverse.id]: ['r2'] },
  }, {
    type: 'record:update', tableId: orders.id, recordId: 'r1', values: { [forward.id]: [source.records[1].id] },
  }]);
  assert.deepEqual(edited.tables[0].records[1].values[forward.id], ['first', 'next']);
  assert.deepEqual(edited.tables[1].records[0].values[reverse.id], ['r2']);
});

test('V7 explicit reciprocal declarations also survive empty tables and matching single-link limits', () => {
  const input = reciprocalSnapshot();
  for (const sheet of input.schema.sheets) {
    sheet.records_count = sheet.views[0].records_count = 0;
    sheet.fields.at(-1).data.multiple_links = false;
    input.recordsBySheet[sheet.id] = [];
  }
  const [orders, source] = convert(input).tables;
  assert.equal(orders.fields.at(-1).recordLinkSettings.multiple, false);
  assert.equal(orders.fields.at(-1).recordLinkSettings.reciprocalFieldId, source.fields.at(-1).id);
  assert.equal(source.fields.at(-1).recordLinkSettings.reciprocalFieldId, orders.fields.at(-1).id);
});

test('V7 links reject nonreciprocal definitions, limits or record edges instead of changing the source', () => {
  for (const patch of [
    { link_field: '' }, { link_field: 'code' }, { link_sheet: 12 }, { is_auto: true }, { multiple_links: false },
  ]) {
    const input = reciprocalSnapshot();
    Object.assign(input.schema.sheets[1].fields.at(-1).data, patch);
    assert.throws(() => convert(input), /link_field|双向关联/u);
  }
  const input = reciprocalSnapshot();
  input.recordsBySheet[12][0] = row('first', { 'source/code': 'A', label: '甲', 'paired/link': ['r2'] });
  assert.throws(() => convert(input), /双向关联记录.*缺少匹配/u);
  const reordered = reciprocalSnapshot();
  reordered.schema.sheets[1].primary_field_id = 'label';
  assert.throws(() => convert(reordered), /双向关联.*主字段.*记录标题/u);
});

test('V7 automatic Link maps the documented And equality and verifies the ID arrays', () => {
  const input = snapshot(automaticConfig());
  input.recordsBySheet[7][0] = row('r1', { code: 'A', rel: ['first', 'target/2'] });
  const doc = convert(input);
  const [orders, source] = doc.tables;
  assert.deepEqual(orders.fields[1].recordLinkSettings, {
    tableId: source.id, mode: 'automatic', multiple: true, rules: [{ currentFieldId: 'code', targetFieldId: source.fields[0].id }],
  });
  assert.equal(orders.records[0].values.rel, null);
  assert.deepEqual(projectSmartTable(doc, { tableId: orders.id }).records[0].values.rel, [source.records[0].id, source.records[1].id]);
  for (const rel of [['target/2', 'first'], ['first'], null]) {
    input.recordsBySheet[7][0] = row('r1', { code: 'A', rel });
    assert.throws(() => convert(input), /记录 r1.*rel.*结果/);
  }
  input.recordsBySheet[7][0] = row('r1', { code: 'A' });
  assert.throws(() => convert(input), /记录 r1.*rel.*结果/);
});

test('V7 automatic Link retains a text to number rule and verifies its matched IDs', () => {
  const input = snapshot(automaticConfig());
  input.schema.sheets[0].fields[0].type = 'SingleLineText';
  input.schema.sheets[1].fields[0].type = 'Number';
  input.recordsBySheet[7][0] = row('r1', { code:'007e0', rel:['first', 'target/2'] });
  input.recordsBySheet[7][1] = row('r2', { code:'7x', rel:[] });
  input.recordsBySheet[12] = [
    row('first', { 'source/code':7, label:'甲' }),
    row('target/2', { 'source/code':7, label:'乙' }),
    row('next', { 'source/code':8, label:'丙' }),
  ];
  const doc = convert(input);
  const [orders, source] = doc.tables;
  assert.equal(orders.records[0].values.code, '007e0');
  assert.equal(source.records[0].values[source.fields[0].id], 7);
  assert.deepEqual(projectSmartTable(doc, { tableId:orders.id }).records.map(record => record.values.rel),
    [[source.records[0].id, source.records[1].id], null]);
});

test('V7 automatic Link verification can compare derived results beyond the manual value limit', () => {
  const input = snapshot(automaticConfig());
  const target = input.schema.sheets[1];
  const ids = Array.from({ length: 101 }, (_, index) => `item_${index}`);
  input.recordsBySheet[12] = ids.map(id => row(id, { 'source/code': 'A', label: id }));
  target.records_count = ids.length;
  target.views[0].records_count = ids.length;
  input.recordsBySheet[7][0] = row('r1', { code: 'A', rel: ids });
  const doc = convert(input);
  assert.deepEqual(projectSmartTable(doc, { tableId: '7' }).records[0].values.rel, ids);
});

test('V7 automatic Link preserves a filtered and sorted view, and never widens it on deletion', () => {
  const input = snapshot({ ...automaticConfig(), link_view: 'target/view' });
  const target = input.schema.sheets[1];
  const restricted = target.views[0];
  restricted.records_count = 2;
  restricted.filter = { mode: 'And', conditions: [
    { field: 'label', criteria: { op: 'NotEqu', values: [{ type: 'Text', value: 'excluded' }] } },
  ] };
  restricted.sort = { auto_sort: true, conditions: [{ field: 'label', is_ascending: false }] };
  target.views.push(view('all', 3));
  input.recordsBySheet[12] = [
    row('first', { 'source/code': 'A', label: 'excluded' }),
    row('target/2', { 'source/code': 'A', label: 'a' }),
    row('next', { 'source/code': 'A', label: 'z' }),
  ];
  input.recordIdsByView = { 7: { grid: ['r1', 'r2'] }, 12: { 'target/view': ['next', 'target/2'], all: ['first', 'target/2', 'next'] } };
  input.recordsBySheet[7][0] = row('r1', { code: 'A', rel: ['next', 'target/2'] });
  const document = convert(input);
  const [orders, source] = document.tables;
  const viewId = source.views[0].id;
  assert.equal(orders.fields[1].recordLinkSettings.viewId, viewId);
  const projected = candidate => projectSmartTable(candidate, { tableId: orders.id }).records[0].values.rel;
  assert.deepEqual(projected(document), [source.records[2].id, source.records[1].id]);
  const deleted = applySmartDocumentOperations(document, [{ type: 'view:remove', tableId: source.id, viewId }]);
  assert.equal(deleted.tables[0].fields[1].recordLinkSettings.viewId, viewId);
  assert.equal(projected(deleted), null);
  input.recordsBySheet[7][0] = row('r1', { code: 'A', rel: ['first', 'target/2', 'next'] });
  assert.throws(() => convert(input), /记录 r1.*rel.*结果/);
});

test('V7 automatic Link reports a nonexistent source view and rejects its local dependency cycles', () => {
  assert.throws(() => convert(snapshot({ ...automaticConfig(), link_view: 'missing' })), /link_view.*来源视图不存在/);
  const input = snapshot(automaticConfig());
  input.recordsBySheet[7][0] = row('r1', { code: 'A', rel: ['first', 'target/2'] });
  const document = convert(input);
  const owner = document.tables[0];
  owner.views[0].options.filters = [{ fieldId: 'rel', operator: 'notEmpty' }];
  Object.assign(owner.fields[1].recordLinkSettings, {
    tableId: owner.id, viewId: owner.views[0].id, rules: [{ currentFieldId: 'code', targetFieldId: 'code' }],
  });
  assert.throws(() => normalizeSmartDocument(document), /循环/);
});

test('V7 links reject unknown targets, non-ID values and settings with unconfirmed parity', () => {
  const manual = snapshot();
  for (const rel of ['first', [{ id: 'first' }], ['missing'], ['first', 'first']]) {
    manual.recordsBySheet[7][0] = row('r1', { code: 'A', rel });
    assert.throws(() => convert(manual), /记录 r1.*rel/);
  }
  const unsupportedFilter = automaticConfig();
  unsupportedFilter.filter.mode = 'Or';
  assert.throws(() => convert(snapshot(unsupportedFilter)), /filter.*And/);
  unsupportedFilter.filter.mode = 'And';
  unsupportedFilter.filter.conditions[0].operator = 'Contains';
  assert.throws(() => convert(snapshot(unsupportedFilter)), /filter.*operator/);
  assert.throws(() => convert(snapshot({ ...automaticConfig(), link_field: 'reciprocal' })), /link_field/);
  const sdkOnly = snapshot();
  sdkOnly.schema.sheets[0].fields[1].type = 'OneWayLink';
  assert.throws(() => convert(sdkOnly), /OneWayLink/);
});

test('V7 relation Lookup preserves the documented source and checks the read-only array result', () => {
  const input = snapshot();
  input.schema.sheets[0].fields.push(field('lookup', 'Lookup', {
    link_field: 'rel', lookup_field: 'label', aggregation: 'ToString', base_type: 'MultiLineText',
  }));
  input.recordsBySheet[7][0] = row('r1', { code: 'A', rel: ['first'], lookup: ['甲'] });
  const doc = convert(input);
  const orders = doc.tables[0];
  assert.deepEqual(orders.fields[2].lookupSettings, { source: 'relation', linkFieldId: 'rel', targetFieldId: 'label', aggregation: 'ToString' });
  assert.equal(orders.records[0].values.lookup, null);
  assert.equal(projectSmartTable(doc, { tableId: orders.id }).records[0].values.lookup, '甲');

  const lookup = input.schema.sheets[0].fields[2].data;
  Object.assign(lookup, { aggregation: 'Origin', base_type: '1' });
  input.recordsBySheet[7][0] = row('r1', { code: 'A', rel: ['target/2', 'first'], lookup: ['乙', '甲'] });
  assert.equal(convert(input).tables[0].fields[2].lookupSettings.aggregation, 'Origin');
  input.recordsBySheet[7][0] = row('r1', { code: 'A', rel: ['target/2', 'first'], lookup: ['甲', '乙'] });
  assert.throws(() => convert(input), /记录 r1.*lookup.*结果/);
  lookup.lookup_sheet_id = 12;
  assert.throws(() => convert(input), /lookup_sheet_id/);
});

function snapshotWithRelationAggregates() {
  const input = snapshot();
  const [orders, source] = input.schema.sheets;
  source.fields.push(field('source/amount', 'Number'));
  for (const aggregation of ['Sum', 'Average', 'Min', 'Max']) {
    orders.fields.push(field(aggregation, 'Lookup', {
      base_type: '1', link_field: 'rel', lookup_field: 'source/amount', aggregation,
    }));
  }
  input.recordsBySheet[7] = [
    row('r1', { code: 'A', rel: ['target/2', 'first'], Sum: [15.25], Average: [7.625], Min: [5], Max: [10.25] }),
    row('r2', { code: 'missing', rel: [], Sum: [0], Average: [], Min: [], Max: [] }),
  ];
  input.recordsBySheet[12] = [
    row('first', { 'source/code': 'A', label: '甲', 'source/amount': 10.25 }),
    row('target/2', { 'source/code': 'A', label: '乙', 'source/amount': 5 }),
    row('next', { 'source/code': 'B', label: '丙', 'source/amount': 100 }),
  ];
  return input;
}

test('V7 linked numeric lookups round-trip and recompute from the linked records', () => {
  const document = normalizeSmartDocument(JSON.parse(JSON.stringify(convert(snapshotWithRelationAggregates()))));
  const [orders, source] = document.tables;
  const amount = source.fields.at(-1).id;
  const aggregates = orders.fields.slice(-4);
  for (const aggregate of aggregates) {
    assert.equal(aggregate.type, 'lookup');
    assert.deepEqual(aggregate.lookupSettings, {
      source: 'relation', linkFieldId: 'rel', targetFieldId: amount, aggregation: aggregate.id,
    });
    assert.deepEqual(orders.records.map(({ values }) => values[aggregate.id]), [null, null]);
  }

  const results = value => projectSmartTable(value, { tableId: orders.id }).records
    .map(({ values }) => aggregates.map(({ id }) => values[id]));
  assert.deepEqual(results(document), [[15.25, 7.625, 5, 10.25], [0, null, null, null]]);
  const edited = applySmartDocumentOperations(document, [
    { type: 'record:update', tableId: source.id, recordId: 'first', values: { [amount]: 2.5 } },
    { type: 'record:update', tableId: orders.id, recordId: 'r2', values: { rel: ['next'] } },
  ]);
  assert.deepEqual(results(edited), [[7.5, 3.75, 2.5, 5], [100, 100, 100, 100]]);
  const editedRow = projectSmartTable(edited).records[0];
  assert.deepEqual(aggregates.map(field => formatSmartValue(field, editedRow.values[field.id])), ['7.5', '3.75', '2.5', '5']);
});

test('V7 linked numeric lookups reject stale caches, invalid array shapes and text targets', () => {
  const input = snapshotWithRelationAggregates();
  const [first] = input.recordsBySheet[7];
  const values = JSON.parse(first.fields);
  for (const cached of [[15], 15.25, ['15.25'], [{ value: 15.25 }], [5, 10.25], null]) {
    input.recordsBySheet[7][0] = row('r1', { ...values, Sum: cached });
    assert.throws(() => convert(input), /记录 r1.*Sum.*(?:原始值|计算结果)/u);
  }

  input.recordsBySheet[7][0] = first;
  const sum = input.schema.sheets[0].fields.find(item => item.id === 'Sum');
  sum.data.lookup_field = 'label';
  assert.throws(() => convert(input), /Sum.*aggregation.*原始值/u);
});

function snapshotWithLinkedDistinctValues() {
  const input = snapshot();
  const [orders, source] = input.schema.sheets;
  source.fields.push(field('amount', 'Number'), field('checked', 'Checkbox'));
  source.records_count = source.views[0].records_count = 5;
  for (const [id, sourceField, aggregation] of [
    ['distinct', 'label', 'Unique'], ['count', 'label', 'Counta'], ['distinctCount', 'label', 'CountaUnique'],
    ['distinctAmounts', 'amount', 'Unique'], ['distinctFlags', 'checked', 'Unique'],
  ]) {
    orders.fields.push(field(id, 'Lookup', { base_type: '1', link_field: 'rel', lookup_field: sourceField, aggregation }));
  }
  input.recordsBySheet[7] = [
    row('r1', { code:'A', rel:['next', 'blank', 'target/2', 'first', 'missing'],
      distinct:['乙', '甲'], count:[3], distinctCount:[2], distinctAmounts:[0, 4], distinctFlags:[false, true] }),
    row('r2', { code:'B', rel:[], distinct:[], count:[0], distinctCount:[0], distinctAmounts:[], distinctFlags:[] }),
  ];
  input.recordsBySheet[12] = [
    row('first', { 'source/code':'A', label:'甲', amount:0, checked:false }),
    row('target/2', { 'source/code':'A', label:'甲', amount:4, checked:true }),
    row('next', { 'source/code':'B', label:'乙', amount:0, checked:false }),
    row('blank', { 'source/code':'B', label:'', amount:null }),
    row('missing', { 'source/code':'A', label:null, amount:4, checked:null }),
  ];
  return input;
}

test('V7 linked distinct values and counts preserve relation order, blank values and scalar types', () => {
  const document = normalizeSmartDocument(JSON.parse(JSON.stringify(convert(snapshotWithLinkedDistinctValues()))));
  const [orders, source] = document.tables;
  const references = orders.fields.slice(-5);
  assert.deepEqual(references.map(field => [field.lookupSettings.source, field.lookupSettings.aggregation]), [
    ['relation', 'Unique'], ['relation', 'Counta'], ['relation', 'CountaUnique'], ['relation', 'Unique'], ['relation', 'Unique'],
  ]);
  assert.ok(references.every(field => orders.records.every(record => record.values[field.id] === null)));
  const values = candidate => projectSmartTable(candidate).records.map(record => references.map(field => record.values[field.id]));
  assert.deepEqual(values(document), [[['乙', '甲'], 3, 2, [0, 4], [false, true]], [[], 0, 0, [], []]]);
  const edited = applySmartDocumentOperations(document, [
    { type:'record:update', tableId:source.id, recordId:'next', values:{ label:'甲' } },
    { type:'record:update', tableId:source.id, recordId:source.records[1].id, values:{ label:null } },
    { type:'record:update', tableId:orders.id, recordId:'r2', values:{ rel:['first'] } },
  ]);
  assert.deepEqual(values(edited), [[['甲'], 2, 1, [0, 4], [false, true]], [['甲'], 1, 1, [0], [false]]]);
  const result = projectSmartTable(edited).records[0];
  assert.deepEqual(references.slice(0, 3).map(field => formatSmartValue(field, result.values[field.id])), ['甲', '2', '1']);
});

test('V7 linked distinct values and counts reject incorrect order, duplicates and unsupported caches', () => {
  const input = snapshotWithLinkedDistinctValues();
  const [original, empty] = input.recordsBySheet[7];
  const values = JSON.parse(original.fields);
  for (const [id, cached] of [
    ['distinct', ['甲', '乙']], ['distinct', ['乙', '甲', '甲']], ['distinct', [{ text:'乙' }, '甲']],
    ['count', 3], ['count', ['3']], ['count', [3.5]], ['count', [-1]], ['count', [3, 4]], ['count', [2]],
    ['distinctCount', [3]], ['distinctAmounts', ['0', '4']], ['distinctFlags', [0, 1]],
  ]) {
    input.recordsBySheet[7][0] = row('r1', { ...values, [id]: cached });
    assert.throws(() => convert(input), new RegExp(`记录 r1.*${id}.*(?:原始值|计算结果)`, 'u'));
  }
  input.recordsBySheet[7][0] = original;
  input.recordsBySheet[7][1] = row('r2', { ...JSON.parse(empty.fields), distinctCount:null });
  assert.throws(() => convert(input), /记录 r2.*distinctCount.*原始值不同/u);
  input.recordsBySheet[7][1] = empty;
  const [orders, source] = input.schema.sheets;
  const lookup = orders.fields.find(item => item.id === 'distinct');
  lookup.data.base_type = 'MultiLineText';
  assert.throws(() => convert(input), /distinct.*aggregation.*原始值/u);
  source.fields.push(field('date', 'Date'));
  Object.assign(lookup.data, { base_type:'1', lookup_field:'date' });
  assert.throws(() => convert(input), /distinct.*aggregation.*原始值/u);
});

function snapshotWithDirectLookup() {
  const input = snapshot();
  const [orders, source] = input.schema.sheets;
  orders.fields.push(field('region'));
  source.fields.push(field('source/region'), field('source/amount', 'Number'));
  const sourceConfig = { lookup_sheet_id: 12, filter: { mode: 'And', conditions: [
    { current_sheet_field_id: 'code', link_sheet_field_id: 'source/code' },
    { current_sheet_field_id: 'region', link_sheet_field_id: 'source/region' },
  ] } };
  orders.fields.push(
    field('direct', 'Lookup', { ...sourceConfig, base_type: '3', lookup_field: 'label', aggregation: 'Origin' }),
    field('subtotal', 'Lookup', { ...sourceConfig, base_type: '2', lookup_field: 'source/amount', aggregation: 'Sum' }),
    field('total', 'Lookup', { lookup_sheet_id: 12, base_type: '2', lookup_field: 'source/amount', aggregation: 'Sum' }),
  );
  input.recordsBySheet[7] = [
    row('r1', { code: 'A', region: '东', direct: ['甲', '乙'], subtotal: [7], total: [18] }),
    row('r2', { code: 'A', region: '空', direct: [], subtotal: [0], total: [18] }),
  ];
  input.recordsBySheet[12] = [
    row('first', { 'source/code': 'A', label: '甲', 'source/region': '东', 'source/amount': 2 }),
    row('target/2', { 'source/code': 'A', label: '乙', 'source/region': '东', 'source/amount': 5 }),
    row('next', { 'source/code': 'A', label: '丙', 'source/region': '西', 'source/amount': 11 }),
  ];
  return input;
}

test('V7 direct lookup and statistic preserve typed And keys, read-only results and source edits', () => {
  const document = convert(snapshotWithDirectLookup());
  const [orders, source] = document.tables;
  const [direct, subtotal, total] = orders.fields.slice(-3);
  const [code, label, region, amount] = source.fields;
  const rules = [{ currentFieldId: 'code', targetFieldId: code.id }, { currentFieldId: 'region', targetFieldId: region.id }];
  assert.deepEqual([direct.type, direct.lookupSettings], ['lookup', {
    source: 'match', tableId: source.id, targetFieldId: label.id, aggregation: 'Origin', rules,
  }]);
  assert.deepEqual([subtotal.type, subtotal.lookupSettings], ['statistic', {
    source: 'match', tableId: source.id, targetFieldId: amount.id, aggregation: 'Sum', rules,
  }]);
  assert.deepEqual([total.type, total.lookupSettings], ['statistic', {
    source: 'match', tableId: source.id, targetFieldId: amount.id, aggregation: 'Sum', rules: [],
  }]);
  for (const { values } of orders.records) {
    assert.deepEqual([values.direct, values.subtotal, values.total], [null, null, null]);
  }
  const results = value => projectSmartTable(value, { tableId: orders.id }).records.map(({ values }) =>
    [values.direct, values.subtotal, values.total]);
  assert.deepEqual(results(document), [[['甲','乙'], 7, 18], [[], 0, 18]]);
  const edited = applySmartDocumentOperations(document, [{
    type: 'record:update', tableId: source.id, recordId: source.records[0].id,
    values: { [amount.id]: 3, [region.id]: '空' },
  }]);
  assert.deepEqual(results(edited), [[['乙'], 5, 19], [['甲'], 3, 19]]);
});

test('V7 direct results reject wrong order, array shape and numeric values before importing', () => {
  const input = snapshotWithDirectLookup();
  const [initial] = input.recordsBySheet[7];
  const values = JSON.parse(initial.fields);
  for (const [id, value] of [['direct', ['乙', '甲']], ['direct', [{ text: '甲' }, '乙']],
    ['subtotal', [8]], ['subtotal', 7], ['subtotal', [2, 5]], ['subtotal', ['7']], ['subtotal', null]]) {
    input.recordsBySheet[7][0] = row('r1', { ...values, [id]: value });
    assert.throws(() => convert(input), new RegExp(`记录 r1.*${id}.*(?:计算结果|原始|转换)`, 'u'));
  }
});

test('V7 direct aggregation validates typed singleton and array results, including empty matches', () => {
  const input = snapshotWithDirectLookup();
  const direct = input.schema.sheets[0].fields.find(item => item.id === 'direct');
  const [first, empty] = input.recordsBySheet[7].map(item => JSON.parse(item.fields));
  const duplicate = input.recordsBySheet[12][1];
  duplicate.fields = JSON.stringify({ ...JSON.parse(duplicate.fields), label: '甲' });
  for (const [aggregation, lookup_field, cells, actual] of [
    ['Unique', 'label', [['甲'], []], [['甲'], []]],
    ['ToString', 'label', [['甲,甲'], []], ['甲,甲', '']],
    ['Counta', 'label', [[2], [0]], [2, 0]],
    ['CountaUnique', 'label', [[1], [0]], [1, 0]],
    ['Average', 'source/amount', [[3.5], []], [3.5, null]],
    ['Max', 'source/amount', [[5], []], [5, null]],
    ['Min', 'source/amount', [[2], []], [2, null]],
  ]) {
    Object.assign(direct.data, { aggregation, lookup_field });
    input.recordsBySheet[7] = [row('r1', { ...first, direct: cells[0] }), row('r2', { ...empty, direct: cells[1] })];
    assert.deepEqual(projectSmartTable(convert(input)).records.map(record => record.values.direct), actual, aggregation);
  }
});

test('V7 direct lookups reject mixed sources and undocumented conditions or key encodings', () => {
  const input = snapshotWithDirectLookup();
  const [orders] = input.schema.sheets;
  const direct = orders.fields.find(item => item.id === 'direct');
  const documented = direct.data;
  for (const [data, expected] of [
    [{ ...documented, link_field: 'rel' }, /link_field.*lookup_sheet_id/u],
    [{ ...documented, lookup_sheet_id: '12' }, /lookup_sheet_id.*整数/u],
    [{ ...documented, filter: undefined }, /filter/u],
    [{ ...documented, filter: { ...documented.filter, mode: 'Or' } }, /filter.*And/u],
    [{ ...documented, filter: { mode: 'And', conditions: [{ link_sheet_field_id: 'source/code', value: 'A' }] } }, /filter.*value/u],
    [{ ...documented, filter: { mode: 'And', conditions: [{ current_sheet_field_id: 'code', link_sheet_field_id: 'source/amount' }] } }, /字段类型不兼容/u],
    [{ ...documented, aggregation: 'Sum' }, /aggregation.*原始值/u],
  ]) {
    direct.data = data;
    assert.throws(() => convert(input), expected);
  }
});
