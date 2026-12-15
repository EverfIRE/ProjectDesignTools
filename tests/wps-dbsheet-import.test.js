import test from 'node:test';
import assert from 'node:assert/strict';
import { parseStandaloneResourceFile, exportStandaloneResource } from '../public/resource-import.js';
import { formatSmartValue, projectSmartTable } from '../public/core/smart-document-query.js';
import { applySmartDocumentOperations } from '../public/core/smart-document.js';
import { planFieldBatch } from '../public/smart-document-batch.js';
import { createLocalProject } from '../public/wiki-demo.js';
import { prepareLocalBackup, readProjectBackup } from '../public/project-transfer.js';
import { pageToMarkdown } from '../public/wiki-render.js';
import { importMarkdown } from '../public/wiki-import.js';

function fixture() {
  const grid = { id: 'grid', name: '原始顺序', type: 'Grid', records_count: 2 };
  const descending = {
    id: 'rank', name: '数量降序', type: 'Grid', records_count: 2,
    sort: { auto_sort: true, conditions: [{ field: 'qty', is_ascending: false }] },
    fields_attribute: [{ field: 'name', hidden: true }, { field: 'qty', hidden: false }],
  };
  const sheet = {
    id: 7, name: '主表', sheet_type: 'xlEtDataBaseSheet', primary_field_id: 'name', records_count: 2,
    fields: [{ id:'name', name:'事项', type:'MultiLineText' }, { id:'qty', name:'数量', type:'Number' }],
    views: [grid, descending]
  };
  return {
    format:'wenshu-wps-dbsheet-snapshot', version:1, name:'迁移测试',
    schema: { sheets: [sheet, { id:8, name:'空表', sheet_type:'xlEtDataBaseSheet', primary_field_id:'name', records_count:0, fields:[sheet.fields[0]], views:[{...grid, records_count:0}] }] },
    recordsBySheet: {
      7: [
        { id:'r2', fields:'{"name":"保留 \\n 换行","qty":0}', creator:'author', created_time:'2026-11-18T01:00:00Z' },
        { id:'r1', fields:'{"name":"另一个事项","qty":3}' }
      ], 8: []
    },
    recordIdsByView: { 7: { grid:['r2','r1'], rank:['r1','r2'] }, 8: { grid:[] } },
  };
}

function parse(snapshot) {
  return parseStandaloneResourceFile('wps.snapshot.json', JSON.stringify(snapshot));
}

test('WPS V7 imports Rating limits from both published field definition shapes', async () => {
  const snapshot = fixture();
  const rating = { id: 'Hj', name: '等级', type: 'Rating', data: { max_value: 5 } };
  snapshot.schema.sheets[0].fields.push(rating);
  const [row] = snapshot.recordsBySheet[7];
  row.fields = JSON.stringify({ ...JSON.parse(row.fields), Hj: 3 });
  const documented = parse(snapshot);
  assert.equal(documented.smartTable.tables[0].fields.at(-1).ratingMaximum, 5);

  rating.data = { max_value: 4 };
  const resource = parse(snapshot);
  for (const data of [{ max: 4 }, { max: 4, max_value: 4 }]) {
    rating.data = data;
    assert.deepEqual(parse(snapshot).smartTable, resource.smartTable);
  }
  const standalone = parseStandaloneResourceFile('rating.json', exportStandaloneResource(resource));
  const { blob } = await prepareLocalBackup({ project: { ...createLocalProject(), resources: [resource] }, assets: [] });
  const restored = (await readProjectBackup(blob)).project.resources[0];
  for (const { smartTable } of [standalone, restored]) {
    const { fields, records } = smartTable.tables[0];
    assert.equal(fields.at(-1).ratingMaximum, 4);
    assert.equal(records[0].values.Hj, 3);
    assert.equal(records[1].values.Hj ?? null, null);
  }

  for (const data of [{ max_value: 0 }, { max_value: 6 }, { max_value: '4' }, { max_value: null }, { max: 3, max_value: 4 }]) {
    rating.data = data;
    assert.throws(() => parse(snapshot), /等级.*max_value/u);
  }
  rating.data = { max_value: 2 };
  assert.throws(() => parse(snapshot), /等级/u);
});

test('WPS date filters keep documented relative operands and verify at snapshot capture time', async () => {
  const snapshot = fixture();
  snapshot.capturedAt = '2027-01-03T16:00:00.000Z';
  const sheet = snapshot.schema.sheets[0];
  sheet.fields.push({ id:'date', name:'计划日期', type:'Date', data:{ number_format:'yyyy/m/d hh:mm:ss;@' } });
  for (const [row, date] of snapshot.recordsBySheet[7].map((row, index) => [row, ['2027/1/3 23:59:59', '2027/1/4 00:00:00'][index]])) {
    row.fields = JSON.stringify({ ...JSON.parse(row.fields), date });
  }
  const rule = (op, operand) => ({ field:'date', criteria:{ op, values:[operand] } });
  const cases = [
    ['Today', 'Equals', { type:'DynamicSimple', dynamicType:'TODAY' }, 'eq', 'today', ['r1']],
    ['ThisWeek', 'Equals', { type:'DynamicSimple', dynamic_type:'thisWeek' }, 'eq', 'thisWeek', ['r1']],
    ['LastWeek', 'Equals', { type:'DynamicSimple', dynamic_type:'lastWeek' }, 'eq', 'lastWeek', ['r2']],
    ['Recent', 'Equals', { type:'DynamicSimple', dynamicType:'last7Days' }, 'eq', 'last7Days', ['r2', 'r1']],
    ['AfterYesterday', 'Greater', { type:'DynamicSimple', dynamicType:'yesterday' }, 'gt', 'yesterday', ['r1']],
    ['BeforeToday', 'Less', { type:'DynamicSimple', dynamicType:'today' }, 'lt', 'today', ['r2']],
  ];
  for (const [id, op, operand, , , ids] of cases) {
    sheet.views.push({ id, name:id, type:'Grid', records_count:ids.length, filter:{ conditions:[rule(op, operand)] } });
    snapshot.recordIdsByView[7][id] = ids;
  }
  const resource = parse(snapshot);
  const { blob } = await prepareLocalBackup({ project:{ ...createLocalProject(), resources:[resource] }, assets:[] });
  const document = (await readProjectBackup(blob)).project.resources[0].smartTable;
  const ids = (viewId, now) => projectSmartTable(document, { viewId, now:Date.parse(now) }).records.map(record => record.id);
  for (const [viewId, , , operator, relativeDate, expected] of cases) {
    assert.deepEqual(document.tables[0].views.find(view => view.id === viewId).options.filters,
      [{ fieldId:'date', operator, value:{ relativeDate } }]);
    assert.deepEqual(ids(viewId, snapshot.capturedAt), expected);
  }
  assert.deepEqual(ids('Today', '2027-01-02T16:00:00Z'), ['r2']);
  snapshot.recordIdsByView[7].Today = ['r2'];
  assert.throws(() => parse(snapshot), /Today.*记录或顺序/u);
  snapshot.recordIdsByView[7].Today = ['r1'];
  assert.throws(() => parse({ ...snapshot, capturedAt:'2027-02-29T00:00:00Z' }), /采集时点/u);
  for (const [op, operand] of [
    ['Less', { type:'DynamicSimple', dynamicType:'lastWeek' }],
    ['GreaterEqu', { type:'DynamicSimple', dynamicType:'today' }],
    ['Equals', { type:'DynamicSimple', dynamicType:'last7Days', dynamic_type:'last30Days' }],
    ['Equals', { type:'DynamicSimple', dynamicType:'today', value:'2027/1/4' }],
    ['Equals', { type:'DynamicSimple', dynamicType:'past7Days' }],
    ['Equals', { type:'DynamicSimple', dynamicType:'unknown' }],
  ]) {
    sheet.views.at(-1).filter.conditions = [rule(op, operand)];
    assert.throws(() => parse(snapshot), /BeforeToday.*相对日期/u);
  }
  sheet.views.at(-1).filter.conditions = [{
    ...rule('Equals', { type:'DynamicSimple', dynamicType:'today' }), field:'name',
  }];
  assert.throws(() => parse(snapshot), /BeforeToday.*相对日期/u);
});

test('WPS imported numeric intervals survive backup and require the same visible record IDs', async () => {
  const snapshot = fixture();
  const view = {
    id:'interval', name:'低库存区间', type:'Grid', records_count:1,
    filter:{ conditions:[{ field:'qty', criteria:{ op:'GreaterEquAndLessEqu',
      values:[{ type:'Text', value:'-0.5' }, { type:'Text', value:'0' }],
    } }] },
  };
  snapshot.schema.sheets[0].views.push(view);
  snapshot.recordIdsByView[7].interval = ['r2'];
  const resource = parse(snapshot);
  const { blob } = await prepareLocalBackup({ project:{ ...createLocalProject(), resources:[resource] }, assets:[] });
  const { smartTable } = (await readProjectBackup(blob)).project.resources[0];
  assert.deepEqual(smartTable.tables[0].views.at(-1).options.filters,
    [{ fieldId:'qty', operator:'between', value:{ min:-0.5, max:0 } }]);
  assert.deepEqual(projectSmartTable(smartTable, { viewId:'interval' }).records.map(record => record.id), ['r2']);
  snapshot.recordIdsByView[7].interval = ['r1'];
  assert.throws(() => parse(snapshot), /低库存区间.*记录或顺序/u);
});

test('WPS V7 shortened date displays preserve precise defaults across resource and project copies', async () => {
  const snapshot = fixture();
  snapshot.schema.sheets[0].fields.push({ id:'day', name:'计划时间', type:'Date', data:{
    number_format:'mm/dd hh:mm;@', default_value_type:'Normal', default_value:'2024/2/29 09:12:53',
  } });
  for (const row of snapshot.recordsBySheet[7]) row.fields = JSON.stringify({ ...JSON.parse(row.fields), day:'2024/12/31 18:45:37' });
  const resource = parse(snapshot);
  const { blob } = await prepareLocalBackup({ project:{ ...createLocalProject(), resources:[resource] }, assets:[] });
  const standalone = parseStandaloneResourceFile('roundtrip.json', exportStandaloneResource(resource)).smartTable;
  const restored = (await readProjectBackup(blob)).project.resources[0].smartTable;
  for (const document of [standalone, restored]) {
    const added = applySmartDocumentOperations(document, [{ type:'record:add', tableId:'7', record:{ id:'r3' } }]);
    const field = added.tables[0].fields.find(item => item.id === 'day');
    assert.deepEqual(added.tables[0].records.map(record => record.values.day), ['2024-12-31T18:45:37', '2024-12-31T18:45:37', '2024-02-29T09:12:53']);
    assert.equal(formatSmartValue(field, added.tables[0].records[2].values.day), '02/29 09:12');
  }
  delete snapshot.schema.sheets[0].fields.at(-1).data.default_value;
  assert.throws(() => parse(snapshot), /计划时间.*默认值 default_value/u);
});

test('WPS V7 imports the explicit empty Normal date default as a blank default', async () => {
  const snapshot = fixture();
  const data = { default_value: '', default_value_type: 'Normal', number_format: 'yyyy/mm/dd' };
  snapshot.schema.sheets[0].fields.push({ id:'U', name:'日期2', type:'Date', data });
  const [row] = snapshot.recordsBySheet[7];
  row.fields = JSON.stringify({ ...JSON.parse(row.fields), U:'2024/12/31 18:45:37' });

  const resource = parse(snapshot);
  const standalone = parseStandaloneResourceFile('roundtrip.json', exportStandaloneResource(resource)).smartTable;
  const { blob } = await prepareLocalBackup({ project:{ ...createLocalProject(), resources:[resource] }, assets:[] });
  const restored = (await readProjectBackup(blob)).project.resources[0].smartTable;
  for (const document of [standalone, restored]) {
    const added = applySmartDocumentOperations(document, [{ type:'record:add', tableId:'7', record:{ id:'r3' } }]);
    const { fields, records } = added.tables[0];
    const field = fields.find(item => item.id === 'U');
    assert.equal(field.defaultValue, undefined);
    assert.equal(field.dateDefault, undefined);
    assert.deepEqual(records.map(record => record.values.U ?? null), ['2024-12-31T18:45:37', null, null]);
    assert.equal(formatSmartValue(field, records[0].values.U), '2024/12/31');
  }
  for (const invalid of [undefined, null, ' ', '2024/2/30', '2024/2/29 09:12:63']) {
    data.default_value = invalid;
    assert.throws(() => parse(snapshot), /日期2.*默认值 default_value/u);
  }
});

test('WPS V7 COUNTBLANK with an explicit row reference preserves the original result', () => {
  const snapshot = fixture();
  snapshot.schema.sheets[0].fields.push({
    id:'blank', name:'未填数量', type:'Formula', data:{ formula:'=COUNTBLANK([@数量])', value_type:'Fvt_number' },
  });
  for (const row of snapshot.recordsBySheet[7]) row.fields = JSON.stringify({ ...JSON.parse(row.fields), blank:0 });
  const resource = parse(snapshot);
  assert.equal(resource.smartTable.tables[0].fields.at(-1).formula, '=COUNTBLANK([@qty])');
  assert.deepEqual(projectSmartTable(resource.smartTable).records.map(row => row.values.blank), [0, 0]);
  snapshot.recordsBySheet[7][0].fields = JSON.stringify({ ...JSON.parse(snapshot.recordsBySheet[7][0].fields), blank:1 });
  assert.throws(() => parse(snapshot), /计算结果与 WPS 原始值不同/);
});

test('WPS V7 Contact retains explicit notification preferences across resource JSON and project ZIP', async () => {
  const snapshot = fixture();
  const [sheet] = snapshot.schema.sheets;
  sheet.fields.push(
    { id: 'enabled', name: '开启通知', type: 'Contact', data: { notice_new_contact: true } },
    { id: 'disabled', name: '关闭通知', type: 'Contact', data: { notice_new_contact: false } },
    { id: 'unspecified', name: '未指定通知', type: 'Contact' },
  );
  const row = snapshot.recordsBySheet[7][0];
  row.fields = JSON.stringify({
    ...JSON.parse(row.fields),
    enabled: [{ id: 'p1', nickname: '执行人' }],
  });
  const resource = parse(snapshot);
  const [table] = resource.smartTable.tables;
  assert.deepEqual(table.fields.slice(-3).map(field => field.noticeNewContact), [true, false, undefined]);
  assert.equal(Object.hasOwn(table.fields.at(-1), 'noticeNewContact'), false);
  assert.deepEqual(table.records[0].values.enabled, [{ id: 'p1', name: '执行人' }]);
  assert.deepEqual(parseStandaloneResourceFile('roundtrip.json', exportStandaloneResource(resource)).smartTable, resource.smartTable);
  const { blob } = await prepareLocalBackup({ project: { ...createLocalProject(), resources: [resource] }, assets: [] });
  assert.deepEqual((await readProjectBackup(blob)).project.resources[0].smartTable, resource.smartTable);
  for (const invalid of ['false', 0, null]) {
    sheet.fields.at(-1).data = { notice_new_contact: invalid };
    assert.throws(() => parse(snapshot), /未指定通知.*notice_new_contact/);
  }
});

test('WPS V7 Contact preserves the dynamic creator default from a GetField response', async () => {
  const snapshot = fixture();
  snapshot.schema.sheets[0].fields.push({
    id: 'owner', name: '创建记录的人', type: 'Contact', data: {
      default_value_type: 'RecordCreator',
      default_value_array: [{ id: 'sample-person', nick_name: '响应示例', avatar: 'https://example.test/person.png', company_id: 'sample-company' }],
      multiple_contacts: true,
      notice_new_contact: false,
    },
  });
  const resource = parse(snapshot);
  const table = resource.smartTable.tables[0];
  assert.equal(table.fields.at(-1).contactDefault, 'recordCreator');
  assert.equal(table.fields.at(-1).defaultValue, undefined);
  assert.equal(table.fields.at(-1).noticeNewContact, false);
  assert.deepEqual(table.records.map(record => record.values.owner ?? null), [null, null]);

  const restoredJSON = parseStandaloneResourceFile('contact.json', exportStandaloneResource(resource));
  const { blob } = await prepareLocalBackup({ project: { ...createLocalProject(), resources: [resource] }, assets: [] });
  const restoredZip = (await readProjectBackup(blob)).project.resources[0];
  const add = { type: 'record:add', tableId: table.id, record: { id: 'next', values: { name: '下一条' } } };
  const creator = { id: 'current-creator', name: '当前创建人' };
  for (const { smartTable } of [restoredJSON, restoredZip]) {
    assert.deepEqual(smartTable, resource.smartTable);
    const identified = applySmartDocumentOperations(smartTable, [add], { actorContact: creator });
    assert.deepEqual(identified.tables[0].records.at(-1).values.owner, [creator]);
    const anonymous = applySmartDocumentOperations(smartTable, [add], { actor: '本地用户' });
    assert.equal(anonymous.tables[0].records.at(-1).values.owner, null);
  }
});

test('WPS V7 Currency retains amounts and masks across resource and project backups', async () => {
  const snapshot = fixture();
  const sheet = snapshot.schema.sheets[0];
  sheet.fields.push(
    { id: 'usd', name: '美元', type: 'Currency', data: { number_format: '$#,##0.000_ ' } },
    { id: 'eur', name: '欧元', type: 'Currency', data: { number_format: '€#,##0.0' } },
    { id: 'legacy', name: '早期金额', type: 'Currency', data: { number_format: '#,##0.00' } },
  );
  for (const [index, record] of snapshot.recordsBySheet[7].entries()) {
    const amounts = index === 0 ? { usd: 125, eur: -1025.54, legacy: 75 } : { usd: 1234.0017, eur: 0, legacy: 0 };
    record.fields = JSON.stringify({ ...JSON.parse(record.fields), ...amounts });
  }
  const resource = parse(snapshot), doc = resource.smartTable, [table] = doc.tables;
  const [usd, eur, legacy] = table.fields.slice(-3);
  assert.deepEqual(usd.currencyFormat, { code: 'USD', decimalPlaces: 3 });
  assert.deepEqual(eur.currencyFormat, { code: 'EUR', decimalPlaces: 1 });
  assert.equal(legacy.currencyFormat, undefined);
  assert.deepEqual(table.records.map(row => [row.values.usd, row.values.eur, row.values.legacy]), [
    [125, -1025.54, 75], [1234.0017, 0, 0],
  ]);
  assert.deepEqual([formatSmartValue(usd, 125), formatSmartValue(usd, 1234.0017), formatSmartValue(eur, -1025.54)],
    ['$125.000', '$1,234.002', '-€1,025.5']);
  const markdown = pageToMarkdown({ title: '报价', blocks: [{ id: 'prices', type: 'smartTable', smartTable: doc }] });
  assert.match(markdown, /\| 1234\\\.0017 \|/u);
  assert.deepEqual(importMarkdown(markdown, '报价.md', createLocalProject()).page.blocks[0].smartTable, doc);
  const standalone = parseStandaloneResourceFile('roundtrip.json', exportStandaloneResource(resource));
  const { blob } = await prepareLocalBackup({ project: { ...createLocalProject(), resources: [resource] }, assets: [] });
  const backup = await readProjectBackup(blob);
  assert.deepEqual(standalone.smartTable, doc);
  assert.deepEqual(backup.project.resources[0].smartTable, doc);
});

test('WPS V7 Currency diagnoses ambiguous symbols and masks whose display cannot be preserved', () => {
  const snapshot = fixture(), sheet = snapshot.schema.sheets[0];
  const amount = { id: 'amount', name: '金额', type: 'Currency', data: {} };
  sheet.fields.push(amount);
  for (const mask of ['¥#,##0.00_ ', '￥#,##0.00_ ', '$0.000_ ', '$#,##0.0000_ ', '$#,##0.00;[红色]($#,##0.00)']) {
    amount.data.number_format = mask;
    assert.throws(() => parse(snapshot), /金额.*number_format/u);
  }
  amount.data.number_format = '$#,##0.000_ ';
  const record = snapshot.recordsBySheet[7][0];
  record.fields = JSON.stringify({ ...JSON.parse(record.fields), amount: '$125.000' });
  assert.throws(() => parse(snapshot), /记录 r2.*金额.*有限数字/u);
});

test('WPS V7 Percent and Percentage keep raw ratios, formula calculations and display precision after restore', async () => {
  const snapshot = fixture();
  snapshot.schema.sheets[0].fields.push(
    { id: 'rate', name: '完成比例', type: 'Percent', data: { number_format: '0.00%' } },
    { id: 'otherRate', name: '另一个比例', type: 'Percentage', data: { number_format: '0.00%' } },
    { id: 'doubleRate', name: '计算列', type: 'Formula', data: { formula: '=[完成比例]+[另一个比例]', number_format: '0.00%', value_type: 'Fvt_number' } },
  );
  const [first, second] = snapshot.recordsBySheet[7];
  first.fields = JSON.stringify({ ...JSON.parse(first.fields), rate: 0.1234, otherRate: 0.1234, doubleRate: 0.2468 });
  second.fields = JSON.stringify({ ...JSON.parse(second.fields), rate: 98, otherRate: 98, doubleRate: 196 });
  const resource = parse(snapshot), doc = resource.smartTable;
  const { blob } = await prepareLocalBackup({ project: { ...createLocalProject(), resources: [resource] }, assets: [] });
  const restored = (await readProjectBackup(blob)).project.resources[0].smartTable;
  assert.deepEqual(restored, doc);
  assert.deepEqual(parseStandaloneResourceFile('roundtrip.json', exportStandaloneResource(resource)).smartTable, doc);
  const { fields, records } = projectSmartTable(restored);
  for (const fieldId of ['rate', 'otherRate']) {
    const rate = fields.find(field => field.id === fieldId);
    assert.equal(rate.percentPrecision, 2);
    assert.deepEqual(records.map(row => row.values[fieldId]), [0.1234, 98]);
    assert.deepEqual(records.map(row => formatSmartValue(rate, row.values[fieldId])), ['12.34%', '9800.00%']);
  }
  assert.deepEqual(records.map(row => row.values.doubleRate), [0.2468, 196]);
  snapshot.schema.sheets[0].fields.find(field => field.id === 'rate').data.number_format = '0.00000%';
  assert.throws(() => parse(snapshot), /完成比例.*number_format/u);
  snapshot.schema.sheets[0].fields.find(field => field.id === 'rate').data.number_format = '0.00%';
  first.fields = JSON.stringify({ ...JSON.parse(first.fields), rate: '12.34%' });
  assert.throws(() => parse(snapshot), /完成比例.*有限数字/u);
});

const image = {
  uploadId: 'a101', fileName: '施工照片.png', size: 3128, source: 'Cloud', type: 'image/png',
  linkUrl: 'https://kdocs.cn/l/abcdefW1', imgSize: '40*50',
};
const report = {
  uploadId: 'a102', fileName: '进度检查.pdf', size: 4096, source: 'Cloud', type: 'application/pdf',
  linkUrl: 'https://365.kdocs.cn/l/abcdefW2',
};

function fixtureWithAttachments(files, data = { only_upload_by_camera: true }) {
  const snapshot = fixture();
  snapshot.schema.sheets[0].fields.push({ id: 'files', name: '附件', type: 'Attachment', data });
  for (const [index, record] of snapshot.recordsBySheet[7].entries()) {
    record.fields = JSON.stringify({ ...JSON.parse(record.fields), files: index ? [] : files });
  }
  return snapshot;
}

test('WPS snapshot imports both tables, stable IDs, exact values and matching view projections', () => {
  const snapshot = fixture(), resource = parse(snapshot), document = resource.smartTable;
  assert.equal(resource.name, '迁移测试');
  assert.deepEqual(document.tables.map(t => [t.id,t.title,t.records.length]), [['7','主表',2],['8','空表',0]]);
  assert.deepEqual(document.tables[0].records[0], { id:'r2', values:{ name:'保留 \n 换行',qty:0 }, createdAt:'2026-11-18T01:00:00Z', createdBy:{ id:'author' } });
  for (const table of document.tables) for (const view of table.views) {
    assert.deepEqual(projectSmartTable(document,{tableId:table.id,viewId:view.id}).records.map(r=>r.id), snapshot.recordIdsByView[table.id][view.id]);
  }
  assert.deepEqual(projectSmartTable(document,{tableId:'7',viewId:'rank'}).fields.map(field=>field.id), ['qty']);
  assert.deepEqual(parseStandaloneResourceFile('roundtrip.json',exportStandaloneResource(resource)).smartTable, document);
});

test('WPS import refuses record loss, orphan data, wrong view membership, and unsupported objects', () => {
  const incomplete = fixture();
  incomplete.recordsBySheet[7].pop();
  assert.throws(() => parse(incomplete), /主表.*记录数/);
  const orphan = fixture();
  orphan.recordsBySheet[10] = [];
  assert.throws(() => parse(orphan), /未声明的数据表/);
  const mismatched = fixture();
  mismatched.recordIdsByView[7].rank.reverse();
  assert.throws(() => parse(mismatched), /数量降序.*顺序/);
  const unsupported = fixture();
  unsupported.schema.sheets[1].sheet_type = 'xlEtFlexPaperSheet';
  assert.throws(() => parse(unsupported), /空表.*xlEtFlexPaperSheet/);
});

test('WPS V7 imports dashboard names and order for sheet formulas across resource and project copies', async () => {
  const snapshot = fixture();
  const [main, empty] = snapshot.schema.sheets;
  const dashboard = (id, name) => ({ id, name, sheet_type: 'xlDbDashBoardSheet' });
  snapshot.schema.sheets = [dashboard(20, '总览'), main, dashboard(21, '图表甲'), dashboard(22, '图表乙'), empty, dashboard(23, '尾部')];
  main.fields.push(
    { id: 'sheetpos', name: '数据表顺序', type: 'Formula', data: { formula: '=SHEET()', value_type: 'Fvt_number' } },
    { id: 'sheetnames', name: '名称顺序', type: 'Formula', data: { formula: '=TEXTJOIN("~",TRUE,SHEETSNAME())', value_type: 'Fvt_Text' } },
  );
  const names = '总览~主表~图表甲~图表乙~空表~尾部';
  for (const row of snapshot.recordsBySheet[7]) row.fields = JSON.stringify({ ...JSON.parse(row.fields), sheetpos: 2, sheetnames: names });
  const warnings = [];
  const resource = parseStandaloneResourceFile('mixed.snapshot.json', JSON.stringify(snapshot), { onWarning: warning => warnings.push(warning) });
  const document = resource.smartTable;
  assert.ok(warnings.some(warning => /4 个 WPS 仪表盘.*图表内容/u.test(warning)));
  assert.deepEqual(document.tables.map(table => table.id), ['7', '8']);
  assert.deepEqual(document.formulaDashboards, [
    { title: '总览' },
    { title: '图表甲', afterTableId: '7' },
    { title: '图表乙', afterTableId: '7' },
    { title: '尾部', afterTableId: '8' },
  ]);
  assert.deepEqual(projectSmartTable(document).records.map(({ values }) => [values.sheetpos, values.sheetnames]), [[2, names], [2, names]]);
  const { blob } = await prepareLocalBackup({ project: { ...createLocalProject(), resources: [resource] }, assets: [] });
  assert.deepEqual(parseStandaloneResourceFile('roundtrip.json', exportStandaloneResource(resource)).smartTable, document);
  assert.deepEqual((await readProjectBackup(blob)).project.resources[0].smartTable, document);
  const orphan = structuredClone(snapshot);
  orphan.recordsBySheet[20] = [];
  assert.throws(() => parse(orphan), /未声明的数据表.*20/u);
  const duplicate = structuredClone(snapshot);
  duplicate.schema.sheets[0].id = main.id;
  assert.throws(() => parse(duplicate), /WPS 表项源标识重复.*7/u);
});

test('WPS row metadata fields remain calculated and are checked against the exported record', () => {
  const snapshot = fixture();
  const table = snapshot.schema.sheets[0];
  table.fields.push(
    { id: 'opened', name: '创建时间', type: 'CreatedTime', data: { number_format: 'yyyy-mm-dd hh:mm;@' } },
    { id: 'changed', name: '最后修改时间', type: 'LastModifiedTime', data: { watch_all: true, number_format: 'yyyy/m/d hh:mm:ss;@' } },
    { id: 'editor', name: '最后修改人', type: 'LastModifiedBy', data: { watch_all: true } },
  );
  const row = snapshot.recordsBySheet[7][0];
  Object.assign(row, { last_modified_time: '2026-11-19T19:05:04Z', last_modified_by: 'actor_10' });
  const values = { ...JSON.parse(row.fields), opened: '2026-11-18 09:00', changed: '2026/11/20 03:05:04', editor: '测试编辑人' };
  row.fields = JSON.stringify(values);
  const resource = parse(snapshot);
  const [created, changed, editor] = resource.smartTable.tables[0].fields.slice(-3);
  assert.deepEqual([created, changed, editor].map(field => field.type), ['createdAt', 'updatedAt', 'updatedBy']);
  assert.deepEqual(created.dateFormat, { pattern: 'YYYY-MM-DD', showTime: true });
  assert.deepEqual(changed.dateFormat, { pattern: 'YYYY/M/D', showTime: true, showSeconds: true });
  const projected = projectSmartTable(resource.smartTable).records[0].values;
  assert.equal(projected.opened, row.created_time);
  assert.equal(projected.changed, row.last_modified_time);
  assert.deepEqual(projected.editor, { id: 'actor_10', name: '测试编辑人' });
  assert.equal(resource.smartTable.tables[0].records[0].values.opened, null);
  assert.deepEqual(parseStandaloneResourceFile('roundtrip.json', exportStandaloneResource(resource)).smartTable, resource.smartTable);

  row.fields = JSON.stringify({ ...values, changed: '2026/11/20 03:05:03' });
  assert.throws(() => parse(snapshot), /最后修改时间.*不一致/);
  row.fields = JSON.stringify(values);
  delete row.last_modified_time;
  assert.throws(() => parse(snapshot), /最后修改时间.*缺少.*元数据/);
});

test('WPS automatic time display masks retain full timestamps through calculation and JSON export', () => {
  const snapshot = fixture();
  const sheet = snapshot.schema.sheets[0];
  sheet.fields.push(
    { id: 'opened', name: '创建时间', type: 'CreatedTime', data: { number_format: 'hh:mm:ss;@' } },
    { id: 'changed', name: '最后修改时间', type: 'LastModifiedTime', data: { watch_all: true, number_format: '[$-409]h:mm:ss AM/PM;@' } },
    { id: 'year', name: '修改年份', type: 'Formula', data: { formula: '=IF(ISBLANK([@最后修改时间]),0,YEAR([@最后修改时间]))', value_type: 'Fvt_number' } },
  );
  const [row, second] = snapshot.recordsBySheet[7];
  row.last_modified_time = '2026-11-20T06:30:08Z';
  row.fields = JSON.stringify({ ...JSON.parse(row.fields), opened: '09:00:00', changed: '2:30:08 PM', year: 2026 });
  second.fields = JSON.stringify({ ...JSON.parse(second.fields), year: 0 });
  const resource = parse(snapshot);
  const reopened = parseStandaloneResourceFile('roundtrip.json', exportStandaloneResource(resource)).smartTable;
  const [created, changed] = reopened.tables[0].fields.slice(-3);
  const projected = projectSmartTable(reopened).records[0].values;
  assert.deepEqual([created.timeFormat, changed.timeFormat], ['HH:mm:ss', 'h:mm:ss AM/PM']);
  assert.deepEqual([projected.opened, projected.changed, projected.year], [row.created_time, row.last_modified_time, 2026]);
  assert.equal(formatSmartValue(created, projected.opened), '09:00:00');
  assert.equal(formatSmartValue(changed, projected.changed), '2:30:08 PM');
  delete row.last_modified_time;
  assert.throws(() => parse(snapshot), /最后修改时间.*缺少.*元数据/u);
});

test('WPS V7 original metadata timestamps import independently of the field display masks', () => {
  const snapshot = fixture();
  snapshot.schema.sheets[0].fields.push(
    { id: 'opened', name: '创建时间', type: 'CreatedTime', data: { number_format: 'yyyy-mm-dd hh:mm;@' } },
    { id: 'changed', name: '最后修改时间', type: 'LastModifiedTime', data: { watch_all: true, number_format: 'hh:mm:ss;@' } },
  );
  const [row] = snapshot.recordsBySheet[7];
  const timestamp = '2024-12-09T09:47:18Z';
  const original = '2024/12/09 17:47:18';
  const values = { ...JSON.parse(row.fields), opened: original, changed: original };
  Object.assign(row, { created_time: timestamp, last_modified_time: timestamp, fields: JSON.stringify(values) });

  const { smartTable } = parse(snapshot);
  const [created, changed] = smartTable.tables[0].fields.slice(-2);
  const projected = projectSmartTable(smartTable).records[0].values;
  assert.equal(projected.opened, timestamp);
  assert.equal(projected.changed, timestamp);
  assert.equal(formatSmartValue(created, projected.opened), '2024-12-09 17:47');
  assert.equal(formatSmartValue(changed, projected.changed), '17:47:18');

  row.fields = JSON.stringify({ ...values, changed: '2024/12/09 17:47:19' });
  assert.throws(() => parse(snapshot), /最后修改时间.*不一致/);
  row.last_modified_time = '2024-03-01T09:47:18Z';
  row.fields = JSON.stringify({ ...values, changed: '2024/02/30 17:47:18' });
  assert.throws(() => parse(snapshot), /最后修改时间.*日期无效/);
});

test('WPS metadata merges actor identities and preserves them in standalone JSON and project ZIP', async () => {
  const snapshot = fixture();
  const sheet = snapshot.schema.sheets[0];
  sheet.fields.push(
    { id: 'created', name: '创建人', type: 'CreatedBy' },
    { id: 'edited', name: '最后修改人', type: 'LastModifiedBy', data: { watch_all: true } },
    { id: 'edited_alt', name: '另一个修改人字段', type: 'LastModifiedBy' },
  );
  const [first, second] = snapshot.recordsBySheet[7];
  first.creator = '0080';
  first.last_modified_by = '0081';
  const avatarUrl = 'https://example.test/actor-81.png';
  const packed = { ...JSON.parse(first.fields), created: { id: '0080', nickName: '同名' }, edited: '编辑者', edited_alt: { id: '0081', nickName: '编辑者', avatar: avatarUrl } };
  first.fields = JSON.stringify(packed);
  second.fields = JSON.stringify({ ...JSON.parse(second.fields), created: { id: '0091', nickName: '同名' }, edited: '早期文本作者' });
  const resource = parse(snapshot), doc = resource.smartTable;
  assert.deepEqual(doc.tables[0].records.map(r => [r.createdBy, r.updatedBy]), [
    [{ id: '0080', name: '同名' }, { id: '0081', name: '编辑者', avatarUrl }],
    [{ id: '0091', name: '同名' }, '早期文本作者'],
  ]);
  assert.ok(doc.tables[0].records.every(r => ['created', 'edited', 'edited_alt'].every(id => r.values[id] === null)));
  assert.deepEqual(parseStandaloneResourceFile('roundtrip.json', exportStandaloneResource(resource)).smartTable, doc);
  const project = { ...createLocalProject(), resources: [resource] };
  const restored = await readProjectBackup((await prepareLocalBackup({ project, assets: [] })).blob);
  assert.deepEqual(restored.project.resources[0].smartTable, doc);

  first.fields = JSON.stringify({ ...packed, edited_alt: { id: '0082', nickName: '编辑者' } });
  assert.throws(() => parse(snapshot), /另一个修改人字段.*标识.*不一致/);
  first.fields = JSON.stringify({ ...packed, edited_alt: { id: '0081', nickName: '姓名发生冲突' } });
  assert.throws(() => parse(snapshot), /另一个修改人字段.*资料.*不一致/);
  const secret = 'PRIVATE_TEST_PLACEHOLDER';
  first.fields = JSON.stringify({ ...packed, edited_alt: { id: '0081', nickName: '编辑者', avatar: `javascript:${secret}` } });
  assert.throws(() => parse(snapshot), error => /头像/.test(error.message) && !error.message.includes(secret));
});

test('WPS people-metadata filters preserve source actor IDs, including identical display names', () => {
  const snapshot = fixture();
  const sheet = snapshot.schema.sheets[0];
  sheet.fields.push({ id: 'author', name: '创建人', type: 'CreatedBy' });
  for (const [i, record] of snapshot.recordsBySheet[7].entries()) {
    const id = `author_${i}`;
    record.creator = id;
    record.fields = JSON.stringify({ ...JSON.parse(record.fields), author: { id, nickName: '同名' } });
  }
  sheet.views.push({ id: 'mine', name: '仅一位创建人的记录', type: 'Grid', records_count: 1,
    filter: { mode: 'And', conditions: [{ field: 'author', criteria: { op: 'Intersected', values: [{ type: 'Contact', value: 'author_1' }] } }] } });
  snapshot.recordIdsByView[7].mine = ['r1'];
  const resource = parse(snapshot);
  const reopened = parseStandaloneResourceFile('roundtrip.json', exportStandaloneResource(resource)).smartTable;
  assert.deepEqual(reopened.tables[0].views.at(-1).options.filters, [
    { fieldId: 'author', operator: 'in', value: [{ personId: 'author_1' }] },
  ]);
  assert.deepEqual(projectSmartTable(reopened, { tableId: '7', viewId: 'mine' }).records.map(r => r.id), ['r1']);
});

test('WPS tracked-field configuration remaps stable IDs and requires existing change history', () => {
  const fieldId = '需映射';
  const watched = { id: 'editor', name: '最后修改人', type: 'LastModifiedBy', data: { watch_all: false, watched_field: [fieldId] } };
  const snapshot = fixture();
  const liveTable = snapshot.schema.sheets[0];
  liveTable.fields.push({ id: fieldId, name: '备注', type: 'MultiLineText' }, watched);
  assert.throws(() => parse(snapshot), /最后修改人.*缺少.*字段级修改历史/);
  const emptyTable = snapshot.schema.sheets[1];
  liveTable.fields.splice(-2);
  emptyTable.fields.push({ id: fieldId, name: '备注', type: 'MultiLineText' }, watched);
  const table = parse(snapshot).smartTable.tables[1];
  assert.deepEqual(table.fields.at(-1).trackedFieldIds, [table.fields.at(-2).id]);
  assert.notEqual(table.fields.at(-2).id, fieldId);
  watched.data.watch_all = true;
  assert.throws(() => parse(snapshot), /watch_all.*watched_field/);
  watched.data = { watch_all: false, watched_field: ['missing'] };
  assert.throws(() => parse(snapshot), /watched_field.*不存在/);
});

test('WPS snapshots retain assigned auto numbers and warn about the unavailable sequence history', () => {
  const snapshot = fixture();
  snapshot.schema.sheets[0].fields.push({ id: 'serial', name: '编号', type: 'AutoNumber', data: { number_format: '000000' } });
  const [first, second] = snapshot.recordsBySheet[7];
  first.fields = JSON.stringify({ ...JSON.parse(first.fields), serial: 14 });
  second.fields = JSON.stringify({ ...JSON.parse(second.fields), serial: '000003' });
  const warnings = [];
  const resource = parseStandaloneResourceFile('wps.snapshot.json', JSON.stringify(snapshot), { onWarning: warning => warnings.push(warning) });
  assert.deepEqual(projectSmartTable(resource.smartTable).records.map(row => row.values.serial), ['000014', '000003']);
  assert.deepEqual(resource.smartTable.tables[0].numbering.serial, { last: 14, assignments: { r2: 14, r1: 3 } });
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /最大编号.*已删除记录/);
  assert.deepEqual(parseStandaloneResourceFile('roundtrip.json', exportStandaloneResource(resource)).smartTable, resource.smartTable);

  second.fields = JSON.stringify({ name: '缺失', qty: 3 });
  assert.throws(() => parse(snapshot), /缺少.*编号/);
});

function addressFixture({ data, firstValue } = {}) {
  const snapshot = fixture();
  const sheet = snapshot.schema.sheets[0];
  const preset = { districts: ['示例省', '示例市', '示例区'], detail: '测试园区' };
  sheet.fields.push({ id: 'site', name: '地址', type: 'Address', data: data ?? {
    address_level: 3, detailed_address: true, preset_address: preset,
  } });
  const [first, second] = snapshot.recordsBySheet[7];
  first.fields = JSON.stringify({ ...JSON.parse(first.fields), site: firstValue ?? {
    districts: ['历史省', '历史地名'], detail: '旧库房', type: 'Address',
  } });
  second.fields = JSON.stringify({ ...JSON.parse(second.fields), site: preset });
  return { snapshot, sheet, preset };
}

test('WPS Address preserves field settings, both documented value structures and old district names', async () => {
  const { snapshot, sheet, preset } = addressFixture();
  const original = { districts: ['历史省', '历史地名'], detail: '旧库房' };
  sheet.views.push({ id: 'sites', name: '库房地址', type: 'Grid', records_count: 1,
    filter: { conditions: [{ field: 'site', criteria: { op: 'Contains', values: [{ type: 'Text', value: '旧库房' }] } }] } });
  snapshot.recordIdsByView[7].sites = ['r2'];
  const resource = parse(snapshot), doc = resource.smartTable, [table] = doc.tables;
  const address = table.fields.find(field => field.id === 'site');
  assert.deepEqual(address, { id: 'site', title: '地址', type: 'address', addressSettings: {
    level: 3, detailed: true, usePreset: true, preset,
  } });
  assert.deepEqual(table.records.map(record => record.values.site), [original, preset]);
  assert.deepEqual(projectSmartTable(doc, { tableId: '7', viewId: 'sites' }).records.map(record => record.id), ['r2']);
  assert.deepEqual(projectSmartTable(doc, { search: '示例区' }).records.map(record => record.id), ['r1']);
  assert.deepEqual(parseStandaloneResourceFile('roundtrip.json', exportStandaloneResource(resource)).smartTable, doc);
  const project = { ...createLocalProject(), resources: [resource] };
  const restored = await readProjectBackup((await prepareLocalBackup({ project, assets: [] })).blob);
  assert.deepEqual(restored.project.resources[0].smartTable, doc);

  const formatted = formatSmartValue(address, original);
  assert.match(formatted, /历史省.*历史地名.*旧库房/);
  assert.ok(pageToMarkdown({ title: '地址资料', blocks: [{ id: 'b_address', type: 'smartTable', smartTable: doc }] }).includes(formatted));
  const withDerived = applySmartDocumentOperations(doc, [
    { type: 'field:add', tableId: '7', field: { id: 'site_text', title: '地址摘要', type: 'formula', formula: 'CONCAT([site],"！")' } },
    { type: 'field:add', tableId: '7', field: { id: 'site_lookup', title: '旧库房清单', type: 'lookup', lookupSettings: {
      source: 'match', tableId: '7', targetFieldId: 'site', aggregation: 'Origin',
      rules: [{ operator: 'contains', targetFieldId: 'site', value: '旧库房' }],
    } } },
  ]);
  const [projected] = projectSmartTable(withDerived).records;
  assert.equal(projected.values.site_text, formatted + '！');
  assert.deepEqual(projected.values.site_lookup, [formatted]);
  const batch = planFieldBatch({ document: doc, table, view: table.views[0] }, 'name', 'CONCAT([site],"！")');
  assert.equal(batch.operations[0].values.name, formatted + '！');
});

test('WPS Address diagnoses unknown encodings and malformed preset settings', () => {
  const paths = [{ districts: ['省'], detail: '详址', type: 'Location' }, '拼接文本', { districts: [12] }];
  for (const firstValue of paths) {
    assert.throws(() => parse(addressFixture({ firstValue }).snapshot), /记录 r2.*地址/);
  }
  assert.throws(() => parse(addressFixture({ data: { address_level: 6, detailed_address: true } }).snapshot), /地址.*address_level/);
  assert.throws(() => parse(addressFixture({ data: { address_level: 3, detailed_address: true,
    preset_address: { address: '无法确认层级的字符串' } } }).snapshot), /preset_address/);
});

test('WPS attachment import keeps documented settings and canonical cloud links as ordered references', () => {
  const resource = parse(fixtureWithAttachments([image, report]));
  const table = resource.smartTable.tables[0];
  assert.deepEqual(table.fields.at(-1), {
    id: 'files', title: '附件', type: 'attachment', attachmentSettings: { display: 'thumbnail', cameraOnly: true },
  });
  assert.deepEqual(table.records.map(record => record.values.files), [[
    { url: image.linkUrl, name: image.fileName, mime: image.type, size: image.size },
    { url: report.linkUrl, name: report.fileName, mime: report.type, size: report.size },
  ], null]);
  assert.deepEqual(parseStandaloneResourceFile('roundtrip.json', exportStandaloneResource(resource)).smartTable, resource.smartTable);
  const blank = parse(fixtureWithAttachments([], {})).smartTable.tables[0];
  assert.equal(blank.fields.at(-1).type, 'attachment');
  assert.deepEqual(blank.records.map(record => record.values.files), [null, null]);
});

test('WPS attachment import rejects unresolved, private or transient file URLs with a record diagnostic', () => {
  const privateValue = 'PRIVATE_TEST_TOKEN';
  const cases = [
    { ...image, source: 'Upload_Ks3', linkUrl: `https://files.example.test/a.png?token=${privateValue}` },
    { ...image, linkUrl: `${image.linkUrl}?token=${privateValue}` },
    { ...image, linkUrl: 'https://www.kdocs.cn.example.test/l/abcdefW1' },
    { ...image, linkUrl: 'https://kdocs.cn@files.example.test/l/abcdefW1' },
    { ...image, linkUrl: undefined },
  ];
  for (const file of cases) {
    assert.throws(() => parse(fixtureWithAttachments([report, file])), error => {
      assert.match(error.message, /记录 r2.*附件.*另行迁移/);
      assert.ok(!error.message.includes(privateValue));
      return true;
    });
  }
  assert.throws(() => parse(fixtureWithAttachments([image], { only_upload_by_camera: 'true' })), /only_upload_by_camera.*布尔值/);
  assert.throws(() => parse(fixtureWithAttachments([image], { show_attachment_mode: 'List' })), /未识别.*show_attachment_mode/);
  assert.throws(() => parse(fixtureWithAttachments([{ ...image, fileName: '../unsafe' }])), /记录 r2.*附件文件名无效/);
});
