import test from 'node:test';
import assert from 'node:assert/strict';
import { createSmartDocument, normalizeSmartDocument } from '../public/core/smart-document.js';
import { projectSmartTable } from '../public/core/smart-document-query.js';
import * as viewConversion from '../public/core/wps-dbsheet-views.js';

// Shape from WPS get-schema and get-view examples. All records are synthetic.
const fields = [
  { id: 'title', title: '名称', type: 'text' },
  { id: 'quantity', title: '数量', type: 'number' },
  { id: 'date', title: '日期', type: 'date' },
  { id: 'status', title: '状态', type: 'select', options: ['未开始', '进行中', '已完成'] },
];
const fieldRefs = new Map(fields.flatMap((field, index) => [[field.title, field.id], ['BCDE'[index], field.id]]));
const choiceRefs = new Map([['B', '未开始'], ['C', '进行中'], ['D', '已完成']]);

function convert(views, issue = assert.fail) {
  return viewConversion.convertWpsViews(views, {
    fields,
    fieldId(ref) {
      assert.ok(fieldRefs.has(ref), '字段不存在');
      return fieldRefs.get(ref);
    },
    viewId: id => `v_${id}`,
    choiceValue(fieldId, optionId) {
      assert.equal(fieldId, 'status');
      return choiceRefs.get(optionId);
    },
    issue,
  });
}

test('WPS grid detail preserves visible fields, ordered sort/group rules and typed selection filters', () => {
  const views = convert([{
    id: 'B', name: '表格视图', type: 'Grid', records_count: 3, is_personal: false,
    order_fields: ['E', 'B'], height: 'Tall',
    fields_attribute: [{ field: '数量', hidden: true }, { field: '名称', hidden: false }],
    filter: { mode: 'And', conditions: [
      { field: '状态', criteria: { op: 'Intersected', values: [{ type: 'SelectItem', value: 'B' }, { type: 'SelectItem', value: 'C' }] } },
      { field: '数量', criteria: { op: 'GreaterEqu', values: [{ type: 'Text', value: '10' }] } },
    ] },
    sort: { auto_sort: true, conditions: [{ field: '数量', is_ascending: false }, { field: '名称', is_ascending: true }] },
    group: { conditions: [{ field: '状态', is_ascending: true, unit: 'Text' }, { field: '名称', is_ascending: false, unit: 'Text' }] },
  }]);
  const document = createSmartDocument();
  Object.assign(document.tables[0], { fields, views, records: [
    { id: 'r1', values: { title: '甲', status: '未开始', quantity: 10 } },
    { id: 'r2', values: { title: '乙', status: '进行中', quantity: 20 } },
    { id: 'r3', values: { title: '丙', status: '已完成', quantity: 30 } },
  ] });
  const { view, fields: visible, records, groups } = projectSmartTable(normalizeSmartDocument(document));
  assert.equal(view.id, 'v_B');
  assert.equal(view.options.rowHeight, 'comfortable');
  assert.deepEqual(visible.map(field => field.id), ['status', 'title', 'date']);
  assert.deepEqual(view.options.sorts, [{ fieldId: 'quantity', direction: 'desc' }, { fieldId: 'title', direction: 'asc' }]);
  assert.deepEqual(records.map(record => record.id), ['r2', 'r1']);
  assert.deepEqual(groups.map(group => group.children[0].fieldId), ['title', 'title']);
});

test('source view order survives and board grouping uses the configured single-select column', () => {
  const issues = [];
  const views = convert([
    { id: 'K', name: '看板', type: 'Kanban', group: { conditions: [{ field: 'E', is_ascending: true, unit: 'Text' }] } },
    { id: 'G', name: '表格', type: 'Grid' },
    { id: 'C', name: '日历', type: 'Calendar' },
    { id: 'A', name: '甘特', type: 'Gantt' },
    { id: 'P', name: '画册', type: 'Gallery' },
    { id: 'F', name: '表单', type: 'Form' },
    { id: 'Q', name: '查询', type: 'Query' },
    { id: 'X', name: '个人视图', type: 'Grid', is_personal: true },
  ], message => issues.push(message));
  assert.deepEqual(views.map(view => [view.id, view.type]), [
    ['v_K', 'kanban'], ['v_G', 'grid'], ['v_C', 'calendar'], ['v_A', 'gantt'], ['v_P', 'gallery'], ['v_F', 'form'],
  ]);
  assert.equal(views[0].options.groupFieldId, 'status');
  for (const term of ['日历', '甘特', '表单', 'Query', '个人视图']) assert.ok(issues.some(message => message.includes(term)), term);
});

test('WPS view preserves its inactive sort conditions and reports unsupported config separately', () => {
  const issues = [];
  const [view] = convert([{
    id: 'B', name: '表格视图', type: 'Grid', widths: [100, 200],
    filter: { mode: 'And', conditions: [
      { field: '数量', criteria: { op: 'Greater', values: [{ type: 'Text', value: '1' }] } },
      { field: '日期', criteria: { op: 'Equals', values: [{ type: 'DynamicSimple', dynamic_type: 'thisMonth' }] } },
    ] },
    sort: { auto_sort: false, conditions: [{ field: '名称', is_ascending: true }] },
    group: { conditions: [{ field: '日期', is_ascending: true, unit: 'Month' }] },
  }], message => issues.push(message));
  assert.deepEqual(view.options, {
    filterMode: 'and', filters: [
      { fieldId: 'quantity', operator: 'gt', value: 1 },
      { fieldId: 'date', operator: 'eq', value: { relativeDate: 'thisMonth' } },
    ],
    autoSort: false, sorts: [{ fieldId: 'title', direction: 'asc' }],
  });
  assert.equal(issues.length, 2);
  for (const term of ['widths', 'Month']) assert.ok(issues.some(message => message.includes(term)), term);
});

test('unknown field references and valueless select filter operands can stop strict import', () => {
  assert.throws(() => convert([{ id: 'B', name: '表格视图', type: 'Grid', fields_attribute: [{ field: '未知', hidden: true }] }]), /字段不存在/);
  assert.throws(() => convert([{ id: 'B', name: '表格视图', type: 'Grid', filter: { conditions: [
    { field: '状态', criteria: { op: 'Intersected', values: [{ type: 'SelectItem' }] } },
  ] } }]), /SelectItem/);
});

test('known settings survive alongside an unmapped setting in a view configuration', () => {
  const issues = [];
  const [view] = convert([{
    id: 'B', name: '表格视图', type: 'Grid',
    view_setting: {
      view_setting_method: 'cover',
      widths: [100],
      filter: { mode: 'Or', conditions: [{ field: '数量', criteria: { op: 'NotEmpty' } }] },
    },
  }], message => issues.push(message));
  assert.deepEqual(view.options, { filterMode: 'or', filters: [{ fieldId: 'quantity', operator: 'notEmpty' }] });
  assert.ok(issues.some(message => message.includes('widths')));
});

test('WPS inclusive date view filters preserve both fixed boundaries and their OR grouping', () => {
  const [view] = convert([{ id: 'B', name: '日期范围', type: 'Grid', filter: {
    mode: 'Or', conditions: [
      { field: '日期', criteria: { op: 'GreaterEquAndLessEqu', values: [
        { type: 'Text', value: '2024/2/29 09:00:00' }, { type: 'Text', value: '2024/3/1' },
      ] } },
      { field: '名称', criteria: { op: 'Equals', values: [{ type: 'Text', value: '例外' }] } },
    ],
  } }]);
  assert.deepEqual(view.options.filters, [
    { fieldId: 'date', operator: 'between', value: { min: '2024-02-29T09:00:00', max: '2024-03-01' } },
    { fieldId: 'title', operator: 'eq', value: '例外' },
  ]);

  const document = createSmartDocument();
  Object.assign(document.tables[0], { fields, views: [view], records: [
    { id: 'early', values: { title: '早于范围', date: '2024-02-29T08:59:59' } },
    { id: 'first', values: { title: '起始秒', date: '2024-02-29T09:00:00' } },
    { id: 'last', values: { title: '末日最后一秒', date: '2024-03-01T23:59:59' } },
    { id: 'late', values: { title: '晚于范围', date: '2024-03-02' } },
    { id: 'exception', values: { title: '例外', date: '2024-03-02' } },
  ] });
  const reopened = normalizeSmartDocument(JSON.parse(JSON.stringify(document)));
  assert.deepEqual(projectSmartTable(reopened).records.map(record => record.id), ['first', 'last', 'exception']);
});

test('WPS closed numeric view intervals preserve raw bounds and include both endpoints', () => {
  const numericFields = [
    { id:'quantity', title:'数量', type:'number' },
    { id:'money', title:'金额', type:'currency' },
    { id:'rating', title:'等级', type:'rating' },
    { id:'progress', title:'进度', type:'progress' },
  ];
  const endpoints = [['-1.2e-2', '3.125'], ['-15.5', '0'], ['1', '4'], ['10', '80']];
  const [view] = viewConversion.convertWpsViews([{
    id:'R', name:'区间', type:'Grid', filter:{ mode:'And', conditions:numericFields.map(({ id }, index) => ({
      field:id, criteria:{ op:'GreaterEquAndLessEqu', values:endpoints[index].map(value => ({ type:'Text', value })) },
    })) },
  }], { fields:numericFields, fieldId:id => id, viewId:id => id, issue:assert.fail });
  assert.deepEqual(view.options.filters, numericFields.map(({ id }, index) => ({
    fieldId:id, operator:'between', value:{ min:Number(endpoints[index][0]), max:Number(endpoints[index][1]) },
  })));

  const document = createSmartDocument();
  Object.assign(document.tables[0], { fields:[fields[0], ...numericFields], views:[view], records:[
    { id:'min', values:{ title:'下限', quantity:-0.012, money:-15.5, rating:1, progress:10 } },
    { id:'max', values:{ title:'上限', quantity:3.125, money:0, rating:4, progress:80 } },
    { id:'outside', values:{ title:'超过端点', quantity:3.1251, money:0, rating:4, progress:80 } },
    { id:'empty', values:{ title:'金额空白', quantity:0, rating:2, progress:40 } },
  ] });
  const reopened = normalizeSmartDocument(JSON.parse(JSON.stringify(document)));
  assert.deepEqual(projectSmartTable(reopened).records.map(record => record.id), ['min', 'max']);
});

test('WPS invalid numeric range endpoints leave the whole filter group unimported', () => {
  const textBound = value => ({ type:'Text', value });
  const zero = textBound('0');
  for (const [values, reason] of [
    [[zero], /两个/],
    [[zero, textBound('')], /有效数字/],
    [[zero, textBound('10%')], /有效数字/],
    [[zero, textBound('9007199254740993')], /精确/],
    [[zero, textBound('1e900')], /有效数字/],
    [[zero, { ...textBound('1'), dynamic_type:'today' }], /静态/],
    [[zero, textBound('-1')], /下限不能大于上限/],
  ]) {
    const messages = [];
    const [view] = convert([{
      id:'R', name:'数值区间', type:'Grid', filter:{ mode:'Or', conditions:[
        { field:'名称', criteria:{ op:'Equals', values:[textBound('例外')] } },
        { field:'数量', criteria:{ op:'GreaterEquAndLessEqu', values } },
      ] },
    }], message => messages.push(message));
    assert.deepEqual(view.options, {});
    assert.equal(messages.length, 1);
    assert.match(messages[0], /视图“数值区间”.*字段「数量」/u);
    assert.match(messages[0], reason);
  }
});

test('WPS automatic timestamp ranges compare full Shanghai timestamps at both boundaries', () => {
  const metadata = [
    { id: 'created', title: '创建时间', type: 'createdAt', timeFormat: 'HH:mm:ss' },
    { id: 'updated', title: '最后修改时间', type: 'updatedAt' },
  ];
  const [view] = viewConversion.convertWpsViews([{
    id: 'B', name: '自动时间范围', type: 'Grid', filter: { conditions: metadata.map(field => ({
      field: field.id, criteria: { op: 'GreaterEquAndLessEqu', values: [
        { type: 'Text', value: '2024-02-29T09:00:00' }, { type: 'Text', value: '2024/2/29 10:00:00' },
      ] },
    })) },
  }], { fields: metadata, fieldId: id => id, viewId: id => id, issue: assert.fail });
  const document = createSmartDocument();
  Object.assign(document.tables[0], { fields: [fields[0], ...metadata], views: [view], records: [
    { id: 'inside', createdAt: '2024-02-29T01:00:00Z', updatedAt: '2024-02-29T02:00:00Z', values: { title: '包含边界' } },
    { id: 'previous', createdAt: '2024-02-28T01:00:00Z', updatedAt: '2024-02-29T02:00:00Z', values: { title: '前日同时刻' } },
    { id: 'late', createdAt: '2024-02-29T01:00:00Z', updatedAt: '2024-02-29T02:00:01Z', values: { title: '晚一秒' } },
    { id: 'missing', createdAt: '2024-02-29T01:00:00Z', values: { title: '没有修改时间' } },
  ] });
  const reopened = normalizeSmartDocument(JSON.parse(JSON.stringify(document)));
  assert.deepEqual(projectSmartTable(reopened).records.map(record => record.id), ['inside']);
});

test('WPS inclusive date view filters name the failing field and reject the whole group', () => {
  const dates = [
    { id: 'start', title: '开始日期', type: 'date' },
    { id: 'finish', title: '截止日期', type: 'date' },
  ];
  const start = { type: 'Text', value: '2024/2/29 09:00:00' };
  const end = { type: 'Text', value: '2024/3/1' };
  for (const [values, expected] of [
    [[start], /两个/],
    [[start, end, end], /不超过 2/],
    [[start, { ...end, value: '2024/2/30' }], /日期无效/],
    [[end, start], /下限不能晚于上限/],
    [[start, { ...end, dynamic_type: 'Today' }], /静态/],
  ]) {
    const issues = [];
    const [view] = viewConversion.convertWpsViews([{ id: 'B', name: '日期范围', type: 'Grid', filter: { mode: 'Or', conditions: [
      { field: 'D', criteria: { op: 'GreaterEquAndLessEqu', values: [start, end] } },
      { field: 'F', criteria: { op: 'GreaterEquAndLessEqu', values } },
    ] } }], {
      fields: dates, fieldId: ref => ({ D: 'start', F: 'finish' })[ref], viewId: id => id,
      issue: message => issues.push(message),
    });
    assert.deepEqual(view.options, {});
    assert.equal(issues.length, 1);
    assert.match(issues[0], /视图“日期范围”.*字段「截止日期」/u);
    assert.match(issues[0], expected);
  }
});

test('contact conditions keep source account IDs for membership instead of display names', () => {
  const [view] = viewConversion.convertWpsViews([{
    id: 'B', name: '表格视图', type: 'Grid', filter: { conditions: [
      { field: 'B', criteria: { op: 'Intersected', values: [{ type: 'Contact', value: 'user_001' }] } },
    ] },
  }], {
    fields: [{ id: 'owner', title: '联系人', type: 'contact' }],
    fieldId: () => 'owner', viewId: id => id, issue: assert.fail,
  });
  assert.deepEqual(view.options.filters, [{ fieldId: 'owner', operator: 'in', value: ['user_001'] }]);
});

test('dynamic WPS contact operands fail explicitly even when an ID has been returned', () => {
  assert.throws(() => viewConversion.convertWpsViews([{
    id: 'B', name: '表格视图', type: 'Grid', filter: { conditions: [
      { field: 'B', criteria: { op: 'Equals', values: [{ type: 'Contact', value: 'user_001', dynamic_type: 'CurrentUser' }] } },
    ] },
  }], {
    fields: [{ id: 'author', title: '创建人', type: 'createdBy' }],
    fieldId: () => 'author', viewId: id => id, issue: assert.fail,
  }), /动态/);
});
