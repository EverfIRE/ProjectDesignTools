import test from 'node:test';
import assert from 'node:assert/strict';
import { applySmartDocumentOperations as apply, normalizeSmartDocument } from '../public/core/smart-document.js';
import { formatSmartValue, projectSmartRecordDraft, projectSmartTable } from '../public/core/smart-document-query.js';

const field = (id, type = 'text', settings = {}) => ({ id, title: id, type, ...settings });
const row = (id, values) => ({ id, values });
const grid = () => [{ id: 'grid', title: '表格', type: 'grid' }];
const skuRule = { currentFieldId: 'sku', targetFieldId: 'sku' };
const regionRule = { currentFieldId: 'region', targetFieldId: 'region' };
const direct = (targetFieldId, aggregation = 'Origin', rules = [skuRule, regionRule]) => ({
  source: 'match', tableId: 'catalog', targetFieldId, rules, aggregation,
});
const relation = (targetFieldId, aggregation = 'Origin', rules) => ({
  source: 'relation', linkFieldId: 'linked', targetFieldId, aggregation,
  ...(rules ? { rules } : {}),
});
const lookup = (id, lookupSettings) => field(id, 'lookup', { lookupSettings });
const statistic = (id, lookupSettings) => field(id, 'statistic', { lookupSettings });
const project = (document, tableId = 'orders', options) => projectSmartTable(document, { tableId, options });

function fixture(...lookups) {
  return { version: 1, activeTableId: 'orders', tables: [
    { id: 'orders', title: '订单', fields: [field('sku', 'number'), field('region'), field('linked', 'recordLink', {
      recordLinkSettings: { tableId: 'catalog', multiple: true },
    }), ...lookups], records: [
      row('match', { sku: 0, region: '沪', linked: ['c', 'other', 'b', 'a'] }),
      row('none', { sku: 9, region: '沪' }), row('blank', { region: '沪' }),
    ], views: grid() },
    { id: 'catalog', title: '商品', fields: [field('sku', 'number'), field('region'), field('quantity', 'number'), field('isReady', 'checkbox')], records: [
      row('a', { sku: 0, region: '沪', quantity: 0, isReady: false }),
      row('b', { sku: 0, region: '沪', quantity: 2 }),
      row('c', { sku: 0, region: '沪', quantity: 2 }),
      row('d', { sku: 0, region: '沪', quantity: null }),
      row('other', { sku: 0, region: '浙', quantity: 8 }),
      row('empty', { sku: null, region: '沪', quantity: 12 }),
    ], views: grid() },
  ] };
}

test('original and unique Lookup results inherit the source display format with raw values intact', () => {
  const doc = fixture(
    lookup('quoted', direct('price')),
    lookup('quotedOnce', relation('price', 'Unique', [regionRule])),
    lookup('deliveryDays', direct('delivery', 'Unique')),
    lookup('percent', direct('rate')),
    lookup('sum', direct('price', 'Sum')),
    lookup('chained', { source: 'match', tableId: 'orders', targetFieldId: 'quoted', rules: [skuRule], aggregation: 'Origin' }),
  );
  const catalog = doc.tables[1];
  catalog.fields.push(field('price', 'currency', { currencyFormat: { code: 'USD', decimalPlaces: 3 } }),
    field('delivery', 'date', { dateFormat: { pattern: 'YYYY年M月D日', showWeekday: false, showTime: true } }),
    field('rate', 'percent', { percentPrecision: 2 }));
  Object.assign(catalog.records[0].values, { price: 1.23456, delivery: '2026-11-02T09:12:53', rate: 0.125 });
  Object.assign(catalog.records[1].values, { price: 2.5, delivery: '2026-11-02T09:12:53' });
  catalog.records[2].values.price = 2.5;
  const projection = project(doc), values = projection.records[0].values;
  const display = (projection, id) => formatSmartValue(projection.table.fields.find(field => field.id === id), projection.records[0].values[id]);
  assert.deepEqual(values.quoted, [1.23456, 2.5, 2.5]);
  assert.deepEqual(values.deliveryDays, ['2026-11-02T09:12:53']);
  assert.deepEqual(values.percent, [0.125]);
  assert.equal(display(projection, 'quoted'), '$1.235,$2.500,$2.500');
  assert.equal(display(projection, 'quotedOnce'), '$2.500,$1.235');
  assert.equal(display(projection, 'deliveryDays'), '2026年11月2日 09:12');
  assert.equal(display(projection, 'percent'), '12.50%');
  assert.equal(display(projection, 'sum'), String(1.23456 + 5));
  assert.equal(display(projection, 'chained'), '$1.235,$2.500,$2.500');
  assert.deepEqual(projectSmartTable(doc, { search: '$1.235' }).records.map(record => record.id), ['match']);
  assert.deepEqual(projectSmartTable(doc, { search: '1.23456' }).records.map(record => record.id), ['match']);
  assert.deepEqual(projection.table.fields, normalizeSmartDocument(doc).tables[0].fields);
  const updated = apply(doc, [{ type: 'field:update', tableId: 'catalog', fieldId: 'price', patch: { currencyFormat: { code: 'EUR', decimalPlaces: 1 } } }]);
  assert.equal(display(project(updated), 'quoted'), '€1.2,€2.5,€2.5');
});

test('statistics fields aggregate from a table or related records with optional numeric conditions', () => {
  const doc = normalizeSmartDocument(fixture(
    statistic('total', direct('quantity', 'Sum', [])),
    statistic('range', direct('quantity', 'Sum', [{ targetFieldId: 'quantity', operator: 'between', value: [2, 8] }])),
    statistic('above', direct('quantity', 'Sum', [{ targetFieldId: 'quantity', operator: 'gt', currentFieldId: 'sku' }])),
    statistic('linkedSum', relation('quantity', 'Sum', [{ targetFieldId: 'quantity', operator: 'lte', value: 2 }])),
    field('calculated', 'formula', { formula: '[range]+[total]' }),
  ));
  const [matched, unmatched] = project(doc).records;
  assert.deepEqual([matched.values.total, matched.values.range, matched.values.above, matched.values.linkedSum, matched.values.calculated], [24, 12, 24, 4, 36]);
  assert.equal(unmatched.values.above, 12);
  assert.equal(doc.tables[0].records[0].values.range, null);
  assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(doc))), doc);
  const changed = apply(doc, [{ type: 'record:update', tableId: 'catalog', recordId: 'b', values: { quantity: 3 } }]);
  assert.equal(project(changed).records[0].values.range, 13);
  assert.throws(() => apply(doc, [{ type: 'record:update', tableId: 'orders', recordId: 'match', values: { total: 9 } }]), /不能直接编辑/);
  assert.throws(() => normalizeSmartDocument(fixture(statistic('range', direct('quantity', 'Sum', [{ targetFieldId: 'quantity', operator: 'between', value: [8, 2] }])))), /范围/);
  assert.throws(() => normalizeSmartDocument(fixture(lookup('old', direct('quantity', 'Sum', [])))), /[1１]/);
});

test('VALUE converts a single numeric lookup result for ranking without combining multiple results', () => {
  const doc = fixture(
    lookup('score', direct('score', 'Origin', [regionRule])),
    field('rank', 'formula', { formula: 'IFERROR(RANK(VALUE([@score]),catalog![quantity]),"分数不可用")' }),
  );
  const [orders, catalog] = doc.tables;
  catalog.fields.push(field('score'));
  orders.records[1].values.region = '浙';
  orders.records[2].values.region = '苏';
  catalog.records[0].values.score = '2';
  catalog.records[1].values.score = '500';
  catalog.records[4].values.score = '002.0';
  const saved = normalizeSmartDocument(doc);
  const reopened = normalizeSmartDocument(JSON.parse(JSON.stringify(saved)));
  assert.deepEqual(project(reopened).records.map(({ values }) => [values.score, values.rank]), [
    [['2', '500'], '分数不可用'], [['002.0'], 3], [[], '分数不可用'],
  ]);
  const edited = apply(reopened, [{ type: 'record:update', tableId: 'catalog', recordId: 'other', values: { score:'8' } }]);
  assert.equal(project(edited).records[1].values.rank, 2);
});

test('statistics compares ordered dates against fixed dates and current fields in both kinds of source', () => {
  const start = { targetFieldId: 'delivery', operator: 'gte', currentFieldId: 'start' };
  const end = { targetFieldId: 'delivery', operator: 'lte', currentFieldId: 'end' };
  const doc = fixture(
    field('start', 'date'), field('end', 'date'), field('created', 'createdAt'),
    statistic('interval', direct('quantity', 'Sum', [start, end])),
    statistic('linkedInterval', relation('quantity', 'Counta', [start, end])),
    statistic('before', direct('quantity', 'Sum', [{ targetFieldId: 'delivery', operator: 'lt', value: '2026-11-04' }])),
    statistic('after', direct('quantity', 'Sum', [{ targetFieldId: 'delivery', operator: 'gt', value: '2026-11-04' }])),
    statistic('previous', direct('quantity', 'Counta', [{ targetFieldId: 'created', operator: 'lt', currentFieldId: 'created' }])),
  );
  const [orders, catalog] = doc.tables;
  Object.assign(orders.records[0], { createdAt: '2026-11-03T16:00:00.500Z' });
  Object.assign(orders.records[0].values, { start: '2026-11-03T06:30:20', end: '2026-11-04' });
  catalog.fields.push(field('delivery', 'date'), field('created', 'createdAt'));
  catalog.records[0].values.delivery = '2026-11-02';
  catalog.records[1].values.delivery = '2026-11-03T06:30:20';
  catalog.records[1].createdAt = '2026-11-03T16:00:00.400Z';
  catalog.records[2].values.delivery = '2026-11-04T23:59:59';
  catalog.records[2].createdAt = '2026-11-03T16:00:00.500Z';
  catalog.records[4].values.delivery = '2026-11-05';
  const saved = normalizeSmartDocument(doc);
  const reopened = JSON.parse(JSON.stringify(saved));
  const [matched, empty] = project(reopened).records;
  assert.deepEqual(['interval', 'linkedInterval', 'before', 'after', 'previous'].map(id => matched.values[id]), [4, 2, 2, 8, 1]);
  assert.equal(empty.values.interval, 0);
  const changed = apply(reopened, [{ type: 'record:update', tableId: 'orders', recordId: 'match', values: { end: '2026-11-04T23:59:58' } }]);
  assert.equal(project(changed).records[0].values.interval, 2);
  assert.throws(() => apply(saved, [{ type: 'field:update', tableId: 'orders', fieldId: 'interval', patch: {
    lookupSettings: direct('quantity', 'Sum', [{ ...start, currentFieldId: 'sku' }]),
  } }]), /类型不兼容/u);
  assert.throws(() => apply(saved, [{ type: 'field:update', tableId: 'orders', fieldId: 'before', patch: {
    lookupSettings: direct('quantity', 'Sum', [{ targetFieldId: 'delivery', operator: 'lt', value: '2026-02-30' }]),
  } }]), /日期/u);
});

test('statistics finds the earliest and latest date, preserving source precision and display format', () => {
  const doc = fixture(
    statistic('earliest', direct('delivery', 'Min')),
    statistic('latest', relation('delivery', 'Max', [regionRule])),
    lookup('legacyLookup', direct('delivery', 'Min')),
  );
  const catalog = doc.tables[1];
  catalog.fields.push(field('delivery', 'date', { dateFormat: { pattern: 'YYYY年M月D日', showWeekday: false, showTime: true, showSeconds: true } }));
  catalog.records[0].values.delivery = '2026-11-03';
  catalog.records[1].values.delivery = '2026-11-03T03:48:55';
  catalog.records[2].values.delivery = '2026-11-03T03:48:09';
  catalog.records[4].values.delivery = '2026-11-18T05:23:40';
  const saved = normalizeSmartDocument(doc);
  const projection = project(JSON.parse(JSON.stringify(saved)));
  const [matching, absent] = projection.records;
  assert.equal(matching.values.earliest, '2026-11-03');
  assert.equal(matching.values.latest, '2026-11-03T03:48:55');
  assert.equal(matching.values.legacyLookup, null);
  assert.equal(absent.values.earliest, null);
  assert.equal(absent.values.latest, null);
  const latestField = projection.table.fields.find(item => item.id === 'latest');
  assert.equal(formatSmartValue(latestField, matching.values.latest), '2026年11月3日 03:48:55');
  assert.deepEqual(projectSmartTable(saved, { search: '2026年11月3日 03:48:55' }).records.map(item => item.id), ['match']);
  assert.equal(saved.tables[0].records[0].values.latest, null);
  const changed = apply(saved, [{ type: 'record:update', tableId: 'catalog', recordId: 'b', values: { delivery: null } }]);
  assert.equal(project(changed).records[0].values.latest, '2026-11-03T03:48:09');
});

test('statistics can filter blank parent records and filled dates without a right-hand operand', () => {
  const emptyParent = { targetFieldId: 'parent', operator: 'empty' };
  const filledDate = { targetFieldId: 'delivery', operator: 'notEmpty' };
  const filledCheckbox = { targetFieldId: 'isReady', operator: 'notEmpty' };
  const doc = fixture(
    statistic('parentTotal', direct('quantity', 'Sum', [skuRule, regionRule, emptyParent])),
    statistic('datedLinks', relation('quantity', 'Counta', [filledDate])),
    statistic('filledCheckboxes', direct('quantity', 'Counta', [filledCheckbox])),
  );
  const catalog = doc.tables[1];
  catalog.fields.push(field('parent', 'parentRecord'), field('delivery', 'date'));
  catalog.records[1].parentId = 'a';
  catalog.records[0].values.delivery = '2026-11-03';
  catalog.records[4].values.delivery = '2026-11-18';
  const saved = normalizeSmartDocument(doc);
  assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(saved))), saved);
  const [match, absent] = project(saved).records;
  assert.deepEqual([match.values.parentTotal, match.values.datedLinks, match.values.filledCheckboxes], [2, 2, 1]);
  assert.equal(absent.values.datedLinks, 0);
  const changed = apply(saved, [{ type: 'record:update', tableId: 'catalog', recordId: 'c', values: { delivery: '2026-11-26' } }]);
  assert.equal(project(changed).records[0].values.datedLinks, 3);
  assert.throws(() => normalizeSmartDocument(fixture(lookup('unsupported', direct('quantity', 'Counta', [filledCheckbox])))), /文本/);
  for (const invalid of [{ ...filledCheckbox, value: false }, { ...filledCheckbox, currentFieldId: 'sku' }]) {
    assert.throws(() => normalizeSmartDocument(fixture(statistic('invalid', direct('quantity', 'Counta', [invalid])))), /操作数|比较值|当前字段|指定值/);
    const manual = fixture();
    manual.tables[0].fields.find(item => item.id === 'linked').recordLinkSettings.filter = { mode: 'all', rules: [invalid] };
    assert.throws(() => normalizeSmartDocument(manual), /操作数|比较值|当前字段|指定值/);
  }
});

test('text lookup conditions support both operands, blank checks and persisted references', () => {
  const condition = (operator, operand = {}) => ({ targetFieldId: 'text', operator, ...operand });
  const doc = fixture(
    lookup('prefix', direct('quantity', 'Origin', [condition('startsWith', { currentFieldId: 'pattern' })])),
    lookup('suffix', relation('quantity', 'Origin', [condition('endsWith', { currentFieldId: 'pattern' })])),
    lookup('without', direct('quantity', 'Origin', [condition('notContains', { value: 'aB' })])),
    lookup('unequal', direct('quantity', 'Origin', [condition('ne', { value: 'opening' })])),
    lookup('emptyText', direct('quantity', 'Origin', [condition('empty')])),
    lookup('filledText', direct('quantity', 'Origin', [condition('notEmpty')])),
  );
  const [owner, catalog] = doc.tables;
  owner.fields.push(field('pattern', 'longText'));
  owner.records[0].values.pattern = 'ab';
  catalog.fields.push(field('text'));
  Object.assign(catalog.records[0].values, { text: 'AB start', quantity: 1 });
  Object.assign(catalog.records[1].values, { text: 'ends ab', quantity: 2 });
  Object.assign(catalog.records[2].values, { text: 'opening', quantity: 3 });
  Object.assign(catalog.records[3].values, { text: 'wrapped ab here', quantity: 4 });
  Object.assign(catalog.records[4].values, { text: 'Beta', quantity: 5 });
  Object.assign(catalog.records[5].values, { text: null, quantity: 6 });
  const saved = normalizeSmartDocument(doc);
  const restored = normalizeSmartDocument(JSON.parse(JSON.stringify(saved)));
  assert.deepEqual(restored, saved);
  const [matched, absent] = project(restored).records;
  assert.deepEqual(matched.values.prefix, [1]);
  assert.deepEqual(matched.values.suffix, [2]);
  assert.deepEqual(matched.values.without, [3, 5]);
  assert.deepEqual(matched.values.unequal, [1, 2, 4, 5]);
  assert.deepEqual(matched.values.emptyText, [6]);
  assert.deepEqual(matched.values.filledText, [1, 2, 3, 4, 5]);
  assert.deepEqual(absent.values.prefix, []);
  const changed = apply(saved, [{ type: 'record:update', tableId: 'orders', recordId: 'match', values: { pattern: 'beta' } }]);
  assert.deepEqual(project(changed).records[0].values.prefix, [5]);
  const mismatched = type => fixture(lookup('bad', direct('quantity', 'Origin', [{ targetFieldId: 'region', operator: 'startsWith', ...type }])));
  assert.throws(() => normalizeSmartDocument(mismatched({ currentFieldId: 'sku' })), /不兼容/);
  assert.throws(() => normalizeSmartDocument(mismatched({ value: 9 })), /文本/);
});

test('specified text values match exact source entries and can include empty cells', () => {
  const rule = { targetFieldId: 'region', operator: 'in', value: ['浙', ' 京 ', ''] };
  const doc = fixture(lookup('chosen', direct('quantity', 'Origin', [rule])),
    lookup('linkedChosen', relation('quantity', 'Origin', [rule])));
  doc.tables[1].records[0].values.region = ' 京 ';
  doc.tables[1].records[1].values.region = '京';
  doc.tables[1].records[2].values.region = null;
  const saved = normalizeSmartDocument(doc);
  const restored = normalizeSmartDocument(JSON.parse(JSON.stringify(saved)));
  assert.deepEqual(restored, saved);
  assert.deepEqual(project(restored).records[0].values.chosen, [0, 2, 8]);
  assert.deepEqual(project(restored).records[0].values.linkedChosen, [2, 8, 0]);
  for (const invalid of [
    { ...rule, value: [] }, { ...rule, value: ['京', '京'] }, { ...rule, value: [2] },
    { ...rule, targetFieldId: 'sku' }, { targetFieldId: 'region', operator: 'in', currentFieldId: 'region' },
  ]) {
    assert.throws(() => normalizeSmartDocument(fixture(lookup('bad', direct('quantity', 'Origin', [invalid])))), /文本|数量|指定值|重复/);
  }
});

test('statistics can combine typed specified values with text conditions on both kinds of source', () => {
  const numeric = { targetFieldId: 'quantity', operator: 'in', value: [0, 2.231, ''] };
  const prefix = { targetFieldId: 'region', operator: 'startsWith', value: '上海' };
  const suffix = { targetFieldId: 'region', operator: 'endsWith', currentFieldId: 'region' };
  const without = { targetFieldId: 'region', operator: 'notContains', value: '南' };
  const specifiedText = { targetFieldId: 'region', operator: 'in', value: ['上海北沪', '上海南沪'] };
  const doc = fixture(statistic('chosen', direct('sku', 'Counta', [numeric, prefix, suffix, without])),
    statistic('linkedChosen', relation('quantity', 'Sum', [numeric, specifiedText])));
  for (const [index, region, quantity] of [
    [0, '上海北沪', 0], [1, '上海北沪', 2.231], [2, '上海北沪', 2.234],
    [3, '上海北沪', null], [4, '上海南沪', 2.231],
  ]) Object.assign(doc.tables[1].records[index].values, { region, quantity });
  const saved = normalizeSmartDocument(doc);
  const restored = normalizeSmartDocument(JSON.parse(JSON.stringify(saved)));
  assert.deepEqual(restored, saved);
  assert.deepEqual(restored.tables[0].fields.find(item => item.id === 'chosen').lookupSettings.rules[0], numeric);
  const values = project(restored).records[0].values;
  assert.equal(values.chosen, 3);
  assert.equal(values.linkedChosen, 4.462);
  const edited = apply(saved, [{ type: 'record:update', tableId: 'catalog', recordId: 'c', values: { quantity: 2.231 } }]);
  assert.equal(project(edited).records[0].values.chosen, 4);
  const invalid = (targetFieldId, value) => fixture(statistic('invalid', direct('quantity', 'Sum', [{ ...numeric, targetFieldId, value }])));
  for (const input of [invalid('region', [2]), invalid('quantity', ['2']), invalid('quantity', [2, '2']), invalid('quantity', [2, 2])]) {
    assert.throws(() => normalizeSmartDocument(input), /指定值/);
  }
});

test('draft statistics use saved defaults and the prospective row without mutating records or history', () => {
  const doc = fixture(statistic('total', { source: 'match', tableId: 'orders', targetFieldId: 'sku', aggregation: 'Sum' }));
  doc.tables[0].fields.find(field => field.id === 'sku').defaultValue = 4;
  const original = structuredClone(doc);
  const context = { actor: '测试身份', now: '2026-11-22T01:20:00.000Z' };
  const preview = projectSmartRecordDraft(doc, 'orders', { region: '沪' }, context);
  assert.equal(preview.record.values.sku, 4);
  assert.equal(preview.record.values.total, 13);
  assert.equal(preview.record.createdBy, context.actor);
  assert.deepEqual(doc, original);
  const committed = apply(doc, [{ type: 'record:add', tableId: 'orders', record: { values: { region: '沪' } } }], context);
  assert.equal(project(committed).records.at(-1).values.total, preview.record.values.total);
  assert.equal(committed.tables[0].records.at(-1).values.total, null);
});

test('direct Lookup matches nonblank typed keys and evaluates all nine aggregations', () => {
  const expected = {
    Origin: [0, 2, 2], Sum: 4, Counta: 3, Average: 4 / 3, Max: 2, Min: 0, Unique: [0, 2], CountaUnique: 2, ToString: '0,2,2',
  };
  const empty = { Origin: [], Sum: 0, Counta: 0, Average: null, Max: null, Min: null, Unique: [], CountaUnique: 0, ToString: '' };
  const modes = Object.keys(expected);
  const doc = normalizeSmartDocument(fixture(...modes.map(mode => lookup(mode, direct('quantity', mode))), lookup('ready', direct('isReady'))));
  const [matched, absent, blank] = project(doc).records;
  for (const mode of modes) {
    assert.equal(doc.tables[0].records[0].values[mode], null);
    assert.deepEqual(matched.values[mode], expected[mode], mode);
    assert.deepEqual(absent.values[mode], empty[mode], mode);
    assert.deepEqual(blank.values[mode], empty[mode], mode);
  }
  assert.deepEqual(matched.values.ready, [false]);
  assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(doc))), doc);
});

test('Lookup reads manual and automatic relation order and applies optional equality rules', () => {
  const doc = fixture(lookup('all', relation('quantity')), lookup('filtered', relation('quantity', 'Origin', [regionRule])));
  assert.deepEqual(project(doc).records[0].values.all, [2, 8, 2, 0]);
  assert.deepEqual(project(doc).records[0].values.filtered, [2, 2, 0]);
  const manual = apply(doc, [
    { type: 'record:update', tableId: 'orders', recordId: 'match', values: { linked: ['b', 'other', 'a'] } },
    { type: 'record:remove', tableId: 'catalog', recordId: 'b' },
  ]);
  assert.deepEqual(project(manual).records[0].values.all, [8, 0]);
  const automatic = apply(manual, [
    { type: 'record:update', tableId: 'orders', recordId: 'match', values: { linked: null } },
    { type: 'field:update', tableId: 'orders', fieldId: 'linked', patch: {
      recordLinkSettings: { tableId: 'catalog', multiple: true, mode: 'automatic', rules: [skuRule] },
    } },
  ]);
  assert.deepEqual(project(automatic).records[0].values.all, [0, 2, 8]);
  assert.deepEqual(project(automatic).records[0].values.filtered, [0, 2]);
});

test('Lookup accepts typed fixed values and source-left contains with direct or related records', () => {
  const fixed = { targetFieldId: 'isReady', value: false };
  const contains = { targetFieldId: 'region', operator: 'contains', currentFieldId: 'region' };
  const doc = fixture(
    lookup('fixed', direct('quantity', 'Origin', [skuRule, fixed])),
    lookup('contains', direct('quantity', 'Origin', [skuRule, contains])),
    lookup('linkedContains', relation('quantity', 'Origin', [{ targetFieldId: 'region', operator: 'contains', value: '华东' }])),
  );
  doc.tables[1].records[1].values.region = '华东/沪';
  doc.tables[1].records[2].values.region = '华东/浙';
  doc.tables[1].records[3].values.region = '华东/沪';
  doc.tables[0].records[1].values.region = '华东/沪';
  const normalized = normalizeSmartDocument(doc);
  assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(normalized))), normalized);
  const result = project(normalized).records[0].values;
  assert.deepEqual(result.fixed, [0]);
  assert.deepEqual(result.contains, [0, 2]);
  assert.deepEqual(result.linkedContains, [2, 2]);
  const badLiteral = structuredClone(doc);
  badLiteral.tables[0].fields[3].lookupSettings.rules[1].value = 'false';
  assert.throws(() => normalizeSmartDocument(badLiteral), /查找条件.*类型/);
  const both = structuredClone(doc);
  both.tables[0].fields[3].lookupSettings.rules[1].currentFieldId = 'region';
  assert.throws(() => normalizeSmartDocument(both), /查找条件.*指定值/);
});

test('Lookup recalculates across formulas, matching keys and Lookup dependencies', () => {
  const doc = fixture(lookup('fromFormula', direct('calculation')), lookup('total', relation('projected', 'Sum')), field('double', 'formula', { formula: '[total] * 2' }));
  const catalog = doc.tables[1];
  catalog.fields.push(field('calculation', 'formula', { formula: 'IF([quantity] = 8, CONCAT([sku]), [quantity] * 2)' }),
    lookup('projected', { source: 'match', tableId: 'orders', targetFieldId: 'fromFormula', rules: [skuRule, regionRule], aggregation: 'Origin' }));
  doc.tables[0].fields.push(lookup('strictKey', direct('quantity', 'Origin', [{ currentFieldId: 'sku', targetFieldId: 'calculation' }])));
  assert.deepEqual(project(doc).records[0].values.fromFormula, [0, 4, 4, 0]);
  assert.deepEqual(project(doc).records[0].values.strictKey, [0]);
  assert.equal(project(doc).records[0].values.double, 48);
  const modified = apply(doc, [
    { type: 'record:update', tableId: 'catalog', recordId: 'a', values: { quantity: 3, region: '浙' } },
    { type: 'record:update', tableId: 'orders', recordId: 'match', values: { region: '浙' } },
    { type: 'field:update', tableId: 'catalog', fieldId: 'quantity', patch: { title: '数量' } },
  ]);
  assert.deepEqual(project(modified).records[0].values.fromFormula, [6, '0']);
  assert.equal(project(modified).records[0].values.double, 24);
});

test('fixed choice lookup rules follow explicit cross-table option renames', () => {
  const doc = fixture(lookup('value', direct('quantity', 'Origin', [{ targetFieldId: 'region', value: '沪' }])));
  doc.tables[1].fields[1] = field('region', 'select', { options: ['沪', '浙'] });
  const rename = to => ({ type: 'field:update', tableId: 'catalog', fieldId: 'region',
    patch: { options: to ? [to, '浙'] : ['浙'] }, choiceChanges: [{ from: '沪', to }] });
  const changed = apply(doc, [rename('上海')]);
  assert.equal(changed.tables[0].fields[3].lookupSettings.rules[0].value, '上海');
  assert.deepEqual(project(changed).records[0].values.value, [0, 2, 2, 12]);
  assert.throws(() => apply(doc, [rename(null)]), /查找条件.*先调整/);
});

test('Lookup rejects missing fields, incompatible rules, cycles and writes', () => {
  const doc = fixture(lookup('value', direct('quantity')));
  const update = lookupSettings => apply(doc, [{ type: 'field:update', tableId: 'orders', fieldId: 'value', patch: { lookupSettings } }]);
  for (const [settings, error] of [
    [direct('missing'), /查找引用.*不存在/], [{ ...direct('quantity'), tableId: 'missing' }, /查找引用.*不存在/],
    [direct('quantity', 'Origin', []), /数量/], [direct('quantity', 'Origin', [skuRule, skuRule]), /不能重复/],
    [direct('quantity', 'Origin', [{ currentFieldId: 'sku', targetFieldId: 'region' }]), /类型不兼容/],
    [relation('quantity', 'Unknown'), /汇总/], [relation('quantity', ['Origin']), /汇总/],
    [{ ...relation('quantity'), linkFieldId: 'sku' }, /关联/],
    [{ ...direct('quantity'), tableId: 'orders', targetFieldId: 'value' }, /循环/],
  ]) assert.throws(() => update(settings), error);
  assert.throws(() => apply(doc, [{ type: 'field:remove', tableId: 'catalog', fieldId: 'quantity' }]), /查找引用.*不存在/);
  const directOnly = structuredClone(doc);
  directOnly.tables[0].fields = directOnly.tables[0].fields.filter(field => field.id !== 'linked');
  delete directOnly.tables[0].records[0].values.linked;
  const removed = apply(directOnly, [{ type: 'table:remove', tableId: 'catalog' }]);
  assert.deepEqual(removed.tables[0].fields.find(field => field.id === 'value').lookupSettings, { ...direct('quantity'), sourceDeleted:true });
  assert.equal(project(removed).records[0].values.value, null);
  assert.throws(() => apply(doc, [{ type: 'record:update', tableId: 'orders', recordId: 'match', values: { value: 0 } }]), /不能直接编辑/);
  const invalid = structuredClone(doc);
  invalid.tables[0].records[0].values.value = [1];
  assert.throws(() => normalizeSmartDocument(invalid), /不能存放手填值/);
});

test('a scalar Lookup can feed another exact match without converting its type', () => {
  const doc = fixture(lookup('total', direct('quantity', 'Sum')),
    lookup('band', { source: 'match', tableId: 'bands', targetFieldId: 'label', aggregation: 'Origin',
      rules: [{ currentFieldId: 'total', targetFieldId: 'minimum' }] }));
  doc.tables.push({ id: 'bands', title: '区间', fields: [field('minimum', 'number'), field('label')],
    records: [row('four', { minimum: 4, label: '达标' })], views: grid() });
  assert.deepEqual(project(doc).records[0].values.band, ['达标']);
});

test('Lookup propagates a target formula failure to its dependent formula', () => {
  const doc = fixture(lookup('result', direct('bad', 'Sum')), field('dependent', 'formula', { formula: '[result] + 1' }));
  doc.tables[1].fields.push(field('bad', 'formula', { formula: '1 / [quantity]' }));
  const record = project(doc).records[0];
  assert.equal(record.values.result, null);
  assert.equal(record.values.dependent, null);
  assert.deepEqual(record.issues.map(issue => [issue.fieldId, issue.code]), [['result', 'lookup'], ['dependent', 'formula']]);
});

test('copying a table keeps self Lookup sources inside the new table', () => {
  const doc = fixture(lookup('self', { ...direct('sku', 'Sum', [skuRule]), tableId: 'orders' }));
  const duplicated = apply(doc, [{ type: 'table:duplicate', tableId: 'orders' }]);
  const copyId = duplicated.activeTableId;
  const updated = apply(duplicated, [{ type: 'record:update', tableId: copyId, recordId: 'record_copy_1', values: { sku: 6 } }]);
  assert.equal(project(updated, copyId).records[0].values.self, 6);
  assert.equal(project(updated, 'orders').records[0].values.self, 0);
});

test('Lookup formats referenced arrays, counts distinct contacts by ID and supports filtering the displayed results', () => {
  const doc = fixture(lookup('people', direct('assignees', 'Unique')), lookup('names', direct('assignees', 'ToString')));
  const catalog = doc.tables[1];
  catalog.fields.push(field('assignees', 'contact'));
  catalog.records[0].values.assignees = [{ id: 'alex', name: '小林' }, { id: 'beth', name: '小陈' }];
  catalog.records[1].values.assignees = [{ id: 'alex', name: '林' }];
  const projection = project(doc, 'orders', { filters: [{ fieldId: 'people', operator: 'eq', value: 'alex' }] });
  const [result] = projection.records;
  assert.equal(projection.filteredCount, 1);
  assert.deepEqual(result.values.people, [{ id: 'alex', name: '小林' }, { id: 'beth', name: '小陈' }]);
  assert.equal(formatSmartValue(projection.fields.find(field => field.id === 'people'), result.values.people), '小林,小陈');
  assert.equal(result.values.names, '小林,小陈,林');
});

test('a dense nested Lookup reports oversized results without breaking table search', () => {
  const doc = fixture(lookup('nested', {
    ...direct('long', 'Origin', [skuRule]), tableId: 'middle',
  }), field('fallback', 'formula', { formula: 'IFERROR([nested],"备用内容")' }));
  const catalog = doc.tables[1];
  catalog.fields.push(field('note', 'longText'));
  catalog.records = Array.from({ length: 18 }, (_, i) => row(`text_${i}`, { sku: 0, note: '文'.repeat(32767) }));
  doc.tables[0].records[0].values.linked = null;
  doc.tables.push({ id: 'middle', title: '中间数据', fields: [field('sku', 'number'), lookup('long', direct('note', 'Origin', [skuRule]))],
    records: Array.from({ length: 1000 }, (_, index) => row(`middle_${index}`, { sku: 0 })), views: grid() });
  assert.equal(projectSmartTable(doc, { search: '未匹配' }).filteredCount, 0);
  const rowWithIssue = project(doc).records[0];
  assert.equal(rowWithIssue.values.nested, null);
  assert.equal(rowWithIssue.values.fallback, null);
  assert.match(rowWithIssue.issues.find(issue => issue.fieldId === 'nested').message, /大小/);
  assert.match(rowWithIssue.issues.find(issue => issue.fieldId === 'fallback').message, /大小/);
});
