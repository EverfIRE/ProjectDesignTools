import test from 'node:test';
import assert from 'node:assert/strict';
import { applySmartDocumentOperations as apply, normalizeSmartDocument, SMART_LINK_MATCH_LIMIT } from '../public/core/smart-document.js';
import { projectSmartLinkedRecords, projectSmartTable } from '../public/core/smart-document-query.js';
import { renderSmartBody } from '../public/smart-document-render.js';

const rawField = (id, type = 'text') => ({ id, title: id, type });
const row = (id, values) => ({ id, values });
const view = (id, type = 'grid', options = {}) => ({ id, title: id, type, options });
const auto = (rules = [{ targetFieldId: 'key', currentFieldId: 'key' }, { targetFieldId: 'location', currentFieldId: 'location' }]) => ({
  tableId: 'catalog', mode: 'automatic', multiple: true, rules,
});
const configure = (doc, settings) => apply(doc, [{ type:'field:update', tableId:'requests', fieldId:'match', patch:{ recordLinkSettings: settings } }]);
const projected = doc => projectSmartTable(doc, { tableId: 'requests' }).records;

function fixture(settings = auto()) {
  return { version: 1, activeTableId: 'requests', tables: [
    { id: 'requests', title: '需求', fields: [rawField('name'), rawField('key','number'), rawField('location'), {
      id: 'match', title: '匹配结果', type: 'recordLink', recordLinkSettings: settings,
    }], records: [
      row('r1', { name: '甲', key: 0, location: '上海' }), row('r2', { name: '乙', key: 0, location: '杭州' }),
      row('blank', { name: '丙', key: null, location: '上海' }),
    ], views: [view('grid'), view('form', 'form')] },
    { id: 'catalog', title: '目录', fields: [rawField('display','number'), rawField('key','number'), rawField('location')], records: [
      row('c2', { display: 200, key: 0, location: '上海' }), row('c1', { display: 100, key: 0, location: '上海' }),
      row('c3', { display: 300, key: 0, location: '杭州' }), row('none', { display: 500, key: null, location: '上海' }),
    ], views: [view('all'), view('filtered', 'grid', { filters: [{ fieldId: 'location', operator: 'eq', value: '杭州' }] })] },
  ] };
}

test('automatic associations match all exact nonblank AND keys in source table order and never store the results', () => {
  const doc = normalizeSmartDocument(fixture());
  assert.deepEqual(doc.tables[0].fields[3].recordLinkSettings, auto());
  assert.deepEqual(doc.tables[0].records.map(record => record.values.match), [null, null, null]);
  assert.deepEqual(projected(doc).map(record => record.values.match), [['c2', 'c1'], ['c3'], null]);
  assert.deepEqual(normalizeSmartDocument(JSON.parse(JSON.stringify(doc))), doc);
  const next = apply(doc, [
    { type:'record:update', tableId:'catalog', recordId:'c2', values:{location:'杭州'} },
    { type:'record:update', tableId:'requests', recordId:'r2', values:{location:'上海'} },
    { type:'record:remove', tableId:'catalog', recordId:'c1' },
  ]);
  assert.deepEqual(projected(next).map(record => record.values.match), [null, null, null]);
  assert.deepEqual(doc.tables[0].records.map(record => record.values.match), [null, null, null]);
});

test('automatic equality matches decimal text against a number in either direction', () => {
  const match = (key, sourceField, currentField) => ({
    ...rawField(key, 'recordLink'),
    recordLinkSettings: { ...auto([{ targetFieldId: sourceField, currentFieldId: currentField }]), tableId: 'requests' },
  });
  const input = { version: 1, activeTableId: 'requests', tables: [{
    id: 'requests', title: '合成核验', fields: [
      rawField('text'), rawField('number', 'number'),
      match('fromText', 'text', 'number'), match('fromNumber', 'number', 'text'),
    ], records: [
      row('seven', { text: '7', number: 7 }),
      row('padded', { text: '007' }),
      row('fraction', { text: '7.0' }),
      row('spaced', { text: ' 7 ' }),
      row('exponent', { text: '7e0' }),
      row('invalid', { text: '7x' }),
      row('zero', { number: 0 }),
      row('zeroText', { text: '0' }),
      row('empty', { text: ' ' }),
    ], views: [view('grid')],
  }] };
  const doc = normalizeSmartDocument(JSON.parse(JSON.stringify(input)));
  assert.deepEqual(projected(doc).map(record => [record.values.fromText, record.values.fromNumber]), [
    [['seven', 'padded', 'fraction', 'spaced', 'exponent'], ['seven']],
    [null, ['seven']], [null, ['seven']], [null, ['seven']], [null, ['seven']],
    [null, null], [['zeroText'], null], [null, ['zero']], [null, null],
  ]);
  assert.equal(doc.tables[0].records[1].values.text, '007');
  assert.deepEqual(projectSmartLinkedRecords(doc, { tableId: 'requests', recordId: 'seven', fieldId: 'fromText' })
    .records.map(record => record.values.text), ['7', '007', '7.0', ' 7 ', '7e0']);
});

test('four automatic association conditions detect WPS equipment booking overlaps across dates', () => {
  const rules = [
    { targetFieldId:'serial', currentFieldId:'serial', operator:'ne' },
    { targetFieldId:'machine', currentFieldId:'machine' },
    { targetFieldId:'start', currentFieldId:'end', operator:'lt' },
    { targetFieldId:'end', currentFieldId:'start', operator:'gte' },
  ];
  const table = {
    id:'bookings', title:'机器使用申请',
    fields:[rawField('serial','numbering'), rawField('machine'), rawField('start','date'), rawField('minutes','number'),
      { ...rawField('end','formula'), formula:'IF(ISBLANK([@start]),"",[@start]+[@minutes]/1440)',
        formulaResultFormat:{ kind:'date', pattern:'YYYY/MM/DD HH:mm' } },
      { ...rawField('overlap','recordLink'), recordLinkSettings:{ ...auto(rules), tableId:'bookings' } }],
    records:[
      row('one', { machine:'A', start:'2026-11-09T09:37:00', minutes:1200 }),
      row('two', { machine:'A', start:'2026-11-11T09:39:00', minutes:1000 }),
      row('three', { machine:'A', start:'2026-11-11T09:39:00', minutes:800 }),
      row('four', { machine:'B', start:'2026-11-09T08:07:00', minutes:1200 }),
      row('touching', { machine:'A', start:'2026-11-10T05:37:00', minutes:1 }),
      row('blank', { machine:'A', minutes:30 }),
    ], views:[view('grid')],
  };
  const doc = normalizeSmartDocument({ version:1, activeTableId:table.id, tables:[table] });
  const reopened = normalizeSmartDocument(JSON.parse(JSON.stringify(doc)));
  const matches = current => projectSmartTable(current).records.map(record => record.values.overlap);
  assert.deepEqual(matches(reopened), [null, ['three'], ['two'], null, ['one'], null]);
  assert.deepEqual(reopened.tables[0].fields.at(-1).recordLinkSettings.rules, rules);
  assert.ok(reopened.tables[0].records.every(record => record.values.overlap === null));
  const next = apply(reopened, [
    { type:'record:update', tableId:'bookings', recordId:'two', values:{machine:'B'} },
    { type:'record:update', tableId:'bookings', recordId:'one', values:{minutes:1201} },
  ]);
  assert.deepEqual(matches(next), [['touching'], null, null, null, ['one'], null]);
  assert.deepEqual(projectSmartLinkedRecords(next, { tableId:'bookings', recordId:'one', fieldId:'overlap' })
    .records.map(record => record.id), ['touching']);
});

test('a scoped automatic association stops entirely when the saved source view adds a viewer filter', () => {
  const data = fixture({ ...auto(), viewId:'filtered' });
  const viewer = 'wps:' + 'a'.repeat(64);
  data.tables[1].fields.push({ ...rawField('assignee', 'contact'), multipleContacts:true });
  data.tables[1].records[0].values.assignee = [{ id:viewer, name:'编辑者' }];
  const initial = normalizeSmartDocument(data);
  assert.deepEqual(projected(initial).map(record => record.values.match), [null, ['c3'], null]);
  const fixed = initial.tables[1].views[1].options.filters[0];
  const personal = { fieldId:'assignee', operator:'in', value:{ currentViewer:true } };
  const next = apply(initial, [{ type:'view:update', tableId:'catalog', viewId:'filtered',
    patch:{ options:{ filterMode:'or', filters:[fixed, personal] } } }]);
  assert.equal(next.tables[0].fields[3].recordLinkSettings.viewId, 'filtered');
  assert.deepEqual(projected(next).map(record => record.values.match), [null, null, null]);
  assert.deepEqual(projectSmartTable(next, { tableId:'requests', viewerContactId:viewer }).records.map(record => record.values.match), [null, null, null]);
  assert.deepEqual(projectSmartTable(next, { tableId:'catalog', viewId:'filtered', viewerContactId:viewer }).records.map(record => record.id), ['c2', 'c3']);
  const restored = apply(next, [{ type:'view:update', tableId:'catalog', viewId:'filtered',
    patch:{ options:{ filters:[fixed] } } }]);
  assert.deepEqual(projected(restored).map(record => record.values.match), [null, ['c3'], null]);
});

test('automatic comparison without an equality key uses raw numbers and only comparable times', () => {
  const input = fixture(auto([
    { targetFieldId:'key', currentFieldId:'key', operator:'gt' },
    { targetFieldId:'time', currentFieldId:'time', operator:'lte' },
  ]));
  const [requests, catalog] = input.tables;
  requests.fields.push(rawField('time', 'time'));
  catalog.fields.push(rawField('time', 'time'));
  requests.records[0].values.time = '09:30:00';
  requests.records[1].values.time = '10:00:00';
  requests.records[2].values.time = '13:00:00';
  catalog.records[0].values = { display:200, key:1, time:'09:30:00' };
  catalog.records[1].values = { display:100, key:10, time:'10:00:01' };
  catalog.records[2].values = { display:300, key:-1, time:'08:00:00' };
  catalog.records[3].values = { display:500, key:5, time:null };
  assert.deepEqual(projected(normalizeSmartDocument(input)).map(record => record.values.match), [['c2'], ['c2'], null]);
});

test('a scoped automatic association uses optional numeric ranges from its saved source view', () => {
  const document = normalizeSmartDocument(fixture({ ...auto(), viewId: 'filtered' }));
  const range = value => ({ fieldId: 'display', operator: 'between', value });
  const update = (filters, filterMode = 'and') => apply(document, [{ type: 'view:update', tableId: 'catalog', viewId: 'filtered',
    patch: { options: { filters, filterMode } } }]);
  const upper = update([range({ min: null, max: 200 })]);
  assert.deepEqual(projected(upper).map(record => record.values.match), [['c2', 'c1'], null, null]);
  const reversed = update([range({ min: 300, max: 200 })]);
  assert.deepEqual(projected(reversed).map(record => record.values.match), [null, null, null]);
  const fixed = document.tables[1].views[1].options.filters[0];
  const unrestricted = update([fixed, range({ min: null, max: null })], 'or');
  assert.deepEqual(projected(unrestricted).map(record => record.values.match), [['c2', 'c1'], ['c3'], null]);
});

test('dense automatic matches keep all derived IDs while the grid opens the association preview', () => {
  const data = fixture();
  data.tables[1].records = Array.from({ length: 80 }, (_, index) => row(`item_${index}`, { display: index, key: 0, location: '上海' }));
  const { html, projection } = renderSmartBody(data, { editable: true });
  assert.equal(projection.records[0].values.match.length, 80);
  assert.match(html, /class="sd-link-grid-labels"/);
  assert.equal((html.match(/data-record-table-id="catalog"/g) || []).length, 50, 'The grid renders only as many tags as the maximum column could fit');
  assert.match(html, /data-action="record-link-preview"[^>]*data-record-table-id="requests"[^>]*data-record-id="r1"[^>]*data-field-id="match"[^>]*aria-label="查看全部 80 条关联记录"/);
});

test('linked record projection reads computed automatic matches in their full derived order', () => {
  const input = fixture();
  input.tables[1].fields.push({ ...rawField('derived', 'formula'), formula: '[display] * 2' });
  const doc = normalizeSmartDocument(input);
  const request = { tableId: 'requests', recordId: 'r1', fieldId: 'match' };
  assert.equal(doc.tables[0].records[0].values.match, null);
  const result = projectSmartLinkedRecords(doc, { ...request, draftIds: ['c3'] });
  assert.deepEqual(result.records.map(row => [row.id, row.values.derived]), [['c2', 400], ['c1', 200]]);
  assert.deepEqual(projectSmartLinkedRecords(doc, { ...request, recordId: 'blank' }).records, []);
});

test('automatic rule keys can use formulas and reject dependency cycles without text-number coercion', () => {
  const doc = fixture(auto([{ targetFieldId: 'key_formula', currentFieldId: 'key' }]));
  doc.tables[1].fields.push({ ...rawField('key_formula', 'formula'), formula: 'IF([display] = 200, [key], CONCAT([key]))' });
  doc.tables[0].fields.push({ ...rawField('label', 'formula'), formula: 'CONCAT("匹配：", [match])' });
  assert.deepEqual(projected(doc).map(record => record.values.label), ['匹配：c2', '匹配：c2', '匹配：']);
  assert.throws(() => configure(doc, auto([{ targetFieldId: 'location', currentFieldId: 'label' }])), /循环/);
  // The target formula also cannot depend on a return association using the original field.
  const cyclic = structuredClone(doc);
  cyclic.tables[1].fields.push({ ...rawField('back', 'recordLink'), recordLinkSettings: {
    tableId: 'requests', mode:'automatic', multiple:true, rules:[{targetFieldId:'label', currentFieldId:'location'}],
  } });
  cyclic.tables[1].fields.find(field => field.id === 'key_formula').formula = 'CONCAT([back])';
  assert.throws(() => normalizeSmartDocument(cyclic), /循环/);
});

test('automatic association validation protects existing links, rule references and read-only values', () => {
  const doc = fixture();
  for (const [settings, pattern] of [
    [{ ...auto(), multiple: false }, /多条/],
    [auto([]), /数量/], [auto(Array(SMART_LINK_MATCH_LIMIT + 1).fill(auto().rules[0])), /数量/],
    [auto([{ targetFieldId:'location', currentFieldId:'location', operator:'gt' }]), /类型/],
    [auto([{ targetFieldId:'key', currentFieldId:'key', operator:'contains' }]), /运算符/],
    [auto([{...auto().rules[0], operator:'eq'}, auto().rules[0]]), /重复/],
    [auto([{ targetFieldId:'location', currentFieldId:'key', operator:'ne' }]), /类型/],
    [auto([{ targetFieldId:'missing', currentFieldId:'key' }]), /不存在/],
  ]) assert.throws(() => configure(doc, settings), pattern);
  assert.deepEqual(projected(configure(doc, { ...auto(), viewId: 'filtered' })).map(record => record.values.match), [null, ['c3'], null]);
  const invalid = fixture();
  invalid.tables[0].records[0].values.match = ['c2'];
  assert.throws(() => normalizeSmartDocument(invalid), /不能手动编辑/);
  assert.throws(() => apply(doc, [{ type:'record:update', tableId:'requests', recordId:'r1', values:{match:['c2']} }]), /不能手动编辑/);
  assert.throws(() => apply(doc, [{ type:'field:remove', tableId:'catalog', fieldId:'key' }]), /匹配.*不存在/);
  const manual = fixture({ tableId: 'catalog', multiple: true });
  manual.tables[0].records[0].values.match = ['c2'];
  assert.throws(() => configure(manual, auto()), /清空已有的关联记录/);
  const cleared = apply(manual, [{ type:'record:update', tableId:'requests', recordId:'r1', values:{match:null} }]);
  assert.deepEqual(projected(configure(cleared, auto()))[0].values.match, ['c2', 'c1']);
});

test('automatic associations render target title links in editable and reader grids without write controls', () => {
  const doc = fixture();
  for (const context of [{ editable: true }, { preview: true }]) {
    const { html } = renderSmartBody(doc, context);
    assert.match(html, /data-record-table-id="catalog" data-record-id="c2">200<\/button>/);
    assert.match(html, /data-record-table-id="catalog" data-record-id="c1">100<\/button>/);
    assert.match(html, /data-action="record-link-preview"[^>]*data-record-table-id="requests"[^>]*data-record-id="r2"[^>]*data-field-id="match"[^>]*aria-label="查看已关联的记录"/);
    assert.doesNotMatch(html, /data-action="record-link-preview"[^>]*data-record-id="blank"/);
    assert.doesNotMatch(html, /data-action="record-link-pick"/);
  }
  const form = renderSmartBody(doc, { editable: true, viewId: 'form' }).html;
  assert.doesNotMatch(form, /data-form-field="match"|data-action="record-link-pick"/);
  assert.match(form, /data-form-derived="match">—<\/output><span data-form-derived-preview="match"><\/span>/);
});
